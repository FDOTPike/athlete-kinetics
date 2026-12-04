# WO-03 durable data inventory

Date: 2026-09-13
Originally frozen at `87624d9e43189ddd87db317e24d4379ef5a13fae`; updated by the Accessible Coach integration candidate.
Live chain (release integration, 2026-10-04): migration files through `069`; `004` is a parameterized materializer, not a migration. The migration array therefore has 68 entries and a fully migrated database reports `PRAGMA user_version = 68` (backup contract v68, 118 tables). Slot `064` is the product-ratified neutral activity/support capture contract; it contains no executable clinical limit or screening schema. When first frozen, the chain ended at `064` (`user_version = 63`).

## Discovery result and candidate disposition

No restorable backup or restore implementation existed at the frozen source. The WO-03B candidate now adds an encrypted, all-athlete, replace-only implementation. The baseline findings below remain useful evidence of why existing export and diagnostic features could not be reused as backup.

- `AK_HISTORY_V1` is a paste-only training-history import format. It imports sessions and sets after preview; it is not an export and cannot recreate profile, preferences, programs, routines, telemetry, or the athlete registry.
- The Coach Verification Lab can share a deliberately redacted diagnostic report. That report is not user data backup.
- At the frozen source, `react-native-blob-util` could read and write known paths, but the repository had no OS create/open document picker bridge and no backup snapshot flow.
- At the frozen source, there was no database backup API call, `VACUUM INTO`, recovery-copy flow, journaled replacement, portable encryption, backup preview, or persisted “last successful backup” state.

The candidate closes those gaps with authenticated AES-256-GCM/scrypt containers, OS document create/open operations, private `VACUUM INTO` snapshots, exhaustive schema checks, a verified encrypted recovery backup, operation-bound restore journaling, and a startup recovery gate. The implementation decision and failure policy are recorded in `docs/decisions/WO03_ENCRYPTED_BACKUP_AND_RESTORE.md`.

## Non-database durable data

`coach_athletes.json` is stored in the app document directory outside SQLite. It contains registry version, active athlete id, athlete ids/display names/database filenames/creation times, and the device-wide advanced-tools preference. Each athlete maps to a distinct SQLite file (`athlete_kinetics.db` for the default athlete, otherwise `ak_athlete_<id>.db`). The candidate always carries the registry and one consistent physical snapshot of every referenced athlete database in one authenticated archive. Copying only the active database is not a complete Coach Mode backup.

`backup_preferences.json` stores only the timestamp of the last portable backup whose OS save action returned success. It is operational UI state, is not athlete data, and is not part of the portable archive. The private `pikeMethods-recovery-current.pmbak`, restore journal, operation markers, rollback copies, and incoming files are recovery machinery rather than portable payload. Temporary plaintext snapshots exist only under narrowly named app-private cache directories (`ak-backup-<32 lowercase hex characters>`) and are cleaned on every reachable path; matching abandoned directories are swept before normal boot. Passwords, derived keys, decrypted archives, and private support prose are never written to diagnostics or metadata.

## Final live durable tables: 118

The inventory comes from the complete migration chain and the recovery sentinels. Temporary replacement tables and the superseded `user_profile` table are listed separately below.

### Athlete-owned profile, settings, declarations, and estimates (17)

- `athlete_profile` — active profile fields including goal, experience, availability, injury/mobility JSON, and equipment inventory.
- `athlete_focus` — the answer to "Is there an area that you want to work on?": bundle of origin, whether it was edited, revision (066).
- `athlete_focus_muscle` — the muscle groups actually selected, at most six (066).
- `athlete_goal` — SMART goal envelope: status and current revision (066).
- `athlete_goal_revision` — immutable goal definitions: outcome, measurement method and unit, baseline or explicit unknown, target, reason, requested deadline (066).
- `athlete_goal_observation` — immutable measurements the athlete recorded for a goal; never derived (066).
- `athlete_goal_movement` — optional link from a goal to the one exercise it is about (067).
- `athlete_sport_profile` — structured sport objective: sport, desired outcome, experience, stated practice/match workload, competition date as context only (067). Separate from the activity schedule and from `athlete_profile.objective`.
- `profile_slot` — named profile snapshots and active-slot identity.
- `profile_ui_preference` — per-profile guided-detail preference.
- `profile_load_preference` — per-profile automatic/manual load preference.
- `band_ladder` — athlete-editable band level labels.
- `movement_preference` — liked/disliked movement choices.
- `movement_load_intent` — athlete-declared implement for ambiguous movements.
- `movement_prior_experience` — athlete declaration/revocation history.
- `movement_capability_attestation` — athlete capability attestations.
- `one_rep_max` — athlete-entered or updated movement load estimates.

