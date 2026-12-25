import { formatAthleteDate } from '../../src/state/athleteDate';
import React from 'react';
import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { theme } from '../../src/theme/theme';
import { resolveLoadSelection as actualResolveLoadSelection } from '../../../../packages/inference/src/loadSelection';
import { isDifficultyAllowed as actualIsDifficultyAllowed } from '../../../../packages/inference/src/tierPolicy';
import { resolveMovementAvailability as actualResolveMovementAvailability } from '../../../../packages/inference/src/capabilityResolver';
import { JOINTS as ACTUAL_JOINTS, PATTERN_JOINTS } from '../../../../packages/inference/src/substitution';
import { EXPERIENCE_SEVERITY } from '../../../../packages/inference/src/types';
import SessionScreen, { aboveCeilingNote, clearUnloggedLoadDraftsForTests, unloggedLoadDraftCountForTests } from '../../src/screens/SessionScreen';
import { RestTimerCard } from '../../src/components/ui/RestTimerCard';
import { advance as advanceRunner, restSecondsFor as runnerRestSecondsFor } from '../../../../packages/inference/src/sessionRunner';
import { HALT_NEXT_TEXT } from '../../src/state/haltCopy';

let mockState;

jest.mock('@ak/inference', () => {
  const actual = jest.requireActual('@ak/inference');
  const actualTierPolicy = jest.requireActual('../../../../packages/inference/src/tierPolicy');
  return {
    JOINTS: ['shoulder', 'knee'],
    nextUp: jest.fn((runner) => {
      const current = runner.slots[runner.slotIndex];
      if (current === undefined) return null;
      const completed = runner.slotSetCounts[runner.slotIndex] ?? 0;
      const nextSetIndex = runner.phase === 'working' ? completed + 2 : completed + 1;
      if (nextSetIndex <= current.sets) return { slot: current, setIndex: nextSetIndex };
      const next = runner.slots.find((_, index) => index > runner.slotIndex);
      return next === undefined ? null : { slot: next, setIndex: 1 };
    }),
    targetLoadKg: actual.targetLoadKg,
    computeBackOffLoadKg: actual.computeBackOffLoadKg,
    resolveLoadSelection: actual.resolveLoadSelection,
    isDifficultyAllowed: actualTierPolicy.isDifficultyAllowed,
    // W5 effort cues: the screen imports them through the alias; the REAL
    // copy is what the cues tests must assert against.
    EFFORT_STOP_GUIDANCE: actual.EFFORT_STOP_GUIDANCE,
    EFFORT_BREATHING_NOTE: actual.EFFORT_BREATHING_NOTE,
    effortCue: actual.effortCue,
    mapRirToRpe: actual.mapRirToRpe,
    RIR_CHOICES: actual.RIR_CHOICES,
    RIR_OPTIONS: actual.RIR_OPTIONS,
    effectiveRpeCeiling: actual.effectiveRpeCeiling,
    NEUTRAL_SWAP_CAUSES: actual.NEUTRAL_SWAP_CAUSES,
    NEUTRAL_SWAP_SUBTITLE: actual.NEUTRAL_SWAP_SUBTITLE,
  };
});
const resolveLoadSelectionSpy = jest.fn((input) => actualResolveLoadSelection(input));
// Issue 158: a test can set the font scale. Undefined keeps the real hook's value.
let mockFontScale;
let mockWindowWidth;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions').default;
  return {
    __esModule: true,
    default: () => {
      const dims = actual();
      return { ...dims, fontScale: mockFontScale ?? dims.fontScale, width: mockWindowWidth ?? dims.width };
    },
  };
});

jest.mock('../../src/state/useStore', () => {
  const storeFunc = (selector) => selector({ getTrainingSupportDecision: () => ({ status: 'available', holdIds: [] }), ...mockState });
  storeFunc.setState = jest.fn((updates) => {
    Object.assign(mockState, updates);
  });
  storeFunc.getState = jest.fn(() => mockState);

  return {
    palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
    formatTeachingOnlyReason: (verdict) => verdict?.reasons.length === 0 ? 'Teaching only' : `Teaching only — ${(verdict?.reasons ?? []).map((r) => r === 'capability' ? 'build the movement below it first' : r).join('; ')}`,
    useStore: storeFunc,
  };
});

const movement = (id, name, overrides = {}) => ({
  movement_id: id, name, pattern: 'push_h', is_compound: true, beginnerOk: true,
  loggingMode: 'reps', required: [], baseName: name, supportedPrefixes: ['Bodyweight'],
  difficulty: 'Beginner', preference: 0, sportTracking: false, scope: null,
  instructions: 'Plant your feet\nBrace your trunk', cues: 'Push the floor away\nKeep ribs down',
  media: { assetKey: `movement/test-${id}/demo/v1`, status: 'external_fallback', revision: 1, fallbackUrl: 'https://www.youtube.com/watch?v=TESTVIDEO01' },
  targetMuscles: ['chest'], coachingIntent: 'Build a simple, repeatable pressing pattern.', timePolicy: null,
  ...overrides,
});
const slot = (id, movementId, reps = 5, overrides = {}) => ({
  sessionPlanSlotId: id, movementId, plannedSets: 3, plannedReps: reps,
  target: { kind: 'reps', reps }, provenanceKind: 'planned', targetRpe: 8,
  sourcePlannedSlotId: null, originalMovementId: null, originalSessionDate: null,
  overrideLoadKg: null, overrideReason: null,
  ...overrides,
});
const runner = (overrides = {}) => ({
  tier: 'beginner',
  slots: [
    { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
    { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
  ],
  slotIndex: 0, setIndex: 1, phase: 'working', restSecondsTarget: 0, restStartedAtMs: null,
  restRpe: null, restSecondsOverride: null, slotSetCounts: [0, 0], loggedSets: 0,
  substitutionOfferedForSessionPlanSlotId: null, haltReason: null, skippedSessionPlanSlotIds: [], updatedAtMs: Date.now(),
  ...overrides,
});
const state = (overrides = {}) => {
  const base = {
    movements: [movement(1, 'First movement'), movement(2, 'Later movement')],
    session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: [] },
    sessionPlan: [slot(1, 1), slot(2, 2, 8)], activeSessionPlanSlotId: 1,
    profile: { training_age: 'beginner', equipment_inventory: [], session_duration_cap_min: 60 },
    getMovementAvailabilityVerdicts: undefined,
    movementAvailabilityRevision: 0, activeSessionAccessContext: 'weight_room', niggles: [],
    oneRepMaxes: {}, lastLoggedLoads: {}, lastTriage: null, substitution: null,
    startSession: jest.fn(), selectMovementSlot: jest.fn(), setMovementPreference: jest.fn(),
    openSubstitution: jest.fn(), openNeutralSwap: jest.fn(), closeSubstitution: jest.fn(), applyNeutralSwap: jest.fn(), applyRegression: jest.fn(), applyDaySwap: jest.fn(),
    reportNiggle: jest.fn(() => true), logSet: jest.fn(), editSet: jest.fn(), endSession: jest.fn(),
    runner: runner(), sessionMode: 'guided',
    uiPreferences: { sessionModeOverride: null, readinessDetail: 'summary', restTimerEnabled: true, textScale: 'system', descriptionMode: 'expanded' },
    bandLadder: [], advanceRunnerRest: jest.fn(), skipRunnerRest: jest.fn(), setRunnerRestOverride: jest.fn(), runnerThumbsDown: jest.fn(), runnerHalt: jest.fn(),
    loadSessionOutcome: jest.fn(() => null),
    dismissOutcome: jest.fn(function() {
      mockState.lastEndedSessionId = null;
    }),
    ...overrides,
  };
  base.getMovementAvailabilityVerdicts = overrides.getMovementAvailabilityVerdicts ?? (() =>
    base.movements.map((item) => {
      const effectiveContext = base.activeSessionAccessContext ?? 'weight_room';
      const tierAllowed = actualIsDifficultyAllowed(
        base.profile.training_age,
        item.difficulty,
        item.beginnerOk,
        effectiveContext,
        item.sportTracking,
      );
      return {
        movementId: item.movement_id,
        state: tierAllowed ? 'available' : 'teaching_only',
        reasons: tierAllowed ? [] : ['tier'],
        effectiveContext,
        capabilitySource: 'not_required',
        blockingPrerequisiteMovementIds: [],
        confirmationWouldClear: false,
        separateAttestationRequired: false,
      };
    }));
  // P2-1 (Opus audit): delegate to the REAL exported resolveLoadSelection.
  // The test adapter gathers store inputs and selects the highest-set_id
  // current-session load, but does NOT reimplement precedence, honesty,
  // advisory, timed, beginner, or bodyweight rules.
  base.loadPreference = base.loadPreference ?? 'auto';
  base.loadPreferenceExplicit = base.loadPreferenceExplicit ?? false;
  base.resolveSlotLoad = jest.fn((input) => {
    const age = base.profile.training_age;
    const pref = base.loadPreference;
    const oneRm = base.oneRepMaxes[input.movementId] ?? null;
    const history = Object.prototype.hasOwnProperty.call(base.lastLoggedLoads, input.movementId)
      ? base.lastLoggedLoads[input.movementId]
      : null;
    const logged = (base.session?.sets ?? []).filter((s) => s.movement_id === input.movementId);
    const latestLogged = logged.reduce((latest, candidate) => latest === null || candidate.set_id > latest.set_id ? candidate : latest, null);
    const currentSessionLoad = latestLogged?.load_kg ?? null;
    return resolveLoadSelectionSpy({
      trainingAge: age,
      preference: pref,
      bodyweightMode: input.bodyweightMode,
      targetReps: input.targetReps,
      targetRpe: input.targetRpe,
      oneRepMaxKg: oneRm,
      overrideLoadKg: input.overrideLoadKg,
      lastLoggedLoadKg: history,
      currentSessionLoadKg: currentSessionLoad,
      isFirstSet: logged.length === 0,
    });
  });
  return base;
};

beforeEach(() => { mockState = state(); clearUnloggedLoadDraftsForTests(); });

test('keeps all current-set values visible in a phone-width vertical stack', () => {
  render(<SessionScreen />);

  expect(StyleSheet.flatten(screen.getByTestId('current-set-steppers').props.style)).toMatchObject({
    flexDirection: 'column',
  });

  // Open direct RPE entry to inspect both stepper widths in the phone-width stack
  fireEvent.press(screen.getByText(/Enter Effort directly/i));

  const usablePhoneWidth = 411 - 40;
  [
    ['current-reps-stepper', 'Actual reps', 'Actual reps 5', '5'],
    ['current-rpe-stepper', 'Effort', 'Effort —', '—'],
  ].forEach(([testID, label, accessibilityLabel, expectedValue]) => {
    expect(StyleSheet.flatten(screen.getByTestId(testID).props.style)).toMatchObject({
      flex: 0,
      width: '100%',
    });
    const valueText = screen.getByLabelText(accessibilityLabel);
    expect(valueText.props.children).toBe(expectedValue);
    expect(expectedValue).not.toHaveLength(0);

    const valueStyle = StyleSheet.flatten(valueText.props.style);
    const decrementStyle = StyleSheet.flatten(screen.getByLabelText(`Decrease ${label}`).props.style);
    const incrementStyle = StyleSheet.flatten(screen.getByLabelText(`Increase ${label}`).props.style);
    expect(decrementStyle).toMatchObject({ width: 88, flexShrink: 0 });
    expect(incrementStyle).toMatchObject({ width: 88, flexShrink: 0 });
    expect(decrementStyle.width + valueStyle.minWidth + incrementStyle.width)
      .toBeLessThanOrEqual(usablePhoneWidth);
  });

  // Load is a direct-entry field with ±2.5 adjust controls (four-mode load
  // selection): label uppercase, adjust buttons at the Stepper's 88pt pads,
  // and the whole composition fits the phone-width stack.
  expect(screen.getByTestId('session-load-label').props.children).toBe('ADDED KG (0 = BODYWEIGHT)');
  const inputStyle = StyleSheet.flatten(screen.getByTestId('session-load-input').props.style);
  expect(inputStyle.width).toBe('100%');
  const decStyle = StyleSheet.flatten(screen.getByLabelText('Decrease load by 2.5 kilograms').props.style);
  const incStyle = StyleSheet.flatten(screen.getByLabelText('Increase load by 2.5 kilograms').props.style);
  expect(decStyle).toMatchObject({ width: 88, flexShrink: 0 });
  expect(incStyle).toMatchObject({ width: 88, flexShrink: 0 });
  expect(decStyle.width + inputStyle.minWidth + incStyle.width).toBeLessThanOrEqual(usablePhoneWidth);
  expect(screen.getByTestId('session-load-input').parent).not.toBe(screen.getByTestId('session-load-increase').parent);
});
test('bodyweight load is added weight and never a normal 1RM suggestion', () => {
  mockState = state({ oneRepMaxes: { 1: 100 } });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('0.0');
  expect(screen.getByText('0 kg means bodyweight only. Add weight when you need it.')).toBeOnTheScreen();
});

test('externally loaded movement keeps its normal load and 1RM suggestion', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('80.0');
  expect(screen.getByText('Based on your 100.0 kg 1RM')).toBeOnTheScreen();
});

test('issue #137: with no RPE aim, the first-time hint still names the prescribed reps', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    sessionPlan: [slot(1, 1, 14, { targetRpe: null }), slot(2, 2, 8)],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });

  render(<SessionScreen />);

  expect(screen.getByText('First time on this one — pick a weight you could lift for all 14 reps with plenty left.')).toBeOnTheScreen();
  expect(screen.queryByText(/about ten times/)).toBeNull();
});

test('issue #137: a one-rep target with no RPE aim says rep, not reps', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    sessionPlan: [slot(1, 1, 1, { targetRpe: null }), slot(2, 2, 8)],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });

  render(<SessionScreen />);

  expect(screen.getByText('First time on this one — pick a weight you could lift for all 1 rep with plenty left.')).toBeOnTheScreen();
});

test('seeded external load stays blank and cannot log until explicitly entered', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('');
  // Issue #218: the hint names what to aim for at the slot's 5 reps at effort 8.
  expect(screen.getByText('First time on this one — choose a weight you could lift about 7 times, so you finish 5 reps with about 2 left.')).toBeOnTheScreen();
  expect(screen.getByText('Enter a load to log this set.')).toBeOnTheScreen();
  expect(screen.getByLabelText(/Log set 1 for First movement, unavailable/).props.accessibilityState.disabled).toBe(true);
});

test('history auto source prefills the exact latest logged load, including source accessibility copy', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 37.5 },
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('37.5');
  expect(screen.getByLabelText('Load source. Last logged 37.5 kg')).toBeOnTheScreen();
});

// Issue #233: a quarter-kilogram load logged last time comes back exactly as
// logged, so the prefilled field is still loggable.
test('a last logged 22.75 kg prefills as 22.75, is named exactly, and logs unchanged', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 22.75 },
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('22.75');
  expect(screen.getByLabelText('Load source. Last logged 22.75 kg')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][2]).toBe(22.75);
  expect(mockState.logSet.mock.calls[0][9]).toEqual({ source: 'history', shownLoadKg: 22.75, advisoryKg: null, advisoryKind: null });
});

test('APRE auto source prefills the absolute prescription ahead of other evidence', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'advanced', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'auto',
    oneRepMaxes: { 1: 100 },
    lastLoggedLoads: { 1: 37.5 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: 55 }), slot(2, 2, 8)],
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('55.0');
  expect(screen.getByText('Prescribed 55.0 kg')).toBeOnTheScreen();
});

test('manual first set shows APRE as advice without prefilling authoritative entry', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'advanced', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
    oneRepMaxes: { 1: 100 },
    lastLoggedLoads: { 1: 37.5 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: 55 }), slot(2, 2, 8)],
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('');
  expect(screen.getByLabelText('Load source. Coach suggests 55.0 kg — your entry stands.')).toBeOnTheScreen();
  expect(screen.getByLabelText(/Log set 1 for First movement, unavailable/).props.accessibilityState.disabled).toBe(true);
});

test('manual bodyweight initializes identity load 0.0 and remains loggable', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('0.0');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('manual subsequent set carries the latest actual current-session load', () => {
  const loggedSets = [
    { set_id: 20, movement_id: 1, movement_name: 'First movement', set_index: 2, reps: 5, load_kg: 47.5, rpe: 8, tonnage_kg: 237.5, session_plan_slot_id: 1, timeS: null, bandLevel: null },
    { set_id: 10, movement_id: 1, movement_name: 'First movement', set_index: 1, reps: 5, load_kg: 40, rpe: 8, tonnage_kg: 200, session_plan_slot_id: 1, timeS: null, bandLevel: null },
  ];
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
    session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: loggedSets },
    runner: runner({ setIndex: 3, slotSetCounts: [2, 0], loggedSets: 2 }),
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('47.5');
  expect(screen.getByText('Your call. The number you enter is what gets logged.')).toBeOnTheScreen();
});

test('timed work cannot derive from 1RM and uses interval-specific seeded copy', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'], loggingMode: 'time' }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    oneRepMaxes: { 1: 100 },
    sessionPlan: [
      slot(1, 1, 5, { target: { kind: 'time', seconds: 30 } }),
      slot(2, 2, 8),
    ],
  });

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('');
  expect(screen.getByText('First time on this one — choose a load you can control for the full interval.')).toBeOnTheScreen();
  expect(screen.queryByText(/Based on your 100\.0 kg 1RM/)).toBeNull();
});

test('invalid draft is distinct from blank, while explicit zero is valid and loggable', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);

  expect(screen.queryByTestId('session-load-validation')).toBeNull();
  fireEvent.changeText(screen.getByTestId('session-load-input'), '12kg');
  expect(screen.getByLabelText('Load validation. Enter a load from 0 to 500 in 0.25 kg steps.')).toBeOnTheScreen();
  fireEvent.changeText(screen.getByTestId('session-load-input'), '0');
  expect(screen.queryByTestId('session-load-validation')).toBeNull();
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('athlete-entered load survives a rerender and refreshed history evidence', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });
  const view = render(<SessionScreen />);

  expect(screen.getByTestId('keyboard-aware-scroll-view')).toBeOnTheScreen();
  expect(screen.getByTestId('session-load-input').props.keyboardType).toBe('numeric');
  fireEvent.changeText(screen.getByTestId('session-load-input'), '32.5');
  mockState.lastLoggedLoads = { 1: 80 };
  view.rerender(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('32.5');
});


