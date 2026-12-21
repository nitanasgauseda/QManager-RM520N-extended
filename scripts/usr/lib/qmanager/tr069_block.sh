#!/bin/sh
# =============================================================================
# tr069_block.sh — TR-069 / remote-management (CWMP/ACS) block for QManager
# =============================================================================
# Drops CWMP/ACS management traffic on the cellular WAN (rmnet+) in an own
# filter chain QMANAGER_TR069, referenced from INPUT and OUTPUT. Follows
# tether_mask.sh exactly: drain-then-add, `-w 5`, live state read from the
# kernel (never the file); the persisted file is only the boot-replay source.
# OFF by default — does nothing until switched on. Never touches NV/flash.
#
# Design: the chain holds a single `-j DROP`; the jump rules carry the
# protocol + multiport match, so each jump counter equals real drops in that
# direction (a plain `-i rmnet+ -j CHAIN` jump would count ALL WAN packets).
#
# Persisted state: /etc/qmanager/tr069_block (plain key=value, www-data-writable;
# removed when BLOCK=0). Format:
#   BLOCK=1
#   PORTS=7547,9090,8089,30005
#
# DEPENDENCY: platform.sh MUST be sourced by the caller (run_iptables /
# run_ip6tables, _SUDO). Root-owned iptables shapes are allow-listed in
# qmanager_fw_apply; these shapes need the filter-table extension marked for
# the auditor (see docs/reference/tr069-block.md > Firewall helper).
#
# Install location: /usr/lib/qmanager/tr069_block.sh
#
# Public API:
#   tr069_block_validate_ports <csv>  — input check (sets TR_ERR_CODE/DETAIL)
#   tr069_block_read_persisted        — print "<block> <ports>" from the file
#   tr069_block_read_live             — print "<enabled> <ports>" from IPv4 rules
#   tr069_block_write_persisted       — atomic write (or remove if BLOCK=0)
#   tr069_block_supported             — print "<v6>" (1 = ip6tables usable)
#   tr069_block_scan <v4|v6>          — print live counters (see _tr_scan)
#   tr069_block_client_running        — "true"/"false" (on-device CWMP client)
#   tr069_block_apply <block> <ports> — drain, then insert
#   tr069_block_apply_persisted       — boot replay from the file
#   tr069_block_healthy               — 0 when off, or when both families match the file (root only)
# =============================================================================

[ -n "$_TR069_BLOCK_LOADED" ] && return 0
_TR069_BLOCK_LOADED=1

# --- Constants (env overrides exist for the fake-root proof only) ------------
TR_STATE_FILE="${TR_STATE_FILE:-/etc/qmanager/tr069_block}"
TR_STATE_DIR="${TR_STATE_DIR:-/etc/qmanager}"
TR_CHAIN="${TR_CHAIN:-QMANAGER_TR069}"
TR_DEFAULT_PORTS="${TR_DEFAULT_PORTS:-7547,9090,8089,30005}"

# _tr_ipt <v4|v6> <args...> — iptables or ip6tables through platform.sh.
_tr_ipt() {
    local fam="$1"
    shift
    if [ "$fam" = "v6" ]; then
        run_ip6tables "$@"
    else
        run_iptables "$@"
    fi
}

_tr_warn() {
    [ "$(command -v qlog_warn 2>/dev/null)" ] && qlog_warn "$1"
}

# =============================================================================
# tr069_block_validate_ports <csv> — 1-8 ports, each 1-65535, no leading zero
# =============================================================================
# On failure returns 1 with TR_ERR_CODE / TR_ERR_DETAIL set to the CGI error pair.
tr069_block_validate_ports() {
    local list="$1" n=0 p oldifs
    case "$list" in
        ''|*[!0-9,]*)
            TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="ports must be a comma list of 1-65535 values"; return 1 ;;
    esac
    # Reject empty fields and leading/trailing commas.
    case ",$list," in
        *,,*)
            TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="ports list has an empty entry"; return 1 ;;
    esac
    oldifs="$IFS"; IFS=,
    for p in $list; do
        n=$((n + 1))
        if [ "$n" -gt 8 ]; then
            IFS="$oldifs"; TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="at most 8 ports"; return 1
        fi
        # Leading zero rejected so a value is never read as octal; 5 digits max.
        case "$p" in
            ''|*[!0-9]*|0*|??????*)
                IFS="$oldifs"; TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="each port must be 1-65535"; return 1 ;;
        esac
        if [ "$p" -lt 1 ] || [ "$p" -gt 65535 ]; then
            IFS="$oldifs"; TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="each port must be 1-65535"; return 1
        fi
    done
    IFS="$oldifs"
    [ "$n" -ge 1 ] || { TR_ERR_CODE="invalid_ports"; TR_ERR_DETAIL="at least one port"; return 1; }
    return 0
}

