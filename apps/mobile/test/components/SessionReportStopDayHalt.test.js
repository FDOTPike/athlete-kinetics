/**
 * Android walk 2026-11-03 (W5-2, W5-5, W5-11), issues #179, #181 and #187.
 *
 * A Stop reached through "Report discomfort" halted the running session only.
 * Today, READY and Plan then invited training, and Start session, the WORKOUT
 * tab and Today's extra session each started a new session at once. A Plan
 * report at the same level halts the whole day.
 *
 * Ruling 2026-11-05: a report-driven Stop records the day halt a Plan halt
 * records (subjective_report.halt), closes the running session, and the
 * completion summary names each report's region and severity. A manual
 * "Stop session" does not halt the day.
 *
 * Store tests run the REAL store over the production migration chain
 * (node:sqlite stands in for op-sqlite), as in SessionFeelStore.test.js.
 */
import React from 'react';
import { render } from '@testing-library/react-native';
import { flattenTexts } from '@ak/inference';
import { HaltNextText } from '../../src/components/HaltNextText';
import SessionScreen from '../../src/screens/SessionScreen';
import { ScrollView } from 'react-native';
import { HALT_NEXT_TEXT } from '../../src/state/haltCopy';
import { useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot } from '../../src/state/dataMaintenanceLock';
import { buildSessionSummary } from '../../src/state/sessionSummary';
import { isSessionReportStop, SESSION_REPORT_STOP_SENTENCE } from '../../src/state/sessionReportStop';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';
import { RED_FLAG_PAIN, RED_FLAG_SYSTEMIC } from '../../../../packages/inference/src/semantic/redFlag';

let mockDriver;
jest.mock('../../src/navigation/navigation', () => ({ useSubViewBack: () => undefined }));
jest.mock('@op-engineering/op-sqlite', () => ({ open: () => mockDriver }));
jest.mock('../../src/state/athleteRegistry', () => {
  const core = jest.requireActual('../../src/state/athleteRegistryCore');
  return {
    loadRegistry: async () => ({ version: 1, activeId: core.DEFAULT_ATHLETE_ID,
      advancedToolsUnlocked: false,
      athletes: [{ id: core.DEFAULT_ATHLETE_ID, name: 'Athlete 1', dbName: core.LEGACY_DB_NAME, createdAtMs: 0 }] }),
    saveRegistry: async () => undefined,
  };
});

// The first heavy module load in a fresh jest worker is slow.
jest.setTimeout(60_000);

const state = () => useStore.getState();
const raw = () => mockDriver.raw;
const count = (sql, ...params) => Number(raw().prepare(sql).get(...params).c);
const idOf = (name) => Number(raw().prepare('SELECT movement_id FROM movement WHERE name = ?').get(name).movement_id);
const dayHalted = () => state().lastTriage?.kind === 'matched' && state().lastTriage.directive.halt === true;

const boot = async () => {
  useStore.setState({
    status: 'booting', error: null, session: null, runner: null, sessionMode: null, sessionPlan: [],
    preparation: null, activeSessionPlanSlotId: null, activeMovementId: null, lastTriage: null,
    prescription: null, niggles: [], todayPlan: null, block: null, program: null, lastEndedSessionId: null,
  });
  state().boot();
  for (let i = 0; i < 500 && state().status !== 'ready'; i += 1) {
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  expect(state().status).toBe('ready');
};

const setAge = (trainingAge) => state().saveProfile({
  training_age: trainingAge, equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench'],
});

beforeEach(async () => {
  authorizeAthleteDataBoot();
  let nowMs = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => ++nowMs);
  mockDriver = makeNodeSqliteDriver();
  await boot();
  setAge('intermediate');
  // An earlier session, so a free-form start has a movement to repeat.
  raw().exec("INSERT INTO session (session_id, micro_cycle_id, session_date, started_at_ms, duration_min) VALUES (9000, NULL, '2026-01-05', 1000, 40)");
  raw().prepare('INSERT INTO set_record (session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms) VALUES (9000, ?, 1, 5, 40, 7, 2000)')
    .run(idOf('Push-up'));
});

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

