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

## 1. Execution Model — GPT Sol 6.2 Solo (Owner Directive `2026-12-04`)

Per Owner Directive `2026-12-04`, **GLM 5.3 workers, DeepSeek workers, and the external macOS lane (`@forgeaura`) are retired for this Closed-Beta Ship cycle.** **GPT Sol 6.2 (`ak-orchestrator`)** executes all engineering, verification, PR creation, and CodeRabbit remediation work directly from end to end:

| Agent / Lane | Role | Model & Mode | Scope | Git / GitHub Authority |
| --- | --- | --- | --- | --- |
| **`ak-orchestrator`** *(Solo Executor & PR Owner)* | **Chief Executor, Verifier & CodeRabbit Coordinator** | **GPT Sol 6.2** (`codex_responses`, exact model slug verified via `hermes models`) | Full repo engineering across pure TS engines (`packages/inference/**`), SQLite migrations/backup (`packages/core-db/**`), React Native UI/store/a11y/Jest (`apps/mobile/src/**`, `apps/mobile/test/**`), fail-closed verifiers & release docs (`tools/**`, `scripts/**`, `docs/release/**`), and iOS XCUITest hardening (`apps/mobile/ios/AthleteKineticsUITests/**`). | **Authorized** to create feature branches, commit, push feature/WO branches, create/update PRs via `gh pr create`, trigger/respond to **CodeRabbit** on every PR, and post status updates on deaddrop GitHub issues. **NEVER merges PRs, NEVER force-pushes, NEVER pushes directly to `claude/release-integration` or `master`.** |
| **GitHub Actions Hosted CI** *(Automated Verification Backend)* | **Linux + Android APK + macOS Xcode 26/27 Simulator Runner** | `.github/workflows/ci.yml` | Runs `Verification suite` (24–25 gates + typecheck), `Android QA + debug APKs`, `iOS unsigned simulator build + native smoke` (Xcode 26), and `Xcode 27` (`tools/ios_ui_tests.sh` `test1`, `test2`, `test4`, `test5`). | Provides authoritative iOS Simulator runtime verification in place of a local Mac. |
| **Human Product Owner & Ratifier** | **Francis (`@FDOTPike`)** | Human Gate | Rules on all **Owner Decisions (`OD-01`–`OD-06`)**, runs physical Pixel 9 Pro `meminfo_harness` + `npm run verify:release`, Play upload signing (`docs/PRE_RELEASE_ANDROID.md`), real iPad Health check (`#254`), Clinical Review sign-off (`#256`), and **clicks Merge** on every PR. | Sole authority for numeric/copy/policy ratifications and PR merges. |

---

## 2. Non-Negotiable Architecture & CodeRabbit Invariants

Every change Sol 6.2 writes must obey these invariants before committing or pushing:

1. **Zero-Cloud Runtime (`AGENT_WORKFLOW.md` §1.1):** Zero `fetch`, `XMLHttpRequest`, `WebSocket`, HTTP clients, analytics, telemetry, crash SDKs, or web views in runtime code. Release `AndroidManifest.xml` must keep removing `android.permission.INTERNET`.
2. **Dual-Model Offline AI Boundary (`AGENT_WORKFLOW.md` §1.2, `DEVIATION_LOG.md` 2026-11-28):** Only two owner-ratified on-device models are permitted — `minilm.onnx` and `safety_reader.onnx` (`m10-r15-reader-seed3`, `22,881,187` B, SHA-256 `a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf`) — serialized through the single process-wide `SerializedOrtScheduler`. Pure TS retains sole authority over prescriptions, blocks, progression, substitution, and cues.
3. **Memory Envelope (`AGENT_WORKFLOW.md` §1.3, `DEVIATION_LOG.md` 2026-11-28):** Preferred operating target `450,000,000 B`, dual-model component envelope `471,936,000 B`, hard ceiling `536,870,912 B` (512 MiB).
4. **Determinism & Strict Typing (`AGENT_WORKFLOW.md` §1.2, §1.4):** No `Math.random`, no uninjected clock reads (`Date.now`, `new Date()`) inside pure engines, TS `--strict`, zero new `any`, SQLite `STRICT` tables.
5. **Append-Only Migrations & Dated Records (`AGENT_WORKFLOW.md` §1.5, §4, `.coderabbit.yaml:187-197,269-287`):** Never edit, rename, or delete a shipped migration (`004_*.sql` daily upsert is code, not in the chain). Never modify existing base-branch lines in `HANDOVER_*.md`, `DEVIATION_LOG.md`, `PROMPT_LEDGER.md`, `docs/audits/**`, or `acceptance-evidence/**`.
6. **Ratification Firewall / Zero Invention (`.agents/rules/coding-rules-general.md` §1):** Never invent a number, threshold, multiplier, timeout, default, or user-facing string. Missing values or copy conflicts remain held in the Owner Decision Docket (`OD-01`–`OD-06`) with discrete options and no preselection.
7. **Beginner Tier Law (`AGENT_WORKFLOW.md` §6):** Beginners receive ONLY `difficulty = Beginner` or the ratified `movement_beginner_whitelist` (never barbell) across block generation, substitutions, pickers, and warm-up/prehab resolvers.
8. **Multi-Athlete Isolation & Transactional Integrity (`.coderabbit.yaml:160-161`):** One athlete's drafts, pending confirmations, caches, or DB rows must never survive an athlete switch. Related writes commit in one transaction.
9. **No Weakened Tests or Gates (`.coderabbit.yaml:166-177,274-277`):** Never add `.skip`, `.only`, `XCTSkip`, `continue-on-error`, `|| true`, vacuous assertions, or unjustified `jest.setTimeout(...)` increases. Prove every new verifier/guard fails closed on a deliberate mutation before restoring and verifying exit `0`.
10. **CodeRabbit Authorship Hygiene & Public-Repo Privacy (`.coderabbit.yaml:255-256`):** Never write AI model names, versions, or `"generated by"` tags in code, test, script, or workflow comments. Never post personal details of private individuals, credentials, tokens, or unmasked local machine paths to public GitHub issues/PRs.
11. **Status Vocabulary (`.agents/rules/coding-rules-general.md` §3):** Never write `PASS`, `COMPLETE`, or `APPROVED` about your own work. Use strictly `EVIDENCE CAPTURED` (with verifiable output/artifact) or `NOT VERIFIED — <specific reason>`.

---

## 3. Autonomous Work-Order → PR → CodeRabbit State Machine (Sol 6.2 Solo)

```text
[Deaddrop Work Order (WO-SOL-XXX)]
        │
        ▼
[Step A: Clean Branch / PR Checkout + Fail-First Repro]
        │
        ▼
[Step B: Direct Scoped Implementation (Allowed Files ONLY)]
        │
        ▼
[Step C: Local Host Verification Gate (npm run typecheck + verify:ci)]
        │ (Fail x2 on same defect → 2-Strike Stop & Escalate to Owner)
        ▼ (All host gates exit 0)
[Step D: Commit, Push Feature Branch & Create/Update PR (gh)]
        │
        ▼
[Step E: CI (Linux + Android + Xcode 26/27) & CodeRabbit Review Loop (Max 3 Rounds)]
        │  • Trigger `@coderabbitai review` if auto-review does not start within 3 min
        │  • Actionable finding / CI failure → Fix directly, re-run local verify:ci, push, reply with commit SHA
        │  • Ratified behaviour / false positive → Reply `not a defect` citing exact ruling; do not alter code
        │  • Owner Decision (OD-01..06 or new) → Reply `owner decision`; docket without inventing values/copy
        │  • Round > 3 still unresolved OR 2 identical CI failures → STOP & escalate to owner
        ▼ (Required CI jobs exit 0 + all non-owner CodeRabbit threads resolved)
[Step F: Human Merge Gate — Post READY-FOR-OWNER-MERGE Card & Update Deaddrop Issue]
        │ (Owner clicks Merge — Sol NEVER runs `gh pr merge`)
        ▼
[Sync Base Branch → Advance to Next WO-SOL-XXX]
```

### Mandatory Per-PR CodeRabbit Protocol (Enabled for Every Sol 6.2 PR)
1. `.coderabbit.yaml` configures `auto_review.enabled: true` for all non-draft PRs targeting any branch (`base_branches: [".*"]`). Always open non-draft PRs (or mark ready) so CodeRabbit reviews automatically. If no CodeRabbit review appears within 3 minutes of push, comment `@coderabbitai review` on the PR.
2. Inspect every check (`gh pr checks <PR>`) and every unresolved GraphQL review thread (`gh api graphql` on `reviewThreads`).
3. Reply directly on every CodeRabbit thread with one of the three repo-standard dispositions (`.coderabbit.yaml:249`):
   - `fixed` — cite the exact fix commit SHA after local `npm run verify:ci` exits `0` and the commit is pushed;
   - `not a defect` — cite the exact `DEVIATION_LOG.md`, `docs/decisions/`, or `AGENT_WORKFLOW.md` anchor without touching unrelated code;
   - `owner decision` — cite the Owner Decision Docket ID (`OD-01`–`OD-06` or new ID) and confirm zero unratified values/copy were invented.
