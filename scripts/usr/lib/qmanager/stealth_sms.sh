#!/bin/sh
# stealth_sms.sh — hidden / binary SMS detector (stealth_sms_tick, called by the poller each cycle).
# Reads stored SMS in PDU mode, flags silent, flash, SIM-directed and binary messages, never stores a
# body. See docs/reference/stealth-sms.md.

[ -n "${_SS_LOADED:-}" ] && return 0
_SS_LOADED=1

: "${SS_CONFIG:=/etc/qmanager/stealth_sms.json}"
: "${SS_DIR:=/usrdata/qmanager}"
: "${SS_LOG:=$SS_DIR/stealth_sms.log}"
: "${SS_SEEN:=$SS_DIR/stealth_sms_seen}"
: "${SS_LAST:=/tmp/qmanager_stealth_sms.json}"
: "${SS_PENDING:=/tmp/qmanager_stealth_sms_pending}"
: "${SS_PIDFILE:=/tmp/qmanager_stealth_sms.pid}"
: "${SS_NOW_FLAG:=/tmp/qmanager_stealth_sms_now}"
: "${SS_CLEAR_FLAG:=/tmp/qmanager_stealth_sms_clear}"
: "${SS_RELOAD_FLAG:=/tmp/qmanager_stealth_sms_reload}"
: "${SS_RETRY_FLAG:=/tmp/qmanager_stealth_sms_retry}"
: "${SS_PREF:=/etc/qmanager/sms_storage}"
: "${SS_UPTIME:=/proc/uptime}"
: "${SS_GATE:=3}"
: "${SS_EVERY:=300}"
: "${SS_FIRST:=60}"
: "${SS_RETRY:=60}"
: "${SS_ALERT_EVERY:=600}"
SS_LOG_MAX=500
SS_SEEN_MAX=500

_ss_next=0; _ss_cfg_next=0; _ss_loaded=0; _ss_en=0; _ss_was_en=0
_ss_chk_next=0; _ss_alert_next=0; _ss_pid=""

# _ss_write <dest> — stdin replaces <dest> atomically, mode 0644.
_ss_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Normalised config as one JSON line; a missing or broken file means off.
ss_config() {
    local c=""
    [ -f "$SS_CONFIG" ] && c=$(jq -c '{enabled: (.enabled == true)}' "$SS_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false}'
    printf '%s\n' "$c"
}

# What a clean log does not prove; ids let the page translate, text is the English fallback.
ss_limits() {
    jq -n -c '[
        {id: "consumed", text: "Silent (type 0) and SIM-download messages are usually handled by the modem or the SIM before they reach storage, so an empty log is not proof that none arrived."},
        {id: "stored_only", text: "Only messages that are stored on the modem or the SIM are checked, every 5 minutes; a message deleted before the next check is not seen."},
        {id: "no_body", text: "The text of a message is never read into the log."},
        {id: "mms", text: "MMS notifications are normal and are not flagged."},
        {id: "unread", text: "Checking clears the unread mark that the modem keeps on stored messages; the SMS page keeps its own read state in the browser."}
    ]'
}

# --- PDU reader ------------------------------------------------------------------------

