# WO-ASTRA-001 — remediation report for review

- **Date:** 2026-12-23
- **Work order:** [`docs/WORKORDER_ASTRA_001_ANDROID_AUDIT_REMEDIATION.md`](../../WORKORDER_ASTRA_001_ANDROID_AUDIT_REMEDIATION.md)
- **Audit:** [`AUDIT_REPORT.md`](AUDIT_REPORT.md)
- **Base:** `claude/release-integration` at `1cb80458a941c517451c2113f6af985fbe13de63`
- **Branch:** `claude/festive-carson-rpukf2`
- **Reviewer:** Astra 6.3
- **Why the executor changed:** the owner asked for the work order to be taken over on 2026-12-23, because it had not been picked up.

## 1. What changed

| Item | Finding | Change | Commit |
| --- | --- | --- | --- |
| A1 | F-01 · P1 | With no readiness data, a stop with no saved record for today is cleared. Every stop is saved before it is shown, so today's own stop cannot be cleared. | Part A |
| A2 | F-04 · P1 | Plan and Ready recognise a stopped session. They show Today's approved wording, and Plan offers no start for it. | Part A |
| B1 | F-03 · P1 | A typed bodyweight is saved when the keyboard hides and when Profile closes, once. | Part B |
| B2 | F-06 · P2 | A corrected load carries to the next set. A load already typed for that set is kept. | Part B |
| B3 | F-09 · P2 | On Android, a field already in view no longer moves when the keyboard hides. A hidden one is still brought back (#141). | Part B |
| C1 | F-07 · P2 | "Fixed until" shows the latest session date. | Part C |
| C2 | F-10 · P2 | `verify:beta-reader` passes and is now the 26th gate in `verify:ci`. | Part C |
| D1 | F-08 · P2 | The swap's confirm buttons are drawn directly under the chosen exercise and brought into view. After the swap, the page returns to the new exercise. | Part D |
| D2 | F-17 · P3 | A refused routine save brings its reason into view. Role and remove controls meet the 56 dp minimum. "1 movement". | Part D |
| D3 | F-18 · P3 | A saved goal or warm-up preset stays in view. | Part D |
| E3 | F-19 · P3 | README setup includes the safety reader, and the gate and model counts are current. | Part E |
| E4 | F-20 · P3 | Five unused Android permissions are removed. `verify:native-config` fails if one returns or the library adds another. | Part E |

No safety, stop or prescription wording changed. No new wording was added. No migration was added.

### Corrections to the audit

- **F-06.** The audit gave the wrong cause. The app already had code to carry a correction, but it passed no carried load, so a suggestion from a one-rep max replaced the corrected value. The fix is one argument. The audit text is corrected.
- **F-22 is withdrawn.** The known-issues entry for #140 should stay. On the PR 416 build, changing the text size to 200% with the app open cut off the header and a tab label until a restart.
- **F-10.** Only the check's pinned numbers were stale. The reader takes its version from the shared schema contract and already handled version 82.

### Changes after the first review

The first automated review of PR 418 found one bug and four weaknesses. All five were checked and fixed in `681d825c`:

1. **A reset could bring back the deleted bodyweight.** This was new in Part B. A training data reset can close Profile at once, and Profile then saved today's old bodyweight again. Now only text typed since the field was last loaded, saved or reset is saved.
2. **The day-change test** moved by 24 hours, which is not always a calendar day. It now moves by calendar days.
3. **The permission check** passed when the library's manifest was missing or empty. It now fails.
4. **The built app was not checked** for the removed permissions, only the source. `verify:qa-candidate` now reads them from the APK. It names all five on the audited build and none on the fixed one.
5. **The README** called the safety reader "under study" in one place and shipped in another. It now follows the owner's record of 2026-11-28.

## 2. Tests

Each test was written first and failed on the unfixed code for the reason in the audit, except where noted. The output is in [`test-output/FAILING_RUNS.txt`](test-output/FAILING_RUNS.txt).

| Item | Suite | Before the fix |
| --- | --- | --- |
| A1 | `SessionReportStopDayHalt` | 3 failed: the old stop, or the old banner, was still shown |
| A2 | `PlanReadyTodayDone` | 3 failed |
| A2 | `SessionScreen` | 1 failed: "Lower — stopped" not found |
| B1 | `ProfileScreenBodyweightAndOneRm` | 3 failed: nothing was saved |
| B2 | `SessionSlotLoadCarryForward` | 1 failed: set 2 started at 185.0, not 75.0 |
| B3 | `KeyboardLayout` | 1 failed: the field was scrolled |
| C1 | `BlockAdjustmentsPanel` | 1 failed: January 18 not shown |
| C2 | `verify:beta-reader` | exit 1: `82 !== 80` |
| D1 | `SessionNeutralSwap208` | 2 failed |
| D2 | `RoutineTemplateBuilder` | 2 failed |
| D3 | `OnboardingFocusGoal`, `WarmupPresetsPanel` | 2 failed |
| E4 | `verify:native-config` | exit 1: five permissions listed |
| Review 1 | `ProfileScreenBodyweightAndOneRm` | 1 failed: 82.5 was saved again after the reset |

**Not proved by a failing run.** The scroll tests in D1 to D3 failed because the scroll helper did not exist yet. Their real proof is on the emulator (section 4).

**Guards checked by breaking them.** Each of these was broken on purpose, its test failed, and the code was restored. The output is in [`test-output/DELIBERATE_BREAKS.txt`](test-output/DELIBERATE_BREAKS.txt), and the commands are in [`test-output/DELIBERATE_BREAKS_COMMANDS.md`](test-output/DELIBERATE_BREAKS_COMMANDS.md).

1. A1: ignore today's own stop when there is no readiness data (3 tests failed).
2. A2: offer a start on Plan after a stop.
3. B1: save a typed bodyweight without checking whose it is.
4. B2: overwrite a load the athlete has already typed.
5. B3: leave a hidden field hidden (#141).
6. D1: do not scroll after a swap.
7. D2: restore the old "movements" wording.

## 3. Automated checks

Run at `681d825c` with Node 24.24.0. The commit that adds this text changes no code. The output is in [`test-output/GATES.txt`](test-output/GATES.txt).

| Check | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| Component suite | 263 of 263 suites, 7,086 of 7,086 tests |
| The preflight and the 25 other gates in `verify:ci`, each run on its own | exit 0 |
| `assembleQa` | built |

GitHub's checks on `8be564c3` ([run 51317822074](https://github.com/FDOTPike/athlete-kinetics/actions/runs/51317822074)), which holds the same app code as `681d825c`:

| Job | Result |
| --- | --- |
| Verification suite, `npm run verify:ci` as one command | success |
| Android QA and debug APKs | success |
| iOS simulator, Xcode 26 | success, with `test1`, `test2`, `test4` and `test5` at exit 0 |
| iOS simulator, Xcode 27 | success, with `test1`, `test2`, `test4` and `test5` at exit 0 |

An earlier run on `c0596a53` was cancelled during the Xcode 27 tests. Its logs do not say why.

**One iOS failure after that.** On `4b73fec4`, which changes only documents, the Xcode 27 job failed `test4` ([run 51403070002](https://github.com/FDOTPike/athlete-kinetics/actions/runs/51403070002)). The other jobs passed.

- EVIDENCE CAPTURED: after the second RESTORE tap, the Files sheet was still absent when the test's 30 s of waits for its controls ran out. It was open when the test failed 30 s later. The first sheet in that run took 27.6 s, against 9.4 to 23.5 s in three passing runs.
- Cause: the test never waited for the sheet itself, so a slow sheet used up the time meant for finding the file.
- Fix: `waitForFilesSheet` in `AthleteKineticsUITests.swift`. The existing waits and assertions are unchanged and start once the sheet is open. If it does not open within 120 s, the test fails and says so. `verify:native-config` checks this, and failed on the old test code.
- EVIDENCE CAPTURED: with the fix, `test4` and every other job passed on `dd8f244c`, on both Xcode versions ([run 51423986473](https://github.com/FDOTPike/athlete-kinetics/actions/runs/51423986473)). The sheet opened in 5.2 to 6.7 s.
- NOT VERIFIED: the fix against a slow sheet, which has not happened again. Also why the simulator was slow: the saved test result is on a host this session cannot reach.

## 4. On-screen re-check

Android 14 x86_64 emulator, software-emulated, airplane mode, over the audit's own data. The clock was moved by hand to 24, 26, 28 and 29 December.

| Build | From | SHA-256 | Used for |
| --- | --- | --- | --- |
| A | `3816cae9` | `4ed2633aab471d79402ae933f0a6712b97603412ed2ed4e8f1150300d8e8df87` | F-03, F-04 (Plan, Ready), F-07, F-08, F-09, F-18 (goal) |
| Final | `757c2945` | `f65224f7c311f09441435744280a774708f2dea8863e17152ddc1018af69acbe` | F-01, F-04 (workout screen), F-06, F-09 (full keyboard), F-17, F-18 (warm-up) |
| Backup test only | `757c2945` with `BACKUP_KDF_N` lowered to 1,024, never committed | `132ab51117dfafe096daaf2d2529754a1255459bddb910cd656a8fadf187da60` | F-20 |
| After the first review | `681d825c` | `9a8ce0299c3de4af956d527810694c15032ad9540c144580b049dfe5a4a8d017` | F-03 again, and the reset |
| PR 416 | `c00e103c` | `2f89886d70fd8e95c99b45545c1022875587be535e647b55632742b1f24c9a3e` | F-15 |

What was seen, each as `EVIDENCE CAPTURED`:

- **F-01.** Chest pain reported on 26 December: training stopped. Two days later, in the same running process (5273), Today, Plan and Ready showed no stop. The report was still in the database.
- **F-03.** 90 was typed and the keyboard closed with Back. The field showed 90.0 and the database had the row. Repeated with 91 after the saving code was reworked. A training data reset then closed Profile, and no bodyweight was left in the database.
- **F-04.** After a stopped session, Plan and Ready said it was closed, and no plain start was offered on Plan or the workout screen.
- **F-06.** Set 1 was corrected from 72.5 to 75. Set 2 started at 75.0, and the suggestion still said 72.5.
- **F-07.** "FIXED UNTIL MON, JAN 18, 2027".
- **F-08.** An exercise at the bottom edge was chosen. Both confirm buttons appeared under it, in view.
- **F-09.** The password field stayed at the same height when the keyboard closed, with both the small test keyboard and Android's full-size one.
- **F-15.** On the PR 416 build at 200% text, with a workout in progress and after a restart, the header is whole. No separate fix is needed. This branch still has the old header until PR 416 merges.
- **F-20.** With the five permissions removed, a backup was saved to Downloads and restored from there. An entry added after the backup was gone, as a full replace should do. The password step was the cheaper test-only one.
- **F-17, F-18.** The refused save showed its reason. The saved goal and the saved warm-up preset were in view.

### Not checked

- `NOT VERIFIED — no physical phone`: `verify:release`, memory, speed, TalkBack.
- `NOT VERIFIED — no iPhone or iPad`: iOS on a real device. The simulator jobs passed (section 3), but no iOS screen was re-checked by hand. B3 is limited to Android for this reason; iOS keeps its old behaviour.
- `NOT VERIFIED — covered by tests only`: today's own stop staying after a restart with no readiness data, and a report saved across midnight.
- `NOT VERIFIED — covered by tests only`: reject, clear and athlete-switch rules for bodyweight.
- `NOT VERIFIED — too slow on this emulator`: backup with the shipping password setting.

## 5. Not done, and why

| Item | Reason |
| --- | --- |
| E1 · F-14 · PR 416 iOS failure | Diagnosed, not fixed. PR 416's branch was outside this session's permission to push. See below. |
| D-1 to D-8 and D-10 | Waiting for the owner. Nothing was built for them. F-02, the chest-pain wording, is still open. |
| F-23 small copy faults | Tied to those decisions. |

**F-14 diagnosis.** EVIDENCE CAPTURED from code and CI logs. PR 416 adds an index at the top of Profile with the text "History and data" (`ProfileScreen.tsx:821, 828` at `c00e103`). The real section below has the same label. The UI test looks up that label and taps the first match (`AthleteKineticsUITests.swift:60-63, 404`), so it taps plain text and nothing opens. The failure logs list both elements.
Suggested fix, on PR 416: give the real section its own identifier and tap that. Do not weaken `test1` or `test4`. NOT VERIFIED — the fix was not run.

## 6. Judgment calls for the reviewer

1. **One pull request instead of five.** This session may push to one branch only. Each part is its own commit, so the parts can be reviewed separately.
2. **A third start button.** While re-checking F-04 on screen, the workout screen still offered a plain "Start session" after an empty extra session. The audit had missed it. It is closed in the second Part A commit.
3. **Completed days are unchanged.** The same workout-screen button can still appear after a *completed* session. The work order covers stopped sessions only.
4. **Ready's heading is unchanged.** On a stopped day it can still say "Train steadily today" above "That planned session is closed for today." It already does this on completed days, and changing it needs wording.
5. **Pinned gate count.** Adding a gate meant changing 25 to 26 in two self-checks that pin the number on purpose.
6. **Release-filing citations.** Seven line references moved with the code and were re-pinned. Their text did not change.
7. **`WAKE_LOCK` stays.** The same library also adds it. It was not among the five in the work order, and no use of it was traced.
8. **Role buttons wrap.** At 56 dp they take two rows on a 411 dp wide screen.
9. **Related open issue.** With the stop now ending on time, an athlete with no readiness data starts the day on a screen that does not offer "Something feels off". That is issue #180, which is held.
10. **Overlap with PR 416.** Both change `useStore.ts`, `BlockScreen.tsx`, `ReadinessScreen.tsx`, `ProfileScreen.tsx` and `SessionScreen.tsx`. Whichever merges second needs a rebase and a re-check of F-04 and F-07.

### New finding for a separate item

**F-24 · P2 · A local Android rebuild can ship old engine code.** EVIDENCE CAPTURED. After a change to `packages/core-db` alone, `assembleQa` reported `createBundleQaJsAndAssets UP-TO-DATE` and the app contained the previous bundle, byte for byte. The bundle step watches only `apps/mobile` (`apps/mobile/android/app/build.gradle`, `react { root = file("../../") }`), not `packages/`. CI is not affected, because it builds from a clean checkout. Until it is fixed, run `:app:createBundleQaJsAndAssets --rerun` after changing `packages/`. Not fixed here: it is outside the work order. This branch changes nothing under `packages/`.

## 7. Next action

Astra 6.3 reviews Part A first. The owner merges.

## 8. Evidence index

Files are in `evidence-fixed/`, each as `.png` and `.xml`. A script confirmed that the text in the fourth column is in the paired `.xml`. For F-01 and F-04 it also confirmed that the old stop text and "Start session" are absent.

| Finding | File | Shows | Text found | PNG SHA-256 (first 16) |
| --- | --- | --- | --- | --- |
| F-01 | `318_fix_halt_dec26` | 26 Dec: chest pain reported, stop shown | Training is paused | `20b9fdf4ecd6f72b` |
| F-01 | `319_fix_dec28_today` | 28 Dec, app never closed: no stop on Today | Rest day | `8353708132d0961c` |
| F-01 | `320_fix_dec28_plan` | 28 Dec: no stop on Plan | FOUR-WEEK TRAJECTORY | `02524e8a8fff2045` |
| F-01 | `321_fix_dec28_ready` | 28 Dec: no stop on Ready | No readiness yet | `a19babcc4d9f62f8` |
| F-03 | `301_fix_bw_back` | 90 typed, keyboard closed with Back, kept as 90.0 | 90.0 | `e0caf2456ea9a285` |
| F-04 | `306_fix_plan_stopped` | Plan after a stop: closed, no Start session | Lower — stopped | `7ab2d049304ba9dc` |
| F-04 | `307_fix_ready_stopped` | Ready after a stop | That planned session is closed for today. | `6d8f52a5269e97ba` |
| F-04 | `317_fix_idle_stopped` | Workout screen after an empty extra session: no start | Upper — stopped | `0611cb82e49f75e5` |
| F-06 | `315_fix_corrected` | Set 1 corrected to 75 | Set 1 logged: 8 reps at 75.0 kg | `8b23faa5ddcd3062` |
| F-06 | `316_fix_set2` | Set 2 starts at 75.0; suggestion still 72.5 | Coach suggests 72.5 kg | `d362e548ad6fd9f9` |
| F-07 | `306_fix_plan_stopped` | Right end date | FIXED UNTIL MON, JAN 18, 2027 | `7ab2d049304ba9dc` |
| F-08 | `304_fix_swap_confirm` | Confirm buttons under an exercise picked at the bottom edge | For today only | `9a268a645f400a34` |
| F-08 | `305_fix_after_swap` | Page back at the new exercise | Single-Leg Romanian Deadlift | `b67d0789c0d2f2b2` |
| F-09 | `302_fix_kb_backup` | Backup form after the keyboard closes | Confirm backup password | `b1812a5f1350d462` |
| F-09 | `313_fix_kb_full_closed` | The same with the full-size keyboard | Confirm backup password | `d383220dcf8e3173` |
| F-17 | `309_fix_routine_error` | Refused save: reason in view | Template name must be between 1 and 80 characters. | `e43e901919cdd58d` |
| F-17 | `310_fix_role_chips` | Role and remove controls, 98 px = 56 dp | Remove day 1 slot 1 | `bff889999a954c14` |
| F-18 | `308_fix_goal_saved` | Saved goal and its confirmation | Goal saved. | `a601cc7d0f249ce5` |
| F-18 | `311_state` | Saved warm-up preset at the top | SecondWarmup | `9ebc930f4545960a` |
| F-20 | `322_fix_backup_saved` | Backup saved without the storage permissions | Encrypted backup saved to the location you chose. | `b63b3f43f7b827ba` |
| F-20 | `324_fix_restored` | Restore from that file complete | Restore complete. All athlete data was replaced from the backup. | `3b1c5460c3879a29` |
| F-15 | `327_pr416_header_200_restart` | PR 416 at 200% text after a restart: header whole | Resume workout | `2e3297ed13e4a622` |
| F-22 | `326_pr416_plan_200` | PR 416 at 200% changed while open: header and tab label cut off (see image) | Resume workout | `f56df4f79fc646ec` |
| F-03 | `330_r1_bw_back` | After the review fix: 91 typed, keyboard closed with Back, kept as 91.0 | 91.0 | `bd669bc80c9fe83e` |
| F-03 | `331_r1_after_reset` | After a reset Profile closes into program setup; no bodyweight row was left | BUILD YOUR PROGRAM | `74e86746f1b978ce` |
