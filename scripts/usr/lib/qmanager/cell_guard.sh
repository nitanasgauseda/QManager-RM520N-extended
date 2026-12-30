#!/bin/sh
# cell_guard.sh — fake base station (IMSI catcher) heuristics, sourced by qmanager_poller.
# Acts only when the serving cell's identity changes, so it costs nothing on a steady link.
# Findings become "suspicious_cell" events and go out through alert_engine.sh routing.
# See docs/reference/cell-guard.md.

[ -n "${_CELL_GUARD_LOADED:-}" ] && return 0
_CELL_GUARD_LOADED=1

: "${CG_CONFIG:=/etc/qmanager/cell_guard.json}"
: "${CG_KNOWN:=/etc/qmanager/cell_guard_known}"
: "${CG_SINCE:=/etc/qmanager/cell_guard_since}"
: "${CG_TOWER_DIR:=/etc/qmanager/towers}"
: "${CG_TOWER_CONF:=/etc/qmanager/tower_map.json}"
: "${CG_GNSS:=/tmp/qmanager_gnss.json}"
: "${CG_STATUS:=/tmp/qmanager_cell_guard.json}"
: "${CG_SMS_SEEN:=/etc/qmanager/cell_guard_sms_seen}"
: "${CG_UPTIME:=/proc/uptime}"
CG_SMS_EVERY=300
CG_RELOAD_FLAG="/tmp/qmanager_cell_guard_reload"
CG_MAX_KNOWN=3000
CG_ALERT_GAP_SECS=600
CG_SANE_EPOCH=1700000000

# qm_replace <dest> — stdin replaces <dest> atomically. The temp name comes from mktemp, so a
# symlink planted at a guessable "<dest>.tmp" is never followed (root writes these files, some in
# www-data's /etc/qmanager). Empty input leaves <dest> alone; 0644 so the CGIs can still read it.
command -v qm_replace >/dev/null 2>&1 || qm_replace() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# qm_append_line <file> <line> — append, but never through a symlink planted in a directory root does not own.
command -v qm_append_line >/dev/null 2>&1 || qm_append_line() {
    [ -L "$1" ] && rm -f "$1"
    printf '%s\n' "$2" >> "$1" 2>/dev/null
}

_cg_enabled="true"
_cg_learn_hours=24
_cg_sms="true"
_cg_sms_next=0
_cg_jam="true"
_cg_jam_next=0
_cg_cfg_loaded=0
_cg_last_sig=""
_cg_clock_ok=0
_cg_last_rat=""
_cg_last_alert_up=-100000
_cg_suppressed=0
_cg_last_finding=""

_cg_up() { awk '{ print int($1) }' /proc/uptime 2>/dev/null; }

cg_load_config() {
    command -v jq >/dev/null 2>&1 || return 1
    _cg_enabled="true"; _cg_learn_hours=24
    if [ -f "$CG_CONFIG" ]; then
        _cg_enabled=$(jq -r 'if .enabled == false then "false" else "true" end' "$CG_CONFIG" 2>/dev/null)
        _cg_learn_hours=$(jq -r '.learn_hours // 24' "$CG_CONFIG" 2>/dev/null)
        _cg_sms=$(jq -r 'if .sms_guard == false then "false" else "true" end' "$CG_CONFIG" 2>/dev/null)
        _cg_jam=$(jq -r 'if .jam_guard == false then "false" else "true" end' "$CG_CONFIG" 2>/dev/null)
    fi
    case "$_cg_sms" in true|false) ;; *) _cg_sms="true" ;; esac
    case "$_cg_jam" in true|false) ;; *) _cg_jam="true" ;; esac
    case "$_cg_learn_hours" in ''|*[!0-9]*) _cg_learn_hours=24 ;; esac
    case "$_cg_enabled" in true|false) ;; *) _cg_enabled="true" ;; esac
    _cg_cfg_loaded=1
}

# Learning window: cells first seen in the first N hours are the baseline, not findings.
_cg_learning() {
    local now since
    now=$(date +%s)
    [ "$now" -ge "$CG_SANE_EPOCH" ] 2>/dev/null || return 0
    if [ ! -s "$CG_SINCE" ]; then
        printf '%s\n' "$now" | qm_replace "$CG_SINCE"
        return 0
    fi
    since=$(cat "$CG_SINCE" 2>/dev/null)
    case "$since" in ''|*[!0-9]*) return 0 ;; esac
    [ $((now - since)) -lt $((_cg_learn_hours * 3600)) ]
}

# _cg_in_db <mcc> <mnc> <radio L|N> <id> — tower known to the local OpenCelliD index or corrected by the user.
_cg_in_db() {
    local f="$CG_TOWER_DIR/$1.json" hit
    if [ -f "$CG_TOWER_CONF" ]; then
        # A position saved before v0.1.20-eu.16 has no radio in its key.
        # And a 5G one before eu.19 the station number guessed from the first 22 bits.
        hit=$(jq -r --arg k "$1-$2-$3-$4" --arg o "$1-$2-$4" --arg g "$1-$2-$3-$(($4 / 16384))" --arg h "$1-$2-$(($4 / 16384))" \
            '(.overrides // {}) | has($k) or has($o) or ($g | contains("-N-")) and (has($g) or has($h))' "$CG_TOWER_CONF" 2>/dev/null)
        [ "$hit" = "true" ] && return 0
    fi
    [ -s "$f" ] || return 2
    # 5G rows of an index built before v0.1.20-eu.19 are sums of cells that may belong to several stations.
    [ "$3" != N ] || [ "$(jq -r '.v // 1' "$f" 2>/dev/null)" -ge 2 ] 2>/dev/null || return 2
    hit=$(jq -r --arg r "$3" --argjson m "$2" --argjson e "$4" \
        'any(.towers[]; .r == $r and .m == $m and .e == $e)' "$f" 2>/dev/null)
    [ "$hit" = "true" ]
}

