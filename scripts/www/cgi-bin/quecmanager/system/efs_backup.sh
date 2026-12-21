#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# efs_backup.sh — modem calibration (EFS) backup: status, create, delete, download.
#   GET             {success, running, progress, archive|null, last_error}
#   GET ?download=1 the archive as a file (the root helper writes the whole response)
#   POST            {"action":"create"} | {"action":"delete"}
# Root work goes through the bare-path sudo helper; see docs/reference/efs-backup.md.

qlog_init "cgi_efs_backup"

HELPER="${EB_HELPER:-/usr/bin/qmanager_efs_backup}"
EB_PID="${EB_PID:-/tmp/qmanager_efs_backup.pid}"
EB_PROGRESS="${EB_PROGRESS:-/tmp/qmanager_efs_backup.json}"

helper() { $_SUDO ${_SUDO:+-n} "$HELPER" "$@" </dev/null 2>/dev/null; }

# True while a backup job holds the pid file (checked by name).
running() {
    local p
    p=$(cat "$EB_PID" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) return 1 ;; esac
    pid_is "$p" qmanager_efs_backup
}

# ----------------------------------------------------------------- download
# cgi_base.sh has already enforced auth; the helper prints headers and bytes, so no cgi_headers here.
if [ "$REQUEST_METHOD" = "GET" ]; then
    case "&$QUERY_STRING&" in
        *"&download=1&"*)
            st=$(helper status)
            if printf '%s' "$st" | jq -e '.success == true and .archive != null' >/dev/null 2>&1; then
                qm_audit change "system/efs_backup.sh" "download"
                exec $_SUDO ${_SUDO:+-n} "$HELPER" stream </dev/null 2>/dev/null
            fi
            echo "Status: 404 Not Found"
            cgi_headers
            cgi_error "no_backup" "There is no backup to download"
            exit 0
            ;;
    esac
fi

cgi_headers
cgi_handle_options

if [ "$REQUEST_METHOD" = "GET" ]; then
    st=$(helper status)
    printf '%s' "$st" | jq -e '.success == true' >/dev/null 2>&1 || { cgi_error "failed" "Could not read the backup state"; exit 0; }
    run=false; progress=null
    if running; then
        run=true
        p=$(jq -c 'if (.step | type) == "number" and (.total | type) == "number"
                   then {step, total, phase: (.phase | if . == "pack" then "pack" else "read" end),
                         name: (.name | if type == "string" then . else "" end)} else null end' "$EB_PROGRESS" 2>/dev/null)
        [ -n "$p" ] && progress="$p"
    fi
    printf '%s' "$st" | jq -c --argjson r "$run" --argjson p "$progress" \
        '{success: true, running: $r, progress: $p, archive: .archive, last_error: .last_error}' 2>/dev/null \
        || cgi_error "failed" "Could not read the backup state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action | if type == "string" then . else "" end' 2>/dev/null)

# Helper reply as the response when it carries a verdict; a failure gains a plain-words detail.
relay() {  # <reply> <fallback detail>
    if printf '%s' "$1" | jq -e '.success != null' >/dev/null 2>&1; then
        printf '%s\n' "$1" | jq -c '
            if .success == false then
              . + {detail: (if .error == "no_space" and (.need_kb | type) == "number" and (.free_kb | type) == "number"
                            then "\((.need_kb / 1024 | ceil))/\((.free_kb / 1024 | floor))"
                            else ({busy: "A backup is already running",
                             no_space: "Not enough free space on the modem for the backup",
                             no_mtd: "The calibration partitions were not found on this modem",
                             space_unknown: "Free space could not be read",
                             failed: "The backup could not be started"}[.error] // "The backup failed") end)}
            else . end'
    else
        cgi_error "failed" "$2"
    fi
}

case "$action" in
create) relay "$(helper create)" "Could not start the backup" ;;
delete) relay "$(helper delete)" "Could not delete the backup" ;;
*) cgi_error "unknown_action" "Unknown action" ;;
esac
