#!/bin/sh
# integrity.sh — file integrity monitor: scan, baseline, compare and the daily tick (integrity_tick,
# called by the poller each cycle), shared with the root helper and the CGI. See docs/reference/integrity.md.

[ -n "${_INTEGRITY_LOADED:-}" ] && return 0
_INTEGRITY_LOADED=1

: "${IT_ROOT:=}"
: "${IT_CONFIG:=/etc/qmanager/integrity.json}"
: "${IT_DIR:=/usrdata/qmanager/integrity}"
: "${IT_BASELINE:=$IT_DIR/baseline.txt}"
: "${IT_LAST:=$IT_DIR/last.json}"
: "${IT_CURRENT:=$IT_DIR/current.txt}"
: "${IT_ALERT:=$IT_DIR/alert.txt}"
: "${IT_ALERTED:=$IT_DIR/alerted}"
: "${IT_RUNDATE:=$IT_DIR/last_run_date}"
: "${IT_PID:=/tmp/qmanager_integrity.pid}"
: "${IT_PROGRESS:=/tmp/qmanager_integrity.json}"
: "${IT_VERSION_FILE:=/etc/qmanager/VERSION}"
: "${IT_PENDING:=$IT_VERSION_FILE.pending}"
: "${IT_BIN:=/usr/bin/qmanager_integrity}"
: "${IT_UPTIME:=/proc/uptime}"
: "${IT_CAP:=200}"
: "${IT_EXEC_END:=}"
IT_SANE_EPOCH=1700000000

_it_next_check=90
_it_clock_good=0
_it_stop=0

# Watched paths (logical, IT_ROOT is prepended for off-device tests); /home/*/.ssh is expanded by _it_roots.
_IT_ROOTS="/bin /sbin /usr/bin /usr/sbin /lib/systemd/system /etc/systemd/system /etc/init.d /etc/passwd /etc/shadow /etc/group /etc/sudoers /etc/sudoers.d /etc/profile /etc/rc.local /root/.ssh/authorized_keys /etc/crontabs /var/spool/cron /usr/lib/qmanager /www/cgi-bin /usrdata/qmanager/www/cgi-bin /opt/bin /opt/sbin /opt/etc/init.d"

