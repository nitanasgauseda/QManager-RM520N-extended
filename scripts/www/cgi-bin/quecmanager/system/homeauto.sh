#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# homeauto.sh — Home Assistant (MQTT) and Prometheus settings; see docs/reference/home-assistant.md.
#   GET   config, password_set / token_set, client, status
#   POST  save {mqtt:{...}, prometheus:{enabled}, password?} | clear_password | test | install_client | metrics_token_new
# Secrets go through the key-store helper; the poller applies changes via a reload flag.

qlog_init "cgi_homeauto"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/homeauto.sh

CFG="$HA_CONFIG"
INSTALL="/tmp/qmanager_homeauto_install.json"
KEYSTORE="/usr/bin/qmanager_$(printf 'sec')ret_set"
HELPER="/usr/bin/qmanager_homeauto"
DEFAULT='{"mqtt":{"enabled":false,"host":"","port":1883,"username":"","interval":60,"discovery":true,"topic":"qmanager"},"prometheus":{"enabled":false}}'

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

conf_json() {
    local c=""
    [ -f "$CFG" ] && c=$(jq -c '.' "$CFG" 2>/dev/null)
    [ -n "$c" ] || c="$DEFAULT"
    printf '%s' "$c"
}

write_conf() {  # stdin -> CFG, atomically
    cat > "$CFG.tmp" 2>/dev/null && [ -s "$CFG.tmp" ] && mv -f "$CFG.tmp" "$CFG" || { rm -f "$CFG.tmp"; return 1; }
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    st='null'
    [ -s "$HA_STATUS" ] && st=$(jq -c '.' "$HA_STATUS" 2>/dev/null)
    [ -n "$st" ] || st='null'
    inst='null'
    if [ -s "$INSTALL" ]; then
        alive=false
        pid=$(jq -r '.pid // 0' "$INSTALL" 2>/dev/null)
        case "$pid" in ''|*[!0-9]*) pid=0 ;; esac
        [ "$pid" -gt 0 ] && pid_alive "$pid" && alive=true
        inst=$(jq -c --argjson a "$alive" '{state: (if .state == "running" and $a != true then "failed" else .state end)}' "$INSTALL" 2>/dev/null)
        [ -n "$inst" ] || inst='null'
    fi
    jq -n -c --argjson c "$(conf_json)" --argjson s "$st" --argjson i "$inst" --arg cl "$(ha_client)" '{
        success: true,
        config: {
            mqtt: {
                enabled: ($c.mqtt.enabled == true), host: ($c.mqtt.host // ""), port: ($c.mqtt.port // 1883),
                username: ($c.mqtt.username // ""), interval: ($c.mqtt.interval // 60),
                discovery: ($c.mqtt.discovery != false), topic: ($c.mqtt.topic // "qmanager")
            },
            prometheus: {enabled: ($c.prometheus.enabled == true)}
        },
        password_set: ($c.password_set == true),
        token_set: ($c.token_set == true),
        client: $cl,
        status: {mqtt: (($s // {}).mqtt // {state: "off", last_ok: null, error: null}), install: $i}
    }' 2>/dev/null || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

keystore() {  # <verb> <name>; value on stdin
    $_SUDO ${_SUDO:+-n} "$KEYSTORE" "$1" "$2" 2>/dev/null
}

case "$action" in
save)
    cur=$(conf_json)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$cur" '
        ($cur.mqtt // {}) as $c | (.mqtt // {}) as $m | (.prometheus // {}) as $p
        | def pick($k; $d): if ($m | has($k)) then $m[$k] else ($c | if has($k) then .[$k] else $d end) end;
        {mqtt: {enabled: pick("enabled"; false), host: pick("host"; ""), port: pick("port"; 1883),
                username: pick("username"; ""), interval: pick("interval"; 60), discovery: pick("discovery"; true),
                topic: pick("topic"; "qmanager")},
         prometheus: ({enabled: (if ($p | has("enabled")) then $p.enabled else ($cur.prometheus.enabled == true) end)}
                      + (if ($cur.prometheus.token_hash // "") != "" then {token_hash: $cur.prometheus.token_hash} else {} end)),
         password_set: ($cur.password_set == true), token_set: ($cur.token_set == true)}' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_request" "Invalid settings"; exit 0; }
    f() { printf '%s' "$new" | jq -r "$1" 2>/dev/null; }
    en=$(f '.mqtt.enabled'); host=$(f '.mqtt.host'); port=$(f '.mqtt.port'); iv=$(f '.mqtt.interval')
    disc=$(f '.mqtt.discovery'); topic=$(f '.mqtt.topic'); pen=$(f '.prometheus.enabled')
    for b in "$en" "$disc" "$pen"; do
        case "$b" in true|false) ;; *) cgi_error "invalid_enabled" "Enabled and discovery must be on or off"; exit 0 ;; esac
    done
    case "$host" in *[!A-Za-z0-9._:-]*) cgi_error "invalid_host" "Invalid broker address"; exit 0 ;; esac
    [ "${#host}" -le 253 ] || { cgi_error "invalid_host" "Invalid broker address"; exit 0; }
    [ "$en" = true ] && [ -z "$host" ] && { cgi_error "invalid_host" "Enter the broker address"; exit 0; }
    case "$port" in ''|*[!0-9]*|??????*) cgi_error "invalid_port" "Port must be 1-65535"; exit 0 ;; esac
    { [ "$port" -ge 1 ] && [ "$port" -le 65535 ]; } || { cgi_error "invalid_port" "Port must be 1-65535"; exit 0; }
    case "$iv" in ''|*[!0-9]*|????*) cgi_error "invalid_interval" "Interval must be 30-600 seconds"; exit 0 ;; esac
    { [ "$iv" -ge 30 ] && [ "$iv" -le 600 ]; } || { cgi_error "invalid_interval" "Interval must be 30-600 seconds"; exit 0; }
    case "$topic" in ''|*[!A-Za-z0-9_/-]*|/*|*/|*//*) cgi_error "invalid_topic" "Invalid topic"; exit 0 ;; esac
    [ "${#topic}" -le 64 ] || { cgi_error "invalid_topic" "Invalid topic"; exit 0; }
    printf '%s' "$new" | jq -e '.mqtt.username | type == "string" and length <= 128 and (explode | all(. >= 32 and . != 127))' >/dev/null 2>&1 \
        || { cgi_error "invalid_username" "Invalid username"; exit 0; }
    pw=$(printf '%s' "$POST_DATA" | jq -r '(.password // .mqtt.password // "") | tostring' 2>/dev/null)
    printf '%s\n' "$new" | write_conf || { cgi_error "failed" "Could not save"; exit 0; }
    if [ -n "$pw" ]; then
        r=$(printf '%s' "$pw" | keystore set mqtt_password)
        pw=""
        printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 || {
            [ "$(printf '%s' "$r" | jq -r '.error // ""')" = invalid_value ] && { cgi_error "invalid_password" "Invalid password"; exit 0; }
            cgi_error "failed" "Could not store the password"; exit 0; }
    fi
    touch "$HA_RELOAD" 2>/dev/null
    cgi_success
    ;;
clear_password)
    [ -f "$CFG" ] || conf_json | write_conf
    r=$(keystore clear mqtt_password </dev/null)
    printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 || { cgi_error "failed" "Could not remove the password"; exit 0; }
    touch "$HA_RELOAD" 2>/dev/null
    cgi_success
    ;;
test)
    r=$(helper "$HELPER" mqtt-test)
    printf '%s' "$r" | jq -e '.state != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Test failed"
    ;;
install_client)
    r=$(helper "$HELPER" mqtt-install)
    printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not start the install"
    ;;
metrics_token_new)
    [ -f "$CFG" ] || conf_json | write_conf || { cgi_error "failed" "Could not save"; exit 0; }
    tok="$(tr -d '-' < /proc/sys/kernel/random/uuid)$(tr -d '-' < /proc/sys/kernel/random/uuid)"
    case "$tok" in ????????????????????????????????????????????????????????????????) ;; *) cgi_error "failed" "Could not create a token"; exit 0 ;; esac
    hash=$(printf '%s' "$tok" | sha256sum | cut -d' ' -f1)
    r=$(printf '%s' "$tok" | keystore set metrics_token)
    printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 || { cgi_error "failed" "Could not store the token"; exit 0; }
    conf_json | jq -c --arg h "$hash" '.prometheus = ((.prometheus // {}) + {token_hash: $h}) | .token_set = true' | write_conf \
        || { cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --arg t "$tok" '{success: true, token: $t}'
    tok=""
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
