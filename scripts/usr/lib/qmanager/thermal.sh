#!/bin/sh
# thermal.sh — read-only thermal / throttle detector (thermal_watch, called by the poller each cycle).
# Reads temperature + carrier count from the status cache and only reports; it NEVER changes throttling,
# governor, TX power or NV and issues no AT write (its one AT use is the read-only AT+QCAINFO fallback).
# See docs/reference/thermal.md.

[ -n "${_THERMAL_LOADED:-}" ] && return 0
_THERMAL_LOADED=1

: "${TH_CONFIG:=/etc/qmanager/thermal.json}"
: "${TH_STATUS:=/tmp/qmanager_thermal.json}"
: "${TH_SRC:=/tmp/qmanager_status.json}"
: "${TH_DIR:=/usrdata/qmanager}"
: "${TH_BASELINE:=$TH_DIR/thermal_baseline.json}"
: "${TH_CSV:=$TH_DIR/thermal.csv}"
: "${TH_EVENTS:=$TH_DIR/thermal_events.log}"
: "${TH_RELOAD:=/tmp/qmanager_thermal_reload}"
: "${TH_UPTIME:=/proc/uptime}"
TH_EVERY=60
TH_SAMPLE_EVERY=300
TH_EVENTS_MAX=1000
TH_CSV_KEEP_DAYS=30
TH_ALERT_EVERY=3600
TH_SANE_EPOCH=1700000000
TH_DROP_HOLD=120

_th_loaded=0; _th_next=0; _th_dirs_ok=0
_th_en=0; _th_warn=70; _th_throttle=80
_th_baseline=0; _th_base_loaded=0
_th_state=normal; _th_state_up=0
_th_drop_since=0
_th_sample_next=0
_th_alert_up=-100000

_th_up() {
    local u r
    read -r u r < "$TH_UPTIME" 2>/dev/null
    u=${u%%.*}
    case "$u" in ''|*[!0-9]*) u=0 ;; esac
    printf '%s' "$u"
}

_th_clock_ok() { [ "$(date +%s 2>/dev/null)" -ge "$TH_SANE_EPOCH" ] 2>/dev/null; }

# Atomic replace through an unguessable temp name; 0644 so www-data CGIs can read.
_th_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

_th_append() { [ -L "$1" ] && rm -f "$1"; printf '%s\n' "$2" >> "$1" 2>/dev/null; }

_th_dirs() {
    [ "$_th_dirs_ok" = "1" ] && return 0
    mkdir -p "$TH_DIR" 2>/dev/null && chmod 755 "$TH_DIR" 2>/dev/null
    _th_dirs_ok=1
}

_th_load_config() {
    _th_en=0; _th_warn=70; _th_throttle=80
    if [ -f "$TH_CONFIG" ]; then
        local v
        v=$(jq -r '[(.enabled == true), (.warn_c // 70), (.throttle_c // 80)] | map(tostring) | join(" ")' "$TH_CONFIG" 2>/dev/null)
        set -- $v
        [ "$1" = "true" ] && _th_en=1
        case "$2" in ''|*[!0-9]*) ;; *) _th_warn="$2" ;; esac
        case "$3" in ''|*[!0-9]*) ;; *) _th_throttle="$3" ;; esac
    fi
    _th_loaded=1
}

_th_load_baseline() {
    local b=0
    if [ -f "$TH_BASELINE" ]; then
        b=$(jq -r '.max_carriers // 0' "$TH_BASELINE" 2>/dev/null)
        case "$b" in ''|*[!0-9]*) b=0 ;; esac
    fi
    _th_baseline="$b"
    _th_base_loaded=1
}

_th_save_baseline() {
    local now=0
    _th_clock_ok && now=$(date +%s)
    printf '{"max_carriers":%s,"updated":%s}\n' "$_th_baseline" "$now" | _th_write "$TH_BASELINE"
}

# One alert per throttling onset, through the shared alert engine (event name "thermal").
_th_alert() {
    local msg="$1" ch
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send thermal "$ch" && _ae_dispatch "$ch" thermal "$msg"
    done
    return 0
}

_th_event() { command -v append_event >/dev/null 2>&1 && append_event thermal "$1" "${2:-info}"; return 0; }

# NDJSON event on a throttling edge; also the user-facing event-log line and, on onset, an alert.
_th_emit_event() {
    local state="$1" prev="$2" temp="$3" carriers="$4" dur="$5" t=0 line n
    _th_clock_ok && t=$(date +%s)
    line=$(jq -c -n --argjson t "$t" --arg state "$state" --arg prev "$prev" \
        --argjson temp "${temp:-null}" --argjson carriers "${carriers:-null}" \
        --argjson bl "${_th_baseline:-0}" --argjson dur "${dur:-0}" \
        '{t:$t,state:$state,prev:$prev,temp:$temp,carriers:$carriers,baseline_carriers:$bl,duration_s:$dur}' 2>/dev/null)
    [ -n "$line" ] || return 0
    _th_append "$TH_EVENTS" "$line"
    if [ ! -L "$TH_EVENTS" ]; then
        n=$(wc -l < "$TH_EVENTS" 2>/dev/null)
        case "$n" in ''|*[!0-9]*) n=0 ;; esac
        [ "$n" -gt $((TH_EVENTS_MAX + 100)) ] && tail -n "$TH_EVENTS_MAX" "$TH_EVENTS" | _th_write "$TH_EVENTS"
    fi
    if [ "$state" = throttling ]; then
        _th_event "Thermal throttling started at ${temp:-?} C" warning
    else
        _th_event "Thermal throttling cleared (${temp:-?} C)" info
    fi
}

