/**
 * BlockScreen.tsx - the COACH surface (§1j).
 *
 * Coaching information is arranged around one immediate decision, a compact
 * four-week trajectory (liquid calendar), and inline disclosures for management and context.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import TrainingSupportNotice from '../components/TrainingSupportNotice';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  NO_EMPHASIS_EXPLANATION,
  SELECTABLE_SCHEMA_TYPES,
  addDaysIso,
  INTRODUCTORY_WEEK1_NOTE,
  applyLoadModifier,
  applyPrescriptionToSlot,
  isPrescriptionReduced,
  scanRedFlags,
  sportDisplayName,
  sportPeakingFallbackCopy,
  sportPeakingMovementsFor,
  targetLoadKg,
  splitExplainer,
  SPLIT_EXPLAINER_FOOTER,
  type AdjustmentVector,
  type BlockPlan,
  type SchemaType,
} from '@ak/inference';
import {
  useStore,
  readFinishedProgramBlock,
  freeFormStartIsEmpty,
  type BlockSessionSummary,
  type TodaySlot,
  type RoutineTemplate,
} from '../state/useStore';
import { RoutineTemplateBuilder } from '../components/RoutineTemplateBuilder';
import { useNavigation, useSubViewBack } from '../navigation/navigation';
import ProgramSetupScreen from './ProgramSetupScreen';
import { HeldScreenWithHalt } from './ReadinessScreen';
import NewBlockChooserScreen from './NewBlockChooserScreen';
import InfoTip from '../components/InfoTip';
import { blockWeekTotals, phaseCardText } from '../state/blockWeekChanges';
import { REPORT_NOT_SENT_TEXT } from '../components/SubjectiveReportPanel';
import { EmphasisReportCard } from '../components/EmphasisReportCard';
import { deriveTodayState, STOPPED_TODAY_TEXT } from '../state/todayState';
import { theme } from '../theme/theme';
import { IS_BETA_BUILD } from '../config/features';
import KeyboardAwareScrollView from '../components/KeyboardAwareScrollView';
import { appliedAdjustmentLines, autopilotReasonCopy } from '../state/autopilotCopy';
import { EMPTY_ACTIVITY_LEDGER } from '../state/activityStore';
import { sessionFocusName } from '../state/sessionSummary';
import { formatAthleteDate } from '../state/athleteDate';
import { HALT_PAUSE_CARD_TEXT, HALT_TODAY_TEXT } from '../state/haltCopy';
import { HaltNextText } from '../components/HaltNextText';
import { operativeReportLine } from '../state/operativeReportLine';
import { notedReportShowsCue, reportEffectText, reportEntryName } from '../state/reportCopy';
import { SafetyReportView } from '../components/SafetyReportView';
import { isSessionReportStop, SESSION_REPORT_STOP_SENTENCE } from '../state/sessionReportStop';
import {
  CompactDescription,
  PrimaryButton,
  SecondaryButton,
  QuietAction,
  Chip,
  Disclosure,
} from '../components/ui';

const SCHEMA_LABEL: Record<SchemaType, string> = {
  LINEAR: 'Linear',
  WAVE: 'Undulating',
  STEP: 'Step Loading',
  APRE: 'Autoregulated',
};

const FOCUS_ABBREV: Record<string, string> = {
  lower: 'LWR',
  upper: 'UPR',
  full: 'FUL',
  push: 'PSH',
  pull: 'PUL',
  legs: 'LEG',
  accessories: 'ACC',
  conditioning: 'CND',
  bjj: 'BJJ',
};

const PHASE_LABEL: Record<string, string> = {
  accumulation: 'Build',
  intensification: 'Build strength',
  realization: 'Realise',
  deload: 'Deload',
};

const ACTIVITY_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const activityTime = (minute: number | null): string => {
  if (minute === null) return 'time not set';
  const hour = Math.floor(minute / 60);
  const suffix = hour >= 12 ? 'pm' : 'am';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute % 60).padStart(2, '0')} ${suffix}`;
};

const GLOSSARY_PHASE_TERM: Record<string, 'BUILD' | 'INTENSIFICATION' | 'REALISE' | 'DELOAD'> = {
  accumulation: 'BUILD',
  build: 'BUILD',
  intensification: 'INTENSIFICATION',
  realization: 'REALISE',
  realise: 'REALISE',
  deload: 'DELOAD',
};

interface BlockScreenProps {
  /** Called after a session starts here so the shell can switch tabs. */
  onSessionStarted?: () => void;
  /** Called to open the movement Library from Plan. */
  onOpenLibrary?: () => void;
}

interface SessionDetail {
  summary: BlockSessionSummary;
  slots: TodaySlot[];
}

interface WeekRow {
  week: number;
  phase: string;
  cells: (BlockSessionSummary | null)[];
}


const focusLabel = (focus: string): string => FOCUS_ABBREV[focus] ?? focus.slice(0, 3).toUpperCase();

const focusName = (focus: string): string => sessionFocusName(focus);

const phaseLabel = (phase: string): string => PHASE_LABEL[phase] ?? phase;

/** The 058 CHECK domain, in the athlete's words. `life` is deliberate: travel,
 *  work and bereavement are the commonest reasons for a gap, and restricting
 *  the pause to injury would leave them burning the progression track. */
const SUSPENSION_REASONS = ['injury', 'illness', 'life'] as const;
const SUSPENSION_REASON_LABEL: Record<(typeof SUSPENSION_REASONS)[number], string> = {
  injury: 'an injury',
  illness: 'illness',
  life: 'life events',
};

/** Walk W3-7: "Why today changed" showed raw values ("profile", "x0.77",
 *  "-1"). These say the same thing in words. */
const ADJUSTMENT_SOURCE_TEXT: Record<string, string> = {
  profile: 'Based on your profile',
  policy: 'Based on your readiness',
  guardrail: 'A safety limit',
};
export const loadChangeText = (modifier: number): string => {
  const pct = Math.round((1 - modifier) * 100);
  if (pct <= 0) return 'No change';
  return `Planned load reduced by ${pct}%`;
};
export const setChangeText = (delta: number): string => {
  if (delta === 0) return 'No change';
  const n = Math.abs(delta);
  return `${n} ${delta < 0 ? 'fewer' : 'more'} ${n === 1 ? 'set' : 'sets'}`;
};

/** The paused card names the block the athlete can see on this screen (the
 *  goal program's "Block N of M"), never the internal 8-position cycle index,
 *  which is a different counter and read as a contradiction (walk W3-1). */
export function pausedHeldText(
  reasonLabel: string,
  program: { currentSequenceIndex: number; plannedBlockCount: number } | null | undefined,
  reasonOrHalted?: (typeof SUSPENSION_REASONS)[number] | boolean,
  haltedArg = false,
): string {
  const reason = typeof reasonOrHalted === 'string' ? reasonOrHalted : undefined;
  const halted = typeof reasonOrHalted === 'boolean' ? reasonOrHalted : haltedArg;
  const place = program != null && program.currentSequenceIndex > 0
    ? `You are held at block ${program.currentSequenceIndex} of ${program.plannedBlockCount}`
    : 'Your place is held';
  // While today's safety report halts training, the card must not invite
  // training (#178); the halt card above says what to do instead.
  if (halted) return `Paused for ${reasonLabel}. ${place}. Today's safety report has stopped training for today.`;
  // #188: an injury pause never tells the athlete to keep training; it points
  // to the report form instead. What a pause does is unchanged.
  if (reason === 'injury') {
    return `Paused for ${reasonLabel}. ${place}. If something hurts, report it under "Something feels off".`;
  }
  return `Paused for ${reasonLabel}. ${place} — training you do now will not use it up. Keep training if you can; automatic load increases from easy sessions are paused while the program is paused.`;
}

function targetLabel(slot: TodaySlot): string {
  if (slot.target.kind === 'time') return `${slot.sets} x ${slot.target.seconds}s`;
  if (slot.backOff !== undefined && slot.backOff.sets > 0) {
    const pct = Math.round((1 - slot.backOff.loadMultiplier) * 100);
    return `1 x ${slot.target.reps} + ${slot.backOff.sets} x ${slot.backOff.reps} (-${pct}% @ RPE ${slot.backOff.targetRpe.toFixed(1)})`;
  }
  return `${slot.sets} x ${slot.target.reps}`;
}

/** The slot's load from the athlete's 1RM (or its load override), with the
 *  readiness modifier applied when one is given. Null for a timed slot or a
 *  movement with no 1RM and no override. */
function slotLoadKg(
  slot: TodaySlot,
  oneRepMaxes: Record<number, number>,
  vector: AdjustmentVector | null = null,
): number | null {
  if (slot.target.kind === 'time') return null;
  const oneRepMax = oneRepMaxes[slot.movementId];
  const derivedLoad = oneRepMax !== undefined
    ? applyLoadModifier(targetLoadKg(oneRepMax, slot.target.reps, slot.targetRpe), vector)
    : null;
  return slot.overrideLoadKg ?? derivedLoad;
}

function slotTarget(
  slot: TodaySlot,
  oneRepMaxes: Record<number, number>,
  vector: AdjustmentVector | null = null,
): string {
  const effective = applyPrescriptionToSlot(slot, vector);
  if (effective.target.kind === 'time') {
    return `${targetLabel(effective)} at RPE ${effective.targetRpe.toFixed(1)}`;
  }
  const load = slotLoadKg(effective, oneRepMaxes, vector);
  return `${targetLabel(effective)} at RPE ${effective.targetRpe.toFixed(1)}${
    load === null ? '' : `, ${load.toFixed(1)} kg`
  }`;
}

const TRAJECTORY_DAYS = 7;
const TRAJECTORY_RAIL_MIN_WIDTH = TRAJECTORY_DAYS * theme.touch.min + (TRAJECTORY_DAYS - 1) * theme.space[1];

const AUTOPILOT_BUDGET_NOTE = 'Held steady — effort only rises early in a cycle.';

function autopilotExplanation(slot: TodaySlot): string | null {
  // Shared with Today (Sol R4 F2) so both surfaces read the same fact the same way.
  return autopilotReasonCopy(slot.autopilot?.reason);
}

function AutopilotAttribution({
  slot,
  expanded,
  onPress,
}: {
  slot: TodaySlot;
  expanded: boolean;
  onPress: () => void;
}): React.JSX.Element | null {
  const explanation = autopilotExplanation(slot);
  if (explanation === null) return null;
  return (
    <View style={styles.attribution}>
      <Pressable
        onPress={onPress}
        style={styles.attributionTouchTarget}
        accessibilityRole="button"
        accessibilityLabel={`Why ${slot.movementName} target changed`}
        accessibilityState={{ expanded }}
      >
        <Text style={styles.attributionMarker}>·</Text>
      </Pressable>
      {expanded && <Text style={styles.attributionText}>{explanation}</Text>}
    </View>
  );
}

/** #227: a planned day before today with no finalized outcome. Same rule as
 *  Today's overdue count (`missedSessions` in todayState): a stopped session
 *  was attempted, so only a `null` status counts. Display only; the plan is
 *  never moved or changed. */
const isMissedSession = (
  summary: Pick<BlockSessionSummary, 'sessionDate' | 'completionStatus'>,
  today: string,
): boolean => summary.completionStatus === null && summary.sessionDate < today;

function weekRowsFor(sessions: readonly BlockSessionSummary[], blockStartDate?: string): WeekRow[] {
  return [1, 2, 3, 4].map((week) => {
    const inWeek = sessions.filter((session) => session.weekIndex === week);
    const weekStart = blockStartDate === undefined ? undefined : addDaysIso(blockStartDate, (week - 1) * 7);
    const weekEnd = weekStart === undefined ? undefined : addDaysIso(weekStart, 6);
    const weekAlignedByDate = weekStart !== undefined
      && weekEnd !== undefined
      && inWeek.length > 0
      && inWeek.every((s) => s.sessionDate >= weekStart && s.sessionDate <= weekEnd);
    return {
      week,
      phase: inWeek[0]?.phase ?? 'accumulation',
      cells: [0, 1, 2, 3, 4, 5, 6].map((offset) => {
        if (weekAlignedByDate && weekStart !== undefined) {
          const cellDate = addDaysIso(weekStart, offset);
          return inWeek.find((session) => session.sessionDate === cellDate) ?? null;
        }
        return inWeek.find((session) => session.dayIndex === offset + 1) ?? null;
      }),
    };
  });
}

