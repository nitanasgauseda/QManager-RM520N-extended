# radio_changes.awk — lasting network changes in the "F" rows of the radio_events.sh day files.
#   awk -F, -v now=<epoch> -f radio_changes.awk <day files>
# One line per confirmed change: id,kind,context,subject,old,new,first,last,count,days,from. The rules and their reasons:
# docs/reference/radio-events.md. A first start is silent: every rule needs an earlier history of the same context.
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".
function hash(s,   i, x) { x = 7; for (i = 1; i <= length(s); i++) x = (x * 31 + index(cs, substr(s, i, 1))) % 2147483647; return x }
function out(kind, g, old, new, f, l, c, d, from,   a) {
    split(g, a, SUBSEP)
    print hash(kind g old new (kind == "ca_gone" ? int(l / 86400) : "")), kind, a[1], a[3], old, new, f, l, c, d, from
}
BEGIN { OFS = ","; cs = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-+/_,"; w1 = now - 1209600; w2 = now - 604800 }
$1 != "F" || NF != 9 || $8 !~ /^[0-9]+$/ || $9 !~ /^[0-9]+$/ { next }
{
    g = $3 SUBSEP $4 SUBSEP $5; v = g SUBSEP $6
    if (!(v in n)) { vals[g] = vals[g] " " $6; first[v] = $8; last[v] = $9 }
    n[v] += $7
    if ($8 + 0 < first[v]) first[v] = $8
    if ($9 + 0 > last[v]) last[v] = $9
    if (!(g in base) || $8 + 0 < base[g]) base[g] = $8
    if (!((v, int($2 / 24)) in day)) { day[v, int($2 / 24)] = 1; days[v]++ }
    kind[g] = $4
    # Rows by time, for "how often before".
    r = ++gn[g]; rv[g, r] = $6; rl[g, r] = $9; rn[g, r] = $7
    if ($4 == "ca" || $4 == "act") { if ($8 + 0 >= w2) c2[v] += $7; else if ($8 + 0 >= w1) c1[v] += $7 }
}
END {
    for (g in vals) {
        m = split(vals[g], a, " "); k = kind[g]
        if (k == "act" || k == "scan") continue
        split(g, gp, SUBSEP)
        for (i = 1; i <= m; i++) {
            v = g SUBSEP a[i]
            if (k == "ca") {
                act = gp[1] SUBSEP "act" SUBSEP gp[3] SUBSEP "-"
                if (c1[v] >= 5 && c2[v] + 0 == 0 && c2[act] >= 5) out("ca_gone", g, a[i], "", first[v], last[v], c1[v], days[v], w1)
                continue
            }
            # What the same context showed before this value: sessions and the most common value.
            before = 0; split("", pn); best = ""; bn = 0; still = 0
            if (k != "near") {
                if (n[v] < 3 || days[v] < 2 || first[v] - base[g] < 259200) continue
                for (j = 1; j <= gn[g]; j++) if (rv[g, j] != a[i]) {
                    if (rl[g, j] + 0 < first[v] + 0) { before += rn[g, j]; pn[rv[g, j]] += rn[g, j]; if (pn[rv[g, j]] > bn) { bn = pn[rv[g, j]]; best = rv[g, j] } }
                    else still = 1
                }
                if (before < 3) continue
            } else {
                sc = gp[1] SUBSEP "scan" SUBSEP gp[3]
                for (j = 1; j <= gn[sc]; j++) if (rl[sc, j] + 0 < first[v] + 0) before += rn[sc, j]
                if (n[v] >= 2 && before >= 2) out("near", g, "", a[i], first[v], last[v], n[v], days[v], base[sc])
                continue
            }
            if (k == "cell" || k == "nr") out(k, g, best, a[i], first[v], last[v], n[v], days[v], base[g])
            # A width or a channel of its own is one value at a time: the old one must be gone.
            else if ((k == "bw" || k == "chan") && still == 0) out(k, g, best, a[i], first[v], last[v], n[v], days[v], base[g])
        }
    }
}
