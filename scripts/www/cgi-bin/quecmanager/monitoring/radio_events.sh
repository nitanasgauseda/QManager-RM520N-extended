#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# radio_events.sh — read-only answers from what radio_events.sh in the poller keeps (day files plus the last minutes in RAM).
#   GET ?view=transitions|anchors|changes|recoveries  &range=24h|7d|30d (default 7d)  &limit=1..100  &offset=0..
#       transitions: &cell=<mcc-mnc-id>  only the changes from and to that cell
#       changes:     &id=<number>        one change, whatever its age
# Every answer: version, range, from, to, since (first stored reading), observed_minutes, close_minutes, total, limit, offset, rows.
# null means unknown, never zero. Shapes and rules: docs/reference/radio-events.md.
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".

qlog_init "cgi_radio_events"
cgi_headers
cgi_handle_options

[ "$REQUEST_METHOD" = "GET" ] || { cgi_method_not_allowed; exit 0; }

DIR="${RE_DIR:-/usrdata/qmanager/sighist/radio}"
BUF="${RE_BUF:-/tmp/qmanager_radio_buf}"
STATE="${RE_STATE:-/tmp/qmanager_radio_state.json}"
LIB="${RE_LIB:-/usr/lib/qmanager}"
STATUS="${RE_STATUS:-/tmp/qmanager_status.json}"
CONF="${QM_INSIGHTS_CONFIG:-/etc/qmanager/insights.json}"

arg() { case "&$QUERY_STRING" in *"&$1="*) _a="&$QUERY_STRING"; _a="${_a#*"&$1="}"; printf '%s' "${_a%%&*}" ;; esac; }
int_in() { case "$1" in ''|*[!0-9]*|???????*) return 1 ;; esac; [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]; }

view=$(arg view); range=$(arg range); limit=$(arg limit); offset=$(arg offset); cell=$(arg cell); id=$(arg id)
case "$view" in
    transitions) : "${limit:=10}" ;;
    anchors|changes|recoveries) : "${limit:=50}" ;;
    *) cgi_error "invalid_view" "view must be transitions, anchors, changes or recoveries"; exit 0 ;;
esac
case "${range:=7d}" in
    24h) span=86400 ;; 7d) span=604800 ;; 30d) span=2592000 ;;
    *) cgi_error "invalid_range" "range must be 24h, 7d or 30d"; exit 0 ;;
esac
int_in "$limit" 1 100 || { cgi_error "invalid_limit" "limit must be 1-100"; exit 0; }
: "${offset:=0}"; int_in "$offset" 0 100000 || { cgi_error "invalid_offset" "offset must be 0-100000"; exit 0; }
case "$cell" in *[!0-9n-]*|????????????????????????*) cgi_error "invalid_cell" "Unknown cell"; exit 0 ;; esac
case "$id" in *[!0-9]*|???????????*) cgi_error "invalid_id" "Unknown change"; exit 0 ;; esac

now=$(date +%s); from=$((now - span))
enabled=true
[ -f "$CONF" ] && [ "$(jq -r '.history.enabled == false' "$CONF" 2>/dev/null)" = true ] && enabled=false
# The network and settings of this moment, for "comparable": the poller's own words, checked again here.
ctx=""; net=""
if [ -s "$STATE" ]; then
    ctx=$(jq -r '.context // "" | tostring' "$STATE" 2>/dev/null); case "$ctx" in *[!0-9]*) ctx="" ;; esac
fi
if [ -s "$STATUS" ]; then
    net=$(jq -r 'if (.network.mcc // "") != "" and (.network.mnc // "") != "" then "\(.network.mcc)-\(.network.mnc)" else "" end' "$STATUS" 2>/dev/null)
    case "$net" in *[!0-9-]*) net="" ;; esac
fi

set --
for f in "$DIR"/r*.csv; do
    [ -f "$f" ] || continue
    d="${f##*/r}"; d="${d%.csv}"; case "$d" in ''|*[!0-9]*) continue ;; esac
    # An older day only tells when the history begins.
    if [ "$d" -ge $((from / 86400)) ]; then set -- "$@" "$f"; elif [ -z "$oldest" ]; then oldest=$((d * 86400)); fi
done
off=$(date +%z 2>/dev/null | awk '{ s = substr($0, 1, 1); h = substr($0, 2, 2) + 0; m = substr($0, 4, 2) + 0; o = h * 3600 + m * 60; print (s == "-" ? -o : o) }')

