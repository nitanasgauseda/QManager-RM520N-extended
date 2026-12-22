#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# apn_scout.sh — tries other APNs beside the running connection. See docs/reference/apn-scout.md.
#   GET   {running, run|null}
#   POST  {action: "start", apns: [1..8]} | {action: "stop"}

qlog_init "cgi_apn_scout"
cgi_headers
cgi_handle_options
SCOUT=/usr/bin/qmanager_apn_scout

if [ "$REQUEST_METHOD" = "GET" ]; then
    if "$SCOUT" alive; then running=true; else
        running=false
        # A run cut off by a reboot left its context behind.
        [ -f /etc/qmanager/apn_scout_cid ] && "$SCOUT" clean >/dev/null 2>&1
    fi
    run=$(jq -c --argjson r "$running" 'select(type == "object")
        | if .state == "running" and ($r | not) then . + {state: "error", error: "interrupted", current: null} else . end' /tmp/qmanager_apn_scout.json 2>/dev/null)
    jq -n --argjson r "$running" --argjson s "${run:-null}" '{success: true, running: $r, run: $s}'
    exit 0
fi
[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }
cgi_read_post
case "$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)" in
    start)
        # Checked for plain APN characters before the list is split into arguments.
        list=$(printf '%s' "$POST_DATA" | jq -r 'if (.apns | type) == "array" and all(.apns[]; type == "string" and length > 0) then .apns | join(" ") else "" end' 2>/dev/null)
        case "$list" in ''|*[!A-Za-z0-9._\ -]*) cgi_error "bad_list" "Choose 1 to 8 valid APNs"; exit 0 ;; esac
        "$SCOUT" start $list >/dev/null 2>&1
        case "$?" in
            0) cgi_success ;;
            2) cgi_error "bad_list" "Choose 1 to 8 valid APNs" ;;
            3) cgi_error "already_running" "A test is already running" ;;
            *) cgi_error "failed" "The test did not start" ;;
        esac ;;
    stop) if "$SCOUT" stop; then cgi_success; else cgi_error "failed" "The test did not stop"; fi ;;
    *) cgi_error "unknown_action" "Unknown action" ;;
esac
