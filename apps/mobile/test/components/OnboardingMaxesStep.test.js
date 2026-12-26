/**
 * OnboardingMaxesStep.test.js — issue #218: an optional onboarding step asks
 * for the four maxes from SOME MILEAGE up. It writes the fields Profile writes
 * (one_rep_max), with the same clamp and saved-as message, in the same save as
 * the rest of the interview. It can be skipped, and a beginner never sees it.
 * The REAL store runs behind the screen (node:sqlite stands in for op-sqlite).
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } from '../../src/state/dataMaintenanceLock';
import OnboardingScreen from '../../src/screens/OnboardingScreen';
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

// First render of a heavy screen in a fresh jest worker takes several seconds.
jest.setTimeout(60_000);

const A = 'athlete_kinetics.db';
const state = () => useStore.getState();
const raw = () => mockDrivers.get(A).raw;
const settle = async () => { for (let n = 0; n < 12; n += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
const pressLabel = (label) => act(() => { fireEvent.press(screen.getByLabelText(label)); });
const next = () => pressLabel('Next');
const startTraining = () => act(async () => {
  fireEvent.press(screen.getByLabelText('Create program'));
  await settle();
});
const stepLabel = () => screen.getByLabelText(/^Step \d+ of \d+$/).props.accessibilityLabel;
const maxField = (label) => screen.getByLabelText(`${label} one rep max in kilograms, type to set`);
const typeMax = (label, text) => {
  act(() => { fireEvent.changeText(maxField(label), text); });
  act(() => { fireEvent(maxField(label), 'endEditing'); });
};
const idOf = (name) => state().movements.find((m) => m.name === name).movement_id;
const savedMaxes = () => raw().prepare('SELECT movement_id, load_kg FROM one_rep_max ORDER BY movement_id').all()
  .map((r) => [r.movement_id, r.load_kg]);

beforeEach(async () => {
  resetDataMaintenanceLockForTests();
  authorizeAthleteDataBoot();
  let nowMs = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => ++nowMs);
  mockDrivers = new Map();
  mockRegistry = { version: 1, activeId: 'default', advancedToolsUnlocked: false, athletes: [
    { id: 'default', name: 'Athlete 1', dbName: A, createdAtMs: 0 },
  ] };
  useStore.setState({
    status: 'booting', error: null, activeAthleteId: 'default', session: null, runner: null,
    focus: null, goals: [], block: null, program: null, todayPlan: null,
  });
  state().boot();
  await settle();
  expect(state().status).toBe('ready');
});

afterEach(async () => {
  await settle();
  jest.restoreAllMocks();
});

/** Stage 1 (name, goal, experience, optional disclosures). */
const openExperience = () => {
  render(<OnboardingScreen />);
  expect(screen.getByText('HOW LONG HAVE YOU BEEN TRAINING?')).toBeTruthy();
};
const openMaxes = () => {
  act(() => { fireEvent.press(screen.getByText('One-rep maxes (optional)')); });
  expect(screen.getByTestId('onboarding-maxes-step')).toBeTruthy();
};
/** From Stage 1 to Stage 3 review, answering the required notes gate on Stage 2. */
const stage1ToReview = () => {
  next(); // Stage 1 -> Stage 2
  expect(screen.getByText('YOUR WEEK')).toBeTruthy();
  pressLabel('No, nothing to note');
  next(); // Stage 2 -> Stage 3 review
  expect(screen.getByLabelText('Create program')).toBeTruthy();
};

test('SOME MILEAGE sees the optional maxes disclosure on Stage 1; typed maxes are saved with the interview', async () => {
  openExperience();
  pressLabel(/^SOME MILEAGE\./);
  expect(stepLabel()).toBe('Step 1 of 3');
  openMaxes();
  typeMax('SQUAT', '140');
  typeMax('BENCH', '102.5');
  // Nothing is written before the athlete finishes.
  expect(savedMaxes()).toEqual([]);
  stage1ToReview();
  await startTraining();
  expect(state().onboarded).toBe(true);
  expect(savedMaxes()).toEqual([[idOf('Competition Squat'), 140], [idOf('Competition Bench'), 102.5]].sort((a, b) => a[0] - b[0]));
  expect(state().oneRepMaxes[idOf('Competition Squat')]).toBe(140);
  expect(state().oneRepMaxes[idOf('Competition Bench')]).toBe(102.5);
});

