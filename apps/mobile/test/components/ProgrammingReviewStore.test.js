/**
 * Capture the real generator input from the store on an isolated migrated DB.
 * The comparison must leave both the preview and persisted program alone.
 */
import { DEFAULT_PROFILE, EQUIPMENT_PRESETS, defaultProgramDayIndices } from '@ak/inference';
import { useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot } from '../../src/state/dataMaintenanceLock';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';
import { reviewReturn } from '../../../../packages/inference/src/returnReview';

let mockInput, mockDriver;
jest.mock('@ak/inference', () => {
  const actual = jest.requireActual('@ak/inference');
  return { ...actual, generateBlock: input => {
    mockInput = input;
    return actual.generateBlock(input);
  } };
});
jest.mock('@op-engineering/op-sqlite', () => ({ open: () => mockDriver }));
jest.mock('../../src/state/athleteRegistry', () => {
  const core = jest.requireActual('../../src/state/athleteRegistryCore');
  return {
    loadRegistry: async () => ({ version: 1, activeId: core.DEFAULT_ATHLETE_ID, advancedToolsUnlocked: false,
      athletes: [{ id: core.DEFAULT_ATHLETE_ID, name: 'Athlete 1', dbName: core.LEGACY_DB_NAME, createdAtMs: 0 }] }),
    saveRegistry: async () => undefined,
  };
});
const state = () => useStore.getState();
const rows = sql => mockDriver.raw.prepare(sql).all();

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'performance', 'queueMicrotask'] });
  jest.setSystemTime(new Date(2027, 0, 2, 12));
  authorizeAthleteDataBoot();
  mockDriver = makeNodeSqliteDriver();
  useStore.setState({ status: 'booting', error: null, session: null, lastTriage: null, block: null, program: null, todayPlan: null });
  state().boot();
  for (let i = 0; i < 500 && state().status !== 'ready'; i++) await new Promise(resolve => setImmediate(resolve));
  expect(state().status).toBe('ready');
});
afterEach(() => {
  jest.useRealTimers();
  mockDriver.raw.close();
});

