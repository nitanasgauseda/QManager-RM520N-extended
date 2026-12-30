# Watch checks: SIM change, roaming, public IP, outages, monthly report

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device on BusyBox 1.31.1 and bash (28 checks), not yet on hardware

The poller sources `usr/lib/qmanager/watch.sh` and calls `watch_check` every cycle, after `dns_privacy_watch`.

| Item | Value |
|------|-------|
| Library | `scripts/usr/lib/qmanager/watch.sh` |
| CGIs | `monitoring/watch.sh` (GET config + roaming state + public IP, POST `save` / `check_ip`), `monitoring/outages.sh` (GET `?days=7\|30\|90`) |
| Pages | Roaming card on `/monitoring/usage`, Public IP card on `/system-settings/security`, `/monitoring/outages` |
| Hooks | `hooks/use-watch.ts`, `hooks/use-outages.ts` |
| Config | `/etc/qmanager/watch.json` — `roaming {alert (default true), block (default false)}`, `public_ip {enabled (default true)}`; in backups |
| Status | `/tmp/qmanager_watch.json`, `/tmp/qmanager_pubip.json` (also read by the Telegram bot) |
| Outage log | `/etc/qmanager/outages.log` — `<start> <end> <eNB> <network type>`, one line per outage, appended on restore, trimmed to 2000 lines; open outage in `/tmp/qmanager_outage_open`, with a copy in `/etc/qmanager/outage_open` that survives a reboot |
| Month state | `/etc/qmanager/watch_month.json` — `{month, rx, tx}` Data Used counters at the month's start |
| Reload flag | `/tmp/qmanager_watch_reload` (also forces the next public IP lookup) |
| Alert events | `sim_change`, `roaming` (all channels on by default), `ip_change` (off), `monthly_report` (email, Telegram, Discord) |
| Network events | `sim_change`, `roaming`, `public_ip_changed`, `monthly_report` |