# _cg_tower_pos <mcc> <mnc> <radio> <id> — "lat lon" (user correction wins), or nothing.
_cg_tower_pos() {
    local p=""
    [ -f "$CG_TOWER_CONF" ] && p=$(jq -r --arg k "$1-$2-$3-$4" --arg o "$1-$2-$4" --arg g "$1-$2-N-$(($4 / 16384))" --arg h "$1-$2-$(($4 / 16384))" --arg r "$3" \
        '(.overrides // {}) | .[$k] // .[$o] // (if $r == "N" then .[$g] // .[$h] else null end) // empty | "\(.lat) \(.lon)"' "$CG_TOWER_CONF" 2>/dev/null)
    if [ -z "$p" ] && [ -s "$CG_TOWER_DIR/$1.json" ]; then
        p=$(jq -r --arg r "$3" --argjson m "$2" --argjson e "$4" \
            'first(.towers[] | select(.r == $r and .m == $m and .e == $e) | "\(.la) \(.lo)") // empty' \
            "$CG_TOWER_DIR/$1.json" 2>/dev/null)
    fi
    printf '%s' "$p"
}

_cg_home() {
    [ -f "$CG_TOWER_CONF" ] && jq -r '.home // empty | "\(.lat) \(.lon)"' "$CG_TOWER_CONF" 2>/dev/null
}

# Haversine in metres between "lat lon" pairs. jq, not awk: BusyBox awk can be built without math.
_cg_dist() {
    jq -n -r --arg a "$1" --arg b "$2" '
        ($a | split(" ") | map(tonumber)) as $p | ($b | split(" ") | map(tonumber)) as $q
        | (3.14159265358979 / 180) as $r
        | ((($q[0] - $p[0]) * $r) / 2 | sin) as $sa | ((($q[1] - $p[1]) * $r) / 2 | sin) as $so
        | ($sa * $sa + (($p[0] * $r) | cos) * (($q[0] * $r) | cos) * $so * $so) as $h
        | 2 * 6371008.8 * ($h | sqrt | asin) | floor' 2>/dev/null
}

_cg_status_write() {
    local known=0 learning=false
    [ -f "$CG_KNOWN" ] && known=$(wc -l < "$CG_KNOWN" 2>/dev/null | tr -d ' ')
    _cg_learning && learning=true
    jq -n -c --argjson known "${known:-0}" --argjson learning "$learning" \
        --arg since "$(cat "$CG_SINCE" 2>/dev/null)" --arg enabled "$_cg_enabled" \
        --arg last "$_cg_last_finding" --argjson ts "$(date +%s)" \
        '{enabled: ($enabled == "true"), learning: $learning, since: ($since | tonumber? // null),
          known_cells: $known, last_finding: $last, updated: $ts}' \
        2>/dev/null | qm_replace "$CG_STATUS"
}

# Raise one finding: an event every time; a warning also alerts, at most once per CG_ALERT_GAP_SECS.
# _cg_finding <text> [severity] [logged] — "logged": the change is in netlog already, so no second line there.
_cg_finding() {
    local msg="$1" sev="${2:-warning}" now ch
    _cg_last_finding="$msg"
    append_event "suspicious_cell" "$msg" "$sev"
    [ "$sev" = "warning" ] || return 0
    [ "${3:-}" = logged ] || { command -v netlog_add >/dev/null 2>&1 && netlog_add now guard "$msg"; }
    now=$(_cg_up)
    case "$now" in ''|*[!0-9]*) now=0 ;; esac
    if [ $((now - _cg_last_alert_up)) -lt "$CG_ALERT_GAP_SECS" ]; then
        _cg_suppressed=$((_cg_suppressed + 1))
        return 0
    fi
    if [ "$_cg_suppressed" -gt 0 ]; then
        msg="$msg (+${_cg_suppressed} more since the last alert)"
        _cg_suppressed=0
    fi
    _cg_last_alert_up="$now"
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send suspicious_cell "$ch" && _ae_dispatch "$ch" suspicious_cell "Suspicious cell: $msg"
    done
    return 0
}

# Known cells: radio|cell|tac|pci|channel|first seen|width|network. The network ("246-01") tells two operators' cells with
# one number apart. Lines written before v0.1.20-eu.19 have none: they still answer, but as unconfirmed (_cg_known_get
# prints them without a network), and the first reading on a named network takes them over.
_cg_known_get() {
    [ -s "$CG_KNOWN" ] || return 0
    awk -F'|' -v k="$1" -v n="${2:-}" '$1 "|" $2 == k { if ($8 == n) { print; f = 1; exit } if ($8 == "") old = $0 } END { if (!f && old != "") print old }' "$CG_KNOWN" 2>/dev/null
}

