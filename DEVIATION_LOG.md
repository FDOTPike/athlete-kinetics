# Deviation Log

Architectural deviations from product mandates, with rationale. Newest first.

## 2026-08-14 - Calibration Policy v1 (readiness_score load term removal)

1. **Readiness score no longer contains a load term (`load_component`).**
   Under owner-ratified Calibration Policy v1 (`CALIBRATION_POLICY_V1_RATIFICATION.md`),
   ACWR is descriptive only and has no authority over daily prescription or
   readiness classification. `packages/core-db/src/schema/004_state_vector_materialize.sql`
   removes the `0.30 * load_component` term from both numerator and denominator of
   `readiness_score`. All-missing inputs continue to evaluate to neutral `50.0`.
   Raw acute/chronic tonnage, ACWR, and `load_component` continue to be calculated
   and persisted for descriptive/historical presentation only.

## 2026-08-12 - Pre-release hardening audit follow-up

1. **RESOLVED by additive migration 050: poisoned-database self-heal formerly
   widened supplementary role eligibility.**
   Migration 028 assigns `supplementary` to every movement present when it is
   applied. A fresh chain reaches 028 with 124 movements, while the documented
   poison-repair path replays 028 after all 300 movements exist. That path can
   therefore add supplementary eligibility to the 176 Phase 2a movements and
   diverge from fresh-install routine-template behavior. Tier, equipment,
   safety and capability ceilings still apply, so this is not a safety bypass.
   Migration 050 now reasserts the declared 028 policy (every live movement is
   supplementary-eligible), installs an insert trigger for future movement
   batches, and proves fresh install, incremental upgrade and poison-repair
   convergence. Major and conditional allowlists remain unchanged.

2. **Generated-video work remains paused.** The signed pre-release phase keeps
   the frozen 124 legacy fallback links and 176 planned demonstrations. No
   media generation, hosting or asset-key status transition is reopened by the
   Android release-hardening work.

## 2026-08-11 - Phase 2a pre-release content correction (migration 049)

1. **The five high-risk records ship on OWNER APPROVAL, with independent
   professional technique review deferred to a non-blocking pre-release
   recommendation.** Board Press (151), Kettlebell Turkish Get-Up (Lunge style)
   (231), Floor Glute-Ham Raise (202), Natural Glute Ham Raise (244) and Seated
   Good Mornings (271) carry loaded-overhead, board-retention or eccentric
   hamstring demands. Their coaching copy and equipment sets were approved
   together by Francis Saga Pike as owner. The approval records state
   `approver_role: "owner"` and `approval_basis: "owner_release_decision"`:
   **they assert owner authority, not a clinical or coaching credential, and no
   reviewer is invented.** If professional review is later obtained it is
   appended as a second, additive `professional_review` entry under the same
   hash-binding rule; it never replaces the owner approval.

2. **The corrected coaching copy derives from a community dataset whose
   revision is unknown.** `yuhonas/free-exercise-db` is recorded in
   `library_target_v1.json` with `upstreamRevision:
   "unknown-preexisting-import"`, so the current upstream is **corroborating
   evidence, not authority for the frozen bytes**. Each correction cites its
   upstream `id` and carries `standing: "corroborating; frozen import revision
   unknown"`. Every proposal was re-validated against the shipped dataset rather
   than accepted on the audit's word; the rejected ones are recorded per record
   in `movement_content_correction_v1.json` (`notes`).

3. **The approval binds the hash, and that check is live.** Each record's
   approval stores the `correction_sha256` it was granted against, so editing
   one character of approved copy — or one item of an approved equipment set —
   invalidates the approval and `generate-library-correction.mjs` refuses to
   emit 049 until the record is re-approved. Machine-checked in
   `scripts/test-library-correction-generator.mjs` and `verify_library.py [7]`.

4. **O2: two records ship byte-identical coaching copy by design.** "Hammer Grip
   Incline DB Bench Press" and "Incline Dumbbell Bench With Palms Facing In" are
   genuine aliases whose upstream instructions are identical. Rather than
   inventing a spurious difference or collapsing a shipped name, both retain
   their names, media keys and the exact-300 corpus, and both carry the same
   correct payload written out in full — no prose cross-reference leaks into
   athlete-facing copy. The alias relationship is recorded here.

5. **Accepted availability regression: Floor Glute-Ham Raise now requires a
   `nordic_bench`.** It moves from bodyweight-anywhere to requiring a
   purpose-built ankle anchor, because the partner/generic-anchor alternative
   cannot be enforced by the equipment filter. This is the intended fail-closed
   trade, not an oversight.

6. **The `glutes` entry in the Turkish Get-Up (Lunge style) `target_muscles` is
   owner-directed, not source-derived.** Upstream lists abdominals, hamstrings,
   quadriceps and triceps only. Recorded in the correction record's `notes`.

7. **Coaching text enforces nothing; only the equipment filter does.** Board
   Press names bands as the board-retention method because that is the
   executable configuration the strict subset filter can enforce
   (`boards, bands, barbell, bench, squat_rack`). Its spotter sentence is
   phrased "Use a spotter when available" and is **advisory only — the app does
   not enforce, detect, or require a spotter, and no part of this change claims
   otherwise.** A training partner is deliberately NOT offered as an alternative
   retention method.

8. **Out of scope, deliberately:** the corpus-wide P2 that all 176 v2 coaching
   intents share one generated template remains a P2 against the v2 generator
   and is not rewritten here. 049 writes no media of any kind — asset keys,
   statuses, revisions and the 124 legacy YouTube fallbacks are byte-identical,
   and Phase 2b video generation stays paused.

## 2026-08-10 - Accepted pre-release scope for bodyweight and alternative volume

1. **The current raw-tonnage limitation is accepted for internal pre-release
   testing.** Readiness continues to use `reps * load_kg`; no unreviewed
   coefficient or bodyweight estimate is introduced into the shipped history.
   Product copy must not represent this value as total mechanical work for
   bodyweight movements.

2. **Later remediation is limited to Squat, Bench, Deadlift, and OHP anchor
   volume.** Alternatives require explicit movement-to-anchor mappings and
   owner-reviewed coefficients. A reviewed bodyweight alternative uses entered
   added load plus the most recent valid bodyweight measurement on or before the
   session date. Missing bodyweight fails closed. The complete decision and
   non-decisions are recorded in
   `docs/decisions/FOUR_LIFT_EQUIVALENT_VOLUME.md`.

3. **No coefficient is inferred from existing capability or prefix data.** The
   capability graph encodes progression families, while condition-prefix
   multipliers encode a different model. Neither is evidence for leverage or
   stability equivalence, so this checkpoint does not alter readiness math.

## 2026-07-31 - Completion-action evidence limits

1. **A mean-only completion signal is direction-blind.** Equal-average
   improving and worsening shortfall histories produce the same candidate
   action. This is an accepted measurement limit, not a tuning defect.
   Completion authority remains dormant while the connected device has zero
   eligible finalized outcomes. If real data later shows that direction must
   affect control, a separately ratified slope/recency term and finite sweep
   will be required; it must not be smuggled into the threshold.

2. **Skipped-slot identity is not durable.** `session_outcome` persists only
   `skipped_slot_count`, not the identities or movement patterns of skipped
   slots. The migration-free observer therefore excludes an entire session
   whenever `skipped_slot_count > 0`, rather than fabricating pattern
   attribution. This further shrinks the evidence pool. Before completion
   becomes the live beginner control signal, real usage may justify a migration
   that freezes per-slot skip identity.

## 2026-07-31 - Open defect: bodyweight work is invisible to readiness load

1. **Status: open; coefficient remediation deferred pending evidence.** A
   bodyweight set records only added external load and correctly defaults that
   input to `0 kg`. However, `set_record.tonnage_kg` is generated as
   `reps * load_kg` (`001_mechanical_input.sql:84`). A bodyweight-only set
   therefore contributes zero tonnage to `mech_daily`, the acute/chronic load
   ratio, and `state_vector.load_component`, regardless of the athlete's body
   mass or completed reps.

2. **Impact is concentrated in the beginner path.** Beginners are deliberately
   eligible for bodyweight and dumbbell work, so the profiles most likely to
   rely on bodyweight training have the least complete readiness-load signal.
   No bodyweight coefficient will be invented without data. Remediation needs
   a separately ratified effective-load model and recalibration evidence.

## 2026-07-30 - Kinematic Autopilot R1/R1a authority envelope

