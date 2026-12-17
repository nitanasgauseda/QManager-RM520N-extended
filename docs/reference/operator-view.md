# What the operator knows about your location

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh`, fixture status / tower index / Cell Guard ledger / sweep files, stub `qcmd`); not yet run on hardware

On demand, shows how closely the serving cell, its timing advance and the neighbours place the SIM, and how far that is from where the modem really is. Read-only: no background work, no setting, no write.

## Files

| Item | Value |
|------|-------|
| CGI | `cellular/operator_view.sh` — GET only |
| Serving cell | `/tmp/qmanager_status.json`: `network.type`, `lte` / `nr` `cell_id`, `enodeb_id`, `pci`, `earfcn` / `arfcn`, `ta`; `device.imsi` for the PLMN |
| Tower positions | `/etc/qmanager/tower_map.json` `overrides` (user correction, wins), then `/etc/qmanager/towers/<mcc>.json` (the Tower Map index, one centroid per eNB / gNB) |
| (PCI, EARFCN) → cell | `/etc/qmanager/cell_guard_known` (`R\|CID\|TAC\|PCI\|ARFCN\|first_seen`) and `/etc/qmanager/towers/last_scan.json` (last Cell Scanner sweep); the tower index itself holds no PCI or channel |
| Ground truth | `/tmp/qmanager_gnss.json` (a 2D or 3D fix updated within 60 s of `/proc/uptime`), else `.home` in `tower_map.json` |
| AT | `AT+QENG="neighbourcell"` for the measured neighbours; `AT+QNWCFG="lte_time_advance"` only when the status has no valid TA |

## Contract

`{success, serving{cell, pci, earfcn, tower{lat, lon, source "correction"|"database"}|null, ta|null, ring_m{min, max}|null}, neighbours[{pci, earfcn, rsrp, tower|null}], estimate{lat, lon, radius_m, method}|null, truth{lat, lon, source "gps"|"home"}|null, error_m|null}`. Errors: `no_status` (no status file yet), `no_serving_cell`, `failed`. POST is `method_not_allowed`.

- **`ta`** is the LTE timing advance index, valid 1 to 1282; 0 and anything outside are treated as not reported (link_check does the same). NR has no TA here. **`ring_m`** is `ta × 78.125 m ± 78 m` (`min` floored at 0).
- **`estimate.method`:** `tower_only` (no TA): the serving tower, `radius_m` its recorded range (`g`, capped at 30 km; 2000 when unrecorded or a user correction). `ta_ring` (TA, no usable neighbour): the serving tower, `radius_m` = `ring_m.max`. `ta_ring+neighbours`: the point on the circle of radius `ta × 78.125 m` around the serving tower that lies nearest the centroid of the matched neighbour towers, `radius_m` = `ring_m.max`. The direction is a hint; the circle is what the operator actually knows. `null` when the serving tower is unknown.
- **Neighbours:** every measured LTE neighbour (intra and inter, strongest per PCI + EARFCN, at most 16, strongest first). A neighbour gets a tower when a known cell with the same PCI and EARFCN sits at a tower within 10 km of the serving tower; with several, the nearest. Neighbours on the serving site (under 100 m from it) keep their tower in the list but stay out of the centroid. Matching candidates are the Cell Guard ledger (serving cells seen before, taken to be on the SIM's PLMN) and sweep rows of the SIM's MCC and MNC.
- **PLMN** comes from the IMSI, as Cell Guard and the Tower Map do: 3-digit MNC for the MCCs listed in the CGI (same list as `sim-plmn.ts`), both lengths for 405. Roaming is not detected; abroad the tower lookup misses and `tower` is null.
- **`error_m`:** haversine from `estimate` to `truth`, metres. `truth.source` `home` is only as good as the saved home position.

## Limits

- LTE only for timing and neighbours; a 5G-SA serving cell gives `ta` null, no neighbours, and a tower only when the index has that gNB.
- A neighbour never seen as a serving cell or in a sweep has no tower, so the estimate often stays `ta_ring`. A Cell Scanner sweep before opening the page raises the match rate.
- Tower positions are crowd-sourced centroids; the estimate cannot be better than they are.
- Up to two AT reads per request (TA when missing, neighbours), both through `qcmd`; a busy modem gives no neighbours rather than an error.
- Tunables for off-device tests (env): `OV_STATUS`, `OV_KNOWN`, `OV_SCAN`, `OV_GNSS`, `OV_UPTIME`, plus the Tower Map's `QM_TOWER_CONF` and `QM_TOWER_DB_DIR`.

## Needs from the installer (not in this change)

Nothing: the CGI directory is copied whole, no sudo, no unit, no state files.
