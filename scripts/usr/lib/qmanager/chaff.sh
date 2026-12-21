#!/bin/sh
# chaff.sh — decoy traffic (chaff_tick, called by the poller each cycle): random HTTPS fetches of public
# pages at random gaps, inside a monthly byte budget. See docs/reference/chaff.md.

[ -n "${_CHAFF_LOADED:-}" ] && return 0
_CHAFF_LOADED=1

: "${CH_CONFIG:=/etc/qmanager/chaff.json}"
: "${CH_DIR:=/usrdata/qmanager}"
: "${CH_USAGE:=$CH_DIR/chaff_usage.json}"
: "${CH_LAST:=/tmp/qmanager_chaff_last.json}"
: "${CH_LOCK:=/tmp/qmanager_chaff.lock}"
: "${CH_UPTIME:=/proc/uptime}"
: "${CH_PIDS:=/tmp/qmanager_band_finder.pid /tmp/qmanager_tower_finder.pid /tmp/qmanager_ip_rotate.pid /tmp/qmanager_speedtest.pid}"
CH_SANE_EPOCH=1700000000
CH_MAX_TIME=20
CH_MAX_SIZE=5M

# No glob characters in these lists: they are split by the shell.
CH_URLS='https://www.bbc.com/news
https://www.theguardian.com/international
https://www.npr.org/
https://apnews.com/
https://www.aljazeera.com/
https://www.dw.com/en/top-stories/s-9097
https://www.france24.com/en/
https://www.euronews.com/
https://lite.cnn.com/
https://text.npr.org/
https://news.ycombinator.com/
https://www.lemonde.fr/
https://elpais.com/
https://www.repubblica.it/
https://www.spiegel.de/
https://en.wikipedia.org/wiki/Main_Page
https://de.wikipedia.org/wiki/Wikipedia:Hauptseite
https://fr.wikipedia.org/wiki/Wikip%C3%A9dia:Accueil_principal
https://it.wikipedia.org/wiki/Pagina_principale
https://es.wikipedia.org/wiki/Wikipedia:Portada
https://commons.wikimedia.org/wiki/Main_Page
https://www.wikipedia.org/
https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg
https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg
https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg
https://www.gstatic.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png
https://upload.wikimedia.org/wikipedia/en/thumb/8/80/Wikipedia-logo-v2.svg/200px-Wikipedia-logo-v2.svg.png
https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/280px-PNG_transparency_demonstration_1.png
https://www.google.com/
https://www.bing.com/
https://duckduckgo.com/
https://www.ecosia.org/
https://search.brave.com/
https://www.qwant.com/
https://www.startpage.com/
https://www.nasa.gov/
https://www.python.org/
https://www.mozilla.org/en-US/
https://europa.eu/
https://www.gov.uk/'

CH_UAS='Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1
Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1
Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.111 Mobile/15E148 Safari/604.1
Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36
Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36
Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36
Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0
Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0.0.0 Mobile Safari/537.36'

_ch_clock_good=0
_ch_cfg_next=0; _ch_en=0; _ch_mb=2000; _ch_int=low; _ch_hours=all; _ch_due=0
_ch_r=0; _ch_v=""; _ch_ctr=0

_ch_clock_ok() {
    [ "$_ch_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$CH_SANE_EPOCH" ] || return 1
    _ch_clock_good=1
}

_ch_num() { local v="${1#0}"; [ -n "$v" ] || v=0; printf '%s' "$v"; }

# _ch_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_ch_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# _ch_rand <n> — sets _ch_r to 0..n-1 (awk seeded from uptime centiseconds, pid and a counter; no $RANDOM,
# which a subshell would repeat).
_ch_rand() {
    local u rest
    read -r u rest < "$CH_UPTIME" 2>/dev/null
    _ch_ctr=$((_ch_ctr + 1))
    _ch_r=$(awk -v n="$1" -v s="${u%%.*}${u##*.}$$$_ch_ctr" 'BEGIN { srand(s); rand(); rand(); rand(); print int(rand() * n) }')
    case "$_ch_r" in ''|*[!0-9]*) _ch_r=0 ;; esac
}

# _ch_pick <newline list> — sets _ch_v to one random line.
_ch_pick() {
    local IFS='
'
    set -- $1
    _ch_rand $#
    eval "_ch_v=\${$((_ch_r + 1))}"
}

