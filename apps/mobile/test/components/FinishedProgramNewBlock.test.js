/**
 * Owner ruling, 2026-12-27: with a finished program (review_due), Plan opened
 * the form for a new block, but saving it was refused until "Reassess goal" had
 * archived the program. Saving the new block now archives the finished program
 * in the same transaction. Its history stays.
 *
 * The REAL store over the production migration chain.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { addDaysIso } from '@ak/inference';
import ProgramSetupScreen from '../../src/screens/ProgramSetupScreen';
import BlockScreen from '../../src/screens/BlockScreen';
import { useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot } from '../../src/state/dataMaintenanceLock';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';

let mockDriver;
jest.mock('../../src/navigation/navigation', () => ({ useSubViewBack: () => undefined }));
jest.mock('@op-engineering/op-sqlite', () => ({ open: () => mockDriver }));
jest.mock('../../src/state/athleteRegistry', () => {
  const core = jest.requireActual('../../src/state/athleteRegistryCore');
  return {
    loadRegistry: async () => ({ version: 1, activeId: core.DEFAULT_ATHLETE_ID, advancedToolsUnlocked: false,
      athletes: [{ id: core.DEFAULT_ATHLETE_ID, name: 'Athlete 1', dbName: core.LEGACY_DB_NAME, createdAtMs: 0 }] }),
    saveRegistry: async () => undefined,
  };
});
jest.setTimeout(60_000);

const state = () => useStore.getState();
const rows = (sql, ...params) => mockDriver.raw.prepare(sql).all(...params);
const programs = () => rows('SELECT program_id AS id, status, objective FROM training_program ORDER BY program_id');
const INPUT = { horizon: { kind: 'weeks', blockCount: 1 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] };
let finished;

/** One four-week block, trained to its end and reviewed: the program is review_due, with no block. */
beforeEach(async () => {
  authorizeAthleteDataBoot();
  mockDriver = makeNodeSqliteDriver();
  useStore.setState({ status: 'booting', error: null, session: null, lastTriage: null, block: null, program: null, todayPlan: null });
  state().boot();
  for (let i = 0; i < 500 && state().status !== 'ready'; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  expect(state().status).toBe('ready');
  state().saveProfile({ objective: 'strength', training_age: 'intermediate', equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench', 'cable_machine'] });
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  finished = { programId: state().program.programId, blockId: state().block.blockId };
  mockDriver.raw.prepare('UPDATE training_block SET start_date = ? WHERE block_id = ?').run(addDaysIso(state().today, -28), finished.blockId);
  state().refreshBlock();
  state().continueTrainingProgram();
  expect(state().error).toBeNull();
  expect(state().program).toMatchObject({ programId: finished.programId, status: 'review_due' });
  expect(state().block).toBeNull();
});

test('saving a new block archives the finished program and keeps its history', () => {
  const sessions = rows('SELECT COUNT(*) AS c FROM planned_session WHERE block_id = ?', finished.blockId)[0].c;
  expect(sessions).toBeGreaterThan(0);
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  expect(state().error).toBeNull();
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().program).toMatchObject({ programId: programs()[1].id, status: 'active', currentSequenceIndex: 1 });
  expect(state().block.blockId).not.toBe(finished.blockId);
  expect(rows('SELECT status FROM training_block WHERE block_id = ?', finished.blockId)).toEqual([{ status: 'archived' }]);
  expect(rows('SELECT COUNT(*) AS c FROM planned_session WHERE block_id = ?', finished.blockId)[0].c).toBe(sessions);
  expect(rows('SELECT program_id AS id FROM training_block_program WHERE block_id = ?', finished.blockId)).toEqual([{ id: finished.programId }]);
});

test("the new block is planned for today's goal and from today, not for the finished program's", () => {
  mockDriver.raw.prepare('UPDATE training_program SET planned_end_date = ?, start_date = ? WHERE program_id = ?')
    .run(addDaysIso(state().today, -60), addDaysIso(state().today, -88), finished.programId);
  state().refreshProgram();
  state().saveProfile({ objective: 'hypertrophy' });
  const preview = state().previewTrainingProgram(INPUT);
  expect(preview.objective).toBe('hypertrophy');
  expect(preview.plannedEndDate).toBe(addDaysIso(state().today, 28)); // the review boundary, as after any new program
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  expect(state().program).toMatchObject({ objective: 'hypertrophy', startDate: state().today, plannedEndDate: preview.plannedEndDate });
  // What was previewed is what was saved.
  expect(preview.plan.macroBlockIndex).toBe(state().blockMeta.macroBlockIndex);
});

test.each([
  ['the save fails halfway', () => {
    const real = mockDriver.executeSync.bind(mockDriver);
    const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
      if (/INSERT INTO training_program_day /.test(sql)) throw new Error('disk is full');
      return real(sql, params);
    });
    return () => spy.mockRestore();
  }],
  ['coach suggestions are on hold', () => {
    mockDriver.raw.prepare(`INSERT INTO health_support_hold (hold_id,revision,origin,state,reason_code,created_at_ms,updated_at_ms)
      VALUES ('test-hold',1,'user_requested','held','review_requested',1,1)`).run();
    return () => undefined;
  }],
])('when %s, the finished program is left as it was and nothing is half made', (_name, breakIt) => {
  const before = { programs: programs(), blocks: rows('SELECT block_id, status FROM training_block ORDER BY block_id') };
  const restore = breakIt();
  try { expect(state().createTrainingProgram(INPUT)).toBe(false); } finally { restore(); }
  expect(state().error).not.toBeNull();
  expect(programs()).toEqual(before.programs);
  expect(rows('SELECT block_id, status FROM training_block ORDER BY block_id')).toEqual(before.blocks);
  state().refreshProgram();
  expect(state().program).toMatchObject({ programId: finished.programId, status: 'review_due' });
});

