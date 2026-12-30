#!/bin/bash
# radio_events.sh — what the radio did over weeks: cell changes and the pings around them, 5G beside each LTE
# anchor under load, lasting network changes, and the band the internet came back on after an outage.
# Sourced by qmanager_poller (bash 3.2); radio_events_tick runs once per cycle and forks nothing on a normal one.
# Reads only what the poller already has. Data format, rules and thresholds: docs/reference/radio-events.md.

[ -n "${_RADIO_EVENTS_LOADED:-}" ] && return 0
_RADIO_EVENTS_LOADED=1

: "${RE_BUF:=/tmp/qmanager_radio_buf}"          # facts of the last minutes, in RAM
: "${RE_STATE:=/tmp/qmanager_radio_state.json}" # what the CGI needs to know about now
: "${RE_OUTAGE:=/tmp/qmanager_radio_outage}"    # an open outage, for a poller restart in the middle of one
: "${RE_TOUCH:=/tmp/qmanager_radio_touch}"      # "<uptime> <kind>", written by qm_radio_touch (qlog.sh)
: "${RE_LIB:=${QM_LIB_DIR:-/usr/lib/qmanager}}"
: "${RE_DIR:=/usrdata/qmanager/sighist/radio}"
: "${RE_SCAN:=/tmp/qmanager_cell_scan_result.json}"
: "${RE_SCAN_MARK:=/tmp/qmanager_radio_scan_seen}"
: "${RE_FAILOVER_FLAG:=/tmp/qmanager_band_failover}"

# Thresholds, all in one place. Seconds unless named otherwise.
RE_VERSION=1
RE_GAP_MAX=20            # longest time between the last reading on A and the first on B
RE_WIN=15                # pings this long before and after a cell change count for it
RE_BACK_MAX=90           # A > B > A within this is a quick return
RE_BUSY_BYTES=5000000    # a minute with at least this much download is active use
RE_IDLE_SPLIT=300        # this long without active use, or without readings, starts a new session
RE_SESSION_MAX=21600     # a reading session on one cell is cut every 6 h, so days on one cell still add up
RE_REC_SAMPLE=10         # a reading this soon after the internet is back names the band
RE_REC_STABLE=30         # and it has to hold this long
RE_FLUSH_EVERY=900
RE_DETECT_EVERY=21600
RE_CFG_EVERY=21600
RE_KEEP_DAYS=30
RE_MAX_KB=1000           # all day files together
RE_MIN_FREE_KB=20480     # below this /usrdata loses the oldest radio days first, then nothing is written
RE_BUF_MAX=1500          # lines kept in RAM while nothing can be written
RE_CA_READS=5            # carrier readings under load before a session says anything about combinations

_re_loaded=0
_re_now=0; _re_up=0
_re_lines=0; _re_batch=""
_re_flush_at=0; _re_detect_at=0; _re_cfg_at=0; _re_min_at=0
_re_cfg_tries=0
_re_ctx=""; _re_nsa="?"
_re_touch_last=""; _re_touches=""
_re_iccid=""
_re_want_at=0
# Pings: "uptime:ms" or "uptime:x" for one without an answer.
_re_pings=""; _re_ping_mono=""; _re_ping_prev=""; _re_fail_first=0
_re_tgt=""; _re_tgt_id=""
# Serving cell: confirmed, and a candidate seen once.
_re_cell=""; _re_band=""; _re_cell_up=0; _re_cand=""; _re_cand_band=""; _re_cand_up=0
_re_good=""; _re_pre=""
# Cell changes waiting for the pings after them, and the last one written.
_re_x=""; _re_x_t2=-1000; _re_last_edge=""; _re_last_t2=-1000
# Reading session and what was already noted in it.
_re_s_up=-1; _re_s_seen=""; _re_s_once=""; _re_s_last=0
# Minute.
_re_rx=""; _re_min_up=0
# Active-use session.
_re_l_up=-100000; _re_l_cell=""; _re_l_seen="|"; _re_l_ca=0; _re_l_act=0
# Outage.
_re_o_st=""; _re_o_from=0; _re_o_pre=""; _re_o_dr=0; _re_o_fo=0
_re_r_tr=0; _re_r_band=""; _re_r_state=""; _re_r_end=0; _re_r_was=""; _re_r_ok=0

command -v qm_replace >/dev/null 2>&1 || qm_replace() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

_re_int() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; return 0; }

# _re_hash <text> — a number for it in _re_h, without a fork.
_re_hash() {
    local i=0 c
    _re_h=7
    while [ "$i" -lt "${#1}" ]; do
        printf -v c '%d' "'${1:$i:1}" 2>/dev/null || c=0
        _re_h=$(((_re_h * 31 + c) % 2147483647)); i=$((i + 1))
    done
}

# One fact into RAM. The first line names the batch, so a batch is never stored twice.
_re_put() {
    [ "$_re_now" -ge 1700000000 ] || return 0
    if [ "$_re_lines" -ge "$RE_BUF_MAX" ]; then return 0; fi
    [ -L "$RE_BUF" ] && return 0
    if [ ! -s "$RE_BUF" ]; then
        _re_batch="$_re_now.$_re_up.$$"
        printf 'H,%s,%s\n' "$RE_VERSION" "$_re_batch" > "$RE_BUF" 2>/dev/null || return 0
    fi
    printf '%s\n' "$1" >> "$RE_BUF" 2>/dev/null && _re_lines=$((_re_lines + 1))
    return 0
}

_re_min_reset() {
    _re_min_up=$_re_up; _re_min_at=$((_re_up + 60))
    _re_m_bad=0; _re_m_cell="$_re_cell"; _re_m_n=0; _re_m_nr=""; _re_m_gap=0
    _re_m_att=0; _re_m_miss=0; _re_m_rtt=""; _re_m_ca=""; _re_m_can=0
}

