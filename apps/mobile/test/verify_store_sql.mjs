/**
 * verify_store_sql.mjs â€” extracts every SQL literal from useStore.ts and
 * PREPARES it against the real migrated schema. sqlite3_prepare validates
 * tables, columns, and syntax, so a typo'd column in the store's DAO layer
 * fails here instead of at runtime on a device.
 *
 * Run:  node apps/mobile/test/verify_store_sql.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import { checkWorkflowStructure } from '../../../tools/verify_ci_structure.mjs';
import { checkInstallScriptPolicy } from '../../../tools/verify_install_scripts.mjs';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SCHEMA_DIR = join(ROOT, 'packages', 'core-db', 'src', 'schema');

const SCHEMA_FILES = ['001_mechanical_input.sql', '002_telemetry.sql', '003_state_vector.sql',
  '005_subjective_report.sql', '006_user_profile.sql', '007_program_engine.sql',
  '008_taxonomy.sql', '009_periodization.sql', '010_movement_library.sql',
  '011_niggle_tracking.sql', '012_report_severity.sql', '013_profile_slot.sql',
  '014_movement_prefixes.sql', '015_set_prefix.sql',
  '016_movement_library_seed.sql', '017_movement_batch.sql',
  '018_logging_modes.sql', '019_movement_batch.sql', '020_movement_batch.sql',
  '021_taxonomy_corrections.sql',
  '022_set_target.sql', '023_phase17_session_foundation.sql',
  '024_phase17_equipment_fixes.sql', '025_movement_coaching_content.sql',
  '026_phase18_session_outcome.sql', '027_operational_safeguards.sql',
  '028_capability_graph.sql', '029_routine_history_analytics.sql',
  '030_readiness_import_integration.sql', '031_planned_session_method.sql',
  '032_capability_content.sql', '033_goal_program.sql', '034_autopilot_attribution.sql',
  '035_profile_load_preference.sql', '036_movement_media.sql',
  '037_movement_library_v2_batch.sql', '038_movement_library_v2_batch.sql',
  '039_movement_library_v2_batch.sql', '040_movement_library_v2_batch.sql',
  '041_movement_library_v2_batch.sql', '042_movement_library_v2_batch.sql',
  '043_movement_library_v2_batch.sql', '044_movement_library_v2_batch.sql',
  '045_movement_library_v2_batch.sql', '046_movement_library_v2_batch.sql',
  '047_movement_library_v2_batch.sql', '048_movement_library_v2_batch.sql',
  '049_movement_content_correction_v1.sql', '050_movement_role_convergence.sql',
  '051_routine_access_context.sql', '052_bounded_microcycle_roles.sql',
  '053_routine_role_compatibility.sql',
  '054_contract_cutoff_provenance.sql',
  '055_return_checkin_ack.sql',
  '056_movement_taxonomy_backfill.sql',
  // 057 closes OW-011. It was deliberately absent while 058 was added, because
  // it installs fail-closed block_meta triggers requiring macro_phase to match
  // macro_block_index on every INSERT and UPDATE — so any seed in this file that
  // planted a mismatched pair would start aborting. That is exactly why it
  // belongs here: the store writes block_meta, and without 057 this verifier
  // could not have caught a phase/index drift the real device would reject.
  '057_block_meta_phase_invariant.sql',
  '058_suspension_episode.sql',
  // 059 adds suspension_episode_program, block_suspension_origin and
  // planned_slot_load_intent, which the store now reads and writes. It does not
  // depend on 057, which is why 058 and 059 could be added while 057 was still
  // absent; 057 is present above now that OW-011 closed that gap.
  '059_suspension_state_and_load_intent.sql',
  // 062 closes the 059 side-car mutation surface. It is included because the
  // reset probe below EXECUTES the store's exact delete sequence: with 062
  // present, an ordering regression that named a side-car before its parents
  // aborts here instead of passing quietly. It depends only on tables 007/033/
  // 058/059 already create, so it applies cleanly without 060/061.
  '062_suspension_sidecar_immutability.sql',
  // 063 adds movement_load_intent, which the store now reads on boot and writes
  // from the athlete's declaration (OW-001), so its statements are validated
  // against the real table here.
  '063_movement_load_intent.sql',
  // 064 is the shared neutral activity/support persistence contract. Feature
  // adapters are separate modules, but the real store database must migrate it.
  '064_accessible_coach_support.sql',
  // 066 adds athlete_focus/athlete_goal and 067 adds athlete_sport_profile/block_emphasis,
  // which 076 and 080 rebuild and foreign-key to.
  '066_focus_and_goals.sql',
  '067_sport_and_emphasis.sql',
  // 069 adds resting_hr_daily, which the store writes on every biometrics sync,
  // reads for measured history and empties on reset. It depends only on 001.
  '069_resting_heart_rate.sql',
  // 070 adds session_feel, which the store writes from the completion screen,
  // reads back for it and empties on reset. It depends only on 001.
  '070_session_feel.sql',
  // 071 adds session_skipped_slot and set_load_shown, which the store writes
  // (at finalization and with each logged set) and empties on reset; the
  // completion summary reads the skipped slots (owner ruling 2026-11-03). It depends
  // on 001 and 022.
  '071_beta_recording.sql', '072_question_log.sql', '073_session_slot_replaced_by.sql',
  // 074 rebuilds session_feel and adds session_feel_extra_reason, which the
  // store writes and reads with the answer and empties on reset.
  '074_session_feel_reasons.sql',
  // 075 adds session_plan_slot_planned_count, which the store writes when a swap
  // after logged sets overwrites planned_sets, and empties on reset and discard.
  '075_session_plan_slot_planned_count.sql', '076_sport_taxonomy_expansion.sql', '077_multisport_and_flexibility.sql',
  '078_kinestrike_telemetry.sql', '079_session_slot_swap_cause.sql', '080_sport_peaking_and_lifting_taxonomy.sql', '081_advanced_program_control.sql', '082_profile_ui_description_mode.sql', '083_warmup_presets.sql'];


const db = new DatabaseSync(':memory:');
try { db.prepare('SELECT ln(2.0), sqrt(2.0)').get(); } catch {
  db.function('ln', { deterministic: true }, (x) => (x !== null && x > 0 ? Math.log(x) : null));
  db.function('sqrt', { deterministic: true }, (x) => (x !== null && x >= 0 ? Math.sqrt(x) : null));
}
for (const f of SCHEMA_FILES) {
  db.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
}

const src = readFileSync(join(ROOT, 'apps', 'mobile', 'src', 'state', 'useStore.ts'), 'utf-8');
const statements = [...src.matchAll(/executeSync\(\s*(?:'([^']+)'|`([^`]+)`|"([^"]+)")/g)]
  .map((m) => m[1] ?? m[2] ?? m[3]);
// The store also executes MATERIALIZE_STATE_VECTOR_SQL from @ak/core-db.
statements.push(
  readFileSync(join(SCHEMA_DIR, '004_state_vector_materialize.sql'), 'utf-8')
    .replace(/^--.*$/gm, ''),
);

let fail = 0;
let pass = 0;
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`);
  if (ok) pass += 1; else fail += 1;
};
const phase17Prefixes = Object.fromEntries(db.prepare(`
  SELECT m.name, d.supported_prefixes
  FROM movement m JOIN movement_detail d USING(movement_id)
  WHERE m.name IN ('Dumbbell Bench Press', 'Dumbbell Shoulder Press', 'Pallof Press')
  ORDER BY m.name
`).all().map((row) => [row.name, row.supported_prefixes]));
const exactPhase17Prefixes =
  phase17Prefixes['Dumbbell Bench Press'] === '["DB"]'
  && phase17Prefixes['Dumbbell Shoulder Press'] === '["DB"]'
  && phase17Prefixes['Pallof Press'] === '["Banded"]';
check('store schema chain includes exact 024 equipment-prefix corrections',
  exactPhase17Prefixes,
  JSON.stringify(phase17Prefixes));
console.log(`[store DAO SQL] preparing ${statements.length} statements against live schema`);
for (const sql of statements) {
  const head = sql.replace(/\s+/g, ' ').trim().slice(0, 72);
  try {
    db.prepare(sql);
    console.log(`  PASS  ${head}`);
    pass += 1;
  } catch (e) {
    console.log(`  FAIL  ${head}\n        ${e instanceof Error ? e.message : e}`);
    fail += 1;
  }
}

// --- P2-1: executable profile_load_preference production behavior -----------
// The production helper is compiled before this verifier. These checks invoke
// the exact hydration, upsert, transition, and guarded-save code used by
// useStore against an op-sqlite-shaped adapter over a real node:sqlite DB.
console.log('[profile_load_preference executable behavior]');
{
  const require = createRequire(import.meta.url);
  const production = require(join(ROOT, 'packages', 'core-db', 'test', '.build', 'loadPreferenceStore.js'));
  const inference = require(join(ROOT, 'packages', 'inference', 'test', '.build', 'loadSelection.js'));
  const raw = new DatabaseSync(':memory:');
  try { raw.prepare('SELECT ln(2.0), sqrt(2.0)').get(); } catch {
    raw.function('ln', { deterministic: true }, (x) => (x !== null && x > 0 ? Math.log(x) : null));
    raw.function('sqrt', { deterministic: true }, (x) => (x !== null && x >= 0 ? Math.sqrt(x) : null));
  }
  for (const file of SCHEMA_FILES) raw.exec(readFileSync(join(SCHEMA_DIR, file), 'utf-8'));

  const calls = [];
  const productionDb = {
    executeSync(sql, params) {
      calls.push({ sql, params: params ?? [] });
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: raw.prepare(sql).all(...(params ?? [])) };
      }
      if (params && params.length > 0) raw.prepare(sql).run(...params);
      else raw.exec(sql);
      return { rows: [] };
    },
  };
  const activate = (slotId) => {
    raw.exec('UPDATE profile_slot SET is_active = 0');
    raw.prepare('UPDATE profile_slot SET is_active = 1 WHERE slot_id = ?').run(slotId);
  };

  check('active slot is slot 2 (intermediate)',
    raw.prepare('SELECT slot_id FROM profile_slot WHERE is_active = 1').get()?.slot_id === 2);

  raw.exec('DELETE FROM profile_load_preference WHERE profile_slot_id = 2');
  production.persistLoadPreferenceRow(productionDb, 'manual', true);
  production.persistLoadPreferenceRow(productionDb, 'auto', false);
  const upserted = raw.prepare('SELECT preference, is_explicit FROM profile_load_preference WHERE profile_slot_id = 2').get();
  check('production active-slot upsert inserts then conflict-updates both fields',
    upserted?.preference === 'auto' && upserted?.is_explicit === 0);

  activate(3);
  production.persistLoadPreferenceRow(productionDb, 'auto', true);
  const advancedAuto = production.readActiveLoadPreference(productionDb, 'advanced', inference.defaultLoadPreference);
  check('production hydration preserves persisted advanced auto over manual default',
    advancedAuto.preference === 'auto' && advancedAuto.explicit === true);
  production.persistLoadPreferenceRow(productionDb, 'manual', true);
  const advancedManual = production.readActiveLoadPreference(productionDb, 'advanced', inference.defaultLoadPreference);
  check('production non-beginner manual round-trips as manual',
    advancedManual.preference === 'manual' && advancedManual.explicit === true);

  activate(4);
  raw.exec('DELETE FROM profile_load_preference WHERE profile_slot_id = 4');
  const missingElite = production.readActiveLoadPreference(productionDb, 'elite', inference.defaultLoadPreference);
  check('production missing-row hydration falls back to the elite manual default',
    missingElite.preference === 'manual' && missingElite.explicit === false);
  const malformedElite = production.loadPreferenceFromRow(
    { preference: 'poison', is_explicit: 1 }, 'elite', inference.defaultLoadPreference,
  );
  check('production malformed-row hydration falls back without retaining invalid explicitness',
    malformedElite.preference === 'manual' && malformedElite.explicit === false);

  activate(2);
  production.persistLoadPreferenceRow(productionDb, 'auto', true);
  activate(3);
  production.persistLoadPreferenceRow(productionDb, 'manual', true);
  const switchedAdvanced = production.readActiveLoadPreference(productionDb, 'advanced', inference.defaultLoadPreference);
  activate(2);
  const switchedIntermediate = production.readActiveLoadPreference(productionDb, 'intermediate', inference.defaultLoadPreference);
  check('production hydration is isolated per active profile slot',
    switchedAdvanced.preference === 'manual' && switchedIntermediate.preference === 'auto');

  const explicitDefault = production.planProfileLoadTransition(
    'intermediate', 'advanced', switchedIntermediate, inference.transitionLoadPreference,
  );
  check('explicit same-as-default survives round-trip and non-beginner transition',
    explicitDefault.preference === 'auto' && explicitDefault.explicit === true && explicitDefault.changed === false);
  production.persistLoadPreferenceRow(productionDb, 'auto', false);
  const defaultedIntermediate = production.readActiveLoadPreference(productionDb, 'intermediate', inference.defaultLoadPreference);
  const redefaulted = production.planProfileLoadTransition(
    'intermediate', 'advanced', defaultedIntermediate, inference.transitionLoadPreference,
  );
  check('non-explicit non-beginner transition independently re-defaults',
    redefaulted.preference === 'manual' && redefaulted.explicit === false && redefaulted.changed === true);

  const directStart = calls.length;
  let directCommit = 0;
  const beginnerManual = production.executeDirectLoadPreferenceSave({
    getDb: () => productionDb,
    sessionActive: false,
    trainingAge: 'beginner',
    preference: 'manual',
    commitState: () => { directCommit += 1; },
  });
  check('production direct-save rejects beginner manual without DB or state mutation',
    beginnerManual.ok === false && beginnerManual.error === null
      && calls.length === directStart && directCommit === 0);

  const assertActiveRejection = (label, priorAge, nextAge, current) => {
    const next = production.planProfileLoadTransition(
      priorAge, nextAge, current, inference.transitionLoadPreference,
    );
    let getDbCalls = 0;
    let profileWrites = 0;
    let stateCommits = 0;
    const result = production.executeProfileLoadSave({
      getDb: () => { getDbCalls += 1; return productionDb; },
      sessionActive: true,
      current,
      next,
      persistProfile: () => { profileWrites += 1; },
      commitState: () => { stateCommits += 1; },
    });
    check(label, result.ok === false
      && result.error === production.ACTIVE_LOAD_PREFERENCE_ERROR
      && getDbCalls === 0 && profileWrites === 0 && stateCommits === 0);
  };
  assertActiveRejection(
    'production guard rejects active advanced/manual/explicit -> beginner before all mutations',
    'advanced', 'beginner', { preference: 'manual', explicit: true },
  );
  assertActiveRejection(
    'production guard rejects active beginner/auto/non-explicit -> advanced before all mutations',
    'beginner', 'advanced', { preference: 'auto', explicit: false },
  );

  const unchanged = production.planProfileLoadTransition(
    'intermediate', 'advanced', { preference: 'auto', explicit: true }, inference.transitionLoadPreference,
  );
  const profileRow = () => raw.prepare(
    'SELECT session_duration_cap_min, updated_at_ms, objective, training_age, weekly_frequency, max_sessions_per_day, base_rpe_cap, target_energy_system, progression_methodology, injury_flags, mobility_limits, equipment_inventory FROM athlete_profile WHERE profile_id = 1',
  ).get();
  const prefRow = () => raw.prepare(
    'SELECT preference, is_explicit FROM profile_load_preference WHERE profile_slot_id = 2',
  ).get();
  const profileBefore = profileRow();
  const prefBefore = prefRow();
  check('athlete_profile row 1 exists before the ordinary active-session edit', profileBefore !== undefined);
  const editedProfile = {
    objective: profileBefore.objective,
    training_age: profileBefore.training_age,
    weekly_frequency: profileBefore.weekly_frequency,
    max_sessions_per_day: profileBefore.max_sessions_per_day,
    session_duration_cap_min: profileBefore.session_duration_cap_min === 60 ? 90 : 60,
    base_rpe_cap: profileBefore.base_rpe_cap,
    target_energy_system: profileBefore.target_energy_system,
    progression_methodology: profileBefore.progression_methodology,
    injury_flags: JSON.parse(profileBefore.injury_flags),
    mobility_limits: JSON.parse(profileBefore.mobility_limits),
    equipment_inventory: JSON.parse(profileBefore.equipment_inventory),
  };
  let ordinaryProfileWrites = 0;
  let ordinaryStateCommits = 0;
  const ordinary = production.executeProfileLoadSave({
    getDb: () => productionDb,
    sessionActive: true,
    current: { preference: 'auto', explicit: true },
    next: unchanged,
    persistProfile: (db) => {
      ordinaryProfileWrites += 1;
      production.persistProfileFields(db, editedProfile);
    },
    commitState: () => { ordinaryStateCommits += 1; },
  });
  const profileAfter = profileRow();
  const prefAfter = prefRow();
  check('production guard permits an active-session profile edit when the preference tuple is unchanged',
    ordinary.ok === true && ordinaryProfileWrites === 1 && ordinaryStateCommits === 1);
  check('ordinary active-session edit durably persists the profile row via the production seam',
    profileAfter !== undefined
      && profileAfter.session_duration_cap_min === editedProfile.session_duration_cap_min
      && profileAfter.session_duration_cap_min !== profileBefore.session_duration_cap_min
      && profileAfter.updated_at_ms > profileBefore.updated_at_ms);
  check('ordinary active-session edit leaves the preference row and tuple unchanged',
    prefAfter?.preference === prefBefore?.preference
      && prefAfter?.is_explicit === prefBefore?.is_explicit
      && prefAfter?.preference === 'auto' && prefAfter?.is_explicit === 0);
}

// Wiring tripwires: mutation testing (2026-06-12) proved the layer-3 chain
// could be silently unwired with every gate green. The pure derivation is
// verified in verify:policy [6]; these assert the store actually routes
// through it and guards date rollover.
console.log('[store wiring]');
function need(needle, re) {
  const ok = re.test(src);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  store references ${needle}`);
  if (ok) pass += 1; else fail += 1;
}
need('derivePrescription(', /derivePrescription\(/);
need('rolloverDay', /rolloverDay/);
need('localToday()', /localToday\(\)/);
need('detectFlaws(', /detectFlaws\(/);
need('buildPatternWindow(', /buildPatternWindow\(/);
need('flawReport', /flawReport/);

console.log('[boot readiness contract]');
const bootCommitStart = src.indexOf("      set({\n        oneRepMaxes:");
const bootCommitEnd = src.indexOf('      get().refreshVector();', bootCommitStart);
const bootCommit = bootCommitStart >= 0 && bootCommitEnd > bootCommitStart
  ? src.slice(bootCommitStart, bootCommitEnd)
  : '';
check(
  'boot publishes movements in the same commit that publishes ready status',
  bootCommit.includes("status: 'ready'") && bootCommit.includes('\n        movements,'),
);
const appSrc = readFileSync(join(ROOT, 'apps', 'mobile', 'src', 'App.tsx'), 'utf-8');
check(
  'COACH cannot mount before the store is ready',
  /tab === 'coach' && status === 'ready' && \(\s*<BlockScreen/.test(appSrc),
);

console.log('[onboarding guided-program contract]');
const onboardingStart = src.indexOf('completeOnboarding: (patch, athleteName');
const onboardingEnd = src.indexOf('previewTrainingProgram: (input) => {', onboardingStart);
const onboardingBody = onboardingStart >= 0 && onboardingEnd > onboardingStart
  ? src.slice(onboardingStart, onboardingEnd)
  : '';
const onboardingSave = onboardingBody.indexOf('persistProfileFields(d, merged)');
check(
  'completed questionnaire persists its profile',
  onboardingSave >= 0,
);
check(
  'onboarding commits profile, preference, and explicit-choice metadata in one transaction',
  onboardingBody.includes("d.executeSync('BEGIN')")
    && onboardingBody.includes('persistLoadPreferenceRow(d, pref, prefExplicit)')
    && onboardingBody.includes("d.executeSync('COMMIT')")
    && onboardingBody.includes("d.executeSync('ROLLBACK')"),
);
check(
  'completed questionnaire does not silently generate a LINEAR block',
  !onboardingBody.includes('generateNewBlock'),
);
check(
  'fresh onboarded athletes route into explicit guided program setup',
  appSrc.includes('showProgramSetup') && appSrc.includes('<ProgramSetupScreen'),
);
check(
  'program setup is dismissible, so an archived-program athlete is never stranded',
  appSrc.includes('const showProgramSetup = programSetupPending && !setupDismissed')
    && appSrc.includes('onCancel={() => setSetupDismissed(true)}'),
);

// --- BlockScreen source contracts (ported with the PR #6 remediation) -------
// None of the three bugs below had a gate, which is why they survived. Each
// check pins the FIX, and every anchor is compared by index so that a rename
// yields -1 and fails the check rather than silently matching nothing.
const blockSrc = readFileSync(join(ROOT, 'apps', 'mobile', 'src', 'screens', 'BlockScreen.tsx'), 'utf-8');

const manageGateAt = blockSrc.indexOf('{program == null && (');
const gateCloseAt = blockSrc.indexOf('\n        )}\n', manageGateAt);
const unplannedAt = blockSrc.indexOf('<Disclosure label="Start without a planned session">');
// Anchor on the disclosure element itself: the injury pause card has a button
// with the same label that opens it (#188), and that button sits higher up.
const feelsOffAt = blockSrc.search(/<Disclosure\s+label="Something feels off"/);
check(
  'the ad-hoc session path is never gated behind an active program',
  manageGateAt >= 0
    && gateCloseAt > manageGateAt
    && unplannedAt > gateCloseAt
    && feelsOffAt > unplannedAt,
  `gate=${manageGateAt} close=${gateCloseAt} unplanned=${unplannedAt} feelsOff=${feelsOffAt}`,
);
check(
  'confirming the next block settles on the store result instead of clearing the card outright',
  blockSrc.includes('setContinuationPending(true)')
    && blockSrc.includes('const storeError = useStore((s) => s.error)')
    && blockSrc.includes('styles.errorText}>{continuationError}')
    && !/continueTrainingProgram\(\);\s*\n\s*setNextProgramPreview\(null\);/.test(blockSrc),
);
// hitSlop is NOT an acceptable fix here and the gate says so: React Native
// clips a child's extended touch region to its ancestors' bounds, and these
// markers sit in label-height rows, so the slop was never dispatched. The
// negative clause keeps a future "fix" from regressing to it.
check(
  'both attribution markers reserve a real theme.touch.min box, not a clipped hitSlop',
  (blockSrc.match(/style=\{styles\.attributionTouchTarget\}/g) ?? []).length === 2
    && /attributionTouchTarget:\s*\{[^}]*minWidth:\s*theme\.touch\.min[^}]*minHeight:\s*theme\.touch\.min/.test(blockSrc)
    && !/hitSlop=/.test(blockSrc),
);

const previewProgramStart = src.indexOf('previewTrainingProgram: (input) => {');
const previewProgramEnd = src.indexOf('createTrainingProgram: (input) => {', previewProgramStart);
const previewProgramBody = src.slice(previewProgramStart, previewProgramEnd);
check(
  'program preview session guard lives on the preview action, not onboarding registry failure',
  previewProgramBody.includes('get().session !== null')
    && previewProgramBody.includes('End the active session before previewing program changes.')
    && !onboardingBody.includes('End the active session before previewing program changes.'),
);
check(
  'program preview rejects a preferred movement outside the shared tier/capability boundary',
  previewProgramBody.includes('!permittedForProfile(movement, profile, accessContext)')
    && previewProgramBody.includes('!capabilityAvailable.has(movement.movement_id)')
    && previewProgramBody.includes('accessContextForBlockFocus')
    && previewProgramBody.includes('A preferred movement is teaching-only for this athlete.'),
);

console.log('[planned-session completion contract]');
const completionSql = statements.find((sql) => sql.includes('END AS completion_status')) ?? '';

console.log('[guided goal-program contract]');
const shapeStart = src.indexOf('const trainingProgramShape =');
const shapeEnd = src.indexOf('/** Everything per-athlete', shapeStart);
const shapeBody = src.slice(shapeStart, shapeEnd);
check('date horizon rejects under 4 and over 32 weeks and rounds up to a complete block boundary',
  // The arithmetic lives in @ak/inference normalizeProgramHorizon (behaviour
  // verified in verify:blocks); the store must route through it and, when a
  // program is active, measure from the stable anchor rather than today
  // (master 7bebc15 behaviour preserved through the lineage integration).
  shapeBody.includes('normalizeProgramHorizon(horizonAnchorDate, input.horizon)')
    && previewProgramBody.includes('programHorizonAnchor(activeProgram.plannedEndDate, activeProgram.plannedBlockCount)'),
);
const createStart = src.indexOf('createTrainingProgram: (input) => {');
const createEnd = src.indexOf('rolloverDay: () => {', createStart);
const createBody = src.slice(createStart, createEnd);
check('program creation refuses active sessions, an existing block and any program that has not finished',
  createBody.includes('get().session !== null')
    && createBody.includes("get().block !== null || (previous !== null && previous.status !== 'review_due')")
    && createBody.includes('const previous = get().program;'),
);
const generatorStart = src.indexOf('generateNewBlock: (schemaType =');
const generatorEnd = src.indexOf('refreshBlock:', generatorStart);
const generatorBody = src.slice(generatorStart, generatorEnd);
check('program creation is transactional and calls the SHARED programTx helpers',
  generatorBody.includes("d.executeSync('BEGIN')")
    && generatorBody.includes('insertTrainingProgram(d, {')
    && generatorBody.includes('linkTrainingBlockProgram(d, blockId, programId,')
    && generatorBody.includes('archiveActiveTrainingBlock(d)')
    && generatorBody.includes("d.executeSync('COMMIT')"),
);
{
  // Owner ruling 2026-12-27: the finished program is archived with the new one
  // or not at all, and only where a new program is being created.
  const begin = generatorBody.indexOf("d.executeSync('BEGIN')");
  const creating = generatorBody.indexOf('if (programDraft !== null) {', begin);
  const archive = generatorBody.indexOf('archiveFinishedTrainingProgram(d, ', begin);
  const insert = generatorBody.indexOf('insertTrainingProgram(d, {', begin);
  check('a finished program is archived inside the transaction that inserts the new one, just before it',
    begin !== -1 && begin < creating && creating < archive && archive < insert
      && (src.match(/archiveFinishedTrainingProgram\(d, /g) ?? []).length === 1);
}
const updateStart = src.indexOf('updateProgramPreferences: (input) => {');
const updateEnd = src.indexOf('previewNextProgramBlock:', updateStart);
const updateBody = src.slice(updateStart, updateEnd);
check('future preference edits never write current or historical block tables',
  !/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(training_block|block_meta|planned_session|planned_slot)\b/i.test(updateBody),
);
check('program continuation is confirmation-only and refuses an active session',
  src.includes('previewNextProgramBlock: () =>')
    && src.includes('continueTrainingProgram: () =>')
    && src.includes('End the active session before continuing the program.'),
);

console.log('[guided program macro ownership contract]');
check('program-owned macro index is used in BOTH preview and committed generation',
  src.includes('programMacroIndex(activeProgram.startingMacroBlockIndex, activeProgram.currentSequenceIndex + 1)')
    && src.includes('programMacroIndex(pendingProgramContinuation.startingMacroBlockIndex, pendingProgramContinuation.sequenceIndex)'),
);
check('continuation carries the program anchor, never re-reads the global cycle',
  src.includes('startingMacroBlockIndex: current.startingMacroBlockIndex')
    && src.includes("pendingProgramContinuation.startingMacroBlockIndex"),
);
check('standalone block generation still advances the athlete global cycle',
  src.includes('nextMacroPosition(d).macroBlockIndex'),
);
// R3 (REVIEW_BOUNDARY, ratified 2026-08-22): the selected date sets the review
// horizon and block COUNT. It confers NO peak authority, so no macro position may
// be derived from it. Dedicated competition preparation is deferred; a future
// implementation needs its own ratification, not a quiet reintroduction here.
check('no macro position is derived from the selected date (REVIEW_BOUNDARY)',
  !src.includes('datedProgramMacroAnchor'));
check('dated and undated programs both take the athlete rotation position',
  [...src.matchAll(/nextMacroPosition\(d\)\.macroBlockIndex/g)].length >= 2,
  `${[...src.matchAll(/nextMacroPosition\(d\)\.macroBlockIndex/g)].length} rotation sites`);
check('the persisted program anchor comes from the generated plan, not the date',
  src.includes('startingMacroBlockIndex: plan.macroBlockIndex'));

// --- RR-02 (058): the suspending state, ratified 2026-08-27 ------------------
// TRAINING_PROGRESSION_LAYERS.md 4.1 ratified that rehab SUSPENDS rather than
// consuming an L3 position. These are source tripwires, not behaviour tests:
// they pin the shape that makes the freeze impossible to lose silently.
check('nextMacroPosition consults the open suspension BEFORE advancing',
  /const nextMacroPosition[\s\S]{0,900}?openSuspension\(d\)[\s\S]{0,1200}?ORDER BY bm\.block_id DESC/.test(src));
// S6(b) 2026-08-29: the fall-through read must EXCLUDE blocks generated during
// an episode, or a suspension block consumes the very position the athlete is
// meant to resume at. Pinned because losing this clause is silent.
check('the macro fall-through excludes blocks attributed to a suspension episode',
  /FROM block_meta bm[\s\S]{0,300}?NOT EXISTS[\s\S]{0,200}?block_suspension_origin/.test(src));
// Scoped to SQL-bearing lines: the identifier legitimately appears in prose
// explaining that it is DERIVED. What must never exist is a COLUMN by that name.
const sqlBearingLines = src.split('\n').filter((l) => /SELECT|INSERT|UPDATE|CREATE/i.test(l));
check('is_suspended is DERIVED from an open episode, never stored as a column',
  src.includes('WHERE ended_at_ms IS NULL')
  && !sqlBearingLines.some((l) => l.includes('is_suspended')));
check('the frozen macro index is what a suspended athlete resumes at',
  src.includes('frozen_macro_index'));
check('an episode is opened only with an explicit reason and timestamp',
  src.includes('beginSuspension: (reason, atMs)')
  && src.includes('endSuspension: (atMs)'));
check('opening a second episode is refused in the store, not only in SQL',
  /beginSuspension[\s\S]{0,400}?openSuspension\(d\) !== null[\s\S]{0,200}?throw new Error/.test(src));
// The app is a coach in the athlete's pocket: suspension freezes PROGRESSION,
// never training. Nothing in the suspension path may reach dose.
check('suspension carries no dose modifier of its own',
  !/suspension[\s\S]{0,600}?(dLoad|dRpe|dSet|multiplier|deload)/i.test(
    src.slice(src.indexOf('beginSuspension: (reason, atMs)'),
              src.indexOf('beginSuspension: (reason, atMs)') + 1400)));
// Decision of 2026-10-13 (docs/decisions/SUSPENSION_RPE_RAISE_2026-10-13.md),
// the one recorded exception to the check above. It lives at block GENERATION,
// not in the suspension path, which is why that check neither covers nor
// forbids it: a block generated while an episode is open is denied the
// autopilot's positive RPE grant, because it consumes no macro position and
// the per-position ceiling would not count it. Pinned here: the store reads
// the suspension before it generates, hands exactly that to the generator,
// names nothing else from the suspension in the call, and commits under the
// same episode it generated under.
{
  const genStart = src.indexOf('const suspensionBeforeGeneration = openSuspension(d);');
  const genCall = src.indexOf('const plan = generateBlock({', genStart);
  const genEnd = src.indexOf('});', genCall);
  check('block generation reads the suspension once, before the generator runs',
    genStart > 0 && genCall > genStart && genCall - genStart < 120
      && src.split('const suspensionBeforeGeneration = openSuspension(d);').length === 2);
  const call = src.slice(genCall, genEnd);
  check('the generator is told whether a raise is permitted, from that read and nothing else',
    /autopilotRpeRaisePermitted: suspensionBeforeGeneration === null,/.test(call)
      && call.split('suspension').length === 2 && call.split('Suspension').length === 1, call.match(/[sS]uspension\w*/g)?.join(','));
  check('the suspension reaches the generator as that one permission: no dose value is derived from it at generation',
    !/suspensionBeforeGeneration[\s\S]{0,200}?(dLoad|dRpe|dSet|multiplier|deload|rpe_cap|load_modifier)/i.test(src.slice(genStart, genEnd)));
  // A program preview is generated WITHOUT a flaw report, so it carries no autopilot correction at all, raised or
  // cut, in or out of a suspension. That is why the permission is not passed there. If a preview ever takes a
  // flaw report, it must take the permission with it, and this check is the reminder.
  const previewStart = src.indexOf('previewTrainingProgram: (input) => {');
  const previewCall = src.indexOf('generateBlock({', previewStart);
  const previewCallEnd = src.indexOf('});', previewCall);
  check('a program preview is generated without a flaw report, so it can show no autopilot raise',
    previewStart > 0 && previewCall > previewStart && previewCall < genStart
      && !/flawReport/.test(src.slice(previewCall, previewCallEnd))
      && src.split('flawReport,').length === 2);
  check('the block is committed under the same episode it was generated under, or not at all',
    /const openAtGeneration = openSuspension\(d\);[\s\S]{0,400}?\(openAtGeneration\?\.episode_id \?\? null\) !== \(suspensionBeforeGeneration\?\.episode_id \?\? null\)[\s\S]{0,80}?throw new Error/.test(src));
}
// Scoped to the suspension implementation: 'expired' appears in unrelated prose
// about block expiry elsewhere in this file, and a whole-file match is noise.
const SUSP_ANCHOR = 'beginSuspension: (reason, atMs)';
const suspensionSlice = src.slice(src.indexOf(SUSP_ANCHOR), src.indexOf(SUSP_ANCHOR) + 1400);
check('no auto-expiry: nothing closes an episode on elapsed time',
  suspensionSlice.length > 0
  && !/autoResume|expire|setTimeout|setInterval/i.test(suspensionSlice));
