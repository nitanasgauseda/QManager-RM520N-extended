#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# tower_map.sh — Tower Map: local OpenCelliD tower index, home position, user tower corrections.
#   GET                      state (home, corrections, index summary)
#   GET ?towers=<mcc>        the eNB index for one MCC (built by update_db)
#   POST update_db {mcc}     download the MCC file (OpenCelliD with the user's key, else the mirror), build the index
#   POST save_token {token} | clear_token   the user's OpenCelliD key; GET only reports whether one is set
#   POST save_unwired {token} | clear_unwired   the user's Unwired Labs key (else the OpenCelliD key is tried)
#   POST lookup_tower {radio,mcc,mnc,tac,cell,pci}   ask Unwired Labs where one cell is; stores nothing
#   POST save_home {lat,lon} | clear_home
#   POST set_override {key,lat,lon[,src]} | clear_override {key}   key = <mcc>-<mnc>-<L|N>-<enb or gnb>
#   POST set_masts {enabled}   show the OpenStreetMap masts (tower_osm.sh)
#   POST import_overrides {towers:{key:{lat,lon}}} | clear_import   the user's own list, parsed in the browser
# See docs/reference/tower-map.md.

qlog_init "cgi_tower_map"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/downloader.sh

CONF="${QM_TOWER_CONF:-/etc/qmanager/tower_map.json}"
DB_DIR="${QM_TOWER_DB_DIR:-/etc/qmanager/towers}"
MIRROR="${QM_TOWER_MIRROR:-https://github.com/NorthveilSystems/treadstone-celldata/releases/latest/download}"
SCAN_TMP="${QM_TOWER_SCAN_TMP:-/tmp/qmanager_cell_scan_result.json}"
SCAN_SAVED="${QM_TOWER_DB_DIR:-/etc/qmanager/towers}/last_scan.json"
# Both hosts serve the same exports; the second is where opencellid.org's own links have pointed.
OCID_URLS="${QM_OCID_URL:-https://opencellid.org/ocid/downloads https://download.unwiredlabs.com/ocid/downloads}"
TOKEN_FILE="${QM_OCID_TOKEN_FILE:-/etc/qmanager/opencellid_token}"
UNWIRED_FILE="${QM_UNWIRED_FILE:-/etc/qmanager/unwired_token}"
UNWIRED_URL="${QM_UNWIRED_URL:-https://eu1.unwiredlabs.com/v2/process}"
ATTRIBUTION="Cell tower data from OpenCelliD (https://opencellid.org), CC BY-SA 4.0"

ocid_token() { [ -s "$TOKEN_FILE" ] && head -n1 "$TOKEN_FILE" 2>/dev/null | tr -cd 'A-Za-z0-9._-'; }

unwired_token() {
    if [ -s "$UNWIRED_FILE" ]; then head -n1 "$UNWIRED_FILE" 2>/dev/null | tr -cd 'A-Za-z0-9._-'; else ocid_token; fi
}

# save_key <file> <key> — answers the request itself.
save_key() {
    case "$2" in ''|*[!A-Za-z0-9._-]*) cgi_error "invalid_token_format" "Paste the key exactly as the site shows it"; return ;; esac
    [ ${#2} -ge 8 ] && [ ${#2} -le 64 ] || { cgi_error "invalid_token_format" "Paste the key exactly as the site shows it"; return; }
    mkdir -p "$(dirname "$1")" 2>/dev/null
    ( umask 077; printf '%s\n' "$2" > "$1.tmp" ) && mv "$1.tmp" "$1" \
        || { rm -f "$1.tmp"; cgi_error "write_failed" "Could not save"; return; }
    cgi_success
}

# is_uint <value> <max>
is_uint() {
    case "$1" in ''|*[!0-9]*|????????????*) return 1 ;; esac
    [ "$1" -le "$2" ] 2>/dev/null
}

