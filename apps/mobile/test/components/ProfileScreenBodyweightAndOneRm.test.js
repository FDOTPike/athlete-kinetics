import React from 'react';
import { Keyboard } from 'react-native';
import { act, render, screen, fireEvent } from '@testing-library/react-native';
import { useStore } from '../../src/state/useStore';
import { authorizeAthleteDataBoot, resetDataMaintenanceLockForTests } from '../../src/state/dataMaintenanceLock';
import { NavigationProvider } from '../../src/navigation/navigation';
import ProfileScreen from '../../src/screens/ProfileScreen';
import { makeNodeSqliteDriver } from '../helpers/nodeSqliteOpDriver';

let mockDrivers;
let mockRegistry;
function mockDriverFor(name) {
  if (!mockDrivers.has(name)) mockDrivers.set(name, { ...makeNodeSqliteDriver(), close: jest.fn() });
  return mockDrivers.get(name);
}
jest.mock('@op-engineering/op-sqlite', () => ({ open: ({ name }) => mockDriverFor(name) }));
jest.mock('../../src/state/athleteRegistry', () => ({
  loadRegistry: async () => mockRegistry,
  saveRegistry: async (next) => { mockRegistry = next; return true; },
}));

jest.setTimeout(60_000);

const settle = async () => {
  for (let n = 0; n < 12; n += 1) await new Promise((resolve) => { setImmediate(resolve); });
};

beforeEach(async () => {
  resetDataMaintenanceLockForTests();
  authorizeAthleteDataBoot();
  mockDrivers = new Map();
  mockRegistry = {
    version: 1,
    activeId: 'default',
    advancedToolsUnlocked: false,
    athletes: [{ id: 'default', name: 'Athlete 1', dbName: 'athlete_kinetics.db', createdAtMs: 0 }],
  };
  useStore.setState({
    status: 'booting',
    error: null,
    activeAthleteId: 'default',
    session: null,
    runner: null,
    focus: null,
    goals: [],
    block: null,
    program: null,
    todayPlan: null,
  });
  useStore.getState().boot();
  await settle();
  expect(useStore.getState().status).toBe('ready');
});

describe('ProfileScreen OneRmRow and Bodyweight inputs preserve saved values and re-sync text on endEditing', () => {
  test('OneRmRow resets displayed text to snapped valueKg ("100.0") when entered text ("100.1") snaps to existing valueKg', () => {
    // Save Squat 1RM = 100.0 kg
    useStore.getState().saveOneRepMax(1, 100);
    expect(useStore.getState().oneRepMaxes[1]).toBe(100);

    render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );

    // UI-07 A*: one-rep maxes sit inside Training; bodyweight sits inside History and data.
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
    fireEvent.press(screen.getByLabelText('History and data'));
    const squatInput = screen.getAllByLabelText(/one rep max in kilograms, type to set/i)[0];
    expect(squatInput.props.value).toBe('100.0');

    // Type "100.1" and finish editing: saveOneRepMax snaps 100.1 -> 100.0
    // (0.25 kg grid, issue #233; 101 is now a loggable max).
    fireEvent.changeText(squatInput, '100.1');
    fireEvent(squatInput, 'endEditing');

    // Also enter invalid sub-20 bodyweight "15" into Bodyweight today in kilograms and finish editing
    const bwInput = screen.getByLabelText('Bodyweight today in kilograms');
    fireEvent.changeText(bwInput, '15');
    fireEvent(bwInput, 'endEditing');

    expect(useStore.getState().oneRepMaxes[1]).toBe(100);
    // Input values must reflect the persisted values ("100.0" and "") rather than leaving unsaved "100.1" and "15" on screen
    expect({
      squatInputText: screen.getAllByLabelText(/one rep max in kilograms, type to set/i)[0].props.value,
      bodyweightInputText: screen.getByLabelText('Bodyweight today in kilograms').props.value,
    }).toEqual({
      squatInputText: '100.0',
      bodyweightInputText: '',
    });
  });

  test('hydrates today saved bodyweight on mount, ignores untouched blur, and restores saved bodyweight on out-of-range input', () => {
    const today = useStore.getState().today;
    useStore.getState().saveBodyweight(today, 82.5);

    render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );

    fireEvent.press(screen.getByLabelText('History and data'));
    const bwInput = screen.getByLabelText('Bodyweight today in kilograms');
    expect(bwInput.props.value).toBe('82.5');

    // Blurring an untouched field must not change saved data
    fireEvent(bwInput, 'endEditing');
    expect(useStore.getState().loadMeasuredHistory(14).find((r) => r.date === today)?.bodyweightKg).toBe(82.5);
    expect(screen.getByLabelText('Bodyweight today in kilograms').props.value).toBe('82.5');

    // Out-of-range value ("15") must not delete saved bodyweight and must restore the field to "82.5"
    fireEvent.changeText(bwInput, '15');
    fireEvent(bwInput, 'endEditing');
    expect(useStore.getState().loadMeasuredHistory(14).find((r) => r.date === today)?.bodyweightKg).toBe(82.5);
    expect(screen.getByLabelText('Bodyweight today in kilograms').props.value).toBe('82.5');
  });
});

