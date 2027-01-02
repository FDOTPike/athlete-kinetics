import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  accessContextForBlockFocus,
  addDaysIso,
  movementFitsFocusDay,
  ANCHOR_MOVEMENT_NAMES,
  NO_EMPHASIS_EXPLANATION,
  objectiveStyleLabel,
  powerObjectiveExplanation,
  SELECTABLE_SCHEMA_TYPES,
  defaultProgramDayIndices,
  programFocuses,
  splitExplainer,
  SPLIT_EXPLAINER_FOOTER,
  BLOCK_FOCUS_LIST,
  SPORT_INFO,
  strengthAnchorCapacity,
  strengthAnchorRoleNames,
  weeklyProgressionSummary,
  type BlockFocus,
  type ProgramScheduleMode,
  type SchemaType,
  type SessionTimeAlternative,
} from '@ak/inference';
import { CompactDescription, Chip, Disclosure, PrimaryButton, SecondaryButton } from '../components/ui';
import { formatAthleteDate } from '../state/athleteDate';
import { theme } from '../theme/theme';
import KeyboardAwareScrollView from '../components/KeyboardAwareScrollView';
import { EmphasisReportCard } from '../components/EmphasisReportCard';
import { sessionFocusName } from '../state/sessionSummary';
import { programChoiceDisclosure, recommendedProgramDefaults } from '../state/programDefaults';
import { anchorDisplayName, priorExperienceWouldClear } from '../state/priorExperience';
import { blockWeekTotals, describeBlockWeek } from '../state/blockWeekChanges';
import {
  REASON_TEXT_MAP,
  useStore,
  type RoutineTemplate,
  type TrainingProgramDay,
  type TrainingProgramDayRoutineAssignment,
  type TrainingProgramInput,
  type TrainingProgramMovementPreference,
  type TrainingProgramSlotOverride,
} from '../state/useStore';

const EMPTY_ROUTINES: readonly RoutineTemplate[] = [];

const FOCUS_SPLIT_WORD: Record<BlockFocus, string> = {
  lower: 'lower-body',
  upper: 'upper-body',
  full: 'full-body',
  push: 'push',
  pull: 'pull',
  legs: 'legs',
  accessories: 'accessory',
  conditioning: 'conditioning',
  bjj: 'BJJ',
};

/** Walk W3-9b: the split description kept the objective's default wording
 *  ("alternated with conditioning") after the athlete set every day to full.
 *  When the chosen day types differ from the defaults, describe the choice. */
