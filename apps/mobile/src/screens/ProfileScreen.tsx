/**
 * ProfileScreen.tsx — the 10-category athlete questionnaire (ATHLETE tab).
 *
 * Every answer is a hard input to the prescription chain's profile-clamp
 * layer, persisted to the single-row user_profile table on change (no save
 * button to forget). Keyboard-light: chips for enums, ±steppers for numbers;
 * free text only for injury/mobility notes.
 *
 * Law 1: Zero hex literals in screen files — use theme tokens.
 * Law 2: Selected chips = inverted white fill (textHi fill, ink0 text). NOT chalk.
 * Law 3: Zero red/amber/green anywhere.
 * Law 4: Touch targets >= 56pt.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  BIG4_LIFTS,
  effectiveRpeCeiling,
  ENERGY_SYSTEMS,
  STANDARD_EQUIPMENT_ITEMS,
  SPECIALIST_EQUIPMENT_ITEMS,
  EQUIPMENT_PRESETS,
  HISTORY_IMPORT_AI_PROMPT,
  implementAvailable,
  HISTORY_IMPORT_EXAMPLE,
  OBJECTIVES,
  parseHistoryImport,
  TRAINING_AGES,
  type EquipmentItem,
  type HistoryParseResult,
  type UserProfile,
} from '@ak/inference';
import { FocusGoalsPanel } from '../components/FocusGoalsPanel';
import { SportPanel } from '../components/SportPanel';
import { WarmupPresetsPanel } from '../components/WarmupPresetsPanel';
import appJson from '../../app.json';
import { theme } from '../theme/theme';
import KeyboardAwareScrollView from '../components/KeyboardAwareScrollView';
import { useStore } from '../state/useStore'; import { DEFAULT_MANUAL_PINS, countActiveManualPins } from '../state/manualPins';
import { coachModeAthleteName } from '../state/coachModeAthlete';
import { useBackupStore } from '../state/backupStore';
import {
  ADD_ATHLETE_BACKUP_WARNING, addingAthleteExceedsBackupCap, measureBackupSize, type BackupSizeEstimate,
} from '../state/backupCapacity';
import { useSubViewBack } from '../navigation/navigation';
import { formatAthleteDate } from '../state/athleteDate';
import { CompactDescription, Chip, Stepper, QuietAction, Disclosure, ListRow, PrimaryButton, SecondaryButton } from '../components/ui';
import { measuredDayDetail } from './measuredDayDetail';
import InfoTip from '../components/InfoTip';
import { OneRmRow, oneRmClampNote } from '../components/OneRmRow';
import { biometricsCopy, providerForPlatform } from '../state/biometricsCopy';
import CoachVerificationLabScreen from './CoachVerificationLabScreen';
import GlossaryScreen from './GlossaryScreen';
import ActivitiesScreen from './ActivitiesScreen';
import { OBJECTIVE_LABEL } from './OnboardingScreen';
import HealthTrainingSupportForm from '../components/HealthTrainingSupportForm';
import BackupTransferPanel from '../components/BackupTransferPanel';
import { IS_BETA_BUILD } from '../config/features';

const OUTCOME_LABELS: Record<string, string> = {
  followed_plan: 'Plan followed',
  adapted_session: 'Session adapted',
  stopped_safely: 'Session stopped safely',
  session_recorded: 'Session recorded',
};

const formatFinalizedDate = (ms: number): string => {
  if (ms <= 0) return '—';
  return formatAthleteDate(ms);
};
// ---------------------------------------------------------------------------
// Primitives consuming frozen components from components/ui
// ---------------------------------------------------------------------------
/** Walk W3 (for W4): the objective info button always asked "What does GPP
 *  mean?". It now explains the objective that is selected. Weight loss has no
 *  glossary entry, so it shows no button rather than a wrong one. */
/** Walk W4-4: no preset ever showed as chosen. A preset is shown selected when
 *  the athlete's standard equipment is exactly that preset (specialist items,
 *  which no preset includes, are left out of the comparison). */
export const presetMatches = (inventory: readonly string[], preset: readonly string[]): boolean => {
  const standard = new Set(inventory.filter((item) => (STANDARD_EQUIPMENT_ITEMS as readonly string[]).includes(item)));
  return standard.size === new Set(preset).size && preset.every((item) => standard.has(item));
};

/** Walk W4-6 / #302 194f: the reset did not say whose data it removes (only the
 *  active athlete's), omitted one-rep maxes and prior-date reports, and overstated
 *  that the whole profile stays unchanged. */
export const resetScopeText = (name: string | undefined): string =>
  `This removes ${name ? `${name}'s` : "this athlete's"} training history, telemetry, blocks, one-rep maxes, and reports from every date. Their other profile settings, saved profile slots and other athletes are not changed.`;
export const resetConfirmText = (name: string | undefined): string =>
  `This cannot be undone. Reset ${name ? `${name}'s` : "this athlete's"} training data?`;

/** Walk W4-9: the energy system "i" always explained ATP-PC. It now explains
 *  the chosen system; the glossary has an entry only for ATP-PC so far. */
export const ENERGY_SYSTEM_TIP: Partial<Record<(typeof ENERGY_SYSTEMS)[number], string>> = {
  atp_pc: 'ATP-PC',
};

export const OBJECTIVE_TIP: Partial<Record<(typeof OBJECTIVES)[number], string>> = {
  strength: 'STRENGTH',
  hypertrophy: 'HYPERTROPHY',
  power: 'POWER',
  endurance: 'ENDURANCE',
  gpp: 'GPP',
  hybrid: 'HYBRID',
  rehab: 'RETURN TO TRAINING',
};