_cg_known_put() {
    { awk -F'|' -v k="$1" -v n="${3:-}" '!($1 "|" $2 == k && ($8 == n || $8 == ""))' "$CG_KNOWN" 2>/dev/null; printf '%s\n' "$2${3:+|$3}"; } \
        | tail -n "$CG_MAX_KNOWN" | qm_replace "$CG_KNOWN"
}

# _cg_cell_changed <eNB> <cell id> <what> <old> <new> — keep a settings change of a known cell for the operator report.
_cg_cell_changed() {
    [ -n "$4" ] && [ -n "$5" ] && [ "$4" != "$5" ] || return 0
    command -v netlog_add >/dev/null 2>&1 && netlog_add now cell "$@"
    return 0
}

# _cg_sim_net <imsi> — "mcc mnc" of the SIM's own network, or nothing when the MNC length is not certain.
# An MNC has two or three digits, fixed per country: these countries use three, 405 (India) uses both.
_cg_sim_net() {
    local n
    case "$1" in ''|*[!0-9]*) return 0 ;; ??????*) ;; *) return 0 ;; esac
    case "$1" in
        405*) return 0 ;;
        30[2]*|31[0-6]*|334*|338*|342*|344*|346*|348*|354*|356*|358*|360*|365*|376*|708*|722*|732*|750*) n="${1#???}"; n="${n%"${n#???}"}" ;;
        *) n="${1#???}"; n="${n%"${n#??}"}" ;;
    esac
    while [ "${#n}" -gt 1 ] && [ "${n#0}" != "$n" ]; do n="${n#0}"; done
    printf '%s %s' "${1%"${1#???}"}" "$n"
}

# _cg_check_cell — compare the serving cell against what this location has seen before.
_cg_check_cell() {
    local radio id cid tac pci arfcn sig key prev mcc mnc label learning=0 bw="" net=""
    if [ "$network_type" = "5G-SA" ] && [ -n "$nr_cell_id" ]; then
        # Which part of a 5G cell number is the base station differs between networks: the whole number stands for it.
        radio=N; cid="$nr_cell_id"; id="$nr_cell_id"; tac="$nr_tac"; pci="$nr_pci"; arfcn="$nr_arfcn"; label="5G cell"
    elif [ -n "$lte_cell_id" ]; then
        radio=L; cid="$lte_cell_id"; id="$lte_enodeb_id"; tac="$lte_tac"; pci="$lte_pci"; arfcn="$lte_earfcn"; label="eNB"
    else
        return 0
    fi
    case "$cid$id" in *[!0-9]*|'') return 0 ;; esac

    # The LTE bandwidth index (0-5) is part of a cell's settings; SA has none here.
    [ "$radio" = L ] && case "${lte_bandwidth:-}" in [0-5]) bw="$lte_bandwidth" ;; esac
    [ -n "${serving_mcc:-}" ] && [ -n "${serving_mnc:-}" ] && net="$serving_mcc-$serving_mnc"
    sig="$radio|$cid|$tac|$pci|$arfcn|$bw|$net"
    [ "$sig" = "$_cg_last_sig" ] && return 0
    # Every boot starts in 1970, which _cg_learning reads as "learning": with a baseline in place the cell
    # waits for the clock (_cg_last_sig stays unset) instead of being saved as known without a word.
    if [ "$_cg_clock_ok" != 1 ] && [ -s "$CG_KNOWN" ]; then
        [ "$(date +%s)" -ge "$CG_SANE_EPOCH" ] 2>/dev/null || return 0
        _cg_clock_ok=1
    fi
    _cg_last_sig="$sig"

    # The network that serves, where the modem names it. The SIM's own only stands in at home: when roaming it
    # is another one, and a wrong network would call every tower unknown.
    mcc=""; mnc=""
    if [ -n "${serving_mcc:-}" ] && [ -n "${serving_mnc:-}" ]; then
        mcc="$serving_mcc"; mnc=$(printf '%s' "$serving_mnc" | sed 's/^0*//'); [ -n "$mnc" ] || mnc=0
    elif [ "${_wt_roam_state:-}" != roaming ]; then
        mnc=$(_cg_sim_net "${boot_imsi:-}"); mcc="${mnc%% *}"; mnc="${mnc#* }"
    fi
    key="$radio|$cid"
    _cg_learning && learning=1
    prev=$(_cg_known_get "$key" "$net")

    if [ -z "$prev" ]; then
        _cg_known_put "$key" "$key|$tac|$pci|$arfcn|$(date +%s)|$bw" "$net"
        [ "$learning" = "1" ] && return 0
        local in_db=2
        case "$mcc" in [0-9][0-9][0-9]) _cg_in_db "$mcc" "$mnc" "$radio" "$id"; in_db=$? ;; esac
        case $in_db in
            0) append_event "new_cell" "New cell $label $id (PCI $pci, TAC $tac)" "info" ;;
            1) _cg_finding "$label $id (PCI $pci, TAC $tac) was never seen here and is not in the tower database" ;;
            *) append_event "new_cell" "New cell $label $id (PCI $pci, TAC $tac)" "info" ;;
        esac
        _cg_check_distance "$mcc" "$mnc" "$radio" "$id" "$label"
        return 0
    fi

    # Known cell: a real cell keeps its TAC, PCI and channel.
    local ptac ppci parfcn
    ptac=$(printf '%s' "$prev" | cut -d'|' -f3)
    ppci=$(printf '%s' "$prev" | cut -d'|' -f4)
    parfcn=$(printf '%s' "$prev" | cut -d'|' -f5)
    local line pbw
    pbw=$(printf '%s' "$prev" | cut -d'|' -f7)
    if [ -n "$net" ] && [ -z "$(printf '%s' "$prev" | cut -d'|' -f8)" ]; then
        # Learned before the network was noted: it may have been another operator's cell, so a difference proves nothing.
        _cg_known_put "$key" "$key|${tac:-$ptac}|${pci:-$ppci}|${arfcn:-$parfcn}|$(printf '%s' "$prev" | cut -d'|' -f6)|${bw:-$pbw}" "$net"
        return 0
    fi
    # A reading without a value keeps the known one: a gap is not a change.
    tac="${tac:-$ptac}"; pci="${pci:-$ppci}"; arfcn="${arfcn:-$parfcn}"; bw="${bw:-$pbw}"
    line="$key|$tac|$pci|$arfcn|$(printf '%s' "$prev" | cut -d'|' -f6)|$bw"
    # Hopping between two known cells must not rewrite the file on flash each time.
    [ "$line${net:+|$net}" = "$prev" ] || _cg_known_put "$key" "$line" "$net"
    _cg_cell_changed "$id" "$cid" tac "$ptac" "$tac"
    _cg_cell_changed "$id" "$cid" pci "$ppci" "$pci"
    _cg_cell_changed "$id" "$cid" channel "$parfcn" "$arfcn"
    _cg_cell_changed "$id" "$cid" bw "$pbw" "$bw"
    if [ -n "$ptac" ] && [ -n "$tac" ] && [ "$ptac" != "$tac" ]; then
        _cg_finding "$label $id now reports TAC $tac (it was $ptac)" warning logged
    elif [ -n "$ppci" ] && [ -n "$pci" ] && [ "$ppci" != "$pci" ]; then
        _cg_finding "$label $id cell $cid now uses PCI $pci (it was $ppci)" "info"
    elif [ -n "$parfcn" ] && [ -n "$arfcn" ] && [ "$parfcn" != "$arfcn" ]; then
        _cg_finding "$label $id cell $cid moved to channel $arfcn (it was $parfcn)" "info"
    fi
    [ "$learning" = "1" ] || _cg_check_distance "$mcc" "$mnc" "$radio" "$id" "$label"
}

