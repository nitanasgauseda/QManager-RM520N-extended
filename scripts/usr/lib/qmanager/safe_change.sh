#!/bin/sh
# safe_change.sh — "keep this change?" protection for APN, band locks and IP Passthrough.
# The save CGIs arm it before they write; if nobody confirms in time, the poller (safe_change_tick)
# starts qmanager_safe_change, which puts the old values back. Deadlines use uptime, so a boot in 1970
# is harmless; a reboot starts the window again. See docs/reference/safe-change.md.

[ -n "${_SAFE_CHANGE_LOADED:-}" ] && return 0
_SAFE_CHANGE_LOADED=1

: "${SC_DIR:=/etc/qmanager}"
: "${SC_PENDING:=$SC_DIR/safe_change.json}"
: "${SC_LAST:=$SC_DIR/safe_change_last.json}"
: "${SC_OFF:=$SC_DIR/safe_change_off}"
: "${SC_LOCK:=$SC_DIR/safe_change.lock}"
: "${SC_BIN:=/usr/bin/qmanager_safe_change}"
: "${SC_WINDOW:=120}"          # seconds to confirm
: "${SC_WINDOW_IPPT:=300}"     # after the reboot IP Passthrough needs

_sc_uptime() {
    local up rest
    read -r up rest < /proc/uptime 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 1 ;; esac
    printf '%s' "$up"
}

_sc_boot() { cat "${SC_BOOT_ID:-/proc/sys/kernel/random/boot_id}" 2>/dev/null; }

# stdin replaces <dest> atomically; an empty or invalid document never lands.
_sc_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && jq -e 'type == "object"' "$t" >/dev/null 2>&1 && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# sc_locked <cmd...> — run under the state lock (read-only fd, so root and www-data can both take it).
sc_locked() {
    [ -e "$SC_LOCK" ] || ( : > "$SC_LOCK" ) 2>/dev/null
    [ -r "$SC_LOCK" ] && command -v flock >/dev/null 2>&1 || { "$@"; return; }
    (
        n=0
        while ! flock -x -n 7 2>/dev/null; do
            n=$((n + 1)); [ "$n" -ge 25 ] && exit 1
            sleep 0.2
        done
        "$@"
    ) 7< "$SC_LOCK"
}

safe_change_enabled() { [ ! -e "$SC_OFF" ]; }

# "3:1:20:" -> "1:3:20", so two spellings of one band list compare equal.
sc_bands_norm() {
    printf '%s' "$1" | tr -d '\r ' | tr ':' '\n' | grep -E '^[0-9]+$' | sort -n -u | tr '\n' ':' | sed 's/:$//'
}

# sc_live_bands <lte_band|nsa_nr5g_band|nr5g_band>
sc_live_bands() {
    qcmd 'AT+QNWPREFCFG="ue_capability_band"' 2>/dev/null | tr -d '\r' | grep "\"$1\"" | head -n 1 | sed "s/.*\"$1\",//" | tr -d ' '
}

# sc_live_apn <cid> -> {"pdp":"IPV4V6","apn":"..."}; rc 1 when the modem did not answer.
sc_live_apn() {
    local raw line
    raw=$(qcmd 'AT+CGDCONT?' 2>/dev/null) || return 1
    line=$(printf '%s\n' "$raw" | tr -d '\r' | grep "^+CGDCONT: $1," | head -n 1)
    [ -n "$line" ] || return 1
    jq -cn --arg p "$(printf '%s' "$line" | cut -d'"' -f2)" --arg a "$(printf '%s' "$line" | cut -d'"' -f4)" '{pdp: $p, apn: $a}'
}

sc_iccid() { qcmd 'AT+QCCID' 2>/dev/null | tr -d '\r ' | sed -n 's/^+QCCID://p' | head -n 1; }