check('the episode timestamp is supplied by the caller, never read from a clock',
  !/Date\.now|new Date/.test(suspensionSlice));

check(
  'planned completion is joined through exact session_origin provenance and immutable session_outcome',
  completionSql.includes('so.source_planned_session_id = ps.planned_session_id')
    && completionSql.includes('JOIN session_outcome outcome ON outcome.session_id = so.session_id'),
);
check(
  'planned completion never uses same-date sets as a proxy',
  completionSql.length > 0
    && !completionSql.includes('set_record')
    && !completionSql.includes('s.session_date = ps.session_date'),

);
console.log('[session rest override store contract]');
const restOverrideStart = src.indexOf('setRunnerRestOverride: (seconds) => {');
const restOverrideEnd = src.indexOf('runnerThumbsDown: () => {', restOverrideStart);
const restOverrideBody = restOverrideStart >= 0 && restOverrideEnd > restOverrideStart
  ? src.slice(restOverrideStart, restOverrideEnd)
  : '';
check(
  'rest override advances the pure runner and persists the resulting checkpoint transactionally',
  restOverrideBody.includes("kind: 'SET_REST_OVERRIDE'")
    && restOverrideBody.includes("d.executeSync('BEGIN')")
    && restOverrideBody.includes('persistRunnerCheckpoint(')
    && restOverrideBody.includes("d.executeSync('COMMIT')"),
);

