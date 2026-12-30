# radio_merge.awk — one UTC day of radio_events.sh: the stored rows (first file) plus the batch in RAM (second file).
#   awk -F, -v day=<epoch day, or -1 for all> -v batch=<name> -v ver=1 -f radio_merge.awk <day file> <buffer>
# Prints the header "H,<version>,<batch>" and the hourly rows. Used by the poller, which stores the result, and by
# monitoring/radio_events.sh, which adds the last minutes to its answer. Row formats: docs/reference/radio-events.md.
# BusyBox 1.31 awk reads "NAME (" as a function call: never put a variable before "(".
function bin(ms) { return ms <= 10 ? 1 : ms <= 20 ? 2 : ms <= 30 ? 3 : ms <= 40 ? 4 : ms <= 50 ? 5 : ms <= 60 ? 6 : ms <= 80 ? 7 : ms <= 100 ? 8 : ms <= 150 ? 9 : ms <= 200 ? 10 : ms <= 300 ? 11 : ms <= 500 ? 12 : ms <= 1000 ? 13 : 14 }
# A key past the limit of its kind is counted, not stored.
function room(t, k) { if (k in have) return 1; if (cnt[t] >= lim[t]) { drop[h]++; return 0 } have[k] = 1; cnt[t]++; return 1 }
function num(v) { return v ~ /^[0-9]+$/ }
function mx(a, b) { return a + 0 > b + 0 ? a : b }
function mn(a, b) { return (a == "" || b + 0 < a + 0) ? b : a }
BEGIN { OFS = ","; lim["T"] = 500; lim["U"] = 150; lim["A"] = 300; lim["N"] = 400; lim["P"] = 200; lim["F"] = 400; lim["O"] = 200 }
{ sub(/\r$/, "") }
# By name: an empty first file has no first line to count.
FNR == 1 { file = (FILENAME == ARGV[1] ? 1 : 2) }
# Stored rows first.
file == 1 && stored {
    h = $2
    if ($1 == "T" && NF == 12) { k = $2 "," $3 "," $4 "," $5 "," $6; room("T", "T" k); T[k] = 1; tn[k] += $7; te[k] += $8; tl[k] += $9; tx[k] += $10; tq[k] += $11; tm[k] = mx(tm[k], $12) }
    else if ($1 == "U" && NF == 7) { k = $2 "," $3 "," $4 "," $5; room("U", "U" k); U[k] += $6; uf[k] += $7 }
    else if ($1 == "A" && NF == 13) { k = $2 "," $3 "," $4 "," $5 "," $6 "," $7 "," $8; room("A", "A" k); A[k] += $9; as[k] += $10; aa[k] += $11; am[k] += $12; al[k] = mx(al[k], $13) }
    else if ($1 == "N" && NF == 9) { k = $2 "," $3 "," $4 "," $5 "," $6 "," $7 "," $8; room("N", "N" k); N[k] += $9 }
    else if ($1 == "P" && NF == 19) { k = $2 "," $3 "," $4 "," $5; room("P", "P" k); P[k] = 1; for (i = 1; i <= 14; i++) ph[k, i] += $(5 + i) }
    else if ($1 == "F" && NF == 9) { k = $2 "," $3 "," $4 "," $5 "," $6; room("F", "F" k); F[k] += $7; ff[k] = mn(ff[k], $8); fl[k] = mx(fl[k], $9) }
    else if ($1 == "O" && NF == 13) { room("O", "O" $3); O[$3] = $0 }
    else if ($1 == "X" && NF == 3) drop[$2] += $3
    next
}
file == 1 && stored == "" && $1 == "H" { stored = 1; next }
$1 == "H" || !num($2) || (day + 0 >= 0 && int($2 / 86400) != day + 0) { next }
{ h = int($2 / 3600) }
$1 == "T" && NF == 7 {
    k = h "," $3 "," $4 "," $5 "," $6
    if (room("T", "T" k)) { T[k] = 1; tn[k]++; if ($7 > 0) te[k]++; if ($7 == 2) tl[k]++; if ($7 == 3) tx[k]++; tm[k] = mx(tm[k], $2) }
}
# A quick return marks the way out, which may have been stored an hour earlier.
$1 == "Q" && NF == 4 { qh[++qc] = h; qa[qc] = $3; qb[qc] = $4 }
$1 == "U" && NF == 6 { k = h "," $3 "," $4 "," $5; if (room("U", "U" k)) { U[k]++; uf[k] += $6 } }
$1 == "A" && NF == 11 { k = h "," $3 "," $4 "," $5 "," $6 "," $7 "," $8; if (room("A", "A" k)) { A[k]++; as[k] += $9; aa[k] += $10; am[k] += $11; al[k] = mx(al[k], $2) } }
$1 == "N" && NF == 9 { k = h "," $3 "," $4 "," $5 "," $6 "," $7 "," $8; if (room("N", "N" k)) N[k] += $9 }
$1 == "P" && NF == 5 {
    m = split($5, a, " ")
    for (i = 1; i <= m; i++) { split(a[i], v, ":"); k = h "," $3 "," $4 "," v[1]; if (num(v[2]) && room("P", "P" k)) { P[k] = 1; ph[k, bin(v[2] + 0)]++ } }
}
$1 == "F" && NF == 6 { h = int($2 / 21600) * 6; k = h "," $3 "," $4 "," $5 "," $6; if (room("F", "F" k)) { F[k]++; ff[k] = mn(ff[k], $2); fl[k] = mx(fl[k], $2) } }
$1 == "O" && NF == 13 { if (room("O", "O" $3)) O[$3] = $0 }
END {
    for (i = 1; i <= qc; i++) {
        best = ""; bt = -1
        for (k in T) { split(k, a, ","); if (a[2] == qa[i] && a[4] == qb[i] && a[1] + 0 <= qh[i] + 0 && a[1] + 0 > bt) { bt = a[1] + 0; best = k } }
        if (best != "" && tq[best] < tn[best]) tq[best]++
    }
    print "H", ver, batch
    for (k in T) print "T", k, tn[k] + 0, te[k] + 0, tl[k] + 0, tx[k] + 0, tq[k] + 0, tm[k]
    for (k in U) print "U", k, U[k], uf[k] + 0
    for (k in A) print "A", k, A[k], as[k] + 0, aa[k] + 0, am[k] + 0, al[k]
    for (k in N) print "N", k, N[k]
    for (k in P) { s = "P," k; for (i = 1; i <= 14; i++) s = s "," (ph[k, i] + 0); print s }
    for (k in F) print "F", k, F[k], ff[k], fl[k]
    for (k in O) print O[k]
    for (k in drop) print "X", k, drop[k]
}
