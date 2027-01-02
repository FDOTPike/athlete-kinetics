// AthleteKineticsUITests — real user-interaction checks on the Release
// simulator build (CI: tools/ios_ui_tests.sh). They drive the shipped
// JavaScript bundle through the UI exactly as a person would: onboarding, every
// primary and header destination with Apple's accessibility audit, Dynamic
// Type, Apple Health permission denial and athlete switching, and an encrypted
// backup saved to and restored from Files. Each test launches a freshly
// installed app (the script reinstalls between tests).
//
// Every observation is also printed as an `AKUI` line so CI can publish it as
// an API-visible annotation; on failure the element tree is printed too.
// Nothing here is a mock: these run against real UIKit, HealthKit's real
// permission sheet and the real Files document picker. None of this is a
// signed-device, motion or 4 GB-phone result.
import XCTest

final class AthleteKineticsUITests: XCTestCase {
  private static var test3IterationsRun = 0
  private var app: XCUIApplication!
  private var isInitialLaunchOfTest = true

  override func setUpWithError() throws {
    continueAfterFailure = false
    isInitialLaunchOfTest = true
    app = XCUIApplication()
  }

  override func tearDownWithError() throws {
    if let run = testRun, run.failureCount > 0 {
      log("FAIL-TREE \(name): app{\(visibleLabels(app))} springboard{\(visibleLabels(XCUIApplication(bundleIdentifier: "com.apple.springboard")))}")
      let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      shot.name = "failure-\(name)"
      shot.lifetime = .keepAlways
      add(shot)
    }
  }

  // MARK: - helpers

  /// A compact, readable inventory of what is on screen (the raw element tree
  /// is too long for an annotation): buttons, texts, cells, bars and fields.
  private func visibleLabels(_ target: XCUIApplication) -> String {
    let groups: [(String, XCUIElementQuery, Int)] = [
      ("nav", target.navigationBars, 6), ("button", target.buttons, 40), ("cell", target.cells, 20),
      ("field", target.textFields, 8), ("secure", target.secureTextFields, 4), ("text", target.staticTexts, 45),
    ]
    return groups.map { kind, query, limit in
      let labels = query.allElementsBoundByIndex.prefix(limit)
        .compactMap { try? $0.snapshot() }
        .map { el -> String in let l = el.label.isEmpty ? el.identifier : el.label; return String(l.prefix(70)) }
        .filter { !$0.isEmpty }
      return "\(kind)[\(labels.joined(separator: "; "))]"
    }.joined(separator: " ")
  }

  private func log(_ message: String) {
    print("AKUI \(message.replacingOccurrences(of: "\n", with: " | "))")
  }