// --- [Phase 13 Step 4] autopilot projection SQL: EXECUTED against seeded rows ----
// PREPARE only proves columns/syntax; the ΔE join + reciprocal attenuation are the
// signal the whole autopilot consumes, so run the EXACT store SQL on known data.
const a = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`);
  if (ok) pass += 1; else fail += 1;
};
console.log('[autopilot projection — executed against seeded rows]');
const setAggSql = statements.find((s) => s.includes('sum_attenuation'));
const niggleWinSql = statements.find((s) => /SELECT region, severity, reported_at_ms\s+FROM niggle/.test(s));
const maxNigSql = statements.find((s) => /MAX\(severity\)[\s\S]*FROM niggle WHERE reported_at_ms >= \?/.test(s));
a('store exposes the set-aggregate, niggle-window, and max-niggle SQL literals',
  Boolean(setAggSql) && Boolean(niggleWinSql) && Boolean(maxNigSql));
if (setAggSql && niggleWinSql && maxNigSql) {
  db.exec('BEGIN');
  db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (901,'AP Test Squat','squat',1)");
  db.exec("INSERT INTO training_block (block_id,start_date,objective,created_at_ms) VALUES (901,'2026-06-01','strength',0)");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (901,901,1,1,'lower','accumulation','2026-06-10')");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (901,901,1,901,4,5,8.0)");
  db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (901,'2026-06-10',0)");
  db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (901,901,901,1,5,100,9.0,0)");
  db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (902,901,901,2,5,100,8.0,0)");
  // effective 80 / base 100 → ratio 0.8 → 1/max(1,0.8)=1.0 ; effective 120 → 1/1.2≈0.8333
  db.exec("INSERT INTO set_prefix (set_id,applied_prefixes,cns_load_modifier,stability_requirement_modifier,difficulty_modifier,effective_load_kg) VALUES (901,'[\"KB\"]',1.0,1.0,1.0,80.0)");
  db.exec("INSERT INTO set_prefix (set_id,applied_prefixes,cns_load_modifier,stability_requirement_modifier,difficulty_modifier,effective_load_kg) VALUES (902,'[]',1.0,1.0,1.0,120.0)");
  // Provenance snapshots (022): each set's target RPE pinned at log time.
  db.exec("INSERT INTO set_target (set_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (901,'planned',8.0,901,0)");
  db.exec("INSERT INTO set_target (set_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (902,'planned',8.0,901,0)");
  const rows = db.prepare(setAggSql).all('2026-06-01', '2026-06-15');
  const sq = rows.find((r) => r.pattern === 'squat');
  a('set-aggregate returns ONE (date,pattern) row for the seeded squat sets',
    rows.length === 1 && Boolean(sq) && Number(sq.set_count) === 2);
  a('ΔE via set_target snapshot: sum_delta_rpe=(9−8)+(8−8)=1.0, delta_count=2',
    Boolean(sq) && Number(sq.sum_delta_rpe) === 1.0 && Number(sq.delta_count) === 2, sq && `${sq.sum_delta_rpe}/${sq.delta_count}`);
  a('reciprocal attenuation: 1/max(1,0.8)=1.0 + 1/max(1,1.2)=0.8333 → 1.8333',
    Boolean(sq) && Math.abs(Number(sq.sum_attenuation) - (1.0 + 1 / 1.2)) < 1e-9, sq && String(sq.sum_attenuation));
  // a set with NO set_prefix coalesces to base load → attenuation 1.0; and a set
  // with no prescribed target contributes to set_count but NOT to delta_count.
  db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (902,'2026-06-11',0)");
  db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (903,902,901,1,5,100,7.0,0)");
  const sq2 = db.prepare(setAggSql).all('2026-06-11', '2026-06-11').find((r) => r.pattern === 'squat');
  a('no-set_prefix set coalesces to base load → attenuation 1.0', Boolean(sq2) && Math.abs(Number(sq2.sum_attenuation) - 1.0) < 1e-9, sq2 && String(sq2.sum_attenuation));
  a('ΔE excludes a set with no prescribed target (delta_count 0 on un-planned day)', Boolean(sq2) && Number(sq2.delta_count) === 0, sq2 && String(sq2.delta_count));
  db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (903,'2026-06-12',0)");
  db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (904,903,901,1,5,100,NULL,0)");
  db.exec("INSERT INTO set_target (set_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (904,'planned',8.0,901,0)");
  const sqNullRpe = db.prepare(setAggSql).all('2026-06-12', '2026-06-12').find((r) => r.pattern === 'squat');
  a('delta-RPE excludes unanswered actual RPE even when its frozen target exists',
    Boolean(sqNullRpe) && Number(sqNullRpe.set_count) === 1
      && Number(sqNullRpe.delta_count) === 0 && Number(sqNullRpe.sum_delta_rpe) === 0,
    sqNullRpe && `${sqNullRpe.set_count}/${sqNullRpe.delta_count}/${sqNullRpe.sum_delta_rpe}`);
  // PROVENANCE (022): an overlapping ARCHIVED plan with a LOWER target must NOT
  // corrupt ΔE. The set_target snapshot pins each set at log time; the old
  // MIN(target_rpe)-by-(date,movement) join (no status filter) would have used
  // 6.0 -> a false +3.0 deficit. The snapshot keeps ΔE at (9-8)+(8-8)=1.0.
  db.exec("INSERT INTO training_block (block_id,start_date,objective,created_at_ms,status) VALUES (801,'2026-05-01','strength',0,'archived')");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (801,801,1,1,'lower','accumulation','2026-06-10')");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (801,801,1,901,4,5,6.0)");
  const sqOv = db.prepare(setAggSql).all('2026-06-10', '2026-06-10').find((r) => r.pattern === 'squat');
  a('provenance: overlapping archived plan (target 6.0) does NOT corrupt ΔE — snapshot pins 8.0, sum_delta stays 1.0',
    Boolean(sqOv) && Number(sqOv.sum_delta_rpe) === 1.0 && Number(sqOv.delta_count) === 2, sqOv && `${sqOv.sum_delta_rpe}/${sqOv.delta_count}`);
  // niggle ms-window + max-severity (date bucketing itself is done in local JS).
  db.exec("INSERT INTO niggle (id,region,severity,reported_at_ms) VALUES ('apn1','knee',6,5000)");
  const nrows = db.prepare(niggleWinSql).all(0);
  a('niggle window select returns the seeded niggle by ms bound', nrows.length === 1 && nrows[0].region === 'knee' && Number(nrows[0].severity) === 6);
  a('max-niggle select returns the severity at/after the ms bound', Number(db.prepare(maxNigSql).all(0)[0].s) === 6);
  a('max-niggle select returns 0 when the bound is after the niggle (no false halt)', Number(db.prepare(maxNigSql).all(9999)[0].s) === 0);
  db.exec('ROLLBACK');
}

// --- planned-slot autopilot attribution hydration ---------------------------
console.log('[autopilot attribution hydration]');
const slotHydrationSql = statements.find((sql) =>
  sql.includes('SELECT sl.slot_index') && sql.includes('planned_slot_autopilot'),
);
const attributionInsertSql = statements.find((sql) =>
  sql.includes('INSERT INTO planned_slot_autopilot'),
);
a('store exposes the planned-slot attribution hydration SQL', Boolean(slotHydrationSql));
a('store exposes the planned-slot attribution persistence SQL', Boolean(attributionInsertSql));
if (slotHydrationSql && attributionInsertSql) {
  db.exec('BEGIN');
  db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (930,'Attribution Squat','squat',1),(931,'Untouched Press','push_h',1)");
  db.exec("INSERT INTO training_block (block_id,start_date,objective,created_at_ms) VALUES (930, '2030-03-01','strength',0)");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (930,930,1,1,'lower','accumulation','2030-03-01')");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (930,930,1,930,3,5,7.5),(931,930,2,931,3,5,7.5)");
  db.prepare(attributionInsertSql).run(930, -0.5, -1, 'eased');
  const hydratedSlots = db.prepare(slotHydrationSql).all(930);
  a('store hydration round-trips one delta and leaves an untouched slot absent',
    hydratedSlots.length === 2
      && Number(hydratedSlots[0].autopilot_rpe_delta) === -0.5
      && Number(hydratedSlots[0].autopilot_set_delta) === -1
      && hydratedSlots[0].autopilot_reason === 'eased'
      && hydratedSlots[1].autopilot_rpe_delta === null
      && hydratedSlots[1].autopilot_set_delta === null
      && hydratedSlots[1].autopilot_reason === null,
    JSON.stringify(hydratedSlots));
  db.exec('ROLLBACK');
}

// --- [Phase 13 Step 4] immutability + bounded-read source invariants -------------
console.log('[autopilot wiring invariants]');
const stripComments = (s) => s.replace(/\/\/[^\n]*/g, '');
// Anchor on the IMPLEMENTATION (it has a default param) — not the interface decl.
// Issue 149 moved the generator-input block out of generateNewBlock into
// generateBlockFromStoredState (shared with the single-day rebuild). The same
// invariants apply to that code, so its text is appended to the body under test.
const gnbRaw = (() => {
  const i = src.indexOf('generateNewBlock: (schemaType ='); const j = src.indexOf('refreshBlock:', i);
  const own = i >= 0 && j > i ? src.slice(i, j) : '';
  const h0 = src.indexOf('const generateBlockFromStoredState = (args: {');
  const h1 = src.indexOf('const plannedSessionStarted = (', h0);
  return own + (h0 >= 0 && h1 > h0 ? src.slice(h0, h1) : '');
})();
const gnb = stripComments(gnbRaw);
a('generateNewBlock body located', gnb.length > 0);
a('IMMUTABILITY: generateNewBlock writes NO past/raw table (session/set_record/set_prefix/mech_daily/niggle/state_vector)',
  !/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(session|set_record|set_prefix|set_target|mech_daily|niggle|state_vector)\b/i.test(gnb));
a('the ONLY write targets are forward plan/program tables plus weekly frequency',
  [...gnb.matchAll(/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)]
    .every((m) => ['training_block', 'block_meta', 'planned_session', 'planned_slot', 'planned_slot_target',
      'training_program', 'training_program_day', 'training_program_movement_preference',
      'training_block_program', 'planned_slot_autopilot', 'athlete_profile',
      // 059, both forward-plan side-cars: the suspension attribution for the
      // block being minted, and this plan's prospective per-slot load intent.
      'block_suspension_origin', 'planned_slot_load_intent',
      // 078 forward-plan side-cars for extended foci and athlete Customize provenance.
      'planned_session_focus_ext', 'planned_slot_athlete_override'].includes(m[1])));
const hyd = stripComments((() => { const i = gnbRaw.indexOf('autopilot hydration'); const j = gnbRaw.indexOf('generateBlock({'); return i >= 0 && j > i ? gnbRaw.slice(i, j) : ''; })());
a('n+1-free: a SINGLE grouped per-(date,pattern) set-aggregate read', (hyd.match(/GROUP BY s\.session_date, m\.pattern/g) || []).length === 1);
a('bounded: the hydration issues a fixed, small number of reads (≤ 4 executeSync)', (() => { const n = (hyd.match(/executeSync/g) || []).length; return n >= 1 && n <= 4; })());
a('bounded: the set-aggregate carries a session_date window predicate', /WHERE s\.session_date >= \? AND s\.session_date <= \?/.test(hyd));
a('no executeSync inside a for/map/forEach in the hydration (n+1 guard)', !/(for\s*\(|\.forEach\s*\(|\.map\s*\()[^;{]*executeSync/.test(hyd));

// --- [Work Order C] Next Block Panel read-only store invariants ----------------
console.log('[Work Order C — Changed in this block panel store invariants - the active block applied rows]');
const getAdjustmentsRaw = (() => {
  const i = src.indexOf('getPendingAutopilotAdjustments: (): PendingAutopilotAdjustment[]');
  const j = src.indexOf('\n  },', i);
  return i >= 0 && j > i ? src.slice(i, j) : '';
})();
const getAdjustmentsBody = stripComments(getAdjustmentsRaw);
a('getPendingAutopilotAdjustments body located', getAdjustmentsBody.length > 0);
a('NULL-DB GUARD: getPendingAutopilotAdjustments returns [] when database is null / unbooted',
  /if\s*\(\s*db\s*===\s*null\s*\)\s*return\s*\[\s*\];/.test(getAdjustmentsBody));
a('READ-ONLY: getPendingAutopilotAdjustments contains NO INSERT, UPDATE, or DELETE statements',
  !/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b/i.test(getAdjustmentsBody));

const adjustmentsQuerySql = statements.find((sql) =>
  sql.includes('FROM planned_slot_autopilot') && sql.includes('JOIN movement') && sql.includes("WHERE tb.status = 'active'"),
);
a('store exposes the active block applied autopilot adjustments query SQL', Boolean(adjustmentsQuerySql));
a('refreshBlock stores pendingAutopilotAdjustments in store state',
  /pendingAutopilotAdjustments\s*=\s*get\(\)\.getPendingAutopilotAdjustments\(\)/.test(src));
if (adjustmentsQuerySql) {
  db.exec('BEGIN');
  db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (940,'Overhead Barbell Press','push_v',1),(941,'Barbell Deadlift','hinge',1)");
  db.exec("INSERT INTO training_block (block_id,start_date,objective,status,created_at_ms) VALUES (940, '2030-04-01','strength','active',0)");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (940,940,1,1,'upper','accumulation','2030-04-01'),(941,940,1,2,'lower','accumulation','2030-04-02')");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (940,940,1,940,3,5,7.5),(941,941,1,941,3,5,7.5)");
  db.exec("INSERT INTO planned_slot_autopilot (planned_slot_id,rpe_delta,set_delta,reason) VALUES (940,-0.5,-1,'eased'),(941,0.5,1,'raised')");
  const adjustmentsRows = db.prepare(adjustmentsQuerySql).all();
  a('getPendingAutopilotAdjustments returns exactly the seeded rows with byte-identical reason',
    adjustmentsRows.length === 2
      && adjustmentsRows[0].planned_slot_id === 940
      && adjustmentsRows[0].movement_name === 'Overhead Barbell Press'
      && adjustmentsRows[0].reason === 'eased'
      && adjustmentsRows[1].planned_slot_id === 941
      && adjustmentsRows[1].movement_name === 'Barbell Deadlift'
      && adjustmentsRows[1].reason === 'raised',
    JSON.stringify(adjustmentsRows));
  db.exec('ROLLBACK');

  // A time-mode movement with a time policy keeps the policy's set count at
  // commit (defaultSetsForTarget), so a set-only attribution row for it was
  // never applied and must not be listed as a change in this block.
  db.exec('BEGIN');
  db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (950,'Timed Hold A','carry',0),(951,'Timed Hold B','carry',0),(952,'Timed No Policy','carry',0),(953,'Plain Row','pull_h',1)");
  db.exec("INSERT INTO movement_logging_mode (movement_id,mode) VALUES (950,'time'),(951,'time'),(952,'time')");
  db.exec("INSERT INTO movement_time_policy (movement_id,default_sets,target_seconds) VALUES (950,3,30),(951,3,30)");
  db.exec("INSERT INTO training_block (block_id,start_date,objective,status,created_at_ms) VALUES (950, '2030-05-01','strength','active',0)");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (950,950,1,1,'full','accumulation','2030-05-01')");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (950,950,1,950,3,30,7.0),(951,950,2,951,3,30,6.5),(952,950,3,952,2,30,7.0),(953,950,4,953,2,8,7.0)");
  db.exec("INSERT INTO planned_slot_autopilot (planned_slot_id,rpe_delta,set_delta,reason) VALUES (950,0,-1,'eased'),(951,-0.5,-1,'eased'),(952,0,-1,'eased'),(953,0,-1,'eased')");
  const timedRows = db.prepare(adjustmentsQuerySql).all();
  const timedIds = timedRows.map((r) => r.planned_slot_id);
  a('getPendingAutopilotAdjustments leaves out a set-only row for a time-policy movement, keeps its RPE row, a timed movement with no policy, and a reps movement',
    JSON.stringify(timedIds) === JSON.stringify([951, 952, 953]),
    JSON.stringify(timedIds));
  // The kept RPE row for a time-policy movement reports no set change: the
  // block holds the policy's set count. Other rows report the stored delta.
  const appliedSets = timedRows.map((r) => [r.planned_slot_id, r.rpe_delta, r.applied_set_delta]);
  a('getPendingAutopilotAdjustments reports a set change of 0 for a time-policy movement and the stored set change otherwise',
    JSON.stringify(appliedSets) === JSON.stringify([[951, -0.5, 0], [952, 0, -1], [953, 0, -1]]),
    JSON.stringify(appliedSets));
  db.exec('ROLLBACK');
}

// --- Calibration Policy v1 store invariants -------------------------------------
console.log('[Calibration Policy v1 store invariants]');
a('source tripwire: "recentAcwr" does not appear in useStore.ts', !src.includes('recentAcwr'));
a('boot rematerialization loop window is exactly 14 days', /demoDates\(localToday\(\),\s*14\)/.test(src));

// --- R4: every load-preference writer shares ONE fail-closed policy -------------
console.log('[R4 load-preference write policy]');
{
  // Anchor on the IMPLEMENTATION (it has destructured params) — not the
  // interface declaration, which appears first in the file.
  const onboardingBody = stripComments((() => {
    const i = src.indexOf('completeOnboarding: (patch, athleteName, loadPreference');
    return i < 0 ? '' : src.slice(i, src.indexOf('\n  },', i));
  })());
  a('completeOnboarding body located', onboardingBody.length > 0);
  a('completeOnboarding consults the shared refusal policy before writing',
    onboardingBody.includes('loadPreferenceWriteRefusal('));
  a('completeOnboarding refuses BEFORE opening its transaction (no partial write)',
    onboardingBody.indexOf('loadPreferenceWriteRefusal(') <
      onboardingBody.indexOf("d.executeSync('BEGIN')"));
  a('the refusal is keyed on an active session',
    /loadPreferenceWriteRefusal\(\{\s*sessionActive: get\(\)\.session !== null/.test(onboardingBody));
  // Both writers must resolve the SAME policy; a second inline guard would drift.
  a('exactly the two known writers reach persistLoadPreferenceRow',
    [...src.matchAll(/persistLoadPreferenceRow\(/g)].length === 1,
    `${[...src.matchAll(/persistLoadPreferenceRow\(/g)].length} direct call(s) in useStore`);
}

// --- e1RM store surface: REMOVED (R10 + R5) --------------------------------------
// getMovementE1rmSeries loaded every historical set for a movement with no LIMIT and
// no date predicate, then allocated a Map, an array and a sort over that result —
// an allocation scaling with history, which the ratified memory ceiling forbids (512 MiB
// hard, 450,000,000 B preferred target — see tools/memory-audit/budget.json). It had no
// runtime consumer, so the surface was withdrawn rather than bounded with an
// unratified window. The pure derivation in packages/inference/src/e1rm.ts remains
// and is still gated in verify_blocks.mjs [8b].
// DEFERRED with it (not fixed): R5's imported-set inclusion and missing/partial
// coverage metadata. Re-landing this surface requires a ratified history window,
// source-scoped session/set keys (native and imported ids can collide) and explicit
// provenance — see docs/decisions/TRAINING_PROGRESSION_LAYERS.md.
a('the unbounded e1RM store getter is not reintroduced without a ratified window',
  !src.includes('getMovementE1rmSeries'));

// --- resetTrainingData: EXECUTE the store's wipe on seeded data -----------------
// Proves the reset clears ALL history (so the demo can re-load) while KEEPING the
// athlete_profile + movement library (the user's settings survive).
// --- OW-011: 057 is in the chain, and it is actually ENFORCING ------------------
// Adding the file to SCHEMA_FILES would be cosmetic if nothing proved the
// triggers are live. The store writes block_meta on every generated block, so
// this verifier must reject the exact phase/index drift the device rejects.
{
  const phaseOf = (i) => (i <= 2 ? 'gpp' : i <= 4 ? 'hypertrophy' : i <= 6 ? 'volume' : 'peak');
  const refusedHere = (sql) => { try { db.exec(sql); return false; } catch { return true; } };
  db.exec("INSERT INTO training_block (block_id, start_date, objective, weeks, status, created_at_ms) VALUES (911, '2030-06-01', 'strength', 4, 'archived', 1)");
  a('057 in chain: a matched block_meta pair is accepted',
    !refusedHere(`INSERT INTO block_meta (block_id, macro_block_index, macro_phase, schema_type, peak_shifted) VALUES (911, 3, '${phaseOf(3)}', 'WAVE', 0)`));
  // The captured field row was (macro_block_index=3, macro_phase='volume'); the
  // production mapping requires index 3 -> hypertrophy.
  db.exec("INSERT INTO training_block (block_id, start_date, objective, weeks, status, created_at_ms) VALUES (912, '2030-06-01', 'strength', 4, 'archived', 1)");
  a('057 in chain: the captured drift (index 3, volume) is REFUSED on insert',
    refusedHere("INSERT INTO block_meta (block_id, macro_block_index, macro_phase, schema_type, peak_shifted) VALUES (912, 3, 'volume', 'WAVE', 0)"));
  a('057 in chain: drifting an existing row by UPDATE is REFUSED',
    refusedHere("UPDATE block_meta SET macro_phase = 'volume' WHERE block_id = 911"));
  db.exec('DELETE FROM block_meta WHERE block_id IN (911, 912)');
  db.exec('DELETE FROM training_block WHERE block_id IN (911, 912)');
}

console.log('[resetTrainingData — executed against seeded rows]');
const resetBody = (() => {
  const i = src.indexOf('resetTrainingData: () => {');
  // R8 §2.2 gave loadDemoAthlete an explicit return type
  // ((): DemoLoadResult => {...}); match it with or without the annotation.
  const j = src.indexOf("loadDemoAthlete: (", i);
  return i >= 0 && j > i ? src.slice(i, j) : '';
})();
const resetTables = [...resetBody.matchAll(/DELETE FROM (\w+)'/g)].map((m) => m[1]);
a('resetTrainingData body found with its unconditional DELETEs', resetTables.length >= 15, `${resetTables.length} tables`);
a('reset NEVER clears athlete_profile / movement / profile_slot (settings survive)',
  !['athlete_profile', 'movement', 'movement_detail', 'movement_preference', 'profile_slot'].some((t) => resetTables.includes(t)));
a('reset NEVER clears the load preference (035), UI preferences (023/082), or warm-up/grip/conditioning presets (083) — profile settings survive',
  !['profile_load_preference', 'profile_ui_preference', 'profile_ui_description_preference', 'warmup_preset', 'warmup_preset_item', 'warmup_session_type_assignment', 'athlete_movement_grip_stance', 'athlete_conditioning_preference'].some((t) => resetTables.includes(t)));
a('reset explicitly clears planned_session_warmup_override before planned_session',
  resetTables.includes('planned_session_warmup_override')
    && resetTables.indexOf('planned_session_warmup_override') < resetTables.indexOf('planned_session'));
a('reset explicitly clears both immutable Phase 18 side-cars',
  ['set_dose_target', 'session_outcome'].every((table) => resetTables.includes(table)));
a('reset explicitly clears the autopilot attribution side-car',
  resetTables.includes('planned_slot_autopilot'));
// 074 (issue #220): the newer session-feel reasons are cleared with the answers.
a('reset explicitly clears session_feel and its 074 side-car session_feel_extra_reason',
  ['session_feel', 'session_feel_extra_reason'].every((table) => resetTables.includes(table)));
// 075 (issue #144): the planned count kept beside a swapped slot is cleared with the slots.
a('reset explicitly clears session_plan_slot_planned_count before session_plan_slot',
  resetTables.includes('session_plan_slot_planned_count')
    && resetTables.indexOf('session_plan_slot_planned_count') < resetTables.indexOf('session_plan_slot'));
a('reset explicitly clears frozen legacy-role snapshots before their planned slots',
  resetTables.includes('planned_slot_legacy_role_allowance')
    && resetTables.indexOf('planned_slot_legacy_role_allowance') < resetTables.indexOf('planned_slot'));
a('reset removes each immutable side-car only after its parent',
  resetTables.indexOf('set_record') >= 0
    && resetTables.indexOf('set_dose_target') > resetTables.indexOf('set_record')
    && resetTables.indexOf('session') >= 0
    && resetTables.indexOf('session_outcome') > resetTables.indexOf('session'));
// 062 applies the same rule to the 059 side-cars, and here it is enforced by
// the database rather than by convention: both are undeletable while a parent
// survives, so naming either one before training_program / training_block
// aborts the reset instead of wiping live suspension attribution. With FKs ON
// the parent cascades have already emptied them and these two statements are
// no-ops; they exist for the FK-OFF path, where a surviving
// block_suspension_origin row would attribute a BRAND NEW post-reset block
// (training_block reuses rowids once emptied) and hide it from
// nextMacroPosition for good.
a('reset clears all three 059 side-cars',
  ['suspension_episode_program', 'block_suspension_origin', 'planned_slot_load_intent']
    .every((t) => resetTables.includes(t)),
  resetTables.filter((t) => t.startsWith('suspension_') || t.startsWith('block_susp') || t === 'planned_slot_load_intent').join(',') || 'none named');
// planned_slot_id is INTEGER PRIMARY KEY with no AUTOINCREMENT, so ids are
// REUSED once planned_slot is emptied. An intent row orphaned by an FK-OFF reset
// would re-attach a declared implement to a brand new slot the athlete never
// chose it for. Deleted with the other planned_slot children, before the parent.
a('reset clears the L1(a) load intent before its planned_slot parent',
  resetTables.indexOf('planned_slot_load_intent') >= 0
    && resetTables.indexOf('planned_slot') >= 0
    && resetTables.indexOf('planned_slot_load_intent') < resetTables.indexOf('planned_slot'));
a('reset clears the 059 side-cars only AFTER training_program and training_block',
  resetTables.indexOf('training_program') >= 0
    && resetTables.indexOf('training_block') >= 0
    && resetTables.indexOf('suspension_episode_program') > resetTables.indexOf('training_program')
    && resetTables.indexOf('block_suspension_origin') > resetTables.indexOf('training_block'));
// The open episode is deleted CONDITIONALLY (059 refuses a closed one, and that
// abort would roll the whole reset back), so it never appears in resetTables —
// which is why it is asserted against the body text instead.
// Exactly ONE suspension_episode delete, and it is the conditional one. Counting
// is what makes this future-proof: a later unconditional or IS NOT NULL delete
// would satisfy a presence-plus-absence pair while aborting the whole reset at
// 059's no-delete-closed trigger. `\b` does not match inside
// suspension_episode_program, because `_` is a word character.
const episodeDeletes = [...resetBody.matchAll(/DELETE FROM suspension_episode\b[^']*/g)].map((m) => m[0]);
a('reset issues exactly ONE suspension_episode delete, and it is the open-episode one',
  episodeDeletes.length === 1
    && episodeDeletes[0] === 'DELETE FROM suspension_episode WHERE ended_at_ms IS NULL',
  episodeDeletes.join(' | ') || 'none');
a('the open-episode delete precedes training_program and training_block',
  resetBody.indexOf('DELETE FROM suspension_episode WHERE') >= 0
    && resetBody.indexOf('DELETE FROM suspension_episode WHERE') < resetBody.indexOf("DELETE FROM training_program'")
    && resetBody.indexOf('DELETE FROM suspension_episode WHERE') < resetBody.indexOf("DELETE FROM training_block'"));
a('reset re-reads suspension into memory after the wipe',
  /refreshSuspension\(\)/.test(resetBody));
if (resetTables.length >= 15) {
  const MAT = readFileSync(join(SCHEMA_DIR, '004_state_vector_materialize.sql'), 'utf-8').replace(/^--.*$/gm, '');
  db.exec('BEGIN');
  db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (701,'2026-06-10',0)");
  db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (701,701,1,1,5,100,8,0)");
  db.exec("INSERT INTO set_dose_target (set_id,target_kind,target_reps) VALUES (701,'reps',5)");
  db.exec(`INSERT INTO session_outcome (
    session_id,outcome_kind,terminal_phase,halt_reason,origin_kind,session_mode,training_age,
    slot_count,planned_set_count,logged_set_count,exact_dose_count,under_dose_count,
    over_dose_count,unknown_dose_count,unmapped_set_count,missing_set_count,
    missing_unskipped_set_count,extra_set_count,adapted_slot_count,skipped_slot_count,
    off_plan_slot_count,finalized_at_ms,engine_version
  ) VALUES (701,'followed_plan','complete',NULL,'planned','guided','beginner',
    1,1,1,1,0,0,0,0,0,0,0,0,0,0,1,1)`);
  db.exec("INSERT INTO set_prefix (set_id,applied_prefixes,cns_load_modifier,stability_requirement_modifier,difficulty_modifier,effective_load_kg) VALUES (701,'[]',1,1,1,100)");
  db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,provenance_kind) VALUES (701,701,0,1,3,'free_form')");
  db.exec('INSERT INTO session_skipped_slot (session_plan_slot_id) VALUES (701)');
  db.exec("INSERT INTO set_load_shown (set_id,load_source,shown_load_kg) VALUES (701,'history',100)");
  db.exec("INSERT INTO niggle (id,region,severity,reported_at_ms) VALUES ('rn1','knee',5,1000)");
  db.exec("INSERT INTO one_rep_max (movement_id,load_kg,updated_at_ms) VALUES (1,100,0)");
  db.exec("INSERT INTO training_block (block_id,start_date,objective,created_at_ms) VALUES (701,'2026-06-01','strength',0)");
  db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (701,701,1,1,'upper','accumulation','2026-06-10')");
  db.exec("INSERT INTO warmup_preset (preset_id,name,purpose,weakness_target,include_ramp_sets,created_at_ms,updated_at_ms) VALUES (701,'Reset Warmup','prehab','shoulder_cuff',1,1000,1000)");
  db.exec("INSERT INTO warmup_preset_item (preset_id,item_order,source_kind,catalog_drill_id,title,sets,dose_kind,dose_amount,per_side) VALUES (701,0,'catalog_drill','mobilise.arm_circles','Arm circles',1,'time',30,0)");
  db.exec("INSERT INTO warmup_session_type_assignment (session_type,preset_id,updated_at_ms) VALUES ('upper',701,1000)");
  db.exec("INSERT INTO athlete_movement_grip_stance (movement_id,grip_preset,stance_preset,updated_at_ms) VALUES (8,'cross_arm','heel_elevated',1000)");
  db.exec("INSERT INTO athlete_conditioning_preference (profile_id,tight_hips,tight_shoulders,tight_core,include_post_session_core_finisher,updated_at_ms) VALUES (1,1,0,1,1,1000)");
  db.exec("INSERT INTO planned_session_warmup_override (planned_session_id,mode,preset_id,updated_at_ms) VALUES (701,'preset',701,1000)");
  db.exec("INSERT INTO planned_session_focus_ext (planned_session_id,focus) VALUES (701,'push')");
  db.exec("INSERT INTO planned_session_method (planned_session_id,schema_type,routine_template_id,template_name,frozen_at_ms) VALUES (701,'APRE',NULL,'Reset probe',0)");
  db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (701,701,1,1,4,5,8.0)");
  db.exec("INSERT INTO planned_slot_autopilot (planned_slot_id,rpe_delta,set_delta,reason) VALUES (701,-0.5,-1,'eased')");
  db.exec("INSERT INTO planned_slot_athlete_override (planned_slot_id,source,mrv_ceiling_sets,above_mrv) VALUES (701,'slot_override',6,1)");
  db.exec("INSERT INTO planned_slot_routine_decision (planned_slot_id,role,lift_family,stress_purpose,stress_coefficient,equivalent_volume,stress_dose,adaptations_json) VALUES (701,'supplementary',NULL,NULL,0,0,0,'[]')");
  db.exec("INSERT INTO planned_slot_legacy_role_allowance (planned_slot_id,role) VALUES (701,'supplementary')");
  db.prepare(MAT).run('2026-06-10'); // materializes a state_vector row (mech_daily already filled by trigger)
  const cnt = (t) => Number(db.prepare(`SELECT count(*) c FROM ${t}`).get().c);
  const seeded = ['session', 'set_record', 'session_plan_slot', 'session_skipped_slot', 'set_load_shown', 'set_dose_target', 'session_outcome', 'set_prefix', 'niggle', 'one_rep_max', 'training_block', 'planned_session', 'planned_session_warmup_override', 'planned_session_focus_ext', 'planned_session_method', 'planned_slot', 'planned_slot_autopilot', 'planned_slot_athlete_override', 'planned_slot_routine_decision', 'planned_slot_legacy_role_allowance', 'mech_daily', 'state_vector'];
  a('seed populated the history tables', seeded.every((t) => cnt(t) > 0));
  const profBefore = cnt('athlete_profile'); const movBefore = cnt('movement');
  const presetBefore = cnt('warmup_preset'); const presetItemBefore = cnt('warmup_preset_item'); const assignBefore = cnt('warmup_session_type_assignment');
  const gripBefore = cnt('athlete_movement_grip_stance'); const condBefore = cnt('athlete_conditioning_preference');
  for (const t of resetTables) db.prepare(`DELETE FROM ${t}`).run(); // the store's exact sequence
  a('reset cleared EVERY history table (demo can re-load)', resetTables.every((t) => cnt(t) === 0), seeded.map((t) => `${t}=${cnt(t)}`).filter((s) => !s.endsWith('=0')).join(',') || 'all empty');
  a('athlete_profile + movement library + warm-up/grip/conditioning presets SURVIVE the reset',
    cnt('athlete_profile') === profBefore && profBefore === 1 && cnt('movement') === movBefore && movBefore === 300
      && cnt('warmup_preset') === presetBefore && presetBefore === 1
      && cnt('warmup_preset_item') === presetItemBefore && presetItemBefore === 1
      && cnt('warmup_session_type_assignment') === assignBefore && assignBefore === 1
      && cnt('athlete_movement_grip_stance') === gripBefore && gripBefore === 1
      && cnt('athlete_conditioning_preference') === condBefore && condBefore === 1,
    `profile ${cnt('athlete_profile')}/${profBefore}, movement ${cnt('movement')}/${movBefore}, preset ${cnt('warmup_preset')}/${presetBefore}, grip ${cnt('athlete_movement_grip_stance')}/${gripBefore}, cond ${cnt('athlete_conditioning_preference')}/${condBefore}`);
  db.exec('ROLLBACK');
}

// --- 071 beta recording: two record-only tables --------------------------------
// The store may name each table in exactly one INSERT and one reset DELETE, and
// nothing else in the app or the engine may name them at all: they are records,
// and a SELECT anywhere would be the first step to something reading them.
{
  const { readdirSync, statSync } = await import('node:fs');
  const storeSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'state', 'useStore.ts'), 'utf-8');
  // Every string literal in the code that names the table: single-quoted,
  // double-quoted and backtick (which may span lines; whitespace is collapsed).
  // Single quotes alone missed a backtick SELECT in review (PR 116,
  // 2026-11-03), so a read of a record-only table went unseen. The literals
  // come from the TypeScript parser, so a comment that quotes SQL is not code
  // and is not counted, and a backtick in one place cannot pair with another.
  // SQLite table names are case-insensitive, so the name is matched without
  // regard to case: `FROM SESSION_SKIPPED_SLOT` is the same read.
  const ts = createRequire(import.meta.url)('typescript');
  // Review (PR 119): a constant interpolation (`session_${'skipped_slot'}`) is
  // folded into the text, so it is read like any other literal. Any other
  // interpolation that touches part of the table name (`session_${x}`) cannot
  // be resolved here and is reported as UNRESOLVED, which fails the exact
  // checks below: a verifier fails closed. Source the parser could not read
  // is an error, not an empty result.
  const sqlNamingIn = (src, table) => {
    const named = new RegExp('\\b' + table + '\\b', 'i');
    const lower = table.toLowerCase();
    const touchesName = (fragment) => fragment !== undefined && fragment.length >= 3 && lower.includes(fragment.toLowerCase());
    const found = [];
    const visit = (node) => {
      let text = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
      else if (ts.isTemplateExpression(node)) {
        text = node.head.text;
        let unresolved = false;
        for (const span of node.templateSpans) {
          const e = span.expression;
          if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)) {
            text += e.text + span.literal.text;
          } else {
            if (touchesName(/[A-Za-z0-9_]+$/.exec(text)?.[0]) || touchesName(/^[A-Za-z0-9_]+/.exec(span.literal.text)?.[0])) unresolved = true;
            text += '${}' + span.literal.text;
          }
        }
        if (unresolved) found.push('UNRESOLVED: ' + text.replace(/\s+/g, ' ').trim());
      }
      if (text !== null && named.test(text)) found.push(text.replace(/\s+/g, ' ').trim());
      ts.forEachChild(node, visit);
    };
    const file = ts.createSourceFile('probe.ts', src, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
    const problems = file.parseDiagnostics;
    if (!Array.isArray(problems)) throw new Error('verify_store_sql: the TypeScript parser gave no diagnostics list; the parse cannot be trusted');
    if (problems.length > 0) throw new Error(`verify_store_sql: the source does not parse (${problems.length} error(s)); the SQL check cannot read it`);
    visit(file);
    return found;
  };
  const sqlNaming = (table) => sqlNamingIn(storeSrc, table);
  const throwsOn = (src) => { try { sqlNamingIn(src, 'probe_table'); return false; } catch { return true; } };
  // Review (PR 119): each fixture's result is computed once and that same
  // value is both compared and printed, so a failing case is always shown.
  const foldedNaming = JSON.stringify(sqlNamingIn([
      "a(`SELECT * FROM probe_${'table'}`)",
      'b(`SELECT * FROM probe_${suffix}`)',
      'c(`SELECT * FROM ${prefix}_table`)',
      'd(`DELETE FROM other_table WHERE id = ${id}`)',
    ].join('\n'), 'probe_table'));
  a('the SQL-naming check folds constant interpolations and fails closed on names it cannot resolve',
    foldedNaming === JSON.stringify([
      'SELECT * FROM probe_table',
      'UNRESOLVED: SELECT * FROM probe_${}',
      'UNRESOLVED: SELECT * FROM ${}_table',
    ]), foldedNaming);
  a('the SQL-naming check refuses source it cannot parse',
    throwsOn("x('DELETE FROM probe_table');\nconst y = ;") && !throwsOn("x('DELETE FROM probe_table');"));
  const quotedNaming = JSON.stringify(sqlNamingIn([
      "x('DELETE FROM probe_table')",
      'y("INSERT INTO probe_table (a) VALUES (?)")',
      'z(`SELECT a\n   FROM probe_table\n  WHERE a = ?`)',
      "w('SELECT 1 FROM other_table')",
      'v(`label ${x}`); u(`elsewhere`)',
      "s('DELETE FROM PROBE_TABLE')",
      'r("insert into Probe_Table (a) values (?)")',
      'q(`SELECT a FROM Probe_table WHERE b = ${b}`)',
      '// Documentation example: `SELECT * FROM probe_table`',
      "/* or 'DELETE FROM probe_table' in a block comment */",
    ].join('\n'), 'probe_table'));
  a('the SQL-naming check sees single-quoted, double-quoted and backtick SQL alike, in any case, and not in comments',
    quotedNaming === JSON.stringify([
      'DELETE FROM probe_table',
      'INSERT INTO probe_table (a) VALUES (?)',
      'SELECT a FROM probe_table WHERE a = ?',
      'DELETE FROM PROBE_TABLE',
      'insert into Probe_Table (a) values (?)',
      'SELECT a FROM Probe_table WHERE b = ${}',
    ]), quotedNaming);
  // Owner ruling (ledger Entry 0300; the original 2026-11-03 Entry 0286 is
  // unrecovered, issue #297): the completion summary may
  // read session_skipped_slot to list the skipped exercises. That display read
  // is the one reader; no engine, readiness or progression code reads it.
  // Walk 2 (W2-1): the read names the PLANNED movement of a swapped slot.
  const SKIPPED_SUMMARY_READ = 'SELECT k.session_plan_slot_id, COALESCE(sps.original_movement_id, sps.movement_id) AS movement_id, '
    + 'sps.movement_id AS current_movement_id, m.name AS movement_name, sps.planned_sets '
    + 'FROM session_skipped_slot k JOIN session_plan_slot sps ON sps.session_plan_slot_id = k.session_plan_slot_id '
    + 'JOIN movement m ON m.movement_id = COALESCE(sps.original_movement_id, sps.movement_id) WHERE sps.session_id = ? ORDER BY sps.slot_index';
  a('071: the store names session_skipped_slot in one INSERT, one DELETE and the summary read only',
    JSON.stringify(sqlNaming('session_skipped_slot').sort()) === JSON.stringify([
      'DELETE FROM session_skipped_slot',
      'INSERT INTO session_skipped_slot (session_plan_slot_id) VALUES (?)',
      SKIPPED_SUMMARY_READ,
    ]), sqlNaming('session_skipped_slot').join(' | '));
  {
    // The implementation, not the interface line of the same text.
    const start = storeSrc.indexOf('loadSessionSummaryFacts: (sessionId: number) => {\n    const d = getDb();');
    const end = storeSrc.indexOf('\n  refreshVector:', start);
    // The slice is one property of the store's object literal; wrapped back in
    // an object it parses on its own (the SQL check refuses source that does
    // not parse).
    const body = start >= 0 && end > start ? `const storeSlice = {\n${storeSrc.slice(start, end)}\n};` : '';
    a('071: the session_skipped_slot read sits inside loadSessionSummaryFacts',
      sqlNamingIn(body, 'session_skipped_slot').length === 1
        && sqlNamingIn(body, 'session_skipped_slot')[0] === SKIPPED_SUMMARY_READ,
      start < 0 ? 'loadSessionSummaryFacts not found' : String(sqlNamingIn(body, 'session_skipped_slot').length) + ' reads in the loader');
  }
  a('071: the store names set_load_shown in one INSERT and one DELETE only',
    JSON.stringify(sqlNaming('set_load_shown').sort()) === JSON.stringify([
      'DELETE FROM set_load_shown',
      'INSERT INTO set_load_shown (set_id, load_source, shown_load_kg, advisory_kg, advisory_kind) VALUES (?, ?, ?, ?, ?)',
    ]), sqlNaming('set_load_shown').join(' | '));

  // Where each write sits.
  const logStart = storeSrc.indexOf('  logSet: (movementId, reps, loadKg, rpe,');
  const logEnd = storeSrc.indexOf('\n  deleteSet: (setId) => {', logStart);
  const logBody = storeSrc.slice(logStart, logEnd);
  const order = (body, ...needles) => needles.map((needle) => body.indexOf(needle)).every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]));
  a('071: the seed is written inside logSet\'s transaction, after the set and before COMMIT',
    logStart >= 0 && logEnd > logStart
      && order(logBody, "d.executeSync('BEGIN')", 'INSERT INTO set_record', 'INSERT INTO set_load_shown', "d.executeSync('COMMIT')"));
  const endStart = storeSrc.indexOf('  endSession: () => {');
  const endEnd = storeSrc.indexOf('\n  resetTrainingData: () => {', endStart);
  const endBody = storeSrc.slice(endStart, endEnd);
  a('071: skipped slots are written with the outcome, before the checkpoint is deleted and before COMMIT',
    endStart >= 0 && endEnd > endStart
      && order(storeSrc.slice(storeSrc.indexOf('const finaliseOpenSessionRows ='), storeSrc.indexOf('const persistSessionOutcome =')), 'persistSessionOutcome(', 'INSERT INTO session_skipped_slot', "'DELETE FROM session_runner_checkpoint WHERE session_id = ?'")
      && order(endBody, 'finaliseOpenSessionRows(', "d.executeSync('COMMIT')"));
  a('071: reset empties each table before its parent',
    order(resetBody, "'DELETE FROM session_skipped_slot'", "'DELETE FROM session_plan_slot'")
      && order(resetBody, "'DELETE FROM set_load_shown'", "'DELETE FROM set_record'"));

  // Nothing else names them.
  const sources = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { if (name !== 'node_modules' && name !== '.build' && name !== 'schema') walk(full); }
      else if (/\.(ts|tsx)$/.test(name)) sources.push(full);
    }
  };
  walk(join(ROOT, 'apps', 'mobile', 'src'));
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    const src = join(ROOT, 'packages', pkg, 'src');
    if (existsSync(src)) walk(src);
  }
  const allowed = new Set([
    join(ROOT, 'apps', 'mobile', 'src', 'state', 'useStore.ts'),
    join(ROOT, 'packages', 'core-db', 'src', 'migrationRunner.ts'),   // recovery sentinels
    join(ROOT, 'packages', 'core-db', 'src', 'backup', 'schemaContract.ts'), // a comment naming the contract
  ]);
  const naming = sources.filter((file) => /\b(session_skipped_slot|set_load_shown)\b/i.test(readFileSync(file, 'utf-8')));
  a('071: no other source file in the app or the engine names either table',
    sources.length > 100 && naming.every((file) => allowed.has(file)) && naming.includes(join(ROOT, 'apps', 'mobile', 'src', 'state', 'useStore.ts')),
    naming.filter((file) => !allowed.has(file)).join(', ') || String(sources.length) + ' files scanned');
}

// --- wipe/reset behavior contracts (audit A2/A3/A4 + reset defect) -----------
{
  const src = readFileSync(join(import.meta.dirname, '..', 'src', 'state', 'useStore.ts'), 'utf-8');
  const wipeStart = src.indexOf('wipeActiveBlockState: () => {');
  const wipeBody = src.slice(wipeStart, src.indexOf('switchAthlete:', wipeStart));
  for (const key of ['prescription: null', 'substitution: null', 'sessionPlan: []', 'activeMovementId: null']) {
    const ok = wipeBody.includes(key);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  wipe clears stale state: ${key}`);
    if (!ok) fail += 1;
  }
  const resetStart = src.indexOf('resetTrainingData: () => {');
  const resetBody = src.slice(resetStart, src.indexOf('loadDemoAthlete:', resetStart));
  for (const key of ['session: null', 'prescription: null', 'substitution: null', 'sessionPlan: []']) {
    const ok = resetBody.includes(key);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  full reset clears in-memory state: ${key}`);
    if (!ok) fail += 1;
  }
  const guards = [
    ['generateNewBlock refuses during an active session', 'End the active session before generating a new block.'],
    ['switchProfile refuses during an active session', 'End the active session before switching profiles.'],
    ['startSession has a duplicate-start guard', 'double-start would orphan'],
    ['boot is single-flight', 'bootInFlight'],
    ['registry write failures surface to the athlete', 'registry write failed'],
    ['time-mode movements enforce seconds at the log boundary', 'is time-based'],
    ['set logging rejects non-finite or negative load at the store boundary', 'Enter a finite load of 0 kg or more before logging the set.'],
    ['boot resumes an unfinished session (crash recovery)', 'RESUMES it on restart'],
    ['missing readiness vector clears the stale prescription', "vector === null) { set({ prescription: null })"],
    ['direct preference saves delegate to the executable production seam', 'executeDirectLoadPreferenceSave('],
    ['profile transitions delegate to the executable production seam', 'planProfileLoadTransition('],
    ['guarded profile persistence delegates to the executable production seam', 'executeProfileLoadSave('],
    ['preference hydration delegates to the executable production seam', 'readActiveLoadPreference('],
    ['same-as-default explicit choices are persisted independently', 'loadPreferenceExplicit: prefExplicit'],
    ['current-session carry-forward chooses the latest logged set', 'candidate.set_id > latest.set_id'],
    ['screens resolve loads through the pure resolver', 'resolveLoadSelection('],
  ];
  for (const [label, needle] of guards) {
    const ok = src.includes(needle);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) fail += 1;
  }
  const screen = readFileSync(join(import.meta.dirname, '..', 'src', 'screens', 'ProfileScreen.tsx'), 'utf-8');
  const ok = screen.includes('End the active session before deleting the block');
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  destructive wipe blocked during an active session (UI)`);
  if (!ok) fail += 1;
}

