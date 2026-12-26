#!/bin/sh
# gnss.sh — GNSS receiver sampling (gnss_tick, called by the poller each cycle): position, satellites,
# clock sync, interference detector, track and geofence, plus the helpers shared with the root helper and
# the CGI. See docs/reference/gnss.md.

[ -n "${_GNSS_LOADED:-}" ] && return 0
_GNSS_LOADED=1

: "${GN_CONFIG:=/etc/qmanager/gnss.json}"
: "${GN_STATUS:=/tmp/qmanager_gnss.json}"
: "${GN_CFGTXT:=/tmp/qmanager_gnss_config.txt}"
: "${GN_FIXES:=/tmp/qmanager_gnss_fixes}"
: "${GN_DIR:=/usrdata/qmanager}"
: "${GN_BASELINE:=$GN_DIR/gnss_baseline.json}"
: "${GN_EVENTS:=$GN_DIR/gnss_events.log}"
: "${GN_AUTO_MARK:=$GN_DIR/gnss_home_auto}"
: "${GN_TRACK_DIR:=$GN_DIR/gnss_track}"
: "${GN_TOWER_CONF:=${CG_TOWER_CONF:-/etc/qmanager/tower_map.json}}"
: "${GN_STATUS_SRC:=/tmp/qmanager_status.json}"
: "${GN_UPTIME:=/proc/uptime}"
: "${GN_SAMPLE:=10}"
: "${GN_GSV_EVERY:=30}"
: "${GN_BASE_EVERY:=300}"
: "${GN_BASE_READY:=72}"
: "${GN_HOLD:=120}"
GN_RELOAD="/tmp/qmanager_gnss_reload"
GN_SANE_EPOCH=1700000000
GN_BASE_MAX=288
GN_EVENTS_MAX=2000
GN_TRACK_KEEP_DAYS=30
GN_TRACK_MAX_BYTES=20971520

_gn_cr=$(printf '\r')
_gn_next=0; _gn_loaded=0; _gn_cfg_next=0
_gn_en=0; _gn_was_en=0; _gn_ts=1; _gn_ja=1; _gn_tr=0; _gn_ge=0; _gn_rad=500
_gn_home=""; _gn_avg=""
_gn_started=0; _gn_start_next=0; _gn_running=0; _gn_qgps_chk=-1000
_gn_gsv_next=0; _gn_gsv_ok=0; _gn_gsv_fail=0; _gn_gsv_at=0; _gn_nmea_next=0
_gn_fix=none; _gn_lat=""; _gn_lon=""; _gn_alt=""; _gn_hdop=""; _gn_spd=""; _gn_nsat=""; _gn_utc=""
_gn_off=""; _gn_synced_at=""; _gn_step_up=-100000; _gn_clock_was_sane=0
_gn_cg=0; _gn_ce=0; _gn_cl=0; _gn_cb=0; _gn_cq=0; _gn_sv=0; _gn_cn_cnt=0; _gn_cn10=0; _gn_cn_max=0; _gn_sats=""
_gn_moving=0; _gn_dist_home=""
_gn_state=unknown; _gn_state_up=""; _gn_since=""; _gn_cand=""; _gn_cand_up=0
_gn_bsv=""; _gn_bcn=""; _gn_bn=0; _gn_bcn_n=0; _gn_bsv_med=0; _gn_bcn_med=0; _gn_base_next=0; _gn_base_loaded=0
_gn_fixn=0; _gn_auto_done=0
_gn_geo_out=0; _gn_geo_cnt=0
_gn_track_prune=-100000; _gn_dirs_ok=0
_gn_now=""; _gn_today=""; _gn_now_ok=0

# _gn_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_gn_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Digits only, leading zeros dropped so "08" never reaches arithmetic as octal.
_gn_num() {
    local v="$1"
    while [ "${#v}" -gt 1 ] && [ "${v#0}" != "$v" ]; do v="${v#0}"; done
    printf '%s' "$v"
}

_gn_isnum() {
    case "$1" in
        ''|*[!0-9.-]*|?*-*|*.*.*|*.) return 1 ;;
        *[0-9]*) return 0 ;;
    esac
    return 1
}

# _gn_coord_ok <lat> <lon> — decimal degrees within +-90 and +-180.
_gn_coord_ok() {
    _gn_isnum "$1" && _gn_isnum "$2" || return 1
    awk -v a="$1" -v o="$2" 'BEGIN { exit !(a + 0 >= -90 && a + 0 <= 90 && o + 0 >= -180 && o + 0 <= 180) }'
}

# gnss_date_ok <year> <month> <day> — a day that exists; plain numbers without leading zeros.
gnss_date_ok() {
    local n=31
    [ "$2" -ge 1 ] && [ "$2" -le 12 ] && [ "$3" -ge 1 ] || return 1
    case "$2" in
        4|6|9|11) n=30 ;;
        2) n=28; [ $(($1 % 4)) -eq 0 ] && { [ $(($1 % 100)) -ne 0 ] || [ $(($1 % 400)) -eq 0 ]; } && n=29 ;;
    esac
    [ "$3" -le "$n" ]
}

# gnss_day_ok <YYYY-MM-DD> — safe as a file name, and a day that exists.
gnss_day_ok() {
    local y m d
    case "$1" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) return 1 ;; esac
    y="${1%%-*}"; d="${1##*-}"; m="${1#*-}"; m="${m%-*}"
    gnss_date_ok "$(_gn_num "$y")" "$(_gn_num "$m")" "$(_gn_num "$d")"
}

