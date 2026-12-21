# Throttling check ("Is my line slowed?")

> **Applies to:** RM520N-EU / RM520N-GL · written 2026-12 · tested off-device only (stand-in servers, stubbed CGI). Neither fast.com nor Cloudflare was reachable from the build sandbox.

First card on `/monitoring/diagnostics`. The user presses Test; there is no schedule. It answers three questions, each `yes` / `no` / `unclear` / `untested`: is video slowed, is there a fixed cap, is the line slower after the data limit.

**Not the same as Verify** (the "Bypass benefit test" on Traffic Engine, [dpi.md](dpi.md)). Verify runs on the modem and answers "does the bypass technique help". This card measures from the phone and answers "is my line slowed, and how". It never measures from the modem; when the browser cannot fetch video it says so and points to Traffic Engine.

| Item | Value |
| --- | --- |
| UI | `components/monitoring/diagnostics/throttle-card.tsx`, `hooks/use-throttle-check.ts`, `netDiagnostics.throttle.*` |
| Measuring | `lib/throttle-measure.ts` |
| Verdicts and thresholds | `lib/throttle-check.ts` (pure functions) |
| CGI | `network/throttle_check.sh`: GET history; POST `start`, `save`, `cancel`. Runs as `www-data`, no worker, no sudo grant |
| History | `/etc/qmanager/throttle_history.json`, last 10, written only by `save`; removed by `--purge` with the rest of `/etc/qmanager` |
| Runtime | `/tmp/qmanager_throttle_check.json` (run in progress), `.lock` |

## Measuring

- **From the page**, because the modem's core stops near 150 Mbit/s ([tower-finder.md](tower-finder.md), "Who measures").
- **Order:** N V N V N V N (N = Cloudflare, V = Netflix). Every V is compared with the N right before and after it, so a rising or falling signal cancels out.
- **One run:** 4 connections, 4.5 s or 60 MB, whichever comes first; the first 1.2 s (or 20 MB) is ramp-up and is left out. Worst case 7 × 60 MB plus what is in flight when a run stops; the page says 450 MB. It is about 190 MB at 80 Mbit/s. A run that lost a connection counts as failed, never as slow.
- **Video addresses:** `api.fast.com` accepts only fast.com's own page (`Access-Control-Allow-Origin: https://fast.com`), so the CGI asks for the list. The files on `*.nflxvideo.net` answer `*`, so the page can read them. Both hosts are https, so an http and an https QManager both work (no mixed content), and the requests carry no custom header, so there is no preflight.
- **Token:** the API wants the public web token from fast.com's script. The CGI reads it from their page on every start and never stores it. Reports from 2026 say the old, widely copied token now gets a 403. If the list is empty, video is `untested`; the other two questions still run.
- **Also collected:** AMBR and carriers (`link_check.sh`), page-to-modem speed (a static file, no mobile data), Traffic Engine on or off, Ethernet link speed, the fifth fastest minute of the last 30 days, and the data plan from Insights.
- **`through_pct`** compares the `rmnet_ipa0` counter with the bytes the page received. Under 25 % means the phone was on another network, and everything is `untested`. A phone behind this modem gives 100 % or more.
- A hidden page, a lost page (the claim expires after 240 s) or another job that appears before `save` ends the run without a result.

## Thresholds

The CGI stores measurements, not verdicts, so a changed threshold also applies to old results.

| Verdict | Needs | Why |
| --- | --- | --- |
| Video `yes` | median gap ≥ 2×, every round ≥ 1.6× against the slower neighbour, 3 rounds, video < 20 Mbit/s, line ≥ 5 Mbit/s | 2× and 20 Mbit/s are Verify's bars. Verify takes one sample; here the gap must repeat, so one slow moment or one slow file does not count |
| Video `no` | gap ≤ 1.3×, or < 2× with video ≥ 60 Mbit/s; bypass off | 1.3× is ordinary spread between two servers. 60 Mbit/s is several 4K streams. With the bypass on, an even result says nothing about the operator |
| Cap `yes` | all 7 runs of both servers within 6 %, plus (a) 85 to 105 % of AMBR, or (b) the line has been ≥ 1.5× faster, or the radio estimate is ≥ 3× | A shaper holds a rate within a few percent, a shared cell does not. The radio estimate is one stream at half the Shannon rate, so it needs the wider margin |
| Cap `unclear` | flat, but near the Ethernet speed; or page-to-modem < 1.5× (case b); or bypass on above 60 Mbit/s | Cable, Wi-Fi or the modem's processor would also give a flat line |
| Cap `no` | neutral runs differ by > 25 % and at most half reach the top | A dip under a real cap stays `unclear` |
| Limit `yes` | plan used up, and either 2+ tests before and 2+ after in this billing cycle, each later one ≤ 60 % of the earlier median; or Signal History with ≥ 80 % of the minutes, ≥ 10 busy minutes on each side, now ≤ half of before | Same test on both sides is the best comparison. History shows only what was used, so it needs more |
| Limit `no` | ≥ 80 % of the earlier speed; from history also ≥ 60 Mbit/s now | Light use before the limit would make a slow line look normal |

- **Before and after the limit** are split in the CGI: usage is replayed minute by minute from the cycle start until it passes the plan size.
- A yes is worded "looks slowed": a far or busy server and a busy cell can look the same, and the card says so.
- Refuses to start (and drops the result at `save`) while a speed test, Verify, band finder, tower finder, IP rotation, update or profile apply runs. Those jobs do not look for this one; it takes under a minute.

## Known limits

- Only Netflix stands for video. An operator that slows YouTube or TikTok alone is not seen.
- Cloudflare may use HTTP/3 or IPv6 while the Netflix list is IPv4 (`curl -4`) over TCP; an operator that treats those differently would show up as a video gap or hide one.
- On hardware, still to check: whether `rmnet_ipa0` counts offloaded traffic soon enough for `through_pct`, and page-to-modem speed over https, where TLS on the modem may read low and turn a cap into `unclear`.