// --- 071: the seed of the load draft reaches logSet, exactly ------------------
const seedOfFirstLog = () => mockState.logSet.mock.calls[0][9];
const barbell = () => [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement')];

describe('back-off set presentation', () => {
  const prepare = (loads, preference = 'manual') => {
    mockState = state({
      movements: barbell(),
      profile: { training_age: 'advanced', equipment_inventory: [], session_duration_cap_min: 75 },
      loadPreference: preference,
      sessionPlan: [slot(1, 1, 8, {
        targetRpe: 7,
        backOff: { sets: 2, reps: 5, targetRpe: 6.5, loadMultiplier: 0.925 },
      }), slot(2, 2, 8)],
      runner: runner({ slotSetCounts: [loads.length, 0], setIndex: loads.length + 1 }),
    });
    mockState.session.sets = loads.map((kg, i) => ({
      set_id: i + 1, set_index: i + 1, session_plan_slot_id: 1, movement_id: 1,
      load_kg: kg, reps: i === 0 ? 8 : 5, rpe: 7,
    }));
    return render(<SessionScreen />);
  };

  test('the top set is counted once and a manual first exposure stays blank', () => {
    prepare([]);
    expect(screen.getByTestId('session-target-line')).toHaveTextContent('Target 1 × 8, then 2 × 5 · about 3 reps left (RPE 7.0)');
    expect(screen.getByTestId('session-load-input').props.value).toBe('');
  });

  test.each(['manual', 'auto'])('%s shows the reduced load, active effort and true logged value', (preference) => {
    prepare([100], preference);
    const input = screen.getByTestId('session-load-input');
    expect(input.props.value).toBe('92.5');
    expect(input.props.accessibilityLabel).toContain('92.5 kg from this session');
    expect(screen.getByTestId('session-load-source-line')).toHaveTextContent('Coach suggests 92.5 kg from this session — your entry stands.');
    expect(screen.getByTestId('session-target-line')).toHaveTextContent('Target 1 × 8, then 2 × 5 · about 3–4 reps left (RPE 6.5)');
    expect(screen.getByLabelText('Actual reps 5')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Log set 2 for First movement'));
    expect(mockState.logSet.mock.calls[0].slice(0, 3)).toEqual([1, 5, 92.5]);
    expect(seedOfFirstLog().shownLoadKg).toBe(92.5);
    expect(seedOfFirstLog().advisoryKg).toBe(preference === 'manual' ? 92.5 : null);
  });

  test('resuming the next back-off uses this slot, not an eased advisory from another session', () => {
    const view = prepare([100, 92.5]);
    mockState.resolveSlotLoad = () => ({ source: 'manual', initialLoadKg: 92.5, advisoryKg: 82.5, advisoryKind: 'history' });
    mockState.slotLoadCopyFacts = () => ({ advisoryFromThisSession: false, unadjustedHistoryKg: 92.5 });
    view.unmount();
    render(<SessionScreen />);
    const input = screen.getByTestId('session-load-input');
    expect(input.props.value).toBe('92.5');
    expect(input.props.accessibilityLabel).toContain('Last logged 92.5 kg');
    fireEvent.changeText(input, '90.25');
    fireEvent.press(screen.getByLabelText('Log set 3 for First movement'));
    expect(mockState.logSet.mock.calls[0][2]).toBe(90.25);
    expect(seedOfFirstLog()).toEqual({ source: 'manual', shownLoadKg: 92.5, advisoryKg: null, advisoryKind: null });
  });

  test('correcting the top set updates the suggestion without replacing an explicit draft', () => {
    const view = prepare([100]);
    fireEvent.changeText(screen.getByTestId('session-load-input'), '87.75');
    mockState.session.sets[0].load_kg = 120;
    view.rerender(<SessionScreen />);
    expect(screen.getByTestId('session-load-input').props.value).toBe('87.75');
    expect(screen.getByTestId('session-load-source-line')).toHaveTextContent('Coach suggests 110.0 kg from this session — your entry stands.');
  });

  test('an extended slot returns to the original reps and effort after its prescribed back-offs', () => {
    const view = prepare([100, 92.5]);
    mockState.sessionPlan[0].plannedSets = 4;
    mockState.runner.slots[0].sets = 4;
    mockState.runner.slotSetCounts[0] = 3;
    mockState.runner.setIndex = 4;
    view.rerender(<SessionScreen />);
    expect(screen.getByTestId('session-target-line')).toHaveTextContent('Target 1 × 8, then 2 × 5, then 1 × 8 · about 3 reps left (RPE 7.0)');
    expect(screen.getByLabelText('Actual reps 8')).toBeOnTheScreen();
  });
});

test('071 history seed: the prefilled load and its source are passed with the set, whatever load is then logged', () => {
  mockState = state({
    movements: barbell(),
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 37.5 },
  });
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '40');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][2]).toBe(40);
  expect(seedOfFirstLog()).toEqual({ source: 'history', shownLoadKg: 37.5, advisoryKg: null, advisoryKind: null });
});

test('071 derived seed: an absolute prescription is passed as the load shown', () => {
  mockState = state({
    movements: barbell(),
    profile: { training_age: 'advanced', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'auto',
    oneRepMaxes: { 1: 100 },
    lastLoggedLoads: { 1: 37.5 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: 55 }), slot(2, 2, 8)],
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(seedOfFirstLog()).toEqual({ source: 'derived', shownLoadKg: 55, advisoryKg: null, advisoryKind: null });
});

test('071 blank seed: a field that started empty is passed as null with its advisory, not as the load the athlete typed', () => {
  mockState = state({
    movements: barbell(),
    profile: { training_age: 'advanced', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
    oneRepMaxes: { 1: 100 },
    lastLoggedLoads: { 1: 37.5 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: 55 }), slot(2, 2, 8)],
  });
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '50');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][2]).toBe(50);
  expect(seedOfFirstLog()).toEqual({ source: 'manual', shownLoadKg: null, advisoryKg: 55, advisoryKind: 'apre' });
});

test('071 zero seed: bodyweight work is passed as a real zero, not as blank', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(seedOfFirstLog()).toMatchObject({ shownLoadKg: 0 });
  expect(seedOfFirstLog().shownLoadKg).not.toBeNull();
});

test('071 the seed is the number the field showed: one decimal, as displayed', () => {
  mockState = state({
    movements: barbell(),
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 37.46 },
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('37.5');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(seedOfFirstLog()).toEqual({ source: 'history', shownLoadKg: 37.5, advisoryKg: null, advisoryKind: null });
});

test('071 evidence that changes after the draft was seeded does not change what is recorded as shown', () => {
  mockState = state({
    movements: barbell(),
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 37.5 },
  });
  const view = render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('37.5');
  mockState.lastLoggedLoads = { 1: 80 };
  mockState.oneRepMaxes = { 1: 120 };
  view.rerender(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('37.5');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][2]).toBe(37.5);
  expect(seedOfFirstLog()).toEqual({ source: 'history', shownLoadKg: 37.5, advisoryKg: null, advisoryKind: null });
});

test('071 after the current slot changes, the seed passed is that of the new slot', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement', { supportedPrefixes: ['Barbell'] })],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 37.5, 2: 60 },
  });
  const view = render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('37.5');
  mockState.runner = runner({ slotIndex: 1 });
  view.rerender(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('60.0');
  fireEvent.press(screen.getByLabelText('Log set 1 for Later movement'));
  const call = mockState.logSet.mock.calls[0];
  expect([call[0], call[2], call[8]]).toEqual([2, 60, 2]);
  expect(call[9]).toEqual({ source: 'history', shownLoadKg: 60, advisoryKg: null, advisoryKind: null });
});

test('guided mode keeps only the current movement expanded and future work unavailable', () => {
  render(<SessionScreen />);
  expect(screen.getByText('First movement')).toBeOnTheScreen();
  const future = screen.getByLabelText('Later movement, upcoming, 3 × 8');
  expect(future.props.accessibilityState.disabled).toBe(true);
  expect(screen.getByLabelText('Log set 1 for First movement')).toBeOnTheScreen();
});

test('untouched actual RPE logs null instead of fabricating target equality', () => {
  render(<SessionScreen />);

  // One line says effort is optional; a second line saying the same thing
  // was removed (Android walk 2026-11-03, ux-8).
  expect(screen.getByTestId('rpe-cue').props.children).toBe('Effort is optional evidence — leave it untouched to skip.');
  expect(screen.queryByText('Effort rating is optional; leave it blank if you are unsure.')).toBeNull();
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));

  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('adjusting actual RPE marks and records the changed answer', () => {
  render(<SessionScreen />);

  fireEvent.press(screen.getByText(/Enter Effort directly/i));
  fireEvent.press(screen.getByLabelText('Increase Effort'));
  expect(screen.getAllByLabelText('Effort 8.5')).toHaveLength(2);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));

  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, 8.5,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('WO-02 labels athlete-reported RPE as Effort with the exact scale explanation while retaining strength-set RIR', () => {
  render(<SessionScreen />);

  expect(screen.getByText('How hard did that feel? The full effort scale runs from 1 (very easy) to 10 (your hardest effort). Direct working-set entry runs from 5 to 10.')).toBeOnTheScreen();
  expect(screen.getByText('How many more clean reps could you have completed?')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  expect(screen.getByLabelText('Effort —')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Effort 8.5' })).toBeOnTheScreen();
  expect(screen.queryByText('Actual RPE')).toBeNull();
});

// Issue #206: a set rated above the athlete's effort ceiling gets one plain
// note on the set card; logging and the plan are unchanged.
test('an effort above the ceiling shows one note; at or below it shows none', () => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: 8.5, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  const note = 'That was above your ceiling of 8.5. Next set, stop with 2 reps left.';
  expect(screen.queryByText(note)).toBeNull();
  fireEvent.press(screen.getByLabelText(/^0 clean reps? left/i));
  expect(screen.getByTestId('effort-above-ceiling-note')).toHaveTextContent(note);
  fireEvent.press(screen.getByLabelText(/^2 clean reps? left/i));
  expect(screen.queryByTestId('effort-above-ceiling-note')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  fireEvent.press(screen.getByRole('button', { name: 'Effort 8.5' }));
  expect(screen.queryByTestId('effort-above-ceiling-note')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Effort 9.0' }));
  expect(screen.getByTestId('effort-above-ceiling-note')).toHaveTextContent(note);
  // Logging is unchanged: the rated effort is saved as chosen.
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][3]).toBe(9);
});

test('a beginner ceiling is the lower beginner ceiling, and a rehab ceiling of 7 asks for 3 reps left', () => {
  mockState = state({
    profile: { training_age: 'beginner', objective: 'strength', base_rpe_cap: 9.5, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  const { unmount } = render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^1 clean reps? left/i));
  expect(screen.getByTestId('effort-above-ceiling-note')).toHaveTextContent('That was above your ceiling of 8.5. Next set, stop with 2 reps left.');
  unmount();
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'rehab', base_rpe_cap: 9, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^2 clean reps? left/i));
  expect(screen.getByTestId('effort-above-ceiling-note')).toHaveTextContent('That was above your ceiling of 7.0. Next set, stop with 3 reps left.');
});

// Owner ruling on #206: "4+" is only a lower bound on reps left and the easiest
// chip on the bar, so it gets no above-ceiling note. It still logs 6.0.
test.each([5.0, 5.5])('the "4+" reps-left chip logs 6.0 but shows no above-ceiling note (ceiling %s)', (cap) => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: cap, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^4\+ clean reps left/i));
  expect(screen.getByTestId('derived-rpe-display')).toHaveTextContent('Reported effort 6.0');
  expect(screen.queryByTestId('effort-above-ceiling-note')).toBeNull();
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][3]).toBe(6);
  expect(screen.queryByTestId('effort-above-ceiling-note')).toBeNull();
});

test.each([
  [5.5, 'That was above your ceiling of 5.5. Next set, stop with 5 reps left.'],
  [6.0, 'That was above your ceiling of 6.0. Next set, stop with 4 reps left.'],
])('the "3" reps-left chip above a ceiling of %s still shows the note', (cap, note) => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: cap, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^3 clean reps left/i));
  expect(screen.getByTestId('effort-above-ceiling-note')).toHaveTextContent(note);
});

// Owner ruling on #206: a timed set has no reps, so its note is only the first
// sentence; a rep-based set keeps the reps-left sentence.
test('a timed set above the ceiling shows only "That was above your ceiling of X.X."', () => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: 7.5, equipment_inventory: [], session_duration_cap_min: 60 },
    sessionPlan: [slot(1, 1, 5, { target: { kind: 'time', seconds: 30 }, targetRpe: 7 }), slot(2, 2, 8)],
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  fireEvent.press(screen.getByRole('button', { name: 'Effort 8.5' }));
  const note = screen.getByTestId('effort-above-ceiling-note');
  expect(note.props.children).toBe('That was above your ceiling of 7.5.');
  expect(note).not.toHaveTextContent(/reps? left/);
});

test('a rep-based set above the same ceiling keeps the reps-left sentence', () => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: 7.5, equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  fireEvent.press(screen.getByRole('button', { name: 'Effort 8.5' }));
  expect(screen.getByTestId('effort-above-ceiling-note'))
    .toHaveTextContent('That was above your ceiling of 7.5. Next set, stop with 3 reps left.');
});

// Owner ruling on #206 (review follow-up): a discomfort report today can set a
// lower effort cap than the profile ceiling. The note then uses the lower of
// the two, for both when it shows and the reps-left advice, and says "today's
// ceiling", so it never advises an effort above today's cap.
describe('aboveCeilingNote with today\'s discomfort report cap', () => {
  test.each([
    [9, false, "That was above today's ceiling of 7.5. Next set, stop with 3 reps left."],
    [8, false, "That was above today's ceiling of 7.5. Next set, stop with 3 reps left."],
    [8, true, "That was above today's ceiling of 7.5."],
  ])('profile 8.5, report cap 7.5, rated %s (timed %s)', (rpe, timed, expected) => {
    expect(aboveCeilingNote(rpe, 8.5, 7.5, timed)).toBe(expected);
  });

  test('at or below the lower report cap there is no note', () => {
    expect(aboveCeilingNote(7.5, 8.5, 7.5)).toBeNull();
    expect(aboveCeilingNote(7, 8.5, 7.5, true)).toBeNull();
  });

  test.each([
    ['no report cap', null],
    ['a report cap equal to the ceiling', 7.5],
    ['a report cap above the ceiling', 8],
  ])('%s keeps "your ceiling" from the profile', (_name, reportCap) => {
    expect(aboveCeilingNote(8, 7.5, reportCap))
      .toBe('That was above your ceiling of 7.5. Next set, stop with 3 reps left.');
    expect(aboveCeilingNote(8, 7.5, reportCap, true)).toBe('That was above your ceiling of 7.5.');
    expect(aboveCeilingNote(7.5, 7.5, reportCap)).toBeNull();
  });
});

const reportCapTriage = (rpeCap) => ({
  kind: 'matched',
  directive: {
    halt: false,
    followUp: null,
    matchedCue: 'my knee is a bit sore',
    similarity: 0.9,
    vector: { load_modifier: 0.9, set_modifier: 0, rpe_cap: rpeCap, coaching_cue: 'Keep effort easy today.' },
  },
});

test.each([
  [/^1 clean reps? left/i],
  [/^2 clean reps? left/i],
])('a beginner (ceiling 8.5) with a report cap of 7.5 sees "today\'s ceiling" for chip %s', (chip) => {
  mockState = state({
    profile: { training_age: 'beginner', objective: 'strength', base_rpe_cap: 9.5, equipment_inventory: [], session_duration_cap_min: 60 },
    lastTriage: reportCapTriage(7.5),
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(chip));
  expect(screen.getByTestId('effort-above-ceiling-note'))
    .toHaveTextContent("That was above today's ceiling of 7.5. Next set, stop with 3 reps left.");
});

test('a timed set under a report cap of 7.5 (profile 8.5) shows only the first sentence', () => {
  mockState = state({
    profile: { training_age: 'beginner', objective: 'strength', base_rpe_cap: 9.5, equipment_inventory: [], session_duration_cap_min: 60 },
    sessionPlan: [slot(1, 1, 5, { target: { kind: 'time', seconds: 30 }, targetRpe: 7 }), slot(2, 2, 8)],
    lastTriage: reportCapTriage(7.5),
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  fireEvent.press(screen.getByRole('button', { name: 'Effort 8.0' }));
  expect(screen.getByTestId('effort-above-ceiling-note').props.children)
    .toBe("That was above today's ceiling of 7.5.");
});

test('a report cap above the profile ceiling keeps "your ceiling" (cap 8.0, ceiling 7.5)', () => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: 7.5, equipment_inventory: [], session_duration_cap_min: 60 },
    lastTriage: reportCapTriage(8),
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^2 clean reps? left/i));
  expect(screen.getByTestId('effort-above-ceiling-note'))
    .toHaveTextContent('That was above your ceiling of 7.5. Next set, stop with 3 reps left.');
});

