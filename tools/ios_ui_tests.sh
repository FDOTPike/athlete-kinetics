#!/bin/bash
# ios_ui_tests.sh — run the XCUITest user-interaction suite
# (apps/mobile/ios/AthleteKineticsUITests) against the Release simulator build
# on a fresh simulator, one test per freshly installed app.
#
#   tools/ios_ui_tests.sh <file.xctestrun> <App.app> <bundle-id> <out-dir>
#
# Every test runs even when an earlier one fails; the script fails closed at
# the end if any test failed, produced no result, or the app opened a network
# socket. Evidence: one .xcresult and log per test, the AKUI observation lines,
# and the per-second socket samples of the app process. Results are also
# published as annotations (job logs and artifacts are not reachable from
# every reviewer environment).
set -euo pipefail
# Keep ONNX Runtime strictly offline in the simulator child environment too.
export ORT_DISABLE_TELEMETRY=1
export SIMCTL_CHILD_ORT_DISABLE_TELEMETRY=1
XCTESTRUN="$1"; APP="$2"; BUNDLE_ID="$3"; OUT="$4"
TESTS=(
  test1_onboardingNavigationAndAccessibility
  test2_dynamicTypeScalesText
  test4_backupToFilesAndRestore
  test5_workoutLogBackgroundAndRelaunch
)
# Tests on hold by an owner decision, one per line as <test>:<tracking issue>.
# To turn one back on, move its name into TESTS above. Its checks below stay.
# - test3: fails at random on hosted runners; the owner checks Health by hand
#   on a real iPad (issue #254).
HELD_TESTS=(
  test3_healthDenialAndAthleteSwitching:254
)
mkdir -p "$OUT"
# Guarded: with HELD_TESTS=() the bare expansion fails under set -u on Bash 3.2.
if [ "${#HELD_TESTS[@]}" -gt 0 ]; then
  for held in "${HELD_TESTS[@]}"; do
    echo "::notice title=ui ${held%%:*} on hold::not run in CI (owner decision, issue #${held##*:})"
  done
fi
trap 'code=$?; echo "::error title=ui tests::line $LINENO exit $code: $BASH_COMMAND"' ERR

xcrun simctl list -j runtimes devicetypes > "$OUT/simctl-inventory.json"
read -r RUNTIME DEVICE_TYPE < <(node tools/ios_sim_select.mjs "$OUT/simctl-inventory.json")
if ! UDID=$(xcrun simctl create ak-uitest-device "$DEVICE_TYPE" "$RUNTIME" 2> "$OUT/simctl-create.err"); then
  echo "::error title=ui tests::simctl create failed for $DEVICE_TYPE on $RUNTIME: $(tr '\n' ' ' < "$OUT/simctl-create.err" | cut -c1-600)"
  exit 1
fi
SAMPLER_PID=""
cleanup() {
  [ -n "$SAMPLER_PID" ] && kill "$SAMPLER_PID" >/dev/null 2>&1 || true
  xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
  xcrun simctl delete "$UDID" >/dev/null 2>&1 || true
}
trap cleanup EXIT
printf '{"runtime":"%s","deviceType":"%s","udid":"%s"}\n' "$RUNTIME" "$DEVICE_TYPE" "$UDID" > "$OUT/simulator.json"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b

# Offline evidence: once a second, every internet socket the app process holds
# (TCP or UDP, any state). The simulator shares the host's network, so this
# observes behaviour rather than enforcing isolation.
(
  while true; do
    for pid in $(pgrep -f 'AthleteKinetics\.app/AthleteKinetics( |$)' 2>/dev/null || true); do
      echo "sample $(date -u +%H:%M:%S) pid=$pid"
      lsof -nP -a -i -p "$pid" 2>/dev/null | tail -n +2 | sed 's/^/socket /' || true
    done
    sleep 1
  done
) > "$OUT/network-samples.log" 2>&1 &
SAMPLER_PID=$!

# SpringBoard refuses to open an app the simulator is still installing (run
# 52046520201). No code of the app has run then, so the refusal says nothing
# about the app. True for that refusal at a test's first launch, and nothing else.
refused_while_installing() {
  local log; log=$(cat "$1")
  grep -q 'is installing or uninstalling, and cannot be launched' <<< "$log" && ! grep -q 'AKUI launch 2:' <<< "$log"
}