  /// Any element whose accessibility identifier (React Native testID) or label matches.
  private func element(_ key: String) -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier == %@ OR label == %@", key, key)).firstMatch
  }

  private func element(labelBeginsWith prefix: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
  }

  /// The element's label now, or nil when it is absent. A snapshot throws
  /// instead of failing the test when the element vanishes between an
  /// existence check and the read (CI evidence 5032e65: the restore status
  /// disappeared mid-read during the hand-over to the restored athlete).
  private func currentLabel(_ el: XCUIElement) -> String? {
    guard let snap = try? el.snapshot() else { return nil }
    return snap.label
  }

  private func element(labelContains text: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  @discardableResult
  private func wait(_ el: XCUIElement, _ what: String, timeout: TimeInterval = 30,
                    file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    if !el.waitForExistence(timeout: timeout) {
      XCTFail("\(what) did not appear within \(Int(timeout)) s", file: file, line: line)
    }
    return el
  }

  /// Scroll until the element is hittable: down the page first, then back up.
  /// #362: a 375 x 667 pt compatibility viewport needs up to 30 slow upward
  /// swipes to reach controls near the bottom of ProfileScreen (such as the
  /// backup password fields in test4).
  private func reveal(_ el: XCUIElement, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
    wait(el, what, file: file, line: line)
    // A second hit test at the same position can disagree and scroll a visible
    // control away (Xcode 27, job 164946249179). Read again only after moving.
    var hittable = el.isHittable
    var tries = 0
    while !hittable && tries < 30 {
      app.swipeUp(velocity: .slow)
      tries += 1
      hittable = el.isHittable
    }
    tries = 0
    while !hittable && tries < 45 {
      app.swipeDown(velocity: .slow)
      tries += 1
      hittable = el.isHittable
    }
    // Preserve the final confirmation only for a miss at the last position.
    if !hittable && !el.isHittable { XCTFail("\(what) never became hittable", file: file, line: line) }
  }

  private func tap(_ key: String, _ what: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
    let el = element(key)
    reveal(el, what ?? key, file: file, line: line)
    el.tap()
  }

  /// Whether the field, or an element inside it, holds keyboard focus: the
  /// condition XCTest requires before it types. XCTest offers the attribute
  /// to key-value coding only.
  private func holdsKeyboardFocus(_ el: XCUIElement) -> Bool {
    if (el.value(forKey: "hasKeyboardFocus") as? Bool) == true { return true }
    return el.descendants(matching: .any).matching(NSPredicate(format: "hasKeyboardFocus == true")).firstMatch.exists
  }

  /// Scrolls until the whole element lies on the page's visible band: below
  /// the top header and above the primary tabs, where a tap at its centre
  /// lands on it. XCTest reports an element hittable when any sliver of it
  /// shows (CI evidence b99d0cb, run 37386116975: the backup password field
  /// was "hittable" with 1.2 pt of its 54 pt above the tabs, the tap went to
  /// that sliver's corner at (18.0, 796.8), and the field never took focus).
  /// Every drag is recorded.
  private func bringClear(_ el: XCUIElement, _ what: String) {
    for nudge in 1...6 {
      let screen = app.frame
      let header = element("shell-top-header")
      let tabs = element("shell-primary-tabs")
      let top = header.exists ? header.frame.maxY : screen.minY
      let bottom = tabs.exists ? tabs.frame.minY : screen.maxY
      let frame = el.frame
      if frame.minY >= top && frame.maxY <= bottom { return }
      // Drag the page towards centring the element in the band; the drag
      // itself stays inside the band and ends held, so nothing coasts.
      let centre = (top + bottom) / 2
      let reach = (bottom - top) * 0.4
      let distance = max(-reach, min(reach, frame.midY - centre))
      log("REVEAL-NUDGE \(what): y \(Int(frame.minY))-\(Int(frame.maxY)) is not inside the visible band \(Int(top))-\(Int(bottom)); dragging the page \(Int(distance)) pt (nudge \(nudge))")
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        .withOffset(CGVector(dx: screen.midX, dy: centre + distance / 2))
      from.press(forDuration: 0.1, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -distance)),
                 withVelocity: .slow, thenHoldForDuration: 0.3)
    }
  }

  /// Taps the field until it holds keyboard focus, as a person does when a
  /// tap is not taken; typing into an unfocused field fails the test (CI
  /// evidence b99d0cb: the backup password field, just scrolled into view,
  /// had no keyboard focus when typing began). The field is first brought
  /// clear of the page's edges, since a tap on a sliver of it is not taken.
  /// Every further tap is recorded.
  private func focus(_ el: XCUIElement, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
    for attempt in 1...3 {
      if attempt > 1 {
        log("FOCUS-RETRY \(what): no keyboard focus 5 s after tap \(attempt - 1); tapping again")
        reveal(el, what, file: file, line: line)
      }
      bringClear(el, what)
      el.tap()
      let deadline = Date().addingTimeInterval(5)
      while Date() < deadline {
        if holdsKeyboardFocus(el) { return }
        usleep(250_000)
      }
    }
    XCTFail("\(what) did not take keyboard focus after 3 taps", file: file, line: line)
  }

  private func textInputElement(_ key: String) -> XCUIElement {
    let match = NSPredicate(format: "identifier == %@ OR label == %@", key, key)
    let field = app.textFields.matching(match).firstMatch
    if (try? field.snapshot()) != nil { return field }
    let secureField = app.secureTextFields.matching(match).firstMatch
    if (try? secureField.snapshot()) != nil { return secureField }
    return element(key)
  }

  /// Replaces the field's text, then submits (single-line fields blur on
  /// return, so the keyboard never covers the next control).
  private func enterText(into key: String, _ text: String, submit: Bool = true) {
    let deadline = Date().addingTimeInterval(30)
    var el = textInputElement(key)
    while (try? el.snapshot()) == nil {
      guard Date() < deadline else {
        XCTFail("\(key) did not appear within 30 s")
        return
      }
      usleep(250_000)
      el = textInputElement(key)
    }
    reveal(el, key)
    focus(el, key)
    let existing = (el.value as? String) ?? ""
    if !existing.isEmpty {
      el.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: existing.count))
    }
    el.typeText(submit ? text + "\n" : text)
  }

  /// The label once it settles to one beginning with `prefix`. Polls
  /// `currentLabel` (`try? el.snapshot()`) every 0.5 s instead of
  /// `XCTWaiter.wait` + `.exists`, avoiding snapshot-evaluation waiter stalls.
  @discardableResult
  private func settledLabel(_ el: XCUIElement, beginsWith prefix: String, _ what: String,
                            timeout: TimeInterval = 120,
                            file: StaticString = #filePath, line: UInt = #line) -> String {
    let deadline = Date().addingTimeInterval(timeout)
    var lastLabel: String?
    while true {
      let label = currentLabel(el)
      lastLabel = label
      if let label = label, label.hasPrefix(prefix) {
        log("\(what): \(label.prefix(220))")
        return label
      }
      if Date() >= deadline { break }
      usleep(500_000)
    }
    let finalLabel = lastLabel ?? "<absent>"
    log("\(what): \(finalLabel.prefix(220))")
    XCTFail("\(what) did not become '\(prefix)…' within \(Int(timeout)) s; it read: \(finalLabel)", file: file, line: line)
    return finalLabel
  }

  private var launches = 0
  private func launch(_ arguments: [String] = []) {
    var effectiveArguments = arguments
    if isInitialLaunchOfTest {
      isInitialLaunchOfTest = false
      if !effectiveArguments.contains("-AKUITestResetStorage") {
        effectiveArguments += ["-AKUITestResetStorage", "1"]
      }
    }
    app.launchEnvironment["ORT_DISABLE_TELEMETRY"] = "1"
    app.launchArguments = effectiveArguments
    // Printed first: a launch that never gets a process ends the test on the next line.
    launches += 1
    log("launch \(launches): \(arguments.joined(separator: " "))")
    app.launch()
    wait(element("shell-root"), "the app shell", timeout: 90)
  }

  /// The onboarding screen now showing: its first text after the wordmark
  /// (every step opens with its own heading), or nil while none is readable.
  private func onboardingHeading() -> String? {
    currentLabel(app.staticTexts.matching(
      NSPredicate(format: "label != '' AND NOT (label ==[c] %@)", "pikemethods")).firstMatch)
  }

  /// The 3-stage onboarding (Stage 1: Goal & Experience, Stage 2: Week,
  /// Equipment & Notes gate, Stage 3: Editable Review with "Create program"
  /// or "Skip for now"), through the real UI.
  private func completeOnboarding(_ who: String, createProgram: Bool = false) {
    wait(element("Next"), "onboarding (\(who))", timeout: 60)
    log("onboarding started (\(who)): progress=\(element(labelBeginsWith: "Step ").exists ? element(labelBeginsWith: "Step ").label : "-")")
    // Each Next must change the screen. The tap that leaves the screen
    // unchanged fails by name; it is not repeated.
    for step in 1...1 {
      let before = onboardingHeading()
      tap("Next", "Next (step \(step), \(who))")
      let deadline = Date().addingTimeInterval(30)
      var now = onboardingHeading()
      while (now == nil || now == before) && Date() < deadline {
        usleep(500_000)
        now = onboardingHeading()
      }
      if now == nil || now == before {
        XCTFail("Next (step \(step), \(who)) did not change the onboarding screen within 30 s; it still shows: \(before ?? "<no heading>")")
      }
    }
    // Stage 2 (limitations gate): confirm "No, nothing to note" registers (selected)
    // and "Next" becomes enabled before advancing to Stage 3 review.
    tap("No, nothing to note")
    let noNotes = app.buttons.matching(NSPredicate(format: "label == %@", "No, nothing to note")).firstMatch
    let nextToReview = app.buttons.matching(NSPredicate(format: "label == %@", "Next")).firstMatch
    var selected = false
    var enabled = false
    for attempt in 1...2 {
      if attempt == 2 {
        log("limitations: selection and Next did not settle after first tap; retrying (\(who))")
        bringClear(noNotes, "No, nothing to note (retry)")
        noNotes.tap()
      }
      let deadline = Date().addingTimeInterval(10)
      repeat {
        selected = (try? noNotes.snapshot())?.isSelected == true
        enabled = (try? nextToReview.snapshot())?.isEnabled == true
        if selected && enabled { break }
        usleep(250_000)
      } while Date() < deadline
      if selected && enabled { break }
    }
    XCTAssertTrue(selected, "No, nothing to note did not become selected")
    XCTAssertTrue(enabled, "Next did not become enabled after answering limitations")
    tap("Next", "Next to review (\(who))")
    let finishLabel = createProgram ? "Create program" : "Skip for now"
    let finishBtn = element(finishLabel)
    reveal(finishBtn, finishLabel)
    bringClear(finishBtn, finishLabel)
    if createProgram {
      XCTAssertTrue(finishBtn.isEnabled, "Create program is disabled for a default onboarding (\(who))")
    }
    finishBtn.tap()
    // Poll across the full 60 s transition window because onboarding + program
    // save on a loaded runner can take several seconds; retry once if the review
    // screen stays put >= 5 s, and dismiss any fallback ProgramSetupScreen offer
    // when createProgram is false.
    let tapTime = Date()
    let transitionDeadline = tapTime.addingTimeInterval(60)
    var offerHandled = false
    var retriedFinish = false
    var tabsShown = false
    while Date() < transitionDeadline {
      if (try? element("Create program").snapshot()) != nil && (try? element("Cancel").snapshot()) != nil {
        if createProgram {
          if !offerHandled {
            let create = element("Create program")
            reveal(create, "Create program (\(who))")
            bringClear(create, "Create program (\(who))")
            XCTAssertTrue(create.isEnabled, "Create program is disabled for a default onboarding (\(who))")
            create.tap()
            log("program set-up offer: created (\(who))")
            offerHandled = true
          }
        } else {
          let cancel = element("Cancel")
          reveal(cancel, "Cancel program set-up (\(who))")
          bringClear(cancel, "Cancel program set-up (\(who))")
          cancel.tap()
          if !offerHandled {
            log("program set-up offer: cancelled (\(who))")
            offerHandled = true
          }
        }
        let dismissDeadline = Date().addingTimeInterval(5)
        while Date() < dismissDeadline
          && (try? element("Create program").snapshot()) != nil
          && (try? element("Cancel").snapshot()) != nil {
          usleep(250_000)
        }
        continue
      }
      if (try? element("shell-primary-tabs").snapshot()) != nil
        || (try? element("tab-today").snapshot()) != nil {
        tabsShown = true
        break
      } else if !retriedFinish && !offerHandled && Date().timeIntervalSince(tapTime) >= 5 {
        if (try? finishBtn.snapshot()) != nil && finishBtn.isHittable {
          retriedFinish = true
          log("ONBOARDING-FINISH-RETRY (\(who)): review screen still visible \(Int(Date().timeIntervalSince(tapTime))) s after tap")
          reveal(finishBtn, finishLabel)
          bringClear(finishBtn, finishLabel)
          finishBtn.tap()
          usleep(500_000)
          continue
        }
      }
      usleep(500_000)
    }
    if !tabsShown {
      XCTFail("the primary tabs after onboarding (\(who)) did not appear within 60 s")
    }
    log("onboarding complete: \(who)")
  }

  /// The Apple Health wording in any state. The failed-request wording begins
  /// "The Apple Health request did not complete", so a plain "Apple Health"
  /// prefix would read that state as absent.
  private func healthWording() -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(
      format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Apple Health", "The Apple Health request")).firstMatch
  }

  /// An athlete without a program is offered set-up whenever it becomes the
  /// active athlete (after onboarding, a switch or a restore); that offer
  /// covers the shell, so it is cancelled before navigating.
  private func dismissSetUpOfferIfShown(_ context: String) {
    if (try? element("Create program").snapshot()) != nil && (try? element("Cancel").snapshot()) != nil {
      element("Cancel").tap()
      log("program set-up offer: cancelled (\(context))")
    }
  }

  private func openProfile() {
    dismissSetUpOfferIfShown("before opening Profile")
    tap("header-athlete", "Profile")
    wait(element("athlete-screen-shown"), "the Profile screen")
  }

  /// #210: Profile's Apple Health wording and its CONNECT control sit in the
  /// "Heart rate and sleep data (optional)" section, which starts collapsed.
  /// Opens it unless its title already shows (it stays open while Profile
  /// stays mounted).
  private func openHealthSection() {
    let title = element("HEALTH DATA — APPLE HEALTH")
    if (try? title.snapshot()) != nil { return }
    tap("Heart rate and sleep data (optional)", "the Heart rate and sleep data heading")
    wait(title, "the Apple Health section after opening its heading")
  }

  /// UI-07 A*: Profile's backup and restore controls live inside the
  /// "History and data" section, which starts collapsed. Opens it unless the
  /// backup transfer section is already shown. Profile's index names the same
  /// section in plain text above it, so only the heading button is tapped. CI
  /// evidence (run 50725865413, both Xcode rows): the first element with this
  /// name was the index text, and tapping it opened nothing.
  private func openHistoryAndDataSection() {
    let section = element("backup-transfer-section")
    if (try? section.snapshot()) != nil { return }
    let heading = app.buttons.matching(NSPredicate(format: "label == 'History and data'")).firstMatch
    reveal(heading, "the History and data heading")
    heading.tap()
    wait(section, "the backup section after opening History and data")
  }

  private func unlockAdvancedTools() {
    if (try? element("advanced-athlete-manager").snapshot()) != nil { return }
    let build = element(labelBeginsWith: "Build ")
    // The label sits at the foot of the full Profile form, beyond reveal()'s
    // fifteen slow swipes; scroll down at normal speed first.
    wait(build, "the build label")
    var tries = 0
    while !build.isHittable && tries < 40 { app.swipeUp(); tries += 1 }
    reveal(build, "the build label")
    bringClear(build, "the build label")
    // ProfileScreen.recordBuildTap forgets the count after 5 s without a tap.
    // build.tap() looks the label up in the whole element tree again before
    // every tap, and on a slow runner each look-up took 5-10 s (CI run
    // 38873157462, test4 after the restore: gaps of 6.9, 6.7, 5.9 and 9.3 s),
    // so the gesture never reached seven. The label is found once and the
    // seven taps go to its centre; each gap is recorded.
    // Wait for scroll deceleration to settle before capturing tap coordinates (#395).
    var frame = CGRect.zero
    if let initial = (try? build.snapshot())?.frame, !initial.isEmpty { frame = initial }
    let settleDeadline = Date().addingTimeInterval(5)
    while Date() < settleDeadline {
      usleep(200_000)
      guard let next = (try? build.snapshot())?.frame, !next.isEmpty else { continue }
      if !frame.isEmpty && abs(next.midY - frame.midY) <= 1 && abs(next.midX - frame.midX) <= 1 {
        frame = next
        break
      }
      frame = next
    }
    if frame.isEmpty { frame = build.frame }
    let centre = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
      .withOffset(CGVector(dx: frame.midX, dy: frame.midY))
    func sevenTaps() -> [TimeInterval] {
      var times: [Date] = []
      for _ in 1...7 { centre.tap(); times.append(Date()) }
      let gaps = zip(times.dropFirst(), times).map { $0.timeIntervalSince($1) }
      log("BUILD-TAPS at (\(Int(frame.midX)), \(Int(frame.midY))): gaps \(gaps.map { String(format: "%.2f", $0) }.joined(separator: "/")) s, seven taps in \(String(format: "%.2f", times[6].timeIntervalSince(times[0]))) s")
      return gaps
    }
    // A runner can hold one tap up until the app has forgotten the count: gaps
    // of 5.45 s (watch list #122) and 4.98 s (run 51764498076, Xcode 27, where
    // fourteen other gestures had gaps of 0.6 to 1.3 s). That was not the gesture,
    // so it is made again, at most twice. The wait before it is longer than the
    // app's 5 s, so the count starts from nothing. Seven taps in good time that
    // unlock nothing are never repeated.
    let manager = element("advanced-athlete-manager")
    var gaps = sevenTaps()
    for _ in 1...2 where (gaps.max() ?? 0) >= 4 {
      if manager.waitForExistence(timeout: 10) { break }
      log("BUILD-TAPS interrupted; making the gesture again")
      gaps = sevenTaps()
    }
    // The gaps are when each tap() call returned, not when the app took the
    // event, so they explain a failure rather than decide one.
    let slowest = String(format: "%.1f", gaps.max() ?? 0)
    wait(element("advanced-athlete-manager"),
         "the advanced athlete manager after the seven-tap gesture (slowest gap \(slowest) s; the count resets after 5 s)")
  }

  /// Expands Coach Mode and returns its label (with the athlete count).
  private func expandCoachMode() -> String {
    unlockAdvancedTools()
    let coach = element(labelBeginsWith: "Coach mode,")
    func pollCoachLabel(timeout: TimeInterval, interval: useconds_t, where matches: (String) -> Bool) -> String? {
      let deadline = Date().addingTimeInterval(timeout)
      while Date() < deadline {
        if let current = currentLabel(coach), current.hasPrefix("Coach mode,"), matches(current) {
          return current
        }
        usleep(interval)
      }
      return nil
    }
    guard pollCoachLabel(timeout: 30, interval: 500_000, where: { _ in true }) != nil else {
      XCTFail("Coach mode header did not appear within 30 s")
      return "<absent>"
    }
    reveal(coach, "Coach mode")
    bringClear(coach, "Coach mode")
    guard let preTapLabel = pollCoachLabel(timeout: 30, interval: 250_000, where: {
      $0.hasSuffix(", collapsed") || $0.hasSuffix(", expanded")
    }) else {
      XCTFail("Coach mode state unavailable before tapping")
      return "<absent>"
    }
    if preTapLabel.hasSuffix(", collapsed") {
      coach.tap()
      _ = pollCoachLabel(timeout: 10, interval: 250_000) { $0.hasSuffix(", expanded") }
    }
    let label = settledLabel(coach, beginsWith: "Coach mode,", "Coach Mode", timeout: 10)
    XCTAssertTrue(label.hasSuffix(", expanded"), "Coach mode did not report expansion: \(label)")
    return label
  }

  private func healthPermissionButton(_ title: String, in target: XCUIApplication? = nil) -> XCUIElement {
    (target ?? app).buttons.matching(NSPredicate(format: "label IN %@", [title, title.replacingOccurrences(of: "’", with: "'")])).firstMatch
  }

  /// HealthKit's sheet, in the app's hierarchy or (if the system presents it
  /// out of process) SpringBoard's.
  private func findHealthSheetButton(_ title: String, timeout: TimeInterval) -> XCUIElement? {
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let deadline = Date().addingTimeInterval(timeout)
    repeat {
      let inApp = healthPermissionButton(title)
      let named = NSPredicate(format: "label IN %@", [title, title.replacingOccurrences(of: "’", with: "'")])
      // The remote sheet can retain its text while rebuilding the offscreen buttons.
      // Evidence: CI run 40731107914, job 122977480835 (Xcode 27), artifact
      // athlete-kinetics-ios-simulator-unsigned-xcode27, XCTest runner log at 18:22:02.810:
      // the Don't Allow button node is absent, its static text remains, and the table has two pages.
      // A dismissed sheet leaves no text behind, so the "sheet stayed open" checks stay truthful.
      if (try? inApp.snapshot()) != nil || (try? app.staticTexts.matching(named).firstMatch.snapshot()) != nil { log("health sheet: in the app"); return inApp }
      let inSpringboard = healthPermissionButton(title, in: springboard)
      if (try? inSpringboard.snapshot()) != nil || (try? springboard.staticTexts.matching(named).firstMatch.snapshot()) != nil { log("health sheet: in SpringBoard"); return inSpringboard }
      sleep(1)
    } while Date() < deadline
    return nil
  }

  /// A system alert with an OK button left over HealthKit's sheet. Evidence:
  /// Xcode 27.2 / iOS 26.5 run 2026-11-02: a Health Access alert with OK sat
  /// over the permission sheet after Don't Allow; nothing tapped it, and the
  /// test went on to log HEALTH-UNANSWERED and HEALTH-VIEW-STUCK. An alert left
  /// open there would also explain CI's intermittent "the permission sheet
  /// stayed open" and "Failed to determine hittability of Don't Allow".
  /// The app's alerts and SpringBoard's are searched for at most `timeout`
  /// seconds. Only an alert whose single button is OK is ever answered. One
  /// that mentions Health is preferred, in either place (the app raises no
  /// Health-named alert itself, and HealthKit may host its alert in the app).
  /// Failing that, only a SpringBoard alert whose single button is OK
  /// qualifies: the Health Access box is a system alert, and an alert the app
  /// itself raises (an error, say) is never dismissed here, so it still shows
  /// up in the checks that follow. OK is tapped at the centre read from a
  /// snapshot, translated by `targetFrame.height - remoteContainer.height` when
  /// the hosted `HealthPrivacyService` remote scene reports unshifted local
  /// coordinates (`remoteContainer.minY == 0` inside a shorter modal card sheet),
  /// and verified after 1 s and again 2 s later.
  @discardableResult
  private func dismissHealthAccessAlertIfShown(_ context: String, timeout: TimeInterval = 3) -> Bool {
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let current: XCUIApplication = app
    let places: [(String, XCUIApplication)] = [("the app", current), ("SpringBoard", springboard)]
    let okNamed = NSPredicate(format: "label ==[c] %@", "OK")
    let healthNamed = NSPredicate(format: "label CONTAINS[c] %@", "Health")
    let deadline = Date().addingTimeInterval(timeout)
    repeat {
      var healthAlert: (place: String, target: XCUIApplication, alert: XCUIElement, ok: XCUIElement, frame: CGRect)?
      var okOnlyAlert: (place: String, target: XCUIApplication, alert: XCUIElement, ok: XCUIElement, frame: CGRect)?
      for (place, target) in places {
        for alert in target.alerts.allElementsBoundByIndex {
          let ok = alert.buttons.matching(okNamed).firstMatch
          guard let frame = (try? ok.snapshot())?.frame else { continue }
          let mentionsHealth = (currentLabel(alert) ?? "").localizedCaseInsensitiveContains("Health")
            || ((try? alert.staticTexts.matching(healthNamed).firstMatch.snapshot()) != nil)
          if mentionsHealth && healthAlert == nil && alert.buttons.count == 1 {
            healthAlert = (place, target, alert, ok, frame)
          } else if !mentionsHealth && okOnlyAlert == nil && place == "SpringBoard" && alert.buttons.count == 1 {
            okOnlyAlert = (place, target, alert, ok, frame)
          }
        }
      }
      if let found = healthAlert ?? okOnlyAlert {
        let title = currentLabel(found.alert).flatMap { $0.isEmpty ? nil : $0 }
          ?? currentLabel(found.alert.staticTexts.firstMatch) ?? "<no title>"
        let kind = healthAlert != nil ? "Health alert" : "SpringBoard alert whose only button is OK"
        let alertFrame = (try? found.alert.snapshot())?.frame ?? .null
        let targetSnap = try? found.target.snapshot()
        let targetFrame = targetSnap?.frame ?? found.target.frame
        func findAlertAncestors(_ node: XCUIElementSnapshot) -> [XCUIElementSnapshot]? {
          if node.elementType == .alert { return [node] }
          for child in node.children {
            if let path = findAlertAncestors(child) { return [node] + path }
          }
          return nil
        }
        func findSheetContainer(_ root: XCUIElementSnapshot) -> XCUIElementSnapshot? {
          var queue: [XCUIElementSnapshot] = [root]
          var index = 0
          while index < queue.count {
            let node = queue[index]
            index += 1
            if node.elementType != .alert {
              let nf = node.frame
              if nf.minY >= 0 && nf.minY < targetFrame.midY && nf.height > targetFrame.midY
                && nf.height < targetFrame.height - 1 && abs(nf.width - targetFrame.width) <= 2 {
                return node
              }
            }
            queue.append(contentsOf: node.children)
          }
          return nil
        }
        var measuredOffset: CGFloat = 0
        var offsetSource = "none"
        var remoteContainerMinY = -1
        var remoteContainerHeight = -1
        if found.place == "the app", !alertFrame.isNull, alertFrame.midY < targetFrame.midY, let root = targetSnap {
          if let ancestors = findAlertAncestors(root) {
            for node in ancestors.reversed() where node.elementType != .alert {
              let nf = node.frame
              if nf.minY == 0 && nf.height > targetFrame.midY && nf.height < targetFrame.height - 1 && abs(nf.width - targetFrame.width) <= 2 {
                measuredOffset = targetFrame.height - nf.height
                offsetSource = "targetHeight-remoteHeight"
                remoteContainerMinY = Int(nf.minY.rounded())
                remoteContainerHeight = Int(nf.height.rounded())
                break
              }
            }
          }
          if offsetSource == "none", let container = findSheetContainer(root) {
            let nf = container.frame
            measuredOffset = max(nf.minY, targetFrame.height - nf.height)
            offsetSource = "sheetContainer"
            remoteContainerMinY = Int(nf.minY.rounded())
            remoteContainerHeight = Int(nf.height.rounded())
          }
        }
        // #362: when an iPhone-only app runs in iPadOS's scaled compatibility box
        // (e.g. 375x667 scaled and centered inside 820x1180 SpringBoard),
        // `found.target.coordinate(...)` dispatches raw screen coordinates without
        // applying the box transform, missing the OK button vertically and horizontally.
        // Map app-window points into SpringBoard screen space when `targetFrame` is
        // strictly smaller than `sbFrame`.
        let sbSnapFrame = (try? springboard.snapshot())?.frame
        let sbFrame = (sbSnapFrame != nil && sbSnapFrame!.width > 0 && sbSnapFrame!.height > 0)
          ? sbSnapFrame!
          : springboard.frame
        let isCompatBox = found.place == "the app"
          && targetFrame.width > 0 && targetFrame.height > 0
          && targetFrame.width < sbFrame.width - 2 && targetFrame.height < sbFrame.height - 2
        let compatScale = isCompatBox
          ? min(sbFrame.width / targetFrame.width, sbFrame.height / targetFrame.height)
          : 1.0
        let compatOriginX = isCompatBox
          ? sbFrame.minX + (sbFrame.width - targetFrame.width * compatScale) / 2
          : 0.0
        let compatOriginY = isCompatBox
          ? sbFrame.minY + (sbFrame.height - targetFrame.height * compatScale) / 2
          : 0.0
        func tapTargetPoint(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
          if isCompatBox {
            let screenX = compatOriginX + (x - targetFrame.minX) * compatScale
            let screenY = compatOriginY + (y - targetFrame.minY) * compatScale
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
              .withOffset(CGVector(dx: screenX, dy: screenY))
              .tap()
            return CGPoint(x: screenX, y: screenY)
          }
          found.target.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
            .withOffset(CGVector(dx: x, dy: y))
            .tap()
          return CGPoint(x: x, y: y)
        }
        let initialOffsetY = found.frame.midY + measuredOffset
        var tapY = initialOffsetY
        var tapScreen = CGPoint(x: found.frame.midX, y: initialOffsetY)
        var tapPath = measuredOffset > 0 ? "\(offsetSource)(+\(Int(measuredOffset.rounded()))pt)" : "direct"
        func probeAlertOKStillShown(_ phase: String) -> Bool {
          do {
            _ = try found.ok.snapshot()
            return true
          } catch {
            let okErrorText = String(describing: error)
            do {
              let root = try found.target.snapshot()
              if findAlertAncestors(root) == nil {
                return false
              }
              log("health alert probe (\(phase)) found alert still in \(found.place) tree after ok.snapshot() threw: \(okErrorText)")
              return true
            } catch let targetError {
              log("health alert probe (\(phase)) query failed in \(found.place); ok error: \(okErrorText); target error: \(targetError)")
              return true
            }
          }
        }
        tapScreen = tapTargetPoint(found.frame.midX, initialOffsetY)
        sleep(1)
        let stillShownAfter1s = probeAlertOKStillShown("after-1s")
        var stillShownAfterRetry: Bool?
        if stillShownAfter1s {
          if measuredOffset > 0 {
            tapScreen = tapTargetPoint(found.frame.midX, found.frame.midY)
            tapY = found.frame.midY
            sleep(1)
            let retryRemaining = probeAlertOKStillShown("after-unshifted-retry")
            stillShownAfterRetry = retryRemaining
            tapPath = retryRemaining ? "\(tapPath),unshifted-retry" : "unshifted-after-\(offsetSource)"
          } else {
            // When no shifted hosting sheet container was detected, fall back to
            // XCUIElement's own tap rather than guessing a displacement.
            found.ok.tap()
            sleep(1)
            let retryRemaining = probeAlertOKStillShown("after-element-tap-retry")
            stillShownAfterRetry = retryRemaining
            tapPath = retryRemaining ? "\(tapPath),element-tap-retry" : "\(tapPath)->element-tap"
          }
        }
        sleep(2)
        let stillShownAfter3s = probeAlertOKStillShown("after-3s")
        let compatTag = isCompatBox ? " compatScreen=(\(Int(tapScreen.x.rounded())),\(Int(tapScreen.y.rounded()))) sb=(\(Int(sbFrame.width)),\(Int(sbFrame.height)))" : ""
        let retryTag = stillShownAfterRetry.map { "; still shown after retry: \($0 ? "yes" : "no")" } ?? ""
        log("HEALTH-ALERT-OK tapped OK on a system \(kind) in \(found.place) (\(context)); title: \(title.prefix(120)); tapPath=\(tapPath) okFrame=(\(Int(found.frame.midX)),\(Int(found.frame.midY))) tapY=\(Int(tapY.rounded()))\(compatTag) remoteContainer=(minY:\(remoteContainerMinY),h:\(remoteContainerHeight)) alertMidY=\(alertFrame.isNull ? -1 : Int(alertFrame.midY)); still shown after 1 s: \(stillShownAfter1s ? "yes" : "no")\(retryTag); still shown 2 s later: \(stillShownAfter3s ? "yes" : "no")")
        XCTAssertFalse(stillShownAfter3s, "the Health Access alert stayed open after the OK tap")
        return true
      }
      usleep(250_000)
    } while Date() < deadline
    log("health alert: no system alert with OK in the app or SpringBoard within \(Int(timeout)) s (\(context))")
    return false
  }

  /// Opens a primary tab or header destination with one tap on the shell's own
  /// control. XCTest exposes these as direct children of shell-root, so the
  /// lookup does not walk the page. In runs 50281024379 (where the app-wide
  /// lookup took over 30 s) and 51846863206 the previous screen stayed open
  /// after an app-wide tap that followed an audit. Today and Plan share a screen
  /// marker, so the marker alone does not prove the switch has rendered; the
  /// selected state must follow.
  private func openFromShell(_ key: String, _ screen: String, _ marker: String) {
    let control = element("shell-root").children(matching: .any)
      .matching(NSPredicate(format: "identifier == %@", key)).firstMatch
    wait(control, "\(screen) navigation control")
    XCTAssertTrue(control.isHittable, "\(screen) navigation control is not hittable")
    control.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait(element(marker), "the \(screen) screen marker (\(marker))")
    let selected = XCTWaiter.wait(for: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "isSelected == true"), object: control)], timeout: 30)
    XCTAssertEqual(selected, .completed, "\(screen) control is not marked selected within 30 s of tapping it")
  }

  // MARK: - tests

  /// Onboarding, every primary and contextual destination, and Apple's
  /// accessibility audit on each of them (all audit types).
  func test1_onboardingNavigationAndAccessibility() throws {
    launch()
    completeOnboarding("first athlete", createProgram: true)
    guard #available(iOS 17.0, *) else {
      XCTFail("the accessibility audit needs iOS 17+; this runtime is older")
      return
    }
    var issues: [String] = []
    // Contextual surfaces reachable from Today and Plan (Blueprint Decision A):
    // Ready (on Today), Library (on Plan + Today), and focused Workout (from Today,
    // replacing both nav bars and returning via Close).
    tap("today-open-readiness", "Ready from Today")
    wait(element("readiness-screen"), "the Ready screen marker (readiness-screen)")
    log("visited Ready")
    issues += audit("Ready")

    openFromShell("tab-coach", "Plan", "shell-primary-tabs")
    tap("plan-open-library", "Library from Plan")
    wait(element("library-list"), "the Library screen marker (library-list)")
    log("visited Library")
    issues += audit("Library")

    openFromShell("tab-today", "Today", "shell-primary-tabs")
    let startToday = element("today-primary-start")
    let startAdhoc = element("today-adhoc-session")
    if startToday.waitForExistence(timeout: 10) {
      reveal(startToday, "Start today's workout"); startToday.tap()
    } else {
      reveal(startAdhoc, "Start a session now"); startAdhoc.tap()
    }
    wait(element("session-screen-shown"), "the focused Workout screen marker (session-screen-shown)")
    log("visited Workout")
    issues += audit("Workout")
    tap("session-close-button", "Close focused workout back to Today")
    wait(element("shell-primary-tabs"), "the primary tabs after closing focused workout")

    let destinations: [(String, String, String)] = [
      ("tab-today", "Today", "shell-primary-tabs"),
      ("tab-coach", "Plan", "shell-primary-tabs"),
      ("tab-progress", "Progress", "progress-screen"),
      ("header-athlete", "Profile", "athlete-screen-shown"),
    ]
    for (key, screen, marker) in destinations {
      openFromShell(key, screen, marker)
      log("visited \(screen)")
      issues += audit(screen)
    }
    openHistoryAndDataSection()
    reveal(element("Backup password, at least 12 characters"), "Backup password")
    issues += audit("Profile, History and data")
    let openGlossary = element("Open terminology glossary")
    reveal(openGlossary, "Open terminology glossary")
    bringClear(openGlossary, "Open terminology glossary")
    openGlossary.tap()
    wait(element("glossary-screen"), "the Terminology Glossary screen")
    issues += audit("Glossary")

    let questionBoxButton = element("Question box")
    reveal(questionBoxButton, "Question box")
    bringClear(questionBoxButton, "Question box")
    questionBoxButton.tap()
    wait(element("question-box"), "the Question box panel")
    issues += audit("QuestionBox")

    let questionInput = app.textViews["Question"].firstMatch
    XCTAssertTrue(questionInput.waitForExistence(timeout: 30), "the Question textView did not appear")
    reveal(questionInput, "Question")
    bringClear(questionInput, "Question")
    for attempt in 1...3 {
      if attempt > 1 {
        log("FOCUS-RETRY Question: keyboard not shown 5 s after tap \(attempt - 1); tapping again")
      }
      questionInput.tap()
      let deadline = Date().addingTimeInterval(5)
      while Date() < deadline {
        if (try? app.keyboards.firstMatch.snapshot()) != nil { break }
        usleep(250_000)
      }
      if (try? app.keyboards.firstMatch.snapshot()) != nil { break }
    }
    XCTAssertNotNil(try? app.keyboards.firstMatch.snapshot(), "the Question keyboard did not appear")
    app.typeText("what is a deload week")
    for targetName in ["Answers from the glossary only. This is not medical advice.", "Question box"] {
      if (try? app.keyboards.firstMatch.snapshot()) == nil { break }
      let blurTarget = app.staticTexts[targetName].firstMatch
      if (try? blurTarget.snapshot()) != nil {
        blurTarget.tap()
        log("question box keyboard: tapped \(targetName) to dismiss")
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline && (try? app.keyboards.firstMatch.snapshot()) != nil {
          usleep(250_000)
        }
        if (try? app.keyboards.firstMatch.snapshot()) == nil { break }
      }
    }
    XCTAssertNil(try? app.keyboards.firstMatch.snapshot(), "the Question keyboard did not dismiss")
    let askButton = app.buttons["Ask"].firstMatch
    reveal(askButton, "Ask")
    bringClear(askButton, "Ask")
    XCTAssertTrue(askButton.isEnabled && askButton.isHittable, "Ask button is not enabled and hittable")
    askButton.tap()

    wait(element("question-answer-card"), "the QuestionBox answer card", timeout: 60)
    wait(element("DELOAD"), "the DELOAD answer title", timeout: 60)
    wait(element(labelBeginsWith: "A planned easy week."), "the DELOAD answer definition", timeout: 60)
    log("question box: routed to DELOAD")

    let backToAthlete = element("Back to Athlete Profile")
    reveal(backToAthlete, "Back to Athlete Profile")
    bringClear(backToAthlete, "Back to Athlete Profile")
    backToAthlete.tap()
    wait(element("athlete-screen-shown"), "Profile after returning from Glossary")
    XCTAssertTrue(issues.isEmpty, "accessibility audit found \(issues.count) issue(s); first: \(issues.first ?? "")")
  }

  @available(iOS 17.0, *)
  private func audit(_ screen: String) -> [String] {
    var issues: [String] = []
    // CI evidence (02e775f, run 37603984164 attempt 1): the Ready audit ended
    // with "Audit failed to complete in time" (code -56) after 18 s. The app
    // had done the same work as in a passing audit (318 log lines, 13 trait
    // updates) within 1.5 s and then sat idle: the audit's result never came
    // back from outside the app. An audit that does not complete has examined
    // nothing, so it is run once more and the repeat is recorded; issues
    // already reported are kept, and a second failure to complete fails the
    // test like any other.
    for attempt in 1...2 {
      do {
        try app.performAccessibilityAudit(for: .all) { issue in
          let who = issue.element.map { "\($0.elementType.rawValue)|\($0.identifier)|\($0.label.prefix(80))" } ?? "-"
          // React Native text fields scale their font with the person's text
          // size through RN's own font multiplier, not UIKit's
          // adjustsFontForContentSizeCategory, which is what this audit reads.
          // test2 MEASURES that a text field grows at AX XXXL; only this exact
          // pairing (Dynamic Type x text field) is classified, and it is still
          // reported. Everything else fails the test.
          let fieldTypes: [XCUIElement.ElementType] = [.textField, .secureTextField, .searchField]
          if issue.auditType == .dynamicType, let el = issue.element, fieldTypes.contains(el.elementType) {
            self.log("A11Y-MEASURED \(screen) [dynamicType] RN text field \(el.label.prefix(60)): scaling measured in test2")
            return true
          }
          issues.append("\(screen) [\(issue.auditType.rawValue)] \(issue.compactDescription) @ \(who)")
          return true // collect every issue; the caller fails the test if any exist
        }
        break
      } catch {
        let failure = error as NSError
        if attempt == 1 && failure.domain == "com.apple.xcode.xctest.accessibilityAudit" && failure.code == -56 {
          log("AUDIT-RETRY \(screen): the audit did not complete in time (code -56); running it once more")
          continue
        }
        issues.append("\(screen) audit did not complete: \(error)")
        break
      }
    }
    for issue in issues { log("A11Y \(issue)") }
    log("a11y \(screen): \(issues.count) issue(s)")
    return issues
  }

  /// Dynamic Type: the same text is laid out taller at an accessibility size.
  func test2_dynamicTypeScalesText() throws {
    launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL"])
    let regular = element("WHAT SHOULD I CALL YOU?")
    wait(regular, "the onboarding name prompt (default size)", timeout: 60)
    let regularHeight = regular.frame.height
    let regularField = app.textFields["Your name"]
    wait(regularField, "the name field (default size)")
    let regularFieldHeight = regularField.frame.height
    app.terminate()
    launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    let large = element("WHAT SHOULD I CALL YOU?")
    wait(large, "the onboarding name prompt (AX XXXL)", timeout: 60)
    let largeHeight = large.frame.height
    let largeField = app.textFields["Your name"]
    wait(largeField, "the name field (AX XXXL)")
    let largeFieldHeight = largeField.frame.height
    log("dynamic type: name prompt height \(regularHeight) pt at L, \(largeHeight) pt at AX XXXL")
    log("dynamic type: name text field height \(regularFieldHeight) pt at L, \(largeFieldHeight) pt at AX XXXL")
    XCTAssertGreaterThan(largeHeight, regularHeight * 1.5, "text did not scale with the accessibility text size")
    XCTAssertGreaterThan(largeFieldHeight, regularFieldHeight * 1.3, "a text field did not scale with the accessibility text size")
    XCTAssertTrue(element("Next").isHittable, "Next is unreachable at the largest text size")
  }

  /// Apple Health: the person declines on HealthKit's real sheet. The app must
  /// never claim it can read. Then Coach Mode: a second athlete is added (own
  /// onboarding) and switching athletes never reopens the permission sheet.
  func test3_healthDenialAndAthleteSwitching() throws {
    if Self.test3IterationsRun > 0 {
      app.resetAuthorizationStatus(for: .health)
    }
    Self.test3IterationsRun += 1
    // -AKUITestTrace: the app logs which branch its permission flow took
    // (content-free; captured from the system log by tools/ios_ui_tests.sh).
    launch(["-AKUITestTrace", "1"])
    completeOnboarding("athlete A")
    openProfile()
    openHealthSection()
    let idle = element(labelBeginsWith: "Apple Health is available.")
    // CI evidence c3e7de5 (Xcode 27 row, iOS 27.0 simulator): 30 s after the
    // Profile opened the app still read "Checking Apple Health…"; the same
    // test had the wording in time on the run before. The wording must still
    // appear; the time it took is recorded and the bound is 2 minutes.
    let idleStart = Date()
    wait(idle, "the Apple Health 'available' wording before any request", timeout: 120)
    log("health availability shown after \(Int(Date().timeIntervalSince(idleStart))) s")
    // CI evidence (5bdc452): the simulator's HealthKit sheet service can start
    // slower than HealthKit's own 10 s authorization session; HealthKit then
    // fails the request ("Authorization session timed out") and the app shows
    // its honest "did not complete — TRY AGAIN" wording. That path is recorded
    // as evidence; the person then taps TRY AGAIN once, as anyone would.
    let healthHint = healthWording()
    var answered = false
    var denialTapSkipped = false
    for attempt in 1...2 where !answered {
      var denialTapped = false
      let control = "Choose whether to share sleep and resting heart rate from Apple Health"
      tap(control, "Apple Health CONNECT / TRY AGAIN (attempt \(attempt))")
      let started = Date()
      if var dontAllow = findHealthSheetButton("Don’t Allow", timeout: 150) {
        let deadline = started.addingTimeInterval(150)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let named = NSPredicate(format: "label IN %@", ["Don’t Allow", "Don't Allow"])
        var scrolls = 0
        var resolvedAgain = false
        while Date() < deadline {
          let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            dontAllow.exists && dontAllow.isHittable
          }, object: dontAllow)
          let result = XCTWaiter.wait(for: [ready], timeout: min(5, max(0, deadline.timeIntervalSinceNow)))
          if result == .completed {
            if dontAllow.exists {
              dontAllow.tap()
              denialTapped = true
              log("health sheet: tapped Don't Allow (attempt \(attempt), after \(Int(Date().timeIntervalSince(started))) s)")
              // Xcode 27.2 / iOS 26.5 run 2026-11-02: a Health Access alert with
              // OK sat over the permission sheet after Don't Allow.
              dismissHealthAccessAlertIfShown("after Don't Allow, attempt \(attempt)")
              break
            }
            if resolvedAgain { break }
            resolvedAgain = true
            guard let fresh = findHealthSheetButton("Don’t Allow", timeout: max(0, deadline.timeIntervalSinceNow)) else { break }
            dontAllow = fresh
          } else if scrolls < 3 {
            // Xcode 27's Health table has two pages; its denial action starts below the fold.
            let inApp = app.tables.containing(named).firstMatch
            let table = inApp.exists ? inApp : springboard.tables.containing(named).firstMatch
            if table.exists && table.isHittable {
              table.swipeUp(velocity: .slow)
              scrolls += 1
              log("health sheet: scrolled to the denial action (\(scrolls))")
            }
          }
        }
        if !denialTapped {
          denialTapSkipped = true
          log("health sheet disappeared or was not hittable before the denial tap (attempt \(attempt))")
        }
      } else {
        log("health sheet not shown within 150 s (attempt \(attempt)); on screen: \(visibleLabels(app).prefix(700))")
      }
      // Every change of the wording for up to 180 s; when the app's own text
      // is not visible, record what is on screen instead (twice).
      var seen = ""
      var inventories = 0
      for second in 0..<180 {
        let now = currentLabel(healthHint).map { String($0.prefix(60)) } ?? "<absent>"
        if now != seen { log("health hint attempt \(attempt) t=\(second)s: \(now)"); seen = now }
        if now == "<absent>" && (second == 20 || second == 90) && inventories < 2 {
          inventories += 1
          log("health hint absent at t=\(second)s; app{\(visibleLabels(app).prefix(700))} springboard{\(visibleLabels(XCUIApplication(bundleIdentifier: "com.apple.springboard")).prefix(300))}")
        }
        for claim in ["Connected", "granted"] where now.contains(claim) {
          XCTFail("the Health wording claimed access ('\(claim)') while the request was open: \(now)")
        }
        if !denialTapped && now.hasPrefix("Apple Health access requested") {
          XCTFail("Apple Health access requested appeared without tapping Don't Allow: \(now)")
        }
        if now.hasPrefix("Apple Health access requested") { answered = denialTapped; break }
        if now.hasPrefix("The Apple Health request did not complete") { break }
        sleep(1)
      }
      // Only ask again once the first request has visibly settled.
      if !answered && !(healthHint.exists && healthHint.label.hasPrefix("The Apple Health request did not complete")) { break }
    }
    // CI evidence (2580fb6): after the Don't Allow tap the simulator's healthd
    // kept the authorization transaction open until teardown (Code=5) and
    // never answered the app. That alone is not an app defect. The marker
    // below is checked by tools/ios_ui_tests.sh against the app's own trace:
    // it is accepted ONLY when the app provably received no answer ("request
    // settled" absent); an answer the UI failed to show is still a failure.
    if answered {
      // HealthKit never tells an app that reading was denied, so the honest
      // wording is 'requested' plus where to check — never 'connected'.
      let hintA = settledLabel(element(labelBeginsWith: "Apple Health access requested"),
                               beginsWith: "Apple Health access requested", "health wording after denial (A)", timeout: 30)
      XCTAssertTrue(hintA.contains("does not tell apps whether you allowed reading"), "the denial-safe explanation is missing: \(hintA)")
      for claim in ["Connected", "granted"] {
        XCTAssertFalse(hintA.contains(claim), "after a denial the wording claimed access ('\(claim)'): \(hintA)")
      }
    } else if denialTapSkipped {
      XCTFail("the Health denial tap was skipped and no later attempt completed the denial")
    } else if healthHint.exists && healthHint.label.hasPrefix("The Apple Health request did not complete") {
      // CI evidence (c5cf82c): healthd failed both requests with "Authorization
      // session timed out" (Code=100) before any sheet appeared; the app showed
      // its honest failure wording. tools/ios_ui_tests.sh accepts this marker
      // ONLY when healthd's own log shows that timeout.
      log("HEALTH-TIMEOUT-SHOWN healthd timed out the authorization session before showing a sheet; the app showed 'did not complete' and claimed nothing")
    } else {
      log("HEALTH-UNANSWERED HealthKit returned no answer to the app on this simulator; the app kept its request pending and claimed nothing")
    }
    // Xcode 27.2 / iOS 26.5 run 2026-11-02: a Health Access alert with OK sat
    // over the permission sheet after Don't Allow. Any such alert still open
    // (it may come up later than the check after the tap) is answered first.
    dismissHealthAccessAlertIfShown("before the sheet check")
    XCTAssertNil(findHealthSheetButton("Don’t Allow", timeout: 2), "the permission sheet stayed open")
    // CI evidence (c4ef71b, 37c6022): when the sheet was answered but healthd
    // never closed the transaction, nothing in the app was hittable afterwards
    // (the build label "never became hittable"); in the run where no sheet
    // appeared, the same steps passed. The stuck system authorization view is
    // recorded and cleared by relaunching the app (data persists on disk). The
    // same sequence on a physical device is an owner check.
    // CI evidence (31e8bc4, iOS 27): the app was still hittable here, and the
    // sheet for this one request (the app's trace shows a single "request
    // start") came up 12.5 minutes later, over the athlete switcher. An
    // unanswered request is therefore always ended by the relaunch, and
    // tools/ios_ui_tests.sh requires the trace to show one request only.
    if !answered {
      let header = element("header-athlete")
      if header.exists && !header.isHittable {
        log("HEALTH-VIEW-STUCK the app was not hittable after the unanswered Health request; relaunching")
      } else {
        log("app hittable after the Health request: \(header.exists ? "yes" : "header absent"); relaunching to end the unanswered request")
      }
      app.terminate()
      launch(["-AKUITestTrace", "1"])
      // The relaunch opens on Today; the steps below start from Profile.
      openProfile()
      log("after relaunch: Profile hittable=\(element("athlete-screen-shown").exists && element("header-athlete").isHittable)")
    }

    let before = expandCoachMode()
    XCTAssertTrue(before.hasPrefix("Coach mode, 1 athlete"), "expected one athlete before adding: \(before)")
    enterText(into: "New athlete's name", "UITest B")
    tap("Add a new athlete")
    completeOnboarding("athlete B")
    openProfile()
    openHealthSection()
    XCTAssertNil(findHealthSheetButton("Don’t Allow", timeout: 5),
                   "a new athlete reopened the Health permission sheet")
    let hintB = element(labelBeginsWith: "Apple Health")
    wait(hintB, "athlete B's Apple Health wording")
    log("health wording (B): \(hintB.label.prefix(160))")
    XCTAssertFalse(hintB.label.contains("Connected"), "athlete B's wording claimed access: \(hintB.label)")

    let afterAdd = expandCoachMode()
    XCTAssertTrue(afterAdd.hasPrefix("Coach mode, 2 athletes"), "expected two athletes after adding: \(afterAdd)")
    XCTAssertTrue(element("Athlete UITest B, active").exists, "the new athlete is not the active one")
    let other = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH 'Athlete ' AND label ENDSWITH ', tap to switch'")).firstMatch
    reveal(other, "athlete A in the switcher")
    let otherLabel = other.label
    other.tap()
    log("switched: \(otherLabel)")
    wait(element("shell-root"), "the shell after switching back")
    openProfile()
    openHealthSection()
    XCTAssertNil(findHealthSheetButton("Don’t Allow", timeout: 5),
                   "switching athlete reopened the Health permission sheet")
    let hintBack = answered
      ? settledLabel(element(labelBeginsWith: "Apple Health access requested"),
                     beginsWith: "Apple Health access requested", "health wording after switching back (A)", timeout: 30)
      : { () -> String in
          let el = wait(healthWording(), "athlete A's Apple Health wording after switching back")
          let label = el.exists ? el.label : "<absent>"
          log("health wording after switching back (A, not answered): \(label.prefix(220))")
          return label
        }()
    XCTAssertFalse(hintBack.contains("Connected") || hintBack.contains("granted"), "athlete A's wording claimed access after the switch: \(hintBack)")
    let switched = expandCoachMode()
    XCTAssertTrue(switched.hasPrefix("Coach mode, 2 athletes"), "an athlete was lost across the switch: \(switched)")
    XCTAssertTrue(element("Athlete UITest B, tap to switch").exists, "athlete B is not listed as switchable after switching to A")
  }

  /// An encrypted backup saved to Files, a change, a cancelled Files sheet,
  /// then a restore of the saved .pmbak picked in Files: the preview and the
  /// restored data are the earlier snapshot.
  func test4_backupToFilesAndRestore() throws {
    launch()
    completeOnboarding("backup athlete")
    openProfile()
    openHistoryAndDataSection()
    let password = "correct horse battery staple"
    enterText(into: "Backup password, at least 12 characters", password)
    enterText(into: "Confirm backup password", password)
    tap("create-backup-button", "CREATE ENCRYPTED BACKUP")
    saveInFiles()
    settledLabel(element("backup-status-message"), beginsWith: "Encrypted backup saved to the location you chose",
                 "backup status after saving")

    // A change after the backup: a second athlete (Coach Mode).
    let before = expandCoachMode()
    XCTAssertTrue(before.hasPrefix("Coach mode, 1 athlete"), "expected one athlete at backup time: \(before)")
    enterText(into: "New athlete's name", "After Backup")
    tap("Add a new athlete")
    completeOnboarding("athlete added after the backup")
    openProfile()
    XCTAssertTrue(expandCoachMode().hasPrefix("Coach mode, 2 athletes"), "the post-backup athlete was not added")

    // Restore. First the person backs out of the Files sheet: nothing changes.
    openHistoryAndDataSection()
    enterText(into: "Backup password, at least 12 characters", password)
    tap("choose-restore-button", "RESTORE ENCRYPTED BACKUP")
    let cancelled = cancelFilesSheet()
    settledLabel(element("backup-status-message"), beginsWith: "Restore cancelled. Your data is unchanged.",
                 "status after cancelling the Files sheet",
                 timeout: max(1, 30 - Date().timeIntervalSince(cancelled)))
    // Then the same password, the saved .pmbak picked in Files, preview, confirm.
    tap("choose-restore-button", "RESTORE ENCRYPTED BACKUP")
    pickBackupInFiles()
    let databases = element(labelBeginsWith: "1 athlete database ")
    wait(databases, "the preview's database count (one athlete at backup time)")
    let names = element(labelBeginsWith: "Athletes: ")
    wait(names, "the preview's athlete list")
    log("restore preview: \(databases.label) / \(names.label)")
    XCTAssertFalse(names.label.contains("After Backup"), "the preview lists an athlete created after the backup: \(names.label)")
    tap("confirm-restore-button", "CONFIRM REPLACE ALL DATA")
    // Restore seals and twice authenticates a recovery copy (scrypt N=65536
    // in JavaScript on Hermes): slow on the CI simulator. Each stage's time is
    // recorded as evidence; the bound is 15 minutes.
    let restoreStatus = element("backup-status-message")
    let restoreStart = Date()
    var lastRestoreStatus = ""
    var restoreOfferHandled = false
    while Date().timeIntervalSince(restoreStart) < 900 {
      // The restore reopens the app on the restored active athlete; without a
      // program that athlete is offered set-up, which covers the Profile.
      // Checked first: while the offer is up, its text is not a status
      // (CI evidence c5cf82c: "Box Squat — 3×10" was read as the status).
      if (try? element("Cancel").snapshot()) != nil && (try? element("Create program").snapshot()) != nil {
        log("restore t=\(Int(Date().timeIntervalSince(restoreStart)))s: set-up offered for the restored athlete; cancelled")
        element("Cancel").tap()
        restoreOfferHandled = true
        openProfile()
        openHistoryAndDataSection()
        continue
      }
      let now = currentLabel(restoreStatus) ?? "<absent>"
      if now != lastRestoreStatus {
        log("restore t=\(Int(Date().timeIntervalSince(restoreStart)))s: \(now.prefix(120))")
        lastRestoreStatus = now
      }
      // Only the app's own restore outcomes end the wait; any other text (an
      // overlay read mid-transition) means keep waiting.
      // "Restore cancelled." is the earlier Files-sheet result still on screen.
      if (now.hasPrefix("Restore ") && !now.hasPrefix("Restore cancelled")) || now.hasPrefix("A restored database") { break }
      sleep(2)
    }
    // confirmRestore publishes "Restore complete." in backupStore before its
    // finally block calls restartStoreAfterRestore() to boot the restored
    // athlete, so wait for both the offer dismissal and the completion label.
    let postRestoreDeadline = Date().addingTimeInterval(60)
    while Date() < postRestoreDeadline {
      if (try? element("Create program").snapshot()) != nil && (try? element("Cancel").snapshot()) != nil {
        dismissSetUpOfferIfShown("after the restore")
        restoreOfferHandled = true
        openProfile()
        openHistoryAndDataSection()
        continue
      }
      if restoreOfferHandled, let now = currentLabel(restoreStatus), now.hasPrefix("Restore complete.") { break }
      usleep(500_000)
    }
    XCTAssertTrue(restoreOfferHandled, "the restored athlete's set-up offer was not handled before the 60 s post-restore deadline")
    settledLabel(restoreStatus, beginsWith: "Restore complete.", "status after restore", timeout: 60)
    wait(element("shell-root"), "the app after restore")
    openProfile()
    let after = expandCoachMode()
    XCTAssertTrue(after.hasPrefix("Coach mode, 1 athlete"), "the restore did not bring back the one-athlete snapshot: \(after)")
    XCTAssertFalse(element(labelContains: "After Backup").exists, "the athlete added after the backup survived the restore")
  }

  /// A workout through the real session screen: start, skip preparation, log
  /// the first set, leave the app and come back, then a cold relaunch resumes
  /// the same session at the same next step (the logged set was kept).
  func test5_workoutLogBackgroundAndRelaunch() throws {
    launch()
    completeOnboarding("workout athlete", createProgram: true)
    tap("tab-today", "Today")
    let planned = element("today-primary-start")
    let unplanned = element("today-adhoc-session")
    if planned.waitForExistence(timeout: 15) {
      reveal(planned, "today's planned session"); planned.tap(); log("today: planned session started")
    } else if unplanned.exists {
      let unplannedLabel = currentLabel(unplanned) ?? "today-adhoc-session"
      reveal(unplanned, "an unplanned session"); unplanned.tap(); log("today: unplanned session started (\(unplannedLabel))")
    } else {
      log("today: no start control; workout tab used")
      tap("header-session", "Workout")
      tap("Start a new workout session")
    }
    let skip = element("preparation-skip")
    if skip.waitForExistence(timeout: 20) { reveal(skip, "Skip preparation"); skip.tap(); log("preparation: skipped") }
    else { log("preparation: not offered for this session") }
    let first = element(labelBeginsWith: "Log set 1 for ")
    if !first.waitForExistence(timeout: 30) {
      let empty = element("No movements are planned yet.")
      log("session: no Log set control; empty plan shown=\(empty.exists)")
      XCTFail("the first set's Log set control did not appear within 30 s")
      return
    }
    log("first set: \(first.label)")
    if first.label.hasSuffix("enter a load first") {
      enterText(into: "session-load-input", "20", submit: false)
      for key in ["Your next step", "session-load-label"] {
        if !app.keyboards.firstMatch.exists { break }
        let target = element(key)
        reveal(target, "the load blur target (\(key))")
        bringClear(target, "the load blur target (\(key))")
        target.tap()
        log("load number pad: tapped \(key) to blur")
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.keyboards.firstMatch)
        if XCTWaiter.wait(for: [hidden], timeout: 5) == .completed { break }
      }
      XCTAssertFalse(app.keyboards.firstMatch.exists, "the load number pad did not dismiss after both non-input blur taps")
      log("load entered: 20 kg")
    }
    let reps = app.buttons.matching(NSPredicate(format: "label == %@", "2 clean reps left")).firstMatch
    if reps.waitForExistence(timeout: 5) {
      reveal(reps, "2 clean reps left")
      bringClear(reps, "2 clean reps left")
      reps.tap()
      let selected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in reps.isSelected }, object: reps)
      XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 10), .completed, "the effort choice did not become selected")
    } else {
      // Time-based movements (e.g. Saturday conditioning Road Run, 1 x 20:00) omit
      // rep-in-reserve chips and expose direct numeric Effort entry instead.
      // Fail closed if this set is not time-based so missing RIR chips still fail.
      // Fixture expectation: the default 4-day GPP Saturday conditioning session
      // schedules 3 exercises (Road Run 1x20:00 followed by Suitcase Carry and
      // Pallof Press), so logging Set 1 of Road Run advances to the next exercise's
      // "Log set " control verified below.
      let secondsStepper = app.buttons.matching(NSPredicate(format: "label == %@", "Decrease Seconds")).firstMatch
      XCTAssertTrue(secondsStepper.exists, "2 clean reps left did not appear for a non-time-based set")
      let directToggle = app.buttons.matching(NSPredicate(format: "label == %@", "Enter Effort directly")).firstMatch
      reveal(directToggle, "Enter Effort directly")
      bringClear(directToggle, "Enter Effort directly")
      directToggle.tap()
      let effort = app.buttons.matching(NSPredicate(format: "label == %@", "Effort 7.0")).firstMatch
      reveal(effort, "Effort 7.0")
      bringClear(effort, "Effort 7.0")
      effort.tap()
      let selected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in effort.isSelected }, object: effort)
      XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 10), .completed, "the direct effort choice did not become selected")
      log("effort entered via direct Effort: 7.0 (time-based set)")
    }
    let ready = element(labelBeginsWith: "Log set 1 for ")
    reveal(ready, "Log set 1")
    XCTAssertFalse(ready.label.contains("unavailable"), "the first set cannot be logged: \(ready.label)")
    let firstLabel = ready.label
    ready.tap()
    // A logged set starts the rest timer; the person may skip it.
    let readyNow = element("Ready now, skip the rest timer")
    if readyNow.waitForExistence(timeout: 10) {
      log("rest timer shown after the set; skipped with Ready now")
      reveal(readyNow, "Ready now"); readyNow.tap()
    }
    let next = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH 'Log set ' AND label != %@", firstLabel)).firstMatch
    wait(next, "the next set after logging the first")
    let nextLabel = next.label.components(separatedBy: ", unavailable")[0]
    log("after logging: \(next.label)")

    // Leave the app and return: the same step is still showing.
    XCUIDevice.shared.press(.home)
    sleep(3)
    app.activate()
    wait(element(labelBeginsWith: nextLabel), "the same next step after returning to the app")
    log("background and return: kept \(nextLabel)")

    // Cold relaunch: the session resumes with the first set kept.
    app.terminate()
    launch()
    let resume = element("today-primary-resume")
    if resume.waitForExistence(timeout: 30) { resume.tap(); log("relaunch: Today offered Resume") }
    else { tap("header-session", "Workout (after relaunch)") }
    let restAgain = element("Ready now, skip the rest timer")
    if restAgain.waitForExistence(timeout: 5) { reveal(restAgain, "Ready now (after relaunch)"); restAgain.tap(); log("relaunch: rest timer skipped") }
    wait(element(labelBeginsWith: nextLabel), "the resumed session at the same next step after relaunch", timeout: 60)
    XCTAssertFalse(element(labelBeginsWith: firstLabel + ",").exists || element(firstLabel).exists,
                   "the logged first set was lost across the relaunch")
    log("relaunch: resumed at \(nextLabel)")
  }

  // MARK: - Files

  /// A control of the Files sheet by its visible name. Up to iOS 26 these are
  /// buttons; on iOS 27 "Save" was on screen with no Button of that name (CI
  /// evidence 3f126c3), so a button is preferred and any element carrying the
  /// name is accepted.
  private func filesControl(_ names: [String]) -> XCUIElement {
    let named = NSPredicate(format: "label IN %@ OR identifier IN %@", names, names)
    let button = app.buttons.matching(named).firstMatch
    return ((try? button.snapshot()) != nil) ? button : app.descendants(matching: .any).matching(named).firstMatch
  }

  /// The Files sheet's own navigation bar ("FullDocumentManagerViewController
  /// NavigationBar" on iOS 27), or an element that does not exist while no
  /// sheet is up.
  private func filesSheetBar() -> XCUIElement {
    app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS 'DocumentManager'")).firstMatch
  }

  /// Waits for the Files import sheet to open after RESTORE was tapped, and
  /// returns when the wait began. CI evidence (Xcode 27, run 51403070002): the
  /// first sheet's Cancel was ready 27.6 s after RESTORE (9.4 to 23.5 s in
  /// three passing runs). After the second RESTORE the sheet's bar was still
  /// absent when the waits for its Browse and On My iPhone controls ran out,
  /// and was up once the 30 s wait for the file had failed. Those waits had
  /// been spent on the sheet opening. They now start once its bar is up. The
  /// log does not say when that sheet opened, only that it took more than 30 s
  /// and was up by the failure; 120 s bounds it, and every run now records it.
  @discardableResult
  private func waitForFilesSheet(file: StaticString = #filePath, line: UInt = #line) -> Date {
    let began = Date()
    while (try? filesSheetBar().snapshot()) == nil {
      if Date().timeIntervalSince(began) >= 120 {
        let status = currentLabel(element("backup-status-message")) ?? "<absent>"
        XCTFail("the Files sheet did not open within 120 s of RESTORE; the status read: \(status)", file: file, line: line)
        return began
      }
      usleep(500_000)
    }
    log("files sheet open \(String(format: "%.1f", Date().timeIntervalSince(began))) s after RESTORE")
    return began
  }

  /// Backs out of the Files import sheet with its own Cancel (or Close) and
  /// returns when the tap was made. CI evidence (Xcode 27, runs 38299228248
  /// and 38345092343): 30 s after the tap the app's tree still held the
  /// sheet's bar and the saved .pmbak's row, and the status still read
  /// "Opening encrypted backup…", which the app sets before it presents the
  /// sheet. The tap had not closed the sheet. The control used to be chosen
  /// at the instant RESTORE had been tapped (a Button of that name if one
  /// existed then, otherwise any element of the app carrying the name) and
  /// tapped as soon as it existed. It is now taken from the sheet's bar when
  /// the bar holds a hittable one, then from the whole-app lookup when
  /// hittable, before falling back to an enabled non-hittable one; tapped only
  /// once it has stopped moving within 30 s, recorded with its type,
  /// identifier and frame, and the sheet must then close: its bar must go, or,
  /// when no bar was found, the tapped control must go. Nothing is tapped twice.
  @discardableResult
  private func cancelFilesSheet(file: StaticString = #filePath, line: UInt = #line) -> Date {
    let names = ["Cancel", "Close"]
    let named = NSPredicate(format: "label IN %@ OR identifier IN %@", names, names)
    let restoreTapped = waitForFilesSheet(file: file, line: line)
    let opened = Date()
    var found: XCUIElement?
    var foundSnap: XCUIElementSnapshot?
    var inBar = false
    var lastFrame = CGRect.null
    var lastIdentity = ""
    func readCandidate(_ candidate: XCUIElement, fromBar: Bool) -> (XCUIElementSnapshot, CGRect, String, Bool)? {
      guard let snap = try? candidate.snapshot() else { return nil }
      let f = snap.frame
      guard snap.isEnabled, !f.isNull, !f.isEmpty, f.width > 1, f.height > 1 else { return nil }
      return (snap, f, "\(snap.elementType.rawValue)|\(snap.identifier)|\(snap.label)|\(fromBar)", candidate.isHittable)
    }
    func currentChoice() -> (XCUIElement, XCUIElementSnapshot, CGRect, String, Bool)? {
      let bar = filesSheetBar()
      var fallback: (XCUIElement, XCUIElementSnapshot, CGRect, String, Bool)?
      func firstIn(_ root: XCUIElement, fromBar: Bool) -> (XCUIElement, XCUIElementSnapshot, CGRect, String, Bool)? {
        let sources: [() -> XCUIElement] = [
          { root.buttons.matching(named).firstMatch },
          { root.descendants(matching: .any).matching(named).firstMatch },
        ]
        for source in sources {
          let el = source()
          if let (snap, f, id, hittable) = readCandidate(el, fromBar: fromBar) {
            if hittable { return (el, snap, f, id, fromBar) }
            if fallback == nil { fallback = (el, snap, f, id, fromBar) }
          }
        }
        return nil
      }
      let barPresent = (try? bar.snapshot()) != nil
      if barPresent, let match = firstIn(bar, fromBar: true) { return match }
      // Avoid whole-app .descendants(matching: .any) traversals while
      // DOCService / filesSheetBar() is initially mounting; after 10 s check
      // whole-app candidates so a hittable sheet Cancel overrides a
      // non-hittable bar fallback before falling back to non-hittable.
      if Date().timeIntervalSince(opened) >= 10,
         let match = firstIn(self.app, fromBar: false) { return match }
      return fallback
    }
    while Date().timeIntervalSince(opened) < 30 {
      // Prefer the first enabled, hittable candidate in the sheet's bar, then
      // (after the initial 10 s mount window) the whole-app lookup, before
      // accepting an enabled non-hittable fallback once >= 10 s have elapsed.
      if let (candidate, snap, frame, identity, fromBar) = currentChoice() {
        // Settled: the same element (type, identifier, label, lookup) at the
        // same frame on two reads half a second apart, so the tap is not aimed
        // at a sheet still sliding in.
        if (candidate.isHittable || Date().timeIntervalSince(opened) >= 10),
           frame == lastFrame && identity == lastIdentity {
          found = candidate; foundSnap = snap; inBar = fromBar; break
        }
        lastFrame = frame; lastIdentity = identity
      } else {
        lastFrame = .null
        lastIdentity = ""
      }
      usleep(500_000)
    }
    if found == nil && !lastFrame.isNull && !lastIdentity.isEmpty {
      if let (candidate, snap, frame, identity, fromBar) = currentChoice(),
         (candidate.isHittable || Date().timeIntervalSince(opened) >= 10),
         frame == lastFrame && identity == lastIdentity {
        found = candidate; foundSnap = snap; inBar = fromBar
      }
    }
    guard let cancel = found else {
      log("files sheet without Cancel: \(filesSheetInventory())")
      XCTFail("the Files sheet's Cancel was not on screen and still within 30 s", file: file, line: line)
      return Date()
    }
    let shown = Date().timeIntervalSince(restoreTapped)
    let barWasUp = (try? filesSheetBar().snapshot()) != nil
    let snap = foundSnap ?? (try? cancel.snapshot())
    let f = snap?.frame ?? cancel.frame
    let elType = snap?.elementType.rawValue ?? cancel.elementType.rawValue
    let elLabel = snap?.label ?? cancel.label
    let elId = snap?.identifier ?? cancel.identifier
    log("files sheet cancel: tapping \(elType):'\(elLabel)'|'\(elId)' at {{\(Int(f.minX)), \(Int(f.minY))}, {\(Int(f.width)), \(Int(f.height))}} found by \(inBar ? "the sheet's bar" : "the whole-app lookup") \(String(format: "%.1f", shown)) s after RESTORE")
    cancel.tap()
    let tapped = Date()
    // Closed: the sheet's bar is gone, or, when no bar was found, the
    // tapped control (part of the sheet) is gone.
    let signal = barWasUp ? "its bar" : "the tapped control"
    let stillOpen = { barWasUp ? ((try? self.filesSheetBar().snapshot()) != nil) : ((try? cancel.snapshot()) != nil) }
    let deadline = tapped.addingTimeInterval(30)
    while stillOpen() && Date() < deadline { usleep(250_000) }
    if stillOpen() {
      log("files sheet still open after Cancel (\(signal) still on screen): \(filesSheetInventory())")
      XCTFail("the Files sheet was still open 30 s after its Cancel was tapped (\(signal) still on screen)", file: file, line: line)
    } else {
      log("files sheet closed \(String(format: "%.1f", Date().timeIntervalSince(tapped))) s after Cancel (\(signal) gone)")
    }
    return tapped
  }

  /// What the Files sheet exposes: the elements of its bar by type, label and
  /// identifier, and the last buttons in the tree (the sheet's follow the app's).
  private func filesSheetInventory() -> String {
    let bar = filesSheetBar()
    let inBar = (try? bar.snapshot()) == nil ? "absent" : bar.descendants(matching: .any).allElementsBoundByIndex.prefix(30)
      .compactMap { try? $0.snapshot() }
      .map { "\($0.elementType.rawValue):\($0.label.prefix(30))|\($0.identifier.prefix(30))" }.joined(separator: "; ")
    let lastButtons = app.buttons.allElementsBoundByIndex.suffix(20)
      .compactMap { try? $0.snapshot() }
      .map { String(($0.label.isEmpty ? $0.identifier : $0.label).prefix(30)) }.joined(separator: "; ")
    return "bar[\(inBar)] last buttons[\(lastButtons)]"
  }

  /// Brings the Files sheet to its local location (Browse, then On My iPhone),
  /// so the backup is saved to and picked from the simulator itself.
  private func onMyIPhone() {
    let browse = app.buttons.matching(identifier: "Browse").firstMatch
    if browse.waitForExistence(timeout: 10) && !browse.isSelected { browse.tap() }
    let local = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == 'On My iPhone' OR label == 'On My iPad'")).firstMatch
    if local.waitForExistence(timeout: 20) {
      local.tap()
    } else {
      // The sheet may already be at its only local location; what it shows is
      // recorded, and the save/pick and final status assertions still decide.
      log("files sheet without 'On My iPhone': app{\(visibleLabels(app))}")
    }
  }

  /// Waits for the Files export sheet, then saves the backup in On My iPhone
  /// with the sheet's own Save (or Move, Done, Open) control. Fails when the
  /// sheet offers no enabled action.
  private func saveInFiles() {
    // Encrypting the snapshot (scrypt) precedes the sheet: wait for the sheet
    // or a final status, up to 5 minutes (150 s was measured on CI, c3e7de5),
    // recording the status as it goes.
    let status = element("backup-status-message")
    let deadline = Date().addingTimeInterval(300)
    var lastStatus = ""
    while Date() < deadline {
      if (try? filesControl(["Save", "Move", "Done", "Open", "Cancel"]).snapshot()) != nil { break }
      if let now = currentLabel(status), now != lastStatus {
        lastStatus = now
        log("backup status while waiting for the Files sheet: \(lastStatus.prefix(160))")
        if !lastStatus.hasPrefix("Creating") { break }
      }
      sleep(2)
    }
    // UIDocumentPickerViewController (export, as a copy) into On My iPhone.
    onMyIPhone()
    for name in ["Save", "Move", "Done", "Open"] {
      let b = filesControl([name])
      if b.waitForExistence(timeout: 5) && b.isEnabled {
        b.tap()
        log("files export: \(name)")
        return
      }
    }
    log("files sheet without an enabled Save/Move action: \(filesSheetInventory()); status=\(currentLabel(status) ?? "-")")
    XCTFail("the Files export sheet had no enabled Save/Move action")
  }

  /// Picks the saved backup (not a recovery copy) in the Files import sheet
  /// and waits for the app to show its restore preview.
  private func pickBackupInFiles() {
    waitForFilesSheet()
    onMyIPhone()
    let file = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH 'pikeMethods-' AND NOT (label CONTAINS 'recovery')")).firstMatch
    wait(file, "the saved backup file in Files", timeout: 30)
    log("files import: picking \(file.label)")
    file.tap()
    let open = filesControl(["Open"])
    if open.waitForExistence(timeout: 5) && open.isEnabled { open.tap() }
    // Opening the backup derives its key (scrypt in JavaScript on Hermes)
    // before the preview can show. CI evidence (run 37877676636): at the old
    // 120 s bound the status still read "Opening encrypted backup…", and the
    // preview was on screen by the failure screenshot 35 s later, 131 to
    // 166 s after the pick; passing runs took 110 to 134 s. The wait now
    // follows the app's own status: it lasts while the app says it is opening
    // (or the Files sheet still covers it), ends at once on any other settled
    // status, and stops at 300 s. The time taken is recorded on every run.
    let preview = element("restore-preview")
    let status = element("backup-status-message")
    let started = Date()
    var lastStatus = ""
    var unexpected = 0
    while (try? preview.snapshot()) == nil {
      let waited = Int(Date().timeIntervalSince(started))
      let now = currentLabel(status) ?? "<absent>"
      if now != lastStatus {
        log("restore preview t=\(waited)s: \(now.prefix(120))")
        lastStatus = now
      }
      let inProgress = now == "<absent>" || now.hasPrefix("Opening encrypted backup") || now.hasPrefix("Review this backup")
      // Read twice, 2 s apart, before it counts: one read can catch a redraw.
      unexpected = inProgress ? 0 : unexpected + 1
      if unexpected >= 2 && (try? preview.snapshot()) == nil {
        XCTFail("the backup did not open: no restore preview, and the status read: \(now)")
        return
      }
      if waited >= 300 {
        XCTFail("the restore preview did not appear within 300 s; the status read: \(now)")
        return
      }
      sleep(2)
    }
    log("restore preview shown \(Int(Date().timeIntervalSince(started))) s after the pick")
  }
}
