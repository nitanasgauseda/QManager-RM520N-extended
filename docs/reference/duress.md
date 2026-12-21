# Duress password

> **Applies to:** RM520N-EU / RM520N-GL · backend tested off-device (BusyBox 1.36 `sh`, real sudo 1.9 as `www-data`, the real key-store and remote-access helpers, stub `qcmd` / `systemctl` / `tailscale`); not yet run on hardware

An optional second login password. Typing it at the login page signs in exactly like the real password and, in the background, wipes the remote-access credentials. Off by default; it does nothing until a password is set and the switch is on. It fires once, then turns itself off.

## Files

| Item | Value |
|------|-------|
| Root helper | `usr/bin/qmanager_duress` — verbs `set-hash`, `clear`, `verify`, `status`, `trigger` (password on stdin, never argv) |
| CGI | `system/duress.sh` — GET `{success, enabled, actions, hash_set, fired_at}`; POST `save {enabled, actions}`, `set_password {password}`, `clear` |
| Login | `auth/login.sh` — `qm_duress_match`, `_duress_hit` |
| Config | `/etc/qmanager/duress.json` `{enabled, actions{secrets, remote_access, tailscale, ssh_keys, telegram, airplane}}`; missing file = off; a missing action is on, except `airplane` (off) |
| Hash | `/etc/qmanager-secrets/duress_hash` `{hash, salt, version}`, 0600 root in the 0700 key-store directory; same salted SHA-256 as `auth.json` (`qm_hash_password`) |
| Fired marker | `/etc/qmanager-secrets/duress_fired` (epoch, 0600 root, outside the www-data tree), written last by `trigger`; `status` is the only reader the CGI uses |
| `/run` | `qmanager_duress.go` (one-use hand-off from `verify` to `trigger`), `qmanager_duress.lock` (`flock`, one wipe at a time) |

## Login

`qm_duress_match` runs only when `qm_verify_password` has just failed, and only when `duress.json` says `enabled`. It pipes the typed password to `sudo -n qmanager_duress verify`. A match is treated as a successful login: the rate-limit counter is cleared, a normal session and the same two cookies are issued, the reply is the same `{"success":true}`, and the audit log gets the ordinary `login ok` line. The one difference is outside the reply: the `login` alert is not queued, and nothing mentions duress in the audit log, `qlog` or the event log. Any other result, including a missing helper or a failing `sudo`, leaves the normal failure path untouched, so a wrong password fails exactly as before (same reply, same `attempts_remaining`, same lockout ladder).

`verify` re-checks the config, compares with the stored hash using the main password's own timing-safe compare, and on a match creates `/run/qmanager_duress.go` and starts `trigger` in a transient systemd unit (`systemd-run`, as the updater does; `setsid` when that fails), then returns. The unit matters: `cert-revert` restarts lighttpd, which kills everything left in lighttpd's cgroup, and `setsid` does not leave a cgroup. `www-data` cannot fire the wipe on its own: through `sudo`, `trigger` refuses unless that marker exists, `/run` is root-only, and `verify` creates the marker only for a correct duress password. Run directly as root (SSH) `trigger` needs no marker, but it still refuses while duress is off.

`set-hash` refuses fewer than 8 characters, control characters, and the main password (`same_as_main`, checked against `auth.json`), and refuses before first-time setup. The check happens only at set time: changing the main password later to the duress password makes the duress password log in as the main one, and nothing fires.

## What `trigger` does

Each step runs only when its action is on, is independent of the others, and a failure never stops the next one. Output is one JSON line of `ok` / `failed` / `skipped` per step (discarded when started from login).

| Step | Touches exactly |
|------|-----------------|
| `secrets` | every name `qmanager_secret_set status` reports as stored, cleared through `qmanager_secret_set clear <name>` (so the `token_set` / `password_set` markers stay right); `ok` only if `status` then lists none. Includes `sim_pin`, so the SIM asks for its PIN after the next restart |
| `remote_access` | `ddns.json` `enabled=false`; `ddns_token` cleared; when `cert.json` says `acme`: `qmanager_remote_mgr cert-revert` (self-signed pair back, lighttpd restarted 2 s later), then only `/usrdata/qmanager/acme/<cert.json domain>_ecc` is deleted, and only after the revert succeeded and the domain passes `[a-z0-9.-]` with no `..` |
| `tailscale` | when `/usrdata/tailscale/tailscale` is executable: `tailscale logout` (killed after 20 s) then `systemctl stop tailscaled`; the boot symlink and state files stay |
| `ssh_keys` | `/root/.ssh/authorized_keys` and `/home/*/.ssh/authorized_keys` truncated to 0 bytes; a symlink at the file's own path is removed, never followed |
| `telegram` | `telegram_alerts.json` `enabled=false`, `chat_id=""`, `commands=false`, `token_set=false`, `bot_token` removed (`redact` and `threshold_minutes` kept); the token through the key-store helper |
| `airplane` | `qcmd 'AT+CFUN=4'` (radio off; not saved across a modem restart), then the generic `/tmp/qmanager_radio_off` marker that Cellular Settings also leaves, so the watchdog does not turn the radio back on |

