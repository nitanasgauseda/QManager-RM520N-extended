# qmanager_helpers: three Go programs in one file

> **Applies to:** RM520N-EU / RM520N-GL · tested off-device (ARM builds under qemu, installer step in a sandbox), not yet on hardware

| Item | Value |
|---|---|
| Source | `helpers/`: `main.go` picks the program, `dnsguard/`, `esim/`, `cgnat/` hold them (Go, standard library only) |
| Build | `build-helpers.sh`, called by `build.sh`; `.github/workflows/helpers.yml` tests and packs when these files, the installer or the tests change |
| On the modem | `/usrdata/qmanager/bin/qmanager_helpers`, with links `qmanager_dnsguard`, `qmanager_esim`, `qmanager_cgnat_bin` beside it |
| Installer | `install_go_helpers` in `install_rm520n.sh` |

Each Go program carries the same runtime, TLS and HTTP code. As three files they took 14.6 MB (up to eu.16); the one file takes 5.8 MB, and about 60% less when compressed the way UBIFS stores it (an estimate, not measured on a modem).

- **The name decides.** `helpers/main.go` runs the program named by `argv[0]`. Units, scripts and `/proc/<pid>/cmdline` checks use the old paths and names, so nothing else had to change. Started by its own name it only answers `check` with `ok`.
- **The installer switches only to a file that has run.** The new copy is written beside the old one, synced, compared with the package, asked for `check`, then renamed; only after that do the links replace the separate programs of eu.16 and older. If the copy fails (full flash, damaged file), the earlier programs stay. The first update needs room for the new file while the old ones are still there.
- **Going back:** an older version's installer renames its own files over the links. `qmanager_helpers` stays behind unused until the next update or an uninstall.
- **A program added here** needs a line in `programs` (`helpers/main.go`), its name in the installer's link loop, in `uninstall_rm520n.sh` and in the table above.
- **Shared start-up cost.** Every program runs the package initialisers of all three: keep package-level variables cheap. Measured on x86-64: the DNS forwarder's memory went from 9.8 to 10.9 MB, 0.2 MB of it private. Its unit allows 24 MB.
- **The Discord bot stays apart.** It is packed already, has its own dependencies, and lives in `/usr/bin` on the root filesystem, so moving or fetching it would free nothing on `/usrdata`.