1. **The final +2.5 macro-cycle RPE-raise budget is a corrective-overlay bound.**
   R1/R1a first established a +1.0 fail-closed bound; C6B then ratified the
   finite relaxation to `0.5,0.5,0.5,0.5,0.5,0,0,0`. Planned progression still
   comes from `progressionEngine` and the `SCHEMES`/`PHASE_MODS` tables. The
   final schedule disables only additional upward autopilot correction after
   macro block 5; it does not stop athletes progressing on plan.

2. **Unknown macro position fails closed.** `deriveControlAction` requires the
   persisted `macroBlockIndex`, and its runtime guard gives absent or
   non-finite values no positive RPE allowance. Corrupt state cannot reopen
   upward authority.

3. **R2 authority obligation discharged by C6B.** After correcting the
   deload/window observer straddle, the deterministic 2,385-case family was
   re-run at `1.0`, `2.5`, `3.0`, and unbounded authority. Francis preferred
   `3.0` for a six-block, roughly 24-week coaching-learning window, but its
   applied-block `mixed` population rose from 401 to 463 toward the unbounded
   control, so C6B rejected it under the predeclared early-warning rule. The
   authorized next-lower `2.5` value was selected: it preserves the baseline
   historical and applied classification assignments, with zero upward
   saturation, zero limit cycles, and green historical counterexamples.
   Unbounded authority remains a NO-GO because it introduces one deterministic
   decision-boundary limit cycle and raises historical `mixed` from 389 to 562;
   R2 did not make the finite R1 authority envelope redundant.

4. **C3 aggregates restated under the corrected applied-block classifier.** The
   isolated pre-R1/pre-R2 replay reproduced the historical labels exactly, then
   changed the primary headlines from 14 to 7 limit cycles and from 1,711 to
   1,687 saturated cases: 1,445 upward and 242 downward. The explicit
   stationary action tables, zero-noise examples, and pinned counterexamples
   are unchanged, so the C3 NO-GO finding and both remediations still stand.

## 2026-07-30 — Kinematic Autopilot C4 expected-failure gate

1. **Controller stability is not demonstrated.** C3 found six
   stationary-template limit cycles and nominal gain-3 upward saturation. The
   product must not claim stability while this defect remains open.

2. **The C4 gate intentionally reports seven XFAIL cases.** These are temporary
   evidence pins, not desired behavior contracts. An unexpected pass makes the
   gate red so the remediation must deliberately convert the affected case to
   an expected pass. The healthy/niggle override and two low-frequency
   thin-data cases remain ordinary expected-pass assertions.

3. **No shipped controller behavior changes at C4.** Remediation is sequenced:
   first a cumulative RPE authority budget (option 3), then a phase-aware trend
   reference (option 4), each behind its own checkpoint.

## 2026-07-17 — Phase 18 (Training Decision Record)

1. **The rewards roadmap is superseded by neutral, immutable session outcomes.**
   Phase 18 records one of followed_plan, adapted_session, stopped_safely, or
   session_recorded; it does not award points, badges, streaks, levels, ratios,
   or adherence scores. Classification uses only athlete-controlled dose
   (sets, reps, or seconds). RPE, load, band choice, rest behaviour, training
   age, and session mode remain evidence/context and are never judged.

2. **Recognition is prescription-inert by construction.** The outcome engine is
   pure and the store writes its decision only during atomic session
   finalization. APRE and state-vector updates remain independent existing
   paths, driven from the session's persisted planned origin and logged work;
   neither reads nor branches on session_outcome.

3. **Empty manual stops are disposable.** A zero-set outcome is durable only
   when a persisted niggle, pain, or safety directive halted the session.
   Empty completions and accidental zero-set manual stops delete the session
   shell and create no outcome row.


## 2026-07-12 — Phase 15 (Onboarding + Coach Mode)

1. **Coach Mode multi-athlete support is DB-FILE-per-athlete, not a migration.**
   The mandate ("several profiles running different people at the same time")
   requires isolated training HISTORY, which 013's profile_slot (profile-only
   snapshots) cannot provide. Implemented as `openKineticsDb(dbName)` + a
   document-dir JSON registry (`coach_athletes.json`). The registry selects
   which database to open, so by construction it cannot live inside one —
   the same bootstrap reasoning as the embedder MODEL_PATH. profile_slot keeps
   its shipped semantics (per-athlete profile PRESETS; the debug workflow).
   Registry invariants are machine-checked by the new `verify:coach` gate
   (13th gate): default athlete pinned to the legacy file forever, total
   parse (corrupt registry can never brick boot), no path escapes, active/
   default/last undeletable.

2. **Onboarding trigger is `athlete_profile.updated_at_ms = 0`, not a new
   column.** The stamp is set by the FIRST saveProfile and by nothing else, so
   "never saved a profile" ≡ "never onboarded" — no migration, correct for
   fresh installs AND brand-new Coach Mode athlete files; existing installs
   (stamp > 0) never see the wizard. Wizard answers commit in ONE
   completeOnboarding() save: an abandoned wizard can never persist a partial
   profile.


## 2026-06-15 — Phase 13 Step 4 (Autopilot Integration & Block Wiring)