# awk: grp(path) is the one definition of the groups; rk[] orders them by how much a change matters.
_it_awk_grp='
function grp(p) {
    if (p ~ /^\/usr\/lib\/qmanager\// || p ~ /^\/(usrdata\/qmanager\/)?www\/cgi-bin\// || p ~ /^\/usr\/bin\/qmanager_/ || p == "/etc/sudoers.d/qmanager") return "qmanager"
    if (p ~ /^\/(lib|etc)\/systemd\/system\/(.*\/)?qmanager[^\/]*$/ || p ~ /^\/etc\/init\.d\/qmanager/) return "qmanager"
    if (p ~ /^\/opt\//) return "entware"
    if (p ~ /^\/etc\/(passwd|shadow|group|sudoers)$/ || p ~ /^\/etc\/sudoers\.d\// || p ~ /\/\.ssh\/authorized_keys$/) return "accounts"
    if (p ~ /^\/(lib|etc)\/systemd\/system\// || p ~ /^\/etc\/(init\.d\/|rc\.local$|profile$|crontabs\/)/ || p ~ /^\/var\/spool\/cron\//) return "startup"
    return "system"
}
'

# awk: joins the stat, sha256sum and readlink listings of a scan into "path|sha|mode|uid|gid|size" lines.
_it_awk_join='
function esc(s) { gsub(/%/, "%25", s); gsub(/[|]/, "%7C", s); gsub(/\t/, "%09", s); return s }
FILENAME == lf { i = index($0, "\t"); if (i > 1) lnk[substr($0, 1, i - 1)] = substr($0, i + 1); next }
FILENAME == sf { if (length($0) > 66 && substr($0, 65, 2) == "  ") sha[substr($0, 67)] = substr($0, 1, 64); next }
{
    rest = $0
    for (k = 1; k <= 4; k++) {
        p = index(rest, "|")
        if (p == 0) next
        f[k] = substr(rest, 1, p - 1)
        rest = substr(rest, p + 1)
    }
    if (f[1] !~ /^[0-7]+$/ || f[2] !~ /^[0-9]+$/ || f[3] !~ /^[0-9]+$/ || f[4] !~ /^[0-9]+$/) next
    if (substr(rest, 1, length(root)) != root || (rest in seen)) next
    seen[rest] = 1
    if (rest in lnk) { t = esc(lnk[rest]); h = "link:" t }
    else if (rest in sha) h = sha[rest]
    else h = "unreadable"
    lp = esc(substr(rest, length(root) + 1))
    print lp "|" h "|" f[1] "|" f[2] "|" f[3] "|" f[4]
}
'

# awk: diff of two entry files into "rank path kind group what current-record" lines (kind A, R or C).
_it_awk_diff='
function dec(s) { gsub(/%7C/, "|", s); gsub(/%25/, "%", s); return s }
function add(w, x) { if (w == "") return x; return w "," x }
function emit(kind, p, what, rec,   g, dp) { g = grp(p); dp = dec(p); print rk[g] "\t" dp "\t" kind "\t" g "\t" what "\t" rec }
BEGIN {
    FS = "|"
    split("accounts startup system qmanager entware", gn, " ")
    for (i = 1; i <= 5; i++) rk[gn[i]] = i
}
FILENAME == of { b[$1] = $0; next }
{
    p = $1
    seen[p] = 1
    if (!(p in b)) { emit("A", p, "", $0); next }
    if (b[p] == $0) next
    split(b[p], o, "|")
    what = ""
    ol = (o[2] ~ /^link:/); nl = ($2 ~ /^link:/)
    if (ol || nl) { if (o[2] != $2) what = add(what, "link") }
    else if (o[2] != $2) what = add(what, "content")
    if (o[3] != $3) what = add(what, "mode")
    if (o[4] != $4 || o[5] != $5) what = add(what, "owner")
    if (o[6] != $6 && what !~ /content|link/) what = add(what, "size")
    if (what != "") emit("C", p, what, $0)
}
END { for (p in b) if (!(p in seen)) emit("R", p, "", b[p]) }
'

# Digits only, leading zeros dropped so "08" never reaches arithmetic as octal.
_it_num() {
    local v="$1"
    while [ "${#v}" -gt 1 ] && [ "${v#0}" != "$v" ]; do v="${v#0}"; done
    printf '%s' "$v"
}

# _it_write <dest> — stdin replaces <dest> atomically (mktemp name, 0644).
_it_write() {
    local t
    t=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 1
    if cat > "$t" && [ -s "$t" ] && chmod 644 "$t" && mv -f "$t" "$1"; then return 0; fi
    rm -f "$t"
    return 1
}

_it_progress() { :; }

_it_clock_ok() {
    [ "$_it_clock_good" = "1" ] && return 0
    [ "$(date +%s)" -ge "$IT_SANE_EPOCH" ] || return 1
    _it_clock_good=1
}

# True while a job (verified by name) holds the pid file.
_it_running() {
    local p
    p=$(cat "$IT_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    if command -v pid_is >/dev/null 2>&1; then pid_is "$p" qmanager_integrity; else [ -d "/proc/$p" ]; fi
}

# --- Config ---------------------------------------------------------------------

# Normalised config as one JSON line; a missing or broken file means defaults (off, 03:00).
integrity_config() {
    local c=""
    [ -f "$IT_CONFIG" ] && c=$(jq -c '{
        enabled: (.enabled == true),
        hour: (if (.hour | type) == "number" and .hour >= 0 and .hour <= 23 and .hour == (.hour | floor) then .hour else 3 end)
    }' "$IT_CONFIG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"hour":3}'
    printf '%s\n' "$c"
}

# Installed QManager as "version@mtime of the VERSION file": every install writes that file, so a
# reinstall of the same version counts as an update too.
integrity_version() {
    local v="" m
    [ -f "$IT_VERSION_FILE" ] && v=$(tr -d '[:space:]' < "$IT_VERSION_FILE" 2>/dev/null)
    [ -n "$v" ] || v="0.0.0"
    m=$(stat -c %Y "$IT_VERSION_FILE" 2>/dev/null)
    printf '%s@%s' "$v" "${m:-0}"
}

# "at files version" from a baseline-format file header (default: the baseline); fails when it is not one.
integrity_header() {
    local f="${1:-$IT_BASELINE}"
    [ -f "$f" ] || return 1
    awk -F= '/^#qmanager-integrity/ { ok = 1; next }
        /^#version=/ { v = substr($0, 10); next }
        /^#at=/ { a = $2; next }
        /^#files=/ { n = $2; next }
        /^[^#]/ { exit }
        END { if (ok && a != "" && n != "") print a, n, v; else exit 1 }' "$f" 2>/dev/null
}

# integrity_write_set <dest> <entries> <version> <at> — header plus entries, atomically.
integrity_write_set() {
    local n
    n=$(wc -l < "$2")
    n=$((n + 0))
    { printf '#qmanager-integrity 1\n#version=%s\n#at=%s\n#files=%s\n' "$3" "$4" "$n"; cat "$2"; } | _it_write "$1"
}

# --- Scan and compare -------------------------------------------------------------

_it_roots() {
    local r f
    for r in $_IT_ROOTS; do printf '%s\n' "$r"; done
    for f in "$IT_ROOT"/home/*/.ssh/authorized_keys; do
        { [ -e "$f" ] || [ -L "$f" ]; } && printf '%s\n' "${f#"$IT_ROOT"}"
    done
    return 0
}

# integrity_scan <out> <workdir> — sorted "path|sha256|mode|uid|gid|size" for every watched file.
# A symlink is recorded as "link:<target>" in the sha column and is never followed.
integrity_scan() {
    local out="$1" w="$2" r pr l n=0 total end="$IT_EXEC_END"
    if [ -z "$end" ]; then
        if find /dev/null -exec true {} + >/dev/null 2>&1; then end='+'; else end=';'; fi
    fi
    : > "$w/stat"; : > "$w/sha"; : > "$w/links"
    _it_roots > "$w/roots"
    total=$(wc -l < "$w/roots")
    total=$((total + 0))
    while IFS= read -r r; do
        pr="$IT_ROOT$r"
        n=$((n + 1))
        if [ -e "$pr" ] || [ -L "$pr" ]; then
            find "$pr" \( -type f -o -type l \) -exec stat -c '%a|%u|%g|%s|%n' {} "$end" </dev/null >> "$w/stat" 2>/dev/null
            find "$pr" -type f -exec sha256sum {} "$end" </dev/null >> "$w/sha" 2>/dev/null
            find "$pr" -type l </dev/null 2>/dev/null | while IFS= read -r l; do
                printf '%s\t%s\n' "$l" "$(readlink "$l")"
            done >> "$w/links"
        fi
        _it_progress $((n * 90 / total))
        [ "$_it_stop" = "1" ] && return 1
    done < "$w/roots"
    awk -v root="$IT_ROOT" -v lf="$w/links" -v sf="$w/sha" "$_it_awk_join" "$w/links" "$w/sha" "$w/stat" | LC_ALL=C sort > "$out"
    [ -s "$out" ]
}

# integrity_diff <old> <new> <out> — sorted by group severity then path.
integrity_diff() {
    awk -v of="$1" "$_it_awk_grp$_it_awk_diff" "$1" "$2" | LC_ALL=C sort > "$3"
}

# integrity_rebase_group <old> <new> <out> — <old> with its qmanager group replaced by the one in <new>.
integrity_rebase_group() {
    awk -F'|' -v of="$1" "$_it_awk_grp"'
        FILENAME == of { if (grp($1) != "qmanager") print; next }
        grp($1) == "qmanager" { print }' "$1" "$2" | LC_ALL=C sort > "$3"
}

# integrity_alertable <diff> <current scan> <qmanager: true|false> — the diff lines worth an alert. With false
# (an install is under way) the qmanager group is left out. What QManager itself changes at run time is never
# alertable: its own boot links, the schedule timers, and the web console unit copied from /usr/lib/qmanager.
integrity_alertable() {
    awk -F'\t' -v cur="$2" -v qm="$3" '
        BEGIN {
            while ((getline line < cur) > 0)
                if (index(line, "/usr/lib/qmanager/qmanager-console.service|") == 1) { split(line, c, "|"); csha = c[2] }
        }
        $4 == "qmanager" {
            if (qm != "true") next
            split($6, r, "|"); n = split($2, a, "/"); b = a[n]
            if ($2 ~ /^\/lib\/systemd\/system\/[^\/]*\.wants\/qmanager/ && r[2] == "link:/lib/systemd/system/" b) next
            if ($2 ~ /^\/lib\/systemd\/system\/qmanager-[a-z-]*\.timer$/) next
            if ($2 == "/lib/systemd/system/qmanager-console.service" && ($3 == "R" || (csha != "" && r[2] == csha))) next
        }
        { print }' "$1"
}

# integrity_result <diff> <checked_at> <duration> <files> <baseline_at> <qm_updated> — the result JSON on stdout.
integrity_result() {
    jq -n -c -R --argjson cap "$IT_CAP" --argjson ck "$2" --argjson du "$3" --argjson fl "$4" \
        --argjson ba "$5" --argjson qu "$6" '
        [inputs | split("\t")] as $d
        | def of($k): [$d[] | select(.[2] == $k)];
          def gc($g): [$d[] | select(.[3] == $g)] | length;
        { checked_at: $ck, duration_s: $du, files: $fl, baseline_at: $ba, qmanager_updated: $qu,
          added: [limit($cap; of("A")[] | {path: .[1], group: .[3]})],
          removed: [limit($cap; of("R")[] | {path: .[1], group: .[3]})],
          changed: [limit($cap; of("C")[] | {path: .[1], group: .[3], what: (.[4] | split(","))})],
          counts: {added: (of("A") | length), removed: (of("R") | length), changed: (of("C") | length)},
          groups: {accounts: gc("accounts"), startup: gc("startup"), system: gc("system"),
                   qmanager: gc("qmanager"), entware: gc("entware")} }' "$1"
}

# integrity_alert_text <diff> — one line about the changes (accounts, startup, qmanager first); empty when none.
# QManager files changed by an update were re-baselined before the diff, and integrity_alertable dropped
# what QManager changes itself, so any left here are unexpected.
integrity_alert_text() {
    jq -n -r -R '
        [inputs | split("\t")] as $d
        | ($d | length) as $n
        | def gc($g): [$d[] | select(.[3] == $g)] | length;
          if $n == 0 then empty else
            ([ "accounts", "startup", "qmanager", "system", "entware" ] | map(select(gc(.) > 0) | "\(.) \(gc(.))") | join(", ")) as $per
            | ($d | map("\(.[1]) (" + (if .[2] == "A" then "added" elif .[2] == "R" then "removed" else "changed " + (.[4] | split(",") | join("+")) end) + ")")
               | .[0:5] | join(", ")) as $paths
            | (if gc("accounts") + gc("startup") + gc("qmanager") > 0 then "File integrity WARNING: " else "File integrity: " end)
              + "\($n) unexpected change(s) (\($per)). \($paths)"
              + (if $n > 5 then " and \($n - 5) more" else "" end)
          end' "$1" 2>/dev/null
}

# --- Schedule tick ------------------------------------------------------------------

# Hands the pending alert (written by a finished job) to every routed channel; the message is removed either way.
_it_send_alert() {
    local msg ch
    msg=$(head -n 1 "$IT_ALERT" 2>/dev/null)
    rm -f "$IT_ALERT"
    [ -n "$msg" ] || return 0
    command -v append_event >/dev/null 2>&1 && append_event integrity "$msg" warning
    command -v _ae_effective_send >/dev/null 2>&1 || return 0
    for ch in sms email telegram discord; do
        _ae_effective_send integrity "$ch" && _ae_dispatch "$ch" integrity "$msg"
    done
    return 0
}

_it_spawn() {  # detached, so the poller never waits on the helper
    [ -x "$IT_BIN" ] || return 1
    if command -v setsid >/dev/null 2>&1; then
        ( setsid "$IT_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    else
        ( nohup "$IT_BIN" "$1" </dev/null >/dev/null 2>&1 & )
    fi
}

# Once a minute: deliver a pending alert, and start the daily check in the configured local hour.
integrity_tick() {
    local up rest cfg hour hr today last
    { read -r up rest < "$IT_UPTIME"; } 2>/dev/null
    up="${up%%.*}"
    case "$up" in ''|*[!0-9]*) return 0 ;; esac
    [ "$up" -ge "$_it_next_check" ] || return 0
    _it_next_check=$((up + 60))
    [ -f "$IT_ALERT" ] && _it_send_alert
    [ -f "$IT_CONFIG" ] || return 0
    cfg=$(integrity_config | jq -r '[.enabled, .hour] | map(tostring) | join(" ")' 2>/dev/null)
    set -- $cfg
    [ "$1" = "true" ] || return 0
    hour="$2"
    _it_clock_ok || return 0
    set -- $(date '+%H %Y-%m-%d')
    hr=$(_it_num "$1"); today="$2"
    [ "$hr" = "$hour" ] || return 0
    _it_running && return 0
    last=""
    { read -r last < "$IT_RUNDATE"; } 2>/dev/null
    [ "$last" = "$today" ] && return 0
    [ -d "$IT_DIR" ] || { mkdir -p "$IT_DIR" && chmod 755 "$IT_DIR"; } 2>/dev/null
    printf '%s\n' "$today" | _it_write "$IT_RUNDATE" || return 0
    _it_spawn check
}
