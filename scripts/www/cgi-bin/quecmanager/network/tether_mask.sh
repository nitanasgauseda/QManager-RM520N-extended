#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
. /usr/lib/qmanager/platform.sh
. /usr/lib/qmanager/tether_mask.sh
# =============================================================================
# tether_mask.sh — CGI Endpoint: Tethering fingerprint masking (GET + POST)
# =============================================================================
# GET:  Live state from the kernel (never the persisted file), what the modem
#       supports, per-rule packet counters and the IP Passthrough state.
# POST: { "tcp_ts": true|false, "mss": 0 | 1200-1460 } — applies, then persists.
#       Unsupported options are refused; apply/persist failures are explicit.
#
# State file: /etc/qmanager/tether_mask. Boot replay: qmanager-ttl.service.
# Endpoint: GET/POST /cgi-bin/quecmanager/network/tether_mask.sh
# Install location: /www/cgi-bin/quecmanager/network/tether_mask.sh
# =============================================================================

qlog_init "cgi_tether_mask"
cgi_headers
cgi_handle_options

# scan_json <v4|v6> — one family's live counters as a JSON object (empty on read failure)
scan_json() {
    local raw
    raw=$(tether_mask_scan "$1") || return 1
    printf '%s\n' "$raw" | jq -R -n -c --arg fam "$1" '
        [inputs | split(" ") | {
            key: (if .[0] == "ttl" and $fam == "v6" then "hl" else .[0] end),
            value: {rules: (.[1] | tonumber), packets: (.[2] | tonumber), bytes: (.[3] | tonumber), value: (.[4] | tonumber)}
        }] | from_entries'
}

# emit_state — the GET body; also the POST reply, so both show what the kernel holds.
emit_state() {
    local v4 v6 sup s_ts4 s_mss4 s_ts6 s_mss6 pers p_ts p_mss ippt autostart

    v4=$(scan_json v4) || { cgi_error "read_failed" "Could not read the firewall rules"; return 1; }
    [ -n "$v4" ] || { cgi_error "read_failed" "Could not read the firewall rules"; return 1; }
    v6=$(scan_json v6) || v6=""
    [ -n "$v6" ] || v6="null"

    sup=$(tether_mask_supported)
    set -- $sup
    s_ts4="$1"; s_mss4="$2"; s_ts6="$3"; s_mss6="$4"

    pers=$(tether_mask_read_persisted)
    set -- $pers
    p_ts="$1"; p_mss="$2"

    ippt=$(tether_mask_passthrough)

    autostart="false"
    svc_is_enabled "qmanager_ttl" && autostart="true"

    jq -n -c \
        --argjson v4 "$v4" --argjson v6 "$v6" \
        --argjson s_ts4 "$s_ts4" --argjson s_mss4 "$s_mss4" \
        --argjson s_ts6 "$s_ts6" --argjson s_mss6 "$s_mss6" \
        --argjson p_ts "$p_ts" --argjson p_mss "$p_mss" \
        --argjson ippt "$ippt" --argjson autostart "$autostart" '
        def pk($o): if $o == null then 0 else ($o.tcp_ts.packets + $o.mss.packets) end;
        def on($o): if $o == null then false else ($o.tcp_ts.rules > 0 or $o.mss.rules > 0) end;
        {
            success: true,
            tcp_ts: ($v4.tcp_ts.rules > 0),
            mss: (if $v4.mss.rules > 0 then $v4.mss.value else 0 end),
            supported: {tcp_ts: ($s_ts4 == 1), mss: ($s_mss4 == 1)},
            supported_v6: {tcp_ts: ($s_ts6 == 1), mss: ($s_mss6 == 1)},
            live: {v4: $v4, v6: $v6},
            verification: (
                if (on($v4) or on($v6)) | not then "inactive"
                elif (pk($v4) + pk($v6)) > 0 then "passing"
                else "no_traffic" end
            ),
            passthrough: $ippt,
            persisted: {tcp_ts: ($p_ts == 1), mss: $p_mss},
            autostart: $autostart
        }'
}

# =============================================================================
# GET
# =============================================================================
if [ "$REQUEST_METHOD" = "GET" ]; then
    qlog_info "Reading tether mask state"
    emit_state
    exit 0
fi

# =============================================================================
# POST
# =============================================================================
if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post

    new_ts=$(printf '%s' "$POST_DATA" | jq -r '.tcp_ts | tostring' 2>/dev/null)
    case "$new_ts" in
        true) new_ts=1 ;;
        false) new_ts=0 ;;
        *) cgi_error "invalid_tcp_ts" "tcp_ts must be true or false"; exit 0 ;;
    esac
    new_mss=$(printf '%s' "$POST_DATA" | jq -r '.mss | tostring' 2>/dev/null)

    tether_mask_validate "$new_ts" "$new_mss" || { cgi_error "$TM_ERR_CODE" "$TM_ERR_DETAIL"; exit 0; }

    qlog_info "Applying tether mask tcp_ts=$new_ts mss=$new_mss"

    tether_mask_apply "$new_ts" "$new_mss"
    rc=$?
    if [ "$rc" -ne 0 ]; then
        qlog_error "tether_mask_apply failed (rc=$rc): $TM_ERR_DETAIL"
        cgi_error "$TM_ERR_CODE" "$TM_ERR_DETAIL"
        exit 0
    fi

    if ! tether_mask_write_persisted "$new_ts" "$new_mss"; then
        qlog_error "tether_mask_write_persisted failed"
        cgi_error "persist_failed" "Rules applied but failed to persist to disk"
        exit 0
    fi

    emit_state
    exit 0
fi

cgi_method_not_allowed
