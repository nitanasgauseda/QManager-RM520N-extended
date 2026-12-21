# TR-069 / remote-management block

Blocks the operator's TR-069 / CWMP auto-configuration server (ACS) from reaching the
modem. Off by default.

## Files
- `scripts/usr/lib/qmanager/tr069_block.sh` — apply / read-live / persist / boot replay.
- `scripts/www/cgi-bin/quecmanager/network/tr069_block.sh` — CGI (GET state, POST apply).
- iptables shapes are allow-listed in `scripts/usr/bin/qmanager_fw_apply` (filter table,
  chain `QMANAGER_TR069`); www-data reaches them through `platform.sh` run_iptables.
- Boot replay: `qmanager-ttl.service` ExecStart calls `tr069_block_apply_persisted`.

## How it works
A filter chain `QMANAGER_TR069` holds one `-j DROP`. Jump rules on INPUT (`-i rmnet+`) and
OUTPUT (`-o rmnet+`), for tcp and udp, send the configured ports to it. IPv4 and IPv6
(v6 skipped when ip6tables is absent). The default ports are 7547, 9090, 8089, 30005.

## Invariants
- State `/etc/qmanager/tr069_block`, `BLOCK=0` default. Missing/malformed reads as off.
- Ports: 1–8 entries, each 1–65535, no leading zero (never read as octal). The helper
  rebuilds the argv from the validated list, never from caller text.
- Apply always drains both families first, so re-running leaves no duplicate rule
  (idempotent — safe for boot replay).
- The CGI reads an empty list as "keep the stored ports", so the card blocks Save while the
  block is on and no port is listed; otherwise ports the user removed would come back.
- GET surfaces the live packet counters per direction, so the UI can say whether any
  attempt was actually blocked. `client_running` reports an on-device CWMP/TR-069 process
  but the feature never stops or kills it.
- With IP Passthrough on, WAN traffic reaches the router, not the modem, so the block only
  catches what is addressed to the modem itself; the UI says so.

- **Interface matching is position-independent.** `ip6tables` here leaves the `opt` column blank, which shifts the columns of `-vxnL`; the scan therefore finds the `rmnet+ *` (INPUT) or `* rmnet+` (OUTPUT) pair by value, never by column number. Otherwise IPv6 jump rules pile up on every save.
- **Uninstall** deletes every jump rule that targets the chain (from `iptables -S`, whatever ports it was saved with) before removing the chain.
- **Re-assert:** `qmanager_firewall ensure` (every 2 minutes) runs `tr069_block_healthy` and applies the state file again when the four jumps or the DROP are missing. Off = no call. A firewall reload never touched this chain.
- **Drain** reads the ports from INPUT or, when INPUT was flushed, from OUTPUT; otherwise the OUTPUT jumps would stay behind.
