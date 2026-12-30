# Cell Guard

> **Applies to:** RM520N-EU / RM520N-GL · heuristics tested off-device under BusyBox with simulated poller state; Rayhunter install tested with the real v0.13.0 release and its ARMv7 daemon under qemu, not on hardware

`/monitoring/cell-guard` warns when the serving cell behaves like a fake base station (IMSI catcher). Findings are `suspicious_cell` events in Network Events and the `suspicious_cell` alert event (all four channels capable, routed by default).

| Item | Value |
|------|-------|
| Heuristics | `/usr/lib/qmanager/cell_guard.sh`, `cell_guard_check` called by `qmanager_poller` after `detect_events` |
| CGI | `monitoring/cell_guard.sh` — GET, POST `save`, `reset_baseline` |
| Config | `/etc/qmanager/cell_guard.json` — `enabled` (absent = true), `learn_hours` (0–168, default 24) |
| Baseline | `/etc/qmanager/cell_guard_known` (`R|CID|TAC|PCI|ARFCN|first_seen|LTE bandwidth index|network`, cap 3000; `R` is `L` or `N`, the network `<mcc>-<mnc>` with its zeros), `/etc/qmanager/cell_guard_since` |
| Status | `/tmp/qmanager_cell_guard.json` |
| Reload flag | `/tmp/qmanager_cell_guard_reload` |
| 3G/2G marker | `cg_legacy_rat`, set in `poll_serving_cell` from the raw `AT+QENG="servingcell"` reply (`parse_serving_cell` does not model WCDMA/GSM); `cg_legacy_net` is the network named in the same reply. A network that used 2G/3G while Cell Guard was learning is noted, not reported; no country is assumed |
| Network | The serving one (`serving_mcc`/`serving_mnc`). The SIM's own stands in only at home, with a 2- or 3-digit MNC by country (`_cg_sim_net`) |
| Older baselines | A line without a network (before eu.19) is unconfirmed: it answers, but a difference from it is not reported, and the first reading takes it over |

## Checks (only when the serving identity changes)

| Check | Severity | Alerts |
|-------|----------|--------|
| Fallback to WCDMA/GSM | warning | yes |
| New cell, not in the tower index or corrections, after the learning window | warning | yes |
| New cell that the index knows | `new_cell` info | no |
| Known cell reports a different TAC | warning | yes |
| Known cell changed PCI or channel | info | no |
| Tower is >1.5 km from home but LTE TA ≤ 2 (≤ 156 m) | warning | yes |

Alerts are rate-limited to one per 10 minutes (monotonic clock); suppressed findings are counted into the next alert. Events are always written.

## Rayhunter

Removed in eu.10. EFF's Rayhunter reads `/dev/diag`, which the RM520N-EU does not have (read on the device 2026-12-22). The installer and uninstaller delete its daemon and keep any recordings in `/usrdata/rayhunter/qmdl`.

## SMS checks

- `_cg_check_sms` runs every 300 s while Cell Guard is on and `cell_guard.json .sms_guard` is not `false`: one compound `AT+CMGF=0;+CMGL=4`, parsed by `_cg_sms_classify` (BusyBox awk PDU reader).
- Reported: TP-PID 0x40 (type 0, "silent"), 0x41–0x47 (replace), 0x7F (SIM data download), class 0 (flash), empty messages, WAP push that is not an MMS notification (content type ≠ 0xBE), and binary SMS to other application ports. Normal SMS and MMS notifications are not.
- Each PDU is reported once (`/etc/qmanager/cell_guard_sms_seen`, md5 prefix, last 200 kept) as event `suspicious_sms`; warnings (type 0, SIM download, config push) alert through the `suspicious_cell` routing at most once per 10 minutes.
- Limit: a modem may discard a type 0 SMS without storing it; then nothing is visible to QManager.

## Jamming

- `_cg_check_jam` runs every 10 s while Cell Guard is on and `cell_guard.json .jam_guard` is not `false`, separately for LTE (`L`, key eNB/cell) and 5G NR (`N`, key PCI), from the poller's `lte_sinr/lte_rsrp/lte_rssi` and `nr_sinr/nr_rsrp`.
- Baseline: the first 30 samples on a serving cell (5 min with a page open, 30 min without) seed a running average (×10 integers); after that it follows slowly (1/32 per sample) only while no anomaly is in progress. A new serving cell starts a new baseline.
- **A reading counts once** (`_QENG_SEQ`), however often the check runs: with no page open the modem is read once a minute, and three poor readings used to pass for 18 samples.
- Warning (`suspicious_cell`, alert routing as other Cell Guard findings): 6 different readings in a row over at least 3 min (`CG_JAM_READINGS`, `CG_JAM_HOLD`; a silence over 150 s starts over) with SINR ≥ 10 dB below the baseline while RSRP is at most 4 dB weaker. The message adds the RSSI rise when it is ≥ 3 dB. One warning per episode.
- Recovery: SINR back within 5 dB of the baseline for 6 samples gives an `info` finding "back to normal".
- State is in memory only; a poller restart relearns for 5 minutes. A real signal drop (RSRP falls with SINR) is not reported.

## Unexplained cell changes

- `_cg_check_move` (every poll cycle, LTE serving cell, skipped in 5G SA, 0 forks in steady state) compares each new serving cell with the last readings of the previous one.
- **Moved off a good cell:** previous cell RSRP ≥ -100 dBm and SINR ≥ 5 dB, new cell ≥ 8 dB weaker in RSRP → `info` finding, at most one per 10 minutes.
- **Hopping:** 8 or more serving-cell changes inside a 10-minute window → `info` finding, at most one per 30 minutes.
- Both are `suspicious_cell` events with severity `info`, so they show in **Findings** but never send an alert.
- **Same cell, new distance:** `_cg_check_ta` — the LTE timing advance of an unchanged serving cell differs by ≥ 13 steps (~1 km) from the last steady reading for ≥ 60 s → `info` finding, at most one per 30 minutes. TA 0 is "no reading". It takes three different readings (`_LTE_TA_SEQ`; `lte_ta` is refreshed in Tier 2 only), and a new answer without a value leaves none rather than the old one.
- **Clock:** with a baseline on disk, the serving cell is not looked at until the clock is set. Every boot starts in 1970, which counts as "learning", so a cell met at boot was once saved as known without an event.
- **Reload** (`save`, `reset_baseline`) forgets the last serving cell, so the current cell is the first one learned after a reset.
