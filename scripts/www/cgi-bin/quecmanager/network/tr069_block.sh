#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
. /usr/lib/qmanager/platform.sh
. /usr/lib/qmanager/tr069_block.sh
# =============================================================================
# tr069_block.sh — CGI Endpoint: TR-069 / remote-management block (GET + POST)
# =============================================================================
# GET:  Live state from the kernel (never the persisted file): whether the
#       block is on, the ports, IPv6 support, per-direction drop counters, and
#       whether an on-device CWMP/TR-069 client is running.
# POST: { "enabled": true|false, "ports": [7547, ...] } — applies, then persists.
#
# State file: /etc/qmanager/tr069_block. Boot replay: qmanager-ttl.service.
# Endpoint: GET/POST /cgi-bin/quecmanager/network/tr069_block.sh
# Install location: /www/cgi-bin/quecmanager/network/tr069_block.sh
# =============================================================================

qlog_init "cgi_tr069_block"
cgi_headers
cgi_handle_options

# emit_state — the GET body; also the POST reply, so both show what the kernel holds.
emit_state() {
    local scan ih oh chain dh live enabled ports v6 client

    scan=$(tr069_block_scan v4) || { cgi_error "read_failed" "Could not read the firewall rules"; return 1; }
    [ -n "$scan" ] || { cgi_error "read_failed" "Could not read the firewall rules"; return 1; }
    set -- $scan
    ih="$1"; oh="$2"; chain="$3"; dh="$4"

    live=$(tr069_block_read_live)
    set -- $live
    enabled="$1"; ports="$2"

    v6=$(tr069_block_supported)
    client=$(tr069_block_client_running)

    jq -n -c \
        --argjson enabled "$enabled" \
        --arg ports "$ports" \
        --argjson v6 "$v6" \
        --argjson in_hits "$ih" --argjson out_hits "$oh" \
        --argjson chain "$chain" --argjson drop_hits "$dh" \
        --argjson client "$client" '
        {
            success: true,
            enabled: ($enabled == 1),
            ports: ($ports | split(",") | map(tonumber)),
            supported: { v6: ($v6 == 1) },
            live: {
                in_hits: $in_hits,
                out_hits: $out_hits,
                drop_hits: $drop_hits,
                rules_present: ($chain == 1 and $enabled == 1)
            },
            client_running: $client
        }'
}

# =============================================================================
# GET
# =============================================================================
if [ "$REQUEST_METHOD" = "GET" ]; then
    qlog_info "Reading TR-069 block state"
    emit_state
    exit 0
fi

# =============================================================================
# POST
# =============================================================================
if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post

    new_enabled=$(printf '%s' "$POST_DATA" | jq -r '.enabled | tostring' 2>/dev/null)
    case "$new_enabled" in
        true) new_enabled=1 ;;
        false) new_enabled=0 ;;
        *) cgi_error "invalid_enabled" "enabled must be true or false"; exit 0 ;;
    esac

    # ports is optional on POST; absent keeps the persisted/default list. The
    # array is turned into the comma string the library validates. A // default
    # is avoided: a missing key stays null and we read the persisted value.
    new_ports=$(printf '%s' "$POST_DATA" | jq -r '
        if (.ports | type) == "array" then (.ports | map(tostring) | join(",")) else "" end' 2>/dev/null)
    if [ -z "$new_ports" ]; then
        set -- $(tr069_block_read_persisted)
        new_ports="$2"
    fi

    if [ "$new_enabled" -eq 1 ]; then
        tr069_block_validate_ports "$new_ports" || { cgi_error "$TR_ERR_CODE" "$TR_ERR_DETAIL"; exit 0; }
    fi

    qlog_info "Applying TR-069 block enabled=$new_enabled ports=$new_ports"

    tr069_block_apply "$new_enabled" "$new_ports"
    rc=$?
    if [ "$rc" -ne 0 ]; then
        qlog_error "tr069_block_apply failed (rc=$rc): $TR_ERR_DETAIL"
        cgi_error "$TR_ERR_CODE" "$TR_ERR_DETAIL"
        exit 0
    fi

    if ! tr069_block_write_persisted "$new_enabled" "$new_ports"; then
        qlog_error "tr069_block_write_persisted failed"
        cgi_error "persist_failed" "Rules applied but failed to persist to disk"
        exit 0
    fi

    emit_state
    exit 0
fi

cgi_method_not_allowed
