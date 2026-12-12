#!/bin/sh
# metrics.sh — Prometheus text exposition of the poller's status. Outside the session login, so it is
# off by default and needs the bearer token (Authorization header or ?token=). See docs/reference/home-assistant.md.

_SKIP_AUTH=1
. /usr/lib/qmanager/cgi_base.sh
qlog_init "cgi_public_metrics"

CFG="${QM_HOMEAUTO_CONFIG:-/etc/qmanager/homeauto.json}"
STATUS_FILE="${QM_STATUS_FILE:-/tmp/qmanager_status.json}"

fail() {  # <status line> <error> <detail> [extra header]
    echo "Status: $1"
    [ -z "$4" ] || echo "$4"
    cgi_headers
    cgi_error "$2" "$3"
    exit 0
}

[ "$REQUEST_METHOD" = "GET" ] || fail "405 Method Not Allowed" "method_not_allowed" "Use GET"

row=$(jq -r '[(.prometheus.enabled == true), (.prometheus.token_hash // "")] | map(tostring) | join(" ")' "$CFG" 2>/dev/null)
set -- $row
[ "$1" = "true" ] || fail "404 Not Found" "not_found" "Not found"
want="$2"

tok=""
case "$HTTP_AUTHORIZATION" in
    "Bearer "*) tok="${HTTP_AUTHORIZATION#Bearer }" ;;
    "bearer "*) tok="${HTTP_AUTHORIZATION#bearer }" ;;
esac
if [ -z "$tok" ]; then
    case "&$QUERY_STRING" in
        *"&token="*) tok="${QUERY_STRING#*token=}"; tok="${tok%%&*}" ;;
    esac
fi
case "$tok" in ''|*[!A-Za-z0-9._~-]*) tok="" ;; esac
got=""
[ -n "$tok" ] && got=$(printf '%s' "$tok" | sha256sum | cut -d' ' -f1)
tok=""
if [ -z "$want" ] || [ "$got" != "$want" ]; then
    fail "401 Unauthorized" "unauthorized" "A valid token is required" "WWW-Authenticate: Bearer"
fi

echo "Content-Type: text/plain; version=0.0.4; charset=utf-8"
echo "Cache-Control: no-store"
echo ""

[ -s "$STATUS_FILE" ] || { printf '# TYPE qmanager_up gauge\nqmanager_up 0\n'; exit 0; }

jq -r 'def n: if type == "number" then . else null end;
    def esc: split("\\") | join("\\\\") | split("\"") | join("\\\"") | split("\n") | join("\\n");
    def m($name; $help; $type; $lab; $v):
        "# HELP \($name) \($help)", "# TYPE \($name) \($type)", (if $v != null then "\($name)\($lab) \($v)" else empty end);
    def bl($pre): if . == null or . == "" then "" else "{band=\"\((. | tostring | ltrimstr($pre)) | esc)\"}" end;
    m("qmanager_up"; "Whether the poller can reach the modem"; "gauge"; ""; (if .modem_reachable == true then 1 else 0 end)),
    m("qmanager_lte_rsrp_dbm"; "LTE reference signal received power"; "gauge"; (.lte.band | bl("B")); (.lte.rsrp | n)),
    m("qmanager_lte_rsrq_db"; "LTE reference signal received quality"; "gauge"; (.lte.band | bl("B")); (.lte.rsrq | n)),
    m("qmanager_lte_sinr_db"; "LTE signal to interference plus noise ratio"; "gauge"; (.lte.band | bl("B")); (.lte.sinr | n)),
    m("qmanager_nr_rsrp_dbm"; "5G NR reference signal received power"; "gauge"; (.nr.band | bl("n")); (.nr.rsrp | n)),
    m("qmanager_nr_rsrq_db"; "5G NR reference signal received quality"; "gauge"; (.nr.band | bl("n")); (.nr.rsrq | n)),
    m("qmanager_nr_sinr_db"; "5G NR signal to interference plus noise ratio"; "gauge"; (.nr.band | bl("n")); (.nr.sinr | n)),
    m("qmanager_modem_temperature_celsius"; "Modem temperature"; "gauge"; ""; (.device.temperature | n)),
    m("qmanager_received_bytes_total"; "Bytes received (Data Used counter)"; "counter"; ""; (.data_used.accumulated_rx_bytes | n)),
    m("qmanager_transmitted_bytes_total"; "Bytes sent (Data Used counter)"; "counter"; ""; (.data_used.accumulated_tx_bytes | n)),
    m("qmanager_latency_ms"; "Ping latency"; "gauge"; ""; (.connectivity.latency_ms | n)),
    m("qmanager_packet_loss_percent"; "Ping packet loss"; "gauge"; ""; (.connectivity.packet_loss_pct | n)),
    m("qmanager_uptime_seconds"; "Modem uptime"; "gauge"; ""; (.device.uptime_seconds | n)),
    m("qmanager_cpu_usage_percent"; "CPU usage"; "gauge"; ""; (.device.cpu_usage | n)),
    m("qmanager_memory_used_percent"; "Memory used";  "gauge"; "";
        (if (.device.memory_total_mb | n) > 0 and (.device.memory_used_mb | n) != null
         then (((.device.memory_used_mb / .device.memory_total_mb * 1000) + 0.5 | floor) / 10) else null end)),
    m("qmanager_network_info"; "Network type, operator and aggregated bands"; "gauge";
        "{type=\"\((.network.type // "") | tostring | esc)\",operator=\"\((.network.carrier // "") | tostring | esc)\",bands=\"\(([(.network.carrier_components // [])[] | .band | select(. != null and . != "")] | join("+")) | esc)\"}"; 1)
    ' "$STATUS_FILE" 2>/dev/null || printf '# TYPE qmanager_up gauge\nqmanager_up 0\n'
