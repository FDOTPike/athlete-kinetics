/**
 * ReadinessScreen.tsx - the READY surface.
 *
 * This is intentionally a decision surface, not a dashboard. The immediate
 * recommendation stays visible; the underlying vector and history are only
 * available through inline disclosure.
 */
import InfoTip from '../components/InfoTip';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { StateVectorRow } from '@ak/inference';
import { useStore } from '../state/useStore';
import { IS_BETA_BUILD } from '../config/features';
import { deriveTodayState, STOPPED_TODAY_TEXT } from '../state/todayState';
import { formatAthleteDate } from '../state/athleteDate';
import { biometricsCopy, providerForPlatform } from '../state/biometricsCopy';
import TrainingSupportNotice from '../components/TrainingSupportNotice';
import { theme } from '../theme/theme';
import { NO_NEXT_SESSION_TEXT, sessionFocusName } from '../state/sessionSummary';
import { HALT_TODAY_TEXT } from '../state/haltCopy';
import { HaltNextText } from '../components/HaltNextText';
import { operativeReportLine } from '../state/operativeReportLine';
import { SafetyReportView } from '../components/SafetyReportView';
import {
  PrimaryButton,
  SecondaryButton,
  ListRow,
  Disclosure,
} from '../components/ui';

export type AthleteState = 'OPTIMAL' | 'OVERREACHED' | 'RECOVERY';

/** Mirrors the LOADCTL policy bands without making this screen an engine. */
export function classifyReadiness(v: StateVectorRow): AthleteState {
  if (v.readiness_score < 40) return 'OVERREACHED';
  if (v.readiness_score >= 70) return 'OPTIMAL';
  return 'RECOVERY';
}

interface ReadinessMeta {
  label: string;
  title: string;
  recommendation: string;
  explanation: string;
}

const STATE_META: Record<AthleteState, ReadinessMeta> = {
  OPTIMAL: {
    label: 'Ready',
    title: 'Ready to train',
    recommendation: 'Follow today\'s plan at the effort it prescribes.',
    explanation: 'Your recovery signals support the planned work.',
  },
  RECOVERY: {
    label: 'Recovery focus',
    title: 'Train steadily today',
    recommendation: 'Keep the planned work controlled and leave room to recover.',
    explanation: 'Your signals support training with a conservative, steady effort.',
  },
  OVERREACHED: {
    label: 'Recovery needed',
    title: 'Make recovery the work',
    recommendation: 'Reduce training stress today and follow the adjusted plan.',
    explanation: 'Your readiness score indicates that extra recovery is the useful next step.',
  },
};

export const HALT_META: ReadinessMeta = {
  label: 'Training paused',
  title: 'Resolve today\'s safety report',
  recommendation: 'Training is paused for today. Review the report before doing more work.',
  explanation: 'A safety report set a halt for today. The Coach view keeps the related guidance visible.',
};

const format = (value: number | null, digits: number, suffix = ''): string =>
  value === null ? 'Not available' : `${value.toFixed(digits)}${suffix}`;

