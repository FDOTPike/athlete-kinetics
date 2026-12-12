import React from 'react';
import { Alert, BackHandler, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderAsync, screen, within } from '@testing-library/react-native';
import { HISTORY_IMPORT_EXAMPLE, TRAINING_AGES } from '@ak/inference';
import ProfileScreen, { objectiveChangeText } from '../../src/screens/ProfileScreen';
import OnboardingScreen from '../../src/screens/OnboardingScreen';
import { NavigationProvider } from '../../src/navigation/navigation';
import { PrimaryButton } from '../../src/components/ui';

let mockState;
jest.mock('../../src/config/features', () => ({
  get IS_BETA_BUILD() { return mockBuildFeatures.IS_BETA_BUILD; },
  get QUESTION_BOX_ENABLED() { return mockBuildFeatures.QUESTION_BOX_ENABLED; },
}));

function loadBuildFeatures(value) {
  // Jest leaves the environment read intact. Isolate the real module so each
  // test gets the build setting it requested even if the shell has it set.
  const saved = process.env.AK_BETA_BUILD;
  if (value === undefined) delete process.env.AK_BETA_BUILD;
  else process.env.AK_BETA_BUILD = value;
  try {
    let features;
    jest.isolateModules(() => { features = jest.requireActual('../../src/config/features'); });
    return features;
  } finally {
    if (saved === undefined) delete process.env.AK_BETA_BUILD;
    else process.env.AK_BETA_BUILD = saved;
  }
}

const defaultBuildFeatures = loadBuildFeatures();
let mockBuildFeatures = defaultBuildFeatures;
beforeEach(() => { mockBuildFeatures = defaultBuildFeatures; });
const labHint = 'Coach verification is sandbox-only. Athlete training remains in the focused app screens.';

function unlockAdvancedTools(view) {
  expect(screen.queryByTestId('advanced-athlete-manager')).toBeNull();
  expect(screen.queryByTestId('advanced-tools-section')).toBeNull();
  const build = screen.getByLabelText('Build 1.0.0-beta.1');
  for (let i = 0; i < 6; i += 1) fireEvent.press(build);
  expect(mockState.setAdvancedToolsUnlocked).not.toHaveBeenCalled();
  fireEvent.press(build);
  expect(mockState.setAdvancedToolsUnlocked).toHaveBeenCalledTimes(1);
  expect(mockState.setAdvancedToolsUnlocked).toHaveBeenCalledWith(true);
  view.rerender(<ProfileScreen />);
  expect(screen.getByTestId('advanced-athlete-manager')).toBeOnTheScreen();
  expect(screen.getByTestId('advanced-tools-section')).toBeOnTheScreen();
  expect(screen.getByText('MANAGE ATHLETES')).toBeOnTheScreen();
  expect(screen.getByText('ADVANCED TOOLS')).toBeOnTheScreen();
  expect(screen.getByText('RELOCK ADVANCED TOOLS')).toBeOnTheScreen();
}
const mockBackupState = {
  status: 'idle', startupSafe: true, recoveryAvailable: false, message: null, lastSuccessfulBackupAt: null, preview: null,
  initialize: jest.fn(), createBackup: jest.fn(), chooseRestore: jest.fn(),
  reviewRecovery: jest.fn(), confirmRestore: jest.fn(), cancelRestore: jest.fn(),
};

jest.mock('@ak/inference', () => ({
  ...jest.requireActual('@ak/inference'),
  defaultLoadPreference: (age) => age === 'advanced' || age === 'elite' ? 'manual' : 'auto',
  transitionLoadPreference: (from, to, current, explicit) => {
    if (to === 'beginner') return 'auto';
    if (from === 'beginner') return to === 'advanced' || to === 'elite' ? 'manual' : 'auto';
    if (explicit) return current;
    return to === 'advanced' || to === 'elite' ? 'manual' : 'auto';
  },
}));

jest.mock('../../src/state/useStore', () => ({
  palette: { bg: '#000', surface: '#15151A', line: '#26262E', text: '#F4F4F6', dim: '#86868F', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D' },
  useStore: Object.assign((selector) => selector(mockState), { getState: () => mockState }),
}));

jest.mock('../../src/state/backupStore', () => ({
  useBackupStore: (selector) => selector(mockBackupState),
}));

// #173: the add-athlete warning reads the athlete database sizes.
let mockBackupEstimate = null;
jest.mock('../../src/state/backupCapacity', () => ({
  ...jest.requireActual('../../src/state/backupCapacity'),
  measureBackupSize: jest.fn(async () => mockBackupEstimate),
}));

const baseProfile = {
  objective: 'hybrid',
  training_age: 'intermediate',
  weekly_frequency: 4,
  max_sessions_per_day: 1,
  session_duration_cap_min: 60,
  base_rpe_cap: 8.5,
  target_energy_system: 'hybrid',
  progression_methodology: 'autoregulated',
  injury_flags: [],
  mobility_limits: [],
  equipment_inventory: ['barbell', 'dumbbells', 'bench'],
};


// R2: capture the hardwareBackPress listener NavigationProvider registers, then
// press it the way Android does (newest listener first).
function captureHardwareBack() {
  const listeners = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((eventName, listener) => {
    if (eventName === 'hardwareBackPress') listeners.push(listener);
    return { remove: () => { const index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); } };
  });
  return {
    press: () => {
      let handled = false;
      act(() => {
        for (let index = listeners.length - 1; index >= 0 && !handled; index -= 1) handled = listeners[index]() === true;
      });
      return handled;
    },
    restore: () => spy.mockRestore(),
  };
}

// The focus screen (coaching work order 2) sits between goal and experience.
// The tests in this file predate it and are about OTHER screens, so these two
// helpers walk straight through it, leaving its default answer (balanced whole
// body) in place. The focus and target screens themselves are covered in
// OnboardingFocusGoal.test.js. The optional one-rep-max screen (issue #218)
// joins from SOME MILEAGE up and is walked through the same way; it is
// covered in OnboardingMaxesStep.test.js.
const passThrough = () => screen.queryByTestId('focus-picker') !== null
  || screen.queryByTestId('onboarding-maxes-step') !== null;
const pressNext = () => {
  fireEvent.press(screen.getByLabelText('Next'));
  if (passThrough()) fireEvent.press(screen.getByLabelText('Next'));
};
const pressBack = () => {
  fireEvent.press(screen.getByLabelText('Back'));
  if (passThrough()) fireEvent.press(screen.getByLabelText('Back'));
};

