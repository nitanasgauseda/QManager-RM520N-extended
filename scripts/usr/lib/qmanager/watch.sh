#!/bin/sh
# watch.sh — light checks the poller runs every cycle: SIM change, roaming (alert and optional
# data block), public IP / carrier NAT, outage log and the monthly report.
# Sourced by qmanager_poller; call watch_check once per cycle. See docs/reference/watch.md.

[ -n "${_WATCH_LOADED:-}" ] && return 0
_WATCH_LOADED=1

: "${WT_CONFIG:=/etc/qmanager/watch.json}"
: "${WT_STATUS:=/tmp/qmanager_watch.json}"
: "${WT_PUBIP:=/tmp/qmanager_pubip.json}"
: "${WT_OUTAGES:=/etc/qmanager/outages.log}"
: "${WT_OPEN:=/tmp/qmanager_outage_open}"
: "${WT_OPEN_KEEP:=/etc/qmanager/outage_open}"   # copy of WT_OPEN that survives a reboot mid-outage
: "${WT_MONTH:=/etc/qmanager/watch_month.json}"
: "${WT_HIST_DIR:=/usrdata/qmanager/sighist}"
: "${WT_RELOAD_FLAG:=/tmp/qmanager_watch_reload}"
: "${WT_SIM_FLAG:=/tmp/qmanager_sim_swap_detected}"
: "${WT_IPT:=/usr/sbin/iptables}"
: "${WT_IP_URLS:=https://api.ipify.org https://ipv4.icanhazip.com}"
: "${WT_IPPT_LAST:=/etc/qmanager/ippt_last_ip}"
: "${WT_IPROT_RENEWED:=/tmp/qmanager_ip_rotate_renewed}"
: "${WT_ETH_IF:=eth0}"
: "${WT_IPPT_PROBE:=/tmp/qmanager_ippt_probe}"
WT_ROAM_CHAIN="QMANAGER_ROAM"
WT_ROAM_EVERY=120
WT_IP_EVERY=1800
: "${WT_ROUTER_RAW:=/tmp/qmanager_router.raw}"
: "${WT_LAN_IF:=bridge0}"
WT_ROUTER_EVERY=60
WT_ROUTER_FAILS=3
WT_ROUTER_GRACE=300
WT_MONTH_EVERY=600
WT_OUTAGE_MAX=2000

_wt_loaded=0
_wt_roam_alert=true; _wt_roam_block=false; _wt_ip_on=true
_wt_roam_next=0; _wt_roam_state=unknown; _wt_roam_pending=""; _wt_roam_since=0
_wt_ip_next=0; _wt_ip_wan=""; _wt_ip_public=""; _wt_ip_seen=0
_wt_rm_next=0; _wt_rm_last=""; _wt_rm_force=0; _wt_rm_cert=0
_wt_ippt_on=true; _wt_ippt_ip=""; _wt_ippt_due=0; _wt_ippt_last_renew=-100000
_wt_iv_at=0; _wt_iv_read=0; _wt_iv_tries=0
_wt_rt_on=true; _wt_rt_addr=""; _wt_rt_next=0; _wt_rt_seen=-1; _wt_rt_fails=0
_wt_rt_state=unknown; _wt_rt_since=0; _wt_rt_target=""; _wt_up_now=0
_wt_rt_hold=0; _wt_lan_sig=""; _wt_lan_next=0
: "${WT_T2_FLAG:=/tmp/qmanager_tier2_refresh}"
_wt_iccid=""; _wt_sim_in=""; _wt_sim_out=0; _wt_sim_asked=0; _wt_sim_boot_done=0
# qm_replace <dest> — stdin replaces <dest> atomically. The temp name comes from mktemp, so a
# symlink planted at a guessable "<dest>.tmp" is never followed (root writes these files, some in
# www-data's /etc/qmanager). Empty input leaves <dest> alone; 0644 so the CGIs can still read it.
command -v qm_replace >/dev/null 2>&1 || qm_replace() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# qm_append_line <file> <line> — append, but never through a symlink planted in a directory root does not own.
command -v qm_append_line >/dev/null 2>&1 || qm_append_line() {
    [ -L "$1" ] && rm -f "$1"
    printf '%s\n' "$2" >> "$1" 2>/dev/null
}

_wt_net=""; _wt_month_next=0; _wt_fw_next=0

