# Commands for the deliberate breaks

**Note added 2026-12-23.** `DELIBERATE_BREAKS.txt` does not show the commands. They are recorded here, and that file is unchanged.

Every run used this command, with the suite from the table:

```bash
npx jest --verbose --config apps/mobile/jest.config.js <suite>
```

Run 7 was made without `--verbose`. Node 24.24.0.

| Run | Label in the log | Suite | What was changed for the run |
| --- | --- | --- | --- |
| 1 | A1 today halt ignored with no readiness | `SessionReportStopDayHalt` | `useStore.ts`: today's recorded stops were filtered out |
| 2 | B1 athlete check removed | `ProfileScreenBodyweightAndOneRm` | `ProfileScreen.tsx`: the check that the typed text belongs to the active athlete was deleted |
| 3 | B3 hidden field not brought back | `KeyboardLayout` | `KeyboardAwareScrollView.tsx`: on Android, a hidden field was left where it was |
| 4 | B2 typed load overwritten | `SessionSlotLoadCarryForward` | `SessionScreen.tsx`: the check for a load already typed was deleted |
| 5 | D1 no scroll after a swap | `SessionNeutralSwap208` | `SessionScreen.tsx`: the movement was dropped from the scroll key |
| 6 | A2 Plan offers a start again | `PlanReadyTodayDone` | `BlockScreen.tsx`: the stopped case was dropped from the start condition |
| 7 | D2 old "movements" wording restored | `BlockScreenRoutineUse` | `BlockScreen.tsx`: the old wording was put back |

## Repeated on the reworked bodyweight code

Run 2 was made before the review of PR 418 changed how bodyweight is saved. It was repeated at `681d825c`, with a second break for the reset:

```text
[B1 athlete check removed] exit 1
   ✕ nothing is saved while the database is closed, or once another athlete is active (318 ms)
   Tests:       1 failed, 11 passed, 12 total
[B1 untouched text saved too] exit 1
   ✕ a training data reset that closes Profile does not save the deleted bodyweight again (247 ms)
   Tests:       1 failed, 11 passed, 12 total
```
