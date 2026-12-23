# Android emulator audit — feature walk of pikeMethods 1.0.0-beta.1

- **Date:** 2026-12-22
- **Audited tree:** `claude/release-integration` at `1cb80458a941c517451c2113f6af985fbe13de63`
- **Not audited:** `master` (`26f6557`). It is 1,071 commits behind the audited tree and is an ancestor of it.
- **Work order for the fixes:** [`docs/WORKORDER_ASTRA_001_ANDROID_AUDIT_REMEDIATION.md`](../../WORKORDER_ASTRA_001_ANDROID_AUDIT_REMEDIATION.md)
- **Fixes:** [`REMEDIATION_REPORT.md`](REMEDIATION_REPORT.md), 2026-12-23. This report describes the app before them.
- **Evidence:** paired screenshot and UIAutomator dump for each finding, indexed in section 6

## 1. Result

The app installs, runs offline and completes its main training flow without a crash or hang. Most features work as described. The walk found **23 defects or gaps: 4 P1, 11 P2 and 8 P3**.

The four P1 findings:

1. **F-01.** A one-day safety stop never ends while the app stays in memory.
2. **F-02.** The advice to seek medical assessment for chest pain is shown once, then replaced by the text used for a sore knee. This needs an owner or clinical ruling.
3. **F-03.** Bodyweight is silently lost when the keyboard is closed with Back.
4. **F-04.** After a stopped session, Plan offers the workout again and starts a different one.

This report does not support a release-readiness claim. The physical-device gate `npm run verify:release` is `NOT VERIFIED — no physical device was available`.

## 2. How it was tested

| Item | Value |
| --- | --- |
| Device | Android 14 (API 34) x86_64 emulator, 720×1520, software-emulated, airplane mode |
| Audited build | `assembleQa` from the audited tree, SHA-256 `45a5154a53659836b09ccead853210a559e8bbb234e3f0eb9a24744774cf1a9c` |
| Beta build (Question box only) | same tree with `AK_BETA_BUILD=on`, SHA-256 `82c8cc446b6700ea7bc515f496f29332d97f70647d8258c06c4ba22ea60245a6` |
| Backup test build (test only) | same tree with `BACKUP_KDF_N` lowered from 65,536 to 1,024, SHA-256 `3a59f3ef6d5d4f03b1f45b80d1ae61f4a3aa7bc37adf5e28ab195cc1654c98f6`. Never committed. |
| Clock | Set by hand from 22 to 24 Dec 2026 to test a day change |
| Checks | On-screen text from UIAutomator, plus read-only queries on copies of the app database |

**Limits.** The emulator has no hardware acceleration, so nothing here says anything about speed, memory or battery. Backup password processing would have taken about 50 minutes per pass on it, which is why the test-only build exists. Backup and restore were therefore exercised with real encryption but a cheaper password step.

## 3. Findings