# A fake station is usually close: timing advance near zero while the real tower is far away.
_cg_check_distance() {
    local home pos dist ta
    [ "$3" = "L" ] || return 0
    ta="${lte_ta:-}"
    case "$ta" in ''|*[!0-9]*) return 0 ;; esac
    home=$(_cg_home); [ -n "$home" ] || return 0
    pos=$(_cg_tower_pos "$1" "$2" "$3" "$4"); [ -n "$pos" ] || return 0
    dist=$(_cg_dist "$home" "$pos")
    case "$dist" in ''|*[!0-9]*) return 0 ;; esac
    if [ "$ta" -le 2 ] && [ "$dist" -gt 1500 ]; then
        _cg_finding "$5 $4 is about $((dist / 100))00 m away, but timing advance $ta puts the transmitter within 160 m"
    fi
}

# 2G/3G is where an IMSI catcher can run without mutual authentication. Many networks still run them, so a
# network that used one while Cell Guard was learning is noted, not reported. cg_legacy_net is "mcc-mnc" of the
# network that serves, or empty.
_cg_check_rat() {
    local rat="${cg_legacy_rat:-}" net="${cg_legacy_net:-}" key on=""
    [ "$rat" = "$_cg_last_rat" ] && return 0
    _cg_last_rat="$rat"
    [ -n "$rat" ] || return 0
    [ -n "$net" ] && on=" on network $net"
    key="R|${rat%% *}-$net"
    if [ -n "$net" ] && [ -n "$(_cg_known_get "$key")" ]; then
        append_event "network_mode" "The modem is on $rat$on, as before" "info"
    elif [ -n "$net" ] && _cg_learning; then
        _cg_known_put "$key" "$key||||$(date +%s)|"
    else
        _cg_finding "The modem dropped to $rat$on. 2G and 3G protect less than 4G and 5G, and this network was not seen using them here"
    fi
    return 0
}

