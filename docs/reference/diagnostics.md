# Network diagnostics

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device with stubbed `ping` / `nslookup`; not yet run on hardware

Page `/monitoring/diagnostics` (`hooks/use-diagnostics.ts`), CGI `network/diagnostics.sh` (POST `ping`, `trace`, `dns`, `mtu`).

- Runs only on request; one test at a time (`flock` on `/tmp/qmanager_diag.lock`, `busy` otherwise).
- The modem has no `traceroute`: the route is built from `ping -t <ttl>` replies ("Time to live exceeded"), up to 20 hops, 1 s per hop.
- MTU is a binary search on `ping -M do -s`; `unsupported` when `ping` has no `-M`.
- DNS uses BusyBox `nslookup`; only the lines after `Name:` are addresses.
- Host and server accept only letters, digits, `.`, `:` and `-`, and never a leading `-`.