# Everything that compares one reading with the next starts over: a gap, a restart, a setting, a SIM or a network change.
_re_seq_reset() {
    # A change whose pings are all in is still judged; a fresher one is not.
    [ $((_re_up - _re_x_t2)) -ge $((2 * RE_WIN)) ] && _re_x_rate now
    _re_x_drop
    _re_cell=""; _re_band=""; _re_cell_up=0; _re_cand=""; _re_last_edge=""
    _re_s_up=-1; _re_l_up=-100000; _re_m_bad=1
}

# --- Settings ------------------------------------------------------------------
# Readings are compared only under the same network mode and allowed bands. The signature is read at the start, after
# QManager changed something, and every 6 h for changes made elsewhere: never on a normal cycle.
_re_cfg_read() {
    local out row mode dis lte nsa sa ctx
    _re_cfg_at=$((_re_up + RE_CFG_EVERY))
    command -v qcmd >/dev/null 2>&1 || return 0
    out=$(QCMD_QUIET=1 qcmd 'AT+QNWPREFCFG="mode_pref";+QNWPREFCFG="nr5g_disable_mode";+QNWPREFCFG="ue_capability_band"' 2>/dev/null)
    row=$(printf '%s\n' "$out" | tr -d '\r "' | awk -F, '
        /^\+QNWPREFCFG:mode_pref,/ { m = $2 } /^\+QNWPREFCFG:nr5g_disable_mode,/ { d = $2 }
        /^\+QNWPREFCFG:lte_band,/ { l = $2 } /^\+QNWPREFCFG:nsa_nr5g_band,/ { n = $2 } /^\+QNWPREFCFG:nr5g_band,/ { s = $2 }
        END { if (m != "" && l != "") printf "%s %s %s %s %s", m, (d == "" ? "-" : d), l, (n == "" ? "-" : n), (s == "" ? "-" : s) }')
    if [ -z "$row" ]; then
        # The settings stay unknown: nothing that needs them is noted. Three tries, then again after 6 h.
        _re_cfg_tries=$((_re_cfg_tries + 1))
        [ "$_re_cfg_tries" -lt 3 ] && _re_cfg_at=$((_re_up + 60))
        _re_ctx=""; _re_nsa="?"
        return 0
    fi
    _re_cfg_tries=0
    read -r mode dis lte nsa sa <<< "$row"
    # The firmware is part of what is compared: after an update the modem may simply report things differently.
    _re_hash "$row ${boot_firmware:-}"; ctx="$_re_h"
    [ -n "$_re_ctx" ] && [ "$ctx" != "$_re_ctx" ] && _re_seq_reset
    _re_ctx="$ctx"
    # 5G beside LTE needs both in the mode, NSA not switched off (2) and a band left for it.
    _re_nsa="?"
    case ":$mode:" in
        *:AUTO:*) _re_nsa=1 ;;
        *) case ":$mode:" in *:LTE:*) case ":$mode:" in *:NR5G:*) _re_nsa=1 ;; *) _re_nsa=0 ;; esac ;; *) _re_nsa=0 ;; esac ;;
    esac
    [ "$dis" = 2 ] && _re_nsa=0
    case "$nsa" in -|0) _re_nsa=0 ;; esac
    _re_write_state
    return 0
}

_re_write_state() {
    printf '{"version":%s,"updated":%s,"context":"%s","nsa":"%s","cell":"%s","band":"%s"}\n' \
        "$RE_VERSION" "$_re_now" "$_re_ctx" "$_re_nsa" "$_re_cell" "$_re_band" | qm_replace "$RE_STATE"
}

# A script that touches the radio leaves "<uptime> <kind>" first (qm_radio_touch).
_re_check_touch() {
    local line="" t k
    [ -s "$RE_TOUCH" ] && [ ! -L "$RE_TOUCH" ] || return 0
    { IFS= read -r line < "$RE_TOUCH"; } 2>/dev/null
    [ -n "$line" ] && [ "$line" != "$_re_touch_last" ] || return 0
    _re_touch_last="$line"
    t="${line%% *}"; k="${line#* }"
    _re_int "$t" && [ "$t" -le $((_re_up + 5)) ] || return 0
    case "$k" in watchdog|sim|failover|settings|radio|scan) ;; *) return 0 ;; esac
    _re_note_touch "$t" "$k"
}
_re_note_touch() {
    _re_touches="$_re_touches $1:$2"
    while [ "${#_re_touches}" -gt 400 ]; do _re_touches="${_re_touches# }"; _re_touches=" ${_re_touches#* }"; done
    _re_seq_reset
    # Read the settings again once the change has settled; until then they are unknown.
    if [ "$2" != scan ]; then _re_ctx=""; _re_nsa="?"; _re_cfg_tries=0; _re_cfg_at=$((_re_up + 15)); fi
}

# --- Pings -----------------------------------------------------------------------
# A target is kept as a number, not as its address.
_re_target() {
    local s="$CQ_LAST_TARGET"
    [ "$s" = "$_re_tgt" ] && return 0
    _re_tgt="$s"; _re_tgt_id=""
    [ -n "$s" ] || return 0
    _re_hash "$s"; _re_tgt_id=$((_re_h % 9973))
}

