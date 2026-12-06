#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# link_check.sh — live link snapshot for the Link Check page: carriers, per-antenna signal, MIMO layers.
# GET ?full=1 adds the AMBR cap and the speed-related radio settings. See docs/reference/link-check.md.

qlog_init "cgi_link_check"
cgi_headers
cgi_handle_options
[ "$REQUEST_METHOD" = "GET" ] || cgi_method_not_allowed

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

settings=""
[ "$full" = true ] && settings=$(qcmd 'AT+QNWCFG="lte_ambr";+QNWCFG="disable_lte_ca";+QNWCFG="disable_nr_ca";+QNWCFG="nr5g_4mimo_enable";+QNWCFG="nr5g_ul_256qam"' 2>/dev/null | tr -d '\r')

printf '%s\n%s\n%s\n' "$raw" "$mimo" "$settings" | awk -v full="$full" -v now="$(date +%s)" '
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
    t = ($0 ~ /nr5g/) ? "nr" : "lte"; sub(/^\+QNWCFG: "[a-z0-9_]*",/, ""); split($0, f, ",")
    if (!(t in lay) && num(f[3]) && f[3] + 0 > 0) lay[t] = sprintf("{\"dl\":%d,\"ul\":%d}", f[3], f[4])
    next
}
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
    if (full == "true")
        printf ",\"settings\":{\"ambr_dl_kbps\":%s,\"ambr_ul_kbps\":%s,\"lte_ca\":%s,\"nr_ca\":%s,\"nr_4x4\":%s,\"ul_256qam\":%s}",
            adl != "" ? adl : "null", aul != "" ? aul : "null", lca != "" ? lca : "null", nca != "" ? nca : "null",
            m4 != "" ? m4 : "null", q256 != "" ? q256 : "null"
    print "}"
}'
