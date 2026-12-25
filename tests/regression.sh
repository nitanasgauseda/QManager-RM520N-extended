#!/bin/bash
# Regression tests for the parts corrected in v0.1.20-eu.12. Off-device: loads the shipped libraries,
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

printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