test('the step keeps the Profile clamp and says what is kept', () => {
  openExperience();
  openMaxes();
  typeMax('DEADLIFT', '999');
  expect(screen.getByText(/^Saved as 500\.0 kg/)).toBeTruthy();
  expect(maxField('DEADLIFT').props.value).toBe('500.0');
  typeMax('OHP', '12');
  expect(maxField('OHP').props.value).toBe('');
});

test('skipping the step saves no maxes, even ones typed before the skip', async () => {
  openExperience();
  openMaxes();
  typeMax('SQUAT', '140');
  pressLabel('Skip one-rep maxes for now');
  stage1ToReview();
  await startTraining();
  expect(state().onboarded).toBe(true);
  expect(savedMaxes()).toEqual([]);
});

// Review (PR 292): NEXT can be tapped while a max field still has focus. The
// field then leaves the screen without an end-of-editing event, and the typed
// max must still be saved.
test('a max still being typed when NEXT is tapped is saved', async () => {
  openExperience();
  openMaxes();
  act(() => { fireEvent.changeText(maxField('SQUAT'), '140'); });
  stage1ToReview();
  await startTraining();
  expect(savedMaxes()).toEqual([[idOf('Competition Squat'), 140]]);
});

test('a max still being typed when moving forward and back is kept on the step', () => {
  openExperience();
  openMaxes();
  act(() => { fireEvent.changeText(maxField('BENCH'), '102.5'); });
  next();
  act(() => { fireEvent.press(screen.getByLabelText('Back')); });
  expect(maxField('BENCH').props.value).toBe('102.5');
});

const TOO_LOW = /^Not saved\. The lowest one-rep max/;
test('D-5: a refused max under 20 kg keeps the earlier one; an emptied field still clears', async () => {
  openExperience();
  openMaxes();
  typeMax('SQUAT', '140');
  typeMax('BENCH', '100');
  typeMax('SQUAT', '15');
  expect(maxField('SQUAT').props.value).toBe('140.0');
  expect(screen.getByText(TOO_LOW)).toBeTruthy();
  act(() => { fireEvent.changeText(maxField('BENCH'), ''); });
  stage1ToReview(); // the notice was already shown, so NEXT does not stop again
  await startTraining();
  expect(savedMaxes()).toEqual([[idOf('Competition Squat'), 140]]);
});

test('D-5: NEXT tapped while a refused max is still being typed stays once, says why, then goes on', async () => {
  openExperience();
  openMaxes();
  typeMax('SQUAT', '140');
  act(() => { fireEvent.changeText(maxField('SQUAT'), '15'); });
  const step = stepLabel();
  next();
  expect(stepLabel()).toBe(step);
  expect(screen.getByText(TOO_LOW)).toBeTruthy();
  expect(maxField('SQUAT').props.value).toBe('140.0');
  // Closing and opening the section does not bring the old notice back.
  act(() => { fireEvent.press(screen.getByText('One-rep maxes (optional)')); });
  openMaxes();
  expect(screen.queryByText(TOO_LOW)).toBeNull();
  stage1ToReview();
  await startTraining();
  expect(savedMaxes()).toEqual([[idOf('Competition Squat'), 140]]);
});

test('a + after a typed max saves the stepped value, not the typed text', async () => {
  openExperience();
  openMaxes();
  typeMax('SQUAT', '140');
  pressLabel('Increase SQUAT one rep max');
  expect(maxField('SQUAT').props.value).toBe('142.5');
  stage1ToReview();
  await startTraining();
  expect(savedMaxes()).toEqual([[idOf('Competition Squat'), 142.5]]);
});

test('skipping saves nothing, even a max still being typed', async () => {
  openExperience();
  openMaxes();
  act(() => { fireEvent.changeText(maxField('SQUAT'), '140'); });
  pressLabel('Skip one-rep maxes for now');
  stage1ToReview();
  await startTraining();
  expect(state().onboarded).toBe(true);
  expect(savedMaxes()).toEqual([]);
});

test('NEW TO THIS never sees the disclosure, and maxes typed before switching to it are not saved', async () => {
  openExperience();
  openMaxes();
  typeMax('SQUAT', '140');
  pressLabel(/^NEW TO THIS\./);
  expect(screen.queryByTestId('onboarding-optional-maxes')).toBeNull();
  expect(stepLabel()).toBe('Step 1 of 3');
  stage1ToReview();
  await startTraining();
  expect(state().onboarded).toBe(true);
  expect(savedMaxes()).toEqual([]);
});
