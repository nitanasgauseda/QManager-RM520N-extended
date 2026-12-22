#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# cgnat.sh — carrier NAT test and the port held open through it. See docs/reference/cgnat.md.
#   GET   {available, passthrough, config, test|null, testing, hold|null, running}
#   POST  {action: "test" | "stop_test"} | {action: "save", enabled, proto, port, target_ip, target_port}

qlog_init "cgi_cgnat"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/cgnat.sh

state_of() { local s; s=$(jq -c 'select(type == "object")' "$NATH_RUN/state/$1.json" 2>/dev/null); printf '%s' "${s:-null}"; }
bool() { if "$@"; then echo true; else echo false; fi; }

if [ "$REQUEST_METHOD" = "GET" ]; then
    jq -n --argjson av "$(bool test -x "$NATH_BIN")" --argjson pt "$(bool nath_passthrough)" --argjson c "$(nath_config)" \
        --argjson t "$(state_of test)" --argjson h "$(state_of hold)" --argjson ta "$(bool nath_alive test)" --argjson ha "$(bool nath_alive hold)" '
        # A killed test leaves "running" behind.
        {success: true, available: $av, passthrough: $pt, config: $c, testing: $ta, running: $ha,
         test: (if $t != null and $t.state == "running" and ($ta | not) then null else $t end), hold: $h}'
    exit 0
fi
[ "$REQUEST_METHOD" = "POST" ] || { cgi_method_not_allowed; exit 0; }

run_helper() {
    local r
    r=$($_SUDO "$NATH_HELPER" "$1" </dev/null 2>/dev/null | tail -n 1)
    case "$r" in *'"success"'*) printf '%s\n' "$r" ;; *) cgi_error "failed" "The modem did not run the request" ;; esac
}

cgi_read_post
case "$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)" in
    test) run_helper test ;;
    stop_test) run_helper stop-test ;;
    save)
        new=$(printf '%s' "$POST_DATA" | jq -c '
            def port($lo): type == "number" and . == floor and . >= $lo and . <= 65535;
            select((.enabled | type) == "boolean" and (.proto == "tcp" or .proto == "udp") and (.port | port(1024))
                   and (.target_port == null or (.target_port | port(1))) and ((.target_ip // "") | type) == "string")
            | {enabled, proto, port, target_ip: (.target_ip // ""), target_port}' 2>/dev/null)
        [ -n "$new" ] || { cgi_error "invalid" "The settings are not valid"; exit 0; }
        ip=$(printf '%s' "$new" | jq -r .target_ip)
        [ -z "$ip" ] || nath_private_ip "$ip" || { cgi_error "bad_target" "The device address is not on a private network"; exit 0; }
        tmp=$(mktemp "$NATH_CONFIG.XXXXXX" 2>/dev/null) || { cgi_error "not_saved" "The settings could not be saved"; exit 0; }
        if printf '%s\n' "$new" > "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$NATH_CONFIG"; then run_helper apply
        else cgi_error "not_saved" "The settings could not be saved"; fi ;;
    *) cgi_error "unknown_action" "Unknown action" ;;
esac
