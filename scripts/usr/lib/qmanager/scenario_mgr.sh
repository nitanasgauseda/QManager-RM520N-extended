#!/bin/sh
# =============================================================================
# scenario_mgr.sh — QManager Connection Scenario Manager Library
# =============================================================================
# A sourceable library providing scenario activation primitives used by both
# the activate.sh CGI and the qmanager_profile_apply pipeline.
#
# This is a LIBRARY — no persistent process, no polling.
#
# Dependencies: qlog_* functions (from qlog.sh), qcmd, jq
# Install location: /usr/lib/qmanager/scenario_mgr.sh
#
# Usage:
#   . /usr/lib/qmanager/scenario_mgr.sh
#   scenario_apply "gaming"                     → explicit-args apply (existing)
#   scenario_apply_resolved "custom-123"        → disk-resolving apply
#   scenario_set_active "gaming"
#   scenario_is_known "custom-123"              → rc 0 if a valid/known id
#   scenario_resolve_config "custom-123"        → "<MODE> <LTE> <NSA> <SA>"
#   scenario_reset_to_default                   → mode-only reset to Balanced
#   scenario_profile_block <profile_id>         → normalized .scenario object
#   scenario_profile_schedule_enabled <p>       → "true"/"false"
#   scenario_block_for_now <profile_id>         → scenario id active right now
#   scenario_install_schedule <profile_id>      → arm the systemd OnCalendar timer
#   scenario_teardown_schedule                  → disarm it
#
# NETWORK MODE + BANDS are owned by Connection Scenarios (not SIM Profiles).
# scenario_apply* NEVER reboots — it issues mode_pref + band locks only.
# =============================================================================

[ -n "$_SCENARIO_MGR_LOADED" ] && return 0
_SCENARIO_MGR_LOADED=1

# --- Configuration -----------------------------------------------------------
# Custom scenarios are stored under /etc/qmanager/scenarios/<id>.json
# (confirmed from scenarios/save.sh: SCENARIOS_DIR="/etc/qmanager/scenarios")
SCENARIO_DIR="/etc/qmanager/scenarios"
ACTIVE_SCENARIO_FILE="/etc/qmanager/active_scenario"
# Profiles live here too — scenario_profile_block/scenario_block_for_now read
# a profile's .scenario binding directly. Same value profile_mgr.sh declares;
# redundant-but-identical when both libs are sourced together.
PROFILE_DIR="/etc/qmanager/profiles"
# Read-time fallback for a profile with no .scenario object AND no legacy
# settings.scenario_id (brand new / malformed profile).
SCENARIO_PROFILE_DEFAULT_BLOCK='{"default":"balanced","schedule":{"enabled":false,"blocks":[]}}'
# Root helper (installer-provided) that arms/disarms the systemd timer for a
# profile's scenario schedule. RM520N has no crond — scheduling is systemd
# OnCalendar, not cron. Called via scenario_install_schedule/teardown_schedule.
SCENARIO_SCHEDULE_ARM="/usr/bin/qmanager_scenario_schedule_arm"

# --- Logging stubs (defensive — caller may not have sourced qlog.sh) ---------
. /usr/lib/qmanager/qlog.sh 2>/dev/null || {
    qlog_init()  { :; }
    qlog_debug() { :; }
    qlog_info()  { :; }
    qlog_warn()  { :; }
    qlog_error() { :; }
}

# =============================================================================
# Scenario Validation
# =============================================================================

# scenario_is_known <id>
# Returns 0 if id is a built-in default or an existing custom-*.json file.
# Pattern must stay in sync with scenarios/save.sh's ID generation
# ("custom-$(date +%s)", sanitized there as custom-[0-9]*).
scenario_is_known() {
    local id="$1"
    case "$id" in
        balanced|gaming|streaming) return 0 ;;
        custom-[0-9]*) [ -f "$SCENARIO_DIR/${id}.json" ] && return 0; return 1 ;;
        *) return 1 ;;
    esac
}