### Programs, routines, plans, provenance, and suspension state (27)

- `block_emphasis` — frozen, immutable record of what focus, goal, sport and sport workload changed in a block and what they could not change (067).
- `macro_cycle`
- `micro_cycle`
- `training_block`
- `block_meta`
- `planned_session`
- `planned_slot`
- `slot_override`
- `planned_session_method`
- `planned_slot_target`
- `planned_slot_autopilot`
- `planned_slot_disposition`
- `planned_slot_load_intent`
- `planned_session_routine_context`
- `planned_slot_routine_decision`
- `planned_slot_legacy_role_allowance`
- `training_program`
- `training_program_day`
- `training_program_movement_preference`
- `training_block_program`
- `routine_template`
- `routine_template_slot`
- `routine_template_legacy_role_allowance`
- `routine_template_contract_cutoff` — singleton fail-closed provenance; it is a row-level sentinel and must not be missed by table-only sentinel extraction.
- `suspension_episode`
- `suspension_episode_program`
- `block_suspension_origin`

These tables collectively carry goal/program state, generated schedule, routine definitions, decisions that explain generated slots, immutable suspension history, and foreign-key identity. They must be treated as one graph, not independently merged.

### External activities and training support (18)

- `activity_definition` — stable neutral activity identity and the ratified 15-kind log-only taxonomy.
- `activity_requirement` — activity-specific facility/equipment context, separate from strength movement eligibility.
- `activity_series` — weekly local-civil recurrence intent, timezone, timing commitment, and nullable expected duration/effort.
- `activity_occurrence` — stable planned/completed/cancelled/missed occurrence identity and explicitly resolved time facts.
- `activity_completion` — one factual actual/partial completion per occurrence; duration and effort remain separate.
- `activity_source_link` — explicit manual/import/coached-session reconciliation without fuzzy matching.
- `activity_typical_week_report` — separately dated user-reported habit window, never completed work.
- `activity_typical_week_item` — activities described by a typical-week report.
- `health_support_profile` — capture/review state; no clearance state exists.
- `health_support_preference` — non-executable position/transition/rest preferences.
- `health_support_note` — user-reported non-executable support notes.
- `clinician_instruction` — stable envelope for an instruction entered by the athlete.
- `clinician_instruction_revision` — user-reported/not-verified transcription history.
- `health_support_hold` — explicit mechanical review/request hold state and reason code.
- `health_support_scope` — exact activity/movement/all/unresolved applicability for an instruction or hold.
- `recommendation_support_record` — content-free identity, status, engine version, and timestamp for a prospective recommendation attempt.
- `recommendation_activity_basis` — exact occurrence identities/revisions considered by that attempt.
- `recommendation_hold_basis` — exact hold identities/revisions and mechanical reason codes decisive for that attempt; no support prose.

These tables are athlete-owned health/schedule information. The candidate includes the complete graph inside each physical SQLite snapshot, authenticates it before it becomes shareable, and verifies the real migration-chain schema before restore. Restore preview is generated only after successful authentication and intentionally exposes no support-note prose.

### Native workout history, execution checkpoints, preparation, and outcomes (16)

- `session`
- `set_record`
- `set_prefix`
- `set_metric`
- `session_note`
- `session_origin`
- `session_plan_slot`
- `set_target`
- `set_dose_target`
- `session_slot_target`
- `session_runner_checkpoint`
- `session_preparation` — the frozen, versioned movement-preparation protocol of one live session and its truthful outcome (065).
- `session_preparation_item` — per-item prescribed dose, what was actually performed, substitution and extra-work flag (065). Never a `set_record` row.
- `session_outcome`
- `capability_session_evidence`
- `return_checkin_ack`

An in-progress runner checkpoint is durable. A backup policy must either include it consistently with its session graph or explicitly complete/cancel the session before snapshot; silently dropping it is not a faithful restore.

### Imported history, readiness, health, and subjective state (16)