test('a program that is still running is never replaced this way', () => {
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  const running = programs();
  expect(state().createTrainingProgram(INPUT)).toBe(false);
  expect(state().error).toBe('Archive the current block or program before creating another.');
  // Also with its block gone, which is not the same as finished.
  mockDriver.raw.prepare("UPDATE training_block SET status = 'archived'").run();
  state().refreshBlock();
  expect(state().block).toBeNull();
  expect(state().createTrainingProgram(INPUT)).toBe(false);
  expect(programs()).toEqual(running);
});

test.each(['refreshBlock', 'refreshProgram'])('a failed %s cannot mask refusal of a second save', (action) => {
  const previous = state().program;
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  const saved = programs();
  const activeBlock = state().block.blockId;
  const original = state()[action];
  const fail = jest.fn(() => { throw new Error('refresh unavailable'); });
  useStore.setState({ block: null, program: previous, [action]: fail });
  try { expect(state().createTrainingProgram(INPUT)).toBe(false); } finally { useStore.setState({ [action]: original }); }
  expect(fail).toHaveBeenCalledTimes(1);
  expect(state().error).toBe('Archive the current block or program before creating another.');
  expect(programs()).toEqual(saved);
  if (action === 'refreshProgram') expect(state().block?.blockId).toBe(activeBlock);
  else expect(state().program?.programId).toBe(saved[1].id);
});

test.each([false, true])('standalone regeneration cannot replace a block whose active program failed to load (pause = %s)', (paused) => {
  state().archiveTrainingProgram();
  if (paused) state().beginSuspension('injury', Date.now());
  const { refreshProgram } = state();
  const fail = jest.fn(() => { throw new Error('program read interrupted'); });
  useStore.setState({ refreshProgram: fail });
  try { expect(state().createTrainingProgram(INPUT)).toBe(true); } finally { useStore.setState({ refreshProgram }); }
  expect(fail).toHaveBeenCalledTimes(2);
  expect(state().program).toBeNull();
  const blockId = state().block.blockId;
  const saved = programs();
  expect(saved.map((p) => p.status)).toEqual(['archived', 'active']);
  const blocks = () => rows('SELECT block_id, status FROM training_block ORDER BY block_id');
  const before = blocks();
  state().generateNewBlock();
  expect(blocks()).toEqual(before);
  expect(programs()).toEqual(saved);
  expect(state().error).toBe('Review and confirm the next program block before starting it.');
  state().refreshBlock();
  state().refreshProgram();
  expect(state().block.blockId).toBe(blockId);
  expect(state().program.programId).toBe(saved[1].id);
});

test('a standalone block can still be replaced when there is no current program', () => {
  state().archiveTrainingProgram();
  state().generateNewBlock();
  const first = state().block.blockId;
  state().generateNewBlock();
  expect(state().error).toBeNull();
  expect(state().block.blockId).not.toBe(first);
  expect(rows('SELECT status FROM training_block WHERE block_id = ?', first)).toEqual([{ status: 'archived' }]);
  expect(programs().map((p) => p.status)).toEqual(['archived']);
});

