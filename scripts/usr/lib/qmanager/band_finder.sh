#!/bin/sh
# band_finder.sh — weekly band finder schedule (band_finder_tick, called by the poller each cycle)
# and the config/next-run helpers shared with the worker and the CGI. See docs/reference/band-finder.md.

[ -n "${_BAND_FINDER_LOADED:-}" ] && return 0
_BAND_FINDER_LOADED=1

: "${BF_CONFIG:=/etc/qmanager/band_finder.json}"
: "${BF_STATE:=/etc/qmanager/band_finder_state.json}"
: "${BF_LAST:=/etc/qmanager/band_finder_last.json}"
: "${BF_BASELINE:=/etc/qmanager/band_finder_baseline.json}"
: "${BF_PID:=/tmp/qmanager_band_finder.pid}"
: "${BF_PROGRESS:=/tmp/qmanager_band_finder.json}"
: "${BF_CLIENT:=/tmp/qmanager_band_finder_client.json}"   # figures measured by an open page
: "${BF_BIN:=/usr/bin/qmanager_band_finder}"
BF_SANE_EPOCH=1700000000

_bf_next_check=300
_bf_clock_good=0
_bf_restore_tried=0

# Strip one leading zero so "08" never reaches arithmetic as octal.
_bf_num() { local v="${1#0}"; [ -n "$v" ] || v=0; printf '%s' "$v"; }

_bf_clock_ok() {
    [ "$_bf_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$BF_SANE_EPOCH" ] || return 1
    _bf_clock_good=1
}

# True while a worker (verified by name) holds the pid file.
_bf_running() {
    local p
    p=$(cat "$BF_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    if command -v pid_is >/dev/null 2>&1; then pid_is "$p" qmanager_band_finder; else [ -d "/proc/$p" ]; fi
}

# _bf_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_bf_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Normalised config as one JSON line; a missing or broken file means defaults (off).
band_finder_config() {
    local c=""
    [ -f "$BF_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        apply_best: (.apply_best == true),
        day: (if (.day | type) == "number" and .day >= 0 and .day <= 7 and .day == (.day | floor) then .day else 0 end),
        hour: (if (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor) then .hour else 3 end)
    }' "$BF_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"apply_best":false,"day":0,"hour":3}'
    printf '%s\n' "$c"
}

_bf_last_run_date() {
    [ -f "$BF_STATE" ] && jq -r '.last_run_date | if type == "string" then . else "" end' "$BF_STATE" 2>/dev/null
}

# Epoch of the next scheduled run, empty when off or the clock is not set yet.
# Midnight plus hours ignores a DST change inside the week (display only; the tick uses real local time).
band_finder_next_run() {
    local cfg en day hour now h m s wd today sod mid last off wdc cand
    cfg=$(band_finder_config | jq -r '[.enabled, .day, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    day=$2; hour=$3
    set -- $(date '+%s %H %M %S %w %Y-%m-%d')
    now=$1; wd=$5; today=$6
    [ "$now" -ge "$BF_SANE_EPOCH" ] || return 0
    h=$(_bf_num "$2"); m=$(_bf_num "$3"); s=$(_bf_num "$4")
    mid=$((now - (h * 3600 + m * 60 + s)))
    last=$(_bf_last_run_date)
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

_bf_spawn() {  # <verb> — detached, so the caller never waits on the worker
    [ -x "$BF_BIN" ] || return 1
    if command -v setsid >/dev/null 2>&1; then
        ( setsid "$BF_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    else
        ( nohup "$BF_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    fi
}

# Once a minute: start a scheduled run, or undo a run that died with test locks applied.
band_finder_tick() {
    local up rest cfg en day hour wd hr today last
    read -r up rest < /proc/uptime 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_bf_next_check" ] || return 0
    _bf_next_check=$((up + 60))
    _bf_running && return 0
    if [ -f "$BF_BASELINE" ] && [ "$_bf_restore_tried" = "0" ]; then
        _bf_restore_tried=1
        _bf_spawn restore
        return 0
    fi
    [ -f "$BF_CONFIG" ] || return 0
    cfg=$(band_finder_config | jq -r '[.enabled, .day, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    day=$2; hour=$3
    _bf_clock_ok || return 0
    set -- $(date '+%w %H %Y-%m-%d')
    wd=$1; hr=$(_bf_num "$2"); today=$3
    [ "$hr" = "$hour" ] || return 0
    [ "$day" = "7" ] || [ "$day" = "$wd" ] || return 0
    last=$(_bf_last_run_date)
    [ "$last" = "$today" ] && return 0
    printf '{"last_run_date":"%s"}\n' "$today" | _bf_write "$BF_STATE" || return 0
    _bf_spawn run
}
