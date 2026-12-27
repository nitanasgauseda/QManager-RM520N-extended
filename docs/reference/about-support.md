# About Device, Support & Donate

> **Changed in eu.18.** The pages speak for this edition. `aboutDevice.qmanager.note` describes it, one line credits
> DrDolomite (the licence asks for the copyright notice), and the Credits dialog links the original project and the
> people it thanked. "Email the maintainer" is gone, because it sent this edition's problems to the original author.
> Donations go to this edition's maintainer: see **Donation wallets**.

The design-language adoption pass for `/about-device`, `/support` and the Donate dialog,
landed 2026-09-07. Three surfaces that had never migrated: no `shapes.ts`, no page cascade,
hairline table rows, retired inks, and **zero** translated strings between them.

Two families, two shape modules, one shared donate component:

| Path | Owns |
| --- | --- |
| `components/about-device/shapes.ts` | All geometry and tone for `/about-device` |
| `components/about-device/derive.ts` | `aboutView()`, the internet-tone derivation, the row builders |
| `components/support/shapes.ts` | All geometry and tone for `/support` **and** the dialog, incl. `WALLET` |
| `components/support/donate-links.tsx` | The wallet list, rendered by the band **and** the dialog |

Geometry is restated per family. Neither imports from `components/cellular/**`.

---

## Donation wallets

`WALLETS` in `donate-links.tsx` holds three addresses: BTC, ETH / USDT on Ethereum (ERC-20), and USDT on Tron (TRC-20).
They are the owner's, taken from the README of his TriumphDiag repository on 2026-12-27. The Wise, PayPal and GitHub
Sponsors buttons, and their brand-colour pills, collected for the original author and were removed on the owner's request.

⚠️ **A payment cannot be undone, so change an address and its QR together.** `public/donate/<id>.svg` encodes the plain
address and nothing else. To change one:

1. Check the address's own checksum (bech32 for `bc1…`, EIP-55 capitals for `0x…`, base58check for `T…`).
2. Make the QR: `python3 -c "import segno; segno.make('<address>', error='m', micro=False).save('public/donate/<id>.svg', border=2, light='#fff', omitsize=True)"`.
3. Open `/support`, show the QR and read it with a scanner. It must equal the text above it.

The address is shown whole, never truncated, so a donor can compare every character. Copying goes through `copyText`,
which puts its textarea inside the open dialog: a modal pulls focus back from anything outside it, and over plain HTTP
the copy would then take nothing.

---

## `TonalBanner` cannot be used on either route

`components/ui/tonal-banner.tsx:94` types `icon: MaterialSymbolName` and `:158` renders a
`MaterialSymbol`. Both routes are **lucide** per `../../../../docs/product/DESIGN.md`'s Icon-Boundary table, so the
primitive is unusable here without breaking the boundary. The band's failure notice is
therefore `NOTICE` in `about-device/shapes.ts` rather than the shared primitive.

This is not an About Device quirk — it applies to every lucide route, and the next surface to
need a card-scoped banner will hit it.

---

## What the page reports, and what it must not claim

**"Firmware revision", not "System Version".** `system.openwrt_version` is
`/etc/quectel-project-version`'s `Project Rev` — a Quectel build string, not a host OS
version. The wire field keeps its legacy name; only the label changed. It sits beside
Firmware because that is what it qualifies.

**The Internet tile is the only runtime tone on the band.** `success` when
`network.public_ipv4` came back from `about.sh`'s ipify probe, `warning` when it did not. The
caption names the probe, so the tile never claims more than it knows: a blank answer means the
3s `curl` found no upstream, which is not the same as the device being unreachable. Every
other disc is neutral — a colour that never changes encodes nothing.

**`about.sh` caches the public IPs for 300 s.** The two ipify fetches (`api.ipify.org`,
`api6.ipify.org`, 3 s each) cost up to 3 s per page load, so a result is kept in
`/tmp/qmanager_public_ip` as one line, `wan4|wan6|pub4|pub6|epoch`. The WAN addresses come
from `/tmp/qmanager_status.json`. The cache is reused only when the file is owned by the CGI's
user (`[ -O ]`), is a regular file and not a symlink, is under `PUB_IP_TTL` (300 s) old, the
WAN IPv4 is known, and both WAN addresses still match; otherwise both fetches run. A new
result is written to a temp file and `mv`ed into place, and only when the public IPv4 came
back. An empty public IPv6 is cached only when there is no WAN IPv6, so a v4-only carrier does
not pay the 3 s v6 timeout on every load.

The consequence for the Internet tile: if the upstream dies but the WAN addresses do not
change, the tile keeps showing the cached IPv4 (`success`) for up to 300 s.

