#!/bin/sh
# honeypot.sh — cellular-side honeypot: config, port plan, QMANAGER_HP* rules, ban list, hit records and the
# poller tick (honeypot_tick). Shared by the root helper, the handler, qmanager_firewall and the CGI.
# See docs/reference/honeypot.md.

[ -n "${_HP_LOADED:-}" ] && return 0
_HP_LOADED=1

: "${HP_CONFIG:=/etc/qmanager/honeypot.json}"
: "${HP_FLAG:=/etc/qmanager/honeypot_on}"
: "${HP_WAN_CONF:=/etc/qmanager/wan_block.conf}"
: "${HP_DIR:=/usrdata/qmanager}"
: "${HP_LOG:=$HP_DIR/honeypot.log}"
: "${HP_STATS:=$HP_DIR/honeypot_stats.json}"
: "${HP_BANS:=$HP_DIR/honeypot_bans.json}"
: "${HP_RUN:=/tmp/qmanager_honeypot}"
: "${HP_PID:=/tmp/qmanager_honeypot.pid}"
: "${HP_STATE:=/tmp/qmanager_honeypot.json}"
: "${HP_PORTS:=/tmp/qmanager_honeypot_ports}"
: "${HP_V6:=/tmp/qmanager_honeypot_v6}"
: "${HP_HITS:=/tmp/qmanager_honeypot_hits}"
: "${HP_ALERTS:=/tmp/qmanager_honeypot_alerts}"
: "${HP_FAIL:=/tmp/qmanager_honeypot_fail}"
: "${HP_RELOAD:=/tmp/qmanager_honeypot_reload}"
: "${HP_LOCK:=/run/qmanager_honeypot.lock}"
: "${HP_DLOCK:=/run/qmanager_honeypot_data.lock}"
: "${HP_UPTIME:=/proc/uptime}"
: "${HP_BIN:=/usr/bin/qmanager_honeypot}"
: "${HP_HANDLER:=/usr/lib/qmanager/honeypot_handler.sh}"
: "${HP_WAN:=rmnet+}"
: "${HP_GATE:=10}"
: "${HP_ALERT_EVERY:=3600}"
HP_LPBASE=22000
HP_MAXPORTS=8
: "${HP_MAXCONN:=4}"
: "${HP_TIMEOUT:=20}"
HP_LOG_MAX=2000
HP_BAN_MAX=256

_hp_next=0; _hp_cfg_next=0; _hp_loaded=0; _hp_en=0; _hp_start_next=0; _hp_stop_next=0; _hp_alert_next=0

# _hp_write <dest> — stdin replaces <dest> atomically, mode 0644.
_hp_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

# hp_locked <lockfile> <cmd...> — runs the command with the lock held (up to 30 s wait; no flock = no lock).
hp_locked() {
    local lf="$1"
    shift
    if ! command -v flock >/dev/null 2>&1 || [ ! -d "${lf%/*}" ]; then
        "$@"
        return
    fi
    (
        n=0
        while ! flock -x -n 9; do
            n=$((n + 1))
            [ "$n" -ge 30 ] && break
            sleep 1
        done
        "$@"
    ) 9>"$lf"
}

# hp_dlocked <cmd...> — the same with the data lock, blocking: the handler's 20 s watchdog bounds the wait.
hp_dlocked() {
    if ! command -v flock >/dev/null 2>&1 || [ ! -d "${HP_DLOCK%/*}" ]; then
        "$@"
        return
    fi
    (
        flock -x 9
        "$@"
    ) 9>"$HP_DLOCK"
}

# --- Config -------------------------------------------------------------------------------

# Normalised config as one JSON line. Missing file = off with the default ports.
hp_config() {
    local c=""
    [ -f "$HP_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        ports: (if (.ports | type) == "array"
                then ([.ports[] | select(type == "number" and . == floor and . >= 1 and . <= 9999)] | unique | .[0:8])
                else [22, 23, 2323, 8080] end),
        autoban: (.autoban != false),
        ban_after: (.ban_after | if type == "number" and . >= 1 and . <= 100 and . == floor then . else 3 end)
    }' "$HP_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"ports":[22,23,2323,8080],"autoban":true,"ban_after":3}'
    printf '%s\n' "$c"
}

