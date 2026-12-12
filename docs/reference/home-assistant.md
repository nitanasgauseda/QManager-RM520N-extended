# Home Assistant (MQTT) and Prometheus

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device on BusyBox 1.36 and bash with stub clients; not yet on hardware, and not through real sudo or a real broker

Page System Settings → Home Assistant. The poller publishes modem state to an MQTT broker and the metrics endpoint serves the same data to Prometheus.

| Item | Value |
|------|-------|
| Library | `usr/lib/qmanager/homeauto.sh` (`homeauto_tick`, `ha_load`, `ha_publish`, `ha_state_payload`, `ha_client`); the poller calls `homeauto_tick` every cycle |
| CGI | `system/homeauto.sh`: GET `{config, password_set, token_set, client, status}`; POST `save` (+ optional `password`), `clear_password`, `test`, `install_client`, `metrics_token_new` |
| Metrics | `public/metrics.sh` (no session login): 404 unless enabled, 401 without a valid token |
| Root helper | `qmanager_homeauto` (bare-path sudoers grant): `mqtt-test`, `mqtt-install`, `install-run` (internal) |
| Config | `/etc/qmanager/homeauto.json` `{mqtt{enabled,host,port,username,interval 30-600,discovery,topic}, prometheus{enabled,token_hash}, password_set, token_set}` |
| Secrets | `mqtt_password`, `metrics_token` in the root-only key store; the markers `password_set` / `token_set` are written by the key-store helper |
| Status | `/tmp/qmanager_homeauto.json` `{mqtt{state ok\|error\|no_client\|off, last_ok epoch\|null, error string\|null}}`; `/tmp/qmanager_homeauto_install.json` `{state running\|done\|failed, pid}` |
| Flags | `/tmp/qmanager_homeauto_reload` (the CGI touches it, the tick reloads), `/tmp/qmanager_homeauto_disc` (discovery already sent) |

## MQTT

- **Client:** `mosquitto_pub` if present, else `curl` when `curl -V` lists `mqtt`, else `no_client`. The UI offers `install_client`, which installs `mosquitto-client-nossl` in the background and touches the reload flag.
- **Topics:** state `<topic>/<serial>/state` (retained JSON), availability `<topic>/<serial>/status` (`online`, retained, sent every cycle), discovery `homeassistant/sensor/qmanager_<serial>_<key>/config` (retained). `<serial>` is `androidboot.serialno` from `/proc/cmdline` (lowercase alphanumerics, else `modem`).
- **Cadence:** `homeauto_tick` costs builtins until a 15 s gate opens; a publish runs in a detached subshell every `interval` seconds, one at a time. Discovery goes out once per boot and after every config change.
- **Availability:** each publish is its own short connection, so a last-will message would fire on no real disconnect and is not used. Every discovery config carries `expire_after` (3 intervals + 30 s), which marks the sensors unavailable when publishing stops.
- **Password:** read by root from the key store; for `mosquitto_pub` it goes into a 0700 temp dir as `$XDG_CONFIG_HOME/mosquitto_pub` (`-u` / `-P` lines), never argv, and the dir is removed on exit. `curl` gets it through a `-K` file. **Unverified on hardware:** that the installed `mosquitto_pub` reads that file.
- **curl fallback:** curl's MQTT publish has no retain flag and no last will, so discovery is re-sent every 10th publish.
- **State keys:** `lte_rsrp lte_rsrq lte_sinr nr_rsrp nr_rsrq nr_sinr network_type bands operator modem_temp rx_bytes tx_bytes latency_ms packet_loss uptime cpu mem`; a missing reading is `null`, which Home Assistant shows as unknown. `rx_bytes` / `tx_bytes` are the Data Used counters. Source is `/tmp/qmanager_status.json`.

## Prometheus

- Token: `metrics_token_new` makes a 64-hex token, stores it in the key store and returns it once. The CGI keeps only its SHA-256 as `prometheus.token_hash`, because `metrics.sh` runs as www-data and cannot read the key store. A new token replaces the old one.
- Accepted as `Authorization: Bearer <token>` or `?token=` (the header is preferred; query strings end up in access logs).
- Output is `text/plain; version=0.0.4` with HELP and TYPE lines; the two byte totals are counters, the rest gauges, and `qmanager_network_info{type,operator,bands} 1` carries the strings. Readings that are missing are left out.
- Scrape URL: `http://<host>/cgi-bin/quecmanager/public/metrics.sh`.
