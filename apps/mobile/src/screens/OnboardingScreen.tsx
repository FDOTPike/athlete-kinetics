/**
 * OnboardingScreen.tsx — first-run questionnaire, program-quality edition.
 *
 * The interview a real coach gives a new athlete. EIGHT screens for everyone:
 * welcome, goal, focus ("Is there an area that you want to work on?"),
 * experience, weekly logistics (days AND session length together), equipment
 * (presets first, customization collapsed until asked), limitations (one
 * explicit no/yes), review. The focus screen was added deliberately by the
 * owner (coaching work order 2, 2026-10-02) to the earlier seven-screen flow.
 *
 * One further screen appears ONLY when it is relevant: the detailed-target
 * screen, shown when the athlete says they have a specific target. An athlete
 * who skips it trains with the focus alone.
 *
 * The programming-science decisions that used to be screens (effort ceiling,
 * energy focus, load preference) ride the REVIEW screen as disclosed coach
 * defaults with an optional fine-tuning area: they are shown honestly, stay
 * editable later in the ATHLETE tab, and no longer tax every first run. A
 * beginner never sees the load choice at all — coach auto, with the
 * first-use explanation — per WO_FOUR_MODE_LOAD.
 *
 * Answers are held in a local draft and committed in a SINGLE
 * completeOnboarding() call — no partial profiles can ever be persisted by an
 * abandoned wizard, and Android back navigation only walks the draft back.
 *
 * Law 1: Zero hex literals in screen files — use theme tokens.
 * Law 2: Selected cards/chips = inverted white fill (textHi fill, ink0 text). NOT chalk.
 * Law 3: Zero red/amber/green anywhere.
 * Law 4: Touch targets >= 56pt.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  BIG4_LIFTS,
  DEFAULT_PROFILE,
  EQUIPMENT_ITEMS,
  EQUIPMENT_PRESETS,
  STANDARD_EQUIPMENT_ITEMS,
  SPECIALIST_EQUIPMENT_ITEMS,
  OBJECTIVES,
  TRAINING_AGES,
  defaultLoadPreference,
  transitionLoadPreference,
  effortCue,
  effectiveRpeCeiling,
  type EquipmentItem,
  type LoadPreference,
  type Objective,
  type TrainingAge,
  type UserProfile,
  validateSmartGoal,
  validateSportProfile,
} from '@ak/inference';
import { theme } from '../theme/theme';
import KeyboardAwareScrollView, { DEFAULT_KEYBOARD_EXTRA_SCROLL_HEIGHT } from '../components/KeyboardAwareScrollView';
import InfoTip from '../components/InfoTip';
import { useStore } from '../state/useStore';
import { anchorDisplayName } from '../state/priorExperience';
import { useSubViewBack } from '../navigation/navigation';
import { CompactDescription, Chip, Stepper, QuietAction, PrimaryButton } from '../components/ui';
import { OneRmRow, oneRmKeptKg, parseOneRmText } from '../components/OneRmRow';
import {
  BALANCED_FOCUS_DRAFT,
  EMPTY_GOAL_FIELDS,
  FocusPicker,
  GoalEditor,
  focusDraftSummary,
  goalDraftFromFields,
  localIsoToday,
  GOAL_EXERCISE_METRICS,
  type FocusDraft,
  type GoalFields,
} from '../components/FocusGoalFields';
import {
  EMPTY_SPORT_FIELDS,
  SPORT_QUESTION,
  SportEditor,
  sportDraftFromFields,
  sportFieldsSummary,
  type SportFieldsState,
} from '../components/SportFields';
import { IS_BETA_BUILD } from '../config/features';

// ---------------------------------------------------------------------------
// Copy: plain-language labels + one-liners for every enum the wizard shows.
// ---------------------------------------------------------------------------
export const OBJECTIVE_COPY: Record<Objective, { label: string; blurb: string }> = {
  strength: { label: 'GET STRONGER', blurb: 'Lift heavier on the big lifts' },
  hypertrophy: { label: 'BUILD MUSCLE', blurb: 'Size first, the numbers follow' },
  power: { label: 'GET EXPLOSIVE', blurb: 'Speed and force for sport' },
  endurance: { label: 'LAST LONGER', blurb: 'Engine work, higher reps' },
  gpp: { label: 'ALL-ROUND FITNESS', blurb: 'Strong, capable, ready for anything' },
  hybrid: { label: 'STRENGTH + GRAPPLING', blurb: 'Lift heavy and keep mat time first' },
  rehab: { label: 'RETURN TO TRAINING', blurb: 'Coming back carefully, no diagnosis' },
  weight_loss: { label: 'WEIGHT-LOSS SUPPORT', blurb: 'Stay active and keep your muscle' },
};

export const OBJECTIVE_LABEL: Record<Objective, string> = {
  strength: OBJECTIVE_COPY.strength.label,
  hypertrophy: OBJECTIVE_COPY.hypertrophy.label,
  power: OBJECTIVE_COPY.power.label,
  endurance: OBJECTIVE_COPY.endurance.label,
  gpp: OBJECTIVE_COPY.gpp.label,
  hybrid: OBJECTIVE_COPY.hybrid.label,
  rehab: OBJECTIVE_COPY.rehab.label,
  weight_loss: OBJECTIVE_COPY.weight_loss.label,
};

const AGE_COPY: Record<TrainingAge, { label: string; blurb: string }> = {
  beginner: { label: 'NEW TO THIS', blurb: 'Under a year of consistent training, or returning after a long break' },
  intermediate: { label: 'SOME MILEAGE', blurb: '1–3 years — the basic lifts feel familiar' },
  advanced: { label: 'EXPERIENCED', blurb: '3+ years of structured training' },
  elite: { label: 'COMPETITIVE', blurb: 'Competing, or training at that level' },
};

/**
 * #205: the week YOUR WEEK starts from, by experience. A prefill the athlete
 * confirms or changes on that step, applied when experience is chosen and
 * never after the athlete has edited the week. It does not change any
 * prescription by itself: the plan is built from the week the athlete saves.
 */
export const WEEK_DEFAULT_BY_AGE: Record<TrainingAge, { readonly days: number; readonly minutes: number }> = {
  beginner: { days: 3, minutes: 45 },
  intermediate: { days: 4, minutes: 60 },
  advanced: { days: 5, minutes: 75 },
  elite: { days: 6, minutes: 75 },
};

const LOAD_PREFERENCE_COPY: Record<LoadPreference, { label: string; blurb: string }> = {
  auto: { label: 'COACH SUGGESTS', blurb: 'Targets come from your numbers and history. You can always adjust before logging.' },
  manual: { label: 'I CHOOSE', blurb: 'You set every load. Coach suggestions appear as reference only.' },
};

const EQUIPMENT_LABEL: Record<EquipmentItem, string> = {
  barbell: 'BARBELL', squat_rack: 'SQUAT RACK', bench: 'BENCH', dumbbells: 'DUMBBELLS',
  kettlebell: 'KETTLEBELL', pullup_bar: 'PULL-UP BAR', nordic_bench: 'NORDIC BENCH',
  bands: 'BANDS', cable_machine: 'CABLE MACHINE', mats: 'MATS',
  boards: 'BOARDS',
};