# =============================================================================
# tr069_block_read_persisted — print "<block> <ports>" from the state file
# =============================================================================
# Missing file or malformed keys read as off (BLOCK=0) with the default ports.
tr069_block_read_persisted() {
    local block=0 ports="$TR_DEFAULT_PORTS" val

    if [ -f "$TR_STATE_FILE" ]; then
        val=$(grep '^BLOCK=' "$TR_STATE_FILE" 2>/dev/null | head -n1 | cut -d'=' -f2 | tr -d ' \r\n')
        [ "$val" = "1" ] && block=1

        val=$(grep '^PORTS=' "$TR_STATE_FILE" 2>/dev/null | head -n1 | cut -d'=' -f2 | tr -d ' \r\n')
        if tr069_block_validate_ports "$val"; then
            ports="$val"
        fi
    fi

    printf '%s %s\n' "$block" "$ports"
}

# =============================================================================
# tr069_block_write_persisted <block> <ports> — atomic write
# =============================================================================
# BLOCK=0 removes the file, so the systemd unit's condition short-circuits.
tr069_block_write_persisted() {
    local block="$1" ports="$2" tmp

    if [ "$block" -eq 0 ] 2>/dev/null; then
        rm -f "$TR_STATE_FILE"
        return 0
    fi

    tr069_block_validate_ports "$ports" || {
        _tr_warn "tr069_block_write_persisted: $TR_ERR_DETAIL"
        return 1
    }

    mkdir -p "$TR_STATE_DIR" 2>/dev/null
    tmp="${TR_STATE_FILE}.tmp"
    printf 'BLOCK=1\nPORTS=%s\n' "$ports" > "$tmp" || return 1
    mv "$tmp" "$TR_STATE_FILE"
}

# =============================================================================
# tr069_block_supported — print "<v6>" (1 = ip6tables filter table readable)
# =============================================================================
# www-data reaches ip6tables through the fw helper; a read that fails (no
# binary, helper refuses, no IPv6) means the v6 half is skipped and reported off.
tr069_block_supported() {
    if _tr_ipt v6 -w 5 -t filter -vxnL INPUT >/dev/null 2>&1; then
        printf '1\n'
    else
        printf '0\n'
    fi
}

