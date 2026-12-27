#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# tower_osm.sh — masts from OpenStreetMap for Tower Map: small packages per region, made by the project's weekly workflow.
#   GET                      installed packages, each with the time of its last check
#   GET ?region=<code>       one installed package
#   POST catalog {mcc}       read the catalog, answer the packages of that country
#   POST update {region}     install or refresh one package named in the catalog
# The request to the server carries a file name only: no SIM, cell or position. See docs/reference/tower-osm.md.

qlog_init "cgi_tower_osm"
cgi_headers
cgi_handle_options

# Where the packages are published. Empty: nowhere yet, so the page shows nothing of masts and nothing is requested.
BASE="${QM_TOWER_OSM_BASE:-}"
DIR="${QM_TOWER_OSM_DIR:-/etc/qmanager/masts}"
CATALOG="${QM_TOWER_OSM_CATALOG:-/tmp/qmanager_masts_catalog.json}"
PROTO="${QM_TOWER_OSM_PROTO:-=https}"
MAX_GZ=262144
MAX_RAW=2097152
KEEP=4

valid_region() { case "$1" in ''|-*|*[!a-z0-9-]*) return 1 ;; esac; [ ${#1} -le 40 ]; }
is_num() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; [ ${#1} -le 9 ]; }
bytes() { wc -c < "$1" 2>/dev/null | tr -d ' '; }

# fetch <file name> <out> <max bytes> <seconds> — bounded download over HTTPS only.
fetch() {
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --proto "$PROTO" --max-redirs 3 --max-time "$4" --max-filesize "$3" -o "$2" "$BASE/$1" 2>/dev/null
    elif command -v wget >/dev/null 2>&1; then
        # wget has no size limit: stop reading one byte past it.
        wget -q -T "$4" -O - "$BASE/$1" 2>/dev/null | head -c $(($3 + 1)) > "$2"
    else
        return 1
    fi && [ -s "$2" ] && [ "$(bytes "$2")" -le "$3" ]
}

# The catalog lives in /tmp; it is read again after an hour.
get_catalog() {
    if [ -s "$CATALOG" ] && [ -z "$(find "$CATALOG" -mmin +60 2>/dev/null)" ]; then return 0; fi
    fetch catalog.json "$work/catalog" 262144 30 || return 1
    jq -e '.schema == 1 and (.regions | type) == "array"' "$work/catalog" >/dev/null 2>&1 || return 1
    cp "$work/catalog" "$CATALOG.$$" && mv "$CATALOG.$$" "$CATALOG"
}

installed() { [ -s "$DIR/installed.json" ] && jq -c 'if type == "array" then . else [] end' "$DIR/installed.json" 2>/dev/null || echo '[]'; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    case "&$QUERY_STRING" in
        *"&region="*)
            region="${QUERY_STRING#*region=}"; region="${region%%&*}"
            valid_region "$region" || { cgi_error "invalid_region" "Unknown region"; exit 0; }
            gzip -t "$DIR/$region.json.gz" 2>/dev/null || { cgi_error "no_package" "This package is not installed"; exit 0; }
            gzip -dc "$DIR/$region.json.gz"
            exit 0
            ;;
    esac
    [ -n "$BASE" ] || { echo '{"success":true,"configured":false,"installed":[]}'; exit 0; }
    # An empty file beside each package carries the date.
    seen='{}'
    for f in "$DIR"/*.checked; do
        [ -f "$f" ] || continue
        r=${f##*/}; at=$(date -r "$f" +%s 2>/dev/null)
        case "$at" in ''|*[!0-9]*) continue ;; esac
        seen=$(printf '%s' "$seen" | jq -c --arg r "${r%.checked}" --argjson t "$at" '.[$r] = $t')
    done
    installed | jq -c --argjson c "$seen" '{success: true, configured: true, installed: map(. + {checked: ($c[.region] // 0)})}'
    exit 0
fi
[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }

cgi_read_post
[ -n "$BASE" ] || { cgi_error "not_configured" "No mast data is published"; exit 0; }
p_str() { printf '%s' "$POST_DATA" | jq -r --arg k "$1" '.[$k] // "" | tostring' 2>/dev/null; }
ACTION=$(p_str action)

work=$(mktemp -d /tmp/qmanager_masts.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
trap 'rm -rf "${work:?}"' EXIT

case "$ACTION" in
    catalog)
        mcc=$(p_str mcc)
        case "$mcc" in [2-7][0-9][0-9]) ;; *) cgi_error "invalid_mcc" "mcc must be 3 digits"; exit 0 ;; esac
        get_catalog || { cgi_error "download_failed" "Could not read the list of mast packages"; exit 0; }
        jq -c --arg m "$mcc" '{success: true, regions: [.regions[] | select(.mcc | index($m)) | {region, bbox, date, sites, size, sha256}]}' "$CATALOG" 2>/dev/null
        ;;

    update)
        region=$(p_str region)
        valid_region "$region" || { cgi_error "invalid_region" "Unknown region"; exit 0; }
        get_catalog || { cgi_error "download_failed" "Could not read the list of mast packages"; exit 0; }
        entry=$(jq -c --arg r "$region" 'first(.regions[] | select(.region == $r)) // empty' "$CATALOG" 2>/dev/null)
        [ -n "$entry" ] || { cgi_error "invalid_region" "Unknown region"; exit 0; }
        e() { printf '%s' "$entry" | jq -r ".$1 // empty" 2>/dev/null; }
        sha=$(e sha256); size=$(e size); raw=$(e raw); sites=$(e sites); file=$(e file)
        case "$sha" in *[!0-9a-f]*) sha="" ;; esac
        # The name is rebuilt from checked parts, so the catalog cannot point anywhere else.
        if [ ${#sha} -ne 64 ] || ! is_num "$size" || ! is_num "$raw" || ! is_num "$sites" || [ "$size" -gt "$MAX_GZ" ] || [ "$raw" -gt "$MAX_RAW" ] \
            || [ "$file" != "$region.$(printf '%s' "$sha" | cut -c1-12).json.gz" ]; then
            cgi_error "bad_package" "The package description is not valid"; exit 0
        fi
        mkdir -p "$DIR" 2>/dev/null
        [ -d "$DIR" ] && [ -w "$DIR" ] || { cgi_error "write_failed" "Could not save"; exit 0; }
        exec 9<"$DIR"
        if command -v flock >/dev/null 2>&1; then flock -n 9 || { cgi_error "busy" "Another update is running"; exit 0; }; fi

        have=$(sha256sum "$DIR/$region.json.gz" 2>/dev/null | cut -d' ' -f1)
        if [ "$have" != "$sha" ]; then
            fetch "$file" "$work/p.gz" "$MAX_GZ" 90 || { cgi_error "download_failed" "Could not download the mast package"; exit 0; }
            [ "$(sha256sum "$work/p.gz" | cut -d' ' -f1)" = "$sha" ] || { cgi_error "checksum_mismatch" "The download failed its integrity check"; exit 0; }
            # Streamed, one site per line: size, schema, count and coordinates.
            if ! gzip -t "$work/p.gz" 2>/dev/null || [ "$(gzip -dc "$work/p.gz" 2>/dev/null | head -c $((MAX_RAW + 1)) | wc -c | tr -d ' ')" != "$raw" ] \
                || ! gzip -dc "$work/p.gz" | awk -v want="$sites" -v head="{\"schema\":1,\"region\":\"$region\",\"sites\":[" '
                    function num(k,   i, s) { i = index($0, k); if (!i) return 999; s = substr($0, i + length(k)); sub(/[,}].*/, "", s)
                        return (s ~ /^-?[0-9]+(\.[0-9]+)?$/) ? s + 0 : 999 }
                    NR == 1 { if ($0 != head) bad = 1; next }
                    substr($0, 1, 8) == "{\"osm\":\"" { n++; a = num("\"lat\":"); o = num("\"lon\":"); if (a < -90 || a > 90 || o < -180 || o > 180) bad = 1; next }
                    $0 != "]}" { bad = 1 }
                    END { exit (bad || n != want + 0) }'; then
                cgi_error "bad_package" "The mast package could not be read"; exit 0
            fi
            free=$(df -k "$DIR" 2>/dev/null | awk 'NR > 1 && NF >= 5 { v = $(NF - 2) } END { print v }')
            if is_num "$free" && [ "$free" -lt $((size / 1024 + 1024)) ]; then cgi_error "no_space" "Not enough free space"; exit 0; fi
            { cp "$work/p.gz" "$DIR/.new" && mv "$DIR/.new" "$DIR/$region.json.gz"; } 2>/dev/null \
                || { rm -f "$DIR/.new"; cgi_error "write_failed" "Could not save"; exit 0; }
        fi
        # Newest first; past the limit the oldest package goes.
        now=$(installed)
        new=$(printf '%s' "$now" | jq -c --argjson e "$entry" --argjson keep "$KEEP" '($e | {region, mcc, bbox, date, sites, sha256}) as $n
            | if any(.[]; . == $n) then . else ([$n] + [.[] | select(.region != $n.region)])[0:$keep] end' 2>/dev/null)
        [ -n "$new" ] || { cgi_error "write_failed" "Could not save"; exit 0; }
        if [ "$new" != "$now" ]; then
            { printf '%s\n' "$new" > "$DIR/.list" && mv "$DIR/.list" "$DIR/installed.json"; } 2>/dev/null \
                || { rm -f "$DIR/.list"; cgi_error "write_failed" "Could not save"; exit 0; }
            for f in "$DIR"/*.json.gz; do
                f=${f##*/}; f=${f%.json.gz}
                printf '%s' "$new" | jq -e --arg r "$f" 'any(.[]; .region == $r)' >/dev/null 2>&1 || rm -f "${DIR:?}/${f:?}.json.gz" "${DIR:?}/${f:?}.checked"
            done
            qlog_info "mast package $region installed: $sites masts"
        fi
        : > "$DIR/$region.checked"
        cgi_success
        ;;

    *)
        cgi_error "unknown_action" "Unknown action"
        ;;
esac
exit 0
