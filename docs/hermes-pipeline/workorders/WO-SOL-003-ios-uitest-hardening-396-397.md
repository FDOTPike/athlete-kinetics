# Work Order `WO-SOL-003` — iOS XCUITest Hardening (Absorbs Former Mac Issues `#396` & `#397`)

- **Assigned Executor:** GPT Sol 6.2 (`ak-orchestrator`, solo — supersedes macOS `@forgeaura` assignment per Owner Directive `2026-12-04`)
- **Priority:** `P0`
- **Target Branch & New PR:** Create clean branch `fix/sol-ios-uitest-396-397` off `origin/claude/release-integration` (or off `origin/feat/warmup-pr1-schema-and-engine` if stacking before `#393` merges — open a non-draft PR targeting `claude/release-integration` once base is clean so GitHub Actions runs **Xcode 26 & Xcode 27** and **CodeRabbit** reviews automatically)
- **Issues Resolved:** `#396` (`WO-IOS-SIM-02`) and `#397` (`WO-IOS-SIM-03`), both promoted from watch list `#122`

---

## 1. Objective

Eliminate two recurring iOS Simulator XCUITest CI races directly without requiring a local Mac:
1. **`#396` (`test4_backupToFilesAndRestore`):** UI-query snapshot timeouts at `enterText()` (`AthleteKineticsUITests.swift:153-181`, `:1044`) and blocking `preview.exists` calls inside `pickBackupInFiles()` (`:1445-1470`).
2. **`#397` (`test1_onboardingNavigationAndAccessibility`):** Step 8 limitations gate race (`"Next did not become enabled after answering limitations"`, `AthleteKineticsUITests.swift:252-270`, seen on Actions Run `46189523706` job `141124793922` and Run `44730583899`).

Verify static contracts and negative falsifiers locally via `node tools/verify_native_config.mjs` + `npm run verify:ci`, then verify real iOS Simulator runtime via **GitHub Actions hosted macOS runners** (`iOS unsigned simulator build + native smoke` [Xcode 26] AND `Xcode 27`).

---

## 2. File Scope

### Allowed Files (EXACT)
- `apps/mobile/ios/AthleteKineticsUITests/AthleteKineticsUITests.swift`
- `tools/verify_native_config.mjs`

### Forbidden Files
- `tools/ios_ui_tests.sh` (do NOT remove tests or weaken assertions)
- `.github/workflows/ci.yml`, `apps/mobile/src/**`, `packages/**`, `package.json`, `DEVIATION_LOG.md`

---

## 3. Acceptance Criteria

### A. `#396` — Harden `pickBackupInFiles()` & `enterText()` (`AthleteKineticsUITests.swift`)
1. **`pickBackupInFiles()` (`:1445-1470`):**
   - Replace every blocking `preview.exists` inside the restore-preview wait loop with non-throwing snapshot polling (`(try? preview.snapshot()) != nil`).
   - Preserve ALL existing behavioural invariants:
     - `300 s` maximum timeout (`XCTFail("the restore preview did not appear within 300 s; the status read: \(now)")`),
     - `unexpected >= 2` two-read fail-closed check when `status` settles to an unexpected error message while `(try? preview.snapshot()) == nil`,
     - `AKUI` progress logging (`restore preview t=...` and `restore preview shown ... s after the pick`).
2. **`enterText()` / `textInputElement()` (`:153-181`):**
   - Resolve input fields through narrower `app.textFields` / `app.secureTextFields` queries first (falling back to `element(key)` only if neither matches via `try? ...snapshot()`), and poll `(try? el.snapshot()) != nil` up to `30 s` before calling `reveal(el, key)` / `focus(el, key)` so post-disclosure layout never crashes on a single timed-out `.any` UI query.
   - **Preserve existing `[N10]` contract:** `holdsKeyboardFocus` / `enterText` must keep single-line `UITextField` behaviour (do NOT introduce `textView` branches into `enterText`; `verify_native_config.mjs` asserts this fail-closed!).

