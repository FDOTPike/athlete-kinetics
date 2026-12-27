/**
 * Owner decision D-8, 2026-12-25 (audit finding F-21): the first week of a new
 * program has fewer sessions than the athlete chose, and only program setup
 * said why. Plan now shows the same sentence while that week lasts.
 *
 * The REAL store over the production migration chain.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { INTRODUCTORY_WEEK1_NOTE, addDaysIso } from '@ak/inference';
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

beforeEach(async () => {
  authorizeAthleteDataBoot();
  mockDriver = makeNodeSqliteDriver();
  useStore.setState({ status: 'booting', error: null, session: null, lastTriage: null, block: null, program: null, todayPlan: null });
  state().boot();
  for (let i = 0; i < 500 && state().status !== 'ready'; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  expect(state().status).toBe('ready');
  state().saveProfile({ training_age: 'intermediate', equipment_inventory: ['barbell', 'squat_rack', 'dumbbells', 'bench', 'cable_machine'] });
  expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 2, 4, 5] })).toBe(true);
});
const shown = () => { const view = render(<BlockScreen />); const n = screen.queryAllByText(INTRODUCTORY_WEEK1_NOTE).length; view.unmount(); return n; };
const at = (days) => useStore.setState({ today: addDaysIso(state().block.startDate, days) });

test('week 1 of a new program shows it once, with and without readiness data, and week 2 does not', () => {
  const perWeek = (week) => state().blockSessions.filter((s) => s.weekIndex === week).length;
  expect(perWeek(1)).toBeLessThan(perWeek(2)); // the week really is shorter
  at(0);
  useStore.setState({ vector: null });
  expect(shown()).toBe(1);
  useStore.setState({ vector: { date: state().today, readiness_score: 70, hrv_component: 50, load_component: 50, sleep_component: 50, acwr: 1,
    acute_load_kg: 0, chronic_load_kg: 0, hrv_z: null, sleep_efficiency_pct: null, spo2_component: 50, ln_rmssd: null, spo2_night_mean: null, computed_at_ms: 1 } });
  expect(shown()).toBe(1);
  at(6);
  expect(shown()).toBe(1);
  at(7);
  expect(shown()).toBe(0);
});

test('a block made while the program is paused does not show it, though the program is still at its first block', () => {
  at(0);
  expect(shown()).toBe(1);
  const first = state().block.blockId;
  // Old enough to continue from, as in SuspensionLifecycle.test.js.
  const start = addDaysIso(state().today, -28);
  mockDriver.raw.prepare('UPDATE training_block SET start_date = ? WHERE block_id = ?').run(start, first);
  state().refreshBlock();
  expect(state().beginSuspension('injury', Date.now())).toBeGreaterThan(0);
  state().continueTrainingProgram();
  expect(state().error).toBeNull();
  expect(state().block.blockId).not.toBe(first);
  expect(state().program.currentSequenceIndex).toBe(1);
  at(0);
  expect(shown()).toBe(0);
});

test('a later block of the program does not show it', () => {
  at(0);
  mockDriver.raw.prepare('UPDATE training_block_program SET sequence_index = 2 WHERE block_id = ?').run(state().block.blockId);
  state().refreshBlock();
  at(0);
  expect(shown()).toBe(0);
});
