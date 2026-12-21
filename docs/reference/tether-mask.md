# Tethering fingerprint masking

> **Applies to:** RM520N-GL (SDX65) · written 2026-12 (v0.1.19-eu.13), **not yet run on a device**: the proof used BusyBox and a stub iptables
> **RG501Q-EU (SDX55):** unverified — see [`platform-matrix.md`](./platform-matrix.md)

> Two opt-in rewrites of the SYN packets that leave `rmnet+`, next to the TTL/HL override on `/local-network/ttl-settings`: strip the TCP **timestamp** option, and clamp the **MSS**. Both make tethered devices look less different from the phone-class host the carrier expects.

**Short version:** a laptop sends a TCP timestamp on every SYN and an MSS that matches its own MTU; many phones do neither. The mask removes the timestamp and pins the MSS so the SYN looks the same whatever sits behind the modem. It is a best-effort mitigation, not proof against a carrier that fingerprints by other means. IP ID rewriting is **not possible in iptables** and is deliberately not offered.

## Quick Reference

| Item | Value |
| ---- | ----- |
| CGI | `scripts/www/cgi-bin/quecmanager/network/tether_mask.sh` (GET + POST) |
| Lib | `scripts/usr/lib/qmanager/tether_mask.sh` (apply, read live, persist, boot replay) |
| Persisted state | `/etc/qmanager/tether_mask` — `TCP_TS=1`, `MSS=<1200-1460>`; removed when both are off |
| Boot replay | `qmanager-ttl.service` (`tether_mask_apply_persisted`; no separate unit) |
| Root helper | `qmanager_fw_apply` allow-list (see below) |

## The rules

```sh
# IPv4 and IPv6, mangle POSTROUTING
-I POSTROUTING -o rmnet+ -p tcp --tcp-flags SYN SYN     -j TCPOPTSTRIP --strip-options timestamp
-I POSTROUTING -o rmnet+ -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss <1200-1460>
```

`--set-mss` only lowers an MSS that is larger; a smaller one is left alone, so it behaves as a clamp. `mss` is `0` (off) or 1200–1460. `ttl_state_apply`'s reads match only `TTL set to` / `HL set to`, so the two features' rules never interfere; each drains only its own shapes.

`tether_mask_apply` follows `ttl_state_apply`: `-w 5`, **drain then add**. It deletes in a bounded 32-pass loop per option and family (reading the live rule each pass, MSS by its live value), then inserts. A failed insert removes any rule it just added and returns `apply_failed`, so no half state survives.

## Where each value comes from

| Value | Source | Notes |
| ----- | ------ | ----- |
| `tcp_ts`, `mss` | live IPv4 rules | `iptables -w 5 -t mangle -vxnL POSTROUTING`; the persisted file is never used for the live answer |
| `supported` / `supported_v6` | kernel + userspace probe | see below |
| `live.v4` / `live.v6` | the same listing | per rule: `rules`, `packets`, `bytes`, `value`; the TTL rule (`ttl` on v4, `hl` on v6) is included |
| `passthrough` | `/etc/qmanager/ippt_config.json` `.mode`, else the poller cache `.device.ippt_mode` | `eth` or `usb` = true; the same order `ip_passthrough.sh` uses |
| `persisted` | `/etc/qmanager/tether_mask` | shown so the UI can flag live/persisted drift (for example after a manual flush) |

Only QManager's exact shapes are counted (`flags:0x02/0x02` + `TCPOPTSTRIP options timestamp`; `flags:0x06/0x02` + `TCPMSS set N`).

### Support detection

An option is usable only when **both** hold: the kernel has the target, and iptables knows the userspace extension (`-j <T> -h` exits 0). The kernel side is: listed in `/proc/net/ip_tables_targets` (`ip6_tables_targets` for IPv6); else, as root, `modprobe -q xt_<T>` then re-read; else, as `www-data` (cannot load modules), the module appears in `modules.dep` / `modules.builtin`. `supported` is the IPv4 answer and gates the request; IPv6 rules are added only where `supported_v6` allows. A request for an unsupported option returns `unsupported_tcp_ts` / `unsupported_mss`, changes nothing and persists nothing.

## Verification

`verification` answers "are these rules seeing traffic?":

| Value | Meaning |
| ----- | ------- |
| `inactive` | no masking rule is live |
| `passing` | a masking rule's packet counter is above 0 |
| `no_traffic` | rules are live and both counters are 0 — with IP Passthrough the modem's hardware offload may bypass them |

The counters count SYNs, and the modem's own connections also leave through `rmnet+`, so `passing` does not prove a *tethered* device was masked. Compare `live.v4.ttl.packets` (every packet) with the masking counters to reason about offload. Counters reset on every apply.

## CGI contract

`GET` → `{success, tcp_ts, mss, supported:{tcp_ts,mss}, supported_v6, live:{v4,v6}, verification, passthrough, persisted:{tcp_ts,mss}, autostart}`. `live.v6` is `null` when ip6tables cannot be read. A failed IPv4 read is `read_failed`.

`POST {"tcp_ts":true|false,"mss":0|1200-1460}` — both keys required. Errors: `invalid_tcp_ts`, `invalid_mss`, `unsupported_tcp_ts`, `unsupported_mss`, `apply_failed` (kernel), `persist_failed` (rules are live, file not written). Success returns the same body as `GET`, re-read from the kernel.

## Boot persistence

`qmanager-ttl.service` now starts when `/etc/qmanager/ttl_state` **or** `/etc/qmanager/tether_mask` exists (`ConditionPathExists=|`). Its `ExecStart` runs the original TTL/HL replay only when `ttl_state` exists (command unchanged), then `tether_mask_apply_persisted`. A persisted option the modem cannot apply is logged (`logger -t qmanager_ttl`) and fails the unit, but the TTL replay has already run.

> ⚠️ WARNING: **The CGI reaches iptables through `qmanager_fw_apply`.** Its allow-list must carry the shapes above plus `-vxnL POSTROUTING` and the two `-j <T> -h` probes, for both families, with the MSS value range-checked to 1200–1460. Change a shape here and change it there, or as `www-data` the read fails (`read_failed`) and every option reads as unsupported.

## Not done

- IP ID, TTL-per-device and DPI-level masking: not expressible in iptables.
- Uninstall: remove `/etc/qmanager/tether_mask` and drain the rules (a reboot also clears them).

## Re-assert

`qmanager_firewall ensure` (poller, every 2 minutes) compares the live rules with the state file in both families and applies it again only on a mismatch, confirmed 3 s later. QCMAP runs `ip6tables -t mangle -F` on a re-dial, which used to drop the IPv6 rules until the next reboot. Without a state file it does nothing, it stays out of the first two minutes of a boot (`qmanager-ttl.service` works then), and a repair that fails is logged once and retried every 30 minutes.
