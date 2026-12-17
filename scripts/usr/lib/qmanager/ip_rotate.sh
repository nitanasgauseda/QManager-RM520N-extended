#!/bin/sh
# ip_rotate.sh — scheduled "new public IP" (ip_rotate_tick, called by the poller each cycle) and the
# config / next-run helpers shared with the worker and the CGI. See docs/reference/ip-rotate.md.

[ -n "${_IP_ROTATE_LOADED:-}" ] && return 0
_IP_ROTATE_LOADED=1

: "${IR_CONFIG:=/etc/qmanager/ip_rotate.json}"
: "${IR_STATE:=/etc/qmanager/ip_rotate_state.json}"
: "${IR_LAST:=/etc/qmanager/ip_rotate_last.json}"
: "${IR_HISTORY:=/usrdata/qmanager/ip_rotate_history.ndjson}"
: "${IR_PID:=/tmp/qmanager_ip_rotate.pid}"
: "${IR_PROGRESS:=/tmp/qmanager_ip_rotate.json}"
: "${IR_PDN:=/tmp/qmanager_ip_rotate.pdn}"
: "${IR_BIN:=/usr/bin/qmanager_ip_rotate}"
IR_SANE_EPOCH=1700000000

_ir_next_check=300
_ir_clock_good=0
_ir_restore_tries=0

# Strip one leading zero so "08" never reaches arithmetic as octal.
_ir_num() { local v="${1#0}"; [ -n "$v" ] || v=0; printf '%s' "$v"; }

_ir_clock_ok() {
    [ "$_ir_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$IR_SANE_EPOCH" ] || return 1
    _ir_clock_good=1
}

# True while a worker (verified by name) holds the pid file.
_ir_running() {
    local p
    p=$(cat "$IR_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    if command -v pid_is >/dev/null 2>&1; then pid_is "$p" qmanager_ip_rotate; else [ -d "/proc/$p" ]; fi
}

# _ir_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_ir_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Normalised config as one JSON line; a missing or broken file means defaults (off).
ip_rotate_config() {
    local c=""
    [ -f "$IR_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        mode: (if .mode == "daily" then "daily" else "interval" end),
        interval_h: (if (.interval_h | type) == "number" and .interval_h >= 1 and .interval_h <= 24 and .interval_h == (.interval_h | floor) then .interval_h else 6 end),
        hour: (if (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor) then .hour else 4 end)
    }' "$IR_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"mode":"interval","interval_h":6,"hour":4}'
    printf '%s\n' "$c"
}

# State written by the tick and the worker when a run starts: {last_run_date, last_launch}.
_ir_state_get() {  # <key> — value or empty
    [ -f "$IR_STATE" ] && jq -r --arg k "$1" '.[$k] | if type == "string" or type == "number" then tostring else "" end' "$IR_STATE" 2>/dev/null
}

ip_rotate_state_stamp() {  # <epoch> <YYYY-MM-DD>
    printf '{"last_run_date":"%s","last_launch":%s}\n' "$2" "$1" | _ir_write "$IR_STATE"
}

# Epoch of the next scheduled run, empty when off or the clock is not set yet.
ip_rotate_next_run() {
    local cfg mode ih hour now up h m s mid last ll boot ref today cand
    cfg=$(ip_rotate_config | jq -r '[.enabled, .mode, .interval_h, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    mode=$2; ih=$3; hour=$4
    set -- $(date '+%s %H %M %S %Y-%m-%d')
    now=$1; today=$5
    [ "$now" -ge "$IR_SANE_EPOCH" ] || return 0
    if [ "$mode" = "daily" ]; then
        h=$(_ir_num "$2"); m=$(_ir_num "$3"); s=$(_ir_num "$4")
        mid=$((now - (h * 3600 + m * 60 + s)))
        cand=$((mid + hour * 3600))
        last=$(_ir_state_get last_run_date)
        if [ "$last" = "$today" ] || [ $((cand + 3600)) -le "$now" ]; then cand=$((cand + 86400)); fi
        [ "$cand" -lt "$now" ] && cand=$now
        printf '%s' "$cand"
        return 0
    fi
    read -r up _ < /proc/uptime 2>/dev/null; up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) up=0 ;; esac
    boot=$((now - up))
    ll=$(_ir_state_get last_launch)
    case "$ll" in ''|*[!0-9]*) ll=0 ;; esac
    ref=$ll; [ "$boot" -gt "$ref" ] && ref=$boot
    cand=$((ref + ih * 3600))
    [ "$cand" -lt "$now" ] && cand=$now
    printf '%s' "$cand"
}

_ir_spawn() {  # <verb> — detached, so the caller never waits on the worker
    [ -x "$IR_BIN" ] || return 1
    if command -v setsid >/dev/null 2>&1; then
        ( setsid "$IR_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    else
        ( nohup "$IR_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    fi
}

# Once a minute: undo a run that died with the data context down, then start a scheduled run.
ip_rotate_tick() {
    local up rest cfg en mode ih hour now ll boot ref hr today last
    read -r up rest < /proc/uptime 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_ir_next_check" ] || return 0
    _ir_next_check=$((up + 60))
    _ir_running && return 0
    if [ -e "$IR_PDN" ] && [ "$_ir_restore_tries" -lt 5 ]; then
        _ir_restore_tries=$((_ir_restore_tries + 1))
        _ir_spawn restore
        return 0
    fi
    [ -f "$IR_CONFIG" ] || return 0
    cfg=$(ip_rotate_config | jq -r '[.enabled, .mode, .interval_h, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    mode=$2; ih=$3; hour=$4
    [ "${conn_internet_available:-}" = "true" ] || return 0
    _ir_clock_ok || return 0
    set -- $(date '+%s %H %Y-%m-%d')
    now=$1; hr=$(_ir_num "$2"); today=$3
    if [ "$mode" = "daily" ]; then
        [ "$hr" = "$hour" ] || return 0
        last=$(_ir_state_get last_run_date)
        [ "$last" = "$today" ] && return 0
    else
        ll=$(_ir_state_get last_launch)
        case "$ll" in ''|*[!0-9]*) ll=0 ;; esac
        boot=$((now - up))
        ref=$ll; [ "$boot" -gt "$ref" ] && ref=$boot
        [ $((now - ref)) -ge $((ih * 3600)) ] || return 0
    fi
    ip_rotate_state_stamp "$now" "$today" || return 0
    _ir_spawn now
}
