#!/bin/sh
# backup.sh — settings backup and restore.
#   GET                         download qmanager-settings-<date>.tar.gz (allowlisted files, no secrets)
#   POST ?action=inspect        body = backup file; returns its manifest and file list
#   POST ?action=restore        body = backup file; validates, then writes the files into /etc/qmanager
# cgi_base.sh enforces auth before any header is printed; this script prints its own headers.
. /usr/lib/qmanager/cgi_base.sh
qlog_init "cgi_backup"

CONF_DIR="${QM_BACKUP_CONF_DIR:-/etc/qmanager}"
SECRET_HELPER="${QM_SECRET_HELPER:-/usr/bin/qmanager_secret_set}"
MAX_BYTES=2097152
FORMAT=1

# Plain files at the top of CONF_DIR. Device-bound state (IMEI backup, SIM registry, boot ids, logs,
# the password) is deliberately absent, and so are duress.json and every secret or token.
ALLOW_FILES="qmanager.conf ping_profile.json quality_thresholds.json alert_routing.json email_alerts.json
sms_alerts.json discord_bot.json telegram_alerts.json sms_forwarding.json tower_lock.json band_failover_enabled
ttl_state ethernet_speed sites.json apn_setting.json apn_names.json ippt_config.json active_scenario
active_profile video_domains.txt tailscale_ssh cell_guard.json tower_map.json insights.json
dnsguard.json wan_block.conf watch.json wan_stealth lan_ipv6_off
honeypot.json stealth_sms.json ip_rotate.json chaff.json band_finder.json tower_finder.json secaudit.json integrity.json gnss.json
homeauto.json ddns.json tether_mask tr069_block sms_storage"
ALLOW_DIRS="profiles scenarios"
# Accepted in a backup but never written back: the modem holds the real value, so restoring only the
# file would make the page show something that is not set.
NO_RESTORE="ippt_config.json apn_setting.json tower_lock.json active_scenario"
LIB_DIR=/usr/lib/qmanager

json_out() { printf 'Content-Type: application/json\r\nCache-Control: no-cache, no-store\r\n\r\n'; }
fail() { json_out; jq -n --arg e "$1" --arg d "$2" '{success:false, error:$e, detail:$d}'; exit 0; }

allowed_name() {
    case "$1" in
        */*/*|.*|*..*|'') return 1 ;;
        qmanager-backup.json) return 0 ;;
        */*)
            _d="${1%%/*}"; _f="${1#*/}"
            case " $ALLOW_DIRS " in *" $_d "*) ;; *) return 1 ;; esac
            case "$_f" in ''|*[!A-Za-z0-9._-]*|.*) return 1 ;; esac
            return 0 ;;
        *)
            for _a in $ALLOW_FILES; do [ "$1" = "$_a" ] && return 0; done
            return 1 ;;
    esac
}