interface ChipRowProps<T extends string> {
  label: string;
  options: readonly T[];
  optionLabels?: Readonly<Record<T, string>>;
  value: T;
  onSelect: (v: T) => void;
  /** Glossary key — renders an ⓘ tooltip next to the label. */
  tip?: string;
  /** When true, every chip renders disabled and onSelect is not called. */
  disabled?: boolean;
}
function ChipRow<T extends string>({ label, options, optionLabels, value, onSelect, tip, disabled = false }: ChipRowProps<T>): React.JSX.Element {
  return (
    <View style={styles.field}>
      <View style={styles.fieldLabelRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {tip !== undefined && <InfoTip term={tip} />}
      </View>
      <View style={styles.chipWrap}>
        {options.map((opt) => {
          const text = optionLabels?.[opt] ?? opt.replace(/_/g, ' ').toUpperCase();
          const a11yOption = optionLabels?.[opt] ?? opt.replace(/_/g, ' ');
          return (
            <Chip
              key={opt}
              label={text}
              selected={opt === value}
              disabled={disabled}
              onPress={() => { if (!disabled) onSelect(opt); }}
              accessibilityLabel={`${label}: ${a11yOption}`}
            />
          );
        })}
      </View>
    </View>
  );
}

/**
 * #176: what an objective change will do, said before it is saved. A running
 * program keeps the objective it was built with (its next blocks too); without
 * one, the next block is built for the new objective. The current block never
 * changes. `programObjective` is the running program's own objective (null with
 * no program): after an earlier change it can differ from `from`.
 * `programFinished` is a program in review_due: it has finished, so there is no
 * current block or rest of the program to keep the old objective (owner ruling).
 */
const objectiveDisplayLabel = (objective: string | undefined): string =>
  objective ? (OBJECTIVE_LABEL[objective as keyof typeof OBJECTIVE_LABEL] ?? objective.replace(/_/g, ' ')) : 'Not set';

export const objectiveChangeText = (
  from: string,
  to: string,
  programObjective: string | null,
  hasBlock: boolean,
  hasArchivedBlock = false,
  programFinished = false,
): string => {
  const fromLabel = objectiveDisplayLabel(from);
  const toLabel = objectiveDisplayLabel(to);
  const question = `Change your objective from ${fromLabel} to ${toLabel}?`;
  if (programFinished) {
    return `${question} Your program has finished. Your next program will be built for ${toLabel}.`;
  }
  if (programObjective !== null) {
    const programLabel = objectiveDisplayLabel(programObjective);
    return `${question} Your current block and the rest of your program stay ${programLabel}. ${toLabel.charAt(0).toUpperCase()}${toLabel.slice(1)} is used when you build your next program.`;
  }
  if (hasBlock) return `${question} Your current block stays as it is. Your next block will be built for ${toLabel}.`;
  // Earlier blocks ended: the next block is not the first.
  if (hasArchivedBlock) return `${question} Your next block will be built for ${toLabel}.`;
  return `${question} Your first block will be built for ${toLabel}.`;
};

interface NumberRowProps {
  label: string;
  display: string;
  onDec: () => void;
  onInc: () => void;
  tip?: React.ComponentProps<typeof Stepper>['tip'];
}
function NumberRow({ label, display, onDec, onInc, tip }: NumberRowProps): React.JSX.Element {
  // #161: the info button rides on the stepper's own label row, beside its
  // label, like every other "i" on this screen.
  return (
    <View style={styles.field}>
      <Stepper
        label={label}
        value={display}
        onDecrement={onDec}
        onIncrement={onInc}
        tip={tip}
      />
    </View>
  );
}

// One-rep-max rows live in ../components/OneRmRow (shared with onboarding,
// issue #218); the clamp note stays exported here for existing callers.
export { oneRmClampNote };

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

/** Stand-ins for the database-backed store actions below while the athlete
 *  database is closed: a Coach Mode swap still booting, or a boot that failed.
 *  Profile stays usable then, because it is where the athlete switches back, so
 *  its controls do nothing instead of throwing 'kinetics db not booted' from a
 *  press handler, which no error boundary catches. */
const inertWhileClosed = (): void => undefined;
const refusedWhileClosed = (): boolean => false;

export default function ProfileScreen(): React.JSX.Element {
  // Large text (issue 158): an athlete's name gets a full row, so it is not cut inside a word.
  const { fontScale } = useWindowDimensions();
  const profile = useStore((s) => s.profile);
  const saveProfile = useStore((s) => (s.status === 'ready' ? s.saveProfile : inertWhileClosed));
  const uiPreferences = useStore((s) => s.uiPreferences); const manualPins = useStore((s) => s.manualPins) ?? DEFAULT_MANUAL_PINS;
  const saveUiPreferences = useStore((s) => (s.status === 'ready' ? s.saveUiPreferences : inertWhileClosed)); const setManualPin = useStore((s) => (s.status === 'ready' ? s.setManualPin : inertWhileClosed));
  const loadPreference = useStore((s) => s.loadPreference);
  const saveLoadPreference = useStore((s) => (s.status === 'ready' ? s.saveLoadPreference : refusedWhileClosed));
  const loadIntents = useStore((s) => s.loadIntents);
  const getMovementAvailabilityVerdicts = useStore((s) => s.getMovementAvailabilityVerdicts);
  const movementAvailabilityRevision = useStore((s) => s.movementAvailabilityRevision);
  const niggles = useStore((s) => s.niggles);
  // Coach Mode file swap: createAthlete and switchAthlete close the database,
  // publish PER_ATHLETE_RESET while status is 'booting', and boot() reopens it
  // only after an awaited registry read; a boot that fails leaves it closed
  // under 'error'. This screen starts the swap, so it stays mounted through all
  // of that and re-renders on the reset. Every database read below waits for
  // 'ready' — reading any earlier throws 'kinetics db not booted' into the root
  // error boundary.
  const databaseReady = useStore((s) => s.status === 'ready');
  // AUDIT W4: action-scoped, like the suspension controls on BlockScreen. The
  // save can fail (unknown movement, unsupported implement, a database error)
  // and ProfileScreen mounts NO error surface of its own, so without this the
  // athlete taps a chip, nothing changes, and nothing says why.
  const [intentError, setIntentError] = useState<string | null>(null);
  const saveMovementLoadIntent = useStore((s) => (s.status === 'ready' ? s.saveMovementLoadIntent : refusedWhileClosed));
  const bandLadder = useStore((s) => s.bandLadder);
  const saveBandLevel = useStore((s) => (s.status === 'ready' ? s.saveBandLevel : inertWhileClosed));
  const deleteBandLevel = useStore((s) => (s.status === 'ready' ? s.deleteBandLevel : inertWhileClosed));
  const movements = useStore((s) => s.movements);
  // OW-001: exactly the movements that have a choice to make. A single
  // supported implement is not a choice, so those never appear — which is also
  // why nothing here can be read as taking element zero of a dropdown.
  const ambiguousMovements = useMemo(
    () => {
      if (!databaseReady) return [];
      // AUDIT W3.5-3.7: offer a choice only for movements this athlete can
      // actually do. `library` is the authoritative athlete-facing availability
      // context — LibraryScreenV2 gates its browse list on exactly this — so
      // this reuses an existing contract rather than inventing an eligibility
      // policy. It constrains which movements are OFFERED; it never touches
      // what the answer is, which is what L1(a) forbids inferring.
      const available = new Set(
        getMovementAvailabilityVerdicts('library')
          .filter((v) => v.state === 'available')
          .map((v) => v.movementId),
      );
      // A movement's own equipment requirement gates the MOVEMENT, never the
      // implement, and the two diverge constantly: Walking Lunge requires
      // nothing yet offers BB, Overhead Press requires a barbell yet offers KB.
      // So each option is filtered by what the athlete can actually equip, and
      // a movement is only worth showing when at least two options survive —
      // otherwise there is nothing left to choose between.
      return movements
        .filter((m) => available.has(m.movement_id))
        .map((m) => ({
          ...m,
          offerablePrefixes: m.supportedPrefixes
            .filter((p) => implementAvailable(p, profile.equipment_inventory)),
        }))
        .filter((m) => m.offerablePrefixes.length > 1)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    [databaseReady, movements, getMovementAvailabilityVerdicts, movementAvailabilityRevision, niggles, profile],
  );
  const oneRepMaxes = useStore((s) => s.oneRepMaxes);
  const saveOneRepMax = useStore((s) => (s.status === 'ready' ? s.saveOneRepMax : refusedWhileClosed));
  const biometricsStatus = useStore((s) => s.biometricsStatus);
  const healthCopy = biometricsCopy(providerForPlatform(Platform.OS), biometricsStatus);
  const syncBiometrics = useStore((s) => s.syncBiometrics);
  const requestBiometricsAccess = useStore((s) => s.requestBiometricsAccess);
  const profileSlots = useStore((s) => s.profileSlots);
  const switchProfile = useStore((s) => (s.status === 'ready' ? s.switchProfile : inertWhileClosed));
  const wipeActiveBlockState = useStore((s) => (s.status === 'ready' ? s.wipeActiveBlockState : inertWhileClosed));
  const session = useStore((s) => s.session);
  const activeProgram = useStore((s) => s.program) ?? null;
  const activeBlock = useStore((s) => s.block) ?? null;
  const hasArchivedBlock = useStore((s) => s.hasArchivedBlock) === true;
  // The objective chosen but not yet confirmed, tied to the athlete and profile
  // slot it was chosen for, so a switch never confirms it for someone else.
  const [pendingObjectiveChoice, setPendingObjectiveChoice] = useState<{ objective: UserProfile['objective']; scope: string } | null>(null);
  const resetTrainingData = useStore((s) => s.resetTrainingData);
  const backupWorking = useBackupStore((s) => s.status === 'working');
  const backupHasPreview = useBackupStore((s) => (s.preview ?? null) !== null);
  const restoreRevision = useBackupStore((s) => s.restoreRevision ?? 0);
  const backupActive = backupWorking || backupHasPreview;
  const backupActiveRef = useRef(backupActive);
  useEffect(() => {
    backupActiveRef.current = backupActive;
  }, [backupActive]);
  const athletes = useStore((s) => s.athletes);
  const activeAthleteId = useStore((s) => s.activeAthleteId);
  const athleteContextRevision = useStore((s) => s.athleteContextRevision) ?? 0;
  const activeAthleteName = coachModeAthleteName(athletes, activeAthleteId);
  const switchAthlete = useStore((s) => s.switchAthlete);
  // #224: a one-rep max typed with the keyboard still open is saved for the
  // current athlete before a Coach Mode switch closes its database.
  const oneRmCommits = useRef(new Set<() => void>());
  const registerOneRmCommit = useCallback((commit: () => void) => {
    oneRmCommits.current.add(commit);
    return () => { oneRmCommits.current.delete(commit); };
  }, []);
  const createAthlete = useStore((s) => s.createAthlete);
  const renameAthleteEntry = useStore((s) => s.renameAthleteEntry);
  const deleteAthlete = useStore((s) => s.deleteAthlete);
  const advancedToolsUnlocked = useStore((s) => s.advancedToolsUnlocked);
  const setAdvancedToolsUnlocked = useStore((s) => s.setAdvancedToolsUnlocked);
  const loadRecentOutcomes = useStore((s) => s.loadRecentOutcomes);
  const today = useStore((s) => s.today);
  const importHistory = useStore((s) => s.importHistory);
  const saveBodyweight = useStore((s) => (s.status === 'ready' ? s.saveBodyweight : inertWhileClosed));
  const loadMeasuredHistory = useStore((s) => s.loadMeasuredHistory);

  // Hydrate recent outcomes in effect (never query directly in render body!)
  // Both reads wait for the database (see databaseReady) and re-run when it
  // returns, so a swap shows the new athlete's rows, never the previous one's.
  const [recentOutcomes, setRecentOutcomes] = useState<{ outcomeKind: string; finalizedAtMs: number }[]>([]);
  useEffect(() => {
    setRecentOutcomes(databaseReady ? loadRecentOutcomes(20) : []);
  }, [activeAthleteId, session, loadRecentOutcomes, databaseReady]);

  useEffect(() => {
    const measures = databaseReady ? loadMeasuredHistory(14) : [];
    setRecentMeasures(measures);
    const todayBw = measures.find((row) => row.date === today)?.bodyweightKg ?? null;
    const hydrated = todayBw !== null ? todayBw.toFixed(1) : '';
    savedBodyweightText.current = hydrated;
    bodyweightTyped.current = false;
    bodyweightTextAthleteId.current = activeAthleteId;
    setBodyweightText(hydrated);
  }, [activeAthleteId, today, loadMeasuredHistory, databaseReady]);
  // In-canvas double-confirm states (P2 & P5)
  const [confirmingDeleteAthleteId, setConfirmingDeleteAthleteId] = useState<string | null>(null);
  const [confirmingWipeBlock, setConfirmingWipeBlock] = useState(false);
  const [resetAthleteId, setResetAthleteId] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [coachErrorAthleteId, setCoachErrorAthleteId] = useState<string | null>(null);
  const profileScrollRef = useRef<ScrollView | null>(null);
  const profileScrollOffsetY = useRef<number>(0);
  const [confirmingSwitchProfileId, setConfirmingSwitchProfileId] = useState<number | null>(null);
  const [confirmingDeleteBandLevel, setConfirmingDeleteBandLevel] = useState<number | null>(null);
  const [equipmentItemsOpen, setEquipmentItemsOpen] = useState(false); const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trainingOpen, setTrainingOpen] = useState(false); const [healthOpen, setHealthOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false); const sectionOffsetsY = useRef<Record<string, number>>({});
  const [historyDataOpen, setHistoryDataOpen] = useState(backupActive); const scrollToArea = (key: string): void => { const y = sectionOffsetsY.current[key]; if (y !== undefined) profileScrollRef.current?.scrollTo({ y: Math.max(0, y - theme.space[3]), animated: true }); };
  const [focusGoalsDirty, setFocusGoalsDirty] = useState(false);
  const [sportDirty, setSportDirty] = useState(false);
  const [warmupDirty, setWarmupDirty] = useState(false);
  const [pendingTrainingLeave, setPendingTrainingLeave] = useState<
    | { kind: 'close' }
    | { kind: 'open_activities' }
    | { kind: 'open_glossary' }
    | { kind: 'open_lab' }
    | { kind: 'switch_profile'; slotId: number }
    | { kind: 'switch_athlete'; athleteId: string }
    | { kind: 'create_athlete' }
    | null
  >(null);
  const [historyCloseBlockedNotice, setHistoryCloseBlockedNotice] = useState(false);
  const bandDraftsRef = useRef<Map<number, { generation: string; label: string }>>(new Map());
  const hasUnsavedTrainingDraft = focusGoalsDirty || sportDirty || warmupDirty;
  useEffect(() => {
    if (!hasUnsavedTrainingDraft) setPendingTrainingLeave(null);
  }, [hasUnsavedTrainingDraft]);
  useEffect(() => {
    if (backupActive) {
      setHistoryDataOpen(true);
    } else {
      setHistoryCloseBlockedNotice(false);
    }
  }, [backupActive]);
  useEffect(() => {
    setConfirmingDeleteAthleteId(null);
    setConfirmingWipeBlock(false);
    setResetAthleteId(null);
    setResetError(null);
    setConfirmingSwitchProfileId(null);
    setConfirmingDeleteBandLevel(null);
    setPendingTrainingLeave(null);
    setCoachError(null);
    setCoachErrorAthleteId(null);
    setIntentError(null);
  }, [activeAthleteId]);
  const [historyText, setHistoryText] = useState('');
  const [historyPreview, setHistoryPreview] = useState<HistoryParseResult | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [importVerified, setImportVerified] = useState(false);
  const [includeImportReadiness, setIncludeImportReadiness] = useState(false);
  const [recentMeasures, setRecentMeasures] = useState<ReturnType<typeof loadMeasuredHistory>>([]);
  const [bodyweightText, setBodyweightText] = useState('');
  const savedBodyweightText = useRef('');
  /** The field holds text typed since it was last loaded, saved or reset. Only
   *  that is saved when the keyboard hides or Profile closes. */
  const bodyweightTyped = useRef(false);
  /** The athlete the typed text belongs to: it is never saved to another. */
  const bodyweightTextAthleteId = useRef(activeAthleteId);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [activitiesOpen, setActivitiesOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const buildTapCount = useRef(0);
  const buildTapReset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (buildTapReset.current !== null) clearTimeout(buildTapReset.current);
  }, []);

  const hasSubView =
    glossaryOpen ||
    activitiesOpen ||
    labOpen ||
    pendingTrainingLeave !== null ||
    confirmingDeleteAthleteId !== null ||
    confirmingWipeBlock ||
    confirmingSwitchProfileId !== null ||
    confirmingDeleteBandLevel !== null;
  useSubViewBack(hasSubView, () => {
    if (glossaryOpen) setGlossaryOpen(false);
    else if (activitiesOpen) setActivitiesOpen(false);
    else if (labOpen) setLabOpen(false);
    else if (pendingTrainingLeave !== null) setPendingTrainingLeave(null);
    else if (confirmingDeleteAthleteId !== null) setConfirmingDeleteAthleteId(null);
    else if (confirmingWipeBlock) setConfirmingWipeBlock(false);
    else if (confirmingSwitchProfileId !== null) setConfirmingSwitchProfileId(null);
    else if (confirmingDeleteBandLevel !== null) setConfirmingDeleteBandLevel(null);
  });

  // Coach Mode local UI state (collapsed by default — a beginner never needs it).
  const [coachOpen, setCoachOpen] = useState(false);
  // #173: read the athlete database sizes whenever Coach mode is open, so the
  // warning before another athlete is added reflects the athletes on the phone.
  const [backupEstimate, setBackupEstimate] = useState<BackupSizeEstimate | null>(null);
  useEffect(() => {
    if (!coachOpen) return undefined;
    let live = true;
    void measureBackupSize().then((estimate) => { if (live) setBackupEstimate(estimate); });
    return () => { live = false; };
  }, [coachOpen, athletes.length]);
  // An estimate measured for a different athlete count is stale (an athlete was
  // just added or deleted and the new reading has not finished): use the count.
  const currentBackupEstimate = backupEstimate?.athleteCount === athletes.length ? backupEstimate : null;
  const addWouldExceedBackup = addingAthleteExceedsBackupCap(currentBackupEstimate, athletes.length);
  const [newAthleteName, setNewAthleteName] = useState('');
  const [editingAthleteId, setEditingAthleteId] = useState<string | null>(null);
  const [editAthleteName, setEditAthleteName] = useState('');

  const nextBandLevel = Math.min(20, (bandLadder.length > 0 ? bandLadder[bandLadder.length - 1]!.level : 0) + 1);

  // Free-text notes are committed on end-editing, not per keystroke.
  const [injuryText, setInjuryText] = useState(
    profile.injury_flags.map((f) => `${f.region}: ${f.note}`).join('\n'),
  );
  const [mobilityText, setMobilityText] = useState(
    profile.mobility_limits.map((f) => `${f.region}: ${f.note}`).join('\n'),
  );
  const activeSlotId = profileSlots.find((p) => p.isActive)?.slotId ?? null;
  const [settledSlotId, setSettledSlotId] = useState<number | null>(activeSlotId);
  useEffect(() => {
    if (databaseReady && activeSlotId !== null) setSettledSlotId(activeSlotId);
  }, [databaseReady, activeSlotId]);
  const effectiveSlotId = databaseReady && activeSlotId !== null ? activeSlotId : settledSlotId;
  const objectiveScope = `${activeAthleteId ?? ''}|${activeSlotId ?? ''}`;
  const bandGeneration = `${objectiveScope}|${athleteContextRevision}`;
  const editorGeneration = `${activeAthleteId ?? ''}|${effectiveSlotId ?? ''}|${restoreRevision}`;
  useEffect(() => {
    bandDraftsRef.current.clear();
  }, [databaseReady, bandGeneration]);
  useEffect(() => {
    setPendingTrainingLeave(null);
    setConfirmingSwitchProfileId(null);
  }, [editorGeneration]);
  const pendingObjective = pendingObjectiveChoice !== null && pendingObjectiveChoice.scope === objectiveScope
    ? pendingObjectiveChoice.objective
    : null;
  const setPendingObjective = (objective: UserProfile['objective'] | null): void => {
    setPendingObjectiveChoice(objective === null ? null : { objective, scope: objectiveScope });
  };
  const resetDisclosureState = useCallback(() => {
    setEquipmentItemsOpen(false); setShortcutsOpen(false); setHealthOpen(false);
    setTrainingOpen(false);
    setDisplayOpen(false);
    setHistoryDataOpen(backupActiveRef.current);
    setPendingTrainingLeave(null);
    setHistoryCloseBlockedNotice(false);
    setFocusGoalsDirty(false);
    setSportDirty(false);
    setWarmupDirty(false);
    bandDraftsRef.current.clear();
  }, []);
  const prevAthleteIdRef = useRef(activeAthleteId);
  const prevReadyScopeRef = useRef<string | null>(databaseReady && activeSlotId !== null ? objectiveScope : null);
  useEffect(() => {
    setPendingObjectiveChoice(null);
    if (prevAthleteIdRef.current !== activeAthleteId) {
      prevAthleteIdRef.current = activeAthleteId;
      prevReadyScopeRef.current = databaseReady && activeSlotId !== null ? objectiveScope : null;
      resetDisclosureState();
      return;
    }
    if (!databaseReady || activeSlotId === null) return;
    const prev = prevReadyScopeRef.current;
    prevReadyScopeRef.current = objectiveScope;
    if (prev !== null && prev !== objectiveScope) {
      resetDisclosureState();
    }
  }, [activeAthleteId, activeSlotId, databaseReady, objectiveScope, resetDisclosureState]);

  const commitBodyweight = useCallback(() => {
    // A focused input can still end editing after the database closed.
    if (!databaseReady) return;
    bodyweightTyped.current = false;
    if (bodyweightText === savedBodyweightText.current) return;
    const trimmed = bodyweightText.trim();
    if (trimmed === '') {
      saveBodyweight(today, null);
      savedBodyweightText.current = '';
      setBodyweightText('');
      setRecentMeasures(loadMeasuredHistory(14));
      return;
    }
    const value = Number.parseFloat(trimmed.replace(',', '.'));
    if (!Number.isFinite(value) || value < 20 || value > 500) {
      setBodyweightText(savedBodyweightText.current);
      return;
    }
    const saved = (Math.round(value * 10) / 10).toFixed(1);
    saveBodyweight(today, value);
    savedBodyweightText.current = saved;
    setBodyweightText(saved);
    setRecentMeasures(loadMeasuredHistory(14));
  }, [databaseReady, bodyweightText, saveBodyweight, today, loadMeasuredHistory]);
  // F-03, as #224 for one-rep maxes: Android Back hides the keyboard without
  // ending editing, so typed text is also saved then and when Profile closes.
  const commitTypedBodyweight = useRef(() => undefined as void);
  commitTypedBodyweight.current = () => {
    if (!bodyweightTyped.current) return;
    // During an athlete switch the store, or this text, belongs to someone else.
    if (bodyweightTextAthleteId.current !== activeAthleteId || useStore.getState().activeAthleteId !== activeAthleteId) return;
    commitBodyweight();
  };
  useEffect(() => {
    const hide = Keyboard.addListener('keyboardDidHide', () => commitTypedBodyweight.current());
    return () => {
      hide.remove();
      commitTypedBodyweight.current();
    };
  }, []);

  const commitPendingBandDrafts = useCallback(() => {
    if (!databaseReady) return;
    bandDraftsRef.current.forEach((draft, level) => {
      if (draft.generation !== bandGeneration) return;
      const current = bandLadder.find((b) => b.level === level);
      if (current !== undefined && draft.label !== current.label) {
        saveBandLevel(level, draft.label);
      }
    });
    bandDraftsRef.current.clear();
  }, [databaseReady, bandGeneration, bandLadder, saveBandLevel]);

  const flushCommittedInputs = useCallback(() => {
    oneRmCommits.current.forEach((commit) => commit());
    commitPendingBandDrafts();
    commitBodyweight();
  }, [commitPendingBandDrafts, commitBodyweight]);

  const clearTrainingDraftFlags = useCallback(() => {
    setPendingTrainingLeave(null);
    setFocusGoalsDirty(false);
    setSportDirty(false);
    setWarmupDirty(false);
  }, []);

  const handleTrainingOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      setPendingTrainingLeave((prev) => (prev?.kind === 'close' ? null : prev));
      setTrainingOpen(true);
      return;
    }
    if (hasUnsavedTrainingDraft) {
      setPendingTrainingLeave({ kind: 'close' });
      return;
    }
    oneRmCommits.current.forEach((commit) => commit());
    commitPendingBandDrafts();
    setConfirmingDeleteBandLevel(null);
    setPendingTrainingLeave(null);
    setTrainingOpen(false);
  }, [hasUnsavedTrainingDraft, commitPendingBandDrafts]);

  const discardAndCloseTraining = useCallback(() => {
    oneRmCommits.current.forEach((commit) => commit());
    commitPendingBandDrafts();
    setConfirmingDeleteBandLevel(null);
    clearTrainingDraftFlags();
    setTrainingOpen(false);
  }, [commitPendingBandDrafts, clearTrainingDraftFlags]);

  const openSubView = useCallback((kind: 'open_activities' | 'open_glossary' | 'open_lab') => {
    if (kind === 'open_activities') setActivitiesOpen(true);
    else if (kind === 'open_glossary') setGlossaryOpen(true);
    else setLabOpen(true);
  }, []);

  const requestOpenSubView = useCallback((kind: 'open_activities' | 'open_glossary' | 'open_lab') => {
    if (hasUnsavedTrainingDraft) {
      setPendingTrainingLeave({ kind });
      return;
    }
    flushCommittedInputs();
    setPendingTrainingLeave(null);
    openSubView(kind);
  }, [hasUnsavedTrainingDraft, flushCommittedInputs, openSubView]);

  const discardAndOpenSubView = useCallback((kind: 'open_activities' | 'open_glossary' | 'open_lab') => {
    flushCommittedInputs();
    clearTrainingDraftFlags();
    openSubView(kind);
  }, [flushCommittedInputs, clearTrainingDraftFlags, openSubView]);

  const executeSwitchAthlete = useCallback((athleteId: string) => {
    setCoachError(null);
    setCoachErrorAthleteId(null);
    flushCommittedInputs();
    void (async () => {
      const ok = await switchAthlete(athleteId);
      if (ok === false) {
        setCoachErrorAthleteId(athleteId);
        setCoachError(useStore.getState().error);
      }
    })();
  }, [flushCommittedInputs, switchAthlete]);

  const executeCreateAthlete = useCallback(() => {
    setCoachError(null);
    setCoachErrorAthleteId(null);
    flushCommittedInputs();
    const trimmed = newAthleteName.trim();
    void (async () => {
      const ok = await createAthlete(trimmed.length > 0 ? trimmed : 'New Athlete');
      if (ok === false) {
        setCoachErrorAthleteId(null);
        setCoachError(useStore.getState().error);
        return;
      }
      setNewAthleteName('');
    })();
  }, [flushCommittedInputs, newAthleteName, createAthlete]);

  const handleHistoryDataOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      setHistoryCloseBlockedNotice(false);
      setHistoryDataOpen(true);
      return;
    }
    commitBodyweight();
    if (backupActive) {
      setHistoryCloseBlockedNotice(true);
      return;
    }
    setHistoryCloseBlockedNotice(false);
    setConfirmingWipeBlock(false);
    setResetAthleteId(null);
    setResetError(null);
    setConfirmingSwitchProfileId(null);
    setHistoryDataOpen(false);
  }, [commitBodyweight, backupActive]);

  const effectiveCeiling = effectiveRpeCeiling(profile);
  const effectiveEffortSummary = effectiveCeiling < effectiveRpeCeiling({ ...profile, objective: 'gpp' })
    ? `Effort ceiling ${effectiveCeiling.toFixed(1)} — Your upper setting is ${profile.base_rpe_cap.toFixed(1)}. Return to training caps effort at ${effectiveCeiling.toFixed(1)}.`
    : effectiveCeiling < profile.base_rpe_cap
      ? `Effort ceiling ${effectiveCeiling.toFixed(1)} — Your upper setting is ${profile.base_rpe_cap.toFixed(1)}. Beginner experience caps effort at ${effectiveCeiling.toFixed(1)}.`
      : `Effort ceiling ${effectiveCeiling.toFixed(1)} — Your upper setting (${profile.base_rpe_cap.toFixed(1)}) is the ceiling in use.`;

  const matchedEquipmentPreset = (Object.keys(EQUIPMENT_PRESETS) as (keyof typeof EQUIPMENT_PRESETS)[])
    .find((preset) => presetMatches(profile.equipment_inventory, EQUIPMENT_PRESETS[preset])) ?? null;
  const standardOwnedCount = STANDARD_EQUIPMENT_ITEMS
    .filter((item) => profile.equipment_inventory.includes(item)).length;
  const specialistOwnedItems = SPECIALIST_EQUIPMENT_ITEMS
    .filter((item) => profile.equipment_inventory.includes(item));
  const equipmentSummaryParts: string[] = [];
  if (matchedEquipmentPreset === null) {
    equipmentSummaryParts.push(`Custom equipment (${standardOwnedCount} of ${STANDARD_EQUIPMENT_ITEMS.length} standard selected).`);
  }
  if (specialistOwnedItems.length > 0) {
    equipmentSummaryParts.push(
      `Specialist equipment on: ${specialistOwnedItems.map((item) => item.replace(/_/g, ' ')).join(', ')}.`,
    );
  }
  useEffect(() => {
    setInjuryText(profile.injury_flags.map((f) => `${f.region}: ${f.note}`).join('\n'));
    setMobilityText(profile.mobility_limits.map((f) => `${f.region}: ${f.note}`).join('\n'));
    // Re-seed only when the source profile changes underneath the screen
    // (slot switch, athlete switch, restore reopening the database). Not on
    // profile edits: these fields save as you type, and re-seeding from the
    // parsed notes would rewrite the text mid-keystroke.
  }, [activeSlotId, activeAthleteId, databaseReady]);

  const parseNotes = (text: string): UserProfile['injury_flags'] =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const idx = line.indexOf(':');
        return idx > 0
          ? { region: line.slice(0, idx).trim(), note: line.slice(idx + 1).trim() }
          : { region: line, note: '' };
      });

  const recordBuildTap = (): void => {
    if (advancedToolsUnlocked) return;
    buildTapCount.current += 1;
    if (buildTapReset.current !== null) clearTimeout(buildTapReset.current);
    if (buildTapCount.current >= 7) {
      buildTapCount.current = 0;
      buildTapReset.current = null;
      setAdvancedToolsUnlocked(true);
      return;
    }
    buildTapReset.current = setTimeout(() => { buildTapCount.current = 0; }, 5000);
  };

  useEffect(() => {
    if (!glossaryOpen && !activitiesOpen && !labOpen && profileScrollOffsetY.current > 0) {
      profileScrollRef.current?.scrollTo({ y: profileScrollOffsetY.current, animated: false });
    }
  }, [glossaryOpen, activitiesOpen, labOpen]);

  if (glossaryOpen) {
    return <GlossaryScreen onClose={() => setGlossaryOpen(false)} />;
  }

  if (activitiesOpen) {
    return <ActivitiesScreen onClose={() => setActivitiesOpen(false)} />;
  }

  if (!IS_BETA_BUILD && labOpen && advancedToolsUnlocked) {
    return <CoachVerificationLabScreen onClose={() => setLabOpen(false)} />;
  }

  return (
    <KeyboardAwareScrollView
      ref={profileScrollRef}
      style={styles.screen}
      contentContainerStyle={styles.content}
      onScroll={(e) => { profileScrollOffsetY.current = e.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={16}
    >
      <Text style={styles.wordmark}>pikeMethods</Text>
      <Text style={styles.heading}>ATHLETE PROFILE</Text>
      {/* #177: in Coach mode (two or more athletes) the heading names the active athlete. */}
      {activeAthleteName !== null && (
        <Text style={styles.activeAthleteName} testID="profile-active-athlete">
          {activeAthleteName}
        </Text>
      )}
      <Text style={styles.subheading}>
        Your training settings guide the coach. Health notes and preferences stay
        in your records; instructions can place coach suggestions on hold.
      </Text>

      <View
        accessible
        accessibilityLabel="Training guidance safety notice. pikeMethods provides training guidance, not medical advice. It is not a medical device. Stop if something feels unsafe and seek qualified professional advice when needed."
        style={styles.safetyNotice}
        testID="training-guidance-safety-notice"
      >
        <Text style={styles.safetyTitle}>TRAINING GUIDANCE</Text>
        <Text style={styles.safetyText}>
          pikeMethods provides training guidance, not medical advice. It is not a medical device.
          Stop if something feels unsafe and seek qualified professional advice when needed.
        </Text>
      </View>

      <HealthTrainingSupportForm />
      <View style={styles.indexCard} testID="profile-compact-index">
        <Text style={styles.mgmtHeading}>PROFILE INDEX</Text>
        {[
          {
            key: 'training',
            title: 'Training',
            summary: `${objectiveDisplayLabel(profile.objective)} · ${profile.training_age} · ${profile.weekly_frequency}d/wk · ${profile.session_duration_cap_min} min`,
            onEdit: () => { setTrainingOpen(true); scrollToArea('training'); },
          },
          {
            key: 'equipment',
            title: 'Equipment',
            summary: matchedEquipmentPreset !== null
              ? `${matchedEquipmentPreset.replace(/_/g, ' ')}${specialistOwnedItems.length > 0 ? ` + ${specialistOwnedItems.length} specialist` : ''}`
              : `${standardOwnedCount} of ${STANDARD_EQUIPMENT_ITEMS.length} standard${specialistOwnedItems.length > 0 ? ` + ${specialistOwnedItems.length} specialist` : ''}`,
            onEdit: () => { setEquipmentItemsOpen(true); scrollToArea('equipment'); },
          },
          {
            key: 'display',
            title: 'Display',
            summary: `${uiPreferences.sessionModeOverride === null ? 'Tier default' : uiPreferences.sessionModeOverride === 'guided' ? 'Guided' : 'Self-directed'} · Readiness ${uiPreferences.readinessDetail} · Rest timer ${uiPreferences.restTimerEnabled ? 'on' : 'off'}`,
            onEdit: () => { setDisplayOpen(true); scrollToArea('display'); },
          },
          {
            key: 'shortcuts',
            title: 'Shortcuts',
            summary: (() => {
              const pinnedCount = countActiveManualPins(manualPins);
              return pinnedCount === 0 ? 'Manual pins · none active' : `${pinnedCount} of 4 pinned`;
            })(),
            onEdit: () => { setShortcutsOpen(true); scrollToArea('shortcuts'); },
          },
          {
            key: 'health',
            title: 'Health data',
            summary: biometricsStatus === 'ready'
              ? (providerForPlatform(Platform.OS) === 'apple_health' ? 'Access requested' : 'Connected')
              : biometricsStatus === 'denied'
                ? 'Not granted'
                : biometricsStatus === 'unavailable'
                  ? 'Not available'
                  : 'Optional',
            onEdit: () => { setHealthOpen(true); scrollToArea('health'); },
          },
          {
            key: 'history',
            title: 'History and data',
            summary: 'Backup, restore, imports, and reset',
            onEdit: () => { setHistoryDataOpen(true); scrollToArea('history'); },
          },
        ].map((area) => (
          <View key={area.key} style={styles.indexRow}>
            <View style={styles.indexInfo}>
              <Text style={styles.indexTitle}>{area.title}</Text>
              <Text style={styles.indexSummary}>{area.summary}</Text>
            </View>
            <Pressable
              onPress={area.onEdit}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${area.title}`}
              testID={`profile-index-edit-${area.key}`}
              style={({ pressed }) => [styles.indexEditBtn, pressed && styles.numBtnPressed]}
            >
              <Text style={styles.indexEditText}>Edit</Text>
            </Pressable>
          </View>
        ))}
      </View>
      <View
        testID="profile-training-controls-anchor"
        onLayout={(e) => { sectionOffsetsY.current.training = e.nativeEvent.layout.y; }}
      >
      <ChipRow
        label="1 · OBJECTIVE"
        tip={OBJECTIVE_TIP[profile.objective]}
        options={OBJECTIVES}
        optionLabels={OBJECTIVE_LABEL}
        value={profile.objective}
        onSelect={(objective) => setPendingObjective(objective === profile.objective ? null : objective)}
      />
      {/* #176: an objective change asks first and says what will change. */}
      {pendingObjective !== null && (
        <View style={styles.objectiveConfirm} testID="profile-objective-confirmation">
          <Text style={styles.confirmText} testID="profile-objective-change-text">
            {objectiveChangeText(profile.objective, pendingObjective, activeProgram?.objective ?? null, activeBlock !== null, hasArchivedBlock, activeProgram?.status === 'review_due')}
          </Text>
          <PrimaryButton
            label="Change objective"
            onPress={() => { saveProfile({ objective: pendingObjective }); setPendingObjective(null); }}
            accessibilityLabel={`Change objective to ${objectiveDisplayLabel(pendingObjective)}`}
            testID="profile-objective-confirm"
          />
          <SecondaryButton
            label={`Keep ${objectiveDisplayLabel(profile.objective)}`}
            onPress={() => setPendingObjective(null)}
            accessibilityLabel={`Keep ${objectiveDisplayLabel(profile.objective)}`}
            testID="profile-objective-keep"
          />
        </View>
      )}
      <ChipRow
        label="2 · TRAINING AGE"
        options={TRAINING_AGES}
        value={profile.training_age}
        disabled={session !== null}
        onSelect={(training_age) => saveProfile({ training_age })}
      />
      {session !== null && (
        <Text style={styles.fieldHint}>
          Training age cannot change during a session because it can change load authority.
        </Text>
      )}
      <NumberRow
        label="3 · TRAINING DAYS PER WEEK"
        display={String(profile.weekly_frequency)}
        onDec={() => saveProfile({ weekly_frequency: profile.weekly_frequency - 1 })}
        onInc={() => saveProfile({ weekly_frequency: profile.weekly_frequency + 1 })}
      />
      <NumberRow
        label="5 · SESSION DURATION CAP (MIN)"
        display={String(profile.session_duration_cap_min)}
        onDec={() => saveProfile({ session_duration_cap_min: profile.session_duration_cap_min - 15 })}
        onInc={() => saveProfile({ session_duration_cap_min: profile.session_duration_cap_min + 15 })}
      />
      </View>
      <View style={styles.field} onLayout={(e) => { sectionOffsetsY.current.equipment = e.nativeEvent.layout.y; }}>
        <CompactDescription label="EQUIPMENT INVENTORY" heading={<Text style={styles.fieldLabel}>EQUIPMENT INVENTORY</Text>}>
          <Text style={styles.fieldHint}>
            Workouts only ever prescribe movements your equipment can support.
          </Text>
        </CompactDescription>
        <View style={styles.chipWrap}>
          {(Object.keys(EQUIPMENT_PRESETS) as (keyof typeof EQUIPMENT_PRESETS)[]).map((preset) => (
            <Chip
              key={preset}
              label={preset.replace(/_/g, ' ').toUpperCase()}
              selected={presetMatches(profile.equipment_inventory, EQUIPMENT_PRESETS[preset])}
              onPress={() => saveProfile({ equipment_inventory: [...EQUIPMENT_PRESETS[preset]] })}
              accessibilityLabel={`Use ${preset.replace(/_/g, ' ')} equipment preset`}
            />
          ))}
        </View>
        {equipmentSummaryParts.length > 0 && (
          <Text style={[styles.fieldHint, styles.inventoryWrap]} testID="profile-equipment-summary">
            {equipmentSummaryParts.join(' ')}
          </Text>
        )}
        <Disclosure
          label="Customize equipment"
          open={equipmentItemsOpen}
          onOpenChange={setEquipmentItemsOpen}
          style={styles.inventoryWrap}
          testID="profile-equipment-items"
        >
          <View style={styles.chipWrap}>
            {STANDARD_EQUIPMENT_ITEMS.map((item: EquipmentItem) => {
              const owned = profile.equipment_inventory.includes(item);
              return (
                <Chip
                  key={item}
                  label={item.replace(/_/g, ' ').toUpperCase()}
                  selected={owned}
                  onPress={() =>
                    saveProfile({
                      equipment_inventory: owned
                        ? profile.equipment_inventory.filter((i) => i !== item)
                        : [...profile.equipment_inventory, item],
                    })
                  }
                  accessibilityLabel={`${item.replace(/_/g, ' ')}, ${owned ? 'owned' : 'not owned'}`}
                />
              );
            })}
          </View>
          {/* Specialist equipment is an explicit opt-in kept out of every preset,
              default and parse fallback: movements needing it stay teaching-only
              until it is deliberately selected. */}
          <Text style={[styles.fieldHint, styles.inventoryWrap]}>
            Specialist equipment — off unless you turn it on. No preset selects it.
          </Text>
          <View style={styles.chipWrap}>
            {SPECIALIST_EQUIPMENT_ITEMS.map((item: EquipmentItem) => {
              const owned = profile.equipment_inventory.includes(item);
              return (
                <Chip
                  key={item}
                  label={item.replace(/_/g, ' ').toUpperCase()}
                  selected={owned}
                  onPress={() =>
                    saveProfile({
                      equipment_inventory: owned
                        ? profile.equipment_inventory.filter((i) => i !== item)
                        : [...profile.equipment_inventory, item],
                    })
                  }
                  accessibilityLabel={`Specialist equipment ${item.replace(/_/g, ' ')}, ${owned ? 'owned' : 'not owned'}`}
                />
              );
            })}
          </View>
        </Disclosure>
      </View>

      <View>
      <Disclosure
        label="Training"
        hint={effectiveEffortSummary}
        hintTestID="profile-effective-effort-ceiling"
        open={trainingOpen}
        onOpenChange={handleTrainingOpenChange}
        style={styles.expertSection}
        testID="profile-group-training"
      >
        {pendingTrainingLeave?.kind === 'close' && (
          <View style={styles.confirmBox} testID="profile-training-discard-prompt" accessibilityLiveRegion="polite">
            <Text style={styles.confirmText}>
              You have unsaved changes in Training. Keep editing or discard them to close.
            </Text>
            <SecondaryButton
              label="Keep editing"
              fullWidth
              onPress={() => setPendingTrainingLeave(null)}
              testID="profile-training-keep-editing"
            />
            <PrimaryButton
              label="Discard and close"
              onPress={discardAndCloseTraining}
              testID="profile-training-discard-close"
            />
          </View>
        )}
        {/* Work order 2: the focus question and SMART goals, reviewable and
            editable here without rewriting any existing plan. */}
        <FocusGoalsPanel key={`focus-${editorGeneration}`} onDirtyChange={setFocusGoalsDirty} />
        {/* Work order 3: the sport answer and the weekly sport workload the next
            block will be planned with. */}
        <SportPanel key={`sport-${editorGeneration}`} onDirtyChange={setSportDirty} />
        <View style={styles.mgmtSection} testID="existing-activities-section">
          <Text style={styles.mgmtHeading}>EXISTING ACTIVITIES</Text>
          <Text style={styles.fieldHint}>
            Keep sport, walking, swimming, cycling, outside gym work, and other activities separate from equipment.
            Record only what you know; missing time, duration, or effort stays unknown.
          </Text>
          <QuietAction
            label="OPEN YOUR ACTIVITIES"
            onPress={() => requestOpenSubView('open_activities')}
            disabled={!databaseReady}
            accessibilityLabel="Open your existing activities"
          />
          {pendingTrainingLeave?.kind === 'open_activities' && (
            <View style={styles.confirmBox} testID="profile-activities-discard-prompt" accessibilityLiveRegion="polite">
              <Text style={styles.confirmText}>
                You have unsaved changes in Training. Keep editing or discard them to continue.
              </Text>
              <SecondaryButton
                label="Keep editing"
                fullWidth
                onPress={() => setPendingTrainingLeave(null)}
                testID="profile-activities-keep-editing"
              />
              <PrimaryButton
                label="Discard and continue"
                onPress={() => discardAndOpenSubView('open_activities')}
                testID="profile-activities-discard-continue"
              />
            </View>
          )}
        </View>
        <WarmupPresetsPanel key={activeAthleteId ?? 'default'} onDirtyChange={setWarmupDirty} />
        <NumberRow
          label="4 · MAX SESSIONS PER DAY"
          display={String(profile.max_sessions_per_day)}
          onDec={() => saveProfile({ max_sessions_per_day: profile.max_sessions_per_day - 1 })}
          onInc={() => saveProfile({ max_sessions_per_day: profile.max_sessions_per_day + 1 })}
        />
        <NumberRow
          label="6 · EFFORT CEILING"
          tip="RPE"
          display={profile.base_rpe_cap.toFixed(1)}
          onDec={() => saveProfile({ base_rpe_cap: profile.base_rpe_cap - 0.5 })}
          onInc={() => saveProfile({ base_rpe_cap: profile.base_rpe_cap + 0.5 })}
        />
        <Text style={styles.fieldHint} testID="profile-effective-effort-ceiling">
          {effectiveEffortSummary}
        </Text>
        <Disclosure label="One-rep maxes (optional)" style={styles.expertSection} testID="profile-one-rep-maxes">
          <View style={styles.field}>
            <View style={styles.fieldLabelRow}>
              <Text style={styles.fieldLabel}>ONE-REP MAXES (KG)</Text>
              <InfoTip term="1RM" />
            </View>
            <Text style={styles.fieldHint}>
              With a max set, SESSION shows real target kilograms for every planned
              lift. Type the number directly (kept in 0.25 kg steps); ± moves 2.5 kg.
              Clear it by typing 0.
            </Text>
            {BIG4_LIFTS.map(({ name, label }) => {
              const m = movements.find((x) => x.name === name);
              if (m === undefined) return null;
              return (
                <OneRmRow
                  key={`${activeAthleteId ?? 'default'}-${name}`}
                  label={label}
                  valueKg={oneRepMaxes[m.movement_id] as number | undefined}
                  onChange={(kg) => saveOneRepMax(m.movement_id, kg)}
                  athleteId={activeAthleteId}
                  registerCommit={registerOneRmCommit}
                />
              );
            })}
          </View>
        </Disclosure>
        {profile.training_age !== 'beginner' && (
          <View style={styles.mgmtSection} testID="profile-load-selection-row">
            <Text style={styles.fieldLabel}>LOAD SELECTION</Text>
            <View style={styles.chipWrap}>
              <Chip
                testID="profile-load-pref-auto"
                label="COACH SUGGESTS"
                selected={loadPreference === 'auto'}
                disabled={session !== null}
                onPress={() => saveLoadPreference('auto')}
                accessibilityLabel="Coach suggests loads from your numbers and history"
              />
              <Chip
                testID="profile-load-pref-manual"
                label="I CHOOSE"
                selected={loadPreference === 'manual'}
                disabled={session !== null}
                onPress={() => saveLoadPreference('manual')}
                accessibilityLabel="You choose every load yourself, with coach suggestions as reference"
              />
            </View>
            <Text style={styles.fieldHint}>
              {session !== null
                ? 'Finish the active session before changing load selection.'
                : 'Coach suggests loads from your numbers and history, or you choose every load yourself. Applies to your next session.'}
            </Text>
          </View>
        )}
        {/* OW-001 / L1(a). Some movements can be trained with or without external
            load, and loading is NOT a property of the movement — it is this
            athlete's choice. Nothing infers it: not the dropdown order, not the
            taxonomy, not the equipment you own, not what you lifted last time.
            Until you say, the coach assumes the loaded version, which is the
            conservative read. Declarations are PROSPECTIVE: they change what the
            coach plans next and never rewrite a block you already have. */}
        {ambiguousMovements.length > 0 && (
          <View style={styles.mgmtSection} testID="profile-load-intent-section">
            <Text style={styles.mgmtHeading}>HOW YOU LOAD THESE</Text>
            <Text style={styles.fieldHint}>
              These movements work with or without added weight, and only you know which you do.
              Anything you leave unset is planned as the loaded version. Your choice applies to
              blocks the coach plans from now on.
            </Text>
            {ambiguousMovements.map((m) => (
              <View key={m.movement_id} testID={`load-intent-row-${m.movement_id}`}>
                <Text style={[styles.fieldLabel, styles.preferenceLabel]}>{m.name.toUpperCase()}</Text>
                <View style={styles.chipWrap}>
                  {m.offerablePrefixes.map((prefix) => (
                    <Chip
                      key={prefix}
                      testID={`load-intent-${m.movement_id}-${prefix}`}
                      label={implementLabel(prefix).toUpperCase()}
                      selected={loadIntents[m.movement_id] === prefix}
                      onPress={() => {
                        try {
                          setIntentError(
                            saveMovementLoadIntent(m.movement_id, prefix)
                              ? null
                              : `Could not save your choice for ${m.name}. Try again.`,
                          );
                        } catch {
                          setIntentError(`Could not save your choice for ${m.name}. Try again.`);
                        }
                      }}
                      accessibilityLabel={`Plan ${m.name} with ${implementLabel(prefix)}`}
                    />
                  ))}
                  <Chip
                    testID={`load-intent-${m.movement_id}-unset`}
                    label="NOT SET"
                    selected={loadIntents[m.movement_id] === undefined}
                    onPress={() => {
                      try {
                        setIntentError(
                          saveMovementLoadIntent(m.movement_id, null)
                            ? null
                            : `Could not clear your choice for ${m.name}. Try again.`,
                        );
                      } catch {
                        setIntentError(`Could not clear your choice for ${m.name}. Try again.`);
                      }
                    }}
                    accessibilityLabel={`Not set: leave ${m.name} unset, so it is planned with added weight`}
                  />
                </View>
              </View>
            ))}
            {intentError !== null && (
              <Text style={styles.fieldHint} testID="load-intent-error">{intentError}</Text>
            )}
          </View>
        )}
        <View style={styles.mgmtSection}>
          <CompactDescription label="BAND LADDER" heading={<Text style={styles.mgmtHeading}>BAND LADDER</Text>}>
            <Text style={styles.fieldHint}>
              Name bands in the order they feel harder. The app records the level, never invents kilograms.
            </Text>
          </CompactDescription>
          {bandLadder.map((band) => (
            <View key={band.level} style={styles.bandRow}>
              <Text style={styles.bandLevel}>LEVEL {band.level}</Text>
              <TextInput
                key={`${bandGeneration}-${band.level}`}
                disableFullscreenUI
                defaultValue={band.label}
                onChangeText={(text) => { bandDraftsRef.current.set(band.level, { generation: bandGeneration, label: text }); }}
                onEndEditing={(event) => {
                  bandDraftsRef.current.delete(band.level);
                  saveBandLevel(band.level, event.nativeEvent.text);
                }}
                maxLength={48}
                style={styles.bandInput}
                accessibilityLabel={`Band level ${band.level} label`}
              />
              {confirmingDeleteBandLevel === band.level ? (
                <View style={styles.confirmBox}>
                  <Text style={styles.confirmText}>
                    Remove band level {band.level} ({band.label})?
                  </Text>
                  <QuietAction
                    label={`Confirm remove level ${band.level}`}
                    onPress={() => {
                      bandDraftsRef.current.delete(band.level);
                      deleteBandLevel(band.level);
                      setConfirmingDeleteBandLevel(null);
                    }}
                    style={styles.confirmActionIsolated}
                  />
                  <QuietAction
                    label="Keep band level"
                    onPress={() => setConfirmingDeleteBandLevel(null)}
                  />
                </View>
              ) : (
                <QuietAction
                  label="REMOVE"
                  onPress={() => setConfirmingDeleteBandLevel(band.level)}
                  accessibilityLabel={`Remove band level ${band.level}`}
                />
              )}
            </View>
          ))}
          {nextBandLevel <= 20 && (
            <Chip
              label="ADD BAND LEVEL"
              selected={false}
              onPress={() => saveBandLevel(nextBandLevel, `Band ${nextBandLevel}`)}
              accessibilityLabel={`Add band level ${nextBandLevel}`}
            />
          )}
        </View>
      </Disclosure>
      </View>

      <View onLayout={(e) => { sectionOffsetsY.current.display = e.nativeEvent.layout.y; }}>
      <Disclosure
        label="Display"
        open={displayOpen}
        onOpenChange={setDisplayOpen}
        style={styles.expertSection}
        testID="profile-group-display"
      >
        <View style={styles.field}>
          <CompactDescription label="SESSION &amp; DISPLAY" heading={<Text style={styles.mgmtHeading}>SESSION &amp; DISPLAY</Text>}>
            <Text style={styles.fieldHint}>
              Settings apply to this profile. Session mode changes start next workout.
            </Text>
          </CompactDescription>
          <Text style={styles.fieldLabel}>SESSION MODE</Text>
          <View style={styles.chipWrap}>
            {([
              { value: null, label: 'USE TIER DEFAULT' },
              { value: 'guided' as const, label: 'GUIDED' },
              { value: 'self_directed' as const, label: 'SELF-DIRECTED' },
            ]).map((option) => (
              <Chip
                key={option.label}
                label={option.label}
                selected={uiPreferences.sessionModeOverride === option.value}
                onPress={() => saveUiPreferences({ sessionModeOverride: option.value })}
                accessibilityLabel={`${option.label}`}
              />
            ))}
          </View>
          <Text style={[styles.fieldLabel, styles.preferenceLabel]}>READINESS DETAIL</Text>
          <View style={styles.chipWrap}>
            {(['summary', 'full'] as const).map((value) => (
              <Chip
                key={value}
                label={value.toUpperCase()}
                selected={uiPreferences.readinessDetail === value}
                onPress={() => saveUiPreferences({ readinessDetail: value })}
                accessibilityLabel={`${value} readiness detail`}
              />
            ))}
          </View>
          <Text style={[styles.fieldLabel, styles.preferenceLabel]}>REST TIMER</Text>
          <Chip
            label={uiPreferences.restTimerEnabled ? 'ON' : 'OFF'}
            selected={uiPreferences.restTimerEnabled}
            onPress={() => saveUiPreferences({ restTimerEnabled: !uiPreferences.restTimerEnabled })}
            accessibilityLabel={`Rest timer ${uiPreferences.restTimerEnabled ? 'on' : 'off'}`}
          />
          <Text style={[styles.fieldLabel, styles.preferenceLabel]}>DESCRIPTIONS</Text>
          <View style={styles.chipWrap}>
            <Chip
              label="COMPACT"
              selected={uiPreferences.descriptionMode !== 'expanded'}
              onPress={() => saveUiPreferences({ descriptionMode: 'compact' })}
            />
            <Chip
              label="SHOW ALL"
              selected={uiPreferences.descriptionMode === 'expanded'}
              onPress={() => saveUiPreferences({ descriptionMode: 'expanded' })}
            />
          </View>
        </View>
      </Disclosure>
      </View>

      <View onLayout={(e) => { sectionOffsetsY.current.shortcuts = e.nativeEvent.layout.y; }}>
      <Disclosure
        label="Shortcuts"
        hint="Manual pins for active workouts"
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        style={styles.expertSection}
        testID="profile-group-shortcuts"
      >
        <View style={styles.field}>
          <Text style={styles.fieldHint}>
            Manual choices only. Explicit settings always win.
          </Text>
          {([
            {
              key: 'restControls' as const,
              title: 'Rest controls',
              description: 'Show the timer controls when rest starts. Your rest duration stays the same.',
              testID: 'manual-pin-rest-controls',
            },
            {
              key: 'formCues' as const,
              title: 'Form cues',
              description: 'Show approved form cues before a lift. Unreviewed movement visuals stay locked.',
              testID: 'manual-pin-form-cues',
            },
            {
              key: 'loadHistory' as const,
              title: 'Load history',
              description: 'Show your last set beside the target.',
              testID: 'manual-pin-load-history',
            },
            {
              key: 'directEffort' as const,
              title: 'Direct effort',
              description: 'Keep direct effort visible alongside clean reps left and Not sure.',
              testID: 'manual-pin-direct-effort',
            },
          ]).map((item) => {
            const pinned = manualPins[item.key];
            return (
              <View key={item.key} style={styles.shortcutRow}>
                <View style={styles.indexInfo}>
                  <Text style={styles.indexTitle}>{item.title}</Text>
                  <Text style={styles.indexSummary}>{item.description}</Text>
                </View>
                <Chip
                  testID={item.testID}
                  label={pinned ? 'Unpin' : 'Pin'}
                  selected={pinned}
                  onPress={() => setManualPin?.(item.key, !pinned)}
                  accessibilityLabel={`${pinned ? 'Unpin' : 'Pin'} ${item.title.toLowerCase()}`}
                />
              </View>
            );
          })}
        </View>
      </Disclosure>
      </View>

      <View onLayout={(e) => { sectionOffsetsY.current.history = e.nativeEvent.layout.y; }}>
      <Disclosure
        label="History and data"
        open={historyDataOpen}
        onOpenChange={handleHistoryDataOpenChange}
        style={styles.expertSection}
        testID="profile-group-history-data"
      >
        {historyCloseBlockedNotice && (
          <Text style={styles.fieldHint} accessibilityLiveRegion="polite" testID="profile-history-backup-busy-notice">
            Finish or cancel the active backup or restore before closing History and data.
          </Text>
        )}
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>8 · HISTORICAL INJURIES (one per line, &quot;region: note&quot;)</Text>
          <TextInput
            disableFullscreenUI
            style={styles.notesInput}
            value={injuryText}
            onChangeText={(t) => {
              setInjuryText(t);
              saveProfile({ injury_flags: parseNotes(t) });
            }}
            multiline
            accessibilityLabel="Historical injuries, one per line"
          />
          <Text style={styles.fieldHint}>
            Example — knee: old MCL strain 2024. Saved as you type.
          </Text>
        </View>
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>9 · MOBILITY LIMITS (one per line)</Text>
          <TextInput
            disableFullscreenUI
            style={styles.notesInput}
            value={mobilityText}
            onChangeText={(t) => {
              setMobilityText(t);
              saveProfile({ mobility_limits: parseNotes(t) });
            }}
            multiline
            accessibilityLabel="Mobility limitations, one per line"
          />
          <Text style={styles.fieldHint}>
            Example — ankle: limited dorsiflexion. Saved as you type.
          </Text>
        </View>
        <View style={styles.mgmtSection}>
          <Text style={styles.mgmtHeading}>HISTORY &amp; MEASUREMENTS</Text>
          <Text style={styles.fieldHint}>
            Training history stays on this device. Measured days shows your 14 most recent days with a record. Only an explicitly verified import can support capability guidance. Recent imports stay outside readiness until you explicitly mark their load history complete.
          </Text>
          <Text style={styles.fieldLabel}>BODYWEIGHT TODAY (KG)</Text>
          <View style={styles.numberRow}>
            <TextInput
              disableFullscreenUI
              style={styles.oneRmInput}
              value={bodyweightText}
              onChangeText={(text) => { bodyweightTyped.current = true; setBodyweightText(text); }}
              editable={databaseReady}
              onEndEditing={commitBodyweight}
              keyboardType="numeric"
              placeholder="—"
              placeholderTextColor={theme.color.textLow}
              accessibilityLabel="Bodyweight today in kilograms"
            />
          </View>
          <Text style={styles.fieldHint}>Enter a measured value; blank clears today&apos;s manual entry.</Text>
          {recentMeasures.length > 0 && (
            <View style={styles.measureRows}>
              {recentMeasures.slice(0, 7).map((row) => (
                <ListRow
                  key={row.date}
                  label={row.date}
                  detail={measuredDayDetail({ ...row, restingHr: null })}
                  style={styles.clinicalRow}
                />
              ))}
            </View>
          )}
          <Disclosure label="IMPORT TRAINING HISTORY">
            <Text style={styles.fieldHint}>
              Paste AK_HISTORY_V1 text, preview it, then explicitly choose whether the records are verified. Unknown movement names must be corrected before import.
            </Text>
            <Text selectable style={styles.importExampleBlock}>
              {HISTORY_IMPORT_EXAMPLE}
            </Text>
            <TextInput
              disableFullscreenUI
              style={styles.importInput}
              value={historyText}
              onChangeText={(value) => { setHistoryText(value); setHistoryPreview(null); setHistoryNotice(null); }}
              multiline
              autoCapitalize="none"
              placeholder="Paste formatted history text here..."
              placeholderTextColor={theme.color.textLow}
              accessibilityLabel="Paste AK history import text"
            />
            <View style={styles.chipWrap}>
              <Chip
                label="PREVIEW"
                selected={false}
                onPress={() => setHistoryPreview(parseHistoryImport(historyText, movements.map((movement) => ({ movementId: movement.movement_id, name: movement.name }))))}
                accessibilityLabel="Preview history import without saving"
              />
              <Chip
                label={importVerified ? 'VERIFIED' : 'UNVERIFIED'}
                selected={importVerified}
                onPress={() => {
                  setImportVerified(!importVerified);
                  if (importVerified) setIncludeImportReadiness(false);
                }}
                accessibilityLabel="Toggle whether imported history is verified"
              />
              {importVerified && (
                <Chip
                  label={includeImportReadiness ? 'LOAD COMPLETE' : 'EXCLUDE FROM READINESS'}
                  selected={includeImportReadiness}
                  onPress={() => setIncludeImportReadiness(!includeImportReadiness)}
                  accessibilityLabel="Confirm this imported recent load history is complete for readiness"
                />
              )}
            </View>
            {historyPreview !== null && (
              <View style={styles.importPreview}>
                <Text style={styles.fieldHint}>
                  {historyPreview.sessions.length} sessions · {historyPreview.errors.length} errors · {historyPreview.warnings.length} warnings
                </Text>
                {historyPreview.unknownMovementNames.length > 0 && (
                  <Text style={styles.fieldHint}>Unknown: {historyPreview.unknownMovementNames.join(', ')}</Text>
                )}
                {historyPreview.errors.slice(0, 3).map((issue) => (
                  <Text key={`${issue.line}-${issue.message}`} style={styles.fieldHint}>Line {issue.line}: {issue.message}</Text>
                ))}
                <Chip
                  label="COMMIT IMPORT"
                  selected={false}
                  disabled={!databaseReady}
                  onPress={() => {
                    if (!databaseReady) return;
                    const result = importHistory(historyText, importVerified, includeImportReadiness);
                    setHistoryPreview(result.preview);
                    setHistoryNotice(result.committed
                      ? 'History imported. Measured days shows your 14 most recent days with a record.'
                      : result.duplicate ? 'This exact import was already recorded.' : 'Import was not saved. Correct the preview issues first.');
                    if (result.committed) setRecentMeasures(loadMeasuredHistory(14));
                  }}
                  accessibilityLabel="Commit reviewed history import"
                />
              </View>
            )}
            {historyNotice !== null && <Text style={styles.fieldHint}>{historyNotice}</Text>}
            <Text selectable style={styles.fieldHint}>External-AI prompt: {HISTORY_IMPORT_AI_PROMPT}</Text>
          </Disclosure>
        </View>
        {/* ---- Training-Decisions Disclosure (P3: recent 20 outcomes, ink.1 hairlines) ---- */}
        <View style={styles.mgmtSection}>
          <Disclosure label="TRAINING-DECISIONS DISCLOSURE">
            {recentOutcomes.length === 0 ? (
              <Text style={styles.fieldHint}>No finalized session outcomes recorded yet.</Text>
            ) : (
              recentOutcomes.map((row, i) => (
                <ListRow
                  key={`${row.finalizedAtMs}-${i}`}
                  label={OUTCOME_LABELS[row.outcomeKind] ?? 'Session recorded'}
                  detail={formatFinalizedDate(row.finalizedAtMs)}
                  style={styles.clinicalRow}
                />
              ))
            )}
          </Disclosure>
        </View>

        <BackupTransferPanel athleteCount={athletes.length} />

        {/* ---- Offline catalogue attribution ---- */}
        <View style={styles.mgmtSection} testID="data-sources-acknowledgement">
          <Text style={styles.mgmtHeading}>DATA SOURCES</Text>
          <Text style={styles.fieldHint}>
            Movement names and source taxonomy were adapted from free-exercise-db,
            released under the Unlicense. Coaching instructions, tier decisions,
            and safety wording are curated for pikeMethods. Source snapshot imported
            12 July 2026; the app remains fully offline.
          </Text>
          <Text selectable style={styles.fieldHint}>
            github.com/yuhonas/free-exercise-db · unlicense.org
          </Text>
        </View>

        {/* ---- Saved Profiles (local multi-tenancy) ---- */}
        <View style={styles.mgmtSection}>
          <Text style={styles.mgmtHeading}>PROFILE MANAGEMENT</Text>
          <Text style={styles.fieldHint}>
            Switch the active profile to test how the coach plans for a different
            athlete. Switching saves the current profile, loads the chosen one, and
            WIPES the active block + today&apos;s reports so a fresh block generates.
            Logged training history is kept.
          </Text>
          <View style={styles.chipWrap}>
            {profileSlots.map((slot) => {
              const isConfirming = confirmingSwitchProfileId === slot.slotId;
              return (
                <View key={slot.slotId} style={styles.slotBlock}>
                  <Chip
                    label={`Saved profile: ${slot.name}${slot.isActive ? ' ✓' : ''}`}
                    selected={slot.isActive}
                    onPress={() => {
                      if (!slot.isActive) {
                        if (pendingTrainingLeave?.kind === 'switch_profile') {
                          setPendingTrainingLeave(null);
                        }
                        setConfirmingSwitchProfileId(isConfirming ? null : slot.slotId);
                      }
                    }}
                    accessibilityLabel={`Saved profile: ${slot.name}${slot.isActive ? ', active' : ''}`}
                  />
                  {isConfirming && (
                    pendingTrainingLeave?.kind === 'switch_profile' && pendingTrainingLeave.slotId === slot.slotId ? (
                      <View style={styles.confirmBox} testID="profile-switch-discard-prompt" accessibilityLiveRegion="polite">
                        <Text style={styles.confirmText}>
                          You have unsaved changes in Training. Keep editing or discard them to switch profiles.
                        </Text>
                        <SecondaryButton
                          label="Keep editing"
                          fullWidth
                          onPress={() => {
                            setPendingTrainingLeave(null);
                            setConfirmingSwitchProfileId(null);
                          }}
                          testID="profile-switch-keep-editing"
                        />
                        <PrimaryButton
                          label="Discard and switch"
                          onPress={() => {
                            flushCommittedInputs();
                            setPendingTrainingLeave(null);
                            setConfirmingSwitchProfileId(null);
                            switchProfile(slot.slotId);
                          }}
                          testID="profile-switch-discard-confirm"
                        />
                      </View>
                    ) : (
                      <View style={styles.confirmBox}>
                        <Text style={styles.confirmText}>
                          Switch to {slot.name}? Saves current profile, loads this one, and wipes active block.
                        </Text>
                        <QuietAction
                          label={`Confirm switch to ${slot.name}`}
                          onPress={() => {
                            if (hasUnsavedTrainingDraft) {
                              setPendingTrainingLeave({ kind: 'switch_profile', slotId: slot.slotId });
                              return;
                            }
                            flushCommittedInputs();
                            switchProfile(slot.slotId);
                            setConfirmingSwitchProfileId(null);
                          }}
                          style={styles.confirmActionIsolated}
                        />
                        <QuietAction
                          label="Cancel switch"
                          onPress={() => {
                            setPendingTrainingLeave((prev) => (prev?.kind === 'switch_profile' ? null : prev));
                            setConfirmingSwitchProfileId(null);
                          }}
                        />
                      </View>
                    )
                  )}
                </View>
              );
            })}
          </View>
        </View>

        {/* ---- Isolated Destructive Actions ---- */}
        <View testID="profile-destructive-actions">
          <View style={styles.mgmtSection} testID="reset-training-data-section">
            <Disclosure label="Reset training data">
              {resetAthleteId === null ? (
                <View style={{ gap: theme.space[3] }}>
                  <Text style={styles.fieldHint}>
                    {resetScopeText(athletes.find((a) => a.id === activeAthleteId)?.name)}
                  </Text>
                  <SecondaryButton
                    label="Continue to reset"
                    onPress={() => {
                      setResetError(null);
                      setResetAthleteId(activeAthleteId);
                    }}
                    disabled={session !== null || backupWorking || !databaseReady}
                    accessibilityLabel="Continue to reset training data"
                    testID="reset-continue-button"
                  />
                </View>
              ) : (
                <View style={{ gap: theme.space[3] }}>
                  <Text style={styles.confirmText}>{resetConfirmText(athletes.find((a) => a.id === resetAthleteId)?.name)}</Text>
                  {resetError !== null && (
                    <Text style={styles.fieldHint} accessibilityRole="alert">{resetError}</Text>
                  )}
                  <PrimaryButton
                    label="Reset training data"
                    onPress={() => {
                      if (resetAthleteId !== activeAthleteId || session !== null || backupWorking || !databaseReady) return;
                      setResetError(null);
                      resetTrainingData();
                      const error = useStore.getState().error;
                      setResetError(error);
                      if (error === null) {
                        setRecentOutcomes(loadRecentOutcomes(20));
                        setRecentMeasures(loadMeasuredHistory(14));
                        setResetAthleteId(null);
                        // The reset deleted today's bodyweight, so nothing is saved now.
                        savedBodyweightText.current = '';
                        bodyweightTyped.current = false;
                        setBodyweightText('');
                        setHistoryNotice(null);
                      }
                    }}
                    disabled={session !== null || backupWorking || !databaseReady}
                    accessibilityLabel="Confirm reset training data"
                    testID="reset-confirm-button"
                  />
                  <SecondaryButton
                    label="Keep my data"
                    onPress={() => {
                      setResetError(null);
                      setResetAthleteId(null);
                    }}
                    testID="reset-keep-button"
                  />
                </View>
              )}
            </Disclosure>
          </View>
          {session !== null ? (
            <Text style={[styles.fieldHint, styles.wipeAction]}>End the active session before deleting the block.</Text>
          ) : !confirmingWipeBlock ? (
            <QuietAction
              label="DELETE CURRENT BLOCK & STATE"
              onPress={() => setConfirmingWipeBlock(true)}
              accessibilityLabel="Delete the current block and today's state"
              style={styles.wipeAction}
            />
          ) : (
            <View style={styles.confirmBox}>
              <Text style={styles.confirmText}>
                Hard-deletes the active 4-week block and today&apos;s injury reports/niggles so you can regenerate a fresh block. Logged sessions and history are kept. This cannot be undone.
              </Text>
              <QuietAction
                label="Confirm delete current block & state"
                onPress={() => {
                  wipeActiveBlockState();
                  setConfirmingWipeBlock(false);
                }}
                style={styles.confirmActionIsolated}
              />
              <QuietAction
                label="Keep current block"
                onPress={() => setConfirmingWipeBlock(false)}
              />
            </View>
          )}
        </View>
      </Disclosure>
      </View>

      <View onLayout={(e) => { sectionOffsetsY.current.health = e.nativeEvent.layout.y; }}>
      <Disclosure
        label="Heart rate and sleep data (optional)"
        open={healthOpen}
        onOpenChange={setHealthOpen}
        style={styles.expertSection}
        testID="profile-health-data"
      >
        <View style={styles.field}>
          <View style={styles.fieldLabelRow}>
            <Text style={styles.fieldLabel}>{healthCopy.title}</Text>
            {healthCopy.showHrvTip && <InfoTip term="HRV" />}
          </View>
          <Text style={styles.fieldHint}>{healthCopy.hint}</Text>
          {healthCopy.connectLabel !== null && (
            <Chip
              label={healthCopy.connectLabel}
              selected={false}
              onPress={() => { void requestBiometricsAccess(); }}
              accessibilityLabel={healthCopy.connectAccessibilityLabel}
            />
          )}
          {biometricsStatus === 'ready' && (
            <Chip
              label="SYNC NOW"
              selected={false}
              onPress={() => { void syncBiometrics(); }}
              accessibilityLabel={healthCopy.syncAccessibilityLabel}
            />
          )}
        </View>
      </Disclosure>
      </View>

      {/* ---- Learning & Terminology Glossary ---- */}
      <View style={styles.mgmtSection} testID="learning-terminology-section">
        <Text style={styles.mgmtHeading}>LEARNING &amp; TERMINOLOGY</Text>
        <Text style={styles.fieldHint}>
          Look up strength and conditioning concepts, loading methods, effort scales, and movement patterns offline anytime.
        </Text>
        <QuietAction
          label="OPEN TERMINOLOGY GLOSSARY"
          onPress={() => requestOpenSubView('open_glossary')}
          accessibilityLabel="Open terminology glossary"
        />
        {pendingTrainingLeave?.kind === 'open_glossary' && (
          <View style={styles.confirmBox} testID="profile-glossary-discard-prompt" accessibilityLiveRegion="polite">
            <Text style={styles.confirmText}>
              You have unsaved changes in Training. Keep editing or discard them to continue.
            </Text>
            <SecondaryButton
              label="Keep editing"
              fullWidth
              onPress={() => setPendingTrainingLeave(null)}
              testID="profile-glossary-keep-editing"
            />
            <PrimaryButton
              label="Discard and continue"
              onPress={() => discardAndOpenSubView('open_glossary')}
              testID="profile-glossary-discard-continue"
            />
          </View>
        )}
      </View>

      {/* Advanced athlete-database management stays hidden until the local
          seven-tap build gesture is deliberately completed. */}
      {advancedToolsUnlocked && <View style={styles.mgmtSection} testID="advanced-athlete-manager">
        <Pressable
          onPress={() => setCoachOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityState={{ expanded: coachOpen }}
          accessibilityLabel={`Coach mode, ${athletes.length} ${athletes.length === 1 ? 'athlete' : 'athletes'}, ${coachOpen ? 'expanded' : 'collapsed'}`}
          style={styles.coachHeader}
        >
          <Text style={styles.mgmtHeading}>MANAGE ATHLETES</Text>
          <Text style={styles.coachToggle}>
            {athletes.length} {coachOpen ? '▾' : '▸'}
          </Text>
        </Pressable>
        {coachOpen && (
          <View>
            <Text style={styles.fieldHint}>
              Every athlete here owns a fully separate training database —
              sessions, readiness, blocks, and profile never mix. Unlike the
              profile switch above, NOTHING is shared. Built for coaching (or
              testing) several people on one phone.
            </Text>
            {coachError !== null && coachErrorAthleteId === null && (
              <Text style={styles.fieldHint} accessibilityRole="alert">{coachError}</Text>
            )}
            {athletes.map((a) => {
              const isActive = a.id === activeAthleteId;
              const deletable = !isActive && a.id !== 'default';
              const isConfirmingDelete = confirmingDeleteAthleteId === a.id;
              if (editingAthleteId === a.id) {
                return (
                  <View key={a.id} style={styles.athleteBlock} testID={`athlete-block-${a.id}`}>
                    <View style={styles.athleteRow}>
                      <TextInput
                        disableFullscreenUI
                        style={styles.athleteEditInput}
                        value={editAthleteName}
                        onChangeText={(t) => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          setEditAthleteName(t);
                        }}
                        maxLength={24}
                        autoFocus
                        accessibilityLabel={`New name for ${a.name}`}
                      />
                      <QuietAction
                        label="SAVE"
                        onPress={() => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          void (async () => {
                            const ok = await renameAthleteEntry(a.id, editAthleteName);
                            if (ok === false) {
                              setCoachErrorAthleteId(a.id);
                              setCoachError(useStore.getState().error);
                              return;
                            }
                            setEditingAthleteId(null);
                          })();
                        }}
                        accessibilityLabel="Save name"
                      />
                      <QuietAction
                        label="CANCEL"
                        onPress={() => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          setEditingAthleteId(null);
                        }}
                        accessibilityLabel="Cancel rename"
                      />
                    </View>
                    {coachError !== null && coachErrorAthleteId === a.id && (
                      <Text style={styles.fieldHint} accessibilityRole="alert">{coachError}</Text>
                    )}
                  </View>
                );
              }
              return (
                <View key={a.id} style={styles.athleteBlock} testID={`athlete-block-${a.id}`}>
                  <View style={[styles.athleteRow, fontScale >= 1.3 && styles.athleteRowStacked]}>
                    <Pressable
                      style={styles.athleteMain}
                      disabled={isActive}
                      onPress={() => {
                        if (hasUnsavedTrainingDraft) {
                          setPendingTrainingLeave({ kind: 'switch_athlete', athleteId: a.id });
                          return;
                        }
                        executeSwitchAthlete(a.id);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      accessibilityLabel={`Athlete ${a.name}${isActive ? ', active' : ', tap to switch'}`}
                    >
                      <Text style={[styles.athleteName, isActive && styles.athleteNameActive]}>
                        {a.name.toUpperCase()}{isActive ? '  ✓ ACTIVE' : ''}
                      </Text>
                    </Pressable>
                    <QuietAction
                      label="RENAME"
                      onPress={() => {
                        setCoachError(null);
                        setCoachErrorAthleteId(null);
                        setEditingAthleteId(a.id);
                        setEditAthleteName(a.name);
                      }}
                      accessibilityLabel={`Rename ${a.name}`}
                    />
                    {deletable && (
                      <QuietAction
                        label="DELETE"
                        onPress={() => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          setConfirmingDeleteAthleteId(isConfirmingDelete ? null : a.id);
                        }}
                        accessibilityLabel={`Delete ${a.name} and their database`}
                      />
                    )}
                  </View>
                  {coachError !== null && coachErrorAthleteId === a.id && (
                    <Text style={styles.fieldHint} accessibilityRole="alert">{coachError}</Text>
                  )}
                  {pendingTrainingLeave?.kind === 'switch_athlete' && pendingTrainingLeave.athleteId === a.id && (
                    <View style={styles.confirmBox} testID="profile-athlete-switch-discard-prompt" accessibilityLiveRegion="polite">
                      <Text style={styles.confirmText}>
                        You have unsaved changes in Training. Keep editing or discard them to switch athletes.
                      </Text>
                      <SecondaryButton
                        label="Keep editing"
                        fullWidth
                        onPress={() => setPendingTrainingLeave(null)}
                        testID="profile-athlete-switch-keep-editing"
                      />
                      <PrimaryButton
                        label="Discard and switch"
                        onPress={() => {
                          setPendingTrainingLeave(null);
                          executeSwitchAthlete(a.id);
                        }}
                        testID="profile-athlete-switch-discard-confirm"
                      />
                    </View>
                  )}
                  {isConfirmingDelete && (
                    <View style={styles.confirmBox}>
                      <Text style={styles.confirmText}>
                        Confirm delete — this removes {a.name} AND their entire training database. This cannot be undone.
                      </Text>
                      <QuietAction
                        label={`Confirm delete ${a.name}`}
                        onPress={() => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          void (async () => {
                            const ok = await deleteAthlete(a.id);
                            if (ok === false) {
                              setCoachErrorAthleteId(a.id);
                              setCoachError(useStore.getState().error);
                              return;
                            }
                            setConfirmingDeleteAthleteId(null);
                          })();
                        }}
                        style={styles.confirmActionIsolated}
                      />
                      <QuietAction
                        label="Keep athlete"
                        onPress={() => {
                          setCoachError(null);
                          setCoachErrorAthleteId(null);
                          setConfirmingDeleteAthleteId(null);
                        }}
                      />
                    </View>
                  )}
                </View>
              );
            })}
            {addWouldExceedBackup && (
              <Text style={styles.fieldHint} testID="add-athlete-backup-warning">{ADD_ATHLETE_BACKUP_WARNING}</Text>
            )}
            <View style={styles.athleteRow}>
              <TextInput
                disableFullscreenUI
                style={styles.athleteEditInput}
                value={newAthleteName}
                onChangeText={(t) => {
                  setCoachError(null);
                  setCoachErrorAthleteId(null);
                  setNewAthleteName(t);
                }}
                placeholder="New athlete's name"
                placeholderTextColor={theme.color.textLow}
                maxLength={24}
                accessibilityLabel="New athlete's name"
              />
              <QuietAction
                label="ADD ATHLETE"
                onPress={() => {
                  if (hasUnsavedTrainingDraft) {
                    setPendingTrainingLeave({ kind: 'create_athlete' });
                    return;
                  }
                  executeCreateAthlete();
                }}
                accessibilityLabel="Add a new athlete"
              />
            </View>
            {pendingTrainingLeave?.kind === 'create_athlete' && (
              <View style={styles.confirmBox} testID="profile-create-athlete-discard-prompt" accessibilityLiveRegion="polite">
                <Text style={styles.confirmText}>
                  You have unsaved changes in Training. Keep editing or discard them to switch athletes.
                </Text>
                <SecondaryButton
                  label="Keep editing"
                  fullWidth
                  onPress={() => setPendingTrainingLeave(null)}
                  testID="profile-create-athlete-keep-editing"
                />
                <PrimaryButton
                  label="Discard and switch"
                  onPress={() => {
                    setPendingTrainingLeave(null);
                    executeCreateAthlete();
                  }}
                  testID="profile-create-athlete-discard-confirm"
                />
              </View>
            )}
          </View>
        )}
      </View>}

      {advancedToolsUnlocked && (
        <View style={styles.mgmtSection} testID="advanced-tools-section">
          <Text style={styles.mgmtHeading}>ADVANCED TOOLS</Text>
          {!IS_BETA_BUILD && (
            <>
              <Text style={styles.fieldHint}>Coach verification is sandbox-only. Athlete training remains in the focused app screens.</Text>
              <QuietAction
                label="OPEN COACH VERIFICATION LAB"
                onPress={() => requestOpenSubView('open_lab')}
                disabled={!databaseReady}
                accessibilityLabel="Open Coach Verification Lab"
              />
              {pendingTrainingLeave?.kind === 'open_lab' && (
                <View style={styles.confirmBox} testID="profile-lab-discard-prompt" accessibilityLiveRegion="polite">
                  <Text style={styles.confirmText}>
                    You have unsaved changes in Training. Keep editing or discard them to continue.
                  </Text>
                  <SecondaryButton
                    label="Keep editing"
                    fullWidth
                    onPress={() => setPendingTrainingLeave(null)}
                    testID="profile-lab-keep-editing"
                  />
                  <PrimaryButton
                    label="Discard and continue"
                    onPress={() => discardAndOpenSubView('open_lab')}
                    testID="profile-lab-discard-continue"
                  />
                </View>
              )}
            </>
          )}
          <QuietAction
            label="RELOCK ADVANCED TOOLS"
            onPress={() => {
              setLabOpen(false);
              setCoachOpen(false);
              setAdvancedToolsUnlocked(false);
            }}
            accessibilityLabel="Relock advanced tools"
          />
        </View>
      )}

      <Pressable
        onPress={recordBuildTap}
        accessibilityRole="button"
        accessibilityLabel={`Build ${appJson.version}`}
        style={styles.buildLabel}
      >
        <Text style={styles.buildText}>{`BUILD ${appJson.version.toUpperCase()}`}</Text>
      </Pressable>
    </KeyboardAwareScrollView>
  );
}

// ---------------------------------------------------------------------------
/** AUDIT W4: athlete-readable names for the canonical implement vocabulary.
 *  DB / BB / KB are internal shorthand and must not be the only thing an athlete
 *  is asked to choose between. Presentation only — the stored value is always
 *  the canonical MOVEMENT_PREFIXES token, never this string. */
const IMPLEMENT_LABEL: Record<string, string> = {
  DB: 'Dumbbell',
  BB: 'Barbell',
  KB: 'Kettlebell',
  'Free Weight': 'Free weight',
  Banded: 'Band',
  Bodyweight: 'Bodyweight only',
  Cable: 'Cable',
  'Earthquake Bar': 'Earthquake bar',
  Chains: 'Chains',
  'Bottom-Up': 'Bottom-up',
};
const implementLabel = (prefix: string): string => IMPLEMENT_LABEL[prefix] ?? prefix;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.ink0 },
  content: { padding: theme.space[4], paddingBottom: theme.space[6] }, // 32 — matches other screens
  wordmark: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
    marginBottom: theme.space[1],
  },
  heading: { ...theme.font.title, color: theme.color.textHi },
  expertSection: { marginBottom: theme.space[4] },
  activeAthleteName: { ...theme.font.body, color: theme.color.textHi, marginTop: theme.space[1] },
  safetyNotice: {
    backgroundColor: theme.color.ink1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    marginBottom: theme.space[4],
    padding: theme.space[3],
  },
  safetyTitle: { ...theme.font.eyebrow, color: theme.color.textHi, marginBottom: theme.space[1] },
  safetyText: { ...theme.font.label, color: theme.color.textMid },
  indexCard: {
    backgroundColor: theme.color.ink1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    padding: theme.space[3],
    marginBottom: theme.space[4],
    gap: theme.space[2],
  },
  indexRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
    paddingTop: theme.space[2],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  shortcutRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
    paddingVertical: theme.space[2],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  indexInfo: {
    flex: 1,
    minWidth: 160,
    gap: theme.space[1],
  },
  indexTitle: { ...theme.font.body, fontWeight: '700', color: theme.color.textHi },
  indexSummary: { ...theme.font.label, color: theme.color.textMid },
  indexEditBtn: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    paddingHorizontal: theme.space[3],
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexEditText: { ...theme.font.label, fontWeight: '700', color: theme.color.chalk },
  mgmtSection: {
    marginTop: theme.space[3],
    paddingTop: theme.space[4],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  mgmtHeading: { ...theme.font.cue, color: theme.color.textHi, marginBottom: theme.space[2] },
  subheading: { ...theme.font.body, color: theme.color.textMid, marginTop: theme.space[1], marginBottom: theme.space[4] },
  field: { marginBottom: theme.space[4] },
  // flexShrink: a long heading wraps instead of pushing its info button off
  // screen at large font sizes (Android walk 2026-11-03, a11y-5).
  fieldLabel: { ...theme.font.eyebrow, color: theme.color.textLow, flexShrink: 1 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center', marginBottom: theme.space[2] },
  fieldHint: { ...theme.font.label, color: theme.color.textMid, marginBottom: theme.space[2] },
  objectiveConfirm: { gap: theme.space[3], marginBottom: theme.space[4] },
  inventoryWrap: { marginTop: theme.space[2] },
  preferenceLabel: { marginTop: theme.space[4], marginBottom: theme.space[2] },
  bandRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space[2], marginBottom: theme.space[2] },
  bandLevel: { width: 68, ...theme.font.label, color: theme.color.textLow },
  bandInput: {
    flex: 1, minHeight: theme.touch.min, borderRadius: theme.radius.control, backgroundColor: theme.color.ink1,
    borderWidth: 1, borderColor: theme.color.line, color: theme.color.textHi, ...theme.font.body, paddingHorizontal: theme.space[3],
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space[2] },
  numberRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space[3] },
  numBtn: {
    width: theme.touch.min,
    height: theme.touch.min,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numBtnPressed: { backgroundColor: theme.color.ink0 },
  numBtnText: { color: theme.color.textHi, fontSize: 28, fontWeight: '700', lineHeight: 32 },
  // Android walk W7-2 (#153): a single-line Android EditText (mSingleLine = true,
  // mLayout.getWidth() = VERY_WIDE = 1,048,576) only reports mLayout.getLineWidth(0)
  // in TextView.computeHorizontalScrollRange() when horizontal gravity is LEFT.
  // With textAlign: 'center', computeHorizontalScrollRange() returns VERY_WIDE so
  // canScrollHorizontally(1) is always true and ReactEditText.onTouchEvent never
  // releases parent.requestDisallowInterceptTouchEvent(true) on vertical drags.
  oneRmInput: {
    flex: 1,
    minHeight: theme.touch.min,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    color: theme.color.textHi,
    fontSize: 26,
    fontWeight: '800',
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[1],
  },
  notesInput: {
    minHeight: 72,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    color: theme.color.textHi,
    ...theme.font.body,
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[2],
    textAlignVertical: 'top',
  },
  measureRows: { marginTop: theme.space[2], borderTopWidth: 1, borderTopColor: theme.color.line },
  importInput: {
    minHeight: 144,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    color: theme.color.textHi,
    ...theme.font.label,
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[2],
    textAlignVertical: 'top',
    marginBottom: theme.space[2],
  },
  importExampleBlock: {
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    color: theme.color.textMid,
    ...theme.font.label,
    paddingHorizontal: theme.space[3],
    paddingVertical: theme.space[2],
    marginBottom: theme.space[2],
  },
  importPreview: { marginTop: theme.space[2], gap: theme.space[2] },  coachHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: theme.touch.min,
  },
  coachToggle: { ...theme.font.body, color: theme.color.textMid },
  athleteBlock: { marginBottom: theme.space[2] },
  athleteRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space[2], marginBottom: theme.space[2] },
  athleteRowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  athleteMain: {
    flex: 1,
    minHeight: theme.touch.min,
    justifyContent: 'center',
    paddingHorizontal: theme.space[3],
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
  },
  athleteName: { ...theme.font.body, color: theme.color.textMid },
  athleteNameActive: { color: theme.color.textHi, fontWeight: '700' },
  athleteEditInput: {
    flex: 1,
    minHeight: theme.touch.min,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    color: theme.color.textHi,
    ...theme.font.body,
    paddingHorizontal: theme.space[3],
  },
  wipeAction: {
    marginTop: theme.space[3],
  },
  slotBlock: {
    marginBottom: theme.space[2],
  },
  confirmBox: {
    backgroundColor: theme.color.ink1,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.line,
    padding: theme.space[4], // 16pt padding
    marginTop: theme.space[4], // >=16pt isolation
    marginBottom: theme.space[4], // >=16pt isolation
    gap: theme.space[4], // >=16pt isolation between elements inside confirm box
  },
  confirmText: {
    ...theme.font.body,
    color: theme.color.textHi,
  },
  confirmActionIsolated: {
    marginTop: theme.space[4], // >=16pt isolation per Law 4 & F2 spec
  },
  clinicalRow: {
    borderBottomColor: theme.color.ink1,
  },
  buildLabel: {
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: theme.space[4],
  },
  buildText: { ...theme.font.eyebrow, color: theme.color.textLow },
});