test('the "4+" chip still shows no note under a report cap of 6.0', () => {
  mockState = state({
    profile: { training_age: 'intermediate', objective: 'strength', base_rpe_cap: 8.5, equipment_inventory: [], session_duration_cap_min: 60 },
    lastTriage: reportCapTriage(6),
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText(/^4\+ clean reps left/i));
  expect(screen.queryByTestId('effort-above-ceiling-note')).toBeNull();
  // Any chip above the report cap does show it.
  fireEvent.press(screen.getByLabelText(/^3 clean reps left/i));
  expect(screen.getByTestId('effort-above-ceiling-note'))
    .toHaveTextContent("That was above today's ceiling of 6.0. Next set, stop with 4 reps left.");
});

// ---------------------------------------------------------------------------
// §7.2 W1 — Unanchored RIR/RPE effort entry contract (Items 1–11)
// ---------------------------------------------------------------------------

test('§7.2 Item 1: a new rep-based set starts with no actual-effort answer selected (effort unanswered)', () => {
  render(<SessionScreen />);

  // Post-set clean-reps-remaining question must be visible for rep-based work
  expect(screen.getByText('How many more clean reps could you have completed?')).toBeOnTheScreen();

  // All 5 RIR choices ('0', '1', '2', '3', '4+') plus 'Not sure' must be present and unselected
  const choices = [
    { matcher: /^0 clean reps? left/i },
    { matcher: /^1 clean reps? left/i },
    { matcher: /^2 clean reps? left/i },
    { matcher: /^3 clean reps? left/i },
    { matcher: /^4\+ clean reps? left/i },
    { matcher: /not sure/i },
  ];

  choices.forEach(({ matcher }) => {
    const chip = screen.getByLabelText(matcher);
    expect(chip).toBeOnTheScreen();
    expect(chip.props.accessibilityState?.selected).toBeFalsy();
  });

  // Target RPE must remain visible as prescription guidance, never preselected as actual RPE
  expect(screen.getByText(/Target.*RPE 8\.0/)).toBeOnTheScreen();
  expect(screen.queryByLabelText(/Effort 8\.0/i)).toBeNull();
});

test('§7.2 Item 2: absence of Confirm target RPE action and target is not preselected', () => {
  render(<SessionScreen />);

  // Confirm target RPE chip/button and target-copy affordances must be absent
  expect(screen.queryByText(/Confirm target RPE/i)).toBeNull();
  expect(screen.queryByLabelText(/Confirm actual RPE/i)).toBeNull();
  expect(screen.queryByTestId('confirm-target-rpe')).toBeNull();
});

test('§7.2 Item 3: logging without an answer persists null actual RPE (pre-existing passing)', () => {
  render(<SessionScreen />);

  // Logging without selecting an RIR or RPE answer must persist null RPE
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));

  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 4: selecting Not sure persists null actual RPE', () => {
  render(<SessionScreen />);

  const notSure = screen.getByLabelText(/not sure/i);
  fireEvent.press(notSure);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));

  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test.each([
  ['0', 10.0, /^0 clean reps? left/i],
  ['1', 9.0, /^1 clean reps? left/i],
  ['2', 8.0, /^2 clean reps? left/i],
  ['3', 7.0, /^3 clean reps? left/i],
  ['4+', 6.0, /^4\+ clean reps? left/i],
])('§7.2 Item 5: clean-reps-remaining choice %s maps to stored actual RPE %s', (choice, expectedRpe, matcher) => {
  render(<SessionScreen />);

  const option = screen.getByLabelText(matcher);
  fireEvent.press(option);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));

  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, expectedRpe,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 6: selecting an RIR answer, rerendering the same set, and logging preserves that selected answer', () => {
  const { rerender } = render(<SessionScreen />);

  const option = screen.getByLabelText(/^2 clean reps? left/i);
  fireEvent.press(option);

  // Rerender the screen with same set state
  rerender(<SessionScreen />);

  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, 8.0,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 7: advancing to the next set resets actual effort to unanswered', () => {
  const { rerender } = render(<SessionScreen />);

  // Set 1: athlete explicitly answers RIR '1' (actual RPE 9.0)
  const option = screen.getByLabelText(/^1 clean reps? left/i);
  fireEvent.press(option);

  // Advance runner to set 2
  mockState.runner = runner({
    setIndex: 2,
    slotSetCounts: [1, 0],
    loggedSets: 1,
  });
  rerender(<SessionScreen />);

  // Set 2 must start unanswered: choices unselected
  const rir1 = screen.getByLabelText(/^1 clean reps? left/i);
  expect(rir1.props.accessibilityState?.selected).toBeFalsy();

  // Logging set 2 without answering persists null
  fireEvent.press(screen.getByLabelText('Log set 2 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 8: changing the planned target does not silently change a selected actual answer', () => {
  const { rerender } = render(<SessionScreen />);

  // Athlete explicitly chose RIR '3' (RPE 7.0)
  const option = screen.getByLabelText(/^3 clean reps? left/i);
  fireEvent.press(option);

  // Plan target changes from 8.0 to 9.0
  mockState.sessionPlan = [
    slot(1, 1, 5, { targetRpe: 9 }),
    slot(2, 2, 8),
  ];
  rerender(<SessionScreen />);

  // Logging must persist the athlete's chosen 7.0, not the new target (9.0)
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, 7.0,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 9: optional direct RPE entry supports half-step boundaries without initializing from target RPE', () => {
  render(<SessionScreen />);

  // Direct entry must be behind an explicit affordance, not exposed as prefilled primary input
  const directToggle = screen.getByText(/Enter Effort directly/i);
  fireEvent.press(directToggle);

  // Opening direct entry must NOT prefill or confirm target RPE (8.0)
  // Logging without an explicit selection persists null
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('F-01 falsifier 1: direct RPE stepper opens from target-independent state, not planned target', () => {
  mockState = state({
    sessionPlan: [
      slot(1, 1, 5, { targetRpe: 6.5 }),
      slot(2, 2, 8),
    ],
  });
  render(<SessionScreen />);

  fireEvent.press(screen.getByText(/Enter Effort directly/i));

  // Must NOT display or pin the prescribed target RPE (6.5)
  expect(screen.getByLabelText('Effort —')).toBeOnTheScreen();
});

test('F-01 falsifier 2: first increment from opened direct-entry stepper does not compute from target RPE', () => {
  mockState = state({
    sessionPlan: [
      slot(1, 1, 5, { targetRpe: 6.5 }),
      slot(2, 2, 8),
    ],
  });
  render(<SessionScreen />);

  fireEvent.press(screen.getByText(/Enter Effort directly/i));
  fireEvent.press(screen.getByLabelText('Increase Effort'));

  // First increment must NOT equal targetRpe + 0.5 (6.5 + 0.5 = 7.0)
  // Instead, computes from neutral base (8.0 + 0.5 = 8.5)
  expect(screen.getAllByLabelText('Effort 8.5')).toHaveLength(2);

  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, 8.5,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('target-derived effort cue is not shown when actual effort is unanswered or Not sure', () => {
  mockState = state({
    sessionPlan: [
      slot(1, 1, 5, { targetRpe: 8.0 }),
      slot(2, 2, 8),
    ],
  });
  render(<SessionScreen />);

  const rpeCue = screen.getByTestId('rpe-cue');

  // target RPE 8 plus no answer must not display "about two good reps left"
  expect(rpeCue.props.children).not.toMatch(/about two good reps left/i);
  expect(rpeCue.props.children).toBe('Effort is optional evidence — leave it untouched to skip.');

  // target RPE 8 plus Not sure must remain neutral
  fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Effort is optional evidence — leave it untouched to skip.',
  );

  // null persistence remains intact
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('explicit RIR or direct RPE answer derives cue from safeRpe only, restoring neutral guidance on Not sure', () => {
  mockState = state({
    sessionPlan: [
      slot(1, 1, 5, { targetRpe: 6.5 }),
      slot(2, 2, 8),
    ],
  });
  render(<SessionScreen />);

  // Before an explicit answer: neutral guidance
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Effort is optional evidence — leave it untouched to skip.',
  );

  // selecting 2 RIR (safeRpe 8.0) displays the RPE-8 cue
  fireEvent.press(screen.getByRole('button', { name: '2' }));
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Hard but controlled; about two good reps left.',
  );

  // direct RPE 8.5 displays its corresponding cue
  fireEvent.press(screen.getByText(/Enter Effort directly/i));
  fireEvent.press(screen.getByRole('button', { name: 'Effort 8.5' }));
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Very hard; about one good rep left.',
  );

  // selecting Not sure restores neutral guidance
  fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Effort is optional evidence — leave it untouched to skip.',
  );

  // null persistence remains intact
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('§7.2 Item 10: timed/non-rep work does not present an RIR conversion', () => {
  mockState = state({
    sessionPlan: [
      slot(1, 1, 5, { target: { kind: 'time', seconds: 30 }, targetRpe: 7.5 }),
      slot(2, 2, 8),
    ],
  });
  render(<SessionScreen />);

  // Non-rep / timed target must NOT show the clean reps remaining RIR question or choices
  expect(screen.queryByText('How many more clean reps could you have completed?')).toBeNull();
  expect(screen.queryByLabelText(/clean reps? left/i)).toBeNull();

  // Target confirmation must be absent on timed work as well
  expect(screen.queryByText(/Confirm target RPE/i)).toBeNull();
  expect(screen.queryByLabelText(/Confirm actual RPE/i)).toBeNull();
});

// Android walk (#203): the target speaks the same terms as the effort question
// (reps left), with RPE kept as support. A half-point target gives a range.
describe('#203: set target in reps left', () => {
  const targetLine = () => screen.getByTestId('session-target-line');

  test('a rep target at RPE 7.0 says about 3 reps left and still shows RPE 7', () => {
    mockState = state({ sessionPlan: [slot(1, 1, 8, { targetRpe: 7 }), slot(2, 2, 8)] });
    render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent('Target 3 × 8 · about 3 reps left (RPE 7.0)');
    expect(targetLine()).toHaveTextContent(/3 reps left/);
    expect(targetLine()).toHaveTextContent(/RPE 7/);
  });

  test('a half-point target at RPE 7.5 says about 2–3 reps left (RPE 7.5)', () => {
    mockState = state({ sessionPlan: [slot(1, 1, 5, { targetRpe: 7.5 }), slot(2, 2, 8)] });
    render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent('Target 3 × 5 · about 2–3 reps left (RPE 7.5)');
  });

  test('RPE 8 and RPE 9 read as about 2 reps and about 1 rep left', () => {
    mockState = state({ sessionPlan: [slot(1, 1, 5, { targetRpe: 8 }), slot(2, 2, 8)] });
    const view = render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent('Target 3 × 5 · about 2 reps left (RPE 8.0)');
    view.unmount();
    mockState = state({ sessionPlan: [slot(1, 1, 5, { targetRpe: 9 }), slot(2, 2, 8)] });
    render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent('Target 3 × 5 · about 1 rep left (RPE 9.0)');
  });

  test('a slot with no target RPE shows neither reps left nor RPE', () => {
    mockState = state({ sessionPlan: [slot(1, 1, 8, { targetRpe: null }), slot(2, 2, 8)] });
    render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent('Target 3 × 8');
    expect(targetLine()).not.toHaveTextContent(/reps? left/);
    expect(targetLine()).not.toHaveTextContent(/RPE/);
  });

  test('timed work, which asks no reps-left question, keeps the RPE target only', () => {
    mockState = state({ sessionPlan: [slot(1, 1, 5, { target: { kind: 'time', seconds: 30 }, targetRpe: 7.5 }), slot(2, 2, 8)] });
    render(<SessionScreen />);
    expect(targetLine()).toHaveTextContent(/RPE 7\.5/);
    expect(targetLine()).not.toHaveTextContent(/reps? left/);
  });
});

test('§7.2 Item 11: existing bodyweight actual-reps behavior remains unchanged (invariant check)', () => {
  render(<SessionScreen />);

  // Initial draft comes from the planned target (5)
  expect(screen.getByLabelText('Actual reps 5')).toBeOnTheScreen();

  // Increment to 8 and log
  for (let i = 0; i < 3; i += 1) fireEvent.press(screen.getByLabelText('Increase Actual reps'));
  expect(screen.getByLabelText('Actual reps 8')).toBeOnTheScreen();

  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 8, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

test('a current session keeps its frozen guided mode after a preference change', () => {
  mockState = state({ uiPreferences: { sessionModeOverride: 'self_directed', readinessDetail: 'full', restTimerEnabled: true, textScale: 'system' }, sessionMode: 'guided' });
  render(<SessionScreen />);
  expect(screen.getByText('GUIDED SESSION')).toBeOnTheScreen();
  expect(screen.getByLabelText('Later movement, upcoming, 3 × 8').props.accessibilityState.disabled).toBe(true);
});

test('self-directed mode allows an incomplete future movement to become current', () => {
  mockState = state({ sessionMode: 'self_directed' });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Choose Later movement as the current exercise'));
  expect(mockState.selectMovementSlot).toHaveBeenCalledWith(2);
});

test('How and why is collapsed until explicitly opened', () => {
  render(<SessionScreen />);
  expect(screen.queryByText('Build a simple, repeatable pressing pattern.')).not.toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('How and why, collapsed'));
  expect(screen.getByText('Build a simple, repeatable pressing pattern.')).toBeOnTheScreen();
  expect(screen.getByText('1. Plant your feet')).toBeOnTheScreen();
  expect(screen.getByText('• Push the floor away')).toBeOnTheScreen();
  expect(screen.getByLabelText('Open video for First movement in your browser')).toBeOnTheScreen();
});

test('rest is silent, previews the next deterministic set, and can end early', () => {
  mockState = state({ runner: runner({ phase: 'resting', setIndex: 1, restSecondsTarget: 90, restStartedAtMs: Date.now(), restRpe: 8, slotSetCounts: [1, 0], loggedSets: 1 }) });
  render(<SessionScreen />);
  expect(screen.getByText('REST')).toBeOnTheScreen();
  expect(screen.getByText('Next up: First movement · set 2 of 3')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Ready now, skip the rest timer'));
  expect(mockState.skipRunnerRest).toHaveBeenCalledTimes(1);
});
// Android walk 2026-11-03 (W2-12): the exercise just worked vanished from the
// timeline during its rest and came back only after Ready now.
test('during rest the exercise just worked stays named, with its set count', () => {
  mockState = state({
    session: {
      sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(),
      sets: [{ set_id: 1, movement_id: 1, movement_name: 'First movement', set_index: 1, reps: 5, load_kg: 0, rpe: 8, tonnage_kg: 0, session_plan_slot_id: 1, timeS: null, bandLevel: null }],
    },
    runner: runner({ phase: 'resting', setIndex: 1, restSecondsTarget: 90, restStartedAtMs: Date.now(), restRpe: 8, slotSetCounts: [1, 0], loggedSets: 1 }),
  });
  render(<SessionScreen />);
  const card = within(screen.getByTestId('session-rest-exercise'));
  expect(card.getByText('First movement')).toBeOnTheScreen();
  expect(card.getByText('1 of 3 sets done')).toBeOnTheScreen();
});
test('session rest override changes by 15 seconds and persists through the runner action', () => {
  mockState = state({
    runner: runner({
      phase: 'resting',
      setIndex: 1,
      restSecondsTarget: 90,
      restStartedAtMs: Date.now(),
      restRpe: 8,
      restSecondsOverride: 90,
      slotSetCounts: [1, 0],
      loggedSets: 1,
    }),
  });

  render(<SessionScreen />);

  // Issue #209: rest is shown in minutes and seconds with a plain label.
  expect(screen.getByTestId('session-rest-between')).toHaveTextContent('Rest between sets: 1:30');
  expect(screen.getByLabelText('Change rest (min:sec) 1:30')).toBeOnTheScreen();
  // Android walk 2026-11-03 (ux-8): the number follows the last set's effort,
  // so the caption says why it changes between rests.
  expect(screen.getByText('Rest uses your effort rating, or the planned effort if you leave it blank. Harder sets get longer rests; a bodyweight set gets 60 to 90 seconds. Your changes apply for this session.')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Increase Change rest (min:sec)'));
  expect(mockState.setRunnerRestOverride).toHaveBeenCalledWith(105);
  fireEvent.press(screen.getByLabelText('Decrease Change rest (min:sec)'));
  expect(mockState.setRunnerRestOverride).toHaveBeenCalledWith(75);
});


test('final-set rest stays visible so the next movement can advance', () => {
  const completedSets = Array.from({ length: 3 }, (_, index) => ({
    set_id: index + 1,
    movement_id: 1,
    movement_name: 'First movement',
    set_index: index + 1,
    reps: 5,
    load_kg: 0,
    rpe: 8,
    tonnage_kg: 0,
    session_plan_slot_id: 1,
    timeS: null,
    bandLevel: null,
  }));
  mockState = state({
    session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: completedSets },
    runner: runner({
      phase: 'resting',
      setIndex: 3,
      restSecondsTarget: 120,
      restStartedAtMs: Date.now(),
      restRpe: 8,
      slotSetCounts: [3, 0],
      loggedSets: 3,
    }),
  });

  render(<SessionScreen />);

  expect(screen.getByText('1 of 2 exercises complete')).toBeOnTheScreen();
  expect(screen.getByText('REST')).toBeOnTheScreen();
  expect(screen.getByText(/^Next up: Later movement .* set 1 of 3$/)).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Ready now, skip the rest timer'));
  expect(mockState.skipRunnerRest).toHaveBeenCalledTimes(1);
});

// #182 (walk A-11): after a report held back the Romanian deadlift, "Next up"
// sent the athlete back to it. The timeline skips a slot a report holds back.
test('Next up skips a slot held back by a report and names the next available slot', () => {
  const completedSets = Array.from({ length: 3 }, (_, index) => ({
    set_id: index + 1, movement_id: 1, movement_name: 'First movement', set_index: index + 1, reps: 5,
    load_kg: 0, rpe: 8, tonnage_kg: 0, session_plan_slot_id: 1, timeS: null, bandLevel: null,
  }));
  const held = (movementId) => movementId === 2;
  mockState = state({
    movements: [movement(1, 'First movement'), movement(2, 'Held movement'), movement(3, 'Third movement')],
    sessionPlan: [slot(1, 1), slot(2, 2), slot(3, 3)],
    session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: completedSets },
    niggles: [{ region: 'lower_back', severity: 4 }],
    getMovementAvailabilityVerdicts: () => [1, 2, 3].map((movementId) => ({
      movementId,
      state: held(movementId) ? 'teaching_only' : 'available',
      reasons: held(movementId) ? ['safety'] : [],
      effectiveContext: 'weight_room', capabilitySource: 'not_required', blockingPrerequisiteMovementIds: [],
      confirmationWouldClear: false, separateAttestationRequired: false,
    })),
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Held movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
        { sessionPlanSlotId: 3, movementId: 3, movementName: 'Third movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
      ],
      phase: 'resting', setIndex: 3, restSecondsTarget: 120, restStartedAtMs: Date.now(), restRpe: 8,
      slotSetCounts: [3, 1, 0], loggedSets: 4,
    }),
  });

  render(<SessionScreen />);

  expect(screen.getByText('Next up: Third movement · set 1 of 3')).toBeOnTheScreen();
  expect(screen.queryByText(/^Next up: Held movement/)).toBeNull();
});

test('a slot held back by a report does not ask for a weight', () => {
  mockState = state({
    niggles: [{ region: 'knee', severity: 4 }],
    getMovementAvailabilityVerdicts: () => [1, 2].map((movementId) => ({
      movementId,
      state: movementId === 1 ? 'teaching_only' : 'available',
      reasons: movementId === 1 ? ['safety'] : [],
      effectiveContext: 'weight_room', capabilitySource: 'not_required', blockingPrerequisiteMovementIds: [],
      confirmationWouldClear: false, separateAttestationRequired: false,
    })),
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-slot-blocked')).toBeOnTheScreen();
  expect(screen.queryByTestId('session-load-source-line')).toBeNull();
  expect(screen.queryByText(/pick a weight/)).toBeNull();
  // Nor any other load request: no "Enter a load" hint and no load field.
  expect(screen.queryByTestId('session-load-hint')).toBeNull();
  expect(screen.queryByText('Enter a load to log this set.')).toBeNull();
  expect(screen.queryByTestId('session-load-input')).toBeNull();
});

// #184: right after a painful set is when the athlete looks for these.
describe('safety controls on the rest card', () => {
  const restingState = () => state({
    session: {
      sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(),
      sets: [{ set_id: 1, movement_id: 1, movement_name: 'First movement', set_index: 1, reps: 5, load_kg: 0, rpe: 8, tonnage_kg: 0, session_plan_slot_id: 1, timeS: null, bandLevel: null }],
    },
    runner: runner({
      phase: 'resting', setIndex: 1, restSecondsTarget: 120, restStartedAtMs: Date.now(), restRpe: 8,
      slotSetCounts: [1, 0], loggedSets: 1,
    }),
  });

  test('Report discomfort during rest ends the rest, then saves through the same store action as the set card', () => {
    mockState = restingState();
    const calls = [];
    mockState.skipRunnerRest = jest.fn(() => { calls.push('skipRunnerRest'); });
    mockState.reportNiggle = jest.fn(() => { calls.push('reportNiggle'); return true; });
    render(<SessionScreen />);
    expect(screen.getByText('REST')).toBeOnTheScreen();
    const restControls = within(screen.getByTestId('session-rest-safety'));
    fireEvent.press(restControls.getByLabelText('Report discomfort'));
    fireEvent.press(restControls.getByLabelText('knee'));
    fireEvent.press(restControls.getByLabelText('Moderate discomfort, 6 of 10'));
    fireEvent.press(restControls.getByLabelText('Save discomfort report'));
    expect(mockState.reportNiggle).toHaveBeenCalledWith('knee', 6);
    // Handled as a report on the next set card: the rest ends first.
    expect(calls).toEqual(['skipRunnerRest', 'reportNiggle']);
  });

  test('Stop session during rest calls the same manual halt as the set card', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      mockState = restingState();
      render(<SessionScreen />);
      fireEvent.press(within(screen.getByTestId('session-rest-safety')).getByLabelText('Stop this session'));
      expect(alert).toHaveBeenCalledTimes(1);
      const [, , buttons] = alert.mock.calls[0];
      buttons[1].onPress();
      expect(mockState.runnerHalt).toHaveBeenCalledWith('manual');
    } finally {
      alert.mockRestore();
    }
  });
});

// Issue #208 (Q1 + Q2 C): the entry button is "Swap exercise", opens the neutral sheet, and discomfort alternatives note today-only scope.
test('the swap button reads "Swap exercise" and opens the neutral swap sheet while discomfort alternatives stay today-only', () => {
  render(<SessionScreen />);
  expect(screen.getByText('Swap exercise')).toBeOnTheScreen();
  expect(screen.queryByText('Swap or avoid this')).toBeNull();
  expect(screen.queryByText('Doesn’t feel right')).toBeNull();
  const button = screen.getByLabelText('Swap exercise: First movement');
  fireEvent.press(button);
  expect(mockState.openNeutralSwap).toHaveBeenCalledWith(1);
  expect(mockState.runnerThumbsDown).not.toHaveBeenCalled();
  mockState.substitution = {
    mode: 'neutral',
    targetId: 1,
    neutralOptions: [
      {
        movement_id: 2,
        name: 'Later movement',
        pattern: 'push_h',
        difficulty: 'Beginner',
        absTierDelta: 0,
        subtitle: 'Same movement pattern · Uses your available equipment',
      },
    ],
    result: {
      haltAdvised: false,
      layer1Regression: { options: [] },
      layer2DaySwap: { options: [] },
    },
  };
  screen.rerender(<SessionScreen />);
  expect(screen.getByText('Pick an available exercise for the same movement pattern.')).toBeOnTheScreen();
  expect(screen.getByText('For today only')).toBeOnTheScreen();
  expect(screen.getByText('For the rest of this block')).toBeOnTheScreen();
  mockState.substitution = {
    mode: 'discomfort',
    targetId: 1,
    result: {
      haltAdvised: false,
      layer1Regression: { options: [{ movement_id: 2, name: 'Later movement', rationale: 'Same pattern, lighter load.' }] },
      layer2DaySwap: { options: [] },
    },
  };
  screen.rerender(<SessionScreen />);
  expect(screen.getByText('Choose an alternative')).toBeOnTheScreen();
  expect(screen.getByTestId('substitution-today-only')).toHaveTextContent(
    'For today only. The plan keeps the original exercise; a pulled-forward exercise leaves its later session.',
    { exact: true },
  );
});

test('pressing "Swap exercise" delegates to openNeutralSwap without writing Avoid (-1) or calling openSubstitution', () => {
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Swap exercise: First movement'));
  expect(mockState.openNeutralSwap).toHaveBeenCalledWith(1);
  expect(mockState.runnerThumbsDown).not.toHaveBeenCalled();
  expect(mockState.setMovementPreference).not.toHaveBeenCalled();
  expect(mockState.openSubstitution).not.toHaveBeenCalled();
});

// #165: "Stop session" asks first; it stops only on Stop.
test('stop asks "Stop this session?" first, then uses the runner’s valid manual halt reason', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Stop this session'));
    expect(mockState.runnerHalt).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe('Stop this session?');
    expect(buttons.map((button) => button.text)).toEqual(['Keep going', 'Stop']);
    buttons[0].onPress?.();
    expect(mockState.runnerHalt).not.toHaveBeenCalled();
    buttons[1].onPress();
    expect(mockState.runnerHalt).toHaveBeenCalledWith('manual');
  } finally {
    alert.mockRestore();
  }
});

test('a beginner never renders a legacy plan containing an advanced movement', () => {
  mockState = state({
    movements: [movement(1, 'First movement'), movement(2, 'Advanced movement', { difficulty: 'Advanced', beginnerOk: false })],
  });
  render(<SessionScreen />);
  expect(screen.getByText('This plan needs Coach review.')).toBeOnTheScreen();
  expect(screen.queryByText('Advanced movement')).toBeNull();
  fireEvent.press(screen.getByLabelText('Finish the blocked session'));
  expect(mockState.runnerHalt).toHaveBeenCalledWith('safety');
  expect(mockState.endSession).toHaveBeenCalledTimes(1);
  expect(mockState.runnerHalt.mock.invocationCallOrder[0]).toBeLessThan(
    mockState.endSession.mock.invocationCallOrder[0],
  );
});

test('an intermediate athlete never renders a plan containing an advanced movement', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [movement(1, 'First movement'), movement(2, 'Advanced movement', { difficulty: 'Advanced', beginnerOk: false })],
  });
  render(<SessionScreen />);
  expect(screen.getByText('This plan needs Coach review.')).toBeOnTheScreen();
  expect(screen.queryByText('Advanced movement')).toBeNull();
});

