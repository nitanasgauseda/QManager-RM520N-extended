# Stealth (RF off / deregister)

Turns the cellular radio off on demand, so the modem stops transmitting. Operational
action, not a persisted toggle. Off by default.

## Files
- `scripts/usr/bin/qmanager_stealth` — root helper (`on`, `off`, `status`).
- `scripts/www/cgi-bin/quecmanager/cellular/stealth.sh` — CGI (GET state, POST on/off),
  calls the helper via bare-path sudo.

## How it works
- `on` records the current `AT+COPS?` / `AT+CFUN?` state into
  `/etc/qmanager/stealth_state.json`, then `AT+CFUN=4` (RF off). Mode `deregister` uses
  `AT+COPS=2` instead. Writes `/tmp/qmanager_stealth.json` `{active,mode,since}` and returns
  at once (does not wait for anything).
- `off` restores `AT+CFUN=1` (and `AT+COPS=0` when the saved mode was deregister/autosel),
  waits up to 60 s for data, clears the active file.

## Invariants
- NEVER `AT+CFUN=1,1` (that reboots the modem). Writes no NV/flash.
- Cutting cellular data does not cut the local link: the dashboard is reached over the
  Ethernet/USB LAN side or Tailscale, so QManager stays reachable to turn it back on.
- `on` refuses while the band finder or IP rotation pid is alive, and while already active;
  `off` is always allowed.
- The watchdog skips recovery while `/tmp/qmanager_stealth.json` is active
  (`qmanager_watchcat`), so it does not fight the deliberate RF-off.

## Restore details

`on` saves `cops_mode` and the sanitised `cops_args` (`<mode>,<fmt>,"<oper>"[,<act>]`) beside `cfun`. `off` sends `AT+CFUN=1` first and, if the modem does not confirm, **stays active** and returns `cfun_restore_failed` so it can be retried. For `deregister` it then puts the network selection back: a manual choice (COPS mode 1 or 4) returns as saved, anything else as `AT+COPS=0`. The saved-state file is deleted once restored. Uninstall runs `qmanager_stealth off` before the services stop, so a removed QManager never leaves the radio off.