_re_ping() {
    local m r r2
    [ "${CQ_STALE:-1}" = 0 ] || return 0
    m="${CQ_MONO:-}"
    # Without an uptime the answer's clock time stands in, moved onto the uptime scale.
    if ! _re_int "$m"; then
        _re_int "${CQ_TIMESTAMP:-}" || return 0
        m=$((_re_up - (_re_now - CQ_TIMESTAMP))); [ "$m" -ge 0 ] || return 0
        [ "$CQ_TIMESTAMP" = "${_re_ping_ts:-}" ] && return 0
        _re_ping_ts="$CQ_TIMESTAMP"
    fi
    [ "$m" = "$_re_ping_mono" ] && return 0
    _re_ping_mono="$m"
    r="${CQ_RTT_MS%%.*}"; [ "$r" = null ] && r=x
    [ "$r" = x ] || _re_int "$r" || return 0
    _re_pings="$_re_pings $m:$r"
    # The newest is always there, so this ends. Two minutes are kept: a cell change needs 15 s before it and waits up to a minute for its answer.
    while :; do
        r2="${_re_pings# }"
        [ "${r2%%:*}" -lt $((m - 120)) ] || break
        _re_pings=" ${r2#* }"
    done
    if [ "$r" = x ]; then
        if [ "$_re_ping_prev" != x ]; then
            _re_fail_first=$m; _re_pre="$_re_good"
        else
            # Two in a row: the internet is gone again.
            case "$_re_r_state" in watch|done) _re_rec_end lost_again ;; esac
        fi
        _re_m_att=$((_re_m_att + 1)); _re_m_miss=$((_re_m_miss + 1))
    else
        [ "$_re_ping_prev" = x ] && [ -n "$_re_o_st" ] && [ "$_re_r_state" = "" ] && _re_rec_begin "$m"
        [ "$_re_r_state" = watch ] && _re_r_ok=$((_re_r_ok + 1))
        _re_target
        _re_m_att=$((_re_m_att + 1))
        [ -n "$_re_tgt_id" ] && _re_m_rtt="$_re_m_rtt $_re_tgt_id:$r"
    fi
    _re_ping_prev="$r"
}

# --- Cell changes ------------------------------------------------------------------
# _re_x is one change waiting for its pings: "a|aband|b|bband|t1|t2|epoch|clean".
_re_x_drop() { [ -n "$_re_x" ] && _re_x_write 0; _re_x=""; return 0; }

_re_x_write() {
    local a ab b bb t1 t2 ep cl
    IFS='|' read -r a ab b bb t1 t2 ep cl <<< "$_re_x"
    _re_put "T,$ep,$a,$ab,$b,$bb,$1"
}

# Result of a waiting change: 0 not rated, 1 nothing seen, 2 slow answer, 3 lost answer.
_re_x_rate() {
    local a ab b bb t1 t2 ep cl p m r pre=0 post=0 bad=0 lost=0 slow=0 lim="${CQ_LAT_MS:-250}"
    [ -n "$_re_x" ] || return 0
    IFS='|' read -r a ab b bb t1 t2 ep cl <<< "$_re_x"
    [ "${1:-}" = now ] || [ "$_re_up" -ge $((t2 + 2 * RE_WIN + 2 * RE_GAP_MAX + 2)) ] || return 0
    for p in $_re_pings; do
        m="${p%%:*}"; r="${p#*:}"
        if [ "$m" -gt $((t1 - RE_WIN)) ] && [ "$m" -le "$t1" ]; then
            pre=$((pre + 1))
            if [ "$r" = x ]; then bad=1; elif [ "$r" -gt "$lim" ]; then bad=1; fi
        elif [ "$m" -gt "$t1" ] && [ "$m" -le $((t2 + RE_WIN)) ]; then
            [ "$m" -gt "$t2" ] && post=$((post + 1))
            if [ "$r" = x ]; then lost=1; elif [ "$r" -gt "$lim" ]; then slow=1; fi
        elif [ "$m" -gt $((t2 + RE_WIN)) ] && [ "$lost" = 1 ] && [ "$r" = x ]; then
            # A dead link answers slowly: every address is tried first. The next lost try completes the pair.
            [ "$post" -lt 2 ] && post=$((post + 1))
        fi
    done
    if [ "$cl" != 1 ] || [ "$bad" = 1 ] || [ "$pre" -lt 2 ] || [ "$post" -lt 2 ]; then _re_x_write 0
    elif [ "$lost" = 1 ]; then _re_x_write 3
    elif [ "$slow" = 1 ]; then _re_x_write 2
    else _re_x_write 1
    fi
    _re_x=""
}

# _re_edge <a> <aband> <t1> <b> <bband> <t2>
_re_edge() {
    local clean=1
    # Windows that touch belong to neither change: one lost ping must not count twice.
    if [ "$3" -lt $((_re_x_t2 + 2 * RE_WIN)) ]; then
        clean=0
        _re_x_drop
    fi
    _re_x_rate now
    _re_x="$1|$2|$4|$5|$3|$6|$_re_now|$clean"; _re_x_t2="$6"
    if [ "$_re_last_edge" = "$4>$1" ] && [ $(($6 - _re_last_t2)) -le "$RE_BACK_MAX" ]; then
        _re_put "Q,$_re_now,$4,$1"
    fi
    _re_last_edge="$1>$4"; _re_last_t2="$6"
}

# --- Facts for the change detector ---------------------------------------------------
# _re_fact <kind> <subject> <value> — once per session, and only when a session shows it twice.
_re_fact() {
    local k="$1,$2,$3"
    [ -n "$_re_ctx" ] || return 0
    case "$_re_s_seen" in *"|$k|"*) return 0 ;; esac
    case "$_re_s_once" in *"|$k|"*) ;; *) _re_s_once="$_re_s_once|$k|"; return 0 ;; esac
    [ "${#_re_s_seen}" -lt 2000 ] || return 0
    _re_s_seen="$_re_s_seen|$k|"
    _re_put "F,$_re_now,$_re_ctx,$k"
}

_re_session() {
    if [ "$_re_s_up" -lt 0 ] || [ $((_re_up - _re_s_last)) -ge "$RE_IDLE_SPLIT" ] \
        || [ $((_re_up - _re_s_up)) -ge "$RE_SESSION_MAX" ]; then
        _re_s_up=$_re_up; _re_s_seen="|"; _re_s_once="|"
    fi
    _re_s_last=$_re_up
}