# Protocol the handler speaks on a public port.
hp_proto() {
    case "$1" in
        22|2222) printf 'ssh' ;;
        23|2323) printf 'telnet' ;;
        80|8000|8080|8081|8888) printf 'http' ;;
        *) printf 'tcp' ;;
    esac
}

# --- Validation ---------------------------------------------------------------------------

# hp_valid_ip <addr> — dotted quad, or a plain IPv6 text form.
hp_valid_ip() {
    case "$1" in
        ''|*[!0-9a-fA-F:.]*) return 1 ;;
        *:*) [ "${#1}" -le 45 ] && return 0; return 1 ;;
    esac
    awk -v ip="$1" 'BEGIN {
        n = split(ip, a, ".")
        if (n != 4) exit 1
        for (i = 1; i <= 4; i++) if (a[i] !~ /^[0-9][0-9]?[0-9]?$/ || a[i] + 0 > 255) exit 1
        exit 0 }'
}

# hp_ban_safe <addr> — never ban loopback, link-local, multicast, unspecified or this modem's own addresses.
hp_ban_safe() {
    case "$1" in
        0.*|127.*|169.254.*|22[4-9].*|2[3-5][0-9].*) return 1 ;;
        ::|::1|[fF][eE][89aAbB]*|[fF][fF]*) return 1 ;;
    esac
    if command -v ip >/dev/null 2>&1; then
        ip -o addr show 2>/dev/null | awk -v a="$1" '{ split($4, x, "/"); if (x[1] == a) f = 1 } END { exit !f }' && return 1
        ip route show default 2>/dev/null | awk -v a="$1" '{ for (i = 1; i < NF; i++) if ($i == "via" && $(i + 1) == a) f = 1 } END { exit !f }' && return 1
    fi
    return 0
}

# --- Port plan ----------------------------------------------------------------------------

_hp_web_ports() {
    local w="80 443"
    if [ -f /usr/lib/qmanager/web_port.sh ]; then
        w=$( . /usr/lib/qmanager/web_port.sh 2>/dev/null; wp_fw_ports 2>/dev/null )
        [ -n "$w" ] || w="80 443"
    fi
    printf '%s' "$w"
}

_hp_wan_blocked() {
    [ -f "$HP_WAN_CONF" ] || return 1
    awk -v p="$1" '$1 == "tcp" && $2 == p { f = 1 } END { exit !f }' "$HP_WAN_CONF" 2>/dev/null
}

# True when another rule already redirects or forwards this port (a user port forward must keep working).
_hp_nat_taken() {
    iptables -w 5 -t nat -S PREROUTING 2>/dev/null | awk -v p="$1" '
        /-j (DNAT|REDIRECT)/ && !/QMANAGER_HP/ { for (i = 1; i < NF; i++) if ($i == "--dport" && $(i + 1) == p) f = 1 }
        END { exit !f }'
}

# hp_plan — sets _hp_ok ("P LP proto" lines) and _hp_skip ("P reason" lines) from the config.
hp_plan() {
    local p web nl='
'
    _hp_ok=""; _hp_skip=""
    web=" $(_hp_web_ports) "
    for p in $(hp_config | jq -r '.ports[]' 2>/dev/null); do
        if _hp_wan_blocked "$p"; then
            _hp_skip="${_hp_skip}${p} wan_blocked${nl}"
        elif case "$web" in *" $p "*) true ;; *) false ;; esac; then
            _hp_skip="${_hp_skip}${p} web_ui${nl}"
        elif _hp_nat_taken "$p"; then
            _hp_skip="${_hp_skip}${p} forwarded${nl}"
        else
            _hp_ok="${_hp_ok}${p} $((HP_LPBASE + p)) $(hp_proto "$p")${nl}"
        fi
    done
}