export const chosenSplitText = (objective: string, focuses: readonly BlockFocus[]): string => {
  const defaults = programFocuses(objective as Parameters<typeof programFocuses>[0], focuses.length);
  if (focuses.every((focus, i) => focus === defaults[i])) return splitExplainer(objective, focuses.length);
  const counts = new Map<BlockFocus, number>();
  for (const focus of focuses) counts.set(focus, (counts.get(focus) ?? 0) + 1);
  const parts = [...counts].map(([focus, n]) => `${n} ${FOCUS_SPLIT_WORD[focus]} ${n === 1 ? 'session' : 'sessions'}`);
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${list} a week, as you chose.`;
};

/** Walk W3-8: the build page printed the resolver's raw reason codes
 *  ("capability"). Use the same plain words the Library uses. */
export const anchorReasonText = (reasons: readonly string[]): string => {
  const text = reasons
    .map((reason) => REASON_TEXT_MAP[reason as keyof typeof REASON_TEXT_MAP] ?? reason)
    .join('; ');
  return text.length > 0 ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : '';
};

/** #210: the sport list has no grappling sport, so a grappling sport can only
 *  be one the athlete named under "Other". These words only decide whether a
 *  day-type chip is offered; they change nothing the generator does. */
const GRAPPLING_SPORT_NAME = /\b(bjj|jiu[\s-]?jitsu|ju[\s-]?jitsu|jujitsu|judo|wrestl\w*|grappl\w*|sambo)\b/i;

/** #210 / #351: the "bjj" day type is offered with the Strength + Grappling goal,
 *  any grappling-family sport, MMA (`combat_mma`), or a matching custom sport name.
 *  A day already set to bjj keeps the chip (see below), so an existing choice is never hidden. */
export const offersGrapplingDays = (
  objective: string,
  sport: { sportId: string; otherSportName: string | null } | null | undefined,
): boolean => objective === 'hybrid'
  || (sport != null && (
    SPORT_INFO[sport.sportId as keyof typeof SPORT_INFO]?.family === 'grappling'
    || sport.sportId === 'combat_mma'
    || (sport.sportId === 'other' && sport.otherSportName != null
      && GRAPPLING_SPORT_NAME.test(sport.otherSportName))
  ));

const SCHEMA_LABEL: Record<SchemaType, string> = {
  LINEAR: 'Linear', WAVE: 'Undulating', STEP: 'Step loading', APRE: 'Autoregulated',
};

const ISO_WEEKDAY_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/**
 * #228 Q3: explicit fixed Mon–Sun ISO weekday labels (1 = Mon .. 7 = Sun),
 * preserving relative "Day N" labels for legacy relative-day programs.
 */
export const programDayLabel = (
  dayIndex: number,
  _dayOneIso: string | null = null,
  scheduleMode: ProgramScheduleMode = 'iso_weekday',
): string => (scheduleMode === 'relative_day_index'
  ? `Day ${dayIndex}`
  : (ISO_WEEKDAY_SHORT[dayIndex] ?? `Day ${dayIndex}`));

interface ProgramSetupScreenProps {
  editing?: boolean;
  onComplete?: () => void;
  onCancel?: () => void;
}

export default function ProgramSetupScreen({
  editing = false, onComplete, onCancel,
}: ProgramSetupScreenProps): React.JSX.Element {
  const profile = useStore((s) => s.profile);
  const today = useStore((s) => s.today);
  const program = useStore((s) => s.program);
  const sport = useStore((s) => s.sport);
  const block = useStore((s) => s.block);
  const movements = useStore((s) => s.movements);
  const niggles = useStore((s) => s.niggles);
  const previewTrainingProgram = useStore((s) => s.previewTrainingProgram);
  const createTrainingProgram = useStore((s) => s.createTrainingProgram);
  const updateProgramPreferences = useStore((s) => s.updateProgramPreferences);
  const getVerdicts = useStore((s) => s.getMovementAvailabilityVerdicts);
  const movementAvailabilityRevision = useStore((s) => s.movementAvailabilityRevision);
  const confirmMovementPriorExperience = useStore((s) => s.confirmMovementPriorExperience);
  const activePriorExperienceMovementIds = useStore((s) => s.activePriorExperienceMovementIds);
  const routineTemplates = useStore((s) => s.routineTemplates ?? EMPTY_ROUTINES);
  const storeError = useStore((s) => s.error);
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.3;

  const canCustomizeAdvanced = profile.training_age !== 'beginner';
  const [rpeCapOverride, setRpeCapOverride] = useState<number | null>(null);
  const draftBaseRpeCap = rpeCapOverride ?? profile.base_rpe_cap;
  const effectiveRpeCap = Math.min(draftBaseRpeCap, profile.objective === 'rehab' ? 7.0 : 10.0);
  const activeScheduleMode: ProgramScheduleMode = editing && program !== null
    ? program.scheduleMode
    : 'iso_weekday';

  const initialFrequency = program?.days.length ?? profile.weekly_frequency;
  // W2: every programming control now OPENS on a disclosed coach default
  // instead of on null. The first run is review-and-confirm; the controls are
  // all still here, one disclosure away, and an existing program still wins
  // over the recommendation when editing.
  const recommended = useMemo(() => recommendedProgramDefaults(profile), [profile]);
  const [buildMode, setBuildMode] = useState<'coach' | 'custom'>(
    editing && (
      (program?.movementPreferences.length ?? 0) > 0
      || (program?.slotOverrides?.length ?? 0) > 0
      || (program?.routineAssignments?.length ?? 0) > 0
    )
      ? 'custom'
      : recommended.buildMode,
  );
  const countdownCompDate = useMemo(() => {
    const cd = sport?.competitionDate;
    if (cd == null || cd.trim() === '') return null;
    const tMs = Date.parse(`${today}T00:00:00Z`);
    const cMs = Date.parse(`${cd}T00:00:00Z`);
    if (!Number.isFinite(tMs) || !Number.isFinite(cMs)) return null;
    const days = Math.floor((cMs - tMs) / 86400000);
    return days >= 1 && days <= 224 ? cd : null;
  }, [sport?.competitionDate, today]);
  const [horizonKind, setHorizonKind] = useState<'weeks' | 'date'>(
    editing
      ? (program?.horizonKind ?? recommended.horizonKind)
      : (countdownCompDate !== null ? 'date' : recommended.horizonKind),
  );
  const [blockCount, setBlockCount] = useState<number>(
    editing ? (program?.plannedBlockCount ?? recommended.blockCount) : recommended.blockCount,
  );
  const [reviewDate, setReviewDate] = useState(
    (editing ? program?.requestedReviewDate : null) ?? countdownCompDate ?? '',
  );
  const [schemaType, setSchemaType] = useState<SchemaType>(
    editing ? (program?.schemaType ?? recommended.schemaType) : recommended.schemaType,
  );
  // Editing IS the fine-tuning task, so the optional area opens for it. A first
  // run keeps it closed: the point is that nothing in there has to be touched.
  const [advancedOpen, setAdvancedOpen] = useState(editing);
  const [dayIndices, setDayIndices] = useState<number[]>(() =>
    program?.days.map((day) => day.dayIndex) ?? [...defaultProgramDayIndices(initialFrequency)],
  );
  const [dayFocuses, setDayFocuses] = useState<Record<number, BlockFocus>>(() => {
    const initial: Record<number, BlockFocus> = {};
    if (program?.days && program.days.length > 0) {
      for (const d of program.days) {
        initial[d.dayIndex] = d.focus as BlockFocus;
      }
    } else {
      const defaultFocuses = programFocuses(profile.objective, initialFrequency);
      const defaults = defaultProgramDayIndices(initialFrequency);
      defaults.forEach((day, idx) => {
        initial[day] = defaultFocuses[idx] ?? 'full';
      });
    }
    return initial;
  });
  const [preferences, setPreferences] = useState<TrainingProgramMovementPreference[]>(() =>
    program?.movementPreferences ?? [],
  );
  const [slotOverrides, setSlotOverrides] = useState<TrainingProgramSlotOverride[]>(() =>
    program?.slotOverrides ?? [],
  );
  const [routineAssignments, setRoutineAssignments] = useState<TrainingProgramDayRoutineAssignment[]>(() =>
    program?.routineAssignments ?? [],
  );
  const [localError, setLocalError] = useState<string | null>(null);
  // Android walk 2026-11-03 (W1-4): a session length the athlete picked from
  // the plan's own offers. It is a draft until Create program saves it; Cancel
  // leaves the profile as it was. null = the profile's length.
  const [sessionCapOverride, setSessionCapOverride] = useState<number | null>(null);
  const planningProfile = useMemo(
    () => (sessionCapOverride === null ? profile : { ...profile, session_duration_cap_min: sessionCapOverride }),
    [profile, sessionCapOverride],
  );

  const routineDayOptions = useMemo(() => {
    const options: {
      key: string;
      routineTemplateId: number;
      routineDayIndex: number;
      label: string;
    }[] = [];
    for (const template of routineTemplates) {
      const days = [...new Set(template.slots.map((s) => s.dayIndex))].sort((a, b) => a - b);
      for (const routineDayIndex of days) {
        options.push({
          key: `${template.routineTemplateId}:${routineDayIndex}`,
          routineTemplateId: template.routineTemplateId,
          routineDayIndex,
          label: `${template.name} · Day ${routineDayIndex}`,
        });
      }
    }
    return options;
  }, [routineTemplates]);

  const input = useMemo<TrainingProgramInput | null>(() => {
    // Only ONE way to be incomplete survives: choosing the Date horizon and not
    // yet typing a date. Every other field now opens on a real value, so the
    // form can no longer be blocked by a decision the athlete never made.
    if (horizonKind === 'date' && reviewDate.trim() === '') return null;
    const defaultFocuses = programFocuses(profile.objective, dayIndices.length);
    const days: TrainingProgramDay[] = dayIndices.map((dayIndex, i) => ({
      dayIndex,
      focus: dayFocuses[dayIndex] ?? defaultFocuses[i] ?? 'full',
    }));
    return {
      horizon: horizonKind === 'weeks'
        ? { kind: 'weeks', blockCount }
        : { kind: 'date', requestedReviewDate: reviewDate.trim() },
      schemaType,
      scheduleMode: activeScheduleMode,
      dayIndices,
      days,
      movementPreferences: buildMode === 'custom' ? preferences : [],
      slotOverrides: buildMode === 'custom' && canCustomizeAdvanced ? slotOverrides : [],
      routineAssignments: buildMode === 'custom' && canCustomizeAdvanced ? routineAssignments : [],
      ...(sessionCapOverride === null ? {} : { sessionDurationCapMin: sessionCapOverride }),
      ...(rpeCapOverride === null ? {} : { baseRpeCap: rpeCapOverride }),
    };
  }, [
    activeScheduleMode, horizonKind, schemaType, buildMode, blockCount, reviewDate, dayIndices,
    preferences, slotOverrides, routineAssignments, canCustomizeAdvanced,
    dayFocuses, profile.objective, sessionCapOverride, rpeCapOverride,
  ]);

  const previewResult = useMemo(() => {
    if (input === null) return { preview: null, error: null };
    try {
      return { preview: previewTrainingProgram(input), error: null };
    } catch (error) {
      return { preview: null, error: error instanceof Error ? error.message : String(error) };
    }
    // The store supplies the active program's review anchor as well as prior experience
    // and the RPE cap (#211, #229). A recovered program can change without a form edit.
  }, [input, program, previewTrainingProgram, movementAvailabilityRevision, activePriorExperienceMovementIds, profile.base_rpe_cap]);

  const availableIdsByContext = useMemo(() => ({
    weight_room: new Set(getVerdicts('weight_room')
      .filter((verdict) => verdict.state === 'available').map((v) => v.movementId)),
    sport_conditioning: new Set(getVerdicts('sport_conditioning')
      .filter((verdict) => verdict.state === 'available').map((v) => v.movementId)),
  }), [getVerdicts, movementAvailabilityRevision, profile, movements, niggles]);

  const toggleDay = (day: number): void => {
    // The last training day stays selected; its choices must stay too.
    if (dayIndices.length === 1 && dayIndices.includes(day)) return;
    const nextDays = dayIndices.includes(day)
      ? dayIndices.filter((value) => value !== day)
      : [...dayIndices, day].sort((a, b) => a - b);
    setDayIndices(nextDays);
    setPreferences((current) => current.filter((preference) => preference.dayIndex !== day));
    setSlotOverrides((current) => current.filter((ov) => ov.dayIndex !== day));
    setRoutineAssignments((current) => current.filter((ra) => ra.dayIndex !== day));
    setDayFocuses((current) => {
      const updated = { ...current };
      const defaultFocuses = programFocuses(profile.objective, nextDays.length);
      nextDays.forEach((d, idx) => {
        if (!updated[d]) {
          updated[d] = defaultFocuses[idx] ?? 'full';
        }
      });
      return updated;
    });
  };

  const setDayFocus = (dayIndex: number, focus: BlockFocus): void => {
    const currentFocus = dayFocuses[dayIndex]
      ?? programFocuses(profile.objective, dayIndices.length)[dayIndices.indexOf(dayIndex)]
      ?? 'full';
    if (currentFocus === focus) return;
    setDayFocuses((current) => ({
      ...current,
      [dayIndex]: focus,
    }));
    setPreferences((current) => current.filter((preference) => preference.dayIndex !== dayIndex));
    setSlotOverrides((current) => current.filter((ov) => ov.dayIndex !== dayIndex));
  };

  const chooseMovement = (dayIndex: number, slotIndex: number, pattern: TrainingProgramMovementPreference['pattern'], movementId: number): void => {
    setPreferences((current) => [
      ...current.filter((item) => !(item.dayIndex === dayIndex && item.slotIndex === slotIndex)),
      { dayIndex, slotIndex, pattern, movementId },
    ]);
  };

  const updateSlotOverride = (
    dayIndex: number,
    slotIndex: number,
    patch: { sets?: number; reps?: number; targetRpe?: number },
  ): void => {
    if (!canCustomizeAdvanced) return;
    setSlotOverrides((current) => {
      const existing = current.find((item) => item.dayIndex === dayIndex && item.slotIndex === slotIndex);
      const merged: TrainingProgramSlotOverride = {
        dayIndex,
        slotIndex,
        ...(existing ?? {}),
        ...patch,
      };
      return [
        ...current.filter((item) => !(item.dayIndex === dayIndex && item.slotIndex === slotIndex)),
        merged,
      ];
    });
  };

  const assignRoutineDay = (
    dayIndex: number,
    assignment: TrainingProgramDayRoutineAssignment | null,
  ): void => {
    if (!canCustomizeAdvanced) return;
    setRoutineAssignments((current) => {
      const filtered = current.filter((item) => item.dayIndex !== dayIndex);
      return assignment === null ? filtered : [...filtered, assignment];
    });
    if (assignment !== null) {
      setPreferences((current) => current.filter((item) => item.dayIndex !== dayIndex));
      setSlotOverrides((current) => current.filter((item) => item.dayIndex !== dayIndex));
    }
  };

  const confirm = (): void => {
    if (input === null || previewResult.preview === null) {
      setLocalError(previewResult.error ?? 'Finish each choice before continuing.');
      return;
    }
    setLocalError(null);
    const saved = editing ? updateProgramPreferences(input) : createTrainingProgram(input);
    if (saved) onComplete?.();
  };

  // W2 note: before the coach defaults landed, `input` was null on first
  // render, so nothing below ever dereferenced a preview until the athlete had
  // filled the form in. The preview now runs immediately, which puts these
  // derivations on the very first paint of a first-run athlete's screen — so
  // each one is defensive about a plan that is missing an optional array.
  // A throw here is a blank screen at exactly the worst moment.
  const weekOne = previewResult.preview?.plan?.sessions?.filter((session) => session.week_index === 1) ?? [];
  const weekTwo = previewResult.preview?.plan?.sessions?.filter((session) => session.week_index === 2) ?? [];
  const customizeSessions = useMemo(() => {
    const merged = [...weekOne];
    for (const s of weekTwo) {
      if (!weekOne.some((w1) => w1.day_index === s.day_index)) merged.push(s);
    }
    return merged;
  }, [weekOne, weekTwo]);

  // --- W3 disclosures: honest style, capacity, anchor coverage -------------
  // The athlete-facing style is the goal's honest meaning (WO §2.2), shown
  // beside the raw persisted objective so the label can never silently
  // misrepresent the split actually scheduled.
  const styleLabel = objectiveStyleLabel(profile.objective);
  // #228: weekday names where Day 1 is known (a new program starts today). A
  // saved program's next block starts the day it is made, so in editing the
  // days stay numbered.
  const dayLabel = (dayIndex: number): string => programDayLabel(dayIndex, editing ? null : today, activeScheduleMode);
  // R1 (Round 2, ledger 0060): the POWER explanation. Athletic power is
  // explosive-force work — the coach plans fast, speed-purpose rungs of the
  // big lifts (the curated 'speed' rows) and keeps every gate intact. The
  // copy states the tier law plainly: olympic-lift competition movements are
  // Advanced-tier and appear only for athletes whose tier admits them.
  const powerExplanation = profile.objective === 'power';
  // Strength anchor capacity (WO §2.5), Round 2 R4 + audit round 4 (P1):
  // the disclosed number comes from the DRAFT schedule (the athlete's live
  // dayIndices/dayFocuses choices), not the persisted profile — toggling a
  // day or changing a focus updates the warning BEFORE creation. The pure
  // law counts the DISTINCT anchor roles (squat/push_h/hinge) the drafted,
  // duration-shaped week can carry; fewer than 3 cannot carry the big
  // three (an all-lower week can never bench).
  const anchorCapacity = useMemo(() => strengthAnchorCapacity(
    planningProfile, programFocuses, defaultProgramDayIndices,
    dayIndices.map((dayIndex) => ({ dayIndex, focus: dayFocuses[dayIndex] ?? 'full' })),
  ), [planningProfile, dayIndices, dayFocuses]);
  const strengthCapacityShort = profile.objective === 'strength' && anchorCapacity < 3;
  // Round 5: the warning speaks in ROLES, not slot counts — the pure export
  // names the distinct squat/push/hinge roles the drafted week covers, and
  // the copy names the missing role with the focus change that remedies it.
  const anchorRoleNames = useMemo(() => strengthAnchorRoleNames(
    planningProfile, programFocuses,
    dayIndices.map((dayIndex) => ({ dayIndex, focus: dayFocuses[dayIndex] ?? 'full' })),
  ), [planningProfile, dayIndices, dayFocuses]);
  const missingAnchorRoles = useMemo(() => {
    const ALL_ROLES = ['squat', 'horizontal push (bench)', 'hinge (deadlift)'];
    return ALL_ROLES.filter((role) => !anchorRoleNames.includes(role));
  }, [anchorRoleNames]);
  // Round 6: the advice is GENERATED from actual capacity-improving edits —
  // simulate changing each drafted day's focus to every other focus and keep
  // only the edits that raise the distinct-role count to all three. If no
  // focus-only edit succeeds, the remedy is a training day; if the slot
  // budget (session duration) is what keeps roles out of a day's menu, point
  // at the Athlete/Profile session-length setting. The reduced-anchor choice
  // is always retained. Pure derivation, no invented copy.
  const focusFixSuggestions = useMemo(() => {
    if (missingAnchorRoles.length === 0) return [];
    const draft = dayIndices.map((dayIndex) => ({
      dayIndex,
      focus: (dayFocuses[dayIndex] ?? 'full') as BlockFocus,
    }));
    const fixes: string[] = [];
    for (const day of draft) {
      for (const candidate of BLOCK_FOCUS_LIST) {
        if (candidate === day.focus) continue;
        const simulated = strengthAnchorCapacity(
          planningProfile, programFocuses, defaultProgramDayIndices,
          draft.map((d) => (d.dayIndex === day.dayIndex ? { ...d, focus: candidate } : d)),
        );
        if (simulated === 3) {
          fixes.push(`set ${dayLabel(day.dayIndex)}'s focus to ${sessionFocusName(candidate)}`);
        }
      }
    }
    return fixes;
  }, [missingAnchorRoles, dayIndices, dayFocuses, planningProfile, today, editing]);
  const durationConstrained = useMemo(() => {
    // Duration is the constraint when a longer session would let a drafted
    // day's menu reach a role the budget currently trims away.
    if (missingAnchorRoles.length === 0) return false;
    const longer = { ...planningProfile, session_duration_cap_min: Math.min(240, planningProfile.session_duration_cap_min + 15) };
    const draft = dayIndices.map((dayIndex) => ({
      dayIndex,
      focus: (dayFocuses[dayIndex] ?? 'full') as BlockFocus,
    }));
    return strengthAnchorCapacity(longer, programFocuses, defaultProgramDayIndices, draft)
      > anchorCapacity;
  }, [missingAnchorRoles, planningProfile, dayIndices, dayFocuses, anchorCapacity]);
  // Anchor coverage, for every goal (#217): which of the big three are
  // gated-available this week, which are blocked (with reasons), and whether a
  // local prior-experience declaration would clear an ordinary capability gap
  // (the shared test the Library's chip uses: priorExperienceWouldClear).
  const anchorCoverage = useMemo(() => {
    return ANCHOR_MOVEMENT_NAMES.map((name) => {
      const movement = movements.find((m) => m.name === name);
      if (movement === undefined) {
        return { name, state: 'missing_from_library' as const, confirmWouldClear: false, reasons: [] as string[], movementId: -1, confirmed: false };
      }
      const verdict = getVerdicts('weight_room').find((v) => v.movementId === movement.movement_id);
      const reasons = verdict?.reasons ?? [];
      const confirmWouldClear = priorExperienceWouldClear(verdict);
      const confirmed = activePriorExperienceMovementIds.includes(movement.movement_id);
      return {
        name,
        movementId: movement.movement_id,
        state: verdict?.state === 'available' || confirmed ? ('available' as const) : ('blocked' as const),
        confirmWouldClear: confirmWouldClear && !confirmed,
        reasons,
        confirmed,
      };
    });
  }, [profile, movements, getVerdicts, movementAvailabilityRevision, activePriorExperienceMovementIds, niggles]);
  // #204: the section is shown only when there is something to declare.
  const showAnchorDeclarations = anchorCoverage.some((anchor) => anchor.confirmWouldClear);
  // #204/#217: the title names what the program is. A strength plan with no
  // competition lift available is not yet a big-lift plan.
  const programTitle = profile.objective === 'strength'
    && !anchorCoverage.some((anchor) => anchor.state === 'available')
    ? 'Strength foundations'
    : styleLabel;

  // Ranking decisions from the generated preview: anchor substitutions and
  // reasoned bodyweight fallbacks surface verbatim in the preview card.
  // Session-time contract, straight from the generated preview: preparation,
  // rest and changeovers are counted inside the session limit, and a session
  // that cannot fit is shown as a conflict with its options before creation.
  const sessionTime = useMemo(() => {
    const budget = previewResult.preview?.plan?.timeBudget;
    if (budget === undefined || budget.sessions.length === 0) return null;
    return {
      capMin: budget.capMin,
      preparationMin: Math.min(...budget.sessions.map((session) => session.preparationMin)),
      longestMin: Math.max(...budget.sessions.map((session) => session.estimatedMin)),
      // Issue #209: the lifting part of the longest session (sets, rest and
      // changeovers, without preparation).
      liftingMin: Math.max(...budget.sessions.map((session) => session.estimatedMin - session.preparationMin)),
      trimmed: budget.sessions.some((session) => session.trimmedSlotIndexes.length > 0),
      conflicts: budget.conflicts,
      alternatives: budget.alternatives ?? [],
    };
  }, [previewResult.preview]);
  // W1-4: each verified offer is a choice that redraws the plan. A fewer-days
  // offer was verified on the default schedule for that number of days, so it
  // takes that schedule; movement choices tied to the old days are dropped.
  const chooseAlternative = (alternative: SessionTimeAlternative): void => {
    setSessionCapOverride(alternative.capMin === profile.session_duration_cap_min ? null : alternative.capMin);
    if (alternative.kind === 'fewer_longer_sessions') {
      const days = [...defaultProgramDayIndices(alternative.weeklyFrequency)];
      const focuses = programFocuses(profile.objective, days.length);
      const nextFocuses: Record<number, BlockFocus> = {};
      days.forEach((day, index) => { nextFocuses[day] = focuses[index] ?? 'full'; });
      setDayIndices(days);
      setDayFocuses(nextFocuses);
      setPreferences([]);
      setSlotOverrides([]);
      setRoutineAssignments([]);
    }
  };
  const alternativeLabel = (alternative: SessionTimeAlternative): string =>
    alternative.kind === 'extend_session'
      ? `Use ${alternative.capMin}-minute sessions`
      : `Train ${alternative.weeklyFrequency} day${alternative.weeklyFrequency === 1 ? '' : 's'} a week at ${alternative.capMin} minutes`;
  const rankingNotes = previewResult.preview?.plan?.warnings?.filter((w) =>
    w.includes('unavailable for') || w.includes('no loaded')
    || w.includes('the main lift the day before or after')) ?? [];

  // R3 (Round 2, ledger 0060): the weekly progression summary rendered in the
  // ACTUAL preview. The pure classifier explains the week-1 -> 2 and
  // week-3 -> 4 (deload) changes for every representative slot of the
  // generated plan — the same function the evidence harness prints.
  const progressionSummary = useMemo(() => {
    if (previewResult.preview?.plan == null) return [];
    const bodyweightNames = new Set((movements ?? [])
      .filter((m) => (m.supportedPrefixes ?? []).length === 1 && m.supportedPrefixes[0] === 'Bodyweight')
      .map((m) => m.movement_id));
    // Walk W3-9b: the same line came back once per training day.
    return [...new Set(weeklyProgressionSummary(
      previewResult.preview.plan,
      (movementId) => {
        const m = (movements ?? []).find((item) => item.movement_id === movementId);
        return m ? { name: m.name, bodyweight: bodyweightNames.has(m.movement_id) } : undefined;
      },
    ))];
  }, [previewResult.preview, movements]);
  // #169: the block's own week-to-week change, read from the generated plan
  // (working sets and target effort per week), named by phase.
  const weekChanges = useMemo(() => {
    const plan = previewResult.preview?.plan;
    if (plan == null) return [];
    const totals = blockWeekTotals(plan.sessions.flatMap((session) => session.slots.map((slot) => ({
      week: session.week_index, phase: session.phase ?? '', sets: slot.sets, targetRpe: slot.target_rpe,
    }))));
    return totals.map((row) => describeBlockWeek(totals, row.week, true))
      .filter((line): line is string => line !== null);
  }, [previewResult.preview]);

  // R8 §2.3 said a rule must never be enforced invisibly. That contract is kept
  // in full — what changed is how many rules there are left to enforce. Four of
  // the original five prompts ("choose who selects movements", "choose when you
  // want to review", "choose a program duration", "choose a progression
  // method") are gone because the decisions they policed now arrive with
  // disclosed defaults, not because the explanation was dropped. The one rule
  // that can still block is still explained, in the same live region.
  const coachNotes = previewResult.preview?.plan?.coachNotes ?? [];
  const missingRequirement = useMemo<string | null>(() => {
    if (horizonKind === 'date' && reviewDate.trim() === '') return 'Enter a review date.';
    return null;
  }, [horizonKind, reviewDate]);

  return (
    <View style={styles.root} testID="program-setup-root">
    <KeyboardAwareScrollView style={styles.scroll} contentContainerStyle={[styles.content, largeText && styles.contentLargeText]}>
      <Text style={styles.eyebrow}>{editing ? 'MANAGE PROGRAM' : 'BUILD YOUR PROGRAM'}</Text>
      <Text style={styles.title}>{programTitle}</Text>
      {/* Walk 1 (W1-15): the title already names the goal in the athlete's
          words; the internal code ("hypertrophy", "gpp") is not shown. */}
      <Text style={styles.body}>
        Four-week blocks stay intact. You choose when to review the goal.
      </Text>

      {/* W2: the recommendation, stated before anything is asked. Every value
          the athlete no longer has to choose is named here, so nothing is
          applied quietly. */}
      {!editing && (
        <View style={styles.card} testID="program-recommendation-card">
          <Text style={styles.sectionTitle} testID="program-recommendation-heading">
            {buildMode === recommended.buildMode
              && schemaType === recommended.schemaType
              && horizonKind === recommended.horizonKind
              && blockCount === recommended.blockCount
              ? 'What the coach has picked for you'
              : 'Your program choices'}
          </Text>
          <Text style={styles.notice} testID="program-choice-disclosure">
            {programChoiceDisclosure({ buildMode, schemaType, horizonKind, blockCount, reviewDate })}
          </Text>
          <Text style={styles.caption}>
            Your {dayIndices.length}-day week comes from the training days you already gave during
            setup. Nothing here is permanent — you can change all of it later in Athlete / Profile.
          </Text>
        </View>
      )}

      {/* W2: the athlete reviews a real generated week BEFORE committing to it.
          This is read-only on purpose; editing movements is the Customize path
          inside the optional area below. */}
      {!editing && weekOne.length > 0 && (
        <View style={styles.card} testID="recommended-week-card">
          <Text style={styles.sectionTitle}>Your first week</Text>
          {weekOne.map((session) => (
            <View key={session.day_index} style={styles.session}>
              <Text style={styles.sessionTitle}>
                {dayLabel(session.day_index)} · {sessionFocusName(session.focus)}
              </Text>
              {session.slots.map((slot) => {
                const movement = movements.find((item) => item.movement_id === slot.movement_id);
                return (
                  <Text key={slot.slot_index} style={styles.caption}>
                    {movement?.name ?? `Movement ${slot.movement_id}`} — {slot.sets}×{slot.reps}
                  </Text>
                );
              })}
            </View>
          ))}
        </View>
      )}

      {coachNotes.length > 0 && (
        <View style={styles.card} testID="program-coach-notes">
          <Text style={styles.sectionTitle}>Coach notes</Text>
          {coachNotes.map((note) => (
            <Text key={note} style={styles.caption}>{note}</Text>
          ))}
        </View>
      )}

      {powerExplanation && (
        <View style={styles.card} testID="power-explanation-card">
          <Text style={styles.sectionTitle}>How athletic power works here</Text>
          <Text style={styles.notice}>
            {powerObjectiveExplanation('power', profile.training_age)}
          </Text>
          {profile.training_age !== 'beginner' && (
            <Text style={styles.caption}>
              Fast barbell, kettlebell and jump-style alternatives are planned until your training
              history supports the competition olympic lifts.
            </Text>
          )}
        </View>
      )}

      {strengthCapacityShort && (
        <View style={styles.card} testID="strength-capacity-warning">
          <Text style={styles.sectionTitle}>Your draft cannot cover all three big lifts.</Text>
          <Text style={styles.notice}>
            The big three need three lift roles a week: a squat, a horizontal push (bench), and a
            hinge (deadlift). Your drafted week covers {anchorCapacity} of those roles
            {' '}({anchorRoleNames.length === 0 ? 'none' : anchorRoleNames.join(', ')}), so the plan
            cannot include every main lift. It will not silently promise powerlifting and skip one.
          </Text>
          {focusFixSuggestions.length > 0 && (
            <Text style={styles.caption} testID="capacity-focus-fixes">
              Capacity fix — {focusFixSuggestions.length === 1 ? 'this edit' : 'any of these edits'}
              {' '}cover all three roles: {focusFixSuggestions.join('; ')}.
            </Text>
          )}
          {focusFixSuggestions.length === 0 && missingAnchorRoles.length > 0 && (
            <Text style={styles.caption} testID="capacity-day-fix">
              No single focus change covers all three roles — add a training day whose focus
              carries {missingAnchorRoles.join(' or ')}.
            </Text>
          )}
          {durationConstrained && (
            <Text style={styles.caption} testID="capacity-duration-fix">
              Your session length is also limiting which lifts fit in a day — you can raise it
              later in Athlete / Profile (minutes per session).
            </Text>
          )}
          <Text style={styles.caption}>
            You can also continue with a reduced-anchor plan.
          </Text>
        </View>
      )}

      {showAnchorDeclarations && (
        <View style={styles.card} testID="anchor-coverage-card">
          <Text style={styles.sectionTitle}>Squat, bench press and deadlift</Text>
          {anchorCoverage.map((anchor) => (
            <View key={anchor.name} style={styles.anchorRow}>
              <Text style={styles.anchorName}>
                {anchor.state === 'available'
                  ? `${anchorDisplayName(anchor.name)}: can be in your plan.`
                  : anchor.state === 'missing_from_library'
                    ? `${anchorDisplayName(anchor.name)}: not in your library.`
                    : anchor.confirmWouldClear
                      ? `${anchorDisplayName(anchor.name)}: not in your plan yet. Tap below if you have trained it before.`
                      : `${anchorDisplayName(anchor.name)}: not in your plan yet.`}
              </Text>
              {anchor.state === 'blocked' && !anchor.confirmWouldClear && anchor.reasons.length > 0 && (
                <Text style={styles.caption}>{anchorReasonText(anchor.reasons)}</Text>
              )}
              {anchor.confirmWouldClear && (
                <>
                  <Text style={styles.caption}>
                    This is your own statement about your training history, not a coaching assessment.
                  </Text>
                  <Chip
                    wrap
                    label={`I have trained ${anchorDisplayName(anchor.name)} before`}
                    selected={false}
                    onPress={() => confirmMovementPriorExperience(anchor.movementId, 'weight_room')}
                    accessibilityLabel={`I have trained ${anchorDisplayName(anchor.name)} before`}
                    testID={`anchor-confirm-${anchor.movementId}`}
                  />
                </>
              )}
            </View>
          ))}
        </View>
      )}

      {/* Everything the required path no longer asks for. Not removed, not
          hidden behind a different screen — one disclosure away, with every
          control that was here before, in the same order. */}
      <Disclosure
        label={editing ? 'Program controls' : 'Fine-tune your program (optional)'}
        hint="Movement selection, review horizon, training days, progression method"
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        testID="program-advanced"
      >
      <View style={styles.card}>
        <CompactDescription label="1. Who chooses movements?" heading={
          <Text style={styles.sectionTitle}>1. Who chooses movements?</Text>
        }>
          <Text style={styles.caption}>
            {canCustomizeAdvanced
              ? 'Choose exercises, sets, reps and target RPE for each slot, or assign a saved routine to a day.'
              : 'Customize changes movements only. Sets, reps and RPE stay coach-controlled.'}
          </Text>
        </CompactDescription>
        <View style={styles.row}>
          <Chip label="Coach build" selected={buildMode === 'coach'} onPress={() => setBuildMode('coach')} />
          <Chip label="Customize" selected={buildMode === 'custom'} onPress={() => setBuildMode('custom')} />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>2. Review horizon</Text>
        <View style={styles.row}>
          <Chip label="Duration" selected={horizonKind === 'weeks'} onPress={() => setHorizonKind('weeks')} />
          <Chip label="Date" selected={horizonKind === 'date'} onPress={() => setHorizonKind('date')} />
        </View>
        {horizonKind === 'weeks' && (
          <View style={styles.wrap}>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((count) => (
              <Chip key={count} label={`${count * 4} wk`} selected={blockCount === count} onPress={() => setBlockCount(count)} />
            ))}
          </View>
        )}
        {horizonKind === 'date' && (
          <TextInput disableFullscreenUI value={reviewDate} onChangeText={setReviewDate} placeholder="YYYY-MM-DD"
            placeholderTextColor={theme.color.textLow} style={styles.input} autoCapitalize="none" />
        )}
        {previewResult.preview !== null && (
          <>
            <Text style={styles.notice}>
              Normalized review boundary: {previewResult.preview.plannedEndDate}
              {' '}({previewResult.preview.plannedBlockCount} × 4-week block
              {previewResult.preview.plannedBlockCount === 1 ? '' : 's'})
            </Text>
            {/* R3 (REVIEW_BOUNDARY, ratified 2026-08-22): blocks are whole
                4-week units, so the boundary rounds UP to the next whole block
                and can sit up to 27 days after the date entered. The date is a
                planning checkpoint only — it does not schedule a peak or a
                competition, and nothing about the training phases is derived
                from it. Disclosing both is required by the ratified contract. */}
            {horizonKind === 'date' && (
              <Text style={styles.caption}>
                {previewResult.preview.countdownApplied === true
                  ? 'Your blocks count down to peak and taper for competition day, synced with your goal review.'
                  : 'Blocks are whole 4-week units, so this rounds up to the next full block and can fall up to 27 days after the date you chose. It is a review checkpoint, not a competition date — your training phases are not scheduled around it.'}
              </Text>
            )}
          </>
        )}
      </View>

      <View style={styles.card}>
        <CompactDescription label="3. Training days" heading={<Text style={styles.sectionTitle}>3. Training days</Text>}>
          <Text style={styles.caption} testID="program-days-caption">
            Choose the days of the week you train. Your schedule repeats every week.
          </Text>
        </CompactDescription>
        <View style={styles.wrap}>
          {[1, 2, 3, 4, 5, 6, 7].map((day) => (
            <Chip key={day} label={dayLabel(day)} selected={dayIndices.includes(day)} onPress={() => toggleDay(day)} />
          ))}
        </View>

        {/* Split explainer */}
        <View style={styles.explainerBox}>
          <Text style={styles.explainerText}>
            {chosenSplitText(
              profile.objective,
              dayIndices.map((dayIndex, i) =>
                dayFocuses[dayIndex] ?? programFocuses(profile.objective, dayIndices.length)[i] ?? 'full'),
            )}
          </Text>
          <Text style={styles.explainerFooter}>{SPLIT_EXPLAINER_FOOTER}</Text>
        </View>

        {/* Day rows with focus chips */}
        <View style={styles.dayRowsContainer}>
          {dayIndices.map((dayIndex) => {
            const currentFocus = dayFocuses[dayIndex] ?? programFocuses(profile.objective, dayIndices.length)[dayIndices.indexOf(dayIndex)] ?? 'full';
            return (
              <View key={dayIndex} style={styles.dayRow}>
                <Text style={styles.dayRowTitle}>{dayLabel(dayIndex)}</Text>
                <View style={styles.focusChipRow}>
                  {BLOCK_FOCUS_LIST.filter((focus) => focus !== 'bjj' || currentFocus === 'bjj'
                    || offersGrapplingDays(profile.objective, sport)).map((focus) => (
                    <Chip
                      key={focus}
                      label={sessionFocusName(focus)}
                      selected={currentFocus === focus}
                      onPress={() => setDayFocus(dayIndex, focus)}
                    />
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>4. Training method</Text>
        {profile.training_age === 'beginner' && (
          <Text style={styles.notice}>Linear is recommended: one clear progression is easiest to learn and review. You can change it.</Text>
        )}
        <View style={styles.wrap}>
          {SELECTABLE_SCHEMA_TYPES.map((method) => (
            <Chip key={method} label={SCHEMA_LABEL[method]} selected={schemaType === method} onPress={() => setSchemaType(method)} />
          ))}
        </View>
      </View>

      {buildMode === 'custom' && (customizeSessions.length > 0 || (canCustomizeAdvanced && dayIndices.length > 0)) && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>5. Customize generated week</Text>
          {(customizeSessions.length > 0
            ? customizeSessions
            : dayIndices.map((dayIndex, i) => ({
                day_index: dayIndex,
                focus: (dayFocuses[dayIndex] ?? programFocuses(profile.objective, dayIndices.length)[i] ?? 'full') as BlockFocus,
                slots: [] as typeof customizeSessions[number]['slots'],
              }))
          ).map((session) => {
            const assignedRoutine = canCustomizeAdvanced
              ? routineAssignments.find((item) => item.dayIndex === session.day_index)
              : undefined;
            return (
              <View key={session.day_index} style={styles.session}>
                <Text style={styles.sessionTitle}>
                  {dayLabel(session.day_index)} · {sessionFocusName(session.focus)}
                </Text>
                {canCustomizeAdvanced && (
                  <View style={styles.routinePicker} testID={`day-routine-picker-${session.day_index}`}>
                    <Text style={styles.slotTitle}>Day source</Text>
                    <View style={styles.wrap}>
                      <Chip
                        wrap
                        label="Generated day"
                        selected={assignedRoutine === undefined}
                        onPress={() => assignRoutineDay(session.day_index, null)}
                      />
                      {routineDayOptions.map((opt) => (
                        <Chip
                          key={opt.key}
                          wrap
                          label={opt.label}
                          selected={assignedRoutine?.routineTemplateId === opt.routineTemplateId
                            && assignedRoutine?.routineDayIndex === opt.routineDayIndex}
                          onPress={() => assignRoutineDay(session.day_index, {
                            dayIndex: session.day_index,
                            routineTemplateId: opt.routineTemplateId,
                            routineDayIndex: opt.routineDayIndex,
                          })}
                        />
                      ))}
                    </View>
                  </View>
                )}
                {assignedRoutine !== undefined ? (
                  <View style={styles.doseGroup}>
                    <Text style={styles.caption}>
                      Using saved routine for Weeks 1–3 (deload scaled automatically in Week 4).
                    </Text>
                    {session.slots.map((slot) => {
                      const movement = movements.find((item) => item.movement_id === slot.movement_id);
                      return (
                        <Text key={slot.slot_index} style={styles.caption}>
                          {movement?.name ?? `Movement ${slot.movement_id}`} — {slot.sets}×{slot.reps} @ RPE {slot.target_rpe}
                        </Text>
                      );
                    })}
                  </View>
                ) : (
                  session.slots.map((slot) => {
                    const movement = movements.find((item) => item.movement_id === slot.movement_id);
                    if (movement === undefined) return null;
                    const selectedId = preferences.find((item) =>
                      item.dayIndex === session.day_index && item.slotIndex === slot.slot_index)?.movementId ?? slot.movement_id;
                    const accessContext = accessContextForBlockFocus(session.focus as BlockFocus);
                    // Only choices the generator will place on this day (a sparring
                    // round belongs on a BJJ day only).
                    const choices = movements.filter((item) => item.pattern === movement.pattern
                      && availableIdsByContext[accessContext].has(item.movement_id)
                      && movementFitsFocusDay(item, session.focus as BlockFocus));
                    const ov = slotOverrides.find(
                      (item) => item.dayIndex === session.day_index && item.slotIndex === slot.slot_index,
                    );
                    const setsVal = ov?.sets ?? slot.sets;
                    const repsVal = ov?.reps ?? slot.reps;
                    const rpeVal = ov?.targetRpe ?? slot.target_rpe;
                    return (
                      <View key={slot.slot_index} style={styles.slot}>
                        <CustomizeSlot
                          testID={`customize-slot-${session.day_index}-${slot.slot_index}`}
                          pattern={movement.pattern}
                          choices={choices}
                          selectedId={selectedId}
                          onChoose={(movementId) => chooseMovement(session.day_index, slot.slot_index, movement.pattern as TrainingProgramMovementPreference['pattern'], movementId)}
                        />
                        {canCustomizeAdvanced && (
                          <View style={styles.doseGroup}>
                            <DoseStepper
                              testID={`slot-sets-${session.day_index}-${slot.slot_index}`}
                              label="Sets"
                              value={setsVal}
                              min={1}
                              max={10}
                              step={1}
                              onChange={(next) => updateSlotOverride(session.day_index, slot.slot_index, { sets: next })}
                            />
                            <DoseStepper
                              testID={`slot-reps-${session.day_index}-${slot.slot_index}`}
                              label="Reps"
                              value={repsVal}
                              min={1}
                              max={30}
                              step={1}
                              onChange={(next) => updateSlotOverride(session.day_index, slot.slot_index, { reps: next })}
                            />
                            <DoseStepper
                              testID={`slot-rpe-${session.day_index}-${slot.slot_index}`}
                              label="Target RPE"
                              value={rpeVal}
                              min={5.0}
                              max={effectiveRpeCap}
                              step={0.5}
                              onChange={(next) => updateSlotOverride(session.day_index, slot.slot_index, { targetRpe: next })}
                            />
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            );
          })}
        </View>
      )}
      {(profile.training_age === 'advanced' || profile.training_age === 'elite') && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Effort cap</Text>
          <View style={styles.wrap}>
            <Chip
              label="RPE 9.0 (default)"
              selected={draftBaseRpeCap < 9.5}
              onPress={() => setRpeCapOverride(9.0)}
            />
            <Chip
              testID="program-rpe-cap-9-5"
              label="RPE 9.5"
              selected={draftBaseRpeCap >= 9.5}
              onPress={() => setRpeCapOverride(draftBaseRpeCap >= 9.5 ? 9.0 : 9.5)}
            />
          </View>
        </View>
      )}
      </Disclosure>

      {(localError ?? previewResult.error ?? storeError) !== null && (
        <Text style={styles.error}>{localError ?? previewResult.error ?? storeError}</Text>
      )}
      {progressionSummary.length > 0 && (
        <View style={styles.card} testID="weekly-progression-summary">
          <Text style={styles.sectionTitle}>How the weeks progress</Text>
          <View testID="program-week-changes">
            {weekChanges.map((line) => (
              <Text key={line} style={styles.caption}>{line}</Text>
            ))}
          </View>
          {progressionSummary.map((line, index) => (
            <Text key={`${index}:${line}`} style={styles.caption}>{line}</Text>
          ))}
        </View>
      )}
      {sessionTime !== null && (
        <View style={styles.card} testID="session-time-card"
          accessibilityRole={sessionTime.conflicts.length > 0 ? 'alert' : undefined}>
          <Text style={styles.sectionTitle}>Time in each session</Text>
          <Text style={styles.caption} testID="session-time-summary">
            {`Each session counts preparation (${sessionTime.preparationMin} min), your sets, rest and changeovers inside your ${sessionTime.capMin}-minute limit. The longest session is about ${Math.ceil(sessionTime.longestMin)} minutes.`}
          </Text>
          {profile.training_age === 'beginner' && (
            <Text style={styles.caption} testID="session-time-beginner">
              {`Beginner sessions are kept short on purpose: about ${Math.max(1, Math.ceil(sessionTime.liftingMin))} minutes of lifting, plus ${sessionTime.preparationMin} minutes of preparation.`}
            </Text>
          )}
          {sessionTime.trimmed && (
            <Text style={styles.caption} testID="session-time-trimmed">
              Some sets were reduced so sessions fit your limit. Preparation was not shortened below its minimum.
            </Text>
          )}
          {sessionTime.conflicts.map((conflict) => (
            <Text key={conflict} style={styles.error} testID="session-time-conflict">{conflict}</Text>
          ))}
          {sessionTime.conflicts.length > 0 && sessionTime.alternatives.length > 0 && (
            <View style={styles.alternatives} testID="session-time-alternatives">
              <Text style={styles.caption}>
                {editing
                  ? 'Choose one to redraw the plan. Nothing is saved until you save preferences.'
                  : 'Choose one to redraw the plan. Nothing is saved until you create it.'}
              </Text>
              {sessionTime.alternatives.map((alternative) => (
                <SecondaryButton
                  key={`${alternative.kind}:${alternative.capMin}`}
                  label={alternativeLabel(alternative)}
                  onPress={() => chooseAlternative(alternative)}
                />
              ))}
            </View>
          )}
          {sessionCapOverride !== null && (
            <View style={styles.alternatives} testID="session-time-draft">
              <Text style={styles.caption}>
                {editing
                  ? `This plan uses ${sessionCapOverride}-minute sessions. Your profile says ${profile.session_duration_cap_min}. Save future preferences saves ${sessionCapOverride} minutes as your session length.`
                  : `This plan uses ${sessionCapOverride}-minute sessions. Your profile says ${profile.session_duration_cap_min}. Create program saves ${sessionCapOverride} minutes as your session length.`}
              </Text>
              <SecondaryButton
                label={`Back to ${profile.session_duration_cap_min} minutes`}
                onPress={() => setSessionCapOverride(null)}
              />
            </View>
          )}
        </View>
      )}
      {/* Work order 3: what focus, goals, sport and sport workload change in
          THIS plan, and what they cannot — the generator's own words. */}
      {previewResult.preview?.plan !== undefined && (
        <EmphasisReportCard
          report={previewResult.preview.plan.emphasis ?? null}
          emptyText={NO_EMPHASIS_EXPLANATION}
          testID="program-emphasis"
        />
      )}
      {rankingNotes.length > 0 && (
        <View style={styles.card} testID="ranking-notes-card">
          <Text style={styles.sectionTitle}>Coach decisions in this plan</Text>
          {rankingNotes.map((note) => (
            <Text key={note} style={styles.caption}>{note}</Text>
          ))}
        </View>
      )}
      {previewResult.preview !== null && (
        <View style={styles.card} testID="program-presave-scope">
          <Text style={styles.sectionTitle}>Before you save</Text>
          <Text style={styles.caption}>
            {`Scope: ${editing ? 'Future blocks' : `New program (${previewResult.preview.plannedBlockCount} ${previewResult.preview.plannedBlockCount === 1 ? 'block' : 'blocks'})`}`}
          </Text>
          <Text style={styles.caption}>
            {`Affected dates: ${
              editing && block != null
                ? `After ${formatAthleteDate(addDaysIso(block.startDate, 27))} · review boundary ${formatAthleteDate(previewResult.preview.plannedEndDate)}`
                : `${formatAthleteDate(previewResult.preview.startDate)} · review boundary ${formatAthleteDate(previewResult.preview.plannedEndDate)}`
            }`}
          </Text>
          <Text style={styles.caption}>
            {`Unchanged work: ${
              editing && block != null
                ? `Current fixed block (${formatAthleteDate(block.startDate)} – ${formatAthleteDate(addDaysIso(block.startDate, 27))}) and logged workouts stay unchanged.`
                : 'Logged workouts stay unchanged. Future blocks require confirmation.'
            }`}
          </Text>
        </View>
      )}
      <Text style={styles.caption}>
        {editing
          ? (block != null
            ? 'Your current block stays as it is. These choices apply to future blocks, except a change of training days also updates the weekly-day limit used for current targets.'
            : 'These choices apply to future blocks.')
          : `Program starts ${today}. Future blocks require confirmation.`}
      </Text>
    </KeyboardAwareScrollView>
    {/* The actions stay on screen below the plan: reaching them never takes
        scrolling past the whole generated week (issue #38). The blocking
        requirement sits beside the button it disables. */}
    <View style={[styles.actions, largeText && styles.actionsLargeText]} testID="program-setup-actions">
      {missingRequirement !== null && (
        <Text style={styles.caption} accessibilityLiveRegion="polite">
          {missingRequirement}
        </Text>
      )}
      <PrimaryButton label={editing ? 'Save future preferences' : 'Create program'} fullWidth onPress={confirm}
        disabled={input === null || previewResult.preview === null
          || (sessionTime !== null && sessionTime.conflicts.length > 0)} />
      {onCancel !== undefined && <SecondaryButton label="Cancel" fullWidth onPress={onCancel} />}
    </View>
    </View>
  );
}

// Android issue #216: slots were headed by the raw pattern code ("PUSH H") and
// listed every allowed movement, 20 or more chips each. A slot now has a plain
// title, starts with its current choice and a few alternatives, and "Show all"
// opens the rest. Which movements are allowed is unchanged.
const SLOT_TITLE: Record<string, string> = {
  squat: 'Squat',
  hinge: 'Hip hinge',
  lunge: 'Lunge',
  push_h: 'Horizontal push (bench, push-up)',
  pull_h: 'Horizontal pull (rows)',
  push_v: 'Vertical push (overhead)',
  pull_v: 'Vertical pull (pull-up, pulldown)',
  carry: 'Carry',
  rotation: 'Core and trunk',
  isolation: 'Isolation (single joint)',
  locomotion: 'Locomotion',
};

export const slotTitle = (pattern: string): string =>
  SLOT_TITLE[pattern] ?? pattern.replace(/_/g, ' ');

/** Alternatives shown after the current choice before "Show all". */
export const COLLAPSED_ALTERNATIVES = 4;

interface CustomizeSlotProps {
  testID: string;
  pattern: string;
  choices: readonly { movement_id: number; name: string }[];
  selectedId: number;
  onChoose: (movementId: number) => void;
}

function CustomizeSlot({ testID, pattern, choices, selectedId, onChoose }: CustomizeSlotProps): React.JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const current = choices.filter((choice) => choice.movement_id === selectedId);
  const others = choices.filter((choice) => choice.movement_id !== selectedId);
  const collapsible = others.length > COLLAPSED_ALTERNATIVES;
  const shown = [...current, ...(showAll || !collapsible ? others : others.slice(0, COLLAPSED_ALTERNATIVES))];
  return (
    <View testID={testID} style={styles.slot}>
      <Text style={styles.slotTitle}>{slotTitle(pattern)}</Text>
      <View style={styles.wrap}>
        {shown.map((choice) => (
          <Chip key={choice.movement_id} wrap label={choice.name} selected={selectedId === choice.movement_id}
            onPress={() => onChoose(choice.movement_id)} />
        ))}
      </View>
      {collapsible && (
        <Pressable accessibilityRole="button" onPress={() => setShowAll((open) => !open)}
          testID={`${testID}-show-all`} style={styles.showAll}>
          <Text style={styles.showAllText}>{showAll ? 'Show fewer' : `Show all (${choices.length})`}</Text>
        </Pressable>
      )}
    </View>
  );
}

interface DoseStepperProps {
  testID: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}

function DoseStepper({ testID, label, value, min, max, step, onChange }: DoseStepperProps): React.JSX.Element {
  const canDecrease = value > min;
  const canIncrease = value < max;
  const adjust = (delta: number): void => {
    const next = Math.max(min, Math.min(max, Math.round((value + delta) * 10) / 10));
    onChange(next);
  };
  return (
    <View testID={testID} style={styles.doseRow}>
      <Text style={styles.doseLabel}>{label}</Text>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          disabled={!canDecrease}
          onPress={() => adjust(-step)}
          style={[styles.stepperButton, !canDecrease && styles.stepperButtonDisabled]}
        >
          <Text style={styles.stepperBtnText}>-</Text>
        </Pressable>
        <Text style={styles.stepperValue}>{String(value)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
          disabled={!canIncrease}
          onPress={() => adjust(step)}
          style={[styles.stepperButton, !canIncrease && styles.stepperButtonDisabled]}
        >
          <Text style={styles.stepperBtnText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.ink0 },
  scroll: { flex: 1 },
  content: { padding: theme.space[5], gap: theme.space[4] },
  contentLargeText: { paddingHorizontal: theme.space[4], paddingVertical: theme.space[3], gap: theme.space[3] },
  actions: {
    paddingHorizontal: theme.space[5], paddingVertical: theme.space[3], gap: theme.space[2],
    borderTopWidth: 1, borderTopColor: theme.color.line, backgroundColor: theme.color.ink0,
  },
  actionsLargeText: {
    paddingHorizontal: theme.space[4], paddingVertical: theme.space[2],
  },
  eyebrow: { color: theme.color.textLow, fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  title: { color: theme.color.textHi, fontSize: 30, fontWeight: '800', textTransform: 'capitalize' },
  body: { color: theme.color.textMid, fontSize: 15, lineHeight: 22 },
  alternatives: { gap: theme.space[2] },
  card: { backgroundColor: theme.color.ink1, borderWidth: 1, borderColor: theme.color.line, padding: theme.space[4], gap: theme.space[3] },
  sectionTitle: { color: theme.color.textHi, fontSize: 17, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  caption: { color: theme.color.textLow, fontSize: 12, lineHeight: 18 },
  notice: { color: theme.color.textMid, fontSize: 13, lineHeight: 19 },
  input: { minHeight: 48, borderWidth: 1, borderColor: theme.color.line, color: theme.color.textHi, paddingHorizontal: 12, fontSize: 16 },
  session: { borderTopWidth: 1, borderTopColor: theme.color.line, paddingTop: 12, gap: 10 },
  sessionTitle: { color: theme.color.textHi, fontSize: 15, fontWeight: '800', textTransform: 'capitalize' },
  slot: { gap: 6 },
  slotTitle: { color: theme.color.textMid, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  error: { color: theme.color.textHi, borderLeftWidth: 3, borderLeftColor: theme.color.textHi, paddingLeft: 10 },
  explainerBox: {
    marginTop: theme.space[2],
    paddingTop: theme.space[3],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
    gap: 4,
  },
  explainerText: {
    color: theme.color.textHi,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  explainerFooter: {
    color: theme.color.textLow,
    fontSize: 13,
    lineHeight: 18,
    fontStyle: 'italic',
  },
  dayRowsContainer: {
    marginTop: theme.space[2],
    gap: theme.space[3],
  },
  dayRow: {
    paddingTop: theme.space[2],
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
    gap: 6,
  },
  dayRowTitle: {
    color: theme.color.textHi,
    fontSize: 14,
    fontWeight: '700',
  },
  focusChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  anchorRow: {
    gap: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
  },
  anchorName: {
    color: theme.color.textHi,
    fontSize: 13,
    fontWeight: '700',
  },
  showAll: { minHeight: 56, justifyContent: 'center', alignSelf: 'flex-start' },
  showAllText: { color: theme.color.textHi, fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
  routinePicker: { gap: 6 },
  doseGroup: { gap: 6, paddingTop: 4 },
  doseRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  doseLabel: { color: theme.color.textMid, fontSize: 13, fontWeight: '600' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepperButton: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.chip,
  },
  stepperButtonDisabled: { opacity: 0.4 },
  stepperBtnText: { color: theme.color.textHi, fontSize: 18, fontWeight: '700' },
  stepperValue: { color: theme.color.textHi, fontSize: 15, fontWeight: '700', minWidth: 32, textAlign: 'center' },
});
