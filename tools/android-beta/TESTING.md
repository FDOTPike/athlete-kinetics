# pikeMethods QA • Android test guide

**For supervised software testing with fictional data.** Use a spare Android 8.0 or newer phone and a fictional athlete. Test taps and screens only. Do not exercise, provoke symptoms or follow training recommendations during these checks. Decline health access. Keep backups, notes and screenshots free of personal information.

## Install

1. Get the APK and its SHA-256 from the owner. Confirm the hash against the owner's record. On Windows, run `Get-FileHash .\pikeMethods-QA.apk -Algorithm SHA256` in PowerShell.
2. If pikeMethods QA is already installed, stop and ask the owner before replacing it. Uninstalling removes its local records. The QA package is `com.pikemethods.training.qa`.
3. Open the APK from Files. If your phone asks, allow installs from that source only for this install, then turn that permission off. Keep Play Protect enabled. Stop if a security policy blocks installation.
4. Open **pikeMethods QA**. Confirm it launches in airplane mode without a development computer.

## First pass

Record **pass**, **fail** or **untested** for each row. Report the phone model, Android version, build hash, steps, expected result and actual result privately to the owner. Keep unrelated screen content out of screenshots.

| Check | Expected result |
| --- | --- |
| Fresh start | Complete setup with fictional details. The app works without health access. |
| Plan | Create a guided plan. Open the first workout and record a fictional set. |
| Resume | Background the app during rest, reopen, then close and relaunch. Check the same athlete, set count, loads and remaining rest. |
| Finish | Finish the test workout. Check the summary and history for duplicates or lost entries. |
| Self-directed workout | Create a second practice session. Edit a set, skip one and confirm the summary reflects those actions. |
| Accessibility | Increase system text size and try TalkBack. Look for clipped labels, missing focus and controls you cannot activate. |
| Safety check | On a separate practice day or fictional profile, use Plan → Something feels off. Enter the fictional phrase “I feel dizzy”, select a severity and tap Apply report. Expect a stop. End the test there. |

**Stop testing and notify the owner** if records cross profiles, a stop permits continued logging, data disappears, the app crashes repeatedly, or you see surprising health access. For any actual health concern, stop activity and seek appropriate medical care. The app is offline and cannot notify a coach or emergency services.

## Owner checks before widening access

- On a spare device with fictional records, test a coach profile switch with overlapping session and set IDs. Confirm unsaved load drafts, history, notes and health data stay separate.
- Exercise all four load sources. Test the no-data, denied and connected Health Connect paths using only a dedicated test account.
- Create an encrypted backup. On an isolated test installation, confirm a wrong password leaves the current data intact and the correct password restores the expected profiles and sets. Never send passwords or athlete data with issue reports.
- Run the device memory check on a physical 4 GB target. Keep its evidence private. Review the results and repeat on any replacement APK.
- Keep this QA build in a trusted group. It uses the public Android debug signing key. Verify each replacement APK by its owner-provided hash. It is unsuitable for Play distribution or production data.
