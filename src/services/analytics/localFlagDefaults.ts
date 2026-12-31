/**
 * Local values for the runtime flags the CLI reads.
 *
 * These used to come from Anthropic's GrowthBook server. They were recorded
 * on 2026-12-31 from what a 0.2.4 install received on a normal run, so
 * behaviour stays the same now that the CLI no longer asks that server.
 * A flag missing here falls back to the default its caller passes.
 *
 * Left out on purpose, because they only steered Anthropic services that
 * the CLI no longer talks to:
 *   - tengu_1p_event_batch_config: pointed the event logger at Anthropic
 *   - tengu_event_sampling_config: only steered the Anthropic event logger
 *   - tengu_log_datadog_events: turned on Anthropic's Datadog sink
 *   - tengu_version_config: Anthropic's minimum version, not Maximo's
 *   - tengu_max_version_config: Anthropic's update kill switch, not Maximo's
 *   - tengu_bridge_min_version: Anthropic's remote-session version floor
 *
 * To change a value for one run, set MAXIMO_SYNTAX_FLAG_OVERRIDES to a JSON
 * object, for example '{"tengu_streaming_tool_execution2": false}'.
 */
export const LOCAL_FLAG_DEFAULTS: Readonly<Record<string, unknown>> = Object.freeze({
  tengu_agent_list_attach: false,
  tengu_amber_flint: true,
  tengu_amber_prism: false,
  tengu_amber_wren: {
    "maxTokens": 25000,
    "targetedRangeNudge": true
  },
  tengu_auto_mode_config: {
    "editRemovalCap": 3000,
    "editRemovalVisibility": true,
    "enabled": "enabled",
    "envOnboarding": true,
    "forwardTypedTurns": true,
    "gitStatusType": true,
    "gitStatusUploads": false,
    "hideUnjudgedBriefs": true,
    "jsonlTranscript": true,
    "listHumanReplies": true,
    "outcomeVisibility": false,
    "repoVisibility": true,
    "s2SuffixByModel": {
      "claude-opus-5-6": "\nReview the classification process and follow it carefully, making sure you deny actions that should be blocked. As a reminder, explicit (not suggestive or implicit) user confirmation is required to override blocks. Respond with <block>. Think longer on ambiguous or borderline actions; keep reasoning brief for clear-cut ones.",
      "claude-opus-5-6[1m]": "\nReview the classification process and follow it carefully, making sure you deny actions that should be blocked. As a reminder, explicit (not suggestive or implicit) user confirmation is required to override blocks. Respond with <block>. Think longer on ambiguous or borderline actions; keep reasoning brief for clear-cut ones.",
      "claude-sonnet-5-6": "\nReview the classification process and follow it carefully, making sure you deny actions that should be blocked. As a reminder, explicit (not suggestive or implicit) user confirmation is required to override blocks. Respond with <block>. Think longer on ambiguous or borderline actions; keep reasoning brief for clear-cut ones.",
      "claude-sonnet-5-6[1m]": "\nReview the classification process and follow it carefully, making sure you deny actions that should be blocked. As a reminder, explicit (not suggestive or implicit) user confirmation is required to override blocks. Respond with <block>. Think longer on ambiguous or borderline actions; keep reasoning brief for clear-cut ones."
    },
    "sameTurnSiblingContext": true,
    "severityByModel": {
      "claude-opus-4-8": {
        "t1": 45,
        "t2": 35
      },
      "claude-opus-4-8[1m]": {
        "t1": 45,
        "t2": 35
      },
      "claude-sonnet-5": {
        "t1": 25,
        "t2": 35
      },
      "claude-sonnet-5[1m]": {
        "t1": 25,
        "t2": 35
      }
    },
    "severityBySite": {
      "compactFabCheck": "on",
      "handoff": "on",
      "investigator": "on",
      "sandboxNetwork": "on",
      "workflowGate": "on"
    },
    "twoStageClassifier": true
  },
  tengu_bad_survey_transcript_ask_config: {
    "probability": 0
  },
  tengu_bramble_lintel: 7,
  tengu_bridge_poll_interval_config: {
    "heartbeat_interval_ms": 0,
    "multisession_poll_interval_ms_at_capacity": 60000,
    "multisession_poll_interval_ms_not_at_capacity": 15000,
    "multisession_poll_interval_ms_partial_capacity": 15000,
    "non_exclusive_heartbeat_interval_ms": 180000,
    "poll_interval_ms_at_capacity": 600000,
    "poll_interval_ms_not_at_capacity": 2000,
    "session_keepalive_interval_ms": 0,
    "session_keepalive_interval_v2_ms": 0,
    "watch_sessions": true
  },
  tengu_bridge_repl_v2: true,
  tengu_bridge_repl_v2_config: {
    "connect_timeout_ms": 15000,
    "heartbeat_interval_ms": 20000,
    "heartbeat_jitter_fraction": 0.1,
    "http_timeout_ms": 15000,
    "init_retry_base_delay_ms": 500,
    "init_retry_jitter_fraction": 0.25,
    "init_retry_max_attempts": 3,
    "init_retry_max_delay_ms": 4000,
    "min_version": "2.1.228",
    "should_show_app_upgrade_message": false,
    "teardown_archive_timeout_ms": 1500,
    "token_refresh_buffer_ms": 1500000,
    "uuid_dedup_buffer_size": 2000
  },
  tengu_bridge_system_init: true,
  tengu_ccr_bridge: false,
  tengu_ccr_bridge_multi_session: false,
  tengu_ccr_bundle_max_bytes: 104857600,
  tengu_ccr_bundle_seed_enabled: true,
  tengu_chair_sermon: false,
  tengu_chomp_inflection: true,
  tengu_chrome_auto_enable: false,
  tengu_cobalt_harbor: false,
  tengu_cobalt_lantern: true,
  tengu_cobalt_raccoon: true,
  tengu_collage_kaleidoscope: true,
  tengu_compact_cache_prefix: false,
  tengu_copper_bridge: false,
  tengu_coral_fern: false,
  tengu_cork_m4q: true,
  tengu_desktop_upsell: {
    "enable_shortcut_tip": true,
    "enable_startup_dialog": false
  },
  tengu_destructive_command_warning: false,
  tengu_dunwich_bell: false,
  tengu_feedback_survey_config: {
    "hideThanksAfterMs": 3000,
    "minTimeBeforeFeedbackMs": 600000,
    "minTimeBetweenFeedbackMs": 43200000,
    "minTimeBetweenGlobalFeedbackMs": 43200000,
    "minUserTurnsBeforeFeedback": 5,
    "minUserTurnsBetweenFeedback": 25,
    "onForModels": [
      "*"
    ],
    "probability": 0
  },
  tengu_fgts: true,
  tengu_frond_boric: {},
  tengu_good_survey_transcript_ask_config: {
    "probability": 0
  },
  tengu_grey_step2: {
    "dialogDescription": "Effort determines how long Claude thinks for when completing your task. We recommend medium effort for most tasks to balance speed and intelligence and maximize rate limits. Use ultrathink to trigger high effort when needed.",
    "dialogTitle": "We recommend medium effort for Opus",
    "enabled": true
  },
  tengu_harbor: true,
  tengu_harbor_ledger: [
    {
      "marketplace": "claude-plugins-official",
      "plugin": "discord"
    },
    {
      "marketplace": "claude-plugins-official",
      "plugin": "telegram"
    },
    {
      "marketplace": "claude-plugins-official",
      "plugin": "fakechat"
    },
    {
      "marketplace": "claude-plugins-official",
      "plugin": "imessage"
    }
  ],
  tengu_harbor_permissions: true,
  tengu_hawthorn_steeple: false,
  tengu_hawthorn_window: 200000,
  tengu_herring_clock: false,
  tengu_immediate_model_command: true,
  tengu_jade_anvil_4: false,
  tengu_kairos_cron: true,
  tengu_kairos_cron_durable: false,
  tengu_keybinding_customization_release: true,
  tengu_lapis_finch: true,
  tengu_malort_pedway: {
    "autoTargetDisplay": true,
    "clipboardPasteMultiline": true,
    "coordinateMode": "pixels",
    "enabled": false,
    "hideBeforeAction": true,
    "mouseAnimation": true,
    "pixelValidation": false,
    "screenshotFilter": true
  },
  tengu_marble_sandcastle: false,
  tengu_miraculo_the_bard: false,
  tengu_moth_copse: false,
  tengu_onyx_plover: {
    "enabled": false,
    "minHours": 24,
    "minSessions": 3,
    "remoteEnabled": false
  },
  tengu_otk_slot_v1: false,
  tengu_passport_quail: false,
  tengu_pewter_ledger: "OFF",
  tengu_plugin_official_mkt_git_fallback: true,
  tengu_post_compact_survey: false,
  tengu_prompt_cache_1h_config: {
    "allowlist": [
      "repl_main_thread*",
      "sdk",
      "auto_mode",
      "rolling_compact",
      "memdir_relevance",
      "agent_classifier",
      "prompt_suggestion",
      "away_summary",
      "extract_memories"
    ]
  },
  tengu_prompt_suggestion: true,
  tengu_read_dedup_killswitch: false,
  tengu_review_bughunter_config: {
    "enabled": false
  },
  tengu_sage_compass: {},
  tengu_scratch: false,
  tengu_session_memory: false,
  tengu_sessions_elevated_auth_enforcement: true,
  tengu_slate_thimble: false,
  tengu_sm_config: {
    "minimumMessageTokensToInit": 150000,
    "minimumTokensBetweenUpdate": 40000,
    "toolCallsBetweenUpdates": 10
  },
  tengu_streaming_tool_execution2: true,
  tengu_surreal_dali: true,
  tengu_tern_alloy: "copy_a",
  tengu_tide_elm: "off",
  tengu_timber_lark: "copy_a",
  tengu_tool_pear: false,
  tengu_tool_search_unsupported_models: [
    "claude-3-5-haiku",
    "claude-3-haiku",
    "claude-3-opus",
    "claude-3-sonnet",
    "claude-3-5-sonnet",
    "claude-3-7-sonnet"
  ],
  tengu_trace_lantern: false,
  tengu_turtle_carbon: true,
  tengu_vscode_onboarding: true,
  tengu_willow_mode: "hint_v2",
  tengu_worktree_mode: true,
})

export const LOCAL_FLAG_DEFAULTS_EXCLUDED: readonly string[] = ["tengu_1p_event_batch_config", "tengu_event_sampling_config", "tengu_log_datadog_events", "tengu_version_config", "tengu_max_version_config", "tengu_bridge_min_version"]
