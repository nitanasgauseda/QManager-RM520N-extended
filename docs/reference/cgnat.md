# Through the carrier's NAT: test and held port

> **Applies to:** RM520N-EU / RM520N-GL · **not yet run on hardware.** The program was tested against fake STUN servers, the helper and its rule in a private network namespace with real iptables, the ARM build only for start-up. No live STUN or port-check service was reached.

| Item | Value |
|------|-------|
| Card | `/system-settings/remote-access`, `cgnat-card.tsx`, hook `use-cgnat.ts` |
| CGI | `network/cgnat.sh` — GET state; POST `test`, `stop_test`, `save` |
| Root helper | `/usr/bin/qmanager_cgnat` — `test`, `stop-test`, `apply`, `stop`, `halt` (update: stops but stays enabled); internal `rules`, `rules-off`, `rules-check` |
| Program | `/usrdata/qmanager/bin/qmanager_cgnat_bin` (Go, `helpers/cgnat/`, a link to `qmanager_helpers`, see [go-helpers.md](go-helpers.md)) — `test`, `hold` |
| Poller | `cgnat_tick` in `usr/lib/qmanager/cgnat.sh`: starts the keeper after a boot or crash, reports a new address |
| Config | `/etc/qmanager/cgnat.json` `{enabled, proto, port, target_ip, target_port}`; flag `/etc/qmanager/cgnat_on`; last address `/etc/qmanager/cgnat_last`. Not in backups |
| Runtime | `/run/qmanager_cgnat/` (root): `test.pid`, `hold.pid`, `mode`, `port`; `state/` (www-data): `test.json`, `hold.json`. Lock `/run/qmanager_cgnat.lock` |

## How it works

- **Test.** One local port asks two or more STUN servers over UDP and TCP. The same public port for all = *independent* (a hole can work), a new one each time = *dependent* (it cannot). A server with two addresses (RFC 5780) then answers from its other one, which shows who may reach the mapping. Last, six silent mappings are looked at again after 20–180 s.
- **Hold.** A TCP connection from the held port sends one small HTTP request every 20 s, so the NAT keeps the mapping. STUN from the same port reads the public address every 5 min. `ifconfig.co` and `portcheck.transmissionbt.com` are asked to connect: at the start, on a new address, hourly while open, every 10 min otherwise. UDP keeps a mapping with STUN alone and cannot be checked from outside.
- **`dependent` ends the keeper** (`impossible`); the poller tries again after an hour.

## Rules that must hold

- **IP Passthrough changes who receives.** Incoming traffic that the modem did not ask for goes to the router, so the modem only keeps the mapping and the router needs a port forward for the same port. There is no relay and no firewall rule in that mode. For the same reason a silent answer in the filtering test is `unknown`, not `closed`.
- **Without passthrough** the program relays to one private address that is not the modem's own. `QMANAGER_CGNAT` (INPUT position 1) accepts that one TCP port on `rmnet+`; `qmanager_firewall` adds it last on a rebuild and checks it in `ensure`.
- **The program never runs as root** (it refuses) and drops to www-data before opening a socket. The config is written by www-data, so the helper checks every value again.
- **Refused ports:** below 1024, the web pages' ports, the honeypot's, anything already listening.
- Limits: 32 connections, 15 min idle.
- The lifetime is reported only when the NAT gives a port other than the local one; otherwise a lost mapping could not be told from a kept one.