const EQUIPMENT_DESCRIPTION: Record<EquipmentItem, string> = {
  barbell: 'A straight bar loaded with weight plates.',
  squat_rack: 'A stable rack that supports a barbell at adjustable heights.',
  bench: 'A flat or adjustable weight-training bench.',
  dumbbells: 'A pair or range of handheld free weights.',
  kettlebell: 'A handled free weight used for strength and conditioning.',
  pullup_bar: 'A fixed overhead bar for hanging and pulling movements.',
  nordic_bench: 'A bench that anchors the lower legs for Nordic curls.',
  bands: 'Elastic resistance bands in one or more strengths.',
  cable_machine: 'An adjustable pulley machine with a weight stack.',
  mats: 'Floor padding for kneeling, lying, or grappling work.',
  boards: 'Stable training boards used for supported movement variations.',
};

const PRESET_COPY = {
  full_gym: { label: 'FULL GYM', blurb: 'A broad setup with racks, free weights, cables, bands, and mats.' },
  home_basic: { label: 'HOME BASIC', blurb: 'A compact setup with dumbbells, a kettlebell, a pull-up bar, bands, and mats.' },
  minimal: { label: 'MINIMAL', blurb: 'Bands and mats only; bodyweight movements remain available.' },
} as const;

/** Plain-language read of an RPE effort cap, shown live under the stepper. */
const effortBlurb = (rpe: number): string => {
  if (rpe <= 7.0) return 'Comfortable — always plenty left in the tank.';
  if (rpe <= 8.5) return 'Hard but controlled — a couple of reps always in reserve.';
  if (rpe <= 9.5) return 'Close to the limit on the biggest days.';
  return 'True max efforts allowed. Earn this one.';
};

type StepKey =
  | 'welcome' | 'goal' | 'focus' | 'sport' | 'target' | 'experience' | 'maxes' | 'logistics' | 'equipment' | 'limits' | 'review';

interface ChoiceRowProps {
  readonly label: string;
  readonly description: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly infoTerm?: string;
  readonly accessibilityLabel?: string;
}

function ChoiceRow({
  label,
  description,
  selected,
  onSelect,
  infoTerm,
  accessibilityLabel,
}: ChoiceRowProps): React.JSX.Element {
  return (
    <CompactDescription
      label={label}
      heading={(
        <View style={styles.choiceRow}>
          <Pressable
            onPress={onSelect}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={{ selected }}
            style={({ pressed }) => [
              styles.choiceSelect,
              selected && styles.choiceSelected,
              pressed && !selected && styles.choicePressed,
            ]}
          >
            <Text style={[styles.choiceLabel, selected && styles.choiceLabelSelected]}>{label}</Text>
          </Pressable>
          {infoTerm !== undefined && <InfoTip term={infoTerm} />}
        </View>
      )}
    >
      <Text style={styles.choiceDescription}>{description}</Text>
    </CompactDescription>
  );
}

interface ReviewSectionProps {
  readonly heading: string;
  readonly description: string;
  readonly onEdit: () => void;
  readonly children?: React.ReactNode;
}