# scenario_profile_managed
# rc 0 when the active SIM profile binds a non-Balanced scenario (the profile owns
# radio config, so scenarios must not be activated independently). "balanced" or no
# binding means no opinion.
scenario_profile_managed() {
    local active_profile bound
    command -v get_active_profile >/dev/null 2>&1 || . /usr/lib/qmanager/profile_mgr.sh
    active_profile=$(get_active_profile)
    [ -n "$active_profile" ] || return 1
    bound=$(jq -r '.settings.scenario_id // empty'         "/etc/qmanager/profiles/${active_profile}.json" 2>/dev/null)
    [ -n "$bound" ] && [ "$bound" != "balanced" ]
}

# =============================================================================
# Active Scenario State Management
# =============================================================================

# scenario_get_active
# Print the currently active scenario ID, or empty if none is set.
scenario_get_active() {
    if [ -f "$ACTIVE_SCENARIO_FILE" ]; then
        cat "$ACTIVE_SCENARIO_FILE" 2>/dev/null | tr -d ' \n\r'
    fi
}

# scenario_set_active <id>
# Write the active scenario ID to flash (atomic).
scenario_set_active() {
    local id="$1"
    [ -z "$id" ] && return 1
    local dir
    dir=$(dirname "$ACTIVE_SCENARIO_FILE")
    mkdir -p "$dir" 2>/dev/null
    printf '%s' "$id" > "${ACTIVE_SCENARIO_FILE}.tmp" || return 1
    mv "${ACTIVE_SCENARIO_FILE}.tmp" "$ACTIVE_SCENARIO_FILE"
}

# scenario_clear_active
# Remove the active scenario marker.
scenario_clear_active() {
    rm -f "$ACTIVE_SCENARIO_FILE"
}

# =============================================================================
# Custom Scenario Lookup
# =============================================================================

# scenario_lookup_custom <id>
# For a custom-* ID, print the stored JSON to stdout.
# Returns 1 if the file does not exist.
scenario_lookup_custom() {
    local id="$1"
    local file="${SCENARIO_DIR}/${id}.json"
    if [ ! -f "$file" ]; then
        qlog_warn "scenario_lookup_custom: not found: $id"
        return 1
    fi
    cat "$file"
}

# =============================================================================
# AT Command Primitive
# =============================================================================

# _scenario_send_at <at_cmd> <label>
# Send one AT command via qcmd. Returns 0 on success, 1 on error.
# Not exported as a public function — used only within this library.
_scenario_send_at() {
    local cmd="$1"
    local label="$2"

    local result
    qm_radio_touch settings
    result=$(qcmd "$cmd" 2>/dev/null)
    local rc=$?

    if [ $rc -ne 0 ] || [ -z "$result" ]; then
        qlog_error "scenario: $label: AT command failed (rc=$rc): $cmd"
        return 1
    fi

    case "$result" in
        *ERROR*)
            qlog_error "scenario: $label: AT returned ERROR: $cmd -> $result"
            return 1
            ;;
    esac

    qlog_info "scenario: $label: OK"
    return 0
}

# =============================================================================
# Unified Apply Primitive
# =============================================================================