_gn_ensure_dirs() {
    [ "$_gn_dirs_ok" = 1 ] && return 0
    mkdir -p "$GN_DIR" "$GN_TRACK_DIR" 2>/dev/null || return 1
    chmod 755 "$GN_DIR" "$GN_TRACK_DIR" 2>/dev/null
    _gn_dirs_ok=1
}

_gn_now_get() {
    [ "$_gn_now_ok" = 1 ] && return 0
    set -- $(date '+%s %Y-%m-%d')
    _gn_now="$1"; _gn_today="$2"; _gn_now_ok=1
}

# --- Config ---------------------------------------------------------------------

# Normalised config as one JSON line; a missing or broken file means defaults (off).
gnss_config() {
    local c=""
    [ -f "$GN_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        time_sync: (.time_sync != false),
        jam_alerts: (.jam_alerts != false),
        track: (.track == true),
        geofence: {
            enabled: (.geofence.enabled == true),
            radius_m: (.geofence.radius_m | if type == "number" and . >= 50 and . <= 50000 and . == floor then . else 500 end)
        }
    }' "$GN_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"time_sync":true,"jam_alerts":true,"track":false,"geofence":{"enabled":false,"radius_m":500}}'
    printf '%s\n' "$c"
}

# gnss_config_write — stdin (one normalised JSON object) replaces the config, then the poller is told.
gnss_config_write() {
    _gn_write "$GN_CONFIG" || return 1
    : > "$GN_RELOAD" 2>/dev/null
    return 0
}

# "lat lon" of the tower-map home, empty without one.
gnss_home() {
    [ -f "$GN_TOWER_CONF" ] || return 0
    jq -r '.home // empty | select((.lat | type) == "number" and (.lon | type) == "number"
        and .lat >= -90 and .lat <= 90 and .lon >= -180 and .lon <= 180) | "\(.lat) \(.lon)"' "$GN_TOWER_CONF" 2>/dev/null
}

# gnss_home_write <lat> <lon> — sets .home in the tower-map config and keeps its other keys.
gnss_home_write() {
    _gn_coord_ok "$1" "$2" || return 1
    (
        # tower_map.sh saves tower positions in the same file and holds the same lock (the directory itself).
        if exec 8<"${GN_TOWER_CONF%/*}" && command -v flock >/dev/null 2>&1; then flock 8; fi
        cur=$(cat "$GN_TOWER_CONF" 2>/dev/null)
        [ -n "$cur" ] || cur='{}'
        printf '%s' "$cur" | jq -c --argjson a "$1" --argjson o "$2" '.home = {lat: $a, lon: $o, source: "gps"}' 2>/dev/null | _gn_write "$GN_TOWER_CONF"
    )
}

# Haversine in metres between two "lat lon" pairs (jq: BusyBox awk can be built without math).
gnss_dist() {
    jq -n -r --arg a "$1" --arg b "$2" '
        ($a | split(" ") | map(tonumber)) as $p | ($b | split(" ") | map(tonumber)) as $q
        | (3.14159265358979 / 180) as $r
        | ((($q[0] - $p[0]) * $r) / 2 | sin) as $sa | ((($q[1] - $p[1]) * $r) / 2 | sin) as $so
        | ($sa * $sa + (($p[0] * $r) | cos) * (($q[0] * $r) | cos) * $so * $so) as $h
        | 2 * 6371008.8 * ($h | sqrt | asin) | floor' 2>/dev/null
}

# gnss_epoch <y> <m> <d> <hh> <mm> <ss> — UTC epoch in _gn_ep, no forks.
gnss_epoch() {
    local y="$1" m="$2" d="$3" era yoe mp doy doe
    [ "$m" -le 2 ] && y=$((y - 1))
    era=$((y / 400)); yoe=$((y - era * 400))
    if [ "$m" -gt 2 ]; then mp=$((m - 3)); else mp=$((m + 9)); fi
    doy=$(((153 * mp + 2) / 5 + d - 1))
    doe=$((yoe * 365 + yoe / 4 - yoe / 100 + doy))
    _gn_ep=$(((era * 146097 + doe - 719468) * 86400 + $4 * 3600 + $5 * 60 + $6))
}

# --- Receiver control (AT) ----------------------------------------------------------

# 1 or 0 from AT+QGPS?, empty when the modem did not answer.
_gn_qgps_state() {
    local o
    o=$(QCMD_QUIET=1 qcmd 'AT+QGPS?' 2>/dev/null) || return 0
    case "$o" in *"+QGPS: 1"*) echo 1 ;; *"+QGPS: 0"*) echo 0 ;; esac
}

# gnss_start — NMEA source on, receiver on. qcmd hides the CME code, so 504 (already on) is told by AT+QGPS?.
gnss_start() {
    QCMD_QUIET=1 qcmd 'AT+QGPSCFG="nmeasrc",1' >/dev/null 2>&1
    QCMD_QUIET=1 qcmd 'AT+QGPS=1' >/dev/null 2>&1 && return 0
    [ "$(_gn_qgps_state)" = "1" ]
}

# gnss_stop — receiver off; 505 (not on) is told by AT+QGPS?.
gnss_stop() {
    QCMD_QUIET=1 qcmd 'AT+QGPSEND' >/dev/null 2>&1 && return 0
    [ "$(_gn_qgps_state)" = "0" ]
}

