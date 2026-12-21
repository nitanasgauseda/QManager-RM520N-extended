# Operator and SIM check

> **Applies to:** RM520N-EU / RM520N-GL · CGI tested off-device (BusyBox 1.36 sh, stub `qcmd` / `curl` / `nslookup` / `openssl`, real OpenSSL 3.0 against a local TLS server); SIM table verified against one Telia LT SIM read on hardware; TLS test and weekly audit not yet run on hardware

Card on `/system-settings/security` (`OperatorCard` in `security-check.tsx`, hook `use-operator-audit.ts`).

| Item | Value |
|------|-------|
| CGI | `system/operator_audit.sh` — GET reads the SIM (and returns `schedule`, `history`, `running`, `progress`), POST `header_test`, `dns_test`, `content_test`, `ports_test`, `tls_test`, `schedule_save`, `run_all` |
| Tests | `usr/lib/qmanager/operator_audit_lib.sh` — `oa_header_test` … `oa_tls_test`, shared by the CGI and the weekly worker; the Security Check evaluator (`oa_exposure_scan`) lives there too |
| SIM read | `AT+CRSM=176,28472,0,0,0` (EF_UST `6F38`, READ BINARY). Service *n* is bit *n-1* of the table (3GPP TS 31.102 §4.2.8) |
| Services used | 28 data download via SMS-PP (`sms_download`), 29 SMS-CB, 30 call control, 31 MO-SMS control, 122 5GS mobility info (`sa_ready`), 124 subscription identifier privacy (`id_privacy`), 125 SUCI calculated in the USIM |
| Header test | One GET to `http://httpbin.org/headers`, then `http://postman-echo.com/headers`; `QM_ECHO_URLS` overrides |

- **Read-only.** Nothing is written to the SIM. A SIM that refuses the read (status word not `144,0`) or an AT failure returns `sim.readable: false`.
- **`id_privacy` false** means the phone uses the null scheme: the subscriber number is not concealed on standalone 5G. Only a new SIM from the operator changes it.
- **Header verdicts**, first match wins: `identity` (a name matching the known enrichment list), `proxy` (`Via`, `Forwarded`, `X-Forwarded-For`…), `modified` (the `User-Agent` that arrived is not the one sent), `unexpected`, `clean`. Headers the echo services' own load balancers add are in `EXPECTED`.
- **Names only.** The response carries header names, cut to 60 characters and 20 entries, never values: a value can be the phone number itself.
- The request leaves over the cellular interface from the modem itself; in IP Passthrough the router's traffic uses the same connection.

## More tests (EU, v0.1.19-eu.7)

| Action | How | Result |
|--------|-----|--------|
| `dns_test` | `nslookup example.com 203.0.113.1` (a documentation address that runs no DNS: any answer was made on the path); `nslookup qm-nx-<time>-<pid>.com` through the modem's own resolver | `intercepted`, `nx_redirect` |
| `content_test` | the same page (`httpbin.org/html`, `QM_CONTENT_URL`) over HTTP and HTTPS, SHA-256 compared; an HTTP 4xx/5xx is an error, not a change, and a difference must show twice | `changed` |
| `ports_test` | parallel `curl --connect-timeout 5` to `portquiz.net` (listens on every TCP port; `QM_PORTS_HOST`) on 18 ports; curl exit 7/28 = blocked; port 80 must connect or the test fails | `tested[]`, `blocked[]` |

- All run only on request, from the modem itself. UDP (WireGuard) is not tested.
- `.webmanifest` is mapped in `lighttpd.conf` for the installable app (PWA); there is no service worker on purpose, so an OTA update is never hidden behind a cached shell.

## TLS test and weekly audit (EU, v0.1.19-eu.13)

