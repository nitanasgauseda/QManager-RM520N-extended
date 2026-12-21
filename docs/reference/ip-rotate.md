# New public IP (rotation)

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh` and bash, stub `qcmd` / `ping` / `curl` / `ip`, real `sudo` as `www-data`); not yet run on hardware

Asks the carrier for a new address by re-activating the data context, on a schedule or on demand ("Rotate now"), and records the old and new address. With IP Passthrough on, it also makes the router behind the modem take the new address. Off by default; the manual run works while the schedule is off.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/ip_rotate.sh` — `ip_rotate_tick` (poller, once a minute), `ip_rotate_config`, `ip_rotate_next_run`, `ip_rotate_state_stamp` |
| Root worker | `usr/bin/qmanager_ip_rotate` — verbs `now`, `restore` (internal), `job` (internal) |
| CGI | `network/ip_rotate.sh` — GET state; POST `save`, `now` |
| Config | `/etc/qmanager/ip_rotate.json` `{enabled, mode interval\|daily, interval_h 1-24, hour 0-23}`; missing file = `{false, interval, 6, 4}` |
| State | `/etc/qmanager/ip_rotate_state.json` `{last_run_date, last_launch}` (written when a run starts, by the tick and by the worker) |
| Result | `/etc/qmanager/ip_rotate_last.json`; history `/usrdata/qmanager/ip_rotate_history.ndjson` (last 20, oldest first) |
| Runtime | `/tmp/qmanager_ip_rotate.pid`, `/tmp/qmanager_ip_rotate.json` (progress), `/tmp/qmanager_ip_rotate.pdn` (marker, see below) — all removed when the worker exits normally |

## Contract

GET: `{success, config, running, progress: {step, total, label}|null, last, history[], next_run}`. `history` is newest first. `next_run` is an epoch, or `null` when the schedule is off or the clock is not set.

`last` and each history line: `{t, old_v4, new_v4, old_v6, new_v6, changed, duration_s, ippt, ippt_host_ok, error}`. `t` is the finish time. `ippt` is true when IP Passthrough was on and the router step ran; `ippt_host_ok` is `true` / `false` then, else `null`. `error` is `null` or one of `busy`, `no_data`, `read_failed`, `reconnect_failed`, `no_data_after`, `stopped`.

POST `save` takes any of `enabled`, `mode`, `interval_h`, `hour`, validates each, keeps the rest. POST `now` returns the helper's `{"success":true}`, `{"success":false,"error":"already_running"}` or `"busy"` (band finder running) at once; the run continues in its own session.

## Invariants

- **Primitives, least disruptive first.** Level 1 is `AT+CGACT=0,<cid>` then `AT+CGACT=1,<cid>` (the data context only, as `cellular/apn.sh` toggle does). If the address is unchanged, level 2 repeats with the watchdog's first step, `AT+COPS=2` / `AT+COPS=0`, then `AT+CGACT=1`. Level 2 also runs when level 1 gives no data. `AT+CFUN` is never used.
- **Addresses.** `AT+CGPADDR;+QMAP="WWAN"` (the broker refuses the compound while QMAP is unsafe; the worker then reads plain `AT+CGPADDR`, IPv4 only, as `detect_active_cid` does). `old_*` / `new_*` are the public addresses from `api.ipify.org` / `api6.ipify.org` (fallback `icanhazip`) when both lookups worked, else the carrier addresses from the modem; the pair never mixes the two. `changed` is decided on IPv4 when one was read, else on IPv6. A carrier behind CGNAT can keep the same public address while the modem address changes.
- **Watchdog pause.** `qmanager_watchcat` `check_locked` returns locked while the pid in `/tmp/qmanager_ip_rotate.pid` is alive (checked by name with `pid_is`). The worker also raises `/tmp/qmanager_recovery_active` with its pid, so outage alerts are suppressed as in a watchdog recovery.
- **Always put the context back.** `/tmp/qmanager_ip_rotate.pdn` (`<level> <cid>`) exists from just before the first deactivation until the context is active again. TERM re-activates it before the worker leaves (`error: stopped`). If the worker is killed hard, the poller tick (up to 5 tries per boot) or the next run runs `restore`, which also clears a dead recovery flag. `/tmp` is empty after a reboot.
- **IP Passthrough.** Mode comes from `ippt_config.json`, else the boot cache `.device.ippt_mode` in `/tmp/qmanager_status.json`. If the carrier address changed, the Ethernet link (`eth0`; `usb0` in USB mode) is bounced once, as `watch.sh` does, then the router must answer an ARP or ping for the new carrier address from `bridge0` within 60 s (`ippt_host_ok`). If the address did not change, the host is probed for 9 s first and the link is bounced only when it is silent. The USB probe is best effort: `false` there does not prove the host is down.
- **Schedule.** `interval` counts from the later of the last run start and boot, so a reboot (which changes the address anyway) restarts the interval. `daily` runs once in the configured local hour. The tick needs 300 s of uptime, a set clock (after Nov 2023) and `conn_internet_available=true`. Cost: a `/proc/uptime` read per cycle, one config read and a `date` per minute.
- **No concurrent runs.** `now` is refused while the band finder runs; the job checks again and ends with `busy`.
- **Not verified on hardware:** that `AT+CGACT=0` on the `+QMAP="WWAN"` context is not re-dialled by QCMAP before `AT+CGACT=1`, and how often a carrier hands out a different address. Both decide how often level 2 runs.

## Interaction with other code

`watch.sh` (`_wt_check_ippt`) also bounces the Ethernet link about 20 s after it sees a new carrier address in IP Passthrough (at most every 10 min), and raises its own `public_ip_changed` event and alert. After a rotation the router can therefore see a second link bounce shortly after the first; it is harmless but not suppressed.

## Needs from the installer (not in this change)

- poller: `. /usr/lib/qmanager/ip_rotate.sh` (with a no-op `ip_rotate_tick` fallback) and one `ip_rotate_tick` call per cycle, after `integrity_tick`.
- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_ip_rotate`
- uninstall: remove `/etc/qmanager/ip_rotate.json`, `ip_rotate_state.json`, `ip_rotate_last.json`, `/usrdata/qmanager/ip_rotate_history.ndjson`, and `/tmp/qmanager_ip_rotate*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.

- **No double bounce.** After it restarts the Ethernet link for a new carrier address, `qmanager_ip_rotate` writes that address to `/tmp/qmanager_ip_rotate_renewed`; `watch.sh`'s IP Passthrough renew (`_wt_check_ippt`) sees the same address, deletes the file and skips its own restart.