# ============================================================================= download
if [ "$REQUEST_METHOD" = "GET" ]; then
    work=$(mktemp -d /tmp/qmanager_backup.XXXXXX 2>/dev/null) || fail "write_failed" "No temp space"
    trap 'rm -rf "$work"' EXIT
    mkdir -p "$work/s"
    count=0
    for f in $ALLOW_FILES; do
        [ -f "$CONF_DIR/$f" ] && [ ! -L "$CONF_DIR/$f" ] || continue
        case "$f" in
            # Without the metrics token's hash and the *_set markers.
            homeauto.json)
                jq 'del(.prometheus.token_hash) | .password_set = false | .token_set = false' "$CONF_DIR/$f" \
                    > "$work/s/$f" 2>/dev/null || { rm -f "$work/s/$f"; continue; } ;;
            # A custom update URL can carry a password.
            ddns.json)
                jq -e '.provider == "duckdns" or .provider == "dynu"' "$CONF_DIR/$f" >/dev/null 2>&1 || continue
                jq '.token_set = false' "$CONF_DIR/$f" > "$work/s/$f" 2>/dev/null || { rm -f "$work/s/$f"; continue; } ;;
            *) cp "$CONF_DIR/$f" "$work/s/$f" || continue ;;
        esac
        count=$((count + 1))
    done
    for d in $ALLOW_DIRS; do
        [ -d "$CONF_DIR/$d" ] && [ ! -L "$CONF_DIR/$d" ] || continue
        for f in "$CONF_DIR/$d"/*; do
            [ -f "$f" ] && [ ! -L "$f" ] || continue
            n="${f##*/}"
            allowed_name "$d/$n" || continue
            mkdir -p "$work/s/$d" && cp "$f" "$work/s/$d/$n" && count=$((count + 1))
        done
    done
    model=$(grep -m1 '^Project Name' /etc/quectel-project-version 2>/dev/null | sed 's/^[^:]*:[[:space:]]*//' | tr -d '\r')
    jq -n --argjson f "$FORMAT" --arg v "$(cat "$CONF_DIR/VERSION" 2>/dev/null | head -c 32)" \
        --arg m "$model" --argjson t "$(date +%s)" --argjson n "$count" \
        '{format: $f, app: "QManager", version: $v, model: $m, created: $t, files: $n}' > "$work/s/qmanager-backup.json"
    (cd "$work/s" && tar -cf - ./*) 2>/dev/null | gzip -c > "$work/b.tar.gz"
    [ -s "$work/b.tar.gz" ] || fail "build_failed" "The backup could not be created"
    name="qmanager-settings-$(date +%Y%m%d-%H%M).tar.gz"
    qm_audit change "system/backup.sh" "download"
    printf 'Content-Type: application/gzip\r\n'
    printf 'Content-Length: %s\r\n' "$(wc -c < "$work/b.tar.gz" | tr -d ' ')"
    printf 'Content-Disposition: attachment; filename="%s"\r\n' "$name"
    printf 'Cache-Control: no-cache, no-store, must-revalidate\r\n\r\n'
    cat "$work/b.tar.gz"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || fail "method_not_allowed" "Use GET or POST"

action=""
case "&$QUERY_STRING" in
    *"&action="*) action="${QUERY_STRING#*action=}"; action="${action%%&*}" ;;
esac
case "$action" in inspect|restore) ;; *) fail "unknown_action" "action must be inspect or restore" ;; esac
case "${CONTENT_LENGTH:-}" in ''|*[!0-9]*) fail "no_body" "Upload a backup file" ;; esac
[ "$CONTENT_LENGTH" -gt 0 ] || fail "no_body" "Upload a backup file"
[ "$CONTENT_LENGTH" -le "$MAX_BYTES" ] || fail "too_large" "A settings backup is never larger than 2 MB"

work=$(mktemp -d /tmp/qmanager_restore.XXXXXX 2>/dev/null) || fail "write_failed" "No temp space"
trap 'rm -rf "$work"' EXIT
head -c "$CONTENT_LENGTH" > "$work/b.tar.gz"
gzip -t "$work/b.tar.gz" 2>/dev/null || fail "not_a_backup" "This is not a QManager settings backup"

# Every member must be a regular file or directory with an allowlisted name.
gzip -dc "$work/b.tar.gz" | tar -tvf - > "$work/list" 2>/dev/null || fail "not_a_backup" "This is not a QManager settings backup"
names=""
while read -r perm _o _s _d _t name _rest; do
    [ -n "$perm" ] || continue
    [ -z "$_rest" ] || fail "bad_member" "The backup contains an unexpected entry"
    name="${name#./}"
    case "$perm" in
        d*) case "$name" in ''|.) continue ;; esac
            name="${name%/}"
            case " $ALLOW_DIRS " in *" $name "*) continue ;; esac
            fail "bad_member" "The backup contains an unexpected folder" ;;
        -*) allowed_name "$name" || fail "bad_member" "The backup contains an unexpected file"
            names="$names $name" ;;
        *)  fail "bad_member" "The backup contains a link or special file" ;;
    esac
done < "$work/list"
case " $names " in *" qmanager-backup.json "*) ;; *) fail "not_a_backup" "This is not a QManager settings backup" ;; esac

mkdir -p "$work/x"
gzip -dc "$work/b.tar.gz" | (cd "$work/x" && tar -xf -) 2>/dev/null || fail "not_a_backup" "The backup could not be unpacked"
manifest=$(jq -c '.' "$work/x/qmanager-backup.json" 2>/dev/null)
[ "$(printf '%s' "$manifest" | jq -r '.app == "QManager" and .format == 1' 2>/dev/null)" = "true" ] \
    || fail "not_a_backup" "This is not a QManager settings backup"
for n in $names; do
    case "$n" in
        *.json|qmanager.conf) jq -e . "$work/x/$n" >/dev/null 2>&1 || fail "bad_member" "A file in the backup is damaged" ;;
    esac
done

files=$(printf '%s\n' $names | grep -v '^qmanager-backup.json$' | jq -R -s -c 'split("\n") | map(select(. != ""))')

if [ "$action" = "inspect" ]; then
    json_out
    jq -n --argjson m "$manifest" --argjson f "$files" '{success: true, manifest: $m, files: $f}'
    exit 0
fi

# Restore. Credentials never travel in a backup; keep each *_set marker true only if this device holds the secret.
sec=$($_SUDO "$SECRET_HELPER" status x </dev/null 2>/dev/null)
printf '%s' "$sec" | jq -e '.success == true' >/dev/null 2>&1 || sec='{}'
fix_marker() {
    [ -f "$work/x/$1" ] || return 0
    _has=$(printf '%s' "$sec" | jq -r --arg k "$3" '.[$k] == true')
    jq --arg m "$2" --argjson v "$_has" '.[$m] = $v' "$work/x/$1" > "$work/x/$1.tmp" && mv "$work/x/$1.tmp" "$work/x/$1"
}
fix_marker discord_bot.json token_set discord_bot_token
fix_marker telegram_alerts.json token_set telegram_bot_token
fix_marker email_alerts.json app_password_set email_app_password

skipped=""
skip() { skipped="$skipped $1"; rm -f "$work/x/$1"; }
for n in $names; do
    case " $NO_RESTORE " in *" $n "*) skip "$n" ;; esac
done

# norm <file> <config variable> <library> <function>: the feature's own reader cleans the staged file.
norm() {
    [ -f "$work/x/$1" ] || return 0
    ( export "$2=$work/x/$1"; . "$LIB_DIR/$3" && "$4" ) > "$work/norm" 2>/dev/null
    if jq -e 'type == "object"' "$work/norm" >/dev/null 2>&1; then mv "$work/norm" "$work/x/$1"; else skip "$1"; fi
}
norm honeypot.json    HP_CONFIG  honeypot.sh    hp_config
norm stealth_sms.json SS_CONFIG  stealth_sms.sh ss_config
norm ip_rotate.json   IR_CONFIG  ip_rotate.sh   ip_rotate_config
norm chaff.json       CH_CONFIG  chaff.sh       chaff_config
norm band_finder.json BF_CONFIG  band_finder.sh band_finder_config
norm tower_finder.json TF_CONFIG tower_finder.sh tower_finder_config
norm secaudit.json    SAU_CONFIG secaudit.sh    secaudit_config
norm integrity.json   IT_CONFIG  integrity.sh   integrity_config
norm gnss.json        GN_CONFIG  gnss.sh        gnss_config

# Both writers remove the staged file when everything in it is off; the copy step then removes the live one.
if [ -f "$work/x/tether_mask" ]; then
    ( TM_STATE_FILE="$work/x/tether_mask"; TM_STATE_DIR="$work/x"; . "$LIB_DIR/tether_mask.sh" \
        && set -- $(tether_mask_read_persisted) && tether_mask_write_persisted "$1" "$2" ) >/dev/null 2>&1 || skip tether_mask
fi
if [ -f "$work/x/tr069_block" ]; then
    ( TR_STATE_FILE="$work/x/tr069_block"; TR_STATE_DIR="$work/x"; . "$LIB_DIR/tr069_block.sh" \
        && set -- $(tr069_block_read_persisted) && tr069_block_write_persisted "$1" "$2" ) >/dev/null 2>&1 || skip tr069_block
fi
if [ -f "$work/x/sms_storage" ]; then
    v=$(tr -d ' \r\n' < "$work/x/sms_storage")
    case "$v" in ME|SM) printf '%s\n' "$v" > "$work/x/sms_storage" ;; *) skip sms_storage ;; esac
fi

# homeauto.json and ddns.json have no shared reader: same rules as system/homeauto.sh and network/remote_access.sh.
homeauto_ok() {
    _f="$work/x/homeauto.json"
    _hash=$(jq -r '.prometheus.token_hash // "" | tostring' "$CONF_DIR/homeauto.json" 2>/dev/null)
    jq --argjson s "$sec" --arg h "$_hash" '
        (.mqtt // {}) as $m
        | {mqtt: {enabled: ($m.enabled == true), host: ($m.host // "" | tostring), port: ($m.port // 1883),
                  username: ($m.username // "" | tostring), interval: ($m.interval // 60),
                  discovery: ($m.discovery != false), topic: ($m.topic // "qmanager" | tostring)},
           prometheus: ({enabled: (.prometheus.enabled == true)}
                        + (if $h != "" and $s.metrics_token == true then {token_hash: $h} else {} end)),
           password_set: ($s.mqtt_password == true), token_set: ($h != "" and $s.metrics_token == true)}' \
        "$_f" > "$work/norm" 2>/dev/null || return 1
    jq -e '.mqtt | (.port | type == "number" and . == floor and . >= 1 and . <= 65535)
           and (.interval | type == "number" and . == floor and . >= 30 and . <= 600)
           and (.host | length <= 253) and (.topic | length <= 64)
           and (.enabled == false or .host != "")
           and (.username | length <= 128 and (explode | all(. >= 32 and . != 127)))' "$work/norm" >/dev/null 2>&1 || return 1
    case "$(jq -r '.mqtt.host' "$work/norm")" in *[!A-Za-z0-9._:-]*) return 1 ;; esac
    case "$(jq -r '.mqtt.topic' "$work/norm")" in ''|*[!A-Za-z0-9_/-]*|/*|*/|*//*) return 1 ;; esac
    mv "$work/norm" "$_f"
}
ddns_ok() {
    _f="$work/x/ddns.json"
    jq --argjson s "$sec" '{enabled: (.enabled == true), provider: (.provider // "" | tostring), domain: (.domain // "" | tostring),
        address: (if .address == "public" then "public" else "lan" end), token_set: ($s.ddns_token == true)}' \
        "$_f" > "$work/norm" 2>/dev/null || return 1
    _d=$(jq -r '.domain' "$work/norm")
    case "$(jq -r '.provider' "$work/norm")" in
        duckdns) case "$_d" in *[!a-z0-9-]*) return 1 ;; esac ;;
        dynu)    case "$_d" in *[!A-Za-z0-9.-]*) return 1 ;; esac ;;
        *) return 1 ;;
    esac
    [ -n "$_d" ] || jq -e '.enabled == false' "$work/norm" >/dev/null 2>&1 || return 1
    mv "$work/norm" "$_f"
}
[ -f "$work/x/homeauto.json" ] && { homeauto_ok || skip homeauto.json; }
[ -f "$work/x/ddns.json" ] && { ddns_ok || skip ddns.json; }

