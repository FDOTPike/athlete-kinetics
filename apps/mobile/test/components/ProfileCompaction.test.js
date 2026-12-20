import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { BIG4_LIFTS, DEFAULT_PROFILE, STANDARD_EQUIPMENT_ITEMS } from '@ak/inference';

let mockState;
let mockBackupState;

jest.mock('../../src/state/useStore', () => {
  const hook = (selector) => selector(mockState);
  hook.getState = () => mockState;
  return { useStore: hook };
});

jest.mock('../../src/state/backupStore', () => {
  const hook = (selector) => selector(mockBackupState);
  hook.getState = () => mockBackupState;
  return { useBackupStore: hook };
});

jest.mock('../../src/state/backupCapacity', () => ({
  ADD_ATHLETE_BACKUP_WARNING: 'Backup limit warning',
  addingAthleteExceedsBackupCap: () => false,
  backupLimitText: () => 'Backup size within limit',
  measureBackupSize: jest.fn(() => Promise.resolve(null)),
}));

jest.mock('../../src/components/HealthTrainingSupportForm', () => {
  const ReactLib = require('react');
  const { Text, View } = require('react-native');
  return function MockHealthTrainingSupportForm() {
    return ReactLib.createElement(
      View,
      { testID: 'health-training-support-mock' },
      ReactLib.createElement(Text, null, 'Health and training support'),
    );
  };
});

import ProfileScreen from '../../src/screens/ProfileScreen';
import OnboardingScreen from '../../src/screens/OnboardingScreen';

const makeMovement = (id, name, pattern = 'squat') => ({
  movement_id: id,
  name,
  pattern,
  difficulty: 'beginner',
  primary_muscles: ['quads'],
  secondary_muscles: [],
  equipment: ['barbell'],
  supportedPrefixes: ['BB'],
});