# --- Parsing ------------------------------------------------------------------------

# _gn_hdop_ok <hdop> — true when hdop is at most 2.0.
_gn_hdop_ok() {
    local i f
    _gn_isnum "$1" || return 1
    i="${1%%.*}"; [ -n "$i" ] || i=0
    [ "$i" -le 1 ] && return 0
    [ "$i" -eq 2 ] || return 1
    f="${1#*.}"; [ "$f" = "$1" ] && return 0
    case "$f" in *[!0]*) return 1 ;; esac
    return 0
}

# _gn_parse_loc <qcmd reply> — fills _gn_l_*; 0 when the reply holds a position.
_gn_parse_loc() {
    local l line="" utc lat lon hdop alt fix cog spkm spkn dt nsat r hh mi ss dd mo yy
    while IFS= read -r l; do
        l="${l%"$_gn_cr"}"
        case "$l" in '+QGPSLOC:'*) line="${l#+QGPSLOC:}"; break ;; esac
    done <<EOF
$1
EOF
    [ -n "$line" ] || return 1
    while [ "${line# }" != "$line" ]; do line="${line# }"; done
    IFS=, read -r utc lat lon hdop alt fix cog spkm spkn dt nsat <<EOF
$line
EOF
    case "$fix" in 2) _gn_l_fix=2d ;; 3) _gn_l_fix=3d ;; *) return 1 ;; esac
    _gn_coord_ok "$lat" "$lon" || return 1
    case "$lat$lon" in *[1-9]*) ;; *) return 1 ;; esac
    _gn_l_lat="$lat"; _gn_l_lon="$lon"
    _gn_isnum "$hdop" && _gn_l_hdop="$hdop" || _gn_l_hdop=""
    _gn_isnum "$alt" && _gn_l_alt="$alt" || _gn_l_alt=""
    _gn_isnum "$spkm" && _gn_l_spd="$spkm" || _gn_l_spd=""
    case "$nsat" in ''|*[!0-9]*) _gn_l_nsat="" ;; *) _gn_l_nsat=$(_gn_num "$nsat") ;; esac
    _gn_l_utc=""; _gn_l_dstr=""
    r="${utc%%.*}"
    case "$r$dt" in [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;; *) return 0 ;; esac
    ss="${r#????}"; mi="${r#??}"; mi="${mi%??}"; hh="${r%????}"
    yy="${dt#????}"; mo="${dt#??}"; mo="${mo%??}"; dd="${dt%????}"
    hh=$(_gn_num "$hh"); mi=$(_gn_num "$mi"); ss=$(_gn_num "$ss"); dd=$(_gn_num "$dd"); mo=$(_gn_num "$mo"); yy=$(_gn_num "$yy")
    [ "$hh" -lt 24 ] && [ "$mi" -lt 60 ] && [ "$ss" -lt 60 ] \
        && [ "$yy" -ge 24 ] && [ "$yy" -le 99 ] && gnss_date_ok $((2000 + yy)) "$mo" "$dd" || return 0
    gnss_epoch $((2000 + yy)) "$mo" "$dd" "$hh" "$mi" "$ss"
    _gn_l_utc="$_gn_ep"
    _gn_l_dstr=$(printf '20%02d-%02d-%02d %02d:%02d:%02d' "$yy" "$mo" "$dd" "$hh" "$mi" "$ss")
    return 0
}

# _gn_parse_gsv <qcmd reply> — counts per constellation, C/N0 stats and the satellite list from the
# GSV sentences. Returns 1 when the reply holds none.
_gn_parse_gsv() {
    local out
    out=$(printf '%s\n' "$1" | awk '
        function sysname(t) {
            if (t == "GP") return "gps"
            if (t == "GL") return "glonass"
            if (t == "GA") return "galileo"
            if (t == "GB" || t == "BD") return "beidou"
            if (t == "GQ") return "qzss"
            return ""
        }
        {
            p = index($0, "$")
            if (p == 0) next
            s = substr($0, p + 1)
            sub(/\*.*$/, "", s)
            gsub(/\r/, "", s)
            n = split(s, f, ",")
            if (substr(f[1], 3, 3) != "GSV") next
            y = sysname(substr(f[1], 1, 2))
            if (y == "") next
            seen_any = 1
            if (f[4] + 0 > hdr[y]) hdr[y] = f[4] + 0
            g = int((n - 4) / 4)
            for (i = 0; i < g; i++) {
                prn = f[5 + 4 * i]; snr = f[8 + 4 * i]
                if (prn == "") continue
                key = y ":" (prn + 0)
                if (!(key in have)) {
                    have[key] = 1; order[no++] = key; uniq[y]++; best[key] = snr
                } else if (snr != "" && (best[key] == "" || snr + 0 > best[key] + 0)) {
                    best[key] = snr
                }
            }
        }
        END {
            if (!seen_any) { print "N"; exit }
            split("gps galileo glonass beidou qzss", names, " ")
            line = ""
            for (k = 1; k <= 5; k++) {
                y = names[k]; v = hdr[y] + 0
                if (uniq[y] + 0 > v) v = uniq[y] + 0
                line = line " " v
            }
            cnt = 0; sum = 0; mx = 0; list = ""
            for (j = 0; j < no; j++) {
                key = order[j]
                if (best[key] != "" && best[key] + 0 > 0) { cnt++; sum += best[key] + 0; if (best[key] + 0 > mx) mx = best[key] + 0 }
                list = list (list == "" ? "" : ",") key ":" best[key]
            }
            avg10 = cnt ? int(sum * 10 / cnt + 0.5) : 0
            print "V" line " " cnt " " avg10 " " mx " " (list == "" ? "-" : list)
        }' 2>/dev/null)
    case "$out" in V\ *) ;; *) return 1 ;; esac
    set -- $out
    _gn_cg="$2"; _gn_ce="$3"; _gn_cl="$4"; _gn_cb="$5"; _gn_cq="$6"
    _gn_cn_cnt="$7"; _gn_cn10="$8"; _gn_cn_max="$9"
    shift 9
    _gn_sats="$1"; [ "$_gn_sats" = "-" ] && _gn_sats=""
    _gn_sv=$((_gn_cg + _gn_ce + _gn_cl + _gn_cb + _gn_cq))
    return 0
}