test('an active session with no frozen access context fails closed', () => {
  mockState = state({ activeSessionAccessContext: null });
  render(<SessionScreen />);
  expect(screen.getByText('This plan needs Coach review.')).toBeOnTheScreen();
  expect(screen.queryByText('First movement')).toBeNull();
});

// ---------------------------------------------------------------------------
// W5 — actual reps and plain-language effort cues (WO §2.7)
// ---------------------------------------------------------------------------

test('bodyweight actual reps initialize from the plan, edit, and reach logSet unchanged (PQ-12)', () => {
  render(<SessionScreen />);
  // Initial draft comes from the planned target (5), shown with the honest
  // planned-vs-actual cue.
  expect(screen.getByTestId('actual-reps-cue')).toHaveTextContent(
    'Target: 5 reps. Log the reps you actually completed.',
  );
  expect(screen.queryByText(/Planned target/)).toBeNull();
  expect(screen.queryByText(/the plan stays unchanged/)).toBeNull();
  expect(screen.getByLabelText('Actual reps 5')).toBeOnTheScreen();

  // The athlete did 12, not the planned 5: increment 7 times and log.
  for (let i = 0; i < 7; i += 1) fireEvent.press(screen.getByLabelText('Increase Actual reps'));
  expect(screen.getByLabelText('Actual reps 12')).toBeOnTheScreen();

  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement$/));
  // The stored set carries the ATHLETE-ENTERED number (12), the bodyweight
  // identity load (0), and null RPE — the planned target in the plan row is
  // untouched (it only exists in the slot, not the set).
  expect(mockState.logSet).toHaveBeenCalledWith(1, 12, 0, null, undefined, undefined, undefined, undefined, 1, expect.any(Object));
});

test.each(['planned', 'substituted', 'day_swapped', 'added', 'free_form'])(
  'the reps cue is provenance-neutral for a %s slot',
  (provenanceKind) => {
    mockState = state({
      sessionPlan: [slot(1, 1, 7, { provenanceKind })],
      runner: runner({
        slots: [{ sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 7 }, targetRpe: 8 }],
        slotSetCounts: [0],
      }),
    });
    render(<SessionScreen />);

    expect(screen.getByTestId('actual-reps-cue')).toHaveTextContent(
      'Target: 7 reps. Log the reps you actually completed.',
    );
    expect(screen.queryByText(/Planned target/)).toBeNull();
    expect(screen.queryByText(/the plan stays unchanged/)).toBeNull();
  },
);

test('actual-reps draft survives a rerender until the set is logged (PQ-12)', () => {
  const { rerender } = render(<SessionScreen />);
  for (let i = 0; i < 3; i += 1) fireEvent.press(screen.getByLabelText('Increase Actual reps'));
  expect(screen.getByLabelText('Actual reps 8')).toBeOnTheScreen();
  rerender(<SessionScreen />);
  // Same slot, no set logged: the athlete's edit must not reset to the plan.
  expect(screen.getByLabelText('Actual reps 8')).toBeOnTheScreen();
});

test('untouched RPE stays null and shows its plain-language cue (PQ-13)', () => {
  render(<SessionScreen />);
  expect(screen.getByLabelText(/Log set 1 for First movement$/)).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement$/));
  const [movementId, , , rpe] = mockState.logSet.mock.calls[0];
  expect(movementId).toBe(1);
  expect(rpe).toBeNull();
  // Cue is informational text, not a second score or an input.
  expect(screen.getByTestId('rpe-cue')).toBeOnTheScreen();
});

test('effort cues render plain-language anchors with stop guidance and no biometric claim', () => {
  mockState.profile = { ...mockState.profile, training_age: 'beginner' };
  render(<SessionScreen />);
  // Unanswered set shows neutral guidance, not target-derived cue
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Effort is optional evidence — leave it untouched to skip.',
  );
  // Selecting an answer renders the plain-language cue derived from safeRpe
  fireEvent.press(screen.getByRole('button', { name: '2' }));
  expect(screen.getByTestId('rpe-cue').props.children).toBe(
    'Hard but controlled; about two good reps left.',
  );
  expect(screen.getByTestId('effort-stop-guidance').props.children).toBe(
    'Pain, dizziness, or losing control of the movement: stop the set. Pain is not effort — never trade form for the number.',
  );
  expect(screen.getByText(/vary by exercise and fitness/)).toBeOnTheScreen();
});

test('a triage halt on a live runner persists safety before ending the session', () => {
  mockState = state({
    lastTriage: {
      kind: 'matched',
      directive: { halt: true, vector: { coaching_cue: 'Stop and reassess this symptom.' } },
    },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Finish the halted session'));
  expect(mockState.runnerHalt).toHaveBeenCalledWith('safety');
  expect(mockState.endSession).toHaveBeenCalledTimes(1);
  expect(mockState.runnerHalt.mock.invocationCallOrder[0]).toBeLessThan(
    mockState.endSession.mock.invocationCallOrder[0],
  );
});

test.each([
  ['manual', 'You chose to stop this session.', null],
  ['niggle', 'You reported discomfort, so this session has stopped for today.', null],
  ['pain', 'You reported pain, so this session has stopped for today.', null],
  // #178: a safety halt shows halt-only wording, never the entry's cue.
  ['safety', 'A safety concern stopped this session.', 'Pain language detected: load drops 40% and effort caps at RPE 6 until you can localize it.'],
])('halt reason %s renders athlete-facing copy and never the raw token', (haltReason, expected, coachingCue) => {
  mockState = state({
    runner: runner({ phase: 'halted', haltReason }),
    lastTriage: coachingCue === null ? null : {
      kind: 'matched',
      directive: { halt: true, vector: { coaching_cue: coachingCue } },
    },
  });
  render(<SessionScreen />);

  expect(screen.getByText(expected)).toBeOnTheScreen();
  expect(screen.queryByText(new RegExp(`^${haltReason}$`, 'i'))).toBeNull();
  if (coachingCue !== null) {
    expect(screen.queryByText(coachingCue)).toBeNull();
    expect(screen.getByText(HALT_NEXT_TEXT)).toBeOnTheScreen();
  }
});

test.each([
  ['safety without a cue', 'safety', '   '],
  ['an absent halt reason', null, 'A cue must not override an absent reason.'],
  ['an unknown halt reason', 'unexpected', 'A cue must not override an unknown reason.'],
])('%s fails closed to the generic safety message', (_caseName, haltReason, coachingCue) => {
  mockState = state({
    runner: runner({ phase: 'halted', haltReason }),
    lastTriage: {
      kind: 'matched',
      directive: { halt: true, vector: { coaching_cue: coachingCue } },
    },
  });
  render(<SessionScreen />);

  expect(screen.getByText('A safety concern stopped this session.')).toBeOnTheScreen();
  if (typeof haltReason === 'string') {
    expect(screen.queryByText(new RegExp(`^${haltReason}$`, 'i'))).toBeNull();
  }
});

test('#186: the workout names the report shaping today and the change it applied', () => {
  const report = {
    text: 'sharp pain in my knee when I squat',
    entryId: 'red-flag-pain',
    effect: { halt: false, loadReductionPct: 46, setDelta: -1, rpeCap: 6 },
  };
  mockState = state({
    prescription: { forDate: '2026-07-15', source: 'guardrail', vector: { load_modifier: 0.54, set_modifier: -1, rpe_cap: 6 }, report },
  });
  const { unmount } = render(<SessionScreen />);
  expect(screen.getByTestId('session-report-line')).toHaveTextContent(
    'Load reduced by 46%, one set fewer and effort capped at RPE 6 today, because of your report: “sharp pain in my knee when I squat”.',
  );
  unmount();
  mockState = state({
    prescription: { forDate: '2026-07-15', source: 'policy', vector: { load_modifier: 1, set_modifier: 0, rpe_cap: 8.5 }, report: null },
  });
  render(<SessionScreen />);
  expect(screen.queryByTestId('session-report-line')).toBeNull();
});

test('a completed runner takes precedence over a later triage halt', () => {
  mockState = state({
    runner: runner({ phase: 'complete', slotIndex: 1, setIndex: 0, slotSetCounts: [3, 3], loggedSets: 6 }),
    lastTriage: {
      kind: 'matched',
      directive: { halt: true, vector: { coaching_cue: 'A later report should not rewrite the terminal runner.' } },
    },
  });
  render(<SessionScreen />);
  expect(screen.getByLabelText('Finish completed session')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Finish the halted session')).toBeNull();
  fireEvent.press(screen.getByLabelText('Finish completed session'));
  expect(mockState.runnerHalt).not.toHaveBeenCalled();
  expect(mockState.endSession).toHaveBeenCalledTimes(1);
});

test('an empty complete runner remains disposable instead of showing completion recognition', () => {
  mockState = state({
    sessionPlan: [],
    activeSessionPlanSlotId: null,
    runner: runner({
      slots: [],
      slotIndex: 0,
      setIndex: 0,
      phase: 'complete',
      slotSetCounts: [],
      loggedSets: 0,
    }),
  });
  render(<SessionScreen />);
  expect(screen.getByLabelText('Finish empty session')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Finish completed session')).toBeNull();
  fireEvent.press(screen.getByLabelText('Finish empty session'));
  expect(mockState.runnerHalt).not.toHaveBeenCalled();
  expect(mockState.endSession).toHaveBeenCalledTimes(1);
});

test('completed timed and band metrics are disclosed and edit through the store', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Banded'] }), movement(2, 'Later movement')],
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [{ set_id: 77, movement_id: 1, movement_name: 'First movement', set_index: 1, reps: 1, load_kg: 0, rpe: null, tonnage_kg: 0, session_plan_slot_id: 1, timeS: 30, bandLevel: 1 }],
    },
    sessionPlan: [slot(1, 1, 1, { plannedSets: 1 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({ slotIndex: 1, slotSetCounts: [1, 0], loggedSets: 1 }),
    bandLadder: [{ level: 1, label: 'Light' }, { level: 2, label: 'Heavy' }],
  });
  render(<SessionScreen />);
  expect(screen.queryByLabelText('Decrease logged duration for set 1')).toBeNull();
  fireEvent.press(screen.getByLabelText('Review logged details, collapsed'));
  fireEvent.press(screen.getByLabelText('Decrease logged duration for set 1'));
  expect(mockState.editSet).toHaveBeenCalledWith(77, 1, 0, null, { timeS: 25 });
  fireEvent.press(screen.getByLabelText('Set 1 band Heavy'));
  expect(mockState.editSet).toHaveBeenLastCalledWith(77, 1, 0, null, { bandLevel: 2 });
});

// Android walk (#232): a movement whose only implement is a band (Band Row)
// never asks for kilograms. With no bands named it says where to name them
// and logs reps and effort with load 0; with bands named it offers the chips.
describe('#232: band-only movement', () => {
  const bandRow = () => [movement(1, 'Band Row', { supportedPrefixes: ['Banded'], pattern: 'pull_h' }), movement(2, 'Later movement')];

  test('with no bands named: no Load kg field, the band-ladder hint, and the set logs with load 0 and no band', () => {
    mockState = state({ movements: bandRow(), sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)], bandLadder: [] });
    render(<SessionScreen />);
    expect(screen.queryByTestId('session-load-input')).toBeNull();
    expect(screen.queryByTestId('session-load-label')).toBeNull();
    expect(screen.queryByText(/load kg/i)).toBeNull();
    expect(screen.queryByText(/pick a weight/i)).toBeNull();
    expect(screen.queryByTestId('session-load-hint')).toBeNull();
    expect(screen.getByTestId('session-load-source-line')).toHaveTextContent('No bands named yet. You can name them in Profile > Band ladder.');
    expect(screen.getByLabelText('No bands named yet. You can name them in Profile > Band ladder.')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Band /)).toBeNull();

    const logButton = screen.getByLabelText('Log set 1 for Band Row');
    expect(logButton.props.accessibilityState?.disabled).toBeFalsy();
    fireEvent.press(screen.getByLabelText(/^2 clean reps? left/i));
    fireEvent.press(logButton);
    expect(mockState.logSet).toHaveBeenCalledTimes(1);
    const [movementId, reps, loadKg, rpe, , , , metrics, slotId, seed] = mockState.logSet.mock.calls[0];
    expect([movementId, reps, loadKg, rpe, metrics, slotId, seed]).toEqual([1, 7, 0, 8, undefined, 1, null]);
  });

  test('with two bands named: two band chips, no Load kg field, and the chosen band is logged', () => {
    mockState = state({
      movements: bandRow(),
      sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
      bandLadder: [{ level: 1, label: 'Light' }, { level: 2, label: 'Heavy' }],
    });
    render(<SessionScreen />);
    expect(screen.queryByTestId('session-load-input')).toBeNull();
    expect(screen.queryByText(/No bands named yet/)).toBeNull();
    expect(screen.getByTestId('session-load-source-line')).toHaveTextContent('Choose the band you used. No kilograms are needed.');
    expect(screen.getAllByLabelText(/^Band (Light|Heavy)$/)).toHaveLength(2);
    fireEvent.press(screen.getByLabelText('Band Heavy'));
    fireEvent.press(screen.getByLabelText('Log set 1 for Band Row'));
    expect(mockState.logSet).toHaveBeenCalledTimes(1);
    const call = mockState.logSet.mock.calls[0];
    expect(call[2]).toBe(0);
    expect(call[7]).toEqual({ bandLevel: 2 });
  });

  test('a movement that takes a load and a band keeps the Load kg field', () => {
    mockState = state({
      movements: [movement(1, 'Pallof Press', { supportedPrefixes: ['Cable', 'Banded'] }), movement(2, 'Later movement')],
      bandLadder: [],
    });
    render(<SessionScreen />);
    expect(screen.getByTestId('session-load-input')).toBeOnTheScreen();
    expect(screen.getByTestId('session-load-label')).toHaveTextContent('LOAD KG');
    expect(screen.queryByText(/No bands named yet/)).toBeNull();
    expect(screen.queryByText(/No kilograms are needed/)).toBeNull();
  });
});

