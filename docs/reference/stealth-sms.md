# Stealth SMS detector

> **Applies to:** RM520N-EU / RM520N-GL · backend proven off-device (BusyBox 1.36 awk, bash, stub `qcmd` with PDU fixtures); not yet run on hardware

Every 5 minutes the stored SMS are read in PDU mode and the ones a user never sees on a phone are logged: flash (class 0), type 0 ("silent"), replace, SIM data download, WAP push, application-port and message-waiting messages. The text of a message is never stored. Off by default.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/stealth_sms.sh` — `stealth_sms_tick` (poller), `ss_config`, `ss_limits`, `_ss_parse` (PDU reader), `_ss_job` |
| CGI | `cellular/stealth_sms.sh` — GET state; POST `save`, `check_now`, `clear_log` |
| Config | `/etc/qmanager/stealth_sms.json` `{enabled:false}` |
| Persistent (root) | `/usrdata/qmanager/stealth_sms.log` (NDJSON, max 500), `stealth_sms_seen` (md5 of `storage:index:epoch`, max 500) |
| Runtime | `/tmp/qmanager_stealth_sms.json` (last check), `_pending` (alert spool), `.pid`, flags `_now`, `_clear`, `_reload`, `_retry` |

No root helper and no sudoers line: the CGI only writes the config and flag files; the poller (root) does the work.

## Contract

GET: `{success, config, running, last_check|null, log[100], log_total, limits[{id,text}]}`; `log` is newest first. `last_check` = `{t, up, status, scanned, flagged, new, storages{ME,SM: "ok"|"unavailable"|null}, restore_failed, duration_s}`. POST `save {enabled}`; `check_now` → `{success, queued}` (`disabled` error when off); `clear_log` → queued, done by the poller (also while disabled).

Log line: `{"t","sender","kind","pid","dcs","port","len"}` — `t` is the message's own timestamp (UTC from the SCTS, device clock if absent), `len` the user-data length. `kind` is one of `class0 type0 replace sim_download wap_push port mwi`; priority sim_download > type0 > wap_push > port > replace > class0 > mwi.

## Invariants

- **Read:** per storage the compound `AT+CMGF=0;+CPMS="ME|SM";+CMGL=4` through `qcmd`. The previous `AT+CMGF?` mode and the preferred storage (`/etc/qmanager/sms_storage`) are restored afterwards (`AT+CMGF=<prev>;+CPMS="x","x","x"`, one retry). `modem_busy` / `scan_in_progress` ends the check as `busy` and retries after 60 s. An unavailable SIM storage is reported, not an error.
- **Cadence:** the tick gate is 3 s; first check 60 s of uptime after enabling, then every 300 s; config re-read every 60 s or on the reload flag. Disabled: builtins only. The check runs in a detached subshell tracked by pid file.
- **Alerts:** event `stealth_sms` per flagged message; the alert itself is rate-limited to one per 10 min with a count of the held ones ("N hidden SMS received since the last alert").
- **Limits:** type 0 and SIM-download messages are usually consumed by the modem before they reach storage, so they only show when it keeps them. `AT+CMGL=4` marks unread messages as read on the modem (the web UI keeps its own read state in the browser). MMS notifications (WAP push content type 0xBE) and later parts of a concatenated message are not flagged. Cell Guard's `_cg_check_sms` does a similar check, so it skips itself while this detector is enabled (one message, one alert).
- Tunables for off-device tests (env): `SS_*` (`SS_EVERY`, `SS_FIRST`, `SS_RETRY`, `SS_ALERT_EVERY`, `SS_UPTIME`, path overrides).

## Needs from the installer

Ship `stealth_sms.sh` and the CGI; uninstall removes `/etc/qmanager/stealth_sms.json`, `/usrdata/qmanager/stealth_sms*` and `/tmp/qmanager_stealth_sms*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.