_wt_up() { local u r; read -r u r < /proc/uptime 2>/dev/null; printf '%s' "${u%%.*}"; }
# The clock is set once per boot and never goes back, so a good answer is remembered (no fork after).
_wt_clock_good=0
_wt_clock_ok() {
    [ "$_wt_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge 1700000000 ] || return 1
    _wt_clock_good=1
}

_wt_alert() {
    local event="$1" msg="$2" ch
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send "$event" "$ch" && _ae_dispatch "$ch" "$event" "$msg"
    done
    return 0
}

_wt_event() { command -v append_event >/dev/null 2>&1 && append_event "$1" "$2" "${3:-info}"; return 0; }

wt_load_config() {
    _wt_roam_alert=true; _wt_roam_block=false; _wt_ip_on=true; _wt_ippt_on=true; _wt_rt_on=true; _wt_rt_addr=""
    if [ -f "$WT_CONFIG" ]; then
        local v
        v=$(jq -r '[(.roaming.alert != false), (.roaming.block == true), (.public_ip.enabled != false), (.ippt.renew != false),
            (.router.alert != false), (.router.address // "" | tostring | if . == "" then "-" else . end)] | map(tostring) | join(" ")' "$WT_CONFIG" 2>/dev/null)
        set -- $v
        [ "$1" = "false" ] && _wt_roam_alert=false
        [ "$2" = "true" ] && _wt_roam_block=true
        [ "$3" = "false" ] && _wt_ip_on=false
        [ "$4" = "false" ] && _wt_ippt_on=false
        [ "$5" = "false" ] && _wt_rt_on=false
        _wt_ipv4 "$6" && _wt_rt_addr="$6"
    fi
    # New settings start a fresh count: a changed address must not inherit the old one's failures.
    _wt_rt_fails=0; _wt_rt_state=unknown; _wt_rt_next=0
    _wt_loaded=1
}

# --- SIM -------------------------------------------------------------------------
_wt_check_sim() {
    local cur="${boot_iccid:-}" tail_new tail_old
    # The poller's boot check found a SIM it has never seen: alert once per boot.
    if [ "$_wt_sim_boot_done" = "0" ]; then
        _wt_sim_boot_done=1
        if [ -f "$WT_SIM_FLAG" ] && [ "$(jq -r '.dismissed == true' "$WT_SIM_FLAG" 2>/dev/null)" != "true" ]; then
            _wt_alert sim_change "A new SIM card is in the modem (ICCID ...$(printf '%s' "$cur" | tail -c 4))."
        fi
    fi
    if [ -n "$cur" ] && [ -n "$_wt_iccid" ] && [ "$cur" != "$_wt_iccid" ]; then
        tail_new=$(printf '%s' "$cur" | tail -c 4); tail_old=$(printf '%s' "$_wt_iccid" | tail -c 4)
        _wt_event "sim_change" "SIM card changed (ICCID ...$tail_old to ...$tail_new, slot ${t2_sim_slot:-1})" "warning"
        _wt_alert sim_change "The SIM card changed: ICCID ...$tail_old is now ...$tail_new (slot ${t2_sim_slot:-1})."
    fi
    [ -n "$cur" ] && _wt_iccid="$cur"
    # A SIM pulled out while the modem runs (parse_sim_inserted gives 1, 0 or ""). A slot swap can read
    # 0 for a few seconds, so the poller re-reads after 30 s and only a 0 still there 15 s after that counts.
    # With the radio off (CFUN 0/4) the modem may report no card, so that reading says nothing.
    [ "${t1_cfun:-1}" = "1" ] || { _wt_sim_out=0; return 0; }
    case "${t2_sim_inserted:-}" in
        1) _wt_sim_in=1; _wt_sim_out=0 ;;
        0)
            [ "$_wt_sim_in" = "1" ] || return 0
            if [ "$_wt_sim_out" = "0" ]; then
                _wt_sim_out="$1"; _wt_sim_asked=0
            elif [ "$_wt_sim_asked" = "1" ] && [ $(($1 - _wt_sim_asked_at)) -ge 15 ]; then
                _wt_sim_in=0; _wt_sim_out=0
                _wt_event "sim_change" "SIM card removed" "warning"
                _wt_alert sim_change "The SIM card was removed from the modem."
            elif [ $(($1 - _wt_sim_out)) -ge 30 ] && [ "$_wt_sim_asked" = "0" ]; then
                _wt_sim_asked=1; _wt_sim_asked_at="$1"
                [ -L "$WT_T2_FLAG" ] || : > "$WT_T2_FLAG" 2>/dev/null
            fi
            ;;
    esac
}

# --- Roaming ---------------------------------------------------------------------
# stat 5 in +CEREG (LTE), +C5GREG (5G SA) or +CREG means registered while roaming.
_wt_reg_stat() {
    local cmd out st
    command -v qcmd >/dev/null 2>&1 || return 1
    # One command at a time: an unsupported one (C5GREG on LTE firmware) fails a whole chain.
    for cmd in 'AT+CEREG?' 'AT+C5GREG?' 'AT+CREG?'; do
        out=$(qcmd "$cmd" 2>/dev/null) || continue
        st=$(printf '%s\n' "$out" | tr -d '\r ' | awk -F'[:,]' '/^\+C(E|5G)?REG:/ { print $3 + 0; exit }')
        case "$st" in 1|5) printf '%s' "$st"; return 0 ;; esac
    done
    return 1
}

_wt_block() {
    local t="$WT_IPT"
    if [ "$1" = "on" ]; then
        $t -N "$WT_ROAM_CHAIN" >/dev/null 2>&1
        $t -F "$WT_ROAM_CHAIN" >/dev/null 2>&1
        $t -A "$WT_ROAM_CHAIN" -o rmnet+ -j DROP >/dev/null 2>&1
        $t -C FORWARD -j "$WT_ROAM_CHAIN" >/dev/null 2>&1 || $t -I FORWARD 1 -j "$WT_ROAM_CHAIN" >/dev/null 2>&1
    else
        while $t -C FORWARD -j "$WT_ROAM_CHAIN" >/dev/null 2>&1; do
            $t -D FORWARD -j "$WT_ROAM_CHAIN" >/dev/null 2>&1 || break
        done
        $t -F "$WT_ROAM_CHAIN" >/dev/null 2>&1
        $t -X "$WT_ROAM_CHAIN" >/dev/null 2>&1
    fi
}
_wt_blocked() { $WT_IPT -C FORWARD -j "$WT_ROAM_CHAIN" >/dev/null 2>&1; }
_wt_block_on=0

