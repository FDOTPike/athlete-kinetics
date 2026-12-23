/**
 * TodayScreen.test.js — Astra UX Phase 1 W1 contracts.
 *
 * Two things are pinned here, and the split matters.
 *
 * 1. `deriveTodayState` is exercised DIRECTLY as a pure function. The defect
 *    being replaced (`isRestDay = todayPlan === null && !halted && !hasLiveSession`)
 *    was invisible precisely because it lived inside a render body, where the
 *    only way to observe it was to look at pixels. These tests observe the
 *    decision itself, so a future regression fails on the state name rather
 *    than on some downstream string.
 *
 * 2. The screen's ACTION IDENTITY is pinned separately: which store call each
 *    primary button makes, with which arguments. "One primary tap starts the
 *    workout" is an acceptance criterion, and a test that only asserted the
 *    button's label would pass while the button navigated to Coach — which is
 *    exactly the bug.
 */
import { formatAthleteDate } from '../../src/state/athleteDate';
import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { describeEmphasisSlot, describeEmphasisSwap } from '../../../../packages/inference/src/programEmphasis';
import TodayScreen from '../../src/screens/TodayScreen';
import {
  deriveTodayState,
  describeAdjustment,
  durationCopy,
  durationEstimate,
  medianMinutes,
  missedSessions,
  nextSessionAfter,
} from '../../src/state/todayState';

let mockState;

jest.mock('../../src/state/useStore', () => ({
  palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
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

const slot = (overrides = {}) => ({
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
  ...overrides,
});

const blockSession = (overrides = {}) => ({
  plannedSessionId: 1,
  weekIndex: 1,
  dayIndex: 1,
  focus: 'lower',
  phase: 'accumulation',
  sessionDate: TODAY,
  slotCount: 1,
  completionStatus: null,
  ...overrides,
});

const baseState = (overrides = {}) => ({
  status: 'ready',
  error: null,
  today: TODAY,
  profile: {
    objective: 'strength', training_age: 'intermediate', weekly_frequency: 4,
    equipment_inventory: ['barbell'], base_rpe_cap: 8.5, session_duration_cap_min: 60,
  },
  vector,
  session: null,
  todayPlan: {
    plannedSessionId: 1,
    focus: 'lower',
    phase: 'accumulation',
    slots: [slot()],
  },
  blockSessions: [blockSession()],
  block: { blockId: 1, startDate: '2026-07-13', objective: 'strength', createdAtMs: 1 },
  hasArchivedBlock: false,
  lastTriage: null,
  pendingAutopilotAdjustments: [],
  startSession: jest.fn(),
  refreshVector: jest.fn(),
  recordedDurationsForFocus: jest.fn(() => []),
  ...overrides,
});

beforeEach(() => { mockState = baseState(); });

// ---------------------------------------------------------------------------
// The pure derivation
// ---------------------------------------------------------------------------

const pureInput = (overrides = {}) => ({
  today: TODAY,
  hasActiveSession: false,
  halted: false,
  todayPlan: { plannedSessionId: 1, focus: 'lower', slotCount: 3 },
  blockSessions: [blockSession()],
  hasActiveBlock: true,
  hasArchivedBlock: false,
  ...overrides,
});

describe('deriveTodayState separates the four states the old rest-day boolean conflated', () => {
  test('a scheduled rest day inside an active block is scheduled_rest, and names the next session', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-14', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-16', focus: 'upper', slotCount: 4 }),
      ],
    }));
    expect(state.kind).toBe('scheduled_rest');
    expect(state.next).toEqual({
      plannedSessionId: 2, focus: 'upper', sessionDate: '2026-07-16', slotCount: 4,
    });
  });

  test('no active block at all is unscheduled/no_program — NOT a rest day', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null, blockSessions: [], hasActiveBlock: false,
    }));
    expect(state.kind).toBe('unscheduled');
    expect(state.reason).toBe('no_program');
  });

  test('an athlete whose previous block was archived reads as between_blocks, not no_program', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null, blockSessions: [], hasActiveBlock: false, hasArchivedBlock: true,
    }));
    expect(state).toEqual({ kind: 'unscheduled', reason: 'between_blocks', next: null });
  });

  test('an unfinished earlier session outranks rest and reports the EARLIEST plus a count', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-14', focus: 'upper' }),
        blockSession({ plannedSessionId: 3, sessionDate: '2026-07-17', focus: 'full' }),
      ],
    }));
    expect(state.kind).toBe('overdue');
    expect(state.missedCount).toBe(2);
    expect(state.earliest.sessionDate).toBe('2026-07-13');
    expect(state.next.sessionDate).toBe('2026-07-17');
  });

  test('a stopped session counts as attempted, never as missed', () => {
    // 'halted' is a real finalized outcome. Reporting it as unfinished work
    // would tell an athlete who stopped on purpose that they skipped.
    // A future session keeps today INSIDE the block window, so the only thing
    // that can push this away from scheduled_rest is the halted row being
    // miscounted as missed.
    const state = deriveTodayState(pureInput({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13', completionStatus: 'halted' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-14', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 3, sessionDate: '2026-07-17', focus: 'upper' }),
      ],
    }));
    expect(state.kind).toBe('scheduled_rest');
    expect(missedSessions([
      blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13', completionStatus: 'halted' }),
    ], TODAY)).toEqual([]);
  });

  test('a block whose last session is in the past is block_ended, with no fabricated next', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-01', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-02', completionStatus: 'complete' }),
      ],
    }));
    expect(state).toEqual({ kind: 'unscheduled', reason: 'block_ended', next: null });
  });

  test('a block that has not started yet is not_started_yet', () => {
    const state = deriveTodayState(pureInput({
      todayPlan: null,
      blockSessions: [blockSession({ plannedSessionId: 9, sessionDate: '2026-07-20' })],
    }));
    expect(state.kind).toBe('unscheduled');
    expect(state.reason).toBe('not_started_yet');
    expect(state.next.sessionDate).toBe('2026-07-20');
  });
});

