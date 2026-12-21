# File integrity monitor

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh`, `awk`, `find`, `stat`, bash 5.2 for the tick, stub alert path); not yet run on hardware

Optional daily check that the files which decide who can log in and what runs at boot have not changed since a baseline. Off by default. QManager's own updates are recognised and do not alarm.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/integrity.sh` — `integrity_tick` (poller, after `gnss_tick`), `integrity_scan`, `integrity_diff`, `integrity_rebase_group`, `integrity_result`, `integrity_alert_text`, `integrity_config`, `integrity_header`, `integrity_version` |
| Root helper | `usr/bin/qmanager_integrity` — verbs `enable`, `disable`, `baseline`, `check`, `accept`, internal `job <check\|baseline>` |
| CGI | `system/integrity.sh` — GET state; POST `{"action":"save","enabled","hour"}`, `check`, `accept`, `baseline` |
| Config | `/etc/qmanager/integrity.json` `{"enabled":false,"hour":3}`; missing or broken file = defaults (off, 03:00); `hour` is local 0-23 |
| Baseline | `/usrdata/qmanager/integrity/baseline.txt`: header `#qmanager-integrity 1`, `#version=`, `#at=` (epoch), `#files=`, then one `path\|sha256\|mode\|uid\|gid\|size` line per file, sorted |
| Persistent (root, 0644 in a 0755 dir) | `last.json` (last result), `current.txt` (full scan of the last check that found changes, same format; what `accept` promotes), `alert.txt` (message waiting for the poller), `alerted` (fingerprint of the last alerted change set), `last_run_date` (`YYYY-MM-DD` of the last scheduled start) |
| `/tmp` | `qmanager_integrity.pid`, `qmanager_integrity.pid.started` (start marker), `qmanager_integrity.json` (progress), `qmanager_integrity.XXXXXX/` (scan work dir); all removed when the job ends except the marker |

## Contract

GET: `{success, config, running, kind "check"|"baseline"|null, progress 0-100|null, baseline {at, files}|null, last|null}`. `running` comes from the pid file (checked by name), never from the progress file.

`last`: `{checked_at, duration_s, files, baseline_at, qmanager_updated, added[{path,group}], removed[{path,group}], changed[{path,group,what[]}], counts{added,removed,changed}, groups{accounts,startup,system,qmanager,entware}}`. `what` is any of `content`, `mode`, `owner`, `size`, `link`. Each list holds at most 200 entries, ordered accounts, startup, system, qmanager, entware, then by path; `counts` and `groups` are the totals, so a chip never depends on the capped lists. `groups` counts added + removed + changed.

POST replies carry the helper's verdict plus `config`: `save` turns the monitor on or off only when `enabled` changes (the hour is written first); `enable` and `baseline` answer `{started:true}` or `busy`; `check` answers `{started, kind}` (`started:false` = one is already running; with no usable baseline it builds one and `kind` is `baseline`); `accept` answers `nothing_to_accept` when no check found changes.

## Invariants

