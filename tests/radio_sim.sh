#!/bin/bash
# Drives scripts/usr/lib/qmanager/radio_events.sh through made-up time, for tests/regression.sh. Source it after setting D (an empty folder).
RE_BUF=$D/buf RE_STATE=$D/state RE_OUTAGE=$D/outage RE_TOUCH=$D/touch RE_DIR=$D/radio RE_SCAN=$D/scan.json RE_SCAN_MARK=$D/mark RE_FAILOVER_FLAG=$D/fo RE_LIB=$PWD/scripts/usr/lib/qmanager
RE_MIN_FREE_KB=0; MODE=AUTO; NSAB=1:78; LTEB=1:3:7:20
qlog_warn() { echo "WARN $*"; }; append_event() { echo "EVENT $*" >> $D/events; }
qcmd() { printf '+QNWPREFCFG: "mode_pref",%s\r\n+QNWPREFCFG: "nr5g_disable_mode",0\r\n+QNWPREFCFG: "lte_band",%s\r\n+QNWPREFCFG: "nsa_nr5g_band",%s\r\n+QNWPREFCFG: "nr5g_band",78\r\nOK\r\n' $MODE $LTEB $NSAB; }
. $RE_LIB/radio_events.sh
UP=${UP:-5000}; EP=${EP:-1798700000}; _in_hist_enabled=true; _in_hist_days=30; modem_reachable=true; boot_iccid=1; RX=0; du_lifetime_rx=0; CQ_LAST_TARGET=8.8.8.8; CQ_LAT_MS=250
serving_mcc=246 serving_mnc=01; service_status=connected
lte() { network_type=LTE lte_state=connected lte_cell_id=$1 lte_band=$2 lte_earfcn=${3:-1300} nr_band="" nr_arfcn="" nr_pci=""; }
nsa() { lte $1 $2 $3; network_type=5G-NSA nr_band=${4:-N78} nr_arfcn=${5:-640000} nr_pci=${6:-33}; }
sa() { network_type=5G-SA lte_state=inactive nr_cell_id=$1 nr_band=$2 nr_arfcn=$3 lte_cell_id="" lte_band=""; }
# go <seconds> [step] [ms|x per ping] [rx per second] : cycles with a ping each 5 s and a cell reading every cycle (AT=n: every n s)
AT=0; LASTAT=0; PNEXT=0
go() { local end=$((UP + $1)) st=${2:-3} r=${3:-40} b=${4:-0}
  while [ $UP -lt $end ]; do UP=$((UP + st)); EP=$((EP + st)); _MONO_TOP=$UP; SECONDS=$EP; RX=$((RX + b * st)); du_lifetime_rx=$RX
    if [ $UP -ge $PNEXT ]; then CQ_STALE=0 CQ_MONO=$((UP - 1)) CQ_TIMESTAMP=$((EP - 1)) CQ_RTT_MS=$r; [ $r = x ] && CQ_RTT_MS=null; PNEXT=$((UP + 5)); fi
    _QENG_OK=0; _QCAINFO_OK=0; if [ $((UP - LASTAT)) -ge $AT ] || [ "$_re_want_at" = 1 ]; then _QENG_OK=1; [ -n "$CA" ] && { _QCAINFO_OK=1; t2_carrier_components=$CA; }; LASTAT=$UP; fi
    radio_events_tick; done; }
raw() { grep -v ^H "$RE_BUF" 2>/dev/null; }
all() { cat $RE_DIR/r*.csv $RE_BUF 2>/dev/null | grep "^$1"; }
# One stored fact: <days ago> <kind> <subject> <value> [sessions] [context]
fact() { local t=$((NOW - $1 * 86400)) f; f=$RE_DIR/r$((t / 86400)).csv; [ -f $f ] || echo "H,1,x$1" > $f; echo "F,$((t / 21600 * 6)),${6:-C},$2,$3,$4,${5:-1},$t,$t" >> $f; }
detect() { rm -f $D/events; _re_now=$NOW; _re_detect; cut -d' ' -f2- $D/events 2>/dev/null; }