describe('deriveTodayState priority order', () => {
  test('a safety halt outranks every training state, including an open session', () => {
    expect(deriveTodayState(pureInput({ halted: true, hasActiveSession: true })).kind)
      .toBe('halted');
  });

  test('an open session outranks today\'s plan', () => {
    expect(deriveTodayState(pureInput({ hasActiveSession: true })).kind)
      .toBe('active_session');
  });

  test('today\'s own work outranks overdue work, which is reported but not acted on', () => {
    const state = deriveTodayState(pureInput({
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13' }),
        blockSession({ plannedSessionId: 2, sessionDate: TODAY }),
      ],
    }));
    expect(state.kind).toBe('planned');
    expect(state.overdue).toHaveLength(1);
    expect(state.overdue[0].sessionDate).toBe('2026-07-13');
  });

  test('a finalized session today is completed_today, so no start is offered', () => {
    const state = deriveTodayState(pureInput({
      blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'complete' })],
    }));
    expect(state.kind).toBe('completed_today');
  });

  // Sol R4 F3 — INTENTIONAL REVERSAL. This test previously asserted that a
  // session stopped today still derived as 'planned'. The product ruling is
  // that a safe stop closes the planned attempt for the day, and the store
  // already starts any further session as free_form — so previewing the
  // planned workout again was untrue.
  test('F3: a session today that was STOPPED safely closes the planned attempt (stopped_today)', () => {
    const state = deriveTodayState(pureInput({
      blockSessions: [
        blockSession({ sessionDate: TODAY, completionStatus: 'halted' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-17', focus: 'upper', slotCount: 4 }),
      ],
    }));
    expect(state).toEqual({
      kind: 'stopped_today',
      focus: 'lower',
      next: { plannedSessionId: 2, focus: 'upper', sessionDate: '2026-07-17', slotCount: 4 },
    });
  });

  test('F3: the three finalization states of today stay distinct', () => {
    const kindFor = (completionStatus) => deriveTodayState(pureInput({
      blockSessions: [blockSession({ sessionDate: TODAY, completionStatus })],
    })).kind;
    expect(kindFor(null)).toBe('planned');
    expect(kindFor('halted')).toBe('stopped_today');
    expect(kindFor('complete')).toBe('completed_today');
  });

  test('F3: a safety halt and an open session still outrank a stopped day', () => {
    const stopped = [blockSession({ sessionDate: TODAY, completionStatus: 'halted' })];
    expect(deriveTodayState(pureInput({ blockSessions: stopped, halted: true })).kind).toBe('halted');
    expect(deriveTodayState(pureInput({ blockSessions: stopped, hasActiveSession: true })).kind)
      .toBe('active_session');
  });

  test('nextSessionAfter is strict: a session dated today is never "next"', () => {
    expect(nextSessionAfter([blockSession({ sessionDate: TODAY })], TODAY)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Honest duration
// ---------------------------------------------------------------------------

describe('duration is measured or declared, never invented', () => {
  test('with no recorded sessions it falls back to the athlete\'s OWN configured cap', () => {
    const estimate = durationEstimate([], 60);
    expect(estimate).toEqual({ kind: 'cap', minutes: 60 });
    expect(durationCopy(estimate)).toBe('Up to 60 min — the session length you set');
  });

  test('with recorded sessions it reports a median and says how many it came from', () => {
    const estimate = durationEstimate([52, 47, 61], 60);
    expect(estimate).toEqual({ kind: 'recorded', minutes: 50, sampleSize: 3 });
    expect(durationCopy(estimate))
      .toBe('About 50 min — your median over 3 recorded sessions like this');
  });

  test('median rounds to five minutes and never claims under five', () => {
    expect(medianMinutes([1])).toBe(5);
    expect(medianMinutes([42, 48])).toBe(45);
    expect(medianMinutes([])).toBeNull();
    expect(medianMinutes([0, -3])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Adjustments in ordinary language
// ---------------------------------------------------------------------------

describe('adjustments read as English and never overstate', () => {
  test('a set reduction and an eased effort target both read plainly', () => {
    expect(describeAdjustment({
      movementName: 'Back Squat', rpeDelta: -0.5, setDelta: -1, reason: 'r',
    })).toBe('Back Squat — 1 set fewer, effort target eased by 0.5');
  });

  test('an increase is described as an increase', () => {
    expect(describeAdjustment({
      movementName: 'Bench Press', rpeDelta: 0.5, setDelta: 2, reason: 'r',
    })).toBe('Bench Press — 2 sets more, effort target raised by 0.5');
  });

  test('a row with no movement in either delta says so instead of inventing a verb', () => {
    expect(describeAdjustment({
      movementName: 'Row', rpeDelta: 0, setDelta: 0, reason: 'r',
    })).toBe('Row — reviewed, unchanged');
  });
});

// ---------------------------------------------------------------------------
// Screen behaviour and ACTION IDENTITY
// ---------------------------------------------------------------------------

test('Today shows the same athlete-facing calendar format as other dates', () => {
  render(<TodayScreen />);
  expect(screen.getByText(formatAthleteDate(TODAY))).toBeOnTheScreen();
  expect(screen.queryByText(TODAY)).toBeNull();
});

describe('Today starts the workout directly — no Coach detour', () => {
  test('a planned day offers ONE primary action that calls the production start path', () => {
    // Sol R4 F5: the mock now does what the real store does on success —
    // create the session — because Today navigates only once one exists.
    mockState.startSession = jest.fn(() => {
      mockState.session = { sessionId: 8, date: TODAY, startedAtMs: 1, sets: [] };
    });
    const onOpenSession = jest.fn();
    const onOpenPlan = jest.fn();
    render(<TodayScreen onOpenSession={onOpenSession} onOpenPlan={onOpenPlan} />);

    expect(screen.getByTestId('today-card-planned')).toBeOnTheScreen();
    expect(screen.getByText('Lower')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('today-primary-start'));

    // The production entry point, called with NO arguments: `repeatPlanned`
    // stays unreachable from this screen, so Today cannot create a second
    // session from one planned session.
    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(mockState.startSession).toHaveBeenCalledWith();
    expect(onOpenSession).toHaveBeenCalledTimes(1);
    // The whole point: starting never routes through Plan/Coach.
    expect(onOpenPlan).not.toHaveBeenCalled();
  });

  test('an active session offers Resume, and resuming never starts a second session', () => {
    mockState = baseState({ session: { sessionId: 7, date: TODAY, startedAtMs: 1, sets: [] } });
    const onOpenSession = jest.fn();
    render(<TodayScreen onOpenSession={onOpenSession} />);

    expect(screen.getByTestId('today-card-active')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('today-primary-resume'));

    expect(onOpenSession).toHaveBeenCalledTimes(1);
    expect(mockState.startSession).not.toHaveBeenCalled();
  });

  test('the planned card shows a compact preview and truncates honestly', () => {
    mockState = baseState({
      todayPlan: {
        plannedSessionId: 1,
        focus: 'lower',
        phase: 'accumulation',
        slots: [
          slot({ plannedSlotId: 1, movementName: 'Back Squat' }),
          slot({ plannedSlotId: 2, movementName: 'Romanian Deadlift' }),
          slot({ plannedSlotId: 3, movementName: 'Split Squat' }),
          slot({ plannedSlotId: 4, movementName: 'Calf Raise' }),
          slot({ plannedSlotId: 5, movementName: 'Plank', target: { kind: 'time', seconds: 45 } }),
        ],
      },
    });
    render(<TodayScreen />);
    expect(screen.getByText('Back Squat · 3×8')).toBeOnTheScreen();
    expect(screen.getByText('+1 more')).toBeOnTheScreen();
    expect(screen.queryByText('Plank · 3×45s')).toBeNull();
  });

  test('the duration line reports the cap when the athlete has no recorded sessions', () => {
    render(<TodayScreen />);
    expect(screen.getByTestId('today-duration'))
      .toHaveTextContent('Up to 60 min · 1 exercise');
    expect(mockState.recordedDurationsForFocus).toHaveBeenCalledWith('lower');
  });

  test('the duration line reports measured history when it exists', () => {
    mockState = baseState({ recordedDurationsForFocus: jest.fn(() => [55, 50, 58]) });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-duration'))
      .toHaveTextContent('About 55 min — your median over 3 recorded sessions like this · 1 exercise');
  });
});

describe('Today distinguishes the states rather than calling them all rest', () => {
  test('a scheduled rest day says rest and offers only a quiet off-plan action', () => {
    mockState = baseState({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-14', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-16', focus: 'upper' }),
      ],
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-card-rest')).toBeOnTheScreen();
    expect(screen.getByText('Rest day')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-primary-start')).toBeNull();
    expect(screen.getByTestId('today-next')).toHaveTextContent(new RegExp(`Upper on ${formatAthleteDate('2026-07-16')}`));
  });

  test('an athlete with no program is NOT told to rest', () => {
    mockState = baseState({ todayPlan: null, blockSessions: [], block: null });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-card-unscheduled')).toBeOnTheScreen();
    expect(screen.getByText('No plan yet')).toBeOnTheScreen();
    expect(screen.queryByText('Rest day')).toBeNull();
  });

  test('a missed session is named with its date, and the plan is explicitly not changed', () => {
    const onOpenPlan = jest.fn();
    mockState = baseState({
      todayPlan: null,
      blockSessions: [blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13' })],
    });
    render(<TodayScreen onOpenPlan={onOpenPlan} />);

    expect(screen.getByTestId('today-card-overdue')).toBeOnTheScreen();
    expect(screen.getByText(/unfinished session/)).toBeOnTheScreen();
    expect(screen.getByText(/Your plan has not been changed/)).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('today-primary-plan'));
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
    expect(mockState.startSession).not.toHaveBeenCalled();
  });

  test('a completed day offers no primary start, only a quiet extra session', () => {
    mockState = baseState({
      blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'complete' })],
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-card-completed')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-primary-start')).toBeNull();
    expect(screen.getByTestId('today-extra-session')).toBeOnTheScreen();
  });

  test('a safety halt takes the screen and offers no way to start', () => {
    mockState = baseState({
      lastTriage: { kind: 'matched', directive: { halt: true, vector: { coaching_cue: 'stop' }, followUp: null } },
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-card-halted')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-primary-start')).toBeNull();
    expect(screen.queryByTestId('today-adhoc-session')).toBeNull();
  });
});

describe('Today never manufactures a coaching message', () => {
  test('with no pending adjustments, the section is ABSENT — not a "nothing changed" line', () => {
    render(<TodayScreen />);
    expect(screen.queryByTestId('today-adjustments')).toBeNull();
    expect(screen.queryByText(/no changes/i)).toBeNull();
    expect(screen.queryByText(/unchanged/i)).toBeNull();
  });

  // Sol R4 F2. The previous fixture here used a free-text reason that the
  // persisted enum ('eased' | 'raised' | 'held_safety') cannot hold, so it never
  // exercised the real copy path. These cases use the real shapes.

  test('F2(a): a block-wide adjustment for ANOTHER day never appears under "what changed today"', () => {
    mockState = baseState({
      // A real row from the block-wide query — but for tomorrow's slot 99.
      pendingAutopilotAdjustments: [{
        plannedSlotId: 99, movementId: 12, movementName: 'Romanian Deadlift',
        rpeDelta: -0.5, setDelta: -1, reason: 'held_safety',
      }],
      // Today's own slot carries no autopilot provenance.
    });
    render(<TodayScreen />);
    expect(screen.queryByTestId('today-adjustments')).toBeNull();
    expect(screen.queryByText(/Romanian Deadlift/)).toBeNull();
    expect(screen.queryByText(/held_safety/)).toBeNull();
  });

  test('F2(b): an adjusted slot in TODAY’s plan is shown in plain language, never as a raw token', () => {
    mockState = baseState({
      todayPlan: {
        plannedSessionId: 1, focus: 'lower', phase: 'accumulation',
        slots: [slot({
          plannedSlotId: 10, movementName: 'Back Squat',
          autopilot: { rpeDelta: -0.5, setDelta: -1, reason: 'held_safety' },
        })],
      },
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-adjustments')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('WHAT CHANGED TODAY'));
    expect(screen.getByTestId('adjust-10')).toBeOnTheScreen();
    expect(screen.getByText('Back Squat — 1 set fewer, effort target eased by 0.5'))
      .toBeOnTheScreen();
    expect(screen.getByText('Eased for safety — a recent safety signal lowered this target.'))
      .toBeOnTheScreen();
    expect(screen.queryByText(/held_safety/)).toBeNull();
  });

  test('F2(c): an unrecognised stored reason renders the change but NO caption', () => {
    mockState = baseState({
      todayPlan: {
        plannedSessionId: 1, focus: 'lower', phase: 'accumulation',
        slots: [slot({
          plannedSlotId: 10, movementName: 'Back Squat',
          autopilot: { rpeDelta: 0.5, setDelta: 0, reason: 'mystery_reason' },
        })],
      },
    });
    render(<TodayScreen />);
    fireEvent.press(screen.getByLabelText('WHAT CHANGED TODAY'));
    expect(screen.getByText('Back Squat — effort target raised by 0.5')).toBeOnTheScreen();
    expect(screen.queryByText(/mystery_reason/)).toBeNull();
    expect(screen.queryByText(/Eased|Nudged/)).toBeNull();
  });

  test('missing readiness is stated as missing, never filled in with a number', () => {
    mockState = baseState({ vector: null });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-readiness-none')).toBeOnTheScreen();
    expect(screen.queryByText(/\/ 100/)).toBeNull();
  });

  test('#170: a morning with no row yet says there is no estimate for today yet', () => {
    mockState = baseState({ vector: null });
    render(<TodayScreen />);
    expect(
      screen.getByText('No estimate for today yet. It builds from logged sessions and any synced telemetry.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/No readiness estimate yet/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Sol R4 F3 — the stopped-today card
// ---------------------------------------------------------------------------

describe('F3: a stopped day never re-offers the planned workout', () => {
  test('the stopped card has no planned start, and its only start says it is unplanned', () => {
    mockState = baseState({
      blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'halted' })],
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-card-stopped')).toBeOnTheScreen();
    expect(screen.getByText('Lower — stopped')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-card-planned')).toBeNull();
    expect(screen.queryByTestId('today-primary-start')).toBeNull();
    expect(screen.queryByText('Start workout')).toBeNull();
    // The planned preview row must not be shown as today's workout.
    expect(screen.queryByText(/Goblet Squat/)).toBeNull();
    expect(screen.getByTestId('today-stopped-extra')).toBeOnTheScreen();
    expect(screen.getByText('Start an extra unplanned session')).toBeOnTheScreen();
    expect(screen.getByLabelText('Start an extra unplanned session today')).toBeOnTheScreen();
  });
});

// ---------------------------------------------------------------------------
// Sol R4 F5 — a refused start never navigates
// ---------------------------------------------------------------------------

describe('an earlier workout the app never closed has a way out (issue 191)', () => {
  const earlier = (overrides = {}) => ({
    sessionId: 42,
    sessionDate: '2026-07-13',
    loggedSetCount: 0,
    safetyStop: false,
    canDiscard: true,
    ...overrides,
  });

  test('an earlier workout with logged sets is finished and kept, and cannot be discarded', () => {
    const finishEarlierSession = jest.fn(() => true);
    const discardEarlierSession = jest.fn(() => true);
    mockState = baseState({
      earlierOpenSessions: [earlier({ loggedSetCount: 3, canDiscard: false })],
      finishEarlierSession,
      discardEarlierSession,
    });
    render(<TodayScreen />);

    expect(screen.getByText('An earlier workout was never finished')).toBeOnTheScreen();
    expect(screen.getByText(new RegExp(`${formatAthleteDate('2026-07-13')}.*3 sets logged`))).toBeOnTheScreen();
    expect(screen.queryByText('Discard empty session')).toBeNull();

    fireEvent.press(screen.getByText('Finish and keep logged sets'));
    expect(finishEarlierSession).toHaveBeenCalledWith(42);
    expect(discardEarlierSession).not.toHaveBeenCalled();
  });

  test('an earlier workout with no logged sets offers Discard, and no finish', () => {
    const discardEarlierSession = jest.fn(() => true);
    mockState = baseState({
      earlierOpenSessions: [earlier()],
      finishEarlierSession: jest.fn(() => true),
      discardEarlierSession,
    });
    render(<TodayScreen />);

    expect(screen.queryByText('Finish and keep logged sets')).toBeNull();
    fireEvent.press(screen.getByText('Discard empty session'));
    expect(discardEarlierSession).toHaveBeenCalledWith(42);
  });

  test('a safety stop with no sets is never offered for discard', () => {
    mockState = baseState({
      earlierOpenSessions: [earlier({ safetyStop: true, canDiscard: false })],
      finishEarlierSession: jest.fn(() => true),
      discardEarlierSession: jest.fn(() => true),
    });
    render(<TodayScreen />);

    expect(screen.queryByText('Discard empty session')).toBeNull();
    expect(screen.getByText('Finish and keep the safety stop')).toBeOnTheScreen();
  });

  test('with no earlier workout open, no such card is shown', () => {
    mockState = baseState({ earlierOpenSessions: [] });
    render(<TodayScreen />);
    expect(screen.queryByText('An earlier workout was never finished')).toBeNull();
  });
});

describe('F5: Today opens the workout only after a session actually exists', () => {
  test('a refused start (store sets error, no session) stays on Today and shows why', () => {
    mockState.startSession = jest.fn(() => {
      mockState.error = 'This plan contains a movement outside the current access boundary. Regenerate or edit it before starting.';
    });
    const onOpenSession = jest.fn();
    render(<TodayScreen onOpenSession={onOpenSession} />);
    fireEvent.press(screen.getByTestId('today-primary-start'));
    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(onOpenSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('today-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('today-error')).toHaveTextContent('This plan contains a movement outside the current access boundary. Regenerate or edit it before starting.');
  });

  test('the stopped-day extra action is guarded the same way', () => {
    mockState = baseState({
      blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'halted' })],
    });
    mockState.startSession = jest.fn(() => { mockState.error = 'Refused.'; });
    const onOpenSession = jest.fn();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      render(<TodayScreen onOpenSession={onOpenSession} />);
      fireEvent.press(screen.getByTestId('today-stopped-extra'));
      act(() => { alert.mock.calls[0][2].find((button) => button.text === 'Start').onPress(); });
    } finally {
      alert.mockRestore();
    }
    expect(onOpenSession).not.toHaveBeenCalled();
    expect(screen.getByText('Refused.')).toBeOnTheScreen();
  });
});

// #165 (walk I-15): an extra session started on one tap of a text link.
describe('an extra session asks first', () => {
  test.each([
    ['completed_today', { blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'complete' })] }, 'today-extra-session'],
    ['stopped_today', { blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'halted' })] }, 'today-stopped-extra'],
  ])('on %s, "Start an extra session?" with Start and Not now; nothing starts before Start', (_label, overrides, controlTestId) => {
    mockState = baseState(overrides);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      render(<TodayScreen />);
      fireEvent.press(screen.getByTestId(controlTestId));
      expect(mockState.startSession).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledTimes(1);
      const [title, message, buttons] = alert.mock.calls[0];
      expect(title).toBe('Start an extra session?');
      // #165: an extra session stopped before any set is logged is discarded.
      expect(message).toBe('It is unplanned. It is saved as its own session once you log a set.');
      expect(buttons.map((button) => button.text)).toEqual(['Not now', 'Start']);
      buttons[0].onPress?.();
      expect(mockState.startSession).not.toHaveBeenCalled();
      act(() => { buttons[1].onPress(); });
      expect(mockState.startSession).toHaveBeenCalledTimes(1);
    } finally {
      alert.mockRestore();
    }
  });
});

describe('session-5: empty unplanned starts show the plan-first card instead of starting', () => {
  test.each([
    ['unscheduled', { todayPlan: null, block: null, blockSessions: [] }, 'today-adhoc-session'],
    // #228: a rest day or an overdue day with a planned session to take
    // forward starts that session instead (see the #228 block below); with
    // every session finished the free-form path, and this card, remain.
    ['scheduled_rest', { todayPlan: null, blockSessions: [blockSession({ sessionDate: '2026-07-17', completionStatus: 'complete' }), blockSession({ plannedSessionId: 2, sessionDate: '2026-07-14', completionStatus: 'complete' })] }, 'today-adhoc-session'],
    ['completed_today', { blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'complete' })] }, 'today-extra-session'],
    ['stopped_today', { blockSessions: [blockSession({ sessionDate: TODAY, completionStatus: 'halted' })] }, 'today-stopped-extra'],
  ])('on %s when freeFormStartIsEmpty() is true, pressing start shows the inline card, Go to Plan navigates, Cancel closes, and startSession is not called', (_label, overrides, controlTestId) => {
    const onOpenPlan = jest.fn();
    mockState = baseState({
      ...overrides,
      freeFormStartIsEmpty: () => true,
    });
    render(<TodayScreen onOpenPlan={onOpenPlan} />);
    fireEvent.press(screen.getByTestId(controlTestId));
    expect(mockState.startSession).not.toHaveBeenCalled();
    expect(screen.getByText('No session is ready to start')).toBeOnTheScreen();
    expect(
      screen.getByText('Open your plan to see your next session.'),
    ).toBeOnTheScreen();

    fireEvent.press(screen.getByLabelText('Cancel'));
    expect(screen.queryByText('No session is ready to start')).toBeNull();
    expect(screen.getByTestId(controlTestId)).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId(controlTestId));
    fireEvent.press(screen.getByLabelText('Go to Plan'));
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
    expect(mockState.startSession).not.toHaveBeenCalled();
  });

  test('a planned start is unchanged even when freeFormStartIsEmpty() is true', () => {
    mockState = baseState({ freeFormStartIsEmpty: () => true });
    render(<TodayScreen />);
    fireEvent.press(screen.getByTestId('today-primary-start'));
    expect(mockState.startSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('No session is ready to start')).toBeNull();
  });
});

describe('#177: Today names the active athlete only in Coach mode', () => {
  test('with two athletes, Today names the active one', () => {
    mockState = baseState({
      athletes: [{ id: 'default', name: 'Default Athlete' }, { id: 'ath-2', name: 'Sam' }],
      activeAthleteId: 'ath-2',
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('today-active-athlete')).toHaveTextContent('Athlete: Sam');
  });

  test('with one athlete, Today names no one', () => {
    mockState = baseState({
      athletes: [{ id: 'default', name: 'Default Athlete' }],
      activeAthleteId: 'default',
    });
    render(<TodayScreen />);
    expect(screen.queryByTestId('today-active-athlete')).toBeNull();
  });

  const heldDecision = () => ({ status: 'held', holdIds: ['h1'] });
  const twoAthletes = {
    athletes: [{ id: 'default', name: 'Default Athlete' }, { id: 'ath-2', name: 'Sam' }],
    activeAthleteId: 'ath-2',
  };

  test('with two athletes, the held Today screen also names the active one', () => {
    mockState = baseState({ ...twoAthletes, getTrainingSupportDecision: heldDecision });
    render(<TodayScreen />);
    expect(screen.getByTestId('training-support-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('today-active-athlete')).toHaveTextContent('Athlete: Sam');
  });

  test('with two athletes, the held Today screen with a safety halt names the active one', () => {
    mockState = baseState({
      ...twoAthletes,
      getTrainingSupportDecision: heldDecision,
      lastTriage: { kind: 'matched', directive: { halt: true, vector: { coaching_cue: 'Stop and rest.' } } },
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('held-screen-halt-card')).toBeOnTheScreen();
    expect(screen.getByTestId('today-active-athlete')).toHaveTextContent('Athlete: Sam');
  });

  test('with one athlete, the held Today screen names no one', () => {
    mockState = baseState({
      athletes: [{ id: 'default', name: 'Default Athlete' }],
      activeAthleteId: 'default',
      getTrainingSupportDecision: heldDecision,
    });
    render(<TodayScreen />);
    expect(screen.getByTestId('training-support-notice')).toBeOnTheScreen();
    expect(screen.queryByTestId('today-active-athlete')).toBeNull();
  });
});

// #228: "Start a session anyway / now" takes the plan forward: the earliest
// unfinished session first, else the next planned one, and it says which.
describe('#228 the off-plan start opens a planned session and says which', () => {
  test('on a rest day it starts the next planned session', () => {
    mockState = baseState({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-14', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-17', focus: 'upper' }),
        blockSession({ plannedSessionId: 3, sessionDate: '2026-07-18', focus: 'full' }),
      ],
      freeFormStartIsEmpty: () => true,
    });
    render(<TodayScreen />);
    const caption = `This starts Friday's upper-body session (${formatAthleteDate('2026-07-17')}), your next planned session.`;
    expect(screen.getByTestId('today-adhoc-session-caption')).toHaveTextContent(caption);
    expect(screen.getByTestId('today-adhoc-session')).toHaveAccessibleName(caption);
    fireEvent.press(screen.getByTestId('today-adhoc-session'));
    expect(mockState.startSession).toHaveBeenCalledWith(false, 2);
    expect(screen.queryByText('Nothing to start yet')).toBeNull();
  });

  test('with a missed session it starts the earliest unfinished one', () => {
    mockState = baseState({
      todayPlan: null,
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: '2026-07-13', completionStatus: 'complete' }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-14', focus: 'lower' }),
        blockSession({ plannedSessionId: 3, sessionDate: '2026-07-17', focus: 'upper' }),
      ],
    });
    render(<TodayScreen />);
    const caption = `This starts Tuesday's lower-body session (${formatAthleteDate('2026-07-14')}), the earliest one you have not finished.`;
    expect(screen.getByTestId('today-adhoc-session-caption')).toHaveTextContent(caption);
    expect(screen.getByTestId('today-adhoc-session')).toHaveAccessibleName(caption);
    fireEvent.press(screen.getByTestId('today-adhoc-session'));
    expect(mockState.startSession).toHaveBeenCalledWith(false, 2);
  });

  // The ruling covers "Start a session anyway / now" only. After today's
  // session is stopped or done, the extra session stays the free-form,
  // unplanned start its label names, even with planned sessions ahead.
  test.each([
    ['stopped_today', 'halted', 'today-stopped-extra'],
    ['completed_today', 'complete', 'today-extra-session'],
  ])('on %s the extra session stays unplanned and does not take a planned session', (_label, status, controlTestId) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockState = baseState({
      blockSessions: [
        blockSession({ plannedSessionId: 1, sessionDate: TODAY, completionStatus: status }),
        blockSession({ plannedSessionId: 2, sessionDate: '2026-07-17', focus: 'upper' }),
      ],
    });
    render(<TodayScreen />);
    expect(screen.queryByTestId(`${controlTestId}-caption`)).toBeNull();
    fireEvent.press(screen.getByTestId(controlTestId));
    expect(alert).toHaveBeenCalledWith(
      'Start an extra session?',
      'It is unplanned. It is saved as its own session once you log a set.',
      expect.any(Array),
    );
    act(() => { alert.mock.calls[0][2].find((b) => b.text === 'Start').onPress(); });
    alert.mockRestore();
    expect(mockState.startSession).toHaveBeenCalledWith();
  });

  test('with nothing left in the plan it keeps the free-form start and says nothing extra', () => {
    mockState = baseState({ todayPlan: null, block: null, blockSessions: [] });
    render(<TodayScreen />);
    expect(screen.queryByTestId('today-adhoc-session-caption')).toBeNull();
    fireEvent.press(screen.getByTestId('today-adhoc-session'));
    expect(mockState.startSession).toHaveBeenCalledWith();
  });
});

