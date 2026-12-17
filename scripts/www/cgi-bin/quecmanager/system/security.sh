#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# security.sh — Security Check: what the cellular side can reach, plus a few device settings worth knowing.
#   GET                                 run the checks (on demand only; nothing runs in the background)
#   POST block_port {proto, port}       close a port to the cellular side (IPv4 + IPv6, rmnet+ only)
#   POST unblock_port {proto, port}
#   POST block_all                      close every port the GET lists as open (shares wan_block.conf, 32 at most)
#   POST set_privacy {stealth, lan_ipv6}   hide the modem from scans; turn IPv6 off for the LAN
# See docs/reference/security-check.md.

qlog_init "cgi_security"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/operator_audit_lib.sh
IPT="${QM_IPTABLES:-/usr/sbin/iptables}"
IP6T="${QM_IP6TABLES:-/usr/sbin/ip6tables}"
MAX_BLOCKED=32
STEALTH_FLAG="${QM_STEALTH_FLAG:-/etc/qmanager/wan_stealth}"
LAN6_FLAG="${QM_LAN6_OFF_FLAG:-/etc/qmanager/lan_ipv6_off}"

is_blocked_by_us() { oa_blocked_by_us "$@"; }

if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post
    action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
    if [ "$action" = "set_privacy" ]; then
        st=$(printf '%s' "$POST_DATA" | jq -r '.stealth | if type == "boolean" then tostring else "" end' 2>/dev/null)
        l6=$(printf '%s' "$POST_DATA" | jq -r '.lan_ipv6 | if type == "boolean" then tostring else "" end' 2>/dev/null)
        [ -n "$st" ] && [ -n "$l6" ] || { cgi_error "invalid_request" "stealth and lan_ipv6 must be true or false"; exit 0; }
        if [ "$st" = "true" ]; then : > "$STEALTH_FLAG"; else rm -f "$STEALTH_FLAG"; fi
        # lan_ipv6 is "IPv6 on for the LAN"; the flag records it being off.
        if [ "$l6" = "false" ]; then : > "$LAN6_FLAG"; else rm -f "$LAN6_FLAG"; fi
        { [ "$st" = "false" ] || [ -f "$STEALTH_FLAG" ]; } && { [ "$l6" = "true" ] || [ -f "$LAN6_FLAG" ]; } \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        svc_restart qmanager_firewall || { cgi_error "apply_failed" "Saved, but the firewall could not be reloaded"; exit 0; }
        qlog_info "privacy: stealth=$st lan_ipv6=$l6"
        cgi_success
        exit 0
    fi
    if [ "$action" = "block_all" ]; then
        work=$(mktemp -d /tmp/qmanager_sec.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
        trap 'rm -rf "$work"' EXIT
        oa_exposure_scan "$work"
        [ "$OA_FW_OK" = "true" ] || { cgi_error "fw_unreadable" "The firewall rules could not be read"; exit 0; }
        touch "$WAN_CONF" 2>/dev/null
        have=$(grep -c . "$WAN_CONF" 2>/dev/null)
        : > "$work/closed"; : > "$work/already"; : > "$work/skipped"
        oa_open_ports "$work" > "$work/open"
        while read -r proto port; do
            [ -n "$port" ] || continue
            if is_blocked_by_us "$proto" "$port"; then echo "$proto $port" >> "$work/already"
            elif [ "$have" -ge "$MAX_BLOCKED" ]; then echo "$proto $port" >> "$work/skipped"
            else echo "$proto $port" >> "$work/closed"; have=$((have + 1)); fi
        done < "$work/open"
        if [ -s "$work/closed" ]; then
            { cat "$WAN_CONF"; cat "$work/closed"; } > "$WAN_CONF.tmp" 2>/dev/null && mv "$WAN_CONF.tmp" "$WAN_CONF" \
                || { cgi_error "write_failed" "Could not save"; exit 0; }
        elif [ -s "$work/skipped" ]; then
            cgi_error "too_many" "At most $MAX_BLOCKED ports"; exit 0
        fi
        if [ -s "$work/closed" ] || [ -s "$work/already" ]; then
            svc_restart qmanager_firewall || { cgi_error "apply_failed" "Saved, but the firewall could not be reloaded"; exit 0; }
        fi
        qlog_info "wan block_all: closed $(grep -c . "$work/closed") skipped $(grep -c . "$work/skipped")"
        for f in closed already skipped; do
            jq -R -s -c 'split("\n") | map(select(length > 0) | split(" ") | {proto: .[0], port: (.[1] | tonumber)})' "$work/$f" > "$work/$f.json"
        done
        jq -n -c --slurpfile c "$work/closed.json" --slurpfile a "$work/already.json" --slurpfile s "$work/skipped.json" --argjson max "$MAX_BLOCKED" \
            '{success: true, closed: $c[0], already: $a[0], skipped: $s[0], limit: $max}'
        exit 0
    fi
    proto=$(printf '%s' "$POST_DATA" | jq -r '.proto // empty' 2>/dev/null)
    port=$(printf '%s' "$POST_DATA" | jq -r '.port // empty | tostring' 2>/dev/null)
    case "$proto" in tcp|udp) ;; *) cgi_error "invalid_port" "proto must be tcp or udp"; exit 0 ;; esac
    case "$port" in ''|*[!0-9]*|??????*) cgi_error "invalid_port" "port must be 1-65535"; exit 0 ;; esac
    [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || { cgi_error "invalid_port" "port must be 1-65535"; exit 0; }
    touch "$WAN_CONF" 2>/dev/null
    case "$action" in
        block_port)
            if ! is_blocked_by_us "$proto" "$port"; then
                [ "$(grep -c . "$WAN_CONF" 2>/dev/null)" -lt "$MAX_BLOCKED" ] || { cgi_error "too_many" "At most $MAX_BLOCKED ports"; exit 0; }
                printf '%s %s\n' "$proto" "$port" >> "$WAN_CONF" || { cgi_error "write_failed" "Could not save"; exit 0; }
            fi ;;
        unblock_port)
            grep -vx "$proto $port" "$WAN_CONF" > "$WAN_CONF.tmp" 2>/dev/null
            mv "$WAN_CONF.tmp" "$WAN_CONF" || { cgi_error "write_failed" "Could not save"; exit 0; } ;;
        *) cgi_error "unknown_action" "Unknown action"; exit 0 ;;
    esac
    svc_restart qmanager_firewall || { cgi_error "apply_failed" "Saved, but the firewall could not be reloaded"; exit 0; }
    qlog_info "wan port $action: $proto $port"
    cgi_success
    exit 0
