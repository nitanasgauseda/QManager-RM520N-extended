#!/bin/sh
# ddns.sh — dynamic DNS update (DuckDNS, Dynu, custom URL). Runs as root: it reads the stored token.
# See docs/reference/remote-access.md.

: "${DDNS_CONFIG:=/etc/qmanager/ddns.json}"
: "${DDNS_TOKEN_FILE:=/etc/qmanager-secrets/ddns_token}"
: "${DDNS_STATUS:=/tmp/qmanager_ddns.json}"
: "${DDNS_LAN_IF:=bridge0}"

# The modem's own private LAN address (the bridge also holds the carrier /32 in IP Passthrough).
ddns_lan_ip() {
    ip -4 -o addr show dev "$DDNS_LAN_IF" 2>/dev/null | awk '{ split($4, a, "/")
        if (a[1] ~ /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/) { print a[1]; exit } }'
}

# ddns_target_ip <public_ip> — the address the name should point to, from .address.
ddns_target_ip() {
    if [ "$(jq -r '.address // "lan"' "$DDNS_CONFIG" 2>/dev/null)" = "public" ]; then
        printf '%s' "$1"
    else
        ddns_lan_ip
    fi
}

_ddns_status() {
    printf '{"last_update":%s,"last_ip":"%s","last_result":"%s"}\n' "$(date +%s)" "$1" "$2" > "$DDNS_STATUS.tmp" 2>/dev/null \
        && mv -f "$DDNS_STATUS.tmp" "$DDNS_STATUS"
    chmod 644 "$DDNS_STATUS" 2>/dev/null
}

# ddns_update <ip> — one update; prints ok|error. The token goes to curl on stdin, never argv.
ddns_update() {
    local ip="$1" provider domain token url out res=error
    [ -f "$DDNS_CONFIG" ] && [ -s "$DDNS_TOKEN_FILE" ] || { echo error; return 1; }
    case "$ip" in ''|*[!0-9.]*) echo error; return 1 ;; esac
    provider=$(jq -r '.provider // ""' "$DDNS_CONFIG" 2>/dev/null)
    domain=$(jq -r '.domain // ""' "$DDNS_CONFIG" 2>/dev/null)
    token=$(cat "$DDNS_TOKEN_FILE" 2>/dev/null)
    case "$provider" in
        duckdns) url="https://www.duckdns.org/update?domains=${domain%.duckdns.org}&token=${token}&ip=${ip}" ;;
        dynu)    url="https://api.dynu.com/nic/update?hostname=${domain}&myip=${ip}&password=${token}" ;;
        custom)  url=$(printf '%s' "$domain" | sed "s|{ip}|$ip|g; s|{token}|$token|g") ;;
        *) echo error; return 1 ;;
    esac
    token=""
    out=$(printf 'url = "%s"\n' "$url" | curl -s -K - --max-time 20 -w '\n%{http_code}' 2>/dev/null)
    url=""
    case "$provider" in
        duckdns) printf '%s' "$out" | head -n1 | grep -q '^OK' && res=ok ;;
        dynu)    printf '%s' "$out" | head -n1 | grep -qE '^(good|nochg)' && res=ok ;;
        custom)  case "$(printf '%s' "$out" | tail -n1)" in 2??) res=ok ;; esac ;;
    esac
    _ddns_status "$ip" "$res"
    echo "$res"
    [ "$res" = ok ]
}
