#!/bin/bash
# fetch.sh <work> <previous>: downloads each region's Geofabrik extract and keeps only its mobile masts. A region whose
# extract date is already published is skipped. One extract on disk at a time.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=${1:?}; prev=${2:?}
mkdir -p "$work"
for name in $(jq -r 'keys_unsorted[]' "$here/regions.json"); do
    path=$(jq -r --arg n "$name" '.[$n].extract' "$here/regions.json")
    url="https://download.geofabrik.de/$path-latest.osm.pbf"
    pbf="$work/$name.osm.pbf"
    # "-latest" can redirect to a file with its date in the name.
    file=$(curl -fsSIL --retry 3 -o /dev/null -w '%{url_effective}' "$url"); file=${file##*/}
    if [[ $file =~ -([0-9]{2})([0-9]{2})([0-9]{2})\.osm\.pbf$ ]]; then
        date="20${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]}"
    else
        modified=$(curl -fsSIL --retry 3 "$url" | tr -d '\r' | awk -F': ' 'tolower($1) == "last-modified" { d = $2 } END { print d }')
        date=$(date -u -d "$modified" +%F)
    fi
    if [ -s "$prev/catalog.json" ] && jq -e --arg n "$name" --arg d "$date" 'any(.regions[]; .source == $n and .date == $d)' "$prev/catalog.json" >/dev/null; then
        echo "$name: $date is already published"; continue
    fi
    curl -fsSL --retry 3 --max-time 1800 -o "$pbf" "$url"
    sum=$(curl -fsSL --retry 3 "$url.md5" | cut -d' ' -f1)
    [ "$(md5sum "$pbf" | cut -d' ' -f1)" = "$sum" ] || { echo "$name: the download is damaged" >&2; exit 1; }
    osmium tags-filter --no-progress -O -o "$work/$name.f.pbf" "$pbf" \
        nwr/communication:mobile_phone nwr/communication:gsm nwr/communication:umts nwr/communication:lte nwr/communication:nr \
        nwr/communication:2G nwr/communication:3G nwr/communication:4G nwr/communication:5G nwr/communication:4g nwr/communication:5g \
        nwr/tower:type=communication
    osmium export --no-progress -O -f geojsonseq --add-unique-id=type_id -o "$work/$name.geojsonseq" "$work/$name.f.pbf"
    printf '%s\n' "$date" > "$work/$name.date"
    rm -f "${work:?}/${name:?}.osm.pbf" "${work:?}/${name:?}.f.pbf"
done