# --- A fresh serving-cell reading -------------------------------------------------------
_re_sample() {
    local key="" band="" ch="" plmn nr="" gap
    [ -n "${serving_mcc:-}" ] && [ -n "${serving_mnc:-}" ] && plmn="$serving_mcc-$serving_mnc"
    case "${network_type:-}" in
        LTE|5G-NSA)
            if [ "${lte_state:-}" != connected ]; then _re_seq_reset; return 0; fi
            _re_int "${lte_cell_id:-}" && [ "$lte_cell_id" -gt 0 ] && [ "$lte_cell_id" -lt 268435455 ] && key="$lte_cell_id"
            band="${lte_band:-}"; ch="${lte_earfcn:-}" ;;
        5G-SA)
            _re_int "${nr_cell_id:-}" && [ "$nr_cell_id" -gt 0 ] && [ "$nr_cell_id" -lt 68719476735 ] && key="n$nr_cell_id"
            band="${nr_band:-}"; ch="${nr_arfcn:-}" ;;
        *) _re_seq_reset; return 0 ;;
    esac
    case "${service_status:-}" in searching|limited) _re_seq_reset; return 0 ;; esac
    ch="${ch%$'\r'}"
    # No network or cell number: nothing can be told apart safely, so the reading is not used.
    [ -n "$key" ] && [ -n "${plmn:-}" ] || { _re_m_bad=1; return 0; }
    case "$band" in [BN][0-9]|[BN][0-9][0-9]|[BN][0-9][0-9][0-9]) ;; *) _re_m_bad=1; return 0 ;; esac
    _re_int "$ch" || ch=0
    key="$plmn-$key"

    if [ "$key" = "$_re_cell" ]; then
        gap=$((_re_up - _re_cell_up)); [ "$gap" -gt "$_re_m_gap" ] && _re_m_gap=$gap
        _re_cand=""; _re_cell_up=$_re_up; _re_band="$band"
    elif [ -z "$_re_cell" ]; then
        _re_cell="$key"; _re_band="$band"; _re_cell_up=$_re_up; _re_cand=""; _re_m_bad=1; _re_s_up=-1
    elif [ "$key" = "$_re_cand" ]; then
        # The second reading confirms the move; its time lies between the last A and the first B.
        if [ $((_re_cand_up - _re_cell_up)) -le "$RE_GAP_MAX" ] && [ $((_re_up - _re_cand_up)) -le "$RE_GAP_MAX" ] \
            && [ "${key%-*}" = "${_re_cell%-*}" ]; then
            _re_edge "$_re_cell" "$_re_band" "$_re_cell_up" "$key" "$_re_cand_band" "$_re_cand_up"
        else
            _re_x_drop; _re_last_edge=""
        fi
        _re_cell="$key"; _re_band="$band"; _re_cell_up=$_re_up; _re_cand=""; _re_m_bad=1; _re_s_up=-1
    else
        # Three cells in a row: the middle one was seen once, so neither step is certain.
        if [ -n "$_re_cand" ]; then
            _re_x_drop; _re_last_edge=""
            _re_cell="$key"; _re_band="$band"; _re_cell_up=$_re_up; _re_cand=""; _re_s_up=-1
        else
            _re_cand="$key"; _re_cand_band="$band"; _re_cand_up=$_re_up
        fi
        _re_m_bad=1
        [ "$_re_r_state" = watch ] && _re_rec_sample "$key" "$band"
        return 0
    fi

    _re_m_n=$((_re_m_n + 1))
    if [ "$network_type" = 5G-NSA ]; then
        case "${nr_band:-}" in
            N[0-9]|N[0-9][0-9]|N[0-9][0-9][0-9])
                if _re_int "${nr_arfcn:-}"; then
                    nr="$nr_band/$nr_arfcn"
                    _re_int "${nr_pci:-}" && _re_m_nr="$_re_m_nr $nr/$nr_pci" || _re_m_nr="$_re_m_nr $nr/-"
                else _re_m_n=$((_re_m_n - 1)); fi ;;
            *) _re_m_n=$((_re_m_n - 1)) ;;
        esac
    fi
    [ "$_re_r_state" = watch ] && _re_rec_sample "$key" "$band"
    [ "$_re_ping_prev" = x ] || _re_good="$key|$band|$network_type|${nr:+${nr%%/*}}|$_re_up"

    _re_session
    _re_fact cell "$plmn" "$key/$band"
    [ "$ch" != 0 ] && _re_fact chan "$key" "$band/$ch"
    [ -n "$nr" ] && _re_fact nr "$key" "$nr"
    return 0
}

# The carriers of this cycle's AT+QCAINFO. A failed or partial read leaves everything as it was.
_re_ca() {
    local s="$t2_carrier_components" one ty tech b ch mhz pcc="" lte="" nr="" sorted x y c
    [ -n "$_re_cell" ] && [ -z "$_re_cand" ] && [ "$_re_cell_up" = "$_re_up" ] || return 0
    case "$network_type" in LTE|5G-NSA) ;; *) return 0 ;; esac
    while :; do
        case "$s" in *'"type":"'*) ;; *) break ;; esac
        s="${s#*\"type\":\"}"; one="${s%%\}*}"
        ty="${one%%\"*}"
        tech="${one#*\"technology\":\"}"; tech="${tech%%\"*}"
        b="${one#*\"band\":\"}"; b="${b%%\"*}"
        ch="${one#*\"earfcn\":}"; ch="${ch%%,*}"
        mhz="${one#*\"bandwidth_mhz\":}"; mhz="${mhz%%,*}"
        case "$b" in [BN][0-9]*) ;; *) return 0 ;; esac
        if [ "$ty" = PCC ]; then pcc="$b"; elif [ "$tech" = LTE ]; then lte="$lte $b"; else nr="$nr $b"; fi
        _re_int "$ch" && _re_int "$mhz" && [ "$mhz" -gt 0 ] && _re_fact bw "$_re_cell/$ty/$b/$ch" "$mhz"
    done
    [ -n "$pcc" ] && [ "$pcc" = "$_re_band" ] || return 0
    # The modem lists secondary carriers in any order: sort them, keep the roles and repeats.
    c="$pcc"
    for s in "$lte" "$nr"; do
        sorted=""
        for x in $s; do
            y=""
            for one in $sorted; do
                if [ -n "$x" ] && [ "${x#?}" -lt "${one#?}" ]; then y="$y $x"; x=""; fi
                y="$y $one"
            done
            sorted="$y${x:+ $x}"
        done
        for x in $sorted; do c="$c+$x"; done
    done
    _re_m_can=$((_re_m_can + 1))
    case "$_re_m_ca" in *"|$c|"*) ;; *) _re_m_ca="$_re_m_ca|$c|" ;; esac
}