# --- Events and alerts ---------------------------------------------------------------

_gn_event() { command -v append_event >/dev/null 2>&1 && append_event gnss "$1" "${2:-info}"; return 0; }

# Alerts ride the Cell Guard routing (suspicious_cell) and are labelled gnss.
_gn_alert() {
    local ch
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send gnss "$ch" && _ae_dispatch "$ch" gnss "$1"
    done
    return 0
}

# _gn_log_state <t> <state> <prev> <duration> — one JSON line, capped at GN_EVENTS_MAX.
_gn_log_state() {
    local n bc
    _gn_ensure_dirs || return 0
    bc=""; [ "$_gn_bcn_med" -gt 0 ] && bc="$_gn_bcn_med"
    jq -n -c --argjson t "$1" --arg s "$2" --arg p "$3" --argjson d "$4" --arg sv "$_gn_sv" --arg cn "$_gn_cn10" \
        --arg cnn "$_gn_cn_cnt" --arg bc "$bc" \
        'def n: if . == "" then null else (try tonumber catch null) end;
         {t: $t, state: $s, prev: $p, sats_view: ($sv | n),
          cn0_avg: (if $cnn == "0" then null else (($cn | n) / 10) end),
          baseline_cn0: (if $bc == "" then null else (($bc | n) / 10) end), duration_s: $d}' 2>/dev/null >> "$GN_EVENTS" || return 0
    n=$(wc -l < "$GN_EVENTS" 2>/dev/null)
    case "$n" in ''|*[!0-9]*) return 0 ;; esac
    [ "$n" -gt "$GN_EVENTS_MAX" ] && tail -n "$GN_EVENTS_MAX" "$GN_EVENTS" | _gn_write "$GN_EVENTS"
    return 0
}

# --- Interference detector -------------------------------------------------------------

_gn_median() {
    sort -n | awk '{ a[NR] = $1 } END { if (NR == 0) print 0; else if (NR % 2) print a[(NR + 1) / 2]; else print int((a[NR / 2] + a[NR / 2 + 1]) / 2) }'
}

_gn_base_recalc() {
    _gn_bsv_med=0; _gn_bcn_med=0
    [ -n "$_gn_bsv" ] && _gn_bsv_med=$(printf '%s\n' $_gn_bsv | _gn_median)
    [ -n "$_gn_bcn" ] && _gn_bcn_med=$(printf '%s\n' $_gn_bcn | _gn_median)
}

_gn_base_load() {
    local v
    _gn_base_loaded=1
    [ -f "$GN_BASELINE" ] || return 0
    v=$(jq -r '[.sv, .cn10] | .[] | if type == "array" then (map(select(type == "number" and . >= 0) | floor | tostring) | join(" ")) else "" end' "$GN_BASELINE" 2>/dev/null)
    {
        IFS= read -r _gn_bsv
        IFS= read -r _gn_bcn
    } <<EOF
$v
EOF
    _gn_bn=0; _gn_bcn_n=0
    [ -n "$_gn_bsv" ] && _gn_bn=$(printf '%s\n' $_gn_bsv | wc -l)
    [ -n "$_gn_bcn" ] && _gn_bcn_n=$(printf '%s\n' $_gn_bcn | wc -l)
    while [ "$_gn_bn" -gt "$GN_BASE_MAX" ]; do _gn_bsv="${_gn_bsv#* }"; _gn_bn=$((_gn_bn - 1)); done
    while [ "$_gn_bcn_n" -gt "$GN_BASE_MAX" ]; do _gn_bcn="${_gn_bcn#* }"; _gn_bcn_n=$((_gn_bcn_n - 1)); done
    _gn_base_recalc
    [ "$_gn_bn" -ge "$GN_BASE_READY" ] && _gn_state=ok
    return 0
}

_gn_base_save() {
    _gn_ensure_dirs || return 0
    jq -n -c --arg sv "$_gn_bsv" --arg cn "$_gn_bcn" \
        '{sv: ($sv | split(" ") | map(select(. != "") | tonumber)), cn10: ($cn | split(" ") | map(select(. != "") | tonumber))}' 2>/dev/null \
        | _gn_write "$GN_BASELINE"
}