# =============================================================================
# tr069_block_scan <v4|v6> — live counters from the filter table
# =============================================================================
# Prints "<in_hits> <out_hits> <chain> <drop_hits> <ports>":
#   in_hits/out_hits  packets dropped per direction (summed over tcp+udp jumps)
#   chain             1 if QMANAGER_TR069 exists, else 0
#   drop_hits         packets the chain's DROP rule counted
#   ports             the multiport dports from the INPUT jump, "-" if none
# Returns 1 when the base chains cannot be read at all.
_tr_scan() {
    local fam="$1" inp outp chrc chout in_hits in_rules out_hits ports drop_hits

    inp=$(_tr_ipt "$fam" -w 5 -t filter -vxnL INPUT 2>/dev/null) || return 1
    outp=$(_tr_ipt "$fam" -w 5 -t filter -vxnL OUTPUT 2>/dev/null) || return 1
    chout=$(_tr_ipt "$fam" -w 5 -t filter -vxnL "$TR_CHAIN" 2>/dev/null)
    chrc=$?

    set -- $(printf '%s\n' "$inp" | awk -v c="$TR_CHAIN" '$3 == c { for (i = 1; i < NF; i++) if ($i == "rmnet+" && $(i + 1) == "*") { r++; p += $1; break } } END { printf "%d %d", r + 0, p + 0 }')
    in_rules="$1"; in_hits="$2"

    set -- $(printf '%s\n' "$outp" | awk -v c="$TR_CHAIN" '$3 == c { for (i = 1; i < NF; i++) if ($i == "*" && $(i + 1) == "rmnet+") { r++; p += $1; break } } END { printf "%d %d", r + 0, p + 0 }')
    out_hits="$2"

    ports=$(printf '%s\n' "$inp" | awk -v c="$TR_CHAIN" '
        $3 == c { f = 0; for (i = 1; i < NF; i++) if ($i == "rmnet+" && $(i + 1) == "*") f = 1
                  if (f) for (i = 1; i <= NF; i++) if ($i == "dports") { print $(i + 1); exit } }')
    [ -n "$ports" ] || ports="-"

    if [ "$chrc" -eq 0 ]; then
        drop_hits=$(printf '%s\n' "$chout" | awk '$3 == "DROP" { p += $1 } END { printf "%d", p + 0 }')
        printf '%s %s 1 %s %s\n' "$in_hits" "$out_hits" "${drop_hits:-0}" "$ports"
    else
        printf '%s %s 0 0 %s\n' "$in_hits" "$out_hits" "$ports"
    fi
    # in_rules is unused outside; kept for readability of the awk split.
    : "$in_rules"
}

tr069_block_scan() {
    _tr_scan "$1"
}

# =============================================================================
# tr069_block_read_live — print "<enabled> <ports>" from the live IPv4 rules
# =============================================================================
# enabled = chain present AND at least one jump rule; ports from the live rule.
tr069_block_read_live() {
    local scan ih oh chain dh ports enabled=0
    scan=$(_tr_scan v4 2>/dev/null) || {
        printf '0 %s\n' "$TR_DEFAULT_PORTS"
        return 1
    }
    set -- $scan
    ih="$1"; oh="$2"; chain="$3"; dh="$4"; ports="$5"
    if [ "$chain" = "1" ] && [ "$ports" != "-" ]; then
        enabled=1
    else
        ports="$TR_DEFAULT_PORTS"
    fi
    printf '%s %s\n' "$enabled" "$ports"
}

# =============================================================================
# tr069_block_client_running — "true" if an on-device CWMP/TR-069 client runs
# =============================================================================
# Informational only — never stops or kills it. Case-insensitive cmdline scan;
# QManager's own tr069_block scripts are excluded so it never matches itself.
tr069_block_client_running() {
    local f c
    for f in /proc/[0-9]*/cmdline; do
        c=$(tr '\000' ' ' < "$f" 2>/dev/null) || continue
        case "$c" in
            *qmanager*|*tr069_block*) continue ;;
        esac
        case "$c" in
            *[Tt][Rr]069*|*[Cc][Ww][Mm][Pp]*) printf 'true\n'; return 0 ;;
        esac
    done
    printf 'false\n'
}

# =============================================================================
# _tr_drain <v4|v6> — delete every QManager block rule, then the chain
# =============================================================================
# Jumps must go before the chain (a referenced chain cannot be deleted). The
# live ports are re-read each pass, so a port-list change still drains cleanly.
# They come from INPUT or, when only OUTPUT rules are left (INPUT was flushed), from OUTPUT.
_tr_rule_ports() {
    { _tr_ipt "$1" -w 5 -t filter -vxnL INPUT; _tr_ipt "$1" -w 5 -t filter -vxnL OUTPUT; } 2>/dev/null \
        | awk -v c="$TR_CHAIN" '$3 == c && index($0, "rmnet+") { for (i = 1; i < NF; i++) if ($i == "dports") { print $(i + 1); exit } }'
}

_tr_drain() {
    local fam="$1" i ports dir io proto

    i=0
    while [ "$i" -lt 64 ]; do
        ports=$(_tr_rule_ports "$fam")
        [ -n "$ports" ] || break
        for dir in INPUT OUTPUT; do
            if [ "$dir" = "INPUT" ]; then io="-i"; else io="-o"; fi
            for proto in tcp udp; do
                _tr_ipt "$fam" -w 5 -t filter -D "$dir" "$io" rmnet+ \
                    -p "$proto" -m multiport --dports "$ports" -j "$TR_CHAIN" 2>/dev/null
            done
        done
        i=$((i + 1))
    done

    # Flush + delete the chain if it is still there (now unreferenced).
    _tr_ipt "$fam" -w 5 -t filter -F "$TR_CHAIN" 2>/dev/null
    _tr_ipt "$fam" -w 5 -t filter -X "$TR_CHAIN" 2>/dev/null
    return 0
}

