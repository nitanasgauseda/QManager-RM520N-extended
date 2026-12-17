#!/bin/sh
# honeypot_handler.sh <local port> — one honeypot connection; stdin and stdout are the socket.
# Started by tcpsvd or `nc -ll -e` from qmanager_honeypot. Input is untrusted: it is read in bounded
# chunks, reduced to printable ASCII, and only ever passed to jq as data. See docs/reference/honeypot.md.

PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin:$PATH
export PATH
LC_ALL=C
export LC_ALL
umask 022
exec 2>/dev/null

. /usr/lib/qmanager/honeypot.sh

NL='
'
LP="$1"
case "$LP" in ''|*[!0-9]*) exit 1 ;; esac
PORT=$((LP - HP_LPBASE))
[ "$PORT" -ge 1 ] && [ "$PORT" -le 9999 ] || exit 1
PROTO=$(hp_proto "$PORT")

SLOT=""; WD=""; DDP=""; SRC=""; BUF=""; LINE=""; EOF=0; TOT=0; TMP="$HP_RUN/c.$$"
AUTOBAN=true; BAN_AFTER=3; TN=0

# Four connections at once at most; the rest are closed without a word.
take_slot() {
    local n d p
    mkdir -p "$HP_RUN/slots" 2>/dev/null
    n=1
    while [ "$n" -le "$HP_MAXCONN" ]; do
        d="$HP_RUN/slots/$n"
        if mkdir "$d" 2>/dev/null; then
            printf '%s\n' "$$" > "$d/pid"
            SLOT="$d"
            return 0
        fi
        read -r p 2>/dev/null < "$d/pid"
        if [ -n "$p" ] && [ ! -d "/proc/$p" ]; then
            rm -rf "$d"
            if mkdir "$d" 2>/dev/null; then
                printf '%s\n' "$$" > "$d/pid"
                SLOT="$d"
                return 0
            fi
        fi
        n=$((n + 1))
    done
    return 1
}

# Remote address: tcpsvd sets TCPREMOTEIP; otherwise find the socket behind fd 0 in /proc/net/tcp{,6}.
find_src() {
    local ip ino f
    if [ -n "${TCPREMOTEIP:-}" ]; then
        ip="${TCPREMOTEIP#::ffff:}"
        hp_valid_ip "$ip" && { SRC="$ip"; return 0; }
    fi
    ino=$(readlink "/proc/$$/fd/0" 2>/dev/null)
    ino="${ino#socket:[}"; ino="${ino%]}"
    case "$ino" in ''|*[!0-9]*) return 1 ;; esac
    for f in /proc/net/tcp /proc/net/tcp6; do
        ip=$(awk -v ino="$ino" '
            function hx(s,   i, v) { v = 0; for (i = 1; i <= length(s); i++) v = v * 16 + index("0123456789ABCDEF", toupper(substr(s, i, 1))) - 1; return v }
            function v4(w) { return hx(substr(w, 7, 2)) "." hx(substr(w, 5, 2)) "." hx(substr(w, 3, 2)) "." hx(substr(w, 1, 2)) }
            $10 == ino {
                split($3, a, ":"); r = a[1]
                if (length(r) == 8) { print v4(r); exit }
                if (length(r) == 32) {
                    if (substr(r, 1, 16) == "0000000000000000" && toupper(substr(r, 17, 8)) == "FFFF0000") { print v4(substr(r, 25, 8)); exit }
                    out = ""
                    for (k = 0; k < 4; k++) {
                        w = substr(r, k * 8 + 1, 8); sep = (k ? ":" : "")
                        out = out sep tolower(substr(w, 7, 2) substr(w, 5, 2)) ":" tolower(substr(w, 3, 2) substr(w, 1, 2))
                    }
                    print out; exit
                }
            }' "$f" 2>/dev/null)
        if [ -n "$ip" ] && hp_valid_ip "$ip"; then SRC="$ip"; return 0; fi
    done
    return 1
}

# Printable ASCII only; CR, CR NUL and CRLF each become one newline. With TN=1 telnet IAC sequences are dropped.
FILTER='
function hx(s) { return (index("0123456789abcdef", substr(s, 1, 1)) - 1) * 16 + index("0123456789abcdef", substr(s, 2, 1)) - 1 }
{
    for (i = 1; i <= NF; i++) {
        c = hx($i)
        if (st == 3) { if (c == 255) st = 4; continue }
        if (st == 4) { if (c == 240) st = 0; else st = 3; continue }
        if (st == 1) { if (c >= 251 && c <= 254) st = 2; else if (c == 250) st = 3; else st = 0; continue }
        if (st == 2) { st = 0; continue }
        if (tn && c == 255) { st = 1; continue }
        if (c == 13) { printf "\n"; pcr = 1; continue }
        if (c == 10) { if (!pcr) printf "\n"; pcr = 0; continue }
        if (c == 0) continue
        pcr = 0
        if (c >= 32 && c <= 126) printf "%c", c
    }
}'

# fill — one read (dd runs in the background on fd 3 so the watchdog's TERM interrupts a blocked read) of up to 256 bytes into BUF; rc 1 at end of input or when the 512-byte budget is spent.
fill() {
    local n chunk
    [ "$EOF" = 1 ] && return 1
    dd bs=256 count=1 <&3 2>/dev/null > "$TMP.in" &
    DDP=$!
    wait "$DDP" 2>/dev/null
    DDP=""
    n=$(wc -c < "$TMP.in")
    n=$((n + 0))
    if [ "$n" -le 0 ]; then EOF=1; return 1; fi
    TOT=$((TOT + n))
    chunk=$(od -An -v -tx1 < "$TMP.in" | awk -v tn="$TN" "$FILTER"; echo x)
    BUF="$BUF${chunk%x}"
    [ "$TOT" -ge 512 ] && EOF=1
    return 0
}

