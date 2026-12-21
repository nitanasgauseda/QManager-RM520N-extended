#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# cell_guard.sh — Cell Guard (fake base station detection) settings and findings.
#   GET                       config, detector status, recent findings
#   POST save {enabled, learn_hours, sms_guard?, jam_guard?} | reset_baseline
# See docs/reference/cell-guard.md.

qlog_init "cgi_cell_guard"
cgi_headers
cgi_handle_options

CONF="${QM_CG_CONFIG:-/etc/qmanager/cell_guard.json}"
KNOWN="/etc/qmanager/cell_guard_known"
SINCE="/etc/qmanager/cell_guard_since"
STATUS="/tmp/qmanager_cell_guard.json"
EVENTS="/tmp/qmanager_events.json"
RELOAD="/tmp/qmanager_cell_guard_reload"

conf_json() {
    _c=""
    [ -f "$CONF" ] && _c=$(jq -c '.' "$CONF" 2>/dev/null)
    [ -n "$_c" ] || _c='{}'
    printf '%s' "$_c"
}

conf_merge() {
    _f="$1"; shift
    if ! conf_json | jq -c "$@" "$_f" > "${CONF}.tmp" 2>/dev/null; then
        rm -f "${CONF}.tmp"; return 1
    fi
    mv "${CONF}.tmp" "$CONF" && touch "$RELOAD" 2>/dev/null
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    status='null'
    [ -s "$STATUS" ] && status=$(jq -c '.' "$STATUS" 2>/dev/null || printf 'null')
    findings='[]'
    if [ -s "$EVENTS" ]; then
        findings=$(jq -R -s -c '[split("\n")[] | fromjson? | select(type == "object")
            | select(.type == "suspicious_cell" or .type == "new_cell" or .type == "suspicious_sms")] | reverse | .[0:40]' "$EVENTS" 2>/dev/null)
        [ -n "$findings" ] || findings='[]'
    fi

    jq -n --argjson c "$(conf_json)" --argjson status "$status" --argjson findings "$findings" '{
        success: true,
        config: {
            enabled: ($c.enabled != false),
            learn_hours: ($c.learn_hours // 24),
            sms_guard: ($c.sms_guard != false),
            jam_guard: ($c.jam_guard != false)
        },
        status: $status,
        findings: $findings
    }'
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }
cgi_read_post
ACTION=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$ACTION" in
    save)
        en=$(printf '%s' "$POST_DATA" | jq -r '.enabled | tostring' 2>/dev/null)
        lh=$(printf '%s' "$POST_DATA" | jq -r '.learn_hours // 24 | tostring' 2>/dev/null)
        case "$en" in true|false) ;; *) cgi_error "invalid_enabled" "enabled must be a boolean"; exit 0 ;; esac
        case "$lh" in ''|*[!0-9]*|????*) cgi_error "invalid_learn_hours" "learn_hours must be 0-168"; exit 0 ;; esac
        [ "$lh" -le 168 ] || { cgi_error "invalid_learn_hours" "learn_hours must be 0-168"; exit 0; }
        sg=$(printf '%s' "$POST_DATA" | jq -r 'if has("sms_guard") then (.sms_guard | tostring) else "keep" end' 2>/dev/null)
        case "$sg" in true|false|keep) ;; *) cgi_error "invalid_enabled" "sms_guard must be a boolean"; exit 0 ;; esac
        jg=$(printf '%s' "$POST_DATA" | jq -r 'if has("jam_guard") then (.jam_guard | tostring) else "keep" end' 2>/dev/null)
        case "$jg" in true|false|keep) ;; *) cgi_error "invalid_enabled" "jam_guard must be a boolean"; exit 0 ;; esac
        conf_merge '.enabled = ($e == "true") | .learn_hours = ($l | tonumber)
            | (if $s == "keep" then . else .sms_guard = ($s == "true") end)
            | (if $j == "keep" then . else .jam_guard = ($j == "true") end)' --arg e "$en" --arg l "$lh" --arg s "$sg" --arg j "$jg" \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;
    reset_baseline)
        rm -f "$KNOWN" "$SINCE" 2>/dev/null
        if [ -e "$KNOWN" ] || [ -e "$SINCE" ]; then
            cgi_error "write_failed" "Could not clear the known cells"; exit 0
        fi
        touch "$RELOAD" 2>/dev/null
        cgi_success
        ;;
    *)
        cgi_error "unknown_action" "Unknown action"
        ;;
esac
exit 0