/** Move forward by local calendar days (a day is not always 24 hours); only Date
 *  is faked, so boot's setImmediate still runs. */
const advanceDays = (days) => {
  const target = new Date(Date.now());
  target.setDate(target.getDate() + days);
  jest.useFakeTimers({
    now: target.getTime(),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
      'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
};

/** Start a session, pass preparation, optionally log one set. Returns its id. */
const startWorking = ({ logOne = true } = {}) => {
  state().startSession();
  expect(state().session).not.toBeNull();
  const sessionId = state().session.sessionId;
  state().finishPreparation('already_warm', state().preparation.revision);
  useStore.setState({ error: null });
  if (logOne) {
    const slot = state().sessionPlan[0];
    state().logSet(slot.movementId, 5, 0, 7, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
    expect(state().error).toBeNull();
    state().skipRunnerRest();
  }
  expect(state().runner.phase).toBe('working');
  return sessionId;
};

describe('a Stop reached through Report discomfort closes the day', () => {
  test('the report records a day halt, closes the session, and no new session starts today', () => {
    const sessionId = startWorking();
    expect(state().reportNiggle('wrist', 8)).toBe(true);

    // The day halt, in the same table a Plan halt uses.
    const halts = raw().prepare('SELECT * FROM subjective_report WHERE halt = 1').all();
    expect(halts).toHaveLength(1);
    expect(halts[0].matched_entry_id).toBeNull();
    expect(count('SELECT COUNT(*) AS c FROM report_severity WHERE report_id = ? AND severity = 8', halts[0].report_id)).toBe(1);
    expect(dayHalted()).toBe(true);
    expect(isSessionReportStop(state().lastTriage)).toBe(true);
    expect(state().lastTriage.directive.vector.coaching_cue).toContain(SESSION_REPORT_STOP_SENTENCE);

    // The session is closed and recorded as stopped.
    expect(state().session).toBeNull();
    expect(state().lastEndedSessionId).toBe(sessionId);
    expect(raw().prepare('SELECT outcome_kind FROM session_outcome WHERE session_id = ?').get(sessionId).outcome_kind)
      .toBe('stopped_safely');

    // Every start is refused for the rest of the day.
    state().startSession();
    expect(state().session).toBeNull();
    expect(count('SELECT COUNT(*) AS c FROM session WHERE session_id <> 9000')).toBe(1);
  });

  test('a Stop with no sets logged still closes the day', () => {
    startWorking({ logOne: false });
    expect(state().reportNiggle('knee', 8)).toBe(true);
    expect(state().session).toBeNull();
    expect(dayHalted()).toBe(true);
    state().startSession();
    expect(state().session).toBeNull();
  });

  test('the day halt survives a restart', async () => {
    startWorking();
    state().reportNiggle('wrist', 8);
    await boot();
    expect(dayHalted()).toBe(true);
    expect(isSessionReportStop(state().lastTriage)).toBe(true);
    state().startSession();
    expect(state().session).toBeNull();
  });

  test('the stop level follows the athlete: Moderate stops an elite session and the day', () => {
    setAge('elite');
    startWorking();
    expect(state().reportNiggle('shoulder', 6)).toBe(true);
    expect(state().session).toBeNull();
    expect(dayHalted()).toBe(true);
  });

  test('a report below the stop level halts neither the session nor the day', () => {
    startWorking();
    expect(state().reportNiggle('wrist', 4)).toBe(true);
    expect(state().session).not.toBeNull();
    expect(dayHalted()).toBe(false);
    expect(count('SELECT COUNT(*) AS c FROM subjective_report')).toBe(0);
  });

  test('the completion summary names each report, its region and severity', () => {
    const sessionId = startWorking();
    state().reportNiggle('wrist', 4);
    state().closeSubstitution();
    state().reportNiggle('lower_back', 8);
    const facts = state().loadSessionSummaryFacts(sessionId);
    expect(facts.reports).toEqual([
      { region: 'wrist', severity: 4 },
      { region: 'lower_back', severity: 8 },
    ]);
    const view = buildSessionSummary({
      exercises: facts.exercises, previousSets: facts.previousSets, durationMin: facts.durationMin,
      blockSessions: [], today: '2026-11-05', reports: facts.reports,
    });
    expect(view.reportLines.map((line) => line.text)).toEqual([
      'Report: Wrist · Mild (4 of 10)',
      'Report: Lower back · Stop (8 of 10)',
    ]);
  });
});

describe('a manual Stop session does not halt the day', () => {
  test('after a manual stop a new session starts', () => {
    startWorking();
    state().runnerHalt('manual');
    state().endSession();
    expect(state().session).toBeNull();
    expect(dayHalted()).toBe(false);
    expect(count('SELECT COUNT(*) AS c FROM subjective_report')).toBe(0);
    state().startSession();
    expect(state().session).not.toBeNull();
  });

  test('a manual stop with no sets is discarded and a new session starts', () => {
    startWorking({ logOne: false });
    state().runnerHalt('manual');
    state().endSession();
    expect(state().lastEndedSessionId).toBeNull();
    state().startSession();
    expect(state().session).not.toBeNull();
  });
});

/**
 * Android audit 2026-12-22, finding F-01: the app stayed in memory for two days
 * after a chest-pain report. With no readiness row for the new day, the null
 * vector branch of computePrescription never cleared the old halt, so Today,
 * Plan and READY kept saying training was stopped "for today".
 */
describe('F-01: a stop never outlives the day it was recorded for', () => {
  const CHEST_PAIN = 'I have chest pain and I feel dizzy';
  /** A finished session and a restart give today a readiness row, which Plan's
   *  report form needs before it takes a report. */
  const finishASession = async () => {
    startWorking();
    state().runnerHalt('manual');
    state().endSession();
    await boot();
    expect(state().session).toBeNull();
    expect(state().vector).not.toBeNull();
  };

  const CHEST = 'Chest symptoms under load: stop immediately. This is outside training; seek medical assessment.';
  const codebase = require('../../../../packages/inference/assets/phrase-codebase.json');
  const { vectors } = require('../../../../packages/inference/assets/phrase-codebase.vectors.json');
  // Close to an entry's own phrase, so the real matching runs.
  const vectorOf = (id) => vectors[flattenTexts(codebase).findIndex((row) => row.text === codebase.entries.find((e) => e.id === id).text)];
  const reportAs = async (id, text) => {
    state().setEmbedder({ embed: async () => Float32Array.from(vectorOf(id), (x) => x * 0.95) });
    try { expect(await state().reportSubjective(text, 6)).toBe(true); } finally { state().setEmbedder(null); }
  };
  const shown = () => { const view = render(<HaltNextText />); const text = view.toJSON().children.join(''); view.unmount(); return text; };

  test.each([
    ['a Stop reached through Report discomfort', async () => {
      startWorking();
      expect(state().reportNiggle('wrist', 8)).toBe(true);
    }],
    ['a halting safety report', async () => {
      await finishASession();
      expect(await state().reportSubjective(CHEST_PAIN, 8)).toBe(true);
    }],
  ])('%s: two days later, with no readiness data and no restart, training is open again', async (_name, stop) => {
    await stop();
    expect(dayHalted()).toBe(true);
    expect(state().session).toBeNull();

    advanceDays(2);
    state().rolloverDay();
    expect(state().vector).toBeNull(); // the branch under test
    expect(state().loadTodaySafetyReports()).toEqual([]);
    expect(state().lastTriage).toBeNull();
    // The record itself is kept.
    expect(count('SELECT COUNT(*) AS c FROM subjective_report WHERE halt = 1')).toBe(1);
    state().startSession();
    expect(state().session).not.toBeNull();
  });

  test('a stop recorded today still governs with no readiness data, and after a restart', async () => {
    advanceDays(2);
    state().rolloverDay();
    startWorking({ logOne: false });
    expect(state().reportNiggle('knee', 8)).toBe(true);
    useStore.setState({ vector: null });
    state().computePrescription([]);
    expect(state().vector).toBeNull();
    expect(dayHalted()).toBe(true);
    // The in-memory halt is not what carries it: the saved report does.
    useStore.setState({ lastTriage: null });
    state().computePrescription([]);
    expect(dayHalted()).toBe(true);
    await boot();
    expect(state().vector).toBeNull();
    expect(dayHalted()).toBe(true);
    state().startSession();
    expect(state().session).toBeNull();
  });

  test('a chest-symptom report decides the advice beside an earlier stop and after a restart, until the day ends', async () => {
    await finishASession();
    await reportAs('pain-sharp', 'sharp pain in my knee');
    expect(shown()).toBe(HALT_NEXT_TEXT);
    // Two stops tie, so the first stays the operative one; the chest report still decides the advice.
    await reportAs('pain-chest', 'I have chest pain');
    expect(raw().prepare('SELECT matched_entry_id AS id FROM subjective_report WHERE halt = 1 ORDER BY report_id').all().map((r) => r.id))
      .toEqual(['pain-sharp', 'pain-chest']);
    expect(shown()).toBe(CHEST);
    await boot();
    expect(dayHalted()).toBe(true);
    expect(shown()).toBe(CHEST);

    advanceDays(1);
    state().rolloverDay();
    expect(state().lastTriage).toBeNull();
    startWorking({ logOne: false });
    expect(state().reportNiggle('knee', 8)).toBe(true);
    expect(shown()).toBe(HALT_NEXT_TEXT);
  });

  // Review (PR 420): the advice comes with the stop itself, not from a second read that can fail.
  test('the chest advice stays when the saved reports cannot be read, or the refresh after a report fails', async () => {
    await finishASession();
    await reportAs('pain-sharp', 'sharp pain in my knee');
    const { computePrescription, loadTodaySafetyReports } = state();
    const broken = () => { throw new Error('database is locked'); };
    try {
      useStore.setState({ computePrescription: broken, loadTodaySafetyReports: broken });
      await reportAs('pain-chest', 'I have chest pain');
      expect(dayHalted()).toBe(true);
      expect(shown()).toBe(CHEST);
      useStore.setState({ computePrescription });
      state().computePrescription([]);
      expect(state().lastTriage.directive.matchedCue).not.toMatch(/chest/i); // the knee stop is the operative one
      expect(shown()).toBe(CHEST);
    } finally {
      useStore.setState({ computePrescription, loadTodaySafetyReports });
    }
  });

  test("yesterday's chest advice is not carried into a new day's stop, even when the refresh after it fails", async () => {
    await finishASession();
    await reportAs('pain-chest', 'I have chest pain');
    expect(shown()).toBe(CHEST);
    const { computePrescription } = state();
    // Sent before midnight, saved after it, with yesterday's stop still in memory.
    state().setEmbedder({ embed: async () => { advanceDays(1); return Float32Array.from(vectorOf('pain-sharp'), (x) => x * 0.95); } });
    try {
      useStore.setState({ computePrescription: () => { throw new Error('database is locked'); } });
      expect(await state().reportSubjective('sharp pain in my knee', 6)).toBe(true);
    } finally {
      useStore.setState({ computePrescription });
      state().setEmbedder(null);
    }
    const rows = raw().prepare('SELECT date, matched_entry_id AS id FROM subjective_report WHERE halt = 1 ORDER BY report_id').all();
    expect(rows.map((r) => r.id)).toEqual(['pain-chest', 'pain-sharp']);
    expect(rows[1].date).not.toBe(rows[0].date);
    expect(dayHalted()).toBe(true);
    expect(shown()).toBe(HALT_NEXT_TEXT);
  });

  test("with no readiness data, one read of today's reports is enough to restore the stop", async () => {
    await finishASession();
    await reportAs('pain-chest', 'I have chest pain');
    useStore.setState({ vector: null, lastTriage: null });
    const reads = jest.spyOn(mockDriver, 'executeSync');
    try {
      state().computePrescription([]);
      expect(reads.mock.calls.filter(([sql]) => /FROM subjective_report sr LEFT JOIN report_severity/.test(sql))).toHaveLength(1);
    } finally {
      reads.mockRestore();
    }
    expect(dayHalted()).toBe(true);
    expect(shown()).toBe(CHEST);
  });

  // Review (PR 421): the summary after "End session" is the last thing the
  // athlete reads about a stop inside a workout, and it names the next workout.
  test.each([['pain-chest', true, 'I have chest pain'], ['pain-sharp', false, 'sharp pain in my knee']])(
    'the summary of a workout stopped by %s shows the chest advice: %s', async (id, expected, text) => {
      startWorking();
      await boot(); // resumes the workout, with today's readiness row the report form needs
      expect(state().session).not.toBeNull();
      expect(state().vector).not.toBeNull();
      await reportAs(id, text);
      expect(dayHalted()).toBe(true);
      state().endSession();
      expect(state().session).toBeNull();
      const view = render(<SessionScreen />);
      expect(view.getByTestId('session-outcome-footer')).toBeTruthy();
      expect(view.queryAllByText(CHEST)).toHaveLength(expected ? 1 : 0);
      view.unmount();
    });

  test('chest symptoms reported after the last set: the finished-work card shows the advice', async () => {
    await finishASession();
    state().startSession();
    state().finishPreparation('already_warm', state().preparation.revision);
    const slot = state().sessionPlan[0];
    state().logSet(slot.movementId, 5, 0, 7, undefined, undefined, undefined, undefined, slot.sessionPlanSlotId);
    expect(state().runner.phase).toBe('complete');
    await reportAs('pain-chest', 'I have chest pain');
    const view = render(<SessionScreen />);
    expect(view.getByText('All planned work is logged.')).toBeTruthy();
    expect(view.queryAllByText(CHEST)).toHaveLength(1);
    view.unmount();
  });

  test('a workout held for Coach review still shows the chest advice', async () => {
    startWorking();
    await boot();
    await reportAs('pain-chest', 'I have chest pain');
    // The same view a movement above the athlete's tier opens: here one the library does not hold.
    useStore.setState({ sessionPlan: state().sessionPlan.map((slot) => ({ ...slot, movementId: 999999 })) });
    const view = render(<SessionScreen />);
    expect(view.getByText('This plan needs Coach review.')).toBeTruthy();
    expect(view.queryAllByText(CHEST)).toHaveLength(1);
    view.unmount();
  });

  // At the largest text sizes these views outgrow the screen, so what they hold,
  // the advice and the way out included, has to be inside a scrolling container.
  test.each([
    ['held for Coach review', async () => {
      startWorking();
      useStore.setState({ sessionPlan: state().sessionPlan.map((slot) => ({ ...slot, movementId: 999999 })) });
    }, 'This plan needs Coach review.'],
    ['opened after the planned session was stopped', async () => {
      const today = state().today;
      useStore.setState({
        todayPlan: { plannedSessionId: 7, focus: 'lower', slots: [] },
        blockSessions: [{ plannedSessionId: 7, weekIndex: 1, dayIndex: 1, focus: 'lower', phase: 'accumulation', sessionDate: today, slotCount: 1, completionStatus: 'halted' }],
        lastTriage: null,
      });
    }, 'Lower — stopped'],
  ])('the workout screen %s scrolls', async (_name, arrange, title) => {
    await arrange();
    const view = render(<SessionScreen />);
    const inScroller = (node) => { for (let at = node; at !== null; at = at.parent) if (at.type === ScrollView) return true; return false; };
    expect(inScroller(view.getByText(title))).toBe(true);
    expect(inScroller(view.getByTestId('session-close-button'))).toBe(true);
    view.unmount();
  });

  describe('while a health note has coach suggestions on hold', () => {
    const holdSuggestions = () => {
      raw().prepare(`INSERT INTO health_support_hold (hold_id,revision,origin,state,reason_code,created_at_ms,updated_at_ms)
        VALUES ('test-hold',1,'user_requested','held','review_requested',1,1)`).run();
      raw().prepare("UPDATE health_support_profile SET review_state='review_requested'").run();
      expect(state().getTrainingSupportDecision().status).toBe('held');
    };

    test('a restart brings the stop and its advice back, and no coach suggestion with it', async () => {
      await finishASession();
      await reportAs('pain-sharp', 'sharp pain in my knee');
      await reportAs('pain-chest', 'I have chest pain');
      holdSuggestions();
      await boot();
      expect(state().getTrainingSupportDecision().status).toBe('held');
      expect(dayHalted()).toBe(true);
      expect(shown()).toBe(CHEST);
      expect(state().prescription).toBeNull();
    });

    test('the stop still ends with its day', async () => {
      await finishASession();
      await reportAs('pain-chest', 'I have chest pain');
      holdSuggestions();
      state().computePrescription([]);
      expect(dayHalted()).toBe(true);
      advanceDays(2);
      state().rolloverDay();
      expect(state().lastTriage).toBeNull();
    });

    test('a restart with no stop today shows none', async () => {
      await finishASession();
      holdSuggestions();
      await boot();
      expect(state().lastTriage).toBeNull();
    });
  });

  test('every phrase that can stop training still stops it with no readiness data, whatever the training age', () => {
    const { entries } = require('../../../../packages/inference/assets/phrase-codebase.json');
    const halting = [...entries, RED_FLAG_PAIN, RED_FLAG_SYSTEMIC].filter((entry) => entry.guardrail.halt).map((entry) => entry.id);
    expect(halting.length).toBeGreaterThan(2);
    const lost = [];
    for (const age of ['beginner', 'intermediate', 'advanced', 'elite']) {
      setAge(age);
      for (const id of halting) {
        for (const severity of [1, 10]) {
          raw().exec('DELETE FROM report_severity; DELETE FROM subjective_report');
          raw().prepare(`INSERT INTO subjective_report (date, reported_at_ms, raw_text, matched_entry_id, similarity, halt, load_modifier, set_modifier, rpe_cap)
            VALUES (?, 1, 'x', ?, NULL, 1, 0, 0, 0)`).run(state().today, id);
          raw().prepare('INSERT INTO report_severity (report_id, severity) SELECT report_id, ? FROM subjective_report').run(severity);
          for (const lastTriage of [null, state().lastTriage]) {
            useStore.setState({ vector: null, lastTriage });
            state().computePrescription([]);
            if (!dayHalted()) lost.push(`${age} ${id} ${severity}`);
          }
        }
      }
    }
    expect(lost).toEqual([]);
  });

  test('a halting report still being checked as the day changes lands on the new day and stops it', async () => {
    await finishASession();
    let failEmbedding;
    state().setEmbedder({ embed: () => new Promise((_resolve, reject) => { failEmbedding = reject; }) });
    try {
      const pending = state().reportSubjective(CHEST_PAIN, 8);
      const firstDay = state().today;
      advanceDays(1);
      state().rolloverDay(); // the app comes to the foreground while the report is in flight
      failEmbedding(new Error('model unavailable'));
      expect(await pending).toBe(true);
      expect(state().vector).toBeNull();
      expect(state().today).not.toBe(firstDay);
      expect(raw().prepare('SELECT date FROM subjective_report WHERE halt = 1').all()).toEqual([{ date: state().today }]);
      expect(dayHalted()).toBe(true);
      state().computePrescription([]);
      expect(dayHalted()).toBe(true);
    } finally {
      state().setEmbedder(null);
    }
  });

  test('a report from today that does not stop training keeps its banner with no readiness data', async () => {
    await finishASession();
    // The row the semantic match writes; the embedding model is not loaded here.
    raw().prepare(`INSERT INTO subjective_report (date, reported_at_ms, raw_text, matched_entry_id, similarity, halt, load_modifier, set_modifier, rpe_cap)
      VALUES (?, 1, 'my knee aches when I squat', 'pain-mild', 0.9, 0, 0.9, 0, 7)`).run(state().today);
    raw().prepare('INSERT INTO report_severity (report_id, severity) VALUES (last_insert_rowid(), 5)').run();
    state().computePrescription([]);
    const banner = state().lastTriage;
    expect(banner?.kind).toBe('matched');
    expect(banner.directive.halt).toBe(false);
    useStore.setState({ vector: null });
    state().computePrescription([]);
    expect(state().lastTriage).toEqual(banner);
    // It is today's banner only.
    advanceDays(1);
    state().rolloverDay();
    expect(state().lastTriage).toBeNull();
  });
});