# hp_listening <local port> [6] — a TCP listener on the port in /proc/net/tcp (tcp6 with 6).
hp_listening() {
    local f=/proc/net/tcp
    [ "${2:-}" = 6 ] && f=/proc/net/tcp6
    awk -v h="$(printf '%04X' "$1")" '$4 == "0A" { n = split($2, a, ":"); if (toupper(a[n]) == h) f = 1 } END { exit !f }' "$f" 2>/dev/null
}

# --- iptables -----------------------------------------------------------------------------

_hp_rules_off_tool() {
    local t="$1" c
    while "$t" -w 5 -t nat -C PREROUTING -i "$HP_WAN" -j QMANAGER_HP 2>/dev/null; do
        "$t" -w 5 -t nat -D PREROUTING -i "$HP_WAN" -j QMANAGER_HP 2>/dev/null || break
    done
    "$t" -w 5 -t nat -F QMANAGER_HP 2>/dev/null; "$t" -w 5 -t nat -X QMANAGER_HP 2>/dev/null
    while "$t" -w 5 -C INPUT -j QMANAGER_HP_IN 2>/dev/null; do
        "$t" -w 5 -D INPUT -j QMANAGER_HP_IN 2>/dev/null || break
    done
    for c in QMANAGER_HP_IN QMANAGER_HP_BAN; do
        "$t" -w 5 -F "$c" 2>/dev/null; "$t" -w 5 -X "$c" 2>/dev/null
    done
    return 0
}

# One address family: chains are built first and hooked last, so a partial build never leaves a live hook.
_hp_rules_on_tool() {
    local t="$1" p lp proto v6 ip
    _hp_rules_off_tool "$t"
    "$t" -w 5 -t nat -N QMANAGER_HP 2>/dev/null || return 1
    "$t" -w 5 -N QMANAGER_HP_IN || return 1
    "$t" -w 5 -N QMANAGER_HP_BAN || return 1
    "$t" -w 5 -A QMANAGER_HP_IN -i "$HP_WAN" -j QMANAGER_HP_BAN || return 1
    while read -r p lp proto v6; do
        [ -n "$lp" ] || continue
        [ "$t" = ip6tables ] && [ "$v6" != 6 ] && continue
        "$t" -w 5 -t nat -A QMANAGER_HP -p tcp --dport "$p" -j REDIRECT --to-ports "$lp" || return 1
        "$t" -w 5 -A QMANAGER_HP_IN -p tcp --dport "$lp" -i lo -j ACCEPT || return 1
        # Only connections that came in through the redirect reach the listener; a direct hit on the high port is dropped.
        "$t" -w 5 -A QMANAGER_HP_IN -p tcp --dport "$lp" -i "$HP_WAN" -m conntrack --ctstate DNAT -j ACCEPT 2>/dev/null \
            || "$t" -w 5 -A QMANAGER_HP_IN -p tcp --dport "$lp" -i "$HP_WAN" -j ACCEPT || return 1
        "$t" -w 5 -A QMANAGER_HP_IN -p tcp --dport "$lp" -j DROP || return 1
    done < "$HP_PORTS"
    for ip in $(jq -r '.[].ip' "$HP_BANS" 2>/dev/null); do
        case "$ip" in *:*) [ "$t" = ip6tables ] || continue ;; *) [ "$t" = iptables ] || continue ;; esac
        "$t" -w 5 -A QMANAGER_HP_BAN -s "$ip" -j DROP 2>/dev/null
    done
    "$t" -w 5 -t nat -I PREROUTING 1 -i "$HP_WAN" -j QMANAGER_HP || return 1
    "$t" -w 5 -I INPUT 1 -j QMANAGER_HP_IN || return 1
    return 0
}

hp_rules_off() {
    _hp_rules_off_tool iptables
    command -v ip6tables >/dev/null 2>&1 && _hp_rules_off_tool ip6tables
    rm -f "$HP_V6"
    return 0
}

