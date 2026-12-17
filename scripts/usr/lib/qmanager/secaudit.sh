#!/bin/sh
# secaudit.sh — weekly security audit schedule (secaudit_tick, called by the poller each cycle), the pending
# alert sender, and the config/history helpers shared with the worker and the CGI. See docs/reference/operator-audit.md.

[ -n "${_SECAUDIT_LOADED:-}" ] && return 0
_SECAUDIT_LOADED=1

: "${SAU_CONFIG:=/etc/qmanager/secaudit.json}"
: "${SAU_STATE:=/etc/qmanager/secaudit_state.json}"
: "${SAU_DIR:=/usrdata/qmanager}"
: "${SAU_HISTORY:=$SAU_DIR/secaudit_history.ndjson}"
: "${SAU_ALERT:=$SAU_DIR/secaudit_alert.txt}"
: "${SAU_PID:=/tmp/qmanager_secaudit.pid}"
: "${SAU_PROGRESS:=/tmp/qmanager_secaudit.json}"
: "${SAU_BIN:=/usr/bin/qmanager_secaudit}"
: "${SAU_UPTIME:=/proc/uptime}"
SAU_SANE_EPOCH=1700000000
SAU_HISTORY_MAX=52

_sau_next_check=300
_sau_clock_good=0

# Strip one leading zero so "08" never reaches arithmetic as octal.
_sau_num() { local v="${1#0}"; [ -n "$v" ] || v=0; printf '%s' "$v"; }

_sau_clock_ok() {
    [ "$_sau_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$SAU_SANE_EPOCH" ] || return 1
    _sau_clock_good=1
}

# True while a worker (verified by name) holds the pid file.
secaudit_running() {
    local p
    p=$(cat "$SAU_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    if command -v pid_is >/dev/null 2>&1; then pid_is "$p" qmanager_secaudit; else [ -d "/proc/$p" ]; fi
}

# _sau_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_sau_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# Normalised config as one JSON line; a missing or broken file means defaults (off, Sunday 04:00).
secaudit_config() {
    local c=""
    [ -f "$SAU_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        day: (if (.day | type) == "number" and .day >= 0 and .day <= 6 and .day == (.day | floor) then .day else 0 end),
        hour: (if (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor) then .hour else 4 end)
    }' "$SAU_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"day":0,"hour":4}'
    printf '%s\n' "$c"
}

# The newest <n> history entries as a JSON array, newest first; unreadable lines are skipped.
secaudit_history() {
    local h=""
    [ -s "$SAU_HISTORY" ] && h=$(tail -n "$SAU_HISTORY_MAX" "$SAU_HISTORY" 2>/dev/null | jq -R -s -c --argjson n "${1:-12}" '
        split("\n") | map(select(length > 0) | try fromjson catch null)
        | map(select(type == "object" and (.t | type) == "number" and (.results | type) == "object")) | reverse | .[0:$n]' 2>/dev/null)
    [ -n "$h" ] || h='[]'
    printf '%s\n' "$h"
}

_sau_last_run_date() {
    [ -f "$SAU_STATE" ] && jq -r '.last_run_date | if type == "string" then . else "" end' "$SAU_STATE" 2>/dev/null
}

_sau_spawn() {  # <verb> — detached, so the poller never waits on the worker
    [ -x "$SAU_BIN" ] || return 1
    if command -v setsid >/dev/null 2>&1; then
        ( setsid "$SAU_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    else
        ( nohup "$SAU_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    fi
}

# The worker leaves one fixed-format sentence in $SAU_ALERT; it goes out once, then the file is removed.
_sau_send_alert() {
    local msg ch
    msg=$(tr -cd "A-Za-z0-9 .,:;/()&+_%'-" < "$SAU_ALERT" 2>/dev/null | cut -c1-500)
    rm -f "$SAU_ALERT"
    [ -n "$msg" ] || return 0
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send security_audit "$ch" && _ae_dispatch "$ch" security_audit "$msg"
    done
    return 0
}

# Once a minute: send a pending alert, and start the scheduled audit on its day and hour (once per date).
secaudit_tick() {
    local up rest cfg day hour wd hr today last
    read -r up rest < "$SAU_UPTIME" 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_sau_next_check" ] || return 0
    _sau_next_check=$((up + 60))
    [ -f "$SAU_ALERT" ] && _sau_send_alert
    [ -f "$SAU_CONFIG" ] || return 0
    cfg=$(secaudit_config | jq -r '[.enabled, .day, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    day=$2; hour=$3
    _sau_clock_ok || return 0
    set -- $(date '+%w %H %Y-%m-%d')
    wd=$1; hr=$(_sau_num "$2"); today=$3
    [ "$hr" = "$hour" ] && [ "$wd" = "$day" ] || return 0
    secaudit_running && return 0
    last=$(_sau_last_run_date)
    [ "$last" = "$today" ] && return 0
    printf '{"last_run_date":"%s"}\n' "$today" | _sau_write "$SAU_STATE" || return 0
    _sau_spawn run
}
