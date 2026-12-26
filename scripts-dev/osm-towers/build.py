#!/usr/bin/env python3
"""Turns filtered OpenStreetMap extracts into the mast packages Tower Map downloads.

  build.py <work> <out> [previous]

<work>/<region>.geojsonseq (osmium export, unique ids) and <work>/<region>.date (extract date), one pair per region of
regions.json; a region without a pair is carried over from <previous>, an earlier <out>. Writes <out>/catalog.json and
<region>.<sha12>.json.gz. The same input gives the same bytes. Format and rules: docs/reference/tower-osm.md.
"""
import gzip, hashlib, json, math, pathlib, re, sys

SCHEMA = 1
RULES = 1  # raise it when the filter below changes: every region is then made again
MAX_GZ, MAX_RAW = 256 * 1024, 2 * 1024 * 1024  # tower_osm.sh refuses more
MARGIN = 0.3  # degrees a part reaches over its own bounds, so a point near the edge still has every mast around it
TECH = re.compile(r"^(yes|gsm.*|umts.*|hspa.*|cdma.*|lte.*|nr\d*|[2345]g)$", re.I)
TECH_KEYS = ("gsm", "umts", "lte", "nr", "2G", "3G", "4G", "5G", "4g", "5g")
GONE = ("disused", "abandoned", "demolished", "removed", "razed", "was", "proposed", "planned", "construction")


def is_mobile(t):
    if any(t.get(k, "no") != "no" for k in GONE):
        return False
    if any(k.split(":")[0] in GONE and re.search("man_made|communication|tower", k) for k in t):
        return False
    main = [v.strip() for v in t.get("communication:mobile_phone", "").split(";") if v.strip()]
    if "no" in main:
        return False
    return any(TECH.match(v) for v in main) or any(t.get("communication:" + k) == "yes" for k in TECH_KEYS)


def is_comms(t):
    """A communication tower nobody has tagged as mobile: worth a look, never a match by itself."""
    if any(t.get(k, "no") != "no" for k in GONE) or t.get("man_made") not in ("mast", "tower", "communications_tower"):
        return False
    return t.get("tower:type") == "communication" and t.get("communication:mobile_phone") is None


def bindings(t):
    """Radio identities stated outright: one network, its eNB numbers. Several networks on one object say nothing."""
    mcc, mnc = t.get("MCC", "").strip(), t.get("MNC", "").strip()
    if not re.fullmatch(r"[2-7]\d\d", mcc) or not re.fullmatch(r"\d{2,3}", mnc):
        return []
    ids = [v.strip() for v in t.get("lte:eNB", "").split(";")]
    ids = sorted({int(v) for v in ids if re.fullmatch(r"[1-9]\d{0,6}", v) and int(v) < 2**20})
    return [{"mcc": mcc, "mnc": mnc, "rat": "L", "kind": "enb", "id": str(i)} for i in ids]


def points(g):
    if isinstance(g[0], (int, float)):
        yield g
    else:
        for x in g:
            yield from points(x)


def osm_id(fid):
    """osmium numbers areas: twice the way, or twice the relation plus one."""
    if fid[0] != "a":
        return fid
    n = int(fid[1:])
    return f"r{n // 2}" if n % 2 else f"w{n // 2}"


def site(f):
    t = f["properties"]
    mobile = is_mobile(t)
    if not mobile and not is_comms(t):
        return None
    pts = list(points(f["geometry"]["coordinates"]))
    lon = (min(p[0] for p in pts) + max(p[0] for p in pts)) / 2
    lat = (min(p[1] for p in pts) + max(p[1] for p in pts)) / 2
    s = {"osm": osm_id(str(f["id"])), "lat": round(lat, 6), "lon": round(lon, 6),
         "geometry": "point" if f["geometry"]["type"] == "Point" else "centre", "bindings": bindings(t) if mobile else []}
    if not mobile:
        s["maybe"] = True
    op = (t.get("operator") or "").strip()
    if op:
        s["op"] = op[:60]
    kind = t.get("man_made") or ("building" if t.get("building", "no") != "no" else "")
    if t.get("location") in ("roof", "rooftop"):
        kind = "roof"
    if re.fullmatch(r"[a-z_]{1,24}", kind):
        s["kind"] = kind
    return s


def dist(a, b):
    k = math.pi / 180
    x = (b["lon"] - a["lon"]) * k * math.cos((a["lat"] + b["lat"]) / 2 * k)
    return 6371008.8 * math.hypot(x, (b["lat"] - a["lat"]) * k)


def pack(region, sites):
    # One site per line: the modem counts and checks them as a stream.
    head = json.dumps({"schema": SCHEMA, "region": region}, separators=(",", ":"))[:-1]
    body = ",\n".join(json.dumps(s, separators=(",", ":"), ensure_ascii=False) for s in sites)
    raw = f'{head},"sites":[\n{body}\n]}}\n'.encode()
    return raw, gzip.compress(raw, 9, mtime=0)


