/**
 * App.tsx — shell: status bar, safe area, custom tab bar with deterministic back navigation.
 *
 * Zero navigation library: five tabs, NavigationProvider stack, 64pt tab targets.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { tryCreateBiometricsBridge } from '@ak/biometrics';
import { palette, useStore } from './state/useStore';
import { tryCreateDeviceEmbedder } from './inference/deviceEmbedder';
import { tryCreateDeviceSafetyReader } from './inference/deviceSafetyReader';
import { NavigationProvider, useNavigation, useSubViewBack, type Tab } from './navigation/navigation';
import TodayScreen from './screens/TodayScreen';
import ReadinessScreen from './screens/ReadinessScreen';
import SessionScreen from './screens/SessionScreen';
import ProgressScreen from './screens/ProgressScreen';
import ProgramSetupScreen from './screens/ProgramSetupScreen';
import BlockScreen from './screens/BlockScreen';
import LibraryScreen from './screens/LibraryScreen';
import ProfileScreen from './screens/ProfileScreen';
import OnboardingScreen from './screens/OnboardingScreen';
import { statusBarPaddingTop } from './layout/statusBarPadding';
import { theme } from './theme/theme';
import { useBackupStore } from './state/backupStore';
import { bootAfterSafeRecovery } from './state/backupStartup';
import { authorizeAthleteDataBoot } from './state/dataMaintenanceLock';
import { startDeviceBackupExclusion } from './state/deviceBackupPolicy';
import { nativeSmokeRequested, runNativeSmoke } from './diagnostics/nativeSmoke';
import { QuietAction } from './components/ui';
import { shellKeyboardAvoidance, useKeyboardShown } from './components/KeyboardAwareScrollView';

/**
 * W4: exactly THREE primary destinations. PLAN is the coach/program-management
 * route ('coach') presented under its athlete-facing name; Progress is the
 * read-only facts surface. Readiness detail, the live session, the Library,
 * and Profile/settings keep their existing route identities and are reached
 * from the header controls, so no capability is unreachable.
 */
const PRIMARY_TABS: readonly { key: Tab; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'coach', label: 'Plan' },
  { key: 'progress', label: 'Progress' },
];

/** Root boundary: a render-time throw becomes a readable screen with the
 *  actual error message — release builds otherwise die silently. */
