#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# link_check.sh — live link snapshot for the Link Check page: carriers, per-antenna signal, MIMO layers.
# GET ?full=1 adds the AMBR cap and the speed-related radio settings. See docs/reference/link-check.md.

qlog_init "cgi_link_check"
cgi_headers
cgi_handle_options
[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

# 5G path loss, a report the modem keeps off by default (0). Only for firmware whose reply was seen: RM520N-EU
# RM520NEUDAR03A11M4G on NSA answers +QNWCFG: "nr5g_pathloss",1,106. Asked only while 5G is up, as nr5g_* reads outside
# it have crashed this modem. PL_FILE holds "<uptime> <dB or ->": one answer serves every page open within 2 s, and the
# poller (pathloss_off_tick) switches the report off again a minute after the last question.
PL_FILE="${QM_PATHLOSS_FILE:-/tmp/qmanager_pathloss}"
STATUS="${QM_STATUS_FILE:-/tmp/qmanager_status.json}"
pathloss() {
    pl=""
    read -r _up _ < /proc/uptime; _up=${_up%%.*}
    [ -L "$PL_FILE" ] && return 0
    _at=""; _old=""; [ -s "$PL_FILE" ] && read -r _at _old < "$PL_FILE"
    case "$_at" in ''|*[!0-9]*) _at=-100 ;; esac
    if [ $((_up - _at)) -ge 0 ] && [ $((_up - _at)) -lt 2 ]; then pl="${_old#-}"; return 0; fi
    # Off after a minute without questions, or never on: switch it on; the first number comes with the next question.
    if [ $((_up - _at)) -gt 45 ] || [ $((_up - _at)) -lt 0 ]; then
        printf '%s -\n' "$_up" > "$PL_FILE" 2>/dev/null || return 0
        qcmd 'AT+QNWCFG="nr5g_pathloss",1' >/dev/null 2>&1
    fi
    pl=$(qcmd 'AT+QNWCFG="nr5g_pathloss"' 2>/dev/null | tr -d '\r' | awk -F, 'index($0, "+QNWCFG: \"nr5g_pathloss\",1,") == 1 && NF == 3 && $3 ~ /^[0-9]+$/ && $3 >= 40 && $3 <= 200 { print $3 + 0; exit }')
    printf '%s %s\n' "$_up" "${pl:--}" > "$PL_FILE" 2>/dev/null
}
# The firmware and, for the answer without a radio read of its own, a serving-cell reading of the last 20 s that says NSA.
pathloss_known() {
    jq -e '(.device.firmware // "" | startswith("RM520NEUDAR03"))' "$STATUS" >/dev/null 2>&1
}
pathloss_ready() {
    jq -e '.network.type == "5G-NSA" and .nr.state == "connected" and .system_state != "scan_in_progress"
        and (.network.radio_read_uptime | type) == "number" and (.device.uptime_seconds - .network.radio_read_uptime) < 20' "$STATUS" >/dev/null 2>&1
}

# GET ?only=pathloss: Antenna Alignment asks this every few seconds while it is open.
case "${QUERY_STRING:-}" in *only=pathloss*)
    if ! pathloss_known; then printf '{"success":true,"pathloss_db":null,"pathloss":"unchecked"}\n'; exit 0; fi
    if ! pathloss_ready; then printf '{"success":true,"pathloss_db":null,"pathloss":"not_now"}\n'; exit 0; fi
    pathloss
    printf '{"success":true,"pathloss_db":%s,"pathloss":"%s"}\n' "${pl:-null}" "$([ -n "$pl" ] && echo ok || echo not_now)"
    exit 0 ;;
esac

full=false
case "${QUERY_STRING:-}" in *full=1*) full=true ;; esac

raw=$(qcmd 'AT+QCAINFO;+QRSRP;+QSINR' 2>/dev/null | tr -d '\r')
[ -n "$raw" ] || { cgi_error "modem_busy" "The modem did not answer"; exit 0; }

# BusyBox 1.31 awk reads "name (" as a function call: never put a variable directly before "(".
# nr5g_mimo_layers can crash the modem outside SA, so NSA uses nr5g_mimo_info (verified on RM520N-EU NSA).
mimo=""
if printf '%s\n' "$raw" | grep -q '"SCC",[0-9]*,[0-9]*,"NR5G'; then
    mimo=$(qcmd 'AT+QNWCFG="nr5g_mimo_info";+QNWCFG="lte_mimo_info"' 2>/dev/null | tr -d '\r')
