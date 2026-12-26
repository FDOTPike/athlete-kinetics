/** Phase 17 utility-first active-session surface. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type HostInstance } from 'react-native';
import { JOINTS, computeBackOffLoadKg, NEUTRAL_SWAP_CAUSES, NEUTRAL_SWAP_SUBTITLE, isDifficultyAllowed, nextUp as nextRunnerWork, EFFORT_BREATHING_NOTE, EFFORT_STOP_GUIDANCE, effortCue, effectiveRpeCeiling, mapRirToRpe, RIR_OPTIONS, PREPARATION_STATUS_LABEL, isTerminalPreparationStatus, preparationDoseUnit, type EffortAnswer, type NeutralSwapCause, type RunnerHaltReason } from '@ak/inference';
import { EXPERIENCE_SEVERITY, runnerTierForTrainingAge } from '../../../../packages/inference/src/sessionRunner';
import { formatTeachingOnlyReason, freeFormStartIsEmpty, useStore, type LoadCopyFacts, type LoadSelection,type LoggedSet, type SetLoadShown, type Movement, type MovementAvailability, type PlanSlot, type SetMetricPatch, type SlotTarget } from '../state/useStore';
import { useNavigation, useSubViewBack } from '../navigation/navigation';
import { buildSessionSummary, isDumbbellLoad, markPerDumbbell, NO_NEXT_SESSION_TEXT, sessionFocusName, setsOfPlanned, skippedExerciseText } from '../state/sessionSummary';
import { deriveTodayState, STOPPED_TODAY_TEXT } from '../state/todayState';
import { isSessionReportStop, SESSION_REPORT_STOP_SENTENCE } from '../state/sessionReportStop';
import { SUPPORT_HELD_MESSAGE, SUPPORT_UNAVAILABLE_MESSAGE } from '../state/healthSupportStore';
import { theme } from '../theme/theme';
import InfoTip from '../components/InfoTip';
import { isEasedBelow } from '../state/loadCopyFacts';
import KeyboardAwareScrollView, { scrollNodeIntoViewport } from '../components/KeyboardAwareScrollView';
import {
  CompactDescription,
  PrimaryButton,
  SecondaryButton,
  ListRow,
  Disclosure,
  Chip,
  Stepper,
  RestTimerCard,
  QuietAction,
} from '../components/ui';
import { PreparationPanel } from '../components/PreparationPanel';
import { MovementPreview } from '../components/movementPreview/MovementPreview';
import { resolveSafeFallbackVideoUrl } from '../components/movementPreview/fallbackVideoUrl';
import { formatAthleteDate } from '../state/athleteDate';
import { SessionFeelPanel, describeSessionFeel } from '../components/SessionFeelPanel';
import { HALT_TODAY_TEXT } from '../state/haltCopy';
import { HaltNextText } from '../components/HaltNextText';
import { operativeReportLine } from '../state/operativeReportLine';
import { SubjectiveReportPanel } from '../components/SubjectiveReportPanel';
import { DEFAULT_MANUAL_PINS } from '../state/manualPins';

type SessionMode = 'guided' | 'self_directed';
interface LocalRest { startedAtMs: number; seconds: number; slotId: number; }
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

const secondsText = (n: number): string => {
  const value = Math.max(0, Math.round(n));
  const min = Math.floor(value / 60);
  const sec = value % 60;
  return min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `${value}s`;
};

/** #183: a region as the athlete reads it ("Lower back"); the stored key
 *  ("lower_back") is what is saved. */