# _ss_parse <storage> — +CMGL output (PDU mode) on stdin; one line per flagged SMS-DELIVER:
#   storage|index|sender|pid|dcs|port|len|epoch|kind     (port and epoch empty when unknown)
# BusyBox 1.31 awk: never put a variable directly before "(".
_ss_parse() {
    awk -v stor="$1" '
        function hx(s,   i, v, c) {
            v = 0
            for (i = 1; i <= length(s); i++) {
                c = index("0123456789ABCDEF", substr(s, i, 1)) - 1
                if (c < 0) return -1
                v = v * 16 + c
            }
            return v
        }
        function g7(v) {
            if (v == 0) return "@"
            if (v == 2) return "$"
            if (v == 17) return "_"
            if (v >= 32 && v <= 63) return substr(" !?#?%&?()*+,-./0123456789:;<=>?", v - 31, 1)
            if (v >= 65 && v <= 90) return substr("ABCDEFGHIJKLMNOPQRSTUVWXYZ", v - 64, 1)
            if (v >= 97 && v <= 122) return substr("abcdefghijklmnopqrstuvwxyz", v - 96, 1)
            return "?"
        }
        function dd(s) {
            if (s !~ /^[0-9][0-9]$/) return -1
            return substr(s, 2, 1) * 10 + substr(s, 1, 1)
        }
        function epoch(sc,   y, mo, d, h, mi, s, tz, tzs, tzq, era, yoe, mp, doy, doe, days) {
            y = dd(substr(sc, 1, 2)); mo = dd(substr(sc, 3, 2)); d = dd(substr(sc, 5, 2))
            h = dd(substr(sc, 7, 2)); mi = dd(substr(sc, 9, 2)); s = dd(substr(sc, 11, 2))
            tz = hx(substr(sc, 13, 2))
            if (y < 0 || mo < 1 || mo > 12 || d < 1 || d > 31 || h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59 || tz < 0) return ""
            y = 2000 + y
            tzs = (tz % 16 >= 8)
            tzq = ((tz % 16) % 8) * 10 + int(tz / 16)
            if (mo <= 2) y = y - 1
            era = int(y / 400); yoe = y - era * 400
            if (mo > 2) mp = mo - 3; else mp = mo + 9
            doy = int((153 * mp + 2) / 5) + d - 1
            doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
            days = era * 146097 + doe - 719468
            s = days * 86400 + h * 3600 + mi * 60 + s
            if (tzs) s = s + tzq * 900; else s = s - tzq * 900
            return s
        }
        function push(p, wsp, cont,   ct) {
            # MMS notifications (WSP content type 0xBE) are normal, and so are later parts of a push.
            if (cont) return ""
            ct = -1
            if (length(p) >= wsp + 7) ct = hx(substr(p, wsp + 6, 2))
            if (ct == 190) return ""
            return "wap_push"
        }
        function classify(p, idx,   sl, pos, fo, udhi, oal, toa, oct, oa, sender, i, pid, dcs, udl, sc, cls, udhl, j, end, iei, iel, port, dport, wsp, ct, cont, kind, ns, k, bit, bi, sh, v, ton, nb, ud) {
            sl = hx(substr(p, 1, 2))
            if (sl < 0) return
            pos = 3 + sl * 2
            fo = hx(substr(p, pos, 2)); pos += 2
            if (fo < 0 || fo % 4 != 0) return
            udhi = int(fo / 64) % 2
            oal = hx(substr(p, pos, 2)); pos += 2
            toa = hx(substr(p, pos, 2)); pos += 2
            if (oal < 0 || toa < 0 || oal > 20) return
            oct = int((oal + 1) / 2)
            oa = substr(p, pos, oct * 2); pos += oct * 2
            if (length(oa) < oct * 2) return
            ton = int(toa / 16) % 8
            sender = ""
            if (ton == 5) {
                nb = length(oa) / 2
                for (i = 0; i < nb; i++) B[i] = hx(substr(oa, i * 2 + 1, 2))
                B[nb] = 0
                ns = int(oal * 4 / 7)
                for (k = 0; k < ns; k++) {
                    bit = k * 7; bi = int(bit / 8); sh = bit % 8
                    v = int(B[bi] / P2[sh])
                    if (sh > 1) v = v + B[bi + 1] * P2[8 - sh]
                    sender = sender g7(v % 128)
                }
            } else {
                for (i = 1; i < length(oa); i += 2) sender = sender substr(oa, i + 1, 1) substr(oa, i, 1)
                sub(/F$/, "", sender)
                gsub(/[^0-9ABC]/, "", sender)
                if (ton == 1) sender = "+" sender
            }
            pid = hx(substr(p, pos, 2)); pos += 2
            dcs = hx(substr(p, pos, 2)); pos += 2
            sc = substr(p, pos, 14); pos += 14
            udl = hx(substr(p, pos, 2)); pos += 2
            if (pid < 0 || dcs < 0 || udl < 0 || length(sc) < 14) return
            cls = -1
            if (int(dcs / 128) == 0 && int(dcs / 16) % 2 == 1) cls = dcs % 4
            if (int(dcs / 16) == 15) cls = dcs % 4
            kind = ""
            dport = -1
            cont = 0
            if (udhi) {
                udhl = hx(substr(p, pos, 2))
                j = pos + 2
                end = j + udhl * 2
                while (udhl > 0 && j < end) {
                    iei = hx(substr(p, j, 2)); iel = hx(substr(p, j + 2, 2))
                    if (iei < 0 || iel < 0) break
                    if (iei == 5 && iel >= 4 && dport < 0) dport = hx(substr(p, j + 4, 4))
                    if (iei == 4 && iel >= 2 && dport < 0) dport = hx(substr(p, j + 4, 2))
                    if (iei == 0 && iel >= 3 && hx(substr(p, j + 8, 2)) > 1) cont = 1
                    if (iei == 8 && iel >= 4 && hx(substr(p, j + 10, 2)) > 1) cont = 1
                    j += 4 + iel * 2
                }
            }
            if (pid == 127) kind = "sim_download"
            else if (pid == 64) kind = "type0"
            else if (dport == 2948 || dport == 2949 || (dport >= 9200 && dport <= 9203)) kind = push(p, end, cont)
            else if (dport >= 0) kind = "port"
            else if (pid >= 65 && pid <= 71) kind = "replace"
            else if (cls == 0) kind = "class0"
            else if (int(dcs / 16) >= 12 && int(dcs / 16) <= 14) kind = "mwi"
            if (kind == "") return
            printf "%s|%s|%s|%d|%d|%s|%d|%s|%s\n", stor, idx, sender, pid, dcs, (dport >= 0 ? dport : ""), udl, epoch(sc), kind
        }
        BEGIN { P2[0] = 1; for (n = 1; n <= 8; n++) P2[n] = P2[n - 1] * 2 }
        { sub(/\r$/, "") }
        /^\+CMGL:/ {
            want = 1
            h = $0; sub(/^\+CMGL: */, "", h)
            split(h, hp, ",")
            cidx = hp[1]
            next
        }
        want && $0 ~ /^[0-9A-Fa-f]+$/ { want = 0; classify(toupper($0), cidx); next }
        { want = 0 }'
}