// --- [Phase 13 Step 5] Upgrade, Constraints, and Store Lifecycle Tests -----------
{
  console.log('[022 upgrade, constraints, and store lifecycle simulation]');

  const FILES = [
    '001_mechanical_input.sql', '002_telemetry.sql', '003_state_vector.sql',
    '005_subjective_report.sql', '006_user_profile.sql', '007_program_engine.sql',
    '008_taxonomy.sql', '009_periodization.sql', '010_movement_library.sql',
    '011_niggle_tracking.sql', '012_report_severity.sql', '013_profile_slot.sql',
    '014_movement_prefixes.sql', '015_set_prefix.sql',
    '016_movement_library_seed.sql', '017_movement_batch.sql',
    '018_logging_modes.sql', '019_movement_batch.sql', '020_movement_batch.sql',
    '021_taxonomy_corrections.sql', '022_set_target.sql', '023_phase17_session_foundation.sql',
    '024_phase17_equipment_fixes.sql', '025_movement_coaching_content.sql',
    '026_phase18_session_outcome.sql', '027_operational_safeguards.sql',
    '028_capability_graph.sql', '029_routine_history_analytics.sql',
    '030_readiness_import_integration.sql', '031_planned_session_method.sql',
    '032_capability_content.sql', '033_goal_program.sql', '034_autopilot_attribution.sql',
    '035_profile_load_preference.sql',
    // The post-session summary SELECT joins the 073 replacement and the 075 planned count (issue #144).
    '073_session_slot_replaced_by.sql', '075_session_plan_slot_planned_count.sql'
  ];

  // 1. Schema shape test: applying 022 on a fresh DB produces the correct set_target schema.
  // The old rename-copy upgrade pattern was removed (it destroyed session_plan_slot_id on
  // re-apply). Old-draft set_target was never shipped; the migration is now a pure
  // CREATE IF NOT EXISTS — a no-op when tables already exist.
  const upDb = new DatabaseSync(':memory:');
  for (let i = 0; i < FILES.indexOf('022_set_target.sql'); i++) {
    upDb.exec(readFileSync(join(SCHEMA_DIR, FILES[i]), 'utf-8'));
  }
  upDb.exec(readFileSync(join(SCHEMA_DIR, '022_set_target.sql'), 'utf-8'));

  const cols = upDb.prepare('PRAGMA table_info(set_target)').all();
  const hasCol = cols.some((c) => c.name === 'session_plan_slot_id');
  check('022 schema: set_target has session_plan_slot_id column on fresh apply', hasCol);
  if (!hasCol) fail += 1;

  // Insert a current-schema row and verify all columns round-trip correctly.
  upDb.exec(`INSERT INTO movement (movement_id, name, pattern, is_compound) VALUES (901, 'Squat', 'squat', 1)`);
  upDb.exec(`INSERT INTO session (session_id, session_date, started_at_ms) VALUES (1, '2026-07-15', 0)`);
  upDb.exec(`INSERT INTO session_plan_slot (session_plan_slot_id, session_id, slot_index, movement_id, planned_sets, provenance_kind, target_rpe, source_planned_slot_id) VALUES (1, 1, 0, 901, 3, 'planned', 8.0, 101)`);
  upDb.exec(`INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (1, 1, 901, 1, 5, 100, 8.0, 0)`);
  upDb.exec(`INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (1, 1, 'planned', 8.0, 101, 12345)`);
  const row = upDb.prepare('SELECT * FROM set_target WHERE set_id = 1').get();
  const dataSurvived = row !== undefined && row.session_plan_slot_id === 1 && row.target_rpe === 8.0 && row.created_at_ms === 12345;
  check('022 schema: set_target round-trips session_plan_slot_id, target_rpe, created_at_ms', dataSurvived);
  if (!dataSurvived) fail += 1;

  // 2. Schema Constraints Test
  // session_origin constraint: origin_kind = 'free_form' but source_planned_session_id is not null
  let originFailed = false;
  try {
    upDb.exec("INSERT INTO session_origin (session_id, origin_kind, source_planned_session_id) VALUES (1, 'free_form', 1);");
  } catch {
    originFailed = true;
  }
  check('schema constraint: session_origin rejects free_form with source planned session', originFailed);
  if (!originFailed) fail += 1;

  // session_plan_slot constraint: provenance_kind = 'free_form' but target_rpe is not null
  let slotFailed = false;
  try {
    upDb.exec(`
      INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id)
      VALUES (1, 1, 901, 3, 5, 'free_form', 8.0, null);
    `);
  } catch {
    slotFailed = true;
  }
  check('schema constraint: session_plan_slot rejects free_form with target RPE', slotFailed);
  if (!slotFailed) fail += 1;

  // 3. Store Lifecycle Simulation
  const lDb = new DatabaseSync(':memory:');
  for (const f of FILES) {
    lDb.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
  }

  // Seed movements
  lDb.exec("INSERT INTO movement (movement_id, name, pattern, is_compound) VALUES (901, 'Squat', 'squat', 1);");
  lDb.exec("INSERT INTO movement (movement_id, name, pattern, is_compound) VALUES (902, 'Bench Press', 'push_h', 1);");
  lDb.exec("INSERT INTO training_block (block_id, start_date, objective, weeks, status, created_at_ms) VALUES (100, '2026-07-15', 'strength', 4, 'active', 0);");
  lDb.exec("INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (10, 100, 1, 1, 'lower', 'accumulation', '2026-07-15');");
  lDb.exec("INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (101, 10, 1, 901, 3, 5, 8.0);");
  lDb.exec("INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (102, 10, 2, 902, 3, 5, 9.0);");

  // A. Start session (planned origin)
  lDb.exec("INSERT INTO session (session_id, session_date, started_at_ms) VALUES (1, '2026-07-15', 1000000);");
  lDb.exec("INSERT INTO session_origin (session_id, origin_kind, source_planned_session_id) VALUES (1, 'planned', 10);");
  lDb.exec(`
    INSERT INTO session_plan_slot (session_plan_slot_id, session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date)
    VALUES (1, 1, 0, 901, 3, 5, 'planned', 8.0, 101, null, '2026-07-15');
  `);
  lDb.exec(`
    INSERT INTO session_plan_slot (session_plan_slot_id, session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date)
    VALUES (2, 1, 1, 902, 3, 5, 'planned', 9.0, 102, null, '2026-07-15');
  `);

  // Consumed planned_slot_disposition
  lDb.exec("INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id) VALUES (101, 'consumed', 1);");
  lDb.exec("INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id) VALUES (102, 'consumed', 1);");

  // B. Log set for planned slot 1 (Squat)
  lDb.exec("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (1, 1, 901, 1, 5, 100.0, 8.0, 1005000);");
  lDb.exec("INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (1, 1, 'planned', 8.0, 101, 1005000);");

  // Verify planned logging
  const set1 = lDb.prepare("SELECT * FROM set_target WHERE set_id = 1;").get();
  check('lifecycle test: planned set logging recorded target and slot reference', set1 !== undefined && set1.session_plan_slot_id === 1 && set1.provenance_kind === 'planned');
  if (!(set1 !== undefined && set1.session_plan_slot_id === 1 && set1.provenance_kind === 'planned')) fail += 1;

  // C. Substitution (Swap Bench Press 902 for Squat 901 as a substituted slot)
  // Bench slot (slot 2) gets updated to Squat 901
  lDb.exec(`
    UPDATE session_plan_slot
    SET movement_id = 901, provenance_kind = 'substituted', original_movement_id = 902
    WHERE session_plan_slot_id = 2;
  `);
  // Log set for slot 2
  lDb.exec("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (2, 1, 901, 2, 5, 105.0, 9.0, 1010000);");
  lDb.exec("INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (2, 2, 'substituted', 9.0, 102, 1010000);");

  const set2 = lDb.prepare("SELECT * FROM set_target WHERE set_id = 2;").get();
  check('lifecycle test: substituted logging maps target and tracks original movement', set2 !== undefined && set2.session_plan_slot_id === 2 && set2.provenance_kind === 'substituted');
  if (!(set2 !== undefined && set2.session_plan_slot_id === 2 && set2.provenance_kind === 'substituted')) fail += 1;

  // D. Day-Swap and transaction rollback simulation
  // Future planned slot
  lDb.exec("INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (11, 100, 1, 2, 'upper', 'accumulation', '2026-07-16');");
  lDb.exec("INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (103, 11, 1, 902, 3, 5, 7.5);");

  // Transaction: apply Day-Swap (Option)
  lDb.exec("BEGIN;");
  lDb.exec("INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id) VALUES (103, 'swapped', 1);");
  // Update slot 2 to day_swapped
  lDb.exec(`
    UPDATE session_plan_slot
    SET movement_id = 902, provenance_kind = 'day_swapped', target_rpe = 7.5, source_planned_slot_id = 103, original_movement_id = 901, original_session_date = '2026-07-16'
    WHERE session_plan_slot_id = 2;
  `);
  lDb.exec("COMMIT;");

  const slot2 = lDb.prepare("SELECT * FROM session_plan_slot WHERE session_plan_slot_id = 2;").get();
  check('lifecycle test: day_swapped slot properties updated correctly', slot2 !== undefined && slot2.provenance_kind === 'day_swapped' && slot2.target_rpe === 7.5 && slot2.original_session_date === '2026-07-16');
  if (!(slot2 !== undefined && slot2.provenance_kind === 'day_swapped' && slot2.target_rpe === 7.5 && slot2.original_session_date === '2026-07-16')) fail += 1;

  // Verify rollback behavior: duplicate UNIQUE constraint failure (session_id, slot_index) rollback
  lDb.exec("BEGIN;");
  let transactionThrew = false;
  try {
    // Attempt insert that violates UNIQUE(session_id, slot_index)
    lDb.exec(`
      INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id)
      VALUES (1, 0, 902, 3, 5, 'free_form', null, null);
    `);
    lDb.exec("COMMIT;");
  } catch {
    transactionThrew = true;
    lDb.exec("ROLLBACK;");
  }
  check('lifecycle test: transaction rolls back on constraint violation', transactionThrew);

  // Sol R4 F4: execute the store's REAL post-session summary SELECT (extracted
  // from useStore.ts, not re-typed) against this lifecycle, which already holds
  // a planned set (slot 1) and a substituted set (slot 2). The summary groups by
  // movement, so it must carry each set's slot identity for the pure
  // groupSummaryExercises to attribute planned_sets per SLOT.
  {
    const sqlStart = src.indexOf('`SELECT sr.movement_id, m.name AS movement_name, sr.reps, sr.load_kg,');
    const sqlEnd = src.indexOf('ORDER BY sr.set_id`', sqlStart);
    const summarySql = sqlStart >= 0 && sqlEnd > sqlStart
      ? src.slice(sqlStart + 1, sqlEnd + 'ORDER BY sr.set_id'.length)
      : '';
    check('F4: summary set SELECT located in useStore.ts', summarySql.length > 0);
    let summaryRows = [];
    try { summaryRows = summarySql.length > 0 ? lDb.prepare(summarySql).all(1) : []; } catch (e) { summaryRows = []; }
    const slotIdsOk = summaryRows.length >= 2
      && summaryRows.every((r) => 'session_plan_slot_id' in r)
      && summaryRows.some((r) => r.session_plan_slot_id === 1)
      && summaryRows.some((r) => r.session_plan_slot_id === 2);
    // Issue #230: the top set names the effort logged with it, so the same
    // read carries each set's own rpe column (a fact, never an estimate).
    check('#230: summary SELECT returns each set\'s logged rpe', summaryRows.length >= 2 && summaryRows.every((r) => 'rpe' in r));
    check('F4: summary SELECT returns each set\'s session_plan_slot_id (planned slot 1 and substituted slot 2)', slotIdsOk);

    // PR #13 review: the lifecycle's two slots both plan 3 sets, so a wrong
    // slot-to-value join would still pass. An ISOLATED session with DISTINCT
    // planned_sets (4 vs 2) proves each set is joined to its OWN slot's value.
    // Slot 72 was substituted from 901 to 902 mid-slot, so it holds sets of
    // both movements — the exact F4 shape.
    lDb.exec("INSERT INTO session (session_id, session_date, started_at_ms) VALUES (7, '2026-07-16', 2000000);");
    lDb.exec(`INSERT INTO session_plan_slot (session_plan_slot_id, session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date)
              VALUES (71, 7, 0, 901, 4, 5, 'planned', 8.0, 101, null, '2026-07-16');`);
    lDb.exec(`INSERT INTO session_plan_slot (session_plan_slot_id, session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date)
              VALUES (72, 7, 1, 902, 2, 5, 'substituted', 8.0, 102, 901, '2026-07-16');`);
    const seed = [[701, 901, 1, 71], [702, 901, 2, 72], [703, 902, 3, 72]];
    for (const [setId, movementId, setIndex, slotId] of seed) {
      lDb.exec(`INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (${setId}, 7, ${movementId}, ${setIndex}, 5, 60.0, 8.0, ${2000000 + setIndex});`);
      lDb.exec(`INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (${setId}, ${slotId}, 'planned', 8.0, ${slotId === 71 ? 101 : 102}, ${2000000 + setIndex});`);
    }
    let isolated = [];
    try { isolated = summarySql.length > 0 ? lDb.prepare(summarySql).all(7) : []; } catch (e) { isolated = []; }
    const expectedPlanned = { 71: 4, 72: 2 };
    const slotValuesOk = isolated.length === 3
      && isolated.every((r) => r.session_plan_slot_id in expectedPlanned
        && r.planned_sets === expectedPlanned[r.session_plan_slot_id]);
    check('F4: each summary row carries the planned_sets of ITS OWN slot (slot 71 → 4, slot 72 → 2), never of another slot', slotValuesOk);
    const slotCounts = isolated.reduce((m, r) => ({ ...m, [r.session_plan_slot_id]: (m[r.session_plan_slot_id] ?? 0) + 1 }), {});
    const substitutedOk = slotCounts[71] === 1 && slotCounts[72] === 2
      && isolated.filter((r) => r.session_plan_slot_id === 72).map((r) => r.movement_id).sort().join(',') === '901,902';
    check('F4: the substituted slot 72 carries sets of BOTH movements under one slot id', substitutedOk);
  }
  if (!transactionThrew) fail += 1;

  // --- P1 #1 regression: training-block delete must not fail due to FK/CHECK clash --------
  // Reproduces the defect found by the auditor: delete a training_block that a session_origin
  // row references. With the old FK (ON DELETE SET NULL) this violated the CHECK constraint.
  // With the fixed schema (plain INTEGER, no FK) the delete must succeed.
  {
    const fkDb = new DatabaseSync(':memory:');
    fkDb.exec('PRAGMA foreign_keys = ON;');
    for (const f of FILES) fkDb.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
    fkDb.exec(`INSERT INTO training_block (block_id, start_date, objective, weeks, status, created_at_ms) VALUES (200, '2026-07-15', 'strength', 4, 'active', 0)`);
    fkDb.exec(`INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (20, 200, 1, 1, 'lower', 'accumulation', '2026-07-15')`);
    fkDb.exec(`INSERT INTO session (session_id, session_date, started_at_ms) VALUES (2, '2026-07-15', 0)`);
    fkDb.exec(`INSERT INTO session_origin (session_id, origin_kind, source_planned_session_id) VALUES (2, 'planned', 20)`);
    let blockDeleteFailed = false;
    try {
      fkDb.exec('DELETE FROM training_block WHERE block_id = 200');
    } catch {
      blockDeleteFailed = true;
    }
    check('P1 #1 regression: training_block delete with planned session_origin succeeds (no FK/CHECK clash)', !blockDeleteFailed);
    if (blockDeleteFailed) fail += 1;
    // The snapshot value is retained even though the plan is gone (correct immutable provenance)
    const snap = fkDb.prepare('SELECT source_planned_session_id FROM session_origin WHERE session_id = 2').get();
    check('P1 #1: snapshot source_planned_session_id retained after block delete', snap !== undefined && snap.source_planned_session_id === 20);
    if (!(snap !== undefined && snap.source_planned_session_id === 20)) fail += 1;
  }

  // --- P2 regression: unknown explicit sessionPlanSlotId in logSet must error ----------------
  // The production guard is in TypeScript (useStore.ts logSet). We verify its presence in
  // source so the gate catches regressions at the text level (same pattern as the other guards).
  {
    const storeSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'state', 'useStore.ts'), 'utf-8');
    const hasUnknownSlotGuard = storeSrc.includes('slot not found in the active session plan');
    check('P2: logSet errors on unknown explicit sessionPlanSlotId (no silent movement-fallback)', hasUnknownSlotGuard);
    if (!hasUnknownSlotGuard) fail += 1;
  }
  // --- Store-boundary halt enforcement (Phase 17 spec) ----------------------------------
  // When the runner is in a halted or complete phase, logSet must refuse at the store
  // boundary before it even attempts a DB write. The runner itself rejects LOG_SET
  // events from terminal states (check [12] in verify:runner), but the store must also
  // surface a user-visible error rather than silently no-op.
  // We verify the production guard is present in source (same approach as the P2 check).
  {
    const storeSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'state', 'useStore.ts'), 'utf-8');
    const hasHaltGuard = storeSrc.includes('cannot be logged in the current session state');
    check('store-boundary: logSet surfaces a user-visible error when runner rejects LOG_SET (halted/complete guard)', hasHaltGuard);
    if (!hasHaltGuard) fail += 1;

    // Verify the runner checkpoint also enforces it structurally: the HALT event
    // transitions to a terminal phase, and every subsequent LOG_SET is a strict no-op
    // (the runner returns the identical reference). We test this via the source
    // assertion that the guard checks for an identity-equal runner after advance.
    const hasIdentityGuard = storeSrc.includes('nextRunner === state.runner') || storeSrc.includes('nextRunner === runner');
    check('store-boundary: store checks runner identity-equality to detect no-ops from terminal phase events', hasIdentityGuard);
    if (!hasIdentityGuard) fail += 1;
  }
}