interface BoundaryState {
  error: Error | null;
}
class RootErrorBoundary extends React.Component<React.PropsWithChildren, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render(): React.ReactNode {
    if (this.state.error !== null) {
      return (
        <SafeAreaView style={styles.root}>
          <View style={styles.crashBox}>
            <Text style={styles.crashTitle}>APP ERROR</Text>
            <Text style={styles.crashText}>{String(this.state.error.message)}</Text>
            <Text style={styles.crashHint}>
              Screenshot this and report it. Your data is untouched.
            </Text>
          </View>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

export default function App(): React.JSX.Element {
  return (
    <RootErrorBoundary>
      <NavigationProvider>
        <AppShell />
      </NavigationProvider>
    </RootErrorBoundary>
  );
}

export function AppShell(): React.JSX.Element {
  const keyboardShown = useKeyboardShown();
  const keyboardAvoidance = shellKeyboardAvoidance(Platform.OS, keyboardShown);
  const { height: windowHeight, fontScale: _fontScale } = useWindowDimensions();
  // Android 15+ may draw under the gesture bar. Credit any space the OS
  // already withheld from the window below the reported status bar.
  const androidGestureClearance = Platform.OS === 'android' && Number(Platform.Version) >= 35 && !keyboardShown
    ? Math.max(0, theme.space[6] - Math.max(
      0, Dimensions.get('screen').height - windowHeight - (StatusBar.currentHeight ?? 0),
    ))
    : undefined;
  const programSetupPending = useStore((s) =>
    s.status === 'ready' && s.onboarded && s.block === null && s.program === null);
  // "No block and no program" is NOT only a first-run state: archiving a
  // program archives its active block too, and an existing install can hold
  // nothing but archived blocks. Program setup is therefore an invitation, not
  // a gate — without a dismissal it hides the tab bar and strands the athlete
  // away from BlockScreen, routine templates, and the ATHLETE tab with no way
  // back (ProgramSetupScreen hides its own Cancel button when no onCancel is
  // supplied). Dismissal is per-visit: it resets when the athlete really leaves
  // the state (a block or program exists, so archiving again re-offers setup)
  // or another athlete becomes active. A store reload is NOT leaving it:
  // creating an encrypted backup closes and reopens the database (ready ->
  // booting -> ready), and that must not pull the athlete off the screen they
  // were on and back into setup.
  const [setupDismissed, setSetupDismissed] = useState(false);
  const hasPlan = useStore((s) => s.status === 'ready' && (s.block !== null || s.program !== null));
  const activeAthleteId = useStore((s) => s.activeAthleteId);
  useEffect(() => {
    if (hasPlan) setSetupDismissed(false);
  }, [hasPlan]);
  useEffect(() => {
    setSetupDismissed(false);
  }, [activeAthleteId]);
  const showProgramSetup = programSetupPending && !setupDismissed;
  useSubViewBack(showProgramSetup, () => setSetupDismissed(true));
  const { tab, setTab } = useNavigation();
  const boot = useStore((s) => s.boot);
  const backupStartupSafe = useBackupStore((s) => s.startupSafe);
  const backupStartupMessage = useBackupStore((s) => s.message);
  // PR #18 review: a persistent recovery failure must not be a dead end. One
  // bounded, user-started attempt at a time reruns the same startup recovery
  // authority; athlete data stays closed unless that recovery succeeds.
  const recoveryRetryInFlight = useRef(false);
  const [recoveryRetrying, setRecoveryRetrying] = useState(false);
  const retryProtectedRecovery = (): void => {
    if (recoveryRetryInFlight.current) return;
    recoveryRetryInFlight.current = true;
    setRecoveryRetrying(true);
    void bootAfterSafeRecovery(
      () => useBackupStore.getState().initialize(), authorizeAthleteDataBoot, boot,
    ).catch(() => false).finally(() => {
      recoveryRetryInFlight.current = false;
      setRecoveryRetrying(false);
    });
  };
  const status = useStore((s) => s.status);
  const onboarded = useStore((s) => s.onboarded);
  // W4: the header SESSION control shows a live-workout marker from the same
  // persisted-session fact TodayScreen already uses — never a guess.
  const session = useStore((s) => s.session);
  // First run (or a fresh Coach Mode athlete): the questionnaire replaces the
  // tabbed app until the profile is saved once. Existing installs never see it.
  const showOnboarding = status === 'ready' && !onboarded;
  // Walk 1 (W1-10): an athlete added from the Profile tab finished
  // onboarding on ATHLETE PROFILE, because the tab under the questionnaire was
  // still Profile. Finishing onboarding opens Today, where the review says the
  // first prescription is waiting.
  const wasOnboarding = useRef(showOnboarding);
  useEffect(() => {
    if (wasOnboarding.current && !showOnboarding && status === 'ready') setTab('today');
    wasOnboarding.current = showOnboarding;
  }, [showOnboarding, status]);

  useEffect(() => {
    // iOS: keep health databases, registry and recovery files out of iCloud
    // device backup (Android: allowBackup="false"). Idempotent, never blocks;
    // the outcome is kept and a failure is logged.
    void startDeviceBackupExclusion();
    // CI-only: the macOS job launches the simulator build with -AKNativeSmoke 1.
    if (nativeSmokeRequested()) void runNativeSmoke();
    // Resolve an interrupted replace journal before any athlete database is
    // opened. A cold-start rollback therefore never races normal hydration.
    // Recovery failure keeps the normal store closed. Opening athlete data
    // after a failed rollback could turn recoverable files into a mixed state.
    void bootAfterSafeRecovery(
      () => useBackupStore.getState().initialize(), authorizeAthleteDataBoot, boot,
    ).catch(() => undefined);
    // Async, optional: wires subjective-report triage when the embedding
    // model is reachable; the app is fully functional without it.
    void tryCreateDeviceEmbedder().then((e) => {
      useStore.getState().setEmbedder(e);
    });
    void tryCreateDeviceSafetyReader().then((r) => {
      useStore.getState().setSafetyReader?.(r);
    });
    // Health data is optional by contract: Health Connect on Android, Apple
    // Health on iOS. A null bridge (service missing, permission machinery
    // broken, unsupported platform) costs nothing but telemetry.
    void tryCreateBiometricsBridge().then((bridge) => {
      void useStore.getState().connectBiometrics(bridge);
    });
    // Foreground lifecycle: date rollover + biometric ingestion. No
    // background polling — nothing for Jetsam to kill mid-write.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        useStore.getState().rolloverDay();
        void useStore.getState().syncBiometrics();
      }
    });
    return () => sub.remove();
  }, [boot]);