test('compare migrated movement data without writing comparison targets to the athlete', () => {
  const profile = { ...DEFAULT_PROFILE, objective: 'rehab', training_age: 'advanced', weekly_frequency: 6,
    session_duration_cap_min: 120, equipment_inventory: [...EQUIPMENT_PRESETS.full_gym] };
  state().completeOnboarding(profile, 'Fixture', 'auto', true, {
    binding: state().beginOnboardingDraft(), focus: { bundleId: 'balanced', muscles: [] },
    sport: null, priorExperienceMovementIds: [],
  });
  expect(state().error).toBeNull();
  const setup = { horizon: { kind: 'weeks', blockCount: 3 }, schemaType: 'LINEAR',
    scheduleMode: 'iso_weekday', dayIndices: [...defaultProgramDayIndices(6)] };
  const preview = state().previewTrainingProgram(setup);
  const input = mockInput;
  const movementId = name => input.movements.find(m => m.name === name).movement_id;
  const hinge = movementId('Deadlift');
  const skill = movementId('Kettlebell Turkish Get-Up');
  const rules = new Map([[hinge, { purpose: 'heavy' }], [skill, { purpose: 'technique', perSide: true }]]);
  const options = { rules, weeklySets: 40 };
  const compare = () => reviewReturn(input, options, { reason: 'after_break', daysSinceTraining: null }, []).comparison;
  const result = compare();
  const total = slots => slots.reduce((n, s) => n + s.sets, 0);
  expect(result.baseline).toEqual(preview.plan);
  const weeks = [1, 2, 3, 4];
  expect(weeks.map(w => total(result.baseline.sessions.filter(d => d.week_index === w).flatMap(d => d.slots))))
    .toEqual([40, 90, 90, 60]);
  const week2 = result.days.filter(d => d.week === 2).flatMap(d => d.slots);
  const actual = weeks.map(w => total(result.days.filter(d => d.week === w).flatMap(d => d.slots)));
  expect(actual.every(n => n > 0 && n <= options.weeklySets)).toBe(true);
  expect(actual[1]).toBeLessThanOrEqual(actual[0]);
  expect(actual[3]).toBeLessThan(actual[2]);
  const hinges = week2.filter(s => s.movementId === hinge);
  expect(hinges.length).toBeGreaterThan(0);
  expect(hinges.length).toBeLessThan(6);
  expect(hinges.every(s => s.amount === 5)).toBe(true);
  expect(result.conflicts.join(' ')).toContain('undeclared implement');
  expect(week2.length).toBeGreaterThan(0);
  const practice = week2.filter(s => s.movementId === skill);
  expect(practice.length).toBeGreaterThan(0);
  expect(practice.length).toBeLessThan(6);
  expect(practice[0].unit).toBe('reps_each_side');
  expect(rows('SELECT * FROM planned_slot')).toHaveLength(0);
  expect(state().createTrainingProgram(setup)).toBe(true);
  const before = rows('SELECT * FROM planned_slot ORDER BY planned_slot_id');
  expect(before).toHaveLength(110);
  expect(before.every(s => s.reps === 14)).toBe(true);
  expect(compare()).toEqual(result);
  // A continuation preview has no automatic introductory flag. This catches
  // a no-op break comparison that a new-program control alone cannot detect.
  const continuation = state().previewTrainingProgram(setup);
  expect(mockInput.macroBlockIndex).toBe(2);
  expect(mockInput.longitudinalControl.introductoryWeek1).not.toBe(true);
  const recent = reviewReturn(mockInput, options, { reason: 'ordinary', daysSinceTraining: 2 }, []);
  const returning = reviewReturn(mockInput, options, { reason: 'after_break', daysSinceTraining: 2 }, []);
  expect(recent.comparison.days.filter(d => d.week === 1)).toHaveLength(6);
  expect(returning.comparison.days.filter(d => d.week === 1)).toHaveLength(4);
  expect(returning.original).toEqual(continuation.plan);
  expect(recent.original).toEqual(returning.original);
  expect(rows('SELECT * FROM planned_slot ORDER BY planned_slot_id')).toEqual(before);
  expect(rows('PRAGMA foreign_key_check')).toHaveLength(0);
});

test('a loaded ladder uses the strength sequence from migrated catalogue inputs', () => {
  state().saveProfile({ objective: 'strength', training_age: 'advanced', weekly_frequency: 1,
    session_duration_cap_min: 120, equipment_inventory: [...EQUIPMENT_PRESETS.full_gym] });
  const setup = { horizon: { kind: 'weeks', blockCount: 1 }, schemaType: 'LINEAR',
    scheduleMode: 'iso_weekday', dayIndices: [1], days: [{ dayIndex: 1, focus: 'full' }] };
  const original = state().previewTrainingProgram(setup).plan;
  const input = mockInput;
  const m = input.movements.find(row => row.name === 'Competition Squat');
  expect(m.progressionGroup).toBeTruthy();
  expect(m.plannedImplement).toBe('BB');
  const review = reviewReturn(input, { rules: new Map(), weeklySets: 40 },
    { reason: 'ordinary', daysSinceTraining: 2 }, []);
  const firstThree = plan => plan.sessions.slice(0, 3).map(d => d.slots.find(s => s.movement_id === m.movement_id)?.reps);
  expect(firstThree(original)).toEqual([8, 8, 8]);
  expect(review.comparison.days.slice(0, 3).map(d => d.slots.find(s => s.movementId === m.movement_id)?.amount))
    .toEqual([5, 4, 3]);
  expect(firstThree(state().previewTrainingProgram(setup).plan)).toEqual([8, 8, 8]);
  expect(rows('SELECT * FROM planned_slot')).toHaveLength(0);
});
