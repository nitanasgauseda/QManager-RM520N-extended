#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# operator_audit.sh — what the SIM allows the operator to do, and whether the operator edits plain HTTP.
#   GET                     read the SIM service table (read-only AT+CRSM)
#   POST header_test        one plain-HTTP request to an echo service; reports header names only
#   POST dns_test           DNS interception (query to an address that runs no DNS) and error-page redirection
#   POST content_test       the same page over HTTP and HTTPS; a different HTTP body means it was changed on the way
#   POST ports_test         outbound TCP ports that are blocked (connects to a host that listens on every port)
#   POST tls_test           TLS certificate chain and issuer of six well-known sites (interception check)
#   POST schedule_save      weekly audit schedule {enabled, day 0-6, hour 0-23}
#   POST run_all            start the full audit now (root worker, detached)
#   GET also returns schedule, history (newest first, 12), running, progress
# See docs/reference/operator-audit.md.

qlog_init "cgi_operator_audit"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/secaudit.sh
. /usr/lib/qmanager/operator_audit_lib.sh
HELPER="${SAU_HELPER:-/usr/bin/qmanager_secaudit}"

# run_test <function> — the test's JSON plus success, or test_failed with its message.
run_test() {
    local out
    out=$("$1") || { cgi_error "test_failed" "$out"; exit 0; }
    printf '%s' "$out" | jq -c '{success: true} + .'
    exit 0
}

if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post
    action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
    case "$action" in
        header_test) run_test oa_header_test ;;
        dns_test) run_test oa_dns_test ;;
        content_test) run_test oa_content_test ;;
        ports_test) run_test oa_ports_test ;;
        tls_test) run_test oa_tls_test ;;
        schedule_save)
            cfg=$(printf '%s' "$POST_DATA" | jq -c '
                if (.enabled | type) == "boolean"
                   and (.day | type) == "number" and .day >= 0 and .day <= 6 and .day == (.day | floor)
                   and (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor)
                then {enabled, day, hour} else empty end' 2>/dev/null)
            [ -n "$cfg" ] || { cgi_error "invalid_config" "Invalid schedule"; exit 0; }
            printf '%s\n' "$cfg" > "$SAU_CONFIG.tmp" && mv -f "$SAU_CONFIG.tmp" "$SAU_CONFIG" \
                || { cgi_error "failed" "Could not save"; exit 0; }
            jq -n -c --argjson c "$cfg" '{success: true, schedule: $c}'
            exit 0 ;;
        run_all)
            r=$($_SUDO ${_SUDO:+-n} "$HELPER" run </dev/null 2>/dev/null)
            printf '%s' "$r" | jq -e '.success != null' >/dev/null 2>&1 && printf '%s\n' "$r" || cgi_error "failed" "Could not start the audit"
            exit 0 ;;
        *) cgi_error "unknown_action" "Unknown action"; exit 0 ;;
    esac
fi

[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

# EF_UST (6F38): bit n-1 of the table is service n (3GPP TS 31.102 §4.2.8).
ust=$(qcmd 'AT+CRSM=176,28472,0,0,0' 2>/dev/null | tr -d '\r' | sed -n 's/^+CRSM: *144,0,"\([0-9A-Fa-f]*\)".*/\1/p' | head -n1)

svc() {
    awk -v h="$ust" -v n="$1" 'BEGIN {
        b = int((n - 1) / 8); bit = (n - 1) % 8
        s = toupper(substr(h, b * 2 + 1, 2))
        if (length(s) < 2) { print "false"; exit }
        v = (index("0123456789ABCDEF", substr(s, 1, 1)) - 1) * 16 + index("0123456789ABCDEF", substr(s, 2, 1)) - 1
        for (i = 0; i < bit; i++) v = int(v / 2)
        print (v % 2 == 1) ? "true" : "false"
    }'
}

if [ -z "$ust" ]; then
    sim='{"readable":false}'
else
    sim=$(jq -n --argjson dl "$(svc 28)" --argjson cb "$(svc 29)" --argjson cc "$(svc 30)" --argjson mo "$(svc 31)" \
        --argjson sa "$(svc 122)" --argjson priv "$(svc 124)" --argjson suci "$(svc 125)" -c '{
        readable: true,
        sms_download: $dl,
        cb_download: $cb,
        call_control: $cc,
        sms_control: $mo,
        sa_ready: $sa,
        id_privacy: $priv,
        id_privacy_in_sim: $suci
    }')
fi

running=false; progress=null
if secaudit_running; then
    running=true
    p=$(jq -c '.' "$SAU_PROGRESS" 2>/dev/null); [ -n "$p" ] && progress="$p"
fi

jq -n --argjson sim "$sim" --argjson sch "$(secaudit_config)" --argjson hist "$(secaudit_history 12)" \
    --argjson run "$running" --argjson prog "$progress" \
    '{success: true, sim: $sim, schedule: $sch, history: $hist, running: $run, progress: $prog}'
