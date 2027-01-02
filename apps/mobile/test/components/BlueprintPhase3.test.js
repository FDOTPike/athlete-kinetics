/**
 * BlueprintPhase3.test.js — WO-UI-POLISH-04 (#411, Blueprint Phase 3):
 * Fail-first verification for Decisions A and D:
 *   1. Plan: dated weekly rows with full session names (no FUL/LWR/UPR),
 *      explicit Rest day rows, clear Today indicator, inline movement detail,
 *      "Review week" when a decision is due, and pre-save scope/affected-dates/
 *      unchanged-work summary in ProgramSetupScreen.
 *   2. Ready: schedule-first ordering (halt still #1), scheduled rest vs
 *      recovery distinction, recency/stale/missing signal explanation, and
 *      one-time detail inspection kept separate from "Keep this view".
 *   3. Progress: latest completed workout + genuine comparable change (units,
 *      dates, source; zero fabricated comparison on sparse data), empty-state
 *      route to Plan, separation of completed workouts / records / goals /
 *      measured days / trend windows, and demo provenance.
 *   4. Library: name-first search ("squat" ranks primary squats ahead of
 *      Bulgarian Split Squat), planned + recent eligible sections, eligibility
 *      + cue + setup before secondary metadata, teaching-only & locked
 *      animation preservation.
 *   5. Profile compact index + 4 manual day-one pins (zero automatic learning,
 *      multi-athlete isolation, legacy reachability, SessionScreen wiring).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_PROFILE, STANDARD_EQUIPMENT_ITEMS } from '@ak/inference';

let mockState;
let mockBackupState;

jest.mock('../../src/state/useStore', () => {
  const { theme } = require('../../src/theme/theme');
  const hook = (selector) => selector({
    getTrainingSupportDecision: () => ({ status: 'available', holdIds: [] }),
    ...mockState,
  });
  hook.getState = () => mockState;
  hook.setState = (patch) => {
    mockState = { ...mockState, ...(typeof patch === 'function' ? patch(mockState) : patch) };
  };
  return {
    localToday: () => '2026-12-16',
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
    readFinishedProgramBlock: () => mockState.block != null,
    useStore: hook,
    formatTeachingOnlyReason: (verdict) => verdict === undefined
      ? 'Access cannot be verified right now.'
      : verdict.reasons.length === 0
        ? 'Teaching only'
        : `Teaching only — ${verdict.reasons.join('; ')}`,
    freeFormStartIsEmpty: jest.fn(() => false),
  };
});

jest.mock('../../src/state/backupStore', () => {
  const hook = (selector) => selector(mockBackupState);
  hook.getState = () => mockBackupState;
  return { useBackupStore: hook };
});

jest.mock('../../src/state/backupCapacity', () => ({
  ADD_ATHLETE_BACKUP_WARNING: 'Backup limit warning',
  addingAthleteExceedsBackupCap: () => false,
  backupLimitText: () => 'Backup size within limit',
  measureBackupSize: jest.fn(() => Promise.resolve(null)),
}));

jest.mock('../../src/components/HealthTrainingSupportForm', () => {
  const ReactLib = require('react');
  const { Text, View } = require('react-native');
  return function MockHealthTrainingSupportForm() {
    return ReactLib.createElement(
      View,
      { testID: 'health-training-support-mock' },
      ReactLib.createElement(Text, null, 'Health and training support'),
    );
  };
});

const BlockScreen = require('../../src/screens/BlockScreen').default;
const ProgramSetupScreen = require('../../src/screens/ProgramSetupScreen').default;
const ReadinessScreen = require('../../src/screens/ReadinessScreen').default;
const ProgressScreen = require('../../src/screens/ProgressScreen').default;
const LibraryScreenV2 = require('../../src/screens/LibraryScreenV2').default;
const ProfileScreen = require('../../src/screens/ProfileScreen').default;
const SessionScreen = require('../../src/screens/SessionScreen').default;
const { theme } = require('../../src/theme/theme');

const textsInOrder = (node, out = []) => {
  if (node == null) return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) textsInOrder(child, out);
    return out;
  }
  if (node.children) textsInOrder(node.children, out);
  return out;
};

const TODAY = '2026-12-16';

const sampleMovements = [
  {
    movement_id: 1,
    name: 'Bulgarian Split Squat',
    baseName: 'Bulgarian Split Squat',
    pattern: 'lunge',
    is_compound: true,
    beginnerOk: false,
    loggingMode: 'reps',
    instructions: 'Elevate the rear foot on a bench and lower under control.',
    cues: 'Keep front shin steady and chest tall.',
    media: { assetKey: 'movement/bulgarian-split-squat/demo/v1', status: 'planned', revision: 1, fallbackUrl: null },
    targetMuscles: ['quadriceps', 'glutes'],
    coachingIntent: 'Unilateral lower-body strength.',
    timePolicy: null,
    required: ['dumbbells', 'bench'],
    supportedPrefixes: ['DB'],
    difficulty: 'Intermediate',
    preference: 0,
    progressionGroup: null,
    progressionRank: null,
    sportTracking: false,
  },
  {
    movement_id: 2,
    name: 'Barbell Back Squat',
    baseName: 'Back Squat',
    pattern: 'squat',
    is_compound: true,
    beginnerOk: false,
    loggingMode: 'reps',
    instructions: 'Rest the bar across the upper back and descend to parallel.',
    cues: 'Brace before sitting back and drive through mid-foot.',
    media: { assetKey: 'movement/barbell-back-squat/demo/v1', status: 'planned', revision: 1, fallbackUrl: null },
    targetMuscles: ['quadriceps', 'glutes'],
    coachingIntent: 'Primary bilateral squat.',
    timePolicy: null,
    required: ['barbell', 'squat_rack'],
    supportedPrefixes: ['BB'],
    difficulty: 'Intermediate',
    preference: 0,
    progressionGroup: null,
    progressionRank: null,
    sportTracking: false,
  },
  {
    movement_id: 3,
    name: 'Box Squat',
    baseName: 'Box Squat',
    pattern: 'squat',
    is_compound: true,
    beginnerOk: true,
    loggingMode: 'reps',
    instructions: 'Sit back softly onto the box, pause briefly, and stand up.',
    cues: 'Control the descent to the box.',
    media: { assetKey: 'movement/box-squat/demo/v1', status: 'planned', revision: 1, fallbackUrl: null },
    targetMuscles: ['quadriceps', 'glutes'],
    coachingIntent: 'Controlled squat depth.',
    timePolicy: null,
    required: ['barbell', 'squat_rack'],
    supportedPrefixes: ['BB'],
    difficulty: 'Beginner',
    preference: 0,
    progressionGroup: null,
    progressionRank: null,
    sportTracking: false,
  },
  {
    movement_id: 4,
    name: 'Deadlift',
    baseName: 'Deadlift',
    pattern: 'hinge',
    is_compound: true,
    beginnerOk: false,
    loggingMode: 'reps',
    instructions: 'Set bar over mid-foot, brace lats, and stand tall.',
    cues: 'Push the floor away while keeping the bar close.',
    media: { assetKey: 'movement/deadlift/demo/v1', status: 'planned', revision: 1, fallbackUrl: null },
    targetMuscles: ['hamstrings', 'glutes'],
    coachingIntent: 'Primary hip hinge.',
    timePolicy: null,
    required: ['barbell'],
    supportedPrefixes: ['BB'],
    difficulty: 'Intermediate',
    preference: 0,
    progressionGroup: null,
    progressionRank: null,
    sportTracking: false,
  },
];

function makeBaseState(overrides = {}) {
  return {
    status: 'ready',
    onboarded: true,
    error: null,
    today: TODAY,
    activeAthleteId: 'default',
    athleteContextRevision: 1,
    athletes: [
      { id: 'default', name: 'Alex', dbName: 'athlete_kinetics.db' },
      { id: 'ath-2', name: 'Casey', dbName: 'athlete_2.db' },
    ],
    profile: {
      ...DEFAULT_PROFILE,
      objective: 'strength',
      training_age: 'intermediate',
      weekly_frequency: 3,
      max_sessions_per_day: 1,
      session_duration_cap_min: 45,
      base_rpe_cap: 8.5,
      equipment_inventory: [...STANDARD_EQUIPMENT_ITEMS],
      injury_flags: [],
      mobility_limits: [],
    },
    uiPreferences: {
      sessionModeOverride: null,
      readinessDetail: 'summary',
      restTimerEnabled: true,
      descriptionMode: 'compact',
      textScale: 'system',
    },
    manualPins: {
      restControls: false,
      formCues: false,
      loadHistory: false,
      directEffort: false,
    },
    setManualPin: jest.fn(),
    resetManualPins: jest.fn(),
    saveProfile: jest.fn(),
    saveUiPreferences: jest.fn(),
    loadPreference: 'auto',
    loadPreferenceExplicit: false,
    saveLoadPreference: jest.fn(() => true),
    loadIntents: {},
    saveMovementLoadIntent: jest.fn(() => true),
    bandLadder: [],
    saveBandLevel: jest.fn(),
    deleteBandLevel: jest.fn(),
    oneRepMaxes: { 2: 120 },
    saveOneRepMax: jest.fn(() => true),
    lastLoggedLoads: { 4: 100 },
    lastLoggedSetDetails: { 4: { loadKg: 100, reps: 5, date: '2026-12-12', timeS: null, perDumbbell: false } },
    hasDemoHistory: false,
    biometricsStatus: 'idle',
    syncBiometrics: jest.fn(),
    requestBiometricsAccess: jest.fn(),
    profileSlots: [{ slotId: 1, name: 'Main', isActive: true }],
    switchProfile: jest.fn(),
    wipeActiveBlockState: jest.fn(),
    resetTrainingData: jest.fn(),
    switchAthlete: jest.fn(() => Promise.resolve(true)),
    createAthlete: jest.fn(() => Promise.resolve(true)),
    renameAthleteEntry: jest.fn(() => Promise.resolve(true)),
    deleteAthlete: jest.fn(() => Promise.resolve(true)),
    advancedToolsUnlocked: false,
    setAdvancedToolsUnlocked: jest.fn(),
    vector: {
      date: TODAY,
      readiness_score: 78,
      hrv_component: 80,
      load_component: 75,
      sleep_component: 82,
      spo2_component: 90,
      acwr: 1.0,
      acute_load_kg: 3200,
      chronic_load_kg: 3100,
      ln_rmssd: 4.1,
      hrv_z: 0.3,
      sleep_efficiency_pct: 87,
      spo2_night_mean: 97,
      computed_at_ms: 1,
    },
    trend: [
      { date: '2026-12-15', readiness_score: 74 },
      { date: '2026-12-16', readiness_score: 78 },
    ],
    prescription: {
      forDate: TODAY,
      source: 'policy',
      vector: { load_modifier: 1, set_modifier: 0, rpe_cap: 8.5 },
      report: null,
    },
    profileNotes: [],
    triageReady: true,
    triaging: false,
    lastTriage: null,
    session: null,
    runner: null,
    preparation: null,
    substitution: null,
    sessionPlan: [],
    sessionMode: 'guided',
    todayPlan: {
      plannedSessionId: 2,
      focus: 'lower',
      phase: 'accumulation',
      slots: [
        {
          plannedSlotId: 20,
          slotIndex: 0,
          movementId: 2,
          movementName: 'Barbell Back Squat',
          sets: 3,
          reps: 5,
          target: { kind: 'reps', reps: 5 },
          targetRpe: 8,
          overrideLoadKg: null,
          overrideReason: null,
        },
      ],
    },
    block: { blockId: 1, startDate: '2026-12-14', objective: 'strength', createdAtMs: 1 },
    blockMeta: { schemaType: 'LINEAR', macroBlockIndex: 1, macroPhase: 'gpp', peakShifted: false },
    blockSessions: [
      { plannedSessionId: 1, weekIndex: 1, dayIndex: 1, focus: 'full', phase: 'accumulation', sessionDate: '2026-12-14', slotCount: 2, completionStatus: 'complete' },
      { plannedSessionId: 2, weekIndex: 1, dayIndex: 3, focus: 'lower', phase: 'accumulation', sessionDate: '2026-12-16', slotCount: 1, completionStatus: null },
      { plannedSessionId: 3, weekIndex: 1, dayIndex: 5, focus: 'upper', phase: 'accumulation', sessionDate: '2026-12-18', slotCount: 2, completionStatus: null },
    ],
    hasArchivedBlock: false,
    program: {
      programId: 1,
      objective: 'strength',
      startDate: '2026-12-14',
      horizonKind: 'weeks',
      requestedReviewDate: null,
      plannedEndDate: '2027-03-08',
      plannedBlockCount: 3,
      startingMacroBlockIndex: 1,
      schemaType: 'LINEAR',
      status: 'active',
      currentSequenceIndex: 1,
      days: [
        { dayIndex: 1, focus: 'full' },
        { dayIndex: 3, focus: 'lower' },
        { dayIndex: 5, focus: 'upper' },
      ],
      movementPreferences: [],
      slotOverrides: [],
      routineAssignments: [],
    },
    suspension: null,
    returnCheckin: null,
    confirmReturnCheckin: jest.fn(),
    dismissReturnCheckin: jest.fn(),
    earlierOpenSessions: [],
    pendingAutopilotAdjustments: [],
    warmupPresets: [],
    warmupSessionTypeAssignments: {},
    plannedSessionWarmupOverrides: {},
    focus: null,
    goals: [],
    goalMovements: {},
    sport: null,
    sportWorkload: { source: 'none', sessionsPerWeek: 0, hardSessionsPerWeek: 0, totalMinutesPerWeek: 0 },
    blockEmphasis: null,
    activityLedger: { definitions: [], series: [], occurrences: [] },
    routineTemplates: [],
    movements: sampleMovements,
    niggles: [],
    activePriorExperienceMovementIds: [],
    movementAvailabilityRevision: 0,
    getMovementAvailabilityVerdicts: jest.fn(() => sampleMovements.map((m) => ({
      movementId: m.movement_id,
      state: 'available',
      reasons: [],
    }))),
    resolveGoalRung: jest.fn(() => null),
    boot: jest.fn(),
    refreshVector: jest.fn(),
    loadDemoAthlete: jest.fn(() => 'loaded'),
    generateNewBlock: jest.fn(),
    loadSessionSlots: jest.fn(() => [
      {
        plannedSlotId: 20,
        slotIndex: 0,
        movementId: 2,
        movementName: 'Barbell Back Squat',
        sets: 3,
        reps: 5,
        target: { kind: 'reps', reps: 5 },
        targetRpe: 8,
        overrideLoadKg: null,
        overrideReason: null,
      },
    ]),
    reportSubjective: jest.fn(() => Promise.resolve(true)),
    startSession: jest.fn(),
    previewTrainingProgram: jest.fn(() => ({
      objective: 'strength',
      startDate: TODAY,
      requestedReviewDate: null,
      plannedEndDate: '2027-03-08',
      plannedBlockCount: 3,
      schemaType: 'LINEAR',
      days: [{ dayIndex: 1, focus: 'full' }, { dayIndex: 3, focus: 'lower' }, { dayIndex: 5, focus: 'upper' }],
      plan: { sessions: [], warnings: [], timeBudget: { sessions: [], conflicts: [] } },
    })),
    createTrainingProgram: jest.fn(() => true),
    updateProgramPreferences: jest.fn(() => true),
    previewNextProgramBlock: jest.fn(() => null),
    continueTrainingProgram: jest.fn(),
    archiveTrainingProgram: jest.fn(),
    beginSuspension: jest.fn(),
    endSuspension: jest.fn(),
    loadRecentOutcomes: jest.fn(() => []),
    loadMeasuredHistory: jest.fn(() => []),
    loadSessionSummaryFacts: jest.fn(() => ({ durationMin: 35, exercises: [], previousSets: [], skippedExercises: [] })),
    loadLatestComparableChange: jest.fn(() => null),
    importHistory: jest.fn(),
    saveBodyweight: jest.fn(),
    saveFocus: jest.fn(() => true),
    saveGoal: jest.fn(() => true),
    setGoalStatus: jest.fn(() => true),
    recordGoalObservation: jest.fn(() => true),
    removeGoalObservation: jest.fn(() => true),
    saveSport: jest.fn(() => true),
    refreshSport: jest.fn(),
    saveWarmupPreset: jest.fn(() => true),
    deleteWarmupPreset: jest.fn(() => true),
    setWarmupSessionTypeAssignment: jest.fn(),
    logSet: jest.fn(),
    editSet: jest.fn(),
    endSession: jest.fn(),
    runnerHalt: jest.fn(),
    skipSlot: jest.fn(),
    setRunnerRestOverride: jest.fn(),
    skipRunnerRest: jest.fn(),
    completeRunnerRest: jest.fn(),
    resolveSlotLoad: jest.fn(() => ({ source: 'history', initialLoadKg: 92.5, advisoryKg: 92.5, advisoryKind: 'history' })),
    slotLoadCopyFacts: jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: 100 })),
    ...overrides,
  };
}

function makeBackupState(overrides = {}) {
  return {
    status: 'idle',
    message: null,
    preview: null,
    startupSafe: true,
    recoveryAvailable: false,
    lastSuccessfulBackupAt: null,
    restoreRevision: 0,
    createBackup: jest.fn(),
    chooseRestore: jest.fn(),
    reviewRecovery: jest.fn(),
    confirmRestore: jest.fn(),
    cancelRestore: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  mockState = makeBaseState();
  mockBackupState = makeBackupState();
});

describe('Area 1 — Plan dated weekly rows, full names, rest days, Review week & pre-save scope', () => {
  test('renders dated weekly rows with full names, explicit Rest day, Today marker, zero FUL/LWR/UPR inside this week, and opens movements on tap', () => {
    render(<BlockScreen />);
    const thisWeek = screen.getByTestId('plan-this-week');
    const weekTexts = textsInOrder(thisWeek);

    // Negative invariant: cryptic abbreviations must never appear in this week's dated rows.
    for (const abbrev of ['FUL', 'LWR', 'UPR']) {
      expect(weekTexts).not.toContain(abbrev);
    }

    // Full session names + explicit rest days + clear Today row.
    expect(within(thisWeek).getByText('Full')).toBeOnTheScreen();
    expect(within(thisWeek).getByText('Lower')).toBeOnTheScreen();
    expect(within(thisWeek).getByText('Upper')).toBeOnTheScreen();
    expect(within(thisWeek).getAllByText('Rest day').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByTestId('plan-week-today-row')).toBeOnTheScreen();

    // Tapping a planned dated row reveals its movements inline.
    fireEvent.press(screen.getByTestId('plan-week-day-2026-12-16'));
    expect(screen.getByText('Barbell Back Squat')).toBeOnTheScreen();

    // 4-week view remains reachable below This week.
    expect(screen.getByText('Four-week trajectory')).toBeOnTheScreen();
  });

  test('shows "Review week" when a week or block review decision is due, and hides it when halted', () => {
    mockState = makeBaseState({
      blockSessions: [
        { plannedSessionId: 1, weekIndex: 1, dayIndex: 1, focus: 'full', phase: 'accumulation', sessionDate: '2026-12-14', slotCount: 2, completionStatus: 'complete' },
        { plannedSessionId: 2, weekIndex: 1, dayIndex: 3, focus: 'lower', phase: 'accumulation', sessionDate: '2026-12-16', slotCount: 1, completionStatus: 'complete' },
      ],
    });
    const view = render(<BlockScreen />);
    const reviewBtn = screen.getByTestId('plan-review-week-button');
    expect(reviewBtn).toHaveTextContent('Review week');

    fireEvent.press(reviewBtn);
    expect(screen.getByTestId('plan-week-review-panel')).toBeOnTheScreen();

    // Safety halt suppresses Review week.
    mockState = makeBaseState({
      blockSessions: [
        { plannedSessionId: 1, weekIndex: 1, dayIndex: 1, focus: 'full', phase: 'accumulation', sessionDate: '2026-12-14', slotCount: 2, completionStatus: 'complete' },
      ],
      lastTriage: {
        kind: 'matched',
        directive: { halt: true, followUp: null, vector: { load_modifier: 0, set_modifier: -99, rpe_cap: 0, coaching_cue: 'Stop.' } },
      },
    });
    view.rerender(<BlockScreen />);
    expect(screen.queryByTestId('plan-review-week-button')).toBeNull();
  });

  test('ProgramSetupScreen shows explicit pre-save scope, affected dates, and unchanged work', () => {
    render(<ProgramSetupScreen editing onComplete={jest.fn()} onCancel={jest.fn()} />);
    const scopeCard = screen.getByTestId('program-presave-scope');
    expect(within(scopeCard).getByText(/Scope/i)).toBeOnTheScreen();
    expect(within(scopeCard).getByText(/Affected dates/i)).toBeOnTheScreen();
    expect(within(scopeCard).getByText(/Unchanged work/i)).toBeOnTheScreen();
  });

  test('does not present an expired block final week as "This week"', () => {
    mockState = makeBaseState({
      today: '2027-01-11',
      block: { blockId: 1, startDate: '2026-12-14', objective: 'strength', createdAtMs: 1 },
      todayPlan: null,
    });
    render(<BlockScreen />);
    expect(screen.queryByTestId('plan-this-week')).toBeNull();
  });

  test('"Review week" opens the weekly review panel instead of silently archiving a review_due program', () => {
    mockState = makeBaseState({
      program: {
        ...makeBaseState().program,
        status: 'review_due',
      },
    });
    render(<BlockScreen />);
    fireEvent.press(screen.getByTestId('plan-review-week-button'));
    const panel = screen.getByTestId('plan-week-review-panel');
    expect(panel).toBeOnTheScreen();
    expect(mockState.archiveTrainingProgram).not.toHaveBeenCalled();
    expect(mockState.continueTrainingProgram).not.toHaveBeenCalled();
    // For a review_due program, the weekly review panel omits Manage block / Manage program
    // so the athlete uses the explicit "Reassess goal" card instead of hitting a blocked create form.
    expect(within(panel).queryByText('Manage block')).toBeNull();
    expect(within(panel).queryByText('Manage program')).toBeNull();
    expect(within(panel).getByText('Close review')).toBeOnTheScreen();
  });
});

describe('Area 2 — Ready schedule-first, stale/missing signals, one-time vs persistent detail', () => {
  test('leads with schedule first on training and rest days, distinguishes scheduled rest from recovery, and keeps halt #1', () => {
    // 1. Scheduled rest day: schedule card leads and names next workout + distinguishes rest from recovery.
    mockState = makeBaseState({ todayPlan: null });
    const view = render(<ReadinessScreen onOpenCoach={jest.fn()} />);
    const scheduleCard = screen.getByTestId('readiness-schedule-card');
    expect(within(scheduleCard).getByText(/Scheduled rest day/i)).toBeOnTheScreen();
    expect(within(scheduleCard).getByText(/separate from low-readiness recovery/i)).toBeOnTheScreen();
    expect(within(scheduleCard).getByText(/Upper/i)).toBeOnTheScreen();

    // 2. Training day: schedule card appears BEFORE readiness recommendation title.
    mockState = makeBaseState();
    view.rerender(<ReadinessScreen onOpenCoach={jest.fn()} />);
    const texts = textsInOrder(view.toJSON());
    const scheduleIdx = texts.findIndex((t) => /Scheduled today/i.test(t));
    const readyIdx = texts.indexOf('Ready to train');
    expect(scheduleIdx).toBeGreaterThan(-1);
    expect(readyIdx).toBeGreaterThan(scheduleIdx);

    // 3. Safety halt remains above schedule.
    mockState = makeBaseState({
      lastTriage: { kind: 'matched', directive: { halt: true, vector: { coaching_cue: 'Stop.' } } },
    });
    view.rerender(<ReadinessScreen onOpenCoach={jest.fn()} />);
    expect(screen.queryByTestId('readiness-schedule-card')).toBeNull();
    expect(screen.getByText("Resolve today's safety report")).toBeOnTheScreen();
  });

  test('one-time detail expansion does NOT persist preference; "Keep this view" persists readinessDetail="full"', () => {
    mockState = makeBaseState({
      uiPreferences: {
        sessionModeOverride: null,
        readinessDetail: 'summary',
        restTimerEnabled: true,
        descriptionMode: 'compact',
        textScale: 'system',
      },
      vector: {
        ...makeBaseState().vector,
        date: '2026-12-14', // earlier than today (stale)
        hrv_z: null,
      },
      biometricsStatus: 'denied',
    });
    render(<ReadinessScreen onOpenCoach={jest.fn()} />);
    fireEvent.press(screen.getByLabelText('Why this recommendation'));

    // Stale date, missing HRV, and denied biometrics are explained honestly.
    const signalStatus = screen.getByTestId('readiness-signal-status');
    expect(within(signalStatus).getByText(/stale/i)).toBeOnTheScreen();
    expect(within(signalStatus).getByText(/HRV/i)).toBeOnTheScreen();

    // One-time inspect reveals raw metrics without calling saveUiPreferences.
    expect(screen.queryByTestId('readiness-onetime-metrics')).toBeNull();
    fireEvent.press(screen.getByTestId('readiness-inspect-once'));
    expect(screen.getByTestId('readiness-onetime-metrics')).toBeOnTheScreen();
    expect(mockState.saveUiPreferences).not.toHaveBeenCalled();

    // Separate "Keep this view" persists readinessDetail: 'full'.
    fireEvent.press(screen.getByTestId('readiness-keep-view'));
    expect(mockState.saveUiPreferences).toHaveBeenCalledWith({ readinessDetail: 'full' });
  });

  test('never infers a missing HRV baseline from null HRV and never references absent CONNECT/TRY AGAIN controls', () => {
    const { Platform } = require('react-native');
    const originalOs = Platform.OS;
    try {
      // 1. Android: null HRV states unavailable (never "no scored baseline yet"), and idle/denied never mention CONNECT or TRY AGAIN.
      Platform.OS = 'android';
      mockState = makeBaseState({
        vector: { ...makeBaseState().vector, hrv_z: null, sleep_efficiency_pct: 87 },
        biometricsStatus: 'idle',
      });
      const view = render(<ReadinessScreen onOpenCoach={jest.fn()} />);
      fireEvent.press(screen.getByLabelText('Why this recommendation'));
      let statusTexts = textsInOrder(screen.getByTestId('readiness-signal-status')).join(' ');
      expect(statusTexts).not.toMatch(/no scored baseline yet/i);
      expect(statusTexts).not.toContain('CONNECT');
      expect(statusTexts).not.toContain('TRY AGAIN');

      mockState = makeBaseState({
        vector: { ...makeBaseState().vector, hrv_z: null, sleep_efficiency_pct: 87 },
        biometricsStatus: 'denied',
      });
      view.rerender(<ReadinessScreen onOpenCoach={jest.fn()} />);
      statusTexts = textsInOrder(screen.getByTestId('readiness-signal-status')).join(' ');
      expect(statusTexts).not.toContain('TRY AGAIN');
      expect(statusTexts).not.toContain('CONNECT');

      // 2. iOS: HRV is not read on iPhone (never "no scored baseline yet"), and denied must not claim permission was "not granted".
      Platform.OS = 'ios';
      mockState = makeBaseState({
        vector: { ...makeBaseState().vector, hrv_z: null, sleep_efficiency_pct: 87 },
        biometricsStatus: 'denied',
      });
      view.rerender(<ReadinessScreen onOpenCoach={jest.fn()} />);
      statusTexts = textsInOrder(screen.getByTestId('readiness-signal-status')).join(' ');
      expect(statusTexts).not.toMatch(/no scored baseline yet/i);
      expect(statusTexts).toMatch(/HRV is not read on iPhone/i);
      expect(statusTexts).not.toMatch(/not granted/i);
      expect(statusTexts).not.toContain('TRY AGAIN');
      expect(statusTexts).toMatch(/The Apple Health request did not complete/i);
    } finally {
      Platform.OS = originalOs;
    }
  });
});

describe('Area 3 — Progress comparable change, sparse-data honesty, separation, empty route & demo provenance', () => {
  test('empty state offers route to Plan and never invents a comparison', () => {
    const onOpenPlan = jest.fn();
    mockState = makeBaseState({ loadRecentOutcomes: jest.fn(() => []) });
    render(<ProgressScreen onOpenPlan={onOpenPlan} />);

    expect(screen.getByTestId('progress-outcomes-none')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-comparable-change')).toBeNull();
    fireEvent.press(screen.getByTestId('progress-empty-open-plan'));
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
  });

  test('renders one genuine comparable change with units, dates, and source, separates records/measures/trends, and marks demo provenance only from DB demo state', () => {
    mockState = makeBaseState({
      athletes: [{ id: 'default', name: 'Alex', dbName: 'athlete_kinetics.db' }],
      hasDemoHistory: true,
      loadRecentOutcomes: jest.fn(() => [
        { sessionId: 12, outcomeKind: 'followed_plan', finalizedAtMs: Date.UTC(2026, 11, 16, 10, 0), focus: 'lower', originKind: 'planned', exerciseCount: 2, loggedSetCount: 6 },
        { sessionId: 11, outcomeKind: 'followed_plan', finalizedAtMs: Date.UTC(2026, 11, 12, 10, 0), focus: 'lower', originKind: 'planned', exerciseCount: 2, loggedSetCount: 6 },
      ]),
      loadLatestComparableChange: jest.fn(() => ({
        sessionId: 12,
        sessionDate: '2026-12-16',
        priorSessionDate: '2026-12-12',
        movementId: 2,
        movementName: 'Barbell Back Squat',
        metric: 'load_kg',
        unit: 'kg',
        currentValue: 102.5,
        priorValue: 100,
        delta: 2.5,
        source: 'From your training log',
      })),
    });
    const view = render(<ProgressScreen />);

    expect(screen.getByTestId('progress-demo-provenance')).toBeOnTheScreen();
    const changeCard = screen.getByTestId('progress-comparable-change');
    expect(within(changeCard).getByText(/Barbell Back Squat/)).toBeOnTheScreen();
    expect(within(changeCard).getByText(/102\.5 kg/)).toBeOnTheScreen();
    expect(within(changeCard).getByText(/100 kg/)).toBeOnTheScreen();
    expect(within(changeCard).getByText(/From your training log/)).toBeOnTheScreen();

    // Distinct disclosures for Personal records, Measured days, and Trend windows.
    expect(screen.getByTestId('progress-records-disclosure')).toBeOnTheScreen();
    expect(screen.getByTestId('progress-measured-days-disclosure')).toBeOnTheScreen();
    expect(screen.getByTestId('progress-trend-window-disclosure')).toBeOnTheScreen();

    // Name alone ("Demo Athlete") without verified DB demo provenance must NOT render the demo banner.
    mockState = makeBaseState({
      athletes: [{ id: 'default', name: 'Demo Athlete', dbName: 'athlete_kinetics.db' }],
      hasDemoHistory: false,
      loadRecentOutcomes: jest.fn(() => [
        { sessionId: 12, outcomeKind: 'followed_plan', finalizedAtMs: Date.UTC(2026, 11, 16, 10, 0), focus: 'lower', originKind: 'planned', exerciseCount: 1, loggedSetCount: 3 },
      ]),
    });
    view.rerender(<ProgressScreen />);
    expect(screen.queryByTestId('progress-demo-provenance')).toBeNull();
  });

  test('sparse single session shows honest absence with zero fabricated comparison', () => {
    mockState = makeBaseState({
      loadRecentOutcomes: jest.fn(() => [
        { sessionId: 12, outcomeKind: 'followed_plan', finalizedAtMs: Date.UTC(2026, 11, 16, 10, 0), focus: 'lower', originKind: 'planned', exerciseCount: 1, loggedSetCount: 3 },
      ]),
      loadLatestComparableChange: jest.fn(() => null),
    });
    render(<ProgressScreen />);
    expect(screen.queryByTestId('progress-demo-provenance')).toBeNull();
    expect(screen.queryByTestId('progress-comparable-change')).toBeNull();
    expect(screen.getByTestId('progress-comparison-sparse')).toBeOnTheScreen();
  });
});

describe('Area 4 — Library name-first search, planned/recent sections, detail ordering & locked animations', () => {
  test('searching "squat" ranks primary squat movements ahead of Bulgarian Split Squat, with planned squat first', () => {
    render(<LibraryScreenV2 />);
    fireEvent.changeText(screen.getByLabelText('Search movements'), 'squat');

    const texts = textsInOrder(screen.getByTestId('library-list'));
    const backSquatIdx = texts.indexOf('Barbell Back Squat');
    const boxSquatIdx = texts.indexOf('Box Squat');
    const splitSquatIdx = texts.indexOf('Bulgarian Split Squat');

    expect(backSquatIdx).toBeGreaterThan(-1);
    expect(boxSquatIdx).toBeGreaterThan(-1);
    expect(splitSquatIdx).toBeGreaterThan(-1);
    // Primary squats rank ahead of lunge-pattern Bulgarian Split Squat, and planned Barbell Back Squat leads.
    expect(backSquatIdx).toBeLessThan(splitSquatIdx);
    expect(boxSquatIdx).toBeLessThan(splitSquatIdx);
    expect(backSquatIdx).toBeLessThan(boxSquatIdx);
  });

  test('empty search highlights planned movements and recent eligible movements while excluding teaching-only from Recent movements', () => {
    mockState = makeBaseState({
      lastLoggedLoads: { 4: 100, 1: 20 }, // 1 is poisoned as teaching_only below
      lastLoggedSetDetails: {
        4: { loadKg: 100, reps: 5, date: '2026-12-12', timeS: null, perDumbbell: false },
        1: { loadKg: 20, reps: 8, date: '2026-12-12', timeS: null, perDumbbell: true },
      },
      getMovementAvailabilityVerdicts: jest.fn(() => [
        { movementId: 1, state: 'teaching_only', reasons: ['tier'] },
        { movementId: 2, state: 'available', reasons: [] },
        { movementId: 3, state: 'available', reasons: [] },
        { movementId: 4, state: 'available', reasons: [] },
      ]),
    });
    render(<LibraryScreenV2 />);
    const listTexts = textsInOrder(screen.getByTestId('library-list'));
    const planHeaderIdx = listTexts.indexOf('In your plan');
    const recentHeaderIdx = listTexts.indexOf('Recent movements');
    const squatSectionIdx = listTexts.indexOf('Squat Pattern');

    expect(planHeaderIdx).toBeGreaterThan(-1);
    expect(recentHeaderIdx).toBeGreaterThan(planHeaderIdx);
    // Barbell Back Squat (planned) sits under In your plan; Deadlift (available recent) sits under Recent movements.
    expect(listTexts.indexOf('Barbell Back Squat')).toBeGreaterThan(planHeaderIdx);
    expect(listTexts.indexOf('Barbell Back Squat')).toBeLessThan(recentHeaderIdx);
    expect(listTexts.indexOf('Deadlift')).toBeGreaterThan(recentHeaderIdx);
    // Poisoned teaching-only Bulgarian Split Squat must NOT appear in Recent movements.
    if (squatSectionIdx > -1) {
      expect(listTexts.indexOf('Bulgarian Split Squat')).toBeGreaterThan(recentHeaderIdx);
    }
    expect(listTexts.indexOf('Bulgarian Split Squat')).toBeGreaterThan(listTexts.indexOf('Lunge / Single Leg'));
  });

  test('movement detail orders eligibility, approved cue, and setup before secondary metadata, keeping unreviewed animations locked', () => {
    render(<LibraryScreenV2 initialMovementId={2} />);
    const detailTexts = textsInOrder(screen.getByTestId('library-detail-scroll'));
    const eligibilityIdx = detailTexts.findIndex((t) => /Eligible for your plan/i.test(t));
    const cuesIdx = detailTexts.indexOf('Coaching Cues');
    const setupIdx = detailTexts.indexOf('Execution Instructions');
    const metaIdx = detailTexts.indexOf('COMPOUND');
    const targetsIdx = detailTexts.findIndex((t) => t.startsWith('Targets:'));

    expect(eligibilityIdx).toBeGreaterThan(-1);
    expect(cuesIdx).toBeGreaterThan(eligibilityIdx);
    expect(setupIdx).toBeGreaterThan(cuesIdx);
    expect(metaIdx).toBeGreaterThan(setupIdx);
    expect(targetsIdx).toBeGreaterThan(setupIdx);
    // Unreviewed movement (planned) must never render an animation preview.
    expect(screen.queryByTestId('movement-preview-figure')).toBeNull();
  });

  test('excludes teaching-only planned movements from "In your plan" and years-old logs from "Recent movements"', () => {
    mockState = makeBaseState({
      lastLoggedLoads: { 3: 60, 4: 100 },
      lastLoggedSetDetails: {
        3: { loadKg: 60, reps: 5, date: '2024-01-05', timeS: null, perDumbbell: false }, // years old
        4: { loadKg: 100, reps: 5, date: '2026-12-12', timeS: null, perDumbbell: false }, // within 21-day window
      },
      // Movement 2 is in todayPlan, but poisoned as teaching_only under All / Learn.
      getMovementAvailabilityVerdicts: jest.fn(() => [
        { movementId: 1, state: 'available', reasons: [] },
        { movementId: 2, state: 'teaching_only', reasons: ['equipment'] },
        { movementId: 3, state: 'available', reasons: [] },
        { movementId: 4, state: 'available', reasons: [] },
      ]),
    });
    render(<LibraryScreenV2 />);
    const listTexts = textsInOrder(screen.getByTestId('library-list'));

    // Planned but teaching_only movement 2 must NOT create or appear in "In your plan".
    expect(listTexts).not.toContain('In your plan');
    // Recent movement 4 (Dec 12) IS in "Recent movements", while 2024 Box Squat stays in Squat Pattern.
    const recentIdx = listTexts.indexOf('Recent movements');
    const squatIdx = listTexts.indexOf('Squat Pattern');
    expect(recentIdx).toBeGreaterThan(-1);
    expect(squatIdx).toBeGreaterThan(recentIdx);
    expect(listTexts.indexOf('Deadlift')).toBeGreaterThan(recentIdx);
    expect(listTexts.indexOf('Deadlift')).toBeLessThan(squatIdx);
    expect(listTexts.indexOf('Box Squat')).toBeGreaterThan(squatIdx);
    expect(listTexts.indexOf('Barbell Back Squat')).toBeGreaterThan(squatIdx);
  });
});

describe('Area 5 — Profile compact index, 4 manual day-one pins (zero automatic learning) & SessionScreen wiring', () => {
  test('Profile shows compact index with per-area Edit buttons (>= 56pt), 4 manual pins, and zero automatic learning controls', () => {
    render(<ProfileScreen />);

    const index = screen.getByTestId('profile-compact-index');
    expect(index).toBeOnTheScreen();

    for (const id of [
      'profile-index-edit-training',
      'profile-index-edit-equipment',
      'profile-index-edit-display',
      'profile-index-edit-shortcuts',
      'profile-index-edit-health',
      'profile-index-edit-history',
    ]) {
      const btn = screen.getByTestId(id);
      const flat = StyleSheet.flatten(btn.props.style) ?? {};
      expect(flat.minHeight).toBeGreaterThanOrEqual(theme.touch.min);
    }

    // Pressing Edit Shortcuts opens the Shortcuts disclosure with all 4 manual pins.
    fireEvent.press(screen.getByTestId('profile-index-edit-shortcuts'));
    expect(screen.getByTestId('manual-pin-rest-controls')).toBeOnTheScreen();
    expect(screen.getByTestId('manual-pin-form-cues')).toBeOnTheScreen();
    expect(screen.getByTestId('manual-pin-load-history')).toBeOnTheScreen();
    expect(screen.getByTestId('manual-pin-direct-effort')).toBeOnTheScreen();

    // Negative invariant: zero automatic learning toggles or prompts in WO-UI-POLISH-04.
    expect(screen.queryByText(/Suggest shortcuts on this phone/i)).toBeNull();
    expect(screen.queryByText(/Keep rest controls handy\?/i)).toBeNull();

    // Toggling Rest controls calls setManualPin('restControls', true).
    fireEvent.press(screen.getByTestId('manual-pin-rest-controls'));
    expect(mockState.setManualPin).toHaveBeenCalledWith('restControls', true);
  });

  test('Profile index preserves unknown Apple Health permission on iOS and anchors Training edit before Objective controls', () => {
    const { Platform } = require('react-native');
    const originalOs = Platform.OS;
    try {
      Platform.OS = 'ios';
      mockState = makeBaseState({ biometricsStatus: 'ready' });
      const view = render(<ProfileScreen />);
      const indexTexts = textsInOrder(screen.getByTestId('profile-compact-index')).join(' ');
      expect(indexTexts).toContain('Access requested');
      expect(indexTexts).not.toContain('Active');

      // Training scroll anchor wraps the core training settings (1 · OBJECTIVE) before EQUIPMENT INVENTORY.
      const trainingAnchor = screen.getByTestId('profile-training-controls-anchor');
      expect(within(trainingAnchor).getByText('1 · OBJECTIVE')).toBeOnTheScreen();

      // Android ready still shows Connected.
      Platform.OS = 'android';
      view.rerender(<ProfileScreen />);
      expect(textsInOrder(screen.getByTestId('profile-compact-index')).join(' ')).toContain('Connected');
    } finally {
      Platform.OS = originalOs;
    }
  });

  test('SessionScreen honors manual pins for form cues, dated load history, direct effort, and rest controls without altering rest duration', () => {
    const activeSlot = {
      sessionPlanSlotId: 10,
      movementId: 4,
      plannedSets: 3,
      plannedReps: 5,
      target: { kind: 'reps', reps: 5 },
      provenanceKind: 'planned',
      targetRpe: 8,
      sourcePlannedSlotId: 10,
      originalMovementId: null,
      originalSessionDate: null,
      overrideLoadKg: null,
      overrideReason: null,
    };

    // 1. Working set with formCues, loadHistory, directEffort pinned.
    mockState = makeBaseState({
      manualPins: { restControls: true, formCues: true, loadHistory: true, directEffort: true },
      session: { sessionId: 5, date: TODAY, startedAtMs: 1000, sets: [] },
      sessionPlan: [activeSlot],
      runner: {
        phase: 'working',
        slotIndex: 0,
        slots: [{ sessionPlanSlotId: 10, movementId: 4, movementName: 'Deadlift', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 }],
        slotSetCounts: [0],
        skippedSessionPlanSlotIds: [],
        restSecondsTarget: null,
        restStartedAtMs: null,
        restSecondsOverride: null,
      },
    });
    const view = render(<SessionScreen />);

    expect(within(screen.getByTestId('session-pinned-form-cues')).getByText('Push the floor away while keeping the bar close.')).toBeOnTheScreen();
    expect(screen.queryByTestId('movement-preview-figure')).toBeNull();
    expect(screen.getByTestId('session-pinned-load-history')).toHaveTextContent(/5 reps at 100\.0 kg/);
    expect(screen.getByTestId('direct-rpe-block')).toBeOnTheScreen();

    // 2. Resting state: unpinned hides pinned rest bar; pinned expands rest controls without changing prescribed duration.
    const restingBase = {
      session: {
        sessionId: 5,
        date: TODAY,
        startedAtMs: 1000,
        sets: [{ set_id: 1, movement_id: 4, movement_name: 'Deadlift', set_index: 1, reps: 5, load_kg: 100, rpe: 8, tonnage_kg: 500, session_plan_slot_id: 10, timeS: null, bandLevel: null }],
      },
      sessionPlan: [activeSlot],
      runner: {
        phase: 'resting',
        slotIndex: 0,
        slots: [{ sessionPlanSlotId: 10, movementId: 4, movementName: 'Deadlift', sets: 3, target: { kind: 'reps', reps: 5 }, targetRpe: 8 }],
        slotSetCounts: [1],
        skippedSessionPlanSlotIds: [],
        restSecondsTarget: 120,
        restStartedAtMs: Date.now(),
        restSecondsOverride: 120,
      },
    };
    mockState = makeBaseState({
      manualPins: { restControls: false, formCues: false, loadHistory: false, directEffort: false },
      ...restingBase,
    });
    view.rerender(<SessionScreen />);
    expect(screen.queryByTestId('session-pinned-rest-controls')).toBeNull();
    expect(screen.getByTestId('session-rest-between')).toHaveTextContent('Rest between sets: 2:00');

    mockState = makeBaseState({
      manualPins: { restControls: true, formCues: false, loadHistory: false, directEffort: false },
      ...restingBase,
    });
    view.rerender(<SessionScreen />);

    expect(screen.getByTestId('session-pinned-rest-controls')).toBeOnTheScreen();
    expect(screen.getByTestId('session-rest-between')).toHaveTextContent('Rest between sets: 2:00');
  });

  test('SessionScreen Load History never labels a timed set as "1 rep" and never mislabels barbell history as "per dumbbell"', () => {
    const mixedMovement = {
      ...sampleMovements[1],
      movement_id: 5,
      name: 'Split Lunge Press',
      baseName: 'Split Lunge Press',
      supportedPrefixes: ['BB', 'DB'],
    };
    const timedMovement = {
      ...sampleMovements[3],
      movement_id: 6,
      name: 'Plank Hold',
      baseName: 'Plank Hold',
      loggingMode: 'time',
      supportedPrefixes: ['Bodyweight'],
      timePolicy: { kind: 'hold', defaultSeconds: 45, minSeconds: 15, maxSeconds: 120, incrementSeconds: 5 },
    };

    // 1. Timed slot with timed last set: must NOT show "1 rep".
    const timedSlot = {
      sessionPlanSlotId: 20,
      movementId: 6,
      plannedSets: 3,
      plannedReps: 1,
      target: { kind: 'time', seconds: 45 },
      provenanceKind: 'planned',
      targetRpe: 7.5,
      sourcePlannedSlotId: 20,
      originalMovementId: null,
      originalSessionDate: null,
      overrideLoadKg: null,
      overrideReason: null,
    };
    mockState = makeBaseState({
      movements: [...sampleMovements, mixedMovement, timedMovement],
      manualPins: { restControls: false, formCues: false, loadHistory: true, directEffort: false },
      lastLoggedLoads: { 6: 0 },
      lastLoggedSetDetails: { 6: { loadKg: 0, reps: 1, date: '2026-12-12', timeS: 45, perDumbbell: false } },
      session: { sessionId: 5, date: TODAY, startedAtMs: 1000, sets: [] },
      sessionPlan: [timedSlot],
      runner: {
        phase: 'working',
        slotIndex: 0,
        slots: [{ sessionPlanSlotId: 20, movementId: 6, movementName: 'Plank Hold', sets: 3, target: { kind: 'time', seconds: 45 }, targetRpe: 7.5 }],
        slotSetCounts: [0],
        skippedSessionPlanSlotIds: [],
        restSecondsTarget: null,
        restStartedAtMs: null,
        restSecondsOverride: null,
      },
    });
    const view = render(<SessionScreen />);
    const timedHistory = screen.queryByTestId('session-pinned-load-history');
    if (timedHistory !== null) {
      expect(timedHistory).not.toHaveTextContent(/1 rep/i);
    }

    // 2. Ambiguous BB+DB movement switched to DB while earlier set was BB (perDumbbell: false):
    // must show verified barbell unit ("80.0 kg"), NEVER "80.0 kg per dumbbell".
    const mixedSlot = {
      sessionPlanSlotId: 21,
      movementId: 5,
      plannedSets: 3,
      plannedReps: 8,
      target: { kind: 'reps', reps: 8 },
      provenanceKind: 'planned',
      targetRpe: 8,
      sourcePlannedSlotId: 21,
      originalMovementId: null,
      originalSessionDate: null,
      overrideLoadKg: null,
      overrideReason: null,
    };
    mockState = makeBaseState({
      movements: [...sampleMovements, mixedMovement, timedMovement],
      loadIntents: { 5: 'DB' },
      manualPins: { restControls: false, formCues: false, loadHistory: true, directEffort: false },
      lastLoggedLoads: { 5: 80 },
      lastLoggedSetDetails: { 5: { loadKg: 80, reps: 8, date: '2026-12-12', timeS: null, perDumbbell: false } },
      session: { sessionId: 5, date: TODAY, startedAtMs: 1000, sets: [] },
      sessionPlan: [mixedSlot],
      runner: {
        phase: 'working',
        slotIndex: 0,
        slots: [{ sessionPlanSlotId: 21, movementId: 5, movementName: 'Split Lunge Press', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 }],
        slotSetCounts: [0],
        skippedSessionPlanSlotIds: [],
        restSecondsTarget: null,
        restStartedAtMs: null,
        restSecondsOverride: null,
      },
    });
    view.rerender(<SessionScreen />);
    const mixedHistory = screen.getByTestId('session-pinned-load-history');
    expect(mixedHistory).toHaveTextContent(/80\.0 kg/);
    expect(mixedHistory).not.toHaveTextContent(/per dumbbell/i);

    // 3. Ambiguous BB+DB movement with unverified historical implement (perDumbbell: null):
    // omits load history rather than guessing a unit.
    mockState = makeBaseState({
      movements: [...sampleMovements, mixedMovement, timedMovement],
      loadIntents: { 5: 'DB' },
      manualPins: { restControls: false, formCues: false, loadHistory: true, directEffort: false },
      lastLoggedLoads: { 5: 80 },
      lastLoggedSetDetails: { 5: { loadKg: 80, reps: 8, date: '2026-12-12', timeS: null, perDumbbell: null } },
      session: { sessionId: 5, date: TODAY, startedAtMs: 1000, sets: [] },
      sessionPlan: [mixedSlot],
      runner: {
        phase: 'working',
        slotIndex: 0,
        slots: [{ sessionPlanSlotId: 21, movementId: 5, movementName: 'Split Lunge Press', sets: 3, target: { kind: 'reps', reps: 8 }, targetRpe: 8 }],
        slotSetCounts: [0],
        skippedSessionPlanSlotIds: [],
        restSecondsTarget: null,
        restStartedAtMs: null,
        restSecondsOverride: null,
      },
    });
    view.rerender(<SessionScreen />);
    expect(screen.queryByTestId('session-pinned-load-history')).toBeNull();
  });
});