_sc_arm() {  # <kind> <before json> <after json> <window>
    local cur up
    up=$(_sc_uptime) || return 1
    cur=$(cat "$SC_PENDING" 2>/dev/null)
    printf '%s' "$cur" | jq -e '.items | type == "object"' >/dev/null 2>&1 || cur='{"items":{}}'
    printf '%s' "$cur" | jq -e '.state == "reverting"' >/dev/null 2>&1 && return 1
    # A second change of the same kind keeps the first "before": that is the last confirmed value.
    printf '%s' "$cur" | jq -c --arg k "$1" --argjson b "$2" --argjson a "$3" --argjson w "$4" --argjson up "$up" --arg boot "$(_sc_boot)" '
        .state = "pending" | .boot = $boot | .tries = 0
        | .window = ([.window // 0, $w] | max) | .deadline = ($up + .window)
        | .items[$k] = {before: (.items[$k].before // $b), after: $a}' | _sc_write "$SC_PENDING"
}

# sc_arm <kind> <before json> <after json> [window] — rc 0 when armed. Never blocks the caller's save.
sc_arm() {
    safe_change_enabled || return 1
    [ -n "$2" ] && [ -n "$3" ] || return 1
    [ "$2" = "$3" ] && return 1
    rm -f "$SC_LAST" 2>/dev/null
    sc_locked _sc_arm "$1" "$2" "$3" "${4:-$SC_WINDOW}"
}

_sc_drop() {
    local rest
    rest=$(jq -c --arg k "$1" 'if .state == "pending" then del(.items[$k]) else . end' "$SC_PENDING" 2>/dev/null) || return 0
    if printf '%s' "$rest" | jq -e '.items | length == 0' >/dev/null 2>&1; then rm -f "$SC_PENDING"
    else printf '%s' "$rest" | _sc_write "$SC_PENDING"; fi
}

# sc_failed <kind> <0|1 first> — the write did not reach the modem: forget a change armed by this save only.
sc_failed() { [ "$2" = 1 ] && [ -f "$SC_PENDING" ] && sc_locked _sc_drop "$1"; return 0; }

# Is <kind> already waiting? Then a failed second save must keep the first one's protection.
sc_has() { [ -f "$SC_PENDING" ] && jq -e --arg k "$1" '.items | has($k)' "$SC_PENDING" >/dev/null 2>&1; }

_sc_restart() {
    local up
    up=$(_sc_uptime) || return 1
    jq -c --argjson up "$up" 'if .state == "pending" then .deadline = ($up + .window) else . end' "$SC_PENDING" 2>/dev/null | _sc_write "$SC_PENDING"
}
# Start the window again once a slow save (attach cycle) has finished.
sc_restart_window() { [ -f "$SC_PENDING" ] && sc_locked _sc_restart; return 0; }

_sc_confirm() {
    [ -f "$SC_PENDING" ] || return 2
    jq -e '.state == "reverting"' "$SC_PENDING" >/dev/null 2>&1 && return 3
    rm -f "$SC_PENDING"
}
_sc_expire() {
    [ -f "$SC_PENDING" ] || return 2
    jq -c 'if .state == "pending" then .deadline = 0 else . end' "$SC_PENDING" 2>/dev/null | _sc_write "$SC_PENDING"
}

# --- Poller side ------------------------------------------------------------------
_sc_new_boot() {
    local up
    up=$(_sc_uptime) || return 1
    jq -c --argjson up "$up" --arg boot "$(_sc_boot)" '.boot = $boot | .state = "pending" | .deadline = ($up + (.window // 120))' \
        "$SC_PENDING" 2>/dev/null | _sc_write "$SC_PENDING"
}

# Called every poll cycle; costs one file test while nothing is pending.
safe_change_tick() {
    local up line
    [ -f "$SC_PENDING" ] || return 0
    up=$(_sc_uptime) || return 0
    line=$(jq -r '[.boot // "-", .state // "-", (.deadline // 0 | floor), (.pid // 0)] | map(tostring) | join(" ")' "$SC_PENDING" 2>/dev/null)
    [ -n "$line" ] || { rm -f "$SC_PENDING"; return 0; }
    set -- $line
    if [ "$1" != "$(_sc_boot)" ]; then sc_locked _sc_new_boot; return 0; fi
    if [ "$2" = "reverting" ]; then
        pid_is "$4" qmanager_safe_change && return 0
    elif [ "$up" -lt "$3" ]; then
        return 0
    fi
    # Never in the middle of an update, a restore or a profile apply.
    pid_is "$(cat /tmp/qmanager_update.pid 2>/dev/null)" qmanager_update && return 0
    pid_is "$(cat /tmp/qmanager_config_restore.pid 2>/dev/null)" qmanager_config_restore && return 0
    pid_is "$(cat /tmp/qmanager_profile_apply.pid 2>/dev/null)" qmanager_profile_apply && return 0
    pid_is "$(cat /tmp/qmanager_band_finder.pid 2>/dev/null)" qmanager_band_finder && return 0
    pid_is "$(cat /tmp/qmanager_tower_finder.pid 2>/dev/null)" qmanager_tower_finder && return 0
    [ -x "$SC_BIN" ] || return 0
    if command -v setsid >/dev/null 2>&1; then ( setsid "$SC_BIN" revert </dev/null >/dev/null 2>&1 & )
    else ( nohup "$SC_BIN" revert </dev/null >/dev/null 2>&1 & ); fi
}
