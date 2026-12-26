/**
 * A "Something feels off" note worded exactly like one of the app's own phrases
 * matches it with a cosine of 1, and float rounding puts that a hair above 1.
 * subjective_report only accepts -1 to 1, so the report was refused: nothing was
 * saved, and a note that must stop training did not stop it.
 *
 * The REAL store over the production migration chain, as in SessionFeelStore.test.js.
 */
import { flattenTexts } from '@ak/inference';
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

const codebase = require('../../../../packages/inference/assets/phrase-codebase.json');
const { vectors } = require('../../../../packages/inference/assets/phrase-codebase.vectors.json');
const phrases = flattenTexts(codebase).map((row, index) => ({ text: row.text, entry: codebase.entries[row.entryIndex], vector: vectors[index] }));
const state = () => useStore.getState();
const reports = () => mockDriver.raw.prepare('SELECT matched_entry_id AS id, similarity, halt FROM subjective_report').all();

beforeEach(async () => {
  authorizeAthleteDataBoot();
  mockDriver = makeNodeSqliteDriver();
  useStore.setState({ status: 'booting', error: null, session: null, lastTriage: null, prescription: null });
  state().boot();
  for (let i = 0; i < 500 && state().status !== 'ready'; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  expect(state().status).toBe('ready');
});
afterEach(() => { state().setEmbedder(null); });

test('every phrase the app knows, typed word for word, is saved, and stops training when it must', async () => {
  const refused = [];
  const notStopped = [];
  for (const { text, entry, vector } of phrases) {
    mockDriver.raw.exec('DELETE FROM report_severity; DELETE FROM subjective_report');
    // Readiness is what the Plan form needs before it takes a report.
    useStore.setState({ error: null, lastTriage: null, vector: { ...(state().vector ?? {}), date: state().today,
      readiness_score: 70, hrv_component: 50, load_component: 50, sleep_component: 50, acwr: 1, hrv_z: null } });
    state().setEmbedder({ embed: async () => Float32Array.from(vector) });
    const sent = await state().reportSubjective(text, 8);
    const [row] = reports();
    if (!sent || row === undefined) refused.push(`${text}: ${state().error}`);
    else if (row.similarity > 1) refused.push(`${text}: ${row.similarity}`);
    if (entry.guardrail.halt && row?.halt !== 1) notStopped.push(text);
  }
  expect(phrases.length).toBeGreaterThan(40);
  expect(notStopped).toEqual([]);
  expect(refused).toEqual([]);
});
