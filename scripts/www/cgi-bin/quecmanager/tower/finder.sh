#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# finder.sh — Tower finder settings, status and actions. Root work goes through the bare-path sudo
# helper; see docs/reference/tower-finder.md.

qlog_init "cgi_tower_finder"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/tower_finder.sh
HELPER="${TF_HELPER:-/usr/bin/qmanager_tower_finder}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(tower_finder_config)
    running=false; progress=null
    if _tf_running; then
        running=true
        p=$(jq -c '.' "$TF_PROGRESS" 2>/dev/null); [ -n "$p" ] && progress="$p"
    fi
    last=$(jq -c '.' "$TF_LAST" 2>/dev/null); [ -n "$last" ] || last=null
    next=$(tower_finder_next_run); [ -n "$next" ] || next=null
    jq -n -c --argjson c "$cfg" --argjson r "$running" --argjson p "$progress" --argjson l "$last" --argjson n "$next" \
        '{success: true, config: $c, running: $r, progress: $p, last: $l, next_run: $n}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    cfg=$(printf '%s' "$POST_DATA" | jq -c '
        if (.enabled | type) == "boolean" and (.apply_best | type) == "boolean"
           and (.day | type) == "number" and .day >= 0 and .day <= 7 and .day == (.day | floor)
           and (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor)
        then {enabled, apply_best, day, hour} else empty end' 2>/dev/null)
    [ -n "$cfg" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    printf '%s\n' "$cfg" > "$TF_CONFIG.tmp" && mv -f "$TF_CONFIG.tmp" "$TF_CONFIG" \
        || { cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --argjson c "$cfg" '{success: true, config: $c}'
    ;;
run|stop)
    r=$(helper "$HELPER" "$action")
    printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not $action"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
