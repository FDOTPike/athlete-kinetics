# Phase 0 Ground-Truth Audit & Gate 0 Queue — Sol 6.2 Solo Closed-Beta Ship

**Audit Refresh Date:** `2026-12-04` (verified live against GitHub; unchanged since `2026-12-01` snapshot)  
**Assigned Solo Executor:** **GPT Sol 6.2 (`ak-orchestrator`)** — replaces previous GLM 5.3 / DeepSeek worker fleet and external macOS (`@forgeaura`) lane per Owner Directive `2026-12-04`.  
**Ground-Truth Base Ref:** `origin/claude/release-integration` at `7ea85f4` (PR `#391`, merged `2026-11-28`)  
**Repository Default Branch Note:** `origin/master` (`26f6557`, `2026-10-18`, PR `#81`) is a strict ancestor **1,007 commits behind** `origin/claude/release-integration` (`0` ahead). There is no `main` branch.

---

## 1. Live Branch & Open PR Stack Snapshot (`EVIDENCE CAPTURED` 2026-12-04)

| Stack Order | PR | Branch → Base | Head SHA | Mergeable | GitHub CI Status | Unresolved CodeRabbit Threads |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **#392** (`WO-04`) | `feat/wo04-closed-beta-packaging` → `claude/release-integration` | `788550aa` | `MERGEABLE` | All 5 checks green (`verify:ci` 25 gates, Android APKs, iOS Xcode 26, iOS Xcode 27, CodeRabbit) | **1 Minor** (`tools/verify_beta_filing_citations.mjs`) |
| 2 | **#393** (`WO-WARMUP-01`) | `feat/warmup-pr1-schema-and-engine` → `feat/wo04-closed-beta-packaging` | `2793f22b` | `MERGEABLE` | All 5 checks green (`verify:ci` 25 gates, Android APKs, iOS Xcode 26, iOS Xcode 27, CodeRabbit) | **7 unresolved** (`1 Major`, `3 code/test Minors`, **`3 Owner Decisions`**) |
| 3 | **#394** (`WO-WARMUP-02`) | `feat/warmup-pr2-store-and-ui` → `feat/warmup-pr1-schema-and-engine` | `c7d02528` | **`CONFLICTING`** | `verify:ci` (25 gates) & CodeRabbit green; **Android APK timed out (6h)**; **iOS Xcode 26 & 27 FAILED** at `test4_backupToFilesAndRestore` (`AthleteKineticsUITests.swift:408`, `#395`) | **6 unresolved** (**`4 Major`**, `2 Minors`; includes **`2 Owner Decisions`**) |

*(Older open PRs `#7`, `#21` [draft], `#37` [draft] are outside Closed-Beta Ship — do NOT merge or rebase them.)*

### Verified Baseline Coordinates
- **Migrations:** `001`–`082` on `claude/release-integration`; `083_warmup_presets.sql` added in PR `#393`.
- **Dual-Model Runtime (`DEVIATION_LOG.md` 2026-11-28):** `minilm.onnx` + `safety_reader.onnx` (`22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`) via `SerializedOrtScheduler`.
- **Memory Envelope (`DEVIATION_LOG.md` 2026-11-28):** Preferred `450,000,000 B`, envelope `471,936,000 B`, hard ceiling `536,870,912 B`.
- **`verify:ci` Gates:** `24` `verify:*` gates on `claude/release-integration`; **`25`** `verify:*` gates starting at PR `#392` (`verify:beta-citations`).

---

## 2. Owner Decision Docket (HELD FOR FRANCIS — ZERO INVENTION)

Per `.agents/rules/coding-rules-general.md` §1 and Owner Confirmation `2026-12-04`, Sol 6.2 executes **Part A** immediately and **MUST NOT invent** strings, numeric representations, or policy choices for `OD-01`–`OD-06`:

| ID | PR / Issue | Exact Location & Thread | Conflict / Question | Discrete Options (No Preselection) |
| --- | --- | --- | --- | --- |
| **OD-01** | PR `#393` | `packages/inference/src/warmupPresets.ts` (`#discussion_r4726446689`) | `validateWarmupPresetDraft` returns validation error messages absent from ratified `WP-01`–`WP-29`. | (A) Ratify current messages in `RATIFIED_WARMUP_PRESETS_MANIFEST.md`; (B) Supply replacement ratified strings; (C) Map validation errors onto existing approved constants/codes. |
| **OD-02** | PR `#393` | `docs/audits/warmup-presets/RATIFIED_WARMUP_PRESETS_MANIFEST.md:170` & `packages/inference/src/movementAutonomyAndGrips.ts:770` (`#discussion_r4728966804`, `#discussion_r4728966807`) | Combined squat+deadlift core finisher conflict: `CF-04` copy & manifest line 170 state `"1–2 × 10–15 seconds"`, while `DEVIATION_LOG.md:835` and `verify_warmup_presets.mjs:583` specify `sets === 1`. | (A) Keep `sets: 1` (`DEVIATION_LOG.md:835`) and owner supplies updated `CF-04` copy + manifest dated note; (B) Change numeric dose to match `1–2` and record superseding `DEVIATION_LOG.md` entry. |
| **OD-03** | PR `#393` | `packages/inference/src/warmupPresets.ts:759` (`#discussion_r4728966808`) | Multi-set custom preset items (`sets > 1`, e.g. `3×10`) store one-set dose (`10`) in the protocol item; `isExtraPreparationWork` flags `28` or `30` reps (<= prescribed total) as extra work, and `done` under-records performed work as `10`. | (A) Store total prescribed/performed dose (`sets * perSet`) in the existing protocol dose field; (B) Carry explicit `sets` / total-dose field in the frozen protocol and storage contract. |
| **OD-04** | PR `#394` | `apps/mobile/src/components/WarmupPresetsPanel.tsx:290` (`#discussion_r4726450767`) | Picker resolution is fixed in Part A to filter by Beginner Tier Law, but **already-saved presets** containing an ineligible `movementId` (e.g., movement `1` `Competition Squat`) need a ratified runtime rule. | (A) Omit ineligible saved movement with existing catalog-gap/exclusion note; (B) Substitute highest-priority eligible movement from `PREHAB_TARGETS`; (C) Block preset activation with an approved notice. |
| **OD-05** | PR `#394` | `apps/mobile/src/components/WarmupPresetsPanel.tsx:789` (`#discussion_r4726450769`) | When a `Default` preset is assigned, a session type with no explicit override shows `"Automatic warm-up"` selected even though runtime resolves the `Default` preset (`warmupPresets.ts:531-535`). | (A) Add a distinct inherited-Default chip state with owner-supplied copy; (B) Show explicit `"Automatic"` override distinct from `"Inherit default"` with owner-supplied copy; (C) Document and defer chip copy to post-beta. |
| **OD-06** *(Adjacent)* | Issue `#380` | `apps/mobile/src/screens/BlockScreen.tsx:916-1013` | When readiness `vector === null`, `Plan` early-returns and omits `"YOUR OTHER WEEKLY ACTIVITIES"`, `"WHY THIS PLAN LOOKS THE WAY IT DOES"`, and `"Manage future program preferences"`. | (A) Render those three sections when `vector === null`; (B) Keep current early-return for Closed Beta and defer post-beta. |

---

## 3. Ordered Sol 6.2 Solo Work-Order Queue (`WO-SOL-001` – `WO-SOL-005`)

Every standalone Work Order lives in `docs/hermes-pipeline/workorders/` on branch `deaddrop/sol-6.2-workorders` and is mirrored to GitHub Issues (see `DEADDROP_MANIFEST.md` for live Issue URLs):

