#!/bin/sh
# operator_audit_lib.sh — operator tests and the cellular exposure scan, shared by the two CGIs and qmanager_secaudit.
# Each oa_*_test prints one JSON object, or a plain message and return 1. See docs/reference/operator-audit.md.

[ -n "${_OA_LOADED:-}" ] && return 0
_OA_LOADED=1

if ! command -v qm_timeout >/dev/null 2>&1; then
    [ -f /usr/lib/qmanager/platform.sh ] && . /usr/lib/qmanager/platform.sh
fi

: "${SAU_DIR:=/usrdata/qmanager}"
: "${SAU_HISTORY:=$SAU_DIR/secaudit_history.ndjson}"

OA_UA="QManager-check"
OA_ECHO_URLS="${QM_ECHO_URLS:-http://httpbin.org/headers http://postman-echo.com/headers}"
OA_SANE_EPOCH=1700000000
# Headers the request itself or the echo services' own load balancers add.
OA_EXPECTED='^(host|user-agent|accept|accept-encoding|connection|content-length|x-amzn-trace-id|x-forwarded-proto|x-forwarded-port|x-forwarded-host|x-request-start)$'
OA_IDENTITY='msisdn|imsi|imei|^x-up-|x-acr|uidh|^x-wap-|subscriber|x-nokia|x-network-info|tm_user|^x-vf-|calling-line|x-subno|x-h3g'
OA_PROXY='^(via|forwarded|x-forwarded-for|x-proxy-id|x-bluecoat-via|proxy-connection|x-cache|x-squid)'
OA_TLS_HOSTS="${QM_TLS_HOSTS:-google.com cloudflare.com github.com wikipedia.org apple.com microsoft.com}"
OA_TLS_PORT="${QM_TLS_PORT:-443}"

: "${WAN_CONF:=${QM_WAN_BLOCK_CONF:-/etc/qmanager/wan_block.conf}}"
: "${FW_EVAL:=${QM_FW_EVAL:-/usr/lib/qmanager/fw_eval.awk}}"
: "${EU_FW:=${QM_EU_FW:-/usr/bin/qmanager_eu_fw}}"
: "${NETSTAT_CMD:=${QM_NETSTAT:-netstat -ltun}}"
: "${IP_ADDR_CMD:=${QM_IP_ADDR:-ip addr show}}"

oa_fetch() {
    if command -v curl >/dev/null 2>&1; then
        curl -s --max-time 12 -A "$OA_UA" -H 'Accept: */*' "$1" 2>/dev/null
    else
        wget -q -T 12 -U "$OA_UA" --header 'Accept: */*' -O - "$1" 2>/dev/null
    fi
}

# --- Header test ---------------------------------------------------------------------

