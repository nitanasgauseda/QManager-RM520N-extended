# Radio history: cell changes, 5G anchors, lasting changes, recoveries

> **Applies to:** RM520N-EU / RM520N-GL · built 2026-12-30 · tested off-device: simulated time (`tests/radio_sim.sh`), BusyBox tools, and the whole poller against a stand-in modem. **Not yet run on hardware.**
> **RG501Q-EU:** unverified.

The poller sources `usr/lib/qmanager/radio_events.sh` and calls `radio_events_tick` once per cycle, before `watch_check`. It answers four questions on pages that already existed; there is no page, menu entry or name of its own.

| Question | Page | `view` |
|---|---|---|
| Between which cells does the internet break, and in which direction? | Tower Map → **Cell transitions** | `transitions` |
| With which LTE cell is the wanted 5G band seen most, while data moves? | Signal History → **5G NSA anchors** | `anchors` |
| What changed in the network for good? | Network Events → **Radio** (`network_change`, field `ref`) | `changes` |
| On which band did the internet come back? | Outages rows, and Band Locking before a band is switched off | `recoveries` |

| Item | Value |
|---|---|
| Library | `radio_events.sh` (bash 3.2, sourced), `radio_merge.awk` (raw or stored rows → one UTC day), `radio_changes.awk` (the change rules) |
| CGI | `monitoring/radio_events.sh`, GET only: `view`, `range=24h\|7d\|30d`, `limit` 1–100, `offset`, `cell` (transitions), `id` (changes) |
| Frontend | `types/radio-events.ts` (the answer shapes), `hooks/use-radio-events.ts` (no polling, asks only when `enabled`), `lib/radio-events.ts` (colours, comparison, band warning) |
| RAM | `/tmp/qmanager_radio_buf` (raw facts, one batch), `/tmp/qmanager_radio_state.json`, `/tmp/qmanager_radio_outage`, `/tmp/qmanager_radio_scan_seen` |
| Flash | `/usrdata/qmanager/sighist/radio/r<utc-day>.csv`, `changes.csv` there |
| Mark | `/tmp/qmanager_radio_touch` = `<uptime> <kind>`, root 0666, seeded in `qmanager_setup` |
| Switch | Signal History's own (`insights.json .history.enabled`): off stops this too. Outages, Events and the watchdog go on |

## What it costs

- **No AT command on a normal cycle.** It uses this cycle's `AT+QENG` (`_QENG_OK`) and `AT+QCAINFO` (`_QCAINFO_OK`). One compound read of the mode and allowed bands at the start, 15 s after a mark, and every 6 h. Two early `AT+QENG` per outage (`_re_want_at` in `decide_tier`), because with no page open the next regular one may be a minute away and the band could never be named.
- **No fork on a normal cycle.** Everything is a builtin until the 15-minute flush. Every 6 h the change rules run in the background over at most 30 day files.
- **At most 1 MB**, 30 days, oldest day first. Under 20 MB free on `/usrdata` nothing is written until there is room; the oldest radio days are given up only when that is enough to make it. Other logs are never touched. A file is replaced only when every line of the new one reached the disk.

## Invariants

1. **A cell is its network plus its whole number:** `246-01-<ECI>`, `246-01-n<NCI>` for standalone 5G. The network is a string, so 01 and 001 stay two. No network or number in the reading: the reading is not used.
2. **Under NSA the cell is the LTE anchor.** A 5G carrier or a secondary carrier coming or going is not a cell change.
3. **Unknown is null, never 0.** Coverage (`observed_minutes`, `close_minutes`) is part of every answer.
4. **One ping counts once** (`CQ_MONO`), and one lost ping belongs to one cell change at most.
5. **A mark or a gap starts every sequence over.** `qm_radio_touch <watchdog|sim|failover|settings|radio|scan>` (`qlog.sh`) goes before any script restarts the radio or changes what it may use. **A new script that does either must call it**, or its effect is taken for the network's.
6. **Nothing private is stored:** no IMSI, ICCID, number, address of a ping target (a number stands for it), position or raw reply.
7. **The buffer and a day file carry a batch name.** A day file is rewritten whole (temp file, rename) and skips a batch it already holds, so a crash between "stored" and "cleared" doubles nothing.

## Rules (all constants at the top of `radio_events.sh`, the page's in `RADIO_RULES`)

**Cell change.** Two readings on the new cell confirm it; the last reading on A and the first on B are ≤ 20 s apart. That needs a page open or the 15 s idle cadence: at one reading a minute no change is recorded, which is what `close_minutes` tells. Rated when there are two pings in the 15 s before and two in the 15 s after, none before was lost or slow, and no other change's window touches. Result: a lost ping, else one above the latency limit of Connection Quality, else nothing seen. A dead link answers slowly (every target is tried first), so the next lost try completes the pair. A → B → A within 90 s marks the way out.
Colours: grey under 10 rated, red from 20 % lost, yellow with any lost or 20 % slow, else green.

**Anchors.** A minute counts with ≥ 5 MB download (as in Insights), one LTE cell throughout, known settings and NSA allowed. Its 5G share is the part of its readings that named that band. P95 is the upper edge of a 14-step histogram, from the target with the most answers, from 20 pings on. Cells are compared only within the same load (below 10, below 50, above Mbit/s) and quarter of the day, from 30 common minutes and 3 sessions each, and only when the shares differ by 10 points.
It says how often 5G was attached, not how much went over it.

**Lasting changes** (`radio_changes.awk`). Compared inside one context: network, mode and allowed bands. A session is a stay on one cell, cut after 6 h; a value counts once per session, when seen twice.

| `kind` | Shown when |
|---|---|
| `cell`, `nr` | 3 sessions on 2 days, after ≥ 3 days and ≥ 3 sessions without it |
| `chan`, `bw` | the same, and the old value is not seen any more |
| `ca_gone` | ≥ 5 active sessions with it in the 7 days before, none in ≥ 5 active sessions of the last 7 |
| `near` | in 2 cell scans the user ran, after 2 without it |

So a first start, new settings or a gap are silent. Each is announced once; `changes.csv` remembers.

**Recoveries.** `watch.sh` calls `radio_events_outage_start` / `_end`. The band counts when a reading within 10 s of the first answer names it and it holds 30 s with ≥ 2 pings and ≥ 2 readings. One per outage: the LTE band under LTE and NSA, the 5G band under SA. A mark from 60 s before the outage to 30 s after makes it "acted on", which never supports the advice. The Band Locking warning needs, in 30 days and in the same mode, ≥ 5 rated, ≥ 3 and ≥ 30 % on that band, and no more than half of the outages unknown.

## Traps

- BusyBox 1.31 awk reads `NAME (` as a function call, and its `%d` is 32 bits: 5G cell numbers are printed with `%.0f` or kept as text.
- An empty first file has no `FNR == 1`: `radio_merge.awk` tells its two files apart by name.
- `radio_events_tick` must stay before `watch_check`: the ping that ends an outage has to be seen first.

## After a downgrade

eu.18 and older ignore `radio/` and the new event field. They read the tower database by the old 5G numbers: on standalone 5G download it again after going back, or Cell Guard may call a known station unknown.
