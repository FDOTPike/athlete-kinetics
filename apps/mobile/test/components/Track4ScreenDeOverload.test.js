import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DEFAULT_PROFILE } from '@ak/inference';

let mockState;

jest.mock('../../src/state/useStore', () => {
  const hook = (selector) => selector(mockState);
  hook.getState = () => mockState;
  return { useStore: hook };
});

import TodayScreen from '../../src/screens/TodayScreen';
import BlockScreen from '../../src/screens/BlockScreen';
import SessionScreen from '../../src/screens/SessionScreen';
import ReadinessScreen from '../../src/screens/ReadinessScreen';
import ProgressScreen from '../../src/screens/ProgressScreen';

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

const TODAY = '2026-12-12';

function makeSlot(overrides = {}) {
  return {
    plannedSlotId: 10,
    sessionPlanSlotId: 10,
    slotIndex: 0,
    movementId: 1,
    movementName: 'Barbell Back Squat',
    pattern: 'squat',
    sets: 3,
    plannedSets: 3,
    target: { kind: 'reps', reps: 5 },
    targetRpe: 8,
    ...overrides,
  };
}

function makeBaseState(overrides = {}) {
  return {
    status: 'ready',
    today: TODAY,
    profile: {
      ...DEFAULT_PROFILE,
      objective: 'strength',
      training_age: 'intermediate',
      weekly_frequency: 4,
      session_duration_cap_min: 60,
      base_rpe_cap: 8.5,
      equipment_inventory: ['barbell', 'squat_rack', 'bench', 'dumbbells'],
    },
    uiPreferences: {
      sessionModeOverride: null,
      readinessDetail: 'summary',
      restTimerEnabled: true,
      descriptionMode: 'compact',
      textScale: 'system',
    },
    vector: {
      date: TODAY,
      readiness_score: 78,
      hrv_z: 0.2,
      sleep_z: 0.1,
      rpe_fatigue_z: 0,
      acwr: 1.0,
      inputs_present: ['hrv', 'sleep'],
    },
    prescription: {
      vector: { load_modifier: 1, set_modifier: 0, rpe_cap: 8.5 },
      source: 'baseline',
      report: null,
    },
    lastTriage: null,
    substitution: null,
    session: null,
    runner: null,
    sessionPlan: [],
    sessionMode: 'guided',
    todayPlan: {
      plannedSessionId: 1,
      focus: 'lower',
      phase: 'accumulation',
      slots: [makeSlot({ plannedSlotId: 10, movementName: 'Barbell Back Squat' })],
    },
    block: { blockId: 1, startDate: '2026-12-07', objective: 'strength', createdAtMs: 1 },
    blockMeta: { schemaType: 'LINEAR', peakShifted: false },
    blockSessions: [
      {
        plannedSessionId: 1,
        weekIndex: 1,
        dayIndex: 1,
        focus: 'lower',
        phase: 'accumulation',
        sessionDate: TODAY,
        slotCount: 1,
        completionStatus: null,
      },
    ],
    hasArchivedBlock: false,
    program: null,
    suspension: null,
    earlierOpenSessions: [],
    pendingAutopilotAdjustments: [],
    warmupPresets: [
      {
        presetId: 1,
        name: 'Lower prep',
        purpose: 'gpp',
        weaknessTarget: null,
        includeRampSets: true,
        items: [],
      },
    ],
    warmupSessionTypeAssignments: {},
    plannedSessionWarmupOverrides: {},
    setPlannedSessionWarmupOverride: jest.fn(),
    freeFormWarmupOverride: null,
    setFreeFormWarmupOverride: jest.fn(),
    focus: null,
    goals: [],
    goalMovements: {},
    sport: null,
    blockEmphasis: {
      inputs: { focus: null, sport: null, workload: null, goalMovements: [] },
      report: { applied: [], skipped: [] },
    },
    activityLedger: {
      series: [
        {
          seriesId: 1,
          displayName: 'BJJ Class',
          localWeekday: 2,
          localStartMinute: 1140,
          timing: 'fixed',
          expectedDurationMin: 60,
          effectiveEndDate: null,
        },
      ],
      occurrences: [],
    },
    routineTemplates: [],
    movements: [
      {
        movement_id: 1,
        name: 'Barbell Back Squat',
        pattern: 'squat',
        difficulty: 'intermediate',
        primary_muscles: ['quads'],
        secondary_muscles: [],
        targetMuscles: ['quads'],
        equipment: ['barbell', 'squat_rack'],
        supportedPrefixes: ['BB'],
        coachingIntent: 'Lower-body squat anchor.',
        setup: 'Brace before descent.',
        cues: 'Drive evenly through midfoot.',
        media: { assetKey: 'movement/barbell-back-squat/demo/v1', status: 'external_fallback', revision: 1, fallbackUrl: 'https://www.youtube.com/watch?v=test' },
      },
    ],
    oneRepMaxes: {},
    bandLadder: [],
    niggles: [],
    athletes: [{ id: 'default', name: 'Default Athlete' }],
    activeAthleteId: 'default',
    error: null,
    loadPreference: 'auto',
    lastLoggedLoads: {},
    lastSessionEffortSummary: null,
    returnCheckin: null,
    todaysReport: null,
    todayPlanEquipmentConflict: jest.fn(() => false),
    todayPlanConflictReason: jest.fn(() => null),
    updateTodayPlannedWorkout: jest.fn(() => true),
    recordedDurationsForFocus: jest.fn(() => []),
    startSession: jest.fn(),
    refreshVector: jest.fn(),
    generateNewBlock: jest.fn(),
    loadSessionSlots: jest.fn(() => [makeSlot()]),
    reportSubjective: jest.fn(() => Promise.resolve()),
    confirmReturnCheckin: jest.fn(),
    dismissReturnCheckin: jest.fn(),
    getMovementAvailabilityVerdicts: jest.fn(() => [{ movementId: 1, state: 'available', reasons: [] }]),
    getTrainingSupportDecision: jest.fn(() => ({ status: 'available', holdIds: [] })),
    previewTrainingProgram: jest.fn(() => ({ plan: { sessions: [] } })),
    previewNextProgramBlock: jest.fn(() => null),
    continueTrainingProgram: jest.fn(),
    archiveTrainingProgram: jest.fn(),
    beginSuspension: jest.fn(),
    endSuspension: jest.fn(),
    loadRecentOutcomes: jest.fn(() => []),
    loadMeasuredHistory: jest.fn(() => []),
    loadSessionSummaryFacts: jest.fn(() => ({ exercises: [] })),
    logSet: jest.fn(),
    endSession: jest.fn(),
    haltSession: jest.fn(),
    skipSlot: jest.fn(),
    resolveSlotLoad: jest.fn(() => ({ source: 'history', initialLoadKg: 60, advisoryKg: null, advisoryKind: null })),
    slotLoadCopyFacts: jest.fn(() => ({ historyFromThisSession: false, advisoryFromThisSession: false, unadjustedHistoryKg: null })),
    ...overrides,
  };
}