function makeBaseState(overrides = {}) {
  return {
    status: 'ready',
    profile: {
      ...DEFAULT_PROFILE,
      objective: 'strength',
      training_age: 'intermediate',
      weekly_frequency: 4,
      max_sessions_per_day: 1,
      session_duration_cap_min: 60,
      base_rpe_cap: 8.5,
      target_energy_system: 'hybrid',
      equipment_inventory: [...STANDARD_EQUIPMENT_ITEMS],
      injury_flags: [{ region: 'knee', note: 'old strain' }],
      mobility_limits: [{ region: 'ankle', note: 'tight' }],
    },
    saveProfile: jest.fn(),
    uiPreferences: {
      sessionModeOverride: null,
      readinessDetail: 'summary',
      restTimerEnabled: true,
      descriptionMode: 'compact',
      textScale: 'system',
    },
    saveUiPreferences: jest.fn(),
    loadPreference: 'auto',
    loadPreferenceExplicit: false,
    saveLoadPreference: jest.fn(() => true),
    loadIntents: {},
    saveMovementLoadIntent: jest.fn(() => true),
    getMovementAvailabilityVerdicts: jest.fn(() => [
      { movementId: 1, state: 'available', reasons: [] },
    ]),
    movementAvailabilityRevision: 0,
    niggles: [],
    activePriorExperienceMovementIds: [],
    bandLadder: [{ level: 1, label: 'Light' }],
    saveBandLevel: jest.fn(),
    deleteBandLevel: jest.fn(),
    movements: BIG4_LIFTS.map(({ name }, idx) => makeMovement(idx + 1, name)),
    oneRepMaxes: { 1: 100 },
    saveOneRepMax: jest.fn(() => true),
    biometricsStatus: 'idle',
    syncBiometrics: jest.fn(),
    requestBiometricsAccess: jest.fn(),
    profileSlots: [{ slotId: 1, name: 'Main', isActive: true }],
    switchProfile: jest.fn(),
    wipeActiveBlockState: jest.fn(),
    session: null,
    program: null,
    block: null,
    hasArchivedBlock: false,
    resetTrainingData: jest.fn(),
    athletes: [
      { id: 'default', name: 'Default Athlete' },
      { id: 'ath-2', name: 'Second Athlete' },
    ],
    activeAthleteId: 'default',
    athleteContextRevision: 1,
    switchAthlete: jest.fn(() => Promise.resolve(true)),
    createAthlete: jest.fn(() => Promise.resolve(true)),
    renameAthleteEntry: jest.fn(() => Promise.resolve(true)),
    deleteAthlete: jest.fn(() => Promise.resolve(true)),
    advancedToolsUnlocked: false,
    setAdvancedToolsUnlocked: jest.fn(),
    loadRecentOutcomes: jest.fn(() => []),
    today: '2026-12-12',
    importHistory: jest.fn(),
    saveBodyweight: jest.fn(),
    loadMeasuredHistory: jest.fn(() => []),
    focus: null,
    goals: [],
    goalMovements: {},
    saveFocus: jest.fn(() => true),
    saveGoal: jest.fn(() => true),
    setGoalStatus: jest.fn(() => true),
    recordGoalObservation: jest.fn(() => true),
    removeGoalObservation: jest.fn(() => true),
    sport: null,
    sportWorkload: {
      source: 'none',
      sessionsPerWeek: 0,
      hardSessionsPerWeek: 0,
      totalMinutesPerWeek: 0,
    },
    saveSport: jest.fn(() => true),
    refreshSport: jest.fn(),
    warmupPresets: [],
    warmupSessionTypeAssignments: {},
    saveWarmupPreset: jest.fn(() => true),
    deleteWarmupPreset: jest.fn(() => true),
    setWarmupSessionTypeAssignment: jest.fn(),
    activityLedger: { definitions: [], series: [], occurrences: [] },
    saveWeeklyActivity: jest.fn(),
    saveOneOffActivity: jest.fn(),
    completeActivityOccurrence: jest.fn(),
    setActivityOccurrenceState: jest.fn(),
    endActivitySeries: jest.fn(),
    completeOnboarding: jest.fn(),
    beginOnboardingDraft: jest.fn(() => ({ athleteId: 'default', contextRevision: 1 })),
    loadDemoAthlete: jest.fn(),
    error: null,
    ...overrides,
  };
}

function makeBackupState(overrides = {}) {
  return {
    status: 'idle',
    message: null,
    preview: null,
    startupSafe: true,
    recoveryAvailable: false,
    lastSuccessfulBackupAt: null,
    restoreRevision: 0,
    createBackup: jest.fn(),
    chooseRestore: jest.fn(),
    reviewRecovery: jest.fn(),
    confirmRestore: jest.fn(),
    cancelRestore: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  mockState = makeBaseState();
  mockBackupState = makeBackupState();
});