_wt_check_roaming() {
    local up="$1" st new checked=0
    if [ "$up" -ge "$_wt_roam_next" ]; then
        _wt_roam_next=$((up + WT_ROAM_EVERY))
        checked=1
        st=$(_wt_reg_stat)
        case "$st" in 5) new=roaming ;; 1) new=home ;; *) new="" ;; esac
        # Two readings in a row before a change counts, so one odd reply cannot block data.
        if [ -n "$new" ] && [ "$new" != "$_wt_roam_state" ]; then
            if [ "$_wt_roam_pending" = "$new" ] || [ "$_wt_roam_state" = "unknown" ]; then
                local was="$_wt_roam_state"
                _wt_roam_state="$new"; _wt_roam_pending=""; _wt_roam_since=$(date +%s)
                if [ "$new" = "roaming" ]; then
                    _wt_event "roaming" "Roaming on ${t2_carrier:-another network}" "warning"
                    [ "$_wt_roam_alert" = "true" ] && _wt_alert roaming "The modem is roaming on ${t2_carrier:-another network}.$([ "$_wt_roam_block" = "true" ] && printf ' Data for your devices is blocked until it is back home.')"
                elif [ "$was" = "roaming" ]; then
                    _wt_event "roaming" "Back on the home network" "info"
                fi
            else
                _wt_roam_pending="$new"
            fi
        elif [ "$new" = "$_wt_roam_state" ]; then
            _wt_roam_pending=""
        fi
    fi
    # Keep the block in step with the setting; re-checked with iptables only every WT_ROAM_EVERY.
    if [ "$_wt_roam_state" = "roaming" ] && [ "$_wt_roam_block" = "true" ]; then
        if [ "$_wt_block_on" = "0" ] || [ "$checked" = "1" ]; then
            _wt_blocked || _wt_block on
            _wt_block_on=1
        fi
    elif [ "$_wt_block_on" = "1" ] || [ "$checked" = "1" ]; then
        _wt_blocked && _wt_block off
        _wt_block_on=0
    fi
}

# --- Public IP -------------------------------------------------------------------
_wt_private() {
    printf '%s' "$1" | awk -F. 'NF != 4 { exit 1 }
        { a = $1 + 0; b = $2 + 0
          if (a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 100 && b >= 64 && b <= 127)) exit 0
          exit 1 }'
}

# The lookup runs in the background; the next cycles pick up its result file.
_wt_ip_fetch() {
    (
        ip=""
        for u in $WT_IP_URLS; do
            ip=$(curl -s4 --max-time 10 "$u" 2>/dev/null | tr -d ' \r\n')
            printf '%s' "$ip" | awk -F. 'NF == 4 { for (i = 1; i <= 4; i++) if ($i !~ /^[0-9]+$/ || $i + 0 > 255) exit 1; exit 0 } { exit 1 }' && break
            ip=""
        done
        printf '%s %s\n' "$(date +%s)" "$ip" | qm_replace "$WT_PUBIP.raw"
    ) >/dev/null 2>&1 &
}

_wt_check_ip() {
    local up="$1" wan="${t2_wan_ipv4:-}" ts ip cgnat prev
    [ "$_wt_ip_on" = "true" ] || return 0
    command -v curl >/dev/null 2>&1 || return 0
    if [ "${conn_internet_available:-}" = "true" ] && _wt_clock_ok \
        && { [ "$up" -ge "$_wt_ip_next" ] || [ "$wan" != "$_wt_ip_wan" ]; }; then
        _wt_ip_next=$((up + WT_IP_EVERY))
        _wt_ip_wan="$wan"
        _wt_ip_fetch
    fi
    [ -s "$WT_PUBIP.raw" ] || return 0
    read -r ts ip < "$WT_PUBIP.raw" 2>/dev/null
    [ "${ts:-0}" -gt "$_wt_ip_seen" ] 2>/dev/null || return 0
    _wt_ip_seen="$ts"
    [ -n "$ip" ] || { printf '{"checked_at":%s,"public_ipv4":null,"wan_ipv4":"%s","cgnat":null,"error":"lookup_failed"}\n' "$ts" "$wan" | qm_replace "$WT_PUBIP"; return 0; }
    cgnat=false
    { [ "$ip" != "$wan" ] || _wt_private "$wan"; } && cgnat=true
    prev="$_wt_ip_public"
    printf '{"checked_at":%s,"public_ipv4":"%s","wan_ipv4":"%s","cgnat":%s,"error":null}\n' "$ts" "$ip" "$wan" "$cgnat" | qm_replace "$WT_PUBIP"
    _wt_ip_public="$ip"
    command -v netlog_ip >/dev/null 2>&1 && netlog_ip "$ip"
    if [ -n "$prev" ] && [ "$prev" != "$ip" ]; then
        _wt_event "public_ip_changed" "Public IP changed from $prev to $ip" "info"
        _wt_alert ip_change "Your public IP address changed from $prev to $ip."
    fi
}

# --- Remote access: DDNS refresh and certificate renewal -----------------------
# Checked every 10 min; the update itself runs in the background when the target address changed or daily.
_wt_check_remote() {
    local up="$1" cfg=/etc/qmanager/ddns.json target pub
    [ "$up" -ge "$_wt_rm_next" ] || return 0
    _wt_rm_next=$((up + 600))
    if [ "$up" -ge "$_wt_rm_cert" ] && _wt_clock_ok; then
        _wt_rm_cert=$((up + 86400))
        [ -f /etc/qmanager/cert.json ] && /usr/bin/qmanager_remote_mgr cert-renew-check >/dev/null 2>&1 &
    fi
    [ -f "$cfg" ] || return 0
    [ "$(jq -r '(.enabled == true) and (.token_set == true)' "$cfg" 2>/dev/null)" = "true" ] || return 0
    [ "${conn_internet_available:-}" = "true" ] || return 0
    . /usr/lib/qmanager/ddns.sh
    pub=$(jq -r '.public_ipv4 // empty' "$WT_PUBIP" 2>/dev/null)
    target=$(ddns_target_ip "$pub")
    [ -n "$target" ] || return 0
    [ "$target" != "$_wt_rm_last" ] || [ "$up" -ge "$_wt_rm_force" ] || return 0
    _wt_rm_last="$target"; _wt_rm_force=$((up + 86400))
    ( ddns_update "$target" >/dev/null 2>&1 ) &
}

