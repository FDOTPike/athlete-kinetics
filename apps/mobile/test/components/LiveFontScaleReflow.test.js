/**
 * LiveFontScaleReflow.test.js — WO-UI-POLISH-02 (#409):
 * Live OS font-scale transitions (1.0x <-> 1.5x <-> 2.0x) and Welcome
 * large-text footer separation on small phones (360 x 640 dp).
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { measureShellLayout } from '../measureShellLayout';

const mockDimListeners = new Set();
let mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };

function setLiveFontScale(fontScale) {
  mockWindow = { ...mockWindow, fontScale };
  for (const listener of mockDimListeners) listener(mockWindow);
}

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => {
    const react = require('react');
    const [, setState] = react.useState(mockWindow);
    react.useEffect(() => {
      mockDimListeners.add(setState);
      return () => { mockDimListeners.delete(setState); };
    }, []);
    return mockWindow;
  },
}));

let mockStoreState;
jest.mock('../../src/state/useStore', () => ({
  localToday: () => '2026-12-18',
  palette: {
    bg: '#0A0A09', surface: '#141412', line: '#262623',
    text: '#F7F6F3', dim: '#A9A7A0', faint: '#828078',
    chalk: '#EFC94C', green: '#2EE6A8', amber: '#FFB454', red: '#FF5D5D',
  },
  useStore: (selector) => selector(mockStoreState),
}));

jest.mock('../../src/navigation/navigation', () => ({
  useSubViewBack: () => undefined,
  useNavigation: () => ({ tab: 'today', setTab: jest.fn() }),
  NavigationProvider: ({ children }) => children,
}));

const ProgramSetupScreen = require('../../src/screens/ProgramSetupScreen').default;
const OnboardingScreen = require('../../src/screens/OnboardingScreen').default;
const { PrimaryButton } = require('../../src/components/ui/PrimaryButton');
const { SecondaryButton } = require('../../src/components/ui/SecondaryButton');
const { QuietAction } = require('../../src/components/ui/QuietAction');
const { theme } = require('../../src/theme/theme');

const ROOT = join(__dirname, '..', '..', '..', '..');

const preview = {
  objective: 'strength',
  startDate: '2026-12-18',
  requestedReviewDate: null,
  plannedEndDate: '2027-01-15',
  plannedBlockCount: 3,
  schemaType: 'LINEAR',
  days: [{ dayIndex: 1, focus: 'full' }],
  plan: {
    objective: 'strength',
    start_date: '2026-12-18',
    weeks: 4,
    schemaType: 'LINEAR',
    macroBlockIndex: 1,
    macroPhase: 'gpp',
    peakShifted: false,
    sessions: [],
    warnings: [],
    recovery: false,
    autopilotAdjusted: [],
  },
};

function makeProgramState() {
  return {
    status: 'ready',
    today: '2026-12-18',
    error: null,
    program: null,
    sport: null,
    block: null,
    movements: [],
    niggles: [],
    activePriorExperienceMovementIds: [],
    movementAvailabilityRevision: 0,
    routineTemplates: [],
    profile: {
      objective: 'strength',
      training_age: 'intermediate',
      weekly_frequency: 3,
      equipment_inventory: ['barbell', 'squat_rack', 'bench', 'dumbbells'],
      base_rpe_cap: 8.5,
      session_duration_cap_min: 45,
      max_sessions_per_day: 1,
      injury_flags: [],
      mobility_limits: [],
    },
    previewTrainingProgram: jest.fn(() => preview),
    createTrainingProgram: jest.fn(),
    updateProgramPreferences: jest.fn(),
    getMovementAvailabilityVerdicts: jest.fn(() => []),
    confirmMovementPriorExperience: jest.fn(),
  };
}

function makeOnboardingState() {
  return {
    status: 'ready',
    today: '2026-12-18',
    error: null,
    movements: [],
    athletes: [{ id: 'default', name: 'Athlete 1' }],
    activeAthleteId: 'default',
    completeOnboarding: jest.fn(),
    beginOnboardingDraft: () => ({ athleteId: 'default', contextRevision: 0 }),
    loadDemoAthlete: jest.fn(() => 'loaded'),
    getMovementAvailabilityVerdicts: jest.fn(() => []),
  };
}

beforeEach(() => {
  mockDimListeners.clear();
  mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };
});

describe('WO-UI-POLISH-02: Android native live fontScale layout invalidation contract', () => {
  test('AndroidManifest handles fontScale configChanges on MainActivity', () => {
    const manifest = readFileSync(
      join(ROOT, 'apps/mobile/android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    const mainActivityTag = manifest.match(/<activity\s[^>]*android:name="\.MainActivity"[^>]*>/)?.[0] ?? '';
    expect(mainActivityTag).toMatch(/android:configChanges="[^"]*\bfontScale\b[^"]*"/);
  });

  test('MainApplication enables RN Fabric enableFontScaleChangesUpdatingLayout and disables stale Android TextLayoutManager cache', () => {
    const mainApp = readFileSync(
      join(ROOT, 'apps/mobile/android/app/src/main/java/com/athletekinetics/MainApplication.kt'),
      'utf8',
    );
    expect(mainApp).toContain('enableFontScaleChangesUpdatingLayout');
    expect(mainApp).toMatch(/override\s+fun\s+enableFontScaleChangesUpdatingLayout\(\)\s*:\s*Boolean\s*=\s*true/);
    expect(mainApp).toMatch(/override\s+fun\s+disableTextLayoutManagerCacheAndroid\(\)\s*:\s*Boolean\s*=\s*true/);
  });

  test('MainActivity emits JS dimensions before scheduling Fabric root re-measure and guards JS queue initialization', () => {
    const mainActivity = readFileSync(
      join(ROOT, 'apps/mobile/android/app/src/main/java/com/athletekinetics/MainActivity.kt'),
      'utf8',
    );
    const checkSyncOrder = (source) => {
      const start = source.indexOf('private fun syncLiveFontScale');
      if (start === -1) return { ok: false, reason: 'missing syncLiveFontScale' };
      const nextHelper = source.indexOf('\n  private fun ', start + 1);
      const syncBody = nextHelper === -1 ? source.slice(start) : source.slice(start, nextHelper);
      const emitIdx = syncBody.indexOf('emitLiveFontScaleDimensions(');
      const runnableIdx = syncBody.indexOf('Runnable {');
      const relayoutIdx = syncBody.indexOf('forceRelayoutReactRoots(', runnableIdx);
      const queueGuardOk = /getJSMessageQueueThread\(\)\s*!=\s*null/.test(syncBody);
      return {
        ok: emitIdx !== -1 && runnableIdx !== -1 && relayoutIdx > emitIdx && relayoutIdx > runnableIdx && queueGuardOk,
        syncBody,
      };
    };

    expect(mainActivity).toContain('override fun onConfigurationChanged');
    expect(mainActivity).toContain('fontScale');
    expect(mainActivity).toContain('DisplayMetricsHolder.initDisplayMetrics');
    expect(mainActivity).toContain('NativeDeviceInfoSpec.NAME');
    expect(mainActivity).toContain('forceLayout');
    expect(mainActivity).toContain('runOnJSQueueThread');

    const live = checkSyncOrder(mainActivity);
    expect(live.ok).toBe(true);

    // Deletion falsifier: deleting the scheduled forceRelayoutReactRoots call inside
    // syncLiveFontScale must fail even though the helper declaration still exists below.
    const withoutCall = mainActivity.replace(
      live.syncBody,
      live.syncBody.replace(/forceRelayoutReactRoots\([^)]*\)/g, '// removed'),
    );
    expect(checkSyncOrder(withoutCall).ok).toBe(false);
  });
});

describe('WO-UI-POLISH-02: shared button primitives reflow cleanly at large font scales', () => {
  test('PrimaryButton stretches fullWidth labels with vertical padding and centered text', () => {
    render(<PrimaryButton label="Create program" fullWidth onPress={() => {}} />);
    const btn = screen.getByRole('button', { name: 'Create program' });
    const label = screen.getByText('Create program');
    const btnStyle = StyleSheet.flatten(btn.props.style);
    const labelStyle = StyleSheet.flatten(label.props.style);
    expect(btnStyle.paddingVertical).toBeGreaterThanOrEqual(theme.space[2]);
    expect(labelStyle.alignSelf).toBe('stretch');
    expect(labelStyle.textAlign).toBe('center');
  });

  test('SecondaryButton and QuietAction carry vertical padding and centered flexible labels', () => {
    render(
      <>
        <SecondaryButton label="Cancel" fullWidth onPress={() => {}} />
        <QuietAction label="Just exploring? Load the demo athlete →" onPress={() => {}} />
      </>,
    );
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const quietBtn = screen.getByRole('button', { name: 'Just exploring? Load the demo athlete →' });
    const quietLabel = screen.getByText('Just exploring? Load the demo athlete →');
    expect(StyleSheet.flatten(cancelBtn.props.style).paddingVertical).toBeGreaterThanOrEqual(theme.space[2]);
    expect(StyleSheet.flatten(quietBtn.props.style).paddingVertical).toBeGreaterThanOrEqual(theme.space[2]);
    expect(StyleSheet.flatten(quietLabel.props.style).textAlign).toBe('center');
    expect(StyleSheet.flatten(quietLabel.props.style).flexShrink).toBe(1);
  });
});

describe('WO-UI-POLISH-02: ProgramSetupScreen live fontScale transitions (1.0 <-> 1.5 <-> 2.0)', () => {
  test('responds live to 1.0 -> 1.5 -> 1.0 and 1.0 -> 2.0 while preserving unsaved draft state and full-width button labels', () => {
    mockStoreState = makeProgramState();
    render(<ProgramSetupScreen onCancel={() => {}} />);

    // Open fine-tuning and switch horizon to Date + type a draft review date.
    fireEvent.press(screen.getByLabelText('Fine-tune your program (optional)'));
    fireEvent.press(screen.getByText('Date'));
    const dateInput = screen.getByPlaceholderText('YYYY-MM-DD');
    fireEvent.changeText(dateInput, '2027-03-01');

    const actions = screen.getByTestId('program-setup-actions');
    const baseActionsPadding = StyleSheet.flatten(actions.props.style).paddingVertical;
    expect(baseActionsPadding).toBe(theme.space[3]);

    // Live transition 1.0 -> 1.5
    act(() => { setLiveFontScale(1.5); });
    expect(screen.getByDisplayValue('2027-03-01')).toBeOnTheScreen();

    const actions15 = screen.getByTestId('program-setup-actions');
    const pad15 = StyleSheet.flatten(actions15.props.style).paddingVertical;
    expect(pad15).toBeLessThan(baseActionsPadding);

    // Measure Create program & Cancel at 360 dp with Android 1.5x measured label sizes.
    const createSize15 = { width: 151, height: 24 };
    const cancelSize15 = { width: 70, height: 24 };
    const layout15 = measureShellLayout(actions15, { width: 360 }, {
      'Create program': createSize15,
      Cancel: cancelSize15,
    });
    expect(layout15['Create program'].width).toBeGreaterThan(createSize15.width);
    expect(layout15['Create program'].height).toBeGreaterThanOrEqual(createSize15.height);
    expect(layout15.Cancel.width).toBeGreaterThan(cancelSize15.width);
    expect(within(actions15).getByText('Create program')).toHaveStyle({ textAlign: 'center' });

    // Live transition 1.5 -> 1.0 restores default action bar density without stale 1.5x padding.
    act(() => { setLiveFontScale(1.0); });
    expect(screen.getByDisplayValue('2027-03-01')).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByTestId('program-setup-actions').props.style).paddingVertical)
      .toBe(baseActionsPadding);

    // Live transition 1.0 -> 2.0 keeps Create program & Cancel unclipped and preserves draft.
    act(() => { setLiveFontScale(2.0); });
    expect(screen.getByDisplayValue('2027-03-01')).toBeOnTheScreen();
    const actions20 = screen.getByTestId('program-setup-actions');
    const createSize20 = { width: 204, height: 34 };
    const cancelSize20 = { width: 96, height: 34 };
    const layout20 = measureShellLayout(actions20, { width: 360 }, {
      'Create program': createSize20,
      Cancel: cancelSize20,
    });
    expect(layout20['Create program'].width).toBeGreaterThan(createSize20.width);
    expect(layout20['Create program'].height).toBeGreaterThanOrEqual(createSize20.height);
    expect(layout20.Cancel.width).toBeGreaterThan(cancelSize20.width);
    expect(layout20.Cancel.height).toBeGreaterThanOrEqual(cancelSize20.height);
  });
});

describe('WO-UI-POLISH-02: OnboardingScreen Welcome live fontScale & footer separation', () => {
  test('Welcome compacts vertical chrome at 1.5x and 2.0x, wraps footer cleanly, and preserves typed name across 1.0 -> 1.5 -> 1.0 -> 2.0', () => {
    mockStoreState = makeOnboardingState();
    render(<OnboardingScreen />);

    const nameInput = screen.getByLabelText('Your name');
    fireEvent.changeText(nameInput, 'Alex');

    const header10 = StyleSheet.flatten(screen.getByTestId('onboarding-progress').props.style);
    const footerRow10 = StyleSheet.flatten(screen.getByTestId('onboarding-footer-row').props.style);
    expect(footerRow10.flexWrap).toBe('wrap');
    expect(StyleSheet.flatten(screen.getByTestId('onboarding-footer-container').props.style).backgroundColor)
      .toBe(theme.color.ink0);

    // Live transition 1.0 -> 1.5: Welcome spacing tightens so demo link clears the footer on 360x640 dp,
    // while base heading fontSize never shrinks as system text size grows.
    const headingFontSize10 = StyleSheet.flatten(screen.getByText(/YOUR COACH\./).props.style).fontSize;
    act(() => { setLiveFontScale(1.5); });
    expect(screen.getByDisplayValue('Alex')).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByText(/YOUR COACH\./).props.style).fontSize)
      .toBeGreaterThanOrEqual(headingFontSize10);
    const header15 = StyleSheet.flatten(screen.getByTestId('onboarding-progress').props.style);
    expect(header15.paddingVertical).toBeLessThan(header10.paddingVertical);

    const welcomeBody15 = StyleSheet.flatten(
      screen.getByTestId('onboarding-scroll-view').props.contentContainerStyle,
    );
    expect(welcomeBody15.paddingBottom).toBeGreaterThanOrEqual(theme.space[5]);

    const demoBtn = screen.getByLabelText('Skip the questionnaire and load the demo athlete');
    const demoStyle = StyleSheet.flatten(demoBtn.props.style);
    expect(demoStyle.paddingVertical).toBeGreaterThanOrEqual(theme.space[2]);

    // Live transition 1.5 -> 1.0 restores default vertical spacing.
    act(() => { setLiveFontScale(1.0); });
    expect(screen.getByDisplayValue('Alex')).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByTestId('onboarding-progress').props.style).paddingVertical)
      .toBe(header10.paddingVertical);

    // Live transition 1.0 -> 2.0 keeps footer wrapping and name preserved.
    act(() => { setLiveFontScale(2.0); });
    expect(screen.getByDisplayValue('Alex')).toBeOnTheScreen();
    const footer20 = StyleSheet.flatten(screen.getByTestId('onboarding-footer-row').props.style);
    expect(footer20.flexWrap).toBe('wrap');
    expect(StyleSheet.flatten(screen.getByTestId('onboarding-progress').props.style).paddingVertical)
      .toBeLessThan(header10.paddingVertical);
  });
});