test('planned card renders compact program identity bar with block sequence, week index, focus and sport on Day 1 (S1-020)', () => {
  mockState = baseState({
    vector: null,
    program: { currentSequenceIndex: 1, plannedBlockCount: 3, status: 'active' },
    focus: { bundleId: 'beach_muscles', muscles: ['upper_chest', 'biceps', 'triceps'], customised: false, movementControl: false },
    sport: {
      sportId: 'grappling_bjj',
      otherSportName: null,
      outcomeId: 'stay_available',
      experienceId: '2_to_5_years',
      practiceSessionsPerWeek: 2,
      matchesPerWeek: 0,
      typicalSessionMinutes: 90,
      competitionDate: null,
      revision: 1,
    },
  });
  render(<TodayScreen />);
  fireEvent.press(screen.getByText('About this plan'));
  expect(screen.getByTestId('today-program-identity')).toHaveTextContent(
    'Block 1 of 3 · Week 1 of 4 · Beach muscles: upper chest, biceps, triceps · Brazilian jiu-jitsu',
  );
});

test.each(['swap', 'slot'])('planned card tags goal, focus, and frozen sport provenance (%s report line)', (format) => {
  const sport = { name: 'Football (soccer)', muscles: ['hamstrings'] };
  const sportLine = format === 'swap'
    ? describeEmphasisSwap({
        chosen: 'Nordic Hamstring Curl', instead: 'Leg Curl', muscle: 'hamstrings', origin: 'sport', emphasis: { sport },
      })
    : describeEmphasisSlot({
        chosen: 'Nordic Hamstring Curl', displaced: null, day: 'lower',
        why: { muscle: 'hamstrings', origin: 'sport' }, emphasis: { sport },
      });
  const secondSportLine = describeEmphasisSlot({
    chosen: 'Seated Row', displaced: null, day: 'upper',
    why: { muscle: 'lats', origin: 'secondary_sport' }, emphasis: { sport },
  });
  mockState = baseState({
    todayPlan: {
      plannedSessionId: 1,
      focus: 'lower',
      phase: 'accumulation',
      slots: [
        slot({ plannedSlotId: 10, movementId: 11, movementName: 'Goblet Squat' }),
        slot({ plannedSlotId: 11, slotIndex: 1, movementId: 12, movementName: 'Incline Dumbbell Press' }),
        slot({ plannedSlotId: 12, slotIndex: 2, movementId: 13, movementName: 'Nordic Hamstring Curl' }),
        slot({ plannedSlotId: 13, slotIndex: 3, movementId: 14, movementName: 'Seated Row' }),
      ],
    },
    blockEmphasis: {
      blockId: 1,
      inputs: {
        focus: { muscles: ['upper_chest'], movementControl: false, description: 'Beach muscles: upper chest' },
        sport,
        workload: null,
        goalMovements: [{ movementId: 11, goalLabel: 'Goblet squat 40 kg for 10' }],
      },
      report: {
        version: 1,
        applied: [
          'Incline Dumbbell Press is planned instead of Dumbbell Bench Press: it trains upper chest directly (your focus).',
          sportLine,
          secondSportLine,
        ],
        omitted: [],
      },
    },
  });

  render(<TodayScreen />);
  expect(screen.getByTestId('today-slot-provenance-10')).toHaveTextContent('Goal: Goblet squat 40 kg for 10');
  expect(screen.getByTestId('today-slot-provenance-11')).toHaveTextContent('Your focus');
  expect(screen.getByTestId('today-slot-provenance-12')).toHaveTextContent('Your Football (soccer) outcome');
  expect(screen.getByText(/^Seated Row /)).toBeOnTheScreen();
  expect(screen.queryByTestId('today-slot-provenance-13')).toBeNull();
});