# --- Outages -----------------------------------------------------------------------
# Why the internet went: read from what the poller already knows at that moment, no AT command.
_wt_outage_cause() {
    local p="${lte_rsrp:-}" q="${lte_sinr:-}"
    [ "${network_type:-}" = "5G-SA" ] && { p="${nr_rsrp:-}"; q="${nr_sinr:-}"; }
    p=${p%%.*}; q=${q%%.*}
    case "${p#-}" in ''|*[!0-9]*) p="" ;; esac
    case "${q#-}" in ''|*[!0-9]*) q="" ;; esac
    if [ "${modem_reachable:-true}" != "true" ]; then echo modem
    elif [ "${t2_sim_inserted:-}" = "0" ]; then echo sim
    elif [ "${service_status:-}" = "searching" ]; then echo no_network
    elif [ "${service_status:-}" = "limited" ]; then echo not_registered
    elif [ -n "$p" ] && [ "$p" -le -115 ]; then echo weak_signal
    elif [ -n "$q" ] && [ "$q" -le -3 ]; then echo interference
    else echo data_session
    fi
}

_wt_check_outage() {
    local now st enb net cause
    case "${conn_internet_available:-}" in true|false) ;; *) return 0 ;; esac
    if [ -z "$_wt_net" ]; then
        # The ping daemon starts out "reachable" before its first answer: that must not end an open outage.
        [ "$conn_internet_available" = "false" ] || [ "${CQ_STREAK_SUCCESS:-0}" -ge 1 ] || return 0
        # First reading: an outage open before a poller restart or a reboot carries on.
        if [ ! -s "$WT_OPEN" ] && [ -s "$WT_OPEN_KEEP" ] && [ ! -L "$WT_OPEN_KEEP" ]; then
            head -n 1 "$WT_OPEN_KEEP" | qm_replace "$WT_OPEN"
        fi
        _wt_net="$conn_internet_available"
        [ "$_wt_net" = "true" ] && [ -s "$WT_OPEN" ] && _wt_net=false
        # Down from the first verdict on (no internet since boot) and nothing carried over: it starts now.
        [ "$_wt_net" = "false" ] && [ ! -s "$WT_OPEN" ] && _wt_net=true
    fi
    [ "$conn_internet_available" = "$_wt_net" ] && return 0
    if ! _wt_clock_ok; then
        # An outage carried over a reboot is closed once the clock is set, not dropped.
        [ "$conn_internet_available" = "true" ] && [ -s "$WT_OPEN" ] && return 0
        _wt_net="$conn_internet_available"
        return 0
    fi
    now=$(date +%s)
    if [ "$conn_internet_available" = "false" ]; then
        printf '%s %s %s %s\n' "$now" "${lte_enodeb_id:--}" "${network_type:--}" "$(_wt_outage_cause)" | qm_replace "$WT_OPEN"
        qm_replace "$WT_OPEN_KEEP" < "$WT_OPEN" 2>/dev/null
        command -v radio_events_outage_start >/dev/null 2>&1 && radio_events_outage_start "$now"
    elif [ -s "$WT_OPEN" ]; then
        read -r st enb net cause < "$WT_OPEN"
        case "$st" in ''|*[!0-9]*) ;; *)
            if [ "$now" -gt "$st" ]; then
                qm_append_line "$WT_OUTAGES" "$st $now ${enb:--} ${net:--} ${cause:--}"
                command -v radio_events_outage_end >/dev/null 2>&1 && radio_events_outage_end "$st" "$now"
            fi
            if [ ! -L "$WT_OUTAGES" ] && [ "$(wc -l < "$WT_OUTAGES" 2>/dev/null)" -gt $((WT_OUTAGE_MAX + 200)) ]; then
                tail -n "$WT_OUTAGE_MAX" "$WT_OUTAGES" | qm_replace "$WT_OUTAGES"
            fi
            ;;
        esac
        rm -f "$WT_OPEN" "$WT_OPEN_KEEP"
    fi
    _wt_net="$conn_internet_available"
}

# --- Monthly report ----------------------------------------------------------------
# wt_month_report <YYYY-MM> <rx_bytes> <tx_bytes> — the text, built from the outage log and signal history.
wt_month_report() {
    local month="$1" rx="$2" tx="$3" from to secs d0 d1 out sig
    from=$(date -d "$month-01 00:00:00" +%s 2>/dev/null) || return 1
    to=$(date -d "$(awk -v m="$month" 'BEGIN { split(m, a, "-"); y = a[1] + 0; n = a[2] + 1; if (n > 12) { n = 1; y++ } printf "%04d-%02d-01 00:00:00", y, n }')" +%s 2>/dev/null) || return 1
    secs=$((to - from))
    # Only the part inside the month counts, so an outage over midnight on the 1st is shared by both reports.
    # One still open has no end yet: it runs until now.
    out=$({ [ -s "$WT_OUTAGES" ] && cat "$WT_OUTAGES"
            [ -s "$WT_OPEN" ] && awk -v now="$(date +%s)" 'NR == 1 { print $1, now }' "$WT_OPEN"; } 2>/dev/null \
        | awk -v f="$from" -v t="$to" '
        $1 !~ /^[0-9]+$/ || $2 !~ /^[0-9]+$/ { next }
        { s = ($1 + 0 < f + 0) ? f + 0 : $1 + 0; e = ($2 + 0 > t + 0) ? t + 0 : $2 + 0 }
        e > s { n++; d = e - s; tot += d; if (d > mx) mx = d }
        END { printf "%d %d %d", n, tot, mx }')
    [ -n "$out" ] || out="0 0 0"
    d0=$((from / 86400)); d1=$(((to - 1) / 86400))
    sig=$(i=$d0; while [ "$i" -le "$d1" ]; do [ -f "$WT_HIST_DIR/d$i.csv" ] && cat "$WT_HIST_DIR/d$i.csv"; i=$((i + 1)); done 2>/dev/null \
        | awk -F, '$1 ~ /^[0-9]+$/ {
            if ($6 != "") { rs += $6; rn++ } if ($8 != "") { ss += $8; sn++ }
            if ($5 != "") { c[$5]++; cn++ } }
          END { best = ""; bn = 0; for (k in c) if (c[k] > bn) { bn = c[k]; best = k }
                printf "%s %s %s %d", (rn ? sprintf("%.0f", rs / rn) : "-"), (sn ? sprintf("%.0f", ss / sn) : "-"), (best == "" ? "-" : best), (cn ? bn * 100 / cn : 0) }')
    [ -n "$sig" ] || sig="- - - 0"
    awk -v month="$month" -v rx="$rx" -v tx="$tx" -v secs="$secs" -v o="$out" -v s="$sig" 'BEGIN {
        split(o, a, " "); split(s, b, " ")
        split("January February March April May June July August September October November December", mn, " ")
        split(month, ym, "-")
        gb = (rx + tx) / 1073741824
        avail = (secs > 0) ? 100 - a[2] * 100 / secs : 100
        printf "Monthly report for %s %s\n", mn[ym[2] + 0], ym[1]
        printf "Data: %.1f GB (down %.1f GB, up %.1f GB)\n", gb, rx / 1073741824, tx / 1073741824
        if (a[1] > 0) printf "Internet: %.2f %% available, %d outages, %d min down in total (longest %d min)\n", avail, a[1], int((a[2] + 59) / 60), int((a[3] + 59) / 60)
        else printf "Internet: no outages\n"
        if (b[1] != "-") printf "Signal: average RSRP %s dBm, SINR %s dB\n", b[1], b[2]
        if (b[3] != "-") printf "Main cell: eNB %s (%d %% of the time)\n", b[3], b[4]
    }'
}