1. **`mech_daily` is NOT the per-pattern flaw source (the mandate said "pull from
   mech_daily and 015_set_prefix").** `mech_daily` is a DATE-keyed cross-movement
   rollup with a single weighted RPE — it has no pattern dimension and cannot
   yield per-pattern ΔE. Per the derivation's §1 read budget ("windowed
   set_record/niggle aggregates"), the per-pattern signal is sourced from
   `set_record ⋈ session(date) ⋈ movement(pattern) ⋈ planned_slot(target_rpe) ⋈
   set_prefix(effective_load_kg)` + `niggle`. `mech_daily`/`state_vector` provide
   the calendar + ACWR context only, and stay **read-only** (invariant 6 held).

2. **ΔE join is by `(session_date, movement_id)`** — there is no FK linking a
   logged `session` (001) to a prescribed `planned_session` (007). The store's
   derived table dedups multiple matching slots with `MIN(target_rpe)`
   (deterministic; the conservative pick). Attenuation base is
   `set_record.load_kg` (`set_prefix` stores only the effective load).
   **Accepted limitation (adversarial review):** if a block is REGENERATED
   mid-cycle, two blocks can hold plans on the same past window date, and
   `MIN(target_rpe)` may match a set against a stale block's target — bounded
   impact given the controller's ±0.5 RPE / ±1 set authority, the φ deadband,
   and the `MIN_OBSERVATIONS` gate; exact per-block targeting is a future
   refinement.

2b. **The flaw window is the FIXED 21-CALENDAR-day grid, not the sparse set of
   materialized `state_vector` dates** (adversarial-review fix). Using only
   days that have a `state_vector` row would (a) DROP a niggle reported on a
   pure rest day and (b) collapse the EMA recency grid to per-observed-day
   instead of per-calendar-day. The store now builds the window from
   `demoDates(today, 21)` and fills rest days with a neutral `state_vector`
   placeholder (F reads only the window length). Niggle days are bucketed in
   LOCAL JS (`localDateOf`, mirroring `startOfTodayMs`), never SQLite UTC
   `date()`, so they agree with session/state_vector dates and the halt gate.

3. **Halt → recovery = every week deloaded** (reuses the verified deload math:
   sets ≈ halved, RPE = wave[0]−1.0, schema heat ignored), `phase='deload'`,
   and ALL per-pattern corrections suppressed. This "snaps to the neutral
   recovery template, drops volume, bypasses progressive overload" without new
   untested code. The block-level halt fires on a severe ACTIVE niggle
   (`severity ≥ EXPERIENCE_SEVERITY[age].haltMin`).

4. **Per-pattern set deltas: −1 on every occurrence, +1 ONCE per pattern.** A
   capacity-deficit reduction applies to every non-deload slot of the pattern
   (conservative, floored at 1 set); a latent-headroom addition applies to the
   pattern's first occurrence only — so the controller's block-wide `+2` cap
   (`blockAddedSets`) is preserved even though a pattern recurs across sessions.
   Corrections never touch the deload week (it is sacred) or locomotion rounds.

5. **The daily-grain `deriveDailyAdjustment` composition into the LIVE
   prescription path is DEFERRED.** Step 4 wires the BLOCK-level corrections
   (the forward-facing `planned_slot` generation IS the forward write; immutable
   by construction — the autopilot path only SELECTs history and INSERTs future
   `planned_*`, never UPDATEs `session`/`set_record`). Folding the autopilot's
   daily `AdjustmentVector` (load_modifier) into `derivePrescription`'s verified
   three-layer chain is a separate, higher-risk integration that warrants its
   own step + safety review — not bundled here. `deriveDailyAdjustment` remains
   exported and available; today's daily vector still flows through the
   unchanged `derivePrescription`.

6. **No new CI gate.** Step 4 EXTENDED the existing verifiers (`verify:blocks`
   [16] block wiring, `verify:autopilot` [11] window projection, `verify:store`
   SQL + wiring tripwires) rather than adding a gate — `verify:all` stays at 12.

## 2026-06-15 — Phase 13 Step 3 (Kinematic Autopilot)

1. **The autopilot is a NEW isolated module (`packages/inference/src/
   kinematicAutopilot.ts`), not edits to `conditionEngine.ts` /
   `blockGenerator.ts`.** The mandate explicitly permitted "the appropriate
   new isolated modules within /inference." Isolation keeps the verified
   Step-6 boundary (blockGenerator) untouched and matches the per-engine
   module pattern (blockGenerator / substitution / conditionEngine /
   derivePrescription each stand alone). `F` and `u` are pure and standalone,
   exactly as `conditionEngine` landed in Step 1.

2. **`verify:all` is now 12 gates, not 11.** A new `verify:autopilot` gate
   was added (the project rule: every layer ships a runnable verifier — the
   same way `verify:biometrics` made it 11). It proves all six derivation
   invariants with analytic φ pins. The mandate's "11-Gate" refers to the
   pre-existing suite; the autopilot gate is additive.

3. **"Step 3" per THIS mandate is the forward-looking PRESCRIPTION autopilot,
   which explicitly PRESERVES `mech_daily` / ACWR — it is NOT the
   effective-tonnage→readiness integration.** The mandate forbids editing the
   backward-looking rollup triggers ("Volume history must remain completely
   pure"). So `F` reads `effective_load_kg` only as a per-set condition
   ATTENUATION weight inside the flaw signal; the raw tonnage / ACWR /
   readiness pipeline is never touched (invariant 6). Folding effective
   tonnage into readiness remains deferred — the bifurcation stands.

4. **The control action lands STANDALONE; live block-generation wiring is
   deferred.** `deriveControlAction` / `deriveDailyAdjustment` produce bounded
   corrections and a daily `AdjustmentVector`, fully verified, but
   `generateBlock` does not yet consume a `ControlAction` (mirrors Step 1,
   where `conditionEngine` shipped standalone before being wired). The
   PDF §2 block-level `target_rpe` clamp to `[5.0, base_rpe_cap]` is the
   downstream block consumer's job; `deriveControlAction` emits only bounded
   ±0.5 RPE deltas, and `deriveDailyAdjustment` already clamps the daily
   `rpe_cap` to `[5.0, 10.0]` — so every emitted delta is bounded today.
   `deriveControlAction(report, profile, macroPhase)` keeps the mandate's
   3-arg signature (the PDF folded `objective`/`macroPhase` into `profile`);
   `profile`/`macroPhase` are part of the operator contract for that future
   wiring (`void`-marked until then).

5. **Source discrepancies, resolved.** The mandate cited
   `./docs/Kinematic_Autopilot_Derivation.pdf` (33 pages); the actual file is
   `docs/Kinematic Autopilot Math Derivation - DeepSeek.pdf` (31 pages). The
   operator also supplied a clean text mirror
   (`docs/Kinematic_Autopilot_Derivation.md.txt`) — used as the source of
   truth, since PDF text-extraction had dropped the reciprocal in the
   attenuation weight `w_p = mean( 1 / max(1, eff/base) )`. The reciprocal is
   load-bearing (a hard condition ATTENUATES, not amplifies, the deficit
   reading) and is implemented per the clean mirror.

## 2026-06-12 — Phase 11 step 1 (Health Connect telemetry)

1. **RHR lands in the EXISTING `hrv_daily.resting_hr` column** — no new
   table; 002 already modeled it. Consequence: a day with an RHR reading but
   no HRV sample can only update an existing row (rmssd_ms is NOT NULL by
   CHECK); RHR-only days are dropped by design rather than fabricating an
   HRV value.

2. **Unstaged sleep is estimated at 92% efficiency, not 100%**
   (`UNSTAGED_SLEEP_EFFICIENCY = 0.92`, population median). A session with
   no stage data treated as fully asleep would flatter the sleep component
   of readiness — against the conservative house posture. Staged sessions
   use real stage math (awake/out-of-bed/awake-in-bed excluded).

3. **Android minSdkVersion 24 → 26**: the Health Connect client library's
   floor. Drops support for Android 7.x devices (≈2016-era); Health Connect
   itself needs Android 9+ anyway, and 26 keeps 8.x users on the
   subjective-only path rather than excluding them.

4. **Read-only health scopes.** The manifest declares only READ permissions
   for HRV / resting HR / sleep; the app never writes health data. The
   aggregation layer is pure TS exercised by gate 11 (verify:biometrics) —
   the native adapter is a thin wrapper whose every failure path returns
   null/false/[] (graceful degradation by construction).

## 2026-06-12 — Phase 10 (multi-schema generator, absolute loads, cost matrix)

1. **"Migration 008" landed as 009** — 008 shipped as the taxonomy scaffold
   in v0.9.1 before this mandate arrived; the chain is append-only.

2. **`schema_type` lives in a `block_meta` side-car, not on `training_block`.**
   ALTER TABLE ADD COLUMN is not idempotent under the runner's self-heal
   re-apply, and rebuilding training_block would cascade-drop every planned
   session. block_meta also carries the 32-week macro position
   (macro_block_index/macro_phase) and the peak_shifted flag.

3. **1RMs are movement-keyed, not a fixed Big-4 enum.** `one_rep_max` keys on
   movement_id (any movement can carry a max — APRE needs that); the ATHLETE
   UI exposes exactly the Big 4. RPE/reps → %1RM is pure TS (Epley:
   pct = 1/(1 + totalReps/30), 2.5 kg rounding) — no percentage column on
   planned_slot; absolute APRE adjustments persist in `slot_override` with a
   mandatory human-readable reason the UI shows verbatim.

4. **APRE reactive mutation requires a 1RM for the movement.** Without an
   absolute base the "increase the target load" instruction has no defined
   arithmetic; movements without a max are skipped (the athlete sees targets
   only where maxes exist). +2.5 kg per 2 surplus reps, capped +7.5/week,
   never fires from week 4 (the next block re-derives from scratch).

5. **The deadlift auto-regulation gate shifts the whole peak block** (deload
   inserted week 1, peak realization week 4), not a deadlift-only lane —
   peaking the hinge on an overreached athlete while squatting heavy in the
   same week would be incoherent. Gate: ACWR > 1.5 at PEAK-phase generation
   time only; null telemetry never shifts.

6. **The hybrid tax generalizes beyond the mandated hybrid+APRE pair**: any
   schema whose fatigue cost reaches the threshold (WAVE/STEP in their hot
   phases) pays the same 1-set accessory tax; APRE pays 1-2 everywhere.
   Machine-pinned: hybrid APRE < hybrid LINEAR accessory sets, strength
   unaffected.

## 2026-06-12 — Pre-Phase-10 polish (positive triage, gate removal, taxonomy)

1. **The forced pre-session check-in gate is REMOVED (supersedes Phase 9
   entry 3).** Field testing showed it as logging friction. START SESSION is
   instant again on both COACH and SESSION. The safety floor is preserved at
   a deeper layer than the old gate ever was: an operative halt blocks
   starting inside the STORE ACTION itself (plus both UIs), and the ad-hoc
   subjective report remains one tap away on COACH.

2. **Positive sentiment is an identity pass-through by construction.**
   No-op guardrails (load ≥ 1, sets ≥ 0, cap ≥ 10, no halt) are skipped when
   selecting the operative report inside `derivePrescription` — "it felt
   good" can never present as GUARDRAIL APPLIED. The UI acknowledges with a
   minimal positive card, and only when no restrictive report from earlier
   the same day still governs (a positive afternoon report must not mask a
   morning DOMS damping). Machine-pinned in verify:policy [6].

3. **ExRx taxonomy is a side-car table (008), not a movement.pattern
   rewrite.** The shipped pattern CHECK cannot be widened (append-only
   chain). `movement_taxonomy(category, implement, family)` scaffolds
   Phase 10's external training laws; the block generator intentionally does
   not read it yet.

4. **"One generic exercise per category" = taxonomy rows mapped onto EIGHT
   EXISTING canonical movements** (Competition Bench→push, Barbell Row→row,
   Deadlift→hinge, Competition Squat→squat, Plank→core, Walking
   Lunge→unilateral, Band Pull-Apart→accessory, Road Run→cardio) — no
   placeholder "Generic Push" names polluting the user-facing library.

5. **Injury/mobility notes now persist on every keystroke** (field-tested:
   blur/tab-switch ordering could drop input committed only on end-editing),
   with the example text rendered as a permanent hint below each box.

## 2026-06-12 — Phase 9 mandate (hybrid profile, equipment filters, block engine)

1. **`user_profile` superseded by a NEW `athlete_profile` table, not widened
   in place.** SQLite cannot alter a CHECK constraint and shipped migrations
   are append-only by contract. Every in-place rebuild pattern
   (CREATE v2 → copy → DROP → RENAME) is either non-idempotent under the
   runner's self-heal re-apply or silently resets new columns. Migration 007
   creates `athlete_profile` (objective CHECK gains `'hybrid'`,
   `equipment_access` enum replaced by an `equipment_inventory` JSON list),
   copies the legacy row once via INSERT OR IGNORE (legacy enum mapped to an
   inventory bundle), and drops `user_profile`. Machine-verified: upgrade
   carries customized data; a forced self-heal preserves a hybrid objective
   and custom inventory byte-identical (verify:migrations [4]).

2. **Hard halts never scale with experience.** The Step-4 mandate ordered
   triage severity scaled by training_age ("milder reduction" for advanced/
   elite). Implemented for DAMPING guardrails only: halt guardrails (sharp
   pain, dizziness, chest symptoms) pass through `scaleGuardrailForExperience`
   unchanged at every age — a hard stop is a medical posture, not a tunable.
   Also beyond the mandate's letter: positive no-op guardrails are identity
   (an elite's "feeling great" must not be tightened by the 8.0 ceiling), and
   any flagged report ceilings at RPE 8.0 regardless of age. All pinned in
   verify:policy [5], including composition never exceeding the base.

3. **The SessionScreen "side door" is closed.** The mandate gated only the
   BlockScreen's Start Session behind the pre-session check-in. Leaving
   SessionScreen's empty-state START as a direct path would have made the
   gate decorative; that button now routes to COACH (the gate), with the
   direct call kept only as a no-router fallback. One start path, one gate.

4. **Block engine lives in new tables; `macro_cycle`/`micro_cycle` are
   untouched.** Their CHECK enums are shipped (goal lacks 'hybrid' et al.)
   and they are the demo athlete's historical periodization record. The
   4-week macro-cycle maps to `training_block`/`planned_session`/
   `planned_slot` (STRICT, FK cascade, CHECK-pinned domains).

5. **Strictness over substitution in generation.** When the inventory cannot
   support a pattern, the slot is dropped and a warning recorded — the
   generator never substitutes a movement whose equipment the athlete lacks.
   Swept across all 1024 inventory subsets × 8 objectives (8,192 plans,
   0 violations; verify:blocks [3]).

6. **Movement library is seeded by migration 007 (30 movements), ids 1–7
   byte-identical to the demo loader's list** (the loader now uses INSERT OR
   IGNORE). Without this a real (non-demo) install had an empty movement
   table and the block engine would generate nothing.

7. **Hybrid at weekly_frequency 1 is sport-only (`['bjj']`).** Concurrent
   training needs at least two days; the strength side returns at frequency
   2+. Keeps the machine-verified law "every hybrid block contains bjj
   sessions" true at every frequency.

8. **Step-5 adversarial audit (13 agents, 9 confirmed findings) drove a
   structural fix: the three-layer derivation is now a pure function.**
   Confirmed majors, all fixed pre-release: (a) the store's date froze at
   boot — an app left open/backgrounded past midnight kept yesterday's halt
   latched (lockout) AND persisted new reports under yesterday's date (a 7am
   red-flag halt silently vanished on the next restart). Fixed with
   `rolloverDay()` (AppState foreground listener + guards in
   startSession/reportSubjective) and `localToday()` at every persistence
   point; `lastTriage` now mirrors persistence exactly (cleared when no
   report is operative). (b) `moreConservative` ignored `rpe_cap_max`, so
   real codebase tie pairs (soreness-doms vs technique-breakdown,
   positive-strong vs equipment-improvised) resolved by insertion order —
   the restrictive report could be silently discarded; the comparator is now
   a total order and the store query is ORDER BY report_id. (c) The audit
   snapshot composed onto the CURRENT prescription (compounding two
   guardrails, or yesterday's vector); it now derives from the same pure
   function as the operative path. (d) Mutation testing proved the layer-3
   store wiring had zero machine coverage — `derivePrescription()` is
   extracted into packages/inference, exercised against the REAL phrase
   codebase in verify:policy [6] (tie ordering, restart stability, halt
   surviving training-age edits, scaling bounds), with wiring tripwires in
   verify:store. Coverage folds: deload law now swept across all 56 plans,
   determinism across all 7 frequencies, RPE 5.0 floor pinned, scaling
   monotonicity swept over real entries (weak — the 8.0 ceiling binds).

## 2026-06-11 — Phase 8 mandate (update.txt: profiles, triage override, session UI)

1. **Profile persisted in SQLite, not Zustand-only.** The mandate says "update
   the Zustand store"; a store-only profile dies with the process. The profile
   lives in the single-row `user_profile` table (migration 006, CHECK-
   constrained) with a Zustand slice over it. Offline-first invariant kept.

2. **Profile is a prescription layer, not just data.** "Actively prevents
   overtraining" is implemented as deterministic clamps
   (`packages/inference/src/profileLimits.ts`): policy → profile limits →
   triage guardrails, every layer monotone conservative (machine-verified
   sweep, 10,368 combinations). The default profile intentionally trims
   boost-day RPE 9.5 → 9.0; pushing past 9 requires an explicit profile edit.

3. **Red-flag override is a severity FLOOR with category-aware arbitration,
   not a blanket bypass.** A confident semantic match in a curated body-state
   category (pain/illness/fatigue) outranks the generic floor — "felt a sharp
   pop" must keep the curated HALT, and a calibrated pain-mild (0.7/RPE 7)
   must not degrade to the floor (0.6/RPE 6). Mixed reports misrouted to
   positive/technique/equipment ARE overridden. Two override tiers: systemic
   language (dizziness/faintness/chest bigrams) halts; pain language floors.

4. **Exact token sets instead of the mandate's substring keywords.** Naive
   matching flags "shoulder *stab*ility", "*chest* press", "feeling *sharp*".
   Tier-1 standalone tokens, Tier-2 tokens requiring body-region co-occurrence,
   chest as bigrams only, and a one-token negation lookbehind ("no pain")
   added beyond mandate. Documented residual conservative false positive:
   "snapped the bar off the floor" flags (fails toward safety).

5. **Similarity percentages removed from UI but kept in the database.** The
   mandate's "1.0 (100%)" is implemented as confidence semantics (override is
   treated as fully confident), not a stored fake score — `similarity` stays
   the true cosine (or NULL on the keyword-only path) for codebase curation.

6. **The keyword safety layer is embedder-independent.** The report input is
   no longer hidden when the ML runtime is unavailable; `resolveReport(text,
   null)` provides the full deterministic path. This exceeds the mandate but
   is the point of a lexical layer.

7. **"Remove the swipeable movement cards"** — no swipeable cards existed
   (the prior UI was a chip picker). Interpreted as: replace the picker with
   the workout-overview nav (plan slots + logged/planned badges + out-of-order
   select + swap). Planned sets per slot derive from the prescription's
   `set_modifier` (first UI consumer of that number).

8. **Halts now survive app restart** (beyond mandate, required for safety
   coherence): the operative prescription is a pure derivation from persisted
   state (profile + today's `subjective_report` rows), recomputed on boot —
   nothing safety-relevant lives only in memory.

## 2026-07-13 — P16 S4: variant identity vs the 010 prepend model (audit F3/F4, ratified)

The 010 rule ("an implement variant is NOT a new row, it is a display-time
prepend") cannot carry per-implement equipment: movement_equipment attaches to
the base row, so a Cable variant of a barbell-demanding base is unreachable
for a cable-only athlete, and a BB prefix on a bodyweight base demands nothing.

Decision (Francis, 2026-07-13, after external audit): a curated variant becomes
its OWN row ONLY when its equipment differs from the base row's
(Cable Shoulder Press, Dumbbell Squat). Variants whose implement is already
representable AND whose equipment gap predates P16 stay prefix-encoded with no
new row (Barbell Glute Bridge, Barbell Walking Lunge) — their barbell demand
remains invisible to the equipment filter; this hole is inherited from the 010
model, documented here, and scoped for a future per-prefix-equipment design if
it ever bites on-device.

Also ratified same session: the plan's beginner whitelist ("Beginner +
whitelisted Intermediate staples") ships as movement_beginner_whitelist with 8
dumbbell/cable staples — Romanian Deadlift was proposed and DROPPED by the
rule's own "no barbell for beginners" clause (verify:library caught the
contradiction). Enforced in blockGenerator, substitution L1/L2/L3, and the
SessionScreen picker; machine-checked in verify:blocks + verify:library.

## 2026-10-13 — Systemic language outranks a confident curated match that does not halt

`redFlag.ts` stated two rules: a flag beside a confident match in a curated
body-state category means the curated entry wins; and systemic language
(dizziness, faintness, chest symptoms) is a halt, not a floor. When both
applied and the curated entry only restricted, the code followed the first,
so a report such as "sore and feeling faint" left without a halt.

Decision: in that one case the systemic halt stands. A curated entry that
already halts is kept as it is. A pain word gains no such precedence: the pain
floor still yields to a confident curated match. No keyword, phrase, threshold
or entry changes.

Known price: the keyword scan's negation check looks one word back, so "not
feeling dizzy" beside a routine match now halts where it used to restrict, and
a halt cannot be undone by the severity rating. Repairing the negation check
would loosen symptom handling and is deliberately not part of this change.

Evidence and its limit.

Verifiable in this repository: `npm run verify:semantic`. On this change it
passes these checks, and with the rule switched off five of them fail (the
first, the three live reports and the trade-off):
- "fixed inputs: systemic language beside EVERY confident curated entry that
  does not halt is a systemic halt";
- "systemic language beside a routine match halts: ..." for three reports, each
  preceded by "precondition: the match alone is confident, curated and does
  not halt";
- "a curated match that already halts keeps its own entry and wording", "a
  pain word beside a confident routine match is still not raised to the pain
  floor", "a denial the one-word negation check catches is read as it was";
- "KNOWN TRADE-OFF: a denial two words back ("not feeling dizzy") beside a
  routine match now halts".

NOT VERIFIED from this repository: on a private benchmark of 378 open notes
the change was measured to recover two halts and to lose or add nothing else.
That benchmark and its run record are not part of this repository, so the
figure cannot be checked here, and nothing here depends on it. It is in any
case too few notes to qualify by that benchmark's own promotion rule, so this
change ships outside that route, as an explicit exception.

It carries no clinical claim.

Authority: proposed on 2026-10-13 after the owner deferred the choice; it
takes effect, and is ratified, by the owner's merge of the pull request that
adds this entry. Machine-checked in verify:semantic, with fixed inputs and
through the live embedder, including the known price.

## 2026-10-13 — A suspension also withholds the autopilot's effort raise (exception to 058)

Migration 058's header says of a suspension: "It freezes the macro position.
That is all", and that it "adds no modifier of its own" to the safety
machinery. From this change a block GENERATED while a suspension is open is
also denied the autopilot's positive RPE grant.

Why: the 2.5 ceiling on effort raises per macro-cycle
(`MAX_MACROCYCLE_RPE_RAISE`, frozen in the calibration registry) is enforced
by macro position, and a block generated during an episode consumes no
position (S6(b)). Each such block was therefore offered the frozen position's
half point again; six at one position summed to 3.0. The two rules were
ratified a month apart and nothing tested them together.

Scope: the positive RPE grant only. Cuts, the autopilot's set corrections,
substitution, the rehab effort ceiling and halts are unchanged (the session-time
fit follows the effort targets actually planned, as it always has, so a session
at its limit may keep a set a raised target's longer rest would have trimmed); training continues; the position is
frozen and resumed exactly as before; no constant, migration or storage
changes. 058 is shipped and is not edited. The gate sits at block generation
in the store (one read of the open episode, one typed input to the generator),
not in the suspension path.

Authority: proposed on 2026-10-13 after the owner deferred the choice; it
takes effect, and is ratified, by the owner's merge of the pull request that
adds this entry. Rationale and the options not taken:
`docs/decisions/SUSPENSION_RPE_RAISE_2026-10-13.md`. Machine-checked in
verify:autopilot, verify:blocks, verify:store and
`SuspensionRpeRaise.test.js`.

## 2026-10-31 — Backup import copy failure wording (PR 86)

CodeRabbit thread 4404278406 flagged two new user-facing strings with no ruling
behind them: `'Safe backup import is unavailable. Update the app before restoring.'`
in `apps/mobile/src/state/backupStore.ts` and `"The selected backup could not be copied safely."`
in `apps/mobile/android/app/src/main/java/com/athletekinetics/BackupCopyPackage.kt`.
The owner asked: can both reuse "The selected backup could not be copied into private app storage."?
On 2026-10-31 the owner answered: "Yes, reuse it". Both locations now use
`"The selected backup could not be copied into private app storage."`, and
"Update the app" was dropped because a missing native module is not always
caused by an old app.

## 2026-10-31 — A goal program due for review does not block planning (PR 92)

CodeRabbit thread 4428183136 asked whether a `review_due` program should open
the program editor from "Plan the next block" and "Set up a four-week block",
or keep the athlete on goal reassessment first. On 2026-10-31 the owner
answered: "For now dont prompt the athlete". Both buttons open the program
editor for any program, including `review_due`, as the card's secondary
button already did. The existing "Reassess goal" card is unchanged. The owner
also asked for a way to tell when an athlete is off track (for example,
perceived effort climbing faster than the plan expects, with some allowance
for normal variation) so the engine can realign the program; that is recorded
as a separate design question, not built here. Onboarding now tells athletes
they can change their goals at any time in Athlete Profile (PR 99).

## 2026-10-31 — Beta product decisions: broad holds explained, honest discomfort wording, plan-first empty starts

1. **One held exercise locks the whole Plan tab (safety-4):** "Explain it". Keep the broad hold. Explain it on screen.
   - **Finding (`safety-4`):** A narrow movement-scoped or activity-scoped hold (`targetKind: 'movement'` or `'activity_*'`) matches `targetKind: 'all_prescription'` in `evaluateTrainingSupport`, placing whole-prescription surfaces (`BlockScreen` and unscheduled `TodayScreen`) on hold.
   - **What changed:** Added store helper `isBroadHoldFromNarrowScopes` (backed by `healthSupportStore`'s captured holds and `getTrainingSupportDecision`'s `holdIds`) to detect when a held decision on a whole-prescription query comes only from narrow-scope holds (movement or activity scopes, not `all_prescription` and not `unresolved`). When true, `TrainingSupportNotice` renders the additional explanation line (`This note covers specific exercises or activities. The coach cannot yet tell which suggestions it affects, so all suggestions stay on hold.`) after `SUPPORT_HELD_MESSAGE` on `TodayScreen`, `BlockScreen` and `ReadinessScreen`.
   - **Unchanged boundaries:** Thresholds, hold matching (`sameTarget`), and stops are unchanged pending the clinical review (D10, SC-06, SC-08). Never suggests deleting a note to release suggestions.

2. **The discomfort button promises an alternative it doesn't always give (session-2):** "Honest wording now". Same numbers and same stops; honest labels and feedback. The thresholds wait for the clinical reviewer.
   - **Finding (`session-2`):** The "Report discomfort" form in `SessionScreen.tsx` labelled its primary button `Find an alternative` below severity 8 and `Stop session` at 8, whereas the store and runner use `EXPERIENCE_SEVERITY` per tier (beginner triage 5 / halt 8, intermediate 4/8, advanced 3/7, elite 3/6).
   - **What changed:** `SessionScreen.tsx` computes the athlete's halt threshold from `EXPERIENCE_SEVERITY` using the runner's `runnerTierForTrainingAge` mapping. The chips (`Mild` 4, `Moderate` 6, `Stop` 8) and their values are unchanged. The primary button reads `Save report and stop session` at or above the athlete's halt threshold and `Save report` below it; at or above the halt threshold the caption `At this level the session stops for today.` appears under the chips; and after saving, when neither the substitution sheet opened nor the session halted, `Report saved with this session.` is shown where the form was.
   - **Unchanged boundaries:** Thresholds, hold matching (`sameTarget`), and stops are unchanged pending the clinical review (D10, SC-06, SC-08).

3. **An empty free-form start dead-ends (session-5):** "Plan first". Before an empty session would start, offer Plan or Cancel.
   - **Finding (`session-5`):** Starting an unplanned (`free_form`) session when there is no plan for today and no eligible prior logged session to repeat created an empty session with no way to add movements on the workout screen.
   - **What changed:** Factored free-form history seeding in `useStore.ts` into `seedFreeFormSessionPlan` and exported the side-effect-free helper `freeFormStartIsEmpty(): boolean`. Unplanned session entry points (`TodayScreen.tsx`, `BlockScreen.tsx`, and `SessionScreen.tsx`) check `freeFormStartIsEmpty()` first and, when true, show the inline card (`Nothing to start yet` / `There is no plan for today and no earlier session to repeat. Build your plan first.`) with `Go to Plan` and `Cancel` instead of starting an empty session. Already-open empty sessions in `SessionScreen.tsx` now read `No movements are planned yet.` and `Finish this session, then build your plan on the PLAN tab.`.
   - **Unchanged boundaries:** Thresholds, hold matching (`sameTarget`), and stops are unchanged pending the clinical review (D10, SC-06, SC-08).

## 2026-10-31 — A swap after logged sets keeps them and adds a new row

1. **Owner's ruling (2026-10-31, in chat):**
   "if its already logged then it means it be executed so dont delete the data , just keep the data ... have the volume / tonnage count (say they dont bench press and swap to db bench, if they did 2 sets , then keep that, but for the swap just blank out the movement (make it like there is a shadow covering it but you can barely see the writting still to show that this movement had been changed but have the user select the number of sets remaining as the new movement set number"

   Asked "a new row in today's session, or a whole new session?", the owner answered: "New row, same session".

2. **What changed (supersedes the earlier `4ceb13f2` in-place replacement rule when at least one set is already logged in the slot):**
   - **Store and schema:** Migration `073_session_slot_replaced_by.sql` adds the side-car table `session_plan_slot_replacement` (`session_plan_slot_id` primary key, `replaced_by_session_plan_slot_id` `UNIQUE`, both foreign keys `ON DELETE CASCADE`, and a CHECK that a slot cannot replace itself). `session_plan_slot` gets no new column: `ALTER TABLE ... ADD COLUMN` cannot be re-applied when self-heal replays the chain (`verify_migrations.mjs` replays it twice). It is wired through `migrations.ts`, the `migrationRunner.ts` sentinel, `schemaContract.ts`, `MIGRATION_LINEAGE.json`/`.md` and the database, migration and backup verifiers. When at least one set is already logged in the slot, both `swapMovement` (`applyRegression` → `swapMovement`) and `applyDaySwap` validate the athlete-chosen replacement set count as an integer from 1 to 6 (refusing anything else without writing), shift later `session_plan_slot.slot_index` rows up by one in descending order inside the same transaction, insert a new `session_plan_slot` row at `slot_index = original + 1` carrying the replacement movement and the same provenance, target, RPE, source planned slot, override load/reason, and `original_movement_id` as the in-place swap, set the original row's `planned_sets` to the count the runner keeps for it (the logged rows when there is no runner), insert one `session_plan_slot_replacement` link row, and advance the runner (`replaceSlotAfterLoggedSets`) so the original slot finishes at that count and `slotIndex`/`setIndex` point at set 1 of the new slot (while still applying `SUBSTITUTE`). The empty-session discard and the training-data reset delete the link rows explicitly. Restart (`restoreRunnerCheckpoint` and store boot/resume) reproduces the same state.
   - **Choosing the set count (`SessionScreen.tsx`):** When the current slot has at least one logged set, selecting a day-swap option or an easier variant in the substitution sheet opens the set-count picker (`Sets of {new movement name}`, caption `{n} logged {set|sets} of {original movement name} {is|are} kept.`, chips `1` to `6` with preselected value `clamp(plannedSets - loggedSets, 1, 6)` and accessibility labels `{k} {set|sets} of {new movement name}`) before applying the swap on confirm; cancel/close changes nothing.
   - **The shaded row (`SessionScreen.tsx`):** Any slot row with `replacedBySessionPlanSlotId !== null` renders at `opacity: 0.4`, keeps its movement name and logged set values readable, shows `Swapped for {new movement name} · {n} {set|sets} logged`, is not selectable as the current slot, and has an accessibility label starting with `Swapped for {new movement name}`. The completion screen and summary list both the original row (with its logged sets) and the new row (with its own).

3. **What did not change:**
   - Logged sets in `set_record` are never deleted, moved, or re-attributed; they continue counting toward volume and tonnage.
   - When no set is logged in the slot, both `swapMovement` and `applyDaySwap` remain in-place on the existing `session_plan_slot` row and the substitution sheet behaves exactly as before.
   - Future slot disposition (`planned_slot_disposition = 'swapped'`) for day swaps continues to be written inside the same transaction.
   - Every hold and hard stop stays as it is: swaps still go through `requireTrainingSupport`, the access check, and `permittedForProfile` unchanged.

## 2026-11-05 — A halt row with no matched entry: the in-session Stop day halt (#179)

1. **Ruling (2026-11-05):** "a Stop reached through 'Report discomfort' sets the day halt that a Plan report at halt level sets: every start is blocked today and every screen shows the halt. A manual 'Stop session' does not halt the day." Decision record: `docs/decisions/IN_SESSION_STOP_DAY_HALT_2026-11-05.md` (PROPOSED).
2. **The deviation in the halt data model:** until now every `subjective_report` row with `halt = 1` had a matched phrase entry, and `computePrescription` read only rows with `matched_entry_id IS NOT NULL`. A Stop-level in-session report is a region and a severity, not matched text, so its halt row has `matched_entry_id = NULL`. `computePrescription` now reads those rows too and applies them as a recorded halt under one fixed in-app entry (`SESSION_REPORT_STOP_ENTRY`, `apps/mobile/src/state/sessionReportStop.ts`), and sets that halt even when there is no readiness vector. A NULL-match row with `halt = 0` is still a rejected report kept for curation; only `halt = 1` rows are read as a halt.
3. **Not changed:** no migration (the 005 schema already allows the row), no change to `phrase-codebase.json`, the keyword layer, the severity gate, `EXPERIENCE_SEVERITY`, the runner or `derivePrescription`.

## 2026-11-21 — Stream 2 safety reader core (`m10-r15-reader-seed3`, `r15/denial-floor`) staged behind PR 1/3 (unwired library code)

1. **Owner authorization & staged rollout (2026-11-21):**
   - Policy selection (`r15/denial-floor` on `m10-r15-reader-seed3`) authorized 2026-11-21; single sealed holdout evaluation authorized 2026-11-21 with `overlapDisposition = "document"` for three disclosed train-to-train matches (`0` matches against `dev` or the Ask bank); staged separate PR rollout directed 2026-11-21.
   - **Shipped runtime boundary (`AGENT_WORKFLOW.md` §1.2):** PR #386 (PR 1/3) adds only pure, unwired inference library modules (`denialGrammar.ts`, `safetyReader.ts`, shared `SerializedOrtScheduler` in `onnxEmbedder.ts`, and `verify_safety_reader.mjs`). **Today the sentence embedder remains the only model shipped in the mobile runtime.** One existing wrapper failure-path behavior changes in PR 1/3: `createLazySingleFlightEmbedder` (`onnxEmbedder.ts`, used by `apps/mobile/src/inference/deviceEmbedder.ts` with a private `SerializedOrtScheduler`) now latches its scheduler fail-closed after an unconfirmed native session disposal rejection (preventing a leaked native session from co-residing with a newly allocated session) and isolates throwing `onEvent` lifecycle sinks from session disposal and latch state. Enabling `m10-r15-reader-seed3` in `apps/mobile` remains gated on PR 2 (immutable asset delivery, native staging, and packaging verifiers) and PR 3 (mobile store wiring, native parity, recalculated `tools/memory-audit/budget.json` envelope with physical-device RAM evidence, and explicit Owner merge of PR 3).

2. **Measured sealed-holdout evidence (external ML lab benchmark; not part of this repository):**
   - Lock `gate_lock.json` SHA-256 `cffb0dfbb8608cf83b8c04bbcde3e24f198dfa5a030ab45fcb74a1b8d4b8da47`, reader `reader_quantized.onnx` (`22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`), pre-holdout lock audit `sol_independent_lock_audit_v3.txt` (`00128588...`, `findings=0`), aggregate result `sealed_result.json` (`de5fcec4...`), independent aggregate audit `sol_post_holdout_audit.txt` (`d2071d04...`), operator aggregate-only exit capture `sealed_run_exit_capture.txt` (`699ee09a...`, `sealed_exit=0`).
   - Sealed holdout aggregate (`n = 555` unseen notes, Node ORT `1.26.0`, `batchSize = 1`): `verdict: IMPROVED`, `meetsCriteria: true`, safety recall `212/372 (57.0%) -> 331/372 (89.0%)` (`+119`), required floor `179/372 -> 306/372` (`+127`), true halts `63/159 -> 124/159` (`+61`), `0` newly below shipped floor, `87/87` shipped halts retained, `31/31` keyword halts retained (baseline `29/31`), weighted cost `538.0 -> 239.5` (`-55.5%`, `129` better / `11` worse, exact McNemar `p = 1.06e-26`), MCC `0.2356 -> 0.5485`.
   - **Disclosed alert trade-offs:** benign false alarms `57/179 (31.8%) -> 65/179 (36.3%)` (`+8`), benign halts `19/179 (10.6%) -> 24/179 (13.4%)` (`+5`), and restriction-to-halt escalations `3/213 (1.4%) -> 19/213 (8.9%)` (`+16`, zero penalty in the locked cost function).

3. **Harmless-denial non-halt exception (`combineDenialFloor`):**
   - When the safety reader is **available** (`readerPrediction !== null`) and no halt is active (`level(floor) < 2`), an exact anchored whole-sentence symptom denial (`isHarmlessDenial(text)`, max `200` chars, max `4` clauses, danger-sign body parts `chest`/`head`/`rib` excluded from cleared-up shapes) suppresses a non-halt restriction floor and reader alert to `null`. Shipped halts and keyword halts (`level(floor) === 2`) are never suppressed.
   - When the safety reader is **unavailable** (`readerPrediction === null`), `combineDenialFloor` does not apply denial suppression and returns the exact shipped result (`normalizeActionable(shippedEntry)`) unchanged.
   - Never invents user-facing copy or severity coefficients: reader predictions map strictly onto existing non-no-op entries in `phrase-codebase.json`.

4. **Authority:** proposed per Owner's 2026-11-21 staged-PR direction; takes effect for the unwired inference library core upon Owner's merge of PR #386. Runtime ship enablement in `apps/mobile` is NOT authorized by this entry alone and requires separate Owner merge of PR 2 and PR 3 with physical-device evidence.

## 2026-11-21 — Stream 2 safety reader asset delivery & packaging verifiers staged behind PR 2/3 (mobile bundle stays single-model)

1. **Owner hosting decision & PR 1/3 merge record (2026-11-21):**
   - Owner authorized merging PR #386 (`fc770dae` -> `claude/release-integration` merge `b6ceee70c7b7a9afd793968e8ca15ba17704b572`) while documenting the active global upstream TLS certificate hostname mismatch on `download.onnxruntime.ai` (`curl: (60)` / `SEC_E_WRONG_PRINCIPAL`) during macOS `pod install`.
   - Owner selected public GitHub Release asset hosting on `FDOTPike/athlete-kinetics` for `reader_quantized.onnx`: release tag `ml-reader-m10-r15-s3` (release ID `453586297`, prerelease, target commit `b6ceee70c7b7a9afd793968e8ca15ba17704b572`), asset ID `775095775`, exact size `22,881,187` B, exact SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`.

2. **Shipped runtime boundary (`AGENT_WORKFLOW.md` §1.2) preserved in PR 2/3:**
   - PR 2/3 adds `scripts/safety-reader-integrity.mjs`, `scripts/fetch-safety-reader.mjs`, `scripts/stage-native-safety-reader.mjs`, `packages/inference/test/verify_safety_reader_integrity.mjs` (including live `onnxruntime-node` co-scheduled execution in `verify:semantic`), preflight/CI cache+fetch steps, and bidirectional APK asset verification in `tools/verify_qa_artifact.mjs`.
   - **Mobile app bundles (`app-qa.apk`, release AAB, and `AthleteKinetics.app`) remain single-model (`minilm.onnx` only) in PR 2/3.** `tools/verify_qa_artifact.mjs` explicitly rejects any undeclared `assets/safety_reader.onnx` when `manifest.safetyReader` is absent, while requiring exact ratified metadata, byte size (`22,881,187` B), and SHA-256 (`a0fa76e4...`) once PR 3 declares and wires the safety reader with physical-device RAM evidence and Owner re-ratification of `tools/memory-audit/budget.json`.

## 2026-11-22 — Stream 2 mobile safety reader runtime wiring & dual-model native staging (PR 3/3 — held on merge pending physical USB Android evidence & budget ratification)

1. **Owner authorization & merge-hold boundary (2026-11-22):**
   - Owner authorized merging PR #388 (`1045d9a8` -> `claude/release-integration` merge `fb539d06c7608b703f0b18479c8f4d23c1d04e61`) and opening PR 3/3 on its own branch while **holding merge** until physical USB Android memory/lifecycle evidence (`tools/device-validation/validate.mjs` / `tools/memory-audit/meminfo_harness.mjs`) is captured on the built `app-qa.apk` and the Owner explicitly ratifies `tools/memory-audit/budget.json` + `AGENT_WORKFLOW.md` §1.2 runtime sign-off.

2. **Runtime & packaging invariants wired in PR 3/3:**
   - `apps/mobile/src/inference/deviceOrtScheduler.ts`, `deviceEmbedder.ts`, and `deviceSafetyReader.ts` share one process-wide `SerializedOrtScheduler` across readiness triage, Glossary Question Box, and the safety reader so at most one native C++ `InferenceSession` resides in mobile RAM at any instant, latching fail-closed across both models on any disposal rejection.
   - `apps/mobile/src/state/useStore.ts` (`reportSubjective`) routes subjective reports through pure `resolveReportWithSafetyReader`, preserving `resolveReport(raw, semantic)` verbatim when the reader is absent or fails, preserving uncontested `positive-strong` acknowledgments, suppressing harmless denials, and escalating reader-detected safety hazards inside the athlete data-mutation lease.
   - `apps/mobile/android/app/build.gradle`, `tools/verify_qa_artifact.mjs` (`requireSafetyReader = !fixtureMode`), `apps/mobile/ios/AthleteKinetics.xcodeproj/project.pbxproj`, `tools/inspect_ios_safety_reader.mjs`, `apps/mobile/src/diagnostics/nativeSmoke.ts`, `tools/ios_simulator_smoke.sh`, and `.github/workflows/ci.yml` stage and gate `safety_reader.onnx` (`22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`) fail-closed on both platforms, while `tools/memory-audit/lifecycle_correlator.mjs` correlates co-scheduled `[embedder-lifecycle]` and `[safety-reader-lifecycle]` telemetry.

3. **Owner ratification of CI safety-reader materialization with `GITHUB_TOKEN` (2026-11-21 / 2026-11-22):**
   - Owner ratified running `npm run fetch:safety-reader` with `GITHUB_TOKEN` in scope in `.github/workflows/ci.yml` to materialize the hash-pinned release asset `775095775` (`reader_quantized.onnx`, `22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`) from `FDOTPike/athlete-kinetics@ml-reader-m10-r15-s3` (target commit `b6ceee70c7b7a9afd793968e8ca15ba17704b572`).
   - Scope as present in `.github/workflows/ci.yml`: the `verify` job ("Fetch safety reader assets"), the `android-apk` job ("Stage safety reader model into Android assets", which then runs `node scripts/stage-native-safety-reader.mjs apps/mobile/android/app/src/main/assets/safety_reader.onnx --required`), and the `ios-simulator` job ("Fetch safety reader assets"). Each of these steps sets `GITHUB_TOKEN: ${{ github.token }}` in its own step `env` only, after a model cache step keyed on `hashFiles('scripts/safety-reader-integrity.mjs')`.
   - `scripts/fetch-safety-reader.mjs` uses the token only as the `Authorization` header for the asset download; acceptance of cached, existing, and downloaded bytes is decided by the exact size and SHA-256 in `scripts/safety-reader-integrity.mjs` (`verifySafetyReaderFile` / `installVerifiedSafetyReader`), not by the token or release metadata.

## 2026-11-28 - On-device safety reader alongside the sentence embedder

The product owner authorizes `safety_reader.onnx` (`m10-r15-reader-seed3`,
r15/denial-floor, 22,881,187 bytes, SHA-256
`a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`)
alongside `minilm.onnx` for offline interpretation of athlete reports.
Both models use the shared `SerializedOrtScheduler`. Deterministic
TypeScript retains authority over prescriptions, blocks, progression,
substitution and cues.

The dual-model budget envelope remains 471,936,000 bytes. The preferred
operating target remains 450,000,000 bytes and the hard ceiling remains
536,870,912 bytes. Release promotion requires a fresh dual-model
`meminfo_harness` run on a physical Pixel 9 Pro using `app-qa.apk` from
the final candidate HEAD, a sealed evidence manifest and `verify:release`
exit 0. Record explicit review of any peak above the preferred target.

Wireless ADB is authorized for the physical Pixel 9 Pro memory run. USB
validation remains NOT VERIFIED. Authenticated run-04 evidence from
`53c3f881` may satisfy the memory-evidence condition for merging #389
into `claude/release-integration` when its provenance establishes the
same model pair and relevant runtime configuration. If that evidence is
unusable, hold #389 until fresh qualifying evidence is available.
Release promotion requires the final candidate's own sealed evidence
and a successful `verify:release` against its live candidate manifest.
Physical 3 GB and 4 GB device validation and USB validation remain NOT VERIFIED.

## 2026-11-29 — Movement Autonomy, Grip/Stance Presets, Class Warm-Ups & Post-Session Core Finishers (A3, A4)

1. **Movement Autonomy (`selectionOrigin: 'athlete_selected'`):**
   - App-chosen routes (`blockGenerator.ts`, `movementRanking.ts`, automatic `substitution.ts`, `seedFreeFormSessionPlan`, and automatic `buildPreparationProtocol`) keep `isDifficultyAllowed` (`Beginner` / `Intermediate` / `Advanced`) strictly enforced.
   - Athlete-, coach-, and physio-selected routes (`RoutineTemplateBuilder`, manual session additions/swaps, warm-up presets, and `custom_physio`) admit movements across all difficulty tiers (`selectionOrigin: 'athlete_selected'`) when equipment and safety checks clear, surfacing non-blocking readiness and prerequisite benchmarks (`MA-01`..`MA-07` in `packages/inference/src/movementAutonomyAndGrips.ts`) instead of hard locks.
   - `custom_physio` warm-up items precede tier and automated niggle heuristics and always carry `PREHAB_STOP_RULE`.

2. **Grip & Stance Presets (`athlete_movement_grip_stance`):**
   - Migration `083_warmup_presets.sql` adds `athlete_movement_grip_stance` (`movement_id PRIMARY KEY`, `grip_preset`, `stance_preset`) for Front Squat family (`8`, `205`, `208`), anterior squat holds (`14`, `48`, `81`), and back squat variants (`1`, `38`, `123`, `140`, `299`), leaving the canonical `MovementPreview` artwork unchanged alongside `GS-01`..`GS-07` cue copy.

3. **Lift-Class Priority Warm-Ups, Tight-Area Conditioning & Post-Session Core Finishers (`athlete_conditioning_preference`):**
   - Migration `083_warmup_presets.sql` adds `athlete_conditioning_preference` (`profile_id = 1`, `tight_hips`, `tight_shoulders`, `tight_core`, `include_post_session_core_finisher`), preserved across `resetTrainingData` and encrypted backups.
   - Multi-lift sessions run one `120s` pulse raiser, deduplicated top-priority lift-class drills, lift-complementary conditioning add-ons (`Plank` + `Side Plank` on Squat/Deadlift vs `Reverse Plank` on Bench), and `preferLoadedAnchor` ramp sets.
   - High-demand trunk finishers (`Supine GHD Hold` `2×20–30s`, automatically down-scaled to `1×10–15s` when Squat and Deadlift share a session) surface post-session (`CF-01`..`CF-04`) for Intermediate+ athletes (or Beginner opt-in), never inside the pre-session warm-up.

## 2026-12-25 — A chest-symptom stop keeps its own advice (D-1, WO-ASTRA-001)

- **Ruling (owner, 2026-12-25):** for as long as a chest-symptom stop lasts, the app keeps showing the `pain-chest` entry's own sentence, word for word: "Chest symptoms under load: stop immediately. This is outside training; seek medical assessment."
- **What changed:** Today, Plan, Ready, the workout screen and the saved report show it, also while a health note has coach suggestions on hold. Plan and the workout screen used to show only the hold then, for any stop; now the stop stays visible above it, with the wording Today and Ready already use. It takes the place of the general stop sentence (#178), because "check in tomorrow" must not stand in for "seek medical assessment". It is settled with the stop itself, from the same read of today's reports, so another stop the same day does not hide it and no screen has a second read that can fail.
- **Also fixed (review of PR 420):** while coach suggestions were on hold, a restart lost today's stop on every screen, and without a restart an earlier day's stop did not clear. Both now follow the recorded reports. The hold still withholds every suggestion.
- **Unchanged:** which reports stop training and for how long, matching, thresholds and all other wording. No migration.
- **Left to the clinical review:** whether to ask anything before training resumes, and chest reports made while the matching model is not available (docket item 8).

## 2026-12-25 — Seven small owner rulings (WO-ASTRA-001 D-2, D-5, D-6, D-8, D-10; WO-SOL-002 OD-02, OD-03)

- **D-2:** Profile no longer offers "App text size". Nothing on screen read it. The stored preference is left in place (no migration). The phone's own text size works as before.
- **D-5:** a one-rep max under 20 kg is not saved, the earlier value stays, and the field says: "Not saved. The lowest one-rep max this field accepts is 20 kg. Check the number you typed." An empty field, or 0 as Profile says, still clears the max.
- **D-6:** after an import the app says: "History imported. Measured days shows your 14 most recent days with a record." Profile's own note says the same instead of "Imported sessions always appear in the timeline". Listing imported sessions in Progress is left for later.
- **D-8:** Plan shows `INTRODUCTORY_WEEK1_NOTE` during the first seven days of a program's first block, the week the generator eases in.
- **D-10:** while the swap buttons wait for a reason and an exercise, the sheet says: "Choose a reason and an exercise first."
- **OD-02:** `CF-04` says "1 × 10–15 seconds", the dose already ruled and returned by `resolvePostSessionCoreFinisher`.
- **OD-03:** a warm-up item's dose carries its number of sets. The prescribed amount, the amount stored for "done" and the extra-work limit cover all of them, up to the 3600 a row can hold. Warm-ups frozen before this carry no sets and are read as one set, as before.
- **OD-04 (no change needed):** a saved warm-up already leaves out an exercise the athlete cannot use, with the reason shown.
- **D-1, completed (reviews of PR 420 and PR 421):** the chest advice also shows on the summary after a workout, on the finished-work card (in place of "Take the win") and on the Coach-review view. It stays with the day of the chest report.

## 2026-12-27 — Saving a new block puts a finished program away

- **Question:** since the ruling of 2026-10-31, Plan opens the setup form for a program due for reassessment (`review_due`). Saving that form was still refused until "Reassess goal" had archived the program.
- **Ruling (owner, 2026-12-27):** "Yes, put it away".
- **What changed:** saving a new program archives the finished one in the same transaction, so a failed save leaves it as it was. Its blocks, sessions and logs stay. The form's preview now plans for the athlete's current goal, from today; it still used the finished program's goal and dates.
- **Unchanged:** a program that is still running, or an existing block, is refused as before. "Reassess goal" works as before. No wording changed. No migration.

## 2027-01-02 — Plan's sentence for a finished program

- **Why:** since the ruling of 2026-12-27, saving a new block puts a finished program away. "Goal reassessment is due before another program starts." was no longer true.
- **Ruling (owner, 2027-01-02):** use "Your program is finished. Reassess your goal, or set up a new block."
- **What changed:** that sentence, in both places where Plan shows it. The buttons and every rule are as before.

## 2027-01-02 — Finished program with an active block

The owner approved “Your program is finished. Your current block stays active if you reassess your goal.” for a finished program alongside an active block, including during a pause. Both Plan layouts use the earlier wording when no block is active. Reassessment and block protection are unchanged.

## 2027-01-02 — Unconfirmed block after a program finishes

A failed read can leave the displayed block out of date. Plan checks the active athlete’s stored block state for this finished program. If the check is inconclusive, the owner approved “Your program is finished.” with Reassess goal still available. The next confirmed read restores the applicable sentence.

## 2027-01-02 — Missing block details on Plan

The owner approved hiding the empty-block cards and setup actions while the details of a finished program’s block are missing and absence is unconfirmed. Both layouts keep Reassess goal. Existing safety, pause and active-session controls keep their priority. Confirmed absence restores the usual setup options.