// --- Phase 18: immutable dose snapshots + atomic outcome finalization --------
{
  console.log('[Phase 18 store persistence contracts]');
  const sliceBetween = (startNeedle, endNeedle) => {
    const start = src.indexOf(startNeedle);
    const end = src.indexOf(endNeedle, start + startNeedle.length);
    return start >= 0 && end > start ? src.slice(start, end) : '';
  };
  const ordered = (body, needles) => {
    let cursor = -1;
    for (const needle of needles) {
      cursor = body.indexOf(needle, cursor + 1);
      if (cursor < 0) return false;
    }
    return true;
  };

  const logSetBody = sliceBetween('logSet: (movementId, reps', 'editSet: (setId, reps');
  const editSetBody = sliceBetween('editSet: (setId, reps', 'endSession: () => {');
  const hydrateBody = sliceBetween('const hydrateSessionFinalization =', 'const persistSessionOutcome =');
  const persistOutcomeBody = sliceBetween('const persistSessionOutcome =', 'const applyApreFinalization =');
  const applyApreBody = sliceBetween('const applyApreFinalization =', 'const runnerSelection =');
  const endSessionBody = sliceBetween('endSession: () => {', 'refreshEarlierOpenSessions: () => {');
  // Issue 191: finalisation lives in one helper shared by endSession and the
  // earlier-workout finish; the invariants below are checked on it.
  const finaliseBody = sliceBetween('const finaliseOpenSessionRows =', 'const persistSessionOutcome =');
  const continueProgramBody = sliceBetween('continueTrainingProgram: () => {', 'archiveTrainingProgram: () => {');

  // `error` is SHARED store state and BlockScreen settles its continuation
  // confirmation on it, so a terminal continuation that succeeds while a stale
  // error is still set would be reported to the athlete as a failure. The
  // non-terminal path clears it before generating; the terminal path must clear
  // it after COMMIT and before the refreshes, so that an error raised BY a
  // refresh still surfaces.
  a('the terminal program-continuation body is located', continueProgramBody.length > 0);
  a('a successful terminal continuation clears the shared error before refreshing',
    ordered(continueProgramBody, [
      "d.executeSync('COMMIT')",
      'set({ error: null })',
      'get().refreshBlock()',
    ]));

  a('Phase 18 implementation bodies are located',
    [logSetBody, editSetBody, hydrateBody, persistOutcomeBody, applyApreBody, endSessionBody]
      .every((body) => body.length > 0));

  const logBegin = logSetBody.indexOf("d.executeSync('BEGIN')");
  const logCommit = logSetBody.indexOf("d.executeSync('COMMIT')", logBegin);
  const logTxn = logBegin >= 0 && logCommit > logBegin ? logSetBody.slice(logBegin, logCommit) : '';
  a('dose snapshot is written in the set transaction after record + provenance and before checkpoint/commit',
    ordered(logTxn, [
      'INSERT INTO set_record',
      'INSERT INTO set_target',
      'INSERT INTO set_dose_target',
      'persistRunnerCheckpoint(',
    ]));
  a('dose snapshot binds the frozen prescribed target, never the actual logged dose',
    logSetBody.includes('const prescribedDose = planSlot?.target ?? null')
      && logTxn.includes('if (prescribedDose !== null)')
      && logTxn.includes('prescribedDose.kind === \'reps\' ? prescribedDose.reps : null')
      && logTxn.includes('prescribedDose.kind === \'time\' ? prescribedDose.seconds : null'));
  a('unanswered actual RPE stays nullable through store clamp and set_record binding',
    logSetBody.includes('const safeRpe = rpe === null ? null')
      && logTxn.includes('[s.sessionId, movementId, setIndex, safeReps, safeLoad, safeRpe, loggedAtMs]'));
  a('runner may use prescribed RPE for rest without fabricating persisted athlete evidence',
    logSetBody.includes("...(safeRpe === null ? {} : { actualRpe: safeRpe })")
      && logSetBody.includes('rpe: safeRpe'));
  a('metric-only set edits preserve an unanswered nullable RPE',
    editSetBody.includes('const safeRpe = rpe === null ? null')
      && editSetBody.includes('[safeReps, safeLoad, safeRpe, setId]')
      && editSetBody.includes('rpe: safeRpe'));
  a('set memory is updated only after the dose transaction commits',
    logCommit >= 0 && logSetBody.indexOf('const logged: LoggedSet', logCommit) > logCommit);
  a('editing actual work cannot rewrite its immutable prescribed-dose snapshot',
    !/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+set_dose_target\b/i.test(editSetBody));

  a('finalization hydrates every set with an optional frozen dose and timed actual evidence',
    hydrateBody.includes('LEFT JOIN set_dose_target')
      && hydrateBody.includes("LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'")
      && !hydrateBody.includes('JOIN session_slot_target'));
  a('APRE attribution binds source planned-slot identity and performed movement identity',
    hydrateBody.includes('st.source_planned_slot_id')
      && hydrateBody.includes('sourcePlannedSlotId: row.source_planned_slot_id')
      && applyApreBody.includes('planned_slot_id')
      && applyApreBody.includes('loggedSet.sourcePlannedSlotId === slot.planned_slot_id')
      && applyApreBody.includes('loggedSet.movementId === slot.movement_id'));
  a('finalization classifies exactly once from the hydrated snapshot',
    (finaliseBody.match(/evaluateSessionOutcome\s*\(/g) ?? []).length === 1
      && finaliseBody.includes('sets: snapshot.sets')
      && finaliseBody.includes('persistSessionOutcome(')
      && finaliseBody.includes('outcomeDecision,'));

  const evidenceFields = [
    'slotCount', 'plannedSetCount', 'loggedSetCount', 'exactDoseCount',
    'underDoseCount', 'overDoseCount', 'unknownDoseCount', 'unmappedSetCount',
    'missingSetCount', 'missingUnskippedSetCount', 'extraSetCount',
    'adaptedSlotCount', 'skippedSlotCount', 'offPlanSlotCount',
  ];
  a('one classifier decision directly supplies all durable evidence fields',
    persistOutcomeBody.includes('const evidence = outcomeDecision.evidence')
      && evidenceFields.every((field) => persistOutcomeBody.includes(`evidence.${field}`))
      && ['kind', 'terminalPhase', 'haltReason', 'finalizedAtMs', 'engineVersion']
        .every((field) => persistOutcomeBody.includes(`outcomeDecision.${field}`)));

  const endBegin = endSessionBody.indexOf("d.executeSync('BEGIN')");
  const endCommit = endSessionBody.indexOf("d.executeSync('COMMIT')", endBegin);
  const endTxn = endBegin >= 0 && endCommit > endBegin ? endSessionBody.slice(endBegin, endCommit) : '';
  const checkpointDelete = finaliseBody.indexOf('DELETE FROM session_runner_checkpoint');
  const afterCheckpointDelete = checkpointDelete >= 0
    ? finaliseBody.slice(checkpointDelete + 'DELETE FROM session_runner_checkpoint'.length)
    : '';
  const catchReturn = endSessionBody.indexOf('return;', endCommit);
  const successClear = endSessionBody.indexOf('session: null', catchReturn);
  a('outcome, session finalization, and checkpoint delete share one transaction',
    (endSessionBody.match(/d\.executeSync\('BEGIN'\)/g) ?? []).length === 1
      && (endSessionBody.match(/d\.executeSync\('COMMIT'\)/g) ?? []).length === 1
      && ordered(endTxn, ['finaliseOpenSessionRows('])
      && ordered(finaliseBody, [
        'hydrateSessionFinalization(',
        'evaluateSessionOutcome(',
        'UPDATE session SET session_rpe = ?, duration_min = ?',
        'MATERIALIZE_STATE_VECTOR_SQL',
        'applyApreFinalization(',
        'persistSessionOutcome(',
        'DELETE FROM session_runner_checkpoint',
      ]));
  a('checkpoint deletion is the final database mutation before finalization commit',
    checkpointDelete >= 0 && !afterCheckpointDelete.includes('executeSync(')
      && !afterCheckpointDelete.includes('persistSessionOutcome(')
      && !afterCheckpointDelete.includes('applyApreFinalization('));
  a('finalization failure rolls back and returns without clearing resumable state',
    endSessionBody.slice(endCommit, catchReturn).includes("d.executeSync('ROLLBACK')")
      && catchReturn >= 0);
  a('successful finalization clears memory only after the durable commit',
    endCommit >= 0 && successClear > catchReturn
      && !endSessionBody.slice(catchReturn, successClear).includes('executeSync('));

  const hydrationSql = statements.find((sql) => sql.includes('LEFT JOIN set_dose_target'));
  a('the exact frozen-dose hydration SQL is exposed to the store gate', Boolean(hydrationSql));
  if (hydrationSql) {
    let hydrationRan = false;
    db.exec('BEGIN');
    try {
      db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (18300,'2099-12-28',1000)");
      db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id) VALUES (18300,18300,0,1,3,8,'planned',8,18300)");
      db.exec("INSERT INTO session_slot_target (session_plan_slot_id,target_kind,target_reps) VALUES (18300,'reps',8)");
      for (const [setId, setIndex, reps] of [[18301, 1, 5], [18302, 2, 6], [18303, 3, 1]]) {
        db.prepare('INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (?,18300,1,?,?,20,8,1100)')
          .run(setId, setIndex, reps);
        db.prepare("INSERT INTO set_target (set_id,session_plan_slot_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (?,18300,'planned',8,18300,1100)")
          .run(setId);
      }
      db.exec("INSERT INTO set_dose_target (set_id,target_kind,target_reps) VALUES (18301,'reps',5)");
      db.exec("INSERT INTO set_dose_target (set_id,target_kind,target_seconds) VALUES (18303,'time',30)");
      db.exec("INSERT INTO set_metric (set_id,metric,value) VALUES (18303,'time_s',25)");
      const beforeMutation = db.prepare(hydrationSql).all(18300);
      db.exec("UPDATE session_slot_target SET target_reps=9 WHERE session_plan_slot_id=18300");
      const afterMutation = db.prepare(hydrationSql).all(18300);
      const frozen = afterMutation.find((row) => Number(row.set_id) === 18301);
      const legacy = afterMutation.find((row) => Number(row.set_id) === 18302);
      const timed = afterMutation.find((row) => Number(row.set_id) === 18303);
      a('per-set target survives later session-slot mutation unchanged',
        Number(beforeMutation.find((row) => Number(row.set_id) === 18301)?.target_reps) === 5
          && Number(frozen?.target_reps) === 5);
      a('LEFT JOIN retains historical sets with honestly absent dose evidence',
        afterMutation.length === 3 && legacy?.target_kind === null);
      a('timed target and actual seconds hydrate from their immutable/metric side-cars',
        timed?.target_kind === 'time' && Number(timed.target_seconds) === 30 && Number(timed.time_s) === 25);
      hydrationRan = true;
    } finally {
      db.exec('ROLLBACK');
    }
    a('frozen-target hydration probe completed', hydrationRan);
  }

  const apreSourceSql = statements.find((sql) => sql.includes("COALESCE(psm.schema_type, bm.schema_type) = 'APRE'") && sql.includes('ps.week_index'));
  const apreSourceSlotsSql = statements.find((sql) => sql.includes('sl.planned_slot_id, sl.movement_id, sl.reps, orm.load_kg AS one_rm_kg'));
  const apreNextSlotSql = statements.find((sql) => sql.includes('SELECT sl.planned_slot_id, sl.reps, sl.target_rpe') && sql.includes('ps.week_index = ?'));
  const apreExistingOverrideSql = statements.find((sql) => sql.startsWith('SELECT target_load_kg FROM slot_override'));
  const apreUpsertSql = statements.find((sql) => sql.startsWith('INSERT INTO slot_override') && sql.includes('ON CONFLICT(planned_slot_id)'));
  a('exact production APRE read/write SQL is exposed to the attribution regression',
    Boolean(apreSourceSql) && Boolean(apreSourceSlotsSql) && Boolean(apreNextSlotSql)
      && Boolean(apreExistingOverrideSql) && Boolean(apreUpsertSql));
  if (
    hydrationSql && apreSourceSql && apreSourceSlotsSql && apreNextSlotSql
    && apreExistingOverrideSql && apreUpsertSql
  ) {
    const runApreContract = (sourcePlannedSessionId, loggedSets, finalizedAtMs) => {
      const source = db.prepare(apreSourceSql).get(sourcePlannedSessionId);
      if (source === undefined || Number(source.week_index) >= 4) return;
      const sourceSlots = db.prepare(apreSourceSlotsSql).all(sourcePlannedSessionId);
      for (const slot of sourceSlots) {
        if (slot.one_rm_kg === null) continue;
        const bestReps = loggedSets
          .filter((loggedSet) =>
            loggedSet.sourcePlannedSlotId === Number(slot.planned_slot_id)
              && loggedSet.movementId === Number(slot.movement_id))
          .reduce((best, loggedSet) => Math.max(best, loggedSet.reps), 0);
        const surplus = bestReps - Number(slot.reps);
        if (surplus <= 0) continue;
        const nextSlot = db.prepare(apreNextSlotSql).get(
          Number(source.block_id), Number(source.week_index) + 1, Number(slot.movement_id),
        );
        if (nextSlot === undefined) continue;
        const existing = db.prepare(apreExistingOverrideSql).get(Number(nextSlot.planned_slot_id));
        if (existing === undefined) throw new Error('APRE attribution fixture requires a baseline override');
        const deltaKg = Math.min(7.5, Math.ceil(surplus / 2) * 2.5);
        db.prepare(apreUpsertSql).run(
          Number(nextSlot.planned_slot_id),
          Number(existing.target_load_kg) + deltaKg,
          `APRE probe: +${deltaKg} kg from source slot ${slot.planned_slot_id}`,
          finalizedAtMs,
        );
      }
    };
    const loggedSetsFromHydration = (sessionId) => db.prepare(hydrationSql).all(sessionId).map((row) => ({
      sourcePlannedSlotId: row.source_planned_slot_id === null ? null : Number(row.source_planned_slot_id),
      movementId: Number(row.movement_id),
      reps: Number(row.reps),
    }));
    const overrideLoads = () => Object.fromEntries(db.prepare(
      'SELECT planned_slot_id,target_load_kg FROM slot_override WHERE planned_slot_id IN (18621,18622) ORDER BY planned_slot_id',
    ).all().map((row) => [Number(row.planned_slot_id), Number(row.target_load_kg)]));

    let apreCollisionRan = false;
    db.exec('BEGIN');
    try {
      db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (18601,'APRE Collision A','squat',1)");
      db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (18602,'APRE Collision B','hinge',1)");
      db.exec('INSERT INTO one_rep_max (movement_id,load_kg,updated_at_ms) VALUES (18601,100,0),(18602,100,0)');
      db.exec("INSERT INTO training_block (block_id,start_date,objective,created_at_ms) VALUES (18600,'2099-12-01','strength',0)");
      db.exec("INSERT INTO block_meta (block_id,macro_block_index,macro_phase,schema_type) VALUES (18600,1,'gpp','APRE')");
      db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (18610,18600,1,1,'lower','accumulation','2099-12-01')");
      db.exec("INSERT INTO planned_session (planned_session_id,block_id,week_index,day_index,focus,phase,session_date) VALUES (18620,18600,2,1,'lower','accumulation','2099-12-08')");
      db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (18611,18610,1,18601,3,5,8),(18612,18610,2,18602,3,5,8)");
      db.exec("INSERT INTO planned_slot (planned_slot_id,planned_session_id,slot_index,movement_id,sets,reps,target_rpe) VALUES (18621,18620,1,18601,3,5,8),(18622,18620,2,18602,3,5,8)");
      db.exec("INSERT INTO slot_override (planned_slot_id,target_load_kg,reason,created_at_ms) VALUES (18621,100,'baseline A',0),(18622,100,'baseline B',0)");
      db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (18630,'2099-12-01',1000)");
      // Source slot B was substituted to movement A. Its 12 reps must not be
      // attributed to source slot A merely because the performed movement collides.
      db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id,original_movement_id) VALUES (18631,18630,0,18601,1,5,'substituted',8,18612,18602)");
      db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (18631,18630,18601,1,12,100,8,1100)");
      db.exec("INSERT INTO set_target (set_id,session_plan_slot_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (18631,18631,'substituted',8,18612,1100)");
      db.exec("INSERT INTO set_dose_target (set_id,target_kind,target_reps) VALUES (18631,'reps',5)");

      const collisionRows = db.prepare(hydrationSql).all(18630);
      const collisionLoggedSets = loggedSetsFromHydration(18630);
      runApreContract(18610, collisionLoggedSets, 2000);
      const afterCollision = overrideLoads();
      a('substituted collision retains source slot B + performed movement A identities',
        collisionRows.length === 1
          && Number(collisionRows[0].source_planned_slot_id) === 18612
          && Number(collisionRows[0].movement_id) === 18601);
      a('substituted reps cannot advance the wrong same-movement source slot',
        afterCollision[18621] === 100 && afterCollision[18622] === 100);

      // Positive control: a real movement-A set attributed to source slot A may
      // advance only movement A's next-week slot by the expected +2.5 kg.
      db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id) VALUES (18632,18630,1,18601,1,5,'planned',8,18611)");
      db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (18632,18630,18601,2,7,100,8,1200)");
      db.exec("INSERT INTO set_target (set_id,session_plan_slot_id,provenance_kind,target_rpe,source_planned_slot_id,created_at_ms) VALUES (18632,18632,'planned',8,18611,1200)");
      db.exec("INSERT INTO set_dose_target (set_id,target_kind,target_reps) VALUES (18632,'reps',5)");
      runApreContract(18610, loggedSetsFromHydration(18630), 3000);
      const afterControl = overrideLoads();
      a('correctly attributed control set advances only its own future slot',
        afterControl[18621] === 102.5 && afterControl[18622] === 100);
      apreCollisionRan = true;
    } finally {
      db.exec('ROLLBACK');
    }
    a('APRE substitution-collision regression completed', apreCollisionRan);
  }
  const setRecordInsertSql = statements.find((sql) => sql.includes('INSERT INTO set_record (session_id, movement_id, set_index'));
  const setTargetInsertSql = statements.find((sql) => sql.includes('INSERT INTO set_target (set_id, session_plan_slot_id'));
  const doseInsertSql = statements.find((sql) => sql.includes('INSERT INTO set_dose_target (set_id, target_kind'));
  a('exact production SQL for all three atomic set rows is exposed',
    Boolean(setRecordInsertSql) && Boolean(setTargetInsertSql) && Boolean(doseInsertSql));
  if (setRecordInsertSql && setTargetInsertSql && doseInsertSql) {
    db.exec('BEGIN');
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (18390,'2099-12-28',1000)");
    db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id) VALUES (18390,18390,0,1,1,5,'planned',8,18390)");
    db.prepare(setRecordInsertSql).run(18390, 1, 1, 5, 20, null, 1100);
    const nullRpeSetId = Number(db.prepare('SELECT last_insert_rowid() AS id').get().id);
    db.prepare(setTargetInsertSql).run(nullRpeSetId, 18390, 'planned', 8, 18390, 1100);
    const nullablePair = db.prepare('SELECT sr.rpe, st.target_rpe FROM set_record sr JOIN set_target st ON st.set_id=sr.set_id WHERE sr.set_id=?').get(nullRpeSetId);
    a('exact production set SQL stores unanswered actual RPE as NULL beside its frozen target',
      nullablePair?.rpe === null && Number(nullablePair?.target_rpe) === 8);
    db.exec('ROLLBACK');

    db.exec('DROP TRIGGER IF EXISTS wo183_poison_dose');
    db.exec("CREATE TEMP TRIGGER wo183_poison_dose BEFORE INSERT ON set_dose_target BEGIN SELECT RAISE(ABORT,'wo18.3 dose poison'); END");
    let dosePoisonThrew = false;
    let poisonedSetId = 0;
    db.exec('BEGIN');
    try {
      db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (18400,'2099-12-29',1000)");
      db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id) VALUES (18400,18400,0,1,1,5,'planned',8,18400)");
      db.prepare(setRecordInsertSql).run(18400, 1, 1, 5, 20, 8, 1100);
      poisonedSetId = Number(db.prepare('SELECT last_insert_rowid() AS id').get().id);
      db.prepare(setTargetInsertSql).run(poisonedSetId, 18400, 'planned', 8, 18400, 1100);
      db.prepare(doseInsertSql).run(poisonedSetId, 'reps', 5, null);
      db.exec('COMMIT');
    } catch {
      dosePoisonThrew = true;
      db.exec('ROLLBACK');
    }
    db.exec('DROP TRIGGER wo183_poison_dose');
    const poisonedChildren = poisonedSetId === 0 ? 0 : Number(db.prepare(`
      SELECT (SELECT count(*) FROM set_record WHERE set_id=?)
           + (SELECT count(*) FROM set_target WHERE set_id=?)
           + (SELECT count(*) FROM set_dose_target WHERE set_id=?) AS c
    `).get(poisonedSetId, poisonedSetId, poisonedSetId).c);
    a('dose snapshot poison aborts the set record + both snapshots atomically',
      dosePoisonThrew && poisonedChildren === 0
        && Number(db.prepare('SELECT count(*) AS c FROM session WHERE session_id=18400').get().c) === 0);
  }

  const outcomeInsertSql = statements.find((sql) => sql.startsWith('INSERT INTO session_outcome'));
  const finalizeSessionSql = statements.find((sql) => sql.includes('UPDATE session SET session_rpe = ?, duration_min = ?'));
  const deleteCheckpointSql = statements.find((sql) => sql.includes('DELETE FROM session_runner_checkpoint WHERE session_id = ?'));
  const openSessionSql = statements.find((sql) => sql.includes('duration_min IS NULL AND started_at_ms IS NOT NULL'));
  a('exact production outcome/finalization/checkpoint SQL is exposed',
    Boolean(outcomeInsertSql) && Boolean(finalizeSessionSql)
      && Boolean(deleteCheckpointSql) && Boolean(openSessionSql));
  if (outcomeInsertSql && finalizeSessionSql && deleteCheckpointSql && openSessionSql) {
    const sessionId = 18500;
    const checkpointJson = '{"version":1,"probe":"wo18.3-exact-resume"}';
    const outcomeArgs = [
      sessionId, 'followed_plan', 'complete', null, 'planned', 'guided', 'beginner',
      1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5000, 1,
    ];
    db.exec('BEGIN');
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (18500,'2099-12-30',1000)");
    db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,planned_reps,provenance_kind,target_rpe,source_planned_slot_id) VALUES (18500,18500,0,1,1,5,'planned',8,18500)");
    db.prepare(`INSERT INTO session_runner_checkpoint
      (session_id,session_mode,phase,current_session_plan_slot_id,current_set_index,
       rest_target_seconds,rest_started_at_ms,runner_state_json,updated_at_ms)
      VALUES (?,'guided','complete',NULL,NULL,0,NULL,?,4444)`).run(sessionId, checkpointJson);
    db.exec('COMMIT');

    const checkpointBefore = db.prepare('SELECT * FROM session_runner_checkpoint WHERE session_id=?').get(sessionId);
    db.exec('DROP TRIGGER IF EXISTS wo183_poison_checkpoint_delete');
    db.exec(`CREATE TEMP TRIGGER wo183_poison_checkpoint_delete
      BEFORE DELETE ON session_runner_checkpoint WHEN OLD.session_id=18500
      BEGIN SELECT RAISE(ABORT,'wo18.3 checkpoint poison'); END`);
    let finalizationPoisonThrew = false;
    db.exec('BEGIN');
    try {
      db.prepare(outcomeInsertSql).run(...outcomeArgs);
      db.prepare(finalizeSessionSql).run(8, 1.5, sessionId);
      db.prepare(deleteCheckpointSql).run(sessionId);
      db.exec('COMMIT');
    } catch {
      finalizationPoisonThrew = true;
      db.exec('ROLLBACK');
    }
    db.exec('DROP TRIGGER wo183_poison_checkpoint_delete');

    const checkpointAfter = db.prepare('SELECT * FROM session_runner_checkpoint WHERE session_id=?').get(sessionId);
    const sessionAfterRollback = db.prepare('SELECT session_rpe,duration_min FROM session WHERE session_id=?').get(sessionId);
    const resumable = db.prepare(openSessionSql).get('2099-12-30');
    a('late checkpoint-delete poison rolls outcome + session finalization back',
      finalizationPoisonThrew
        && db.prepare('SELECT 1 FROM session_outcome WHERE session_id=?').get(sessionId) === undefined
        && sessionAfterRollback?.session_rpe === null
        && sessionAfterRollback?.duration_min === null);
    a('rollback preserves the exact checkpoint and boot-visible unfinished session',
      JSON.stringify(checkpointAfter) === JSON.stringify(checkpointBefore)
        && checkpointAfter?.runner_state_json === checkpointJson
        && Number(resumable?.session_id) === sessionId);

    db.exec('BEGIN');
    db.prepare(outcomeInsertSql).run(...outcomeArgs);
    db.prepare(finalizeSessionSql).run(8, 1.5, sessionId);
    db.prepare(deleteCheckpointSql).run(sessionId);
    db.exec('COMMIT');
    const finalized = db.prepare('SELECT session_rpe,duration_min FROM session WHERE session_id=?').get(sessionId);
    a('same exact SQL succeeds atomically after the poison is removed',
      db.prepare('SELECT outcome_kind FROM session_outcome WHERE session_id=?').get(sessionId)?.outcome_kind === 'followed_plan'
        && Number(finalized?.session_rpe) === 8
        && Number(finalized?.duration_min) === 1.5
        && db.prepare('SELECT 1 FROM session_runner_checkpoint WHERE session_id=?').get(sessionId) === undefined);

    // FK-off cleanup follows the immutable parent-first rule used by resetTrainingData.
    db.exec('DELETE FROM session_plan_slot WHERE session_id=18500');
    db.exec('DELETE FROM session WHERE session_id=18500');
    db.exec('DELETE FROM session_outcome WHERE session_id=18500');
  }

  // --- [T2] latestLoadMap query plan & semantics check ---
  console.log('[latestLoadMap query plan & semantics]');
  const latestLoadSql = statements.find((s) => s.includes('FROM movement m') && s.includes('set_record'));
  a('store exposes latestLoadMap SQL literal', Boolean(latestLoadSql));
  if (latestLoadSql) {
    const eqp = db.prepare(`EXPLAIN QUERY PLAN ${latestLoadSql}`).all();
    const hasScanSetRecord = eqp.some((row) => row.detail && row.detail.includes('SCAN set_record'));
    a('latestLoadMap EXPLAIN QUERY PLAN contains no SCAN set_record', !hasScanSetRecord, JSON.stringify(eqp));

    db.exec('BEGIN');
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (991,'No Set Movement','squat',1)");
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (992,'BW Movement','squat',0)");
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (993,'Weighted Movement','squat',1)");
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (991,'2026-06-01',0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (991,991,992,1,10,0,7.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (992,991,993,1,5,80,7.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (993,991,993,2,5,85.5,8.0,0)");

    const rows = db.prepare(latestLoadSql).all();
    const map = Object.fromEntries(
      rows.filter((r) => r.load_kg !== null).map((r) => [r.movement_id, r.load_kg])
    );

    a('latestLoadMap: zero-set movement (991) is ABSENT', !(991 in map));
    a('latestLoadMap: last-set-was-0 movement (992) is PRESENT with 0', map[992] === 0, `got ${map[992]}`);
    a('latestLoadMap: weighted movement (993) has latest load_kg (85.5)', map[993] === 85.5, `got ${map[993]}`);
    db.exec('ROLLBACK');
  }

  // --- [T3] resolveGoalRung evidence window assertion ---
  console.log('[resolveGoalRung evidence window]');
  const goalRungSql = statements.find((s) => s.includes('WHERE p.progression_group = ? AND s.session_date >= date(?, ?)'));
  a('store exposes bounded resolveGoalRung SQL literal with bound date params', Boolean(goalRungSql));
  if (goalRungSql) {
    db.exec('BEGIN');
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (981,'Window Test Pushup','push_h',0)");
    db.exec("INSERT INTO movement_progression (movement_id,progression_group,progression_rank) VALUES (981,'test_window_group',0)");

    // Session 981: inside 180-day window (today = 2026-06-01, session_date = 2026-05-01)
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (981,'2026-05-01',0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (981,981,981,1,8,0,8.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (982,981,981,2,8,0,8.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (983,981,981,3,8,0,8.0,0)");

    // Session 982: outside 180-day window (today = 2026-06-01, session_date = 2025-10-01)
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (982,'2025-10-01',0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (984,982,981,1,8,0,8.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (985,982,981,2,8,0,8.0,0)");
    db.exec("INSERT INTO set_record (set_id,session_id,movement_id,set_index,reps,load_kg,rpe,logged_at_ms) VALUES (986,982,981,3,8,0,8.0,0)");

    const today = '2026-06-01';
    const windowParam = '-180 days';
    const rowsInside = db.prepare(goalRungSql).all('test_window_group', today, windowParam);
    a('qualifying session inside 180-day window returns sets', rowsInside.length === 3);

    // Delete session inside window and check session outside window
    db.exec("DELETE FROM set_record WHERE session_id = 981");
    db.exec("DELETE FROM session WHERE session_id = 981");
    const rowsOutside = db.prepare(goalRungSql).all('test_window_group', today, windowParam);
    a('byte-identical qualifying session dated outside 180-day window returns NO sets', rowsOutside.length === 0);

    db.exec('ROLLBACK');
  }

  // --- [T5] attestation writer SQL & FK integrity assertion ---
  console.log('[capability attestation SQL & FK integrity]');
  const attestInsertSql = statements.find((s) => s.includes('INSERT INTO movement_capability_attestation'));
  const attestDeleteSql = statements.find((s) => s.includes('DELETE FROM movement_capability_attestation WHERE prerequisite_movement_id'));
  a('store exposes exact attestation INSERT and DELETE SQL statements', Boolean(attestInsertSql) && Boolean(attestDeleteSql));
  if (attestInsertSql && attestDeleteSql) {
    db.exec('BEGIN');
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (971,'Attest Prereq','push_h',0)");
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (972,'Attest Target','push_h',0)");
    db.exec("INSERT INTO movement_capability_edge (prerequisite_movement_id,movement_id,relationship,requires_attestation) VALUES (971,972,'prerequisite',1)");

    db.prepare(attestInsertSql).run(971, 972, 1000);
    const row = db.prepare('SELECT * FROM movement_capability_attestation WHERE prerequisite_movement_id = 971 AND movement_id = 972').get();
    a('attestation row appears with FK integrity', Boolean(row) && Number(row.attested_at_ms) === 1000);

    db.prepare(attestDeleteSql).run(971, 972);
    const rowRevoked = db.prepare('SELECT * FROM movement_capability_attestation WHERE prerequisite_movement_id = 971 AND movement_id = 972').get();
    a('revoke SQL removes attestation row', rowRevoked === undefined);

    db.exec('ROLLBACK');
  }

  // --- [T6] 051 prior-experience lifecycle + state propagation --------------
  console.log('[051 prior-experience lifecycle and context propagation]');
  const experienceUpsertSql = statements.find((s) => s.includes('INSERT INTO movement_prior_experience'));
  const experienceRevokeSql = statements.find((s) => s.includes('UPDATE movement_prior_experience'));
  a('store exposes the reconfirming UPSERT and non-destructive revoke SQL',
    Boolean(experienceUpsertSql) && Boolean(experienceRevokeSql));
  if (experienceUpsertSql && experienceRevokeSql) {
    db.exec('BEGIN');
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (973,'Experience Target','push_v',1)");
    db.prepare(experienceUpsertSql).run(973, 100);
    let declaration = db.prepare('SELECT * FROM movement_prior_experience WHERE movement_id = 973').get();
    a('confirmation creates one active local declaration', declaration?.confirmed_at_ms === 100
      && declaration?.revoked_at_ms === null && declaration?.basis === 'local_user_confirmation');
    db.prepare(experienceRevokeSql).run(200, 973);
    declaration = db.prepare('SELECT * FROM movement_prior_experience WHERE movement_id = 973').get();
    a('revocation preserves the row and records an ordered timestamp', declaration?.confirmed_at_ms === 100
      && declaration?.revoked_at_ms === 200);
    db.prepare(experienceUpsertSql).run(973, 300);
    declaration = db.prepare('SELECT * FROM movement_prior_experience WHERE movement_id = 973').get();
    a('reconfirmation updates the timestamp and clears revocation', declaration?.confirmed_at_ms === 300
      && declaration?.revoked_at_ms === null);
    db.exec('ROLLBACK');
  }
  a('training-data reset deletes declarations but block/profile-slot wipes preserve them',
    src.includes("d.executeSync('DELETE FROM movement_prior_experience')")
      && !src.slice(src.indexOf('const runBlockWipe ='), src.indexOf('const defaultUiPreferences'))
        .includes('movement_prior_experience')
      && !src.slice(src.indexOf('switchProfile: (slotId)'), src.indexOf('resolveGoalRung:'))
        .includes('movement_prior_experience'));
  a('availability revision is independent of refreshVector and updates on declarations, attestations, imports, finalization, and reset',
    (src.match(/movementAvailabilityRevision: state\.movementAvailabilityRevision \+ 1/g) ?? []).length >= 5
      && src.includes('movementAvailabilityRevision: get().movementAvailabilityRevision + 1')
      && !src.slice(
        src.indexOf('  confirmMovementPriorExperience: (movementId, context) => {'),
        src.indexOf('  // --- Coach Mode (Phase 15)'),
      )
        .includes('refreshVector()'));
  const startBody = src.slice(src.indexOf('startSession: (repeatPlanned, plannedSessionId)'), src.indexOf('selectMovement: (movementId)'));
  a('start computes consumePlan before validating only the plan it will consume',
    startBody.indexOf('const consumePlan') >= 0
      && startBody.indexOf('const planToConsume') > startBody.indexOf('const consumePlan')
      && startBody.indexOf('planToConsume !== null && planToConsume.slots.some') > startBody.indexOf('const planToConsume'));
  a('Beginner routine provenance survives source-template deletion and still blocks start',
    startBody.includes('SELECT psm.routine_template_id, prc.routine_day_index')
      && startBody.includes("routineProvenance !== undefined && profile.training_age === 'beginner'")
      && !startBody.includes("profile.training_age === 'beginner' && routineProvenance?.routine_template_id"));
  a('routine start fails closed when source roles are missing, ambiguous, or no longer eligible',
    startBody.includes('const frozenTemplateRoles =')
      && startBody.includes('const currentRoleEligibility = routineRoleEligibility(d)')
      && startBody.includes('isRoutineRoleSnapshotExecutable('));
  a('routine start revalidates the frozen contextual family role contract',
    startBody.includes('const planningContract = routinePlanningContract(d)')
      && startBody.includes('contextualRoutineRoles(')
      && startBody.includes('planned_slot_routine_decision'));
  a('active sessions persist one frozen access context and restoration derives planned focus or free-form weight room',
    src.includes('activeSessionAccessContext: executionContext')
      && src.includes('activeSessionAccessContext: restoredAccessContext')
      && src.includes("restoredOrigin?.origin_kind === 'planned'")
      && src.includes("? accessContextForBlockFocus(restoredOrigin.focus as BlockFocus)")
      && src.includes(": 'weight_room'"));

  // --- [T7] logSet access boundary: ORDERING pin -----------------------------
  // The behaviour is proved executably against the real store, the real
  // migration chain and the real capability law in
  // apps/mobile/test/components/SessionAccessBoundary.test.js. What a
  // behavioural test can only show indirectly is WHERE the guard sits, so pin
  // the ordering here: after the identity/halt checks, before the runner
  // advance, and before the write transaction opens.
  console.log('[logSet store-boundary access revalidation]');
  const logSetAccessBody = src.slice(src.indexOf('  logSet: (movementId, reps, loadKg, rpe,'), src.indexOf('  deleteSet: (setId)'));
  const atGuard = logSetAccessBody.indexOf('const logAccessContext = executionContextForState(state);');
  const atVerdict = logSetAccessBody.indexOf('const logAvailability = capabilityMovementAvailability(');
  const atIdentity = logSetAccessBody.indexOf("set({ error: 'This set is not the current session step.' });");
  const atHalt = logSetAccessBody.indexOf("set({ error: 'Training is halted. Finish the session before logging more work.' });");
  const atAdvance = logSetAccessBody.indexOf('advanceSessionRunner(state.runner, {');
  const atBegin = logSetAccessBody.indexOf("d.executeSync('BEGIN');");
  a('logSet resolves the frozen access context and one shared capability verdict',
    atGuard >= 0 && atVerdict >= 0);
  a('logSet revalidates AFTER the slot-identity and halt guards',
    atHalt >= 0 && atIdentity >= 0 && atGuard > atIdentity && atGuard > atHalt);
  a('logSet revalidates BEFORE the runner advance and before the write transaction',
    atAdvance > atVerdict && atBegin > atVerdict);
  a('logSet fails closed on a missing verdict and never infers a fallback context',
    logSetAccessBody.includes("if (logAvailability?.state !== 'available') {")
      && logSetAccessBody.includes('set({ error: formatTeachingOnlyReason(logAvailability) });')
      && logSetAccessBody.includes('The active session access context cannot be verified. Reopen the session before logging more work.')
      && !/logAccessContext\s*(\?\?|\|\|)\s*'weight_room'/.test(logSetAccessBody));
  a('logSet feeds the shared law the live profile, niggles and prior-experience declarations',
    logSetAccessBody.includes('state.movements,')
      && logSetAccessBody.includes('state.profile,')
      && logSetAccessBody.includes('new Set(state.activePriorExperienceMovementIds),')
      && logSetAccessBody.includes('safetyExcludedMovementIdsFor(state.movements, state.profile, state.niggles),'));

  // --- [F3] Gate count & documentation drift assertion ---
  console.log('[documentation & CI gate count drift check]');
  const pkgJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
  const verifyCiScript = pkgJson.scripts['verify:ci'] ?? '';
  const verifyComponentsScript = pkgJson.scripts['verify:components'] ?? '';
  const verifyInvocations = (verifyCiScript
    .match(/npm run verify:(?!all\b|ci\b|release\b)[a-z0-9-]+/g) ?? []).length;

  const agentWorkflowContent = readFileSync(join(ROOT, 'AGENT_WORKFLOW.md'), 'utf-8');
  const ciYmlContent = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf-8');

  const workflowMatch = agentWorkflowContent.match(/npm run verify:ci\s+#\s+(\d+)\s+gates/);
  const workflowGateCount = workflowMatch ? Number(workflowMatch[1]) : null;

  const ciMatches = Array.from(ciYmlContent.matchAll(/\((\d+)\s+gates/g));
  const ciGateCounts = ciMatches.map((m) => Number(m[1]));

  // 23 since verify:preparation joined the suite (session-time contract + preparation policy);
  // 24 since verify:native-config (static iOS/native contract, 2026-10-04 integration).
  // 25 since verify:beta-citations (closed-beta filing citation contract).
  // 26 since verify:beta-reader (its pinned schema version went stale unseen).
  a('verify:ci script invokes exactly 26 verify:* targets', verifyInvocations === 26, `got ${verifyInvocations}`);
  a('verify:components bypasses stale transformed migration caches',
    /(?:^|\s)--no-cache(?:\s|$)/.test(verifyComponentsScript), verifyComponentsScript);
  a('AGENT_WORKFLOW.md documents exact verify:ci gate count', workflowGateCount === verifyInvocations, `documented ${workflowGateCount}, actual ${verifyInvocations}`);
  a('ci.yml documents exact verify:ci gate count at all occurrences', ciGateCounts.length >= 1 && ciGateCounts.every((c) => c === verifyInvocations), `ci.yml counts: ${ciGateCounts.join(',')}`);

  // --- [F3b] merge-vs-release separation (ratified 2026-08-24) --------------
  // verify:ci is the DETERMINISTIC host suite and must be green to merge.
  // verify:release adds the two checks CI structurally cannot make honestly:
  // the ratified memory contract [A] and measured device evidence [D], which
  // needs an authorized packet no runner possesses. Keeping them in separate
  // scripts is the whole point; silently folding either back into verify:ci,
  // or quietly dropping one from verify:release, is the drift this gate exists
  // to catch.
  const releaseScript = pkgJson.scripts['verify:release'] ?? '';
  const ciScript = pkgJson.scripts['verify:ci'] ?? '';
  a('verify:release builds on verify:ci rather than restating it',
    releaseScript.includes('npm run verify:ci'), releaseScript);
  a('verify:release adds the memory contract [A]/[D] gate',
    releaseScript.includes('npm run verify:memory-contract'), releaseScript);
  a('verify:release adds the REAL candidate APK gate',
    releaseScript.includes('npm run verify:qa-candidate'), releaseScript);
  a('verify:ci does NOT contain the memory contract or the real-APK gate',
    !ciScript.includes('verify:memory-contract') && !ciScript.includes('verify:qa-candidate'),
    ciScript.slice(0, 80));
  a('verify:ci DOES contain the deterministic memory + QA fixtures',
    ciScript.includes('npm run verify:memory-fixtures') && ciScript.includes('npm run verify:qa-artifact'));
  a('verify:all remains a strict alias for verify:release, never a weaker set',
    (pkgJson.scripts['verify:all'] ?? '').trim() === 'npm run verify:release',
    pkgJson.scripts['verify:all'] ?? '(absent)');

  // --- [F3c] CI workflow STRUCTURE, not just its labels --------------------
  // Delegated to tools/verify_ci_structure.mjs, which is PURE and has its own
  // falsifiers (tools/test_verify_ci_structure.mjs). The inline version of this
  // gate proved the gate command APPEARED and RAN, but not that its failure
  // stopped anything: `continue-on-error:` and a job-level `if:` each removed
  // its effect while leaving every asserted string in place (Hermes r5 H-2).
  // A gate with no fixtures is a gate nobody has tried to break, so the checks
  // now live somewhere they can be attacked directly.
  const ciStructure = checkWorkflowStructure(ciYmlContent, { gateCount: verifyInvocations });
  a('CI workflow structure: candidate is built, GATED and published, and the gate can fail',
    ciStructure.ok, ciStructure.problems.join(' | ').slice(0, 200));
  a('CI structure gate identified the prerequisite job',
    ciStructure.observed.prereq !== null, String(ciStructure.observed.prereq));

  // --- [F3d] npm install-script policy -------------------------------------
  // A package with an install script runs arbitrary code on `npm install`,
  // before any test does. npm >= 11.6 refuses to run one that is not reviewed
  // in `allowScripts`. That refusal is only real if the map is pinned, agrees
  // with the lockfile IN BOTH DIRECTIONS, and `.npmrc` makes it strict.
  //
  // This gate was DELETED by a text splice during the round-6 CI-structure
  // extraction (Hermes r6, R6-1). Nothing went red; only the total check count
  // moved, 618 -> 600. It is restored here against the real manifests, and its
  // logic now lives in a module with its own falsifiers
  // (tools/test_verify_install_scripts.mjs) so that removing it again fails a
  // test instead of quietly subtracting nine checks.
  const installPolicy = checkInstallScriptPolicy({
    pkgJson,
    lockJson: JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8')),
    npmrc: existsSync(join(ROOT, '.npmrc')) ? readFileSync(join(ROOT, '.npmrc'), 'utf-8') : '',
  });
  for (const { label, ok: passed, detail } of installPolicy.checks) a(label, passed, detail);

  const androidBuildContent = readFileSync(join(ROOT, 'apps', 'mobile', 'android', 'app', 'build.gradle'), 'utf-8');
  const releaseBuildBlock = androidBuildContent.slice(androidBuildContent.lastIndexOf('release {'));
  const signingNames = [
    'AK_UPLOAD_STORE_FILE', 'AK_UPLOAD_STORE_PASSWORD',
    'AK_UPLOAD_KEY_ALIAS', 'AK_UPLOAD_KEY_PASSWORD',
  ];
  a('Android release build never uses the committed debug signing config',
    !releaseBuildBlock.includes('signingConfig signingConfigs.debug'));
  a('Android release signing requires all four external secret inputs',
    signingNames.every((name) => androidBuildContent.includes(name))
      && androidBuildContent.includes('Release signing is not configured.')
      && androidBuildContent.includes('gradle.taskGraph.whenReady'));
  a('CI artifacts are debug-signed only and never invoke assembleRelease',
    ciYmlContent.includes('assembleDebug')
      && ciYmlContent.includes('athlete-kinetics-debug-qa-apk')
      && ciYmlContent.includes('athlete-kinetics-qa-candidate-apk')
      && !ciYmlContent.includes('assembleRelease'));

  const gitignoreContent = readFileSync(join(ROOT, '.gitignore'), 'utf-8');
  a('upload keystores and local release credentials are ignored',
    gitignoreContent.includes('*.jks')
      && gitignoreContent.includes('**/keystore.properties')
      && gitignoreContent.includes('.env.release'));

  const profileScreenContent = readFileSync(join(ROOT, 'apps', 'mobile', 'src', 'screens', 'ProfileScreen.tsx'), 'utf-8');
  a('ATHLETE surface carries visible medical-device and medical-advice positioning',
    profileScreenContent.includes('not medical advice')
      && profileScreenContent.includes('It is not a medical device.'));

  // --- [T11] _chain_projection.sql.tpl equivalence check ---
  console.log('[SQL chain projection template equivalence check]');
  const tplPath = join(SCHEMA_DIR, '_chain_projection.sql.tpl');
  const tplSql = readFileSync(tplPath, 'utf-8');
  a('_chain_projection.sql.tpl contains WITH RECURSIVE walk', tplSql.includes('WITH RECURSIVE'));
  a('_chain_projection.sql.tpl deletes existing rows before insert', tplSql.includes('DELETE FROM movement_progression;'));

  db.exec(tplSql);
  const sqlProgressionRows = db.prepare('SELECT movement_id, progression_group, progression_rank FROM movement_progression ORDER BY progression_group, progression_rank').all();
}

// --- [049] the store's movement query, prepared against the LIVE schema ------
// MOVEMENT_LIBRARY_SQL is passed to executeSync by NAME, so the literal-scraping
// pass above never sees it. Extract and prepare it explicitly: a typo in the
// movement_scope LEFT JOIN would otherwise only surface on a device.
console.log('[049 movement library query + full-body scope projection]');
{
  const literal = src.match(/const MOVEMENT_LIBRARY_SQL = `([\s\S]*?)`;/);
  check('MOVEMENT_LIBRARY_SQL literal located in the store', literal !== null);
  if (literal !== null) {
    const librarySql = literal[1];
    try {
      const columns = db.prepare(librarySql).all();
      check('MOVEMENT_LIBRARY_SQL prepares and runs against the live 001-049 schema', true);
      check('the query projects a scope column for all 300 movements',
        columns.length === 300 && columns.every((row) => 'scope' in row),
        `${columns.length} rows`);
      const scoped = columns.filter((row) => row.scope === 'full_body').map((row) => row.name).sort();
      check('exactly the two ratified Turkish Get-Ups project scope full_body',
        JSON.stringify(scoped) === JSON.stringify([
          'Kettlebell Turkish Get-Up', 'Kettlebell Turkish Get-Up (Lunge style)']),
        JSON.stringify(scoped));
      check('every unscoped movement projects scope NULL (LEFT JOIN, row absent = not scoped)',
        columns.filter((row) => row.scope !== 'full_body').every((row) => row.scope === null));
      check('the scope LEFT JOIN adds no duplicate rows (one legal scope value per movement)',
        new Set(columns.map((row) => row.movement_id)).size === columns.length);
    } catch (e) {
      check(`MOVEMENT_LIBRARY_SQL prepares against the live schema — ${e instanceof Error ? e.message : e}`, false);
    }
  }
  a('movementFromRow narrows scope to the single legal value',
    /scope: r\.scope === 'full_body' \? 'full_body' : null/.test(src));
  a('both generator projections cross the null -> undefined boundary explicitly',
    (src.match(/scope: m\.scope \?\? undefined/g) ?? []).length === 2);
}

// --- [O3] fail-closed inventory parsing (the specialist-equipment guarantee) --
console.log('[O3 fail-closed equipment inventory parsing]');
{
  const requireCjs = createRequire(import.meta.url);
  const { inventoryFromRowCell, inventoryFromSnapshot, inventoryToSnapshot } = requireCjs(
    join(ROOT, 'apps', 'mobile', 'test', '.build', 'equipmentInventory.js'));
  const { EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS, SPECIALIST_EQUIPMENT_ITEMS, EQUIPMENT_PRESETS, DEFAULT_PROFILE } =
    requireCjs(join(ROOT, 'packages', 'inference', 'test', '.build', 'types.js'));
  const parseInventory = (json) => inventoryFromRowCell(json, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS);
  const eq = (a2, b2) => JSON.stringify(a2) === JSON.stringify(b2);

  check('the specialist vocabulary is a strict, non-empty subset of the persisted union',
    SPECIALIST_EQUIPMENT_ITEMS.length > 0
      && SPECIALIST_EQUIPMENT_ITEMS.every((i) => EQUIPMENT_ITEMS.includes(i))
      && SPECIALIST_EQUIPMENT_ITEMS.every((i) => !STANDARD_EQUIPMENT_ITEMS.includes(i))
      && EQUIPMENT_ITEMS.length === STANDARD_EQUIPMENT_ITEMS.length + SPECIALIST_EQUIPMENT_ITEMS.length);
  check('malformed inventory JSON falls back to STANDARD items and grants no specialist item',
    eq(parseInventory('{not json'), [...STANDARD_EQUIPMENT_ITEMS]),
    JSON.stringify(parseInventory('{not json')));
  const nonArrays = ['{}', '"x"', '7', 'null', 'true', '{"boards":true}'];
  check('every non-array inventory cell falls back to STANDARD items, granting no specialist item',
    nonArrays.every((json) => eq(parseInventory(json), [...STANDARD_EQUIPMENT_ITEMS])
      && SPECIALIST_EQUIPMENT_ITEMS.every((i) => !parseInventory(json).includes(i))),
    nonArrays.join(' '));
  check('DEFAULT_PROFILE grants no specialist equipment',
    SPECIALIST_EQUIPMENT_ITEMS.every((i) => !DEFAULT_PROFILE.equipment_inventory.includes(i))
      && eq(DEFAULT_PROFILE.equipment_inventory, [...STANDARD_EQUIPMENT_ITEMS]));
  check('the full_gym preset grants no specialist equipment',
    eq(EQUIPMENT_PRESETS.full_gym, STANDARD_EQUIPMENT_ITEMS));
  check('no preset anywhere grants specialist equipment',
    Object.values(EQUIPMENT_PRESETS).every((bundle) =>
      SPECIALIST_EQUIPMENT_ITEMS.every((i) => !bundle.includes(i))));
  check('unknown persisted items are dropped rather than carried into the CHECK domain',
    eq(parseInventory(JSON.stringify(['sled', 'boards', 'mats'])), ['mats', 'boards']));

  // --- the two REAL persistence boundaries, driven through live SQLite -------
  // These write to athlete_profile / profile_slot and read back out, so the
  // claim being proved is "survives persistence", not "the parser is a
  // function". The helpers below are the exact ones useStore calls at
  // profileFromRow / profileToJsonString / profileFromJsonString; the
  // source-text guards afterwards keep the test from drifting off production.
  const CANONICAL_WITH_BOARDS = ['barbell', 'bands', 'boards'];
  const hydrateProfileRow = (cell) => {
    db.exec('BEGIN');
    db.prepare('UPDATE athlete_profile SET equipment_inventory = ? WHERE profile_id = 1').run(cell);
    const row = db.prepare('SELECT equipment_inventory FROM athlete_profile WHERE profile_id = 1').get();
    db.exec('ROLLBACK');
    return inventoryFromRowCell(row.equipment_inventory, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS);
  };
  const slotRoundTrip = (inventory) => {
    // SAVE: exactly what profileToJsonString writes into profile_slot.profile_json.
    const snapshot = JSON.stringify({
      objective: 'gpp', training_age: 'intermediate', weekly_frequency: 4,
      max_sessions_per_day: 1, session_duration_cap_min: 90, base_rpe_cap: 9.0,
      target_energy_system: 'hybrid', progression_methodology: 'autoregulated',
      injury_flags: [], mobility_limits: [],
      equipment_inventory: inventoryToSnapshot(inventory),
    });
    db.exec('BEGIN');
    db.prepare('UPDATE profile_slot SET profile_json = ?, updated_at_ms = ? WHERE slot_id = 1')
      .run(snapshot, 1);
    // LOAD: read the row back and parse it as profileFromJsonString does.
    const row = db.prepare('SELECT profile_json FROM profile_slot WHERE slot_id = 1').get();
    db.exec('ROLLBACK');
    const parsed = JSON.parse(row.profile_json);
    return inventoryFromSnapshot(parsed.equipment_inventory, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS);
  };

  const hydrated = hydrateProfileRow(JSON.stringify(['boards', 'bands', 'barbell']));
  check('an explicit boards selection survives athlete_profile hydration, in canonical order',
    eq(hydrated, CANONICAL_WITH_BOARDS), JSON.stringify(hydrated));
  const slotted = slotRoundTrip(CANONICAL_WITH_BOARDS);
  check('an explicit boards selection survives a real profile_slot save then load',
    eq(slotted, CANONICAL_WITH_BOARDS), JSON.stringify(slotted));
  check('the slot round trip preserves canonical order even when saved out of order',
    eq(slotRoundTrip(['boards', 'barbell', 'bands']), CANONICAL_WITH_BOARDS));
  check('boards survives a profile_slot -> athlete_profile -> profile_slot cycle',
    eq(slotRoundTrip(hydrateProfileRow(JSON.stringify(slotRoundTrip(CANONICAL_WITH_BOARDS)))),
      CANONICAL_WITH_BOARDS));
  check('an empty inventory stays empty across BOTH boundaries, never repopulated',
    eq(hydrateProfileRow('[]'), []) && eq(slotRoundTrip([]), []));
  // Damage at either boundary must recover to STANDARD only — no boards.
  // The 007 column CHECK is the first line: json_valid() means a non-JSON cell
  // can never be STORED, so the parser's malformed-JSON branch is defence in
  // depth for values that predate the CHECK or arrive by direct edit. The
  // reachable damage through SQL is "valid JSON that is not an array".
  let nonJsonRejected = false;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE athlete_profile SET equipment_inventory = ? WHERE profile_id = 1').run('{not json');
  } catch { nonJsonRejected = true; }
  db.exec('ROLLBACK');
  check('007 json_valid CHECK refuses to store a non-JSON inventory cell at all', nonJsonRejected);
  check('the parser still fails closed if a non-JSON cell ever reaches it (defence in depth)',
    eq(parseInventory('{not json'), [...STANDARD_EQUIPMENT_ITEMS]));
  const storableDamage = ['{}', '"x"', '7', 'null', '{"boards":true}', '{"0":"boards"}'];
  check('a storable non-array athlete_profile cell hydrates to STANDARD items and grants no boards',
    storableDamage.every((cell) => eq(hydrateProfileRow(cell), [...STANDARD_EQUIPMENT_ITEMS])),
    storableDamage.join(' '));
  // Two distinct slot-damage shapes, with deliberately different results —
  // both fail closed, one strictly harder than the other:
  //   ABSENT  (missing key / null)  -> [] via the `?? []` coercion. "Own
  //                                    nothing" is the strictest outcome there
  //                                    is, so this is safe by construction.
  //   PRESENT but not an array      -> the STANDARD recovery set. This was the
  //                                    live hole: it used to return the FULL
  //                                    union and would now have granted boards.
  const loadSnapshot = (value) =>
    inventoryFromSnapshot(value, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS);
  check('an absent or null profile_slot inventory loads to the empty set, not a granted default',
    [undefined, null].every((value) => eq(loadSnapshot(value), [])));
  const nonArraySnapshots = [{}, 'boards', 7, { boards: true }, true];
  check('a present-but-non-array profile_slot inventory loads to STANDARD items',
    nonArraySnapshots.every((value) => eq(loadSnapshot(value), [...STANDARD_EQUIPMENT_ITEMS])),
    JSON.stringify(nonArraySnapshots));
  check('NO damaged profile_slot inventory shape grants boards, whichever branch it takes',
    [undefined, null, ...nonArraySnapshots].every((value) =>
      SPECIALIST_EQUIPMENT_ITEMS.every((i) => !loadSnapshot(value).includes(i))));
  check('a slot whose JSON omits equipment_inventory entirely grants nothing at all', (() => {
    db.exec('BEGIN');
    db.prepare('UPDATE profile_slot SET profile_json = ? WHERE slot_id = 1')
      .run(JSON.stringify({ objective: 'gpp', training_age: 'elite' }));
    const row = db.prepare('SELECT profile_json FROM profile_slot WHERE slot_id = 1').get();
    db.exec('ROLLBACK');
    return eq(loadSnapshot(JSON.parse(row.profile_json).equipment_inventory), []);
  })());
  check('the snapshot writer COPIES the inventory (a later mutation cannot reach a saved slot)', (() => {
    const live = ['barbell', 'boards'];
    const saved = inventoryToSnapshot(live);
    live.push('mats');
    return eq(saved, ['barbell', 'boards']);
  })());
  // Production-drift guards: the helpers exercised above must be the ones the
  // store actually calls at each boundary.
  a('profileFromRow hydrates through inventoryFromRowCell',
    /inventoryFromRowCell\(json, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS\)/.test(src)
      && /equipment_inventory: parseInventory\(r\.equipment_inventory\)/.test(src));
  a('profileToJsonString saves through inventoryToSnapshot',
    /equipment_inventory: inventoryToSnapshot\(p\.equipment_inventory\)/.test(src));
  a('profileFromJsonString loads through inventoryFromSnapshot',
    /equipment_inventory: inventoryFromSnapshot\(\s*o\.equipment_inventory, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS,?\s*\)/.test(src));

  // SQL defaults are already standard-only and must stay that way as the union
  // widens — pinned here so nothing silently backfills a specialist item.
  const sql007 = readFileSync(join(SCHEMA_DIR, '007_program_engine.sql'), 'utf-8');
  const columnDefault = sql007.match(/equipment_inventory\s+TEXT NOT NULL DEFAULT\s+'(\[[^']+\])'/)?.[1];
  const legacyFullGym = sql007.match(/ELSE '(\[[^']+\])'/)?.[1];
  check('007 athlete_profile inventory default is exactly the STANDARD set',
    columnDefault === JSON.stringify(STANDARD_EQUIPMENT_ITEMS), String(columnDefault));
  check("007 legacy equipment_access 'full_gym' branch is exactly the STANDARD set",
    legacyFullGym === JSON.stringify(STANDARD_EQUIPMENT_ITEMS), String(legacyFullGym));

  // Live SQL proof: the persisted domain must ACCEPT a specialist item even
  // though nothing defaults to it — otherwise an explicit opt-in could never
  // be stored against a movement.
  const boardPress = db.prepare("SELECT movement_id FROM movement WHERE name = 'Board Press'").get();
  check('the persisted movement_equipment domain accepts the specialist item',
    Number(db.prepare('SELECT COUNT(*) AS c FROM movement_equipment WHERE movement_id = ? AND item = ?')
      .get(boardPress.movement_id, 'boards').c) === 1);
}

// --- [Calibration Policy v1: 21-Day Return Check-in] -------------------------
// The check-in is an ACKNOWLEDGEMENT prompt. Numerical return modifiers are
// deferred under the ratification, so the decisive assertions here are the
// negative ones: no modifier value, no dose write, no plan regeneration.
{
  console.log('[Calibration Policy v1: 21-Day Return Check-in]');
  check('useStore imports evaluateReturn from @ak/inference',
    /import \{[^}]*evaluateReturn[^}]*\} from '@ak\/inference'/.test(src));
  check('useStore defines returnCheckin state and the two ratified actions',
    /returnCheckin: ReturnCheckinState \| null/.test(src) &&
    /refreshReturnCheckin: \(\) => void/.test(src) &&
    /confirmReturnCheckin: \(action: ReturnAction\) => void/.test(src) &&
    /dismissReturnCheckin: \(\) => void/.test(src));
  check('useStore persists acknowledgements with INSERT OR IGNORE (one row per detected gap)',
    /INSERT OR IGNORE INTO return_checkin_ack\s*\n?\s*\(last_qualifying_date, acknowledged_action, acknowledged_at_ms\)/.test(src));
  check('useStore wipes return_checkin_ack in resetTrainingData',
    /DELETE FROM return_checkin_ack/.test(src));

  // Qualifying evidence = a session carrying at least one logged set OR eligible
  // imported history with sets. A bare session shell is not training evidence.
  // R6: the imported branch requires BOTH integrity verification and the explicit
  // readiness_eligible policy flag. 029's CHECK is (readiness_eligible = 0 OR
  // verified = 1), so eligibility implies verification but never the converse —
  // "verified = 1" alone admitted readiness-ineligible imports.
  const qualifyingSql = (() => {
    const i = src.indexOf('SELECT MAX(qualifying_date) AS max_date FROM (');
    return i < 0 ? '' : stripComments(src.slice(i, src.indexOf(')`', i) + 1)).replace(/\s+/g, ' ');
  })();
  check('the layoff gap is measured from local sessions WITH sets and READINESS-ELIGIBLE verified imports WITH sets',
    qualifyingSql.includes('FROM session s WHERE EXISTS (SELECT 1 FROM set_record r WHERE r.session_id = s.session_id)')
    && qualifyingSql.includes('UNION ALL')
    && qualifyingSql.includes('FROM history_import_session his')
    && qualifyingSql.includes('WHERE hi.verified = 1 AND hi.readiness_eligible = 1')
    && qualifyingSql.includes('EXISTS (SELECT 1 FROM history_import_set hiset'),
    qualifyingSql.slice(0, 80));

  // Behavioral test: imported-only athlete within 21 days vs beyond 21 days, newer wins
  const testDb = new DatabaseSync(':memory:');
  for (const f of SCHEMA_FILES) {
    testDb.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
  }
  // Execute the PRODUCTION literal, not a copy. The previous hand-maintained
  // duplicate silently went stale when the production predicate changed, so the
  // behavioural cases below were exercising SQL the app no longer runs.
  const qualQuery = (() => {
    const i = src.indexOf('SELECT MAX(qualifying_date) AS max_date FROM (');
    return src.slice(i, src.indexOf(')`', i) + 1); // +1 keeps the closing paren
  })();
  check('behavioural cases execute the production qualifying SQL, not a copy',
    qualQuery.includes('hi.readiness_eligible = 1'), `${qualQuery.length} chars extracted`);

  // 1. Unverified import -> null
  testDb.prepare("INSERT INTO history_import (history_import_id, content_fingerprint, format_version, verified, readiness_eligible, created_at_ms) VALUES (1, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'AK_HISTORY_V1', 0, 0, 1000)").run();
  testDb.prepare("INSERT INTO history_import_session (history_import_session_id, history_import_id, source_ordinal, session_date, source_line) VALUES (1, 1, 1, '2026-07-10', 1)").run();
  testDb.prepare("INSERT INTO history_import_set (history_import_set_id, history_import_session_id, movement_id, set_index, reps, load_kg, source_line) VALUES (1, 1, 1, 1, 5, 100, 1)").run();
  check('unverified import is not qualifying evidence', testDb.prepare(qualQuery).get().max_date === null);

  // 2. R6 truth table. 029's CHECK is (readiness_eligible = 0 OR verified = 1),
  // so the (0,1) row is unreachable by construction and fail-closed by the
  // schema itself; the decisive new row is (1,0) — verified but NOT readiness
  // eligible — which previously qualified and must not.
  const setFlags = (v, e) => testDb.prepare(
    'UPDATE history_import SET verified = ?, readiness_eligible = ? WHERE history_import_id = 1',
  ).run(v, e);
  const qualifies = () => testDb.prepare(qualQuery).get().max_date === '2026-07-10';

  setFlags(0, 0);
  check('R6 truth table (verified=0, eligible=0): does NOT qualify', !qualifies());
  setFlags(1, 0);
  check('R6 truth table (verified=1, eligible=0): does NOT qualify — the regression', !qualifies());
  setFlags(1, 1);
  check('R6 truth table (verified=1, eligible=1): qualifies', qualifies());
  check('R6 (verified=0, eligible=1) is unreachable — 029 CHECK fails closed', (() => {
    try { setFlags(0, 1); return false; } catch { setFlags(1, 1); return true; }
  })());

  // A readiness-INELIGIBLE verified import must still be able to support
  // capability evidence: that is a different policy domain and is deliberately
  // unchanged. Proven against the production capability read.
  const capQuery = (() => {
    const i = src.indexOf('SELECT ice.history_import_session_id');
    return src.slice(i, src.indexOf('`)', i));
  })();
  setFlags(1, 0);
  check('a verified but readiness-INELIGIBLE import still qualifies for capability evidence',
    capQuery.includes('hi.verified = 1') && !capQuery.includes('readiness_eligible')
    && !qualifies());
  setFlags(1, 1);

  // 3. Local session older than imported -> imported (newer) wins
  testDb.prepare("INSERT INTO session (session_id, session_date) VALUES (101, '2026-06-01')").run();
  testDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, logged_at_ms) VALUES (201, 101, 1, 1, 5, 80, 1000)").run();
  check('imported history newer than local session wins',
    testDb.prepare(qualQuery).get().max_date === '2026-07-10');

  // 4. Local session newer than imported -> local wins
  testDb.prepare("INSERT INTO session (session_id, session_date) VALUES (102, '2026-07-14')").run();
  testDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, logged_at_ms) VALUES (202, 102, 1, 1, 5, 85, 2000)").run();
  check('local session newer than imported history wins',
    testDb.prepare(qualQuery).get().max_date === '2026-07-14');

  // NEGATIVE INVARIANTS — the ratification forbids an automatic dose change.
  const confirmFn = stripComments((() => {
    const i = src.indexOf('confirmReturnCheckin: (action)');
    const j = src.indexOf('dismissReturnCheckin: () => {', i);
    return i >= 0 && j > i ? src.slice(i, j) : '';
  })());
  check('confirmReturnCheckin body was located for the negative invariants', confirmFn.length > 0);
  check('NO return modifier constant exists anywhere in the store',
    !/week1LoadMultiplier|week1RpeCap|FRESH_BLOCK_MODIFIER/.test(src));
  check('acknowledging NEVER regenerates the block', !/generateNewBlock\(/.test(confirmFn));
  check('acknowledging writes ONLY the ack ledger (no dose or plan table)',
    [...confirmFn.matchAll(/(?:INSERT(?:\s+OR\s+IGNORE)?\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)]
      .every((m) => m[1] === 'return_checkin_ack'));
  check('generateNewBlock takes no dose-modifier parameter',
    /generateNewBlock: \(schemaType\?: SchemaType\) => void/.test(src)
    && /generateNewBlock: \(schemaType = 'LINEAR'\) => \{/.test(src));

  db.prepare(`
    INSERT INTO return_checkin_ack (last_qualifying_date, acknowledged_action, acknowledged_at_ms)
    VALUES ('2026-07-01', 'review_first_session', ?)
  `).run(Date.now());
  const ackRow = db.prepare(
    "SELECT * FROM return_checkin_ack WHERE last_qualifying_date = '2026-07-01'").get();
  check('return_checkin_ack inserts and selects correctly',
    ackRow !== undefined && ackRow.acknowledged_action === 'review_first_session');

  // INSERT OR IGNORE keyed on the qualifying date is what suppresses a re-prompt
  // for the SAME detected gap.
  db.prepare(`
    INSERT OR IGNORE INTO return_checkin_ack (last_qualifying_date, acknowledged_action, acknowledged_at_ms)
    VALUES ('2026-07-01', 'continue_plan', ?)
  `).run(Date.now());
  const ackCount = db.prepare(
    "SELECT COUNT(*) AS c FROM return_checkin_ack WHERE last_qualifying_date = '2026-07-01'").get().c;
  check('a second acknowledgement for the same gap is ignored, not duplicated',
    Number(ackCount) === 1, `${ackCount} rows`);

  // --- Step 4b: Athlete Isolation Test with Per-Athlete DB Files ------------
  const isoDir = mkdtempSync(join(tmpdir(), 'ak-athlete-isolation-'));
  const fileA = join(isoDir, 'athlete_a.db');
  const fileB = join(isoDir, 'athlete_b.db');
  const dbAthleteA = new DatabaseSync(fileA);
  const dbAthleteB = new DatabaseSync(fileB);
  for (const f of SCHEMA_FILES) {
    const sql = readFileSync(join(SCHEMA_DIR, f), 'utf-8');
    dbAthleteA.exec(sql);
    dbAthleteB.exec(sql);
  }
  dbAthleteA.prepare(`
    INSERT INTO return_checkin_ack (last_qualifying_date, acknowledged_action, acknowledged_at_ms)
    VALUES ('2026-06-01', 'continue_plan', 12345)
  `).run();
  dbAthleteB.prepare(`
    INSERT INTO return_checkin_ack (last_qualifying_date, acknowledged_action, acknowledged_at_ms)
    VALUES ('2026-05-15', 'review_first_session', 99999)
  `).run();

  const ackA = dbAthleteA.prepare("SELECT COUNT(*) AS c FROM return_checkin_ack").get().c;
  const ackB = dbAthleteB.prepare("SELECT COUNT(*) AS c FROM return_checkin_ack").get().c;
  check('athlete isolation: separate database files hold independent acknowledgements',
    Number(ackA) === 1 && Number(ackB) === 1);

  // Execute resetTrainingData on Athlete A only
  for (const t of resetTables) {
    dbAthleteA.prepare(`DELETE FROM ${t}`).run();
  }
  const ackAAfterReset = dbAthleteA.prepare("SELECT COUNT(*) AS c FROM return_checkin_ack").get().c;
  const ackBAfterReset = dbAthleteB.prepare("SELECT COUNT(*) AS c FROM return_checkin_ack").get().c;
  check('athlete isolation: resetTrainingData on Athlete A wipes A and does NOT touch Athlete B',
    Number(ackAAfterReset) === 0 && Number(ackBAfterReset) === 1);

  dbAthleteA.close();
  dbAthleteB.close();
  rmSync(isoDir, { recursive: true, force: true });

  // --- Step 1: Retrospective SQL Signals & Trigger Threshold Invariants -----
  console.log('[Calibration Policy v1: Retrospective SQL Signals]');
  const retroDb = new DatabaseSync(':memory:');
  for (const f of SCHEMA_FILES) {
    retroDb.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
  }
  retroDb.prepare("INSERT INTO session (session_id, session_date) VALUES (1, '2026-07-15')").run();
  const sessRowBefore = retroDb.prepare("SELECT session_rpe FROM session WHERE session_id = 1").get();
  check('session.session_rpe is NULL on creation (never 0, never imputed)',
    sessRowBefore.session_rpe === null);

  // Set with NULL RPE
  retroDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (1, 1, 1, 1, 10, 50, NULL, 1000)").run();
  const mechNull = retroDb.prepare("SELECT hard_sets, reps_with_rpe, rpe_x_reps FROM mech_daily WHERE date = '2026-07-15'").get();
  check('set with NULL RPE yields hard_sets = 0, reps_with_rpe = 0',
    mechNull.hard_sets === 0 && mechNull.reps_with_rpe === 0 && mechNull.rpe_x_reps === 0);

  // Set with RPE 7.5 (< 8 threshold)
  retroDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (2, 1, 1, 2, 10, 50, 7.5, 2000)").run();
  const mech75 = retroDb.prepare("SELECT hard_sets, reps_with_rpe FROM mech_daily WHERE date = '2026-07-15'").get();
  check('set with RPE 7.5 (< 8) does NOT increment hard_sets',
    mech75.hard_sets === 0 && mech75.reps_with_rpe === 10);

  // Set with RPE 8.0 (>= 8 threshold)
  retroDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (3, 1, 1, 3, 10, 50, 8.0, 3000)").run();
  const mech80 = retroDb.prepare("SELECT hard_sets, reps_with_rpe FROM mech_daily WHERE date = '2026-07-15'").get();
  check('set with RPE 8.0 (>= 8) increments hard_sets to 1',
    mech80.hard_sets === 1 && mech80.reps_with_rpe === 20);

  // Set with RPE 9.5 (>= 8 threshold)
  retroDb.prepare("INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (4, 1, 1, 4, 5, 60, 9.5, 4000)").run();
  const mech95 = retroDb.prepare("SELECT hard_sets, reps_with_rpe FROM mech_daily WHERE date = '2026-07-15'").get();
  check('set with RPE 9.5 increments hard_sets to 2',
    mech95.hard_sets === 2 && mech95.reps_with_rpe === 25);

  // --- Work Order A: Split Transparency and Day Focus Overrides -------------
  console.log('[Work Order A: Split Transparency and Day Focus Overrides]');
  const woaDb = new DatabaseSync(':memory:');
  for (const f of SCHEMA_FILES) {
    woaDb.exec(readFileSync(join(SCHEMA_DIR, f), 'utf-8'));
  }
  const woaProductionDb = {
    executeSync(sql, params) {
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: woaDb.prepare(sql).all(...(params ?? [])) };
      }
      if (params && params.length > 0) woaDb.prepare(sql).run(...params);
      else woaDb.exec(sql);
      return { rows: [] };
    },
  };

  const req = createRequire(import.meta.url);
  const { insertTrainingProgram } = req(join(ROOT, 'packages', 'core-db', 'test', '.build', 'programTx.js'));
  const { generateBlock } = req(join(ROOT, 'packages', 'inference', 'test', '.build', 'blockGenerator.js'));
  const { DEFAULT_PROFILE } = req(join(ROOT, 'packages', 'inference', 'test', '.build', 'types.js'));

  // 1. A per-day focus override round-trips through training_program_day
  const overriddenDays = [
    { dayIndex: 1, focus: 'conditioning' },
    { dayIndex: 2, focus: 'full' },
    { dayIndex: 4, focus: 'bjj' },
    { dayIndex: 5, focus: 'upper' },
    { dayIndex: 6, focus: 'lower' },
  ];
  const programId = insertTrainingProgram(woaProductionDb, {
    objective: 'strength',
    startDate: '2026-08-01',
    horizonKind: 'weeks',
    requestedReviewDate: null,
    plannedEndDate: '2026-08-28',
    plannedBlockCount: 1,
    startingMacroBlockIndex: 1,
    schemaType: 'LINEAR',
    days: overriddenDays,
    movementPreferences: [],
    weeklyFrequency: 5,
    now: 1000,
  });

  const readBackDays = woaDb.prepare(
    'SELECT day_index, focus FROM training_program_day WHERE program_id = ? ORDER BY day_index',
  ).all(programId);

  check('per-day focus override round-trips through training_program_day',
    readBackDays.length === 5
      && readBackDays[0].day_index === 1 && readBackDays[0].focus === 'conditioning'
      && readBackDays[1].day_index === 2 && readBackDays[1].focus === 'full'
      && readBackDays[2].day_index === 4 && readBackDays[2].focus === 'bjj'
      && readBackDays[3].day_index === 5 && readBackDays[3].focus === 'upper'
      && readBackDays[4].day_index === 6 && readBackDays[4].focus === 'lower',
    JSON.stringify(readBackDays));

  // 2. The generated planned_session rows carry the OVERRIDDEN focus, not the default from programFocuses
  // Default strength 5-day split is ['lower', 'upper', 'lower', 'upper', 'full'] on days [1, 2, 4, 5, 6]
  const movements = woaDb.prepare(`
    SELECT m.movement_id, m.name, m.pattern, m.is_compound,
           COALESCE(d.difficulty_rating, 'beginner') AS difficulty
    FROM movement m
    LEFT JOIN movement_detail d ON d.movement_id = m.movement_id
  `).all().map((m) => ({
    movement_id: m.movement_id,
    name: m.name,
    pattern: m.pattern,
    is_compound: m.is_compound === 1,
    difficulty: m.difficulty,
    beginner_ok: true,
    sportTracking: false,
    capability_available_weight_room: true,
    capability_available_sport_conditioning: true,
    required: [],
  }));

  const plan = generateBlock({
    profile: { ...DEFAULT_PROFILE, objective: 'strength', weekly_frequency: 5 },
    movements,
    startDate: '2026-08-01',
    schemaType: 'LINEAR',
    macroBlockIndex: 1,
    programDays: overriddenDays.map((d) => ({
      day_index: d.dayIndex,
      focus: d.focus,
    })),
  });

  const week1Sessions = plan.sessions
    .filter((s) => s.week_index === 1)
    .sort((a, b) => a.day_index - b.day_index);
  const week1Focuses = week1Sessions.map((s) => ({ day: s.day_index, focus: s.focus }));
  check('generated planned_session rows carry the OVERRIDDEN focus, not default from programFocuses',
    week1Focuses.length === 5
      && week1Focuses[0].day === 1 && week1Focuses[0].focus === 'conditioning'
      && week1Focuses[1].day === 2 && week1Focuses[1].focus === 'full'
      && week1Focuses[2].day === 4 && week1Focuses[2].focus === 'bjj'
      && week1Focuses[3].day === 5 && week1Focuses[3].focus === 'upper'
      && week1Focuses[4].day === 6 && week1Focuses[4].focus === 'lower',
    JSON.stringify(week1Focuses));
}

// ---------------------------------------------------------------------------
// [R8 §2.6/§2.7] Permanent Play identity + offline release posture — static
// source checks. The PACKAGED artifact is proven by verify_qa_artifact.mjs
// (aapt dump: package id, no INTERNET); these checks pin the SOURCE the
// artifact must be built from, so a regression fails CI before any build.
// ---------------------------------------------------------------------------
console.log('[R8 identity + offline posture (static sources)]');
{
  const mainManifest = readFileSync(join(ROOT, 'apps', 'mobile', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf-8');
  const debugManifestPath = join(ROOT, 'apps', 'mobile', 'android', 'app', 'src', 'debug', 'AndroidManifest.xml');
  const debugManifest = existsSync(debugManifestPath)
    ? readFileSync(debugManifestPath, 'utf-8') : '';
  const stringsXml = readFileSync(join(ROOT, 'apps', 'mobile', 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml'), 'utf-8');
  const appJson = JSON.parse(readFileSync(join(ROOT, 'apps', 'mobile', 'app.json'), 'utf-8'));
  const gradleContent2 = readFileSync(join(ROOT, 'apps', 'mobile', 'android', 'app', 'build.gradle'), 'utf-8');

  a('production manifest does NOT declare android.permission.INTERNET',
    !/uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>?\s*$/.test(
      mainManifest.split('\n').filter((l) => !l.includes('tools:node')).join('\n'),
    ) || /tools:node="remove"/.test(mainManifest));
  a('debug-only manifest grants INTERNET for Metro and nothing else actively declares it',
    /uses-permission\s+android:name="android\.permission\.INTERNET"/.test(debugManifest)
      && (!/uses-permission\s+android:name="android\.permission\.INTERNET"/.test(
        mainManifest.split('\n').filter((l) => !l.includes('tools:node')).join('\n'),
      ) || /tools:node="remove"/.test(mainManifest)));
  a('production applicationId is com.pikemethods.training',
    /applicationId\s+"com\.pikemethods\.training"/.test(gradleContent2));
  a('QA package identity is com.pikemethods.training.qa',
    gradleContent2.includes("'com.pikemethods.training.qa'")
      || gradleContent2.includes('"com.pikemethods.training.qa"'));
  a('first closed-beta version code is 1 and version name 1.0.0-beta.1',
    /def appVersionCode = project\.findProperty\('AK_VERSION_CODE'\) \?: System\.getenv\('AK_VERSION_CODE'\) \?: '1'/.test(gradleContent2)
      && /def appVersionName = project\.findProperty\('AK_VERSION_NAME'\) \?: System\.getenv\('AK_VERSION_NAME'\) \?: '1\.0\.0-beta\.1'/.test(gradleContent2),
    'gradle version defaults');
  a('launcher label is pikeMethods in native resources and RN app config',
    stringsXml.includes('>pikeMethods</string>')
      && appJson?.name === 'pikeMethods' && appJson?.displayName === 'pikeMethods');

  // Cold-launch parity (regression: 2026-08-25 device crash). The activity's
  // getMainComponentName() MUST equal the AppRegistry component name that
  // index.js registers from app.json. A mismatch builds cleanly and fails
  // only at cold launch with 'Invariant Violation ... not registered'.
  const mainActivityPath = join(ROOT, 'apps', 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'athletekinetics', 'MainActivity.kt');
  if (existsSync(mainActivityPath)) {
    const mainActivitySrc = readFileSync(mainActivityPath, 'utf-8');
    const componentMatch = /getMainComponentName\(\): String = "([^"]+)"/.exec(mainActivitySrc);
    a('MainActivity.getMainComponentName matches the JS-registered app.json name',
      componentMatch !== null && componentMatch[1] === appJson?.name,
      `native=${componentMatch?.[1] ?? 'unparsed'} js=${appJson?.name ?? 'missing'}`);
  } else {
    a('MainActivity.getMainComponentName matches the JS-registered app.json name',
      false, 'MainActivity.kt not found');
  }
}

// ---------------------------------------------------------------------------
// [#208] Neutral swap store contract + 078_session_slot_swap_cause invariants
// ---------------------------------------------------------------------------
console.log('[208 neutral swap + 078 session_slot_swap_cause SQL contract]');
{
  const openNeutralStart = src.indexOf('openNeutralSwap: (targetMovementId) => {');
  const applyNeutralStart = src.indexOf('applyNeutralSwap: (targetMovementId,');
  const closeSubStart = src.indexOf('closeSubstitution: () => set({ substitution: null })');
  const openNeutralBody = openNeutralStart >= 0 && applyNeutralStart > openNeutralStart
    ? src.slice(openNeutralStart, applyNeutralStart) : '';
  const applyNeutralBody = applyNeutralStart >= 0 && closeSubStart > applyNeutralStart
    ? src.slice(applyNeutralStart, closeSubStart) : '';
  check(
    'openNeutralSwap + applyNeutralSwap bodies located and NEVER touch 010 movement_preference (-1)',
    openNeutralBody.includes('computeNeutralSwapOptions')
      && openNeutralBody.includes("mode: 'neutral'")
      && !/\bmovement_preference\b/.test(openNeutralBody)
      && applyNeutralBody.includes('executeSlotSwap')
      && applyNeutralBody.includes("cause === 'preference'")
      && !/\bmovement_preference\b/.test(applyNeutralBody)
      && !applyNeutralBody.includes('setMovementPreference'),
  );

  const prevFk = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('BEGIN');
  try {
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (9901,'Swap Test Press A','push_h',1)");
    db.exec("INSERT INTO movement (movement_id,name,pattern,is_compound) VALUES (9902,'Swap Test Press B','push_h',1)");
    db.exec("INSERT INTO session (session_id,session_date,started_at_ms) VALUES (9901,'2026-11-01',1000)");
    db.exec("INSERT INTO session_plan_slot (session_plan_slot_id,session_id,slot_index,movement_id,planned_sets,provenance_kind) VALUES (9901,9901,0,9901,3,'free_form')");

    let rejectedCause = false;
    try {
      db.exec("INSERT INTO session_slot_swap_cause (session_plan_slot_id,cause,scope,replaced_movement_id,recorded_at_ms) VALUES (9901,'unknown_reason','today_only',9901,2000)");
    } catch { rejectedCause = true; }
    let rejectedScope = false;
    try {
      db.exec("INSERT INTO session_slot_swap_cause (session_plan_slot_id,cause,scope,replaced_movement_id,recorded_at_ms) VALUES (9901,'equipment_busy','forever',9901,2000)");
    } catch { rejectedScope = true; }
    a('078 CHECK constraints reject invalid cause and invalid scope', rejectedCause && rejectedScope);

    db.exec("INSERT INTO session_slot_swap_cause (session_plan_slot_id,cause,scope,replaced_movement_id,recorded_at_ms) VALUES (9901,'equipment_busy','today_only',9901,2000)");
    const row078 = db.prepare('SELECT cause, scope, replaced_movement_id FROM session_slot_swap_cause WHERE session_plan_slot_id = 9901').get();
    a('078 inserts and reads back neutral swap cause + scope', row078?.cause === 'equipment_busy' && row078?.scope === 'today_only');

    db.exec('DELETE FROM session_plan_slot WHERE session_plan_slot_id = 9901');
    const afterCascade = db.prepare('SELECT COUNT(*) AS c FROM session_slot_swap_cause WHERE session_plan_slot_id = 9901').get().c;
    a('078 cascades cleanly when parent session_plan_slot is deleted', afterCascade === 0);
  } finally {
    db.exec('ROLLBACK');
    db.exec(`PRAGMA foreign_keys = ${prevFk ? 'ON' : 'OFF'}`);
  }
}

console.log(`verify:store SQL — ${pass}/${pass + fail} checks green`);
process.exit(fail ? 1 : 0);