# Every GN_BASE_EVERY s: one sample of satellites in view and C/N0, kept while nothing looks wrong.
_gn_baseline() {
    local up="$1"
    [ "$up" -ge "$_gn_base_next" ] || return 0
    _gn_base_next=$((up + GN_BASE_EVERY))
    [ "$_gn_gsv_ok" = 1 ] && [ "$_gn_moving" = 0 ] || return 0
    case "$_gn_state" in degraded|jammed|spoofed) return 0 ;; esac
    case "$_gn_cand" in ''|ok|unknown) ;; *) return 0 ;; esac
    _gn_bsv="${_gn_bsv:+$_gn_bsv }$_gn_sv"; _gn_bn=$((_gn_bn + 1))
    [ "$_gn_bn" -gt "$GN_BASE_MAX" ] && { _gn_bsv="${_gn_bsv#* }"; _gn_bn=$((_gn_bn - 1)); }
    if [ "$_gn_cn_cnt" -gt 0 ]; then
        _gn_bcn="${_gn_bcn:+$_gn_bcn }$_gn_cn10"; _gn_bcn_n=$((_gn_bcn_n + 1))
        [ "$_gn_bcn_n" -gt "$GN_BASE_MAX" ] && { _gn_bcn="${_gn_bcn#* }"; _gn_bcn_n=$((_gn_bcn_n - 1)); }
    fi
    _gn_base_recalc
    _gn_base_save
}

# The state this sample points to, in _gn_c; empty means "no evidence, keep the state".
_gn_candidate() {
    local d
    _gn_c=""
    [ "$_gn_bn" -ge "$GN_BASE_READY" ] || { _gn_c=unknown; return 0; }
    [ "$_gn_running" = 1 ] && [ "$_gn_moving" = 0 ] || return 0
    if [ "$_gn_fix" = 3d ]; then
        if [ -n "$_gn_dist_home" ] && [ "$_gn_dist_home" -gt 2000 ]; then _gn_c=spoofed; return 0; fi
        if [ -n "$_gn_off" ] && [ "$_gn_clock_was_sane" = 1 ]; then
            d="${_gn_off#-}"
            [ "$d" -gt 30 ] && { _gn_c=spoofed; return 0; }
        fi
    fi
    [ "$_gn_gsv_ok" = 1 ] || return 0
    if [ "$_gn_fix" = none ] && [ "$_gn_bsv_med" -ge 6 ]; then
        if [ "$_gn_cn_cnt" -eq 0 ] || { [ "$_gn_bcn_med" -gt 0 ] && [ $((_gn_bcn_med - _gn_cn10)) -ge 120 ]; }; then
            _gn_c=jammed; return 0
        fi
    fi
    if [ "$_gn_cn_cnt" -gt 0 ] && [ "$_gn_bcn_med" -gt 0 ] && [ $((_gn_bcn_med - _gn_cn10)) -ge 80 ]; then _gn_c=degraded; return 0; fi
    if [ "$_gn_bsv_med" -gt 0 ] && [ $((_gn_sv * 2)) -lt "$_gn_bsv_med" ]; then _gn_c=degraded; return 0; fi
    _gn_c=ok
}

_gn_transition() {
    local new="$1" up="$2" prev="$_gn_state" dur=0 t=0 msg
    _gn_now_get
    [ "$_gn_now" -ge "$GN_SANE_EPOCH" ] && t="$_gn_now"
    [ -n "$_gn_state_up" ] && dur=$((up - _gn_state_up))
    _gn_state="$new"; _gn_state_up="$up"; _gn_cand=""
    _gn_since=""; [ "$t" -gt 0 ] && _gn_since="$t"
    case "$prev:$new" in unknown:ok|ok:unknown) return 0 ;; esac
    _gn_log_state "$t" "$new" "$prev" "$dur"
    case "$new" in
        jammed)
            msg="GPS reception is lost and the satellite signal is far weaker than usual. This can mean jamming."
            _gn_event "$msg" warning
            [ "$_gn_ja" = 1 ] && _gn_alert "$msg"
            ;;
        spoofed)
            if [ -n "$_gn_dist_home" ] && [ "$_gn_dist_home" -gt 2000 ]; then
                msg="The GPS position jumped $((_gn_dist_home / 1000)) km from home while the modem reports standing still. This can mean spoofing."
            else
                msg="The GPS time is ${_gn_off#-} s off the modem clock. This can mean spoofing."
            fi
            _gn_event "$msg" warning
            [ "$_gn_ja" = 1 ] && _gn_alert "$msg"
            ;;
        ok)
            case "$prev" in jammed|spoofed) _gn_event "GPS reception looks normal again" info ;; esac
            ;;
    esac
    return 0
}

_gn_detect() {
    local up="$1" hold
    _gn_candidate
    [ -n "$_gn_c" ] || { _gn_cand=""; return 0; }
    if [ "$_gn_c" = "$_gn_state" ]; then _gn_cand=""; return 0; fi
    if [ "$_gn_c" != "$_gn_cand" ]; then _gn_cand="$_gn_c"; _gn_cand_up="$up"; fi
    hold="$GN_HOLD"; [ "$_gn_c" = spoofed ] && hold=30
    [ $((up - _gn_cand_up)) -ge "$hold" ] && _gn_transition "$_gn_c" "$up"
    return 0
}

# --- Clock ------------------------------------------------------------------------------

