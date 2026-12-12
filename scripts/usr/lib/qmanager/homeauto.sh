#!/bin/sh
# homeauto.sh — Home Assistant MQTT publishing, plus the weather tick. Sourced by the poller (root),
# the root helper and the CGI. See docs/reference/home-assistant.md.

[ -n "${_HOMEAUTO_LOADED:-}" ] && return 0
_HOMEAUTO_LOADED=1

case ":$PATH:" in *:/opt/bin:*) ;; *) PATH="/opt/bin:/opt/sbin:$PATH"; export PATH ;; esac

: "${HA_CONFIG:=/etc/qmanager/homeauto.json}"
: "${HA_STATUS:=/tmp/qmanager_homeauto.json}"
: "${HA_STATUS_SRC:=/tmp/qmanager_status.json}"
: "${HA_PW_FILE:=/etc/qmanager-secrets/mqtt_password}"
: "${HA_VERSION_FILE:=/etc/qmanager/VERSION}"
HA_RELOAD="/tmp/qmanager_homeauto_reload"
HA_DISC_MARK="/tmp/qmanager_homeauto_disc"

if [ -f "${QM_LIB_DIR:-/usr/lib/qmanager}/weather.sh" ]; then
    . "${QM_LIB_DIR:-/usr/lib/qmanager}/weather.sh"
else
    weather_tick() { :; }
fi

_ha_next=0
_ha_mq_next=0
_ha_loaded=0
_ha_pid=""
_ha_en=0; _ha_host=""; _ha_port=1883; _ha_user=""; _ha_iv=60; _ha_disc=1; _ha_topic=qmanager
_ha_cli=none; _ha_cfgerr=""
_ha_serial=""; _ha_hname=""; _ha_sw=""
_ha_tmpd=""; _ha_pw=""; _ha_err=""
_ha_res_state=""; _ha_res_err=""

# key|name|unit|device_class|state_class — keys are the fields of ha_state_payload.
_HA_SENSORS='lte_rsrp|LTE RSRP|dBm|signal_strength|measurement
lte_rsrq|LTE RSRQ|dB||measurement
lte_sinr|LTE SINR|dB||measurement
nr_rsrp|5G RSRP|dBm|signal_strength|measurement
nr_rsrq|5G RSRQ|dB||measurement
nr_sinr|5G SINR|dB||measurement
network_type|Network type|||
bands|Bands|||
operator|Operator|||
modem_temp|Modem temperature|°C|temperature|measurement
rx_bytes|Data downloaded|B|data_size|total_increasing
tx_bytes|Data uploaded|B|data_size|total_increasing
latency_ms|Latency|ms|duration|measurement
packet_loss|Packet loss|%||measurement
uptime|Uptime|s|duration|
cpu|CPU usage|%||measurement
mem|Memory used|%||measurement'

# Which MQTT client is installed: mosquitto | curl (only when built with mqtt) | none.
ha_client() {
    if command -v mosquitto_pub >/dev/null 2>&1; then
        echo mosquitto
    elif command -v curl >/dev/null 2>&1 && curl -V 2>/dev/null | grep -qi 'mqtt'; then
        echo curl
    else
        echo none
    fi
}

_ha_ident() {
    local cl s=""
    [ -n "$_ha_serial" ] && return 0
    read -r cl < /proc/cmdline 2>/dev/null
    case "$cl" in *androidboot.serialno=*) s="${cl#*androidboot.serialno=}"; s="${s%% *}" ;; esac
    s=$(printf '%s' "$s" | tr -cd 'A-Za-z0-9' | tr 'A-Z' 'a-z')
    _ha_serial="${s:-modem}"
    _ha_hname=$(hostname 2>/dev/null | tr -cd 'A-Za-z0-9._-')
    _ha_hname="${_ha_hname:-modem}"
    _ha_sw=$(tr -d '[:space:]' < "$HA_VERSION_FILE" 2>/dev/null)
    _ha_sw="${_ha_sw:-unknown}"
}