# Keep 30 days of 5-minute samples; rewrite only when the file grows past the window.
_th_trim_csv() {
    local now="$1" cutoff n
    [ -L "$TH_CSV" ] && return 0
    n=$(wc -l < "$TH_CSV" 2>/dev/null)
    case "$n" in ''|*[!0-9]*) return 0 ;; esac
    [ "$n" -gt $((TH_CSV_KEEP_DAYS * 288 + 200)) ] || return 0
    cutoff=$((now - TH_CSV_KEEP_DAYS * 86400))
    awk -F, -v c="$cutoff" '$1 ~ /^[0-9]+$/ && $1 + 0 >= c' "$TH_CSV" | _th_write "$TH_CSV"
}

# Called once per poll cycle. Time-gated to ~60 s via uptime; does nothing while disabled.
thermal_watch() {
    local up temp carriers ti state prev dur loss now qca

    if [ "$_th_loaded" != "1" ] || [ -f "$TH_RELOAD" ]; then
        rm -f "$TH_RELOAD" 2>/dev/null
        _th_load_config
        _th_next=0; _th_sample_next=0
        [ "$_th_en" = "1" ] || rm -f "$TH_STATUS" 2>/dev/null
    fi
    [ "$_th_en" = "1" ] || return 0
    command -v jq >/dev/null 2>&1 || return 0

    up=$(_th_up)
    [ "$up" -ge "$_th_next" ] 2>/dev/null || return 0
    _th_next=$((up + TH_EVERY))
    _th_dirs
    [ "$_th_base_loaded" = "1" ] || _th_load_baseline

    # Temperature (C) and active carrier count from the status cache the poller writes.
    temp=""; carriers=""
    if [ -s "$TH_SRC" ]; then
        { IFS= read -r temp; IFS= read -r carriers; } <<EOF
$(jq -r '(.device.temperature // ""), (.network.carrier_components | if type == "array" then (length | tostring) else "" end)' "$TH_SRC" 2>/dev/null)
EOF
    fi
    # Status cache has no carrier_components (older poller): read QCAINFO once this run, read-only.
    if [ -z "$carriers" ] && command -v qcmd >/dev/null 2>&1; then
        qca=$(qcmd 'AT+QCAINFO' 2>/dev/null)
        carriers=$(printf '%s\n' "$qca" | grep -c '+QCAINFO:')
    fi
    case "$temp" in ''|*[!0-9]*) ti="" ;; *) ti="$temp" ;; esac
    case "$carriers" in ''|*[!0-9]*) carriers="" ;; esac

    prev="$_th_state"
    state="$prev"
    if [ -n "$ti" ]; then
        if [ "$ti" -lt "$_th_warn" ]; then
            state=normal
            if [ -n "$carriers" ] && [ "$carriers" -gt "$_th_baseline" ]; then
                _th_baseline="$carriers"
                _th_save_baseline
            fi
            _th_drop_since=0
        elif [ "$ti" -ge "$_th_throttle" ]; then
            state=throttling
            _th_drop_since=0
        else
            state=warm
            # Carrier-drop throttle: carriers below the cool baseline, sustained >= 2 min while warm.
            if [ "$_th_baseline" -gt 0 ] && [ -n "$carriers" ] && [ "$carriers" -lt "$_th_baseline" ]; then
                [ "$_th_drop_since" = "0" ] && _th_drop_since="$up"
                [ $((up - _th_drop_since)) -ge "$TH_DROP_HOLD" ] && state=throttling
            else
                _th_drop_since=0
            fi
        fi
    fi

    loss=null
    if [ "$state" = throttling ] && [ "$_th_baseline" -gt 0 ] && [ -n "$carriers" ]; then
        loss=$(awk -v c="$carriers" -v b="$_th_baseline" 'BEGIN { v = (1 - c / b) * 100; if (v < 0) v = 0; printf "%.0f", v }')
    fi

    if [ "$state" != "$prev" ]; then
        dur=$((up - _th_state_up))
        [ "$_th_state_up" = "0" ] && dur=0
        if [ "$state" = throttling ] || [ "$prev" = throttling ]; then
            _th_emit_event "$state" "$prev" "$ti" "$carriers" "$dur"
            if [ "$state" = throttling ] && [ $((up - _th_alert_up)) -ge "$TH_ALERT_EVERY" ]; then
                _th_alert "The modem is thermally throttling at ${ti:-?} C (${carriers:-?} of ${_th_baseline} carriers active). QManager only reports this; it changes nothing on the modem."
                _th_alert_up="$up"
            fi
        fi
        _th_state="$state"
        _th_state_up="$up"
    fi

    # Sample the CSV every 5 min (needs a sane clock so the epoch column means something).
    if [ "$up" -ge "$_th_sample_next" ]; then
        _th_sample_next=$((up + TH_SAMPLE_EVERY))
        if _th_clock_ok; then
            now=$(date +%s)
            _th_append "$TH_CSV" "$now,${ti},${carriers},$_th_state"
            _th_trim_csv "$now"
        fi
    fi

    # Live status for the CGI's "current" block.
    now=0; _th_clock_ok && now=$(date +%s)
    jq -c -n --argjson updated "$now" --argjson temp "${ti:-null}" \
        --argjson carriers "${carriers:-null}" --argjson baseline "${_th_baseline:-0}" \
        --arg state "$_th_state" --argjson loss "$loss" \
        '{updated:$updated, enabled:true, temp:$temp, carriers:$carriers, baseline_carriers:$baseline, state:$state, throughput_loss_pct:$loss}' \
        | _th_write "$TH_STATUS"
    return 0
}