- `history_import`
- `history_import_session`
- `history_import_set`
- `history_import_capability_evidence`
- `import_readiness_daily`
- `bodyweight_daily`
- `hrv_daily`
- `resting_hr_daily` — resting heart rate per local date, independent of HRV; bpm, the service it was read from (`apple_health` or `health_connect`) and when it was last synced; a later read of the same date replaces it (069).
- `sleep_daily`
- `spo2_daily`
- `spo2_sample`
- `subjective_report`
- `report_severity`
- `niggle`
- `mech_daily`
- `state_vector`

Some of these are derived or aggregated, but no verified full rebuild path exists for the complete set. Until rebuild equivalence is proven, a restorable backup must retain them. This group contains health information and requires the encryption decision in the WO-03 docket.

### Bundled catalog, policy, taxonomy, and provenance (24)

- `muscle_group` — 17 canonical muscle-group ids with plain gym names (066).
- `muscle_group_alias` — verified aliases: every library target-muscle term plus a short list of gym terms (066).
- `movement_muscle_role` — the explicit primary/supporting mapping per movement id, with its provenance rule (066).

- `movement`
- `movement_equipment`
- `movement_taxonomy`
- `movement_detail`
- `movement_prefix`
- `movement_beginner_whitelist`
- `movement_progression`
- `movement_logging_mode`
- `progression_policy`
- `movement_coaching_intent`
- `movement_time_policy`
- `movement_role_eligibility`
- `movement_capability_family`
- `movement_capability_edge`
- `movement_media`
- `movement_scope`
- `movement_content_correction`
- `movement_lift_family`
- `movement_assistance_relationship`
- `movement_sport_tracking`
- `movement_tier_alignment`

These rows are bundled/reference data rather than athlete-authored data. The candidate physical snapshot includes them and therefore preserves exact foreign-key identity. Format version, app schema version, migration slot, table count, every user table/column/index/trigger definition, and their fingerprint are checked before replacement. A newer or otherwise unsupported schema fails closed; no downgrade or inferred logical adapter is attempted.

## Non-table schema objects and superseded intermediates

- Views `v_readiness_inputs` and `v_training_daily_all` contain no independent rows. Physical snapshots retain their definitions with the database, while the restore schema contract deliberately fingerprints the 204 durable table/index/trigger objects.
- Indexes and triggers are schema/invariant objects, not independent data sets. They are nevertheless included by the physical snapshot and verified exhaustively because omitting or mutating them could weaken restored invariants.
- `user_profile` is created by 006, copied into `athlete_profile`, and dropped by 007; it is not live.
- `movement_equipment_v049`, `movement_role_eligibility_v052`, `routine_template_slot_v052`, and `planned_slot_autopilot_061` are migration replacement tables renamed into their final names; their temporary names are not live data classes.

## Candidate capacity and WO-05/WO-06 boundary

The in-memory v1 implementation fails closed above 8 MiB of aggregate decoded database snapshot bytes or above a 16 MiB portable file. Both live files and the running `VACUUM INTO` output total are checked before accumulating or reading the next snapshot. Larger streaming backups are explicitly deferred rather than weakening cryptography or risking constrained-device memory exhaustion.

Migration 064 supplies the shared neutral persistence contract and remains byte-identical to the frozen base. WO-03B protects and transfers that data but does not by itself ship the WO-05 capture UI or apply holds at every personalized-advice boundary. Those remain separately testable stages. This candidate must not be used to claim C6.

## CSV is not a backup

A future CSV history export may provide readable rows such as date, movement, set, reps/load/time, and effort. It will flatten relationships, omit most classes above, omit registry and preferences, and cannot be restored safely. It must be labelled “Export workout history (CSV)”, never “backup”, and must not be accepted by Restore backup.

## Update 2026-10-13 — migration 071 (beta recording)

Everything above is the inventory as it stood through migration `070` and is left as written. This note records what migration `071` adds; it changes nothing above.

Final live durable tables: 121 (the 119 above, and two more). Migration files now run through `071`; the migration array has 70 entries and a fully migrated database reports `PRAGMA user_version = 70` (backup contract v70). The restore schema contract fingerprints 207 durable table/index/trigger objects.

The two tables belong with "Native workout history, execution checkpoints, preparation, and outcomes", which makes that group 19:

- `session_skipped_slot` — which planned slots the athlete skipped in a finalized session, by slot id; written with the session outcome, whose count alone survived before; no row for sessions finalized earlier; never read by an engine (071).
- `set_load_shown` — what the load entry was seeded with for a logged set (a load, a blank field or zero) and where the seed came from, with any advisory beside it; no row for a set logged earlier or without a seed; never read by an engine (071).