# One jq read of the config into _ha_*; re-validated here because www-data writes the file.
ha_load() {
    local row us
    us=$(printf '\037')
    _ha_en=0; _ha_host=""; _ha_port=1883; _ha_user=""; _ha_iv=60; _ha_disc=1; _ha_topic=qmanager; _ha_cfgerr=""
    local en_s="false" disc_s="true"
    if [ -f "$HA_CONFIG" ]; then
        row=$(jq -r '(.mqtt // {}) as $m | [($m.enabled == true), ($m.host // ""), ($m.port // 1883), ($m.username // ""),
            ($m.interval // 60), ($m.discovery != false), ($m.topic // "qmanager")] | map(tostring) | join("\u001f")' "$HA_CONFIG" 2>/dev/null)
        if [ -n "$row" ]; then
            IFS="$us" read -r en_s _ha_host _ha_port _ha_user _ha_iv disc_s _ha_topic <<EOF
$row
EOF
        fi
    fi
    [ "$en_s" = "true" ] && _ha_en=1
    [ "$disc_s" = "false" ] && _ha_disc=0
    case "$_ha_port" in ''|*[!0-9]*|??????*) _ha_port=1883 ;; esac
    { [ "$_ha_port" -ge 1 ] && [ "$_ha_port" -le 65535 ]; } || _ha_port=1883
    case "$_ha_iv" in ''|*[!0-9]*|????*) _ha_iv=60 ;; esac
    [ "$_ha_iv" -ge 30 ] || _ha_iv=30
    [ "$_ha_iv" -le 600 ] || _ha_iv=600
    case "$_ha_topic" in ''|*[!A-Za-z0-9_/-]*|/*|*/|*//*) _ha_topic=qmanager ;; esac
    case "$_ha_host" in *[!A-Za-z0-9._:-]*) _ha_host=""; _ha_cfgerr="bad host" ;; esac
    case "$_ha_user" in *[[:cntrl:]]*) _ha_cfgerr="bad username" ;; esac
    [ "$_ha_en" = 0 ] || [ -n "$_ha_host" ] || [ -n "$_ha_cfgerr" ] || _ha_cfgerr="no host"

    _ha_cli=$(ha_client)
    _ha_mq_next=0
    rm -f "$HA_DISC_MARK" 2>/dev/null
    _ha_loaded=1
    if [ "$_ha_en" = 0 ]; then
        _ha_set_status off ""
    else
        _ha_ident
        [ "$_ha_cli" = none ] && _ha_set_status no_client ""
        [ -z "$_ha_cfgerr" ] || _ha_set_status error "$_ha_cfgerr"
    fi
}

# _ha_set_status <state> <error> — atomic write; last_ok survives errors. Silent while MQTT is off, except "off" itself.
_ha_set_status() {
    local lo="" t
    [ "$_ha_en" = 1 ] || [ "$1" = off ] || return 0
    [ -f "$HA_STATUS" ] && lo=$(jq -r '.mqtt.last_ok // 0' "$HA_STATUS" 2>/dev/null)
    case "$lo" in ''|*[!0-9]*) lo=0 ;; esac
    [ "$1" = ok ] && lo=$(date +%s)
    t=$(mktemp "$HA_STATUS.XXXXXX" 2>/dev/null) || return 1
    jq -n -c --arg s "$1" --argjson lo "$lo" --arg e "$2" \
        '{mqtt: {state: $s, last_ok: (if $lo > 0 then $lo else null end), error: (if $e == "" then null else $e end)}}' > "$t" 2>/dev/null \
        && chmod 644 "$t" && mv -f "$t" "$HA_STATUS" || rm -f "$t"
}