describe.each(['swap', 'added slot', 'displaced slot'])('R10: frozen provenance (%s)', (format) => {
  test.each([
    ['focus', 'Your focus'],
    ['sport', 'Your Football (soccer) outcome'],
  ])('tags only the exact movement for %s', (origin, label) => {
    const chosen = 'Pallof Press With Rotation';
    const sport = { name: 'Football (soccer)', muscles: ['core'] };
    const emphasis = { sport };
    const line = format === 'swap'
      ? describeEmphasisSwap({ chosen, instead: 'Pallof Press', muscle: 'core', origin, emphasis })
      : describeEmphasisSlot({
          chosen, displaced: format === 'displaced slot' ? 'Pallof Press' : null, day: 'upper',
          why: { muscle: 'core', origin }, emphasis,
        });
    mockState = baseState({
      todayPlan: {
        plannedSessionId: 1,
        focus: 'upper',
        phase: 'accumulation',
        slots: [
          slot({ movementName: 'Pallof Press' }),
          slot({ plannedSlotId: 11, slotIndex: 1, movementId: 12, movementName: chosen }),
        ],
      },
      blockEmphasis: {
        blockId: 1,
        inputs: { ...emphasis, focus: null, workload: null, goalMovements: [] },
        report: { version: 1, applied: [line], omitted: [] },
      },
    });

    render(<TodayScreen />);
    expect(screen.getByText(/^Pallof Press ·/)).toBeOnTheScreen();
    expect(screen.getByTestId('today-slot-provenance-11')).toHaveTextContent(label);
    expect(screen.queryByTestId('today-slot-provenance-10')).toBeNull();
  });
});