# The buffer is raw: the same program that stores it turns it into rows.
rows() {
    [ $# -gt 0 ] && cat "$@" 2>/dev/null
    if [ -s "$BUF" ] && [ -f "$LIB/radio_merge.awk" ]; then
        # A batch that is on flash already but not cleared yet must not count twice.
        _b=$(head -n 1 "$BUF"); _b="${_b##*,}"; _dup=0
        for _f in "$@"; do [ "$(head -n 1 "$_f")" = "H,1,$_b" ] && _dup=1; done
        [ "$_dup" = 1 ] || awk -F, -v day=-1 -v batch=- -v ver=1 -f "$LIB/radio_merge.awk" /dev/null "$BUF" 2>/dev/null
    fi
    [ "$view" = changes ] && [ -f "$DIR/changes.csv" ] && sed -n 's/^\([0-9]*,.*\)$/G,\1/p' "$DIR/changes.csv"
    return 0
}

rows "$@" | tr -d '\r' | awk -F, -v view="$view" -v range="$range" -v from="$from" -v now="$now" -v oldest="${oldest:-}" -v limit="$limit" \
    -v offset="$offset" -v want="$cell" -v id="$id" -v ctx="$ctx" -v net="$net" -v off="${off:-0}" -v enabled="$enabled" '
    function int_(v) { return v ~ /^[0-9]+$/ }
    function q(v) { gsub(/[^A-Za-z0-9._\/+-]/, "", v); return "\"" v "\"" }
    function qn(v) { return v == "" ? "null" : q(v) }
    function nn(v) { return v ~ /^[0-9]+$/ ? v : "null" }
    # "246-01-123" or "246-01-n456": the network keeps its zeros. Only an LTE cell has a tower number everybody splits alike.
    function cell_(k, band,   p, n, sa) {
        if (k == "") return "null"
        split(k, p, "-"); sa = (substr(p[3], 1, 1) == "n"); n = p[3]; sub(/^n/, "", n)
        if (n !~ /^[0-9]+$/) return "null"
        return "{\"key\":" q(k) ",\"mcc\":" q(p[1]) ",\"mnc\":" q(p[2]) ",\"rat\":\"" (sa ? "nr" : "lte") "\",\"cell\":\"" n "\",\"enb\":" \
            (sa ? "null" : sprintf("%d", int(n / 256))) ",\"band\":" qn(band) "}"
    }
    function plmn(k,   p) { split(k, p, "-"); return p[1] "-" p[2] }
    # Order of the keys in list[1..n] by val[key], largest first.
    function sort_(list, val, n,   i, j, t) {
        for (i = 2; i <= n; i++) { t = list[i]; for (j = i - 1; j >= 1 && val[list[j]] + 0 < val[t] + 0; j--) list[j + 1] = list[j]; list[j + 1] = t }
    }
    function head_(total) {
        printf "{\"success\":true,\"version\":1,\"view\":\"%s\",\"range\":\"%s\",\"from\":%d,\"to\":%d,\"enabled\":%s,\"since\":%s", view, range, from, now, enabled, (since == "" ? "null" : since)
        printf ",\"observed_minutes\":%d,\"close_minutes\":%d,\"skipped\":%d,\"total\":%d,\"limit\":%d,\"offset\":%d", um, uf, xn, total, limit, offset
    }
    BEGIN { h0 = int(from / 3600); since = oldest; um = 0; uf = 0; xn = 0; split("10 20 30 40 50 60 80 100 150 200 300 500 1000", edge, " ") }
    $1 != "G" && !int_($2) { next }
    $1 == "H" { next }
    # Start of the history: every row but O counts hours.
    $1 != "G" && $1 != "O" { t = $2 * 3600; if (since == "" || t < since + 0) since = t }
    $1 == "U" && NF == 7 && $2 + 0 >= h0 { um += $6; uf += $7; if (net == "" || $3 == net) { bt += $6; bm[$4 "," $5] += $6 } next }
    $1 == "X" && $2 + 0 >= h0 { xn += $3; next }
    view == "transitions" && $1 == "T" && NF == 12 && $2 + 0 >= h0 {
        if (!($3 in cn)) cl[++cc] = $3; cn[$3] += $7; cb[$3] = $4
        if (!($5 in cn)) cl[++cc] = $5; cn[$5] += $7; cb[$5] = $6
        if (want != "" && $3 != want && $5 != want) next
        k = $3 "," $5
        if (!(k in n)) kl[++kc] = k
        n[k] += $7; e[k] += $8; sl[k] += $9; lo[k] += $10; qr[k] += $11
        if ($12 + 0 >= la[k] + 0) { la[k] = $12; ab[k] = $4; bb[k] = $6 }
        sn += $7; se += $8
        next
    }
    view == "anchors" && $1 == "A" && NF == 13 && $2 + 0 >= h0 {
        k = $3 "," $5 "," $6 "," $7
        if (!(k in m)) kl[++kc] = k
        m[k] += $9; ss[k] += $10; at[k] += $11; mi[k] += $12; if ($13 + 0 > la[k] + 0) la[k] = $13
        if ($4 != "1") amb[k] = 1
        g = $8 "," int((($2 * 3600 + off) % 86400) / 21600); if (!((k, g) in st)) sg[k] = sg[k] " " g; st[k, g] += $9
        cm[$3] += $9; if ($13 + 0 > cx[$3] + 0) cx[$3] = $13
        next
    }
    view == "anchors" && $1 == "N" && NF == 9 && $2 + 0 >= h0 {
        k = $3 "," $4; b = $6 "/" $7; if (!((k, b) in nr)) nl[k] = nl[k] " " b; nr[k, b] += $9
        g = $5 "," int((($2 * 3600 + off) % 86400) / 21600); ns[k, g, $6] += $9; if (!((k, $6) in nb)) { nb[k, $6] = 1; nbl[k] = nbl[k] " " $6 }
        next
    }
    view == "anchors" && $1 == "P" && NF == 19 && $2 + 0 >= h0 {
        k = $3 "," $4; if (!((k, $5) in pn)) pl[k] = pl[k] " " $5
        for (i = 1; i <= 14; i++) { pn[k, $5] += $(5 + i); ph[k, $5, i] += $(5 + i) }
        next
    }
    view == "changes" && $1 == "G" && NF == 13 {
        if (id != "" ? $2 != id : $3 + 0 < from + 0) next
        k = ++kc; kl[k] = k; la[k] = $3; row[k] = $0
        next
    }
    view == "recoveries" && $1 == "O" && NF == 13 && $2 + 0 >= from + 0 {
        if ($3 in seen) next
        seen[$3] = 1; k = ++kc; kl[k] = k; la[k] = $3; row[k] = $0
        # One recovery at most, of the outage nobody touched, on this network.
        if ($13 != "none" && $13 != "unknown") acted++
        else if ($12 != "ok" || $13 == "unknown") unknown++
        else if (net != "" && plmn($8) != net) other++
        else { good++; w = ($10 == "5G-SA" ? "sa" : "lte") "," $9; if (!(w in rec)) wl[++wc] = w; rec[w]++; if ($10 == "5G-SA") gsa++; else glte++ }
        next
    }
    END {
        if (view == "transitions") {
            sort_(kl, n, kc); sort_(cl, cn, cc)
            head_(kc); printf ",\"sample\":%d,\"rated\":%d,\"unknown\":%d,\"cells\":[", sn, se, sn - se
            for (i = 1; i <= cc && i <= 60; i++) printf "%s{\"count\":%d,\"cell\":%s}", (i > 1 ? "," : ""), cn[cl[i]], cell_(cl[i], cb[cl[i]])
            printf "],\"rows\":["
            for (i = offset + 1; i <= kc && i <= offset + limit; i++) {
                k = kl[i]; split(k, a, ",")
                printf "%s{\"from\":%s,\"to\":%s,\"count\":%d,\"rated\":%d,\"lost\":%d,\"slow\":%d,\"quick_returns\":%d,\"last\":%d}", (i > offset + 1 ? "," : ""), cell_(a[1], ab[k]), cell_(a[2], bb[k]), n[k], e[k], lo[k], sl[k], qr[k], la[k]
            }
        } else if (view == "anchors") {
            # Only one set of settings at a time: the present one, or the latest that has data.
            if (!(ctx in cm)) { ctx = ""; for (c in cm) if (ctx == "" || cx[c] + 0 > cx[ctx] + 0) ctx = c }
            for (c in cm) if (c != ctx) om += cm[c]
            for (i = 1; i <= kc; i++) { split(kl[i], a, ","); if (a[1] == ctx) { vl[++vc] = kl[i]; tm += m[kl[i]] } }
            sort_(vl, m, vc)
            head_(vc); printf ",\"sample\":%d,\"other_settings_minutes\":%d,\"rows\":[", tm, om
            for (i = offset + 1; i <= vc && i <= offset + limit; i++) {
                k = vl[i]; split(k, a, ","); c = a[1] "," a[2]
                printf "%s{\"cell\":%s,\"earfcn\":%s,\"nsa_known\":%s,\"minutes\":%d,\"sessions\":%d,\"pings\":%d,\"lost\":%d,\"last\":%d,\"nr\":[", (i > offset + 1 ? "," : ""), cell_(a[2], a[3]), nn(a[4]), (amb[k] ? "false" : "true"), m[k], ss[k], at[k], mi[k], la[k]
                x = split(nl[c], b, " ")
                for (j = 1; j <= x; j++) { split(b[j], w, "/"); printf "%s{\"band\":%s,\"arfcn\":%s,\"minutes\":%.2f}", (j > 1 ? "," : ""), q(w[1]), nn(w[2]), nr[c, b[j]] / 100 }
                printf "],\"strata\":["
                x = split(sg[k], b, " ")
                for (j = 1; j <= x; j++) {
                    split(b[j], w, ","); printf "%s{\"load\":%d,\"part\":%d,\"minutes\":%d,\"nr\":{", (j > 1 ? "," : ""), w[1], w[2], st[k, b[j]]
                    y = split(nbl[c], u, " "); s = ""
                    for (z = 1; z <= y; z++) if ((c, b[j], u[z]) in ns) { printf "%s%s:%.2f", s, q(u[z]), ns[c, b[j], u[z]] / 100; s = "," }
                    printf "}}"
                }
                # The ping target with the most answers; two targets are two different roads.
                x = split(pl[c], b, " "); best = ""; for (j = 1; j <= x; j++) if (best == "" || pn[c, b[j]] > pn[c, best]) best = b[j]
                printf "],\"p95\":"
                if (best == "" || pn[c, best] < 20) printf "null,\"p95_count\":%d}", (best == "" ? 0 : pn[c, best])
                else {
                    need = pn[c, best] * 0.95; run = 0
                    for (j = 1; j <= 14; j++) { run += ph[c, best, j]; if (run >= need) break }
                    printf "{\"ms\":%d,\"over\":%s},\"p95_count\":%d}", (j > 13 ? 1000 : edge[j]), (j > 13 ? "true" : "false"), pn[c, best]
                }
            }
        } else if (view == "changes") {
            sort_(kl, la, kc); head_(kc); printf ",\"sample\":%d,\"rows\":[", kc
            for (i = offset + 1; i <= kc && i <= offset + limit; i++) {
                split(row[kl[i]], a, ",")
                printf "%s{\"id\":%s,\"detected\":%d,\"kind\":%s,\"subject\":%s,\"old\":%s,\"new\":%s,\"first\":%d,\"last\":%d,\"count\":%d,\"days\":%d,\"compared_from\":%d}", (i > offset + 1 ? "," : ""), q(a[2]), a[3], q(a[4]), q(a[6]), qn(a[7]), qn(a[8]), a[9], a[10], a[11], a[12], a[13]
            }
        } else {
            sort_(kl, la, kc); head_(kc)
            printf ",\"sample\":%d,\"network\":%s,\"summary\":{\"closed\":%d,\"rated\":%d,\"rated_lte\":%d,\"rated_sa\":%d,\"unknown\":%d,\"acted\":%d,\"other_network\":%d,\"minutes\":%d,\"bands\":[", kc, qn(net), kc, good, glte, gsa, unknown, acted, other, bt
            # Bands the internet came back on, and every other band seen, with its share of the time.
            for (w in bm) if (!(w in rec)) { split(w, a, ","); wl[++wc] = w; rec[w] = 0 }
            sort_(wl, rec, wc)
            for (i = 1; i <= wc; i++) { split(wl[i], a, ","); printf "%s{\"mode\":%s,\"band\":%s,\"recoveries\":%d,\"minutes\":%d}", (i > 1 ? "," : ""), q(a[1]), q(a[2]), rec[wl[i]], bm[wl[i]] }
            printf "]},\"rows\":["
            for (i = offset + 1; i <= kc && i <= offset + limit; i++) {
                split(row[kl[i]], a, ",")
                printf "%s{\"start\":%d,\"end\":%d,\"before\":", (i > offset + 1 ? "," : ""), a[3], a[2]
                if (a[5] == "") printf "null"; else printf "{\"cell\":%s,\"mode\":%s,\"nr_band\":%s}", cell_(a[4], a[5]), qn(a[6]), qn(a[7])
                printf ",\"after\":"
                if (a[9] == "") printf "null"; else printf "{\"cell\":%s,\"mode\":%s,\"nr_band\":%s}", cell_(a[8], a[9]), qn(a[10]), qn(a[11])
                printf ",\"reason\":%s,\"acted\":%s}", q(a[12]), q(a[13])
            }
        }
        printf "]}\n"
    }'