Both are athlete-owned records and are included in a backup and removed by a training-data reset like the rest of that group.

## Update 2026-10-28 - migration 072 (question log)

Final live durable tables: 122 (the 121 above, and `question_log`). The migration array has 71 entries through slot `072`, so `PRAGMA user_version = 71`. The current backup contract fingerprints 208 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`question_log` stores the local question text, asked-at time, outcome kind, and nullable glossary term id. It is record-only and is not read by training decisions. It stays in the athlete database, travels only in the existing encrypted physical backup, survives forward restoration and migration replay, and is cleared by Reset training data. No automatic transfer is added.

## Correction 2026-10-29 — distinguish migrations 070 and 071

The original inventory above is restored to its release-integration record through `069`: 68 migration-array entries, `user_version = 68`, 118 durable tables, 16 native workout/history tables, and 204 fingerprinted table/index/trigger objects. The October 13 note's phrase "Everything above ... through migration `070`" describes an earlier in-place edit, not that restored historical baseline.

Migration `070` adds `session_feel` to the native workout/history group: 69 array entries, `user_version = 69`, backup contract v69, 119 tables, 17 in that group, and 205 fingerprinted objects. Migration `071` adds `session_skipped_slot` and `set_load_shown`: 70 array entries, `user_version = 70`, backup contract v70, **121 durable tables**, 19 in that group, and **207 fingerprinted objects**. All three additions are athlete-owned backup/reset data and are never engine inputs.

## Update 2026-10-31 — migration 073 (session slot replacement)

Final live durable tables: 123 (the 122 above, and `session_plan_slot_replacement`). The migration array has 72 entries through slot `073`, so `PRAGMA user_version = 72`. The current backup contract fingerprints 209 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`session_plan_slot_replacement` links a `session_plan_slot` row swapped after logged sets to its newly inserted replacement `session_plan_slot` row. It is included in the encrypted physical backup, survives forward restoration and migration replay, and is cleared on empty-session discard and Reset training data.

## Update 2026-11-06 — migration 074 (session feel reasons)

