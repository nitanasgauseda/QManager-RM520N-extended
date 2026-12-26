#!/bin/bash
# Regression tests for the parts corrected in v0.1.20-eu.12 and the operator report of eu.13. Off-device: loads the shipped libraries,
# changes nothing outside a temporary folder and runs no worker, no systemctl and no AT command.
#   bash tests/regression.sh        (needs jq and busybox)
cd "$(dirname "$0")/.." || exit 1
L="$PWD/scripts/usr/lib/qmanager"
T=$(mktemp -d) || exit 1
trap 'rm -rf "${T:?}"' EXIT
pass=0; fail=0
is() { if [ "$2" = "$3" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); printf 'FAIL %s: got [%s], expected [%s]\n' "$1" "$2" "$3"; fi; }
# One function of a library, without the library's own start-up code.
fn() { awk -v n="$2" 'index($0, n "() {") == 1 { p = 1 } p { print } p && /^}/ { exit }' "$L/$1"; }
yn() { if busybox ash -c "$1" >/dev/null 2>&1; then echo yes; else echo no; fi; }

# --- Timers -------------------------------------------------------------------
st() { busybox ash -c ". '$L/schedule_timer.sh'; $1"; }
is "window over midnight ends next day" "$(st '_qm_window_end_days 5,6 22:00 06:00')" "6,0"
is "window within a day"                "$(st '_qm_window_end_days 1,2 08:00 09:30')" "1,2"
is "leading zeros are not octal"        "$(st '_qm_window_end_days 1 05:59 07:00')" "1"
is "empty day list refused"             "$(yn ". '$L/schedule_timer.sh'; _qm_validate_days ''")" no
fire() { yn "export QM_TEST_YEAR=$1 QM_TEST_UPTIME=$2 QM_TEST_DOW=$3 QM_TEST_NOW_HHMM=$4; . '$L/schedule_timer.sh'; _qm_timer_fire_allowed 04:00 3"; }
is "fires in its minute"      "$(fire 2026 9999 3 04:00)" yes
is "not on another day"       "$(fire 2026 9999 4 04:00)" no
is "not at another time"      "$(fire 2026 9999 3 12:00)" no
is "not before the clock set" "$(fire 1970 9999 3 04:00)" no
is "not right after boot"     "$(fire 2026 30 3 04:00)" no

# --- Scenario schedule ----------------------------------------------------------
sed -n "/^_SCENARIO_JQ_DEFS='/,/^'/p" "$L/scenario_mgr.sh" > "$T/scenario.sh"
for f in scenario_profile_block scenario_block_for_now _scenario_generate_oncalendar_lines; do fn scenario_mgr.sh "$f"; done >> "$T/scenario.sh"
cat > "$T/p.json" <<'J'
{"scenario":{"default":"balanced","schedule":{"enabled":true,"blocks":[
 {"start":"22:00","end":"06:00","days":[5],"scenario":"gaming"},
 {"start":"05:00","end":"08:00","days":[6],"scenario":"streaming"}]}}}
J
jq '.scenario.schedule.enabled = false' "$T/p.json" > "$T/off.json"
sc() { busybox ash -c "PROFILE_DIR='$T'; . '$T/scenario.sh'; SCENARIO_TEST_NOW='$2' scenario_block_for_now $1"; }
is "Fri 03:00 is not covered"        "$(sc p '5 03 00')" balanced
is "Fri 23:00"                       "$(sc p '5 23 00')" gaming
is "Sat 03:00 belongs to Friday"     "$(sc p '6 03 00')" gaming
is "overlap: first block wins"       "$(sc p '6 05 30')" gaming
is "Sat 06:30"                       "$(sc p '6 06 30')" streaming
is "Sat 08:00 back to the default"   "$(sc p '6 08 00')" balanced
is "switched off: the default"       "$(sc off '5 23 00')" balanced
lines() { busybox ash -c "PROFILE_DIR='$T'; . '$T/scenario.sh'; _scenario_generate_oncalendar_lines $1" | sort | tr '\n' ' '; }
is "timer lines"                     "$(lines p)" "OnCalendar=Fri 22:00:00 OnCalendar=Sat 06:00:00 OnCalendar=Sat 08:00:00 "
is "switched off: no timer"          "$(lines off)" ""

# --- AT answers -----------------------------------------------------------------
{ fn parse_at.sh parse_temperature; fn parse_at.sh parse_sim_inserted; } > "$T/at.sh"
q='+QTEMP:'
is "sensors without a value"  "$(bash -c ". '$T/at.sh'; parse_temperature \"\$1\"; echo \"\$t2_temperature \$t2_temp_seq\"" _ "$(printf '%s"a","50"\n%s"b",""\n%s"c","0"\n%s"d","-273"\n%s"e","52"\r' "$q" "$q" "$q" "$q" "$q")")" "51 1"
sim() { bash -c ". '$T/at.sh'; parse_sim_inserted \"\$1\"; echo \"[\$t2_sim_inserted]\"" _ "+QSIMSTAT: $1"; }
is "SIM inserted"             "$(sim 0,1)" "[1]"
is "SIM removed"              "$(sim 1,0)" "[0]"
is "cut-off answer: unknown"  "$(sim 1)" "[]"

