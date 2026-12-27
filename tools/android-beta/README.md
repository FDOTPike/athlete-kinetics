# Owner device check • pikeMethods QA

Use this kit privately on an authorized physical Android phone. Prefer a 4 GB target. It measures an actual inference session with the repository's own memory harness. Nothing is uploaded. The tool does not install, uninstall or clear the app.

## Obtain the Android candidate

This kit is for the supervised, fictional-data test of the October 19 master snapshot `26f6557a793f1cafe9f609fb10e015cfc42d22b0`. It excludes later integration work, including the second safety model, revised chest-stop guidance and the beta question log. Do not use it to assess those features.

1. Sign into GitHub with repository access and [download the original QA artifact ZIP](https://github.com/FDOTPike/athlete-kinetics/actions/runs/39143523905/artifacts/12143530794) before January 16, 2027. The [Android job](https://github.com/FDOTPike/athlete-kinetics/actions/runs/39143523905/job/117726109695) built and verified this candidate. The overall workflow failed in a separate iOS job.
2. With Node 24, run this from the extracted kit root or repository root, replacing the path with your ZIP. Keep it zipped for the command.

   ```
   node tools/android-beta/unpack-ci.mjs "/path/to/athlete-kinetics-qa-candidate-apk.zip"
   ```

   This verifies the original GitHub ZIP against its recorded SHA-256, then checks the embedded candidate identity before producing the APK and candidate.json in a new directory under your home folder. It relies on the Android job for native APK verification. Do not substitute the debug build. A new build needs a new verification record.
3. Follow [the test guide](TESTING.md) for installation. Keep the printed APK digest separate from the file when sharing it with the test lead. Use the printed candidate.json path in the commands below.

## Before capture

1. Install Node.js 24 and Android SDK Platform Tools on the computer. Confirm `node --version` and `adb version` work in a terminal. No npm install is required.
2. Stay in the root of the kit or checkout. Connect exactly one phone, enable USB debugging temporarily and approve your own computer. Check that `adb devices` lists it as “device”.
3. Install the matching **pikeMethods QA** APK from the owner. Open it and complete setup with a fictional test profile. Leave health access denied. Open Plan and expand **Something feels off**. Keep the app foregrounded and the screen awake.
4. Run `node tools/android-beta/check-phone.mjs "/path/to/candidate.json" --check-only`. The helper compares the installed APK's SHA-256 to candidate.json. If it differs, stop. Use a new kit for a different build.
5. Make sure the computer and phone have automatic time enabled and agree to within a second. The harness correlates device log timestamps against computer time.

## Capture and assess

Run `node tools/android-beta/check-phone.mjs "/path/to/candidate.json"`. Wait for five sample lines, then submit a fictional ordinary report such as “My legs are sore after squats”, choose a severity and tap **Apply report**. Stay in the app during the 90-second capture. Do not force a workout or enter any personal information. If semantic matching is unavailable, record the failure.

A successful run identifies a new private pikeMethods-QA folder under your home directory, captures the app's lifecycle markers and process memory, writes a file manifest and detached checksum, and runs the memory audit. Preserve the whole folder unchanged. A checksum lets you detect later changes. It cannot authenticate who performed the run. Record operator, device class, build hash and results separately. Keep evidence on trusted storage. Revoke USB debugging after testing.

- A failed run or missing inference needs investigation. A fresh run creates a new folder.
- Review the audit's actual metric and sampling limitations. A sampled maximum may be only a lower bound on peak memory. The hard ceiling is 536,870,912 bytes, with explicit review required above the 450,000,000-byte target.
- Record the verdict, including any failures. The memory audit alone does not grant permission to distribute. Keep the release gate, physical acceptance tests and owner review in the process.
- To rerun the original repository gate, point AK_MEM_EVIDENCE_SESSION to the generated session.json and run npm run verify:release from a matching, prepared checkout with the QA APK in its standard location. Keep device logs, local paths and raw evidence out of public issues.