_wt_check_month() {
    local up="$1" month rx tx prev prx ptx text urx utx
    [ "$up" -ge "$_wt_month_next" ] || return 0
    _wt_month_next=$((up + WT_MONTH_EVERY))
    _wt_clock_ok || return 0
    month=$(date +%Y-%m)
    # Not touched by the Data Used reset, which would cut the month's traffic.
    rx="${du_lifetime_rx:-${du_accumulated_rx:-0}}"; tx="${du_lifetime_tx:-${du_accumulated_tx:-0}}"
    if [ -s "$WT_MONTH" ]; then
        set -- $(jq -r '"\(.month // "") \(.rx // 0) \(.tx // 0)"' "$WT_MONTH" 2>/dev/null)
        prev="$1"; prx="${2:-0}"; ptx="${3:-0}"
    fi
    [ "$prev" = "$month" ] && return 0
    if [ -n "$prev" ]; then
        # The counter file was lost during the month: count from zero rather than go negative.
        urx=$((rx - prx)); utx=$((tx - ptx))
        [ "$urx" -ge 0 ] || urx="$rx"; [ "$utx" -ge 0 ] || utx="$tx"
        text=$(wt_month_report "$prev" "$urx" "$utx")
        [ -n "$text" ] && { _wt_event "monthly_report" "Monthly report for $prev sent" "info"; _wt_alert monthly_report "$text"; }
    fi
    printf '{"month":"%s","rx":%s,"tx":%s}\n' "$month" "$rx" "$tx" | qm_replace "$WT_MONTH"
}

_wt_write_status() {
    local blocked=false now rsince=0
    _wt_blocked && blocked=true
    now=$(date +%s)
    # The router state change is kept in uptime seconds (the clock can step at boot); shown as a date.
    [ "$_wt_rt_since" -gt 0 ] 2>/dev/null && rsince=$((now - (_wt_up_now - _wt_rt_since)))
    printf '{"updated":%s,"roaming":{"state":"%s","since":%s,"alert":%s,"block":%s,"blocked":%s},"public_ip":{"enabled":%s},"router":{"state":"%s","since":%s,"address":"%s","auto":%s}}\n' \
        "$now" "$_wt_roam_state" "${_wt_roam_since:-0}" "$_wt_roam_alert" "$_wt_roam_block" "$blocked" "$_wt_ip_on" \
        "$_wt_rt_state" "$rsince" "$_wt_rt_target" "$([ -n "$_wt_rt_addr" ] && echo false || echo true)" \
        | qm_replace "$WT_STATUS"
}

# QManager's firewall rules (web UI v4/v6, closed ports, stealth, LAN IPv6): a QCMAP re-dial
# flushes iptables, so check them every 2 minutes. `ensure` only rebuilds when a hook is missing.
_wt_check_fw() {
    [ "$1" -ge "$_wt_fw_next" ] || return 0
    _wt_fw_next=$(($1 + 120))
    [ -x "${WT_FIREWALL:-/usr/bin/qmanager_firewall}" ] && "${WT_FIREWALL:-/usr/bin/qmanager_firewall}" ensure >/dev/null 2>&1
}

# On-demand snapshots for System Settings -> Security. The CGI (www-data) drops a request flag;
# root answers on the next cycle, since iptables counters and /proc/net/nf_conntrack need root.
: "${WT_SNAP_FW_REQ:=/tmp/qmanager_netsnap_fw}"
: "${WT_SNAP_CT_REQ:=/tmp/qmanager_netsnap_ct}"
: "${WT_SNAP_FW:=/tmp/qmanager_fw_blocked.json}"
: "${WT_SNAP_CT:=/tmp/qmanager_conntrack.json}"
: "${WT_CONNTRACK:=/proc/net/nf_conntrack}"
_wt_snap_fw_up=-100; _wt_snap_ct_up=-100

