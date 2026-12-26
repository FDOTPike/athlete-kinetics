/**
 * BlueprintPhase3Store.test.js — WO-UI-POLISH-04 (#411) fail-first tests for:
 *   - Pure name-first Library search ranking (librarySearch.ts)
 *   - Pure comparable-change derivation obeying D3 History-Match Law (progressComparison.ts)
 *   - Real SQLite useStore multi-athlete manual-pin isolation + dated last-set history + comparable change
 */
import { restartStoreAfterRestore, useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } from '../../src/state/dataMaintenanceLock';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';

let mockDrivers;
let mockRegistry;

function mockDriverFor(name) {
  if (!mockDrivers.has(name)) mockDrivers.set(name, { ...makeNodeSqliteDriver(), close: jest.fn() });
  return mockDrivers.get(name);
}

jest.mock('@op-engineering/op-sqlite', () => ({ open: ({ name }) => mockDriverFor(name) }));
jest.mock('../../src/state/athleteRegistry', () => ({
  loadRegistry: async () => mockRegistry,
  saveRegistry: async (next) => { mockRegistry = next; return true; },
}));

jest.setTimeout(60_000);

const settle = async () => {
  for (let n = 0; n < 12; n += 1) await new Promise((resolve) => { setImmediate(resolve); });
};

describe('Pure librarySearch ranking', () => {
  test('ranks exact match > startsWith > primary-pattern word match > secondary-pattern word match > muscle/cue match', () => {
    const { rankLibrarySearch } = require('../../src/state/librarySearch');
    const items = [
      { movement_id: 1, name: 'Bulgarian Split Squat', baseName: 'Bulgarian Split Squat', pattern: 'lunge', cues: 'Tall chest', targetMuscles: ['quads'] },
      { movement_id: 2, name: 'Barbell Back Squat', baseName: 'Back Squat', pattern: 'squat', cues: 'Brace', targetMuscles: ['quads'] },
      { movement_id: 3, name: 'Box Squat', baseName: 'Box Squat', pattern: 'squat', cues: 'Sit back', targetMuscles: ['quads'] },
      { movement_id: 4, name: 'Hip Mobility Flow', baseName: 'Hip Mobility', pattern: 'rotation', cues: 'Helps your squat depth', targetMuscles: ['hips'] },
      { movement_id: 5, name: 'Squat', baseName: 'Squat', pattern: 'squat', cues: 'Full depth', targetMuscles: ['quads'] },
    ];
    const ranked = rankLibrarySearch(items, 'squat', {
      plannedIds: new Set([2]),
      availableIds: new Set([1, 2, 3, 4, 5]),
    });
    expect(ranked.map((m) => m.name)).toEqual([
      'Squat',
      'Barbell Back Squat',
      'Box Squat',
      'Bulgarian Split Squat',
      'Hip Mobility Flow',
    ]);
  });
});