test.each([false, true])('continuing twice after a missed refresh keeps the new block (pause = %s)', (paused) => {
  expect(state().createTrainingProgram({ ...INPUT, horizon: { kind: 'weeks', blockCount: 3 } })).toBe(true);
  const outgoing = state().block.blockId;
  mockDriver.raw.prepare('UPDATE training_block SET start_date = ? WHERE block_id = ?').run(addDaysIso(state().today, -28), outgoing);
  state().refreshBlock();
  if (paused) state().beginSuspension('life', Date.now());
  const { refreshBlock } = state();
  useStore.setState({ refreshBlock: () => { throw new Error('missed continuation'); } });
  try { expect(() => state().continueTrainingProgram()).toThrow('missed continuation'); } finally { useStore.setState({ refreshBlock }); }
  const snapshot = () => ({
    blocks: rows('SELECT block_id, status FROM training_block ORDER BY block_id'),
    program: rows('SELECT * FROM training_program ORDER BY program_id'),
    links: rows('SELECT * FROM training_block_program ORDER BY block_id'),
    pause: rows('SELECT * FROM block_suspension_origin ORDER BY block_id'),
  });
  const before = snapshot();
  const active = before.blocks.find((b) => b.status === 'active').block_id;
  expect(active).not.toBe(outgoing);
  expect(state().block.blockId).toBe(outgoing);
  expect(before.pause.some((p) => p.block_id === active)).toBe(paused);
  state().continueTrainingProgram();
  expect(snapshot()).toEqual(before);
  expect(state().error).toBe('The current block is not ready to continue.');
  expect(state().block.blockId).toBe(active);
  expect(state().program.currentSequenceIndex).toBe(paused ? 1 : 2);
});

test('a missed standalone refresh never authorizes replacement of an unseen block', () => {
  state().archiveTrainingProgram();
  state().generateNewBlock();
  const { refreshBlock } = state();
  useStore.setState({ refreshBlock: () => { throw new Error('missed replacement'); } });
  try { expect(() => state().generateNewBlock()).toThrow('missed replacement'); } finally { useStore.setState({ refreshBlock }); }
  const blocks = () => rows('SELECT block_id, status FROM training_block ORDER BY block_id');
  const before = blocks();
  const active = before.find((b) => b.status === 'active').block_id;
  expect(state().block.blockId).not.toBe(active);
  state().generateNewBlock();
  expect(blocks()).toEqual(before);
  expect(state().block.blockId).toBe(active);
});

function saveTestRoutine() {
  const movementId = rows("SELECT movement_id FROM movement WHERE name = 'Barbell Bench Press - Medium Grip'")[0].movement_id;
  return state().saveRoutineTemplate({
    name: 'Bench day', schemaType: 'LINEAR',
    slots: [{ dayIndex: 1, slotIndex: 1, movementId, role: 'major', sets: 3, reps: 5, targetRpe: 8 }],
  });
}

const planRows = () => ({
  programs: programs(),
  blocks: rows('SELECT * FROM training_block ORDER BY block_id'),
  sessions: rows('SELECT * FROM planned_session ORDER BY planned_session_id'),
  slots: rows('SELECT * FROM planned_slot ORDER BY planned_slot_id'),
  routines: rows('SELECT * FROM planned_session_routine_context ORDER BY planned_session_id'),
});

// A committed replacement can outlive both attempts to read the new program.
function missSavedProgramReads(save) {
  const execute = mockDriver.executeSync.bind(mockDriver);
  let committed = false;
  let failures = 0;
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (committed && failures < 2 && /FROM training_program tp\s+LEFT JOIN training_block_program/i.test(sql)) {
      failures += 1;
      throw new Error('program unavailable');
    }
    const result = execute(sql, params);
    if (sql === 'COMMIT') committed = true;
    return result;
  });
  try { save(); } finally { spy.mockRestore(); }
  expect(failures).toBe(2);
}

test.each([false, true])('Today cannot discard a saved override after both program reads fail (pause = %s)', (paused) => {
  if (paused) state().beginSuspension('injury', Date.now());
  const override = { dayIndex: 1, slotIndex: 1, sets: 2, reps: 5, targetRpe: 6 };
  missSavedProgramReads(() => {
    expect(state().createTrainingProgram({ ...INPUT, slotOverrides: [override] })).toBe(true);
  });
  state().saveProfile({ equipment_inventory: [] });
  expect(state().todayPlanEquipmentConflict()).toBe(true);
  const before = planRows();
  const id = state().todayPlan.plannedSessionId;
  const firstSlot = () => rows('SELECT sets, reps, target_rpe FROM planned_slot WHERE planned_session_id = ? AND slot_index = 1', id)[0];
  const expected = { sets: override.sets, reps: override.reps, target_rpe: override.targetRpe };
  expect(firstSlot()).toEqual(expected);
  expect(state().updateTodayPlannedWorkout()).toBe(false);
  expect(planRows()).toEqual(before);
  expect(state().program.status).toBe('active');
  // A fresh, explicit update may substitute the movement but must keep its dose.
  expect(state().updateTodayPlannedWorkout()).toBe(true);
  expect(state().todayPlanEquipmentConflict()).toBe(false);
  expect(firstSlot()).toEqual(expected);
});