elif ! printf '%s\n' "$raw" | grep -q '"PCC",[0-9]*,[0-9]*,"NR5G'; then
    mimo=$(qcmd 'AT+QNWCFG="lte_mimo_info"' 2>/dev/null | tr -d '\r')
fi

# Radio detail: cell share, MCS, 5G beams, transmit power. nr5g_* only while NR is up (see above).
has_nr=false; printf '%s\n' "$raw" | grep -q '"NR5G' && has_nr=true
has_lte=false; printf '%s\n' "$raw" | grep -q '"PCC",[0-9]*,[0-9]*,"LTE' && has_lte=true
if [ "$full" = true ]; then
    en=""
    [ "$has_lte" = true ] && en='+QNWCFG="rb_ratio",1;+QNWCFG="lte_ulMCS",1;+QNWCFG="lte_tx_pwr",1'
    [ "$has_nr" = true ] && en="$en${en:+;}"'+QNWCFG="rb_ratio",1;+QNWCFG="nr5g_dlMCS",1;+QNWCFG="nr5g_ulMCS",1;+QNWCFG="ssb_beam_id",1;+QNWCFG="nr5g_tx_pwr",1'
    [ -n "$en" ] && qcmd "AT$en" >/dev/null 2>&1
fi
q='+QNWCFG="rb_ratio"'
[ "$has_lte" = true ] && q="$q"';+QNWCFG="lte_ulMCS";+QNWCFG="lte_tx_pwr"'
[ "$has_nr" = true ] && q="$q"';+QNWCFG="nr5g_dlMCS";+QNWCFG="nr5g_ulMCS";+QNWCFG="ssb_beam_id";+QNWCFG="nr5g_tx_pwr"'
detail=""
{ [ "$has_lte" = true ] || [ "$has_nr" = true ]; } && detail=$(qcmd "AT$q" 2>/dev/null | tr -d '\r')
mimo="$mimo
$detail"
# Channel quality of the serving LTE cell, from the poller's own reading of the last 70 s: no radio read for it here.
cqi=$(jq -r 'select((.network.radio_read_uptime | type) == "number" and (.device.uptime_seconds - .network.radio_read_uptime) < 70)
    | .lte.cqi // empty' "$STATUS" 2>/dev/null)
case "$cqi" in [0-9]|1[0-5]) ;; *) cqi="" ;; esac
pl=""; pls=unchecked
if pathloss_known; then
    pls=not_now
    printf '%s\n' "$raw" | grep -q '"SCC",[0-9]*,[0-9]*,"NR5G' && pathloss
    [ -n "$pl" ] && pls=ok
fi

settings=""
[ "$full" = true ] && [ "$has_lte" = true ] && settings=$(qcmd 'AT+QNWCFG="lte_time_advance";+QENG="neighbourcell"' 2>/dev/null | tr -d '\r')
[ "$full" = true ] && settings="$settings
$(qcmd 'AT+QNWCFG="lte_ambr";+QNWCFG="disable_lte_ca";+QNWCFG="disable_nr_ca";+QNWCFG="nr5g_4mimo_enable";+QNWCFG="nr5g_ul_256qam"' 2>/dev/null | tr -d '\r')"

