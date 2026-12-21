# Settings Backup & Restore

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device on BusyBox 1.31.1, not yet on hardware

`/system-settings/backup` downloads QManager's settings as one `.tar.gz` and restores such a file.

| Item | Value |
|------|-------|
| CGI | `system/backup.sh` — GET download, POST `?action=inspect\|restore` with the raw file as the body (max 2 MB) |
| Hook | `hooks/use-settings-backup.ts` |
| Page | `components/system-settings/backup/backup.tsx` |
| Manifest | `qmanager-backup.json` — `{format: 1, app: "QManager", version, model, created, files}` |
| Helper | `qmanager_secret_set status x` (root, via sudo) — booleans for which secrets exist |

- **Allowlist only.** `ALLOW_FILES` plus the `profiles/` and `scenarios/` folders. Device-bound state (IMEI backup, SIM registry, boot ids, logs, `auth.json`) is never included; symlinks are skipped on download.
- **Accepted but not restored** (`NO_RESTORE`): `ippt_config.json`, `apn_setting.json`, `tower_lock.json`, `active_scenario`. The modem holds the real value, so writing only the file would make the page show something that is not set. They stay in the download and come back in the response's `skipped`.
- **Profile IMEI is cleared** unless it equals this modem's `AT+CGSN`; an unreadable IMEI counts as different. Without this, the boot auto-apply would write another modem's IMEI. The response counts them in `imei_cleared`.
- **Units and timers are synced after the copy.** For each restored file, `svc_enable`/`svc_disable` follows the same keys as the installer's `enable_services` (Discord, Telegram commands, SMS forwarding, DNS Privacy, Rayhunter, Watchdog), and the scheduled-reboot and auto-update timers are armed or torn down through their helpers. Nothing is started; the reboot does that. A failure is listed in `not_applied`. A new config-gated unit needs a line here and in `enable_services`.
- **EU feature settings** (honeypot, hidden SMS, IP rotation, decoy traffic, band finder, security audit, integrity, GPS) are rewritten through each feature's own `*_config` reader; `tether_mask`, `tr069_block` and `sms_storage` through their validators; `homeauto.json` and `ddns.json` by rules copied from their CGIs. An invalid file goes to `skipped`. `duress.json` is never included. `ddns.json` is left out for a custom provider, because its URL can carry a password. The Prometheus `token_hash` is never exported, and a restore keeps this device's own.
- **Secrets never travel.** Tokens and passwords live in `/etc/qmanager-secrets`. On restore each `*_set` marker (`discord_bot.json`, `telegram_alerts.json` `token_set`; `email_alerts.json` `app_password_set`) is set from what this device actually holds, and the response lists `secrets_missing` (`mqtt_password`, `metrics_token` and `ddns_token` only when a restored setting uses them).
- **Validation before any write.** `gzip -t`; every `tar -tvf` line must be a regular file or directory with an allowlisted name and nothing after the name (rejects links, `..`, unknown folders); every JSON file (and `qmanager.conf`) must parse; the manifest must say `app: QManager, format: 1`. A failure changes nothing.
- **Writes** go through `<file>.restore.tmp` + `mv`; all reload flags are touched; the page then offers a reboot through the normal `/reboot/` hand-off.
