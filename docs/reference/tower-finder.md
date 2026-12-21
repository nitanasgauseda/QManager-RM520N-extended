# Tower finder

> **Applies to:** RM520N-EU / RM520N-GL · written 2026-12 · tested off-device only (stub `qcmd`, `speedtest`, `ping`)

Scheduled or manual speed test of the LTE cells the modem hears, compared with the cell the network chooses. It can lock the modem to a clearly faster one. Off by default. "Least crowded" is judged by measured speed; the network does not publish cell load. Sister of [band-finder.md](band-finder.md): same schedule, result file, CGI contract and card (`BandFinderCard kind="tower"`, `useBandFinder("tower")`).

| Item | Value |
| --- | --- |
| Library | `usr/lib/qmanager/tower_finder.sh` (`tower_finder_tick`, config, next run) |
| Root worker | `usr/bin/qmanager_tower_finder`: `run`, `stop`, `restore`, `job` |
| CGI | `tower/finder.sh` |
| Files in `/etc/qmanager` | `tower_finder.json` (config), `_state.json`, `_last.json`, `_baseline.json` (only during a run: `{lock}`), `_lock.json` (the lock this feature applied) |
| UI | Tower Locking page, last card; reasons in `finder_reason.*` |

## Invariants

- **Cells:** up to 4 from three `AT+QENG="neighbourcell"` reads, RSRP at least -112 dBm, strongest first; an earlier winner is always tested again. The network's choice (no lock) is measured first and last.
- **Test locks go to the modem only.** `tower_lock.json` changes only when a winner is applied, through `tower_do_lte_lock`, the code the Tower Locking page uses.
- **Winner** needs 15 % more download + upload than the mean of the two "network's choice" tests, and the modem must really be on that cell (`servingcell` PCI and EARFCN).
- **A lock the user set is never touched** (`skipped`, `tower_lock`). Ours is recognised by `tower_finder_lock.json` matching the saved single-cell lock.
- **Applying turns signal failover on**, so a weak cell releases the lock. If ours no longer wins, it is removed. In *Report only*, and after stop or failure, the lock from before the run comes back.
- **Crash recovery:** the baseline file is written before the first lock; the poller (once per boot) or `stop` runs `restore`. If data does not return with the old lock, all locking is removed.
- **LTE and 5G NSA only.** On 5G SA it skips with `nr_sa`: an NR lock needs SCS and band, which the neighbour list does not give.
- Skips while the band finder, IP rotation, a profile apply, an update, a speed test, a tower schedule or an unconfirmed change is active. The watchdog, stealth, IP rotation, decoy traffic and safe change wait for it, and `tower/lock.sh` answers `tower_finder_running`.
- **Without "Keep after reboot"** the modem forgets the lock on a reboot; the next run tidies the saved setting. The band finder skips while any tower lock is saved, ours included.
- Cost: up to 6 Ookla tests, several GB on a fast link.