test.each([true, false])('planned movement overlap qualifies for provenance only without frozen emphasis (frozen: %s)', (frozen) => {
  mockState = baseState({
    todayPlan: {
      plannedSessionId: 1,
      focus: 'lower',
      phase: 'accumulation',
      slots: [
        slot({ plannedSlotId: 10, movementId: 11, movementName: 'Incline Dumbbell Press' }),
        slot({ plannedSlotId: 11, slotIndex: 1, movementId: 12, movementName: 'Leg Curl' }),
      ],
    },
    movements: [
      { movement_id: 11, name: 'Incline Dumbbell Press', targetMuscles: ['upper_chest'] },
      { movement_id: 12, name: 'Leg Curl', targetMuscles: ['hamstrings'] },
    ],
    focus: { bundleId: null, muscles: ['upper_chest'], customised: true, movementControl: false },
    sport: { sportId: 'football_association', otherSportName: null, outcomeId: 'stay_available' },
    blockEmphasis: frozen ? {
      blockId: 1,
      inputs: {
        focus: { muscles: ['upper_chest'], movementControl: false, description: 'Upper chest' },
        sport: { name: 'Football (soccer)', muscles: ['hamstrings'] },
        workload: null,
        goalMovements: [],
      },
      report: { version: 1, applied: [], omitted: [] },
    } : null,
  });

  render(<TodayScreen />);
  if (frozen) {
    expect(screen.queryByTestId('today-slot-provenance-10')).toBeNull();
    expect(screen.queryByTestId('today-slot-provenance-11')).toBeNull();
  } else {
    expect(screen.getByTestId('today-slot-provenance-10')).toHaveTextContent('Your focus');
    expect(screen.getByTestId('today-slot-provenance-11')).toHaveTextContent('Your Football (soccer) outcome');
  }
});