# ocid_fetch <mcc> <out> — today's export from OpenCelliD; on failure prints an error slug.
# The key goes to curl on stdin, never on its command line.
ocid_fetch() {
    _err=download_failed
    for _base in $OCID_URLS; do
        _err=$(ocid_fetch_one "$_base" "$1" "$2") && return 0
        [ "$_err" = download_failed ] || break
    done
    printf '%s' "$_err"
    return 1
}

ocid_fetch_one() {
    rm -f "$3"
    _url="$1?token=$(ocid_token)&type=mcc&file=$2.csv.gz"
    # curl only: wget would need the key on its command line, which /proc/<pid>/cmdline shows to everyone.
    command -v curl >/dev/null 2>&1 || { printf 'no_curl'; return 1; }
    printf 'url = "%s"\n' "$_url" | curl -sSL --max-time 180 --max-filesize 52428800 -K - -o "$3" 2>/dev/null
    if [ "$(head -c 2 "$3" 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "1f8b" ] && gzip -t "$3" 2>/dev/null; then
        return 0
    fi
    # Errors come back as a short text body.
    _body=$(head -c 300 "$3" 2>/dev/null | tr 'A-Z' 'a-z')
    case "$_body" in
        *rate*|*limit*) printf 'rate_limited' ;;
        *token*|*key*|*unauthori*|*invalid*) printf 'invalid_token' ;;
        *) printf 'download_failed' ;;
    esac
    return 1
}

conf_json() {
    _c=""
    [ -f "$CONF" ] && _c=$(jq -c '.' "$CONF" 2>/dev/null)
    [ -n "$_c" ] || _c='{}'
    printf '%s' "$_c"
}

# conf_write <jq filter> [jq args...] — atomic merge-write of the config; no change, no write. gnss.sh writes the home
# position into the same file: both hold a lock on its directory while they read and replace it.
conf_write() (
    _filter="$1"; shift
    mkdir -p "$(dirname "$CONF")" 2>/dev/null
    if exec 8<"$(dirname "$CONF")" && command -v flock >/dev/null 2>&1; then flock 8; fi
    _cur=$(conf_json)
    _new=$(printf '%s' "$_cur" | jq -c "$@" "$_filter" 2>/dev/null) && [ -n "$_new" ] || return 1
    [ "$_new" = "$_cur" ] && [ -f "$CONF" ] && return 0
    printf '%s\n' "$_new" > "${CONF}.tmp" 2>/dev/null || { rm -f "${CONF}.tmp"; return 1; }
    mv "${CONF}.tmp" "$CONF"
)

# Saved positions in all, by hand and imported.
MAX_OVERRIDES=500
# A key without its radio, as versions before v0.1.20-eu.16 wrote it.
old_key() { printf '%s' "$1" | sed 's/-[LN]-/-/'; }
# Such an entry served both radios. The first save or reset of the 4G tower takes it over; when the 5G tower of the same
# number is touched first, it stays on as the 4G one, so no position is lost.
SETTLE='def settle($k; $old): if $k == $old or .[$old] == null then .
    elif ($k | split("-")[2]) == "N" then ($old | split("-") | "\(.[0])-\(.[1])-L-\(.[2])") as $l | (if .[$l] == null then .[$l] = .[$old] else . end) | del(.[$old])
    else del(.[$old]) end;'

# valid_coord <lat> <lon> — finite decimal degrees in range.
valid_coord() {
    case "$1$2" in ''|*[!0-9.-]*) return 1 ;; esac
    awk -v a="$1" -v o="$2" 'BEGIN {
        if (a !~ /^-?[0-9]+(\.[0-9]+)?$/ || o !~ /^-?[0-9]+(\.[0-9]+)?$/) exit 1
        if (a+0 < -90 || a+0 > 90 || o+0 < -180 || o+0 > 180) exit 1
        exit 0 }'
}

valid_mcc() { case "$1" in [2-7][0-9][0-9]) return 0 ;; esac; return 1; }