  if (backupStartupSafe !== true) {
    return (
      <SafeAreaView style={styles.root} testID="backup-recovery-gate">
        <View style={styles.crashBox}>
          <Text style={styles.crashTitle}>{backupStartupSafe === false ? 'RECOVERY NEEDED' : 'CHECKING DATA'}</Text>
          <Text style={styles.crashText}>{backupStartupSafe === false
            ? (backupStartupMessage ?? 'Athlete data stays closed until restore recovery succeeds.')
            : 'Checking for an interrupted restore before opening athlete data.'}</Text>
          {backupStartupSafe === false && (
            <QuietAction
              label={recoveryRetrying ? 'RETRYING PROTECTED RECOVERY' : 'RETRY PROTECTED RECOVERY'}
              accessibilityLabel="Retry protected recovery"
              testID="backup-recovery-retry"
              disabled={recoveryRetrying}
              onPress={retryProtectedRecovery}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const focusedSession = tab === 'session' && status === 'ready' && !showOnboarding && !showProgramSetup;
  const showShellChrome = !showOnboarding && !showProgramSetup && !focusedSession;
  const sessionLive = session !== null;

  // The shell root stays a SafeAreaView. `styles.root.paddingTop` only covers
  // Android (statusBarPaddingTop returns 0 off-Android), so SafeAreaView is the
  // ONLY source of the iOS notch and home-indicator insets; replacing it with a
  // plain View put the top header under the status bar and the primary tab bar
  // under the home indicator. The `shell-root` testID belongs on it directly —
  // the shell-order test walks HOST ancestors and does not require a plain View.
  return (
    <SafeAreaView style={[styles.root, androidGestureClearance === undefined ? undefined : { paddingBottom: androidGestureClearance }]} testID="shell-root">
      <StatusBar barStyle="light-content" backgroundColor={palette.bg} />
      {/* Focused header: brand + ongoing workout return when live + labelled
          Profile button. Readiness lives on Today; Library lives in Plan and
          Today. Starting a workout replaces both navigation bars. */}
      {showShellChrome && (
        <View style={styles.headerBar} accessibilityRole="toolbar" testID="shell-top-header">
          <View style={styles.headerBrandSlot}>
            <Text style={styles.headerBrand} accessibilityRole="text">pikeMethods</Text>
          </View>
          {sessionLive && (
            <Pressable
              onPress={() => setTab('session')}
              accessibilityRole="button"
              accessibilityState={{ selected: false }}
              accessibilityLabel="Open the workout — workout in progress"
              accessibilityLiveRegion="polite"
              testID="header-session"
              style={({ pressed }) => [styles.headerBtn, styles.headerLiveBtn, pressed && styles.tabBtnPressed]}
            >
              <View
                testID="header-session-live-dot"
                style={styles.liveDot}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              />
              <Text style={[styles.headerText, styles.headerTextActive]}>
                Resume workout
              </Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => setTab('athlete')}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'athlete' }}
            accessibilityLabel="Open profile and settings"
            testID="header-athlete"
            style={({ pressed }) => [styles.headerBtn, pressed && styles.tabBtnPressed]}
          >
            <Text style={[styles.headerText, tab === 'athlete' && styles.headerTextActive]}>
              Profile
            </Text>
          </Pressable>
        </View>
      )}
      <KeyboardAvoidingView
        style={styles.body}
        behavior={keyboardAvoidance.behavior}
        enabled={keyboardAvoidance.enabled}
        testID="shell-body"
      >
        {showOnboarding ? (
          <OnboardingScreen onSkipProgram={() => setSetupDismissed(true)} />
        ) : showProgramSetup ? (
          <ProgramSetupScreen onCancel={() => setSetupDismissed(true)} />
        ) : (
          <>
            {/* R2: the route marker lives INSIDE the session branch, so a test
                that finds it proves the real Session surface rendered. */}
            {tab === 'today' && (
              <TodayScreen
                onOpenSession={() => setTab('session')}
                onOpenPlan={() => setTab('coach')}
                onOpenReadiness={() => setTab('readiness')}
                onOpenLibrary={() => setTab('library')}
              />
            )}
            {tab === 'readiness' && (
              <ReadinessScreen
                onOpenSession={() => setTab('session')}
                onOpenCoach={() => setTab('coach')}
              />
            )}
            {/* PR #16 review: SessionScreen and LibraryScreenV2 read movement
                availability from the database while rendering. An athlete swap
                closes the database while status is 'booting', with this header
                still tappable, and a boot that fails leaves it closed under
                'error' — so, like Progress and Coach, both mount only once the
                database is ready. */}
            {tab === 'session' && status === 'ready' && (
              <View style={{ flex: 1 }} testID="session-screen-shown">
                <SessionScreen onReturnToToday={() => setTab('today')} onOpenPlan={() => setTab('coach')} />
              </View>
            )}
            {/* PR #13 review: ProgressScreen's loaders read the database on
                mount, and the primary tabs are live while status is 'booting'
                — so, like Coach, it mounts only once the database is ready. */}
            {tab === 'progress' && status === 'ready' && (
              <ProgressScreen onOpenPlan={() => setTab('coach')} />
            )}
            {tab === 'coach' && status === 'ready' && (
              <BlockScreen
                onSessionStarted={() => setTab('session')}
                onOpenLibrary={() => setTab('library')}
              />
            )}
            {tab === 'library' && status === 'ready' && <LibraryScreen />}
            {tab === 'athlete' && (
              <View style={{ flex: 1 }} testID="athlete-screen-shown">
                <ProfileScreen />
              </View>
            )}
          </>
        )}
      </KeyboardAvoidingView>
      {showShellChrome && (
        <View style={styles.tabBar} accessibilityRole="tablist" testID="shell-primary-tabs">
          {PRIMARY_TABS.map((t) => {
            const active = t.key === tab;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${t.label} tab`}
                testID={`tab-${t.key}`}
                style={({ pressed }) => [styles.tabBtn, pressed && styles.tabBtnPressed]}
              >
                <View style={[styles.tabIndicator, active && styles.tabIndicatorActive]} />
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: palette.bg,
    // RN's SafeAreaView only pads on iOS. Honor Android's reported inset, but
    // keep the standard minimum when an edge-to-edge runtime reports zero.
    paddingTop: statusBarPaddingTop(Platform.OS, StatusBar.currentHeight),
  },
  body: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: palette.line,
    backgroundColor: palette.bg,
  },
  headerBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space[4],
    borderBottomWidth: 1,
    borderBottomColor: palette.line,
    backgroundColor: palette.bg,
    gap: theme.space[2],
  },
  headerBrandSlot: {
    flexGrow: 1,
    minWidth: 112,
    minHeight: 48,
    justifyContent: 'center',
  },
  headerBrand: {
    color: palette.text,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.color.chalk,
    marginRight: 6,
  },
  headerBtn: {
    flexDirection: 'row',
    flexShrink: 0,
    minHeight: theme.touch.min,
    minWidth: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[2],
  },
  headerLiveBtn: {
    borderWidth: 1,
    borderColor: theme.color.chalk,
    borderRadius: theme.radius.control,
  },
  headerText: {
    color: palette.dim,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0,
    textAlign: 'center',
  },
  headerTextActive: {
    color: theme.color.chalk,
  },
  tabBtn: {
    flex: 1,
    minHeight: 60,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
    paddingVertical: 6,
    gap: 6,
  },
  tabBtnPressed: {
    opacity: 0.7,
  },
  tabText: { flexShrink: 1, color: palette.dim, fontSize: 13, fontWeight: '600', letterSpacing: 0, textAlign: 'center' },
  tabTextActive: { color: theme.color.chalk, fontWeight: '700' },
  tabIndicator: { height: 3, width: 32, backgroundColor: 'transparent' },
  tabIndicatorActive: { backgroundColor: theme.color.chalk },
  crashBox: { flex: 1, justifyContent: 'center', padding: 28, gap: 12 },
  crashTitle: { color: palette.red, fontSize: 22, fontWeight: '800', letterSpacing: 3 },
  crashText: { color: palette.text, fontSize: 15, lineHeight: 21 },
  crashHint: { color: palette.dim, fontSize: 13, lineHeight: 19 },
});
