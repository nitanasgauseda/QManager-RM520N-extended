# Honeypot

> **Applies to:** RM520N-EU / RM520N-GL · backend proven off-device (BusyBox 1.36 `nc -ll -e` listeners, real iptables 1.8 nf_tables in a private network namespace with veth traffic); not yet run on hardware

Fake SSH, Telnet and HTTP services on chosen public ports of the cellular interface. Every connection is logged (credentials, banner, path, user agent); a source that connects `ban_after` times in 24 h is dropped. Off by default.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/honeypot.sh` — `honeypot_tick` (poller), `hp_config`, `hp_plan`, `hp_rules_on` / `hp_rules_off` / `hp_rules_check`, ban / hit / stats helpers |
| Handler | `usr/lib/qmanager/honeypot_handler.sh <local-port>` — one process per connection, run as root by `nc -ll -e /bin/sh` (or `tcpsvd`) |
| Root helper | `usr/bin/qmanager_honeypot` — `start`, `stop`, `unban <ip>`, `clear`; internal `rules`, `rules-off`, `rules-check`, `run` (supervisor) |
| CGI | `system/honeypot.sh` — GET state; POST `save`, `unban`, `clear_log` |
| Firewall | `qmanager_firewall` `extras_start` / `extras_stop` call `rules` / `rules-off`; `do_ensure` rebuilds when `/etc/qmanager/honeypot_on` exists and `rules-check` fails |
| Config | `/etc/qmanager/honeypot.json` `{enabled:false, ports:[22,23,2323,8080], autoban:true, ban_after:3}`; ports 1-9999, at most 8 |
| Flag | `/etc/qmanager/honeypot_on` (root): the rules are wanted; written by `start`, removed by `stop` |
| Persistent (root) | `/usrdata/qmanager/honeypot.log` (NDJSON, newest last, max 2000), `honeypot_stats.json`, `honeypot_bans.json` (array `{ip,t,port}`, max 256) |
| Runtime | `/tmp/qmanager_honeypot.pid` (supervisor), `.json` (state), `_ports` (confirmed listeners), `_hits` (`epoch ip`, counted over 24 h, file cut to the last 3000 lines past 4000), `_alerts` (spool `ip\|port\|hits`), `_fail` (start failed; tick backs off to 10 min), `_reload` (flag from the CGI), `/tmp/qmanager_honeypot/` (plan, ports, listeners, `slots/`); locks `/run/qmanager_honeypot.lock` (helper) and `/run/qmanager_honeypot_data.lock` (log / stats / bans) |
| Sudoers | `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_honeypot` |

## Contract

GET: `{success, config, running, status|null, stats, recent[50], bans[]}`. `status` = `{mode nc|tcpsvd, active[{port,local,proto,v6}], skipped[{port,reason}], v6, started}`, `null` unless the supervisor is alive. `skipped.reason`: `wan_blocked` (port in `wan_block.conf`), `web_ui` (80 / 443), `forwarded` (an existing nat DNAT / REDIRECT on that port), `lp_busy`, `listener_failed`. `stats` = `{total, unique_sources, bans, first, last, top_sources[{ip,count}], top_users[{value,count}], top_passwords[{value,count}], ports[{port,count}]}` (top 10). `recent` and `bans` are newest first.

Log line: `{"t","src","port","proto","user","pass","banner","path","ua"}`; fields that do not apply are `null`. HTTP keeps the method in `banner` and the path in `path`.

POST `save {enabled, ports, autoban, ban_after}` validates, writes the config (tmp + mv), then runs the helper `start` when enabling or when the ports changed, `stop` when disabling; the helper's reply (`mode`, `active`, `skipped`, or an `error`) is returned with `config`. Start errors: `no_ports`, `no_nat`, `no_listener`, `listener_failed`, `rules_failed`. `unban {ip}` → `{success, removed}`. `clear_log` empties the log, stats and hit file; bans stay.

## Invariants

- **Flow:** public port P (`-i rmnet+`) is REDIRECTed in nat `QMANAGER_HP` to local port `22000 + P`; the filter chain `QMANAGER_HP_IN` (INPUT position 1) jumps rmnet traffic to `QMANAGER_HP_BAN`, then per local port accepts `lo` and conntrack-DNAT (redirected) traffic and drops the rest, so a direct hit on the local port is never answered. Redirect rules are installed only for ports whose listener is confirmed LISTEN.
- **Never shadows the user's setup:** ports in `wan_block.conf`, 80 / 443 and ports with an existing DNAT / REDIRECT are skipped. Honeypot port 22 overrides the firewall's silent SSH drop on rmnet by design.
- **Listeners** bind all addresses (the cellular address changes on reconnect); the guard chain is what limits exposure. The supervisor respawns a dead listener within 3 s.
- **Untrusted input:** at most 512 bytes read per connection, printable ASCII only, telnet IAC stripped, user / pass cut to 32 and banner / path / UA to 120 characters; JSON is built with `jq --arg`. The handler runs as root: keep it free of `eval` and of any use of input in a command line.
- **Limits:** 4 concurrent connections (mkdir slots; extra ones are closed silently), 20 s per connection (in-shell watchdog; the blocked `dd` runs in the background so the TERM interrupts it). An idle connect with no data is counted as a hit but not logged.
- **Ban:** counted per connection in the EXIT trap; the TCP handshake is required, so a source cannot be spoofed into a ban. `hp_ban_safe` never bans loopback, link-local, multicast, the modem's own addresses or the default gateway. Bans survive a reboot (the list is re-applied by `rules`).
- **Alerts:** one `honeypot` alert per new banned source, summarised at most once an hour (up to 5 addresses); one event per ban (type `honeypot`).
- **IPv6** is used only when ip6tables nat works and the listener is present in `/proc/net/tcp6`. The last build's result is kept in `/tmp/qmanager_honeypot_v6` (`yes` / `no`); with `no`, `rules-check` does not ask for the IPv6 hooks, or the firewall would be rebuilt every 2 minutes on a kernel without ip6tables nat.
- **Stealth mode:** stealth drops echo requests, unreachables and outgoing RSTs only; honeypot connections end with FIN, so both work together.
- **IP passthrough:** the public address belongs to the router, so the honeypot sees nothing.
- **Security Check** (`fw_eval.awk`) sees listeners on the 22xxx ports. The conntrack-DNAT ACCEPT makes the evaluator report "uncertain" for them. `security.sh` should ignore the local ports listed in `/tmp/qmanager_honeypot.json` `.active[].local`.
- **Listener mode** is `tcpsvd` when the applet exists, otherwise `nc -ll -p P -e`. Neither applet was available to run on the device; check `busybox --list` on hardware.
- Tunables for off-device tests (env; the helper unsets `HP_*`, `QM_*`, `TCP*` under sudo): `HP_DIR`, `HP_RUN`, `HP_MAXCONN`, `HP_TIMEOUT`, `HP_GATE`, `HP_ALERT_EVERY`, `HP_UPTIME`, `HP_BIN`, `HP_HANDLER`.

## Needs from the installer

Ship `honeypot.sh`, `honeypot_handler.sh` (no exec bit needed) and `qmanager_honeypot` (exec); the sudoers line above; uninstall removes `/etc/qmanager/honeypot.json`, `honeypot_on`, `/usrdata/qmanager/honeypot*`, `/tmp/qmanager_honeypot*`, `/run/qmanager_honeypot*.lock` and runs `qmanager_honeypot stop` first (chains `QMANAGER_HP`, `QMANAGER_HP_IN`, `QMANAGER_HP_BAN`, IPv4 and IPv6). Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.
