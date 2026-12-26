#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# operator_report.sh — what the operator's network did, from data the poller already keeps.
#   GET ?range=24h|7d|30d
# Reads the signal history, netlog (netlog.sh), outages.log, qos.json and modem_crashes.json; asks the modem nothing.
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".
# See docs/reference/operator-report.md.

qlog_init "cgi_operator_report"
cgi_headers
cgi_handle_options

HIST_DIR="${QM_SIGHIST_DIR:-/usrdata/qmanager/sighist}"
BUF="${QM_SIGHIST_BUF:-/tmp/qmanager_sighist_buf.csv}"
NETLOG="${NL_FILE:-$HIST_DIR/netlog}"
OUTAGES="${WT_OUTAGES:-/etc/qmanager/outages.log}"
OPEN="${WT_OPEN:-/tmp/qmanager_outage_open}"
QOS="${QOS_STATE:-/etc/qmanager/qos.json}"
CRASHES="${QM_CRASHES:-/etc/qmanager/modem_crashes.json}"
KNOWN="${CG_KNOWN:-/etc/qmanager/cell_guard_known}"

[ "$REQUEST_METHOD" = "GET" ] || { cgi_method_not_allowed; exit 0; }

range="24h"
case "&$QUERY_STRING" in
    *"&range="*) range="${QUERY_STRING#*range=}"; range="${range%%&*}" ;;
esac
case "$range" in
    24h) span=86400 ;;
    7d)  span=604800 ;;
    30d) span=2592000 ;;
    *) cgi_error "invalid_range" "range must be 24h, 7d or 30d"; exit 0 ;;
esac

now=$(date +%s)
start=$((now - span))
first_day=$((start / 86400))

set --
for f in "$HIST_DIR"/d*.csv; do
    [ -e "$f" ] || continue
    d="${f##*/d}"; d="${d%.csv}"
    case "$d" in ''|*[!0-9]*) continue ;; esac
    [ "$d" -ge "$first_day" ] && set -- "$@" "$f"
done
[ -s "$BUF" ] && set -- "$@" "$BUF"
[ "$#" -gt 0 ] || set -- /dev/null

# Local UTC offset in seconds.
off=$(date +%z 2>/dev/null | awk '{ s = substr($0, 1, 1); o = (substr($0, 2, 2) + 0) * 3600 + (substr($0, 4, 2) + 0) * 60; print (s == "-" ? -o : o) }')
known=/dev/null; [ -s "$KNOWN" ] && known="$KNOWN"