# <mcc>-<mnc>-<L|N>-<id>, or without the radio from a page that was open during the update. Numbers without leading zeros.
valid_key() {
    case "$1" in *[!0-9LN-]*) return 1 ;; esac
    printf '%s\n' "$1" | awk -F- '
        function num(v, n) { return v ~ /^[0-9]+$/ && length(v) <= n && (v == "0" || substr(v, 1, 1) != "0") }
        { id = $NF; exit !((NF == 3 || (NF == 4 && ($3 == "L" || $3 == "N"))) && $1 ~ /^[2-7][0-9][0-9]$/ && num($2, 3) && num(id, (NF == 4 && $3 == "N") ? 11 : 10) && id != "0") }'
}

# build_index <mcc> <csv.gz> <out.json> <generated> <source> — one row per (mnc, eNB/gNB):
# the samples-weighted centroid of its sectors, which sits nearer the mast than any one sector.
build_index() {
    gzip -dc "$2" 2>/dev/null | awk -F, -v mcc="$1" -v gen="$4" -v src="${5:-mirror}" -v built="$(date +%s)" '
        $2 != mcc { next }
        $1 == "LTE" { r = "L"; id = int($5 / 256) }
        # A 5G row is one cell: how many of its 36 bits name the station (22 to 32) differs between networks, and the
        # average of a wrong group is a place where nothing stands. BusyBox prints %d as 32 bits, hence %.0f below.
        $1 == "NR"  { r = "N"; id = sprintf("%.0f", $5) }
        $1 != "LTE" && $1 != "NR" { next }
        {
            # BusyBox 1.31 awk reads "NAME (" as a function call, so no variable is followed by "(".
            mnc = $3 + 0
            k = r SUBSEP mnc SUBSEP id
            w = $10 + 0
            if (w <= 0) w = 1
            sw[k] += w; sla[k] += $8 * w; slo[k] += $7 * w
            n[k]++; s[k] += $10; if ($13 + 0 > u[k]) u[k] = $13 + 0
            if ($9 + 0 > rg[k]) rg[k] = $9 + 0
        }
        END {
            printf "{\"v\":2,\"mcc\":%d,\"generated\":\"%s\",\"source\":\"%s\",\"built\":%d,\"towers\":[", mcc, gen, src, built
            first = 1
            for (k in n) {
                split(k, p, SUBSEP)
                sep = ","
                if (first) sep = ""
                la = sla[k] / sw[k]
                lo = slo[k] / sw[k]
                printf "%s{\"r\":\"%s\",\"m\":%d,\"e\":%.0f,\"la\":%.5f,\"lo\":%.5f,\"c\":%d,\"s\":%d,\"u\":%d,\"g\":%d}", sep, p[1], p[2], p[3], la, lo, n[k], s[k], u[k], rg[k]
                first = 0
            }
            printf "]}\n"
        }' > "$3"
}

