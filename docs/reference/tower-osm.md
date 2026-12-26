# Tower Map: OpenStreetMap masts

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device (BusyBox 1.36, headless Chromium, made-up packages) and in the project's workflow with real extracts; not yet on hardware

**Off in v0.1.20-eu.16 by the owner's decision (27 December 2026):** no data is published, `BASE` in `tower_osm.sh` is empty, and the page shows nothing of masts. *Publishing* below says how to turn it on.

Physical masts beside the OpenCelliD estimates of [tower-map.md](tower-map.md). They answer "which mast is my tower", which OpenCelliD cannot: its positions are the middle of where phones used a cell.

| Item | Value |
|---|---|
| Generator | `scripts-dev/osm-towers/`: `regions.json` (region, Geofabrik extract, MCCs), `fetch.sh`, `build.py`, `evaluate.py`, `publish.sh` |
| Workflow | `.github/workflows/osm-towers.yml`: by hand, or when the generator changes |
| CGI | `cellular/tower_osm.sh`: GET state, GET `?region=<code>`, POST `catalog {mcc}`, POST `update {region}` |
| On the modem | `/etc/qmanager/masts/`: `<region>.json.gz`, `<region>.checked` (its date is the last check), `installed.json`; catalog in `/tmp/qmanager_masts_catalog.json` for an hour |
| On / off | **Masts** button, `masts` in `/etc/qmanager/tower_map.json` (on unless `false`) |
| Page | `lib/tower-osm.ts` (rules), `hooks/use-tower-masts.ts`, `components/cellular/tower-map/` |

## What the data can and cannot do

Measured by `evaluate.py` on 26 December 2026:

| | Lithuania (246) | Hungary (216) |
|---|---|---|
| Masts tagged as mobile / other communication towers | 54 / 1051 | 5661 / 902 |
| eNB numbers in OpenStreetMap | 0 | 1896 |
| eNBs with a mast within 500 m / 1 km / 3 km of the estimate | 7% / 22% / 76% | 40% / 60% / 91% |
| Estimate against the mapped mast (1145 eNBs) | no numbers to compare | median 492 m, 90% within 4774 m |
| Nearest mast is the right one / among the 3 / 5 nearest | not known | 36% / 68% / 75% |

OpenStreetMap is no independent truth here: some of its numbers were matched with OpenCelliD's help. No claim of better accuracy follows from this table; what follows is that **the nearest mast must never be taken by itself**.

## Rules

- **Order:** a position the user saved, then a mast whose number matches, then OpenCelliD. Everything else is an offer.
- **A match** needs the serving MCC and MNC as strings (`01` is not `001`), 4G, and the eNB number stated on one mast. The SIM's own network is never enough. It is only shown, not used, when the number sits on masts more than 100 m apart (`dup`, checked across all regions), lies over 5 km from the estimate unless the timing advance from home agrees with it, or, without an estimate, does not fit that advance.
- **5G numbers are not matched.** `NCI / 16384` assumes a 22-bit gNB number; the real length is not broadcast to us.
- **Offers** (at most five): within 3 km of the estimate, or, for a tower no database has, on the ring the timing advance draws around home. The advance is read once per tower, so the list does not reorder under a finger. Sorted by fit with that ring, own operator's name, mobile tag, distance. Another owner's name only moves a mast down, because owners rent masts out. Communication towers without a mobile tag (`maybe`) are offered but never matched.
- **Confirming** saves an ordinary correction with `src: "osm"`. The automatic choice is never written anywhere. Cell Guard and Operator View see saved positions and OpenCelliD only, never an OpenStreetMap match.
- **Requests carry a file name only.** The browser picks the part of a divided country itself. The server still learns the country, or its part.

## Packages

`catalog.json`: `{schema: 1, attribution, regions: [{region, source, mcc[], bbox [w,s,e,n], date, sites, size, raw, sha256, file}]}`. A package holds `{schema, region, sites}` with **one site per line**, so the modem checks it as a stream: `{osm, lat, lon, geometry: point|centre, bindings: [{mcc, mnc, rat: "L", kind: "enb", id, dup?}], op?, kind?, maybe?}`.

- **Taken in:** a positive `communication:mobile_phone` (or `communication:lte` and the like), or `tower:type=communication` on a mast or tower as `maybe`. Left out: `no`, disused, planned and demolished objects.
- **Bindings** only from one `MCC`, one `MNC` and `lte:eNB`. Several networks on one object give none.
- **Limits:** 256 KiB packed, 2 MiB unpacked. A bigger region is halved into `-a`, `-b`, ...; parts overlap by 0.3 degrees. The modem keeps four packages.
- **Install:** HTTPS only, size and time limits, file name rebuilt from the region and its SHA-256, checksum, stream check, then one rename. Any failure keeps the old package. The same content writes nothing but the date of the check.
- **Adding a country:** one line in `regions.json`. Raise `RULES` in `build.py` when its filter changes, or unchanged extracts keep their old packages.
- **A region that fails** to download keeps its published data; the run goes on and leaves a warning.

## Publishing

Only with the owner's yes. Then, in this order:

1. Set the repository variable `PUBLISH_TOWER_DATA` to `yes`, put the weekly `schedule` back into the workflow and run it: it pushes the packages to the branch `tower-data`.
2. Set `BASE` in `tower_osm.sh` to `https://raw.githubusercontent.com/nitanasgauseda/QManager-RM520N-extended/tower-data`.
3. Release, with a line in the release notes.

One push replaces packages and catalog together and leaves the previous packages in place. The data is under the ODbL and stays a separate database: do not merge it with OpenCelliD's (CC BY-SA) into one published file.