# hp_rules_on — rules for the listeners listed in $HP_PORTS. Prints "v6" when the IPv6 set was built too.
hp_rules_on() {
    local v6=no
    [ -s "$HP_PORTS" ] || { hp_rules_off; return 0; }
    _hp_rules_on_tool iptables || { _hp_rules_off_tool iptables; return 1; }
    if command -v ip6tables >/dev/null 2>&1; then
        if awk '$4 == 6 { f = 1 } END { exit !f }' "$HP_PORTS" && _hp_rules_on_tool ip6tables; then
            v6=yes
        else
            _hp_rules_off_tool ip6tables
        fi
    fi
    # hp_rules_check reads this: without ip6tables nat the IPv6 set can never be built.
    printf '%s\n' "$v6" | _hp_write "$HP_V6"
    printf '%s' "$v6"
    return 0
}

# True when an IPv6 set should be live: a listener takes IPv6 and the last build did not find it impossible.
_hp_v6_wanted() {
    [ "$(cat "$HP_V6" 2>/dev/null)" = no ] && return 1
    awk '$4 == 6 { f = 1 } END { exit !f }' "$HP_PORTS"
}

# hp_rules_check — 0 when the hooks match what should be there (flag and listeners), 1 otherwise.
hp_rules_check() {
    local want=0 t
    [ -f "$HP_FLAG" ] && [ -s "$HP_PORTS" ] && want=1
    for t in iptables ip6tables; do
        command -v "$t" >/dev/null 2>&1 || continue
        if [ "$t" = ip6tables ] && { [ "$want" = 0 ] || ! _hp_v6_wanted; }; then
            # No IPv6 listener or no ip6tables nat: the hooks must not exist.
            "$t" -w 5 -t nat -C PREROUTING -i "$HP_WAN" -j QMANAGER_HP 2>/dev/null && return 1
            continue
        fi
        if [ "$want" = 1 ]; then
            "$t" -w 5 -t nat -C PREROUTING -i "$HP_WAN" -j QMANAGER_HP 2>/dev/null || return 1
            "$t" -w 5 -C INPUT -j QMANAGER_HP_IN 2>/dev/null || return 1
        else
            "$t" -w 5 -t nat -C PREROUTING -i "$HP_WAN" -j QMANAGER_HP 2>/dev/null && return 1
            "$t" -w 5 -C INPUT -j QMANAGER_HP_IN 2>/dev/null && return 1
        fi
    done
    return 0
}

# --- Ban list, hit records ---------------------------------------------------------------

_hp_bans_read() {
    local b
    b=$(jq -c 'if type == "array" then . else [] end' "$HP_BANS" 2>/dev/null)
    printf '%s\n' "${b:-[]}"
}

_hp_tool_for() {
    case "$1" in *:*) printf 'ip6tables' ;; *) printf 'iptables' ;; esac
}

_hp_ban_add_locked() {
    local ip="$1" port="$2" cur new old t
    cur=$(_hp_bans_read)
    printf '%s' "$cur" | jq -e --arg ip "$ip" 'any(.[]; .ip == $ip)' >/dev/null 2>&1 && return 1
    new=$(printf '%s' "$cur" | jq -c --arg ip "$ip" --argjson t "$(date +%s)" --argjson p "$port" '. + [{ip: $ip, t: $t, port: $p}]' 2>/dev/null) || return 1
    [ -n "$new" ] || return 1
    old=$(printf '%s' "$new" | jq -r --argjson m "$HP_BAN_MAX" 'if length > $m then .[0].ip else empty end' 2>/dev/null)
    printf '%s' "$new" | jq -c --argjson m "$HP_BAN_MAX" '.[-$m:]' | _hp_write "$HP_BANS" || return 1
    t=$(_hp_tool_for "$ip")
    "$t" -w 5 -A QMANAGER_HP_BAN -s "$ip" -j DROP 2>/dev/null
    if [ -n "$old" ]; then
        t=$(_hp_tool_for "$old")
        "$t" -w 5 -D QMANAGER_HP_BAN -s "$old" -j DROP 2>/dev/null
    fi
    return 0
}