# --- Seen set, log, alerts -------------------------------------------------------------

_ss_ensure_dir() {
    [ -d "$SS_DIR" ] || { mkdir -p "$SS_DIR" 2>/dev/null && chmod 755 "$SS_DIR" 2>/dev/null; }
    [ -d "$SS_DIR" ]
}

_ss_seen() { [ -f "$SS_SEEN" ] && grep -qxF "$1" "$SS_SEEN" 2>/dev/null; }

_ss_mark() {
    [ -L "$SS_SEEN" ] && rm -f "$SS_SEEN"
    printf '%s\n' "$1" >> "$SS_SEEN" 2>/dev/null
    if [ "$(wc -l < "$SS_SEEN" 2>/dev/null)" -gt $((SS_SEEN_MAX + 100)) ]; then
        tail -n "$SS_SEEN_MAX" "$SS_SEEN" 2>/dev/null | _ss_write "$SS_SEEN"
    fi
}

# _ss_log_add <t> <sender> <kind> <pid> <dcs> <port|""> <len>
_ss_log_add() {
    local line
    line=$(jq -n -c --argjson t "$1" --arg s "$2" --arg k "$3" --argjson pid "$4" --argjson dcs "$5" --arg port "$6" --argjson len "$7" \
        '{t: $t, sender: $s, kind: $k, pid: $pid, dcs: $dcs, port: (if $port == "" then null else ($port | tonumber) end), len: $len}' 2>/dev/null)
    [ -n "$line" ] || return 1
    [ -L "$SS_LOG" ] && rm -f "$SS_LOG"
    printf '%s\n' "$line" >> "$SS_LOG" 2>/dev/null || return 1
    if [ "$(wc -l < "$SS_LOG" 2>/dev/null)" -gt "$SS_LOG_MAX" ]; then
        tail -n "$SS_LOG_MAX" "$SS_LOG" 2>/dev/null | _ss_write "$SS_LOG"
    fi
    return 0
}

_ss_kind_text() {
    case "$1" in
        type0) printf 'a silent SMS (type 0)' ;;
        class0) printf 'a flash SMS' ;;
        replace) printf 'a replace-type SMS' ;;
        sim_download) printf 'a message addressed to the SIM card' ;;
        wap_push) printf 'a configuration push message' ;;
        port) printf 'a binary SMS to an application port' ;;
        mwi) printf 'a message-waiting indicator' ;;
        *) printf 'an unusual SMS' ;;
    esac
}

_ss_event() { command -v append_event >/dev/null 2>&1 && append_event stealth_sms "$1" "${2:-warning}"; return 0; }

_ss_alert() {
    local ch
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send stealth_sms "$ch" && _ae_dispatch "$ch" stealth_sms "$1"
    done
    return 0
}