const formatSigned = (value: number | null, digits: number): string =>
  value === null ? 'Not available' : `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;

const formatFocus = (focus: string): string => (focus ? sessionFocusName(focus) : '');

export const readinessCoverage = (vector: StateVectorRow): string => {
  const available = [vector.hrv_z !== null, vector.sleep_efficiency_pct !== null]
    .filter(Boolean).length;
  if (available === 0) return 'No current inputs';
  return `${available} of 2 inputs`;
};

// #170: with no scored HRV or sleep input the score is the neutral default of 50
// (004_state_vector_materialize.sql). Say so instead of crediting "your signals".
// "Scored" because a first HRV reading has no baseline yet, so hrv_z stays null.
export const NEUTRAL_DEFAULT_EXPLANATION = 'No scored signals yet. Using a neutral default of 50.';

const hasNoReadinessInputs = (vector: StateVectorRow): boolean =>
  vector.hrv_z === null && vector.sleep_efficiency_pct === null;
export interface ReadinessScreenProps {
  /** Supplied by the shell so the focused action can open a live session. */
  onOpenSession?: () => void;
  /** Supplied by the shell so the focused action can take the athlete to Coach. */
  onOpenCoach?: () => void;
}

function CenteredState({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <View style={styles.center}>{children}</View>;
}

/**
 * A support hold replaces the screen, but a same-day halt must stay visible
 * above it: both can be active at once, and the halt is the stronger message.
 * Reuses the existing halt copy only.
 */
export function HeldScreenWithHalt({ lastTriage, header, children }: {
  lastTriage: ReturnType<typeof useStore.getState>['lastTriage'];
  /** Shown above everything else, halt card included (Today's Coach-mode athlete name, #177). */
  header?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  if (lastTriage === null || lastTriage.kind !== 'matched' || !lastTriage.directive.halt) {
    // No scroll container here, so the header gets the notice's own side padding.
    return <>{header !== undefined && <View style={{ paddingHorizontal: theme.space[4], paddingTop: theme.space[4] }}>{header}</View>}{children}</>;
  }
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.contentContainer}>
      {header}
      <View style={[styles.card, styles.cardActiveSpine]} testID="held-screen-halt-card">
        <View style={styles.statusBadge}>
          <Text style={styles.statusBadgeText}>{HALT_META.label.toUpperCase()}</Text>
        </View>
        <Text style={styles.title}>{HALT_META.title}</Text>
        <Text style={styles.body}>{HALT_META.recommendation}</Text>
        {/* Halt-only wording (#178): never the entry's adjustment cue. */}
        <HaltNextText style={styles.haltCue} />
      </View>
      {children}
    </ScrollView>
  );
}

export default function ReadinessScreen(props: ReadinessScreenProps): React.JSX.Element {
  const state = useStore((s) => s);
  if (state.status === 'booting' || state.status === 'error') {
    return <AvailableReadinessScreen {...props} />;
  }
  const movementIds = state.todayPlan?.slots.map((slot) => slot.movementId);
  const decision = typeof state.getTrainingSupportDecision === 'function'
    ? state.getTrainingSupportDecision(movementIds)
    : { status: 'support_unavailable' as const };
  // Same explanation as Today and Plan when only narrow-scope holds lock the whole prescription.
  const narrowScopeOnly = decision.status === 'held' && typeof state.isBroadHoldFromNarrowScopes === 'function'
    ? state.isBroadHoldFromNarrowScopes(movementIds, decision)
    : false;
  if (decision.status !== 'available') return <HeldScreenWithHalt lastTriage={state.lastTriage}>
    <TrainingSupportNotice
      unavailable={decision.status === 'support_unavailable'}
      narrowScopeOnly={narrowScopeOnly}
      onOpenSession={state.session !== null ? props.onOpenSession : undefined} />
  </HeldScreenWithHalt>;
  return <AvailableReadinessScreen {...props} />;
}

function AvailableReadinessScreen({
  onOpenSession,
  onOpenCoach,
}: ReadinessScreenProps): React.JSX.Element {
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);
  const today = useStore((s) => s.today);
  const vector = useStore((s) => s.vector);
  const trend = useStore((s) => s.trend);
  const session = useStore((s) => s.session);
  const todayPlan = useStore((s) => s.todayPlan);
  const blockSessions = useStore((s) => s.blockSessions);
  const block = useStore((s) => s.block);
  const hasArchivedBlock = useStore((s) => s.hasArchivedBlock);
  const lastTriage = useStore((s) => s.lastTriage);
  const prescription = useStore((s) => s.prescription);
  const uiPreferences = useStore((s) => s.uiPreferences);
  const saveUiPreferences = useStore((s) => s.saveUiPreferences);
  const biometricsStatus = useStore((s) => s.biometricsStatus);
  const activeAthleteId = useStore((s) => s.activeAthleteId);
  const boot = useStore((s) => s.boot);
  const refreshVector = useStore((s) => s.refreshVector);
  const loadDemoAthlete = useStore((s) => s.loadDemoAthlete);
  const resetTrainingData = useStore((s) => s.resetTrainingData);
  const onboarded = useStore((s) => s.onboarded) === true;
  const returnCheckin = useStore((s) => s.returnCheckin);
  const confirmReturnCheckin = useStore((s) => s.confirmReturnCheckin);
  const dismissReturnCheckin = useStore((s) => s.dismissReturnCheckin);
  const [confirmReset, setConfirmReset] = useState(false);
  // Set when a demo load came back 'blocked_existing_data' so the screen can
  // say so instead of leaving the button looking dead.
  const [demoBlocked, setDemoBlocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reportViewOpen, setReportViewOpen] = useState(false);
  // Decision D: one-time contextual expansion stays strictly local unless "Keep this view" is pressed.
  const [oneTimeDetailOpen, setOneTimeDetailOpen] = useState(false);
  useEffect(() => {
    setOneTimeDetailOpen(false);
  }, [activeAthleteId]);

  const attemptDemoLoad = React.useCallback(() => {
    const result = loadDemoAthlete();
    setDemoBlocked(result === 'blocked_existing_data');
  }, [loadDemoAthlete]);

  const handleRefresh = React.useCallback(() => {
    setRefreshing(true);
    try {
      refreshVector();
    } finally {
      setRefreshing(false);
    }
  }, [refreshVector]);

  if (status === 'booting') {
    return (
      <CenteredState>
        <ActivityIndicator size="large" color={theme.color.textHi} />
        <Text style={styles.infoText}>Preparing your training data.</Text>
      </CenteredState>
    );
  }

  if (status === 'error') {
    return (
      <CenteredState>
        <View style={styles.card}>
          <Text style={styles.wordmark}>READY</Text>
          <Text style={styles.title}>Training data needs attention</Text>
          <Text style={styles.body}>{error ?? 'The database could not be opened.'}</Text>
          <PrimaryButton label="Retry" onPress={boot} accessibilityLabel="Retry database boot" />
        </View>
      </CenteredState>
    );
  }

  const halted = lastTriage !== null && lastTriage.kind === 'matched' && lastTriage.directive.halt;
  const hasLiveSession = session !== null;
  const primaryHandler = hasLiveSession ? onOpenSession : onOpenCoach;
  const nextPlanned = (blockSessions ?? []).find((planned) => planned.sessionDate > today);
  // #200: the same derivation Today uses. A planned session already finalized
  // as complete is reported as recorded, not as still planned.
  // F-04: one stopped safely is closed for the day, not still planned.
  const todayKind = todayPlan === null ? null : deriveTodayState({
    today,
    hasActiveSession: hasLiveSession,
    halted,
    todayPlan: {
      plannedSessionId: todayPlan.plannedSessionId,
      focus: todayPlan.focus,
      slotCount: todayPlan.slots.length,
    },
    blockSessions: blockSessions ?? [],
    hasActiveBlock: block != null,
    hasArchivedBlock: hasArchivedBlock ?? false,
  }).kind;
  const todaySessionDone = todayKind === 'completed_today';
  const todaySessionStopped = todayKind === 'stopped_today';

  const renderScheduleCard = (): React.JSX.Element | null => {
    if (halted) return null;
    if (hasLiveSession) {
      return (
        <View style={styles.card} testID="readiness-schedule-card">
          <Text style={styles.wordmark}>SCHEDULE</Text>
          <Text style={styles.title}>Workout in progress</Text>
          <Text style={styles.body}>Your active workout is ready to resume.</Text>
        </View>
      );
    }
    if (todayPlan !== null) {
      return (
        <View style={styles.card} testID="readiness-schedule-card">
          <Text style={styles.wordmark}>SCHEDULE</Text>
          <Text style={styles.title}>
            {todaySessionDone
              ? `Scheduled today: ${formatFocus(todayPlan.focus)} — done`
              : todaySessionStopped
                ? `Scheduled today: ${formatFocus(todayPlan.focus)} — stopped`
                : `Scheduled today: ${formatFocus(todayPlan.focus)}`}
          </Text>
          <Text style={styles.body}>
            {todaySessionDone
              ? nextPlanned !== undefined
                ? `Next workout: ${formatFocus(nextPlanned.focus)} · ${formatAthleteDate(nextPlanned.sessionDate)}`
                : "Today's scheduled workout is complete."
              : todaySessionStopped
              // The recommendation card below says so too, when there is one.
              ? vector === null
                ? STOPPED_TODAY_TEXT
                : nextPlanned !== undefined
                  ? `Next workout: ${formatFocus(nextPlanned.focus)} · ${formatAthleteDate(nextPlanned.sessionDate)}`
                  : NO_NEXT_SESSION_TEXT
              : `${todayPlan.slots.length} ${todayPlan.slots.length === 1 ? 'exercise' : 'exercises'} planned for today.`}
          </Text>
        </View>
      );
    }
    if (block !== null) {
      return (
        <View style={styles.card} testID="readiness-schedule-card">
          <Text style={styles.wordmark}>SCHEDULE</Text>
          <Text style={styles.title}>Scheduled rest day</Text>
          <Text style={styles.body}>
            No workout is scheduled today. Scheduled rest is part of your plan, separate from low-readiness recovery.
          </Text>
          {nextPlanned !== undefined && (
            <Text style={styles.caption}>
              {`Next workout: ${formatFocus(nextPlanned.focus)} · ${formatAthleteDate(nextPlanned.sessionDate)}`}
            </Text>
          )}
        </View>
      );
    }
    return (
      <View style={styles.card} testID="readiness-schedule-card">
        <Text style={styles.wordmark}>SCHEDULE</Text>
        <Text style={styles.title}>No plan yet</Text>
        <Text style={styles.body}>Set up a plan to schedule your workouts and rest days.</Text>
      </View>
    );
  };

  if (vector === null) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.contentContainer} testID="readiness-screen">
        <View style={styles.header}>
          <Text style={styles.wordmark}>pikeMethods</Text>
        </View>
        {halted && (
          <View style={[styles.card, styles.cardActiveSpine]}>
            <View style={styles.statusBadge}>
              <Text style={styles.statusBadgeText}>{HALT_META.label.toUpperCase()}</Text>
            </View>
            <Text style={styles.title}>{HALT_META.title}</Text>
            <Text style={styles.body}>{HALT_META.recommendation}</Text>
            {/* No "planned today" while halted (#178): no session may start. */}
            <HaltNextText style={styles.caption} />
            {/* #185: the saved reports, read-only, wherever READY is opened from. */}
            <PrimaryButton label="Review safety report" onPress={() => setReportViewOpen(true)} />
          </View>
        )}
        {halted && reportViewOpen && <SafetyReportView onClose={() => setReportViewOpen(false)} />}
        {!halted && renderScheduleCard()}
        <View style={styles.card}>
          <Text style={styles.wordmark}>READY</Text>
          <Text style={styles.title}>No readiness yet</Text>
          <Text style={styles.body}>
            Log a session and sync any available telemetry to build today's recommendation.
          </Text>
          {onboarded ? (
            <>
              <PrimaryButton label="Refresh" onPress={refreshVector} />
              {!IS_BETA_BUILD && (
                <>
                  <SecondaryButton
                    label="Load demo athlete"
                    onPress={attemptDemoLoad}
                    accessibilityLabel="Load the 180 day demo athlete"
                  />
                  {demoBlocked && (
                    <Text style={styles.caption} accessibilityLiveRegion="polite">
                      Demo not loaded because training history already exists. Use “Reset and load demo” if you want to replace it.
                    </Text>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {!IS_BETA_BUILD && (
                <>
                  <PrimaryButton
                    label="Load demo athlete"
                    onPress={attemptDemoLoad}
                    accessibilityLabel="Load the 180 day demo athlete"
                  />
                  {demoBlocked && (
                    <Text style={styles.caption} accessibilityLiveRegion="polite">
                      Demo not loaded because training history already exists. Use “Reset and load demo” if you want to replace it.
                    </Text>
                  )}
                </>
              )}
              <SecondaryButton label="Refresh" onPress={refreshVector} />
            </>
          )}
          {!IS_BETA_BUILD && (
            <View style={{ marginTop: theme.space[3] }}>
              <Disclosure label="Reset and load demo">
                {!confirmReset ? (
                  <View style={{ gap: theme.space[3] }}>
                    <Text style={styles.caption}>
                      This removes training history, telemetry, blocks, and today's reports. Your
                      profile and saved profile slots remain.
                    </Text>
                    <SecondaryButton
                      label="Continue to reset"
                      onPress={() => setConfirmReset(true)}
                      accessibilityLabel="Continue to reset training data and load demo"
                    />
                  </View>
                ) : (
                  <View style={{ gap: theme.space[3] }}>
                    <Text style={styles.body}>This cannot be undone. Reset the training data and load the demo athlete?</Text>
                    <PrimaryButton
                      label="Reset training data and load demo"
                      onPress={() => {
                        resetTrainingData();
                        attemptDemoLoad();
                        setConfirmReset(false);
                      }}
                      accessibilityLabel="Confirm reset training data and load demo athlete"
                    />
                    <SecondaryButton label="Keep my data" onPress={() => setConfirmReset(false)} />
                  </View>
                )}
              </Disclosure>
            </View>
          )}
        </View>
      </ScrollView>
    );
  }

  const athleteState = classifyReadiness(vector);
  // #186: a report shaping today is named with the change it applied, and
  // READY no longer says the signals support the planned work.
  const todaysReport = !halted && prescription != null && prescription.forDate === today
    ? prescription.report ?? null : null;
  const stateMeta = STATE_META[athleteState];
  const meta = halted
    ? HALT_META
    : todaysReport !== null && athleteState === 'OPTIMAL'
      ? { ...stateMeta, explanation: 'Your recovery signals are good, but a report you saved today changed the plan.' }
      : stateMeta;
  const explanation = !halted && hasNoReadinessInputs(vector) ? NEUTRAL_DEFAULT_EXPLANATION : meta.explanation;
  const isRestDay = todayPlan === null && !halted && !hasLiveSession;

  const primaryLabel = halted
    ? 'Review safety report'
    : hasLiveSession
      ? 'Open active session'
      : todaySessionDone || todaySessionStopped
        ? 'Review your plan'
        : todayPlan !== null
          ? "Review today's plan"
          : athleteState === 'OVERREACHED'
            ? 'Review recovery plan'
            : 'Review your plan';

  // Quiet readiness metrics rows
  const renderRawMetricsList = () => {
    return (
      <View style={{ gap: theme.space[1] }}>
        <ListRow
          label="Readiness estimate"
          detail={`${Math.round(vector.readiness_score)} / 100`}
        />
        <ListRow label="Data coverage" detail={readinessCoverage(vector)} />
        <ListRow label="Acute to chronic load" detail={format(vector.acwr, 2)}>
          <Text style={styles.caption}>
            Recent recorded external load compared with the preceding four-week average. Bodyweight, conditioning, grappling, and unlogged training may be incomplete. Shown as history only: it does not affect the readiness estimate or today&apos;s plan, and there is no target range.
          </Text>
        </ListRow>
        <View style={styles.hrvRow}>
          <ListRow
            style={styles.hrvValue}
            label="HRV deviation"
            detail={vector.hrv_z === null ? 'Not available' : `${formatSigned(vector.hrv_z, 1)} SD from your baseline`}
          />
          <InfoTip term="HRV" />
        </View>
        <ListRow label="Sleep efficiency" detail={format(vector.sleep_efficiency_pct, 1, '%')} />
        <ListRow label="Acute load" detail={format(vector.acute_load_kg, 0, ' kg')} />
        <ListRow label="Chronic load" detail={format(vector.chronic_load_kg, 0, ' kg')} />
        {/* R7: load_component is materialised in 004 as a normative ACWR band
            (100 inside 0.8-1.3, penalties outside) but is EXCLUDED from the
            readiness score under Calibration Policy v1. Rendering it beside the
            two contributing components implied a safe range and an authority it
            does not have. The descriptive ACWR history above remains. */}
        <ListRow label="HRV component" detail={vector.hrv_component.toFixed(1)} />
        <ListRow label="Sleep component" detail={vector.sleep_component.toFixed(1)} />

        <View style={{ marginTop: theme.space[3] }}>
          <Disclosure label="Recent readiness" hint="Last seven recorded days">
            {trend.length === 0 ? (
              <Text style={styles.caption}>No recent readiness history is available.</Text>
            ) : (
              <View style={{ gap: theme.space[1] }}>
                {trend.slice(-7).reverse().map((point) => (
                  <ListRow
                    key={point.date}
                    label={point.date}
                    detail={`${Math.round(point.readiness_score)} / 100`}
                  />
                ))}
              </View>
            )}
          </Disclosure>
        </View>
      </View>
    );
  };

  const renderReturnCheckinCard = () => {
    if (returnCheckin == null || returnCheckin.isDismissed) {
      return null;
    }
    return (
      <View style={styles.card} testID="return-checkin-banner">
        <Text style={styles.wordmark}>RETURN CHECK-IN</Text>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.body}>
          It&apos;s been {returnCheckin.daysSinceLastTrained} days since your last logged
          session. Training you did elsewhere may not be recorded here. Your plan is
          unchanged — carry on with it, or look over the first session and adjust it
          yourself.
        </Text>
        <SecondaryButton
          label="Continue current plan"
          onPress={() => confirmReturnCheckin('continue_plan')}
          accessibilityLabel="Continue current plan unchanged"
        />
        <SecondaryButton
          label="Review first session"
          onPress={() => {
            confirmReturnCheckin('review_first_session');
            onOpenCoach?.();
          }}
          accessibilityLabel="Review the first session before training"
        />
        <SecondaryButton
          label="Dismiss"
          onPress={dismissReturnCheckin}
          accessibilityLabel="Dismiss return check-in"
        />
      </View>
    );
  };

  const renderSignalStatus = (): React.JSX.Element => {
    const biometricsProvider = providerForPlatform(Platform.OS);
    const hasDate = typeof vector.date === 'string' && vector.date.length > 0;
    const stale = hasDate && vector.date < today;
    const recencyText = !hasDate
      ? 'Signal date is unavailable.'
      : stale
        ? `Latest signals are from ${formatAthleteDate(vector.date)} (earlier than today — stale).`
        : `Signals recorded for today (${formatAthleteDate(vector.date)}).`;
    const missingText = biometricsProvider === 'apple_health'
      ? vector.sleep_efficiency_pct === null
        ? 'Sleep efficiency is not available. HRV is not read on iPhone.'
        : 'Sleep efficiency is included. HRV is not read on iPhone.'
      : vector.hrv_z === null && vector.sleep_efficiency_pct === null
        ? 'Missing signals: overnight HRV and sleep efficiency are not available.'
        : vector.hrv_z === null
          ? 'Missing signal: overnight HRV is not available.'
          : vector.sleep_efficiency_pct === null
            ? 'Missing signal: sleep efficiency is not available.'
            : 'Both overnight HRV and sleep efficiency are included.';
    const healthHint = biometricsStatus === 'unavailable'
      ? biometricsCopy(biometricsProvider, 'unavailable').hint
      : biometricsStatus === 'denied'
        ? biometricsProvider === 'apple_health'
          ? 'The Apple Health request did not complete. The coach still works fully from training data and your reports. You can change that in Profile.'
          : 'Permission not granted. The coach still works fully from training data and your reports. You can change that in Profile.'
        : biometricsStatus === 'idle'
          ? 'Connecting health data is optional. You can change that in Profile.'
          : null;
    return (
      <View style={styles.signalStatusBlock} testID="readiness-signal-status">
        <Text style={styles.caption}>{recencyText}</Text>
        <Text style={styles.caption}>{missingText}</Text>
        {healthHint !== null && <Text style={styles.caption}>{healthHint}</Text>}
      </View>
    );
  };

  const renderDetailSection = (): React.JSX.Element => (
    <View style={{ marginTop: theme.space[3], gap: theme.space[3] }}>
      {uiPreferences.readinessDetail === 'full' ? (
        <Disclosure label="Full readiness metrics" hint="Numbers and recent history">
          {renderRawMetricsList()}
        </Disclosure>
      ) : (
        <>
          <Text style={styles.caption}>
            Full metrics are hidden for this profile. You can change that in Profile.
          </Text>
          <SecondaryButton
            label={oneTimeDetailOpen ? 'Hide full metrics' : 'Show full metrics once'}
            onPress={() => setOneTimeDetailOpen((open) => !open)}
            accessibilityLabel={oneTimeDetailOpen ? 'Hide full readiness metrics' : 'Show full readiness metrics once'}
            testID="readiness-inspect-once"
          />
          {oneTimeDetailOpen && (
            <View style={{ gap: theme.space[3] }} testID="readiness-onetime-metrics">
              <Text style={styles.caption}>Showing full metrics for this visit only.</Text>
              {renderRawMetricsList()}
              <SecondaryButton
                label="Keep this view"
                onPress={() => {
                  if (typeof saveUiPreferences === 'function') {
                    saveUiPreferences({ readinessDetail: 'full' });
                  }
                  setOneTimeDetailOpen(false);
                }}
                accessibilityLabel="Keep full readiness detail view"
                testID="readiness-keep-view"
              />
            </View>
          )}
        </>
      )}
    </View>
  );

  if (isRestDay) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.contentContainer}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.color.textMid} colors={[theme.color.textMid]} />}
        testID="readiness-screen"
      >
        {/* Wordmark top-left */}
        <View style={styles.header}>
          <Text style={styles.wordmark}>pikeMethods</Text>
        </View>

        {renderReturnCheckinCard()}
        {renderScheduleCard()}

        {/* Rest day only when a block exists and today is unplanned. With no
            block, say what Today says (issue #156). */}
        <Text style={styles.displayMain}>{block != null ? 'Rest day.' : 'No plan yet.'}</Text>
        <Text style={styles.displaySub}>{block != null ? "That's the work." : 'Build a plan and today gets a workout with it.'}</Text>

        <View style={styles.card}>
          <View style={styles.statusBadge}>
            <Text style={styles.statusBadgeText}>{meta.label.toUpperCase()}</Text>
          </View>
          <Text style={styles.title}>{meta.title}</Text>
          <Text style={styles.body}>{meta.recommendation}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>DETAILS</Text>
          <Disclosure label="Why this recommendation" hint="The short explanation first">
            <Text style={styles.body}>{explanation}</Text>
            {renderSignalStatus()}
            {renderDetailSection()}
            <View style={{ marginTop: theme.space[3] }}>
              <SecondaryButton label="Refresh readiness" onPress={refreshVector} />
            </View>
          </Disclosure>
        </View>

        <Text style={styles.date}>Readiness for {today}</Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.contentContainer}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.color.textMid} colors={[theme.color.textMid]} />}
      testID="readiness-screen"
    >
      {/* Wordmark top-left */}
      <View style={styles.header}>
        <Text style={styles.wordmark}>pikeMethods</Text>
      </View>

      {renderReturnCheckinCard()}
      {!halted && renderScheduleCard()}

      <View style={[styles.card, styles.cardActiveSpine]}>
        <View style={styles.statusBadge}>
          <Text style={styles.statusBadgeText}>{meta.label.toUpperCase()}</Text>
        </View>
        <Text style={styles.title}>{meta.title}</Text>
        {/* #253: once today's session is recorded, this line no longer tells the athlete to follow the plan. */}
        <Text style={styles.body}>
          {todaySessionDone
            ? "Today's session is done. Rest and recover."
            : todaySessionStopped
              ? STOPPED_TODAY_TEXT
              : meta.recommendation}
        </Text>
        {todaysReport !== null && (
          <Text style={styles.caption} testID="readiness-report-line">{operativeReportLine(todaysReport)}</Text>
        )}
        {/* While halted, READY names no planned or resumable session (#178). */}
        {halted && <HaltNextText style={styles.caption} />}
        {!halted && hasLiveSession && <Text style={styles.caption}>Your active workout is ready to resume.</Text>}
        {!halted && !hasLiveSession && todayPlan !== null && (
          <Text style={styles.caption}>
            {todaySessionDone
              ? `Today's ${formatFocus(todayPlan.focus)} session is recorded.`
              : todaySessionStopped
                ? `${formatFocus(todayPlan.focus)} — stopped`
                : `${formatFocus(todayPlan.focus)} session planned today.`}
          </Text>
        )}
        {!hasLiveSession && todayPlan === null && !halted && (
          <Text style={styles.caption}>
            {athleteState === 'OVERREACHED'
              ? 'There is no training task to force today.'
              : 'There is no planned session for today.'}
          </Text>
        )}
        {halted ? (
          // #185: the saved reports, read-only, not the paused workout.
          <PrimaryButton label={primaryLabel} onPress={() => setReportViewOpen(true)} />
        ) : primaryHandler !== undefined ? (
          <PrimaryButton label={primaryLabel} onPress={primaryHandler} />
        ) : (
          <Text style={styles.navigationHint}>Open the relevant tab below to continue.</Text>
        )}
      </View>
      {halted && reportViewOpen && <SafetyReportView onClose={() => setReportViewOpen(false)} />}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>DETAILS</Text>
        <Disclosure label="Why this recommendation" hint="The short explanation first">
          <Text style={styles.body}>{explanation}</Text>
          {halted && lastTriage !== null && lastTriage.kind === 'matched' && (
            <Text style={styles.haltCue}>{HALT_TODAY_TEXT}</Text>
          )}
          {renderSignalStatus()}
          {renderDetailSection()}
          <View style={{ marginTop: theme.space[3] }}>
            <SecondaryButton label="Refresh readiness" onPress={refreshVector} />
          </View>
        </Disclosure>
      </View>

      <Text style={styles.date}>Readiness for {today}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hrvRow: { flexDirection: 'row', alignItems: 'center' },
  hrvValue: { flex: 1 },
  screen: {
    flex: 1,
    backgroundColor: theme.color.ink0,
  },
  contentContainer: {
    paddingHorizontal: theme.space[4], // 16
    paddingTop: theme.space[4],        // 16
    paddingBottom: theme.space[6],     // 32
  },
  header: {
    marginBottom: theme.space[4],
  },
  wordmark: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
  },
  center: {
    flex: 1,
    backgroundColor: theme.color.ink0,
    alignItems: 'stretch',
    justifyContent: 'center',
    padding: theme.space[5],
    gap: theme.space[4],
  },
  card: {
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    padding: theme.space[5],
    gap: theme.space[4],
    marginBottom: theme.space[3],
  },
  signalStatusBlock: {
    marginTop: theme.space[2],
    gap: theme.space[1],
  },
  cardActiveSpine: {
    borderLeftWidth: 3,
    borderLeftColor: theme.color.chalk,
  },
  statusBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[1],
  },
  statusBadgeText: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
  },
  title: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  body: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
  caption: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  displayMain: {
    ...theme.font.display,
    color: theme.color.textHi,
    marginTop: theme.space[4],
  },
  displaySub: {
    ...theme.font.display,
    color: theme.color.textMid,
    marginBottom: theme.space[5],
  },
  section: {
    marginTop: theme.space[5],
    gap: theme.space[3],
  },
  sectionTitle: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  navigationHint: {
    textAlign: 'center',
    marginTop: theme.space[2],
    ...theme.font.label,
    color: theme.color.textMid,
  },
  haltCue: {
    color: theme.color.chalk,
    marginTop: theme.space[2],
    ...theme.font.body,
  },
  date: {
    textAlign: 'center',
    marginTop: theme.space[5],
    ...theme.font.label,
    color: theme.color.textLow,
  },
  infoText: {
    ...theme.font.body,
    color: theme.color.textMid,
    textAlign: 'center',
  },
});