oa_header_test() {
    local body u names got_ua extra result
    body=""
    for u in $OA_ECHO_URLS; do
        body=$(oa_fetch "$u")
        printf '%s' "$body" | jq -e '.headers | type == "object"' >/dev/null 2>&1 && break
        body=""
    done
    [ -n "$body" ] || { echo "The test server could not be reached"; return 1; }
    # Classified with grep, not jq regex: the modem's jq may be built without it.
    names=$(printf '%s' "$body" | jq -r '.headers | keys[]' 2>/dev/null | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9_\n-' | cut -c1-60)
    [ -n "$names" ] || { echo "The test server sent an unreadable answer"; return 1; }
    got_ua=$(printf '%s' "$body" | jq -r '.headers | to_entries[] | select(.key | ascii_downcase == "user-agent") | .value' 2>/dev/null | head -n1)
    extra=$(printf '%s\n' "$names" | grep -Ev "$OA_EXPECTED" | head -n 20)
    result="clean"
    if printf '%s\n' "$extra" | grep -Eq "$OA_IDENTITY"; then result="identity"
    elif printf '%s\n' "$extra" | grep -Eq "$OA_PROXY"; then result="proxy"
    elif [ "$got_ua" != "$OA_UA" ]; then result="modified"
    elif [ -n "$extra" ]; then result="unexpected"
    fi
    printf '%s\n' "$extra" | jq -R . | jq -sc --arg r "$result" '{result: $r, headers: map(select(length > 0))}'
}

# --- DNS test ------------------------------------------------------------------------

oa_dns_test() {
    local intercepted label nx_redirect
    command -v nslookup >/dev/null 2>&1 || { echo "nslookup is not available"; return 1; }
    # 203.0.113.1 is a documentation address: any answer from it was produced by something on the path.
    intercepted=false
    nslookup example.com 203.0.113.1 2>/dev/null | awk '/^Name:/ { n = 1 } n && /^Address/ { f = 1 } END { exit !f }' && intercepted=true
    label="qm-nx-$(date +%s)-$$"
    nx_redirect=false
    nslookup "$label.com" 2>/dev/null | awk '/^Name:/ { n = 1 } n && /^Address/ { f = 1 } END { exit !f }' && nx_redirect=true
    printf '{"intercepted":%s,"nx_redirect":%s}\n' "$intercepted" "$nx_redirect"
}

# --- Content test --------------------------------------------------------------------

# _oa_page <url> — the page's SHA-256; fails on an HTTP error (-f), a cut transfer or an empty page.
_oa_page() {
    local b
    b=$(curl -sf --max-time 12 -A "$OA_UA" "$1" 2>/dev/null) && [ -n "$b" ] || return 1
    printf '%s' "$b" | sha256sum | cut -d' ' -f1
}

# A server error is no verdict, and a difference counts only when a second pair of requests shows it too.
oa_content_test() {
    local url h1 h2 n=0 changed=true
    url="${QM_CONTENT_URL:-httpbin.org/html}"
    while [ "$n" -lt 2 ]; do
        h1=$(_oa_page "http://$url") && h2=$(_oa_page "https://$url") \
            || { echo "The test page could not be fetched"; return 1; }
        [ "$h1" = "$h2" ] && { changed=false; break; }
        n=$((n + 1))
    done
    printf '{"changed":%s}\n' "$changed"
}

# --- Ports test ----------------------------------------------------------------------

oa_ports_test() {
    local host dir pt rc ref blocked
    host="${QM_PORTS_HOST:-portquiz.net}"
    dir=$(mktemp -d 2>/dev/null) || { echo "No temp space"; return 1; }
    for pt in 21 22 25 53 80 110 143 443 465 587 993 995 1194 1723 3389 5060 8080 8443; do
        ( curl -s -o /dev/null --connect-timeout 5 --max-time 6 "http://$host:$pt/" 2>/dev/null; rc=$?
          case "$rc" in 7|28) echo blocked ;; *) echo open ;; esac > "$dir/$pt" ) &
    done
    wait
    ref=$(cat "$dir/80" 2>/dev/null)
    [ "$ref" = open ] || { rm -rf "$dir"; echo "The test host could not be reached"; return 1; }
    blocked=$(for f in "$dir"/*; do [ "$(cat "$f")" = blocked ] && basename "$f"; done | sort -n | tr '\n' ' ')
    rm -rf "$dir"
    printf '%s\n' "$blocked" | jq -R -c '{tested: [21,22,25,53,80,110,143,443,465,587,993,995,1194,1723,3389,5060,8080,8443], blocked: (split(" ") | map(select(length > 0) | tonumber))}'
}

# --- TLS test ------------------------------------------------------------------------

# The first existing bundle; curl on the modem reads /etc/ssl/certs/ca-certificates.crt. Empty = openssl's own default.
oa_ca_bundle() {
    local f
    if [ -n "${QM_CA_BUNDLE:-}" ]; then printf '%s' "$QM_CA_BUNDLE"; return 0; fi
    for f in /etc/ssl/certs/ca-certificates.crt /opt/etc/ssl/certs/ca-certificates.crt /etc/ssl/cert.pem /opt/etc/ssl/cert.pem; do
        [ -s "$f" ] && { printf '%s' "$f"; return 0; }
    done
    return 1
}

# Issuer organisation per host from the last runs that were trusted ({"host":"org"}); {} without history.
oa_tls_prev() {
    local p
    [ -s "$SAU_HISTORY" ] && p=$(jq -c -s 'reduce (.[] | .results.tls.hosts | select(type == "object") | to_entries[]) as $e ({};
        if ($e.value.v == "ok" or $e.value.v == "changed") and ($e.value.o | type == "string") and $e.value.o != ""
        then .[$e.key] = $e.value.o else . end)' "$SAU_HISTORY" 2>/dev/null)
    [ -n "$p" ] || p='{}'
    printf '%s' "$p"
}

# _oa_tls_one <host> <dir> <bundle> <hostopt:0|1> <prev-org> — writes <dir>/<host>.json
_oa_tls_one() {
    local h="$1" d="$2" bundle="$3" hn="$4" prev="$5" rc verdict f reason iss o cn spki
    set -- -connect "$h:$OA_TLS_PORT" -servername "$h"
    [ -n "$bundle" ] && set -- "$@" -CAfile "$bundle"
    [ "$hn" = 1 ] && set -- "$@" -verify_hostname "$h"
    qm_timeout 10 openssl s_client "$@" -verify_return_error </dev/null > "$d/$h.a" 2>/dev/null
    rc=$?
    verdict=ok; reason=""
    if [ "$rc" -ne 0 ] || ! grep -q '^ *Verify return code: 0 (ok)' "$d/$h.a"; then
        # Chain rejected: a second pass without enforcement gets the certificate and the reason. A timeout gets none.
        if [ "$rc" -ne 124 ]; then qm_timeout 10 openssl s_client "$@" </dev/null > "$d/$h.b" 2>/dev/null; else : > "$d/$h.b"; fi
        grep -q 'BEGIN CERTIFICATE' "$d/$h.b" 2>/dev/null || { jq -n -c --arg h "$h" '{host: $h, verdict: "unreachable"}' > "$d/$h.json"; return 0; }
        verdict=untrusted
        reason=$(sed -n 's/^ *Verify return code: [0-9]* (\(.*\))$/\1/p' "$d/$h.b" | head -n1 | tr -cd "A-Za-z0-9 ._,'()-" | cut -c1-80)
        f="$d/$h.b"
    else
        f="$d/$h.a"
    fi
    iss=$(openssl x509 -noout -issuer -nameopt RFC2253 < "$f" 2>/dev/null | awk '{
        sub(/^issuer= */, ""); gsub(/\\,/, "@@C@@")
        n = split($0, p, ",")
        for (i = 1; i <= n; i++) {
            gsub(/@@C@@/, ",", p[i])
            if (p[i] ~ /^ *O=/ && o == "") { o = p[i]; sub(/^ *O=/, "", o) }
            else if (p[i] ~ /^ *CN=/ && c == "") { c = p[i]; sub(/^ *CN=/, "", c) }
        }
        print o "\t" c }')
    o=$(printf '%s' "$iss" | cut -f1 | tr -cd "A-Za-z0-9 ._,&()'+-" | cut -c1-60)
    cn=$(printf '%s' "$iss" | cut -f2 | tr -cd "A-Za-z0-9 ._,&()'+-" | cut -c1-60)
    spki=$(openssl x509 -noout -pubkey < "$f" 2>/dev/null | openssl pkey -pubin -outform der 2>/dev/null | sha256sum | cut -d' ' -f1)
    [ "$spki" = "$(printf '' | sha256sum | cut -d' ' -f1)" ] && spki=""
    if [ "$verdict" = ok ]; then
        [ -n "$o" ] || o="$cn"
        [ -n "$prev" ] && [ "$prev" != "$o" ] && verdict=changed
    fi
    jq -n -c --arg h "$h" --arg v "$verdict" --arg o "$o" --arg cn "$cn" --arg s "$spki" --arg r "$reason" \
        '{host: $h, verdict: $v, issuer_o: $o, issuer_cn: $cn, spki: $s} + (if $r == "" then {} else {reason: $r} end)' > "$d/$h.json"
}