- **SIM.** The poller's boot check (`/tmp/qmanager_sim_swap_detected`, an ICCID not in the known set) alerts once per boot. A runtime ICCID change (slot switch, `read_sim_identity`) and `t2_sim_inserted` going `1` → `0` alert too; the `0` must still be there after 45 s, with a re-read in between, so a slot swap stays silent.
- **Roaming** is `stat 5` from `AT+CEREG?`, then `AT+C5GREG?`, then `AT+CREG?`, sent one at a time (an unsupported command fails a whole `;` chain), every 120 s. A change needs two readings in a row. MVNOs that register as roaming at home will trip it; the alert can be turned off.
- **Roaming block** is `FORWARD -j QMANAGER_ROAM` with `-o rmnet+ -j DROP`: it stops new connections from LAN devices; the modem's own traffic (IMS, SMS) is untouched. Flows already offloaded to IPA hardware may keep running. The rule is re-checked against iptables only every 120 s.
- **Public IP** is fetched in the background with `curl -s4` (api.ipify.org, then ipv4.icanhazip.com) every 30 min and whenever `t2_wan_ipv4` changes, only while the internet is up and the clock is set. CGNAT = the WAN address is private / 100.64.0.0/10, or differs from the public one.
- **Outages** follow `conn_internet_available` (the ping daemon's verdict), not the events.sh debounce. Nothing is recorded before the clock is set. An outage that ends in a reboot (watchdog Tier 4) is carried over and closed at the first real ping answer once the clock is set; time spent powered off during an outage counts as outage.
- **Monthly report** runs every 10 min; at the first check of a new month it builds the previous month from the outage log, the signal history day files (`/usrdata/qmanager/sighist/d<day>.csv`: average RSRP column 6, SINR column 8, most common eNB column 5) and the Data Used counter delta (a reset during the month counts from zero). The first run only seeds the state.
- **Uninstall** removes the `QMANAGER_ROAM` chain.

## IP Passthrough: router renew

- `_wt_check_ippt` (watch.sh), only when the boot query found Ethernet IP Passthrough (`boot_ippt_mode = eth`) and `watch.json .ippt.renew` is not `false`.
- Compares the poller's `t2_wan_ipv4` (Tier 2, `AT+QMAP="WWAN"`) with the last value; the first reading after a poller start is compared with `/etc/qmanager/ippt_last_ip` (written only on change), so a modem reboot that brings a new carrier IP is caught too.
- On a change: 20 s later `eth0` is set down and up again (3 s, in the background) so the router renews its DHCP lease and takes the new address. At least 60 s apart; a change inside that window is postponed, not dropped (it was 10 minutes, which could leave the router offline that long when the address changed twice after a boot).
- **The result is verified** (`_wt_ippt_verify`): 60 s later `arping` asks on `bridge0` whether the router holds the carrier IP. Silence restarts the link again, at most twice (next checks after 120 s and 180 s), then a `router_down` warning event. Skipped without `arping` or with no Ethernet carrier. Each step is logged as `IP Passthrough:` in `/tmp/qmanager.log`. Tested off-device with stubs only.
- Event `public_ip_changed` (info); alert through the `ip_change` routing (off by default).
- No AT command, no fork in the steady state (string compare per cycle).

## Router behind the modem

- `_wt_check_router` (watch.sh), every 60 s: a background `ping -c 1 -W 2 -I bridge0`, then `arping` if ping got no answer (a router firewall can drop ping, not ARP). Result line `<uptime in 1/100 s> <address> ok|fail|none` in `/tmp/qmanager_router.raw`, read on a later cycle, so the poller never waits.
- Address: `watch.json .router.address`; else in Ethernet IP Passthrough (`boot_ippt_mode = eth`) the carrier IP `t2_wan_ipv4` (the router holds it); else the only `lladdr` neighbour on `bridge0`. Several neighbours and no setting = `none` (state `unknown`).
- 3 misses in a row = `down` (event `router_down`, warning, alert `router`); one answer = `up` (event `router_up` only after a `down`). No `down` verdict in the first 300 s of uptime: after a power cut the router boots slower than the modem.
- `.router.alert == false` stops the probes (state `off`). Status `/tmp/qmanager_watch.json .router {state, since (epoch), address, auto}`.
- It sees a router that is off, frozen or unplugged. A router that still forwards but whose DHCP or DNS has crashed answers ping and is not caught.
- `monitoring/watch.sh` save merges into the existing `watch.json`, so keys the page does not edit (`ippt.renew`) are kept.
- After a late boot read (`retry_boot_qmap`), `boot_ippt_mode` turns `eth` some cycles into the run; the first reading is then compared with `ippt_last_ip` as usual, so a new carrier IP after a reboot still triggers the renew.
- **Carrier IP change is noticed early.** In `eth` passthrough `_wt_ippt_lan_watch` runs `ip -4 -o addr show dev bridge0` every 20 s (the bridge carries an address next to the carrier IP); a change touches `/tmp/qmanager_tier2_refresh`, so the poller re-reads the WAN IP on its next cycle. Measured before this: `router_down` fired 27 s before the poller saw the new IP.
- **Router probe during a change.** A failed probe is not counted when its target is no longer `t2_wan_ipv4`, or within 180 s of a carrier IP change (`_wt_rt_hold`); the change resets the failure count. The first counted miss also asks for a Tier 2 refresh. The probe tries `arping` before `ping`: the router on the test device drops ICMP on its WAN address but answers ARP.
- **Outage cause.** When the internet goes, `_wt_outage_cause` records one word from what the poller already holds (no AT command), checked in this order: `modem` (unreachable), `sim` (`t2_sim_inserted=0`), `no_network` (`service_status=searching`), `not_registered` (`limited`), `weak_signal` (RSRP ≤ -115 dBm, NR values in SA), `interference` (SINR ≤ -3 dB), else `data_session`. It is field 5 of the `outages.log` line; older lines have none and `outages.sh` returns `"-"`. The Outages page shows it in **Latest outages**.
- **Band details on the Outages page.** Each row is joined by `start` with `radio_events.sh?view=recoveries` (7d for 7 days, else 30d): the band before, the band it came back on or why that is not known, and who acted on the radio. A row without a match stays as it was. Rows carry `id="outage-<start>"`; the page scrolls to the one named in the URL hash once the rows are there.