# Flat state JSON from the poller's status file; empty output when it is missing or unreadable.
ha_state_payload() {
    jq -c 'def n: if type == "number" then . else null end;
        def s: if . == null or . == "" then null else . end;
        {
            lte_rsrp: (.lte.rsrp | n), lte_rsrq: (.lte.rsrq | n), lte_sinr: (.lte.sinr | n),
            nr_rsrp: (.nr.rsrp | n), nr_rsrq: (.nr.rsrq | n), nr_sinr: (.nr.sinr | n),
            network_type: (.network.type | s),
            bands: ([(.network.carrier_components // [])[] | .band | select(. != null and . != "")] | join("+") | s),
            operator: (.network.carrier | s),
            modem_temp: (.device.temperature | n),
            rx_bytes: (.data_used.accumulated_rx_bytes | n), tx_bytes: (.data_used.accumulated_tx_bytes | n),
            latency_ms: (.connectivity.latency_ms | n), packet_loss: (.connectivity.packet_loss_pct | n),
            uptime: (.device.uptime_seconds | n), cpu: (.device.cpu_usage | n),
            mem: (if (.device.memory_total_mb | n) > 0 and (.device.memory_used_mb | n) != null
                  then (((.device.memory_used_mb / .device.memory_total_mb * 1000) + 0.5 | floor) / 10) else null end)
        }' "$HA_STATUS_SRC" 2>/dev/null
}

# _ha_timed <secs> cmd... — 124 on timeout. Falls back to a kill loop when BusyBox has no timeout applet.
_ha_timed() {
    local s="$1" p i=0
    shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$s" "$@"
        return $?
    fi
    "$@" &
    p=$!
    while kill -0 "$p" 2>/dev/null && [ "$i" -lt "$s" ]; do sleep 1; i=$((i + 1)); done
    if kill -0 "$p" 2>/dev/null; then
        kill "$p" 2>/dev/null; wait "$p" 2>/dev/null
        return 124
    fi
    wait "$p"
}

# _ha_pub <topic> <payload> <retain 0|1> — the password goes through a 0700 temp dir, never argv.
_ha_pub() {
    local t="$1" m="$2" r="$3" out rc q
    case "$_ha_cli" in
    mosquitto)
        set -- -h "$_ha_host" -p "$_ha_port" -t "$t" -m "$m" -q 1
        [ "$r" = 1 ] && set -- "$@" -r
        [ -n "$_ha_user" ] && [ -z "$_ha_pw" ] && set -- "$@" -u "$_ha_user"
        out=$(_ha_timed 15 env XDG_CONFIG_HOME="$_ha_tmpd" mosquitto_pub "$@" 2>&1 </dev/null); rc=$?
        ;;
    curl)
        {
            printf 'url = "mqtt://%s:%s/%s"\n' "$_ha_host" "$_ha_port" "$t"
            if [ -n "$_ha_user" ]; then
                q=$(printf '%s:%s' "$_ha_user" "$_ha_pw" | sed 's/\\/\\\\/g; s/"/\\"/g')
                printf 'user = "%s"\n' "$q"
            fi
        } > "$_ha_tmpd/curl.cfg"
        out=$(_ha_timed 15 curl -sS --max-time 10 -K "$_ha_tmpd/curl.cfg" -d "$m" 2>&1 </dev/null); rc=$?
        ;;
    *) _ha_err="no client"; return 1 ;;
    esac
    [ "$rc" -eq 0 ] && return 0
    if [ "$rc" -eq 124 ]; then
        _ha_err="timed out"
    else
        _ha_err=$(printf '%s' "$out" | head -n 1 | tr -d '\000-\037' | cut -c1-120)
        _ha_err="${_ha_err:-publish failed}"
    fi
    return 1
}

_ha_disc_due() {
    local n
    [ -f "$HA_DISC_MARK" ] || return 0
    [ "$_ha_cli" = curl ] || return 1
    read -r n < "$HA_DISC_MARK" 2>/dev/null
    case "$n" in ''|*[!0-9]*) return 0 ;; esac
    [ "$n" -ge 10 ]
}