# _cg_sms_classify — read +CMGL (PDU mode) output on stdin; print "reasons|sender|pdu" for
# SMS-DELIVER messages whose header marks them as silent, flash, SIM-directed or binary pushes.
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".
_cg_sms_classify() {
    awk '
        function hx(s,   i, v, c) {
            v = 0
            for (i = 1; i <= length(s); i++) {
                c = index("0123456789ABCDEF", substr(s, i, 1)) - 1
                if (c < 0) return -1
                v = v * 16 + c
            }
            return v
        }
        function classify(p,   pos, sl, fo, udhi, oal, toa, oct, oa, sender, i, pid, dcs, udl, r, cls, udhl, j, end, iei, iel, port, wsp, ct) {
            sl = hx(substr(p, 1, 2))
            pos = 3 + sl * 2
            fo = hx(substr(p, pos, 2)); pos += 2
            if (fo < 0 || fo % 4 != 0) return
            udhi = int(fo / 64) % 2
            oal = hx(substr(p, pos, 2)); pos += 2
            toa = hx(substr(p, pos, 2)); pos += 2
            oct = int((oal + 1) / 2)
            oa = substr(p, pos, oct * 2); pos += oct * 2
            if (int(toa / 16) % 8 == 5) {
                sender = "alphanumeric sender"
            } else {
                sender = ""
                for (i = 1; i < length(oa); i += 2) sender = sender substr(oa, i + 1, 1) substr(oa, i, 1)
                sub(/F$/, "", sender)
                if (int(toa / 16) % 8 == 1) sender = "+" sender
            }
            pid = hx(substr(p, pos, 2)); pos += 2
            dcs = hx(substr(p, pos, 2)); pos += 2
            pos += 14
            udl = hx(substr(p, pos, 2)); pos += 2
            if (pid < 0 || dcs < 0 || udl < 0) return
            r = ""
            if (pid == 64) r = r ",type0"
            else if (pid >= 65 && pid <= 71) r = r ",replace"
            else if (pid == 127) r = r ",sim_download"
            cls = -1
            if (int(dcs / 64) == 0 && int(dcs / 16) % 2 == 1) cls = dcs % 4
            if (int(dcs / 16) == 15) cls = dcs % 4
            if (cls == 0) r = r ",flash"
            if (udl == 0) r = r ",empty"
            if (udhi) {
                udhl = hx(substr(p, pos, 2))
                j = pos + 2
                end = j + udhl * 2
                while (udhl > 0 && j < end) {
                    iei = hx(substr(p, j, 2)); iel = hx(substr(p, j + 2, 2))
                    if (iel < 0) break
                    port = -1
                    if (iei == 5) port = hx(substr(p, j + 4, 4))
                    if (iei == 4) port = hx(substr(p, j + 4, 2))
                    if (port == 2948 || port == 2949) {
                        # WAP push: MMS notifications (content type 0x3E) are normal; anything else is a config push.
                        wsp = end
                        ct = hx(substr(p, wsp + 6, 2))
                        if (ct != 190) r = r ",wap_push"
                    } else if (port >= 0) {
                        r = r ",port" port
                    }
                    j += 4 + iel * 2
                }
            }
            if (r != "") print substr(r, 2) "|" sender "|" p
        }
        { sub(/\r$/, "") }
        /^\+CMGL:/ { want = 1; next }
        want && $0 ~ /^[0-9A-Fa-f]+$/ { want = 0; classify(toupper($0)); next }
        { want = 0 }'
}

_cg_sms_reason_text() {
    case "$1" in
        type0*) printf 'a silent SMS (type 0), which phones never show and which can be used to locate a device' ;;
        *sim_download*) printf 'a message addressed to the SIM card itself (SIM data download)' ;;
        *wap_push*) printf 'a configuration push message' ;;
        *replace*) printf 'a replace-type SMS that overwrites an earlier message' ;;
        *flash*) printf 'a flash SMS (shown once, not stored)' ;;
        *port*) printf 'a binary SMS to application port %s' "$(printf '%s' "$1" | sed 's/.*port\([0-9]*\).*/\1/')" ;;
        *empty*) printf 'an empty SMS' ;;
        *) printf 'an unusual SMS' ;;
    esac
}

# Every CG_SMS_EVERY seconds: list stored SMS in PDU mode and report new suspicious ones once.
_cg_check_sms() {
    [ "$_cg_sms" = "true" ] || return 0
    local up out line reasons sender pdu key sev list
    # Builtin read: this throttle runs every poll cycle and must not fork.
    read -r up line < "$CG_UPTIME" 2>/dev/null || return 0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_cg_sms_next" ] || return 0
    _cg_sms_next=$((up + CG_SMS_EVERY))
    # The Hidden SMS detector (stealth_sms.sh) does the same job and reads both storages: when it
    # is on, skip this one so a single message is not reported, and alerted, twice.
    grep -q '"enabled"[[:space:]]*:[[:space:]]*true' /etc/qmanager/stealth_sms.json 2>/dev/null && return 0
    command -v qcmd >/dev/null 2>&1 || return 0
    # One compound command: nothing can switch the SMS mode back to text between the two.
    out=$(qcmd 'AT+CMGF=0;+CMGL=4' 2>/dev/null) || return 0
    # Root writes here: a mktemp name, never a guessable /tmp path a symlink could be planted on.
    list=$(mktemp /tmp/qmanager_cg_sms.XXXXXX 2>/dev/null) || return 0
    printf '%s\n' "$out" | _cg_sms_classify > "$list" 2>/dev/null
    while IFS='|' read -r reasons sender pdu; do
        [ -n "$pdu" ] || continue
        key=$(printf '%s' "$pdu" | md5sum 2>/dev/null | cut -c1-16)
        grep -qxF "$key" "$CG_SMS_SEEN" 2>/dev/null && continue
        qm_append_line "$CG_SMS_SEEN" "$key"
        sev=warning
        case "$reasons" in type0*|*sim_download*|*wap_push*) ;; *) sev=info ;; esac
        _cg_sms_finding "Suspicious SMS from ${sender:-an unknown sender}: $(_cg_sms_reason_text "$reasons")" "$sev"
    done < "$list"
    rm -f "$list"
    if [ -f "$CG_SMS_SEEN" ] && [ ! -L "$CG_SMS_SEEN" ] && [ "$(wc -l < "$CG_SMS_SEEN")" -gt 300 ]; then
        tail -n 200 "$CG_SMS_SEEN" 2>/dev/null | qm_replace "$CG_SMS_SEEN"
    fi
    return 0
}

