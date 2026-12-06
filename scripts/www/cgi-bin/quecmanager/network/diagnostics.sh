#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# diagnostics.sh — on-demand ping, route, DNS and MTU tests. One test at a time; nothing runs in the background.
# See docs/reference/diagnostics.md.

qlog_init "cgi_diagnostics"
cgi_headers
cgi_handle_options
[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed

LOCK="/tmp/qmanager_diag.lock"

valid_host() {
    [ -n "$1" ] && [ "${#1}" -le 253 ] || return 1
    case "$1" in -*|*[!A-Za-z0-9.:-]*) return 1 ;; esac
    return 0
}

num_or_null() { case "$1" in ''|*[!0-9.]*) printf 'null' ;; *) printf '%s' "$1" ;; esac; }

do_ping() {
    out=$(ping -c "$count" -W 2 -w $((count * 2 + 2)) "$host" 2>&1)
    sent=$(printf '%s\n' "$out" | sed -n 's/^\([0-9]*\) packets transmitted.*/\1/p' | head -n1)
    recv=$(printf '%s\n' "$out" | sed -n 's/.* \([0-9]*\) \(packets \)\{0,1\}received.*/\1/p' | head -n1)
    [ -n "$sent" ] || { cgi_error "failed" "ping gave no summary"; return; }
    rtt=$(printf '%s\n' "$out" | sed -n 's|.*= *\([0-9.]*\)/\([0-9.]*\)/\([0-9.]*\).*|\1 \2 \3|p' | head -n1)
    set -- $rtt
    loss=0; [ "$sent" -gt 0 ] && loss=$(( (sent - ${recv:-0}) * 100 / sent ))
    printf '{"success":true,"host":"%s","sent":%s,"received":%s,"loss_pct":%s,"min_ms":%s,"avg_ms":%s,"max_ms":%s}\n' \
        "$host" "$sent" "${recv:-0}" "$loss" "$(num_or_null "${1:-}")" "$(num_or_null "${2:-}")" "$(num_or_null "${3:-}")"
}

# Route via TTL-limited pings: a hop answers with "Time to live exceeded"; no traceroute binary needed.
do_trace() {
    hops="" reached=false ttl=1
    while [ "$ttl" -le "$max_hops" ]; do
        out=$(ping -c 1 -W 1 -t "$ttl" "$host" 2>&1)
        addr=$(printf '%s\n' "$out" | sed -n 's/^From \([0-9a-fA-F.:]*[0-9a-fA-F]\).*[Ee]xceeded.*/\1/p' | head -n1)
        ms=""
        if [ -z "$addr" ]; then
            addr=$(printf '%s\n' "$out" | sed -n 's/^[0-9]* bytes from \([0-9a-fA-F.:]*[0-9a-fA-F]\).*/\1/p' | head -n1)
            [ -n "$addr" ] && { reached=true; ms=$(printf '%s\n' "$out" | sed -n 's/.*time=\([0-9.]*\).*/\1/p' | head -n1); }
        fi
        a='null'; [ -n "$addr" ] && a="\"$addr\""
        hops="$hops${hops:+,}{\"ttl\":$ttl,\"addr\":$a,\"ms\":$(num_or_null "$ms")}"
        [ "$reached" = true ] && break
        ttl=$((ttl + 1))
    done
    printf '{"success":true,"host":"%s","reached":%s,"hops":[%s]}\n' "$host" "$reached" "$hops"
}

do_dns() {
    out=$(nslookup "$host" ${server:+"$server"} 2>&1)
    # Skip the "Server:/Address:" header block: addresses come after the "Name:" line.
    addrs=$(printf '%s\n' "$out" | awk '/^Name:/ { n = 1; next } n && /^Address/ { sub(/^Address[ 0-9]*:[ \t]*/, ""); sub(/ .*/, ""); print }' | grep -E '^[0-9a-fA-F.:]+$' | head -n 8)
    list=$(printf '%s\n' "$addrs" | awk 'NF { printf "%s\"%s\"", (n++ ? "," : ""), $1 }')
    s='null'; [ -n "$server" ] && s="\"$server\""
    printf '{"success":true,"name":"%s","server":%s,"addresses":[%s]}\n' "$host" "$s" "$list"
}

# Largest unfragmented packet by binary search on the ICMP payload (+28 bytes of headers).
do_mtu() {
    ping -c 1 -W 2 -M do -s 1000 "$host" >/dev/null 2>&1
    rc=$?
    if [ "$rc" -ne 0 ] && ping -c 1 -W 2 "$host" >/dev/null 2>&1; then
        ping -c 1 -W 1 -M do -s 100 127.0.0.1 >/dev/null 2>&1 || { cgi_error "unsupported" "ping lacks -M"; return; }
    fi
    lo=0 hi=1472 best=""
    while [ "$lo" -le "$hi" ]; do
        mid=$(( (lo + hi) / 2 ))
        if ping -c 1 -W 2 -M do -s "$mid" "$host" >/dev/null 2>&1; then best=$mid; lo=$((mid + 1)); else hi=$((mid - 1)); fi
    done
    m='null'; [ -n "$best" ] && m=$((best + 28))
    printf '{"success":true,"host":"%s","mtu":%s}\n' "$host" "$m"
}

cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
host=$(printf '%s' "$POST_DATA" | jq -r '(.host // .name // "") | tostring' 2>/dev/null)
server=$(printf '%s' "$POST_DATA" | jq -r '(.server // "") | tostring' 2>/dev/null)
count=$(printf '%s' "$POST_DATA" | jq -r '(.count // 4) | tostring' 2>/dev/null)
max_hops=$(printf '%s' "$POST_DATA" | jq -r '(.max_hops // 15) | tostring' 2>/dev/null)

valid_host "$host" || { cgi_error "invalid_host" "Invalid host"; exit 0; }
[ -z "$server" ] || valid_host "$server" || { cgi_error "invalid_host" "Invalid server"; exit 0; }
case "$count" in [1-9]|10) ;; *) count=4 ;; esac
case "$max_hops" in [1-9]|1[0-9]|20) ;; *) max_hops=15 ;; esac

exec 9>"$LOCK"
flock -n 9 || { cgi_error "busy" "Another test is running"; exit 0; }

case "$action" in
    ping)  do_ping ;;
    trace) do_trace ;;
    dns)   do_dns ;;
    mtu)   do_mtu ;;
    *)     cgi_error "unknown_action" "Unknown action" ;;
esac