# scenario_apply <id> [mode] [lte_bands] [nsa_nr_bands] [sa_nr_bands]
#
# Applies a scenario's network mode and optional band locks to the modem.
#
# For built-in scenarios (balanced/gaming/streaming):
#   - Extra args are ignored; the hardcoded mode_pref is used.
#   - Band locks are NOT sent (user controls bands via Band Locking page).
#
# For custom-* scenarios:
#   - Caller MUST provide mode. Band args may be empty (skips those AT commands).
#   - Caller resolves the JSON via scenario_lookup_custom before calling.
#
# Return values:
#   0 — full success (mode set, all provided band locks set)
#   1 — mode_pref AT command failed (hard failure)
#
# Side effects:
#   _scenario_apply_failed — set to comma-separated list of failed band
#   sub-steps if any band lock AT commands failed; empty on clean success.
#   Callers should check this after a 0 return to detect partial success.
#
# Usage:
#   scenario_apply "gaming"
#   scenario_apply "custom-1234" "NR5G" "1:3:28" "" ""
scenario_apply() {
    local id="$1"
    local mode="$2"
    local lte_bands="$3"
    local nsa_nr_bands="$4"
    local sa_nr_bands="$5"

    _scenario_apply_failed=""

    # --- Resolve mode for built-in scenarios ---------------------------------
    case "$id" in
        balanced)
            mode="AUTO"
            lte_bands=""
            nsa_nr_bands=""
            sa_nr_bands=""
            ;;
        gaming)
            mode="NR5G"
            lte_bands=""
            nsa_nr_bands=""
            sa_nr_bands=""
            ;;
        streaming)
            mode="LTE:NR5G"
            lte_bands=""
            nsa_nr_bands=""
            sa_nr_bands=""
            ;;
        custom-*)
            # Caller provides mode and bands — validate mode is not empty
            if [ -z "$mode" ]; then
                qlog_error "scenario_apply: custom scenario requires mode arg: $id"
                return 1
            fi
            # Stored files can be hand-edited or restored: nothing but a known mode and
            # band numbers may reach the AT port.
            case "$mode" in
                AUTO|LTE|NR5G|LTE:NR5G) ;;
                *) qlog_error "scenario_apply: invalid mode in $id"; return 1 ;;
            esac
            case "$lte_bands$nsa_nr_bands$sa_nr_bands" in
                *[!0-9:]*) qlog_error "scenario_apply: invalid band list in $id"; return 1 ;;
            esac
            ;;
        *)
            qlog_error "scenario_apply: unknown scenario id: $id"
            return 1
            ;;
    esac

    qlog_info "scenario_apply: $id (mode=$mode, lte=$lte_bands, nsa=$nsa_nr_bands, sa=$sa_nr_bands)"

    # --- Step 1: Set network mode (required) ---------------------------------
    if ! _scenario_send_at "AT+QNWPREFCFG=\"mode_pref\",${mode}" "mode_pref"; then
        return 1
    fi

    # --- Step 2: Band locks (optional — only custom scenarios pass these) ----
    if [ -n "$lte_bands" ]; then
        sleep 0.2
        if ! _scenario_send_at "AT+QNWPREFCFG=\"lte_band\",${lte_bands}" "lte_band"; then
            _scenario_apply_failed="lte_band"
        fi
    fi

    if [ -n "$nsa_nr_bands" ]; then
        sleep 0.2
        if ! _scenario_send_at "AT+QNWPREFCFG=\"nsa_nr5g_band\",${nsa_nr_bands}" "nsa_nr5g_band"; then
            _scenario_apply_failed="${_scenario_apply_failed:+${_scenario_apply_failed},}nsa_nr5g_band"
        fi
    fi

    if [ -n "$sa_nr_bands" ]; then
        sleep 0.2
        if ! _scenario_send_at "AT+QNWPREFCFG=\"nr5g_band\",${sa_nr_bands}" "nr5g_band"; then
            _scenario_apply_failed="${_scenario_apply_failed:+${_scenario_apply_failed},}nr5g_band"
        fi
    fi

    return 0
}

# =============================================================================
# Config Resolution + Resolved-Apply Wrapper
# =============================================================================
# scenario_apply() above takes explicit mode/band args (the existing worker
# call path — qmanager_profile_apply resolves custom scenarios itself via
# scenario_lookup_custom before calling). scenario_resolve_config +
# scenario_apply_resolved add a disk-resolving path for callers (e.g. a
# future systemd-triggered snap-to-now script) that only have an id and want
# "apply whatever this id currently means" without duplicating the lookup.

# scenario_resolve_config <id>
# DISK is the single source of truth for custom-scenario config. Echoes 4
# space-joined fields: "<AT_MODE> <LTE_BANDS> <NSA_NR_BANDS> <SA_NR_BANDS>".
# Empty band fields are emitted as the "-" sentinel so positional splitting
# holds. Built-in defaults send mode only (bands left unchanged). Returns 1
# on unknown id / unreadable custom file.
scenario_resolve_config() {
    local id="$1"
    local mode=""
    local lte=""
    local nsa=""
    local sa=""

    case "$id" in
        balanced)  mode="AUTO" ;;
        gaming)    mode="NR5G" ;;
        streaming) mode="LTE:NR5G" ;;
        custom-[0-9]*)
            local f="$SCENARIO_DIR/${id}.json"
            [ -f "$f" ] || return 1
            mode=$(jq -r '(.config.atModeValue) | if . == null then empty else tostring end' "$f" 2>/dev/null)
            lte=$(jq -r '(.config.lte_bands) | if . == null then empty else tostring end' "$f" 2>/dev/null)
            nsa=$(jq -r '(.config.nsa_nr_bands) | if . == null then empty else tostring end' "$f" 2>/dev/null)
            sa=$(jq -r '(.config.sa_nr_bands) | if . == null then empty else tostring end' "$f" 2>/dev/null)
            [ -n "$mode" ] || return 1
            ;;
        *) return 1 ;;
    esac

    case "$mode" in
        AUTO|LTE|NR5G|LTE:NR5G) ;;
        *) return 1 ;;
    esac

    printf '%s %s %s %s' "$mode" "${lte:--}" "${nsa:--}" "${sa:--}"
    return 0
}