# A profile from another modem must not carry that modem's IMEI here: applying it would write it.
# Kept only when it is this modem's own; an unreadable IMEI counts as different.
own_imei=""; imei_read=0; imei_cleared=0
for n in $names; do
    case "$n" in profiles/*) ;; *) continue ;; esac
    f="$work/x/$n"
    jq -e 'type == "object" and ((.settings // {}) | type) == "object"' "$f" >/dev/null 2>&1 || { skip "$n"; continue; }
    imei=$(jq -r '.settings.imei // "" | tostring' "$f")
    [ -n "$imei" ] || continue
    if [ "$imei_read" = 0 ]; then
        imei_read=1
        own_imei=$(qcmd 'AT+CGSN' 2>/dev/null | tr -d '\r' | grep -E '^[0-9]{15}$' | head -n1)
    fi
    [ -n "$own_imei" ] && [ "$imei" = "$own_imei" ] && continue
    jq '.settings.imei = ""' "$f" > "$work/norm" && mv "$work/norm" "$f" || fail "write_failed" "Some settings could not be written"
    imei_cleared=$((imei_cleared + 1))
done

restored=0
for n in $names; do
    [ "$n" = "qmanager-backup.json" ] && continue
    case " $skipped " in *" $n "*) continue ;; esac
    dest="$CONF_DIR/$n"
    if [ ! -f "$work/x/$n" ]; then
        rm -f "$dest"; restored=$((restored + 1)); continue
    fi
    mkdir -p "$(dirname "$dest")" 2>/dev/null
    [ -L "$dest" ] && rm -f "$dest"
    cp "$work/x/$n" "$dest.restore.tmp" 2>/dev/null && mv "$dest.restore.tmp" "$dest" 2>/dev/null \
        || { rm -f "$dest.restore.tmp"; fail "write_failed" "Some settings could not be written"; }
    restored=$((restored + 1))
done

touch /tmp/qmanager_sms_reload /tmp/qmanager_email_reload /tmp/qmanager_discord_reload \
      /tmp/qmanager_telegram_reload /tmp/qmanager_alert_routing_reload /tmp/qmanager_events_reload \
      /tmp/qmanager_cell_guard_reload /tmp/qmanager_insights_reload /tmp/qmanager_honeypot_reload \
      /tmp/qmanager_stealth_sms_reload /tmp/qmanager_homeauto_reload /tmp/qmanager_gnss_reload \
      /tmp/qmanager_watch_reload 2>/dev/null

# Units and timers that only run when enabled (the installer's enable_services uses the same keys).
# The files alone would show a service as on while nothing starts it at boot.
not_applied=""
want() { jq -r "if ($2) then \"on\" else \"off\" end" "$CONF_DIR/$1" 2>/dev/null; }
sync_unit() {  # <service> <config file> <jq condition> [binary that must exist]
    case " $names " in *" $2 "*) ;; *) return 0 ;; esac
    case "$(want "$2" "$3")" in
        on)  [ -z "$4" ] || [ -e "$4" ] || return 0
             svc_enable "$1" || not_applied="$not_applied $1" ;;
        off) svc_disable "$1" || not_applied="$not_applied $1" ;;
    esac
}
sync_unit qmanager_discord      discord_bot.json     '.enabled == true'
sync_unit qmanager_telegram_bot telegram_alerts.json '.enabled == true and .commands == true'
sync_unit qmanager_sms_forward  sms_forwarding.json  '.enabled == true'
sync_unit qmanager_dnsguard     dnsguard.json        '.encrypt.enabled == true' /usrdata/qmanager/bin/qmanager_dnsguard
# Sites ends its daemon while it is off. No file means the defaults: on.
case " $names " in *" sites.json "*)
    ( . /usr/lib/qmanager/monitoring_validate.sh && mv_sites_service "$(jq -r 'if .enabled == false then "false" else "true" end' "$CONF_DIR/sites.json" 2>/dev/null || echo true)" ) >/dev/null 2>&1 ;;
esac
sync_unit qmanager_watchcat     qmanager.conf        '.watchcat.enabled | . == 1 or . == true or . == "1"'

arm() {  # <label> <helper> <args...>
    _l="$1"; shift
    sudo -n "$@" 2>/dev/null </dev/null | jq -e '.success == true' >/dev/null 2>&1 || not_applied="$not_applied $_l"
}
case " $names " in *" qmanager.conf "*)
    if [ "$(want qmanager.conf '.settings.sched_reboot_enabled | . == 1 or . == true or . == "1"')" = on ]; then
        arm scheduled_reboot /usr/bin/qmanager_scheduled_reboot_arm install \
            "$(jq -r '.settings.sched_reboot_time // "04:00"' "$CONF_DIR/qmanager.conf")" \
            "$(jq -r '.settings.sched_reboot_days // "0,1,2,3,4,5,6"' "$CONF_DIR/qmanager.conf")"
    else
        arm scheduled_reboot /usr/bin/qmanager_scheduled_reboot_arm teardown
    fi
    if [ "$(want qmanager.conf '.update.auto_update_enabled | . == 1 or . == true or . == "1"')" = on ]; then
        arm auto_update /usr/bin/qmanager_auto_update_arm on
    else
        arm auto_update /usr/bin/qmanager_auto_update_arm off
    fi ;;
esac
[ -z "$not_applied" ] || qlog_warn "settings restored, but not enabled or armed:$not_applied"
qlog_info "settings restored: $restored files, skipped:${skipped:- none}, profile IMEI cleared: $imei_cleared"
qm_audit change "system/backup.sh" "restore"

# The broker password, metrics token and DDNS token are only missed when a restored setting uses them.
used=$(
    jq -r '(if .mqtt.username != "" then "mqtt_password" else empty end), (if .prometheus.enabled then "metrics_token" else empty end)' \
        "$work/x/homeauto.json" 2>/dev/null
    jq -r 'if .enabled then "ddns_token" else empty end' "$work/x/ddns.json" 2>/dev/null
)
json_out
jq -n --argjson m "$manifest" --argjson f "$files" --argjson n "$restored" --argjson s "$sec" \
    --arg k "$skipped" --argjson i "$imei_cleared" --arg a "$not_applied" --arg u "$(printf '%s' "$used" | tr '\n' ' ')" \
    'def words: split(" ") | map(select(. != ""));
     {success: true, manifest: $m, files: $f, restored: $n, needs_reboot: true,
      skipped: ($k | words), imei_cleared: $i, not_applied: ($a | words),
      secrets_missing: [ (["discord_bot_token", "telegram_bot_token", "email_app_password"] + ($u | words))[] as $k
                         | select(($s[$k] // false) == false) | $k ]}'