describe('Track 3: Profile compaction, energy-focus removal, and disclosure unmount guards', () => {
  test('UI-06 A + UI-07 A* + UI-08 B: Profile shows essentials, 3 closed groups, direct Health & Glossary, and hides Energy focus', () => {
    render(<ProfileScreen />);

    // Always visible above the 3 groups: guidance, stable support form, 5 core essentials.
    expect(screen.getByTestId('training-guidance-safety-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('health-training-support-mock')).toBeOnTheScreen();
    expect(screen.getByText('1 · OBJECTIVE')).toBeOnTheScreen();
    expect(screen.getByText('2 · TRAINING AGE')).toBeOnTheScreen();
    expect(screen.getByText('3 · TRAINING DAYS PER WEEK')).toBeOnTheScreen();
    expect(screen.getByText('5 · SESSION DURATION CAP (MIN)')).toBeOnTheScreen();
    expect(screen.getByText('EQUIPMENT INVENTORY')).toBeOnTheScreen();
    expect(screen.getByLabelText('Customize equipment').props.accessibilityState).toMatchObject({ expanded: false });

    // Energy focus hidden from Profile (UI-06 A).
    expect(screen.queryByLabelText('Energy system focus (optional)')).toBeNull();
    expect(screen.queryByTestId('profile-energy-system')).toBeNull();

    // 3 closed groups by default.
    expect(screen.getByLabelText('Training').props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getByLabelText('Display').props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getByLabelText('History and data').props.accessibilityState).toMatchObject({ expanded: false });

    // Secondary sections are hidden while groups are closed.
    expect(screen.queryByTestId('focus-goals-panel')).toBeNull();
    expect(screen.queryByTestId('sport-panel')).toBeNull();
    expect(screen.queryByTestId('existing-activities-section')).toBeNull();
    expect(screen.queryByText('SESSION MODE')).toBeNull();
    expect(screen.queryByLabelText('Historical injuries, one per line')).toBeNull();
    expect(screen.queryByTestId('backup-transfer-section')).toBeNull();

    // Direct 1-tap Health data, Glossary, and 7-tap Build footer stay outside the 3 groups.
    expect(screen.getByLabelText('Heart rate and sleep data (optional)').props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getByLabelText('Open terminology glossary')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Build /)).toBeOnTheScreen();

    // Effective effort ceiling stays visible in Training summary while closed.
    expect(screen.getByTestId('profile-effective-effort-ceiling')).toHaveTextContent(/Effort ceiling 8\.5/);
  });

  test('UI-06 A: Onboarding review omits Energy focus line while keeping Step 8 limits', () => {
    render(<OnboardingScreen />);
    for (let i = 0; i < 12; i += 1) {
      if (screen.queryByText('ANY TRAINING NOTES TO RECORD?') !== null) break;
      fireEvent.press(screen.getByLabelText('Next'));
    }
    expect(screen.getByText('ANY TRAINING NOTES TO RECORD?')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('No, nothing to note'));
    fireEvent.press(screen.getByLabelText('Next'));
    expect(screen.getByTestId('onboarding-coach-defaults')).toBeOnTheScreen();
    expect(screen.queryByText(/Energy focus:/)).toBeNull();
  });

  test('UI-07 A*: Equipment section honestly indicates custom and specialist equipment while collapsed', () => {
    mockState = makeBaseState({
      profile: {
        ...makeBaseState().profile,
        equipment_inventory: ['barbell', 'dumbbells', 'boards'],
      },
    });
    render(<ProfileScreen />);

    const summary = screen.getByTestId('profile-equipment-summary');
    expect(summary).toHaveTextContent(/Custom equipment/i);
    expect(summary).toHaveTextContent(/boards/i);
    expect(screen.queryByLabelText('Specialist equipment boards, owned')).toBeNull();

    fireEvent.press(screen.getByLabelText('Customize equipment'));
    expect(screen.getByLabelText('Specialist equipment boards, owned')).toBeOnTheScreen();
  });

  test('UI-07 A*: Closing Training protects an unsaved FocusGoalsPanel goal draft', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-goal-add'));
    fireEvent.changeText(screen.getByLabelText('The specific outcome you want'), 'Squat 140 kg');

    // Attempt to collapse Training while draft is dirty -> stays open with discard prompt.
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Squat 140 kg');

    // Keep editing dismisses the prompt and preserves the draft.
    fireEvent.press(screen.getByTestId('profile-training-keep-editing'));
    expect(screen.queryByTestId('profile-training-discard-prompt')).toBeNull();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Squat 140 kg');

    // Retry close -> Discard and close collapses Training cleanly.
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-training-discard-close'));
    expect(screen.queryByTestId('focus-goals-panel')).toBeNull();
    expect(screen.getByLabelText('Training').props.accessibilityState).toMatchObject({ expanded: false });
  });

  test('UI-07 A*: Closing Training protects an unsaved SportPanel draft', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-sport-edit'));
    fireEvent.press(screen.getByLabelText(/Running/i));

    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
    expect(screen.getByTestId('profile-sport-save')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('profile-training-discard-close'));
    expect(screen.queryByTestId('sport-panel')).toBeNull();
  });

  test('UI-07 A*: Closing Training protects an unsaved WarmupPresetsPanel draft', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('warmup-presets-panel').findByProps({ accessibilityRole: 'button' }));
    fireEvent.press(screen.getByTestId('warmup-preset-new'));
    fireEvent.changeText(screen.getByTestId('warmup-preset-name-input'), 'Lower prep');

    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
    expect(screen.getByTestId('warmup-preset-name-input').props.value).toBe('Lower prep');

    fireEvent.press(screen.getByTestId('profile-training-discard-close'));
    expect(screen.queryByTestId('warmup-presets-panel')).toBeNull();
  });

  test('UI-07 A*: Closing Training commits pending 1RM and band ladder text edits before unmount', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
    fireEvent.changeText(screen.getByLabelText('SQUAT one rep max in kilograms, type to set'), '125');
    fireEvent.changeText(screen.getByLabelText('Band level 1 label'), 'Green light');

    fireEvent.press(screen.getByLabelText('Training'));
    expect(mockState.saveOneRepMax).toHaveBeenCalledWith(1, 125);
    expect(mockState.saveBandLevel).toHaveBeenCalledWith(1, 'Green light');
  });

  test('UI-07 A*: Closing History and data commits pending bodyweight text before unmount', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));
    fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '81.5');

    fireEvent.press(screen.getByLabelText('History and data'));
    expect(mockState.saveBodyweight).toHaveBeenCalledWith('2026-12-12', 81.5);
  });

  test('UI-07 A*: Active backup or restore preview keeps History and data open and blocks collapse', () => {
    mockBackupState = makeBackupState({
      status: 'working',
      message: 'Encrypting backup…',
    });
    const view = render(<ProfileScreen />);

    // Auto-opened when backup is working.
    expect(screen.getByTestId('backup-working-indicator')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('History and data'));
    expect(screen.getByTestId('profile-history-backup-busy-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('backup-working-indicator')).toBeOnTheScreen();

    // Pending restore preview also blocks collapse.
    mockBackupState = makeBackupState({
      status: 'idle',
      preview: {
        createdAt: '2026-12-12T00:00:00Z',
        databaseCount: 1,
        totalBytes: 2_097_152,
        athleteNames: ['Default Athlete'],
        source: 'backup_file',
      },
    });
    view.rerender(<ProfileScreen />);
    expect(screen.getByTestId('restore-preview')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('History and data'));
    expect(screen.getByTestId('profile-history-backup-busy-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('restore-preview')).toBeOnTheScreen();
  });

  test('UI-07 A*: Switching athletes resets open disclosures cleanly', () => {
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByLabelText('Display'));
    expect(screen.getByTestId('focus-goals-panel')).toBeOnTheScreen();
    expect(screen.getByText('SESSION MODE')).toBeOnTheScreen();

    mockState = makeBaseState({ activeAthleteId: 'ath-2' });
    view.rerender(<ProfileScreen />);

    expect(screen.queryByTestId('focus-goals-panel')).toBeNull();
    expect(screen.queryByText('SESSION MODE')).toBeNull();
    expect(screen.getByLabelText('Training').props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getByLabelText('Display').props.accessibilityState).toMatchObject({ expanded: false });
  });

  test('WarmupPresetsPanel: untouched editor closes quietly, while pending item set/per-side edits mark Training dirty', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('warmup-presets-panel').findByProps({ accessibilityRole: 'button' }));
    fireEvent.press(screen.getByTestId('warmup-preset-new'));

    // Untouched editor closes Training without prompt.
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.queryByTestId('profile-training-discard-prompt')).toBeNull();
    expect(screen.getByLabelText('Training').props.accessibilityState).toMatchObject({ expanded: false });

    // Changing pending item per-side before Add Item marks Training dirty.
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('warmup-presets-panel').findByProps({ accessibilityRole: 'button' }));
    fireEvent.press(screen.getByTestId('warmup-preset-new'));
    fireEvent.press(screen.getByTestId('warmup-item-perside'));
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();

    // Reverting per-side returns to clean; incrementing sets marks dirty again.
    fireEvent.press(screen.getByTestId('profile-training-keep-editing'));
    fireEvent.press(screen.getByTestId('warmup-item-perside'));
    fireEvent.press(within(screen.getByTestId('warmup-item-sets')).getByLabelText(/^Increase /));
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
  });

  test('Opening Existing Activities prompts before discarding an unsaved Training draft', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-goal-add'));
    fireEvent.changeText(screen.getByLabelText('The specific outcome you want'), 'Bench 100 kg');

    fireEvent.press(screen.getByLabelText('Open your existing activities'));
    expect(screen.getByTestId('profile-activities-discard-prompt')).toBeOnTheScreen();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Bench 100 kg');

    fireEvent.press(screen.getByTestId('profile-activities-keep-editing'));
    expect(screen.queryByTestId('profile-activities-discard-prompt')).toBeNull();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Bench 100 kg');

    fireEvent.press(screen.getByLabelText('Open your existing activities'));
    fireEvent.press(screen.getByTestId('profile-activities-discard-continue'));
    expect(screen.queryByTestId('focus-goals-panel')).toBeNull();
  });

  test('Saved-profile switch flushes pending band drafts and guards unsaved Training drafts', () => {
    mockState = makeBaseState({
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
        { slotId: 2, name: 'Travel', isActive: false },
      ],
    });
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.changeText(screen.getByLabelText('Band level 1 label'), 'Heavy blue');
    fireEvent.press(screen.getByLabelText('History and data'));
    fireEvent.press(screen.getByLabelText('Saved profile: Travel'));
    fireEvent.press(screen.getByLabelText('Confirm switch to Travel'));

    expect(mockState.saveBandLevel).toHaveBeenCalledWith(1, 'Heavy blue');
    expect(mockState.switchProfile).toHaveBeenCalledWith(2);

    // Now test dirty Training draft guard on saved-profile switch.
    view.unmount();
    mockState = makeBaseState({
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
        { slotId: 2, name: 'Travel', isActive: false },
      ],
    });
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-goal-add'));
    fireEvent.changeText(screen.getByLabelText('The specific outcome you want'), 'Pull-up 10 reps');
    fireEvent.press(screen.getByLabelText('History and data'));
    fireEvent.press(screen.getByLabelText('Saved profile: Travel'));
    fireEvent.press(screen.getByLabelText('Confirm switch to Travel'));

    expect(mockState.switchProfile).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile-switch-discard-prompt')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('profile-switch-keep-editing'));
    expect(mockState.switchProfile).not.toHaveBeenCalled();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Pull-up 10 reps');

    fireEvent.press(screen.getByLabelText('Saved profile: Travel'));
    fireEvent.press(screen.getByLabelText('Confirm switch to Travel'));
    fireEvent.press(screen.getByTestId('profile-switch-discard-confirm'));
    expect(mockState.switchProfile).toHaveBeenCalledWith(2);
  });

  test('Coach Mode athlete switch prompts before discarding a dirty Training draft and preserves pending commits', async () => {
    mockState = makeBaseState({ advancedToolsUnlocked: true });
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-goal-add'));
    fireEvent.changeText(screen.getByLabelText('The specific outcome you want'), 'Deadlift 180 kg');
    fireEvent.press(screen.getByLabelText('One-rep maxes (optional)'));
    fireEvent.changeText(screen.getByLabelText('SQUAT one rep max in kilograms, type to set'), '135');
    fireEvent.changeText(screen.getByLabelText('Band level 1 label'), 'Purple band');
    fireEvent.press(screen.getByLabelText('History and data'));
    fireEvent.changeText(screen.getByLabelText('Bodyweight today in kilograms'), '82.5');
    fireEvent.press(screen.getByLabelText(/^Coach mode, 2 athletes/));

    fireEvent.press(screen.getByLabelText('Athlete Second Athlete, tap to switch'));
    expect(mockState.switchAthlete).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile-athlete-switch-discard-prompt')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('profile-athlete-switch-keep-editing'));
    expect(mockState.switchAthlete).not.toHaveBeenCalled();
    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Deadlift 180 kg');

    fireEvent.press(screen.getByLabelText('Athlete Second Athlete, tap to switch'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('profile-athlete-switch-discard-confirm'));
    });
    expect(mockState.saveOneRepMax).toHaveBeenCalledWith(1, 135);
    expect(mockState.saveBandLevel).toHaveBeenCalledWith(1, 'Purple band');
    expect(mockState.saveBodyweight).toHaveBeenCalledWith('2026-12-12', 82.5);
    expect(mockState.switchAthlete).toHaveBeenCalledWith('ath-2');
  });

  test('Destructive action wrapper keeps functional grouping without added visual border or margin styling', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));
    const wrapper = screen.getByTestId('profile-destructive-actions');
    const flat = StyleSheet.flatten(wrapper.props.style) ?? {};
    expect(flat.borderTopWidth).toBeUndefined();
    expect(flat.marginTop).toBeUndefined();
  });

  test('WarmupPresetsPanel: selecting a pending Library movement marks Training dirty even when dose fields match baseline', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('warmup-presets-panel').findByProps({ accessibilityRole: 'button' }));
    fireEvent.press(screen.getByTestId('warmup-preset-new'));
    fireEvent.press(screen.getByTestId('warmup-tab-library'));
    fireEvent.press(screen.getByTestId('warmup-source-movement-1'));
    // Match the initial raise.easy_movement baseline dose (1 set, time, 240s, perSide=false)
    // so only the selected source/movement differs from baseline.
    fireEvent.press(screen.getByTestId('warmup-dose-seconds'));
    const incAmount = within(screen.getByTestId('warmup-item-amount')).getByLabelText(/^Increase /);
    for (let i = 0; i < 22; i += 1) {
      fireEvent.press(incAmount);
    }
    expect(within(screen.getByTestId('warmup-item-amount')).getByText('240')).toBeOnTheScreen();

    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
  });

  test('History and data multiline notes inputs rely on accessible hint text without redundant placeholder subviews', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('History and data'));
    const injuries = screen.getByLabelText('Historical injuries, one per line');
    const mobility = screen.getByLabelText('Mobility limitations, one per line');
    expect(injuries.props.placeholder).toBeUndefined();
    expect(mobility.props.placeholder).toBeUndefined();
    expect(screen.getByText('Example — knee: old MCL strain 2024. Saved as you type.')).toBeOnTheScreen();
    expect(screen.getByText('Example — ankle: limited dorsiflexion. Saved as you type.')).toBeOnTheScreen();
  });

  test('Same-athlete database restore invalidates buffered band-label drafts instead of overwriting restored rows', () => {
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.changeText(screen.getByLabelText('Band level 1 label'), 'Pre-restore draft');

    // Simulate backup restore closing the database and reopening with the same athlete/slot IDs.
    mockState = makeBaseState({ status: 'booting', bandLadder: [] });
    view.rerender(<ProfileScreen />);
    mockState = makeBaseState({
      status: 'ready',
      athleteContextRevision: 2,
      bandLadder: [{ level: 1, label: 'Restored band' }],
    });
    view.rerender(<ProfileScreen />);

    // Closing Training must NOT flush the stale pre-restore draft over the restored row.
    fireEvent.press(screen.getByLabelText('Training'));
    expect(mockState.saveBandLevel).not.toHaveBeenCalled();
  });

  test('Same-athlete database restore invalidates pending saved-profile switch prompts and stale Sport drafts', () => {
    mockState = makeBaseState({
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
        { slotId: 2, name: 'Travel', isActive: false },
      ],
    });
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-sport-edit'));
    fireEvent.press(screen.getByLabelText(/Running/i));
    fireEvent.press(screen.getByLabelText('History and data'));
    fireEvent.press(screen.getByLabelText('Saved profile: Travel'));
    fireEvent.press(screen.getByLabelText('Confirm switch to Travel'));
    expect(screen.getByTestId('profile-switch-discard-prompt')).toBeOnTheScreen();

    // Simulate committed same-athlete database restore reusing athlete ID and active slot ID.
    mockState = makeBaseState({
      status: 'booting',
      profileSlots: [],
      athleteContextRevision: 2,
    });
    mockBackupState = makeBackupState({ status: 'working', restoreRevision: 0 });
    view.rerender(<ProfileScreen />);
    mockState = makeBaseState({
      status: 'ready',
      athleteContextRevision: 2,
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
        { slotId: 2, name: 'Travel', isActive: false },
      ],
    });
    mockBackupState = makeBackupState({ status: 'success', restoreRevision: 1 });
    view.rerender(<ProfileScreen />);

    // Stale discard-only switch prompt and dirty Sport editor must both be cleared.
    expect(screen.queryByTestId('profile-switch-discard-prompt')).toBeNull();
    expect(screen.queryByLabelText('Confirm switch to Travel')).toBeNull();
    expect(screen.queryByTestId('profile-sport-save')).toBeNull();
  });

  test('Snapshot-only backup or failed-before-swap restore preserves unsaved Focus Goal and Sport drafts', () => {
    mockState = makeBaseState({
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
      ],
    });
    const view = render(<ProfileScreen />);
    fireEvent.press(screen.getByLabelText('Training'));
    fireEvent.press(screen.getByTestId('profile-goal-add'));
    fireEvent.changeText(screen.getByLabelText('The specific outcome you want'), 'Pull-up 10 reps');
    fireEvent.press(screen.getByTestId('profile-sport-edit'));
    fireEvent.press(screen.getByLabelText(/Running/i));
    fireEvent.press(screen.getByLabelText('History and data'));

    // Simulate backup export (or restore failing before DB swap): database closes and
    // athleteContextRevision advances, while restoreRevision stays at 0.
    mockState = makeBaseState({
      status: 'booting',
      profileSlots: [],
      focus: null,
      goals: [],
      sport: null,
      athleteContextRevision: 2,
    });
    mockBackupState = makeBackupState({ status: 'working', restoreRevision: 0 });
    view.rerender(<ProfileScreen />);

    // Simulate intermediate rehydration commit where boot() publishes status: 'ready'
    // before refreshProfileSlots() repopulates profileSlots (useStore.ts:4518 vs 4541).
    mockState = makeBaseState({
      status: 'ready',
      profileSlots: [],
      athleteContextRevision: 2,
    });
    mockBackupState = makeBackupState({ status: 'idle', restoreRevision: 0 });
    view.rerender(<ProfileScreen />);

    // Original database finishes refreshProfileSlots() without replacement.
    mockState = makeBaseState({
      status: 'ready',
      athleteContextRevision: 2,
      profileSlots: [
        { slotId: 1, name: 'Main', isActive: true },
      ],
    });
    mockBackupState = makeBackupState({ status: 'idle', restoreRevision: 0 });
    view.rerender(<ProfileScreen />);

    expect(screen.getByLabelText('The specific outcome you want').props.value).toBe('Pull-up 10 reps');
    expect(screen.getByTestId('profile-sport-save')).toBeOnTheScreen();

    // Closing Training still recognizes the preserved dirty drafts and asks before discarding.
    fireEvent.press(screen.getByLabelText('Training'));
    expect(screen.getByTestId('profile-training-discard-prompt')).toBeOnTheScreen();
  });
});
