# [Astra 6.3 / Deaddrop] WO-ASTRA-001: Android emulator audit remediation

- **Assigned executor:** Astra 6.3
- **Priority:** P1
- **Base:** `origin/claude/release-integration` at `1cb80458a941c517451c2113f6af985fbe13de63`, or later
- **Target branch for every PR:** `claude/release-integration`, never `master`
- **Source audit:** [`docs/audits/android-emulator-audit-2026-12-22/AUDIT_REPORT.md`](audits/android-emulator-audit-2026-12-22/AUDIT_REPORT.md)
- **Status:** drafted from the audit. Execution starts when the owner authorizes it.

---

## 1. Objective

Fix the audit findings that need no ruling, each with a test that fails first. Put the rest in front of the owner as short decisions. Finding numbers (F-01 to F-23) and evidence are in the source audit.

Do the parts in this order: **A, B, C, D, E**. Part A is the safety work and should not wait for the others.

## 2. Before you start

1. Read `AGENT_WORKFLOW.md`, `.agents/rules/coding-rules-general.md` and the source audit.
2. Confirm the base. If it has moved, re-check every line number below before editing.
   ```bash
   git fetch origin claude/release-integration
   git rev-parse origin/claude/release-integration
   npm ci
   npm run fetch:embedder
   npm run fetch:safety-reader
   ```
3. Check PR 416. It is open and changes `useStore.ts`, `BlockScreen.tsx`, `ReadinessScreen.tsx`, `ProfileScreen.tsx`, `SessionScreen.tsx` and `App.tsx`. If it merges first, rebase. If it is still open, keep your changes in those files small, and list the overlap in your PR.

## 3. Work items

One PR per part. For every item: write the test, run it, record that it **fails** on the unfixed code, then fix.

Run a single suite with:

```bash
npm run verify:components -- <SuiteName>
```

### Part A — Safety state (F-01, F-04) · P1

**A1. A stop recorded for one day must not outlive that day (F-01).**

- **Where:** `apps/mobile/src/state/useStore.ts:6217` (`rolloverDay`) and `:10463` (the `vector === null` branch of `computePrescription`).
- **Test first:** extend `SessionReportStopDayHalt` or `BlockScreenNullVectorHalt`. Record a halting report, move the clock two days on, call `rolloverDay` with no readiness data.
- **Done when:**
  1. Today, Plan and Ready no longer show a stop, without a restart.
  2. A stop recorded **today** still shows with no readiness data, and after a restart.
  3. A report being saved as the day changes still lands on the new day and still stops training.
  4. A mild report made today keeps its banner.
  5. The case where readiness data exists behaves as before.
- **Do not** change any stop wording or how long a stop lasts.

**A2. Plan and Ready must respect a stopped session (F-04).**

- **Where:** `apps/mobile/src/screens/BlockScreen.tsx:1295, 1327, 1399, 1451`; `apps/mobile/src/screens/ReadinessScreen.tsx:347, 365, 530, 540`. `state/todayState.ts:172` already returns `stopped_today`.
- **Test first:** add the stopped case beside the completed one in `PlanReadyTodayDone`.
- **Done when:**
  1. After a stop, Plan offers no **Start session** for that day and Ready does not call it planned.
  2. Both reuse Today's approved wording (`TodayScreen.tsx:713-715`). No new copy.
  3. The only way to train again that day is the existing confirmed "Start an extra unplanned session".
  4. The completed, rest-day, halted and live-session cases still pass.

### Part B — Entries that are lost or ignored (F-03, F-06, F-09)

**B1. Save bodyweight when the keyboard closes with Back (F-03) · P1.**

- **Where:** `apps/mobile/src/screens/ProfileScreen.tsx:522-544, 1298-1309`. Follow the pattern from #224 in `components/OneRmRow.tsx:94-108`.
- **Test first:** in `ProfileScreenBodyweightAndOneRm`, type 90 and fire `keyboardDidHide` without `endEditing`; then repeat with an unmount instead.
- **Done when:** both save 90 exactly once. Out-of-range values are still rejected. Blank still clears. Nothing saves while the database is closed or to the wrong athlete after a switch.

**B2. Carry a corrected load to the next set (F-06) · P2.**

- **Where:** `apps/mobile/src/screens/SessionScreen.tsx:989-1010`. The comment there forbids overwriting a load the athlete has typed. Keep that rule.
- **Test first:** in `SessionSlotLoadCarryForward`, log set 1 at 72.5, correct it to 75, and expect set 2 to start at 75.
- **Done when:** the correction carries. A load the athlete already typed for the next set is never overwritten. Correcting an older set does not replace a newer one. The suggestion text does not change.

**B3. Keep the field in view when the keyboard closes (F-09) · P2.**

- **Where:** `apps/mobile/src/components/KeyboardAwareScrollView.tsx:216-219`.
- **Constraint:** this re-scroll was added for #141, and `KeyboardLayout` has a test for it. Keep that fix and that test.
- **Test first:** in `KeyboardLayout`, a field that is already fully visible when the keyboard hides must not move.
- **Done when:** a visible field stays put, and a hidden one is still brought back. Confirm on an emulator with the backup password form: the confirm field is visible after the keyboard closes.

### Part C — Wrong date and a broken check (F-07, F-10) · P2

**C1. Show the real last day of the block (F-07).**

- **Where:** `apps/mobile/src/screens/BlockScreen.tsx:360, 668-670`.
- **Test first:** a block that starts on a Tuesday and has its last session on a Monday.
- **Done when:** the date is the latest session date, not the last row. Search for other uses of "last row is the last date" and list what you find.

