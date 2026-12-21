#!/bin/sh
# tower_finder.sh — tower finder schedule (tower_finder_tick, called by the poller each cycle)
# and the config/next-run helpers shared with the worker and the CGI. See docs/reference/tower-finder.md.

[ -n "${_TOWER_FINDER_LOADED:-}" ] && return 0
_TOWER_FINDER_LOADED=1

: "${TF_CONFIG:=/etc/qmanager/tower_finder.json}"
: "${TF_STATE:=/etc/qmanager/tower_finder_state.json}"
: "${TF_LAST:=/etc/qmanager/tower_finder_last.json}"
: "${TF_BASELINE:=/etc/qmanager/tower_finder_baseline.json}"
: "${TF_PID:=/tmp/qmanager_tower_finder.pid}"
: "${TF_PROGRESS:=/tmp/qmanager_tower_finder.json}"
: "${TF_CLIENT:=/tmp/qmanager_tower_finder_client.json}"   # figures measured by an open page
: "${TF_BIN:=/usr/bin/qmanager_tower_finder}"
TF_SANE_EPOCH=1700000000

_tf_next_check=300
_tf_clock_good=0
_tf_restore_tried=0

# Strip one leading zero so "08" never reaches arithmetic as octal.
_tf_num() { local v="${1#0}"; [ -n "$v" ] || v=0; printf '%s' "$v"; }

_tf_clock_ok() {
    [ "$_tf_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$TF_SANE_EPOCH" ] || return 1
    _tf_clock_good=1
}

# True while a worker (verified by name) holds the pid file.
_tf_running() {
    local p
    p=$(cat "$TF_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    if command -v pid_is >/dev/null 2>&1; then pid_is "$p" qmanager_tower_finder; else [ -d "/proc/$p" ]; fi
}

# _tf_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_tf_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Normalised config as one JSON line; a missing or broken file means defaults (off).
tower_finder_config() {
    local c=""
    [ -f "$TF_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        apply_best: (.apply_best == true),
        day: (if (.day | type) == "number" and .day >= 0 and .day <= 7 and .day == (.day | floor) then .day else 0 end),
        hour: (if (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor) then .hour else 3 end)
    }' "$TF_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"apply_best":false,"day":0,"hour":3}'
    printf '%s\n' "$c"
}

_tf_last_run_date() {
    [ -f "$TF_STATE" ] && jq -r '.last_run_date | if type == "string" then . else "" end' "$TF_STATE" 2>/dev/null
}

# Epoch of the next scheduled run, empty when off or the clock is not set yet.
# Midnight plus hours ignores a DST change inside the week (display only; the tick uses real local time).
tower_finder_next_run() {
    local cfg en day hour now h m s wd today sod mid last off wdc cand
    cfg=$(tower_finder_config | jq -r '[.enabled, .day, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    day=$2; hour=$3
    set -- $(date '+%s %H %M %S %w %Y-%m-%d')
    now=$1; wd=$5; today=$6
    [ "$now" -ge "$TF_SANE_EPOCH" ] || return 0
    h=$(_tf_num "$2"); m=$(_tf_num "$3"); s=$(_tf_num "$4")
    mid=$((now - (h * 3600 + m * 60 + s)))
    last=$(_tf_last_run_date)
    off=0
    while [ "$off" -le 7 ]; do
        wdc=$(((wd + off) % 7))
        cand=$((mid + off * 86400 + hour * 3600))
        if { [ "$day" = "7" ] || [ "$day" = "$wdc" ]; } && [ $((cand + 3600)) -gt "$now" ] \
            && ! { [ "$off" -eq 0 ] && [ "$last" = "$today" ]; }; then
            [ "$cand" -lt "$now" ] && cand=$now
            printf '%s' "$cand"
            return 0
        fi
        off=$((off + 1))
    done
}

_tf_spawn() {  # <verb> — detached, so the caller never waits on the worker
    [ -x "$TF_BIN" ] || return 1
    if command -v setsid >/dev/null 2>&1; then
        ( setsid "$TF_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    else
        ( nohup "$TF_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    fi
}

# Once a minute: start a scheduled run, or undo a run that died with test locks applied.
tower_finder_tick() {
    local up rest cfg en day hour wd hr today last
    read -r up rest < /proc/uptime 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_tf_next_check" ] || return 0
    _tf_next_check=$((up + 60))
    _tf_running && return 0
    if [ -f "$TF_BASELINE" ] && [ "$_tf_restore_tried" = "0" ]; then
        _tf_restore_tried=1
        _tf_spawn restore
        return 0
    fi
    [ -f "$TF_CONFIG" ] || return 0
    cfg=$(tower_finder_config | jq -r '[.enabled, .day, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    day=$2; hour=$3
    _tf_clock_ok || return 0
    set -- $(date '+%w %H %Y-%m-%d')
    wd=$1; hr=$(_tf_num "$2"); today=$3
    [ "$hr" = "$hour" ] || return 0
    [ "$day" = "7" ] || [ "$day" = "$wd" ] || return 0
    last=$(_tf_last_run_date)
    [ "$last" = "$today" ] && return 0
    printf '{"last_run_date":"%s"}\n' "$today" | _tf_write "$TF_STATE" || return 0
    _tf_spawn run
}
