#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# signal_history.sh — long-term signal history (written by insights.sh in the poller).
#   GET ?range=24h|7d|30d  -> bucketed series + per-cell statistics for the band advisor
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".
# "weather" (insights.json weather=true): hourly samples plus wet-vs-dry impact; see docs/reference/weather.md.

qlog_init "cgi_signal_history"
cgi_headers
cgi_handle_options

HIST_DIR="${QM_SIGHIST_DIR:-/usrdata/qmanager/sighist}"
BUF="${QM_SIGHIST_BUF:-/tmp/qmanager_sighist_buf.csv}"
WX_CSV="${QM_WEATHER_CSV:-$HIST_DIR/weather.csv}"
INS_CONF="${QM_INSIGHTS_CONFIG:-/etc/qmanager/insights.json}"
TOWER_CONF="${QM_TOWER_CONFIG:-/etc/qmanager/tower_map.json}"

[ "$REQUEST_METHOD" = "GET" ] || { cgi_method_not_allowed; exit 0; }

range="24h"
case "&$QUERY_STRING" in
    *"&range="*) range="${QUERY_STRING#*range=}"; range="${range%%&*}" ;;
esac
case "$range" in
    24h) span=86400;   bucket=600 ;;
    7d)  span=604800;  bucket=3600 ;;
    30d) span=2592000; bucket=14400 ;;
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

days_stored=0; bytes_stored=0
for f in "$HIST_DIR"/d*.csv; do
    [ -e "$f" ] || continue
    days_stored=$((days_stored + 1))
    sz=$(wc -c < "$f" 2>/dev/null); case "$sz" in ''|*[!0-9]*) sz=0 ;; esac
    bytes_stored=$((bytes_stored + sz))
done

# Weather overlay. Status: off (setting), no_location (no home on the Tower Map), ok.
wx_enabled=false; wx_status=off; wx_points='[]'; wx_impact=null
if [ -f "$INS_CONF" ] && [ "$(jq -r '.weather == true' "$INS_CONF" 2>/dev/null)" = true ]; then
    wx_enabled=true; wx_status=no_location
    [ -f "$TOWER_CONF" ] && [ "$(jq -r '(.home.lat | type) == "number" and (.home.lon | type) == "number"' "$TOWER_CONF" 2>/dev/null)" = true ] && wx_status=ok