# {"status":"ok","result":"ok|changed|untrusted","hosts":[{host,verdict,issuer_o,issuer_cn,spki,reason?}]} or status no_openssl.
oa_tls_test() {
    local dir bundle hn prevmap h prev files
    if ! command -v openssl >/dev/null 2>&1; then
        echo '{"status":"no_openssl","result":"no_openssl","hosts":[]}'
        return 0
    fi
    [ "$(date +%s)" -ge "$OA_SANE_EPOCH" ] || { echo "The clock is not set yet"; return 1; }
    dir=$(mktemp -d 2>/dev/null) || { echo "No temp space"; return 1; }
    bundle=$(oa_ca_bundle)
    hn=0; openssl s_client -help 2>&1 | grep -q verify_hostname && hn=1
    prevmap=$(oa_tls_prev)
    for h in $OA_TLS_HOSTS; do
        prev=$(printf '%s' "$prevmap" | jq -r --arg h "$h" '.[$h] | if type == "string" then . else "" end' 2>/dev/null)
        _oa_tls_one "$h" "$dir" "$bundle" "$hn" "$prev" &
    done
    wait
    files=""
    for h in $OA_TLS_HOSTS; do [ -s "$dir/$h.json" ] && files="$files $dir/$h.json"; done
    [ -n "$files" ] || { rm -rf "$dir"; echo "The test hosts could not be reached"; return 1; }
    # shellcheck disable=SC2086
    jq -s -c '{status: "ok", result: "", hosts: .} | .result = (
        if any(.hosts[]; .verdict == "untrusted") then "untrusted"
        elif any(.hosts[]; .verdict == "changed") then "changed"
        elif any(.hosts[]; .verdict == "ok") then "ok"
        else "unreachable" end)' $files > "$dir/all" 2>/dev/null
    h=$(jq -r '.result' "$dir/all" 2>/dev/null)
    if [ "$h" = unreachable ] || [ -z "$h" ]; then rm -rf "$dir"; echo "The test hosts could not be reached"; return 1; fi
    cat "$dir/all"
    rm -rf "$dir"
}

