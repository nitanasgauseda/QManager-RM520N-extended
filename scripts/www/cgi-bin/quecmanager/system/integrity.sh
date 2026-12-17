#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# integrity.sh — File integrity monitor settings, status and actions. Root work goes through the
# bare-path sudo helper; see docs/reference/integrity.md.

qlog_init "cgi_integrity"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/integrity.sh
HELPER="${IT_HELPER:-/usr/bin/qmanager_integrity}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

# Helper reply as the response when it carries a verdict, with the current config added.
relay() {
    printf '%s' "$1" | jq -e '.success != null' >/dev/null 2>&1 \
        && printf '%s\n' "$1" | jq -c --argjson c "$(integrity_config)" '. + {config: $c}' \
        || cgi_error "failed" "$2"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(integrity_config)
    running=false; progress=null; kind=null
    if _it_running; then
        running=true
        p=$(jq -c '.progress | if type == "number" then . else null end' "$IT_PROGRESS" 2>/dev/null); [ -n "$p" ] && progress="$p"
        k=$(jq -c '.kind | if . == "check" or . == "baseline" then . else null end' "$IT_PROGRESS" 2>/dev/null); [ -n "$k" ] && kind="$k"
    fi
    baseline=null
    set -- $(integrity_header 2>/dev/null)
    case "$1$2" in
        ''|*[!0-9]*) ;;
        *) baseline=$(jq -n -c --argjson a "$1" --argjson n "$2" '{at: $a, files: $n}') ;;
    esac
    last=$(jq -c '.' "$IT_LAST" 2>/dev/null); [ -n "$last" ] || last=null
    jq -n -c --argjson c "$cfg" --argjson r "$running" --argjson p "$progress" --argjson k "$kind" \
        --argjson b "$baseline" --argjson l "$last" \
        '{success: true, config: $c, running: $r, kind: $k, progress: $p, baseline: $b, last: $l}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    new=$(printf '%s' "$POST_DATA" | jq -c '
        if (.enabled | type) == "boolean"
           and (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor)
        then {enabled, hour} else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    was=$(integrity_config | jq -r '.enabled')
    want=$(printf '%s' "$new" | jq -r '.enabled')
    # The hour is saved first; the helper then flips enabled (and builds or drops the baseline).
    integrity_config | jq -c --argjson n "$new" '.hour = $n.hour' > "$IT_CONFIG.tmp" \
        && mv -f "$IT_CONFIG.tmp" "$IT_CONFIG" \
        || { cgi_error "failed" "Could not save"; exit 0; }
    if [ "$want" = "true" ] && [ "$was" != "true" ]; then
        relay "$(helper "$HELPER" enable)" "Could not turn the monitor on"
    elif [ "$want" != "true" ] && [ "$was" = "true" ]; then
        relay "$(helper "$HELPER" disable)" "Could not turn the monitor off"
    else
        jq -n -c --argjson c "$(integrity_config)" '{success: true, config: $c}'
    fi
    ;;
check|baseline|accept)
    relay "$(helper "$HELPER" "$action")" "Could not $action"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
