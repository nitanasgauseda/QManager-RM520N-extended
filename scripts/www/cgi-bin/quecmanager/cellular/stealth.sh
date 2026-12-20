#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# stealth.sh — Stealth (RF off / deregister). An operational action, not a
# persisted toggle: `on` cuts the cellular radio and returns at once; `off`
# restores it and waits for data. Root work goes through the bare-path sudo
# helper. Session auth (enforced by cgi_base). See docs/reference/stealth.md.

qlog_init "cgi_stealth"
cgi_headers
cgi_handle_options

HELPER="${ST_HELPER:-/usr/bin/qmanager_stealth}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

# Pass the helper reply through when it carries a verdict, else a clean error.
relay() {
    if printf '%s' "$1" | jq -e '.success != null' >/dev/null 2>&1; then
        printf '%s\n' "$1"
    else
        cgi_error "failed" "$2"
    fi
}

# =============================================================================
# GET → {success, active, mode, since, can_restore}
# =============================================================================
if [ "$REQUEST_METHOD" = "GET" ]; then
    r=$(helper "$HELPER" status)
    relay "$r" "Could not read the stealth state"
    exit 0
fi

# =============================================================================
# POST { "action": "on", "mode": "rf_off|deregister" } | { "action": "off" }
# =============================================================================
if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post
    action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

    case "$action" in
        on)
            mode=$(printf '%s' "$POST_DATA" | jq -r '.mode // "rf_off"' 2>/dev/null)
            case "$mode" in
                rf_off|deregister) ;;
                *) cgi_error "invalid_mode" "mode must be rf_off or deregister"; exit 0 ;;
            esac
            r=$(helper "$HELPER" on "$mode")
            relay "$r" "Could not turn the radio off"
            ;;
        off)
            r=$(helper "$HELPER" off)
            relay "$r" "Could not restore the connection"
            ;;
        *)
            cgi_error "unknown_action" "Use action on or off"
            ;;
    esac
    exit 0
fi

cgi_method_not_allowed
