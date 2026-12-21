# Band finder

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh`, stub `qcmd` / `speedtest` / `ping`); not yet run on hardware

Optional weekly (or manual) test of a few band-lock combinations. It measures each with an Ookla speed test, always puts the original locks back, and can apply a clearly faster combination. Off by default.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/band_finder.sh` — `band_finder_tick` (poller, once a minute), `band_finder_config`, `band_finder_next_run` |
| Root worker | `usr/bin/qmanager_band_finder` — verbs `run`, `stop`, `restore`, `job` (internal) |
| CGI | `bands/finder.sh` — GET state; POST `save`, `run`, `stop` |
| Config | `/etc/qmanager/band_finder.json` `{enabled, apply_best, day 0-6 (Sun) or 7 = daily, hour 0-23}`; missing file = off |
| State | `/etc/qmanager/band_finder_state.json` `{last_run_date}` (written by the tick when it launches a run) |
| Result | `/etc/qmanager/band_finder_last.json` |
| Original locks | `/etc/qmanager/band_finder_baseline.json`, present only while test locks may be applied |
| Runtime | `/tmp/qmanager_band_finder.pid`, `/tmp/qmanager_band_finder.json` (progress), `/tmp/qmanager_band_finder.work/` — all removed when the worker exits |

## Contract

GET: `{success, config, running, progress: {step, total, label, phase}|null, last, next_run}`. `phase` is `prepare|connect|settle|test|apply|restore`.

`last`: `{started, finished, status: done|skipped|failed|stopped, reason, applied, winner: idx|null, candidates[]}`. `candidates[0]` is the current setup (mean of its two runs), so `winner` is never 0. Each candidate: `label, locks{lte_band, nsa_nr5g_band, nr5g_band}, dl_mbps, ul_mbps, ping_ms, score, bands, status ok|failed`.

`reason` codes: `no_speedtest`, `tower_lock`, `band_failover`, `speedtest_running`, `no_data`, `no_server`, `no_candidates` (skipped); `modem_error`, `baseline_failed`, `no_data_after_restore` (failed); `stopped_by_user` (stopped); `no_winner`, `apply_failed` (done); empty otherwise.

POST `run` / `stop` return the helper's JSON (`already_running`, `not_running`, or `{"success":true}`) at once.

## Invariants

- **Always restore.** Every exit path (done, skipped, failed, TERM) writes the original three locks back before the result file. Only locks that differ are written.
- **Crash recovery.** The original locks are saved to `band_finder_baseline.json` before the first write. If the worker is killed, the poller tick (once per boot) or `stop` runs `restore`; the next `job` also restores first.
- **Winner** = best `ok` candidate with `score` (dl + ul) at least 15 % above the baseline mean. The winner is applied only after the restore, only when `apply_best`, then `bands_arm_failover` runs as `bands/lock.sh` does. If data does not return within 180 s the original locks go back and `reason` is `apply_failed`.
- **A candidate that loses data** (no ping answer within 180 s of its write) is marked `failed` and the original locks are written back at once. If they do not bring data back, the run ends `failed`.
- **At most 6 candidates** including the baseline: LTE "without band X" for each carrier in use (only when at least 2 LTE bands are aggregated), then NR "only band Y" for each NR band in `AT+QCAINFO`; 2 NR slots are kept when both kinds exist.
- **Run now measures in the browser, scheduled runs on the modem** and stop with `cpu_limit` when the processor is the limit; see "Who measures" in [tower-finder.md](tower-finder.md).
- **Fixed Ookla server**, the first of `speedtest --servers`, chosen once per run. Cost is roughly 400 MB per test, up to 7 tests per run.
- The watchdog already pauses while the pid in `/tmp/qmanager_band_finder.pid` is alive (`qmanager_watchcat` `check_locked`). The pid is checked by name with `pid_is`.
- `run` returns once the job holds the pid file (up to 5 s); the job runs in its own session. The tick launches `run` detached and never waits.
- Tick cost: a `/proc/uptime` read per cycle; one config read and one `date` per minute; nothing before 300 s of uptime or while the clock is before Nov 2023.
- Tunables for off-device testing (env, root-only effect because the helper unsets `BF_*` under sudo): `BF_DROP_WAIT` 8, `BF_FAIL_AFTER` 180, `BF_SETTLE` 20, `BF_ST_TIMEOUT` 120, `BF_PING_HOST` 1.1.1.1.

## Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_band_finder`
- uninstall: remove `/etc/qmanager/band_finder*.json` and `/tmp/qmanager_band_finder*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.
