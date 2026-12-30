# Link Check

> **Applies to:** RM520N-EU / RM520N-GL · CGI tested off-device with the AT output of a live RM520N-EU in NSA (Telia LT, B1+B3+B7+n78)

Page `/cellular/link-check`: what limits download speed now, and how many MIMO streams the modem gets while you aim the antennas.

| Item | Value |
|------|-------|
| CGI | `cellular/link_check.sh` — GET, `?full=1` adds `settings` |
| AT | `AT+QCAINFO;+QRSRP;+QSINR`, then `nr5g_mimo_info` + `lte_mimo_info` (NSA) or `lte_mimo_info` (LTE); `full`: `lte_ambr`, `disable_lte_ca`, `disable_nr_ca`, `nr5g_4mimo_enable`, `nr5g_ul_256qam` |
| Polling | every 2 s, only while the page is visible; nothing runs in the background |
| Load | the existing speed test (`at_cmd/speedtest_start.sh` / `speedtest_status.sh`) |

- **Never `nr5g_mimo_layers` outside SA**: the poller notes it crashes in LTE/NSA. `nr5g_mimo_info` answers in NSA (`…,<pci>,<arfcn>,<dl layers>,<ul layers>`); SA gets no layer read here. A line with fewer fields or values outside 0–8 is an unknown format and gives `null`, not 0. `carrier_layers` lists every carrier by channel.
- **Layers are only meaningful under load**: an idle link reports 2. The page keeps a separate tally for samples taken during the speed test's download phase.
- QCAINFO bandwidth: LTE is in resource blocks (100 = 20 MHz), NR is an index (12 = 100 MHz). An NR carrier SINR above 100 is reported ×100 and is divided.
- `QRSRP`/`QSINR` port values of -140 or below and -32768 mean "not measured". In NSA the LTE anchor uses two ports (the other two serve n78); that is normal.
- `lte_ambr` is the operator's per-subscription cap in kbit/s; `nr5g_ambr` answers empty in NSA.

- **5G path loss** (`pathloss_db`, `pathloss`): `nr5g_pathloss` is a report the modem keeps off. It is asked only on firmware whose reply was seen (`pathloss_known`) and while 5G is up; `?only=pathloss` serves Antenna Alignment from the poller's status, without a radio read. `/tmp/qmanager_pathloss` (`<uptime> <dB or ->`) lets pages opened together share one answer for 2 s and tells the poller when to switch the report off again (`pathloss_off_tick`, 60 s after the last question, but only while 5G is up). `pathloss` is `ok`, `not_now` or `unchecked`. A new firmware goes into `pathloss_known` only with its real reply in the table below.

### Newer readings by firmware

"Unchecked" is not "unsupported": the reply was never seen, so the modem is not asked.

| Reading | RM520N-EU `RM520NEUDAR03A11M4G_A0.300`, NSA | Other firmware, SA, LTE only | Shown |
|---|---|---|---|
| CQI, transmit power, channel widths (`QENG="servingcell"`) | works: CQI 13, power in tenths of a dBm (`-40` = -4.0) | same reply, read by position; anything odd is "not reported" | Cellular Information |
| Network's own name (`nitz_ons`) | works: `"Telia LT","Telia LT"` | asked three times per network, then left | Cellular Information |
| `nr5g_pathloss` | works: `1,106` with RSRP -85 | unchecked, not asked | Link Check, Antenna Alignment |
| `nr5g_ulbw` | answers `1,0,0` in every reading: no value | unchecked | no |
| `freq_info` | answers `1,LTE,0,0` in every reading: no value | unchecked | no |
| `rrc_state` | `0,"LTE",4` at all times; the meaning of `4` is not documented | unchecked | no |
| `nr5g_cell_id` | SA only | asked once per cell in SA; used only when it adds up with the cell number | Cellular Information |
| CSI / RI / PMI, TDD pattern | not asked: no reply seen | unchecked | no |

- `lte_cqi` comes from the poller's status, at most 70 s old; the page makes no radio read for it.
- **`NOCONN` is not "idle" on NSA**: this modem answers it while transmit power and CQI keep changing. No page shows that word, and nothing is hidden because of it.

## Radio detail (EU, v0.1.19-eu.8)

Read in one compound call after the carriers; reports are switched on with `,1` on `full=1`. `nr5g_*` only while an NR carrier is up, `lte_*` only with an LTE primary.

| Field | AT | Format seen on RM520N-EU (NSA) |
|------|----|------|
| `share[]` | `rb_ratio` | `1,<idx>,<arfcn>,<pct>`; idx 0–2 LTE carriers, 8 = NR |
| `mcs` | `nr5g_dlMCS`, `nr5g_ulMCS`, `lte_ulMCS` | `1,<mcs>,<n>`; the second number is not interpreted |
| `beams[]` | `ssb_beam_id` | `1,0,<beam>,<rsrp>,<rsrq>,<pci>`, one line per heard NR cell |
| `tx_dbm` | `lte_tx_pwr`, `nr5g_tx_pwr` | first value after the enable flag; -32768 = none. Its exact channel is not documented |
| `location` (full) | `lte_time_advance`, `QENG="neighbourcell"` | TA index (×78 m) and the count of distinct neighbour cells |

- Signal History rows gain `share,mcs` (fields 20–21), read with one AT call only in a busy minute (≥ 5 MB); `hours[]` adds `avg_share_pct`, `avg_mcs`.
- Cell Guard `_cg_check_nitz`: every 30 min, `AT+QLTS=1` (cell UTC time) against the `Date` of an HTTPS reply from github.com; more than 5 min apart is a warning finding, at most once per 6 h.
- BusyBox 1.31 awk reads `name (` as a call: list builders use `sep = …; item = sprintf(…); s = s sep item`.