# next_line — sets LINE to the next non-empty line (no subshell, so BUF persists). rc 1 when none is left.
next_line() {
    while :; do
        case "$BUF" in
            *"$NL"*)
                LINE="${BUF%%"$NL"*}"; BUF="${BUF#*"$NL"}"
                [ -n "$LINE" ] && return 0
                continue
                ;;
        esac
        fill || { [ -n "$BUF" ] && { LINE="$BUF"; BUF=""; return 0; }; return 1; }
    done
}

rec() { # user pass banner path ua
    hp_record "$(date +%s)" "${SRC:-unknown}" "$PORT" "$PROTO" "$1" "$2" "$3" "$4" "$5"
}

do_telnet() {
    local i=0 user pass
    TN=1
    while [ "$i" -lt 3 ]; do
        printf '\r\nlogin: '
        next_line || break
        user=$(printf '%s' "$LINE" | cut -c1-32)
        printf 'Password: '
        next_line || { rec "$user" "" "" "" ""; break; }
        pass=$(printf '%s' "$LINE" | cut -c1-32)
        rec "$user" "$pass" "" "" ""
        sleep 1
        printf '\r\nLogin incorrect\r\n'
        i=$((i + 1))
    done
}

do_ssh() {
    local banner=""
    printf 'SSH-2.0-OpenSSH_8.9p1 Ubuntu-3\r\n'
    next_line && banner=$(printf '%s' "$LINE" | cut -c1-120)
    rec "" "" "$banner" "" ""
}

do_http() {
    local method path ua="" lc
    while :; do
        case "$BUF" in *"$NL$NL"*) break ;; esac
        fill || break
    done
    next_line || { rec "" "" "" "" ""; return 0; }
    set -f
    set -- $LINE
    set +f
    method=$(printf '%s' "${1:-}" | cut -c1-16)
    path=$(printf '%s' "${2:-}" | cut -c1-120)
    while next_line; do
        lc=$(printf '%s' "$LINE" | tr 'A-Z' 'a-z')
        case "$lc" in
            user-agent:*) ua=$(printf '%s' "${LINE#*:}" | sed 's/^ *//' | cut -c1-120); break ;;
        esac
    done
    printf 'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="Router"\r\nContent-Type: text/plain\r\nContent-Length: 13\r\nConnection: close\r\n\r\nUnauthorized\n'
    rec "" "" "$method" "$path" "$ua"
}

# Unknown port: the first line decides between an HTTP request and a plain banner.
do_tcp() {
    local banner
    next_line || { rec "" "" "" "" ""; return 0; }
    case "$LINE" in
        "GET "*|"POST "*|"HEAD "*|"PUT "*|"DELETE "*|"OPTIONS "*|"CONNECT "*|"PROPFIND "*)
            BUF="$LINE$NL$BUF"
            do_http
            return 0
            ;;
    esac
    banner=$(printf '%s' "$LINE" | cut -c1-120)
    rec "" "" "$banner" "" ""
}

# Ban once the source has reached ban_after connections in 24 h.
finish() {
    local hits
    [ -n "$WD" ] && kill "$WD" 2>/dev/null
    [ -n "$DDP" ] && kill "$DDP" 2>/dev/null
    [ -n "$SLOT" ] && rm -rf "$SLOT"
    rm -f "$TMP.in" 2>/dev/null
    if [ "$AUTOBAN" = true ] && [ -n "$SRC" ]; then
        hits=$(hp_hit_count "$SRC")
        if [ "$hits" -ge "$BAN_AFTER" ] && hp_ban_add "$SRC" "$PORT"; then
            hp_stat_ban
            printf '%s|%s|%s\n' "$SRC" "$PORT" "$hits" >> "$HP_ALERTS" 2>/dev/null
            if [ -f /usr/lib/qmanager/events.sh ]; then
                EVENTS_FILE="${EVENTS_FILE:-/tmp/qmanager_events.json}"; MAX_EVENTS=300
                . /usr/lib/qmanager/events.sh
                append_event honeypot "Banned $SRC after $hits connections to the honeypot (port $PORT)" warning
            fi
        fi
    fi
}

take_slot || exit 0
exec 3<&0
trap 'exit 0' TERM INT HUP
trap finish EXIT
# Watchdog: ends this connection after HP_TIMEOUT s; it leaves with the handler.
PARENT=$$
( i=0; while [ "$i" -lt "$HP_TIMEOUT" ]; do sleep 1; i=$((i + 1)); [ -d "/proc/$PARENT" ] || exit 0; done; kill -TERM "$PARENT" ) </dev/null >/dev/null 2>&1 3<&- &
WD=$!

set -- $(hp_config | jq -r '[.autoban, .ban_after] | map(tostring) | join(" ")' 2>/dev/null)
[ "$#" -eq 2 ] && { AUTOBAN="$1"; BAN_AFTER="$2"; }

if find_src; then hp_hit_add "$SRC"; fi

case "$PROTO" in
    telnet) do_telnet ;;
    ssh) do_ssh ;;
    http) do_http ;;
    *) do_tcp ;;
esac
exit 0