# scenario_apply_resolved <id>
# Thin wrapper: resolve <id>'s config from disk, then delegate to the
# existing scenario_apply(id, mode, lte, nsa, sa) contract unchanged. Returns
# whatever scenario_apply returns (0 full / 2 partial / 1 fail); returns 1
# immediately if the id can't be resolved.
scenario_apply_resolved() {
    local id="$1"
    local cfg
    cfg=$(scenario_resolve_config "$id") || return 1

    local mode
    local lte
    local nsa
    local sa
    mode=$(printf '%s' "$cfg" | cut -d' ' -f1)
    lte=$(printf '%s' "$cfg" | cut -d' ' -f2)
    nsa=$(printf '%s' "$cfg" | cut -d' ' -f3)
    sa=$(printf '%s' "$cfg" | cut -d' ' -f4)
    [ "$lte" = "-" ] && lte=""
    [ "$nsa" = "-" ] && nsa=""
    [ "$sa" = "-" ] && sa=""

    scenario_apply "$id" "$mode" "$lte" "$nsa" "$sa"
}

# scenario_reset_to_default
# Reset the radio + active_scenario marker to the canonical default
# (Balanced). MODE-ONLY: issues AT+QNWPREFCFG="mode_pref",AUTO and writes the
# active_scenario marker; band locks a prior custom scenario applied are
# intentionally NOT cleared (built-in Balanced is mode-only by design). This
# is the deactivate-time inverse of scenario_install_schedule. Never reboots.
scenario_reset_to_default() {
    scenario_apply "balanced" "AUTO" "" "" "" \
        && scenario_set_active "balanced"
}

# =============================================================================
# Per-Profile Scenario Block Readers (read-time migration defaults)
# =============================================================================

