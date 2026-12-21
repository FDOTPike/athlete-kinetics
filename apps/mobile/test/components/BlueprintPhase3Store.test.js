/**
 * BlueprintPhase3Store.test.js — WO-UI-POLISH-04 (#411) fail-first tests for:
 *   - Pure name-first Library search ranking (librarySearch.ts)
 *   - Pure comparable-change derivation obeying D3 History-Match Law (progressComparison.ts)
 *   - Real SQLite useStore multi-athlete manual-pin isolation + dated last-set history + comparable change
 */
import { useStore } from '../../src/state/useStore';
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
});
