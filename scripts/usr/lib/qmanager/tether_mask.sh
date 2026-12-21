#!/bin/sh
# =============================================================================
# tether_mask.sh — Tethering fingerprint masking for QManager
# =============================================================================
# Strips TCP timestamps and clamps the MSS on SYNs leaving rmnet+ (iptables /
# ip6tables mangle POSTROUTING), so tethered devices look less like a separate
# host to the carrier. Follows ttl_state.sh: drain-then-add, `-w 5`, live state
# comes from the kernel and the persisted file is only the boot replay source.
#
# Persisted state: /etc/qmanager/tether_mask (plain key=value, www-data-writable;
# removed when everything is off). Format:
#   TCP_TS=1
#   MSS=1400
#
# DEPENDENCY: platform.sh MUST be sourced by the caller (run_iptables /
# run_ip6tables, _SUDO). Root-owned iptables shapes are allow-listed in
# qmanager_fw_apply; change a rule shape here and update it there.
#
# Install location: /usr/lib/qmanager/tether_mask.sh
#
# Public API:
#   tether_mask_validate        — input check (sets TM_ERR_CODE/DETAIL)
#   tether_mask_read_persisted  — print "<tcp_ts> <mss>" from the file
#   tether_mask_read_live       — print "<tcp_ts> <mss>" from live IPv4 rules
#   tether_mask_write_persisted — atomic write (or remove if both off)
#   tether_mask_supported       — print "<ts4> <mss4> <ts6> <mss6>" (1/0)
#   tether_mask_scan <v4|v6>    — print live rule counters (see _tm_scan)
#   tether_mask_passthrough     — print "true" or "false" (IPPT active)
#   tether_mask_apply           — drain, then insert; refuses unsupported options
#   tether_mask_apply_persisted — boot replay from the file
#   tether_mask_healthy         — 0 when off, or when both families match the file
# =============================================================================

[ -n "$_TETHER_MASK_LOADED" ] && return 0
_TETHER_MASK_LOADED=1

# --- Constants (env overrides exist for the fake-root proof only) ------------
TM_STATE_FILE="${TM_STATE_FILE:-/etc/qmanager/tether_mask}"
TM_STATE_DIR="${TM_STATE_DIR:-/etc/qmanager}"
TM_PROC_V4="${TM_PROC_V4:-/proc/net/ip_tables_targets}"
TM_PROC_V6="${TM_PROC_V6:-/proc/net/ip6_tables_targets}"
TM_MOD_ROOT="${TM_MOD_ROOT:-/lib/modules}"
TM_IPPT_CONF="${TM_IPPT_CONF:-/etc/qmanager/ippt_config.json}"
TM_POLLER_CACHE="${TM_POLLER_CACHE:-/tmp/qmanager_status.json}"
TM_MSS_MIN=1200
TM_MSS_MAX=1460

# _tm_ipt <v4|v6> <args...> — iptables or ip6tables through platform.sh.
_tm_ipt() {
    local fam="$1"
    shift
    if [ "$fam" = "v6" ]; then
        run_ip6tables "$@"
    else
        run_iptables "$@"
    fi
}

_tm_warn() {
    [ "$(command -v qlog_warn 2>/dev/null)" ] && qlog_warn "$1"
}

# =============================================================================
# tether_mask_validate <tcp_ts 0|1> <mss> — input check
# =============================================================================
# On failure returns 1 with TM_ERR_CODE / TM_ERR_DETAIL set to the CGI's error pair.
tether_mask_validate() {
    local ts="$1" mss="$2"
    case "$ts" in
        0|1) ;;
        *)
            TM_ERR_CODE="invalid_tcp_ts"
            TM_ERR_DETAIL="tcp_ts must be true or false"
            return 1
            ;;
    esac
    case "$mss" in
        ''|*[!0-9]*)
            TM_ERR_CODE="invalid_mss"
            TM_ERR_DETAIL="mss must be 0 (off) or a number between $TM_MSS_MIN and $TM_MSS_MAX"
            return 1
            ;;
    esac
    # Leading zeros are rejected so a value is never read as octal.
    case "$mss" in
        0) return 0 ;;
        0*)
            TM_ERR_CODE="invalid_mss"
            TM_ERR_DETAIL="mss must be 0 (off) or a number between $TM_MSS_MIN and $TM_MSS_MAX"
            return 1
            ;;
    esac
    if [ "${#mss}" -gt 4 ] || [ "$mss" -lt "$TM_MSS_MIN" ] || [ "$mss" -gt "$TM_MSS_MAX" ]; then
        TM_ERR_CODE="invalid_mss"
        TM_ERR_DETAIL="mss must be 0 (off) or a number between $TM_MSS_MIN and $TM_MSS_MAX"
        return 1
    fi
    return 0
}

