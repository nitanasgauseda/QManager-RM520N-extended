# Network Priority (QoS class)

> **Applies to:** RM520N-EU / RM520N-GL · **NOT verified on a device:** no modem was reachable when this was written. Tested only with a stub `qcmd` built from the 3GPP grammar. Whether this firmware answers the two `QOSRDP` commands is unknown.

Card on `/cellular/link-check`: the QoS class of the active data context (QCI on LTE and NSA, 5QI on SA), its guaranteed rate, the AMBR ceiling, and recorded changes.

| Item | Value |
|------|-------|
| Lib | `qos.sh`: `qos_parse_rdp`, `qos_parse_ambr`, `qos_read`, `qos_merge`, `qos_commit`, `qos_tick` |
| CGI | `cellular/qos.sh`: GET, `?core=eps\|5gs`; one live reading plus the last 5 changes of the SIM in the modem |
| UI | `qos-card.tsx`, `hooks/use-qos.ts`; read once per radio core, not polled |
| State | `/etc/qmanager/qos.json`: `sims.<iccid>.<eps\|5gs>` (last known value, 10 SIMs) and `history` (20 entries, newest first) |
| Event | `qos_change`: `warning` when a ceiling went down, otherwise `info` |

## Commands

Each goes in its own `qcmd` call, because one error drops a whole compound. The only compound is the one in `detect_active_cid`, which has its own fallback.

| Order | AT | Used for |
|---|---|---|
| 1 | `AT+QCCID` | the SIM the reading belongs to |
| 2 | `detect_active_cid`, `AT+CGCONTRDP=<cid>` | context and APN |
| 3 | `AT+CGEQOSRDP=<cid>` or, in SA, `AT+C5GQOSRDP=<cid>` | class, guaranteed rate, AMBR |
| 4 | `AT+QNWCFG="lte_ambr"` or, in SA, `"nr5g_ambr"` | AMBR, only when step 3 gave none |

Formats, 3GPP TS 27.007 (10.1.27 and 10.1.50), rates in kbit/s:

```
+CGEQOSRDP: <cid>,<QCI>,[<DL_GBR>,<UL_GBR>],[<DL_MBR>,<UL_MBR>][,<DL_AMBR>,<UL_AMBR>]
+C5GQOSRDP: <cid>,<5QI>[,<DL_GFBR>,<UL_GFBR>[,<DL_MFBR>,<UL_MFBR>[,<DL_SAMBR>,<UL_SAMBR>[,<Averaging_window>]]]]
```

- Fields 1-8 are read by position. The literal LTE form with both optional pairs left out (`1,9,,,<dl>,<ul>`) is accepted too. Any other length gives the class only: `1,9,<a>,<b>` could be two different things, so it is not interpreted.
- A rate of 0 and class 0 count as not reported. Non-GBR classes have no guaranteed rate by definition.
- Several classes on one context: the single non-GBR one is taken as the data flow. With two or more non-GBR classes the card says it is unclear.
- `nr5g_ambr` uses the TS 24.501 unit codes, same table as `settings.sh`. Both `_ambr` replies are matched by APN, without the `.mncXXX.mccXXX.gprs` suffix. The Speed settings card takes the last `lte_ambr` line whatever its APN, so the two can differ.
- Class meanings: TS 23.203 table 6.1.7 and TS 23.501 table 5.7.4-1; 128-254 are operator-defined.

## Invariants

- **Never source `cgi_at.sh` into the poller.** It redefines `parse_cgcontrdp`, which the poller has from `parse_at.sh`. `qos_read` is a subshell for that reason.
- `detect_active_cid` falls back to CID 1. `active_cid_source` (`qmap`, `cgpaddr`, `default`) lets `qos_read` refuse that guess, and an address-only match on `ims` or `sos`.
- **A change needs two equal readings in a row**, 5 minutes apart. An unreadable reading, a busy modem or a return to the old value starts over.
- An unread field keeps its last known value. A first value, or one that fills a gap, is stored without an entry or event.
- LTE/NSA and SA have separate baselines, so moving between them is not a change. AMBR values from different commands (`src`) are not compared, so a real AMBR change in the same step is missed.
- An APN change is stored silently, unless the class or AMBR moved with it. Then the entry carries `apn_changed`, since the owner may have caused it.
- `qos_tick` sends nothing unless internet works, CFUN is 1, the SIM is ready and the network type is known.
- With the clock before 2023-11 the new value stays pending, so no entry gets a 1970 time.
- The file is written only when the stored value changes. `--purge` removes it with `/etc/qmanager`.
- `modem_busy` is an error in the CGI, never "not reported".

## What the card may claim

An operator can slow a user in its scheduler, or apply a policy outside the modem, without changing the QCI/5QI. The note about this stays visible in every state that shows a reading. Do not add a "not throttled" verdict.

## To verify on a device (read-only)

```sh
cat /etc/quectel-project-version
qcmd 'AT+CGPADDR;+QMAP="WWAN"'      # the active CID; use it below in place of 1
qcmd 'AT+CGCONTRDP=1'
qcmd 'AT+CGEQOSRDP=?'
qcmd 'AT+CGEQOSRDP=1'
qcmd 'AT+C5GQOSRDP=?'
qcmd 'AT+C5GQOSRDP=1'               # meaningful in SA only
qcmd 'AT+QNWCFG="lte_ambr"'
qcmd 'AT+QNWCFG="nr5g_ambr"'
```

Open questions: is each `QOSRDP` command supported, how many fields come back, are absent pairs blank or 0, and does the AMBR there match `lte_ambr`.

## Real replies (RM520N-EU, `RM520NEUDAR03A09M4G_A0.300.A0.300`, 2026-12-22)

- `AT+QNWCFG="lte_ambr"` → `+QNWCFG: "lte_ambr","omnitel",4104640,4104640` (4.1 Gbit/s each way, so no practical ceiling).
- `AT+CGEQOSRDP=1` and `AT+CGEQOSRDP` (all contexts) → bare `OK`, no QoS line, while `AT+QMAP="WWAN"` showed CID 1 active with IPv4 and IPv6. So this firmware accepts the command but does not report the class; the card shows "Not reported by the modem" and only the ceiling is watched.
- `AT+C5GQOSRDP=1` → error. The access technology at that moment was not recorded.