# scenario_profile_block <profile_id>
# Echoes the normalized .scenario object (jq -c). Legacy profiles with no
# .scenario object fall back to their settings.scenario_id (so an
# already-chosen scenario isn't silently reset to "balanced" on first read);
# a profile with neither gets the canonical default block. Always emits
# default+schedule keys. This exact formula must stay byte-identical to
# profile_mgr.sh's profile_get/profile_list normalization — both read-derive
# from the same on-disk shape, and profile_mgr.sh's copy is the one CGI
# read-paths actually hit.
scenario_profile_block() {
    local pf="$PROFILE_DIR/${1}.json"
    if [ ! -f "$pf" ]; then
        printf '%s' "$SCENARIO_PROFILE_DEFAULT_BLOCK"
        return 0
    fi
    jq -c '
        (.scenario // {}) as $s
        | {
            default: (
                $s.default //
                ((.settings.scenario_id // "balanced") | if . == "" then "balanced" else . end)
            ),
            schedule: {
                enabled: ($s.schedule.enabled // false),
                blocks: ($s.schedule.blocks // [])
            }
          }' "$pf" 2>/dev/null || printf '%s' "$SCENARIO_PROFILE_DEFAULT_BLOCK"
}

# scenario_profile_schedule_enabled <profile_id>
# Echoes "true" or "false".
scenario_profile_schedule_enabled() {
    scenario_profile_block "$1" | jq -r '.schedule.enabled | tostring' 2>/dev/null
}

# =============================================================================
# Snap-to-Now Resolution (CANONICAL — lib/scenario-schedule.ts must mirror this exactly)
# =============================================================================
# Start inclusive, end exclusive. A block with end < start runs over midnight and belongs to the day it
# STARTS on: a Friday 22:00-06:00 block covers Saturday 00:00-06:00, not Friday 00:00-06:00. end == start
# is empty. On overlap the first matching block in array order wins; no match means .default. All minute
# arithmetic happens in jq: shell $(()) reads "08"/"09" as octal.
_SCENARIO_JQ_DEFS='
    def mins: try (split(":") | (.[0] | tonumber) * 60 + (.[1] | tonumber)) catch null;
    def eff($dflt; $blocks; $dow; $m):
        ( [ $blocks[]
            | (.start | mins) as $s | (.end | mins) as $e
            | select($s != null and $e != null and $s != $e)
            | (.days // []) as $days
            | select( if $e > $s then ($days | index($dow)) != null and $m >= $s and $m < $e
                      else (($days | index($dow)) != null and $m >= $s)
                           or (($days | index(($dow + 6) % 7)) != null and $m < $e) end )
            | .scenario ] | (.[0] // $dflt) );
'

# scenario_block_for_now <profile_id>
# Echoes the scenario id that should be active right now for this profile.
# Test hook: SCENARIO_TEST_NOW="<dow> <HH> <MM>".
scenario_block_for_now() {
    local block now
    block=$(scenario_profile_block "$1")
    now="${SCENARIO_TEST_NOW:-$(date '+%w %H %M')}"
    printf '%s' "$block" | jq -r --arg now "$now" "$_SCENARIO_JQ_DEFS"'
        ($now | split(" ") | map(tonumber)) as [$dow, $h, $m]
        | if .schedule.enabled then eff(.default; .schedule.blocks; $dow; $h * 60 + $m) else .default end' 2>/dev/null
}

# =============================================================================
# Systemd Timer Install / Teardown (OnCalendar — RM520N has no crond)
# =============================================================================
# A single root helper (SCENARIO_SCHEDULE_ARM) owns writing/enabling the
# actual .timer unit. This library only computes the OnCalendar lines
# and invokes the helper's CLI. The helper, when run, sources this file and
# calls _scenario_generate_oncalendar_lines itself to get the lines to write.

# _scenario_generate_oncalendar_lines <profile_id>
# One "OnCalendar=<Day,...> HH:MM:00" line per time of day at which the scenario in force changes; nothing
# when the schedule is off. An OnCalendar line only says WHEN: the worker asks scenario_block_for_now which
# scenario applies.
#
# Every block start and end is a candidate minute. A weekday is listed when eff() there differs from eff()
# one minute earlier, so overlaps, touching blocks and windows over midnight need no cases of their own and
# the timer can never disagree with the worker.
_scenario_generate_oncalendar_lines() {
    local block
    block=$(scenario_profile_block "$1")

    printf '%s' "$block" | jq -r "$_SCENARIO_JQ_DEFS"'
        def two: if . < 10 then "0\(.)" else "\(.)" end;
        .default as $dflt | .schedule.blocks as $blocks
        | select(.schedule.enabled)
        | ([$blocks[] | (.start, .end) | mins | select(. != null)] | unique)[] as $m
        | [ range(0; 7) as $d
            | (if $m > 0 then [$d, $m - 1] else [($d + 6) % 7, 1439] end) as $p
            | select(eff($dflt; $blocks; $d; $m) != eff($dflt; $blocks; $p[0]; $p[1])) | $d ] as $days
        | select(($days | length) > 0)
        | "OnCalendar=\($days | map(["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][.]) | join(",")) \(($m - $m % 60) / 60 | two):\($m % 60 | two):00"' 2>/dev/null
}

# scenario_install_schedule <profile_id>
# Thin wrapper invoking the qmanager_scenario_schedule_arm root helper's
# install verb, which sources this library and calls
# _scenario_generate_oncalendar_lines itself to write + enable the timer.
# Direct call when already root (e.g. invoked from a root-owned worker);
# sudo -n otherwise (e.g. invoked from a www-data CGI/library context).
scenario_install_schedule() {
    local pid="$1"
    if [ "$(id -u)" = "0" ]; then
        "$SCENARIO_SCHEDULE_ARM" install "$pid"
    else
        sudo -n "$SCENARIO_SCHEDULE_ARM" install "$pid"
    fi
}

# scenario_teardown_schedule
# Thin wrapper invoking the qmanager_scenario_schedule_arm root helper's
# teardown verb (disable + remove the timer). Safe to call unconditionally.
scenario_teardown_schedule() {
    if [ "$(id -u)" = "0" ]; then
        "$SCENARIO_SCHEDULE_ARM" teardown
    else
        sudo -n "$SCENARIO_SCHEDULE_ARM" teardown
    fi
}
