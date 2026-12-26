/**
 * WarmupPresetsPanel.test.js — WO-WARMUP-02 store, SQLite, UI & UI-law contracts.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  MAX_WARMUP_PRESETS,
  MAX_WARMUP_PRESET_ITEMS,
  PREHAB_TARGET_LABEL,
  PREPARATION_CATALOG_DRILLS,
  WARMUP_COPY,
  WARMUP_PURPOSE_LABEL,
  WARMUP_SESSION_TYPE_LABEL,
} from '@ak/inference';
import { closeStoreDatabaseForRestore, restartStoreAfterRestore, useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } from '../../src/state/dataMaintenanceLock';
import ProfileScreen from '../../src/screens/ProfileScreen';
import { WarmupPresetsPanel } from '../../src/components/WarmupPresetsPanel';
import { PreparationPanel } from '../../src/components/PreparationPanel';
import { ScrollIntoViewContext } from '../../src/components/KeyboardAwareScrollView';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';

let mockDrivers;
let mockRegistry;
function mockDriverFor(name) {
  if (!mockDrivers.has(name)) mockDrivers.set(name, { ...makeNodeSqliteDriver(), close: jest.fn() });
  return mockDrivers.get(name);
}

jest.mock('../../src/navigation/navigation', () => ({ useSubViewBack: () => undefined }));
jest.mock('@op-engineering/op-sqlite', () => ({ open: ({ name }) => mockDriverFor(name) }));
jest.mock('../../src/state/athleteRegistry', () => ({
  loadRegistry: async () => mockRegistry,
  saveRegistry: async (next) => { mockRegistry = next; return true; },
}));

jest.setTimeout(60_000);

const A = 'athlete_kinetics.db';
const B = 'athlete_b.db';
const state = () => useStore.getState();
const raw = (dbName = A) => mockDrivers.get(dbName).raw;
const settle = async () => { for (let n = 0; n < 12; n += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
const press = (testID) => act(() => { fireEvent.press(screen.getByTestId(testID)); });
const pressLabel = (label) => act(() => { fireEvent.press(screen.getByLabelText(label)); });
const type = (testID, text) => act(() => { fireEvent.changeText(screen.getByTestId(testID), text); });

const OWNED_EQUIPMENT = ['barbell', 'squat_rack', 'dumbbells', 'bench', 'bands', 'cable_machine', 'mats'];

const boot = async () => {
  useStore.setState({
    status: 'booting', error: null, activeAthleteId: 'default', session: null, runner: null,
    focus: null, goals: [], sport: null, goalMovements: {}, blockEmphasis: null,
    block: null, program: null, todayPlan: null, preparation: null,
    warmupPresets: [], warmupSessionTypeAssignments: {}, plannedSessionWarmupOverrides: {},
    freeFormWarmupOverride: null,
  });
  state().boot();
  await settle();
  expect(state().status).toBe('ready');
};

beforeEach(async () => {
  resetDataMaintenanceLockForTests();
  authorizeAthleteDataBoot();
  let nowMs = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => ++nowMs);
  mockDrivers = new Map();
  mockRegistry = {
    version: 1,
    activeId: 'default',
    advancedToolsUnlocked: false,
    athletes: [
      { id: 'default', name: 'Athlete 1', dbName: A, createdAtMs: 0 },
      { id: 'athlete-b', name: 'Athlete B', dbName: B, createdAtMs: 1 },
    ],
  };
  await boot();
  state().saveProfile({ training_age: 'intermediate', equipment_inventory: OWNED_EQUIPMENT });
});

afterEach(async () => {
  await settle();
  jest.restoreAllMocks();
});

const item = (overrides = {}) => ({
  itemOrder: 0,
  sourceKind: 'catalog_drill',
  catalogDrillId: 'mobilise.leg_swings',
  prehabTargetId: null,
  movementId: null,
  title: 'Leg swings',
  sets: 1,
  doseKind: 'time',
  doseAmount: 30,
  perSide: true,
  cueNote: null,
  ...overrides,
});

const draft = (overrides = {}) => ({
  name: 'Lower body prep',
  purpose: 'gpp',
  weaknessTarget: null,
  includeRampSets: true,
  items: [item()],
  ...overrides,
});

describe('WarmupPresetsPanel UI CRUD & validation', () => {
  test('is collapsed by default in ProfileScreen, expands to empty copy, and supports GPP, Prehab, and Rehab/Physio CRUD', () => {
    render(<ProfileScreen />);
    act(() => { fireEvent.press(screen.getByLabelText('Training')); });
    const panel = screen.getByTestId('warmup-presets-panel');
    expect(panel).toBeOnTheScreen();
    expect(screen.getByText(WARMUP_COPY['WP-01'])).toBeOnTheScreen();
    expect(screen.queryByText(WARMUP_COPY['WP-02'])).toBeNull();
    expect(screen.queryByTestId('warmup-presets-empty')).toBeNull();

    // Expand panel via compact Disclosure trigger
    act(() => {
      fireEvent.press(within(panel).getByRole('button', { name: WARMUP_COPY['WP-03'].manage }));
    });
    expect(screen.getByText(WARMUP_COPY['WP-02'])).toBeOnTheScreen();
    expect(screen.getByTestId('warmup-presets-empty')).toHaveTextContent(WARMUP_COPY['WP-04']);

    // 1) Create GPP preset with built-in drill
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Morning GPP');
    press('warmup-purpose-gpp');
    press('warmup-tab-built-in');
    press(`warmup-source-drill-${PREPARATION_CATALOG_DRILLS[1].itemId}`);
    press('warmup-item-add');
    press('warmup-preset-save');

    expect(state().warmupPresets).toHaveLength(1);
    expect(state().warmupPresets[0]).toMatchObject({
      name: 'Morning GPP',
      purpose: 'gpp',
      weaknessTarget: null,
      includeRampSets: true,
    });
    const gppRow = raw().prepare('SELECT * FROM warmup_preset WHERE preset_id = ?').get(state().warmupPresets[0].presetId);
    expect(gppRow).toMatchObject({ name: 'Morning GPP', purpose: 'gpp', include_ramp_sets: 1 });

    // 2) Create Prehab preset with weakness target, prehab target, and library movement
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Shoulder Prehab');
    press('warmup-purpose-prehab');
    press('warmup-weakness-shoulder_cuff');
    press('warmup-tab-built-in');
    press('warmup-source-prehab-shoulder_cuff');
    press('warmup-item-add');
    press('warmup-tab-library');
    const facePull = state().movements.find((m) => m.name === 'Face Pull');
    expect(facePull).toBeDefined();
    press(`warmup-library-pattern-${facePull.pattern}`);
    press(`warmup-source-movement-${facePull.movement_id}`);
    press('warmup-item-add');
    press('warmup-preset-save');

    expect(state().warmupPresets).toHaveLength(2);
    const prehabPreset = state().warmupPresets[1];
    expect(prehabPreset.weaknessTarget).toBe('shoulder_cuff');
    expect(prehabPreset.items[0]).toMatchObject({
      sourceKind: 'prehab_target',
      prehabTargetId: 'shoulder_cuff',
    });
    expect(prehabPreset.items[0].movementId).not.toBeNull();
    expect(prehabPreset.items[1]).toMatchObject({
      sourceKind: 'library_movement',
      movementId: facePull.movement_id,
    });

    // 3) Create Rehab/Physio preset with custom_physio, sets=3, seconds, perSide, and cueNote
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Physio Wall Slides');
    press('warmup-purpose-rehab');
    press('warmup-include-ramp-toggle'); // toggle OFF
    press('warmup-tab-custom');
    type('warmup-custom-name-input', 'Banded wall slide');
    pressLabel('Increase Sets');
    pressLabel('Increase Sets'); // 1 -> 3
    press('warmup-dose-seconds'); // default 30s
    pressLabel('Increase Seconds per set'); // 30 -> 35
    pressLabel('Increase Seconds per set'); // 35 -> 40
    pressLabel('Increase Seconds per set'); // 40 -> 45
    press('warmup-item-perside');
    type('warmup-item-cue-input', '3 second lowering, stay pain-free');
    press('warmup-item-add');
    press('warmup-preset-save');

    expect(state().warmupPresets).toHaveLength(3);
    const rehabPreset = state().warmupPresets[2];
    expect(rehabPreset).toMatchObject({
      name: 'Physio Wall Slides',
      purpose: 'rehab',
      includeRampSets: false,
    });
    expect(rehabPreset.items[0]).toMatchObject({
      sourceKind: 'custom_physio',
      title: 'Banded wall slide',
      sets: 3,
      doseKind: 'time',
      doseAmount: 45,
      perSide: true,
      cueNote: '3 second lowering, stay pain-free',
    });

    // 4) Edit & reorder items in Prehab preset (2 items)
    press(`warmup-preset-edit-${prehabPreset.presetId}`);
    expect(screen.getByTestId('warmup-items-heading')).toHaveTextContent(WARMUP_COPY['WP-11'](2));
    press('warmup-item-down-0');
    press('warmup-preset-save');
    const updatedPrehab = state().warmupPresets.find((p) => p.presetId === prehabPreset.presetId);
    expect(updatedPrehab.items[0].sourceKind).toBe('library_movement');
    expect(updatedPrehab.items[1].sourceKind).toBe('prehab_target');

    // 5) Assign session-type default & verify persistence
    press(`warmup-assign-lower-${prehabPreset.presetId}`);
    expect(state().warmupSessionTypeAssignments.lower).toBe(prehabPreset.presetId);
    const assignRow = raw().prepare("SELECT preset_id FROM warmup_session_type_assignment WHERE session_type = 'lower'").get();
    expect(assignRow.preset_id).toBe(prehabPreset.presetId);

    // 6) Inline Delete: Keep preset vs Confirm delete
    press(`warmup-preset-delete-${gppRow.preset_id}`);
    expect(screen.getByTestId(`warmup-preset-confirm-delete-${gppRow.preset_id}`)).toBeOnTheScreen();
    press(`warmup-preset-keep-${gppRow.preset_id}`);
    expect(state().warmupPresets).toHaveLength(3);

    press(`warmup-preset-delete-${prehabPreset.presetId}`);
    press(`warmup-preset-confirm-delete-${prehabPreset.presetId}`);
    expect(state().warmupPresets.some((p) => p.presetId === prehabPreset.presetId)).toBe(false);
    expect(state().warmupSessionTypeAssignments.lower).toBeUndefined();
  });

  test('enforces WP-17 validation errors (missing name, empty items, missing custom title, 12-item cap, 24-preset cap)', () => {
    render(<WarmupPresetsPanel />);
    act(() => {
      fireEvent.press(within(screen.getByTestId('warmup-presets-panel')).getByRole('button', { name: WARMUP_COPY['WP-03'].manage }));
    });
    press('warmup-preset-new');

    // Empty name
    press('warmup-preset-save');
    expect(screen.getByTestId('warmup-editor-error')).toHaveTextContent(WARMUP_COPY['WP-17'].missingName);

    // Name set, 0 items
    type('warmup-preset-name-input', 'Test Routine');
    press('warmup-preset-save');
    expect(screen.getByTestId('warmup-editor-error')).toHaveTextContent(WARMUP_COPY['WP-17'].emptyItems);

    // Missing custom title
    press('warmup-tab-custom');
    press('warmup-item-add');
    expect(screen.getByTestId('warmup-editor-error')).toHaveTextContent(WARMUP_COPY['WP-17'].missingCustomTitle);

    // 12-item cap
    press('warmup-tab-built-in');
    for (let i = 0; i < MAX_WARMUP_PRESET_ITEMS; i += 1) {
      press(`warmup-source-drill-${PREPARATION_CATALOG_DRILLS[0].itemId}`);
      press('warmup-item-add');
    }
    expect(screen.getByTestId('warmup-items-heading')).toHaveTextContent(WARMUP_COPY['WP-11'](12));
    press(`warmup-source-drill-${PREPARATION_CATALOG_DRILLS[0].itemId}`);
    press('warmup-item-add');
    expect(screen.getByTestId('warmup-editor-error')).toHaveTextContent(WARMUP_COPY['WP-17'].itemCap);
    press('warmup-preset-cancel');

    // 24-preset cap
    act(() => {
      for (let i = 0; i < MAX_WARMUP_PRESETS; i += 1) {
        expect(state().saveWarmupPreset(draft({ name: `Preset ${i + 1}` }))).toBe(true);
      }
    });
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Preset 25');
    press('warmup-tab-built-in');
    press(`warmup-source-drill-${PREPARATION_CATALOG_DRILLS[0].itemId}`);
    press('warmup-item-add');
    press('warmup-preset-save');
    expect(screen.getByTestId('warmup-editor-error')).toHaveTextContent(WARMUP_COPY['WP-17'].presetCap);
    expect(state().warmupPresets).toHaveLength(MAX_WARMUP_PRESETS);
  });
});

describe('Real SQLite + useStore session preparation integration', () => {
  test('assigned preset with includeRampSets=true freezes preset items + 40%/80% ramps and displays in PreparationPanel', () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    expect(state().todayPlan).not.toBeNull();
    const todayFocus = state().todayPlan.focus;

    expect(state().saveWarmupPreset(draft({
      name: 'Session Prep',
      purpose: 'prehab',
      weaknessTarget: 'hip_groin',
      includeRampSets: true,
      items: [
        item({ sourceKind: 'custom_physio', catalogDrillId: null, title: '90-90 hip switch', sets: 2, doseKind: 'reps', doseAmount: 8, perSide: true, cueNote: 'Slow control' }),
      ],
    }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;
    expect(state().setWarmupSessionTypeAssignment(todayFocus, presetId)).toBe(true);

    state().startSession();
    expect(state().error).toBeNull();
    const prep = state().preparation;
    expect(prep).not.toBeNull();
    expect(prep.protocol.policyId).toBe('athlete-warmup-preset');
    const itemIds = prep.protocol.items.map((x) => x.itemId);
    expect(itemIds[0]).toBe('preset.custom_0');
    expect(itemIds.some((id) => id.startsWith('ramp.'))).toBe(true);

    render(
      <PreparationPanel
        preparation={prep}
        onBegin={jest.fn()}
        onRecordItem={jest.fn()}
        onFinish={jest.fn()}
        onStopSession={jest.fn()}
      />,
    );
    expect(screen.getByText(WARMUP_COPY['WP-23']('Session Prep', WARMUP_PURPOSE_LABEL.prehab))).toBeOnTheScreen();
    expect(screen.getByText(WARMUP_COPY['WP-24'](PREHAB_TARGET_LABEL.hip_groin))).toBeOnTheScreen();
    expect(screen.getByText(/90-90 hip switch/)).toBeOnTheScreen();
  });

  test('OD-03: an item with several sets counts all of them, so finishing it is not extra work', () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const physio = (overrides) => item({ sourceKind: 'custom_physio', catalogDrillId: null, sets: 3, doseKind: 'reps', doseAmount: 10, perSide: false, ...overrides });
    expect(state().saveWarmupPreset(draft({ name: 'Three sets', includeRampSets: false, items: [
      physio({ itemOrder: 0, title: 'Done as written' }), physio({ itemOrder: 1, title: 'Nearly all' }),
      physio({ itemOrder: 2, title: 'Far more' }), physio({ itemOrder: 3, title: 'Long hold', sets: 5, doseKind: 'time', doseAmount: 1800 }),
    ] }))).toBe(true);
    expect(state().setWarmupSessionTypeAssignment(state().todayPlan.focus, state().warmupPresets[0].presetId)).toBe(true);
    state().startSession();
    expect(state().error).toBeNull();
    const rows = () => raw().prepare('SELECT status, prescribed_amount AS p, performed_amount AS d, extra_work AS x FROM session_preparation_item ORDER BY item_index').all().map((r) => ({ ...r }));
    // 5 x 1800 s is over the most a row can hold, so it is held at that.
    expect(rows().map((r) => r.p)).toEqual([30, 30, 30, 3600]);
    const record = (index, write) => state().recordPreparationItem(index, write, state().preparation.revision);
    state().beginPreparation(state().preparation.revision);
    record(0, { status: 'done' });
    record(1, { status: 'modified', performedAmount: 28 });
    record(2, { status: 'modified', performedAmount: 46 });
    expect(rows().slice(0, 3)).toEqual([
      { status: 'done', p: 30, d: 30, x: 0 }, { status: 'modified', p: 30, d: 28, x: 0 }, { status: 'modified', p: 30, d: 46, x: 1 },
    ]);
    // The wording on screen still gives the sets and the amount per set.
    render(<PreparationPanel preparation={state().preparation} onBegin={jest.fn()} onRecordItem={jest.fn()} onFinish={jest.fn()} onStopSession={jest.fn()} />);
    expect(screen.getByTestId('preparation-item-0-dose').props.children).toBe('10 reps');
  });

  test('OD-03: the amount editor starts at all the sets and still moves in the steps of one', () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    expect(state().saveWarmupPreset(draft({ name: 'Four holds', includeRampSets: false, items: [
      item({ sourceKind: 'custom_physio', catalogDrillId: null, title: 'Hold', sets: 4, doseKind: 'time', doseAmount: 30, perSide: false }),
    ] }))).toBe(true);
    expect(state().setWarmupSessionTypeAssignment(state().todayPlan.focus, state().warmupPresets[0].presetId)).toBe(true);
    state().startSession();
    state().beginPreparation(state().preparation.revision);
    const onRecordItem = jest.fn();
    render(<PreparationPanel preparation={state().preparation} onBegin={jest.fn()} onRecordItem={onRecordItem} onFinish={jest.fn()} onStopSession={jest.fn()} />);
    press('preparation-item-0-change');
    pressLabel(/^Decrease Seconds you did/);
    press('preparation-item-0-save');
    expect(onRecordItem.mock.calls[0][1]).toMatchObject({ performedAmount: 115 });
  });

  test('includeRampSets=false freezes preset items ONLY without rehearsal or ramp sets', () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const todayFocus = state().todayPlan.focus;

    expect(state().saveWarmupPreset(draft({
      name: 'No Ramp Prep',
      purpose: 'rehab',
      includeRampSets: false,
      items: [
        item({ sourceKind: 'custom_physio', catalogDrillId: null, title: 'Physio hold', sets: 1, doseKind: 'time', doseAmount: 30, perSide: false, cueNote: null }),
      ],
    }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;
    expect(state().setWarmupSessionTypeAssignment(todayFocus, presetId)).toBe(true);

    state().startSession();
    const stages = state().preparation.protocol.items.map((x) => x.stage);
    expect(stages).toEqual(['activate']);
    expect(stages).not.toContain('rehearse');
    expect(stages).not.toContain('ramp');
  });

  test('planned session override (standard_auto or another preset) wins over session-type default, and free_form override resets after commit', () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const plannedId = state().todayPlan.plannedSessionId;
    const todayFocus = state().todayPlan.focus;

    expect(state().saveWarmupPreset(draft({ name: 'Default Preset' }))).toBe(true);
    expect(state().saveWarmupPreset(draft({
      name: 'Override Preset',
      items: [item({ sourceKind: 'custom_physio', catalogDrillId: null, title: 'Override drill' })],
    }))).toBe(true);
    const [p1, p2] = state().warmupPresets;
    expect(state().setWarmupSessionTypeAssignment(todayFocus, p1.presetId)).toBe(true);

    // Override planned session to standard_auto
    expect(state().setPlannedSessionWarmupOverride(plannedId, { mode: 'standard_auto', presetId: null })).toBe(true);
    state().startSession();
    expect(state().preparation.protocol.policyId).toBe('ramp-general');
    state().finishPreparation('already_warm', state().preparation.revision);
    const firstSlot = state().sessionPlan[0];
    state().logSet(
      firstSlot.movementId,
      firstSlot.target.kind === 'reps' ? firstSlot.target.reps : 1,
      40,
      7,
      undefined,
      undefined,
      undefined,
      firstSlot.target.kind === 'time' ? { timeS: firstSlot.target.seconds } : undefined,
      firstSlot.sessionPlanSlotId,
    );
    expect(state().error).toBeNull();
    expect(state().session.sets).toHaveLength(1);
    state().runnerHalt();
    state().endSession();
    expect(state().error).toBeNull();
    expect(state().session).toBeNull();

    // Override free_form start to p2
    state().setFreeFormWarmupOverride({ mode: 'preset', presetId: p2.presetId });
    expect(state().freeFormWarmupOverride).toEqual({ mode: 'preset', presetId: p2.presetId });
    state().startSession();
    expect(state().preparation.protocol.policyId).toBe('athlete-warmup-preset');
    expect(state().preparation.protocol.basis.join(' ')).toContain('Override Preset');
    expect(state().freeFormWarmupOverride).toBeNull();
  });

  test('Coach Mode switchAthlete isolates presets & assignments, and resetTrainingData preserves presets while clearing planned overrides', async () => {
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const plannedId = state().todayPlan.plannedSessionId;

    expect(state().saveWarmupPreset(draft({ name: 'Athlete A Preset' }))).toBe(true);
    const presetAId = state().warmupPresets[0].presetId;
    expect(state().setWarmupSessionTypeAssignment('lower', presetAId)).toBe(true);
    expect(state().setPlannedSessionWarmupOverride(plannedId, { mode: 'preset', presetId: presetAId })).toBe(true);

    // Switch to Athlete B -> isolated empty presets
    expect(await state().switchAthlete('athlete-b')).toBe(true);
    await settle();
    expect(state().status).toBe('ready');
    expect(state().warmupPresets).toEqual([]);
    expect(state().warmupSessionTypeAssignments).toEqual({});
    expect(state().plannedSessionWarmupOverrides).toEqual({});

    // Switch back to Athlete A -> preserved
    expect(await state().switchAthlete('default')).toBe(true);
    await settle();
    expect(state().warmupPresets).toHaveLength(1);
    expect(state().warmupPresets[0].name).toBe('Athlete A Preset');
    expect(state().warmupSessionTypeAssignments.lower).toBe(presetAId);
    expect(state().plannedSessionWarmupOverrides[plannedId]).toEqual({ mode: 'preset', presetId: presetAId });

    // resetTrainingData preserves presets & assignments, clears planned override & freeForm override
    state().setFreeFormWarmupOverride({ mode: 'preset', presetId: presetAId });
    expect(state().resetTrainingData()).toBe(true);
    expect(state().warmupPresets).toHaveLength(1);
    expect(state().warmupSessionTypeAssignments.lower).toBe(presetAId);
    expect(state().plannedSessionWarmupOverrides).toEqual({});
    expect(state().freeFormWarmupOverride).toBeNull();
  });
});

describe('UI Laws: zero hex literals, >=56pt touch targets, Dynamic Type fontScale=2.0', () => {
  test('WarmupPresetsPanel.tsx and TodayScreen.tsx contain zero hex literals or traffic-light tokens', () => {
    const panelSrc = fs.readFileSync(path.resolve(__dirname, '../../src/components/WarmupPresetsPanel.tsx'), 'utf8');
    const todaySrc = fs.readFileSync(path.resolve(__dirname, '../../src/screens/TodayScreen.tsx'), 'utf8');
    for (const source of [panelSrc, todaySrc]) {
      const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      expect(codeOnly).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(codeOnly).not.toMatch(/\bpalette\.(red|amber|green)\b/);
    }
  });

  test('renders cleanly at fontScale=2.0 with minHeight >= 56 on interactive controls', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    expect(state().saveWarmupPreset(draft({ name: 'Dynamic Type Preset' }))).toBe(true);
    render(<WarmupPresetsPanel />);
    act(() => {
      fireEvent.press(within(screen.getByTestId('warmup-presets-panel')).getByRole('button', { name: WARMUP_COPY['WP-03'].manage }));
    });
    press('warmup-preset-new');

    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const btn of buttons) {
      const flat = StyleSheet.flatten(btn.props.style) || {};
      const minH = Math.max(flat.minHeight ?? 0, flat.height ?? 0);
      expect(minH).toBeGreaterThanOrEqual(56);
    }
    expect(screen.getByText(WARMUP_COPY['WP-06'].label)).toBeOnTheScreen();
    expect(screen.getByText(WARMUP_COPY['WP-18'].heading)).toBeOnTheScreen();
    expect(screen.getByText(WARMUP_SESSION_TYPE_LABEL.bjj)).toBeOnTheScreen();
  });
});

describe('PR #394 regressions (safety, isolation, reactivity, WP-19b, compact Disclosure)', () => {
  const expandPanel = () => {
    if (screen.queryByTestId('warmup-presets-panel') === null) {
      act(() => { fireEvent.press(screen.getByLabelText('Training')); });
    }
    const panel = screen.getByTestId('warmup-presets-panel');
    const toggle = within(panel).getByRole('button', { name: WARMUP_COPY['WP-03'].manage });
    act(() => { fireEvent.press(toggle); });
  };

  test('collapsed panel uses a single compact Disclosure row (WP-02 hidden until expanded)', () => {
    render(<ProfileScreen />);
    act(() => { fireEvent.press(screen.getByLabelText('Training')); });
    const panel = screen.getByTestId('warmup-presets-panel');
    const toggle = within(panel).getByRole('button', { name: WARMUP_COPY['WP-03'].manage });
    expect(toggle.props.accessibilityState?.expanded).toBe(false);
    expect(screen.queryByText(WARMUP_COPY['WP-02'])).toBeNull();

    act(() => { fireEvent.press(toggle); });
    expect(screen.getByText(WARMUP_COPY['WP-02'])).toBeOnTheScreen();
    expect(screen.getByTestId('warmup-presets-empty')).toHaveTextContent(WARMUP_COPY['WP-04']);
  });

  test('switching athletes clears open draft, editing state, and pending delete confirmation', async () => {
    expect(state().saveWarmupPreset(draft({ name: 'Athlete A Saved' }))).toBe(true);
    const presetAId = state().warmupPresets[0].presetId;

    // Seed Athlete B with its own preset (same presetId = 1 in its isolated DB).
    expect(await state().switchAthlete('athlete-b')).toBe(true);
    await settle();
    expect(state().saveWarmupPreset(draft({ name: 'Athlete B Saved' }))).toBe(true);
    expect(await state().switchAthlete('default')).toBe(true);
    await settle();

    render(<ProfileScreen />);
    expandPanel();
    press(`warmup-preset-delete-${presetAId}`);
    expect(screen.getByTestId(`warmup-preset-confirm-delete-${presetAId}`)).toBeOnTheScreen();
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Athlete A Unsaved Draft');
    expect(screen.getByTestId('warmup-preset-name-input').props.value).toBe('Athlete A Unsaved Draft');

    await act(async () => {
      expect(await state().switchAthlete('athlete-b')).toBe(true);
      await settle();
    });

    // Panel must reset cleanly: editor closed, no Athlete A draft text, no armed delete on Athlete B's preset.
    expect(screen.queryByTestId('warmup-preset-name-input')).toBeNull();
    expect(screen.queryByTestId(`warmup-preset-confirm-delete-${presetAId}`)).toBeNull();
    expandPanel();
    expect(within(screen.getByTestId(`warmup-preset-row-${presetAId}`)).getByText('Athlete B Saved')).toBeOnTheScreen();
    expect(screen.queryByTestId('warmup-preset-name-input')).toBeNull();
    expect(screen.queryByTestId(`warmup-preset-confirm-delete-${presetAId}`)).toBeNull();
  });

  test('eligibleMovements updates immediately when profile training_age or equipment changes', () => {
    state().saveProfile({ training_age: 'advanced', equipment_inventory: OWNED_EQUIPMENT });
    const barbellSquat = state().movements.find((m) => m.name === 'Competition Squat');
    expect(barbellSquat).toBeDefined();

    render(<WarmupPresetsPanel />);
    expandPanel();
    press('warmup-preset-new');
    press('warmup-tab-library');
    expect(screen.getByTestId(`warmup-source-movement-${barbellSquat.movement_id}`)).toBeOnTheScreen();

    // Downgrade to beginner without barbell while panel remains mounted.
    act(() => {
      state().saveProfile({ training_age: 'beginner', equipment_inventory: ['mats'] });
    });

    expect(screen.queryByTestId(`warmup-source-movement-${barbellSquat.movement_id}`)).toBeNull();
  });

  test('beginner knee_patellar prehab item resolves to an eligible beginner movement, never Competition Squat (id 1)', () => {
    state().saveProfile({ training_age: 'beginner', equipment_inventory: OWNED_EQUIPMENT });
    const bodyweightSquat = state().movements.find((m) => m.name === 'Bodyweight Squat');
    expect(bodyweightSquat).toBeDefined();

    render(<WarmupPresetsPanel />);
    expandPanel();
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Beginner Knee Prehab');
    press('warmup-purpose-prehab');
    press('warmup-tab-built-in');
    press('warmup-source-prehab-knee_patellar');
    press('warmup-item-add');
    press('warmup-preset-save');

    expect(state().warmupPresets).toHaveLength(1);
    const savedItem = state().warmupPresets[0].items[0];
    expect(savedItem.sourceKind).toBe('prehab_target');
    expect(savedItem.prehabTargetId).toBe('knee_patellar');
    expect(savedItem.movementId).toBe(bodyweightSquat.movement_id);
    expect(savedItem.movementId).not.toBe(1);
  });

  test('SESSION WARM-UP DEFAULTS renders WP-19 on default row and ratified WP-19b Use default on specific session types', () => {
    expect(state().saveWarmupPreset(draft({ name: 'Default Warmup' }))).toBe(true);
    render(<WarmupPresetsPanel />);
    expandPanel();

    expect(screen.getByTestId('warmup-assign-default-auto')).toHaveTextContent(WARMUP_COPY['WP-19']);
    expect(screen.getByTestId('warmup-assign-lower-auto')).toHaveTextContent(WARMUP_COPY['WP-19b']);
    expect(screen.getByTestId('warmup-assign-free_form-auto')).toHaveTextContent(WARMUP_COPY['WP-19b']);
  });

  test('startSession gates preset library_movement and prehab_target items against support holds, niggles, and capability/tier', () => {
    // 1) Beginner with an already-saved prehab_target referencing barbell Competition Squat (movement 1):
    //    must be omitted with reasonCode 'capability' even when movement 1 is not in sessionPlan.
    state().saveProfile({ training_age: 'beginner', equipment_inventory: OWNED_EQUIPMENT });
    expect(state().saveWarmupPreset(draft({
      name: 'Legacy Prehab',
      purpose: 'prehab',
      includeRampSets: false,
      items: [
        item({
          sourceKind: 'prehab_target',
          catalogDrillId: null,
          prehabTargetId: 'knee_patellar',
          movementId: 1,
          title: PREHAB_TARGET_LABEL.knee_patellar,
        }),
      ],
    }))).toBe(true);
    const legacyPresetId = state().warmupPresets[0].presetId;
    state().setFreeFormWarmupOverride({ mode: 'preset', presetId: legacyPresetId });
    state().startSession();
    expect(state().error).toBeNull();
    let proto = state().preparation.protocol;
    expect(proto.items.some((x) => x.movementId === 1)).toBe(false);
    expect(proto.omitted).toEqual(expect.arrayContaining([
      expect.objectContaining({ movementId: 1, reasonCode: 'capability' }),
    ]));
    state().finishPreparation('already_warm', state().preparation.revision);
    state().runnerHalt();
    state().endSession();

    // 2) Intermediate athlete starting a planned session with preset library movements NOT in sessionPlan:
    //    - heldCandidate held via training support -> 'support_hold'
    //    - kneeCandidate with active knee niggle -> 'safety'
    state().saveProfile({ training_age: 'intermediate', equipment_inventory: OWNED_EQUIPMENT });
    state().reportNiggle('knee', 6);
    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    expect(state().todayPlan).not.toBeNull();
    const plannedIds = new Set(state().todayPlan.slots.map((s) => s.movementId));
    const heldCandidate = state().movements.find((m) => m.name === 'Face Pull' && !plannedIds.has(m.movement_id))
      ?? state().movements.find((m) => !plannedIds.has(m.movement_id) && m.pattern === 'isolation');
    const kneeCandidate = state().movements.find((m) => m.name === 'Bodyweight Squat' && !plannedIds.has(m.movement_id))
      ?? state().movements.find((m) => !plannedIds.has(m.movement_id) && m.pattern === 'squat');
    expect(heldCandidate).toBeDefined();
    expect(kneeCandidate).toBeDefined();

    expect(state().saveWarmupPreset(draft({
      name: 'Safety Gate Preset',
      purpose: 'gpp',
      includeRampSets: false,
      items: [
        item({
          itemOrder: 0,
          sourceKind: 'library_movement',
          catalogDrillId: null,
          movementId: heldCandidate.movement_id,
          title: heldCandidate.name,
        }),
        item({
          itemOrder: 1,
          sourceKind: 'library_movement',
          catalogDrillId: null,
          movementId: kneeCandidate.movement_id,
          title: kneeCandidate.name,
        }),
      ],
    }))).toBe(true);
    const safetyPresetId = state().warmupPresets[1].presetId;

    // Place heldCandidate on support hold (not in todayPlan, so session itself starts cleanly).
    raw().prepare(`INSERT INTO health_support_hold
      (hold_id,revision,origin,state,reason_code,created_at_ms,updated_at_ms)
      VALUES ('preset-hold',1,'user_requested','held','review_requested',1,1)`).run();
    raw().prepare(`INSERT INTO health_support_scope (scope_id,hold_id,target_kind,movement_id)
      VALUES ('preset-scope','preset-hold','movement',?)`).run(heldCandidate.movement_id);

    expect(state().setPlannedSessionWarmupOverride(state().todayPlan.plannedSessionId, {
      mode: 'preset',
      presetId: safetyPresetId,
    })).toBe(true);
    state().startSession();
    expect(state().error).toBeNull();
    proto = state().preparation.protocol;
    expect(proto.items.some((x) => x.movementId === heldCandidate.movement_id)).toBe(false);
    expect(proto.items.some((x) => x.movementId === kneeCandidate.movement_id)).toBe(false);
    expect(proto.omitted).toEqual(expect.arrayContaining([
      expect.objectContaining({ movementId: heldCandidate.movement_id, reasonCode: 'support_hold' }),
      expect.objectContaining({ movementId: kneeCandidate.movement_id, reasonCode: 'safety' }),
    ]));
  });

  test('same-athlete backup restore closes open preset editor and rejects stale context-revision save', async () => {
    expect(state().saveWarmupPreset(draft({ name: 'Pre-Restore Preset' }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;
    const preRestoreRev = state().athleteContextRevision;

    render(<ProfileScreen />);
    expandPanel();
    press(`warmup-preset-edit-${presetId}`);
    type('warmup-preset-name-input', 'Stale Pre-Restore Edit');
    expect(screen.getByTestId('warmup-preset-name-input').props.value).toBe('Stale Pre-Restore Edit');

    // Simulate confirmRestore replacing the database for the SAME activeAthleteId ('default') in one batch.
    const restoredDbName = 'restored_default.db';
    mockDrivers.set(restoredDbName, { ...makeNodeSqliteDriver(), close: jest.fn() });
    mockRegistry = {
      ...mockRegistry,
      athletes: [
        { id: 'default', name: 'Athlete 1 Restored', dbName: restoredDbName, createdAtMs: 2 },
        mockRegistry.athletes[1],
      ],
    };
    await act(async () => {
      closeStoreDatabaseForRestore();
      restartStoreAfterRestore();
      await settle();
    });
    expect(state().status).toBe('ready');
    expect(state().activeAthleteId).toBe('default');
    expect(state().saveWarmupPreset(draft({ name: 'Restored Preset' }))).toBe(true);
    const restoredId = state().warmupPresets[0].presetId;
    expect(restoredId).toBe(presetId);

    // Editor must have closed on restore even though activeAthleteId did not change.
    expect(screen.queryByTestId('warmup-preset-name-input')).toBeNull();
    // Stale closure calling saveWarmupPreset with pre-restore context revision must be refused without overwriting.
    expect(state().athleteContextRevision).toBeGreaterThan(preRestoreRev);
    expect(state().saveWarmupPreset(draft({ name: 'Stale Overwrite' }), restoredId, preRestoreRev)).toBe(false);
    expect(state().warmupPresets[0].name).toBe('Restored Preset');
  });

  test('failed deleteWarmupPreset keeps open editor and unsaved draft intact', () => {
    expect(state().saveWarmupPreset(draft({ name: 'Keep On Delete Fail' }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;

    render(<WarmupPresetsPanel />);
    expandPanel();
    press(`warmup-preset-edit-${presetId}`);
    type('warmup-preset-name-input', 'Unsaved Draft Text');
    press(`warmup-preset-delete-${presetId}`);
    expect(screen.getByTestId(`warmup-preset-confirm-delete-${presetId}`)).toBeOnTheScreen();

    const driver = mockDrivers.get(A);
    const realExec = driver.executeSync.bind(driver);
    driver.executeSync = (sql, params) => {
      if (/DELETE FROM warmup_preset\b/.test(sql)) throw new Error('simulated delete failure');
      return realExec(sql, params);
    };
    try {
      press(`warmup-preset-confirm-delete-${presetId}`);
    } finally {
      driver.executeSync = realExec;
    }

    expect(state().error).toMatch(/simulated delete failure/);
    expect(state().warmupPresets).toHaveLength(1);
    expect(screen.getByTestId('warmup-preset-name-input').props.value).toBe('Unsaved Draft Text');
    expect(screen.getByTestId(`warmup-preset-confirm-delete-${presetId}`)).toBeOnTheScreen();
  });

  test('failed switchProfile publishes athleteContextRevision so subsequent preset saves succeed', () => {
    render(<WarmupPresetsPanel />);
    expandPanel();
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Draft Before Failed Switch');

    const driver = mockDrivers.get(A);
    const realExec = driver.executeSync.bind(driver);
    driver.executeSync = (sql, params) => {
      if (/UPDATE training_program SET status = 'archived'/.test(sql)) {
        throw new Error('simulated profile switch failure');
      }
      return realExec(sql, params);
    };
    try {
      act(() => {
        state().switchProfile(3);
      });
    } finally {
      driver.executeSync = realExec;
    }

    expect(state().error).toMatch(/simulated profile switch failure/);
    // Pre-switch draft must be closed by the published athleteContextRevision remount.
    expect(screen.queryByTestId('warmup-preset-name-input')).toBeNull();

    // Opening a fresh editor after the rollback must save with the updated revision.
    expandPanel();
    press('warmup-preset-new');
    type('warmup-preset-name-input', 'Saved After Rollback');
    press('warmup-tab-built-in');
    press(`warmup-source-drill-${PREPARATION_CATALOG_DRILLS[0].itemId}`);
    press('warmup-item-add');
    press('warmup-preset-save');

    expect(state().warmupPresets).toHaveLength(1);
    expect(state().warmupPresets[0].name).toBe('Saved After Rollback');
  });

  test('eligibleMovements fails closed when availability verdicts throw or return empty so beginner prehab never gets movement 1', () => {
    state().saveProfile({ training_age: 'beginner', equipment_inventory: OWNED_EQUIPMENT });
    const realVerdicts = state().getMovementAvailabilityVerdicts;

    // 1) When verdict lookup throws: eligibleMovements must be empty -> prehab movementId stays null (never 1).
    useStore.setState({
      getMovementAvailabilityVerdicts: () => {
        throw new Error('verdicts unavailable');
      },
    });
    try {
      render(<WarmupPresetsPanel />);
      expandPanel();
      press('warmup-preset-new');
      type('warmup-preset-name-input', 'Throw Fallback Prehab');
      press('warmup-purpose-prehab');
      press('warmup-tab-built-in');
      press('warmup-source-prehab-knee_patellar');
      press('warmup-item-add');
      press('warmup-preset-save');
    } finally {
      useStore.setState({ getMovementAvailabilityVerdicts: realVerdicts });
    }

    expect(state().warmupPresets).toHaveLength(1);
    expect(state().warmupPresets[0].items[0]).toMatchObject({
      sourceKind: 'prehab_target',
      prehabTargetId: 'knee_patellar',
      movementId: null,
    });

    // 2) When verdict lookup returns an empty array: must also fail closed with empty library picker and movementId: null.
    useStore.setState({ getMovementAvailabilityVerdicts: () => [] });
    try {
      press('warmup-preset-new');
      type('warmup-preset-name-input', 'Empty Verdicts Prehab');
      press('warmup-purpose-prehab');
      press('warmup-tab-library');
      expect(screen.queryByTestId('warmup-source-movement-1')).toBeNull();
      expect(screen.queryByTestId('warmup-source-movement-28')).toBeNull();
      press('warmup-tab-built-in');
      press('warmup-source-prehab-knee_patellar');
      press('warmup-item-add');
      press('warmup-preset-save');
    } finally {
      useStore.setState({ getMovementAvailabilityVerdicts: realVerdicts });
    }

    expect(state().warmupPresets).toHaveLength(2);
    expect(state().warmupPresets[1].items[0].movementId).toBeNull();
  });

  test('wipeActiveBlockState clears planned_session_warmup_override in SQLite (even with FK off) and in-memory state', () => {
    state().saveProfile({ training_age: 'intermediate', equipment_inventory: OWNED_EQUIPMENT });
    expect(state().saveWarmupPreset(draft({ name: 'Wipe Target Preset' }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;

    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const plannedId = state().todayPlan.plannedSessionId;
    expect(state().setPlannedSessionWarmupOverride(plannedId, { mode: 'preset', presetId })).toBe(true);
    expect(state().plannedSessionWarmupOverrides[plannedId]).toEqual({ mode: 'preset', presetId });

    raw().exec('PRAGMA foreign_keys = OFF');
    try {
      state().wipeActiveBlockState();
      const remaining = raw().prepare('SELECT COUNT(*) AS n FROM planned_session_warmup_override').get().n;
      expect(remaining).toBe(0);
      expect(state().plannedSessionWarmupOverrides).toEqual({});
    } finally {
      raw().exec('PRAGMA foreign_keys = ON');
    }
  });

  test('switchProfile clears planned_session_warmup_override in SQLite (even with FK off) and in-memory state', () => {
    state().saveProfile({ training_age: 'intermediate', equipment_inventory: OWNED_EQUIPMENT });
    expect(state().saveWarmupPreset(draft({ name: 'Switch Target Preset' }))).toBe(true);
    const presetId = state().warmupPresets[0].presetId;

    expect(state().createTrainingProgram({ horizon: { kind: 'weeks', blockCount: 2 }, schemaType: 'LINEAR', dayIndices: [1, 3, 5] })).toBe(true);
    const plannedId = state().todayPlan.plannedSessionId;
    expect(state().setPlannedSessionWarmupOverride(plannedId, { mode: 'preset', presetId })).toBe(true);
    expect(state().plannedSessionWarmupOverrides[plannedId]).toEqual({ mode: 'preset', presetId });

    raw().exec('PRAGMA foreign_keys = OFF');
    try {
      state().switchProfile(3);
      const remaining = raw().prepare('SELECT COUNT(*) AS n FROM planned_session_warmup_override').get().n;
      expect(remaining).toBe(0);
      expect(state().plannedSessionWarmupOverrides).toEqual({});
    } finally {
      raw().exec('PRAGMA foreign_keys = ON');
    }
  });
});

// Android audit 2026-12-22, finding F-18: the preset form closes on save and the
// page shrinks, which left the athlete in an unrelated section below.
describe('F-18: a saved preset stays in view', () => {
  test('saving a new preset and saving an edit bring that preset into view; a refused save does not scroll', () => {
    const intoView = jest.fn();
    render(<ScrollIntoViewContext.Provider value={intoView}><WarmupPresetsPanel /></ScrollIntoViewContext.Provider>);
    pressLabel(WARMUP_COPY['WP-03'].manage);
    const create = (name) => {
      press('warmup-preset-new');
      type('warmup-preset-name-input', name);
      press('warmup-preset-save'); // no item yet
      expect(screen.getByTestId('warmup-editor-error')).toBeOnTheScreen();
      press('warmup-item-add');
      press('warmup-preset-save');
    };
    create('First');
    create('Second');
    expect(state().warmupPresets).toHaveLength(2);
    expect(intoView).toHaveBeenCalledTimes(2);
    expect(intoView.mock.calls.every(([node, align]) => node !== null && node !== undefined && align === 'start')).toBe(true);
    expect(intoView.mock.calls[0][0]).not.toBe(intoView.mock.calls[1][0]);
    const first = state().warmupPresets.find((preset) => preset.name === 'First');
    press(`warmup-preset-edit-${first.presetId}`);
    press('warmup-preset-save');
    expect(intoView).toHaveBeenCalledTimes(3);
    expect(intoView.mock.calls[2][0]).toBe(intoView.mock.calls[0][0]);
  });
});