function ReviewSection({ heading, description, onEdit, children }: ReviewSectionProps): React.JSX.Element {
  return (
    <View style={styles.reviewSection}>
      <View style={styles.reviewHeadingRow}>
        <Text style={styles.reviewHeading} accessibilityRole="header">{heading}</Text>
        <Pressable
          onPress={onEdit}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${heading.toLowerCase()}`}
          style={styles.reviewEdit}
        >
          <Text style={styles.reviewEditText}>EDIT</Text>
        </Pressable>
      </View>
      <Text style={styles.reviewDescription}>{description}</Text>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
// Walk 1 (W1-15): STRENGTH + GRAPPLING found no grappling sport in the list.
// The goal itself plans the BJJ days; the sport step is for another sport.
export const HYBRID_SPORT_NOTE = 'Your Strength + Grappling goal already includes BJJ days. '
  + 'Do you also train another sport? This step is optional.';

// Walk 1 (W1-11): a blank name made every new athlete "Athlete 1", even
// beside an existing "Athlete 1". A blank name takes the first free number.
export const fallbackAthleteName = (
  athletes: readonly { id: string; name: string }[], activeId: string | null,
): string => {
  const taken = new Set(athletes.filter((a) => a.id !== activeId).map((a) => a.name.trim().toLowerCase()));
  let n = 1;
  while (taken.has(`athlete ${n}`)) n += 1;
  return `Athlete ${n}`;
};

// Walk 1 (W1-12): "1 limitation notes" read wrong.
export const limitationNotesLine = (count: number): string =>
  `${count} limitation ${count === 1 ? 'note' : 'notes'} recorded for your reference.`;

export const ONBOARDING_FOOTER_MIN_HEIGHT =
  1 + theme.space[3] + theme.touch.min + (Platform.OS === 'ios' ? theme.space[4] : theme.space[3]);

export default function OnboardingScreen(): React.JSX.Element {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.3;
  const completeOnboarding = useStore((s) => s.completeOnboarding);
  const beginOnboardingDraft = useStore((s) => s.beginOnboardingDraft);
  const loadDemoAthlete = useStore((s) => s.loadDemoAthlete);
  // A refused save must never be silent: the store explains why, and the
  // review screen shows it once the athlete has tried to finish.
  const storeError = useStore((s) => s.error);
  const athletes = useStore((s) => s.athletes);
  const activeAthleteId = useStore((s) => s.activeAthleteId);

  const registryName = athletes.find((a) => a.id === activeAthleteId)?.name ?? '';
  const [draft, setDraft] = useState<UserProfile>({
    ...DEFAULT_PROFILE,
    weekly_frequency: WEEK_DEFAULT_BY_AGE[DEFAULT_PROFILE.training_age].days,
    session_duration_cap_min: WEEK_DEFAULT_BY_AGE[DEFAULT_PROFILE.training_age].minutes,
  });
  // #205: true once the athlete changes days or minutes; from then on a change
  // of experience leaves their week alone.
  const [weekEdited, setWeekEdited] = useState(false);
  const [name, setName] = useState(registryName === 'Athlete 1' ? '' : registryName);
  const [injuryText, setInjuryText] = useState('');
  const [mobilityText, setMobilityText] = useState('');
  // The limitations gate: null = unanswered, false = "no, nothing to note",
  // true = "yes" (reveals the note fields). Choosing no clears both drafts.
  const [limitsAnswered, setLimitsAnswered] = useState<boolean | null>(null);
  // Equipment customization stays collapsed until the athlete asks for it;
  // presets come first and never grant specialist items.
  const [showCustomEquipment, setShowCustomEquipment] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  // Four-mode load selection (WO_FOUR_MODE_LOAD): the durable two-way
  // preference rides the wizard as draft state and commits in the same
  // transaction as the profile. `loadPreferenceExplicit` flips true ONLY when
  // the athlete presses a chip in the review fine-tuning area — a value that
  // came from a tier default is not explicit and re-derives on tier change.
  const [loadPreference, setLoadPreference] = useState<LoadPreference>(defaultLoadPreference(DEFAULT_PROFILE.training_age));
  const [loadPreferenceExplicit, setLoadPreferenceExplicit] = useState(false);
  // Set when a demo load was refused because real history exists; explains the
  // refusal and keeps the wizard on the current step.
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  // The draft belongs to the athlete it was started for. Captured ONCE, when
  // the interview opens, and handed back at completion: if the active athlete
  // or the store context has changed meanwhile, the save is refused.
  const [binding] = useState(() => beginOnboardingDraft());
  // Focus: nothing is assumed about the athlete, so the starting answer is
  // "balanced whole body" until they choose otherwise.
  const [focus, setFocus] = useState<FocusDraft>(BALANCED_FOCUS_DRAFT);
  const [showFocusMuscles, setShowFocusMuscles] = useState(false);
  // The detailed target is optional. Off by default: focus alone is a complete answer.
  const [wantsTarget, setWantsTarget] = useState(false);
  const [goalFields, setGoalFields] = useState<GoalFields>(EMPTY_GOAL_FIELDS);
  const [goalExerciseId, setGoalExerciseId] = useState<number | null>(null);
  // The sport questions are asked only of an athlete who says they play one.
  const [wantsSport, setWantsSport] = useState(false);
  const [sportFields, setSportFields] = useState<SportFieldsState>(EMPTY_SPORT_FIELDS);
  const movements = useStore((s) => s.movements) ?? [];
  // #217: "Have you trained these before?" Only what the athlete could declare
  // for the answers so far (the Library chip's own test); training age alone
  // declares nothing.
  const previewDeclarations = useStore((s) => s.previewPriorExperienceDeclarations);
  const movementAvailabilityRevision = useStore((s) => s.movementAvailabilityRevision);
  const [declaredAnchorIds, setDeclaredAnchorIds] = useState<readonly number[]>([]);
  const [declaredBasics, setDeclaredBasics] = useState(false);
  const declarationOptions = useMemo(
    () => (typeof previewDeclarations === 'function'
      ? previewDeclarations(draft)
      : { anchors: [], basicMovementIds: [] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewDeclarations, draft.training_age, draft.equipment_inventory, movementAvailabilityRevision],
  );
  const declaredMovementIds = [
    ...declarationOptions.anchors.filter((anchor) => declaredAnchorIds.includes(anchor.movementId)).map((anchor) => anchor.movementId),
    ...(declaredBasics ? declarationOptions.basicMovementIds : []),
  ];
  const toggleDeclaredAnchor = (movementId: number): void => setDeclaredAnchorIds((ids) =>
    (ids.includes(movementId) ? ids.filter((id) => id !== movementId) : [...ids, movementId]));
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [footerHeight, setFooterHeight] = useState(ONBOARDING_FOOTER_MIN_HEIGHT);
  // Issue #218: optional one-rep maxes, from SOME MILEAGE up. Held as the
  // value the store will keep (movement id -> kg) and written with the rest
  // of the interview, never before.
  const [maxDraft, setMaxDraft] = useState<Record<number, number>>({});
  const asksMaxes = draft.training_age !== 'beginner';
  // Review (PR 292): text typed into a max field that has not been committed
  // yet. NEXT or BACK can be tapped while the field still has focus, and the
  // field then leaves the screen with no end-of-editing event, so leaving the
  // step commits this text by the field's own rule. Any commit from the field
  // itself (end of editing, + or −) replaces it.
  const pendingMaxText = useRef<Record<number, string>>({});
  const setMax = (movementId: number, kg: number | null): void => {
    delete pendingMaxText.current[movementId];
    setMaxDraft((current) => {
      const nextDraft = { ...current };
      if (kg === null) delete nextDraft[movementId];
      else nextDraft[movementId] = oneRmKeptKg(kg);
      return nextDraft;
    });
  };
  const commitPendingMaxes = (): void => {
    const pending = Object.entries(pendingMaxText.current);
    pendingMaxText.current = {};
    if (pending.length === 0) return;
    setMaxDraft((current) => {
      const nextDraft = { ...current };
      for (const [movementId, text] of pending) {
        const kg = parseOneRmText(text);
        if (kg === null) delete nextDraft[Number(movementId)];
        else nextDraft[Number(movementId)] = oneRmKeptKg(kg);
      }
      return nextDraft;
    });
  };
  const today = localIsoToday();

  const goBack = (): void => {
    commitPendingMaxes();
    setStepIdx((i) => Math.max(0, i - 1));
  };
  useSubViewBack(stepIdx > 0, goBack);

  const patch = (p: Partial<UserProfile>): void => setDraft((d) => ({ ...d, ...p }));

  const selectTrainingAge = (age: TrainingAge): void => {
    const prior = draft.training_age;
    patch(weekEdited
      ? { training_age: age }
      : { training_age: age, weekly_frequency: WEEK_DEFAULT_BY_AGE[age].days, session_duration_cap_min: WEEK_DEFAULT_BY_AGE[age].minutes });
    setLoadPreference((current) => transitionLoadPreference(prior, age, current, loadPreferenceExplicit));
    if (age === 'beginner') setLoadPreferenceExplicit(false);
  };

  const chooseLoadPreference = (preference: LoadPreference): void => {
    setLoadPreference(preference);
    setLoadPreferenceExplicit(true);
  };

  // Eight screens for every athlete; the sport screen and the detailed-target
  // screen each join only when the athlete asked for them, and the optional
  // maxes screen joins from SOME MILEAGE up (issue #218).
  const steps: StepKey[] = useMemo(
    () => ['welcome', 'goal', 'focus', ...(wantsSport ? ['sport' as const] : []),
      ...(wantsTarget ? ['target' as const] : []),
      'experience', ...(asksMaxes ? ['maxes' as const] : []), 'logistics', 'equipment', 'limits', 'review'],
    [wantsSport, wantsTarget, asksMaxes],
  );
  const step = steps[Math.min(stepIdx, steps.length - 1)];
  const isLast = step === 'review';
  const goTo = (key: StepKey): void => setStepIdx(Math.max(0, steps.indexOf(key)));
  // EDIT on the review opens one screen; NEXT then returns to the review
  // instead of walking every later screen again (Android walk 2026-11-03,
  // ux-5). An edit that adds the sport or target screen walks into it first.
  const [editingFromReview, setEditingFromReview] = useState(false);
  const editFromReview = (key: StepKey): void => {
    setEditingFromReview(true);
    goTo(key);
  };
  const goalValidation = useMemo(
    () => validateSmartGoal(goalDraftFromFields(goalFields), today),
    [goalFields, today],
  );
  // A started target must be finished or explicitly skipped: a half-written
  // goal is never carried forward silently.
  const targetGateOpen = step === 'target' && !goalValidation.ok;
  const skipTarget = (): void => {
    // Removing the screen leaves the index pointing at the next one, which is
    // right mid-interview. From an EDIT started on the review the index must be
    // recomputed against the array WITHOUT this screen, or it lands one past
    // the review (a "Step 10 of 9" counter and a dead first Back).
    setWantsTarget(false);
    setGoalFields(EMPTY_GOAL_FIELDS);
    setGoalExerciseId(null);
    returnAfterReviewEditSkip('target');
  };
  const sportValidation = useMemo(
    () => validateSportProfile(sportDraftFromFields(sportFields), today),
    [sportFields, today],
  );
  // Like the target: a started sport answer is finished or explicitly skipped.
  const sportGateOpen = step === 'sport' && !sportValidation.ok;
  const skipSport = (): void => {
    setWantsSport(false);
    setSportFields(EMPTY_SPORT_FIELDS);
    returnAfterReviewEditSkip('sport');
  };
  // R5 (Round 2, ledger 0060): the limitations decision is REQUIRED. The
  // athlete cannot leave this screen — NEXT stays disabled — until they have
  // explicitly chosen Yes or No. Silence is never an answer to a safety
  // question; a skip would silently claim "no limitations" in the profile.
  const limitsGateOpen = step === 'limits' && limitsAnswered === null;
  // A15-01: a skip during an EDIT from the review must present any OTHER
  // optional answer that is still incomplete (one added moments ago on the
  // focus screen) before returning to the review; otherwise review would carry
  // an invalid answer and START TRAINING would be refused. When nothing is
  // pending, land on the review's index in the reduced array and leave edit
  // mode so NEXT walks normally.
  const returnAfterReviewEditSkip = (removed: 'sport' | 'target'): void => {
    if (!editingFromReview) return;
    const remaining = steps.filter((key) => key !== removed);
    const pending = remaining.findIndex((key) =>
      (key === 'sport' && !sportValidation.ok) || (key === 'target' && !goalValidation.ok));
    if (pending !== -1) {
      setStepIdx(pending);
      return;
    }
    setStepIdx(remaining.indexOf('review'));
    setEditingFromReview(false);
  };

  const goNext = (): void => {
    commitPendingMaxes();
    if (!editingFromReview) {
      // Relative to the step this press was rendered for, not a functional
      // update: two presses sent before a re-render advance one step, not two
      // (Android walk W7-1, issue #152).
      setStepIdx(Math.min(steps.length - 1, stepIdx + 1));
      return;
    }
    // Any later sport or target screen still unanswered comes first, even
    // when an answered one sits between (a valid sport before a new target).
    const unansweredIdx = steps.findIndex((key, i) => i > stepIdx
      && ((key === 'sport' && !sportValidation.ok) || (key === 'target' && !goalValidation.ok)));
    if (unansweredIdx !== -1) {
      setStepIdx(unansweredIdx);
      return;
    }
    setEditingFromReview(false);
    goTo('review');
  };

  /** Truthful preset state: a preset chip reads selected only when the draft
   *  inventory is exactly that preset's bundle. */
  const presetSelected = (preset: 'full_gym' | 'home_basic' | 'minimal'): boolean => {
    const bundle = EQUIPMENT_PRESETS[preset];
    return bundle.length === draft.equipment_inventory.length
      && bundle.every((item) => draft.equipment_inventory.includes(item));
  };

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

  const finish = (): void => {
    setSaveAttempted(true);
    completeOnboarding(
      { ...draft, injury_flags: parseNotes(injuryText), mobility_limits: parseNotes(mobilityText) },
      name.trim().length > 0 ? name : fallbackAthleteName(athletes, activeAthleteId),
      loadPreference,
      loadPreferenceExplicit,
      {
        binding,
        focus: { bundleId: focus.bundleId, muscles: focus.muscles },
        goal: wantsTarget ? goalDraftFromFields(goalFields) : null,
        goalMovementId: wantsTarget && GOAL_EXERCISE_METRICS.has(goalFields.metricId) ? goalExerciseId : null,
        sport: wantsSport ? sportDraftFromFields(sportFields) : null,
        // A beginner is never asked; maxes typed before switching to NEW TO
        // THIS are not saved.
        oneRepMaxes: asksMaxes
          ? Object.entries(maxDraft).map(([movementId, kg]) => ({ movementId: Number(movementId), kg }))
          : [],
        priorExperienceMovementIds: declaredMovementIds,
      },
    );
  };

  const finishWithDemo = (): void => {
    const result = loadDemoAthlete();
    if (result === 'blocked_existing_data') {
      // Existing history was preserved — stay here and say so. Onboarding is
      // NOT completed; normal setup remains available.
      setDemoNotice('Your existing training history was preserved, so the demo was not loaded. You can complete the normal setup instead.');
      return;
    }
    setDemoNotice(null);
    completeOnboarding({}, name.trim().length > 0 ? name : 'Demo Athlete', undefined, undefined, { binding });
  };

  const toggleEquipment = (item: EquipmentItem): void => {
    const owned = new Set(draft.equipment_inventory);
    if (owned.has(item)) owned.delete(item);
    else owned.add(item);
    patch({ equipment_inventory: EQUIPMENT_ITEMS.filter((i) => owned.has(i)) });
  };

  const answerLimits = (hasLimits: boolean): void => {
    setLimitsAnswered(hasLimits);
    // "No" is an explicit clearing of both draft note lists, not a skip.
    if (!hasLimits) {
      setInjuryText('');
      setMobilityText('');
    }
  };

  return (
    <View style={styles.root}>
      <View testID="onboarding-header" onTouchEnd={() => Keyboard.dismiss()}>
        <Text style={[styles.wordmark, largeText && styles.wordmarkLargeText]}>pikeMethods</Text>

        {/* Progress dots (P4 ruling: keep as-is with chalk on current dot) */}
        {/* Walk W6-7: without `accessible` Android did not expose the step. */}
        <View style={[styles.dots, largeText && styles.dotsLargeText]} accessible accessibilityRole="text" testID="onboarding-progress"
          accessibilityLabel={`Step ${stepIdx + 1} of ${steps.length}`}>
          {steps.map((k, i) => (
            <View key={k} style={[styles.dot, i === stepIdx && styles.dotActive, i < stepIdx && styles.dotDone]} />
          ))}
        </View>
      </View>

      <KeyboardAwareScrollView
        key={step}
        testID="onboarding-scroll-view"
        style={styles.body}
        contentContainerStyle={[styles.bodyContent, largeText && styles.bodyContentLargeText]}
        extraScrollHeight={DEFAULT_KEYBOARD_EXTRA_SCROLL_HEIGHT + footerHeight}
      >
        {step === 'welcome' && (
          <View>
            <Text style={[styles.h1, largeText && styles.h1LargeText]}>YOUR COACH.{'\n'}IN YOUR POCKET.{'\n'}OFFLINE.</Text>
            <Text style={[styles.p, largeText && styles.pLargeText]}>
              A few quick questions build your profile. Everything stays on this
              phone — no account, no cloud, nothing leaves the device.
            </Text>
            <Text style={[styles.fieldLabel, largeText && styles.fieldLabelLargeText]}>WHAT SHOULD I CALL YOU?</Text>
            <TextInput
              disableFullscreenUI
              style={styles.nameInput}
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              placeholderTextColor={theme.color.textLow}
              maxLength={24}
              accessibilityLabel="Your name"
            />
            {!IS_BETA_BUILD && (
              <>
                <QuietAction
                  label="Just exploring? Load the demo athlete →"
                  onPress={finishWithDemo}
                  accessibilityLabel="Skip the questionnaire and load the demo athlete"
                  style={[styles.demoLink, largeText && styles.demoLinkLargeText]}
                />
                {demoNotice !== null && (
                  <Text style={styles.p} accessibilityLiveRegion="polite">
                    {demoNotice}
                  </Text>
                )}
              </>
            )}
          </View>
        )}

        {step === 'goal' && (
          <View style={styles.cardGroup}>
            <Text style={styles.h2}>WHAT ARE WE TRAINING FOR?</Text>
            <Text style={styles.pDim}>You can change your goals at any time in Athlete Profile.</Text>
            {OBJECTIVES.map((o) => (
              <ChoiceRow
                key={o}
                label={OBJECTIVE_COPY[o].label}
                description={OBJECTIVE_COPY[o].blurb}
                selected={draft.objective === o}
                onSelect={() => patch({ objective: o })}
                accessibilityLabel={`${OBJECTIVE_COPY[o].label}. ${OBJECTIVE_COPY[o].blurb}`}
              />
            ))}
          </View>
        )}

        {step === 'focus' && (
          <View>
            <FocusPicker
              value={focus}
              onChange={setFocus}
              showMuscles={showFocusMuscles}
              onToggleMuscles={() => setShowFocusMuscles((visible) => !visible)}
            />
            <Text style={styles.fieldLabel}>A SPORT? (OPTIONAL)</Text>
            {draft.objective === 'hybrid' && (
              <Text style={styles.pDim} testID="onboarding-hybrid-sport-note">
                {HYBRID_SPORT_NOTE}
              </Text>
            )}
            <Chip
              testID="onboarding-wants-sport"
              wrap
              label="I PLAY OR COMPETE IN A SPORT — plan the gym around it"
              selected={wantsSport}
              onPress={() => setWantsSport((value) => !value)}
              accessibilityLabel={wantsSport
                ? 'I play or compete in a sport. One more screen will ask about it.'
                : 'I play or compete in a sport. Adds one screen.'}
              style={styles.cardChip}
            />
            <Text style={styles.fieldLabel}>A SPECIFIC TARGET? (OPTIONAL)</Text>
            <Chip
              testID="onboarding-wants-target"
              wrap
              label="I ALSO HAVE A SPECIFIC TARGET — a number and a date I want to reach"
              selected={wantsTarget}
              onPress={() => setWantsTarget((value) => !value)}
              accessibilityLabel={wantsTarget
                ? 'I also have a specific target. One more screen will ask for it.'
                : 'I also have a specific target. Adds one screen.'}
              style={styles.cardChip}
            />
            <Text style={styles.pDim}>
              You can skip this and train with the focus only. A target can be added later in Athlete Profile.
            </Text>
          </View>
        )}

        {step === 'sport' && (
          <View>
            <Text style={styles.h2}>{SPORT_QUESTION.toUpperCase()}</Text>
            {draft.objective === 'hybrid' && (
              <Text style={styles.pDim} testID="onboarding-hybrid-sport-step-note">
                {HYBRID_SPORT_NOTE}
              </Text>
            )}
            <SportEditor fields={sportFields} onChange={setSportFields} today={today} />
            <QuietAction
              label="Skip this — plan general gym training"
              onPress={skipSport}
              accessibilityLabel="Skip the sport questions and plan general gym training"
              testID="onboarding-skip-sport"
            />
          </View>
        )}

        {step === 'target' && (
          <View>
            <Text style={styles.h2}>YOUR TARGET</Text>
            <Text style={styles.pDim}>You can change your goals at any time in Athlete Profile.</Text>
            <GoalEditor fields={goalFields} onChange={setGoalFields} today={today} trainingAge={draft.training_age}
              exercise={{ movements, movementId: goalExerciseId, onChange: setGoalExerciseId }} />
            <QuietAction
              label="Skip this — train with the focus only"
              onPress={skipTarget}
              accessibilityLabel="Skip the detailed target and train with the focus only"
              testID="onboarding-skip-target"
            />
          </View>
        )}

        {step === 'experience' && (
          <View style={styles.cardGroup}>
            <Text style={styles.h2}>HOW LONG HAVE YOU BEEN TRAINING?</Text>
            <Text style={styles.pDim}>Choose the option that feels closest. You can change it later.</Text>
            {TRAINING_AGES.map((a) => (
              <ChoiceRow
                key={a}
                label={AGE_COPY[a].label}
                description={AGE_COPY[a].blurb}
                selected={draft.training_age === a}
                onSelect={() => selectTrainingAge(a)}
                infoTerm={AGE_COPY[a].label}
                accessibilityLabel={`${AGE_COPY[a].label}. ${AGE_COPY[a].blurb}`}
              />
            ))}
          </View>
        )}

        {step === 'maxes' && (
          <View testID="onboarding-maxes-step">
            <Text style={styles.h2}>YOUR ONE-REP MAXES (OPTIONAL)</Text>
            <Text style={styles.pDim}>
              If you know the most you can lift once on any of these, enter it and SESSION shows target kilograms for that lift. Leave any blank. You can add or change them later in Profile.
            </Text>
            {BIG4_LIFTS.map(({ name: liftName, label }) => {
              const movement = movements.find((m) => m.name === liftName);
              if (movement === undefined) return null;
              return (
                <OneRmRow
                  key={liftName}
                  label={label}
                  valueKg={maxDraft[movement.movement_id]}
                  onChange={(kg) => setMax(movement.movement_id, kg)}
                  onTextChange={(text) => { pendingMaxText.current[movement.movement_id] = text; }}
                />
              );
            })}
            <QuietAction
              label="Skip for now"
              onPress={() => {
                pendingMaxText.current = {};
                setMaxDraft({});
                goNext();
              }}
              accessibilityLabel="Skip one-rep maxes for now"
              testID="onboarding-maxes-skip"
            />
          </View>
        )}

        {step === 'logistics' && (
          <View>
            <Text style={styles.h2}>YOUR WEEK</Text>
            <Stepper
              label="TRAINING DAYS PER WEEK"
              value={String(draft.weekly_frequency)}
              onDecrement={() => { setWeekEdited(true); patch({ weekly_frequency: Math.max(1, draft.weekly_frequency - 1) }); }}
              onIncrement={() => { setWeekEdited(true); patch({ weekly_frequency: Math.min(7, draft.weekly_frequency + 1) }); }}
              style={styles.stepperBlock}
            />
            <Stepper
              label="MINUTES IN A SESSION, TOPS"
              value={`${draft.session_duration_cap_min} min`}
              onDecrement={() => { setWeekEdited(true); patch({ session_duration_cap_min: Math.max(15, draft.session_duration_cap_min - 15) }); }}
              onIncrement={() => { setWeekEdited(true); patch({ session_duration_cap_min: Math.min(240, draft.session_duration_cap_min + 15) }); }}
              style={styles.stepperBlock}
            />
            {!weekEdited && (
              <Text style={styles.pDim} testID="onboarding-week-suggestion">
                {`Suggested for ${AGE_COPY[draft.training_age].label}: ${draft.weekly_frequency} days a week, up to ${draft.session_duration_cap_min} minutes each. Change it to fit your week.`}
              </Text>
            )}
            <Text style={styles.pDim}>
              Choose a week that feels manageable. A realistic ceiling beats an optimistic one. You can change this later in Athlete Profile.
            </Text>
          </View>
        )}

        {step === 'equipment' && (
          <View>
            <Text style={styles.h2}>WHAT CAN YOU GET YOUR HANDS ON?</Text>
            <View style={styles.choiceGroup}>
              {(['full_gym', 'home_basic', 'minimal'] as const).map((p) => (
                <ChoiceRow
                  key={p}
                  label={PRESET_COPY[p].label}
                  description={PRESET_COPY[p].blurb}
                  selected={presetSelected(p)}
                  onSelect={() => patch({ equipment_inventory: [...EQUIPMENT_PRESETS[p]] })}
                  infoTerm={PRESET_COPY[p].label}
                  accessibilityLabel={`${PRESET_COPY[p].label}. ${PRESET_COPY[p].blurb}`}
                />
              ))}
            </View>
            <Text style={styles.pDim}>
              Pick the closest setup. Need something more specific? Customize below.
            </Text>
            <QuietAction
              label={showCustomEquipment ? 'Hide customization' : 'Customize your setup'}
              onPress={() => setShowCustomEquipment((v) => !v)}
              accessibilityLabel={showCustomEquipment ? 'Hide equipment customization' : 'Customize equipment'}
            />
            {showCustomEquipment && (
              <View>
                <View style={styles.choiceGroup}>
                  {STANDARD_EQUIPMENT_ITEMS.map((item) => {
                    const owned = draft.equipment_inventory.includes(item);
                    return (
                      <ChoiceRow
                        key={item}
                        label={EQUIPMENT_LABEL[item]}
                        description={EQUIPMENT_DESCRIPTION[item]}
                        selected={owned}
                        onSelect={() => toggleEquipment(item)}
                        infoTerm={EQUIPMENT_LABEL[item]}
                        accessibilityLabel={`${EQUIPMENT_LABEL[item]}. ${EQUIPMENT_DESCRIPTION[item]}`}
                      />
                    );
                  })}
                </View>
                {/* Specialist equipment is a SEPARATE, explicit opt-in: no preset and
                    no default ever grants it, so movements needing it stay
                    teaching-only until it is deliberately selected here. */}
                <Text style={styles.fieldLabel} accessibilityRole="header">SPECIALIST</Text>
                <View style={styles.choiceGroup}>
                  {SPECIALIST_EQUIPMENT_ITEMS.map((item) => {
                    const owned = draft.equipment_inventory.includes(item);
                    return (
                      <ChoiceRow
                        key={item}
                        label={EQUIPMENT_LABEL[item]}
                        description={EQUIPMENT_DESCRIPTION[item]}
                        selected={owned}
                        onSelect={() => toggleEquipment(item)}
                        infoTerm={EQUIPMENT_LABEL[item]}
                        accessibilityLabel={`Specialist equipment ${EQUIPMENT_LABEL[item]}. ${EQUIPMENT_DESCRIPTION[item]}`}
                      />
                    );
                  })}
                </View>
                <Text style={styles.pDim}>
                  The coach only ever prescribes movements your equipment allows.
                  Specialist items stay off unless you turn them on.
                </Text>
              </View>
            )}
            {(declarationOptions.anchors.length > 0 || declarationOptions.basicMovementIds.length > 0) && (
              <View testID="onboarding-prior-experience">
                <Text style={styles.fieldLabel} accessibilityRole="header">HAVE YOU TRAINED THESE BEFORE? (OPTIONAL)</Text>
                <Text style={styles.pDim}>
                  Tap each one you have trained before and it can be in your plan. This is your own statement
                  about your training history, not a coaching assessment. If you leave them, your plan starts
                  with the movements that lead up to them.
                </Text>
                <View style={styles.choiceGroup}>
                  {declarationOptions.anchors.map((anchor) => (
                    <Chip
                      key={anchor.movementId}
                      wrap
                      label={`I have trained ${anchorDisplayName(anchor.name)} before`}
                      selected={declaredAnchorIds.includes(anchor.movementId)}
                      onPress={() => toggleDeclaredAnchor(anchor.movementId)}
                      accessibilityLabel={`I have trained ${anchorDisplayName(anchor.name)} before`}
                      testID={`onboarding-declare-${anchor.movementId}`}
                    />
                  ))}
                  {declarationOptions.basicMovementIds.length > 0 && (
                    <Chip
                      wrap
                      label="I have done planks, carries and bodyweight basics before"
                      selected={declaredBasics}
                      onPress={() => setDeclaredBasics((value) => !value)}
                      accessibilityLabel="I have done planks, carries and bodyweight basics before"
                      testID="onboarding-declare-basics"
                    />
                  )}
                </View>
              </View>
            )}
          </View>
        )}

        {step === 'limits' && (
          <View>
            <Text style={styles.h2}>ANY TRAINING NOTES TO RECORD?</Text>
            <Text style={styles.pDim}>
              Optional notes for your records. These notes do not change the coach&apos;s
              recommendations or replace medical advice.
            </Text>
            <View style={styles.cardGroup}>
              <Chip
                wrap
                label="NO — NOTHING TO NOTE"
                selected={limitsAnswered === false}
                onPress={() => answerLimits(false)}
                accessibilityLabel="No, nothing to note"
                style={styles.cardChip}
              />
              <Chip
                wrap
                label="YES — LET ME ADD NOTES"
                selected={limitsAnswered === true}
                onPress={() => answerLimits(true)}
                accessibilityLabel="Yes, let me add notes"
                style={styles.cardChip}
              />
            </View>
            {limitsAnswered === true && (
              <View>
                <Text style={styles.fieldLabel}>PAST INJURIES</Text>
                <Text style={styles.pDim}>One per line, like &quot;knee: old ACL repair, 2019&quot;.</Text>
                <TextInput
                  disableFullscreenUI
                  style={styles.notesInput}
                  value={injuryText}
                  onChangeText={setInjuryText}
                  multiline
                  placeholder="shoulder: dislocated 2023"
                  placeholderTextColor={theme.color.textLow}
                  accessibilityLabel="Past injuries, one per line as region colon note"
                />
                <Text style={styles.fieldLabel}>MOBILITY LIMITS</Text>
                <TextInput
                  disableFullscreenUI
                  style={styles.notesInput}
                  value={mobilityText}
                  onChangeText={setMobilityText}
                  multiline
                  placeholder="ankles: can't hit depth without heel lift"
                  placeholderTextColor={theme.color.textLow}
                  accessibilityLabel="Mobility limits, one per line as region colon note"
                />
              </View>
            )}
          </View>
        )}

        {step === 'review' && (
          <View>
            <Text style={styles.h2}>
              {name.trim().length > 0 ? `READY, ${name.trim().toUpperCase()}.` : 'READY.'}
            </Text>
            <View style={styles.reviewSections}>
              <ReviewSection
                heading="GOAL"
                description={OBJECTIVE_COPY[draft.objective].label}
                onEdit={() => editFromReview('goal')}
              />
              <ReviewSection
                heading="FOCUS"
                description={focusDraftSummary(focus)}
                onEdit={() => editFromReview('focus')}
              >
                {wantsTarget && goalValidation.ok && (
                  <View style={styles.reviewHeadingRow}>
                    <Text style={styles.reviewSupportLine} testID="onboarding-summary-target-row">
                      {`TARGET — ${goalValidation.goal.specificOutcome}: ${goalValidation.goal.baselineValue === null ? '' : `from ${goalValidation.goal.baselineValue} ${goalValidation.goal.unit} to `}${goalValidation.goal.targetValue} ${goalValidation.goal.unit}${goalValidation.goal.requestedDeadline === null ? ', no deadline' : ` by ${goalValidation.goal.requestedDeadline}`}`}
                    </Text>
                    <Pressable
                      onPress={() => editFromReview('target')}
                      accessibilityRole="button"
                      accessibilityLabel="Edit target"
                      style={styles.reviewEdit}
                    >
                      <Text style={styles.reviewEditText}>EDIT</Text>
                    </Pressable>
                  </View>
                )}
                {!wantsTarget && (
                  <Text style={styles.reviewDescription} testID="onboarding-summary-target-row">
                    No specific target — training with the focus only.
                  </Text>
                )}
              </ReviewSection>
              {wantsSport && (
                <ReviewSection
                  heading="SPORT"
                  description={sportFieldsSummary(sportFields)}
                  onEdit={() => editFromReview('sport')}
                />
              )}
              <ReviewSection
                heading="EXPERIENCE"
                description={`${AGE_COPY[draft.training_age].label}. ${AGE_COPY[draft.training_age].blurb}`}
                onEdit={() => editFromReview('experience')}
              />
              <ReviewSection
                heading="YOUR WEEK"
                description={`${draft.weekly_frequency} training days per week, up to ${draft.session_duration_cap_min} minutes each.`}
                onEdit={() => editFromReview('logistics')}
              />
              <ReviewSection
                heading="EQUIPMENT"
                description={draft.equipment_inventory.length === 0
                  ? 'No equipment selected.'
                  : draft.equipment_inventory.map((item) => EQUIPMENT_LABEL[item]).join(', ')}
                onEdit={() => editFromReview('equipment')}
              />
              <ReviewSection
                heading="TRAINING SUPPORT"
                description={(parseNotes(injuryText).length + parseNotes(mobilityText).length) > 0
                  ? limitationNotesLine(parseNotes(injuryText).length + parseNotes(mobilityText).length)
                  : 'No limitations noted. You can add or change these later.'}
                onEdit={() => editFromReview('limits')}
              >
                <Text style={styles.reviewSupportLine} testID="onboarding-summary-limits-row">
                  LIMITATIONS — {(parseNotes(injuryText).length + parseNotes(mobilityText).length) > 0
                    ? `${parseNotes(injuryText).length + parseNotes(mobilityText).length} noted`
                    : 'none noted'}
                </Text>
                <Text style={styles.reviewSupportLine} testID="onboarding-summary-loads-row">
                  {draft.training_age === 'beginner'
                    ? 'LOADS — you choose the first; next time starts from what you logged'
                    : loadPreference === 'auto'
                      ? 'LOADS — coach suggests'
                      : 'LOADS — you choose'}
                </Text>
                <View testID="onboarding-coach-defaults">
                  <Text style={styles.reviewSupportLine}>COACH DEFAULTS — EDIT ANYTIME IN ATHLETE PROFILE</Text>
                  <Text style={styles.reviewDescription}>
                    Effort ceiling {effectiveRpeCeiling(draft).toFixed(1)} — {effortBlurb(effectiveRpeCeiling(draft))}
                    {'\n'}How hard did that feel? 1 is very easy. 10 is your hardest effort.
                    {'\n'}Up to {draft.max_sessions_per_day} session{draft.max_sessions_per_day === 1 ? '' : 's'} a day
                  </Text>
                </View>

                {draft.training_age !== 'beginner' && (
                  <View style={styles.fineTune} testID="onboarding-loads-step">
                    <Text style={styles.fieldLabel}>WHO PICKS THE WEIGHTS? (OPTIONAL)</Text>
                    {(['auto', 'manual'] as const).map((p) => (
                      <Chip
                        wrap
                        key={p}
                        testID={p === 'auto' ? 'onboarding-loads-auto' : 'onboarding-loads-manual'}
                        label={`${LOAD_PREFERENCE_COPY[p].label} — ${LOAD_PREFERENCE_COPY[p].blurb}`}
                        selected={loadPreference === p}
                        onPress={() => chooseLoadPreference(p)}
                        accessibilityLabel={p === 'auto'
                          ? 'Coach suggests. Targets come from your numbers and history.'
                          : 'I choose. You set every load, with coach suggestions as reference.'}
                        style={styles.cardChip}
                      />
                    ))}
                  </View>
                )}
                {draft.training_age === 'beginner' && (
                  <Text style={styles.reviewDescription}>
                    You choose the first weight. Next time starts from what you logged. Your effort ceiling starts at {effectiveRpeCeiling(draft).toFixed(1)} and can change as your experience grows.
                  </Text>
                )}
              </ReviewSection>
            </View>

            <Text style={styles.pDim}>
              Change any of this later in Profile. Next, check your first week,
              then start on Today.
            </Text>
          </View>
        )}
      </KeyboardAwareScrollView>

      {/* Footer: BACK / NEXT or START TRAINING. On the limitations screen NEXT stays disabled
          until an explicit yes/no answer exists (R5, Round 2); the caption
          says why, so the rule is never invisible. BACK still walks the
          draft — an unanswered limitations screen only blocks going FORWARD. */}
      <View
        testID="onboarding-footer-container"
        style={styles.footerContainer}
        onLayout={(event) => {
          const measured = Math.ceil(event.nativeEvent.layout.height);
          if (measured > 0 && measured !== footerHeight) {
            setFooterHeight(measured);
          }
        }}
      >
        <View style={styles.footer} testID="onboarding-footer-row">
          <QuietAction
            label="BACK"
            onPress={goBack}
            disabled={stepIdx === 0}
            accessibilityLabel="Back"
          />
          <PrimaryButton
            label={isLast ? 'START TRAINING' : 'NEXT'}
            onPress={isLast ? finish : goNext}
            disabled={!isLast && (limitsGateOpen || targetGateOpen || sportGateOpen)}
            accessibilityLabel={isLast ? 'START TRAINING' : 'Next'}
            style={styles.footerAction}
          />
        </View>
        {isLast && saveAttempted && typeof storeError === 'string' && storeError.length > 0 && (
          <View style={styles.limitsGateNotice}>
            <Text style={styles.p} accessibilityRole="alert" testID="onboarding-save-error">
              {`Not saved. ${storeError}`}
            </Text>
          </View>
        )}
        {sportGateOpen && !sportValidation.ok && (
          <View style={styles.limitsGateNotice}>
            {sportValidation.errors[0] !== undefined && (
              <Text style={styles.p} testID="onboarding-sport-gate-missing" accessibilityLiveRegion="polite">
                {sportValidation.errors[0].message}
              </Text>
            )}
            <Text style={styles.pDim} accessibilityLiveRegion="polite">
              Finish the sport questions to continue, or choose "Skip this" to plan general gym training.
            </Text>
          </View>
        )}
        {targetGateOpen && (
          <View style={styles.limitsGateNotice}>
            {/* Issue #215: name the first missing field in the validator's words. */}
            {!goalValidation.ok && goalValidation.errors.length > 0 && (
              <Text style={styles.p} testID="onboarding-target-gate-missing" accessibilityLiveRegion="polite">
                {goalValidation.errors[0]!.message}
              </Text>
            )}
            <Text style={styles.pDim} accessibilityLiveRegion="polite">
              Finish the target to continue, or choose "Skip this" to train with the focus only.
            </Text>
          </View>
        )}
        {limitsGateOpen && (
          <View style={styles.limitsGateNotice}>
            <Text style={styles.pDim} accessibilityLiveRegion="polite">
              Choose YES or NO to continue. This records your answer; it does not
              change recommendations.
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.ink0 },
  wordmark: {
    ...theme.font.eyebrow,
    color: theme.color.textLow,
    paddingHorizontal: theme.space[4],
    paddingTop: theme.space[4],
  },
  wordmarkLargeText: {
    paddingTop: theme.space[2],
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: theme.space[2], paddingVertical: theme.space[3] },
  dotsLargeText: { paddingVertical: theme.space[1] },
  dot: { width: 8, height: 8, borderRadius: theme.radius.chip, backgroundColor: theme.color.line },
  dotActive: { backgroundColor: theme.color.chalk },
  dotDone: { backgroundColor: theme.color.textMid },
  body: { flex: 1 },
  bodyContent: { padding: theme.space[4], paddingBottom: theme.space[5] },
  bodyContentLargeText: { paddingHorizontal: theme.space[4], paddingTop: theme.space[2], paddingBottom: theme.space[6] },
  h1: { ...theme.font.title, color: theme.color.textHi, fontSize: 28, lineHeight: 36, marginBottom: theme.space[3] },
  h1LargeText: { fontSize: 24, lineHeight: 30, marginBottom: theme.space[2] },
  h2: { ...theme.font.title, color: theme.color.textHi, fontSize: 20, marginBottom: theme.space[3] },
  p: { ...theme.font.body, color: theme.color.textHi, marginBottom: theme.space[3] },
  pLargeText: { marginBottom: theme.space[2] },
  pDim: { ...theme.font.body, color: theme.color.textMid, marginBottom: theme.space[3] },
  note: { ...theme.font.body, color: theme.color.textMid, marginTop: theme.space[2] },
  fieldLabel: { ...theme.font.eyebrow, color: theme.color.textLow, marginTop: theme.space[3], marginBottom: theme.space[2] },
  fieldLabelLargeText: { marginTop: theme.space[2], marginBottom: theme.space[1] },
  nameInput: {
    backgroundColor: theme.color.ink1, borderWidth: 1, borderColor: theme.color.line, borderRadius: theme.radius.control,
    color: theme.color.textHi, ...theme.font.body, minHeight: theme.touch.min, paddingHorizontal: theme.space[3],
  },
  demoLink: { marginTop: theme.space[3], alignSelf: 'stretch' },
  demoLinkLargeText: { marginTop: theme.space[1] },
  cardGroup: { gap: theme.space[2] },
  cardChip: { marginBottom: theme.space[1] },
  choiceGroup: { gap: theme.space[2] },
  choiceRow: { flexDirection: 'row', alignItems: 'stretch', gap: theme.space[2] },
  choiceSelect: {
    flex: 1,
    minHeight: theme.touch.min,
    justifyContent: 'center',
    paddingHorizontal: theme.space[4],
    paddingVertical: theme.space[3],
    borderRadius: theme.radius.chip,
    borderWidth: 1,
    borderColor: theme.color.line,
  },
  choiceSelected: { backgroundColor: theme.color.textHi, borderColor: theme.color.textHi },
  choicePressed: { backgroundColor: theme.color.ink1 },
  choiceLabel: { ...theme.font.label, color: theme.color.textHi, flexShrink: 1 },
  choiceLabelSelected: { color: theme.color.ink0 },
  choiceDescription: { ...theme.font.body, color: theme.color.textMid, marginTop: theme.space[1], flexShrink: 1 },
  stepperBlock: { marginBottom: theme.space[4] },
  notesInput: {
    backgroundColor: theme.color.ink1, borderWidth: 1, borderColor: theme.color.line, borderRadius: theme.radius.control,
    color: theme.color.textHi, ...theme.font.body, minHeight: 88, padding: theme.space[3], textAlignVertical: 'top',
  },
  fineTune: { marginBottom: theme.space[3] },
  limitsGateNotice: { paddingHorizontal: theme.space[3], paddingBottom: theme.space[2] },
  reviewSections: { gap: theme.space[3], marginBottom: theme.space[4] },
  reviewSection: {
    backgroundColor: theme.color.ink1, borderWidth: 1, borderColor: theme.color.line, borderRadius: theme.radius.control,
    padding: theme.space[4], gap: theme.space[2],
  },
  reviewHeadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.space[2] },
  reviewHeading: { ...theme.font.eyebrow, color: theme.color.textHi, flexShrink: 1 },
  reviewDescription: { ...theme.font.body, color: theme.color.textMid },
  reviewSupportLine: { ...theme.font.body, color: theme.color.textHi, fontWeight: '600', flexShrink: 1 },
  reviewEdit: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewEditText: { ...theme.font.label, color: theme.color.textHi },
  footerContainer: {
    backgroundColor: theme.color.ink0,
  },
  footerAction: { flexShrink: 1 },
  footer: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: theme.space[2], padding: theme.space[3],
    paddingBottom: Platform.OS === 'ios' ? theme.space[4] : theme.space[3],
    borderTopWidth: 1, borderTopColor: theme.color.line,
  },
});
