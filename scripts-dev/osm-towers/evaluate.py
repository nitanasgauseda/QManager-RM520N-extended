#!/usr/bin/env python3
"""evaluate.py <packages> <mcc.csv.gz>...: how far the OpenCelliD estimate of an eNB is from its mast in OpenStreetMap.

Only masts with a stated, unambiguous eNB number count, one estimate per eNB, built as tower_map.sh builds it. OSM is
not an independent truth: some of its numbers were matched with OpenCelliD's help. No user corrections are involved."""
import csv, gzip, json, pathlib, sys
from build import dist


def estimates(path):
    acc = {}
    with gzip.open(path, "rt") as f:
        for r in csv.reader(f):
            if len(r) < 10 or r[0] != "LTE":
                continue
            w = max(float(r[9] or 0), 1)
            a = acc.setdefault((r[1], int(r[2]), int(r[4]) // 256), [0, 0, 0])
            a[0] += w; a[1] += float(r[7]) * w; a[2] += float(r[6]) * w
    return {k: {"lat": a[1] / a[0], "lon": a[2] / a[0]} for k, a in acc.items()}


def main():
    out = pathlib.Path(sys.argv[1])
    cat = json.loads((out / "catalog.json").read_text())
    for path in sys.argv[2:]:
        mcc = pathlib.Path(path).name[:3]
        sites = {s["osm"]: s for r in cat["regions"] if mcc in r["mcc"] for s in json.loads(gzip.decompress((out / r["file"]).read_bytes()))["sites"]}
        sites = list(sites.values())
        est = estimates(path)

        def near(p, m):
            return sorted((d, i) for i, s in enumerate(sites) if abs(s["lat"] - p["lat"]) < 0.03 and (d := dist(p, s)) <= m)

        have = [near(p, 3000) for p in list(est.values())]
        n = len(est)
        print(f"MCC {mcc}: {n} eNBs, {len(sites)} masts; a mast within 500 m: {sum(bool(h) and h[0][0] <= 500 for h in have) * 100 // n}%, "
              f"1 km: {sum(bool(h) and h[0][0] <= 1000 for h in have) * 100 // n}%, 3 km: {sum(bool(h) for h in have) * 100 // n}%")
        pairs = []
        for i, s in enumerate(sites):
            for b in s["bindings"]:
                e = est.get((b["mcc"], int(b["mnc"]), int(b["id"])))
                if e and not b.get("dup"):
                    d = dist(e, s)
                    order = [j for _, j in near(e, 3000)]
                    pairs.append((d, order.index(i) + 1 if i in order else 99))
        if pairs:
            ds = sorted(d for d, _ in pairs)
            k = len(ds)
            print(f"  numbers matched: {k}; estimate off by median {ds[k // 2]:.0f} m, 90% {ds[k * 9 // 10]:.0f} m; "
                  f"nearest mast is the right one: {sum(r == 1 for _, r in pairs) * 100 // k}%, among the 3 nearest {sum(r <= 3 for _, r in pairs) * 100 // k}%, "
                  f"5 nearest {sum(r <= 5 for _, r in pairs) * 100 // k}%")


if __name__ == "__main__":
    main()
