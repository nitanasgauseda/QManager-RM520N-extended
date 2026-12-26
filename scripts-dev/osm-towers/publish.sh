#!/bin/bash
# publish.sh <out> <previous>: puts the packages on the "tower-data" branch, which keeps a single commit.
# One push swaps files and catalog together; the files of the catalog before stay for modems that still hold it.
set -euo pipefail
out=$(cd "${1:?}" && pwd); prev=$(cd "${2:?}" && pwd)
[ -s "$out/catalog.json" ] || { echo "nothing to publish" >&2; exit 1; }
cmp -s "$out/catalog.json" "$prev/catalog.json" && { echo "no change"; exit 0; }
origin=$(git remote get-url origin); auth=$(git config --get http.https://github.com/.extraheader || true)
new=$(mktemp -d)
if [ -s "$prev/catalog.json" ]; then
    jq -r '.regions[].file' "$prev/catalog.json" | while read -r f; do cp "$prev/$f" "$new/"; done
fi
cp "$out"/*.json.gz "$out/catalog.json" "$new/"
cat > "$new/README.md" <<'T'
# Mobile masts for QManager's Tower Map

Made weekly from [OpenStreetMap](https://www.openstreetmap.org/copyright) extracts of [Geofabrik](https://download.geofabrik.de/): only objects tagged as mobile phone sites, with their position, operator and stated eNB numbers.

© OpenStreetMap contributors. This database is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
T
cd "$new"
git init -q -b tower-data
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
[ -z "$auth" ] || git config http.https://github.com/.extraheader "$auth"
git add -A
git commit -q -m "Mast data $(date -u +%F)"
git push -q --force "$origin" tower-data
