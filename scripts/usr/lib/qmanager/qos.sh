#!/bin/sh
# qos.sh — QoS class (QCI / 5QI) and AMBR of the active data context, and a watch for changes.
# Sourced by qmanager_poller (qos_tick) and cellular/qos.sh (qos_read). See docs/reference/qos.md.

[ -n "${_QOS_LOADED:-}" ] && return 0
_QOS_LOADED=1

: "${QOS_STATE:=/etc/qmanager/qos.json}"
: "${QOS_LIB:=${QM_LIB_DIR:-/usr/lib/qmanager}}"
: "${QOS_UPTIME:=/proc/uptime}"
: "${QOS_EVERY:=300}"
QOS_KEEP=20
QOS_SIMS=10
QOS_SANE_EPOCH=1700000000

_qos_next=0
_qos_pending=""

# qos_parse_rdp <eps|5gs> <cid> — reply on stdin -> "class|gbr_dl|gbr_ul|ambr_dl|ambr_ul|several", rates in kbit/s.
# 3GPP TS 27.007: +CGEQOSRDP (10.1.27) and +C5GQOSRDP (10.1.50) share fields 1-8: cid, class, guaranteed DL/UL,
# maximum DL/UL, AMBR DL/UL. Any other shape, a zero rate or class 0 stays empty rather than being guessed.
qos_parse_rdp() {
    tr '\r' '\n' | awk -v kind="$1" -v cid="$2" '
        function rate(v) { return (v ~ /^[0-9]+$/ && v + 0 > 0) ? v : "" }
        function nongbr(c) { return (c >= 5 && c <= 10) || c == 69 || c == 70 || c == 79 || c == 80 }
        function isgbr(c) { return (c >= 1 && c <= 4) || (c >= 65 && c <= 67) || (c >= 71 && c <= 76) || (c >= 82 && c <= 90) }
        BEGIN { tag = (kind == "5gs") ? "+C5GQOSRDP:" : "+CGEQOSRDP:" }
        index($0, tag) == 1 {
            line = substr($0, length(tag) + 1); gsub(/[ \t"]/, "", line)
            n = split(line, f, ",")
            if (f[1] != cid || f[2] !~ /^[0-9]+$/ || f[2] + 0 < 1 || f[2] + 0 > 254) next
            c = f[2] + 0; gd = ""; gu = ""; ad = ""; au = ""
            if (n >= 8) { gd = rate(f[3]); gu = rate(f[4]); ad = rate(f[7]); au = rate(f[8]) }
            else if (kind == "eps" && n == 6 && f[3] == "" && f[4] == "") { ad = rate(f[5]); au = rate(f[6]) }
            else if (n >= 4 && isgbr(c)) { gd = rate(f[3]); gu = rate(f[4]) }
            if (nongbr(c)) { gd = ""; gu = "" }
            if (ad != "" && au != "" && adl == "") { adl = ad; aul = au }
            if (!(c in seen)) { seen[c] = 1; nc++; last = c; if (nongbr(c)) { nn++; plain = c } }
            if (!(c in g)) g[c] = gd "|" gu
        }
        # Several flows on one context: the default one is non-GBR, so a single non-GBR class identifies it.
        END {
            c = (nc == 1) ? last : (nn == 1) ? plain : ""
            gg = (c == "") ? "|" : g[c]
            printf "%s|%s|%s|%s|%s\n", c, gg, adl, aul, (nc > 1 && c == "") ? 1 : 0
        }'
}

# qos_apn_norm <apn> — lower case, safe characters, without the ".mncXXX.mccXXX.gprs" the network appends.
qos_apn_norm() {
    printf '%s' "$1" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9._-' | sed 's/\.mnc[0-9]*\.mcc[0-9]*\.gprs$//'
}

# qos_parse_ambr <lte|nr5g> <apn> — AT+QNWCFG="…_ambr" reply on stdin -> "dl|ul" in kbit/s for that APN, or "|".
# LTE lines carry kbit/s; NR lines carry a TS 24.501 unit code before each value (as in settings.sh).
qos_parse_ambr() {
    tr '\r' '\n' | awk -v kind="$1" -v apn="$2" '
        function mult(u,   m, i) {
            if (u !~ /^[0-9]+$/ || u + 0 < 1 || u + 0 > 15) return 0
            m = 1
            for (i = 1; i <= int((u - 1) / 5); i++) m = m * 1000
            for (i = 1; i <= (u - 1) % 5; i++) m = m * 4
            return m
        }
        function num(v) { return v ~ /^[0-9]+$/ }
        index($0, "+QNWCFG: \"" kind "_ambr\",") == 1 && !done {
            gsub(/[ \t"]/, ""); n = split($0, f, ",")
            a = tolower(f[2]); sub(/\.mnc[0-9]*\.mcc[0-9]*\.gprs$/, "", a)
            if (apn == "" || a != apn) next
            if (kind == "lte") { d = num(f[3]) ? f[3] + 0 : 0; u = num(f[4]) ? f[4] + 0 : 0 }
            else { d = num(f[4]) ? mult(f[3]) * f[4] : 0; u = num(f[6]) ? mult(f[5]) * f[6] : 0 }
            if (d > 0 && u > 0) { printf "%.0f|%.0f\n", d, u; done = 1 }
        }
        END { if (!done) print "|" }'
}

# qos_read <eps|5gs> — one live reading:
#   "iccid|cid|apn|class|gbr_dl|gbr_ul|several|ambr_dl|ambr_ul|ambr_src|busy"; unread fields are empty.
# Always a subshell: cgi_at.sh redefines parse_cgcontrdp, which the poller has under the same name.
# One command per qcmd call, since an error in one member drops the whole compound.
qos_read() (
    # A silent modem must not hold the poller for the broker's full limit on every call.
    export QCMD_WAIT_MS=5000
    core="$1"; busy=0; iccid=""; cid=""; apn=""; cls=""; gdl=""; gul=""; adl=""; aul=""; several=0; src=""
    [ -f "$QOS_LIB/cgi_at.sh" ] && [ -f "$QOS_LIB/sim_db.sh" ] || return 1
    . "$QOS_LIB/cgi_at.sh"
    . "$QOS_LIB/sim_db.sh"
    command -v qlog_debug >/dev/null 2>&1 || qlog_debug() { :; }

    # Sets ans; a busy modem is noted, because then a missing value is not "not reported".
    ask() {
        if ans=$(qcmd "$1" 2>&1); then return 0; fi
        case "$ans" in *modem_busy*) busy=1 ;; esac
        ans=""
        return 1
    }

    if ask 'AT+QCCID'; then
        iccid=$(printf '%s\n' "$ans" | tr -d '\r' | sed -n 's/^+QCCID: *//p' | head -n 1)
        iccid=$(iccid_canonicalize "$iccid")
        case "$iccid" in *[!0-9A-Fa-f]*|'') iccid="" ;; esac
    fi

    detect_active_cid
    [ "$active_cid_source" = "default" ] || cid="$active_cid"
    if [ -n "$cid" ]; then
        ask "AT+CGCONTRDP=$cid" && apn=$(qos_apn_norm "$(parse_cgcontrdp_apn "$ans")")
        # The address fallback can land on the voice context; that one is not the data context.
        [ "$active_cid_source" = "cgpaddr" ] && case "$apn" in ''|ims|sos) cid="" ;; esac
    fi
    if [ -n "$cid" ]; then
        if [ "$core" = "5gs" ]; then cmd="AT+C5GQOSRDP=$cid"; tech=nr5g; else cmd="AT+CGEQOSRDP=$cid"; tech=lte; fi
        if ask "$cmd"; then
            IFS='|' read -r cls gdl gul adl aul several <<EOF
$(printf '%s\n' "$ans" | qos_parse_rdp "$core" "$cid")
EOF
            [ -n "$adl" ] && src=rdp
        fi
        if [ -z "$adl" ] && ask "AT+QNWCFG=\"${tech}_ambr\""; then
            IFS='|' read -r adl aul <<EOF
$(printf '%s\n' "$ans" | qos_parse_ambr "$tech" "$apn")
EOF
            [ -n "$adl" ] && src=qnwcfg
        fi
    fi
    printf '%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\n' \
        "$iccid" "$cid" "$apn" "$cls" "$gdl" "$gul" "$several" "$adl" "$aul" "$src" "$busy"
)

# The state file as one JSON line; missing or damaged reads as empty.
qos_state() {
    local s=""
    [ -f "$QOS_STATE" ] && s=$(jq -c 'select(type == "object" and (.sims | type) == "object" and (.history | type) == "array")' "$QOS_STATE" 2>/dev/null)
    [ -n "$s" ] || s='{"sims":{},"history":[]}'
    printf '%s\n' "$s"
}

# qos_merge <iccid> <core> <apn> <class> <dl> <ul> <src> — qos_state on stdin. Prints "none" (nothing readable),
# "same" (equal to the last known value) or the merged value, where an unread field keeps the old one.
qos_merge() {
    jq -r --arg ic "$1" --arg core "$2" --arg apn "$3" --arg c "$4" --arg dl "$5" --arg ul "$6" --arg src "$7" '
        def n: if . == "" then null else tonumber end;
        ((.sims[$ic] // {})[$core] // {}) as $b
        | {class: $b.class, dl: $b.dl, ul: $b.ul, src: $b.src, apn: $b.apn} as $old
        | ($c | n) as $class | ($dl | n) as $d
        | if $class == null and $d == null then "none"
          else {class: ($class // $old.class),
                dl: ($d // $old.dl), ul: (if $d == null then $old.ul else ($ul | n) end),
                src: (if $d == null then $old.src else $src end),
                apn: (if $apn == "" then $old.apn else $apn end)}
            | if . == $old then "same" else tojson end
          end' 2>/dev/null
}

# qos_commit <iccid> <core> <merged> <now> — store the value; a changed class or AMBR adds one history entry
# and one Network Event. A first value, or one that fills a gap, is stored without either.
qos_commit() {
    local out msg sev tmp
    out=$(qos_state | jq -c --arg ic "$1" --arg core "$2" --argjson m "$3" --argjson now "$4" \
        --argjson keep "$QOS_KEEP" --argjson sims "$QOS_SIMS" '
        ((.sims[$ic] // {})[$core] // {}) as $b
        # Two commands can report the ceiling; values from different ones are not compared.
        | ($b.src == $m.src) as $cmp
        | ([ (if $b.class != null and $b.class != $m.class then "class" else empty end),
             (if $cmp and $b.dl != null and $b.dl != $m.dl then "dl" else empty end),
             (if $cmp and $b.ul != null and $b.ul != $m.ul then "ul" else empty end) ]) as $ch
        | (if ($ch | length) == 0 then null else
            {at: $now, iccid: $ic, core: $core, changed: $ch,
             from: ($b | {class, dl, ul}), to: ($m | {class, dl, ul}),
             apn_changed: ($b.apn != null and $m.apn != null and $b.apn != $m.apn)} end) as $e
        | .sims[$ic] = ((.sims[$ic] // {}) + {($core): ($m + {at: $now, first_at: ($b.first_at // $now)})})
        | .sims |= (to_entries | sort_by([.value[] | .at] | max) | .[-$sims:] | from_entries)
        | .history = ((if $e == null then [] else [$e] end) + .history)[:$keep]
        | {state: ., entry: $e}' 2>/dev/null)
    [ -n "$out" ] || return 1
    tmp=$(mktemp "$QOS_STATE.XXXXXX" 2>/dev/null) || return 1
    if printf '%s\n' "$out" | jq -c '.state' > "$tmp" 2>/dev/null && [ -s "$tmp" ] && chmod 644 "$tmp" && mv -f "$tmp" "$QOS_STATE"; then :; else
        rm -f "$tmp"
        return 1
    fi
    msg=$(printf '%s\n' "$out" | jq -r '
        def rate: if . >= 1000 then "\((. | round) / 1000) Mbit/s" else "\(.) kbit/s" end;
        .entry | select(. != null) | . as $e
        | (if .core == "5gs" then "5QI" else "QCI" end) as $k
        | [ (if (.changed | index("class")) != null then "class \($k) \(.from.class) to \($k) \(.to.class)" else empty end),
            (if (.changed | index("dl")) != null then "download ceiling \(.from.dl | rate) to \(.to.dl | rate)" else empty end),
            (if (.changed | index("ul")) != null then "upload ceiling \(.from.ul | rate) to \(.to.ul | rate)" else empty end) ]
        | "Network priority changed: " + join(", ") + (if $e.apn_changed then "; the APN changed too" else "" end)' 2>/dev/null)
    [ -n "$msg" ] || return 0
    # Only a lower ceiling is plainly worse; a class number alone is no verdict.
    sev=$(printf '%s\n' "$out" | jq -r '.entry | . as $e
        | if ([.changed[] | select(. != "class") | select($e.to[.] < $e.from[.])] | length) > 0 then "warning" else "info" end' 2>/dev/null)
    command -v append_event >/dev/null 2>&1 && append_event qos_change "$msg" "${sev:-info}"
    return 0
}

# Called by the poller every cycle; builtins only until the 5-minute gate opens. In NSA the data context
# belongs to the LTE core, so its class is a QCI.
qos_tick() {
    local up _rest core line iccid cid apn cls gdl gul several adl aul src busy merged sig now
    { read -r up _rest < "$QOS_UPTIME"; } 2>/dev/null || return 0
    up=${up%%.*}
    [ "$up" -ge "$_qos_next" ] 2>/dev/null || return 0
    [ "${conn_internet_available:-}" = "true" ] || return 0
    [ "${t1_cfun:-}" = "1" ] || return 0
    [ "${t2_sim_status:-}" = "ready" ] || return 0
    [ "${_sim_id_pending:-0}" != "1" ] || return 0
    case "${network_type:-}" in 5G-SA) core=5gs ;; LTE|5G-NSA) core=eps ;; *) return 0 ;; esac
    _qos_next=$((up + QOS_EVERY))

    line=$(qos_read "$core") || return 0
    IFS='|' read -r iccid cid apn cls gdl gul several adl aul src busy <<EOF
$line
EOF
    merged=none
    [ -n "$iccid" ] && merged=$(qos_state | qos_merge "$iccid" "$core" "$apn" "$cls" "$adl" "$aul" "$src")
    # Unreadable is not a change, and it breaks a run of equal readings.
    case "$merged" in ''|none|same) _qos_pending=""; return 0 ;; esac
    sig="$iccid $core $merged"
    if [ "$sig" != "$_qos_pending" ]; then _qos_pending="$sig"; return 0; fi
    # Before the clock is set the value stays pending, so nothing gets a 1970 timestamp.
    now=$(date +%s)
    [ "$now" -ge "$QOS_SANE_EPOCH" ] || return 0
    if qos_commit "$iccid" "$core" "$merged" "$now"; then
        _qos_pending=""
    else
        command -v qlog_warn >/dev/null 2>&1 && qlog_warn "qos: could not store the new value in $QOS_STATE"
    fi
    return 0
}
