#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# operator_view.sh — what the operator can work out about your position from the serving cell, its timing
# advance and the neighbours. GET only, on demand; see docs/reference/operator-view.md.

qlog_init "cgi_operator_view"
cgi_headers
cgi_handle_options
[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

ST="${OV_STATUS:-/tmp/qmanager_status.json}"
CONF="${QM_TOWER_CONF:-/etc/qmanager/tower_map.json}"
DB_DIR="${QM_TOWER_DB_DIR:-/etc/qmanager/towers}"
KNOWN="${OV_KNOWN:-/etc/qmanager/cell_guard_known}"
SCAN="${OV_SCAN:-$DB_DIR/last_scan.json}"
GNSS="${OV_GNSS:-/tmp/qmanager_gnss.json}"
UPTIME="${OV_UPTIME:-/proc/uptime}"

[ -s "$ST" ] && jq -e . "$ST" >/dev/null 2>&1 || { cgi_error "no_status" "The modem has not reported yet"; exit 0; }

# The SIM's own network from its IMSI, for when the modem does not name the serving one; as the tower database and Cell Guard key it: 3-digit MNC for the listed MCCs.
imsi=$(jq -r '.device.imsi // "" | tostring' "$ST" 2>/dev/null)
mcc=""; mode=two; mnc2=""; mnc3=""
case "$imsi" in
    ''|*[!0-9]*) ;;
    ??????*)
        mcc=$(printf '%s' "$imsi" | cut -c1-3)
        mnc2=$(printf '%s' "$imsi" | cut -c4-5 | sed 's/^0*//'); [ -n "$mnc2" ] || mnc2=0
        mnc3=$(printf '%s' "$imsi" | cut -c4-6 | sed 's/^0*//'); [ -n "$mnc3" ] || mnc3=0
        case "$mcc" in
            302|310|311|312|313|314|315|316|334|338|342|344|346|348|354|356|358|360|365|376|708|722|732|750) mode=three ;;
            405) mode=both ;;
        esac
        ;;
esac

# The serving network counts, not the SIM's: abroad, and beside another network of the same country.
smcc=$(jq -r '.network.mcc // "" | tostring' "$ST" 2>/dev/null)
case "$smcc" in
    [2-7][0-9][0-9])
        smnc=$(jq -r '.network.mnc // "" | tostring' "$ST" 2>/dev/null)
        case "$smnc" in [0-9]|[0-9][0-9]|[0-9][0-9][0-9])
            mcc="$smcc"; mode=two; mnc2=$(printf '%s' "$smnc" | sed 's/^0*//'); [ -n "$mnc2" ] || mnc2=0 ;;
        esac ;;
esac

radio=$(jq -r 'if .network.type == "5G-SA" and (.nr.cell_id | type) == "number" then "N" else "L" end' "$ST" 2>/dev/null)

# Timing advance, LTE only: the poller's reading, else one live read. 1..1282 is the valid range.
ta=$(jq -r '.lte.ta | if type == "number" then floor else "" end' "$ST" 2>/dev/null)
if [ "$radio" = "L" ]; then
    case "$ta" in ''|*[!0-9]*)
        raw=$(qcmd 'AT+QNWCFG="lte_time_advance"' 2>/dev/null | tr -d '\r')
        ta=$(printf '%s\n' "$raw" | awk -F, 'index($0, "+QNWCFG:") == 1 && index($0, "lte_time_advance") && NF >= 3 { gsub(/[ "]/, "", $3); print $3; exit }')
        ;;
    esac
else
    ta=""
fi
case "$ta" in ''|*[!0-9]*) ta=null ;; *) { [ "$ta" -ge 1 ] && [ "$ta" -le 1282 ]; } 2>/dev/null || ta=null ;; esac

# Measured LTE neighbours (PCI, EARFCN, RSRP).
nbraw=""
[ "$radio" = "L" ] && nbraw=$(qcmd 'AT+QENG="neighbourcell"' 2>/dev/null | tr -d '\r')

# Ground truth: a GPS fix under a minute old, else the saved home position.
truth=null
if [ -s "$GNSS" ]; then
    read -r up _ < "$UPTIME" 2>/dev/null; up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) up=0 ;; esac
    g=$(jq -c --argjson up "$up" 'select((.fix == "2d" or .fix == "3d") and (.lat | type) == "number" and (.lon | type) == "number"
        and (.updated | type) == "number" and ($up - .updated) >= 0 and ($up - .updated) <= 60) | {lat, lon, source: "gps"}' "$GNSS" 2>/dev/null)
    [ -n "$g" ] && truth="$g"