beforeEach(() => {
  mockState = makeBaseState();
});

describe('Track 4: Screen de-overload (UI-09 A*, UI-10 A*, UI-11 A*, UI-12 A)', () => {
  test('UI-09 A*: Today places Start workout above preview and warm-up switcher when no conflict exists', () => {
    render(<TodayScreen />);
    const texts = textsInOrder(screen.toJSON());
    const startAt = texts.indexOf('Start workout');
    const previewAt = texts.findIndex((t) => t.includes('Barbell Back Squat'));
    const warmupAt = texts.findIndex((t) => t.includes('Warm-up'));
    expect(startAt).toBeGreaterThan(-1);
    expect(previewAt).toBeGreaterThan(-1);
    expect(warmupAt).toBeGreaterThan(-1);
    expect(startAt).toBeLessThan(previewAt);
    expect(startAt).toBeLessThan(warmupAt);
  });

  test('UI-09 A*: Today collapses WHAT CHANGED TODAY behind a disclosure and fixes the readiness pointer honestly for summary vs full', () => {
    mockState = makeBaseState({
      todayPlan: {
        plannedSessionId: 1,
        focus: 'lower',
        phase: 'accumulation',
        slots: [makeSlot({
          plannedSlotId: 10,
          movementName: 'Barbell Back Squat',
          autopilot: { rpeDelta: -0.5, setDelta: -1, reason: 'held_safety' },
        })],
      },
      uiPreferences: {
        sessionModeOverride: null,
        readinessDetail: 'summary',
        restTimerEnabled: true,
        descriptionMode: 'compact',
        textScale: 'system',
      },
    });
    const view = render(<TodayScreen />);

    expect(screen.getByTestId('today-adjustments')).toBeOnTheScreen();
    expect(screen.queryByTestId('adjust-10')).toBeNull();
    fireEvent.press(screen.getByLabelText('WHAT CHANGED TODAY'));
    expect(screen.getByTestId('adjust-10')).toBeOnTheScreen();

    fireEvent.press(screen.getByLabelText(/Ready|Normal/i));
    expect(screen.queryByText('Full metrics and recent history stay on Progress.')).toBeNull();
    expect(screen.getByText(/Readiness summary is on Ready/i)).toBeOnTheScreen();

    mockState = makeBaseState({
      uiPreferences: {
        sessionModeOverride: null,
        readinessDetail: 'full',
        restTimerEnabled: true,
        descriptionMode: 'compact',
        textScale: 'system',
      },
    });
    view.rerender(<TodayScreen />);
    expect(screen.getByText(/Full readiness details are on Ready/i)).toBeOnTheScreen();
  });

  test('UI-10 A*: Plan deduplicates no-block setup, deduplicates active-program edit, elevates active pause, collapses idle pause, and moves activities/emphasis below trajectory', () => {
    // 1. Empty state: single no-block card (not two).
    mockState = makeBaseState({ block: null, blockMeta: null, blockSessions: [], todayPlan: null });
    const view = render(<BlockScreen />);
    expect(screen.getAllByText('Build your first block')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Start a new block' })).toBeOnTheScreen();

    // 2. Active program + idle pause: one future-edit button, idle pause collapsed below trajectory, activities/emphasis below trajectory.
    mockState = makeBaseState({
      program: {
        programId: 1,
        status: 'active',
        currentSequenceIndex: 1,
        plannedBlockCount: 2,
        plannedEndDate: '2027-01-31',
        days: [{ dayIndex: 1, focus: 'lower' }],
        movementPreferences: [],
      },
    });
    view.rerender(<BlockScreen />);
    expect(screen.getByText('Change future blocks')).toBeOnTheScreen();
    expect(screen.queryByText('Manage program')).toBeNull();
    expect(screen.queryByText('Plan a new block')).toBeNull();
    expect(screen.queryByTestId('suspension-begin-life')).toBeNull();
    expect(screen.getByLabelText('Pause program').props.accessibilityState).toMatchObject({ expanded: false });

    const texts = textsInOrder(screen.toJSON());
    const trajAt = texts.indexOf('Four-week trajectory');
    const activitiesAt = texts.indexOf('YOUR OTHER WEEKLY ACTIVITIES');
    const emphasisAt = texts.indexOf('WHY THIS PLAN LOOKS THE WAY IT DOES');
    const pauseAt = texts.indexOf('Pause program');
    expect(trajAt).toBeGreaterThan(-1);
    expect(activitiesAt).toBeGreaterThan(trajAt);
    expect(emphasisAt).toBeGreaterThan(trajAt);
    expect(pauseAt).toBeGreaterThan(trajAt);

    // 3. Active pause renders prominently BEFORE trajectory.
    mockState = makeBaseState({
      program: {
        programId: 1,
        status: 'active',
        currentSequenceIndex: 1,
        plannedBlockCount: 2,
        plannedEndDate: '2027-01-31',
        days: [{ dayIndex: 1, focus: 'lower' }],
        movementPreferences: [],
      },
      suspension: { reason: 'illness', frozen_macro_index: 1, started_at_ms: 1 },
    });
    view.rerender(<BlockScreen />);
    const pausedTexts = textsInOrder(screen.toJSON());
    expect(pausedTexts.indexOf('PROGRAM PAUSED')).toBeGreaterThan(-1);
    expect(pausedTexts.indexOf('PROGRAM PAUSED')).toBeLessThan(pausedTexts.indexOf('Four-week trajectory'));
  });

  test('UI-11 A*: Session preserves active back-off target cue and stop guidance while folding effort-scale prose into Effort guide', () => {
    const backoffSlot = makeSlot({
      sessionPlanSlotId: 10,
      plannedSets: 3,
      sets: 3,
      target: { kind: 'reps', reps: 5 },
      backOff: { sets: 2, reps: 8, loadMultiplier: 0.85, targetRpe: 7.5 },
    });
    mockState = makeBaseState({
      session: {
        sessionId: 1,
        date: TODAY,
        startedAtMs: 1000,
        sets: [
          { setId: 1, sessionPlanSlotId: 10, movementId: 1, reps: 5, loadKg: 100, rpe: 8, timestampMs: 1100 },
        ],
      },
      sessionPlan: [backoffSlot],
      runner: {
        phase: 'working',
        slotIndex: 0,
        slots: [{
          sessionPlanSlotId: 10,
          movementId: 1,
          movementName: 'Barbell Back Squat',
          sets: 3,
          target: { kind: 'reps', reps: 5 },
          targetRpe: 8,
          backOff: { sets: 2, reps: 8, loadMultiplier: 0.85, targetRpe: 7.5 },
        }],
        slotSetCounts: [1],
        skippedSessionPlanSlotIds: [],
        restEndMs: null,
        restTotalSeconds: null,
      },
    });
    render(<SessionScreen />);

    // Set 2 is a back-off set targeting 8 reps while header shows 1×5 + 2×8.
    expect(screen.getByTestId('actual-reps-cue')).toHaveTextContent('Target: 8 reps. Log the reps you actually completed.');
    expect(screen.getByTestId('effort-stop-guidance')).toBeOnTheScreen();

    // Effort scale prose is folded inside Effort guide in compact mode.
    expect(screen.queryByTestId('effort-scale-explanation')).toBeNull();
    fireEvent.press(screen.getByLabelText('Show details for Effort guide'));
    expect(screen.getByTestId('effort-scale-explanation')).toHaveTextContent(
      'How hard did that feel? The full effort scale runs from 1 (very easy) to 10 (your hardest effort). Direct working-set entry runs from 5 to 10.',
    );
  });

  test('UI-12 A: Readiness Rest Day aligns with Training Day collapsed metrics and points to Profile (not Athlete)', () => {
    mockState = makeBaseState({
      todayPlan: null,
      uiPreferences: {
        sessionModeOverride: null,
        readinessDetail: 'summary',
        restTimerEnabled: true,
        descriptionMode: 'compact',
        textScale: 'system',
      },
    });
    render(<ReadinessScreen />);

    expect(screen.getByText('Rest day.')).toBeOnTheScreen();
    expect(screen.queryByText('READINESS METRICS')).toBeNull();
    expect(screen.queryByText(/change that in Athlete/)).toBeNull();

    fireEvent.press(screen.getByLabelText('Why this recommendation'));
    expect(screen.getByText('Full metrics are hidden for this profile. You can change that in Profile.')).toBeOnTheScreen();
  });

  test('UI-12 A: Progress leads with first 5 recent sessions, keeps rows 6-20 in disclosure, tucks empty Focus/Goals, and collapses Measured days', () => {
    const outcomes = Array.from({ length: 8 }, (_, idx) => ({
      sessionId: 100 - idx,
      outcomeKind: 'followed_plan',
      finalizedAtMs: Date.UTC(2026, 11, 12 - idx, 9, 0),
      focus: 'lower',
      exerciseCount: 3,
      loggedSetCount: 9,
    }));
    const measures = Array.from({ length: 14 }, (_, idx) => ({
      date: `2026-12-${String(14 - idx).padStart(2, '0')}`,
      bodyweightKg: 80,
      sleepHours: 7.5,
      hrvMs: 65,
      restingHr: 52,
      sessionCount: 0,
      setCount: 0,
    }));
    mockState = makeBaseState({
      focus: null,
      goals: [],
      loadRecentOutcomes: jest.fn(() => outcomes),
      loadMeasuredHistory: jest.fn(() => measures),
    });
    render(<ProgressScreen />);

    // First 5 sessions visible, rows 6-8 behind collapsed disclosure.
    expect(screen.getByTestId('progress-session-100')).toBeOnTheScreen();
    expect(screen.getByTestId('progress-session-96')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-session-95')).toBeNull();

    fireEvent.press(screen.getByLabelText('Earlier sessions (3)'));
    expect(screen.getByTestId('progress-session-95')).toBeOnTheScreen();
    expect(screen.getByTestId('progress-session-93')).toBeOnTheScreen();

    // Empty Focus & Goals tucked inside a collapsed disclosure.
    expect(screen.getByTestId('progress-focus-goals-disclosure')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-focus-summary')).toBeNull();

    // Measured days collapsed behind disclosure and expandable to all 14 rows.
    expect(screen.queryByText('2026-12-14')).toBeNull();
    fireEvent.press(screen.getByLabelText('Measured days (14)'));
    expect(screen.getByText('2026-12-14')).toBeOnTheScreen();
    expect(screen.getByText('2026-12-01')).toBeOnTheScreen();

    // RECENT SESSIONS leads above Focus/Goals and Measured days.
    const texts = textsInOrder(screen.toJSON());
    expect(texts.indexOf('RECENT SESSIONS')).toBeLessThan(texts.indexOf('Measured days (14)'));
  });
});