**C2. Repair the backup reader's check (F-10).**

- **Where:** `tools/beta-reader/test/verify_beta_reader.mjs:103-104` and its pass message; `package.json:54`.
- **First:** confirm the reader itself handles schema version 82. Do not just change the numbers.
- **Done when:** `npm run verify:beta-reader` exits 0 and the check runs in `verify:ci`, so it cannot go stale unnoticed again.

### Part D — Controls that are hard to reach (F-08, F-17, F-18) · P2/P3

- **D1. Swap sheet (F-08):** make the confirm buttons reachable without scrolling past every option, and show the new exercise's name after a swap. Where: `SessionScreen.tsx:2568-2680`.
- **D2. Routine builder (F-17):** bring a save error into view. Raise the role chips and remove button to `theme.touch.min`. Say "1 movement". Where: `RoutineTemplateBuilder.tsx:809, 1529`.
- **D3. After saving (F-18):** keep the saved goal or warm-up preset, and its confirmation, on screen.
- **Done when:** each has a rendered test, plus an emulator screenshot and screen dump before and after. Use no new wording. If a fix needs some, add it to section 4.

### Part E — Housekeeping (F-14, F-15, F-19, F-20)

- **E1. PR 416 iOS checks (F-14):** read the failing logs, confirm the cause and fix it on that PR. Do not weaken or skip `test1` or `test4`. The cause given in the audit is unconfirmed.
- **E2. Header at 200% text (F-15):** PR 416 changes this. Confirm it on an emulator at 200% with a workout in progress. Fix it only if it still fails.
- **E3. README (F-19):** add `npm run fetch:safety-reader`, and correct the gate and model counts. Follow the result on a clean clone.
- **E4. Unused permissions (F-20):** remove the five with `tools:node="remove"`, as `AndroidManifest.xml:12-14` does for `INTERNET`. Extend `verify:native-config` to fail if they return. Confirm that backup save and restore still work on Android.

## 4. Decisions for the owner

Do not build any of these before a ruling is recorded in `docs/decisions/`. Do not draft safety wording.

| ID | Finding | Question | Audit's suggestion |
| --- | --- | --- | --- |
| **D-1** | F-02 | Should the chest-symptom referral stay visible on Today, Plan, Ready and the saved report for as long as the stop lasts? Should the app ask anything before training resumes? | Yes to the first, using the existing approved sentence. Send the second to clinical review. |
| **D-2** | F-05 | Remove "App text size", or make it work? | Remove it for the beta. The phone's own setting works. |
| **D-3** | F-13 | Should an athlete with no readiness data get a reduced dose? | Needs a prescription ruling. No default suggested. |
| **D-4** | F-13 | When a load has been eased, may the reason say so? | Yes, once wording is approved. |
| **D-5** | F-16 | What should the app say when a one-rep max under 20 kg is refused? | Explain it, as it does above 500 kg. |
| **D-6** | F-11 | List imported sessions in Progress, or correct the two sentences that say they are visible? | Correct the sentences now; list them later. |
| **D-7** | F-12 | Where will the privacy policy live, and where in the app should it be shown? | Needed before a Play submission. The Health Connect link must open it. |
| **D-8** | F-21 | Explain the lighter first week during onboarding or on Plan? | Yes, once wording is approved. |
| **D-9** | F-22 | Retire the known-issues entry for #140? | Only after the remaining screens are checked. |

F-23 (small copy and format faults) can be fixed with whichever of these touches the same screen.

## 5. Out of scope

- Items already held: #140, #174, #180, #182, #183, #186, #199, #207, #254, #256, #297, #298, #344, #370, #372, OD-06 (#380) and PARKED_RR03.
- Animations and missing videos, which #406 covers.
- Stale PRs #7, #21 and #37.
- Migrations 001 to 083, which are frozen. None of this work needs a schema change. If you think it does, stop and ask.

## 6. Checks before each PR

```bash
npm run typecheck
```

```bash
npm run verify:ci
```

```bash
npm run verify:beta-reader
```

`verify:beta-reader` fails until C2 lands. Say so in earlier PRs rather than leaving it out.

For Parts A, B and D, also repeat the audit's steps on an Android emulator or phone, and attach a screenshot with its screen dump. A passing component test does not prove the on-screen fix.

## 7. Reporting and guardrails

- End with the five-part report from `.agents/rules/coding-rules-general.md` §10. Use only `EVIDENCE CAPTURED` or `NOT VERIFIED — <specific reason>`.
- Include the failing output from before each fix as well as the passing output after it.
- Never merge your own PR. Stop after three review rounds and hand back to the owner.
- Never merge `claude/release-integration` into `master`.
- Never skip, weaken or delete a test to get a pass.
- Never claim release readiness while the physical-device gate `npm run verify:release` is `NOT VERIFIED`.

## 8. Ledger entry to add

The audit did not edit `PROMPT_LEDGER.md`, because its branch starts from `master` and the entry numbers would clash. Add this to `claude/release-integration` under the next free number:

```markdown
## Entry NNNN — 2026-12-22 · Android emulator audit and WO-ASTRA-001

**Input:** Owner request to run the app on an Android emulator, audit each feature and write a follow-up work order for Astra 6.3.

**Output:** `docs/audits/android-emulator-audit-2026-12-22/AUDIT_REPORT.md` (23 findings: 4 P1, 11 P2, 8 P3, audited at `1cb80458`) and `docs/WORKORDER_ASTRA_001_ANDROID_AUDIT_REMEDIATION.md`. Documents and evidence only; no product code changed. Physical-device and iOS checks: NOT VERIFIED.
```