# Inbound packets QManager's own chains dropped, grouped by kind and port (counters reset when
# the rules are rebuilt). ip6tables -L has an empty "opt" column, so only $1-$4 are positional.
_wt_snap_fw() {
    { "${WT_IPT:-iptables}" -w 5 -L -n -v -x 2>/dev/null
      ip6tables -w 5 -L -n -v -x 2>/dev/null; } | awk -v now="$1" '
        /^Chain / { ch = $2; chains = 1; next }
        $1 !~ /^[0-9]+$/ || ($3 != "DROP" && $3 != "REJECT") { next }
        ch == "QMANAGER_FW" || ch == "QMANAGER_WAN" { kind = "port" }
        ch == "QMANAGER_STEALTH" { kind = "ping" }
        ch == "QMANAGER_FWD6" { kind = "lan6" }
        ch != "QMANAGER_FW" && ch != "QMANAGER_WAN" && ch != "QMANAGER_STEALTH" && ch != "QMANAGER_FWD6" { next }
        {
            port = ""
            if (kind == "port" && match($0, /dpt:[0-9]+/)) port = substr($0, RSTART + 4, RLENGTH - 4)
            pr = (kind == "port") ? $4 : ""
            k = kind "|" pr "|" port
            if (!(k in pk)) { keys[++n] = k; pk[k] = 0; by[k] = 0 }
            pk[k] += $1; by[k] += $2
        }
        END {
            printf "{\"updated\":%d,\"ok\":%s,\"rows\":[", now, chains ? "true" : "false"
            for (i = 1; i <= n; i++) {
                split(keys[i], a, "|")
                printf "%s{\"kind\":\"%s\",\"proto\":\"%s\",\"port\":%s,\"packets\":%.0f,\"bytes\":%.0f}", \
                    (i > 1 ? "," : ""), a[1], a[2], (a[3] == "" ? "null" : a[3]), pk[keys[i]], by[keys[i]]
            }
            print "]}"
        }' | qm_replace "$WT_SNAP_FW"
}

# Live connections grouped by the address that opened them (LAN devices, the modem itself), with
# each one's busiest destinations. Byte counts appear only when the kernel's conntrack accounting is on.
_wt_snap_ct() {
    if [ ! -r "$WT_CONNTRACK" ]; then
        printf '{"updated":%d,"ok":false,"clients":[]}\n' "$1" | qm_replace "$WT_SNAP_CT"
        return 0
    fi
    awk '{
            pr = $3; s = ""; d = ""; dp = ""; b = 0; seen = 0
            for (i = 4; i <= NF; i++) {
                if ($i ~ /^src=/) { if (++seen > 1) continue; s = substr($i, 5) }
                else if ($i ~ /^dst=/ && d == "") d = substr($i, 5)
                else if ($i ~ /^dport=/ && dp == "") dp = substr($i, 7)
                else if ($i ~ /^bytes=/) b += substr($i, 7)
            }
            if (s == "" || d == "" || s ~ /^127\./ || s == "::1" || d ~ /^127\./ || d == "::1") next
            k = s " " d " " (dp == "" ? "-" : dp) " " pr
            c[k]++; by[k] += b
        }
        END { for (k in c) print k, c[k], by[k] }' "$WT_CONNTRACK" 2>/dev/null \
    | sort -k1,1 -k6,6nr -k5,5nr 2>/dev/null \
    | awk -v now="$1" -v acct="$(cat /proc/sys/net/netfilter/nf_conntrack_acct 2>/dev/null)" '
        function flush() {
            if (cur == "") return
            printf "%s{\"src\":\"%s\",\"connections\":%d,\"bytes\":%.0f,\"top\":[%s]}", (nc++ ? "," : ""), cur, tc, tb, top
        }
        $1 != cur { flush(); cur = $1; tc = 0; tb = 0; top = ""; nt = 0; if (nc >= 30) { cur = ""; skip = 1 } else skip = 0 }
        skip { next }
        {
            tc += $5; tb += $6
            if (nt < 15) top = top sprintf("%s{\"dst\":\"%s\",\"port\":%s,\"proto\":\"%s\",\"connections\":%d,\"bytes\":%.0f}", \
                (nt++ ? "," : ""), $2, ($3 == "-" ? "null" : $3), $4, $5, $6)
        }
        BEGIN { printf "{\"updated\":%d,\"ok\":true,\"bytes_counted\":%s,\"clients\":[", now, (acct == "1" ? "true" : "false") }
        END { flush(); print "]}" }' | qm_replace "$WT_SNAP_CT"
}

_wt_check_snap() {
    if [ -e "$WT_SNAP_FW_REQ" ] && [ $(($1 - _wt_snap_fw_up)) -ge 3 ]; then
        rm -f "$WT_SNAP_FW_REQ" 2>/dev/null; _wt_snap_fw_up="$1"
        _wt_snap_fw "$1"
    fi
    if [ -e "$WT_SNAP_CT_REQ" ] && [ $(($1 - _wt_snap_ct_up)) -ge 3 ]; then
        rm -f "$WT_SNAP_CT_REQ" 2>/dev/null; _wt_snap_ct_up="$1"
        _wt_snap_ct "$1"
    fi
}

# IP Passthrough hands the carrier IPv4 to the router behind the modem. When the carrier gives a new
# one (re-dial, modem reboot) the router keeps the old lease and loses the internet until it renews,
# so the Ethernet link is bounced (20 s after the change, at least 60 s apart) to make it ask. The
# router is then asked by ARP whether it holds the address; silence bounces the link again, twice at most.
# In IP Passthrough the LAN bridge carries an address next to the carrier IP, so a change there means
# the carrier IP changed. One `ip` call every 20 s; a change asks the poller to re-read the WAN IP now.
_wt_ippt_lan_watch() {
    local sig
    [ "$1" -ge "$_wt_lan_next" ] || return 0
    _wt_lan_next=$(($1 + 20))
    sig=$(ip -4 -o addr show dev "$WT_LAN_IF" 2>/dev/null)
    [ -n "$sig" ] || return 0
    if [ -n "$_wt_lan_sig" ] && [ "$sig" != "$_wt_lan_sig" ]; then
        [ -L "$WT_T2_FLAG" ] || : > "$WT_T2_FLAG" 2>/dev/null
    fi
    _wt_lan_sig="$sig"
}

_wt_log() { command -v log_info >/dev/null 2>&1 && log_info "IP Passthrough: $1"; return 0; }

# Background: the link stays down ~3 s and the poller must not wait for it.
_wt_ippt_bounce() {
    ( ip link set "$WT_ETH_IF" down 2>/dev/null; sleep 3; ip link set "$WT_ETH_IF" up 2>/dev/null ) >/dev/null 2>&1 &
}