test.each([false, true])('Today reloads edits with the same program ID before replacing slots (pause = %s)', (paused) => {
  if (paused) state().beginSuspension('injury', Date.now());
  const plan = (sets, reps, targetRpe) => ({
    ...INPUT, slotOverrides: [{ dayIndex: 1, slotIndex: 1, sets, reps, targetRpe }],
  });
  expect(state().createTrainingProgram(plan(4, 8, 7))).toBe(true);
  const id = state().program.programId;
  const execute = mockDriver.executeSync.bind(mockDriver);
  let committed = false;
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (committed && /FROM training_program tp\s+LEFT JOIN training_block_program/i.test(sql)) {
      throw new Error('program read unavailable');
    }
    const result = execute(sql, params);
    if (sql === 'COMMIT') committed = true;
    return result;
  });
  try {
    state().updateProgramPreferences(plan(2, 5, 6));
    expect(committed).toBe(true);
    state().saveProfile({ equipment_inventory: [] });
    expect(state().todayPlanEquipmentConflict()).toBe(true);
    const before = planRows();
    expect(state().updateTodayPlannedWorkout()).toBe(false);
    expect(planRows()).toEqual(before);
  } finally { spy.mockRestore(); }
  expect(state().updateTodayPlannedWorkout()).toBe(true);
  expect(state().program.programId).toBe(id);
  expect(state().todayPlanEquipmentConflict()).toBe(false);
  expect(rows('SELECT sets, reps, target_rpe FROM planned_slot WHERE planned_session_id = ? AND slot_index = 1',
    state().todayPlan.plannedSessionId)).toEqual([{ sets: 2, reps: 5, target_rpe: 6 }]);
});

// Exercise the actual form, its return to Plan and the two routine buttons.
test.each([false, true])('a routine cannot overwrite the saved program after both reads fail (pause = %s)', (paused) => {
  saveTestRoutine();
  mockDriver.raw.prepare('INSERT INTO sleep_daily (date, in_bed_min, asleep_min) VALUES (?, 480, 420)').run(state().today);
  mockDriver.executeSync(require('@ak/core-db').MATERIALIZE_STATE_VECTOR_SQL, [state().today]);
  state().refreshVector();
  state().computePrescription([]);
  if (paused) state().beginSuspension('injury', Date.now());

  const view = render(<BlockScreen />);
  fireEvent.press(view.getByText('Set up a four-week block'));
  missSavedProgramReads(() => fireEvent.press(view.getByRole('button', { name: 'Create program' })));
  const saved = planRows();
  expect(saved.programs.map((p) => p.status)).toEqual(['archived', 'active']);
  fireEvent.press(view.getByText('Routine templates'));
  const useDay = view.queryByText('Use day 1 today');
  if (useDay) {
    fireEvent.press(useDay);
    fireEvent.press(view.getByText('Confirm day 1'));
  }
  expect(planRows()).toEqual(saved);
  expect(view.queryByText('Use day 1 today')).toBeNull();
  expect(state().program).toMatchObject({ programId: saved.programs[1].id, status: 'active' });
  if (useDay) {
    const refusal = /Standalone routines cannot replace/;
    expect(view.getByText(refusal)).toBeTruthy();
    fireEvent.press(view.getByText('Change future blocks'));
    expect(view.getByText('Save future preferences')).toBeTruthy();
    expect(view.queryByText(refusal)).toBeNull();
    expect(view.queryByText('program unavailable')).toBeNull();
  }
  view.unmount();
  state().refreshProgram();
  state().refreshBlock();
  expect(planRows()).toEqual(saved);
});

test('a standalone routine still works after the program finishes', () => {
  const template = saveTestRoutine();
  const result = state().freezeRoutineTemplateToPlannedSession(template.routineTemplateId);
  expect(result.plannedSessionId).toBeGreaterThan(0);
  expect(state().block).not.toBeNull();
  expect(programs().map((p) => p.status)).toEqual(['review_due']);
  expect(state().todayPlan.plannedSessionId).toBe(result.plannedSessionId);
});

test.each(['routine', 'block'].flatMap(route => [false, true].flatMap(paused =>
  [0, 1, 2].map(failures => [route, paused, failures]),
)))('standalone %s retries only the committed block read (paused = %s, failures = %s)', (route, paused, failures) => {
  const template = saveTestRoutine();
  if (paused) state().beginSuspension('injury', Date.now());
  const original = mockDriver.executeSync.bind(mockDriver);
  let reads = 0;
  let commits = 0;
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (commits && /SELECT block_id, start_date, objective, created_at_ms FROM training_block/.test(sql)) {
      reads += 1;
      if (reads <= failures) throw new Error('block details interrupted');
    }
    const result = original(sql, params);
    if (sql === 'COMMIT') commits += 1;
    return result;
  });
  const save = () => route === 'routine'
    ? state().freezeRoutineTemplateToPlannedSession(template.routineTemplateId)
    : state().generateNewBlock();
  try {
    if (failures === 2) expect(save).toThrow('block details interrupted');
    else save();
    expect(commits).toBe(1);
    expect(reads).toBe(failures === 0 ? 1 : 2);
    const afterCommit = spy.mock.calls.slice(spy.mock.calls.findIndex(([sql]) => sql === 'COMMIT') + 1);
    expect(afterCommit.some(([sql]) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|BEGIN)/i.test(sql))).toBe(false);
  } finally {
    spy.mockRestore();
  }
  const saved = planRows();
  expect(saved.blocks.map(b => b.status)).toEqual(['archived', 'active']);
  if (failures === 2) {
    expect(state().block).toBeNull();
    state().refreshBlock();
  }
  expect(state().block.blockId).toBe(saved.blocks[1].block_id);
  if (route === 'routine') expect(state().todayPlan.plannedSessionId).toBe(saved.routines[0].planned_session_id);
  expect(planRows()).toEqual(saved);
});

