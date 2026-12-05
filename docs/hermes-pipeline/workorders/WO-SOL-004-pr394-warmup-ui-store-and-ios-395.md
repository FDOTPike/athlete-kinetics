# Work Order `WO-SOL-004` — PR `#394` (`WO-WARMUP-02`) Rebase, CodeRabbit Fixes & iOS `#395` Remediation

- **Assigned Executor:** **1 GPT Sol 6.2 worker (`ak-orchestrator`, `reasoning_effort = medium`)** (verify `#395` locally on **macOS with Xcode Simulator**)
- **Priority:** `P0` (Third and final PR in the Closed-Beta warm-up stack)
- **Target PR:** `FDOTPike/athlete-kinetics#394` (`feat/warmup-pr2-store-and-ui` → `feat/warmup-pr1-schema-and-engine`)
- **Starting Head SHA (verified `2026-12-04`):** `c7d025281a1acc13c374c0cb12b42b7d827f16bb` (currently `CONFLICTING` with updated PR `#393` `2793f22b`)
- **Source Findings:**
  - PR `#394` merge conflict against updated PR `#393`
  - 6 unresolved CodeRabbit threads (`4 Major`, `2 Minor` — Part A immediately executable; `OD-04` runtime saved-preset policy & `OD-05` inherited-Default chip copy held in Part B)
  - Issue `#395` (`WO-IOS-SIM-01`): deterministic iOS `test4_backupToFilesAndRestore` failure at `AthleteKineticsUITests.swift:408` (`unlockAdvancedTools()` 7-tap failure on BOTH Xcode 26 job `140943908184` and Xcode 27 job `140943908195`, Actions Run `46131491931`)

---

## 1. Objective

1. Reconcile `feat/warmup-pr2-store-and-ui` cleanly onto updated `feat/warmup-pr1-schema-and-engine` (PR `#393`) so PR `#394` becomes `MERGEABLE`.
2. Fix all 4 Major + 1 test Minor CodeRabbit defects (**Part A**) with fail-first Jest regressions.
3. Fix the deterministic iOS `test4_backupToFilesAndRestore` `unlockAdvancedTools()` failure from `#395` (compact collapsed `WarmupPresetsPanel` `<Disclosure>` + settled-frame guard in `AthleteKineticsUITests.swift` + `[N10]` static contract & negative falsifier in `tools/verify_native_config.mjs`) and prove runtime recovery via **GitHub Actions Xcode 26, Xcode 27, and Android APK CI**.
4. Hold `OD-04` (already-saved ineligible prehab movement runtime policy) and `OD-05` (inherited-Default chip copy/state) explicitly for owner ruling (**Part B**).

---

## 2. File Scope

### Allowed Files (Part A — EXACT)
- `apps/mobile/src/components/WarmupPresetsPanel.tsx`
- `apps/mobile/src/screens/ProfileScreen.tsx` *(ONLY keying `<WarmupPresetsPanel />` by athlete context; do NOT touch `BUILD` footer or unrelated sections)*
- `apps/mobile/src/state/useStore.ts`
- `apps/mobile/test/components/WarmupPresetsPanel.test.js`
- `apps/mobile/test/components/TodayWarmupSwitcher.test.js`
- `apps/mobile/test/components/BackupRestorePreviewPassword.test.js`
- `apps/mobile/ios/AthleteKineticsUITests/AthleteKineticsUITests.swift`
- `tools/verify_native_config.mjs`
- `docs/release/beta/*.md` *(mechanical line-coordinate re-pins ONLY if `useStore.ts` / `ProfileScreen.tsx` line shifts cause `verify:beta-citations` to flag shifted coordinates; zero prose words altered)*

### Forbidden Files
- Shipped migrations `001`–`082`, `packages/inference/src/**` (belongs in PR `#393`), `tools/ios_ui_tests.sh`, `.github/workflows/ci.yml`, `DEVIATION_LOG.md`.

---

## 3. Part A Acceptance Criteria (Executable Immediately — Zero Invention)

### A. Conflict Sync Against PR `#393`
- Merge/rebase latest `origin/feat/warmup-pr1-schema-and-engine` into `feat/warmup-pr2-store-and-ui` without losing any PR `#393` (`WO-SOL-002`) engine or schema work.