# --- Every minute ----------------------------------------------------------------------
_re_minute() {
    local rx d el fine=0 load x k seen p n=0 cs rows="" sess=0
    el=$((_re_up - _re_min_up))
    rx="${du_lifetime_rx:-${du_accumulated_rx:-0}}"
    if [ -n "$_re_cell" ] && [ $((_re_up - _re_cell_up)) -le 90 ]; then
        [ "$_re_m_n" -ge 3 ] && [ "$_re_m_gap" -le "$RE_GAP_MAX" ] && fine=1
        x="${_re_cell%-*}"
        case "$_re_cell" in *-n*) k=sa ;; *) k=lte ;; esac
        _re_put "U,$_re_now,$x,$k,$_re_band,$fine"
    fi
    # Active use on one LTE cell, one set of settings, no gap and no counter reset.
    if [ -n "$_re_rx" ] && _re_int "$rx" && [ "$rx" -ge "$_re_rx" ] && [ "$el" -ge 55 ] && [ "$el" -le 80 ] \
        && [ "$_re_m_bad" = 0 ] && [ "$_re_m_n" -ge 1 ] && [ -n "$_re_ctx" ] && [ "$_re_nsa" != 0 ] \
        && [ "$_re_m_cell" = "$_re_cell" ]; then
        d=$(((rx - _re_rx) * 60 / el))
        case "$_re_cell" in *-n*) d=0 ;; esac
        if [ "$d" -ge "$RE_BUSY_BYTES" ]; then
            if [ "$_re_l_cell" != "$_re_cell" ] || [ $((_re_up - _re_l_up)) -ge $((RE_IDLE_SPLIT + 60)) ]; then
                _re_l_cell="$_re_cell"; _re_l_seen="|"; _re_l_ca=0; _re_l_act=0; sess=1
            fi
            _re_l_up=$_re_up
            # Load: below 10 Mbit/s, below 50, above.
            if [ "$d" -lt 75000000 ]; then load=1; elif [ "$d" -lt 375000000 ]; then load=2; else load=3; fi
            _re_put "A,$_re_now,$_re_ctx,$_re_nsa,$_re_cell,$_re_band,${lte_earfcn:-0},$load,$sess,$_re_m_att,$_re_m_miss"
            seen="|"
            for x in $_re_m_nr; do
                case "$seen" in *"|$x|"*) continue ;; esac
                seen="$seen$x|"; n=0
                for k in $_re_m_nr; do [ "$k" = "$x" ] && n=$((n + 1)); done
                _re_put "N,$_re_now,$_re_ctx,$_re_cell,$load,${x//\//,},$((n * 100 / _re_m_n))"
            done
            [ -n "$_re_m_rtt" ] && _re_put "P,$_re_now,$_re_ctx,$_re_cell,${_re_m_rtt# }"
            # Combinations count once per session, and a session only after enough carrier readings under load.
            _re_l_ca=$((_re_l_ca + _re_m_can))
            cs="${_re_m_ca//||/ }"; cs="${cs//|/}"
            for x in $cs; do
                case "$x" in *+*) ;; *) continue ;; esac
                case "$_re_l_seen" in *"|$x|"*) continue ;; esac
                _re_l_seen="$_re_l_seen$x|"
                _re_put "F,$_re_now,$_re_ctx,ca,$_re_cell,$x"
            done
            if [ "$_re_l_act" = 0 ] && [ "$_re_l_ca" -ge "$RE_CA_READS" ]; then
                _re_l_act=1
                _re_put "F,$_re_now,$_re_ctx,act,$_re_cell,-"
            fi
        fi
    fi
    _re_rx="$rx"
    [ "$RE_SCAN" -nt "$RE_SCAN_MARK" ] && _re_scan
    _re_min_reset
}

# A finished cell scan the user ran. Only the serving network's cells: the rest is not comparable.
_re_scan() {
    local mcc mnc
    : > "$RE_SCAN_MARK" 2>/dev/null
    [ -n "$_re_ctx" ] && [ -n "$_re_cell" ] && [ ! -L "$RE_SCAN" ] || return 0
    mcc="${_re_cell%%-*}"; mnc="${_re_cell#*-}"; mnc="${mnc%%-*}"
    local rows
    rows=$(jq -r --argjson c "$((10#$mcc))" --argjson n "$((10#$mnc))" '[.[] | select(.mcc == $c and .mnc == $n and .earfcn > 0)
        | "\(if .networkType == "LTE" then "B" else "N" end)\(.band)/\(.earfcn)/\(.pci)"] | unique | .[0:60][]' "$RE_SCAN" 2>/dev/null)
    [ -n "$rows" ] || return 0
    _re_put "F,$_re_now,$_re_ctx,scan,$mcc-$mnc,-"
    for mnc in $rows; do _re_put "F,$_re_now,$_re_ctx,near,${_re_cell%-*},$mnc"; done
}