const regionDisplayName = (joint: string): string => {
  const words = joint.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const GENERIC_HALT_COPY = 'A safety concern stopped this session.';
// #181: a report-driven stop is "stopped", never "paused"; a manual stop
// keeps "paused" while the session can still be finished.
const NON_SAFETY_HALT_COPY = {
  manual: 'You chose to stop this session.',
  niggle: 'You reported discomfort, so this session has stopped for today.',
  pain: 'You reported pain, so this session has stopped for today.',
} satisfies Record<Exclude<RunnerHaltReason, 'safety'>, string>;

/** Exhaustive athlete-facing copy for persisted runner halt reasons. The
 * Record above makes a newly added non-safety RunnerHaltReason a type error
 * until copy is supplied. Runtime-unknown and absent reasons fail closed to
 * one generic safety message; raw tokens are never output. A safety halt
 * never prints the matched entry's adjustment cue (#178): the cue describes a
 * reduced session, and a halt allows none. */
const formatRunnerHaltReason = (
  reason: RunnerHaltReason | null | undefined,
): string => {
  if (reason === 'manual' || reason === 'niggle' || reason === 'pain') {
    return NON_SAFETY_HALT_COPY[reason];
  }
  return GENERIC_HALT_COPY;
};

/** Strict load-draft parsing (Sol audit correction 1): decimal notation only,
 *  dot or comma separator; rejects trailing garbage, hex, NaN/Infinity text,
 *  and negatives. An empty/whitespace draft is ABSENT evidence (null), which
 *  is never coerced to zero. The literal "0" is a valid explicit zero. */
const LOAD_DRAFT_RE = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
/** Android walk (#232): the line under the target for a band-only movement,
 *  which asks for no kilograms. */
const BAND_ONLY_NO_LADDER_TEXT = 'No bands named yet. You can name them in Profile > Band ladder.';
const BAND_ONLY_CHOOSE_TEXT = 'Choose the band you used. No kilograms are needed.';

const parseLoadDraft = (text: string): number | null => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!LOAD_DRAFT_RE.test(trimmed)) return null;
  const value = Number(trimmed.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/** P1-2: a loggable load must sit on the logging grid and be within 0–500
 *  inclusive. Reject — never silently snap — any draft that would change
 *  numerically at commit time.
 *  The grid is 0.25 kg (issue #233), so 12, 14, 16 and 24 kg dumbbells and
 *  kettlebells and 1.25 kg change plates can be logged. Load suggestions and
 *  the ± steppers stay on the 2.5 kg plate grid. */
const LOAD_GRID = 0.25;
const LOAD_MAX = 500;
const isOnLoadGrid = (kg: number): boolean =>
  Number.isFinite(kg) && kg >= 0 && kg <= LOAD_MAX
  && Math.abs(kg / LOAD_GRID - Math.round(kg / LOAD_GRID)) < 1e-9;

/** A load as the field shows it: a load on the grid keeps its quarter
 *  kilogram (22.75), so a logged load comes back exactly and stays loggable;
 *  anything else keeps the one decimal it always had. */
const formatLoadKg = (kg: number): string => {
  if (!isOnLoadGrid(kg)) return kg.toFixed(1);
  const hundredths = Math.round(kg * 100);
  return (hundredths / 100).toFixed(hundredths % 10 === 0 ? 1 : 2);
};

/** True when the draft holds a loggable value (explicit zero included).
 *  Syntax + grid + range must all pass. */
const isLoadDraftLoggable = (text: string): boolean => {
  const parsed = parseLoadDraft(text);
  return parsed !== null && isOnLoadGrid(parsed);
};

/** Athlete-facing source/advisory copy for the load field (Kimi spec §1a, Sol
 *  audit corrections 3–6). The effective source comes from the pure resolver;
 *  this maps it to reviewed copy. An edited value keeps its source — there is
 *  no fifth "athlete-entered" source. */
/** Issue #218: the first-time hint names what to aim for at the slot's reps
 *  and effort: a weight lifted about reps + reps-left times, where reps left
 *  is what the target effort leaves (effort 8 leaves about 2). Null when the
 *  slot has no rep target or effort, so the fixed hint stays. */
const firstTimeAim = (reps: number | null, targetRpe: number | null): string | null => {
  if (reps === null || !Number.isFinite(reps) || reps < 1 || targetRpe === null || !Number.isFinite(targetRpe)) return null;
  const left = Math.max(0, Math.round(10 - targetRpe));
  return left === 0
    ? `First time on this one — choose a weight you could lift about ${reps} ${reps === 1 ? 'time' : 'times'}.`
    : `First time on this one — choose a weight you could lift about ${reps + left} times, so you finish ${reps} ${reps === 1 ? 'rep' : 'reps'} with about ${left} left.`;
};

const loadSourceCopy = (
  sel: LoadSelection & Partial<LoadCopyFacts>,
  bodyweightMode: boolean,
  oneRmKg: number | undefined,
  timedTarget: boolean,
  aim: string | null = null,
  targetReps: number | null = null,
): string => {
  // Walk W2-4, W5-10 (#131): an eased load (shown lower than the unadjusted
  // last-logged load) says so and names that load; "last session" is only said
  // of an earlier session, never of a set logged in this one.
  const addedLoad = bodyweightMode ? ' added load' : '';
const formatOptionalLoadKg = (kg: number | null | undefined): string | undefined =>
  (kg == null ? undefined : formatLoadKg(kg));

  if (sel.source === 'manual') {
    switch (sel.advisoryKind) {
      case 'apre': return `Coach suggests ${formatOptionalLoadKg(sel.advisoryKg)} kg — your entry stands.`;
      case 'onerm': return `Coach suggests ${formatOptionalLoadKg(sel.advisoryKg)} kg from your ${oneRmKg === undefined ? '' : formatLoadKg(oneRmKg)} kg 1RM — your entry stands.`;
      case 'history':
        if (!sel.advisoryFromThisSession && isEasedBelow(sel.advisoryKg, sel.unadjustedHistoryKg)) {
          return `Coach suggests ${formatOptionalLoadKg(sel.advisoryKg)} kg today · logged ${formatOptionalLoadKg(sel.unadjustedHistoryKg)} kg last session — your entry stands.`;
        }
        return sel.advisoryFromThisSession === true
          ? `Coach suggests ${formatOptionalLoadKg(sel.advisoryKg)} kg from this session — your entry stands.`
          : `Coach suggests ${formatOptionalLoadKg(sel.advisoryKg)} kg from your last session — your entry stands.`;
      default: return 'Your call. The number you enter is what gets logged.';
    }
  }
  if (sel.source === 'history') {
    if (!sel.historyFromThisSession && isEasedBelow(sel.initialLoadKg, sel.unadjustedHistoryKg)) {
      return `Coach suggests ${formatOptionalLoadKg(sel.initialLoadKg)} kg${addedLoad} today · last logged ${formatOptionalLoadKg(sel.unadjustedHistoryKg)} kg${addedLoad}`;
    }
    return bodyweightMode
      ? `Last logged ${sel.initialLoadKg == null ? '' : formatLoadKg(sel.initialLoadKg)} kg added load`
      : `Last logged ${sel.initialLoadKg == null ? '' : formatLoadKg(sel.initialLoadKg)} kg`;
  }
  // seeded
  return bodyweightMode
    ? '0 kg means bodyweight only. Add weight when you need it.'
    : timedTarget
      ? 'First time on this one — choose a load you can control for the full interval.'
      // Issue #137: with no RPE-based aim, the fallback still names the
      // prescribed reps instead of a fixed count of ten.
      : aim ?? (targetReps !== null
        ? `First time on this one — pick a weight you could lift for all ${targetReps} ${targetReps === 1 ? 'rep' : 'reps'} with plenty left.`
        : 'First time on this one — pick a weight you could lift for the full set with plenty left.');
};

/** Derived-source copy must distinguish APRE prescription from 1RM
 *  derivation; the resolver's source alone does not carry that. */
const loadCopyFor = (
  sel: LoadSelection & Partial<LoadCopyFacts>,
  bodyweightMode: boolean,
  oneRmKg: number | undefined,
  apreOverrideKg: number | null,
  timedTarget: boolean,
  aim: string | null = null,
  targetReps: number | null = null,
  carriedSlotLoadKg: number | null = null,
): string => {
  if (sel.source === 'derived') {
    const hasValidApre = apreOverrideKg !== null
      && Number.isFinite(apreOverrideKg)
      && apreOverrideKg >= 0;
    if (hasValidApre) {
      return bodyweightMode
        ? `Prescribed ${formatLoadKg(apreOverrideKg)} kg added load`
        : `Prescribed ${formatLoadKg(apreOverrideKg)} kg`;
    }
    if (carriedSlotLoadKg !== null && sel.initialLoadKg !== null && Number.isFinite(sel.initialLoadKg)) {
      return `Coach suggests ${formatLoadKg(sel.initialLoadKg)} kg · Based on your ${oneRmKg === undefined ? '' : formatLoadKg(oneRmKg)} kg 1RM`;
    }
    return `Based on your ${oneRmKg === undefined ? '' : formatLoadKg(oneRmKg)} kg 1RM`;
  }
  return loadSourceCopy(sel, bodyweightMode, oneRmKg, timedTarget, aim, targetReps);
};

/** One plain line when a rated set went above the athlete's effort ceiling
 *  (issue #206): a statement of fact and the reps to leave next time. It
 *  changes nothing: logging, the next-set target and next-session easing are
 *  untouched. Reps left is the whole number that keeps the set at or under
 *  the ceiling (8.5 → 2, 7.0 → 3). A timed set has no reps and is rated by
 *  direct effort, so it gets only the first sentence (owner ruling, #206).
 *  When today's discomfort report set a lower effort cap than the profile
 *  ceiling, that lower cap decides both when the note shows and the reps left,
 *  and the note calls it "today's ceiling" (owner ruling, #206). */
export const aboveCeilingNote = (
  rpe: number | null,
  profileCeiling: number,
  reportCap: number | null = null,
  isTimed = false,
): string | null => {
  const todayCapLower = reportCap !== null && Number.isFinite(reportCap) && reportCap < profileCeiling;
  const ceiling = todayCapLower ? reportCap : profileCeiling;
  if (rpe === null || !Number.isFinite(rpe) || !Number.isFinite(ceiling) || rpe <= ceiling) return null;
  const which = todayCapLower ? "today's ceiling" : 'your ceiling';
  if (isTimed) {
    return `That was above ${which} of ${ceiling.toFixed(1)}.`;
  }
  const repsLeft = Math.max(1, Math.ceil(10 - ceiling));
  return `That was above ${which} of ${ceiling.toFixed(1)}. Next set, stop with ${repsLeft} ${repsLeft === 1 ? 'rep' : 'reps'} left.`;
};

// Local rest when no runner owns the timer: the runner's rule. Training tier
// does not change rest (2026-09-15 tier-neutral rest ruling); a bodyweight set
// (0 kg on a bodyweight movement) rests 60 s below RPE 8 and 90 s at 8 or
// above (issue #209, by load, never by tier).
const restSecondsFor = (rpe: number, bodyweightSet = false): number => {
  const base = bodyweightSet
    ? (rpe >= 8 ? 90 : 60)
    : rpe >= 9 ? 240 : rpe >= 8 ? 180 : rpe >= 7 ? 120 : 90;
  return clamp(Math.round(base / 15) * 15, 45, 300);
};

/** Rest as the athlete reads it: minutes and seconds ("3:00", "0:45"). */
const minutesSeconds = (totalSeconds: number): string => {
  const value = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
};

const targetFor = (slot: PlanSlot): SlotTarget => {
  const target = (slot as Partial<PlanSlot>).target;
  if (target?.kind === 'time' && Number.isFinite(target.seconds)) return { kind: 'time', seconds: Math.max(1, Math.round(target.seconds)) };
  if (target?.kind === 'reps' && Number.isFinite(target.reps)) return { kind: 'reps', reps: Math.max(1, Math.round(target.reps)) };
  return { kind: 'reps', reps: Math.max(1, Math.round((slot as Partial<PlanSlot>).plannedReps ?? 5)) };
};

const targetText = (slot: PlanSlot): string => {
  const target = targetFor(slot);
  if (target.kind === 'reps' && slot.backOff && slot.backOff.sets > 0) {
    const backOffSets = Math.min(slot.backOff.sets, slot.plannedSets - 1);
    const extra = slot.plannedSets - 1 - backOffSets;
    if (backOffSets > 0) {
      return `1 × ${target.reps}, then ${backOffSets} × ${slot.backOff.reps}${extra > 0 ? `, then ${extra} × ${target.reps}` : ''}`;
    }
  }
  return target.kind === 'time' ? `${slot.plannedSets} × ${secondsText(target.seconds)}` : `${slot.plannedSets} × ${target.reps}`;
};

/** Android walk (#203): rep-based sets ask "how many more clean reps", so the
 *  target says reps left first, with RPE kept as support. Reps left is the
 *  inverse of the RIR answer mapping (mapRirToRpe: 3 → 7, 2 → 8, 4+ → 6); a
 *  half-point target falls between two answers and is shown as a range.
 *  Timed work asks for RPE directly and keeps the RPE target only. Display
 *  only: the target itself is unchanged. */
const targetEffortText = (slot: PlanSlot, rpe = slot.targetRpe): string => {
  if (rpe === null || !Number.isFinite(rpe)) return '';
  if (targetFor(slot).kind === 'time') return ` · RPE ${rpe.toFixed(1)}`;
  const left = 10 - rpe;
  const lo = Math.floor(left);
  const hi = Math.ceil(left);
  const repsLeft = left >= 4 ? 'at least 4 reps left'
    : left <= 0 ? 'no reps left'
      : lo !== hi ? `about ${lo}–${hi} reps left`
        : lo === 1 ? 'about 1 rep left' : `about ${lo} reps left`;
  return ` · ${repsLeft} (RPE ${rpe.toFixed(1)})`;
};

const lines = (text: string | null | undefined, max: number): string[] => {
  if (text === null || text === undefined || text.trim().length === 0) return [];
  const split = text.split(/\r?\n|•/g).map((x) => x.replace(/^[-–—\s]+/, '').trim()).filter(Boolean);
  return (split.length > 0 ? split : [text.trim()]).slice(0, max);
};

const sameSlot = (logged: { session_plan_slot_id: number | null; movement_id: number }, slot: PlanSlot): boolean =>
  logged.session_plan_slot_id != null ? logged.session_plan_slot_id === slot.sessionPlanSlotId : logged.movement_id === slot.movementId;

// R3: the year is included so a prior-year completion cannot read as recent.
const formatFinalizedDate = (ms: number): string => formatAthleteDate(ms);

/** Limits a corrected set must meet: the same reps range and load grid the
 *  Log set path applies (logCurrent, isOnLoadGrid). A correction never snaps a value. */
const canSaveCorrection = (reps: number, loadKg: number): boolean =>
  Number.isInteger(reps) && reps >= 1 && reps <= 50 && isOnLoadGrid(loadKg);

/** Correct the reps and load of the last logged set of the current exercise.
 *  The load is typed on the same grid, with the same sentence, as the Log set
 *  field. A band-only movement has no load (Log set logs 0 kg), so it gets reps only.
 *  Effort is kept as logged: it feeds the rest timer the runner already started (#142). */
function CorrectLastSet({
  set,
  bandOnly,
  onSave,
}: {
  set: LoggedSet;
  bandOnly: boolean;
  onSave: (setId: number, reps: number, loadKg: number, rpe: number | null) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [reps, setReps] = useState(set.reps);
  const [loadText, setLoadText] = useState(formatLoadKg(set.load_kg));
  const parsedLoad = bandOnly ? 0 : parseLoadDraft(loadText);
  const loadOk = parsedLoad !== null && isOnLoadGrid(parsedLoad);
  const valid = canSaveCorrection(reps, parsedLoad ?? -1) && (bandOnly || loadOk);
  return (
    <View style={styles.correctionBlock}>
      <Text style={styles.correctionText}>{`Set ${set.set_index} logged: ${set.reps} reps${bandOnly ? '' : ` at ${formatLoadKg(set.load_kg)} kg`}`}</Text>
      {!open ? (
        <QuietAction
          label={`Correct set ${set.set_index}`}
          accessibilityLabel={`Correct set ${set.set_index}`}
          onPress={() => {
            setReps(set.reps);
            setLoadText(formatLoadKg(set.load_kg));
            setOpen(true);
          }}
        />
      ) : (
        <View style={{ gap: theme.space[3] }}>
          <Stepper
            testID="correction-reps-stepper"
            label="Corrected reps"
            value={String(reps)}
            onDecrement={() => setReps((n) => clamp(n - 1, 1, 50))}
            onIncrement={() => setReps((n) => clamp(n + 1, 1, 50))}
          />
          {!bandOnly && (
            <View style={{ gap: theme.space[2] }}>
              <Text style={styles.loadFieldLabel}>CORRECTED LOAD (KG)</Text>
              <TextInput
                disableFullscreenUI
                testID="correction-load-input"
                style={styles.loadInput}
                value={loadText}
                onChangeText={setLoadText}
                keyboardType="numeric"
                placeholder="—"
                placeholderTextColor={theme.color.textLow}
                maxLength={6}
                accessibilityLabel="Corrected load in kilograms"
              />
              {!loadOk && loadText.trim() !== '' && (
                <Text style={styles.loadEvidence} testID="correction-load-validation" accessibilityRole="alert">
                  Enter a load from 0 to 500 in 0.25 kg steps.
                </Text>
              )}
            </View>
          )}
          <PrimaryButton
            label="Save correction"
            accessibilityLabel="Save correction"
            disabled={!valid}
            onPress={() => {
              if (!valid) return;
              onSave(set.set_id, reps, bandOnly ? 0 : parsedLoad as number, set.rpe);
              setOpen(false);
            }}
          />
          <QuietAction
            label="Cancel"
            accessibilityLabel="Cancel correction"
            onPress={() => setOpen(false)}
          />
        </View>
      )}
    </View>
  );
}

function CompletedMetrics({
  sets,
  bandLadder,
  movementsById,
  onEdit,
}: {
  sets: readonly LoggedSet[];
  bandLadder: readonly { level: number; label: string }[];
  movementsById: ReadonlyMap<number, Movement>;
  onEdit: (setId: number, reps: number, loadKg: number, rpe: number | null, metrics?: SetMetricPatch) => void;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  const metricSets = sets
    .filter((set) => set.timeS !== null || set.bandLevel !== null || (
      bandLadder.length > 0 && movementsById.get(set.movement_id)?.supportedPrefixes?.includes('Banded') === true
    ))
    .slice()
    .sort((a, b) => a.set_index - b.set_index || a.set_id - b.set_id);
  if (metricSets.length === 0) return null;

  return (
    <View style={styles.loggedDetails}>
      <Disclosure
        label="Review logged details"
        open={open}
        onOpenChange={setOpen}
        accessibilityLabel={open ? "Review logged details, expanded" : "Review logged details, collapsed"}
      >
        <View style={styles.loggedDetailsBody}>
          {metricSets.map((set) => {
            const duration = set.timeS;
            const supportsBand = bandLadder.length > 0 && movementsById.get(set.movement_id)?.supportedPrefixes?.includes('Banded') === true;
            return (
              <View key={set.set_id} style={styles.loggedMetricRow}>
                <Text style={styles.loggedMetricTitle}>Set {set.set_index}</Text>
                {duration !== null && (
                  <View style={styles.metricAdjustRow}>
                    <Pressable
                      onPress={() => onEdit(set.set_id, set.reps, set.load_kg, set.rpe, { timeS: Math.max(1, duration - 5) })}
                      accessibilityRole="button"
                      accessibilityLabel={`Decrease logged duration for set ${set.set_index}`}
                      style={({ pressed }) => [styles.metricAdjust, pressed && styles.pressed]}
                    >
                      <Text style={styles.metricAdjustText}>−5s</Text>
                    </Pressable>
                    <Text style={styles.metricValue}>{secondsText(duration)}</Text>
                    <Pressable
                      onPress={() => onEdit(set.set_id, set.reps, set.load_kg, set.rpe, { timeS: duration + 5 })}
                      accessibilityRole="button"
                      accessibilityLabel={`Increase logged duration for set ${set.set_index}`}
                      style={({ pressed }) => [styles.metricAdjust, pressed && styles.pressed]}
                    >
                      <Text style={styles.metricAdjustText}>+5s</Text>
                    </Pressable>
                  </View>
                )}
                {supportsBand && (
                  <View style={styles.loggedBandBlock}>
                    <Text style={styles.loggedBandLabel}>Band</Text>
                    <View style={styles.loggedBandChoices}>
                      {bandLadder.map((band) => {
                        const selected = set.bandLevel === band.level;
                        return (
                          <Chip
                            key={band.level}
                            label={band.label}
                            selected={selected}
                            onPress={() => onEdit(set.set_id, set.reps, set.load_kg, set.rpe, { bandLevel: selected ? null : band.level })}
                            accessibilityLabel={`Set ${set.set_index} band ${band.label}`}
                            style={{ margin: theme.space[1] }}
                          />
                        );
                      })}
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </Disclosure>
    </View>
  );
}

function rowsOf<T>(res: unknown): T[] {
  const r = (res as { rows?: unknown }).rows;
  if (Array.isArray(r)) return r as T[];
  const arr = (r as { _array?: unknown } | undefined)?._array;
  return Array.isArray(arr) ? (arr as T[]) : [];
}

export interface SessionScreenProps {
  /**
   * Shell-supplied: return the athlete to Today after the post-session outcome
   * is dismissed. Sol R4 F1: the button is labelled "Back to Today", so it must
   * actually navigate there — dismissing alone left the athlete on the idle
   * WORKOUT surface ("Ready when you are."). Optional so the screen still
   * renders standalone in component tests.
   */
  onReturnToToday?: () => void;
  /** Shell-supplied: open the PLAN tab when starting an empty unplanned session is blocked. */
  onOpenPlan?: () => void;
}

/**
 * The workout surface: the idle start view, the live session, and the
 * completion screen shown after a session ends (its saved outcome, the
 * summary of what was done, and the optional record of how it went).
 */
// Walk 2 (W2-13): a load typed but not yet logged was lost when the athlete
// left the workout (the screen unmounts) and came back. Unlogged drafts are
// kept here, in memory only, by session, slot, set and movement. They are
// never logged evidence and never feed a suggestion.
// Review (PR 194): each athlete has its own database, so session and slot
// ids repeat between athletes; the athlete is part of the key. A draft is
// kept only for the athlete and session in hand, and only for sets not yet
// logged, so the map cannot grow with drafts nothing will read again.
const unloggedLoadDrafts = new Map<string, string>();
const loadDraftScope = (athleteId: string | null, sessionId: number | undefined, startedAtMs: number | undefined): string =>
  `${athleteId ?? 'none'}:${sessionId ?? 'none'}:${startedAtMs ?? 'none'}:`;
const loadDraftKey = (athleteId: string | null, sessionId: number | undefined, startedAtMs: number | undefined, slotId: number, logged: number, movementId: number | undefined): string =>
  `${loadDraftScope(athleteId, sessionId, startedAtMs)}${slotId}:${logged}:${movementId ?? 'none'}`;
const pruneLoadDrafts = (athleteId: string | null, sessionId: number | undefined, startedAtMs: number | undefined, slotId: number, logged: number): void => {
  const scope = loadDraftScope(athleteId, sessionId, startedAtMs);
  for (const key of [...unloggedLoadDrafts.keys()]) {
    if (!key.startsWith(scope)) { unloggedLoadDrafts.delete(key); continue; }
    const [slot, setsLogged] = key.slice(scope.length).split(':');
    if (Number(slot) === slotId && Number(setsLogged) < logged) unloggedLoadDrafts.delete(key);
  }
};
export const clearUnloggedLoadDraftsForTests = (): void => { unloggedLoadDrafts.clear(); };
export const unloggedLoadDraftCountForTests = (): number => unloggedLoadDrafts.size;

export default function SessionScreen({ onReturnToToday, onOpenPlan }: SessionScreenProps = {}): React.JSX.Element {
  const { fontScale, width } = useWindowDimensions();
  // The timeline rail and card padding leave too little space for two labels
  // at phone widths, even at the default font scale.
  const stackQuickRow = width <= 412 || fontScale >= 1.3;
  const state = useStore((s) => s);
  const nav = typeof useNavigation === 'function' ? useNavigation() : undefined;
  const [emptyStartPromptOpen, setEmptyStartPromptOpen] = useState(false);
  const checkFreeFormStartIsEmpty = (): boolean => {
    if (typeof state.freeFormStartIsEmpty === 'function') return state.freeFormStartIsEmpty();
    if (typeof freeFormStartIsEmpty === 'function') return freeFormStartIsEmpty();
    return false;
  };
  const {
    movements, session, sessionPlan, activeSessionPlanSlotId, profile, oneRepMaxes,
    lastTriage, substitution, startSession, selectMovementSlot, setMovementPreference,
    openSubstitution, closeSubstitution, applyRegression, applyDaySwap, reportNiggle,
    logSet, editSet, endSession, runner, sessionMode, uiPreferences, bandLadder,
    advanceRunnerRest, skipRunnerRest, setRunnerRestOverride, runnerHalt, lastEndedSessionId,
    loadSessionOutcome, dismissOutcome,
  } = state;
  const openNeutralSwap = state.openNeutralSwap; const manualPins = state.manualPins ?? DEFAULT_MANUAL_PINS; const lastLoggedSetDetails = state.lastLoggedSetDetails ?? {};
  const applyNeutralSwap = state.applyNeutralSwap;
  // OW-001: the athlete's declared implement per movement. Component tests
  // drive this screen with partial store states, so absent reads as none.
  const loadIntents = state.loadIntents;
  // Preparation (065). Component tests drive this screen with partial store
  // states, so an absent field reads as "no preparation recorded".
  const preparation = state.preparation ?? null;
  const { beginPreparation, recordPreparationItem, finishPreparation, loadSessionPreparation } = state;
  // W3 summary inputs, read at the data-access boundary; the summary itself is
  // shaped by the pure `buildSessionSummary` and renders without side effects.
  const { blockSessions: summaryBlockSessions, today: summaryToday, loadSessionSummaryFacts } = state;

  const defaultMode: SessionMode = uiPreferences.sessionModeOverride ?? (profile.training_age === 'beginner' ? 'guided' : 'self_directed');
  const mode: SessionMode = sessionMode ?? defaultMode;
  const hasPlannedProvenance = sessionPlan.some(
    (slot) =>
      slot.provenanceKind === 'planned'
      || slot.provenanceKind === 'substituted'
      || slot.provenanceKind === 'day_swapped'
      || (slot.sourcePlannedSlotId !== null && slot.sourcePlannedSlotId !== undefined),
  );
  const sessionKicker = mode === 'guided'
    ? 'GUIDED SESSION'
    : hasPlannedProvenance
      ? 'PLANNED SESSION'
      : 'SELF-DIRECTED SESSION';
  const runnerPhase = runner?.phase ?? 'working';

  const getMovementAvailabilityVerdicts = state.getMovementAvailabilityVerdicts;
  const sessionAccessContext = session === null ? 'weight_room' : state.activeSessionAccessContext;
  const availabilityMap = useMemo(() => {
    if (sessionAccessContext === null) return new Map<number, MovementAvailability>();
    const verdicts = getMovementAvailabilityVerdicts(sessionAccessContext);
    const map = new Map<number, (typeof verdicts)[number]>();
    for (const v of verdicts) map.set(v.movementId, v);
    return map;
  }, [getMovementAvailabilityVerdicts, sessionAccessContext, state.movementAvailabilityRevision, movements, profile, state.niggles]);

  const [nowMs, setNowMs] = useState(Date.now());
  const [localRest, setLocalRest] = useState<LocalRest | null>(null);
  const [reps, setReps] = useState(5);
  const [seconds, setSeconds] = useState(30);
  // Load entry is a DRAFT STRING (WO four-mode load selection): "" is absent
  // evidence (blank), "0" is a valid explicit zero, and the two are never
  // conflated. Initialized from the resolver per set key; rerenders and
  // evidence refreshes must never overwrite an athlete-entered draft.
  const [loadText, setLoadText] = useState('');
  const [loadInvalid, setLoadInvalid] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<EffortAnswer | null>(null);
  const [directRpe, setDirectRpe] = useState<number | null>(null);
  const [directEntryOpen, setDirectEntryOpen] = useState(Boolean(manualPins.directEffort));
  const lastSetKeyRef = useRef<string | null>(null);
  // 071: what the current load draft was seeded with. Written by the one-time
  // draft initializer and by nothing else, so a rerender or a new advisory
  // cannot change what is recorded beside the set that is then logged. It is
  // held with the slot and set it was seeded for, and passed only with that
  // set: a seed that belongs to another slot is never recorded beside this one.
  const loadShownRef = useRef<{ slotId: number; logged: number; seed: SetLoadShown } | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [whyLoadOpen, setWhyLoadOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [niggleRegion, setNiggleRegion] = useState<string | null>(null);
  // #183: no severity is preselected; a report is saved only once the
  // athlete has chosen one.
  const [niggleSeverity, setNiggleSeverity] = useState<number | null>(null);
  const [niggleSavedNotice, setNiggleSavedNotice] = useState(false);
  const [bandLevel, setBandLevel] = useState<number | null>(null);
  // The runner stops on the tier it started with; fall back to the profile before it starts.
  const haltMin = EXPERIENCE_SEVERITY[runnerTierForTrainingAge(state.runner?.tier ?? profile.training_age)].haltMin;
  const advancedRest = useRef<string | null>(null);
  // "Choose an alternative" renders below the next exercise, often off-screen
  // (Android walk 2026-11-03, ux-4). Scroll to it once per opening.
  const timelineRef = useRef<ScrollView | null>(null);
  const scrolledToSubstitutionFor = useRef<number | null>(null);
  useEffect(() => {
    if (substitution === null) scrolledToSubstitutionFor.current = null;
  }, [substitution]);

  // Session feel (070): the sub-view that records how the ended session went.
  const [feelOpen, setFeelOpen] = useState(false);
  const [feelRevision, setFeelRevision] = useState(0);
  useEffect(() => { setFeelOpen(false); }, [lastEndedSessionId]);
  // Issue #180, S5: "Something feels off" on the completion screen. The same form
  // as the Plan screen; with no readiness vector it shows the Plan screen's gate.
  const [reportOpen, setReportOpen] = useState(false);
  useEffect(() => { setReportOpen(false); }, [lastEndedSessionId]);
  const vector = state.vector ?? null;

  const NEUTRAL_SWAP_REASON_LABEL: Record<NeutralSwapCause, string> = {
    equipment_busy: 'Equipment busy',
    preference: 'Prefer another exercise',
    time: 'Short on time',
  };
  const [neutralReason, setNeutralReason] = useState<NeutralSwapCause | null>(null);
  const [neutralCandidateId, setNeutralCandidateId] = useState<number | null>(null);
  const [neutralSets, setNeutralSets] = useState<number | null>(null);
  // F-08: a choice near the bottom edge draws its confirm buttons below it.
  const neutralConfirmRef = useRef<View | null>(null);
  useEffect(() => {
    if (neutralCandidateId === null) return undefined;
    const frame = requestAnimationFrame(() => {
      if (neutralConfirmRef.current !== null) scrollNodeIntoViewport(timelineRef.current, neutralConfirmRef.current, 'end');
    });
    return () => cancelAnimationFrame(frame);
  }, [neutralCandidateId]);

  type PendingSubstitution =
    | { kind: 'regression'; option: NonNullable<typeof substitution>['result']['layer1Regression']['options'][number] }
    | { kind: 'daySwap'; option: NonNullable<typeof substitution>['result']['layer2DaySwap']['options'][number] };
  const [pendingSub, setPendingSub] = useState<PendingSubstitution | null>(null);
  const [pendingSubSets, setPendingSubSets] = useState<number>(1);
  useEffect(() => {
    setPendingSub(null);
    setNeutralReason(null);
    setNeutralCandidateId(null);
    setNeutralSets(null);
  }, [substitution]);

  const hasSubView = feelOpen || reportOpen || detailsOpen || safetyOpen || niggleRegion !== null || substitution !== null;
  useSubViewBack(hasSubView, () => {
    if (reportOpen) setReportOpen(false);
    else if (feelOpen) setFeelOpen(false);
    else if (detailsOpen) setDetailsOpen(false);
    else if (safetyOpen) setSafetyOpen(false);
    else if (niggleRegion !== null) setNiggleRegion(null);
    else if (pendingSub !== null) setPendingSub(null);
    else if (substitution !== null) closeSubstitution();
  });

  // Outcome details derived from store outcome data
  const outcome = useMemo(() => {
    if (lastEndedSessionId == null) return null;
    const dbOutcome = loadSessionOutcome(lastEndedSessionId);
    if (dbOutcome) {
      return {
        kind: dbOutcome.outcomeKind,
        dateStr: `Session saved · ${formatFinalizedDate(dbOutcome.finalizedAtMs)}`,
      };
    }
    return {
      kind: 'session_recorded',
      dateStr: 'Session saved',
    };
  }, [lastEndedSessionId, loadSessionOutcome]);

  // W3: persisted-fact summary of the just-ended session. Same access pattern
  // as `outcome` above: a read-only loader inside a useMemo keyed on the ended
  // session id. Rendered below; never written to.
  const summary = useMemo(() => {
    if (lastEndedSessionId == null) return null;
    try {
      const facts = loadSessionSummaryFacts(lastEndedSessionId);
      return buildSessionSummary({
        // Issue #218: a dumbbell exercise's loads are stated per dumbbell.
        exercises: markPerDumbbell(facts.exercises, movements, loadIntents),
        skippedExercises: facts.skippedExercises ?? [],
        reports: facts.reports ?? [],
        previousSets: facts.previousSets,
        durationMin: facts.durationMin,
        blockSessions: summaryBlockSessions,
        today: summaryToday,
      });
    } catch {
      // A summary must never block the completion screen. Facts that cannot be
      // read stay unknown — the status line above is already persisted truth.
      return null;
    }
  }, [lastEndedSessionId, loadSessionSummaryFacts, summaryBlockSessions, summaryToday, movements, loadIntents]);

  // Session feel (070): whether to ask how the ended session went, and what is
  // already saved. Component tests drive this screen with partial store states,
  // so an absent loader reads as "nothing to ask". Re-read after each save.
  const loadSessionFeel = state.loadSessionFeel;
  const sessionFeel = useMemo(() => {
    if (lastEndedSessionId == null || typeof loadSessionFeel !== 'function') return null;
    try {
      return loadSessionFeel(lastEndedSessionId);
    } catch {
      // Like the summary, this must never block the completion screen.
      return null;
    }
  }, [lastEndedSessionId, loadSessionFeel, feelRevision]);

  // What was recorded for the just-ended session's preparation. null means
  // nothing was recorded (a session from before preparation existed); the
  // screen says so rather than implying a warm-up happened.
  const preparationSummary = useMemo(() => {
    if (lastEndedSessionId == null || typeof loadSessionPreparation !== 'function') return null;
    try { return loadSessionPreparation(lastEndedSessionId); } catch { return null; }
  }, [lastEndedSessionId, loadSessionPreparation]);

  const byId = useMemo(() => new Map(movements.map((m) => [m.movement_id, m])), [movements]);
  const loggedCount = (slot: PlanSlot): number => session?.sets.filter((set) => sameSlot(set, slot)).length ?? 0;
  // Walk 2 (W2-1): a swap rewrites the slot's movement. The skipped line
  // names the PLANNED movement, and sets of anything else are "logged as".
  const plannedMovementId = (slot: PlanSlot): number => slot.originalMovementId ?? slot.movementId;
  // Review (PR 194): the "logged as"/"includes" names are the movements other
  // than the one the row is titled with. A finished row is titled with the
  // current movement; a skipped row and the completion card with the planned
  // one, so after a swap no row repeats its own name.
  const loggedAsNames = (slot: PlanSlot, baseMovementId: number = plannedMovementId(slot)): string[] => {
    const names: string[] = [];
    for (const set of session?.sets.filter((set) => sameSlot(set, slot)) ?? []) {
      if (set.movement_id === baseMovementId) continue;
      const name = byId.get(set.movement_id)?.name ?? 'Movement';
      if (!names.includes(name)) names.push(name);
    }
    return names;
  };
  const runnerCurrent = runner?.slots?.[runner.slotIndex ?? -1];
  const runnerCurrentId = runnerCurrent?.sessionPlanSlotId ?? null;
  const selectedCandidate = activeSessionPlanSlotId === null ? null : sessionPlan.find((slot) => slot.sessionPlanSlotId === activeSessionPlanSlotId) ?? null;
  const selected = selectedCandidate !== null && selectedCandidate.replacedBySessionPlanSlotId == null ? selectedCandidate : null;
  const firstIncomplete = sessionPlan.find((slot) => slot.replacedBySessionPlanSlotId == null && loggedCount(slot) < slot.plannedSets) ?? null;
  const fallback = selected !== null && loggedCount(selected) < selected.plannedSets ? selected : firstIncomplete;
  const currentSlot = runnerCurrentId !== null ? sessionPlan.find((slot) => slot.sessionPlanSlotId === runnerCurrentId) ?? fallback : fallback;
  const currentMovement: Movement | null = currentSlot === null ? null : byId.get(runnerCurrent?.movementId ?? currentSlot.movementId) ?? byId.get(currentSlot.movementId) ?? null;
  const currentLogged = currentSlot === null ? 0 : (runner !== null && (runner.slotIndex ?? -1) >= 0 && runner.slotSetCounts?.[runner.slotIndex] != null ? Math.max(loggedCount(currentSlot), runner.slotSetCounts[runner.slotIndex]) : loggedCount(currentSlot));


  const subTargetSlot = substitution === null
    ? null
    : (currentSlot !== null && currentSlot.movementId === substitution.targetId
        ? currentSlot
        : sessionPlan.find((slot) => slot.movementId === substitution.targetId && slot.replacedBySessionPlanSlotId == null) ?? currentSlot);
  const subTargetLogged = subTargetSlot === null
    ? 0
    : subTargetSlot.sessionPlanSlotId === currentSlot?.sessionPlanSlotId
      ? currentLogged
      : loggedCount(subTargetSlot);
  const subTargetMovementName = (subTargetSlot !== null ? byId.get(subTargetSlot.movementId)?.name : undefined)
    ?? (substitution !== null ? byId.get(substitution.targetId)?.name : undefined)
    ?? 'Movement';
  const allDone = sessionPlan.length > 0 && sessionPlan.every((slot) => loggedCount(slot) >= slot.plannedSets);
  const triageHalted = lastTriage?.kind === 'matched' && lastTriage.directive.halt;
  const runnerComplete = runnerPhase === 'complete';
  const halted = runnerPhase === 'halted' || (!runnerComplete && triageHalted);
  const complete = !halted && sessionPlan.length > 0 && (runnerComplete || allDone);

  // Android walk 2026-11-03 (W6-4): after Log set, or when preparation ends, the
  // workout scroll position stayed where it was, so the current card and its rest
  // timer could sit off-screen. When the scroll key changes, one scroll is
  // scheduled for after the next frame. It measures the current row fresh, so no
  // stored position can be stale. Nothing scrolls when the session is halted or
  // complete, while preparation is open, or when the current row is not on screen.
  const scrollPreparationOpen = preparation !== null && preparation.sessionId === session?.sessionId
    && !isTerminalPreparationStatus(preparation.status);
  const currentRowRef = useRef<View | null>(null);
  const scrollState = useRef({ halted, complete, preparationOpen: scrollPreparationOpen });
  useEffect(() => {
    scrollState.current = { halted, complete, preparationOpen: scrollPreparationOpen };
  });
  const currentSlotId = currentSlot?.sessionPlanSlotId ?? null;
  // The movement too: a swap before any set is logged keeps the slot (F-08).
  const scrollKey = `${scrollPreparationOpen}|${runnerPhase}|${currentLogged}|${currentSlotId}|${currentSlot?.movementId ?? ''}`;
  const lastScrollKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastScrollKey.current === null) {
      lastScrollKey.current = scrollKey;
      return undefined;
    }
    if (lastScrollKey.current === scrollKey) return undefined;
    lastScrollKey.current = scrollKey;
    const frame = requestAnimationFrame(() => {
      const now = scrollState.current;
      const row = currentRowRef.current;
      const scroller = timelineRef.current;
      if (now.halted || now.complete || now.preparationOpen || row === null || scroller === null) return;
      // The content view is a host ref, which Fabric's measureLayout requires (a node
      // handle number is refused on the new architecture). Its y is content-relative.
      // getInnerViewRef is on the runtime ScrollView (ScrollView.js) but not in the public typings.
      const content = (scroller as ScrollView & { getInnerViewRef?: () => HostInstance | null }).getInnerViewRef?.() ?? null;
      if (content === null) return;
      row.measureLayout(
        content,
        (_x, y) => { scroller.scrollTo({ y: Math.max(0, y - theme.space[4]), animated: true }); },
        () => undefined,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollKey]);
  const target = currentSlot === null ? null : targetFor(currentSlot);
  const oneRm = currentSlot === null ? undefined : oneRepMaxes[currentSlot.movementId];
  // P2-2 (Opus audit): bodyweightMode is true ONLY when the canonical first
  // supported prefix is exactly 'Bodyweight'. An absent, empty, unparseable,
  // or non-canonical prefix list is NOT bodyweight evidence — it fails toward
  // external-load safety behavior (blank first exposure, disabled LOG SET).
  const primaryImplement = currentMovement?.supportedPrefixes[0];
  const bodyweightMode = primaryImplement === 'Bodyweight';
  // Issue #218: a dumbbell load is per dumbbell and is logged as typed;
  // nothing multiplies it. The declared implement, or a sole DB, decides;
  // the first of several listed implements is only dropdown order.
  const dumbbellMode = isDumbbellLoad(currentMovement ?? undefined, loadIntents);
  const loadLabel = bodyweightMode ? 'Added kg (0 = bodyweight)' : dumbbellMode ? 'Load kg per dumbbell' : 'Load kg';
  // P2-4 (Opus audit): one stable target-RPE value for load resolution —
  // the slot target when present, a fixed fallback when absent. Used by both
  // the display resolver call and the one-time draft initializer so they
  // never diverge. Mutable Actual RPE is completion evidence and must not
  // recalculate source/advisory copy or rewrite load draft state.
  const stableTargetRpe = currentSlot?.targetRpe ?? 8;
  const inBackOffPhase =
    currentSlot?.backOff !== undefined && currentSlot.backOff.sets > 0
    && target?.kind === 'reps' && currentLogged >= 1 && currentLogged <= currentSlot.backOff.sets;
  const activeTargetReps = inBackOffPhase
    ? currentSlot.backOff!.reps
    : (target?.kind === 'reps' ? target.reps : null);
  const activeTargetRpe = inBackOffPhase
    ? currentSlot.backOff!.targetRpe
    : stableTargetRpe;
  // #131: copy facts (eased today, this-session history) ride along with the
  // resolver's selection; they never change the load itself.
  const loadSelection: (LoadSelection & Partial<LoadCopyFacts>) | null = currentSlot === null || target === null
    ? null
    : {
        ...state.resolveSlotLoad({
          movementId: currentSlot.movementId,
          bodyweightMode,
          targetReps: activeTargetReps,
          targetRpe: activeTargetRpe,
          overrideLoadKg: currentSlot.overrideLoadKg,
          sessionPlanSlotId: currentSlot.sessionPlanSlotId,
        }),
        ...(typeof state.slotLoadCopyFacts === 'function'
          ? state.slotLoadCopyFacts({ movementId: currentSlot.movementId })
          : {}),
      };
  // Android walk (#231): within the same slot, after a set has been logged in
  // this session, start the next set's field at the load of the previous set
  // while keeping today's coach suggestion visible next to it.
  const slotSets = currentSlot === null
    ? []
    : (session?.sets.filter((set) => sameSlot(set, currentSlot)) ?? [])
        .slice()
        .sort((a, b) => a.set_index - b.set_index || a.set_id - b.set_id);
  const firstSlotSet = slotSets[0] ?? null;
  const latestSlotSet = slotSets.length > 0 ? slotSets[slotSets.length - 1]! : null;
  const previousSlotLoadKg = latestSlotSet !== null
    && Number.isFinite(latestSlotSet.load_kg)
    && latestSlotSet.load_kg >= 0
    ? latestSlotSet.load_kg
    : null;
  // Only the first back-off is scaled. Later sets carry the athlete's
  // actual last load for this slot, including corrections and explicit zero.
  // A general movement advisory can refer to a different session or dose.
  const reducedLoad = inBackOffPhase && currentLogged === 1 && firstSlotSet !== null
    && Number.isFinite(firstSlotSet.load_kg) && firstSlotSet.load_kg > 0
    ? computeBackOffLoadKg(firstSlotSet.load_kg, currentSlot.backOff!.loadMultiplier)
    : null;
  const backOffLoad = inBackOffPhase ? reducedLoad ?? previousSlotLoadKg : null;
  // Android walk (#232): a movement whose only implement is a band (Band Row,
  // Band Pull-Apart) has no kilograms to enter. The set records reps, effort
  // and, when bands are named, the band; its load is 0. Movements that take
  // a load as well as a band keep the load field.
  const bandOnly = currentMovement?.supportedPrefixes?.length === 1 && primaryImplement === 'Banded';
  const loadEvidence = bandOnly
    ? (bandLadder.length > 0 ? BAND_ONLY_CHOOSE_TEXT : BAND_ONLY_NO_LADDER_TEXT)
    : backOffLoad !== null
      ? reducedLoad !== null
        ? `Coach suggests ${formatLoadKg(backOffLoad)} kg from this session — your entry stands.`
        : `Last logged ${formatLoadKg(backOffLoad)} kg${bodyweightMode ? ' added load' : ''}`
    : loadSelection === null ? ''
    : loadCopyFor(
        loadSelection,
        bodyweightMode,
        oneRm,
        currentSlot?.overrideLoadKg ?? null,
        target?.kind === 'time',
        firstTimeAim(activeTargetReps, inBackOffPhase ? activeTargetRpe : (currentSlot?.targetRpe ?? null)),
        activeTargetReps,
        previousSlotLoadKg,
      );
  const loadLoggable = bandOnly || (isLoadDraftLoggable(loadText) && !loadInvalid);

  const safeRpe: number | null = selectedChoice !== null
    ? mapRirToRpe(selectedChoice)
    : directRpe !== null
      ? clamp(Math.round(directRpe * 2) / 2, 5, 10)
      : null;

  // "4+" is only a lower bound on reps left (6.0 or easier) and the easiest
  // chip on the bar, so a "stop with N reps left" note could be false and no
  // other chip could satisfy it: no note for it (owner ruling, #206). It still
  // logs 6.0, and next-session easing is unchanged.
  // Today's discomfort report cap: the operative (non-halt) report's effort
  // cap. A halt zeroes the vector and ends the session, so it is not a cap.
  const reportCap = lastTriage?.kind === 'matched' && !lastTriage.directive.halt
    ? lastTriage.directive.vector.rpe_cap
    : null;
  const ceilingNote = selectedChoice === '4+'
    ? null
    : aboveCeilingNote(safeRpe, effectiveRpeCeiling(profile), reportCap, target?.kind === 'time');

  const runnerResting = runnerPhase === 'resting';
  const rest = runnerResting ? {
    seconds: runner?.restSecondsTarget ?? restSecondsFor(safeRpe ?? currentSlot?.targetRpe ?? 8),
    startedAtMs: runner?.restStartedAtMs ?? nowMs,
    slotId: currentSlot?.sessionPlanSlotId ?? -1,
  } : localRest;
  const restRemaining = rest === null ? 0 : Math.max(0, rest.seconds - Math.floor((Date.now() - rest.startedAtMs) / 1000));
  const resting = rest !== null && !halted && !complete;

  const runnerSetIndex = runner?.setIndex ?? 1;
  const runnerSlotCompleted = runner?.slotSetCounts?.[runner?.slotIndex ?? 0] ?? 0;
  const activeSetKey = currentSlot === null
    ? null
    : `${currentSlot.sessionPlanSlotId}:${currentLogged}:${runnerSetIndex}:${runnerSlotCompleted}:${currentMovement?.movement_id}`;

  useEffect(() => {
    if (activeSetKey === null) return;
    if (lastSetKeyRef.current !== activeSetKey) {
      lastSetKeyRef.current = activeSetKey;
      setSelectedChoice(null);
      setDirectRpe(null);
      setDirectEntryOpen(Boolean(manualPins.directEffort));
    }
  }, [activeSetKey, manualPins.directEffort]); useEffect(() => { setDirectEntryOpen(Boolean(manualPins.directEffort)); }, [manualPins.directEffort]);

  const seedLoadDraft = (carriedLoad: number | null): number | null => {
    if (currentSlot === null) return null;
    const seed = state.resolveSlotLoad({
      movementId: currentSlot.movementId,
      bodyweightMode,
      targetReps: activeTargetReps,
      targetRpe: activeTargetRpe,
      overrideLoadKg: currentSlot.overrideLoadKg,
      sessionPlanSlotId: currentSlot.sessionPlanSlotId,
    });
    const initial = backOffLoad ?? carriedLoad ?? seed.initialLoadKg;
    const backOffAdvice = seed.source === 'manual' ? reducedLoad : null;
    // Record the displayed precision. A carried actual has no advisory.
    loadShownRef.current = {
      slotId: currentSlot.sessionPlanSlotId,
      logged: currentLogged,
      seed: {
        source: seed.source,
        shownLoadKg: initial === null ? null : Number(formatLoadKg(initial)),
        advisoryKg: backOffLoad === null ? seed.advisoryKg : backOffAdvice,
        advisoryKind: backOffLoad === null ? seed.advisoryKind : backOffAdvice === null ? null : 'history',
      },
    };
    return initial;
  };

  useEffect(() => {
    if (currentSlot === null || target === null) return;
    setDetailsOpen(false); setWhyLoadOpen(false); setSafetyOpen(false); setNiggleRegion(null); setNiggleSeverity(null); setNiggleSavedNotice(false); setBandLevel(null);
    setReps(activeTargetReps ?? 1);
    setSeconds(target.kind === 'time' ? target.seconds : 30);
    // Initialize the load draft ONCE per set key from the resolver output.
    // null = blank (athlete must choose); 0 = identity/explicit zero. The
    // resolver's output is intentionally NOT a dependency: rerenders,
    // preference hydration, and evidence refreshes must never overwrite a
    // draft the athlete has already entered.
    const initial = seedLoadDraft(previousSlotLoadKg);
    pruneLoadDrafts(state.activeAthleteId, session?.sessionId, session?.startedAtMs, currentSlot.sessionPlanSlotId, currentLogged);
    const draft = unloggedLoadDrafts.get(loadDraftKey(state.activeAthleteId, session?.sessionId, session?.startedAtMs, currentSlot.sessionPlanSlotId, currentLogged, currentMovement?.movement_id));
    setLoadText(draft ?? (initial === null ? '' : formatLoadKg(initial)));
    setLoadInvalid(false);
  }, [
    state.activeAthleteId,
    session?.sessionId,
    session?.startedAtMs,
    currentSlot?.sessionPlanSlotId,
    currentLogged,
    currentMovement?.movement_id,
    target?.kind,
    target?.kind === 'reps' ? target.reps : target?.seconds,
    activeTargetReps,
    activeTargetRpe,
    inBackOffPhase,
    currentSlot?.overrideLoadKg,
  ]);

  // The last logged set of the current exercise, the only one a correction can
  // change. Not offered for a time target, in a halted session, or for another exercise.
  const correctableSet = currentSlot === null || session === null || halted || target?.kind === 'time'
    ? null
    : session.sets
      .filter((set) => sameSlot(set, currentSlot))
      .reduce<LoggedSet | null>((best, set) => (best === null || set.set_id > best.set_id ? set : best), null);
  // A corrected load is what the next set starts from, unless the athlete has
  // already typed a load for that set. Re-seed only on a correction of the same
  // set (a new logged set is seeded by the effect above).
  const lastCorrection = useRef<{ setId: number; loadKg: number } | null>(null);
  useEffect(() => {
    const seen = lastCorrection.current;
    lastCorrection.current = correctableSet === null ? null : { setId: correctableSet.set_id, loadKg: correctableSet.load_kg };
    if (seen === null || correctableSet === null || seen.setId !== correctableSet.set_id || seen.loadKg === correctableSet.load_kg) return;
    if (currentSlot === null || target === null || bandOnly) return;
    const typed = unloggedLoadDrafts.get(loadDraftKey(state.activeAthleteId, session?.sessionId, session?.startedAtMs, currentSlot.sessionPlanSlotId, currentLogged, currentMovement?.movement_id));
    if (typed !== undefined) return;
    const initial = seedLoadDraft(previousSlotLoadKg);
    setLoadText(initial === null ? '' : formatLoadKg(initial));
    setLoadInvalid(false);
  }, [correctableSet?.set_id, correctableSet?.load_kg]); // eslint-disable-line react-hooks/exhaustive-deps

  // The athlete's own edits of the load field, remembered until the set is logged.
  const editLoadText = (text: string): void => {
    setLoadText(text);
    if (currentSlot !== null) {
      unloggedLoadDrafts.set(loadDraftKey(state.activeAthleteId, session?.sessionId, session?.startedAtMs, currentSlot.sessionPlanSlotId, currentLogged, currentMovement?.movement_id), text);
    }
  };

  const moveLegacyForward = (): void => {
    if (currentSlot === null) return;
    const i = sessionPlan.findIndex((slot) => slot.sessionPlanSlotId === currentSlot.sessionPlanSlotId);
    const next = sessionPlan.slice(i + 1).find((slot) => loggedCount(slot) < slot.plannedSets)
      ?? sessionPlan.slice(0, Math.max(0, i)).find((slot) => loggedCount(slot) < slot.plannedSets)
      ?? null;
    if (next !== null) selectMovementSlot(next.sessionPlanSlotId);
  };

  const completeRest = (): void => {
    if (!resting || rest === null) return;
    const key = `${rest.slotId}:${rest.startedAtMs}`;
    if (advancedRest.current === key) return;
    advancedRest.current = key;
    if (runnerResting) advanceRunnerRest();
    else { setLocalRest(null); moveLegacyForward(); }
  };

  useEffect(() => {
    if (!resting || restRemaining !== 0 || rest === null) return;
    completeRest();
  }, [resting, restRemaining, rest?.slotId, rest?.startedAtMs, runnerResting]);

  // D-1: a chest stop keeps its advice on every view of this screen, also those
  // that show no halt card.
  const chestAdvice = lastTriage?.kind === 'matched' && lastTriage.chestStopDay != null
    ? <HaltNextText style={styles.haltBody} /> : null;

  if (session === null && lastEndedSessionId != null && outcome !== null) {
    // Phase-18 post-session quiet line (Outcome View)
    const isBeginner = profile.training_age === 'beginner';
    const outcomeCopy: Record<string, string> = isBeginner
      ? {
          followed_plan: "You followed today's plan. Recover well.",
          // Walk 2 (W2-8): the same word Progress uses for this outcome.
          adapted_session: "Session adapted.",
          stopped_safely: "Stopping was the right call. Recovery is part of the plan.",
          // Walk 2 (W2-8): this shows after Finish session too; "continue from
          // here next time" read as if the session were unfinished.
          session_recorded: "Your session is saved.",
        }
      : {
          followed_plan: "Plan followed.",
          adapted_session: "Session adapted.",
          stopped_safely: "Session stopped.",
          session_recorded: "Session recorded.",
        };

    // R1/D5: an unknown outcome kind must render "Outcome unavailable" — it
    // must not be relabelled as a recorded session. The known kinds keep
    // their existing honest copy.
    const displayMsg = outcomeCopy[outcome.kind] ?? 'Outcome unavailable';

    if (reportOpen) {
      // Issue #180, S5: the Plan screen's "Something feels off" form, opened here.
      // Apply hands the text and severity to the same store action (reportSubjective).
      return (
        <SubjectiveReportPanel
          hasVector={vector !== null}
          lastTriage={lastTriage ?? null}
          triaging={state.triaging ?? false}
          triageReady={state.triageReady ?? false}
          onApply={(text, severity) => {
            // Resolves true only when the store stored the report; the form keeps the text otherwise.
            if (typeof state.reportSubjective !== 'function') return Promise.resolve(false);
            return state.reportSubjective(text, severity);
          }}
          onClose={() => setReportOpen(false)}
        />
      );
    }

    if (feelOpen && sessionFeel !== null) {
      // A session that went to plan is not asked anything, so its note may be
      // saved on its own. Once an answer exists, or the question was asked,
      // a save carries an answer.
      const answerOptional = !sessionFeel.ask && sessionFeel.saved === null;
      return (
        <SessionFeelPanel
          saved={sessionFeel.saved}
          note={sessionFeel.note}
          answerOptional={answerOptional}
          // Plan's "Something feels off" form exists only once readiness does.
          planReportAvailable={state.vector != null}
          onSave={(draft, noteText) => {
            if (answerOptional && draft.feel === null) {
              if (noteText.trim().length === 0) return 'nothing_to_save';
              try {
                // The note alone: session_note, stored as typed, never interpreted.
                state.saveSessionNote(noteText);
              } catch {
                return 'not_saved';
              }
              setFeelRevision((revision) => revision + 1);
              return null;
            }
            // A record only: this writes session_feel and session_note, and
            // nothing that a prescription, block or progression reads.
            const result = state.saveSessionFeel(draft, noteText);
            if (result === null) setFeelRevision((revision) => revision + 1);
            return result;
          }}
          onClose={() => setFeelOpen(false)}
        />
      );
    }

    return (
      <ScrollView style={styles.outcomeContainer} contentContainerStyle={{ flexGrow: 1, padding: theme.space[4] }}>
        {/* Wordmark top-left */}
        <View style={styles.header}>
          <Text style={styles.wordmark}>pikeMethods</Text>
        </View>

        <View style={styles.outcomeMain}>
          {/* 24pt grey dash above */}
          <View style={styles.outcomeDash} />
          <Text style={styles.outcomeText}>{displayMsg}</Text>
          <Text style={styles.outcomeDate}>{outcome.dateStr}</Text>
          {chestAdvice}
          {/* W3/R1: persisted facts only, below the status. Typed lines carry
              stable movement-based keys (D6); the no-next case renders the
              ratified fallback text (D4). */}
          <View style={styles.summaryBlock} testID="session-preparation-summary">
            <Text style={styles.summaryLine}>
              {preparationSummary === null
                ? 'Preparation: not recorded.'
                : `Preparation: ${PREPARATION_STATUS_LABEL[preparationSummary.status].toLowerCase()}.`}
            </Text>
            {/* Work done beyond the written preparation is shown as work. */}
            {preparationSummary !== null && preparationSummary.items.filter((item) => item.extraWork).map((item) => {
              const prescribed = preparationSummary.protocol?.items[item.index];
              const unit = prescribed === undefined ? '' : preparationDoseUnit(prescribed.dose) === 'seconds' ? ' seconds' : ' reps';
              return (
                <Text key={item.index} style={styles.summaryComparison} testID="session-preparation-extra-work">
                  {`Extra work during preparation: ${prescribed?.title ?? item.itemId} — ${item.performedAmount ?? 0}${unit}.`}
                </Text>
              );
            })}
          </View>
          {summary !== null && (
            <View style={styles.summaryBlock} testID="session-summary">
              {summary.exerciseLines.map((line) => (
                <React.Fragment key={line.key}>
                  <Text style={styles.summaryLine}>{line.text}</Text>
                  {summary.topSetByExercise[line.key] !== undefined && (
                    <Text style={styles.summaryComparison} testID="session-summary-top-set">{summary.topSetByExercise[line.key]!.text}</Text>
                  )}
                </React.Fragment>
              ))}
              {summary.skippedLines.map((line) => (
                <Text key={line.key} style={styles.summaryLine} testID="session-summary-skipped">{line.text}</Text>
              ))}
              {/* #181: the reports made during the session, region and severity. */}
              {(summary.reportLines ?? []).map((line) => (
                <Text key={line.key} style={styles.summaryLine} testID="session-summary-report">{line.text}</Text>
              ))}
              {summary.comparisonLines.map((line) => (
                <Text key={line.key} style={styles.summaryComparison}>{line.text}</Text>
              ))}
              {summary.durationLine !== null && (
                <Text style={styles.summaryLine}>{summary.durationLine}</Text>
              )}
              {summary.nextLine !== null && (
                <Text style={styles.summaryNext}>{summary.nextLine}</Text>
              )}
              {summary.nextLine === null && (
                <Text style={styles.summaryNext} testID="summary-next-none">
                  {NO_NEXT_SESSION_TEXT}
                </Text>
              )}
            </View>
          )}
        </View>

        <View style={styles.outcomeFooter} testID="session-outcome-footer">
          {sessionFeel !== null && (
            <View style={styles.feelBlock} testID="session-feel-summary">
              {sessionFeel.saved !== null ? (
                <>
                  <Text style={styles.summaryLine} testID="session-feel-saved">
                    {`How it went: ${describeSessionFeel(sessionFeel.saved)}`}
                  </Text>
                  {sessionFeel.note !== null && <Text style={styles.summaryComparison}>Your note is saved with this session.</Text>}
                  <QuietAction label="Change" onPress={() => setFeelOpen(true)} accessibilityLabel="Change how this session went" testID="session-feel-change" />
                </>
              ) : sessionFeel.ask ? (
                <>
                  {/* Android walk (#212): a followed plan is asked only because the
                      logged effort drifted from the targets; "went differently
                      from the plan" contradicted "Plan followed." above it. */}
                  <Text style={styles.summaryLine} testID="session-feel-ask">
                    {outcome.kind === 'followed_plan'
                      ? 'You did every set, but your effort was different from the targets.'
                      : 'This session went differently from the plan.'}
                  </Text>
                  <SecondaryButton
                    label="Record how it went"
                    onPress={() => setFeelOpen(true)}
                    accessibilityLabel="Record how this session went"
                    testID="session-feel-open"
                    style={{ alignSelf: 'stretch' }}
                  />
                </>
              ) : sessionFeel.note !== null ? (
                <>
                  <Text style={styles.summaryComparison} testID="session-feel-note-saved">Your note is saved with this session.</Text>
                  <QuietAction label="Edit note" onPress={() => setFeelOpen(true)} accessibilityLabel="Edit the note about this session" testID="session-feel-note-open" />
                </>
              ) : (
                <QuietAction label="Add a note about this session" onPress={() => setFeelOpen(true)} accessibilityLabel="Add a note about this session" testID="session-feel-note-open" />
              )}
            </View>
          )}
          <View style={styles.feelBlock} testID="completion-report-block">
            <Text style={styles.summaryComparison}>Add a subjective report only when you need Coach to adapt</Text>
            <SecondaryButton
              label="Something feels off"
              onPress={() => { setFeelOpen(false); setReportOpen(true); }}
              accessibilityLabel="Something feels off"
              testID="completion-report-open"
              style={{ alignSelf: 'stretch' }}
            />
          </View>
          <SecondaryButton
            label="Back to Today"
            onPress={() => {
              // dismissOutcome is the ONLY store call here: it clears the
              // outcome view and performs no second completion write.
              dismissOutcome();
              onReturnToToday?.();
            }}
            accessibilityLabel="Back to Today"
            style={{ alignSelf: 'stretch' }}
          />
        </View>
      </ScrollView>
    );
  }

  const closeFocusedSession = (): void => {
    onReturnToToday?.();
    nav?.setTab('today');
  };

  const renderFocusedBar = (title: string, pinned = false): React.JSX.Element => (
    <View style={[styles.focusedBar, pinned && styles.focusedBarPinned]} testID="focused-session-header">
      <Text style={styles.focusedBarTitle} numberOfLines={1}>{title}</Text>
      <Pressable
        onPress={closeFocusedSession}
        accessibilityRole="button"
        accessibilityLabel="Close workout and return to Today"
        testID="session-close-button"
        style={({ pressed }) => [styles.focusedCloseBtn, pressed && styles.pressed]}
      >
        <Text style={styles.focusedCloseText}>Close</Text>
      </Pressable>
    </View>
  );

  const trainingSupport = typeof state.getTrainingSupportDecision === 'function'
    ? state.getTrainingSupportDecision(sessionPlan.map((slot) => slot.movementId))
    : { status: 'support_unavailable' as const };
  if (trainingSupport.status !== 'available') {
    return <ScrollView style={styles.idleScroll} contentContainerStyle={styles.idleContent} accessibilityRole="alert">
      {renderFocusedBar('pikeMethods')}
      {/* A stop stays visible above the hold, as on Today and Ready (D-1). */}
      {lastTriage?.kind === 'matched' && lastTriage.directive.halt && <>
        <Text style={styles.idleTitle}>{HALT_TODAY_TEXT}</Text>
        <HaltNextText style={styles.idleBody} />
      </>}
      <Text style={styles.idleTitle}>Coach suggestions on hold</Text>
      <Text style={styles.idleBody}>{trainingSupport.status === 'held' ? SUPPORT_HELD_MESSAGE : SUPPORT_UNAVAILABLE_MESSAGE}</Text>
      <Text style={styles.idleBody}>You can continue resting. Your completed work stays recorded.</Text>
      {session !== null && <SecondaryButton label="Finish session" accessibilityLabel="Finish session while support is on hold"
        onPress={() => { runnerHalt('manual'); endSession(); }} />}
    </ScrollView>;
  }

  if (session === null) {
    const blocked = lastTriage?.kind === 'matched' && lastTriage.directive.halt;
    // F-04: ending an empty extra session leads here. Once today's planned
    // session was stopped, a start would open a self-directed one, so this says
    // what Today says; Today's confirmed extra session is the only start.
    const todayPlan = state.todayPlan ?? null;
    if (!blocked && todayPlan !== null && deriveTodayState({
      today: summaryToday,
      hasActiveSession: false,
      halted: false,
      todayPlan: { plannedSessionId: todayPlan.plannedSessionId, focus: todayPlan.focus, slotCount: todayPlan.slots.length },
      blockSessions: summaryBlockSessions ?? [],
      hasActiveBlock: state.block != null,
      hasArchivedBlock: state.hasArchivedBlock ?? false,
    }).kind === 'stopped_today') {
      return (
        <View style={styles.idle}>
          {renderFocusedBar('pikeMethods')}
          <Text style={styles.kicker}>SESSION</Text>
          <Text style={styles.idleTitle}>{`${todayPlan.focus === 'full' ? 'Full body' : sessionFocusName(todayPlan.focus)} — stopped`}</Text>
          <Text style={styles.idleBody}>{STOPPED_TODAY_TEXT}</Text>
        </View>
      );
    }
    return (
      <ScrollView style={styles.idleScroll} contentContainerStyle={styles.idleContent}>
        {renderFocusedBar('pikeMethods')}
        <Text style={styles.kicker}>SESSION</Text>
        <Text style={styles.idleTitle}>
          {blocked ? (isSessionReportStop(lastTriage) ? 'Training is stopped for today.' : 'Training is paused.') : 'Ready when you are.'}
        </Text>
        <Text style={styles.idleBody}>
          {blocked
            ? (isSessionReportStop(lastTriage)
              // #187: the day was closed by the athlete's own Stop report.
              ? SESSION_REPORT_STOP_SENTENCE
              : 'Resolve today’s safety halt before starting another session.')
            : mode === 'guided'
            ? 'You will move one clear step at a time.'
            : 'Your session will stay in one clear vertical timeline.'}
        </Text>
        {blocked && <HaltNextText style={styles.idleBody} />}
        {!blocked && (
          emptyStartPromptOpen ? (
            <View style={[styles.emptyCard, { marginTop: theme.space[5] }]} testID="empty-free-form-start-card">
              <Text style={styles.emptyTitle}>No session is ready to start</Text>
              <Text style={styles.emptyBody}>
                Open your plan to see your next session.
              </Text>
              <PrimaryButton
                label="Go to Plan"
                onPress={() => {
                  setEmptyStartPromptOpen(false);
                  onOpenPlan?.();
                  nav?.setTab('coach');
                }}
                accessibilityLabel="Go to Plan"
                style={{ marginTop: theme.space[4] }}
              />
              <QuietAction
                label="Cancel"
                onPress={() => setEmptyStartPromptOpen(false)}
                accessibilityLabel="Cancel"
              />
            </View>
          ) : (
            <PrimaryButton
              label="Start session"
              onPress={() => {
                if (checkFreeFormStartIsEmpty()) {
                  setEmptyStartPromptOpen(true);
                  return;
                }
                startSession();
              }}
              accessibilityLabel="Start a new workout session"
              style={{ marginTop: theme.space[5] }}
            />
          )
        )}
      </ScrollView>
    );
  }

  // P1-1 (Opus audit): the session-wide early blocker is TIER ONLY. A full
  // non-available verdict also carries equipment, safety, capability and
  // attestation reasons — all of which can change mid-session (a niggle is the
  // ordinary case) and none of which justify blanking an active session. Those
  // restrictions stay enforced per slot below and inside the store's mutation
  // guards (addPlanSlot / swapMovement / applyDaySwap).
  // The predicate remains fail-closed: a missing frozen access context or a
  // planned movement that is not in the library cannot be tier-checked at all.
  const tierPlanViolation = sessionAccessContext === null || sessionPlan.some((slot) => {
    const planned = byId.get(slot.movementId);
    return planned === undefined || !isDifficultyAllowed(
      profile.training_age,
      planned.difficulty,
      planned.beginnerOk,
      sessionAccessContext,
      planned.sportTracking,
    );
  });

  if (tierPlanViolation) {
    return (
      <View style={styles.idle} accessibilityRole="alert">
        {renderFocusedBar('pikeMethods')}
        <Text style={styles.kicker}>SESSION CHECK</Text>
        <Text style={styles.idleTitle}>This plan needs Coach review.</Text>
        {chestAdvice}
        {/* P2-1: the copy states exactly what the predicate above tests — a
            movement above the athlete's difficulty tier, or a tier that cannot
            be confirmed at all. It claims nothing about equipment, safety,
            capability or attestation, which no longer reach this screen. */}
        <Text style={styles.idleBody}>
          A planned movement sits above this athlete’s difficulty tier, or its tier could not be confirmed, so the session was blocked before it could be shown.
        </Text>
        <SecondaryButton
          label="Finish session"
          onPress={() => { runnerHalt('safety'); endSession(); }}
          accessibilityLabel="Finish the blocked session"
          style={{ marginTop: theme.space[5] }}
        />
      </View>
    );
  }

  // Per-slot access guard. Equipment, safety (an active niggle), capability and
  // attestation no longer blank the session — they stop THIS slot from being
  // executed while the rest of the session, including the substitution sheet,
  // stays reachable. Fail closed when no verdict exists for the movement.
  const currentAvailability = currentMovement === null
    ? undefined
    : availabilityMap.get(currentMovement.movement_id);
  const currentSlotExecutable = currentAvailability?.state === 'available';
  const currentSlotBlockedReason = currentSlotExecutable
    ? null
    : formatTeachingOnlyReason(currentAvailability);

  const chooseSlot = (slot: PlanSlot): void => {
    if (mode === 'guided' || slot.replacedBySessionPlanSlotId != null || loggedCount(slot) >= slot.plannedSets) return;
    selectMovementSlot(slot.sessionPlanSlotId);
  };

  const readyNow = (): void => {
    if (runnerResting) {
      skipRunnerRest();
    } else { setLocalRest(null); moveLegacyForward(); }
  };

  const logCurrent = (): void => {
    if (currentSlot === null || currentMovement === null || target === null || resting) return;
    if (state.getTrainingSupportDecision([currentMovement.movement_id]).status !== 'available') return;
    // Equipment/safety/capability/attestation restrictions block execution of
    // this slot even though they no longer block the whole session.
    if (!currentSlotExecutable) return;
    // A band-only movement logs load 0 (#232): no kilograms were asked for.
    const parsed = bandOnly ? 0 : parseLoadDraft(loadText);
    // Logging an external-load set requires an explicit finite, non-negative
    // entry; blank is absent evidence and never coerced to zero.
    if (parsed === null) {
      setLoadInvalid(loadText.trim() !== '');
      return;
    }
    // P1-2: reject any draft that would change at commit time (off-grid or
    // out of range). The screen passes the exact athlete-entered value to
    // logSet — never a silently snapped or clamped rewrite.
    if (!isOnLoadGrid(parsed)) {
      setLoadInvalid(true);
      return;
    }
    const safeLoad = parsed;
    const metrics = target.kind === 'time' ? { timeS: Math.round(clamp(seconds, 1, 3600)), ...(bandLevel === null ? {} : { bandLevel }) } : bandLevel === null ? undefined : { bandLevel };
    // No seed is better than another set's seed: if the draft was not initialized for exactly this
    // slot and set (a press landing before the initializer has run), nothing is recorded as shown.
    const held = loadShownRef.current;
    // A band-only movement showed no load, so none is recorded as shown.
    const seededForThisSet = !bandOnly && held !== null && held.slotId === currentSlot.sessionPlanSlotId && held.logged === currentLogged ? held.seed : null;
    logSet(currentMovement.movement_id, target.kind === 'time' ? 1 : Math.round(clamp(reps, 1, 50)), safeLoad, safeRpe, undefined, undefined, undefined, metrics, currentSlot.sessionPlanSlotId, seededForThisSet);
    if (runner === null) {
      if (uiPreferences.restTimerEnabled) setLocalRest({
        startedAtMs: Date.now(),
        seconds: restSecondsFor(safeRpe ?? currentSlot.targetRpe ?? 8, bodyweightMode && safeLoad === 0),
        slotId: currentSlot.sessionPlanSlotId,
      });
      else moveLegacyForward();
    }
  };

  // #165: a manual "Stop session" asks first; Keep going changes nothing.
  // An empty stopped session is still discarded by endSession, as before.
  const confirmStopSession = (stop: () => void): void => {
    Alert.alert('Stop this session?', 'Sets you have logged are kept.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Stop', style: 'destructive', onPress: stop },
    ]);
  };

  const confirmSkipExercise = (): void => {
    if (runner?.phase !== 'working' || currentSlot === null) return;
    Alert.alert('Skip this exercise', 'Skip the remaining sets for this exercise? Sets already logged will be kept.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Skip this exercise', onPress: () => {
        const latest = useStore.getState();
        if (latest.session?.sessionId === session?.sessionId
          && latest.activeSessionPlanSlotId === currentSlot.sessionPlanSlotId
          && latest.runner?.phase === 'working') latest.runnerSkipSlot();
      } },
    ], { cancelable: true });
  };

  const submitNiggle = (): void => {
    if (niggleRegion === null || niggleSeverity === null) return;
    // #184: during rest the report belongs to the next set, so the rest ends
    // first and the report is handled exactly as on the next set card.
    if (resting) readyNow();
    // A report that did not save keeps the form open and claims nothing.
    if (reportNiggle(niggleRegion, niggleSeverity) !== true) {
      setNiggleSavedNotice(false);
      return;
    }
    setSafetyOpen(false);
    const after = typeof useStore.getState === 'function' ? useStore.getState() : state;
    // A Stop-level report closes the session (#181): nothing is left to annotate.
    const afterHalted = after?.session === null
      || after?.runner?.phase === 'halted'
      || (after?.runner?.phase !== 'complete' && after?.lastTriage?.kind === 'matched' && after.lastTriage.directive.halt);
    setNiggleSavedNotice(!afterHalted);
    // #182: a report confirms it was saved before any sheet opens. The store
    // records the offer of alternatives; the sheet opens only once the
    // athlete has seen the confirmation.
    const offeredSlotId = afterHalted ? null : after?.runner?.substitutionOfferedForSessionPlanSlotId ?? null;
    const offeredMovementId = offeredSlotId === null
      ? undefined
      : (after?.sessionPlan ?? sessionPlan).find((planSlot) => planSlot.sessionPlanSlotId === offeredSlotId)?.movementId;
    if (offeredMovementId !== undefined) {
      Alert.alert('Report saved', 'Report saved with this session. Next, see the options for this exercise.', [
        { text: 'OK', onPress: () => {
          // The report is already saved: a failure to open the sheet is
          // recorded and shown, not thrown out of the alert callback. The
          // sheet can also stay closed without a throw (a support hold or an
          // unverifiable session context); that is shown the same way.
          const showCouldNotOpen = (): void => {
            Alert.alert(
              'Could not open options',
              'Your report is saved, but the options for this exercise could not be opened. You can skip this exercise on the session card.',
            );
          };
          try {
            if (openSubstitution(offeredMovementId) === false) showCouldNotOpen();
          } catch (error) {
            useStore.setState({ error: error instanceof Error ? error.message : String(error) });
            showCouldNotOpen();
          }
        } },
      ]);
    }
  };

  // #184: the discomfort form, its saved line and "Stop session" are on the
  // set card and on the rest card, with the same handlers. A report made
  // during rest is handled as one made on the next set card (submitNiggle
  // ends the rest first).
  const renderDiscomfortFormAndStop = (): React.JSX.Element => (
    <>
      {safetyOpen && (
        <View style={styles.safety}>
          <Text style={styles.safetyPrompt}>Where, and how strong is it?</Text>
          <View style={styles.joints}>
            {(JOINTS as readonly string[]).map((joint) => {
              const selectedJoint = niggleRegion === joint;
              return (
                <Chip
                  key={joint}
                  label={regionDisplayName(joint)}
                  selected={selectedJoint}
                  onPress={() => setNiggleRegion(joint)}
                  accessibilityLabel={joint.replace(/_/g, ' ')}
                  style={{ margin: theme.space[1] }}
                />
              );
            })}
          </View>
          <View style={styles.severity} testID="niggle-severity-row">
            {[4, 6, 8].map((severity) => {
              const selectedSeverity = niggleSeverity === severity;
              const label = severity === 4 ? 'Mild' : severity === 6 ? 'Moderate' : 'Stop';
              return (
                <Chip
                  key={severity}
                  label={label}
                  selected={selectedSeverity}
                  onPress={() => setNiggleSeverity(severity)}
                  accessibilityLabel={`${label} discomfort, ${severity} of 10`}
                  testID={`niggle-severity-${severity}`}
                  style={styles.severityChip}
                />
              );
            })}
          </View>
          {niggleSeverity !== null && niggleSeverity >= haltMin && (
            <Text style={styles.loadEvidence}>
              At this level the session stops for today.
            </Text>
          )}
          <View style={{ marginTop: theme.space[3] }}>
            <PrimaryButton
              label={niggleSeverity !== null && niggleSeverity >= haltMin ? 'Save report and stop session' : 'Save report'}
              onPress={submitNiggle}
              disabled={niggleRegion === null || niggleSeverity === null}
              accessibilityLabel={niggleSeverity !== null && niggleSeverity >= haltMin ? 'Save discomfort report and stop session' : 'Save discomfort report'}
            />
          </View>
        </View>
      )}
      {!safetyOpen && niggleSavedNotice && !halted && (
        <Text style={styles.loadEvidence}>Report saved with this session.</Text>
      )}

      {/* Stop Session outlined full-width SecondaryButton */}
      <View style={{ marginTop: theme.space[3] }}>
        <SecondaryButton
          label="Stop session"
          onPress={() => confirmStopSession(() => runnerHalt('manual'))}
          accessibilityLabel="Stop this session"
          fullWidth={true}
        />
      </View>
    </>
  );

  const setup = lines(currentMovement?.instructions, 4);
  const cues = lines(currentMovement?.cues, 3);
  const supportsBands = currentMovement?.supportedPrefixes?.includes('Banded') === true && bandLadder.length > 0;
  // #182 (walk A-11): "Next up" never points at a slot a report holds back;
  // it names the next slot that can be performed, in the runner's order.
  const heldByReport = (sessionPlanSlotId: number): boolean => {
    const planSlot = sessionPlan.find((candidate) => candidate.sessionPlanSlotId === sessionPlanSlotId);
    return planSlot !== undefined && availabilityMap.get(planSlot.movementId)?.reasons.includes('safety') === true;
  };
  const runnerNextRaw = runner === null ? null : nextRunnerWork(runner);
  const runnerNext = runner === null || runnerNextRaw === null || !heldByReport(runnerNextRaw.slot.sessionPlanSlotId)
    ? runnerNextRaw
    : (() => {
      const skippedIds = new Set(runner.skippedSessionPlanSlotIds);
      for (let offset = 1; offset <= runner.slots.length; offset += 1) {
        const index = (runner.slotIndex + offset) % runner.slots.length;
        const candidate = runner.slots[index];
        const done = runner.slotSetCounts[index] ?? 0;
        if (candidate === undefined || skippedIds.has(candidate.sessionPlanSlotId) || done >= candidate.sets) continue;
        if (heldByReport(candidate.sessionPlanSlotId)) continue;
        return { slot: candidate, setIndex: done + 1 };
      }
      return null;
    })();
  const upcomingSlot = runnerNext !== null
    ? sessionPlan.find((slot) => slot.sessionPlanSlotId === runnerNext.slot.sessionPlanSlotId) ?? null
    : runner !== null && runnerNextRaw !== null ? null
    : currentSlot === null ? firstIncomplete
      : sessionPlan.slice(Math.max(0, sessionPlan.findIndex((slot) => slot.sessionPlanSlotId === currentSlot.sessionPlanSlotId) + 1)).find((slot) => loggedCount(slot) < slot.plannedSets && !heldByReport(slot.sessionPlanSlotId)) ?? null;
  const upcomingText = runnerNext !== null && upcomingSlot !== null
    ? (() => {
        const upName = byId.get(upcomingSlot.movementId)?.name ?? 'Movement';
        const upBackOff = upcomingSlot.backOff !== undefined && upcomingSlot.backOff.sets > 0
          && runnerNext.setIndex >= 2 && runnerNext.setIndex <= 1 + upcomingSlot.backOff.sets
          ? `Back-off ${runnerNext.setIndex - 1} of ${upcomingSlot.backOff.sets} · `
          : '';
        return `${upName} · ${upBackOff}set ${runnerNext.setIndex} of ${runnerNext.slot.sets}`;
      })()
    : upcomingSlot !== null
      ? `${byId.get(upcomingSlot.movementId)?.name ?? 'Movement'} · ${targetText(upcomingSlot)}`
      : null;

  // Preparation comes before the first working set on every start path. While
  // the protocol has no outcome the main timeline is not offered at all — the
  // store refuses a set in that state anyway. A halted session falls through
  // to the halt card below (halting has already recorded preparation as stopped).
  const preparationOpen = preparation !== null && preparation.sessionId === session.sessionId
    && !isTerminalPreparationStatus(preparation.status);

  // Android walk (#213): the ramp sets read in kg when today's working load
  // for the ramped movement is known. It comes from the same resolver as the
  // set card, and only a load the app derived (from a 1RM or an override)
  // counts as known. Display only: the frozen protocol is not changed.
  const rampWorkingLoad = ((): { movementId: number; movementName: string; workingLoadKg: number } | null => {
    if (!preparationOpen || preparation === null || preparation.protocol === null) return null;
    if (typeof state.resolveSlotLoad !== 'function') return null;
    const rampMovementId = preparation.protocol.items.find((item) => item.stage === 'ramp')?.movementId ?? null;
    if (rampMovementId === null) return null;
    const rampSlot = sessionPlan.find((slot) => slot.movementId === rampMovementId);
    const rampMovement = byId.get(rampMovementId);
    if (rampSlot === undefined || rampMovement === undefined) return null;
    const rampTarget = targetFor(rampSlot);
    try {
      const selection = state.resolveSlotLoad({
        movementId: rampSlot.movementId,
        bodyweightMode: rampMovement.supportedPrefixes[0] === 'Bodyweight',
        targetReps: rampTarget.kind === 'reps' ? rampTarget.reps : null,
        targetRpe: rampSlot.targetRpe ?? 8,
        overrideLoadKg: rampSlot.overrideLoadKg,
        sessionPlanSlotId: rampSlot.sessionPlanSlotId,
      });
      const kg = selection.initialLoadKg;
      if (selection.source !== 'derived' || kg === null || !Number.isFinite(kg) || kg <= 0) return null;
      return { movementId: rampMovementId, movementName: rampMovement.name, workingLoadKg: kg };
    } catch {
      // The kilograms are a convenience; the percentages stay if they cannot be read.
      return null;
    }
  })();
  if (preparationOpen && preparation !== null && !halted) {
    return (
      <View style={styles.screen}>
        {renderFocusedBar('Warm-up', true)}
        <KeyboardAwareScrollView contentContainerStyle={styles.prepContent} showsVerticalScrollIndicator={false} accessibilityLabel="Session preparation">
          <View style={styles.prepHeader}>
            <Text style={styles.kicker}>{sessionKicker}</Text>
            {preparation.status === 'pending' && preparation.protocol !== null &&
              <Text style={styles.prepTitle} accessibilityRole="header">Before your first set</Text>}
            <Text style={styles.prepMeta}>
              {sessionPlan.length === 0
                ? 'No movements are planned yet.'
                : `${sessionPlan.length} exercise${sessionPlan.length === 1 ? '' : 's'} planned after preparation.`}
            </Text>
          </View>
          <PreparationPanel
            preparation={preparation}
            onBegin={beginPreparation}
            onRecordItem={recordPreparationItem}
            onFinish={finishPreparation}
            onStopSession={() => confirmStopSession(() => { runnerHalt('manual'); endSession(); })}
            rampWorkingLoad={rampWorkingLoad}
          />
        </KeyboardAwareScrollView>
      </View>
    );
  }

  // A swap after logged sets is one planned exercise (issue #144). Its chain counts once,
  // through the row that was not swapped on: only that row has no replacedBySessionPlanSlotId.
  const plannedExercises = sessionPlan.filter((slot) => slot.replacedBySessionPlanSlotId == null);
  const exercisesCompleteText = `${plannedExercises.filter((slot) => loggedCount(slot) >= slot.plannedSets).length} of ${plannedExercises.length} exercises complete${runner?.skippedSessionPlanSlotIds.length ? ` · ${runner.skippedSessionPlanSlotIds.length} skipped` : ''}`;

  const suggestedLoadKg: number | null = bandOnly
    ? null
    : backOffLoad !== null
      ? backOffLoad
      : loadSelection === null
        ? null
        : loadSelection.source === 'manual'
          ? (loadSelection.advisoryKg ?? null)
          : loadSelection.initialLoadKg;
  const parsedDraftLoad = bandOnly ? 0 : parseLoadDraft(loadText);
  const logButtonLabel = (() => {
    if (target?.kind === 'time') {
      const dur = secondsText(seconds);
      if (!bandOnly && parsedDraftLoad !== null && isOnLoadGrid(parsedDraftLoad) && !loadInvalid) {
        return `Log ${dur} at ${formatLoadKg(parsedDraftLoad)} kg`;
      }
      return `Log ${dur}`;
    }
    const repWord = reps === 1 ? 'rep' : 'reps';
    if (!bandOnly && parsedDraftLoad !== null && isOnLoadGrid(parsedDraftLoad) && !loadInvalid) {
      return `Log ${reps} ${repWord} at ${formatLoadKg(parsedDraftLoad)} kg`;
    }
    return `Log ${reps} ${repWord}`;
  })();

  // F-08: how many sets and for how long, drawn right under the chosen exercise
  // (the list can be longer than five screens). With nothing chosen the buttons
  // stay, disabled, at the end of the list.
  const neutralCandidateListed = neutralCandidateId !== null
    && (substitution?.neutralOptions ?? []).some((option) => option.movement_id === neutralCandidateId);
  const neutralConfirm = substitution === null ? null : (
    <View ref={neutralConfirmRef} testID="neutral-swap-confirm" collapsable={false}>
      {subTargetLogged > 0 && neutralCandidateId !== null && (
        <View style={{ marginTop: theme.space[3] }}>
          <Text style={styles.subBody}>
            {`${subTargetLogged} logged ${subTargetLogged === 1 ? 'set' : 'sets'} of ${subTargetMovementName} ${subTargetLogged === 1 ? 'is' : 'are'} kept.`}
          </Text>
          <View style={styles.rirChoicesRow}>
            {[1, 2, 3, 4, 5, 6].map((k) => {
              const effectiveSets = neutralSets ?? clamp((subTargetSlot?.plannedSets ?? 1) - subTargetLogged, 1, 6);
              return (
                <Chip
                  key={k}
                  label={String(k)}
                  selected={effectiveSets === k}
                  onPress={() => setNeutralSets(k)}
                  accessibilityLabel={k === 1 ? '1 replacement set' : `${k} replacement sets`}
                  style={styles.rirChip}
                />
              );
            })}
          </View>
        </View>
      )}
      <View style={{ marginTop: theme.space[3], gap: theme.space[2] }}>
        {/* D-10: both buttons wait for both choices; say so while they do. */}
        {(neutralReason === null || neutralCandidateId === null) && (
          <Text style={styles.subBody}>Choose a reason and an exercise first.</Text>
        )}
        <SecondaryButton
          label="For today only"
          accessibilityLabel="For today only"
          disabled={neutralReason === null || neutralCandidateId === null}
          onPress={() => {
            if (neutralReason === null || neutralCandidateId === null) return;
            const chosenSets = subTargetLogged > 0
              ? (neutralSets ?? clamp((subTargetSlot?.plannedSets ?? 1) - subTargetLogged, 1, 6))
              : undefined;
            applyNeutralSwap?.(substitution.targetId, neutralCandidateId, neutralReason, 'today_only', chosenSets);
          }}
        />
        <PrimaryButton
          label="For the rest of this block"
          accessibilityLabel="For the rest of this block"
          disabled={neutralReason === null || neutralCandidateId === null}
          onPress={() => {
            if (neutralReason === null || neutralCandidateId === null) return;
            const chosenSets = subTargetLogged > 0
              ? (neutralSets ?? clamp((subTargetSlot?.plannedSets ?? 1) - subTargetLogged, 1, 6))
              : undefined;
            applyNeutralSwap?.(substitution.targetId, neutralCandidateId, neutralReason, 'rest_of_block', chosenSets);
          }}
        />
      </View>
    </View>
  );

  return (
    <View style={styles.screen}>
      {/* Focused workout header pinned outside scroll: brand + Close returns to Today with draft intact */}
      {renderFocusedBar('pikeMethods', true)}
      <KeyboardAwareScrollView ref={timelineRef} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} accessibilityLabel="Current workout timeline">
        <View style={styles.header}>
          <Text style={styles.kicker}>{sessionKicker}</Text>
          <Text style={styles.headerTitle}>{halted ? (runner?.haltReason === 'manual' ? 'Session paused' : 'Session stopped') : complete ? 'Session complete' : 'Your next step'}</Text>
          {!halted && (!complete || Boolean(runner?.skippedSessionPlanSlotIds.length)) && (
            <Text style={styles.headerMeta}>
              {sessionPlan.length === 0 ? 'No movements are planned yet.' : exercisesCompleteText}
            </Text>
          )}
          {/* #186: name the report shaping today and the change it applied. */}
          {!halted && state.prescription?.report != null && state.prescription.forDate === session.date && (
            <Text style={styles.headerMeta} testID="session-report-line">
              {operativeReportLine(state.prescription.report)}
            </Text>
          )}
          {preparation !== null && preparation.sessionId === session.sessionId && (
            <Text style={styles.headerMeta} testID="session-preparation-status">
              {`Preparation: ${PREPARATION_STATUS_LABEL[preparation.status].toLowerCase()}`}
            </Text>
          )}
        </View>

        {halted && (
          <View style={styles.haltCard} accessibilityRole="alert">
            <Text style={styles.haltTitle}>Stop training for today.</Text>
            <Text style={styles.haltBody}>
              {formatRunnerHaltReason(runner?.haltReason)}
            </Text>
            {(triageHalted || runner?.haltReason === 'safety') && (
              <HaltNextText style={styles.haltBody} />
            )}
            <View style={{ marginTop: theme.space[4], alignSelf: 'stretch' }}>
              <SecondaryButton
                label="Finish session"
                onPress={() => { if (runnerPhase !== 'halted') runnerHalt('safety'); endSession(); }}
                accessibilityLabel="Finish the halted session"
                fullWidth={true}
              />
            </View>
          </View>
        )}

        {complete && (
          <View style={styles.completeCard} accessibilityRole="summary">
            <Text style={styles.completeTitle}>{runner?.skippedSessionPlanSlotIds.length ? 'No exercises remain.' : 'All planned work is logged.'}</Text>
            {chestAdvice ?? <Text style={styles.completeBody}>{runner?.skippedSessionPlanSlotIds.length ? 'Finish this session when you are ready.' : 'Take the win. There is nothing else you need to decide here.'}</Text>}
            {Boolean(runner?.skippedSessionPlanSlotIds.length) && (
              <View testID="session-complete-skipped">
                {sessionPlan
                  .filter((slot) => runner?.skippedSessionPlanSlotIds.includes(slot.sessionPlanSlotId))
                  .map((slot) => {
                    const text = skippedExerciseText({
                      name: byId.get(plannedMovementId(slot))?.name ?? 'Movement',
                      plannedSets: slot.plannedSets,
                      loggedSets: loggedCount(slot),
                      loggedAs: loggedAsNames(slot),
                    });
                    return (
                      <Text key={slot.sessionPlanSlotId} style={styles.completeRowMeta}>
                        {text}
                      </Text>
                    );
                  })}
              </View>
            )}
            <CompletedMetrics sets={session.sets} bandLadder={bandLadder} movementsById={byId} onEdit={editSet} />
            <PrimaryButton
              label="Finish session"
              onPress={endSession}
              accessibilityLabel="Finish completed session"
              style={{ marginTop: theme.space[4] }}
            />
          </View>
        )}

        {!halted && !complete && sessionPlan.length === 0 && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No exercise is queued.</Text>
            <Text style={styles.emptyBody}>Finish this session, then build your plan on the PLAN tab.</Text>
            <SecondaryButton
              label="Finish session"
              onPress={endSession}
              accessibilityLabel="Finish empty session"
              style={{ marginTop: theme.space[4] }}
            />
          </View>
        )}

        {!halted && !complete && sessionPlan.length > 0 && (
          <View
            style={styles.timeline}
            testID="session-timeline"
          >
            {sessionPlan.map((slot) => {
              const movement = byId.get(slot.movementId);
              const fallbackVideoUrl = resolveSafeFallbackVideoUrl(movement?.media?.fallbackUrl);
              const logged = loggedCount(slot);
              const isReplaced = slot.replacedBySessionPlanSlotId != null;
              const replacedBySlot = isReplaced
                ? sessionPlan.find((candidate) => candidate.sessionPlanSlotId === slot.replacedBySessionPlanSlotId) ?? null
                : null;
              const finished = isReplaced || logged >= slot.plannedSets;
              // Cross-movement rest still belongs to the just-finished slot.
              // Keep it active so the rest controls remain reachable.
              const active = !isReplaced && currentSlot?.sessionPlanSlotId === slot.sessionPlanSlotId && (!finished || resting);
              const skipped = !isReplaced && (runner?.skippedSessionPlanSlotIds.includes(slot.sessionPlanSlotId) ?? false);
              const selectable = mode === 'self_directed' && !isReplaced && !finished && !active && !resting && !skipped;

              if (isReplaced) {
                const completedSets = session?.sets.filter((set) => sameSlot(set, slot)) ?? [];
                const name = movement?.name ?? 'Movement';
                const replacementName = (replacedBySlot !== null ? byId.get(replacedBySlot.movementId)?.name : undefined) ?? 'Movement';
                // 075 (issue #144): with the original count recorded the row reads "1 of 2 sets,
                // then swapped to <movement>". Without it (older records) it keeps the earlier wording.
                const originalSets = slot.originalPlannedSets ?? null;
                const swappedMeta = originalSets !== null
                  ? `${logged} of ${originalSets} sets, then swapped to ${replacementName}`
                  : `Swapped for ${replacementName} · ${logged} ${logged === 1 ? 'set' : 'sets'} logged`;
                const swappedLabel = originalSets !== null
                  ? `${name}, ${logged} of ${originalSets} sets, then swapped to ${replacementName}`
                  : `Swapped for ${replacementName} · ${name} · ${logged} ${logged === 1 ? 'set' : 'sets'} logged`;

                return (
                  <View
                    key={slot.sessionPlanSlotId}
                    style={[styles.timelineRow, styles.replacedRow]}
                   
                    accessibilityRole="text"
                    accessibilityLabel={swappedLabel}
                    accessibilityState={{ disabled: true }}
                  >
                    <View style={styles.rail}>
                      <View style={[styles.dot, styles.dotComplete]}>
                        <Text style={styles.check}>✓</Text>
                      </View>
                    </View>
                    <View style={styles.completeRow}>
                      <Text style={styles.completeRowName} numberOfLines={1}>{name}</Text>
                      <Text style={styles.completeRowMeta}>{swappedMeta}</Text>
                      <CompletedMetrics sets={completedSets} bandLadder={bandLadder} movementsById={byId} onEdit={editSet} />
                    </View>
                  </View>
                );
              }

              if (finished && !active) {
                const completedSets = session?.sets.filter((set) => sameSlot(set, slot)) ?? [];
                const latestCompleted = completedSets[0];
                const bandLabel = latestCompleted?.bandLevel === null || latestCompleted?.bandLevel === undefined
                  ? null
                  : bandLadder.find((band) => band.level === latestCompleted.bandLevel)?.label ?? `band ${latestCompleted.bandLevel}`;
                const metricSummary = latestCompleted?.timeS !== null && latestCompleted?.timeS !== undefined
                  ? ` · ${secondsText(latestCompleted.timeS)} logged`
                  : bandLabel === null ? '' : ` · ${bandLabel}`;
                const asNames = loggedAsNames(slot, slot.movementId);
                const includesSuffix = asNames.length > 0 ? ` · includes ${asNames.join(', ')}` : '';

                return (
                  <View key={slot.sessionPlanSlotId} style={styles.timelineRow}>
                    <View style={styles.rail}>
                      <View style={[styles.dot, styles.dotComplete]}>
                        <Text style={styles.check}>✓</Text>
                      </View>
                    </View>
                    <View style={styles.completeRow}>
                      <Text style={styles.completeRowName} numberOfLines={1}>{movement?.name ?? 'Movement'}</Text>
                      <Text style={styles.completeRowMeta}>{logged} {logged === 1 ? 'set' : 'sets'} complete{metricSummary}{includesSuffix}</Text>
                      <CompletedMetrics sets={completedSets} bandLadder={bandLadder} movementsById={byId} onEdit={editSet} />
                    </View>
                  </View>
                );
              }

              if (skipped && !active) {
                const skippedSets = session?.sets.filter((set) => sameSlot(set, slot)) ?? [];
                const name = byId.get(plannedMovementId(slot))?.name ?? 'Movement';
                const asNames = loggedAsNames(slot);
                const loggedSuffix = asNames.length > 0 ? ` as ${asNames.join(', ')}` : '';
                const skippedMeta = logged > 0
                  ? `Skipped · ${setsOfPlanned(logged, slot.plannedSets)} logged${loggedSuffix}`
                  : 'Skipped · no sets logged';
                const skippedLabel = logged > 0
                  ? `${name}, skipped, ${setsOfPlanned(logged, slot.plannedSets)} logged${loggedSuffix}`
                  : `${name}, skipped, no sets logged`;

                return (
                  <View key={slot.sessionPlanSlotId} style={styles.timelineRow}>
                    <View style={styles.rail}>
                      <View style={[styles.dot, styles.dotSkipped]}>
                        <Text style={styles.skipMark}>–</Text>
                      </View>
                    </View>
                    <View style={styles.completeRow}>
                      <Text
                        style={styles.completeRowName}
                        numberOfLines={1}
                        accessibilityRole="text"
                        accessibilityLabel={skippedLabel}
                      >
                        {name}
                      </Text>
                      <Text style={styles.completeRowMeta}>{skippedMeta}</Text>
                      {logged > 0 && (
                        <CompletedMetrics sets={skippedSets} bandLadder={bandLadder} movementsById={byId} onEdit={editSet} />
                      )}
                    </View>
                  </View>
                );
              }

              if (!active) {
                return (
                  <View key={slot.sessionPlanSlotId} style={styles.timelineRow}>
                    <View style={styles.rail}>
                      <View style={styles.dot} />
                    </View>
                    <Pressable
                      disabled={!selectable}
                      onPress={() => chooseSlot(slot)}
                      accessibilityRole={selectable ? 'button' : 'text'}
                      accessibilityState={{ disabled: !selectable }}
                      accessibilityLabel={selectable ? `Choose ${movement?.name ?? 'movement'} as the current exercise` : `${movement?.name ?? 'Movement'}, upcoming, ${targetText(slot)}`}
                      style={({ pressed }) => [styles.upcomingRow, selectable && styles.upcomingSelectable, pressed && selectable && styles.pressed]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.upcomingName}>{movement?.name ?? 'Movement'}</Text>
                        <Text style={styles.upcomingMeta}>{targetText(slot)}</Text>
                      </View>
                      {selectable && <Text style={styles.choose}>Choose</Text>}
                    </Pressable>
                  </View>
                );
              }

              // Active slot — full-width card recovers the left timeline gutter for numeric clarity
              const setOrdinal = Math.min(slot.plannedSets, currentLogged + 1);
              const setPhaseText = inBackOffPhase && currentSlot?.backOff
                ? `Back-off ${currentLogged} of ${currentSlot.backOff.sets} · Aim for ${activeTargetReps ?? currentSlot.backOff.reps} ${(activeTargetReps ?? currentSlot.backOff.reps) === 1 ? 'rep' : 'reps'}`
                : target?.kind === 'time'
                  ? `Aim for ${secondsText(target.seconds)}`
                  : activeTargetReps !== null
                    ? `Aim for ${activeTargetReps} ${activeTargetReps === 1 ? 'rep' : 'reps'}`
                    : null;
              return (
                <View
                  key={slot.sessionPlanSlotId}
                  style={styles.activeTimelineRow}
                  testID="session-current-row"
                  ref={currentRowRef}
                >
                  <View style={styles.currentCard}>
                    {resting && (
                      <Text style={styles.restReceiptHeader} testID="session-rest-receipt-header">Set logged</Text>
                    )}
                    {correctableSet !== null && (
                      <CorrectLastSet key={correctableSet.set_id} set={correctableSet} bandOnly={bandOnly} onSave={editSet} />
                    )}
                    {resting ? (
                      <View style={{ alignItems: 'center', gap: theme.space[3] }}>
                        {/* Walk 2 (W2-12): the exercise just worked stays named during
                            its rest; it vanished from the timeline until Ready now. */}
                        <View style={{ alignSelf: 'stretch' }} testID="session-rest-exercise">
                          <Text style={styles.completeRowName} numberOfLines={1}>{movement?.name ?? 'Movement'}</Text>
                          <Text style={styles.completeRowMeta}>
                            {finished
                              ? `${logged} ${logged === 1 ? 'set' : 'sets'} complete`
                              : `${setsOfPlanned(logged, slot.plannedSets)} done`}
                          </Text>
                        </View>
                        {/* Draining chalk bar RestTimerCard */}
                        <RestTimerCard
                          totalSeconds={rest.seconds}
                          elapsedSeconds={rest.seconds - restRemaining}
                          startedAtMs={rest.startedAtMs}
                          onComplete={completeRest}
                          style={{ alignSelf: 'stretch' }}
                        />
                        {upcomingText !== null && <Text style={styles.nextUp}>Next up: {upcomingText}</Text>}
                        {runnerResting && manualPins.restControls ? (
                          <View style={styles.pinnedRestCard} testID="session-pinned-rest-controls">
                            <Text style={styles.pinnedCaption}>Rest controls pinned. Your rest duration stays the same.</Text>
                            <View style={styles.restQuickRow} testID="session-rest-quick-row">
                              <SecondaryButton
                                label="−30s"
                                onPress={() => setRunnerRestOverride(clamp(rest.seconds - 30, 45, 300))}
                                accessibilityLabel="Subtract 30 seconds from rest"
                                testID="session-rest-sub-30"
                                style={styles.restQuickBtn}
                              />
                              <SecondaryButton
                                label="−15s"
                                onPress={() => setRunnerRestOverride(clamp(rest.seconds - 15, 45, 300))}
                                accessibilityLabel="Subtract 15 seconds from rest"
                                testID="session-rest-sub-15"
                                style={styles.restQuickBtn}
                              />
                              <SecondaryButton
                                label="+15s"
                                onPress={() => setRunnerRestOverride(clamp(rest.seconds + 15, 45, 300))}
                                accessibilityLabel="Add 15 seconds to rest"
                                testID="session-rest-add-15"
                                style={styles.restQuickBtn}
                              />
                              <SecondaryButton
                                label="+30s"
                                onPress={() => setRunnerRestOverride(clamp(rest.seconds + 30, 45, 300))}
                                accessibilityLabel="Add 30 seconds to rest"
                                testID="session-rest-add-30"
                                style={styles.restQuickBtn}
                              />
                            </View>
                          </View>
                        ) : runnerResting && (
                          <View style={styles.restQuickRow} testID="session-rest-quick-row">
                            <SecondaryButton
                              label="−15 seconds"
                              onPress={() => setRunnerRestOverride(clamp(rest.seconds - 15, 45, 300))}
                              accessibilityLabel="Subtract 15 seconds from rest"
                              testID="session-rest-sub-15"
                              style={styles.restQuickBtn}
                            />
                            <SecondaryButton
                              label="+15 seconds"
                              onPress={() => setRunnerRestOverride(clamp(rest.seconds + 15, 45, 300))}
                              accessibilityLabel="Add 15 seconds to rest"
                              testID="session-rest-add-15"
                              style={styles.restQuickBtn}
                            />
                          </View>
                        )}
                        <PrimaryButton
                          label="Ready now"
                          onPress={readyNow}
                          accessibilityLabel="Ready now, skip the rest timer"
                          style={{ alignSelf: 'stretch' }}
                        />
                        {runnerResting ? (
                          // The target follows the last set's effort (restSecondsFor);
                          // say so, or the number reads as a setting that changed by
                          // itself (Android walk 2026-11-03, ux-8). Compact folds the
                          // explanation; the rest value and stepper stay visible.
                          <CompactDescription
                            label="Rest between sets"
                            heading={(
                              <Text style={styles.nextUp} testID="session-rest-between">
                                {`Rest between sets: ${minutesSeconds(rest.seconds)}`}
                              </Text>
                            )}
                            style={{ alignSelf: 'stretch' }}
                          >
                            <Text style={styles.nextUp}>
                              Rest uses your effort rating, or the planned effort if you leave it blank. Harder sets get longer rests; a bodyweight set gets 60 to 90 seconds. Your changes apply for this session.
                            </Text>
                          </CompactDescription>
                        ) : (
                          <Text style={styles.nextUp} testID="session-rest-between">
                            {`Rest between sets: ${minutesSeconds(rest.seconds)}`}
                          </Text>
                        )}
                        {runnerResting && (
                          <>
                            <Stepper
                              testID="session-rest-stepper"
                              label="Change rest (min:sec)"
                              value={minutesSeconds(rest.seconds)}
                              onDecrement={() => setRunnerRestOverride(clamp(rest.seconds - 15, 45, 300))}
                              onIncrement={() => setRunnerRestOverride(clamp(rest.seconds + 15, 45, 300))}
                              repeatOnHold={true}
                              style={styles.sessionStepper}
                            />
                          </>
                        )}
                        {/* #184: the safety controls are reachable during rest too. */}
                        <View style={{ alignSelf: 'stretch' }} testID="session-rest-safety">
                          <SecondaryButton
                            label="Report discomfort"
                            onPress={() => {
                              setSafetyOpen((value) => !value);
                              setNiggleSavedNotice(false);
                            }}
                            accessibilityLabel="Report discomfort"
                            fullWidth={true}
                          />
                          {renderDiscomfortFormAndStop()}
                        </View>
                      </View>
                    ) : (
                      <View style={{ gap: theme.space[3] }}>
                        <View style={styles.setProgressHeader}>
                          <Text style={styles.currentLabel}>{`Set ${setOrdinal} of ${slot.plannedSets}`}</Text>
                          <View style={styles.setProgressPills} testID="session-set-progress" accessibilityElementsHidden>
                            {Array.from({ length: slot.plannedSets }, (_, idx) => {
                              const pillNum = idx + 1;
                              const donePill = pillNum < setOrdinal;
                              const curPill = pillNum === setOrdinal;
                              return (
                                <View
                                  key={pillNum}
                                  style={[
                                    styles.setPill,
                                    donePill && styles.setPillDone,
                                    curPill && styles.setPillCurrent,
                                  ]}
                                />
                              );
                            })}
                          </View>
                        </View>
                        <Text style={styles.movementName}>{movement?.name ?? 'Movement'}</Text>
                        {setPhaseText !== null && (
                          <Text style={styles.setPhaseLine} testID="session-set-phase">
                            {setPhaseText}
                          </Text>
                        )}
                        <Text style={styles.targetLine} testID="session-target-line">
                          Target {targetText(slot)}{targetEffortText(slot, inBackOffPhase ? activeTargetRpe : slot.targetRpe)}
                        </Text>
                        {manualPins.formCues && (
                          <View style={styles.pinnedCueCard} testID="session-pinned-form-cues">
                            <Text style={styles.pinnedEyebrow}>FORM CUES</Text>
                            {cues.length > 0 ? (
                              cues.map((line, index) => (
                                <Text key={`pinned-cue-${index}`} style={styles.cueLine}>{line}</Text>
                              ))
                            ) : (
                              <Text style={styles.missing}>Curated coaching for this movement is still being reviewed.</Text>
                            )}
                          </View>
                        )}
                        {/* #182: no "pick a weight" on a slot a report holds back. */}
                        {!heldByReport(slot.sessionPlanSlotId) && (
                          <View style={styles.loadSourceGroup}>
                            {manualPins.loadHistory && !bandOnly && target?.kind !== 'time' && (() => {
                              const dated = lastLoggedSetDetails[slot.movementId];
                              const fallbackLoad = state.lastLoggedLoads?.[slot.movementId];
                              const prefixes = currentMovement?.supportedPrefixes ?? [];
                              const hasAmbiguousDumbbellBasis = prefixes.includes('DB') && prefixes.length > 1;
                              const unambiguousPerDumbbell = prefixes.length === 1 && prefixes[0] === 'DB';
                              if (dated !== undefined) {
                                if (dated.timeS != null) return null;
                                const historicalPerDumbbell = dated.perDumbbell !== undefined
                                  ? dated.perDumbbell
                                  : (hasAmbiguousDumbbellBasis ? null : unambiguousPerDumbbell);
                                if (historicalPerDumbbell === null) return null;
                                const unitSuffix = historicalPerDumbbell ? ' per dumbbell' : '';
                                return (
                                  <Text style={styles.pinnedHistoryText} testID="session-pinned-load-history">
                                    {`Last set: ${dated.reps} ${dated.reps === 1 ? 'rep' : 'reps'} at ${formatLoadKg(dated.loadKg)} kg${unitSuffix} · ${formatAthleteDate(dated.date)}`}
                                  </Text>
                                );
                              }
                              if (fallbackLoad !== undefined && Number.isFinite(fallbackLoad)) {
                                if (hasAmbiguousDumbbellBasis) return null;
                                const unitSuffix = unambiguousPerDumbbell ? ' per dumbbell' : '';
                                return (
                                  <Text style={styles.pinnedHistoryText} testID="session-pinned-load-history">
                                    {`Last logged load: ${formatLoadKg(fallbackLoad)} kg${unitSuffix}`}
                                  </Text>
                                );
                              }
                              return (
                                <Text style={styles.pinnedHistoryText} testID="session-pinned-load-history">
                                  No earlier logged set for this movement yet.
                                </Text>
                              );
                            })()}
                            {suggestedLoadKg !== null && Number.isFinite(suggestedLoadKg) && suggestedLoadKg > 0 && (
                              <Pressable
                                onPress={() => setWhyLoadOpen((prev) => !prev)}
                                accessibilityRole="button"
                                accessibilityState={{ expanded: whyLoadOpen }}
                                accessibilityLabel={`Why ${formatLoadKg(suggestedLoadKg)} kilograms?`}
                                testID="session-why-load"
                                style={({ pressed }) => [styles.whyLoadBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.whyLoadText}>{`Why ${formatLoadKg(suggestedLoadKg)} kg?`}</Text>
                              </Pressable>
                            )}
                            <Text
                              style={[styles.loadEvidence, whyLoadOpen && styles.loadEvidenceHighlighted]}
                              testID="session-load-source-line"
                              accessibilityLabel={bandOnly ? loadEvidence : `Load source. ${loadEvidence}`}
                            >
                              {loadEvidence}
                            </Text>
                          </View>
                        )}
                        {loadInvalid && (
                          <Text
                            style={styles.loadEvidence}
                            testID="session-load-validation"
                            accessibilityRole="alert"
                            accessibilityLabel="Load validation. Enter a load from 0 to 500 in 0.25 kg steps."
                          >
                            Enter a load from 0 to 500 in 0.25 kg steps.
                          </Text>
                        )}
                        {currentSlotBlockedReason !== null && (
                          <Text
                            style={styles.loadEvidence}
                            testID="session-slot-blocked"
                            accessibilityRole="alert"
                            accessibilityLabel={`This movement cannot be performed right now. ${currentSlotBlockedReason}`}
                          >
                            {currentSlotBlockedReason}
                          </Text>
                        )}

                        {/* Steppers using the shared primitive */}
                        <View testID="current-set-steppers" style={styles.stepperStack}>
                          <Stepper
                            testID="current-reps-stepper"
                            repeatOnHold={target?.kind === 'time'}
                            label={target?.kind === 'time' ? 'Seconds' : 'Actual reps'}
                            value={String(target?.kind === 'time' ? seconds : reps)}
                            onDecrement={() => target?.kind === 'time' ? setSeconds((n) => clamp(n - 5, 5, 3600)) : setReps((n) => clamp(n - 1, 1, 50))}
                            onIncrement={() => target?.kind === 'time' ? setSeconds((n) => clamp(n + 5, 5, 3600)) : setReps((n) => clamp(n + 1, 1, 50))}
                            style={styles.sessionStepper}
                          />
                          {target?.kind !== 'time' && (
                            <Text style={styles.effortCue} testID="actual-reps-cue">
                              Target: {activeTargetReps ?? '—'} reps. Log the reps you actually completed.
                            </Text>
                          )}
                          {/* #182: a slot a report holds back asks for no load. */}
                          {!bandOnly && !heldByReport(slot.sessionPlanSlotId) && (
                          <View style={styles.loadField}>
                            <Text style={styles.loadFieldLabel} testID="session-load-label">{loadLabel.toUpperCase()}</Text>
                            <TextInput
                              disableFullscreenUI
                              testID="session-load-input"
                              style={styles.loadInput}
                              value={loadText}
                              onChangeText={(t) => {
                                editLoadText(t);
                                const parsed = parseLoadDraft(t);
                                setLoadInvalid(t.trim() !== '' && (parsed === null || !isOnLoadGrid(parsed)));
                              }}
                              keyboardType="numeric"
                              placeholder="—"
                              placeholderTextColor={theme.color.textLow}
                              maxLength={6}
                              accessibilityLabel={
                                loadSelection === null
                                  ? `${loadLabel} entry`
                                  : `${bodyweightMode ? 'Added load in kilograms, zero means bodyweight only' : dumbbellMode ? 'Load in kilograms per dumbbell' : 'Load in kilograms'}. ${loadEvidence}`
                              }
                            />
                            <View style={styles.loadFieldRow}>
                              <Pressable
                                testID="session-load-decrease"
                                onPress={() => {
                                  const current = parseLoadDraft(loadText);
                                  if (current === null) return;
                                  editLoadText(formatLoadKg(clamp(current - 2.5, 0, 500)));
                                  setLoadInvalid(false);
                                }}
                                disabled={!isLoadDraftLoggable(loadText)}
                                accessibilityRole="button"
                                accessibilityLabel="Decrease load by 2.5 kilograms"
                                accessibilityState={{ disabled: !isLoadDraftLoggable(loadText) }}
                                style={({ pressed }) => [
                                  styles.loadAdjust,
                                  pressed && styles.loadAdjustPressed,
                                  !isLoadDraftLoggable(loadText) && styles.loadAdjustDisabled,
                                ]}
                              >
                                <Text style={styles.loadAdjustText}>−</Text>
                              </Pressable>
                              <Pressable
                                testID="session-load-increase"
                                onPress={() => {
                                  const current = parseLoadDraft(loadText);
                                  if (current === null) return;
                                  editLoadText(formatLoadKg(clamp(current + 2.5, 0, 500)));
                                  setLoadInvalid(false);
                                }}
                                disabled={!isLoadDraftLoggable(loadText)}
                                accessibilityRole="button"
                                accessibilityLabel="Increase load by 2.5 kilograms"
                                accessibilityState={{ disabled: !isLoadDraftLoggable(loadText) }}
                                style={({ pressed }) => [
                                  styles.loadAdjust,
                                  pressed && styles.loadAdjustPressed,
                                  !isLoadDraftLoggable(loadText) && styles.loadAdjustDisabled,
                                ]}
                              >
                                <Text style={styles.loadAdjustText}>+</Text>
                              </Pressable>
                            </View>
                          </View>
                          )}

                          {/* Primary Unanchored RIR Question for rep-based work */}
                          {target?.kind !== 'time' && (
                            <View style={styles.rirContainer} testID="rir-question-container">
                              <View style={styles.rirHeaderRow}>
                                <Text style={styles.rirQuestion}>
                                  How many more clean reps could you have completed?
                                </Text>
                                <InfoTip term="RIR" />
                              </View>
                              <View style={styles.rirChoicesRow}>
                                {RIR_OPTIONS.map((opt) => {
                                  const isSelected = selectedChoice === opt.choice;
                                  const accLabel = opt.choice === 'Not sure'
                                    ? 'Not sure'
                                    : opt.choice === '1'
                                      ? '1 clean rep left'
                                      : `${opt.choice} clean reps left`;
                                  return (
                                    <Chip
                                      key={opt.choice}
                                      label={opt.label}
                                      selected={isSelected}
                                      onPress={() => {
                                        if (isSelected) {
                                          setSelectedChoice(null);
                                        } else {
                                          setSelectedChoice(opt.choice);
                                          setDirectRpe(null);
                                        }
                                      }}
                                      accessibilityLabel={accLabel}
                                      style={styles.rirChip}
                                    />
                                  );
                                })}
                              </View>
                            </View>
                          )}

                          {/* Derived Actual RPE Display (only after an athlete selection) */}
                          {safeRpe !== null && (
                            <View style={styles.derivedRpeContainer} testID="derived-rpe-display">
                              <Text style={styles.derivedRpeLabel}>
                                Reported effort {safeRpe.toFixed(1)}
                              </Text>
                            </View>
                          )}

                          {/* Optional Unanchored Direct Numeric RPE Entry */}
                          <View style={styles.directEntrySection}>
                            <Pressable
                              onPress={() => setDirectEntryOpen((prev) => !prev)}
                              accessibilityRole="button"
                              accessibilityLabel={directEntryOpen ? 'Hide direct Effort entry' : 'Enter Effort directly'}
                              style={styles.directToggle}
                            >
                              <Text style={styles.directToggleText}>
                                {directEntryOpen ? 'Hide direct Effort' : 'Enter Effort directly'}
                              </Text>
                            </Pressable>

                            {directEntryOpen && (
                              <View style={styles.directEntryBlock} testID="direct-rpe-block">
                                <Stepper
                                  testID="current-rpe-stepper"
                                  label="Effort"
                                  tip="RPE"
                                  value={directRpe !== null ? directRpe.toFixed(1) : '—'}
                                  onDecrement={() => {
                                    const base = directRpe ?? 8.0;
                                    const next = clamp(base - 0.5, 5, 10);
                                    setDirectRpe(next);
                                    setSelectedChoice(null);
                                  }}
                                  onIncrement={() => {
                                    const base = directRpe ?? 8.0;
                                    const next = clamp(base + 0.5, 5, 10);
                                    setDirectRpe(next);
                                    setSelectedChoice(null);
                                  }}
                                  style={styles.sessionStepper}
                                />
                                <View style={styles.directChipsRow}>
                                  {[5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0, 8.5, 9.0, 9.5, 10.0].map((val) => (
                                    <Chip
                                      key={val}
                                      label={val.toFixed(1)}
                                      selected={directRpe === val}
                                      onPress={() => {
                                        if (directRpe === val) {
                                          setDirectRpe(null);
                                        } else {
                                          setDirectRpe(val);
                                          setSelectedChoice(null);
                                        }
                                      }}
                                      accessibilityLabel={`Effort ${val.toFixed(1)}`}
                                      style={styles.halfStepChip}
                                    />
                                  ))}
                                </View>
                              </View>
                            )}
                          </View>

                          <CompactDescription label="Effort guide">
                            <Text style={styles.effortCue} testID="effort-scale-explanation">
                              How hard did that feel? The full effort scale runs from 1 (very easy) to 10 (your hardest effort). Direct working-set entry runs from 5 to 10.
                            </Text>
                            <Text style={styles.effortCue} testID="rpe-cue">
                              {safeRpe !== null
                                ? (effortCue(safeRpe) ?? 'Effort is optional evidence — leave it untouched to skip.')
                                : 'Effort is optional evidence — leave it untouched to skip.'}
                            </Text>
                            <Text style={styles.effortCue}>{EFFORT_BREATHING_NOTE}</Text>
                          </CompactDescription>
                          {ceilingNote !== null && (
                            <Text style={styles.effortCue} testID="effort-above-ceiling-note" accessibilityLiveRegion="polite">
                              {ceilingNote}
                            </Text>
                          )}
                          <Text style={styles.effortStop} testID="effort-stop-guidance">{EFFORT_STOP_GUIDANCE}</Text>
                          {/* With no rating, the cue above already says effort is
                              optional; a second line said it again (ux-8). */}
                          {safeRpe !== null && (
                            <Text style={styles.rpeEvidence}>This effort rating will be saved with the set.</Text>
                          )}
                        </View>

                        {supportsBands && (
                          <View style={styles.bandBlock}>
                            <Text style={styles.bandLabel}>Band</Text>
                            <View style={styles.bandChoices}>
                              {bandLadder.map((band) => {
                                const selectedBand = bandLevel === band.level;
                                return (
                                  <Chip
                                    key={band.level}
                                    label={band.label}
                                    selected={selectedBand}
                                    onPress={() => setBandLevel(selectedBand ? null : band.level)}
                                    accessibilityLabel={`Band ${band.label}`}
                                    style={{ margin: theme.space[1] }}
                                  />
                                );
                              })}
                            </View>
                          </View>
                        )}

                        {/* 72pt Primary Action Log Set Button — repeats live actuals while keeping exact a11y label */}
                        <PrimaryButton
                          label={logButtonLabel}
                          onPress={logCurrent}
                          size="log"
                          disabled={!loadLoggable || !currentSlotExecutable}
                          accessibilityLabel={!currentSlotExecutable
                            ? `Log set ${setOrdinal} for ${movement?.name ?? 'movement'}, unavailable — ${currentSlotBlockedReason}`
                            : loadLoggable
                              ? `Log set ${setOrdinal} for ${movement?.name ?? 'movement'}`
                              : `Log set ${setOrdinal} for ${movement?.name ?? 'movement'}, unavailable — enter a load first`}
                        />
                        {!loadInvalid && !loadLoggable && !heldByReport(slot.sessionPlanSlotId) && (
                          <Text style={styles.loadEvidence} testID="session-load-hint">Enter a load to log this set.</Text>
                        )}

                        {runner?.phase === 'working' && <QuietAction label="Skip this exercise" onPress={confirmSkipExercise} />}

                        {/* Shared Disclosure Primitive */}
                        <Disclosure
                          label="How & why"
                          open={detailsOpen}
                          onOpenChange={setDetailsOpen}
                          accessibilityLabel={detailsOpen ? "How and why, expanded" : "How and why, collapsed"}
                        >
                          <View style={{ gap: theme.space[3] }}>
                            {movement != null && <MovementPreview movement={movement} compact />}
                            {movement?.coachingIntent != null && <Text style={styles.intent}>{movement.coachingIntent}</Text>}
                            {setup.length > 0 && (
                              <View style={styles.copyGroup}>
                                <Text style={styles.copyHeading}>SET UP</Text>
                                {setup.map((line, index) => <Text key={`setup-${index}`} style={styles.copyLine}>{index + 1}. {line}</Text>)}
                              </View>
                            )}
                            {cues.length > 0 && (
                              <View style={styles.copyGroup}>
                                <Text style={styles.copyHeading}>CUES</Text>
                                {cues.map((line, index) => <Text key={`cue-${index}`} style={styles.cueLine}>• {line}</Text>)}
                              </View>
                            )}
                            {setup.length === 0 && cues.length === 0 && movement?.coachingIntent == null && (
                              <Text style={styles.missing}>Curated coaching for this movement is still being reviewed.</Text>
                            )}
                            {fallbackVideoUrl !== null && (
                              <View style={{ marginTop: theme.space[2] }}>
                                <SecondaryButton
                                  label="Open form video"
                                  onPress={() => { void Linking.openURL(fallbackVideoUrl); }}
                                  accessibilityLabel={`Open video for ${movement?.name ?? 'movement'} in your browser`}
                                  style={{ alignSelf: 'stretch' }}
                                />
                              </View>
                            )}
                          </View>
                        </Disclosure>

                        {/* 56pt quick swap / discomfort trigger rows */}
                        <View testID="workout-quick-row" style={[styles.quickRow, stackQuickRow && styles.quickRowStacked]}>
                          <SecondaryButton
                            label="Swap exercise"
                            onPress={() => {
                              if (currentMovement === null) return;
                              openNeutralSwap?.(currentMovement.movement_id);
                            }}
                            accessibilityLabel={`Swap exercise: ${movement?.name ?? 'this movement'}`}
                            fullWidth={stackQuickRow}
                            style={stackQuickRow ? undefined : styles.quickAction}
                          />
                          <SecondaryButton
                            label="Report discomfort"
                            onPress={() => {
                              setSafetyOpen((value) => !value);
                              setNiggleSavedNotice(false);
                            }}
                            accessibilityLabel="Report discomfort"
                            fullWidth={stackQuickRow}
                            style={stackQuickRow ? undefined : styles.quickAction}
                          />
                        </View>

                        {renderDiscomfortFormAndStop()}
                      </View>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {!halted && !complete && substitution !== null && (
          <View
            style={styles.substitution}
            testID="substitution-sheet"
            onLayout={(event) => {
              if (scrolledToSubstitutionFor.current === substitution.targetId) return;
              scrolledToSubstitutionFor.current = substitution.targetId;
              timelineRef.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - theme.space[4]), animated: true });
            }}
          >
            {substitution.mode === 'neutral' ? (
              <>
                <View style={styles.subHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subTitle}>Swap exercise</Text>
                    <Text style={styles.subBody}>Pick an available exercise for the same movement pattern.</Text>
                  </View>
                  <Pressable onPress={closeSubstitution} accessibilityRole="button" accessibilityLabel="Close substitution options" style={styles.close}>
                    <Text style={styles.closeText}>×</Text>
                  </Pressable>
                </View>
                {substitution.result.haltAdvised ? (
                  <View style={styles.subHalt} testID="neutral-swap-halt">
                    <Text style={styles.subHaltText}>This report needs a pause rather than another exercise today.</Text>
                    <SecondaryButton
                      label="Stop session"
                      onPress={() => runnerHalt('safety')}
                      accessibilityLabel="Halt session from substitution safety advice"
                      fullWidth={true}
                      style={{ marginTop: theme.space[3] }}
                    />
                  </View>
                ) : (
                  <>
                <View style={[styles.rirChoicesRow, { marginTop: theme.space[3], flexWrap: 'wrap' }]}>
                  {NEUTRAL_SWAP_CAUSES.map((cause) => (
                    <Chip
                      key={cause}
                      wrap
                      testID={`neutral-swap-reason-${cause}`}
                      label={NEUTRAL_SWAP_REASON_LABEL[cause]}
                      selected={neutralReason === cause}
                      onPress={() => setNeutralReason(cause)}
                      accessibilityLabel={NEUTRAL_SWAP_REASON_LABEL[cause]}
                    />
                  ))}
                </View>
                <View style={{ marginTop: theme.space[3] }}>
                  {(substitution.neutralOptions ?? []).map((option) => {
                    const avail = availabilityMap.get(option.movement_id);
                    const selectable = avail?.state === 'available';
                    const isSelected = neutralCandidateId === option.movement_id;
                    return (
                      <React.Fragment key={option.movement_id}>
                      <Pressable
                        testID={`neutral-swap-option-${option.movement_id}`}
                        disabled={!selectable}
                        onPress={() => setNeutralCandidateId(option.movement_id)}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: !selectable, selected: isSelected }}
                        accessibilityLabel={option.name}
                        style={({ pressed }) => [
                          styles.option,
                          isSelected && styles.optionSelected,
                          pressed && selectable && styles.pressed,
                          !selectable && styles.optionDisabled,
                        ]}
                      >
                        <View style={styles.optionCopy}>
                          <Text style={styles.optionName}>{option.name}</Text>
                          <Text style={styles.optionReason}>{NEUTRAL_SWAP_SUBTITLE}</Text>
                          {!selectable && (
                            <Text style={styles.teachingOnlyOption}>
                              {formatTeachingOnlyReason(avail)}
                            </Text>
                          )}
                        </View>
                        <Text style={styles.optionArrow}>{isSelected ? '✓' : '›'}</Text>
                      </Pressable>
                      {isSelected && neutralConfirm}
                      </React.Fragment>
                    );
                  })}
                  {(substitution.neutralOptions ?? []).length === 0 && (
                    <Text style={styles.noOptions}>
                      {substitution.heldByReportedArea === true
                        ? 'Other exercises were held back because of an area you reported. None is left to switch to. It is okay to finish here.'
                        : "No other exercise passes the app's checks for you right now. It is okay to finish here."}
                    </Text>
                  )}
                </View>
                {!neutralCandidateListed && neutralConfirm}
                  </>
                )}
              </>
            ) : pendingSub !== null && subTargetLogged > 0 ? (
              <>
                <View style={styles.subHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subTitle}>{`Sets of ${pendingSub.option.name}`}</Text>
                    <Text style={styles.subBody}>
                      {`${subTargetLogged} logged ${subTargetLogged === 1 ? 'set' : 'sets'} of ${subTargetMovementName} ${subTargetLogged === 1 ? 'is' : 'are'} kept.`}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      setPendingSub(null);
                      closeSubstitution();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Close substitution options"
                    style={styles.close}
                  >
                    <Text style={styles.closeText}>×</Text>
                  </Pressable>
                </View>
                <View style={styles.rirChoicesRow}>
                  {[1, 2, 3, 4, 5, 6].map((k) => (
                    <Chip
                      key={k}
                      label={String(k)}
                      selected={pendingSubSets === k}
                      onPress={() => setPendingSubSets(k)}
                      accessibilityLabel={k === 1 ? `1 set of ${pendingSub.option.name}` : `${k} sets of ${pendingSub.option.name}`}
                      style={styles.rirChip}
                    />
                  ))}
                </View>
                <View style={{ marginTop: theme.space[3], gap: theme.space[2] }}>
                  <PrimaryButton
                    label={pendingSub.kind === 'regression' ? `Use ${pendingSub.option.name} instead` : `Move ${pendingSub.option.name} forward into this session`}
                    accessibilityLabel={pendingSub.kind === 'regression' ? `Use ${pendingSub.option.name} instead` : `Move ${pendingSub.option.name} forward into this session`}
                    onPress={() => {
                      const targetId = substitution.targetId;
                      const chosen = pendingSub;
                      const chosenSets = pendingSubSets;
                      setPendingSub(null);
                      if (chosen.kind === 'regression') {
                        applyRegression(targetId, chosen.option.movement_id, chosenSets);
                      } else {
                        applyDaySwap(targetId, chosen.option, chosenSets);
                      }
                    }}
                  />
                  <QuietAction label="Cancel" accessibilityLabel="Cancel" onPress={() => setPendingSub(null)} />
                </View>
              </>
            ) : (
              <>
                <View style={styles.subHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subTitle}>Choose an alternative</Text>
                    <Text style={styles.subBody} testID="substitution-today-only">For today only. The plan keeps the original exercise; a pulled-forward exercise leaves its later session.</Text>
                    <Text style={styles.subBody}>Your completed sets stay recorded. The replacement carries the remaining work.</Text>
                  </View>
                  <Pressable onPress={closeSubstitution} accessibilityRole="button" accessibilityLabel="Close substitution options" style={styles.close}>
                    <Text style={styles.closeText}>×</Text>
                  </Pressable>
                </View>
                {substitution.result.haltAdvised && (
                  <View style={styles.subHalt}>
                    <Text style={styles.subHaltText}>This report needs a pause rather than another exercise today.</Text>
                    <SecondaryButton
                      label="Stop session"
                      onPress={() => runnerHalt('safety')}
                      accessibilityLabel="Halt session from substitution safety advice"
                      fullWidth={true}
                      style={{ marginTop: theme.space[3] }}
                    />
                  </View>
                )}
                <View style={{ marginTop: theme.space[3] }}>
                  {substitution.result.layer1Regression.options.map((option) => {
                    const avail = availabilityMap.get(option.movement_id);
                    // Fail closed: only an explicit 'available' verdict is selectable.
                    // The store refuses the swap anyway; the sheet must not offer it.
                    const selectable = avail?.state === 'available';
                    const isTeachingOnly = !selectable;
                    return (
                      <Pressable
                        key={option.movement_id}
                        disabled={!selectable}
                        onPress={() => {
                          if (subTargetLogged > 0) {
                            setPendingSubSets(clamp((subTargetSlot?.plannedSets ?? 1) - subTargetLogged, 1, 6));
                            setPendingSub({ kind: 'regression', option });
                          } else {
                            applyRegression(substitution.targetId, option.movement_id);
                          }
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: !selectable }}
                        accessibilityLabel={`Use ${option.name} instead`}
                        style={({ pressed }) => [styles.option, pressed && selectable && styles.pressed, !selectable && styles.optionDisabled]}
                      >
                        <View style={styles.optionCopy}>
                          <Text style={styles.optionName}>{option.name}</Text>
                          <Text style={styles.optionReason}>{option.rationale}</Text>
                          {isTeachingOnly && (
                            <Text style={styles.teachingOnlyOption}>
                              {formatTeachingOnlyReason(avail)}
                            </Text>
                          )}
                        </View>
                        <Text style={styles.optionArrow}>›</Text>
                      </Pressable>
                    );
                  })}
                  {substitution.result.layer2DaySwap.options.map((option) => {
                    const avail = availabilityMap.get(option.movement_id);
                    const selectable = avail?.state === 'available';
                    const isTeachingOnly = !selectable;
                    return (
                      <Pressable
                        key={`swap-${option.plannedSlotId}`}
                        disabled={!selectable}
                        onPress={() => {
                          if (subTargetLogged > 0) {
                            setPendingSubSets(clamp((subTargetSlot?.plannedSets ?? 1) - subTargetLogged, 1, 6));
                            setPendingSub({ kind: 'daySwap', option });
                          } else {
                            applyDaySwap(substitution.targetId, option);
                          }
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: !selectable }}
                        accessibilityLabel={`Move ${option.name} forward into this session`}
                        style={({ pressed }) => [styles.option, pressed && selectable && styles.pressed, !selectable && styles.optionDisabled]}
                      >
                        <View style={styles.optionCopy}>
                          <Text style={styles.optionName}>{option.name}</Text>
                          <Text style={styles.optionReason}>{option.rationale}</Text>
                          {isTeachingOnly && (
                            <Text style={styles.teachingOnlyOption}>
                              {formatTeachingOnlyReason(avail)}
                            </Text>
                          )}
                        </View>
                        <Text style={styles.optionArrow}>›</Text>
                      </Pressable>
                    );
                  })}
                  {substitution.result.layer1Regression.options.length === 0 && substitution.result.layer2DaySwap.options.length === 0 && (
                    <Text style={styles.noOptions}>
                      {substitution.heldByReportedArea === true
                        ? 'Other exercises were held back because of an area you reported. None is left to switch to. It is okay to finish here.'
                        : "No other exercise passes the app's checks for you right now. It is okay to finish here."}
                    </Text>
                  )}
                </View>
              </>
            )}
          </View>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.color.ink0,
  },
  content: {
    paddingHorizontal: theme.space[4], // 16
    paddingTop: theme.space[3],
    paddingBottom: theme.space[6],
  },
  prepContent: {
    paddingHorizontal: theme.space[4],
    paddingTop: theme.space[2],
    paddingBottom: theme.space[6],
  },
  focusedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: theme.touch.min,
    borderBottomWidth: 1,
    borderBottomColor: theme.color.line,
    marginBottom: theme.space[3],
    paddingBottom: theme.space[1],
  },
  focusedBarPinned: {
    paddingHorizontal: theme.space[4],
    paddingTop: theme.space[2],
    marginBottom: 0,
  },
  focusedBarTitle: {
    ...theme.font.label,
    color: theme.color.textMid,
    fontWeight: '600',
    flex: 1,
  },
  focusedCloseBtn: {
    minHeight: theme.touch.min,
    minWidth: 64,
    paddingHorizontal: theme.space[3],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink1,
  },
  focusedCloseText: {
    ...theme.font.label,
    color: theme.color.textHi,
    fontWeight: '600',
  },
  prepHeader: {
    marginBottom: theme.space[2],
  },
  prepTitle: {
    ...theme.font.cue,
    color: theme.color.textHi,
    marginTop: 2,
  },
  prepMeta: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: 2,
  },
  header: {
    marginBottom: theme.space[3],
  },
  wordmark: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
    marginBottom: theme.space[3],
  },
  kicker: {
    ...theme.font.eyebrow,
    color: theme.color.textMid,
  },
  headerTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
    marginTop: theme.space[1],
  },
  headerMeta: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: theme.space[2],
  },
  idle: {
    flex: 1,
    padding: theme.space[5],
    backgroundColor: theme.color.ink0,
    justifyContent: 'center',
  },
  // The same layout for text that may outgrow the screen at large text sizes.
  idleScroll: {
    flex: 1,
    backgroundColor: theme.color.ink0,
  },
  idleContent: {
    flexGrow: 1,
    padding: theme.space[5],
    justifyContent: 'center',
  },
  idleTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
    marginTop: theme.space[3],
  },
  idleBody: {
    ...theme.font.body,
    color: theme.color.textMid,
    marginTop: theme.space[3],
    lineHeight: 23,
  },
  timeline: {
    marginTop: theme.space[1],
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  activeTimelineRow: {
    width: '100%',
  },
  replacedRow: {
    opacity: 0.4,
  },
  rail: {
    width: 30,
    alignItems: 'center',
    borderRightWidth: 1,
    borderRightColor: theme.color.line,
  },
  railActive: {
    borderRightColor: theme.color.chalk,
  },
  dot: {
    width: 12,
    height: 12,
    marginTop: 20,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: theme.color.textLow,
    backgroundColor: theme.color.ink0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  dotCurrent: {
    borderColor: theme.color.chalk,
    backgroundColor: theme.color.chalk,
  },
  dotComplete: {
    borderColor: theme.color.chalk,
    backgroundColor: theme.color.chalk,
  },
  dotSkipped: {
    borderColor: theme.color.textMid,
    backgroundColor: theme.color.ink1,
  },
  check: {
    color: theme.color.ink0,
    fontSize: 9,
    fontWeight: '900',
  },
  skipMark: {
    color: theme.color.textMid,
    fontSize: 9,
    fontWeight: '900',
  },
  completeRow: {
    flex: 1,
    minHeight: 56,
    marginLeft: theme.space[4],
    paddingVertical: theme.space[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.color.line,
  },
  completeRowName: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '600',
  },
  completeRowMeta: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: theme.space[1],
  },
  loggedDetails: {
    marginTop: theme.space[2],
  },
  loggedDetailsBody: {
    paddingBottom: theme.space[1],
  },
  loggedMetricRow: {
    paddingVertical: theme.space[2],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  loggedMetricTitle: {
    ...theme.font.label,
    color: theme.color.textHi,
    fontWeight: '700',
  },
  metricAdjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: theme.space[2],
  },
  metricAdjust: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    paddingHorizontal: theme.space[2],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
  },
  metricAdjustText: {
    ...theme.font.label,
    color: theme.color.textHi,
  },
  metricValue: {
    minWidth: 68,
    marginHorizontal: theme.space[2],
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '700',
    textAlign: 'center',
  },
  loggedBandBlock: {
    marginTop: theme.space[2],
  },
  loggedBandLabel: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  loggedBandChoices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: theme.space[2],
  },
  correctionBlock: {
    gap: theme.space[2],
    marginBottom: theme.space[3],
  },
  correctionText: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  currentCard: {
    flex: 1,
    marginBottom: theme.space[3],
    padding: theme.space[4],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderLeftWidth: 3,
    borderLeftColor: theme.color.chalk,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  setProgressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
    flexWrap: 'wrap',
  },
  setProgressPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  setPill: {
    width: 20,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.color.line,
  },
  setPillDone: {
    backgroundColor: theme.color.textMid,
  },
  setPillCurrent: {
    backgroundColor: theme.color.chalk,
  },
  setPhaseLine: {
    ...theme.font.body,
    color: theme.color.chalk,
    fontWeight: '600',
  },
  loadSourceGroup: {
    gap: theme.space[1],
  },
  whyLoadBtn: {
    alignSelf: 'flex-start',
    minHeight: theme.touch.min,
    justifyContent: 'center',
    paddingHorizontal: theme.space[3],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink0,
  },
  whyLoadText: {
    ...theme.font.label,
    color: theme.color.textHi,
    fontWeight: '600',
  },
  loadEvidenceHighlighted: {
    color: theme.color.textHi,
    padding: theme.space[2],
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink0,
  },
  restReceiptHeader: {
    ...theme.font.eyebrow,
    color: theme.color.chalk,
    marginBottom: theme.space[1],
  },
  restQuickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'stretch',
    gap: theme.space[2],
  },
  restQuickBtn: {
    flex: 1,
    minWidth: 110,
  },
  pinnedRestCard: {
    alignSelf: 'stretch',
    gap: theme.space[2],
    padding: theme.space[3],
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.line,
    backgroundColor: theme.color.ink0,
  },
  pinnedCaption: {
    ...theme.font.label,
    color: theme.color.textMid,
  },
  pinnedCueCard: {
    borderLeftWidth: 3,
    borderLeftColor: theme.color.chalk,
    paddingLeft: theme.space[3],
    paddingVertical: theme.space[1],
    gap: theme.space[1],
  },
  pinnedEyebrow: {
    ...theme.font.eyebrow,
    color: theme.color.chalk,
  },
  pinnedHistoryText: {
    ...theme.font.label,
    color: theme.color.textHi,
    fontVariant: ['tabular-nums'],
  },
  currentLabel: {
    ...theme.font.label,
    color: theme.color.chalk,
    fontWeight: '700',
  },
  movementName: {
    ...theme.font.display,
    color: theme.color.textHi,
    marginTop: theme.space[2],
  },
  targetLine: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '600',
    marginTop: theme.space[2],
  },
  loadEvidence: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: theme.space[1],
  },
  stepperStack: {
    flexDirection: 'column',
    marginTop: theme.space[4],
    gap: theme.space[2],
  },
  sessionStepper: {
    flex: 0,
    width: '100%',
  },
  loadField: {
    width: '100%',
    alignItems: 'center',
  },
  loadFieldLabel: {
    ...theme.font.eyebrow,
    fontFamily: theme.font.family,
    color: theme.color.textMid,
    marginBottom: theme.space[2],
  },
  loadFieldRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: theme.space[2],
    marginTop: theme.space[2],
  },
  loadAdjust: {
    width: 88,
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink0,
    flexShrink: 0,
  },
  loadAdjustPressed: {
    backgroundColor: theme.color.ink1,
  },
  loadAdjustDisabled: {
    opacity: 0.45,
    backgroundColor: theme.color.ink1,
  },
  loadAdjustText: {
    ...theme.font.title,
    fontFamily: theme.font.family,
    color: theme.color.textHi,
    fontWeight: '300',
  },
  loadInput: {
    width: '100%',
    minWidth: 56,
    textAlign: 'center',
    ...theme.font.title,
    fontFamily: theme.font.family,
    color: theme.color.textHi,
    fontVariant: ['tabular-nums'],
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    minHeight: theme.touch.min,
  },
  rpeConfirmation: {
    alignItems: 'center',
    gap: theme.space[1],
  },
  rpeEvidence: {
    ...theme.font.label,
    color: theme.color.textMid,
    textAlign: 'center',
  },
  nextUp: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: theme.space[3],
    textAlign: 'center',
  },
  upcomingRow: {
    flex: 1,
    minHeight: 68,
    marginLeft: theme.space[4],
    paddingVertical: theme.space[3],
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: theme.color.line,
  },
  upcomingSelectable: {
    paddingHorizontal: theme.space[3],
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  upcomingName: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '600',
  },
  upcomingMeta: {
    ...theme.font.label,
    color: theme.color.textMid,
    marginTop: theme.space[1],
  },
  choose: {
    alignSelf: 'center',
    marginLeft: theme.space[2],
    ...theme.font.label,
    color: theme.color.textHi,
  },
  intent: {
    ...theme.font.body,
    color: theme.color.textHi,
    lineHeight: 22,
  },
  copyGroup: {
    marginTop: theme.space[3],
  },
  copyHeading: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
    marginBottom: theme.space[1],
  },
  copyLine: {
    ...theme.font.body,
    color: theme.color.textHi,
    lineHeight: 22,
    marginBottom: theme.space[1],
  },
  cueLine: {
    ...theme.font.cue,
    color: theme.color.textHi,
    lineHeight: 28,
    marginBottom: theme.space[1],
  },
  missing: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 20,
  },
  bandBlock: {
    marginTop: theme.space[3],
  },
  bandLabel: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
  },
  bandChoices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: theme.space[2],
  },
  quickRow: {
    flexDirection: 'row',
    marginTop: theme.space[3],
    gap: theme.space[2],
  },
  quickRowStacked: {
    flexDirection: 'column',
  },
  quickAction: { flex: 1 },
  safety: {
    marginTop: theme.space[3],
    padding: theme.space[3],
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
  },
  safetyPrompt: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '600',
  },
  joints: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: theme.space[2],
  },
  severity: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: theme.space[3],
  },
  // Walk W5-7: equal thirds (flex: 1) cut "MODERATE" to "MODER…". Each chip
  // now starts at its label's width and shares what is left; at large text
  // the row wraps instead of cutting a label.
  severityChip: { flexGrow: 1, margin: theme.space[1] },
  haltCard: {
    padding: theme.space[4],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  haltTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  haltBody: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 22,
    marginTop: theme.space[2],
  },
  completeCard: {
    padding: theme.space[4],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  completeTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  completeBody: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 22,
    marginTop: theme.space[2],
  },
  emptyCard: {
    padding: theme.space[4],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  emptyTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  emptyBody: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 22,
    marginTop: theme.space[2],
  },
  substitution: {
    marginTop: theme.space[4],
    padding: theme.space[4],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  subHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  subTitle: {
    ...theme.font.title,
    color: theme.color.textHi,
  },
  subBody: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 20,
    marginTop: theme.space[1],
  },
  close: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: theme.color.textHi,
    fontSize: 27,
    fontWeight: '300',
  },
  subHalt: {
    marginTop: theme.space[3],
    padding: theme.space[3],
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    borderWidth: 1,
    borderColor: theme.color.line,
  },
  subHaltText: {
    ...theme.font.body,
    color: theme.color.textHi,
    lineHeight: 21,
  },
  option: {
    minHeight: 64,
    marginTop: theme.space[2],
    paddingVertical: theme.space[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  optionDisabled: {
    opacity: 0.5,
  },
  optionSelected: {
    borderLeftWidth: 3,
    borderLeftColor: theme.color.textHi,
    paddingLeft: theme.space[2],
  },
  optionCopy: {
    flex: 1,
    paddingRight: theme.space[2],
  },
  optionName: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '700',
  },
  optionReason: {
    ...theme.font.label,
    color: theme.color.textMid,
    lineHeight: 18,
    marginTop: theme.space[1],
  },
  optionArrow: {
    color: theme.color.textMid,
    fontSize: 28,
  },
  noOptions: {
    ...theme.font.body,
    color: theme.color.textMid,
    lineHeight: 20,
    marginTop: theme.space[3],
  },
  pressed: {
    opacity: 0.68,
  },

  // Outcome view styles (Phase 18 §1i)
  outcomeContainer: {
    flex: 1,
    backgroundColor: theme.color.ink0,
  },
  outcomeMain: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space[5],
  },
  outcomeDash: {
    width: 24,
    height: 3,
    backgroundColor: theme.color.line,
    marginBottom: 28,
    alignSelf: 'center',
  },
  outcomeText: {
    ...theme.font.cue,
    color: theme.color.textHi,
    textAlign: 'center',
    maxWidth: 300,
  },
  outcomeDate: {
    ...theme.font.label,
    color: theme.color.textLow,
    marginTop: 20,
    textAlign: 'center',
  },
  summaryBlock: {
    marginTop: theme.space[5],
    alignSelf: 'stretch',
    gap: theme.space[2],
  },
  summaryLine: {
    ...theme.font.body,
    color: theme.color.textHi,
    textAlign: 'left',
  },
  summaryComparison: {
    ...theme.font.body,
    color: theme.color.textMid,
    textAlign: 'left',
  },
  summaryNext: {
    ...theme.font.label,
    color: theme.color.textLow,
    marginTop: theme.space[2],
    textAlign: 'left',
  },
  outcomeFooter: {
    marginTop: theme.space[3],
    paddingBottom: theme.space[4],
  },
  feelBlock: {
    gap: theme.space[2],
    marginBottom: theme.space[4],
  },
  teachingOnlyOption: {
    ...theme.font.label,
    color: theme.color.textLow,
    marginTop: theme.space[1],
  },
  effortCue: {
    ...theme.font.body,
    color: theme.color.textMid,
    marginTop: theme.space[1],
  },
  effortStop: {
    ...theme.font.body,
    color: theme.color.textMid,
    fontWeight: '600',
    marginTop: theme.space[1],
  },
  rirContainer: {
    marginTop: theme.space[3],
    padding: theme.space[3],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  rirHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space[2],
  },
  rirQuestion: {
    ...theme.font.body,
    color: theme.color.textHi,
    fontWeight: '600',
    flex: 1,
  },
  rirChoicesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space[2],
    marginTop: theme.space[3],
  },
  rirChip: {
    minWidth: theme.touch.min,
  },
  derivedRpeContainer: {
    alignItems: 'center',
    marginTop: theme.space[2],
    paddingVertical: theme.space[1],
  },
  derivedRpeLabel: {
    ...theme.font.label,
    color: theme.color.textHi,
    fontWeight: '700',
  },
  directEntrySection: {
    marginTop: theme.space[2],
    alignItems: 'stretch',
  },
  directToggle: {
    minHeight: theme.touch.min,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: theme.space[2],
  },
  directToggleText: {
    ...theme.font.label,
    color: theme.color.textMid,
    textDecorationLine: 'underline',
  },
  directEntryBlock: {
    marginTop: theme.space[2],
    padding: theme.space[3],
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
  },
  directChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space[2],
    marginTop: theme.space[3],
    justifyContent: 'center',
  },
  halfStepChip: {
    minWidth: theme.touch.min,
  },
});
