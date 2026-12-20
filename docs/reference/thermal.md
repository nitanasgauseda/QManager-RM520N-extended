# Thermal / throttle detector (read-only)

`/monitoring/` card (the Data Plan & Temperature page is its home). Watches the modem's
temperature and carrier-aggregation count and reports whether it is thermally throttling.
**It is strictly read-only: it never changes throttling, the CPU governor, TX power or NV, and
issues no AT write** — its only AT use is the read-only `AT+QCAINFO` fallback. Everything is OFF
by default and the tick does nothing until switched on.

## Files

- `scripts/usr/lib/qmanager/thermal.sh` — `thermal_watch`, sourced by `qmanager_poller` and
  called once per cycle (the poller ships a `thermal_watch() { :; }` stub fallback).
- `scripts/www/cgi-bin/quecmanager/monitoring/thermal.sh` — GET state/history, POST save.
- Frontend: `hooks/use-thermal.ts`, card under `components/monitoring/**` (built separately).

## Config — `/etc/qmanager/thermal.json`

`{"enabled":false,"warn_c":70,"throttle_c":80}`. `warn_c`/`throttle_c` are 40–110 and
`warn_c < throttle_c` (enforced by the CGI). Written by the CGI as `www-data` (`.tmp` then `mv`,
the `insights.json` pattern); a `/tmp/qmanager_thermal_reload` flag makes the next tick reload.

## What the tick does

Clock-independent and nice: gated to ~60 s via `/proc/uptime`, so it costs builtins plus one `jq`
read of the status cache per minute. Disabled → immediate return.

- **Source.** Temperature (`°C`) from `.device.temperature` and the active carrier count from
  `.network.carrier_components | length` in `/tmp/qmanager_status.json` (the poller's own output,
  written the cycle before). If that key is absent (older poller) it reads `AT+QCAINFO` once per
  run, only while enabled, and counts the `+QCAINFO:` lines.
- **Baseline.** The max carrier count seen while `temp < warn_c` is kept in
  `/usrdata/qmanager/thermal_baseline.json` (`max_carriers`). It only grows.
- **State.** `normal` (`temp < warn_c`), `warm` (`warn_c ≤ temp < throttle_c`), `throttling`
  (`temp ≥ throttle_c`, OR carriers below baseline while warm for ≥ 2 min).
- **Impact.** `throughput_loss_pct ≈ (1 − carriers / baseline_carriers) × 100` while throttling
  (clamped ≥ 0), `null` otherwise.
- **CSV.** `/usrdata/qmanager/thermal.csv` `epoch,temp,carriers,state`, one line per 5 min, trimmed
  to 30 days (rewritten only when it outgrows the window). Written only when the clock is sane so
  the epoch column is meaningful.
- **Events + alert.** On entering/leaving `throttling`, one NDJSON line is appended to
  `/usrdata/qmanager/thermal_events.log` (cap 1000) —
  `{t,state,prev,temp,carriers,baseline_carriers,duration_s}` — and a user event is logged. On
  entering `throttling` one `thermal` alert is sent through the shared alert engine, rate-limited
  to 1/hour (uptime-based). `duration_s` is the uptime-measured time spent in the previous state.
- **Live state.** `/tmp/qmanager_thermal.json` `{updated,enabled,temp,carriers,baseline_carriers,
  state,throughput_loss_pct}`, refreshed every tick for the CGI's `current` block.

## CGI

- **GET `[?range=24h|7d|30d]`** (default 24h) →
  `{success, config, current:{temp,state,carriers,baseline_carriers}|null, today:{peak_c,
  minutes_warm,minutes_throttling}, events:[last 50], series:[{t,temp,carriers,state}] ≤500}`.
  `current` is `null` when disabled or before the first tick. `today` and the per-5-min minute
  totals come from the CSV for the local day; `series` is downsampled to ≤ 500 points.
- **POST** `{"action":"save","enabled":bool,"warn_c":n,"throttle_c":n}` → validate, persist, raise
  the reload flag. Session auth (CGI default).

## Platform notes

- `#!/bin/sh`; BusyBox 1.31 safe — no `name (` in awk, no octal from leading zeros, no regex in jq,
  `date -d` only parses `YYYY-MM-DD hh:mm:ss`.
- Cross-user reads: root (poller) writes `/usrdata/qmanager/*` and `/tmp/qmanager_thermal.json` at
  0644; the CGI reads them as `www-data`. No sudo helper is needed (no root action).
- Alert plumbing: the event name `thermal` is wired into the alert catalog/routing by the
  coordinator; the tick calls `_ae_effective_send`/`_ae_dispatch` exactly like `watch.sh`.
