#!/bin/bash
# Regression tests for the parts corrected in v0.1.20-eu.12 and the operator report of eu.13. Off-device: loads the shipped libraries,
# changes nothing outside a temporary folder and runs no worker, no systemctl and no AT command.
#   bash tests/regression.sh        (needs jq and busybox; bun for the Tower Map page)
cd "$(dirname "$0")/.." || exit 1
L="$PWD/scripts/usr/lib/qmanager"
T=$(mktemp -d) || exit 1
trap 'rm -rf "${T:?}"' EXIT
# The modem's jq is built without regular expressions: a filter that uses one gets no answer here either.
jq_real=$(command -v jq) || exit 1
mkdir "$T/bin"; cat > "$T/bin/jq" <<J
#!/bin/bash
re='(^|[^A-Za-z0-9_\$.])(test|match|capture|scan|splits|sub|gsub|ascii)\('
for a in "\$@"; do [[ "\$a" =~ \$re ]] && { echo "jq was compiled without ONIGURUMA" >&2; exit 5; }; done
exec "$jq_real" "\$@"
J
chmod +x "$T/bin/jq"; PATH="$T/bin:$PATH"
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
mkdir -p "$T/h"; printf '%s|cell|230010|58882561|bw|3|5\nbad|line|x\n%s|ip|192.0.2.2\n' "$((now - 500))" "$((now - 400))" > "$T/h/netlog"
is "the change log is listed"     "$(rep 24h "$T/buf" | jq -c '[.counts.cell, .counts.ip, (.events | map(.kind))]')" '[1,1,["ip","cell"]]'
is "a bad period is refused"      "$(rep 9h "$T/buf")" "invalid_range"