# --- Jamming: signal quality collapses while signal strength stays put --------------------------
# Per radio, against a slow average for the serving cell; thresholds and the recovery rule are in
# docs/reference/cell-guard.md.
CG_JAM_EVERY=10
CG_JAM_LEARN=30
CG_JAM_HOLD=180          # seconds it has to last
CG_JAM_READINGS=6       # and different readings that show it: with no page open the modem is read once a minute
CG_JAM_GAP=150          # a longer silence between two readings starts over
CG_JAM_DROP=10
CG_JAM_RSRP=4

# _cg_int <var> <value> — sets var to whole dB from "-12", "7.5" or "-3.2", or empty. No subshell.
_cg_int() {
    local v="${2%%.*}"
    case "${v#-}" in ''|*[!0-9]*) v="" ;; esac
    eval "$1=\$v"
}

_cg_jam_one() {
    local r="$1" label="$2" cell="$3" up="$7" q p rs n bad alarm good q10 p10 r10 dq dp msg prev since last
    _cg_int q "$4"; _cg_int p "$5"; _cg_int rs "$6"
    eval "n=\${_cg_j${r}_n:-0} bad=\${_cg_j${r}_bad:-0} alarm=\${_cg_j${r}_alarm:-0} good=\${_cg_j${r}_good:-0}"
    eval "q10=\${_cg_j${r}_q10:-} p10=\${_cg_j${r}_p10:-} r10=\${_cg_j${r}_r10:-}"
    eval "since=\${_cg_j${r}_since:-0} last=\${_cg_j${r}_last:-0}"
    if [ -z "$cell" ] || [ -z "$q" ] || [ -z "$p" ]; then
        return 0
    fi
    if [ $((up - last)) -gt "$CG_JAM_GAP" ]; then bad=0; good=0; fi
    eval "prev=\${_cg_j${r}_cell:-}"
    if [ "$cell" != "$prev" ]; then
        eval "_cg_j${r}_cell=\$cell"
        n=0; bad=0; alarm=0; good=0; since=0; q10=$((q * 10)); p10=$((p * 10)); r10=""
        [ -n "$rs" ] && r10=$((rs * 10))
    fi
    if [ "$n" -lt "$CG_JAM_LEARN" ]; then
        n=$((n + 1))
        q10=$((q10 + (q * 10 - q10) / 4)); p10=$((p10 + (p * 10 - p10) / 4))
        if [ -n "$rs" ]; then r10=$(( ${r10:-$((rs * 10))} + (rs * 10 - ${r10:-$((rs * 10))}) / 4 )); fi
    else
        dq=$(( (q10 - q * 10) / 10 )); dp=$(( (p10 - p * 10) / 10 ))
        if [ "$dq" -ge "$CG_JAM_DROP" ] && [ "$dp" -le "$CG_JAM_RSRP" ]; then
            [ "$bad" -gt 0 ] || since="$up"
            bad=$((bad + 1)); good=0
            if [ "$alarm" = "0" ] && [ "$bad" -ge "$CG_JAM_READINGS" ] && [ $((up - since)) -ge "$CG_JAM_HOLD" ]; then
                alarm=1
                msg="Strong interference on $label cell $cell, possibly jamming: signal quality fell from $((q10 / 10)) to $q dB SINR for $(((up - since) / 60)) minutes ($bad readings) while signal strength stayed at $p dBm"
                if [ -n "$rs" ] && [ -n "$r10" ] && [ $((rs - r10 / 10)) -ge 3 ]; then
                    msg="$msg and the received power rose by $((rs - r10 / 10)) dB"
                fi
                _cg_finding "$msg"
            fi
        else
            bad=0
            if [ "$alarm" = "1" ]; then
                if [ "$dq" -le 5 ]; then good=$((good + 1)); else good=0; fi
                if [ "$good" -ge 6 ]; then
                    alarm=0; good=0
                    _cg_finding "Signal quality on $label cell $cell is back to normal ($q dB SINR)" "info"
                fi
            else
                # The average follows slow, real changes (weather, foliage) but not a sudden collapse.
                q10=$((q10 + (q * 10 - q10) / 32)); p10=$((p10 + (p * 10 - p10) / 32))
                if [ -n "$rs" ]; then r10=$(( ${r10:-$((rs * 10))} + (rs * 10 - ${r10:-$((rs * 10))}) / 32 )); fi
            fi
        fi
    fi
    eval "_cg_j${r}_since=\$since _cg_j${r}_last=\$up"
    eval "_cg_j${r}_n=\$n _cg_j${r}_bad=\$bad _cg_j${r}_alarm=\$alarm _cg_j${r}_good=\$good"
    eval "_cg_j${r}_q10=\$q10 _cg_j${r}_p10=\$p10 _cg_j${r}_r10=\$r10"
}

_cg_check_jam() {
    local up _
    [ "$_cg_jam" = "true" ] || return 0
    # Builtin read, not $(_cg_up): this runs every poll cycle and must not fork.
    read -r up _ < "$CG_UPTIME" 2>/dev/null || return 0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_cg_jam_next" ] || return 0
    # One reading of the modem counts once, however often this check runs.
    [ "${_QENG_SEQ:-$up}" != "${_cg_jam_seq:-}" ] || return 0
    _cg_jam_seq="${_QENG_SEQ:-$up}"
    _cg_jam_next=$((up + CG_JAM_EVERY))
    case "${lte_cell_id:-}" in ''|*[!0-9]*) ;; *)
        _cg_jam_one L LTE "${lte_enodeb_id:-?}/$lte_cell_id" "${lte_sinr:-}" "${lte_rsrp:-}" "${lte_rssi:-}" "$up" ;;
    esac
    case "${nr_pci:-}" in ''|*[!0-9]*) ;; *)
        _cg_jam_one N 5G "PCI $nr_pci" "${nr_sinr:-}" "${nr_rsrp:-}" "" "$up" ;;
    esac
    return 0
}

