#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# safe_change.sh — state of the "keep this change?" protection. See docs/reference/safe-change.md.
# GET  -> {success, enabled, pending, state, remaining, window, kinds, last}
# POST {"action":"confirm"|"revert"|"dismiss"} | {"action":"set_enabled","enabled":bool}
qlog_init "cgi_safe_change"
cgi_headers
cgi_handle_options
. /usr/lib/qmanager/safe_change.sh

if [ "$REQUEST_METHOD" = "GET" ]; then
    en=true; safe_change_enabled || en=false
    p=$(jq -c . "$SC_PENDING" 2>/dev/null); [ -n "$p" ] || p=null
    l=$(jq -c . "$SC_LAST" 2>/dev/null); [ -n "$l" ] || l=null
    up=$(_sc_uptime) || up=0
    jq -n --argjson en "$en" --argjson p "$p" --argjson l "$l" --argjson up "$up" --arg boot "$(_sc_boot)" '
        {success: true, enabled: $en, pending: ($p != null), state: ($p.state // null), window: ($p.window // null),
         remaining: (if $p == null then null elif $p.boot != $boot then $p.window else ([$p.deadline - $up, 0] | max) end),
         kinds: (($p.items // {}) | keys), last: $l}'
    exit 0
fi
[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }

cgi_read_post
case "$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)" in
    confirm)
        sc_locked _sc_confirm
        case $? in
            0|2) qlog_info "Change confirmed"; cgi_success ;;
            3) cgi_error "already_reverting" "The old settings are already being restored" ;;
            *) cgi_error "failed" "Could not confirm the change" ;;
        esac ;;
    revert)
        sc_locked _sc_expire && cgi_success || cgi_error "failed" "Nothing to restore" ;;
    dismiss)
        rm -f "$SC_LAST"; cgi_success ;;
    set_enabled)
        case "$(printf '%s' "$POST_DATA" | jq -r '.enabled' 2>/dev/null)" in
            true) rm -f "$SC_OFF" ;;
            false) ( : > "$SC_OFF" ) 2>/dev/null ;;
            *) cgi_error "missing_fields" "enabled (boolean) is required"; exit 0 ;;
        esac && cgi_success || cgi_error "write_failed" "Could not save the setting" ;;
    *) cgi_error "invalid_action" "Unknown action" ;;
esac
