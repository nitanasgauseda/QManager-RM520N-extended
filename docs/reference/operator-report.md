# Operator Report

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device with made-up history and with a real `rb_ratio` answer of an RM520N-EU; not yet verified on hardware

`/monitoring/operator-report` sums up what the network did over 24 hours, 7 or 30 days. It adds no daemon and no AT command: the page reads what the poller already keeps.

| Item | Value |
|---|---|
| CGI | `monitoring/operator_report.sh`: GET `?range=24h\|7d\|30d`, read only |
| UI | `components/monitoring/operator-report/`, `hooks/use-operator-report.ts` |
| New store | `/usrdata/qmanager/sighist/netlog` (root, 0644, 500 lines), written by `netlog.sh` |
| Also read | signal history, `outages.log`, `qos.json`, `modem_crashes.json`, `cell_guard_known` |

## Rules

- **5G in use** comes from `AT+QNWCFG="rb_ratio"`, which `_in_share_mcs` already asked in busy minutes (5 MB or more down). History columns 22 and 23 hold the highest share of any NR carrier (index 8 and up) and of any LTE carrier. A minute with a 5G sign counts as used when NR is above 0, as LTE only when NR is 0 and LTE is above 0, and is left out when both are 0. No answer stays empty, never 0.
- **It is one reading per minute, not a share of the bytes.** The network may keep a light load on LTE on purpose; the page says so.
- **Slower hours** use latency of minutes with under 5 MB of traffic, so the owner's downloads do not count. An hour needs 10 minutes of data and is slow at 1.5 times the median hour and 10 ms above it; the median needs 6 hours.
- **`netlog` outlives a reboot;** Network Events do not. Nothing is written before the clock is set. The first line of a kind opens the log and is marked `first`, so it is not counted as a change.
- **Modem restart or QManager restart:** the kernel's boot id decides. A radio crash is the crash counter in `modem_crashes.json`.
- **Cell settings** are compared by Cell Guard per cell id: TAC, PCI, channel, LTE bandwidth index (field 7 of `cell_guard_known`, empty before eu.13). A reading without a value keeps the known one. In NSA this is the LTE anchor; the 5G carrier's own settings are not tracked.
- **A source that is switched off shows "Off", not 0:** signal history, public IP check, Cell Guard.
- The public address is stored in `netlog` to compare it after a reboot, but the CGI does not return it.
- Uninstall removes `netlog` with the `sighist` directory.