/**
 * Android audit 2026-12-22, finding F-03: Android Back hides the keyboard
 * without ending editing, so a typed bodyweight stayed on screen but was never
 * saved, and was gone after leaving Profile. #224 fixed this for one-rep maxes.
 */
describe('F-03: a typed bodyweight is saved when the keyboard closes without end of editing', () => {
  let hideHandlers;
  let saves;
  const originalSave = useStore.getState().saveBodyweight;
  beforeEach(() => {
    hideHandlers = new Set();
    jest.spyOn(Keyboard, 'addListener').mockImplementation((event, handler) => {
      if (event === 'keyboardDidHide') hideHandlers.add(handler);
      return { remove: () => { hideHandlers.delete(handler); } };
    });
    saves = jest.fn(originalSave);
    useStore.setState({ saveBodyweight: saves });
  });
  afterEach(() => {
    act(() => { useStore.setState({ saveBodyweight: originalSave }); });
    jest.restoreAllMocks();
  });

  const hideKeyboard = () => act(() => { [...hideHandlers].forEach((handler) => handler()); });
  const field = () => screen.getByLabelText('Bodyweight today in kilograms');
  const savedToday = () => {
    const { today, loadMeasuredHistory } = useStore.getState();
    return loadMeasuredHistory(14).find((r) => r.date === today)?.bodyweightKg ?? null;
  };
  const open = () => {
    const view = render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );
    fireEvent.press(screen.getByLabelText('History and data'));
    return view;
  };

  test('keyboard hidden with Back: saved once, and shown again on return', () => {
    const view = open();
    fireEvent.changeText(field(), '90');
    hideKeyboard();
    expect(savedToday()).toBe(90);
    expect(field().props.value).toBe('90.0');
    // End of editing and closing Profile afterwards do not save it again.
    fireEvent(field(), 'endEditing');
    hideKeyboard();
    view.unmount();
    expect(saves).toHaveBeenCalledTimes(1);
    open();
    expect(field().props.value).toBe('90.0');
  });

  test('Profile closed while the field still has focus: saved once', () => {
    const view = open();
    fireEvent.changeText(field(), '90');
    view.unmount();
    expect(saves).toHaveBeenCalledTimes(1);
    expect(savedToday()).toBe(90);
  });

  test('the existing rules still hold: out of range is refused, blank clears, untouched text saves nothing', () => {
    useStore.getState().saveBodyweight(useStore.getState().today, 82.5);
    saves.mockClear();
    open();
    hideKeyboard();
    expect(saves).not.toHaveBeenCalled();
    fireEvent.changeText(field(), '15');
    hideKeyboard();
    expect(saves).not.toHaveBeenCalled();
    expect(field().props.value).toBe('82.5');
    fireEvent.changeText(field(), '');
    hideKeyboard();
    expect(saves).toHaveBeenCalledTimes(1);
    expect(savedToday()).toBeNull();
  });

  // Review of PR 418: a reset leaves no block and no program, so the shell closes
  // Profile for program setup at once, before this screen draws the empty field.
  test('a training data reset that closes Profile does not save the deleted bodyweight again', () => {
    act(() => { useStore.getState().saveBodyweight(useStore.getState().today, 82.5); });
    saves.mockClear();
    const Shell = () => {
      const { resetTrainingData } = useStore.getState();
      const [open, setOpen] = React.useState(true);
      // The real reset, then Profile is closed in the same update, as App does.
      React.useEffect(() => {
        useStore.setState({ resetTrainingData: () => { const cleared = resetTrainingData(); setOpen(false); return cleared; } });
        return () => { useStore.setState({ resetTrainingData }); };
      }, [resetTrainingData]);
      return open ? <NavigationProvider initialTab="athlete"><ProfileScreen /></NavigationProvider> : null;
    };
    render(<Shell />);
    fireEvent.press(screen.getByLabelText('History and data'));
    expect(field().props.value).toBe('82.5');
    fireEvent.press(screen.getByLabelText('Reset training data'));
    fireEvent.press(screen.getByTestId('reset-continue-button'));
    fireEvent.press(screen.getByTestId('reset-confirm-button'));
    expect(useStore.getState().error).toBeNull();
    expect(screen.queryByLabelText('Bodyweight today in kilograms')).toBeNull(); // Profile is closed
    expect(saves).not.toHaveBeenCalled();
    expect(savedToday()).toBeNull();
  });

  test('nothing is saved while the database is closed, or once another athlete is active', () => {
    const view = open();
    fireEvent.changeText(field(), '90');
    act(() => { useStore.setState({ status: 'booting' }); });
    hideKeyboard();
    expect(saves).not.toHaveBeenCalled();
    act(() => { useStore.setState({ status: 'ready' }); });
    fireEvent.changeText(field(), '91');
    // The switch reaches the store before this screen re-renders.
    const { activeAthleteId } = useStore.getState();
    const getState = jest.spyOn(useStore, 'getState').mockReturnValue({ ...useStore.getState(), activeAthleteId: 'someone-else' });
    hideKeyboard();
    view.unmount();
    getState.mockRestore();
    expect(useStore.getState().activeAthleteId).toBe(activeAthleteId);
    expect(saves).not.toHaveBeenCalled();
  });
});

