#!/bin/sh
# cgnat.sh — carrier NAT test and the held port: config, paths and the poller tick (cgnat_tick).
# Shared by the root helper (qmanager_cgnat), network/cgnat.sh and the poller. See docs/reference/cgnat.md.

[ -n "${_CGNAT_LOADED:-}" ] && return 0
_CGNAT_LOADED=1

: "${NATH_CONFIG:=/etc/qmanager/cgnat.json}"
: "${NATH_FLAG:=/etc/qmanager/cgnat_on}"
: "${NATH_LAST:=/etc/qmanager/cgnat_last}"
: "${NATH_RUN:=/run/qmanager_cgnat}"
: "${NATH_BIN:=/usrdata/qmanager/bin/qmanager_cgnat_bin}"
: "${NATH_HELPER:=/usr/bin/qmanager_cgnat}"
: "${NATH_STATUS:=/tmp/qmanager_status.json}"
: "${NATH_UPTIME:=/proc/uptime}"
NATH_PORT_DEFAULT=42420

_nath_next=0
_nath_retry=0

# Normalised config as one JSON line; a missing or damaged file is "off".
nath_config() {
    local c=""
    [ -f "$NATH_CONFIG" ] && c=$(jq -c --argjson d "$NATH_PORT_DEFAULT" '
        def port($lo): type == "number" and . == floor and . >= $lo and . <= 65535;
        {enabled: (.enabled == true),
         proto: (if .proto == "udp" then "udp" else "tcp" end),
         port: (if .port | port(1024) then .port else $d end),
         target_ip: (if (.target_ip | type) == "string" then .target_ip else "" end),
         target_port: (if .target_port | port(1) then .target_port else null end)}' "$NATH_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c="{\"enabled\":false,\"proto\":\"tcp\",\"port\":$NATH_PORT_DEFAULT,\"target_ip\":\"\",\"target_port\":null}"
    printf '%s\n' "$c"
}

# In IP Passthrough incoming traffic goes to the router, so the modem only keeps the port open.
nath_passthrough() {
    case "$(jq -r '.device.ippt_mode // ""' "$NATH_STATUS" 2>/dev/null)" in eth|usb) return 0 ;; esac
    return 1
}

# nath_private_ip <addr> — a dotted quad in 10/8, 172.16/12 or 192.168/16.
nath_private_ip() {
    case "$1" in ''|*[!0-9.]*) return 1 ;; esac
    printf '%s\n' "$1" | awk -F. '
        NF != 4 { bad = 1; exit }
        { for (i = 1; i <= 4; i++) if ($i !~ /^[0-9]+$/ || length($i) > 3 || $i + 0 > 255 || ($i != "0" && substr($i, 1, 1) == "0")) { bad = 1; exit }
          bad = !($1 == 10 || ($1 == 172 && $2 >= 16 && $2 <= 31) || ($1 == 192 && $2 == 168)) }
        END { exit bad ? 1 : 0 }'
}

# nath_alive <test|hold>
nath_alive() {
    local p=""
    { read -r p < "$NATH_RUN/$1.pid"; } 2>/dev/null
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    case "$(tr '\000' ' ' 2>/dev/null < "/proc/$p/cmdline")" in *"qmanager_cgnat_bin $1 "*) return 0 ;; esac
    return 1
}

# Poller: starts the keeper again after a boot, an update or a crash, and reports a new public address.
# One file test and nothing else while the feature is off.
cgnat_tick() {
    local up _rest state pub last
    [ -e "$NATH_FLAG" ] || return 0
    { read -r up _rest < "$NATH_UPTIME"; } 2>/dev/null || return 0
    up=${up%%.*}
    [ "$up" -ge "$_nath_next" ] 2>/dev/null || return 0
    _nath_next=$((up + 15))
    [ "${conn_internet_available:-}" = "true" ] && [ "$up" -ge 120 ] || return 0
    if ! nath_alive hold; then
        [ "$up" -ge "$_nath_retry" ] || return 0
        _nath_retry=$((up + 60))
        state=$(jq -r '.state // ""' "$NATH_RUN/state/hold.json" 2>/dev/null)
        if [ "$state" = "impossible" ]; then
            # A NAT that rules it out will not change its mind soon; take the rule down meanwhile.
            _nath_retry=$((up + 3600))
            "$NATH_HELPER" halt </dev/null >/dev/null 2>&1 &
            return 0
        fi
        "$NATH_HELPER" apply </dev/null >/dev/null 2>&1 &
        return 0
    fi
    # The passthrough setting may be read late after a boot; the keeper must match it.
    if nath_passthrough; then state=pass; else state=own; fi
    if [ "$(cat "$NATH_RUN/mode" 2>/dev/null)" != "$state" ]; then
        "$NATH_HELPER" apply </dev/null >/dev/null 2>&1 &
        return 0
    fi
    pub=$(jq -r 'select(.state == "open" or .state == "closed" or .state == "unverified") | .public // ""' "$NATH_RUN/state/hold.json" 2>/dev/null)
    case "$pub" in ''|*[!0-9.:]*) return 0 ;; esac
    last=""
    { read -r last < "$NATH_LAST"; } 2>/dev/null
    [ "$pub" = "$last" ] && return 0
    printf '%s\n' "$pub" | qm_replace "$NATH_LAST" || return 0
    command -v append_event >/dev/null 2>&1 && append_event public_ip_changed "The held port has the public address $pub" "info"
    [ -n "$last" ] && command -v _wt_alert >/dev/null 2>&1 && _wt_alert ip_change "Your held port moved: use $pub instead of $last."
    return 0
}
