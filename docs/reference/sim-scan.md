# SIM data: what the operator wrote on the card

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device with a stub `qcmd`, **not yet run on hardware**. Only the reads of EF_UST, EF_SPN and EF_FPLMN were seen on a real SIM before (see `operator-audit.md`, `sim-card.md`).

| Item | Value |
|------|-------|
| Card | `/system-settings/security`, `sim-scan-card.tsx`, hook `use-sim-scan.ts`, decoder `lib/sim-scan.ts` |
| CGI | `cellular/sim_scan.sh` — GET stored files (raw hex), changes, operator names; POST `{action: "scan"}` |
| Library | `usr/lib/qmanager/sim_scan.sh` — `sim_scan_read`, `sim_scan_tick` (poller) |
| State | `/etc/qmanager/sim_scan.json` `{sims{iccid: {first_at, at, files{name: hex}}}, history[]}`, newest 10 SIMs and 20 changes |
| Runtime | `/tmp/qmanager_sim_scan.json` (last check: `ok`, `busy`, `unreadable`, `unwritable`), `/tmp/qmanager_sim_scan_req` (the page asks for a reading) |
| Event | `sim_change`, alert through the `sim_change` routing |

- **Read only.** `AT+CRSM=176,<id>,<256-byte block>,0,0` for binary files, `178,<id>,1,4,0` for the SMS parameters record. Length 0 means "all of it"; a `6Cxx` answer is repeated with the length the SIM asks for.
- **One writer.** Only the poller reads the SIM and writes the state; the page sets a flag and waits for a newer `checked_at`.
- **A change needs two equal readings** 60 s apart. A file that cannot be read keeps its stored value and is never reported as a change, so a file the operator deletes is not noticed.
- **The first reading of a SIM is the baseline** and raises nothing. The ICCID is read before and after, so a slot swap never mixes two SIMs.
- **Flash.** An hourly check without a change writes only `/tmp`.
- **IMSI** is kept as a truncated SHA-256 and never sent to the page; the page only learns that it changed.
- **Not proof of the operator.** `AT+CSCA` from this modem (SMS settings) and a preferred-network edit change the same files. EF_FPLMN and EF_LOCI are left out because the modem rewrites them itself.
- PIN, SMS centre and forbidden networks have their own cards; services 28–31 and 122–125 are explained on the Operator and SIM card.
