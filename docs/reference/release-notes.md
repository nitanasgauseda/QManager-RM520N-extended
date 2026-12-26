# Release Notes

> **Applies to:** `docs/releases/<version>.md` and `CHANGELOG-EU.md` of this edition

How a user-visible change is announced.

- **`docs/releases/<version>.md`** is the text of the GitHub release; `release.yml` publishes it when `package.json` changes version. One file per version, never edited into another.
- **`CHANGELOG-EU.md`** lists what this edition adds to the original, grouped as New Features, Improvements and Fixes. Correct an older line in place when a later change makes it wrong.
- **`README.md`** names the main functions only. Add a line when a new page or a whole function appears.
- `RELEASE_NOTES.md` only points to these files.

## Tone

Each bullet: bold plain-English lead, then one short sentence of user-visible behaviour with its place in the UI, then an optional technical note in parentheses. One or two sentences, three only for a migration note. No post-mortems: those belong in `docs/`.

A release note starts with the extended edition and its version, names the original it is based on once, and ends with `Update from **System Settings → Software Update**.`