Final live durable tables: 124 (the 123 above, and `session_feel_extra_reason`). The migration array has 73 entries through slot `074`, so `PRAGMA user_version = 73`. The current backup contract fingerprints 210 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`074` rebuilds `session_feel` with the same columns and a looser CHECK (only "as planned" is held to no reasons; issue #220 requires a reason only for "harder", which the store's validation enforces), and adds `session_feel_extra_reason`, one row per session holding the newer reasons (load too heavy, load too light, rested well). Both are athlete-owned record-only data, never engine inputs. The side-car is included in the encrypted physical backup, survives forward restoration and migration replay, leaves with its session, and is cleared on Reset training data.

## Update 2026-11-07 — migration 075 (planned set count for a swapped slot)

Final live durable tables: 125 (the 124 above, and `session_plan_slot_planned_count`). The migration array has 74 entries through slot `075`, so `PRAGMA user_version = 74`. The current backup contract fingerprints 211 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`session_plan_slot_planned_count` holds, for a `session_plan_slot` swapped after logged sets, the set count it was planned with before the swap (`original_planned_sets`). `session_plan_slot.planned_sets` keeps the runner's executable count, so the checkpoint check is unchanged. A slot with no row has no recorded original and is shown with the earlier wording. It is athlete-owned record-only data, included in the encrypted physical backup, survives forward restoration and migration replay, leaves with its session, and is cleared on empty-session discard and Reset training data.

## Update 2026-11-08 — migrations 076 and 077 (sport taxonomy, multi-sport, flexibility tag)

Final live durable tables: 127 (the 125 above, and `athlete_secondary_sport_profile` and `activity_flexibility_tag`). The migration array has 76 entries through slot `077`, so `PRAGMA user_version = 76`. The current backup contract fingerprints 216 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`076` rebuilds `athlete_sport_profile` with the widened sport CHECK (22 proposed SportIds) and preserves every column and row. `077` adds the two side-cars: `athlete_secondary_sport_profile` holds the Rank-2 sport (rank fixed at 2; presence of a Rank-1 profile is a TypeScript guard, not an FK) and `activity_flexibility_tag` marks a low-demand activity as a mobility/flexibility session. Both are athlete-owned record-only data, included in the encrypted physical backup, survive forward restoration and migration replay, and are cleared by Reset training data. The tag is excluded from sport workload counting.

## Update 2026-11-14 — migration 078 (KineStrike plantar telemetry side-car)

Final live durable tables: 128 (the 127 above, and `state_vector_kinestrike`). The migration array has 77 entries through slot `078`, so `PRAGMA user_version = 77`. The current backup contract fingerprints 217 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`state_vector_kinestrike` stores nullable daily plantar/IMU summary fields (`ks_foot`, `ks_strike_count`, `ks_gct_mean_ms`, `ks_gct_delta_pct`, `ks_peak_load_mean`, `ks_peak_load_cv`, `ks_heel_share_mean`, `ks_medial_share_mean`, `ks_lateral_share_mean`, `ks_toe_share_mean`, `ks_cop_x_mean`, `ks_impact_peak_g_max`, `ks_cod_count`, `ks_fall_warning_count`, `ks_fall_last_state`) keyed by `date`, leaving `state_vector` and `004_state_vector_materialize.sql` byte-identical. It is descriptive athlete-owned telemetry data (never a prescription or autopilot input), included in the encrypted physical backup, survives forward restoration and migration replay, and is cleared by Reset training data.

## Update 2026-11-15 — migration 079 (session slot swap cause & scope side-car)

Final live durable tables: 129 (including `state_vector_kinestrike` and `session_slot_swap_cause`). The migration array has 78 entries through slot `079`, so `PRAGMA user_version = 78`. The current backup contract fingerprints 218 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`session_slot_swap_cause` stores the athlete's reason (`cause`: `'equipment_busy' | 'preference' | 'time' | 'joint_discomfort' | 'other'`) and persistence scope (`scope`: `'today_only' | 'rest_of_block'`) alongside optional `replaced_movement_id` and `replaced_by_session_plan_slot_id` for a `session_plan_slot` swap, leaving `session_plan_slot_replacement` untouched. It is athlete-owned training record data included in the encrypted physical backup, survives forward restoration and migration replay, cascades with `session_plan_slot`, and is cleared by Reset training data.

## Update 2026-11-15 — migration 080 (Phase 2 strength & meet countdown, lifting taxonomy)

Final live durable tables: 134 (including the prior KineStrike and swap tables, and `sport_peaking_movement`, `planned_slot_backoff`, `session_slot_backoff`, `training_program_meet_countdown`, `training_block_meet_meta`). The migration array has 79 entries through slot `080`, so `PRAGMA user_version = 79`. The current backup contract fingerprints 223 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

`080` rebuilds `athlete_sport_profile` and `athlete_secondary_sport_profile` to allow the 24 `SportId`s (adding `olympic_weightlifting` and `strongman`) and `matches_per_week` `0..52` for lifting sports, creates and seeds `sport_peaking_movement` (reference catalog — kept across Reset training data), and adds the 4 athlete-owned STRICT side-cars (`planned_slot_backoff`, `session_slot_backoff`, `training_program_meet_countdown`, `training_block_meet_meta`), which travel in encrypted backup and cascade/clear on Reset training data.
## Update 2026-11-16 — migration 081 (#228 + A7 advanced program control)

Final live durable tables: 140 (the 134 above, plus `training_program_day_focus_ext`, `planned_session_focus_ext`, `training_program_schedule_mode`, `training_program_slot_override`, `training_program_day_routine`, and `planned_slot_athlete_override`; bringing Programs, routines, plans, provenance, and suspension state from 27 to 33). The migration array has 80 entries through slot `081`, so `PRAGMA user_version = 80`. The current backup contract fingerprints 229 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged.

### Migration 082 description preference

Final live durable tables: 141. The per-profile `profile_ui_description_preference` table is carried by the encrypted whole-database snapshot. Migration slot `082` is entry 81 and the v81 backup schema fingerprints 230 objects.

### Update 2026-11-28 — migration 083 (warm-up presets, grip/stance & conditioning)

Final live durable tables: 147 (the 141 above, plus `warmup_preset`, `warmup_preset_item`, `warmup_session_type_assignment`, `planned_session_warmup_override`, `athlete_movement_grip_stance`, and `athlete_conditioning_preference`). The migration array has 82 entries through slot `083`, so `PRAGMA user_version = 82`. The current backup contract fingerprints 236 durable table/index/trigger objects; all earlier schema contracts remain registered unchanged. `warmup_preset`, `warmup_preset_item`, `warmup_session_type_assignment`, `athlete_movement_grip_stance`, and `athlete_conditioning_preference` are preserved across `resetTrainingData` alongside preferences, while `planned_session_warmup_override` is cleared before `planned_session`.