# Did the router take the address? <now> <carrier ip>. The ARP answer is read on a later cycle.
_wt_ippt_verify() {
    local a="" res="" car=""
    if [ "$_wt_iv_read" -gt 0 ]; then
        [ "$1" -ge "$_wt_iv_read" ] || return 0
        _wt_iv_read=0
        [ -L "$WT_IPPT_PROBE" ] || read -r a res < "$WT_IPPT_PROBE" 2>/dev/null
        rm -f "$WT_IPPT_PROBE" 2>/dev/null
        # No result, or one for an older address, is not a verdict.
        [ "$a" = "$2" ] || return 0
        if [ "$res" = ok ]; then _wt_log "the router holds $2"; return 0; fi
        if [ "$_wt_iv_tries" -ge 2 ]; then
            _wt_log "the router still does not answer on $2 after 3 link restarts"
            _wt_event "router_down" "The router did not take the new carrier address $2 after 3 tries; restart it or its WAN port" "warning"
            return 0
        fi
        _wt_iv_tries=$((_wt_iv_tries + 1))
        _wt_log "no answer on $2, restarting the Ethernet link again ($_wt_iv_tries of 2)"
        _wt_ippt_last_renew="$1"; _wt_rt_fails=0; _wt_rt_hold=$(($1 + 180))
        _wt_ippt_bounce
        _wt_iv_at=$(($1 + 60 * (_wt_iv_tries + 1)))
        return 0
    fi
    [ "$_wt_iv_at" -gt 0 ] && [ "$1" -ge "$_wt_iv_at" ] || return 0
    _wt_iv_at=0
    # Only ARP proves it (a router firewall drops ping). A dead link renews by itself when it returns.
    command -v arping >/dev/null 2>&1 || return 0
    { read -r car < "/sys/class/net/$WT_ETH_IF/carrier"; } 2>/dev/null
    [ "${car:-1}" = 1 ] || return 0
    rm -f "$WT_IPPT_PROBE" 2>/dev/null
    (
        if arping -c 3 -w 4 -I "$WT_LAN_IF" "$2" >/dev/null 2>&1; then res=ok; else res=fail; fi
        printf '%s %s\n' "$2" "$res" | qm_replace "$WT_IPPT_PROBE"
    ) >/dev/null 2>&1 &
    _wt_iv_read=$(($1 + 8))
}

_wt_check_ippt() {
    local ip="${t2_wan_ipv4:-}" last=""
    [ "$_wt_ippt_on" = "true" ] && [ "${boot_ippt_mode:-}" = "eth" ] || return 0
    _wt_ippt_lan_watch "$1"
    case "$ip" in ''|0.0.0.0|*[!0-9.]*) return 0 ;; esac
    if [ -z "$_wt_ippt_ip" ]; then
        # First reading since the poller started: compare with the address before the restart.
        # After a modem boot the router may hold an early lease, so renew once even if the IP is the same.
        local up=900
        read -r up _ < /proc/uptime 2>/dev/null; up=${up%%.*}
        [ -f "$WT_IPPT_LAST" ] && read -r last < "$WT_IPPT_LAST" 2>/dev/null
        _wt_ippt_ip="$ip"
        [ "$last" = "$ip" ] || printf '%s\n' "$ip" | qm_replace "$WT_IPPT_LAST"
        if [ "${up:-900}" -ge 900 ]; then
            [ "$last" = "$ip" ] && return 0
            [ -n "$last" ] || return 0
        fi
        _wt_ippt_due=$(($1 + 20)); _wt_rt_fails=0; _wt_rt_hold=$(($1 + 180))
    elif [ "$ip" != "$_wt_ippt_ip" ]; then
        last="$_wt_ippt_ip"; _wt_ippt_ip="$ip"
        printf '%s\n' "$ip" | qm_replace "$WT_IPPT_LAST"
        # The router needs time to take the new address: its probe failures start from zero.
        _wt_ippt_due=$(($1 + 20)); _wt_rt_fails=0; _wt_rt_hold=$(($1 + 180))
    fi
    if [ "$_wt_ippt_due" = 0 ]; then _wt_ippt_verify "$1" "$ip"; return 0; fi
    [ "$1" -ge "$_wt_ippt_due" ] || return 0
    # A second change soon after the first (common while the modem settles after boot) waits a minute.
    if [ $(($1 - _wt_ippt_last_renew)) -lt 60 ]; then
        _wt_ippt_due=$((_wt_ippt_last_renew + 60))
        return 0
    fi
    _wt_ippt_due=0
    _wt_ippt_last_renew="$1"
    # IP rotation already restarted (or is restarting) the link for this very address: do not bounce it
    # twice. The event and the alert below still go out.
    local _rn="" _skip=0
    if [ -f "$WT_IPROT_RENEWED" ] && [ ! -L "$WT_IPROT_RENEWED" ]; then
        read -r _rn < "$WT_IPROT_RENEWED" 2>/dev/null
        rm -f "$WT_IPROT_RENEWED" 2>/dev/null
        [ "$_rn" = "$ip" ] && _skip=1
    fi
    _wt_iv_tries=0; _wt_iv_read=0; _wt_iv_at=$(($1 + 60))
    _wt_log "carrier address $ip, restarting the Ethernet link (skipped: $_skip)"
    [ "$_skip" = 1 ] || _wt_ippt_bounce
    _wt_event "public_ip_changed" "Carrier IP changed to $ip; the Ethernet link was restarted so the router in IP Passthrough takes the new address" "info"
    _wt_alert ip_change "The carrier IP changed to $ip. The router behind the modem was told to renew its address; if it has no internet, restart it."
}

_wt_ipv4() {
    case "$1" in ''|*[!0-9.]*|*..*|.*|*.) return 1 ;; esac
    printf '%s' "$1" | awk -F. 'NF == 4 { for (i = 1; i <= 4; i++) if ($i + 0 > 255) exit 1; exit 0 } { exit 1 }'
}