# hp_ban_add <addr> <port> — appends to the ban list and the chain. rc 1 when refused or already banned.
hp_ban_add() {
    hp_valid_ip "$1" && hp_ban_safe "$1" || return 1
    hp_dlocked _hp_ban_add_locked "$1" "$2"
}

_hp_ban_del_locked() {
    local ip="$1" t
    _hp_bans_read | jq -c --arg ip "$ip" 'map(select(.ip != $ip))' | _hp_write "$HP_BANS" || return 1
    t=$(_hp_tool_for "$ip")
    while "$t" -w 5 -C QMANAGER_HP_BAN -s "$ip" -j DROP 2>/dev/null; do
        "$t" -w 5 -D QMANAGER_HP_BAN -s "$ip" -j DROP 2>/dev/null || break
    done
    if [ -f "$HP_HITS" ]; then
        awk -v ip="$ip" '$2 != ip' "$HP_HITS" 2>/dev/null | _hp_write "$HP_HITS" || : > "$HP_HITS"
    fi
    return 0
}

hp_ban_del() {
    hp_valid_ip "$1" || return 1
    hp_dlocked _hp_ban_del_locked "$1"
}

# hp_hit_count <addr> — connections from the address in the last 24 h.
hp_hit_count() {
    awk -v ip="$1" -v since="$(( $(date +%s) - 86400 ))" '$2 == ip && $1 >= since { n++ } END { print n + 0 }' "$HP_HITS" 2>/dev/null
}

_hp_hit_add_locked() {
    printf '%s %s\n' "$(date +%s)" "$1" >> "$HP_HITS" 2>/dev/null
    if [ "$(wc -l < "$HP_HITS" 2>/dev/null)" -gt 4000 ]; then
        tail -n 3000 "$HP_HITS" | _hp_write "$HP_HITS"
    fi
    return 0
}

hp_hit_add() { hp_dlocked _hp_hit_add_locked "$1"; }

