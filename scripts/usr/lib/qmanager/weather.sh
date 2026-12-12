#!/bin/sh
# weather.sh — hourly Open-Meteo reading kept beside the signal history (insights.json "weather").
# Sourced by homeauto.sh in the poller; see docs/reference/weather.md.

[ -n "${_WEATHER_LOADED:-}" ] && return 0
_WEATHER_LOADED=1

: "${WX_CSV:=/usrdata/qmanager/sighist/weather.csv}"
: "${WX_INSIGHTS:=/etc/qmanager/insights.json}"
: "${WX_TOWER_CONF:=${CG_TOWER_CONF:-/etc/qmanager/tower_map.json}}"
: "${WX_URL:=https://api.open-meteo.com/v1/forecast}"
WX_KEEP_DAYS=90
WX_SANE_EPOCH=1700000000

_wx_next=0
_wx_pid=""

weather_enabled() {
    [ -f "$WX_INSIGHTS" ] && [ "$(jq -r '.weather == true' "$WX_INSIGHTS" 2>/dev/null)" = "true" ]
}

# Home from the tower map as "lat lon" rounded to 2 decimals; fails without a valid home.
weather_home() {
    local h
    [ -f "$WX_TOWER_CONF" ] || return 1
    h=$(jq -r '.home // empty | select((.lat | type) == "number" and (.lon | type) == "number") | "\(.lat) \(.lon)"' "$WX_TOWER_CONF" 2>/dev/null)
    [ -n "$h" ] || return 1
    # shellcheck disable=SC2086
    set -- $h
    awk -v a="$1" -v o="$2" 'BEGIN { if (a + 0 >= -90 && a + 0 <= 90 && o + 0 >= -180 && o + 0 <= 180) printf "%.2f %.2f", a, o; else exit 1 }'
}

# One blocking fetch: appends "epoch,temp,hum,precip,rain,snow,cloud,wind" and drops rows older than 90 days.
weather_fetch() {
    local home lat lon raw row now cutoff tmp
    home=$(weather_home) || return 2
    # shellcheck disable=SC2086
    set -- $home
    lat="$1"; lon="$2"
    now=$(date +%s)
    raw=$(curl -fsS --max-time 15 "${WX_URL}?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,precipitation,rain,snowfall,cloud_cover,wind_speed_10m" 2>/dev/null) || return 1
    row=$(printf '%s' "$raw" | jq -r --argjson now "$now" '.current | select(type == "object")
        | [$now, .temperature_2m, .relative_humidity_2m, .precipitation, .rain, .snowfall, .cloud_cover, .wind_speed_10m]
        | map(if type == "number" then tostring else "" end) | join(",")' 2>/dev/null)
    case "$row" in "$now",*) ;; *) return 1 ;; esac
    [ "$row" != "$now,,,,,,," ] || return 1
    mkdir -p "${WX_CSV%/*}" 2>/dev/null
    cutoff=$((now - WX_KEEP_DAYS * 86400))
    tmp="$WX_CSV.tmp.$$"
    { cat "$WX_CSV" 2>/dev/null; printf '%s\n' "$row"; } \
        | awk -F, -v c="$cutoff" '$1 ~ /^[0-9]+$/ && $1 + 0 >= c + 0' > "$tmp" \
        && [ -s "$tmp" ] && chmod 644 "$tmp" && mv -f "$tmp" "$WX_CSV" \
        || { rm -f "$tmp"; return 1; }
}

# Called by homeauto_tick with uptime seconds. Costs builtins until the 5-minute gate opens.
weather_tick() {
    local up="$1" now last
    [ "$up" -ge "$_wx_next" ] || return 0
    _wx_next=$((up + 300))
    [ "${conn_internet_available:-}" = "true" ] || return 0
    weather_enabled || return 0
    [ -n "$_wx_pid" ] && [ -d "/proc/$_wx_pid" ] && return 0
    now=$(date +%s)
    [ "$now" -ge "$WX_SANE_EPOCH" ] || return 0
    last=$(tail -n 1 "$WX_CSV" 2>/dev/null); last="${last%%,*}"
    case "$last" in ''|*[!0-9]*) last=0 ;; esac
    [ "$last" -le "$now" ] || last=0
    [ $((now - last)) -ge 3300 ] || return 0
    ( weather_fetch ) </dev/null >/dev/null 2>&1 &
    _wx_pid=$!
}