describe('Pure progressComparison (D3 History-Match Law)', () => {
  test('returns one comparable change with units and dates, rejects mixed-class prior sessions, and returns null when sparse', () => {
    const { computeLatestComparableChange } = require('../../src/state/progressComparison');

    // Sparse: no prior sets -> null (never fabricates a delta).
    expect(computeLatestComparableChange({
      sessionId: 10,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 2,
        movementName: 'Barbell Back Squat',
        plannedSets: 3,
        sets: [{ reps: 5, loadKg: 100, timeS: null }],
      }],
      previousSets: [],
      priorSessionDates: {},
    })).toBeNull();

    // Poisoned prior session mixing loaded (100 kg) and bodyweight (0 kg) sets is excluded;
    // falls back to earlier clean single-class session 8.
    const change = computeLatestComparableChange({
      sessionId: 10,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 2,
        movementName: 'Barbell Back Squat',
        plannedSets: 3,
        sets: [{ reps: 5, loadKg: 102.5, timeS: null }],
      }],
      previousSets: [
        { movementId: 2, reps: 5, loadKg: 100, sessionId: 9 },
        { movementId: 2, reps: 10, loadKg: 0, sessionId: 9 }, // poisoned mixed class
        { movementId: 2, reps: 5, loadKg: 97.5, sessionId: 8 },
      ],
      priorSessionDates: { 8: '2026-12-10', 9: '2026-12-13' },
    });
    expect(change).toEqual({
      sessionId: 10,
      sessionDate: '2026-12-16',
      priorSessionDate: '2026-12-10',
      movementId: 2,
      movementName: 'Barbell Back Squat',
      metric: 'load_kg',
      unit: 'kg',
      currentValue: 102.5,
      priorValue: 97.5,
      delta: 5,
      source: 'From your training log',
    });
  });

  test('rejects timed bodyweight comparisons, rejects unverified/mismatched implement bases, and preserves rep-based bodyweight comparisons', () => {
    const { computeLatestComparableChange } = require('../../src/state/progressComparison');

    // Timed-only bodyweight sets (placeholder reps = 1, timeS > 0) must return null.
    expect(computeLatestComparableChange({
      sessionId: 11,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 6,
        movementName: 'Plank Hold',
        plannedSets: 3,
        sets: [{ reps: 1, loadKg: 0, timeS: 60 }],
      }],
      previousSets: [
        { movementId: 6, reps: 1, loadKg: 0, timeS: 45, sessionId: 10 },
      ],
      priorSessionDates: { 10: '2026-12-12' },
    })).toBeNull();

    // Timed prior vs rep-based current must also return null.
    expect(computeLatestComparableChange({
      sessionId: 11,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 6,
        movementName: 'Push-Up',
        plannedSets: 3,
        sets: [{ reps: 15, loadKg: 0, timeS: null }],
      }],
      previousSets: [
        { movementId: 6, reps: 1, loadKg: 0, timeS: 45, sessionId: 10 },
      ],
      priorSessionDates: { 10: '2026-12-12' },
    })).toBeNull();

    // Pure rep-based bodyweight comparison still succeeds.
    expect(computeLatestComparableChange({
      sessionId: 11,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 7,
        movementName: 'Push-Up',
        plannedSets: 3,
        sets: [{ reps: 14, loadKg: 0, timeS: null }],
      }],
      previousSets: [
        { movementId: 7, reps: 12, loadKg: 0, timeS: null, sessionId: 10 },
      ],
      priorSessionDates: { 10: '2026-12-12' },
    })).toEqual({
      sessionId: 11,
      sessionDate: '2026-12-16',
      priorSessionDate: '2026-12-12',
      movementId: 7,
      movementName: 'Push-Up',
      metric: 'reps',
      unit: 'reps',
      currentValue: 14,
      priorValue: 12,
      delta: 2,
      source: 'From your training log',
    });

    // Loaded comparison with mismatched or unknown implement basis must return null.
    expect(computeLatestComparableChange({
      sessionId: 12,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 5,
        movementName: 'Split Lunge Press',
        plannedSets: 3,
        perDumbbell: true,
        loadBasis: 'kg_per_dumbbell',
        sets: [{ reps: 8, loadKg: 24, timeS: null }],
      }],
      previousSets: [
        { movementId: 5, reps: 8, loadKg: 60, timeS: null, loadBasis: 'kg', sessionId: 10 },
      ],
      priorSessionDates: { 10: '2026-12-12' },
    })).toBeNull();

    expect(computeLatestComparableChange({
      sessionId: 12,
      sessionDate: '2026-12-16',
      exercises: [{
        movementId: 5,
        movementName: 'Split Lunge Press',
        plannedSets: 3,
        perDumbbell: true,
        loadBasis: 'unknown',
        sets: [{ reps: 8, loadKg: 24, timeS: null }],
      }],
      previousSets: [
        { movementId: 5, reps: 8, loadKg: 22, timeS: null, loadBasis: 'unknown', sessionId: 10 },
      ],
      priorSessionDates: { 10: '2026-12-12' },
    })).toBeNull();
  });
});