describe('ProfileScreens & Onboarding (WO-UI-5b Remediation)', () => {
  let deleteAthleteMock;
  let wipeBlockStateMock;
  let switchProfileMock;
  let saveLoadPreferenceMock;

  beforeEach(() => {
    mockBackupState.status = 'idle';
    mockBackupState.preview = null;
    deleteAthleteMock = jest.fn();
    wipeBlockStateMock = jest.fn();
    switchProfileMock = jest.fn();
    saveLoadPreferenceMock = jest.fn();

    mockState = {
      // A booted store: ProfileScreen reads the database (availability verdicts,
      // recent outcomes, measured history) only once status is 'ready'.
      status: 'ready',
      error: null,
      profile: baseProfile,
      saveProfile: jest.fn(),
      uiPreferences: { sessionModeOverride: null, readinessDetail: 'summary', restTimerEnabled: true, textScale: 'system' },
      saveUiPreferences: jest.fn(),
      loadPreference: 'auto',
      loadPreferenceExplicit: false,
      saveLoadPreference: saveLoadPreferenceMock,
      bandLadder: [{ level: 1, label: 'Red Band' }],
      saveBandLevel: jest.fn(),
      deleteBandLevel: jest.fn(),
      movements: [],
      oneRepMaxes: {},
      saveOneRepMax: jest.fn(),
      today: '2026-07-15',
      activityLedger: {
        definitions: [], series: [], occurrences: [], completedLast28Days: 0,
        knownMinutesLast28Days: 0, completedWithUnknownDuration: 0,
        scheduledKnownMinutesPerWeek: 0, scheduledWithUnknownDuration: 0,
      },
      saveWeeklyActivity: jest.fn(),
      saveOneOffActivity: jest.fn(),
      completeActivityOccurrence: jest.fn(),
      setActivityOccurrenceState: jest.fn(),
      endActivitySeries: jest.fn(),
      importHistory: jest.fn(() => ({ committed: false, duplicate: false, preview: { sessions: [], errors: [], warnings: [], unknownMovementNames: [], formatVersion: null } })),
      saveBodyweight: jest.fn(),
      loadMeasuredHistory: jest.fn(() => []),
      loadCoachDiagnosticContext: jest.fn(() => ({ sessionsToday: 0, trainedDaysLast7: 0 })),
      loadCoachMovementAccessContext: jest.fn(() => ({
        edges: [],
        evidence: [],
        attestedEdgeKeys: [],
        safetyExcludedMovementIds: [],
        priorExperienceMovementIds: [],
      })),
      vector: null,
      blockSessions: [],
      getMovementAvailabilityVerdicts: jest.fn(() => []),
      biometricsStatus: 'idle',
      syncBiometrics: jest.fn(),
      requestBiometricsAccess: jest.fn(),
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
        { slotId: 2, name: 'Secondary', isActive: false },
      ],
      switchProfile: switchProfileMock,
      wipeActiveBlockState: wipeBlockStateMock,
      session: null,
      athletes: [
        { id: 'default', name: 'Default Athlete' },
        { id: 'ath-2', name: 'Test Athlete' },
      ],
      activeAthleteId: 'default',
      switchAthlete: jest.fn(),
      createAthlete: jest.fn(),
      renameAthleteEntry: jest.fn(),
      deleteAthlete: deleteAthleteMock,
      advancedToolsUnlocked: false,
      setAdvancedToolsUnlocked: jest.fn((unlocked) => { mockState.advancedToolsUnlocked = unlocked; }),
      completeOnboarding: jest.fn(),
      beginOnboardingDraft: () => ({ athleteId: 'default', contextRevision: 0 }),
      loadDemoAthlete: jest.fn(),
      resetTrainingData: jest.fn(() => { mockState.error = null; return true; }),
      loadRecentOutcomes: () => [
        { outcomeKind: 'followed_plan', finalizedAtMs: 1700000000000 },
        { outcomeKind: 'adapted_session', finalizedAtMs: 1700000100000 },
        { outcomeKind: 'stopped_safely', finalizedAtMs: 1700000200000 },
        { outcomeKind: 'session_recorded', finalizedAtMs: 1700000300000 },
      ],
    };
  });

  describe('Reset training data', () => {
    // Walk W4-6 / #302 194f: the reset names the active athlete, the only one it changes.
    const caption = "This removes Default Athlete's training history, telemetry, blocks, one-rep maxes, and reports from every date. Their other profile settings, saved profile slots and other athletes are not changed.";
    const resetSection = () => within(screen.getByTestId('reset-training-data-section'));

    const openReset = async () => {
      await renderAsync(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('History and data'));
      fireEvent.press(screen.getByRole('button', { name: 'Reset training data' }));
    };

    const showImportNotice = () => {
      mockState.importHistory.mockReturnValue({
        committed: true, duplicate: false,
        preview: { sessions: [], errors: [], warnings: [], unknownMovementNames: [], formatVersion: null },
      });
      fireEvent.press(screen.getByText('IMPORT TRAINING HISTORY'));
      fireEvent.changeText(screen.getByLabelText('Paste AK history import text'), HISTORY_IMPORT_EXAMPLE);
      fireEvent.press(screen.getByLabelText('Preview history import without saving'));
      fireEvent.press(screen.getByLabelText('Commit reviewed history import'));
      expect(screen.getByText('History imported. It is visible in the local timeline.')).toBeOnTheScreen();
    };

    beforeEach(() => {
      mockState.vector = { readiness_score: 75 };
      mockState.blockSessions = [{ sessionId: 1 }];
    });

    test('renders immediately after backup with the exact reset confirmation strings even with history', async () => {
      await openReset();

      expect(screen.getAllByTestId(/^(backup-transfer|reset-training-data|learning-terminology)-section$/)
        .map((section) => section.props.testID)).toEqual([
        'backup-transfer-section', 'reset-training-data-section', 'learning-terminology-section',
      ]);
      const section = within(screen.getByTestId('reset-training-data-section'));
      expect(section.getByText('Reset training data')).toBeOnTheScreen();
      expect(section.getByText(caption)).toBeOnTheScreen();
      expect(section.getByText('Continue to reset')).toBeOnTheScreen();
      expect(section.getByLabelText('Continue to reset training data')).toBeEnabled();

      fireEvent.press(section.getByTestId('reset-continue-button'));
      expect(section.getByText("This cannot be undone. Reset Default Athlete's training data?")).toBeOnTheScreen();
      expect(section.getByTestId('reset-confirm-button')).toHaveTextContent('Reset training data');
      expect(section.getByLabelText('Confirm reset training data')).toBeOnTheScreen();
      expect(section.getByTestId('reset-keep-button')).toHaveTextContent('Keep my data');
    });

    test('Continue then Keep my data returns to step 1 without resetting', async () => {
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();
      fireEvent.press(screen.getByTestId('reset-keep-button'));

      expect(mockState.resetTrainingData).not.toHaveBeenCalled();
      expect(screen.getByText(caption)).toBeOnTheScreen();
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(screen.queryByTestId('reset-confirm-button')).toBeNull();
    });

    test('Continue then Reset training data resets exactly once and returns to step 1', async () => {
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(mockState.resetTrainingData).toHaveBeenCalledTimes(1);
      expect(mockState.resetTrainingData).toHaveBeenCalledWith();
      expect(screen.getByText(caption)).toBeOnTheScreen();
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(screen.queryByTestId('reset-confirm-button')).toBeNull();
    });

    test('a successful reset clears typed bodyweight and ending an edit does not save the old value', async () => {
      await openReset();
      fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '75');
      fireEvent(screen.getByLabelText('Bodyweight today in kilograms'), 'endEditing');
      expect(mockState.saveBodyweight).toHaveBeenCalledWith(mockState.today, 75);
      mockState.saveBodyweight.mockClear();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(screen.getByLabelText('Bodyweight today in kilograms')).toHaveDisplayValue('');
      fireEvent(screen.getByLabelText('Bodyweight today in kilograms'), 'endEditing');
      expect(mockState.saveBodyweight).not.toHaveBeenCalledWith(mockState.today, 75);
    });

    test('after a successful reset, typing the old bodyweight again saves it', async () => {
      await openReset();
      fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '75');
      fireEvent(screen.getByLabelText('Bodyweight today in kilograms'), 'endEditing');
      expect(screen.getByLabelText('Bodyweight today in kilograms')).toHaveDisplayValue('75.0');
      mockState.saveBodyweight.mockClear();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      // The reset deleted today's value; entering the same value must store it again.
      fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '75.0');
      fireEvent(screen.getByLabelText('Bodyweight today in kilograms'), 'endEditing');
      expect(mockState.saveBodyweight).toHaveBeenCalledWith(mockState.today, 75);
    });

    test('a successful reset clears the import notice and preserves history input and preview', async () => {
      await openReset();
      showImportNotice();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(screen.queryByText('History imported. It is visible in the local timeline.')).toBeNull();
      expect(screen.getByLabelText('Paste AK history import text')).toHaveDisplayValue(HISTORY_IMPORT_EXAMPLE);
      expect(screen.getByLabelText('Commit reviewed history import')).toBeOnTheScreen();
    });

    test('a failed reset preserves typed bodyweight and the import notice', async () => {
      mockState.resetTrainingData.mockImplementation(() => { mockState.error = 'COMMIT failed'; return false; });
      await openReset();
      showImportNotice();
      fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '75');
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(screen.getByLabelText('Bodyweight today in kilograms')).toHaveDisplayValue('75');
      expect(screen.getByText('History imported. It is visible in the local timeline.')).toBeOnTheScreen();
      expect(screen.getByLabelText('Paste AK history import text')).toHaveDisplayValue(HISTORY_IMPORT_EXAMPLE);
      expect(screen.getByLabelText('Commit reviewed history import')).toBeOnTheScreen();
    });

    test('a failing reset keeps step 2 open and shows the exact store error as an alert', async () => {
      const error = 'DELETE FROM session failed';
      mockState.resetTrainingData.mockImplementation(() => { mockState.error = error; return false; });
      mockState.loadRecentOutcomes = jest.fn(() => []);
      await openReset();
      mockState.loadRecentOutcomes.mockClear();
      mockState.loadMeasuredHistory.mockClear();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      const section = within(screen.getByTestId('reset-training-data-section'));
      expect(section.getByTestId('reset-confirm-button')).toBeOnTheScreen();
      expect(section.queryByTestId('reset-continue-button')).toBeNull();
      expect(section.getByRole('alert').props.children).toBe(error);
      expect(mockState.loadRecentOutcomes).not.toHaveBeenCalled();
      expect(mockState.loadMeasuredHistory).not.toHaveBeenCalled();
    });

    test('a successful reset of an empty database returns false and returns to step 1 without an alert', async () => {
      mockState.resetTrainingData.mockImplementation(() => { mockState.error = null; return false; });
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(screen.queryByTestId('reset-confirm-button')).toBeNull();
      expect(resetSection().queryByRole('alert')).toBeNull();
    });

    test('a stale error before Confirm is not shown after a successful reset', async () => {
      mockState.error = 'Earlier unrelated error';
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(resetSection().queryByRole('alert')).toBeNull();
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(resetSection().queryByRole('alert')).toBeNull();
      expect(screen.queryByText('Earlier unrelated error')).toBeNull();
    });

    test('Keep my data clears a shown reset error', async () => {
      mockState.resetTrainingData.mockImplementation(() => { mockState.error = 'COMMIT failed'; return false; });
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(resetSection().getByRole('alert')).toHaveTextContent('COMMIT failed');
      fireEvent.press(screen.getByTestId('reset-keep-button'));

      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(resetSection().queryByRole('alert')).toBeNull();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(resetSection().queryByRole('alert')).toBeNull();
    });

    test('pressing Reset again clears the shown error after a successful retry', async () => {
      mockState.resetTrainingData.mockImplementationOnce(() => { mockState.error = 'COMMIT failed'; return false; });
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(resetSection().getByRole('alert')).toHaveTextContent('COMMIT failed');
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(mockState.resetTrainingData).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(resetSection().queryByRole('alert')).toBeNull();
    });

    test('changing the active athlete clears a shown reset error', async () => {
      mockState.resetTrainingData.mockImplementation(() => { mockState.error = 'COMMIT failed'; return false; });
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(resetSection().getByRole('alert')).toHaveTextContent('COMMIT failed');
      mockState.activeAthleteId = 'ath-2';
      await screen.rerenderAsync(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('History and data'));
      fireEvent.press(screen.getByRole('button', { name: 'Reset training data' }));

      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(resetSection().queryByRole('alert')).toBeNull();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(resetSection().queryByRole('alert')).toBeNull();
    });

    test('changing athletes clears reset confirmation and requires the new athlete to continue', async () => {
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));

      mockState.activeAthleteId = 'ath-2';
      await screen.rerenderAsync(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('History and data'));
      fireEvent.press(screen.getByRole('button', { name: 'Reset training data' }));

      expect(screen.queryByTestId('reset-confirm-button')).toBeNull();
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();

      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(mockState.resetTrainingData).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['a live session', { session: { sessionId: 10, sets: [] } }, 'idle'],
      ['backup working', {}, 'working'],
      ['the database booting', { status: 'booting' }, 'idle'],
      ['the database in error', { status: 'error' }, 'idle'],
    ])('Confirm keeps the confirmation open and does not reset with %s', async (_reason, state, backupStatus) => {
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));

      Object.assign(mockState, state);
      mockBackupState.status = backupStatus;
      await screen.rerenderAsync(<ProfileScreen />);

      // Invoke the handler directly to verify its guard independently of the disabled button.
      const confirm = screen.UNSAFE_getAllByType(PrimaryButton)
        .find((button) => button.props.testID === 'reset-confirm-button');
      act(() => confirm.props.onPress());
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();
      expect(screen.getByTestId('reset-confirm-button')).toBeDisabled();
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();

      Object.assign(mockState, { session: null, status: 'ready' });
      mockBackupState.status = 'idle';
      await screen.rerenderAsync(<ProfileScreen />);
      expect(screen.getByTestId('reset-confirm-button')).toBeEnabled();
      fireEvent.press(screen.getByTestId('reset-confirm-button'));
      expect(mockState.resetTrainingData).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
    });

    test.each([
      ['a live session', { session: { sessionId: 10, sets: [] } }, 'idle'],
      ['backup working', {}, 'working'],
      ['the database booting', { status: 'booting' }, 'idle'],
      ['the database in error', { status: 'error' }, 'idle'],
    ])('Continue is disabled with %s', async (_reason, state, backupStatus) => {
      Object.assign(mockState, state);
      mockBackupState.status = backupStatus;
      await openReset();

      expect(screen.getByTestId('reset-continue-button')).toBeDisabled();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      expect(screen.queryByTestId('reset-confirm-button')).toBeNull();
      expect(mockState.resetTrainingData).not.toHaveBeenCalled();
    });

    test('confirm resets training data without loading the demo athlete', async () => {
      await openReset();
      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(mockState.resetTrainingData).toHaveBeenCalledTimes(1);
      expect(mockState.loadDemoAthlete).not.toHaveBeenCalled();
    });

    test.each([true, false])('confirm refreshes outcomes and measurements with no live session when reset returns %s', async (resetResult) => {
      let outcomes = [{ outcomeKind: 'followed_plan', finalizedAtMs: 1700000000000 }];
      let measures = [{ date: '2026-10-29', tonnageKg: 500, setCount: 5, bodyweightKg: 75 }];
      mockState.loadRecentOutcomes = jest.fn(() => outcomes);
      mockState.loadMeasuredHistory.mockImplementation(() => measures);
      mockState.resetTrainingData.mockImplementation(() => {
        outcomes = [];
        measures = [];
        return resetResult;
      });
      await openReset();
      fireEvent.press(screen.getByRole('button', { name: 'TRAINING-DECISIONS DISCLOSURE' }));
      expect(screen.getByText('Plan followed')).toBeOnTheScreen();
      expect(screen.getByText('2026-10-29')).toBeOnTheScreen();
      expect(mockState.session).toBeNull();
      mockState.loadRecentOutcomes.mockClear();
      mockState.loadMeasuredHistory.mockClear();

      fireEvent.press(screen.getByTestId('reset-continue-button'));
      fireEvent.press(screen.getByTestId('reset-confirm-button'));

      expect(mockState.loadRecentOutcomes).toHaveBeenCalledWith(20);
      expect(mockState.loadMeasuredHistory).toHaveBeenCalledWith(14);
      expect(screen.queryByText('Plan followed')).toBeNull();
      expect(screen.queryByText('2026-10-29')).toBeNull();
      expect(screen.getByText('No finalized session outcomes recorded yet.')).toBeOnTheScreen();
      expect(screen.getByTestId('reset-continue-button')).toBeOnTheScreen();
    });
  });

  test('a) chips & steppers render with shared primitive accessibility semantics', () => {
    render(<ProfileScreen />);

    expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
    expect(screen.getByTestId('training-guidance-safety-notice')).toBeOnTheScreen();
    expect(screen.getByLabelText(/Training guidance safety notice/)).toBeOnTheScreen();
    expect(screen.getByText(/pikeMethods provides training guidance, not medical advice/)).toBeOnTheScreen();
    // Steppers render with Decrease/Increase accessibility labels
    expect(screen.getByLabelText('Decrease training days per week')).toBeOnTheScreen();
    expect(screen.getByLabelText('Increase training days per week')).toBeOnTheScreen();
  });

  test('b) Coach Mode athlete delete requires two presses before store action fires', () => {
    mockState.advancedToolsUnlocked = true;
    render(<ProfileScreen />);

    // Expand Coach Mode
    fireEvent.press(screen.getByLabelText('Coach mode, 2 athletes, collapsed'));

    // 1st press: trigger initial delete request
    fireEvent.press(screen.getByLabelText('Delete Test Athlete and their database'));

    // Assert action was NOT called on 1st press
    expect(deleteAthleteMock).not.toHaveBeenCalled();

    // Confirm message is now displayed
    expect(screen.getByText(/Confirm delete — this removes Test Athlete/)).toBeOnTheScreen();

    // 2nd press: confirm delete via QuietAction
    fireEvent.press(screen.getByText('Confirm delete Test Athlete'));

    // Assert action IS called on 2nd press
    expect(deleteAthleteMock).toHaveBeenCalledWith('ath-2');
  });

  test('#358 footer build version matches apps/mobile/app.json without hardcoded 0.1.0', () => {
    const appJson = require('../../app.json');
    expect(appJson.version).toBe('1.0.0-beta.1');
    render(<ProfileScreen />);
    expect(screen.getByLabelText(`Build ${appJson.version}`)).toBeOnTheScreen();
    expect(screen.getByText(`BUILD ${String(appJson.version).toUpperCase()}`)).toBeOnTheScreen();
    expect(screen.queryByText(/0\.1\.0/)).toBeNull();
  });

  test('default build unlocks the sandbox Lab and returns to Profile on close', () => {
    expect(mockBuildFeatures.IS_BETA_BUILD).toBe(false);
    unlockAdvancedTools(render(<ProfileScreen />));

    expect(screen.getByText(labHint)).toBeOnTheScreen();
    expect(screen.getByLabelText('Open Coach Verification Lab')).toBeOnTheScreen();
    fireEvent.press(screen.getByText('OPEN COACH VERIFICATION LAB'));
    expect(screen.getByTestId('coach-verification-lab')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-no-write-notice')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Run all verification scenarios'));
    expect(screen.getByTestId('lab-module-prescription')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-module-session')).toBeOnTheScreen();
    expect(mockState.saveProfile).not.toHaveBeenCalled();
    expect(mockState.saveBodyweight).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Close Coach Verification Lab'));
    expect(screen.queryByTestId('coach-verification-lab')).toBeNull();
    expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Relock advanced tools'));
    expect(mockState.setAdvancedToolsUnlocked).toHaveBeenCalledWith(false);
  });

  test('beta build keeps Coach Mode and backup/restore operable without exposing the Lab', () => {
    mockBuildFeatures = loadBuildFeatures('on');
    expect(mockBuildFeatures.IS_BETA_BUILD).toBe(true);
    const view = render(<ProfileScreen />);
    unlockAdvancedTools(view);

    const manager = within(screen.getByTestId('advanced-athlete-manager'));
    fireEvent.press(manager.getByLabelText('Coach mode, 2 athletes, collapsed'));
    expect(manager.getByLabelText('Coach mode, 2 athletes, expanded')).toBeOnTheScreen();
    expect(manager.getByLabelText('Athlete Default Athlete, active')).toBeOnTheScreen();
    fireEvent.press(manager.getByLabelText('Athlete Test Athlete, tap to switch'));
    expect(mockState.switchAthlete).toHaveBeenCalledWith('ath-2');

    fireEvent.press(screen.getByLabelText('History and data'));
    const backup = within(screen.getByTestId('backup-transfer-section'));
    const password = 'twelve-chars+';
    fireEvent.changeText(backup.getByLabelText('Backup password, at least 12 characters'), password);
    fireEvent.changeText(backup.getByLabelText('Confirm backup password'), password);
    fireEvent.press(backup.getByText('CREATE ENCRYPTED BACKUP'));
    expect(mockBackupState.createBackup).toHaveBeenCalledWith(password);

    mockBackupState.chooseRestore.mockImplementationOnce(() => {
      mockBackupState.preview = {
        backupId: 'one', createdAt: '2026-09-13T05:00:00.000Z', athleteNames: ['Default Athlete', 'Test Athlete'],
        databaseCount: 2, totalBytes: 2_097_152, replaceOnly: true,
      };
    });
    fireEvent.press(backup.getByText('RESTORE ENCRYPTED BACKUP'));
    expect(mockBackupState.chooseRestore).toHaveBeenCalledWith(password);
    view.rerender(<ProfileScreen />);
    expect(backup.getByText('RESTORE PREVIEW')).toBeOnTheScreen();
    expect(backup.getByText('Athletes: Default Athlete, Test Athlete')).toBeOnTheScreen();
    expect(mockBackupState.confirmRestore).not.toHaveBeenCalled();
    fireEvent.press(backup.getByTestId('confirm-restore-button'));
    expect(mockBackupState.confirmRestore).toHaveBeenCalledTimes(1);

    expect({
      labButtonAbsent: screen.queryByText('OPEN COACH VERIFICATION LAB') === null,
      labLabelAbsent: screen.queryByLabelText('Open Coach Verification Lab') === null,
      labHintAbsent: screen.queryByText(labHint) === null,
    }).toEqual({ labButtonAbsent: true, labLabelAbsent: true, labHintAbsent: true });

    fireEvent.press(screen.getByText('RELOCK ADVANCED TOOLS'));
    expect(mockState.setAdvancedToolsUnlocked).toHaveBeenCalledWith(false);
    view.rerender(<ProfileScreen />);
    expect(screen.queryByTestId('advanced-athlete-manager')).toBeNull();
    expect(screen.queryByTestId('advanced-tools-section')).toBeNull();
  });

  test('beta render guard suppresses the Lab even when its open state is set', () => {
    mockState.advancedToolsUnlocked = true;
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Open Coach Verification Lab'));
    expect(screen.getByTestId('coach-verification-lab')).toBeOnTheScreen();

    // Change the test setting without remounting so labOpen stays true.
    mockBuildFeatures = loadBuildFeatures('on');
    expect(mockBuildFeatures.IS_BETA_BUILD).toBe(true);
    view.rerender(<ProfileScreen />);
    const labAbsent = screen.queryByTestId('coach-verification-lab') === null;
    expect(labAbsent).toBe(true);
    expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
  });

  test('b) Block wipe requires two presses before store action fires', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));

    fireEvent.press(screen.getByLabelText("Delete the current block and today's state"));
    expect(wipeBlockStateMock).not.toHaveBeenCalled();

    expect(screen.getByText(/Hard-deletes the active 4-week block/)).toBeOnTheScreen();

    fireEvent.press(screen.getByText('Confirm delete current block & state'));
    expect(wipeBlockStateMock).toHaveBeenCalled();
  });

  test('c) training-decisions disclosure renders the 4 outcome labels from mocked outcome rows', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));

    // Open Training-decisions disclosure
    fireEvent.press(screen.getByText('TRAINING-DECISIONS DISCLOSURE'));

    expect(screen.getByText('Plan followed')).toBeOnTheScreen();
    expect(screen.getByText('Session adapted')).toBeOnTheScreen();
    expect(screen.getByText('Session stopped safely')).toBeOnTheScreen();
    expect(screen.getByText('Session recorded')).toBeOnTheScreen();
  });

  test('d) history import disclosure renders selectable example and AI prompt blocks without repo path hint', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));

    // Open Import Training History disclosure
    fireEvent.press(screen.getByText('IMPORT TRAINING HISTORY'));

    // Example block is visible on-screen and selectable
    const exampleElement = screen.getByText(/SESSION\|2026-07-20\|45\|7\.5/);
    expect(exampleElement).toBeOnTheScreen();
    expect(exampleElement.props.selectable).toBe(true);

    // AI prompt block is visible on-screen and selectable
    const promptElement = screen.getByText(/External-AI prompt:/);
    expect(promptElement).toBeOnTheScreen();
    expect(promptElement.props.selectable).toBe(true);

    // Repo path hint is removed
    expect(screen.queryByText(/docs\/AK_HISTORY_V1\.md/)).toBeNull();
  });

  test('ships the offline movement catalogue data-source acknowledgement', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));

    expect(screen.getByTestId('data-sources-acknowledgement')).toBeOnTheScreen();
    expect(screen.getByText('DATA SOURCES')).toBeOnTheScreen();
    expect(screen.getAllByText(/free-exercise-db/)).toHaveLength(2);
    expect(screen.getByText(/released under the Unlicense/)).toBeOnTheScreen();
  });

  test('renders OnboardingScreen wizard correctly using shared primitives', () => {
    render(<OnboardingScreen />);

    expect(screen.getByTestId('onboarding-scroll-view')).toBeOnTheScreen();
    expect(screen.getByText(/YOUR COACH\./)).toBeOnTheScreen();
    expect(screen.getByPlaceholderText('Your name')).toBeOnTheScreen();

    // Navigate to goal step
    pressNext();
    expect(screen.getByText('WHAT ARE WE TRAINING FOR?')).toBeOnTheScreen();
    // Owner 2026-10-31: say from the start that goals can change later.
    expect(screen.getByText('You can change your goals at any time in Athlete Profile.')).toBeOnTheScreen();
  });

  test('WO-02 uses supportive weight-loss and week-ceiling copy exactly', () => {
    render(<OnboardingScreen />);
    pressNext();
    expect(screen.getByLabelText(/^WEIGHT-LOSS SUPPORT\./)).toBeOnTheScreen();
    const goal = screen.getByRole('button', { name: /WEIGHT-LOSS SUPPORT\. Stay active/ });
    expect(StyleSheet.flatten(goal.props.style)).toMatchObject({ minHeight: 56, flex: 1 });
    expect(screen.getByText('WEIGHT-LOSS SUPPORT').props.numberOfLines).toBeUndefined();
    fireEvent.press(screen.getByLabelText('Show details for WEIGHT-LOSS SUPPORT'));
    expect(screen.getByText('Stay active and keep your muscle').props.numberOfLines).toBeUndefined();
    expect(screen.queryByText(/fat[- ]loss/i)).toBeNull();
    pressNext();
    pressNext();
    expect(screen.getByText('Choose a week that feels manageable. A realistic ceiling beats an optimistic one. You can change this later in Athlete Profile.')).toBeOnTheScreen();
  });

  test('WO-02 experience choices wrap vertically and expose distinct selection and information actions', () => {
    render(<OnboardingScreen />);
    advance(2);

    const selection = screen.getByRole('button', { name: /NEW TO THIS\. Under a year/ });
    const info = screen.getByRole('button', { name: 'What does NEW TO THIS mean?' });
    expect(screen.getAllByLabelText(/^What does (NEW TO THIS|SOME MILEAGE|EXPERIENCED|COMPETITIVE) mean\?$/)).toHaveLength(4);
    expect(selection).not.toBe(info);
    expect(selection.props.accessibilityState.selected).toBe(false);
    expect(StyleSheet.flatten(selection.props.style)).toMatchObject({ minHeight: 56, flex: 1 });
    fireEvent.press(screen.getByLabelText('Show details for NEW TO THIS'));
    expect(screen.getByText('Under a year of consistent training, or returning after a long break').props.numberOfLines).toBeUndefined();

    fireEvent.press(info);
    expect(screen.getByRole('header', { name: 'NEW TO THIS' })).toBeOnTheScreen();
    expect(screen.getByText(/Choose this if structured training is still new/).props.accessible).toBe(true);
    expect(selection.props.accessibilityState.selected).toBe(false);
    fireEvent.press(screen.getByLabelText('Close, dismiss explanation'));
    fireEvent.press(selection);
    expect(screen.getByRole('button', { name: /NEW TO THIS\. Under a year/ }).props.accessibilityState.selected).toBe(true);
  });

  test('WO-02 equipment presets and visible custom items are stacked, wrapping choices with separate information actions', () => {
    render(<OnboardingScreen />);
    advance(4);

    const preset = screen.getByRole('button', { name: /FULL GYM\. A broad setup/ });
    expect(StyleSheet.flatten(preset.props.style)).toMatchObject({ minHeight: 56, flex: 1 });
    expect(screen.getByRole('button', { name: 'What does FULL GYM mean?' })).not.toBe(preset);
    fireEvent.press(screen.getByLabelText('Customize equipment'));
    expect(screen.getByRole('header', { name: 'SPECIALIST' })).toBeOnTheScreen();
    const barbell = screen.getByRole('button', { name: /BARBELL\. A straight bar/ });
    const boards = screen.getByRole('button', { name: /Specialist equipment BOARDS\. Stable training boards/ });
    expect(screen.getByRole('button', { name: 'What does BARBELL mean?' })).not.toBe(barbell);
    expect(boards.props.accessibilityState.selected).toBe(false);
    expect(screen.getAllByLabelText(/^What does .* mean\?$/)).toHaveLength(14);
    fireEvent.press(screen.getByLabelText('Show details for BARBELL'));
    expect(screen.getByText('A straight bar loaded with weight plates.').props.numberOfLines).toBeUndefined();
  });

  // #205: the week is a prefill by experience, never applied after the athlete edits it.
  test('YOUR WEEK is prefilled by experience: NEW TO THIS is 3 days of 45 minutes', () => {
    render(<OnboardingScreen />);
    pressNext(); // welcome -> goal
    pressNext(); // goal -> (focus) -> experience
    fireEvent.press(screen.getByLabelText(/NEW TO THIS\./));
    pressNext();
    expect(screen.getByText('YOUR WEEK')).toBeOnTheScreen();
    expect(screen.getByLabelText('training days per week 3')).toBeOnTheScreen();
    expect(screen.getByLabelText('minutes in a session, tops 45 min')).toBeOnTheScreen();
    expect(screen.getByText(/Choose a week that feels manageable\. A realistic ceiling beats an optimistic one\./)).toBeOnTheScreen();
    expect(screen.getByTestId('onboarding-week-suggestion').props.children)
      .toBe('Suggested for NEW TO THIS: 3 days a week, up to 45 minutes each. Change it to fit your week.');
    pressBack();
    fireEvent.press(screen.getByLabelText(/SOME MILEAGE\./));
    pressNext();
    expect(screen.getByLabelText('training days per week 4')).toBeOnTheScreen();
    expect(screen.getByLabelText('minutes in a session, tops 60 min')).toBeOnTheScreen();
    pressBack();
    fireEvent.press(screen.getByLabelText(/COMPETITIVE\./));
    pressNext();
    expect(screen.getByLabelText('training days per week 6')).toBeOnTheScreen();
    expect(screen.getByLabelText('minutes in a session, tops 75 min')).toBeOnTheScreen();
  });

  test('YOUR WEEK keeps the athlete edit when experience changes afterwards', () => {
    render(<OnboardingScreen />);
    pressNext(); // welcome -> goal
    pressNext(); // goal -> (focus) -> experience
    fireEvent.press(screen.getByLabelText(/EXPERIENCED\./));
    pressNext();
    expect(screen.getByLabelText('minutes in a session, tops 75 min')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Increase training days per week'));
    expect(screen.getByLabelText('training days per week 6')).toBeOnTheScreen();
    expect(screen.queryByTestId('onboarding-week-suggestion')).toBeNull();
    pressBack();
    fireEvent.press(screen.getByLabelText(/NEW TO THIS\./));
    pressNext();
    expect(screen.getByLabelText('training days per week 6')).toBeOnTheScreen();
    expect(screen.getByLabelText('minutes in a session, tops 75 min')).toBeOnTheScreen();
  });

  test('WO-02 review uses scrollable sections and edit routing preserves the complete draft', () => {
    render(<OnboardingScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'Ari');
    pressNext();
    fireEvent.press(screen.getByLabelText(/^WEIGHT-LOSS SUPPORT\./));
    pressNext();
    fireEvent.press(screen.getByLabelText(/EXPERIENCED\./));
    pressNext();
    fireEvent.press(screen.getByLabelText('Increase training days per week'));
    pressNext();
    fireEvent.press(screen.getByRole('button', { name: /MINIMAL\. Bands and mats only/ }));
    pressNext();
    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    pressNext();

    for (const heading of ['GOAL', 'EXPERIENCE', 'YOUR WEEK', 'EQUIPMENT', 'TRAINING SUPPORT']) {
      expect(screen.getByRole('header', { name: heading })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: `Edit ${heading.toLowerCase()}` })).toBeOnTheScreen();
    }
    const scroll = screen.getByTestId('onboarding-scroll-view');
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    fireEvent.press(screen.getByLabelText('Edit experience'));
    expect(screen.getByText('HOW LONG HAVE YOU BEEN TRAINING?')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /EXPERIENCED\. 3\+ years/ }).props.accessibilityState.selected).toBe(true);
    pressBack();
    expect(screen.getByRole('button', { name: /^WEIGHT-LOSS SUPPORT\./ }).props.accessibilityState.selected).toBe(true);
  });

  test.each([
    ['goal', 'WHAT ARE WE TRAINING FOR?'],
    ['experience', 'HOW LONG HAVE YOU BEEN TRAINING?'],
    ['your week', 'YOUR WEEK'],
    ['equipment', 'WHAT CAN YOU GET YOUR HANDS ON?'],
    ['training support', 'ANY TRAINING NOTES TO RECORD?'],
  ])('WO-02 Edit %s returns to its source field', (section, expectedHeading) => {
    render(<OnboardingScreen />);
    advanceAnsweringLimits(6, 0);
    fireEvent.press(screen.getByLabelText(`Edit ${section}`));
    expect(screen.getByText(expectedHeading)).toBeOnTheScreen();
  });

  test('training notes are described as non-executable records, not coaching adaptations', () => {
    render(<OnboardingScreen />);
    advance(5);

    expect(screen.getByText('ANY TRAINING NOTES TO RECORD?')).toBeOnTheScreen();
    expect(screen.getByText("Optional notes for your records. These notes do not change the coach's recommendations or replace medical advice.")).toBeOnTheScreen();
    expect(screen.getByText('Choose YES or NO to continue. This records your answer; it does not change recommendations.')).toBeOnTheScreen();
    expect(screen.queryByText(/coach should respect/i)).toBeNull();
    expect(screen.queryByText(/coach plans around limitations/i)).toBeNull();
  });

  test('Profile load selection is editable for non-beginners when no session is active', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));

    expect(screen.getByTestId('profile-load-selection-row')).toBeOnTheScreen();
    expect(screen.getByTestId('profile-load-pref-auto').props.accessibilityState.selected).toBe(true);
    fireEvent.press(screen.getByTestId('profile-load-pref-manual'));
    expect(saveLoadPreferenceMock).toHaveBeenCalledWith('manual');
    expect(screen.getByText(/Applies to your next session\./)).toBeOnTheScreen();
  });

  test('profile multiline and numeric drafts survive editing and commit valid values', () => {
    mockState.movements = [{ movement_id: 11, name: 'Competition Squat' }];
    render(<ProfileScreen />);

    expect(screen.getByTestId('keyboard-aware-scroll-view')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('History and data'));
    const injury = screen.getByLabelText('Historical injuries, one per line');
    fireEvent.changeText(injury, 'knee: old ACL\nshoulder: old dislocation');
    expect(screen.getByLabelText('Historical injuries, one per line').props.value)
      .toBe('knee: old ACL\nshoulder: old dislocation');
    expect(mockState.saveProfile).toHaveBeenLastCalledWith({
      injury_flags: [
        { region: 'knee', note: 'old ACL' },
        { region: 'shoulder', note: 'old dislocation' },
      ],
    });

    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
    const squat = screen.getByLabelText('SQUAT one rep max in kilograms, type to set');
    expect(squat.props.keyboardType).toBe('numeric');
    fireEvent.changeText(squat, '142.5');
    expect(screen.getByLabelText('SQUAT one rep max in kilograms, type to set').props.value).toBe('142.5');
    fireEvent(squat, 'endEditing', { nativeEvent: { text: '142.5' } });
    expect(mockState.saveOneRepMax).toHaveBeenCalledWith(11, 142.5);
    // Issue #233: a quarter-kilogram max stays as typed (no snap to 2.5).
    fireEvent.changeText(squat, '251.25');
    fireEvent(squat, 'endEditing', { nativeEvent: { text: '251.25' } });
    expect(mockState.saveOneRepMax).toHaveBeenLastCalledWith(11, 251.25);
    expect(screen.getByLabelText('SQUAT one rep max in kilograms, type to set').props.value).toBe('251.25');
  });

  test('Profile load selection is disabled during an active session', () => {
    mockState.session = { sessionId: 10, sets: [] };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));

    expect(screen.getByTestId('profile-load-pref-auto').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('profile-load-pref-manual').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText('Finish the active session before changing load selection.')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('profile-load-pref-manual'));
    expect(saveLoadPreferenceMock).not.toHaveBeenCalled();
  });

  test('Profile omits the load-selection choice for beginners', () => {
    mockState.profile = { ...baseProfile, training_age: 'beginner' };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.queryByTestId('profile-load-selection-row')).toBeNull();
  });

  const advance = (count) => {
    for (let i = 0; i < count; i += 1) pressNext();
  };
  const retreat = (count) => {
    for (let i = 0; i < count; i += 1) pressBack();
  };
  // Round 2 (ledger 0060): the limitations screen requires an explicit
  // no/yes answer BEFORE NEXT enables — a full walk to review must answer
  // it. Helpers that pass through the limits screen press the explicit No.
  const advanceAnsweringLimits = (count, fromStep) => {
    for (let i = 0; i < count; i += 1) {
      pressNext();
      if (fromStep + i === 4) { // arriving at limits (0-based step 5)
        fireEvent.press(screen.getByLabelText('No, nothing to note'));
      }
    }
  };

  test('onboarding omits the load question for beginners and explains first-use history on summary', () => {
    render(<OnboardingScreen />);
    advance(2);
    fireEvent.press(screen.getByLabelText(/NEW TO THIS\./));
    advanceAnsweringLimits(4, 2); // beginner flow is 7 screens; review is the 7th

    expect(screen.queryByTestId('onboarding-loads-step')).toBeNull();
    expect(screen.getByTestId('onboarding-summary-loads-row').props.children)
      .toBe('LOADS — you choose the first; next time starts from what you logged');
  });

  test('onboarding preserves an explicit same-as-default choice across non-beginner tier churn', () => {
    render(<OnboardingScreen />);
    advance(2);
    fireEvent.press(screen.getByLabelText(/SOME MILEAGE\./));
    advanceAnsweringLimits(4, 2);
    expect(screen.getByTestId('onboarding-loads-auto').props.accessibilityState.selected).toBe(true);

    // Press the already-selected default: this is now an explicit athlete
    // choice and must survive the destination tier's different default.
    fireEvent.press(screen.getByTestId('onboarding-loads-auto'));
    retreat(4);
    fireEvent.press(screen.getByLabelText(/EXPERIENCED\./));
    advanceAnsweringLimits(4, 2);

    expect(screen.getByTestId('onboarding-loads-auto').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('onboarding-loads-manual').props.accessibilityState.selected).toBe(false);
  });

  test('onboarding re-defaults a non-explicit preference after a non-beginner tier change', () => {
    render(<OnboardingScreen />);
    advance(2);
    fireEvent.press(screen.getByLabelText(/SOME MILEAGE\./));
    advanceAnsweringLimits(4, 2);
    expect(screen.getByTestId('onboarding-loads-auto').props.accessibilityState.selected).toBe(true);

    // No load chip was pressed, so the intermediate auto value is only a
    // default. Advanced must independently derive its manual default.
    retreat(4);
    fireEvent.press(screen.getByLabelText(/EXPERIENCED\./));
    advanceAnsweringLimits(4, 2);

    expect(screen.getByTestId('onboarding-loads-manual').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('onboarding-loads-auto').props.accessibilityState.selected).toBe(false);
  });

  test('active session disables all TRAINING AGE chips and shows the load-authority hint', () => {
    mockState = { ...mockState, session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: [] } };
    render(<ProfileScreen />);
    // Every TRAINING AGE chip must be disabled
    for (const age of TRAINING_AGES) {
      const chip = screen.getByLabelText(`2 · TRAINING AGE: ${age}`);
      expect(chip.props.accessibilityState.disabled).toBe(true);
    }
    expect(screen.getByText('Training age cannot change during a session because it can change load authority.')).toBeOnTheScreen();
  });

  test('active session pressing a disabled TRAINING AGE chip does not call saveProfile', () => {
    mockState = { ...mockState, session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: [] } };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('2 · TRAINING AGE: advanced'));
    expect(mockState.saveProfile).not.toHaveBeenCalled();
  });

  test('LOAD SELECTION chips remain disabled during active session', () => {
    mockState = {
      ...mockState,
      session: { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: [] },
      profile: { ...baseProfile, training_age: 'intermediate' },
      loadPreference: 'auto',
      saveLoadPreference: jest.fn(),
    };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-load-pref-auto').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('profile-load-pref-manual').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText('Finish the active session before changing load selection.')).toBeOnTheScreen();
  });

  // R8 §2.4 — ChipRow is a permitted composition wrapper over the FROZEN Chip
  // primitive. These assertions prove the wrapper forwards real Chip
  // accessibility semantics for both a selected and an unselected option
  // (the Stepper assertions in UIComponents cover NumberRow's other half).
  test('ChipRow exposes shared Chip selected-state semantics for exactly one option', () => {
    const { getByRole } = render(<ProfileScreen />);

    // OBJECTIVES renders one chip per objective; 'hybrid' is baseProfile's value.
    const objectiveLabels = [
      'GET STRONGER',
      'BUILD MUSCLE',
      'GET EXPLOSIVE',
      'LAST LONGER',
      'ALL-ROUND FITNESS',
      'STRENGTH + GRAPPLING',
      'RETURN TO TRAINING',
      'WEIGHT-LOSS SUPPORT',
    ];
    const selected = getByRole('button', { name: '1 · OBJECTIVE: STRENGTH + GRAPPLING' });
    expect(selected.props.accessibilityState.selected).toBe(true);

    const unselected = getByRole('button', { name: '1 · OBJECTIVE: GET STRONGER' });
    expect(unselected.props.accessibilityState.selected).toBe(false);
    expect(unselected.props.accessibilityState.disabled).toBe(false);

    // Exactly ONE of the row's chips claims the selected state.
    const selectedCount = objectiveLabels.filter(
      (label) => getByRole('button', {
        name: `1 · OBJECTIVE: ${label}`,
      }).props.accessibilityState.selected,
    ).length;
    expect(selectedCount).toBe(1);
  });

  // #176: changing the objective asks first and says what will change.
  test('OBJECTIVE asks first, says what will change, and saves only on confirm', () => {
    mockState = { ...mockState, block: { blockId: 1, startDate: '2026-07-01', objective: 'hybrid', createdAtMs: 1 }, program: null };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET STRONGER'));
    expect(mockState.saveProfile).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from STRENGTH + GRAPPLING to GET STRONGER? Your current block stays as it is. Your next block will be built for GET STRONGER.');
    fireEvent.press(screen.getByTestId('profile-objective-keep'));
    expect(screen.queryByTestId('profile-objective-change-text')).toBeNull();
    expect(mockState.saveProfile).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: WEIGHT-LOSS SUPPORT'));
    fireEvent.press(screen.getByTestId('profile-objective-confirm'));
    expect(mockState.saveProfile).toHaveBeenCalledWith({ objective: 'weight_loss' });
    expect(screen.queryByTestId('profile-objective-change-text')).toBeNull();
  });

  test('OBJECTIVE change with a program running says the program keeps its objective', () => {
    mockState = {
      ...mockState,
      block: { blockId: 1, startDate: '2026-07-01', objective: 'hybrid', createdAtMs: 1 },
      program: { programId: 1, objective: 'hybrid', status: 'active', currentSequenceIndex: 1, plannedBlockCount: 2, days: [], movementPreferences: [] },
    };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: BUILD MUSCLE'));
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from STRENGTH + GRAPPLING to BUILD MUSCLE? Your current block and the rest of your program stay STRENGTH + GRAPPLING. BUILD MUSCLE is used when you build your next program.');
    // Tapping the chip that is already selected asks nothing.
    fireEvent.press(screen.getByTestId('profile-objective-keep'));
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: STRENGTH + GRAPPLING'));
    expect(screen.queryByTestId('profile-objective-change-text')).toBeNull();
    expect(mockState.saveProfile).not.toHaveBeenCalled();
  });

  test('OBJECTIVE change with a program running names the objective the program was built with', () => {
    // The profile objective was already changed once; the program keeps its own.
    mockState = {
      ...mockState,
      profile: { ...mockState.profile, objective: 'strength' },
      block: { blockId: 1, startDate: '2026-07-01', objective: 'hybrid', createdAtMs: 1 },
      program: { programId: 1, objective: 'hybrid', status: 'active', currentSequenceIndex: 1, plannedBlockCount: 2, days: [], movementPreferences: [] },
    };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET EXPLOSIVE'));
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from GET STRONGER to GET EXPLOSIVE? Your current block and the rest of your program stay STRENGTH + GRAPPLING. GET EXPLOSIVE is used when you build your next program.');
  });

  // Owner ruling on #176: a program in review_due has finished; there is no
  // current block or rest of the program to keep the old objective.
  test('objectiveChangeText says a finished program has finished', () => {
    expect(objectiveChangeText('strength', 'hypertrophy', 'strength', false, false, true))
      .toBe('Change your objective from GET STRONGER to BUILD MUSCLE? Your program has finished. Your next program will be built for BUILD MUSCLE.');
    // A finished program wins over a block or archived blocks.
    expect(objectiveChangeText('strength', 'hypertrophy', 'strength', true, true, true))
      .toBe('Change your objective from GET STRONGER to BUILD MUSCLE? Your program has finished. Your next program will be built for BUILD MUSCLE.');
  });

  test('OBJECTIVE change when the program is due for review says the program has finished', () => {
    mockState = {
      ...mockState,
      profile: { ...mockState.profile, objective: 'strength' },
      block: null,
      hasArchivedBlock: true,
      program: { programId: 1, objective: 'strength', status: 'review_due', currentSequenceIndex: 2, plannedBlockCount: 2, days: [], movementPreferences: [] },
    };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: BUILD MUSCLE'));
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from GET STRONGER to BUILD MUSCLE? Your program has finished. Your next program will be built for BUILD MUSCLE.');
  });

  test('OBJECTIVE change after earlier blocks ended does not call the next block the first', () => {
    mockState = { ...mockState, block: null, program: null, hasArchivedBlock: true };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET STRONGER'));
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from STRENGTH + GRAPPLING to GET STRONGER? Your next block will be built for GET STRONGER.');
  });

  test('OBJECTIVE change with no block history still says first block', () => {
    mockState = { ...mockState, block: null, program: null, hasArchivedBlock: false };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET STRONGER'));
    expect(screen.getByTestId('profile-objective-change-text').props.children)
      .toBe('Change your objective from STRENGTH + GRAPPLING to GET STRONGER? Your first block will be built for GET STRONGER.');
  });

  test('a pending OBJECTIVE change is dropped when the athlete or profile slot changes', () => {
    mockState = { ...mockState, block: null, program: null };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET STRONGER'));
    expect(screen.getByTestId('profile-objective-confirmation')).toBeOnTheScreen();
    // Another athlete becomes active while the confirmation is open.
    mockState = { ...mockState, activeAthleteId: 'ath-2' };
    screen.rerender(<ProfileScreen />);
    expect(screen.queryByTestId('profile-objective-confirmation')).toBeNull();
    expect(mockState.saveProfile).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('1 · OBJECTIVE: GET EXPLOSIVE'));
    expect(screen.getByTestId('profile-objective-confirmation')).toBeOnTheScreen();
    // Another profile slot becomes active while the confirmation is open.
    mockState = {
      ...mockState,
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: false },
        { slotId: 2, name: 'Secondary', isActive: true },
      ],
    };
    screen.rerender(<ProfileScreen />);
    expect(screen.queryByTestId('profile-objective-confirmation')).toBeNull();
    expect(mockState.saveProfile).not.toHaveBeenCalled();
  });

  test('TRAINING AGE ChipRow keeps shared semantics and disables every chip during a session', () => {
    mockState.session = { sessionId: 10, date: '2026-07-15', startedAtMs: Date.now(), sets: [] };
    const { getByRole } = render(<ProfileScreen />);

    for (const age of TRAINING_AGES) {
      const chip = getByRole('button', { name: `2 · TRAINING AGE: ${age}` });
      expect(chip.props.accessibilityState.disabled).toBe(true);
      expect(chip.props.accessibilityState.selected).toBe(age === 'intermediate');
    }
  });

  // --- The first-run screen contract ------------------------------------------
  // WO §2.1 shortened the interview to seven screens. Coaching work order 2
  // (owner-authorised, 2026-10-02) adds ONE screen for everyone — the focus
  // question — so the flow is eight; a ninth appears only when the athlete says
  // they have a specific target (covered in OnboardingFocusGoal.test.js).

  test('first-run flow is nine screens from SOME MILEAGE up (the optional maxes screen, issue #218), asks the focus question third, and combines days with minutes', () => {
    render(<OnboardingScreen />);
    expect(screen.getByLabelText('Step 1 of 9')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Next')); // goal
    expect(screen.getByLabelText('Step 2 of 9')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Next')); // focus
    expect(screen.getByLabelText('Step 3 of 9')).toBeOnTheScreen();
    expect(screen.getByText('Is there an area that you want to work on?')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Next')); // experience
    expect(screen.getByText('HOW LONG HAVE YOU BEEN TRAINING?')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Next')); // maxes (optional)
    expect(screen.getByTestId('onboarding-maxes-step')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Next')); // logistics
    expect(screen.getByText('TRAINING DAYS PER WEEK')).toBeOnTheScreen();
    expect(screen.getByText('MINUTES IN A SESSION, TOPS')).toBeOnTheScreen();
    // The retired per-decision screens never appear anywhere in the flow.
    for (const retired of ['HOW HARD SHOULD HARD DAYS GET?', 'THE SCIENCE BITS', 'WHO PICKS THE WEIGHTS?', 'MAX SESSIONS IN ONE DAY', 'HOW LONG IS A SESSION?']) {
      expect(screen.queryByText(retired)).toBeNull();
    }
    pressNext(); // equipment
    // Round 2: NEXT is disabled on limitations until an explicit answer.
    pressNext(); // limits
    expect(screen.getByLabelText('Next')).toBeDisabled();
    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    expect(screen.getByLabelText('Next')).not.toBeDisabled();
    pressNext();
    expect(screen.getByLabelText('Step 9 of 9')).toBeOnTheScreen();
  });

  test('limitations asks one explicit no/yes; yes reveals notes, no clears drafts, review discloses', () => {
    render(<OnboardingScreen />);
    advance(3); // -> logistics
    pressNext(); // equipment
    pressNext(); // limits
    expect(screen.queryByLabelText('Past injuries, one per line as region colon note')).toBeNull();
    fireEvent.press(screen.getByLabelText('Yes, let me add notes'));
    expect(screen.getByLabelText('Past injuries, one per line as region colon note')).toBeOnTheScreen();
    fireEvent.changeText(screen.getByLabelText('Past injuries, one per line as region colon note'), 'knee: old ACL');
    expect(screen.getByLabelText('Past injuries, one per line as region colon note').props.value).toBe('knee: old ACL');
    // "No" is an explicit clearing of the draft notes, not a silent skip.
    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    expect(screen.queryByLabelText('Past injuries, one per line as region colon note')).toBeNull();
    pressNext(); // review
    expect(screen.getByTestId('onboarding-summary-limits-row').props.children.join(''))
      .toBe('LIMITATIONS — none noted');
  });

  test('limitations drafts survive keyboard-era back and forward navigation until completion', () => {
    render(<OnboardingScreen />);
    advance(5);
    fireEvent.press(screen.getByLabelText('Yes, let me add notes'));
    fireEvent.changeText(
      screen.getByLabelText('Past injuries, one per line as region colon note'),
      'knee: old ACL',
    );
    fireEvent.changeText(
      screen.getByLabelText('Mobility limits, one per line as region colon note'),
      'ankle: limited dorsiflexion',
    );

    pressBack();
    pressNext();
    expect(screen.getByLabelText('Past injuries, one per line as region colon note').props.value)
      .toBe('knee: old ACL');
    expect(screen.getByLabelText('Mobility limits, one per line as region colon note').props.value)
      .toBe('ankle: limited dorsiflexion');
  });

  test('nothing persists before Finish and back navigation keeps the draft', () => {
    mockState.completeOnboarding = jest.fn();
    render(<OnboardingScreen />);
    pressNext(); // welcome -> goal
    fireEvent.press(screen.getByLabelText(/^ALL-ROUND FITNESS\./));
    pressNext(); // goal -> experience
    fireEvent.press(screen.getByRole('button', { name: /SOME MILEAGE\. 1–3 years/ }));
    expect(mockState.completeOnboarding).not.toHaveBeenCalled();
    // Android/back navigation walks the DRAFT back a step, keeping answers.
    pressBack();
    expect(screen.getByText('WHAT ARE WE TRAINING FOR?')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^ALL-ROUND FITNESS\./).props.accessibilityState.selected).toBe(true);
    expect(mockState.completeOnboarding).not.toHaveBeenCalled();
  });

  test('non-beginner load preference is visible and changeable on the review screen', () => {
    render(<OnboardingScreen />);
    advance(2);
    fireEvent.press(screen.getByRole('button', { name: /SOME MILEAGE\. 1–3 years/ }));
    advanceAnsweringLimits(4, 2); // review
    expect(screen.getByTestId('onboarding-loads-step')).toBeOnTheScreen();
    expect(screen.getByTestId('onboarding-loads-auto').props.accessibilityState.selected).toBe(true);
    fireEvent.press(screen.getByTestId('onboarding-loads-manual'));
    expect(screen.getByTestId('onboarding-loads-manual').props.accessibilityState.selected).toBe(true);
    // Coach defaults are disclosed honestly with their later-editability.
    expect(screen.getByText(/EDIT ANYTIME IN ATHLETE PROFILE/)).toBeOnTheScreen();
  });

  // --- W1 Red Test: Athlete/Profile Offline Glossary Sub-view (WO §7.2 Item 15) ---

  test('[Item 15] Athlete/Profile contains an entry point to open offline Glossary sub-view without a sixth root tab, and sub-view back returns without tab change', () => {
    const { getByRole, getByText } = render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );

    // ProfileScreen must contain an accessible button/row to open Glossary
    const glossaryButton = getByRole('button', { name: /glossary|terminology/i });
    expect(glossaryButton).toBeOnTheScreen();

    // Opening Glossary sub-view renders Glossary screen
    fireEvent.press(glossaryButton);
    expect(getByText(/GLOSSARY/i)).toBeOnTheScreen();

    // Closing Glossary via back button returns to Athlete Profile without tab change
    const backButton = getByRole('button', { name: /back to athlete/i });
    expect(backButton).toBeOnTheScreen();
    fireEvent.press(backButton);

    // ProfileScreen content is restored
    expect(getByText('ATHLETE PROFILE')).toBeOnTheScreen();
  });

  test('WO-05 opens the factual activity ledger from Profile and returns without adding a root tab', () => {
    render(
      <NavigationProvider initialTab="athlete">
        <ProfileScreen />
      </NavigationProvider>,
    );
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByRole('button', { name: 'Open your existing activities' }));
    expect(screen.getByTestId('activities-screen')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'YOUR ACTIVITIES' })).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Back to athlete profile' }));
    expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
  });

  test('R2 inside Profile, hardware Back closes Activities completion, then the entry form, keeps both drafts, and only then leaves Activities', () => {
    mockState.activityLedger = { ...mockState.activityLedger, occurrences: [{
        occurrenceId: 'occurrence-plan', activityId: 'activity-1', displayName: 'Walk',
        localDate: '2026-09-13', localStartMinute: null, timezoneId: 'Australia/Sydney',
        state: 'planned', timing: 'flexible', modalityId: 'unknown', purposeId: 'recreation',
        expectedDurationMin: 30, expectedEffort: null, actualDurationMin: null, actualEffort: null,
      }] };
    const hardwareBack = captureHardwareBack();
    try {
      const tree = () => (
        <NavigationProvider initialTab="athlete">
          <ProfileScreen />
        </NavigationProvider>
      );
      const view = render(tree());
      fireEvent.press(screen.getByLabelText('Training'));
      fireEvent.press(screen.getByRole('button', { name: 'Open your existing activities' }));
      fireEvent.press(screen.getByRole('button', { name: 'Add an existing or one-off activity' }));
      fireEvent.changeText(screen.getByLabelText('Activity name shown in the app'), 'Rock climbing');
      fireEvent.press(screen.getByRole('button', { name: 'Log actual completion for Walk' }));
      fireEvent.changeText(screen.getByLabelText('Actual activity duration in minutes'), '25');
      // A later re-render of the Profile host (for example a store update) must
      // not move its "close Activities" handler ahead of the nested views.
      view.rerender(tree());

      expect(hardwareBack.press()).toBe(true);
      expect(screen.queryByTestId('activity-completion-form')).toBeNull();
      expect(screen.getByTestId('activity-entry-form')).toBeOnTheScreen();
      expect(screen.getByTestId('activities-screen')).toBeOnTheScreen();

      expect(hardwareBack.press()).toBe(true);
      expect(screen.queryByTestId('activity-entry-form')).toBeNull();
      expect(screen.getByTestId('activities-screen')).toBeOnTheScreen();

      fireEvent.press(screen.getByRole('button', { name: 'Add an existing or one-off activity' }));
      expect(screen.getByLabelText('Activity name shown in the app').props.value).toBe('Rock climbing');
      fireEvent.press(screen.getByRole('button', { name: 'Log actual completion for Walk' }));
      expect(screen.getByLabelText('Actual activity duration in minutes').props.value).toBe('25');

      expect(hardwareBack.press()).toBe(true);
      expect(hardwareBack.press()).toBe(true);
      expect(screen.getByTestId('activities-screen')).toBeOnTheScreen();
      // #148: leaving Activities with a kept entry asks first; Discard leaves.
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      expect(hardwareBack.press()).toBe(true);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(alert.mock.calls[0][0]).toBe('Discard this activity?');
      expect(screen.getByTestId('activities-screen')).toBeOnTheScreen();
      act(() => { alert.mock.calls[0][2].find((button) => button.text === 'Discard').onPress(); });
      alert.mockRestore();
      expect(screen.queryByTestId('activities-screen')).toBeNull();
      expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
      expect(mockState.saveOneOffActivity).not.toHaveBeenCalled();
      expect(mockState.saveWeeklyActivity).not.toHaveBeenCalled();
      expect(mockState.completeActivityOccurrence).not.toHaveBeenCalled();
    } finally {
      hardwareBack.restore();
    }
  }, 30000);

  describe('#210 / UI-07 A*: secondary groups and expert sections start collapsed for every athlete', () => {
    test.each(['beginner', 'intermediate', 'advanced', 'elite'])('for a %s athlete', (trainingAge) => {
      mockState.profile = { ...mockState.profile, training_age: trainingAge };
      render(<ProfileScreen />);
      for (const heading of ['Training', 'Display', 'History and data', 'Heart rate and sleep data (optional)']) {
        expect(screen.getByLabelText(heading).props.accessibilityState).toMatchObject({ expanded: false });
      }
      expect(screen.queryByLabelText('Energy system focus (optional)')).toBeNull();
      expect(screen.queryByText('7 · TARGET ENERGY SYSTEM')).toBeNull();
      expect(screen.queryByText(/HEALTH CONNECT|APPLE HEALTH/)).toBeNull();
      expect(screen.queryByText('ONE-REP MAXES (KG)')).toBeNull();
      // Effective effort ceiling summary stays visible while Training is collapsed.
      expect(screen.getByTestId('profile-effective-effort-ceiling')).toBeOnTheScreen();
    }, 30000);

    test('each heading opens its section', () => {
      render(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('Heart rate and sleep data (optional)'));
      expect(screen.getByText(/HEALTH CONNECT|APPLE HEALTH/)).toBeOnTheScreen();
      fireEvent.press(screen.getByLabelText('Training'));
      expect(screen.getByText('6 · EFFORT CEILING')).toBeOnTheScreen();
      fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
      expect(screen.getByText('ONE-REP MAXES (KG)')).toBeOnTheScreen();
    }, 30000);
  });

  describe('#173: a warning before a sixth athlete is added', () => {
    const WARNING = 'Backups cover up to about five athletes in this version. You can still add this athlete, '
      + 'but a backup may not be possible until a later version.';
    const fiveAthletes = [1, 2, 3, 4, 5].map((n) => ({ id: n === 1 ? 'default' : `ath-${n}`, name: `Athlete ${n}` }));

    afterEach(() => { mockBackupEstimate = null; });

    test('five athletes whose databases fill the backup: the warning shows before ADD ATHLETE', async () => {
      const { estimateFromSizes } = jest.requireActual('../../src/state/backupCapacity');
      mockBackupEstimate = estimateFromSizes(fiveAthletes.map(() => 1_400_832));
      mockState.advancedToolsUnlocked = true;
      mockState.athletes = fiveAthletes;
      render(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('Coach mode, 5 athletes, collapsed'));
      expect(await screen.findByText(WARNING)).toBeOnTheScreen();
      expect(screen.getByLabelText('Add a new athlete')).toBeOnTheScreen();
      expect(mockState.createAthlete).not.toHaveBeenCalled();
    }, 30000);

    test('two small athletes: no warning', async () => {
      const { estimateFromSizes } = jest.requireActual('../../src/state/backupCapacity');
      mockBackupEstimate = estimateFromSizes([1_400_832, 1_400_832]);
      mockState.advancedToolsUnlocked = true;
      render(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('Coach mode, 2 athletes, collapsed'));
      await act(async () => {});
      expect(screen.queryByText(WARNING)).toBeNull();
    }, 30000);

    test('four athletes whose measured sizes would go over the cap: the warning shows (the count alone would not)', async () => {
      const { estimateFromSizes, addingAthleteExceedsBackupCap } = jest.requireActual('../../src/state/backupCapacity');
      const fourAthletes = fiveAthletes.slice(0, 4);
      mockBackupEstimate = estimateFromSizes(fourAthletes.map(() => 2_000_000));
      expect(addingAthleteExceedsBackupCap(null, 4)).toBe(false);
      mockState.advancedToolsUnlocked = true;
      mockState.athletes = fourAthletes;
      render(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('Coach mode, 4 athletes, collapsed'));
      expect(await screen.findByText(WARNING)).toBeOnTheScreen();
    }, 30000);

    test('an estimate measured for fewer athletes is not used after an athlete is added', async () => {
      const { estimateFromSizes } = jest.requireActual('../../src/state/backupCapacity');
      const fourAthletes = fiveAthletes.slice(0, 4);
      mockBackupEstimate = estimateFromSizes(fourAthletes.map(() => 1_400_832));
      mockState.advancedToolsUnlocked = true;
      mockState.athletes = fourAthletes;
      render(<ProfileScreen />);
      fireEvent.press(screen.getByLabelText('Coach mode, 4 athletes, collapsed'));
      await act(async () => {});
      expect(screen.queryByText(WARNING)).toBeNull();

      // The fifth athlete is added; its new measurement has not finished yet.
      mockBackupEstimate = new Promise(() => {});
      mockState.athletes = fiveAthletes;
      await screen.rerenderAsync(<ProfileScreen />);
      expect(screen.getByText(WARNING)).toBeOnTheScreen();
    }, 30000);
  });

  describe('#177: the active athlete is named only in Coach mode', () => {
    test('with two athletes, Profile names the active athlete under the heading', () => {
      render(<ProfileScreen />);
      expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
      expect(screen.getByTestId('profile-active-athlete')).toHaveTextContent('Default Athlete');
    });

    test('with one athlete, Profile names no one', () => {
      mockState.athletes = [{ id: 'default', name: 'Default Athlete' }];
      render(<ProfileScreen />);
      expect(screen.getByText('ATHLETE PROFILE')).toBeOnTheScreen();
      expect(screen.queryByTestId('profile-active-athlete')).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// OW-001 load-intent declaration surface (audit W3/W4)
//
// Three defects this covers, all found by the stacked-PR audit against the
// first implementation of this section:
//   * it offered choices for movements the athlete cannot currently do, while
//     an authoritative athlete-facing availability contract already existed;
//   * it labelled the options with the internal vocabulary (DB / BB / KB);
//   * a failed save was completely silent, because ProfileScreen mounts no
//     error surface of its own — the same defect class as OW-007's resume path.
// ---------------------------------------------------------------------------
describe('OW-001 load-intent declaration surface', () => {
  // Real shipped-corpus shapes. WALKING_LUNGE is the reviewer counterexample:
  // it requires NO equipment, so the movement-level availability gate always
  // says "available", yet it offers BB and DB.
  const WALKING_LUNGE = { movement_id: 40, name: 'Walking Lunge', supportedPrefixes: ['Bodyweight', 'DB', 'BB'] };
  const PUSH_UP = { movement_id: 41, name: 'Push-up', supportedPrefixes: ['Bodyweight', 'Banded'] };
  const OVERHEAD_PRESS = { movement_id: 42, name: 'Overhead Press', supportedPrefixes: ['BB', 'DB', 'KB'] };
  const BENCH = { movement_id: 43, name: 'Bench Press', supportedPrefixes: ['BB'] };
  const LOCKED = { movement_id: 44, name: 'Nordic Curl', supportedPrefixes: ['Bodyweight', 'Banded'] };

  // The three inventories the reviewer named.
  const MINIMAL = [];
  const HOME = ['dumbbells', 'bands', 'mats'];
  const FULL_GYM = ['barbell', 'squat_rack', 'bench', 'dumbbells', 'kettlebell', 'pullup_bar', 'nordic_bench', 'bands', 'cable_machine', 'mats'];

  let saveIntent;

  const setup = (overrides = {}) => {
    saveIntent = overrides.saveMovementLoadIntent ?? jest.fn(() => true);
    mockState = {
      ...mockState,
      profile: { ...baseProfile, equipment_inventory: overrides.inventory ?? FULL_GYM },
      movements: [WALKING_LUNGE, PUSH_UP, OVERHEAD_PRESS, BENCH, LOCKED],
      loadIntents: overrides.loadIntents ?? {},
      saveMovementLoadIntent: saveIntent,
      movementAvailabilityRevision: 0,
      niggles: [],
      // LOCKED is deliberately unavailable at movement level.
      getMovementAvailabilityVerdicts: jest.fn(() => [
        { movementId: WALKING_LUNGE.movement_id, state: 'available' },
        { movementId: PUSH_UP.movement_id, state: 'available' },
        { movementId: OVERHEAD_PRESS.movement_id, state: 'available' },
        { movementId: BENCH.movement_id, state: 'available' },
        { movementId: LOCKED.movement_id, state: 'blocked' },
      ]),
    };
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
  };

  const offered = (m) => ['Bodyweight', 'DB', 'BB', 'KB', 'Banded', 'Cable']
    .filter((p) => screen.queryByTestId(`load-intent-${m.movement_id}-${p}`) !== null);

  // --- P1: implement options must respect the inventory ---------------------
  // A movement equipment requirement gates the MOVEMENT, never the implement.
  // Walking Lunge requires nothing, so the availability gate alone let an
  // athlete with no barbell see, and save, a barbell lunge.

  test('P1 minimal inventory: Walking Lunge offers no loaded option, so it is not shown at all', () => {
    setup({ inventory: MINIMAL });
    // Only Bodyweight survives, and one option is not a choice.
    expect(screen.queryByTestId(`load-intent-row-${WALKING_LUNGE.movement_id}`)).toBeNull();
    // Nothing at all is offered: no equipment means no implement decisions.
    expect(screen.queryByTestId('profile-load-intent-section')).toBeNull();
  });

  test('P1 home inventory: Walking Lunge offers Bodyweight and Dumbbell, never Barbell', () => {
    setup({ inventory: HOME });
    expect(screen.getByTestId(`load-intent-row-${WALKING_LUNGE.movement_id}`)).toBeOnTheScreen();
    expect(offered(WALKING_LUNGE)).toEqual(['Bodyweight', 'DB']);
    expect(screen.queryByTestId(`load-intent-${WALKING_LUNGE.movement_id}-BB`)).toBeNull();
    // Overhead Press supports BB/DB/KB but this athlete owns only dumbbells,
    // so a single survivor means nothing to choose and no row.
    expect(screen.queryByTestId(`load-intent-row-${OVERHEAD_PRESS.movement_id}`)).toBeNull();
  });

  test('P1 full gym: every supported implement is offered', () => {
    setup({ inventory: FULL_GYM });
    expect(offered(WALKING_LUNGE)).toEqual(['Bodyweight', 'DB', 'BB']);
    expect(offered(OVERHEAD_PRESS)).toEqual(['DB', 'BB', 'KB']);
    expect(offered(PUSH_UP)).toEqual(['Bodyweight', 'Banded']);
  });

  test('P1 a bandless athlete is never offered the Banded option', () => {
    setup({ inventory: ['barbell', 'dumbbells', 'bench'] });
    // Push-up is Bodyweight/Banded; without bands only one survives.
    expect(screen.queryByTestId(`load-intent-row-${PUSH_UP.movement_id}`)).toBeNull();
    expect(screen.queryByTestId(`load-intent-${PUSH_UP.movement_id}-Banded`)).toBeNull();
    // Walking Lunge still has a real choice for this athlete.
    expect(offered(WALKING_LUNGE)).toEqual(['Bodyweight', 'DB', 'BB']);
  });

  // --- the surface itself ---------------------------------------------------

  test('offers a choice only for AVAILABLE movements that genuinely have one', () => {
    setup();
    expect(screen.getByTestId(`load-intent-row-${WALKING_LUNGE.movement_id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`load-intent-row-${PUSH_UP.movement_id}`)).toBeOnTheScreen();
    // Only one way to load it: nothing to choose.
    expect(screen.queryByTestId(`load-intent-row-${BENCH.movement_id}`)).toBeNull();
    // Ambiguous but the athlete cannot currently do the movement at all.
    expect(screen.queryByTestId(`load-intent-row-${LOCKED.movement_id}`)).toBeNull();
  });

  test('labels the options in words, never the internal DB/BB/KB vocabulary', () => {
    setup();
    expect(screen.getByTestId(`load-intent-${WALKING_LUNGE.movement_id}-DB`)).toHaveTextContent('DUMBBELL');
    expect(screen.getByTestId(`load-intent-${WALKING_LUNGE.movement_id}-BB`)).toHaveTextContent('BARBELL');
    expect(screen.getByTestId(`load-intent-${OVERHEAD_PRESS.movement_id}-KB`)).toHaveTextContent('KETTLEBELL');
    expect(screen.getByTestId(`load-intent-${PUSH_UP.movement_id}-Banded`)).toHaveTextContent('BAND');
    expect(screen.queryByText('DB')).toBeNull();
    expect(screen.queryByText('BB')).toBeNull();
  });

  test('selected, unselected and NOT SET are distinguishable to a screen reader', () => {
    setup({ loadIntents: { [PUSH_UP.movement_id]: 'Bodyweight' } });
    const stateOf = (id) => screen.getByTestId(id).props.accessibilityState;
    expect(stateOf(`load-intent-${PUSH_UP.movement_id}-Bodyweight`).selected).toBe(true);
    expect(stateOf(`load-intent-${PUSH_UP.movement_id}-Banded`).selected).toBe(false);
    expect(stateOf(`load-intent-${PUSH_UP.movement_id}-unset`).selected).toBe(false);
    expect(screen.getByTestId(`load-intent-${PUSH_UP.movement_id}-Bodyweight`).props.accessibilityRole)
      .toBe('button');
    // An undeclared movement reads as NOT SET, not as a silent bodyweight pick.
    expect(stateOf(`load-intent-${WALKING_LUNGE.movement_id}-unset`).selected).toBe(true);
  });

  test('accessibility labels name the movement and the readable implement', () => {
    setup();
    expect(screen.getByLabelText('Plan Push-up with Bodyweight only')).toBeOnTheScreen();
    expect(screen.getByLabelText('Plan Walking Lunge with Dumbbell')).toBeOnTheScreen();
    expect(screen.getByLabelText('Not set: leave Push-up unset, so it is planned with added weight')).toBeOnTheScreen();
  });

  test('copy says the choice applies to FUTURE programming and what unset means', () => {
    setup();
    expect(screen.getByText(/planned as the loaded version/i)).toBeOnTheScreen();
    expect(screen.getByText(/from now on/i)).toBeOnTheScreen();
  });

  test('a failed save is visible and actionable, and a later success clears it', () => {
    const failing = jest.fn(() => false);
    setup({ saveMovementLoadIntent: failing });
    expect(screen.queryByTestId('load-intent-error')).toBeNull();

    fireEvent.press(screen.getByTestId(`load-intent-${PUSH_UP.movement_id}-Bodyweight`));
    expect(failing).toHaveBeenCalledWith(PUSH_UP.movement_id, 'Bodyweight');
    expect(screen.getByTestId('load-intent-error'))
      .toHaveTextContent('Could not save your choice for Push-up. Try again.');

    failing.mockReturnValue(true);
    fireEvent.press(screen.getByTestId(`load-intent-${PUSH_UP.movement_id}-Banded`));
    expect(screen.queryByTestId('load-intent-error')).toBeNull();
  });

  test('choosing and clearing both reach the store with the canonical token', () => {
    setup();
    fireEvent.press(screen.getByTestId(`load-intent-${WALKING_LUNGE.movement_id}-BB`));
    expect(saveIntent).toHaveBeenCalledWith(WALKING_LUNGE.movement_id, 'BB');
    fireEvent.press(screen.getByTestId(`load-intent-${WALKING_LUNGE.movement_id}-unset`));
    expect(saveIntent).toHaveBeenCalledWith(WALKING_LUNGE.movement_id, null);
  });
});