test('a routine cannot modify a standalone block the screen missed', () => {
  const template = saveTestRoutine();
  const { refreshBlock } = state();
  useStore.setState({ refreshBlock: () => { throw new Error('missed standalone block'); } });
  try { expect(() => state().generateNewBlock()).toThrow('missed standalone block'); } finally { useStore.setState({ refreshBlock }); }
  const before = planRows();
  expect(state().block).toBeNull();
  expect(() => state().freezeRoutineTemplateToPlannedSession(template.routineTemplateId)).toThrow(/current block/);
  expect(planRows()).toEqual(before);
  expect(state().block.blockId).toBe(before.blocks[1].block_id);
});

test.each(['none', 'write', 'once', 'persistent'])('saving future preferences closes the form only on commit (fault = %s)', (fault) => {
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  const id = state().program.programId;
  const view = render(<BlockScreen />);
  fireEvent.press(view.getByText(state().vector === null ? 'Manage program' : 'Change future blocks'));
  fireEvent.press(view.getByText('8 wk'));
  let commits = 0;
  let reads = 0;
  const repeatedWrites = [];
  const execute = mockDriver.executeSync.bind(mockDriver);
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (fault === 'write' && /INSERT INTO training_program_day /.test(sql)) throw new Error('write refused');
    if (commits) {
      if (!/^\s*SELECT\b/.test(sql)) repeatedWrites.push(sql);
      if (/FROM training_program tp\s+LEFT JOIN training_block_program/i.test(sql)) {
        reads += 1;
        if (fault === 'persistent' || (fault === 'once' && reads === 1)) throw new Error('read unavailable');
      }
    }
    const result = execute(sql, params);
    if (sql === 'COMMIT') commits += 1;
    return result;
  });
  try { fireEvent.press(view.getByText('Save future preferences')); } finally { spy.mockRestore(); }
  const saved = fault !== 'write';
  const count = saved ? 2 : 1;
  expect(rows('SELECT planned_block_count FROM training_program WHERE program_id = ?', id)[0].planned_block_count).toBe(count);
  expect(view.queryByText('Save future preferences') === null).toBe(saved);
  expect(commits).toBe(saved ? 1 : 0);
  expect(reads).toBe(!saved ? 0 : fault === 'none' ? 1 : 2);
  expect(repeatedWrites).toEqual([]);
  if (fault === 'persistent') expect(state().error).toBe('read unavailable');
  else if (saved) expect(state().error).toBeNull();
  expect(state().program.plannedBlockCount).toBe(count);
  view.unmount();
  state().refreshProgram();
  expect(state().program.plannedBlockCount).toBe(count);
});

test.each([false, true])('a later horizon edit keeps committed overrides after both reads fail (paused = %s)', (paused) => {
  if (paused) state().beginSuspension('injury', Date.now());
  const preferences = (sets, reps, targetRpe) => ({
    ...INPUT, slotOverrides: [{ dayIndex: 1, slotIndex: 1, sets, reps, targetRpe }],
  });
  expect(state().createTrainingProgram(preferences(4, 8, 7))).toBe(true);
  const id = state().program.programId;
  const savedSlot = () => rows(
    'SELECT sets, reps, target_rpe FROM training_program_slot_override WHERE program_id = ?', id,
  );
  const { refreshProgram } = state();
  const fail = jest.fn(() => { throw new Error('post-save program read failed'); });
  useStore.setState({ refreshProgram: fail });
  try {
    expect(state().updateProgramPreferences(preferences(2, 5, 6))).toBe(true);
  } finally {
    useStore.setState({ refreshProgram });
  }
  expect(fail).toHaveBeenCalledTimes(2);
  expect(savedSlot()).toEqual([{ sets: 2, reps: 5, target_rpe: 6 }]);

  const view = render(<BlockScreen />);
  fireEvent.press(view.getByText(state().vector === null ? 'Manage program' : 'Change future blocks'));
  fireEvent.press(view.getByText('8 wk'));
  fireEvent.press(view.getByText('Save future preferences'));
  expect(view.queryByText('Save future preferences')).toBeNull();
  view.unmount();
  state().refreshProgram();
  expect(state().program).toMatchObject({ programId: id, plannedBlockCount: 2 });
  expect(savedSlot()).toEqual([{ sets: 2, reps: 5, target_rpe: 6 }]);
});

