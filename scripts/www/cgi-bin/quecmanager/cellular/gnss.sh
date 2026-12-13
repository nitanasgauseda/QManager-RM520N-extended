#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# gnss.sh — GPS settings, live status, track and actions. Root work goes through the bare-path sudo
# helper; see docs/reference/gnss.md.

qlog_init "cgi_gnss"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/gnss.sh
HELPER="${GN_HELPER:-/usr/bin/qmanager_gnss}"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

# YYYY-MM-DD only; the value ends up in a file name.
valid_day() {
    case "$1" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) return 0 ;; esac
    return 1
}

# Helper reply as the response when it carries a verdict, with the current config added.
relay() {
    printf '%s' "$1" | jq -e '.success != null' >/dev/null 2>&1 \
        && printf '%s\n' "$1" | jq -c --argjson c "$(gnss_config)" '. + {config: $c}' \
        || cgi_error "failed" "$2"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    case "$QUERY_STRING" in
    track=*)
        day="${QUERY_STRING#track=}"; day="${day%%&*}"
        valid_day "$day" || { cgi_error "invalid_date" "Invalid date"; exit 0; }
        f="$GN_TRACK_DIR/$day.csv"
        if [ -f "$f" ] && [ ! -L "$f" ]; then
            awk -F, -v max=2000 'NF >= 8 { n++; l[n] = $0 }
                END { step = (n > max) ? int((n + max - 2) / (max - 1)) : 1
                      for (i = 1; i <= n; i += step) print l[i]
                      if (n > 0 && (n - 1) % step != 0) print l[n] }' "$f" 2>/dev/null \
                | jq -c -R -n 'def n: if . == "" then null else (try tonumber catch null) end;
                    {success: true, points: [inputs | split(",") | select(length >= 8)
                        | {t: (.[0] | n), lat: (.[1] | n), lon: (.[2] | n), speed: (.[3] | n),
                           net: .[4], band: .[5], rsrp: (.[6] | n), sinr: (.[7] | n)}
                        | select(.t != null and .lat != null and .lon != null)]}' 2>/dev/null \
                || cgi_error "failed" "Could not read the track"
        else
            echo '{"success":true,"points":[]}'
        fi
        exit 0
        ;;
    esac

    cfg=$(gnss_config)
    status=null
    if [ "$(printf '%s' "$cfg" | jq -r '.enabled')" = "true" ] && [ -s "$GN_STATUS" ]; then
        read -r up _ < "$GN_UPTIME" 2>/dev/null; up="${up%%.*}"
        case "$up" in ''|*[!0-9]*) up=0 ;; esac
        st=$(jq -c --argjson up "$up" '. + {age_s: (if (.updated | type) == "number" then ($up - .updated) else null end)}' "$GN_STATUS" 2>/dev/null)
        [ -n "$st" ] && status="$st"
    fi
    events=$(tail -n 50 "$GN_EVENTS" 2>/dev/null | jq -c -R -n '[inputs | try fromjson catch empty] | reverse' 2>/dev/null)
    [ -n "$events" ] || events='[]'
    home=$(gnss_home)
    hsrc=$(jq -r '.home.source // "map"' "$GN_TOWER_CONF" 2>/dev/null)
    days=$(for f in "$GN_TRACK_DIR"/*.csv; do
        [ -f "$f" ] || continue
        n="${f##*/}"; n="${n%.csv}"
        valid_day "$n" && printf '%s\n' "$n"
    done | sort -r)
    gc=""
    [ -s "$GN_CFGTXT" ] && gc=$(head -n 1 "$GN_CFGTXT" 2>/dev/null | tr -d '\r')
    jq -n -c --argjson c "$cfg" --argjson s "$status" --argjson e "$events" --arg h "$home" --arg hs "${hsrc:-map}" --arg d "$days" --arg g "$gc" \
        '{success: true, config: $c, status: $s, events: $e,
          home: (if $h == "" then null else ($h | split(" ") | map(tonumber) | {lat: .[0], lon: .[1], source: (if $hs == "gps" then "gps" else "map" end)}) end),
          track_days: ($d | split("\n") | map(select(. != ""))),
          gnssconfig: (if $g == "" then null else $g end)}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$(gnss_config)" '
        . as $in
        | if type == "object"
             and ($in.time_sync == null or ($in.time_sync | type) == "boolean")
             and ($in.jam_alerts == null or ($in.jam_alerts | type) == "boolean")
             and ($in.track == null or ($in.track | type) == "boolean")
             and ($in.geofence == null or (($in.geofence | type) == "object"
                  and ($in.geofence.enabled == null or ($in.geofence.enabled | type) == "boolean")
                  and ($in.geofence.radius_m == null or (($in.geofence.radius_m | type) == "number"
                       and $in.geofence.radius_m >= 50 and $in.geofence.radius_m <= 50000
                       and $in.geofence.radius_m == ($in.geofence.radius_m | floor)))))
          then $cur
               | .time_sync = (if $in.time_sync == null then .time_sync else $in.time_sync end)
               | .jam_alerts = (if $in.jam_alerts == null then .jam_alerts else $in.jam_alerts end)
               | .track = (if $in.track == null then .track else $in.track end)
               | .geofence.enabled = (if $in.geofence.enabled == null then .geofence.enabled else $in.geofence.enabled end)
               | .geofence.radius_m = (if $in.geofence.radius_m == null then .geofence.radius_m else $in.geofence.radius_m end)
          else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    printf '%s\n' "$new" | gnss_config_write || { cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --argjson c "$new" '{success: true, config: $c}'
    ;;
on|off)
    r=$(helper "$HELPER" "$action")
    relay "$r" "Could not turn GPS $action"
    ;;
set_home)
    r=$(helper "$HELPER" set-home)
    if printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1; then
        printf '%s\n' "$r" | jq -c '{success: true, home: {lat: .lat, lon: .lon}}'
    else
        relay "$r" "Could not set the home position"
    fi
    ;;
clear_track)
    day=$(printf '%s' "$POST_DATA" | jq -r '.date | if type == "string" then . else "" end' 2>/dev/null)
    valid_day "$day" || { cgi_error "invalid_date" "Invalid date"; exit 0; }
    r=$(helper "$HELPER" clear-track "$day")
    relay "$r" "Could not clear the track"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
