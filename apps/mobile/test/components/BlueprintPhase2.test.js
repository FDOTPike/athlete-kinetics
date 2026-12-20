/**
 * BlueprintPhase2.test.js — WO-UI-POLISH-03 (#410, Blueprint Phase 2):
 * Fail-first verification for Decisions A, B, and C:
 *   - Decision A: 3-tab nav (Today/Plan/Progress), header Profile, focused
 *     workout chrome replacing both nav bars, charcoal/chalk/yellow tokens,
 *     Readiness on Today, Library on Plan + Today, halt/hold/conflict priority.
 *   - Decision B: 3-stage first-run setup ending in one "Create program" action
 *     with explicit notes gate and editable first-week review.
 *   - Decision C: active-set & rest clarity ("Set 2 of 3", "Back-off 1 of 2",
 *     "Aim for 5 reps", "Why 92.5 kg?", "Log 5 reps at 92.5 kg",
 *     "1 × 8, then 2 × 5", "Ready now", receipt + correction + timer together).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

let mockStoreState;

jest.mock('../../src/state/useStore', () => {
  const { theme } = require('../../src/theme/theme');
  const useStoreImpl = (selector) => selector({
    getTrainingSupportDecision: () => ({ status: 'available', holdIds: [] }),
    ...mockStoreState,
  });
  useStoreImpl.getState = () => mockStoreState;
  useStoreImpl.setState = (patch) => {
    mockStoreState = { ...mockStoreState, ...(typeof patch === 'function' ? patch(mockStoreState) : patch) };
  };
  return {
    localToday: () => '2026-12-21',
    palette: {
      bg: theme.color.ink0,
      surface: theme.color.ink1,
      line: theme.color.line,
      text: theme.color.textHi,
      dim: theme.color.textMid,
      faint: theme.color.textLow,
      chalk: theme.color.chalk,
      onChalk: theme.color.onChalk,
      green: theme.color.chalk,
      amber: theme.color.textMid,
      red: theme.color.textHi,
    },
    useStore: useStoreImpl,
    formatTeachingOnlyReason: jest.fn(() => ''),
    freeFormStartIsEmpty: jest.fn(() => false),
  };
});

jest.mock('react-native/Libraries/Animated/NativeAnimatedHelper', () => ({}), { virtual: true });
jest.mock('../../src/inference/deviceEmbedder', () => ({
  tryCreateDeviceEmbedder: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../../src/inference/deviceSafetyReader', () => ({
  tryCreateDeviceSafetyReader: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('@ak/biometrics', () => ({
  tryCreateBiometricsBridge: jest.fn(() => Promise.resolve(null)),
  tryCreateHealthConnectBridge: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../../src/state/backupStore', () => {
  const safeBackupState = {
    startupSafe: true,
    recoveryAvailable: false,
    status: 'idle',
    message: null,
    preview: null,
    lastSuccessfulBackupAt: null,
    initialize: jest.fn(() => Promise.resolve(true)),
    createBackup: jest.fn(),
    chooseRestore: jest.fn(),
    reviewRecovery: jest.fn(),
    confirmRestore: jest.fn(),
    cancelRestore: jest.fn(),
  };
  const useBackupStore = (selector) => selector(safeBackupState);
  useBackupStore.getState = () => safeBackupState;
  return { useBackupStore };
});

const { theme } = require('../../src/theme/theme');
const { PrimaryButton } = require('../../src/components/ui/PrimaryButton');
const AppShellTestHarness = require('../../src/AppShellTestHarness').default;
const OnboardingScreen = require('../../src/screens/OnboardingScreen').default;
const SessionScreen = require('../../src/screens/SessionScreen').default;

function baseState(overrides = {}) {
  return {
    status: 'ready',
    onboarded: true,
    error: null,
    today: '2026-12-21',
    session: null,
    block: { blockId: 1, startDate: '2026-12-18', objective: 'strength', createdAtMs: 1 },
    program: {
      programId: 1,
      objective: 'strength',
      startDate: '2026-12-18',
      plannedEndDate: '2027-03-12',
      plannedBlockCount: 3,
      currentSequenceIndex: 1,
      schemaType: 'LINEAR',
      status: 'active',
      days: [{ dayIndex: 1, focus: 'full' }],
      movementPreferences: [],
      slotOverrides: [],
      routineAssignments: [],
    },
    todayPlan: {
      plannedSessionId: 10,
      sessionDate: '2026-12-21',
      focus: 'full',
      slots: [
        { plannedSlotId: 1, movementId: 28, movementName: 'Box Squat', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 7.0 },
        { plannedSlotId: 2, movementId: 16, movementName: 'Push-up', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 7.0 },
      ],
    },
    blockSessions: [
      { plannedSessionId: 10, weekIndex: 1, dayIndex: 1, sessionDate: '2026-12-21', focus: 'full', status: 'planned', slotCount: 2 },
    ],
    hasArchivedBlock: false,
    lastTriage: null,
    vector: null,
    prescription: null,
    suspension: null,
    focus: null,
    sport: null,
    goals: [],
    goalMovements: {},
    blockEmphasis: null,
    profile: {
      objective: 'strength',
      training_age: 'intermediate',
      weekly_frequency: 3,
      max_sessions_per_day: 1,
      session_duration_cap_min: 45,
      base_rpe_cap: 8.5,
      injury_flags: [],
      mobility_limits: [],
      equipment_inventory: ['barbell', 'squat_rack', 'bench', 'dumbbells'],
    },
    movements: [
      {
        movement_id: 28, name: 'Box Squat', pattern: 'squat', is_compound: true,
        difficulty: 'Beginner', beginnerOk: true, supportedPrefixes: ['Barbell'],
        coachingIntent: 'Controlled squat to box.', cues: 'Brace before sitting back.', setup: 'Set box to parallel.',
      },
      {
        movement_id: 16, name: 'Push-up', pattern: 'push_h', is_compound: true,
        difficulty: 'Beginner', beginnerOk: true, supportedPrefixes: ['Bodyweight'],
        coachingIntent: 'Full-range horizontal push.', cues: 'Keep ribs down.', setup: 'Hands under shoulders.',
      },
      {
        movement_id: 50, name: 'Deadlift', pattern: 'hinge', is_compound: true,
        difficulty: 'Intermediate', beginnerOk: false, supportedPrefixes: ['Barbell'],
        coachingIntent: 'Hinge and pull.', cues: 'Push the floor away.', setup: 'Bar over mid-foot.',
      },
    ],
    sessionPlan: [],
    activeSessionPlanSlotId: null,
    bandLadder: [],
    runner: null,
    preparation: null,
    substitution: null,
    niggles: [],
    oneRepMaxes: {},
    loadIntents: {},
    loadPreference: 'auto',
    loadPreferenceExplicit: false,
    profileSlots: [{ slotId: 1, name: 'Main', isActive: true }],
    athletes: [{ id: 'default', name: 'Alex' }],
    activeAthleteId: 'default',
    pendingAutopilotAdjustments: [],
    plannedSessionWarmupOverrides: {},
    uiPreferences: { sessionModeOverride: null, readinessDetail: 'summary', restTimerEnabled: true, textScale: 'system' },
    boot: jest.fn(),
    rolloverDay: jest.fn(),
    setEmbedder: jest.fn(),
    setSafetyReader: jest.fn(),
    connectBiometrics: jest.fn(),
    syncBiometrics: jest.fn(),
    refreshVector: jest.fn(),
    startSession: jest.fn(),
    endSession: jest.fn(),
    logSet: jest.fn(),
    editLoggedSet: jest.fn(),
    resolveSlotLoad: jest.fn(() => ({ source: 'history', initialLoadKg: 92.5, advisoryKg: 92.5, advisoryKind: 'history' })),
    slotLoadCopyFacts: jest.fn(() => ({ advisoryFromThisSession: true, unadjustedHistoryKg: 92.5 })),
    recordedDurationsForFocus: jest.fn(() => []),
    loadRecentOutcomes: jest.fn(() => []),
    loadMeasuredHistory: jest.fn(() => []),
    getMovementAvailabilityVerdicts: jest.fn(() => []),
    previewTrainingProgram: jest.fn(() => ({
      objective: 'strength',
      startDate: '2026-12-21',
      requestedReviewDate: null,
      plannedEndDate: '2027-03-15',
      plannedBlockCount: 3,
      schemaType: 'LINEAR',
      days: [{ dayIndex: 1, focus: 'full' }],
      plan: {
        objective: 'strength',
        start_date: '2026-12-21',
        weeks: 4,
        schemaType: 'LINEAR',
        macroBlockIndex: 1,
        macroPhase: 'gpp',
        peakShifted: false,
        sessions: [
          {
            week_index: 1,
            day_index: 1,
            focus: 'full',
            slots: [
              { slot_index: 0, movement_id: 28, sets: 3, reps: 5 },
              { slot_index: 1, movement_id: 16, sets: 3, reps: 8 },
            ],
          },
        ],
        warnings: [],
        recovery: false,
        autopilotAdjusted: [],
      },
    })),
    createTrainingProgram: jest.fn(() => true),
    completeOnboarding: jest.fn(() => {
      mockStoreState = { ...mockStoreState, onboarded: true };
    }),
    beginOnboardingDraft: jest.fn(() => ({ athleteId: 'default', contextRevision: 0 })),
    loadDemoAthlete: jest.fn(() => 'loaded'),
    setRunnerRestOverride: jest.fn(),
    skipRunnerRest: jest.fn(),
    completeRunnerRest: jest.fn(),
    runnerHalt: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  mockStoreState = baseState();
});

describe('Decision A: visual tokens, 3-tab navigation, header Profile, and focused workout shell', () => {
  test('theme uses the approved Blueprint charcoal/chalk/yellow tokens and PrimaryButton uses warm yellow fill', () => {
    expect(theme.color.ink0).toBe('#111410');
    expect(theme.color.ink1).toBe('#20251E');
    expect(theme.color.textHi).toBe('#F4F3EB');
    expect(theme.color.textMid).toBe('#BEC4B9');
    expect(theme.color.chalk).toBe('#F3CE56');

    render(<PrimaryButton label="Start workout" onPress={() => {}} />);
    const btn = screen.getByRole('button', { name: 'Start workout' });
    const label = screen.getByText('Start workout');
    expect(StyleSheet.flatten(btn.props.style).backgroundColor).toBe('#F3CE56');
    expect(StyleSheet.flatten(label.props.style).color).toBe(theme.color.onChalk);
  });

  test('shell shows 3 sentence-case tabs (Today/Plan/Progress) and header Profile; Readiness lives on Today and Library in Plan + Today', () => {
    render(<AppShellTestHarness />);
    const tabs = screen.getByTestId('shell-primary-tabs');
    expect(within(tabs).getByText('Today')).toBeOnTheScreen();
    expect(within(tabs).getByText('Plan')).toBeOnTheScreen();
    expect(within(tabs).getByText('Progress')).toBeOnTheScreen();

    const header = screen.getByTestId('shell-top-header');
    expect(within(header).getByText('Profile')).toBeOnTheScreen();
    expect(within(header).queryByTestId('header-readiness')).toBeNull();
    expect(within(header).queryByTestId('header-library')).toBeNull();

    // Readiness and Library shortcut live on Today
    expect(screen.getByTestId('today-open-readiness')).toBeOnTheScreen();
    expect(screen.getByTestId('today-open-library')).toBeOnTheScreen();

    // Today leads with Full body and Up to 45 min · 2 exercises
    expect(screen.getByText('Full body')).toBeOnTheScreen();
    expect(screen.getByTestId('today-duration')).toHaveTextContent('Up to 45 min · 2 exercises');

    // Opening Plan exposes Library entry there too
    fireEvent.press(screen.getByTestId('tab-coach'));
    expect(screen.getByTestId('plan-open-library')).toBeOnTheScreen();
  });

  test('starting a workout opens a focused session replacing both nav bars; Close returns to Today with Resume and ongoing workout stays reachable from Plan and Progress', () => {
    mockStoreState = baseState({
      session: { sessionId: 7, date: '2026-12-21', startedAtMs: 1, sets: [] },
      sessionPlan: [
        { sessionPlanSlotId: 1, movementId: 28, plannedSets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 7.0, overrideLoadKg: null },
      ],
      runner: {
        phase: 'working',
        slotIndex: 0,
        setIndex: 1,
        slotSetCounts: [0],
        skippedSessionPlanSlotIds: [],
        slots: [{ sessionPlanSlotId: 1, movementId: 28, sets: 3 }],
      },
    });
    render(<AppShellTestHarness />);

    // Today shows Resume workout with exercise and next set
    expect(screen.getByTestId('today-primary-resume')).toBeOnTheScreen();
    expect(screen.getByText(/Box Squat.*Set 1 of 3/)).toBeOnTheScreen();

    // Ongoing workout is reachable from Plan and Progress via header control
    // Header touch targets stay >= theme.touch.min (56 pt).
    expect(StyleSheet.flatten(screen.getByTestId('header-athlete').props.style).minHeight)
      .toBeGreaterThanOrEqual(theme.touch.min);
    expect(StyleSheet.flatten(screen.getByTestId('header-session').props.style).minHeight)
      .toBeGreaterThanOrEqual(theme.touch.min);

    fireEvent.press(screen.getByTestId('tab-coach'));
    expect(screen.getByTestId('header-session')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('tab-progress'));
    expect(screen.getByTestId('header-session')).toBeOnTheScreen();

    // Opening the workout enters focused session replacing BOTH nav bars
    fireEvent.press(screen.getByTestId('header-session'));
    expect(screen.getByTestId('session-screen-shown')).toBeOnTheScreen();
    expect(screen.queryByTestId('shell-top-header')).toBeNull();
    expect(screen.queryByTestId('shell-primary-tabs')).toBeNull();

    // Close returns to Today with draft intact and both nav bars restored
    fireEvent.press(screen.getByTestId('session-close-button'));
    expect(screen.getByTestId('today-primary-resume')).toBeOnTheScreen();
    expect(screen.getByTestId('shell-top-header')).toBeOnTheScreen();
    expect(screen.getByTestId('shell-primary-tabs')).toBeOnTheScreen();
  });
});

describe('Decision B: 3-stage first-run setup ending with single Create program review', () => {
  test('walks 3 short stages (Step 1 of 3 -> Step 2 of 3 with explicit notes gate -> Step 3 of 3 with Create program)', () => {
    mockStoreState = baseState({ onboarded: false, block: null, program: null });
    render(<OnboardingScreen />);

    // Stage 1: Name, Goal, Experience in one stage
    expect(screen.getByLabelText('Step 1 of 3')).toBeOnTheScreen();
    expect(screen.getByLabelText('Your name')).toBeOnTheScreen();
    expect(screen.getByText('WHAT ARE WE TRAINING FOR?')).toBeOnTheScreen();
    expect(screen.getByText('HOW LONG HAVE YOU BEEN TRAINING?')).toBeOnTheScreen();

    fireEvent.changeText(screen.getByLabelText('Your name'), 'Alex');
    fireEvent.press(screen.getByLabelText('Next'));

    // Stage 2: Week, Equipment, and REQUIRED explicit Yes/No Training notes
    expect(screen.getByLabelText('Step 2 of 3')).toBeOnTheScreen();
    expect(screen.getByText('YOUR WEEK')).toBeOnTheScreen();
    expect(screen.getByText('WHAT CAN YOU GET YOUR HANDS ON?')).toBeOnTheScreen();
    expect(screen.getByText('ANY TRAINING NOTES TO RECORD?')).toBeOnTheScreen();
    // Next stays disabled until explicit Yes/No answer is given (zero implicit answers)
    expect(screen.getByLabelText('Next')).toBeDisabled();

    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    expect(screen.getByLabelText('Next')).not.toBeDisabled();
    fireEvent.press(screen.getByLabelText('Next'));

    // Stage 3: Review + first-week preview ending with single "Create program" action
    expect(screen.getByLabelText('Step 3 of 3')).toBeOnTheScreen();
    expect(screen.getByTestId('onboarding-first-week-preview')).toBeOnTheScreen();
    const createBtn = screen.getByLabelText('Create program');
    expect(createBtn).toBeOnTheScreen();

    fireEvent.press(createBtn);
    expect(mockStoreState.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(mockStoreState.createTrainingProgram).toHaveBeenCalledTimes(1);
  });

  test('closing One-rep maxes disclosure commits typed pending max text before unmounting inputs', () => {
    mockStoreState = baseState({ onboarded: false, block: null, program: null });
    render(<OnboardingScreen />);

    // Select Intermediate so One-rep maxes disclosure is shown on Stage 1.
    fireEvent.press(screen.getByLabelText(/^SOME MILEAGE\./));
    const maxToggle = screen.getByLabelText('One-rep maxes (optional)');
    fireEvent.press(maxToggle);

    const deadliftInput = screen.getByLabelText(/deadlift one rep max in kilograms/i);
    fireEvent.changeText(deadliftInput, '140');
    // Close without blurring first, then reopen — typed value must remain visible.
    fireEvent.press(maxToggle);
    fireEvent.press(maxToggle);
    expect(screen.getByLabelText(/deadlift one rep max in kilograms/i).props.value).toBe('140.0');
  });

  test('Stage 3 first-week preview formats time-mode movements with policy sets and seconds and passes draft focus, sport, and prior experience overrides', () => {
    mockStoreState = baseState({
      onboarded: false,
      block: null,
      program: null,
      movements: [
        {
          movement_id: 28, name: 'Box Squat', pattern: 'squat', is_compound: true,
          difficulty: 'Beginner', beginnerOk: true, supportedPrefixes: ['Barbell'],
          loggingMode: 'reps', timePolicy: null,
          coachingIntent: 'Controlled squat to box.', cues: 'Brace.', setup: 'Set box.',
        },
        {
          movement_id: 91, name: 'Front Plank', pattern: 'brace', is_compound: false,
          difficulty: 'Beginner', beginnerOk: true, supportedPrefixes: ['Bodyweight'],
          loggingMode: 'time', timePolicy: { defaultSets: 3, targetSeconds: 45, minSeconds: 15, maxSeconds: 120 },
          coachingIntent: 'Static trunk brace.', cues: 'Ribs down.', setup: 'Elbows under shoulders.',
        },
      ],
      previewTrainingProgram: jest.fn(() => ({
        objective: 'strength',
        startDate: '2026-12-21',
        requestedReviewDate: null,
        plannedEndDate: '2027-03-15',
        plannedBlockCount: 3,
        schemaType: 'LINEAR',
        days: [{ dayIndex: 1, focus: 'full' }],
        plan: {
          objective: 'strength',
          start_date: '2026-12-21',
          weeks: 4,
          schemaType: 'LINEAR',
          macroBlockIndex: 1,
          macroPhase: 'gpp',
          peakShifted: false,
          sessions: [
            {
              week_index: 1,
              day_index: 1,
              focus: 'full',
              slots: [
                { slot_index: 0, movement_id: 28, sets: 3, reps: 5 },
                { slot_index: 1, movement_id: 91, sets: 2, reps: 10 },
              ],
            },
          ],
          warnings: [],
          recovery: false,
          autopilotAdjusted: [],
        },
      })),
    });
    render(<OnboardingScreen />);

    // Open optional focus/sport section and pick Lower body focus.
    fireEvent.press(screen.getByLabelText('Focus, sport and target (optional)'));
    fireEvent.press(screen.getByLabelText(/Lower body/i));

    // Advance Stage 1 -> Stage 2 -> Stage 3
    fireEvent.press(screen.getByLabelText('Next'));
    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    fireEvent.press(screen.getByLabelText('Next'));

    const preview = screen.getByTestId('onboarding-first-week-preview');
    expect(within(preview).getByText('Box Squat — 3 × 5')).toBeOnTheScreen();
    expect(within(preview).getByText('Front Plank — 3 × 45s')).toBeOnTheScreen();
    expect(within(preview).queryByText('Front Plank — 2 × 10')).toBeNull();

    const previewCall = mockStoreState.previewTrainingProgram.mock.calls.at(-1)?.[0];
    expect(previewCall).toBeDefined();
    expect(previewCall.draftFocusOverride).toEqual(expect.objectContaining({ bundleId: 'lower_body' }));
    expect(previewCall.draftSportOverride).toBeNull();
    expect(previewCall.draftPriorExperienceMovementIds).toEqual([]);
  });
});

describe('Decision C: Working set & rest clarity (Deadlift back-off sequence)', () => {
  function renderDeadliftBackOff(resting = false) {
    mockStoreState = baseState({
      session: {
        sessionId: 9,
        date: '2026-12-21',
        startedAtMs: 1,
        sets: [
          { set_id: 1, set_index: 1, session_plan_slot_id: 1, movement_id: 50, load_kg: 100, reps: 8, rpe: 7.0 },
        ],
      },
      sessionPlan: [
        {
          sessionPlanSlotId: 1,
          movementId: 50,
          plannedSets: 3,
          target: { kind: 'reps', reps: 8 },
          targetRpe: 7.0,
          overrideLoadKg: null,
          backOff: { sets: 2, reps: 5, targetRpe: 6.5, loadMultiplier: 0.925 },
        },
      ],
      runner: {
        phase: resting ? 'resting' : 'working',
        slotIndex: 0,
        setIndex: 2,
        slotSetCounts: [1],
        skippedSessionPlanSlotIds: [],
        slots: [{ sessionPlanSlotId: 1, movementId: 50, sets: 3 }],
        restSecondsTarget: resting ? 120 : null,
        restStartedAtMs: resting ? Date.now() : null,
      },
    });
    return render(<SessionScreen onReturnToToday={jest.fn()} onOpenPlan={jest.fn()} />);
  }

  test('renders Set 2 of 3, Back-off 1 of 2, Aim for 5 reps, Why 92.5 kg?, 1 × 8, then 2 × 5, and live Log 5 reps at <actual> kg button', () => {
    renderDeadliftBackOff(false);
    expect(screen.getByText('Set 2 of 3')).toBeOnTheScreen();
    expect(screen.getByText('Deadlift')).toBeOnTheScreen();
    expect(screen.getByTestId('session-set-phase')).toHaveTextContent('Back-off 1 of 2 · Aim for 5 reps');
    expect(screen.getByTestId('session-target-line')).toHaveTextContent(/1 × 8, then 2 × 5/);
    expect(screen.getByTestId('session-why-load')).toHaveTextContent('Why 92.5 kg?');
    expect(screen.getByText('Log 5 reps at 92.5 kg')).toBeOnTheScreen();

    // Editing actual load updates button label immediately without mutating Why 92.5 kg?
    fireEvent.changeText(screen.getByTestId('session-load-input'), '102.5');
    expect(screen.getByText('Log 5 reps at 102.5 kg')).toBeOnTheScreen();
    expect(screen.getByTestId('session-why-load')).toHaveTextContent('Why 92.5 kg?');
  });

  test('rest view keeps receipt, correction, timer, +15 seconds adjustment, next target, and Ready now together without altering load/reps', () => {
    renderDeadliftBackOff(true);
    expect(screen.getByText('Set logged')).toBeOnTheScreen();
    expect(screen.getByText(/Set 1 logged: 8 reps at 100\.0 kg/)).toBeOnTheScreen();
    expect(screen.getByText('Ready now')).toBeOnTheScreen();
    expect(screen.getByText(/Next up.*Back-off 1 of 2/)).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('session-rest-add-15'));
    expect(mockStoreState.setRunnerRestOverride).toHaveBeenCalledWith(135);
  });

  test('focused session header stays pinned outside the workout ScrollView in preparation and working states', () => {
    renderDeadliftBackOff(false);
    const activeScroll = screen.getByLabelText('Current workout timeline');
    expect(screen.getByTestId('focused-session-header')).toBeOnTheScreen();
    expect(within(activeScroll).queryByTestId('focused-session-header')).toBeNull();
    expect(within(activeScroll).queryByTestId('session-close-button')).toBeNull();

    // Preparation view also pins focused-session-header outside its ScrollView.
    mockStoreState = baseState({
      session: { sessionId: 77, date: '2026-12-21', startedAtMs: 1000, sets: [] },
      sessionPlan: [
        { sessionPlanSlotId: 1, movementId: 50, plannedSets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 7.0, overrideLoadKg: null },
      ],
      preparation: {
        sessionId: 77,
        status: 'pending',
        revision: 0,
        protocol: {
          variant: 'standard',
          estimateSeconds: { low: 540, high: 660 },
          notes: [],
          basis: ['Session movements: hinge.'],
          omitted: [],
          items: [
            {
              itemId: 'raise-0',
              stage: 'raise',
              title: 'Easy movement and breathing',
              dose: { kind: 'duration', seconds: 240 },
              movementId: null,
            },
          ],
        },
        items: [{ index: 0, status: 'pending', performedAmount: null, substitutionText: null, reasonCode: null, extraWork: false }],
      },
    });
    const prepView = render(<SessionScreen onReturnToToday={jest.fn()} onOpenPlan={jest.fn()} />);
    const prepScroll = prepView.getByLabelText('Session preparation');
    expect(prepView.getByTestId('focused-session-header')).toBeOnTheScreen();
    expect(within(prepScroll).queryByTestId('focused-session-header')).toBeNull();
  });

  test('safety halt keeps priority ahead of Start workout on TodayScreen', () => {
    mockStoreState = baseState({
      lastTriage: {
        kind: 'matched',
        entry: { id: 'chest_pain', severity: 'halt', label: 'Chest pain', adjustment_cue: 'Do not train' },
        directive: { halt: true, vector: { rpe_cap: 0, volume_mult: 0, intensity_mult: 0 } },
      },
    });
    render(<AppShellTestHarness />);
    expect(screen.getByTestId('today-card-halted')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-primary-start')).toBeNull();
  });
});