fi
if [ "$truth" = null ] && [ -f "$CONF" ]; then
    h=$(jq -c '.home | select(type == "object" and (.lat | type) == "number" and (.lon | type) == "number") | {lat, lon, source: "home"}' "$CONF" 2>/dev/null)
    [ -n "$h" ] && truth="$h"
fi

# The index and the sweep files are large: pass them as files, never as arguments.
idx=/dev/null; [ -n "$mcc" ] && [ -s "$DB_DIR/$mcc.json" ] && idx="$DB_DIR/$mcc.json"
conf=/dev/null; [ -s "$CONF" ] && conf="$CONF"
scan=/dev/null; [ -s "$SCAN" ] && scan="$SCAN"
known=/dev/null; [ -s "$KNOWN" ] && known="$KNOWN"

jq -n -c --slurpfile st "$ST" --slurpfile conf "$conf" --slurpfile idx "$idx" --slurpfile scan "$scan" --rawfile known "$known" \
    --arg nbraw "$nbraw" --arg mcc "$mcc" --arg mnc2 "$mnc2" --arg mnc3 "$mnc3" --arg mode "$mode" \
    --argjson ta "$ta" --argjson truth "$truth" '
def rad: . * 3.14159265358979 / 180;
def hav($a; $b):
    (($b.lat - $a.lat) | rad / 2 | sin) as $sa | (($b.lon - $a.lon) | rad / 2 | sin) as $so
    | ($sa * $sa + (($a.lat | rad) | cos) * (($b.lat | rad) | cos) * $so * $so) as $h
    | 2 * 6371008.8 * ([$h, 1] | min | sqrt | asin);
def r6: . * 1000000 | round / 1000000;

($st[0]) as $s
| (if $mcc == "" then null else ($mcc | tonumber) end) as $mccn
| (if $mcc == "" then []
   elif $mode == "both" then [($mnc2 | tonumber), ($mnc3 | tonumber)]
   elif $mode == "three" then [($mnc3 | tonumber)]
   else [($mnc2 | tonumber)] end) as $sim
