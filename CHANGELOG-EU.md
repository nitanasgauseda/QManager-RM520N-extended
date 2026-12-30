# QManager Extended: what this edition adds

Every function, improvement and fix of this edition on top of the original QManager RM520N (currently v0.1.20). Notes per version are on the [Releases](https://github.com/nitanasgauseda/QManager-RM520N-extended/releases) page, installation is in the [README](README.md#install).

## ✨ New Features

- **Cell transitions on Tower Map.** Arrows between the cells your modem moves between, each direction on its own, with how often the internet broke or slowed down.
- **5G NSA anchors in Signal History.** Which 4G cell shows the 5G band you want most often while data moves.
- **Lasting network changes in Network Events.** A new cell or 5G channel, another channel width or a carrier combination that is gone, once it has been confirmed over days.
- **The band the internet came back on.** Outages shows it, and Band Locking tells you before you switch off a band that often brought you back.
- **Your own towers on Tower Map.** Import a CSV or JSON list, paste coordinates or a map link, copy the tower number, and see who each position comes from.
- **Connected tower is labelled** on Tower Map, and the map opens on it again.
- **Tower Map shows towers right away.** It downloads the database by itself and draws every known tower of your operator, or of all operators, without needing your location first. With a free Unwired Labs key it can also look up a tower the database lacks.
- **Operator report.** **Monitoring → Connection Quality → Operator Report** shows whether 5G really carries your data or is only displayed, the hours the network slows down, a profile of every cell, and a log of cell, speed-ceiling and IP changes and radio or modem restarts that survives a reboot.
- **Through the carrier's NAT (off by default).** **System Settings → Remote access** tests whether your operator's shared address leaves a way in and can hold one port open without a public IP or a VPN.
- **APN test.** **Cellular → Settings → APN** tries other APNs beside your connection and shows which give a public address.
- **What the operator wrote on your SIM.** **System Settings → Security Check** shows the networks, APN limits, access class and codes stored on the SIM and warns when one changes.
- **Is my line slowed?** **Monitoring → Diagnostics** measures from your phone whether video is slowed, whether there is a fixed speed cap and whether you are slower after the data limit.
- **Bypass presets and a site test.** **Local Network → Traffic Engine** has five presets and shows how a site is blocked (DNS, address or site name) and which preset opens it.
- **Network priority.** **Cellular → Link Check** shows the speed ceiling the operator gives you, the priority class where the modem reports it (the RM520N-EU tested does not), and records changes per SIM.
- **Tower and band finder measure from your phone.** **Run now** uses the open page, because the modem's own processor stops near 150 Mbps; a scheduled run says so instead of guessing.
- **Tower finder (off by default).** **Cellular → Tower Locking** speed-tests up to four cells around you on a schedule and reports or locks the fastest; a lock you set yourself is never touched.
- **Keep this change?** APN, band lock and IP Passthrough changes undo themselves unless you confirm them (**System Settings → Protection**).
- **TR-069 block and a stealth radio-off switch** (both off by default).
- **Sidebar logo breathes while connected.** (A partition backup added in eu.5 was removed in eu.7: reading `efs2` reboots the RM520N-EU.)
- **Sidebar logo shows the connection state** (steady, connecting arc, offline fade).
- **New public IP, decoy traffic, duress password, honeypot, hidden-SMS detector and operator location view** (all off by default).
- **File integrity monitor, weekly security audit, HTTPS interception test, close-all-ports and tethering fingerprint masking** (all off by default).
- **Home location source.** **Cellular → GPS → Location** shows whether the home came from GPS or was marked on Tower Map.
- **GPS.** New **Cellular → GPS** page (off by default): fix and satellites, clock from GPS after reboot, jamming and spoofing detector with alerts, home location and geofence, drive track map; Cell Guard checks network time against GPS.
- **Band finder (off by default).** **Cellular → Band Locking** tests up to six band combinations with speed tests on a schedule and reports or applies the fastest; original bands are always restored first.
- **Weather vs signal.** **Monitoring → Signal History** can show rain over the signal charts and compare signal and speed in rain vs dry weather (Open-Meteo).
- **Home Assistant and Prometheus.** New **System Settings → Home Assistant** page: MQTT publishing with Home Assistant discovery, and a token-protected Prometheus metrics address.
- **Spanish and French, complete Russian.** **System Settings → Languages** offers Spanish, French and a fully translated Russian pack, built and published from this edition.
- **Chain AT commands.** In **System Settings → AT Terminal**, picking a ready-made command while the line already holds one appends it as `AT+A;+B`.
- **Cell share, 5G beams and transmit power.** **Cellular → Link Check** shows how much of the cell's capacity you get per carrier, the modulation level, the 5G beam serving you (with a change counter for aiming antennas) and the modem's transmit power.
- **Busiest cell hour.** **Monitoring → Signal History** adds your average cell share per hour of the day.
- **What the operator knows about your location.** **Cellular → Tower Map** shows the distance ring the network always knows and how many neighbour cells the modem measures.
- **False network time.** Cell Guard compares the cell's network time with internet time every 30 minutes and warns when they are more than 5 minutes apart.
- **Spectrum view.** **Cellular → Cell Scanner** groups scan results by technology and band and marks new cells.
- **Install as an app.** Open QManager over its trusted address and choose **Add to Home screen** / **Install app**: it opens full screen with its own icon. No offline copy is kept, so an update is never hidden.
- **More operator tests.** **System Settings → Security Check → Operator and SIM**: DNS interception, error-page redirection, page modification (the same page over HTTP and HTTPS) and blocked outgoing ports (18 common TCP ports).
- **Link Check.** **Cellular → Link Check** shows how many MIMO streams the modem gets (now, and during a built-in load test), signal and SINR on each antenna with weak ports marked, the combined carriers and total bandwidth, the operator speed cap and speed settings, and a short list of what limits speed. Refreshes every 2 seconds only while open.
- **Speed by time of day.** **Monitoring → Signal History** shows the average download speed for each hour of the day from the stored history.
- **Network diagnostics.** **Monitoring → Diagnostics** runs ping, a route trace, a DNS lookup and a largest-packet (MTU) test from the modem, one at a time and only when you press the button.
- **More long-term history.** **Monitoring → Signal History** adds latency and packet loss, and modem CPU load and free memory, from the same once-a-minute history (no extra flash writes).
- **Remote access.** **System Settings → Remote access**: Dynamic DNS for DuckDNS, Dynu or a custom URL, pointed at the modem on your network or at the public address; and a trusted Let's Encrypt certificate through DuckDNS, renewed automatically, with a button to go back to the self-signed one.
- **Compact Tailscale.** Tailscale can be installed as a size-reduced build (about 15 MB instead of 50 MB), built by this fork's GitHub workflow.
- **Telegram alerts.** **Monitoring → Alerts** has a fourth channel: paste a bot token from @BotFather and your chat ID, and connection-restored and reboot alerts arrive in Telegram, with a test button like the other channels. (The token is stored root-only beside the Discord token and reaches `curl` on stdin, never on its command line; like email and Discord, Telegram cannot send while the internet is down.)
- **Firmware update check.** **About Device** has a new Firmware update card that shows the installed build and its GL/EU variant, checks a firmware package name before you flash it (wrong variant, older, same or newer), and lists the QFirehose steps for flashing from a computer over USB. (The modem cannot flash itself: it reboots into download mode and QManager goes offline with it.)
- **Tower Map.** **Cellular → Cellular Information → Tower Map** shows your serving tower on a map or satellite view, how far it is, the distance the modem itself measures, and the true and compass direction to aim an antenna. Tap the map to set your location and drag the tower onto its real mast; corrections stay on the modem. (Tower positions come from OpenCelliD, CC BY-SA 4.0: a mirror checked by sha256, or, with your own free OpenCelliD key entered on the page, OpenCelliD's daily export, refreshed weekly when you open the page.)
- **Cell Guard.** A new **Monitoring → Cell Guard** page warns when the modem connects to a cell that behaves like a fake base station: a drop to 3G, a cell never seen here and not in the tower database, a known cell reporting a new area code, or a "far" tower the timing advance places next door. Warnings appear in Network Events and can be sent by SMS, email, Telegram or Discord (**Suspicious cell** in **Monitoring → Alerts**). The first 24 hours learn your usual cells.
- **Signal History.** **Monitoring → Connection Quality → Signal History** charts signal strength, signal quality, traffic and modem temperature over 24 hours, 7 or 30 days, recorded every minute and kept on the modem. (About 100 KB a day under `/usrdata`, written to flash every 15 minutes; nothing is recorded before the clock is set.)
- **Best cells advisor.** The same page ranks every cell the modem used by its average signal quality and, when one averaged 3 dB or more better than the cell you are on, suggests locking to it with links to Band and Tower Locking.
- **Data plan tracking.** **Monitoring → Data Plan & Temperature** counts this billing period's traffic against your plan size, shows when it resets, and warns at 80 or 90 % and at 100 % by SMS, email, Telegram or Discord (**Data plan limit** in **Monitoring → Alerts**). Enter what your operator shows once to line the count up.
- **Temperature alert.** The same page warns when the modem stays at or above your limit (75 °C by default) and logs when it cools down again.
- **Settings backup and restore.** **System Settings → Backup & Restore** downloads all QManager settings as one small file and restores it after a reset or on another modem, showing what is in the file first. Passwords and bot tokens are never put in the file; the page tells you which to enter again.
- **Scanned towers on the Tower Map.** The last **Cell Scanner** sweep now appears on **Tower Map** as a list of every operator's towers around you, located on the map, with distance and direction; **Aim** draws the line to point an antenna at any of them.
- **DNS Privacy.** **Local Network → DNS Privacy** encrypts the DNS lookups of every device on your network (DNS over TLS to Quad9, Cloudflare, Mullvad, AdGuard, Google, NextDNS or your own resolver), so your operator cannot read which sites you visit. Pick AdGuard to also filter ads at the provider. (A small forwarder on `/usrdata` that runs only while encryption is on. It catches every DNS lookup from your network, even from a router set to use the operator's DNS; dnsmasq is never restarted, and if the forwarder stops or its answers do not reach your devices, the modem gives them the carrier's DNS back within two minutes.)
- **Silent SMS detection.** Cell Guard now checks incoming SMS every 5 minutes and warns about silent (type 0) messages, flash messages, messages addressed to the SIM card itself and configuration pushes, which are used to locate or reconfigure a device without its owner noticing. Turn it off with **Check incoming SMS** on **Monitoring → Cell Guard**. (Some modems discard type 0 messages before storing them; those cannot be seen.)
- **Security Check.** **System Settings → Security Check** shows which services on the modem the internet can reach over IPv4 and IPv6, closes any of them with one click, and points out USB debugging (ADB), Cell Guard and encrypted DNS settings worth a look. Closing a port affects only the cellular side.
- **Activity Log.** **System Settings → Activity Log** lists every sign-in, failed password and settings change with its time and address, and **Monitoring → Alerts** can now send a message for each sign-in (**Sign-ins to QManager**, off by default). (The newest 500 entries are kept; request contents and passwords are never recorded.)
- **Telegram commands.** Turn on **Commands** on the Telegram tab of **Monitoring → Alerts** and send `/status`, `/signal`, `/ip`, `/data` or `/reboot` to your bot to get answers from the modem. Only your saved chat is answered, and a reboot asks you to confirm. (One idle request to Telegram every 50 seconds; old commands sent while the modem was offline are ignored.)
- **SIM change and roaming alerts.** QManager tells you when the SIM card is changed or pulled out, and when the modem starts roaming on a foreign network; **Monitoring → Data Plan & Temperature → Roaming** can also block your devices' data until it is back home. (Roaming is read from the network registration every 2 minutes; calls and SMS keep working while data is blocked.)
- **Public IP and carrier NAT.** **System Settings → Security Check** shows the address the internet sees and whether your operator shares it with other customers, and can alert you when it changes. (Asks api.ipify.org every 30 minutes; turn it off on the same card.)
- **Outages.** **Monitoring → Connection Quality → Outages** shows how often the internet dropped over 7, 30 or 90 days, the availability, the worst hours of the day and the cells the modem was on at the time.
- **Monthly report.** On the first day of each month a summary arrives by email, Telegram or Discord: data used, outages, average signal and the main cell (**Monthly report** in **Monitoring → Alerts**).
- **Resources.** **Monitoring → Resources** shows processor and memory use, flash space and the programs using the most of them, updated every 5 seconds.
- **Operator and SIM check.** **System Settings → Security Check** has a new card. A test shows whether your operator adds your phone number or a subscriber ID to unencrypted web requests, and the card reads from the SIM whether your subscriber number is encrypted on standalone 5G and whether the SIM accepts commands sent by SMS. (One plain-HTTP request to a public echo service, only when you press the button; only header names are shown. The SIM is read, never written.)
- **Hide personal data in Telegram.** Turn on **Hide personal data** on the Telegram tab of **Monitoring → Alerts** and IP addresses, cell IDs and phone numbers are replaced with `[hidden]` in every alert and command reply before it leaves the modem.
- **Lithuanian APN presets.** Telia, Bitė and Tele2 (voice and data-only SIMs) are now in the operator list on **APN Settings** and **Custom SIM Profiles**.
- **Hide the modem from internet scans.** A new **Cellular-side privacy** card in **System Settings → Security** stops the modem answering ping and closed-port probes from the cellular side, so scanners see nothing. Your router, its traffic and VPNs such as NetBird are not affected. (Drops inbound echo-request and outbound unreachable/RST on `rmnet+`, IPv4 and IPv6; NDP left alone.)
- **Turn IPv6 off for your network.** The same card can stop the router and devices behind the modem getting IPv6, so they use IPv4 only; the modem keeps its own IPv6. (Blocks IPv6 forwarding, router advertisements and DHCPv6 on the LAN bridge; re-applied after a re-dial.)
- **eSIM profiles.** New **Cellular → Settings → eSIM** page: see the EID, switch, rename and delete profiles, and download a new one with the operator's activation code. Needs an eSIM chip or a removable eSIM card in the SIM slot; a regular SIM shows "No eSIM found". (lpac v2.3.0 over AT+CCHO/CGLA with an AT+CSIM fallback.)
- **Jamming detection.** **Monitoring → Cell Guard** now warns when signal quality collapses while signal strength stays the same for 3 minutes, which is what a jammer does, and tells you when it is back to normal. Turn it off with **Detect jamming**. (LTE and 5G separately, against a learned per-cell baseline.)
- **The router keeps its internet after the carrier changes the IP (IP Passthrough).** When the carrier gives the modem a new IPv4 address (after a reboot or a re-dial), the router behind it used to keep the old one and lose the internet until it was restarted. The modem now restarts its Ethernet link 20 seconds after the change, so the router asks for the new address. (At most once per 10 minutes; logged in Network Events.)
- **Alert when the router behind the modem stops responding.** **Local Network → Ethernet** has a new **Router behind the modem** card: the modem checks every minute that your router answers and alerts you by SMS, email, Telegram or Discord after 3 minutes of silence, and again when it is back. The router is found automatically in IP Passthrough. (Ping, then ARP, on the LAN bridge; a router that still forwards but whose DHCP or DNS crashed is not detected.)
- **Scan an eSIM QR code.** **Cellular → Settings → eSIM** has a **Scan QR code** button: take a photo of the operator's QR code or pick a screenshot, and the activation code fills in by itself. The picture stays in your browser.
- **Why the internet went.** **Monitoring → Connection Quality → Outages** now shows a reason next to each outage: weak signal, interference, no network, registration refused, no SIM, modem not answering, or a lost data session while the signal was fine. (Read from what the modem already reported at that moment; older outages have no reason.)
- **Unusual cell changes in Cell Guard.** **Monitoring → Cell Guard → Findings** notes when the network moves the modem from a strong cell to a clearly weaker one, or switches cells 8 or more times in 10 minutes. (Information only, no alerts.)
- **SIM card and SIM PIN.** **System Settings → Security** has a new **SIM card** card: the operator name stored on the SIM, the SMS centre, whether the PIN lock is on and how many attempts are left, and buttons to turn the PIN on or off, change it, or unlock the SIM. With **Unlock automatically after a restart** on, the modem enters the PIN itself after every restart, so the internet comes back without you; it never retries a PIN the SIM refused and never acts with fewer than two attempts left. (The PIN is kept where only root can read it.)
- **See what the internet throws at the modem.** **System Settings → Security** has a **Blocked from the internet** card: how many packets the firewall dropped, by port, hidden pings and unrequested IPv6 to your devices. (Read from the firewall's own counters when you open the page; no new firewall rules.)
- **Who is talking to whom.** A second new card on the same page lists the connections open through the modem right now, per device, with the addresses and ports each one talks to. (In IP Passthrough every flow shows under your router's address.)
- **Changes since the last scan.** **Cellular → Cell Scanner** now lists cells that appeared or disappeared since your previous full scan.
- **Cell Guard: same cell, new distance.** Cell Guard notes when the cell you are on suddenly measures about a kilometre nearer or farther without a cell change, which a copied cell identity can cause (shown in **Findings**, never alerted).

## 🛠️ Improvements

- **Cellular Information** shows the 4G channel quality, transmit power, channel widths and the network's own name.
- **Antenna Alignment and Link Check** show the 5G path loss on firmware where it was checked, and a recorded antenna position keeps it together with the transmit power.
- **Link Check** shows the streams of every carrier.
- **5G standalone:** the base station number comes from the modem and is no longer guessed; Tower Map keeps 5G cells apart.
- **Sites uses less memory.** It checks three sites at a time instead of all at once, and its service ends while the monitor is off.
- **Updates check for room first.** Memory and flash are checked before anything is changed, and the page says how many MB are missing.
- **Takes less flash.** The encrypted DNS, eSIM and carrier NAT programs share one file, about 4 MB less on the modem.
- **Software Update installs the EU edition.** **System Settings → Software Update** and automatic updates now look for new versions in this repository instead of the original, so updating no longer replaces the EU edition with the original. (Versions `vX.Y.Z-eu.N` count as newer than `vX.Y.Z`; a release needs `qmanager.tar.gz` and `sha256sum.txt` from `qmanager-build/`.)
- **The web page loads faster.** Pages, scripts and styles are sent compressed and cached by the browser, so QManager opens several times faster over Wi-Fi. (lighttpd `mod_deflate` with a cache on `/usrdata`, enabled only if the installer's config test passes.)
- **Less work while nobody is looking.** The background poller asks the modem about four times less often while no QManager page is open, and goes back to full speed as soon as one is.
- **Less wear on the flash.** The Data Used counter is kept in memory and saved to flash every 5 minutes instead of every few seconds.

## 🐛 Fixes

- **Cell Guard** counts each reading once, so three poor readings no longer pass for three minutes of jamming, and it keeps two networks with the same cell number apart.
- **Cell Guard's 2G/3G warning** no longer assumes Lithuania.
- **What your operator knows about your location** uses the serving network also beside another network of the same country.
- **Copy buttons in pop-up windows** work over plain HTTP; they reported success and copied nothing.
- **Check on CellMapper** no longer carries your home position when the tower's place is unknown.
- **Roaming:** Tower Map, Cell Guard and the operator's view of your location use the network that serves you, not the SIM's own.
- **Operator Report** lists its changes and restarts; on the modem that list was always empty.
- **A 4G and a 5G tower with the same number** no longer share one saved position.
- **First install works again.** Entware replaced its `opkg` file on 17 December 2026, and the installer refused the new one (`SHA-256 mismatch`). The package now carries a checked copy, so this cannot stop an install again.
- **Corrected schedules and statistics.** Windows over midnight, a reboot schedule that is off, restored alerts, 5G SA history, averages, data plan after a reset, outages across months.
- **Pages no longer crash** when the modem's status reply is incomplete (Dashboard, Band Locking, About Device).
- **Router gets internet back after a modem reboot** (IP Passthrough over Ethernet renews after every boot, checks that the router took the address, and tries again if not).
- **Software Update picks the newest version by number.** eu.10 and later were hidden behind eu.9 by GitHub's text ordering.
- **No false "router is not responding" alert when the carrier changes the IP.** In IP Passthrough the modem kept checking the router on the old address for a few minutes, sent the alert, and only then noticed the new address. It now notices the change within about 20 seconds, tells the router to renew sooner, and does not count failed checks while the address is changing.
- **IP Passthrough is recognised even when the modem starts slowly.** After some boots QManager read the passthrough setting before the modem was ready and treated it as off until the next restart, so the router was not told to renew its address and stayed without internet. It now reads the setting again until the modem answers. (Measured on hardware: `ippt_mode` stayed `disabled` 12 minutes after boot.)
- **Tailscale install script is no longer kept in a shared folder.** The script the installer runs as root now lives where only root can write. (`/run/qmanager_tailscale`, not `/tmp`.)
- **Less background work on every poll.** Cell Guard, Data Plan, DNS Privacy and the watch checks no longer start helper programs each cycle just to read the time. (8 fewer process starts per cycle.)
- **More state files are written safely.** The outage log, Cell Guard's learning and SMS lists, the IP Passthrough address and restored settings are written through random temporary names or refuse a planted link.
- **Uninstalling no longer stops halfway.** The uninstaller stopped at the first firewall chain that did not exist; it now carries on.
- **Firewall protection comes back after the modem re-dials.** The web page's IPv4 and IPv6 protection and the ports closed in **System Settings → Security Check** are now checked every 2 minutes and put back if the operator connection reset wiped them; before, only stealth and LAN IPv6 rules were. (`qmanager_firewall ensure` checks every QManager hook and rebuilds on any mismatch.)
- **Stealth mode no longer leaves the modem's own connections hanging.** Hiding from scans now drops only resets that answer outside connection attempts; connections the modem opens itself (Traffic Engine, Tailscale, updates) close normally. (OUTPUT RST drop limited to `--ctdir REPLY`.)
- **Telegram commands work only in your private chat with the bot.** In a group, any member could send `/reboot`; commands sent in a group are now ignored, while alerts to a group still arrive.
- **Sign-in alerts can no longer be faked with your own text.** The alert text is written by QManager itself from the sign-in result and address. (The `/tmp` queue now carries only `ok|locked` and the address.)
- **Safer temporary files.** Telegram log trimming, Cell Guard, Data Plan, Outages and roaming/public-IP state are written through random temporary names, so a planted link can never redirect a root write. (`mktemp` + `mv` instead of fixed `.tmp` names, `0644` kept for the web page.)
- **Cell Guard reads SMS in one step.** The SMS mode switch and the list are sent as one AT command, so another program cannot change the mode in between.
- **The OpenCelliD key never appears in the process list.** Downloading with your key now needs curl; without curl, remove the key to use the mirror.
- **dnsguard builds from a clean checkout.** `build-dnsguard.sh` now fetches Mozilla's CA bundle (sha256-checked), or uses `DNSGUARD_CA_BUNDLE` or the build host's bundle, so the embedded trust roots are current on every build.
- **Traffic Engine no longer cuts the internet in IP Passthrough mode.** With **Local Network → Traffic Engine** on, devices behind a router in IP Passthrough lost every web page while the modem itself stayed online; the engine now listens on, and redirects to, the modem's LAN address. (tpws bound to, and REDIRECT rewrote to, the carrier IP that the router also uses.)
- **The QManager page is no longer reachable over the carrier's IPv6.** The firewall that limits the web page to your own network now covers IPv6 as well as IPv4; before, a modem with a public IPv6 address served the sign-in page to the internet.

## 📦 Third-party software

- **lpac v2.3.0** (AGPL-3.0, estkme-group) for eSIM, shipped as a static ARMv7 build with a one-line fix to its stdio driver; source and patch notes in `dependencies/NOTICE` and `dependencies/lpac-stdio.patch`.
- OpenCelliD tower data is downloaded with your own API key; no data is bundled.

## License

Same as the original: MIT + Commons Clause. lpac keeps its own AGPL-3.0 license.