test.each([false, true].flatMap(gated => ['relative_day_index', 'iso_weekday'].map(mode => [gated, mode])))(
  'a stale edit of a finished program refreshes Plan without writing (gated = %s, mode = %s)', (gated, scheduleMode) => {
  // With iso_weekday the form input stays unchanged when editing turns into
  // creation. The preview must still drop the old program's date anchor.
  expect(state().createTrainingProgram({ ...INPUT, scheduleMode })).toBe(true);
  const id = state().program.programId;
  mockDriver.raw.prepare('UPDATE training_program SET start_date = ?, planned_end_date = ? WHERE program_id = ?')
    .run(addDaysIso(state().today, -28), state().today, id);
  state().refreshProgram();
  mockDriver.raw.prepare('UPDATE training_block SET start_date = ? WHERE block_id = ?')
    .run(addDaysIso(state().today, -28), state().block.blockId);
  state().refreshBlock();
  const { refreshProgram } = state();
  useStore.setState({ refreshProgram: () => { throw new Error('missed end of program'); } });
  try {
    expect(() => state().continueTrainingProgram()).toThrow('missed end of program');
  } finally {
    useStore.setState({ refreshProgram });
  }
  expect(state().program.status).toBe('active');
  expect(state().block).toBeNull();
  const saved = planRows();
  expect(saved.programs.at(-1)).toMatchObject({ id, status: 'review_due' });
  if (!gated) {
    mockDriver.raw.prepare('INSERT INTO sleep_daily (date, in_bed_min, asleep_min) VALUES (?, 480, 420)').run(state().today);
    mockDriver.executeSync(require('@ak/core-db').MATERIALIZE_STATE_VECTOR_SQL, [state().today]);
    state().refreshVector();
    state().computePrescription([]);
  }
  const view = render(<BlockScreen />);
  if (gated) {
    fireEvent.press(view.getByText('Start a new block'));
    fireEvent.press(view.getByText('Auto'));
  } else {
    fireEvent.press(view.getByText('Set up a four-week block'));
  }
  fireEvent.press(view.getByText('8 wk'));
  expect(view.getByText(new RegExp('Normalized review boundary: ' + addDaysIso(state().today, 28)))).toBeTruthy();
  const execute = jest.spyOn(mockDriver, 'executeSync');
  try {
    fireEvent.press(view.getByText('Save future preferences'));
    expect(execute.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
  } finally {
    execute.mockRestore();
  }
  expect(planRows()).toEqual(saved);
  expect(state().program).toMatchObject({ programId: id, status: 'review_due' });
  expect(view.queryByText('Save future preferences')).toBeNull();
  expect(view.getByText(new RegExp('Normalized review boundary: ' + addDaysIso(state().today, 56)))).toBeTruthy();
  fireEvent.press(view.getByText('Cancel'));
  expect(view.getByText('Reassess goal')).toBeTruthy();
  view.unmount();
});

test('an unreadable edited program before commit rolls the edit back', () => {
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  const previous = state().program;
  const original = mockDriver.executeSync.bind(mockDriver);
  let wrote = false;
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (/UPDATE training_program SET horizon_kind/.test(sql)) wrote = true;
    if (wrote && /^\s*SELECT\b/.test(sql) && /FROM training_program_slot_override/.test(sql)) throw new Error('override read failed');
    return original(sql, params);
  });
  try {
    expect(state().updateProgramPreferences({ ...INPUT, horizon: { kind: 'weeks', blockCount: 2 } })).toBe(false);
    expect(state().error).toBe('override read failed');
    expect(spy.mock.calls.filter(([sql]) => sql === 'ROLLBACK')).toHaveLength(1);
    expect(spy.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
    expect(state().program).toEqual(previous);
  } finally {
    spy.mockRestore();
  }
  state().refreshProgram();
  expect(state().program).toEqual(previous);
});

test('a failed sport read during a paused dated edit cannot repeat the save or block the program refresh', () => {
  expect(state().saveSport({
    sportId: 'powerlifting', outcomeId: 'bigger_competition_lifts', experienceId: '2_to_5_years',
    otherSportName: null, practiceSessionsPerWeek: 0, matchesPerWeek: 2,
    typicalSessionMinutes: null, competitionDate: null,
  })).toBe(true);
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  state().beginSuspension('injury', Date.now());
  const date = addDaysIso(state().today, 55);
  const { refreshSport } = state();
  const sport = jest.fn(() => { throw new Error('sport read failed'); });
  const execute = jest.spyOn(mockDriver, 'executeSync');
  useStore.setState({ refreshSport: sport });
  try {
    expect(state().updateProgramPreferences({ ...INPUT, horizon: { kind: 'date', requestedReviewDate: date } })).toBe(true);
    expect(sport).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls.filter(([sql]) => sql === 'COMMIT')).toHaveLength(1);
    expect(state().program.requestedReviewDate).toBe(date);
    expect(state().error).toBe('sport read failed');
  } finally {
    useStore.setState({ refreshSport });
    execute.mockRestore();
  }
});