# Sets the clock from a 3D fix: always when it is not set yet, or when GPS is more than 60 s ahead and
# there is no baseline to judge a time jump by. A sane clock is never stepped back.
_gn_time_sync() {
    local up="$1" step=0
    _gn_off=""
    [ -n "$_gn_l_utc" ] || return 0
    _gn_now_get
    if [ "$_gn_now" -ge "$GN_SANE_EPOCH" ]; then
        _gn_clock_was_sane=1; _gn_off=$((_gn_l_utc - _gn_now))
    else
        _gn_clock_was_sane=0
    fi
    [ "$_gn_ts" = 1 ] && [ "$_gn_fix" = 3d ] || return 0
    [ $((up - _gn_step_up)) -ge 600 ] || return 0
    if [ "$_gn_clock_was_sane" = 0 ]; then
        step=1
    elif [ "$_gn_off" -gt 60 ] && [ "$_gn_bn" -lt "$GN_BASE_READY" ]; then
        step=1
    fi
    [ "$step" = 1 ] || return 0
    _gn_step_up="$up"
    date -u -s "$_gn_l_dstr" >/dev/null 2>&1 || return 0
    _gn_now_ok=0; _gn_now_get
    _gn_synced_at="$_gn_now"
    _gn_event "Clock set from GPS time ($_gn_l_dstr UTC)" info
    _gn_off=0
}

# --- Home, geofence, track --------------------------------------------------------------

# Keeps the last good stationary fixes for the helper and sets the home once when none exists.
_gn_fixes() {
    local up="$1" m
    [ "$_gn_fix" = 3d ] && [ "$_gn_moving" = 0 ] && _gn_hdop_ok "$_gn_hdop" || return 0
    printf '%s %s %s\n' "$up" "$_gn_lat" "$_gn_lon" >> "$GN_FIXES" 2>/dev/null
    _gn_fixn=$((_gn_fixn + 1))
    [ $((_gn_fixn % 30)) -eq 0 ] || return 0
    tail -n 60 "$GN_FIXES" 2>/dev/null | _gn_write "$GN_FIXES"
    m=$(tail -n 30 "$GN_FIXES" 2>/dev/null | awk '{ a += $2; o += $3 } END { if (NR > 0) printf "%.6f %.6f", a / NR, o / NR }')
    [ -n "$m" ] || return 0
    _gn_avg="$m"
    [ -z "$_gn_home" ] && [ "$_gn_auto_done" = 0 ] && [ ! -e "$GN_AUTO_MARK" ] || return 0
    set -- $m
    gnss_home_write "$1" "$2" || return 0
    _gn_auto_done=1; _gn_home="$m"
    _gn_ensure_dirs && : > "$GN_AUTO_MARK"
    _gn_event "Home position set from GPS ($1, $2)" info
}

_gn_geofence() {
    local out=0
    [ "$_gn_ge" = 1 ] && [ -n "$_gn_home" ] && [ -n "$_gn_dist_home" ] || return 0
    [ "$_gn_dist_home" -gt "$_gn_rad" ] && out=1
    if [ "$out" = "$_gn_geo_out" ]; then _gn_geo_cnt=0; return 0; fi
    _gn_geo_cnt=$((_gn_geo_cnt + 1))
    [ "$_gn_geo_cnt" -ge 3 ] || return 0
    _gn_geo_out="$out"; _gn_geo_cnt=0
    if [ "$out" = 1 ]; then
        _gn_event "The modem left its home area ($_gn_dist_home m from home, limit ${_gn_rad} m)" warning
        _gn_alert "The modem is $_gn_dist_home m from home, beyond the ${_gn_rad} m limit."
    else
        _gn_event "The modem is back inside its home area" info
        _gn_alert "The modem is back inside its ${_gn_rad} m home area."
    fi
}