# =============================================================================
# tether_mask_read_persisted — print "<tcp_ts> <mss>" from the state file
# =============================================================================
# Missing file or malformed keys read as 0 (off).
tether_mask_read_persisted() {
    local ts=0 mss=0 val

    if [ -f "$TM_STATE_FILE" ]; then
        val=$(grep '^TCP_TS=' "$TM_STATE_FILE" 2>/dev/null | head -n1 | cut -d'=' -f2 | tr -d ' \r\n')
        [ "$val" = "1" ] && ts=1

        val=$(grep '^MSS=' "$TM_STATE_FILE" 2>/dev/null | head -n1 | cut -d'=' -f2 | tr -d ' \r\n')
        if tether_mask_validate 0 "$val"; then
            mss="$val"
        fi
    fi

    printf '%s %s\n' "$ts" "$mss"
}

# =============================================================================
# tether_mask_write_persisted <tcp_ts> <mss> — atomic write
# =============================================================================
# Both off removes the file, so the systemd unit's condition short-circuits.
tether_mask_write_persisted() {
    local ts="$1" mss="$2"

    tether_mask_validate "$ts" "$mss" || {
        _tm_warn "tether_mask_write_persisted: $TM_ERR_DETAIL"
        return 1
    }

    if [ "$ts" -eq 0 ] && [ "$mss" -eq 0 ]; then
        rm -f "$TM_STATE_FILE"
        return 0
    fi

    mkdir -p "$TM_STATE_DIR" 2>/dev/null

    local tmp="${TM_STATE_FILE}.tmp"
    printf 'TCP_TS=%s\nMSS=%s\n' "$ts" "$mss" > "$tmp" || return 1
    mv "$tmp" "$TM_STATE_FILE"
}

# =============================================================================
# tether_mask_supported — print "<ts4> <mss4> <ts6> <mss6>" (1 = usable)
# =============================================================================
# Usable = kernel has the target (proc, root modprobe, or module on disk for www-data)
# AND the userspace extension loads (`-j <T> -h`).
_tm_target_ok() {
    local fam="$1" tgt="$2" proc mod kdir

    if [ "$fam" = "v6" ]; then
        proc="$TM_PROC_V6"
    else
        proc="$TM_PROC_V4"
    fi
    mod="xt_$tgt"

    if ! grep -qx "$tgt" "$proc" 2>/dev/null; then
        if [ -z "$_SUDO" ]; then
            modprobe -q "$mod" 2>/dev/null
            grep -qx "$tgt" "$proc" 2>/dev/null || return 1
        else
            kdir="$TM_MOD_ROOT/$(uname -r)"
            grep -qs "$mod\\.ko" "$kdir/modules.dep" "$kdir/modules.builtin" 2>/dev/null || return 1
        fi
    fi

    _tm_ipt "$fam" -w 5 -t mangle -j "$tgt" -h >/dev/null 2>&1
}

tether_mask_supported() {
    local fam tgt out=""
    for fam in v4 v6; do
        for tgt in TCPOPTSTRIP TCPMSS; do
            if _tm_target_ok "$fam" "$tgt"; then
                out="$out 1"
            else
                out="$out 0"
            fi
        done
    done
    # shellcheck disable=SC2086
    set -- $out
    printf '%s %s %s %s\n' "$1" "$2" "$3" "$4"
}