test('idle state has one focused start action', () => {
  mockState = state({ session: null, sessionPlan: [], activeSessionPlanSlotId: null, runner: null, sessionMode: null });
  render(<SessionScreen />);
  expect(screen.getByLabelText('Start a new workout session')).toBeOnTheScreen();
});

// Android audit 2026-12-22, finding F-04: ending an empty extra session leaves the
// athlete here. On a day whose planned session was stopped, a plain start would
// open a self-directed session; only Today's confirmed extra session may do that.
test('idle on a day whose planned session was stopped says it is closed and offers no start', () => {
  const idle = { session: null, sessionPlan: [], activeSessionPlanSlotId: null, runner: null, sessionMode: null };
  const planned = (completionStatus) => ({
    today: '2026-12-24', block: { blockId: 1 }, hasArchivedBlock: false,
    todayPlan: { plannedSessionId: 1, focus: 'lower', phase: 'accumulation', slots: [{}] },
    blockSessions: [{ plannedSessionId: 1, weekIndex: 1, dayIndex: 4, focus: 'lower', phase: 'accumulation', sessionDate: '2026-12-24', slotCount: 1, completionStatus }],
  });
  mockState = state({ ...idle, ...planned('halted') });
  const view = render(<SessionScreen />);
  expect(screen.getByText('Lower — stopped')).toBeOnTheScreen();
  expect(screen.getByText("You stopped today's session safely. That planned session is closed for today.")).toBeOnTheScreen();
  expect(screen.queryByText('Ready when you are.')).toBeNull();
  expect(screen.queryByLabelText('Start a new workout session')).toBeNull();
  expect(screen.getByTestId('session-close-button')).toBeOnTheScreen();
  view.unmount();
  // Not yet started: the start stays.
  mockState = state({ ...idle, ...planned(null) });
  render(<SessionScreen />);
  expect(screen.getByLabelText('Start a new workout session')).toBeOnTheScreen();
});

// #181: a report-driven stop says "stopped"; a manual stop keeps "paused".
test.each([
  ['manual', 'Session paused'],
  ['niggle', 'Session stopped'],
  ['pain', 'Session stopped'],
])('a %s halt is titled %s', (haltReason, title) => {
  mockState = state({ runner: runner({ phase: 'halted', haltReason }), lastTriage: null });
  render(<SessionScreen />);
  expect(screen.getByText(title)).toBeOnTheScreen();
});

// #187: after a report-driven Stop the start prompt says why nothing starts.
test('idle after a Stop report says the athlete stopped today\'s session after a report', () => {
  const { SESSION_REPORT_STOP_ENTRY } = jest.requireActual('../../src/state/sessionReportStop');
  mockState = state({
    session: null, sessionPlan: [], activeSessionPlanSlotId: null, runner: null, sessionMode: null,
    lastTriage: { kind: 'matched', directive: {
      halt: true, followUp: null, similarity: 1, matchedCue: SESSION_REPORT_STOP_ENTRY.text,
      vector: { load_modifier: 0, set_modifier: -3, rpe_cap: 0, coaching_cue: SESSION_REPORT_STOP_ENTRY.cue },
    } },
  });
  render(<SessionScreen />);
  expect(screen.getByText('Training is stopped for today.')).toBeOnTheScreen();
  expect(screen.getByText("You stopped today's session after a report.")).toBeOnTheScreen();
  expect(screen.queryByLabelText('Start a new workout session')).toBeNull();
});

test('neutral swap mid-session after an earlier set delegates to openNeutralSwap without touching Avoid or legacy substitution', () => {
  // After completing one set, tapping Swap exercise should open the neutral
  // swap sheet through openNeutralSwap without triggering Avoid (-1) or discomfort openSubstitution.
  // The runner state has 1 completed set for slot 1 to simulate a mid-session offer.
  mockState = state({
    runner: runner({ slotSetCounts: [1, 0], loggedSets: 1, setIndex: 2 }),
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [{ set_id: 1, movement_id: 1, movement_name: 'First movement', set_index: 1, reps: 5, load_kg: 0, rpe: 8, tonnage_kg: 0, session_plan_slot_id: 1, timeS: null, bandLevel: null }],
    },
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Swap exercise: First movement'));
  expect(mockState.openNeutralSwap).toHaveBeenCalledWith(1);
  // Must NOT touch Avoid or discomfort paths
  expect(mockState.runnerThumbsDown).not.toHaveBeenCalled();
  expect(mockState.setMovementPreference).not.toHaveBeenCalled();
  expect(mockState.openSubstitution).not.toHaveBeenCalled();
});

test('session complete phase shows a summary with no active slot controls', () => {
  mockState = state({
    runner: runner({
      phase: 'complete',
      slotIndex: 1,
      setIndex: 0,
      loggedSets: 3,
      slotSetCounts: [2, 1],
    }),
  });
  render(<SessionScreen />);
  // No "log set" action should be present
  expect(screen.queryByLabelText('Log set 1 for First movement')).toBeNull();
  // A session-complete finish action must be visible
  expect(screen.getByLabelText('Finish completed session')).toBeOnTheScreen();
});

test('beginner never renders more than three cues even when the movement detail has more', () => {
  // The 3-cue rendering limit is a Phase 17 plan law for Beginners.
  // If the movement detail supplies more than 3 cue lines, only 3 may appear.
  const fourCueMovement = movement(1, 'First movement', {
    cues: 'Cue one\nCue two\nCue three\nCue four',
    difficulty: 'Beginner',
  });
  mockState = state({ movements: [fourCueMovement, movement(2, 'Later movement')] });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('How and why, collapsed'));
  // Three cues visible is the maximum
  expect(screen.getByText('• Cue one')).toBeOnTheScreen();
  expect(screen.getByText('• Cue two')).toBeOnTheScreen();
  expect(screen.getByText('• Cue three')).toBeOnTheScreen();
  // The fourth cue must never appear for a Beginner
  expect(screen.queryByText('• Cue four')).not.toBeOnTheScreen();
});

test('relaunch recovery: a runner in resting phase displays correct next-set preview on cold mount', () => {
  // When the app relaunches mid-rest, the SessionScreen must reconstruct the
  // exact runner state from the serialized checkpoint and immediately show the
  // correct "next set" preview without requiring any user action.
  mockState = state({
    runner: runner({
      phase: 'resting',
      setIndex: 2,
      restSecondsTarget: 120,
      restStartedAtMs: Date.now() - 30000,
      restRpe: 8,
      slotSetCounts: [2, 0],
      loggedSets: 2,
    }),
  });
  render(<SessionScreen />);
  // Must show rest UI immediately
  expect(screen.getByText('REST')).toBeOnTheScreen();
  // Must correctly compute next-up from the serialized state
  expect(screen.getByText('Next up: First movement · set 3 of 3')).toBeOnTheScreen();
  // The skip action must remain available (rest timer can still be skipped)
  expect(screen.getByLabelText('Ready now, skip the rest timer')).toBeOnTheScreen();
});

test('post-session Outcome view displays correct copy for all mappings (beginner & non-beginner) and formats date correctly', () => {
  // Test beginner mappings
  const testTimestamp = new Date('2026-07-21T12:00:00Z').getTime(); // Tuesday, 21 July

  const beginnerOutcomes = [
    { kind: 'followed_plan', expected: "You followed today's plan. Recover well." },
    { kind: 'adapted_session', expected: "Session adapted." },
    { kind: 'stopped_safely', expected: "Stopping was the right call. Recovery is part of the plan." },
    { kind: 'session_recorded', expected: "Your session is saved." },
  ];

  for (const { kind, expected } of beginnerOutcomes) {
    const loadSessionOutcome = jest.fn(() => ({
      outcomeKind: kind,
      finalizedAtMs: testTimestamp,
    }));
    mockState = state({
      session: null,
      lastEndedSessionId: 42,
      profile: { training_age: 'beginner', equipment_inventory: [], session_duration_cap_min: 60 },
      loadSessionOutcome,
    });

    const { unmount } = render(<SessionScreen />);
    expect(screen.getByText(expected)).toBeOnTheScreen();
    expect(screen.getByText(`Session saved · ${formatAthleteDate(testTimestamp)}`)).toBeOnTheScreen();
    unmount();
  }

  // Test non-beginner mappings
  const nonBeginnerOutcomes = [
    { kind: 'followed_plan', expected: "Plan followed." },
    { kind: 'adapted_session', expected: "Session adapted." },
    { kind: 'stopped_safely', expected: "Session stopped." },
    { kind: 'session_recorded', expected: "Session recorded." },
  ];

  for (const { kind, expected } of nonBeginnerOutcomes) {
    const loadSessionOutcome = jest.fn(() => ({
      outcomeKind: kind,
      finalizedAtMs: testTimestamp,
    }));
    mockState = state({
      session: null,
      lastEndedSessionId: 42,
      profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
      loadSessionOutcome,
    });

    const { unmount } = render(<SessionScreen />);
    expect(screen.getByText(expected)).toBeOnTheScreen();
    unmount();
  }

  // Test fallback/neutral mapping (S3: when db returns null)
  mockState = state({
    session: null,
    lastEndedSessionId: 42,
    profile: { training_age: 'beginner', equipment_inventory: [], session_duration_cap_min: 60 },
    loadSessionOutcome: jest.fn(() => null),
  });

  const { unmount } = render(<SessionScreen />);
  expect(screen.getByText("Your session is saved.")).toBeOnTheScreen();
  expect(screen.getByText('Session saved')).toBeOnTheScreen();
  
  // Test dismissing the outcome screen (S2)
  expect(screen.getByLabelText("Back to Today")).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText("Back to Today"));
  expect(mockState.dismissOutcome).toHaveBeenCalled();
  unmount();
});

// --- P1-2: grid/range validation tests ---------------------------------------
// Owner ruling 2026-11-03 (PR #194, commit b4fe6b42; Entry 0300; issue #297):
// the logging grid is 0.5 kg, so the
// off-grid examples are now 1.3 and 61.2 (1 and 61 are loggable).
test('off-grid load 1.3 shows validation, disables Log set, and never calls logSet', () => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '1.3');
  expect(screen.getByTestId('session-load-validation')).toBeOnTheScreen();
  expect(screen.getByLabelText('Log set 1 for First movement, unavailable — enter a load first')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement/));
  expect(mockState.logSet).not.toHaveBeenCalled();
});

test('off-grid load 61.2 shows validation and never calls logSet', () => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '61.2');
  expect(screen.getByTestId('session-load-validation')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement/));
  expect(mockState.logSet).not.toHaveBeenCalled();
});

// Issue #233: the logging grid is 0.25 kg, for 1.25 kg change plates.
test('off-grid load 22.1 shows the 0.25 kg validation and never calls logSet', () => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '22.1');
  expect(screen.getByLabelText('Load validation. Enter a load from 0 to 500 in 0.25 kg steps.')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement/));
  expect(mockState.logSet).not.toHaveBeenCalled();
});

test('the load steppers still move 2.5 kg and keep a quarter-kilogram load on the grid', () => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '22.75');
  fireEvent.press(screen.getByTestId('session-load-increase'));
  expect(screen.getByTestId('session-load-input').props.value).toBe('25.25');
  fireEvent.press(screen.getByTestId('session-load-decrease'));
  fireEvent.press(screen.getByTestId('session-load-decrease'));
  expect(screen.getByTestId('session-load-input').props.value).toBe('20.25');
  expect(screen.queryByTestId('session-load-validation')).toBeNull();
});

test('out-of-range load 500.1 is rejected rather than becoming 500', () => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '500.1');
  expect(screen.getByTestId('session-load-validation')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText(/Log set 1 for First movement/));
  expect(mockState.logSet).not.toHaveBeenCalled();
});

test.each([
  ['0', 0],
  ['0.0', 0],
  ['2.5', 2.5],
  ['2,5', 2.5],
  ['60', 60],
  ['500', 500],
  // Owner ruling 2026-11-03 (PR #194, commit b4fe6b42; Entry 0300; issue #297): dumbbell and kettlebell sizes.
  ['12', 12],
  ['16', 16],
  ['24', 24],
  ['12,5', 12.5],
  ['1', 1],
  // Issue #233: 1.25 kg change plates.
  ['22.75', 22.75],
  ['251.25', 251.25],
  ['22,25', 22.25],
])('valid grid value %s is loggable and reaches logSet unchanged', (value, expected) => {
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), value);
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, expected, null, undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

// --- Sol P2-02: direct-entry syntax boundary matrix ---------------------------
test.each(['-2.5', '-0', '0x1F', 'NaN', 'Infinity', '1e2', '2.5.5'])(
  'non-decimal draft %s shows validation, retains the draft, and never calls logSet',
  (raw) => {
    render(<SessionScreen />);
    fireEvent.changeText(screen.getByTestId('session-load-input'), raw);
    expect(screen.getByTestId('session-load-validation')).toBeOnTheScreen();
    expect(screen.getByTestId('session-load-input').props.value).toBe(raw);
    expect(screen.getByLabelText('Log set 1 for First movement, unavailable — enter a load first')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText(/Log set 1 for First movement/));
    expect(mockState.logSet).not.toHaveBeenCalled();
  },
);

// --- Sol P2-01 falsifier: the adapter passes the persisted preference through -
test('beginner fixture with persisted manual preference reaches the real resolver unnormalized', () => {
  const fixture = () => state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
  });
  mockState = fixture();
  mockState.loadPreference = 'manual';
  mockState.loadPreferenceExplicit = true;
  const first = render(<SessionScreen />);
  const manualInputs = resolveLoadSelectionSpy.mock.calls.map(([input]) => input);
  expect(manualInputs.length).toBeGreaterThan(0);
  expect(manualInputs.every((i) => i.trainingAge === 'beginner' && i.preference === 'manual')).toBe(true);
  const manualValue = screen.getByTestId('session-load-input').props.value;
  const manualSource = screen.getByTestId('session-load-source-line').props.children;
  first.unmount();
  const priorCallCount = resolveLoadSelectionSpy.mock.calls.length;
  mockState = fixture();
  render(<SessionScreen />);
  const autoInputs = resolveLoadSelectionSpy.mock.calls.slice(priorCallCount).map(([input]) => input);
  expect(autoInputs.length).toBeGreaterThan(0);
  expect(autoInputs.every((i) => i.preference === 'auto')).toBe(true);
  // Beginner authority lives in the resolver: identical output either way.
  expect(screen.getByTestId('session-load-input').props.value).toBe(manualValue);
  expect(screen.getByTestId('session-load-source-line').props.children).toBe(manualSource);
});

// Issue #218: the first-time hint follows the slot's reps and effort.
test('the first-time hint reflects the slot: 10 reps at effort 7 aims for about 13', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    sessionPlan: [slot(1, 1, 10, { targetRpe: 7 }), slot(2, 2, 8)],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  expect(screen.getByText('First time on this one — choose a weight you could lift about 13 times, so you finish 10 reps with about 3 left.')).toBeOnTheScreen();
});

// Issue #218: a dumbbell load is per dumbbell, as typed; nothing multiplies it.
test('a dumbbell movement labels the load per dumbbell and logs the number as typed', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['DB'] }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-label').props.children).toBe('LOAD KG PER DUMBBELL');
  expect(screen.getByTestId('session-load-input').props.accessibilityLabel).toMatch(/^Load in kilograms per dumbbell\./);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '22.5');
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet.mock.calls[0][2]).toBe(22.5);
});

// Review (PR 292): the first listed implement is only dropdown order. The
// label follows the athlete's declared implement, or the sole one.
test('per dumbbell follows the declared implement, not the first listed one', () => {
  const withPrefixes = (supportedPrefixes, loadIntents) => state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes }),
      movement(2, 'Later movement'),
    ],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    ...(loadIntents === undefined ? {} : { loadIntents }),
  });
  const label = () => screen.getByTestId('session-load-label').props.children;

  mockState = withPrefixes(['DB', 'KB']);
  let view = render(<SessionScreen />);
  expect(label()).toBe('LOAD KG');
  view.unmount();

  mockState = withPrefixes(['DB', 'BB'], { 1: 'BB' });
  view = render(<SessionScreen />);
  expect(label()).toBe('LOAD KG');
  view.unmount();

  mockState = withPrefixes(['BB', 'DB'], { 1: 'DB' });
  view = render(<SessionScreen />);
  expect(label()).toBe('LOAD KG PER DUMBBELL');
  expect(screen.getByTestId('session-load-input').props.accessibilityLabel).toMatch(/^Load in kilograms per dumbbell\./);
  view.unmount();
});

// --- P2-2: unknown implement fails toward blank ------------------------------
test('unknown implement (empty supportedPrefixes) is treated as external load', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', { supportedPrefixes: [] }),
      movement(2, 'Later movement'),
    ],
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-label').props.children).toBe('LOAD KG');
  expect(screen.getByTestId('session-load-input').props.value).toBe('');
  expect(screen.getByLabelText('Log set 1 for First movement, unavailable — enter a load first')).toBeOnTheScreen();
});

// --- P2-4: stable target RPE for provenance ----------------------------------
test('nullable target RPE uses the same fallback for display and initialization', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
    sessionPlan: [slot(1, 1, 5, { targetRpe: null })],
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('80.0');
  expect(screen.getByText('Based on your 100.0 kg 1RM')).toBeOnTheScreen();
  const initialResolverInputs = resolveLoadSelectionSpy.mock.calls.map(([input]) => input);
  expect(initialResolverInputs.length).toBeGreaterThanOrEqual(2);
  expect(initialResolverInputs.every((input) => input.targetRpe === 8)).toBe(true);
  expect(new Set(initialResolverInputs.map((input) => JSON.stringify(input))).size).toBe(1);

  const sourceBefore = screen.getByTestId('session-load-source-line').props.children;
  const draftBefore = screen.getByTestId('session-load-input').props.value;
  fireEvent.press(screen.getByText(/Enter Effort directly/i));
  fireEvent.press(screen.getByLabelText('Increase Effort'));
  expect(screen.getByTestId('session-load-source-line').props.children).toBe(sourceBefore);
  expect(screen.getByTestId('session-load-input').props.value).toBe(draftBefore);
  expect(resolveLoadSelectionSpy.mock.calls.every(([input]) => input.targetRpe === 8)).toBe(true);
});

