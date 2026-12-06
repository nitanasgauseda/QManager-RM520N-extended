# Remote access: Dynamic DNS and HTTPS certificate

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device with stub helpers; not yet run on hardware

Page `/system-settings/remote-access` (`hooks/use-remote-access.ts`).

| Item | Value |
|------|-------|
| CGI | `network/remote_access.sh` — GET state; POST `save_ddns`, `update_now`, `issue_cert`, `revert_cert` |
| Root helper | `qmanager_remote_mgr` (bare-path sudoers grant): `ddns-update`, `cert-issue`, `cert-revert`, `cert-run` (internal), `cert-renew-check` |
| Library | `usr/lib/qmanager/ddns.sh` — `ddns_update`, `ddns_target_ip`, `ddns_lan_ip` |
| Config | `/etc/qmanager/ddns.json` `{enabled, provider duckdns\|dynu\|custom, domain, address lan\|public, token_set}`; `/etc/qmanager/cert.json` `{kind self\|acme, domain, expires}` |
| Token | `ddns_token` in the root-only key store, written through the existing key-store helper (marker `token_set`) |
| Status | `/tmp/qmanager_ddns.json`, `/tmp/qmanager_cert.json` |
| acme.sh | 3.1.7, `acme.sh` + `dnsapi/dns_duckdns.sh` fetched from raw.githubusercontent.com and pinned by SHA-256, home `/usrdata/qmanager/acme` |

- **address:** `lan` points the name at the modem's private bridge address, so `https://<name>.duckdns.org` opens the modem from home with a trusted certificate even behind CGNAT. Routers with DNS rebind protection need an exception for the name. `public` uses the public IPv4 from the IP watch.
- **Refresh:** `_wt_check_remote` in `watch.sh` checks every 10 min and updates in the background when the target address changed, and once a day regardless. Saving touches the watch reload flag.
- **The token never reaches argv** in `ddns_update`: the URL goes to `curl -K -` on stdin. acme.sh itself does put the DuckDNS token into its curl arguments while issuing.
- **Certificate:** DNS-01 through DuckDNS only (the HTTP-01 port is unreachable behind CGNAT). `openssl-util` is installed from Entware on first use. The job runs as a transient unit in `/run/systemd/system` because it restarts lighttpd, which would kill a job in the CGI's cgroup. The self-signed pair is kept as `server.crt.self` / `server.key.self` for `cert-revert`.
- **Renewal:** `cert-renew-check` runs daily from the watch and re-issues when under 30 days remain.
