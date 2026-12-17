#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# honeypot.sh — cellular honeypot settings, hits, bans and actions. Root work goes through the bare-path
# sudo helper; see docs/reference/honeypot.md.

qlog_init "cgi_honeypot"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/honeypot.sh
HELPER="${HP_HELPER:-/usr/bin/qmanager_honeypot}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

# Helper reply as the response when it carries a verdict, with the current config added.
relay() {
    printf '%s' "$1" | jq -e '.success != null' >/dev/null 2>&1 \
        && printf '%s\n' "$1" | jq -c --argjson c "$(hp_config)" '. + {config: $c}' \
        || cgi_error "failed" "$2"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(hp_config)
    pid=""
    read -r pid 2>/dev/null < "$HP_PID"
    running=false
    case "$pid" in ''|*[!0-9]*) ;; *) [ -d "/proc/$pid" ] && running=true ;; esac
    state=null
    [ "$running" = true ] && state=$(jq -c 'select(type == "object") | {mode, active, skipped, v6, started}' "$HP_STATE" 2>/dev/null)
    [ -n "$state" ] || state=null
    stats=$(jq -c 'select(type == "object") |
        def top($m): ($m // {}) | to_entries | sort_by(-.value) | .[0:10];
        {total: (.total // 0), unique_sources: (.unique_sources // 0), bans: (.bans // 0), first: .first, last: .last,
         top_sources: [top(.sources)[] | {ip: .key, count: .value}],
         top_users: [top(.users)[] | {value: .key, count: .value}],
         top_passwords: [top(.passwords)[] | {value: .key, count: .value}],
         ports: [(.ports // {}) | to_entries[] | {port: (.key | tonumber), count: .value}] | sort_by(.port)}' "$HP_STATS" 2>/dev/null)
    [ -n "$stats" ] || stats='{"total":0,"unique_sources":0,"bans":0,"first":null,"last":null,"top_sources":[],"top_users":[],"top_passwords":[],"ports":[]}'
    recent=$(tail -n 50 "$HP_LOG" 2>/dev/null | jq -c -R -n '[inputs | try fromjson catch empty | select(type == "object")] | reverse' 2>/dev/null)
    [ -n "$recent" ] || recent='[]'
    bans=$(jq -c 'if type == "array" then reverse else [] end' "$HP_BANS" 2>/dev/null)
    [ -n "$bans" ] || bans='[]'
    jq -n -c --argjson c "$cfg" --argjson r "$running" --argjson s "$state" --argjson st "$stats" --argjson rc "$recent" --argjson b "$bans" \
        '{success: true, config: $c, running: $r, status: $s, stats: $st, recent: $rc, bans: $b}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    cur=$(hp_config)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$cur" '
        def okport: type == "number" and . == floor and . >= 1 and . <= 9999;
        if (.enabled | type) == "boolean"
           and ((.ports | type) == "null" or ((.ports | type) == "array" and (.ports | length) <= 8 and all(.ports[]; okport)))
           and ((.autoban | type) == "null" or (.autoban | type) == "boolean")
           and ((.ban_after | type) == "null" or ((.ban_after | type) == "number" and .ban_after >= 1 and .ban_after <= 100 and .ban_after == (.ban_after | floor)))
        then {enabled: .enabled,
              ports: (if (.ports | type) == "array" then (.ports | unique) else $cur.ports end),
              autoban: (if (.autoban | type) == "boolean" then .autoban else $cur.autoban end),
              ban_after: (if (.ban_after | type) == "number" then .ban_after else $cur.ban_after end)}
        else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    printf '%s\n' "$new" > "$HP_CONFIG.tmp" && mv -f "$HP_CONFIG.tmp" "$HP_CONFIG" \
        || { rm -f "$HP_CONFIG.tmp"; cgi_error "failed" "Could not save"; exit 0; }
    { : > "$HP_RELOAD"; } 2>/dev/null
    was=$(printf '%s' "$cur" | jq -r '.enabled')
    want=$(printf '%s' "$new" | jq -r '.enabled')
    ports_changed=$(jq -n -r --argjson a "$cur" --argjson b "$new" '($a.ports != $b.ports)')
    if [ "$want" = "true" ] && { [ "$was" != "true" ] || [ "$ports_changed" = "true" ]; }; then
        relay "$(helper "$HELPER" start)" "Could not start the honeypot"
    elif [ "$want" != "true" ] && [ "$was" = "true" ]; then
        relay "$(helper "$HELPER" stop)" "Could not stop the honeypot"
    else
        jq -n -c --argjson c "$(hp_config)" '{success: true, config: $c}'
    fi
    ;;
unban)
    ip=$(printf '%s' "$POST_DATA" | jq -r 'if (.ip | type) == "string" then .ip else empty end' 2>/dev/null)
    hp_valid_ip "$ip" || { cgi_error "invalid_address" "Invalid address"; exit 0; }
    relay "$(helper "$HELPER" unban "$ip")" "Could not remove the ban"
    ;;
clear_log)
    relay "$(helper "$HELPER" clear)" "Could not clear the log"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