// --- P2-1: invalid APRE regression via real resolver -------------------------
test('negative APRE override falls through exactly as production does', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: -5 })],
  });
  render(<SessionScreen />);
  // Invalid APRE falls through to 1RM derivation (real resolver behavior)
  expect(screen.getByTestId('session-load-input').props.value).toBe('80.0');
  expect(screen.getByText('Based on your 100.0 kg 1RM')).toBeOnTheScreen();
});

test('NaN APRE override falls through to 1RM derivation', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: NaN })],
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('80.0');
  expect(screen.getByText('Based on your 100.0 kg 1RM')).toBeOnTheScreen();
});

test('infinite APRE override falls through to 1RM derivation', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [
      movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }),
      movement(2, 'Later movement'),
    ],
    oneRepMaxes: { 1: 100 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: Infinity })],
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('80.0');
  expect(screen.getByText('Based on your 100.0 kg 1RM')).toBeOnTheScreen();
});

// --- D1-A: bodyweight 1RM carve-out ------------------------------------------
test('D1-A: bodyweight + 1RM only in auto mode does not derive (seeded identity zero)', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    oneRepMaxes: { 1: 100 },
  });
  render(<SessionScreen />);
  // Bodyweight movement with 1RM: must NOT derive — identity zero
  expect(screen.getByTestId('session-load-input').props.value).toBe('0.0');
  expect(screen.getByText('0 kg means bodyweight only. Add weight when you need it.')).toBeOnTheScreen();
});

test('D1-A: bodyweight + valid APRE in auto mode derives (absolute prescription)', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    oneRepMaxes: { 1: 100 },
    sessionPlan: [slot(1, 1, 5, { overrideLoadKg: 10 })],
  });
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe('10.0');
  expect(screen.getByText('Prescribed 10.0 kg added load')).toBeOnTheScreen();
});

// --- P1-1: a mid-session niggle must not blank the whole active session ------
// Counterexample from the movement-access audit. The session-wide early
// blocker used to fire on ANY non-available verdict, so the moment an
// intermediate athlete reported a knee niggle at their triage minimum the
// squat slot went safety-excluded and the entire session was replaced by the
// tier-review screen — destroying the substitution sheet that the same report
// had just opened. The blocker is tier-only now; safety stays a per-slot gate.
//
// Fixtures are deliberately narrow so only the safety law can move: no
// required equipment, no capability edges, no attestations, no prior
// experience. Tier is satisfied for every movement at the intermediate ceiling.
const realVerdictsFor = (context) => {
  const { movements, profile, niggles } = mockState;
  const triageMin = EXPERIENCE_SEVERITY[profile.training_age].triageMin;
  const injured = new Set(
    (niggles ?? [])
      .filter((niggle) => niggle.severity >= triageMin)
      .map((niggle) => niggle.region.trim().toLowerCase())
      .filter((region) => ACTUAL_JOINTS.includes(region)),
  );
  const safetyExcludedMovementIds = new Set(
    movements
      .filter((item) => (PATTERN_JOINTS[item.pattern] ?? []).some((joint) => injured.has(joint)))
      .map((item) => item.movement_id),
  );
  return actualResolveMovementAvailability({
    movements: movements.map((item) => ({
      movementId: item.movement_id,
      difficulty: item.difficulty,
      beginnerOk: item.beginnerOk,
      sportTracking: item.sportTracking,
      requiredEquipment: item.required,
    })),
    edges: [],
    evidence: [],
    attestedEdgeKeys: new Set(),
    priorExperienceMovementIds: new Set(),
    trainingAge: profile.training_age,
    accessContext: context,
    equipment: new Set(profile.equipment_inventory),
    safetyExcludedMovementIds,
  });
};

const niggleCounterexampleState = () => state({
  profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
  movements: [
    movement(1, 'Front Squat', { pattern: 'squat', difficulty: 'Intermediate', beginnerOk: false }),
    movement(2, 'Later movement'),
    movement(3, 'Goblet Squat', { pattern: 'squat', difficulty: 'Beginner' }),
    movement(4, 'Hip Thrust', { pattern: 'hinge', difficulty: 'Beginner' }),
  ],
  runner: runner({
    slots: [
      { sessionPlanSlotId: 1, movementId: 1, movementName: 'Front Squat', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
      { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
    ],
  }),
  getMovementAvailabilityVerdicts: realVerdictsFor,
});

// #183: one region tap saved a Mild report the athlete never chose.
test('no severity is preselected and Save waits for a region and a severity', () => {
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Report discomfort'));
  for (const label of ['Mild discomfort, 4 of 10', 'Moderate discomfort, 6 of 10', 'Stop discomfort, 8 of 10']) {
    expect(screen.getByLabelText(label).props.accessibilityState?.selected).toBeFalsy();
  }
  const save = () => screen.getByLabelText('Save discomfort report');
  expect(save().props.accessibilityState?.disabled).toBe(true);
  fireEvent.press(screen.getByLabelText('knee'));
  expect(save().props.accessibilityState?.disabled).toBe(true);
  fireEvent.press(save());
  expect(mockState.reportNiggle).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Moderate discomfort, 6 of 10'));
  expect(save().props.accessibilityState?.disabled).toBe(false);
  fireEvent.press(save());
  expect(mockState.reportNiggle).toHaveBeenCalledWith('knee', 6);
});

test('regions are capitalised on screen and saved under their stored keys', () => {
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('Report discomfort'));
  expect(screen.getByText('Knee')).toBeOnTheScreen();
  expect(screen.getByText('Shoulder')).toBeOnTheScreen();
  expect(screen.queryByText('knee')).toBeNull();
  expect(screen.queryByText(/^other$/i)).toBeNull();
  fireEvent.press(screen.getByLabelText('shoulder'));
  fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
  fireEvent.press(screen.getByLabelText('Save discomfort report'));
  expect(mockState.reportNiggle).toHaveBeenCalledWith('shoulder', 4);
});

test('a discomfort report that fails to save keeps the form open and does not say it was saved', () => {
  mockState = niggleCounterexampleState();
  mockState.reportNiggle = jest.fn(() => false);
  render(<SessionScreen />);

  fireEvent.press(screen.getByLabelText('Report discomfort'));
  fireEvent.press(screen.getByLabelText('knee'));
  fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
  fireEvent.press(screen.getByLabelText('Save discomfort report'));

  expect(mockState.reportNiggle).toHaveBeenCalledWith('knee', 4);
  expect(screen.queryByText('Report saved with this session.')).toBeNull();
  expect(screen.getByLabelText('Save discomfort report')).toBeOnTheScreen();
});

test('a non-halting knee niggle keeps the session and opens substitution instead of blanking it', () => {
  mockState = niggleCounterexampleState();
  const view = render(<SessionScreen />);

  // Baseline: nothing is blocked before the report.
  expect(screen.getByText('Front Squat')).toBeOnTheScreen();
  expect(screen.getByLabelText('Log set 1 for Front Squat')).toBeOnTheScreen();

  // Report knee discomfort at the intermediate triage minimum (Mild, 4).
  fireEvent.press(screen.getByLabelText('Report discomfort'));
  fireEvent.press(screen.getByLabelText('knee'));
  fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
  expect(EXPERIENCE_SEVERITY.intermediate.triageMin).toBe(4);
  fireEvent.press(screen.getByLabelText('Save discomfort report'));
  expect(mockState.reportNiggle).toHaveBeenCalledWith('knee', 4);

  // What the store does next: records the niggle (below the intermediate halt
  // minimum of 8) and opens the substitution sheet for the current movement.
  mockState.niggles = [{ region: 'knee', severity: 4 }];
  mockState.substitution = {
    targetId: 1,
    result: {
      haltAdvised: false,
      layer1Regression: {
        options: [
          { movement_id: 3, name: 'Goblet Squat', rationale: 'Same pattern, lighter load.' },
          { movement_id: 4, name: 'Hip Thrust', rationale: 'Loads the hip without the knee.' },
        ],
      },
      layer2DaySwap: { options: [] },
    },
  };
  view.rerender(<SessionScreen />);

  // The session is still there and the substitution sheet rendered.
  expect(screen.queryByText('This plan needs Coach review.')).toBeNull();
  expect(screen.queryByLabelText('Finish the blocked session')).toBeNull();
  expect(screen.getByText('Front Squat')).toBeOnTheScreen();
  expect(screen.getByText('0 of 2 exercises complete')).toBeOnTheScreen();
  expect(screen.getByText('Choose an alternative')).toBeOnTheScreen();

  // The unsafe movement is still blocked from execution.
  const logSetButton = screen.getByLabelText(/^Log set 1 for Front Squat, unavailable — Teaching only/);
  expect(logSetButton.props.accessibilityState.disabled).toBe(true);
  expect(screen.getByTestId('session-slot-blocked')).toBeOnTheScreen();
  fireEvent.press(logSetButton);
  expect(mockState.logSet).not.toHaveBeenCalled();

  // ...and from substitution selection: the knee-loading alternative cannot be
  // chosen, while the alternative that spares the knee can.
  const unsafeOption = screen.getByLabelText('Use Goblet Squat instead');
  expect(unsafeOption.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(unsafeOption);
  expect(mockState.applyRegression).not.toHaveBeenCalled();

  const safeOption = screen.getByLabelText('Use Hip Thrust instead');
  expect(safeOption.props.accessibilityState.disabled).toBe(false);
  fireEvent.press(safeOption);
  expect(mockState.applyRegression).toHaveBeenCalledWith(1, 4);
});

test('equipment, capability and attestation gaps also stay per-slot instead of blanking the session', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [
      // Barbell is absent from the inventory: equipment alone must not blank
      // the session the way a tier violation does.
      movement(1, 'First movement', { required: ['barbell'] }),
      movement(2, 'Later movement'),
    ],
    getMovementAvailabilityVerdicts: realVerdictsFor,
  });
  render(<SessionScreen />);

  expect(screen.queryByText('This plan needs Coach review.')).toBeNull();
  expect(screen.getByText('First movement')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Log set 1 for First movement, unavailable — Teaching only/)
    .props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByLabelText(/^Log set 1 for First movement, unavailable/));
  expect(mockState.logSet).not.toHaveBeenCalled();
});

test('an above-tier movement still blanks the session, and the copy matches that predicate', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    movements: [movement(1, 'First movement'), movement(2, 'Advanced movement', { difficulty: 'Advanced', beginnerOk: false })],
    getMovementAvailabilityVerdicts: realVerdictsFor,
  });
  render(<SessionScreen />);

  expect(screen.getByText('This plan needs Coach review.')).toBeOnTheScreen();
  expect(screen.getByText(
    'A planned movement sits above this athlete’s difficulty tier, or its tier could not be confirmed, so the session was blocked before it could be shown.',
  )).toBeOnTheScreen();
  expect(screen.queryByText('Advanced movement')).toBeNull();
});

test('a planned movement missing from the library fails the tier check closed', () => {
  mockState = state({
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    sessionPlan: [slot(1, 1), slot(2, 999, 8)],
    getMovementAvailabilityVerdicts: realVerdictsFor,
  });
  render(<SessionScreen />);

  expect(screen.getByText('This plan needs Coach review.')).toBeOnTheScreen();
  expect(screen.queryByText('First movement')).toBeNull();
});

// ---------------------------------------------------------------------------
// R4 (post-PR #19): the effort explanation must be truthful about both the
// full 1-10 effort scale and the ratified 5-10 direct working-set entry. The
// control itself is unchanged: optional, 5.0-10.0 in 0.5 steps, unanchored,
// and unanswered stays null.
// ---------------------------------------------------------------------------
test('R4 explains the 1-10 effort scale truthfully and keeps direct working-set entry optional and bounded to 5-10', () => {
  render(<SessionScreen />);
  expect(screen.getByTestId('effort-scale-explanation').props.children).toBe('How hard did that feel? The full effort scale runs from 1 (very easy) to 10 (your hardest effort). Direct working-set entry runs from 5 to 10.');

  fireEvent.press(screen.getByRole('button', { name: 'Enter Effort directly' }));
  expect(screen.getByLabelText('Effort —')).toBeOnTheScreen();
  expect(screen.getAllByRole('button', { name: /^Effort \d+\.\d$/ }).map((node) => node.props.accessibilityLabel)).toEqual([
    'Effort 5.0', 'Effort 5.5', 'Effort 6.0', 'Effort 6.5', 'Effort 7.0', 'Effort 7.5',
    'Effort 8.0', 'Effort 8.5', 'Effort 9.0', 'Effort 9.5', 'Effort 10.0',
  ]);

  for (let press = 0; press < 12; press += 1) fireEvent.press(screen.getByLabelText('Decrease Effort'));
  expect(screen.getAllByLabelText('Effort 5.0')).toHaveLength(2);
  for (let press = 0; press < 12; press += 1) fireEvent.press(screen.getByLabelText('Increase Effort'));
  expect(screen.getAllByLabelText('Effort 10.0')).toHaveLength(2);

  fireEvent.press(screen.getByRole('button', { name: 'Effort 10.0' }));
  expect(screen.getByLabelText('Effort —')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(mockState.logSet).toHaveBeenCalledWith(
    1, 5, 0, null,
    undefined, undefined, undefined, undefined, 1,
    expect.any(Object),
  );
});

// ---------------------------------------------------------------------------
// R5 (2026-09-15 tier-neutral rest ruling): when no runner owns the timer, the
// local rest fallback uses the runner's RPE bands and ignores training tier.
// ---------------------------------------------------------------------------
test('R5 local rest fallback is identical for every tier and equals the runner rest for the same answer', () => {
  const answers = [
    ['0 clean reps left', 10], ['1 clean rep left', 9], ['2 clean reps left', 8],
    ['3 clean reps left', 7], ['4+ clean reps left', 6], [null, null],
  ];
  const observed = new Map();
  for (const tier of ['beginner', 'intermediate', 'advanced', 'elite']) {
    for (const [answer, rpe] of answers) {
      // A loaded set (issue #209 gives bodyweight sets their own rest, below).
      mockState = state({
        runner: null,
        movements: [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement')],
        profile: { training_age: tier, equipment_inventory: [], session_duration_cap_min: 60 },
      });
      const view = render(<SessionScreen />);
      fireEvent.changeText(screen.getByTestId('session-load-input'), '60');
      if (answer !== null) fireEvent.press(screen.getByLabelText(answer));
      fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
      expect(mockState.logSet.mock.calls[0][3]).toBe(rpe);
      const seconds = screen.UNSAFE_getByType(RestTimerCard).props.totalSeconds;
      expect(seconds).toBe(runnerRestSecondsFor({ targetRpe: 8 }, 'intermediate', rpe));
      observed.set(answer, [...(observed.get(answer) ?? []), seconds]);
      view.unmount();
    }
  }
  expect([...observed.values()].map((values) => new Set(values).size)).toEqual([1, 1, 1, 1, 1, 1]);
  expect([...observed.values()].map((values) => values[0])).toEqual([240, 240, 180, 120, 90, 180]);
}, 60000);

// Issue #209: with no runner, a 0 kg set on a bodyweight movement rests 60 s
// below RPE 8 and 90 s at 8 or above, for every tier, equal to the runner.
test('local rest after a bodyweight set is 60 or 90 seconds for every tier; added load keeps the RPE bands', () => {
  const answers = [['0 clean reps left', 10, 90], ['2 clean reps left', 8, 90], ['3 clean reps left', 7, 60], ['4+ clean reps left', 6, 60]];
  for (const tier of ['beginner', 'intermediate', 'advanced', 'elite']) {
    for (const [answer, rpe, expected] of answers) {
      mockState = state({ runner: null, profile: { training_age: tier, equipment_inventory: [], session_duration_cap_min: 60 } });
      const view = render(<SessionScreen />);
      fireEvent.press(screen.getByLabelText(answer));
      fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
      expect(mockState.logSet.mock.calls[0][2]).toBe(0);
      const seconds = screen.UNSAFE_getByType(RestTimerCard).props.totalSeconds;
      expect(seconds).toBe(expected);
      expect(seconds).toBe(runnerRestSecondsFor({ targetRpe: 8 }, 'intermediate', rpe, true));
      view.unmount();
    }
  }
  mockState = state({ runner: null });
  render(<SessionScreen />);
  fireEvent.changeText(screen.getByTestId('session-load-input'), '10');
  fireEvent.press(screen.getByLabelText('3 clean reps left'));
  fireEvent.press(screen.getByLabelText('Log set 1 for First movement'));
  expect(screen.UNSAFE_getByType(RestTimerCard).props.totalSeconds).toBe(120);
  expect(screen.getByTestId('session-rest-between')).toHaveTextContent('Rest between sets: 2:00');
}, 60000);

test('a skipped slot with one logged set shows the skipped meta line, CompletedMetrics, and skipped accessibility label', () => {
  mockState = state({
    movements: [
      movement(1, 'Narrow Stance Squats', { supportedPrefixes: ['Banded'] }),
      movement(2, 'Later movement'),
    ],
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [{
        set_id: 77,
        movement_id: 1,
        movement_name: 'Narrow Stance Squats',
        set_index: 1,
        reps: 7,
        load_kg: 60,
        rpe: 8,
        tonnage_kg: 420,
        session_plan_slot_id: 1,
        timeS: 30,
        bandLevel: 1,
      }],
    },
    sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      slotSetCounts: [1, 0],
      loggedSets: 1,
      skippedSessionPlanSlotIds: [1],
    }),
    bandLadder: [{ level: 1, label: 'Light' }, { level: 2, label: 'Heavy' }],
  });

  render(<SessionScreen />);

  expect(screen.getByText('–')).toBeOnTheScreen();
  expect(screen.getByText('Skipped · 1 of 4 sets logged')).toBeOnTheScreen();
  const skippedRow = screen.getByLabelText('Narrow Stance Squats, skipped, 1 of 4 sets logged');
  expect(skippedRow).toBeOnTheScreen();
  expect(skippedRow.props.accessibilityRole).toBe('text');
  expect(screen.queryByLabelText(/Narrow Stance Squats, upcoming,/)).toBeNull();

  fireEvent.press(screen.getByLabelText('Review logged details, collapsed'));
  fireEvent.press(screen.getByLabelText('Decrease logged duration for set 1'));
  expect(mockState.editSet).toHaveBeenCalledWith(77, 7, 60, 8, { timeS: 25 });
});