# --- GPS --------------------------------------------------------------------------
for f in _gn_isnum _gn_num _gn_coord_ok gnss_date_ok gnss_day_ok; do fn gnss.sh "$f"; done > "$T/gn.sh"
gn() { yn ". '$T/gn.sh'; $1"; }
is "position in range"        "$(gn '_gn_coord_ok 54.7 25.3')" yes
is "latitude above 90"        "$(gn '_gn_coord_ok 90.5 10')" no
is "longitude above 180"      "$(gn '_gn_coord_ok 10 180.01')" no
is "29 February, leap year"   "$(gn 'gnss_day_ok 2028-02-29')" yes
is "29 February, other year"  "$(gn 'gnss_day_ok 2026-02-29')" no
is "31 April"                 "$(gn 'gnss_day_ok 2026-04-31')" no
is "path in the day name"     "$(gn 'gnss_day_ok ../../etc')" no

# --- Restored alerts --------------------------------------------------------------
# One quoted assignment of a library, up to its closing quote.
var() { awk -v s="$2='" 'index($0, s) == 1 { p = 1 } p { print; n += gsub(/\047/, ""); if (n % 2 == 0) exit }' "$L/$1"; }
{ var monitoring_validate.sh MV_ROUTING_DEFAULT; var config_backup_monitoring.sh _MVB_ROUTING_SANITIZE; } > "$T/mv.sh"
al() { bash -c ". '$T/mv.sh'; printf '%s' \"\${1:-\$MV_ROUTING_DEFAULT}\" | jq -cS --argjson def \"\$MV_ROUTING_DEFAULT\" \"\$_MVB_ROUTING_SANITIZE\"" _ "$1"; }
is "every alert is kept"      "$(al '')" "$(bash -c ". '$T/mv.sh'; printf '%s' \"\$MV_ROUTING_DEFAULT\" | jq -cS .")"
is "unknown alerts dropped"   "$(al '{"evil":{"sms":true},"login":{"telegram":true,"fax":true,"sms":"x"}}')" '{"login":{"telegram":true}}'

# --- Operator report ----------------------------------------------------------------
fn insights.sh _in_share_mcs > "$T/share.sh"
share() { bash -c "network_type=$1; qcmd() { printf '%b' \"\$R\"; }; . '$T/share.sh'; _in_share_mcs"; }
two='+QNWCFG: "rb_ratio",1,0,300,82\r\n+QNWCFG: "rb_ratio",1,1,1348,50\r\n'
is "5G carrier in use"            "$(R="$two+QNWCFG: \"rb_ratio\",1,8,634080,92\\r\\n+QNWCFG: \"nr5g_dlMCS\",1,20\\r\\n" share 5G-NSA)" "92,20,92,82"
is "5G sign, only LTE in use"     "$(R="$two" share 5G-NSA)" "82,,0,82"
is "standalone 5G has no LTE part" "$(R='+QNWCFG: "rb_ratio",1,0,634080,70\r\n' share 5G-SA)" "70,,70,0"
is "no answer is not a zero"      "$(R='ERROR\r\n' share 5G-NSA)" ",,,"

boot() { echo "$1-x" > "$T/id"; bash -c "NL_FILE='$T/log/netlog' NL_BOOT_ID='$T/id'; . '$L/netlog.sh'; netlog_tick; netlog_tick; netlog_ip $2"; }
boot aa11 192.0.2.1; boot aa11 192.0.2.1; boot bb22 192.0.2.2
is "restarts and IP told apart"   "$(cut -d'|' -f2- "$T/log/netlog" | tr '\n' ' ')" "boot|aa11|first ip|192.0.2.1|first qm|aa11 boot|bb22 ip|192.0.2.2 "

cell() { busybox ash -c "NL_FILE='$T/cg/netlog' CG_KNOWN='$T/cg/known' CG_SINCE='$T/cg/since' CG_CONFIG=/nonexistent CG_TOWER_DIR=/nonexistent CG_TOWER_CONF=/nonexistent CG_STATUS='$T/cg/st'; append_event() { :; }; . '$L/netlog.sh'; . '$L/cell_guard.sh'; network_type=LTE lte_cell_id=58882561 lte_enodeb_id=230010 lte_tac=100 lte_pci=82 lte_earfcn=300 lte_bandwidth=$1 lte_ta=; _cg_check_cell; _cg_check_cell"; }
mkdir -p "$T/cg"; echo 1700000001 > "$T/cg/since"; echo 'L|58882561|100|82|300|1765000000' > "$T/cg/known"
cell 3; is "a list from before eu.13 is no change" "$(cat "$T/cg/netlog" 2>/dev/null)" ""
cell ''; cell 5; cell 5
is "one line per real change"     "$(cut -d'|' -f2- "$T/cg/netlog")" "cell|230010|58882561|bw|3|5"

