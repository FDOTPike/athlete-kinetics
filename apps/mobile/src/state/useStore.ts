/**
 * useStore.ts — Zustand store bridging op-sqlite (synchronous JSI) and the UI.
 *
 * Design rules:
 *   * The native DB handle is a module-level singleton, NOT store state —
 *     it is non-serializable and must never trigger re-renders.
 *   * All DB calls are executeSync: op-sqlite point lookups/inserts are
 *     sub-millisecond over JSI, so there is no loading flicker to manage and
 *     a logged set is durable before the button finishes its press state.
 *   * The store reads ONLY the materialized state_vector (single-row PK
 *     lookups — same read surface as the SLM) and writes ONLY through the
 *     DAO statements below, which mirror packages/core-db.
 */
import { theme } from '../theme/theme';
import { create } from 'zustand';
import type { DB } from '@op-engineering/op-sqlite';
import {
  DEMO_DAYS, MATERIALIZE_STATE_VECTOR_SQL,
  SPO2_FOLD_SQL,
  SPO2_TRIM_SQL,
  archiveActiveTrainingBlock,
  archiveFinishedTrainingProgram,
  closeKineticsDb,
  demoDates,
  generateDemoHistory,
  insertTrainingProgram,
  linkTrainingBlockProgram,
  mapBaseProgramFocus,
  migrate,
  openKineticsDb,
  updateTrainingProgramEndDate,
  writeProgramAdvancedControl,
  type DemoSql,
} from '@ak/core-db';
import { DEFAULT_MANUAL_PINS, clearAllManualPins, deleteAthleteManualPins, getAthleteManualPins, resetAthleteManualPins, setAthleteManualPin, type LastLoggedSetDetail, type ManualPinKey, type ManualPins } from './manualPins'; import { computeLatestComparableChange, type LatestComparableChange } from './progressComparison';
import {
  activeEntry,
  addAthlete,
  removeAthlete as regRemoveAthlete,
  renameAthlete as regRenameAthlete,
  setAdvancedToolsUnlocked as regSetAdvancedToolsUnlocked,
  setActiveAthlete,
  type AthleteEntry,
} from './athleteRegistryCore';
import { loadRegistry, saveRegistry } from './athleteRegistry';
import { activeDataMutationLeaseCount, athleteDataBootAllowed, tryAcquireDataMutationLease } from './dataMaintenanceLock';
import { uiTestTrace } from '../diagnostics/uiTestTrace';
import {
  createHealthSupportStore, SUPPORT_HELD_MESSAGE, SUPPORT_UNAVAILABLE_MESSAGE,
  type SupportDetails, type SupportFacts, type SupportInstructionInput,
} from './healthSupportStore';
import type {
  HealthSupportPreferenceKind, HealthSupportNoteKind, HealthSupportReviewState,
  HealthSupportScope, PersonalizedAdviceTarget, TrainingSupportDecision,
} from '@ak/inference';
import {
  inventoryFromRowCell,
  inventoryFromSnapshot,
  inventoryToSnapshot,
} from './equipmentInventory';
import {
  executeDirectLoadPreferenceSave,
  loadPreferenceWriteRefusal,
  executeProfileLoadSave,
  persistLoadPreferenceRow,
  persistProfileFields,
  planProfileLoadTransition,
  readActiveLoadPreference,
} from './loadPreferenceStore';
import {
  EMPTY_ACTIVITY_LEDGER,
  completeActivityOccurrence as completeActivityOccurrenceInDb,
  endActivitySeries as endActivitySeriesInDb,
  readActivityLedger,
  saveOneOffActivity as saveOneOffActivityInDb,
  saveWeeklyActivity as saveWeeklyActivityInDb,
  setActivityOccurrenceState as setActivityOccurrenceStateInDb,
  type ActivityLedgerSnapshot,
  type CompleteActivityInput,
  type OneOffActivityInput,
  type WeeklyActivityInput,
} from './activityStore';
import { NON_EQUIPMENT_ACCESS_CONFLICT_MESSAGE } from './accessConflictCopy';
import {
  buildPatternWindow,
  addDaysIso,
  normalizeProgramHorizon,
  programHorizonAnchor,
  composeRoutineMicrocycle,
  contextualRoutineRoles,
  computeNeutralSwapOptions,
  computeSubstitutions,
  NON_PATHOLOGICAL_SWAP_CAUSES,
  DEFAULT_LONGITUDINAL_AUTOPILOT_POLICY,
  DEFAULT_PROFILE,
  detectFlaws,
  evaluateLongitudinalAutopilot,
  type LongitudinalBlockEvidence,
  applyLoadModifier,
  applyPrescriptionToSlot,
  derivePrescription,
  isPrescriptionReduced,
  ENERGY_SYSTEMS,
  EQUIPMENT_ITEMS,
  evaluateReturn,
  RETURN_OPTIONS,
  STANDARD_EQUIPMENT_ITEMS,
  EXPERIENCE_SEVERITY,
  generateBlock,
  groupRoutineTemplateDays,
  accessContextForBlockFocus,
  movementFitsFocusDay,
  historyContentFingerprint,
  parseHistoryImport,
  defaultProgramDayIndices,
  programFocuses,
  OBJECTIVES,
  PROGRESSION_METHODS,
  TRAINING_AGES,
  isNoOpGuardrail,
  isDifficultyAllowed,
  isRoutineRoleSnapshotExecutable,
  routineMajorRpeForWeek,
  JOINTS,
  PATTERN_JOINTS,
  loadCodebase,
  MACRO_BLOCKS,
  type SuspensionEpisode,
  type SuspensionReason,
  macroPhaseOf,
  programMacroIndex,
  BLOCK_FOCI,
  MOVEMENT_PREFERENCE,
  MOVEMENT_PREFIXES,
  RED_FLAG_PAIN,
  RED_FLAG_SYSTEMIC,
  resolveReport,
  resolveReportWithSafetyReader,
  resolveMovementAvailability,
  triage,
  type CapabilityEdge,
  type CapabilityEvidence,
  type DaySwapOption,
  type MovementAvailability,
  type MovementAccessContext,
  type ExecutableMovementAccessContext,
  type NeutralSwapCause,
  type NeutralSwapOption,
  type SwapCause,
  type SwapScope,
  type RoutineRole,
  type RoutineAssistanceContract,
  type RoutineFamilyStressDecision,
  type RoutineLiftFamilyContract,
  type RoutineLegacyRoleAllowance,
  type RoutineSessionFamilyStress,
  type RoutineStressPurpose,
  type DifficultyRating,
  type Embedder,
  type SafetyReader,
  type SafetyReaderPrediction,
  type ReturnAction,
  type BlockPlan,
  type BlockFocus,
  type BlockLongitudinalControl,
  type ProgramDayPreference,
  type ProgramRoutineDayAssignment,
  type ProgramScheduleMode,
  type ProgramSlotOverride,
  type FutureSlot,
  type GeneratorMovement,
  type Guardrail,
  type Joint,
  type HistoryParseResult,
  type LoadedCodebase,
  type MacroPhase,
  type MovementPattern,
  type MovementPrefix,
  type EquipmentItem,
  implementAvailable,
  type MovementPrefixCondition,
  type MovementPreference,
  type NiggleInput,
  type PhraseCodebase,
  type SubstitutionInput,
  type SubstitutionMovement,
  type SubstitutionResult,
  type PhraseEntry,
  calculateEffectiveLoad,
  CAPABILITY_EVIDENCE_WINDOW_DAYS,
  conditionApplies,
  resolveActiveRung,
  type RungResolution,
  targetLoadKg,
  evaluateSessionOutcome,
  evaluateAfterTheFactOutcome,
  isDirectiveHalt,
  SESSION_FEEL_REASONS,
  meanRpeDrift,
  shouldAskSessionFeel,
  validateSessionFeel,
  advance as advanceSessionRunner,
  currentSlot as currentRunnerSlot,
  deserializeRunner,
  replaceSlotAfterLoggedSets,
  serializeRunner,
  startRunner,
  runnerTierForTrainingAge,
  type RunnerHaltReason,
  type RunnerState,
  type RunnerTarget,
  type SessionOutcomeDecision,
  type SessionOutcomeKind,
  type SessionFeelDraft,
  type SessionFeelKind,
  type SessionFeelProblem,
  type SessionFeelReason,
  type SessionFeelRecord,
  type SessionOutcomeInput,
  type SessionOutcomeOriginKind,
  type SessionOutcomeProvenanceKind,
  type Prescription,
  type ProfileContext,
  type SchemaType,
  type SessionDirective,
  type StateVectorRow,
  type TriageResult,
  type UserProfile,
  ADVISORY_KINDS,
  ANCHOR_MOVEMENT_NAMES,
  LOAD_SOURCES,
  defaultLoadPreference,
  resolveLoadSelection,
  transitionLoadPreference,
  type AdvisoryKind,
  type LoadPreference,
  type LoadSelection,
  type LoadSource,
  countdownMacroBlockIndex,
  resolveCompetitionCountdownHorizon,
  type PlannedSlotBackOff,
} from '@ak/inference';

export type { MovementAvailability };
export type { LoadPreference, LoadSelection, LoadSource, PlannedSlotBackOff } from '@ak/inference';
export type { NeutralSwapCause, NeutralSwapOption, SwapCause, SwapScope } from '@ak/inference';
export { applyLoadModifier, applyPrescriptionToSlot, isPrescriptionReduced } from '@ak/inference';

/** What the load entry was seeded with for the set being logged, as the session
 *  screen held it (071). `shownLoadKg` null means the field was blank and the
 *  athlete had to choose; 0 is a real zero. A record only: nothing reads it. */
export interface SetLoadShown {
  source: LoadSource;
  shownLoadKg: number | null;
  advisoryKg: number | null;
  advisoryKind: AdvisoryKind | null;
}

/** The seed as it may be stored, or null when it is absent or malformed. A
 *  malformed seed is left unrecorded: it must never stop a set being logged,
 *  and a row is never invented from a default. */
export const storableLoadShown = (shown: SetLoadShown | null | undefined): SetLoadShown | null => {
  if (shown === null || shown === undefined) return null;
  const kgOk = (kg: number | null): boolean => kg === null || (typeof kg === 'number' && Number.isFinite(kg) && kg >= 0);
  if (!LOAD_SOURCES.includes(shown.source)) return null;
  if (!kgOk(shown.shownLoadKg) || !kgOk(shown.advisoryKg)) return null;
  if ((shown.advisoryKg === null) !== (shown.advisoryKind === null)) return null;
  if (shown.advisoryKind !== null && !ADVISORY_KINDS.includes(shown.advisoryKind)) return null;
  return { source: shown.source, shownLoadKg: shown.shownLoadKg, advisoryKg: shown.advisoryKg, advisoryKind: shown.advisoryKind };
};
import {
  PREPARATION_FLOOR_MIN,
  PREPARATION_HELD_MOVEMENT_IDS,
  buildPersonalisedPreparationProtocol,
  buildPreparationProtocol,
  estimateSessionTime,
  isTerminalPreparationStatus,
  isWarmupSessionType,
  preparationItemJoints,
  preparationPlanningMinutes,
  resolveActiveWarmupPreset,
  resolvePreparationOutcome,
  type PreparationOmissionReason,
  type PreparationProtocol,
  type WarmupPreset,
  type WarmupPresetDraft,
  type WarmupSessionOverride,
  type WarmupSessionType,
} from '@ak/inference';
import {
  beginSessionPreparation,
  deleteAllSessionPreparation,
  deleteSessionPreparation,
  finishSessionPreparation,
  insertSessionPreparation,
  preparationOpenForSession,
  readPreparationSummary,
  readSessionPreparation,
  recordSessionPreparationItem,
  stopOpenSessionPreparation,
  type ActivePreparation,
  type PreparationItemWrite,
  type PreparationSummary,
} from './preparationStore';
export type { ActivePreparation, PreparationItemRecord, PreparationItemWrite, PreparationSummary } from './preparationStore';
import {
  deleteWarmupPreset as deleteWarmupPresetInDb,
  readPlannedSessionWarmupOverrides,
  readWarmupPresets,
  readWarmupSessionTypeAssignments,
  saveWarmupPreset as saveWarmupPresetInDb,
  setPlannedSessionWarmupOverride as setPlannedSessionWarmupOverrideInDb,
  setWarmupSessionTypeAssignment as setWarmupSessionTypeAssignmentInDb,
} from './warmupPresetStore';
export type {
  WarmupPreset,
  WarmupPresetDraft,
  WarmupPresetItem,
  WarmupPresetItemDraft,
  WarmupPurpose,
  WarmupSessionOverride,
  WarmupSessionType,
  WarmupWeaknessTarget,
} from '@ak/inference';
import {
  MAX_ACTIVE_GOALS,
  normalizeFocusSelection,
  validateSmartGoal,
  buildProgramEmphasis,
  resolveSportWorkload,
  validateSportProfile,
  type FocusSelection,
  type GoalMovementLink,
  type ProgramEmphasis,
  type SmartGoalDraft,
  type SportProfile,
  type SportProfileDraft,
  type SportWorkload,
} from '@ak/inference';
import {
  deleteAllGoalObservations,
  deleteGoalObservation,
  insertAthleteGoal,
  insertGoalObservation,
  readAthleteFocus,
  readAthleteGoals,
  readMovementMuscleRoles,
  reviseAthleteGoal,
  setAthleteGoalStatus,
  writeAthleteFocus,
  type GoalStatus,
  type StoredFocus,
  type StoredGoal,
} from './focusGoalStore';
export type { GoalStatus, StoredFocus, StoredGoal, StoredGoalObservation } from './focusGoalStore';
import {
  clearBlockEmphasis,
  clearSportProfile,
  deleteBlockEmphasisFor,
  insertBlockEmphasis,
  readBlockEmphasis,
  readGoalMovementLinks,
  readScheduledSportSessions,
  readSportProfile,
  setGoalMovementLink,
  writeSportProfile,
  type StoredBlockEmphasis,
  type StoredSportProfile,
} from './sportStore';
export type { StoredBlockEmphasis, StoredSportProfile } from './sportStore';

/** Identifies the athlete and store context an onboarding draft was started
 *  for. A draft may only be committed to exactly that athlete's database. */
export interface OnboardingBinding {
  readonly athleteId: string;
  readonly contextRevision: number;
}

/** Everything the first-run interview collects beyond the profile fields. All
 *  of it commits in the SAME transaction as the profile, or none of it does. */
export interface OnboardingExtras {
  /** Captured when the interview started (beginOnboardingDraft). */
  readonly binding?: OnboardingBinding;
  /** The answer to "Is there an area that you want to work on?". */
  readonly focus?: { readonly bundleId: string | null; readonly muscles: readonly string[] };
  /** A detailed goal, or null/absent when the athlete chose focus only. */
  readonly goal?: SmartGoalDraft | null;
  /** The exercise that goal is about, when the athlete named one. */
  readonly goalMovementId?: number | null;
  /** The sport answer, or null/absent when the athlete plays no sport. */
  readonly sport?: SportProfileDraft | null;
  /** One-rep maxes from the optional onboarding step (issue #218), written to
   *  the same one_rep_max rows Profile writes, in the same save. */
  readonly oneRepMaxes?: readonly { readonly movementId: number; readonly kg: number }[];
  /**
   * #217: movements the athlete said they have trained before ("Have you
   * trained these before?"). Each is written exactly as the Library's chip
   * writes it, and only where that chip could write it for the saved profile
   * (priorExperienceWouldClear); the rest are ignored. Training age alone
   * never adds one.
   */
  readonly priorExperienceMovementIds?: readonly number[];
}

export const ONBOARDING_STALE_MESSAGE = 'This setup was started for a different athlete, so nothing was saved. Start the setup again for the athlete shown now.';

export const REASON_TEXT_MAP: Record<'tier' | 'equipment' | 'safety' | 'capability', string> = {
  tier: 'not for your experience level yet',
  equipment: "needs equipment you don't have",
  safety: 'held back by a reported niggle',
  capability: 'build the movement below it first',
};

export const formatTeachingOnlyReason = (verdict: MovementAvailability | undefined): string => {
  if (verdict === undefined) return 'Access cannot be verified right now.';
  if (verdict.reasons.length === 0) return 'Teaching only';
  const humanReasons = verdict.reasons.map((reason) => {
    if (reason !== 'capability') return REASON_TEXT_MAP[reason];
    if (verdict.separateAttestationRequired) return 'requires separate movement approval';
    if (verdict.confirmationWouldClear) return 'you can add it if you have trained it before';
    return REASON_TEXT_MAP.capability;
  }).join('; ');
  return `Teaching only — ${humanReasons}`;
};
// Codebase + pre-embedded vectors ride in the JS bundle (~1 MB total);
// relative imports resolve via metro watchFolders / tsc include.
import type { BiometricsBridge } from '@ak/biometrics';
import { groupSummaryExercises, type LoadBasis, type SessionReportFact, type SkippedExercise } from './sessionSummary';
import { SESSION_REPORT_STOP_ENTRY, sessionReportStopText } from './sessionReportStop';
import { CHEST_STOP_ENTRY_ID } from './haltCopy';
import {
  priorExperienceWouldClear,
  type PriorExperienceDeclarationOptions,
} from './priorExperience';

export { priorExperienceWouldClear, anchorDisplayName, type PriorExperienceDeclarationOptions } from './priorExperience';
import phraseCodebaseJson from '../../../../packages/inference/assets/phrase-codebase.json';
import phraseVectorsJson from '../../../../packages/inference/assets/phrase-codebase.vectors.json';
import { routeQuestion, type QuestionIndex, type QuestionResult } from '../../../../packages/inference/src/semantic/questionRouter';
import { packVectors } from '../../../../packages/inference/src/semantic/cosine';
import { scanRedFlags } from '../../../../packages/inference/src/semantic/redFlag';
import { reportEffectBetween, type ReportEffect } from './reportCopy';
import { loadCopyFactsFor, type LoadCopyFacts } from './loadCopyFacts';
export type { LoadCopyFacts } from './loadCopyFacts';

// ---------------------------------------------------------------------------
// Shared dark palette (sweaty-hands UI: high contrast, zero decoration)
// ---------------------------------------------------------------------------
// pikeMethods visual system (theme.ts is canonical; this legacy palette is
// remapped onto it so every existing screen reskins at once). The old
// traffic-light keys are DEPRECATED aliases: no red/amber/green exists in the
// design — halts and finishes carry equal weight by construction. Screen-level
// work orders retire these aliases; new code imports { theme } directly.
export const palette = {
  bg: theme.color.ink0,
  surface: theme.color.ink1,
  line: theme.color.line,
  text: theme.color.textHi,
  dim: theme.color.textMid,
  faint: theme.color.textLow,
  chalk: theme.color.chalk,
  onChalk: theme.color.onChalk,
  /** @deprecated traffic-light era — now the single accent. */
  green: theme.color.chalk,
  /** @deprecated traffic-light era — now neutral secondary. */
  amber: theme.color.textMid,
  /** @deprecated traffic-light era — now plain high-emphasis text. */
  red: theme.color.textHi,
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export type MovementMediaStatus = 'planned' | 'external_fallback' | 'ready';

export interface MovementMediaRef {
  assetKey: string;
  status: MovementMediaStatus;
  revision: number;
  fallbackUrl: string | null;
}

export interface Movement {
  movement_id: number;
  name: string;
  pattern: string;
  is_compound: boolean;
  /** movement_beginner_whitelist membership — an Intermediate staple a
   *  beginner may see/be prescribed (plan P16 S4). */
  beginnerOk: boolean;
  /** movement_logging_mode: 'time' movements log seconds, everything else
   *  logs reps (018; no row = 'reps'). */
  loggingMode: 'reps' | 'time';
  /** Curated reference content. Empty text remains deliberately honest until
   * a reviewed movement-library migration supplies it. */
  instructions: string;
  cues: string;
  media: MovementMediaRef | null;
  targetMuscles: string[];
  coachingIntent: string | null;
  /** Frozen into slots at plan/session creation; never read as a live dose. */
  timePolicy: { defaultSets: number; targetSeconds: number } | null;
  /** Equipment items this movement needs (movement_equipment rows). */
  required: string[];
  /** movement_detail.base_name — the normalized pattern the prefix engine
   *  prepends onto (e.g. 'Bench Press'); falls back to `name` when no 010
   *  detail row exists. */
  baseName: string;
  /** movement_detail.supported_prefixes — the per-movement implement dropdown
   *  (a subset of MOVEMENT_PREFIXES). Empty when bodyweight/undetailed. */
  supportedPrefixes: MovementPrefix[];
  /** movement_detail.difficulty_rating; defaults to Intermediate. */
  difficulty: DifficultyRating;
  /** movement_preference.preference — thumbs sentiment. 0/neutral when no row
   *  exists (the 010 invariant: neutral is the ABSENCE of a row). */
  preference: MovementPreference;
  /** Authored progression metadata. Null means no ordered skill chain. */
  progressionGroup: string | null;
  progressionRank: number | null;
  /** movement_scope (049) — a training scope that cuts ACROSS `pattern`.
   *  'full_body' marks a movement the generator prefers at a full-body
   *  session's dedicated scope slot. Null = not scoped (no row). */
  scope: 'full_body' | null;
  /** movement_sport_tracking membership. */
  sportTracking: boolean;
  /** movement_taxonomy.implement (008 / 056). */
  implement: string | null;
}


export interface CoachMovementAccessContext {
  edges: CapabilityEdge[];
  evidence: CapabilityEvidence[];
  attestedEdgeKeys: string[];
  safetyExcludedMovementIds: number[];
  priorExperienceMovementIds: number[];
}

/** STRICT boolean equipment filter: available iff every required item is in
 *  the athlete's inventory. No-equipment movements are always available. */
export const isMovementAvailable = (
  m: Movement,
  inventory: readonly string[],
): boolean => m.required.every((item) => inventory.includes(item));

export interface LoggedSet {
  set_id: number;
  movement_id: number;
  movement_name: string;
  set_index: number;
  reps: number;
  load_kg: number;
  rpe: number | null;
  tonnage_kg: number;
  session_plan_slot_id: number | null;
  timeS: number | null;
  bandLevel: number | null;
}

/** Optional metric edits. A duration remains positive; a band level can be
 * cleared when the athlete corrects the implement used for that set. */
export interface SetMetricPatch {
  timeS?: number;
  bandLevel?: number | null;
}

export interface ActiveSession {
  sessionId: number;
  date: string;
  startedAtMs: number;
  sets: LoggedSet[];
}

export interface TrendPoint {
  date: string;
  readiness_score: number;
}

export type BootStatus = 'booting' | 'ready' | 'error';
/** Outcome of a demo-athlete load: seeded fresh, or refused because real
 *  training history already exists (which the load must never touch). */
export type DemoLoadResult = 'loaded' | 'blocked_existing_data';

/** One finalized session on the Progress list (#201). */
export interface RecentSessionOutcome {
  sessionId: number;
  outcomeKind: string;
  finalizedAtMs: number;
  focus: string | null;
  originKind: string;
  exerciseCount: number;
  loggedSetCount: number;
}

export type TriageOutcome =
  | { kind: 'rejected' }
  /** Positive sentiment: identity pass-through, nothing changes — the UI
   *  shows a minimal acknowledgment, never a guardrail card. */
  | {
    kind: 'positive';
    cue: string;
    /** The matched entry, so the reply can name it in plain words (#207). */
    entryId?: string;
  }
  | {
    kind: 'matched';
    directive: SessionDirective;
    /** The day a chest-symptom report stopped training, whichever stop is the
     *  operative one; null when none did. Its advice stays for as long as the
     *  stop lasts (D-1), and never moves to another day's stop. */
    chestStopDay: string | null;
  };

/** Today's reports as the derivation reads them, and the chest-stop day (D-1). */
interface TodaysReports {
  readonly reports: { entry: PhraseEntry; severity: number | null; wasHalt: boolean }[];
  readonly chestStopDay: string | null;
}

/** Per-profile utility-first presentation preferences (023). A null mode is
 * intentionally resolved at session start from the athlete tier. */
export type SessionMode = 'guided' | 'self_directed';
export type ReadinessDetail = 'summary' | 'full';
export type TextScale = 'system' | 'large' | 'extra_large';
export interface UiPreferences {
  sessionModeOverride: SessionMode | null;
  readinessDetail: ReadinessDetail;
  restTimerEnabled: boolean;
  textScale: TextScale;
  descriptionMode: 'compact' | 'expanded';
}

/** A personal, ordinal band ladder. Labels belong to the athlete; no colour is
 * ever treated as a universal load. */
export interface BandLadderLevel {
  level: number;
  label: string;
}

/** A frozen set target is explicit: a session never infers that a timed slot
 * should become a rep slot after a policy update. */
export type SlotTarget =
  | { kind: 'reps'; reps: number }
  | { kind: 'time'; seconds: number };
/** One slot in the active session's workout plan. */
/** How a session slot's frozen prescription was obtained (Fix-1 provenance). */
export type SlotProvenanceKind =
  | 'planned' | 'substituted' | 'day_swapped' | 'added' | 'free_form';

export interface PlanSlot {
  sessionPlanSlotId: number;
  movementId: number;
  plannedSets: number;
  plannedReps: number | null;
  /** 023 target sidecar projected into the session plan. plannedReps remains
   * for compatibility with legacy callers; target is the authoritative UI dose. */
  target: SlotTarget;
  /** Provenance of the frozen target, captured at plan creation. */
  provenanceKind: SlotProvenanceKind;
  /** Exact prescribed target RPE the athlete was shown, or null (no evidence). */
  targetRpe: number | null;
  /** planned_slot this slot descends from, or null (added/free_form). */
  sourcePlannedSlotId: number | null;
  originalMovementId: number | null;
  originalSessionDate: string | null;
  overrideLoadKg: number | null;
  overrideReason: string | null;
  replacedBySessionPlanSlotId: number | null;
  /** The set count the slot was planned with, kept when a swap after logged sets
   *  overwrote plannedSets with the sets the runner keeps (075). Null, or absent on a
   *  slot built before this was recorded: the screens then use the earlier wording. */
  originalPlannedSets?: number | null;
  backOff?: PlannedSlotBackOff;
}

// --- 4-week block (007 tables) ----------------------------------------------
export interface ActiveBlock {
  blockId: number;
  startDate: string;
  objective: string;
  createdAtMs: number;
  /** Its place in its program (1 = first). Null for a block outside any program,
   *  such as one made while the program is paused. */
  programSequenceIndex: number | null;
}

/** One cell of the block grid (a planned training day). */
/** What the completion screen needs to ask, or show, how a session went. */
export interface SessionFeelView {
  /** True when the session did not go to plan (see sessionFeel.ts). */
  ask: boolean;
  saved: SessionFeelRecord | null;
  /** The typed note saved with the session, word for word; null when none. */
  note: string | null;
}

export interface BlockSessionSummary {
  plannedSessionId: number;
  weekIndex: number;
  dayIndex: number;
  focus: string;
  phase: string;
  sessionDate: string;
  slotCount: number;
  /** Exact finalized outcome for this planned session; never inferred by date. */
  completionStatus: 'complete' | 'halted' | null;
}

export type AutopilotAttributionReason = 'eased' | 'raised' | 'held_safety';

export interface AutopilotAttribution {
  rpeDelta: number;
  setDelta: number;
  reason: AutopilotAttributionReason;
}

export interface TodaySlot {
  slotIndex: number;
  plannedSlotId: number;
  movementId: number;
  movementName: string;
  sets: number;
  reps: number;
  /** Frozen target side-car, falling back to reps for pre-023 blocks. */
  target: SlotTarget;
  targetRpe: number;
  /** APRE reactive load (slot_override), null when none applies. */
  overrideLoadKg: number | null;
  /** WHY the load moved — rendered verbatim as a badge. */
  overrideReason: string | null;
  /** Optional planned_slot_autopilot provenance; absent means untouched. */
  autopilot?: AutopilotAttribution;
  /** Optional Phase 2 (#228) athlete Customize / routine override provenance. */
  athleteOverride?: {
    source: 'slot_override' | 'routine_assignment';
    mrvCeilingSets: number | null;
    aboveMrv: boolean;
  };
  /** Frozen bounded-dose decision for routine-derived slots. */
  routineDecision?: {
    role: RoutineRole;
    family: string | null;
    purpose: RoutineStressPurpose | null;
    stressCoefficient: number;
    equivalentVolume: number;
    stressDose: number;
    adaptations: string[];
  };
  backOff?: PlannedSlotBackOff;
}

/**
 * An autopilot change ALREADY APPLIED to a planned slot of the active block,
 * stored when that block was built. Not a queued change for the next block,
 * despite the historical "Pending" name (kept because verifiers pin it).
 */
export interface PendingAutopilotAdjustment {
  plannedSlotId: number;
  movementId: number;
  movementName: string;
  rpeDelta: number;
  setDelta: number;
  reason: string;
}

/** The active block's periodization metadata (block_meta side-car). */
export interface BlockMeta {
  schemaType: SchemaType;
  macroBlockIndex: number;
  macroPhase: string;
  peakShifted: boolean;
}

export interface BlockMeetMeta {
  competitionDate: string;
  blockNumber: number;
  totalBlocks: number;
}

/** Today's planned session, null on rest days (the UI renders that state). */
export interface TodayPlan {
  plannedSessionId: number;
  focus: string;
  phase: string;
  slots: TodaySlot[];
  routineStress: {
    routineDayIndex: number;
    familyDecisions: RoutineFamilyStressDecision[];
    warnings: string[];
    recommendations: string[];
    adaptations: string[];
  } | null;
}

export interface RoutinePlanningContract {
  liftFamilies: RoutineLiftFamilyContract[];
  assistance: RoutineAssistanceContract[];
}

export interface TrainingProgramMovementPreference {
  dayIndex: number;
  slotIndex: number;
  pattern: MovementPattern;
  movementId: number;
}

export interface TrainingProgramDay {
  dayIndex: number;
  focus: string;
  routineAssignment?: {
    routineTemplateId: number;
    routineDayIndex: number;
    routineName: string;
  };
}

export interface TrainingProgramSlotOverride {
  dayIndex: number;
  slotIndex: number;
  sets?: number | null;
  reps?: number | null;
  targetRpe?: number | null;
}

export interface TrainingProgramDayRoutineAssignment {
  dayIndex: number;
  routineTemplateId: number;
  routineDayIndex: number;
}

export interface TrainingProgram {
  programId: number;
  objective: UserProfile['objective'];
  startDate: string;
  horizonKind: 'weeks' | 'date';
  requestedReviewDate: string | null;
  plannedEndDate: string;
  plannedBlockCount: number;
  startingMacroBlockIndex: number;
  schemaType: SchemaType;
  status: 'active' | 'review_due' | 'archived';
  currentSequenceIndex: number;
  scheduleMode: ProgramScheduleMode;
  days: TrainingProgramDay[];
  movementPreferences: TrainingProgramMovementPreference[];
  slotOverrides: TrainingProgramSlotOverride[];
  routineAssignments: TrainingProgramDayRoutineAssignment[];
}

export type TrainingProgramHorizon =
  | { kind: 'weeks'; blockCount: number }
  | { kind: 'date'; requestedReviewDate: string };

export interface TrainingProgramInput {
  horizon: TrainingProgramHorizon;
  schemaType: SchemaType;
  dayIndices: number[];
  scheduleMode?: ProgramScheduleMode;
  movementPreferences?: TrainingProgramMovementPreference[];
  days?: TrainingProgramDay[];
  slotOverrides?: TrainingProgramSlotOverride[];
  routineAssignments?: TrainingProgramDayRoutineAssignment[];
  /** A session length the athlete chose on the Build screen from the plan's
   *  own offers (Android walk 2026-11-03, W1-4). The preview plans with it;
   *  creating the program saves it to the profile. Absent = the profile's. */
  sessionDurationCapMin?: number; draftProfileOverride?: UserProfile; draftFocusOverride?: { readonly bundleId: string | null; readonly muscles: readonly string[] } | null; draftSportOverride?: SportProfileDraft | null; draftGoalMovementOverride?: GoalMovementLink | null; draftPriorExperienceMovementIds?: readonly number[];
  /** Draft effort cap (base_rpe_cap) chosen on the Program Setup screen;
   *  used for preview and persisted only when the athlete confirms save/create. */
  baseRpeCap?: number;
  /** Continuation preview only (review, PR 194): saved preferences that no
   *  longer pass the day, profile or capability gates are left out, as the
   *  continuation generator leaves them out, instead of refused. New choices
   *  are always checked strictly. */
  keepPlaceablePreferencesOnly?: boolean;
  /** Continuation preview only: include the completed outgoing block's logged
   *  evidence before it is archived so recovery ceilings match continuation commit. */
  includeCompletedBlockId?: number;
}

export interface TrainingProgramPreview {
  objective: UserProfile['objective'];
  startDate: string;
  requestedReviewDate: string | null;
  plannedEndDate: string;
  plannedBlockCount: number;
  schemaType: SchemaType;
  scheduleMode: ProgramScheduleMode;
  days: TrainingProgramDay[];
  slotOverrides: TrainingProgramSlotOverride[];
  routineAssignments: TrainingProgramDayRoutineAssignment[];
  patternMrvSets?: Partial<Record<MovementPattern, number>>;
  /** True when the resolved preview horizon actually builds a competition countdown. */
  countdownApplied?: boolean;
  plan: BlockPlan;
}

export interface RoutineTemplateSlot {
  routineTemplateSlotId: number;
  routineTemplateId: number;
  dayIndex: number;
  slotIndex: number;
  role: RoutineRole;
  movementId: number;
  movementName: string;
  sets: number;
  reps: number;
  targetRpe: number;
  /** Exact pre-contract supplementary selection. Never used for new pickers. */
  legacyRoleAllowed: boolean;
}

export interface RoutineTemplate {
  routineTemplateId: number;
  name: string;
  schemaType: SchemaType;
  createdAtMs: number;
  updatedAtMs: number;
  slots: RoutineTemplateSlot[];
}

export interface HistoryImportCommitResult {
  readonly committed: boolean;
  readonly duplicate: boolean;
  readonly preview: HistoryParseResult;
}
export interface MeasuredDailyPoint {
  readonly date: string;
  readonly tonnageKg: number;
  readonly setCount: number;
  readonly bodyweightKg: number | null;
  readonly hrvRmssdMs: number | null;
  readonly restingHr: number | null;
  readonly sleepMinutes: number | null;
}
export interface CoachDiagnosticContext {
  readonly sessionsToday: number;
  readonly trainedDaysLast7: number;
}
export interface ReturnCheckinState {
  /** The qualifying session date the detected gap is measured from — also the
   *  acknowledgement key, so one gap prompts at most once. */
  readonly lastQualifyingDate: string;
  readonly daysSinceLastTrained: number;
  readonly options: readonly ReturnAction[];
  readonly isDismissed: boolean;
}
/** The report behind today's prescription, for display (#186). */
export interface OperativeReportSummary {
  /** The words as typed. */
  text: string;
  entryId: string;
  /** What this report changed today, against the same day without it. */
  effect: ReportEffect;
}
/** One saved report as the read-only report view shows it (#185). */
export interface TodaySafetyReport {
  reportId: number;
  reportedAtMs: number;
  /** The words as typed. */
  text: string;
  /** 1-10, or null for a report saved before severity was recorded. */
  severity: number | null;
  /** The matched phrase-codebase entry, or null when nothing matched. */
  entryId: string | null;
  halt: boolean;
  /** What the report changed today; null when it matched nothing. */
  effect: ReportEffect | null;
  /** The entry's follow-up question. It takes no answer for now. */
  followUp: string | null;
}

interface KineticsStore {
  healthSupportRevision: number;
  getTrainingSupportDecision: (movementIds?: readonly number[]) => TrainingSupportDecision;
  isBroadHoldFromNarrowScopes: (movementIds?: readonly number[], decision?: TrainingSupportDecision) => boolean;
  requireTrainingSupport: (operation: SupportOperation, movementIds: readonly number[] | undefined, targetIdentity: string) => boolean;
  getHealthSupportFacts: () => SupportFacts;
  getHealthSupportDetails: (athleteId: string) => SupportDetails;
  refreshHealthSupport: () => void;
  saveSupportPreference: (athleteId: string, kind: HealthSupportPreferenceKind, value: string, detail: string, revision: number) => void;
  saveSupportNote: (athleteId: string, kind: HealthSupportNoteKind, text: string, noteId: string | undefined, revision: number) => void;
  deleteSupportNote: (athleteId: string, id: string, revision: number) => void;
  setSupportReviewState: (athleteId: string, value: HealthSupportReviewState, revision: number) => void;
  saveSupportInstruction: (athleteId: string, input: SupportInstructionInput, revision: number) => void;
  confirmSupportInstruction: (athleteId: string, id: string, instructionRevision: number, revision: number) => void;
  deleteSupportInstruction: (athleteId: string, id: string, revision: number) => void;
  status: BootStatus;
  error: string | null;
  today: string;
  /** WO-05: athlete-reported activity facts from Migration 064. This is a
   * factual ledger only; it does not silently change the training dose. */
  activityLedger: ActivityLedgerSnapshot;
  returnCheckin: ReturnCheckinState | null;
  vector: StateVectorRow | null; // null = no state_vector row for today
  trend: TrendPoint[];           // trailing 14 days, ascending
  movements: Movement[];
  session: ActiveSession | null;
  prescription: (Prescription & {
    forDate: string;
    /** The operative non-halting report behind today's prescription and the
     *  change it actually applied (after the severity gate and the experience
     *  scaling), so screens name the report and its real figures (#186).
     *  Null or absent when no report shapes today. Display only. */
    report?: OperativeReportSummary | null;
  }) | null;
  /** Profile-limit notes attached to the current prescription. */
  profileNotes: string[];
  profile: UserProfile;
  /** Saved profile snapshots (013 multi-tenancy); exactly one is active and
   *  mirrors `profile` / athlete_profile. */
  profileSlots: ProfileSlot[];
  /** Phase 17 display/session preferences scoped to the active profile slot. */
  uiPreferences: UiPreferences;
  /** Personal ordinal resistance-band labels, scoped to this athlete DB. */
  bandLadder: BandLadderLevel[];
  /** Phase 13: movement_prefix (014) hydrated at boot as MovementPrefixCondition
   *  objects — the condition weights the Session tab folds via conditionEngine. */
  movementPrefixes: MovementPrefixCondition[];
  /** True when the semantic embedder is wired; the keyword safety layer
   *  works regardless. */
  triageReady: boolean;
  triaging: boolean;
  lastTriage: TriageOutcome | null;
  sessionPlan: PlanSlot[];
  activeSessionPlanSlotId: number | null;
  activeMovementId: number | null;
  /** Exact serializable Phase 17 runner state for this active session. */
  runner: RunnerState | null;
  /** Frozen at session start; a preference change affects the next session. */
  sessionMode: SessionMode | null;
  /** The live session's frozen preparation protocol and what the athlete has
   *  recorded against it (065). Null when there is no session, or when the
   *  session has no preparation record (one started before 065). A session
   *  with an open protocol cannot log main-work sets. */
  preparation: ActivePreparation | null;
  /** Open substitution sheet: the deterministic engine's 3-tier result for a
   *  SWAP target (null = closed). */
  /** heldByReportedArea: the reported-area safety exclusion removed candidates
   *  the engine would otherwise have offered (or the joint guardrail blocked
   *  some). Only the empty sheet's wording reads it. */
  substitution: {
    targetId: number;
    targetSessionPlanSlotId?: number | null;
    result: SubstitutionResult;
    heldByReportedArea?: boolean;
    mode?: 'neutral' | 'discomfort';
    neutralOptions?: NeutralSwapOption[];
  } | null;
  /** Today's active niggles (region + severity), fed verbatim into
   *  computeSubstitutions — they drive the injury guardrail and Layer 3. */
  niggles: NiggleInput[];
  /** Active athlete-local movement declarations, hydrated from migration 051. */
  activePriorExperienceMovementIds: number[];
  /** Explicit invalidation token for every memoized availability consumer. */
  movementAvailabilityRevision: number;
  /** Frozen execution context for the active/restored session. */
  activeSessionAccessContext: ExecutableMovementAccessContext | null;
  /** Active 4-week block, its grid, and today's planned session. */
  block: ActiveBlock | null;
  blockMeta: BlockMeta | null;
  blockMeetMeta: BlockMeetMeta | null;
  blockSessions: BlockSessionSummary[];
  todayPlan: TodayPlan | null;
  hasArchivedBlock: boolean;
  program: TrainingProgram | null;
  /** RR-02: the open suspension episode, mirrored into reactive state so the
   *  UI can show the banner and the resume affordance. Derived from 058, never
   *  a stored flag — refreshSuspension re-reads it. */
  suspension: SuspensionEpisode | null;
  routineTemplates: RoutineTemplate[];
  pendingAutopilotAdjustments: PendingAutopilotAdjustment[];
  /** Absolute 1RMs by movement_id (one_rep_max rows). */
  oneRepMaxes: Record<number, number>;
  /** Evidence-backed last load by movement, hydrated from durable set history. */
  lastLoggedLoads: Record<number, number>;
  /** Most recently completed session (post-session note target). */
  lastEndedSessionId: number | null;
  /** Workouts dated before today that the app never closed (issue 191). Not in
   *  memory and not restored; Today offers Finish or Discard for each. */
  earlierOpenSessions: readonly EarlierOpenSession[];
  /** Health Connect state: 'off' until probed; 'idle' = available but not
   *  yet authorized (CONNECT shown). Never blocks anything. */
  biometricsStatus: 'off' | 'unavailable' | 'idle' | 'denied' | 'ready';
  /** Coach Mode (Phase 15): registered athletes — one SQLite FILE each, so
   *  sessions/telemetry/blocks never bleed between people. The registry is a
   *  document-dir JSON side-file (it selects which DB to open, so it cannot
   *  live inside one). */
  athletes: AthleteEntry[];
  activeAthleteId: string;
  /** Device-wide hidden coaching/debug surfaces. Persisted in the registry,
   *  deliberately outside every athlete database. */
  advancedToolsUnlocked: boolean;
  /** False until this athlete's profile has been saved at least once
   *  (athlete_profile.updated_at_ms > 0) — routes first run to the
   *  onboarding questionnaire. Defaults true pre-boot to avoid a wizard
   *  flash on existing installs. */
  onboarded: boolean;

  boot: () => void;
  refreshActivityLedger: () => void;
  saveWeeklyActivity: (input: WeeklyActivityInput) => string;
  saveOneOffActivity: (input: OneOffActivityInput) => string;
  completeActivityOccurrence: (input: CompleteActivityInput) => void;
  setActivityOccurrenceState: (
    occurrenceId: string,
    state: 'cancelled' | 'missed',
  ) => void;
  endActivitySeries: (seriesId: string) => void;
  /** Re-sync everything date-derived when the calendar day has changed since
   *  the last read (overnight backgrounding, app left open past midnight).
   *  Cheap no-op when the date is unchanged. */
  rolloverDay: () => void;
  /** Archive any active block and persist a freshly generated one (single
   *  SQLite transaction). Deterministic: profile + equipment + schema +
   *  macro position + today. Continues the 32-week macro-cycle. */
  generateNewBlock: (schemaType?: SchemaType) => void;
  /** Classifies why today's unstarted planned workout needs updating, keeping non-equipment reasons ahead of equipment. */
  todayPlanConflictReason: () => 'equipment' | 'non_equipment' | null;
  /** True when today's unstarted planned workout cannot start as planned (or needs updating for a beginner routine). */
  todayPlanEquipmentConflict: () => boolean;
  /** Rebuilds only today's unstarted planned workout with the current settings. Returns true when it was rebuilt. */
  updateTodayPlannedWorkout: () => boolean;
  refreshReturnCheckin: () => void;
  confirmReturnCheckin: (action: ReturnAction) => void;
  dismissReturnCheckin: () => void;
  previewTrainingProgram: (input: TrainingProgramInput) => TrainingProgramPreview;
  createTrainingProgram: (input: TrainingProgramInput) => boolean;
  updateProgramPreferences: (input: TrainingProgramInput) => boolean;
  previewNextProgramBlock: () => BlockPlan | null;
  continueTrainingProgram: () => void;
  archiveTrainingProgram: () => void;
  refreshProgram: () => void;
  /** Re-read the open episode into state. Called on boot and after entry/exit. */
  refreshSuspension: () => void;
  getPendingAutopilotAdjustments: () => PendingAutopilotAdjustment[];
  /** Recorded `session.duration_min` values for finalized sessions of this
   *  focus, newest first. Read-only evidence for the Today duration line —
   *  the app measures durations, it never estimates them from set counts. */
  recordedDurationsForFocus: (focus: string, limit?: number) => number[];
  /** Read-only persisted facts for one ended session (W3 summary). No writes. */
  loadSessionSummaryFacts: (sessionId: number) => {
    durationMin: number | null;
    exercises: { movementId: number; movementName: string; plannedSets: number | null; sets: { reps: number; loadKg: number; timeS: number | null; rpe?: number | null }[] }[];
    previousSets: { movementId: number; reps: number; loadKg: number; sessionId: number }[];
    /** Exercises the athlete chose to skip (071 session_skipped_slot), in plan
     *  order, with the sets logged for that slot before the skip. */
    skippedExercises: SkippedExercise[];
    /** "Report discomfort" reports made during the session, in report order
     *  (#181). A niggle has no session id; sessions never overlap, so a
     *  report belongs to the session whose start and finish enclose it. */
    reports: SessionReportFact[];
  };
  /** Upsert (or clear with null) an absolute 1RM for a movement. */
  saveOneRepMax: (movementId: number, kg: number | null) => void;
  /** Parse, validate, deduplicate, and commit a complete staged import atomically. */
  importHistory: (text: string, verified: boolean, readinessEligible: boolean) => HistoryImportCommitResult;
  /** Manual bodyweight is a measured daily value, never a score. Null deletes. */
  saveBodyweight: (date: string, kg: number | null) => void;
  /** Indexed daily rollups for local charts; imported sessions always appear. */
  loadMeasuredHistory: (limit?: number) => MeasuredDailyPoint[];
  /** Exact read-only profile-clamp context for the in-memory verification Lab. */
  loadCoachDiagnosticContext: () => CoachDiagnosticContext;
  /** Exact read-only capability facts for the Lab's production resolver call. */
  loadCoachMovementAccessContext: () => CoachMovementAccessContext;
  /** Attach/replace a free-text note on the last completed session. */
  saveSessionNote: (text: string) => void;
  /** Record how the last completed session went and why (070). The typed
   *  note, when there is one, is saved word for word in session_note and is
   *  never interpreted. Changes no prescription, block or progression.
   *  Returns null when saved, otherwise why it was not. */
  saveSessionFeel: (draft: SessionFeelDraft, note: string) => SessionFeelProblem | 'not_saved' | null;
  /** Read-only: whether the completion screen should ask how this session
   *  went, and the answer and note already saved for it. */
  loadSessionFeel: (sessionId: number) => SessionFeelView;
  /** Wire the Health Connect bridge (null = unavailable). READ-ONLY at
   *  boot: checks existing grants, NEVER opens a permission sheet (the
   *  v0.11.0 boot crash lived in an automatic boot-time request). */
  connectBiometrics: (bridge: BiometricsBridge | null) => Promise<void>;
  /** Explicit user action (CONNECT on ATHLETE): opens the system permission
   *  sheet, then syncs on grant. Never throws. */
  requestBiometricsAccess: () => Promise<void>;
  /** Foreground-only ingestion: compacted trailing-week biometrics upserted
   *  into the 002 rollups, then the state vector re-materializes. Silent
   *  no-op on any failure (subjective-only fallback). */
  syncBiometrics: () => Promise<void>;
  /** Re-read active block + grid + today's plan from persistence. */
  refreshBlock: () => void;
  /** Synchronous read of a planned session's slots (grid detail view). */
  loadSessionSlots: (plannedSessionId: number) => TodaySlot[];
  setEmbedder: (e: Embedder | null) => void;
  setSafetyReader: (r: SafetyReader | null) => void;
  askQuestion: (text: string) => Promise<QuestionResult | null>;
  saveProfile: (patch: Partial<UserProfile>) => void;
  /** Re-read UI preferences for the active profile slot. */
  refreshUiPreferences: () => void;
  /** Persist one or more utility-first preferences for the active profile slot. */
  saveUiPreferences: (patch: Partial<UiPreferences>) => void;
  /** Durable four-mode load-selection preference for the active profile slot
   *  (migration 035). Beginner is always 'auto' — never asked, never stored
   *  otherwise. */
  loadPreference: LoadPreference;
  /** True only when the athlete explicitly selected the current preference.
   *  Persisted per profile so same-as-default choices survive restart and
   *  non-beginner tier changes. */
  loadPreferenceExplicit: boolean;
  /** OW-001 / L1(a): the athlete's EXPLICIT declared implement per movement
   *  (063), keyed by movement_id. Only genuinely ambiguous movements (more than
   *  one supported prefix) can appear here; an absent entry means UNDECLARED and
   *  still fails closed to the loaded path. Never inferred from equipment,
   *  taxonomy, dropdown order or logged sets. */
  loadIntents: Readonly<Record<number, MovementPrefix>>;
  /** Re-read the declarations for this athlete's database. */
  refreshLoadIntents: () => void;
  /** Declare (or, with null, withdraw) how this athlete loads a movement.
   *  PROSPECTIVE: it changes what future blocks are generated with and never
   *  rewrites a slot already planned or trained. Refused for movements that
   *  have nothing to choose between, and for an implement the movement does not
   *  support. */
  saveMovementLoadIntent: (movementId: number, implement: MovementPrefix | null) => boolean;
  /** Re-read the load preference for the active profile slot. Malformed or
   *  missing rows fail safely to the tier default. */
  refreshLoadPreference: () => void;
  /** The single validated save action for the preference. Rejects changes
   *  during an active session and rejects manual for beginners. */
  saveLoadPreference: (preference: LoadPreference) => boolean;
  /** Pure resolution of the effective load source for a movement/set from the
   *  durable preference plus evidence. Screens render from this; they never
   *  re-implement the resolver order. */
  resolveSlotLoad: (input: {
    movementId: number;
    bodyweightMode: boolean;
    targetReps: number | null;
    targetRpe: number;
    overrideLoadKg: number | null;
    sessionPlanSlotId: number;
  }) => LoadSelection;
  /** Copy facts for the load field (#131). Never an input to the load. */
  slotLoadCopyFacts: (input: { movementId: number }) => LoadCopyFacts;
  refreshBandLadder: () => void;
  saveBandLevel: (level: number, label: string) => void;
  deleteBandLevel: (level: number) => void;  /** Re-read the saved profile slots (013) into state. */
  refreshProfileSlots: () => void;
  /** Switch the active profile: snapshot the live profile back into its slot,
   *  load the chosen slot into athlete_profile, then wipe block state (so the
   *  new profile regenerates cleanly). Destructive — clears the active block +
   *  today's reports/niggles. */
  switchProfile: (slotId: number) => void;
  /** Hard-DELETE the active block (+ cascade) and today's volatile reports +
   *  niggles, in one transaction. Training history (set_record) is preserved. */
  wipeActiveBlockState: () => void;
  /** P16 progression: resolve the active rung of a goal-movement chain from
   *  logged history (pure read — UI consumers land with P17). Null when the
   *  group has no chain rows. */
  resolveGoalRung: (progressionGroup: string, today: string) => RungResolution | null;
  /** Capability attestation: manual coach/athlete override for attestation-gated edges. */
  /** RR-02 suspension (058). Athlete-owned: the app may prompt after a halt or
   *  a persistent niggle, but it NEVER infers an episode. Returns the frozen
   *  macro position. Throws if an episode is already open. */
  beginSuspension: (reason: SuspensionReason, atMs: number) => number;
  /** Close the open episode. No-op when none is open. Athlete-owned: there is
   *  no auto-expiry and no maximum duration, because the app has no ratified
   *  return-to-training modifier and a timeout would be a new coefficient. */
  endSuspension: (atMs: number) => void;
  /** The open episode, or null. Drives the suspended banner and the resume
   *  affordance; `isSuspended` is this being non-null. */
  activeSuspension: () => SuspensionEpisode | null;
  attestEdge: (prerequisiteMovementId: number, movementId: number) => void;
  revokeAttestation: (prerequisiteMovementId: number, movementId: number) => void;
  confirmMovementPriorExperience: (
    movementId: number,
    context: MovementAccessContext,
  ) => boolean;
  revokeMovementPriorExperience: (movementId: number) => boolean;
  /** #217: what the athlete could declare if their profile were `draft`
   *  (onboarding asks before the profile is saved). Reads only. */
  previewPriorExperienceDeclarations: (draft: UserProfile) => PriorExperienceDeclarationOptions;
  /** Coach Mode: close the current athlete's DB and re-boot against the
   *  target athlete's file. Refused while a session is active. */
  switchAthlete: (id: string) => Promise<boolean>;
  /** Coach Mode: register a new athlete (fresh, empty DB file) and switch to
   *  them — a fresh file has updated_at_ms = 0, so they land in onboarding. */
  createAthlete: (name: string) => Promise<boolean>;
  /** Coach Mode: rename a registry entry (display name only). */
  renameAthleteEntry: (id: string, name: string) => Promise<boolean>;
  /** Coach Mode: remove a non-active, non-default athlete from the registry
   *  and best-effort delete their DB file. */
  deleteAthlete: (id: string) => Promise<boolean>;
  /** Unlock or explicitly relock the advanced coaching/debug surfaces. */
  setAdvancedToolsUnlocked: (unlocked: boolean) => void;
  /** Onboarding completion: persist every answer in ONE save (no partial
   *  profiles), name the athlete, and enter the app. The load preference is
   *  committed in the same SQLite transaction as the profile fields. */
  completeOnboarding: (
    patch: Partial<UserProfile>,
    athleteName: string,
    loadPreference?: LoadPreference,
    loadPreferenceExplicit?: boolean,
    extras?: OnboardingExtras,
  ) => void;
  /** Capture who an onboarding draft is being written for. The interview keeps
   *  this and hands it back to completeOnboarding, which refuses to save if the
   *  active athlete or the store context has changed in between. */
  beginOnboardingDraft: () => OnboardingBinding;
  /** The athlete's saved focus (066); null until they have answered. */
  focus: StoredFocus | null;
  /** Every goal with its current definition and recorded observations. */
  goals: StoredGoal[];
  refreshFocusAndGoals: () => void;
  /** Save the answer to the focus question. Returns false and sets `error`
   *  when the selection is not valid. Never changes an existing plan. */
  saveFocus: (input: { bundleId: string | null; muscles: readonly string[] }) => boolean;
  /** Create a goal (no goalId) or edit one by APPENDING a revision. Earlier
   *  revisions, observations and past plans are never rewritten.
   *  `movementId` ties the goal to one exercise (null unties it; absent leaves
   *  the link as it is). */
  saveGoal: (
    draft: SmartGoalDraft,
    existing?: { goalId: string; expectedRevision: number },
    movementId?: number | null,
  ) => boolean;
  setGoalStatus: (goalId: string, status: GoalStatus) => boolean;
  /** Record one real measurement for a goal. Nothing is ever derived. */
  recordGoalObservation: (goalId: string, observedOn: string, value: number) => boolean;
  removeGoalObservation: (observationId: string) => void;
  /** The athlete's sport answer (067); null when they play no sport. */
  sport: StoredSportProfile | null;
  /** Weekly sport workload as the NEXT block will see it: the Activities
   *  schedule when it has sessions, otherwise the numbers stated with the
   *  sport answer. The two are never added. */
  sportWorkload: SportWorkload;
  /** goal id -> the exercise that goal is about. */
  goalMovements: Readonly<Record<string, number>>;
  /** The frozen explanation of the ACTIVE block; null when it has none. */
  blockEmphasis: StoredBlockEmphasis | null;
  refreshSport: () => void;
  /** Save the sport answer, or clear it with null. Never changes an existing
   *  plan: it is read when the next block is created. */
  saveSport: (draft: SportProfileDraft | null) => boolean;
  /** Tie a goal to one exercise, or untie it with null. */
  setGoalMovement: (goalId: string, movementId: number | null) => boolean;
  /** Triage a free-text complaint with a forced 1-10 severity (Phase 12 Step
   *  5). The severity gates the matched guardrail by training age. */
  /** Resolves true only when the report is stored (a safety report included). False on
   *  every early exit (not ready, no readiness vector, already checking, empty or over-long
   *  text, data lock, athlete changed, storage error), so nothing was stored. */
  reportSubjective: (text: string, severity: number) => Promise<boolean>;
  selectMovement: (movementId: number) => void;
  selectMovementSlot: (sessionPlanSlotId: number) => void;
  /** Advance an elapsed rest only when its persisted target has actually ended. */
  advanceRunnerRest: () => void;
  /** Athlete-controlled, non-judgmental rest skip. */
  skipRunnerRest: () => void;
  /** Persist a 15-second session rest override in the durable runner checkpoint. */
  setRunnerRestOverride: (seconds: number | null) => void;
  /** Avoid the current movement and open its deterministic substitution choices. */
  runnerThumbsDown: () => void;
  runnerDeclineSubstitution: () => void;
  runnerSkipSlot: () => void;
  runnerHalt: (reason?: RunnerHaltReason) => void;
  /** Start working through the preparation protocol. `expectedRevision` is the
   *  revision the screen rendered; a duplicate tap or stale screen is a no-op. */
  beginPreparation: (expectedRevision: number) => void;
  /** Record what actually happened for one preparation item. An item whose
   *  movement or drill is restricted NOW (support hold, capability, niggle) is
   *  recorded as withheld instead of performed. Never writes set_record. */
  recordPreparationItem: (itemIndex: number, write: PreparationItemWrite, expectedRevision: number) => void;
  /** Close preparation with a truthful outcome. 'finished' resolves to
   *  completed (every item done as written) or modified; it is refused when
   *  nothing was performed. 'skipped' resolves to modified if work was done. */
  finishPreparation: (outcome: 'finished' | 'already_warm' | 'skipped', expectedRevision: number) => void;
  /** What was recorded for a session's preparation; null = not recorded. */
  loadSessionPreparation: (sessionId: number) => PreparationSummary | null;
  athleteContextRevision: number;
  warmupPresets: WarmupPreset[];
  warmupSessionTypeAssignments: Partial<Record<WarmupSessionType, number>>;
  plannedSessionWarmupOverrides: Record<number, WarmupSessionOverride>;
  freeFormWarmupOverride: WarmupSessionOverride | null;
  refreshWarmupPresets: () => void;
  saveWarmupPreset: (draft: WarmupPresetDraft, presetId?: number | null, expectedContextRevision?: number) => boolean;
  deleteWarmupPreset: (presetId: number) => boolean;
  setWarmupSessionTypeAssignment: (sessionType: WarmupSessionType, presetId: number | null) => boolean;
  setPlannedSessionWarmupOverride: (plannedSessionId: number, override: WarmupSessionOverride | null) => boolean;
  setFreeFormWarmupOverride: (override: WarmupSessionOverride | null) => void;
  addPlanSlot: (movementId: number) => void;
  swapMovement: (oldMovementId: number, newMovementId: number, replacementSets?: number) => void;
  /** Thumbs sentiment for a movement. NEUTRAL (0) DELETEs the row (the 010
   *  invariant: neutral == no row); AVOID (-1) / PRIORITIZE (+1) upsert it.
   *  The deterministic substitution router reads this map. */
  setMovementPreference: (movementId: number, preference: MovementPreference) => void;
  /** Open the deterministic substitution sheet for a SWAP target: assembles the
   *  engine inputs (library projection + the active block's future slots +
   *  today's active niggles, re-read fresh) and runs computeSubstitutions. The
   *  niggles drive the injury guardrail and Layer 3 triage. Returns true when
   *  the sheet opened (an empty result still opens it with its no-option
   *  message) and false when it did not (unknown movement, a support hold, or
   *  an unverifiable session context). */
  openSubstitution: (targetMovementId: number) => boolean;
  /** Open the neutral exercise-swap sheet (#208) without setting 010 Avoid (-1)
   *  or tripping runnerThumbsDown. Offers same-pattern available alternatives
   *  ranked by matched difficulty (`|tierDelta| === 0`, then `1`). */
  openNeutralSwap: (targetMovementId: number) => boolean;
  closeSubstitution: () => void;
  /** Apply a neutral exercise swap (#208) with explicit cause + scope:
   *  - `'today_only'` updates the current session slot (`073` + `078`).
   *  - `'rest_of_block'` also updates remaining unstarted `planned_slot` rows
   *    in the active block, and updates `033` `training_program_movement_preference`
   *    only when `cause === 'preference'`.
   *  Never writes `-1` to `010` `movement_preference`. */
  applyNeutralSwap: (
    targetMovementId: number,
    optionMovementId: number,
    cause: NeutralSwapCause,
    scope: SwapScope,
    replacementSets?: number,
  ) => boolean;
  /** Apply a Layer-1 regression: swap the target slot for the chosen movement
   *  (logged sets stand as history). */
  applyRegression: (targetMovementId: number, optionMovementId: number, replacementSets?: number) => void;
  /** Apply a Layer-2 day-swap: replace today's target with the pulled movement
   *  AND delete its origin future planned_slot (conservation of volume — the
   *  moved work is performed today instead of on its scheduled day). */
  applyDaySwap: (targetMovementId: number, option: DaySwapOption, replacementSets?: number) => void;
  /** Log a niggle (append-only to 011) and add it to the active niggle set so
   *  the next SWAP un-hides Layer 3 / activates the guardrail. */
  /** True when the report was saved; false when it was refused or rolled back. */
  reportNiggle: (region: string, severity: number) => boolean;
  /** Reload today's niggles from 011 into state (boot + day rollover). */
  refreshNiggles: () => void;
  refreshVector: (today?: string) => void;
  freeFormStartIsEmpty: () => boolean;
  /**
   * Start today's session. `plannedSessionId` (#228) starts another
   * unfinished planned session of the current block instead (the off-plan
   * start on a day with no session of its own), through every check a
   * planned start passes.
   */
  startSession: (repeatPlanned?: boolean, plannedSessionId?: number) => void;
  /** Append a logged set. `displayName` carries the prefix-engine
   *  concatenation (e.g. 'DB Bench Press') into the in-memory log payload;
   *  falls back to the movement's canonical name when absent. `appliedPrefixes`
   *  (Phase 13) are the toggled condition tokens; their compound multipliers +
   *  effective load are persisted to the set_prefix side-car. `loadShown`
   *  (071) is what the load entry was seeded with; it is recorded beside the
   *  set and read by nothing. Absent, no row is written. */
  logSet: (movementId: number, reps: number, loadKg: number, rpe: number | null, displayName?: string, appliedPrefixes?: readonly MovementPrefix[], implement?: MovementPrefix, metrics?: { timeS?: number; bandLevel?: number }, sessionPlanSlotId?: number, loadShown?: SetLoadShown | null) => void;
  /** Hard-delete one logged set. The 001 AFTER DELETE trigger
   *  (trg_set_record_ad) drains mech_daily by this row's exact contribution;
   *  the in-memory list drops the row. */
  deleteSet: (setId: number) => void;
  /** Edit one logged set's reps/load/RPE in place. The 001 AFTER UPDATE
   *  trigger (trg_set_record_au) re-deltas mech_daily. NOTE: "sets" is not a
   *  per-row attribute — each set_record row IS one set; change the count by
   *  adding/deleting rows, not by editing one. */
  editSet: (setId: number, reps: number, loadKg: number, rpe: number | null, metrics?: SetMetricPatch) => void;
  endSession: () => void;
  /** Re-read the workouts dated before today that are still open (issue 191). */
  refreshEarlierOpenSessions: () => void;
  /** Close an earlier open workout after the fact. Its logged sets and its date
   *  are kept and it is recorded as a recorded session, unless a directive
   *  safety halt happened (then it stays stopped safely). An empty workout with
   *  no safety halt is refused here: discard it instead. */
  finishEarlierSession: (sessionId: number) => boolean;
  /** Remove an earlier open workout that has no logged sets and no safety stop,
   *  with its rows. Refused otherwise. */
  discardEarlierSession: (sessionId: number) => boolean;
  computePrescription: (patterns: readonly MovementPattern[], today?: string) => void;
  /** Today's saved "Something feels off" reports, oldest first, for the
   *  read-only report view (#185). Reads only: nothing here can withdraw,
   *  correct or re-derive a report. Empty when no database is open. */
  loadTodaySafetyReports: () => TodaySafetyReport[];
  /** Shows the stop recorded for `today`, or clears an earlier day's. Reads
   *  recorded halts only; it never derives a coach suggestion. */
  showRecordedStop: (today: string, read?: TodaysReports) => void;
  /** First-run affordance: 180-day deterministic demo athlete. Refuses to run
   *  unless the database is empty — it must never touch real training data.
   *  Returns 'loaded' when the demo was seeded, or 'blocked_existing_data'
   *  when real sessions exist (nothing was modified); unexpected database
   *  errors keep failing honestly through the error channel. */
  loadDemoAthlete: () => DemoLoadResult;
  /** DESTRUCTIVE: wipe ALL training history + telemetry + derived state
   *  (sessions, sets, blocks, cycles, telemetry, state_vector, niggles,
   *  reports, 1RMs) so the demo athlete can be loaded fresh. KEEPS the
   *  athlete_profile, the movement library, preferences, and saved profile
   *  slots. The caller is expected to confirm first (the UI shows an alert).
   *  Returns true if it actually cleared anything. */
  resetTrainingData: () => boolean;
  dismissOutcome: () => void;
  loadSessionOutcome: (sessionId: number) => { outcomeKind: string; finalizedAtMs: number } | null;
  loadRecentOutcomes: (limit?: number) => RecentSessionOutcome[];
  loadRoutineTemplates: () => void;
  saveRoutineTemplate: (input: {
    routineTemplateId?: number;
    name: string;
    schemaType: SchemaType;
    slots: Array<{
      dayIndex?: number;
      slotIndex?: number;
      role: RoutineRole;
      movementId: number;
      sets?: number;
      reps?: number;
      targetRpe?: number;
      preserveLegacyRoleAllowance?: boolean;
    }>;
  }) => RoutineTemplate;
  deleteRoutineTemplate: (routineTemplateId: number) => void;
  freezeRoutineTemplateToPlannedSession: (
    routineTemplateId: number,
    sessionDate?: string,
    dayIndex?: number,
  ) => { plannedSessionId: number; archivedPreviousBlock: boolean };
  getMovementAvailabilityVerdicts: (
    context: MovementAccessContext,
  ) => readonly MovementAvailability[];
  getRoutineRoleEligibleMovementIds: () => Record<RoutineRole, readonly number[]>;
  getRoutinePlanningContract: () => RoutinePlanningContract; lastLoggedSetDetails: Record<number, LastLoggedSetDetail>; manualPins: ManualPins; hasDemoHistory: boolean; setManualPin: (key: ManualPinKey, pinned: boolean) => void; resetManualPins: () => void; loadLatestComparableChange: () => LatestComparableChange | null;
}

// ---------------------------------------------------------------------------
// DB singleton + row normalization (op-sqlite returns rows as an array on
// current versions; older builds nest it under _array)
// ---------------------------------------------------------------------------
let db: DB | null = null;
let dbAthleteId: string | null = null;
let bootInFlight = false;
/**
 * Advances whenever the athlete the store is bound to may change: an athlete
 * switch, a new athlete, or the database being closed for a restore. Work that
 * was started for one athlete (the onboarding interview) captures the value
 * and refuses to write if it has moved on — including a switch away and back.
 *
 * Health permission operations, health reads and subjective reports capture
 * it too (the reviewed async-ownership repair, ported 2026-10-04), so a result
 * that settles after A -> B -> A can never write into, or change the status
 * of, an athlete context it did not start in.
 */
let athleteContextRevision = 0;
let activeTriagingCount = 0;
let subjectiveReportEpoch = 0;
/** Shown when a normal athlete-data action cannot take its mutation lease. */
const DATA_LOCKED_MESSAGE = 'Athlete data is temporarily locked for backup or restore.';
/** Exclusive (registry-changing) actions are also refused while ordinary
 *  athlete work is in flight; say which, so "try again" is truthful. */
const mutationRefusalMessage = (): string => activeDataMutationLeaseCount() > 0
  ? 'Athlete data is still being saved or opened. Try again in a moment.' : DATA_LOCKED_MESSAGE;

/** Narrow lifecycle boundary used only by replace-only restore. The restore
 * journal and verified recovery copy already exist before this is called. */
export function closeStoreDatabaseForRestore(): void {
  if (db !== null) closeKineticsDb(db);
  db = null;
  dbAthleteId = null;
  bootInFlight = false;
  athleteContextRevision += 1;
  useStore.setState({ ...PER_ATHLETE_RESET, status: 'booting', athleteContextRevision });
}

/** Re-open and rehydrate after either replacement or deterministic rollback. */
export function restartStoreAfterRestore(options?: { clearSessionPins?: boolean }): void {
  if (options?.clearSessionPins === true) clearAllManualPins(); bootInFlight = false;
  useStore.setState({ status: 'booting' });
  useStore.getState().boot();
}

const getDb = (): DB => {
  if (db === null) throw new Error('kinetics db not booted');
  return db;
};
const supportAdapter = (athleteId: string = useStore.getState().activeAthleteId): ReturnType<typeof createHealthSupportStore> => createHealthSupportStore(
  { athleteId, db: getDb() },
  () => db !== null && dbAthleteId !== null && useStore.getState().activeAthleteId === dbAthleteId
    ? { athleteId: dbAthleteId, db } : null,
);
const movementSupportTargets = (ids?: readonly number[]): PersonalizedAdviceTarget[] => ids?.length
  ? [...new Set(ids)].map((movementId) => ({ targetKind: 'movement', movementId }))
  : [{ targetKind: 'all_prescription' }];
const SUPPORT_ADVICE_KINDS = {
  'block-generate': 'block', 'block-commit': 'block',
  'routine-save': 'program', 'routine-freeze': 'program',
  'session-start': 'session', 'session-start-commit': 'session', 'daily-prescription': 'session',
  'rest-to-work': 'session', 'skip-rest': 'session', 'rest-override': 'session',
  'select-slot': 'slot', 'skip-to-next-slot': 'slot', 'add-plan-slot': 'slot',
  'log-set': 'slot', 'apre-next-week': 'slot',
  'decline-substitution': 'movement_substitution', 'swap-movement': 'movement_substitution',
  'substitution-preview': 'movement_substitution', 'day-swap': 'movement_substitution',
} as const;
type SupportOperation = keyof typeof SUPPORT_ADVICE_KINDS;
/** The movement a runner control acts on now. Without a current slot there is
 * no narrower target, so the check covers all prescription (fails closed). */
const runnerCurrentMovementIds = (runner: Parameters<typeof currentRunnerSlot>[0] | null): readonly number[] | undefined => {
  const slot = runner === null ? null : currentRunnerSlot(runner);
  return slot === null ? undefined : [slot.movementId];
};
const supportMovementIdentity = (ids?: readonly number[]): string => {
  const distinct = [...new Set(ids ?? [])].sort((a, b) => a - b);
  if (distinct.length === 0) return 'all-prescription';
  if (distinct.length <= 2) return `movement:${distinct.join(',')}`;
  return `movement-set:${historyContentFingerprint(distinct.join(','))}`;
};
/** Content-free, reproducible identity for the factual guidance target. Entity
 * IDs win whenever they exist; pre-insert targets use date + movement-set
 * fingerprint and never a generated recommendation decision ID. */
const supportDecision = (ids?: readonly number[], operation?: SupportOperation, targetIdentity?: string): TrainingSupportDecision => {
  try {
    const adapter = supportAdapter();
    return operation === undefined ? adapter.evaluate(movementSupportTargets(ids))
      : targetIdentity === undefined
        ? { status: 'support_unavailable', holdIds: [] }
        : adapter.recordDecision(movementSupportTargets(ids), SUPPORT_ADVICE_KINDS[operation], `${operation}:${targetIdentity}`, Date.now());
  } catch { return { status: 'support_unavailable', holdIds: [] }; }
};
const isNarrowSupportScope = (scope: HealthSupportScope): boolean =>
  (scope.targetKind === 'movement' && (scope.movementId ?? null) !== null)
  || (scope.targetKind === 'activity_definition' && (scope.activityId ?? null) !== null)
  || (scope.targetKind === 'activity_series' && (scope.seriesId ?? null) !== null)
  || (scope.targetKind === 'activity_occurrence' && (scope.occurrenceId ?? null) !== null);
export function isBroadHoldFromNarrowScopes(
  movementIds?: readonly number[],
  decision?: TrainingSupportDecision,
): boolean {
  if (movementIds !== undefined && movementIds.length > 0) return false;
  try {
    const resolved = decision ?? useStore.getState().getTrainingSupportDecision(movementIds);
    if (resolved.status !== 'held' || resolved.holdIds.length === 0) return false;
    const snapshot = supportAdapter().captureEvaluation();
    const byId = new Map(snapshot.holds.map((hold) => [hold.holdId, hold]));
    return resolved.holdIds.every((holdId) => {
      const hold = byId.get(holdId);
      return hold !== undefined
        && hold.state === 'held'
        && hold.scopes.length > 0
        && hold.scopes.every(isNarrowSupportScope);
    });
  } catch {
    return false;
  }
}
const supportMessage = (decision: TrainingSupportDecision): string => decision.status === 'support_unavailable'
  ? SUPPORT_UNAVAILABLE_MESSAGE : SUPPORT_HELD_MESSAGE;
const rowsOf = <T>(res: unknown): T[] => {
  const r = (res as { rows?: unknown }).rows;
  if (Array.isArray(r)) return r as T[];
  const arr = (r as { _array?: unknown } | undefined)?._array;
  return Array.isArray(arr) ? (arr as T[]) : [];
};

/** The session-feel answer saved for a session (070 and its 074 side-car), or
 *  null when there is none. May throw; callers decide what a failed read means. */
const readSavedSessionFeel = (d: DB, sessionId: number): SessionFeelRecord | null => {
  const row = rowsOf<Record<string, number | string>>(d.executeSync(
    'SELECT f.feel, f.reason_pain, f.reason_tired, f.reason_unwell, f.reason_technique, f.reason_equipment, f.reason_time, f.reason_felt_good, f.reason_other, x.reason_too_heavy, x.reason_too_light, x.reason_rested_well FROM session_feel f LEFT JOIN session_feel_extra_reason x ON x.session_id = f.session_id WHERE f.session_id = ?',
    [sessionId],
  ))[0];
  return row === undefined ? null : {
    feel: row.feel as SessionFeelKind,
    reasons: SESSION_FEEL_REASONS.filter((reason) => row[`reason_${reason}`] === 1),
  };
};

export const localToday = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Local-midnight epoch ms — the lower bound for "today's" (active) niggles. */
const startOfTodayMs = (): number => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Local Y-M-D for an epoch-ms instant — mirrors localToday()/startOfTodayMs()
 *  so the autopilot buckets a niggle on the SAME calendar day as the session /
 *  state_vector / active-niggle paths (NEVER SQLite's UTC date(), which would
 *  mis-date an evening niggle in a UTC-negative zone). */
const localDateOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** In-memory stand-in for a date without readiness inputs. It keeps the
 *  autopilot window on a fixed calendar grid and lets a safety halt be
 *  derived without recording readiness or generating a prescription. */
const blankVector = (date: string): StateVectorRow => ({
  date, readiness_score: 50, hrv_component: 50, load_component: 50,
  sleep_component: 50, spo2_component: 50, acwr: null, acute_load_kg: null,
  chronic_load_kg: null, ln_rmssd: null, hrv_z: null,
  sleep_efficiency_pct: null, spo2_night_mean: null, computed_at_ms: 0,
});

/** Valid niggle regions (the engine's structural joints). */
const JOINT_SET = new Set<string>(JOINTS);
/** Per-process monotonic counter feeding the niggle TEXT id (combined with a
 *  random suffix so a restart that resets it to 0 can never collide). */
let niggleSeq = 0;

/**
 * Today's reports as derivePrescription reads them, and whether a chest-symptom
 * report stopped training today.
 *
 * Deriving from the database means a halt survives an app kill and a profile
 * edit can never resurrect a damped prescription.
 */
const readTodaysReports = (d: DB, today: string): TodaysReports => {
  // #179: a Stop-level in-session report leaves a halt row with no matched
  // entry (sessionReportStop.ts). It is read as a recorded halt.
  const sessionStopHalts = rowsOf<{ report_id: number }>(d.executeSync(
    'SELECT report_id FROM subjective_report WHERE date = ? AND matched_entry_id IS NULL AND halt = 1 ORDER BY report_id',
    [today],
  ));
  // Each matched report carries its persisted 1-10 severity (012 side-car;
  // null for pre-severity rows) — derivePrescription severity-gates the
  // matched guardrail by it + training age (DOMS-vs-structural).
  // `halt` is the RECORDED halt for the row — a fact re-derivation must honor
  // even if the athlete's training age later changes (a halt is never relaxed).
  const reports = rowsOf<{ matched_entry_id: string; severity: number | null; halt: number }>(d.executeSync(
    'SELECT sr.matched_entry_id, sr.halt, rs.severity FROM subjective_report sr LEFT JOIN report_severity rs ON rs.report_id = sr.report_id WHERE sr.date = ? AND sr.matched_entry_id IS NOT NULL ORDER BY sr.report_id',
    [today],
  ))
    .map((r) => {
      const entry = entryById(r.matched_entry_id);
      return entry === undefined ? null : { entry, severity: r.severity, wasHalt: r.halt === 1 };
    })
    .filter((r): r is { entry: PhraseEntry; severity: number | null; wasHalt: boolean } => r !== null);
  // One is enough: every such row carries the same recorded halt.
  if (sessionStopHalts.length > 0) reports.push({ entry: SESSION_REPORT_STOP_ENTRY, severity: null, wasHalt: true });
  return { reports, chestStopDay: reports.some((r) => r.wasHalt && r.entry.id === CHEST_STOP_ENTRY_ID) ? today : null };
};

/** Layer-2 inputs from real training history, always for the CURRENT date —
 *  the active session never counts against itself. */
const profileCtx = (
  d: DB,
  today: string,
  activeSessionId: number,
): ProfileContext => ({
  sessionsToday: Number(rowsOf<{ c: number }>(d.executeSync(
    `SELECT count(DISTINCT s.session_id) AS c
     FROM session s JOIN set_record sr ON sr.session_id = s.session_id
     WHERE s.session_date = ? AND s.session_id != ?`,
    [today, activeSessionId],
  ))[0]?.c ?? 0),
  trainedDaysLast7: Number(rowsOf<{ c: number }>(d.executeSync(
    `SELECT count(DISTINCT s.session_date) AS c
     FROM session s JOIN set_record sr ON sr.session_id = s.session_id
     WHERE s.session_date >= date(?, '-6 days') AND s.session_date <= ?`,
    [today, today],
  ))[0]?.c ?? 0),
});

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

// ---------------------------------------------------------------------------
// Semantic triage singletons (native-adjacent, non-serializable: module level)
// ---------------------------------------------------------------------------
let embedder: Embedder | null = null;
let safetyReader: SafetyReader | null = null;
let questionIndex: QuestionIndex | null = null;
/** Health Connect bridge; null = device cannot serve biometrics (by design,
 *  nothing else in the app changes — subjective-triage-only routing). */
let biometrics: BiometricsBridge | null = null;
/** Upper bound on one native Health read (see syncBiometrics). Generous: a
 *  week of compacted reads finishes in well under a second on device. */
const BIOMETRICS_READ_TIMEOUT_MS = 30_000;
/** Upper bound on the read-only permission check at boot (see
 *  connectBiometrics). It normally answers at once. */
const BIOMETRICS_STATUS_TIMEOUT_MS = 10_000;
/**
 * Health permission operations are ORDERED (reviewed async-ownership repair,
 * ported 2026-10-04). Every connect/request/disconnect starts a new revision
 * bound to the athlete and store context it began in. A result that settles
 * after a newer operation, an athlete switch (including A -> B -> A), a new
 * athlete, a restore or a bridge replacement changes nothing: an old
 * already-granted check can no longer overwrite a newer explicit denial, and
 * no stale grant starts a read. `pending` marks a startup check that has not
 * settled for its context, so the post-boot handoff can re-check it read-only.
 */
type BiometricsPermissionOperation = {
  revision: number;
  intent: 'connect' | 'request' | 'disconnect';
  athleteContextRevision: number;
  athleteId: string;
  pending: boolean;
};
let biometricsPermissionOperation: BiometricsPermissionOperation = {
  revision: 0, intent: 'disconnect', athleteContextRevision: 0, athleteId: 'default', pending: false,
};
/** The permission revision whose one automatic post-grant sync already ran. */
let biometricsBootSyncRevision = -1;
const beginBiometricsPermissionOperation = (
  intent: BiometricsPermissionOperation['intent'], pending: boolean, athleteId: string,
): BiometricsPermissionOperation => {
  biometricsPermissionOperation = {
    revision: biometricsPermissionOperation.revision + 1,
    intent,
    athleteContextRevision,
    athleteId,
    pending,
  };
  return biometricsPermissionOperation;
};
let codebaseCache: LoadedCodebase | null = null;
const getCodebase = (): LoadedCodebase => {
  if (codebaseCache === null) {
    codebaseCache = loadCodebase(
      phraseCodebaseJson as unknown as PhraseCodebase,
      phraseVectorsJson.vectors,
    );
  }
  return codebaseCache;
};

/** matched_entry_id -> entry, covering curated entries AND the deterministic
 *  red-flag overrides (so persisted reports re-resolve after restart). */
let entryIndexCache: Map<string, PhraseEntry> | null = null;
const entryById = (id: string): PhraseEntry | undefined => {
  if (entryIndexCache === null) {
    entryIndexCache = new Map(getCodebase().entries.map((e) => [e.id, e]));
    entryIndexCache.set(RED_FLAG_PAIN.id, RED_FLAG_PAIN);
    entryIndexCache.set(RED_FLAG_SYSTEMIC.id, RED_FLAG_SYSTEMIC);
  }
  return entryIndexCache.get(id);
};

// --- movement row <-> object mapping ------------------------------------------
interface MovementRow {
  movement_id: number; name: string; pattern: string;
  is_compound: number; required_json: string | null;
  // 010 LEFT JOINs — null when no movement_detail / movement_preference row.
  base_name: string | null; supported_prefixes: string | null; target_muscles: string | null;
  difficulty_rating: string | null; preference: number | null;
  beginner_ok: number | null;
  logging_mode: string | null;
  instructions: string | null; cues: string | null; video_placeholder_uri: string | null;
  media_asset_key: string | null; media_status: string | null; media_revision: number | null;
  coaching_intent: string | null;
  time_default_sets: number | null; time_target_seconds: number | null;
  progression_group: string | null; progression_rank: number | null;
  scope: string | null;
  sport_tracking: number | null;
  implement: string | null;
}
const PREFIX_SET = new Set<string>(MOVEMENT_PREFIXES);
const MEDIA_STATUS_SET = new Set<string>(['planned', 'external_fallback', 'ready']);
const parseStringArray = (json: string | null): string[] => {
  try {
    const value = JSON.parse(json ?? '[]') as unknown;
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
};
/** Parse movement_detail.supported_prefixes, keeping only canonical tokens —
 *  an unknown/garbage token is dropped rather than offered in the dropdown. */
const parsePrefixes = (json: string | null): MovementPrefix[] => {
  try {
    const v = JSON.parse(json ?? '[]') as unknown;
    return Array.isArray(v)
      ? v.filter((x): x is MovementPrefix => typeof x === 'string' && PREFIX_SET.has(x))
      : [];
  } catch {
    return [];
  }
};
/** Coerce a raw preference cell to the {-1,0,1} domain (null/garbage -> 0). */
const toPreference = (n: number | null): MovementPreference =>
  n === MOVEMENT_PREFERENCE.AVOID || n === MOVEMENT_PREFERENCE.PRIORITIZE
    ? n
    : MOVEMENT_PREFERENCE.NEUTRAL;
const movementFromRow = (r: MovementRow): Movement => {
  let required: string[] = [];
  try {
    required = parseStringArray(r.required_json);
  } catch {
    /* unreadable requirement rows fail toward "needs nothing" */
  }
  return {
    movement_id: r.movement_id, name: r.name, pattern: r.pattern,
    is_compound: r.is_compound === 1, required,
    baseName: r.base_name ?? r.name,
    supportedPrefixes: parsePrefixes(r.supported_prefixes),
    difficulty: (r.difficulty_rating ?? 'Intermediate') as DifficultyRating,
    beginnerOk: r.beginner_ok === 1,
    loggingMode: r.logging_mode === 'time' ? 'time' : 'reps',
    instructions: r.instructions ?? '',
    cues: r.cues ?? '',
    media: r.media_asset_key !== null
      && r.media_status !== null
      && MEDIA_STATUS_SET.has(r.media_status)
      && r.media_revision !== null
      ? {
          assetKey: r.media_asset_key,
          status: r.media_status as MovementMediaStatus,
          revision: r.media_revision,
          fallbackUrl: (r.video_placeholder_uri ?? '').trim().length > 0
            ? r.video_placeholder_uri
            : null,
        }
      : null,
    targetMuscles: parseStringArray(r.target_muscles),
    coachingIntent: r.coaching_intent ?? null,
    timePolicy: r.time_default_sets !== null && r.time_target_seconds !== null
      ? { defaultSets: r.time_default_sets, targetSeconds: r.time_target_seconds }
      : null,
    preference: toPreference(r.preference),
    progressionGroup: r.progression_group,
    progressionRank: r.progression_rank,
    // 'full_body' is the only legal movement_scope.scope value; anything else
    // (including a NULL LEFT JOIN) reads as "not scoped".
    scope: r.scope === 'full_body' ? 'full_body' : null,
    sportTracking: r.sport_tracking === 1,
    implement: r.implement ?? null,
  };
};

const MOVEMENT_LIBRARY_SQL = `SELECT m.movement_id, m.name, m.pattern, m.is_compound,
  (SELECT json_group_array(me.item) FROM movement_equipment me WHERE me.movement_id = m.movement_id) AS required_json,
  d.base_name, d.supported_prefixes, d.difficulty_rating, d.target_muscles, d.instructions, d.cues, d.video_placeholder_uri,
  mm.asset_key AS media_asset_key, mm.status AS media_status, mm.revision AS media_revision,
  ci.coaching_intent, tp.default_sets AS time_default_sets, tp.target_seconds AS time_target_seconds, p.preference,
  (w.movement_id IS NOT NULL) AS beginner_ok, lm.mode AS logging_mode, mp.progression_group, mp.progression_rank,
  ms.scope AS scope, (mst.movement_id IS NOT NULL) AS sport_tracking,
  t.implement AS implement
  FROM movement m LEFT JOIN movement_detail d ON d.movement_id = m.movement_id LEFT JOIN movement_taxonomy t ON t.movement_id = m.movement_id LEFT JOIN movement_media mm ON mm.movement_id = m.movement_id LEFT JOIN movement_coaching_intent ci ON ci.movement_id = m.movement_id LEFT JOIN movement_time_policy tp ON tp.movement_id = m.movement_id LEFT JOIN movement_preference p ON p.movement_id = m.movement_id LEFT JOIN movement_beginner_whitelist w ON w.movement_id = m.movement_id LEFT JOIN movement_logging_mode lm ON lm.movement_id = m.movement_id LEFT JOIN movement_progression mp ON mp.movement_id = m.movement_id LEFT JOIN movement_scope ms ON ms.movement_id = m.movement_id LEFT JOIN movement_sport_tracking mst ON mst.movement_id = m.movement_id ORDER BY m.movement_id`;


/** Map the 023 side-car (or a conservative legacy rep fallback) into one
 * target union. Historic sessions without the side-car stay readable. */
const targetFromFields = (
  kind: string | null | undefined,
  reps: number | null | undefined,
  seconds: number | null | undefined,
  fallbackReps: number | null | undefined,
): SlotTarget => {
  if (kind === 'time' && typeof seconds === 'number' && seconds > 0) {
    return { kind: 'time', seconds: Math.round(seconds) };
  }
  return { kind: 'reps', reps: Math.max(1, Math.round(reps ?? fallbackReps ?? 1)) };
};

const targetForMovement = (movement: Movement | undefined, fallbackReps = 5): SlotTarget => {
  if (movement?.loggingMode === 'time') {
    // Every shipped time-mode movement has a 023 policy. The one-second
    // fallback preserves the SQL union contract without inventing a workout.
    return { kind: 'time', seconds: movement.timePolicy?.targetSeconds ?? 1 };
  }
  return { kind: 'reps', reps: Math.max(1, Math.round(fallbackReps)) };
};

const defaultSetsForTarget = (movement: Movement | undefined, fallbackSets: number): number =>
  movement?.loggingMode === 'time' && movement.timePolicy !== null
    ? movement.timePolicy.defaultSets
    : fallbackSets;

/** Beginner routes are defensive at every entry point: a curated whitelist may
 * admit an Intermediate staple, but an Advanced/Elite movement never leaks
 * through a plan picker, substitution, session start, or renderer. */
const permittedForProfile = (
  movement: Movement | undefined,
  profile: UserProfile,
  accessContext: ExecutableMovementAccessContext,
): boolean =>
  movement !== undefined && isDifficultyAllowed(
    profile.training_age,
    movement.difficulty,
    movement.beginnerOk,
    accessContext,
    movement.sportTracking,
  );

/** Project a store Movement onto the substitution engine's input shape. The
 *  engine never reads SQL; the store assembles this from 001 + 010 columns. */
const toSubMovement = (m: Movement, availableIds: ReadonlySet<number>): SubstitutionMovement => ({
  movement_id: m.movement_id,
  name: m.name,
  pattern: m.pattern as MovementPattern,
  is_compound: m.is_compound,
  difficulty: m.difficulty,
  beginnerOk: m.beginnerOk,
  capabilityAvailable: availableIds.has(m.movement_id),
  sportTracking: m.sportTracking,
  family: m.baseName,
  required: m.required,
  preference: m.preference,
});

/** Resolve active niggles into movement-level safety exclusions using the same
 * pattern/joint map as substitutions. Safety remains an outer hard gate. */
/** Joints with an active niggle at or above the athlete's triage threshold. */
const activeNiggleJoints = (
  profile: UserProfile,
  niggles: readonly NiggleInput[],
): ReadonlySet<Joint> => {
  const injuredJoints = new Set<Joint>();
  const triageMin = EXPERIENCE_SEVERITY[profile.training_age].triageMin;
  for (const niggle of niggles) {
    if (niggle.severity < triageMin) continue;
    const key = niggle.region.trim().toLowerCase();
    const joint = JOINTS.find((candidate) => candidate.toLowerCase() === key);
    if (joint !== undefined) injuredJoints.add(joint);
  }
  return injuredJoints;
};

const safetyExcludedMovementIdsFor = (
  movements: readonly Movement[],
  profile: UserProfile,
  niggles: readonly NiggleInput[],
): ReadonlySet<number> => {
  const injuredJoints = activeNiggleJoints(profile, niggles);
  if (injuredJoints.size === 0) return new Set<number>();
  return new Set(
    movements
      .filter((movement) => (PATTERN_JOINTS[movement.pattern as MovementPattern] ?? [])
        .some((joint) => injuredJoints.has(joint)))
      .map((movement) => movement.movement_id),
  );
};

interface CapabilityFacts {
  edges: CapabilityEdge[];
  evidence: CapabilityEvidence[];
  attestedEdgeKeys: string[];
  priorExperienceMovementIds: number[];
}

/** Read only the compact access sidecars; historical set rows never enter the
 * runtime resolver or the diagnostic adapter. */
const loadCapabilityFacts = (d: DB): CapabilityFacts => {
  const edges = rowsOf<{
    prerequisite_movement_id: number; movement_id: number; relationship: CapabilityEdge['relationship'];
    min_sessions: number; min_sets_per_session: number; min_value: number;
    value_kind: CapabilityEdge['valueKind']; max_rpe: number | null; requires_attestation: number;
  }>(d.executeSync(`SELECT prerequisite_movement_id, movement_id, relationship,
      min_sessions, min_sets_per_session, min_value, value_kind, max_rpe, requires_attestation
    FROM movement_capability_edge ORDER BY prerequisite_movement_id, movement_id`));
  const evidence = rowsOf<{
    session_id: number; movement_id: number; qualifying_sets: number;
    minimum_value: number; maximum_rpe: number | null; verified: number;
  }>(d.executeSync(`SELECT session_id, movement_id, qualifying_sets, minimum_value, maximum_rpe, verified
    FROM capability_session_evidence WHERE verified = 1 ORDER BY movement_id, session_id`));
  const importedEvidence = rowsOf<{
    history_import_session_id: number; movement_id: number; qualifying_sets: number;
    minimum_value: number; maximum_rpe: number | null;
  }>(d.executeSync(`SELECT ice.history_import_session_id, ice.movement_id, ice.qualifying_sets,
      ice.minimum_value, ice.maximum_rpe
    FROM history_import_capability_evidence ice
    JOIN history_import_session his USING (history_import_session_id)
    JOIN history_import hi USING (history_import_id)
    WHERE hi.verified = 1
    ORDER BY ice.movement_id, ice.history_import_session_id`));
  const attestations = rowsOf<{ prerequisite_movement_id: number; movement_id: number }>(
    d.executeSync('SELECT prerequisite_movement_id, movement_id FROM movement_capability_attestation'),
  );
  const priorExperience = rowsOf<{ movement_id: number }>(d.executeSync(
    'SELECT movement_id FROM movement_prior_experience WHERE revoked_at_ms IS NULL ORDER BY movement_id',
  ));
  return {
    edges: edges.map((edge): CapabilityEdge => ({
      prerequisiteMovementId: edge.prerequisite_movement_id, movementId: edge.movement_id,
      relationship: edge.relationship, minSessions: edge.min_sessions,
      minSetsPerSession: edge.min_sets_per_session, minValue: edge.min_value,
      valueKind: edge.value_kind, maxRpe: edge.max_rpe,
      requiresAttestation: edge.requires_attestation === 1,
    })),
    evidence: [
      ...evidence.map((row): CapabilityEvidence => ({
        movementId: row.movement_id, sessionId: row.session_id,
        qualifyingSets: row.qualifying_sets, minimumValue: row.minimum_value,
        maximumRpe: row.maximum_rpe, verified: row.verified === 1,
      })),
      ...importedEvidence.map((row): CapabilityEvidence => ({
        movementId: row.movement_id, sessionId: `import:${row.history_import_session_id}`,
        qualifyingSets: row.qualifying_sets, minimumValue: row.minimum_value,
        maximumRpe: row.maximum_rpe, verified: true,
      })),
    ],
    attestedEdgeKeys: attestations.map((row) => `${row.prerequisite_movement_id}:${row.movement_id}`),
    priorExperienceMovementIds: priorExperience.map((row) => row.movement_id),
  };
};

/** Resolve the shared law for one explicit presentation/execution context. */
const capabilityMovementAvailability = (
  d: DB,
  movements: readonly Movement[],
  profile: UserProfile,
  accessContext: MovementAccessContext,
  priorExperienceMovementIds: ReadonlySet<number>,
  safetyExcludedMovementIds: ReadonlySet<number>,
): readonly MovementAvailability[] => {
  const facts = loadCapabilityFacts(d);
  return resolveMovementAvailability({
    movements: movements.map((movement) => ({
      movementId: movement.movement_id, difficulty: movement.difficulty,
      beginnerOk: movement.beginnerOk, sportTracking: movement.sportTracking,
      requiredEquipment: movement.required,
    })),
    edges: facts.edges,
    evidence: facts.evidence,
    attestedEdgeKeys: new Set(facts.attestedEdgeKeys),
    priorExperienceMovementIds,
    trainingAge: profile.training_age,
    accessContext,
    equipment: new Set(profile.equipment_inventory),
    safetyExcludedMovementIds,
  });
};

/** A planned session's frozen routine stress review, or null for a generated
 *  session. Shared by today's plan and the #228 off-plan start. */
const readPlannedRoutineStress = (d: DB, plannedSessionId: number): TodayPlan['routineStress'] => {
  const row = rowsOf<{
    routine_day_index: number; family_decisions_json: string; warnings_json: string;
    recommendations_json: string; adaptations_json: string;
  }>(d.executeSync(
    `SELECT routine_day_index, family_decisions_json, warnings_json,
            recommendations_json, adaptations_json
       FROM planned_session_routine_context WHERE planned_session_id = ?`,
    [plannedSessionId],
  ))[0];
  return row === undefined ? null : {
    routineDayIndex: row.routine_day_index,
    familyDecisions: parseRoutineFamilyDecisions(row.family_decisions_json),
    warnings: parseStringArray(row.warnings_json),
    recommendations: parseStringArray(row.recommendations_json),
    adaptations: parseStringArray(row.adaptations_json),
  };
};

/** #217: the competition lifts and beginner basics a declaration would clear. */
const priorExperienceDeclarationOptions = (
  movements: readonly Movement[],
  verdicts: readonly MovementAvailability[],
): PriorExperienceDeclarationOptions => {
  const clears = new Set(verdicts.filter(priorExperienceWouldClear).map((verdict) => verdict.movementId));
  return {
    anchors: ANCHOR_MOVEMENT_NAMES.flatMap((name) => {
      const movement = movements.find((candidate) => candidate.name === name);
      return movement !== undefined && clears.has(movement.movement_id)
        ? [{ movementId: movement.movement_id, name }] : [];
    }),
    basicMovementIds: movements
      .filter((movement) => movement.difficulty === 'Beginner' && clears.has(movement.movement_id))
      .map((movement) => movement.movement_id)
      .sort((a, b) => a - b),
  };
};

/** The finished count the runner keeps for a slot swapped after logged sets;
 *  the database row and the in-memory plan use the same number, so the
 *  checkpoint always matches the frozen plan. Falls back to the logged rows. */
const retainedSetsForSwap = (runner: RunnerState | null, sessionPlanSlotId: number, loggedSetsCount: number): number => {
  const index = runner === null ? -1 : runner.slots.findIndex((candidate) => candidate.sessionPlanSlotId === sessionPlanSlotId);
  return Math.max(1, index >= 0 ? (runner!.slotSetCounts[index] ?? loggedSetsCount) : loggedSetsCount);
};

const capabilityAvailableMovementIds = (
  d: DB,
  movements: readonly Movement[],
  profile: UserProfile,
  accessContext: ExecutableMovementAccessContext,
  priorExperienceMovementIds: ReadonlySet<number>,
  safetyExcludedMovementIds: ReadonlySet<number>,
): ReadonlySet<number> => new Set(
  capabilityMovementAvailability(
    d, movements, profile, accessContext, priorExperienceMovementIds, safetyExcludedMovementIds,
  )
    .filter((row) => row.state === 'available')
    .map((row) => row.movementId),
);

const seedFreeFormSessionPlan = (
  d: DB,
  movements: readonly Movement[],
  profile: UserProfile,
  capabilityAvailable: ReadonlySet<number>,
  plannedSets: number,
): PlanSlot[] => {
  const lastMovements = rowsOf<{ movement_id: number }>(d.executeSync(
    `SELECT movement_id FROM set_record
     WHERE session_id = (
       SELECT s.session_id FROM session s
       JOIN set_record r ON r.session_id = s.session_id
       ORDER BY s.session_id DESC LIMIT 1)
     GROUP BY movement_id ORDER BY MIN(set_id)`,
  ));
  return lastMovements.flatMap((m) => {
    const movement = movements.find((item) => item.movement_id === m.movement_id);
    // Repeating old history is still a prescription route. A beginner may
    // never inherit an Advanced movement from a prior athlete tier.
    if (!permittedForProfile(movement, profile, 'weight_room') || !capabilityAvailable.has(m.movement_id)) return [];
    const target = targetForMovement(movement, 5);
    return [{
      sessionPlanSlotId: 0,
      movementId: m.movement_id,
      plannedSets: defaultSetsForTarget(movement, plannedSets),
      plannedReps: target.kind === 'reps' ? target.reps : null,
      target,
      provenanceKind: 'free_form' as const,
      targetRpe: null,
      sourcePlannedSlotId: null,
      originalMovementId: null,
      originalSessionDate: null,
      overrideLoadKg: null,
      overrideReason: null,
      replacedBySessionPlanSlotId: null,
    }];
  });
};

/** True when `startSession()` (no repeat) would open a session with no
 *  exercises: today's plan is absent or already used, and the most recent
 *  logged session gives nothing this athlete may repeat. Reads only. */
export function freeFormStartIsEmpty(): boolean {
  if (db === null) return false;
  const d = db;
  try {
    const { movements, profile, activePriorExperienceMovementIds, niggles, todayPlan, today } = useStore.getState();
    // Past midnight the plan and niggles in state are yesterday's until startSession
    // rolls the day over, so no prediction is made: the start goes ahead as before.
    if (today !== localToday()) return false;
    // Same rule as startSession: an unused plan for today is consumed, so the start is not empty.
    if (todayPlan !== null) {
      const alreadyPlannedToday = rowsOf<{ c: number }>(d.executeSync(
        'SELECT COUNT(*) AS c FROM session_origin WHERE source_planned_session_id = ?',
        [todayPlan.plannedSessionId],
      ))[0]?.c ?? 0;
      if (alreadyPlannedToday === 0) return false;
    }
    const capabilityAvailable = capabilityAvailableMovementIds(
      d,
      movements,
      profile,
      'weight_room',
      new Set(activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, niggles),
    );
    return seedFreeFormSessionPlan(d, movements, profile, capabilityAvailable, 3).length === 0;
  } catch {
    return false;
  }
}

export const PREPARATION_GATE_MESSAGE = 'Finish, skip or record your preparation before logging your first set.';

/**
 * Build the preparation protocol for a session that is about to start, from
 * the SAME frozen plan and the SAME gates the main work passed: support holds,
 * tier/equipment/capability access and niggle safety. A movement that fails
 * any of them is handed to the policy as excluded, so it can never be
 * rehearsed or ramped, and the policy lists it under "omitted" with the reason.
 *
 * Time: preparation is taken out of the athlete's session limit. When the
 * frozen plan plus the full allowance does not fit, preparation is condensed —
 * never below the reviewed floor — and when even the floor does not fit the
 * plan is left exactly as it was frozen and the overage is stated.
 */
const buildSessionPreparationProtocol = (input: {
  readonly d: DB;
  readonly sessionPlan: readonly PlanSlot[];
  readonly movements: readonly Movement[];
  readonly profile: UserProfile;
  readonly accessContext: ExecutableMovementAccessContext;
  readonly capabilityAvailable: ReadonlySet<number>;
  readonly niggles: readonly NiggleInput[];
  readonly readinessReduced: boolean;
  readonly sessionType: WarmupSessionType;
  readonly sessionOverride: WarmupSessionOverride | null;
}): PreparationProtocol => {
  const { sessionPlan, movements, profile, accessContext, capabilityAvailable, niggles } = input;
  const byId = new Map(movements.map((movement) => [movement.movement_id, movement]));
  const safetyExcluded = safetyExcludedMovementIdsFor(movements, profile, niggles);
  let supportAvailable: (movementId: number) => boolean;
  try {
    const snapshot = supportAdapter().captureEvaluation();
    supportAvailable = (movementId) => snapshot.evaluate(movementSupportTargets([movementId])).status === 'available';
  } catch {
    // Unreadable support state is not permission: nothing is rehearsed or ramped.
    supportAvailable = () => false;
  }
  const presets = readWarmupPresets(input.d);
  const sessionTypeAssignments = readWarmupSessionTypeAssignments(input.d);
  const activePreset = resolveActiveWarmupPreset({
    presets,
    sessionTypeAssignments,
    sessionType: input.sessionType,
    sessionOverride: input.sessionOverride,
  });
  const candidateMovementIds = new Set<number>(sessionPlan.map((slot) => slot.movementId));
  if (activePreset !== null) {
    for (const presetItem of activePreset.items) {
      if (
        (presetItem.sourceKind === 'library_movement' || presetItem.sourceKind === 'prehab_target')
        && presetItem.movementId !== null
      ) {
        candidateMovementIds.add(presetItem.movementId);
      }
    }
  }
  const excludedMovements = new Map<number, { reasonCode: PreparationOmissionReason; detail: string }>();
  for (const movementId of candidateMovementIds) {
    if (!supportAvailable(movementId)) {
      excludedMovements.set(movementId, { reasonCode: 'support_hold', detail: 'it is on hold under your training support settings.' });
    } else if (safetyExcluded.has(movementId)) {
      excludedMovements.set(movementId, { reasonCode: 'safety', detail: 'it loads an area with an active niggle.' });
    } else if (!permittedForProfile(byId.get(movementId), profile, accessContext)
        || !capabilityAvailable.has(movementId)) {
      excludedMovements.set(movementId, { reasonCode: 'capability', detail: 'it is not currently available to you.' });
    }
  }
  const capMin = profile.session_duration_cap_min;
  const mainWorkMin = estimateSessionTime({
    preparationMin: 0,
    slots: sessionPlan.map((slot) => ({ sets: slot.plannedSets, target: slot.target, targetRpe: slot.targetRpe ?? 8 })),
  }).totalMin;
  const allowance = preparationPlanningMinutes(capMin);
  const budgetMin = mainWorkMin + allowance <= capMin
    ? allowance
    : Math.max(PREPARATION_FLOOR_MIN, Math.min(allowance, Math.floor(capMin - mainWorkMin)));
  const timeConflictNote = sessionPlan.length > 0 && mainWorkMin + PREPARATION_FLOOR_MIN > capMin
    ? `This session is estimated at about ${Math.ceil(mainWorkMin + PREPARATION_FLOOR_MIN)} minutes including ${PREPARATION_FLOOR_MIN} minutes of preparation, which is over your ${capMin}-minute session limit. The plan was set earlier and has not been changed, and preparation has not been shortened below ${PREPARATION_FLOOR_MIN} minutes.`
    : null;
  const movementCatalog = new Map(
    movements.map((movement) => [
      movement.movement_id,
      { name: movement.name, pattern: movement.pattern as MovementPattern },
    ]),
  );
  return buildPersonalisedPreparationProtocol({
    tier: profile.training_age,
    accessContext,
    slots: sessionPlan.flatMap((slot) => {
      const movement = byId.get(slot.movementId);
      return movement === undefined ? [] : [{
        movementId: movement.movement_id,
        movementName: movement.name,
        pattern: movement.pattern as MovementPattern,
        isCompound: movement.is_compound,
        // Mirrors SessionScreen: only an explicit Bodyweight first implement is
        // bodyweight evidence; anything else is treated as externally loaded.
        externallyLoaded: movement.supportedPrefixes[0] !== 'Bodyweight',
        target: slot.target,
      }];
    }),
    excludedMovements,
    restrictedJoints: [...activeNiggleJoints(profile, niggles)],
    readinessReduced: input.readinessReduced,
    budgetMin,
    timeConflictNote,
    preset: activePreset,
    movementCatalog,
    mainWorkMin,
    capMin,
  });
};

/**
 * Run one preparation write for the live session inside its own transaction,
 * then re-read the durable row. The re-read happens whether or not the write
 * applied, so a duplicate tap or a stale screen shows the athlete what is
 * actually stored rather than an error.
 */
const mutatePreparation = (
  expectedRevision: number,
  write: (d: DB, preparation: ActivePreparation, nowMs: number) => boolean,
): boolean => {
  const { session, preparation } = useStore.getState();
  if (session === null || preparation === null || preparation.sessionId !== session.sessionId) return false;
  const d = getDb();
  const nowMs = Date.now();
  let applied = false;
  d.executeSync('BEGIN');
  try {
    applied = expectedRevision === preparation.revision && write(d, preparation, nowMs);
    d.executeSync('COMMIT');
  } catch (error) {
    try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
    useStore.setState({ error: error instanceof Error ? error.message : String(error) });
    applied = false;
  }
  useStore.setState({ preparation: readSessionPreparation(d, session.sessionId) });
  return applied;
};

/** Before session start, mutations belong to today's performance context. Once
 * a session exists, its frozen context is the only authority. */
const executionContextForState = (state: Pick<
  KineticsStore,
  'session' | 'todayPlan' | 'activeSessionAccessContext'
>): ExecutableMovementAccessContext | null => {
  // Active-session mutations must use the frozen context. Missing context is
  // an unverifiable state, not permission to infer a different one.
  if (state.session !== null) return state.activeSessionAccessContext;
  return state.todayPlan === null
    ? 'weight_room'
    : accessContextForBlockFocus(state.todayPlan.focus as BlockFocus);
};

const routineRoleEligibility = (d: DB): Record<RoutineRole, ReadonlySet<number>> => {
  const result: Record<RoutineRole, Set<number>> = {
    major: new Set<number>(), supplementary: new Set<number>(), accessory: new Set<number>(), conditional: new Set<number>(),
  };
  const rows = rowsOf<{ movement_id: number; role: RoutineRole }>(d.executeSync(
    'SELECT movement_id, role FROM movement_role_eligibility ORDER BY role, movement_id',
  ));
  for (const row of rows) result[row.role].add(row.movement_id);
  return result;
};

const routineLegacyRoleAllowanceKey = (
  dayIndex: number,
  movementId: number,
  role: RoutineRole,
): string => `${dayIndex}:${movementId}:${role}`;

const routineLegacyRoleAllowances = (
  d: DB,
  routineTemplateId: number,
): readonly RoutineLegacyRoleAllowance[] => rowsOf<{
  day_index: number; movement_id: number; role: 'supplementary';
}>(d.executeSync(
  `SELECT day_index, movement_id, role
     FROM routine_template_legacy_role_allowance
    WHERE routine_template_id = ?
    ORDER BY day_index, movement_id`,
  [routineTemplateId],
)).map((row) => ({
  dayIndex: row.day_index,
  movementId: row.movement_id,
  role: row.role,
}));

const routinePlanningContract = (d: DB): RoutinePlanningContract => ({
  liftFamilies: rowsOf<{
    movement_id: number; family: string; stress_coefficient: number;
    preferred_purpose: RoutineStressPurpose | null;
  }>(d.executeSync(
    `SELECT movement_id, family, stress_coefficient, preferred_purpose
       FROM movement_lift_family ORDER BY family, movement_id`,
  )).map((row) => ({
    movementId: row.movement_id,
    family: row.family,
    stressCoefficient: row.stress_coefficient,
    preferredPurpose: row.preferred_purpose,
  })),
  assistance: rowsOf<{
    major_family: string; movement_id: number; distance: number;
    stress_factor: number; fatigue_cost: number; reason: string;
  }>(d.executeSync(
    `SELECT major_family, movement_id, distance, stress_factor, fatigue_cost, reason
       FROM movement_assistance_relationship ORDER BY major_family, distance, movement_id`,
  )).map((row) => ({
    family: row.major_family,
    movementId: row.movement_id,
    distance: row.distance as 1 | 2 | 3,
    stressFactor: row.stress_factor,
    fatigueCost: row.fatigue_cost,
    reason: row.reason,
  })),
});

const ROUTINE_STRESS_PURPOSES = new Set<RoutineStressPurpose>([
  'heavy', 'volume', 'technique', 'speed', 'low_fatigue',
]);
const ROUTINE_STRESS_LEVELS = new Set(['low', 'moderate', 'high']);
const isFiniteNonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRoutineSessionFamilyStress = (value: unknown): value is RoutineSessionFamilyStress => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return Number.isInteger(row.dayIndex) && Number(row.dayIndex) >= 1 && Number(row.dayIndex) <= 7
    && row.exposureCount === 1
    && Number.isInteger(row.variationCount) && Number(row.variationCount) >= 1
    && isFiniteNonnegative(row.equivalentVolume)
    && isFiniteNonnegative(row.initialStress)
    && isFiniteNonnegative(row.finalStress)
    && isFiniteNonnegative(row.budget)
    && typeof row.level === 'string' && ROUTINE_STRESS_LEVELS.has(row.level);
};
const isRoutineFamilyStressDecision = (value: unknown): value is RoutineFamilyStressDecision => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.family === 'string' && row.family.length > 0
    && Number.isInteger(row.exposureCount) && Number(row.exposureCount) >= 1
    && Number.isInteger(row.variationCount) && Number(row.variationCount) >= 1
    && isFiniteNonnegative(row.equivalentVolume)
    && isFiniteNonnegative(row.initialStress)
    && isFiniteNonnegative(row.finalStress)
    && isFiniteNonnegative(row.weeklyBudget)
    && typeof row.level === 'string' && ROUTINE_STRESS_LEVELS.has(row.level)
    && Array.isArray(row.purposes) && row.purposes.every(
      (purpose) => typeof purpose === 'string'
        && ROUTINE_STRESS_PURPOSES.has(purpose as RoutineStressPurpose),
    )
    && Array.isArray(row.sessions) && row.sessions.every(isRoutineSessionFamilyStress)
    && Array.isArray(row.adaptations) && row.adaptations.every((item) => typeof item === 'string');
};
const parseRoutineFamilyDecisions = (json: string | null): RoutineFamilyStressDecision[] => {
  try {
    const value = JSON.parse(json ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter(isRoutineFamilyStressDecision) : [];
  } catch {
    return [];
  }
};
// --- profile row <-> object mapping ------------------------------------------
interface ProfileRow {
  objective: string; training_age: string; weekly_frequency: number;
  max_sessions_per_day: number; session_duration_cap_min: number;
  base_rpe_cap: number; target_energy_system: string;
  progression_methodology: string; injury_flags: string;
  mobility_limits: string; equipment_inventory: string;
}
const parseBodyNotes = (json: string): UserProfile['injury_flags'] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v)
      ? v.filter((x): x is { region: string; note: string } =>
          typeof x === 'object' && x !== null &&
          typeof (x as { region?: unknown }).region === 'string' &&
          typeof (x as { note?: unknown }).note === 'string')
      : [];
  } catch {
    return [];
  }
};
/** Fail-closed inventory parsing: canonicalize an EXPLICIT selection against
 *  the full persisted union (so a chosen specialist item survives), but recover
 *  a damaged cell to STANDARD items only (so no fallback ever grants one).
 *  The branch logic and its tests live in ./equipmentInventory; adjacent
 *  parseBodyNotes above fails closed to [] the same way. */
const parseInventory = (json: string): UserProfile['equipment_inventory'] =>
  inventoryFromRowCell(json, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS);
const profileFromRow = (r: ProfileRow): UserProfile => ({
  ...(DEFAULT_PROFILE as UserProfile),
  ...r,
  injury_flags: parseBodyNotes(r.injury_flags),
  mobility_limits: parseBodyNotes(r.mobility_limits),
  equipment_inventory: parseInventory(r.equipment_inventory),
} as UserProfile);

// --- profile slots (013) + state wipe ----------------------------------------
/** A saved profile snapshot (profile_slot row), projected for the UI. */
export interface ProfileSlot {
  slotId: number;
  name: string;
  trainingAge: string;
  isActive: boolean;
}

/** Serialize a profile to the profile_slot JSON snapshot shape. */
const profileToJsonString = (p: UserProfile): string => JSON.stringify({
  objective: p.objective, training_age: p.training_age,
  weekly_frequency: p.weekly_frequency, max_sessions_per_day: p.max_sessions_per_day,
  session_duration_cap_min: p.session_duration_cap_min, base_rpe_cap: p.base_rpe_cap,
  target_energy_system: p.target_energy_system, progression_methodology: p.progression_methodology,
  injury_flags: p.injury_flags, mobility_limits: p.mobility_limits,
  equipment_inventory: inventoryToSnapshot(p.equipment_inventory),
});

/** Coerce a value into an enum, falling back to a default when it is not a
 *  member — so a corrupt/hand-edited slot can NEVER carry an out-of-domain enum
 *  into the athlete_profile CHECKs. */
const inEnum = <T extends string>(v: unknown, arr: readonly T[], d: T): T =>
  typeof v === 'string' && (arr as readonly string[]).includes(v) ? (v as T) : d;

/** Parse a profile_slot snapshot back to a UserProfile. Fully VALIDATED +
 *  CLAMPED here (enum membership + numeric domains) so the result always
 *  satisfies the athlete_profile CHECKs — the switch persists it atomically and
 *  must never throw on a malformed slot. Falls back to DEFAULT_PROFILE on any
 *  parse failure. */
const profileFromJsonString = (json: string): UserProfile => {
  try {
    const o = JSON.parse(json) as Record<string, unknown>;
    const num = (k: string, lo: number, hi: number, d: number): number =>
      clamp(typeof o[k] === 'number' ? (o[k] as number) : d, lo, hi);
    return {
      ...DEFAULT_PROFILE,
      objective: inEnum(o.objective, OBJECTIVES, DEFAULT_PROFILE.objective),
      training_age: inEnum(o.training_age, TRAINING_AGES, DEFAULT_PROFILE.training_age),
      weekly_frequency: Math.round(num('weekly_frequency', 1, 7, DEFAULT_PROFILE.weekly_frequency)),
      max_sessions_per_day: Math.round(num('max_sessions_per_day', 1, 3, DEFAULT_PROFILE.max_sessions_per_day)),
      session_duration_cap_min: Math.round(num('session_duration_cap_min', 15, 240, DEFAULT_PROFILE.session_duration_cap_min)),
      base_rpe_cap: clamp(Math.round(num('base_rpe_cap', 5, 10, DEFAULT_PROFILE.base_rpe_cap) * 2) / 2, 5, 10),
      target_energy_system: inEnum(o.target_energy_system, ENERGY_SYSTEMS, DEFAULT_PROFILE.target_energy_system),
      progression_methodology: inEnum(o.progression_methodology, PROGRESSION_METHODS, DEFAULT_PROFILE.progression_methodology),
      injury_flags: parseBodyNotes(JSON.stringify(o.injury_flags ?? [])),
      mobility_limits: parseBodyNotes(JSON.stringify(o.mobility_limits ?? [])),
      equipment_inventory: inventoryFromSnapshot(
        o.equipment_inventory, EQUIPMENT_ITEMS, STANDARD_EQUIPMENT_ITEMS,
      ),
    };
  } catch {
    return DEFAULT_PROFILE;
  }
};

/** The block-wipe DELETEs (no transaction — the caller wraps them). Removes the
 *  ACTIVE block (FK-cascades planned_session -> planned_slot -> slot_override,
 *  and block_meta) plus today's volatile subjective reports (cascades
 *  report_severity) and niggles. set_record + the mech_daily triggers are
 *  untouched: logged training history is preserved. */
const runBlockWipe = (d: DB, today: string): void => {
  // Named explicitly: with foreign keys off the cascade would not run, and a
  // block id is reused once its row is gone.
  deleteBlockEmphasisFor(d, 'active');
  d.executeSync(
    `DELETE FROM planned_slot_backoff WHERE planned_slot_id IN (
       SELECT ps.planned_slot_id FROM planned_slot ps
       JOIN planned_session p ON p.planned_session_id = ps.planned_session_id
       JOIN training_block tb ON tb.block_id = p.block_id
       WHERE tb.status = 'active'
     )`,
  );
  d.executeSync(
    `DELETE FROM planned_session_warmup_override WHERE planned_session_id IN (
       SELECT p.planned_session_id FROM planned_session p
       JOIN training_block tb ON tb.block_id = p.block_id
       WHERE tb.status = 'active'
     )`,
  );
  d.executeSync(
    "DELETE FROM training_block_meet_meta WHERE block_id IN (SELECT block_id FROM training_block WHERE status = 'active')",
  );
  d.executeSync("DELETE FROM training_block WHERE status = 'active'");
  d.executeSync('DELETE FROM subjective_report WHERE date = ?', [today]);
  d.executeSync('DELETE FROM niggle WHERE reported_at_ms >= ?', [startOfTodayMs()]);
};

const defaultUiPreferences = (profile: UserProfile): UiPreferences => ({
  sessionModeOverride: null,
  readinessDetail: profile.training_age === 'beginner' ? 'summary' : 'full',
  restTimerEnabled: true,
  textScale: 'system',
  descriptionMode: 'compact',
});

const uiPreferencesFromRow = (
  row: { session_mode_override: string | null; readiness_detail: string | null; rest_timer_enabled: number | null; text_scale: string | null; description_mode: string | null } | undefined,
  profile: UserProfile,
): UiPreferences => {
  const fallback = defaultUiPreferences(profile);
  return {
    sessionModeOverride: row?.session_mode_override === 'guided' || row?.session_mode_override === 'self_directed'
      ? row.session_mode_override
      : null,
    readinessDetail: row?.readiness_detail === 'full' || row?.readiness_detail === 'summary'
      ? row.readiness_detail
      : fallback.readinessDetail,
    restTimerEnabled: row?.rest_timer_enabled !== 0,
    textScale: row?.text_scale === 'large' || row?.text_scale === 'extra_large' || row?.text_scale === 'system'
      ? row.text_scale
      : 'system',
    descriptionMode: row?.description_mode === 'expanded' ? 'expanded' : fallback.descriptionMode,
  };
};
/** Resolve the mode once at session creation. The nullable override intentionally
 * never retroactively changes an active session. */
const modeForNewSession = (preferences: UiPreferences, profile: UserProfile): SessionMode =>
  preferences.sessionModeOverride ?? (profile.training_age === 'beginner' ? 'guided' : 'self_directed');

const runnerSlotsForPlan = (
  plan: readonly PlanSlot[],
  movements: readonly Movement[],
) => plan.map((slot) => ({
  sessionPlanSlotId: slot.sessionPlanSlotId,
  plannedSlotId: slot.sourcePlannedSlotId,
  movementId: slot.movementId,
  movementName: movements.find((movement) => movement.movement_id === slot.movementId)?.name ?? 'Movement',
  sets: slot.plannedSets,
  target: slot.target,
  targetRpe: slot.targetRpe ?? 8,
}));

/** Checkpoint and scalar projection are committed in the same SQLite transaction
 * as the set/plan mutation that produced them. */
const persistRunnerCheckpoint = (
  d: DB,
  sessionId: number,
  mode: SessionMode,
  runner: RunnerState,
): void => {
  const current = currentRunnerSlot(runner);
  d.executeSync(
    `INSERT INTO session_runner_checkpoint
       (session_id, session_mode, phase, current_session_plan_slot_id, current_set_index,
        rest_target_seconds, rest_started_at_ms, substitution_offered_for_session_plan_slot_id,
        runner_state_json, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       session_mode = excluded.session_mode,
       phase = excluded.phase,
       current_session_plan_slot_id = excluded.current_session_plan_slot_id,
       current_set_index = excluded.current_set_index,
       rest_target_seconds = excluded.rest_target_seconds,
       rest_started_at_ms = excluded.rest_started_at_ms,
       substitution_offered_for_session_plan_slot_id = excluded.substitution_offered_for_session_plan_slot_id,
       runner_state_json = excluded.runner_state_json,
       updated_at_ms = excluded.updated_at_ms`,
    [
      sessionId,
      mode,
      runner.phase,
      current?.sessionPlanSlotId ?? null,
      current === null ? null : runner.setIndex,
      runner.restSecondsTarget,
      runner.restStartedAtMs,
      runner.substitutionOfferedForSessionPlanSlotId,
      serializeRunner(runner),
      runner.updatedAtMs ?? 0,
    ],
  );
};

interface FinalizationLoggedSet {
  readonly setId: number;
  readonly setIndex: number;
  readonly movementId: number;
  readonly sessionPlanSlotId: number | null;
  readonly sourcePlannedSlotId: number | null;
  readonly prescribedReps: number | null;
  readonly reps: number;
  readonly rpe: number | null;
}

interface SessionFinalizationSnapshot {
  readonly sessionDate: string;
  readonly startedAtMs: number | null;
  readonly originKind: SessionOutcomeOriginKind;
  readonly sourcePlannedSessionId: number | null;
  readonly sessionMode: SessionMode;
  readonly runner: RunnerState;
  readonly hasPersistedSafetyHalt: boolean;
  readonly slots: SessionOutcomeInput['slots'];
  readonly sets: SessionOutcomeInput['sets'];
  readonly loggedSets: readonly FinalizationLoggedSet[];
}

const doseFromFields = (
  kind: string | null,
  reps: number | null,
  seconds: number | null,
): RunnerTarget | null => {
  if (kind === 'reps' && Number.isInteger(reps) && reps !== null && reps >= 1 && reps <= 100) {
    return { kind: 'reps', reps };
  }
  if (kind === 'time' && Number.isInteger(seconds) && seconds !== null && seconds >= 1 && seconds <= 7200) {
    return { kind: 'time', seconds };
  }
  return null;
};

/** Read every Phase 18 classification input from SQLite while the caller's
 * finalization transaction is open. Historical rows without 026 snapshots
 * remain present through LEFT JOINs and therefore classify as unknown. */
const hydrateSessionFinalization = (d: DB, sessionId: number): SessionFinalizationSnapshot => {
  const checkpoint = rowsOf<{
    session_mode: string;
    phase: string;
    runner_state_json: string;
    session_date: string;
    started_at_ms: number | null;
  }>(d.executeSync(
    'SELECT c.session_mode, c.phase, c.runner_state_json, s.session_date, s.started_at_ms FROM session_runner_checkpoint c JOIN session s ON s.session_id = c.session_id WHERE c.session_id = ?',
    [sessionId],
  ))[0];
  if (checkpoint === undefined) throw new Error('Session checkpoint is missing; reopen the session before finishing.');
  if (checkpoint.session_mode !== 'guided' && checkpoint.session_mode !== 'self_directed') {
    throw new Error('Session checkpoint has an invalid frozen mode.');
  }

  const runner = deserializeRunner(checkpoint.runner_state_json);
  if (runner.phase !== checkpoint.phase) throw new Error('Session checkpoint phase does not match its runner state.');

  const origin = rowsOf<{ origin_kind: string; source_planned_session_id: number | null }>(d.executeSync(
    'SELECT origin_kind, source_planned_session_id FROM session_origin WHERE session_id = ?',
    [sessionId],
  ))[0];
  if (origin !== undefined && origin.origin_kind !== 'planned' && origin.origin_kind !== 'free_form') {
    throw new Error('Session origin is invalid.');
  }
  const originKind: SessionOutcomeOriginKind = origin?.origin_kind === 'planned' ? 'planned' : 'free_form';

  const slotRows = rowsOf<{
    session_plan_slot_id: number;
    planned_sets: number;
    provenance_kind: string;
  }>(d.executeSync(
    'SELECT session_plan_slot_id, planned_sets, provenance_kind FROM session_plan_slot WHERE session_id = ? ORDER BY slot_index',
    [sessionId],
  ));
  const slots: SessionOutcomeInput['slots'] = slotRows.map((row) => ({
    sessionPlanSlotId: row.session_plan_slot_id,
    plannedSets: row.planned_sets,
    provenanceKind: row.provenance_kind as SessionOutcomeProvenanceKind,
  }));
  if (
    runner.slots.length !== slotRows.length ||
    runner.slots.some((slot, index) =>
      slot.sessionPlanSlotId !== slotRows[index]?.session_plan_slot_id ||
      slot.sets !== slotRows[index]?.planned_sets
    )
  ) {
    throw new Error('Session checkpoint no longer matches its frozen plan.');
  }

  const setRows = rowsOf<{
    set_id: number;
    set_index: number;
    movement_id: number;
    reps: number;
    rpe: number | null;
    session_plan_slot_id: number | null;
    source_planned_slot_id: number | null;
    provenance_kind: string | null;
    target_kind: string | null;
    target_reps: number | null;
    target_seconds: number | null;
    time_s: number | null;
  }>(d.executeSync(
    "SELECT sr.set_id, sr.set_index, sr.movement_id, sr.reps, sr.rpe, st.session_plan_slot_id, st.source_planned_slot_id, st.provenance_kind, sdt.target_kind, sdt.target_reps, sdt.target_seconds, tm.value AS time_s FROM set_record sr LEFT JOIN set_target st ON st.set_id = sr.set_id LEFT JOIN set_dose_target sdt ON sdt.set_id = sr.set_id LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s' WHERE sr.session_id = ? ORDER BY sr.set_id",
    [sessionId],
  ));
  const sets: SessionOutcomeInput['sets'] = setRows.map((row) => {
    const prescribedDose = doseFromFields(row.target_kind, row.target_reps, row.target_seconds);
    const repsDose = Number.isInteger(row.reps) && row.reps >= 1 && row.reps <= 100
      ? { kind: 'reps' as const, reps: row.reps }
      : null;
    const timeDose = Number.isInteger(row.time_s) && row.time_s !== null && row.time_s >= 1 && row.time_s <= 7200
      ? { kind: 'time' as const, seconds: row.time_s }
      : null;
    const actualDose = prescribedDose?.kind === 'time'
      ? timeDose
      : prescribedDose?.kind === 'reps'
        ? repsDose
        : timeDose ?? repsDose;
    return {
      setId: row.set_id,
      sessionPlanSlotId: row.session_plan_slot_id,
      provenanceKind: (row.provenance_kind ?? 'free_form') as SessionOutcomeProvenanceKind,
      prescribedDose,
      actualDose,
    };
  });

  const hasPersistedSafetyHalt = rowsOf<{ present: number }>(d.executeSync(
    'SELECT 1 AS present FROM subjective_report WHERE date = ? AND halt = 1 ORDER BY report_id DESC LIMIT 1',
    [checkpoint.session_date],
  ))[0]?.present === 1;

  return {
    sessionDate: checkpoint.session_date,
    startedAtMs: checkpoint.started_at_ms,
    originKind,
    sourcePlannedSessionId: originKind === 'planned' ? origin?.source_planned_session_id ?? null : null,
    sessionMode: checkpoint.session_mode,
    runner,
    hasPersistedSafetyHalt,
    slots,
    sets,
    loggedSets: setRows.map((row) => ({
      setId: row.set_id,
      setIndex: row.set_index,
      movementId: row.movement_id,
      sessionPlanSlotId: row.session_plan_slot_id,
      sourcePlannedSlotId: row.source_planned_slot_id,
      prescribedReps: row.target_kind === 'reps' ? row.target_reps : null,
      reps: row.reps,
      rpe: row.rpe,
    })),
  };
};

/** A workout dated before today that the app never closed (issue 191). It is not
 *  in memory and is not restored; the athlete finishes or discards it on Today. */
export interface EarlierOpenSession {
  sessionId: number;
  sessionDate: string;
  loggedSetCount: number;
  /** A directive safety halt happened in it: it is kept, never discarded. */
  safetyStop: boolean;
  /** Empty and without a safety stop: the only kind Discard removes. */
  canDiscard: boolean;
}

/** Start is refused while an earlier workout is open; the athlete resolves it. */
const EARLIER_OPEN_SESSION_START_MESSAGE =
  'Finish or discard your unfinished workout first, then start today\'s workout.';

/** `stopped`: the athlete ended the workout in the app, through the runner.
 *  `after_the_fact`: an earlier workout the app never closed, closed now and kept
 *  as recorded (see evaluateAfterTheFactOutcome). */
type SessionClosure = 'stopped' | 'after_the_fact';

const safeRunnerState = (json: string | null): RunnerState | null => {
  if (json === null) return null;
  try {
    return deserializeRunner(json);
  } catch {
    return null;
  }
};

/** Open workouts dated before `today`, newest first. `excludeSessionId` is the
 *  workout in memory, which is not earlier even when it began on a past day. */
const earlierOpenSessionEntries = (
  d: DB,
  today: string,
  excludeSessionId: number | null,
): EarlierOpenSession[] => rowsOf<{
  session_id: number;
  session_date: string;
  logged_sets: number;
  runner_state_json: string | null;
  persisted_halt: number;
}>(d.executeSync(
  `SELECT s.session_id, s.session_date,
          (SELECT COUNT(*) FROM set_record sr WHERE sr.session_id = s.session_id) AS logged_sets,
          c.runner_state_json,
          EXISTS (SELECT 1 FROM subjective_report r WHERE r.date = s.session_date AND r.halt = 1) AS persisted_halt
     FROM session s
     LEFT JOIN session_runner_checkpoint c ON c.session_id = s.session_id
    WHERE s.session_date < ? AND s.duration_min IS NULL AND s.started_at_ms IS NOT NULL
      AND s.session_id IS NOT ?
    ORDER BY s.session_date DESC, s.session_id DESC`,
  [today, excludeSessionId],
)).map((row) => {
  const runner = safeRunnerState(row.runner_state_json);
  const directiveHalt = runner?.phase === 'halted'
    && runner.haltReason !== null
    && isDirectiveHalt(runner.haltReason);
  // Mid-workout with a persisted safety halt: the finaliser closes it as halted.
  const midWorkoutSafetyHalt = (runner?.phase === 'working' || runner?.phase === 'resting')
    && row.persisted_halt === 1;
  const safetyStop = directiveHalt || midWorkoutSafetyHalt;
  const loggedSetCount = Number(row.logged_sets);
  return {
    sessionId: row.session_id,
    sessionDate: row.session_date,
    loggedSetCount,
    safetyStop,
    canDiscard: loggedSetCount === 0 && !safetyStop,
  };
});

/** Remove a workout that has no logged sets, with its dependent rows. Parent
 *  first keeps 026's immutable side-cars legal; the explicit cleanup handles
 *  test/dev connections with foreign keys off. The caller owns the transaction
 *  and removes the runner checkpoint. */
const deleteEmptySessionRows = (d: DB, sessionId: number): void => {
  d.executeSync(
    'DELETE FROM session_slot_swap_cause WHERE session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?) OR replaced_by_session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?)',
    [sessionId, sessionId],
  );
  d.executeSync(
    'DELETE FROM session_plan_slot_planned_count WHERE session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?)',
    [sessionId],
  );
  d.executeSync(
    'DELETE FROM session_plan_slot_replacement WHERE session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?) OR replaced_by_session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?)',
    [sessionId, sessionId],
  );
  d.executeSync('DELETE FROM session WHERE session_id = ?', [sessionId]);
  // A discarded session takes its preparation with it. Named explicitly
  // rather than left to the cascade: session ids are reused, and with
  // foreign keys off a surviving protocol would sit under the next
  // session's id.
  deleteSessionPreparation(d, sessionId);
  d.executeSync('DELETE FROM session_slot_target WHERE session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?)', [sessionId]);
  d.executeSync(
    'DELETE FROM session_slot_backoff WHERE session_plan_slot_id IN (SELECT session_plan_slot_id FROM session_plan_slot WHERE session_id = ?)',
    [sessionId],
  );
  d.executeSync('DELETE FROM planned_slot_disposition WHERE session_id = ?', [sessionId]);
  d.executeSync('DELETE FROM session_plan_slot WHERE session_id = ?', [sessionId]);
  d.executeSync('DELETE FROM session_origin WHERE session_id = ?', [sessionId]);
};

/** Finalise one open workout by id, inside the caller's transaction. Returns the
 *  outcome kept, or null when an empty workout was removed. Used both for the
 *  workout in memory (`stopped`) and for an earlier one (`after_the_fact`). */
const finaliseOpenSessionRows = (
  d: DB,
  sessionId: number,
  finalizedAtMs: number,
  closure: SessionClosure,
): SessionOutcomeDecision | null => {
  const snapshot = hydrateSessionFinalization(d, sessionId);
  let terminalRunner = snapshot.runner;
  if (
    (terminalRunner.phase === 'working' || terminalRunner.phase === 'resting') &&
    snapshot.hasPersistedSafetyHalt
  ) {
    terminalRunner = advanceSessionRunner(terminalRunner, {
      kind: 'HALT',
      atMs: finalizedAtMs,
      reason: 'safety',
    });
  }

  let outcomeDecision: SessionOutcomeDecision | null;
  // Duration runs to the last thing the athlete did. A workout closed after the
  // fact must not be timed to the day it was closed.
  let durationEndMs = finalizedAtMs;
  if (closure === 'stopped') {
    if (terminalRunner.phase !== 'complete' && terminalRunner.phase !== 'halted') {
      throw new Error('Stop the active session before finishing it.');
    }
    const terminal = terminalRunner.phase === 'complete'
      ? { phase: 'complete' as const, haltReason: null }
      : { phase: 'halted' as const, haltReason: terminalRunner.haltReason! };
    outcomeDecision = evaluateSessionOutcome({
      originKind: snapshot.originKind,
      terminal,
      slots: snapshot.slots,
      sets: snapshot.sets,
      skippedSessionPlanSlotIds: terminalRunner.skippedSessionPlanSlotIds,
      finalizedAtMs,
    });
  } else {
    // The app never saw this workout stop, so an unfinished runner closes as
    // complete. Only a directive halt keeps its halt (and its stopped-safely label).
    const directiveHalt = terminalRunner.phase === 'halted'
      && terminalRunner.haltReason !== null
      && isDirectiveHalt(terminalRunner.haltReason);
    const terminal = directiveHalt
      ? { phase: 'halted' as const, haltReason: terminalRunner.haltReason! }
      : { phase: 'complete' as const, haltReason: null };
    outcomeDecision = evaluateAfterTheFactOutcome({
      originKind: snapshot.originKind,
      terminal,
      slots: snapshot.slots,
      sets: snapshot.sets,
      skippedSessionPlanSlotIds: terminalRunner.skippedSessionPlanSlotIds,
      finalizedAtMs,
    });
    durationEndMs = terminalRunner.updatedAtMs ?? snapshot.startedAtMs ?? finalizedAtMs;
  }

  if (outcomeDecision === null) {
    if (snapshot.loggedSets.length !== 0) {
      throw new Error('Only an empty session can be discarded.');
    }
    deleteEmptySessionRows(d, sessionId);
  } else {
    const ratedSets = snapshot.loggedSets.filter((loggedSet) => loggedSet.rpe !== null);
    const avgRpe = ratedSets.length === 0
      ? null
      : Math.round(
          (ratedSets.reduce((sum, loggedSet) => sum + (loggedSet.rpe ?? 0), 0) / ratedSets.length) * 2,
        ) / 2;
    const durationMin = Math.round(
      (Math.max(0, durationEndMs - (snapshot.startedAtMs ?? durationEndMs)) / 60_000) * 10,
    ) / 10;
    d.executeSync(
      'UPDATE session SET session_rpe = ?, duration_min = ? WHERE session_id = ?',
      [avgRpe, durationMin, sessionId],
    );
    d.executeSync(
      `INSERT INTO capability_session_evidence
         (session_id, movement_id, qualifying_sets, minimum_value, maximum_rpe, verified)
       SELECT sr.session_id, sr.movement_id, COUNT(*),
              CAST(MIN(CASE WHEN lm.mode = 'time' THEN tm.value ELSE sr.reps END) AS INTEGER),
              MAX(sr.rpe), 1
       FROM set_record sr
       LEFT JOIN movement_logging_mode lm ON lm.movement_id = sr.movement_id
       LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
       WHERE sr.session_id = ?
         AND (lm.mode <> 'time' OR tm.value IS NOT NULL)
       GROUP BY sr.session_id, sr.movement_id
       ON CONFLICT(session_id, movement_id) DO UPDATE SET
         qualifying_sets = excluded.qualifying_sets,
         minimum_value = excluded.minimum_value,
         maximum_rpe = excluded.maximum_rpe,
         verified = 1`,
      [sessionId],
    );
    d.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [snapshot.sessionDate]);
    // A session that finishes with preparation still open records it as
    // stopped: no outcome is invented. Preparation rows are not sets, so
    // nothing here reaches APRE or capability evidence.
    stopOpenSessionPreparation(d, sessionId, durationEndMs);
    applyApreFinalization(
      d,
      snapshot.originKind === 'planned' ? snapshot.sourcePlannedSessionId : null,
      snapshot.loggedSets,
      finalizedAtMs,
    );
    persistSessionOutcome(
      d,
      sessionId,
      snapshot.originKind,
      snapshot.sessionMode,
      terminalRunner.tier,
      outcomeDecision,
    );
    // 071: which slots were skipped. The outcome above keeps their count;
    // the ids lived only in the checkpoint deleted below. Same ids, same
    // transaction, so the two cannot disagree.
    for (const sessionPlanSlotId of terminalRunner.skippedSessionPlanSlotIds) {
      d.executeSync('INSERT INTO session_skipped_slot (session_plan_slot_id) VALUES (?)', [sessionPlanSlotId]);
    }
  }

  // Always the final DML before COMMIT. A fault here rolls session
  // finalization, APRE, outcome, and the checkpoint delete back together.
  d.executeSync('DELETE FROM session_runner_checkpoint WHERE session_id = ?', [sessionId]);
  return outcomeDecision;
};

const persistSessionOutcome = (
  d: DB,
  sessionId: number,
  originKind: SessionOutcomeOriginKind,
  sessionMode: SessionMode,
  trainingAge: RunnerState['tier'],
  outcomeDecision: SessionOutcomeDecision,
): void => {
  const evidence = outcomeDecision.evidence;
  d.executeSync(
    'INSERT INTO session_outcome (session_id, outcome_kind, terminal_phase, halt_reason, origin_kind, session_mode, training_age, slot_count, planned_set_count, logged_set_count, exact_dose_count, under_dose_count, over_dose_count, unknown_dose_count, unmapped_set_count, missing_set_count, missing_unskipped_set_count, extra_set_count, adapted_slot_count, skipped_slot_count, off_plan_slot_count, finalized_at_ms, engine_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      sessionId,
      outcomeDecision.kind,
      outcomeDecision.terminalPhase,
      outcomeDecision.haltReason,
      originKind,
      sessionMode,
      trainingAge,
      evidence.slotCount,
      evidence.plannedSetCount,
      evidence.loggedSetCount,
      evidence.exactDoseCount,
      evidence.underDoseCount,
      evidence.overDoseCount,
      evidence.unknownDoseCount,
      evidence.unmappedSetCount,
      evidence.missingSetCount,
      evidence.missingUnskippedSetCount,
      evidence.extraSetCount,
      evidence.adaptedSlotCount,
      evidence.skippedSlotCount,
      evidence.offPlanSlotCount,
      outcomeDecision.finalizedAtMs,
      outcomeDecision.engineVersion,
    ],
  );
};

/** Macro-cycle continuation — the ONLY place the next position is derived.
 *  Every path that mints a block_meta row must call this. Two callers used to
 *  compute it independently and drifted: the routine-template freeze hardcoded
 *  index 1 / 'gpp', so using a template after a block expired rewound an
 *  athlete mid-macrocycle back to the start (audit 6ff5449 s2). Deterministic:
 *  reads persisted state only, no clock, no RNG. */
/** L1(a), owner-ratified 2026-08-29 — the implement PLANNED for a slot.
 *
 *  `supportedPrefixes` is the UI dropdown DOMAIN (010:41-43). Element zero of a
 *  MULTI-member list is an ordering artefact, and on the live corpus
 *  `Weighted Pull-up`, `Bulgarian Split Squat` and `Walking Lunge` all begin
 *  with `Bodyweight` while supporting external load — so reading it as intent
 *  handed loaded work the bodyweight dose.
 *
 *  A movement whose supported set has exactly ONE member offers the athlete no
 *  choice, so that member IS the selection. Anything ambiguous stays undeclared
 *  and fails CLOSED to the loaded path until the athlete declares it. Absence is
 *  never bodyweight evidence. */
const plannedImplementFor = (
  m: { movement_id: number; supportedPrefixes: MovementPrefix[] },
  declared: ReadonlyMap<number, MovementPrefix>,
  inventory: readonly EquipmentItem[],
): MovementPrefix | undefined => {
  // OW-001 / L1(a): the athlete's EXPLICIT declaration wins, and it is the only
  // thing that can resolve an ambiguous movement. Re-checked against the
  // movement's own supported set on read as well as on write, so a declaration
  // orphaned by a library correction degrades to undeclared — which fails closed
  // to the loaded path — rather than routing on an implement the movement no
  // longer supports.
  const choice = declared.get(m.movement_id);
  // The declaration is honoured only if the athlete can still EQUIP it. A
  // movement's own equipment requirement gates the movement, never the
  // implement: Walking Lunge requires nothing yet offers BB, so without this
  // check a stale or unequippable declaration would have the generator plan a
  // barbell lunge for someone with no barbell. Dropping to undeclared fails
  // closed to the conservative loaded path rather than asserting a tool the
  // athlete does not own.
  if (choice !== undefined
    && m.supportedPrefixes.includes(choice)
    && implementAvailable(choice, inventory)) return choice;
  // No declaration. A SOLE supported implement is not a choice and not dropdown
  // order — there is nothing to choose between — so it stands as the selection,
  // but ONLY if the athlete can equip it. The declared branch above has always
  // checked that; this branch did not, which made the contract asymmetric: a
  // movement supporting only BB, whose own movement_equipment rows omit the
  // barbell, would be planned as barbell for an athlete with none. That is
  // OW-017, and the shipped corpus does not currently contain such a movement
  // (0 of 235, pinned by [OW-017] in verify:blocks) — so this is defence in
  // depth against a future library correction, not a live fix.
  //
  // DOSE-NEUTRAL BY CONSTRUCTION, which is why it needs no ratification:
  // isStrictlyBodyweight tests `plannedImplement === 'Bodyweight'`, so for a
  // sole-prefix LOADED movement this only ever moves the value from one
  // non-'Bodyweight' value to another (the implement, or undefined). Ranking,
  // set schedule and dose cannot observe the difference. Bodyweight itself
  // satisfies implementAvailable on an empty inventory, so bodyweight movements
  // are untouched. Round-2 finding 2.
  const sole = m.supportedPrefixes.length === 1 ? m.supportedPrefixes[0] : undefined;
  return sole !== undefined && implementAvailable(sole, inventory) ? sole : undefined;
};

/** OW-001: the athlete's declared implement per movement (063). Read once per
 *  generation and handed in as typed input, the same shape as chainPlanningInputs.
 *  Rows whose implement is no longer supported are dropped here, not trusted. */
const readMovementLoadIntents = (d: DB): Map<number, MovementPrefix> => {
  const rows = rowsOf<{ movement_id: number; planned_implement: string }>(
    d.executeSync('SELECT movement_id, planned_implement FROM movement_load_intent'),
  );
  const out = new Map<number, MovementPrefix>();
  for (const r of rows) {
    if (PREFIX_SET.has(r.planned_implement)) {
      out.set(Number(r.movement_id), r.planned_implement as MovementPrefix);
    }
  }
  return out;
};

/** L2(b): capability-chain membership and the applicable advancement bar, read
 *  ONCE per generation and handed to the pure engine as typed planning input —
 *  the engine never queries the database (work order §7.3). A per-chain
 *  `progression_policy` row wins; otherwise the chain carries no override and
 *  the engine falls back to its own imported default. */
const chainPlanningInputs = (d: DB): Map<number, { group: string; bar?: number }> => {
  const rows = rowsOf<{ movement_id: number; progression_group: string; required_value: number | null }>(
    d.executeSync(
      `SELECT mp.movement_id, mp.progression_group, pp.required_value
         FROM movement_progression mp
         LEFT JOIN progression_policy pp ON pp.progression_group = mp.progression_group`,
    ),
  );
  const out = new Map<number, { group: string; bar?: number }>();
  for (const r of rows) {
    out.set(Number(r.movement_id), r.required_value === null || r.required_value === undefined
      ? { group: r.progression_group }
      : { group: r.progression_group, bar: Number(r.required_value) });
  }
  return out;
};

/** R1 (Round 2, ledger 0060): the owner-curated POWER movement names — the
 * movement_lift_family rows whose preferred_purpose is 'speed' (migration
 * 052). Read ONCE per generation and handed to the pure engine as typed
 * input; the engine never queries the database (work order §7.3 law) and
 * never re-derives the classification. Absent table/rows -> empty list =
 * no power preference (byte-stable for every pre-052 corpus). */
const powerPreferredMovementNames = (d: DB): string[] => {
  try {
    const rows = rowsOf<{ name: string }>(d.executeSync(
      `SELECT m.name AS name
         FROM movement_lift_family mlf
         JOIN movement m ON m.movement_id = mlf.movement_id
        WHERE mlf.preferred_purpose = 'speed'
        ORDER BY m.movement_id`,
    ));
    return rows.map((r) => r.name);
  } catch {
    // A corpus predating 052 has no table; fail open to "no preference"
    // because absence of curated data is NOT a gate.
    return [];
  }
};

/** The open suspension episode, or null. `is_suspended` is DERIVED here and
 *  never stored (058), so a flag and a history cannot drift apart. */
const openSuspension = (d: DB): { episode_id: number; frozen_macro_index: number } | null =>
  rowsOf<{ episode_id: number; frozen_macro_index: number }>(d.executeSync(
    'SELECT episode_id, frozen_macro_index FROM suspension_episode WHERE ended_at_ms IS NULL LIMIT 1',
  ))[0] ?? null;

const nextMacroPosition = (d: DB): { macroBlockIndex: number; macroPhase: MacroPhase } => {
  // RR-02 (ratified 2026-08-27): rehab is a SUSPENDING STATE, not an L3 phase.
  // While an episode is open the macro position is frozen, so an athlete who
  // was in `volume` before an injury returns to `volume` rather than having
  // positions consumed while hurt. Training itself is NOT suspended — the
  // substitution, RPE-cap, autopilot-clamp and halt machinery all keep running.
  const suspended = openSuspension(d);
  if (suspended !== null) {
    const frozen = Math.min(Math.max(suspended.frozen_macro_index, 1), MACRO_BLOCKS);
    return { macroBlockIndex: frozen, macroPhase: macroPhaseOf(frozen) };
  }
  // S6(b), owner-ratified 2026-08-29: blocks generated DURING an episode consume
  // no position. 059's block_suspension_origin attributes them and they are
  // excluded here, so after resume the athlete returns to exactly the frozen
  // index rather than one past it. Without this exclusion an athlete who was in
  // `volume`, froze `volume` and trained through the episode resumed in `peak`.
  const lastMeta = rowsOf<{ macro_block_index: number }>(d.executeSync(
    `SELECT bm.macro_block_index FROM block_meta bm
      WHERE NOT EXISTS (SELECT 1 FROM block_suspension_origin bso
                         WHERE bso.block_id = bm.block_id)
      ORDER BY bm.block_id DESC LIMIT 1`,
  ))[0];
  const macroBlockIndex = lastMeta !== undefined
    ? (lastMeta.macro_block_index % MACRO_BLOCKS) + 1
    : 1;
  return { macroBlockIndex, macroPhase: macroPhaseOf(macroBlockIndex) };
};

/** Preserve the existing APRE mutation, but bind it to this session's frozen
 * planned origin and persisted sets. Recognition labels never enter this path. */
const applyApreFinalization = (
  d: DB,
  sourcePlannedSessionId: number | null,
  loggedSets: readonly FinalizationLoggedSet[],
  finalizedAtMs: number,
): void => {
  if (sourcePlannedSessionId === null) return;
  const source = rowsOf<{ week_index: number; block_id: number }>(d.executeSync(
    `SELECT ps.week_index, ps.block_id FROM planned_session ps JOIN block_meta bm ON bm.block_id = ps.block_id LEFT JOIN planned_session_method psm ON psm.planned_session_id = ps.planned_session_id WHERE ps.planned_session_id = ? AND COALESCE(psm.schema_type, bm.schema_type) = 'APRE'`,
    [sourcePlannedSessionId],
  ))[0];
  if (source === undefined || source.week_index >= 4) return;

  const sourceSlots = rowsOf<{
    planned_slot_id: number;
    movement_id: number;
    reps: number;
    one_rm_kg: number | null;
    backoff_sets: number | null;
  }>(d.executeSync(
    `SELECT sl.planned_slot_id, sl.movement_id, sl.reps, orm.load_kg AS one_rm_kg, psb.sets AS backoff_sets
       FROM planned_slot sl
       LEFT JOIN one_rep_max orm ON orm.movement_id = sl.movement_id
       LEFT JOIN planned_slot_backoff psb ON psb.planned_slot_id = sl.planned_slot_id
      WHERE sl.planned_session_id = ?
      ORDER BY sl.slot_index`,
    [sourcePlannedSessionId],
  ));
  for (const slot of sourceSlots) {
    if (supportDecision([slot.movement_id], 'apre-next-week',
      `planned-slot:${slot.planned_slot_id}:movement:${slot.movement_id}`).status !== 'available') continue;
    if (slot.one_rm_kg === null) continue;
    const hasBackOff = slot.backoff_sets !== null && slot.backoff_sets > 0;
    const bestReps = loggedSets
      .filter((loggedSet) =>
        loggedSet.sourcePlannedSlotId === slot.planned_slot_id
        && loggedSet.movementId === slot.movement_id
        && (hasBackOff
          ? loggedSet.setIndex === 1
          : (loggedSet.prescribedReps === null || loggedSet.prescribedReps === slot.reps)))
      .reduce((best, loggedSet) => Math.max(best, loggedSet.reps), 0);
    const surplus = bestReps - slot.reps;
    if (surplus <= 0) continue;
    const nextSlot = rowsOf<{ planned_slot_id: number; reps: number; target_rpe: number }>(d.executeSync(
      'SELECT sl.planned_slot_id, sl.reps, sl.target_rpe FROM planned_slot sl JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id WHERE ps.block_id = ? AND ps.week_index = ? AND sl.movement_id = ? ORDER BY ps.day_index LIMIT 1',
      [source.block_id, source.week_index + 1, slot.movement_id],
    ))[0];
    if (nextSlot === undefined) continue;
    const deltaKg = Math.min(7.5, Math.ceil(surplus / 2) * 2.5);
    const existing = rowsOf<{ target_load_kg: number }>(d.executeSync(
      'SELECT target_load_kg FROM slot_override WHERE planned_slot_id = ?',
      [nextSlot.planned_slot_id],
    ))[0];
    const base = existing?.target_load_kg ?? targetLoadKg(slot.one_rm_kg, nextSlot.reps, nextSlot.target_rpe);
    d.executeSync(
      'INSERT INTO slot_override (planned_slot_id, target_load_kg, reason, created_at_ms) VALUES (?, ?, ?, ?) ON CONFLICT(planned_slot_id) DO UPDATE SET target_load_kg = excluded.target_load_kg, reason = excluded.reason, created_at_ms = excluded.created_at_ms',
      [
        nextSlot.planned_slot_id,
        clamp(base + deltaKg, 2.5, 600),
        'APRE: +' + deltaKg + ' kg, beat the ' + slot.reps + '-rep target by ' + surplus + ' last week',
        finalizedAtMs,
      ],
    );
  }
};
const runnerSelection = (runner: RunnerState): Pick<KineticsStore, 'runner' | 'activeSessionPlanSlotId' | 'activeMovementId'> => {
  const current = currentRunnerSlot(runner);
  return {
    runner,
    activeSessionPlanSlotId: current?.sessionPlanSlotId ?? null,
    activeMovementId: current?.movementId ?? null,
  };
};

/** One durable, evidence-backed starting load per movement. Zero is preserved
 * as valid evidence for bodyweight work; only an absent row means “start light”. */
const latestLoadMap = (d: DB): Record<number, number> => {
  const rows = rowsOf<{ movement_id: number; load_kg: number | null }>(d.executeSync(
    `SELECT m.movement_id,
            (SELECT sr.load_kg FROM set_record sr
              WHERE sr.movement_id = m.movement_id
              ORDER BY sr.set_id DESC LIMIT 1) AS load_kg
       FROM movement m`,
  ));
  return Object.fromEntries(
    rows.filter((row) => row.load_kg !== null).map((row) => [row.movement_id, row.load_kg as number]),
  );
};
interface PendingProgramCreation {
  input: TrainingProgramInput;
  preview: TrainingProgramPreview;
  programDays: ProgramDayPreference[];
  scheduleMode: ProgramScheduleMode;
  slotOverrides: TrainingProgramSlotOverride[];
  routineAssignments: TrainingProgramDayRoutineAssignment[];
  /** A session length chosen on the Build screen, saved to the profile in the
   *  same transaction as the program (null: the profile's length is kept). */
  sessionDurationCapMin: number | null;
  /** An effort cap chosen on the Build screen, saved to the profile in the
   *  same transaction as the program (null: the profile's cap is kept). */
  baseRpeCap: number | null;
  /** Set once the transaction has committed: from then on the program exists. */
  committed: boolean;
}

const CURRENT_PLAN_ERROR = 'Archive the current block or program before creating another.';
const BLOCK_NOT_READY = 'The current block is not ready to continue.';
const ROUTINE_PROGRAM_ERROR = 'Standalone routines cannot replace a goal-program block. Manage the program instead.';
class StaleBlockError extends Error {}

// Check inside the write transaction. A pause block has no program link,
// so validate the active block and the active program independently.
function requireVisibleBlock(d: DB, blockId: number | null, programId?: number): void {
  const blocks = rowsOf<{ block_id: number }>(d.executeSync(
    "SELECT block_id FROM training_block WHERE status = 'active'",
  ));
  if (blockId === null ? blocks.length !== 0 : blocks.length !== 1 || blocks[0]?.block_id !== blockId) {
    throw new StaleBlockError(programId === undefined ? CURRENT_PLAN_ERROR : BLOCK_NOT_READY);
  }
  if (programId !== undefined) {
    const active = rowsOf<{ program_id: number }>(d.executeSync(
      "SELECT program_id FROM training_program WHERE status = 'active'",
    ))[0];
    if (active?.program_id !== programId) throw new StaleBlockError(BLOCK_NOT_READY);
  }
}

// Both standalone writes can overwrite a plan after its refresh failed.
// Check the program separately because a pause block may have no program link.
function requireStandaloneBlock(d: DB, visibleBlockId: number | null, activeProgramError: string): void {
  const current = rowsOf<{ active: number }>(d.executeSync(
    "SELECT EXISTS(SELECT 1 FROM training_program WHERE status = 'active') AS active",
  ))[0];
  if (Number(current?.active) !== 0) throw new StaleBlockError(activeProgramError);
  requireVisibleBlock(d, visibleBlockId);
}

let pendingProgramCreation: PendingProgramCreation | null = null;

interface PendingProgramContinuation {
  programId: number;
  sequenceIndex: number;
  /** The program's own anchor macro position (training_program.starting_macro_block_index).
   *  Carried through so preview and committed generation share the SAME
   *  program-owned derivation (AUD-GP-2) — never re-read from the global cycle. */
  startingMacroBlockIndex: number;
  plannedEndDate: string;
  programDays: ProgramDayPreference[];
  scheduleMode: ProgramScheduleMode;
  weeklyFrequency: number;
  objective: UserProfile['objective'];
  /** Completed outgoing block id included in continuation longitudinal evidence before archiving. */
  outgoingBlockId: number;
  /** Program-scoped competition countdown date from training_program_meet_countdown, or null when inactive. */
  countdownDate: string | null;
}

let pendingProgramContinuation: PendingProgramContinuation | null = null;
const isoUtcMs = (value: string): number => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Review date must use YYYY-MM-DD.');
  const [y, m, day] = value.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, day);
  if (new Date(ms).toISOString().slice(0, 10) !== value) throw new Error('Review date is not valid.');
  return ms;
};

const competitionCountdownDaysAway = (anchorDate: string, competitionDate: string | null | undefined): number | null => {
  if (competitionDate === null || competitionDate === undefined || competitionDate.trim() === '') return null;
  const anchorMs = Date.parse(`${anchorDate}T00:00:00Z`);
  const compMs = Date.parse(`${competitionDate}T00:00:00Z`);
  if (!Number.isFinite(anchorMs) || !Number.isFinite(compMs)) return null;
  const daysAway = Math.floor((compMs - anchorMs) / 86400000);
  return daysAway >= 1 && daysAway <= 224 ? daysAway : null;
};

const readRoutineAssignmentMap = (
  d: DB,
  assignments: readonly TrainingProgramDayRoutineAssignment[],
): Map<string, ProgramRoutineDayAssignment> => {
  const result = new Map<string, ProgramRoutineDayAssignment>();
  const templateIds = [...new Set(assignments.map((a) => a.routineTemplateId))];
  for (const templateId of templateIds) {
    const templateRow = rowsOf<{ name: string }>(d.executeSync(
      'SELECT name FROM routine_template WHERE routine_template_id = ?',
      [templateId],
    ))[0];
    if (templateRow === undefined) continue;
    const slotRows = rowsOf<{
      day_index: number;
      slot_index: number;
      movement_id: number;
      sets: number;
      reps: number;
      target_rpe: number;
    }>(d.executeSync(
      `SELECT day_index, slot_index, movement_id, sets, reps, target_rpe
         FROM routine_template_slot
        WHERE routine_template_id = ?
        ORDER BY day_index, slot_index`,
      [templateId],
    ));
    for (const row of slotRows) {
      const key = `${templateId}:${row.day_index}`;
      const existing = result.get(key);
      const slot = {
        slot_index: row.slot_index,
        movement_id: row.movement_id,
        sets: row.sets,
        reps: row.reps,
        target_rpe: row.target_rpe,
      };
      if (existing === undefined) {
        result.set(key, {
          routine_template_id: templateId,
          routine_day_index: row.day_index,
          routine_name: templateRow.name,
          slots: [slot],
        });
      } else {
        result.set(key, { ...existing, slots: [...existing.slots, slot] });
      }
    }
  }
  return result;
};

const readLongitudinalControlContext = (
  d: DB,
  args: {
    profile: UserProfile;
    movements: readonly Movement[];
    macroBlockIndex: number;
    introductoryWeek1?: boolean;
    includeCompletedBlockId?: number;
  },
): BlockLongitudinalControl => {
  const introFlag = args.introductoryWeek1 === true ? { introductoryWeek1: true as const } : {};
  const patternRows = rowsOf<{ pattern: MovementPattern }>(d.executeSync(
    `SELECT DISTINCT m.pattern
       FROM set_record sr
       JOIN movement m ON m.movement_id = sr.movement_id
     UNION
     SELECT DISTINCT m.pattern
       FROM history_import_set his
       JOIN movement m ON m.movement_id = his.movement_id`,
  ));
  const loggedPatterns = new Set(patternRows.map((row) => row.pattern));
  if (loggedPatterns.size === 0) {
    return introFlag;
  }
  const blockRows = rowsOf<{
    block_id: number;
    start_date: string;
    macro_block_index: number;
    suspension_attributed: number;
  }>(args.includeCompletedBlockId !== undefined
    ? d.executeSync(
      `SELECT tb.block_id, tb.start_date,
              COALESCE(bm.macro_block_index, 1) AS macro_block_index,
              EXISTS(SELECT 1 FROM block_suspension_origin bso WHERE bso.block_id = tb.block_id) AS suspension_attributed
         FROM training_block tb
         LEFT JOIN block_meta bm ON bm.block_id = tb.block_id
        WHERE tb.status = 'archived' OR tb.block_id = ?
        ORDER BY tb.block_id ASC`,
      [args.includeCompletedBlockId],
    )
    : d.executeSync(
      `SELECT tb.block_id, tb.start_date,
              COALESCE(bm.macro_block_index, 1) AS macro_block_index,
              EXISTS(SELECT 1 FROM block_suspension_origin bso WHERE bso.block_id = tb.block_id) AS suspension_attributed
         FROM training_block tb
         LEFT JOIN block_meta bm ON bm.block_id = tb.block_id
        WHERE tb.status = 'archived'
        ORDER BY tb.block_id ASC`,
    ));
  if (blockRows.length === 0) {
    return introFlag;
  }
  const minStartDate = blockRows[0].start_date;
  const maxEndDate = addDaysIso(blockRows[blockRows.length - 1].start_date, 27);
  const allSetAgg = rowsOf<{
    date: string; pattern: MovementPattern; set_count: number;
    sum_delta_rpe: number; delta_count: number; sum_attenuation: number;
  }>(d.executeSync(
    `SELECT s.session_date AS date, m.pattern AS pattern, COUNT(*) AS set_count,
            COALESCE(SUM(CASE WHEN sr.rpe IS NOT NULL AND st.target_rpe IS NOT NULL THEN sr.rpe - st.target_rpe END), 0) AS sum_delta_rpe,
            SUM(CASE WHEN sr.rpe IS NOT NULL AND st.target_rpe IS NOT NULL THEN 1 ELSE 0 END) AS delta_count,
            SUM(1.0 / MAX(1.0, COALESCE(sp.effective_load_kg, sr.load_kg) / MAX(sr.load_kg, 0.01))) AS sum_attenuation
       FROM set_record sr
       JOIN session s ON s.session_id = sr.session_id
       JOIN movement m ON m.movement_id = sr.movement_id
       LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
       LEFT JOIN set_target st ON st.set_id = sr.set_id
      WHERE s.session_date >= ? AND s.session_date <= ?
      GROUP BY s.session_date, m.pattern`,
    [minStartDate, maxEndDate],
  ));
  const [minY, minM, minD] = minStartDate.split('-').map(Number);
  const minStartMs = new Date(minY, minM - 1, minD, 0, 0, 0, 0).getTime();
  const allNiggles = rowsOf<{ region: string; severity: number; reported_at_ms: number }>(d.executeSync(
    'SELECT region, severity, reported_at_ms FROM niggle WHERE reported_at_ms >= ?',
    [minStartMs],
  )).map((r) => ({ date: localDateOf(r.reported_at_ms), region: r.region as Joint, severity: r.severity }));
  const peakRows = rowsOf<{ block_id: number; pattern: MovementPattern; max_sets: number }>(d.executeSync(
    `SELECT ps.block_id, m.pattern, MAX(sl.sets) AS max_sets
       FROM planned_slot sl
       JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
       JOIN movement m ON m.movement_id = sl.movement_id
      WHERE ps.week_index <= 3
      GROUP BY ps.block_id, m.pattern`,
  ));
  const peakByBlock = new Map<number, Partial<Record<MovementPattern, number>>>();
  for (const row of peakRows) {
    const existing = peakByBlock.get(row.block_id) ?? {};
    existing[row.pattern] = row.max_sets;
    peakByBlock.set(row.block_id, existing);
  }
  const blocks: LongitudinalBlockEvidence[] = blockRows.map((b, idx) => {
    const windowDates = demoDates(addDaysIso(b.start_date, 20), 21);
    const windowSet = new Set(windowDates);
    return {
      blockSequence: idx + 1,
      macroBlockIndex: b.macro_block_index,
      windowDates,
      stateVectors: [],
      setRows: allSetAgg
        .filter((r) => windowSet.has(r.date))
        .map((r) => ({
          date: r.date,
          pattern: r.pattern,
          setCount: r.set_count,
          sumDeltaRpe: r.sum_delta_rpe,
          deltaCount: r.delta_count,
          sumAttenuation: r.sum_attenuation,
        })),
      niggleRows: allNiggles.filter((r) => windowSet.has(r.date)),
      isSuspended: b.suspension_attributed === 1,
      peakPrescribedSetsByPattern: peakByBlock.get(b.block_id),
    };
  });
  const subLibrary: SubstitutionMovement[] = args.movements.map((m) => ({
    movement_id: m.movement_id,
    beginnerOk: m.beginnerOk,
    capabilityAvailable: true,
    sportTracking: m.sportTracking,
    name: m.name,
    pattern: m.pattern as MovementPattern,
    is_compound: m.is_compound,
    difficulty: m.difficulty,
    family: m.baseName,
    required: m.required,
    preference: m.preference,
  }));
  const overlay = evaluateLongitudinalAutopilot({
    profile: args.profile,
    library: subLibrary,
    inventory: args.profile.equipment_inventory,
    blocks,
    upcomingMacroBlockIndex: args.macroBlockIndex,
    upcomingMacroPhase: macroPhaseOf(args.macroBlockIndex) as MacroPhase,
    policy: DEFAULT_LONGITUDINAL_AUTOPILOT_POLICY,
  });
  const patternMrvSets: Partial<Record<MovementPattern, number>> = {};
  for (const pattern of loggedPatterns) {
    patternMrvSets[pattern] = overlay.patternMrvSets[pattern];
  }
  return {
    patternMrvSets,
    ...introFlag,
  };
};

const buildProgramDayPreferences = (
  days: readonly TrainingProgramDay[],
  movementPreferences: readonly TrainingProgramMovementPreference[],
  slotOverrides: readonly TrainingProgramSlotOverride[],
  routineAssignments: readonly TrainingProgramDayRoutineAssignment[],
  routineByDayKey: ReadonlyMap<string, ProgramRoutineDayAssignment>,
): ProgramDayPreference[] =>
  days.map((day) => {
    const ra = routineAssignments.find((item) => item.dayIndex === day.dayIndex);
    const routineAssignment = ra === undefined
      ? null
      : (routineByDayKey.get(`${ra.routineTemplateId}:${ra.routineDayIndex}`) ?? null);
    return {
      day_index: day.dayIndex,
      focus: day.focus as ProgramDayPreference['focus'],
      movement_preferences: movementPreferences
        .filter((p) => p.dayIndex === day.dayIndex)
        .map((p) => ({ slot_index: p.slotIndex, pattern: p.pattern, movement_id: p.movementId })),
      slot_overrides: slotOverrides
        .filter((o) => o.dayIndex === day.dayIndex)
        .map((o) => ({
          slot_index: o.slotIndex,
          ...(o.sets !== undefined ? { sets: o.sets } : {}),
          ...(o.reps !== undefined ? { reps: o.reps } : {}),
          ...(o.targetRpe !== undefined ? { target_rpe: o.targetRpe } : {}),
        })),
      routine_assignment: routineAssignment,
    };
  });

const trainingProgramShape = (
  profile: UserProfile,
  input: TrainingProgramInput,
  horizonAnchorDate: string,
  competitionDate?: string | null,
  routineByDayKey: ReadonlyMap<string, ProgramRoutineDayAssignment> = new Map(),
) => {
  const selected = [...new Set(input.dayIndices)].sort((a, b) => a - b);
  if (selected.length < 1 || selected.length > 7
      || selected.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new Error('Choose between one and seven training days.');
  }
  const scheduleMode: ProgramScheduleMode = input.scheduleMode ?? 'relative_day_index';
  if (scheduleMode !== 'iso_weekday' && scheduleMode !== 'relative_day_index') {
    throw new Error('Program schedule mode is invalid.');
  }
  // The horizon is measured from the program's stable anchor, never from the
  // edit date: editing an active program must not restart its review horizon
  // (master 7bebc15 behaviour, preserved through the lineage integration).
  const compDays = competitionCountdownDaysAway(horizonAnchorDate, competitionDate);
  const { plannedBlockCount, requestedReviewDate, plannedEndDate } =
    competitionDate != null && compDays !== null
    && input.horizon.kind === 'date'
    && input.horizon.requestedReviewDate === competitionDate
      ? resolveCompetitionCountdownHorizon(horizonAnchorDate, competitionDate)
      : normalizeProgramHorizon(horizonAnchorDate, input.horizon);
  const focuses = programFocuses(profile.objective, selected.length);
  const inputDaysMap = new Map(input.days?.map((d) => [d.dayIndex, d.focus]));
  const days: TrainingProgramDay[] = selected.map((dayIndex, i) => {
    const focus = (inputDaysMap.get(dayIndex) ?? focuses[i]) as BlockFocus;
    if (!BLOCK_FOCI.has(focus)) {
      throw new Error('A program day contains an invalid focus.');
    }
    return { dayIndex, focus };
  });
  const allowedDays = new Set(selected);
  const seenSlots = new Set<string>();
  const movementPreferences = [...(input.movementPreferences ?? [])].sort(
    (a, b) => a.dayIndex - b.dayIndex || a.slotIndex - b.slotIndex,
  );
  for (const preference of movementPreferences) {
    const key = `${preference.dayIndex}:${preference.slotIndex}`;
    if (!allowedDays.has(preference.dayIndex) || !Number.isInteger(preference.slotIndex)
        || preference.slotIndex < 1 || preference.slotIndex > 5 || seenSlots.has(key)) {
      throw new Error('A movement preference points to an invalid program slot.');
    }
    seenSlots.add(key);
  }
  const seenOverrideKeys = new Set<string>();
  const slotOverrides = [...(input.slotOverrides ?? [])]
    .filter((o) => o.sets != null || o.reps != null || o.targetRpe != null)
    .sort((a, b) => a.dayIndex - b.dayIndex || a.slotIndex - b.slotIndex);
  for (const ov of slotOverrides) {
    const key = `${ov.dayIndex}:${ov.slotIndex}`;
    if (!allowedDays.has(ov.dayIndex) || !Number.isInteger(ov.slotIndex)
        || ov.slotIndex < 1 || ov.slotIndex > 6 || seenOverrideKeys.has(key)) {
      throw new Error('A slot dose override points to an invalid program slot.');
    }
    if (ov.sets != null && (!Number.isInteger(ov.sets) || ov.sets < 1 || ov.sets > 10)) {
      throw new Error('Slot override sets must be an integer between 1 and 10.');
    }
    if (ov.reps != null && (!Number.isInteger(ov.reps) || ov.reps < 1 || ov.reps > 30)) {
      throw new Error('Slot override reps must be an integer between 1 and 30.');
    }
    if (ov.targetRpe != null && (!Number.isFinite(ov.targetRpe) || ov.targetRpe < 5.0 || ov.targetRpe > 10.0)) {
      throw new Error('Slot override target RPE must be between 5.0 and 10.0.');
    }
    seenOverrideKeys.add(key);
  }
  const seenRoutineDays = new Set<number>();
  const routineAssignmentsRaw = [...(input.routineAssignments ?? [])].sort(
    (a, b) => a.dayIndex - b.dayIndex,
  );
  const routineAssignments: TrainingProgramDayRoutineAssignment[] = [];
  for (const ra of routineAssignmentsRaw) {
    if (!allowedDays.has(ra.dayIndex) || seenRoutineDays.has(ra.dayIndex)
        || !Number.isInteger(ra.routineDayIndex) || ra.routineDayIndex < 1 || ra.routineDayIndex > 7) {
      throw new Error('A routine assignment points to an invalid program day.');
    }
    seenRoutineDays.add(ra.dayIndex);
    const resolved = routineByDayKey.get(`${ra.routineTemplateId}:${ra.routineDayIndex}`);
    if (resolved === undefined || resolved.slots.length === 0) {
      if (input.keepPlaceablePreferencesOnly === true) continue;
      throw new Error('Assigned routine day was not found or has no exercises.');
    }
    routineAssignments.push(ra);
  }
  if (profile.training_age === 'beginner'
      && (slotOverrides.length > 0 || routineAssignments.length > 0)) {
    throw new Error('Beginner athletes cannot customize sets, reps, target RPE, or assign routines to program days.');
  }
  const programDays = buildProgramDayPreferences(
    days,
    movementPreferences,
    slotOverrides,
    routineAssignments,
    routineByDayKey,
  );
  return {
    requestedReviewDate, plannedBlockCount,
    plannedEndDate,
    scheduleMode,
    days, movementPreferences, slotOverrides, routineAssignments, programDays,
  };
};

const syncCanonicalCompetitionDate = (
  d: DB,
  targetDate: string | null,
  options: { syncSport: boolean; syncGoals: boolean; syncProgram: boolean; nowMs: number },
): void => {
  if (options.syncSport) {
    const sport = readSportProfile(d);
    if (sport !== null && sport.competitionDate !== targetDate) {
      writeSportProfile(d, { ...sport, competitionDate: targetDate }, options.nowMs);
    }
  }
  if (options.syncGoals && targetDate !== null) {
    for (const g of readAthleteGoals(d)) {
      if (g.status === 'active' && g.goal.requestedDeadline !== targetDate) {
        reviseAthleteGoal(d, g.goalId, g.revision, { ...g.goal, requestedDeadline: targetDate }, options.nowMs);
      }
    }
  }
  if (options.syncProgram) {
    const activeProg = rowsOf<{
      program_id: number;
      start_date: string;
      planned_end_date: string;
      planned_block_count: number;
      created_at_ms: number;
    }>(d.executeSync(
      "SELECT program_id, start_date, planned_end_date, planned_block_count, created_at_ms FROM training_program WHERE status IN ('active','review_due') LIMIT 1",
    ))[0];
    if (activeProg !== undefined) {
      if (targetDate === null) {
        const hadCountdown = rowsOf<{ program_id: number }>(d.executeSync(
          'SELECT program_id FROM training_program_meet_countdown WHERE program_id = ? LIMIT 1',
          [activeProg.program_id],
        )).length > 0;
        d.executeSync('DELETE FROM training_program_meet_countdown WHERE program_id = ?', [activeProg.program_id]);
        if (hadCountdown) {
          const reverted = normalizeProgramHorizon(activeProg.start_date, {
            kind: 'weeks',
            blockCount: activeProg.planned_block_count,
          });
          d.executeSync(
            "UPDATE training_program SET horizon_kind = 'weeks', requested_review_date = NULL, planned_end_date = ?, updated_at_ms = ? WHERE program_id = ?",
            [reverted.plannedEndDate, Math.max(options.nowMs, activeProg.created_at_ms), activeProg.program_id],
          );
        }
      } else {
        const compDays = competitionCountdownDaysAway(activeProg.start_date, targetDate);
        const h = compDays !== null ? resolveCompetitionCountdownHorizon(activeProg.start_date, targetDate) : null;
        d.executeSync(
          "UPDATE training_program SET horizon_kind = 'date', requested_review_date = ?, planned_end_date = ?, planned_block_count = ?, updated_at_ms = ? WHERE program_id = ?",
          [
            targetDate,
            h !== null ? h.plannedEndDate : activeProg.planned_end_date,
            h !== null ? h.plannedBlockCount : activeProg.planned_block_count,
            Math.max(options.nowMs, activeProg.created_at_ms),
            activeProg.program_id,
          ],
        );
        d.executeSync(
          `INSERT INTO training_program_meet_countdown (program_id, competition_date) VALUES (?, ?)
           ON CONFLICT(program_id) DO UPDATE SET competition_date = excluded.competition_date`,
          [activeProg.program_id, targetDate],
        );
      }
    }
    if (targetDate === null) {
      d.executeSync(
        "DELETE FROM training_block_meet_meta WHERE block_id IN (SELECT block_id FROM training_block WHERE status = 'active')",
      );
    } else {
      const activeBlock = rowsOf<{ block_id: number; start_date: string; block_number: number }>(d.executeSync(
        `SELECT m.block_id, tb.start_date, m.block_number
         FROM training_block_meet_meta m
         JOIN training_block tb ON tb.block_id = m.block_id
         WHERE tb.status = 'active' LIMIT 1`,
      ))[0];
      if (activeBlock !== undefined && competitionCountdownDaysAway(activeBlock.start_date, targetDate) !== null) {
        d.executeSync(
          'UPDATE training_block_meet_meta SET competition_date = ? WHERE block_id = ?',
          [targetDate, activeBlock.block_id],
        );
      }
    }
  }
};

const persistBlockMeetCountdown = (
  d: DB,
  blockId: number,
  programId: number | null,
  meetCountdown: { competitionDate: string; blockNumber: number; totalBlocks: number } | null,
  isSuspensionBlock: boolean,
): void => {
  d.executeSync('DELETE FROM training_block_meet_meta WHERE block_id = ?', [blockId]);
  if (meetCountdown === null || isSuspensionBlock) return;
  if (programId !== null) {
    d.executeSync(
      `INSERT INTO training_program_meet_countdown (program_id, competition_date) VALUES (?, ?)
       ON CONFLICT(program_id) DO UPDATE SET competition_date = excluded.competition_date`,
      [programId, meetCountdown.competitionDate],
    );
  }
  d.executeSync(
    'INSERT INTO training_block_meet_meta (block_id, competition_date, block_number, total_blocks) VALUES (?, ?, ?, ?)',
    [blockId, meetCountdown.competitionDate, meetCountdown.blockNumber, meetCountdown.totalBlocks],
  );
};

const deletePlannedSlotBackOffForSession = (d: DB, plannedSessionId: number): void => {
  d.executeSync(
    'DELETE FROM planned_slot_backoff WHERE planned_slot_id IN (SELECT planned_slot_id FROM planned_slot WHERE planned_session_id = ?)',
    [plannedSessionId],
  );
};

/** Everything per-athlete in the store, cleared on a Coach Mode file swap so
 *  nothing bleeds across athletes (the re-boot re-hydrates all of it from the
 *  target file). `onboarded: true` here is the no-flash default; boot() then
 *  reads the real value from the new file. */
/** No sport sessions scheduled or stated. */
const NO_SPORT_WORKLOAD: SportWorkload = resolveSportWorkload({ scheduled: [], profile: null });

/** Work order 3: everything the athlete has said about focus, goals, sport and
 *  their weekly sport schedule, as the generator's additive side-car. It is
 *  read from the DATABASE at generation time, never from screen state, so the
 *  preview and the committed block cannot disagree. Null = nothing set = the
 *  standard plan, byte-identical to the pre-emphasis generator. */
const programEmphasisFor = (d: DB, startDate: string): ProgramEmphasis | null => {
  const sport = readSportProfile(d);
  const links = readGoalMovementLinks(d);
  const goalMovements: GoalMovementLink[] = readAthleteGoals(d)
    .filter((goal) => goal.status === 'active' && links.has(goal.goalId))
    .map((goal) => ({ movementId: links.get(goal.goalId)!, goalLabel: goal.goal.specificOutcome }));
  return buildProgramEmphasis({
    focus: readAthleteFocus(d),
    sport,
    workload: resolveSportWorkload({ scheduled: readScheduledSportSessions(d, startDate), profile: sport }),
    goalMovements,
    roles: readMovementMuscleRoles(d),
  });
};

const PER_ATHLETE_RESET: Partial<KineticsStore> = {
  vector: null, trend: [], session: null, prescription: null, returnCheckin: null,
  focus: null, goals: [],
  sport: null, sportWorkload: NO_SPORT_WORKLOAD, goalMovements: {}, blockEmphasis: null,
  activityLedger: EMPTY_ACTIVITY_LEDGER,
  profileNotes: [], profile: DEFAULT_PROFILE, triaging: false, lastTriage: null,
  sessionPlan: [], activeSessionPlanSlotId: null, activeMovementId: null, runner: null, sessionMode: null, preparation: null, substitution: null, niggles: [],
  warmupPresets: [], warmupSessionTypeAssignments: {}, plannedSessionWarmupOverrides: {}, freeFormWarmupOverride: null,
  activePriorExperienceMovementIds: [], movementAvailabilityRevision: 0, activeSessionAccessContext: null,
  block: null, blockMeta: null, blockMeetMeta: null, blockSessions: [], todayPlan: null, program: null, routineTemplates: [], pendingAutopilotAdjustments: [],
  // Suspension is per-athlete DURABLE state living in that athlete's own DB
  // file, so it belongs here with every other per-athlete surface. boot() ends
  // with refreshSuspension(), but the window between this set() and that call
  // is real, and a boot that fails before reaching it leaves the PREVIOUS
  // athlete resident. Clearing here makes the failure mode "no suspension"
  // rather than "athlete B wearing athlete A's episode".
  suspension: null,
  oneRepMaxes: {}, lastLoggedLoads: {}, lastLoggedSetDetails: {}, manualPins: { ...DEFAULT_MANUAL_PINS }, hasDemoHistory: false, lastEndedSessionId: null, profileSlots: [], uiPreferences: defaultUiPreferences(DEFAULT_PROFILE), loadPreference: 'auto', loadPreferenceExplicit: false, loadIntents: {}, bandLadder: [], onboarded: true,
};

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
/** Upsert one one-rep max as Profile and the onboarding maxes step save it:
 *  on the 0.25 kg grid (issue #233), clamped to 20-500 kg. */
function persistOneRepMaxRow(d: DB, movementId: number, kg: number, atMs: number): void {
  const safe = clamp(Math.round(kg / 0.25) * 0.25, 20, 500);
  d.executeSync(
    'INSERT INTO one_rep_max (movement_id, load_kg, updated_at_ms) VALUES (?, ?, ?) ON CONFLICT(movement_id) DO UPDATE SET load_kg = excluded.load_kg, updated_at_ms = excluded.updated_at_ms',
    [movementId, safe, atMs],
  );
}

function readOneRepMaxes(d: DB): Record<number, number> {
  const rms = rowsOf<{ movement_id: number; load_kg: number }>(
    d.executeSync('SELECT movement_id, load_kg FROM one_rep_max'),
  );
  return Object.fromEntries(rms.map((r) => [r.movement_id, r.load_kg]));
}

export const useStore = create<KineticsStore>()((set, get) => {
  /** The ONE automatic sync after a grant settles for the current context. It
   *  only reads once the athlete's database is hydrated and boot is allowed. */
  const syncBiometricsAtStartup = async (operation: BiometricsPermissionOperation): Promise<void> => {
    if (biometricsPermissionOperation.revision !== operation.revision
      || operation.athleteContextRevision !== athleteContextRevision
      || operation.athleteId !== get().activeAthleteId
      || !athleteDataBootAllowed()
      || get().status !== 'ready'
      || get().biometricsStatus !== 'ready'
      || biometrics === null
      || biometricsBootSyncRevision === operation.revision) return;
    biometricsBootSyncRevision = operation.revision;
    await get().syncBiometrics();
  };
  /** A permission check (or explicit request) settled for an athlete context
   *  that no longer exists, so nobody checked the CURRENT one. Once the current
   *  context has fully booted, run one read-only check for it: never a sheet,
   *  never a read before that context's own check says access is answered,
   *  and nothing from the stale result carries across. Before boot completes,
   *  handoffBiometricsAfterBoot does the same. */
  const recheckBiometricsForCurrentContext = (bridge: BiometricsBridge): void => {
    if (biometrics !== bridge || !athleteDataBootAllowed() || get().status !== 'ready') return;
    void get().connectBiometrics(bridge);
  };
  /** After a successful full hydration only. Never opens a permission sheet:
   *  an unfinished startup check (or one for an athlete placeholder the
   *  registry has since replaced) is re-checked read-only; a completed explicit
   *  request, denial or disconnect is never superseded; a newer pending
   *  explicit request is left to settle on its own. Optional native IO runs
   *  AFTER the boot lease is released. */
  const handoffBiometricsAfterBoot = (): void => {
    const operation = biometricsPermissionOperation;
    const bridge = biometrics;
    if (bridge === null || !athleteDataBootAllowed() || get().status !== 'ready') return;
    if (operation.intent === 'disconnect') return;
    if (operation.athleteContextRevision !== athleteContextRevision) {
      // The last check belonged to a previous athlete context. An explicit
      // request still open there settles on its own (and then re-checks);
      // anything else is re-checked read-only for this context.
      if (!(operation.intent === 'request' && operation.pending)) void get().connectBiometrics(bridge);
      return;
    }
    if (operation.intent === 'request') {
      if (!operation.pending && operation.athleteId === get().activeAthleteId
        && get().biometricsStatus === 'ready') {
        void syncBiometricsAtStartup(operation);
      }
      return;
    }
    if (operation.pending || operation.athleteId !== get().activeAthleteId
      || get().biometricsStatus === 'off') {
      void get().connectBiometrics(bridge);
    } else if (get().biometricsStatus === 'ready') {
      void syncBiometricsAtStartup(operation);
    }
  };

  /** Build the deterministic substitution / neutral-swap context without touching 010 Avoid (-1). */
  const buildSubstitutionContext = (targetMovementId: number) => {
    const state = get();
    const { movements, profile, block } = state;
    const target = movements.find((m) => m.movement_id === targetMovementId);
    if (target === undefined) return null;
    const activeTargetSlot = state.activeSessionPlanSlotId !== null
      ? state.sessionPlan.find((slot) => slot.sessionPlanSlotId === state.activeSessionPlanSlotId)
      : undefined;
    const targetSlot = activeTargetSlot?.movementId === targetMovementId
      ? activeTargetSlot
      : state.sessionPlan.find((slot) => slot.movementId === targetMovementId);
    if (!get().requireTrainingSupport('substitution-preview', [targetMovementId],
      `session:${state.session?.sessionId ?? `draft-${state.today}`}:slot:${targetSlot?.sessionPlanSlotId ?? 'pending'}:movement:${targetMovementId}`)) return null;
    // Re-read today's niggles from 011 so a midnight crossing while the app sat
    // foregrounded (no AppState 'active' -> no rolloverDay) can't feed yesterday's niggles.
    get().refreshNiggles();
    const d = getDb();
    const today = localToday();
    const byId = new Map(movements.map((m) => [m.movement_id, m]));
    const accessContext = executionContextForState(get());
    if (accessContext === null) {
      set({ error: 'The active session access context cannot be verified. Reopen the session before substituting.' });
      return null;
    }
    const priorExperience = new Set(get().activePriorExperienceMovementIds);
    const safetyExcluded = safetyExcludedMovementIdsFor(movements, profile, get().niggles);
    const capabilityAvailable = capabilityAvailableMovementIds(
      d, movements, profile, accessContext, priorExperience, safetyExcluded,
    );
    const supportSnapshot = supportAdapter().captureEvaluation();
    let futureRows: { row: { planned_slot_id: number; session_date: string; sets: number; day_index: number }; movement: Movement }[] = [];
    let currentDayIndex = 0;
    if (block !== null) {
      currentDayIndex = Number(
        rowsOf<{ d: number }>(
          d.executeSync('SELECT CAST(julianday(?) - julianday(?) AS INTEGER) AS d', [today, block.startDate]),
        )[0]?.d ?? 0,
      );
      const rows = rowsOf<{
        planned_slot_id: number; session_date: string; movement_id: number;
        sets: number; day_index: number;
      }>(
        d.executeSync(
          `SELECT sl.planned_slot_id, ps.session_date, sl.movement_id, sl.sets,
                  CAST(julianday(ps.session_date) - julianday(?) AS INTEGER) AS day_index
           FROM planned_slot sl
           JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
           WHERE ps.block_id = ? AND ps.session_date > ?
             AND sl.planned_slot_id NOT IN (SELECT planned_slot_id FROM planned_slot_disposition WHERE disposition = 'swapped')
           ORDER BY ps.session_date, sl.slot_index`,
          [block.startDate, block.blockId, today],
        ),
      );
      futureRows = rows.flatMap((r) => {
        const mv = byId.get(r.movement_id);
        return mv === undefined ? [] : [{ row: r, movement: mv }];
      });
    }
    const inputFor = (available: ReadonlySet<number>, niggles: readonly NiggleInput[]): SubstitutionInput => ({
      target: toSubMovement(target, available),
      library: movements.filter((movement) => supportSnapshot.evaluate(movementSupportTargets([movement.movement_id])).status === 'available')
        .map((movement) => toSubMovement(movement, available)),
      inventory: profile.equipment_inventory,
      niggles,
      futureSlots: futureRows
        .filter(({ movement }) => supportSnapshot.evaluate(movementSupportTargets([movement.movement_id])).status === 'available')
        .map(({ row, movement }): FutureSlot => ({
          plannedSlotId: row.planned_slot_id,
          dayIndex: row.day_index,
          sessionDate: row.session_date,
          movement: toSubMovement(movement, available),
          sets: row.sets,
        })),
      currentDayIndex,
      trainingAge: profile.training_age,
      accessContext,
    });
    return { d, movements, profile, accessContext, priorExperience, capabilityAvailable, targetSlot, inputFor };
  };

  /** Commit a slot swap in-place (0 logged sets) or split-slot (logged sets > 0),
   *  optionally recording the swap cause and persistence scope in 078 and executing
   *  atomic follow-up writes inside the SAME transaction before publishing state. */
  const executeSlotSwap = (
    oldMovementId: number,
    newMovementId: number,
    replacementSets?: number,
    causeRecord?: { cause: SwapCause; scope: SwapScope },
    options?: {
      boundSessionPlanSlotId?: number | null;
      afterSlotWriteInTx?: (d: DB, slot: PlanSlot) => void;
    },
  ): boolean => {
    const state = get();
    const { sessionPlan, activeSessionPlanSlotId, session, runner, sessionMode, movements, profile } = state;
    const requestedSlotId = options?.boundSessionPlanSlotId !== undefined
      ? options.boundSessionPlanSlotId
      : activeSessionPlanSlotId;
    const slot = requestedSlotId !== null
      ? sessionPlan.find((candidate) => candidate.sessionPlanSlotId === requestedSlotId)
      : sessionPlan.find((candidate) => candidate.movementId === oldMovementId);
    const replacement = movements.find((movement) => movement.movement_id === newMovementId);
    if (slot === undefined || slot.movementId !== oldMovementId || replacement === undefined) return false;
    const loggedSetsCount = session?.sets.filter((setRow) =>
      setRow.session_plan_slot_id !== null
        ? setRow.session_plan_slot_id === slot.sessionPlanSlotId
        : setRow.movement_id === slot.movementId
    ).length ?? 0;
    if (
      replacementSets !== undefined &&
      (typeof replacementSets !== 'number' || !Number.isInteger(replacementSets) || replacementSets < 1 || replacementSets > 6)
    ) {
      return false;
    }
    if (
      loggedSetsCount > 0 &&
      (typeof replacementSets !== 'number' || !Number.isInteger(replacementSets) || replacementSets < 1 || replacementSets > 6)
    ) {
      return false;
    }
    if (!get().requireTrainingSupport('swap-movement', [oldMovementId, newMovementId],
      `session:${session?.sessionId ?? 'draft'}:slot:${slot.sessionPlanSlotId}:movement:${oldMovementId}->${newMovementId}`)) return false;
    const accessContext = executionContextForState(state);
    if (accessContext === null) {
      set({ error: 'The active session access context cannot be verified. Reopen the session before editing it.' });
      return false;
    }
    const availability = capabilityMovementAvailability(
      getDb(), movements, profile, accessContext,
      new Set(state.activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, state.niggles),
    )
      .find((r) => r.movementId === newMovementId);
    if (!permittedForProfile(replacement, profile, accessContext) || availability?.state !== 'available') {
      set({ error: formatTeachingOnlyReason(availability) });
      return false;
    }

    const originalMv = slot.originalMovementId ?? slot.movementId;
    const newProvKind: SlotProvenanceKind = slot.targetRpe !== null ? 'substituted' : slot.provenanceKind;

    if (loggedSetsCount > 0 && session !== null) {
      // A halted session stays stopped; refuse before any write.
      if (runner?.phase === 'halted') return false;
      const chosenCount = replacementSets as number;
      const d = getDb();
      let newSlotId = 0;
      let nextRunner = runner;
      const retainedSets = retainedSetsForSwap(runner, slot.sessionPlanSlotId, loggedSetsCount);
      d.executeSync('BEGIN');
      try {
        const originalSlotRow = rowsOf<{ slot_index: number }>(
          d.executeSync(
            'SELECT slot_index FROM session_plan_slot WHERE session_plan_slot_id = ?',
            [slot.sessionPlanSlotId],
          ),
        )[0];
        if (originalSlotRow === undefined) {
          throw new Error('Target session slot is missing.');
        }
        // 075 (issue #144): keep the count planned before this swap. planned_sets
        // below becomes the runner's count and the checkpoint check still reads it.
        d.executeSync(
          'INSERT OR IGNORE INTO session_plan_slot_planned_count (session_plan_slot_id, original_planned_sets) SELECT session_plan_slot_id, planned_sets FROM session_plan_slot WHERE session_plan_slot_id = ?',
          [slot.sessionPlanSlotId],
        );
        d.executeSync(
          'UPDATE session_plan_slot SET planned_sets = ? WHERE session_plan_slot_id = ?',
          [retainedSets, slot.sessionPlanSlotId],
        );
        const laterSlots = rowsOf<{ session_plan_slot_id: number; slot_index: number }>(
          d.executeSync(
            'SELECT session_plan_slot_id, slot_index FROM session_plan_slot WHERE session_id = ? AND slot_index > ? ORDER BY slot_index DESC',
            [session.sessionId, originalSlotRow.slot_index],
          ),
        );
        for (const later of laterSlots) {
          d.executeSync(
            'UPDATE session_plan_slot SET slot_index = ? WHERE session_plan_slot_id = ?',
            [later.slot_index + 1, later.session_plan_slot_id],
          );
        }
        d.executeSync(
          `INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date, override_load_kg, override_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            session.sessionId,
            originalSlotRow.slot_index + 1,
            newMovementId,
            chosenCount,
            slot.plannedReps,
            newProvKind,
            slot.targetRpe,
            slot.sourcePlannedSlotId,
            originalMv,
            slot.originalSessionDate,
            slot.overrideLoadKg,
            slot.overrideReason,
          ],
        );
        newSlotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        d.executeSync(
          `INSERT INTO session_slot_target (session_plan_slot_id, target_kind, target_reps, target_seconds)
           VALUES (?, ?, ?, ?)`,
          [
            newSlotId,
            slot.target.kind,
            slot.target.kind === 'reps' ? slot.target.reps : null,
            slot.target.kind === 'time' ? slot.target.seconds : null,
          ],
        );
        d.executeSync(
          'INSERT INTO session_plan_slot_replacement (session_plan_slot_id, replaced_by_session_plan_slot_id) VALUES (?, ?)',
          [slot.sessionPlanSlotId, newSlotId],
        );
        if (causeRecord !== undefined) {
          d.executeSync(
            `INSERT INTO session_slot_swap_cause
               (session_plan_slot_id, cause, scope, replaced_movement_id, replaced_by_session_plan_slot_id, recorded_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(session_plan_slot_id) DO UPDATE SET
               cause = excluded.cause,
               scope = excluded.scope,
               replaced_movement_id = excluded.replaced_movement_id,
               replaced_by_session_plan_slot_id = excluded.replaced_by_session_plan_slot_id,
               recorded_at_ms = excluded.recorded_at_ms`,
            [slot.sessionPlanSlotId, causeRecord.cause, causeRecord.scope, oldMovementId, newSlotId, Date.now()],
          );
        }
        if (runner !== null) {
          const origRunnerSlot = runner.slots.find((candidate) => candidate.sessionPlanSlotId === slot.sessionPlanSlotId);
          nextRunner = replaceSlotAfterLoggedSets(runner, {
            targetSessionPlanSlotId: slot.sessionPlanSlotId,
            completedSets: retainedSets,
            replacementSlot: {
              sessionPlanSlotId: newSlotId,
              plannedSlotId: slot.sourcePlannedSlotId,
              movementId: newMovementId,
              movementName: replacement.name,
              sets: chosenCount,
              target: slot.target,
              targetRpe: origRunnerSlot?.targetRpe ?? slot.targetRpe ?? 8,
            },
            atMs: Date.now(),
          });
          if (sessionMode !== null) {
            persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
          }
        }
        options?.afterSlotWriteInTx?.(d, slot);
        d.executeSync('COMMIT');
      } catch (error) {
        try { d.executeSync('ROLLBACK'); } catch { /* no partial substitution */ }
        set({ error: error instanceof Error ? error.message : String(error) });
        return false;
      }

      const newSlot: PlanSlot = {
        sessionPlanSlotId: newSlotId,
        movementId: newMovementId,
        plannedSets: chosenCount,
        plannedReps: slot.plannedReps,
        target: slot.target,
        provenanceKind: newProvKind,
        targetRpe: slot.targetRpe,
        sourcePlannedSlotId: slot.sourcePlannedSlotId,
        originalMovementId: originalMv,
        originalSessionDate: slot.originalSessionDate,
        overrideLoadKg: slot.overrideLoadKg,
        overrideReason: slot.overrideReason,
        replacedBySessionPlanSlotId: null,
      };
      const nextPlan = sessionPlan.flatMap((candidate) =>
        candidate.sessionPlanSlotId === slot.sessionPlanSlotId
          ? [{ ...candidate, plannedSets: retainedSets, replacedBySessionPlanSlotId: newSlotId, originalPlannedSets: candidate.originalPlannedSets ?? candidate.plannedSets }, newSlot]
          : [candidate],
      );
      set({
        sessionPlan: nextPlan,
        activeSessionPlanSlotId: newSlotId,
        activeMovementId: newMovementId,
        ...(nextRunner !== null ? runnerSelection(nextRunner) : {}),
      });
      return true;
    }

    const nextPlan = sessionPlan.map((candidate) =>
      candidate.sessionPlanSlotId === slot.sessionPlanSlotId
        ? { ...candidate, movementId: newMovementId, provenanceKind: newProvKind, originalMovementId: originalMv }
        : candidate,
    );
    let nextRunner = runner;
    const current = runner === null ? null : currentRunnerSlot(runner);
    const runnerSlotIndex = runner?.slots.findIndex((candidate) => candidate.sessionPlanSlotId === slot.sessionPlanSlotId) ?? -1;
    if (runner !== null && runnerSlotIndex >= 0) {
      const throughSubstitution = current?.sessionPlanSlotId === slot.sessionPlanSlotId &&
        runner.substitutionOfferedForSessionPlanSlotId === slot.sessionPlanSlotId
        ? advanceSessionRunner(runner, {
            kind: 'SUBSTITUTE', atMs: Date.now(), movementId: newMovementId, movementName: replacement.name,
          })
        : runner;
      // Self-directed mode may replace a future slot. Keep the durable runner
      // snapshot in lockstep even when its cursor is elsewhere.
      nextRunner = throughSubstitution === runner
        ? {
            ...runner,
            slots: runner.slots.map((candidate) => candidate.sessionPlanSlotId === slot.sessionPlanSlotId
              ? { ...candidate, movementId: newMovementId, movementName: replacement.name }
              : candidate),
            updatedAtMs: Date.now(),
          }
        : throughSubstitution;
    }

    if (session !== null) {
      const d = getDb();
      d.executeSync('BEGIN');
      try {
        d.executeSync(
          `UPDATE session_plan_slot
           SET movement_id = ?, provenance_kind = ?, original_movement_id = ?
           WHERE session_plan_slot_id = ?`,
          [newMovementId, newProvKind, originalMv, slot.sessionPlanSlotId],
        );
        if (causeRecord !== undefined) {
          d.executeSync(
            `INSERT INTO session_slot_swap_cause
               (session_plan_slot_id, cause, scope, replaced_movement_id, replaced_by_session_plan_slot_id, recorded_at_ms)
             VALUES (?, ?, ?, ?, NULL, ?)
             ON CONFLICT(session_plan_slot_id) DO UPDATE SET
               cause = excluded.cause,
               scope = excluded.scope,
               replaced_movement_id = excluded.replaced_movement_id,
               replaced_by_session_plan_slot_id = NULL,
               recorded_at_ms = excluded.recorded_at_ms`,
            [slot.sessionPlanSlotId, causeRecord.cause, causeRecord.scope, oldMovementId, Date.now()],
          );
        }
        if (nextRunner !== null && sessionMode !== null) {
          persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
        }
        options?.afterSlotWriteInTx?.(d, slot);
        d.executeSync('COMMIT');
      } catch (error) {
        try { d.executeSync('ROLLBACK'); } catch { /* no partial substitution */ }
        set({ error: error instanceof Error ? error.message : String(error) });
        return false;
      }
    }
    set({
      sessionPlan: nextPlan,
      activeMovementId: newMovementId,
      ...(nextRunner !== null ? runnerSelection(nextRunner) : {}),
    });
    return true;
  };
  // A standalone block or routine is already saved. Retry only the read,
  // once. The second failure must still reach the original error handler.
  const refreshSavedStandaloneBlock = (): void => {
    try { get().refreshBlock(); } catch { get().refreshBlock(); }
  };
  const resyncRefusedPlan = (includeBlock: boolean, refusal = get().error): boolean => {
    let recovered = true;
    const reads = includeBlock ? [get().refreshProgram, get().refreshBlock] : [get().refreshProgram];
    for (const read of reads) {
      try { read(); } catch (e) {
        // Recover each part independently without masking the refusal.
        if (refusal === null) throw e;
        recovered = false;
      }
    }
    return recovered;
  };
  const readCurrentProgram = (d: DB): TrainingProgram | null => {
    const row = rowsOf<{
      program_id: number; objective: string; start_date: string; horizon_kind: 'weeks' | 'date';
      requested_review_date: string | null; planned_end_date: string; planned_block_count: number;
      starting_macro_block_index: number; schema_type: SchemaType;
      status: 'active' | 'review_due' | 'archived'; current_sequence_index: number;
    }>(d.executeSync(
      `SELECT tp.*, COALESCE(MAX(CASE WHEN NOT EXISTS (
             SELECT 1 FROM block_suspension_origin bso WHERE bso.block_id = tbp.block_id
           ) THEN tbp.sequence_index END), 0) AS current_sequence_index
         FROM training_program tp
         LEFT JOIN training_block_program tbp ON tbp.program_id = tp.program_id
        WHERE tp.status IN ('active','review_due')
        GROUP BY tp.program_id
        ORDER BY tp.program_id DESC LIMIT 1`,
    ))[0];
    if (row === undefined) return null;
    const days = rowsOf<{ day_index: number; focus: string }>(d.executeSync(
      `SELECT tpd.day_index, COALESCE(tpdfe.focus, tpd.focus) AS focus
         FROM training_program_day tpd
         LEFT JOIN training_program_day_focus_ext tpdfe
           ON tpdfe.program_id = tpd.program_id AND tpdfe.day_index = tpd.day_index
        WHERE tpd.program_id = ? ORDER BY tpd.day_index`,
      [row.program_id],
    )).map((day) => ({ dayIndex: day.day_index, focus: day.focus }));
    const movementPreferences = rowsOf<{
      day_index: number; slot_index: number; pattern: MovementPattern; movement_id: number;
    }>(d.executeSync(
      `SELECT day_index, slot_index, pattern, movement_id
         FROM training_program_movement_preference
        WHERE program_id = ? ORDER BY day_index, slot_index`,
      [row.program_id],
    )).map((preference) => ({
      dayIndex: preference.day_index, slotIndex: preference.slot_index,
      pattern: preference.pattern, movementId: preference.movement_id,
    }));
    const scheduleModeRow = rowsOf<{ mode: ProgramScheduleMode }>(d.executeSync(
      'SELECT mode FROM training_program_schedule_mode WHERE program_id = ?',
      [row.program_id],
    ))[0];
    // Pre-078 legacy programs keep relative offset semantics unless explicitly updated.
    const scheduleMode: ProgramScheduleMode = scheduleModeRow?.mode ?? 'relative_day_index';
    const slotOverrides = rowsOf<{
      day_index: number; slot_index: number; sets: number | null; reps: number | null; target_rpe: number | null;
    }>(d.executeSync(
      `SELECT day_index, slot_index, sets, reps, target_rpe
         FROM training_program_slot_override
        WHERE program_id = ? ORDER BY day_index, slot_index`,
      [row.program_id],
    )).map((ov) => ({
      dayIndex: ov.day_index,
      slotIndex: ov.slot_index,
      ...(ov.sets !== null ? { sets: ov.sets } : {}),
      ...(ov.reps !== null ? { reps: ov.reps } : {}),
      ...(ov.target_rpe !== null ? { targetRpe: ov.target_rpe } : {}),
    }));
    const routineAssignmentRows = rowsOf<{
      day_index: number; routine_template_id: number; routine_day_index: number; routine_name: string;
    }>(d.executeSync(
      `SELECT tpdr.day_index, tpdr.routine_template_id, tpdr.routine_day_index, rt.name AS routine_name
         FROM training_program_day_routine tpdr
         JOIN routine_template rt ON rt.routine_template_id = tpdr.routine_template_id
        WHERE tpdr.program_id = ? ORDER BY tpdr.day_index`,
      [row.program_id],
    ));
    const routineByProgramDay = new Map(routineAssignmentRows.map((ra) => [
      ra.day_index,
      {
        routineTemplateId: ra.routine_template_id,
        routineDayIndex: ra.routine_day_index,
        routineName: ra.routine_name,
      },
    ]));
    const routineAssignments = routineAssignmentRows.map((ra) => ({
      dayIndex: ra.day_index,
      routineTemplateId: ra.routine_template_id,
      routineDayIndex: ra.routine_day_index,
    }));
    const daysWithRoutines: TrainingProgramDay[] = days.map((day) => {
      const assignment = routineByProgramDay.get(day.dayIndex);
      return assignment === undefined ? day : { ...day, routineAssignment: assignment };
    });
    return {
      programId: row.program_id, objective: row.objective as UserProfile['objective'], startDate: row.start_date,
      horizonKind: row.horizon_kind, requestedReviewDate: row.requested_review_date,
      plannedEndDate: row.planned_end_date, plannedBlockCount: row.planned_block_count,
      startingMacroBlockIndex: row.starting_macro_block_index, schemaType: row.schema_type,
      status: row.status, currentSequenceIndex: row.current_sequence_index,
      scheduleMode, days: daysWithRoutines, movementPreferences, slotOverrides, routineAssignments,
    };
  };

  const reportBlockFailure = (e: unknown): void => {
    set({ error: e instanceof Error ? e.message : String(e) });
    if (e instanceof StaleBlockError) resyncRefusedPlan(true);
  };
  const syncDay = (today: string): void => {
    // Yesterday's reports and niggles expire, and the trailing-week vector can
    // be missing a day. Keep these reads separate from prescription generation.
    const d = getDb();
    for (const date of demoDates(today, 7)) {
      d.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [date]);
    }
    get().refreshVector(today);
    get().refreshActivityLedger();
    get().refreshNiggles();
    get().refreshBlock();
    get().refreshProgram();
    get().refreshReturnCheckin();
    get().refreshEarlierOpenSessions();
  };
  return {
  status: 'booting',
  error: null,
  today: localToday(),
  activityLedger: EMPTY_ACTIVITY_LEDGER,
  returnCheckin: null,
  focus: null,
  goals: [],
  sport: null,
  sportWorkload: NO_SPORT_WORKLOAD,
  goalMovements: {},
  blockEmphasis: null,
  vector: null,
  trend: [],
  movements: [],
  session: null,
  prescription: null,
  profileNotes: [],
  profile: DEFAULT_PROFILE,
  triageReady: false,
  triaging: false,
  lastTriage: null,
  sessionPlan: [],
  activeSessionPlanSlotId: null,
  activeMovementId: null,
  runner: null,
  sessionMode: null,
  preparation: null,
  warmupPresets: [],
  warmupSessionTypeAssignments: {},
  plannedSessionWarmupOverrides: {},
  freeFormWarmupOverride: null,
  substitution: null,
  niggles: [],
  activePriorExperienceMovementIds: [],
  movementAvailabilityRevision: 0,
  activeSessionAccessContext: null,
  block: null,
  blockMeta: null,
  blockMeetMeta: null,
  blockSessions: [],
  todayPlan: null,
  hasArchivedBlock: false,
  program: null,
  suspension: null,
  routineTemplates: [],
  pendingAutopilotAdjustments: [],
  oneRepMaxes: {},
  lastLoggedLoads: {}, lastLoggedSetDetails: {}, manualPins: { ...DEFAULT_MANUAL_PINS }, hasDemoHistory: false,
  lastEndedSessionId: null,
  earlierOpenSessions: [],
  biometricsStatus: 'off',
  profileSlots: [],
  uiPreferences: defaultUiPreferences(DEFAULT_PROFILE),
  loadPreference: 'auto',
  loadPreferenceExplicit: false,
  loadIntents: {},
  bandLadder: [],
  movementPrefixes: [],
  athletes: [],
  activeAthleteId: 'default',
  athleteContextRevision: 0,
  healthSupportRevision: 0,
  getTrainingSupportDecision: (ids) => supportDecision(ids),
  isBroadHoldFromNarrowScopes: (ids, decision) => isBroadHoldFromNarrowScopes(ids, decision),
  requireTrainingSupport: (operation, ids, targetIdentity) => {
    const decision = supportDecision(ids, operation, targetIdentity);
    if (decision.status === 'available') {
      if (get().error === SUPPORT_HELD_MESSAGE || get().error === SUPPORT_UNAVAILABLE_MESSAGE) set({ error: null });
      return true;
    }
    set({ error: supportMessage(decision), prescription: null, substitution: null });
    return false;
  },
  getHealthSupportFacts: () => supportAdapter().facts(),
  getHealthSupportDetails: (athleteId) => supportAdapter(athleteId).details(),
  refreshHealthSupport: () => {
    set({ healthSupportRevision: get().healthSupportRevision + 1, substitution: null });
    get().computePrescription([]);
  },
  saveSupportPreference: (athleteId, kind, value, detail, revision) => {
    supportAdapter(athleteId).savePreference(kind, value, detail, revision, Date.now());
    get().refreshHealthSupport();
  },
  saveSupportNote: (athleteId, kind, text, noteId, revision) => {
    supportAdapter(athleteId).saveNote(kind, text, noteId, revision, Date.now());
    get().refreshHealthSupport();
  },
  deleteSupportNote: (athleteId, id, revision) => {
    supportAdapter(athleteId).deleteNote(id, revision, Date.now());
    get().refreshHealthSupport();
  },
  setSupportReviewState: (athleteId, value, revision) => {
    supportAdapter(athleteId).setReviewState(value, revision, Date.now());
    get().refreshHealthSupport();
  },
  saveSupportInstruction: (athleteId, input, revision) => {
    supportAdapter(athleteId).saveInstruction(input, revision, Date.now());
    get().refreshHealthSupport();
  },
  confirmSupportInstruction: (athleteId, id, instructionRevision, revision) => {
    supportAdapter(athleteId).confirmInstruction(id, instructionRevision, revision, Date.now());
    get().refreshHealthSupport();
  },
  deleteSupportInstruction: (athleteId, id, revision) => {
    supportAdapter(athleteId).deleteInstruction(id, revision, Date.now());
    get().refreshHealthSupport();
  },
  advancedToolsUnlocked: false,
  onboarded: true,

  boot: () => {
    if (!athleteDataBootAllowed()) return;
    if (get().status === 'ready') return;
    // Audit A6: App.tsx and ReadinessScreen both invoke boot() on mount; the
    // second concurrent boot reopened the DB and leaked the first handle.
    if (bootInFlight) return;
    // PR #18 review: hold a mutation lease from the registry read through the
    // database open and hydration, so backup or restore cannot start inside boot.
    const releaseBootLease = tryAcquireDataMutationLease();
    if (releaseBootLease === null) return;
    bootInFlight = true;
    // Async wrapper: the athlete-registry read is the only await; everything
    // after it is the original synchronous boot path against the chosen file.
    void (async () => {
    try {
      const reg = await loadRegistry();
      // Authority can be withdrawn while the registry read is pending: the lease
      // keeps maintenance out, but not a recovery revocation. Recheck before
      // opening any athlete database.
      if (!athleteDataBootAllowed()) return;
      const entry = activeEntry(reg);
      set({
        athletes: reg.athletes,
        activeAthleteId: entry.id,
        advancedToolsUnlocked: reg.advancedToolsUnlocked,
      });
      db = openKineticsDb(entry.dbName);
      dbAthleteId = entry.id;
      migrate(db);
      // Catch-up materialization: idempotent upsert over the trailing 14 days so
      // today's state_vector row and the 14-day trend exist under one policy revision
      // (a no-op on days with no data at all).
      for (const date of demoDates(localToday(), 14)) {
        db.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [date]);
      }
      const movements = rowsOf<MovementRow>(
        getDb().executeSync(
          MOVEMENT_LIBRARY_SQL,
        ),
      ).map(movementFromRow);
      const profileRow = rowsOf<ProfileRow>(
        getDb().executeSync('SELECT * FROM athlete_profile WHERE profile_id = 1'),
      )[0];
      const rms = rowsOf<{ movement_id: number; load_kg: number }>(
        getDb().executeSync('SELECT movement_id, load_kg FROM one_rep_max'),
      );
      const lastLoggedLoads = latestLoadMap(getDb()); const lastLoggedSetDetails = latestSetDetailMap(getDb(), movements); const hasDemoHistory = dbHasDemoHistory(getDb());
      const capabilityFacts = loadCapabilityFacts(getDb());
      const prefixRows = rowsOf<{
        prefix_name: string; cns_load_modifier: number;
        stability_requirement_modifier: number; difficulty_modifier: number;
      }>(getDb().executeSync(
        'SELECT prefix_name, cns_load_modifier, stability_requirement_modifier, difficulty_modifier FROM movement_prefix',
      ));
      // Onboarding trigger: updated_at_ms stays 0 until the FIRST profile
      // save — a fresh install (or a brand-new Coach Mode athlete file)
      // routes to the questionnaire; any previously saved profile skips it.
      const onboardStamp = rowsOf<{ updated_at_ms: number }>(
        getDb().executeSync('SELECT updated_at_ms FROM athlete_profile WHERE profile_id = 1'),
      )[0];
      set({
        oneRepMaxes: Object.fromEntries(rms.map((r) => [r.movement_id, r.load_kg])),
        lastLoggedLoads, lastLoggedSetDetails, manualPins: getAthleteManualPins(get().activeAthleteId), hasDemoHistory,
        status: 'ready',
        athleteContextRevision,
        error: null,
        freeFormWarmupOverride: null,
        onboarded: onboardStamp !== undefined && onboardStamp.updated_at_ms > 0,
        movements,
        activePriorExperienceMovementIds: capabilityFacts.priorExperienceMovementIds,
        movementAvailabilityRevision: 0,
        today: localToday(),
        profile: profileRow !== undefined ? profileFromRow(profileRow) : DEFAULT_PROFILE,
        movementPrefixes: prefixRows
          .filter((r) => PREFIX_SET.has(r.prefix_name))
          .map((r) => ({
            prefixName: r.prefix_name as MovementPrefix,
            cnsLoadModifier: r.cns_load_modifier,
            stabilityRequirementModifier: r.stability_requirement_modifier,
            difficultyModifier: r.difficulty_modifier,
          })),
      });
      get().refreshVector();
      // Today's active niggles (drive the substitution guardrail / Layer 3).
      get().refreshNiggles();
      // Saved profile slots (local multi-tenancy).
      get().refreshProfileSlots();
      get().refreshUiPreferences();
      get().refreshLoadPreference();
      get().refreshLoadIntents();
      get().refreshBandLadder();
      // The block lives only in SQLite; the store is a read surface over it.
      get().refreshBlock();
      get().refreshProgram();
      get().refreshSuspension();
      get().refreshActivityLedger();
      get().loadRoutineTemplates();
      get().refreshReturnCheckin();
      get().refreshFocusAndGoals();
      get().refreshSport();
      get().refreshWarmupPresets();
      get().refreshEarlierOpenSessions();
      // Audit B6: an app killed mid-session RESUMES it on restart instead of
      // permitting a duplicate shell. Unfinished = today's row with no
      // duration (endSession stamps duration or deletes empty shells).
      const openSession = rowsOf<{ session_id: number; started_at_ms: number | null }>(
        db!.executeSync(
          'SELECT session_id, started_at_ms FROM session WHERE session_date = ? AND duration_min IS NULL AND started_at_ms IS NOT NULL ORDER BY session_id DESC LIMIT 1',
          [localToday()],
        ),
      )[0];
      if (openSession !== undefined) {
        const restoredOrigin = rowsOf<{ origin_kind: string; focus: string | null }>(
          db!.executeSync(
            `SELECT so.origin_kind, ps.focus
             FROM session_origin so
             LEFT JOIN planned_session ps ON ps.planned_session_id = so.source_planned_session_id
             WHERE so.session_id = ?`,
            [openSession.session_id],
          ),
        )[0];
        const restoredAccessContext: ExecutableMovementAccessContext =
          restoredOrigin?.origin_kind === 'planned' && restoredOrigin.focus !== null
            ? accessContextForBlockFocus(restoredOrigin.focus as BlockFocus)
            : 'weight_room';
        const restored = rowsOf<{
          set_id: number;
          movement_id: number;
          movement_name: string;
          set_index: number;
          reps: number;
          load_kg: number;
          rpe: number | null;
          session_plan_slot_id: number | null;
          time_s: number | null; band_level: number | null;
        }>(
          db!.executeSync(
            `SELECT sr.set_id, sr.movement_id, m.name AS movement_name, sr.set_index, sr.reps, sr.load_kg, sr.rpe,
                    st.session_plan_slot_id, tm.value AS time_s, bm.value AS band_level
             FROM set_record sr
             JOIN movement m ON m.movement_id = sr.movement_id
             LEFT JOIN set_target st ON st.set_id = sr.set_id
             LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
             LEFT JOIN set_metric bm ON bm.set_id = sr.set_id AND bm.metric = 'band_level'
             WHERE sr.session_id = ?
             ORDER BY sr.set_index DESC`,
            [openSession.session_id],
          ),
        );
        const planSlots = rowsOf<{
          session_plan_slot_id: number;
          movement_id: number;
          planned_sets: number;
          planned_reps: number | null;
          target_kind: string | null; target_reps: number | null; target_seconds: number | null;
          provenance_kind: string;
          target_rpe: number | null;
          source_planned_slot_id: number | null;
          original_movement_id: number | null;
          original_session_date: string | null;
          override_load_kg: number | null;
          override_reason: string | null;
          replaced_by_session_plan_slot_id: number | null;
          original_planned_sets: number | null;
          backoff_sets: number | null;
          backoff_reps: number | null;
          backoff_target_rpe: number | null;
          backoff_load_multiplier: number | null;
        }>(
          db!.executeSync(
            `SELECT sps.session_plan_slot_id, sps.movement_id, sps.planned_sets, sps.planned_reps,
                    sst.target_kind, sst.target_reps, sst.target_seconds,
                    sps.provenance_kind, sps.target_rpe, sps.source_planned_slot_id,
                    sps.original_movement_id, sps.original_session_date, sps.override_load_kg, sps.override_reason,
                    spsr.replaced_by_session_plan_slot_id, spc.original_planned_sets,
                    ssb.sets AS backoff_sets, ssb.reps AS backoff_reps,
                    ssb.target_rpe AS backoff_target_rpe, ssb.load_multiplier AS backoff_load_multiplier
             FROM session_plan_slot sps
             LEFT JOIN session_slot_target sst ON sst.session_plan_slot_id = sps.session_plan_slot_id
             LEFT JOIN session_slot_backoff ssb ON ssb.session_plan_slot_id = sps.session_plan_slot_id
             LEFT JOIN session_plan_slot_replacement spsr ON spsr.session_plan_slot_id = sps.session_plan_slot_id
             LEFT JOIN session_plan_slot_planned_count spc ON spc.session_plan_slot_id = sps.session_plan_slot_id
             WHERE sps.session_id = ?
             ORDER BY sps.slot_index`,
            [openSession.session_id]
          )
        );
        const sessionPlan = planSlots.map((ps) => ({
          sessionPlanSlotId: ps.session_plan_slot_id,
          movementId: ps.movement_id,
          plannedSets: ps.planned_sets,
          plannedReps: ps.planned_reps,
          target: targetFromFields(ps.target_kind, ps.target_reps, ps.target_seconds, ps.planned_reps),
          provenanceKind: ps.provenance_kind as SlotProvenanceKind,
          targetRpe: ps.target_rpe,
          sourcePlannedSlotId: ps.source_planned_slot_id,
          originalMovementId: ps.original_movement_id,
          originalSessionDate: ps.original_session_date,
          overrideLoadKg: ps.override_load_kg,
          overrideReason: ps.override_reason,
          replacedBySessionPlanSlotId: ps.replaced_by_session_plan_slot_id ?? null,
          originalPlannedSets: ps.original_planned_sets ?? null,
          backOff: ps.backoff_sets !== null && ps.backoff_reps !== null
            && ps.backoff_target_rpe !== null && ps.backoff_load_multiplier !== null
            ? {
                sets: ps.backoff_sets,
                reps: ps.backoff_reps,
                targetRpe: ps.backoff_target_rpe,
                loadMultiplier: ps.backoff_load_multiplier,
              }
            : undefined,
        }));
        const checkpoint = rowsOf<{
          session_mode: string;
          runner_state_json: string;
        }>(db!.executeSync(
          `SELECT session_mode, runner_state_json
           FROM session_runner_checkpoint WHERE session_id = ?`,
          [openSession.session_id],
        ))[0];
        const fallbackMode = modeForNewSession(get().uiPreferences, get().profile);
        const restoredMode: SessionMode = checkpoint?.session_mode === 'guided' || checkpoint?.session_mode === 'self_directed'
          ? checkpoint.session_mode
          : fallbackMode;
        let restoredRunner: RunnerState;
        try {
          if (checkpoint === undefined) throw new Error('legacy open session has no checkpoint');
          restoredRunner = deserializeRunner(checkpoint.runner_state_json);
          const dbSlotIds = sessionPlan.map((slot) => slot.sessionPlanSlotId).join(',');
          const runnerSlotIds = restoredRunner.slots.map((slot) => slot.sessionPlanSlotId).join(',');
          if (dbSlotIds !== runnerSlotIds) throw new Error('checkpoint slots no longer match the session plan');
        } catch {
          // Legacy in-progress sessions predate 023. Replay their durable set
          // count without reading a clock, then pin a new exact checkpoint.
          restoredRunner = startRunner(
            runnerSlotsForPlan(sessionPlan, get().movements),
            { tier: get().profile.training_age, startedAtMs: openSession.started_at_ms ?? null },
          );
          const loggedBySlot = new Map<number, number>();
          for (const setRow of restored) {
            if (setRow.session_plan_slot_id !== null) {
              loggedBySlot.set(
                setRow.session_plan_slot_id,
                (loggedBySlot.get(setRow.session_plan_slot_id) ?? 0) + 1,
              );
            }
          }
          let replayAt = openSession.started_at_ms ?? 0;
          for (const slot of restoredRunner.slots) {
            for (let count = 0; count < (loggedBySlot.get(slot.sessionPlanSlotId) ?? 0); count++) {
              replayAt += 1;
              restoredRunner = advanceSessionRunner(restoredRunner, { kind: 'LOG_SET', atMs: replayAt });
              if (restoredRunner.phase === 'resting') {
                restoredRunner = advanceSessionRunner(restoredRunner, { kind: 'SKIP_REST', atMs: replayAt });
              }
            }
          }
          try {
            db!.executeSync('BEGIN');
            persistRunnerCheckpoint(db!, openSession.session_id, restoredMode, restoredRunner);
            db!.executeSync('COMMIT');
          } catch {
            try { db!.executeSync('ROLLBACK'); } catch { /* resume still works in memory */ }
          }
        }
        set({
          session: {
            sessionId: openSession.session_id,
            date: localToday(),
            startedAtMs: openSession.started_at_ms ?? Date.now(),
            sets: restored.map((r) => ({
              set_id: r.set_id,
              movement_id: r.movement_id,
              movement_name: r.movement_name,
              set_index: r.set_index,
              reps: r.reps,
              load_kg: r.load_kg,
              rpe: r.rpe,
              tonnage_kg: r.reps * r.load_kg,
              session_plan_slot_id: r.session_plan_slot_id,
              timeS: r.time_s,
              bandLevel: r.band_level,
            })),
          },
          sessionPlan,
          sessionMode: restoredMode,
          // The SAME frozen protocol and recorded items, read back by session
          // id and start time. A session started before 065 has none and is
          // not given one retroactively.
          preparation: readSessionPreparation(db!, openSession.session_id),
          activeSessionAccessContext: restoredAccessContext,
          ...runnerSelection(restoredRunner),
        });
      }
      // Prescription is a pure derivation over persisted state (profile +
      // today's reports), so a halt logged yesterday evening survives an
      // app restart this morning.
      get().computePrescription([]);
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally {
      bootInFlight = false;
      releaseBootLease();
    }
    handoffBiometricsAfterBoot();
    })();
  },

  refreshActivityLedger: () => {
    set({ activityLedger: readActivityLedger(getDb(), localToday()) });
  },

  saveWeeklyActivity: (input) => {
    const id = saveWeeklyActivityInDb(getDb(), input, Date.now());
    get().refreshActivityLedger();
    return id;
  },

  saveOneOffActivity: (input) => {
    const id = saveOneOffActivityInDb(getDb(), input, Date.now());
    get().refreshActivityLedger();
    return id;
  },

  completeActivityOccurrence: (input) => {
    completeActivityOccurrenceInDb(getDb(), input, Date.now());
    get().refreshActivityLedger();
  },

  setActivityOccurrenceState: (occurrenceId, state) => {
    setActivityOccurrenceStateInDb(getDb(), occurrenceId, state, Date.now());
    get().refreshActivityLedger();
  },

  endActivitySeries: (seriesId) => {
    endActivitySeriesInDb(getDb(), seriesId, localToday(), Date.now());
    get().refreshActivityLedger();
  },

  saveProfile: (patch) => {
    const prior = get().profile;
    const merged: UserProfile = { ...prior, ...patch };
    // Clamp numerics to the 006 CHECK domains (UI bugs must never throw).
    merged.weekly_frequency = Math.round(clamp(merged.weekly_frequency, 1, 7));
    merged.max_sessions_per_day = Math.round(clamp(merged.max_sessions_per_day, 1, 3));
    merged.session_duration_cap_min = Math.round(clamp(merged.session_duration_cap_min, 15, 240));
    merged.base_rpe_cap = clamp(Math.round(merged.base_rpe_cap * 2) / 2, 5, 10);
    // Canonical inventory: dedupe, drop unknown items, EQUIPMENT_ITEMS order
    // (the block generator's determinism depends on a stable order).
    const owned = new Set(merged.equipment_inventory);
    merged.equipment_inventory = EQUIPMENT_ITEMS.filter((i) => owned.has(i));
    const currentLoadPreference = {
      preference: get().loadPreference,
      explicit: get().loadPreferenceExplicit,
    };
    const nextLoadPreference = planProfileLoadTransition(
      prior.training_age,
      merged.training_age,
      currentLoadPreference,
      transitionLoadPreference,
    );
    try {
      const result = executeProfileLoadSave({
        getDb,
        sessionActive: get().session !== null,
        current: currentLoadPreference,
        next: nextLoadPreference,
        persistProfile: (d) => persistProfileFields(d as DB, merged),
        commitState: () => {
          set({
            profile: merged,
            loadPreference: nextLoadPreference.preference,
            loadPreferenceExplicit: nextLoadPreference.explicit,
          });
          // Re-derive: profile clamps may have changed the operative prescription.
          if (get().prescription !== null) get().computePrescription([]);
        },
      });
      if (!result.ok) set({ error: result.error });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  refreshProfileSlots: () => {
    const rows = rowsOf<{ slot_id: number; name: string; training_age: string; is_active: number }>(
      getDb().executeSync(
        "SELECT slot_id, name, json_extract(profile_json, '$.training_age') AS training_age, is_active FROM profile_slot ORDER BY slot_id",
      ),
    );
    set({
      profileSlots: rows.map((r) => ({
        slotId: r.slot_id, name: r.name, trainingAge: r.training_age, isActive: r.is_active === 1,
      })),
    });
  },

  refreshUiPreferences: () => {
    const d = getDb();
    const row = rowsOf<{
      session_mode_override: string | null;
      readiness_detail: string | null;
      rest_timer_enabled: number | null;
      text_scale: string | null;
      description_mode: string | null;
    }>(d.executeSync(
      `SELECT p.session_mode_override, p.readiness_detail, p.rest_timer_enabled, p.text_scale, m.description_mode
       FROM profile_slot s
       LEFT JOIN profile_ui_preference p ON p.profile_slot_id = s.slot_id
       LEFT JOIN profile_ui_description_preference m ON m.profile_slot_id = s.slot_id
       WHERE s.is_active = 1
       LIMIT 1`,
    ))[0];
    set({ uiPreferences: uiPreferencesFromRow(row, get().profile) });
  },

  saveUiPreferences: (patch) => {
    const d = getDb();
    const slot = rowsOf<{ slot_id: number }>(
      d.executeSync('SELECT slot_id FROM profile_slot WHERE is_active = 1 LIMIT 1'),
    )[0];
    if (slot === undefined) return;
    const current = get().uiPreferences;
    const next: UiPreferences = { ...current, ...patch };
    const now = Date.now();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO profile_ui_preference
           (profile_slot_id, session_mode_override, readiness_detail, rest_timer_enabled, text_scale, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_slot_id) DO UPDATE SET
           session_mode_override = excluded.session_mode_override,
           readiness_detail = excluded.readiness_detail,
           rest_timer_enabled = excluded.rest_timer_enabled,
           text_scale = excluded.text_scale,
           updated_at_ms = excluded.updated_at_ms`,
        [
          slot.slot_id,
          next.sessionModeOverride,
          next.readinessDetail,
          next.restTimerEnabled ? 1 : 0,
          next.textScale,
          now,
        ],
      );
      if (patch.descriptionMode !== undefined) {
        d.executeSync(
          `INSERT INTO profile_ui_description_preference
             (profile_slot_id, description_mode, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(profile_slot_id) DO UPDATE SET
             description_mode = excluded.description_mode,
             updated_at_ms = excluded.updated_at_ms`,
          [slot.slot_id, next.descriptionMode, now],
        );
      }
      d.executeSync('COMMIT');
    } catch (error) {
      d.executeSync('ROLLBACK');
      throw error;
    }
    set({ uiPreferences: next });
  },

  refreshLoadIntents: () => {
    set({ loadIntents: Object.fromEntries(readMovementLoadIntents(getDb())) });
  },

  saveMovementLoadIntent: (movementId, implement) => {
    const d = getDb();
    const movement = get().movements.find((m) => m.movement_id === movementId);
    if (movement === undefined) {
      set({ error: 'That movement is not in your library.' });
      return false;
    }
    // Only genuinely ambiguous movements are declarable. Where there is exactly
    // one supported implement there is no choice to record, and storing one
    // would create a second source of truth that could later disagree with the
    // library after a content correction.
    if (movement.supportedPrefixes.length < 2) {
      set({ error: 'There is only one way to load this movement, so there is nothing to choose.' });
      return false;
    }
    if (implement !== null && !movement.supportedPrefixes.includes(implement)) {
      set({ error: 'That is not one of the loading options this movement supports.' });
      return false;
    }
    // Owning the movement is not owning the implement. Refuse a choice the
    // athlete's inventory cannot perform, so a declaration can never commit
    // them to equipment they do not have.
    if (implement !== null && !implementAvailable(implement, get().profile.equipment_inventory)) {
      set({ error: 'You have not told the coach you own the equipment for that option.' });
      return false;
    }
    d.executeSync('BEGIN');
    try {
      if (implement === null) {
        // Withdrawing returns the movement to UNDECLARED, which is the
        // conservative loaded path — never a silent switch to bodyweight.
        d.executeSync('DELETE FROM movement_load_intent WHERE movement_id = ?', [movementId]);
      } else {
        d.executeSync(
          'INSERT INTO movement_load_intent (movement_id, planned_implement, declared_at_ms) VALUES (?, ?, ?) ON CONFLICT(movement_id) DO UPDATE SET planned_implement = excluded.planned_implement, declared_at_ms = excluded.declared_at_ms',
          [movementId, implement, Date.now()],
        );
      }
      d.executeSync('COMMIT');
    } catch (e) {
      // A connection-level failure can make ROLLBACK throw too. Unguarded, that
      // exception escapes before this action returns its promised boolean or
      // records the error, so the caller gets neither. Matches the guarded shape
      // confirmMovementPriorExperience and revokeMovementPriorExperience use.
      try { d.executeSync('ROLLBACK'); } catch { /* no partial declaration */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    get().refreshLoadIntents();
    set({ error: null });
    return true;
  },

  refreshLoadPreference: () => {
    const loaded = readActiveLoadPreference(
      getDb(),
      get().profile.training_age,
      defaultLoadPreference,
    );
    set({ loadPreference: loaded.preference, loadPreferenceExplicit: loaded.explicit });
  },

  saveLoadPreference: (preference) => {
    const result = executeDirectLoadPreferenceSave({
      getDb,
      sessionActive: get().session !== null,
      trainingAge: get().profile.training_age,
      preference,
      commitState: () => set({ loadPreference: preference, loadPreferenceExplicit: true }),
    });
    if (!result.ok && result.error !== null) set({ error: result.error });
    return result.ok;
  },

  resolveSlotLoad: (input) => {
    if (supportDecision([input.movementId]).status !== 'available') {
      return { source: 'manual', initialLoadKg: null, advisoryKg: null, advisoryKind: null };
    }
    const state = get();
    const latestCurrentSessionSet = state.session?.sets.reduce<LoggedSet | null>(
      (latest, candidate) => candidate.movement_id === input.movementId
        && (latest === null || candidate.set_id > latest.set_id)
        ? candidate
        : latest,
      null,
    ) ?? null;
    const isFirstSet = latestCurrentSessionSet === null;
    const base = resolveLoadSelection({
      trainingAge: state.profile.training_age,
      preference: state.loadPreference,
      bodyweightMode: input.bodyweightMode,
      targetReps: input.targetReps,
      targetRpe: input.targetRpe,
      oneRepMaxKg: state.oneRepMaxes[input.movementId] ?? null,
      overrideLoadKg: input.overrideLoadKg,
      lastLoggedLoadKg: state.lastLoggedLoads[input.movementId] ?? null,
      currentSessionLoadKg: latestCurrentSessionSet?.load_kg ?? null,
      isFirstSet,
    });
    const todaysVector = state.prescription !== null && state.prescription.forDate === state.today
      ? state.prescription.vector
      : null;
    if (todaysVector === null || todaysVector.load_modifier >= 1) {
      return base;
    }
    const hasCurrentSessionLoad = !isFirstSet
      && latestCurrentSessionSet !== null
      && Number.isFinite(latestCurrentSessionSet.load_kg)
      && latestCurrentSessionSet.load_kg >= 0;
    const carryForwardManual = base.source === 'manual' && hasCurrentSessionLoad;
    const carryForwardHistory = base.source === 'history' && hasCurrentSessionLoad;
    return {
      ...base,
      initialLoadKg: carryForwardManual || carryForwardHistory
        ? base.initialLoadKg
        : applyLoadModifier(base.initialLoadKg, todaysVector),
      advisoryKg: applyLoadModifier(base.advisoryKg, todaysVector),
    };
  },

  slotLoadCopyFacts: (input) => {
    // Copy facts only (#131): they never change the load. The latest set of
    // this movement in the session is the same one resolveSlotLoad reads.
    const state = get();
    const todaysVector = state.prescription !== null && state.prescription.forDate === state.today
      ? state.prescription.vector
      : null;
    const latestCurrentSessionSet = state.session?.sets.reduce<LoggedSet | null>(
      (latest, candidate) => candidate.movement_id === input.movementId
        && (latest === null || candidate.set_id > latest.set_id)
        ? candidate
        : latest,
      null,
    ) ?? null;
    return loadCopyFactsFor({
      currentSessionLoadKg: latestCurrentSessionSet?.load_kg ?? null,
      hasSetThisSession: latestCurrentSessionSet !== null,
      lastLoggedKg: state.lastLoggedLoads[input.movementId] ?? null,
      easedToday: todaysVector !== null && todaysVector.load_modifier < 1,
    });
  },

  refreshBandLadder: () => {
    const rows = rowsOf<{ level: number; label: string }>(
      getDb().executeSync('SELECT level, label FROM band_ladder ORDER BY level'),
    );
    set({ bandLadder: rows.map((row) => ({ level: row.level, label: row.label })) });
  },

  saveBandLevel: (level, label) => {
    const safeLevel = Math.round(clamp(level, 1, 20));
    const safeLabel = label.trim().slice(0, 48) || `Band ${safeLevel}`;
    getDb().executeSync(
      `INSERT INTO band_ladder (level, label) VALUES (?, ?)
       ON CONFLICT(level) DO UPDATE SET label = excluded.label`,
      [safeLevel, safeLabel],
    );
    get().refreshBandLadder();
  },

  deleteBandLevel: (level) => {
    getDb().executeSync('DELETE FROM band_ladder WHERE level = ?', [Math.round(clamp(level, 1, 20))]);
    get().refreshBandLadder();
  },
  switchProfile: (slotId) => {
    // Audit A2: swapping the athlete_profile mid-session changes the caps and
    // guardrails the live session was prescribed under.
    if (get().session !== null) {
      set({ error: 'End the active session before switching profiles.' });
      return;
    }
    if (db === null) {
      set({ error: DATA_LOCKED_MESSAGE });
      return;
    }
    const d = getDb();
    const target = rowsOf<{ profile_json: string }>(
      d.executeSync('SELECT profile_json FROM profile_slot WHERE slot_id = ?', [slotId]),
    )[0];
    if (target === undefined) return;
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return;
    }
    athleteContextRevision += 1;
    try {
      // Validated + clamped here, so the athlete_profile UPDATE below can never
      // throw on a malformed slot (the whole switch stays atomic).
      const loaded = profileFromJsonString(target.profile_json);
      // ONE transaction: snapshot the live profile back into the active slot, move
      // the active flag to the target, LOAD the target into athlete_profile, and
      // wipe block state. Either all of it commits or none does — is_active and
      // athlete_profile can never disagree.
      d.executeSync('BEGIN');
      try {
        d.executeSync(
          'UPDATE profile_slot SET profile_json = ?, updated_at_ms = ? WHERE is_active = 1',
          [profileToJsonString(get().profile), Date.now()],
        );
        d.executeSync('UPDATE profile_slot SET is_active = CASE WHEN slot_id = ? THEN 1 ELSE 0 END', [slotId]);
        persistProfileFields(d, loaded);
        runBlockWipe(d, localToday());
        d.executeSync("UPDATE training_program SET status = 'archived', updated_at_ms = ? WHERE status IN ('active','review_due')", [Date.now()]);
        d.executeSync('COMMIT');
      } catch (e) {
        d.executeSync('ROLLBACK');
        set({ error: e instanceof Error ? e.message : String(e), athleteContextRevision });
        return;
      }
      set({
        profile: loaded,
        athleteContextRevision,
        block: null, blockMeta: null, blockMeetMeta: null, blockSessions: [], todayPlan: null, program: null,
        niggles: [], lastTriage: null,
      });
      get().refreshProfileSlots();
      get().refreshUiPreferences();
      get().refreshLoadPreference();
      get().refreshBandLadder();
      get().refreshNiggles();
      get().refreshBlock();
      get().refreshProgram();
      get().refreshWarmupPresets();
      get().refreshVector();
      get().computePrescription([]);
    } finally {
      releaseLease();
    }
  },

  wipeActiveBlockState: () => {
    if (get().session !== null) {
      set({ error: 'End the active session before deleting the block.' });
      return;
    }
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      runBlockWipe(d, localToday());
      d.executeSync("UPDATE training_program SET status = 'archived', updated_at_ms = ? WHERE status IN ('active','review_due')", [Date.now()]);
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    // Clear EVERY piece of UI state derived from the wiped rows (audit: stale
    // prescription/substitution/plan state survived the wipe). profileNotes are
    // NOT cleared — athlete_profile is intentionally preserved by this wipe.
    set({ block: null, blockMeta: null, blockMeetMeta: null, blockSessions: [], todayPlan: null, program: null, niggles: [], lastTriage: null, prescription: null, substitution: null, sessionPlan: [], activeSessionPlanSlotId: null, activeMovementId: null, runner: null, sessionMode: null, lastEndedSessionId: null });
    get().refreshNiggles();
    get().refreshBlock();
    get().refreshProgram();
    get().refreshWarmupPresets();
    get().refreshVector();
    get().computePrescription([]);
  },

  resolveGoalRung: (progressionGroup, today) => {
    const d = getDb();
    const chainIds = rowsOf<{ movement_id: number }>(d.executeSync(
      'SELECT movement_id FROM movement_progression WHERE progression_group=?', [progressionGroup],
    )).map((row) => row.movement_id);
    if (supportDecision(chainIds).status !== 'available') return null;
    const chain = rowsOf<{ name: string; progression_group: string; progression_rank: number }>(
      d.executeSync('SELECT m.name, p.progression_group, p.progression_rank FROM movement_progression p JOIN movement m ON m.movement_id = p.movement_id WHERE p.progression_group = ? ORDER BY p.progression_rank', [progressionGroup]),
    ).map((r) => ({ movementName: r.name, progressionGroup: r.progression_group, progressionRank: r.progression_rank }));
    if (chain.length === 0) return null;
    // Per-session set lists at chain movements (same-session 3x8 semantics —
    // the engine never aggregates across sessions). Bounded by evidence window.
    const rows = rowsOf<{ session_id: number; name: string; reps: number }>(
      d.executeSync(
        "SELECT sr.session_id, m.name, COALESCE(sm.value, sr.reps) AS reps FROM set_record sr JOIN session s ON s.session_id = sr.session_id JOIN movement m ON m.movement_id = sr.movement_id JOIN movement_progression p ON p.movement_id = sr.movement_id LEFT JOIN set_metric sm ON sm.set_id = sr.set_id AND sm.metric = 'time_s' WHERE p.progression_group = ? AND s.session_date >= date(?, ?) ORDER BY sr.session_id, sr.set_index",
        [progressionGroup, today, `-${CAPABILITY_EVIDENCE_WINDOW_DAYS} days`],
      ),
    );
    const bySession = new Map<string, { movementName: string; repsPerSet: number[] }>();
    for (const r of rows) {
      const key = `${r.session_id}:${r.name}`;
      const entry = bySession.get(key);
      if (entry === undefined) bySession.set(key, { movementName: r.name, repsPerSet: [r.reps] });
      else entry.repsPerSet.push(r.reps);
    }
    // Per-chain policy (018 progression_policy): time chains qualify on
    // seconds, custom rep chains override the 3x8 default.
    const pol = rowsOf<{ required_sets: number; required_value: number }>(
      d.executeSync('SELECT required_sets, required_value FROM progression_policy WHERE progression_group = ?', [progressionGroup]),
    )[0];
    if (pol !== undefined) {
      return resolveActiveRung(chain, [...bySession.values()], { requiredSets: pol.required_sets, requiredReps: pol.required_value });
    }
    return resolveActiveRung(chain, [...bySession.values()]);
  },

  beginSuspension: (reason, atMs) => {
    const d = getDb();
    if (openSuspension(d) !== null) {
      throw new Error('A suspension is already open. Resume it before starting another.');
    }
    // Freeze the position the athlete would next have occupied, so resuming
    // returns them to it exactly.
    const frozen = nextMacroPosition(d).macroBlockIndex;
    // S5(c): a guided program's position is NOT the global macro index — it is
    // derived from starting_macro_block_index plus the sequence index its
    // generated blocks have consumed. Freezing the global index alone leaves the
    // program path unprotected, which is the bypass S5 was raised to close.
    const activeProgram = rowsOf<{ program_id: number; seq: number }>(d.executeSync(
      `SELECT tp.program_id,
              COALESCE(MAX(CASE WHEN NOT EXISTS (
                SELECT 1 FROM block_suspension_origin bso WHERE bso.block_id = tbp.block_id
              ) THEN tbp.sequence_index END), 0) AS seq
         FROM training_program tp
         LEFT JOIN training_block_program tbp ON tbp.program_id = tp.program_id
        WHERE tp.status IN ('active', 'review_due')
        GROUP BY tp.program_id LIMIT 1`,
    ))[0];
    // Episode + frozen program state are ONE transaction: a crash between them
    // would leave a suspension whose program position was never recorded.
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        'INSERT INTO suspension_episode (started_at_ms, ended_at_ms, reason, frozen_macro_index) VALUES (?, NULL, ?, ?)',
        [atMs, reason, frozen],
      );
      if (activeProgram !== undefined) {
        const episodeId = rowsOf<{ id: number }>(
          d.executeSync('SELECT last_insert_rowid() AS id'),
        )[0]!.id;
        d.executeSync(
          'INSERT INTO suspension_episode_program (episode_id, program_id, frozen_sequence_index) VALUES (?, ?, ?)',
          [episodeId, activeProgram.program_id, activeProgram.seq],
        );
      }
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      throw e;
    }
    get().refreshSuspension();
    return frozen;
  },

  endSuspension: (atMs) => {
    const d = getDb();
    const open = openSuspension(d);
    if (open === null) return;
    // Same transactional shape as beginSuspension above, and it RETHROWS for the
    // same reason: resume is an athlete-owned control in a flow whose whole
    // point is athlete ownership in BOTH directions, so a database failure has
    // to reach the press handler that can say so. An unguarded executeSync here
    // escaped the handler and the athlete saw the suspension card unchanged with
    // no explanation.
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        'UPDATE suspension_episode SET ended_at_ms = ? WHERE episode_id = ?',
        [atMs, open.episode_id],
      );
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      throw e;
    }
    get().refreshSuspension();
  },

  refreshSuspension: () => {
    set({ suspension: get().activeSuspension() });
  },

  activeSuspension: () => {
    const d = getDb();
    return rowsOf<SuspensionEpisode>(d.executeSync(
      'SELECT episode_id, started_at_ms, ended_at_ms, reason, frozen_macro_index FROM suspension_episode WHERE ended_at_ms IS NULL LIMIT 1',
    ))[0] ?? null;
  },

  attestEdge: (prerequisiteMovementId, movementId) => {
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        'INSERT INTO movement_capability_attestation (prerequisite_movement_id, movement_id, attested_at_ms) VALUES (?, ?, ?) ON CONFLICT(prerequisite_movement_id, movement_id) DO UPDATE SET attested_at_ms = excluded.attested_at_ms',
        [prerequisiteMovementId, movementId, Date.now()],
      );
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    set((state) => ({ movementAvailabilityRevision: state.movementAvailabilityRevision + 1 }));
  },

  revokeAttestation: (prerequisiteMovementId, movementId) => {
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        'DELETE FROM movement_capability_attestation WHERE prerequisite_movement_id = ? AND movement_id = ?',
        [prerequisiteMovementId, movementId],
      );
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    set((state) => ({ movementAvailabilityRevision: state.movementAvailabilityRevision + 1 }));
  },

  confirmMovementPriorExperience: (movementId, context) => {
    const verdict = get().getMovementAvailabilityVerdicts(context)
      .find((candidate) => candidate.movementId === movementId);
    if (!priorExperienceWouldClear(verdict)) {
      set({ error: 'Prior experience cannot clear every current access requirement for this movement.' });
      return false;
    }
    const d = getDb();
    const now = Date.now();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO movement_prior_experience
           (movement_id, confirmed_at_ms, revoked_at_ms, basis)
         VALUES (?, ?, NULL, 'local_user_confirmation')
         ON CONFLICT(movement_id) DO UPDATE SET
           confirmed_at_ms = excluded.confirmed_at_ms,
           revoked_at_ms = NULL,
           basis = 'local_user_confirmation'`,
        [movementId, now],
      );
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial declaration */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    const active = [...new Set([...get().activePriorExperienceMovementIds, movementId])]
      .sort((a, b) => a - b);
    set((state) => ({
      activePriorExperienceMovementIds: active,
      movementAvailabilityRevision: state.movementAvailabilityRevision + 1,
      error: null,
    }));
    return true;
  },

  revokeMovementPriorExperience: (movementId) => {
    if (!get().activePriorExperienceMovementIds.includes(movementId)) return false;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `UPDATE movement_prior_experience
         SET revoked_at_ms = MAX(confirmed_at_ms, ?)
         WHERE movement_id = ? AND revoked_at_ms IS NULL`,
        [Date.now(), movementId],
      );
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial revocation */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    set((state) => ({
      activePriorExperienceMovementIds: state.activePriorExperienceMovementIds
        .filter((id) => id !== movementId),
      movementAvailabilityRevision: state.movementAvailabilityRevision + 1,
      error: null,
    }));
    return true;
  },

  previewPriorExperienceDeclarations: (draft) => {
    if (get().status !== 'ready') return { anchors: [], basicMovementIds: [] };
    const { movements, niggles, activePriorExperienceMovementIds } = get();
    return priorExperienceDeclarationOptions(movements, capabilityMovementAvailability(
      getDb(), movements, draft, 'weight_room',
      new Set(activePriorExperienceMovementIds), safetyExcludedMovementIdsFor(movements, draft, niggles),
    ));
  },

  // --- Coach Mode (Phase 15): one DB file per athlete ------------------------
  switchAthlete: async (id) => {
    if (get().session !== null) {
      set({ error: 'End the active session before switching athletes.' });
      return false;
    }
    if (id === get().activeAthleteId && get().status === 'ready') {
      set({ error: null });
      return true;
    }
    // Lease from the registry read through the write, the close and the boot hand-off.
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return false;
    }
    athleteContextRevision += 1;
    set({ status: 'booting', error: null, athleteContextRevision });
    try {
      const reg = setActiveAthlete(await loadRegistry(), id);
      if (reg.activeId !== id) {
        set({ status: 'ready', error: 'Unknown athlete.' });
        return false;
      }
      if (!(await saveRegistry(reg))) {
        set({ status: 'ready', error: 'Could not persist the athlete switch — registry write failed.' });
        return false;
      }
      if (db !== null) {
        try { closeKineticsDb(db); } catch { /* reopen path recovers */ }
        db = null;
      }
      set({ ...PER_ATHLETE_RESET, athletes: reg.athletes, activeAthleteId: id });
      get().boot(); // status is 'booting' -> full open/migrate/hydrate path
      return true;
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      releaseLease();
    }
  },

  createAthlete: async (name) => {
    if (get().session !== null) {
      set({ error: 'End the active session before adding athletes.' });
      return false;
    }
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return false;
    }
    athleteContextRevision += 1;
    set({ status: 'booting', error: null, athleteContextRevision });
    try {
      const { reg, entry } = addAthlete(await loadRegistry(), name, Date.now());
      if (!(await saveRegistry(setActiveAthlete(reg, entry.id)))) {
        set({ status: 'ready', error: 'Could not create the athlete — registry write failed.' });
        return false;
      }
      if (db !== null) {
        try { closeKineticsDb(db); } catch { /* reopen path recovers */ }
        db = null;
      }
      set({
        ...PER_ATHLETE_RESET,
        athletes: reg.athletes,
        activeAthleteId: entry.id,
      });
      // Fresh file: migrate() builds the full schema; its athlete_profile
      // row has updated_at_ms = 0, so this athlete lands in onboarding.
      get().boot();
      return true;
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      releaseLease();
    }
  },

  renameAthleteEntry: async (id, name) => {
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return false;
    }
    set({ error: null });
    try {
      const reg = regRenameAthlete(await loadRegistry(), id, name);
      if (!(await saveRegistry(reg))) {
        set({ error: 'Rename not saved — registry write failed.' });
        return false;
      }
      set({ athletes: reg.athletes, error: null });
      return true;
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      releaseLease();
    }
  },

  deleteAthlete: async (id) => {
    // The lease also covers the database file removal after the registry write.
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return false;
    }
    set({ error: null });
    try {
      const { reg, removed } = regRemoveAthlete(await loadRegistry(), id);
      if (removed === null) {
        set({ error: 'The active and default athletes cannot be deleted.' });
        return false;
      }
      if (!(await saveRegistry(reg))) {
        set({ error: 'Delete not saved — registry write failed. The athlete is unchanged.' });
        return false;
      }
      // File removal: an orphaned file is invisible but the UI promised the
      // database is removed — say so honestly when it is not (audit A3).
      let fileGone = true;
      try {
        const { open } = require('@op-engineering/op-sqlite') as typeof import('@op-engineering/op-sqlite');
        open({ name: removed.dbName }).delete();
      } catch { fileGone = false; }
      set({
        athletes: reg.athletes,
        error: fileGone ? null : 'Athlete removed from the list, but their database file could not be deleted. It holds no visible data and can be cleared by reinstalling.',
      });
      deleteAthleteManualPins(id); return fileGone;
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      releaseLease();
    }
  },

  setAdvancedToolsUnlocked: (unlocked) => {
    const releaseLease = tryAcquireDataMutationLease(true);
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return;
    }
    void (async () => {
      try {
        const reg = regSetAdvancedToolsUnlocked(await loadRegistry(), unlocked);
        if (!(await saveRegistry(reg))) {
          set({ error: 'Advanced tools setting not saved — registry write failed.' });
          return;
        }
        set({ advancedToolsUnlocked: unlocked, error: null });
      } finally {
        releaseLease();
      }
    })();
  },

  beginOnboardingDraft: () => ({ athleteId: get().activeAthleteId, contextRevision: athleteContextRevision }),

  refreshFocusAndGoals: () => {
    const d = getDb();
    set({ focus: readAthleteFocus(d), goals: readAthleteGoals(d) });
  },

  saveFocus: (input) => {
    if (get().status !== 'ready') return false;
    const normalized = normalizeFocusSelection(input);
    if (!normalized.ok) {
      set({ error: normalized.message });
      return false;
    }
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      writeAthleteFocus(d, normalized.selection, Date.now());
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ focus: readAthleteFocus(d), error: null });
    return true;
  },

  saveGoal: (draft, existing, movementId) => {
    if (get().status !== 'ready') return false;
    const validated = validateSmartGoal(draft, localToday());
    if (!validated.ok) {
      set({ error: validated.errors[0]?.message ?? 'That goal is not complete yet.' });
      return false;
    }
    if (typeof movementId === 'number' && !get().movements.some((movement) => movement.movement_id === movementId)) {
      set({ error: 'That exercise is not in the library.' });
      return false;
    }
    if (existing === undefined
        && get().goals.filter((goal) => goal.status === 'active').length >= MAX_ACTIVE_GOALS) {
      set({ error: `You can keep up to ${MAX_ACTIVE_GOALS} active goals. Retire one before adding another.` });
      return false;
    }
    const d = getDb();
    const nowMs = Date.now();
    const currentSport = readSportProfile(d);
    const goalToSave = existing === undefined
      && validated.goal.requestedDeadline === null
      && currentSport?.competitionDate != null
      && currentSport.competitionDate >= localToday()
      ? { ...validated.goal, requestedDeadline: currentSport.competitionDate }
      : validated.goal;
    let applied = true;
    d.executeSync('BEGIN');
    try {
      const goalId = existing?.goalId ?? `goal-${nowMs}-${Math.floor(Math.random() * 1e9).toString(36)}`;
      if (existing === undefined) {
        insertAthleteGoal(d, goalId, goalToSave, nowMs);
      } else {
        applied = reviseAthleteGoal(d, existing.goalId, existing.expectedRevision, goalToSave, nowMs);
      }
      // The exercise link is saved with the goal or not at all.
      if (applied && movementId !== undefined) setGoalMovementLink(d, goalId, movementId, nowMs);
      if (applied && goalToSave.requestedDeadline !== null) {
        const shouldSyncCanonical =
          existing !== undefined
          || (currentSport !== null && currentSport.competitionDate === null);
        if (shouldSyncCanonical) {
          syncCanonicalCompetitionDate(d, goalToSave.requestedDeadline, {
            syncSport: true,
            syncGoals: true,
            syncProgram: true,
            nowMs,
          });
        }
      }
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ goals: readAthleteGoals(d), error: applied ? null : 'This goal changed since you opened it. Review it and try again.' });
    get().refreshSport();
    get().refreshProgram();
    get().refreshBlock();
    return applied;
  },

  refreshSport: () => {
    const d = getDb();
    const sport = readSportProfile(d);
    set({
      sport,
      sportWorkload: resolveSportWorkload({ scheduled: readScheduledSportSessions(d, localToday()), profile: sport }),
      goalMovements: Object.fromEntries(readGoalMovementLinks(d)),
    });
  },

  saveSport: (draft) => {
    if (get().status !== 'ready') return false;
    let profile: SportProfile | null = null;
    if (draft !== null) {
      const validated = validateSportProfile(draft, localToday());
      if (!validated.ok) {
        set({ error: validated.errors[0]?.message ?? 'That sport answer is not complete yet.' });
        return false;
      }
      profile = validated.profile;
    }
    const d = getDb();
    const nowMs = Date.now();
    d.executeSync('BEGIN');
    try {
      const prevSport = readSportProfile(d);
      if (profile === null) {
        clearSportProfile(d);
        syncCanonicalCompetitionDate(d, null, {
          syncSport: false,
          syncGoals: false,
          syncProgram: true,
          nowMs,
        });
      } else {
        writeSportProfile(d, profile, nowMs);
        if (profile.competitionDate !== null) {
          syncCanonicalCompetitionDate(d, profile.competitionDate, {
            syncSport: false,
            syncGoals: true,
            syncProgram: true,
            nowMs,
          });
        } else if (prevSport?.competitionDate != null) {
          syncCanonicalCompetitionDate(d, null, {
            syncSport: false,
            syncGoals: false,
            syncProgram: true,
            nowMs,
          });
        }
      }
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ goals: readAthleteGoals(d), error: null });
    get().refreshSport();
    get().refreshProgram();
    get().refreshBlock();
    return true;
  },

  setGoalMovement: (goalId, movementId) => {
    if (get().status !== 'ready') return false;
    if (!get().goals.some((goal) => goal.goalId === goalId)) {
      set({ error: 'That goal no longer exists.' });
      return false;
    }
    if (movementId !== null && !get().movements.some((movement) => movement.movement_id === movementId)) {
      set({ error: 'That exercise is not in the library.' });
      return false;
    }
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      setGoalMovementLink(d, goalId, movementId, Date.now());
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ error: null });
    get().refreshSport();
    return true;
  },

  setGoalStatus: (goalId, status) => {
    if (get().status !== 'ready') return false;
    const d = getDb();
    let applied = false;
    d.executeSync('BEGIN');
    try {
      applied = setAthleteGoalStatus(d, goalId, status, Date.now());
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ goals: readAthleteGoals(d) });
    return applied;
  },

  recordGoalObservation: (goalId, observedOn, value) => {
    if (get().status !== 'ready') return false;
    // Only a real, finite measurement on a real date that is not in the future.
    // The date is typed by hand, so an impossible one (30 February) is ordinary
    // input: it gets the same plain message, not the database's own error.
    const realDate = (() => { try { isoUtcMs(observedOn); return true; } catch { return false; } })();
    if (!Number.isFinite(value) || value < 0 || value > 100_000
        || !realDate || observedOn > localToday()) {
      set({ error: 'Enter the measurement and the date it was taken (today or earlier).' });
      return false;
    }
    const d = getDb();
    const nowMs = Date.now();
    let applied = false;
    d.executeSync('BEGIN');
    try {
      applied = insertGoalObservation(d, {
        observationId: `obs-${nowMs}-${Math.floor(Math.random() * 1e9).toString(36)}`,
        goalId, observedOn, value, nowMs,
      });
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ goals: readAthleteGoals(d), error: applied ? null : get().error });
    return applied;
  },

  removeGoalObservation: (observationId) => {
    if (get().status !== 'ready') return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      deleteGoalObservation(d, observationId);
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing partial is kept */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    set({ goals: readAthleteGoals(d) });
  },

  completeOnboarding: (patch, athleteName, loadPreference, loadPreferenceExplicit, extras) => {
    if (get().status !== 'ready') {
      set({ error: 'Wait for the athlete to finish opening, then save their profile again.' });
      return;
    }
    // The draft is bound to the athlete and store context it was started for.
    // An athlete switch, a restore or any other context change while the
    // interview was open invalidates it: the answers belong to someone else's
    // setup and must not be written into the database that is open NOW.
    const binding = extras?.binding;
    if (binding !== undefined && (binding.athleteId !== get().activeAthleteId
        || binding.contextRevision !== athleteContextRevision
        || dbAthleteId !== binding.athleteId)) {
      set({ error: ONBOARDING_STALE_MESSAGE });
      return;
    }
    // Focus and goal are validated BEFORE anything is written, so an invalid
    // answer cannot leave a completed profile with half its interview saved.
    let focusSelection: FocusSelection | null = null;
    if (extras?.focus !== undefined) {
      const normalizedFocus = normalizeFocusSelection(extras.focus);
      if (!normalizedFocus.ok) {
        set({ error: normalizedFocus.message });
        return;
      }
      focusSelection = normalizedFocus.selection;
    }
    const goalDraft = extras?.goal ?? null;
    const validatedGoal = goalDraft === null ? null : validateSmartGoal(goalDraft, localToday());
    if (validatedGoal !== null && !validatedGoal.ok) {
      set({ error: validatedGoal.errors[0]?.message ?? 'That goal is not complete yet.' });
      return;
    }
    if (validatedGoal !== null
        && get().goals.filter((goal) => goal.status === 'active').length >= MAX_ACTIVE_GOALS) {
      set({ error: `You can keep up to ${MAX_ACTIVE_GOALS} active goals. Retire one before adding another.` });
      return;
    }
    const goalMovementId = validatedGoal !== null && typeof extras?.goalMovementId === 'number'
      ? extras.goalMovementId
      : null;
    if (goalMovementId !== null && !get().movements.some((movement) => movement.movement_id === goalMovementId)) {
      set({ error: 'That exercise is not in the library.' });
      return;
    }
    const onboardingMaxes = extras?.oneRepMaxes ?? [];
    if (onboardingMaxes.some((max) => !Number.isFinite(max.kg)
        || !get().movements.some((movement) => movement.movement_id === max.movementId))) {
      set({ error: 'A one-rep max is not for a lift in the library.' });
      return;
    }
    let sportProfile: SportProfile | null = null;
    if (extras?.sport !== undefined && extras.sport !== null) {
      const validatedSport = validateSportProfile(extras.sport, localToday());
      if (!validatedSport.ok) {
        set({ error: validatedSport.errors[0]?.message ?? 'That sport answer is not complete yet.' });
        return;
      }
      sportProfile = validatedSport.profile;
    }
    // ONE atomic save: profile fields + load preference commit in a SINGLE
    // SQLite transaction — no committed state may contain a completed
    // onboarding profile with the wrong tier default (WO §5). The stamp on
    // updated_at_ms is what marks this athlete onboarded on every future
    // boot, so it must land in the same commit.
    const merged: UserProfile = { ...get().profile, ...patch };
    merged.weekly_frequency = Math.round(clamp(merged.weekly_frequency, 1, 7));
    merged.max_sessions_per_day = Math.round(clamp(merged.max_sessions_per_day, 1, 3));
    merged.session_duration_cap_min = Math.round(clamp(merged.session_duration_cap_min, 15, 240));
    merged.base_rpe_cap = clamp(Math.round(merged.base_rpe_cap * 2) / 2, 5, 10);
    const owned = new Set(merged.equipment_inventory);
    merged.equipment_inventory = EQUIPMENT_ITEMS.filter((i) => owned.has(i));
    // Beginner is never asked: force auto. Non-beginner uses the athlete's
    // wizard choice, falling back to the tier default when absent.
    const pref: LoadPreference = merged.training_age === 'beginner'
      ? 'auto'
      : loadPreference ?? defaultLoadPreference(merged.training_age);
    const prefExplicit = merged.training_age !== 'beginner'
      && loadPreference !== undefined
      && (loadPreferenceExplicit ?? true);
    // R4: onboarding is a public store action and previously wrote the
    // preference row without the active-session guard that every other writer
    // enforces. It shares the ONE policy decision here and fails closed BEFORE
    // opening the transaction, so neither in-memory state nor SQLite changes.
    const prefRefusal = loadPreferenceWriteRefusal({
      sessionActive: get().session !== null,
      trainingAge: merged.training_age,
      preference: pref,
    });
    if (prefRefusal !== null) {
      if (prefRefusal !== '') set({ error: prefRefusal });
      return;
    }
    const d = getDb();
    const declaredInOnboarding: number[] = [];
    d.executeSync('BEGIN');
    try {
      persistProfileFields(d, merged);
      persistLoadPreferenceRow(d, pref, prefExplicit);
      // Same transaction as the profile: the interview is saved whole or not at all.
      const savedAtMs = Date.now();
      if (focusSelection !== null) writeAthleteFocus(d, focusSelection, savedAtMs);
      if (sportProfile !== null) writeSportProfile(d, sportProfile, savedAtMs);
      for (const max of onboardingMaxes) persistOneRepMaxRow(d, max.movementId, max.kg, savedAtMs);
      if (validatedGoal !== null && validatedGoal.ok) {
        const goalId = `goal-${savedAtMs}-${Math.floor(Math.random() * 1e9).toString(36)}`;
        insertAthleteGoal(d, goalId, validatedGoal.goal, savedAtMs);
        if (goalMovementId !== null) setGoalMovementLink(d, goalId, goalMovementId, savedAtMs);
      }
      // #217: the athlete's own "trained before" answers, written as the
      // Library's chip writes them, and only where that chip could for the
      // profile just saved. Training age alone adds none.
      const requestedDeclarations = new Set(extras?.priorExperienceMovementIds ?? []);
      if (requestedDeclarations.size > 0) {
        const { movements, niggles, activePriorExperienceMovementIds } = get();
        const verdicts = capabilityMovementAvailability(
          d, movements, merged, 'weight_room',
          new Set(activePriorExperienceMovementIds), safetyExcludedMovementIdsFor(movements, merged, niggles),
        );
        for (const verdict of verdicts) {
          if (!requestedDeclarations.has(verdict.movementId) || !priorExperienceWouldClear(verdict)) continue;
          d.executeSync(
            `INSERT INTO movement_prior_experience
               (movement_id, confirmed_at_ms, revoked_at_ms, basis)
             VALUES (?, ?, NULL, 'local_user_confirmation')
             ON CONFLICT(movement_id) DO UPDATE SET
               confirmed_at_ms = excluded.confirmed_at_ms,
               revoked_at_ms = NULL,
               basis = 'local_user_confirmation'`,
            [verdict.movementId, savedAtMs],
          );
          declaredInOnboarding.push(verdict.movementId);
        }
      }
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    set({
      profile: merged,
      loadPreference: pref,
      loadPreferenceExplicit: prefExplicit,
      onboarded: true,
      focus: readAthleteFocus(d),
      goals: readAthleteGoals(d),
      ...(onboardingMaxes.length > 0 ? { oneRepMaxes: readOneRepMaxes(d) } : {}),
    });
    if (declaredInOnboarding.length > 0) {
      set((state) => ({
        activePriorExperienceMovementIds: [...new Set([...state.activePriorExperienceMovementIds, ...declaredInOnboarding])]
          .sort((a, b) => a - b),
        movementAvailabilityRevision: state.movementAvailabilityRevision + 1,
      }));
    }
    get().refreshSport();
    if (get().prescription !== null) get().computePrescription([]);
    // Exclusive: no switch, create, delete or other rename can interleave with
    // this registry read-modify-write, so the name lands on the athlete who
    // just finished onboarding and the stale snapshot cannot reset activeId.
    const releaseNameLease = tryAcquireDataMutationLease(true);
    if (releaseNameLease === null) {
      set({ error: `Athlete name not saved — ${mutationRefusalMessage()} You can rename them in the ATHLETE tab.` });
      return;
    }
    // Captured BEFORE the first await: the athlete who completed onboarding.
    const onboardedAthleteId = get().activeAthleteId;
    void (async () => {
      try {
        const reg = regRenameAthlete(await loadRegistry(), onboardedAthleteId, athleteName);
        if (!(await saveRegistry(reg))) {
          set({ error: 'Athlete name not saved — registry write failed. You can rename them in the ATHLETE tab.' });
          return;
        }
        set({ athletes: reg.athletes });
      } finally {
        releaseNameLease();
      }
    })();
  },

  previewTrainingProgram: (input) => {
    if (get().session !== null) {
      throw new Error('End the active session before previewing program changes.');
    }
    const { movements, vector, niggles } = get(); const profile = input.draftProfileOverride ?? get().profile;
    if (!(['LINEAR', 'WAVE', 'STEP', 'APRE'] as readonly string[]).includes(input.schemaType)) {
      throw new Error('Choose a training method.');
    }
    // A finished program is no longer the plan: a new one takes today's goal and
    // starts today, which is also what saving it does.
    const activeProgram = get().program?.status === 'review_due' ? null : get().program;
    const planningProfile = activeProgram === null ? profile
      : { ...profile, objective: activeProgram.objective };
    const startDate = localToday();
    const d = getDb();
    const horizonAnchorDate = activeProgram === null
      ? startDate
      : (rowsOf<{ c: number }>(d.executeSync(
          'SELECT COUNT(*) AS c FROM training_program_meet_countdown WHERE program_id = ?',
          [activeProgram.programId],
        ))[0]?.c ?? 0) > 0
        ? activeProgram.startDate
        : programHorizonAnchor(activeProgram.plannedEndDate, activeProgram.plannedBlockCount);
    const sport = input.draftSportOverride !== undefined ? (input.draftSportOverride === null ? null : (() => { const v = validateSportProfile(input.draftSportOverride, startDate); return v.ok ? v.profile : null; })()) : readSportProfile(d);
    const previewCompetitionDate = input.horizon.kind === 'date' && sport !== null
      ? input.horizon.requestedReviewDate
      : null;
    const routineByDayKey = readRoutineAssignmentMap(d, input.routineAssignments ?? []);
    let shape = trainingProgramShape(planningProfile, input, horizonAnchorDate, previewCompetitionDate, routineByDayKey);
    const byId = new Map(movements.map((movement) => [movement.movement_id, movement]));
    const safetyExcluded = safetyExcludedMovementIdsFor(movements, profile, niggles);
    const priorExperience = (() => { const base = new Set(get().activePriorExperienceMovementIds); if (!input.draftPriorExperienceMovementIds?.length) return base; const req = new Set(input.draftPriorExperienceMovementIds); for (const v of capabilityMovementAvailability(d, movements, profile, 'weight_room', base, safetyExcluded)) { if (req.has(v.movementId) && priorExperienceWouldClear(v)) base.add(v.movementId); } return base; })();
    const capabilityAvailableWeightRoom = capabilityAvailableMovementIds(
      d, movements, profile, 'weight_room', priorExperience, safetyExcluded,
    );
    const capabilityAvailableSport = capabilityAvailableMovementIds(
      d, movements, profile, 'sport_conditioning', priorExperience, safetyExcluded,
    );
    const preferenceProblem = (preference: TrainingProgramMovementPreference): string | null => {
      const movement = byId.get(preference.movementId);
      const day = shape.days.find((candidate) => candidate.dayIndex === preference.dayIndex);
      const accessContext = day === undefined
        ? 'weight_room'
        : accessContextForBlockFocus(day.focus as BlockFocus);
      const capabilityAvailable = accessContext === 'sport_conditioning'
        ? capabilityAvailableSport
        : capabilityAvailableWeightRoom;
      if (movement === undefined || movement.pattern !== preference.pattern) {
        return 'A preferred movement does not match that slot.';
      }
      // Review (PR 194): a choice the generator would drop from this day is
      // refused here rather than replaced silently in the generated week.
      if (day !== undefined && !movementFitsFocusDay(movement, day.focus as BlockFocus)) {
        return 'A preferred movement does not belong on that day.';
      }
      if (!permittedForProfile(movement, profile, accessContext) || !capabilityAvailable.has(movement.movement_id)) {
        return 'A preferred movement is teaching-only for this athlete.';
      }
      return null;
    };
    if (input.keepPlaceablePreferencesOnly === true) {
      // A saved preference can stop passing a gate after it was chosen (a new
      // day rule, a profile change, a new safety exclusion). Continuation's
      // generator falls back for it; the preview leaves out the same ones so
      // it shows that week instead of throwing.
      const placeable = shape.movementPreferences.filter((preference) => preferenceProblem(preference) === null);
      if (placeable.length !== shape.movementPreferences.length) {
        shape = trainingProgramShape(planningProfile, { ...input, movementPreferences: placeable }, horizonAnchorDate, previewCompetitionDate, routineByDayKey);
      }
    }
    for (const preference of shape.movementPreferences) {
      const problem = preferenceProblem(preference);
      if (problem !== null) throw new Error(problem);
    }
    const chainInputs = chainPlanningInputs(d);
    // OW-001: the athlete's own declarations, read once and threaded in.
    const declaredIntents = readMovementLoadIntents(d);
    const powerNames = powerPreferredMovementNames(d);
    const genMovements: GeneratorMovement[] = movements.map((m) => ({
      movement_id: m.movement_id, name: m.name, pattern: m.pattern as MovementPattern,
      is_compound: m.is_compound, required: m.required, difficulty: m.difficulty,
      beginner_ok: m.beginnerOk, sportTracking: m.sportTracking,
      capability_available_weight_room: capabilityAvailableWeightRoom.has(m.movement_id),
      capability_available_sport_conditioning: capabilityAvailableSport.has(m.movement_id),
      // Store-side null <-> generator-side "absent": GeneratorMovement's optional
      // fields all use undefined as their absent signal (see blockGenerator).
      scope: m.scope ?? undefined,
      // L1(a) 2026-08-29: the implement PLANNED for the slot, never dropdown
      // order. Ambiguous movements stay undeclared and fail closed to loaded.
      plannedImplement: plannedImplementFor(m, declaredIntents, profile.equipment_inventory),
      // #228 (Option B): domain membership only, read by main-lift spacing so
      // an undeclared movement that could be bodyweight is not counted loaded.
      bodyweightSupported: m.supportedPrefixes.includes('Bodyweight'),
      // L2(b): chain membership and the chain's own bar, as typed inputs.
      progressionGroup: chainInputs.get(m.movement_id)?.group,
      chainAdvancementReps: chainInputs.get(m.movement_id)?.bar,
      // Session-time contract: a time-based slot is frozen from its own policy.
      timePolicy: m.loggingMode === 'time' && m.timePolicy !== null ? m.timePolicy : undefined,
    }));
    // Program-owned macro position (AUD-GP-2): when a program exists, the
    // preview shows the NEXT program block at starting + (sequence-1) mod 8 —
    // the identical derivation committed generation uses. Only a brand-new
    // program (no program row yet) anchors to the athlete's global position.
    const baseMacroBlockIndex = activeProgram !== null
      ? programMacroIndex(activeProgram.startingMacroBlockIndex, activeProgram.currentSequenceIndex + 1)
      // R3 (REVIEW_BOUNDARY, ratified 2026-08-22): the selected date sets the
      // review horizon and block COUNT only. It confers no peak authority, so a
      // dated program takes the athlete's rotation position exactly as an
      // undated one does. Dedicated competition preparation is deferred.
      : nextMacroPosition(d).macroBlockIndex;
    const effectiveCompetitionDate = input.horizon.kind === 'date' && sport !== null
      ? (shape.requestedReviewDate ?? sport.competitionDate)
      : null;
    const compDays = competitionCountdownDaysAway(horizonAnchorDate, effectiveCompetitionDate);
    const totalCountdownBlocks = effectiveCompetitionDate !== null && compDays !== null
      ? resolveCompetitionCountdownHorizon(horizonAnchorDate, effectiveCompetitionDate).plannedBlockCount
      : null;
    const macroBlockIndex = totalCountdownBlocks !== null
      ? countdownMacroBlockIndex(activeProgram !== null ? activeProgram.currentSequenceIndex + 1 : 1, totalCountdownBlocks)
      : baseMacroBlockIndex;
    const effectiveProfile = {
      ...planningProfile,
      weekly_frequency: shape.days.length,
      ...(input.sessionDurationCapMin === undefined ? {} : {
        session_duration_cap_min: Math.round(clamp(input.sessionDurationCapMin, 15, 240)),
      }),
      ...(input.baseRpeCap === undefined ? {} : {
        base_rpe_cap: clamp(input.baseRpeCap, 5.0, 10.0),
      }),
    };
    const rawPreviewEmphasis = (input.draftFocusOverride !== undefined || input.draftSportOverride !== undefined || input.draftGoalMovementOverride !== undefined) ? buildProgramEmphasis({ focus: (() => { if (input.draftFocusOverride === undefined) return readAthleteFocus(d); if (input.draftFocusOverride === null) return null; const n = normalizeFocusSelection(input.draftFocusOverride); return n.ok ? n.selection : null; })(), sport, workload: resolveSportWorkload({ scheduled: readScheduledSportSessions(d, startDate), profile: sport }), goalMovements: input.draftGoalMovementOverride !== undefined ? (input.draftGoalMovementOverride ? [input.draftGoalMovementOverride] : []) : (() => { const links = readGoalMovementLinks(d); return readAthleteGoals(d).filter((g) => g.status === 'active' && links.has(g.goalId)).map((g) => ({ movementId: links.get(g.goalId)!, goalLabel: g.goal.specificOutcome })); })(), roles: readMovementMuscleRoles(d) }) : programEmphasisFor(d, startDate);
    const previewEmphasis = rawPreviewEmphasis !== null && rawPreviewEmphasis.sport !== null
      ? {
          ...rawPreviewEmphasis,
          sport: { ...rawPreviewEmphasis.sport, competitionDate: effectiveCompetitionDate },
        }
      : rawPreviewEmphasis;
    const longitudinalControl = readLongitudinalControlContext(d, {
      profile: effectiveProfile,
      movements,
      macroBlockIndex,
      introductoryWeek1: activeProgram === null || activeProgram.currentSequenceIndex === 0,
      ...(input.includeCompletedBlockId !== undefined
        ? { includeCompletedBlockId: input.includeCompletedBlockId }
        : {}),
    });
    const plan = generateBlock({
      profile: effectiveProfile, movements: genMovements, startDate,
      schemaType: input.schemaType, macroBlockIndex,
      scheduleMode: shape.scheduleMode,
      programDays: shape.programDays,
      longitudinalControl,
      powerPreferredMovementNames: powerNames,
      ...(previewEmphasis === null ? {} : { emphasis: previewEmphasis }),
      competitionDate: effectiveCompetitionDate,
      sportId: sport?.sportId ?? null,
    });
    const support = supportDecision(plan.sessions.flatMap((day) => day.slots.map((slot) => slot.movement_id)));
    if (support.status !== 'available') throw new Error(supportMessage(support));
    return {
      objective: planningProfile.objective, startDate, requestedReviewDate: shape.requestedReviewDate,
      plannedEndDate: shape.plannedEndDate, plannedBlockCount: shape.plannedBlockCount,
      schemaType: input.schemaType,
      scheduleMode: shape.scheduleMode,
      days: shape.days,
      slotOverrides: shape.slotOverrides,
      routineAssignments: shape.routineAssignments,
      ...(longitudinalControl.patternMrvSets !== undefined
        ? { patternMrvSets: longitudinalControl.patternMrvSets }
        : {}),
      countdownApplied: totalCountdownBlocks !== null,
      plan,
    };
  },

  createTrainingProgram: (input) => {
    if (get().session !== null) {
      set({ error: 'End the active session before creating a program.' });
      return false;
    }
    // Owner ruling, 2026-12-27: a finished program does not stand in the way.
    // It is archived in the transaction that saves the new one.
    const previous = get().program;
    if (get().block !== null || (previous !== null && previous.status !== 'review_due')) {
      set({ error: CURRENT_PLAN_ERROR });
      return false;
    }
    // W1-4: a session length chosen on the Build screen becomes the
    // profile's, so the block, the profile and every later block agree.
    // Review (PR 194): it is written inside the block-creation transaction,
    // not committed ahead of it, so creation either saves both or neither.
    const priorCapMin = get().profile.session_duration_cap_min;
    const chosenCapMin = input.sessionDurationCapMin === undefined ? null
      : Math.round(clamp(input.sessionDurationCapMin, 15, 240));
    const capChanges = chosenCapMin !== null && chosenCapMin !== priorCapMin;
    const priorRpeCap = get().profile.base_rpe_cap;
    const chosenRpeCap = input.baseRpeCap === undefined ? null
      : clamp(input.baseRpeCap, 5.0, 10.0);
    const rpeCapChanges = chosenRpeCap !== null && chosenRpeCap !== priorRpeCap;
    try {
      const preview = get().previewTrainingProgram(input);
      const routineByDayKey = readRoutineAssignmentMap(getDb(), input.routineAssignments ?? []);
      const creationCompDate = input.horizon.kind === 'date' && get().sport !== null
        ? (preview.requestedReviewDate ?? get().sport?.competitionDate ?? null)
        : null;
      const shape = trainingProgramShape(get().profile, input, preview.startDate, creationCompDate, routineByDayKey);
      pendingProgramCreation = {
        input, preview, programDays: shape.programDays,
        scheduleMode: shape.scheduleMode,
        slotOverrides: shape.slotOverrides,
        routineAssignments: shape.routineAssignments,
        sessionDurationCapMin: capChanges ? chosenCapMin : null,
        baseRpeCap: rpeCapChanges ? chosenRpeCap : null,
        committed: false,
      };
      set({ error: null });
      get().generateNewBlock(input.schemaType);
      // A refused save may have found a block that the screen missed.
      if (!pendingProgramCreation.committed) resyncRefusedPlan(get().error === CURRENT_PLAN_ERROR);
      return pendingProgramCreation?.committed ?? false;
    } catch (e) {
      // Keep a persistent read error in the store without undoing save success.
      set({ error: e instanceof Error ? e.message : String(e) });
      return pendingProgramCreation?.committed ?? false;
    } finally {
      pendingProgramCreation = null;
    }
  },

  rolloverDay: () => {
    if (get().status !== 'ready') return;
    const today = localToday();
    if (today === get().today) return;
    syncDay(today);
    get().computePrescription([], today);
  },

  generateNewBlock: (schemaType = 'LINEAR') => {
    const { profile: storedProfile, movements, status, vector } = get();
    const visibleBlockId = get().block?.blockId ?? null;
    const pendingFrequency = pendingProgramCreation?.preview.days.length
      ?? pendingProgramContinuation?.weeklyFrequency;
    const pendingObjective = pendingProgramCreation?.preview.objective
      ?? pendingProgramContinuation?.objective;
    const pendingCapMin = pendingProgramCreation?.sessionDurationCapMin ?? undefined;
    const pendingBaseRpeCap = pendingProgramCreation?.baseRpeCap ?? undefined;
    const profile = pendingFrequency === undefined && pendingObjective === undefined
      && pendingCapMin === undefined && pendingBaseRpeCap === undefined ? storedProfile
      : {
        ...storedProfile,
        weekly_frequency: pendingFrequency ?? storedProfile.weekly_frequency,
        objective: pendingObjective ?? storedProfile.objective,
        session_duration_cap_min: pendingCapMin ?? storedProfile.session_duration_cap_min,
        base_rpe_cap: pendingBaseRpeCap ?? storedProfile.base_rpe_cap,
      };
    if (status !== 'ready') return;
    // Audit A2: regenerating mid-session archives the plan the live session
    // was built from — APRE completion would then read the WRONG plan.
    if (get().session !== null) {
      set({ error: 'End the active session before generating a new block.' });
      return;
    }
    const reviewRequired = 'Review and confirm the next program block before starting it.';
    if (get().program?.status === 'active' && pendingProgramContinuation === null && pendingProgramCreation === null) {
      set({ error: reviewRequired });
      return;
    }
    const d = getDb();
    const sportForMeet = readSportProfile(d);
    const meetAnchorDate = pendingProgramCreation !== null
      ? pendingProgramCreation.preview.startDate
      : (pendingProgramContinuation !== null ? (get().program?.startDate ?? localToday()) : localToday());
    const meetSeqIdx = pendingProgramContinuation !== null ? pendingProgramContinuation.sequenceIndex : 1;
    const effectiveMeetDate = pendingProgramCreation !== null
      ? (pendingProgramCreation.input.horizon.kind === 'date' && sportForMeet !== null
          ? (pendingProgramCreation.preview.requestedReviewDate ?? sportForMeet.competitionDate)
          : null)
      : pendingProgramContinuation !== null
        ? pendingProgramContinuation.countdownDate
        : (sportForMeet?.competitionDate ?? null);
    const meetCompDays = competitionCountdownDaysAway(meetAnchorDate, effectiveMeetDate);
    const meetCountdown = effectiveMeetDate !== null && meetCompDays !== null
      ? (() => {
          const totalBlocks = resolveCompetitionCountdownHorizon(meetAnchorDate, effectiveMeetDate).plannedBlockCount;
          const blockNumber = clamp(meetSeqIdx, 1, totalBlocks);
          return { competitionDate: effectiveMeetDate, blockNumber, totalBlocks };
        })()
      : null;
    // Macro continuation: STANDALONE blocks advance through the athlete's
    // GLOBAL 32-week cycle from wherever the last generated block sat. A
    // guided-program continuation OWNS its macro position (AUD-GP-2): block N
    // sits at starting_macro_block_index + (N-1) mod 8 — the SAME derivation
    // the preview used, never the global counter.
    const baseMacroBlockIndex = pendingProgramContinuation !== null
      ? programMacroIndex(pendingProgramContinuation.startingMacroBlockIndex, pendingProgramContinuation.sequenceIndex)
      : nextMacroPosition(d).macroBlockIndex; // R3: no date-derived peak anchor
    const macroBlockIndex = meetCountdown !== null
      ? countdownMacroBlockIndex(meetCountdown.blockNumber, meetCountdown.totalBlocks)
      : baseMacroBlockIndex;
    // The generator is pure; everything stateful happens in ONE transaction
    // below so a mid-write crash leaves the previous block fully active.
    const declaredIntents = readMovementLoadIntents(d);
    const { plan, suspensionBeforeGeneration, blockEmphasisInput } = generateBlockFromStoredState({
      d, profile, movements, niggles: get().niggles,
      priorExperience: new Set(get().activePriorExperienceMovementIds),
      today: localToday(), startDate: localToday(), schemaType, macroBlockIndex,
      scheduleMode: pendingProgramCreation?.scheduleMode ?? pendingProgramContinuation?.scheduleMode ?? 'relative_day_index',
      programDays: pendingProgramCreation?.programDays ?? pendingProgramContinuation?.programDays,
      introductoryWeek1: pendingProgramCreation !== null
        || (pendingProgramContinuation !== null && pendingProgramContinuation.sequenceIndex === 1),
      competitionDateOverride: effectiveMeetDate,
      ...(pendingProgramContinuation !== null
        ? { includeCompletedBlockId: pendingProgramContinuation.outgoingBlockId }
        : {}),
    });
    // Session-time contract: a block whose sessions cannot fit preparation,
    // rest and changeovers inside the session limit is not committed. The
    // message names the conflict and the feasible options; nothing is dropped
    // or shortened to make it pass.
    if (plan.timeBudget.conflicts.length > 0) {
      set({ error: plan.timeBudget.conflicts.join(' ') });
      return;
    }
    const supportIds = plan.sessions.flatMap((day) => day.slots.map((slot) => slot.movement_id));
    const candidateProgramId = pendingProgramCreation !== null
      ? 'new'
      : pendingProgramContinuation?.programId ?? get().program?.programId ?? 'none';
    const candidateFingerprint = historyContentFingerprint(JSON.stringify({
      startDate: plan.start_date,
      schemaType: plan.schemaType,
      macroBlockIndex: plan.macroBlockIndex,
      sessions: plan.sessions.map((day) => ({
        weekIndex: day.week_index,
        dayIndex: day.day_index,
        focus: day.focus,
        phase: day.phase,
        sessionDate: day.session_date,
        slots: day.slots.map((slot) => ({
          slotIndex: slot.slot_index,
          movementId: slot.movement_id,
          sets: slot.sets,
          reps: slot.reps,
          targetRpe: slot.target_rpe,
          backOff: slot.backOff ?? null,
          appliedPrefixes: slot.applied_prefixes ?? [],
          autopilotDelta: slot.autopilotDelta ?? null,
        })),
      })),
    }));
    const candidateIdentity = `block-candidate:${plan.start_date}:${plan.schemaType}:p${candidateProgramId}:${candidateFingerprint}`;
    if (!get().requireTrainingSupport('block-generate', supportIds, candidateIdentity)) return;
    d.executeSync('BEGIN');
    try {
      if (!get().requireTrainingSupport('block-commit', supportIds, candidateIdentity)) throw new Error(get().error ?? SUPPORT_HELD_MESSAGE);
      let programId: number | null = pendingProgramContinuation?.programId ?? null;
      const programDraft = pendingProgramCreation;
      if (programDraft !== null) {
        // The screen can be stale after a failed refresh. Enforce the same
        // refusal inside the transaction, before archiving a finished program.
        const current = rowsOf<{ busy: number }>(d.executeSync(
          `SELECT EXISTS(SELECT 1 FROM training_block WHERE status = 'active')
               OR EXISTS(SELECT 1 FROM training_program WHERE status = 'active') AS busy`,
        ))[0];
        if (Number(current?.busy) !== 0) throw new Error(CURRENT_PLAN_ERROR);
        archiveFinishedTrainingProgram(d, Date.now());
        // Shared production helper (AUD P2): the Node verifier exercises the
        // SAME function via the compiled core-db build.
        programId = insertTrainingProgram(d, {
          objective: profile.objective,
          startDate: programDraft.preview.startDate,
          horizonKind: programDraft.input.horizon.kind,
          requestedReviewDate: programDraft.preview.requestedReviewDate,
          plannedEndDate: programDraft.preview.plannedEndDate,
          plannedBlockCount: programDraft.preview.plannedBlockCount,
          startingMacroBlockIndex: plan.macroBlockIndex, // R3: rotation, not the date
          schemaType,
          days: programDraft.preview.days.map((day) => ({
            dayIndex: day.dayIndex,
            focus: mapBaseProgramFocus(day.focus),
          })),
          movementPreferences: programDraft.input.movementPreferences ?? [],
          weeklyFrequency: programDraft.preview.days.length,
          now: Date.now(),
        });
        writeProgramAdvancedControl(d, programId, {
          scheduleMode: programDraft.scheduleMode,
          days: programDraft.preview.days,
          slotOverrides: programDraft.slotOverrides,
          routineAssignments: programDraft.routineAssignments,
        });
        // Review (PR 194): the chosen session length is written in the same
        // transaction as the program, so a stop between two commits can no
        // longer leave a changed length with no program.
        if (programDraft.sessionDurationCapMin !== null) {
          d.executeSync(
            'UPDATE athlete_profile SET session_duration_cap_min = ?, updated_at_ms = ? WHERE profile_id = 1',
            [programDraft.sessionDurationCapMin, Date.now()],
          );
        }
        if (programDraft.baseRpeCap !== null) {
          d.executeSync(
            'UPDATE athlete_profile SET base_rpe_cap = ?, updated_at_ms = ? WHERE profile_id = 1',
            [programDraft.baseRpeCap, Date.now()],
          );
        }
        if (programId !== null && programDraft.input.horizon.kind === 'date' && sportForMeet !== null) {
          syncCanonicalCompetitionDate(d, programDraft.preview.requestedReviewDate ?? null, {
            syncSport: true,
            syncGoals: true,
            syncProgram: false,
            nowMs: Date.now(),
          });
        }
      }
      if (pendingProgramContinuation !== null) {
        requireVisibleBlock(d, pendingProgramContinuation.outgoingBlockId, pendingProgramContinuation.programId);
        updateTrainingProgramEndDate(d, pendingProgramContinuation.programId,
          pendingProgramContinuation.plannedEndDate, Date.now());
      } else if (programDraft === null) {
        requireStandaloneBlock(d, visibleBlockId, reviewRequired);
      }
      if (programDraft === null) archiveActiveTrainingBlock(d);
      d.executeSync(
        'INSERT INTO training_block (start_date, objective, created_at_ms) VALUES (?, ?, ?)',
        [plan.start_date, plan.objective, Date.now()],
      );
      const blockId = rowsOf<{ id: number }>(
        d.executeSync('SELECT last_insert_rowid() AS id'),
      )[0]!.id;
      // S6(b): a block generated while an episode is open consumes NO program
      // sequence position, so it takes no slot in training_block_program. That
      // table's UNIQUE(program_id, sequence_index) is the proof this matters —
      // linking a suspension block would claim the very index the athlete is
      // supposed to return to, and the next real continuation would collide
      // with it. The block is still fully attributed through
      // block_suspension_origin, so "trained around the injury" stays legible.
      // Work order 3: freeze what the emphasis was and what it did, in the
      // SAME transaction as the block, so the explanation can never describe
      // a different plan than the one it sits beside. Cleared first, always:
      // a stale record under a reused block id is by definition not this
      // block's, and a block with no emphasis must not appear to have one.
      clearBlockEmphasis(d, blockId);
      if (blockEmphasisInput !== null && plan.emphasis !== undefined) {
        insertBlockEmphasis(d, blockId, blockEmphasisInput, plan.emphasis, Date.now());
      }
      const openAtGeneration = openSuspension(d);
      // The plan was generated under one suspension state; it is committed under
      // the same one or not at all.
      if ((openAtGeneration?.episode_id ?? null) !== (suspensionBeforeGeneration?.episode_id ?? null)) {
        throw new Error('The suspension state changed while the block was being generated. Nothing was saved; generate the block again.');
      }
      if (programId !== null && openAtGeneration === null) {
        linkTrainingBlockProgram(d, blockId, programId, pendingProgramContinuation?.sequenceIndex ?? 1);
      }
      d.executeSync(
        'INSERT INTO block_meta (block_id, macro_block_index, macro_phase, schema_type, peak_shifted) VALUES (?, ?, ?, ?, ?)',
        [blockId, plan.macroBlockIndex, plan.macroPhase, plan.schemaType, plan.peakShifted ? 1 : 0],
      );
      persistBlockMeetCountdown(d, blockId, programId, meetCountdown, openAtGeneration !== null);
      // S6(b): the athlete may keep training while suspended, but this block
      // must not consume the frozen position. Attribute it to the open episode
      // (059) inside the SAME transaction as the block itself, so a crash can
      // never leave an unattributed suspension block behind.
      if (openAtGeneration !== null) {
        d.executeSync(
          'INSERT INTO block_suspension_origin (block_id, episode_id) VALUES (?, ?)',
          [blockId, openAtGeneration.episode_id],
        );
      }
      for (const s of plan.sessions) {
        const baseSessionFocus = mapBaseProgramFocus(s.focus);
        d.executeSync(
          'INSERT INTO planned_session (block_id, week_index, day_index, focus, phase, session_date) VALUES (?, ?, ?, ?, ?, ?)',
          [blockId, s.week_index, s.day_index, baseSessionFocus, s.phase, s.session_date],
        );
        const sessionId = rowsOf<{ id: number }>(
          d.executeSync('SELECT last_insert_rowid() AS id'),
        )[0]!.id;
        if (s.focus !== baseSessionFocus) {
          d.executeSync(
            'INSERT INTO planned_session_focus_ext (planned_session_id, focus) VALUES (?, ?)',
            [sessionId, s.focus],
          );
        }
        insertPlannedSlots(d, sessionId, s.slots, { movements, declaredIntents, profile });
      }
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      reportBlockFailure(e);
      return;
    }
    if (pendingProgramCreation !== null) pendingProgramCreation.committed = true;
    // State follows the commit: the chosen length / effort cap (if any) is the profile's now.
    if (pendingFrequency !== undefined || pendingCapMin !== undefined || pendingBaseRpeCap !== undefined) set({ profile });
    const refreshPlan = () => {
      if (pendingProgramCreation?.input.horizon.kind === 'date' && sportForMeet !== null) {
        get().refreshSport();
        get().refreshFocusAndGoals();
      }
      if (pendingProgramCreation === null && pendingProgramContinuation === null) refreshSavedStandaloneBlock();
      else get().refreshBlock();
      get().refreshProgram();
    };
    // Prescription work can write support records. Run it only once and
    // refresh the committed Plan even if that work fails.
    try {
      if ((pendingCapMin !== undefined || pendingBaseRpeCap !== undefined) && get().prescription !== null) get().computePrescription([]);
    } finally {
      try {
        refreshPlan();
      } catch (e) {
        if (!pendingProgramCreation?.committed) throw e;
        refreshPlan();
      }
    }
    get().refreshReturnCheckin();
  },

  refreshBlock: () => {
    const d = getDb();
    const today = localToday();
    const hasArchivedBlock = Number(rowsOf<{ count: number }>(d.executeSync(
      "SELECT count(block_id) AS count FROM training_block WHERE status = 'archived'",
    ))[0]?.count ?? 0) > 0;
    const blockRow = rowsOf<{
      block_id: number; start_date: string; objective: string; created_at_ms: number;
    }>(d.executeSync(
      "SELECT block_id, start_date, objective, created_at_ms FROM training_block WHERE status = 'active' ORDER BY block_id DESC LIMIT 1",
    ))[0];
    if (blockRow === undefined) {
      set({ block: null, blockMeta: null, blockMeetMeta: null, blockSessions: [], todayPlan: null, pendingAutopilotAdjustments: [], hasArchivedBlock, blockEmphasis: null });
      return;
    }
    const metaRow = rowsOf<{
      macro_block_index: number; macro_phase: string; schema_type: string; peak_shifted: number;
    }>(d.executeSync(
      'SELECT macro_block_index, macro_phase, schema_type, peak_shifted FROM block_meta WHERE block_id = ?',
      [blockRow.block_id],
    ))[0];
    const meetMetaRow = rowsOf<{
      competition_date: string; block_number: number; total_blocks: number;
    }>(d.executeSync(
      'SELECT competition_date, block_number, total_blocks FROM training_block_meet_meta WHERE block_id = ?',
      [blockRow.block_id],
    ))[0];
    const sessions = rowsOf<{
      planned_session_id: number; week_index: number; day_index: number;
      focus: string; phase: string; session_date: string; slot_count: number;
      completion_status: string | null;
    }>(d.executeSync(
      `SELECT ps.planned_session_id, ps.week_index, ps.day_index,
              COALESCE(psfe.focus, ps.focus) AS focus, ps.phase,
              ps.session_date, count(sl.planned_slot_id) AS slot_count,
              CASE
                WHEN EXISTS (
                  SELECT 1 FROM session_origin so
                  JOIN session_outcome outcome ON outcome.session_id = so.session_id
                  WHERE so.source_planned_session_id = ps.planned_session_id
                    AND outcome.terminal_phase = 'complete'
                ) THEN 'complete'
                WHEN EXISTS (
                  SELECT 1 FROM session_origin so
                  JOIN session_outcome outcome ON outcome.session_id = so.session_id
                  WHERE so.source_planned_session_id = ps.planned_session_id
                    AND outcome.terminal_phase = 'halted'
                ) THEN 'halted'
                ELSE NULL
              END AS completion_status
       FROM planned_session ps
       LEFT JOIN planned_session_focus_ext psfe ON psfe.planned_session_id = ps.planned_session_id
       LEFT JOIN planned_slot sl ON sl.planned_session_id = ps.planned_session_id
       WHERE ps.block_id = ?
       GROUP BY ps.planned_session_id
       ORDER BY ps.week_index, ps.day_index`,
      [blockRow.block_id],
    ));
    const blockSessions: BlockSessionSummary[] = sessions.map((s) => ({
      plannedSessionId: s.planned_session_id,
      weekIndex: s.week_index,
      dayIndex: s.day_index,
      focus: s.focus,
      phase: s.phase,
      sessionDate: s.session_date,
      slotCount: s.slot_count,
      completionStatus:
        s.completion_status === 'complete' || s.completion_status === 'halted'
          ? s.completion_status
          : null,
    }));
    // Rest-day fallback: no planned session today is a normal, renderable
    // state (todayPlan null) — never an error.
    const todayRow = blockSessions.find((s) => s.sessionDate === today);
    const todayPlan: TodayPlan | null = todayRow === undefined
      ? null
      : {
          plannedSessionId: todayRow.plannedSessionId,
          focus: todayRow.focus,
          phase: todayRow.phase,
          slots: get().loadSessionSlots(todayRow.plannedSessionId),
          routineStress: readPlannedRoutineStress(d, todayRow.plannedSessionId),
        };
    const pendingAutopilotAdjustments = get().getPendingAutopilotAdjustments();
    set({
      block: {
        blockId: blockRow.block_id,
        startDate: blockRow.start_date,
        objective: blockRow.objective,
        createdAtMs: blockRow.created_at_ms,
        programSequenceIndex: rowsOf<{ sequence_index: number }>(d.executeSync(
          'SELECT sequence_index FROM training_block_program WHERE block_id = ?', [blockRow.block_id],
        ))[0]?.sequence_index ?? null,
      },
      blockMeta: metaRow !== undefined
        ? {
            schemaType: metaRow.schema_type as SchemaType,
            macroBlockIndex: metaRow.macro_block_index,
            macroPhase: metaRow.macro_phase,
            peakShifted: metaRow.peak_shifted === 1,
          }
        : null, // pre-009 blocks have no meta; UI treats them as LINEAR-era
      blockMeetMeta: meetMetaRow !== undefined
        ? {
            competitionDate: meetMetaRow.competition_date,
            blockNumber: meetMetaRow.block_number,
            totalBlocks: meetMetaRow.total_blocks,
          }
        : null,
      blockSessions,
      todayPlan,
      pendingAutopilotAdjustments,
      blockEmphasis: readBlockEmphasis(d, blockRow.block_id),
    });
  },

  todayPlanConflictReason: () => {
    const state = get();
    const plan = state.todayPlan;
    if (state.status !== 'ready' || plan === null) return null;
    const d = getDb();
    if (plannedSessionStarted(d, plan.plannedSessionId)) return null;
    const accessReason = todayPlanAccessConflictReason(
      d, plan, state.movements, state.profile,
      new Set(state.activePriorExperienceMovementIds), state.niggles,
    );
    if (accessReason !== null) return accessReason;
    if (state.profile.training_age === 'beginner' && plannedSessionIsFromRoutine(d, plan.plannedSessionId)) {
      return 'non_equipment';
    }
    return null;
  },

  todayPlanEquipmentConflict: () => get().todayPlanConflictReason() !== null,

  updateTodayPlannedWorkout: () => {
    const state = get();
    if (state.status !== 'ready' || state.block === null) return false;
    if (state.session !== null) {
      set({ error: "End the active session before updating today's workout." });
      return false;
    }
    const plan = state.todayPlan;
    if (plan === null) {
      set({ error: 'There is no planned workout today to update.' });
      return false;
    }
    const d = getDb();
    if (plannedSessionStarted(d, plan.plannedSessionId)) {
      set({ error: "Today's workout has already started, so it is not changed." });
      return false;
    }
    // A routine-frozen session normally answers to its frozen routine, not the
    // generator. Allow replacing it (and clearing its routine freeze) when the
    // athlete is outside the access boundary or is on Beginner (inherited lock).
    const fromRoutine = plannedSessionIsFromRoutine(d, plan.plannedSessionId);
    const priorExperience = new Set(state.activePriorExperienceMovementIds);
    const outsideAccess = todayPlanOutsideAccessBoundary(
      d, plan, state.movements, state.profile, priorExperience, state.niggles,
    );
    const beginnerRoutineLock = fromRoutine && state.profile.training_age === 'beginner';
    if (fromRoutine && !outsideAccess && !beginnerRoutineLock) {
      set({ error: "Today's workout comes from a routine. Edit the routine to change it." });
      return false;
    }
    if (!outsideAccess && !beginnerRoutineLock) {
      set({ error: "Today's workout already fits your equipment." });
      return false;
    }
    const row = rowsOf<{
      week_index: number; day_index: number; focus: string; phase: string; session_date: string;
    }>(d.executeSync(
      `SELECT ps.week_index, ps.day_index, COALESCE(psfe.focus, ps.focus) AS focus, ps.phase, ps.session_date
         FROM planned_session ps
         LEFT JOIN planned_session_focus_ext psfe ON psfe.planned_session_id = ps.planned_session_id
        WHERE ps.planned_session_id = ?`,
      [plan.plannedSessionId],
    ))[0];
    const meta = rowsOf<{ macro_block_index: number; schema_type: string }>(d.executeSync(
      'SELECT macro_block_index, schema_type FROM block_meta WHERE block_id = ?',
      [state.block.blockId],
    ))[0];
    const blockProgramRow = rowsOf<{ sequence_index: number }>(d.executeSync(
      'SELECT sequence_index FROM training_block_program WHERE block_id = ?',
      [state.block.blockId],
    ))[0];
    if (row === undefined || meta === undefined) {
      set({ error: "Today's workout cannot be rebuilt because its block's plan details are missing. Nothing was changed." });
      return false;
    }
    // Same program ID does not mean the same preferences. An edit can
    // commit while its follow-up read fails. Use the persisted overrides.
    const rebuildError = "Today's workout could not be rebuilt in its place. Nothing was changed.";
    try {
      get().refreshProgram();
    } catch {
      set({ error: rebuildError });
      return false;
    }
    const program = get().program;
    if (program?.programId !== state.program?.programId || program?.status !== state.program?.status) {
      reportBlockFailure(new StaleBlockError(rebuildError));
      return false;
    }
    const programDays: ProgramDayPreference[] | undefined = program?.status === 'active'
      ? buildProgramDayPreferences(
          program.days, program.movementPreferences, program.slotOverrides, program.routineAssignments,
          readRoutineAssignmentMap(d, program.routineAssignments),
        )
      : undefined;
    const effectiveProgramDays: ProgramDayPreference[] | undefined = !fromRoutine
      ? programDays
      : (() => {
          if (programDays !== undefined) {
            const hasToday = programDays.some((day) => day.day_index === row.day_index);
            return hasToday
              ? programDays.map((day) => (day.day_index === row.day_index
                  ? { day_index: row.day_index, focus: row.focus as ProgramDayPreference['focus'], movement_preferences: [] }
                  : day))
              : [...programDays, { day_index: row.day_index, focus: row.focus as ProgramDayPreference['focus'], movement_preferences: [] }]
                  .sort((a, b) => a.day_index - b.day_index);
          }
          const existingDayRows = rowsOf<{ day_index: number; focus: string }>(d.executeSync(
            'SELECT day_index, focus FROM planned_session WHERE block_id = ? AND week_index = ? ORDER BY day_index',
            [state.block.blockId, row.week_index],
          ));
          const focusByDay = new Map<number, ProgramDayPreference['focus']>();
          for (const dRow of existingDayRows) {
            if (!focusByDay.has(dRow.day_index)) {
              focusByDay.set(dRow.day_index, dRow.focus as ProgramDayPreference['focus']);
            }
          }
          focusByDay.set(row.day_index, row.focus as ProgramDayPreference['focus']);
          const count = Math.max(state.profile.weekly_frequency, ...focusByDay.keys());
          const daysList: ProgramDayPreference[] = [];
          for (let dayIdx = 1; dayIdx <= count; dayIdx += 1) {
            daysList.push({
              day_index: dayIdx,
              focus: focusByDay.get(dayIdx) ?? 'full',
              movement_preferences: [],
            });
          }
          return daysList;
        })();
    const effectiveProfile = effectiveProgramDays !== undefined && effectiveProgramDays.length !== state.profile.weekly_frequency
      ? { ...state.profile, weekly_frequency: effectiveProgramDays.length }
      : state.profile;
    // The same generator and the same inputs a block generation uses, run on
    // the block's own start date. Only today's day is taken from the result.
    let rebuilt: BlockPlan['sessions'][number] | undefined;
    try {
      const { plan: generated } = generateBlockFromStoredState({
        d, profile: effectiveProfile, movements: state.movements, niggles: state.niggles,
        priorExperience, today: localToday(), startDate: state.block.startDate,
        schemaType: meta.schema_type as SchemaType, macroBlockIndex: meta.macro_block_index,
        ...(program?.status === 'active' ? { scheduleMode: program.scheduleMode } : { scheduleMode: 'relative_day_index' as const }),
        programDays: effectiveProgramDays,
        introductoryWeek1: blockProgramRow?.sequence_index === 1,
      });
      if (generated.timeBudget.conflicts.length > 0) {
        set({ error: generated.timeBudget.conflicts.join(' ') });
        return false;
      }
      rebuilt = generated.sessions.find((s) => s.week_index === row.week_index && s.day_index === row.day_index);
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    if (rebuilt === undefined
      || rebuilt.focus !== row.focus
      || (!fromRoutine && (rebuilt.session_date !== row.session_date || rebuilt.phase !== row.phase))) {
      set({ error: rebuildError });
      return false;
    }
    // No load goes up. A movement kept from today's plan keeps at most its planned
    // sets and target RPE, and a raised autopilot change is not written, because
    // it would describe a raise that no longer exists.
    const planned = rowsOf<{ movement_id: number; sets: number; target_rpe: number | null; backoff_target_rpe: number | null }>(d.executeSync(
      `SELECT ps.movement_id, ps.sets, ps.target_rpe, psb.target_rpe AS backoff_target_rpe
       FROM planned_slot ps
       LEFT JOIN planned_slot_backoff psb ON psb.planned_slot_id = ps.planned_slot_id
       WHERE ps.planned_session_id = ?`,
      [plan.plannedSessionId],
    ));
    const slots = rebuilt.slots.map((sl) => {
      const autopilotDelta = sl.autopilotDelta?.reason === 'raised' ? undefined : sl.autopilotDelta;
      const before = planned.filter((p) => p.movement_id === sl.movement_id);
      if (before.length === 0) return { ...sl, autopilotDelta };
      const priorRpes = before.flatMap((p) => (p.target_rpe === null ? [] : [p.target_rpe]));
      const priorBackOffRpes = before.flatMap((p) => (p.backoff_target_rpe === null ? [] : [p.backoff_target_rpe]));
      const clampedSets = Math.min(sl.sets, ...before.map((p) => p.sets));
      const clampedRpe = priorRpes.length === 0 ? sl.target_rpe : Math.min(sl.target_rpe, ...priorRpes);
      const clampedBackOff = sl.backOff !== undefined && clampedSets > 1
        ? {
            ...sl.backOff,
            sets: Math.min(sl.backOff.sets, clampedSets - 1),
            targetRpe: Math.min(sl.backOff.targetRpe, clampedRpe, ...priorBackOffRpes),
          }
        : undefined;
      return {
        ...sl,
        sets: clampedSets,
        target_rpe: clampedRpe,
        ...(clampedBackOff === undefined ? { backOff: undefined } : { backOff: clampedBackOff }),
        autopilotDelta,
      };
    });
    const movementIds = slots.map((sl) => sl.movement_id);
    const identity = `planned-session-rebuild:${plan.plannedSessionId}:${supportMovementIdentity(movementIds)}`;
    if (!get().requireTrainingSupport('block-generate', movementIds, identity)) return false;
    const declaredIntents = readMovementLoadIntents(d);
    d.executeSync('BEGIN');
    try {
      // The rebuild uses the visible program's slot overrides. A failed read
      // can make an active goal program look like a standalone block.
      if (program?.status === 'active') requireVisibleBlock(d, state.block.blockId, program.programId);
      else requireStandaloneBlock(d, state.block.blockId, rebuildError);
      if (plannedSessionStarted(d, plan.plannedSessionId)) {
        throw new Error("Today's workout has already started, so it is not changed.");
      }
      if (fromRoutine) {
        d.executeSync('DELETE FROM planned_session_routine_context WHERE planned_session_id = ?', [plan.plannedSessionId]);
        d.executeSync('DELETE FROM planned_session_method WHERE planned_session_id = ?', [plan.plannedSessionId]);
        if (rebuilt.phase !== row.phase) {
          d.executeSync('UPDATE planned_session SET phase = ? WHERE planned_session_id = ?', [rebuilt.phase, plan.plannedSessionId]);
        }
      }
      deletePlannedSlotBackOffForSession(d, plan.plannedSessionId);
      d.executeSync('DELETE FROM planned_slot WHERE planned_session_id = ?', [plan.plannedSessionId]);
      insertPlannedSlots(d, plan.plannedSessionId, slots, {
        movements: state.movements, declaredIntents, profile: state.profile,
      });
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      reportBlockFailure(e instanceof StaleBlockError ? new StaleBlockError(rebuildError) : e);
      return false;
    }
    get().refreshBlock();
    set({ error: null });
    return true;
  },

  refreshProgram: () => {
    set({ program: readCurrentProgram(getDb()) });
  },

  updateProgramPreferences: (input) => {
    const current = get().program;
    if (get().session !== null) {
      set({ error: 'End the active session before managing the program.' });
      return false;
    }
    if (current === null || current.status !== 'active') {
      set({ error: 'No active program to manage.' });
      return false;
    }
    let committed = false;
    try {
      const preview = get().previewTrainingProgram(input);
      if (preview.plannedBlockCount < current.currentSequenceIndex) {
        throw new Error('The horizon cannot remove a block already started.');
      }
      if (preview.plan.timeBudget.conflicts.length > 0) {
        throw new Error(preview.plan.timeBudget.conflicts.join(' '));
      }
      const nextCapMin = input.sessionDurationCapMin === undefined
        ? get().profile.session_duration_cap_min
        : Math.round(clamp(input.sessionDurationCapMin, 15, 240));
      const nextBaseRpeCap = input.baseRpeCap === undefined
        ? get().profile.base_rpe_cap
        : clamp(input.baseRpeCap, 5.0, 10.0);
      const d = getDb();
      const now = Date.now();
      const sportOnEdit = readSportProfile(d);
      let savedProgram: TrainingProgram | null;
      d.executeSync('BEGIN');
      try {
        d.executeSync(
          `UPDATE training_program SET horizon_kind = ?, requested_review_date = ?, planned_end_date = ?,
             planned_block_count = ?, schema_type = ?, updated_at_ms = ?
           WHERE program_id = ? AND status = 'active'`,
          [input.horizon.kind, preview.requestedReviewDate, preview.plannedEndDate,
            preview.plannedBlockCount, input.schemaType, now, current.programId],
        );
        d.executeSync('DELETE FROM training_program_movement_preference WHERE program_id = ?', [current.programId]);
        d.executeSync('DELETE FROM training_program_day WHERE program_id = ?', [current.programId]);
        for (const day of preview.days) {
          d.executeSync('INSERT INTO training_program_day (program_id, day_index, focus) VALUES (?, ?, ?)',
            [current.programId, day.dayIndex, mapBaseProgramFocus(day.focus)]);
        }
        for (const preference of input.movementPreferences ?? []) {
          d.executeSync(
            `INSERT INTO training_program_movement_preference
               (program_id, day_index, slot_index, pattern, movement_id) VALUES (?, ?, ?, ?, ?)`,
            [current.programId, preference.dayIndex, preference.slotIndex, preference.pattern, preference.movementId],
          );
        }
        writeProgramAdvancedControl(d, current.programId, {
          scheduleMode: preview.scheduleMode,
          days: preview.days,
          slotOverrides: preview.slotOverrides,
          routineAssignments: preview.routineAssignments,
        });
        if (input.horizon.kind === 'date' && sportOnEdit !== null && preview.requestedReviewDate !== null) {
          syncCanonicalCompetitionDate(d, preview.requestedReviewDate, {
            syncSport: true,
            syncGoals: true,
            syncProgram: false,
            nowMs: now,
          });
          d.executeSync(
            `INSERT INTO training_program_meet_countdown (program_id, competition_date) VALUES (?, ?)
             ON CONFLICT(program_id) DO UPDATE SET competition_date = excluded.competition_date`,
            [current.programId, preview.requestedReviewDate],
          );
        } else if (input.horizon.kind === 'weeks') {
          d.executeSync(
            'DELETE FROM training_program_meet_countdown WHERE program_id = ?',
            [current.programId],
          );
        }
        d.executeSync(
          'UPDATE athlete_profile SET weekly_frequency = ?, session_duration_cap_min = ?, base_rpe_cap = ?, updated_at_ms = ? WHERE profile_id = 1',
          [preview.days.length, nextCapMin, nextBaseRpeCap, now],
        );
        // Read our own writes while a failed read can still roll them back.
        // If both later refreshes fail, reopening the form must use this edit.
        savedProgram = readCurrentProgram(d);
        if (savedProgram?.programId !== current.programId || savedProgram.status !== 'active') {
          throw new StaleBlockError(BLOCK_NOT_READY);
        }
        d.executeSync('COMMIT');
        committed = true;
      } catch (e) {
        d.executeSync('ROLLBACK');
        throw e;
      }
      set({
        program: savedProgram,
        profile: {
          ...get().profile,
          weekly_frequency: preview.days.length,
          session_duration_cap_min: nextCapMin,
          base_rpe_cap: nextBaseRpeCap,
        },
        error: null,
      });
      // As for creation, never repeat a committed edit or prescription work.
      // A failed read should not prevent refreshing the other parts of Plan.
      try {
        if (input.baseRpeCap !== undefined && get().prescription !== null) get().computePrescription([]);
      } finally {
        const reads = [get().refreshProgram];
        if (input.horizon.kind === 'date' && sportOnEdit !== null) reads.push(get().refreshSport, get().refreshFocusAndGoals);
        for (const read of reads) {
          try { read(); } catch {
            try { read(); } catch (e) {
              set({ error: e instanceof Error ? e.message : String(e) });
            }
          }
        }
      }
      return true;
    } catch (e) {
      reportBlockFailure(e);
      return committed;
    }
  },

  previewNextProgramBlock: () => {
    const current = get().program;
    const block = get().block;
    if (current === null || block === null || current.status !== 'active'
        || localToday() <= addDaysIso(block.startDate, 27)
        || current.currentSequenceIndex >= current.plannedBlockCount) return null;
    const countdownRow = rowsOf<{ competition_date: string }>(getDb().executeSync(
      'SELECT competition_date FROM training_program_meet_countdown WHERE program_id = ?',
      [current.programId],
    ))[0];
    const input: TrainingProgramInput = {
      horizon: countdownRow !== undefined
        ? { kind: 'date', requestedReviewDate: countdownRow.competition_date }
        : { kind: 'weeks', blockCount: current.plannedBlockCount },
      schemaType: current.schemaType,
      scheduleMode: current.scheduleMode,
      dayIndices: current.days.map((day) => day.dayIndex),
      // The saved focuses, as continuation uses them: without them the preview
      // would plan each day on the default focus and show a different week.
      days: current.days,
      // Saved preferences that no longer pass a gate (a new day rule, a
      // profile change) are left out as continuation leaves them out, so the
      // review button cannot throw on old data.
      movementPreferences: current.movementPreferences,
      slotOverrides: current.slotOverrides,
      routineAssignments: current.routineAssignments,
      keepPlaceablePreferencesOnly: true,
      includeCompletedBlockId: block.blockId,
    };
    return get().previewTrainingProgram(input).plan;
  },

  continueTrainingProgram: () => {
    const current = get().program;
    const block = get().block;
    if (get().session !== null) {
      set({ error: 'End the active session before continuing the program.' });
      return;
    }
    if (current === null || block === null || current.status !== 'active'
        || localToday() <= addDaysIso(block.startDate, 27)) {
      set({ error: BLOCK_NOT_READY });
      return;
    }
    const d = getDb();
    if (current.currentSequenceIndex >= current.plannedBlockCount) {
      d.executeSync('BEGIN');
      try {
        requireVisibleBlock(d, block.blockId, current.programId);
        d.executeSync("UPDATE training_block SET status = 'archived' WHERE block_id = ?", [block.blockId]);
        d.executeSync("UPDATE training_program SET status = 'review_due', updated_at_ms = ? WHERE program_id = ?",
          [Date.now(), current.programId]);
        d.executeSync('COMMIT');
      } catch (e) {
        d.executeSync('ROLLBACK');
        reportBlockFailure(e);
        return;
      }
      // The non-terminal path below clears `error` before generating; this one
      // must too. `error` is shared store state, so a stale message from an
      // EARLIER failure would otherwise survive a successful terminal
      // continuation — and BlockScreen settles its confirmation on exactly that
      // field, so it would keep the preview card open and report a failure that
      // did not happen. Cleared after COMMIT and before the refreshes, so any
      // error those raise is still reported.
      set({ error: null });
      get().refreshBlock();
      get().refreshProgram();
      return;
    }
    const routineByDayKey = readRoutineAssignmentMap(d, current.routineAssignments);
    const programDays = buildProgramDayPreferences(
      current.days,
      current.movementPreferences,
      current.slotOverrides,
      current.routineAssignments,
      routineByDayKey,
    );
    const countdownRow = rowsOf<{ competition_date: string }>(getDb().executeSync(
      'SELECT competition_date FROM training_program_meet_countdown WHERE program_id = ?',
      [current.programId],
    ))[0];
    const nextSequence = current.currentSequenceIndex + 1;
    const remainingBlocks = current.plannedBlockCount - current.currentSequenceIndex;
    pendingProgramContinuation = {
      programId: current.programId, sequenceIndex: nextSequence,
      startingMacroBlockIndex: current.startingMacroBlockIndex,
      plannedEndDate: countdownRow !== undefined
        ? countdownRow.competition_date
        : addDaysIso(localToday(), remainingBlocks * 28),
      objective: current.objective,
      programDays,
      scheduleMode: current.scheduleMode,
      weeklyFrequency: current.days.length,
      outgoingBlockId: block.blockId,
      countdownDate: countdownRow?.competition_date ?? null,
    };
    try {
      set({ error: null });
      get().generateNewBlock(current.schemaType);
    } finally {
      pendingProgramContinuation = null;
    }
  },

  archiveTrainingProgram: () => {
    const current = get().program;
    if (current === null) return;
    if (get().session !== null) {
      set({ error: 'End the active session before archiving the program.' });
      return;
    }
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      d.executeSync("UPDATE training_program SET status = 'archived', updated_at_ms = ? WHERE program_id = ?",
        [Date.now(), current.programId]);
      d.executeSync(
        `UPDATE training_block SET status = 'archived' WHERE block_id IN
          (SELECT block_id FROM training_block_program WHERE program_id = ?) AND status = 'active'`,
        [current.programId],
      );
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    get().refreshBlock();
    get().refreshProgram();
  },

  getMovementAvailabilityVerdicts: (context) => {
    const d = getDb();
    const { movements, profile, niggles, activePriorExperienceMovementIds } = get();
    return capabilityMovementAvailability(
      d,
      movements,
      profile,
      context,
      new Set(activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, niggles),
    );
  },

  getRoutineRoleEligibleMovementIds: () => {
    const eligible = routineRoleEligibility(getDb());
    return {
      major: [...eligible.major],
      supplementary: [...eligible.supplementary],
      accessory: [...eligible.accessory],
      conditional: [...eligible.conditional],
    };
  },
  getRoutinePlanningContract: () => routinePlanningContract(getDb()),
  loadRoutineTemplates: () => {
    const d = getDb();
    const templates = rowsOf<{
      routine_template_id: number; name: string; schema_type: string;
      created_at_ms: number; updated_at_ms: number;
    }>(d.executeSync('SELECT routine_template_id, name, schema_type, created_at_ms, updated_at_ms FROM routine_template ORDER BY routine_template_id DESC'));

    const result: RoutineTemplate[] = [];
    for (const t of templates) {
      const slots = rowsOf<{
        routine_template_slot_id: number; routine_template_id: number; day_index: number;
        slot_index: number; role: RoutineRole; movement_id: number; movement_name: string;
        sets: number; reps: number; target_rpe: number; legacy_role_allowed: number;
      }>(d.executeSync(
        `SELECT rts.routine_template_slot_id, rts.routine_template_id, rts.day_index,
                rts.slot_index, rts.role, rts.movement_id, m.name AS movement_name,
                rts.sets, rts.reps, rts.target_rpe,
                CASE WHEN legacy.routine_template_id IS NULL THEN 0 ELSE 1 END
                  AS legacy_role_allowed
         FROM routine_template_slot rts
         JOIN movement m ON m.movement_id = rts.movement_id
         LEFT JOIN routine_template_legacy_role_allowance legacy
           ON legacy.routine_template_id = rts.routine_template_id
          AND legacy.day_index = rts.day_index
          AND legacy.movement_id = rts.movement_id
          AND legacy.role = rts.role
         WHERE rts.routine_template_id = ?
         ORDER BY rts.day_index, rts.slot_index`,
        [t.routine_template_id]
      ));
      result.push({
        routineTemplateId: t.routine_template_id,
        name: t.name,
        schemaType: t.schema_type as SchemaType,
        createdAtMs: t.created_at_ms,
        updatedAtMs: t.updated_at_ms,
        slots: slots.map((s) => ({
          routineTemplateSlotId: s.routine_template_slot_id,
          routineTemplateId: s.routine_template_id,
          dayIndex: s.day_index,
          slotIndex: s.slot_index,
          role: s.role,
          movementId: s.movement_id,
          movementName: s.movement_name,
          sets: s.sets,
          reps: s.reps,
          targetRpe: s.target_rpe,
          legacyRoleAllowed: s.legacy_role_allowed === 1,
        })),
      });
    }
    set({ routineTemplates: result });
  },

  saveRoutineTemplate: (input) => {
    const routineIdentity = input.routineTemplateId === undefined
      ? `routine-draft:${historyContentFingerprint(JSON.stringify({ schemaType: input.schemaType,
          slots: input.slots.map((slot) => ({
            dayIndex: slot.dayIndex ?? 1,
            slotIndex: slot.slotIndex ?? 0,
            movementId: slot.movementId,
            role: slot.role,
            sets: slot.sets ?? null,
            reps: slot.reps ?? null,
            targetRpe: slot.targetRpe ?? null,
            preserveLegacyRoleAllowance: slot.preserveLegacyRoleAllowance ?? false,
          })) }))}`
      : `routine:${input.routineTemplateId}`;
    if (!get().requireTrainingSupport('routine-save', input.slots.map((s) => s.movementId), routineIdentity)) throw new Error(get().error ?? SUPPORT_HELD_MESSAGE);
    const d = getDb();
    const { profile } = get();
    const name = input.name.trim();
    if (name.length < 1 || name.length > 80) {
      throw new Error('Routine template name must be between 1 and 80 characters.');
    }
    const validSchemas: SchemaType[] = ['LINEAR', 'WAVE', 'STEP', 'APRE'];
    if (!validSchemas.includes(input.schemaType)) {
      throw new Error(`Invalid schema type: ${input.schemaType}`);
    }
    if (input.slots.length < 1) throw new Error('A routine template must contain at least one movement.');

    if (profile.training_age === 'beginner') {
      throw new Error('Standalone routines unlock after the Beginner stage. Generated training remains available.');
    }
    const verdicts = get().getMovementAvailabilityVerdicts('weight_room');
    const availableSet = new Set(verdicts.filter((verdict) => verdict.state === 'available').map((verdict) => verdict.movementId));
    const roleEligibility = routineRoleEligibility(d);
    const planningContract = routinePlanningContract(d);
    const nextSlotByDay = new Map<number, number>();
    const placements = input.slots.map((item) => {
      const dayIndex = item.dayIndex ?? 1;
      const automaticSlot = (nextSlotByDay.get(dayIndex) ?? 0) + 1;
      nextSlotByDay.set(dayIndex, automaticSlot);
      return {
        dayIndex,
        slotIndex: item.slotIndex ?? automaticSlot,
        movementId: item.movementId,
        role: item.role,
      };
    });
    groupRoutineTemplateDays(placements);
    const existingLegacyAllowanceKeys = new Set(
      input.routineTemplateId === undefined
        ? []
        : routineLegacyRoleAllowances(d, input.routineTemplateId).map((allowance) =>
          routineLegacyRoleAllowanceKey(
            allowance.dayIndex, allowance.movementId, allowance.role,
          )),
    );
    const retainedLegacyRoleAllowances: RoutineLegacyRoleAllowance[] = input.slots.flatMap(
      (item, index) => {
        const placement = placements[index];
        if (item.role !== 'supplementary' || item.preserveLegacyRoleAllowance !== true) return [];
        const key = routineLegacyRoleAllowanceKey(
          placement.dayIndex, item.movementId, item.role,
        );
        return existingLegacyAllowanceKeys.has(key) ? [{
          dayIndex: placement.dayIndex,
          movementId: item.movementId,
          role: item.role,
        }] : [];
      },
    );
    const { movements } = get();
    const analysis = composeRoutineMicrocycle({
      selections: input.slots.map((item, index) => ({
        ...placements[index], sets: item.sets, reps: item.reps, targetRpe: item.targetRpe,
      })),
      movements: movements.map((movement) => ({
        movementId: movement.movement_id,
        name: movement.name,
        pattern: movement.pattern,
        targetMuscles: movement.targetMuscles,
        isCompound: movement.is_compound,
      })),
      liftFamilies: planningContract.liftFamilies,
      assistance: planningContract.assistance,
      roleEligibility,
      schemaType: input.schemaType,
      objective: profile.objective,
      trainingAge: profile.training_age,
      durationCapMin: profile.session_duration_cap_min,
      baseRpeCap: profile.base_rpe_cap,
      availableMovementIds: availableSet,
      legacyRoleAllowances: retainedLegacyRoleAllowances,
    });
    if (analysis.blockers.length > 0) throw new Error(analysis.blockers[0]);

    const now = Date.now();
    let templateId = input.routineTemplateId;
    d.executeSync('BEGIN');
    try {
      if (templateId !== undefined) {
        const existing = rowsOf<{ routine_template_id: number }>(d.executeSync(
          'SELECT routine_template_id FROM routine_template WHERE routine_template_id = ?',
          [templateId],
        ))[0];
        if (existing === undefined) throw new Error(`Routine template ${templateId} not found.`);
        d.executeSync(
          'UPDATE routine_template SET name = ?, schema_type = ?, updated_at_ms = ? WHERE routine_template_id = ?',
          [name, input.schemaType, now, templateId],
        );
        d.executeSync('DELETE FROM routine_template_slot WHERE routine_template_id = ?', [templateId]);
      } else {
        d.executeSync(
          'INSERT INTO routine_template (name, schema_type, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?)',
          [name, input.schemaType, now, now],
        );
        templateId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
      }

      for (let index = 0; index < input.slots.length; index += 1) {
        const item = input.slots[index];
        const placement = placements[index];
        const prescribed = analysis.prescriptions.find((candidate) =>
          candidate.dayIndex === placement.dayIndex
          && candidate.sourceSlotIndex === placement.slotIndex)!;
        // A template stores the athlete-authored/defaulted request. Bounded
        // values belong to the frozen session sidecars so a later freeze can
        // still explain every support-first and major-dose adaptation.
        const sets = prescribed.authoredSets;
        const reps = prescribed.authoredReps;
        const targetRpe = prescribed.authoredTargetRpe;
        d.executeSync(
          `INSERT INTO routine_template_slot (routine_template_id, day_index, slot_index, role, movement_id, sets, reps, target_rpe)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [templateId, placement.dayIndex, placement.slotIndex, item.role, item.movementId, sets, reps, targetRpe],
        );
      }
      if (templateId === undefined) throw new Error('Routine template identity was not created.');
      d.executeSync(
        'DELETE FROM routine_template_legacy_role_allowance WHERE routine_template_id = ?',
        [templateId],
      );
      for (const allowance of retainedLegacyRoleAllowances) {
        d.executeSync(
          `INSERT INTO routine_template_legacy_role_allowance
             (routine_template_id, day_index, movement_id, role)
           VALUES (?, ?, ?, ?)`,
          [templateId, allowance.dayIndex, allowance.movementId, allowance.role],
        );
      }
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* transaction already closed */ }
      throw error;
    }

    get().loadRoutineTemplates();
    const saved = get().routineTemplates.find((template) => template.routineTemplateId === templateId);
    if (saved === undefined) throw new Error('Routine template saved but could not be reloaded.');
    return saved;
  },

  deleteRoutineTemplate: (routineTemplateId) => {
    const d = getDb();
    // Slots cascade; any frozen planned_session_method row keeps its snapshot
    // via ON DELETE SET NULL. Wrapped for consistency with every other mutation
    // in this store -- an unguarded write is the one that surprises you later.
    d.executeSync('BEGIN');
    try {
      d.executeSync('DELETE FROM routine_template WHERE routine_template_id = ?', [routineTemplateId]);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* transaction already closed */ }
      throw error;
    }
    get().loadRoutineTemplates();
    get().refreshProgram();
  },

  freezeRoutineTemplateToPlannedSession: (routineTemplateId, sessionDate, routineDayIndex = 1) => {
    if (get().session !== null) throw new Error('End the active session before replacing today\'s plan.');
    if (get().program?.status === 'active') {
      throw new Error(ROUTINE_PROGRAM_ERROR);
    }
    const visibleBlockId = get().block?.blockId ?? null;
    const d = getDb();
    const today = sessionDate ?? localToday();
    const template = get().routineTemplates.find((candidate) => candidate.routineTemplateId === routineTemplateId);
    if (template === undefined) throw new Error(`Routine template ${routineTemplateId} not found.`);
    if (!get().requireTrainingSupport('routine-freeze', template.slots.map((s) => s.movementId),
      `routine:${routineTemplateId}:day:${routineDayIndex}`)) throw new Error(get().error ?? SUPPORT_HELD_MESSAGE);

    const { profile, movements } = get();
    if (profile.training_age === 'beginner') {
      throw new Error('Standalone routines unlock after the Beginner stage. Generated training remains available.');
    }
    const verdicts = get().getMovementAvailabilityVerdicts('weight_room');
    const availableSet = new Set(verdicts.filter((verdict) => verdict.state === 'available').map((verdict) => verdict.movementId));
    const roleEligibility = routineRoleEligibility(d);
    // Freeze executes one routine day while analysing the complete microcycle.
    // Live access/context and irreducible duration block only the selected day;
    // other-day stress and duration remain visible in the persisted review.
    const planningContract = routinePlanningContract(d);
    const templateLegacyRoleAllowances = routineLegacyRoleAllowances(
      d, template.routineTemplateId,
    );
    const templateLegacyRoleAllowanceKeys = new Set(templateLegacyRoleAllowances.map((allowance) =>
      routineLegacyRoleAllowanceKey(
        allowance.dayIndex, allowance.movementId, allowance.role,
      )));
    const daySlots = template.slots.filter((slot) => slot.dayIndex === routineDayIndex);
    if (daySlots.length === 0) throw new Error(`Routine template ${routineTemplateId} has no movements for day ${routineDayIndex}.`);
    const analysis = composeRoutineMicrocycle({
      selections: template.slots.map((slot) => ({
        dayIndex: slot.dayIndex,
        slotIndex: slot.slotIndex,
        movementId: slot.movementId,
        role: slot.role,
        sets: slot.sets,
        reps: slot.reps,
        targetRpe: slot.targetRpe,
      })),
      movements: movements.map((movement) => ({
        movementId: movement.movement_id,
        name: movement.name,
        pattern: movement.pattern,
        targetMuscles: movement.targetMuscles,
        isCompound: movement.is_compound,
      })),
      liftFamilies: planningContract.liftFamilies,
      assistance: planningContract.assistance,
      roleEligibility,
      schemaType: template.schemaType,
      objective: profile.objective,
      trainingAge: profile.training_age,
      durationCapMin: profile.session_duration_cap_min,
      baseRpeCap: profile.base_rpe_cap,
      availableMovementIds: availableSet,
      rpeCapBehavior: 'clamp',
      legacyRoleAllowances: templateLegacyRoleAllowances,
      executionGateDayIndices: new Set([routineDayIndex]),
    });
    if (analysis.blockers.length > 0) throw new Error(analysis.blockers[0]);
    const composedDay = analysis.prescriptions
      .filter((slot) => slot.dayIndex === routineDayIndex && slot.included)
      .sort((a, b) => (a.executionSlotIndex ?? Number.MAX_SAFE_INTEGER)
        - (b.executionSlotIndex ?? Number.MAX_SAFE_INTEGER));
    if (composedDay.length === 0 || !composedDay.some((slot) => slot.role === 'major')) {
      throw new Error('The current constraints cannot produce a valid major prescription for this routine day.');
    }

    d.executeSync('BEGIN');
    let plannedSessionId = 0;
    let archivedPreviousBlock = false;
    try {
      requireStandaloneBlock(d, visibleBlockId, ROUTINE_PROGRAM_ERROR);
      let blockRow: { block_id: number; start_date: string } | undefined = rowsOf<{ block_id: number; start_date: string }>(d.executeSync(
        "SELECT block_id, start_date FROM training_block WHERE status = 'active' ORDER BY block_id DESC LIMIT 1",
      ))[0];
      let dayOffset = blockRow === undefined ? 0 : Number(rowsOf<{ day_offset: number }>(d.executeSync(
        'SELECT CAST(julianday(?) - julianday(?) AS INTEGER) AS day_offset',
        [today, blockRow.start_date],
      ))[0]?.day_offset ?? Number.NaN);

      if (blockRow !== undefined && (!Number.isInteger(dayOffset) || dayOffset < 0 || dayOffset > 27)) {
        if (dayOffset > 27) {
          archivedPreviousBlock = true;
        }
        d.executeSync("UPDATE training_block SET status = 'archived' WHERE block_id = ?", [blockRow.block_id]);
        blockRow = undefined;
        dayOffset = 0;
      }
      if (blockRow === undefined) {
        d.executeSync("UPDATE training_block SET status = 'archived' WHERE status = 'active'");
        d.executeSync(
          'INSERT INTO training_block (start_date, objective, created_at_ms) VALUES (?, ?, ?)',
          [today, profile.objective, Date.now()],
        );
        const blockId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        // An athlete-authored routine carries no generated emphasis; make sure
        // a stale explanation under a reused block id is not shown beside it.
        clearBlockEmphasis(d, blockId);
        // Continue the macrocycle. Freezing a template is not a reason to lose
        // the athlete's periodization position.
        const macro = nextMacroPosition(d);
        d.executeSync(
          'INSERT INTO block_meta (block_id, macro_block_index, macro_phase, schema_type, peak_shifted) VALUES (?, ?, ?, ?, ?)',
          [blockId, macro.macroBlockIndex, macro.macroPhase, template.schemaType, 0],
        );
        blockRow = { block_id: blockId, start_date: today };
      }

      const weekIndex = Math.floor(dayOffset / 7) + 1;
      const plannedDayIndex = (dayOffset % 7) + 1;
      const existingSession = rowsOf<{ planned_session_id: number; session_date: string }>(d.executeSync(
        'SELECT planned_session_id, session_date FROM planned_session WHERE block_id = ? AND week_index = ? AND day_index = ?',
        [blockRow.block_id, weekIndex, plannedDayIndex],
      ))[0];

      if (existingSession !== undefined) {
        plannedSessionId = existingSession.planned_session_id;
        const alreadyUsed = Number(rowsOf<{ c: number }>(d.executeSync(
          `SELECT (SELECT COUNT(*) FROM session_origin WHERE source_planned_session_id = ?)
                + (SELECT COUNT(*) FROM planned_slot_disposition pd JOIN planned_slot ps USING (planned_slot_id)
                   WHERE ps.planned_session_id = ?) AS c`,
          [plannedSessionId, plannedSessionId],
        ))[0]?.c ?? 0);
        if (alreadyUsed > 0) throw new Error('Today\'s planned session has already been used and cannot be replaced.');
        d.executeSync(
          "UPDATE planned_session SET focus = 'full', phase = ?, session_date = ? WHERE planned_session_id = ?",
          [weekIndex === 4 ? 'deload' : 'accumulation', today, plannedSessionId],
        );
        deletePlannedSlotBackOffForSession(d, plannedSessionId);
        d.executeSync('DELETE FROM planned_slot WHERE planned_session_id = ?', [plannedSessionId]);
      } else {
        d.executeSync(
          'INSERT INTO planned_session (block_id, week_index, day_index, focus, phase, session_date) VALUES (?, ?, ?, ?, ?, ?)',
          [blockRow.block_id, weekIndex, plannedDayIndex, 'full', weekIndex === 4 ? 'deload' : 'accumulation', today],
        );
        plannedSessionId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
      }

      d.executeSync(
        `INSERT INTO planned_session_method (planned_session_id, schema_type, routine_template_id, template_name, frozen_at_ms)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(planned_session_id) DO UPDATE SET
           schema_type = excluded.schema_type,
           routine_template_id = excluded.routine_template_id,
           template_name = excluded.template_name,
           frozen_at_ms = excluded.frozen_at_ms`,
        [plannedSessionId, template.schemaType, template.routineTemplateId, template.name, Date.now()],
      );

      d.executeSync(
        `INSERT INTO planned_session_routine_context
           (planned_session_id, routine_day_index, family_decisions_json, warnings_json,
            recommendations_json, adaptations_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(planned_session_id) DO UPDATE SET
           routine_day_index = excluded.routine_day_index,
           family_decisions_json = excluded.family_decisions_json,
           warnings_json = excluded.warnings_json,
           recommendations_json = excluded.recommendations_json,
           adaptations_json = excluded.adaptations_json`,
        [
          plannedSessionId,
          routineDayIndex,
          JSON.stringify(analysis.familyDecisions),
          JSON.stringify(analysis.warnings),
          JSON.stringify(analysis.recommendations),
          JSON.stringify(analysis.adaptations),
        ],
      );

      for (const composedSlot of composedDay) {
        const movement = movements.find((candidate) => candidate.movement_id === composedSlot.movementId);
        const target = targetForMovement(movement, composedSlot.reps);
        // The analyzer owns the routine dose ceiling. Timed target conversion
        // may supply seconds, but it must never re-expand the bounded set count.
        const plannedSets = composedSlot.sets;
        const legacyReps = target.kind === 'reps' ? Math.min(30, target.reps) : Math.min(30, composedSlot.reps);
        // A major slot persists its peak target for backward compatibility;
        // freezing resolves the selected loading method to this block week's
        // actual target. Supplementary/conditional work retains its authored
        // constant target.
        const frozenTargetRpe = composedSlot.role === 'major'
          ? routineMajorRpeForWeek(composedSlot.targetRpe, template.schemaType, weekIndex, profile.base_rpe_cap)
          : Math.min(composedSlot.targetRpe, profile.base_rpe_cap);
        d.executeSync(
          'INSERT INTO planned_slot (planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, ?, ?, ?, ?)',
          [plannedSessionId, composedSlot.executionSlotIndex, composedSlot.movementId, plannedSets, legacyReps, frozenTargetRpe],
        );
        const plannedSlotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        d.executeSync(
          'INSERT INTO planned_slot_target (planned_slot_id, target_kind, target_reps, target_seconds) VALUES (?, ?, ?, ?)',
          [plannedSlotId, target.kind, target.kind === 'reps' ? target.reps : null, target.kind === 'time' ? target.seconds : null],
        );
        d.executeSync(
          `INSERT INTO planned_slot_routine_decision
             (planned_slot_id, role, lift_family, stress_purpose, stress_coefficient,
              equivalent_volume, stress_dose, adaptations_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            plannedSlotId,
            composedSlot.role,
            composedSlot.family,
            composedSlot.purpose,
            composedSlot.stressCoefficient,
            composedSlot.equivalentVolume,
            composedSlot.stressDose,
            JSON.stringify(composedSlot.adaptations),
          ],
        );
        if (composedSlot.role === 'supplementary'
            && templateLegacyRoleAllowanceKeys.has(routineLegacyRoleAllowanceKey(
              composedSlot.dayIndex, composedSlot.movementId, composedSlot.role,
            ))) {
          d.executeSync(
            `INSERT INTO planned_slot_legacy_role_allowance (planned_slot_id, role)
             VALUES (?, ?)`,
            [plannedSlotId, composedSlot.role],
          );
        }
      }

      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* transaction already closed */ }
      // The routine panel displays this thrown refusal locally. Do not pass it to the next form.
      if (error instanceof StaleBlockError && resyncRefusedPlan(true, error.message)) set({ error: null });
      throw error;
    }

    refreshSavedStandaloneBlock();
    return { plannedSessionId, archivedPreviousBlock };
  },
  /**
   * Boot-time Health connection: records the bridge (null means this device
   * cannot serve biometrics) and makes one read-only permission check, bounded
   * at BIOMETRICS_STATUS_TIMEOUT_MS. It never opens a permission sheet; the
   * athlete asks for access with CONNECT (requestBiometricsAccess).
   */
  connectBiometrics: async (bridge) => {
    biometrics = bridge;
    const athleteId = get().activeAthleteId;
    const operation = beginBiometricsPermissionOperation(bridge === null ? 'disconnect' : 'connect', bridge !== null, athleteId);
    if (bridge === null) {
      // Health Connect APK missing / not Android / native module failed:
      // the Phase 8 subjective-triage-only path is the whole product here.
      set({ biometricsStatus: 'unavailable' });
      return;
    }
    const ownsOperation = () => biometricsPermissionOperation.revision === operation.revision;
    const stillCurrent = () => ownsOperation()
      && operation.athleteContextRevision === athleteContextRevision
      && athleteId === get().activeAthleteId && biometrics === bridge && athleteDataBootAllowed();
    try {
      // Boot is READ-ONLY: already-granted -> sync; otherwise wait for the
      // athlete to tap CONNECT. No automatic permission sheet, ever.
      // A check that never settles must not leave the status at "checking"
      // with no CONNECT (seen on an iOS 27 simulator whose Health service had
      // restarted): past the bound it counts as not granted, which claims
      // nothing, and any late answer is discarded.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const answered = await Promise.race([
        bridge.hasGrantedPermissions(),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), BIOMETRICS_STATUS_TIMEOUT_MS); }),
      ]).finally(() => { if (timer !== undefined) clearTimeout(timer); });
      if (answered === null) uiTestTrace(`connect unanswered rev=${operation.revision}`);
      const granted = answered === true;
      uiTestTrace(`connect settled rev=${operation.revision} answered=${granted} owns=${ownsOperation()} current=${stillCurrent()}`);
      if (!ownsOperation()) return; // a newer connect/request/disconnect owns status
      if (!stillCurrent()) {
        // The athlete context moved on: this check settled for nobody. Leave it
        // pending (re-checked after the next successful boot) unless the context
        // itself was replaced — then the current context is re-checked.
        if (operation.athleteContextRevision !== athleteContextRevision) {
          biometricsPermissionOperation = { ...operation, pending: false };
          recheckBiometricsForCurrentContext(bridge);
        }
        return;
      }
      biometricsPermissionOperation = { ...operation, pending: false };
      if (granted) {
        set({ biometricsStatus: 'ready' });
        await syncBiometricsAtStartup(operation);
      } else {
        set({ biometricsStatus: 'idle' });
      }
    } catch {
      if (!ownsOperation()) return;
      if (!stillCurrent()) {
        if (operation.athleteContextRevision !== athleteContextRevision) {
          biometricsPermissionOperation = { ...operation, pending: false };
          recheckBiometricsForCurrentContext(bridge);
        }
        return;
      }
      biometricsPermissionOperation = { ...operation, pending: false };
      set({ biometricsStatus: 'unavailable' });
    }
  },

  requestBiometricsAccess: async () => {
    const bridge = biometrics;
    const athleteId = get().activeAthleteId;
    const operation = beginBiometricsPermissionOperation('request', bridge !== null, athleteId);
    if (bridge === null) return;
    const ownsOperation = () => biometricsPermissionOperation.revision === operation.revision;
    const stillCurrent = () => ownsOperation()
      && operation.athleteContextRevision === athleteContextRevision
      && athleteId === get().activeAthleteId && biometrics === bridge && athleteDataBootAllowed();
    uiTestTrace(`request start rev=${operation.revision}`);
    try {
      const granted = await bridge.requestPermissions();
      uiTestTrace(`request settled rev=${operation.revision} granted=${granted} owns=${ownsOperation()} current=${stillCurrent()}`);
      if (!ownsOperation()) return;
      if (!stillCurrent()) {
        // Answered for an athlete who is no longer active: the result is not
        // applied here; the current athlete gets its own read-only check.
        biometricsPermissionOperation = { ...operation, pending: false };
        recheckBiometricsForCurrentContext(bridge);
        return;
      }
      biometricsPermissionOperation = { ...operation, pending: false };
      if (!granted) {
        set({ biometricsStatus: 'denied' });
        return;
      }
      set({ biometricsStatus: 'ready' });
      await syncBiometricsAtStartup(operation);
    } catch {
      if (!ownsOperation()) return;
      if (!stillCurrent()) {
        biometricsPermissionOperation = { ...operation, pending: false };
        recheckBiometricsForCurrentContext(bridge);
        return;
      }
      biometricsPermissionOperation = { ...operation, pending: false };
      set({ biometricsStatus: 'denied' });
    } finally {
      uiTestTrace(`request done rev=${operation.revision} status=${get().biometricsStatus}`);
    }
  },

  syncBiometrics: async () => {
    // Foreground-lifecycle only (boot / AppState 'active' / manual SYNC) —
    // no background workers, nothing for Jetsam to kill mid-write.
    if (get().status !== 'ready' || get().biometricsStatus !== 'ready' || biometrics === null) {
      return;
    }
    // The lease keeps this athlete's database bound (switch/create/restore are
    // refused) from the read through the write. Ownership is re-checked after
    // the native await anyway: a disconnect, denial, reconnect or context
    // change while reading means the data belongs to no current operation.
    const releaseLease = tryAcquireDataMutationLease();
    if (releaseLease === null) return;
    const bridge = biometrics;
    const permissionRevision = biometricsPermissionOperation.revision;
    const contextRevision = athleteContextRevision;
    const athleteId = get().activeAthleteId;
    try {
      // A native read that never settles must not hold the lease (and with it
      // switch/create/backup/restore) forever: past the bound it counts as no
      // data and any late result is discarded.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const read = await Promise.race([
        bridge.readDaily(7),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), BIOMETRICS_READ_TIMEOUT_MS); }),
      ]).finally(() => { if (timer !== undefined) clearTimeout(timer); });
      if (read === null) return;
      // Only the trailing week is written. The bridges read a slightly wider
      // window, and its oldest day can hold a night truncated at the window
      // edge, which must never overwrite a complete stored night.
      const oldestWritten = demoDates(localToday(), 7)[0]!;
      const days = read.filter((r) => r.date >= oldestWritten);
      if (biometricsPermissionOperation.revision !== permissionRevision
        || athleteContextRevision !== contextRevision
        || athleteId !== get().activeAthleteId || dbAthleteId !== athleteId
        || biometrics !== bridge || get().status !== 'ready'
        || get().biometricsStatus !== 'ready' || !athleteDataBootAllowed()) return;
      if (days.length === 0) return;
      const d = getDb();
      // Provenance is the bridge's own declaration; an undeclared source
      // stores no resting HR rather than a guessed one.
      const restingHrSource = bridge.provider === 'apple_health' || bridge.provider === 'health_connect'
        ? bridge.provider : null;
      const syncedAtMs = Date.now();
      for (const r of days) {
        // One compacted row per day per table — raw ticks never reach SQLite.
        if (r.rmssdMs !== null) {
          d.executeSync(
            "INSERT INTO hrv_daily (date, rmssd_ms, resting_hr, source) VALUES (?, ?, ?, 'health_connect') ON CONFLICT(date) DO UPDATE SET rmssd_ms = excluded.rmssd_ms, resting_hr = COALESCE(excluded.resting_hr, resting_hr), source = excluded.source",
            [r.date, r.rmssdMs, r.restingHrBpm],
          );
        } else if (r.restingHrBpm !== null && restingHrSource === 'health_connect') {
          // RHR without HRV: hrv_daily requires rmssd_ms, so only an
          // existing row can absorb it (no-op otherwise, by design). Health
          // Connect only: hrv_daily rows are labelled Health Connect, and an
          // Apple value must not be written under that label.
          d.executeSync(
            'UPDATE hrv_daily SET resting_hr = ? WHERE date = ?',
            [r.restingHrBpm, r.date],
          );
        }
        // Resting HR also lands in its own table (069), with or without HRV —
        // the only place iOS resting HR can be kept. A later read of the same
        // date replaces it; a date this read did not return is left alone.
        if (r.restingHrBpm !== null && restingHrSource !== null) {
          d.executeSync(
            'INSERT INTO resting_hr_daily (date, bpm, source, synced_at_ms) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET bpm = excluded.bpm, source = excluded.source, synced_at_ms = excluded.synced_at_ms',
            [r.date, r.restingHrBpm, restingHrSource, syncedAtMs],
          );
        }
        if (r.inBedMin !== null && r.inBedMin > 0) {
          d.executeSync(
            'INSERT INTO sleep_daily (date, in_bed_min, asleep_min, deep_min, rem_min, light_min) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET in_bed_min = excluded.in_bed_min, asleep_min = excluded.asleep_min, deep_min = excluded.deep_min, rem_min = excluded.rem_min, light_min = excluded.light_min',
            [r.date, r.inBedMin, r.asleepMin ?? 0, r.deepMin, r.remMin, r.lightMin],
          );
        }
      }
      // New telemetry -> the trailing week's readiness re-materializes and
      // today's prescription re-derives from the fresh state vector.
      for (const date of demoDates(localToday(), 7)) {
        d.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [date]);
      }
      get().refreshVector();
      get().computePrescription([]);
    } catch {
      // Silent fallback: a biometric failure must never degrade the app
      // below its Phase 8 baseline (training data + subjective reports).
    } finally {
      releaseLease();
    }
  },

  saveOneRepMax: (movementId, kg) => {
    const d = getDb();
    if (kg === null) {
      d.executeSync('DELETE FROM one_rep_max WHERE movement_id = ?', [movementId]);
    } else {
      persistOneRepMaxRow(d, movementId, kg, Date.now());
    }
    set({ oneRepMaxes: readOneRepMaxes(d) });
  },

  importHistory: (text, verified, readinessEligible) => {
    const movements = get().movements;
    const preview = parseHistoryImport(
      text,
      movements.map((movement) => ({ movementId: movement.movement_id, name: movement.name })),
    );
    if (preview.formatVersion === null || preview.errors.length > 0 || preview.unknownMovementNames.length > 0) {
      return { committed: false, duplicate: false, preview };
    }
    const d = getDb();
    const fingerprint = historyContentFingerprint(text);
    const duplicate = (rowsOf<{ c: number }>(d.executeSync(
      'SELECT COUNT(*) AS c FROM history_import WHERE content_fingerprint = ?', [fingerprint],
    ))[0]?.c ?? 0) > 0;
    if (duplicate) return { committed: false, duplicate: true, preview };
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO history_import
           (content_fingerprint, format_version, verified, readiness_eligible, created_at_ms)
         VALUES (?, 'AK_HISTORY_V1', ?, ?, ?)`,
        [fingerprint, verified ? 1 : 0, verified && readinessEligible ? 1 : 0, Date.now()],
      );
      const importId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
      for (const session of preview.sessions) {
        d.executeSync(
          `INSERT INTO history_import_session
             (history_import_id, source_ordinal, session_date, duration_min, session_rpe, source_line)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [importId, session.sourceOrdinal, session.sessionDate, session.durationMin, session.sessionRpe, session.sourceLine],
        );
        const importSessionId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        const byMovement = new Map<number, { sets: number; minimum: number; maxRpe: number | null }>();
        for (const historySet of session.sets) {
          d.executeSync(
            `INSERT INTO history_import_set
               (history_import_session_id, movement_id, set_index, reps, load_kg, rpe, seconds, source_line)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [importSessionId, historySet.movementId, historySet.setIndex, historySet.reps,
             historySet.loadKg, historySet.rpe, historySet.seconds, historySet.sourceLine],
          );
          const value = historySet.seconds ?? historySet.reps;
          const current = byMovement.get(historySet.movementId);
          byMovement.set(historySet.movementId, current === undefined
            ? { sets: 1, minimum: value, maxRpe: historySet.rpe }
            : {
                sets: current.sets + 1,
                minimum: Math.min(current.minimum, value),
                maxRpe: historySet.rpe === null ? current.maxRpe
                  : current.maxRpe === null ? historySet.rpe : Math.max(current.maxRpe, historySet.rpe),
              });
        }
        for (const [movementId, evidence] of byMovement) {
          d.executeSync(
            `INSERT INTO history_import_capability_evidence
               (history_import_session_id, movement_id, qualifying_sets, minimum_value, maximum_rpe)
             VALUES (?, ?, ?, ?, ?)`,
            [importSessionId, movementId, evidence.sets, evidence.minimum, evidence.maxRpe],
          );
        }
        if (verified && readinessEligible) {
          const tonnageKg = session.sets.reduce((sum, historySet) => sum + historySet.reps * historySet.loadKg, 0);
          d.executeSync(
            `INSERT INTO import_readiness_daily (date, tonnage_kg, updated_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(date) DO UPDATE SET tonnage_kg = import_readiness_daily.tonnage_kg + excluded.tonnage_kg,
               updated_at_ms = excluded.updated_at_ms`,
            [session.sessionDate, tonnageKg, Date.now()],
          );
        }
      }
      if (verified && readinessEligible && preview.sessions.length > 0) {
        d.executeSync(
          `INSERT INTO import_readiness_daily (date, tonnage_kg, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET tonnage_kg = import_readiness_daily.tonnage_kg + excluded.tonnage_kg,
             updated_at_ms = excluded.updated_at_ms`,
          [localToday(), 0, Date.now()],
        );
      }
      d.executeSync('COMMIT');
      set((state) => ({ movementAvailabilityRevision: state.movementAvailabilityRevision + 1 }));
      if (verified && readinessEligible) {
        for (const date of demoDates(localToday(), 29)) d.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [date]);
        get().refreshVector();
        get().computePrescription([]);
      }
      return { committed: true, duplicate: false, preview };
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* full import remains atomic */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return { committed: false, duplicate: false, preview };
    }
  },

  saveBodyweight: (date, kg) => {
    const d = getDb();
    if (kg === null) {
      d.executeSync('DELETE FROM bodyweight_daily WHERE date = ?', [date]);
      return;
    }
    const safe = Math.round(clamp(kg, 20, 500) * 10) / 10;
    d.executeSync(
      `INSERT INTO bodyweight_daily (date, weight_kg, source, recorded_at_ms)
       VALUES (?, ?, 'manual', ?)
       ON CONFLICT(date) DO UPDATE SET weight_kg = excluded.weight_kg,
         source = 'manual', recorded_at_ms = excluded.recorded_at_ms`,
      [date, safe, Date.now()],
    );
  },

  loadMeasuredHistory: (limit = 90) => rowsOf<{
    date: string; tonnage_kg: number | null; set_count: number | null;
    weight_kg: number | null; rmssd_ms: number | null; resting_hr: number | null;
    asleep_min: number | null;
  }>(getDb().executeSync(
    `WITH dates(date) AS (
       SELECT date FROM v_training_daily_all UNION SELECT date FROM bodyweight_daily
       UNION SELECT date FROM hrv_daily UNION SELECT date FROM sleep_daily
       UNION SELECT date FROM resting_hr_daily
     )
     SELECT dates.date, td.tonnage_kg, td.set_count, bw.weight_kg,
            h.rmssd_ms, COALESCE(rhr.bpm, h.resting_hr) AS resting_hr, sl.asleep_min
     FROM dates
     LEFT JOIN v_training_daily_all td USING (date)
     LEFT JOIN bodyweight_daily bw USING (date)
     LEFT JOIN hrv_daily h USING (date)
     LEFT JOIN resting_hr_daily rhr USING (date)
     LEFT JOIN sleep_daily sl USING (date)
     ORDER BY dates.date DESC LIMIT ?`,
    [Math.round(clamp(limit, 1, 7300))],
  )).map((row) => ({
    date: row.date, tonnageKg: row.tonnage_kg ?? 0, setCount: row.set_count ?? 0,
    bodyweightKg: row.weight_kg, hrvRmssdMs: row.rmssd_ms,
    restingHr: row.resting_hr, sleepMinutes: row.asleep_min,
  })),
  loadCoachDiagnosticContext: () => {
    const today = get().today;
    const row = rowsOf<{ sessions_today: number; trained_days_last_7: number }>(getDb().executeSync(
      `SELECT
         (SELECT COUNT(DISTINCT s.session_id) FROM session s
          WHERE s.session_date = ?
            AND EXISTS (SELECT 1 FROM set_record sr WHERE sr.session_id = s.session_id)) AS sessions_today,
         (SELECT COUNT(DISTINCT s.session_date) FROM session s
          WHERE s.session_date >= ? AND s.session_date <= ?
            AND EXISTS (SELECT 1 FROM set_record sr WHERE sr.session_id = s.session_id)) AS trained_days_last_7`,
      [today, addDaysIso(today, -6), today],
    ))[0];
    return {
      sessionsToday: row?.sessions_today ?? 0,
      trainedDaysLast7: row?.trained_days_last_7 ?? 0,
    };
  },
  loadCoachMovementAccessContext: () => {
    const state = get();
    const facts = loadCapabilityFacts(getDb());
    return {
      edges: facts.edges,
      evidence: facts.evidence,
      attestedEdgeKeys: facts.attestedEdgeKeys,
      safetyExcludedMovementIds: [...safetyExcludedMovementIdsFor(
        state.movements,
        state.profile,
        state.niggles,
      )].sort((a, b) => a - b),
      priorExperienceMovementIds: facts.priorExperienceMovementIds,
    };
  },
  saveSessionNote: (text) => {
    const sessionId = get().lastEndedSessionId;
    const raw = text.trim().slice(0, 1000);
    if (sessionId === null || raw.length === 0) return;
    getDb().executeSync(
      'INSERT INTO session_note (session_id, note, created_at_ms) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET note = excluded.note, created_at_ms = excluded.created_at_ms',
      [sessionId, raw, Date.now()],
    );
  },

  /** Save how the last ended session went (070, 074) and, when one was typed,
   *  its note, in one transaction. A record only: writes session_feel, its
   *  074 side-car session_feel_extra_reason and session_note, and nothing a
   *  prescription, block or progression reads. */
  saveSessionFeel: (draft, note) => {
    const sessionId = get().lastEndedSessionId;
    if (sessionId === null) return 'not_saved';
    // The answer already saved for this session: a reason it holds that the
    // answer's list no longer offers (a row from before the per-answer lists)
    // is kept while the answer is unchanged, so a saved "pain" is never
    // silently dropped. If it cannot be read, nothing is written.
    let saved: SessionFeelRecord | null;
    try {
      saved = readSavedSessionFeel(getDb(), sessionId);
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) });
      return 'not_saved';
    }
    const checked = validateSessionFeel(draft, saved);
    if (!checked.ok) return checked.problem;
    const flag = (reason: SessionFeelReason): number => (checked.record.reasons.includes(reason) ? 1 : 0);
    const typed = note.trim().slice(0, 1000);
    const now = Date.now();
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      // Only a finished session carries an answer.
      const finished = rowsOf<{ present: number }>(d.executeSync(
        'SELECT 1 AS present FROM session_outcome WHERE session_id = ?', [sessionId],
      )).length > 0;
      if (!finished) {
        d.executeSync('ROLLBACK');
        return 'not_saved';
      }
      d.executeSync(
        'INSERT INTO session_feel (session_id, feel, reason_pain, reason_tired, reason_unwell, reason_technique, reason_equipment, reason_time, reason_felt_good, reason_other, recorded_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET feel = excluded.feel, reason_pain = excluded.reason_pain, reason_tired = excluded.reason_tired, reason_unwell = excluded.reason_unwell, reason_technique = excluded.reason_technique, reason_equipment = excluded.reason_equipment, reason_time = excluded.reason_time, reason_felt_good = excluded.reason_felt_good, reason_other = excluded.reason_other, recorded_at_ms = excluded.recorded_at_ms',
        [
          sessionId, checked.record.feel,
          flag('pain'), flag('tired'), flag('unwell'), flag('technique'),
          flag('equipment'), flag('time'), flag('felt_good'), flag('other'),
          now,
        ],
      );
      // Issue #220: the three newer reasons live in the 074 side-car, one row
      // only while at least one of them is chosen.
      if (flag('too_heavy') + flag('too_light') + flag('rested_well') > 0) {
        d.executeSync(
          'INSERT INTO session_feel_extra_reason (session_id, reason_too_heavy, reason_too_light, reason_rested_well) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET reason_too_heavy = excluded.reason_too_heavy, reason_too_light = excluded.reason_too_light, reason_rested_well = excluded.reason_rested_well',
          [sessionId, flag('too_heavy'), flag('too_light'), flag('rested_well')],
        );
      } else {
        d.executeSync('DELETE FROM session_feel_extra_reason WHERE session_id = ?', [sessionId]);
      }
      // The note is stored as typed. An empty note leaves an earlier one alone.
      if (typed.length > 0) {
        d.executeSync(
          'INSERT INTO session_note (session_id, note, created_at_ms) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET note = excluded.note, created_at_ms = excluded.created_at_ms',
          [sessionId, typed, now],
        );
      }
      d.executeSync('COMMIT');
      return null;
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* nothing was written */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return 'not_saved';
    }
  },

  /** Read-only: whether to ask how this session went (it did not go to plan)
   *  and the answer and note already saved for it. Never throws. */
  loadSessionFeel: (sessionId) => {
    const nothing: SessionFeelView = { ask: false, saved: null, note: null };
    try {
      const d = getDb();
      const outcome = rowsOf<{ outcome_kind: string }>(d.executeSync(
        'SELECT outcome_kind FROM session_outcome WHERE session_id = ?', [sessionId],
      ))[0];
      if (outcome === undefined) return nothing;
      const effort = rowsOf<{ rpe: number | null; target_rpe: number | null }>(d.executeSync(
        'SELECT sr.rpe AS rpe, st.target_rpe AS target_rpe FROM set_record sr LEFT JOIN set_target st ON st.set_id = sr.set_id WHERE sr.session_id = ?',
        [sessionId],
      ));
      const ask = shouldAskSessionFeel({
        // An outcome kind this build does not know is, at the least, not "followed the plan".
        outcomeKind: outcome.outcome_kind as SessionOutcomeKind,
        meanRpeDrift: meanRpeDrift(effort.map((row) => ({ rpe: row.rpe, targetRpe: row.target_rpe }))),
      });
      const saved = readSavedSessionFeel(d, sessionId);
      const noteRow = rowsOf<{ note: string }>(d.executeSync(
        'SELECT note FROM session_note WHERE session_id = ?', [sessionId],
      ))[0];
      return { ask, saved, note: noteRow === undefined ? null : noteRow.note };
    } catch {
      // Reading the answer must never block the completion screen.
      return nothing;
    }
  },

  loadSessionSlots: (plannedSessionId) => {
    const slots = rowsOf<{
      slot_index: number; planned_slot_id: number; movement_id: number;
      movement_name: string; sets: number; reps: number; target_rpe: number;
      target_kind: string | null; target_reps: number | null; target_seconds: number | null;
      override_load_kg: number | null; override_reason: string | null;
      autopilot_rpe_delta: number | null; autopilot_set_delta: number | null; autopilot_reason: AutopilotAttributionReason | null;
      athlete_override_source: 'slot_override' | 'routine_assignment' | null;
      athlete_override_mrv: number | null;
      athlete_override_above_mrv: number | null;
      routine_role: RoutineRole | null; lift_family: string | null;
      stress_purpose: RoutineStressPurpose | null; stress_coefficient: number | null;
      equivalent_volume: number | null; stress_dose: number | null;
      routine_adaptations_json: string | null;
      backoff_sets: number | null; backoff_reps: number | null;
      backoff_target_rpe: number | null; backoff_load_multiplier: number | null;
    }>(getDb().executeSync(
      `SELECT sl.slot_index, sl.planned_slot_id, sl.movement_id, m.name AS movement_name,
              sl.sets, sl.reps, sl.target_rpe,
              st.target_kind, st.target_reps, st.target_seconds,
              pa.rpe_delta AS autopilot_rpe_delta, pa.set_delta AS autopilot_set_delta, pa.reason AS autopilot_reason,
              ao.source AS athlete_override_source, ao.mrv_ceiling_sets AS athlete_override_mrv, ao.above_mrv AS athlete_override_above_mrv,
              so.target_load_kg AS override_load_kg, so.reason AS override_reason,
              rd.role AS routine_role, rd.lift_family, rd.stress_purpose,
              rd.stress_coefficient, rd.equivalent_volume, rd.stress_dose,
              rd.adaptations_json AS routine_adaptations_json,
              sb.sets AS backoff_sets, sb.reps AS backoff_reps,
              sb.target_rpe AS backoff_target_rpe, sb.load_multiplier AS backoff_load_multiplier
       FROM planned_slot sl
       JOIN movement m ON m.movement_id = sl.movement_id
       LEFT JOIN planned_slot_target st ON st.planned_slot_id = sl.planned_slot_id
       LEFT JOIN planned_slot_backoff sb ON sb.planned_slot_id = sl.planned_slot_id
       LEFT JOIN planned_slot_autopilot pa ON pa.planned_slot_id = sl.planned_slot_id
       LEFT JOIN planned_slot_athlete_override ao ON ao.planned_slot_id = sl.planned_slot_id
       LEFT JOIN slot_override so ON so.planned_slot_id = sl.planned_slot_id
       LEFT JOIN planned_slot_routine_decision rd ON rd.planned_slot_id = sl.planned_slot_id
       WHERE sl.planned_session_id = ?
         AND sl.planned_slot_id NOT IN (SELECT planned_slot_id FROM planned_slot_disposition WHERE disposition = 'swapped')
       ORDER BY sl.slot_index`,
      [plannedSessionId],
    ));
    return slots.map((sl) => ({
      slotIndex: sl.slot_index,
      plannedSlotId: sl.planned_slot_id,
      movementId: sl.movement_id,
      movementName: sl.movement_name,
      sets: sl.sets,
      reps: sl.reps,
      target: targetFromFields(sl.target_kind, sl.target_reps, sl.target_seconds, sl.reps),
      targetRpe: sl.target_rpe,
      overrideLoadKg: sl.override_load_kg,
      overrideReason: sl.override_reason,
      autopilot: sl.autopilot_reason === null ? undefined : {
        rpeDelta: sl.autopilot_rpe_delta ?? 0,
        setDelta: sl.autopilot_set_delta ?? 0,
        reason: sl.autopilot_reason,
      },
      athleteOverride: sl.athlete_override_source === null ? undefined : {
        source: sl.athlete_override_source,
        mrvCeilingSets: sl.athlete_override_mrv,
        aboveMrv: sl.athlete_override_above_mrv === 1,
      },
      routineDecision: sl.routine_role === null ? undefined : {
        role: sl.routine_role,
        family: sl.lift_family,
        purpose: sl.stress_purpose,
        stressCoefficient: sl.stress_coefficient ?? 0,
        equivalentVolume: sl.equivalent_volume ?? 0,
        stressDose: sl.stress_dose ?? 0,
        adaptations: parseStringArray(sl.routine_adaptations_json),
      },
      backOff: sl.backoff_sets !== null && sl.backoff_reps !== null
        && sl.backoff_target_rpe !== null && sl.backoff_load_multiplier !== null
        ? {
            sets: sl.backoff_sets,
            reps: sl.backoff_reps,
            targetRpe: sl.backoff_target_rpe,
            loadMultiplier: sl.backoff_load_multiplier,
          }
        : undefined,
    }));
  },

  // The active block's already-applied autopilot changes, one row per planned
  // slot. The Plan tab shows them as "Changed in this block".
  // A time-mode movement with a time policy keeps the policy's set count when
  // the block is committed (defaultSetsForTarget), so a row that changed only
  // its sets was never applied and is left out. No logging-mode row means
  // 'reps'; a time-mode row that changed RPE is kept.
  getPendingAutopilotAdjustments: (): PendingAutopilotAdjustment[] => {
    if (db === null) return [];
    const d = db;
    const rows = rowsOf<{
      planned_slot_id: number;
      movement_id: number;
      movement_name: string;
      rpe_delta: number;
      applied_set_delta: number;
      reason: string;
    }>(d.executeSync(`
      SELECT pa.planned_slot_id,
             sl.movement_id,
             m.name AS movement_name,
             pa.rpe_delta,
             -- A time-policy movement keeps the policy's set count at commit
             -- (defaultSetsForTarget), so its stored set delta was not applied.
             CASE WHEN COALESCE(lm.mode, 'reps') = 'time' AND tp.movement_id IS NOT NULL
                  THEN 0 ELSE pa.set_delta END AS applied_set_delta,
             pa.reason
      FROM planned_slot_autopilot pa
      JOIN planned_slot sl ON sl.planned_slot_id = pa.planned_slot_id
      JOIN movement m ON m.movement_id = sl.movement_id
      JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
      JOIN training_block tb ON tb.block_id = ps.block_id
      LEFT JOIN movement_logging_mode lm ON lm.movement_id = sl.movement_id
      LEFT JOIN movement_time_policy tp ON tp.movement_id = sl.movement_id
      WHERE tb.status = 'active'
        AND NOT (COALESCE(lm.mode, 'reps') = 'time'
                 AND tp.movement_id IS NOT NULL
                 AND pa.rpe_delta = 0
                 AND pa.set_delta <> 0)
      ORDER BY ps.session_date, sl.slot_index, pa.planned_slot_id
    `));
    return rows.map((r) => ({
      plannedSlotId: r.planned_slot_id,
      movementId: r.movement_id,
      movementName: r.movement_name,
      rpeDelta: r.rpe_delta,
      setDelta: r.applied_set_delta,
      reason: r.reason,
    }));
  },

  recordedDurationsForFocus: (focus, limit = 5): number[] => {
    if (db === null) return [];
    // Only FINALIZED sessions carry a duration: endSession stamps
    // session.duration_min inside the same transaction that persists the
    // outcome, so a NOT NULL duration is proof the session actually ended.
    // Joining through session_origin keeps this to sessions that really came
    // from a planned session of this focus — an ad-hoc session has no
    // source_planned_session_id and is correctly excluded, because it is not
    // evidence about how long THIS kind of planned session takes.
    const rows = rowsOf<{ duration_min: number }>(db.executeSync(
      `SELECT s.duration_min
         FROM session s
         JOIN session_origin so ON so.session_id = s.session_id
         JOIN planned_session ps ON ps.planned_session_id = so.source_planned_session_id
         LEFT JOIN planned_session_focus_ext psfe ON psfe.planned_session_id = ps.planned_session_id
        WHERE COALESCE(psfe.focus, ps.focus) = ?
          AND s.duration_min IS NOT NULL
        ORDER BY s.session_id DESC
        LIMIT ?`,
      [focus, limit],
    ));
    return rows.map((r) => r.duration_min).filter((d) => Number.isFinite(d) && d > 0);
  },

  loadSessionSummaryFacts: (sessionId: number) => {
    const d = getDb();
    const sessionRow = rowsOf<{ duration_min: number | null }>(d.executeSync(
      'SELECT duration_min FROM session WHERE session_id = ?',
      [sessionId],
    ))[0];
    const setRows = rowsOf<{
      set_id: number; movement_id: number; movement_name: string; reps: number; load_kg: number;
      time_s: number | null; session_plan_slot_id: number | null; planned_sets: number | null;
      rpe: number | null;
      swapped_to_name: string | null;
    }>(d.executeSync(
      // Sol R4 F4: the slot identity is read so the planned-set denominator is
      // attributed per SLOT, never copied onto every movement a slot held.
      // Walk 2 (W2-6): rows come in logging order, so the summary lists the
      // exercises in the order they were done, not by movement id.
      `SELECT sr.movement_id, m.name AS movement_name, sr.reps, sr.load_kg,
              tm.value AS time_s, st.session_plan_slot_id,
              COALESCE(spc.original_planned_sets, sps.planned_sets) AS planned_sets,
              CASE WHEN spc.original_planned_sets IS NOT NULL THEN rm.name END AS swapped_to_name,
              sr.rpe, sr.set_id
         FROM set_record sr
         JOIN movement m ON m.movement_id = sr.movement_id
         LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
         LEFT JOIN set_target st ON st.set_id = sr.set_id
         LEFT JOIN session_plan_slot sps
              ON sps.session_plan_slot_id = st.session_plan_slot_id
         LEFT JOIN session_plan_slot_planned_count spc ON spc.session_plan_slot_id = sps.session_plan_slot_id
         LEFT JOIN session_plan_slot_replacement spsr ON spsr.session_plan_slot_id = sps.session_plan_slot_id
         LEFT JOIN session_plan_slot rsps ON rsps.session_plan_slot_id = spsr.replaced_by_session_plan_slot_id
         LEFT JOIN movement rm ON rm.movement_id = rsps.movement_id
        WHERE sr.session_id = ?
        ORDER BY sr.set_id`,
      [sessionId],
    ));
    const previousRows = rowsOf<{
      movement_id: number; reps: number; load_kg: number; session_id: number;
    }>(d.executeSync(
      // R1/D3: candidates from strictly earlier sessions only. The store's
      // session_id is the persisted insert order and the deterministic
      // tiebreaker; the summary picks the LATEST eligible session from these
      // rows and never combines maxima across sessions.
      `SELECT sr.movement_id, sr.reps, sr.load_kg, sr.session_id
         FROM set_record sr
        WHERE sr.session_id < ?
          AND sr.movement_id IN (SELECT movement_id FROM set_record WHERE session_id = ?)
        ORDER BY sr.session_id, sr.set_index`,
      [sessionId, sessionId],
    ));
    // Android walk 2026-11-03 (ux-8): a skipped exercise belongs in the
    // record of the session; it was left out because it has no sets.
    // Owner ruling (PR #116, PROMPT_LEDGER.md Entry 0300; the original
    // 2026-11-03 Entry 0286 is unrecovered, issue #297): this display read is
    // the one reader of 071 session_skipped_slot. No engine reads it.
    // Walk 2 (W2-1): a swap rewrites sps.movement_id and keeps the planned
    // one in original_movement_id; the line names the planned movement.
    const skippedRows = rowsOf<{
      session_plan_slot_id: number; movement_id: number; current_movement_id: number;
      movement_name: string; planned_sets: number;
    }>(d.executeSync(
      `SELECT k.session_plan_slot_id, COALESCE(sps.original_movement_id, sps.movement_id) AS movement_id,
              sps.movement_id AS current_movement_id, m.name AS movement_name, sps.planned_sets
         FROM session_skipped_slot k
         JOIN session_plan_slot sps ON sps.session_plan_slot_id = k.session_plan_slot_id
         JOIN movement m ON m.movement_id = COALESCE(sps.original_movement_id, sps.movement_id)
        WHERE sps.session_id = ?
        ORDER BY sps.slot_index`,
      [sessionId],
    ));
    const reportRows = rowsOf<{ region: string; severity: number }>(d.executeSync(
      `SELECT n.region, n.severity
         FROM niggle n
         JOIN session s ON s.session_id = ?
         LEFT JOIN session_outcome o ON o.session_id = s.session_id
        WHERE s.started_at_ms IS NOT NULL
          AND n.reported_at_ms >= s.started_at_ms
          AND n.reported_at_ms <= COALESCE(o.finalized_at_ms, s.started_at_ms + CAST(COALESCE(s.duration_min, 0) * 60000 AS INTEGER))
        ORDER BY n.reported_at_ms, n.id`,
      [sessionId],
    ));
    // #302 Bug 7: an unslotted set is counted at most once across skipped slots
    // sharing the same movement, rather than repeating the same set per slot.
    const claimedSetIds = new Set<number>();
    const skippedExercises = skippedRows.map((row) => {
      const sets = setRows.filter((set) => {
        if (claimedSetIds.has(set.set_id)) return false;
        const matches = set.session_plan_slot_id != null
          ? set.session_plan_slot_id === row.session_plan_slot_id
          : set.movement_id === row.movement_id || set.movement_id === row.current_movement_id;
        if (matches) claimedSetIds.add(set.set_id);
        return matches;
      });
      const loggedAs: string[] = [];
      for (const set of sets) {
        if (set.movement_id !== row.movement_id && !loggedAs.includes(set.movement_name)) loggedAs.push(set.movement_name);
      }
      return { name: row.movement_name, plannedSets: row.planned_sets, loggedSets: sets.length, loggedAs };
    });
    return {
      durationMin: sessionRow?.duration_min ?? null,
      reports: reportRows.map((row) => ({ region: row.region, severity: row.severity })),
      skippedExercises,
      exercises: groupSummaryExercises(setRows.map((row) => ({
        movementId: row.movement_id,
        movementName: row.movement_name,
        reps: row.reps,
        loadKg: row.load_kg,
        timeS: row.time_s,
        // Issue #230: the top set names the effort logged with it.
        rpe: row.rpe,
        sessionPlanSlotId: row.session_plan_slot_id,
        plannedSets: row.planned_sets,
        swappedToMovementName: row.swapped_to_name,
      }))),
      previousSets: previousRows.map((r) => ({
        movementId: r.movement_id, reps: r.reps, loadKg: r.load_kg, sessionId: r.session_id,
      })),
    };
  },

  refreshVector: (today = localToday()) => {
    if (get().status !== 'ready') return;
    const d = getDb();
    const vector =
      rowsOf<StateVectorRow>(
        d.executeSync('SELECT * FROM state_vector WHERE date = ?', [today]),
      )[0] ?? null;
    const trend = rowsOf<TrendPoint>(
      d.executeSync(
        `SELECT date, readiness_score FROM state_vector
         WHERE date >= date(?, '-13 days') ORDER BY date`,
        [today],
      ),
    );
    set({ vector, trend, today });
  },

  freeFormStartIsEmpty: () => freeFormStartIsEmpty(),

  startSession: (repeatPlanned, plannedSessionId) => {
    // Audit A2: double-start would orphan the first session's rows.
    if (get().session !== null) return;
    get().rolloverDay();
    const triageNow = get().lastTriage;
    if (triageNow !== null && triageNow.kind === 'matched' && triageNow.directive.halt) return;
    const today = localToday();
    const startedAtMs = Date.now();
    const d = getDb();
    // Issue 191: an earlier workout the app never closed is resolved by the
    // athlete first. It is never closed silently here.
    if (earlierOpenSessionEntries(d, today, null).length > 0) {
      set({ error: EARLIER_OPEN_SESSION_START_MESSAGE });
      return;
    }

    const { prescription, movements, profile, uiPreferences } = get();
    // #228: an off-plan start names an unfinished planned session of this
    // block; it is loaded exactly as today's plan is and then passes the same
    // access, routine and support checks below.
    const offPlanRow = plannedSessionId === undefined || plannedSessionId === get().todayPlan?.plannedSessionId
      ? null
      : get().blockSessions.find((row) => row.plannedSessionId === plannedSessionId && row.completionStatus === null) ?? null;
    if (plannedSessionId !== undefined && plannedSessionId !== get().todayPlan?.plannedSessionId && offPlanRow === null) {
      set({ error: 'That planned session is finished or no longer in your plan, so it was not started.' });
      return;
    }
    const todayPlan: TodayPlan | null = offPlanRow === null ? get().todayPlan : {
      plannedSessionId: offPlanRow.plannedSessionId,
      focus: offPlanRow.focus,
      phase: offPlanRow.phase,
      slots: get().loadSessionSlots(offPlanRow.plannedSessionId),
      routineStress: readPlannedRoutineStress(d, offPlanRow.plannedSessionId),
    };
    const alreadyPlannedToday = todayPlan !== null ? rowsOf<{ c: number }>(d.executeSync(
      `SELECT COUNT(*) AS c FROM session_origin
       WHERE source_planned_session_id = ?`,
      [todayPlan.plannedSessionId]
    ))[0]?.c ?? 0 : 0;
    // An unfinished session named for an off-plan start is always taken
    // forward, even if it was opened before and not finished.
    const consumePlan = todayPlan !== null
      && (offPlanRow !== null || alreadyPlannedToday === 0 || repeatPlanned === true);
    const planToConsume = consumePlan ? todayPlan : null;
    const executionContext: ExecutableMovementAccessContext = planToConsume === null
      ? 'weight_room'
      : accessContextForBlockFocus(planToConsume.focus as BlockFocus);
    const availabilityVerdicts = capabilityMovementAvailability(
      d,
      movements,
      profile,
      executionContext,
      new Set(get().activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, get().niggles),
    );
    const capabilityAvailable = new Set(
      availabilityVerdicts.filter((row) => row.state === 'available').map((row) => row.movementId),
    );
    if (planToConsume !== null && planToConsume.slots.some((slot) =>
      slotOutsideAccessBoundary(slot, movements, profile, executionContext, capabilityAvailable)
    )) {
      const startConflict = classifySlotsAccessConflict(
        planToConsume.slots, movements, profile, executionContext, availabilityVerdicts,
      );
      set({
        error: startConflict === 'non_equipment'
          ? NON_EQUIPMENT_ACCESS_CONFLICT_MESSAGE
          : "Today's workout includes a movement your current equipment does not cover. Update today's workout before starting.",
      });
      return;
    }
    if (planToConsume !== null) {
      const routineProvenance = rowsOf<{
        routine_template_id: number | null; routine_day_index: number | null;
      }>(d.executeSync(
        `SELECT psm.routine_template_id, prc.routine_day_index
           FROM planned_session_method psm
           LEFT JOIN planned_session_routine_context prc
             ON prc.planned_session_id = psm.planned_session_id
          WHERE psm.planned_session_id = ?`,
        [planToConsume.plannedSessionId],
      ))[0];
      // The snapshot survives template deletion, so row existence is the
      // durable routine provenance—not a still-live routine_template_id.
      if (routineProvenance !== undefined && profile.training_age === 'beginner') {
        set({ error: 'Standalone routines unlock after the Beginner stage. Generated training remains available.' });
        return;
      }
      if (routineProvenance !== undefined) {
        if (routineProvenance.routine_day_index === null && routineProvenance.routine_template_id === null) {
          set({ error: 'This routine\'s source template no longer exists, so its role eligibility cannot be verified. Rebuild it before starting.' });
          return;
        }
        if (routineProvenance.routine_day_index !== null
            && (planToConsume.routineStress === null
              || planToConsume.routineStress.familyDecisions.length === 0)) {
          set({ error: 'This routine\'s frozen stress review is missing or invalid. Edit and refreeze it before starting.' });
          return;
        }
        const frozenTemplateRoles = routineProvenance.routine_day_index !== null
          ? rowsOf<{ movement_id: number; role: RoutineRole; legacy_role_allowed: number }>(d.executeSync(
              `SELECT ps.movement_id, rd.role,
                      CASE WHEN legacy.planned_slot_id IS NULL THEN 0 ELSE 1 END
                        AS legacy_role_allowed
                 FROM planned_slot ps
                 JOIN planned_slot_routine_decision rd USING (planned_slot_id)
                 LEFT JOIN planned_slot_legacy_role_allowance legacy
                   ON legacy.planned_slot_id = ps.planned_slot_id
                  AND legacy.role = rd.role
                 WHERE ps.planned_session_id = ? ORDER BY ps.slot_index`,
              [planToConsume.plannedSessionId],
            ))
          : routineProvenance.routine_template_id === null
            ? []
            : rowsOf<{ movement_id: number; role: RoutineRole; legacy_role_allowed: number }>(d.executeSync(
                `SELECT slot.movement_id, slot.role,
                        CASE WHEN legacy.routine_template_id IS NULL THEN 0 ELSE 1 END
                          AS legacy_role_allowed
                   FROM routine_template_slot slot
                   LEFT JOIN routine_template_legacy_role_allowance legacy
                     ON legacy.routine_template_id = slot.routine_template_id
                    AND legacy.day_index = slot.day_index
                    AND legacy.movement_id = slot.movement_id
                    AND legacy.role = slot.role
                  WHERE slot.routine_template_id = ?
                  ORDER BY slot.day_index, slot.slot_index`,
                [routineProvenance.routine_template_id],
              ));
        const currentRoleEligibility = routineRoleEligibility(d);
        if (!isRoutineRoleSnapshotExecutable(
          planToConsume.slots.map((slot) => slot.movementId),
          frozenTemplateRoles.map((row) => ({
            movementId: row.movement_id,
            role: row.role,
            legacyRoleAllowed: row.legacy_role_allowed === 1,
          })),
          currentRoleEligibility,
        )) {
          set({ error: 'This routine no longer satisfies its current movement-role policy. Edit and refreeze it before starting.' });
          return;
        }
        const planningContract = routinePlanningContract(d);
        const plannedMovementIds = new Set(planToConsume.slots.map((slot) => slot.movementId));
        const resolvedFrozenPlanRoles = new Map<number, {
          movement_id: number; role: RoutineRole; legacy_role_allowed: number;
        }>();
        for (const row of frozenTemplateRoles) {
          if (!plannedMovementIds.has(row.movement_id)) continue;
          const existing = resolvedFrozenPlanRoles.get(row.movement_id);
          if (existing === undefined) {
            resolvedFrozenPlanRoles.set(row.movement_id, row);
          } else if (existing.role === row.role && row.legacy_role_allowed === 1) {
            resolvedFrozenPlanRoles.set(row.movement_id, {
              ...existing, legacy_role_allowed: 1,
            });
          }
        }
        const frozenPlanRoles = [...resolvedFrozenPlanRoles.values()];
        const majorMovementIds = frozenPlanRoles
          .filter((row) => row.role === 'major')
          .map((row) => row.movement_id);
        if (frozenPlanRoles.some((row) => row.legacy_role_allowed !== 1
          && !contextualRoutineRoles(
            row.movement_id,
            majorMovementIds,
            planningContract.liftFamilies,
            planningContract.assistance,
            currentRoleEligibility,
          ).has(row.role))) {
          set({ error: 'This routine no longer satisfies its current lift-family role contract. Edit and refreeze it before starting.' });
          return;
        }
      }
    }
    const originKind = consumePlan ? 'planned' : 'free_form';

    const todaysVector = prescription !== null && prescription.forDate === today
      ? prescription.vector
      : null;
    const setDelta = todaysVector?.set_modifier ?? 0;

    let sessionPlan: PlanSlot[];
    if (consumePlan) {
      sessionPlan = planToConsume!.slots.map((sl) => {
        // Timed policies and complete-microcycle routine analysis both own a
        // hard upper dose. Readiness may ease either prescription, but a good
        // day cannot silently grow it past the frozen bound.
        const adjusted = applyPrescriptionToSlot(sl, todaysVector);
        const adjustedBackOff = adjusted.backOff !== undefined && sl.target.kind === 'reps' && adjusted.sets > 1
          ? { ...adjusted.backOff, sets: Math.min(adjusted.backOff.sets, adjusted.sets - 1) }
          : undefined;
        return {
          sessionPlanSlotId: 0,
          movementId: sl.movementId,
          plannedSets: adjusted.sets,
          plannedReps: sl.target.kind === 'reps' ? sl.target.reps : null,
          target: sl.target,
          provenanceKind: 'planned' as const,
          targetRpe: adjusted.targetRpe,
          sourcePlannedSlotId: sl.plannedSlotId,
          originalMovementId: null,
          originalSessionDate: today,
          overrideLoadKg: sl.overrideLoadKg,
          overrideReason: sl.overrideReason,
          replacedBySessionPlanSlotId: null,
          backOff: adjustedBackOff,
        };
      });
    } else {
      const plannedSets = Math.round(clamp(3 + setDelta, 1, 6));
      sessionPlan = seedFreeFormSessionPlan(d, movements, profile, capabilityAvailable, plannedSets);
    }

    // Preparation for THIS frozen plan, built before the transaction so the
    // protocol and the session row are inserted together or not at all.
    const preparationSessionType: WarmupSessionType = planToConsume !== null && isWarmupSessionType(planToConsume.focus)
      ? planToConsume.focus
      : planToConsume !== null
        ? 'default'
        : 'free_form';
    const preparationSessionOverride: WarmupSessionOverride | null = planToConsume !== null
      ? (readPlannedSessionWarmupOverrides(d)[planToConsume.plannedSessionId] ?? null)
      : get().freeFormWarmupOverride;
    const preparationProtocol = buildSessionPreparationProtocol({
      d, sessionPlan, movements, profile,
      accessContext: executionContext,
      capabilityAvailable,
      niggles: get().niggles,
      readinessReduced: isPrescriptionReduced(todaysVector, profile),
      sessionType: preparationSessionType,
      sessionOverride: preparationSessionOverride,
    });
    // Preparation drills answer to the same support decision as the main plan.
    const supportIds = [...sessionPlan.map((slot) => slot.movementId),
      ...preparationProtocol.items.flatMap((item) => item.movementId === null ? [] : [item.movementId])];
    const sessionCandidateIdentity = planToConsume === null
      ? `unplanned-session:${today}:${supportMovementIdentity(supportIds)}`
      : `planned-session:${planToConsume.plannedSessionId}`;
    if (!get().requireTrainingSupport('session-start', supportIds, sessionCandidateIdentity)) return;
    d.executeSync('BEGIN');
    try {
      if (!get().requireTrainingSupport('session-start-commit', supportIds, sessionCandidateIdentity)) throw new Error(get().error ?? SUPPORT_HELD_MESSAGE);
      d.executeSync(
        'INSERT INTO session (micro_cycle_id, session_date, started_at_ms) VALUES (NULL, ?, ?)',
        [today, startedAtMs],
      );
      const sessionId = rowsOf<{ id: number }>(
        d.executeSync('SELECT last_insert_rowid() AS id'),
      )[0]!.id;

      d.executeSync(
        'INSERT INTO session_origin (session_id, origin_kind, source_planned_session_id) VALUES (?, ?, ?)',
        [sessionId, originKind, planToConsume?.plannedSessionId ?? null],
      );

      const updatedSessionPlan: PlanSlot[] = [];
      for (let i = 0; i < sessionPlan.length; i++) {
        const sl = sessionPlan[i];
        d.executeSync(
          `INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date, override_load_kg, override_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [sessionId, i, sl.movementId, sl.plannedSets, sl.plannedReps, sl.provenanceKind, sl.targetRpe, sl.sourcePlannedSlotId, sl.originalMovementId, sl.originalSessionDate, sl.overrideLoadKg, sl.overrideReason],
        );
        const slotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        d.executeSync(
          `INSERT INTO session_slot_target (session_plan_slot_id, target_kind, target_reps, target_seconds)
           VALUES (?, ?, ?, ?)`,
          [
            slotId,
            sl.target.kind,
            sl.target.kind === 'reps' ? sl.target.reps : null,
            sl.target.kind === 'time' ? sl.target.seconds : null,
          ],
        );
        if (sl.backOff !== undefined && sl.backOff.sets > 0) {
          d.executeSync(
            `INSERT INTO session_slot_backoff (session_plan_slot_id, sets, reps, target_rpe, load_multiplier)
             VALUES (?, ?, ?, ?, ?)`,
            [slotId, sl.backOff.sets, sl.backOff.reps, sl.backOff.targetRpe, sl.backOff.loadMultiplier],
          );
        }
        updatedSessionPlan.push({
          ...sl,
          sessionPlanSlotId: slotId,
        });
      }

      const sessionMode = modeForNewSession(uiPreferences, profile);
      const runner = startRunner(
        runnerSlotsForPlan(updatedSessionPlan, movements),
        { tier: profile.training_age, startedAtMs },
      );
      persistRunnerCheckpoint(d, sessionId, sessionMode, runner);
      // Every live start path arrives here: planned, routine, free-form, sport
      // day, guided and self-directed. The protocol is frozen in THIS
      // transaction, so a session can never exist without it — including an
      // empty free-form session, whose runner starts already 'complete'.
      const preparation = insertSessionPreparation(d, {
        sessionId,
        startedAtMs,
        instanceId: `prep-${sessionId}-${startedAtMs}-${Math.floor(Math.random() * 1e9).toString(36)}`,
        protocol: preparationProtocol,
      });
      for (const sl of updatedSessionPlan) {
        if (sl.provenanceKind === 'day_swapped' && sl.sourcePlannedSlotId !== null) {
          d.executeSync(
            `INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id)
             VALUES (?, 'swapped', ?)
             ON CONFLICT(planned_slot_id) DO UPDATE SET disposition = excluded.disposition, session_id = excluded.session_id`,
            [sl.sourcePlannedSlotId, sessionId]
          );
        }
      }

      if (consumePlan) {
        for (const sl of planToConsume!.slots) {
          d.executeSync(
            `INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id)
             VALUES (?, 'consumed', ?)
             ON CONFLICT(planned_slot_id) DO UPDATE SET disposition = excluded.disposition, session_id = excluded.session_id`,
            [sl.plannedSlotId, sessionId]
          );
        }
      }

      d.executeSync('COMMIT');

      set({
        session: { sessionId, date: today, startedAtMs, sets: [] },
        sessionPlan: updatedSessionPlan,
        sessionMode,
        preparation,
        activeSessionAccessContext: executionContext,
        ...(planToConsume === null ? { freeFormWarmupOverride: null } : {}),
        ...runnerSelection(runner),
      });
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* fail silent */ }
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  selectMovement: (movementId) => {
    const { sessionPlan } = get();
    const slot = sessionPlan.find((s) => s.movementId === movementId && (s.replacedBySessionPlanSlotId === null || s.replacedBySessionPlanSlotId === undefined));
    if (slot === undefined && sessionPlan.some((s) => s.movementId === movementId)) return;
    set({
      activeMovementId: movementId,
      activeSessionPlanSlotId: slot ? slot.sessionPlanSlotId : null,
    });
  },

  selectMovementSlot: (sessionPlanSlotId) => {
    const { sessionPlan, session, runner, sessionMode } = get();
    const slotIndex = sessionPlan.findIndex((slot) => slot.sessionPlanSlotId === sessionPlanSlotId);
    const slot = slotIndex >= 0 ? sessionPlan[slotIndex] : undefined;
    if (slot === undefined) return;
    if (slot.replacedBySessionPlanSlotId !== null && slot.replacedBySessionPlanSlotId !== undefined) return;
    if (!get().requireTrainingSupport('select-slot', [slot.movementId],
      `session:${session?.sessionId ?? 'draft'}:slot:${sessionPlanSlotId}:movement:${slot.movementId}`)) return;
    if (runner === null || session === null || sessionMode === null) {
      set({ activeSessionPlanSlotId: sessionPlanSlotId, activeMovementId: slot.movementId });
      return;
    }
    const current = currentRunnerSlot(runner);
    if (runner.phase !== 'working') {
      set({ error: 'Finish or skip the current rest before changing exercises.' });
      return;
    }
    if (sessionMode === 'guided' && current?.sessionPlanSlotId !== sessionPlanSlotId) {
      set({ error: 'Guided mode keeps the next exercise in order.' });
      return;
    }
    const loggedForSlot = session.sets.filter((setRow) => setRow.session_plan_slot_id === sessionPlanSlotId).length;
    if (loggedForSlot >= slot.plannedSets) {
      set({ error: 'That exercise is already complete.' });
      return;
    }
    if (sessionMode === 'self_directed' && current?.sessionPlanSlotId !== sessionPlanSlotId) {
      const nextRunner: RunnerState = {
        ...runner,
        slotIndex,
        setIndex: loggedForSlot + 1,
        phase: 'working',
        restSecondsTarget: 0,
        restStartedAtMs: null,
        restRpe: null,
        substitutionOfferedForSessionPlanSlotId: null,
        updatedAtMs: Date.now(),
      };
      const d = getDb();
      d.executeSync('BEGIN');
      try {
        persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
        d.executeSync('COMMIT');
      } catch (error) {
        try { d.executeSync('ROLLBACK'); } catch { /* no partial selection */ }
        set({ error: error instanceof Error ? error.message : String(error) });
        return;
      }
      set({ ...runnerSelection(nextRunner), substitution: null });
      return;
    }
    set({ activeSessionPlanSlotId: sessionPlanSlotId, activeMovementId: slot.movementId });
  },

  advanceRunnerRest: () => {
    const supportState = get();
    if (!get().requireTrainingSupport('rest-to-work', runnerCurrentMovementIds(supportState.runner),
      `session:${supportState.session?.sessionId ?? 'none'}`)) return;
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'REST_ELAPSED', atMs: Date.now() });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set(runnerSelection(nextRunner));
  },

  skipRunnerRest: () => {
    const supportState = get();
    if (!get().requireTrainingSupport('skip-rest', runnerCurrentMovementIds(supportState.runner),
      `session:${supportState.session?.sessionId ?? 'none'}`)) return;
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'SKIP_REST', atMs: Date.now() });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set(runnerSelection(nextRunner));
  },

  setRunnerRestOverride: (seconds) => {
    const supportState = get();
    if (!get().requireTrainingSupport('rest-override', runnerCurrentMovementIds(supportState.runner),
      `session:${supportState.session?.sessionId ?? 'none'}`)) return;
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'SET_REST_OVERRIDE', atMs: Date.now(), seconds });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set(runnerSelection(nextRunner));
  },

  runnerThumbsDown: () => {
    const { session, runner, sessionMode } = get();
    const current = runner === null ? null : currentRunnerSlot(runner);
    if (session === null || runner === null || sessionMode === null || current === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'THUMBS_DOWN', atMs: Date.now() });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO movement_preference (movement_id, preference, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(movement_id) DO UPDATE SET preference = excluded.preference, updated_at_ms = excluded.updated_at_ms`,
        [current.movementId, MOVEMENT_PREFERENCE.AVOID, Date.now()],
      );
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial feedback */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set({
      ...runnerSelection(nextRunner),
      movements: get().movements.map((movement) => movement.movement_id === current.movementId
        ? { ...movement, preference: MOVEMENT_PREFERENCE.AVOID }
        : movement),
    });
    get().openSubstitution(current.movementId);
  },

  runnerDeclineSubstitution: () => {
    const supportState = get();
    if (!get().requireTrainingSupport('decline-substitution', runnerCurrentMovementIds(supportState.runner),
      `session:${supportState.session?.sessionId ?? 'none'}:slot:${supportState.activeSessionPlanSlotId ?? 'none'}`)) return;
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'DECLINE_SUBSTITUTION', atMs: Date.now() });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set({ ...runnerSelection(nextRunner), substitution: null });
  },

  runnerSkipSlot: () => {
    const supportState = get();
    const skippedAtMs = Date.now();
    const previewRunner = supportState.runner === null
      ? null
      : advanceSessionRunner(supportState.runner, { kind: 'SKIP_SLOT', atMs: skippedAtMs });
    const destinationSlot = previewRunner === null ? null : currentRunnerSlot(previewRunner);
    // Skipping the final slot completes the session: there is no destination to
    // advise on, and ending must stay reachable under a hold.
    const completesSession = previewRunner !== null && destinationSlot === null;
    if (!completesSession && !get().requireTrainingSupport('skip-to-next-slot', destinationSlot === null ? undefined : [destinationSlot.movementId],
      `session:${supportState.session?.sessionId ?? 'none'}:slot:${destinationSlot?.sessionPlanSlotId ?? 'complete'}`)) return;
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const nextRunner = advanceSessionRunner(runner, { kind: 'SKIP_SLOT', atMs: skippedAtMs });
    if (nextRunner === runner) return;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set({ ...runnerSelection(nextRunner), substitution: null });
  },

  runnerHalt: (reason = 'manual') => {
    const { session, runner, sessionMode } = get();
    if (session === null || runner === null || sessionMode === null) return;
    const haltAtMs = Date.now();
    const nextRunner = advanceSessionRunner(runner, { kind: 'HALT', atMs: haltAtMs, reason });
    const d = getDb();
    // A halt also closes an open preparation protocol as "stopped" — even when
    // the runner has nothing left to halt (an empty free-form session is
    // already 'complete'), so stopping during preparation is always recorded.
    const runnerChanged = nextRunner !== runner;
    if (!runnerChanged && !preparationOpenForSession(d, session.sessionId)) return;
    d.executeSync('BEGIN');
    try {
      if (runnerChanged) persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
      stopOpenSessionPreparation(d, session.sessionId, haltAtMs);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial checkpoint */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    set({
      ...(runnerChanged ? runnerSelection(nextRunner) : {}),
      preparation: readSessionPreparation(d, session.sessionId),
    });
  },

  beginPreparation: (expectedRevision) => {
    mutatePreparation(expectedRevision, (d, preparation, nowMs) =>
      beginSessionPreparation(d, preparation, expectedRevision, nowMs));
  },

  recordPreparationItem: (itemIndex, write, expectedRevision) => {
    const state = get();
    const { session, preparation } = state;
    if (session === null || preparation === null || preparation.sessionId !== session.sessionId) return;
    const item = preparation.protocol?.items[itemIndex];
    let effective: PreparationItemWrite = write;
    let restriction: string | null = null;
    // Execution-time recheck. The protocol was frozen at session start; a hold,
    // a capability change or a niggle reported since then must still stop the
    // item from being performed. Skipping or substituting needs no recheck.
    if (item !== undefined && (write.status === 'done' || write.status === 'modified')) {
      get().refreshNiggles();
      const live = get();
      const restrictedJoints = activeNiggleJoints(live.profile, live.niggles);
      if (item.movementId === null) {
        if (preparationItemJoints(item.itemId).some((joint) => restrictedJoints.has(joint))) {
          restriction = 'This preparation drill loads an area with an active niggle, so it is withheld.';
        }
      } else if (PREPARATION_HELD_MOVEMENT_IDS.has(item.movementId)) {
        restriction = 'This movement is on hold, so its preparation is withheld.';
      } else if (supportDecision([item.movementId]).status !== 'available') {
        restriction = 'This movement is on hold under your training support settings, so its preparation is withheld.';
      } else {
        const accessContext = executionContextForState(live);
        const verdict = accessContext === null ? undefined : capabilityMovementAvailability(
          getDb(), live.movements, live.profile, accessContext,
          new Set(live.activePriorExperienceMovementIds),
          safetyExcludedMovementIdsFor(live.movements, live.profile, live.niggles),
        ).find((candidate) => candidate.movementId === item.movementId);
        // Fail closed: a missing verdict is unverifiable, not permission.
        if (verdict?.state !== 'available') {
          restriction = 'This movement is not currently available to you, so its preparation is withheld.';
        }
      }
      if (restriction !== null) effective = { status: 'withheld', reasonCode: 'restricted_at_execution' };
    }
    const applied = mutatePreparation(expectedRevision, (d, current, nowMs) =>
      recordSessionPreparationItem(d, current, expectedRevision, itemIndex, effective, nowMs));
    if (applied && restriction !== null) set({ error: restriction });
  },

  finishPreparation: (outcome, expectedRevision) => {
    const { session, preparation } = get();
    if (session === null || preparation === null || preparation.sessionId !== session.sessionId) return;
    if (isTerminalPreparationStatus(preparation.status)) return;
    if (outcome === 'already_warm') {
      mutatePreparation(expectedRevision, (d, current, nowMs) =>
        finishSessionPreparation(d, current, expectedRevision, 'already_warm', nowMs));
      return;
    }
    // The outcome is DERIVED from the recorded items so it cannot overstate
    // what was done: "completed" only when every item was done as written.
    // Items never recorded count as not performed.
    const derived = resolvePreparationOutcome(preparation.items.map((item) =>
      item.status === 'pending' ? 'skipped' : item.status));
    if (outcome === 'finished' && derived === null) {
      set({ error: 'Nothing in preparation is recorded as done. Choose "I am already warm" or "Skip preparation" instead.' });
      return;
    }
    const resolved = derived ?? 'skipped';
    mutatePreparation(expectedRevision, (d, current, nowMs) =>
      finishSessionPreparation(d, current, expectedRevision, resolved, nowMs, true));
  },

  loadSessionPreparation: (sessionId) => readPreparationSummary(getDb(), sessionId),

  refreshWarmupPresets: () => {
    const d = getDb();
    set({
      warmupPresets: readWarmupPresets(d),
      warmupSessionTypeAssignments: readWarmupSessionTypeAssignments(d),
      plannedSessionWarmupOverrides: readPlannedSessionWarmupOverrides(d),
    });
  },

  saveWarmupPreset: (draft, presetId = null, expectedContextRevision) => {
    if (get().status !== 'ready') return false;
    if (expectedContextRevision !== undefined && expectedContextRevision !== athleteContextRevision) {
      return false;
    }
    const d = getDb();
    const nowMs = Date.now();
    d.executeSync('BEGIN');
    try {
      const result = saveWarmupPresetInDb(d, { presetId, draft, nowMs });
      if (!result.ok) {
        d.executeSync('ROLLBACK');
        set({ error: result.error });
        return false;
      }
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* ignore */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ warmupPresets: readWarmupPresets(d), error: null });
    return true;
  },

  deleteWarmupPreset: (presetId) => {
    if (get().status !== 'ready') return false;
    const d = getDb();
    d.executeSync('BEGIN');
    try {
      deleteWarmupPresetInDb(d, presetId);
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* ignore */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    const currentFreeForm = get().freeFormWarmupOverride;
    const nextFreeForm = currentFreeForm?.mode === 'preset' && currentFreeForm.presetId === presetId
      ? null
      : currentFreeForm;
    set({
      warmupPresets: readWarmupPresets(d),
      warmupSessionTypeAssignments: readWarmupSessionTypeAssignments(d),
      plannedSessionWarmupOverrides: readPlannedSessionWarmupOverrides(d),
      freeFormWarmupOverride: nextFreeForm,
      error: null,
    });
    return true;
  },

  setWarmupSessionTypeAssignment: (sessionType, presetId) => {
    if (get().status !== 'ready') return false;
    const d = getDb();
    const nowMs = Date.now();
    d.executeSync('BEGIN');
    try {
      setWarmupSessionTypeAssignmentInDb(d, sessionType, presetId, nowMs);
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* ignore */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ warmupSessionTypeAssignments: readWarmupSessionTypeAssignments(d), error: null });
    return true;
  },

  setPlannedSessionWarmupOverride: (plannedSessionId, override) => {
    if (get().status !== 'ready') return false;
    const d = getDb();
    const nowMs = Date.now();
    d.executeSync('BEGIN');
    try {
      setPlannedSessionWarmupOverrideInDb(d, plannedSessionId, override, nowMs);
      d.executeSync('COMMIT');
    } catch (e) {
      try { d.executeSync('ROLLBACK'); } catch { /* ignore */ }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    set({ plannedSessionWarmupOverrides: readPlannedSessionWarmupOverrides(d), error: null });
    return true;
  },

  setFreeFormWarmupOverride: (override) => {
    set({ freeFormWarmupOverride: override });
  },

  addPlanSlot: (movementId) => {
    const state = get();
    if (!get().requireTrainingSupport('add-plan-slot', [movementId],
      `session:${state.session?.sessionId ?? `draft-${state.today}`}:slot:new:movement:${movementId}`)) return;
    const { sessionPlan, prescription, today, session, movements, profile, runner } = state;
    // The legacy library picker stays outside Phase 17. Refusing late inserts
    // avoids creating a session slot that the durable runner cannot replay.
    if (session !== null && runner !== null) {
      set({ error: 'Add movements before starting the guided session.' });
      return;
    }
    const movement = movements.find((m) => m.movement_id === movementId);
    const accessContext = executionContextForState(state);
    if (accessContext === null) {
      set({ error: 'The active session access context cannot be verified. Reopen the session before editing it.' });
      return;
    }
    const availability = capabilityMovementAvailability(
      getDb(), movements, profile, accessContext,
      new Set(state.activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, state.niggles),
    )
      .find((r) => r.movementId === movementId);
    if (!permittedForProfile(movement, profile, accessContext) || availability?.state !== 'available') {
      set({ error: formatTeachingOnlyReason(availability) });
      return;
    }
    const baseSets = Math.round(clamp(
      3 + (prescription !== null && prescription.forDate === today
        ? prescription.vector.set_modifier
        : 0),
      1, 6,
    ));
    const target = targetForMovement(movement, 5);
    const plannedSets = defaultSetsForTarget(movement, baseSets);
    const newSlot: PlanSlot = {
      sessionPlanSlotId: 0,
      movementId,
      plannedSets,
      plannedReps: target.kind === 'reps' ? target.reps : null,
      target,
      provenanceKind: 'added',
      targetRpe: null,
      sourcePlannedSlotId: null,
      originalMovementId: null,
      originalSessionDate: null,
      overrideLoadKg: null,
      overrideReason: null,
      replacedBySessionPlanSlotId: null,
    };
    if (session !== null) {
      const d = getDb();
      d.executeSync(
        `INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date, override_load_kg, override_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [session.sessionId, sessionPlan.length, movementId, plannedSets, newSlot.plannedReps, 'added', null, null, null, null, null, null]
      );
      const slotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
      d.executeSync(
        `INSERT INTO session_slot_target (session_plan_slot_id, target_kind, target_reps, target_seconds)
         VALUES (?, ?, ?, ?)`,
        [slotId, target.kind, target.kind === 'reps' ? target.reps : null, target.kind === 'time' ? target.seconds : null],
      );
      newSlot.sessionPlanSlotId = slotId;
    }
    set({
      sessionPlan: [...sessionPlan, newSlot],
      activeSessionPlanSlotId: newSlot.sessionPlanSlotId || null,
      activeMovementId: movementId,
    });
  },

  swapMovement: (oldMovementId, newMovementId, replacementSets) => {
    executeSlotSwap(oldMovementId, newMovementId, replacementSets);
  },
  setMovementPreference: (movementId, preference) => {
    const d = getDb();
    // The 010 invariant: NEUTRAL is the ABSENCE of a row, so toggling back to
    // neutral DELETEs; AVOID/PRIORITIZE upsert. Keeps the table empty until
    // used and never dirties the immutable movement_detail cache.
    if (preference === MOVEMENT_PREFERENCE.NEUTRAL) {
      d.executeSync('DELETE FROM movement_preference WHERE movement_id = ?', [movementId]);
    } else {
      d.executeSync(
        'INSERT INTO movement_preference (movement_id, preference, updated_at_ms) VALUES (?, ?, ?) ON CONFLICT(movement_id) DO UPDATE SET preference = excluded.preference, updated_at_ms = excluded.updated_at_ms',
        [movementId, preference, Date.now()],
      );
    }
    set({
      movements: get().movements.map((m) =>
        m.movement_id === movementId ? { ...m, preference } : m),
    });
  },

  openSubstitution: (targetMovementId) => {
    const ctx = buildSubstitutionContext(targetMovementId);
    if (ctx === null) return false;
    const offeredCount = (r: SubstitutionResult): number => r.layer1Regression.options.length + r.layer2DaySwap.options.length;
    const result = computeSubstitutions(ctx.inputFor(ctx.capabilityAvailable, get().niggles));
    // heldByReportedArea: the sheet shows only Layers 1 and 2. It is true only when
    // both are empty AND a read-only second run, with the reported-area exclusion
    // lifted and no niggles, would offer a Layer 1 or Layer 2 option. Layer 3 and
    // the joint guardrail are not shown on the sheet, so they never set this flag.
    // The second run's result is used for this boolean alone.
    let heldByReportedArea = false;
    if (offeredCount(result) === 0) {
      const withoutArea = capabilityAvailableMovementIds(ctx.d, ctx.movements, ctx.profile, ctx.accessContext, ctx.priorExperience, new Set<number>());
      heldByReportedArea = offeredCount(computeSubstitutions(ctx.inputFor(withoutArea, []))) > 0;
    }
    set({
      substitution: {
        targetId: targetMovementId,
        targetSessionPlanSlotId: ctx.targetSlot?.sessionPlanSlotId ?? null,
        result,
        heldByReportedArea,
        mode: 'discomfort',
      },
    });
    return true;
  },

  openNeutralSwap: (targetMovementId) => {
    const ctx = buildSubstitutionContext(targetMovementId);
    if (ctx === null) return false;
    const input = ctx.inputFor(ctx.capabilityAvailable, get().niggles);
    const result = computeSubstitutions(input);
    const neutralOptions = result.haltAdvised ? [] : computeNeutralSwapOptions(input);
    let heldByReportedArea = false;
    if (!result.haltAdvised && neutralOptions.length === 0) {
      const withoutArea = capabilityAvailableMovementIds(ctx.d, ctx.movements, ctx.profile, ctx.accessContext, ctx.priorExperience, new Set<number>());
      heldByReportedArea = computeNeutralSwapOptions(ctx.inputFor(withoutArea, [])).length > 0;
    }
    set({
      substitution: {
        targetId: targetMovementId,
        targetSessionPlanSlotId: ctx.targetSlot?.sessionPlanSlotId ?? null,
        result,
        heldByReportedArea,
        mode: 'neutral',
        neutralOptions,
      },
    });
    return true;
  },

  applyNeutralSwap: (targetMovementId, optionMovementId, cause, scope, replacementSets) => {
    if (!NON_PATHOLOGICAL_SWAP_CAUSES.has(cause)) return false;
    if (scope !== 'today_only' && scope !== 'rest_of_block') return false;
    const preState = get();
    const ctx = buildSubstitutionContext(targetMovementId);
    if (ctx === null) return false;
    const subInput = ctx.inputFor(ctx.capabilityAvailable, get().niggles);
    const subCheck = computeSubstitutions(subInput);
    if (subCheck.haltAdvised) return false;
    const freshNeutralOptions = computeNeutralSwapOptions(subInput);
    if (!freshNeutralOptions.some((opt) => opt.movement_id === optionMovementId)) return false;
    const boundSlotId = preState.substitution?.targetId === targetMovementId
      && preState.substitution.targetSessionPlanSlotId !== undefined
      ? preState.substitution.targetSessionPlanSlotId
      : preState.activeSessionPlanSlotId;
    const targetSlot = boundSlotId !== null
      ? preState.sessionPlan.find((candidate) => candidate.sessionPlanSlotId === boundSlotId)
      : preState.sessionPlan.find((candidate) => candidate.movementId === targetMovementId);
    if (targetSlot === undefined || targetSlot.movementId !== targetMovementId) return false;
    const targetMovement = preState.movements.find((m) => m.movement_id === targetMovementId);
    const optionMovement = preState.movements.find((m) => m.movement_id === optionMovementId);
    if (targetMovement === undefined || optionMovement === undefined) return false;

    const afterSlotWriteInTx = scope === 'rest_of_block'
      ? (d: DB, swappedSlot: PlanSlot): void => {
          const today = localToday();
          const patternById = new Map(preState.movements.map((m) => [m.movement_id, m.pattern]));
          const replacedIds = new Set<number>([targetMovementId]);
          if (swappedSlot.originalMovementId !== null) replacedIds.add(swappedSlot.originalMovementId);

          const sourceSlotRow = swappedSlot.sourcePlannedSlotId !== null
            ? rowsOf<{ block_id: number; day_index: number; slot_index: number }>(
                d.executeSync(
                  `SELECT ps.block_id, ps.day_index, sl.slot_index
                     FROM planned_slot sl
                     JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
                    WHERE sl.planned_slot_id = ?`,
                  [swappedSlot.sourcePlannedSlotId],
                ),
              )[0]
            : undefined;

          const originSessionRow = preState.session !== null
            ? rowsOf<{ block_id: number; day_index: number }>(
                d.executeSync(
                  `SELECT ps.block_id, ps.day_index
                     FROM session_origin so
                     JOIN planned_session ps ON ps.planned_session_id = so.source_planned_session_id
                    WHERE so.session_id = ?`,
                  [preState.session.sessionId],
                ),
              )[0]
            : undefined;

          const activeBlockId = sourceSlotRow?.block_id ?? originSessionRow?.block_id ?? preState.block?.blockId ?? null;
          const originDayIndex = sourceSlotRow?.day_index ?? originSessionRow?.day_index ?? null;
          const originSlotIndex = sourceSlotRow?.slot_index ?? null;

          if (activeBlockId !== null) {
            const candidateSlots = rowsOf<{
              planned_slot_id: number;
              day_index: number;
              slot_index: number;
              movement_id: number;
              reps: number;
            }>(
              d.executeSync(
                `SELECT sl.planned_slot_id, ps.day_index, sl.slot_index, sl.movement_id, sl.reps
                   FROM planned_slot sl
                   JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
                  WHERE ps.block_id = ?
                    AND ps.session_date >= ?
                    AND NOT EXISTS (
                      SELECT 1 FROM session_origin so
                       WHERE so.source_planned_session_id = ps.planned_session_id
                    )
                    AND sl.planned_slot_id NOT IN (
                      SELECT planned_slot_id FROM planned_slot_disposition WHERE disposition = 'swapped'
                    )
                  ORDER BY ps.session_date, sl.slot_index`,
                [activeBlockId, today],
              ),
            );
            for (const row of candidateSlots) {
              if (row.movement_id === optionMovementId) continue;
              const sameReplacedMovement = replacedIds.has(row.movement_id);
              const sameSlotPattern =
                originDayIndex !== null &&
                originSlotIndex !== null &&
                row.day_index === originDayIndex &&
                row.slot_index === originSlotIndex &&
                patternById.get(row.movement_id) === targetMovement.pattern;
              if (!sameReplacedMovement && !sameSlotPattern) continue;

              d.executeSync(
                'UPDATE planned_slot SET movement_id = ? WHERE planned_slot_id = ?',
                [optionMovementId, row.planned_slot_id],
              );
              const targetForRow = targetForMovement(optionMovement, row.reps);
              d.executeSync(
                `INSERT INTO planned_slot_target (planned_slot_id, target_kind, target_reps, target_seconds)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(planned_slot_id) DO UPDATE SET
                   target_kind = excluded.target_kind,
                   target_reps = excluded.target_reps,
                   target_seconds = excluded.target_seconds`,
                [
                  row.planned_slot_id,
                  targetForRow.kind,
                  targetForRow.kind === 'reps' ? targetForRow.reps : null,
                  targetForRow.kind === 'time' ? targetForRow.seconds : null,
                ],
              );
              d.executeSync('DELETE FROM slot_override WHERE planned_slot_id = ?', [row.planned_slot_id]);
              d.executeSync('DELETE FROM planned_slot_load_intent WHERE planned_slot_id = ?', [row.planned_slot_id]);
            }

            // Update 033 training_program_movement_preference ONLY when cause === 'preference'.
            if (cause === 'preference') {
              const programRow = rowsOf<{ program_id: number }>(
                d.executeSync(
                  `SELECT p.program_id
                     FROM training_block_program tbp
                     JOIN training_program p ON p.program_id = tbp.program_id
                    WHERE tbp.block_id = ? AND p.status = 'active'`,
                  [activeBlockId],
                ),
              )[0];
              const programId = programRow?.program_id ?? preState.program?.programId ?? null;
              if (programId !== null && originDayIndex !== null) {
                const dayExists = rowsOf<{ ok: number }>(
                  d.executeSync(
                    'SELECT 1 AS ok FROM training_program_day WHERE program_id = ? AND day_index = ?',
                    [programId, originDayIndex],
                  ),
                )[0];
                const existingPref = rowsOf<{ slot_index: number }>(
                  d.executeSync(
                    'SELECT slot_index FROM training_program_movement_preference WHERE program_id = ? AND day_index = ? AND (movement_id = ? OR movement_id = ?) LIMIT 1',
                    [programId, originDayIndex, targetMovementId, swappedSlot.originalMovementId ?? targetMovementId],
                  ),
                )[0];
                const resolvedSlotIndex = existingPref?.slot_index ?? originSlotIndex;
                if (dayExists !== undefined && resolvedSlotIndex !== null && resolvedSlotIndex >= 1 && resolvedSlotIndex <= 5) {
                  d.executeSync(
                    'DELETE FROM training_program_movement_preference WHERE program_id = ? AND day_index = ? AND movement_id = ? AND slot_index <> ?',
                    [programId, originDayIndex, optionMovementId, resolvedSlotIndex],
                  );
                  d.executeSync(
                    `INSERT INTO training_program_movement_preference
                       (program_id, day_index, slot_index, pattern, movement_id)
                     VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(program_id, day_index, slot_index) DO UPDATE SET
                       pattern = excluded.pattern,
                       movement_id = excluded.movement_id`,
                    [programId, originDayIndex, resolvedSlotIndex, targetMovement.pattern, optionMovementId],
                  );
                }
              }
            }
          }
        }
      : undefined;

    const swapped = executeSlotSwap(
      targetMovementId,
      optionMovementId,
      replacementSets,
      { cause, scope },
      { boundSessionPlanSlotId: boundSlotId, afterSlotWriteInTx },
    );
    if (!swapped) return false;

    if (scope === 'rest_of_block') {
      get().refreshBlock();
      get().refreshProgram();
    }

    set({ substitution: null });
    return true;
  },

  closeSubstitution: () => set({ substitution: null }),

  reportNiggle: (region, severity) => {
    // Region must be a JOINTS member or the engine cannot apply its safety rules.
    if (!JOINT_SET.has(region)) return false;
    const safe = Math.round(clamp(severity, 1, 10));
    const loggedAtMs = Date.now();
    const id = `${loggedAtMs}-${niggleSeq++}-${Math.floor(Math.random() * 1e9).toString(36)}`;
    const state = get();
    const nextRunner = state.runner === null
      ? null
      : advanceSessionRunner(state.runner, { kind: 'NIGGLE', atMs: loggedAtMs, severity: safe });
    // #179: a report at the stop level (the level at which the form says "the
    // session stops for today") closes the day as a Plan halt does. The same
    // experience-weighted level the screen and the runner use.
    const stopTier = runnerTierForTrainingAge(state.runner?.tier ?? state.profile.training_age);
    const closesDay = safe >= EXPERIENCE_SEVERITY[stopTier].haltMin;
    const d = getDb();
    try {
      d.executeSync('BEGIN');
    } catch (error) {
      // Nothing was opened, so nothing is rolled back; the form stays open to retry.
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    try {
      d.executeSync(
        'INSERT INTO niggle (id, region, severity, reported_at_ms) VALUES (?, ?, ?, ?)',
        [id, region, safe, loggedAtMs],
      );
      if (closesDay) {
        // The day halt, in the table and shape a Plan halt uses (halt = 1), so
        // every halt check sees it. The report is a region and a severity, not
        // matched text: no matched entry. Same transaction as the niggle, so
        // a relaunch can never find the report without its halt.
        d.executeSync(
          `INSERT INTO subjective_report (date, reported_at_ms, raw_text, matched_entry_id, similarity, halt, load_modifier, set_modifier, rpe_cap)
           VALUES (?, ?, ?, NULL, NULL, 1, 0, ?, 0)`,
          [localToday(), loggedAtMs, sessionReportStopText(region, safe), SESSION_REPORT_STOP_ENTRY.guardrail.set_delta],
        );
        const reportId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]?.id;
        if (reportId !== undefined) {
          d.executeSync('INSERT INTO report_severity (report_id, severity) VALUES (?, ?)', [reportId, safe]);
        }
      }
      if (nextRunner !== null && state.session !== null && state.sessionMode !== null && nextRunner !== state.runner) {
        persistRunnerCheckpoint(d, state.session.sessionId, state.sessionMode, nextRunner);
      }
      // A halt-level niggle stops the session, and with it any open preparation.
      if (nextRunner !== null && state.session !== null && nextRunner.phase === 'halted') {
        stopOpenSessionPreparation(d, state.session.sessionId, loggedAtMs);
      }
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial safety report */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    // The report is committed. A failed preparation re-read must not hide it
    // or its stop from the screen; the previous preparation stays until the next read.
    let preparationUpdate: { preparation?: ReturnType<typeof readSessionPreparation> } = {};
    if (state.session !== null) {
      try {
        preparationUpdate = { preparation: readSessionPreparation(d, state.session.sessionId) };
      } catch { /* keep the previous preparation */ }
    }
    set({
      niggles: [...state.niggles, { region, severity: safe }],
      ...(nextRunner !== null && nextRunner !== state.runner ? runnerSelection(nextRunner) : {}),
      ...preparationUpdate,
    });
    if (closesDay) {
      // #179: the halt now governs every screen and every start today.
      get().computePrescription([]);
      // #181: a report-driven Stop closes the session; it is not left
      // "paused". If closing fails the session stays halted, with its
      // Finish button, and the error is shown.
      if (get().session !== null && get().runner?.phase === 'halted') get().endSession();
      return true;
    }
    // A qualifying (but not halt-level) niggle offers a route around the
    // movement: the runner records the offer (substitutionOfferedFor...).
    // #182: the sheet is NOT opened here. The screen first confirms that the
    // report was saved, and only then opens the sheet. Halt-level reports
    // block `logSet` at this boundary.
    return true;
  },
  refreshNiggles: () => {
    const rows = rowsOf<{ region: string; severity: number }>(
      getDb().executeSync(
        'SELECT region, severity FROM niggle WHERE reported_at_ms >= ? ORDER BY reported_at_ms',
        [startOfTodayMs()],
      ),
    );
    set({ niggles: rows.map((r) => ({ region: r.region, severity: r.severity })) });
  },

  applyRegression: (targetMovementId, optionMovementId, replacementSets) => {
    const sub = get().substitution;
    const boundSlotId = sub?.targetId === targetMovementId && sub.targetSessionPlanSlotId !== undefined
      ? sub.targetSessionPlanSlotId
      : undefined;
    executeSlotSwap(
      targetMovementId,
      optionMovementId,
      replacementSets,
      { cause: 'joint_discomfort', scope: 'today_only' },
      boundSlotId !== undefined ? { boundSessionPlanSlotId: boundSlotId } : undefined,
    );
    set({ substitution: null });
  },

  applyDaySwap: (targetMovementId, option, replacementSets) => {
    const state = get();
    const { sessionPlan, activeSessionPlanSlotId, session, runner, sessionMode, movements, profile } = state;
    const targetSlot = activeSessionPlanSlotId !== null
      ? sessionPlan.find((slot) => slot.sessionPlanSlotId === activeSessionPlanSlotId)
      : sessionPlan.find((slot) => slot.movementId === targetMovementId);
    if (targetSlot === undefined) return;
    const loggedSetsCount = session?.sets.filter((setRow) =>
      setRow.session_plan_slot_id !== null
        ? setRow.session_plan_slot_id === targetSlot.sessionPlanSlotId
        : setRow.movement_id === targetSlot.movementId
    ).length ?? 0;
    if (
      replacementSets !== undefined &&
      (typeof replacementSets !== 'number' || !Number.isInteger(replacementSets) || replacementSets < 1 || replacementSets > 6)
    ) {
      return;
    }
    if (
      loggedSetsCount > 0 &&
      (typeof replacementSets !== 'number' || !Number.isInteger(replacementSets) || replacementSets < 1 || replacementSets > 6)
    ) {
      return;
    }
    if (!get().requireTrainingSupport('day-swap', [targetMovementId, option.movement_id],
      `session:${session?.sessionId ?? 'draft'}:slot:${targetSlot.sessionPlanSlotId}:movement:${targetMovementId}->${option.movement_id}:planned-slot:${option.plannedSlotId}`)) return;

    const d = getDb();
    const futureSlotInfo = rowsOf<{
      target_rpe: number | null; movement_id: number; session_date: string; reps: number;
      target_kind: string | null; target_reps: number | null; target_seconds: number | null;
      backoff_sets: number | null; backoff_reps: number | null;
      backoff_target_rpe: number | null; backoff_load_multiplier: number | null;
    }>(d.executeSync(
      `SELECT sl.target_rpe, sl.movement_id, ps.session_date, sl.reps,
              pst.target_kind, pst.target_reps, pst.target_seconds,
              psb.sets AS backoff_sets, psb.reps AS backoff_reps,
              psb.target_rpe AS backoff_target_rpe, psb.load_multiplier AS backoff_load_multiplier
       FROM planned_slot sl
       JOIN planned_session ps ON ps.planned_session_id = sl.planned_session_id
       LEFT JOIN planned_slot_target pst ON pst.planned_slot_id = sl.planned_slot_id
       LEFT JOIN planned_slot_backoff psb ON psb.planned_slot_id = sl.planned_slot_id
       WHERE sl.planned_slot_id = ?`,
      [option.plannedSlotId]
    ))[0];
    const swapTarget = futureSlotInfo?.target_rpe ?? null;
    const originDate = futureSlotInfo?.session_date ?? null;
    const swapKind: SlotProvenanceKind = swapTarget !== null ? 'day_swapped' : 'free_form';
    const movedTarget = targetFromFields(
      futureSlotInfo?.target_kind,
      futureSlotInfo?.target_reps,
      futureSlotInfo?.target_seconds,
      futureSlotInfo?.reps ?? 5,
    );
    const movedReps = movedTarget.kind === 'reps' ? movedTarget.reps : null;
    const movedBackOff: PlannedSlotBackOff | undefined =
      futureSlotInfo !== undefined
      && futureSlotInfo.backoff_sets !== null && futureSlotInfo.backoff_reps !== null
      && futureSlotInfo.backoff_target_rpe !== null && futureSlotInfo.backoff_load_multiplier !== null
      && movedTarget.kind === 'reps'
        ? {
            sets: futureSlotInfo.backoff_sets,
            reps: futureSlotInfo.backoff_reps,
            targetRpe: futureSlotInfo.backoff_target_rpe,
            loadMultiplier: futureSlotInfo.backoff_load_multiplier,
          }
        : undefined;

    const overrideRow = rowsOf<{ target_load_kg: number; reason: string | null }>(d.executeSync(
      'SELECT target_load_kg, reason FROM slot_override WHERE planned_slot_id = ?',
      [option.plannedSlotId]
    ))[0];
    const overrideLoad = overrideRow?.target_load_kg ?? null;
    const overrideReason = overrideRow?.reason ?? null;
    const replacement = movements.find((movement) => movement.movement_id === option.movement_id);
    const accessContext = executionContextForState(state);
    if (accessContext === null) {
      set({ error: 'The active session access context cannot be verified. Reopen the session before substituting.' });
      return;
    }
    const availability = capabilityMovementAvailability(
      d, movements, profile, accessContext,
      new Set(state.activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(movements, profile, state.niggles),
    )
      .find((r) => r.movementId === option.movement_id);
    if (!permittedForProfile(replacement, profile, accessContext) || availability?.state !== 'available') {
      set({ error: formatTeachingOnlyReason(availability) });
      return;
    }

    const originalMv = targetSlot.originalMovementId ?? targetSlot.movementId;

    if (loggedSetsCount > 0 && session !== null) {
      // A halted session stays stopped; refuse before any write.
      if (runner?.phase === 'halted') return;
      const chosenCount = replacementSets as number;
      let newSlotId = 0;
      let nextRunner = runner;
      const retainedSets = retainedSetsForSwap(runner, targetSlot.sessionPlanSlotId, loggedSetsCount);
      const daySwapLoggedBackOff = movedBackOff !== undefined && chosenCount > 1
        ? { ...movedBackOff, sets: Math.min(movedBackOff.sets, chosenCount - 1) }
        : undefined;
      d.executeSync('BEGIN');
      try {
        d.executeSync(
          `INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id)
           VALUES (?, 'swapped', ?)
           ON CONFLICT(planned_slot_id) DO UPDATE SET disposition = excluded.disposition, session_id = excluded.session_id`,
          [option.plannedSlotId, session.sessionId],
        );
        const originalSlotRow = rowsOf<{ slot_index: number }>(
          d.executeSync(
            'SELECT slot_index FROM session_plan_slot WHERE session_plan_slot_id = ?',
            [targetSlot.sessionPlanSlotId],
          ),
        )[0];
        if (originalSlotRow === undefined) {
          throw new Error('Target session slot is missing.');
        }
        // 075 (issue #144): keep the count planned before this swap, as the swap above does.
        d.executeSync(
          'INSERT OR IGNORE INTO session_plan_slot_planned_count (session_plan_slot_id, original_planned_sets) SELECT session_plan_slot_id, planned_sets FROM session_plan_slot WHERE session_plan_slot_id = ?',
          [targetSlot.sessionPlanSlotId],
        );
        d.executeSync(
          'UPDATE session_plan_slot SET planned_sets = ? WHERE session_plan_slot_id = ?',
          [retainedSets, targetSlot.sessionPlanSlotId],
        );
        const laterSlots = rowsOf<{ session_plan_slot_id: number; slot_index: number }>(
          d.executeSync(
            'SELECT session_plan_slot_id, slot_index FROM session_plan_slot WHERE session_id = ? AND slot_index > ? ORDER BY slot_index DESC',
            [session.sessionId, originalSlotRow.slot_index],
          ),
        );
        for (const later of laterSlots) {
          d.executeSync(
            'UPDATE session_plan_slot SET slot_index = ? WHERE session_plan_slot_id = ?',
            [later.slot_index + 1, later.session_plan_slot_id],
          );
        }
        d.executeSync(
          `INSERT INTO session_plan_slot (session_id, slot_index, movement_id, planned_sets, planned_reps, provenance_kind, target_rpe, source_planned_slot_id, original_movement_id, original_session_date, override_load_kg, override_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            session.sessionId,
            originalSlotRow.slot_index + 1,
            option.movement_id,
            chosenCount,
            movedReps,
            swapKind,
            swapTarget,
            option.plannedSlotId,
            originalMv,
            originDate,
            overrideLoad,
            overrideReason,
          ],
        );
        newSlotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
        d.executeSync(
          `INSERT INTO session_slot_target (session_plan_slot_id, target_kind, target_reps, target_seconds)
           VALUES (?, ?, ?, ?)`,
          [
            newSlotId,
            movedTarget.kind,
            movedTarget.kind === 'reps' ? movedTarget.reps : null,
            movedTarget.kind === 'time' ? movedTarget.seconds : null,
          ],
        );
        if (daySwapLoggedBackOff !== undefined) {
          d.executeSync(
            `INSERT INTO session_slot_backoff (session_plan_slot_id, sets, reps, target_rpe, load_multiplier)
             VALUES (?, ?, ?, ?, ?)`,
            [
              newSlotId,
              daySwapLoggedBackOff.sets,
              daySwapLoggedBackOff.reps,
              daySwapLoggedBackOff.targetRpe,
              daySwapLoggedBackOff.loadMultiplier,
            ],
          );
        }
        d.executeSync(
          'INSERT INTO session_plan_slot_replacement (session_plan_slot_id, replaced_by_session_plan_slot_id) VALUES (?, ?)',
          [targetSlot.sessionPlanSlotId, newSlotId],
        );
        d.executeSync(
          `INSERT INTO session_slot_swap_cause
             (session_plan_slot_id, cause, scope, replaced_movement_id, replaced_by_session_plan_slot_id, recorded_at_ms)
           VALUES (?, 'joint_discomfort', 'today_only', ?, ?, ?)
           ON CONFLICT(session_plan_slot_id) DO UPDATE SET
             cause = excluded.cause,
             scope = excluded.scope,
             replaced_movement_id = excluded.replaced_movement_id,
             replaced_by_session_plan_slot_id = excluded.replaced_by_session_plan_slot_id,
             recorded_at_ms = excluded.recorded_at_ms`,
          [targetSlot.sessionPlanSlotId, targetMovementId, newSlotId, Date.now()],
        );
        if (runner !== null) {
          const origRunnerSlot = runner.slots.find((slot) => slot.sessionPlanSlotId === targetSlot.sessionPlanSlotId);
          nextRunner = replaceSlotAfterLoggedSets(runner, {
            targetSessionPlanSlotId: targetSlot.sessionPlanSlotId,
            completedSets: retainedSets,
            replacementSlot: {
              sessionPlanSlotId: newSlotId,
              plannedSlotId: option.plannedSlotId,
              movementId: option.movement_id,
              movementName: replacement?.name ?? option.name,
              sets: chosenCount,
              target: movedTarget,
              targetRpe: swapTarget ?? origRunnerSlot?.targetRpe ?? targetSlot.targetRpe ?? 8,
            },
            atMs: Date.now(),
          });
          if (sessionMode !== null) {
            persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
          }
        }
        d.executeSync('COMMIT');
      } catch (error) {
        try { d.executeSync('ROLLBACK'); } catch { /* no partial day swap */ }
        set({ error: error instanceof Error ? error.message : String(error) });
        return;
      }

      const newSlot: PlanSlot = {
        sessionPlanSlotId: newSlotId,
        movementId: option.movement_id,
        plannedSets: chosenCount,
        plannedReps: movedReps,
        target: movedTarget,
        provenanceKind: swapKind,
        targetRpe: swapTarget,
        sourcePlannedSlotId: option.plannedSlotId,
        originalMovementId: originalMv,
        originalSessionDate: originDate,
        overrideLoadKg: overrideLoad,
        overrideReason: overrideReason,
        replacedBySessionPlanSlotId: null,
        backOff: daySwapLoggedBackOff,
      };
      const nextPlan = sessionPlan.flatMap((slot) =>
        slot.sessionPlanSlotId === targetSlot.sessionPlanSlotId
          ? [{ ...slot, plannedSets: retainedSets, replacedBySessionPlanSlotId: newSlotId, originalPlannedSets: slot.originalPlannedSets ?? slot.plannedSets }, newSlot]
          : [slot],
      );
      set({
        sessionPlan: nextPlan,
        substitution: null,
        ...(nextRunner !== null ? runnerSelection(nextRunner) : {
          activeMovementId: option.movement_id,
          activeSessionPlanSlotId: newSlotId,
        }),
      });
      get().refreshBlock();
      return;
    }

    const movedSets = Math.max(1, Math.round(option.setsConserved));
    const daySwapUnloggedBackOff = movedBackOff !== undefined && movedSets > 1
      ? { ...movedBackOff, sets: Math.min(movedBackOff.sets, movedSets - 1) }
      : undefined;
    const nextPlan = sessionPlan.map((slot) =>
      slot.sessionPlanSlotId === targetSlot.sessionPlanSlotId
        ? {
            ...slot,
            movementId: option.movement_id,
            plannedSets: movedSets,
            plannedReps: movedReps,
            target: movedTarget,
            provenanceKind: swapKind,
            targetRpe: swapTarget,
            sourcePlannedSlotId: option.plannedSlotId,
            originalMovementId: originalMv,
            originalSessionDate: originDate,
            overrideLoadKg: overrideLoad,
            overrideReason: overrideReason,
            backOff: daySwapUnloggedBackOff,
          }
        : slot
    );

    let nextRunner = runner;
    const runnerSlotIndex = runner?.slots.findIndex((slot) => slot.sessionPlanSlotId === targetSlot.sessionPlanSlotId) ?? -1;
    if (runner !== null && runnerSlotIndex >= 0) {
      const current = currentRunnerSlot(runner);
      const throughSubstitution = current?.sessionPlanSlotId === targetSlot.sessionPlanSlotId &&
        runner.substitutionOfferedForSessionPlanSlotId === targetSlot.sessionPlanSlotId
        ? advanceSessionRunner(runner, {
            kind: 'SUBSTITUTE', atMs: Date.now(), movementId: option.movement_id,
            movementName: replacement?.name ?? option.name,
          })
        : runner;
      const completedHere = throughSubstitution.slotSetCounts[runnerSlotIndex] ?? 0;
      const runnerSets = Math.max(movedSets, completedHere + 1);
      nextRunner = {
        ...throughSubstitution,
        slots: throughSubstitution.slots.map((slot, index) => index === runnerSlotIndex
          ? {
              ...slot,
              movementId: option.movement_id,
              movementName: replacement?.name ?? option.name,
              sets: runnerSets,
              target: movedTarget,
              targetRpe: swapTarget ?? slot.targetRpe,
            }
          : slot),
        // A selected self-directed slot keeps its independently completed count.
        setIndex: throughSubstitution.slotIndex === runnerSlotIndex && throughSubstitution.phase === 'working'
          ? completedHere + 1
          : throughSubstitution.setIndex,
        updatedAtMs: Date.now(),
      };
    }

    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO planned_slot_disposition (planned_slot_id, disposition, session_id)
         VALUES (?, 'swapped', ?)
         ON CONFLICT(planned_slot_id) DO UPDATE SET disposition = excluded.disposition, session_id = excluded.session_id`,
        [option.plannedSlotId, session !== null ? session.sessionId : null]
      );

      if (session !== null) {
        d.executeSync(
          `UPDATE session_plan_slot
           SET movement_id = ?, planned_sets = ?, planned_reps = ?, provenance_kind = ?, target_rpe = ?, source_planned_slot_id = ?, original_movement_id = ?, original_session_date = ?, override_load_kg = ?, override_reason = ?
           WHERE session_plan_slot_id = ?`,
          [option.movement_id, movedSets, movedReps, swapKind, swapTarget, option.plannedSlotId, originalMv, originDate, overrideLoad, overrideReason, targetSlot.sessionPlanSlotId]
        );
        d.executeSync(
          `INSERT INTO session_slot_target (session_plan_slot_id, target_kind, target_reps, target_seconds)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(session_plan_slot_id) DO UPDATE SET
             target_kind = excluded.target_kind,
             target_reps = excluded.target_reps,
             target_seconds = excluded.target_seconds`,
          [targetSlot.sessionPlanSlotId, movedTarget.kind, movedTarget.kind === 'reps' ? movedTarget.reps : null, movedTarget.kind === 'time' ? movedTarget.seconds : null],
        );
        d.executeSync(
          `INSERT INTO session_slot_swap_cause
             (session_plan_slot_id, cause, scope, replaced_movement_id, replaced_by_session_plan_slot_id, recorded_at_ms)
           VALUES (?, 'joint_discomfort', 'today_only', ?, NULL, ?)
           ON CONFLICT(session_plan_slot_id) DO UPDATE SET
             cause = excluded.cause,
             scope = excluded.scope,
             replaced_movement_id = excluded.replaced_movement_id,
             replaced_by_session_plan_slot_id = NULL,
             recorded_at_ms = excluded.recorded_at_ms`,
          [targetSlot.sessionPlanSlotId, targetMovementId, Date.now()],
        );
        d.executeSync('DELETE FROM session_slot_backoff WHERE session_plan_slot_id = ?', [targetSlot.sessionPlanSlotId]);
        if (daySwapUnloggedBackOff !== undefined) {
          d.executeSync(
            `INSERT INTO session_slot_backoff (session_plan_slot_id, sets, reps, target_rpe, load_multiplier)
             VALUES (?, ?, ?, ?, ?)`,
            [
              targetSlot.sessionPlanSlotId,
              daySwapUnloggedBackOff.sets,
              daySwapUnloggedBackOff.reps,
              daySwapUnloggedBackOff.targetRpe,
              daySwapUnloggedBackOff.loadMultiplier,
            ],
          );
        }
        if (nextRunner !== null && sessionMode !== null) {
          persistRunnerCheckpoint(d, session.sessionId, sessionMode, nextRunner);
        }
      }
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* no partial day swap */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }

    set({
      sessionPlan: nextPlan,
      substitution: null,
      ...(nextRunner !== null ? runnerSelection(nextRunner) : {
        activeMovementId: option.movement_id,
        activeSessionPlanSlotId: targetSlot.sessionPlanSlotId,
      }),
    });
    get().refreshBlock();
  },

  logSet: (movementId, reps, loadKg, rpe, displayName, appliedPrefixes, implement, metrics, sessionPlanSlotId, loadShown) => {
    const state = get();
    const s = state.session;
    if (s === null) return;
    if (!Number.isFinite(loadKg) || loadKg < 0) {
      set({ error: 'Enter a finite load of 0 kg or more before logging the set.' });
      return;
    }
    if (state.lastTriage?.kind === 'matched' && state.lastTriage.directive.halt) {
      set({ error: 'Training is halted. Finish the session before logging more work.' });
      return;
    }
    const movement = state.movements.find((m) => m.movement_id === movementId);
    if (movement === undefined) return;
    // Store-boundary preparation gate. The database is the authority, not the
    // screen or the in-memory copy: while this session's protocol has no
    // outcome, no main-work set is written — whatever the runner phase is
    // (an empty free-form session starts 'complete').
    if (preparationOpenForSession(getDb(), s.sessionId)) {
      set({ error: PREPARATION_GATE_MESSAGE });
      return;
    }

    let planSlot: PlanSlot | undefined;
    if (sessionPlanSlotId !== undefined) {
      planSlot = state.sessionPlan.find((slot) => slot.sessionPlanSlotId === sessionPlanSlotId);
      if (planSlot === undefined) {
        set({ error: `Unknown sessionPlanSlotId ${sessionPlanSlotId}: slot not found in the active session plan` });
        return;
      }
      if (planSlot.movementId !== movementId) {
        set({ error: `Mismatched slot and movement: slot ${sessionPlanSlotId} is for movement ${planSlot.movementId}, but logged movement is ${movementId}` });
        return;
      }
    } else if (state.activeSessionPlanSlotId !== null) {
      const activeSlot = state.sessionPlan.find((slot) => slot.sessionPlanSlotId === state.activeSessionPlanSlotId);
      if (activeSlot !== undefined && activeSlot.movementId === movementId) planSlot = activeSlot;
    }
    if (planSlot === undefined) planSlot = state.sessionPlan.find((slot) => slot.movementId === movementId);
    if (!get().requireTrainingSupport('log-set', [movementId],
      `session:${s.sessionId}:slot:${planSlot?.sessionPlanSlotId ?? 'unplanned'}:movement:${movementId}`)) return;

    const runnerCurrent = state.runner === null ? null : currentRunnerSlot(state.runner);
    if (state.runner !== null) {
      if (state.runner.phase === 'halted') {
        set({ error: 'Training is halted. Finish the session before logging more work.' });
        return;
      }
      if (state.runner.phase !== 'working' || runnerCurrent === null) {
        set({ error: 'Finish or skip the current rest before logging the next set.' });
        return;
      }
      if (planSlot === undefined || runnerCurrent.sessionPlanSlotId !== planSlot.sessionPlanSlotId) {
        set({ error: 'This set is not the current session step.' });
        return;
      }
    }

    // Store-boundary access revalidation. SessionScreen disables an
    // unavailable slot, but logSet is a public store action: a direct call
    // must not be able to persist work the shared capability law refuses.
    // This runs AFTER the identity and halt checks and BEFORE the runner
    // advance and the write transaction, so a refusal leaves the database,
    // the durable checkpoint and the in-memory runner all untouched.
    //
    // The frozen active-session context is the ONLY authority here — there is
    // no weight-room (or any other) fallback to infer for a live session, so
    // an unverifiable context is a refusal, not a default.
    const logAccessContext = executionContextForState(state);
    if (logAccessContext === null) {
      set({ error: 'The active session access context cannot be verified. Reopen the session before logging more work.' });
      return;
    }
    // One shared law, one verdict: tier, equipment, active niggles, capability
    // evidence, prior-experience declarations and separate attestation are all
    // resolved together against the live profile and the frozen context.
    const logAvailability = capabilityMovementAvailability(
      getDb(),
      state.movements,
      state.profile,
      logAccessContext,
      new Set(state.activePriorExperienceMovementIds),
      safetyExcludedMovementIdsFor(state.movements, state.profile, state.niggles),
    ).find((verdict) => verdict.movementId === movementId);
    // Fail closed: a missing verdict is unverifiable, not permission.
    if (logAvailability?.state !== 'available') {
      set({ error: formatTeachingOnlyReason(logAvailability) });
      return;
    }

    const prescribedDose = planSlot?.target ?? null;
    const timeMode = prescribedDose?.kind === 'time' || (prescribedDose === null && movement.loggingMode === 'time');
    if (timeMode && (metrics?.timeS === undefined || metrics.timeS <= 0)) {
      set({ error: `${movement.name} is time-based - log seconds for it.` });
      return;
    }
    const effImplement = implement ?? movement.supportedPrefixes[0] ?? 'Bodyweight';
    appliedPrefixes = (appliedPrefixes ?? []).filter((condition) => conditionApplies(condition, effImplement));

    const safeReps = timeMode ? 1 : Math.round(clamp(reps, 1, 50));
    // Logged loads sit on a 0.25 kg grid (issue #233; 0.5 kg before).
    const safeLoad = clamp(Math.round(loadKg / 0.25) * 0.25, 0, 500);
    const safeRpe = rpe === null ? null : clamp(Math.round(rpe * 2) / 2, 5, 10);
    const loggedAtMs = Date.now();

    let nextRunner: RunnerState | null = state.runner;
    if (state.runner !== null) {
      nextRunner = advanceSessionRunner(state.runner, {
        kind: 'LOG_SET',
        atMs: loggedAtMs,
        ...(safeRpe === null ? {} : { actualRpe: safeRpe }),
        // Issue #209: 0 kg on a bodyweight movement rests by the bodyweight
        // rule (60 s / 90 s), whatever the athlete's tier.
        ...(movement.supportedPrefixes[0] === 'Bodyweight' && safeLoad === 0 ? { bodyweightSet: true } : {}),
      });
      if (nextRunner === state.runner) {
        set({ error: 'That set cannot be logged in the current session state.' });
        return;
      }
      // A disabled timer means no waiting screen at all, while the checkpoint
      // still records the exact deterministic transition.
      if (!state.uiPreferences.restTimerEnabled && nextRunner.phase === 'resting') {
        nextRunner = advanceSessionRunner(nextRunner, { kind: 'SKIP_REST', atMs: loggedAtMs });
      }
    }

    const d = getDb();
    const setIndex = planSlot !== undefined
      ? (rowsOf<{ next: number }>(d.executeSync(
          `SELECT COUNT(*) + 1 AS next
           FROM set_target WHERE session_plan_slot_id = ?`,
          [planSlot.sessionPlanSlotId],
        ))[0]?.next ?? 1)
      : (rowsOf<{ next: number }>(d.executeSync(
          'SELECT COALESCE(MAX(set_index), 0) + 1 AS next FROM set_record WHERE session_id = ? AND movement_id = ?',
          [s.sessionId, movementId],
        ))[0]?.next ?? 1);
    const activeBackOff =
      planSlot?.backOff !== undefined
      && planSlot.backOff.sets > 0
      && setIndex >= 2
      && setIndex <= 1 + planSlot.backOff.sets
      && planSlot.target.kind === 'reps'
        ? planSlot.backOff
        : undefined;
    const effectiveDose: SlotTarget | null = activeBackOff !== undefined
      ? { kind: 'reps', reps: activeBackOff.reps }
      : prescribedDose;

    let provKind: SlotProvenanceKind = planSlot?.provenanceKind ?? 'free_form';
    const rawTarget = activeBackOff?.targetRpe ?? (planSlot?.targetRpe ?? null);
    const rpeSafetyCap = state.prescription?.vector.rpe_cap ?? 10.0;
    const provTarget: number | null = rawTarget !== null ? Math.min(rawTarget, rpeSafetyCap) : null;
    const provSlotId: number | null = planSlot?.sourcePlannedSlotId ?? null;
    if (provTarget === null && provKind !== 'added') provKind = 'free_form';
    if (provTarget !== null && provKind === 'free_form') provKind = 'added';

    const applied = (appliedPrefixes ?? []).filter((prefix, index, all) => all.indexOf(prefix) === index);
    const conds = applied.length > 0
      ? state.movementPrefixes.filter((condition) => applied.includes(condition.prefixName))
      : [];

    let setId = 0;
    d.executeSync('BEGIN');
    try {
      d.executeSync(
        `INSERT INTO set_record (session_id, movement_id, set_index, reps, load_kg, rpe, logged_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [s.sessionId, movementId, setIndex, safeReps, safeLoad, safeRpe, loggedAtMs],
      );
      setId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
      d.executeSync(
        `INSERT INTO set_target (set_id, session_plan_slot_id, provenance_kind, target_rpe, source_planned_slot_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [setId, planSlot?.sessionPlanSlotId ?? null, provKind, provTarget, provSlotId, loggedAtMs],
      );
      {
        const prescribedDose: SlotTarget | null = effectiveDose;
        if (prescribedDose !== null) {
          d.executeSync(
            'INSERT INTO set_dose_target (set_id, target_kind, target_reps, target_seconds) VALUES (?, ?, ?, ?)',
            [
              setId,
              prescribedDose.kind,
              prescribedDose.kind === 'reps' ? prescribedDose.reps : null,
              prescribedDose.kind === 'time' ? prescribedDose.seconds : null,
            ],
          );
        }
      }
      // 071: what the entry was seeded with. Same transaction as the set, so a
      // fault here rolls the set back with it; a missing or malformed seed
      // writes no row.
      const shown = storableLoadShown(loadShown);
      if (shown !== null) {
        d.executeSync(
          'INSERT INTO set_load_shown (set_id, load_source, shown_load_kg, advisory_kg, advisory_kind) VALUES (?, ?, ?, ?, ?)',
          [setId, shown.source, shown.shownLoadKg, shown.advisoryKg, shown.advisoryKind],
        );
      }
      if (timeMode && metrics?.timeS !== undefined && metrics.timeS > 0) {
        d.executeSync(
          'INSERT INTO set_metric (set_id, metric, value) VALUES (?, ?, ?)',
          [setId, 'time_s', clamp(Math.round(metrics.timeS), 1, 7200)],
        );
      }
      if (metrics?.bandLevel !== undefined && metrics.bandLevel >= 1) {
        d.executeSync(
          'INSERT INTO set_metric (set_id, metric, value) VALUES (?, ?, ?)',
          [setId, 'band_level', Math.round(clamp(metrics.bandLevel, 1, 20))],
        );
      }
      if (conds.length > 0) {
        const eff = calculateEffectiveLoad(safeLoad, conds);
        const cnsMod = conds.reduce((product, condition) => product * condition.cnsLoadModifier, 1);
        const diffMod = conds.reduce((product, condition) => product * condition.difficultyModifier, 1);
        d.executeSync(
          `INSERT INTO set_prefix (set_id, applied_prefixes, cns_load_modifier,
             stability_requirement_modifier, difficulty_modifier, effective_load_kg)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [setId, JSON.stringify(eff.appliedPrefixes), cnsMod, eff.stabilityDemand, diffMod, eff.effectiveLoad],
        );
      }
      if (nextRunner !== null && state.sessionMode !== null) {
        persistRunnerCheckpoint(d, s.sessionId, state.sessionMode, nextRunner);
      }
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* connection-level failure */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }

    const logged: LoggedSet = {
      set_id: setId,
      movement_id: movementId,
      movement_name: displayName !== undefined && displayName.length > 0 ? displayName : movement.name,
      set_index: setIndex,
      reps: safeReps,
      load_kg: safeLoad,
      rpe: safeRpe,
      tonnage_kg: safeReps * safeLoad,
      session_plan_slot_id: planSlot?.sessionPlanSlotId ?? null,
      timeS: timeMode ? (metrics?.timeS ?? null) : null,
      bandLevel: metrics?.bandLevel ?? null,
    };
    const todaysVector = state.prescription !== null && state.prescription.forDate === state.today
      ? state.prescription.vector
      : null;
    const hasLoadReduction = todaysVector !== null && todaysVector.load_modifier < 1;
    const loggedPerDumbbell = historicalPerDumbbellForSet(
      movement,
      applied.length > 0 ? JSON.stringify(applied) : null,
    );
    set({
      session: { ...s, sets: [logged, ...s.sets] },
      lastLoggedLoads: hasLoadReduction
        ? state.lastLoggedLoads
        : { ...state.lastLoggedLoads, [movementId]: safeLoad },
      // Display history always reflects the latest logged set, independent of
      // the pre-reduction prescription baseline safeguard on lastLoggedLoads.
      lastLoggedSetDetails: {
        ...state.lastLoggedSetDetails,
        [movementId]: {
          loadKg: safeLoad,
          reps: safeReps,
          date: s.date,
          timeS: logged.timeS,
          perDumbbell: loggedPerDumbbell,
        },
      },
      ...(nextRunner !== null ? runnerSelection(nextRunner) : {}),
    });
  },
  deleteSet: (setId) => {
    const state = get();
    const s = state.session;
    if (s === null) return;
    const deletedSet = s.sets.find((x) => x.set_id === setId);
    // Hard delete: trg_set_record_ad (001) drains mech_daily by this row's
    // exact contribution, so no re-aggregation is needed. Mirrors logSet —
    // state_vector re-materializes at endSession, not per row mutation.
    getDb().executeSync('DELETE FROM set_record WHERE set_id = ?', [setId]);
    let nextDetails = state.lastLoggedSetDetails;
    if (deletedSet !== undefined) {
      nextDetails = { ...state.lastLoggedSetDetails };
      try {
        const refreshed = latestSetDetailForMovement(getDb(), deletedSet.movement_id, state.movements);
        if (refreshed === null) delete nextDetails[deletedSet.movement_id];
        else nextDetails[deletedSet.movement_id] = refreshed;
      } catch {
        // Optional display-history read failure must never block committing the
        // deletion to session state; invalidate the stale entry instead.
        delete nextDetails[deletedSet.movement_id];
      }
    }
    set({
      session: { ...s, sets: s.sets.filter((x) => x.set_id !== setId) },
      lastLoggedSetDetails: nextDetails,
    });
  },

  editSet: (setId, reps, loadKg, rpe, metrics) => {
    const s = get().session;
    if (s === null) return;
    const existing = s.sets.find((setRow) => setRow.set_id === setId);
    if (existing === undefined) return;
    // Same CHECK-domain clamps as logSet: a UI bug must never throw mid-edit.
    const safeReps = Math.round(clamp(reps, 1, 50));
    const editedTimeS = metrics?.timeS === undefined
      ? existing.timeS
      : Math.round(clamp(metrics.timeS, 1, 7200));
    const editedBandLevel = metrics?.bandLevel === undefined
      ? existing.bandLevel
      : metrics.bandLevel === null
        ? null
        : Math.round(clamp(metrics.bandLevel, 1, 20));
    // Logged loads sit on a 0.25 kg grid (issue #233; 0.5 kg before).
    const safeLoad = clamp(Math.round(loadKg / 0.25) * 0.25, 0, 500);
    const safeRpe = rpe === null ? null : clamp(Math.round(rpe * 2) / 2, 5, 10);
    // UPDATE OF reps, load_kg, rpe fires trg_set_record_au, which re-deltas
    // mech_daily (old contribution out, new in). tonnage_kg is a GENERATED
    // STORED column — SQLite recomputes it; we mirror it in memory below.
    const dEdit = getDb();
    dEdit.executeSync(
      'UPDATE set_record SET reps = ?, load_kg = ?, rpe = ? WHERE set_id = ?',
      [safeReps, safeLoad, safeRpe, setId],
    );
    if (metrics?.timeS !== undefined) {
      dEdit.executeSync(
        `INSERT INTO set_metric (set_id, metric, value) VALUES (?, 'time_s', ?)
         ON CONFLICT(set_id, metric) DO UPDATE SET value = excluded.value`,
        [setId, editedTimeS],
      );
    }
    if (metrics?.bandLevel !== undefined) {
      if (editedBandLevel === null) {
        dEdit.executeSync("DELETE FROM set_metric WHERE set_id = ? AND metric = 'band_level'", [setId]);
      } else {
        dEdit.executeSync(
          `INSERT INTO set_metric (set_id, metric, value) VALUES (?, 'band_level', ?)
           ON CONFLICT(set_id, metric) DO UPDATE SET value = excluded.value`,
          [setId, editedBandLevel],
        );
      }
    }
    // Phase 13: a prefixed set's effective load depends on the (edited) base
    // load, so re-sync the set_prefix side-car from its persisted token list —
    // else effective_load_kg goes stale and effective volume is unrecoverable.
    // mech_daily is already corrected by trg_set_record_au above (untouched).
    const sp = rowsOf<{ applied_prefixes: string }>(
      dEdit.executeSync('SELECT applied_prefixes FROM set_prefix WHERE set_id = ?', [setId]),
    )[0];
    if (sp !== undefined) {
      let tokens: MovementPrefix[] = [];
      try {
        const parsed = JSON.parse(sp.applied_prefixes);
        if (Array.isArray(parsed)) {
          tokens = parsed.filter((x): x is MovementPrefix => typeof x === 'string');
        }
      } catch {
        tokens = [];
      }
      const conds = get().movementPrefixes.filter((c) => tokens.includes(c.prefixName));
      const eff = calculateEffectiveLoad(safeLoad, conds);
      const cnsMod = conds.reduce((p, c) => p * c.cnsLoadModifier, 1);
      const diffMod = conds.reduce((p, c) => p * c.difficultyModifier, 1);
      dEdit.executeSync(
        `UPDATE set_prefix SET cns_load_modifier = ?, stability_requirement_modifier = ?,
           difficulty_modifier = ?, effective_load_kg = ? WHERE set_id = ?`,
        [cnsMod, eff.stabilityDemand, diffMod, eff.effectiveLoad, setId],
      );
    }
    const nextEditedDetails = { ...get().lastLoggedSetDetails };
    try {
      const refreshed = latestSetDetailForMovement(dEdit, existing.movement_id, get().movements);
      if (refreshed === null) delete nextEditedDetails[existing.movement_id];
      else nextEditedDetails[existing.movement_id] = refreshed;
    } catch {
      delete nextEditedDetails[existing.movement_id];
    }
    set({
      session: {
        ...s,
        sets: s.sets.map((x) =>
          x.set_id === setId
            ? {
                ...x,
                reps: safeReps,
                load_kg: safeLoad,
                rpe: safeRpe,
                tonnage_kg: safeReps * safeLoad,
                timeS: editedTimeS,
                bandLevel: editedBandLevel,
              }
            : x),
      },
      lastLoggedLoads: latestLoadMap(dEdit),
      lastLoggedSetDetails: nextEditedDetails,
    });
  },

  endSession: () => {
    const activeSession = get().session;
    if (activeSession === null) return;
    const d = getDb();
    const finalizedAtMs = Date.now();
    let outcomeDecision: SessionOutcomeDecision | null = null;

    d.executeSync('BEGIN');
    try {
      outcomeDecision = finaliseOpenSessionRows(d, activeSession.sessionId, finalizedAtMs, 'stopped');
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* retain resumable state */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }

    set({
      session: null,
      sessionPlan: [],
      activeSessionPlanSlotId: null,
      activeMovementId: null,
      runner: null,
      sessionMode: null,
      preparation: null,
      activeSessionAccessContext: null,
      substitution: null,
      movementAvailabilityRevision: get().movementAvailabilityRevision + 1,
      lastEndedSessionId: outcomeDecision === null ? null : activeSession.sessionId,
      error: null,
    });
    get().refreshVector();
    get().refreshBlock();
    get().computePrescription([]);
  },
  refreshEarlierOpenSessions: () => {
    set({
      earlierOpenSessions: earlierOpenSessionEntries(getDb(), localToday(), get().session?.sessionId ?? null),
    });
  },
  finishEarlierSession: (sessionId) => {
    const d = getDb();
    const entry = earlierOpenSessionEntries(d, localToday(), get().session?.sessionId ?? null)
      .find((row) => row.sessionId === sessionId);
    if (entry === undefined) {
      set({ error: 'That workout is no longer open.' });
      get().refreshEarlierOpenSessions();
      return false;
    }
    if (entry.loggedSetCount === 0 && !entry.safetyStop) {
      set({ error: 'Nothing was logged in that workout, so there is nothing to keep. Discard it instead.' });
      return false;
    }
    const finalizedAtMs = Date.now();
    d.executeSync('BEGIN');
    try {
      finaliseOpenSessionRows(d, sessionId, finalizedAtMs, 'after_the_fact');
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* the workout stays open */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    set({ error: null });
    get().refreshBlock();
    get().refreshEarlierOpenSessions();
    return true;
  },
  discardEarlierSession: (sessionId) => {
    const d = getDb();
    const entry = earlierOpenSessionEntries(d, localToday(), get().session?.sessionId ?? null)
      .find((row) => row.sessionId === sessionId);
    if (entry === undefined) {
      set({ error: 'That workout is no longer open.' });
      get().refreshEarlierOpenSessions();
      return false;
    }
    if (!entry.canDiscard) {
      set({ error: 'Only an empty workout can be discarded.' });
      return false;
    }
    d.executeSync('BEGIN');
    try {
      deleteEmptySessionRows(d, sessionId);
      d.executeSync('DELETE FROM session_runner_checkpoint WHERE session_id = ?', [sessionId]);
      d.executeSync('COMMIT');
    } catch (error) {
      try { d.executeSync('ROLLBACK'); } catch { /* the workout stays open */ }
      set({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    set({ error: null });
    get().refreshEarlierOpenSessions();
    return true;
  },
  computePrescription: (_patterns, today = localToday()) => {
    const supported = get().requireTrainingSupport('daily-prescription', undefined, `session-date:${today}`);
    const { vector, profile, session } = get();
    if (!supported) {
      // A hold withholds the coach's suggestions, never today's stop: a restart
      // must not lose it, and it must not outlive its day.
      try { get().showRecordedStop(today); } catch { /* the stop already shown stays */ }
      return;
    }
    const d = getDb();
    // The whole three-layer derivation is the pure, machine-verified
    // derivePrescription (verify:policy [6]); this is only its SQL adapter.
    const read = readTodaysReports(d, today);
    const { reports, chestStopDay } = read;
    // A recorded halt still governs on a day with no readiness inputs.
    if (vector === null) { set({ prescription: null });
      // Reads recorded halts only: nothing is prescribed here.
      get().showRecordedStop(today, read);
      return;
    }
    const ctx = profileCtx(d, today, session !== null ? session.sessionId : -1);
    const derived = derivePrescription({ vector, profile, ctx, reports });
    // Display only (#186): what the operative report itself changed, read as
    // today's prescription with the reports against the same derivation
    // without them. Nothing below feeds back into the prescription.
    let report: OperativeReportSummary | null = null;
    if (derived.directive !== null && !derived.directive.halt) {
      const operativeText = derived.directive.matchedCue;
      const rows = rowsOf<{ raw_text: string; matched_entry_id: string }>(d.executeSync(
        'SELECT raw_text, matched_entry_id FROM subjective_report WHERE date = ? AND matched_entry_id IS NOT NULL ORDER BY report_id',
        [today],
      )).filter((row) => entryById(row.matched_entry_id)?.text === operativeText);
      const row = rows[rows.length - 1];
      if (row !== undefined) {
        const baseline = derivePrescription({ vector, profile, ctx, reports: [] });
        report = {
          text: row.raw_text,
          entryId: row.matched_entry_id,
          effect: reportEffectBetween(derived.vector, baseline.vector, false),
        };
      }
    }
    set({
      prescription: { vector: derived.vector, source: derived.source, forDate: today, report },
      profileNotes: derived.notes,
      // Mirror persistence exactly: no operative report today means no
      // banner — a stale in-memory halt must never outlive its day.
      lastTriage: derived.directive !== null
        ? { kind: 'matched', directive: derived.directive, chestStopDay }
        : null,
      today,
    });
  },

  showRecordedStop: (today, read) => {
    const { profile, session } = get();
    const d = getDb();
    const { reports, chestStopDay } = read ?? readTodaysReports(d, today);
    const haltReports = reports.filter((report) => report.wasHalt);
    if (haltReports.length > 0) {
      const derivedHalt = derivePrescription({
        vector: blankVector(today),
        profile,
        ctx: profileCtx(d, today, session !== null ? session.sessionId : -1),
        reports: haltReports,
      });
      if (derivedHalt.directive?.halt === true) {
        set({ lastTriage: { kind: 'matched', directive: derivedHalt.directive, chestStopDay }, today });
      }
      return;
    }
    // No halt is recorded for today, so one still in memory is an earlier
    // day's and ends with it, as on a day with readiness (above). Every halt
    // is saved before it is shown, so today's own can never be cleared here.
    // Today's report that does not stop training keeps its banner.
    const shown = get().lastTriage;
    if (shown !== null && (reports.length === 0 || (shown.kind === 'matched' && shown.directive.halt))) {
      set({ lastTriage: null, today });
    }
  },

  loadTodaySafetyReports: () => {
    if (db === null) return [];
    const d = getDb();
    const today = localToday();
    const rows = rowsOf<{
      report_id: number; reported_at_ms: number; raw_text: string; matched_entry_id: string | null;
      halt: number; load_modifier: number | null; set_modifier: number | null; rpe_cap: number | null;
      severity: number | null;
    }>(d.executeSync(
      `SELECT sr.report_id, sr.reported_at_ms, sr.raw_text, sr.matched_entry_id, sr.halt,
              sr.load_modifier, sr.set_modifier, sr.rpe_cap, rs.severity
         FROM subjective_report sr LEFT JOIN report_severity rs ON rs.report_id = sr.report_id
        WHERE sr.date = ? ORDER BY sr.report_id`,
      [today],
    ));
    // What each report changed is read against today's plan with no report,
    // from the same pure derivation the operative path uses. With no
    // readiness, the plan's own neutral figures stand in.
    const { vector, profile, session } = get();
    const baseline = vector !== null
      ? derivePrescription({
        vector,
        profile,
        ctx: profileCtx(d, today, session !== null ? session.sessionId : -1),
        reports: [],
      }).vector
      : { load_modifier: 1, set_modifier: 0, rpe_cap: profile.base_rpe_cap };
    return rows.map((row) => {
      const entry = row.matched_entry_id === null ? undefined : entryById(row.matched_entry_id);
      const halt = row.halt === 1;
      const effect = row.load_modifier !== null && row.set_modifier !== null && row.rpe_cap !== null
        ? reportEffectBetween(
          { load_modifier: row.load_modifier, set_modifier: row.set_modifier, rpe_cap: row.rpe_cap },
          baseline,
          halt,
        )
        : halt ? reportEffectBetween(baseline, baseline, true) : null;
      return {
        reportId: row.report_id,
        reportedAtMs: row.reported_at_ms,
        text: row.raw_text,
        severity: row.severity,
        entryId: row.matched_entry_id,
        halt,
        effect,
        followUp: entry?.guardrail.follow_up ?? null,
      };
    });
  },

  setEmbedder: (e) => {
    embedder = e;
    set({ triageReady: e !== null });
  },

  setSafetyReader: (r) => {
    safetyReader = r;
  },

  askQuestion: async (text) => {
    if (get().status !== 'ready' || text.trim().length === 0 || text.length > 300) return null;
    const releaseLease = tryAcquireDataMutationLease();
    if (releaseLease === null) { set({ error: DATA_LOCKED_MESSAGE }); return null; }
    const athleteId = get().activeAthleteId;
    const contextRevision = athleteContextRevision;
    const askedAt = Date.now();
    set({ error: null });
    try {
      const scan = scanRedFlags(text);
      let result: QuestionResult = { outcome: scan.pain || scan.systemic ? 'refer' : 'none', shown: [] };
      if (!scan.pain && !scan.systemic && embedder !== null) {
        if (questionIndex === null) {
          const asset = require('../../../../packages/inference/assets/question-vectors.json') as {
            dim: number; entryIds: string[]; vectors: number[][];
          };
          questionIndex = { matrix: packVectors(asset.vectors, asset.dim), entryIds: asset.entryIds, dim: asset.dim };
        }
        result = routeQuestion(text, await embedder.embed(text), questionIndex);
      }
      if (athleteContextRevision !== contextRevision || get().activeAthleteId !== athleteId || dbAthleteId !== athleteId || db === null) return null;
      const termId = result.shown[0] ?? null;
      getDb().executeSync('INSERT INTO question_log (asked_at, question_text, outcome_kind, glossary_term_id) VALUES (?, ?, ?, ?)',
        [askedAt, text, termId === null ? result.outcome : 'card', termId]);
      return result;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) });
      return null;
    } finally { releaseLease(); }
  },

  reportSubjective: async (text, severity) => {
    // A report typed after midnight must land on the NEW day — persisting it
    // under a stale date would make the resulting halt vanish on restart.
    get().rolloverDay();
    const { vector, triaging: wasTriaging } = get();
    const today = localToday();
    const raw = text.trim();
    if (raw.length === 0 || raw.length > 500) return false;
    // Evaluate deterministic keyword red flags BEFORE consulting `triaging`: a
    // hung non-halting report already in flight (`wasTriaging`) must never
    // block or delay a subsequent keyword safety halt on the shared ORT queue.
    const keywordBaseline = resolveReport(raw, null);
    const keywordHalts =
      keywordBaseline.confident
      && keywordBaseline.entry !== null
      && keywordBaseline.entry.guardrail.halt;
    if (get().status !== 'ready' || vector === null || (wasTriaging && !keywordHalts)) return false;
    // The report belongs to the athlete whose database is open NOW. The lease
    // keeps that database bound through the inference await (switch, create
    // and restore are refused until it settles), so a delayed safety report
    // can never be written into — or halt — another athlete.
    const releaseLease = tryAcquireDataMutationLease();
    if (releaseLease === null) {
      set({ error: DATA_LOCKED_MESSAGE });
      return false;
    }
    const athleteId = get().activeAthleteId;
    const contextRevision = athleteContextRevision;
    const myReportEpoch = ++subjectiveReportEpoch;
    // The UI forces a 1-10 severity before processing; clamp at the boundary.
    const safeSeverity = Math.round(clamp(severity, 1, 10));
    // Once the report is written it is stored. A refresh that fails after that
    // is reported through `error`, never as "not sent" (a retry would store the
    // report twice), and no earlier result is left on screen as this report's
    // answer. A halt, this report's or an earlier one today, is never hidden.
    const refreshFailedAfterStore = (error: unknown, ownHalt: SessionDirective | null): void => {
      const previous = get().lastTriage;
      const earlierHalt = previous !== null && previous.kind === 'matched' && previous.directive.halt ? previous : null;
      set({
        error: error instanceof Error ? error.message : String(error),
        lastTriage: ownHalt !== null
          ? { kind: 'matched', directive: ownHalt, chestStopDay: earlierHalt?.chestStopDay ?? null }
          : earlierHalt,
      });
    };
    activeTriagingCount += 1;
    set({ triaging: true });
    try {
      // Semantic routing is OPTIONAL; the keyword safety layer inside
      // resolveReport works with `null` (embedder absent or failed). When an
      // earlier report is already in flight (`wasTriaging`) and this report is
      // a deterministic keyword halt, bypass the shared ORT queue entirely.
      let semantic: TriageResult | null = null;
      if (!(wasTriaging && keywordHalts) && embedder !== null) {
        try {
          semantic = triage(await embedder.embed(raw), getCodebase());
          set({ triageReady: true });
        } catch {
          // Matching could not run (model or session unavailable): the
          // readiness flag says so, so the report is not called "did not match".
          semantic = null;
          set({ triageReady: false });
        }
      }
      // A keyword or semantic halt is already final: the safety reader can only
      // add caution, so it is never consulted (and can never delay the halt or
      // hold the lease) when the shipped resolution halts.
      const baseline = wasTriaging && keywordHalts ? keywordBaseline : resolveReport(raw, semantic);
      const baselineHalts =
        baseline.confident && baseline.entry !== null && baseline.entry.guardrail.halt;
      let readerPrediction: SafetyReaderPrediction | null = null;
      let codebaseEntries: readonly PhraseEntry[] = [];
      if (!baselineHalts && safetyReader !== null) {
        try {
          codebaseEntries = getCodebase().entries;
          readerPrediction = await safetyReader.classify(raw);
        } catch {
          // Safety reader (or the codebase it combines with) unavailable or
          // failed: preserve exact shipped semantic + keyword behavior.
          readerPrediction = null;
        }
      }
      // Defence in depth behind the lease: never resolve "the current
      // database" for a report started in another athlete context. Nothing is
      // written, and the athlete is told so rather than the report vanishing.
      if (athleteContextRevision !== contextRevision || get().activeAthleteId !== athleteId
        || dbAthleteId !== athleteId || db === null) {
        set({ error: 'Your report was not saved because the athlete changed while it was being checked. Please report it again.' });
        return false;
      }
      const commitDay = localToday();
      const needsDaySync = commitDay !== today || vector.date !== commitDay;
      if (needsDaySync) syncDay(commitDay);
      const commitVector = get().vector;
      const resolved =
        baselineHalts || readerPrediction === null
          ? baseline
          : resolveReportWithSafetyReader(raw, semantic, readerPrediction, codebaseEntries);
      const d = getDb();
      if (!resolved.confident || resolved.entry === null) {
        // No curated match, no red-flag language: log for codebase curation,
        // change NOTHING about the prescription.
        d.executeSync(
          `INSERT INTO subjective_report (date, reported_at_ms, raw_text, matched_entry_id, similarity, halt, load_modifier, set_modifier, rpe_cap)
           VALUES (?, ?, ?, NULL, ?, 0, NULL, NULL, NULL)`,
          [commitDay, Date.now(), raw, resolved.similarity],
        );
        try {
          get().computePrescription([], commitDay);
          const triageAfter = get().lastTriage;
          if (
            subjectiveReportEpoch === myReportEpoch
            && (triageAfter === null || triageAfter.kind !== 'matched' || !triageAfter.directive.halt)
          ) {
            set({ lastTriage: { kind: 'rejected' } });
          }
        } catch (error) {
          refreshFailedAfterStore(error, null);
        }
        return true;
      }
      // Persist the routing outcome. The audit snapshot uses the SAME pure
      // derivation as the operative path (this entry alone on today's
      // profile-limited base) — never the current prescription, which may
      // already carry another guardrail (compounding) or yesterday's date.
      const activeSession = get().session;
      const audit = derivePrescription({
        vector: commitVector ?? blankVector(commitDay),
        profile: get().profile,
        ctx: profileCtx(d, commitDay, activeSession !== null ? activeSession.sessionId : -1),
        reports: [{ entry: resolved.entry, severity: safeSeverity }],
      });
      const haltDirective = audit.directive?.halt === true ? audit.directive : null;
      const auditHalt = haltDirective !== null;
      const auditAdjustment = commitVector !== null || auditHalt ? audit.vector : null;
      // A safety halt is a store boundary, not merely a red screen. Commit the
      // report and exact runner checkpoint together so a relaunch cannot reopen
      // logging between a report and its safety state.
      const activeRunner = get().runner;
      const activeMode = get().sessionMode;
      const haltedRunner = auditHalt && activeSession !== null && activeRunner !== null && activeMode !== null
        ? advanceSessionRunner(activeRunner, { kind: 'HALT', atMs: Date.now(), reason: 'safety' })
        : null;
      d.executeSync('BEGIN');
      try {
        d.executeSync(
          `INSERT INTO subjective_report (date, reported_at_ms, raw_text, matched_entry_id, similarity, halt, load_modifier, set_modifier, rpe_cap)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            commitDay, Date.now(), raw, resolved.entry.id, resolved.similarity,
            auditHalt ? 1 : 0, auditAdjustment?.load_modifier ?? null,
            auditAdjustment?.set_modifier ?? null, auditAdjustment?.rpe_cap ?? null,
          ],
        );
        // Persist the severity (012 side-car) so the pure re-derivation survives a
        // restart with the severity gate intact.
        const reportId = rowsOf<{ id: number }>(
          d.executeSync('SELECT last_insert_rowid() AS id'),
        )[0]?.id;
        if (reportId !== undefined) {
          d.executeSync(
            'INSERT INTO report_severity (report_id, severity) VALUES (?, ?)',
            [reportId, safeSeverity],
          );
        }
        if (haltedRunner !== null && haltedRunner !== activeRunner && activeSession !== null && activeMode !== null) {
          persistRunnerCheckpoint(d, activeSession.sessionId, activeMode, haltedRunner);
        }
        // A safety halt stops the session, and with it any open preparation —
        // in the same transaction as the report, so a relaunch cannot reopen it.
        if (auditHalt && activeSession !== null) {
          stopOpenSessionPreparation(d, activeSession.sessionId, Date.now());
        }
        d.executeSync('COMMIT');
      } catch (error) {
        try { d.executeSync('ROLLBACK'); } catch { /* safety report is atomic */ }
        set({ error: error instanceof Error ? error.message : String(error) });
        return false;
      }
      if (haltDirective !== null) {
        // An earlier chest stop the same day keeps its advice beside this one.
        const earlier = get().lastTriage;
        const chestToday = resolved.entry.id === CHEST_STOP_ENTRY_ID
          || (earlier?.kind === 'matched' && earlier.chestStopDay === commitDay);
        set({
          ...(haltedRunner !== null && haltedRunner !== activeRunner ? runnerSelection(haltedRunner) : {}),
          lastTriage: { kind: 'matched', directive: haltDirective, chestStopDay: chestToday ? commitDay : null },
        });
      }
      try {
        if (auditHalt && activeSession !== null && get().session?.sessionId === activeSession.sessionId) {
          set({ preparation: readSessionPreparation(d, activeSession.sessionId) });
        }
        // Re-derive the operative prescription from persistence (single source
        // of truth; also sets lastTriage to the now-operative directive).
        get().computePrescription([], commitDay);
        // Acknowledge a confident match that did NOT become operative — either
        // positive sentiment OR a complaint the severity gate de-escalated to
        // benign (DOMS) — unless a restrictive report from earlier today still
        // governs, in which case computePrescription kept that honest directive.
        if (!auditHalt && subjectiveReportEpoch === myReportEpoch && get().lastTriage === null) {
          set({ lastTriage: { kind: 'positive', cue: resolved.entry.cue, entryId: resolved.entry.id } });
        }
      } catch (error) {
        refreshFailedAfterStore(error, haltDirective);
      }
      return true;
    } finally {
      activeTriagingCount = Math.max(0, activeTriagingCount - 1);
      set({ triaging: activeTriagingCount > 0 });
      releaseLease();
    }
  },

  resetTrainingData: () => {
    if (get().session !== null) {
      set({ error: 'End the active session before resetting training data.' });
      return false;
    }
    const releaseLease = tryAcquireDataMutationLease();
    if (releaseLease === null) {
      set({ error: mutationRefusalMessage() });
      return false;
    }
    try {
      set({ error: null });
      let d: DB;
      let had: { c: number } | undefined;
      let hadModuleTables: { c: number } | undefined;
      let inTx = false;
      try {
        d = getDb();
        const moduleTablesCountSql =
          'SELECT (SELECT count(*) FROM athlete_goal_observation)'
          + ' + (SELECT count(*) FROM session_preparation_item)'
          + ' + (SELECT count(*) FROM session_preparation)'
          + ' + (SELECT count(*) FROM session_slot_backoff)'
          + ' + (SELECT count(*) FROM planned_slot_backoff)'
          + ' + (SELECT count(*) FROM training_program_meet_countdown)'
          + ' + (SELECT count(*) FROM training_block_meet_meta)'
          + ' + (SELECT count(*) FROM block_emphasis)'
          + ' + (SELECT count(*) FROM activity_occurrence) AS c';
        had = rowsOf<{ c: number }>(d.executeSync(
          'SELECT (SELECT count(*) FROM history_import_capability_evidence) + (SELECT count(*) FROM history_import_set) + (SELECT count(*) FROM history_import_session) + (SELECT count(*) FROM history_import) + (SELECT count(*) FROM import_readiness_daily) + (SELECT count(*) FROM bodyweight_daily) + (SELECT count(*) FROM movement_capability_attestation) + (SELECT count(*) FROM movement_prior_experience) + (SELECT count(*) FROM capability_session_evidence) + (SELECT count(*) FROM set_target) + (SELECT count(*) FROM session_runner_checkpoint) + (SELECT count(*) FROM session_slot_target) + (SELECT count(*) FROM planned_slot_disposition) + (SELECT count(*) FROM planned_slot_autopilot) + (SELECT count(*) FROM planned_slot_athlete_override) + (SELECT count(*) FROM planned_slot_legacy_role_allowance) + (SELECT count(*) FROM planned_slot_routine_decision) + (SELECT count(*) FROM planned_slot_target) + (SELECT count(*) FROM planned_slot_load_intent) + (SELECT count(*) FROM planned_session_routine_context) + (SELECT count(*) FROM planned_session_method) + (SELECT count(*) FROM planned_session_focus_ext) + (SELECT count(*) FROM session_plan_slot) + (SELECT count(*) FROM session_slot_swap_cause) + (SELECT count(*) FROM session_origin) + (SELECT count(*) FROM set_prefix) + (SELECT count(*) FROM set_metric) + (SELECT count(*) FROM set_record) + (SELECT count(*) FROM set_dose_target) + (SELECT count(*) FROM session_note) + (SELECT count(*) FROM session_feel) + (SELECT count(*) FROM session_feel_extra_reason) + (SELECT count(*) FROM question_log) + (SELECT count(*) FROM report_severity) + (SELECT count(*) FROM slot_override) + (SELECT count(*) FROM planned_slot) + (SELECT count(*) FROM planned_session) + (SELECT count(*) FROM block_meta) + (SELECT count(*) FROM suspension_episode WHERE ended_at_ms IS NULL) + (SELECT count(*) FROM training_program_day_routine) + (SELECT count(*) FROM training_program_slot_override) + (SELECT count(*) FROM training_program_day_focus_ext) + (SELECT count(*) FROM training_program_schedule_mode) + (SELECT count(*) FROM training_program_movement_preference) + (SELECT count(*) FROM training_program_day) + (SELECT count(*) FROM training_block_program) + (SELECT count(*) FROM training_program) + (SELECT count(*) FROM session) + (SELECT count(*) FROM session_outcome) + (SELECT count(*) FROM micro_cycle) + (SELECT count(*) FROM macro_cycle) + (SELECT count(*) FROM training_block) + (SELECT count(*) FROM suspension_episode_program) + (SELECT count(*) FROM block_suspension_origin) + (SELECT count(*) FROM subjective_report) + (SELECT count(*) FROM niggle) + (SELECT count(*) FROM one_rep_max) + (SELECT count(*) FROM return_checkin_ack) + (SELECT count(*) FROM hrv_daily) + (SELECT count(*) FROM resting_hr_daily) + (SELECT count(*) FROM sleep_daily) + (SELECT count(*) FROM spo2_daily) + (SELECT count(*) FROM spo2_sample) + (SELECT count(*) FROM mech_daily) + (SELECT count(*) FROM state_vector_kinestrike) + (SELECT count(*) FROM state_vector) AS c',
        ))[0];
        hadModuleTables = rowsOf<{ c: number }>(d.executeSync(moduleTablesCountSql))[0];
        d.executeSync('BEGIN');
        inTx = true;
      // Children before parents, so it is correct whether or not foreign_keys is
      // ON. KEEPS athlete_profile / movement library / preferences / profile_slot.
      d.executeSync('DELETE FROM history_import_capability_evidence');
      d.executeSync('DELETE FROM history_import_set');
      d.executeSync('DELETE FROM history_import_session');
      d.executeSync('DELETE FROM history_import');
      d.executeSync('DELETE FROM import_readiness_daily');
      d.executeSync('DELETE FROM bodyweight_daily');
      // Goal OBSERVATIONS are measurement history and go with it. The goals
      // themselves and the focus are the athlete's stated intentions and are
      // kept, like the rest of the profile.
      deleteAllGoalObservations(d);
      d.executeSync('DELETE FROM movement_capability_attestation');
      d.executeSync('DELETE FROM movement_prior_experience');
      d.executeSync('DELETE FROM capability_session_evidence');
      d.executeSync('DELETE FROM set_target');
      // 065 preparation, children first. Named explicitly for the same reason
      // as planned_slot_load_intent below: session.session_id is reused once
      // the table is empty, and an orphan surviving an FK-OFF reset would sit
      // under a brand new session's id.
      deleteAllSessionPreparation(d);
      d.executeSync('DELETE FROM session_runner_checkpoint');
      d.executeSync('DELETE FROM session_slot_target');
      d.executeSync('DELETE FROM planned_slot_disposition');
      d.executeSync('DELETE FROM planned_slot_autopilot');
      d.executeSync('DELETE FROM planned_slot_athlete_override');
      d.executeSync('DELETE FROM planned_slot_legacy_role_allowance');
      d.executeSync('DELETE FROM planned_slot_routine_decision');
      d.executeSync('DELETE FROM planned_slot_target');
      // L1(a) load intent. Named explicitly rather than left to the cascade for
      // the same reason as the two suspension side-cars below, and the
      // consequence here is sharper: planned_slot.planned_slot_id is INTEGER
      // PRIMARY KEY with no AUTOINCREMENT, so ids are REUSED once the table is
      // emptied. An orphan surviving an FK-OFF reset would silently re-attach a
      // declared implement to a brand new slot the athlete never chose it for —
      // intent arriving by a route other than explicit declaration, which is
      // exactly what L1(a) forbids. 062 puts no delete guard on this table (only
      // the re-pointing guard), so this needs no parent-first ordering.
      d.executeSync('DELETE FROM planned_slot_load_intent');
      d.executeSync('DELETE FROM planned_session_routine_context');
      d.executeSync('DELETE FROM planned_session_method');
      d.executeSync('DELETE FROM planned_session_focus_ext');
      // 071 records, each before its parent. Named explicitly for the reason
      // given for preparation above: ids are reused once the parent is empty,
      // and an orphan surviving an FK-OFF reset would attach an old record to
      // new work.
      d.executeSync('DELETE FROM session_skipped_slot');
      d.executeSync('DELETE FROM session_slot_swap_cause');
      d.executeSync('DELETE FROM session_slot_backoff');
      d.executeSync('DELETE FROM planned_slot_backoff');
      d.executeSync('DELETE FROM training_program_meet_countdown');
      d.executeSync('DELETE FROM training_block_meet_meta');
      d.executeSync('DELETE FROM session_plan_slot_planned_count');
      d.executeSync('DELETE FROM session_plan_slot_replacement');
      d.executeSync('DELETE FROM session_plan_slot');
      d.executeSync('DELETE FROM session_origin');
      d.executeSync('DELETE FROM set_prefix');
      d.executeSync('DELETE FROM set_load_shown');
      d.executeSync('DELETE FROM set_metric');
      d.executeSync('DELETE FROM set_record');
      // 026 snapshot immutability permits deletion only after its parent is
      // gone. With FKs on the parent cascade already emptied this table; with
      // FKs off this explicit pass removes the now-parentless rows.
      d.executeSync('DELETE FROM set_dose_target');
      d.executeSync('DELETE FROM session_note');
      d.executeSync('DELETE FROM session_feel');
      d.executeSync('DELETE FROM session_feel_extra_reason');
      d.executeSync('DELETE FROM question_log');
      d.executeSync('DELETE FROM report_severity');
      d.executeSync('DELETE FROM slot_override');
      d.executeSync('DELETE FROM planned_slot');
      d.executeSync('DELETE FROM planned_session_warmup_override');
      d.executeSync('DELETE FROM planned_session');
      d.executeSync('DELETE FROM block_meta');
      // The OPEN episode, and only it, before its program/block parents.
      //
      // Leaving it behind is the defect this line closes: nextMacroPosition
      // returns the frozen index for as long as an episode is open, so a wipe
      // that keeps one leaves the athlete pinned at a position whose entire
      // block history no longer exists, and every block generated afterwards
      // is minted at that same frozen index. A BLANKET delete cannot be used —
      // 059's trg_suspension_episode_no_delete_closed_bd aborts on the first
      // CLOSED row and, inside this single transaction, that abort rolls the
      // whole reset back. Closed episodes are history; whether a training-data
      // wipe should keep them is an owner question (M1(a) forbids blocking
      // whole-athlete erasure, which deletes the DB FILE, not rows), so this
      // does not answer it.
      //
      // Order: before training_program/training_block so the open episode's
      // 059 side-cars cascade from their OWN episode rather than being carried
      // off by a program or block parent.
      d.executeSync('DELETE FROM suspension_episode WHERE ended_at_ms IS NULL');
      d.executeSync('DELETE FROM training_program_day_routine');
      d.executeSync('DELETE FROM training_program_slot_override');
      d.executeSync('DELETE FROM training_program_day_focus_ext');
      d.executeSync('DELETE FROM training_program_schedule_mode');
      d.executeSync('DELETE FROM training_program_movement_preference');
      d.executeSync('DELETE FROM training_program_day');
      d.executeSync('DELETE FROM training_block_program');
      d.executeSync('DELETE FROM training_program');
      // Activity ledger (#355): wipe recorded activity occurrences and their
      // child rows, preserving recurring schedules (`activity_definition`,
      // `activity_series`, `activity_flexibility_tag`). Fail closed any clinician
      // support hold that pointed to a wiped occurrence.
      d.executeSync('DELETE FROM recommendation_activity_basis');
      d.executeSync('DELETE FROM activity_source_link');
      d.executeSync('DELETE FROM activity_completion');
      d.executeSync(
        "UPDATE health_support_scope SET target_kind = 'unresolved', occurrence_id = NULL WHERE target_kind = 'activity_occurrence'",
      );
      d.executeSync('DELETE FROM activity_occurrence');
      d.executeSync('DELETE FROM session');
      // Same parent-first rule as set_dose_target.
      d.executeSync('DELETE FROM session_outcome');
      d.executeSync('DELETE FROM micro_cycle');
      d.executeSync('DELETE FROM macro_cycle');
      deleteBlockEmphasisFor(d, 'all');
      d.executeSync('DELETE FROM training_block');
      // The 059 side-cars, AFTER every one of their parents is gone — the same
      // parent-first rule set_dose_target and session_outcome follow above.
      // With FKs ON the cascades already emptied both; with FKs OFF this pass
      // removes the now-parentless rows rather than orphaning them, which
      // matters more here than elsewhere: training_block reuses rowids once the
      // table is empty, so a surviving block_suspension_origin row would
      // attribute a BRAND NEW post-reset block to a deleted episode and hide it
      // from nextMacroPosition forever. 062 permits exactly this delete and no
      // more — it refuses one only while a row's parents are still present, so
      // moving these two lines above their parents fails the reset closed
      // instead of silently erasing live attribution.
      d.executeSync('DELETE FROM suspension_episode_program');
      d.executeSync('DELETE FROM block_suspension_origin');
      d.executeSync('DELETE FROM subjective_report');
      d.executeSync('DELETE FROM niggle');
      d.executeSync('DELETE FROM one_rep_max');
      d.executeSync('DELETE FROM return_checkin_ack');
      d.executeSync('DELETE FROM hrv_daily');
      d.executeSync('DELETE FROM resting_hr_daily');
      d.executeSync('DELETE FROM sleep_daily');
      d.executeSync('DELETE FROM spo2_daily');
      d.executeSync('DELETE FROM spo2_sample');
      d.executeSync('DELETE FROM mech_daily');
      d.executeSync('DELETE FROM state_vector_kinestrike');
      d.executeSync('DELETE FROM state_vector');
      d.executeSync('COMMIT');
      inTx = false;
    } catch (e) {
      if (inTx) {
        try { d!.executeSync('ROLLBACK'); } catch { /* ignore rollback error */ }
      }
      set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    athleteContextRevision += 1;
    // Reflect the now-empty DB in memory — EVERY derived surface, not just
    // 1RMs (audit B1: stale prescription/session/plan state survived the
    // reset). profileNotes intentionally stay: athlete_profile — including
    // injury/mobility notes — is preserved by this wipe and the dialog says so.
    set({
      athleteContextRevision,
      oneRepMaxes: {},
      lastLoggedLoads: {}, lastLoggedSetDetails: {}, hasDemoHistory: false,
      session: null, sessionPlan: [], activeSessionPlanSlotId: null, activeMovementId: null, runner: null, sessionMode: null,
      preparation: null,
      freeFormWarmupOverride: null,
      activeSessionAccessContext: null, activePriorExperienceMovementIds: [],
      movementAvailabilityRevision: get().movementAvailabilityRevision + 1,
      prescription: null, substitution: null, lastTriage: null, niggles: [],
      returnCheckin: null,
      block: null, blockMeta: null, blockMeetMeta: null, blockSessions: [], todayPlan: null, program: null,
      blockEmphasis: null,
      lastEndedSessionId: null,
      // The open episode was just deleted above; leaving the field set would
      // keep the UI showing a suspension card the database no longer backs.
      suspension: null,
    });
    get().refreshVector();
    get().refreshBlock();
    get().refreshProgram();
    get().refreshNiggles();
    get().refreshReturnCheckin();
    get().refreshFocusAndGoals();
    get().refreshSport();
    get().refreshWarmupPresets();
    // Re-read from the wiped file rather than trusting the set() above: this is
    // the same read every other surface here gets, and it is what makes the
    // in-memory value and the database agree after the wipe.
    get().refreshSuspension();
    get().refreshActivityLedger();
    return ((had?.c ?? 0) + (hadModuleTables?.c ?? 0)) > 0;
    } finally {
      releaseLease();
    }
  },

  loadDemoAthlete: (): DemoLoadResult => {
    const d = getDb();
    const existing = rowsOf<{ c: number }>(
      d.executeSync('SELECT count(*) AS c FROM session'),
    )[0];
    if (existing !== undefined && existing.c > 0) return 'blocked_existing_data'; // never touch real data
    const adapter: DemoSql = {
      run: (sql, params = []) => {
        d.executeSync(sql, params as (string | number | null)[]);
      },
      one: <T,>(sql: string, params: readonly (string | number | null)[] = []) =>
        rowsOf<T>(d.executeSync(sql, params as (string | number | null)[]))[0],
    };
    const today = localToday();
    d.executeSync('BEGIN');
    try {
      generateDemoHistory(adapter, today, DEMO_DAYS);
      d.executeSync(SPO2_FOLD_SQL);
      d.executeSync(SPO2_TRIM_SQL, [Date.now() - 14 * 86_400_000]);
      for (const date of demoDates(today, DEMO_DAYS)) {
        d.executeSync(MATERIALIZE_STATE_VECTOR_SQL, [date]);
      }
      d.executeSync('COMMIT');
    } catch (e) {
      d.executeSync('ROLLBACK');
      set({ error: e instanceof Error ? e.message : String(e) });
      throw e instanceof Error ? e : new Error(String(e));
    }
    const movements = rowsOf<MovementRow>(
      d.executeSync(MOVEMENT_LIBRARY_SQL),
    ).map(movementFromRow);
    set({ movements, lastLoggedLoads: latestLoadMap(d), lastLoggedSetDetails: latestSetDetailMap(d, movements), hasDemoHistory: dbHasDemoHistory(d) });
    get().refreshVector();
    get().computePrescription([]);
    return 'loaded';
  },

  dismissOutcome: () => {
    set({ lastEndedSessionId: null });
  },

  loadSessionOutcome: (sessionId) => {
    try {
      const res = getDb().executeSync(
        'SELECT outcome_kind, finalized_at_ms FROM session_outcome WHERE session_id = ?',
        [sessionId],
      );
      const rows = rowsOf<{ outcome_kind: string; finalized_at_ms: number }>(res);
      if (rows.length > 0) {
        return {
          outcomeKind: rows[0].outcome_kind,
          finalizedAtMs: rows[0].finalized_at_ms,
        };
      }
      return null;
    } catch (e) {
      return null;
    }
  },

  loadRecentOutcomes: (limit = 20) => {
    try {
      // Walk 2 (W2-9): the session id lets Progress open the session's summary.
      // #201: each row also says what the session was (planned focus, or an
      // extra session) and how many exercises and sets it had.
      const res = getDb().executeSync(
        `SELECT so.session_id, so.outcome_kind, so.finalized_at_ms, so.origin_kind,
                (SELECT COUNT(DISTINCT sr.movement_id) FROM set_record sr WHERE sr.session_id = so.session_id) AS exercise_count,
                so.logged_set_count,
                (SELECT MIN(COALESCE(psfe.focus, ps.focus)) FROM set_record sr
                   JOIN set_target st ON st.set_id = sr.set_id
                   JOIN planned_slot pl ON pl.planned_slot_id = st.source_planned_slot_id
                   JOIN planned_session ps ON ps.planned_session_id = pl.planned_session_id
                   LEFT JOIN planned_session_focus_ext psfe ON psfe.planned_session_id = ps.planned_session_id
                  WHERE sr.session_id = so.session_id) AS focus
           FROM session_outcome so
          ORDER BY so.finalized_at_ms DESC LIMIT ?`,
        [limit],
      );
      const rows = rowsOf<{
        session_id: number; outcome_kind: string; finalized_at_ms: number; origin_kind: string;
        exercise_count: number; logged_set_count: number; focus: string | null;
      }>(res);
      return rows.map((r) => ({
        sessionId: r.session_id,
        outcomeKind: r.outcome_kind,
        finalizedAtMs: r.finalized_at_ms,
        focus: r.focus,
        originKind: r.origin_kind,
        exerciseCount: r.exercise_count,
        loggedSetCount: r.logged_set_count,
      }));
    } catch (e) {
      console.error('Failed to load recent session outcomes:', e);
      return [];
    }
  },

  // Calibration Policy v1 section 4. Qualifying evidence is a session carrying at
  // least ONE logged set — an empty shell is not training evidence, and an athlete
  // with no qualifying history is never prompted. Acknowledgement is keyed on that
  // qualifying date, so one detected gap prompts at most once.
  refreshReturnCheckin: () => {
    const d = getDb();
    if (!d) return;
    const lastQualifyingRow = rowsOf<{ max_date: string | null }>(
      d.executeSync(
        `SELECT MAX(qualifying_date) AS max_date FROM (
          SELECT s.session_date AS qualifying_date FROM session s
            WHERE EXISTS (SELECT 1 FROM set_record r WHERE r.session_id = s.session_id)
          UNION ALL
          SELECT his.session_date AS qualifying_date FROM history_import_session his
            JOIN history_import hi USING (history_import_id)
            -- R6: readiness eligibility is an EXPLICIT policy field and is required
            -- here, not implied by integrity verification. 029's CHECK is
            -- (readiness_eligible = 0 OR verified = 1): eligibility implies
            -- verification, never the converse, so "verified = 1" alone admits
            -- readiness-ineligible imports and lets them suppress the layoff
            -- check-in. Scoped to the return check-in only — capability evidence
            -- (see the verified-import read above) is a different policy domain
            -- and deliberately still qualifies on verification alone.
            WHERE hi.verified = 1
              AND hi.readiness_eligible = 1
              AND EXISTS (SELECT 1 FROM history_import_set hiset WHERE hiset.history_import_session_id = his.history_import_session_id)
        )`,
      ),
    )[0];
    const lastQualifyingDate = lastQualifyingRow?.max_date ?? null;
    if (lastQualifyingDate === null) {
      set({ returnCheckin: null });
      return;
    }
    const daysSinceLastTrained = Math.max(
      0,
      Math.floor((isoUtcMs(localToday()) - isoUtcMs(lastQualifyingDate)) / 86400000),
    );
    if (!evaluateReturn(daysSinceLastTrained).isLayoff) {
      set({ returnCheckin: null });
      return;
    }
    const acked = rowsOf<{ c: number }>(
      d.executeSync('SELECT COUNT(*) AS c FROM return_checkin_ack WHERE last_qualifying_date = ?',
        [lastQualifyingDate]),
    )[0];
    if ((acked?.c ?? 0) > 0) {
      set({ returnCheckin: null });
      return;
    }
    // A dismissal holds for the rest of the session; the acknowledgement ledger
    // is what suppresses the prompt across boots.
    const current = get().returnCheckin;
    if (current?.isDismissed && current.lastQualifyingDate === lastQualifyingDate) return;
    set({
      returnCheckin: {
        lastQualifyingDate,
        daysSinceLastTrained,
        options: RETURN_OPTIONS,
        isDismissed: false,
      },
    });
  },

  // Records the acknowledgement and NOTHING else. Numerical return modifiers are
  // deferred under Calibration Policy v1, so neither action rewrites a planned
  // dose: 'review_first_session' only routes the athlete to the existing plan
  // review controls (BlockScreen owns that navigation).
  confirmReturnCheckin: (action) => {
    const d = getDb();
    const checkin = get().returnCheckin;
    if (d && checkin !== null) {
      d.executeSync(
        `INSERT OR IGNORE INTO return_checkin_ack
           (last_qualifying_date, acknowledged_action, acknowledged_at_ms) VALUES (?, ?, ?)`,
        [checkin.lastQualifyingDate, action, Date.now()],
      );
    }
    set({ returnCheckin: null });
  },

  dismissReturnCheckin: () => {
    const current = get().returnCheckin;
    if (current === null) return;
    set({ returnCheckin: { ...current, isDismissed: true } });
  },

  setManualPin: (key, pinned) => {
    const next = setAthleteManualPin(get().activeAthleteId, key, pinned);
    set({ manualPins: next });
  },

  resetManualPins: () => {
    const next = resetAthleteManualPins(get().activeAthleteId);
    set({ manualPins: next });
  },

  loadLatestComparableChange: () => {
    try {
      const d = getDb();
      const latest = rowsOf<{ session_id: number; session_date: string }>(d.executeSync(
        `SELECT so.session_id, s.session_date
           FROM session_outcome so
           JOIN session s ON s.session_id = so.session_id
          ORDER BY so.finalized_at_ms DESC, so.session_id DESC
          LIMIT 1`,
      ))[0];
      if (latest === undefined) return null;
      const movementById = new Map(get().movements.map((m) => [m.movement_id, m]));
      const currentRows = rowsOf<{
        movement_id: number; movement_name: string; reps: number; load_kg: number;
        time_s: number | null; applied_prefixes: string | null;
      }>(d.executeSync(
        `SELECT sr.movement_id, m.name AS movement_name, sr.reps, sr.load_kg,
                tm.value AS time_s, sp.applied_prefixes
           FROM set_record sr
           JOIN movement m ON m.movement_id = sr.movement_id
           LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
           LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
          WHERE sr.session_id = ?
          ORDER BY sr.set_id`,
        [latest.session_id],
      ));
      if (currentRows.length === 0) return null;
      const previousRows = rowsOf<{
        movement_id: number; reps: number; load_kg: number; session_id: number; session_date: string;
        time_s: number | null; applied_prefixes: string | null;
      }>(d.executeSync(
        `SELECT sr.movement_id, sr.reps, sr.load_kg, sr.session_id, s.session_date,
                tm.value AS time_s, sp.applied_prefixes
           FROM set_record sr
           JOIN session s ON s.session_id = sr.session_id
           JOIN session_outcome prev_so ON prev_so.session_id = sr.session_id
           LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
           LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
          WHERE sr.session_id < ?
            AND sr.movement_id IN (SELECT movement_id FROM set_record WHERE session_id = ?)
          ORDER BY sr.session_id, sr.set_index`,
        [latest.session_id, latest.session_id],
      ));
      if (previousRows.length === 0) return null;
      const grouped = groupSummaryExercises(currentRows.map((row) => ({
        movementId: row.movement_id,
        movementName: row.movement_name,
        reps: row.reps,
        loadKg: row.load_kg,
        timeS: row.time_s,
        sessionPlanSlotId: null,
        plannedSets: null,
      })));
      const currentBasesByMovement = new Map<number, Set<LoadBasis>>();
      for (const row of currentRows) {
        const basis = loadBasisFromHistoricalSet(movementById.get(row.movement_id), row.applied_prefixes);
        let bases = currentBasesByMovement.get(row.movement_id);
        if (bases === undefined) {
          bases = new Set<LoadBasis>();
          currentBasesByMovement.set(row.movement_id, bases);
        }
        bases.add(basis);
      }
      const exercises = grouped.map((exercise) => {
        const bases = currentBasesByMovement.get(exercise.movementId);
        const loadBasis: LoadBasis = bases !== undefined && bases.size === 1
          ? [...bases][0]!
          : 'unknown';
        return {
          ...exercise,
          perDumbbell: loadBasis === 'kg_per_dumbbell',
          loadBasis,
        };
      });
      const priorSessionDates: Record<number, string> = {};
      const previousSets = previousRows.map((row) => {
        priorSessionDates[row.session_id] = row.session_date;
        return {
          movementId: row.movement_id,
          reps: row.reps,
          loadKg: row.load_kg,
          sessionId: row.session_id,
          timeS: row.time_s,
          loadBasis: loadBasisFromHistoricalSet(movementById.get(row.movement_id), row.applied_prefixes),
        };
      });
      return computeLatestComparableChange({
        sessionId: latest.session_id,
        sessionDate: latest.session_date,
        exercises,
        previousSets,
        priorSessionDates,
      });
    } catch {
      return null;
    }
  },
};
});

/** Verified historical per-dumbbell determination for a single logged set.
 *  Relies solely on immutable catalog support or the set's own recorded
 *  set_prefix.applied_prefixes — never on mutable movement_load_intent or
 *  planned_slot_load_intent, which can disagree with the logged entry. */
const historicalPerDumbbellForSet = (
  movement: { readonly supportedPrefixes: readonly string[] } | undefined,
  appliedPrefixesJson: string | null,
): boolean | null => {
  if (movement !== undefined) {
    const prefixes = movement.supportedPrefixes ?? [];
    if (!prefixes.includes('DB')) return false;
    if (prefixes.length === 1 && prefixes[0] === 'DB') return true;
  }
  if (appliedPrefixesJson !== null) {
    try {
      const parsed = JSON.parse(appliedPrefixesJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        if (parsed.includes('DB')) return true;
        return null;
      }
    } catch { /* fall through */ }
  }
  return null;
};

const loadBasisFromHistoricalSet = (
  movement: { readonly supportedPrefixes: readonly string[] } | undefined,
  appliedPrefixesJson: string | null,
): LoadBasis => {
  const perDb = historicalPerDumbbellForSet(movement, appliedPrefixesJson);
  if (perDb === true) return 'kg_per_dumbbell';
  if (perDb === false) return 'kg';
  return 'unknown';
};

/** Verified DB provenance for demo athlete history (only generateDemoHistory writes these macro_cycle rows). */
const dbHasDemoHistory = (d: DB): boolean => {
  try {
    const row = rowsOf<{ has_demo: number }>(d.executeSync(
      "SELECT EXISTS(SELECT 1 FROM macro_cycle WHERE name IN ('Block A: Base + Comp Camp', 'Block B: Rebuild + Second Camp')) AS has_demo",
    ))[0];
    return row !== undefined && row.has_demo === 1;
  } catch {
    return false;
  }
};

/** Latest dated set for one movement (used on single-set deletion without touching unrelated movements). */
const latestSetDetailForMovement = (
  d: DB,
  movementId: number,
  movements: readonly Movement[],
): LastLoggedSetDetail | null => {
  const row = rowsOf<{
    load_kg: number; reps: number; session_date: string;
    time_s: number | null; applied_prefixes: string | null;
  }>(d.executeSync(
    `SELECT sr.load_kg, sr.reps, s.session_date,
            tm.value AS time_s, sp.applied_prefixes
       FROM set_record sr
       JOIN session s ON s.session_id = sr.session_id
       LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
       LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
      WHERE sr.movement_id = ?
      ORDER BY sr.set_id DESC
      LIMIT 1`,
    [movementId],
  ))[0];
  if (row === undefined) return null;
  const movement = movements.find((m) => m.movement_id === movementId);
  return {
    loadKg: row.load_kg,
    reps: row.reps,
    date: row.session_date,
    timeS: row.time_s,
    perDumbbell: historicalPerDumbbellForSet(movement, row.applied_prefixes),
  };
};

/** Latest dated set per movement for optional manual Load History pin (Blueprint Phase 3). */
const latestSetDetailMap = (d: DB, movements: readonly Movement[] = []): Record<number, LastLoggedSetDetail> => {
  const movementById = new Map(movements.map((m) => [m.movement_id, m]));
  const rows = rowsOf<{
    movement_id: number; load_kg: number; reps: number; session_date: string;
    time_s: number | null; applied_prefixes: string | null;
  }>(d.executeSync(
    `SELECT sr.movement_id, sr.load_kg, sr.reps, s.session_date,
            tm.value AS time_s, sp.applied_prefixes
       FROM set_record sr
       JOIN session s ON s.session_id = sr.session_id
       LEFT JOIN set_metric tm ON tm.set_id = sr.set_id AND tm.metric = 'time_s'
       LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
      WHERE sr.set_id IN (SELECT MAX(set_id) FROM set_record GROUP BY movement_id)`,
  ));
  return Object.fromEntries(
    rows.map((row) => [
      row.movement_id,
      {
        loadKg: row.load_kg,
        reps: row.reps,
        date: row.session_date,
        timeS: row.time_s,
        perDumbbell: historicalPerDumbbellForSet(movementById.get(row.movement_id), row.applied_prefixes),
      },
    ]),
  );
};

/** The block generator's input, built from stored state. Generate and the single-day
 *  rebuild both call this, so a rebuilt day obeys the same equipment, capability,
 *  safety and autopilot rules as a freshly generated block. Reads only. */
const generateBlockFromStoredState = (args: {
  d: DB;
  profile: UserProfile;
  movements: readonly Movement[];
  niggles: readonly NiggleInput[];
  priorExperience: ReadonlySet<number>;
  today: string;
  startDate: string;
  schemaType: SchemaType;
  macroBlockIndex: number;
  scheduleMode?: ProgramScheduleMode;
  programDays: ProgramDayPreference[] | undefined;
  introductoryWeek1?: boolean;
  competitionDateOverride?: string | null;
  includeCompletedBlockId?: number;
}): {
  plan: BlockPlan;
  suspensionBeforeGeneration: ReturnType<typeof openSuspension>;
  blockEmphasisInput: ProgramEmphasis | null;
} => {
  const {
    d, profile, movements, niggles, priorExperience, today, startDate,
    schemaType, macroBlockIndex, scheduleMode, programDays, introductoryWeek1,
    competitionDateOverride, includeCompletedBlockId,
  } = args;
  const safetyExcluded = safetyExcludedMovementIdsFor(movements, profile, niggles);
  const capabilityAvailableWeightRoom = capabilityAvailableMovementIds(
    d, movements, profile, 'weight_room', priorExperience, safetyExcluded,
  );
  const capabilityAvailableSport = capabilityAvailableMovementIds(
    d, movements, profile, 'sport_conditioning', priorExperience, safetyExcluded,
  );
  const chainInputs = chainPlanningInputs(d);
  // OW-001: the athlete's own declarations, read once and threaded in.
  const declaredIntents = readMovementLoadIntents(d);
  const powerNamesGenerate = powerPreferredMovementNames(d);
  const longitudinalControl = readLongitudinalControlContext(d, {
    profile,
    movements,
    macroBlockIndex,
    introductoryWeek1,
    ...(includeCompletedBlockId !== undefined ? { includeCompletedBlockId } : {}),
  });
  const genMovements: GeneratorMovement[] = movements.map((m) => ({
    movement_id: m.movement_id,
    name: m.name,
    pattern: m.pattern as MovementPattern,
    is_compound: m.is_compound,
    required: m.required,
    // Phase 16: tier gating — beginners see Beginner + whitelisted staples.
    difficulty: m.difficulty,
    beginner_ok: m.beginnerOk,
    sportTracking: m.sportTracking,
    capability_available_weight_room: capabilityAvailableWeightRoom.has(m.movement_id),
    capability_available_sport_conditioning: capabilityAvailableSport.has(m.movement_id),
    // Store-side null <-> generator-side "absent" (see blockGenerator).
    scope: m.scope ?? undefined,
    // L1(a) 2026-08-29: the implement PLANNED for the slot, never dropdown
    // order. Ambiguous movements stay undeclared and fail closed to loaded.
    plannedImplement: plannedImplementFor(m, declaredIntents, profile.equipment_inventory),
    // #228 (Option B): domain membership only, read by main-lift spacing so
    // an undeclared movement that could be bodyweight is not counted loaded.
    bodyweightSupported: m.supportedPrefixes.includes('Bodyweight'),
    // L2(b): chain membership and the chain's own bar, as typed inputs.
    progressionGroup: chainInputs.get(m.movement_id)?.group,
    chainAdvancementReps: chainInputs.get(m.movement_id)?.bar,
    // Session-time contract: a time-based slot is frozen from its own policy.
    timePolicy: m.loggingMode === 'time' && m.timePolicy !== null ? m.timePolicy : undefined,
  }));
  // Phase 13 Step 4 — autopilot hydration. A bounded, READ-ONLY, n+1-free pull
  // of the trailing 3-week window: ONE grouped per-(date,pattern) set aggregate
  // (set_record ⋈ session ⋈ movement ⋈ set_prefix ⋈ the per-set set_target
  // snapshot) + ONE windowed niggle scan. mech_daily is the cross-movement raw
  // rollup (no per-pattern dimension) so it is NOT the per-pattern source and
  // stays untouched; state_vector supplies the calendar. detectFlaws then feeds
  // the generator, which auto-corrects the next (entirely forward-dated) block.
  const AUTOPILOT_WINDOW_DAYS = 21;
  // The window is the FIXED 21-calendar-day grid (gap-tolerant, oldest first),
  // NOT the sparse set of materialized state_vector dates — so rest-day niggles
  // are not dropped and detectFlaws' EMA recency stays per-calendar-day.
  const winCalendar = demoDates(today, AUTOPILOT_WINDOW_DAYS);
  const winStart = winCalendar[0];
  const svByDate = new Map(rowsOf<StateVectorRow>(d.executeSync(
    'SELECT * FROM state_vector WHERE date >= ? AND date <= ? ORDER BY date',
    [winStart, today],
  )).map((r) => [r.date, r] as const));
  // Align state_vector to the calendar (rest day → neutral placeholder); F reads
  // only the length, so the placeholders are inert but keep the grid fixed at 21.
  const windowVectors: StateVectorRow[] = winCalendar.map((dt) => svByDate.get(dt) ?? blankVector(dt));
  const setAgg = rowsOf<{
    date: string; pattern: MovementPattern; set_count: number;
    sum_delta_rpe: number; delta_count: number; sum_attenuation: number;
  }>(d.executeSync(
    `SELECT s.session_date AS date, m.pattern AS pattern, COUNT(*) AS set_count,
            COALESCE(SUM(CASE WHEN sr.rpe IS NOT NULL AND st.target_rpe IS NOT NULL THEN sr.rpe - st.target_rpe END), 0) AS sum_delta_rpe,
            SUM(CASE WHEN sr.rpe IS NOT NULL AND st.target_rpe IS NOT NULL THEN 1 ELSE 0 END) AS delta_count,
            SUM(1.0 / MAX(1.0, COALESCE(sp.effective_load_kg, sr.load_kg) / MAX(sr.load_kg, 0.01))) AS sum_attenuation
     FROM set_record sr
     JOIN session s ON s.session_id = sr.session_id
     JOIN movement m ON m.movement_id = sr.movement_id
     LEFT JOIN set_prefix sp ON sp.set_id = sr.set_id
     LEFT JOIN set_target st ON st.set_id = sr.set_id
     WHERE s.session_date >= ? AND s.session_date <= ?
     GROUP BY s.session_date, m.pattern`,
    [winStart, today],
  ));
  // Niggles are bucketed to LOCAL calendar days in JS (mirroring startOfTodayMs),
  // never via SQLite UTC date() — so they agree with session/state_vector dates.
  // Over-fetch by ms then let buildPatternWindow keep only in-calendar dates.
  // Calendar-anchored lower bound: local midnight of the window's OLDEST day,
  // NOT a fixed (WINDOW-1)x24h ms subtraction — that over/under-shoots across a
  // DST transition inside the window and can under-fetch day 0's niggles.
  // buildPatternWindow keeps only in-calendar dates, so any over-fetch is inert.
  const [wsY, wsM, wsD] = winCalendar[0].split('-').map(Number);
  const winStartMs = new Date(wsY, wsM - 1, wsD, 0, 0, 0, 0).getTime();
  const niggleRows = rowsOf<{ region: string; severity: number; reported_at_ms: number }>(d.executeSync(
    'SELECT region, severity, reported_at_ms FROM niggle WHERE reported_at_ms >= ?',
    [winStartMs],
  ));
  const patternWindow = buildPatternWindow(
    winCalendar,
    setAgg.map((r) => ({
      date: r.date, pattern: r.pattern, setCount: r.set_count,
      sumDeltaRpe: r.sum_delta_rpe, deltaCount: r.delta_count, sumAttenuation: r.sum_attenuation,
    })),
    niggleRows.map((r) => ({ date: localDateOf(r.reported_at_ms), region: r.region as Joint, severity: r.severity })),
  );
  // Severe ACTIVE joint load (>= the experience-weighted halt threshold) is a
  // block-level halt → the generator snaps to the recovery template. Uses the
  // SAME local-midnight bound as the active-niggle path (runBlockWipe).
  const haltMin = EXPERIENCE_SEVERITY[profile.training_age].haltMin;
  const maxNiggleToday = rowsOf<{ s: number }>(d.executeSync(
    'SELECT COALESCE(MAX(severity), 0) AS s FROM niggle WHERE reported_at_ms >= ?',
    [startOfTodayMs()],
  ))[0]?.s ?? 0;
  const autopilotGuardrail: Guardrail | null = maxNiggleToday >= haltMin
    ? { load_multiplier: 1, set_delta: 0, rpe_cap_max: 10, halt: true, follow_up: null }
    : null;
  const flawReport = detectFlaws(windowVectors, patternWindow, profile.training_age, autopilotGuardrail);

  const rawBlockEmphasisInput = programEmphasisFor(d, today);
  // Decision of 2026-10-13: a block generated while a suspension is open gets
  // no autopilot effort raise. It consumes no macro position (S6(b)), so the
  // per-position ceiling on raises would not count it. Read once here and
  // checked again at commit, where the block is attributed to the episode.
  const sport = readSportProfile(d);
  const effectiveCompetitionDate = competitionDateOverride !== undefined
    ? competitionDateOverride
    : (sport?.competitionDate ?? null);
  const blockEmphasisInput = rawBlockEmphasisInput !== null && rawBlockEmphasisInput.sport !== null
    ? {
        ...rawBlockEmphasisInput,
        sport: { ...rawBlockEmphasisInput.sport, competitionDate: effectiveCompetitionDate },
      }
    : rawBlockEmphasisInput;
  const suspensionBeforeGeneration = openSuspension(d);
  const plan = generateBlock({
    profile,
    movements: genMovements,
    startDate,
    schemaType,
    macroBlockIndex,
    autopilotRpeRaisePermitted: suspensionBeforeGeneration === null,
    ...(scheduleMode === undefined ? {} : { scheduleMode }),
    programDays,
    flawReport,
    longitudinalControl,
    powerPreferredMovementNames: powerNamesGenerate,
    ...(blockEmphasisInput === null ? {} : { emphasis: blockEmphasisInput }),
    competitionDate: effectiveCompetitionDate,
    sportId: sport?.sportId ?? null,
  });
  return { plan, suspensionBeforeGeneration, blockEmphasisInput };
};

/** True once any session has been started from this planned session. */
const plannedSessionStarted = (d: DB, plannedSessionId: number): boolean =>
  Number(rowsOf<{ c: number }>(d.executeSync(
    'SELECT COUNT(*) AS c FROM session_origin WHERE source_planned_session_id = ?',
    [plannedSessionId],
  ))[0]?.c ?? 0) > 0;

/** One slot against the access boundary: the profile must permit the movement in
 *  this day's context, and the capability check must make it available. startSession
 *  and Today both judge slots with this, so the conflict Today shows is the refusal
 *  Start would give. */
const plannedSessionIsFromRoutine = (d: DB, plannedSessionId: number): boolean =>
  rowsOf<{ planned_session_id: number }>(d.executeSync(
    'SELECT planned_session_id FROM planned_session_method WHERE planned_session_id = ?',
    [plannedSessionId],
  )).length > 0
  || rowsOf<{ hit: number }>(d.executeSync(
    `SELECT 1 AS hit
       FROM planned_session ps
       JOIN training_block_program tbp ON tbp.block_id = ps.block_id
       JOIN training_program_day_routine tpdr
         ON tpdr.program_id = tbp.program_id AND tpdr.day_index = ps.day_index
      WHERE ps.planned_session_id = ?
      LIMIT 1`,
    [plannedSessionId],
  )).length > 0;

/** One slot is outside the athlete's access boundary iff capability or profile access blocks it. */
const slotOutsideAccessBoundary = (
  slot: { movementId: number },
  movements: readonly Movement[],
  profile: UserProfile,
  executionContext: ExecutableMovementAccessContext,
  capabilityAvailable: ReadonlySet<number>,
): boolean => !permittedForProfile(
    movements.find((movement) => movement.movement_id === slot.movementId),
    profile,
    executionContext,
  ) || !capabilityAvailable.has(slot.movementId);

const classifySlotsAccessConflict = (
  slots: readonly { movementId: number }[],
  movements: readonly Movement[],
  profile: UserProfile,
  executionContext: ExecutableMovementAccessContext,
  verdicts: readonly MovementAvailability[],
): 'equipment' | 'non_equipment' | null => {
  const verdictById = new Map(verdicts.map((v) => [v.movementId, v]));
  let hasEquipmentConflict = false;
  for (const slot of slots) {
    const movement = movements.find((m) => m.movement_id === slot.movementId);
    if (!permittedForProfile(movement, profile, executionContext)) {
      return 'non_equipment';
    }
    const verdict = verdictById.get(slot.movementId);
    if (verdict === undefined || verdict.state !== 'available') {
      if (
        verdict === undefined
        || verdict.reasons.length === 0
        || verdict.reasons.some((reason) => reason !== 'equipment')
      ) {
        return 'non_equipment';
      }
      hasEquipmentConflict = true;
    }
  }
  return hasEquipmentConflict ? 'equipment' : null;
};

/** The access boundary for a planned day, judged the same way startSession judges it. */
const todayPlanAccessConflictReason = (
  d: DB,
  plan: Pick<TodayPlan, 'focus' | 'slots'>,
  movements: readonly Movement[],
  profile: UserProfile,
  priorExperience: ReadonlySet<number>,
  niggles: readonly NiggleInput[],
): 'equipment' | 'non_equipment' | null => {
  const executionContext = accessContextForBlockFocus(plan.focus as BlockFocus);
  const verdicts = capabilityMovementAvailability(
    d, movements, profile, executionContext, priorExperience,
    safetyExcludedMovementIdsFor(movements, profile, niggles),
  );
  return classifySlotsAccessConflict(plan.slots, movements, profile, executionContext, verdicts);
};

const todayPlanOutsideAccessBoundary = (
  d: DB,
  plan: Pick<TodayPlan, 'focus' | 'slots'>,
  movements: readonly Movement[],
  profile: UserProfile,
  priorExperience: ReadonlySet<number>,
  niggles: readonly NiggleInput[],
): boolean => todayPlanAccessConflictReason(d, plan, movements, profile, priorExperience, niggles) !== null;

/** Writes one planned session's slots, each with the attribution rows that go with it. */
const insertPlannedSlots = (
  d: DB,
  plannedSessionId: number,
  slots: BlockPlan['sessions'][number]['slots'],
  ctx: { movements: readonly Movement[]; declaredIntents: ReadonlyMap<number, MovementPrefix>; profile: UserProfile },
): void => {
  const { movements, declaredIntents, profile } = ctx;
  for (const sl of slots) {
    const movement = movements.find((m) => m.movement_id === sl.movement_id);
    const target = targetForMovement(movement, sl.reps);
    // Time policies own their default set count. The generated plan may
    // still be reduced later by readiness, but never grown past policy.
    const plannedSets = defaultSetsForTarget(movement, sl.sets);
    const legacyReps = target.kind === 'reps' ? target.reps : sl.reps;
    d.executeSync(
      'INSERT INTO planned_slot (planned_session_id, slot_index, movement_id, sets, reps, target_rpe) VALUES (?, ?, ?, ?, ?, ?)',
      [plannedSessionId, sl.slot_index, sl.movement_id, plannedSets, legacyReps, sl.target_rpe],
    );
    const plannedSlotId = rowsOf<{ id: number }>(d.executeSync('SELECT last_insert_rowid() AS id'))[0]!.id;
    // L1(a): record the PROSPECTIVE load intent for this slot (059). Only
    // when it is actually declared — an absent row means "undeclared" and
    // is read as the conservative loaded path, which is why nothing is
    // written for an ambiguous movement.
    const slotImplement = movement === undefined ? undefined : plannedImplementFor(movement, declaredIntents, profile.equipment_inventory);
    if (slotImplement !== undefined) {
      d.executeSync(
        'INSERT INTO planned_slot_load_intent (planned_slot_id, planned_implement) VALUES (?, ?)',
        [plannedSlotId, slotImplement],
      );
    }
    if (sl.autopilotDelta !== undefined) {
      d.executeSync(
        'INSERT INTO planned_slot_autopilot (planned_slot_id, rpe_delta, set_delta, reason) VALUES (?, ?, ?, ?)',
        [plannedSlotId, sl.autopilotDelta.rpe_delta, sl.autopilotDelta.set_delta, sl.autopilotDelta.reason],
      );
    }
    if (sl.athleteOverride !== undefined) {
      d.executeSync(
        `INSERT INTO planned_slot_athlete_override (planned_slot_id, source, mrv_ceiling_sets, above_mrv)
         VALUES (?, ?, ?, ?)`,
        [
          plannedSlotId,
          sl.athleteOverride.source,
          sl.athleteOverride.mrv_ceiling_sets,
          sl.athleteOverride.above_mrv ? 1 : 0,
        ],
      );
    }
    d.executeSync(
      `INSERT INTO planned_slot_target (planned_slot_id, target_kind, target_reps, target_seconds)
       VALUES (?, ?, ?, ?)`,
      [
        plannedSlotId,
        target.kind,
        target.kind === 'reps' ? target.reps : null,
        target.kind === 'time' ? target.seconds : null,
      ],
    );
    if (sl.backOff !== undefined && target.kind === 'reps') {
      d.executeSync(
        `INSERT INTO planned_slot_backoff (planned_slot_id, sets, reps, target_rpe, load_multiplier)
         VALUES (?, ?, ?, ?, ?)`,
        [plannedSlotId, sl.backOff.sets, sl.backOff.reps, sl.backOff.targetRpe, sl.backOff.loadMultiplier],
      );
    }
  }
};