# =============================================================================
if [ "$REQUEST_METHOD" = "GET" ]; then
    mcc_q=""
    case "&$QUERY_STRING" in
        *"&towers="*) mcc_q="${QUERY_STRING#*towers=}"; mcc_q="${mcc_q%%&*}" ;;
    esac
    if [ -n "$mcc_q" ]; then
        valid_mcc "$mcc_q" || { cgi_error "invalid_mcc" "mcc must be 3 digits"; exit 0; }
        if [ -s "$DB_DIR/$mcc_q.json" ]; then
            cat "$DB_DIR/$mcc_q.json"
        else
            cgi_error "no_database" "No tower database for this MCC yet"
        fi
        exit 0
    fi

    dbs="[]"
    for f in "$DB_DIR"/[0-9][0-9][0-9].json; do
        [ -s "$f" ] || continue
        _row=$(jq -c '{v: (.v // 1), mcc, generated, source: (.source // "mirror"), built, towers: (.towers | length)}' "$f" 2>/dev/null) || continue
        dbs=$(printf '%s' "$dbs" | jq -c --argjson r "$_row" '. + [$r]')
    done
    # The last Cell Scanner sweep lives in /tmp; keep a copy so the map still shows it after a reboot.
    scan='null'
    if [ -s "$SCAN_TMP" ] && { [ ! -f "$SCAN_SAVED" ] || [ "$SCAN_TMP" -nt "$SCAN_SAVED" ]; }; then
        if jq -e 'type == "array"' "$SCAN_TMP" >/dev/null 2>&1; then
            mkdir -p "$DB_DIR" 2>/dev/null
            jq -c --argjson t "$(date +%s)" '{at: $t, cells: .}' "$SCAN_TMP" > "$SCAN_SAVED.tmp" 2>/dev/null \
                && mv "$SCAN_SAVED.tmp" "$SCAN_SAVED" 2>/dev/null
        fi
    fi
    [ -s "$SCAN_SAVED" ] && scan=$(jq -c '{at, cells: [.cells[] | {type: .networkType, mcc, mnc, cell: .cellID,
        pci, band, rsrp: .signalStrength, provider}]}' "$SCAN_SAVED" 2>/dev/null)
    [ -n "$scan" ] || scan='null'

    has_token=false; [ -n "$(ocid_token)" ] && has_token=true
    can_lookup=false; [ -n "$(unwired_token)" ] && can_lookup=true
    has_unwired=false; [ -s "$UNWIRED_FILE" ] && has_unwired=true
    jq -n --argjson c "$(conf_json)" --argjson dbs "$dbs" --arg attr "$ATTRIBUTION" --argjson scan "$scan" \
        --argjson tok "$has_token" --argjson uw "$has_unwired" --argjson cl "$can_lookup" '{
        success: true,
        has_token: $tok,
        has_unwired: $uw,
        can_lookup: $cl,
        masts: ($c.masts != false),
        home: ($c.home // null),
        overrides: ($c.overrides // {}),
        databases: $dbs,
        scan: $scan,
        attribution: $attr
    }'
    exit 0
fi

if [ "$REQUEST_METHOD" != "POST" ]; then
    cgi_method_not_allowed
    exit 0
fi

cgi_read_post
ACTION=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
p_str() { printf '%s' "$POST_DATA" | jq -r --arg k "$1" '.[$k] // "" | tostring' 2>/dev/null; }

case "$ACTION" in
    update_db)
        mcc=$(p_str mcc)
        valid_mcc "$mcc" || { cgi_error "invalid_mcc" "mcc must be 3 digits"; exit 0; }
        qm_downloader >/dev/null || { cgi_error "no_downloader" "Neither curl nor wget is installed"; exit 0; }

        work=$(mktemp -d /tmp/qmanager_towers.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
        trap 'rm -rf "$work"' EXIT
        if [ -n "$(ocid_token)" ]; then
            src=opencellid
            gen=$(date -u +%Y-%m-%dT%H:%M:%SZ)
            if ! err=$(ocid_fetch "$mcc" "$work/cells.csv.gz"); then
                qlog_warn "opencellid download for $mcc failed: $err"
                case "$err" in
                    rate_limited) cgi_error "rate_limited" "OpenCelliD allows two downloads a day; try again tomorrow" ;;
                    invalid_token) cgi_error "invalid_token" "OpenCelliD did not accept the key" ;;
                    no_curl) cgi_error "no_curl" "Downloading with an OpenCelliD key needs curl; remove the key to use the mirror" ;;
                    *) cgi_error "download_failed" "Could not download from OpenCelliD" ;;
                esac
                exit 0
            fi
        else
            src=mirror
            if ! qm_download "$MIRROR/manifest.json" "$work/manifest.json" 30 2>/dev/null; then
                cgi_error "download_failed" "Could not reach the tower database"; exit 0
            fi
            want=$(jq -r --argjson m "$mcc" '.files[] | select(.mcc == $m) | .sha256' "$work/manifest.json" 2>/dev/null)
            gen=$(jq -r '.generatedAt // ""' "$work/manifest.json" 2>/dev/null)
            [ -n "$want" ] || { cgi_error "mcc_not_found" "The tower database has no data for this country"; exit 0; }

            if ! qm_download "$MIRROR/$mcc.csv.gz" "$work/cells.csv.gz" 90 2>/dev/null; then
                cgi_error "download_failed" "Could not download the tower database"; exit 0
            fi
            got=$(sha256sum "$work/cells.csv.gz" 2>/dev/null | awk '{print $1}')
            if [ "$got" != "$want" ]; then
                qlog_error "tower db sha256 mismatch for $mcc"
                cgi_error "checksum_mismatch" "The downloaded file failed its integrity check"; exit 0
            fi
        fi

        build_index "$mcc" "$work/cells.csv.gz" "$work/index.json" "$gen" "$src"
        count=$(jq -r '.towers | length' "$work/index.json" 2>/dev/null)
        case "$count" in ''|*[!0-9]*|0) cgi_error "build_failed" "The tower database could not be read"; exit 0 ;; esac
        # OpenCelliD's export holds only cells seen in the last 18 months: keep older towers from the previous index.
        if [ "$src" = opencellid ] && [ -s "$DB_DIR/$mcc.json" ]; then
            if jq -c --slurpfile o "$DB_DIR/$mcc.json" '
                (reduce .towers[] as $t ({}; .["\($t.r)|\($t.m)|\($t.e)"] = 1)) as $have
                # 5G rows of the first index version are not single cells: they cannot be split again, so they go.
                | .towers += [$o[0].towers[] | select((.r == "L" or ($o[0].v // 1) >= 2) and $have["\(.r)|\(.m)|\(.e)"] == null)]' \
                "$work/index.json" > "$work/merged.json" 2>/dev/null && [ -s "$work/merged.json" ]; then
                mv "$work/merged.json" "$work/index.json"
                count=$(jq -r '.towers | length' "$work/index.json" 2>/dev/null)
            fi
        fi

        mkdir -p "$DB_DIR" 2>/dev/null
        cp "$work/index.json" "$DB_DIR/.$mcc.json.tmp" && mv "$DB_DIR/.$mcc.json.tmp" "$DB_DIR/$mcc.json" \
            || { cgi_error "write_failed" "Could not save the tower database"; exit 0; }
        qlog_info "tower db $mcc built from $src: $count towers"
        jq -n --argjson n "$count" --arg g "$gen" --arg s "$src" '{success:true, towers:$n, generated:$g, source:$s}'
        ;;

    save_token)
        save_key "$TOKEN_FILE" "$(p_str token)"
        ;;

    clear_token)
        rm -f "$TOKEN_FILE" || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    save_unwired)
        save_key "$UNWIRED_FILE" "$(p_str token)"
        ;;

    clear_unwired)
        rm -f "$UNWIRED_FILE" || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    lookup_tower)
        radio=$(p_str radio); mcc=$(p_str mcc); mnc=$(p_str mnc); tac=$(p_str tac); cell=$(p_str cell); pci=$(p_str pci)
        case "$radio" in lte) max=268435455 ;; nr) max=68719476735 ;; *) cgi_error "invalid_cell" "radio must be lte or nr"; exit 0 ;; esac
        { valid_mcc "$mcc" && is_uint "$mnc" 999 && is_uint "$cell" "$max" && [ "$cell" -gt 0 ]; } \
            || { cgi_error "invalid_cell" "The cell identity is incomplete"; exit 0; }
        mnc=$(printf '%s' "$mnc" | sed 's/^0*\(.\)/\1/')
        is_uint "$tac" 16777215 || tac=null
        is_uint "$pci" 1007 || pci=null
        [ -n "$(unwired_token)" ] || { cgi_error "lookup_no_key" "Save an Unwired Labs key first"; exit 0; }
        command -v curl >/dev/null 2>&1 || { cgi_error "no_curl" "The lookup needs curl"; exit 0; }
        body=$(umask 077; mktemp /tmp/qmanager_lookup.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
        trap 'rm -f "$body"' EXIT
        # The key stays out of every command line: a shell builtin writes it, jq reads it on stdin, curl gets a file.
        # Fallbacks off: they answer with the area code's or the IP address's surroundings, which is no tower.
        printf '%s' "$(unwired_token)" | jq -R -s -c --arg r "$radio" --argjson mcc "$((1$mcc - 1000))" --argjson mnc "$mnc" \
            --argjson tac "$tac" --argjson cid "$cell" --argjson pci "$pci" '{token: ., radio: $r, mcc: $mcc, mnc: $mnc,
            cells: [({lac: $tac, cid: $cid, psc: $pci, radio: $r, mcc: $mcc, mnc: $mnc} | with_entries(select(.value != null)))],
            lacf: 0, scf: 0, ipf: 0, address: 0}' > "$body" 2>/dev/null
        ans=$(curl -sS --max-time 25 --max-filesize 65536 -H 'Content-Type: application/json' --data-binary "@$body" "$UNWIRED_URL" 2>/dev/null)
        if [ "$(printf '%s' "$ans" | jq -r '.status // empty' 2>/dev/null)" = ok ]; then
            lat=$(printf '%s' "$ans" | jq -r '.lat // empty' 2>/dev/null); lon=$(printf '%s' "$ans" | jq -r '.lon // empty' 2>/dev/null)
            if valid_coord "$lat" "$lon" && [ "$(printf '%s' "$ans" | jq -r '.fallback // empty' 2>/dev/null)" = "" ]; then
                printf '%s' "$ans" | jq -c '{success: true, lat: (.lat | tonumber), lon: (.lon | tonumber), accuracy: ((.accuracy | tonumber?) // null)}'
                exit 0
            fi
            cgi_error "lookup_not_found" "Unwired Labs does not know this cell"; exit 0
        fi
        msg=$(printf '%s' "$ans" | jq -r '.message // empty' 2>/dev/null | tr 'A-Z' 'a-z')
        qlog_warn "unwired lookup failed: ${msg:-no answer}"
        case "$msg" in
            *"no matches"*) cgi_error "lookup_not_found" "Unwired Labs does not know this cell" ;;
            *balance*|*"rate limited"*) cgi_error "lookup_limit" "No lookups left for today" ;;
            *token*|*"access restricted"*) cgi_error "lookup_bad_key" "Unwired Labs did not accept the key" ;;
            *) cgi_error "lookup_failed" "Unwired Labs did not answer" ;;
        esac
        ;;

    save_home)
        lat=$(p_str lat); lon=$(p_str lon)
        valid_coord "$lat" "$lon" || { cgi_error "invalid_coord" "lat/lon out of range"; exit 0; }
        conf_write '.home = {lat: ($a|tonumber), lon: ($o|tonumber)}' --arg a "$lat" --arg o "$lon" \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    clear_home)
        conf_write 'del(.home)' || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    set_override)
        key=$(p_str key); lat=$(p_str lat); lon=$(p_str lon); src=$(p_str src)
        valid_key "$key" || { cgi_error "invalid_key" "key must be <mcc>-<mnc>-<L|N>-<id>"; exit 0; }
        case "$src" in ''|unwired|osm) ;; *) cgi_error "invalid_source" "Unknown source"; exit 0 ;; esac
        old=$(old_key "$key")
        valid_coord "$lat" "$lon" || { cgi_error "invalid_coord" "lat/lon out of range"; exit 0; }
        n=$(conf_json | jq -r --arg k "$key" --arg old "$old" "$SETTLE"'(.overrides // {}) | settle($k; $old) | del(.[$k]) | length')
        if [ "${n:-0}" -ge "$MAX_OVERRIDES" ]; then
            cgi_error "too_many" "At most $MAX_OVERRIDES tower positions can be saved"; exit 0
        fi
        conf_write "$SETTLE"'.overrides = ((.overrides // {}) | settle($k; $old)
            + {($k): ({lat: ($a|tonumber), lon: ($o|tonumber)} + if $s == "" then {} else {src: $s} end)})' \
            --arg k "$key" --arg old "$old" --arg a "$lat" --arg o "$lon" --arg s "$src" || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    clear_override)
        key=$(p_str key)
        valid_key "$key" || { cgi_error "invalid_key" "key must be <mcc>-<mnc>-<L|N>-<id>"; exit 0; }
        conf_write "$SETTLE"'.overrides = ((.overrides // {}) | settle($k; $old) | del(.[$k]))' --arg k "$key" --arg old "$(old_key "$key")" \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    import_overrides)
        list=$(mktemp /tmp/qmanager_towers.XXXXXX 2>/dev/null) || { cgi_error "write_failed" "No temp space"; exit 0; }
        trap 'rm -f "$list"' EXIT
        # Every entry must be sound; the page has already left out the rows it could not read.
        # No jq regex functions (test, sub, ...): the modem's jq is built without them.
        printf '%s' "$POST_DATA" | jq -c '
            def num($n): length > 0 and length <= $n and (explode | all(. >= 48 and . <= 57)) and (. == "0" or .[0:1] != "0");
            def key_ok: split("-") | length == 4 and (.[0] | num(3) and . >= "200" and . < "800") and (.[1] | num(3))
                and (.[2] == "L" or .[2] == "N") and ((if .[2] == "N" then 11 else 10 end) as $w | .[3] | num($w) and . != "0");
            .towers | if type == "object" and length > 0 and all(to_entries[];
                (.key | key_ok)
                and (.value | type == "object" and (.lat | type) == "number" and (.lon | type) == "number"
                    and .lat >= -90 and .lat <= 90 and .lon >= -180 and .lon <= 180))
            then map_values({lat, lon, src: "import"}) else error("bad") end' > "$list" 2>/dev/null \
            || { cgi_error "invalid_import" "The list of towers could not be read"; exit 0; }
        # A tower the user placed stays; an earlier import of the same tower is replaced.
        # A 5G cell may also stand under the station number versions before v0.1.20-eu.19 guessed.
        fresh='def fresh($old): with_entries(select((.key | split("-")) as $p | "\($p[0])-\($p[1])-" as $n
            | (if $p[2] == "N" and ($p[3] | tonumber) > 4194303 then ($p[3] | tonumber / 16384 | floor) else null end) as $g
            | $old["\($n)\($p[3])"] == null and (($old[.key] // {src: "import"}).src == "import")
            and ($g == null or ($old["\($n)\($g)"] == null and (($old["\($n)N-\($g)"] // {src: "import"}).src == "import")))));'
        res=$(conf_json | jq -c --slurpfile l "$list" "$fresh"' (.overrides // {}) as $old | ($l[0] | fresh($old)) as $f
            | {success: true, added: ($f | length), kept: (($l[0] | length) - ($f | length)), total: ($old + $f | length)}' 2>/dev/null)
        [ -n "$res" ] || { cgi_error "write_failed" "Could not save"; exit 0; }
        if [ "$(printf '%s' "$res" | jq -r '.total')" -gt "$MAX_OVERRIDES" ]; then
            cgi_error "too_many" "At most $MAX_OVERRIDES tower positions can be saved"; exit 0
        fi
        conf_write "$fresh"' (.overrides // {}) as $old | .overrides = $old + ($l[0] | fresh($old))' --slurpfile l "$list" \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        printf '%s\n' "$res"
        ;;

    set_masts)
        case "$(p_str enabled)" in true) on=true ;; *) on=false ;; esac
        conf_write '.masts = $v' --argjson v "$on" || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    clear_import)
        conf_write '.overrides = ((.overrides // {}) | with_entries(select(.value.src != "import")))' \
            || { cgi_error "write_failed" "Could not save"; exit 0; }
        cgi_success
        ;;

    *)
        cgi_error "unknown_action" "Unknown action"
        ;;
esac
exit 0
