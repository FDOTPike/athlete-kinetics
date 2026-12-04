# Work Order `WO-SOL-005` — Post-Stack Release Candidate Verification & Owner Promotion Handoff

- **Assigned Executor:** GPT Sol 6.2 (`ak-orchestrator`, solo)
- **Priority:** `P1` (Executes ONLY AFTER Francis merges `#392`, `#393`, `WO-SOL-003` PR, and `#394` into `claude/release-integration`)
- **Target Branch:** Clean checkout of `origin/claude/release-integration` (read-only verification unless a post-merge citation/gate drift requires a scoped fix PR)

---

## 1. Objective

Confirm the unified post-stack `claude/release-integration` HEAD exits `0` across the entire 25-gate deterministic host suite (`npm run verify:ci`), confirm zero open P0 defects remain on the Closed-Beta stack, and produce the exact **Owner Release-Promotion Handoff Packet** for the strictly human-only release gates.

---

## 2. File Scope

- **Default:** Read-only verification (zero repo edits).
- **If a post-merge drift is discovered:** Open a scoped hotfix branch off `claude/release-integration` (`wo/sol-005-<slug>`), fix minimally, verify locally, open a PR with CodeRabbit review (max 3 rounds), and pause for owner merge.

---

## 3. Acceptance Criteria

1. **Clean Host Verification on `origin/claude/release-integration`:**
   ```bash
   git fetch origin claude/release-integration
   git checkout --detach origin/claude/release-integration
   git rev-parse HEAD
   npm ci
   npm run fetch:embedder
   npm run fetch:safety-reader
   npm run verify:ci   # all 25 gates + preflight + typecheck, exit 0
   ```
   Redirect output to an evidence file and quote exact HEAD SHA, exit code `0`, Jest suite/test counts, and `verify:beta-citations` output.
2. **GitHub Actions CI Audit on Unified `claude/release-integration` HEAD:**
   - Confirm latest workflow run on `claude/release-integration` has `conclusion=SUCCESS` across `Verification suite (25 gates + typecheck)`, `Android QA + debug APKs`, `iOS Xcode 26`, and `iOS Xcode 27`.
3. **Owner Release-Promotion Handoff Packet (Explicitly Marked `NOT VERIFIED` Until Owner Executes):**
   Deliver a concise checklist pinned to the verified `claude/release-integration` HEAD SHA covering:
   - **Physical Pixel 9 Pro Memory Gate (`DEVIATION_LOG.md` 2026-11-28):** Fresh dual-model (`minilm.onnx` + `safety_reader.onnx`) `meminfo_harness` run on candidate `app-qa.apk` built from final candidate HEAD, sealed evidence manifest, explicit review of any peak between `450,000,000 B` and `536,870,912 B`, and `npm run verify:release` exit `0`.
   - **Android Play Release Signing & Store Filings (`docs/PRE_RELEASE_ANDROID.md`, `docs/release/beta/*.md`):** External upload keystore (`AK_UPLOAD_*`), Play Health Apps Declaration, Google Data Safety form, Privacy Policy URL hosting.
   - **Real iPad Apple Health Manual Check (`#254`):** Owner manual check on real iPad.
   - **Owner Promotion Merge (`claude/release-integration` → `master`):** Owner-authorized merge advancing `master` from `26f6557` (+1,007+ commits) and reconciling the 25 already-landed GitHub issues (`#151`, `#208`, `#219`, `#226`, `#228`, `#229`, `#271`, `#342`, `#343`, `#351`–`#358` [spot-checking `#356` cross-repo lab parity], `#361`–`#364`, `#368`–`#369`, `#379`, `#381`).
   - **Explicitly Held / Excluded (Do Not Resurrect):** `OD-06` (`#380` unless ruled), Clinical Review Docket (`#174`, `#180`, `#182`, `#183`, `#186`, `#207`, `#256`, `#298`), `#140` (`BETA_KNOWN_ISSUES.md`), `#199`, `#297`, `#344`, `#370`/`#372`, `PARKED_RR03`, and stale draft PRs `#7`, `#21`, `#37`.

## 4. Reporting & Guardrails

- **NEVER merge `claude/release-integration` into `master`** and **NEVER claim release readiness** while physical Pixel 9 Pro `verify:release` remains `NOT VERIFIED`.
- Post the 5-part report (`.agents/rules/coding-rules-general.md` §10) on this WO's deaddrop GitHub Issue using strictly `EVIDENCE CAPTURED` / `NOT VERIFIED — <specific reason>`.
