#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# throttle_check.sh — "Is my line slowed?" on Monitoring > Diagnostics. The open page measures; this CGI refuses
# while something else uses the line, hands out video server addresses, adds what the modem knows and keeps
# the last 10 results. It stores measurements only: the verdict is worked out in lib/throttle-check.ts.
#   GET                      {history}
#   POST start               {id, targets, context}
#   POST save {id, runs, …}  {entry}
#   POST cancel {id}
# See docs/reference/throttle-check.md.

qlog_init "cgi_throttle_check"
cgi_headers
cgi_handle_options

: "${TC_HISTORY:=/etc/qmanager/throttle_history.json}"
: "${TC_RUN:=/tmp/qmanager_throttle_check.json}"
: "${TC_LOCK:=/tmp/qmanager_throttle_check.lock}"
: "${TC_INSIGHTS:=/tmp/qmanager_insights.json}"
: "${TC_HIST_DIR:=/usrdata/qmanager/sighist}"
: "${TC_HIST_BUF:=/tmp/qmanager_sighist_buf.csv}"
: "${TC_NETDEV:=/proc/net/dev}"
: "${TC_UPTIME:=/proc/uptime}"
: "${TC_ETH_SPEED:=/sys/class/net/eth0/speed}"
: "${TC_PID_DIR:=/tmp}"
TC_KEEP=10
TC_MAX_AGE=240      # seconds after which a run whose page vanished no longer blocks a new one

pid_of() { cat "$TC_PID_DIR/$1.pid" 2>/dev/null; }

# Prints why a test cannot run now, nothing when the line is free.
busy_reason() {
    pid_alive "$(pid_of qmanager_speedtest)" && { echo speedtest; return; }
    pid_is "$(pid_of qmanager_dpi_verify)" qmanager_dpi_verify && { echo bypass_test; return; }
    pid_is "$(pid_of qmanager_band_finder)" qmanager_band_finder && { echo band_finder; return; }
    pid_is "$(pid_of qmanager_tower_finder)" qmanager_tower_finder && { echo tower_finder; return; }
    pid_is "$(pid_of qmanager_ip_rotate)" qmanager_ip_rotate && { echo ip_rotate; return; }
    pid_is "$(pid_of qmanager_update)" qmanager_update && { echo update; return; }
    pid_is "$(pid_of qmanager_profile_apply)" qmanager_profile_apply && { echo profile_apply; return; }
}

# write_json <dest> — stdin replaces <dest> atomically.
write_json() {
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

history_json() {
    h=""
    [ -f "$TC_HISTORY" ] && h=$(jq -c 'if type == "array" then . else [] end' "$TC_HISTORY" 2>/dev/null)
    printf '%s' "${h:-[]}"
}

up_s() { u=0; read -r u _ < "$TC_UPTIME" 2>/dev/null; printf '%s' "${u%%.*}"; }

# Bytes both ways on the cellular interface, so the fast path's swapped columns do not matter.
wan_bytes() {
    awk '{ i = index($0, ":"); if (!i) next; n = substr($0, 1, i - 1); gsub(/[ \t]/, "", n)
           if (n == "rmnet_ipa0") { split(substr($0, i + 1), f, " "); printf "%.0f", f[1] + f[9]; exit } }' "$TC_NETDEV" 2>/dev/null
}

num() { case "$1" in ''|*[!0-9.]*|*.*.*|.*) printf 'null' ;; *) printf '%s' "$1" ;; esac; }

# Netflix addresses from fast.com's own list. The web token is read from their page on every start, never
# stored; -4 because a phone behind the modem may have no IPv6.
video_targets() {
    js=$(curl -4 -sS -m 10 --max-filesize 1000000 https://fast.com/ 2>/dev/null \
        | grep -o '/app-[A-Za-z0-9_-]*\.js' | head -n 1)
    [ -n "$js" ] || return 1
    tok=$(curl -4 -sS -m 10 --max-filesize 5000000 "https://fast.com$js" 2>/dev/null \
        | grep -o 'token:"[A-Za-z0-9_=-]*"' | head -n 1 | cut -d'"' -f2)
    [ -n "$tok" ] || return 1
    curl -4 -sS -m 10 --max-filesize 1000000 "https://api.fast.com/netflix/speedtest/v2?https=true&token=$tok&urlCount=3" 2>/dev/null \
        | jq -c '[.targets[]?.url | select(type == "string" and length < 2000 and startswith("https://"))
                  | select(split("/")[2] | endswith(".nflxvideo.net"))][:3] | select(length > 0)' 2>/dev/null
}