After the steps: `duress_fired` is written and `duress.json` gets `enabled=false`. `remote_access` runs last, because it restarts lighttpd. The hash was moved to `duress_hash.used` when the password matched, so duress needs a new password before it can be switched on again; `clear` removes both hash files and the fired marker.

Not touched: the SSH root password, the other secrets' config files except their markers, `alert_routing.json`, the Telegram bot unit and `/tmp/qmanager_telegram_log.json`, existing web sessions, the Discord / email / SMS alert channels beyond their stored secrets.

## Invariants

- **Silent.** The helper writes no `qlog` line and no event, and sends no alert. The only trace is `duress_fired`, `duress.json` flipping off, the changed files, and the `sudo` log line below.
- **`sudo` logs every `verify`.** While duress is on, each failed login makes one `sudo` entry for `qmanager_duress verify`. Add `Defaults!/usr/bin/qmanager_duress !syslog` next to the grant to keep it out of syslog (parsed with `visudo -c`).
- **Timing.** The duress compare runs only after the main password failed, so a correct main password costs nothing extra. With duress on, a wrong password takes about 35 ms longer (one `sudo` and one hash; 70 ms against 104 ms off-device), which reveals that duress is on.
- **Rate limiting is shared.** A duress guess is a failed login until it matches; the sixth guess inside the window is `rate_limited` even when correct.
- **Hash custody.** `/etc/qmanager` belongs to `www-data` (and `qmanager_setup` re-chowns it every boot), so the hash lives in `/etc/qmanager-secrets` and the CGI learns `hash_set` / `fired_at` only through `status`. `duress_fired` lives there too, so it stays root-only across boots.
- **Integrity monitor.** When it is on, the next check reports the emptied `authorized_keys` files as an `accounts` change.
- **Root's key file.** The platform moves root's home to `/usrdata/root` (`docs/rm520n-gl-architecture.md`); the spec lists `/root/.ssh/authorized_keys`, which is what is truncated. Keys under `/usrdata/root/.ssh` are not.
- **lighttpd blip.** With an issued certificate, `cert-revert` restarts lighttpd 2 s after the sign-in, so the first page after a duress login can fail once.
- Tunables for off-device tests (env, unset under `sudo`): `DU_CONFIG`, `DU_FIRED`, `DU_HASH`, `DU_AUTH`, `DU_LIB`, `DU_KEYSTORE`, `DU_REMOTE_MGR`, `DU_DDNS`, `DU_DDNS_TOKEN`, `DU_CERT`, `DU_ACME_HOME`, `DU_TS_BIN`, `DU_TS_WAIT`, `DU_TG_CONFIG`, `DU_TG_TOKEN`, `DU_ROOT_KEYS`, `DU_HOMES`, `DU_GO`, `DU_LOCK`. The CGI honours `DU_CONFIG` and `DU_HELPER`.

## Needs from the installer (not in this change)

- sudoers: `www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_duress`, preferably with `Defaults!/usr/bin/qmanager_duress !syslog`.
- uninstall: remove `/etc/qmanager/duress.json`, `/etc/qmanager-secrets/duress_fired`, `/etc/qmanager-secrets/duress_hash`, `/run/qmanager_duress.go` and `/run/qmanager_duress.lock`. Settings and history go only with `--purge`; rules and `/tmp`, `/run` files go on every uninstall.

- Root's `authorized_keys` is truncated at both `/root/.ssh` and `/usrdata/root/.ssh` (root's home moves to `/usrdata/root` on this platform).

## Hardening (verifier pass)
- `set-hash` reads the current login password on stdin line 1 and the new duress password on line 2; it refuses `wrong_current`, so a www-data foothold cannot arm a wipe.
- `verify` caps wrong guesses root-side (10 per 15 min, `duress_guess`), and on a match moves the hash to `duress_hash.used` before the wipe starts (one use even if a step hangs).
- Hanging steps (`cert-revert`, `AT+CFUN=4`) run under `timeout` when available; a symlinked `/home/*/.ssh` is skipped.