# One alert per flagged message, at most one per SS_ALERT_EVERY s; the rest are sent as one count.
_ss_drain_alerts() {
    local up="$1" n=0 first="" fs="" kinds="" k s msg
    [ -s "$SS_PENDING" ] || return 0
    [ "$up" -ge "$_ss_alert_next" ] || return 0
    while IFS='|' read -r k s; do
        [ -n "$k" ] || continue
        n=$((n + 1))
        if [ "$n" -eq 1 ]; then first="$k"; fs="$s"; fi
        case ",$kinds," in *",$k,"*) ;; *) kinds="${kinds:+$kinds, }$k" ;; esac
    done < "$SS_PENDING"
    rm -f "$SS_PENDING"
    [ "$n" -gt 0 ] || return 0
    if [ "$n" -eq 1 ]; then
        msg="Hidden SMS: $(_ss_kind_text "$first") from ${fs:-an unknown sender}."
    else
        msg="$n hidden SMS received since the last alert ($kinds)."
    fi
    _ss_alert_next=$((up + SS_ALERT_EVERY))
    _ss_alert "$msg"
}

# --- Check ----------------------------------------------------------------------------

_ss_pref() {
    local p
    p=$({ tr -d ' \r\n' < "$SS_PREF" | tr 'a-z' 'A-Z'; } 2>/dev/null)
    [ "$p" = "SM" ] && printf 'SM' || printf 'ME'
}

# _ss_last <status> <scanned> <new> <flagged> <me_err> <sm_err> <restore_failed> <t0>
_ss_last() {
    local now up
    now=$(date +%s)
    read -r up _ < "$SS_UPTIME" 2>/dev/null; up="${up%%.*}"
    jq -n -c --argjson t "$now" --argjson up "${up:-0}" --arg st "$1" --argjson scanned "$2" --argjson new "$3" \
        --argjson flagged "$4" --arg me "$5" --arg sm "$6" --argjson rf "$7" --argjson d $((now - $8)) \
        '{t: $t, up: $up, status: $st, scanned: $scanned, flagged: $flagged, new: $new,
          storages: {ME: (if $me == "" then null else $me end), SM: (if $sm == "" then null else $sm end)},
          restore_failed: $rf, duration_s: $d}' 2>/dev/null | _ss_write "$SS_LAST"
}

# One pass over ME and SM. Runs in a detached subshell of the poller, never in the poller itself.
_ss_job() {
    local t0 prev pref st out rc rec stor idx sender pid dcs port len t kind key new=0 flagged=0 scanned=0
    local me_err="" sm_err="" touched=0 rf=false status=ok list
    t0=$(date +%s)
    trap 'rm -f "$SS_PIDFILE" 2>/dev/null' EXIT
    out=$(QCMD_QUIET=1 qcmd 'AT+CMGF?' 2>&1); rc=$?
    prev=""
    [ "$rc" -eq 0 ] && prev=$(printf '%s\n' "$out" | tr -d '\r' | sed -n 's/^+CMGF: *\([01]\).*/\1/p' | head -n 1)
    if [ -z "$prev" ]; then
        case "$out" in *modem_busy*|*scan_in_progress*) status=busy ;; *) status=error ;; esac
        _ss_last "$status" 0 0 0 "" "" false "$t0"
        : > "$SS_RETRY_FLAG" 2>/dev/null
        return 0
    fi
    pref=$(_ss_pref)
    list=$(mktemp /tmp/qmanager_ss.XXXXXX 2>/dev/null) || return 0
    trap '_ss_restore "$prev" "$pref" >/dev/null 2>&1; rm -f "$list" "$SS_PIDFILE" 2>/dev/null; exit 1' TERM INT
    _ss_ensure_dir || { rm -f "$list"; return 0; }
    for st in ME SM; do
        out=$(QCMD_QUIET=1 qcmd "AT+CMGF=0;+CPMS=\"$st\";+CMGL=4" 2>&1); rc=$?
        if [ "$rc" -ne 0 ]; then
            case "$out" in
                *modem_busy*|*scan_in_progress*) status=busy; break ;;
            esac
            touched=1
            if [ "$st" = ME ]; then me_err="unavailable"; else sm_err="unavailable"; fi
            continue
        fi
        touched=1
        printf '%s\n' "$out" | _ss_parse "$st" > "$list" 2>/dev/null
        scanned=$((scanned + $(printf '%s\n' "$out" | grep -c '^+CMGL:')))
        while IFS='|' read -r stor idx sender pid dcs port len t kind; do
            [ -n "$kind" ] || continue
            flagged=$((flagged + 1))
            case "$t" in ''|*[!0-9]*) t="" ;; esac
            key=$(printf '%s:%s:%s' "$stor" "$idx" "${t:-0}" | md5sum 2>/dev/null | cut -c1-16)
            [ -n "$key" ] || continue
            _ss_seen "$key" && continue
            [ -n "$t" ] || t=$(date +%s)
            _ss_log_add "$t" "$sender" "$kind" "$pid" "$dcs" "$port" "$len" || continue
            _ss_mark "$key"
            new=$((new + 1))
            printf '%s|%s\n' "$kind" "$sender" >> "$SS_PENDING" 2>/dev/null
            _ss_event "Hidden SMS ($kind) from ${sender:-unknown} in $stor slot $idx"
        done < "$list"
    done
    [ "$touched" = 1 ] && { _ss_restore "$prev" "$pref" || rf=true; }
    rm -f "$list"
    [ "$status" = busy ] && : > "$SS_RETRY_FLAG" 2>/dev/null
    _ss_last "$status" "$scanned" "$new" "$flagged" "$me_err" "$sm_err" "$rf" "$t0"
    return 0
}