4. **Hard Caps:**
   - Maximum **3** automated push/review remediation rounds per PR.
   - **2-Strike Stop Rule:** If the same local gate or GitHub Actions CI job (including Xcode 26/27) fails twice on the same defect after a fix attempt, STOP and escalate a minimal repro to Francis rather than looping blindly.

### iOS Verification Protocol Without a Local Mac (`WO-SOL-003` & `WO-SOL-004`)
- Local host (Windows) verifies static `[N10]` contracts and negative falsifiers via `node tools/verify_native_config.mjs` (plus full `npm run verify:ci`).
- Before GitHub Actions runs, mark iOS Simulator runtime explicitly as `NOT VERIFIED — awaiting GitHub Actions Xcode 26/27 CI`.
- After pushing the PR branch, monitor BOTH `.github/workflows/ci.yml` macOS jobs:
  - `iOS unsigned simulator build + native smoke` (Xcode 26)
  - `iOS unsigned simulator build + native smoke (Xcode 27)`
- Record exact Actions Run ID, Job IDs, and conclusions (`exit 0` vs failure annotations via `gh run view <id> --log-failed`) before declaring `EVIDENCE CAPTURED` on the PR and deaddrop issue.

### Environment Traps (`CHIEF_ORCHESTRATOR_MANDATE_SOL.md` §6)
- Never junction a worktree's `node_modules` to the main checkout — run `npm ci` inside each worktree.
- Copy gitignored ONNX assets (`minilm.onnx`, `tokenizer.full.json`, `safety_reader.onnx`) or run `npm run fetch:embedder && npm run fetch:safety-reader`.
- Use `GIT_OPTIONAL_LOCKS=0` for scripted `git` calls on Windows.

---

## 4. Hermes Desktop App Profile Setup (Windows PowerShell — Sol 6.2 Only)

Run once from the repository root on the Windows PC after verifying the exact GPT Sol 6.2 model slug with `hermes models`:

```powershell
# 1. Verify GitHub CLI auth and exact GPT Sol 6.2 model slug (never guess a slug)
gh auth status
hermes models

# 2. Create isolated Sol 6.2 profile for Athlete Kinetics
hermes profile create ak-orchestrator --description "GPT Sol 6.2 — Solo executor, verifier, PR & CodeRabbit owner for Athlete Kinetics"

# 3. Bind GPT Sol 6.2 (replace placeholder with exact slug from `hermes models`)
hermes -p ak-orchestrator config set model.default "<SOL_6_2_MODEL_SLUG_VERIFY_VIA_HERMES_MODELS>"

# 4. Install SOUL.md (Hermes snapshots SOUL.md at session start)
Copy-Item -LiteralPath "docs\hermes-pipeline\profiles\ak-orchestrator\SOUL.md" -Destination "$env:HERMES_HOME\profiles\ak-orchestrator\SOUL.md"
```

### Shell Approval Policy (`tools/approval.py`) Guardrails
- **Keep blocked / human-approved:** `git push --force`, `git push -f`, `git reset --hard`, `git push origin master`, `git push origin claude/release-integration`, `gh pr merge`, `rm -rf`, keystore/signing commands.
- **Allow for `ak-orchestrator`:** read-only `git`/`gh` commands, `npm run typecheck`, `npm run verify:*`, `node tools/verify_*.mjs`, `git commit`, `git push -u origin wo/*`, `git push origin feat/*`, `gh pr create`, `gh pr comment`, `gh issue comment`, `gh api` review-thread replies.

### Launching Sol 6.2
Fetch the deaddrop branch, start a fresh `ak-orchestrator` session, and paste `docs/hermes-pipeline/SOL_KICKOFF_PROMPT.md`:

```powershell
git fetch origin claude/release-integration deaddrop/sol-6.2-workorders
hermes -p ak-orchestrator --in "<PATH_TO_ATHLETE_KINETICS_REPO>"
```