### B. 4 Major + 1 Test Minor CodeRabbit Defects on PR `#394`
1. **Major — Cross-Athlete Editor State Leak (`#discussion_r4726450761`, `WarmupPresetsPanel.tsx:98` & `ProfileScreen.tsx:558`):**
   - `ProfileScreen` stays mounted across an athlete switch (`returning null` while booting does not clear child state). Key `<WarmupPresetsPanel />` by active athlete context AND reset all athlete-owned editor/confirmation state (`name`, `notes`, `items`, `editingPresetId`, pending delete confirmation ID) whenever athlete identity changes.
   - Add fail-first Jest regression in `WarmupPresetsPanel.test.js` switching Athlete A (with open draft + pending delete) → Athlete B and asserting zero state bleed.
2. **Major — Stale `eligibleMovements` Memo After Profile Changes (`#discussion_r4726450763`, `WarmupPresetsPanel.tsx:149`):**
   - Subscribe `eligibleMovements` memo to the profile inputs (`equipment`, `trainingAge`, `movementAvailabilityRevision`, etc.) so equipment or training-age changes immediately recompute eligibility and prevent stale-list additions.
   - Add fail-first Jest regression changing athlete profile to Beginner / removing barbell and verifying ineligible barbell movements disappear immediately.
3. **Major — Beginner Barbell Leak in Prehab Resolver (`#discussion_r4726450767`, `WarmupPresetsPanel.tsx:290` — Picker/Resolver Portion):**
   - Filter `resolvePrehabMovementId` candidates through the athlete's Tier-Law & availability eligibility list so beginners can NEVER resolve `knee_patellar` to movement `1` (`Competition Squat`, Advanced barbell).
   - Add fail-first Jest regression proving beginner `knee_patellar` resolves only to an eligible beginner movement (e.g., `Bodyweight Squat`, movement `28`), never barbell `Competition Squat`.
   - *(Hold runtime handling of already-saved presets containing movement `1` for `OD-04` below!)*
4. **Major — Missing Session Availability & Safety Checks on Preset Movements (`#discussion_r4726450774`, `apps/mobile/src/state/useStore.ts:2267`):**
   - Build the movement exclusion map **after** `activePreset` is resolved and include all `library_movement` and `prehab_target` movement IDs from `activePreset` alongside `sessionPlan` slots.
   - Confirm `capabilityAvailable` covers movements outside `sessionPlan` before reusing it, and apply identical support-hold, safety, permission, niggle, and capability checks + reason codes.
   - Add fail-first regression test verifying a preset movement on support hold / active niggle / missing capability is excluded with the exact same reason code as a main session movement.
5. **Minor — Unjustified 180 s Timeout (`#discussion_r4726450777`, `apps/mobile/test/components/BackupRestorePreviewPassword.test.js:151`):**
   - Remove `jest.setTimeout(180_000);` and verify the suite completes cleanly under Jest's default 5 s timeout. *(If any test genuinely times out at 5 s, STOP and report measured timings as an Owner Decision rather than inventing a timeout value.)*

### C. Issue `#395` — iOS `test4_backupToFilesAndRestore` `unlockAdvancedTools()` Fix
1. **App UI (`apps/mobile/src/components/WarmupPresetsPanel.tsx`):**
   - Render the collapsed default state as a single compact `<Disclosure label={WARMUP_COPY['WP-01']} open={expanded} onOpenChange={setExpanded} testID="warmup-presets-toggle">` (~56 pt) inside `testID="warmup-presets-panel"`, using **only ratified `WARMUP_COPY` strings** (zero invented strings; keep `<TextInput` count in `WarmupPresetsPanel.tsx` <= `3`; keep `ProfileScreen.tsx` `BUILD` footer untouched).
2. **XCUITest (`apps/mobile/ios/AthleteKineticsUITests/AthleteKineticsUITests.swift:382-410`):**
   - Harden `unlockAdvancedTools()`: ensure `build` frame settles identically across two consecutive snapshot reads (`(try? build.snapshot())?.frame`) inside the visible band before firing the 7 centre taps; if `(try? element("advanced-athlete-manager").snapshot()) == nil` 3 s after the 7th tap, re-read `build`'s settled frame with `bringClear` and retry the 7-tap sequence once before the final 30 s `wait(element("advanced-athlete-manager"), ...)`.
