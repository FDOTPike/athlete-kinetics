# Owner-Ratified Warm-Up Presets Bounds & Copy Manifest (`WO-WARMUP-01` & `WO-WARMUP-02`)

**Owner Ratification Record (`2026-11-28`):**
- Product & architectural rulings `A1`–`A5` ratified by Francis (`2026-11-28T16:19:17+11:00`).
- Numeric bounds (`083_warmup_presets.sql`) and user-facing copy manifest (`WP-01`–`WP-29`) ratified verbatim by Francis (`2026-11-28T16:23:50+11:00`: *"Approve all proposed 083 numeric bounds (24 presets, 12 items, 1–5 sets, 1–100 reps, 5–1800s) and WP-01..WP-29 strings in WARMUP_PRESETS_SPEC_AND_COPY_MANIFEST.md as-is — dispatch Hydrogen now"*).

Per `.agents/rules/coding-rules-general.md` (`Rule §1`), implementation code MUST render ONLY strings from this ratified manifest or pre-existing approved codebase constants (`PREHAB_DISCLAIMER`, `PREHAB_STOP_RULE`, `STOP_GENERAL`, `STOP_JOINT`, `MUSCLE_GROUP_INFO`), and MUST enforce ONLY the ratified numeric bounds below.

---

## 1. Ratified Numeric Bounds & Schema Invariants (`083_warmup_presets.sql`)

- `MAX_WARMUP_PRESETS = 24`
- `MAX_WARMUP_PRESET_ITEMS = 12` (`item_order BETWEEN 0 AND 11`)
- `PRESET_NAME_MIN_LEN = 1`, `PRESET_NAME_MAX_LEN = 60` (trimmed)
- `CUSTOM_DRILL_TITLE_MIN_LEN = 1`, `CUSTOM_DRILL_TITLE_MAX_LEN = 120` (trimmed)
- `CUE_NOTE_MAX_LEN = 240` (`NULL` or `length(trim(cue_note)) BETWEEN 1 AND 240`)
- `PRESET_ITEM_SETS_MIN = 1`, `PRESET_ITEM_SETS_MAX = 5`, `DEFAULT_PRESET_ITEM_SETS = 1`
- `PRESET_DOSE_REPS_MIN = 1`, `PRESET_DOSE_REPS_MAX = 100`, `DEFAULT_PRESET_DOSE_REPS = 10` (step `1`)
- `PRESET_DOSE_SECONDS_MIN = 5`, `PRESET_DOSE_SECONDS_MAX = 1800`, `DEFAULT_PRESET_DOSE_SECONDS = 30` (step `5` `< 120`, `30` `>= 120`)
- `DEFAULT_INCLUDE_RAMP_SETS = true` (`1`)
- `resetTrainingData` policy: preserve `warmup_preset`, `warmup_preset_item`, and `warmup_session_type_assignment`; explicitly clear `planned_session_warmup_override` before `planned_session`.

---

## 2. Ratified User-Facing Copy (`WP-01` – `WP-29`)