fi

[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

work=$(mktemp -d /tmp/qmanager_sec.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
trap 'rm -rf "$work"' EXIT

oa_exposure_scan "$work"
wan4="$OA_WAN4"; wan6="$OA_WAN6"; v4_public="$OA_V4_PUBLIC"; v6_public="$OA_V6_PUBLIC"; fw_ok="$OA_FW_OK"

# --- Device settings
adb="unknown"
usb=$(qcmd 'AT+QCFG="usbcfg"' 2>/dev/null | tr -d '\r' | grep '+QCFG: "usbcfg"' | head -n1)
if [ -n "$usb" ]; then
    f9=$(printf '%s' "$usb" | awk -F, '{ gsub(/ /, "", $9); print $9 }')
    case "$f9" in 1) adb="on" ;; 0) adb="off" ;; esac
fi
adb_fix=""
[ "$adb" = "on" ] && adb_fix=$(printf '%s' "$usb" | sed 's/^+QCFG: //' | awk -F, 'BEGIN { OFS = "," } { $9 = "0"; print "AT+QCFG=" $0 }')

console=false; svc_is_running qmanager_console && console=true
https=false; $NETSTAT_CMD 2>/dev/null | grep -qE '^tcp6? .*:443 ' && https=true
cg=true; [ "$(jq -r '.enabled' /etc/qmanager/cell_guard.json 2>/dev/null)" = "false" ] && cg=false
dp=false; [ "$(jq -r '.encrypt.enabled == true' /etc/qmanager/dnsguard.json 2>/dev/null)" = "true" ] && dp=true
st=false; [ -f "$STEALTH_FLAG" ] && st=true
l6=true; [ -f "$LAN6_FLAG" ] && l6=false
st_act=false; grep -qx -- '-A INPUT -j QMANAGER_STEALTH' "$work/ipt4" && st_act=true
l6_off_act=false; grep -qx -- '-A FORWARD -j QMANAGER_LAN6' "$work/ipt6" && l6_off_act=true

jq -n --slurpfile ports "$work/ports.ndjson" --arg wan4 "$wan4" --arg wan6 "$wan6" \
    --argjson v4p "$v4_public" --argjson v6p "$v6_public" --argjson fw "$fw_ok" --arg adb "$adb" --arg adbfix "$adb_fix" \
    --argjson console "$console" --argjson https "$https" --argjson cg "$cg" --argjson dp "$dp" \
    --argjson st "$st" --argjson l6 "$l6" --argjson sta "$st_act" --argjson l6a "$l6_off_act" --argjson ts "$(date +%s)" '{
    success: true,
    checked_at: $ts,
    wan: {ipv4: $wan4, ipv6: $wan6, ipv4_public: $v4p, ipv6_public: $v6p, firewall_readable: $fw},
    ports: ($ports | sort_by(.port, .family)),
    device: {adb: $adb, adb_fix: $adbfix, web_console: $console, https: $https, cell_guard: $cg, encrypted_dns: $dp},
    privacy: {stealth: $st, lan_ipv6: $l6, stealth_active: $sta, lan_ipv6_off_active: $l6a}
}'