# Under pipefail a failed find may have already printed some paths. Never
# present that partial count as complete or stop the remaining UI tests.
count_crash_reports() {
  local count
  # Bash file tests cannot distinguish absence from denied traversal.
  # lstat also keeps a dangling link distinct from a missing directory.
  if [ ! -d "$1" ] && node -e '
    try { require("node:fs").lstatSync(process.argv[1]); }
    catch (e) { if (e.code === "ENOENT") process.exit(0); }
    process.exit(1);
  ' -- "$1" 2>/dev/null; then
    echo 0
  elif [ -d "$1" ] && count=$(find -H "$1" -type f -name 'AthleteKinetics*' -newer "$2" -print0 2>/dev/null | LC_ALL=C tr -cd '\000' | wc -c | tr -d '[:space:]'); then
    echo "$count"
  else
    echo 'NOT VERIFIED — the search failed'
  fi
}

FAILED=0
for test in "${TESTS[@]}"; do
  # A fresh install per test: no state carries between tests.
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true
  xcrun simctl uninstall "$UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true
  xcrun simctl install "$UDID" "$APP"
  echo "== $test"
  # System log for the app and HealthKit during the test (evidence for the
  # permission flow; content-free system messages).
  xcrun simctl spawn "$UDID" log stream --style compact --level debug \
    --predicate 'process == "AthleteKinetics" OR process == "healthd" OR subsystem BEGINSWITH "com.apple.healthkit"' \
    > "$OUT/$test.system.log" 2>&1 &
  LOG_PID=$!
  # A failing test is reported once, by the annotator below (not the ERR trap).
  run_ui_test() {
    xcodebuild test-without-building -xctestrun "$XCTESTRUN" \
      -destination "id=$UDID" -resultBundlePath "$OUT/$test.xcresult" \
      -only-testing:"AthleteKineticsUITests/AthleteKineticsUITests/$test" \
      > "$OUT/$test.log" 2>&1
  }
  code=0
  run_ui_test || code=$?
  # Once more, and only then: a crash or any other failed launch stands.
  if [ "$code" -ne 0 ] && refused_while_installing "$OUT/$test.log"; then
    echo "::warning title=ui $test launch::the simulator was still installing the app and refused to open it, so no code of the app ran; the test is run once more"
    mv "$OUT/$test.log" "$OUT/$test.refused.log"
    if [ -d "$OUT/$test.xcresult" ]; then mv "$OUT/$test.xcresult" "$OUT/$test.refused.xcresult"; fi
    code=0
    run_ui_test || code=$?
  fi
  kill "$LOG_PID" >/dev/null 2>&1 || true
  echo "$test exit=$code"
  # test3 may accept that HealthKit never answered ONLY if the app's own trace
  # proves no answer arrived; an answer the UI did not show is a failure.
  if [ "$test" = test3_healthDenialAndAthleteSwitching ] && grep -q 'AKUI HEALTH-UNANSWERED' "$OUT/$test.log"; then
    last_start_rev=$(sed -n 's/.*\[ak-health\] request start rev=\([0-9][0-9]*\).*/\1/p' "$OUT/$test.system.log" | tail -n 1)
    start_count=$(grep -c '\[ak-health\] request start' "$OUT/$test.system.log" || true)
    expected_starts=1
    if [ "$start_count" = "2" ] && grep -q 'Authorization session timed out' "$OUT/$test.system.log"; then
      expected_starts=2
    fi
    if [ -n "$last_start_rev" ] && grep -q "\[ak-health\] request settled rev=$last_start_rev" "$OUT/$test.system.log"; then
      echo "::error title=ui $test::the app DID receive HealthKit's answer (trace: request settled rev=$last_start_rev) but the UI never showed it"
      code=1
      FAILED=1
    elif [ "$start_count" != "$expected_starts" ]; then
      # The test ends the unanswered request by relaunching. More than one
      # unanswered "request start" would mean a relaunch, a new athlete or a
      # switch asked again; none would mean the trace is missing.
      echo "::error title=ui $test::an unanswered HealthKit request is accepted only when the app asked once (or twice after a timed-out first session); its trace shows $start_count request start(s)"
      code=1
      FAILED=1
    else
      echo "::warning title=ui $test HealthKit unanswered::healthd never answered the app on this simulator (no 'request settled' for rev=${last_start_rev:-none} in the app trace). Real-sheet denial needs a physical-device check (owner). The app claimed nothing and kept the request pending."
    fi
  fi
  # test3 may accept the app's "did not complete" wording ONLY if healthd's own
  # log shows it timed out the authorization session (no person answered) and
  # the app's trace shows the request settled; otherwise it is a failure.
  if [ "$test" = test3_healthDenialAndAthleteSwitching ] && grep -q 'AKUI HEALTH-TIMEOUT-SHOWN' "$OUT/$test.log"; then
    if grep -q 'Authorization session timed out' "$OUT/$test.system.log" && grep -q '\[ak-health\] request settled' "$OUT/$test.system.log"; then
      echo "::warning title=ui $test HealthKit timed out::healthd timed out the authorization session before showing a sheet (Code=100 in its log); the app showed 'did not complete' and claimed nothing. Real-sheet denial needs a physical-device check (owner)."
    else
      echo "::error title=ui $test::the app showed 'did not complete' but healthd's log has no authorization timeout (or the app trace has no settled request)"
      code=1
      FAILED=1
    fi
  fi
  if [ "$code" -ne 0 ] && [ "$test" = test3_healthDenialAndAthleteSwitching ]; then
    grep -E 'ak-health|HealthKit:auth|ViewServices.*HealthPrivacy' "$OUT/$test.system.log" | tail -30 | cut -c1-240 > "$OUT/$test.health-excerpt.txt" || true
    echo "::warning title=ui $test system log (HealthKit)::$(tr '\n' '~' < "$OUT/$test.health-excerpt.txt" | cut -c1-5500)"
  fi
  # "does not have a process ID" is either the simulator not launching the app or
  # the app ending at launch. The app's own log and any crash report tell which.
  if [ "$code" -ne 0 ] && grep -q 'does not have a process ID' "$OUT/$test.log"; then
    CRASHES=$(count_crash_reports "$HOME/Library/Logs/DiagnosticReports" "$OUT/simulator.json")
    { grep 'AthleteKinetics' "$OUT/$test.system.log" || true; } | tail -25 | cut -c1-200 > "$OUT/$test.launch-excerpt.txt"
    echo "::warning title=ui $test launch::crash reports since the simulator started: $CRASHES; the app's last system log lines: $(tr '\n' '~' < "$OUT/$test.launch-excerpt.txt" | cut -c1-5000)"
  fi
  [ "$code" -eq 0 ] || FAILED=1
  node tools/ios_ui_annotate.mjs "$test" "$code" "$OUT/$test.log"
  if [ -d "$OUT/$test.xcresult" ]; then
    xcrun xcresulttool get test-results summary --path "$OUT/$test.xcresult" --compact > "$OUT/$test.summary.json" 2>/dev/null \
      || xcrun xcresulttool get test-results summary --path "$OUT/$test.xcresult" > "$OUT/$test.summary.json" 2>/dev/null || true
  fi
done

kill "$SAMPLER_PID" >/dev/null 2>&1 || true
SAMPLER_PID=""
SAMPLES=$(grep -c '^sample ' "$OUT/network-samples.log" || true)
SOCKETS=$(grep -c '^socket ' "$OUT/network-samples.log" || true)
printf '{"samples":%s,"socketLines":%s}\n' "${SAMPLES:-0}" "${SOCKETS:-0}" > "$OUT/network-summary.json"
if [ "${SAMPLES:-0}" -eq 0 ]; then
  echo "::error title=ui tests offline::the socket sampler never observed the app process"
  FAILED=1
elif [ "${SOCKETS:-0}" -gt 0 ]; then
  grep '^socket ' "$OUT/network-samples.log" | sort -u | head -8 | cut -c1-300 \
    | while IFS= read -r line; do echo "::error title=ui tests offline::$line"; done
  FAILED=1
else
  echo "::notice title=ui tests offline::$SAMPLES once-a-second samples of the app process across all UI tests: no internet socket (TCP/UDP) held at any sample"
fi
exit "$FAILED"
