#!/bin/sh
# sim_scan.sh — reads the operator's files on the SIM and reports when one changes (over-the-air updates).
# Sourced by qmanager_poller (sim_scan_tick) and cellular/sim_scan.sh. Read only. See docs/reference/sim-scan.md.

[ -n "${_SIM_SCAN_LOADED:-}" ] && return 0
_SIM_SCAN_LOADED=1

: "${SIMX_STATE:=/etc/qmanager/sim_scan.json}"
: "${SIMX_STATUS:=/tmp/qmanager_sim_scan.json}"
: "${SIMX_REQ:=/tmp/qmanager_sim_scan_req}"
: "${SIMX_LIB:=${QM_LIB_DIR:-/usr/lib/qmanager}}"
: "${SIMX_UPTIME:=/proc/uptime}"
SIMX_EVERY=3600
SIMX_CONFIRM=60
SIMX_KEEP=20
SIMX_SIMS=10
SIMX_SANE_EPOCH=1700000000
# <name>:<EF id>:<b = binary, r = first record> (3GPP TS 31.102). The IMSI is kept only as a hash.
SIMX_FILES="ust:28472:b est:28502:b acc:28536:b ad:28589:b hpplmn:28465:b plmn:28512:b oplmn:28513:b hplmn:28514:b
ehplmn:28633:b spdi:28621:b gid1:28478:b gid2:28479:b acl:28503:b epdg:28659:b spn:28486:b smsp:28482:r imsi:28423:b"

_simx_next=0
_simx_pending=""

# _simx_crsm <args> — sets simx_sw1, simx_sw2, simx_hex; 1 when the modem gave no +CRSM line, 2 when it was busy.
_simx_crsm() {
    local out
    simx_sw1=""; simx_sw2=""; simx_hex=""
    # Quiet: many SIMs lack some of these files, which is not worth a log line each.
    if ! out=$(QCMD_QUIET=1 QCMD_WAIT_MS=4000 qcmd "AT+CRSM=$1" 2>&1); then
        case "$out" in *modem_busy*|*timeout*|*not_ready*) return 2 ;; esac
        return 1
    fi
    read -r simx_sw1 simx_sw2 simx_hex <<SSEOF
$(printf '%s\n' "$out" | tr -d '\r" ' | tr 'a-f' 'A-F' | sed -n 's/^+CRSM:\([0-9]*\),\([0-9]*\),\{0,1\}\([0-9A-F]*\)$/\1 \2 \3/p' | head -n 1)
SSEOF
    [ -n "$simx_sw1" ] && [ -n "$simx_sw2" ]
}

# _simx_file <id> <b|r> — sets simx_data. 0 = read, 1 = not on this SIM or refused, 2 = modem busy.
_simx_file() {
    local p1=0 rc
    simx_data=""
    while :; do
        if [ "$2" = r ]; then _simx_crsm "178,$1,1,4,0"; else _simx_crsm "176,$1,$p1,0,0"; fi
        rc=$?
        [ "$rc" = 0 ] || return "$rc"
        # 6Cxx: the SIM wants the exact length.
        if [ "$simx_sw1" = 108 ]; then
            if [ "$2" = r ]; then _simx_crsm "178,$1,1,4,$simx_sw2"; else _simx_crsm "176,$1,$p1,0,$simx_sw2"; fi
            rc=$?
            [ "$rc" = 0 ] || return "$rc"
        fi
        case "$simx_sw1" in
            144|145) ;;
            # An offset past the end of a file that is an exact multiple of 256 bytes.
            *) [ "$p1" -gt 0 ] && [ "$simx_sw1" = 107 ] && return 0; return 1 ;;
        esac
        [ -n "$simx_hex" ] || { [ -n "$simx_data" ]; return; }
        simx_data="$simx_data$simx_hex"
        [ "$2" = b ] && [ "${#simx_hex}" -eq 512 ] && [ "$p1" -lt 3 ] || return 0
        p1=$((p1 + 1))
    done
}

