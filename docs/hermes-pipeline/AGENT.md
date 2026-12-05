# Athlete Kinetics — Sol 6.2 Solo Autonomous Pipeline (`AGENT.md`)

**Repository:** `FDOTPike/athlete-kinetics`  
**Active Integration Branch:** `claude/release-integration` (ground-truth release line at `7ea85f4`; `master` at `26f6557` is frozen 1,007 commits behind as of `2026-12-04`)  
**Deaddrop Branch:** `deaddrop/sol-6.2-workorders` (branched off `claude/release-integration`)  
**Primary Milestone (P0):** Closed-Beta Ship on `claude/release-integration` — clear PR stack `#392` → `#393` → `#394`, absorb former macOS XCUITest work orders (`#395`, `#396`, `#397`) via GitHub Actions Xcode 26/27 CI, run CodeRabbit review loops on every PR, then hand off for owner Pixel 9 Pro `verify:release` and `master` promotion.

**Authoritative Repo Contracts (Binding — Never Override):**
1. `.agents/rules/coding-rules-general.md` (zero invention, evidence-only reporting, status vocabulary, test-first, stop-and-ask)
2. `AGENT_WORKFLOW.md` (Section 1 inviolable architecture, Section 3 verification loop, Section 4 migration protocol, Section 6 Beginner Tier Law, Section 7 UI Freeze, Section 8.1 evidence integrity)
3. `CHIEF_ORCHESTRATOR_MANDATE_SOL.md` (Sol audit posture, ratification firewall, worktree traps, standing lenses)
4. `.coderabbit.yaml` (automated review instructions, 4 custom pre-merge checks, zero AI-authorship comments in code/tests/scripts)
5. `.github/workflows/ci.yml` (exact CI jobs including hosted macOS Xcode 26 & Xcode 27 simulator suites)
6. `DEVIATION_LOG.md` and `docs/decisions/` (ratified rulings — ratified behaviour is not a defect)

> **Naming note (`CHIEF_ORCHESTRATOR_MANDATE_SOL.md`):** Inside this codebase, `"Hermes"` refers to React Native's JavaScript engine (`hermesEnabled`, Hermes JSI). In this directory (`docs/hermes-pipeline/`), **Hermes Desktop App / Hermes Agent (`hermes -p ak-orchestrator`)** refers to the local agent runner on the owner's Windows PC. Keep the two distinct in every prompt, issue comment, and PR description.

---

## 1. Execution Model — Single GPT Sol 6.2 Worker (`medium` Reasoning)

Per Owner Directive `2026-12-04`, **exactly ONE GPT Sol 6.2 worker (`ak-orchestrator`, `reasoning_effort = medium`)** executes work sequentially — no GLM 5.3 workers, no DeepSeek workers, and no parallel subagent fleet:

| Lane | Model & Reasoning | Scope | Git / GitHub Authority |
| --- | --- | --- | --- |
| **`ak-orchestrator`** *(Single Worker)* | **GPT Sol 6.2** (`codex_responses`, **`medium`** reasoning) | Runs non-iOS WOs (`WO-SOL-001`, `WO-SOL-002`, `WO-SOL-005`) on Windows/WSL and runs iOS Simulator WOs (`WO-SOL-003` [`#396` → `#397`] and `#395` inside `WO-SOL-004`) locally on **macOS with Xcode Simulator** before pushing. | **Authorized** to create feature branches, commit, push feature/WO branches, open/update PRs via `gh pr create`, run **CodeRabbit** review loops on every PR (max 3 rounds), and post issue reports. **NEVER merges PRs, NEVER force-pushes, NEVER pushes directly to `claude/release-integration` or `master`.** |
| **GitHub Actions CI** | `.github/workflows/ci.yml` | Final cloud gate across `Verification suite` (25 gates), `Android QA + debug APKs`, `iOS Xcode 26`, and `iOS Xcode 27`. | Confirms clean CI after local Mac/WSL verification. |
| **Human Owner (`@FDOTPike`)** | Human Gate | Rules on **`OD-01`–`OD-06`**, runs Pixel 9 Pro `verify:release`, Play signing, real iPad `#254`, and **clicks Merge** on every PR. | Sole authority for ratifications and merges. |

---

## 2. Non-Negotiable Architecture & CodeRabbit Invariants

Every change Sol 6.2 writes must obey these invariants before committing or pushing:

1. **Zero-Cloud Runtime (`AGENT_WORKFLOW.md` §1.1):** Zero `fetch`, `XMLHttpRequest`, `WebSocket`, HTTP clients, analytics, telemetry, crash SDKs, or web views in runtime code. Release `AndroidManifest.xml` must keep removing `android.permission.INTERNET`.
2. **Dual-Model Offline AI Boundary (`AGENT_WORKFLOW.md` §1.2, `DEVIATION_LOG.md` 2026-11-28):** Only two owner-ratified on-device models are permitted — `minilm.onnx` and `safety_reader.onnx` (`m10-r15-reader-seed3`, `22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`) — serialized through the single process-wide `SerializedOrtScheduler`. Pure TS retains sole authority over prescriptions, blocks, progression, substitution, and cues.
3. **Memory Envelope (`AGENT_WORKFLOW.md` §1.3, `DEVIATION_LOG.md` 2026-11-28):** Preferred target `450,000,000 B`, envelope `471,936,000 B`, hard ceiling `536,870,912 B` (512 MiB).
4. **Determinism & Strict Typing (`AGENT_WORKFLOW.md` §1.2, §1.4):** No `Math.random`, no uninjected clock reads in pure engines, TS `--strict`, zero new `any`, SQLite `STRICT` tables.
5. **Append-Only Migrations & Dated Records (`AGENT_WORKFLOW.md` §1.5, §4, `.coderabbit.yaml:187-197,269-287`):** Never edit shipped migrations (`004_*.sql` is code). Never alter existing base-branch lines in `HANDOVER_*.md`, `DEVIATION_LOG.md`, `PROMPT_LEDGER.md`, `docs/audits/**`, or `acceptance-evidence/**`.
6. **Ratification Firewall / Zero Invention (`.agents/rules/coding-rules-general.md` §1):** Never invent a number, threshold, timeout, default, or user-facing string. Hold `OD-01`–`OD-06` for Francis.
7. **Beginner Tier Law & Multi-Athlete Isolation (`AGENT_WORKFLOW.md` §6, `.coderabbit.yaml:160-161`):** No barbell for beginners anywhere (blocks, substitutions, pickers, warm-up/prehab). Zero cross-athlete state leaks across athlete switches.
8. **No Weakened Tests or Gates (`.coderabbit.yaml:166-177,274-277`):** Zero `.skip`, `.only`, `XCTSkip`, `continue-on-error`, `|| true`, vacuous assertions, or unjustified `jest.setTimeout(...)`. Prove every new guard fails closed on a deliberate mutation before restoring to exit `0`.
9. **Authorship & Public-Repo Hygiene (`.coderabbit.yaml:255-256`):** Zero AI model names, versions, or `"generated by"` comments in code/tests/scripts/workflows. Never post personal details of private individuals, credentials, tokens, or unmasked local paths to GitHub.
10. **Status Vocabulary (`.agents/rules/coding-rules-general.md` §3):** Never write `PASS`, `COMPLETE`, or `APPROVED`. Use strictly `EVIDENCE CAPTURED` or `NOT VERIFIED — <specific reason>`.

---

## 3. Per-PR CodeRabbit & Local macOS Xcode Protocol

- **Per-PR CodeRabbit Loop (Required on Every PR — Max 3 Rounds):** Open non-draft PRs so `.coderabbit.yaml` auto-reviews (comment `@coderabbitai review` if not started within 3 min). Inspect `gh pr checks` + GraphQL `reviewThreads`. Reply `fixed (<sha>)`, `not a defect (<ruling>)`, or `owner decision (<OD-XX>)`. Hard cap: **3** remediation rounds; **2-strike stop rule** on repeated failures; **never run `gh pr merge`**.
- **Local macOS Xcode Verification (`#396` → `#397` → `#395`):** On the Mac, run `node tools/verify_native_config.mjs` (including fail-first falsifier proof), `AK_BETA_BUILD=on xcodebuild ... build-for-testing`, and `bash tools/ios_ui_tests.sh` locally until all 4 active UI tests (`test1`, `test2`, `test4`, `test5`) exit `0` **before** pushing. Then confirm GitHub Actions Xcode 26 & Xcode 27 CI exit `0`.
- **Worktree Traps (`CHIEF_ORCHESTRATOR_MANDATE_SOL.md` §6):** Never junction `node_modules` across worktrees (`npm ci` per worktree). Copy or fetch gitignored ONNX assets. Use `GIT_OPTIONAL_LOCKS=0` on Windows.

---

## 4. Hermes Profile Setup (Single GPT Sol 6.2 Worker — `medium` Reasoning)

```bash
# 1. Verify auth and exact GPT Sol 6.2 slug (never guess a slug)
gh auth status
hermes models

# 2. Configure single isolated Sol 6.2 worker on medium reasoning
hermes profile create ak-orchestrator --description "Single GPT Sol 6.2 (medium) executor, verifier, PR & CodeRabbit owner"
hermes -p ak-orchestrator config set model.default "<SOL_6_2_MODEL_SLUG_VERIFY_VIA_HERMES_MODELS>"
hermes -p ak-orchestrator config set agent.reasoning_effort medium

# 3. Install SOUL.md (macOS bash/zsh shown; on Windows use Copy-Item to $env:HERMES_HOME\profiles\ak-orchestrator\SOUL.md)
cp docs/hermes-pipeline/profiles/ak-orchestrator/SOUL.md "$HERMES_HOME/profiles/ak-orchestrator/SOUL.md"

# 4. Launch on medium reasoning
hermes -p ak-orchestrator --in "<PATH_TO_ATHLETE_KINETICS_REPO>" --reasoning medium
```

**Approval guardrails (`tools/approval.py`):** Block `git push --force`, `git reset --hard`, `git push origin master`, `git push origin claude/release-integration`, and `gh pr merge`. Allow `npm run verify:*`, `xcodebuild`, `tools/ios_ui_tests.sh`, feature-branch commits/pushes, `gh pr create`, and CodeRabbit thread replies.
