#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# stealth_sms.sh — hidden / binary SMS detector: settings, log, last check and actions.
# The root poller does the work; this CGI only reads state and drops request flags.
# See docs/reference/stealth-sms.md.

qlog_init "cgi_stealth_sms"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/stealth_sms.sh

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(ss_config)
    last=$(jq -c 'select(type == "object")' "$SS_LAST" 2>/dev/null); [ -n "$last" ] || last=null
    running=false
    read -r pid _ 2>/dev/null < "$SS_PIDFILE"
    case "$pid" in ''|*[!0-9]*) ;; *) [ -d "/proc/$pid" ] && running=true ;; esac
    log=$(tail -n 100 "$SS_LOG" 2>/dev/null | jq -c -R -n '[inputs | try fromjson catch empty | select(type == "object")] | reverse' 2>/dev/null)
    [ -n "$log" ] || log='[]'
    total=$(wc -l 2>/dev/null < "$SS_LOG")
    case "$total" in ''|*[!0-9]*) total=0 ;; esac
    jq -n -c --argjson c "$cfg" --argjson l "$last" --argjson r "$running" --argjson g "$log" --argjson n "$total" --argjson lim "$(ss_limits)" \
        '{success: true, config: $c, running: $r, last_check: $l, log: $g, log_total: $n, limits: $lim}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    en=$(printf '%s' "$POST_DATA" | jq -r 'if (.enabled | type) == "boolean" then .enabled else empty end' 2>/dev/null)
    case "$en" in true|false) ;; *) cgi_error "invalid_config" "Invalid settings"; exit 0 ;; esac
    printf '{"enabled":%s}\n' "$en" > "$SS_CONFIG.tmp" && mv -f "$SS_CONFIG.tmp" "$SS_CONFIG" \
        || { rm -f "$SS_CONFIG.tmp"; cgi_error "failed" "Could not save"; exit 0; }
    { : > "$SS_RELOAD_FLAG"; } 2>/dev/null
    jq -n -c --argjson c "$(ss_config)" '{success: true, config: $c}'
    ;;
check_now)
    [ "$(ss_config | jq -r '.enabled')" = "true" ] || { cgi_error "disabled" "Turn the check on first"; exit 0; }
    { : > "$SS_NOW_FLAG"; } 2>/dev/null || { cgi_error "failed" "Could not queue the check"; exit 0; }
    echo '{"success":true,"queued":true}'
    ;;
clear_log)
    { : > "$SS_CLEAR_FLAG"; } 2>/dev/null || { cgi_error "failed" "Could not queue the request"; exit 0; }
    echo '{"success":true,"queued":true}'
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