test('a skipped slot with no logged sets shows the no-sets-logged copy and accessibility label', () => {
  mockState = state({
    movements: [
      movement(1, 'Narrow Stance Squats'),
      movement(2, 'Later movement'),
    ],
    sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      slotSetCounts: [0, 0],
      loggedSets: 0,
      skippedSessionPlanSlotIds: [1],
    }),
  });

  render(<SessionScreen />);

  expect(screen.getByText('Skipped · no sets logged')).toBeOnTheScreen();
  const skippedRow = screen.getByLabelText('Narrow Stance Squats, skipped, no sets logged');
  expect(skippedRow).toBeOnTheScreen();
  expect(skippedRow.props.accessibilityRole).toBe('text');
  expect(screen.queryByLabelText(/Narrow Stance Squats, upcoming,/)).toBeNull();
  expect(screen.queryByLabelText(/Review logged details/)).toBeNull();
});

test('the header appends the skipped count when slots are skipped and leaves the text unchanged when none are skipped', () => {
  const fourSlotPlan = [
    slot(1, 1, 7, { plannedSets: 4 }),
    slot(2, 2, 8),
    slot(3, 1, 5),
    slot(4, 2, 8),
  ];
  const fourRunnerSlots = [
    { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
    { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
    { sessionPlanSlotId: 3, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
    { sessionPlanSlotId: 4, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
  ];

  mockState = state({
    sessionPlan: fourSlotPlan,
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: fourRunnerSlots,
      slotIndex: 1,
      slotSetCounts: [1, 0, 0, 0],
      loggedSets: 1,
      skippedSessionPlanSlotIds: [1],
    }),
  });
  const view = render(<SessionScreen />);
  expect(screen.getByText('0 of 4 exercises complete · 1 skipped')).toBeOnTheScreen();

  mockState.runner = runner({
    slots: fourRunnerSlots,
    slotIndex: 0,
    slotSetCounts: [0, 0, 0, 0],
    loggedSets: 0,
    skippedSessionPlanSlotIds: [],
  });
  mockState.activeSessionPlanSlotId = 1;
  view.rerender(<SessionScreen />);
  expect(screen.getByText('0 of 4 exercises complete')).toBeOnTheScreen();
  expect(screen.queryByText(/skipped/i)).toBeNull();
});

test('a runner that is complete because its last slot was skipped shows Session complete and the skipped meta line, while a complete session with no skips has no exercises complete text', () => {
  const completedFirstSlotSets = Array.from({ length: 3 }, (_, index) => ({
    set_id: index + 1,
    movement_id: 1,
    movement_name: 'First movement',
    set_index: index + 1,
    reps: 5,
    load_kg: 0,
    rpe: 8,
    tonnage_kg: 0,
    session_plan_slot_id: 1,
    timeS: null,
    bandLevel: null,
  }));

  mockState = state({
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: completedFirstSlotSets,
    },
    runner: runner({
      phase: 'complete',
      slotIndex: 1,
      setIndex: 0,
      slotSetCounts: [3, 0],
      loggedSets: 3,
      skippedSessionPlanSlotIds: [2],
    }),
  });

  const view = render(<SessionScreen />);
  expect(screen.getByText('Session complete')).toBeOnTheScreen();
  expect(screen.getByText('1 of 2 exercises complete · 1 skipped')).toBeOnTheScreen();

  mockState.runner = runner({
    phase: 'complete',
    slotIndex: 1,
    setIndex: 0,
    slotSetCounts: [3, 3],
    loggedSets: 6,
    skippedSessionPlanSlotIds: [],
  });
  view.rerender(<SessionScreen />);
  expect(screen.getByText('Session complete')).toBeOnTheScreen();
  expect(screen.queryByText(/exercises complete/i)).toBeNull();
});

test('the complete card lists skipped slots in plan order when slots were skipped and omits the list when none were skipped', () => {
  mockState = state({
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [{
        set_id: 1,
        movement_id: 1,
        movement_name: 'First movement',
        set_index: 1,
        reps: 5,
        load_kg: 0,
        rpe: 8,
        tonnage_kg: 0,
        session_plan_slot_id: 1,
        timeS: null,
        bandLevel: null,
      }],
    },
    sessionPlan: [slot(1, 1, 5, { plannedSets: 4 }), slot(2, 2, 8)],
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 4, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      phase: 'complete',
      slotIndex: 1,
      setIndex: 0,
      slotSetCounts: [1, 0],
      loggedSets: 1,
      skippedSessionPlanSlotIds: [2, 1],
    }),
  });

  const view = render(<SessionScreen />);
  const skippedList = screen.getByTestId('session-complete-skipped');
  expect(skippedList).toBeOnTheScreen();
  expect(screen.getByText('Skipped: First movement · 1 of 4 sets logged')).toBeOnTheScreen();
  expect(screen.getByText('Skipped: Later movement · no sets logged')).toBeOnTheScreen();
  expect(skippedList.children.map((child) => child.props.children)).toEqual([
    'Skipped: First movement · 1 of 4 sets logged',
    'Skipped: Later movement · no sets logged',
  ]);

  mockState.runner = runner({
    phase: 'complete',
    slotIndex: 1,
    setIndex: 0,
    slotSetCounts: [3, 3],
    loggedSets: 6,
    skippedSessionPlanSlotIds: [],
  });
  view.rerender(<SessionScreen />);
  expect(screen.queryByTestId('session-complete-skipped')).toBeNull();
});

test('a skipped slot whose logged set was recorded under an earlier movement names that movement in the timeline and completion card', () => {
  mockState = state({
    movements: [
      movement(1, 'Narrow Stance Squats'),
      movement(2, 'Later movement'),
      movement(3, 'Box Squat'),
    ],
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [{
        set_id: 77,
        movement_id: 3,
        movement_name: 'Box Squat',
        set_index: 1,
        reps: 7,
        load_kg: 60,
        rpe: 8,
        tonnage_kg: 420,
        session_plan_slot_id: 1,
        timeS: null,
        bandLevel: null,
      }],
    },
    sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      slotSetCounts: [1, 0],
      loggedSets: 1,
      skippedSessionPlanSlotIds: [1],
    }),
  });

  const view = render(<SessionScreen />);

  expect(screen.getByText('Skipped · 1 of 4 sets logged as Box Squat')).toBeOnTheScreen();
  const skippedRow = screen.getByLabelText('Narrow Stance Squats, skipped, 1 of 4 sets logged as Box Squat');
  expect(skippedRow).toBeOnTheScreen();
  expect(skippedRow.props.accessibilityRole).toBe('text');

  mockState.runner = runner({
    slots: [
      { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
      { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
    ],
    phase: 'complete',
    slotIndex: 1,
    setIndex: 0,
    slotSetCounts: [1, 0],
    loggedSets: 1,
    skippedSessionPlanSlotIds: [1, 2],
  });
  view.rerender(<SessionScreen />);

  expect(screen.getByText('Skipped: Narrow Stance Squats · 1 of 4 sets logged as Box Squat')).toBeOnTheScreen();
  expect(screen.getByText('Skipped: Later movement · no sets logged')).toBeOnTheScreen();
});

test('a finished slot whose logged sets include a different movement_id shows includes with that movement name', () => {
  mockState = state({
    movements: [
      movement(1, 'Narrow Stance Squats'),
      movement(2, 'Later movement'),
      movement(3, 'Box Squat'),
    ],
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [
        {
          set_id: 77,
          movement_id: 3,
          movement_name: 'Box Squat',
          set_index: 1,
          reps: 7,
          load_kg: 60,
          rpe: 8,
          tonnage_kg: 420,
          session_plan_slot_id: 1,
          timeS: null,
          bandLevel: null,
        },
        {
          set_id: 78,
          movement_id: 3,
          movement_name: 'Box Squat',
          set_index: 2,
          reps: 7,
          load_kg: 60,
          rpe: 8,
          tonnage_kg: 420,
          session_plan_slot_id: 1,
          timeS: null,
          bandLevel: null,
        },
        {
          set_id: 79,
          movement_id: 1,
          movement_name: 'Narrow Stance Squats',
          set_index: 3,
          reps: 7,
          load_kg: 60,
          rpe: 8,
          tonnage_kg: 420,
          session_plan_slot_id: 1,
          timeS: null,
          bandLevel: null,
        },
        {
          set_id: 80,
          movement_id: 1,
          movement_name: 'Narrow Stance Squats',
          set_index: 4,
          reps: 7,
          load_kg: 60,
          rpe: 8,
          tonnage_kg: 420,
          session_plan_slot_id: 1,
          timeS: null,
          bandLevel: null,
        },
      ],
    },
    sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      slotSetCounts: [4, 0],
      loggedSets: 4,
    }),
  });

  render(<SessionScreen />);

  expect(screen.getByText('Narrow Stance Squats')).toBeOnTheScreen();
  expect(screen.getByText('4 sets complete · includes Box Squat')).toBeOnTheScreen();
});

// Review (PR 194): after an in-place swap the slot's movementId is the
// replacement and originalMovementId the planned movement. A row never names
// its own title movement again in "includes" / "logged as".
describe('swapped slot names', () => {
  const boxSet = (setId, index) => ({
    set_id: setId, movement_id: 3, movement_name: 'Box Squat', set_index: index, reps: 7, load_kg: 60,
    rpe: 8, tonnage_kg: 420, session_plan_slot_id: 1, timeS: null, bandLevel: null,
  });
  const swappedState = (sets, runnerOverrides) => state({
    movements: [movement(1, 'Narrow Stance Squats'), movement(2, 'Later movement'), movement(3, 'Box Squat')],
    session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets },
    sessionPlan: [slot(1, 3, 7, { plannedSets: 2, originalMovementId: 1 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 3, movementName: 'Box Squat', sets: 2, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      ...runnerOverrides,
    }),
  });

  test('a finished swapped slot is titled with the replacement and does not repeat it as "includes"', () => {
    mockState = swappedState([boxSet(77, 1), boxSet(78, 2)], { slotSetCounts: [2, 0], loggedSets: 2 });
    render(<SessionScreen />);
    expect(screen.getByText('Box Squat')).toBeOnTheScreen();
    expect(screen.getByText('2 sets complete')).toBeOnTheScreen();
    expect(screen.queryByText(/includes Box Squat/)).toBeNull();
  });

  test('a skipped swapped slot names the planned movement, as the completion card does', () => {
    mockState = swappedState([boxSet(77, 1)], { slotSetCounts: [1, 0], loggedSets: 1, skippedSessionPlanSlotIds: [1] });
    render(<SessionScreen />);
    expect(screen.getByLabelText('Narrow Stance Squats, skipped, 1 of 2 sets logged as Box Squat')).toBeOnTheScreen();
    expect(screen.getByText('Narrow Stance Squats')).toBeOnTheScreen();
  });
});

test('a finished slot whose sets all match shows no includes', () => {
  mockState = state({
    movements: [
      movement(1, 'Narrow Stance Squats'),
      movement(2, 'Later movement'),
      movement(3, 'Box Squat'),
    ],
    session: {
      sessionId: 10,
      date: '2026-07-15',
      startedAtMs: Date.now(),
      sets: [1, 2, 3, 4].map((setIndex) => ({
        set_id: 76 + setIndex,
        movement_id: 1,
        movement_name: 'Narrow Stance Squats',
        set_index: setIndex,
        reps: 7,
        load_kg: 60,
        rpe: 8,
        tonnage_kg: 420,
        session_plan_slot_id: 1,
        timeS: null,
        bandLevel: null,
      })),
    },
    sessionPlan: [slot(1, 1, 7, { plannedSets: 4 }), slot(2, 2, 8)],
    activeSessionPlanSlotId: 2,
    runner: runner({
      slots: [
        { sessionPlanSlotId: 1, movementId: 1, movementName: 'Narrow Stance Squats', sets: 4, target: { kind: 'reps', reps: 7 }, targetRpe: 8 },
        { sessionPlanSlotId: 2, movementId: 2, movementName: 'Later movement', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 },
      ],
      slotIndex: 1,
      slotSetCounts: [4, 0],
      loggedSets: 4,
    }),
  });

  render(<SessionScreen />);

  expect(screen.getByText('Narrow Stance Squats')).toBeOnTheScreen();
  expect(screen.getByText('4 sets complete')).toBeOnTheScreen();
  expect(screen.queryByText(/includes/)).toBeNull();
});

describe('session-2: honest discomfort wording per tier and after-save outcomes', () => {
  const discomfortFixture = (tier, { opensSubstitution = true } = {}) => {
    const fixtureState = state({
      profile: { training_age: tier, equipment_inventory: [], session_duration_cap_min: 60 },
      runner: runner({
        tier,
        phase: 'working',
      }),
    });
    fixtureState.reportNiggle = jest.fn((region, severity) => {
      const next = advanceRunner(fixtureState.runner, {
        kind: 'NIGGLE',
        atMs: Date.now() + 1000,
        severity,
      });
      fixtureState.runner = next;
      fixtureState.niggles = [...fixtureState.niggles, { region, severity }];
      return true;
    });
    // #182: the store records the offer; the screen opens the sheet only
    // after the athlete has seen that the report was saved.
    fixtureState.openSubstitution = jest.fn(() => {
      if (opensSubstitution && fixtureState.runner.substitutionOfferedForSessionPlanSlotId !== null) {
        fixtureState.substitution = {
          targetId: 1,
          result: {
            haltAdvised: false,
            layer1Regression: {
              options: [{ movement_id: 2, name: 'Later movement', rationale: 'Lighter option.' }],
            },
            layer2DaySwap: { options: [] },
          },
        };
      }
    });
    return fixtureState;
  };

  let alertSpy;
  beforeEach(() => { alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
  afterEach(() => { alertSpy.mockRestore(); });

  // #182: a report confirms it was saved before any sheet opens.
  const expectSavedBeforeSheet = (view) => {
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alertSpy.mock.calls[0];
    expect(title).toBe('Report saved');
    expect(message).toBe('Report saved with this session. Next, see the options for this exercise.');
    view.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
    expect(screen.queryByText('Choose an alternative')).toBeNull();
    expect(mockState.openSubstitution).not.toHaveBeenCalled();
    act(() => { buttons[0].onPress(); });
    expect(mockState.openSubstitution).toHaveBeenCalledWith(1);
    view.rerender(<SessionScreen />);
    expect(screen.getByText('Choose an alternative')).toBeOnTheScreen();
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
  };

  // The report is already saved when OK is tapped; a failure to open the
  // sheet must not throw out of the alert callback (it is recorded and shown).
  test('a failure to open the alternatives after OK is recorded and shown, not thrown', () => {
    mockState = discomfortFixture('beginner');
    mockState.openSubstitution = jest.fn(() => { throw new Error('substitution preview failed'); });
    const view = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Moderate discomfort, 6 of 10'));
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2];
    expect(() => act(() => { buttons[0].onPress(); })).not.toThrow();
    expect(mockState.openSubstitution).toHaveBeenCalledWith(1);
    expect(mockState.error).toBe('substitution preview failed');
    // The screen does not render store.error, so the failure is also shown.
    expect(alertSpy).toHaveBeenCalledTimes(2);
    expect(alertSpy.mock.calls[1][0]).toBe('Could not open options');
    expect(alertSpy.mock.calls[1][1]).toBe(
      'Your report is saved, but the options for this exercise could not be opened. You can skip this exercise on the session card.',
    );
    view.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
  });

  // openSubstitution can also decline without throwing (a support hold or an
  // unverifiable session context); that is shown the same way.
  test('the alternatives not opening after OK (no throw) is shown', () => {
    mockState = discomfortFixture('beginner');
    mockState.openSubstitution = jest.fn(() => false);
    const view = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Moderate discomfort, 6 of 10'));
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2];
    act(() => { buttons[0].onPress(); });
    expect(mockState.openSubstitution).toHaveBeenCalledWith(1);
    expect(alertSpy).toHaveBeenCalledTimes(2);
    expect(alertSpy.mock.calls[1][0]).toBe('Could not open options');
    expect(alertSpy.mock.calls[1][1]).toBe(
      'Your report is saved, but the options for this exercise could not be opened. You can skip this exercise on the session card.',
    );
    view.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
  });

  test.each([
    [
      'beginner',
      [
        ['Mild discomfort, 4 of 10', 'Save report', false],
        ['Moderate discomfort, 6 of 10', 'Save report', false],
        ['Stop discomfort, 8 of 10', 'Save report and stop session', true],
      ],
    ],
    [
      'intermediate',
      [
        ['Mild discomfort, 4 of 10', 'Save report', false],
        ['Moderate discomfort, 6 of 10', 'Save report', false],
        ['Stop discomfort, 8 of 10', 'Save report and stop session', true],
      ],
    ],
    [
      'advanced',
      [
        ['Mild discomfort, 4 of 10', 'Save report', false],
        ['Moderate discomfort, 6 of 10', 'Save report', false],
        ['Stop discomfort, 8 of 10', 'Save report and stop session', true],
      ],
    ],
    [
      'elite',
      [
        ['Mild discomfort, 4 of 10', 'Save report', false],
        ['Moderate discomfort, 6 of 10', 'Save report and stop session', true],
        ['Stop discomfort, 8 of 10', 'Save report and stop session', true],
      ],
    ],
  ])('button labels and halt caption for %s at Mild (4), Moderate (6) and Stop (8)', (tier, expectations) => {
    mockState = discomfortFixture(tier);
    render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));

    for (const [chipLabel, expectedButtonText, expectHaltCaption] of expectations) {
      fireEvent.press(screen.getByLabelText(chipLabel));
      expect(screen.getByText(expectedButtonText)).toBeOnTheScreen();
      expect(screen.queryByText('Find an alternative')).toBeNull();
      if (expectHaltCaption) {
        expect(screen.getByText('At this level the session stops for today.')).toBeOnTheScreen();
      } else {
        expect(screen.queryByText('At this level the session stops for today.')).toBeNull();
      }
    }
  });

  // Android walk 2026-11-03, W5-7: equal thirds cut "MODERATE" to "MODER…".
  test('severity chips start at their label width and the row wraps instead of cutting a label', () => {
    const { StyleSheet } = require('react-native');
    mockState = discomfortFixture('beginner');
    render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    const chip = StyleSheet.flatten(screen.getByTestId('niggle-severity-6').props.style);
    expect(chip.flexGrow).toBe(1);
    expect(chip.flex).toBeUndefined();
    expect(chip.flexBasis).toBeUndefined();
    const row = StyleSheet.flatten(screen.getByTestId('niggle-severity-row').props.style);
    expect(row.flexWrap).toBe('wrap');
  });

  test('beginner fixture: Mild (4) shows Report saved with this session., Moderate (6) confirms the save before the substitution sheet, and Stop (8) halts without the saved line', () => {
    // 1. Beginner + Mild (4): below triageMin (5) and below haltMin (8) -> saved notice shown
    mockState = discomfortFixture('beginner');
    const view1 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
    expect(screen.getByText('Save report')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    view1.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
    expect(screen.queryByText('Choose an alternative')).toBeNull();
    expect(screen.queryByText('Stop training for today.')).toBeNull();
    view1.unmount();

    // 2. Beginner + Moderate (6): >= triageMin (5) and < haltMin (8) -> substitution opens, no saved line
    mockState = discomfortFixture('beginner');
    const view2 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Moderate discomfort, 6 of 10'));
    expect(screen.getByText('Save report')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    expectSavedBeforeSheet(view2);
    view2.unmount();

    // 3. Beginner + Stop (8): >= haltMin (8) -> halts, no saved line
    mockState = discomfortFixture('beginner');
    const view3 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Stop discomfort, 8 of 10'));
    expect(screen.getByText('Save report and stop session')).toBeOnTheScreen();
    expect(screen.getByText('At this level the session stops for today.')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report and stop session'));
    view3.rerender(<SessionScreen />);
    expect(screen.getByText('Stop training for today.')).toBeOnTheScreen();
    expect(screen.queryByText('Report saved with this session.')).toBeNull();
    view3.unmount();
  });

  test('intermediate fixture: Mild (4) confirms the save before the substitution sheet, Mild (4) when substitution does not open shows Report saved with this session., and Stop (8) halts without the saved line', () => {
    // 1. Intermediate + Mild (4): >= triageMin (4) -> substitution opens, no saved line
    mockState = discomfortFixture('intermediate');
    const view1 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('shoulder'));
    fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
    expect(screen.getByText('Save report')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    expectSavedBeforeSheet(view1);
    view1.unmount();

    // 2. Intermediate + Mild (4) when neither substitution nor halt happens -> saved line shown
    mockState = discomfortFixture('intermediate', { opensSubstitution: false });
    const view2 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('shoulder'));
    fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    view2.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
    expect(screen.queryByText('Choose an alternative')).toBeNull();
    expect(screen.queryByText('Stop training for today.')).toBeNull();
    view2.unmount();

    // 3. Intermediate + Stop (8): >= haltMin (8) -> halts, no saved line
    mockState = discomfortFixture('intermediate');
    const view3 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('shoulder'));
    fireEvent.press(screen.getByLabelText('Stop discomfort, 8 of 10'));
    expect(screen.getByText('Save report and stop session')).toBeOnTheScreen();
    expect(screen.getByText('At this level the session stops for today.')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report and stop session'));
    view3.rerender(<SessionScreen />);
    expect(screen.getByText('Stop training for today.')).toBeOnTheScreen();
    expect(screen.queryByText('Report saved with this session.')).toBeNull();
    view3.unmount();
  });

  test('elite fixture: Mild (4) confirms the save before the substitution sheet, Mild (4) when substitution does not open shows Report saved with this session., and Moderate (6) halts with caption and stop button label', () => {
    // 1. Elite + Mild (4): >= triageMin (3), < haltMin (6) -> substitution opens
    mockState = discomfortFixture('elite');
    const view1 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
    expect(screen.getByText('Save report')).toBeOnTheScreen();
    expect(screen.queryByText('At this level the session stops for today.')).toBeNull();
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    expectSavedBeforeSheet(view1);
    view1.unmount();

    // 2. Elite + Mild (4) when neither substitution nor halt happens -> saved line shown
    mockState = discomfortFixture('elite', { opensSubstitution: false });
    const view2 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Mild discomfort, 4 of 10'));
    fireEvent.press(screen.getByLabelText('Save discomfort report'));
    view2.rerender(<SessionScreen />);
    expect(screen.getByText('Report saved with this session.')).toBeOnTheScreen();
    expect(screen.queryByText('Choose an alternative')).toBeNull();
    expect(screen.queryByText('Stop training for today.')).toBeNull();
    view2.unmount();

    // 3. Elite + Moderate (6): >= haltMin (6) -> caption + Save report and stop session -> halts
    mockState = discomfortFixture('elite');
    const view3 = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('Report discomfort'));
    fireEvent.press(screen.getByLabelText('knee'));
    fireEvent.press(screen.getByLabelText('Moderate discomfort, 6 of 10'));
    expect(screen.getByText('Save report and stop session')).toBeOnTheScreen();
    expect(screen.getByText('At this level the session stops for today.')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save discomfort report and stop session'));
    view3.rerender(<SessionScreen />);
    expect(screen.getByText('Stop training for today.')).toBeOnTheScreen();
    expect(screen.queryByText('Report saved with this session.')).toBeNull();
    view3.unmount();
  });
});

