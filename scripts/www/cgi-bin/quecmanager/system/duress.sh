#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# duress.sh — Duress password settings. The hash and the wipe live in the root helper; see docs/reference/duress.md.
#   GET                                  {enabled, actions, hash_set, fired_at}
#   POST save {enabled, actions}         actions: secrets, remote_access, tailscale, ssh_keys, telegram, airplane
#   POST set_password {password}         8+ characters, not the main password
#   POST clear                           drop the duress password and switch duress off

qlog_init "cgi_duress"
cgi_headers
cgi_handle_options

CFG="${DU_CONFIG:-/etc/qmanager/duress.json}"
HELPER="${DU_HELPER:-/usr/bin/qmanager_duress}"

# The helper's one-line JSON reply; stdin passes through for set-hash.
helper() { $_SUDO ${_SUDO:+-n} "$HELPER" "$@" 2>/dev/null; }

# Config with every key defaulted (a missing action is on, except airplane).
config() {
    local c=""
    [ -f "$CFG" ] && c=$(jq -c '{enabled: (.enabled == true), actions: {
        secrets: (.actions.secrets != false), remote_access: (.actions.remote_access != false),
        tailscale: (.actions.tailscale != false), ssh_keys: (.actions.ssh_keys != false),
        telegram: (.actions.telegram != false), airplane: (.actions.airplane == true)}}' "$CFG" 2>/dev/null)
    [ -n "$c" ] || c='{"enabled":false,"actions":{"secrets":true,"remote_access":true,"tailscale":true,"ssh_keys":true,"telegram":true,"airplane":false}}'
    printf '%s' "$c"
}

# status → hash_set and fired_at, or nothing when the helper does not answer.
helper_status() {
    local r
    r=$(helper status </dev/null)
    printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 && printf '%s' "$r"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    st=$(helper_status) || { cgi_error "failed" "Could not read the state"; exit 0; }
    jq -n -c --argjson c "$(config)" --argjson s "$st" \
        '{success: true, enabled: $c.enabled, actions: $c.actions, hash_set: ($s.hash_set == true), fired_at: $s.fired_at}' 2>/dev/null \
        || cgi_error "failed" "Could not read the state"
    exit 0
fi

[ "$REQUEST_METHOD" = "POST" ] || cgi_method_not_allowed
cgi_read_post
action=$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)

case "$action" in
save)
    new=$(printf '%s' "$POST_DATA" | jq -c --argjson cur "$(config)" '
        def known: . as $k | ["secrets", "remote_access", "tailscale", "ssh_keys", "telegram", "airplane"] | index($k) != null;
        . as $in
        | ($in.actions // {}) as $a
        | if type == "object" and ($in.enabled | type) == "boolean" and ($a | type) == "object"
             and ($a | to_entries | all((.key | known) and ((.value | type) == "boolean")))
          then {enabled: $in.enabled, actions: ($cur.actions + $a)}
          else empty end' 2>/dev/null)
    [ -n "$new" ] || { cgi_error "invalid_config" "Invalid settings"; exit 0; }
    if [ "$(printf '%s' "$new" | jq -r '.enabled')" = "true" ]; then
        st=$(helper_status) || { cgi_error "failed" "Could not read the state"; exit 0; }
        [ "$(printf '%s' "$st" | jq -r '.hash_set')" = "true" ] || { cgi_error "no_password" "Set a duress password first"; exit 0; }
    fi
    printf '%s\n' "$new" > "$CFG.tmp" && mv -f "$CFG.tmp" "$CFG" || { cgi_error "failed" "Could not save"; exit 0; }
    jq -n -c --argjson c "$new" '{success: true, enabled: $c.enabled, actions: $c.actions}'
    ;;
set_password)
    pw=$(printf '%s' "$POST_DATA" | jq -r 'if (.password | type) == "string" then .password else "" end' 2>/dev/null)
    cur=$(printf '%s' "$POST_DATA" | jq -r 'if (.current_password | type) == "string" then .current_password else "" end' 2>/dev/null)
    POST_DATA=""
    [ -n "$cur" ] || { cgi_error "missing_current" "Enter your login password"; exit 0; }
    case "$cur" in *"
"*) cgi_error "wrong_current" "The login password is not correct"; exit 0 ;; esac
    [ -n "$pw" ] || { cgi_error "missing_password" "Enter a password"; exit 0; }
    [ "${#pw}" -ge 8 ] || { cgi_error "password_short" "Use at least 8 characters"; exit 0; }
    r=$(printf '%s\n%s' "$cur" "$pw" | helper set-hash)
    pw=""; cur=""
    if printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1; then
        printf '{"success":true,"hash_set":true}\n'
    else
        case "$(printf '%s' "$r" | jq -r '.error // ""' 2>/dev/null)" in
            same_as_main) cgi_error "same_as_main" "Choose a password different from the login password" ;;
            wrong_current) cgi_error "wrong_current" "The login password is not correct" ;;
            too_short) cgi_error "password_short" "Use at least 8 characters" ;;
            too_long|invalid_password) cgi_error "invalid_password" "That password cannot be used" ;;
            *) cgi_error "failed" "Could not save the password" ;;
        esac
    fi
    ;;
clear)
    r=$(helper clear </dev/null)
    printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1 || { cgi_error "failed" "Could not clear"; exit 0; }
    jq -n -c --argjson c "$(config)" '{success: true, enabled: false, actions: $c.actions, hash_set: false}'
    ;;
*)
    cgi_error "unknown_action" "Unknown action"
    ;;
esac