| Item | Value |
|------|-------|
| `tls_test` | `openssl s_client -connect <host>:443 -servername <host> -CAfile <bundle> -verify_hostname <host> -verify_return_error`, 10 s each (`qm_timeout`), six hosts in parallel (`google.com cloudflare.com github.com wikipedia.org apple.com microsoft.com`; `QM_TLS_HOSTS`, `QM_TLS_PORT`, `QM_CA_BUNDLE`) |
| Result | `{status: ok|no_openssl, result: ok|changed|untrusted, hosts[{host, verdict: ok|changed|untrusted|unreachable, issuer_o, issuer_cn, spki (SHA-256 of the leaf public key), reason?}]}`; no `openssl` = `status: no_openssl`; no host answered or the clock is before Nov 2023 = `test_failed` |
| Schedule | `/etc/qmanager/secaudit.json` `{enabled, day 0-6 (Sun), hour 0-23}`, missing file = off, Sunday 04:00; `schedule_save` validates and replaces it atomically |
| Tick | `usr/lib/qmanager/secaudit.sh` `secaudit_tick` (poller, once a minute, nothing in the first 300 s of uptime or before the clock is set): on the day and hour, once per date (`/etc/qmanager/secaudit_state.json` `{last_run_date}`), runs `qmanager_secaudit run` detached |
| Worker | `usr/bin/qmanager_secaudit` (root; sudoers grants the bare path) — verbs `run` (detached, returns once the job holds the pid file; `already_running` otherwise), `job` (internal) |
| History | `/usrdata/qmanager/secaudit_history.ndjson`, 0644, one line per run, newest 52 kept (rewritten through a temp file); GET returns the newest 12, newest first |
| Runtime | `/tmp/qmanager_secaudit.pid`, `/tmp/qmanager_secaudit.json` `{step, total, label}` while running; `/usrdata/qmanager/secaudit_alert.txt` between the worker and the next tick |

- **Verdicts.** `ok`: the chain verifies against the bundle and the name matches. `untrusted`: it does not (a second pass without enforcement fetches the certificate for `issuer_*` and `reason`) — the strongest sign of interception, and also what a wrong clock looks like, so the test refuses to run before Nov 2023. `changed`: the chain is fine but the issuer organisation (CN when there is none) differs from the last run in which that host was `ok` or `changed`; a new key under the same issuer (normal rotation) stays `ok`. A host that times out or does not answer is `unreachable` and never alarms.
- **CA bundle.** First of `/etc/ssl/certs/ca-certificates.crt` (the file stock curl and msmtp use on the RG501Q-EU; **not yet measured on the RM520N-GL**), `/opt/etc/ssl/certs/ca-certificates.crt`, `/etc/ssl/cert.pem`, `/opt/etc/ssl/cert.pem`; none present = OpenSSL's own default. `-verify_hostname` is only passed when `openssl s_client -help` lists it.
- **History line.** `{t, results: {header: {v: clean|identity|proxy|modified|unexpected|error, names[]}, dns: {v: ok|intercepted|redirected|error, intercepted, nx_redirect}, content: {v: ok|changed|error}, ports: {v: ok|blocked|error, blocked[]}, tls: {v: ok|changed|untrusted|no_openssl|error, hosts: {<host>: {v, o, spki}}}, exposure: {v: ok|open|exposed|unknown, open[] ("tcp/22"), public[]}}}`. `error` = the test could not run (host unreachable). `exposure.v` is `exposed` when an open port is reachable from the public internet, `open` when only inside carrier NAT, `unknown` when the firewall could not be read or the modem has no cellular address.
- **Alert.** The worker compares the new line with the previous one and writes one sentence to `secaudit_alert.txt` only when something is new: a TLS host newly `untrusted` or `changed`, DNS now intercepted (or error pages redirected), a changed page, a newly injected header (or modified request), newly open cellular-side ports, newly blocked ports. The next tick sends it as alert event `security_audit` through `_ae_effective_send` / `_ae_dispatch` (the poller owns the alert engine) and deletes the file, keeping only `[A-Za-z0-9 .,:;/()&+_%'-]`, 500 characters. No file, no alert. Problems that persist are not repeated; one that goes away and returns is new again.
- **First run.** With no previous line every present problem counts as new, except blocked ports (they need something to compare with). A clean first run sends nothing.
- `run_all` returns at once; the job runs in its own session. GET `running` and `progress` tell the page when it is finished.
- `ports_test` used to return an empty body when no port was blocked (`jq -R` on empty input); it now returns `blocked: []`.
- Tunables for off-device tests (the helper unsets `SAU_*`, `QM_*`, `OA_*` under sudo): `SAU_DIR`, `SAU_CONFIG`, `SAU_STATE`, `SAU_HISTORY`, `SAU_ALERT`, `SAU_PID`, `SAU_PROGRESS`, `SAU_BIN`, `SAU_UPTIME`.

### Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_secaudit`
- uninstall: remove `/etc/qmanager/secaudit.json`, `/etc/qmanager/secaudit_state.json`, `/usrdata/qmanager/secaudit_history.ndjson`, `/usrdata/qmanager/secaudit_alert.txt`, `/tmp/qmanager_secaudit*`.
- alert engine: event `security_audit` (routing default off, all four channels).
