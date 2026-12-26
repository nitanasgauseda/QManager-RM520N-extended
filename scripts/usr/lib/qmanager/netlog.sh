#!/bin/sh
# netlog.sh — network changes that must outlive a reboot (Network Events live in /tmp), for the operator report.
# Sourced by qmanager_poller, before cell_guard.sh and watch.sh; written by root only, read by operator_report.sh.
# Line: <epoch>|<kind>|<field>... Kinds:
#   boot|<boot id>       the modem started; "first" as third field marks the line that only opens the log
#   qm|<boot id>         only QManager's data collector started again
#   ip|<address>         public IPv4 seen from now on; "first" as above
#   cell|<eNB>|<cell id>|<tac|pci|channel|bw>|<old>|<new>    a known cell changed its settings
#   guard|<text>         a Cell Guard warning
# See docs/reference/operator-report.md.

[ -n "${_NETLOG_LOADED:-}" ] && return 0
_NETLOG_LOADED=1

: "${NL_FILE:=/usrdata/qmanager/sighist/netlog}"
: "${NL_BOOT_ID:=/proc/sys/kernel/random/boot_id}"
: "${NL_UPTIME:=/proc/uptime}"
NL_KEEP=500
NL_SANE_EPOCH=1700000000

# netlog_add <epoch|now> <kind> <field>... — one line. Nothing is written before the clock is set.
netlog_add() {
    local ts="$1" now line f n tmp dir="${NL_FILE%/*}"
    now=$(date +%s)
    [ "$now" -ge "$NL_SANE_EPOCH" ] 2>/dev/null || return 1
    case "$ts" in ''|*[!0-9]*) ts="$now" ;; esac
    line="$ts|$2"; shift 2
    for f in "$@"; do line="$line|$(printf '%s' "$f" | tr '|\r\n\t' '    ')"; done
    mkdir -p "$dir" 2>/dev/null || return 1
    printf '%s\n' "$line" >> "$NL_FILE" 2>/dev/null || return 1
    n=$(wc -l < "$NL_FILE" 2>/dev/null)
    if [ "${n:-0}" -gt $((NL_KEEP + 100)) ] 2>/dev/null; then
        tmp=$(mktemp "$NL_FILE.XXXXXX" 2>/dev/null) || return 0
        if tail -n "$NL_KEEP" "$NL_FILE" > "$tmp" && [ -s "$tmp" ]; then mv -f "$tmp" "$NL_FILE"; else rm -f "$tmp"; fi
    fi
    chmod 644 "$NL_FILE" 2>/dev/null
    return 0
}

# netlog_last <kind> — the first field of the newest line of that kind.
netlog_last() { [ -f "$NL_FILE" ] && awk -F'|' -v k="$1" '$2 == k { v = $3 } END { print v }' "$NL_FILE" 2>/dev/null; }

# netlog_ip <address> — record a public address that differs from the last one, also across a reboot.
_nl_ip=""
netlog_ip() {
    local last
    [ -n "$1" ] && [ "$1" != "$_nl_ip" ] || return 0
    last=$(netlog_last ip)
    if [ -z "$last" ]; then netlog_add now ip "$1" first || return 0
    elif [ "$last" != "$1" ]; then netlog_add now ip "$1" || return 0
    fi
    _nl_ip="$1"
}

# Every poll cycle; a single test once the start is recorded. Tells a modem restart from a restart of the collector.
_nl_started=0
netlog_tick() {
    local id last up now _
    [ "$_nl_started" = 0 ] || return 0
    now=$(date +%s)
    [ "$now" -ge "$NL_SANE_EPOCH" ] 2>/dev/null || return 0
    _nl_started=1
    read -r id < "$NL_BOOT_ID" 2>/dev/null || return 0
    id=${id%%-*}
    case "$id" in ''|*[!0-9a-f]*) return 0 ;; esac
    read -r up _ < "$NL_UPTIME" 2>/dev/null || return 0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    # Either kind carries the boot id, so a trimmed "boot" line does not turn a collector restart into a reboot.
    last=$(awk -F'|' '$2 == "boot" || $2 == "qm" { v = $3 } END { print v }' "$NL_FILE" 2>/dev/null)
    # The opening line carries the time the log began, a later one the time the modem started.
    if [ -z "$last" ]; then netlog_add now boot "$id" first
    elif [ "$last" != "$id" ]; then netlog_add $((now - up)) boot "$id"
    else netlog_add now qm "$id"
    fi
    return 0
}