# Normalised config as one JSON line; a missing or broken file means defaults (off).
chaff_config() {
    local c=""
    [ -f "$CH_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        monthly_mb: (if (.monthly_mb | type) == "number" and .monthly_mb >= 10 and .monthly_mb <= 1000000 then (.monthly_mb | floor) else 2000 end),
        intensity: (if .intensity == "medium" or .intensity == "high" then .intensity else "low" end),
        hours: (if .hours == "night" or .hours == "day" then .hours else "all" end)
    }' "$CH_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"monthly_mb":2000,"intensity":"low","hours":"all"}'
    printf '%s\n' "$c"
}

_ch_load() {
    local v en mb it hr
    v=$(chaff_config | jq -r '[.enabled, .monthly_mb, .intensity, .hours] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $v
    en=0; [ "$1" = "true" ] && en=1
    mb="${2:-2000}"; it="${3:-low}"; hr="${4:-all}"
    # A new setting starts a fresh gap.
    if [ "$en" != "$_ch_en" ] || [ "$it" != "$_ch_int" ]; then _ch_due=0; fi
    _ch_en="$en"; _ch_mb="$mb"; _ch_int="$it"; _ch_hours="$hr"
}

# Exponential quantiles x1000 (32 equal-probability bins); BusyBox awk may lack log().
CH_EXP='16 48 81 116 152 189 227 267 309 352 398 445 495 548 604 662 725 792 863 940 1023 1114 1214 1326 1451 1594 1761 1962 2213 2549 3060 4159'

# _ch_schedule <uptime> — sets _ch_due: a gap drawn from an exponential around the intensity mean
# (low 20, medium 8, high 3 min), jittered 10 %, clamped to 0.2x..4x the mean.
_ch_schedule() {
    local up="$1" m=20 q g lo hi
    case "$_ch_int" in medium) m=8 ;; high) m=3 ;; esac
    _ch_rand 32; q=$_ch_r
    set -- $CH_EXP
    eval "q=\${$((q + 1))}"
    _ch_rand 201
    g=$((m * 60 * q / 1000))
    g=$((g * (900 + _ch_r) / 1000))
    lo=$((m * 12)); hi=$((m * 240))
    [ "$g" -lt "$lo" ] && g=$lo
    [ "$g" -gt "$hi" ] && g=$hi
    _ch_due=$((up + g))
}

# Usage for the current month as JSON (a stale month or a broken file reads as zero).
chaff_usage() {  # [YYYY-MM]
    local month="${1:-$(date +%Y-%m)}" u=""
    [ -f "$CH_USAGE" ] && u=$(jq -c --arg m "$month" '
        if type == "object" and .month == $m and (.bytes | type) == "number" and (.requests | type) == "number"
        then {month, bytes, requests} else empty end' "$CH_USAGE" 2>/dev/null)
    [ -n "$u" ] || u=$(printf '{"month":"%s","bytes":0,"requests":0}' "$month")
    printf '%s\n' "$u"
}

_ch_usage_add() {  # <bytes> <requests>
    mkdir -p "$CH_DIR" 2>/dev/null
    [ -L "$CH_USAGE" ] && rm -f "$CH_USAGE"
    chaff_usage | jq -c --argjson b "$1" --argjson r "$2" '.bytes += $b | .requests += $r' | _ch_write "$CH_USAGE"
}

_ch_busy() {  # another job that measures or drops the link is running
    local f p
    for f in $CH_PIDS; do
        p=$(cat "$f" 2>/dev/null)
        case "$p" in ''|*[!0-9]*) continue ;; esac
        [ -d "/proc/$p" ] && return 0
    done
    return 1
}

_ch_under_budget() {  # <bytes of this fire so far>
    chaff_usage | jq -e --argjson mb "$_ch_mb" --argjson x "$1" '.bytes + $x < ($mb * 1048576)' >/dev/null 2>&1
}

# True when a fire may go ahead now: internet up, clock set, inside the hours, budget left, nothing else measuring.
_ch_may_fire() {
    local hr month
    [ "${conn_internet_available:-}" = "true" ] || return 1
    _ch_clock_ok || return 1
    set -- $(date '+%H %Y-%m')
    hr=$(_ch_num "$1"); month="$2"
    case "$_ch_hours" in
        night) [ "$hr" -le 7 ] || return 1 ;;
        day) [ "$hr" -ge 8 ] || return 1 ;;
    esac
    chaff_usage "$month" | jq -e --argjson mb "$_ch_mb" '.bytes < ($mb * 1048576)' >/dev/null 2>&1 || return 1
    _ch_busy && return 1
    return 0
}

# --- One fire ---------------------------------------------------------------------