Severity follows `AGENT_WORKFLOW.md`: **P1** safety, data loss, or claimed end to end but is not; **P2** material gap with a workaround; **P3** minor.
Line numbers are at the audited commit. "PR 416" means [FDOTPike/athlete-kinetics#416](https://github.com/FDOTPike/athlete-kinetics/pull/416) at `c00e103`.

### P1

#### F-01 · A one-day safety stop never ends while the app stays in memory

EVIDENCE CAPTURED. A chest-pain report stopped training on 22 Dec. The app was left in the background and reopened on 24 Dec without being closed.

- Today, Plan and Ready still said training was stopped **"for today"** (`134`, `136`). Leaving and reopening the app again changed nothing.
- "Review safety report" said **"No report could be read for today."** (`139`), so the athlete had no way out on screen.
- Only force-closing the app cleared it (`140`).

**Cause.** `apps/mobile/src/state/useStore.ts:10463`. On a day with no readiness data, `computePrescription` returns early. That branch sets a halt when today has one, but never clears an old one. The comment at `:10504` states the intended rule: "a stale in-memory halt must never outlive its day." `docs/decisions/IN_SESSION_STOP_DAY_HALT_2026-11-05.md` scopes the stop to the day.

**Who it affects.** Anyone without a wearable, because their new day starts with no readiness data. PR 416 does not fix it.

#### F-02 · The chest-pain medical referral disappears (owner or clinical ruling)

EVIDENCE CAPTURED. When the report is saved the app says: "Chest symptoms under load: stop immediately. This is outside training; seek medical assessment." (`70`; `packages/inference/assets/phrase-codebase.json:214`).

After that screen closes, the referral is on none of Today, Plan, Ready or the saved-report review. The first three show the same sentence used for every other stop: "Next: rest today and check in tomorrow. If it has not settled, or it gets worse, seek qualified professional advice." (`71`). The review says only "Matched: Chest pain" and "Training stopped for today." (`78`).

**Cause.** `apps/mobile/src/state/haltCopy.ts:8-11` holds one sentence for every halt. Issue #178 ruled on that wording with a knee-pain example. No ruling or clinical docket item found covers chest symptoms. Once F-01 is cleared, the app also offers squats and deadlifts two days later with no follow-up question (`140`).

Agents must not write or change this wording. See decision D-1.

#### F-03 · Bodyweight is silently lost when the keyboard is closed with Back

EVIDENCE CAPTURED, reproduced twice. "90" was typed in **Bodyweight today** and the keyboard closed with Back. The field still showed 90 (`180`). After switching to Progress and returning, the field was empty (`181`), and the database had no entry for the day. Nothing warned the athlete.

**Cause.** `apps/mobile/src/screens/ProfileScreen.tsx:1304` saves only on `onEndEditing`, which Android does not send when Back closes the keyboard. Issue #224 fixed the same defect for one-rep maxes (`apps/mobile/src/components/OneRmRow.tsx:106-108`); this field was missed. PR 416 does not fix it.

#### F-04 · After a stopped session, Plan offers the workout again and starts a different one

EVIDENCE CAPTURED. The planned Lower session was stopped after one set.

| Screen | What it says |
| --- | --- |
| Today | "That planned session is closed for today." (`152`) |
| Plan | "3 movements are planned. Start when you are ready.", with **Start session** (`154`) |
| Ready | "Lower session planned today." (`158`) |

Plan's **Start session** opened a **self-directed session with one exercise** (`155`), with no warning. The database recorded `origin_kind = free_form`.

**Cause.** `apps/mobile/src/screens/BlockScreen.tsx:1295` and `apps/mobile/src/screens/ReadinessScreen.tsx:347` check only for `completed_today` and ignore `stopped_today` (`apps/mobile/src/state/todayState.ts:172`). Today already handles it, and the comment at `TodayScreen.tsx:717-719` says why no plain start may be offered. PR 416 does not fix it.

### P2

#### F-05 · "App text size" does nothing

EVIDENCE CAPTURED. All 13 text items on Progress had identical positions and sizes at EXTRA LARGE and SYSTEM (`120`, `121`).
**Cause.** The setting is read only in `apps/mobile/src/components/FocusPrimitives.tsx:32`, and nothing imports that file. The control is at `ProfileScreen.tsx:1227`. The phone's own text size works. See decision D-2.

#### F-06 · A corrected load does not carry to the next set

EVIDENCE CAPTURED. Set 1 was corrected from 72.5 to 75 kg and saved, but set 2 still offered 72.5 (`30`, `32`). This contradicts closed issue #231.
**Cause (corrected 2026-12-23).** `apps/mobile/src/screens/SessionScreen.tsx:1037`. The app does refill the field after a correction, but passes no carried load, so a suggestion from a one-rep max wins over the corrected value. The first version of this report blamed the wrong lines.

#### F-07 · Plan shows the wrong end date

EVIDENCE CAPTURED. Plan says "FIXED UNTIL SAT, JAN 16, 2027" (`14`), but its own calendar has a session on Monday 18 January (`153`).
**Cause.** `BlockScreen.tsx:360` takes the last item of a list ordered by weekday number (`useStore.ts:6534`), not by date. Any block that starts midweek is affected. PR 416 keeps the same line.

#### F-08 · The swap sheet's confirm buttons are out of reach

EVIDENCE CAPTURED. The confirm buttons sit below at least 19 options, five full swipes down, with nothing pointing to them (`46`, `48b`). They stay disabled until both a reason and an exercise are chosen, and nothing says so.
**Where.** `SessionScreen.tsx:2568-2660`.

#### F-09 · Closing the keyboard scrolls the field out of view

EVIDENCE CAPTURED. After typing a backup password and closing the keyboard, the field was cut off at the bottom and everything after it was off-screen (`124`). The same jump happened in onboarding and the goal form.
**Cause.** `apps/mobile/src/components/KeyboardAwareScrollView.tsx:216-219` scrolls to the field again after the keyboard has gone. This was added for #141, so a fix must keep that case working.

#### F-10 · `npm run verify:beta-reader` fails

EVIDENCE CAPTURED. Exit code 1. `tools/beta-reader/test/verify_beta_reader.mjs:103-104` expects schema version 80 and slot 81; the tree is at 82. The command is in neither `verify:ci` nor `.github/workflows/ci.yml`, so nothing reported it.

#### F-11 · Imported history is mostly invisible, but the app says otherwise

EVIDENCE CAPTURED. After an import dated 1 Dec, the app said "History imported. It is visible in the local timeline." (`206`). Progress still said "No finalized session outcomes recorded yet." (`208`). The data was saved correctly.
**Cause.** Imports appear only as part of daily totals in **Measured days**, which shows the latest 14 days (`apps/mobile/src/screens/ProgressScreen.tsx:269`, `ProfileScreen.tsx:345`). Older imports never appear. The claims are at `ProfileScreen.tsx:1294` and `:1387`. See decision D-6.

#### F-12 · The app contains no privacy policy, and Health Connect links to one

EVIDENCE CAPTURED. Health Connect's permission screen offers a "privacy policy" link for the app (`184`). Tapping it reopened the app on Profile with "Permission not granted" (`185`). No policy text or link was found in the app.
This answers the open `TODO(owner)` in `docs/release/beta/HEALTH_APPS_DECLARATION.md:7`. See decision D-7.

#### F-13 · "Neutral" readiness lowers the dose (owner ruling, prescription)

EVIDENCE CAPTURED. With no readiness data, the default score of 50 falls under the `r < 55` rule in `packages/inference/src/policyReference.ts`: load −10%, one set fewer, effort capped at 7.5. After the app was restarted mid-workout, the suggestion changed from 72.5 to 65.0 kg (`37`), and the reason still read "Based on your 100.0 kg 1RM". See decision D-3.

#### F-14 · iOS checks fail on PR 416

EVIDENCE CAPTURED for the failure: both iOS jobs concluded `failure` at `c00e103`, and the logs name `test1` and `test4` at `AthleteKineticsUITests.swift:405`.
NOT VERIFIED — cause not reproduced, because iOS cannot run here. Likely cause: the new Profile index text "History and data" is matched before the real section.

#### F-15 · At 200% text the app name fills half the screen during a workout

EVIDENCE CAPTURED. "pikeMethods" stacks one letter per line and the header takes nearly half the screen (`216`).
**Cause.** `apps/mobile/src/App.tsx:397` lets the name shrink to nothing. PR 416 changes this rule (`minWidth: 112`). NOT VERIFIED — the PR 416 build was not run.

### P3

| ID | Finding | Where |
| --- | --- | --- |
| F-16 | A one-rep max under 20 kg is silently cleared, including an existing one. Over 500 kg is explained. | `OneRmRow.tsx:28-32` |
| F-17 | Routine builder shows save errors only at the top of a form several screens long. Role chips and the X are about 25 dp tall; the app's minimum is 56. "1 movements". | `RoutineTemplateBuilder.tsx:809`, `:1529` |
| F-18 | After saving a goal or a warm-up preset, the page lands in an unrelated section, so the confirmation is off-screen. | `FocusGoalsPanel.tsx`, `WarmupPresetsPanel.tsx` |
| F-19 | README Quickstart omits `npm run fetch:safety-reader`, without which the preflight exits 1. It also says 24 gates (now 25) and one model (now two). | `README.md:56-57, 104` |
| F-20 | Five unused permissions come from a dependency: read and write external storage, network state, Wi-Fi state, and download without notification. The store and privacy drafts do not mention them. | merged manifest; `AndroidManifest.xml:12-14` |
| F-21 | The first week has fewer sessions than the athlete chose. The explanation appears only in program setup. | `ProgramSetupScreen.tsx:597-664` |
| F-22 | **Withdrawn 2026-12-23.** This report said the known-issues entry for #140 looked out of date, because changing the system text size with the app open gave the same layout as a restart on Today (130%) and Plan (200%). On the PR 416 build the same change cut off the header and a tab label until a restart. The entry should stay. | `docs/release/BETA_KNOWN_ISSUES.md:8` |
| F-23 | Small copy and format faults: Profile steps jump from 4 to 6; raw dates such as "2027-03-16"; the backup timer freezes while encrypting; the demo athlete has 1,143 sets but Progress says no sessions. | `ProfileScreen.tsx:971, 977`; `BlockScreen.tsx:1379` |

## 4. Feature coverage

"Works" means the behaviour was seen on screen, and checked in the database where data was saved.

| Area | Result |
| --- | --- |
| Install, first launch, offline use | Works |
| Onboarding | Works; F-09, F-21 |
| Today | Works; F-01 |
| Plan, program setup, pause and resume | Works; F-04, F-07 |
| Warm-up: complete, skip, change; saved presets | Works; F-18 |
| Workout: log, correct, rest timer, bands, skip, resume after force-close | Works; F-06 |
| Exercise swap | Works; F-08 |
| Stop, finish, summary, session feel, extra session | Works; F-04 |
| Discomfort and "something feels off" reports | Mild report works; F-01, F-02 |
| Readiness | Works; F-13 |
| Progress, measured days, focus | Works; F-11 |
| Goals: required fields, save | Works; F-18 |
| Library: search, filters, detail, video link | Works |
| One-rep maxes, bands, activities | Works; F-16 |
| Bodyweight | F-03 |
| Glossary | Works |
| Display settings | F-05 |
| Health and training support: request and withdraw a pause | Works on Today, Plan and the workout |
| Health Connect: deny, grant, sync | Works; F-12. Real readings NOT VERIFIED — the emulator has no health data |
| Encrypted backup: password rules, interruption, save, wrong password, restore | Works, on the test-only build. A deleted routine came back and the database passed its integrity check |
| History import: unknown exercise, valid file, duplicate | Works; F-11 |
| Reset training data | Works; other athlete untouched |
| Several athletes, demo athlete, verification lab | Works; lab reported 6 passed |
| Routine builder | Works; F-17 |
| Question box (beta build) | Works: term, symptom and unrelated questions each got the right kind of answer |

### Not verified

- `NOT VERIFIED — no physical device`: memory gate, `verify:release`, speed, battery, TalkBack, real Health Connect data.
- `NOT VERIFIED — no Mac available`: anything on iOS.
- `NOT VERIFIED — too slow on this emulator`: backup and restore with the shipping password setting.
- `NOT VERIFIED — not reached in this walk`: saving a sport, recording a goal measurement, assigning a warm-up preset to a session, clinician instructions, block completion and review, the "previous data recovery" screen after a restore.

## 5. Automated checks

Run on the audited tree with Node 24.24.0, each on its own.

| Check | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| Component suite | 263 of 263 suites, 7,052 of 7,052 tests |
| 24 individual `verify:*` commands, and the preflight | exit 0 |
| `assembleQa`, default and beta | built |
| `npm run verify:beta-reader` | **exit 1** (F-10) |
| `verify:qa-candidate` | NOT VERIFIED — not run |
| `verify:memory-contract`, `verify:release` | NOT VERIFIED — need a physical device |

No app crash or hang was recorded. Every app exit in Android's own log was a force-stop or reinstall done by the audit.

## 6. Evidence index

Files are in `evidence/`, each as `.png` and `.xml`. A script confirmed that the text in the fourth column is present in the paired `.xml`.

| Finding | File | Shows | Text found | PNG SHA-256 (first 16) |
| --- | --- | --- | --- | --- |
| F-01 | `134_today_dec24` | 2 days later, Today still paused | Training is paused | `94faa3f2c400b862` |
| F-01 | `136_plan_dec24` | 2 days later, Plan still says stop | Stop training for today | `93203089cf136244` |
| F-01 | `139_stale_halt_review` | Review finds no report for today | No report could be read for today. | `622b64b34e32df64` |
| F-01 | `140_dec24_after_relaunch` | Force-close clears it; workout offered | Start workout | `026fa7b973977f3c` |
| F-02 | `70_report_redflag` | Advice when the report is saved | seek medical assessment | `07caa5d074f9632d` |
| F-02 | `71_today_halted` | Advice on Today afterwards | If it has not settled | `d00a2fe335b31649` |
| F-02 | `78_review_report3` | Saved-report review | Chest pain | `fc4e7f6daaef8382` |
| F-03 | `180_bw_typed` | 90 typed, keyboard closed | 90 | `0193919ee1129128` |
| F-03 | `181_bw_lost` | Field empty after leaving and returning | Bodyweight today in kilograms | `3635fbe489d29049` |
| F-04 | `152_today_after_finish` | Today: session closed | closed for today | `b823e8c34f9a872e` |
| F-04 | `154_plan_contradiction` | Plan: start when ready | Start when you are ready | `d2901968992179b9` |
| F-04 | `155_plan_start_after_stop` | What Plan's start button opened | SELF-DIRECTED SESSION | `42e8148b1dc54e64` |
| F-04 | `158_ready_after_stop` | Ready: still planned | planned today | `1419c51a303d8c84` |
| F-05 | `120_progress_xl` | Progress at EXTRA LARGE | RECENT SESSIONS | `c93fac17d8947e7b` |
| F-05 | `121_progress_system` | Progress at SYSTEM | RECENT SESSIONS | `6bb0e15731b6751d` |
| F-06 | `30_corrected` | Set 1 corrected to 75 | 75 | `a2e71a8d9bf2387c` |
| F-06 | `32_set2` | Set 2 still offers 72.5 | 72.5 | `2b708ff38c5ffb99` |
| F-07 | `14_plan` | Wrong end date | JAN 16, 2027 | `7a5558f5aadb496b` |
| F-07 | `153_plan_full_2` | Same calendar, last session | lower session on 2027-01-18 | `cbe86994c66e34f4` |
| F-08 | `46_swap` | Swap sheet, top | (see image) | `57b0a7691c8b65a0` |
| F-08 | `48b_swap_confirm` | Confirm buttons, five swipes down | For today only | `28e2e88d47f3884f` |
| F-09 | `124_bk_short` | Password field cut off after keyboard closes | Backup password | `9bd1e5d931e00633` |
| F-11 | `206_import_ok` | Import claims it is visible | visible in the local timeline | `b1a44eab5474ad60` |
| F-11 | `208_progress_import` | Progress afterwards | No finalized session outcomes recorded yet. | `e185b72d1e03506f` |
| F-12 | `184_health_permission2` | Health Connect links to a privacy policy | privacy policy | `7257e9544f40a49a` |
| F-12 | `185_privacy_link` | What the link opened | Permission not granted | `a51eea83aa7650ff` |
| F-13 | `37_why65` | Suggestion eased to 65.0 | 65 | `9c46f9bd8ab2915d` |
| F-15 | `216_plan_200_live` | Header at 200% text | Resume workout | `c10dec09abeb5768` |
| OK | `177_restore_preview` | Restore preview | Replace only | `ea82f44e1c3bb7ec` |
| OK | `178_restored` | Restore complete | Restore complete | `a45a4d4462ecac3d` |
| OK | `221_q_chest` | Question box, symptom | seek qualified professional advice | `a203d74acefc8413` |
| OK | `230_today_paused_support` | Review pause on Today | Coach suggestions on hold | `c97e880105190770` |

## 7. Report

1. **What was done.** Built and ran the app on an emulator, walked the features in section 4, and wrote this report, the evidence folder and the work order. No product code changed.
2. **Commands and output.** Sections 2 and 5.
3. **Not verified.** Listed at the end of section 4.
4. **Judgment calls.** Audited `claude/release-integration` because `master` is far behind it. Rated F-03 as P1 because typed data is lost. Rated F-05 and F-11 as P2 because no training data is lost. Used a test-only build for backup, and set the emulator clock forward for the day change.
5. **Next action.** The owner authorizes Part A of the work order and rules on D-1.