# minute_files <epoch> — sets $@-style list in $files: history days from that moment on, then the RAM buffer.
minute_files() {
    first=$(($1 / 86400)); files=""
    for f in "$TC_HIST_DIR"/d*.csv; do
        d="${f##*/d}"; d="${d%.csv}"
        case "$d" in ''|*[!0-9]*) continue ;; esac
        [ "$d" -ge "$first" ] && files="$files $f"
    done
    [ -s "$TC_HIST_BUF" ] && files="$files $TC_HIST_BUF"
}

# Fifth fastest minute of the last 30 days: one odd counter reading cannot set it.
best_json() {
    minute_files $((now - 2592000))
    [ -n "$files" ] || { printf 'null'; return; }
    cat $files 2>/dev/null | awk -F, -v s=$((now - 2592000)) '
        $1 ~ /^[0-9]+$/ && $1 + 0 >= s + 0 && $14 ~ /^[0-9]+$/ && $14 + 0 >= 5000000 {
            n++; v = $14 + 0
            for (i = 1; i <= 5; i++) if (v > t[i] + 0) { x = t[i] + 0; t[i] = v; v = x } }
        END { if (n >= 5) printf "{\"mbps\":%.1f,\"minutes\":%d}", t[5] * 8 / 60000000, n; else printf "null" }'
}

# The plan and, once it is used up, the speeds before and after that moment in this billing cycle.
plan_json() {
    p=$(jq -r '.data_limit | select(.enabled == true) | [.used_bytes, .limit_bytes, .cycle_start]
        | select(all(.[]; type == "number" and . >= 0)) | select(.[1] > 0) | map(floor | tostring) | join(" ")' "$TC_INSIGHTS" 2>/dev/null)
    [ -n "$p" ] || { printf 'null'; return; }
    set -- $p
    used=$1; limit=$2; cs=$3; split='null'
    over=$(awk -v u="$used" -v l="$limit" 'BEGIN { print (u + 0 >= l + 0) ? 1 : 0 }')
    if [ "$over" = 1 ]; then
        minute_files "$cs"
        if [ -n "$files" ]; then
            sum=$(cat $files 2>/dev/null | awk -F, -v s="$cs" '$1 ~ /^[0-9]+$/ && $1 + 0 >= s + 0 { t += $14 + $15 } END { printf "%.0f", t }')
            split=$(cat $files 2>/dev/null | awk -F, -v s="$cs" -v u="$used" -v l="$limit" -v sum="$sum" -v now="$now" '
                function put(k, v,   i, x) { for (i = 1; i <= 5; i++) if (v > t[k, i] + 0) { x = t[k, i] + 0; t[k, i] = v; v = x } }
                BEGIN { c = u - sum; if (c < 0) c = 0 }
                $1 ~ /^[0-9]+$/ && $1 + 0 >= s + 0 {
                    m++; c += $14 + $15; k = (c <= l + 0) ? "b" : "a"
                    if ($14 + 0 >= 5000000) { n[k]++; put(k, $14 + 0) } }
                function top(k) { return (n[k] >= 5) ? sprintf("%.1f", t[k, 5] * 8 / 60000000) : "null" }
                END { el = (now - s) / 60; cov = (el > 0) ? int(m * 100 / el) : 0; if (cov > 100) cov = 100
                      printf "{\"before_mbps\":%s,\"before_minutes\":%d,\"after_mbps\":%s,\"after_minutes\":%d,\"coverage_pct\":%d}", top("b"), n["b"], top("a"), n["a"], cov }')
        fi
    fi
    jq -n -c --argjson u "$used" --argjson l "$limit" --argjson c "$cs" --argjson s "${split:-null}" \
        '{used_bytes: $u, limit_bytes: $l, cycle_start: $c, split: $s}'
}

run_matches() { [ -f "$TC_RUN" ] && [ -n "$id" ] && [ "$(jq -r '.id // empty' "$TC_RUN" 2>/dev/null)" = "$id" ]; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    jq -n -c --argjson h "$(history_json)" '{success: true, history: $h}'
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)
id=$(printf '%s' "$POST_DATA" | jq -r '.id | if type == "string" then . else "" end' 2>/dev/null)
case "$id" in *[!A-Za-z0-9-]*) id="" ;; esac
now=$(date +%s)

case "$action" in
start)
    r=$(busy_reason)
    [ -z "$r" ] || { cgi_error "$r" "Something else is using the connection"; exit 0; }
    id=$(cat /proc/sys/kernel/random/uuid 2>/dev/null); [ -n "$id" ] || id="$$-$now"
    # Claim first (under the lock), then do the slow lookups.
    claimed=$( {
        flock 9
        t0=$(jq -r '.up | if type == "number" then . else empty end' "$TC_RUN" 2>/dev/null); u=$(up_s)
        if [ -n "$t0" ] && [ "$u" -ge "$t0" ] && [ $((u - t0)) -lt "$TC_MAX_AGE" ]; then echo busy
        else jq -n -c --arg i "$id" --argjson u "$u" '{id: $i, up: $u}' | write_json "$TC_RUN" && echo ok; fi
    } 9>>"$TC_LOCK" )
    case "$claimed" in
        ok) ;;
        busy) cgi_error "already_running" "Another page is running this test"; exit 0 ;;
        *) cgi_error "failed" "Could not start"; exit 0 ;;
    esac
    targets=$(video_targets); [ -n "$targets" ] || targets='[]'
    bypass=false
    if . /usr/lib/qmanager/config.sh 2>/dev/null && . /usr/lib/qmanager/dpi_state.sh 2>/dev/null; then
        dpi_is_enabled && bypass=true
    fi
    eth=$(cat "$TC_ETH_SPEED" 2>/dev/null); case "$eth" in ''|0|*[!0-9]*) eth=null ;; esac
    best=$(best_json); [ -n "$best" ] || best=null
    plan=$(plan_json); [ -n "$plan" ] || plan=null
    ctx=$(jq -n -c --argjson b "$bypass" --argjson e "$eth" --argjson best "$best" --argjson p "$plan" \
        --argjson v "$([ "$targets" = '[]' ] && echo false || echo true)" \
        '{bypass: $b, eth_mbps: $e, best: $best, plan: $p, video_listed: $v}')
    if [ -n "$ctx" ] && jq -n -c --arg i "$id" --argjson u "$(up_s)" --argjson w "$(num "$(wan_bytes)")" --argjson c "$ctx" \
        '{id: $i, up: $u, wan: $w, context: $c}' | write_json "$TC_RUN"; then
        jq -n -c --arg i "$id" --argjson t "$targets" '{success: true, id: $i, targets: $t}'
    else
        rm -f "$TC_RUN"
        cgi_error "failed" "Could not start"
    fi
    ;;
