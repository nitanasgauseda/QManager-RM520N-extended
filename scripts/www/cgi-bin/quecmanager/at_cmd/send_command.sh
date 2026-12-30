#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# =============================================================================
# send_command.sh — CGI Endpoint for AT Terminal Commands
# =============================================================================
# Accepts a user's AT command, passes it through qcmd, and returns the
# raw modem response as JSON.
#
# Endpoint: POST /cgi-bin/quecmanager/at_cmd/send_command.sh
# Request body: {"command": "AT+COPS?"}
# Response: {"success": true, "response": "...", "command": "AT+COPS?"}
#
# Install location: /www/cgi-bin/quecmanager/at_cmd/send_command.sh
# =============================================================================

# --- Logging -----------------------------------------------------------------
qlog_init "cgi_terminal"
cgi_headers
cgi_handle_options

# --- Validate method ---------------------------------------------------------
if [ "$REQUEST_METHOD" != "POST" ]; then
    cgi_error "method_not_allowed" "Use POST"
    exit 0
fi

# --- Read POST body ----------------------------------------------------------
cgi_read_post

# --- Extract command from JSON ------------------------------------------------
COMMAND=$(printf '%s' "$POST_DATA" | jq -r '.command // empty')

if [ -z "$COMMAND" ]; then
    qlog_warn "Terminal request with missing command field"
    cgi_error "no_command" "Missing command field in JSON body"
    exit 0
fi

qlog_info "Terminal command: ${COMMAND}"

# --- Safety check: Block long commands from the raw terminal ------------------
case "$COMMAND" in
    *QSCAN*|*QSCANFREQ*)
        qlog_warn "Terminal blocked long command: ${COMMAND}"
        cgi_error "blocked" "Use the Cell Scanner page for this command."
        exit 0
        ;;
esac

# --- Execute via qcmd ---------------------------------------------------------
# A write typed by hand that moves the radio: the history must not take its effect for the network's.
case "$(printf '%s' "$COMMAND" | tr 'a-z' 'A-Z')" in
    *+QUIMSLOT=[0-9]*) qm_radio_touch sim ;;
    *+CFUN=[0-9]*|*+COPS=[0-9]*|*+CGATT=[0-9]*|*+CGACT=[0-9]*) qm_radio_touch radio ;;
    *+QNWPREFCFG=*,*|*+QNWLOCK=*,*) qm_radio_touch settings ;;
esac
RESULT=$(qcmd -j "$COMMAND")

echo "$RESULT"
