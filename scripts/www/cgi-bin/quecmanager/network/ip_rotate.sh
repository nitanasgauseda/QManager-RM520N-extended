#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# ip_rotate.sh — New public IP settings, status and the manual run. Root work goes through the
# bare-path sudo helper; see docs/reference/ip-rotate.md.

qlog_init "cgi_ip_rotate"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/ip_rotate.sh
HELPER="${IR_HELPER:-/usr/bin/qmanager_ip_rotate}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(ip_rotate_config)
    running=false; progress=null
    if _ir_running; then
        running=true
        p=$(jq -c '.' "$IR_PROGRESS" 2>/dev/null); [ -n "$p" ] && progress="$p"
    fi
    last=$(jq -c '.' "$IR_LAST" 2>/dev/null); [ -n "$last" ] || last=null
    hist=$(tail -n 20 "$IR_HISTORY" 2>/dev/null | jq -c -R -n '[inputs | try fromjson catch empty] | reverse' 2>/dev/null)
    [ -n "$hist" ] || hist='[]'
    next=$(ip_rotate_next_run); [ -n "$next" ] || next=null
    jq -n -c --argjson c "$cfg" --argjson r "$running" --argjson p "$progress" --argjson l "$last" --argjson h "$hist" --argjson n "$next" \
        '{success: true, config: $c, running: $r, progress: $p, last: $l, history: $h, next_run: $n}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action | if type == "string" then . else "" end' 2>/dev/null)

case "$action" in
save)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$(ip_rotate_config)" '
        . as $in
        | if type == "object"
             and ($in.enabled == null or ($in.enabled | type) == "boolean")
             and ($in.mode == null or $in.mode == "interval" or $in.mode == "daily")
             and ($in.interval_h == null or (($in.interval_h | type) == "number" and $in.interval_h >= 1 and $in.interval_h <= 24 and $in.interval_h == ($in.interval_h | floor)))
             and ($in.hour == null or (($in.hour | type) == "number" and $in.hour >= 0 and $in.hour <= 23 and $in.hour == ($in.hour | floor)))
          then $cur
               | .enabled = (if $in.enabled == null then .enabled else $in.enabled end)
               | .mode = (if $in.mode == null then .mode else $in.mode end)
               | .interval_h = (if $in.interval_h == null then .interval_h else $in.interval_h end)
               | .hour = (if $in.hour == null then .hour else $in.hour end)
          else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    printf '%s\n' "$new" > "$IR_CONFIG.tmp" && mv -f "$IR_CONFIG.tmp" "$IR_CONFIG" \
        || { rm -f "$IR_CONFIG.tmp"; cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --argjson c "$new" '{success: true, config: $c}'
    ;;
now)
    r=$(helper "$HELPER" now)
    printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not start"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