# --- Outages -----------------------------------------------------------------------------
# watch.sh calls these two when it opens and closes an outage; they only take notes.
radio_events_outage_start() {
    [ "${_in_hist_enabled:-true}" = true ] || return 0
    [ "$_re_r_state" = watch ] && _re_rec_end lost_again
    [ "$_re_r_state" = done ] && _re_rec_write
    _re_o_st="$1"; _re_o_from=$_re_fail_first; [ "$_re_o_from" -gt 0 ] || _re_o_from=$_re_up
    _re_o_pre=""; _re_o_dr=0; _re_r_state=""; _re_r_end=0; _re_r_was=""
    # The last good reading may be a minute old while no browser is open.
    [ -n "$_re_pre" ] && [ $((_re_o_from - ${_re_pre##*|})) -le 90 ] && _re_o_pre="${_re_pre%|*}"
    if [ -f "$RE_FAILOVER_FLAG" ]; then _re_o_fo=1; else _re_o_fo=0; fi
    printf '%s %s %s %s\n' "$_re_o_st" "$_re_o_from" "$_re_o_fo" "${_re_o_pre:--}" | qm_replace "$RE_OUTAGE"
}

radio_events_outage_end() {
    [ "${_in_hist_enabled:-true}" = true ] || return 0
    rm -f "$RE_OUTAGE"
    if [ -z "$_re_o_st" ] || [ "$_re_o_st" != "$1" ]; then
        # The outage began before this modem start (or before this version): nobody saw the band.
        _re_o_st="$1"; _re_o_pre=""; _re_o_from=0; _re_r_end="$2"; _re_r_band=""
        _re_r_reason=not_seen; _re_r_state=done; _re_rec_write
        return 0
    fi
    _re_r_end="$2"
    [ "$_re_r_state" = "" ] && { _re_r_reason="${_re_r_was:-no_data}"; _re_r_state=done; _re_r_band=""; }
    [ "$_re_r_state" = done ] && _re_rec_write
    return 0
}

# The first answer after the outage: from here the band has to be read within 10 s and hold for 30 s.
_re_rec_begin() {
    _re_r_state=watch; _re_r_tr=$1; _re_r_ok=0; _re_r_band=""; _re_r_cell=""; _re_r_nr=""; _re_r_n=0; _re_r_mid=0; _re_r_last=0
    _re_want_at=1
}

_re_rec_sample() {
    [ "$_re_up" -ge "$_re_r_tr" ] || return 0
    if [ -z "$_re_r_band" ]; then
        [ $((_re_up - _re_r_tr)) -le "$RE_REC_SAMPLE" ] || { _re_rec_end no_data; return 0; }
        _re_r_band="$2"; _re_r_cell="$1"; _re_r_rat="$network_type"
        [ "$network_type" = 5G-NSA ] && _re_r_nr="$nr_band"
    elif [ "$2" != "$_re_r_band" ]; then
        _re_rec_end band_changed; return 0
    fi
    [ -z "$_re_r_nr" ] && [ "$network_type" = 5G-NSA ] && _re_r_nr="$nr_band"
    _re_r_n=$((_re_r_n + 1)); _re_r_last=$_re_up
}

_re_rec_end() {
    [ "$1" = ok ] || { _re_r_band=""; _re_r_cell=""; _re_r_nr=""; }
    _re_r_reason="$1"; _re_r_was="$1"
    if [ "$1" != ok ] && [ "$_re_r_end" = 0 ]; then
        # The outage is still open: the next answer starts a new attempt.
        _re_r_state=""
        return 0
    fi
    _re_r_state=done
    [ "$_re_r_end" != 0 ] && _re_rec_write
    return 0
}

_re_rec_tick() {
    [ -n "$_re_o_st" ] || return 0
    [ "${CQ_DURING_RECOVERY:-false}" = true ] && _re_o_dr=1
    [ "$_re_r_state" = watch ] || return 0
    [ -n "$_re_r_band" ] || { [ $((_re_up - _re_r_tr)) -le $((RE_REC_SAMPLE + 5)) ] || _re_rec_end no_data; return 0; }
    # Two extra serving-cell reads per outage while no browser is open; otherwise these come by themselves.
    if [ "$_re_r_mid" = 0 ] && [ $((_re_up - _re_r_tr)) -ge $((RE_REC_STABLE - 3)) ]; then _re_r_mid=1; _re_want_at=1; fi
    [ $((_re_r_last - _re_r_tr)) -ge $((RE_REC_STABLE - 3)) ] && [ $((_re_up - _re_r_tr)) -ge "$RE_REC_STABLE" ] \
        && [ "$_re_r_n" -ge 2 ] && [ "$_re_r_ok" -ge 2 ] && { _re_rec_end ok; return 0; }
    [ $((_re_up - _re_r_tr)) -gt $((RE_REC_STABLE + 40)) ] && _re_rec_end no_data
    return 0
}

# Did QManager or the user act on the radio around the outage? Strongest reason first.
_re_o_kind() {
    local x k best="" end=$((_re_r_tr + RE_REC_STABLE))
    [ "$_re_r_tr" -ge "$_re_o_from" ] || end=$_re_up
    for x in $_re_touches; do
        [ "${x%%:*}" -ge $((_re_o_from - 60)) ] && [ "${x%%:*}" -le "$end" ] || continue
        k="${x#*:}"
        case "$k" in
            watchdog) best=watchdog ;;
            sim) [ "$best" = watchdog ] || best=sim ;;
            failover) case "$best" in watchdog|sim) ;; *) best=failover ;; esac ;;
            settings) case "$best" in ''|radio|scan) best=settings ;; esac ;;
            radio) case "$best" in ''|scan) best=radio ;; esac ;;
            scan) [ -n "$best" ] || best=scan ;;
        esac
    done
    [ -z "$best" ] && [ "$_re_o_fo" = 0 ] && [ -f "$RE_FAILOVER_FLAG" ] && best=failover
    [ -z "$best" ] && [ "$_re_o_dr" = 1 ] && best=watchdog
    _re_kind="${best:-none}"
}