**One failure, one message.** `aboutView()` returns `loading | loaded | unreachable` and every
child reads it; no component infers state from a payload's shape. On `unreachable` the band
carries the notice and the Retry, and both cards go honestly empty. The retired pair printed a
destructive alert in one card while the other rendered six network rows of `-`, so a dead read
and a device with no addresses were indistinguishable.

The ordering inside `aboutView()` is load-bearing: a re-read that **fails** drops to empty even
with stale figures in state, while a re-read still **in flight** keeps the loaded view rather
than flashing skeletons over figures the user is already reading.

**An em dash is a reported absence, never a failed read** — the whole card fails together, so
inside a loaded card `—` can only mean the device has no value. The provenance line under
Addresses says so.

---

## Things that look like drift and are not

**The QR plate is white in both themes, deliberately.** A themed plate is unscannable. This is
a functional requirement, not a token violation.

**Eyebrow caps live in CSS, not in the leaves.** `EYEBROW` carries `uppercase`, and the English
keys read `Model` / `Modem firmware` / `Host system` / `Internet`. A pre-uppercased leaf would
push English casing into five locales; `text-transform` is locale-aware where a baked string is
not.

**Metric rows carry the fill; there is no second group fill.** The rows are
`surface-container` and the group around them is a transparent labelled cluster. Stacking a
`rounded-tile` group fill under them would put `surface-container` on `surface-container` — a
1.00:1 edge. The constants are `GROUP` / `ROW_LIST`, deliberately *not* named `ROW_GROUP`, so
nobody reads them as the `local-network/ethernet` composition.

**Several strings are constants, not keys**, because they are proper nouns or addresses:
`LINKS.DISCORD_NAME` ("Cellular Modem Talk/Development"), `LICENSE` ("MIT + Commons Clause"),
the repo URLs, and the coin and network names in `donate-links.tsx`. The Discord name was briefly a key, and `i18n:check` correctly flagged it as
identical in all five locales; the allowlist was the wrong fix, since suppressing "Cellular",
"Modem" and "Development" globally is what that file's own readme forbids.

**The repo slug is this fork's, `nitanasgauseda/QManager-RM520N-extended`**, matching `system/update.sh`'s
`GITHUB_REPO`. The approved mock carried `dr-dolomite/QManager`, which 404s.

---

## i18n

73 leaves across three new sections of the existing `common` namespace — `aboutDevice.*`,
`support.*`, `donate.*`. A **new namespace file would need registering by hand** in
`lib/i18n/resources.ts`, which is why these are sections rather than a fourth pack.

All five packs are **CRLF**. A `JSON.parse` → `JSON.stringify(obj, null, 2)` round-trip is
byte-identical on all five *provided* the CRLF is restored and the trailing newline preserved —
verified before writing, so the diff contains only the added sections.

⚠️ **`i18n:check` cannot catch a called key that exists in no pack.** It compares packs against
each other, so a key called by a component and declared nowhere passes the gate green and
renders its dotted path on screen. `donate.band.title` and `donate.band.body` did exactly that.
Audit both directions — called-but-undeclared *and* declared-but-uncalled — against the settled
sources, including the dynamic `${K}.${row.labelKey}` paths built in `derive.ts`.

---

## Measured, not read from class strings

Confirmed in the rendered DOM at the close of the pass:

| Claim | Measured |
| --- | --- |
| Symmetric-Pair Rule | `/about-device` 527 / 527 · `/support` 445 / 445 |
| Tile pin, not a floor | 104 / 104 / 104 / 104 |
| Metric rows | 40px · action rows 64px · pills 42px (40px, 44px coarse, after the Rule of 4 retune) |
| `rounded-card`, `border-0` | 16px, 0px |
| **`CARD_SHELL`'s whisper beat `card.tsx`'s `shadow-sm`** | `lab(7.74 -0.53 -4.00 / 0.06) 0 1px 2px` — the token, not `rgba(0,0,0,.1) 0 1px 3px` |
| Dialog at 390px | 358px wide, 16px radius, no horizontal overflow |

That shadow row is why `CARD_SHELL` carries the important marker: `cn()` cannot dedupe an
arbitrary shadow against the primitive's own, because `tailwind-merge` reads an arbitrary
shadow value as a shadow *colour*, so both survive and emission order decides. Same family as
the custom-radius trap in `lib/utils.ts`.

---

## Not verified

**Nothing here has been seen against a live RM520N-GL.** The pass was frontend-only and did
not change `about.sh`, but the loaded state was exercised against a stub shaped to the
endpoint's documented contract, served from a gitignored `out/`. The values in it are a real
capture from the device, including the two empty IPv6 fields that exercise the em-dash path.

`bun run lint` exits 1 on **34 pre-existing errors across 17 unrelated files**. That red
predates this pass — confirmed by running the same gate on `development` — and scoping eslint
to these families is clean.