test('WO03-SOL-02 & WO03-SOL-05: frozen blockEmphasis never leaks later live goal/focus edits onto an active block, and undefined blockSessions does not throw', () => {
  mockState = baseState({
    blockSessions: undefined,
    todayPlan: {
      plannedSessionId: 1,
      focus: 'lower',
      phase: 'accumulation',
      slots: [slot({ plannedSlotId: 10, movementId: 14, movementName: 'Seated Row' })],
    },
    movements: [{ movement_id: 14, name: 'Seated Row', targetMuscles: ['upper_back'] }],
    focus: { bundleId: null, muscles: ['upper_back'], customised: true, movementControl: false },
    goals: [{
      goalId: 'g-later',
      status: 'active',
      revision: 1,
      goal: { specificOutcome: 'New profile goal', metricId: 'load_kg', unit: 'kg', measurementMethod: 'row', baselineKnown: false, baselineValue: null, targetValue: 60, reason: 'test', requestedDeadline: null },
      observations: [],
    }],
    goalMovements: { 'g-later': 14 },
    blockEmphasis: {
      blockId: 1,
      inputs: {
        focus: { muscles: [], movementControl: false, description: 'Balanced whole body (no extra emphasis)' },
        sport: null,
        workload: null,
        goalMovements: [],
      },
      report: { version: 1, applied: [], omitted: [] },
    },
  });

  render(<TodayScreen />);
  expect(screen.queryByTestId('today-slot-provenance-10')).toBeNull();
});
