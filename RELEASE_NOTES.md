# 🚀 QManager RM520N BETA v0.1.19-eu.8

This release fixes fresh installs, which v0.1.18 stopped partway through with a checksum error, and speeds up internet outage detection.

> One-click OTA from **System Settings → Software Update** if you're on v0.1.5 or newer.

**EU edition:** this is the original v0.1.19 plus everything the EU edition adds (Telegram alerts and commands, Tower Map, Cell Guard with jamming detection, eSIM, DNS Privacy, Security Check, Signal History, Outages, router watch and IP Passthrough renew, and more). The full list is in [CHANGELOG-EU.md](CHANGELOG-EU.md).

**New in v0.1.19-eu.7:** QManager can be installed as an app on your phone (Add to Home screen); **System Settings → Security Check → Operator and SIM** adds tests for DNS interception, error-page redirection, page modification and blocked ports.

**Fixed in v0.1.19-eu.6:** **Link Check** showed "Couldn't read the link" on the modem; it now reads the link.

**New in v0.1.19-eu.5:** **Cellular → Link Check** shows what limits your download speed: MIMO streams now and during a load test, signal on each antenna, the combined carriers and the operator speed cap; **Monitoring → Signal History** adds speed by time of day; the compact Tailscale build hides the Tailscale SSH switch it does not support.

**Fixed in v0.1.19-eu.4:** after **Get trusted certificate** the Remote access page no longer waits forever: it says the certificate is installed and which address to open; the certificate expiry date is now read correctly, so automatic renewal works.

**New in v0.1.19-eu.3:** **Network diagnostics** (ping, route, DNS lookup, largest packet) on **Monitoring → Diagnostics**; latency, packet loss, modem CPU and free memory charts on **Monitoring → Signal History**; **Remote access** on **System Settings** with Dynamic DNS (DuckDNS, Dynu or your own URL) and a trusted Let's Encrypt certificate through DuckDNS; and a **compact Tailscale** option that takes about a third of the space.

**New in v0.1.19-eu.2:** **Blocked from the internet** and **Who is talking to whom** cards on **System Settings → Security**, changes since the last scan in **Cell Scanner**, a Cell Guard note when your cell suddenly measures about a kilometre nearer or farther, and a Refresh button on Cell Guard that shows it is working.

**New in v0.1.19-eu.1:** a **SIM card** card on **System Settings → Security** (SIM PIN on/off, change, unlock, and automatic unlock after a restart), the reason for each outage on **Monitoring → Connection Quality → Outages**, and unusual cell changes in **Cell Guard**.

## 🛠️ Improvements

- **Faster, steadier internet check** — When the first probe target stops answering, the other three are now tried at the same time, so a failing check takes about 4 seconds instead of up to 13, and the **sensitive** profile reacts much sooner. (`qmanager_ping` runs the fallback legs in parallel, uses fewer process forks per cycle, and times the debounce from the start of the first failing probe.)
- **Packet loss and jitter no longer reset** — Switching to a backup target no longer wipes the latency history on the dashboard and **Monitoring → Connection Quality**, so loss and jitter stay meaningful on a flaky link. (The history ring records which leg answered; jitter only compares samples from the same target.)

## 🐛 Fixes

- **Fresh installs work again** — On a modem without Entware, the v0.1.18 installer stopped with "SHA-256 mismatch … discarding download" and never finished. It now installs normally; upgrades were never affected. (The pinned checksum for Entware's `opkg` was wrong; it now matches the file the mirror serves.)

## 📥 Installation

### Upgrading from v0.1.18

**System Settings → Software Update** → Download → Install. No SSH/ADB needed. All settings preserved.

### Fresh Install

> **No SimpleAdmin required.** QManager installs completely standalone — you do **not** need to install (or uninstall) SimpleAdmin or the RGMII toolkit first. The installer bootstraps everything itself (Entware, web server, users, services).

SSH or ADB into the modem and run:

```sh
curl -fsSL -o /tmp/qmanager-installer.sh \
  https://github.com/nitanasgauseda/QManager-RM520N-extended/raw/refs/heads/eu-edition/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```

No `curl`? Use `wget` — the installer works either way:

```sh
wget -O /tmp/qmanager-installer.sh \
  https://github.com/nitanasgauseda/QManager-RM520N-extended/raw/refs/heads/eu-edition/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```

## 💙 Thank You!

Bug reports and feature requests welcome on [GitHub Issues](https://github.com/dr-dolomite/QManager-RM520N/issues).

Like what's new? QManager is built and maintained for free — if these updates have made your setup a little better, you can show your support via [Wise](https://wise.com/pay/business/blackcatdev?currency=USD) or [PayPal](https://paypal.me/iamrusss). Every bit helps keep this project alive. [GitHub Sponsors](https://github.com/sponsors/dr-dolomite) works too.

**License:** MIT + Commons Clause — **Happy connecting!**