# Router behind the modem: one ping (or ARP, which a router firewall cannot drop) every minute, in
# the background. Three misses in a row (~3 min) is "not responding"; one answer is "back". The
# address is the setting, else the carrier IP in IP Passthrough, else the only neighbour on the LAN.
_wt_router_probe() {
    (
        t="$1"
        if [ -z "$t" ]; then
            t=$(ip -4 neigh show dev "$WT_LAN_IF" 2>/dev/null | awk '/lladdr/ && $1 !~ /^169\.254\./ { n++; a = $1 } END { if (n == 1) print a }')
        fi
        if [ -z "$t" ]; then r=none
        # ARP first: a router answers it even when its firewall drops ping on that address.
        elif command -v arping >/dev/null 2>&1 && arping -c 1 -w 2 -I "$WT_LAN_IF" "$t" >/dev/null 2>&1; then r=ok
        elif ping -c 1 -W 2 -I "$WT_LAN_IF" "$t" >/dev/null 2>&1; then r=ok
        else r=fail
        fi
        # Uptime in hundredths: two results are never stamped the same.
        read -r u _x < /proc/uptime
        printf '%s %s %s\n' "$(printf '%s' "$u" | tr -d .)" "${t:--}" "$r" | qm_replace "$WT_ROUTER_RAW"
    ) >/dev/null 2>&1 &
}

_wt_check_router() {
    local ts tgt r prev changed=0
    if [ "$_wt_rt_on" != "true" ]; then
        [ "$_wt_rt_state" = "off" ] || { _wt_rt_state=off; _wt_write_status; }
        return 0
    fi
    if [ -s "$WT_ROUTER_RAW" ] && read -r ts tgt r < "$WT_ROUTER_RAW" 2>/dev/null \
        && [ "${ts:-0}" -gt "$_wt_rt_seen" ] 2>/dev/null; then
        _wt_rt_seen="$ts"
        [ "$tgt" = "-" ] && tgt=""
        [ "$tgt" != "$_wt_rt_target" ] && { _wt_rt_target="$tgt"; changed=1; }
        prev="$_wt_rt_state"
        case "$r" in
            ok)
                _wt_rt_fails=0
                if [ "$prev" != "up" ]; then
                    _wt_rt_state=up; _wt_rt_since="$1"; changed=1
                    if [ "$prev" = "down" ]; then
                        _wt_event "router_up" "The router behind the modem ($tgt) responds again" "info"
                        _wt_alert router "The router behind the modem ($tgt) responds again."
                    fi
                fi
                ;;
            fail)
                # Probed an address that is no longer the carrier IP, or the IP has just changed: not a verdict.
                if [ -z "$_wt_rt_addr" ] && [ "${boot_ippt_mode:-}" = "eth" ]; then
                    if [ "$tgt" != "${t2_wan_ipv4:-}" ] || [ "$1" -lt "$_wt_rt_hold" ]; then
                        r=skip
                    elif [ "$_wt_rt_fails" = 0 ]; then
                        # First miss: the carrier IP may have changed unnoticed; have the poller re-read it.
                        [ -L "$WT_T2_FLAG" ] || : > "$WT_T2_FLAG" 2>/dev/null
                    fi
                fi
                [ "$r" = skip ] || _wt_rt_fails=$((_wt_rt_fails + 1))
                # Right after boot the router may still be starting: no verdict in the first 5 minutes.
                if [ "$_wt_rt_fails" -ge "$WT_ROUTER_FAILS" ] && [ "$prev" != "down" ] && [ "$1" -ge "$WT_ROUTER_GRACE" ]; then
                    _wt_rt_state=down; _wt_rt_since="$1"; changed=1
                    _wt_event "router_down" "The router behind the modem ($tgt) has not responded for 3 minutes" "warning"
                    _wt_alert router "The router behind the modem ($tgt) is not responding. Devices on your network have no internet until it is back; check its power and cable, or restart it."
                fi
                ;;
            *)
                [ "$prev" = "unknown" ] || { _wt_rt_state=unknown; changed=1; }
                ;;
        esac
    fi
    [ "$changed" = 1 ] && _wt_write_status
    [ "$1" -ge "$_wt_rt_next" ] || return 0
    _wt_rt_next=$(($1 + WT_ROUTER_EVERY))
    tgt="$_wt_rt_addr"
    if [ -z "$tgt" ] && [ "${boot_ippt_mode:-}" = "eth" ]; then
        _wt_ipv4 "${t2_wan_ipv4:-}" && tgt="$t2_wan_ipv4"
    fi
    _wt_router_probe "$tgt"
}

watch_check() {
    local up before
    if [ "$_wt_loaded" != "1" ] || [ -f "$WT_RELOAD_FLAG" ]; then
        rm -f "$WT_RELOAD_FLAG" 2>/dev/null
        wt_load_config
        _wt_roam_next=0; _wt_ip_next=0; _wt_rm_next=0; _wt_rm_last=""
    fi
    # Builtin read: watch_check runs every poll cycle and must not fork.
    read -r up before < /proc/uptime 2>/dev/null || return 0
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    command -v jq >/dev/null 2>&1 || return 0
    before="$_wt_roam_state"
    _wt_check_outage
    _wt_check_sim "$up"
    [ "${modem_reachable:-true}" = "true" ] && _wt_check_roaming "$up"
    _wt_check_ip "$up"
    _wt_check_remote "$up"
    _wt_check_month "$up"
    _wt_check_fw "$up"
    _wt_check_snap "$up"
    _wt_check_ippt "$up"
    _wt_up_now="$up"
    _wt_check_router "$up"
    if [ "$before" != "$_wt_roam_state" ] || [ ! -f "$WT_STATUS" ] || [ $((${cycle_count:-0} % 60)) -eq 0 ]; then
        _wt_write_status
    fi
}