export default function BlockScreen(props: BlockScreenProps): React.JSX.Element {
  const state = useStore((s) => s);
  const decision = typeof state.getTrainingSupportDecision === 'function'
    ? state.getTrainingSupportDecision() : { status: 'support_unavailable' as const };
  const narrowScopeOnly = decision.status === 'held' && typeof state.isBroadHoldFromNarrowScopes === 'function'
    ? state.isBroadHoldFromNarrowScopes(undefined, decision)
    : false;
  // A stop stays visible above the hold, as on Today and Ready (D-1).
  if (decision.status !== 'available') return <HeldScreenWithHalt lastTriage={state.lastTriage}>
    <TrainingSupportNotice unavailable={decision.status === 'support_unavailable'}
      narrowScopeOnly={narrowScopeOnly}
      onOpenSession={state.session !== null ? props.onSessionStarted : undefined} />
  </HeldScreenWithHalt>;
  return <AvailableBlockScreen key={state.activeAthleteId} {...props} />;
}

function AvailableBlockScreen({ onSessionStarted, onOpenLibrary }: BlockScreenProps): React.JSX.Element {
  const vector = useStore((s) => s.vector);
  // Read through the hook, not useStore.getState(): the component tests mock
  // the store with a bare selector function, which getState() would bypass.
  const storeError = useStore((s) => s.error);
  const today = useStore((s) => s.today);
  const profile = useStore((s) => s.profile);
  const activityLedger = useStore((s) => s.activityLedger ?? EMPTY_ACTIVITY_LEDGER);
  // Work order 3: the explanation frozen with the active block, when recorded.
  const blockEmphasis = useStore((s) => s.blockEmphasis) ?? null;
  const prescription = useStore((s) => s.prescription);
  const profileNotes = useStore((s) => s.profileNotes);
  const triageReady = useStore((s) => s.triageReady);
  const triaging = useStore((s) => s.triaging);
  const lastTriage = useStore((s) => s.lastTriage);
  const block = useStore((s) => s.block);
  const blockMeta = useStore((s) => s.blockMeta);
  const blockMeetMeta = useStore((s) => s.blockMeetMeta) ?? null;
  const sport = useStore((s) => s.sport) ?? null;
  const oneRepMaxes = useStore((s) => s.oneRepMaxes);
  const blockSessions = useStore((s) => s.blockSessions);
  const todayPlan = useStore((s) => s.todayPlan);
  const hasArchivedBlock = useStore((s) => s.hasArchivedBlock);
  const session = useStore((s) => s.session);
  const generateNewBlock = useStore((s) => s.generateNewBlock);
  const loadSessionSlots = useStore((s) => s.loadSessionSlots);
  const reportSubjective = useStore((s) => s.reportSubjective);
  const program = useStore((s) => s.program);
  const athleteId = useStore((s) => s.activeAthleteId);
  const hasCurrentBlock = program?.status === 'review_due'
    ? readFinishedProgramBlock(athleteId, program.programId)
    : null;
  // A failed detail refresh can leave block empty after a successful save.
  // Only offer setup for a finished program if absence is confirmed.
  const blockDetailsMissing = program?.status === 'review_due' && block == null && hasCurrentBlock !== false;
  const finishedProgramText = hasCurrentBlock === null
    ? 'Your program is finished.'
    : hasCurrentBlock
      ? 'Your program is finished. Your current block stays active if you reassess your goal.'
      : 'Your program is finished. Reassess your goal, or set up a new block.';
  const previewNextProgramBlock = useStore((s) => s.previewNextProgramBlock);
  const continueTrainingProgram = useStore((s) => s.continueTrainingProgram);
  const archiveTrainingProgram = useStore((s) => s.archiveTrainingProgram);
  const suspension = useStore((s) => s.suspension);
  const beginSuspension = useStore((s) => s.beginSuspension);
  const endSuspension = useStore((s) => s.endSuspension);
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [editingProgram, setEditingProgram] = useState(false);
  const [nextProgramPreview, setNextProgramPreview] = useState<BlockPlan | null>(null);
  const [continuationError, setContinuationError] = useState<string | null>(null);
  const [continuationPending, setContinuationPending] = useState(false);
  const startSession = useStore((s) => s.startSession);
  const storeFreeFormStartIsEmpty = useStore((s) => s.freeFormStartIsEmpty);
  const nav = typeof useNavigation === 'function' ? useNavigation() : undefined;
  const [emptyStartPromptOpen, setEmptyStartPromptOpen] = useState(false);
  const checkFreeFormStartIsEmpty = (): boolean => {
    if (typeof storeFreeFormStartIsEmpty === 'function') return storeFreeFormStartIsEmpty();
    if (typeof freeFormStartIsEmpty === 'function') return freeFormStartIsEmpty();
    return false;
  };
  const appliedAdjustments = useStore((s) => s.pendingAutopilotAdjustments) ?? [];
  const appliedLines = appliedAdjustmentLines(appliedAdjustments);
  // The list is ordered by week, then weekday number, so its last row is not
  // always the latest date (a block that starts midweek).
  const blockEndDate = blockSessions.reduce<string | null>(
    (latest, s) => (latest === null || s.sessionDate > latest ? s.sessionDate : latest), null,
  );

  const routineTemplates = useStore((s) => s.routineTemplates) ?? [];
  const freezeRoutineTemplateToPlannedSession = useStore(
    (s) => s.freezeRoutineTemplateToPlannedSession,
  );
  const deleteRoutineTemplate = useStore((s) => s.deleteRoutineTemplate);
  // Same condition freezeRoutineTemplateToPlannedSession refuses on.
  const goalProgramActive = program?.status === 'active';

  const [reportText, setReportText] = useState('');
  const [reportSeverity, setReportSeverity] = useState<number | null>(null);
  const [reportNotSent, setReportNotSent] = useState(false);
  const [reportActiveKeys, setReportActiveKeys] = useState<string[]>([]);
  const submitEpochRef = useRef(0);
  const draftRevisionRef = useRef(0);
  const reportInFlightCount = useRef(0);
  const reportInFlightKeyCounts = useRef<Map<string, number>>(new Map());
  const [schema, setSchema] = useState<SchemaType>('LINEAR');
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [detailSource, setDetailSource] = useState<'this_week' | 'four_week'>('four_week');
  const [weekReviewOpen, setWeekReviewOpen] = useState(false);
  const [attributionSlotId, setAttributionSlotId] = useState<number | null>(null);
  const [macroBudgetOpen, setMacroBudgetOpen] = useState(false);
  const [trajectoryOverflows, setTrajectoryOverflows] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const manageSectionOffsetY = useRef(0);
  const [reportOpen, setReportOpen] = useState(false);
  // #185: "Review safety report" shows the saved reports, read-only.
  const [reportViewOpen, setReportViewOpen] = useState(false);
  // #188: the reason a pause button was pressed for, until it is confirmed.
  const [confirmPauseReason, setConfirmPauseReason] = useState<(typeof SUSPENSION_REASONS)[number] | null>(null);
  const disclosuresSectionY = useRef(0);
  const reportDisclosureOffsetY = useRef(0);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [confirmUnplannedStart, setConfirmUnplannedStart] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<
    RoutineTemplate | 'new' | null
  >(null);
  const [confirmRoutineAction, setConfirmRoutineAction] = useState<{
    kind: 'use' | 'delete'; routineTemplateId: number; routineDayIndex?: number;
  } | null>(null);
  const [routineActionMessage, setRoutineActionMessage] = useState<string | null>(null);
  const [routineTemplatesOpen, setRoutineTemplatesOpen] = useState(false);
  // After a save the screen remounts below the builder; scroll to Routine
  // templates once both the section and the marker inside it have laid out.
  const optionalDetailsY = useRef(0);
  const routineTemplatesOffsetY = useRef(0);
  const routineTemplatesScrollPending = useRef(0);
  const routineTemplatesLaidOut = (): void => {
    if (routineTemplatesScrollPending.current === 0) return;
    routineTemplatesScrollPending.current -= 1;
    if (routineTemplatesScrollPending.current > 0) return;
    scrollRef.current?.scrollTo({
      y: Math.max(0, optionalDetailsY.current + routineTemplatesOffsetY.current - theme.space[4]),
      animated: true,
    });
  };
  const [blockArchivedNotice, setBlockArchivedNotice] = useState<string | null>(null);
  const [awaitingSessionStart, setAwaitingSessionStart] = useState(false);
  const [sessionStartError, setSessionStartError] = useState<string | null>(null);
  const sessionStartPendingRef = useRef(false);
  const sessionIdBeforeStartRef = useRef<number | null>(null);

  // continueTrainingProgram reports every refusal through the store's `error`
  // and returns without creating a block, so dismissing the preview card the
  // moment the button is pressed would leave the athlete with no next block, no
  // message, and nothing to retry. The store's post-call error is only
  // observable on the NEXT render, so settle the confirmation here: close the
  // card once the continuation actually landed, keep it up and surface the
  // reason when it did not.
  useEffect(() => {
    if (!continuationPending) return;
    setContinuationPending(false);
    if (storeError !== null && storeError !== undefined) {
      setContinuationError(storeError);
      return;
    }
    setNextProgramPreview(null);
  }, [continuationPending, storeError]);

  // Starting a session can legitimately fail closed in the store. Keep the
  // athlete on Plan until a NEW active session exists, then navigate exactly
  // once. The ref closes the double-tap window before React commits the local
  // pending state; the existing active-session action remains a separate
  // resume path and never calls startSession.
  useEffect(() => {
    if (!awaitingSessionStart) return;
    setAwaitingSessionStart(false);
    sessionStartPendingRef.current = false;
    const newlyActive = session !== null
      && session.sessionId !== sessionIdBeforeStartRef.current;
    if (newlyActive) {
      onSessionStarted?.();
      return;
    }
    if (storeError !== null && storeError !== undefined) {
      setSessionStartError(storeError);
    }
  }, [awaitingSessionStart, session, storeError, onSessionStarted]);
  // #223: a "Use day" confirmation chosen before a goal program started would
  // stay on screen and call a store action that refuses the active program.
  useEffect(() => {
    if (goalProgramActive && confirmRoutineAction?.kind === 'use') setConfirmRoutineAction(null);
  }, [goalProgramActive, confirmRoutineAction]);
  const [showChooser, setShowChooser] = useState(false);

  const hasSubView =
    showChooser ||
    editingProgram ||
    nextProgramPreview !== null ||
    detail !== null ||
    weekReviewOpen ||
    reportOpen ||
    reportViewOpen ||
    confirmPauseReason !== null ||
    confirmRegenerate ||
    confirmUnplannedStart ||
    editingTemplate !== null ||
    confirmRoutineAction !== null;

  useSubViewBack(hasSubView, () => {
    if (showChooser) setShowChooser(false);
    else if (editingProgram) setEditingProgram(false);
    else if (nextProgramPreview !== null) setNextProgramPreview(null);
    else if (editingTemplate !== null) setEditingTemplate(null);
    else if (confirmRoutineAction !== null) setConfirmRoutineAction(null);
    else if (detail !== null) setDetail(null);
    else if (weekReviewOpen) setWeekReviewOpen(false);
    else if (reportViewOpen) setReportViewOpen(false);
    else if (reportOpen) setReportOpen(false);
    else if (confirmPauseReason !== null) setConfirmPauseReason(null);
    else if (confirmRegenerate) setConfirmRegenerate(false);
    else if (confirmUnplannedStart) setConfirmUnplannedStart(false);
  });

  const requestRoutineAction = (
    kind: 'use' | 'delete', routineTemplateId: number, routineDayIndex?: number,
  ): void => {
    if (kind === 'use' && profile.training_age === 'beginner') {
      setRoutineActionMessage('Standalone routines unlock after the Beginner stage. Generated training remains available.');
      return;
    }
    setRoutineActionMessage(null);
    setBlockArchivedNotice(null);
    setConfirmRoutineAction({ kind, routineTemplateId, routineDayIndex });
  };

  const confirmSelectedRoutineAction = (template: RoutineTemplate): void => {
    const action = confirmRoutineAction;
    if (action === null || action.routineTemplateId !== template.routineTemplateId) return;
    try {
      if (action.kind === 'delete') {
        deleteRoutineTemplate(template.routineTemplateId);
        setRoutineActionMessage(`${template.name} was deleted.`);
        setBlockArchivedNotice(null);
      } else {
        const routineDayIndex = action.routineDayIndex ?? 1;
        const result = freezeRoutineTemplateToPlannedSession(template.routineTemplateId, undefined, routineDayIndex);
        setRoutineActionMessage(`${template.name} day ${routineDayIndex} is frozen into today's plan.`);
        if (result.archivedPreviousBlock) {
          setBlockArchivedNotice('Your previous block had ended. A new block was started.');
        } else {
          setBlockArchivedNotice(null);
        }
      }
    } catch (error) {
      setRoutineActionMessage(error instanceof Error ? error.message : String(error));
      setBlockArchivedNotice(null);
    } finally {
      setConfirmRoutineAction(null);
    }
  };

  // #169: what this block's plan does from week to week, from its own slots.
  // A session whose slots cannot be read adds nothing: the phase card then
  // falls back to the glossary text instead of breaking the Plan tab.
  const weekTotals = useMemo(() => (block === null || typeof loadSessionSlots !== 'function' ? [] : blockWeekTotals(
    blockSessions.flatMap((summary) => {
      const slots: unknown = loadSessionSlots(summary.plannedSessionId);
      return Array.isArray(slots) ? (slots as TodaySlot[]).map((slot) => ({
        week: summary.weekIndex, phase: summary.phase, sets: slot.sets, targetRpe: slot.targetRpe,
      })) : [];
    }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  )), [block, blockSessions]);

  if (showChooser) {
    return (
      <NewBlockChooserScreen
        customLocked={profile.training_age === 'beginner'}
        onSelectAuto={() => {
          setShowChooser(false);
          setEditingProgram(true);
        }}
        onSelectCustom={() => {
          setShowChooser(false);
          setEditingTemplate('new');
        }}
        onCancel={() => setShowChooser(false)}
      />
    );
  }

  if (editingProgram) {
    return (
      <ProgramSetupScreen
        // updateProgramPreferences only accepts an active program.
        editing={program?.status === 'active'}
        onComplete={() => setEditingProgram(false)}
        onCancel={() => setEditingProgram(false)}
      />
    );
  }

  if (editingTemplate !== null) {
    return (
      <RoutineTemplateBuilder
        initialTemplate={editingTemplate === 'new' ? null : editingTemplate}
        onSaved={(saved) => {
          // #225: back to the Routine templates section, open, with the
          // confirmation where the saved routine is listed.
          setEditingTemplate(null);
          setRoutineActionMessage(`Saved: ${saved.name}`);
          setBlockArchivedNotice(null);
          setRoutineTemplatesOpen(true);
          routineTemplatesScrollPending.current = 2;
        }}
        onCancel={() => setEditingTemplate(null)}
      />
    );
  }

  const halted = lastTriage !== null && lastTriage.kind === 'matched' && lastTriage.directive.halt;

  // Read before the readiness gate (#221): a new day has no state_vector row
  // until a session ends, so a control that waited for readiness could never
  // move an ended goal-program block on to the next one.
  const programBlockExpired = program?.status === 'active' && block !== null
    && today > addDaysIso(block.startDate, 27);
  const continuationReviewDate = program?.status === 'active'
    ? addDaysIso(today, (program.plannedBlockCount - program.currentSequenceIndex) * 28) : null;
  const reviewContinuationLabel = program != null && program.currentSequenceIndex >= program.plannedBlockCount
    ? 'Review goal' : 'Review next block';
  const reviewContinuation = (): void => {
    const preview = previewNextProgramBlock();
    if (preview === null) continueTrainingProgram();
    else setNextProgramPreview(preview);
  };

  const renderNextProgramPreview = (preview: BlockPlan): React.JSX.Element => (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>NEXT BLOCK PREVIEW</Text>
      <Text style={styles.cardTitle}>{SCHEMA_LABEL[preview.schemaType]} - {preview.macroPhase}</Text>
      <Text style={styles.bodyText}>Starts today with {preview.sessions.filter((session) => session.week_index === 1).length} repeating training days.</Text>
      {preview.warnings.map((warning) => (
        <Text key={warning} style={styles.captionText}>{warning}</Text>
      ))}
      {program != null && continuationReviewDate !== null && continuationReviewDate !== program.plannedEndDate && (
        <Text style={styles.adjustedText}>
          Late confirmation moves the review boundary to {continuationReviewDate}, preserving four full weeks per remaining block.
        </Text>
      )}
      {continuationError !== null && (
        <Text style={styles.errorText}>{continuationError}</Text>
      )}
      {/* The preview is dismissed by the effect above, only once the
          continuation has actually landed. */}
      <PrimaryButton label="Confirm next block" onPress={() => {
        setContinuationError(null);
        setContinuationPending(true);
        continueTrainingProgram();
      }} accessibilityLabel="Confirm and start next program block" />
      <SecondaryButton label="Not yet" onPress={() => {
        setContinuationError(null);
        setNextProgramPreview(null);
      }} />
    </View>
  );

  const current = prescription != null && prescription.forDate === today ? prescription : null;
  const safeBlockSessions = blockSessions ?? [];
  const rows = weekRowsFor(safeBlockSessions, block?.startDate);
  const nextPlanned = safeBlockSessions.find((planned) => planned.sessionDate > today);

  const openDetail = (summary: BlockSessionSummary, source: 'this_week' | 'four_week' = 'four_week'): void => {
    if (detail?.summary.plannedSessionId === summary.plannedSessionId && detailSource === source) {
      setDetail(null);
      return;
    }
    setDetailSource(source);
    setDetail({ summary, slots: loadSessionSlots(summary.plannedSessionId) });
  };

  const inBlockWindow = block !== null && today >= block.startDate && today < addDaysIso(block.startDate, 28);
  const activeWeekIndex = block === null || !inBlockWindow
    ? 1
    : [1, 2, 3].find((week) => today < addDaysIso(block.startDate, week * 7)) ?? 4;
  const activeWeekRow = rows.find((row) => row.week === activeWeekIndex) ?? rows[0];
  const activeWeekSessions = safeBlockSessions.filter((s) => s.weekIndex === activeWeekIndex);
  const weekReviewDue = !halted && inBlockWindow && (
    program?.status === 'review_due'
    || (activeWeekSessions.length > 0 && activeWeekSessions.every((s) => s.completionStatus !== null || s.sessionDate < today))
  );

  const renderSessionDetailCard = (selected: SessionDetail): React.JSX.Element => (
    <View style={styles.sessionDetail}>
      <Text style={styles.sessionDetailTitle}>
        {selected.summary.sessionDate} - {focusName(selected.summary.focus)}
        {selected.summary.completionStatus === 'complete'
          ? ' - completed'
          : selected.summary.completionStatus === 'halted'
            ? ' - stopped'
            : isMissedSession(selected.summary, today)
              ? ' - not done'
              : ''}
      </Text>
      {selected.slots.map((slot) => {
        const plannedLoad = slotLoadKg(slot, oneRepMaxes);
        return (
          <View key={slot.slotIndex} style={styles.slotRow}>
            <View style={styles.slotMain}>
              <Text style={styles.slotName}>{slot.movementName}</Text>
              <View style={styles.slotDetails}>
                <Text style={styles.slotValue}>{targetLabel(slot)}</Text>
                <Text style={styles.slotTarget}>RPE {slot.targetRpe.toFixed(1)}</Text>
                {plannedLoad !== null && (
                  <Text style={styles.slotTarget}>about {plannedLoad.toFixed(1)} kg</Text>
                )}
              </View>
              <AutopilotAttribution
                slot={slot}
                expanded={attributionSlotId === slot.plannedSlotId}
                onPress={() => setAttributionSlotId((currentId) => currentId === slot.plannedSlotId ? null : slot.plannedSlotId)}
              />
            </View>
            {slot.overrideReason != null && slot.overrideReason.trim() !== '' && (
              <View style={styles.overrideBadge} accessibilityRole="text">
                <Text style={styles.overrideBadgeText}>{slot.overrideReason}</Text>
              </View>
            )}
          </View>
        );
      })}
      <SecondaryButton label="Close session preview" onPress={() => setDetail(null)} accessibilityLabel="Close session preview" />
    </View>
  );

  const renderThisWeekSection = (): React.JSX.Element | null => {
    if (!inBlockWindow || block === null || activeWeekRow === undefined) return null;
    const completedCount = activeWeekSessions.filter((s) => s.completionStatus === 'complete').length;
    const stoppedCount = activeWeekSessions.filter((s) => s.completionStatus === 'halted').length;
    const missedCount = activeWeekSessions.filter((s) => isMissedSession(s, today)).length;
    const handleReviewWeek = (): void => {
      setWeekReviewOpen((open) => !open);
    };
    return (
      <View style={styles.section} testID="plan-this-week">
        <View style={styles.trajectoryHeaderRow}>
          <View style={styles.thisWeekHeadingGroup}>
            <Text style={styles.sectionTitle}>This week</Text>
            <Text style={styles.captionText}>{`Week ${activeWeekRow.week} · ${phaseLabel(activeWeekRow.phase)}`}</Text>
          </View>
          {weekReviewDue && (
            <SecondaryButton
              label="Review week"
              onPress={handleReviewWeek}
              accessibilityLabel="Review week"
              testID="plan-review-week-button"
            />
          )}
        </View>
        {weekReviewOpen && (
          <View style={styles.card} testID="plan-week-review-panel">
            <Text style={styles.eyebrow}>WEEK REVIEW</Text>
            <Text style={styles.cardTitle}>{`Week ${activeWeekRow.week} summary`}</Text>
            <Text style={styles.bodyText}>
              {`${completedCount} completed · ${stoppedCount} stopped · ${missedCount} not done of ${activeWeekSessions.length} planned.`}
            </Text>
            {appliedLines.map((line) => (
              <Text key={line.key} style={styles.captionText}>{line.text}</Text>
            ))}
            {program?.status !== 'review_due' && (
              <SecondaryButton
                label={program == null ? 'Manage block' : 'Change future blocks'}
                onPress={program == null ? openManageBlock : openProgramPlanning}
                accessibilityLabel={program == null ? 'Manage current block' : 'Manage future program preferences'}
              />
            )}
            <QuietAction label="Close review" onPress={() => setWeekReviewOpen(false)} accessibilityLabel="Close week review" />
          </View>
        )}
        <View style={styles.thisWeekList}>
          {activeWeekRow.cells.map((cell, dayIndex) => {
            const cellDate = addDaysIso(block.startDate, (activeWeekRow.week - 1) * 7 + dayIndex);
            const isToday = cellDate === today;
            const dateLabel = formatAthleteDate(cellDate);
            if (cell === null) {
              return (
                <View
                  key={`this-week-${cellDate}`}
                  testID={isToday ? 'plan-week-today-row' : `plan-week-day-${cellDate}`}
                  style={[styles.weekDayCard, styles.weekDayCardRest, isToday && styles.weekDayCardToday]}
                >
                  <View style={styles.weekDayMain}>
                    <Text style={[styles.weekDayDate, isToday && styles.weekDayTodayBadgeText]}>
                      {isToday ? `${dateLabel} · Today` : dateLabel}
                    </Text>
                    <Text style={styles.weekDayRestName}>Rest day</Text>
                  </View>
                </View>
              );
            }
            const isExpanded = detail !== null && detailSource === 'this_week' && detail.summary.plannedSessionId === cell.plannedSessionId;
            const isMissed = isMissedSession(cell, today);
            const statusText = cell.completionStatus === 'complete'
              ? 'Completed'
              : cell.completionStatus === 'halted'
                ? 'Stopped early'
                : isMissed
                  ? 'Not done'
                  : `${cell.slotCount} ${cell.slotCount === 1 ? 'exercise' : 'exercises'}`;
            return (
              <View key={`this-week-${cell.plannedSessionId}`} testID={isToday ? 'plan-week-today-row' : undefined}>
                <Pressable
                  onPress={() => openDetail(cell, 'this_week')}
                  testID={`plan-week-day-${cellDate}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${dateLabel}, ${focusName(cell.focus)}, ${statusText}${isToday ? ', Today' : ''}`}
                  accessibilityState={{ expanded: isExpanded, selected: isToday }}
                  style={({ pressed }) => [
                    styles.weekDayCard,
                    isToday && styles.weekDayCardToday,
                    isExpanded && styles.weekDayCardExpanded,
                    pressed && styles.dayMarkPressed,
                  ]}
                >
                  <View style={styles.weekDayMain}>
                    <Text style={[styles.weekDayDate, isToday && styles.weekDayTodayBadgeText]}>
                      {isToday ? `${dateLabel} · Today` : dateLabel}
                    </Text>
                    <Text style={styles.weekDayName}>{focusName(cell.focus)}</Text>
                  </View>
                  <View style={styles.weekDayRight}>
                    <Text style={styles.weekDayStatus}>{statusText}</Text>
                  </View>
                </Pressable>
                {isExpanded && detail !== null && renderSessionDetailCard(detail)}
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  const renderTrajectorySection = (): React.JSX.Element => {
    const meetHeader = blockMeetMeta !== null
      ? (() => {
          const weeksLeft = Math.max(
            0,
            Math.ceil((Date.parse(`${blockMeetMeta.competitionDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / (7 * 86400000)),
          );
          return `Block ${blockMeetMeta.blockNumber} of ${blockMeetMeta.totalBlocks} · ${weeksLeft} weeks to competition`;
        })()
      : null;
    const peakingCatalog = sport !== null ? sportPeakingMovementsFor(sport.sportId) : [];
    const showPeakingSection = sport !== null
      && sport.sportId !== 'powerlifting'
      && (blockMeetMeta !== null || sport.competitionDate !== null);
    return (
    <View style={styles.section}>
      {renderThisWeekSection()}
      <View style={styles.trajectoryHeaderRow}>
        <Text style={styles.sectionTitle}>Four-week trajectory</Text>
        {block != null && blockEndDate != null && (
          <View style={styles.fixedBadge} accessibilityRole="text" accessibilityLabel={`Fixed until ${formatAthleteDate(blockEndDate)}`}>
            <Text style={styles.fixedBadgeText}>FIXED UNTIL {formatAthleteDate(blockEndDate)}</Text>
          </View>
        )}
      </View>
      {block !== null && trajectoryOverflows && (
        <Text style={styles.captionText}>Swipe across a week to see all seven days.</Text>
      )}
      {meetHeader !== null && (
        <Text style={styles.captionText} testID="plan-meet-countdown-header">{meetHeader}</Text>
      )}
      {showPeakingSection && sport !== null && (
        <View testID="plan-sport-peaking">
          {peakingCatalog.length > 0 ? (
            peakingCatalog.map((item) => (
              <Text key={item.movementId} style={styles.captionText}>{item.name}</Text>
            ))
          ) : (
            <Text style={styles.captionText}>{sportPeakingFallbackCopy(sportDisplayName(sport))}</Text>
          )}
        </View>
      )}
      {blockMeta != null && blockMeta.macroBlockIndex >= 6 && (
        <View style={styles.blockAttribution}>
          <Pressable
            onPress={() => setMacroBudgetOpen((open) => !open)}
            style={styles.attributionTouchTarget}
            accessibilityRole="button"
            accessibilityLabel="Why effort is held steady"
            accessibilityState={{ expanded: macroBudgetOpen }}
          >
            <Text style={styles.attributionMarker}>·</Text>
          </Pressable>
          {macroBudgetOpen && <Text style={styles.attributionText}>{AUTOPILOT_BUDGET_NOTE}</Text>}
        </View>
      )}
      {block == null ? (
        <View style={styles.emptyTrajectory}>
          <Text style={styles.bodyText}>No block is active yet.</Text>
          <Text style={styles.captionText}>Set one up below when you are ready to train with a trajectory.</Text>
        </View>
      ) : (
        <>
          {/* D-8: only program setup said why the first week is shorter. The first
              block of a program is the one the generator eases in. */}
          {block.programSequenceIndex === 1
            && today >= block.startDate && today < addDaysIso(block.startDate, 7) && (
            <Text style={styles.captionText} testID="plan-introductory-week">{INTRODUCTORY_WEEK1_NOTE}</Text>
          )}
          {(() => {
            const seenPhaseTerms = new Set<string>();
            return rows.map((row) => {
              const phaseTerm = GLOSSARY_PHASE_TERM[row.phase.toLowerCase()];
              const showPhaseTip = phaseTerm !== undefined && !seenPhaseTerms.has(phaseTerm);
              if (phaseTerm) seenPhaseTerms.add(phaseTerm);

              return (
                <View key={row.week} style={styles.weekContainer}>
                  <View testID={`trajectory-week-${row.week}`} style={styles.weekRow}>
                    <View style={styles.weekMeta}>
                      <Text style={styles.weekTitle}>Week {row.week}</Text>
                      <View style={styles.weekPhaseRow}>
                        <Text style={styles.weekPhase}>{phaseLabel(row.phase)}</Text>
                        {showPhaseTip && (
                          <InfoTip term={phaseTerm} body={phaseCardText(weekTotals, row.phase, phaseLabel(row.phase))} />
                        )}
                      </View>
                    </View>
                    {/* Cells stay at the 56 dp minimum, so a week can be wider than the card. The bar
                        shows that, and the row opens with today's cell in view (issue 163). */}
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator
                      persistentScrollbar
                      onLayout={row.week === 1
                        ? (event) => setTrajectoryOverflows(event.nativeEvent.layout.width < TRAJECTORY_RAIL_MIN_WIDTH)
                        : undefined}
                      style={styles.dayScroll}
                      contentOffset={{
                        x: Math.max(0, row.cells.findIndex((_, dayIndex) => addDaysIso(block.startDate, (row.week - 1) * 7 + dayIndex) === today)) * (theme.touch.min + theme.space[1]),
                        y: 0,
                      }}
                      testID={`trajectory-days-week-${row.week}`}
                      contentContainerStyle={styles.dayRail}
                    >
                      {row.cells.map((cell, dayIndex) => {
                        const cellDate = addDaysIso(block.startDate, (row.week - 1) * 7 + dayIndex);
                        const isToday = cellDate === today;
                        if (cell === null) {
                          if (!isToday) {
                            return (
                              <View key={`rest-${dayIndex}`} style={[styles.dayMark, styles.dayMarkRest]}>
                                <Text style={styles.dayMarkRestText}>-</Text>
                              </View>
                            );
                          }
                          return (
                            <View
                              key={`rest-${dayIndex}`}
                              testID="today-marker"
                              accessibilityRole="text"
                              accessibilityLabel="Today — recovery day"
                              style={[styles.dayMark, styles.dayMarkRest, styles.dayMarkToday]}
                            >
                              <Text
                                style={[styles.dayMarkRestText, styles.dayMarkTextToday]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.7}
                              >
                                Today
                              </Text>
                            </View>
                          );
                        }
                        const isExpanded = detailSource === 'four_week' && detail?.summary.plannedSessionId === cell.plannedSessionId;
                        const isMissed = isMissedSession(cell, today);
                        return (
                          <Pressable
                            key={cell.plannedSessionId}
                            onPress={() => openDetail(cell, 'four_week')}
                            accessibilityRole="button"
                            accessibilityLabel={`Week ${cell.weekIndex}, ${cell.focus} session on ${cell.sessionDate}${
                              cell.completionStatus === 'complete'
                                ? ', completed'
                                : cell.completionStatus === 'halted'
                                  ? ', stopped'
                                  : isMissed
                                    ? ', not done'
                                    : ''
                            }`}
                            accessibilityState={{ expanded: isExpanded, selected: isToday }}
                            testID={isToday ? 'today-marker' : undefined}
                            style={({ pressed }) => [
                              styles.dayMark,
                              cell.completionStatus !== null && styles.dayMarkFinalized,
                              isMissed && styles.dayMarkMissed,
                              isToday && styles.dayMarkToday,
                              isExpanded && styles.dayMarkExpanded,
                              pressed && styles.dayMarkPressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.dayMarkText,
                                cell.completionStatus !== null && styles.dayMarkTextFinalized,
                                isMissed && styles.dayMarkTextMissed,
                                isToday && styles.dayMarkTextToday,
                              ]}
                              numberOfLines={1}
                              adjustsFontSizeToFit
                              minimumFontScale={0.7}
                            >
                              {cell.completionStatus === 'complete'
                                ? 'Done'
                                : cell.completionStatus === 'halted'
                                  ? 'Stopped'
                                  : isMissed
                                    ? 'Missed'
                                    : isToday
                                      ? 'Today'
                                      : focusLabel(cell.focus)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>

                  {detail !== null && detailSource === 'four_week' && detail.summary.weekIndex === row.week && renderSessionDetailCard(detail)}
                </View>
              );
            });
          })()}
          <Text style={styles.trajectoryHint}>Tap a planned day to see its movements.</Text>
        </>
      )}
    </View>
    );
  };

  // #302 Bug 3 / 194c: pause & resume card rendered both in the pre-readiness gate
  // and in the full screen so suspension remains accessible before readiness arrives.
  const renderPauseCard = (onOpenReport?: () => void): React.JSX.Element | null => (
    suspension != null ? (
      <View style={[styles.card, styles.haltCard]}>
        <Text style={styles.eyebrow}>PROGRAM PAUSED</Text>
        <Text style={styles.cardTitle}>Your place is being held</Text>
        <Text style={styles.bodyText}>
          {pausedHeldText(SUSPENSION_REASON_LABEL[suspension.reason], program, suspension.reason, halted)}
        </Text>
        {suspension.reason === 'injury' && onOpenReport !== undefined && (
          <SecondaryButton
            label="Something feels off"
            onPress={onOpenReport}
            accessibilityLabel="Open Something feels off to report the injury"
            testID="suspension-injury-report"
          />
        )}
        <PrimaryButton
          label="Resume my program"
          onPress={() => {
            // Same action-scoped try/catch the pause controls use below.
            try {
              setSuspendError(null);
              endSuspension(Date.now());
            } catch (e) {
              setSuspendError(e instanceof Error ? e.message : String(e));
            }
          }}
          accessibilityLabel={program != null && program.currentSequenceIndex > 0
            ? `Resume the program from block ${program.currentSequenceIndex} of ${program.plannedBlockCount}`
            : 'Resume the program'}
          testID="suspension-resume"
        />
        {suspendError !== null && (
          <Text style={styles.adjustedText} testID="suspension-error">{suspendError}</Text>
        )}
      </View>
    ) : block !== null || program != null ? (
      /* Walk W3-7 / UI-10 A*: with no block and no program there is nothing to
         hold, so the pause buttons are not offered. Idle pause starts collapsed
         with SecondaryButton choices; an active pause stays prominent above. */
      <View style={styles.section}>
        <Disclosure
          label="Pause program"
          hint="Injured, ill, or life got in the way?"
          testID="plan-pause-disclosure"
        >
          <View style={styles.disclosureContent}>
            {halted ? (
              <Text style={styles.bodyText}>{HALT_PAUSE_CARD_TEXT}</Text>
            ) : (
              <Text style={styles.bodyText}>
                Pausing holds your place in the program so a gap does not cost you a block. You can still train while paused.
              </Text>
            )}
            {/* #188: every pause asks first; the pause itself is unchanged. */}
            {confirmPauseReason === null ? SUSPENSION_REASONS.map((reason) => (
              <SecondaryButton
                key={reason}
                fullWidth
                label={`Pause — ${SUSPENSION_REASON_LABEL[reason]}`}
                onPress={() => {
                  setSuspendError(null);
                  setConfirmPauseReason(reason);
                }}
                accessibilityLabel={`Pause my program for ${SUSPENSION_REASON_LABEL[reason]}`}
                testID={`suspension-begin-${reason}`}
              />
            )) : (
              <>
                <Text style={styles.bodyText}>
                  {`Pause your program (${SUSPENSION_REASON_LABEL[confirmPauseReason]})?`}
                </Text>
                <PrimaryButton
                  label="Pause my program"
                  onPress={() => {
                    const reason = confirmPauseReason;
                    setConfirmPauseReason(null);
                    try {
                      setSuspendError(null);
                      beginSuspension(reason, Date.now());
                    } catch (e) {
                      setSuspendError(e instanceof Error ? e.message : String(e));
                    }
                  }}
                  accessibilityLabel={`Confirm: pause my program for ${SUSPENSION_REASON_LABEL[confirmPauseReason]}`}
                  testID="suspension-confirm"
                />
                <SecondaryButton
                  label="Cancel"
                  onPress={() => setConfirmPauseReason(null)}
                  accessibilityLabel="Cancel and keep the program running"
                  testID="suspension-cancel"
                />
              </>
            )}
            {/* Action-scoped, not the global error channel: an unrelated store
                error must never read as a refusal of this control. */}
            {suspendError !== null && (
              <Text style={styles.adjustedText} testID="suspension-error">{suspendError}</Text>
            )}
          </View>
        </Disclosure>
      </View>
    ) : null
  );

  const renderExistingActivitiesDisclosure = (): React.JSX.Element | null => (
    Array.isArray(activityLedger?.series) && activityLedger.series.some((row) => row.effectiveEndDate === null) ? (
      <Disclosure
        label="YOUR OTHER WEEKLY ACTIVITIES"
        hint="Recorded commitments shown beside this plan"
        testID="plan-existing-activities"
      >
        {activityLedger.series.filter((row) => row.effectiveEndDate === null).map((row) => (
          <View key={row.seriesId}>
            <Text style={styles.cardTitle}>{row.displayName}</Text>
            <Text style={styles.bodyText}>
              {ACTIVITY_WEEKDAYS[row.localWeekday]} · {activityTime(row.localStartMinute)} · {row.timing}
              {row.expectedDurationMin === null ? ' · duration unknown' : ` · ${row.expectedDurationMin} expected minutes`}
            </Text>
          </View>
        ))}
        <Text style={styles.bodyText}>
          These are your reported facts. This version shows them alongside the plan but does not silently
          move, add, remove, or intensify coach sessions.
        </Text>
      </Disclosure>
    ) : null
  );

  const renderEmphasisDisclosure = (): React.JSX.Element | null => {
    if (block === null || blockEmphasis === null) return null;
    const { inputs, report } = blockEmphasis;
    const hasRecordedSelection = (inputs?.focus?.muscles?.length ?? 0) > 0
      || inputs?.focus?.movementControl === true
      || inputs?.sport != null
      || inputs?.workload != null
      || (inputs?.goalMovements?.length ?? 0) > 0;

    return (
      <Disclosure
        label="WHY THIS PLAN LOOKS THE WAY IT DOES"
        hint="What your focus, goals and sport changed"
        testID="plan-emphasis-disclosure"
      >
        <EmphasisReportCard
          report={report}
          emptyText={hasRecordedSelection ? undefined : NO_EMPHASIS_EXPLANATION}
          testID="plan-emphasis"
        />
        <Text style={styles.bodyText}>
          This was recorded when the block was created and does not change if you edit your focus, goals or sport later. Those edits are used for your next block.
        </Text>
      </Disclosure>
    );
  };

  const openManageBlock = (): void => {
    setManageOpen(true);
    const sectionY = vector !== null ? optionalDetailsY.current : 0;
    scrollRef.current?.scrollTo({
      y: Math.max(0, sectionY + manageSectionOffsetY.current - theme.space[4]),
      animated: true,
    });
  };

  const openProgramPlanning = program?.status === 'active' || program?.status === 'review_due'
    ? () => setEditingProgram(true)
    : () => setShowChooser(true);

  const renderManageBlockSection = (): React.JSX.Element => (
    <View
      testID="manage-block-section"
      onLayout={(event) => { manageSectionOffsetY.current = event.nativeEvent.layout.y; }}
    >
      <Disclosure
        label="Manage block"
        hint={block === null ? 'Start your first block' : 'Block settings and regeneration'}
        open={manageOpen}
        onOpenChange={setManageOpen}
      >
        <View style={styles.disclosureContent}>
          {block !== null ? (
            <Text style={styles.captionText}>
              {block.objective.replace(/_/g, ' ')} block, started {block.startDate}
              {blockMeta !== null
                ? ` - ${blockMeta.schemaType}`
                : ''}
            </Text>
          ) : (
            <Text style={styles.captionText}>
              Coach will build from your objective, equipment, and weekly frequency.
            </Text>
          )}
          {blockMeta?.peakShifted === true && (
            <Text style={styles.peakShiftText}>
              Coach inserted a deload week before the peak because fatigue was high.
            </Text>
          )}
          {/* #171: with no block, "Start a new block" opens the chooser and
              never reads a loading structure, so the chips are not shown. */}
          {block !== null && (
            <>
              <Text style={styles.schemaLabel}>Choose a loading structure</Text>
              <View style={styles.schemaRow}>
                {SELECTABLE_SCHEMA_TYPES.map((type) => {
                  const selected = type === schema;
                  return (
                    <Pressable
                      key={type}
                      onPress={() => setSchema(type)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${SCHEMA_LABEL[type]} loading structure`}
                      style={[styles.schemaChip, selected && styles.schemaChipSelected]}
                    >
                      <Text style={[styles.schemaChipText, selected && styles.schemaChipTextSelected]}>
                        {SCHEMA_LABEL[type]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {!confirmRegenerate ? (
            <PrimaryButton
              label={block === null ? 'Start a new block' : 'Generate next block'}
              onPress={() => {
                if (block === null) {
                  setShowChooser(true);
                } else {
                  setConfirmRegenerate(true);
                }
              }}
              accessibilityLabel={block === null ? 'Start a new block' : 'Generate next block'}
            />
          ) : (
            <View style={styles.confirmation}>
              <Text style={styles.bodyText}>This archives the current block and starts the next one today.</Text>
              <PrimaryButton
                label="Generate next block now"
                onPress={() => {
                  setDetail(null);
                  generateNewBlock(schema);
                  setConfirmRegenerate(false);
                  setManageOpen(false);
                }}
                accessibilityLabel="Generate next block now"
              />
              <SecondaryButton label="Keep current block" onPress={() => setConfirmRegenerate(false)} accessibilityLabel="Keep current block" />
            </View>
          )}
        </View>
      </Disclosure>
    </View>
  );

  if (vector === null) {
    return (
      // The no-vector gate is an early return INSIDE the real screen, so the
      // route identity (coach-screen) is still asserted by tests even when
      // readiness data has not arrived yet.
      <ScrollView ref={scrollRef} style={styles.screen} contentContainerStyle={styles.gateContent} testID="coach-screen">
        {onOpenLibrary !== undefined && (
          <View style={styles.planTopActions}>
            <SecondaryButton
              label="Library"
              onPress={onOpenLibrary}
              accessibilityLabel="Open the exercise library"
              testID="plan-open-library"
            />
          </View>
        )}
        {halted && lastTriage !== null && lastTriage.kind === 'matched' && (
          <View style={[styles.card, styles.haltCard]}>
            <Text style={styles.eyebrow}>SAFETY</Text>
            <Text style={styles.cardTitle}>Stop training today</Text>
            {/* Halt-only wording (#178): never the entry's adjustment cue. */}
            <Text style={styles.bodyText}>{HALT_TODAY_TEXT}</Text>
            <HaltNextText style={styles.bodyText} />
            {lastTriage.directive.followUp !== null && (
              <Text style={styles.followUpText}>{lastTriage.directive.followUp}</Text>
            )}
          </View>
        )}
        {suspension != null && renderPauseCard()}
        {/* #221: the ended block's review does not need today's readiness.
            Same priority as the full screen's action row: a safety halt or
            an open session comes first, so neither rule changes here. */}
        {programBlockExpired && !halted && session === null && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>GOAL PROGRAM</Text>
            <Text style={styles.cardTitle}>Your block has ended</Text>
            <Text style={styles.bodyText}>
              Block {program.currentSequenceIndex} of {program.plannedBlockCount} has finished its four weeks.
            </Text>
            <PrimaryButton
              label={reviewContinuationLabel}
              onPress={reviewContinuation}
              accessibilityLabel="Review program continuation"
            />
          </View>
        )}
        {program?.status === 'review_due' && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>GOAL PROGRAM</Text>
            <Text style={styles.adjustedText}>{finishedProgramText}</Text>
            <PrimaryButton label="Reassess goal" onPress={archiveTrainingProgram} accessibilityLabel="Archive completed program and reassess goal" />
          </View>
        )}
        {nextProgramPreview !== null && renderNextProgramPreview(nextProgramPreview)}
        {block == null && !blockDetailsMissing && hasArchivedBlock && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>PERIODIZATION</Text>
            <Text style={styles.cardTitle}>Your previous block had ended.</Text>
            <Text style={styles.bodyText}>
              A short four-week block gives Coach a clear trajectory to follow.
            </Text>
            <PrimaryButton
              label="Start a new block"
              onPress={() => setShowChooser(true)}
              accessibilityLabel="Start a new block"
            />
          </View>
        )}
        {block == null && !blockDetailsMissing && !hasArchivedBlock && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>PERIODIZATION</Text>
            <Text style={styles.cardTitle}>Build your first block</Text>
            <Text style={styles.bodyText}>
              A short four-week block gives Coach a clear trajectory to follow.
            </Text>
            <PrimaryButton
              label="Start a new block"
              onPress={() => setShowChooser(true)}
              accessibilityLabel="Start a new block"
            />
          </View>
        )}
        {block != null && renderTrajectorySection()}
        {renderExistingActivitiesDisclosure()}
        {renderEmphasisDisclosure()}
        <View style={styles.card}>
          <Text style={styles.eyebrow}>COACH</Text>
          <Text style={styles.cardTitle}>Readiness is needed first</Text>
          <Text style={styles.bodyText}>
            {IS_BETA_BUILD
              ? "Sync telemetry before asking Coach to adjust today's plan."
              : "Sync telemetry or load the demo athlete before asking Coach to adjust today's plan."}
          </Text>
          {profile.training_age === 'beginner' ? (
            <Text style={styles.captionText}>Standalone routines unlock after the Beginner stage. Generated training remains available.</Text>
          ) : (
            <SecondaryButton
              label="Build a standalone routine"
              onPress={() => setEditingTemplate('new')}
              accessibilityLabel="Build a standalone routine template"
            />
          )}
          {/* #225: a save made from here returns here, so confirm it here. */}
          {routineActionMessage !== null && (
            <Text style={styles.captionText}>{routineActionMessage}</Text>
          )}
          {block !== null && (
            <SecondaryButton
              label={program == null ? 'Manage block' : 'Manage program'}
              onPress={program == null ? openManageBlock : openProgramPlanning}
              accessibilityLabel={program == null ? 'Manage current block' : 'Manage future program preferences'}
            />
          )}
        </View>
        {block !== null && program === null && renderManageBlockSection()}
        {suspension == null && renderPauseCard()}
      </ScrollView>
    );
  }

  /** Open "Something feels off" and bring it into view (#188, injury pause). */
  const openReportForm = (): void => {
    setReportOpen(true);
    scrollRef.current?.scrollTo({
      y: Math.max(0, disclosuresSectionY.current + reportDisclosureOffsetY.current - theme.space[4]),
      animated: true,
    });
  };

  const openNextSession = (): void => {
    if (nextPlanned === undefined) {
      if (program == null) openManageBlock();
      else setEditingProgram(true);
      return;
    }
    setDetailSource('four_week');
    setDetail({ summary: nextPlanned, slots: loadSessionSlots(nextPlanned.plannedSessionId) });
  };

  const startAndOpenSession = (): void => {
    if (sessionStartPendingRef.current || session !== null) return;
    sessionStartPendingRef.current = true;
    sessionIdBeforeStartRef.current = null;
    setSessionStartError(null);
    setAwaitingSessionStart(true);
    startSession();
  };

  // #200: the same derivation Today uses, so a planned session that is already
  // finalized as complete reads as done here too, not as still to start.
  // F-04: one stopped safely is closed for the day. The store would start any
  // further session as free_form, so Plan offers no start for it either.
  const todayKind = todayPlan === null ? null : deriveTodayState({
    today,
    hasActiveSession: session !== null,
    halted,
    todayPlan: {
      plannedSessionId: todayPlan.plannedSessionId,
      focus: todayPlan.focus,
      slotCount: todayPlan.slots.length,
    },
    blockSessions,
    hasActiveBlock: block !== null,
    hasArchivedBlock,
  }).kind;
  // The Today card also carries safety and session information. Suppress
  // only its empty-block content when details haven't loaded.
  const showTodayFocus = !blockDetailsMissing || halted || session !== null;
  const todayReport = halted ? null : current?.report;
  const todaySessionDone = todayKind === 'completed_today';
  const todaySessionStopped = todayKind === 'stopped_today';

  let todayTitle = 'Recovery day';
  let todayMessage = nextPlanned === undefined
    ? 'There is no session to complete today. Use the day to recover.'
    : `There is no session to complete today. Your next session is ${focusName(nextPlanned.focus)}.`;

  if (halted && isSessionReportStop(lastTriage)) {
    // #187: the day was closed by the athlete's own Stop report in a workout.
    todayTitle = 'Training is stopped for today';
    todayMessage = SESSION_REPORT_STOP_SENTENCE;
  } else if (halted) {
    todayTitle = 'Training is paused';
    todayMessage = 'Today\'s safety report paused training. Review it before doing more work.';
  } else if (session !== null) {
    todayTitle = 'Session in progress';
    todayMessage = 'Your active workout is ready to resume.';
  } else if (block === null) {
    todayTitle = hasArchivedBlock ? 'Your previous block had ended.' : 'Build your first block';
    todayMessage = 'A short four-week block gives Coach a clear trajectory to follow.';
  } else if (todaySessionDone && todayPlan !== null) {
    todayTitle = `Today: ${focusName(todayPlan.focus)} — done`;
    todayMessage = 'Today\'s session is recorded. Recover well.';
  } else if (todaySessionStopped && todayPlan !== null) {
    todayTitle = `${focusName(todayPlan.focus)} — stopped`;
    todayMessage = STOPPED_TODAY_TEXT;
  } else if (todayPlan !== null) {
    todayTitle = `Today: ${focusName(todayPlan.focus)}`;
    todayMessage = `${todayPlan.slots.length} ${todayPlan.slots.length === 1 ? 'movement is' : 'movements are'} planned. Start when you are ready.`;
  }

  return (
    <KeyboardAwareScrollView ref={scrollRef} style={styles.screen} contentContainerStyle={styles.screenContent} testID="coach-screen">
      {/* Header Wordmark */}
      <View style={styles.header}>
        <Text style={styles.wordmark}>pikeMethods</Text>
        {onOpenLibrary !== undefined && (
          <SecondaryButton
            label="Library"
            onPress={onOpenLibrary}
            accessibilityLabel="Open the exercise library"
            testID="plan-open-library"
          />
        )}
      </View>

      {/* Safety Halt Card if halted */}
      {halted && lastTriage !== null && lastTriage.kind === 'matched' && (
        <View style={[styles.card, styles.haltCard]}>
          <Text style={styles.eyebrow}>SAFETY</Text>
          <Text style={styles.cardTitle}>Stop training today</Text>
          {/* Halt-only wording (#178): never the entry's adjustment cue. */}
          <Text style={styles.bodyText}>{HALT_TODAY_TEXT}</Text>
          <HaltNextText style={styles.bodyText} />
          {lastTriage.directive.followUp !== null && (
            <Text style={styles.followUpText}>{lastTriage.directive.followUp}</Text>
          )}
        </View>
      )}

      {/* UI-10 A*: an active pause leads above the trajectory so the athlete
          immediately sees their place is held and how to resume or report. */}
      {suspension != null && renderPauseCard(openReportForm)}

      {blockArchivedNotice !== null && (
        <View style={styles.card}>
          <Text style={styles.eyebrow}>PERIODIZATION</Text>
          <Text style={styles.cardTitle}>{blockArchivedNotice}</Text>
        </View>
      )}

      {program != null && (
        <View style={styles.card}>
          <Text style={styles.eyebrow}>GOAL PROGRAM</Text>
          <Text style={styles.cardTitle}>Block {program.currentSequenceIndex} of {program.plannedBlockCount}</Text>
          <Text style={styles.bodyText}>Review boundary: {program.plannedEndDate}</Text>
          {program.status === 'review_due' && (
            <>
              <Text style={styles.adjustedText}>{finishedProgramText}</Text>
              <PrimaryButton label="Reassess goal" onPress={archiveTrainingProgram} accessibilityLabel="Archive completed program and reassess goal" />
            </>
          )}
        </View>
      )}

      {/* Today Focus Card */}
      {(showTodayFocus || todayReport != null || sessionStartError !== null) && <View style={styles.card}>
        {showTodayFocus && <View style={styles.cardHeaderRow}>
          <Text style={styles.eyebrow}>TODAY</Text>
          <View style={styles.statusBadge}>
            <Text style={styles.statusBadgeText}>
              {halted
                ? 'Training paused'
                : session !== null
                  ? 'Active session'
                  : todaySessionDone
                    ? 'Session done'
                    : todaySessionStopped
                    ? 'Stopped'
                    : todayPlan !== null
                      ? 'Planned session'
                      : block === null
                        ? 'Plan needed'
                        : 'Recovery day'}
            </Text>
          </View>
        </View>}
        {showTodayFocus && <Text style={styles.cardTitle}>{todayTitle}</Text>}
        {showTodayFocus && <Text style={styles.bodyText}>{todayMessage}</Text>}
        {showTodayFocus && current !== null && !halted && (todayPlan !== null || session !== null) && isPrescriptionReduced(current.vector, profile) && (
          <Text style={styles.adjustedText}>Coach adjusted today's plan.</Text>
        )}
        {/* #186: name the report shaping today and the change it applied. */}
        {todayReport != null && (
          <Text style={styles.adjustedText} testID="plan-report-line">{operativeReportLine(todayReport)}</Text>
        )}

        {showTodayFocus && <View style={styles.cardActionRow}>
          {halted ? (
            <PrimaryButton label="Review safety report" onPress={() => setReportViewOpen(true)} accessibilityLabel="Review safety report" />
          ) : session !== null ? (
            <PrimaryButton label="Open active session" onPress={() => onSessionStarted?.()} accessibilityLabel="Open active session" />
          ) : programBlockExpired ? (
            <PrimaryButton
              label={reviewContinuationLabel}
              onPress={reviewContinuation}
              accessibilityLabel="Review program continuation"
            />
          ) : block === null ? (
            program == null ? (
              <PrimaryButton
                label="Start a new block"
                onPress={() => setShowChooser(true)}
                accessibilityLabel="Start a new block"
              />
            ) : (
              <>
                <PrimaryButton
                  label="Set up a four-week block"
                  onPress={openProgramPlanning}
                  accessibilityLabel="Set up a four-week block"
                />
                <SecondaryButton
                  label="Start a new block"
                  onPress={() => setShowChooser(true)}
                  accessibilityLabel="Start a new block"
                />
              </>
            )
          ) : todayPlan !== null && !todaySessionDone && !todaySessionStopped ? (
            <PrimaryButton label="Start session" onPress={startAndOpenSession} accessibilityLabel="Start session" />
          ) : (
            <PrimaryButton
              label={nextPlanned === undefined ? 'Plan the next block' : 'Preview next session'}
              onPress={openNextSession}
              accessibilityLabel={nextPlanned === undefined ? 'Plan the next block' : 'Preview next session'}
            />
          )}
          {block !== null && (
            program?.status === 'active' ? (
              /* #172 / UI-10 A*: with an active program, deduplicate the two
                 identical future-preferences buttons into one clear route. */
              <SecondaryButton
                label="Change future blocks"
                onPress={openProgramPlanning}
                accessibilityLabel="Manage future program preferences"
              />
            ) : (
              <>
                <SecondaryButton
                  label={program == null ? 'Manage block' : 'Manage program'}
                  onPress={program == null ? openManageBlock : openProgramPlanning}
                  accessibilityLabel={program == null ? 'Manage current block' : 'Manage future program preferences'}
                />
                <SecondaryButton
                  label="Plan a new block"
                  onPress={() => setShowChooser(true)}
                  accessibilityLabel="Plan a new block"
                />
              </>
            )
          )}
        </View>}
        {sessionStartError !== null && (
          <Text
            style={styles.errorText}
            testID="plan-start-error"
            accessibilityRole="alert"
          >
            {sessionStartError}
          </Text>
        )}
      </View>}

      {reportViewOpen && (
        <SafetyReportView onClose={() => setReportViewOpen(false)} />
      )}

      {nextProgramPreview !== null && renderNextProgramPreview(nextProgramPreview)}

      {/* Four-week trajectory Section */}
      {!blockDetailsMissing && renderTrajectorySection()}

      {/* Idle pause stays collapsed below the trajectory so healthy lifters see
          the current action and calendar first (UI-10 A*). */}
      {suspension == null && renderPauseCard(openReportForm)}

      {/* Changed in this block: the autopilot changes stored when the active
          block was built. Hidden when there is nothing to show, because an
          empty list says nothing about what the next block will do. */}
      {block !== null && appliedLines.length > 0 && (
        <View style={styles.section}>
          <View style={styles.blockAdjustmentsPanel} testID="block-adjustments-panel">
            <CompactDescription label="Changed in this block" heading={<Text style={styles.blockAdjustmentsHeading}>Changed in this block</Text>}>
              <Text style={styles.blockAdjustmentsIntro}>
                These adjustments were applied when this block was built.
              </Text>
            </CompactDescription>
            <View style={styles.adjustmentsList}>
              {appliedLines.map((line) => (
                <View key={line.key} style={styles.adjustmentRow}>
                  <Text style={styles.adjustmentText}>{line.text}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      )}

      {/* Disclosures Section */}
      <View
        style={styles.section}
        onLayout={(event) => {
          disclosuresSectionY.current = event.nativeEvent.layout.y;
          optionalDetailsY.current = event.nativeEvent.layout.y;
          routineTemplatesLaidOut();
        }}
      >
        <Text style={styles.sectionTitle}>Optional details</Text>
        {renderExistingActivitiesDisclosure()}
        {renderEmphasisDisclosure()}
        <Disclosure label="Why today changed" hint="Adjustment source and limits">
          {current === null ? (
            <Text style={styles.captionText}>No extra adjustment is active for today.</Text>
          ) : (
            <View style={styles.disclosureContent}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Source</Text>
                <Text style={styles.infoValue}>{ADJUSTMENT_SOURCE_TEXT[current.source] ?? current.source}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Load</Text>
                <Text style={styles.infoValue}>{loadChangeText(current.vector.load_modifier)}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Sets</Text>
                <Text style={styles.infoValue}>{setChangeText(current.vector.set_modifier)}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>RPE cap</Text>
                <Text style={styles.infoValue}>{current.vector.rpe_cap.toFixed(1)}</Text>
              </View>
              {profileNotes.map((note) => (
                <Text key={note} style={styles.profileNoteText}>{note}</Text>
              ))}
            </View>
          )}
        </Disclosure>

        {todayPlan !== null && (
          <Disclosure label="Preview today's session" hint="Movement targets before you start">
            <View style={styles.disclosureContent}>
              <Text style={styles.captionText}>
                {focusName(todayPlan.focus)} - {phaseLabel(todayPlan.phase)}
              </Text>
              {todayPlan.slots.map((slot) => (
                <View key={slot.slotIndex} style={styles.slotRow}>
                  <View style={styles.slotMain}>
                    <Text style={styles.slotName}>{slot.movementName}</Text>
                    <Text style={styles.slotTarget}>{slotTarget(slot, oneRepMaxes, current?.vector ?? null)}</Text>
                    {slot.routineDecision !== undefined && (
                      <>
                        <Text style={styles.captionText}>
                          {slot.routineDecision.role.toUpperCase()}
                          {slot.routineDecision.family === null ? '' : ` · ${slot.routineDecision.family.replace('_', ' ')}`}
                          {slot.routineDecision.purpose === null ? '' : ` · ${slot.routineDecision.purpose.replace('_', '-')}`}
                          {slot.routineDecision.family === null ? '' : ` · ${slot.routineDecision.stressCoefficient.toFixed(2)}x coefficient · ${slot.routineDecision.equivalentVolume.toFixed(1)} equivalent reps`}
                        </Text>
                        {slot.routineDecision.adaptations.map((adaptation, index) => (
                          <Text key={index} style={styles.adjustedText}>Adaptation: {adaptation}</Text>
                        ))}
                      </>
                    )}
                    <AutopilotAttribution
                      slot={slot}
                      expanded={attributionSlotId === slot.plannedSlotId}
                      onPress={() => setAttributionSlotId((currentId) => currentId === slot.plannedSlotId ? null : slot.plannedSlotId)}
                    />
                  </View>
                </View>
              ))}
              {todayPlan.routineStress != null && (
                <View style={styles.disclosureContent} testID="today-routine-stress-review">
                  <Text style={styles.eyebrow}>ROUTINE DAY {todayPlan.routineStress.routineDayIndex} STRESS</Text>
                  {todayPlan.routineStress.familyDecisions.map((decision) => {
                    const sessionDecision = decision.sessions.find(
                      (sessionStress) => sessionStress.dayIndex === todayPlan.routineStress?.routineDayIndex,
                    );
                    return (
                      <View key={decision.family}>
                        <Text style={styles.slotName}>{decision.family.replace('_', ' ')}</Text>
                        <Text style={styles.captionText}>
                          Week {decision.initialStress.toFixed(1)} → {decision.finalStress.toFixed(1)}/{decision.weeklyBudget.toFixed(1)} · {decision.exposureCount} exposure{decision.exposureCount === 1 ? '' : 's'} · {decision.variationCount} distinct variation{decision.variationCount === 1 ? '' : 's'}
                        </Text>
                        {sessionDecision !== undefined && (
                          <Text style={styles.captionText}>
                            Session {sessionDecision.initialStress.toFixed(1)} → {sessionDecision.finalStress.toFixed(1)}/{sessionDecision.budget.toFixed(1)} · one family exposure across {sessionDecision.variationCount} variation{sessionDecision.variationCount === 1 ? '' : 's'}
                          </Text>
                        )}
                      </View>
                    );
                  })}
                  {todayPlan.routineStress.warnings.map((warning, index) => (
                    <Text key={`warning-${index}`} style={styles.adjustedText}>Warning: {warning}</Text>
                  ))}
                  {todayPlan.routineStress.recommendations.map((recommendation, index) => (
                    <Text key={`recommendation-${index}`} style={styles.captionText}>Recommendation: {recommendation}</Text>
                  ))}
                  {todayPlan.routineStress.adaptations.map((adaptation, index) => (
                    <Text key={`adaptation-${index}`} style={styles.adjustedText}>Adaptation: {adaptation}</Text>
                  ))}
                </View>
              )}
            </View>
          </Disclosure>
        )}

        <View
          style={styles.layoutMarker}
          onLayout={(event) => {
            routineTemplatesOffsetY.current = event.nativeEvent.layout.y;
            routineTemplatesLaidOut();
          }}
        />
        <Disclosure
          label="Routine templates"
          hint={profile.training_age === 'beginner'
            ? 'Stored templates can be deleted; use and editing unlock later'
            : 'Create, edit, and freeze custom routine templates'}
          open={routineTemplatesOpen}
          onOpenChange={setRoutineTemplatesOpen}
        >
          <View style={styles.disclosureContent}>
            {/* #223: the store refuses to freeze a routine over an active goal
                program, so "Use day N today" is not offered then. Said once
                here instead of after a tap that cannot work. */}
            {goalProgramActive && profile.training_age !== 'beginner' && (
              <Text style={styles.captionText}>
                Routines can't replace your goal program's sessions. Edit them here, and use them when no goal program is active.
              </Text>
            )}
            {routineTemplates.length === 0 ? (
              <Text style={styles.captionText}>No saved routine templates yet.</Text>
            ) : (
              routineTemplates.map((t) => (
                <View key={t.routineTemplateId} style={styles.slotRow}>
                  <View style={styles.slotMain}>
                    <Text style={styles.slotName}>{t.name}</Text>
                    <Text style={styles.slotTarget}>
                      {SCHEMA_LABEL[t.schemaType]} - {t.slots.length} {t.slots.length === 1 ? 'movement' : 'movements'} across {new Set(t.slots.map((slot) => slot.dayIndex)).size} day{new Set(t.slots.map((slot) => slot.dayIndex)).size === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <View style={styles.routineActions}>
                    {confirmRoutineAction?.routineTemplateId === t.routineTemplateId ? (
                      <>
                        <Chip
                          label={confirmRoutineAction.kind === 'delete'
                            ? 'Confirm delete'
                            : `Confirm day ${confirmRoutineAction.routineDayIndex ?? 1}`}
                          selected={false}
                          onPress={() => confirmSelectedRoutineAction(t)}
                        />
                        <Chip label="Cancel" selected={false} onPress={() => setConfirmRoutineAction(null)} />
                      </>
                    ) : (
                      <>
                        {profile.training_age !== 'beginner' && (
                          <>
                            {!goalProgramActive && [...new Set(t.slots.map((slot) => slot.dayIndex))].sort((a, b) => a - b).map((dayIndex) => (
                              <Chip
                                key={dayIndex}
                                label={`Use day ${dayIndex} today`}
                                selected={false}
                                onPress={() => requestRoutineAction('use', t.routineTemplateId, dayIndex)}
                              />
                            ))}
                            <Chip label="Edit" selected={false} onPress={() => setEditingTemplate(t)} />
                          </>
                        )}
                        <Chip label="Delete" selected={false} onPress={() => requestRoutineAction('delete', t.routineTemplateId)} />
                      </>
                    )}
                  </View>
                </View>
              ))
            )}
            {routineActionMessage !== null && (
              <Text style={styles.captionText}>{routineActionMessage}</Text>
            )}
            {profile.training_age === 'beginner' ? (
              <Text style={styles.captionText}>Generated training stays available while standalone routines are locked.</Text>
            ) : (
              <PrimaryButton
                label="+ Build new routine template"
                onPress={() => setEditingTemplate('new')}
                accessibilityLabel="Build new routine template"
              />
            )}
          </View>
        </Disclosure>

        {program == null && (
          renderManageBlockSection()
        )}

        {/* Deliberately OUTSIDE the `program == null` gate above. "Manage block"
            is hidden while a program is active, and
            freezeRoutineTemplateToPlannedSession refuses to run then as well --
            so nesting the unplanned start inside that gate left a program
            athlete on a rest day with no ad-hoc session path at all. Only block
            regeneration stays program-gated. */}
        {(block === null || todayPlan === null) && !halted && session === null && (
          <Disclosure label="Start without a planned session">
            <View style={styles.disclosureContent}>
              {emptyStartPromptOpen ? (
                <View style={styles.card} testID="empty-free-form-start-card">
                  <Text style={styles.cardTitle}>No session is ready to start</Text>
                  {!blockDetailsMissing && (
                    <>
                      <Text style={styles.bodyText}>
                        Open your plan to see your next session.
                      </Text>
                      <PrimaryButton
                        label="Go to Plan"
                        onPress={() => {
                          setEmptyStartPromptOpen(false);
                          setConfirmUnplannedStart(false);
                          nav?.setTab('coach');
                          // With a program the Manage block section is hidden, so open the program editor.
                          if (program != null) setEditingProgram(true);
                          else if (block === null) setShowChooser(true);
                          else openManageBlock();
                        }}
                        accessibilityLabel="Go to Plan"
                      />
                    </>
                  )}
                  <QuietAction
                    label="Cancel"
                    onPress={() => {
                      setEmptyStartPromptOpen(false);
                      setConfirmUnplannedStart(false);
                    }}
                    accessibilityLabel="Cancel"
                  />
                </View>
              ) : !confirmUnplannedStart ? (
                <>
                  <Text style={styles.captionText}>
                    This starts a session without the day's planned exercise order.
                  </Text>
                  <SecondaryButton
                    label="Start an unplanned session"
                    onPress={() => {
                      if (checkFreeFormStartIsEmpty()) {
                        setEmptyStartPromptOpen(true);
                        return;
                      }
                      setConfirmUnplannedStart(true);
                    }}
                    accessibilityLabel="Start an unplanned session"
                  />
                </>
              ) : (
                <>
                  <Text style={styles.bodyText}>Start a session without a planned workout?</Text>
                  <PrimaryButton
                    label="Start unplanned session"
                    onPress={() => {
                      if (checkFreeFormStartIsEmpty()) {
                        setEmptyStartPromptOpen(true);
                        return;
                      }
                      startAndOpenSession();
                    }}
                    accessibilityLabel="Start unplanned session"
                  />
                  <SecondaryButton label="Cancel" onPress={() => setConfirmUnplannedStart(false)} accessibilityLabel="Cancel" />
                </>
              )}
            </View>
          </Disclosure>
        )}

        <View onLayout={(event) => { reportDisclosureOffsetY.current = event.nativeEvent.layout.y; }}>
          <Disclosure
            label="Something feels off"
            hint="Add a subjective report only when you need Coach to adapt"
            open={reportOpen}
            onOpenChange={setReportOpen}
          >
            <View style={styles.disclosureContent}>
              {/* The reply to a report sits ABOVE the form, so it is in view
                  after Apply (#207). It says, in this order: what the report
                  matched, what changed today with the applied figures (after the
                  severity gate and the experience scaling), then the cue. Noted
                  replies omit cues from restrictive entries that were gated off. */}
              {lastTriage !== null && lastTriage.kind === 'positive' && (
                <View style={styles.reportResult} testID="report-result-noted">
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>Noted</Text>
                  </View>
                  {lastTriage.entryId !== undefined && (
                    <Text style={styles.captionText}>{`Matched: ${reportEntryName(lastTriage.entryId)}`}</Text>
                  )}
                  <Text style={styles.bodyText}>Today's plan is unchanged.</Text>
                  {notedReportShowsCue(lastTriage.entryId) && (
                    <Text style={styles.captionText}>{lastTriage.cue}</Text>
                  )}
                </View>
              )}
              {lastTriage !== null && lastTriage.kind === 'rejected' && (
                <View style={styles.reportResult}>
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>No change</Text>
                  </View>
                  <Text style={styles.captionText}>
                    {triageReady
                      ? "Coach did not match this to a known scenario, so today's plan is unchanged."
                      : "Matching is unavailable, so this report was not matched to a known scenario and today's plan is unchanged. Injury-language safety checks still apply."}
                  </Text>
                </View>
              )}
              {lastTriage !== null && lastTriage.kind === 'matched' && !lastTriage.directive.halt && (
                <View style={styles.reportResult} testID="report-result-adjusted">
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>Plan adjusted</Text>
                  </View>
                  {current?.report != null && (
                    <>
                      <Text style={styles.captionText}>{`Matched: ${reportEntryName(current.report.entryId)}`}</Text>
                      <Text style={styles.bodyText}>{reportEffectText(current.report.effect)}</Text>
                    </>
                  )}
                  <Text style={styles.captionText}>{lastTriage.directive.vector.coaching_cue}</Text>
                  {lastTriage.directive.followUp !== null && (
                    <Text style={styles.captionText}>{lastTriage.directive.followUp}</Text>
                  )}
                </View>
              )}
              {!triageReady && (
                <Text style={styles.captionText}>
                  Semantic matching is unavailable in this build. Injury-language safety checks still apply.
                </Text>
              )}
              <TextInput
                disableFullscreenUI
                style={styles.reportInput}
                value={reportText}
                onChangeText={(value) => {
                  if (value !== reportText) draftRevisionRef.current += 1;
                  setReportText(value);
                }}
                placeholder="For example: my knee feels sore when I squat"
                placeholderTextColor={theme.color.textLow}
                maxLength={500}
                multiline
                accessibilityLabel="Describe how your body feels today"
              />
              <Text style={styles.severityLabel}>Severity from 1 to 10</Text>
              <View style={styles.severityRow}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((severity) => {
                  const selected = reportSeverity === severity;
                  return (
                    <Pressable
                      key={severity}
                      onPress={() => {
                        if (severity !== reportSeverity) draftRevisionRef.current += 1;
                        setReportSeverity(severity);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`Severity ${severity} of 10`}
                      style={[
                        styles.severityChip,
                        selected && styles.severityChipSelected,
                      ]}
                    >
                      <Text style={[styles.severityText, selected && styles.severityTextSelected]}>{severity}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {(() => {
                const trimmedReport = reportText.trim();
                const keywordHaltReady = trimmedReport.length > 0 && scanRedFlags(trimmedReport).systemic;
                const submitKey = reportSeverity !== null ? `${trimmedReport}\n${reportSeverity}` : null;
                const keyInFlight =
                  submitKey !== null
                  && (reportActiveKeys.includes(submitKey)
                    || (reportInFlightKeyCounts.current.get(submitKey) ?? 0) > 0);
                const reportBusy =
                  (triaging || reportActiveKeys.length > 0) && (!keywordHaltReady || keyInFlight);
                return (
                  <PrimaryButton
                    label={reportBusy ? 'Checking report' : 'Apply report'}
                    disabled={trimmedReport.length === 0 || reportSeverity === null || reportBusy}
                    onPress={() => {
                      if (trimmedReport.length === 0 || reportSeverity === null || submitKey === null) return;
                      const busyNow = triaging || reportActiveKeys.length > 0 || reportInFlightCount.current > 0;
                      const thisKeyBusy = (reportInFlightKeyCounts.current.get(submitKey) ?? 0) > 0;
                      if (busyNow && (!keywordHaltReady || thisKeyBusy)) return;
                      const myEpoch = ++submitEpochRef.current;
                      const submittedDraftRevision = draftRevisionRef.current;
                      reportInFlightCount.current += 1;
                      reportInFlightKeyCounts.current.set(
                        submitKey,
                        (reportInFlightKeyCounts.current.get(submitKey) ?? 0) + 1,
                      );
                      setReportActiveKeys([...reportInFlightKeyCounts.current.keys()]);
                      let didSettle = false;
                      const settled = (): void => {
                        if (didSettle) return;
                        didSettle = true;
                        reportInFlightCount.current = Math.max(0, reportInFlightCount.current - 1);
                        const nextForKey = (reportInFlightKeyCounts.current.get(submitKey) ?? 1) - 1;
                        if (nextForKey <= 0) reportInFlightKeyCounts.current.delete(submitKey);
                        else reportInFlightKeyCounts.current.set(submitKey, nextForKey);
                        setReportActiveKeys([...reportInFlightKeyCounts.current.keys()]);
                      };
                      setReportNotSent(false);
                      // The text and severity clear only once the store has stored the report.
                      // Anything else keeps them on screen and says so, so nothing typed is lost.
                      try {
                        void reportSubjective(reportText, reportSeverity).then((stored) => {
                          settled();
                          if (submitEpochRef.current !== myEpoch) return;
                          if (stored !== true) { setReportNotSent(true); return; }
                          if (draftRevisionRef.current === submittedDraftRevision) {
                            setReportText('');
                            setReportSeverity(null);
                          }
                          // Bring the reply (above the form) into view (#207).
                          scrollRef.current?.scrollTo({
                            y: Math.max(0, disclosuresSectionY.current + reportDisclosureOffsetY.current - theme.space[4]),
                            animated: true,
                          });
                        }, () => {
                          settled();
                          if (submitEpochRef.current !== myEpoch) return;
                          setReportNotSent(true);
                        });
                      } catch {
                        settled();
                        if (submitEpochRef.current === myEpoch) setReportNotSent(true);
                      }
                    }}
                    accessibilityLabel={reportBusy ? 'Checking report' : 'Apply report'}
                  />
                );
              })()}
              {reportNotSent && (
                <Text style={styles.captionText} accessibilityRole="alert" testID="plan-report-not-sent">
                  {REPORT_NOT_SENT_TEXT}
                </Text>
              )}
            </View>
          </Disclosure>
        </View>
      </View>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.color.ink0,
  },
  screenContent: {
    padding: theme.space[4],
    gap: theme.space[4],
    paddingBottom: theme.space[6],
  },
  gateContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: theme.space[6],
    gap: theme.space[4],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
    marginBottom: theme.space[2],
  },
  planTopActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: theme.space[2],
  },
  wordmark: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  card: {
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    padding: theme.space[4],
    gap: theme.space[2],
  },
  haltCard: {
    marginBottom: theme.space[3],
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrow: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  cardTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  bodyText: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
  routineActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space[1],
    justifyContent: 'flex-end',
  },
  captionText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  errorText: {
    ...theme.font.label,
    color: theme.color.textHi,
    borderLeftWidth: 3,
    borderLeftColor: theme.color.textHi,
    paddingLeft: theme.space[2],
  },
  followUpText: {
    ...theme.font.body,
    color: theme.color.textMid,
  },
  adjustedText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  statusBadge: {
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
    paddingHorizontal: theme.space[2],
    paddingVertical: theme.space[1],
  },
  statusBadgeText: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
  },
  cardActionRow: {
    marginTop: theme.space[2],
    gap: theme.space[2],
  },
  section: {
    gap: theme.space[3],
  },
  /** Zero-height position marker inside a `section`; cancels the gap it adds. */
  layoutMarker: {
    marginBottom: -theme.space[3],
  },
  sectionTitle: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  emptyTrajectory: {
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    padding: theme.space[4],
    gap: theme.space[2],
  },
  thisWeekHeadingGroup: {
    flex: 1,
    gap: theme.space[1],
  },
  thisWeekList: {
    gap: theme.space[2],
  },
  weekDayCard: {
    minHeight: theme.touch.min,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[2],
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
  },
  weekDayCardRest: {
    backgroundColor: 'transparent',
  },
  weekDayCardToday: {
    borderColor: theme.color.chalk,
    borderLeftWidth: 4,
    borderLeftColor: theme.color.chalk,
  },
  weekDayCardExpanded: {
    borderColor: theme.color.textHi,
  },
  weekDayMain: {
    flex: 1,
    minWidth: 140,
    gap: theme.space[1],
  },
  weekDayDate: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  weekDayName: {
    ...theme.font.body,
    fontWeight: '700',
    color: theme.color.textHi,
  },
  weekDayRestName: {
    ...theme.font.body,
    color: theme.color.textMid,
  },
  weekDayRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.space[2],
  },
  weekDayTodayBadge: {
    borderWidth: 1,
    borderColor: theme.color.chalk,
    borderRadius: theme.radius.chip,
    paddingHorizontal: theme.space[2],
    paddingVertical: theme.space[1],
  },
  weekDayTodayBadgeText: {
    ...theme.font.eyebrow,
    color: theme.color.chalk,
  },
  weekDayStatus: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  weekContainer: {
    gap: theme.space[2],
  },
  weekRow: {
    minHeight: theme.touch.min,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: theme.space[1],
  },
  weekMeta: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[1],
  },
  weekTitle: {
    ...theme.font.label,
    color: theme.color.textHi,
  },
  weekPhaseRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexShrink: 1,
    maxWidth: '100%',
  },
  weekPhase: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
    flexShrink: 1,
  },
  dayScroll: {
    width: '100%',
  },
  dayRail: {
    flexGrow: 1,
    minWidth: TRAJECTORY_RAIL_MIN_WIDTH,
    flexDirection: 'row',
    gap: theme.space[1],
  },
  dayMark: {
    flex: 1,
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
    backgroundColor: theme.color.ink1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space[1],
  },
  dayMarkPressed: {
    backgroundColor: theme.color.pressed,
  },
  dayMarkRest: {
    backgroundColor: 'transparent',
    borderColor: theme.color.line,
  },
  dayMarkFinalized: {
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink1,
  },
  dayMarkMissed: {
    borderColor: theme.color.textLow,
    borderStyle: 'dashed',
    backgroundColor: 'transparent',
  },
  dayMarkToday: {
    borderColor: theme.color.chalk,
    borderLeftWidth: 4,
    borderLeftColor: theme.color.chalk,
    backgroundColor: theme.color.ink1,
  },
  dayMarkExpanded: {
    borderColor: theme.color.textHi,
  },
  dayMarkText: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
    textAlign: 'center',
    letterSpacing: 0,
  },
  dayMarkTextFinalized: {
    color: theme.color.textHi,
  },
  dayMarkTextMissed: {
    color: theme.color.textLow,
  },
  dayMarkTextToday: {
    color: theme.color.chalk,
  },
  dayMarkRestText: {
    ...theme.font.eyebrow,
    color: theme.color.line,
    textAlign: 'center',
    letterSpacing: 0,
  },
  trajectoryHint: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
    marginTop: theme.space[1],
  },
  sessionDetail: {
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    padding: theme.space[4],
    gap: theme.space[3],
  },
  sessionDetailTitle: {
    ...theme.font.cue,
    color: theme.color.textHi,
  },
  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.space[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.color.line,
  },
  slotMain: {
    flex: 1,
    gap: theme.space[1],
  },
  slotName: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
  slotDetails: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space[2],
  },
  slotValue: {
    ...theme.font.label,
    color: theme.color.textHi,
  },
  slotTarget: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  attribution: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
  },
  /** Both attribution disclosures are a bare "·" glyph at theme.font.label,
   *  whose laid-out box is far under theme.touch.min. hitSlop cannot fix that:
   *  React Native clips a child's extended touch region to the bounds of its
   *  ancestors, and these markers sit in label-height rows, so most of the slop
   *  fell outside the parent and was never dispatched — worst on Android. The
   *  target has to be REAL, so reserve a full theme.touch.min box and centre
   *  the glyph inside it. The row grows to 56pt; that is the cost of a tappable
   *  control, and it is paid deliberately rather than faked. */
  attributionTouchTarget: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attributionMarker: {
    ...theme.font.label,
    color: theme.color.textMid,
    paddingHorizontal: theme.space[1],
  },
  attributionText: {
    ...theme.font.label,
    color: theme.color.textMid,
    flex: 1,
  },
  blockAttribution: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
    marginTop: theme.space[1],
  },
  disclosureContent: {
    gap: theme.space[3],
    paddingTop: theme.space[2],
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.space[1],
  },
  infoLabel: {
    ...theme.font.body,
    color: theme.color.textMid,
  },
  infoValue: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
  profileNoteText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  peakShiftText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  schemaLabel: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  schemaRow: {
    flexDirection: 'row',
    gap: theme.space[2],
  },
  schemaChip: {
    flex: 1,
    minHeight: theme.touch.min,
    borderRadius: theme.radius.chip,
    borderWidth: 1,
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  schemaChipSelected: {
    borderColor: theme.color.textHi,
    backgroundColor: theme.color.textHi,
  },
  schemaChipText: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
  },
  schemaChipTextSelected: {
    color: theme.color.ink0,
  },
  confirmation: {
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    padding: theme.space[3],
    gap: theme.space[3],
  },
  reportInput: {
    minHeight: 82,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink0,
    color: theme.color.textHi,
    fontSize: theme.font.body.fontSize,
    lineHeight: theme.font.body.lineHeight,
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[3],
    textAlignVertical: 'top',
  },
  severityLabel: {
    ...theme.font.label,
    color: theme.color.textHi,
  },
  severityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space[2],
  },
  severityChip: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    borderRadius: theme.radius.chip,
    borderWidth: 1,
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  severityChipSelected: {
    borderColor: theme.color.textHi,
    backgroundColor: theme.color.textHi,
  },
  severityText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  severityTextSelected: {
    color: theme.color.ink0,
  },
  reportResult: {
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
    paddingTop: theme.space[3],
    gap: theme.space[2],
  },
  overrideBadge: {
    // A long reason wraps inside the badge instead of crowding the movement details.
    flexShrink: 1,
    maxWidth: '50%',
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
    paddingHorizontal: theme.space[2],
    paddingVertical: theme.space[1],
    backgroundColor: theme.color.ink1,
  },
  overrideBadgeText: {
    ...theme.font.eyebrow,
    // The reason is shown verbatim (DEVIATION_LOG APRE ruling), so no forced capitals.
    textTransform: 'none',
    color: theme.color.textMid,
  },
  trajectoryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.space[2],
  },
  fixedBadge: {
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
    paddingHorizontal: theme.space[2],
    paddingVertical: theme.space[1],
    backgroundColor: theme.color.ink1,
  },
  fixedBadgeText: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
    letterSpacing: 1.2,
  },
  blockAdjustmentsPanel: {
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.sheet,
    padding: theme.space[4],
    gap: theme.space[2],
  },
  blockAdjustmentsHeading: {
    ...theme.font.cue,
    color: theme.color.textHi,
  },
  blockAdjustmentsIntro: {
    ...theme.font.label,
    color: theme.color.textMid,
    lineHeight: 20,
  },
  adjustmentsList: {
    gap: theme.space[2],
    paddingTop: theme.space[1],
  },
  adjustmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.space[1],
    borderBottomWidth: 1,
    borderBottomColor: theme.color.line,
  },
  adjustmentText: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
});