# _tr_install_family <fam> <ports> — chain + DROP + the four jump rules.
_tr_install_family() {
    local fam="$1" ports="$2" dir io proto
    _tr_ipt "$fam" -w 5 -t filter -N "$TR_CHAIN" 2>/dev/null
    _tr_ipt "$fam" -w 5 -t filter -F "$TR_CHAIN" || return 1
    _tr_ipt "$fam" -w 5 -t filter -A "$TR_CHAIN" -j DROP || return 1
    for dir in INPUT OUTPUT; do
        if [ "$dir" = "INPUT" ]; then io="-i"; else io="-o"; fi
        for proto in tcp udp; do
            _tr_ipt "$fam" -w 5 -t filter -I "$dir" "$io" rmnet+ \
                -p "$proto" -m multiport --dports "$ports" -j "$TR_CHAIN" || return 1
        done
    done
    return 0
}

# =============================================================================
# tr069_block_apply <block 0|1> <ports> — drain old rules, insert the new ones
# =============================================================================
# Returns 0, or sets TR_ERR_CODE/DETAIL and returns 1. IPv6 is applied only
# when ip6tables is usable; its absence is not an error.
tr069_block_apply() {
    local block="$1" ports="$2" v6

    case "$block" in
        0|1) ;;
        *) TR_ERR_CODE="invalid_enabled"; TR_ERR_DETAIL="enabled must be true or false"; return 1 ;;
    esac

    if [ "$block" -eq 1 ]; then
        tr069_block_validate_ports "$ports" || {
            _tr_warn "tr069_block_apply: $TR_ERR_DETAIL"
            return 1
        }
    fi

    v6=$(tr069_block_supported)

    # Always drain both families first (idempotent; re-run leaves no dup).
    _tr_drain v4
    [ "$v6" = "1" ] && _tr_drain v6

    [ "$block" -eq 1 ] || return 0

    if ! _tr_install_family v4 "$ports"; then
        TR_ERR_CODE="apply_failed"; TR_ERR_DETAIL="Failed to install the IPv4 block rules"
        _tr_drain v4; [ "$v6" = "1" ] && _tr_drain v6
        return 1
    fi
    if [ "$v6" = "1" ] && ! _tr_install_family v6 "$ports"; then
        TR_ERR_CODE="apply_failed"; TR_ERR_DETAIL="Failed to install the IPv6 block rules"
        _tr_drain v4; _tr_drain v6
        return 1
    fi
    return 0
}

# =============================================================================
# tr069_block_healthy — do the live rules match the state file? (root: reads -S)
# =============================================================================
# Exactly the four jumps and the DROP, per readable family. Off = healthy, no iptables call.
tr069_block_healthy() {
    local fam rules want
    [ -f "$TR_STATE_FILE" ] || return 0
    set -- $(tr069_block_read_persisted)
    [ "$1" = 1 ] || return 0
    want="$2"
    for fam in v4 v6; do
        rules=$(_tr_ipt "$fam" -w 5 -t filter -S 2>/dev/null) || continue
        printf '%s\n' "$rules" | awk -v c="$TR_CHAIN" -v p="$want" '
            $1 == "-A" && $2 == c && $NF == "DROP" { d++ }
            $1 == "-A" && $NF == c && index($0, " --dports " p " ") {
                if ($2 == "INPUT" && index($0, "-i rmnet+")) i++
                if ($2 == "OUTPUT" && index($0, "-o rmnet+")) o++
            }
            END { exit !(d == 1 && i == 2 && o == 2) }' || return 1
    done
    return 0
}

# =============================================================================
# tr069_block_apply_persisted — boot replay (called by qmanager-ttl.service)
# =============================================================================
# BLOCK=0 / no file is a no-op; a failure is logged and fails the unit.
tr069_block_apply_persisted() {
    local block ports rc
    set -- $(tr069_block_read_persisted)
    block="$1"; ports="$2"
    [ "$block" -eq 0 ] 2>/dev/null && return 0

    tr069_block_apply "$block" "$ports"
    rc=$?
    if [ "$rc" -eq 0 ]; then
        logger -t qmanager_ttl "Applied TR-069 block PORTS=$ports"
    else
        logger -t qmanager_ttl "TR-069 block not applied: $TR_ERR_DETAIL"
    fi
    return "$rc"
}