| (if $s.network.mcc == $mcc and ($s.network.mnc | type) == "string" then [($s.network.mnc | tonumber)] else $sim end) as $mncs
| (($conf[0] // {}).overrides // {}) as $ov
# 5G rows of the first index version are sums over a guessed station number: not used.
| (($idx[0] // {}).v // 1) as $iv
| (reduce (($idx[0] // {}).towers // [] | .[] | select(.r != "N" or $iv >= 2)) as $t ({};
      .["\($t.r)|\($t.m)|\($t.e)"] = {lat: $t.la, lon: $t.lo, g: ($t.g // 0)})) as $tix
# A tower position: the user correction first, then the database. A 5G cell is looked up by its whole number; a correction
# saved before v0.1.20-eu.19 under the guessed station number still counts for its cells.
| def tower($r; $enb):
    ([$mncs[] as $m | ($ov["\($mccn)-\($m)-\($r)-\($enb)"] // $ov["\($mccn)-\($m)-\($enb)"]
          // (if $r == "N" then $ov["\($mccn)-\($m)-N-\($enb / 16384 | floor)"] // $ov["\($mccn)-\($m)-\($enb / 16384 | floor)"] else null end)) as $o
        | select($o != null and ($o.lat | type) == "number" and ($o.lon | type) == "number")
        | {lat: $o.lat, lon: $o.lon, g: 0, source: "correction"}] | .[0]) as $c
    | if $c != null then $c
      else ([$mncs[] as $m | $tix["\($r)|\($m)|\($enb)"] | select(. != null) | . + {source: "database"}] | .[0]) end;
(if ($s.network.type == "5G-SA") and (($s.nr.cell_id | type) == "number")
 then {r: "N", cell: $s.nr.cell_id, enb: $s.nr.cell_id, pci: $s.nr.pci, ch: $s.nr.arfcn}
 elif ($s.lte.cell_id | type) == "number"
 then {r: "L", cell: $s.lte.cell_id, enb: $s.lte.enodeb_id, pci: $s.lte.pci, ch: $s.lte.earfcn}
 else null end) as $sv
| if $sv == null then {success: false, error: "no_serving_cell", detail: "The modem has no serving cell yet"} else
  (if $sv.enb == null or $mccn == null then null else tower($sv.r; $sv.enb) end) as $svt
  | (if $ta == null then null else {min: ([0, ($ta * 78.125 - 78)] | max | round), max: ($ta * 78.125 + 78 | round)} end) as $ring
  # Neighbours as measured now.
  | ([$nbraw | split("\n")[] | select(startswith("+QENG:") and (contains("neighbourcell intra") or contains("neighbourcell inter")))
      | split(",") | select(length >= 6)
      | {earfcn: (try (.[2] | tonumber) catch null), pci: (try (.[3] | tonumber) catch null), rsrp: (try (.[5] | tonumber) catch null)}
      | select(.earfcn != null and .pci != null)]
     | group_by([.pci, .earfcn]) | map(sort_by(-(.rsrp // -200)) | .[0]) | sort_by(-(.rsrp // -200)) | .[0:16]) as $nb
  # Where each (PCI, EARFCN) was seen: Cell Guard serving-cell ledger (R|CID|TAC|PCI|EARFCN|first_seen) and the last Cell Scanner sweep.
  | ([($known | split("\n")[] | select(length > 0) | split("|"))
      | select(length >= 5 and .[0] == "L")
      | {cid: (try (.[1] | tonumber) catch null), pci: (try (.[3] | tonumber) catch null), ch: (try (.[4] | tonumber) catch null)}
      | select(.cid != null and .pci != null and .ch != null)]
     + [($scan[0].cells // [])[] | select(.networkType == "LTE" and .mcc == $mccn and (.mnc as $mm | any($mncs[]; . == $mm)) and (.cellID | type) == "number" and .cellID > 0)
        | {cid: .cellID, pci: .pci, ch: .earfcn}]) as $cands
  | ([$nb[] | . as $n
      | (if $svt == null then null else
          ([$cands[] | select(.pci == $n.pci and .ch == $n.earfcn)
            | ((.cid / 256) | floor) as $e | tower("L"; $e) as $t | select($t != null)
            | {lat: $t.lat, lon: $t.lon, source: $t.source, dist: hav($svt; $t)}
            | select(.dist <= 10000)] | sort_by(.dist) | .[0]) end) as $m
      | {pci: $n.pci, earfcn: $n.earfcn, rsrp: $n.rsrp, hit: $m}]) as $matched
  # Other sites only: a sector of the serving site points nowhere.
  | ([$matched[] | .hit | select(. != null and .dist > 100) | {lat, lon}] | unique) as $others
  | (if ($others | length) == 0 then null
     else {lat: (([$others[].lat] | add) / ($others | length)), lon: (([$others[].lon] | add) / ($others | length))} end) as $centroid
  | ($sv.cell) as $cell
  | (if $svt == null then null
     elif $ta != null and $centroid != null then
        (111194.9266) as $m1
        | ((($centroid.lon - $svt.lon) * (($svt.lat | rad) | cos) * $m1)) as $x
        | (($centroid.lat - $svt.lat) * $m1) as $y
        | (($x * $x + $y * $y) | sqrt) as $d
        | if $d < 1 then {lat: $svt.lat, lon: $svt.lon, radius_m: $ring.max, method: "ta_ring"}
          else ($ta * 78.125) as $rr
            | {lat: ($svt.lat + ($rr * $y / $d) / $m1 | r6),
               lon: ($svt.lon + ($rr * $x / $d) / ($m1 * (($svt.lat | rad) | cos)) | r6),
               radius_m: $ring.max, method: "ta_ring+neighbours"} end
     elif $ta != null then {lat: $svt.lat, lon: $svt.lon, radius_m: $ring.max, method: "ta_ring"}
     else {lat: $svt.lat, lon: $svt.lon,
           radius_m: (if ($svt.g // 0) > 0 then ([$svt.g, 30000] | min) else 2000 end), method: "tower_only"} end) as $est
  | {success: true,
     serving: {cell: $cell, pci: $sv.pci, earfcn: $sv.ch,
               tower: (if $svt == null then null else {lat: $svt.lat, lon: $svt.lon, source: $svt.source} end),
               ta: $ta, ring_m: $ring},
     neighbours: [$matched[] | {pci, earfcn, rsrp, tower: (if .hit == null then null else {lat: .hit.lat, lon: .hit.lon, source: .hit.source} end)}],
     estimate: $est,
     truth: $truth,
     error_m: (if $est == null or $truth == null then null else (hav($est; $truth) | round) end)}
  end' 2>/dev/null || cgi_error "failed" "Could not read the serving cell"