# =============================================================================
# tether_mask_scan <v4|v6> — live rule counters from mangle POSTROUTING
# =============================================================================
# Prints "<kind> <rules> <pkts> <bytes> <value>" for tcp_ts, mss and ttl (HL on v6);
# only QManager's own rule shapes count. Returns 1 when iptables cannot be read.
_tm_scan() {
    local fam="$1" out
    out=$(_tm_ipt "$fam" -w 5 -t mangle -vxnL POSTROUTING 2>/dev/null) || return 1
    printf '%s\n' "$out" | awk -v fam="$fam" '
        $3 == "TCPOPTSTRIP" && index($0, "rmnet+") && index($0, "flags:0x02/0x02") && $(NF-1) == "options" && $NF == "timestamp" {
            tr++; tp += $1; tb += $2
        }
        $3 == "TCPMSS" && index($0, "rmnet+") && index($0, "flags:0x06/0x02") && $(NF-1) == "set" && $NF ~ /^[0-9]+$/ {
            mr++; mp += $1; mb += $2; if (mv == "") mv = $NF
        }
        fam == "v4" && $3 == "TTL" && index($0, "rmnet+") && $(NF-2) == "set" && $(NF-1) == "to" && $NF ~ /^[0-9]+$/ {
            lr++; lp += $1; lb += $2; if (lv == "") lv = $NF
        }
        fam == "v6" && $3 == "HL" && index($0, "rmnet+") && $(NF-2) == "set" && $(NF-1) == "to" && $NF ~ /^[0-9]+$/ {
            lr++; lp += $1; lb += $2; if (lv == "") lv = $NF
        }
        END {
            printf "tcp_ts %d %.0f %.0f 0\n", tr, tp, tb
            printf "mss %d %.0f %.0f %d\n", mr, mp, mb, mv
            printf "ttl %d %.0f %.0f %d\n", lr, lp, lb, lv
        }'
}

tether_mask_scan() {
    _tm_scan "$1"
}

# =============================================================================
# tether_mask_read_live — print "<tcp_ts> <mss>" from the live IPv4 rules
# =============================================================================
tether_mask_read_live() {
    local scan ts=0 mss=0 kind rules pkts bytes val
    scan=$(_tm_scan v4 2>/dev/null) || {
        printf '0 0\n'
        return 1
    }
    while read -r kind rules pkts bytes val; do
        case "$kind" in
            tcp_ts) [ "$rules" -gt 0 ] && ts=1 ;;
            mss) [ "$rules" -gt 0 ] && mss="$val" ;;
        esac
    done <<EOF
$scan
EOF
    printf '%s %s\n' "$ts" "$mss"
}

# =============================================================================
# tether_mask_passthrough — "true" when IP Passthrough is on, else "false"
# =============================================================================
# Same sources as ip_passthrough.sh: its config file first, the poller's boot
# read second. Mode values: disabled | eth | usb.
tether_mask_passthrough() {
    local mode=""
    if [ -f "$TM_IPPT_CONF" ]; then
        mode=$(jq -r '.mode // "disabled"' "$TM_IPPT_CONF" 2>/dev/null)
    elif [ -f "$TM_POLLER_CACHE" ]; then
        mode=$(jq -r '.device.ippt_mode // "disabled"' "$TM_POLLER_CACHE" 2>/dev/null)
    fi
    case "$mode" in
        eth|usb) printf 'true\n' ;;
        *) printf 'false\n' ;;
    esac
}

# =============================================================================
# _tm_drain <v4|v6> — delete every QManager masking rule on rmnet+
# =============================================================================
# -D removes one rule per call: loop on the live read, bounded at 32 passes.
_tm_drain() {
    local fam="$1" i rules val scan

    i=0
    while [ "$i" -lt 32 ]; do
        scan=$(_tm_scan "$fam" 2>/dev/null) || break
        rules=$(printf '%s\n' "$scan" | awk '$1 == "tcp_ts" { print $2 }')
        [ "${rules:-0}" -gt 0 ] || break
        _tm_ipt "$fam" -w 5 -t mangle -D POSTROUTING -o rmnet+ \
            -p tcp --tcp-flags SYN SYN -j TCPOPTSTRIP --strip-options timestamp 2>/dev/null || break
        i=$((i + 1))
    done

    i=0
    while [ "$i" -lt 32 ]; do
        scan=$(_tm_scan "$fam" 2>/dev/null) || break
        set -- $(printf '%s\n' "$scan" | awk '$1 == "mss" { print $2, $5 }')
        rules="${1:-0}"
        val="${2:-0}"
        [ "$rules" -gt 0 ] && [ "$val" -gt 0 ] || break
        _tm_ipt "$fam" -w 5 -t mangle -D POSTROUTING -o rmnet+ \
            -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss "$val" 2>/dev/null || break
        i=$((i + 1))
    done
}