| ID | Exact Ratified String / Template |
|---|---|
| `WP-01` | `'WARM-UP PRESETS'` |
| `WP-02` | `'Build saved warm-up routines for general preparedness (GPP), weakness prehab, or physio exercises, and assign them by session type.'` |
| `WP-03` | `'Manage warm-up presets'` / `'Hide warm-up presets'` |
| `WP-04` | `'No warm-up presets saved yet. Sessions use the automatic warm-up until you assign a preset.'` |
| `WP-05` | `'New warm-up preset'` / `'Edit'` / `'Delete'` / `'Confirm delete'` / `'Keep preset'` |
| `WP-06` | Label: `'Preset name'` · Placeholder: `'For example: Lower body prehab or Physio shoulder'` |
| `WP-07` | Label: `'Purpose'` · `'gpp'`: `'General preparedness (GPP)'` · `'prehab'`: `'Prehab & weaknesses'` · `'rehab'`: `'Rehab or physio'` |
| `WP-08` | Label: `'Weakness or target area (optional)'` · None chip: `'None'` |
| `WP-09` | `'elbow_tendon'`: `'Elbow tendon'` · `'shoulder_cuff'`: `'Shoulder rotator cuff'` · `'knee_patellar'`: `'Knee & patellar tendon'` · `'achilles_calf'`: `'Achilles & calf'` · `'hip_groin'`: `'Hip & groin'` · `'low_back_core'`: `'Lower back & trunk'` · `'wrist_forearm'`: `'Wrist & forearm'` |
| `WP-10` | Label: `'Include first-lift warm-up sets'` · Caption: `'Adds an unloaded rehearsal and 40% / 80% preparation sets for your first loaded exercise.'` |
| `WP-11` | `` `WARM-UP ITEMS (${items.length} of 12)` `` |
| `WP-12` | `'Built-in & prehab'` · `'Exercise library'` · `'Physio or custom'` |
| `WP-13` | Name label: `'Exercise name'` · Placeholder: `'For example: Banded wall slide'` · Cue label: `'Cue or physio note (optional)'` · Cue placeholder: `'For example: 3 second lowering, stay pain-free'` |
| `WP-14` | Kind chips: `'Reps'` / `'Seconds'` · Sets stepper: `'Sets'` · Amount stepper: `'Reps per set'` / `'Seconds per set'` · Side chip: `'Each side'` |
| `WP-15` | `'Add item'` · `'Move up'` · `'Move down'` · `'Remove'` |
| `WP-16` | `'Save preset'` · `'Cancel'` |
| `WP-17` | Missing name: `'Enter a name for this warm-up preset.'` · Empty items: `'Add at least one warm-up item before saving.'` · Missing custom title: `'Enter an exercise name for this item.'` · Preset cap: `'Up to 24 warm-up presets can be saved. Delete one to add another.'` · Item cap: `'Each preset holds up to 12 items.'` |
| `WP-18` | Heading: `'SESSION WARM-UP DEFAULTS'` · Hint: `'Choose which preset runs for each session type. Specific session types override Default.'` |
| `WP-19` | `'Automatic warm-up'` |
| `WP-20` | `'default'`: `'Default (all sessions)'` · `'upper'`: `'Upper body'` · `'lower'`: `'Lower body'` · `'full'`: `'Full body'` · `'push'`: `'Push'` · `'pull'`: `'Pull'` · `'legs'`: `'Legs'` · `'accessories'`: `'Accessories'` · `'conditioning'`: `'Conditioning'` · `'bjj'`: `'Sport & grappling'` · `'free_form'`: `'Unplanned session'` |
| `WP-21` | `` `Warm-up: ${activePresetName ?? 'Automatic warm-up'}` `` |
| `WP-22` | `'Change warm-up'` |
| `WP-23` | `` `Warm-up preset: ${preset.name} (${purposeLabel}).` `` |
| `WP-24` | `` `Target area: ${targetLabel}.` `` |
| `WP-25` | `` `${sets} sets · ${describePreparationDose(dose)}` `` |
| `WP-26` | `'Move smoothly and stay within a comfortable range.'` |
| `WP-27` | `` `${sets > 1 ? `Complete ${sets} easy preparation sets` : 'Complete 1 easy preparation set'} of ${movementName} with light or bodyweight resistance.` `` |
| `WP-28` | `` `${sets > 1 ? `Complete ${sets} sets.` : 'Complete as prescribed.'}${cueNote ? ` ${cueNote}` : ''}` `` |
| `WP-29` | `` `This session is estimated at about ${totalMin} minutes including your ${prepMin}-minute warm-up preset, which is over your ${capMin}-minute session limit. Your saved warm-up items were kept as written.` `` |

---

# Owner Ratification Addendum v2 (2026-11-29T08:15:31+11:00 — Ratified by Francis)

# Warm-Up v2, Movement Autonomy, Grip Presets & Core Finishers — Specification & Copy Manifest