3. **Static Gate (`tools/verify_native_config.mjs:1119-1136`):**
   - Preserve `hasDecoupledBuildUnlock` (`let build = element(labelBeginsWith: "Build ")`, no `"Build 0.1.0"`, `for _ in 1...7`, `wait(element("advanced-athlete-manager")...)`) and add a `[N10]` check + fail-first negative falsifier for the settled-frame / single-retry guard.

### D. Citation Integrity & Hygiene
- If edits to `useStore.ts` or `ProfileScreen.tsx` shift any line cited in `docs/release/beta/*.md`, re-pin only the exact numeric line coordinates (`MASKED_BYTE_DIFFERENCES=0`) and verify `npm run verify:beta-citations` exits `0`.
- Zero AI model names, versions, or `"generated by"` text in code/test/script comments (`.coderabbit.yaml:256`).

---

## 4. Part B — HELD FOR OWNER DECISIONS (`OD-04`, `OD-05`) — DO NOT INVENT

Do **NOT** invent policy or UI copy for the two threads below unless Francis records explicit rulings. Reply `owner decision` citing each Docket ID:

- **`OD-04`** (`#discussion_r4726450767`, `WarmupPresetsPanel.tsx:290`): Runtime policy when an **already-saved preset** contains a Tier-ineligible movement ID (omit vs substitute vs block).
- **`OD-05`** (`#discussion_r4726450769`, `WarmupPresetsPanel.tsx:789`): UI state/wording when a session type with no explicit assignment inherits an assigned `Default` preset instead of `Automatic warm-up`.

---

## 5. Required Verification Commands

### Local Host + macOS Xcode Simulator Verification (Before Push)
```bash
npm run typecheck
npx jest --config apps/mobile/jest.config.js \
  apps/mobile/test/components/WarmupPresetsPanel.test.js \
  apps/mobile/test/components/TodayWarmupSwitcher.test.js \
  apps/mobile/test/components/BackupRestorePreviewPassword.test.js \
  --runInBand --no-cache
node tools/verify_native_config.mjs
npm run verify:store
npm run verify:beta-citations
npm run verify:ci   # all 25 gates + typecheck, exit 0

# Local macOS Simulator verification for #395 (reusing apps/mobile/ios/build from WO-SOL-003):
(
  cd apps/mobile/ios && \
  AK_BETA_BUILD=on xcodebuild -workspace AthleteKinetics.xcworkspace -scheme AthleteKinetics \
    -configuration Release -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath build COMPILER_INDEX_STORE_ENABLE=NO \
    CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= \
    AK_BETA_BUILD=on build-for-testing
) > ~/ak-wo004-build.log 2>&1; echo "build exit=$?"

XCTESTRUN=$(ls apps/mobile/ios/build/Build/Products/*.xctestrun | head -1)
bash tools/ios_ui_tests.sh "$XCTESTRUN" \
  apps/mobile/ios/build/Build/Products/Release-iphonesimulator/AthleteKinetics.app \
  com.pikemethods.training ui-results-wo004 > ~/ak-wo004-ui.log 2>&1; echo "ui exit=$?"
```

### Remote CI Verification (GitHub Actions — Mandatory Gate)
Push `origin feat/warmup-pr2-store-and-ui` and verify ALL 5 checks via `gh pr checks 394` (`Verification suite`, `Android QA + debug APKs`, `iOS Xcode 26`, `iOS Xcode 27`, `CodeRabbit`) return `SUCCESS`.

## 6. Git, PR & Per-PR CodeRabbit Loop (Single Sol 6.2 `medium` Worker — Max 3 Rounds)

1. Commit cleanly referencing `WO-SOL-004`, `#394`, and `#395`, push `origin feat/warmup-pr2-store-and-ui`.
2. Wait for all 5 GitHub Actions checks and CodeRabbit review (comment `@coderabbitai review` if not started within 3 min).
3. Reply `fixed (<sha>)` on `#discussion_r4726450761`, `#discussion_r4726450763`, `#discussion_r4726450774`, `#discussion_r4726450777`, and the picker half of `#discussion_r4726450767`; reply `owner decision (OD-04 / OD-05)` on held items until Francis rules.
4. Max **3** CodeRabbit rounds; **2-strike stop rule** on repeated failures. **NEVER run `gh pr merge`**. Mask local paths (`~`) and post the 5-part report on PR `#394`, `#395`, and `#401`.
