/**
 * ProgressScreen.test.js — Audit R1 R2 contracts (D5) for the Progress surface.
 *
 * Pinned here:
 * 1. An unknown outcome kind renders "Outcome unavailable" — never relabelled
 *    as a recorded session (D5).
 * 2. Recent-session dates include the year (D5) — a prior-year date must show
 *    its year, so an old session cannot masquerade as recent.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import ProgressScreen from '../../src/screens/ProgressScreen';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';

let mockState;
let mockStoreOverride = null;
let mockDriver = null;

jest.mock('@op-engineering/op-sqlite', () => ({ open: () => mockDriver }));
jest.mock('../../src/state/athleteRegistry', () => {
  const core = jest.requireActual('../../src/state/athleteRegistryCore');
  return {
    loadRegistry: async () => ({
      version: 1,
      activeId: core.DEFAULT_ATHLETE_ID,
      advancedToolsUnlocked: false,
      athletes: [{ id: core.DEFAULT_ATHLETE_ID, name: 'Athlete 1', dbName: core.LEGACY_DB_NAME, createdAtMs: 0 }],
    }),
    saveRegistry: async () => undefined,
  };
});

jest.mock('../../src/state/useStore', () => ({
  palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
  useStore: (selector) => (mockStoreOverride !== null ? mockStoreOverride(selector) : selector(mockState)),
}));

// Deterministic locale so the year assertion is stable.
const SpyDate = Date;
const REAL_TZ_OFFSET = new SpyDate('2026-09-10T00:00:00Z').getTimezoneOffset();

const state = (overrides = {}) => ({
  session: null,
  loadRecentOutcomes: jest.fn(() => []),
  loadMeasuredHistory: jest.fn(() => []),
  ...overrides,
});

beforeEach(() => { mockState = state(); });

describe('Progress truth (D5)', () => {
  test('an unknown outcome kind renders "Outcome unavailable"', () => {
    mockState = state({
      loadRecentOutcomes: jest.fn(() => [
        { outcomeKind: 'mystery_kind', finalizedAtMs: new SpyDate('2026-08-01T12:00:00Z').getTime() },
      ]),
    });
    render(<ProgressScreen />);
    expect(screen.getByText('Outcome unavailable')).toBeOnTheScreen();
    expect(screen.queryByText('Session recorded')).toBeNull();
  });

  test('a date from a prior year includes the year', () => {
    const priorYear = new SpyDate('2024-11-03T12:00:00Z').getTime();
    mockState = state({
      loadRecentOutcomes: jest.fn(() => [
        { outcomeKind: 'followed_plan', finalizedAtMs: priorYear },
      ]),
    });
    render(<ProgressScreen />);
    const detail = screen.getByText(/2024/);
    expect(detail).toBeOnTheScreen();
    expect(detail.props.children).toContain('2024');
  });

  test('known kinds keep their labels and render with year-ful dates', () => {
    mockState = state({
      loadRecentOutcomes: jest.fn(() => [
        { outcomeKind: 'followed_plan', finalizedAtMs: new SpyDate('2025-03-09T12:00:00Z').getTime() },
      ]),
    });
    render(<ProgressScreen />);
    expect(screen.getByText('Plan followed')).toBeOnTheScreen();
    expect(screen.getByText(/2025/)).toBeOnTheScreen();
  });
});

// Android walk 2026-11-03 (W2-9): a recent session was a label and a date that
// could not be opened, and two sessions on one day looked identical.
describe('Recent sessions open to what was logged', () => {
  const facts = (sessionId) => ({
    durationMin: 31,
    exercises: [{ movementId: 1, movementName: sessionId === 11 ? 'Goblet Squat' : 'Push-up', plannedSets: 3, sets: [
      { reps: 10, loadKg: 16, timeS: null }, { reps: 10, loadKg: 16, timeS: null }, { reps: 8, loadKg: 16, timeS: null },
    ] }],
    previousSets: [],
    skippedExercises: sessionId === 11 ? [{ name: 'Walking Lunge', plannedSets: 2, loggedSets: 0, loggedAs: [] }] : [],
  });

  beforeEach(() => {
    mockState = state({
      loadRecentOutcomes: jest.fn(() => [
        { sessionId: 12, outcomeKind: 'adapted_session', finalizedAtMs: new SpyDate(2026, 10, 3, 18, 5).getTime() },
        { sessionId: 11, outcomeKind: 'session_recorded', finalizedAtMs: new SpyDate(2026, 10, 3, 9, 40).getTime() },
      ]),
      loadSessionSummaryFacts: jest.fn(facts),
    });
  });

  test('two sessions on one day are told apart by their time', () => {
    render(<ProgressScreen />);
    const labels = screen.getAllByLabelText(/Show what was logged.$/).map((node) => node.props.accessibilityLabel);
    expect(labels).toHaveLength(2);
    expect(labels[0]).not.toBe(labels[1]);
    // Check independent mid-month anchors so month, time prefix/separator, and day period adapt to any runtime locale.
    const novMonth = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new SpyDate(2026, 10, 15));
    const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
    const pmPeriod = timeFmt.formatToParts(new SpyDate(2026, 10, 15, 18, 30)).find((p) => p.type === 'dayPeriod')?.value;
    const amPeriod = timeFmt.formatToParts(new SpyDate(2026, 10, 15, 9, 15)).find((p) => p.type === 'dayPeriod')?.value;
    const timeField = (label) => label.split(' · ').pop().replace(/\. Show what was logged\.$/, '');
    expect(labels[0]).toContain('Session adapted');
    expect(labels[0]).toContain(novMonth);
    expect(labels[0]).toMatch(/\b0?3\b/);
    expect(labels[0]).toContain('2026');
    if (pmPeriod) {
      expect(labels[0]).toMatch(/ · [^·\d]*?(?:18|0?6)[:.]05/);
      expect(timeField(labels[0])).toContain(pmPeriod);
    } else {
      expect(labels[0]).toMatch(/ · [^·\d]*?18[:.]05/);
    }
    expect(labels[1]).toContain('Session recorded');
    expect(labels[1]).toContain(novMonth);
    expect(labels[1]).toMatch(/\b0?3\b/);
    expect(labels[1]).toContain('2026');
    expect(labels[1]).toMatch(/ · [^·\d]*?0?9[:.]40/);
    if (amPeriod) {
      expect(timeField(labels[1])).toContain(amPeriod);
    }
  });

  test('tapping a session shows its logged exercises and skips, and tapping again hides them', () => {
    render(<ProgressScreen />);
    expect(screen.queryByTestId('progress-session-11-summary')).toBeNull();
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(mockState.loadSessionSummaryFacts).toHaveBeenCalledWith(11);
    const summary = screen.getByTestId('progress-session-11-summary');
    expect(summary).toBeOnTheScreen();
    expect(screen.getByText(/Goblet Squat/)).toBeOnTheScreen();
    expect(screen.getByText('Skipped: Walking Lunge · no sets logged')).toBeOnTheScreen();
    expect(screen.queryByText(/^Next:|No next session/)).toBeNull();
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(screen.queryByTestId('progress-session-11-summary')).toBeNull();
  });

  // Review (PR 292): a past summary states dumbbell loads per dumbbell, as the
  // completion summary does (issue #218).
  test('a past dumbbell session states its heaviest load per dumbbell', () => {
    mockState.movements = [{ movement_id: 1, name: 'Goblet Squat', supportedPrefixes: ['DB'] }];
    render(<ProgressScreen />);
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(screen.getByText(/heaviest load used 16 kg per dumbbell/)).toBeOnTheScreen();
  });

  test('a past session of a lift with no dumbbell has no per-dumbbell wording', () => {
    mockState.movements = [{ movement_id: 1, name: 'Goblet Squat', supportedPrefixes: ['DB', 'KB'] }];
    mockState.loadIntents = { 1: 'KB' };
    render(<ProgressScreen />);
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(screen.getByText(/heaviest load used 16 kg/)).toBeOnTheScreen();
    expect(screen.queryByText(/per dumbbell/)).toBeNull();
  });

  // Review (PR 194): a read that fails is not an empty session.
  test('a summary that cannot be read does not say that no sets were logged', () => {
    mockState.loadSessionSummaryFacts = jest.fn(() => { throw new Error('synthetic read failure'); });
    render(<ProgressScreen />);
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(screen.getByText("This session's summary could not be read.")).toBeOnTheScreen();
    expect(screen.queryByText('No sets were logged in this session.')).toBeNull();
  });

  test('a session read with nothing in it still says that no sets were logged', () => {
    mockState.loadSessionSummaryFacts = jest.fn(() => ({ durationMin: null, exercises: [], previousSets: [], skippedExercises: [] }));
    render(<ProgressScreen />);
    fireEvent.press(screen.getByTestId('progress-session-11'));
    expect(screen.getByText('No sets were logged in this session.')).toBeOnTheScreen();
    expect(screen.queryByText("This session's summary could not be read.")).toBeNull();
  });
});

describe('recent session rows (#201)', () => {
  test('sessions on one day are told apart by focus, exercise and set counts, with the outcome on each row', () => {
    const sameDay = new SpyDate('2026-11-04T10:30:00').getTime();
    mockState = state({
      loadRecentOutcomes: jest.fn(() => [
        { sessionId: 3, outcomeKind: 'followed_plan', finalizedAtMs: sameDay + 7200000, focus: 'upper', originKind: 'planned', exerciseCount: 3, loggedSetCount: 9 },
        { sessionId: 2, outcomeKind: 'session_recorded', finalizedAtMs: sameDay + 3600000, focus: null, originKind: 'free_form', exerciseCount: 1, loggedSetCount: 4 },
        { sessionId: 1, outcomeKind: 'followed_plan', finalizedAtMs: sameDay, focus: 'lower', originKind: 'planned', exerciseCount: 2, loggedSetCount: 6 },
      ]),
    });
    render(<ProgressScreen />);
    expect(screen.getByText(/^Upper · 3 exercises · 9 sets/)).toBeOnTheScreen();
    expect(screen.getByText(/^Extra session · 1 exercise · 4 sets/)).toBeOnTheScreen();
    expect(screen.getByText(/^Lower · 2 exercises · 6 sets/)).toBeOnTheScreen();
    expect(screen.getAllByText('Plan followed')).toHaveLength(2);
    expect(screen.getByText('Session recorded')).toBeOnTheScreen();
  });
});

test('renders TRAINING FOCUS weekly muscle completion and GOALS on the primary Progress tab (S1-022)', () => {
  mockState = state({
    today: '2026-11-04',
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest', 'biceps'], customised: true, movementControl: false },
    blockSessions: [{
      plannedSessionId: 1,
      weekIndex: 1,
      dayIndex: 1,
      focus: 'upper',
      phase: 'accumulation',
      sessionDate: '2026-11-04',
      slotCount: 1,
      completionStatus: 'complete',
    }],
    loadRecentOutcomes: jest.fn(() => [{
      sessionId: 20,
      outcomeKind: 'followed_plan',
      finalizedAtMs: new SpyDate('2026-11-04T10:30:00').getTime(),
      focus: 'upper',
      originKind: 'planned',
      exerciseCount: 1,
      loggedSetCount: 3,
    }]),
    loadSessionSummaryFacts: jest.fn(() => ({
      durationMin: 28,
      exercises: [{
        movementId: 10,
        movementName: 'Incline Dumbbell Press',
        plannedSets: 3,
        sets: [
          { reps: 8, loadKg: 20, timeS: null },
          { reps: 8, loadKg: 20, timeS: null },
          { reps: 8, loadKg: 20, timeS: null },
        ],
      }],
      previousSets: [],
      skippedExercises: [],
    })),
    loadSessionSlots: jest.fn(() => [{
      slotIndex: 0,
      plannedSlotId: 1,
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      sets: 3,
      reps: 8,
      target: { kind: 'reps', reps: 8 },
      targetRpe: 8,
      overrideLoadKg: null,
      overrideReason: null,
    }]),
    movements: [{ movement_id: 10, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] }],
    goals: [{
      goalId: 'g1',
      status: 'active',
      revision: 1,
      goal: {
        specificOutcome: 'Goblet squat 40 kg for 10',
        metricId: 'load_kg',
        unit: 'kg',
        measurementMethod: 'Goblet squat, 10 reps',
        baselineKnown: true,
        baselineValue: 24,
        targetValue: 40,
        reason: 'Stronger legs',
        requestedDeadline: '2026-12-01',
      },
      observations: [{ observationId: 'o1', observedOn: '2026-11-01', value: 32, unit: 'kg', metricId: 'load_kg' }],
    }],
  });

  render(<ProgressScreen />);

  expect(screen.getByTestId('progress-focus-summary')).toHaveTextContent('Beach muscles (edited): upper chest, biceps');
  expect(screen.getByTestId('progress-focus-muscle-upper_chest')).toHaveTextContent(
    'Upper chest · 3 of 3 planned sets completed this week',
  );
  expect(screen.getByTestId('progress-focus-muscle-biceps')).toHaveTextContent(
    'Biceps · 0 of 0 planned sets completed this week',
  );
  expect(screen.getByTestId('progress-goal-g1')).toBeOnTheScreen();
  expect(screen.getByText(/Goblet squat 40 kg for 10/)).toBeOnTheScreen();
  expect(screen.getByText(/About 50% of the way/)).toBeOnTheScreen();
});

test('WO03-SOL-01: finalized planned session whose focus exercise was skipped reports 0 of 3 planned sets completed', () => {
  mockState = state({
    today: '2026-11-04',
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest'], customised: false, movementControl: false },
    blockSessions: [{
      plannedSessionId: 1,
      weekIndex: 1,
      dayIndex: 1,
      focus: 'upper',
      phase: 'accumulation',
      sessionDate: '2026-11-04',
      slotCount: 1,
      completionStatus: 'complete',
    }],
    loadRecentOutcomes: jest.fn(() => [{
      sessionId: 21,
      outcomeKind: 'adapted_session',
      finalizedAtMs: new SpyDate('2026-11-04T10:30:00').getTime(),
      focus: 'upper',
      originKind: 'planned',
      exerciseCount: 0,
      loggedSetCount: 0,
    }]),
    loadSessionSummaryFacts: jest.fn(() => ({
      durationMin: 6,
      exercises: [],
      previousSets: [],
      skippedExercises: [{ name: 'Incline Dumbbell Press', plannedSets: 3, loggedSets: 0, loggedAs: [] }],
    })),
    loadSessionSlots: jest.fn(() => [{
      slotIndex: 0,
      plannedSlotId: 1,
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      sets: 3,
      reps: 8,
      target: { kind: 'reps', reps: 8 },
      targetRpe: 8,
      overrideLoadKg: null,
      overrideReason: null,
    }]),
    movements: [{ movement_id: 10, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] }],
    goals: [],
  });

  render(<ProgressScreen />);
  expect(screen.getByTestId('progress-focus-muscle-upper_chest')).toHaveTextContent(
    'Upper chest · 0 of 3 planned sets completed this week',
  );
});

test.each(['in-memory', 'SQLite'])('Progress excludes an older workout when a replacement block reuses its plan ID (%s)', (backend) => {
  const sameDayMs = new SpyDate('2026-11-04T09:00:00').getTime();
  const createdAtMs = sameDayMs - 3600000;
  const archivedFinalizedAtMs = createdAtMs - 60000;
  mockState = state({
    today: '2026-11-04',
    block: {
      blockId: 3,
      startDate: '2026-11-04',
      objective: 'hypertrophy',
      createdAtMs,
    },
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest'], customised: false, movementControl: false },
    blockSessions: [{
      plannedSessionId: 101,
      weekIndex: 1,
      dayIndex: 1,
      focus: 'upper',
      phase: 'accumulation',
      sessionDate: '2026-11-04',
      slotCount: 1,
      completionStatus: 'halted',
    }],
    loadRecentOutcomes: jest.fn(() => [{
      sessionId: 20,
      sourcePlannedSessionId: 101,
      outcomeKind: 'stopped_safely',
      finalizedAtMs: sameDayMs + 3600000,
      focus: 'upper',
      originKind: 'planned',
      exerciseCount: 1,
      loggedSetCount: 1,
    }, {
      sessionId: 19,
      sourcePlannedSessionId: 101,
      outcomeKind: 'followed_plan',
      finalizedAtMs: archivedFinalizedAtMs,
      focus: 'upper',
      originKind: 'planned',
      exerciseCount: 1,
      loggedSetCount: 3,
    }]),
    loadSessionSummaryFacts: jest.fn((sessionId) => ({
      durationMin: 30,
      exercises: [{
        movementId: 10,
        movementName: 'Incline Dumbbell Press',
        plannedSets: 3,
        sets: Array.from({ length: sessionId === 20 ? 1 : 3 }, () => ({ reps: 8, loadKg: 20, timeS: null })),
      }],
      previousSets: [],
      skippedExercises: [],
    })),
    loadSessionSlots: jest.fn(() => [{
      slotIndex: 0,
      plannedSlotId: 1010,
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      sets: 3,
      reps: 8,
      target: { kind: 'reps', reps: 8 },
      targetRpe: 8,
      overrideLoadKg: null,
      overrideReason: null,
    }]),
    movements: [{ movement_id: 10, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] }],
    goals: [],
  });

  const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
  const db = backend === 'SQLite' ? makeNodeSqliteDriver() : null;
  try {
    if (db !== null) {
      db.raw.exec(`
        CREATE TABLE planned_session (planned_session_id INTEGER PRIMARY KEY, block_id INTEGER);
        CREATE TABLE session (session_id INTEGER PRIMARY KEY, started_at_ms INTEGER);
        CREATE TABLE session_outcome (session_id INTEGER PRIMARY KEY, finalized_at_ms INTEGER, origin_kind TEXT);
        CREATE TABLE session_origin (session_id INTEGER PRIMARY KEY, origin_kind TEXT, source_planned_session_id INTEGER);
        INSERT INTO planned_session VALUES (100, 1), (101, 2);
        INSERT INTO session_origin VALUES (19, 'planned', 101);
        DELETE FROM planned_session WHERE block_id = 2;
        INSERT INTO planned_session (block_id) VALUES (3);
        INSERT INTO session_origin VALUES (20, 'planned', 101), (21, 'planned', 101);
      `);
      expect(db.raw.prepare('SELECT planned_session_id FROM planned_session WHERE block_id = 3').get()).toEqual({
        planned_session_id: 101,
      });
      const insertSession = db.raw.prepare('INSERT INTO session VALUES (?, ?)');
      const insertOutcome = db.raw.prepare("INSERT INTO session_outcome VALUES (?, ?, 'planned')");
      // Session 21 started before the wipe and was finalized afterward.
      for (const [id, startedAtMs, finalizedAtMs] of [
        [19, archivedFinalizedAtMs - 60000, archivedFinalizedAtMs],
        [20, createdAtMs, sameDayMs + 3600000],
        [21, archivedFinalizedAtMs, sameDayMs],
      ]) {
        insertSession.run(id, startedAtMs);
        insertOutcome.run(id, finalizedAtMs);
      }
      mockState.status = 'ready';
      mockState.activeAthleteId = 'athlete';
      mockState.athletes = [{ id: 'athlete', dbName: 'reused-plan.sqlite' }];
      jest.spyOn(require('@op-engineering/op-sqlite'), 'open').mockReturnValue(db);
      authorizeAthleteDataBoot();
    }

    render(<ProgressScreen />);
    expect(screen.getByTestId('progress-session-19')).toBeOnTheScreen();
    expect(screen.getByTestId('progress-focus-muscle-upper_chest')).toHaveTextContent(
      'Upper chest · 1 of 3 planned sets completed this week',
    );
    expect(mockState.loadSessionSummaryFacts).toHaveBeenCalledWith(20);
    expect(mockState.loadSessionSummaryFacts).not.toHaveBeenCalledWith(19);
    expect(mockState.loadSessionSummaryFacts).not.toHaveBeenCalledWith(21);
    if (db !== null) {
      expect(db.raw.prepare('SELECT source_planned_session_id FROM session_origin WHERE session_id = 19').get()).toEqual({
        source_planned_session_id: 101,
      });
    }
  } finally {
    if (db !== null) {
      resetDataMaintenanceLockForTests();
      db.raw.close();
    }
  }
});

test('WO03-SOL-R2b: twenty-five newer extra sessions do not hide a finalized planned workout from the active week counter', () => {
  const baseMs = new SpyDate('2026-11-02T09:00:00').getTime();
  const extraRows = Array.from({ length: 25 }, (_v, i) => ({
    sessionId: 200 - i,
    outcomeKind: 'session_recorded',
    finalizedAtMs: baseMs + (26 - i) * 3600000,
    focus: null,
    originKind: 'free_form',
    exerciseCount: 1,
    loggedSetCount: 2,
  }));
  const allRows = [
    ...extraRows,
    {
      sessionId: 50,
      outcomeKind: 'followed_plan',
      finalizedAtMs: baseMs,
      focus: 'upper',
      originKind: 'planned',
      exerciseCount: 1,
      loggedSetCount: 3,
    },
  ];
  const db = makeNodeSqliteDriver();
  db.raw.exec('CREATE TABLE session (session_id INTEGER PRIMARY KEY, started_at_ms INTEGER)');
  db.raw.exec('CREATE TABLE session_outcome (session_id INTEGER PRIMARY KEY, finalized_at_ms INTEGER, origin_kind TEXT)');
  db.raw.exec('CREATE TABLE session_origin (session_id INTEGER PRIMARY KEY, origin_kind TEXT, source_planned_session_id INTEGER)');
  const insertSession = db.raw.prepare('INSERT INTO session VALUES (?, ?)');
  const insertOutcome = db.raw.prepare('INSERT INTO session_outcome VALUES (?, ?, ?)');
  const insertOrigin = db.raw.prepare('INSERT INTO session_origin VALUES (?, ?, ?)');
  for (const row of allRows) {
    insertSession.run(row.sessionId, row.finalizedAtMs - 60000);
    insertOutcome.run(row.sessionId, row.finalizedAtMs, row.originKind);
    insertOrigin.run(row.sessionId, row.originKind, row.sessionId === 50 ? 1 : null);
  }
  // A plan link without a finalized outcome must not be read for set credit.
  insertSession.run(49, baseMs - 60000);
  insertOrigin.run(49, 'planned', 1);
  const open = jest.spyOn(require('@op-engineering/op-sqlite'), 'open').mockReturnValue(db);
  const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
  authorizeAthleteDataBoot();
  mockState = state({
    status: 'ready',
    activeAthleteId: 'athlete',
    athletes: [{ id: 'athlete', dbName: 'active-week.sqlite' }],
    today: '2026-11-04',
    block: {
      blockId: 1,
      startDate: '2026-11-02',
      objective: 'hypertrophy',
      createdAtMs: baseMs - 60000,
    },
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest'], customised: false, movementControl: false },
    blockSessions: [{
      plannedSessionId: 1,
      weekIndex: 1,
      dayIndex: 1,
      focus: 'upper',
      phase: 'accumulation',
      sessionDate: '2026-11-02',
      slotCount: 1,
      completionStatus: 'complete',
    }],
    loadRecentOutcomes: jest.fn((limit = 20) => allRows.slice(0, limit)),
    loadSessionSummaryFacts: jest.fn((sessionId) => (
      sessionId === 50
        ? {
            durationMin: 32,
            exercises: [{
              movementId: 10,
              movementName: 'Incline Dumbbell Press',
              plannedSets: 3,
              sets: [
                { reps: 8, loadKg: 20, timeS: null },
                { reps: 8, loadKg: 20, timeS: null },
                { reps: 8, loadKg: 20, timeS: null },
              ],
            }],
            previousSets: [],
            skippedExercises: [],
          }
        : { durationMin: 15, exercises: [], previousSets: [], skippedExercises: [] }
    )),
    loadSessionSlots: jest.fn(() => [{
      slotIndex: 0,
      plannedSlotId: 1,
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      sets: 3,
      reps: 8,
      target: { kind: 'reps', reps: 8 },
      targetRpe: 8,
      overrideLoadKg: null,
      overrideReason: null,
    }]),
    movements: [{ movement_id: 10, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] }],
    goals: [],
  });

  try {
    render(<ProgressScreen />);
    expect(mockState.loadRecentOutcomes).toHaveBeenCalledTimes(1);
    expect(mockState.loadRecentOutcomes).toHaveBeenCalledWith(20);
    expect(open).toHaveBeenCalledWith({ name: 'active-week.sqlite' });
    expect(screen.getByTestId('progress-focus-muscle-upper_chest')).toHaveTextContent(
      'Upper chest · 3 of 3 planned sets completed this week',
    );
    expect(mockState.loadSessionSummaryFacts).toHaveBeenCalledWith(50);
    expect(mockState.loadSessionSummaryFacts).not.toHaveBeenCalledWith(49);
    fireEvent.press(screen.getByLabelText('Earlier sessions (15)'));
    expect(screen.getByTestId('progress-session-181')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-session-180')).toBeNull();
    expect(screen.queryByTestId('progress-session-50')).toBeNull();
  } finally {
    resetDataMaintenanceLockForTests();
    db.raw.close();
  }
});

test('Progress keeps the Plan calendar week on its last recovery day', () => {
  mockState = state({
    today: '2026-11-08',
    block: { blockId: 1, startDate: '2026-11-02', objective: 'strength', createdAtMs: 1 },
    blockSessions: [
      { plannedSessionId: 101, weekIndex: 1, sessionDate: '2026-11-06', completionStatus: 'complete' },
      { plannedSessionId: 102, weekIndex: 2, sessionDate: '2026-11-09', completionStatus: null },
    ],
    focus: { bundleId: null, muscles: ['chest'], customised: true, movementControl: false },
    movements: [{ movement_id: 10, targetMuscles: ['chest'] }],
    loadSessionSlots: jest.fn((planId) => [{ movementId: 10, sets: planId === 101 ? 3 : 6 }]),
    loadRecentOutcomes: jest.fn(() => [{
      sessionId: 50, sourcePlannedSessionId: 101, outcomeKind: 'stopped_safely', originKind: 'planned',
      finalizedAtMs: new SpyDate('2026-11-06T09:00:00').getTime(),
    }]),
    loadSessionSummaryFacts: jest.fn(() => ({ exercises: [{ movementId: 10, plannedSets: 3, sets: [{}] }] })),
  });

  const view = render(<ProgressScreen />);
  expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
    'Chest · 1 of 3 planned sets completed this week',
  );
  mockState.today = '2026-11-09';
  view.rerender(<ProgressScreen />);
  expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
    'Chest · 0 of 6 planned sets completed this week',
  );
});

test('Progress hides weekly totals after a slot read fails and keeps Recent Sessions usable', () => {
  const loadSessionSlots = jest.fn((planId) => {
    if (planId === 102) throw new Error('unreadable planned slots');
    return [{ movementId: 10, sets: 3 }];
  });
  const loadSessionSummaryFacts = jest.fn(() => ({ durationMin: null, exercises: [], previousSets: [], skippedExercises: [] }));
  mockState = state({
    today: '2026-11-04',
    block: { blockId: 1, startDate: '2026-11-02', objective: 'strength', createdAtMs: 1 },
    blockSessions: [
      { plannedSessionId: 101, weekIndex: 1, sessionDate: '2026-11-02', completionStatus: 'complete' },
      { plannedSessionId: 102, weekIndex: 1, sessionDate: '2026-11-04', completionStatus: null },
    ],
    focus: { bundleId: null, muscles: ['chest'], customised: true, movementControl: false },
    movements: [{ movement_id: 10, targetMuscles: ['chest'] }],
    loadSessionSlots,
    loadRecentOutcomes: jest.fn(() => [{
      sessionId: 50, sourcePlannedSessionId: 101, outcomeKind: 'stopped_safely', originKind: 'planned',
      finalizedAtMs: new SpyDate('2026-11-02T09:00:00').getTime(),
    }]),
    loadSessionSummaryFacts,
  });

  render(<ProgressScreen />);
  expect(loadSessionSlots).toHaveBeenCalledWith(102);
  expect(screen.queryByTestId('progress-focus-muscle-chest')).toBeNull();
  expect(loadSessionSummaryFacts).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('progress-session-50'));
  expect(screen.getByTestId('progress-session-50-summary')).toBeOnTheScreen();
});

test('Progress hides partial weekly totals after a workout summary read fails and keeps Recent Sessions usable', () => {
  const loadSessionSummaryFacts = jest.fn((id) => {
    if (id === 50) throw new Error('unreadable session facts');
    return {
      durationMin: 30,
      exercises: [{ movementId: 10, movementName: 'Incline Dumbbell Press', plannedSets: 3, sets: [{ reps: 8 }] }],
      previousSets: [],
      skippedExercises: [],
    };
  });
  mockState = state({
    today: '2026-11-04',
    block: { blockId: 1, startDate: '2026-11-02', objective: 'strength', createdAtMs: 1 },
    blockSessions: [
      { plannedSessionId: 101, weekIndex: 1, sessionDate: '2026-11-02', completionStatus: 'complete' },
      { plannedSessionId: 102, weekIndex: 1, sessionDate: '2026-11-04', completionStatus: 'complete' },
    ],
    focus: { bundleId: null, muscles: ['chest'], customised: true, movementControl: false },
    movements: [{ movement_id: 10, targetMuscles: ['chest'] }],
    loadSessionSlots: jest.fn(() => [{ movementId: 10, sets: 3 }]),
    loadRecentOutcomes: jest.fn(() => [
      { sessionId: 51, sourcePlannedSessionId: 102, outcomeKind: 'followed_plan', originKind: 'planned', finalizedAtMs: new SpyDate('2026-11-04T09:00:00').getTime() },
      { sessionId: 50, sourcePlannedSessionId: 101, outcomeKind: 'followed_plan', originKind: 'planned', finalizedAtMs: new SpyDate('2026-11-02T09:00:00').getTime() },
    ]),
    loadSessionSummaryFacts,
  });

  render(<ProgressScreen />);
  expect(loadSessionSummaryFacts).toHaveBeenCalledWith(51);
  expect(loadSessionSummaryFacts).toHaveBeenCalledWith(50);
  expect(screen.queryByTestId('progress-focus-muscle-chest')).toBeNull();
  fireEvent.press(screen.getByTestId('progress-session-51'));
  const summary = within(screen.getByTestId('progress-session-51-summary'));
  expect(summary.getByText(/^Incline Dumbbell Press .*1 set logged/)).toBeOnTheScreen();
});

test('WO03-SOL-R3: catching up on a missed Week 1 workout during Week 2 does not credit Week 2 counter or read Week 1 summary facts', () => {
  const weekTwoMs = new SpyDate('2026-11-09T09:00:00').getTime();
  const catchUpMs = new SpyDate('2026-11-10T09:00:00').getTime();
  const factsSpy = jest.fn((sessionId) => ({
    durationMin: 30,
    previousSets: [],
    skippedExercises: [],
    exercises: [{
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      plannedSets: 3,
      sets: Array.from({ length: sessionId === 20 ? 1 : 3 }, () => ({ reps: 8, loadKg: 20, timeS: null })),
    }],
  }));
  mockState = state({
    today: '2026-11-10',
    block: {
      blockId: 2,
      startDate: '2026-11-02',
      objective: 'hypertrophy',
      createdAtMs: new SpyDate('2026-11-02T08:00:00').getTime(),
    },
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest'], customised: false, movementControl: false },
    blockSessions: [
      { plannedSessionId: 101, weekIndex: 1, dayIndex: 1, focus: 'upper', phase: 'accumulation', sessionDate: '2026-11-06', slotCount: 1, completionStatus: 'complete' },
      { plannedSessionId: 102, weekIndex: 2, dayIndex: 1, focus: 'upper', phase: 'accumulation', sessionDate: '2026-11-09', slotCount: 1, completionStatus: 'complete' },
      { plannedSessionId: 103, weekIndex: 2, dayIndex: 2, focus: 'upper', phase: 'accumulation', sessionDate: '2026-11-11', slotCount: 1, completionStatus: null },
    ],
    loadRecentOutcomes: jest.fn((limit = 20) => [
      { sessionId: 21, outcomeKind: 'adapted_session', finalizedAtMs: catchUpMs, focus: 'upper', originKind: 'planned', exerciseCount: 1, loggedSetCount: 3 },
      { sessionId: 20, outcomeKind: 'adapted_session', finalizedAtMs: weekTwoMs, focus: 'upper', originKind: 'planned', exerciseCount: 1, loggedSetCount: 1 },
    ].slice(0, limit)),
    loadSessionSummaryFacts: factsSpy,
    loadSessionSlots: jest.fn((plannedSessionId) => [{
      slotIndex: 0,
      plannedSlotId: plannedSessionId * 10,
      movementId: 10,
      movementName: 'Incline Dumbbell Press',
      sets: 3,
      reps: 8,
      target: { kind: 'reps', reps: 8 },
      targetRpe: 8,
      overrideLoadKg: null,
      overrideReason: null,
    }]),
    movements: [{ movement_id: 10, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] }],
    goals: [],
  });

  render(<ProgressScreen />);
  expect(screen.getByTestId('progress-focus-muscle-upper_chest')).toHaveTextContent(
    'Upper chest · 1 of 6 planned sets completed this week',
  );
  const readIds = [...new Set(factsSpy.mock.calls.map(([id]) => id))];
  expect(readIds).toEqual([20]);
});

test('WO03-SOL-R5: real store keeps a Week 1 catch-up closed on the first day of Week 2 out of Week 2 via persisted session_origin', async () => {
  const Clock = global.Date;
  let now = new Clock('2026-11-08T23:30:00').getTime();
  global.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return ++now; }
  };
  try {
    mockDriver = makeNodeSqliteDriver();
    const { useStore: realUseStore } = jest.requireActual('../../src/state/useStore');
    const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
    const { offPlanStartTarget } = require('../../src/state/offPlanStart');
    mockStoreOverride = realUseStore;

    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    const realState = () => realUseStore.getState();
    const raw = () => mockDriver.raw;
    const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);

    realUseStore.setState({
      status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
      prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
    });
    realState().boot();
    for (let i = 0; i < 500 && realState().status !== 'ready'; i += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    expect(realState().status).toBe('ready');
    realState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
    });
    raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-04', 1000, 40)");

    const movementId = idOf('Incline Dumbbell Press');
    raw().prepare(
      "INSERT INTO training_block (block_id, start_date, objective, created_at_ms, status) VALUES (1, ?, 'hypertrophy', ?, 'active')",
    ).run('2026-11-02', new Clock('2026-11-02T07:00:00').getTime());
    for (const [id, week, day, date] of [[101, 1, 5, '2026-11-06'], [102, 2, 1, '2026-11-09'], [103, 2, 3, '2026-11-11']]) {
      raw().prepare(
        "INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (?, 1, ?, ?, 'upper', 'accumulation', ?)",
      ).run(id, week, day, date);
      raw().prepare(
        'INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, 1, ?, 3, 8, 8)',
      ).run(id * 10, id, movementId);
    }

    realState().rolloverDay();
    realState().refreshBlock();
    const target = offPlanStartTarget(realState().blockSessions, realState().today);
    expect(target.session.plannedSessionId).toBe(101);
    realState().startSession(false, target.session.plannedSessionId);
    expect(realState().error).toBeNull();
    const catchUpId = realState().session.sessionId;

    const logSets = (count) => {
      const slot = realState().sessionPlan[0];
      realState().finishPreparation('already_warm', realState().preparation.revision);
      for (let index = 0; index < count; index += 1) {
        realState().logSet(slot.movementId, 8, 20, 8, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
        expect(realState().error).toBeNull();
        realState().skipRunnerRest();
      }
    };
    logSets(3);

    now = new Clock('2026-11-09T00:05:00').getTime();
    realUseStore.setState({
      session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null,
    });
    realState().rolloverDay();
    expect(realState().finishEarlierSession(catchUpId)).toBe(true);
    expect(realState().todayPlan.plannedSessionId).toBe(102);

    now = new Clock('2026-11-09T09:00:00').getTime();
    realState().startSession();
    expect(realState().error).toBeNull();
    const scheduledId = realState().session.sessionId;
    logSets(1);
    realState().runnerHalt('manual');
    realState().endSession();
    expect(realState().error).toBeNull();
    expect(realState().session).toBeNull();

    const origins = raw().prepare(
      'SELECT session_id, source_planned_session_id FROM session_origin WHERE session_id IN (?, ?) ORDER BY session_id',
    ).all(catchUpId, scheduledId);
    expect(origins).toEqual([
      { session_id: catchUpId, source_planned_session_id: 101 },
      { session_id: scheduledId, source_planned_session_id: 102 },
    ]);

    const facts = jest.fn(realState().loadSessionSummaryFacts);
    realUseStore.setState({
      loadSessionSummaryFacts: facts,
      focus: { bundleId: 'beach_muscles', muscles: ['chest'], customised: false, movementControl: false },
    });
    const view = render(<ProgressScreen />);
    try {
      const observed = {
        rendered: screen.getByTestId('progress-focus-muscle-chest').props.children,
        readIds: facts.mock.calls.map(([id]) => id),
      };
      expect(observed).toEqual({
        rendered: 'Chest · 1 of 6 planned sets completed this week',
        readIds: [scheduledId],
      });
    } finally {
      view.unmount();
      realUseStore.setState({ loadSessionSummaryFacts: facts.getMockImplementation() });
      resetDataMaintenanceLockForTests();
    }
  } finally {
    mockStoreOverride = null;
    mockDriver = null;
    global.Date = Clock;
  }
}, 60_000);

test('WO03-SOL-R6: rerendering, tapping Recent Sessions rows, and remounting Progress do not allocate additional native op-sqlite readers', async () => {
  const Clock = global.Date;
  let now = new Clock('2026-11-08T23:30:00').getTime();
  global.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return ++now; }
  };
  const origProxy = global.__OPSQLiteProxy;
  const mockOp = require('@op-engineering/op-sqlite');
  const origOpen = mockOp.open;
  try {
    mockDriver = makeNodeSqliteDriver();
    const { useStore: realUseStore } = jest.requireActual('../../src/state/useStore');
    const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
    const { offPlanStartTarget } = require('../../src/state/offPlanStart');
    mockStoreOverride = realUseStore;

    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    const realState = () => realUseStore.getState();
    const raw = () => mockDriver.raw;
    const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);

    realUseStore.setState({
      status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
      prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
    });
    realState().boot();
    for (let i = 0; i < 500 && realState().status !== 'ready'; i += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    expect(realState().status).toBe('ready');
    realState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
    });
    raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-04', 1000, 40)");

    const movementId = idOf('Incline Dumbbell Press');
    raw().prepare(
      "INSERT INTO training_block (block_id, start_date, objective, created_at_ms, status) VALUES (1, ?, 'hypertrophy', ?, 'active')",
    ).run('2026-11-02', new Clock('2026-11-02T07:00:00').getTime());
    for (const [id, week, day, date] of [[101, 1, 5, '2026-11-06'], [102, 2, 1, '2026-11-09'], [103, 2, 3, '2026-11-11']]) {
      raw().prepare(
        "INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (?, 1, ?, ?, 'upper', 'accumulation', ?)",
      ).run(id, week, day, date);
      raw().prepare(
        'INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, 1, ?, 3, 8, 8)',
      ).run(id * 10, id, movementId);
    }

    realState().rolloverDay();
    realState().refreshBlock();
    const target = offPlanStartTarget(realState().blockSessions, realState().today);
    realState().startSession(false, target.session.plannedSessionId);
    const catchUpId = realState().session.sessionId;

    const logSets = (count) => {
      const slot = realState().sessionPlan[0];
      realState().finishPreparation('already_warm', realState().preparation.revision);
      for (let index = 0; index < count; index += 1) {
        realState().logSet(slot.movementId, 8, 20, 8, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
        realState().skipRunnerRest();
      }
    };
    logSets(3);

    now = new Clock('2026-11-09T00:05:00').getTime();
    realUseStore.setState({
      session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null,
    });
    realState().rolloverDay();
    expect(realState().finishEarlierSession(catchUpId)).toBe(true);

    now = new Clock('2026-11-09T09:00:00').getTime();
    realState().startSession();
    const scheduledId = realState().session.sessionId;
    logSets(1);
    realState().runnerHalt('manual');
    realState().endSession();

    const nativeReads = [];
    const readerClose = jest.fn();
    global.__OPSQLiteProxy = {};
    mockOp.open = ({ name }) => {
      nativeReads.push(name);
      return { executeSync: (...args) => mockDriver.executeSync(...args), close: readerClose };
    };

    realUseStore.setState({
      focus: { bundleId: 'beach_muscles', muscles: ['chest'], customised: false, movementControl: false },
    });
    const view = render(<ProgressScreen />);
    try {
      expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
        'Chest · 1 of 6 planned sets completed this week',
      );
      const openAfterMount = nativeReads.length;
      for (let r = 0; r < 12; r += 1) {
        view.rerender(<ProgressScreen />);
      }
      for (let n = 0; n < 12; n += 1) {
        fireEvent.press(screen.getByTestId(`progress-session-${scheduledId}`));
        expect(Boolean(screen.queryByTestId(`progress-session-${scheduledId}-summary`))).toBe(n % 2 === 0);
      }
      view.unmount();
      const remounted = render(<ProgressScreen />);
      try {
        expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
          'Chest · 1 of 6 planned sets completed this week',
        );
      } finally {
        remounted.unmount();
      }
      const additionalNativeOpens = nativeReads.length - openAfterMount;
      expect(additionalNativeOpens).toBe(0);
    } finally {
      resetDataMaintenanceLockForTests();
    }
  } finally {
    mockOp.open = origOpen;
    global.__OPSQLiteProxy = origProxy;
    mockStoreOverride = null;
    mockDriver = null;
    global.Date = Clock;
  }
}, 60_000);

test('WO03-ASTRA-R7a: transient session_origin query failure is not cached and recovers to 1 of 6 on next render without replacing store slices', async () => {
  const Clock = global.Date;
  let now = new Clock('2026-11-08T23:30:00').getTime();
  global.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return ++now; }
  };
  const origProxy = global.__OPSQLiteProxy;
  const mockOp = require('@op-engineering/op-sqlite');
  const origOpen = mockOp.open;
  try {
    mockDriver = makeNodeSqliteDriver();
    const { useStore: realUseStore } = jest.requireActual('../../src/state/useStore');
    const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
    const { offPlanStartTarget } = require('../../src/state/offPlanStart');
    mockStoreOverride = realUseStore;

    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    const realState = () => realUseStore.getState();
    const raw = () => mockDriver.raw;
    const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);

    realUseStore.setState({
      status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
      prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
    });
    realState().boot();
    for (let i = 0; i < 500 && realState().status !== 'ready'; i += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    expect(realState().status).toBe('ready');
    realState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
    });
    raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-04', 1000, 40)");

    const movementId = idOf('Incline Dumbbell Press');
    raw().prepare(
      "INSERT INTO training_block (block_id, start_date, objective, created_at_ms, status) VALUES (1, ?, 'hypertrophy', ?, 'active')",
    ).run('2026-11-02', new Clock('2026-11-02T07:00:00').getTime());
    for (const [id, week, day, date] of [[101, 1, 5, '2026-11-06'], [102, 2, 1, '2026-11-09'], [103, 2, 3, '2026-11-11']]) {
      raw().prepare(
        "INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (?, 1, ?, ?, 'upper', 'accumulation', ?)",
      ).run(id, week, day, date);
      raw().prepare(
        'INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, 1, ?, 3, 8, 8)',
      ).run(id * 10, id, movementId);
    }

    realState().rolloverDay();
    realState().refreshBlock();
    const target = offPlanStartTarget(realState().blockSessions, realState().today);
    realState().startSession(false, target.session.plannedSessionId);
    const catchUpId = realState().session.sessionId;

    const logSets = (count) => {
      const slot = realState().sessionPlan[0];
      realState().finishPreparation('already_warm', realState().preparation.revision);
      for (let index = 0; index < count; index += 1) {
        realState().logSet(slot.movementId, 8, 20, 8, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
        realState().skipRunnerRest();
      }
    };
    logSets(3);

    now = new Clock('2026-11-09T00:05:00').getTime();
    realUseStore.setState({
      session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null,
    });
    realState().rolloverDay();
    expect(realState().finishEarlierSession(catchUpId)).toBe(true);

    now = new Clock('2026-11-09T09:00:00').getTime();
    realState().startSession();
    logSets(1);
    realState().runnerHalt('manual');
    realState().endSession();

    let openCalls = 0;
    let shouldThrowOnce = true;
    const readerClose = jest.fn();
    global.__OPSQLiteProxy = {};
    mockOp.open = () => {
      openCalls += 1;
      return {
        executeSync: (...args) => {
          if (shouldThrowOnce) {
            shouldThrowOnce = false;
            throw new Error('transient sqlite busy');
          }
          return mockDriver.executeSync(...args);
        },
        close: readerClose,
      };
    };

    realUseStore.setState({
      focus: { bundleId: 'beach_muscles', muscles: ['chest'], customised: false, movementControl: false },
    });
    const movementsBefore = realState().movements;
    const blockBefore = realState().block;

    const view = render(<ProgressScreen />);
    try {
      expect(openCalls).toBe(1);
      expect(readerClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('progress-focus-muscle-chest')).toBeNull();
      // Rerender with identical store slices: transient failure must NOT be cached!
      view.rerender(<ProgressScreen />);
      expect(realState().movements).toBe(movementsBefore);
      expect(realState().block).toBe(blockBefore);
      expect(openCalls).toBe(2);
      expect(readerClose).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
        'Chest · 1 of 6 planned sets completed this week',
      );
      // Subsequent rerender hits the now-valid cache with zero extra opens.
      view.rerender(<ProgressScreen />);
      expect(openCalls).toBe(2);
    } finally {
      view.unmount();
      resetDataMaintenanceLockForTests();
    }
  } finally {
    mockOp.open = origOpen;
    global.__OPSQLiteProxy = origProxy;
    mockStoreOverride = null;
    mockDriver = null;
    global.Date = Clock;
  }
}, 60_000);

test('WO03-ASTRA-R7b: block-only slice replacement invalidates cached origins without refreshing movements', async () => {
  const Clock = global.Date;
  let now = new Clock('2026-11-08T23:30:00').getTime();
  global.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return ++now; }
  };
  const origProxy = global.__OPSQLiteProxy;
  const mockOp = require('@op-engineering/op-sqlite');
  const origOpen = mockOp.open;
  try {
    mockDriver = makeNodeSqliteDriver();
    const { useStore: realUseStore } = jest.requireActual('../../src/state/useStore');
    const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
    const { offPlanStartTarget } = require('../../src/state/offPlanStart');
    mockStoreOverride = realUseStore;

    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    const realState = () => realUseStore.getState();
    const raw = () => mockDriver.raw;
    const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);

    realUseStore.setState({
      status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
      prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
    });
    realState().boot();
    for (let i = 0; i < 500 && realState().status !== 'ready'; i += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    expect(realState().status).toBe('ready');
    realState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
    });
    raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-04', 1000, 40)");

    const movementId = idOf('Incline Dumbbell Press');
    raw().prepare(
      "INSERT INTO training_block (block_id, start_date, objective, created_at_ms, status) VALUES (1, ?, 'hypertrophy', ?, 'active')",
    ).run('2026-11-02', new Clock('2026-11-02T07:00:00').getTime());
    for (const [id, week, day, date] of [[101, 1, 5, '2026-11-06'], [102, 2, 1, '2026-11-09'], [103, 2, 3, '2026-11-11']]) {
      raw().prepare(
        "INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (?, 1, ?, ?, 'upper', 'accumulation', ?)",
      ).run(id, week, day, date);
      raw().prepare(
        'INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, 1, ?, 3, 8, 8)',
      ).run(id * 10, id, movementId);
    }

    realState().rolloverDay();
    realState().refreshBlock();
    const target = offPlanStartTarget(realState().blockSessions, realState().today);
    realState().startSession(false, target.session.plannedSessionId);
    const catchUpId = realState().session.sessionId;

    const logSets = (count) => {
      const slot = realState().sessionPlan[0];
      realState().finishPreparation('already_warm', realState().preparation.revision);
      for (let index = 0; index < count; index += 1) {
        realState().logSet(slot.movementId, 8, 20, 8, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
        realState().skipRunnerRest();
      }
    };
    logSets(3);

    now = new Clock('2026-11-09T00:05:00').getTime();
    realUseStore.setState({
      session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null,
      focus: { bundleId: 'beach_muscles', muscles: ['chest'], customised: false, movementControl: false },
    });
    realState().rolloverDay();
    expect(realState().finishEarlierSession(catchUpId)).toBe(true);

    now = new Clock('2026-11-09T09:00:00').getTime();
    realState().startSession();
    const scheduledId = realState().session.sessionId;
    logSets(1);
    realState().runnerHalt('manual');
    realState().endSession();

    let openCalls = 0;
    const readerClose = jest.fn();
    global.__OPSQLiteProxy = {};
    mockOp.open = () => {
      openCalls += 1;
      return { executeSync: (...args) => mockDriver.executeSync(...args), close: readerClose };
    };

    const view = render(<ProgressScreen />);
    try {
      expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
        'Chest · 1 of 6 planned sets completed this week',
      );
      const { act } = require('@testing-library/react-native');
      const movementsBefore = realState().movements;
      const opensBeforeBlockSwap = openCalls;
      raw().prepare('UPDATE session_origin SET source_planned_session_id = 101 WHERE session_id = ?').run(scheduledId);
      act(() => {
        realUseStore.setState({ block: { ...realState().block } });
      });
      expect(realState().movements).toBe(movementsBefore);
      expect(openCalls - opensBeforeBlockSwap).toBe(1);
      expect(screen.getByTestId('progress-focus-muscle-chest')).toHaveTextContent(
        'Chest · 0 of 6 planned sets completed this week',
      );
    } finally {
      view.unmount();
      resetDataMaintenanceLockForTests();
    }
  } finally {
    mockOp.open = origOpen;
    global.__OPSQLiteProxy = origProxy;
    mockStoreOverride = null;
    mockDriver = null;
    global.Date = Clock;
  }
}, 60_000);

test('WO03-ASTRA-R7c: finishEarlierSession refreshes Recent Sessions immediately on a mounted ProgressScreen', async () => {
  const Clock = global.Date;
  let now = new Clock('2026-11-08T23:30:00').getTime();
  global.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return ++now; }
  };
  const origProxy = global.__OPSQLiteProxy;
  const mockOp = require('@op-engineering/op-sqlite');
  const origOpen = mockOp.open;
  try {
    mockDriver = makeNodeSqliteDriver();
    const { useStore: realUseStore } = jest.requireActual('../../src/state/useStore');
    const { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } = require('../../src/state/dataMaintenanceLock');
    const { offPlanStartTarget } = require('../../src/state/offPlanStart');
    mockStoreOverride = realUseStore;

    resetDataMaintenanceLockForTests();
    authorizeAthleteDataBoot();
    const realState = () => realUseStore.getState();
    const raw = () => mockDriver.raw;
    const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);

    realUseStore.setState({
      status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
      prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
    });
    realState().boot();
    for (let i = 0; i < 500 && realState().status !== 'ready'; i += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    expect(realState().status).toBe('ready');
    realState().saveProfile({
      training_age: 'intermediate',
      equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
    });
    raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-04', 1000, 40)");

    const movementId = idOf('Incline Dumbbell Press');
    raw().prepare(
      "INSERT INTO training_block (block_id, start_date, objective, created_at_ms, status) VALUES (1, ?, 'hypertrophy', ?, 'active')",
    ).run('2026-11-02', new Clock('2026-11-02T07:00:00').getTime());
    for (const [id, week, day, date] of [[101, 1, 5, '2026-11-06'], [102, 2, 1, '2026-11-09'], [103, 2, 3, '2026-11-11']]) {
      raw().prepare(
        "INSERT INTO planned_session (planned_session_id, block_id, week_index, day_index, focus, phase, session_date) VALUES (?, 1, ?, ?, 'upper', 'accumulation', ?)",
      ).run(id, week, day, date);
      raw().prepare(
        'INSERT INTO planned_slot (planned_slot_id, planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, 1, ?, 3, 8, 8)',
      ).run(id * 10, id, movementId);
    }

    realState().rolloverDay();
    realState().refreshBlock();
    const target = offPlanStartTarget(realState().blockSessions, realState().today);
    realState().startSession(false, target.session.plannedSessionId);
    const catchUpId = realState().session.sessionId;

    const slot = realState().sessionPlan[0];
    realState().finishPreparation('already_warm', realState().preparation.revision);
    for (let index = 0; index < 3; index += 1) {
      realState().logSet(slot.movementId, 8, 20, 8, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
      realState().skipRunnerRest();
    }

    now = new Clock('2026-11-09T00:05:00').getTime();
    realUseStore.setState({
      session: null, runner: null, sessionMode: null, sessionPlan: [],
      preparation: null, activeSessionPlanSlotId: null, activeMovementId: null,
      focus: { bundleId: 'beach_muscles', muscles: ['chest'], customised: false, movementControl: false },
    });
    realState().rolloverDay();

    global.__OPSQLiteProxy = {};
    mockOp.open = () => ({ executeSync: (...args) => mockDriver.executeSync(...args), close: jest.fn() });

    const view = render(<ProgressScreen />);
    try {
      expect(realState().session).toBeNull();
      expect(screen.queryByTestId(`progress-session-${catchUpId}`)).toBeNull();
      const { act } = require('@testing-library/react-native');
      act(() => {
        expect(realState().finishEarlierSession(catchUpId)).toBe(true);
      });
      expect(realState().session).toBeNull();
      expect(screen.getByTestId(`progress-session-${catchUpId}`)).toBeTruthy();
    } finally {
      view.unmount();
      resetDataMaintenanceLockForTests();
    }
  } finally {
    mockOp.open = origOpen;
    global.__OPSQLiteProxy = origProxy;
    mockStoreOverride = null;
    mockDriver = null;
    global.Date = Clock;
  }
}, 60_000);