# --- Unexplained cell changes ---------------------------------------------------------------------
# A network moves a modem off a cell when its signal gets poor. Leaving a strong cell for a clearly
# weaker one, or hopping many times in a few minutes, is worth a note (info only, never an alert).
CG_MV_GOOD_RSRP=-100
CG_MV_GOOD_SINR=5
CG_MV_DROP=8
CG_MV_MANY=8
_cg_mv_key=""; _cg_mv_p=""; _cg_mv_q=""; _cg_mv_n=0; _cg_mv_win=0; _cg_mv_said=-100000; _cg_mv_many_said=-100000

_cg_check_move() {
    local key p q up _
    case "${lte_cell_id:-}" in ''|*[!0-9]*) return 0 ;; esac
    [ "${network_type:-}" = "5G-SA" ] && return 0
    key="${lte_enodeb_id:-?}/$lte_cell_id"
    _cg_int p "${lte_rsrp:-}"; _cg_int q "${lte_sinr:-}"
    if [ "$key" = "$_cg_mv_key" ] || [ -z "$_cg_mv_key" ]; then
        _cg_mv_key="$key"
        [ -n "$p" ] && _cg_mv_p="$p"
        [ -n "$q" ] && _cg_mv_q="$q"
        return 0
    fi
    read -r up _ < "$CG_UPTIME" 2>/dev/null || up=0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) up=0 ;; esac
    if [ $((up - _cg_mv_win)) -gt 600 ]; then _cg_mv_win="$up"; _cg_mv_n=0; fi
    _cg_mv_n=$((_cg_mv_n + 1))
    if [ -n "$p" ] && [ -n "$_cg_mv_p" ] && [ -n "$_cg_mv_q" ] \
        && [ "$_cg_mv_p" -ge "$CG_MV_GOOD_RSRP" ] && [ "$_cg_mv_q" -ge "$CG_MV_GOOD_SINR" ] \
        && [ $((_cg_mv_p - p)) -ge "$CG_MV_DROP" ] && [ $((up - _cg_mv_said)) -ge 600 ]; then
        _cg_mv_said="$up"
        _cg_finding "The network moved the modem from cell $_cg_mv_key ($_cg_mv_p dBm, $_cg_mv_q dB SINR) to the weaker cell $key ($p dBm) although the signal was good" "info"
    elif [ "$_cg_mv_n" -ge "$CG_MV_MANY" ] && [ $((up - _cg_mv_many_said)) -ge 1800 ]; then
        _cg_mv_many_said="$up"
        _cg_finding "The serving cell changed $_cg_mv_n times in 10 minutes" "info"
    fi
    _cg_mv_key="$key"; _cg_mv_p="$p"; _cg_mv_q="$q"
}

# The same LTE cell suddenly "moving" by >= ~1 km (13 TA steps of 78 m) for at least 60 s can mean
# a second transmitter copying its identity. TA 0 means no reading. Info only, 0 forks.
CG_TA_JUMP=13
CG_TA_HOLD=60
CG_TA_READINGS=3        # different readings that show the jump
_cg_ta_key=""; _cg_ta_ref=""; _cg_ta_since=""; _cg_ta_said=-100000

_cg_check_ta() {
    local key ta d up dir _
    case "${lte_cell_id:-}" in ''|*[!0-9]*) return 0 ;; esac
    # Timing advance is read every 45 s to 5 min: between two readings there is nothing new to judge.
    if [ -n "${_LTE_TA_SEQ:-}" ]; then
        [ "$_LTE_TA_SEQ" != "${_cg_ta_seq:-}" ] || return 0
        _cg_ta_seq="$_LTE_TA_SEQ"
    fi
    key="${lte_enodeb_id:-?}/$lte_cell_id"
    _cg_int ta "${lte_ta:-}"
    case "$ta" in ''|-*|0) return 0 ;; esac
    if [ "$key" != "$_cg_ta_key" ] || [ -z "$_cg_ta_ref" ]; then
        _cg_ta_key="$key"; _cg_ta_ref="$ta"; _cg_ta_since=""; _cg_ta_n=0
        return 0
    fi
    d=$((ta - _cg_ta_ref)); d=${d#-}
    if [ "$d" -lt "$CG_TA_JUMP" ]; then
        _cg_ta_ref="$ta"; _cg_ta_since=""; _cg_ta_n=0
        return 0
    fi
    _cg_ta_n=$((${_cg_ta_n:-0} + 1))
    read -r up _ < "$CG_UPTIME" 2>/dev/null || up=0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) up=0 ;; esac
    [ -n "$_cg_ta_since" ] || _cg_ta_since="$up"
    [ $((up - _cg_ta_since)) -ge "$CG_TA_HOLD" ] && [ "$_cg_ta_n" -ge "$CG_TA_READINGS" ] || return 0
    if [ $((up - _cg_ta_said)) -ge 1800 ]; then
        _cg_ta_said="$up"
        dir=closer; [ "$ta" -gt "$_cg_ta_ref" ] && dir=farther
        _cg_finding "Cell $key now looks about $((d * 78)) m $dir than a moment ago (timing advance $_cg_ta_ref -> $ta) without a cell change" "info"
    fi
    _cg_ta_ref="$ta"; _cg_ta_since=""; _cg_ta_n=0
}