# Tagged JSON lines: S = totals, H = one hour of the day, C = one cell.
stats=$(cat "$@" 2>/dev/null | awk -F, -v start="$start" -v now="$now" -v off="${off:-0}" -v kf="$known" '
    function int_(v) { return v ~ /^-?[0-9]+$/ }
    function cell(k, rsrp, sinr, share) {
        cn[k]++; if (!(k in cf)) cf[k] = $1 + 0; cl[k] = $1 + 0
        if (int_(rsrp)) { rs[k] += rsrp; rn[k]++; if (!(k in lo) || rsrp + 0 < lo[k]) lo[k] = rsrp + 0; if (!(k in hi) || rsrp + 0 > hi[k]) hi[k] = rsrp + 0 }
        if (int_(sinr)) { ss[k] += sinr; sn[k]++ }
        if (int_(share)) { hs[k] += share; hn[k]++ }
        if (int_($14) && $14 + 0 >= 5000000) { bn[k]++; bx[k] += $14 }
    }
    # LTE band of a channel number (3GPP 36.101, table 5.7.3-1), as the history writes it.
    function band_of(c,   i) { for (i = 1; i <= nb; i += 3) if (c + 0 >= bt[i] && c + 0 <= bt[i + 1]) return "B" bt[i + 2]; return "" }
    BEGIN {
        nb = split("0 599 1 600 1199 2 1200 1949 3 1950 2399 4 2400 2649 5 2750 3449 7 3450 3799 8 5010 5179 12 5180 5279 13 5280 5379 14 5730 5849 17 5850 5999 18 6000 6149 19 6150 6449 20 8040 8689 25 8690 9039 26 9210 9659 28 9660 9769 29 9770 9869 30 9920 10359 32 36200 36349 34 37750 38249 38 38250 38649 39 38650 39649 40 39650 41589 41 41590 43589 42 43590 45589 43 46790 54539 46 55240 56739 48 66436 67335 66 68586 68935 71", bt, " ")
    }
    function opt(name, sum, n, fmt) { if (n > 0) printf ",\"%s\":" fmt, name, sum / n; else printf ",\"%s\":null", name }
    $1 ~ /^[0-9]+$/ && $1 + 0 >= start + 0 && $1 + 0 <= now + 0 {
        t = $1 + 0; total++
        if (first == "") first = t
        fiveg = ($2 ~ /^5G/)
        if (fiveg) shown++
        # 5G in use: in a busy minute the modem said which carriers held capacity (columns 22 and 23).
        if (int_($22) && int_($23)) {
            if (since == "") since = t
            if (fiveg) {
                if ($22 + 0 > 0) { real++; nrs += $22 } else if ($23 + 0 > 0) placebo++; else unclear++
            }
        }
        # LTE anchor changes, minute to minute; a gap in the history is not a change.
        a = ($5 != "" ? $5 "|" $4 "|" $3 : "")
        if (a != "" && pa != "" && a != pa && t - pt <= 180) moves++
        pa = a; pt = t
        # Latency of the network alone: the newest ping (column 24) of a minute in which the owner was quiet. Rows from
        # before eu.13 have only column 16, an average of up to 10 minutes of pings: there he must have been quiet that
        # long. A busy minute, one without a byte count and a gap all start the wait again.
        if (!int_($14) || !int_($15) || $14 + $15 >= 5000000 || lt0 == "" || t - lt0 > 180) loud = t
        lt0 = t
        ms = ($24 != "") ? $24 : ((NF < 24 && t - loud >= 660) ? $16 : "")
        if (t > loud && ms ~ /^[0-9]+(\.[0-9]+)?$/) { h = int(((t + off) % 86400) / 3600); lt[h] += ms; ln[h]++ }
        if ($5 != "" || $3 != "") cell("L|" $5 "|" $4 "|" $3, $6, $8, $23)
        if ($10 != "" || $9 != "") cell("N|" (($5 == "" && $3 == "") ? "" : $5) "|" $10 "|" $9, $11, $12, $22)
    }
    END {
        printf "S {\"minutes\":%d,\"first\":%s,\"shown\":%d,\"real\":%d,\"lte_only\":%d,\"unclear\":%d,\"measured_since\":%s,\"nr_share\":%s,\"anchor_changes\":%d}\n", \
            total, (first == "" ? "null" : first), shown, real, placebo, unclear, (since == "" ? "null" : since), (real > 0 ? sprintf("%.0f", nrs / real) : "null"), moves
        for (h = 0; h < 24; h++) if (ln[h] >= 10) printf "H {\"h\":%d,\"ms\":%.1f,\"n\":%d}\n", h, lt[h] / ln[h], ln[h]
        # Known LTE cells: R|CID|TAC|PCI|ARFCN|first seen|bandwidth index; the eNB is the cell id without its last 8 bits.
        # Two known cells behind one key cannot be told apart in the history: no settings rather than wrong ones.
        while ((getline line < kf) > 0) {
            split(line, q, "|")
            if (q[1] == "L" && q[2] ~ /^[0-9]+$/) {
                k = int(q[2] / 256) "|" q[4] "|" band_of(q[5])
                if (k in kt) { twin[k] = 1; continue }
                kt[k] = q[3]; ka[k] = q[5]; ks[k] = q[6]; kb[k] = q[7]
            }
        }
        close(kf)
        for (k in cn) {
            split(k, p, "|")
            printf "C {\"radio\":\"%s\",\"enb\":\"%s\",\"pci\":\"%s\",\"band\":\"%s\",\"minutes\":%d,\"last\":%d", p[1], p[2], p[3], p[4], cn[k], cl[k]
            opt("rsrp", rs[k], rn[k], "%.0f"); opt("sinr", ss[k], sn[k], "%.0f"); opt("share", hs[k], hn[k], "%.0f")
            opt("busy_mbps", bx[k] * 8 / 60000000, bn[k], "%.1f")
            printf ",\"rsrp_min\":%s,\"rsrp_max\":%s", ((k in lo) ? lo[k] : "null"), ((k in hi) ? hi[k] : "null")
            i = p[2] "|" p[3] "|" p[4]
            u = (p[1] == "L" && (i in kt) && !(i in twin))
            printf ",\"tac\":%s,\"channel\":%s,\"first_seen\":%s,\"bw\":%s}\n", \
                (u && kt[i] ~ /^[0-9]+$/ ? kt[i] + 0 : "null"), (u && ka[i] ~ /^[0-9]+$/ ? ka[i] + 0 : "null"), \
                (u && ks[i] ~ /^[0-9]+$/ && ks[i] + 0 > 1700000000 ? ks[i] + 0 : "null"), (u && kb[i] ~ /^[0-5]$/ ? kb[i] + 0 : "null")
        }
    }' | jq -R -s -c '[split("\n")[] | select(length > 2) | {k: .[0:1], v: (.[2:] | fromjson? // null)} | select(.v != null)]
        | {s: (map(select(.k == "S") | .v) | first), h: map(select(.k == "H") | .v),
           c: (map(select(.k == "C") | .v) | sort_by(-.minutes) | .[0:12])}' 2>/dev/null)
[ -n "$stats" ] || stats=null

# Outages in the period, clipped to it, the open one included.
open_since=""
[ -s "$OPEN" ] && read -r open_since _rest < "$OPEN"
case "$open_since" in ''|*[!0-9]*) open_since="" ;; esac
outages=$({ [ -s "$OUTAGES" ] && cat "$OUTAGES"; [ -n "$open_since" ] && printf '%s %s\n' "$open_since" "$now"; } | awk -v s="$start" -v e="$now" '
    $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ && $2 + 0 > $1 + 0 && $2 + 0 > s + 0 && $1 + 0 < e + 0 {
        a = $1 + 0; b = $2 + 0; if (a < s + 0) a = s + 0; if (b > e + 0) b = e + 0; n++; d += b - a }
    END { printf "{\"count\":%d,\"down_s\":%d}", n, d }')

# No jq regex functions (test, sub, ...): the modem's jq is built without them.
log='[]'
[ -s "$NETLOG" ] && log=$(jq -R -s -c --argjson s "$start" --argjson e "$now" '[split("\n")[] | split("|")
    | select(length >= 3) | {at: (.[0] | tonumber? // null), kind: .[1], f: .[2:]} | select(.at != null)
    | select(.at >= $s and .at <= $e and (.f[1] != "first"))]' "$NETLOG" 2>/dev/null)
[ -n "$log" ] || log='[]'
log_since=null
[ -s "$NETLOG" ] && log_since=$(awk -F'|' '$1 ~ /^[0-9]+$/ { print $1; exit }' "$NETLOG" 2>/dev/null)
case "$log_since" in ''|*[!0-9]*) log_since=null ;; esac
qos='[]'
[ -s "$QOS" ] && qos=$(jq -c --argjson s "$start" '[.history[]? | select((.at | type) == "number" and .at >= $s)
    | {at, kind: "qos", core, changed, from, to}]' "$QOS" 2>/dev/null)
[ -n "$qos" ] || qos='[]'
radio='[]'
[ -s "$CRASHES" ] && radio=$(jq -c --argjson s "$start" '[.[]? | select((.ts | type) == "number" and .ts >= $s) | {at: .ts, kind: "radio"}]' "$CRASHES" 2>/dev/null)
[ -n "$radio" ] || radio='[]'

# A source the owner switched off records nothing: the page says "off" there instead of 0.
is_on() { [ -s "$1" ] && [ "$(jq -r "$2 == false" "$1" 2>/dev/null)" = true ] && { echo false; return 0; }; echo true; }
on_hist=$(is_on "${QM_INSIGHTS_CONFIG:-/etc/qmanager/insights.json}" .history.enabled)
on_ip=$(is_on "${WT_CONFIG:-/etc/qmanager/watch.json}" .public_ip.enabled)
on_cells=$(is_on "${CG_CONFIG:-/etc/qmanager/cell_guard.json}" .enabled)

# Lists go through stdin: one command-line argument is limited to 128 KB.
printf '%s\n' "$stats" "$outages" "$log" "$qos" "$radio" | jq -s -c --arg r "$range" --argjson now "$now" --argjson start "$start" --argjson ls "$log_since" \
    --argjson oh "$on_hist" --argjson oi "$on_ip" --argjson oc "$on_cells" '
    .[0] as $st | .[1] as $o | .[2] as $l | .[3] as $q | .[4] as $x
    | (($st.h // []) | map(.ms) | sort) as $ms
    # Slow hour: at least half as slow again as the middle hour, and by 10 ms or more. Needs 6 hours to compare.
    | (if ($ms | length) >= 6 then $ms[(($ms | length) - 1) / 2 | floor] else null end) as $mid
    | def n($k): [$l[] | select(.kind == $k)] | length;
    {success: true, range: $r, now: $now, start: $start, log_since: $ls,
     sources: {history: $oh, ip: $oi, cells: $oc},
     stats: ($st.s // null), outages: $o,
     latency: {median_ms: $mid, hours: (($st.h // []) | map(. + {slow: ($mid != null and .ms >= $mid * 1.5 and .ms - $mid >= 10)}))},
     counts: {qos: ($q | length), ip: n("ip"), cell: n("cell"), guard: n("guard"), boot: n("boot"), qm: n("qm"), radio: ($x | length)},
     cells: ($st.c // []),
     events: ((($l | map(if .kind == "ip" or .kind == "boot" or .kind == "qm" then {at, kind} else . end)) + $q + $x) | sort_by(-.at) | .[0:40])}'