test('the form Plan opens for a finished program can be saved', () => {
  const onComplete = jest.fn();
  const view = render(<ProgramSetupScreen onComplete={onComplete} onCancel={jest.fn()} />);
  fireEvent.press(view.getByRole('button', { name: 'Create program' }));
  expect(state().error).toBeNull();
  expect(onComplete).toHaveBeenCalledTimes(1);
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
});

test('a new dated plan uses the upcoming competition rather than the finished review date', () => {
  const meet = addDaysIso(state().today, 42);
  expect(state().saveSport({
    sportId: 'powerlifting', outcomeId: 'bigger_competition_lifts', experienceId: '2_to_5_years',
    otherSportName: null, practiceSessionsPerWeek: 0, matchesPerWeek: 2,
    typicalSessionMinutes: null, competitionDate: meet,
  })).toBe(true);
  const old = addDaysIso(state().today, -1);
  mockDriver.raw.prepare("UPDATE training_program SET start_date = ?, horizon_kind = 'date', requested_review_date = ?, planned_end_date = ? WHERE program_id = ?")
    .run(addDaysIso(old, -28), old, old, finished.programId);
  state().refreshProgram();
  expect(state().program).toMatchObject({ status: 'review_due', requestedReviewDate: old });
  const onComplete = jest.fn();
  const view = render(<ProgramSetupScreen onComplete={onComplete} onCancel={jest.fn()} />);
  fireEvent.press(view.getByLabelText('Fine-tune your program (optional)'));
  expect(view.getByPlaceholderText('YYYY-MM-DD').props.value).toBe(meet);
  fireEvent.press(view.getByRole('button', { name: 'Create program' }));
  expect(onComplete).toHaveBeenCalledTimes(1);
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().program.requestedReviewDate).toBe(meet);
  expect(state().sport.competitionDate).toBe(meet);
});

test.each([false, true])('an active block missed by the screen still prevents program creation (pause = %s)', (paused) => {
  if (paused) state().beginSuspension('injury', Date.now());
  const { refreshBlock } = state();
  useStore.setState({ refreshBlock: () => { throw new Error('read interrupted'); } });
  try { expect(() => state().generateNewBlock()).toThrow('read interrupted'); } finally { useStore.setState({ refreshBlock }); }
  const blocks = () => rows('SELECT block_id, status FROM training_block ORDER BY block_id');
  const before = blocks();
  expect(before.map((b) => b.status)).toEqual(['archived', 'active']);
  expect(state().block).toBeNull();
  expect(state().createTrainingProgram(INPUT)).toBe(false);
  expect(state().error).toBe('Archive the current block or program before creating another.');
  expect(blocks()).toEqual(before);
  expect(programs().map((p) => p.status)).toEqual(['review_due']);
  expect(state().block.blockId).toBe(before[1].block_id);
});

// Review (PR 422): a pause can be open when the new block is saved. Its first
// block is then training during the pause, as for any program made in one, and
// the program itself still starts at its own block 1.
test.each([['saved directly', false], ['saved after "Reassess goal"', true]])('during a pause, a new program %s keeps all its blocks', (_name, reassessFirst) => {
  state().beginSuspension('injury', Date.now());
  if (reassessFirst) { state().archiveTrainingProgram(); expect(state().program).toBeNull(); }
  expect(state().createTrainingProgram(INPUT)).toBe(true);
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().program.currentSequenceIndex).toBe(0);
  expect(rows('SELECT COUNT(*) AS c FROM block_suspension_origin WHERE block_id = ?', state().block.blockId)[0].c).toBe(1);

  state().endSuspension(Date.now());
  mockDriver.raw.prepare('UPDATE training_block SET start_date = ? WHERE block_id = ?').run(addDaysIso(state().today, -28), state().block.blockId);
  state().refreshBlock();
  state().continueTrainingProgram();
  expect(state().error).toBeNull();
  expect(state().program).toMatchObject({ status: 'active', currentSequenceIndex: 1 });
  expect(state().block).not.toBeNull();
});

