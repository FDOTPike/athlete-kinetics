/**
 * Android audit 2026-12-22, finding F-02 (owner decision D-1, 2026-12-25): the
 * advice for chest symptoms was shown once, on the report itself. Every screen
 * then showed the general stop sentence ("rest today and check in tomorrow").
 *
 * For as long as a chest-symptom stop lasts, each screen shows the entry's own
 * sentence in place of the general one, whatever else is reported that day.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import ReadinessScreen from '../../src/screens/ReadinessScreen';
import BlockScreen from '../../src/screens/BlockScreen';
import TodayScreen from '../../src/screens/TodayScreen';
import SessionScreen from '../../src/screens/SessionScreen';
import { HaltNextText } from '../../src/components/HaltNextText';
import { SafetyReportView } from '../../src/components/SafetyReportView';
import { HALT_NEXT_TEXT } from '../../src/state/haltCopy';

jest.setTimeout(30000);

let mockState;
jest.mock('../../src/state/useStore', () => ({
  palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
  useStore: (selector) => selector({ getTrainingSupportDecision: () => ({ status: 'available', holdIds: [] }), ...mockState }),
}));

// Written out, not imported: this is the approved wording.
const CHEST = 'Chest symptoms under load: stop immediately. This is outside training; seek medical assessment.';
const TODAY = '2026-07-15';
const vector = {
  date: TODAY, readiness_score: 82, hrv_component: 84, load_component: 80, sleep_component: 79,
  spo2_component: 90, acwr: 1.02, acute_load_kg: 4200, chronic_load_kg: 4100, ln_rmssd: 4.2,
  hrv_z: 0.4, sleep_efficiency_pct: 88, spo2_night_mean: 97, computed_at_ms: 1,
};
const slot = {
  slotIndex: 0, plannedSlotId: 10, movementId: 11, movementName: 'Goblet Squat', sets: 3, reps: 8,
  target: { kind: 'reps', reps: 8 }, targetRpe: 7.5, overrideLoadKg: null, overrideReason: null,
};
const { entries } = require('../../../../packages/inference/assets/phrase-codebase.json');
const stopFor = (id) => {
  const entry = entries.find((e) => e.id === id);
  return { kind: 'matched', directive: { halt: true, followUp: null, matchedCue: entry.text, similarity: 1,
    vector: { load_modifier: 0, set_modifier: -3, rpe_cap: 0, coaching_cue: entry.cue } } };
};
let nextId = 1;
const saved = (entryId, { halt = true } = {}) => ({
  reportId: nextId++, reportedAtMs: 1, text: `report ${entryId}`, severity: 6, entryId, halt,
  effect: { halt, loadReductionPct: 0, setDelta: 0, rpeCap: null }, followUp: null,
});
const stateWith = (lastTriage, reports, overrides = {}) => ({
  status: 'ready', error: null, today: TODAY,
  activityLedger: { definitions: [], series: [], occurrences: [], completedLast28Days: 0, knownMinutesLast28Days: 0,
    completedWithUnknownDuration: 0, scheduledKnownMinutesPerWeek: 0, scheduledWithUnknownDuration: 0 },
  profile: { objective: 'strength', training_age: 'intermediate', weekly_frequency: 4,
    equipment_inventory: ['barbell', 'dumbbells', 'bench'], base_rpe_cap: 8.5, session_duration_cap_min: 60 },
  vector, trend: [], session: null,
  todayPlan: { plannedSessionId: 1, focus: 'lower', phase: 'accumulation', slots: [slot] },
  lastTriage, loadTodaySafetyReports: jest.fn(() => reports),
  uiPreferences: { sessionModeOverride: null, readinessDetail: 'summary', restTimerEnabled: true, textScale: 'system' },
  boot: jest.fn(), refreshVector: jest.fn(), loadDemoAthlete: jest.fn(), resetTrainingData: jest.fn(),
  prescription: null, profileNotes: [], triageReady: true, triaging: false,
  block: { blockId: 1, startDate: '2026-07-01', objective: 'strength', createdAtMs: 1 },
  blockMeta: { schemaType: 'LINEAR', macroBlockIndex: 1, macroPhase: 'gpp', peakShifted: false },
  hasArchivedBlock: false, oneRepMaxes: {},
  blockSessions: [{ plannedSessionId: 1, weekIndex: 1, dayIndex: 1, focus: 'lower', phase: 'accumulation',
    sessionDate: TODAY, slotCount: 1, completionStatus: null }],
  generateNewBlock: jest.fn(), loadSessionSlots: jest.fn(() => [slot]), reportSubjective: jest.fn(),
  startSession: jest.fn(), returnCheckin: null, confirmReturnCheckin: jest.fn(), dismissReturnCheckin: jest.fn(),
  getMovementAvailabilityVerdicts: jest.fn(() => []), previewTrainingProgram: jest.fn(() => ({ plan: { sessions: [] } })),
  recordedDurationsForFocus: jest.fn(() => []), beginSuspension: jest.fn(), endSuspension: jest.fn(),
  suspension: null, program: null, movements: [], niggles: [], sessionPlan: [], sets: [], freeFormStartIsEmpty: () => true,
  substitution: null, setLog: [], ...overrides,
});

const SCREENS = [
  ['Today', <TodayScreen key="t" />, {}],
  ['Plan', <BlockScreen key="p" />, {}],
  ['Plan with no readiness data', <BlockScreen key="pn" />, { vector: null }],
  ['Ready', <ReadinessScreen key="r" />, {}],
  ['Ready with no readiness data', <ReadinessScreen key="rn" />, { vector: null }],
  ['Workout with none open', <SessionScreen key="w" />, {}],
  ...[['held by a support note', { status: 'held', holdIds: [1] }], ['with support unavailable', { status: 'support_unavailable' }]]
    .flatMap(([when, decision]) => [['Today', TodayScreen], ['Plan', BlockScreen], ['Ready', ReadinessScreen], ['Workout', SessionScreen]]
      .map(([name, Screen]) => [`${name} ${when}`, <Screen key={`${name} ${when}`} />, { getTrainingSupportDecision: () => decision }])),
];
const chestOnly = () => {
  expect(screen.getAllByText(CHEST).length).toBeGreaterThan(0);
  expect(screen.queryByText(HALT_NEXT_TEXT)).toBeNull();
};
const generalOnly = () => {
  expect(screen.getAllByText(HALT_NEXT_TEXT).length).toBeGreaterThan(0);
  expect(screen.queryByText(CHEST)).toBeNull();
};

describe.each(SCREENS)('%s', (_name, element, overrides) => {
  test('a chest-symptom stop keeps its own advice', () => {
    mockState = stateWith(stopFor('pain-chest'), [saved('pain-chest')], overrides);
    render(element);
    chestOnly();
  });

  test('a later stop for something else does not hide it', () => {
    mockState = stateWith(stopFor('pain-sharp'), [saved('pain-chest'), saved('pain-sharp')], overrides);
    render(element);
    chestOnly();
  });

  test('any other stop keeps the general advice', () => {
    mockState = stateWith(stopFor('pain-sharp'), [saved('pain-sharp')], overrides);
    render(element);
    generalOnly();
  });
});

test('the advice stays when the saved reports cannot be read', () => {
  mockState = stateWith(stopFor('pain-chest'), []);
  mockState.loadTodaySafetyReports = () => { throw new Error('database closed'); };
  render(<HaltNextText />);
  chestOnly();
});

test('saved reports that could not be read are read again the next time the screen draws', () => {
  mockState = stateWith(stopFor('pain-sharp'), [saved('pain-chest'), saved('pain-sharp')]);
  let locked = true;
  const reports = mockState.loadTodaySafetyReports();
  mockState.loadTodaySafetyReports = jest.fn(() => { if (locked) throw new Error('database is locked'); return reports; });
  const view = render(<HaltNextText />);
  locked = false;
  view.rerender(<HaltNextText />);
  chestOnly();
  // Once read, the answer is kept until the stop changes.
  const reads = mockState.loadTodaySafetyReports.mock.calls.length;
  view.rerender(<HaltNextText />);
  chestOnly();
  expect(mockState.loadTodaySafetyReports.mock.calls.length - reads).toBeLessThanOrEqual(1);
});

test('Plan on hold with no stop shows the hold notice alone', () => {
  mockState = stateWith(null, [], { getTrainingSupportDecision: () => ({ status: 'held', holdIds: [1] }) });
  render(<BlockScreen />);
  expect(screen.getByTestId('training-support-notice')).toBeOnTheScreen();
  expect(screen.queryByTestId('held-screen-halt-card')).toBeNull();
  expect(screen.queryByText(HALT_NEXT_TEXT)).toBeNull();
});

test('a new report is read as soon as it changes the stop', () => {
  mockState = stateWith(stopFor('pain-sharp'), [saved('pain-sharp')]);
  const view = render(<HaltNextText />);
  generalOnly();
  mockState = { ...mockState, lastTriage: stopFor('pain-chest'), loadTodaySafetyReports: () => [saved('pain-sharp'), saved('pain-chest')] };
  view.rerender(<HaltNextText />);
  chestOnly();
});

test('the saved report shows the advice under the chest report only', () => {
  mockState = stateWith(stopFor('pain-chest'), [saved('pain-chest'), saved('pain-sharp')]);
  render(<SafetyReportView onClose={jest.fn()} />);
  expect(screen.getAllByText('Training stopped for today.')).toHaveLength(2);
  expect(screen.getAllByText(CHEST)).toHaveLength(1);
});