### B. `#397` — Harden `completeOnboarding()` Step 8 Limitations Gate (`AthleteKineticsUITests.swift:252-270`)
1. Replace `XCTWaiter` + `XCTNSPredicateExpectation` on lines `258-269` with `bringClear` + non-throwing snapshot polling (`(try? noNotes.snapshot())?.isSelected == true` and `(try? nextToReview.snapshot())?.isEnabled == true` every `250 ms`), performing one logged `bringClear` + `noNotes.tap()` retry if either `isSelected` or `nextToReview.isEnabled` has not settled within `10 s`, and failing closed via `XCTAssertTrue` if still unselected or disabled at deadline.
2. **Preserve existing `[N10]` invariants (`tools/verify_native_config.mjs:775-1007`):**
   - `completeOnboardingStepCount` (`:860`) asserts `afterLoop.includes('tap("No, nothing to note")')` — keep `tap("No, nothing to note")` intact!
   - Preserve `hasSafeOnboardingTransition` (`:979-1007`) and zero nested `return`/`continue` regressions (PR `#385`).

### C. Fail-Closed `[N10]` Static Contracts & Negative Falsifiers (`tools/verify_native_config.mjs`)
1. Add `[N10]` check + negative falsifier asserting `pickBackupInFiles()` uses `(try? preview.snapshot())` with zero `.exists` / `waitForExistence` calls inside the restore-preview wait loop while preserving the `300` s timeout and `unexpected >= 2` fail-closed `XCTFail`.
2. Add `[N10]` check + negative falsifier asserting Step 8 limitations verification inside `completeOnboarding` uses snapshot polling (`try? ...snapshot()`) rather than `XCTWaiter` / `XCTNSPredicateExpectation` and still fails closed when `Next` is not enabled.
3. **Fail-first proof (`.agents/rules/coding-rules-general.md` §5):** Temporarily break each guarded condition in memory/falsifier or checkout, confirm `node tools/verify_native_config.mjs` exits non-zero for the intended reason, restore, and confirm exit `0`.
4. **No Weakened Tests & Authorship Hygiene:** Zero `XCTSkip`, zero deleted assertions, zero AI model names or `"generated by"` comments (`.coderabbit.yaml:256`).

---

## 4. Required Verification Commands

### Local Host (Windows)
```bash
node tools/verify_native_config.mjs
npm run typecheck
npm run verify:qa-artifact
npm run verify:ci
```
*(Before pushing, record iOS Simulator runtime explicitly as `NOT VERIFIED — awaiting GitHub Actions Xcode 26/27 CI`.)*

### Remote macOS Simulator Verification (GitHub Actions CI — Mandatory Gate)
After pushing `fix/sol-ios-uitest-396-397` and opening the PR:
```bash
gh pr checks <PR_NUM>
gh run list --branch fix/sol-ios-uitest-396-397 --limit 5 --json databaseId,status,conclusion,url
```
BOTH hosted macOS jobs MUST complete with `conclusion=SUCCESS`:
- `iOS unsigned simulator build + native smoke` (Xcode 26)
- `iOS unsigned simulator build + native smoke (Xcode 27)`

If either Xcode job fails, inspect `gh run view <run-id> --log-failed | tail -200` and job annotations. Apply the **2-strike stop rule** if the same Xcode failure repeats twice.

## 5. Git, PR & Per-PR CodeRabbit Loop (Authorized — Max 3 Rounds)

1. Commit referencing `WO-SOL-003`, `#396`, and `#397`, push `origin fix/sol-ios-uitest-396-397`, and run `gh pr create --base claude/release-integration` (non-draft) citing `#396` and `#397`.
2. Wait for GitHub Actions CI (Linux + Android + Xcode 26 + Xcode 27) AND **CodeRabbit** review (comment `@coderabbitai review` if not started within 3 min).
3. Inspect all unresolved GraphQL `reviewThreads`; dispose every thread (`fixed (<sha>)`, `not a defect (<ruling>)`, or `owner decision`) within **max 3 rounds**, re-running local `node tools/verify_native_config.mjs && npm run verify:ci` before every fix push.
4. **NEVER run `gh pr merge`**. Once Xcode 26, Xcode 27, Android APK, `verify:ci`, and CodeRabbit are all green/resolved, post the 5-part report (including exact Actions Run/Job URLs) on the PR, on `#396`, on `#397`, and on this WO's deaddrop issue with header:
   `WO-SOL-003 | READY-FOR-OWNER-MERGE | PR #<num> | CI (incl. Xcode 26 & 27): EVIDENCE CAPTURED (exit 0) | CodeRabbit: resolved (<rounds>/3 rounds)`