test.each([
  { part: 'block', query: /SELECT block_id, start_date, objective, created_at_ms FROM training_block/i, failures: 1 },
  { part: 'program', query: /FROM training_program tp\s+LEFT JOIN training_block_program/i, failures: 1 },
  { part: 'program', query: /FROM training_program tp\s+LEFT JOIN training_block_program/i, failures: 2 },
])('after commit, the $part read gets one read-only retry (failures = $failures)', ({ query, failures }) => {
  const execute = mockDriver.executeSync.bind(mockDriver);
  let committed = false;
  let attempts = 0;
  const writesAfterCommit = [];
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (committed) {
      if (!/^\s*SELECT\b/i.test(sql)) writesAfterCommit.push(sql);
      if (query.test(sql) && ++attempts <= failures) throw new Error('read unavailable');
    }
    const result = execute(sql, params);
    if (sql === 'COMMIT') committed = true;
    return result;
  });
  try { expect(state().createTrainingProgram(INPUT)).toBe(true); } finally { spy.mockRestore(); }
  expect(attempts).toBe(2);
  expect(writesAfterCommit).toEqual([]);
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().block.blockId).not.toBe(finished.blockId);
  if (failures === 2) {
    expect(state().error).toBe('read unavailable');
    state().refreshProgram();
  } else {
    expect(state().error).toBeNull();
  }
  expect(state().program).toMatchObject({ programId: programs()[1].id, status: 'active' });
});

test('a transient sport read after a dated save does not leave Plan on the finished program', () => {
  expect(state().saveSport({
    sportId: 'powerlifting', outcomeId: 'bigger_competition_lifts', experienceId: '2_to_5_years',
    otherSportName: null, practiceSessionsPerWeek: 0, matchesPerWeek: 2,
    typicalSessionMinutes: null, competitionDate: null,
  })).toBe(true);
  const date = addDaysIso(state().today, 25);
  const { refreshSport } = state();
  const read = jest.fn(refreshSport).mockImplementationOnce(() => { throw new Error('sport unavailable'); });
  useStore.setState({ refreshSport: read });
  try {
    expect(state().createTrainingProgram({ ...INPUT, horizon: { kind: 'date', requestedReviewDate: date } })).toBe(true);
  } finally { useStore.setState({ refreshSport }); }
  expect(read).toHaveBeenCalledTimes(2);
  expect(state().error).toBeNull();
  expect(state().sport.competitionDate).toBe(date);
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().program).toMatchObject({ programId: programs()[1].id, status: 'active' });
  expect(state().block).not.toBeNull();
});

test.each([
  ['length', { sessionDurationCapMin: 43 }],
  ['effort', { baseRpeCap: 7 }],
])('a failed prescription read after changing %s still refreshes Plan without repeating prescription work', (_name, change) => {
  mockDriver.raw.prepare('INSERT INTO sleep_daily (date, in_bed_min, asleep_min) VALUES (?, ?, ?)').run(state().today, 480, 420);
  mockDriver.executeSync(require('@ak/core-db').MATERIALIZE_STATE_VECTOR_SQL, [state().today]);
  state().refreshVector();
  state().computePrescription([]);
  expect(state().prescription).not.toBeNull();
  const execute = mockDriver.executeSync.bind(mockDriver);
  let committed = false;
  let attempts = 0;
  const spy = jest.spyOn(mockDriver, 'executeSync').mockImplementation((sql, params) => {
    if (committed && /SELECT report_id FROM subjective_report/.test(sql)) {
      attempts += 1;
      if (attempts === 1) throw new Error('report unavailable');
    }
    const result = execute(sql, params);
    if (sql === 'COMMIT') committed = true;
    return result;
  });
  try { expect(state().createTrainingProgram({ ...INPUT, ...change })).toBe(true); } finally { spy.mockRestore(); }
  expect(attempts).toBe(1);
  expect(state().error).toBe('report unavailable');
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  expect(state().program).toMatchObject({ programId: programs()[1].id, status: 'active' });
  expect(state().block).not.toBeNull();
});

// A persistent read failure leaves the error in the store. The save still succeeded.
test('a refresh that fails after the save does not report the saved program as not saved', () => {
  const { refreshBlock } = state();
  useStore.setState({ refreshBlock: () => { throw new Error('database is locked'); } });
  try { expect(state().createTrainingProgram(INPUT)).toBe(true); } finally { useStore.setState({ refreshBlock }); }
  expect(state().error).toBe('database is locked');
  expect(programs().map((p) => p.status)).toEqual(['archived', 'active']);
  const saved = programs();
  expect(state().createTrainingProgram(INPUT)).toBe(false);
  expect(programs()).toEqual(saved);
  expect(state().error).toBe('Archive the current block or program before creating another.');
  expect(state().program.programId).toBe(saved[1].id);
  expect(state().block).not.toBeNull();
  // The next refresh shows it.
  state().refreshBlock();
  state().refreshProgram();
  expect(state().program).toMatchObject({ programId: programs()[1].id, status: 'active' });
  expect(state().block).not.toBeNull();
});