- **Watched set** (files only; a symlink is recorded as `link:<target>` in the sha column and never followed, a watched root that is itself a symlink is recorded as one entry): `/bin /sbin /usr/bin /usr/sbin /lib/systemd/system /etc/systemd/system /etc/init.d /etc/passwd /etc/shadow /etc/group /etc/sudoers /etc/sudoers.d /etc/profile /etc/rc.local /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys /etc/crontabs /var/spool/cron /usr/lib/qmanager /www/cgi-bin /usrdata/qmanager/www/cgi-bin /opt/bin /opt/sbin /opt/etc/init.d`. The installer puts the CGIs in `/usrdata/qmanager/www/cgi-bin`, so that path is watched next to the spec's `/www/cgi-bin`. Sockets, FIFOs and devices are skipped.
- **Groups** come from one awk function (`grp` in `integrity.sh`): `qmanager` = `/usr/lib/qmanager`, both CGI trees, `/usr/bin/qmanager_*`, `/etc/sudoers.d/qmanager`, and units / init scripts whose name starts with `qmanager` (so an update that rewrites its own units is not a startup alarm); `entware` = everything under `/opt`; `accounts` = passwd, shadow, group, sudoers, `sudoers.d`, `authorized_keys`; `startup` = the other systemd and init.d files, `rc.local`, `profile`, cron; `system` = the rest.
- **QManager update:** the baseline header stores `/etc/qmanager/VERSION` plus that file's mtime (`v0.1.5@1767225600`). Every install rewrites the file, so a reinstall of the same version counts as an update too. When the stamp differs at check time, the `qmanager` group of the baseline is replaced by the scan before comparing (the baseline is rewritten with the new version and its old `at`), and `qmanager_updated` is true. Other groups are compared as they were. Unchanged version = a `qmanager` change is reported, not hidden.
- **Install in progress:** while `VERSION.pending` exists nothing is re-baselined and `qmanager` changes do not alert (they are still listed); a scan during which the stamp changed is dropped.
- **Alert:** every unexpected change alerts, `qmanager` included. `integrity_alertable` leaves out what QManager changes itself at run time: `*.wants/qmanager*` links to the unit of the same name, `qmanager-*.timer`, and `qmanager-console.service` when it equals the copy in `/usr/lib/qmanager`. The job writes `alert.txt` (counts per group, accounts and startup first, at most 5 paths) when monitoring is on and the set of changes differs from `alerted` (fingerprint over the group, path, kind and the new record, so a second edit of the same file alerts again); the poller tick delivers it as event `integrity` through the routed channels and removes the file. No alertable change clears `alerted`. The same unreviewed change does not alert every day.
- **`accept` promotes `current.txt`**, the scan the user reviewed, with its own version; it never rescans, so a change made after the check shows up in the next check. It refuses while a job runs. `baseline` and `enable` rescan.
- **Schedule:** `integrity_tick` reads `/proc/uptime` each cycle; once a minute it delivers a pending alert and reads the config; at the configured local hour, with a clock after Nov 2023, no job running and `last_run_date` not today, it writes `last_run_date` and starts `qmanager_integrity check` detached. A boot after that hour skips the day. A manual check does not move `last_run_date`.
- **Job:** claims the pid file with a no-clobber create (stale pid replaced once), runs under `renice 19` and `ionice -c 3` when those applets exist, scans each watched root with `find -exec ... +` (`;` when the probe fails; `IT_EXEC_END` forces one) writing progress after each root, and ends with the pid and progress files removed. `disable` sends TERM; a job still scanning stops after the current root and writes nothing. `/tmp` work dirs come from `mktemp -d`.
- **Path encoding:** `%` `|` and tab in a path are stored as `%25` `%7C` `%09`; the result decodes the first two and shows a tab as `%09`. A file name with a line break is tracked under its first line only.
- **Cost:** 6 400 files (2 KB each) scanned in 1-2 s with `+` and 19 s with `;` on a workstation; expect a few minutes on the modem at nice 19. Writes to flash: the baseline only when it changes, `current.txt` only while changes are pending.
- **Trust:** the helper runs as root through sudo and unsets `IT_*` from the caller's environment; it takes no path arguments. The config is www-data writable (like the other `/etc/qmanager` files), so a compromised web user can turn the monitor off or accept changes; the baseline itself is root-only.
- Tunables for off-device tests (env, ignored under sudo): `IT_ROOT` (prefix for every watched path), `IT_CONFIG`, `IT_DIR`, `IT_PID`, `IT_PROGRESS`, `IT_VERSION_FILE`, `IT_BIN`, `IT_UPTIME`, `IT_CAP`, `IT_EXEC_END`.

## Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_integrity`
- uninstall: remove `/etc/qmanager/integrity.json`, `/usrdata/qmanager/integrity/`, and `/tmp/qmanager_integrity*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.
- alert routing and Alerts UI: event names `integrity` (already in `alert_engine.sh`).

- QManager files changed without a version change (tampering) alert as a warning; files changed by an update are re-baselined first and never alert.
