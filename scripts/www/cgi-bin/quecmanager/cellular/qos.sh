#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# qos.sh — QoS class, guaranteed rate and AMBR of the active data context, with the recorded changes of this SIM.
# GET ?core=eps|5gs (default: from the poller's status). Read only; see docs/reference/qos.md.

qlog_init "cgi_qos"
cgi_headers
cgi_handle_options
[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

. /usr/lib/qmanager/qos.sh

core=""
case "&${QUERY_STRING:-}&" in
    *"&core=5gs&"*) core=5gs ;;
    *"&core=eps&"*) core=eps ;;
    *)
        case "$(jq -r '.network.type // ""' "${QOS_STATUS:-/tmp/qmanager_status.json}" 2>/dev/null)" in
            5G-SA) core=5gs ;;
            LTE|5G-NSA) core=eps ;;
        esac ;;
esac
[ -n "$core" ] || { cgi_error "no_network" "No data connection to read"; exit 0; }

line=$(qos_read "$core") || { cgi_error "failed" "The reading could not be taken"; exit 0; }
IFS='|' read -r iccid cid apn cls gdl gul several adl aul src busy <<EOF
$line
EOF
# A busy modem would turn every field into "not reported", which is not what happened.
if [ "$busy" = "1" ]; then cgi_error "modem_busy" "The modem did not answer"; exit 0; fi

out=$(qos_state | jq -c --arg ic "$iccid" --arg core "$core" --arg c "$cls" --arg gdl "$gdl" --arg gul "$gul" \
    --arg several "$several" --arg dl "$adl" --arg ul "$aul" --arg src "$src" '
    def n: if . == "" then null else tonumber end;
    ((.sims[$ic] // {})[$core] // null) as $b
    | ($c | n) as $class | ($dl | n) as $d | ($ul | n) as $u
    | {success: true, core: $core, class: $class, several: ($several == "1"),
       gbr_dl_kbps: ($gdl | n), gbr_ul_kbps: ($gul | n), ambr_dl_kbps: $d, ambr_ul_kbps: $u,
       first_at: $b.first_at,
       pending: ($b != null and (($class != null and $b.class != null and $class != $b.class)
                 or ($src == $b.src and $d != null and ($d != $b.dl or $u != $b.ul)))),
       changes: [.history[] | select($ic != "" and .iccid == $ic) | {at, core, changed, from, to, apn_changed}][:5]}' 2>/dev/null)
[ -n "$out" ] || { cgi_error "failed" "The reading could not be processed"; exit 0; }
printf '%s\n' "$out"
