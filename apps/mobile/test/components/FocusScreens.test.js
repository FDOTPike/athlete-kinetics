import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ReadinessScreen from '../../src/screens/ReadinessScreen';
import BlockScreen from '../../src/screens/BlockScreen';
import { readBlockEmphasis } from '../../src/state/sportStore';
import { theme } from '../../src/theme/theme';

let mockState;

jest.mock('@ak/inference', () => {
  const actual = jest.requireActual('@ak/inference');
  return {
    ...actual,
    SCHEMA_TYPES: ['LINEAR', 'WAVE', 'STEP', 'APRE'],
    targetLoadKg: jest.fn(() => 42.5),
    addDaysIso: jest.fn((iso, days) => {
      const date = new Date(`${iso}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    }),
  };
});
jest.mock('../../src/state/useStore', () => ({
  palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
  readFinishedProgramBlock: () => mockState.block != null,
  useStore: (selector) => selector({ getTrainingSupportDecision: () => ({ status: 'available', holdIds: [] }), ...mockState }),
}));

const TODAY = '2026-07-15';
const vector = {
  date: TODAY,
  readiness_score: 82,
  hrv_component: 84,
  load_component: 80,
  sleep_component: 79,
  spo2_component: 90,
  acwr: 1.02,
  acute_load_kg: 4200,
  chronic_load_kg: 4100,
  ln_rmssd: 4.2,
  hrv_z: 0.4,
  sleep_efficiency_pct: 88,
  spo2_night_mean: 97,
  computed_at_ms: 1,
};
const todaySlot = {
  slotIndex: 0,
  plannedSlotId: 10,
  movementId: 11,
  movementName: 'Goblet Squat',
  sets: 3,
  reps: 8,
  target: { kind: 'reps', reps: 8 },
  targetRpe: 7.5,
  overrideLoadKg: null,
  overrideReason: null,
};
const todayPlan = {
  plannedSessionId: 1,
  focus: 'lower',
  phase: 'accumulation',
  slots: [todaySlot],
};
const baseState = (overrides = {}) => ({
  status: 'ready',
  error: null,
  today: TODAY,
  activityLedger: {
    definitions: [], series: [], occurrences: [], completedLast28Days: 0,
    knownMinutesLast28Days: 0, completedWithUnknownDuration: 0,
    scheduledKnownMinutesPerWeek: 0, scheduledWithUnknownDuration: 0,
  },
  profile: {
    objective: 'strength', training_age: 'intermediate', weekly_frequency: 4,
    equipment_inventory: ['barbell', 'dumbbells', 'bench'], base_rpe_cap: 8.5,
    session_duration_cap_min: 60,
  },
  vector,
  trend: [{ date: '2026-07-14', readiness_score: 76 }],
  session: null,
  todayPlan,
  lastTriage: null,
  uiPreferences: { sessionModeOverride: null, readinessDetail: 'summary', restTimerEnabled: true, textScale: 'system' },
  boot: jest.fn(),
  refreshVector: jest.fn(),
  loadDemoAthlete: jest.fn(),
  resetTrainingData: jest.fn(),
  prescription: {
    forDate: TODAY,
    source: 'policy',
    vector: { load_modifier: 0.9, set_modifier: -1, rpe_cap: 7.5 },
  },
  profileNotes: ['Keep the lower-body volume controlled.'],
  triageReady: true,
  triaging: false,
  block: { blockId: 1, startDate: '2026-07-01', objective: 'strength', createdAtMs: 1 },
  blockMeta: { schemaType: 'LINEAR', macroBlockIndex: 1, macroPhase: 'gpp', peakShifted: false },
  hasArchivedBlock: false,
  oneRepMaxes: {},
  blockSessions: [{
    plannedSessionId: 1,
    weekIndex: 1,
    dayIndex: 1,
    focus: 'lower',
    phase: 'accumulation',
    sessionDate: TODAY,
    slotCount: 1,
    completionStatus: null,
  }],
  generateNewBlock: jest.fn(),
  loadSessionSlots: jest.fn(() => [todaySlot]),
  reportSubjective: jest.fn(() => Promise.resolve()),
  startSession: jest.fn(),
  returnCheckin: null,
  confirmReturnCheckin: jest.fn(),
  dismissReturnCheckin: jest.fn(),
  getMovementAvailabilityVerdicts: jest.fn(() => []),
  previewTrainingProgram: jest.fn(() => ({ plan: { sessions: [] } })),
  movements: [],
  niggles: [],
  ...overrides,
});

beforeEach(() => { mockState = baseState(); });

test('READY mount is never an independent database boot authority', () => {
  mockState = baseState({ status: 'booting', boot: jest.fn() });
  render(<ReadinessScreen />);
  expect(mockState.boot).not.toHaveBeenCalled();
  expect(screen.getByText('Preparing your training data.')).toBeOnTheScreen();
});

test('PLAN shows factual fixed activities without claiming it changed the coach dose', () => {
  mockState = baseState({
    activityLedger: {
      definitions: [], occurrences: [], completedLast28Days: 0, knownMinutesLast28Days: 0,
      completedWithUnknownDuration: 0, scheduledKnownMinutesPerWeek: 60,
      scheduledWithUnknownDuration: 0,
      series: [{
        seriesId: 'series-basketball', activityId: 'activity-basketball', displayName: 'Basketball',
        revision: 1, localWeekday: 5, localStartMinute: 1020, timezoneId: 'Australia/Sydney',
        timing: 'fixed', expectedDurationMin: 60, expectedEffort: null,
        effectiveStartDate: '2026-07-01', effectiveEndDate: null,
      }],
    },
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'YOUR OTHER WEEKLY ACTIVITIES' }));
  expect(screen.getByText('Friday · 5:00 pm · fixed · 60 expected minutes')).toBeOnTheScreen();
  expect(screen.getByText(/does not silently move, add, remove, or intensify coach sessions/i)).toBeOnTheScreen();
});

test('READY keeps one direct action and hides raw metrics until the relevant disclosure opens', () => {
  const openCoach = jest.fn();
  render(<ReadinessScreen onOpenCoach={openCoach} />);

  expect(screen.getByText('Ready to train')).toBeOnTheScreen();
  expect(screen.getByText("Follow today's plan at the effort it prescribes.")).toBeOnTheScreen();
  expect(screen.getByText('Lower session planned today.')).toBeOnTheScreen();
  expect(screen.getByLabelText("Review today's plan")).toBeOnTheScreen();
  expect(screen.queryByText('Your recovery signals support the planned work.')).toBeNull();
  expect(screen.queryByText('Acute to chronic load')).toBeNull();

  fireEvent.press(screen.getByLabelText('Why this recommendation'));
  // R7: the explanation attributes readiness to the RATIFIED inputs only. Load is
  // excluded from the readiness score, so it must not be named as supporting the
  // recommendation, and the normative ACWR-band score must not be rendered.
  expect(screen.getByText('Your recovery signals support the planned work.')).toBeOnTheScreen();
  expect(screen.queryByText(/recent training load/i)).toBeNull();
  expect(screen.queryByText('Load component')).toBeNull();
  expect(screen.queryByText('Acute to chronic load')).toBeNull();
  fireEvent.press(screen.getByLabelText("Review today's plan"));
  expect(openCoach).toHaveBeenCalledTimes(1);
});

test('READY renders the full vector only for profiles that explicitly request it', () => {
  mockState = baseState({
    uiPreferences: { sessionModeOverride: null, readinessDetail: 'full', restTimerEnabled: true, textScale: 'system' },
  });
  render(<ReadinessScreen />);

  fireEvent.press(screen.getByLabelText('Why this recommendation'));
  expect(screen.queryByText('Readiness estimate')).toBeNull();
  fireEvent.press(screen.getByLabelText('Full readiness metrics'));
  expect(screen.getByText('Readiness estimate')).toBeOnTheScreen();
  expect(screen.getByText('82 / 100')).toBeOnTheScreen();
});

test('READY keeps a safety halt visible and opens the read-only report view from its single action', () => {
  const openCoach = jest.fn();
  mockState = baseState({
    lastTriage: {
      kind: 'matched',
      directive: { halt: true, vector: { coaching_cue: 'Stop and recover today.' } },
    },
  });
  render(<ReadinessScreen onOpenCoach={openCoach} />);

  expect(screen.getByText('Resolve today\'s safety report')).toBeOnTheScreen();
  expect(screen.getByText('Training is paused for today. Review the report before doing more work.')).toBeOnTheScreen();
  // #185: the link opens the read-only report view, not another screen.
  fireEvent.press(screen.getByLabelText('Review safety report'));
  expect(screen.getByTestId('safety-report-view')).toBeOnTheScreen();
  expect(openCoach).not.toHaveBeenCalled();
});

test('COACH keeps the trajectory compact and expands a session only when its day is requested', () => {
  render(<BlockScreen />);

  expect(screen.getByText('Today: Lower')).toBeOnTheScreen();
  expect(screen.getByText('Four-week trajectory')).toBeOnTheScreen();
  expect(screen.queryByText('Goblet Squat')).toBeNull();
  expect(screen.queryByText('Choose a loading structure')).toBeNull();

  fireEvent.press(screen.getByLabelText(`Week 1, lower session on ${TODAY}`));
  expect(mockState.loadSessionSlots).toHaveBeenCalledWith(1);
  expect(screen.getByText('Goblet Squat')).toBeOnTheScreen();
  expect(screen.getByText('3 x 8')).toBeOnTheScreen();

  fireEvent.press(screen.getByLabelText('Why today changed'));
  expect(screen.getByText('Source')).toBeOnTheScreen();
  expect(screen.getByText('Based on your readiness')).toBeOnTheScreen();

  expect(screen.getByLabelText('Manage current block')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Manage current block'));
  expect(screen.getByText('Choose a loading structure')).toBeOnTheScreen();
});

// #171: with no block there is nothing for a loading structure to apply to,
// and "Start a new block" never reads the chips, so they are not shown.
test('Manage block shows no loading-structure chips when there is no block (#171)', () => {
  mockState = baseState({ block: null, blockMeta: null, blockSessions: [], program: null });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText('Manage block'));
  expect(screen.getByText('Coach will build from your objective, equipment, and weekly frequency.')).toBeOnTheScreen();
  expect(screen.queryByText('Choose a loading structure')).toBeNull();
  expect(screen.queryByText('Choose a structure for your first block')).toBeNull();
  expect(screen.queryByLabelText('Linear loading structure')).toBeNull();
});

describe('Plan session starts navigate only after the store creates a session', () => {
  test('a refused planned start stays on Plan, exposes the store error, and never navigates', () => {
    const onSessionStarted = jest.fn();
    mockState = baseState();
    mockState.startSession = jest.fn(() => {
      mockState.error = 'This planned session cannot start safely.';
    });

    render(<BlockScreen onSessionStarted={onSessionStarted} />);
    fireEvent.press(screen.getByLabelText('Start session'));

    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(onSessionStarted).not.toHaveBeenCalled();
    expect(screen.getByText('Today: Lower')).toBeOnTheScreen();
    expect(screen.getByTestId('plan-start-error')).toHaveTextContent(
      'This planned session cannot start safely.',
    );
  });

  test('a refused confirmed-unplanned start stays on Plan, exposes the store error, and never navigates', () => {
    const onSessionStarted = jest.fn();
    mockState = baseState({ todayPlan: null, prescription: null });
    mockState.startSession = jest.fn(() => {
      mockState.error = 'An unplanned session cannot start while training is paused.';
    });

    render(<BlockScreen onSessionStarted={onSessionStarted} />);
    fireEvent.press(screen.getByText('Start without a planned session'));
    fireEvent.press(screen.getByLabelText('Start an unplanned session'));
    fireEvent.press(screen.getByLabelText('Start unplanned session'));

    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(onSessionStarted).not.toHaveBeenCalled();
    expect(screen.getAllByText('Recovery day').length).toBeGreaterThan(0);
    expect(screen.getByTestId('plan-start-error')).toHaveTextContent(
      'An unplanned session cannot start while training is paused.',
    );
  });

  test('a successful planned start navigates exactly once and ignores a duplicate press', () => {
    const onSessionStarted = jest.fn();
    mockState = baseState();
    mockState.startSession = jest.fn(() => {
      mockState.session = { sessionId: 71, date: TODAY, startedAtMs: 1, sets: [] };
    });

    render(<BlockScreen onSessionStarted={onSessionStarted} />);
    const start = screen.getByLabelText('Start session');
    act(() => {
      fireEvent.press(start);
      fireEvent.press(start);
    });

    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(onSessionStarted).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plan-start-error')).toBeNull();
  });

  test('a successful confirmed-unplanned start navigates exactly once', () => {
    const onSessionStarted = jest.fn();
    mockState = baseState({ todayPlan: null, prescription: null });
    mockState.startSession = jest.fn(() => {
      mockState.session = { sessionId: 72, date: TODAY, startedAtMs: 1, sets: [] };
    });

    render(<BlockScreen onSessionStarted={onSessionStarted} />);
    fireEvent.press(screen.getByText('Start without a planned session'));
    fireEvent.press(screen.getByLabelText('Start an unplanned session'));
    fireEvent.press(screen.getByLabelText('Start unplanned session'));

    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(onSessionStarted).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plan-start-error')).toBeNull();
  });
});

test('R10: COACH opens the active Manage program editor directly and saves future preferences', () => {
  const updateProgramPreferences = jest.fn(() => true);
  const activeProgram = {
    programId: 7,
    objective: 'strength',
    startDate: '2026-07-01',
    horizonKind: 'weeks',
    requestedReviewDate: null,
    plannedEndDate: '2026-10-21',
    plannedBlockCount: 4,
    startingMacroBlockIndex: 1,
    schemaType: 'LINEAR',
    status: 'active',
    currentSequenceIndex: 1,
    days: [{ dayIndex: 1, focus: 'full' }],
    movementPreferences: [],
  };
  const editorPreview = {
    objective: 'strength',
    startDate: TODAY,
    requestedReviewDate: null,
    plannedEndDate: '2026-10-21',
    plannedBlockCount: 4,
    schemaType: 'LINEAR',
    days: activeProgram.days,
    plan: {
      objective: 'strength', start_date: TODAY, weeks: 4, schemaType: 'LINEAR',
      macroBlockIndex: 2, macroPhase: 'gpp', peakShifted: false,
      sessions: [], warnings: [], recovery: false, autopilotAdjusted: [],
    },
  };
  mockState = baseState({
    profile: {
      objective: 'strength', training_age: 'beginner', weekly_frequency: 1,
      equipment_inventory: [], base_rpe_cap: 9, session_duration_cap_min: 60,
    },
    suspension: null,
    program: activeProgram,
    movements: [],
    previewTrainingProgram: jest.fn(() => editorPreview),
    updateProgramPreferences,
    getMovementAvailabilityVerdicts: jest.fn(() => []),
    previewNextProgramBlock: jest.fn(() => null),
    continueTrainingProgram: jest.fn(),
    archiveTrainingProgram: jest.fn(),
  });

  render(<BlockScreen />);
  expect(screen.getByText('Change future blocks')).toBeOnTheScreen();
  expect(screen.queryByText('Manage program')).toBeNull();
  fireEvent.press(screen.getByLabelText('Manage future program preferences'));
  expect(screen.queryByText('Auto')).toBeNull();
  expect(screen.getByText('MANAGE PROGRAM')).toBeOnTheScreen();
  fireEvent.press(screen.getByText('Save future preferences'));
  expect(updateProgramPreferences).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('MANAGE PROGRAM')).toBeNull();
});

test('COACH discloses a raised autopilot attribution on demand', () => {
  const raisedSlot = { ...todaySlot, autopilot: { rpeDelta: 0.5, setDelta: 1, reason: 'raised' } };
  mockState = baseState({
    todayPlan: { ...todayPlan, slots: [raisedSlot] },
    loadSessionSlots: jest.fn(() => [raisedSlot]),
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText(`Week 1, lower session on ${TODAY}`));
  expect(screen.getByLabelText('Why Goblet Squat target changed')).toBeOnTheScreen();
  expect(screen.queryByText('Nudged up — your recent sets felt easier than planned.')).toBeNull();
  fireEvent.press(screen.getByLabelText('Why Goblet Squat target changed'));
  expect(screen.getByText('Nudged up — your recent sets felt easier than planned.')).toBeOnTheScreen();
});

test('COACH discloses eased attribution in today\'s preview', () => {
  const easedSlot = { ...todaySlot, autopilot: { rpeDelta: -0.5, setDelta: -1, reason: 'eased' } };
  mockState = baseState({ todayPlan: { ...todayPlan, slots: [easedSlot] } });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText("Preview today's session"));
  fireEvent.press(screen.getByLabelText('Why Goblet Squat target changed'));
  expect(screen.getByText('Eased off — your recent sets felt harder than planned.')).toBeOnTheScreen();
});

test('COACH discloses a held-safety autopilot attribution on demand', () => {
  const safetySlot = { ...todaySlot, autopilot: { rpeDelta: -0.5, setDelta: -1, reason: 'held_safety' } };
  mockState = baseState({
    todayPlan: { ...todayPlan, slots: [safetySlot] },
    loadSessionSlots: jest.fn(() => [safetySlot]),
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText(`Week 1, lower session on ${TODAY}`));
  fireEvent.press(screen.getByLabelText('Why Goblet Squat target changed'));
  expect(screen.getByText('Eased for safety — a recent safety signal lowered this target.')).toBeOnTheScreen();
});

// Both attribution markers are a bare "·" glyph sitting in a label-height row.
// hitSlop cannot make them tappable: React Native clips a child's extended touch
// region to its ancestors' bounds, so slop that reaches past a ~16pt row is
// simply never dispatched. The target has to be a REAL reserved box. These two
// tests assert the reserved dimensions AND that the disclosure still toggles —
// they fail if the style is dropped, and they fail if it is "fixed" by putting
// hitSlop back instead.
test('COACH reserves a real touch target for the slot attribution marker', () => {
  const raisedSlot = { ...todaySlot, autopilot: { rpeDelta: 0.5, setDelta: 1, reason: 'raised' } };
  mockState = baseState({
    todayPlan: { ...todayPlan, slots: [raisedSlot] },
    loadSessionSlots: jest.fn(() => [raisedSlot]),
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText(`Week 1, lower session on ${TODAY}`));
  const marker = screen.getByLabelText('Why Goblet Squat target changed');
  expect(StyleSheet.flatten(marker.props.style)).toMatchObject({
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
  });
  expect(marker.props.hitSlop).toBeUndefined();
  // Behaviour is unchanged: the marker still toggles its explanation.
  expect(screen.queryByText('Nudged up — your recent sets felt easier than planned.')).toBeNull();
  fireEvent.press(marker);
  expect(screen.getByText('Nudged up — your recent sets felt easier than planned.')).toBeOnTheScreen();
});

test('COACH reserves a real touch target for the macro-budget marker', () => {
  mockState = baseState({
    blockMeta: { schemaType: 'LINEAR', macroBlockIndex: 6, macroPhase: 'peak', peakShifted: false },
  });
  render(<BlockScreen />);
  const marker = screen.getByLabelText('Why effort is held steady');
  expect(StyleSheet.flatten(marker.props.style)).toMatchObject({
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
  });
  expect(marker.props.hitSlop).toBeUndefined();
  expect(screen.queryByText('Held steady — effort only rises early in a cycle.')).toBeNull();
  fireEvent.press(marker);
  expect(screen.getByText('Held steady — effort only rises early in a cycle.')).toBeOnTheScreen();
});

test('COACH explains the late-cycle upward-effort budget on demand', () => {
  mockState = baseState({
    blockMeta: { schemaType: 'LINEAR', macroBlockIndex: 6, macroPhase: 'peak', peakShifted: false },
  });
  render(<BlockScreen />);
  expect(screen.queryByText('Held steady — effort only rises early in a cycle.')).toBeNull();
  fireEvent.press(screen.getByLabelText('Why effort is held steady'));
  expect(screen.getByText('Held steady — effort only rises early in a cycle.')).toBeOnTheScreen();
});

test('COACH shows only exact finalized plan outcomes as Done or Stopped', () => {
  const planned = baseState().blockSessions[0];
  mockState = baseState({
    blockSessions: [
      { ...planned, completionStatus: 'complete' },
      { ...planned, plannedSessionId: 2, dayIndex: 2, sessionDate: '2026-07-02', completionStatus: 'halted' },
    ],
  });
  render(<BlockScreen />);

  expect(screen.getByText('Done')).toBeOnTheScreen();
  expect(screen.getByText('Stopped')).toBeOnTheScreen();
  expect(screen.getByLabelText(`Week 1, lower session on ${TODAY}, completed`)).toBeOnTheScreen();
  expect(screen.getByLabelText('Week 1, lower session on 2026-07-02, stopped')).toBeOnTheScreen();
});

test('COACH keeps trajectory labels on one line across recovery and finalized states', () => {
  const planned = baseState().blockSessions[0];
  mockState = baseState({
    todayPlan: null,
    block: { blockId: 1, startDate: '2026-07-13', objective: 'strength', createdAtMs: 1 },
    blockSessions: [
      { ...planned, plannedSessionId: 1, dayIndex: 1, sessionDate: '2026-07-13', completionStatus: 'complete' },
      { ...planned, plannedSessionId: 2, dayIndex: 2, sessionDate: '2026-07-14', completionStatus: 'halted' },
      { ...planned, plannedSessionId: 3, dayIndex: 4, sessionDate: '2026-07-16', focus: 'upper', completionStatus: null },
    ],
  });
  render(<BlockScreen />);

  expect(StyleSheet.flatten(screen.getByTestId('trajectory-week-1').props.style)).toMatchObject({
    flexDirection: 'column',
    alignItems: 'stretch',
  });
  // Issue 163: the week row spans the card, shows its scroll bar, and opens at today's cell.
  expect(screen.getByTestId('trajectory-days-week-1').props.horizontal).toBe(true);
  expect(screen.getByTestId('trajectory-days-week-1').props.showsHorizontalScrollIndicator).toBe(true);
  const scroll = screen.getByTestId('trajectory-days-week-1');
  expect(scroll.props.persistentScrollbar).toBe(true);
  fireEvent(scroll, 'layout', { nativeEvent: { layout: { width: 328 } } });
  expect(screen.getByText('Swipe across a week to see all seven days.')).toBeOnTheScreen();
  fireEvent(scroll, 'layout', { nativeEvent: { layout: { width: 480 } } });
  expect(screen.queryByText('Swipe across a week to see all seven days.')).toBeNull();
  expect(StyleSheet.flatten(screen.getByTestId('trajectory-days-week-1').props.style)).toMatchObject({
    width: '100%',
  });
  expect(StyleSheet.flatten(screen.getByTestId('trajectory-days-week-1').props.contentContainerStyle)).toMatchObject({
    flexDirection: 'row',
  });

  for (const label of ['Done', 'Stopped', 'Today', 'UPR']) {
    const token = screen.getByText(label);
    expect(token.props.numberOfLines).toBe(1);
    expect(token.props.adjustsFontSizeToFit).toBe(true);
    expect(token.props.minimumFontScale).toBe(0.7);
    expect(StyleSheet.flatten(token.props.style)).toMatchObject({
      fontSize: theme.font.eyebrow.fontSize,
      letterSpacing: 0,
    });
  }
  expect(screen.getByLabelText('Week 1, lower session on 2026-07-14, stopped')).toBeOnTheScreen();
});

test('COACH opens the trajectory week row with today\'s cell in view', () => {
  const planned = baseState().blockSessions[0];
  mockState = baseState({
    today: '2026-07-16',
    todayPlan: null,
    block: { blockId: 1, startDate: '2026-07-13', objective: 'strength', createdAtMs: 1 },
    blockSessions: [{ ...planned, plannedSessionId: 1, dayIndex: 1, sessionDate: '2026-07-13', completionStatus: null }],
  });
  render(<BlockScreen />);
  // Day index 3 (2026-07-16) starts 3 cells of 56 dp plus 3 gaps of 4 dp in: 180 dp.
  expect(screen.getByTestId('trajectory-days-week-1').props.contentOffset).toEqual({ x: 180, y: 0 });
});

test('COACH opens the read-only report view, not the report form, during a halt', () => {
  mockState = baseState({
    lastTriage: {
      kind: 'matched',
      directive: {
        halt: true,
        followUp: 'Rest and reassess tomorrow.',
        vector: { coaching_cue: 'Stop training and recover today.' },
      },
    },
  });
  render(<BlockScreen />);

  expect(screen.getByText('Stop training today')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Describe how your body feels today')).toBeNull();
  // #185: "Review safety report" opens the read-only report view; the
  // report form stays behind its own "Something feels off" disclosure.
  fireEvent.press(screen.getByLabelText('Review safety report'));
  expect(screen.getByTestId('coach-screen').props.keyboardShouldPersistTaps).toBe('handled');
  expect(screen.getByTestId('safety-report-view')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Describe how your body feels today')).toBeNull();
});

test('READY recovery state lowers the primary action prominence and shows a reduced-effort label', () => {
  // A recovery readiness score (< 70) triggers the RECOVERY AthleteState.
  // READY shows a different title and guidance message, not a primary action button.
  mockState = baseState({
    vector: {
      ...vector,
      readiness_score: 58,
      acwr: 1.1,
    },
  });
  render(<ReadinessScreen />);

  // The RECOVERY title must be visible
  expect(screen.getByText('Train steadily today')).toBeOnTheScreen();
  // OPTIMAL title must not appear
  expect(screen.queryByText('Ready to train')).not.toBeOnTheScreen();
  // Recovery guidance directs to the Coach tab, not a direct primary action
  expect(screen.getByText(/Open the relevant tab below/)).toBeOnTheScreen();
});

test('COACH renders a rest-day placeholder when no session is scheduled today', () => {
  // A rest day has no todayPlan, so COACH should render a safe rest-day message
  // rather than an empty slot list or a crash.
  mockState = baseState({ todayPlan: null, blockSessions: [] });
  render(<BlockScreen />);

  // The four-week trajectory must still be visible
  expect(screen.getByText('Four-week trajectory')).toBeOnTheScreen();
  // No exercise slot data should appear
  expect(screen.queryByText('Goblet Squat')).toBeNull();
});

test('READY with no block does not say Rest day; it says what Today says (issue #156)', () => {
  mockState = baseState({
    todayPlan: null,
    block: null,
    uiPreferences: { sessionModeOverride: null, readinessDetail: 'full', restTimerEnabled: true, textScale: 'system' },
  });
  render(<ReadinessScreen />);

  expect(screen.getByText('No plan yet.')).toBeOnTheScreen();
  expect(screen.getByText('Build a plan and today gets a workout with it.')).toBeOnTheScreen();
  expect(screen.queryByText('Rest day.')).toBeNull();
});

test('READY renders rest-day statement and metrics list when no session is scheduled', () => {
  mockState = baseState({
    todayPlan: null,
    uiPreferences: { sessionModeOverride: null, readinessDetail: 'full', restTimerEnabled: true, textScale: 'system' },
  });
  render(<ReadinessScreen />);

  // Wordmark check
  expect(screen.getByText('pikeMethods')).toBeOnTheScreen();
  // Display type title check
  expect(screen.getByText('Rest day.')).toBeOnTheScreen();
  expect(screen.getByText("That's the work.")).toBeOnTheScreen();
  // Metrics check (aligned with Training Day: collapsed under Why this recommendation -> Full readiness metrics)
  fireEvent.press(screen.getByLabelText('Why this recommendation'));
  fireEvent.press(screen.getByLabelText('Full readiness metrics'));
  expect(screen.getByText('Readiness estimate')).toBeOnTheScreen();
  expect(screen.getByText('82 / 100')).toBeOnTheScreen();
});

test('COACH renders archived block card when block is null and hasArchivedBlock is true', () => {
  mockState = baseState({ block: null, blockMeta: null, todayPlan: null, blockSessions: [], hasArchivedBlock: true });
  render(<BlockScreen />);

  expect(screen.getAllByText('Your previous block had ended.').length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText('A short four-week block gives Coach a clear trajectory to follow.').length).toBeGreaterThanOrEqual(1);
  expect(screen.queryByText('A new block was started.')).toBeNull();
});

test('COACH enforces Law-2 assertion by marking only TODAY with chalk in the trajectory', () => {
  // R8 §2.1: cellDate is DERIVED from block.startDate + week/dayIndex, so the
  // fixture keeps sessionDate consistent with that formula: a block starting
  // Mon 2026-07-13 puts today (2026-07-15) on week 1, dayIndex 3.
  const planned = baseState().blockSessions[0];
  mockState = baseState({
    today: TODAY,
    block: { blockId: 1, startDate: '2026-07-13', objective: 'strength', createdAtMs: 1 },
    blockSessions: [
      { ...planned, plannedSessionId: 1, dayIndex: 3, sessionDate: TODAY, focus: 'lower' },
      { ...planned, plannedSessionId: 2, dayIndex: 5, sessionDate: '2026-07-17', focus: 'upper' },
      { ...planned, plannedSessionId: 3, dayIndex: 7, sessionDate: '2026-07-19', focus: 'full' },
    ],
  });
  render(<BlockScreen />);

  const todayMarker = screen.getByTestId('today-marker');
  expect(todayMarker).toBeOnTheScreen();
  expect(screen.queryAllByTestId('today-marker')).toHaveLength(1);

  const todayPressable = screen.getByLabelText(`Week 1, lower session on ${TODAY}`);
  expect(todayPressable.props.accessibilityState.selected).toBe(true);
  expect(StyleSheet.flatten(todayPressable.props.style)).toMatchObject({
    borderLeftColor: theme.color.chalk,
    borderLeftWidth: 4,
  });

  const futurePressable1 = screen.getByLabelText('Week 1, upper session on 2026-07-17');
  expect(futurePressable1.props.accessibilityState.selected).toBe(false);
  expect(StyleSheet.flatten(futurePressable1.props.style)).not.toMatchObject({
    borderLeftColor: theme.color.chalk,
    borderLeftWidth: 4,
  });

  const futurePressable2 = screen.getByLabelText('Week 1, full session on 2026-07-19');
  expect(futurePressable2.props.accessibilityState.selected).toBe(false);
  expect(StyleSheet.flatten(futurePressable2.props.style)).not.toMatchObject({
    borderLeftColor: theme.color.chalk,
    borderLeftWidth: 4,
  });
});

test('COACH displays overrideReason badge element when slot load is overridden', () => {
  const overriddenSlot = {
    ...todaySlot,
    overrideLoadKg: 45.0,
    overrideReason: 'APRE: +2.5 kg, beat the 8-rep target by 2 last week',
  };
  mockState = baseState({
    loadSessionSlots: jest.fn(() => [overriddenSlot]),
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText(`Week 1, lower session on ${TODAY}`));

  expect(screen.getByText('APRE: +2.5 kg, beat the 8-rep target by 2 last week')).toBeOnTheScreen();
  expect(screen.queryByText('SUBSTITUTED')).toBeNull();
});

test('READY renders return check-in card when layoff is detected, with truthful non-dose copy', () => {
  mockState = baseState({
    returnCheckin: {
      lastQualifyingDate: '2026-06-01',
      daysSinceLastTrained: 44,
      options: ['continue_plan', 'review_first_session'],
      isDismissed: false,
    },
  });
  render(<ReadinessScreen />);

  expect(screen.getByTestId('return-checkin-banner')).toBeOnTheScreen();
  expect(screen.getByText('RETURN CHECK-IN')).toBeOnTheScreen();
  expect(screen.getByText('Welcome back')).toBeOnTheScreen();
  expect(screen.getByText(/It's been 44 days since your last logged session/)).toBeOnTheScreen();
  expect(screen.getByText(/Your plan is unchanged/)).toBeOnTheScreen();

  // Confirm NO claims of automatic dose reduction
  expect(screen.queryByText(/reduced/i)).toBeNull();
  expect(screen.queryByText(/scaled/i)).toBeNull();
  expect(screen.queryByText(/85%/)).toBeNull();
  expect(screen.queryByText(/deload/i)).toBeNull();
});

test('READY return check-in card actions confirm and dismiss correctly', () => {
  const openCoach = jest.fn();
  const confirmReturnCheckin = jest.fn();
  const dismissReturnCheckin = jest.fn();

  mockState = baseState({
    returnCheckin: {
      lastQualifyingDate: '2026-06-01',
      daysSinceLastTrained: 44,
      options: ['continue_plan', 'review_first_session'],
      isDismissed: false,
    },
    confirmReturnCheckin,
    dismissReturnCheckin,
  });

  const { rerender } = render(<ReadinessScreen onOpenCoach={openCoach} />);

  // 1. Continue plan
  fireEvent.press(screen.getByText('Continue current plan'));
  expect(confirmReturnCheckin).toHaveBeenCalledWith('continue_plan');

  // 2. Review first session
  fireEvent.press(screen.getByText('Review first session'));
  expect(confirmReturnCheckin).toHaveBeenCalledWith('review_first_session');
  expect(openCoach).toHaveBeenCalled();

  // 3. Dismiss
  fireEvent.press(screen.getByText('Dismiss'));
  expect(dismissReturnCheckin).toHaveBeenCalled();
});

test('READY hides return check-in card when dismissed or absent', () => {
  mockState = baseState({
    returnCheckin: {
      lastQualifyingDate: '2026-06-01',
      daysSinceLastTrained: 44,
      options: ['continue_plan', 'review_first_session'],
      isDismissed: true,
    },
  });
  render(<ReadinessScreen />);

  expect(screen.queryByTestId('return-checkin-banner')).toBeNull();
});

describe('BlockScreen - Chooser Entry (Work Order E)', () => {
  test('with an active program the button reads "Change future blocks" and says the current block stays (#172)', () => {
    mockState = baseState({
      block: { blockId: 1, startDate: '2026-07-01', objective: 'strength', createdAtMs: 1 },
      program: {
        programId: 1,
        status: 'active',
        currentSequenceIndex: 1,
        plannedBlockCount: 2,
        plannedEndDate: '2026-08-26',
        days: [{ dayIndex: 1, focus: 'lower' }, { dayIndex: 2, focus: 'upper' }],
        movementPreferences: [],
      },
    });

    render(<BlockScreen />);

    expect(screen.queryByText('Plan a new block')).toBeNull();
    fireEvent.press(screen.getByText('Change future blocks'));
    // It opens the program's future preferences directly, never a "Start a new block" chooser.
    expect(screen.queryByText('Auto')).toBeNull();
    expect(screen.getByText('MANAGE PROGRAM')).toBeOnTheScreen();
    expect(screen.getByText('Your current block stays as it is. These choices apply to future blocks, except a change of training days also updates the weekly-day limit used for current targets.')).toBeOnTheScreen();
  });

  test('renders Plan a new block action when a standalone block IS active and opens chooser', () => {
    mockState = baseState({
      block: { blockId: 1, startDate: '2026-07-01', objective: 'strength', createdAtMs: 1 },
      program: null,
    });

    render(<BlockScreen />);

    // Action must render when block is active
    const planNewBlockButton = screen.getByText('Plan a new block');
    expect(planNewBlockButton).toBeOnTheScreen();

    // Tapping it opens the NewBlockChooserScreen
    fireEvent.press(planNewBlockButton);

    expect(screen.getByText('Start a new block')).toBeOnTheScreen();
    expect(screen.getByText('Auto')).toBeOnTheScreen();
    expect(screen.getByText('Custom')).toBeOnTheScreen();
    expect(screen.queryByText('Guided')).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
  });

  const planningProgram = {
    programId: 1,
    currentSequenceIndex: 2,
    plannedBlockCount: 2,
    plannedEndDate: '2026-08-26',
    days: [{ dayIndex: 1, focus: 'lower' }, { dayIndex: 2, focus: 'upper' }],
    movementPreferences: [],
  };

  test('with a review-due program, Plan a new block opens the chooser and Auto creates (#172)', () => {
    mockState = baseState({ program: { ...planningProgram, status: 'review_due' } });

    render(<BlockScreen />);

    expect(screen.queryByText('Change future blocks')).toBeNull();
    fireEvent.press(screen.getByText('Plan a new block'));
    expect(screen.getByText('Start a new block')).toBeOnTheScreen();
    expect(screen.getByText('Custom')).toBeOnTheScreen();
    expect(screen.queryByText('MANAGE PROGRAM')).toBeNull();

    fireEvent.press(screen.getByText('Auto'));
    expect(screen.getByText('BUILD YOUR PROGRAM')).toBeOnTheScreen();
    expect(screen.getByText('Create program')).toBeOnTheScreen();
    expect(screen.queryByText('MANAGE PROGRAM')).toBeNull();
    expect(screen.queryByText('Save future preferences')).toBeNull();
  });

  describe.each([
    ['full view with a block', 'Manage program', {}],
    ['gated view with a block', 'Manage program', { vector: null }],
    ['full view without a block', 'Set up a four-week block', { block: null, todayPlan: null, blockSessions: [] }],
    ['gated view without a block', 'Start a new block', { block: null, todayPlan: null, blockSessions: [], vector: null }],
  ])('Finished program in %s', (_view, action, overrides) => {
    test.each([false, true])('finished-program wording matches the block during a pause = %s', (paused) => {
      const withBlock = 'Your program is finished. Your current block stays active if you reassess your goal.';
      const withoutBlock = 'Your program is finished. Reassess your goal, or set up a new block.';
      const hasBlock = overrides.block !== null;
      const archiveTrainingProgram = jest.fn();
      const setup = { ...overrides, suspension: paused ? OPEN_EPISODE : null, archiveTrainingProgram };
      mockState = baseState({ ...setup, program: { ...planningProgram, status: 'review_due' } });
      const { unmount } = render(<BlockScreen />);
      expect(screen.getAllByText(hasBlock ? withBlock : withoutBlock)).toHaveLength(1);
      expect(screen.queryByText(hasBlock ? withoutBlock : withBlock)).toBeNull();
      expect(screen.queryByText(/Goal reassessment is due/)).toBeNull();
      expect(screen.getByText(action)).toBeOnTheScreen();
      fireEvent.press(screen.getByText('Reassess goal'));
      expect(archiveTrainingProgram).toHaveBeenCalledTimes(1);
      unmount();

      mockState = baseState({ ...setup, program: { ...planningProgram, status: 'active' } });
      render(<BlockScreen />);
      expect(screen.queryByText(withBlock)).toBeNull();
      expect(screen.queryByText(withoutBlock)).toBeNull();
    });
  });

  describe.each([
    ['full view with a block', 'Manage program', {}],
    ['gated view with a block', 'Manage program', { vector: null }],
    ['full view without a block', 'Set up a four-week block', { block: null, todayPlan: null, blockSessions: [] }],
  ])('R10: program planning in %s', (_view, action, overrides) => {
    test.each(['review_due', 'archived'])('%s program opens creation mode', (status) => {
      mockState = baseState({ program: { ...planningProgram, status }, ...overrides });

      render(<BlockScreen />);
      fireEvent.press(screen.getByText(action));
      if (status === 'archived') {
        expect(screen.getByText('Start a new block')).toBeOnTheScreen();
        fireEvent.press(screen.getByText('Auto'));
      }

      expect(screen.queryByText('BUILD YOUR PROGRAM')).toBeOnTheScreen();
      expect(screen.getByText('Create program')).toBeOnTheScreen();
      expect(screen.queryByText('MANAGE PROGRAM')).toBeNull();
      expect(screen.queryByText('Save future preferences')).toBeNull();
      expect(screen.queryByText('Start a new block')).toBeNull();
    });

    test('active program opens edit mode directly', () => {
      mockState = baseState({ program: { ...planningProgram, status: 'active' }, ...overrides });

      render(<BlockScreen />);
      const activeAction = action === 'Manage program' && overrides.vector !== null
        ? 'Change future blocks'
        : action;
      fireEvent.press(screen.getByText(activeAction));

      expect(screen.getByText('MANAGE PROGRAM')).toBeOnTheScreen();
      expect(screen.getByText('Save future preferences')).toBeOnTheScreen();
      expect(screen.queryByText('Start a new block')).toBeNull();
    });
  });

  test('inter-block state with block === null and program !== null still opens chooser and routes to handlers', () => {
    mockState = baseState({
      block: null,
      hasArchivedBlock: true,
      program: {
        programId: 1,
        status: 'active',
        currentSequenceIndex: 1,
        plannedBlockCount: 2,
        plannedEndDate: '2026-08-26',
        days: [
          { dayIndex: 1, focus: 'lower' },
          { dayIndex: 2, focus: 'upper' },
        ],
        movementPreferences: [],
      },
    });

    render(<BlockScreen />);

    // Start a new block button on the inter-block card
    const startNewBlockButton = screen.getByText('Start a new block');
    expect(startNewBlockButton).toBeOnTheScreen();

    // Tapping opens chooser
    fireEvent.press(startNewBlockButton);

    expect(screen.getByText('Start a new block')).toBeOnTheScreen();
    expect(screen.getByText('Auto')).toBeOnTheScreen();
    expect(screen.getByText('Custom')).toBeOnTheScreen();

    // Auto opens ProgramSetupScreen in editing mode
    fireEvent.press(screen.getByText('Auto'));
    expect(screen.getByText('MANAGE PROGRAM')).toBeOnTheScreen();
  });
});

// ---------------------------------------------------------------------------
// OW-007 — the resume path's error surface (audit Finding 5)
//
// Two independent reasons a failed resume told the athlete nothing: the press
// handler called endSuspension bare, with no try/catch, and the only
// suspension-error node was mounted in the NOT-suspended branch — the one state
// in which the resume button does not exist. Both are asserted here.
// ---------------------------------------------------------------------------

const OPEN_EPISODE = { episode_id: 4, started_at_ms: 1_756_000_000_000, ended_at_ms: null, reason: 'injury', frozen_macro_index: 3 };

test('OW-007 a failed resume surfaces an action-scoped message on the suspended card', () => {
  const endSuspension = jest.fn(() => { throw new Error('database is locked'); });
  mockState = baseState({ suspension: OPEN_EPISODE, endSuspension });
  render(<BlockScreen />);

  // Precondition: we are on the suspended card, so the pause controls (and the
  // error node that used to live only beside them) are not mounted at all.
  expect(screen.getByTestId('suspension-resume')).toBeOnTheScreen();
  expect(screen.queryByTestId('suspension-begin-injury')).toBeNull();
  expect(screen.queryByTestId('suspension-error')).toBeNull();

  fireEvent.press(screen.getByTestId('suspension-resume'));

  expect(endSuspension).toHaveBeenCalledTimes(1);
  // Before the fix this threw out of the handler and nothing rendered.
  expect(screen.getByTestId('suspension-error')).toHaveTextContent('database is locked');
  // The card itself is unchanged, which is correct: the episode is still open.
  expect(screen.getByTestId('suspension-resume')).toBeOnTheScreen();
});

test('OW-007 a successful resume shows no error and leaves the global channel alone', () => {
  const endSuspension = jest.fn();
  mockState = baseState({ suspension: OPEN_EPISODE, endSuspension });
  render(<BlockScreen />);

  fireEvent.press(screen.getByTestId('suspension-resume'));

  expect(endSuspension).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('suspension-error')).toBeNull();
});

  test('OW-007 the resume error is action-scoped: an unrelated store error does not populate it', () => {
  mockState = baseState({ suspension: OPEN_EPISODE, error: 'some unrelated store failure', endSuspension: jest.fn() });
  render(<BlockScreen />);

  // The global error channel must never read as a refusal of this control.
  expect(screen.queryByTestId('suspension-error')).toBeNull();
});

test('#302: when readiness vector is absent, Plan still renders the pause/resume card', () => {
  mockState = baseState({
    vector: null,
    suspension: OPEN_EPISODE,
    endSuspension: jest.fn(),
  });
  render(<BlockScreen />);
  expect(screen.getByTestId('suspension-resume')).toBeOnTheScreen();

  mockState = baseState({
    vector: null,
    suspension: null,
    program: { status: 'active', currentSequenceIndex: 1, plannedBlockCount: 3, plannedEndDate: '2026-09-30' },
  });
  render(<BlockScreen />);
  fireEvent.press(screen.getByLabelText('Pause program'));
  expect(screen.getByTestId('suspension-begin-life')).toBeOnTheScreen();
});

describe('#210: the Pause card comes after the plan, for everyone', () => {
  const order = () => JSON.stringify(screen.toJSON());

  test.each(['beginner', 'intermediate', 'advanced', 'elite'])(
    'for a %s athlete, PAUSE renders after the block and today\'s session',
    (trainingAge) => {
      mockState = baseState({ profile: { ...baseState().profile, training_age: trainingAge } });
      render(<BlockScreen />);
      const json = order();
      const pause = json.indexOf('Injured, ill, or life got in the way?');
      expect(pause).toBeGreaterThan(-1);
      expect(json.indexOf('"TODAY"')).toBeGreaterThan(-1);
      expect(json.indexOf('"TODAY"')).toBeLessThan(pause);
      expect(json.indexOf('Four-week trajectory')).toBeGreaterThan(-1);
      expect(json.indexOf('Four-week trajectory')).toBeLessThan(pause);
    },
  );

  const goalProgram = {
    programId: 7,
    objective: 'strength',
    startDate: '2026-07-01',
    horizonKind: 'weeks',
    requestedReviewDate: null,
    plannedEndDate: '2026-10-21',
    plannedBlockCount: 4,
    startingMacroBlockIndex: 1,
    schemaType: 'LINEAR',
    status: 'active',
    currentSequenceIndex: 1,
    days: [{ dayIndex: 1, focus: 'full' }],
    movementPreferences: [],
  };
  const withProgram = (trainingAge, overrides = {}) => baseState({
    profile: { ...baseState().profile, training_age: trainingAge },
    program: goalProgram,
    previewNextProgramBlock: jest.fn(() => null),
    continueTrainingProgram: jest.fn(),
    archiveTrainingProgram: jest.fn(),
    ...overrides,
  });
  /** Each label is on screen, and each one renders before the next. */
  const expectInOrder = (json, labels) => {
    const at = labels.map((label) => json.indexOf(label));
    labels.forEach((label, i) => expect([label, at[i]]).not.toEqual([label, -1]));
    for (let i = 1; i < at.length; i += 1) {
      expect([labels[i - 1], at[i - 1] < at[i]]).toEqual([labels[i - 1], true]);
    }
  };

  test.each(['beginner', 'intermediate', 'advanced', 'elite'])(
    'with a goal program, a %s athlete sees GOAL PROGRAM, TODAY and the trajectory before PAUSE',
    (trainingAge) => {
      mockState = withProgram(trainingAge, { suspension: null });
      render(<BlockScreen />);
      expectInOrder(order(), [
        '"GOAL PROGRAM"', '"TODAY"', 'Four-week trajectory', 'Injured, ill, or life got in the way?',
      ]);
    },
  );

  test.each(['beginner', 'intermediate', 'advanced', 'elite'])(
    'while paused, a %s athlete sees PROGRAM PAUSED before GOAL PROGRAM, TODAY and the trajectory (UI-10 A*)',
    (trainingAge) => {
      mockState = withProgram(trainingAge, { suspension: OPEN_EPISODE, endSuspension: jest.fn() });
      render(<BlockScreen />);
      const json = order();
      expectInOrder(json, ['"PROGRAM PAUSED"', '"GOAL PROGRAM"', '"TODAY"', 'Four-week trajectory']);
      expect(json.indexOf('Injured, ill, or life got in the way?')).toBe(-1);
    },
  );
});

// #169: the phase "i" cards describe what this block's plan actually does
// from week to week, read from its own planned sets and effort, not fixed
// glossary prose that is wrong for one objective or another.
describe('#169 phase cards describe the generated weeks', () => {
  const PHASES = ['accumulation', 'intensification', 'realization', 'deload'];
  // A hypertrophy block whose sets RISE into week 3 (the walk's case).
  const WEEK = { 1: { sets: 3, targetRpe: 7 }, 2: { sets: 4, targetRpe: 7.5 }, 3: { sets: 5, targetRpe: 8 }, 4: { sets: 2, targetRpe: 6 } };
  const hypertrophyBlock = () => baseState({
    block: { blockId: 1, startDate: '2026-07-13', objective: 'hypertrophy', createdAtMs: 1 },
    blockSessions: [1, 2, 3, 4].map((week) => ({
      plannedSessionId: week, weekIndex: week, dayIndex: 1, focus: 'upper', phase: PHASES[week - 1],
      sessionDate: `2026-07-${String(13 + (week - 1) * 7).padStart(2, '0')}`, slotCount: 2,
      completionStatus: null,
    })),
    loadSessionSlots: jest.fn((id) => [
      { ...todaySlot, plannedSlotId: id * 10, ...WEEK[id] },
      { ...todaySlot, plannedSlotId: id * 10 + 1, slotIndex: 1, ...WEEK[id] },
    ]),
  });

  test('the REALISE card on a hypertrophy block says sets rise, never "lowest volume"', () => {
    mockState = hypertrophyBlock();
    render(<BlockScreen />);
    fireEvent.press(screen.getByLabelText('What does REALISE mean?'));
    expect(screen.queryByText(/lowest volume/i)).toBeNull();
    expect(screen.getByText(/Week 3: more working sets than week 2 \(8 → 10\), at a higher target effort \(RPE 7\.5 → 8\)\./)).toBeOnTheScreen();
    expect(screen.getByTestId('info-tip-body').props.children).toMatch(/^Realise in this block, from your plan:/);
  });

  test('the build-strength and deload cards say what those weeks do in this block', () => {
    mockState = hypertrophyBlock();
    render(<BlockScreen />);
    fireEvent.press(screen.getByLabelText('What does BUILD STRENGTH mean?'));
    expect(screen.queryByText(/Volume comes down/i)).toBeNull();
    expect(screen.getByText(/Week 2: more working sets than week 1 \(6 → 8\), at a higher target effort \(RPE 7 → 7\.5\)\./)).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Close, dismiss explanation'));
    fireEvent.press(screen.getByLabelText('What does DELOAD mean?'));
    expect(screen.getByText(/Week 4: fewer working sets than week 3 \(10 → 4\), at a lower target effort \(RPE 8 → 6\)\./)).toBeOnTheScreen();
  });
});

describe('#170: the neutral default of 50 is named as a default', () => {
  const noInputs = {
    ...vector,
    readiness_score: 50,
    hrv_component: 50,
    sleep_component: 50,
    ln_rmssd: null,
    hrv_z: null,
    sleep_efficiency_pct: null,
  };

  test('with no inputs, READY says it uses a neutral default and drops "Your signals support"', () => {
    mockState = baseState({ vector: noInputs });
    render(<ReadinessScreen />);
    fireEvent.press(screen.getByLabelText('Why this recommendation'));
    expect(screen.getByText('No scored signals yet. Using a neutral default of 50.')).toBeOnTheScreen();
    expect(screen.queryByText(/Your signals support/)).toBeNull();
    expect(screen.queryByText(/Your recovery signals support/)).toBeNull();
  });

  test('a first HRV reading with no baseline yet (hrv_z null) still reads as no scored signals', () => {
    mockState = baseState({ vector: { ...noInputs, ln_rmssd: 4.1 } });
    render(<ReadinessScreen />);
    fireEvent.press(screen.getByLabelText('Why this recommendation'));
    expect(screen.getByText('No scored signals yet. Using a neutral default of 50.')).toBeOnTheScreen();
    expect(screen.queryByText(/^No signals yet/)).toBeNull();
  });

  test('with inputs, READY keeps the signal-based explanation', () => {
    render(<ReadinessScreen />);
    fireEvent.press(screen.getByLabelText('Why this recommendation'));
    expect(screen.getByText('Your recovery signals support the planned work.')).toBeOnTheScreen();
    expect(screen.queryByText('No scored signals yet. Using a neutral default of 50.')).toBeNull();
  });

  test('the HRV deviation shows its unit', () => {
    mockState = baseState({
      uiPreferences: { sessionModeOverride: null, readinessDetail: 'full', restTimerEnabled: true, textScale: 'system' },
    });
    render(<ReadinessScreen />);
    fireEvent.press(screen.getByLabelText('Why this recommendation'));
    fireEvent.press(screen.getByLabelText('Full readiness metrics'));
    expect(screen.getByText('+0.4 SD from your baseline')).toBeOnTheScreen();
  });
});

test('PLAN pre-readiness (vector === null) renders existing weekly activities, emphasis disclosure, and manage program preferences (#380)', () => {
  const activeProgram = {
    programId: 7,
    objective: 'strength',
    startDate: '2026-07-01',
    horizonKind: 'weeks',
    requestedReviewDate: null,
    plannedEndDate: '2026-10-21',
    plannedBlockCount: 4,
    startingMacroBlockIndex: 1,
    schemaType: 'LINEAR',
    status: 'active',
    currentSequenceIndex: 1,
    days: [{ dayIndex: 1, focus: 'full' }],
    movementPreferences: [],
  };
  const editorPreview = {
    objective: 'strength',
    startDate: TODAY,
    requestedReviewDate: null,
    plannedEndDate: '2026-10-21',
    plannedBlockCount: 4,
    schemaType: 'LINEAR',
    days: activeProgram.days,
    plan: {
      objective: 'strength', start_date: TODAY, weeks: 4, schemaType: 'LINEAR',
      macroBlockIndex: 2, macroPhase: 'gpp', peakShifted: false,
      sessions: [], warnings: [], recovery: false, autopilotAdjusted: [],
    },
  };
  mockState = baseState({
    vector: null,
    suspension: null,
    program: activeProgram,
    previewTrainingProgram: jest.fn(() => editorPreview),
    updateProgramPreferences: jest.fn(() => true),
    previewNextProgramBlock: jest.fn(() => null),
    continueTrainingProgram: jest.fn(),
    archiveTrainingProgram: jest.fn(),
    activityLedger: {
      definitions: [], occurrences: [], completedLast28Days: 0, knownMinutesLast28Days: 0,
      completedWithUnknownDuration: 0, scheduledKnownMinutesPerWeek: 60,
      scheduledWithUnknownDuration: 0,
      series: [{
        seriesId: 'series-basketball', activityId: 'activity-basketball', displayName: 'Basketball',
        revision: 1, localWeekday: 5, localStartMinute: 1020, timezoneId: 'Australia/Sydney',
        timing: 'fixed', expectedDurationMin: 60, expectedEffort: null,
        effectiveStartDate: '2026-07-01', effectiveEndDate: null,
      }],
    },
    blockEmphasis: {
      blockId: 1,
      inputs: {},
      report: { version: 1, applied: ['Focus — Beach muscles: upper chest, biceps, triceps.'], omitted: [] },
    },
  });

  render(<BlockScreen />);

  expect(screen.getByTestId('plan-existing-activities')).toBeOnTheScreen();
  expect(screen.getByTestId('plan-emphasis-disclosure')).toBeOnTheScreen();
  expect(screen.getByLabelText('Manage future program preferences')).toBeOnTheScreen();

  fireEvent.press(screen.getByLabelText('Manage future program preferences'));
  expect(screen.getByText('MANAGE PROGRAM')).toBeOnTheScreen();
});

test.each([false, true])('PLAN hides unknown legacy emphasis and explains recorded empty emphasis (readiness available: %s)', (ready) => {
  const { NO_EMPHASIS_EXPLANATION } = jest.requireActual('@ak/inference');
  mockState = baseState({
    vector: ready ? vector : null,
    blockEmphasis: null,
    focus: { bundleId: null, muscles: ['chest'], customised: true, movementControl: false },
  });
  const view = render(<BlockScreen />);

  expect(screen.queryByTestId('plan-emphasis-disclosure')).toBeNull();

  mockState.blockEmphasis = {
    blockId: 1,
    inputs: { version: 1, focus: null, sport: null, workload: null, goalMovements: [] },
    report: { version: 1, applied: [], omitted: [] },
  };
  view.rerender(<BlockScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'WHY THIS PLAN LOOKS THE WAY IT DOES' }));
  expect(screen.getByTestId('plan-emphasis-empty')).toHaveTextContent(NO_EMPHASIS_EXPLANATION);

  const omitted = 'No extra chest work: this plan has no strength day that trains that part of the body.';
  mockState.blockEmphasis = {
    ...mockState.blockEmphasis,
    inputs: {
      ...mockState.blockEmphasis.inputs,
      focus: { muscles: ['chest'], movementControl: false },
    },
    report: { version: 1, applied: [], omitted: [omitted] },
  };
  view.rerender(<BlockScreen />);
  expect(screen.queryByTestId('plan-emphasis-empty')).toBeNull();
  expect(screen.getByTestId('plan-emphasis-omitted')).toHaveTextContent(omitted);
});

test.each([false, true])('R10: PLAN explains an empty report with saved focus (readiness available: %s)', (ready) => {
  const { NO_EMPHASIS_EXPLANATION, describeFocus } = jest.requireActual('@ak/inference');
  const focus = { bundleId: null, muscles: ['chest'], customised: true, movementControl: false };
  const blockEmphasis = readBlockEmphasis({
    executeSync: () => ({ rows: [{
      inputs_json: JSON.stringify({
        version: 1,
        focus: { muscles: focus.muscles, movementControl: focus.movementControl, description: describeFocus(focus) },
        sport: null,
        workload: null,
        goalMovements: [],
      }),
      report_json: JSON.stringify({ version: 1, applied: [], omitted: [] }),
    }] }),
  }, 1);
  mockState = baseState({ vector: ready ? vector : null, blockEmphasis });

  render(<BlockScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'WHY THIS PLAN LOOKS THE WAY IT DOES' }));

  expect(screen.queryByText(NO_EMPHASIS_EXPLANATION)).toBeNull();
  expect(screen.getByText('Nothing in this plan was changed by them.')).toBeOnTheScreen();
});

test.each([false, true])('Manage block scroll uses the right layout origin (readiness available: %s)', (ready) => {
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  mockState = baseState({ vector: ready ? vector : null, program: null });
  render(<BlockScreen />);

  fireEvent(screen.getByText('Four-week trajectory'), 'layout', { nativeEvent: { layout: { y: 250 } } });
  if (ready) {
    fireEvent(screen.getByText('Optional details'), 'layout', { nativeEvent: { layout: { y: 600 } } });
  }
  fireEvent(screen.getByTestId('manage-block-section'), 'layout', { nativeEvent: { layout: { y: 400 } } });
  fireEvent.press(screen.getByLabelText('Manage current block'));

  expect(scrollTo).toHaveBeenCalledWith({ y: (ready ? 1000 : 400) - theme.space[4], animated: true });
});

test('WO03-SOL-03 & WO03-SOL-04: PLAN pre-readiness Manage block (program === null) opens current block controls rather than NewBlockChooser, and partial activityLedger {} never throws', () => {
  mockState = baseState({
    vector: null,
    program: null,
    activityLedger: {},
  });
  render(<BlockScreen />);

  expect(screen.getByLabelText('Manage current block')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Manage current block'));

  expect(screen.getByTestId('manage-block-section')).toBeOnTheScreen();
  expect(screen.getByText('Choose a loading structure')).toBeOnTheScreen();
  expect(screen.getByLabelText('Generate next block')).toBeOnTheScreen();
});
