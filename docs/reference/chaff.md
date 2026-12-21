# Decoy traffic (chaff)

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh` and bash, stub `curl`, util-linux `flock`); not yet run on hardware

Optional background fetches of popular public pages at random gaps, inside a monthly byte budget, so the modem's traffic is not only the user's own. Off by default; nothing runs until it is switched on.

It adds noise to timing and volume analysis. It does not hide the SIM, the IP address or the carrier from anyone, and the fetched pages are not a cover story for anything.

## Files

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/chaff.sh` — `chaff_tick` (poller, every cycle), `chaff_config`, `chaff_usage` |
| CGI | `network/chaff.sh` — GET state; POST `save`. No root helper: the poller runs as root and only reads the config |
| Config | `/etc/qmanager/chaff.json` `{enabled, monthly_mb 10-1000000, intensity low\|medium\|high, hours all\|night\|day}`; missing file = `{false, 2000, low, all}` |
| Usage | `/usrdata/qmanager/chaff_usage.json` `{month "YYYY-MM", bytes, requests}`, reset when the month changes |
| Last fire | `/tmp/qmanager_chaff_last.json` `{t, url, bytes, requests, ok}` (gone after a reboot) |
| Lock | `/tmp/qmanager_chaff.lock` (`flock`), else the directory `/tmp/qmanager_chaff.lock.d` |

## Contract

GET: `{success, config, usage: {month, bytes, requests}, last_fire: {t, url, bytes, requests, ok}|null}`. `usage` is for the current month; a stale file reads as zero. POST `save` takes any of `enabled`, `monthly_mb`, `intensity`, `hours`, validates each, keeps the rest. The poller picks the change up within a minute.

## Behaviour

- **Gap.** Mean 20 / 8 / 3 minutes for low / medium / high, drawn from a 32-bin exponential table with 10 % jitter and clamped to 0.2x-4x the mean (the table replaces `log()`, which some BusyBox awk builds lack). The first gap starts when the feature is switched on or the intensity changes. Nothing runs in the first 300 s of uptime.
- **A fire** is one `curl -s -L --max-redirs 3 --proto =https --proto-redir =https -o /dev/null -w '%{size_download}' --max-time 20 --max-filesize 5M` GET of a random URL from the 40 built in `CH_URLS` (news, Wikipedia, image CDNs, search home pages; no login pages, no ad or tracker domains) with one of 8 mobile browser User-Agents. In 1 fire of 5 the page is saved to a temporary file and 2-4 same-site `src` / `href` assets (css, js, images, fonts) are fetched one second apart, like a page load; the file is removed at once.
- **Budget.** A fire starts only while `bytes < monthly_mb x 1048576`. Extra assets stop when the fire's own bytes reach the budget. The overshoot is at most one first request (5 MB cap). Counted bytes are the response bodies (`size_download`); headers and TLS overhead are not counted, so real use is a few percent higher.
- **Gates at fire time:** `conn_internet_available=true`, a set clock, the local hour inside `hours` (`night` 0-7, `day` 8-23), and none of the band finder, the IP rotation or the speed test running (their pid files). A skipped fire waits for the next gap.
- **One transfer at a time.** Each fire runs in a background subshell holding the lock for the whole fire; a second one exits at once. The poller never waits for it.
- **Cost.** Per cycle: a `/proc/uptime` read. Once a minute: one config read. At a fire time: one `date`, one usage read, one background subshell.

## Needs from the installer (not in this change)

- poller: `. /usr/lib/qmanager/chaff.sh` (with a no-op `chaff_tick` fallback) and one `chaff_tick` call per cycle.
- sudoers: none.
- uninstall: remove `/etc/qmanager/chaff.json`, `/usrdata/qmanager/chaff_usage.json`, and `/tmp/qmanager_chaff*`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.
