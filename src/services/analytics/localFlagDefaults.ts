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
 *   - maximo_1p_event_batch_config: pointed the event logger at Anthropic
 *   - maximo_event_sampling_config: only steered the Anthropic event logger
 *   - maximo_log_datadog_events: turned on Anthropic's Datadog sink
 *   - maximo_version_config: Anthropic's minimum version, not Maximo's
 *   - maximo_max_version_config: Anthropic's update kill switch, not Maximo's
 *   - maximo_bridge_min_version: Anthropic's remote-session version floor
 *
 * To change a value for one run, set MAXIMO_SYNTAX_FLAG_OVERRIDES to a JSON
 * object, for example '{"maximo_streaming_tool_execution2": false}'.
 */
export const LOCAL_FLAG_DEFAULTS: Readonly<Record<string, unknown>> = Object.freeze({
  maximo_agent_list_attach: false,
  maximo_amber_flint: true,
  maximo_amber_prism: false,
  maximo_amber_wren: {
    "maxTokens": 25000,
    "targetedRangeNudge": true
  },
  maximo_auto_mode_config: {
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
  maximo_bad_survey_transcript_ask_config: {
    "probability": 0
  },
  maximo_bramble_lintel: 7,
  maximo_bridge_poll_interval_config: {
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
  maximo_bridge_repl_v2: true,
  maximo_bridge_repl_v2_config: {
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
  maximo_bridge_system_init: true,
  maximo_ccr_bridge: false,
  maximo_ccr_bridge_multi_session: false,
  maximo_ccr_bundle_max_bytes: 104857600,
  maximo_ccr_bundle_seed_enabled: true,
  maximo_chair_sermon: false,
  maximo_chomp_inflection: true,
  maximo_chrome_auto_enable: false,
  maximo_cobalt_harbor: false,
  maximo_cobalt_lantern: true,
  maximo_cobalt_raccoon: true,
  maximo_collage_kaleidoscope: true,
  maximo_compact_cache_prefix: false,
  maximo_copper_bridge: false,
  maximo_coral_fern: false,
  maximo_cork_m4q: true,
  maximo_desktop_upsell: {
    "enable_shortcut_tip": true,
    "enable_startup_dialog": false
  },
  maximo_destructive_command_warning: false,
  maximo_dunwich_bell: false,
  maximo_feedback_survey_config: {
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
  maximo_fgts: true,
  maximo_frond_boric: {},
  maximo_good_survey_transcript_ask_config: {
    "probability": 0
  },
  maximo_grey_step2: {
    "dialogDescription": "Effort determines how long Claude thinks for when completing your task. We recommend medium effort for most tasks to balance speed and intelligence and maximize rate limits. Use ultrathink to trigger high effort when needed.",
    "dialogTitle": "We recommend medium effort for Opus",
    "enabled": true
  },
  maximo_harbor: true,
  maximo_harbor_ledger: [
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
  maximo_harbor_permissions: true,
  maximo_hawthorn_steeple: false,
  maximo_hawthorn_window: 200000,
  maximo_herring_clock: false,
  maximo_immediate_model_command: true,
  maximo_jade_anvil_4: false,
  maximo_kairos_cron: true,
  maximo_kairos_cron_durable: false,
  maximo_keybinding_customization_release: true,
  maximo_lapis_finch: true,
  maximo_malort_pedway: {
    "autoTargetDisplay": true,
    "clipboardPasteMultiline": true,
    "coordinateMode": "pixels",
    "enabled": false,
    "hideBeforeAction": true,
    "mouseAnimation": true,
    "pixelValidation": false,
    "screenshotFilter": true
  },
  maximo_marble_sandcastle: false,
  maximo_miraculo_the_bard: false,
  maximo_moth_copse: false,
  maximo_onyx_plover: {
    "enabled": false,
    "minHours": 24,
    "minSessions": 3,
    "remoteEnabled": false
  },
  maximo_otk_slot_v1: false,
  maximo_passport_quail: false,
  maximo_pewter_ledger: "OFF",
  maximo_plugin_official_mkt_git_fallback: true,
  maximo_post_compact_survey: false,
  maximo_prompt_cache_1h_config: {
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
  maximo_prompt_suggestion: true,
  maximo_read_dedup_killswitch: false,
  maximo_review_bughunter_config: {
    "enabled": false
  },
  maximo_sage_compass: {},
  maximo_scratch: false,
  maximo_session_memory: false,
  maximo_sessions_elevated_auth_enforcement: true,
  maximo_slate_thimble: false,
  maximo_sm_config: {
    "minimumMessageTokensToInit": 150000,
    "minimumTokensBetweenUpdate": 40000,
    "toolCallsBetweenUpdates": 10
  },
  maximo_streaming_tool_execution2: true,
  maximo_surreal_dali: true,
  maximo_tern_alloy: "copy_a",
  maximo_tide_elm: "off",
  maximo_timber_lark: "copy_a",
  maximo_tool_pear: false,
  maximo_tool_search_unsupported_models: [
    "claude-3-5-haiku",
    "claude-3-haiku",
    "claude-3-opus",
    "claude-3-sonnet",
    "claude-3-5-sonnet",
    "claude-3-7-sonnet"
  ],
  maximo_trace_lantern: false,
  maximo_turtle_carbon: true,
  maximo_vscode_onboarding: true,
  maximo_willow_mode: "hint_v2",
  maximo_worktree_mode: true,
})

export const LOCAL_FLAG_DEFAULTS_EXCLUDED: readonly string[] = ["maximo_1p_event_batch_config", "maximo_event_sampling_config", "maximo_log_datadog_events", "maximo_version_config", "maximo_max_version_config", "maximo_bridge_min_version"]