describe('Real SQLite useStore — manual pins athlete isolation & dated last-set history', () => {
  beforeEach(async () => {
    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    mockDrivers = new Map();
    mockRegistry = {
      version: 1,
      activeId: 'default',
      advancedToolsUnlocked: true,
      athletes: [
        { id: 'default', name: 'Alex', dbName: 'athlete_kinetics.db', createdAtMs: 1 },
        { id: 'ath-2', name: 'Casey', dbName: 'athlete_2.db', createdAtMs: 2 },
      ],
    };
    useStore.setState({
      status: 'booting', error: null, activeAthleteId: 'default', session: null, runner: null,
      focus: null, goals: [], block: null, program: null, todayPlan: null,
    });
    useStore.getState().boot();
    await settle();
    expect(useStore.getState().status).toBe('ready');
  });

  test('manual pins default off, isolate cleanly across athlete switches, and preserve Athlete A pins on return', async () => {
    expect(useStore.getState().manualPins).toEqual({
      restControls: false,
      formCues: false,
      loadHistory: false,
      directEffort: false,
    });

    useStore.getState().setManualPin('restControls', true);
    useStore.getState().setManualPin('formCues', true);
    expect(useStore.getState().manualPins).toEqual({
      restControls: true,
      formCues: true,
      loadHistory: false,
      directEffort: false,
    });

    // Switch to Casey: must NOT inherit Alex's manual pins.
    const switchedToB = await useStore.getState().switchAthlete('ath-2');
    expect(switchedToB).toBe(true);
    await settle();
    expect(useStore.getState().activeAthleteId).toBe('ath-2');
    expect(useStore.getState().manualPins).toEqual({
      restControls: false,
      formCues: false,
      loadHistory: false,
      directEffort: false,
    });

    // Pin directEffort for Casey, switch back to Alex -> Alex keeps restControls+formCues, NOT directEffort.
    useStore.getState().setManualPin('directEffort', true);
    const switchedToA = await useStore.getState().switchAthlete('default');
    expect(switchedToA).toBe(true);
    await settle();
    expect(useStore.getState().manualPins).toEqual({
      restControls: true,
      formCues: true,
      loadHistory: false,
      directEffort: false,
    });
  });

  test('lastLoggedSetDetails and loadLatestComparableChange read dated persisted sets accurately', () => {
    const d = mockDrivers.get('athlete_kinetics.db');
    const movement = useStore.getState().movements[0];
    expect(movement).toBeDefined();

    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (901, '2026-12-10', 1000, 30)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9001, 901, ?, 1, 5, 80, 7.5, 1500)', [movement.movement_id]);
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (901, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2000, 1)`,
    );

    // Session 902 is an unfinalized draft (NO session_outcome row) carrying 250 kg;
    // loadLatestComparableChange must ignore the draft and compare finalized 903 (90 kg) vs finalized 901 (80 kg).
    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (902, '2026-12-12', 2500, 15)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9002, 902, ?, 1, 5, 250, 9.0, 2600)', [movement.movement_id]);

    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (903, '2026-12-15', 5000, 20)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9003, 903, ?, 1, 5, 90, 8.0, 5500)', [movement.movement_id]);
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (903, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6000, 1)`,
    );

    const change = useStore.getState().loadLatestComparableChange();
    expect(change).not.toBeNull();
    expect(change.movementId).toBe(movement.movement_id);
    expect(change.currentValue).toBe(90);
    expect(change.priorValue).toBe(80);
    expect(change.delta).toBe(10);
    expect(change.sessionDate).toBe('2026-12-15');
    expect(change.priorSessionDate).toBe('2026-12-10');
  });

  test('deleting a set on an eased day preserves pre-reduction lastLoggedLoads baseline and prevents double reduction', () => {
    const { STANDARD_EQUIPMENT_ITEMS } = require('@ak/inference');
    useStore.getState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: [...STANDARD_EQUIPMENT_ITEMS],
    });
    const availableIds = new Set(
      useStore.getState()
        .getMovementAvailabilityVerdicts('weight_room')
        .filter((v) => v.state === 'available')
        .map((v) => v.movementId),
    );
    const loadedAvailable = useStore.getState().movements.filter(
      (m) => availableIds.has(m.movement_id) && m.loggingMode === 'reps' && m.supportedPrefixes[0] !== 'Bodyweight' && m.supportedPrefixes[0] !== 'Banded',
    );
    expect(loadedAvailable.length).toBeGreaterThanOrEqual(2);
    const mA = loadedAvailable[0];
    const mB = loadedAvailable[1];
    const today = useStore.getState().today;

    useStore.getState().saveUiPreferences({ sessionModeOverride: 'self_directed', restTimerEnabled: false });
    const d = mockDrivers.get('athlete_kinetics.db');
    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (960, '2026-12-10', 1000, 40)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9601, 960, ?, 1, 5, 100, 8.0, 1500)', [mA.movement_id]);
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9602, 960, ?, 1, 5, 80, 8.0, 1600)', [mB.movement_id]);
    useStore.setState({
      lastLoggedLoads: { [mA.movement_id]: 100, [mB.movement_id]: 80 },
      prescription: {
        forDate: today,
        source: 'policy',
        vector: { load_modifier: 0.85, set_modifier: 0, rpe_cap: 7.5 },
        report: null,
      },
    });
    useStore.getState().startSession();
    const prep = useStore.getState().preparation;
    if (prep !== null) {
      useStore.getState().finishPreparation('already_warm', prep.revision);
    }
    const slotA = useStore.getState().sessionPlan.find((s) => s.movementId === mA.movement_id);
    const slotB = useStore.getState().sessionPlan.find((s) => s.movementId === mB.movement_id);
    expect(slotA).toBeDefined();
    expect(slotB).toBeDefined();
    useStore.getState().logSet(mA.movement_id, 5, 85, 7.5, undefined, undefined, undefined, undefined, slotA.sessionPlanSlotId);
    useStore.getState().selectMovementSlot(slotB.sessionPlanSlotId);
    useStore.getState().logSet(mB.movement_id, 5, 68, 7.5, undefined, undefined, undefined, undefined, slotB.sessionPlanSlotId);
    expect(useStore.getState().error).toBeNull();

    // Pre-reduction baseline stayed intact during logSet on an eased day,
    // while display history lastLoggedSetDetails reflects the actually logged set.
    expect(useStore.getState().lastLoggedLoads[mA.movement_id]).toBe(100);
    expect(useStore.getState().lastLoggedLoads[mB.movement_id]).toBe(80);
    expect(useStore.getState().lastLoggedSetDetails[mA.movement_id]?.loadKg).toBe(85);
    expect(useStore.getState().lastLoggedSetDetails[mB.movement_id]?.loadKg).toBe(68);

    const setToDelete = useStore.getState().session.sets.find((row) => row.movement_id === mA.movement_id);
    expect(setToDelete).toBeDefined();
    useStore.getState().deleteSet(setToDelete.set_id);

    // Deleting a set on an eased day MUST NOT overwrite lastLoggedLoads with eased 68 kg / 85 kg,
    // while lastLoggedSetDetails refreshes mA back to its prior logged set (100 kg).
    expect(useStore.getState().lastLoggedLoads[mA.movement_id]).toBe(100);
    expect(useStore.getState().lastLoggedLoads[mB.movement_id]).toBe(80);
    expect(useStore.getState().lastLoggedSetDetails[mA.movement_id]?.loadKg).toBe(100);

    // End this session (and keep today's eased prescription) so resolveSlotLoad
    // seeds the NEXT same-day workout from lastLoggedLoads.
    const r = useStore.getState().runner;
    if (r !== null && r.phase !== 'complete' && r.phase !== 'halted') {
      useStore.getState().runnerHalt('manual');
    }
    useStore.getState().endSession();
    expect(useStore.getState().session).toBeNull();
    useStore.setState({
      prescription: {
        forDate: today,
        source: 'policy',
        vector: { load_modifier: 0.85, set_modifier: 0, rpe_cap: 7.5 },
        report: null,
      },
    });
    const { applyLoadModifier } = require('@ak/inference');
    const expectedOnceEased = applyLoadModifier(80, { load_modifier: 0.85 });
    const doubleReduced = applyLoadModifier(68, { load_modifier: 0.85 });
    expect(expectedOnceEased).toBe(67.5);
    expect(doubleReduced).toBe(57.5);
    const resolvedB = useStore.getState().resolveSlotLoad({
      movementId: mB.movement_id,
      bodyweightMode: false,
      targetReps: 5,
      targetRpe: 7.5,
      overrideLoadKg: null,
    });
    expect(resolvedB.initialLoadKg).toBe(expectedOnceEased);
    expect(resolvedB.initialLoadKg).not.toBe(doubleReduced);
  });

  test('ordinary backup restart preserves manual pins while data-replacing restore clears stale session pins', async () => {
    useStore.getState().setManualPin('restControls', true);
    await useStore.getState().switchAthlete('ath-2');
    await settle();
    useStore.getState().setManualPin('directEffort', true);

    // Ordinary backup cleanup calls restartStoreAfterRestore() without clearSessionPins: pins survive!
    restartStoreAfterRestore();
    await settle();
    expect(useStore.getState().manualPins.directEffort).toBe(true);
    await useStore.getState().switchAthlete('default');
    await settle();
    expect(useStore.getState().manualPins.restControls).toBe(true);

    // Committed data-replacing restore clears stale session pins cleanly.
    restartStoreAfterRestore({ clearSessionPins: true });
    await settle();
    expect(useStore.getState().manualPins.restControls).toBe(false);
    await useStore.getState().switchAthlete('ath-2');
    await settle();
    expect(useStore.getState().manualPins.directEffort).toBe(false);
  });

  test('hasDemoHistory reflects verified SQLite demo history rather than athlete display name, and timed sets return null from loadLatestComparableChange', () => {
    expect(useStore.getState().hasDemoHistory).toBe(false);

    const loaded = useStore.getState().loadDemoAthlete();
    expect(loaded).toBe('loaded');
    expect(useStore.getState().hasDemoHistory).toBe(true);

    useStore.getState().resetTrainingData();
    expect(useStore.getState().hasDemoHistory).toBe(false);

    // Finalized timed bodyweight sessions must NOT produce a rep comparison.
    const d = mockDrivers.get('athlete_kinetics.db');
    const movement = useStore.getState().movements[0];
    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (951, '2026-12-10', 1000, 15)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9501, 951, ?, 1, 1, 0, 7.0, 1500)', [movement.movement_id]);
    d.executeSync("INSERT INTO set_metric (set_id, metric, value) VALUES (9501, 'time_s', 45)");
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (951, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2000, 1)`,
    );
    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (952, '2026-12-15', 3000, 15)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9502, 952, ?, 1, 1, 0, 7.5, 3500)', [movement.movement_id]);
    d.executeSync("INSERT INTO set_metric (set_id, metric, value) VALUES (9502, 'time_s', 60)");
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (952, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4000, 1)`,
    );
    expect(useStore.getState().loadLatestComparableChange()).toBeNull();
  });

  test('mixed-implement planned DB slot logged without set_prefix does not assign per-dumbbell basis from planned_slot_load_intent', () => {
    const d = mockDrivers.get('athlete_kinetics.db');
    // Find a movement supporting both DB and another implement (e.g. BB/KB).
    const mixed = useStore.getState().movements.find(
      (m) => m.supportedPrefixes.includes('DB') && m.supportedPrefixes.length > 1,
    );
    expect(mixed).toBeDefined();

    // Seed a planned slot whose frozen planned_slot_load_intent is 'DB', then log
    // two finalized sessions referencing that slot WITHOUT recording set_prefix.
    // Even if the athlete switched movement_load_intent to BB, planned_slot_load_intent
    // alone must NOT classify the logged sets as per-dumbbell.
    d.executeSync("INSERT INTO training_block (block_id, start_date, objective, created_at_ms) VALUES (88, '2026-12-01', 'strength', 1000)");
    d.executeSync("INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (880, 88, 1, 1, 'full', 'accumulation', '2026-12-10')");
    d.executeSync('INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (8800, 880, 1, ?, 3, 8, 8.0)', [mixed.movement_id]);
    d.executeSync("INSERT INTO planned_slot_load_intent (planned_slot_id, planned_implement) VALUES (8800, 'DB')");

    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (971, '2026-12-10', 1000, 20)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9701, 971, ?, 1, 8, 40, 8.0, 1500)', [mixed.movement_id]);
    d.executeSync("INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (9701, NULL, 'planned', 8.0, 8800, 1500)");
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (971, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2000, 1)`,
    );

    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (972, '2026-12-15', 3000, 20)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9702, 972, ?, 1, 8, 45, 8.0, 3500)', [mixed.movement_id]);
    d.executeSync("INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms) VALUES (9702, NULL, 'planned', 8.0, 8800, 3500)");
    d.executeSync(
      `INSERT INTO session_outcome (
         session_id, outcome_kind, terminal_phase, origin_kind, session_mode, training_age,
         slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count,
         over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count,
         missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count,
         off_plan_slot_count, finalized_at_ms, engine_version
       ) VALUES (972, 'followed_plan', 'complete', 'planned', 'guided', 'beginner', 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4000, 1)`,
    );

    // Without per-set recorded prefix on a mixed-implement movement, historical basis stays unknown -> null comparison.
    expect(useStore.getState().loadLatestComparableChange()).toBeNull();

    // Condition-only set_prefix (e.g. ["Banded"]) on a mixed DB+BB movement must ALSO stay unknown (never total kg).
    d.executeSync('INSERT INTO set_prefix (set_id, applied_prefixes, cns_load_modifier, stability_requirement_modifier, difficulty_modifier, effective_load_kg) VALUES (9701, \'["Banded"]\', 1.0, 1.0, 1.0, 40)');
    d.executeSync('INSERT INTO set_prefix (set_id, applied_prefixes, cns_load_modifier, stability_requirement_modifier, difficulty_modifier, effective_load_kg) VALUES (9702, \'["Banded"]\', 1.0, 1.0, 1.0, 45)');
    expect(useStore.getState().loadLatestComparableChange()).toBeNull();
  });

  test('deleteSet and editSet still update session.sets and invalidate stale detail when optional detail refresh throws', () => {
    const { STANDARD_EQUIPMENT_ITEMS } = require('@ak/inference');
    useStore.getState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: [...STANDARD_EQUIPMENT_ITEMS],
    });
    useStore.getState().saveUiPreferences({ sessionModeOverride: 'self_directed', restTimerEnabled: false });
    const availableIds = new Set(
      useStore.getState()
        .getMovementAvailabilityVerdicts('weight_room')
        .filter((v) => v.state === 'available')
        .map((v) => v.movementId),
    );
    const mv = useStore.getState().movements.find(
      (m) => availableIds.has(m.movement_id) && m.loggingMode === 'reps' && m.supportedPrefixes[0] !== 'Bodyweight' && m.supportedPrefixes[0] !== 'Banded',
    );
    expect(mv).toBeDefined();
    const d = mockDrivers.get('athlete_kinetics.db');
    d.executeSync("INSERT INTO session (session_id, session_date, started_at_ms, duration_min) VALUES (980, '2026-12-10', 1000, 40)");
    d.executeSync('INSERT INTO set_record (set_id, session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9801, 980, ?, 1, 5, 100, 8.0, 1500)', [mv.movement_id]);
    useStore.getState().startSession();
    const prep = useStore.getState().preparation;
    if (prep !== null) useStore.getState().finishPreparation('already_warm', prep.revision);
    const slot = useStore.getState().sessionPlan.find((s) => s.movementId === mv.movement_id);
    expect(slot).toBeDefined();
    useStore.getState().logSet(mv.movement_id, 5, 102.5, 8.0, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
    const logged = useStore.getState().session.sets[0];
    expect(logged).toBeDefined();
    expect(useStore.getState().lastLoggedSetDetails[mv.movement_id]?.loadKg).toBe(102.5);

    // Poison ONLY the detail-refresh SELECT (contains 'LEFT JOIN set_metric tm').
    const origExec = d.executeSync;
    d.executeSync = (sql, params) => {
      if (typeof sql === 'string' && sql.includes('LEFT JOIN set_metric tm')) {
        throw new Error('synthetic detail read failure');
      }
      return origExec.call(d, sql, params);
    };
    try {
      // editSet must still update session.sets and invalidate stale detail.
      useStore.getState().editSet(logged.set_id, 6, 105, 8.5);
      expect(useStore.getState().session.sets[0].load_kg).toBe(105);
      expect(useStore.getState().lastLoggedSetDetails[mv.movement_id]).toBeUndefined();

      // Re-seed a stale detail entry, then verify deleteSet still removes from session.sets and invalidates detail.
      useStore.setState({
        lastLoggedSetDetails: { [mv.movement_id]: { loadKg: 105, reps: 6, date: '2026-12-21', timeS: null, perDumbbell: false } },
      });
      useStore.getState().deleteSet(logged.set_id);
      expect(useStore.getState().session.sets.find((row) => row.set_id === logged.set_id)).toBeUndefined();
      expect(useStore.getState().lastLoggedSetDetails[mv.movement_id]).toBeUndefined();
    } finally {
      d.executeSync = origExec;
    }
  });
});
