# Modem calibration (EFS) backup

> **Applies to:** RM520N-EU (raw NAND, `erasesize` 0x40000) · backend tested off-device (BusyBox 1.36 `sh`, stub `/proc/mtd`, fake mtd files, stub `nanddump`/`qcmd`/`df`/`sudo`, CGI run as uid 33); not run on BusyBox 1.31 or on hardware. Other models: the partition names are read from `/proc/mtd`, so a modem without them reports `no_mtd`.

Copies seven small flash partitions (`mibib rawdata sys_rev cust_info devinfo sec misc`: partition table, device and factory data) into one `.tar.gz` on `/usrdata`, so the owner can download it. **Flash is only ever read.** There is no restore: putting the data back needs Qualcomm EDL tools, outside the web UI.

> ⚠️ **`efs2` is deliberately not backed up.** It holds the IMEI, RF calibration and NV items, which is what the feature was first meant to save. On an RM520N-EU (firmware `RM520NEUDAR03A09M4G_A0.300.A0.300`) **even `dd if=/dev/mtd2ro of=/dev/null` resets the modem within seconds, every time**, whether run by hand or by the helper; `misc` (1.25 MB) and the other six read fine through both `dd` and `nanddump`. Measured over SSH with a `sync`-ed step log: the last line before the reset was the `dd efs2 start` entry, with ~56 MB of RAM and ~80 MB of flash free, so it is not memory or space. The cause is not known (the modem's own subsystem owns that region). Do not add `efs2` back to `EB_PARTS` without proving a safe read method on the device first. Another route (Quectel AT commands that save NV) is untested.

## Files

| Item | Value |
|------|-------|
| Root helper | `usr/bin/qmanager_efs_backup` — verbs `create`, `status`, `path`, `delete`, `stream`, internal `job` |
| CGI | `system/efs_backup.sh` — GET state; `GET ?download=1`; POST `{"action":"create"}` / `{"action":"delete"}` |
| Archive dir | `/usrdata/qmanager/efs_backup/` (root, 0700): `qm-efs-<model>-<YYYYmmdd-HHMM>.tar.gz` (0600), `state.json` (0600), `.work/` while a run is active |
| `/tmp` | `qmanager_efs_backup.pid` (job pid, 0644), `qmanager_efs_backup.pid.started` (start marker, left behind), `qmanager_efs_backup.json` (progress, 0644, removed when the job ends) |

## Contract

GET: `{success, running, progress {step, total, phase "read"|"pack", name}|null, archive|null, last_error|null}`. `running` comes from the pid file checked by name (`pid_is`), never from the progress file. `progress` is null while not running and also in the instant before the job's first write.

`archive`: `{name, size (bytes of the file), created (epoch), sha256_archive, result "complete"|"partial", tool "nanddump"|"dd", model, firmware, imei_present, partitions[{name, mtd, size, bytes, sha256, error|null}]}`. `size` of a partition is its size in `/proc/mtd`, `bytes` what was read. Without `state.json` the helper still reports an archive found on disk, with `created` = file mtime and every other field null (`partitions: null`).

POST replies carry the helper's verdict: `create` → `{success:true, started:true}` or `{success:false, error}` with `error` one of `busy`, `no_space` (adds `need_kb`, `free_kb`), `no_mtd`, `space_unknown`, `failed`; `delete` → `{success:true}` or `busy`. The CGI adds a plain-words `detail` to a failure. `last_error` (from `state.json`) is the reason the last run produced nothing new: `read_failed` (no partition could be read), `no_space`, `pack_failed`, `no_mtd`, `failed` (`efs2_failed` came from older versions). A successful run clears it.

`?download=1` answers `404` JSON `no_backup` when there is nothing; otherwise the helper's `stream` verb writes the whole response (`Content-Type: application/gzip`, `Content-Disposition: attachment; filename="<name>"`, `Content-Length`, then the bytes) so the file is opened once and the length always matches the bytes sent. The CGI does not print its own headers on that path.

## Invariants

- **Partition lookup is by name** from `/proc/mtd` at run time, exact match (`efs2` never matches `efs2_backup`); no index is hard-coded. Wanted, in this order: `mibib rawdata sys_rev cust_info devinfo sec misc`. A name that is not listed gets `error: "not_found"`; if none is listed the run is refused with `no_mtd`.
- **Read only:** `nanddump --bb=skipbad --omitoob -f FILE /dev/mtdN` when `nanddump` is in `/usr/sbin`, `/sbin`, `/opt/sbin` or on `PATH`, else `dd if=/dev/mtdNro of=FILE bs=256k`. The helper never writes to a device node. A partition with an error is left out of the archive and listed with `error` (`read_failed`, `short_read` for `dd` returning fewer bytes than the partition size, `empty_read`, `not_found`, `hash_failed`); the others continue.
- **`result` is `complete`** for every run that reads at least one partition (`partial` only appears in archives made by earlier versions, which still show the old "no efs2" verdict). When nothing was readable the old archive stays and `last_error` is `read_failed`; a run that would go below the free-space reserve stops with `no_space`.
- **Space:** the modem's writable flash is one ~124 MB volume shared with every QManager file, so the run must never fill it. Partitions are read **one at a time**: each raw copy is gzipped to `<name>.bin.gz` (the sha256 in the manifest is of the raw bytes) and the raw file is removed before the next is read, so the peak is the largest raw copy plus the compressed files so far. `create` refuses with `no_space` unless free space (`df -Pk`) is at least `EB_RESERVE_KB` (20 MB) + the largest partition + half the summed size (a pessimistic compressed estimate) + what the directory already holds (the previous archive stays until the new one is in place). The job re-checks before every partition and again before packing (compressed files + reserve) and stops with `last_error: no_space` rather than go below the reserve. The CGI turns `need_kb`/`free_kb` into `detail` = `"<need MB>/<free MB>"`, which the card shows as "Needs about N MB, only M MB is free"; an unreadable `df` answer is `space_unknown`. An earlier version made all raw copies plus the archive at once (2 × the summed size) and could leave the volume almost full; a modem reboot during it was reported.
- **The IMEI value is never stored** (manifest, state, log). `imei_present` is true when `AT+CGSN` returns a non-zero 14+ digit line. Model, firmware and that check use `qcmd` (`AT+CGMM`, `AT+QGMR`, `AT+CGSN`) best effort; a failure gives model `modem` and an empty firmware. Without `efs2` the archive should not hold the IMEI, but `devinfo`/`cust_info` hold device and factory data, so it is root-only on the modem and the UI warns the owner to keep the download private.
- **One archive:** the new file is written as `.<name>.tmp`, `mv`-ed into place, and every other `qm-efs-*.tar.gz` is then removed. The archive holds `manifest.json` (`created`, `qmanager_version`, `model`, `firmware`, `imei_present`, `tool`, `partitions`) and one `<partition>.bin.gz` per partition that was read (each gzip-compressed on its own; `gunzip` gives the raw dump, whose sha256 is in the manifest).
- **Job:** `create` starts `job` in its own session under `nice -n 19` (`renice` when `nice` is absent), claims the pid file with a no-clobber create (a stale or reused pid is replaced once), waits up to 5 s for it, and returns. The job ends with the work dir, the progress file and the pid file removed. `delete` and a second `create` while it runs answer `busy`.
- **Trust:** the helper runs as root through sudo, takes no path arguments, and drops every `EB_*` variable when `SUDO_USER` is set. The dir is 0700, so `www-data` reaches the archive only through `status` and `stream`.
- Tunables for off-device tests (env, ignored under sudo): `EB_DIR`, `EB_PID`, `EB_PROGRESS`, `EB_PROC_MTD`, `EB_DEV`, `EB_VERSION_FILE`, `EB_NAND_DIRS`; the CGI reads `EB_HELPER`, `EB_PID`, `EB_PROGRESS`.

## Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_efs_backup`
- uninstall: remove `/tmp/qmanager_efs_backup*`. Keep `/usrdata/qmanager/efs_backup/` (it can be the only copy of the owner's IMEI and calibration) and say where it is; the final `rmdir` of `/usrdata/qmanager` then fails harmlessly.

## Saving to the device you browse from

The card's **Save to this device** button (also an action on the "backup created" toast) fetches the archive with `authFetch` (`useEfsBackup().download()`), checks that the byte count equals `Content-Length` and is not zero, and only then hands it to the browser's own save dialog through an object URL, so the file lands on the phone or computer that opened QManager. If the **Remove it from the modem after saving** checkbox is ticked (default), the modem's copy is then deleted with the normal `delete` action; a cut-short download (`save_incomplete`) never deletes anything. One toast announces the whole outcome (saved; saved and removed; saved but not removed; or failed). The modem still needs the temporary space from the Space rule while the backup is being built.