# sim_scan_read — "<iccid> {files}" on one line; 2 = busy, 1 = no usable SIM. The ICCID is read before and
# after, so a slot swap in the middle never mixes two SIMs.
sim_scan_read() (
    . "$SIMX_LIB/sim_db.sh" || return 1
    _simx_iccid() {
        local r
        r=$(QCMD_QUIET=1 QCMD_WAIT_MS=4000 qcmd 'AT+QCCID' 2>/dev/null | tr -d '\r' | sed -n 's/^+QCCID: *//p' | head -n 1)
        r=$(iccid_canonicalize "$r")
        case "$r" in *[!0-9A-Fa-f]*) r="" ;; esac
        printf '%s' "$r"
    }
    ic=$(_simx_iccid)
    [ -n "$ic" ] || return 2
    pairs=""
    for f in $SIMX_FILES; do
        name=${f%%:*}; id=${f#*:}; kind=${id#*:}; id=${id%%:*}
        _simx_file "$id" "$kind"
        case "$?" in 0) ;; 2) return 2 ;; *) continue ;; esac
        [ "$name" = imsi ] && simx_data=$(printf '%s' "$simx_data" | sha256sum | cut -c1-24)
        pairs="$pairs$name $simx_data
"
    done
    [ -n "$pairs" ] || return 1
    [ "$(_simx_iccid)" = "$ic" ] || return 1
    files=$(printf '%s' "$pairs" | jq -R -s -c 'split("\n") | map(select(length > 0) | split(" ") | {(.[0]): .[1]}) | add')
    [ -n "$files" ] || return 1
    printf '%s %s\n' "$ic" "$files"
)

sim_scan_state() {
    local s=""
    [ -f "$SIMX_STATE" ] && s=$(jq -c 'select(type == "object" and (.sims | type) == "object" and (.history | type) == "array")' "$SIMX_STATE" 2>/dev/null)
    [ -n "$s" ] || s='{"sims":{},"history":[]}'
    printf '%s\n' "$s"
}

# _simx_changed <iccid> <files> — names whose stored content differs, space separated; "new" when something is
# not stored yet. A file that could not be read this time is not a change.
_simx_changed() {
    sim_scan_state | jq -r --arg ic "$1" --argjson f "$2" '
        (.sims[$ic].files // {}) as $b
        | [$f | to_entries[] | select($b[.key] != null and $b[.key] != .value) | .key] as $c
        | if ($c | length) > 0 then $c | join(" ")
          elif [$f | keys[] | select($b[.] == null)] | length > 0 then "new" else "" end' 2>/dev/null
}

# _simx_commit <iccid> <files> <now>
_simx_commit() {
    local out tmp
    out=$(sim_scan_state | jq -c --arg ic "$1" --argjson f "$2" --argjson now "$3" --argjson keep "$SIMX_KEEP" --argjson sims "$SIMX_SIMS" '
        (.sims[$ic] // {}) as $b
        | [$f | to_entries[] | select($b.files[.key] != null and $b.files[.key] != .value)
            | {file: .key, from: $b.files[.key], to: .value}] as $c
        | .sims[$ic] = {first_at: ($b.first_at // $now), at: $now, files: (($b.files // {}) + $f)}
        | .sims |= (to_entries | sort_by(.value.at) | .[-$sims:] | from_entries)
        | .history = ((if ($c | length) > 0 then [{at: $now, iccid: $ic, changes: $c}] else [] end) + .history)[:$keep]' 2>/dev/null)
    [ -n "$out" ] || return 1
    tmp=$(mktemp "$SIMX_STATE.XXXXXX" 2>/dev/null) || return 1
    if printf '%s\n' "$out" > "$tmp" && [ -s "$tmp" ] && chmod 644 "$tmp" && mv -f "$tmp" "$SIMX_STATE"; then return 0; fi
    rm -f "$tmp"
    return 1
}

_simx_label() {
    case "$1" in
        ust) echo "service table" ;;
        est) echo "enabled services" ;;
        acc) echo "access class" ;;
        ad) echo "administrative data" ;;
        hpplmn) echo "home network search interval" ;;
        plmn) echo "your preferred networks" ;;
        oplmn) echo "operator's preferred networks" ;;
        hplmn) echo "home network technologies" ;;
        ehplmn) echo "equivalent home networks" ;;
        spdi) echo "networks shown under the operator's name" ;;
        gid1|gid2) echo "operator group code" ;;
        acl) echo "allowed APN list" ;;
        epdg) echo "Wi-Fi calling gateway" ;;
        spn) echo "operator name" ;;
        smsp) echo "SMS centre" ;;
        imsi) echo "subscriber identity (IMSI)" ;;
        *) echo "$1" ;;
    esac
}