# =============================================================================
# tether_mask_apply <tcp_ts 0|1> <mss> — drain old rules, insert the new ones
# =============================================================================
# Returns 0, or sets TM_ERR_CODE/DETAIL and returns 1 (invalid or failed; partial rules
# removed) or 3 (unsupported option; nothing changed). IPv4 support gates the option.
tether_mask_apply() {
    local ts="$1" mss="$2" sup s_ts4 s_mss4 s_ts6 s_mss6 fam s_ts s_mss

    tether_mask_validate "$ts" "$mss" || {
        _tm_warn "tether_mask_apply: $TM_ERR_DETAIL"
        return 1
    }

    sup=$(tether_mask_supported)
    # shellcheck disable=SC2086
    set -- $sup
    s_ts4="$1"; s_mss4="$2"; s_ts6="$3"; s_mss6="$4"

    if [ "$ts" -eq 1 ] && [ "$s_ts4" -ne 1 ]; then
        TM_ERR_CODE="unsupported_tcp_ts"
        TM_ERR_DETAIL="This modem cannot strip TCP timestamps (TCPOPTSTRIP is not available)"
        return 3
    fi
    if [ "$mss" -gt 0 ] && [ "$s_mss4" -ne 1 ]; then
        TM_ERR_CODE="unsupported_mss"
        TM_ERR_DETAIL="This modem cannot clamp the MSS (TCPMSS is not available)"
        return 3
    fi

    for fam in v4 v6; do
        _tm_drain "$fam"
        if [ "$fam" = "v4" ]; then
            s_ts="$s_ts4"; s_mss="$s_mss4"
        else
            s_ts="$s_ts6"; s_mss="$s_mss6"
        fi
        if [ "$ts" -eq 1 ] && [ "$s_ts" -eq 1 ]; then
            _tm_ipt "$fam" -w 5 -t mangle -I POSTROUTING -o rmnet+ \
                -p tcp --tcp-flags SYN SYN -j TCPOPTSTRIP --strip-options timestamp || {
                TM_ERR_CODE="apply_failed"
                TM_ERR_DETAIL="Failed to apply the TCP timestamp rule ($fam)"
                _tm_drain v4; _tm_drain v6
                return 1
            }
        fi
        if [ "$mss" -gt 0 ] && [ "$s_mss" -eq 1 ]; then
            _tm_ipt "$fam" -w 5 -t mangle -I POSTROUTING -o rmnet+ \
                -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss "$mss" || {
                TM_ERR_CODE="apply_failed"
                TM_ERR_DETAIL="Failed to apply the MSS rule ($fam)"
                _tm_drain v4; _tm_drain v6
                return 1
            }
        fi
    done
    return 0
}

# =============================================================================
# tether_mask_healthy — do the live rules match the state file in both families?
# =============================================================================
# QCMAP runs `ip6tables -t mangle -F` on a re-dial. Off = healthy, no iptables call. The IPv6
# support probe runs only after a mismatch, so an IPv6 target the modem lacks is not a fault.
_tm_family_ok() {  # <fam> <ts> <mss>
    local scan
    scan=$(_tm_scan "$1" 2>/dev/null) || return 0
    printf '%s\n' "$scan" | awk -v ts="$2" -v mss="$3" '
        $1 == "tcp_ts" { a = ($2 > 0) }
        $1 == "mss" { b = ($2 > 0) ? $5 : 0 }
        END { exit !(a == ts && b == mss) }'
}

tether_mask_healthy() {
    local ts mss
    [ -f "$TM_STATE_FILE" ] || return 0
    set -- $(tether_mask_read_persisted)
    ts="$1"; mss="$2"
    [ "$ts" -eq 0 ] && [ "$mss" -eq 0 ] && return 0
    _tm_family_ok v4 "$ts" "$mss" || return 1
    _tm_family_ok v6 "$ts" "$mss" && return 0
    [ "$ts" -eq 1 ] && { _tm_target_ok v6 TCPOPTSTRIP || ts=0; }
    [ "$mss" -gt 0 ] && { _tm_target_ok v6 TCPMSS || mss=0; }
    _tm_family_ok v6 "$ts" "$mss"
}

# =============================================================================
# tether_mask_apply_persisted — boot replay (called by qmanager-ttl.service)
# =============================================================================
# Nothing persisted is a no-op; an option the modem cannot apply is logged and fails the unit.
tether_mask_apply_persisted() {
    local ts mss rc
    set -- $(tether_mask_read_persisted)
    ts="$1"; mss="$2"
    [ "$ts" -eq 0 ] && [ "$mss" -eq 0 ] && return 0

    tether_mask_apply "$ts" "$mss"
    rc=$?
    if [ "$rc" -eq 0 ]; then
        logger -t qmanager_ttl "Applied tether mask TCP_TS=$ts MSS=$mss"
    else
        logger -t qmanager_ttl "Tether mask not applied: $TM_ERR_DETAIL"
    fi
    return "$rc"
}