| Order | Work Order | Standalone File | Deaddrop Issue | Target PR / Branch | Scope Summary | iOS CI / CodeRabbit |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **`WO-SOL-001`** | `workorders/WO-SOL-001-pr392-citation-verifier.md` | `#398` | PR `#392` (`feat/wo04-closed-beta-packaging`) | Fix 1 remaining CodeRabbit thread (`#discussion_r4714185533`) in `verify_beta_filing_citations.mjs` + fail-first mutation test | Full CI + CodeRabbit loop (max 3 rounds) |
| 2 | **`WO-SOL-002`** | `workorders/WO-SOL-002-pr393-warmup-engine-coderabbit.md` | `#399` | PR `#393` (`feat/warmup-pr1-schema-and-engine`) | Part A: fix `warmupPresets.ts:649` (Major), `:770` (Minor), `verify_warmup_presets.mjs:124` (Minor). Part B: hold `OD-01`–`OD-03` | Full CI + CodeRabbit loop (max 3 rounds) |
| 3 | **`WO-SOL-003`** | `workorders/WO-SOL-003-ios-uitest-hardening-396-397.md` | `#400` (`#396`, `#397`) | New PR (`fix/sol-ios-uitest-396-397`) → `claude/release-integration` (or stacked on `#393`) | **Absorbs former macOS `#396` & `#397`**: harden `pickBackupInFiles()`, `enterText()`, Step 8 limitations gate in `AthleteKineticsUITests.swift` + `[N10]` static contracts & falsifiers in `verify_native_config.mjs` | Local `[N10]` + **GitHub Actions Xcode 26 & 27 CI** + CodeRabbit loop (max 3 rounds) |
| 4 | **`WO-SOL-004`** | `workorders/WO-SOL-004-pr394-warmup-ui-store-and-ios-395.md` | `#401` (`#395`) | PR `#394` (`feat/warmup-pr2-store-and-ui`) | Rebase/resolve conflicts against `#393`, fix 4 Major + 1 test Minor CodeRabbit threads, **absorb former macOS `#395`** (`WarmupPresetsPanel` compact `<Disclosure>` + `unlockAdvancedTools()` settled-frame guard + `[N10]` falsifier), hold `OD-04`–`OD-05` | Local `verify:ci` + **GitHub Actions Xcode 26/27 & Android APK CI** + CodeRabbit loop (max 3 rounds) |
| 5 | **`WO-SOL-005`** | `workorders/WO-SOL-005-post-stack-release-handoff.md` | `#402` | `claude/release-integration` (after owner merges `#392`, `#393`, `WO-SOL-003`, `#394`) | Clean `verify:ci` (all 25 gates) + Owner Release Promotion Handoff Packet (Pixel 9 Pro `verify:release`, Play signing, iPad `#254`, `master` promotion) | Host 25-gate verification; device/signing explicitly `NOT VERIFIED` |

---

## 4. Complete Accounting of All 45 Open Pre-Deaddrop GitHub Issues (`2026-12-04`)

Verified exact partition (`45` total, `0` overlaps, `0` omitted):

| Bucket | Count | Issue Numbers | Sol 6.2 Solo Disposition |
| --- | ---: | --- | --- |
| **Active P0 — Reassigned from macOS (`@forgeaura`) to Sol 6.2** | **3** | `#395`, `#396`, `#397` | **In scope (`WO-SOL-003` & `WO-SOL-004`).** Implemented directly by Sol 6.2; verified via local `[N10]` falsifiers + GitHub Actions Xcode 26/27 CI + CodeRabbit. |
| **Already Landed on `claude/release-integration` (Open only because `master` lags by 1,007 commits)** | **25** | `#151`, `#208`, `#219`, `#226`, `#228`, `#229`, `#271`, `#342`, `#343`, `#351`, `#352`, `#353`, `#354`, `#355`, `#356`, `#357`, `#358`, `#361`, `#362`, `#363`, `#364`, `#368`, `#369`, `#379`, `#381` | **DO NOT re-implement.** Merged via PRs `#350`, `#359`, `#360`, `#365`–`#367`, `#371`, `#373`, `#375`–`#378`, `#382`–`#385`. Reconcile when `claude/release-integration` promotes to `master` *(spot-check `#356` lab parity before closing)*. |
| **Held — Open Owner Ruling (`needs-owner-ruling`)** | **1** | `#380` | **DO NOT implement autonomously.** Listed as `OD-06` in §2. |
| **Held — Written Clinical Sign-Off (`clinical-review`)** | **8** | `#174`, `#180`, `#182`, `#183`, `#186`, `#207`, `#256`, `#298` | **DO NOT touch.** Consolidated in `docs/decisions/CLINICAL_REVIEW_DOCKET_2026-11-13.md` per `2026-11-13` owner ruling. |
| **Deferred / Known Issue / Hardware / Manual / Records** | **8** | `#122` (iOS 1-off watch list), `#140` (`BETA_KNOWN_ISSUES.md`), `#199` & `#254` (Owner real iPad), `#297` (reserved `PROMPT_LEDGER` 0276–0299), `#344` (KineStrike hardware bench), `#370` & `#372` (interactive Simulator walks) | **DO NOT implement autonomously.** Never resurrect `PARKED_RR03` (`docs/PARKED_RR03_taper_and_microcycle_architecture.md`) or stale draft PRs `#7`, `#21`, `#37`. |