// Review (PR 194): "Saved as 500.0 kg" describes one saved value. Once the
// athlete types again, presses + or −, or clears the max, it no longer does.
describe('ProfileScreen one-rep-max clamp notice', () => {
  const renderProfile = () => {
    render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );
    // UI-07 A*: one-rep maxes sit inside the collapsed Training group.
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
  };
  const squat = () => screen.getAllByLabelText(/one rep max in kilograms, type to set/i)[0];
  const clampTo500 = () => {
    fireEvent.changeText(squat(), '999');
    fireEvent(squat(), 'endEditing');
    expect(screen.getByText(/^Saved as 500\.0 kg/)).toBeOnTheScreen();
  };

  // Owner decision D-5, 2026-12-25 (audit finding F-16): under 20 kg used to
  // clear the max without a word, an existing one included.
  const TOO_LOW = 'Not saved. The lowest one-rep max this field accepts is 20 kg. Check the number you typed.';
  test.each(['15', '19.9', '1'])('a max of %s kg keeps the earlier value and says why', (typed) => {
    renderProfile();
    fireEvent.changeText(squat(), '100');
    fireEvent(squat(), 'endEditing');
    fireEvent.changeText(squat(), typed);
    fireEvent(squat(), 'endEditing');
    expect(squat().props.value).toBe('100.0');
    expect(Object.values(useStore.getState().oneRepMaxes)).toEqual([100]);
    expect(screen.getByText(TOO_LOW)).toBeOnTheScreen();
    fireEvent.changeText(squat(), '110');
    expect(screen.queryByText(TOO_LOW)).toBeNull();
  });

  test('a first max under 20 kg is not saved and says why; 20 kg and an empty field still work', () => {
    renderProfile();
    fireEvent.changeText(squat(), '15');
    fireEvent(squat(), 'endEditing');
    expect(squat().props.value).toBe('');
    expect(useStore.getState().oneRepMaxes).toEqual({});
    expect(screen.getByText(TOO_LOW)).toBeOnTheScreen();
    fireEvent.changeText(squat(), '20');
    fireEvent(squat(), 'endEditing');
    expect(Object.values(useStore.getState().oneRepMaxes)).toEqual([20]);
    expect(screen.queryByText(TOO_LOW)).toBeNull();
    fireEvent.changeText(squat(), '');
    fireEvent(squat(), 'endEditing');
    expect(useStore.getState().oneRepMaxes).toEqual({});
    expect(screen.queryByText(TOO_LOW)).toBeNull();
  });

  test.each(['0', '0.0'])('typing %s still clears the max, as the note above the fields says', (zero) => {
    renderProfile();
    expect(screen.getByText(/Clear it by typing 0\./)).toBeOnTheScreen();
    fireEvent.changeText(squat(), '100');
    fireEvent(squat(), 'endEditing');
    fireEvent.changeText(squat(), zero);
    fireEvent(squat(), 'endEditing');
    expect(squat().props.value).toBe('');
    expect(useStore.getState().oneRepMaxes).toEqual({});
    expect(screen.queryByText(TOO_LOW)).toBeNull();
  });

  test('D-6: Profile does not promise that every imported session is shown', () => {
    renderProfile();
    fireEvent.press(screen.getByLabelText('History and data'));
    expect(screen.queryByText(/always appear in the timeline/)).toBeNull();
    expect(screen.getByText(/^Training history stays on this device\. Measured days shows your 14 most recent days with a record\. Only an explicitly verified import can support capability guidance\./)).toBeOnTheScreen();
  });

  test('D-2: Profile no longer offers an app text size that changed nothing', () => {
    renderProfile();
    fireEvent.press(screen.getByLabelText('Display'));
    expect(screen.getByText('REST TIMER')).toBeOnTheScreen();
    expect(screen.queryByText('APP TEXT SIZE')).toBeNull();
    expect(screen.queryByLabelText(/ text size$/)).toBeNull();
  });

  test('typing a new value removes it', () => {
    renderProfile();
    clampTo500();
    fireEvent.changeText(squat(), '120');
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
  });

  test('pressing + or − removes it', () => {
    renderProfile();
    clampTo500();
    fireEvent.press(screen.getAllByLabelText(/^Decrease .* one rep max$/)[0]);
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
    clampTo500();
    fireEvent.press(screen.getAllByLabelText(/^Increase .* one rep max$/)[0]);
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
  });

  test('clearing the max removes it', () => {
    renderProfile();
    clampTo500();
    fireEvent.changeText(squat(), '');
    fireEvent(squat(), 'endEditing');
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
  });

  test('#302: never claims "Saved as 500.0 kg" while the database is closed', () => {
    renderProfile();
    useStore.setState({ status: 'booting' });
    fireEvent.changeText(squat(), '999');
    fireEvent(squat(), 'endEditing');
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
  });

  test('#302: clears the clamp notice on training data reset or athlete switch', async () => {
    renderProfile();
    clampTo500();
    expect(useStore.getState().resetTrainingData()).toBe(true);
    await settle();
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();

    clampTo500();
    useStore.setState({ activeAthleteId: 'athlete-2' });
    await settle();
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
    expect(screen.queryByText(/^Saved as 500\.0 kg/)).toBeNull();
  });
});