# _hp_record_locked <t> <src> <port> <proto> <user> <pass> <banner> <path> <ua> — one log line and the stats.
_hp_record_locked() {
    local line st
    line=$(jq -n -c --argjson t "$1" --arg src "$2" --argjson port "$3" --arg proto "$4" --arg user "$5" --arg pass "$6" \
        --arg banner "$7" --arg path "$8" --arg ua "$9" \
        'def n: if . == "" then null else . end;
         {t: $t, src: $src, port: $port, proto: $proto, user: ($user | n), pass: ($pass | n), banner: ($banner | n), path: ($path | n), ua: ($ua | n)}' 2>/dev/null)
    [ -n "$line" ] || return 1
    [ -L "$HP_LOG" ] && rm -f "$HP_LOG"
    printf '%s\n' "$line" >> "$HP_LOG" 2>/dev/null || return 1
    if [ "$(wc -l < "$HP_LOG" 2>/dev/null)" -gt "$HP_LOG_MAX" ]; then
        tail -n "$HP_LOG_MAX" "$HP_LOG" | _hp_write "$HP_LOG"
    fi
    st=$(cat "$HP_STATS" 2>/dev/null)
    [ -n "$st" ] || st='{}'
    printf '%s' "$st" | jq -c --argjson t "$1" --arg ip "$2" --arg port "$3" --arg u "$5" --arg p "$6" '
        def top: if length > 400 then (to_entries | sort_by(-.value) | .[0:300] | from_entries) else . end;
        (if type == "object" then . else {} end)
        | .total = ((.total // 0) + 1) | .last = $t
        | .first = (if .first == null then $t else .first end)
        | .unique_sources = ((.unique_sources // 0) + (if .sources[$ip] == null then 1 else 0 end))
        | .sources[$ip] = ((.sources[$ip] // 0) + 1)
        | .ports[$port] = ((.ports[$port] // 0) + 1)
        | (if $u != "" then .users[$u] = ((.users[$u] // 0) + 1) else . end)
        | (if $p != "" then .passwords[$p] = ((.passwords[$p] // 0) + 1) else . end)
        | .sources |= top | .users |= top | .passwords |= top' 2>/dev/null | _hp_write "$HP_STATS"
    return 0
}

hp_record() { hp_dlocked _hp_record_locked "$@"; }

_hp_stat_ban_locked() {
    local st
    st=$(cat "$HP_STATS" 2>/dev/null)
    [ -n "$st" ] || st='{}'
    printf '%s' "$st" | jq -c '(if type == "object" then . else {} end) | .bans = ((.bans // 0) + 1)' 2>/dev/null | _hp_write "$HP_STATS"
}

hp_stat_ban() { hp_dlocked _hp_stat_ban_locked; }

# --- Events and alerts -------------------------------------------------------------------

_hp_alert() {
    local ch
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send honeypot "$ch" && _ae_dispatch "$ch" honeypot "$1"
    done
    return 0
}

# One summary alert per HP_ALERT_EVERY s for the sources banned since the last one.
_hp_drain_alerts() {
    local up="$1" n=0 ips="" ip port hits first="" fp msg
    [ -s "$HP_ALERTS" ] || return 0
    [ "$up" -ge "$_hp_alert_next" ] || return 0
    while IFS='|' read -r ip port hits; do
        [ -n "$ip" ] || continue
        n=$((n + 1))
        [ "$n" -eq 1 ] && { first="$ip"; fp="$port"; }
        [ "$n" -le 5 ] && ips="${ips:+$ips, }$ip"
    done < "$HP_ALERTS"
    rm -f "$HP_ALERTS"
    [ "$n" -gt 0 ] || return 0
    if [ "$n" -eq 1 ]; then
        msg="Honeypot: blocked $first after repeated connection attempts on port $fp."
    else
        msg="Honeypot: blocked $n new sources ($ips$([ "$n" -gt 5 ] && printf ', ...'))."
    fi
    _hp_alert_next=$((up + HP_ALERT_EVERY))
    _hp_alert "$msg"
}

# --- Tick ---------------------------------------------------------------------------------

_hp_load() {
    local v
    v=$(hp_config | jq -r '.enabled' 2>/dev/null)
    _hp_en=0
    [ "$v" = true ] && _hp_en=1
    _hp_loaded=1
}

# Called by the poller every cycle: builtins only until the HP_GATE gate opens.
honeypot_tick() {
    local up rest pid="" r
    read -r up rest < "$HP_UPTIME" 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_hp_next" ] || return 0
    _hp_next=$((up + HP_GATE))
    if [ "$_hp_loaded" != 1 ] || [ "$up" -ge "$_hp_cfg_next" ] || [ -e "$HP_RELOAD" ]; then
        [ -e "$HP_RELOAD" ] && rm -f "$HP_RELOAD" 2>/dev/null
        _hp_cfg_next=$((up + 60))
        _hp_load
    fi
    read -r pid rest 2>/dev/null < "$HP_PID"
    case "$pid" in ''|*[!0-9]*) pid="" ;; esac
    if [ "$_hp_en" = 1 ]; then
        _hp_drain_alerts "$up"
        if [ -n "$pid" ] && [ -d "/proc/$pid" ]; then return 0; fi
        [ "$up" -ge "$_hp_start_next" ] || return 0
        r=60
        [ -e "$HP_FAIL" ] && r=600
        _hp_start_next=$((up + r))
        [ -x "$HP_BIN" ] || return 0
        ( setsid "$HP_BIN" start </dev/null >/dev/null 2>&1 & )
    else
        rm -f "$HP_ALERTS" 2>/dev/null
        if [ -f "$HP_FLAG" ] || { [ -n "$pid" ] && [ -d "/proc/$pid" ]; }; then
            [ "$up" -ge "$_hp_stop_next" ] || return 0
            _hp_stop_next=$((up + 60))
            [ -x "$HP_BIN" ] || return 0
            ( setsid "$HP_BIN" stop </dev/null >/dev/null 2>&1 & )
        fi
    fi
    return 0
}