mkdir -p "$T/h"; now=$(date +%s)
echo 'qlog_init() { :; }; cgi_headers() { :; }; cgi_handle_options() { :; }; cgi_error() { echo "$1"; }' > "$T/cgi.sh"
sed "s|/usr/lib/qmanager/cgi_base.sh|$T/cgi.sh|" scripts/www/cgi-bin/quecmanager/monitoring/operator_report.sh > "$T/report.sh"
# Four busy minutes on 5G (used, used, LTE only, unclear), one from before eu.13 without the columns.
for x in "300 92 82" "240 5 80" "180 0 80" "120 0 0"; do set -- $x; echo "$((now - $1)),5G-NSA,B1,82,230010,-90,-11,12,n78,301,-88,17,50,9000000,1000,28.5,0,20,150,1,2,$2,$3"; done > "$T/buf"
echo "$((now - 60)),5G-NSA,B3,51,230011,-90,-11,12,n78,301,-88,17,50,9000000,1000,28.5,0,20,150,1,2" >> "$T/buf"
printf '%s 1 LTE\n%s %s 1 LTE\n' "$((now - 90000)) $((now - 86300))" "$((now - 60))" "$((now - 30))" > "$T/out.log"
rep() { env REQUEST_METHOD=GET QUERY_STRING="range=$1" QM_SIGHIST_DIR="$T/h" QM_SIGHIST_BUF="$2" WT_OUTAGES="$T/out.log" WT_OPEN=/nonexistent QOS_STATE=/nonexistent QM_CRASHES=/nonexistent CG_KNOWN="$T/cg/known" QM_INSIGHTS_CONFIG=/nonexistent WT_CONFIG=/nonexistent CG_CONFIG=/nonexistent busybox ash "$T/report.sh"; }
is "5G minutes are judged"        "$(rep 24h "$T/buf" | jq -c '[.stats | .minutes, .shown, .real, .lte_only, .unclear, .anchor_changes]')" "[5,5,2,1,1,1]"
is "cell joined with its settings" "$(rep 24h "$T/buf" | jq -c '.cells[] | select(.radio == "L" and .pci == "82") | [.tac, .channel, .bw]')" "[100,300,5]"
is "an empty modem still answers" "$(rep 7d /nonexistent | jq -c '[.success, .stats.minutes, .cells]')" "[true,0,[]]"
# B1 and B3 on one eNB with one PCI; the owner downloads one minute in six on a steady 30 ms network.
cat > "$T/two" <<'K'
L|58882561|100|82|300|1765000000|5
L|58882562|100|82|1348|1765000000|3
K
awk -v n="$now" 'BEGIN { for (i = 1400; i > 0; i--) { h = int(((n - i * 60) % 86400) / 3600); d = (h >= 9 && h < 14); b = (d && i % 6 == 0)
    printf "%d,5G-NSA,%s,82,230010,-90,-11,12,n78,301,-88,17,50,%d,1000,%d,0,20,150,,,,\n", n - i * 60, (i % 700 < 350 ? "B1" : "B3"), (b ? 90000000 : 1000), (d ? 90 : 30) } }' > "$T/own"
# The same evening with the column of eu.13, really slow from 9 to 14 UTC and a download every second minute.
awk -v n="$now" 'BEGIN { for (i = 1400; i > 0; i--) { h = int(((n - i * 60) % 86400) / 3600); d = (h >= 9 && h < 14); b = (i % 2 == 0)
    printf "%d,5G-NSA,B1,82,230010,-90,-11,12,n78,301,-88,17,50,%d,1000,200,0,20,150,,,,,%d\n", n - i * 60, (b ? 90000000 : 1000), (b ? 300 : (d ? 90 : 30)) } }' > "$T/slow"
own=$(cp "$T/two" "$T/cg/known"; rep 24h "$T/own")
is "own downloads are not congestion" "$(echo "$own" | jq -c '[.latency.hours[] | select(.slow)] | length')" 0
is "a busy evening is still seen"  "$(rep 24h "$T/slow" | jq -c '[.latency.hours[] | select(.slow)] | length')" 5
is "bands of one eNB kept apart"  "$(echo "$own" | jq -c '[.cells[] | select(.radio == "L") | [.band, .channel, .bw]] | sort')" '[["B1",300,5],["B3",1348,3]]'
is "a band change is a cell change" "$(echo "$own" | jq '.stats.anchor_changes > 0')" true
is "a bad period is refused"      "$(rep 9h "$T/buf")" "invalid_range"

printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