_re_rec_write() {
    local pc pb pr pn
    if [ "$_re_r_reason" = not_seen ]; then
        # Started after the outage did: the modem restarted in between.
        _re_kind=unknown; [ $((_re_now - _re_up)) -gt "$_re_o_st" ] && _re_kind=restart
    else
        _re_o_kind
    fi
    IFS='|' read -r pc pb pr pn <<< "$_re_o_pre"
    # O,end,start,cell and band before,mode before,5G before,cell,band,mode,5G,reason,who acted
    _re_put "O,$_re_r_end,$_re_o_st,$pc,$pb,$pr,$pn,$_re_r_cell,$_re_r_band,${_re_r_band:+$_re_r_rat},$_re_r_nr,$_re_r_reason,$_re_kind"
    _re_o_st=""; _re_r_state=""; _re_r_end=0; _re_r_band=""; _re_r_cell=""; _re_r_nr=""
}

# --- To flash ------------------------------------------------------------------------------
# One day file per UTC day, rewritten whole (temp file + rename) with the batch it already holds in its first line.
_re_merge() { awk -F, -v day="$2" -v batch="$3" -v ver="$RE_VERSION" -f "$RE_LIB/radio_merge.awk" "$1" "$4"; }

radio_events_flush() {
    local free days d f used today keep batch old tmp n ok=1
    _re_flush_at=$((_re_up + RE_FLUSH_EVERY))
    [ -s "$RE_BUF" ] && [ ! -L "$RE_BUF" ] || return 0
    mkdir -p "$RE_DIR" 2>/dev/null && [ ! -L "$RE_DIR" ] || return 0
    today=$((_re_now / 86400)); keep="${_in_hist_days:-30}"
    [ "$keep" -le "$RE_KEEP_DAYS" ] || keep=$RE_KEEP_DAYS
    # Old days, then the size limit, then room for everybody else on /usrdata: always the oldest radio day first.
    for f in "$RE_DIR"/r*.csv; do
        [ -e "$f" ] || continue
        d="${f##*/r}"; d="${d%.csv}"; _re_int "$d" || continue
        [ "$d" -lt $((today - keep)) ] && rm -f "$f"
    done
    while :; do
        set -- "$RE_DIR"/r*.csv
        [ -e "$1" ] || break
        used=$(cat "$@" 2>/dev/null | wc -c); used=$((used / 1024))
        free=$(df -k "$RE_DIR" 2>/dev/null | awk 'END { if (NF >= 5) print $(NF - 2) }')
        _re_int "$free" || free=$RE_MIN_FREE_KB
        # Days go for room only when that can make enough of it: otherwise they stay and nothing new is saved.
        [ "$used" -gt "$RE_MAX_KB" ] || { [ "$free" -lt "$RE_MIN_FREE_KB" ] && [ $((free + used)) -ge "$RE_MIN_FREE_KB" ]; } || break
        [ $# -gt 1 ] || break
        rm -f "$1"
    done
    free=$(df -k "$RE_DIR" 2>/dev/null | awk 'END { if (NF >= 5) print $(NF - 2) }')
    if _re_int "$free" && [ "$free" -lt "$RE_MIN_FREE_KB" ]; then
        [ "${_re_low:-0}" = 1 ] || qlog_warn "radio events: /usrdata low on space (${free} KB), nothing saved until there is room"
        _re_low=1
        return 0
    fi
    _re_low=0
    IFS=, read -r _ _ batch < "$RE_BUF"
    [ -n "$batch" ] || { : > "$RE_BUF"; _re_lines=0; return 0; }
    days=$(awk -F, '$1 != "H" && $2 ~ /^[0-9]+$/ { d[int($2 / 86400)] = 1 } END { for (k in d) print k }' "$RE_BUF")
    for d in $days; do
        f="$RE_DIR/r$d.csv"; old=""
        [ -L "$f" ] && rm -f "$f"
        [ -s "$f" ] && IFS=, read -r _ _ old < "$f"
        [ "$old" = "$batch" ] && continue
        tmp=$(mktemp "$RE_DIR/.new.XXXXXX" 2>/dev/null) || { ok=0; break; }
        # Counted on the way: a write cut short by a full disk never takes the place of a good file.
        if [ -s "$f" ]; then
            n=$(_re_merge "$f" "$d" "$batch" "$RE_BUF" | tee "$tmp" | wc -l)
        else
            printf 'H,%s,-\n' "$RE_VERSION" > "$tmp.h"
            n=$(_re_merge "$tmp.h" "$d" "$batch" "$RE_BUF" | tee "$tmp" | wc -l)
        fi 2>/dev/null
        rm -f "$tmp.h"
        if [ "$(head -n 1 "$tmp" 2>/dev/null)" = "H,$RE_VERSION,$batch" ] && [ "$n" -gt 1 ] && [ "$(wc -l < "$tmp")" -eq "$n" ] && chmod 644 "$tmp" && mv -f "$tmp" "$f"; then :
        else rm -f "$tmp"; ok=0; break; fi
    done
    [ "$ok" = 1 ] && { : > "$RE_BUF"; _re_lines=0; }
    _re_write_state
    return 0
}

# --- Lasting changes ---------------------------------------------------------------------------

_re_cell_name() { local c="${1%%/*}"; c="${c##*-}"; printf '%s' "${c#n}"; }

# In the background: a few hundred KB of text take the modem a second or two. Known changes keep their place.
_re_detect() {
    local list="$RE_DIR/changes.csv" new id k ctx sub old val f l c d from msg
    set -- "$RE_DIR"/r*.csv; [ -e "$1" ] || return 0
    new=$(awk -F, -v now="$_re_now" -f "$RE_LIB/radio_changes.awk" "$@" 2>/dev/null)
    [ -n "$new" ] || return 0
    [ -s "$list" ] || printf 'V,%s\n' "$RE_VERSION" > "$list"
    while IFS=, read -r id k ctx sub old val f l c d from; do
        [ -n "$from" ] || continue
        if grep -q "^$id," "$list" 2>/dev/null; then
            # Seen again: only the last time and the counts move.
            awk -F, -v id="$id" -v l="$l" -v c="$c" -v d="$d" 'BEGIN { OFS = "," } $1 == id { $9 = l; if (c + 0 > $10) $10 = c; if (d + 0 > $11) $11 = d } { print }' "$list" | _re_keep "$list"
            continue
        fi
        case "$k" in
            cell) msg="A cell not seen before serves here: ${val#*/} cell $(_re_cell_name "$val")" ;;
            nr) msg="5G ${val%%/*} channel ${val#*/} first seen with LTE cell $(_re_cell_name "$sub")" ;;
            chan) msg="Cell $(_re_cell_name "$sub") moved from ${old%%/*} channel ${old#*/} to ${val%%/*} channel ${val#*/}" ;;
            bw) msg="A carrier of cell $(_re_cell_name "$sub") changed its width from $old to $val MHz" ;;
            ca_gone) msg="Carrier combination $old is no longer seen with LTE cell $(_re_cell_name "$sub")" ;;
            near) msg="A cell scan keeps finding a new neighbour: ${val%%/*}, channel and PCI ${val#*/}" ;;
            *) continue ;;
        esac
        { cat "$list"; printf '%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s\n' "$id" "$_re_now" "$k" "$ctx" "$sub" "$old" "$val" "$f" "$l" "$c" "$d" "$from"; } | _re_keep "$list" \
            && append_event network_change "$msg" info "$id"
    done <<< "$new"
}
_re_keep() {
    local t n
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    n=$(awk 'NR == 1 { print; next } { l[++n] = $0 } END { for (i = (n > 200 ? n - 199 : 1); i <= n; i++) print l[i] }' | tee "$t" 2>/dev/null | wc -l)
    if [ "$n" -gt 0 ] && [ "$(wc -l < "$t")" -eq "$n" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"; return 1
}

# --- Once per cycle ---------------------------------------------------------------------------------
_re_start() {
    local a b c d l=""
    _re_loaded=1
    # Left by a poller that stopped: its batch goes on, a batch already on flash is skipped by its name.
    if [ -s "$RE_BUF" ] && [ ! -L "$RE_BUF" ]; then _re_lines=$(wc -l < "$RE_BUF"); fi
    rm -f "$RE_DIR"/.new.* "$RE_DIR"/changes.csv.?????? 2>/dev/null
    if [ -s "$RE_OUTAGE" ] && [ ! -L "$RE_OUTAGE" ]; then
        read -r a b c d < "$RE_OUTAGE"
        if _re_int "$a" && _re_int "$b"; then _re_o_st="$a"; _re_o_from="$b"; _re_o_fo="${c:-0}"; [ "$d" = - ] || _re_o_pre="$d"; _re_ping_prev=x; fi
    fi
    # Both root and the web server write here: whoever makes it first must not lock the other out.
    if [ ! -e "$RE_TOUCH" ]; then ( : > "$RE_TOUCH" ) 2>/dev/null && chmod 666 "$RE_TOUCH" 2>/dev/null; fi
    { IFS= read -r l < "$RE_TOUCH"; } 2>/dev/null; _re_touch_last="$l"
    [ -n "$_re_o_st" ] && [ -n "$l" ] && _re_touches=" ${l%% *}:${l#* }"
    [ -e "$RE_SCAN_MARK" ] || : > "$RE_SCAN_MARK" 2>/dev/null
    _re_cfg_at=$((_re_up + 20)); _re_flush_at=$((_re_up + RE_FLUSH_EVERY)); _re_detect_at=$((_re_up + 1200))
    _re_iccid="${boot_iccid:-}"
    _re_min_reset; _re_m_bad=1
}

radio_events_tick() {
    _re_up="${_MONO_TOP:-0}"; _re_now=$SECONDS
    _re_int "$_re_up" && [ "$_re_up" -gt 0 ] || return 0
    # Off with Signal history. What is stored stays; nothing new is noted.
    if [ "${_in_hist_enabled:-true}" != true ]; then
        [ "$_re_loaded" = 1 ] && { radio_events_flush; _re_x=""; _re_seq_reset; _re_o_st=""; _re_r_state=""; _re_loaded=0; rm -f "$RE_OUTAGE"; }
        return 0
    fi
    [ "$_re_loaded" = 1 ] || _re_start
    _re_check_touch
    if [ -n "${boot_iccid:-}" ] && [ "$boot_iccid" != "$_re_iccid" ]; then
        [ -n "$_re_iccid" ] && _re_note_touch "$_re_up" sim
        _re_iccid="$boot_iccid"
    fi
    _re_ping
    if [ "${_QENG_OK:-0}" = 1 ]; then
        _re_want_at=0
        # Older than twice the slow cadence: whatever happened in between was not seen.
        [ -n "$_re_cell" ] && [ $((_re_up - _re_cell_up)) -gt 150 ] && _re_seq_reset
        _re_sample
        [ "${_QCAINFO_OK:-0}" = 1 ] && _re_ca
    elif [ "${modem_reachable:-true}" != true ]; then
        _re_seq_reset
    fi
    _re_x_rate
    _re_rec_tick
    [ "$_re_up" -ge "$_re_min_at" ] && _re_minute
    [ "$_re_up" -ge "$_re_cfg_at" ] && _re_cfg_read
    if [ "$_re_up" -ge "$_re_flush_at" ]; then
        radio_events_flush
        if [ "$_re_up" -ge "$_re_detect_at" ] && [ "$_re_now" -ge 1700000000 ]; then
            _re_detect_at=$((_re_up + RE_DETECT_EVERY))
            ( _re_detect ) >/dev/null 2>&1 &
        fi
    fi
    return 0
}