> [!IMPORTANT]
> Per [coding-rules-general.md](file:///C:/Users/fpike/.gemini/antigravity/worktrees/Athlete%20App/android_release_readiness_audit/.agents/rules/coding-rules-general.md) (`Rule §1` & `Rule §6`), every numeric dose, threshold, preset composition, prerequisite guideline, grip/stance description, and user-facing string below requires owner sign-off before **Gemini 4 Hydrogen** implements them across the PR stack.

---

## 1. Ratified CodeRabbit Remediations (`A1`, `A2`, `A5` + Structural Fixes)

- **`PR #392` (`A1`, applied):** `#173` row in `docs/release/BETA_KNOWN_ISSUES.md` updated to: *"The backup screen shows the limit, and shows the current total when athlete file sizes can be read."*
- **`WP-17b` Defensive Validation & Store Messages (`A2`, ratified):**
  - `nameTooLong`: `'Preset name must be 60 characters or fewer.'`
  - `invalidPurpose`: `'Warm-up purpose is not recognised.'`
  - `invalidTarget`: `'Target area is not recognised.'`
  - `invalidSourceKind`: `'Warm-up item source kind is not recognised.'`
  - `titleTooLong`: `'Item name must be 120 characters or fewer.'`
  - `invalidSets`: `'Sets must be between 1 and 5.'`
  - `invalidReps`: `'Reps must be between 1 and 100.'`
  - `invalidSeconds`: `'Seconds must be between 5 and 1800.'`
  - `invalidDoseKind`: `'Dose kind must be reps or time.'`
  - `cueTooLong`: `'Cue or physio note must be 240 characters or fewer.'`
  - `invalidCatalogDrill`: `'Built-in drill reference is invalid.'`
  - `invalidPrehabTarget`: `'Prehab target reference is invalid.'`
  - `invalidPrehabMovement`: `'Prehab movement reference is invalid.'`
  - `invalidLibraryMovement`: `'Exercise library reference is invalid.'`
  - `invalidCustomRefs`: `'Custom physio item cannot reference a catalogue or library id.'`
  - `presetNotFound`: `'Warm-up preset not found.'`
  - `presetReadbackFailed`: `'Warm-up preset could not be read after saving.'`
- **`WP-19b` Inherited Session-Type Default Label:** `'Use default'` (shown on specific session-type rows in `SESSION WARM-UP DEFAULTS` when unassigned, while `default` row and `TodayScreen` keep `WP-19`: `'Automatic warm-up'`).
- **`BackupRestorePreviewPassword.test.js:204` (`A5`, ratified):** Per-test timeout `30_000` ms on line 204 only, citing measured `18,626 ms` 3-restore SQLite NTFS runtime on Windows.
- **Technical Bug Fixes (from CodeRabbit + iOS CI):**
  1. Apply lower-limb seated adaptation (`instruction` + `regression` from `preparationPolicy.ts`) when a preset contains `raise.easy_movement` and `restrictedJoints` includes `'knee'`, `'hip'`, or `'ankle'`.
  2. When `includeRampSets` is `true`, anchor rehearsal + `40% / 80%` ramp sets to the **first eligible externally-loaded rep-based movement** in the session plan (`preferLoadedAnchor: true`).
  3. Key `<WarmupPresetsPanel key={activeAthleteId ?? 'default'} />` and reset draft/delete state on `activeAthleteId` change so Coach Mode athlete switches never leak open drafts.
  4. Render `<WarmupPresetsPanel />` via a single compact `Disclosure` row when collapsed so `ProfileScreen` height keeps `BUILD` inside `reveal()`'s visible band on `375×667` iOS Simulator (`test4_backupToFilesAndRestore`).

---

## 2. Athlete / Coach / Physio Movement Autonomy & Prerequisite Guidelines (`A3`, Part 1)

### 2.1 Autonomy Rule (`DEVIATION_LOG.md` + `AGENT_WORKFLOW.md` §6 Scope Clarification)
- **App-Chosen Routes (`auto`):** `blockGenerator.ts`, `movementRanking.ts`, automatic `substitution.ts` (Layers 1–3), automatic `seedFreeFormSessionPlan`, and automatic `buildPreparationProtocol` **keep `isDifficultyAllowed` (`Beginner` / `Intermediate` / `Advanced`) strictly enforced**. The app never auto-assigns an Advanced or barbell movement to a Beginner on its own.
- **Athlete / Coach / Physio-Chosen Routes (`manual`):**
  1. **Physio / Custom entries (`custom_physio`):** Any exercise name (even outside the 300-movement library) is accepted and **precedes app tier and automated niggle heuristics** — never auto-withheld for tier or niggles; always carries `PREHAB_STOP_RULE` pain-free stop guidance.
  2. **Manual Routine Builder (`RoutineTemplateBuilder`), Manual Session Additions/Swaps (`addPlanSlot` / manual swap), and Warm-Up Presets (`library_movement` / `prehab_target`):** Athletes (including Beginners), coaches, and physios may select **any** movement across all difficulty tiers (`Beginner`, `Intermediate`, `Advanced`) without `tierPlanViolation` blocking the session or locking the picker row. Equipment availability and explicit `support_hold` safety holds remain respected.
  3. **Non-Blocking Prerequisite & Readiness Guidelines (`MA-01` – `MA-07`):** Whenever an athlete selects or views a movement above their current auto-tier (or a movement with curated prerequisites such as the Front Squat family), the UI displays an advisory readiness card instead of a hard lock:

| ID | Proposed Copy |
|---|---|
| `MA-01` | `'READINESS & PREREQUISITE GUIDELINES'` |
| `MA-02` | `'Coach auto-plans reserve this movement for later stages, but you, your coach, or your physio can include it now. Check these readiness benchmarks before loading heavy:'` |
| `MA-03` | `'Mobility benchmarks'` |
| `MA-04` | `'Core & trunk requirements'` |
| `MA-05` | `'Hip & lower-body requirements'` |
| `MA-06` | `'Upper-body & shoulder requirements'` |
| `MA-07` | **Front Squat family (`8`, `205`, `208`, `48`, `81`) benchmarks:**<br>• **Mobility:** `'Comfortable ankle dorsiflexion (knees track past toes with heels flat), thoracic extension, and shoulder external rotation (or choose Cross-arm, Straps, or Zombie grip below).'`<br>• **Core & trunk:** `'Hold a braced Front Plank for 30–45 seconds and keep the ribcage stacked without upper-back rounding under an anterior load.'`<br>• **Hip & lower-body:** `'Controlled Goblet Squat or Bodyweight Squat to parallel depth (3 × 8–10 reps) with whole-foot pressure and stable knee tracking.'`<br>**General Barbell / Advanced Compound fallback (`squat` / `hinge` / `push_h` / `push_v` / `pull_h` / `pull_v`):**<br>• **Mobility:** `'Own the full pain-free range of motion with an unloaded bar or light dumbbell first.'`<br>• **Core & trunk:** `'Maintain a 360-degree trunk brace from unrack or setup through the sticking point without losing spinal position.'`<br>• **Hip / shoulder control:** `'Demonstrate 2–3 controlled sets of 8–10 reps on the bodyweight or dumbbell regression before adding heavy barbell load.'` |

---

## 3. Grip & Stance Presets for Front Squat & Sibling Squat Movements (`A3`, Part 2)

Applies to **Front Squat (`8`)**, **Front Squat (Clean Grip) (`208`)**, **Front Barbell Squat To A Bench (`205`)**, and anterior/barbell squat siblings (**Double Kettlebell Front Squat `48`**, **Zercher Squat `81`**, **Goblet Squat `14`**, **Competition Squat `1`**, **Box Squat `38`**, **Narrow Stance Squats `123`**, **Barbell Squat To A Bench `140`**, **Wide Stance Barbell Squat `299`**).
- Stored in a durable `STRICT` SQLite table in migration `083` (`athlete_movement_grip_stance`: `movement_id PRIMARY KEY`, `grip_preset`, `stance_preset`, `updated_at_ms`), preserved across `resetTrainingData` and encrypted backups.
- The **official `MovementPreview` animation** remains untouched showing the canonical **Front-Rack (Clean Grip)** / standard position, accompanied by explicit reference copy (`GS-02`).

| ID | Preset / Copy |
|---|---|
| `GS-01` | Heading: `'GRIP & STANCE VARIATION'` |
| `GS-02` | `'Official preview shows the standard front-rack position. Select a grip or stance preset below to tailor setup cues for your mobility and levers.'` |
| `GS-03` | Subheading: `'Grip / hold preset'` |
| `GS-04` | **Front Squat Barbell Grips (`8`, `205`, `208`):**<br>• `'front_rack'` — **`'Front rack (clean grip)'`**: `'Fingertips or hands under the bar on the front deltoids with elbows high and forward. Best carryover to cleans and overhead pressing; requires wrist, lat, and thoracic mobility.'`<br>• `'cross_arm'` — **`'Arms-crossed'`**: `'Forearms crossed over the bar pinning it to the front shoulders with elbows level. Removes wrist-extension strain while keeping upright quad and trunk demand.'`<br>• `'straps'` — **`'Front rack with straps'`**: `'Lifting straps looped around the bar and held with neutral wrists as the elbows drive high. Bypasses wrist tightness while keeping clean-rack upper-back mechanics.'`<br>• `'zombie'` — **`'Zombie hold (arms straight out)'`**: `'Arms extended straight out in front at shoulder height with no hand assistance on the bar. Enforces an upright torso, strong anterior core/upper-back bracing, and an honest mid-foot bar path.'` |
| `GS-05` | **Kettlebell / Goblet / Zercher Anterior Holds (`14`, `48`, `81`):**<br>• `'standard_anterior'` — **`'Standard rack / cradle'`**: `'Default implement hold shown in the movement instructions (goblet horns/cup, double-bell front rack, or padded elbow crooks).'`<br>• `'counterbalance_reach'` / `'clasped_high'` — **`'Slightly extended / high-brace hold'`**: `'Holds the load slightly further forward or higher on the chest to act as a counterbalance, aiding ankle/hip depth while increasing anterior trunk work.'` |
| `GS-06` | **Back Squat Bar/Grip Presets (`1`, `38`, `123`, `140`, `299`):**<br>• `'high_bar'` — **`'High-bar (narrow-medium grip)'`**: `'Barbell rests on the upper traps with a closer grip; encourages a more upright torso, deeper knee flexion, and higher quad emphasis.'`<br>• `'low_bar'` — **`'Low-bar (wider shoulder-friendly grip)'`**: `'Barbell sits across the rear deltoid shelf with a wider or thumb-over grip; increases hip hinge and posterior-chain recruitment while easing shoulder external-rotation demand.'` |
| `GS-07` | Subheading: `'Stance preset'`<br>• `'standard'` — **`'Shoulder-width (standard)'`**: `'Balanced quad, glute, and adductor loading with natural toe-out (15–30°).'`<br>• `'narrow'` — **`'Narrow stance'`**: `'Feet hip-width with knees tracking further forward over toes; increases quad and ankle-dorsiflexion demand.'`<br>• `'wide'` — **`'Moderately wide stance'`**: `'Feet outside shoulder width with greater toe-out; opens hip room for long femurs and shifts emphasis toward hips, glutes, and adductors.'`<br>• `'heel_elevated'` — **`'Heel-elevated (plates or lifters)'`**: `'Small heel elevation reduces ankle-mobility limitation, keeps the torso taller, and biases knee extension / quads.'` |

---

## 4. Built-In Lift-Class Warm-Ups, Multi-Lift Priority Merger, Tight-Area Conditioning & End-of-Session Core Finishers (`A4`)

### 4.1 One Efficient Preset Per Major Lift Class (`Squat`, `Bench`, `Deadlift`) + Multi-Lift Priority Deduplication
- **Three built-in movement-class warm-up templates** (available out of the box and combinable automatically when a session includes multiple main lifts):
  1. **`class_squat` — `'Squat Warm-Up'`** (Priority items: `raise.easy_movement` `1×120s` -> `mobilise.leg_swings` `1×8/side` -> `mobilise.world_greatest` `1×4/side` -> `Bodyweight Squat` `28` `1×8` controlled pry + Squat `40% / 80%` ramp sets).
  2. **`class_bench` — `'Bench Warm-Up'`** (Priority items: `raise.easy_movement` `1×120s` -> `mobilise.arm_circles` `1×8` -> `mobilise.thoracic_open` `1×5/side` -> `Shoulder rotator cuff` prehab `1×12` easy scapular/cuff prep + Bench `40% / 80%` ramp sets).
  3. **`class_deadlift` — `'Deadlift Warm-Up'`** (Priority items: `raise.easy_movement` `1×120s` -> `mobilise.hip_hinge_reach` `1×8` -> `Glute Bridge` `29` `1×10` glute/hamstring primer -> `Dead Bug` `44` `1×6/side` trunk lock + Deadlift `40% / 80%` ramp sets).
- **Multi-Lift Priority Rule (Efficiency Law):** When a session contains 2+ main lift classes (e.g., Squat + Bench, or Squat + Deadlift), `mergeMovementClassWarmups` runs **one** `120s` pulse raiser (never duplicated), keeps only the **top-priority mobility + primer drill** for each present lift class in session order (deduplicating overlapping hip/lower-body drills when Squat + Deadlift share a session), and runs ramp sets on the first loaded lift — keeping total warm-up crisp (`~6–8 min`).

### 4.2 Tight / Weak-Area Conditioning Add-Ons (`hips`, `shoulders`, `core`)
Appended **after** the general lift-class warm-up with slightly harder conditioning volume (`purpose: 'prehab'`):
1. **Weak / Tight Core (`conditioning_core` — Lift-Complementary):**
   - **After Squat or Deadlift warm-up:**
     - **Front Plank (`26`)**: `2 sets · 30 seconds` — Cue: `'Brace abs, glutes, and quads hard with full-body intent (15–30s crisp holds); do not just hang on joints.'`
     - **Side Plank (`custom_physio` / built-in)**: `2 sets · 10 seconds each side` — Cue: `'Stack ribs over pelvis for 5–10s per side with crisp lateral trunk tension.'`
   - **After Bench / Pressing warm-up:**
     - **Reverse Plank (`custom_physio` / built-in)**: `2 sets · 20 seconds` — Cue: `'Drive heels and palms down, squeeze glutes, and open the chest (15–30s) to complement horizontal pressing.'`
2. **Tight / Weak Hips (`conditioning_hips`):**
   - **Controlled Split-Stance Hip Opener (`18` Bodyweight Split Squat)**: `2 sets · 8 reps each side` — Cue: `'3-second lowering into active hip stretch; drive through front mid-foot.'`
   - **Single-Leg Glute Bridge (`75`)**: `2 sets · 10 reps each side` — Cue: `'2-second top squeeze keeping pelvis level.'`
3. **Tight / Weak Shoulders (`conditioning_shoulders`):**
   - **Prone / Banded Y-T-W Scapular Endurance**: `2 sets · 10 reps` — Cue: `'Set shoulder blades back and down; smooth 2-second hold at peak.'`
   - **Banded External Rotation / Wall Slide**: `2 sets · 12 reps` — Cue: `'Keep ribs down and elbows tracking smoothly without shrugging.'`

### 4.3 End-of-Session Core Finisher (`Supine GHD Hold` & Axial-Fatigue Down-Scaling)
- High-demand trunk finishers are **never** placed in the pre-session warm-up. Instead, a dedicated **End-of-Session Core Finisher** card (`CF-01`: `'END-OF-SESSION CORE FINISHER'`, `CF-02`–`CF-04`) is surfaced on `SessionScreen` once main work finishes (or in the final runner summary before completing the session) for **Intermediate, Advanced, and Elite** athletes on sessions containing Squat or Deadlift patterns:
  - **Squat OR Deadlift session (single axial main lift):**
    - **Supine GHD Isometric Hold**: `2 sets · 20–30 seconds` (`CF-03`: `'End-of-session trunk finisher: Supine GHD Hold — 2 × 20–30 seconds. Brace ribs down with glutes engaged; stop before lower-back arch.'`)
  - **Combined Squat AND Deadlift session (dual axial loading — fatigue down-scaled):**
    - Automatically lowers intensity & volume (`CF-04`: `'End-of-session trunk finisher (intensity lowered after combined Squat + Deadlift): Tucked Supine GHD Hold or Dead Bug — 1–2 × 10–15 seconds easy-moderate tension so fatigued spinal erectors are not overloaded.'`)
    - **Correction, 2026-12-25 (OD-02):** `CF-04` now says "1 × 10–15 seconds". The owner had ruled one set, and the finisher always returned one. The line above is kept as first recorded.
  - **Optional toggle in Profile / Warm-Up & Conditioning settings (`CF-02`):** `'Include end-of-session core finisher on Squat & Deadlift days'` (default ON for `intermediate` / `advanced` / `elite`, OFF for `beginner`, toggleable anytime by the athlete/coach).