fi
if [ "$wx_status" = ok ] && [ -s "$WX_CSV" ]; then
    wx_points=$(awk -F, -v start="$start" -v now="$now" '
        function dec(v) { return v ~ /^-?[0-9]+(\.[0-9]+)?$/ }
        function put(k, v) { if (dec(v)) printf ",\"%s\":%s", k, v + 0; else printf ",\"%s\":null", k }
        $1 ~ /^[0-9]+$/ && $1 + 0 >= start + 0 && $1 + 0 <= now + 0 {
            printf "{\"t\":%s000", $1
            put("temp", $2); put("hum", $3); put("precip", $4); put("rain", $5); put("snow", $6); put("cloud", $7); put("wind", $8)
            printf "}\n"
        }' "$WX_CSV" | jq -s -c '.' 2>/dev/null)
    [ -n "$wx_points" ] || wx_points='[]'
    # Wet = nearest weather sample within 60 min has precip >= 0.2 mm; SINR is LTE (else NR), download counts busy minutes (>= 5 MB).
    [ "$#" -gt 0 ] && wx_impact=$(cat "$@" 2>/dev/null | awk -F, -v start="$start" -v wf="$WX_CSV" '
        function num(v) { return v ~ /^-?[0-9]+$/ }
        BEGIN {
            n = 0
            while ((getline line < wf) > 0) {
                split(line, a, ",")
                if (a[1] ~ /^[0-9]+$/ && a[4] ~ /^[0-9]+(\.[0-9]+)?$/) { n++; wt[n] = a[1] + 0; wp[n] = a[4] + 0 }
            }
            close(wf)
        }
        n > 0 && $1 ~ /^[0-9]+$/ && $1 + 0 >= start + 0 {
            t = $1 + 0
            lo = 1; hi = n
            while (lo < hi) { mid = int((lo + hi) / 2); if (wt[mid] < t) lo = mid + 1; else hi = mid }
            best = lo
            if (lo > 1 && t - wt[lo - 1] <= wt[lo] - t) best = lo - 1
            d = t - wt[best]; if (d < 0) d = -d
            if (d > 3600) next
            c = (wp[best] >= 0.2) ? "w" : "d"
            mins[c]++
            sv = ""
            if (num($8)) sv = $8; else if (num($12)) sv = $12
            if (sv != "") { ss[c] += sv; sn[c]++ }
            if (num($14) && $14 + 0 >= 5000000) { bs[c] += $14; bn[c]++ }
        }
        END {
            if (mins["w"] < 180) { print "null"; exit }
            printf "{\"wet_hours\":%d,\"dry_hours\":%d", int(mins["w"] / 60 + 0.5), int(mins["d"] / 60 + 0.5)
            if (sn["w"]) printf ",\"sinr_wet\":%.1f", ss["w"] / sn["w"]; else printf ",\"sinr_wet\":null"
            if (sn["d"]) printf ",\"sinr_dry\":%.1f", ss["d"] / sn["d"]; else printf ",\"sinr_dry\":null"
            if (bn["w"]) printf ",\"dl_wet_mbps\":%.2f", bs["w"] * 8 / (bn["w"] * 60) / 1000000; else printf ",\"dl_wet_mbps\":null"
            if (bn["d"]) printf ",\"dl_dry_mbps\":%.2f", bs["d"] * 8 / (bn["d"] * 60) / 1000000; else printf ",\"dl_dry_mbps\":null"
            printf "}\n"
        }' | jq -c '.' 2>/dev/null)
    [ -n "$wx_impact" ] || wx_impact=null
fi
# Lists go through stdin: one command-line argument is limited to 128 KB, less than a long history.
weather=$(printf '%s\n%s\n' "$wx_points" "$wx_impact" | jq -s -c --argjson e "$wx_enabled" --arg s "$wx_status" \
    '{enabled: $e, status: $s, points: .[0], impact: .[1]}')
[ -n "$weather" ] || weather='{"enabled":false,"status":"off","points":[],"impact":null}'

if [ "$#" -eq 0 ]; then
    printf '%s\n' "$weather" | jq --arg r "$range" --argjson b "$bucket" --argjson d "$days_stored" \
        '{success: true, range: $r, bucket_s: $b, points: [], cells: [], minutes: 0, days_stored: $d, bytes_stored: 0, hours: [], weather: .}'
    exit 0
fi

# Local UTC offset in seconds, for the speed-by-hour-of-day table.
tzo=$(date +%z 2>/dev/null); case "$tzo" in [+-][0-9][0-9][0-9][0-9]) ;; *) tzo=+0000 ;; esac
tzh=$(printf '%s' "$tzo" | cut -c2-3); tzm=$(printf '%s' "$tzo" | cut -c4-5)
tzs=$(( ${tzh#0} * 3600 + ${tzm#0} * 60 ))
case "$tzo" in -*) tzs=$((0 - tzs)) ;; esac
out=$(cat "$@" 2>/dev/null | awk -F, -v start="$start" -v bs="$bucket" -v tzs="$tzs" '
    function num(v) { return v != "" && v ~ /^-?[0-9]+$/ }
    function dec(v) { return v != "" && v ~ /^[0-9]+(\.[0-9]+)?$/ }
    $1 ~ /^[0-9]+$/ && $1 + 0 >= start + 0 {
        total++
        b = int($1 / bs) * bs
        cnt[b]++
        if (num($6)) { lr[b] += $6; nlr[b]++ }
        if (num($8)) { ls[b] += $8; nls[b]++ }
        if (num($11)) { nr[b] += $11; nnr[b]++ }
        if (num($12)) { ns[b] += $12; nns[b]++ }
        if (num($13)) { tp[b] += $13; ntp[b]++; if (!(b in tmax) || $13 + 0 > tmax[b]) tmax[b] = $13 + 0 }
        if (num($14)) { rx[b] += $14; nrx[b]++ }
        if (num($15)) { tx[b] += $15 }
        if (dec($16)) { lat[b] += $16; nlat[b]++ }
        if (dec($17)) { los[b] += $17; nlos[b]++ }
        if (num($18)) { cpu[b] += $18; ncpu[b]++ }
        if (num($19)) { if (!(b in mem) || $19 + 0 < mem[b]) mem[b] = $19 + 0 }

        # 5G SA has no LTE anchor: the cell is the NR one, and its RSRP is the NR one.
        sa = ($3 == "" && $5 == "" && ($9 != "" || $10 != ""))
        if (sa || $5 != "" || $3 != "") {
            k = $2 "|" $3 "|" (sa ? $10 : $4) "|" $5 "|" $9
            cn[k]++
            v = sa ? $11 : $6
            if (num(v)) { crs[k] += v; ncrs[k]++ }
            if (num($7)) { crq[k] += $7; ncrq[k]++ }
            if (num($8)) { csi[k] += $8; ncsi[k]++ }
            if (num($12)) { cns[k] += $12; ncns[k]++ }
            if (num($14) && $14 + 0 >= 5000000) { busy[k]++; brx[k] += $14; hr = int((($1 + tzs) % 86400) / 3600); hb[hr]++; hx[hr] += $14; if (num($20)) { hs[hr] += $20; hn[hr]++ } if (num($21)) { hm[hr] += $21; hk[hr]++ } }
            if (num($14) && $14 + 0 > cmax[k]) cmax[k] = $14 + 0
            if ($1 + 0 > clast[k]) clast[k] = $1 + 0
        }
    }
    END {
        for (b in cnt) {
            printf "P %d {\"t\":%d", b, b
            if (nlr[b]) printf ",\"lrsrp\":%.1f", lr[b] / nlr[b]
            if (nls[b]) printf ",\"lsinr\":%.1f", ls[b] / nls[b]
            if (nnr[b]) printf ",\"nrsrp\":%.1f", nr[b] / nnr[b]
            if (nns[b]) printf ",\"nsinr\":%.1f", ns[b] / nns[b]
            if (ntp[b]) printf ",\"temp\":%.1f,\"temp_max\":%d", tp[b] / ntp[b], tmax[b]
            if (nrx[b]) printf ",\"dl_mbps\":%.2f,\"ul_mbps\":%.2f", rx[b] * 8 / (nrx[b] * 60) / 1000000, tx[b] * 8 / (nrx[b] * 60) / 1000000
            if (nlat[b]) printf ",\"latency_ms\":%.1f", lat[b] / nlat[b]
            if (nlos[b]) printf ",\"loss_pct\":%.1f", los[b] / nlos[b]
            if (ncpu[b]) printf ",\"cpu_pct\":%.0f", cpu[b] / ncpu[b]
            if (b in mem) printf ",\"mem_free_mb\":%d", mem[b]
            printf ",\"rx_bytes\":%.0f,\"tx_bytes\":%.0f}\n", rx[b], tx[b]
        }
        for (k in cn) {
            split(k, f, "|")
            printf "C {\"net\":\"%s\",\"lband\":\"%s\",\"pci\":\"%s\",\"enb\":\"%s\",\"nband\":\"%s\",\"minutes\":%d,\"last\":%d", f[1], f[2], f[3], f[4], f[5], cn[k], clast[k]
            if (ncrs[k]) printf ",\"rsrp\":%.1f", crs[k] / ncrs[k]
            if (ncrq[k]) printf ",\"rsrq\":%.1f", crq[k] / ncrq[k]
            if (ncsi[k]) printf ",\"sinr\":%.1f", csi[k] / ncsi[k]
            if (ncns[k]) printf ",\"nr_sinr\":%.1f", cns[k] / ncns[k]
            if (busy[k]) printf ",\"busy_minutes\":%d,\"busy_dl_mbps\":%.2f", busy[k], brx[k] * 8 / (busy[k] * 60) / 1000000
            printf ",\"peak_dl_mbps\":%.2f}\n", cmax[k] * 8 / 60 / 1000000
        }
        for (hr = 0; hr < 24; hr++) if (hb[hr]) {
            printf "H {\"h\":%d,\"busy_minutes\":%d,\"avg_dl_mbps\":%.2f", hr, hb[hr], hx[hr] * 8 / (hb[hr] * 60) / 1000000
            if (hn[hr]) printf ",\"avg_share_pct\":%.0f", hs[hr] / hn[hr]
            if (hk[hr]) printf ",\"avg_mcs\":%.1f", hm[hr] / hk[hr]
            printf "}\n"
        }
        printf "T %d\n", total
    }')

points=$(printf '%s\n' "$out" | grep '^P ' | sort -n -k2 | cut -d' ' -f3- | jq -s -c '.' 2>/dev/null)
cells=$(printf '%s\n' "$out" | grep '^C ' | cut -d' ' -f2- | jq -s -c 'sort_by(-.minutes)' 2>/dev/null)
minutes=$(printf '%s\n' "$out" | sed -n 's/^T //p')
hours=$(printf '%s\n' "$out" | grep '^H ' | cut -d' ' -f2- | jq -s -c '.' 2>/dev/null); [ -n "$hours" ] || hours='[]'
[ -n "$points" ] || points='[]'
[ -n "$cells" ] || cells='[]'
case "$minutes" in ''|*[!0-9]*) minutes=0 ;; esac

printf '%s\n' "$points" "$cells" "$hours" "$weather" | jq -s --arg r "$range" --argjson b "$bucket" \
    --argjson m "$minutes" --argjson d "$days_stored" --argjson bytes "$bytes_stored" \
    '{success: true, range: $r, bucket_s: $b, points: .[0], cells: .[1], minutes: $m, days_stored: $d, bytes_stored: $bytes, hours: .[2], weather: .[3]}'
