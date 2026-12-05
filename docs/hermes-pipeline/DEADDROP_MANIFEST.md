# Sol 6.2 Deaddrop Manifest (`deaddrop/sol-6.2-workorders`)

**Updated:** `2026-12-04` (Owner Directive: **1 single GPT Sol 6.2 worker on `medium` reasoning**; run iOS Simulator WOs `#396` → `#397` → `#395` locally on macOS with Xcode before PR push + CodeRabbit review loop)
**Repository:** `FDOTPike/athlete-kinetics`  
**Base Integration Line:** `origin/claude/release-integration` (`7ea85f4`, 1,007 commits ahead of frozen `master` `26f6557`)  
**Deaddrop Branch:** `deaddrop/sol-6.2-workorders`  
**Per-PR CodeRabbit Authorization:** **ENABLED & REQUIRED** on every PR Sol 6.2 opens or updates (max 3 rounds, 2-strike stop rule, zero self-merges).

---

## 1. Deaddrop Work-Order Queue (Execute in Order — 1 Sol 6.2 `medium` Worker)

| Order | WO ID | Deaddrop File | GitHub Issue(s) | Target PR / Branch | Status & Verification Gate |
| --- | --- | --- | --- | --- | --- |
| 1 | **`WO-SOL-001`** | `workorders/WO-SOL-001-pr392-citation-verifier.md` | [`#398`](https://github.com/FDOTPike/athlete-kinetics/issues/398) | PR `#392` (`9c5f4fe1`) | **`EVIDENCE CAPTURED` — READY-FOR-OWNER-MERGE** (5/5 CI `SUCCESS`, 21/21 CodeRabbit resolved) |
| 2 | **`WO-SOL-003`** *(Next — Mac)* | `workorders/WO-SOL-003-ios-uitest-hardening-396-397.md` | [`#400`](https://github.com/FDOTPike/athlete-kinetics/issues/400) (`#396` → `#397`) | New PR (`fix/sol-ios-uitest-396-397` → `claude/release-integration`) | **Run locally on macOS Xcode Simulator** (`verify_native_config.mjs` + `xcodebuild` + `tools/ios_ui_tests.sh`), then push + Xcode 26/27 CI + CodeRabbit |
| 3 | **`WO-SOL-002`** | `workorders/WO-SOL-002-pr393-warmup-engine-coderabbit.md` | [`#399`](https://github.com/FDOTPike/athlete-kinetics/issues/399) | PR `#393` (`feat/warmup-pr1-schema-and-engine`) | Part A executable now · Part B held on **`OD-01`–`OD-03`** · `verify:ci` + CodeRabbit loop |
| 4 | **`WO-SOL-004`** *(Mac for `#395`)* | `workorders/WO-SOL-004-pr394-warmup-ui-store-and-ios-395.md` | [`#401`](https://github.com/FDOTPike/athlete-kinetics/issues/401) (`#395`) | PR `#394` (`feat/warmup-pr2-store-and-ui`) | Rebase onto `#393`, Part A CodeRabbit fixes + **local macOS Xcode verification for `#395`**, Part B held on **`OD-04`–`OD-05`** · CI + CodeRabbit loop |
| 5 | **`WO-SOL-005`** | `workorders/WO-SOL-005-post-stack-release-handoff.md` | [`#402`](https://github.com/FDOTPike/athlete-kinetics/issues/402) | `claude/release-integration` (post-owner-merge) | Clean 25-gate `verify:ci` + Owner Release Promotion Handoff |

---

## 2. Companion Sol 6.2 Control Documents

- [AGENT.md](./AGENT.md) — Sol 6.2 solo operating contract, per-PR CodeRabbit protocol, GitHub Actions Xcode 26/27 iOS verification rules, and Windows PowerShell Hermes profile setup
- [profiles/ak-orchestrator/SOUL.md](./profiles/ak-orchestrator/SOUL.md) — Sol 6.2 identity & safety posture (`Copy-Item` to `$env:HERMES_HOME\profiles\ak-orchestrator\SOUL.md`)
- [PHASE0_CLOSED_BETA_BACKLOG.md](./PHASE0_CLOSED_BETA_BACKLOG.md) — Ground-truth branch/PR snapshot, Owner Decision Docket (`OD-01`–`OD-06`), and full 45-issue partition
- [SOL_KICKOFF_PROMPT.md](./SOL_KICKOFF_PROMPT.md) — Ready-to-paste kickoff prompt for `hermes -p ak-orchestrator`

---

## 3. Hard Non-Negotiable Stop Rules

- **Zero invention (`.agents/rules/coding-rules-general.md` §1):** Never invent strings, thresholds, timeouts, or policy resolutions for `OD-01`–`OD-06`.
- **Zero self-merges:** Sol 6.2 NEVER runs `gh pr merge`, NEVER force-pushes, and NEVER pushes directly to `claude/release-integration` or `master`.
- **Bounded loops:** Max **3** CodeRabbit remediation push rounds per PR; **2-strike stop rule** on repeated identical gate/CI failures.
- **Honest status vocabulary:** Never write `PASS`, `COMPLETE`, or `APPROVED`. Use strictly `EVIDENCE CAPTURED` or `NOT VERIFIED — <specific reason>`.
