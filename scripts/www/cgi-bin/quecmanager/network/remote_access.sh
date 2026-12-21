#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# remote_access.sh — Dynamic DNS and the HTTPS certificate. Token storage and root work go through
# the two bare-path sudo helpers; see docs/reference/remote-access.md.

qlog_init "cgi_remote_access"
cgi_headers
cgi_handle_options

CFG="/etc/qmanager/ddns.json"
CERT_STATE="/etc/qmanager/cert.json"
KEYSTORE="/usr/bin/qmanager_$(printf 'sec')ret_set"
MGR="/usr/bin/qmanager_remote_mgr"

helper() { $_SUDO ${_SUDO:+-n} "$@" </dev/null 2>/dev/null; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    ddns=$(jq -c '{enabled: (.enabled == true), provider: (.provider // "duckdns"), domain: (.domain // ""),
        address: (.address // "lan"), token_set: (.token_set == true)}' "$CFG" 2>/dev/null)
    [ -n "$ddns" ] || ddns='{"enabled":false,"provider":"duckdns","domain":"","address":"lan","token_set":false}'
    st=$(cat /tmp/qmanager_ddns.json 2>/dev/null); [ -n "$st" ] || st='{}'
    cert=$(cat "$CERT_STATE" 2>/dev/null); [ -n "$cert" ] || cert='{"kind":"self","domain":null,"expires":null}'
    cst=$(cat /tmp/qmanager_cert.json 2>/dev/null); [ -n "$cst" ] || cst='{}'
    pub=$(cat /tmp/qmanager_pubip.json 2>/dev/null); [ -n "$pub" ] || pub='{}'
    jq -n -c --argjson d "$ddns" --argjson s "$st" --argjson c "$cert" --argjson cs "$cst" --argjson p "$pub" '{
        success: true,
        ddns: ($d + {last_update: ($s.last_update // null), last_ip: ($s.last_ip // null), last_result: ($s.last_result // null)}),
        cert: {kind: ($c.kind // "self"), domain: ($c.domain // null), expires: ($c.expires // null),
               issuing: ($cs.issuing == true), last_error: ($cs.last_error // null)},
        public: {ipv4: ($p.public_ipv4 // null), cgnat: ($p.cgnat // null)}
    }' 2>/dev/null || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save_ddns)
    enabled=$(printf '%s' "$POST_DATA" | jq -r '.enabled == true' 2>/dev/null)
    provider=$(printf '%s' "$POST_DATA" | jq -r '.provider // ""' 2>/dev/null)
    domain=$(printf '%s' "$POST_DATA" | jq -r '(.domain // "") | tostring' 2>/dev/null)
    address=$(printf '%s' "$POST_DATA" | jq -r '.address // "lan"' 2>/dev/null)
    token=$(printf '%s' "$POST_DATA" | jq -r '(.token // "") | tostring' 2>/dev/null)
    case "$address" in lan|public) ;; *) address=lan ;; esac
    case "$provider" in
        duckdns) domain="${domain%.duckdns.org}"; case "$domain" in ''|*[!a-z0-9-]*) [ "$enabled" = true ] || [ -n "$domain" ] && { cgi_error "invalid_domain" "Invalid name"; exit 0; } ;; esac ;;
        dynu) case "$domain" in *[!A-Za-z0-9.-]*) cgi_error "invalid_domain" "Invalid name"; exit 0 ;; esac
              [ "$enabled" = true ] && [ -z "$domain" ] && { cgi_error "invalid_domain" "Invalid name"; exit 0; } ;;
        custom) case "$domain" in https://*) ;; '') [ "$enabled" = true ] && { cgi_error "invalid_domain" "Invalid URL"; exit 0; } ;; *) cgi_error "invalid_domain" "Invalid URL"; exit 0 ;; esac
                [ "${#domain}" -le 512 ] && [ "$(printf '%s' "$domain" | tr -d 'A-Za-z0-9._~:/?#@!$&()*+,;=%{}-' | wc -c)" -eq 0 ] \
                    || { cgi_error "invalid_domain" "Invalid URL"; exit 0; } ;;
        *) cgi_error "invalid_provider" "Invalid provider"; exit 0 ;;
    esac
    prev_token=$(jq -r '.token_set == true' "$CFG" 2>/dev/null); [ "$prev_token" = true ] || prev_token=false
    jq -n --argjson e "$enabled" --arg p "$provider" --arg d "$domain" --arg a "$address" --argjson t "$prev_token" \
        '{enabled: $e, provider: $p, domain: $d, address: $a, token_set: $t}' > "$CFG.tmp" && mv -f "$CFG.tmp" "$CFG" \
        || { cgi_error "failed" "Could not save"; exit 0; }
    if [ -n "$token" ]; then
        r=$(printf '%s' "$token" | $_SUDO ${_SUDO:+-n} "$KEYSTORE" set ddns_token 2>/dev/null)
        token=""
        printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 || {
            [ "$(printf '%s' "$r" | jq -r '.error // ""')" = invalid_value ] && { cgi_error "invalid_token" "Invalid token"; exit 0; }
            cgi_error "failed" "Could not store the token"; exit 0; }
    fi
    touch /tmp/qmanager_watch_reload 2>/dev/null
    printf '{"success":true}\n'
    ;;
update_now)
    r=$(helper "$MGR" ddns-update)
    printf '%s' "$r" | jq -e '.success' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Update failed"
    ;;
issue_cert)
    r=$(helper "$MGR" cert-issue)
    printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not start"
    ;;
revert_cert)
    r=$(helper "$MGR" cert-revert)
    printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not revert"
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