# _simx_status <result> <pending> — the last check, for the page. Runtime only, so an hourly check writes no flash.
_simx_status() {
    local tmp
    tmp=$(mktemp "$SIMX_STATUS.XXXXXX" 2>/dev/null) || return 0
    printf '{"at":%s,"result":"%s","pending":%s}\n' "$(date +%s)" "$1" "$2" > "$tmp"
    chmod 644 "$tmp" && mv -f "$tmp" "$SIMX_STATUS" || rm -f "$tmp"
}

# Called by the poller every cycle: hourly, or at once when the page asks. About 20 short SIM reads.
sim_scan_tick() {
    local up _rest line iccid files changed names f msg sev now rc
    { read -r up _rest < "$SIMX_UPTIME"; } 2>/dev/null || return 0
    up=${up%%.*}
    if [ -e "$SIMX_REQ" ]; then
        rm -f "$SIMX_REQ" 2>/dev/null
        _simx_next=0
    fi
    [ "$up" -ge "$_simx_next" ] 2>/dev/null || return 0
    [ "$up" -ge 180 ] || return 0
    [ "${t1_cfun:-}" = "1" ] && [ "${t2_sim_status:-}" = "ready" ] && [ "${_sim_id_pending:-0}" != "1" ] || return 0
    now=$(date +%s)
    # Before the clock is set nothing is stored, so nothing gets a 1970 date.
    [ "$now" -ge "$SIMX_SANE_EPOCH" ] || return 0
    _simx_next=$((up + SIMX_EVERY))

    line=$(sim_scan_read); rc=$?
    if [ "$rc" != 0 ]; then
        _simx_pending=""
        if [ "$rc" = 2 ]; then _simx_next=$((up + 300)); _simx_status busy false; else _simx_status unreadable false; fi
        return 0
    fi
    iccid=${line%% *}; files=${line#* }
    changed=$(_simx_changed "$iccid" "$files")
    case "$changed" in
        '') _simx_pending=""; _simx_status ok false; return 0 ;;
        new) ;;
        *)
            # A change counts only when a second reading a minute later gives the same content.
            if [ "$_simx_pending" != "$line" ]; then
                _simx_pending="$line"; _simx_next=$((up + SIMX_CONFIRM)); _simx_status ok true
                return 0
            fi ;;
    esac
    _simx_pending=""
    if ! _simx_commit "$iccid" "$files" "$now"; then
        command -v qlog_warn >/dev/null 2>&1 && qlog_warn "sim_scan: could not write $SIMX_STATE"
        _simx_status unwritable false
        return 0
    fi
    _simx_status ok false
    [ "$changed" = new ] && return 0
    names=""; sev=info
    for f in $changed; do
        case "$f" in imsi|smsp|acl|acc) sev=warning ;; esac
        f=$(_simx_label "$f")
        case ", $names, " in *", $f, "*) ;; *) names="${names:+$names, }$f" ;; esac
    done
    msg="Data on the SIM card changed: $names"
    command -v append_event >/dev/null 2>&1 && append_event sim_change "$msg" "$sev"
    command -v _wt_alert >/dev/null 2>&1 && _wt_alert sim_change "$msg. Operators can do this over the air; a change you made yourself (SMS centre, preferred networks) shows up here too."
    return 0
}