# --- Exposure scan (what the cellular side can reach) --------------------------------

oa_service_name() {
    case "$1/$2" in
        tcp/22) echo ssh ;; tcp/23) echo telnet ;; tcp/80) echo web ;; tcp/443) echo web_https ;;
        */53) echo dns ;; tcp/7681) echo console ;; tcp/8686) echo rayhunter ;; tcp/8838) echo bridge_monitor ;;
        tcp/5555) echo adb ;; tcp/21) echo ftp ;; */5335) echo dns_privacy ;; udp/1900) echo upnp ;;
        *) echo other ;;
    esac
}

oa_blocked_by_us() { grep -qx "$1 $2" "$WAN_CONF" 2>/dev/null; }

# oa_exposure_scan <workdir> — fills <workdir>/{wan,ipt4,ipt6,listen,check,ports.ndjson} and sets
# OA_WAN4 OA_WAN6 OA_WAN4_IF OA_WAN6_IF OA_V4_PUBLIC OA_V6_PUBLIC OA_FW_OK (true|false).
oa_exposure_scan() {
    local work="$1" proto port fam v public open unc ours
    # --- Cellular interface and its addresses
    $IP_ADDR_CMD 2>/dev/null | awk '
        /^[0-9]+: / { name = $2; sub(/:$/, "", name); sub(/@.*/, "", name); next }
        name ~ /^rmnet/ && $1 == "inet" { split($2, a, "/"); print "4 " name " " a[1] }
        name ~ /^rmnet/ && $1 == "inet6" && $0 ~ /scope global/ { split($2, a, "/"); print "6 " name " " a[1] }' > "$work/wan"
    OA_WAN4_IF=$(awk '$1 == 4 { print $2; exit }' "$work/wan"); OA_WAN4=$(awk '$1 == 4 { print $3; exit }' "$work/wan")
    OA_WAN6_IF=$(awk '$1 == 6 { print $2; exit }' "$work/wan"); OA_WAN6=$(awk '$1 == 6 { print $3; exit }' "$work/wan")
    # Carrier-grade NAT or private IPv4: unsolicited traffic from the internet cannot arrive over IPv4.
    OA_V4_PUBLIC=false
    case "$OA_WAN4" in
        '') ;;
        10.*|192.168.*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;;
        *) OA_V4_PUBLIC=true ;;
    esac
    OA_V6_PUBLIC=false; [ -n "$OA_WAN6" ] && OA_V6_PUBLIC=true

    # --- Firewall rules (read through the root helper; raw iptables is not granted to www-data)
    $_SUDO ${_SUDO:+-n} "$EU_FW" dump4 > "$work/ipt4" 2>/dev/null </dev/null || : > "$work/ipt4"
    $_SUDO ${_SUDO:+-n} "$EU_FW" dump6 > "$work/ipt6" 2>/dev/null </dev/null || : > "$work/ipt6"
    OA_FW_OK=true; [ -s "$work/ipt4" ] || OA_FW_OK=false

    # --- Listening sockets bound to every address or to the cellular address
    # Honeypot listeners are decoys reached only through its own redirect; skip them.
    local hp_ports
    hp_ports=$(jq -r '[.active[]?.local] | map(tostring) | join(" ")' "${OA_HP_STATE:-/tmp/qmanager_honeypot.json}" 2>/dev/null)
    $NETSTAT_CMD 2>/dev/null | awk -v w4="$OA_WAN4" -v w6="$OA_WAN6" -v hp=" $hp_ports " '
        $1 ~ /^(tcp|udp)6?$/ {
            local = $4; n = split(local, parts, ":"); port = parts[n]
            addr = substr(local, 1, length(local) - length(port) - 1)
            proto = $1; fam = 4
            if (proto ~ /6$/) { proto = substr(proto, 1, 3); fam = 6 }
            if (addr == "::" || addr == "" || addr == "*") { fam = 6; any = 1 }
            else if (addr == "0.0.0.0") { fam = 4; any = 1 }
            else if (addr == w4) { fam = 4; any = 0 }
            else if (addr == w6) { fam = 6; any = 0 }
            else next
            if (proto == "udp" && (port == 67 || port == 68 || port == 546 || port == 547)) next
            if (proto == "tcp" && index(hp, " " port " ") > 0) next
            k = proto " " port " " fam
            if (!(k in seen)) { seen[k] = 1; print k }
        }' | sort -u > "$work/listen"

    # On Linux a [::] socket also takes IPv4 unless it is v6-only; check both families for it.
    awk '$3 == 6 { print $1, $2, 4 } { print }' "$work/listen" | sort -u > "$work/check"

    : > "$work/ports.ndjson"
    while read -r proto port fam; do
        [ -n "$port" ] || continue
        if [ "$fam" = "4" ]; then
            [ -n "$OA_WAN4" ] || continue
            v=$(awk -v iface="$OA_WAN4_IF" -v proto="$proto" -v port="$port" -v wanip="$OA_WAN4" -f "$FW_EVAL" "$work/ipt4" 2>/dev/null)
            public=$OA_V4_PUBLIC
        else
            [ -n "$OA_WAN6" ] || continue
            if [ -s "$work/ipt6" ]; then
                v=$(awk -v iface="$OA_WAN6_IF" -v proto="$proto" -v port="$port" -v wanip="$OA_WAN6" -f "$FW_EVAL" "$work/ipt6" 2>/dev/null)
            else
                v="ACCEPT uncertain"
            fi
            public=$OA_V6_PUBLIC
        fi
        case "$v" in ACCEPT*) open=true ;; *) open=false ;; esac
        case "$v" in *uncertain*) unc=true ;; *) unc=false ;; esac
        ours=false; oa_blocked_by_us "$proto" "$port" && ours=true
        jq -n -c --arg p "$proto" --argjson port "$port" --argjson fam "$fam" --arg svc "$(oa_service_name "$proto" "$port")" \
            --argjson open "$open" --argjson unc "$unc" --argjson pub "$public" --argjson ours "$ours" \
            '{proto: $p, port: $port, family: $fam, service: $svc, open: $open, uncertain: $unc, public: $pub, blocked_by_qmanager: $ours}' \
            >> "$work/ports.ndjson"
    done < "$work/check"
}

# oa_open_ports <workdir> — "proto port" per line for every open port (both families merged), publicly reachable first.
oa_open_ports() {
    jq -s -r 'map(select(.open == true)) | group_by([.proto, .port])
        | map({proto: .[0].proto, port: .[0].port, public: any(.[]; .public == true)})
        | sort_by((if .public then 0 else 1 end), .proto, .port) | .[] | .proto + " " + (.port | tostring)' "$1/ports.ndjson" 2>/dev/null
}

# oa_exposure_summary <workdir> — compact verdict for the weekly history.
oa_exposure_summary() {
    jq -s -c --argjson fw "$OA_FW_OK" --argjson wan "$([ -n "$OA_WAN4$OA_WAN6" ] && echo true || echo false)" '
        (map(select(.open == true))) as $o
        | {v: (if ($fw | not) or ($wan | not) then "unknown"
               elif any($o[]; .public == true) then "exposed"
               elif ($o | length) > 0 then "open" else "ok" end),
           open: ($o | map(.proto + "/" + (.port | tostring)) | unique),
           public: ($o | map(select(.public == true) | .proto + "/" + (.port | tostring)) | unique)}' "$1/ports.ndjson"
}
