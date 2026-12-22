# APN test

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device with a stub `qcmd`, **not yet run on hardware**. Whether this firmware keeps the main connection up while a second context is activated with `AT+CGACT` is unverified; the run stops if its address changes.

| Item | Value |
|------|-------|
| Card | APN page, `apn-scout-card.tsx`, hook `use-apn-scout.ts` |
| CGI | `cellular/apn_scout.sh` — GET `{running, run}`; POST `start {apns}` (1–8), `stop` |
| Worker | `/usr/bin/qmanager_apn_scout` (www-data, no sudo) |
| State | `/tmp/qmanager_apn_scout.json`, `.pid`; marker `/etc/qmanager/apn_scout_cid` (`<cid> <apn>`) |

- **One APN at a time** on the first free context of 8, 9, 10, 7, 11, 12 (1–6 belong to the APN page and the carrier): `AT+CGDCONT`, `AT+CGACT=1`, `AT+CGCONTRDP`, then `AT+CGACT=0` and `AT+CGDCONT=<cid>` (delete). IPv4v6 first, IPv4 if refused. `AT+CEER` gives the reason.
- **The main context is only read.** Its address is compared after every try; a different or missing one ends the run (`main_changed`).
- **No traffic** goes through a tried APN, so what it blocks cannot be tested.
- **The APN apply lock is held for the whole run**, so an APN save or a profile change answers `apn_busy`.
- **The marker survives a reboot**, as the context definition does. The next page load or run removes the leftover, but only while the context still carries the marker's APN.
- `ims`, `sos`, `mms`, `xcap`, `hos`, `bip` are refused: they are not internet connections.
- Suggestions: the SIM's presets, a short Lithuanian list in the card, `internet`, and anything typed.
