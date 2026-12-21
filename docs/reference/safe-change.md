# Safe change ("Keep this change?")

> **Applies to:** RM520N-GL / RM520N-EU · written 2026-12 · tested with a stub modem only, not on a device

After an APN, band-lock or IP Passthrough save the shell shows a banner with a countdown. If nobody presses **Keep** in time, the modem restores the values from before the change. On by default; **System Settings → Protection** turns it off.

| Item | Where |
| --- | --- |
| Library (arm, confirm, tick) | `scripts/usr/lib/qmanager/safe_change.sh` |
| Restore worker (root) | `/usr/bin/qmanager_safe_change revert`, started by `safe_change_tick` in `qmanager_poller` |
| CGI | `system/safe_change.sh`: GET state; POST `confirm`, `revert`, `dismiss`, `set_enabled` |
| State | `/etc/qmanager/safe_change.json` (pending), `safe_change_last.json` (result until dismissed), `safe_change_off` (switch), `safe_change.lock` |
| UI | `hooks/use-safe-change.ts`, `components/safe-change-banner.tsx`, `components/system-settings/safe-change-row.tsx` |
| Events | `safe_change_reverted`, `safe_change_failed` |

## Invariants

- **Armed before the write, not after.** An attach that fails or never answers is the case that needs the undo. Only a write the modem refused (`cgdcont_failed`, `apn_busy`, a failed band write, a failed IPPT write) drops the protection, and only if this save created it.
- **The first `before` wins.** A second save of the same kind keeps the last confirmed value and restarts the window. Kinds share one deadline and one confirm.
- **Windows:** 120 s; APN 150 s, restarted when the attach cycle ends; IP Passthrough 300 s. Deadlines are uptime, so the 1970 clock does not matter. A new `boot_id` restarts the window, which is how IP Passthrough gets its time after its reboot.
- **Someone else's change is left alone.** If the live value is neither the new nor the old one (scenario, SIM profile), or the ICCID differs for APN, the item is reported as `kept` (`superseded`). A band list that Band Failover reset does not count as someone else's.
- **No repeat after a reboot.** The pending file is removed before an IP Passthrough restore reboots. Three failed starts end as `failed`.
- The tick waits while an update, a config restore or a profile apply runs.
- **Not covered:** SIM profiles, scenarios, tower and frequency locks, network mode, restores, and the legacy 6-slot APN save.
- No new sudo grant: the CGI only edits files www-data owns; the poller is already root.