# SMS findings are their own event type; warnings alert through the Cell Guard routing.
# A flood of silent SMS logs every one but alerts at most once per CG_ALERT_GAP_SECS.
_cg_sms_alert_up=-100000
_cg_sms_finding() {
    local now ch
    append_event "suspicious_sms" "$1" "$2"
    _cg_last_finding="$1"
    [ "$2" = "warning" ] || return 0
    now=$(_cg_up)
    case "$now" in ''|*[!0-9]*) now=0 ;; esac
    [ $((now - _cg_sms_alert_up)) -ge "$CG_ALERT_GAP_SECS" ] || return 0
    _cg_sms_alert_up="$now"
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send suspicious_cell "$ch" && _ae_dispatch "$ch" suspicious_cell "$1"
    done
    return 0
}

# A fake base station can send its own network time. Every 30 min the cell's UTC time (AT+QLTS=1) is
# compared with GPS time (fresh 3D fix) or else the Date header of an HTTPS reply; more than 5 min apart is a finding.
_cg_nitz_next=0; _cg_nitz_said=-100000
_cg_epoch() {  # "YYYY MM DD hh:mm:ss" -> epoch (BusyBox date parses only this form)
    date -u -d "$1-$2-$3 $4" +%s 2>/dev/null
}
# GPS time now (epoch) from a 3D fix updated under 60 s ago (<uptime> given); empty otherwise.
_cg_gps_time() {
    local now="$1" g age
    g=$(jq -r 'select(.fix == "3d" and (.utc | type) == "number" and (.updated | type) == "number") | "\(.utc) \(.updated)"' "$CG_GNSS" 2>/dev/null)
    [ -n "$g" ] || return 0
    set -- $g
    age=$((now - $2))
    [ "$age" -ge 0 ] && [ "$age" -lt 60 ] && printf '%s' $(($1 + age))
}
_cg_check_nitz() {
    local up net web d m y t mon ref="the internet time"
    up=$(_cg_up); case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_cg_nitz_next" ] || return 0
    _cg_nitz_next=$((up + 1800))
    web=$(_cg_gps_time "$up")
    [ -n "$web" ] || [ "${conn_internet_available:-}" = "true" ] || return 0
    net=$(QCMD_QUIET=1 qcmd 'AT+QLTS=1' 2>/dev/null | tr -d '\r' | sed -n 's/^+QLTS: "\([0-9]*\)\/\([0-9]*\)\/\([0-9]*\),\([0-9:]*\).*/\1 \2 \3 \4/p' | head -n1)
    [ -n "$net" ] || return 0
    set -- $net; net=$(_cg_epoch "$1" "$2" "$3" "$4")
    if [ -n "$web" ]; then
        ref="the GPS time"
    else
        web=$(curl -sI --max-time 8 https://github.com 2>/dev/null | tr -d '\r' | sed -n 's/^[Dd]ate: [A-Za-z]*, \([0-9]*\) \([A-Za-z]*\) \([0-9]*\) \([0-9:]*\) GMT/\1 \2 \3 \4/p' | head -n1)
        [ -n "$web" ] || return 0
        set -- $web; d=$1; m=$2; y=$3; t=$4
        mon=$(echo "JanFebMarAprMayJunJulAugSepOctNovDec" | awk -v m="$m" '{ i = index($0, m); if (i) printf "%02d", (i + 2) / 3 }')
        [ -n "$mon" ] || return 0
        web=$(_cg_epoch "$y" "$mon" "$(printf '%02d' "${d#0}")" "$t")
    fi
    case "$net$web" in *[!0-9]*|'') return 0 ;; esac
    d=$((net - web)); d=${d#-}
    [ "$d" -gt 300 ] || return 0
    [ $((up - _cg_nitz_said)) -ge 21600 ] || return 0
    _cg_nitz_said="$up"
    _cg_finding "The cell's network time is $((d / 60)) min off $ref. A fake base station can send a false time."
}

# Called once per poll cycle, after detect_events.
cell_guard_check() {
    if [ "$_cg_cfg_loaded" != "1" ] || [ -f "$CG_RELOAD_FLAG" ]; then
        rm -f "$CG_RELOAD_FLAG" 2>/dev/null
        # Look at the serving cell again: after reset_baseline it must be the first one learned.
        _cg_last_sig=""
        cg_load_config || return 0
    fi
    [ "$_cg_enabled" = "true" ] || return 0
    [ "${modem_reachable:-}" = "true" ] || return 0
    local before="$_cg_last_sig$_cg_last_rat"
    _cg_check_rat
    _cg_check_cell
    _cg_check_sms
    _cg_check_jam
    _cg_check_move
    _cg_check_ta
    _cg_check_nitz
    if [ "$before" != "$_cg_last_sig$_cg_last_rat" ] || [ ! -f "$CG_STATUS" ] \
        || [ $((${cycle_count:-0} % 150)) -eq 0 ]; then
        _cg_status_write
    fi
}