_ha_discovery() {
    local key name unit dc sc pl base="$_ha_topic/$_ha_serial"
    while IFS='|' read -r key name unit dc sc; do
        [ -n "$key" ] || continue
        pl=$(jq -n -c --arg name "$name" --arg uid "qmanager_${_ha_serial}_${key}" --arg st "$base/state" --arg av "$base/status" \
            --arg key "$key" --arg unit "$unit" --arg dc "$dc" --arg sc "$sc" --arg ident "qmanager_${_ha_serial}" \
            --arg dname "QManager $_ha_hname" --arg sw "$_ha_sw" --argjson exp $((_ha_iv * 3 + 30)) '
            {name: $name, unique_id: $uid, state_topic: $st, value_template: ("{{ value_json." + $key + " }}"),
             availability_topic: $av, expire_after: $exp,
             device: {identifiers: [$ident], name: $dname, model: "RM520N", sw_version: $sw}}
            + (if $unit != "" then {unit_of_measurement: $unit} else {} end)
            + (if $dc != "" then {device_class: $dc} else {} end)
            + (if $sc != "" then {state_class: $sc} else {} end)' 2>/dev/null)
        [ -n "$pl" ] || { _ha_err="discovery build failed"; return 1; }
        _ha_pub "homeassistant/sensor/qmanager_${_ha_serial}_${key}/config" "$pl" 1 || return 1
    done <<EOF
$_HA_SENSORS
EOF
    return 0
}

_ha_cleanup() {
    [ -n "$_ha_tmpd" ] && rm -rf "$_ha_tmpd"
    _ha_tmpd=""; _ha_pw=""
}

_ha_fin() {
    _ha_res_state="$1"; _ha_res_err="$2"
    _ha_cleanup
    trap - EXIT INT TERM
    _ha_set_status "$1" "$2"
    [ "$1" = ok ]
}

# One publish cycle: discovery when due, availability, state. Run it in a subshell (it sets traps).
# Result lands in _ha_res_state/_ha_res_err and, while MQTT is on, in HA_STATUS.
ha_publish() {
    local payload base="" sent=0 n=0
    _ha_res_state=error; _ha_res_err=""
    [ "$_ha_cli" != none ] || { _ha_fin no_client ""; return 1; }
    [ -n "$_ha_host" ] || { _ha_fin error "${_ha_cfgerr:-no host}"; return 1; }
    payload=$(ha_state_payload)
    [ -n "$payload" ] || { _ha_fin error "no data"; return 1; }
    _ha_ident
    _ha_tmpd=$(mktemp -d /tmp/qmha.XXXXXX 2>/dev/null) || { _ha_fin error "no temp dir"; return 1; }
    trap '_ha_cleanup; exit 1' INT TERM
    trap '_ha_cleanup' EXIT
    _ha_pw=""
    [ -s "$HA_PW_FILE" ] && _ha_pw=$(cat "$HA_PW_FILE" 2>/dev/null)
    if [ -n "$_ha_pw" ] && [ "$_ha_cli" = mosquitto ]; then
        { [ -n "$_ha_user" ] && printf -- '-u %s\n' "$_ha_user"; printf -- '-P %s\n' "$_ha_pw"; } > "$_ha_tmpd/mosquitto_pub"
    fi
    base="$_ha_topic/$_ha_serial"
    if [ "$_ha_disc" = 1 ] && _ha_disc_due; then
        _ha_discovery || { _ha_fin error "$_ha_err"; return 1; }
        echo 0 > "$HA_DISC_MARK" 2>/dev/null
        sent=1
    fi
    _ha_pub "$base/status" online 1 && _ha_pub "$base/state" "$payload" 1 || { _ha_fin error "$_ha_err"; return 1; }
    if [ "$_ha_cli" = curl ] && [ "$sent" = 0 ] && [ -f "$HA_DISC_MARK" ]; then
        read -r n < "$HA_DISC_MARK" 2>/dev/null
        case "$n" in ''|*[!0-9]*) n=0 ;; esac
        echo $((n + 1)) > "$HA_DISC_MARK" 2>/dev/null
    fi
    _ha_fin ok ""
}

# Called by the poller every cycle: builtins only until the 15 s gate opens.
homeauto_tick() {
    local up
    read -r up _ < /proc/uptime 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_ha_next" ] || return 0
    _ha_next=$((up + 15))
    if [ "$_ha_loaded" != 1 ] || [ -e "$HA_RELOAD" ]; then
        rm -f "$HA_RELOAD" 2>/dev/null
        ha_load
    fi
    if [ "$_ha_en" = 1 ] && [ "$_ha_cli" != none ] && [ -z "$_ha_cfgerr" ] \
        && [ "$up" -ge "$_ha_mq_next" ] && [ -s "$HA_STATUS_SRC" ]; then
        if [ -n "$_ha_pid" ] && [ -d "/proc/$_ha_pid" ]; then
            :
        else
            _ha_mq_next=$((up + _ha_iv))
            ( ha_publish ) </dev/null >/dev/null 2>&1 &
            _ha_pid=$!
        fi
    fi
    weather_tick "$up"
}