# _ss_restore <prev CMGF> <storage> — CMGF back to what it was, all three CPMS pointers on the saved choice.
_ss_restore() {
    QCMD_QUIET=1 qcmd "AT+CMGF=$1;+CPMS=\"$2\",\"$2\",\"$2\"" >/dev/null 2>&1 && return 0
    sleep 1
    QCMD_QUIET=1 qcmd "AT+CMGF=$1;+CPMS=\"$2\",\"$2\",\"$2\"" >/dev/null 2>&1
}

_ss_load() {
    local v
    v=$(ss_config | jq -r '.enabled' 2>/dev/null)
    _ss_en=0
    [ "$v" = true ] && _ss_en=1
    _ss_loaded=1
}

# Clear request from the CGI (www-data cannot write /usrdata).
_ss_clear() {
    rm -f "$SS_CLEAR_FLAG" 2>/dev/null
    [ -f "$SS_LOG" ] && [ ! -L "$SS_LOG" ] && : > "$SS_LOG"
    return 0
}

# Called by the poller every cycle: builtins only until the SS_GATE gate opens.
stealth_sms_tick() {
    local up rest
    read -r up rest < "$SS_UPTIME" 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_ss_next" ] || return 0
    _ss_next=$((up + SS_GATE))
    [ -e "$SS_CLEAR_FLAG" ] && _ss_clear
    if [ "$_ss_loaded" != 1 ] || [ "$up" -ge "$_ss_cfg_next" ] || [ -e "$SS_RELOAD_FLAG" ]; then
        [ -e "$SS_RELOAD_FLAG" ] && rm -f "$SS_RELOAD_FLAG" 2>/dev/null
        _ss_cfg_next=$((up + 60))
        _ss_load
    fi
    if [ "$_ss_en" != 1 ]; then
        if [ "$_ss_was_en" = 1 ]; then
            _ss_was_en=0
            rm -f "$SS_PENDING" "$SS_NOW_FLAG" "$SS_LAST" 2>/dev/null
        fi
        [ -e "$SS_NOW_FLAG" ] && rm -f "$SS_NOW_FLAG" 2>/dev/null
        return 0
    fi
    if [ "$_ss_was_en" != 1 ]; then
        _ss_was_en=1
        _ss_chk_next=$((up > SS_FIRST ? up : SS_FIRST))
    fi
    _ss_drain_alerts "$up"
    if [ -n "$_ss_pid" ]; then
        [ -d "/proc/$_ss_pid" ] && return 0
        _ss_pid=""
        if [ -e "$SS_RETRY_FLAG" ]; then
            rm -f "$SS_RETRY_FLAG" 2>/dev/null
            _ss_chk_next=$((up + SS_RETRY))
        fi
    fi
    if [ ! -e "$SS_NOW_FLAG" ] && [ "$up" -lt "$_ss_chk_next" ]; then return 0; fi
    [ "${modem_reachable:-true}" = "true" ] || return 0
    if command -v qm_long_flag_up >/dev/null 2>&1 && qm_long_flag_up; then return 0; fi
    command -v qcmd >/dev/null 2>&1 || return 0
    rm -f "$SS_NOW_FLAG" 2>/dev/null
    _ss_chk_next=$((up + SS_EVERY))
    ( _ss_job ) </dev/null >/dev/null 2>&1 &
    _ss_pid=$!
    printf '%s\n' "$_ss_pid" > "$SS_PIDFILE" 2>/dev/null && chmod 644 "$SS_PIDFILE" 2>/dev/null
    return 0
}