# --- Tower Map -------------------------------------------------------------------------
cat > "$T/cgi2.sh" <<'B'
qlog_init() { :; }; qlog_warn() { :; }; cgi_headers() { :; }; cgi_handle_options() { :; }
cgi_error() { echo "$1"; }; cgi_success() { echo ok; }; cgi_read_post() { POST_DATA=$(cat); }
B
sed "s|/usr/lib/qmanager/cgi_base.sh|$T/cgi2.sh|; s|/usr/lib/qmanager/downloader.sh|$L/downloader.sh|" scripts/www/cgi-bin/quecmanager/cellular/tower_map.sh > "$T/tower.sh"
tw() { printf '%s' "$1" | env REQUEST_METHOD=POST QM_TOWER_CONF="$T/tw.json" QM_TOWER_DB_DIR="$T/twdb" busybox ash "$T/tower.sh"; }
ov() { jq -cS '.overrides' "$T/tw.json"; }
before='{"home":{"lat":54.1,"lon":25.1},"overrides":{"246-1-500":{"lat":55,"lon":24},"246-1-600":{"lat":55.5,"lon":24.5}}}'
echo "$before" > "$T/tw.json"
mkdir -p "$T/twdb"
echo '{"mcc":246,"towers":[{"r":"N","m":1,"e":700,"la":54.7,"lo":25.2}]}' > "$T/twdb/246.json"
guard() { bash -c "CG_TOWER_CONF='$T/tw.json' CG_TOWER_DIR='$T/twdb'; $(fn cell_guard.sh _cg_tower_pos; fn cell_guard.sh _cg_in_db)
_cg_tower_pos 246 1 $1 $2; _cg_in_db 246 1 $1 $2 && echo ' known'"; }
is "an old correction still counts" "$(guard L 500)" "55 24 known"
is "5G first: the old one stays for 4G" "$(tw '{"action":"set_override","key":"246-1-N-600","lat":"56","lon":"23"}'; ov)" 'ok
{"246-1-500":{"lat":55,"lon":24},"246-1-L-600":{"lat":55.5,"lon":24.5},"246-1-N-600":{"lat":56,"lon":23}}'
for k in 246-L-1-600 246-001-L-600 246-1-L-0600 246-1-L-0 246-1-X-6 246-1; do
    is "odd key refused: $k" "$(tw "{\"action\":\"set_override\",\"key\":\"$k\",\"lat\":\"1\",\"lon\":\"1\"}")" invalid_key
done
tw '{"action":"set_override","key":"246-1-L-600","lat":"57","lon":"22","src":"unwired"}' > /dev/null
is "4G and 5G with one number"    "$(guard L 600)|$(guard N 600)" "57 22 known|56 23 known"
is "reset of one leaves the other" "$(tw '{"action":"clear_override","key":"246-1-L-600"}'; guard L 600; guard N 600)" "ok
56 23 known"
is "reset drops the old key too"  "$(tw '{"action":"clear_override","key":"246-1-L-500"}'; ov)" 'ok
{"246-1-N-600":{"lat":56,"lon":23}}'
echo "$before" > "$T/tw.json"
list='{"action":"import_overrides","towers":{"246-1-L-500":{"lat":1,"lon":1},"246-1-L-900":{"lat":54,"lon":25},"246-1-N-901":{"lat":54,"lon":26}}}'
is "import keeps your own towers" "$(tw "$list"; jq -c '[.home.lat, (.overrides | length), .overrides["246-1-500"].lat, .overrides["246-1-L-900"].src]' "$T/tw.json")" '{"success":true,"added":2,"kept":1,"total":4}
[54.1,4,55,"import"]'
touch -d '2020-01-01' "$T/tw.json"; tw "$list" > /dev/null
is "the same import writes nothing" "$(date -r "$T/tw.json" +%Y)" 2020
is "imported towers removed"      "$(tw '{"action":"clear_import"}'; jq -c . "$T/tw.json")" "ok
$before"
for bad in '{"246-01-L-1":{"lat":1,"lon":1}}' '{"246-1-X-1":{"lat":1,"lon":1}}' '{"246-1-1":{"lat":1,"lon":1}}' '{"946-1-L-1":{"lat":1,"lon":1}}' '{"246-1-L-1;x":{"lat":1,"lon":1}}' '{"246-1-L-1":{"lat":91,"lon":1}}' '{"246-1-L-1":{"lat":"1","lon":1}}' '{}' '[]' 'null'; do
    is "bad import refused: $bad" "$(tw "{\"action\":\"import_overrides\",\"towers\":$bad}"; jq -c . "$T/tw.json")" "invalid_import
$before"
done
many() { jq -nc --argjson n "$1" '{action: "import_overrides", towers: ([range(1; $n + 1) | {key: "246-1-L-\(. + 1000)", value: {lat: 54.123456, lon: 25.123456}}] | from_entries)}'; }
is "more than 500 refused whole"  "$(tw "$(many 499)"; jq -c . "$T/tw.json")" "too_many
$before"
is "500 in all fit"               "$(tw "$(many 498)" | jq -c '[.added, .total]')" "[498,500]"
is "and the page still loads them" "$(env REQUEST_METHOD=GET QUERY_STRING= QM_TOWER_CONF="$T/tw.json" QM_TOWER_DB_DIR="$T/twdb" QM_TOWER_SCAN_TMP=/nonexistent busybox ash "$T/tower.sh" | jq '.overrides | length')" 500
is "a full list refuses one more" "$(tw '{"action":"set_override","key":"246-1-L-7","lat":"1","lon":"1"}')" too_many
is "but still moves a saved one"  "$(tw '{"action":"set_override","key":"246-1-L-500","lat":"1","lon":"1"}')" ok
# The home position (GPS service) and tower positions (page) land in one file at the same time.
echo '{}' > "$T/tw.json"
{ sed -n '/^_gn_write() {/,/^}/p' "$L/gnss.sh"; fn gnss.sh _gn_isnum; fn gnss.sh _gn_num; fn gnss.sh _gn_coord_ok; fn gnss.sh gnss_home_write; } > "$T/home.sh"
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    tw "{\"action\":\"set_override\",\"key\":\"246-1-L-$i\",\"lat\":\"1\",\"lon\":\"1\"}" > /dev/null &
    bash -c "GN_TOWER_CONF='$T/tw.json'; . '$T/home.sh'; gnss_home_write 54.$i 25.1" &
done; wait
is "no write is lost"             "$(jq -c '[(.overrides | length), .home.lon]' "$T/tw.json")" "[12,25.1]"

# --- Serving network ----------------------------------------------------------------------
{ echo 'qlog_warn() { :; }'; fn parse_at.sh parse_serving_cell; } > "$T/plmn.sh"
net() { bash -c ". '$T/plmn.sh'; parse_serving_cell \"\$(printf '%b' \"\$1\")\"; echo \"\$network_type \$serving_mcc-\$serving_mnc \$lte_enodeb_id\$nr_enodeb_id \$lte_tac\$nr_tac\"" _ "$1"; }
is "network: LTE"       "$(net '+QENG: "servingcell","NOCONN","LTE","FDD",246,01,2C12D01,82,300,1,5,5,64,-90,-11,-60,12,10,-,-\r')" "LTE 246-01 180525 100"
is "network: 5G NSA"    "$(net '+QENG: "servingcell","NOCONN"\r\n+QENG: "LTE","FDD",234,001,303907,82,300,1,5,5,64,-90,-11,-60,12,10,-,-\r\n+QENG: "NR5G-NSA",234,001,301,-88,17,-11,634080,78,12,1\r')" "5G-NSA 234-001 12345 100"
is "network: 5G SA"     "$(net '+QENG: "servingcell","CONNECT","NR5G-SA","TDD",310,260,FFFFFFFFF,5,64,634080,78,12,-90,-11,20,1,-\r')" "5G-SA 310-260 4194303 100"
is "network: no service" "$(net '+QENG: "servingcell","SEARCH","LTE"\r')" "LTE -  "

# --- Mast packages (OpenStreetMap) ---------------------------------------------------------
sed "s|/usr/lib/qmanager/cgi_base.sh|$T/cgi2.sh|" scripts/www/cgi-bin/quecmanager/cellular/tower_osm.sh > "$T/osm.sh"; echo 'qlog_info() { :; }' >> "$T/cgi2.sh"
os() { printf '%s' "$2" | env REQUEST_METHOD="$1" QUERY_STRING="$3" QM_TOWER_OSM_BASE="file://$T/pub" QM_TOWER_OSM_PROTO="=file" QM_TOWER_OSM_DIR="$T/masts" QM_TOWER_OSM_CATALOG="$T/cat.json" busybox ash "$T/osm.sh"; }
mkdir -p "$T/ow" "$T/pub"
feat() { printf '{"type":"Feature","id":"%s","geometry":{"type":"Point","coordinates":[%s]},"properties":{"communication:mobile_phone":"yes"%s}}\n' "$1" "$2" "$3"; }
{ feat n101 10.0,50.00045; feat n102 10.0,50.0036 ',"MCC":"234","MNC":"01","lte:eNB":"12345"'; } > "$T/ow/lithuania.geojsonseq"
echo 2026-12-01 > "$T/ow/lithuania.date"
build() { python3 scripts-dev/osm-towers/build.py "$T/ow" "$T/pub" > /dev/null; rm -f "$T/cat.json"; }
build
up='{"action":"update","region":"lithuania"}'
is "no catalog, no harm"          "$(QM=1 env REQUEST_METHOD=POST QM_TOWER_OSM_BASE="file:///nonexistent" QM_TOWER_OSM_PROTO="=file" QM_TOWER_OSM_DIR="$T/masts" QM_TOWER_OSM_CATALOG="$T/cat.json" busybox ash "$T/osm.sh" <<< "$up")" download_failed
is "packages of a country"        "$(os POST '{"action":"catalog","mcc":"246"}' | jq -c '[.regions[] | [.region, .sites]]')" '[["lithuania",2]]'
is "none for another"             "$(os POST '{"action":"catalog","mcc":"262"}' | jq -c .regions)" "[]"
is "first package"                "$(os POST "$up"; os GET '' region=lithuania | jq -c '[.sites[].osm]')" 'ok
["n101","n102"]'
touch -d 2020-01-01 "$T/masts/lithuania.json.gz" "$T/masts/installed.json"
is "same content writes nothing"  "$(os POST "$up"; date -r "$T/masts/lithuania.json.gz" +%Y; date -r "$T/masts/installed.json" +%Y)" "ok
2020
2020"
feat n103 10.1,50.1 >> "$T/ow/lithuania.geojsonseq"; echo 2026-12-08 > "$T/ow/lithuania.date"; build
is "a newer package replaces it"  "$(os POST "$up"; os GET '' '' | jq -c '[.installed[] | [.region, .date, .sites]]')" 'ok
[["lithuania","2026-12-08",3]]'
good=$(sha256sum "$T/masts/lithuania.json.gz")
breakit() { feat n104 10.2,50.2 >> "$T/ow/lithuania.geojsonseq"; build; f=$(jq -r '.regions[0].file' "$T/pub/catalog.json"); eval "$1"; os POST "$up"; [ "$(sha256sum "$T/masts/lithuania.json.gz")" = "$good" ] && echo kept; }
is "damaged download"             "$(breakit 'echo x >> "$T/pub/$f"')" "checksum_mismatch
kept"
is "missing file"                 "$(breakit 'rm "$T/pub/$f"')" "download_failed
kept"
is "too large"                    "$(breakit 'head -c 300000 /dev/urandom > "$T/pub/$f"')" "download_failed
kept"
is "a name that points elsewhere" "$(breakit 'jq -c ".regions[0].file=\"../../etc/passwd\"" "$T/pub/catalog.json" > "$T/c" && cp "$T/c" "$T/pub/catalog.json"')" "bad_package
kept"
forge() { breakit "gzip -dc \"\$T/pub/\$f\" | sed '$1' | gzip -9n > \"\$T/x\"; h=\$(sha256sum \"\$T/x\" | cut -d' ' -f1); n=lithuania.\${h:0:12}.json.gz; cp \"\$T/x\" \"\$T/pub/\$n\"; jq -c --arg h \"\$h\" --arg n \"\$n\" --argjson r \"\$(gzip -dc \"\$T/x\" | wc -c)\" '.regions[0] += {sha256: \$h, file: \$n, raw: \$r}' \"\$T/pub/catalog.json\" > \"\$T/c\" && cp \"\$T/c\" \"\$T/pub/catalog.json\""; }
is "a place off the globe"        "$(forge 's/"lat":50.1,/"lat":95.1,/')" "bad_package
kept"
is "another schema"               "$(forge 's/"schema":1/"schema":2/')" "bad_package
kept"
for r in '' ../x 'a b' lithuania.json nowhere; do is "region refused: [$r]" "$(os POST "{\"action\":\"update\",\"region\":\"$r\"}")" invalid_region; done
rm "$T/masts/lithuania.json.gz"; build
is "a lost package comes back"    "$(os POST "$up"; os GET '' region=lithuania | jq '.sites | length')" "ok
$(jq '.regions[0].sites' "$T/pub/catalog.json")"
is "each package has its own date" "$(os GET '' '' | jq --argjson n "$(date +%s)" '.installed[0].checked > $n - 60')" true
is "no folder to write to"        "$(printf '%s' "$up" | env REQUEST_METHOD=POST QM_TOWER_OSM_BASE="file://$T/pub" QM_TOWER_OSM_PROTO="=file" QM_TOWER_OSM_DIR="/proc/none" QM_TOWER_OSM_CATALOG="$T/cat.json" busybox ash "$T/osm.sh")" write_failed
# Hungary is carried over from the week before; a new Lithuanian mast claims one of its numbers.
mkdir "$T/w1" "$T/w2" "$T/o1" "$T/o2"; h=',"MCC":"216","MNC":"30","lte:eNB":"88"'
feat n1 19,47 "$h" > "$T/w1/hungary.geojsonseq"; echo 2026-12-01 > "$T/w1/hungary.date"
feat n2 25,54 "$h" > "$T/w2/lithuania.geojsonseq"; echo 2026-12-08 > "$T/w2/lithuania.date"
python3 scripts-dev/osm-towers/build.py "$T/w1" "$T/o1" > /dev/null; python3 scripts-dev/osm-towers/build.py "$T/w2" "$T/o2" "$T/o1" > /dev/null
is "a carried region learns of a clash" "$(for f in "$T"/o2/*.gz; do gzip -dc "$f" | jq -c '[.region, .sites[].bindings[].dup]'; done | sort | tr '\n' ' ')" '["hungary",true] ["lithuania",true] '
is "no address, no masts"          "$(for m in GET POST; do printf '%s' "$up" | env REQUEST_METHOD=$m QM_TOWER_OSM_DIR="$T/masts" QM_TOWER_OSM_CATALOG="$T/cat.json" busybox ash "$T/osm.sh"; done)" '{"success":true,"configured":false,"installed":[]}
not_configured'
is "path in a read refused"       "$(os GET '' 'region=../towers')" invalid_region

# Operator View: one eNB number in two networks of a country; the SIM is of the first, the second one serves.
sed "s|/usr/lib/qmanager/cgi_base.sh|$T/cgi2.sh|" scripts/www/cgi-bin/quecmanager/cellular/operator_view.sh > "$T/opv.sh"
echo '{"mcc":246,"towers":[{"r":"L","m":1,"e":5000,"la":54.0,"lo":24.0},{"r":"L","m":2,"e":5000,"la":55.5,"lo":25.5}]}' > "$T/twdb/246.json"
opv() { echo "{\"network\":{\"type\":\"LTE\"$1},\"device\":{\"imsi\":\"246010000000000\"},\"lte\":{\"cell_id\":1280001,\"enodeb_id\":5000,\"ta\":5},\"nr\":{}}" > "$T/st.json"
    env REQUEST_METHOD=GET OV_STATUS="$T/st.json" QM_TOWER_CONF=/nonexistent QM_TOWER_DB_DIR="$T/twdb" OV_KNOWN=/nonexistent OV_GNSS=/nonexistent busybox ash -c "qcmd() { :; }; . '$T/opv.sh'" | jq -c '[.serving.tower.lat | floor]'; }
is "operator view: serving network" "$(opv ',"mcc":"246","mnc":"02"')$(opv ',"mcc":null,"mnc":null')$(opv '')" "[55][54][54]"

if command -v bun >/dev/null 2>&1; then
    cat > "$T/geo.ts" <<J
import { cellMapperUrl, countryCentre } from "$PWD/lib/tower-geo";
import { parseCoordinates as c, parseTowerFile as f } from "$PWD/lib/tower-import";
import { mastCandidates as cand, matchMast as match, pickRegion } from "$PWD/lib/tower-osm";
import { savedPosition, settleOldKey } from "$PWD/lib/tower-geo";
import { readFileSync } from "node:fs";
const out = (n: string, v: unknown) => console.log(n + "=" + JSON.stringify(v));
const idx = { mcc: 246, generated: "", built: 0, towers: [54, 55, 56].map((la, i) => ({ r: "L", m: 1, e: i, la, lo: 24, c: 1, s: 1, u: 0, g: 0 })) } as never;
out("url_tower", cellMapperUrl(246, 1, false, { lat: 54.7, lon: 25.2 }, null));
out("url_country", cellMapperUrl(246, 1, true, null, countryCentre(idx)));
out("url_none", cellMapperUrl(246, 1, true, null, countryCentre(null)));
out("coords", ["54.6872, 25.2797", "54,6872 25,2797", "54.6872N 25.2797E", "54°41'13.9\"N 25°16'46.9\"E",
  "https://www.google.com/maps/place/X/@54.1,25.1,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d54.6872!4d25.2797", "https://www.openstreetmap.org/#map=17/54.6872/25.2797"]
  .map((s) => { const p = c(s); return p && [p.lat.toFixed(2), p.lon.toFixed(2)].join(); }));
out("nocoords", ["", "54,6872", "54 25", "95.1234, 25.1234", "0.000, 0.000", "https://maps.app.goo.gl/abc", "https://x/%"].map(c));
out("csv", f("\ufeffmcc;mnc;radio;enb;lat;lon\r\n246;01;LTE;500;54,5;25,5\r\n246;1;NR;500;55;24\r\n246;1;GSM;5;55;24\r\n246;1;LTE;501;;\r\n"));
out("ocid", f("radio,mcc,net,area,cell,unit,lon,lat\nLTE,246,1,100,128001,0,25,54\nLTE,246,1,100,128002,0,26,55\n"));
out("json", f('{"towers":[{"mcc":246,"mnc":1,"gnb":7,"lat":54,"lon":25}]}'));
const pk = JSON.parse(readFileSync("$T/pack.json", "utf8")).sites; const net = { mcc: "234", mnc: "01" }; const E = Math.floor(3160327 / 256);
const est = { lat: 50, lon: 10 }; const m = (list: never, n = net, id: number | null = E, e: typeof est | null = est, h: typeof est | null = null, ta: number | null = null) => { const r = match(list, n, id, e, h, ta); return r && [r.mast.osm, Math.round(r.fromEstimate ?? -1), r.conflict]; };
out("mast", m(pk)); out("mast_mnc", m(pk, { mcc: "234", mnc: "001" })); out("mast_roam", m(pk, null as never)); out("mast_sa", m(pk, net, null));
const none = pk.map((s: object) => ({ ...s, bindings: [] })); out("mast_none", [m(none), cand(none, est, null, null, "").map((c) => c.mast.osm)]);
const two = pk.map((s: object) => ({ ...s, bindings: pk[1].bindings })); out("mast_two", m(two)?.[2]);
const off = pk.map((s: { lat: number }) => ({ ...s, lat: s.lat + 0.1 })); out("mast_far", [m(off)?.[2], m(off, net, E, est, { lat: 50.1036, lon: 10.014 }, 1000)?.[2]]);
out("mast_ringfar", m(pk, net, E, null, { lat: 51, lon: 10 }, 1000)?.[2]);
out("mast_ring", [cand(none, null, { lat: 50.0036, lon: 10.014 }, 1000, "").map((c) => [c.mast.osm, c.fitsTa]), cand(none, null, null, null, ""), cand([], est, null, null, "")]);
out("part", ["a", "b"].map((_, i) => pickRegion([{ region: "x-a", bbox: [0, 0, 5, 5] }, { region: "x-b", bbox: [5, 0, 9, 5] }] as never, { lat: 1, lon: i ? 7 : 1 })?.region));
const oldk = { "246-1-600": { lat: 1, lon: 1 } }; out("settle", [settleOldKey(oldk, "246-1-N-600"), settleOldKey(oldk, "246-1-L-600"), savedPosition(oldk, 246, 1, "N", 600)]);
out("junk", [f("hello"), f("{bad"), f("[1,2]"), f("")].map((r) => Object.keys(r.towers).length));
J
    os GET '' region=lithuania | jq -c '.sites |= .[0:2]' > "$T/pack.json"
    geo=$(bun run "$T/geo.ts" 2>&1); g() { printf '%s\n' "$geo" | sed -n "s/^$1=//p"; }
    m='https://www.cellmapper.net/map?MCC=246&MNC=1&type='
    is "CellMapper: the tower"        "$(g url_tower)" "\"${m}LTE&latitude=54.70000&longitude=25.20000&zoom=15\""
    is "CellMapper: only the country" "$(g url_country)" "\"${m}NR&latitude=55.0&longitude=24.0&zoom=7\""
    is "CellMapper: no place at all"  "$(g url_none)" "\"${m}NR\""
    is "pasted coordinates"           "$(g coords)" "[$(printf '"54.69,25.28",%.0s' 1 2 3 4 5 6 | sed 's/,$//')]"
    is "no coordinates in there"      "$(g nocoords)" "[null,null,null,null,null,null,null]"
    is "own list, 4G and 5G apart"    "$(g csv)" '{"towers":{"246-1-L-500":{"lat":54.5,"lon":25.5},"246-1-N-500":{"lat":55,"lon":24}},"skipped":2}'
    is "sectors of one tower"         "$(g ocid)" '{"towers":{"246-1-L-500":{"lat":54.5,"lon":25.5}},"skipped":0}'
    is "JSON list"                    "$(g json)" '{"towers":{"246-1-N-7":{"lat":54,"lon":25}},"skipped":0}'
    is "mast: by number, not nearest" "$(g mast)" '["n102",400,null]'
    is "mast: 001 is not 01"          "$(g mast_mnc)" null
    is "mast: network not known"      "$(g mast_roam)" null
    is "mast: no guess for 5G SA"     "$(g mast_sa)" null
    is "mast: no number, only offers" "$(g mast_none)" '[null,["n101","n102"]]'
    is "mast: one number on two"      "$(g mast_two)" '"several"'
    is "mast: too far, unless measured" "$(g mast_far)" '["far",null]'
    is "mast: against the measured ring" "$(g mast_ringfar)" '"far"'
    is "mast: on the measured ring"   "$(g mast_ring)" '[[["n102",true],["n101",true]],[],[]]'
    is "mast: part of a country"      "$(g part)" '["x-a","x-b"]'
    is "old key: page as the modem"   "$(g settle)" '[{"246-1-L-600":{"lat":1,"lon":1}},{},{"lat":1,"lon":1}]'
    is "a wrong file"                 "$(g junk)" "[0,0,0,0]"
fi

# --- Go programs in one file (installer) ---------------------------------------------------
H="$T/hb"; mkdir -p "$H/deps"
ifn() { sed -n "/^$1() {/,/^}/p" "$2" | sed "s|/usrdata/qmanager/bin|$H/bin|g"; }
{ echo 'set -e; info() { echo "$*" >> "$H/log"; }; warn() { echo "WARN $*" >> "$H/log"; }'
  echo 'systemctl() { case $1 in is-active) [ -f "$H/active" ];; restart) echo restart >> "$H/log";; esac; }'
  ifn install_file scripts/install_rm520n.sh; ifn install_go_helpers scripts/install_rm520n.sh; } > "$T/hb.sh"
hb() { : > "$H/log"; H="$H" SRC_DEPS="$H/deps" bash -c "$1 . '$T/hb.sh'; install_go_helpers || true; echo end"; }
prog() { printf '#!/bin/sh\n# %s\n[ "$1" = check ] && { echo %s; exit; }\necho "${0##*/} %s $*"\n' "$1" "$2" "$1" > "$H/deps/qmanager_helpers"; }
run3() { for n in dnsguard esim cgnat_bin; do "$H/bin/qmanager_$n" x; done; }
kinds() { find "$H/bin" -mindepth 1 -printf '%f %y\n' | sort | tr '\n' ' '; }
olds() { rm -rf "${H:?}/bin"; mkdir "$H/bin"; for n in dnsguard esim cgnat_bin lpac; do printf '#!/bin/sh\necho old %s\n' $n > "$H/bin/qmanager_$n"; chmod 755 "$H/bin/qmanager_$n"; done; }
linked="qmanager_cgnat_bin l qmanager_dnsguard l qmanager_esim l qmanager_helpers f qmanager_lpac f "
three() { printf 'qmanager_dnsguard %s x\nqmanager_esim %s x\nqmanager_cgnat_bin %s x' "$1" "$1" "$1"; }
prog v1 ok; printf 'lpac2\n' > "$H/deps/qmanager_lpac"
is "helpers: first install"       "$(hb; kinds; run3)" "end
$linked$(three v1)"
olds; touch "$H/active"
is "helpers: update from eu.16"   "$(hb; kinds; run3; cat "$H/bin/qmanager_lpac"; grep -c restart "$H/log")" "end
$linked$(three v1)
lpac2
1"
before=$(find "$H/bin" -printf '%f %i %T@\n' | sort)
is "helpers: again writes nothing" "$(hb; grep -c restart "$H/log"; [ "$(find "$H/bin" -printf '%f %i %T@\n' | sort)" = "$before" ] && echo same)" "end
0
same"
prog v2 ok
is "helpers: next version"        "$(hb; kinds; run3; grep -c restart "$H/log")" "end
$linked$(three v2)
1"
prog v3 broken
is "helpers: a copy that fails is not used" "$(hb; kinds; run3; grep -c WARN "$H/log")" "end
$linked$(three v2)
1"
olds
is "helpers: and old programs stay" "$(hb; "$H/bin/qmanager_esim"; kinds)" "end
old esim
qmanager_cgnat_bin f qmanager_dnsguard f qmanager_esim f qmanager_lpac f "
prog v4 ok; head -c 300000 /dev/zero | tr '\0' '#' >> "$H/deps/qmanager_helpers"
is "helpers: full flash"          "$(hb 'trap "" XFSZ; ulimit -f 100;' 2>/dev/null; "$H/bin/qmanager_esim"; kinds)" "end
old esim
qmanager_cgnat_bin f qmanager_dnsguard f qmanager_esim f qmanager_lpac f "
prog v5 ok; hb > /dev/null
printf '#!/bin/sh\necho eu16 $*\n' > "$H/esim16"
is "helpers: older version over it" "$(bash -c ". '$T/hb.sh'; install_file '$H/esim16' '$H/bin/qmanager_esim' 755"; "$H/bin/qmanager_esim" x; "$H/bin/qmanager_dnsguard" x)" "eu16 x
qmanager_dnsguard v5 x"
is "helpers: and back again"      "$(hb; kinds; run3)" "end
$linked$(three v5)"
ln -s nowhere "$H/bin/.qmanager_esim.link"; echo half > "$H/bin/qmanager_lpac.qm_install.77"; echo half > "$H/bin/.qmanager_helpers.new"
is "helpers: power cut leftovers" "$(hb; kinds)" "end
$linked"
echo half > "$H/bin/.qmanager_helpers.new"
sed -n '/^rm -f .*qmanager_dnsguard.*\\$/,/qmanager_\*$/p; /qmanager_cgnat_bin$/p' scripts/uninstall_rm520n.sh | sed "s|/usrdata/qmanager/bin|$H/bin|g; s|/run/|$H/run/|g; s|/etc/|$H/etc/|g" > "$T/hbun.sh"
is "helpers: uninstall leaves nothing" "$(sh "$T/hbun.sh"; kinds)" ""
rm -f "$H/active"
is "installer: a cut copy is removed" "$(mkdir -p "$H/f"; head -c 300000 /dev/zero > "$H/big"; bash -c "trap '' XFSZ; ulimit -f 100; . '$T/hb.sh'; install_file '$H/big' '$H/f/x' 755 || echo failed" 2>/dev/null; ls "$H/f")" failed
# --- Sites: three at a time, off means gone --------------------------------------------------
ST="$T/st"; mkdir -p "$ST"
cat > "$ST/curl" <<'C'
#!/bin/bash
h=${!#}; h=${h#*://}; h=${h%/}
echo "s $h" >> "$FAKE/log"; case $h in dead*) sleep 0.6; echo "e $h" >> "$FAKE/log"; exit 28;; esac
sleep 0.1; echo "e $h" >> "$FAKE/log"; printf '0.010000 0.051300'; case "$*" in *remote_ip*) printf ' 192.0.2.7';; esac
C
chmod +x "$ST/curl"
sed "s|^CURL=.*|CURL=$ST/curl|; s|/usr/lib/qmanager/qlog.sh|/nonexistent|; s|^BOOT_SETTLE=.*|BOOT_SETTLE=0|; s|^POLL=5 |POLL=1 |" scripts/usr/bin/qmanager_sites > "$ST/d.sh"
sites() {  # <enabled> <count> <dead>
    rm -rf "${ST:?}/t"; mkdir "$ST/t"; : > "$ST/t/log"
    jq -nc --argjson e "$1" --argjson n "$2" --argjson d "$3" '{enabled: $e, interval_sec: 300, sites: [range($n) | {host: "\(if . < $d then "dead" else "s" end)\(.).com"}]}' > "$ST/t/conf"
}
sd() { env FAKE="$ST/t" QM_SITES_TMP_DIR="$ST/t" QM_SITES_DATA_DIR="$ST/t/data" QM_SITES_CONF="$ST/t/conf" "$@" bash "$ST/d.sh" 2>&1; }
most() { awk '/^s/ { n++; if (n > m) m = n } /^e/ { n-- } END { print m + 0 }' "$ST/t/log"; }
sites true 13 2
is "sites: 3 at a time, in order"  "$(sd QM_SITES_ONESHOT=1; most; jq -c '[.results[] | select(.kind == "site")] | [length, (map(select(.ok)) | length), .[0].host, .[12].host, .[12].ms]' "$ST/t/qmanager_sites.json"; grep -c '^s' "$ST/t/log")" '3
[13,11,"dead0.com","s12.com",41.3]
13'
sites true 0 0
is "sites: an empty list"          "$(sd QM_SITES_ONESHOT=1; most)" 0
sites false 3 0
is "sites: off ends the daemon"    "$(sd; echo "rc $?"; most; ls "$ST/t" | tr '\n' ' ')" "rc 0
0
conf log "
sites true 9 6
( for _ in $(seq 1 40); do date +%s > "$ST/t/qmanager_sites_live"; sleep 0.25; done ) & lease=$!
sd > /dev/null & sleep 9
live=$(cat "$ST/t/qmanager_sites_live.json"); kill "$lease" 2>/dev/null; pkill -TERM -f "$ST/d.sh"; wait 2>/dev/null
is "sites: live covers slow lists" "$(printf '%s' "$live" | jq -c '[(.results | length), ([.results[] | select(.ok)] | length), all(.results[]; .at > 1700000000)]'; [ "$(most)" -le 3 ] && echo few)" '[9,3,true]
few'
is "sites: stopped cleanly"        "$(ls "$ST/t" | grep -cE 'pid|checking|sites\.[A-Za-z0-9]{6}$')" 0
printf 'mv_sites_read_config() { echo %s; }\n' "'{\"enabled\":true,\"interval_sec\":300,\"sites\":[{\"host\":\"a.com\",\"label\":\"a\"},{\"host\":\"b.com\",\"label\":\"b\"},{\"host\":\"c.com\",\"label\":\"c\"}]}'" > "$ST/mv.sh"
sed "s|/usr/lib/qmanager/cgi_base.sh|$T/cgi2.sh|; s|/usr/lib/qmanager/monitoring_validate.sh|$ST/mv.sh|" scripts/www/cgi-bin/quecmanager/monitoring/sites.sh > "$ST/cgi.sh"
rm -rf "${ST:?}/t"; mkdir "$ST/t"; n=$(date +%s)
jq -nc --argjson n "$n" '{checked_at: ($n - 200), results: (["a.com", "b.com", "c.com"] | map({host: ., kind: "site", ts: ($n - 200), ms: 9, ok: true}))}' > "$ST/t/qmanager_sites.json"
jq -nc --argjson n "$n" '{at: $n, results: [{host: "a.com", ms: 1, at: $n, ok: true}, {host: "b.com", ms: null, at: ($n - 10), ok: false}, {host: "c.com", ms: 3, at: ($n - 60), ok: true}]}' > "$ST/t/qmanager_sites_live.json"
is "sites: each result has its own time" "$(env REQUEST_METHOD=GET QUERY_STRING=range=now QM_SITES_TMP_DIR="$ST/t" QM_SITES_DATA_DIR="$ST/t" busybox ash "$ST/cgi.sh" | jq -c --argjson n "$n" '[.sites[].latest | [($n - .ts), .ms, .ok]]')" '[[0,1,true],[10,null,false],[200,9,true]]'
jq -c --argjson n "$n" '.results[1].ts = $n - 3' "$ST/t/qmanager_sites.json" > "$ST/x" && cp "$ST/x" "$ST/t/qmanager_sites.json"
is "sites: a newer sweep beats an old live miss" "$(env REQUEST_METHOD=GET QUERY_STRING=range=now QM_SITES_TMP_DIR="$ST/t" QM_SITES_DATA_DIR="$ST/t" busybox ash "$ST/cgi.sh" | jq -c '.sites[1].latest | [.ms, .ok]')" '[9,true]'
{ fn monitoring_validate.sh mv_sites_service; fn monitoring_validate.sh mv_sites_write; } > "$ST/w.sh"
sw() { bash -c "qlog_warn() { echo \"warn \$*\"; }; qlog_error() { :; }; MV_SITES_CONF='$ST/t/conf'; MV_SITES_TMP='$ST/t'
svc_is_running() { [ '$2' = up ]; }; svc_reset_failed() { echo reset; }; svc_start() { echo start; }; svc_stop() { echo stop; $3 true; }
. '$ST/w.sh'; mv_sites_write '{\"enabled\":$1}' $1; echo rc \$?"; cat "$ST/t/conf"; ls "$ST/t" | grep -c sites_now; }
is "sites: turning on starts it"   "$(sw true down | tr '\n' ' ')" 'reset start rc 0 {"enabled":true} 1 '
is "sites: saving while it runs"   "$(sw true up | tr '\n' ' ')" 'rc 0 {"enabled":true} 1 '
is "sites: turning off stops it"   "$(sw false up | tr '\n' ' ')" 'stop rc 0 {"enabled":false} 0 '
is "sites: saved even if stop fails" "$(sw false up '!' | tr '\n' ' ')" 'stop warn sites: could not stop the daemon rc 0 {"enabled":false} 0 '

# --- Update: room is checked before anything changes ----------------------------------------
UP="$T/up"; mkdir -p "$UP/stage" "$UP/src/qmanager_install"
{ for f in write_status get_current_version die room_for no_room check_download_room unpack_update save_previous_version install_failed; do sed -n "/^$f() {/,/^}/p" scripts/usr/bin/qmanager_update; done; } > "$UP/u.sh"
head -c 9000000 /dev/zero > "$UP/src/qmanager_install/f"; tar czf "$UP/p.tgz" -C "$UP/src" qmanager_install
upd() {  # <MemAvailable KB> <SwapFree KB> <free on /tmp KB> <command>
    rm -rf "$UP/stage/qmanager_install"; printf 'MemTotal: 180000 kB\nMemAvailable: %s kB\nSwapFree: %s kB\n' "$1" "$2" > "$UP/mem"
    busybox ash -c "log() { echo \"\$1\" >> '$UP/log'; }; cleanup() { :; }; df() { echo Filesystem; echo \"tmpfs 91000 0 $3 0% /tmp\"; }
ROOM_MARGIN_KB=4096; QM_MEMINFO='$UP/mem'; STAGE_DIR='$UP/stage'; STAGED_TARBALL='$UP/staged.tgz'; STAGED_VERSION='$UP/sv'; STAGED_SHA='$UP/ss'; UPDATES_DIR='$UP/upd'; VERSION_FILE='$UP/VERSION'; LOG_FILE='$UP/log'; STATUS_FILE='$UP/st'; VERSION=v1
. '$UP/u.sh'; $4; echo went on"; [ -f "$UP/stage/qmanager_install/f" ] && echo unpacked; }
err() { jq -c '[.error, .short_mb]' "$UP/st"; }
cp "$UP/p.tgz" "$UP/a.tgz"
is "update: it fits"               "$(upd 27000 0 80000 "unpack_update '$UP/a.tgz'")" "went on
unpacked"
is "update: memory short"          "$(upd 9000 0 80000 "unpack_update '$UP/a.tgz'"; err; ls "$UP/a.tgz" 2>/dev/null)" '["ota_no_memory","4"]'
cp "$UP/p.tgz" "$UP/staged.tgz"
is "update: a staged file goes too" "$(upd 9000 0 80000 "unpack_update '$UP/staged.tgz'"; err; ls "$UP/staged.tgz" 2>/dev/null)" '["ota_no_memory","4"]'
cp "$UP/p.tgz" "$UP/a.tgz"
is "update: two thirds of swap count"  "$(upd 9000 6000 80000 "unpack_update '$UP/a.tgz'")" "went on
unpacked"
cp "$UP/p.tgz" "$UP/staged.tgz"
is "update: /tmp full"             "$(upd 90000 0 5000 "unpack_update '$UP/staged.tgz'"; err)" '["ota_no_memory","8"]'
cp "$UP/p.tgz" "$UP/staged.tgz"
is "update: unreadable figures"    "$(upd '' '' x "unpack_update '$UP/staged.tgz'")" "went on
unpacked"
is "update: size before download"  "$(upd 9000 0 80000 "curl() { printf 'HTTP/2 302\r\ncontent-length: 0\r\n\r\nHTTP/2 200\r\nContent-Length: 13561204\r\n'; }; check_download_room u"; err)" '["ota_no_memory","9"]'
is "update: size not told"         "$(upd 9000 0 80000 "curl() { return 22; }; check_download_room u")" "went on"
echo '  x  Not enough free flash on /usrdata: 7 MB short. Nothing was changed.' > "$UP/log"
echo v16 > "$UP/VERSION"; mkdir -p "$UP/upd"; echo v15 > "$UP/upd/previous_version"
is "update: version to go back to"  "$(upd 1 1 1 "save_previous_version"; cat "$UP/upd/previous_version")" "went on
v16"
echo v15 > "$UP/upd/previous_version"
is "update: installer says full"   "$(upd 1 1 1 "save_previous_version; install_failed 77 m c"; err; cat "$UP/upd/previous_version")" '["ota_no_flash","7"]
v15'
rm "$UP/upd/previous_version"; echo '  x  Not enough free flash on /: 2 MB short. Nothing was changed.' > "$UP/log"
is "update: system partition full" "$(upd 1 1 1 "save_previous_version; install_failed 77 m c"; err; ls "$UP/upd")" '["ota_no_rootfs","2"]'
is "update: installer failed"      "$(upd 1 1 1 "install_failed 1 m c"; err)" '["c",null]'

FL="$T/fl"; mkdir -p "$FL/out" "$FL/scripts/www/cgi-bin" "$FL/deps" "$FL/www/cgi-bin" "$FL/www/locales-packs/x" "$FL/bin"
head -c 10240000 /dev/zero > "$FL/out/a"; head -c 9216000 /dev/zero > "$FL/www/a"; head -c 5120000 /dev/zero > "$FL/www/locales-packs/x/p"; head -c 5120000 /dev/zero > "$FL/deps/qmanager_helpers"
head -c 1024000 /dev/zero > "$FL/deps/qmanager_discord"
sed -n '/^check_flash_space() {/,/^}/p' scripts/install_rm520n.sh > "$FL/c.sh"
flash() { bash -c "set -e; error() { echo \"\$1\"; }; df() { echo F; case \$2 in /) echo \"ubi0 1 1 $2 1% /\";; *) echo \"/dev/very/long/name\"; echo \"  126000 1 $1 1% /usrdata\";; esac; }
DO_FRONTEND=1; DO_BACKEND=1; SRC_FRONTEND='$FL/out'; SRC_SCRIPTS='$FL/scripts'; WWW_ROOT='$FL/www'; SRC_DEPS='$FL/deps'; BIN_DIR='$FL/bin'
. '$FL/c.sh'; check_flash_space; echo fits"; echo "rc $?"; }
is "installer: flash enough"       "$(flash 4200 1600)" "fits
rc 0"
is "installer: flash short"        "$(flash 3000 1600)" "Not enough free flash on /usrdata: 2 MB short. Nothing was changed.
rc 77"
is "installer: root filesystem"    "$(flash 90000 900)" "Not enough free flash on /: 1 MB short. Nothing was changed.
rc 77"
cp "$FL/deps/qmanager_discord" "$FL/bin/"
is "installer: nothing new there"  "$(flash 90000 10)" "fits
rc 0"
cp "$FL/deps/qmanager_helpers" "$FL/h"; rm "$FL/deps/qmanager_helpers"; mv "$FL/www/a" "$FL/a"; cp "$FL/out/a" "$FL/www/a"
is "installer: pages of the same size" "$(flash 10 10)" "fits
rc 0"
mv "$FL/h" "$FL/deps/qmanager_helpers"; mv "$FL/a" "$FL/www/a"
is "installer: figures unreadable" "$(flash x y)" "fits
rc 0"
is "installer: checked before any change" "$(sed -n '/^preflight() {/,/^}/p' scripts/install_rm520n.sh | grep -oE '^    (check_flash_space|mark_version_pending)$' | tr -d ' ' | tr '\n' ' ')" "check_flash_space mark_version_pending "

printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