def parts(name, sites, box, depth=""):
    """(name, bounds, sites) small enough for the modem; a region that is too big is halved until it fits."""
    w, s, e, n = box
    inside = [x for x in sites if w - MARGIN <= x["lon"] <= e + MARGIN and s - MARGIN <= x["lat"] <= n + MARGIN]
    raw, gz = pack(name + depth, inside)
    if len(raw) <= MAX_RAW and len(gz) <= MAX_GZ:
        return [(name + depth, box, inside, raw, gz)]
    if len(depth) > 8 or max(e - w, n - s) < 2 * MARGIN:
        sys.exit(f"{name}{depth}: cannot be made small enough")
    depth = depth or "-"
    core = [x for x in sites if w <= x["lon"] <= e and s <= x["lat"] <= n]
    if (e - w) * math.cos(math.radians((s + n) / 2)) > n - s:
        m = sorted(x["lon"] for x in core)[len(core) // 2]
        halves = [(w, s, m, n), (m, s, e, n)]
    else:
        m = sorted(x["lat"] for x in core)[len(core) // 2]
        halves = [(w, s, e, m), (w, m, e, n)]
    return parts(name, sites, halves[0], depth + "a") + parts(name, sites, halves[1], depth + "b")


def main():
    work, out = map(pathlib.Path, sys.argv[1:3])
    prev = pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else None
    regions = json.loads((pathlib.Path(__file__).parent / "regions.json").read_text())
    old = {}
    if prev and (prev / "catalog.json").exists():
        for r in json.loads((prev / "catalog.json").read_text())["regions"]:
            old.setdefault(r["source"], []).append(r)
    out.mkdir(parents=True, exist_ok=True)
    data, dates = {}, {}
    for name in regions:
        src, found = work / f"{name}.geojsonseq", {}
        if not (src.exists() and (work / f"{name}.date").exists()):
            # Carried over, but packed again: a new region can make one of its numbers ambiguous, or clear it.
            for r in old.get(name, []):
                dates[name] = r["date"]
                for s in json.loads(gzip.decompress((prev / r["file"]).read_bytes()))["sites"]:
                    for b in s["bindings"]:
                        b.pop("dup", None)
                    found.setdefault(s["osm"], s)
            if not found:
                print(f"{name}: no data")
                continue
            data[name] = list(found.values())
            data[name].sort(key=lambda s: (s["osm"][0], int(s["osm"][1:])))
            continue
        dates[name] = (work / f"{name}.date").read_text().strip()
        for line in src.read_text(encoding="utf-8").split("\n"):
            line = line.strip("\x1e \r")
            if line:
                s = site(json.loads(line))
                if s:
                    found.setdefault(s["osm"], s)
        data[name] = sorted(found.values(), key=lambda s: (s["osm"][0], int(s["osm"][1:])))
    # One identity on objects more than 100 m apart names no single place, whichever regions they are in.
    seen = {}
    for rows in data.values():
        for s in rows:
            for b in s["bindings"]:
                seen.setdefault((b["mcc"], b["mnc"], b["id"]), {})[s["osm"]] = s
    clash = {k for k, v in seen.items() if any(dist(a, b) > 100 for a in v.values() for b in v.values())}
    entries = []
    for name, cfg in regions.items():
        if name not in data:
            continue
        rows = data[name]
        if not rows:
            sys.exit(f"{name}: no masts at all, the extract or the filter is broken")
        for s in rows:
            for b in s["bindings"]:
                if (b["mcc"], b["mnc"], b["id"]) in clash:
                    b["dup"] = True
        lon, lat = [s["lon"] for s in rows], [s["lat"] for s in rows]
        box = (min(lon), min(lat), max(lon), max(lat))
        date = dates[name]
        for part, b, inside, raw, gz in parts(name, rows, box):
            sha = hashlib.sha256(gz).hexdigest()
            fn = f"{part}.{sha[:12]}.json.gz"
            (out / fn).write_bytes(gz)
            entries.append({"region": part, "source": name, "mcc": cfg["mcc"], "bbox": [round(v, 4) for v in b],
                            "date": date, "sites": len(inside), "size": len(gz), "raw": len(raw), "sha256": sha, "file": fn})
        ids = [b for s in rows for b in s["bindings"]]
        print(f"{name}: {len(rows)} masts, {sum('maybe' in s for s in rows)} of them not tagged as mobile, {sum('op' in s for s in rows)} with an operator, {len(ids)} eNB numbers, "
              f"{sum('dup' in b for b in ids)} of them ambiguous, date {date}")
    cat = {"schema": SCHEMA, "rules": RULES, "attribution": "© OpenStreetMap contributors, ODbL 1.0", "regions": entries}
    (out / "catalog.json").write_text(json.dumps(cat, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(entries)} packages, {sum(r['size'] for r in entries)} bytes")


if __name__ == "__main__":
    main()