// Android walk 2026-11-03 (W2-13): a load typed but not logged was lost when
// the athlete left the workout and came back.
test('an unlogged load survives leaving the workout and coming back', () => {
  const first = render(<SessionScreen />);
  const seeded = screen.getByTestId('session-load-input').props.value;
  const typed = seeded === '42.5' ? '47.5' : '42.5';
  fireEvent.changeText(screen.getByTestId('session-load-input'), typed);
  first.unmount();
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe(typed);
});

// Review (PR 194): session and slot ids repeat between athletes (one database
// each), so a draft typed for one athlete must not appear for another, and
// drafts outside the athlete and session in hand are dropped.
test('an unlogged load typed for one athlete never shows for another', () => {
  mockState = { ...mockState, activeAthleteId: 'athlete-a' };
  const first = render(<SessionScreen />);
  const seeded = screen.getByTestId('session-load-input').props.value;
  const typed = seeded === '42.5' ? '47.5' : '42.5';
  fireEvent.changeText(screen.getByTestId('session-load-input'), typed);
  first.unmount();
  expect(unloggedLoadDraftCountForTests()).toBe(1);
  mockState = { ...mockState, activeAthleteId: 'athlete-b' };
  const second = render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe(seeded);
  expect(unloggedLoadDraftCountForTests()).toBe(0);
  second.unmount();
  mockState = { ...mockState, activeAthleteId: 'athlete-a' };
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe(seeded);
});

test('without an edit, coming back shows the seeded load', () => {
  const first = render(<SessionScreen />);
  const seeded = screen.getByTestId('session-load-input').props.value;
  first.unmount();
  render(<SessionScreen />);
  expect(screen.getByTestId('session-load-input').props.value).toBe(seeded);
});

test('Compact folds the rest explanation while the rest controls stay visible', () => {
  mockState = state({
    runner: runner({
      phase: 'resting',
      setIndex: 1,
      restSecondsTarget: 90,
      restStartedAtMs: Date.now(),
      restRpe: 8,
      restSecondsOverride: 90,
      slotSetCounts: [1, 0],
      loggedSets: 1,
    }),
  });
  mockState.uiPreferences.descriptionMode = 'compact';
  render(<SessionScreen />);
  const explanation = 'Rest uses your effort rating, or the planned effort if you leave it blank. Harder sets get longer rests; a bodyweight set gets 60 to 90 seconds. Your changes apply for this session.';
  expect(screen.queryByText(explanation)).toBeNull();
  expect(screen.getByTestId('session-rest-between')).toHaveTextContent('Rest between sets: 1:30');
  expect(screen.getByLabelText('Change rest (min:sec) 1:30')).toBeOnTheScreen();
  expect(screen.getByLabelText('Increase Change rest (min:sec)')).toBeOnTheScreen();
  expect(screen.getByLabelText('Decrease Change rest (min:sec)')).toBeOnTheScreen();
  const toggle = screen.getByLabelText('Show details for Rest between sets');
  expect(StyleSheet.flatten(toggle.props.style)).toEqual(expect.objectContaining({
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
  }));
  fireEvent.press(toggle);
  expect(screen.getByText(explanation)).toBeOnTheScreen();
});

test('Compact hides effort help without hiding stop guidance', () => {
  mockState = state();
  mockState.uiPreferences.descriptionMode = 'compact';
  render(<SessionScreen />);
  expect(screen.queryByTestId('rpe-cue')).toBeNull();
  expect(screen.getByTestId('effort-stop-guidance')).toHaveTextContent(
    'Pain, dizziness, or losing control of the movement: stop the set. Pain is not effort — never trade form for the number.',
  );
  fireEvent.press(screen.getByLabelText('Show details for Effort guide'));
  expect(screen.getByTestId('rpe-cue')).toHaveTextContent('Effort is optional evidence — leave it untouched to skip.');
});

describe('large text at font scale 2.0 (issue 158)', () => {
  afterEach(() => {
    mockFontScale = undefined;
    mockWindowWidth = undefined;
  });

  test.each([360, 412])('at %i dp the two workout actions have separate full-width rows', (width) => {
    mockFontScale = 1;
    mockWindowWidth = width;
    mockState = state();
    render(<SessionScreen />);
    expect(StyleSheet.flatten(screen.getByTestId('workout-quick-row').props.style).flexDirection).toBe('column');
    for (const label of [/^Swap exercise: .+$/, 'Report discomfort']) {
      const action = screen.getByLabelText(label);
      expect(StyleSheet.flatten(action.props.style)).toMatchObject({
        alignSelf: 'stretch',
        minHeight: theme.touch.min,
      });
    }
  });

  test('at font scale 2.0 the two workout buttons stack, and each fills the row', () => {
    mockFontScale = 2;
    mockState = state();
    render(<SessionScreen />);
    expect(StyleSheet.flatten(screen.getByTestId('workout-quick-row').props.style)).toMatchObject({ flexDirection: 'column' });
    expect(StyleSheet.flatten(screen.getByLabelText('Report discomfort').props.style)).toMatchObject({ alignSelf: 'stretch' });
    expect(StyleSheet.flatten(screen.getByLabelText(/^Swap exercise: .+$/).props.style)).toMatchObject({ alignSelf: 'stretch' });
  });

  test('at the default font scale the two workout buttons stay side by side on a wide display', () => {
    mockFontScale = 1;
    mockWindowWidth = 600;
    mockState = state();
    render(<SessionScreen />);
    expect(StyleSheet.flatten(screen.getByTestId('workout-quick-row').props.style)).toMatchObject({ flexDirection: 'row' });
    expect(StyleSheet.flatten(screen.getByLabelText('Report discomfort').props.style)).toMatchObject({ alignSelf: 'flex-start' });
  });

  test('at font scale 2.0 an upcoming exercise name is not cut to one line, and Choose has a gap before it', () => {
    mockFontScale = 2;
    mockState = state({ sessionMode: 'self_directed' });
    render(<SessionScreen />);
    expect(screen.getByText('Later movement').props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByText('Choose').props.style)).toMatchObject({ marginLeft: theme.space[2] });
  });
});

// Walk W2-4, W5-10 (#131): an eased load says "Coach suggests", names the
// unadjusted load, and "last session" is never said of this session's load.
test('an eased history load says Coach suggests today and names the last logged load', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 10 },
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'history', initialLoadKg: 7.5, advisoryKg: null, advisoryKind: null }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: 10 }));

  render(<SessionScreen />);

  expect(screen.getByTestId('session-load-input').props.value).toBe('7.5');
  expect(screen.getByLabelText('Load source. Coach suggests 7.5 kg today · last logged 10.0 kg')).toBeOnTheScreen();
});

test('an eased bodyweight added load keeps the added-load wording', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Bodyweight'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 5 },
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'history', initialLoadKg: 2.5, advisoryKg: null, advisoryKind: null }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: 5 }));

  render(<SessionScreen />);

  expect(screen.getByLabelText('Load source. Coach suggests 2.5 kg added load today · last logged 5.0 kg added load')).toBeOnTheScreen();
});

// #131 critic fix: a 0 kg added load is not eased, so it keeps "Last logged".
test('a 0 kg added load on an eased day keeps Last logged, not Coach suggests', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Bodyweight'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    lastLoggedLoads: { 1: 0 },
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'history', initialLoadKg: 0, advisoryKg: null, advisoryKind: null }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: 0 }));

  render(<SessionScreen />);

  expect(screen.getByLabelText('Load source. Last logged 0.0 kg added load')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/Coach suggests 0\.0 kg/)).toBeNull();
});

test('a manual advisory from this session on a day with no load reduction does not say last session', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'manual', initialLoadKg: null, advisoryKg: 12.5, advisoryKind: 'history' }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: true, advisoryFromThisSession: true, unadjustedHistoryKg: 12.5 }));

  render(<SessionScreen />);

  expect(screen.getByLabelText('Load source. Coach suggests 12.5 kg from this session — your entry stands.')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/from your last session/)).toBeNull();
});

// #131 critic fix: eased day, manual mode, Set 2. The advisory is still the
// earlier session's load (logSet does not write lastLoggedLoads on an eased
// day), so the label must name the earlier session, not this one.
test('eased day, manual mode, Set 2: the advisory names the earlier session, not this one', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Barbell'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
    lastLoggedLoads: { 1: 17.5 },
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'manual', initialLoadKg: null, advisoryKg: 12.5, advisoryKind: 'history' }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: true, advisoryFromThisSession: false, unadjustedHistoryKg: 17.5 }));

  render(<SessionScreen />);

  expect(screen.getByLabelText('Load source. Coach suggests 12.5 kg today · logged 17.5 kg last session — your entry stands.')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/from this session/)).toBeNull();
});

// #302 Bug 1: manual/eased advisory copy keeps quarter-kg precision via formatLoadKg.
test('manual advisory load uses formatLoadKg so 22.75 kg stays 22.75 kg (not 22.8)', () => {
  mockState = state({
    movements: [movement(1, 'First movement', { supportedPrefixes: ['Dumbbell'] }), movement(2, 'Later movement')],
    profile: { training_age: 'intermediate', equipment_inventory: [], session_duration_cap_min: 60 },
    loadPreference: 'manual',
    lastLoggedLoads: { 1: 22.75 },
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'manual', initialLoadKg: null, advisoryKg: 22.75, advisoryKind: 'history' }));
  mockState.slotLoadCopyFacts = jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: 22.75 }));

  render(<SessionScreen />);

  expect(screen.getByLabelText('Load source. Coach suggests 22.75 kg from your last session — your entry stands.')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/22\.8/)).toBeNull();
});

// #302 Bug 6: a reused sessionId with a new startedAtMs must not restore a stale unlogged draft.
test('a reused sessionId with a new startedAtMs drops any stale unlogged load draft', () => {
  clearUnloggedLoadDraftsForTests();
  mockState = state({
    activeAthleteId: 'athlete-1',
    session: { sessionId: 1, date: '2026-11-05', startedAtMs: 1_000_000, sets: [] },
    runner: runner({ slots: [
      { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
    ], slotSetCounts: [0] }),
    sessionPlan: [slot(1, 1, 5)],
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'history', initialLoadKg: 60, advisoryKg: null, advisoryKind: null }));

  const { rerender } = render(<SessionScreen />);
  fireEvent.changeText(screen.getByLabelText(/Load in kilograms/i), '72.5');
  expect(screen.getByLabelText(/Load in kilograms/i).props.value).toBe('72.5');

  mockState = state({
    activeAthleteId: 'athlete-1',
    session: { sessionId: 1, date: '2026-11-06', startedAtMs: 2_000_000, sets: [] },
    runner: runner({ slots: [
      { sessionPlanSlotId: 1, movementId: 1, movementName: 'First movement', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 },
    ], slotSetCounts: [0] }),
    sessionPlan: [slot(1, 1, 5)],
  });
  mockState.resolveSlotLoad = jest.fn(() => ({ source: 'history', initialLoadKg: 60, advisoryKg: null, advisoryKind: null }));

  rerender(<SessionScreen />);
  expect(screen.getByLabelText(/Load in kilograms/i).props.value).toBe('60.0');
});

test('a Coach-prescribed planned session in self-directed mode renders PLANNED SESSION instead of SELF-DIRECTED SESSION (S1-021)', () => {
  mockState = state({
    sessionMode: 'self_directed',
    sessionPlan: [slot(1, 1, 5, { provenanceKind: 'planned' }), slot(2, 2, 8, { provenanceKind: 'planned' })],
  });
  render(<SessionScreen />);
  expect(screen.getByText('PLANNED SESSION')).toBeOnTheScreen();
  expect(screen.queryByText('SELF-DIRECTED SESSION')).toBeNull();
});

test('an unplanned free-form session in self-directed mode still renders SELF-DIRECTED SESSION (S1-021)', () => {
  mockState = state({
    sessionMode: 'self_directed',
    sessionPlan: [
      slot(1, 1, 5, { provenanceKind: 'free_form', sourcePlannedSlotId: null }),
      slot(2, 2, 8, { provenanceKind: 'free_form', sourcePlannedSlotId: null }),
    ],
  });
  render(<SessionScreen />);
  expect(screen.getByText('SELF-DIRECTED SESSION')).toBeOnTheScreen();
});

test('UI-05 A*: How & why preserves curated fallback video links independently of movement media status', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', {
        media: {
          assetKey: 'movement/test-1/demo/v1',
          status: 'ready',
          revision: 1,
          fallbackUrl: 'https://www.youtube.com/watch?v=CURATEDRDY1',
        },
      }),
      movement(2, 'Later movement', {
        media: {
          assetKey: 'movement/test-2/demo/v1',
          status: 'external_fallback',
          revision: 1,
          fallbackUrl: '   ',
        },
      }),
    ],
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('How and why, collapsed'));
  expect(screen.getByLabelText('Open video for First movement in your browser')).toBeOnTheScreen();
});

test('UI-05 A*: How & why hides Open form video when fallbackUrl is blank even if media status is external_fallback', () => {
  mockState = state({
    movements: [
      movement(1, 'First movement', {
        media: {
          assetKey: 'movement/test-1/demo/v1',
          status: 'external_fallback',
          revision: 1,
          fallbackUrl: '   ',
        },
      }),
      movement(2, 'Later movement'),
    ],
  });
  render(<SessionScreen />);
  fireEvent.press(screen.getByLabelText('How and why, collapsed'));
  expect(screen.queryByLabelText('Open video for First movement in your browser')).toBeNull();
});

test('UI-05 A*: How & why rejects unapproved fallback video URIs regardless of media status', () => {
  const untrustedCases = [
    { status: 'planned', fallbackUrl: 'javascript:alert(1)' },
    { status: 'ready', fallbackUrl: 'tel:+15551234567' },
    { status: 'external_fallback', fallbackUrl: 'http://www.youtube.com/watch?v=TESTVIDEO01' },
    { status: 'ready', fallbackUrl: 'https://evil.example/watch?v=TESTVIDEO01' },
    { status: 'planned', fallbackUrl: 'https://www.youtube.com/redirect?q=https://evil.example' },
  ];
  for (const tc of untrustedCases) {
    mockState = state({
      movements: [
        movement(1, 'First movement', {
          media: {
            assetKey: 'movement/test-1/demo/v1',
            status: tc.status,
            revision: 1,
            fallbackUrl: tc.fallbackUrl,
          },
        }),
        movement(2, 'Later movement'),
      ],
    });
    const view = render(<SessionScreen />);
    fireEvent.press(screen.getByLabelText('How and why, collapsed'));
    expect(screen.queryByLabelText('Open video for First movement in your browser')).toBeNull();
    view.unmount();
  }
});
