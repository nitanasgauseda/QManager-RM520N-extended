#!/bin/sh
. /usr/lib/qmanager/cgi_base.sh
# sim_scan.sh — stored content of the operator's SIM files and their recorded changes. See docs/reference/sim-scan.md.
#   GET   {first_at, checked_at, result, pending, files{name: hex}, changes[], names{plmn: operator}}
#   POST  {action: "scan"} asks the poller for a reading now

qlog_init "cgi_sim_scan"
cgi_headers
cgi_handle_options

. /usr/lib/qmanager/sim_scan.sh

if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post
    [ "$(printf '%s' "$POST_DATA" | jq -r '.action // empty' 2>/dev/null)" = "scan" ] || { cgi_error "unknown_action" "Unknown action"; exit 0; }
    if [ ! -L "$SIMX_REQ" ] && ( : > "$SIMX_REQ" ) 2>/dev/null; then cgi_success; else cgi_error "failed" "The request could not be stored"; fi
    exit 0
fi
[ "$REQUEST_METHOD" = "GET" ] || { cgi_method_not_allowed; exit 0; }

. /usr/lib/qmanager/sim_db.sh
ic=$(iccid_canonicalize "$(jq -r '.device.iccid // ""' "${QM_STATUS_FILE:-/tmp/qmanager_status.json}" 2>/dev/null)")
status=$(jq -c 'select(type == "object")' "$SIMX_STATUS" 2>/dev/null); [ -n "$status" ] || status=null
ops="${QM_OPERATOR_LIST:-/usrdata/qmanager/www/cgi-bin/quecmanager/operator-list.json}"
[ -r "$ops" ] || ops=/dev/null
out=$(sim_scan_state | jq -c --arg ic "$ic" --argjson st "$status" --slurpfile ops "$ops" '
    # Nibble-swapped PLMN (TS 24.008 10.5.1.13) at the start of each step of a list.
    def plmn: .[1:2] + .[0:1] + .[3:4] + .[5:6] + .[4:5] + (if .[2:3] == "F" then "" else .[2:3] end);
    def cut($n): . as $s | [range(0; ($s | length) - 5; $n) | $s[.:. + 6] | select(. != "FFFFFF") | plmn];
    def lists: ((.plmn, .oplmn, .hplmn) // "" | cut(10)[]), ((.ehplmn // "") | cut(6)[]);
    (.sims[$ic] // {}) as $s
    | [.history[] | select($ic != "" and .iccid == $ic)][:10] as $h
    | ([($s.files // {} | lists), ($h[].changes[] | ({(.file): .from}, {(.file): .to}) | lists)] | unique) as $p
    | (($ops[0] // []) | map({key: "\(.mcc)\(.mnc)", value: (.brand // .operator // "")}) | from_entries) as $n
    | {success: true, first_at: $s.first_at, checked_at: $st.at, result: $st.result, pending: ($st.pending == true),
       files: (($s.files // {}) | del(.imsi)),
       changes: [$h[] | {at, changes: [.changes[] | if .file == "imsi" then {file} else . end]}],
       names: ([$p[] | select(($n[.] // "") != "") | {(.): $n[.]}] | add // {})}' 2>/dev/null)
[ -n "$out" ] || { cgi_error "failed" "The stored SIM data could not be read"; exit 0; }
printf '%s\n' "$out"
