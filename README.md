<div align="center">
  <img src="public/qmanager-mark.svg" alt="QManager" width="96" />
  <h1>QManager Extended</h1>
  <p><b>The extended edition of QManager for Quectel RM520N modems.</b><br/>
  More monitoring, more privacy, more control, and tools that show what your operator really does.</p>

  ![Version](https://img.shields.io/github/v/release/nitanasgauseda/QManager-RM520N-extended?style=flat-square&label=version&color=blue)
  ![Platform](https://img.shields.io/badge/modem-RM520N--EU%20%7C%20RM520N--GL-orange?style=flat-square)
  ![License](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-green?style=flat-square)
</div>

QManager is a web interface that runs on the modem itself. This edition keeps everything the original has and adds the functions below.

**[Install](#install)** | **[Full list of additions](CHANGELOG-EU.md)** | **[Releases](https://github.com/nitanasgauseda/QManager-RM520N-extended/releases)** | **[Report a problem](https://github.com/nitanasgauseda/QManager-RM520N-extended/issues)**

<div align="center">
  <img src="docs/screenshots/operator-report.png" alt="Operator Report: whether 5G is really used, slower hours and what changed" width="860" />
  <br/><br/>
  <img src="docs/screenshots/signal-history.png" alt="Signal History" width="860" />
  <p><sub>Screenshots use sample data.</sub></p>
</div>

## What this edition adds

### See what your operator does

- **Operator Report**: whether 5G really carries your data or is only displayed, slower hours, and every change to cells, speed ceiling and IP address
- **Link Check**: MIMO streams, signal per antenna, 5G beam, your share of the cell and what limits your speed
- **Throttling test**: whether video is slowed or your line has a fixed cap
- **CGNAT test and port keeper**: whether the shared address leaves a way in, and one port held open
- **APN test**: which APNs give you a public address
- **Tests for DNS interception, changed pages, blocked ports and tracking headers**

### Find a better signal

- **Tower Map**: the towers of your operator, the one you are connected to, the direction to aim an antenna, and how the connection does when the modem moves between cells
- **Band finder and tower finder**: speed-test the combinations on a schedule and report or apply the fastest
- **Signal History**: signal, speed, latency and temperature for up to 30 days, the best cells ranked, and which 4G cell brings 5G
- **Outages**: how often the internet dropped, when, why, and on which band it came back

### Security and privacy

- **Cell Guard**: warnings about cells that behave like a fake base station, jamming and silent SMS
- **DNS Privacy**: encrypted DNS for every device on your network
- **Security Check**: which ports the internet can reach, closed with one click
- **Stealth mode, honeypot, file integrity monitor, activity log and sign-in alerts**
- **SIM check**: what the operator stored on your SIM, and the SIM PIN

### Alerts and remote control

- **Telegram** alerts and commands (`/status`, `/signal`, `/ip`, `/data`, `/reboot`)
- **Alerts** for data plan, temperature, SIM change, roaming, a new IP address and a router that stops answering
- **Home Assistant** (MQTT) and **Prometheus**
- **Dynamic DNS** and a trusted HTTPS certificate

### Everyday use

- **eSIM profiles**, with QR code scanning
- **GPS** with a track map and geofence
- **IP Passthrough** that gets the router back online after the operator changes the address
- **Changes that undo themselves** when they cut your connection
- **Data plan tracking**, monthly report, settings backup and network diagnostics
- **More languages**: Spanish, French and complete Russian
- **Installs as an app** on your phone

Many of these are off until you turn them on. Details are in the [full list](CHANGELOG-EU.md).

## Supported modems

| Modem | Status |
|---|---|
| Quectel RM520N-EU | Used daily with this edition |
| Quectel RM520N-GL | Same platform; the original QManager is developed on it |
| Quectel RG501Q-EU and other SDX55 modems | May work, not tested with this edition |

You need ADB or SSH access to the modem and an internet connection. Nothing has to be installed beforehand.

## Install

Open the modem's console (`adb shell` or SSH) and run:

```sh
curl -fsSL -o /tmp/qmanager-installer.sh \
  https://github.com/nitanasgauseda/QManager-RM520N-extended/raw/refs/heads/eu-edition/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```

Choose **1**. The first install takes several minutes and is silent for a while in step 3. The modem restarts at the end; then open its address in a browser (`https://192.168.225.1` by default) and create a password.

<details>
<summary><b><code>curl: not found</code></b></summary>

```sh
wget -O /tmp/qmanager-installer.sh \
  https://github.com/nitanasgauseda/QManager-RM520N-extended/raw/refs/heads/eu-edition/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```
</details>

<details>
<summary><b>Neither <code>curl</code> nor <code>wget</code> works on the modem (from Windows, over ADB)</b></summary>

```powershell
curl.exe -fsSL -o qmanager-installer.sh https://github.com/nitanasgauseda/QManager-RM520N-extended/raw/refs/heads/eu-edition/qmanager-installer.sh
adb push .\qmanager-installer.sh /tmp/
adb shell bash /tmp/qmanager-installer.sh
```
</details>

<details>
<summary><b><code>SHA-256 mismatch</code> for <code>opkg</code></b></summary>

Your installer is from before 26 December 2026. Download it again with the command above and run it once more.
</details>

**Coming from the original QManager?** Run the same command. It upgrades in place and keeps your settings.

### Update

**System Settings → Software Update**. You can also go back to an older version there.

### Forgotten password

```sh
qmanager_reset_password
```

### Uninstall

```sh
bash /tmp/qmanager_install/uninstall_rm520n.sh           # keeps your settings
bash /tmp/qmanager_install/uninstall_rm520n.sh --purge   # removes them too
```

`/tmp` is emptied at every restart. If the folder is gone, unpack `qmanager.tar.gz` from the [latest release](https://github.com/nitanasgauseda/QManager-RM520N-extended/releases/latest) in `/tmp` first.

## Build from source

```bash
git clone https://github.com/nitanasgauseda/QManager-RM520N-extended.git
cd QManager-RM520N-extended
bun install
bun run build
```

Technical documentation is in [docs/](docs/README.md).

## Credits and license

QManager Extended is a fork of [QManager RM520N](https://github.com/dr-dolomite/QManager-RM520N) by DrDolomite, extended and maintained separately. Please report problems with this edition [here](https://github.com/nitanasgauseda/QManager-RM520N-extended/issues), not to the original author.

[MIT with Commons Clause](LICENSE): free to use, change and share, not to sell. Commercial licenses are available only from the original author.
