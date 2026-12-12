# Weather vs signal

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device on BusyBox with stubbed curl, not yet on hardware

Hourly outdoor weather is stored beside the signal history so the Signal History page can show rain against SINR and speed.

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/weather.sh` (`weather_tick`, `weather_fetch`, `weather_home`), sourced by `homeauto.sh`; the poller calls it through `homeauto_tick` |
| Setting | `/etc/qmanager/insights.json` `weather` (default `false`), saved by `monitoring/insights.sh` (optional field: a save without it keeps the stored value) |
| Location | Home from `/etc/qmanager/tower_map.json` `.home.lat/.lon`, rounded to 2 decimals. No home: nothing is fetched and the CGI reports `no_location` |
| Source | Open-Meteo `current=temperature_2m,relative_humidity_2m,precipitation,rain,snowfall,cloud_cover,wind_speed_10m`, no key |
| Data | `/usrdata/qmanager/sighist/weather.csv`: `epoch,temp,hum,precip,rain,snow,cloud,wind`; rows older than 90 days are dropped on every append |
| CGI | `monitoring/signal_history.sh` adds `weather {enabled, status off\|no_location\|ok, points[], impact}` for the requested range |

- **Cadence:** the gate opens every 5 minutes; a fetch runs when the clock is sane (after 2023-11-14), `conn_internet_available` is true and the newest row is over 55 minutes old, so a poller restart does not refetch. The fetch runs in the background (up to 15 s).
- **Points:** `t` is epoch milliseconds; a missing reading is `null`.
- **Impact:** a minute is wet when the nearest weather sample within 60 minutes has precip of at least 0.2 mm, dry when that sample is below it; minutes with no sample in reach count in neither. `impact` is `null` below 180 wet minutes. SINR is the LTE value (NR when the minute has no LTE value). Download averages only busy minutes (at least 5 MB, the same rule as the speed-by-hour table), so idle time does not dilute it.
- **BusyBox 1.31 awk:** never put a variable directly before `(`; the nearest-sample search is a binary search over the sorted samples.