# _ch_get <url> <ua> <outfile> — prints the downloaded byte count (0 on failure).
_ch_get() {
    local n
    n=$(curl -s -L --max-redirs 3 --proto '=https' --proto-redir '=https' -o "$3" -w '%{size_download}' \
        --max-time "$CH_MAX_TIME" --max-filesize "$CH_MAX_SIZE" -A "$2" -H 'Accept-Language: en-US,en;q=0.9' "$1" 2>/dev/null)
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    printf '%s' "$n"
}

# Same-site asset URLs found in a page file, one per line.
_ch_assets() {  # <file> <page url>
    local origin
    origin=$(printf '%s' "$2" | sed -n 's#^\(https://[^/]*\).*#\1#p')
    [ -n "$origin" ] || return 0
    grep -Eo '(src|href)="[^" ]+"' "$1" 2>/dev/null | head -n 300 \
        | sed -e 's/^[a-z]*="//' -e 's/"$//' -e 's/&amp;/\&/g' \
        | grep -Ei '\.(css|js|png|jpe?g|gif|svg|webp|ico|woff2?)(\?[^ ]*)?$' \
        | awk -v o="$origin" '
            /^https:\/\// { if (index($0, o "/") == 1) print; next }
            /^\/\// { u = "https:" $0; if (index(u, o "/") == 1) print u; next }
            /^\/[^\/]/ { print o $0 }' | head -n 30
}

_ch_run() {
    local url ua extra tmp bytes total reqs a first_bytes
    set -f
    _ch_pick "$CH_URLS"; url="$_ch_v"
    _ch_pick "$CH_UAS"; ua="$_ch_v"
    extra=0
    _ch_rand 5
    [ "$_ch_r" -eq 0 ] && { _ch_rand 3; extra=$((_ch_r + 2)); }
    total=0; reqs=0
    if [ "$extra" -gt 0 ]; then
        tmp=$(mktemp "${TMPDIR:-/tmp}/qmanager_chaff.XXXXXX" 2>/dev/null) || tmp=/dev/null
        first_bytes=$(_ch_get "$url" "$ua" "$tmp")
    else
        tmp=/dev/null
        first_bytes=$(_ch_get "$url" "$ua" /dev/null)
    fi
    total=$((total + first_bytes)); reqs=$((reqs + 1))
    if [ "$extra" -gt 0 ] && [ "$tmp" != /dev/null ]; then
        if [ "$first_bytes" -gt 0 ]; then
            for a in $(_ch_assets "$tmp" "$url" | awk -v s="$$$(date +%s)" 'BEGIN { srand(s) } { print rand() "\t" $0 }' | sort | cut -f2- | head -n "$extra"); do
                _ch_under_budget "$total" || break
                sleep 1
                bytes=$(_ch_get "$a" "$ua" /dev/null)
                total=$((total + bytes)); reqs=$((reqs + 1))
            done
        fi
        rm -f "$tmp"
    fi
    _ch_usage_add "$total" "$reqs"
    jq -n -c --argjson t "$(date +%s)" --arg u "$url" --argjson b "$total" --argjson r "$reqs" --argjson ok "$([ "$first_bytes" -gt 0 ] && echo true || echo false)" \
        '{t: $t, url: $u, bytes: $b, requests: $r, ok: $ok}' | _ch_write "$CH_LAST"
}

# One transfer at a time: the job holds the lock for its whole fire.
_ch_spawn() {
    (
        if command -v flock >/dev/null 2>&1; then
            exec 9>"$CH_LOCK" 2>/dev/null || exit 0
            flock -x -n 9 || exit 0
        else
            mkdir "$CH_LOCK.d" 2>/dev/null || exit 0
            trap 'rmdir "$CH_LOCK.d" 2>/dev/null' EXIT
        fi
        _ch_run
    ) >/dev/null 2>&1 &
}

# Per cycle: a uptime read; a config read once a minute; a fire only when the random gap is up.
chaff_tick() {
    local up rest
    read -r up rest < "$CH_UPTIME" 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    if [ "$up" -ge "$_ch_cfg_next" ]; then
        _ch_cfg_next=$((up + 60))
        _ch_load
    fi
    [ "$_ch_en" = "1" ] || return 0
    [ "$up" -ge 300 ] || return 0
    if [ "$_ch_due" -eq 0 ]; then
        _ch_schedule "$up"
        return 0
    fi
    [ "$up" -ge "$_ch_due" ] || return 0
    _ch_schedule "$up"
    _ch_may_fire || return 0
    _ch_spawn
}
