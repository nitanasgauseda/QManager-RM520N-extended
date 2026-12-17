#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# chaff.sh — Decoy traffic settings and status. The poller does the work as root; this only
# reads the usage counter and writes the config. See docs/reference/chaff.md.

qlog_init "cgi_chaff"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/chaff.sh

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(chaff_config)
    usage=$(chaff_usage)
    last=$(jq -c '.' "$CH_LAST" 2>/dev/null); [ -n "$last" ] || last=null
    jq -n -c --argjson c "$cfg" --argjson u "$usage" --argjson l "$last" \
        '{success: true, config: $c, usage: $u, last_fire: $l}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action | if type == "string" then . else "" end' 2>/dev/null)

case "$action" in
save)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$(chaff_config)" '
        . as $in
        | if type == "object"
             and ($in.enabled == null or ($in.enabled | type) == "boolean")
             and ($in.monthly_mb == null or (($in.monthly_mb | type) == "number" and $in.monthly_mb >= 10 and $in.monthly_mb <= 1000000 and $in.monthly_mb == ($in.monthly_mb | floor)))
             and ($in.intensity == null or $in.intensity == "low" or $in.intensity == "medium" or $in.intensity == "high")
             and ($in.hours == null or $in.hours == "all" or $in.hours == "night" or $in.hours == "day")
          then $cur
               | .enabled = (if $in.enabled == null then .enabled else $in.enabled end)
               | .monthly_mb = (if $in.monthly_mb == null then .monthly_mb else $in.monthly_mb end)
               | .intensity = (if $in.intensity == null then .intensity else $in.intensity end)
               | .hours = (if $in.hours == null then .hours else $in.hours end)
          else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    printf '%s\n' "$new" > "$CH_CONFIG.tmp" && mv -f "$CH_CONFIG.tmp" "$CH_CONFIG" \
        || { rm -f "$CH_CONFIG.tmp"; cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --argjson c "$new" '{success: true, config: $c}'
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