printf '%s\n%s\n%s\n' "$raw" "$mimo" "$settings" | awk -v full="$full" -v pl="$pl" -v pls="$pls" -v cqi="$cqi" -v now="$(date +%s)" '
function num(v) { return v ~ /^-?[0-9]+(\.[0-9]+)?$/ }
function q(s) { gsub(/"/, "", s); return s }
function ltebw(rb) { return rb == 6 ? 1.4 : rb == 15 ? 3 : rb == 25 ? 5 : rb == 50 ? 10 : rb == 75 ? 15 : rb == 100 ? 20 : "null" }
function nrbw(i) { split("5 10 15 20 25 30 40 50 60 70 80 90 100 200 400", bwt, " "); return (i >= 0 && i <= 14) ? bwt[i + 1] : "null" }
/^\+QCAINFO: "(PCC|SCC)"/ {
    sub(/^\+QCAINFO: /, ""); n = split($0, f, ",")
    role = q(f[1]); band = q(f[4]); tech = (band ~ /NR5G/) ? "NR" : "LTE"
    b = band; sub(/.*BAND /, "", b); b = (tech == "NR" ? "n" : "B") b
    if (tech == "NR") { bw = nrbw(f[3] + 0); pci = f[5]; rp = f[6]; rq = f[7]; sn = f[8] }
    else { bw = ltebw(f[3] + 0); pci = f[6]; rp = f[7]; rq = f[8]; sn = f[10] }
    if (num(sn) && (sn > 100 || sn < -100)) sn = sn / 100
    c[++nc] = sprintf("{\"role\":\"%s\",\"tech\":\"%s\",\"band\":\"%s\",\"bw_mhz\":%s,\"pci\":%s,\"rsrp\":%s,\"rsrq\":%s,\"sinr\":%s}",
        role, tech, b, bw, num(pci) ? pci : "null", num(rp) ? rp : "null", num(rq) ? rq : "null", num(sn) && sn != 0 ? sn : "null")
    if (role == "PCC") pcc = tech
    next
}
/^\+QRSRP:|^\+QSINR:/ {
    kind = ($0 ~ /QRSRP/) ? "rsrp" : "sinr"; sub(/^\+Q[A-Z]*: /, ""); n = split($0, f, ",")
    t = (f[n] ~ /NR5G/) ? "nr" : "lte"; s = ""
    for (i = 1; i <= 4; i++) { v = f[i] + 0; ok = num(f[i]) && v > -140 && v != -32768 && !(kind == "rsrp" && v >= 0); sep = (i > 1) ? "," : ""; val = ok ? v : "null"; s = s sep val }
    ant[t "_" kind] = "[" s "]"
    next
}
/^\+QNWCFG: "(nr5g|lte)_mimo_info"/ {
    # <PCI>,<channel>,<DL layers>,<UL layers>[,...]: a shorter line or odd values are an unknown format, not "0 layers".
    t = ($0 ~ /nr5g/) ? "nr" : "lte"; sub(/^\+QNWCFG: "[a-z0-9_]*",/, ""); n = split($0, f, ",")
    if (n < 4 || f[1] !~ /^[0-9][0-9]?[0-9]?[0-9]?$/ || f[2] !~ /^[0-9]+$/ || f[3] !~ /^[0-8]$/ || f[4] !~ /^[0-8]$/ || f[3] + 0 == 0) next
    if (!(t in lay)) lay[t] = sprintf("{\"dl\":%d,\"ul\":%d}", f[3], f[4])
    k = t "/" f[2]
    if (!(k in lch)) { lch[k] = 1; sep = nlc++ ? "," : ""; item = sprintf("{\"tech\":\"%s\",\"pci\":%d,\"channel\":%s,\"dl\":%d,\"ul\":%d}", (t == "nr") ? "NR" : "LTE", f[1], f[2], f[3], f[4]); lcs = lcs sep item }
    next
}
/^\+QNWCFG: "rb_ratio"/ {
    split($0, f, ","); if (num(f[3]) && num(f[4]) && num(f[5])) {
        tt = (f[3] + 0 >= 8) ? "NR" : "LTE"
        sep = nsh++ ? "," : ""; item = sprintf("{\"tech\":\"%s\",\"arfcn\":%d,\"share_pct\":%d}", tt, f[4], f[5]); sh = sh sep item }
    next
}
/^\+QNWCFG: "(nr5g_dlMCS|nr5g_ulMCS|lte_ulMCS)"/ {
    k = ($0 ~ /nr5g_dl/) ? "nr_dl" : ($0 ~ /nr5g_ul/) ? "nr_ul" : "lte_ul"; split($0, f, ",")
    if (num(f[3])) mc[k] = f[3] + 0
    next
}
/^\+QNWCFG: "ssb_beam_id"/ {
    split($0, f, ","); if (num(f[4]) && num(f[5]) && num(f[7])) {
        sep = nbm++ ? "," : ""; item = sprintf("{\"pci\":%d,\"beam\":%d,\"rsrp\":%d,\"rsrq\":%s}", f[7], f[4], f[5], num(f[6]) ? f[6] : "null"); bm = bm sep item }
    next
}
/^\+QNWCFG: "(lte|nr5g)_tx_pwr"/ {
    k = ($0 ~ /nr5g/) ? "nr" : "lte"; split($0, f, ",")
    if (num(f[3]) && f[3] + 0 > -100) tx[k] = f[3] + 0
    next
}
/^\+QNWCFG: "lte_time_advance"/ { split($0, f, ","); if (num(f[3]) && f[3] + 0 > 0) ta = f[3] + 0; next }
/^\+QENG: "neighbourcell/ { split($0, f, ","); if (num(f[4])) { k = f[3] "/" f[4]; if (!(k in nb)) { nb[k] = 1; nnb++ } } next }
/^\+QNWCFG: "lte_ambr"/ { split($0, f, ","); if (num(f[3])) { adl = f[3]; aul = f[4] } next }
/^\+QNWCFG: "disable_lte_ca"/ { split($0, f, ","); lca = (f[2] + 0 == 0) ? "true" : "false"; next }
/^\+QNWCFG: "disable_nr_ca"/ { split($0, f, ","); nca = (f[2] + 0 == 0) ? "true" : "false"; next }
/^\+QNWCFG: "nr5g_4mimo_enable"/ { split($0, f, ","); m4 = (f[2] + 0 == 1) ? "true" : "false"; next }
/^\+QNWCFG: "nr5g_ul_256qam"/ { split($0, f, ","); q256 = (f[2] + 0 == 1) ? "true" : "false"; next }
END {
    rat = (pcc == "NR") ? "SA" : (pcc == "LTE" ? "LTE" : "none")
    if (pcc == "LTE") for (i = 1; i <= nc; i++) if (c[i] ~ /"tech":"NR"/) rat = "NSA"
    printf "{\"success\":true,\"at\":%d,\"rat\":\"%s\",\"carriers\":[", now, rat
    for (i = 1; i <= nc; i++) printf "%s%s", (i > 1 ? "," : ""), c[i]
    printf "],\"antennas\":{\"lte\":{\"rsrp\":%s,\"sinr\":%s},\"nr\":{\"rsrp\":%s,\"sinr\":%s}}",
        ("lte_rsrp" in ant) ? ant["lte_rsrp"] : "null", ("lte_sinr" in ant) ? ant["lte_sinr"] : "null",
        ("nr_rsrp" in ant) ? ant["nr_rsrp"] : "null", ("nr_sinr" in ant) ? ant["nr_sinr"] : "null"
    printf ",\"layers\":{\"lte\":%s,\"nr\":%s}", ("lte" in lay) ? lay["lte"] : "null", ("nr" in lay) ? lay["nr"] : "null"
    printf ",\"carrier_layers\":[%s]", lcs
    printf ",\"share\":[%s]", sh
    printf ",\"lte_cqi\":%s", (cqi == "" ? "null" : cqi)
    printf ",\"pathloss_db\":%s,\"pathloss\":\"%s\"", (pl == "" ? "null" : pl), pls
    printf ",\"mcs\":{\"nr_dl\":%s,\"nr_ul\":%s,\"lte_ul\":%s}", ("nr_dl" in mc) ? mc["nr_dl"] : "null", ("nr_ul" in mc) ? mc["nr_ul"] : "null", ("lte_ul" in mc) ? mc["lte_ul"] : "null"
    printf ",\"beams\":[%s]", bm
    printf ",\"tx_dbm\":{\"lte\":%s,\"nr\":%s}", ("lte" in tx) ? tx["lte"] : "null", ("nr" in tx) ? tx["nr"] : "null"
    if (full == "true") printf ",\"location\":{\"lte_ta\":%s,\"neighbours\":%d}", (ta != "") ? ta : "null", nnb + 0
    if (full == "true")
        printf ",\"settings\":{\"ambr_dl_kbps\":%s,\"ambr_ul_kbps\":%s,\"lte_ca\":%s,\"nr_ca\":%s,\"nr_4x4\":%s,\"ul_256qam\":%s}",
            adl != "" ? adl : "null", aul != "" ? aul : "null", lca != "" ? lca : "null", nca != "" ? nca : "null",
            m4 != "" ? m4 : "null", q256 != "" ? q256 : "null"
    print "}"
}'
