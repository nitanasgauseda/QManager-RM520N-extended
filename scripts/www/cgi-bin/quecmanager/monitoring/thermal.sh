#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# thermal.sh — read-only thermal / throttle detector: settings, live state and history.
#   GET [?range=24h|7d|30d]  config + current + today + events(50) + series(<=500)
#   POST save {enabled, warn_c, throttle_c}
# The poller (thermal.sh -> thermal_watch) does the watching; this CGI never touches the modem.

qlog_init "cgi_thermal"
cgi_headers
cgi_handle_options

CONF="${QM_THERMAL_CONFIG:-/etc/qmanager/thermal.json}"
STATUS="${QM_THERMAL_STATUS:-/tmp/qmanager_thermal.json}"
CSV="${QM_THERMAL_CSV:-/usrdata/qmanager/thermal.csv}"
EVENTS="${QM_THERMAL_EVENTS:-/usrdata/qmanager/thermal_events.log}"
RELOAD="${QM_THERMAL_RELOAD:-/tmp/qmanager_thermal_reload}"

conf_json() {
    _c=""
    [ -f "$CONF" ] && _c=$(jq -c '.' "$CONF" 2>/dev/null)
    [ -n "$_c" ] || _c='{}'
    printf '%s' "$_c"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    cfg=$(conf_json | jq -c '{enabled: (.enabled == true), warn_c: (.warn_c // 70), throttle_c: (.throttle_c // 80)}' 2>/dev/null)
    [ -n "$cfg" ] || cfg='{"enabled":false,"warn_c":70,"throttle_c":80}'
    enabled=$(printf '%s' "$cfg" | jq -r '.enabled')

    # Range window for the series.
    range=$(printf '%s' "${QUERY_STRING:-}" | sed -n 's/.*range=\([^&]*\).*/\1/p')
    case "$range" in
        7d)  secs=604800 ;;
        30d) secs=2592000 ;;
        *)   secs=86400 ;;
    esac
    now=$(date +%s 2>/dev/null); case "$now" in ''|*[!0-9]*) now=0 ;; esac
    cutoff=$((now - secs))
    day0=$(date -d "$(date +%Y-%m-%d 2>/dev/null) 00:00:00" +%s 2>/dev/null)
    case "$day0" in ''|*[!0-9]*) day0=0 ;; esac

    current=null
    if [ "$enabled" = "true" ] && [ -s "$STATUS" ]; then
        current=$(jq -c '{temp:.temp, state:.state, carriers:.carriers, baseline_carriers:.baseline_carriers}' "$STATUS" 2>/dev/null)
    fi
    [ -n "$current" ] || current=null

    today='{"peak_c":null,"minutes_warm":0,"minutes_throttling":0}'
    if [ -s "$CSV" ]; then
        _t=$(awk -F, -v d0="$day0" '
            $1 ~ /^[0-9]+$/ && $1 + 0 >= d0 {
                if ($2 != "" && ($2 + 0) > peak) peak = $2 + 0
                if ($2 != "") havepeak = 1
                if ($4 == "warm") w++
                if ($4 == "throttling") th++
            }
            END { printf "{\"peak_c\":%s,\"minutes_warm\":%d,\"minutes_throttling\":%d}", (havepeak ? peak : "null"), w * 5, th * 5 }' "$CSV" 2>/dev/null)
        [ -n "$_t" ] && today="$_t"
    fi

    series='[]'
    if [ -s "$CSV" ]; then
        _s=$(awk -F, -v cutoff="$cutoff" -v max=500 '
            $1 ~ /^[0-9]+$/ && $1 + 0 >= cutoff { t[n] = $1; tc[n] = $2; cc[n] = $3; st[n] = $4; n++ }
            END {
                step = int((n + max - 1) / max); if (step < 1) step = 1
                printf "["
                first = 1
                for (i = 0; i < n; i += step) {
                    printf "%s{\"t\":%s,\"temp\":%s,\"carriers\":%s,\"state\":\"%s\"}", \
                        (first ? "" : ","), t[i], (tc[i] == "" ? "null" : tc[i]), (cc[i] == "" ? "null" : cc[i]), st[i]
                    first = 0
                }
                printf "]"
            }' "$CSV" 2>/dev/null)
        [ -n "$_s" ] && series="$_s"
    fi

    events='[]'
    if [ -s "$EVENTS" ]; then
        _e=$(tail -n 50 "$EVENTS" | jq -s '.' 2>/dev/null)
        [ -n "$_e" ] && events="$_e"
    fi

    jq -n --argjson c "$cfg" --argjson cur "$current" --argjson today "$today" \
        --argjson events "$events" --argjson series "$series" \
        '{success:true, config:$c, current:$cur, today:$today, events:$events, series:$series}'
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }
cgi_read_post
ACTION=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
[ "$ACTION" = "save" ] || { cgi_error "unknown_action" "Unknown action"; exit 0; }

int_in() {
    case "$1" in ''|*[!0-9]*|????*) return 1 ;; esac
    [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]
}
bool() { case "$1" in true|false) return 0 ;; esac; return 1; }
p() { printf '%s' "$POST_DATA" | jq -r "$1 | if . == null then \"\" else tostring end" 2>/dev/null; }

en=$(p '.enabled'); warn=$(p '.warn_c'); throttle=$(p '.throttle_c')
bool "$en" || { cgi_error "invalid_enabled" "enabled must be a boolean"; exit 0; }
int_in "$warn" 40 110 || { cgi_error "invalid_warn" "warn_c must be 40-110"; exit 0; }
int_in "$throttle" 40 110 || { cgi_error "invalid_throttle" "throttle_c must be 40-110"; exit 0; }
[ "$warn" -lt "$throttle" ] || { cgi_error "invalid_range" "warn_c must be below throttle_c"; exit 0; }

if ! jq -n --argjson en "$en" --argjson warn "$warn" --argjson throttle "$throttle" \
    '{enabled:$en, warn_c:$warn, throttle_c:$throttle}' > "${CONF}.tmp" 2>/dev/null; then
    rm -f "${CONF}.tmp"
    cgi_error "write_failed" "Could not save"
    exit 0
fi
mv "${CONF}.tmp" "$CONF" || { cgi_error "write_failed" "Could not save"; exit 0; }
touch "$RELOAD" 2>/dev/null
cgi_success