save)
    run_matches || { cgi_error "not_running" "This test is no longer active"; exit 0; }
    r=$(busy_reason)
    [ -z "$r" ] || { rm -f "$TC_RUN"; cgi_error "disturbed" "Something else started using the connection"; exit 0; }
    m=$(printf '%s' "$POST_DATA" | jq -c '
        def rate: . == null or (type == "number" and . > 0 and . < 20000);
        def r1: if . == null then null else (. * 100 | round / 100) end;
        select((.runs | type) == "array" and (.runs | length) >= 1 and (.runs | length) <= 7)
        | select(all(.runs[]; type == "object" and (.s == "n" or .s == "v") and (.mbps | rate)
                 and (.bytes | type) == "number" and .bytes >= 0 and .bytes < 200000000))
        | select((.lan_mbps | rate) and (.ambr_mbps | rate) and (.radio_mbps | rate))
        | {runs: [.runs[] | {s, mbps: (.mbps | r1), bytes: (.bytes | floor)}],
           lan_mbps: (.lan_mbps | r1), ambr_mbps: (.ambr_mbps | r1), radio_mbps: (.radio_mbps | r1)}' 2>/dev/null)
    [ -n "$m" ] || { cgi_error "invalid_value" "Invalid result"; exit 0; }
    entry=$(jq -c --argjson m "$m" --argjson t "$now" --argjson w "$(num "$(wan_bytes)")" '
        ([$m.runs[].bytes] | add) as $b
        | {t: $t} + $m + .context
          + {through_pct: (if $w == null or .wan == null or $w < .wan or $b < 1000000 then null
                           else (($w - .wan) * 100 / $b | floor) end)}' "$TC_RUN" 2>/dev/null)
    [ -n "$entry" ] || { cgi_error "failed" "Could not save"; exit 0; }
    if jq -n -c --argjson h "$(history_json)" --argjson e "$entry" --argjson k "$TC_KEEP" '([$e] + $h)[:$k]' | write_json "$TC_HISTORY"; then
        rm -f "$TC_RUN"
        jq -n -c --argjson e "$entry" '{success: true, entry: $e}'
    else
        cgi_error "failed" "Could not save"
    fi
    ;;
cancel)
    run_matches && rm -f "$TC_RUN"
    cgi_success
    ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