# _gn_track_trim — files older than GN_TRACK_KEEP_DAYS, then the oldest ones until under the byte cap.
_gn_track_trim() {
    local f n tdays fdays total
    _gn_now_get
    [ "$_gn_now" -ge "$GN_SANE_EPOCH" ] || return 0
    set -- $(printf '%s' "$_gn_today" | tr '-' ' ')
    gnss_epoch "$1" "$(_gn_num "$2")" "$(_gn_num "$3")" 0 0 0
    tdays=$((_gn_ep / 86400))
    for f in "$GN_TRACK_DIR"/*.csv; do
        [ -f "$f" ] || continue
        n="${f##*/}"; n="${n%.csv}"
        gnss_day_ok "$n" || continue
        set -- $(printf '%s' "$n" | tr '-' ' ')
        gnss_epoch "$1" "$(_gn_num "$2")" "$(_gn_num "$3")" 0 0 0
        fdays=$((_gn_ep / 86400))
        [ $((tdays - fdays)) -gt "$GN_TRACK_KEEP_DAYS" ] && rm -f "$f"
    done
    while :; do
        set -- "$GN_TRACK_DIR"/*.csv
        [ -f "$1" ] || break
        total=$(wc -c "$@" 2>/dev/null | tail -n 1 | awk '{ print $1 }')
        case "$total" in ''|*[!0-9]*) break ;; esac
        [ "$total" -gt "$GN_TRACK_MAX_BYTES" ] && [ $# -gt 1 ] || break
        rm -f "$1"
    done
}

# Moving fix: one CSV row (epoch,lat,lon,speed,net,band,rsrp,sinr) per sample in the day's file.
_gn_track() {
    local up="$1" sig f
    [ "$_gn_tr" = 1 ] && [ "$_gn_moving" = 1 ] || return 0
    _gn_now_get
    [ "$_gn_now" -ge "$GN_SANE_EPOCH" ] || return 0
    _gn_ensure_dirs || return 0
    sig=$(jq -r '
        def n: if type == "number" then tostring else "" end;
        def clean: if type == "string" then (explode | map(select((. >= 48 and . <= 57) or (. >= 65 and . <= 90) or (. >= 97 and . <= 122) or . == 43 or . == 45 or . == 95 or . == 46)) | implode) else "" end;
        (.network.type | clean) as $net
        | ([(.network.carrier_components // [])[] | .band | select(. != null and . != "") | tostring] | join("+") | clean) as $bands
        | (if $net == "5G-SA" then .nr else .lte end) as $r
        | [$net, (if $bands != "" then $bands else ($r.band | if type == "string" or type == "number" then (tostring | clean) else "" end) end), ($r.rsrp | n), ($r.sinr | n)] | join(",")' \
        "$GN_STATUS_SRC" 2>/dev/null)
    [ -n "$sig" ] || sig=",,,"
    f="$GN_TRACK_DIR/$_gn_today.csv"
    [ -L "$f" ] && rm -f "$f"
    printf '%s,%s,%s,%s,%s\n' "$_gn_now" "$_gn_lat" "$_gn_lon" "${_gn_spd:-0}" "$sig" >> "$f" 2>/dev/null
    if [ $((up - _gn_track_prune)) -ge 3600 ]; then
        _gn_track_prune="$up"
        _gn_track_trim
    fi
}

# --- Status ------------------------------------------------------------------------------

_gn_status_write() {
    jq -n -c --arg run "$_gn_running" --arg fix "$_gn_fix" --arg lat "$_gn_lat" --arg lon "$_gn_lon" --arg alt "$_gn_alt" \
        --arg hdop "$_gn_hdop" --arg spd "$_gn_spd" --arg nsat "$_gn_nsat" --arg sv "$_gn_sv" --arg cnc "$_gn_cn_cnt" \
        --arg cn "$_gn_cn10" --arg mx "$_gn_cn_max" --arg utc "$_gn_utc" --arg off "$_gn_off" --arg sync "$_gn_synced_at" \
        --arg st "$_gn_state" --arg since "$_gn_since" --arg up "$1" --arg sats "$_gn_sats" \
        --arg g "$_gn_cg" --arg e "$_gn_ce" --arg l "$_gn_cl" --arg b "$_gn_cb" --arg q "$_gn_cq" \
        'def n: if . == "" then null else (try tonumber catch null) end;
         {enabled: true, running: ($run == "1"), fix: $fix, lat: ($lat | n), lon: ($lon | n), alt_m: ($alt | n),
          hdop: ($hdop | n), speed_kmh: ($spd | n), sats_used: ($nsat | n), sats_view: ($sv | n),
          cn0_avg: (if $cnc == "0" then null else (($cn | n) / 10) end), cn0_max: (if $cnc == "0" then null else ($mx | n) end),
          utc: ($utc | n), clock_offset_s: ($off | n), time_synced_at: ($sync | n),
          interference: {state: $st, since: ($since | n)},
          constellations: {gps: ($g | n), galileo: ($e | n), glonass: ($l | n), beidou: ($b | n), qzss: ($q | n)},
          sats: ([$sats | split(",") | .[] | select(. != "") | split(":")
                  | {sys: .[0], prn: (.[1] | n), snr: (if (.[2] // "") == "" then null else (.[2] | n) end)}]
                 | sort_by(if .snr == null then -1 else .snr end) | reverse | .[0:40]),
          updated: ($up | n)}' 2>/dev/null | _gn_write "$GN_STATUS"
}

# --- Tick ---------------------------------------------------------------------------------

_gn_load() {
    local v
    v=$(gnss_config | jq -r '[.enabled, .time_sync, .jam_alerts, .track, .geofence.enabled, .geofence.radius_m] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $v
    [ "$#" -eq 6 ] || return 0
    _gn_en=0; _gn_ts=0; _gn_ja=0; _gn_tr=0; _gn_ge=0
    [ "$1" = true ] && _gn_en=1
    [ "$2" = true ] && _gn_ts=1
    [ "$3" = true ] && _gn_ja=1
    [ "$4" = true ] && _gn_tr=1
    [ "$5" = true ] && _gn_ge=1
    _gn_rad="$6"
    _gn_home=$(gnss_home)
    _gn_loaded=1
    [ "$_gn_en" = 1 ] && [ "$_gn_base_loaded" = 0 ] && _gn_base_load
    return 0
}

# Receiver switched off in the config: stop it once and drop the live state.
_gn_disabled() {
    _gn_was_en=0
    gnss_stop
    rm -f "$GN_STATUS" "$GN_CFGTXT" "$GN_FIXES" 2>/dev/null
    _gn_started=0; _gn_running=0; _gn_fix=none; _gn_gsv_ok=0; _gn_geo_out=0; _gn_geo_cnt=0; _gn_cand=""
    _gn_fixn=0; _gn_avg=""
}

_gn_fetch_cfg() {
    local o l
    o=$(QCMD_QUIET=1 qcmd 'AT+QGPSCFG="gnssconfig"' 2>/dev/null) || return 0
    l=$(printf '%s\n' "$o" | tr -d '\r' | grep '^+QGPSCFG:' | head -n 1)
    [ -n "$l" ] && printf '%s\n' "$l" | _gn_write "$GN_CFGTXT"
    return 0
}

_gn_no_fix() {
    _gn_fix=none; _gn_lat=""; _gn_lon=""; _gn_alt=""; _gn_hdop=""; _gn_spd=""; _gn_nsat=""; _gn_utc=""; _gn_off=""
    _gn_moving=0; _gn_dist_home=""
}

# One pass: AT+QGPSLOC (and AT+QGPSGNMEA="GSV" every GN_GSV_EVERY s), then everything derived from it.
_gn_sample() {
    local up="$1" out rc ref
    _gn_now_ok=0
    if [ "$_gn_started" != 1 ]; then
        _gn_running=0
        if [ "$up" -ge "$_gn_start_next" ]; then
            _gn_start_next=$((up + 60))
            if gnss_start; then _gn_started=1; _gn_running=1; _gn_gsv_next=0; _gn_fetch_cfg; fi
        fi
        [ "$_gn_started" = 1 ] || { _gn_no_fix; _gn_status_write "$up"; return 0; }
    fi
    out=$(QCMD_QUIET=1 qcmd 'AT+QGPSLOC=2' 2>&1)
    rc=$?
    if [ "$rc" -ne 0 ]; then
        case "$out" in *modem_busy*) return 0 ;; esac
        _gn_no_fix
        if [ $((up - _gn_qgps_chk)) -ge 60 ]; then
            _gn_qgps_chk="$up"
            if [ "$(_gn_qgps_state)" = "0" ]; then _gn_started=0; _gn_running=0; _gn_gsv_ok=0; _gn_start_next=0; fi
        fi
    elif _gn_parse_loc "$out"; then
        _gn_running=1
        _gn_fix="$_gn_l_fix"; _gn_lat="$_gn_l_lat"; _gn_lon="$_gn_l_lon"; _gn_alt="$_gn_l_alt"; _gn_hdop="$_gn_l_hdop"
        _gn_spd="$_gn_l_spd"; _gn_nsat="$_gn_l_nsat"; _gn_utc="$_gn_l_utc"
        _gn_moving=0
        case "${_gn_spd%%.*}" in ''|*[!0-9]*) ;; *) [ "${_gn_spd%%.*}" -ge 5 ] && _gn_moving=1 ;; esac
    else
        _gn_no_fix
    fi

    if [ "$_gn_started" = 1 ] && [ "$up" -ge "$_gn_gsv_next" ]; then
        _gn_gsv_next=$((up + GN_GSV_EVERY))
        out=$(QCMD_QUIET=1 qcmd 'AT+QGPSGNMEA="GSV"' 2>/dev/null)
        if [ $? -eq 0 ] && _gn_parse_gsv "$out"; then
            _gn_gsv_ok=1; _gn_gsv_fail=0; _gn_gsv_at="$up"
        else
            _gn_gsv_fail=$((_gn_gsv_fail + 1))
            if [ "$_gn_gsv_fail" -ge 3 ] && [ "$up" -ge "$_gn_nmea_next" ]; then
                _gn_nmea_next=$((up + 300))
                QCMD_QUIET=1 qcmd 'AT+QGPSCFG="nmeasrc",1' >/dev/null 2>&1
            fi
            [ $((up - _gn_gsv_at)) -gt 120 ] && { _gn_gsv_ok=0; _gn_sv=0; _gn_cn_cnt=0; _gn_sats=""; _gn_cg=0; _gn_ce=0; _gn_cl=0; _gn_cb=0; _gn_cq=0; }
        fi
    fi

    if [ "$_gn_fix" != none ]; then
        _gn_time_sync "$up"
        _gn_fixes "$up"
        ref="$_gn_home"; [ -n "$ref" ] || ref="$_gn_avg"
        _gn_dist_home=""
        if [ -n "$ref" ] && { [ "$_gn_ge" = 1 ] || [ "$_gn_bn" -ge "$GN_BASE_READY" ]; }; then
            _gn_dist_home=$(gnss_dist "$ref" "$_gn_lat $_gn_lon")
            case "$_gn_dist_home" in ''|*[!0-9]*) _gn_dist_home="" ;; esac
        fi
    else
        _gn_off=""
    fi
    _gn_detect "$up"
    _gn_geofence
    _gn_track "$up"
    _gn_baseline "$up"
    _gn_status_write "$up"
}

# Called by the poller every cycle: builtins only until the GN_SAMPLE gate opens.
gnss_tick() {
    local up rest
    read -r up rest < "$GN_UPTIME" 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_gn_next" ] || return 0
    _gn_next=$((up + GN_SAMPLE))
    if [ "$_gn_loaded" != 1 ] || [ "$up" -ge "$_gn_cfg_next" ] || [ -e "$GN_RELOAD" ]; then
        [ -e "$GN_RELOAD" ] && rm -f "$GN_RELOAD" 2>/dev/null
        _gn_cfg_next=$((up + 60))
        _gn_load
    fi
    if [ "$_gn_en" != 1 ]; then
        [ "$_gn_was_en" = 1 ] && _gn_disabled
        return 0
    fi
    _gn_was_en=1
    [ "${modem_reachable:-true}" = "true" ] || return 0
    if command -v qm_long_flag_up >/dev/null 2>&1 && qm_long_flag_up; then return 0; fi
    _gn_sample "$up"
}
