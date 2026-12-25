# GPS (GNSS)

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh` and bash, stub `qcmd` / `date`); not yet run on hardware

Optional GNSS receiver use: live position and satellites, clock set from GPS, jamming / spoofing detection, home position, geofence and a drive track. Off by default; every surface handles "on, no fix".

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/gnss.sh` — `gnss_tick` (poller, after `homeauto_tick`), `gnss_config`, `gnss_start` / `gnss_stop`, `gnss_home`, `gnss_home_write`, `gnss_dist` |
| Root helper | `usr/bin/qmanager_gnss` — verbs `on`, `off`, `set-home`, `clear-track <YYYY-MM-DD>` |
| CGI | `cellular/gnss.sh` — GET state, GET `?track=YYYY-MM-DD`; POST `save`, `on`, `off`, `set_home`, `clear_track` |
| Config | `/etc/qmanager/gnss.json` `{enabled, time_sync, jam_alerts, track, geofence{enabled, radius_m 50-50000}}`; missing file = defaults (off, time_sync and jam_alerts on, radius 500) |
| Status | `/tmp/qmanager_gnss.json` (poller, removed when GPS is turned off); `/tmp/qmanager_gnss_config.txt` (`AT+QGPSCFG="gnssconfig"` line); `/tmp/qmanager_gnss_fixes` (`uptime lat lon` of recent good fixes, trimmed to 60 lines); `/tmp/qmanager_gnss_reload` (flag from the CGI / helper) |
| Persistent (root) | `/usrdata/qmanager/gnss_baseline.json` `{sv[], cn10[]}` (max 288 five-minute samples), `gnss_events.log` (JSON lines, max 2000), `gnss_home_auto` (marker: home was auto-set once), `gnss_track/YYYY-MM-DD.csv` |
| Home | `.home` in the tower-map config (`CG_TOWER_CONF`); other keys are kept |

## Contract

GET: `{success, config, status|null, events[], home{lat,lon}|null, track_days[], gnssconfig|null}`. `events` are the last 50 log lines, **newest first**; `track_days` newest first. `status` is `null` unless `config.enabled` and the poller has written it; the CGI adds `age_s` (uptime now minus `updated`).

`status`: `enabled, running, fix none|2d|3d, lat, lon, alt_m, hdop, speed_kmh, sats_used, sats_view, cn0_avg, cn0_max, utc (epoch|null), clock_offset_s, time_synced_at, interference{state ok|degraded|jammed|spoofed|unknown, since}, constellations{gps,galileo,glonass,beidou,qzss}, sats[{sys,prn,snr|null}] (strongest first, max 40), updated (uptime s)`.

`GET ?track=` → `{success, points[{t,lat,lon,speed,net,band,rsrp,sinr}]}`, at most 2000 points (stride sampling, last point kept). POST replies carry `config` (`set_home` carries `home`). `on` fails with `start_failed` and leaves the config alone. `off` always records `enabled:false`; `stopped:false` means the receiver did not answer and the poller stops it on its next pass.

## Invariants

- **`qcmd` hides the CME code**, so 504 / 505 / 516 are never seen. `AT+QGPS=1` and `AT+QGPSEND` failures are settled with `AT+QGPS?`; a failed `AT+QGPSLOC=2` is "no fix", and `AT+QGPS?` (at most once a minute) tells "receiver off" (then it is started again). `modem_busy` skips the sample.
- **Cadence:** `AT+QGPSLOC=2` every 10 s, `AT+QGPSGNMEA="GSV"` every 30 s, only while enabled. Disabled: builtins only, config re-read every 60 s or when the reload flag appears. The receiver is started on the first pass after the poller starts (GPS is off after a modem reboot).
- **`enabled` changes only through `on` / `off`** (receiver and config together); `save` ignores it.
- **Clock:** set with `date -u -s` from a 3D fix when `time_sync`, at most once per 10 min: always when the clock is before Nov 2023; when GPS is more than 60 s ahead of a sane clock **only while the baseline is not ready**, so a spoofed time cannot step the clock once the detector can judge it. A sane clock is never stepped back; the offset is reported in `clock_offset_s`.
- **Detector** (stationary only, speed under 5 km/h): baseline = median of up to 288 five-minute samples of satellites in view and C/N0 (tenths of dB-Hz), kept only while the state is ok / unknown. Under 72 samples (6 h) the state is `unknown`. `degraded`: C/N0 8 dB under baseline or satellites under 50 % of baseline, 2 min. `jammed`: no fix and C/N0 12 dB under baseline or no satellite with signal, baseline of at least 6 satellites, 2 min. `spoofed`: fix over 2 km from home (tower-map home, else the mean of the last 30 good fixes) or GPS time over 30 s off a sane clock, 30 s. Priority spoofed > jammed > degraded; leaving a state needs 2 min. Moving, receiver off or no GSV data keep the current state.
- **Log:** every transition except unknown <-> ok is one line in `gnss_events.log`. Entering jammed / spoofed adds an event (type `gnss`); with `jam_alerts` it also alerts. Alerts use the Cell Guard routing (`suspicious_cell`) and are labelled `gnss`.
- **Home:** `set-home` (and the automatic one) uses the mean of the last 30 stationary 3D fixes with HDOP at most 2. Manual needs at least 6 fixes, the newest under 120 s old. Automatic needs 30, runs only when there is no home and never again once `gnss_home_auto` exists.
- **Geofence:** 3 consecutive samples on the other side of `radius_m` flip the state; one alert and one event per flip.
- **Track:** when `track` and speed is 5 km/h or more, one row per sample in the local day's file. Signal columns come from `/tmp/qmanager_status.json` (NR values on 5G-SA, LTE values otherwise; `band` is the carrier-component list). Files older than 30 days go, then the oldest until under 20 MB; the pass runs on the first row and hourly.
- **Cell Guard:** `_cg_check_nitz` compares the network time with GPS time when the status holds a 3D fix updated under 60 s ago; otherwise with the HTTPS `Date` header as before.
- Tunables for off-device tests (env; the helper unsets `GN_*` under sudo): `GN_SAMPLE` 10, `GN_GSV_EVERY` 30, `GN_BASE_EVERY` 300, `GN_BASE_READY` 72, `GN_HOLD` 120, `GN_UPTIME`, path overrides.

## Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_gnss`
- uninstall: remove `/etc/qmanager/gnss.json`, `/usrdata/qmanager/gnss_baseline.json`, `gnss_events.log`, `gnss_home_auto`, `gnss_track/`, and `/tmp/qmanager_gnss*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.

## Validation (since eu.12)

`_gn_coord_ok` (±90, ±180 with decimals), `gnss_date_ok` (day exists, leap years) and `gnss_day_ok` (track file names) guard the receiver's answers, the stored home and the track requests.
