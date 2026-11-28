/**
 * movementAutonomyAndGrips.ts — non-blocking readiness/prerequisite guidelines
 * (MA-01..MA-07), grip & stance presets (GS-01..GS-07), built-in lift-class
 * priority warm-ups, tight-area conditioning add-ons, and end-of-session core
 * finishers (CF-01..CF-04).
 *
 * Pure: no clock, no storage, no randomness. All strings are pinned to
 * docs/audits/warmup-presets/RATIFIED_WARMUP_PRESETS_MANIFEST.md.
 */
import type { DifficultyRating, MovementPattern, TrainingAge } from './types';
import { isDifficultyAllowed } from './tierPolicy';
import {
  buildPreparationProtocol,
  type PreparationProtocol,
} from './preparationPolicy';
import {
  WARMUP_PURPOSE_LABEL,
  buildPersonalisedPreparationProtocol,
  type PersonalisedPreparationInput,
  type WarmupPreset,
  type WarmupPresetDraft,
  type WarmupPresetItem,
  type WarmupPresetItemDraft,
} from './warmupPresets';

// ---------------------------------------------------------------------------
// 1. Movement Autonomy & Readiness Guidelines (MA-01 .. MA-07)
// ---------------------------------------------------------------------------

export const FRONT_SQUAT_FAMILY_MOVEMENT_IDS: readonly number[] = [8, 205, 208, 48, 81];
const FRONT_SQUAT_FAMILY_SET: ReadonlySet<number> = new Set(FRONT_SQUAT_FAMILY_MOVEMENT_IDS);

const LOWER_BODY_PATTERNS: ReadonlySet<MovementPattern> = new Set([
  'squat',
  'hinge',
  'lunge',
  'carry',
  'locomotion',
]);

export const MOVEMENT_AUTONOMY_COPY = {
  'MA-01': 'READINESS & PREREQUISITE GUIDELINES',
  'MA-02':
    'Coach auto-plans reserve this movement for later stages, but you, your coach, or your physio can include it now. Check these readiness benchmarks before loading heavy:',
  'MA-03': 'Mobility benchmarks',
  'MA-04': 'Core & trunk requirements',
  'MA-05': 'Hip & lower-body requirements',
  'MA-06': 'Upper-body & shoulder requirements',
  'MA-07': {
    frontSquat: {
      mobility:
        'Comfortable ankle dorsiflexion (knees track past toes with heels flat), thoracic extension, and shoulder external rotation (or choose Cross-arm, Straps, or Zombie grip below).',
      core:
        'Hold a braced Front Plank for 30–45 seconds and keep the ribcage stacked without upper-back rounding under an anterior load.',
      lower:
        'Controlled Goblet Squat or Bodyweight Squat to parallel depth (3 × 8–10 reps) with whole-foot pressure and stable knee tracking.',
    },
    general: {
      mobility:
        'Own the full pain-free range of motion with an unloaded bar or light dumbbell first.',
      core:
        'Maintain a 360-degree trunk brace from unrack or setup through the sticking point without losing spinal position.',
      control:
        'Demonstrate 2–3 controlled sets of 8–10 reps on the bodyweight or dumbbell regression before adding heavy barbell load.',
    },
  },
} as const;

export interface MovementReadinessSection {
  readonly label: string;
  readonly body: string;
}

export interface MovementReadinessGuidelines {
  readonly heading: string;
  readonly intro: string;
  readonly sections: readonly MovementReadinessSection[];
}

export function getMovementReadinessGuidelines(input: {
  readonly movementId: number;
  readonly pattern: MovementPattern;
  readonly difficulty?: DifficultyRating;
  readonly beginnerOk?: boolean;
  readonly trainingAge: TrainingAge;
  readonly alwaysIncludeFamilyBenchmarks?: boolean;
}): MovementReadinessGuidelines | null {
  const isFrontSquatFamily = FRONT_SQUAT_FAMILY_SET.has(input.movementId);
  const tierElevated = !isDifficultyAllowed(
    input.trainingAge,
    input.difficulty,
    Boolean(input.beginnerOk),
    'weight_room',
    false,
    'auto',
  );

  if (
    isFrontSquatFamily
    && (input.trainingAge !== 'elite' || input.alwaysIncludeFamilyBenchmarks === true || tierElevated)
  ) {
    return {
      heading: MOVEMENT_AUTONOMY_COPY['MA-01'],
      intro: MOVEMENT_AUTONOMY_COPY['MA-02'],
      sections: [
        { label: MOVEMENT_AUTONOMY_COPY['MA-03'], body: MOVEMENT_AUTONOMY_COPY['MA-07'].frontSquat.mobility },
        { label: MOVEMENT_AUTONOMY_COPY['MA-04'], body: MOVEMENT_AUTONOMY_COPY['MA-07'].frontSquat.core },
        { label: MOVEMENT_AUTONOMY_COPY['MA-05'], body: MOVEMENT_AUTONOMY_COPY['MA-07'].frontSquat.lower },
      ],
    };
  }

  if (!tierElevated) return null;

  return {
    heading: MOVEMENT_AUTONOMY_COPY['MA-01'],
    intro: MOVEMENT_AUTONOMY_COPY['MA-02'],
    sections: [
      { label: MOVEMENT_AUTONOMY_COPY['MA-03'], body: MOVEMENT_AUTONOMY_COPY['MA-07'].general.mobility },
      { label: MOVEMENT_AUTONOMY_COPY['MA-04'], body: MOVEMENT_AUTONOMY_COPY['MA-07'].general.core },
      {
        label: LOWER_BODY_PATTERNS.has(input.pattern)
          ? MOVEMENT_AUTONOMY_COPY['MA-05']
          : MOVEMENT_AUTONOMY_COPY['MA-06'],
        body: MOVEMENT_AUTONOMY_COPY['MA-07'].general.control,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// 2. Grip & Stance Presets (GS-01 .. GS-07)
// ---------------------------------------------------------------------------

export const GRIP_PRESET_IDS = [
  'front_rack',
  'cross_arm',
  'straps',
  'zombie',
  'standard_anterior',
  'counterbalance_reach',
  'high_bar',
  'low_bar',
] as const;
export type GripPresetId = (typeof GRIP_PRESET_IDS)[number];

export const STANCE_PRESET_IDS = ['standard', 'narrow', 'wide', 'heel_elevated'] as const;
export type StancePresetId = (typeof STANCE_PRESET_IDS)[number];

export interface GripPresetOption {
  readonly id: GripPresetId;
  readonly label: string;
  readonly description: string;
}

export interface StancePresetOption {
  readonly id: StancePresetId;
  readonly label: string;
  readonly description: string;
}

export const GRIP_STANCE_COPY = {
  'GS-01': 'GRIP & STANCE VARIATION',
  'GS-02':
    'Official preview shows the standard front-rack position. Select a grip or stance preset below to tailor setup cues for your mobility and levers.',
  'GS-03': 'Grip / hold preset',
  'GS-04': [
    {
      id: 'front_rack',
      label: 'Front rack (clean grip)',
      description:
        'Fingertips or hands under the bar on the front deltoids with elbows high and forward. Best carryover to cleans and overhead pressing; requires wrist, lat, and thoracic mobility.',
    },
    {
      id: 'cross_arm',
      label: 'Arms-crossed',
      description:
        'Forearms crossed over the bar pinning it to the front shoulders with elbows level. Removes wrist-extension strain while keeping upright quad and trunk demand.',
    },
    {
      id: 'straps',
      label: 'Front rack with straps',
      description:
        'Lifting straps looped around the bar and held with neutral wrists as the elbows drive high. Bypasses wrist tightness while keeping clean-rack upper-back mechanics.',
    },
    {
      id: 'zombie',
      label: 'Zombie hold (arms straight out)',
      description:
        'Arms extended straight out in front at shoulder height with no hand assistance on the bar. Enforces an upright torso, strong anterior core/upper-back bracing, and an honest mid-foot bar path.',
    },
  ] as readonly GripPresetOption[],
  'GS-05': [
    {
      id: 'standard_anterior',
      label: 'Standard rack / cradle',
      description:
        'Default implement hold shown in the movement instructions (goblet horns/cup, double-bell front rack, or padded elbow crooks).',
    },
    {
      id: 'counterbalance_reach',
      label: 'Slightly extended / high-brace hold',
      description:
        'Holds the load slightly further forward or higher on the chest to act as a counterbalance, aiding ankle/hip depth while increasing anterior trunk work.',
    },
  ] as readonly GripPresetOption[],
  'GS-06': [
    {
      id: 'high_bar',
      label: 'High-bar (narrow-medium grip)',
      description:
        'Barbell rests on the upper traps with a closer grip; encourages a more upright torso, deeper knee flexion, and higher quad emphasis.',
    },
    {
      id: 'low_bar',
      label: 'Low-bar (wider shoulder-friendly grip)',
      description:
        'Barbell sits across the rear deltoid shelf with a wider or thumb-over grip; increases hip hinge and posterior-chain recruitment while easing shoulder external-rotation demand.',
    },
  ] as readonly GripPresetOption[],
  'GS-07': {
    subheading: 'Stance preset',
    options: [
      {
        id: 'standard',
        label: 'Shoulder-width (standard)',
        description: 'Balanced quad, glute, and adductor loading with natural toe-out (15–30°).',
      },
      {
        id: 'narrow',
        label: 'Narrow stance',
        description:
          'Feet hip-width with knees tracking further forward over toes; increases quad and ankle-dorsiflexion demand.',
      },
      {
        id: 'wide',
        label: 'Moderately wide stance',
        description:
          'Feet outside shoulder width with greater toe-out; opens hip room for long femurs and shifts emphasis toward hips, glutes, and adductors.',
      },
      {
        id: 'heel_elevated',
        label: 'Heel-elevated (plates or lifters)',
        description:
          'Small heel elevation reduces ankle-mobility limitation, keeps the torso taller, and biases knee extension / quads.',
      },
    ] as readonly StancePresetOption[],
  },
} as const;

const FRONT_SQUAT_BARBELL_IDS: ReadonlySet<number> = new Set([8, 205, 208]);
const ANTERIOR_SQUAT_IDS: ReadonlySet<number> = new Set([14, 48, 81]);
const BACK_SQUAT_IDS: ReadonlySet<number> = new Set([1, 38, 123, 140, 299]);

export interface SupportedGripAndStanceOptions {
  readonly movementId: number;
  readonly heading: string;
  readonly intro: string;
  readonly gripHeading: string;
  readonly grips: readonly GripPresetOption[];
  readonly stanceHeading: string;
  readonly stances: readonly StancePresetOption[];
}

export function getSupportedGripAndStanceOptions(
  movementId: number,
): SupportedGripAndStanceOptions | null {
  let grips: readonly GripPresetOption[] | null = null;
  if (FRONT_SQUAT_BARBELL_IDS.has(movementId)) {
    grips = GRIP_STANCE_COPY['GS-04'];
  } else if (ANTERIOR_SQUAT_IDS.has(movementId)) {
    grips = GRIP_STANCE_COPY['GS-05'];
  } else if (BACK_SQUAT_IDS.has(movementId)) {
    grips = GRIP_STANCE_COPY['GS-06'];
  }
  if (grips === null) return null;

  return {
    movementId,
    heading: GRIP_STANCE_COPY['GS-01'],
    intro: GRIP_STANCE_COPY['GS-02'],
    gripHeading: GRIP_STANCE_COPY['GS-03'],
    grips,
    stanceHeading: GRIP_STANCE_COPY['GS-07'].subheading,
    stances: GRIP_STANCE_COPY['GS-07'].options,
  };
}

// ---------------------------------------------------------------------------
// 3. Built-In Lift-Class Warm-Ups & Tight-Area Conditioning Add-Ons
// ---------------------------------------------------------------------------

const RAISE_PULSE_ITEM: WarmupPresetItemDraft = {
  itemOrder: 0,
  sourceKind: 'catalog_drill',
  catalogDrillId: 'raise.easy_movement',
  prehabTargetId: null,
  movementId: null,
  title: 'Easy movement and breathing',
  sets: 1,
  doseKind: 'time',
  doseAmount: 120,
  perSide: false,
  cueNote: null,
};

export const BUILT_IN_CLASS_PRESETS: Readonly<Record<'class_squat' | 'class_bench' | 'class_deadlift', WarmupPresetDraft>> = {
  class_squat: {
    name: 'Squat Warm-Up',
    purpose: 'gpp',
    weaknessTarget: null,
    includeRampSets: true,
    items: [
      RAISE_PULSE_ITEM,
      {
        itemOrder: 1,
        sourceKind: 'catalog_drill',
        catalogDrillId: 'mobilise.leg_swings',
        prehabTargetId: null,
        movementId: null,
        title: 'Leg swings',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 8,
        perSide: true,
        cueNote: null,
      },
      {
        itemOrder: 2,
        sourceKind: 'custom_physio',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: null,
        title: "World's greatest stretch",
        sets: 1,
        doseKind: 'reps',
        doseAmount: 4,
        perSide: true,
        cueNote: null,
      },
      {
        itemOrder: 3,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 28,
        title: 'Bodyweight Squat',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 8,
        perSide: false,
        cueNote: 'Controlled pry into bottom position.',
      },
    ],
  },
  class_bench: {
    name: 'Bench Warm-Up',
    purpose: 'gpp',
    weaknessTarget: null,
    includeRampSets: true,
    items: [
      RAISE_PULSE_ITEM,
      {
        itemOrder: 1,
        sourceKind: 'catalog_drill',
        catalogDrillId: 'mobilise.arm_circles',
        prehabTargetId: null,
        movementId: null,
        title: 'Arm circles',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 8,
        perSide: false,
        cueNote: null,
      },
      {
        itemOrder: 2,
        sourceKind: 'custom_physio',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: null,
        title: 'Thoracic opener',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 5,
        perSide: true,
        cueNote: null,
      },
      {
        itemOrder: 3,
        sourceKind: 'prehab_target',
        catalogDrillId: null,
        prehabTargetId: 'shoulder_cuff',
        movementId: 32,
        title: 'Band External Rotation',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 12,
        perSide: false,
        cueNote: 'Easy scapular and rotator cuff prep.',
      },
    ],
  },
  class_deadlift: {
    name: 'Deadlift Warm-Up',
    purpose: 'gpp',
    weaknessTarget: null,
    includeRampSets: true,
    items: [
      RAISE_PULSE_ITEM,
      {
        itemOrder: 1,
        sourceKind: 'catalog_drill',
        catalogDrillId: 'mobilise.hip_hinge_reach',
        prehabTargetId: null,
        movementId: null,
        title: 'Hip hinge and reach',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 8,
        perSide: false,
        cueNote: null,
      },
      {
        itemOrder: 2,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 29,
        title: 'Glute Bridge',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 10,
        perSide: false,
        cueNote: 'Glute and hamstring primer.',
      },
      {
        itemOrder: 3,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 44,
        title: 'Dead Bug',
        sets: 1,
        doseKind: 'reps',
        doseAmount: 6,
        perSide: true,
        cueNote: 'Trunk lock and steady breathing.',
      },
    ],
  },
};

export const BUILT_IN_CONDITIONING_ADDONS: Readonly<Record<
  'conditioning_core_axial' | 'conditioning_core_bench' | 'conditioning_hips' | 'conditioning_shoulders',
  WarmupPresetDraft
>> = {
  conditioning_core_axial: {
    name: 'Core Conditioning (Squat & Deadlift)',
    purpose: 'prehab',
    weaknessTarget: 'low_back_core',
    includeRampSets: false,
    items: [
      {
        itemOrder: 0,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 26,
        title: 'Front Plank',
        sets: 2,
        doseKind: 'time',
        doseAmount: 30,
        perSide: false,
        cueNote: 'Brace abs, glutes, and quads hard with full-body intent (15–30s crisp holds); do not just hang on joints.',
      },
      {
        itemOrder: 1,
        sourceKind: 'custom_physio',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: null,
        title: 'Side Plank',
        sets: 2,
        doseKind: 'time',
        doseAmount: 10,
        perSide: true,
        cueNote: 'Stack ribs over pelvis for 5–10s per side with crisp lateral trunk tension.',
      },
    ],
  },
  conditioning_core_bench: {
    name: 'Core Conditioning (Bench)',
    purpose: 'prehab',
    weaknessTarget: 'low_back_core',
    includeRampSets: false,
    items: [
      {
        itemOrder: 0,
        sourceKind: 'custom_physio',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: null,
        title: 'Reverse Plank',
        sets: 2,
        doseKind: 'time',
        doseAmount: 20,
        perSide: false,
        cueNote: 'Drive heels and palms down, squeeze glutes, and open the chest (15–30s) to complement horizontal pressing.',
      },
    ],
  },
  conditioning_hips: {
    name: 'Hip Conditioning',
    purpose: 'prehab',
    weaknessTarget: 'hip_groin',
    includeRampSets: false,
    items: [
      {
        itemOrder: 0,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 18,
        title: 'Controlled Split-Stance Hip Opener',
        sets: 2,
        doseKind: 'reps',
        doseAmount: 8,
        perSide: true,
        cueNote: '3-second lowering into active hip stretch; drive through front mid-foot.',
      },
      {
        itemOrder: 1,
        sourceKind: 'library_movement',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: 75,
        title: 'Single-Leg Glute Bridge',
        sets: 2,
        doseKind: 'reps',
        doseAmount: 10,
        perSide: true,
        cueNote: '2-second top squeeze keeping pelvis level.',
      },
    ],
  },
  conditioning_shoulders: {
    name: 'Shoulder Conditioning',
    purpose: 'prehab',
    weaknessTarget: 'shoulder_cuff',
    includeRampSets: false,
    items: [
      {
        itemOrder: 0,
        sourceKind: 'custom_physio',
        catalogDrillId: null,
        prehabTargetId: null,
        movementId: null,
        title: 'Prone / Banded Y-T-W Scapular Endurance',
        sets: 2,
        doseKind: 'reps',
        doseAmount: 10,
        perSide: false,
        cueNote: 'Set shoulder blades back and down; smooth 2-second hold at peak.',
      },
      {
        itemOrder: 1,
        sourceKind: 'prehab_target',
        catalogDrillId: null,
        prehabTargetId: 'shoulder_cuff',
        movementId: 32,
        title: 'Banded External Rotation / Wall Slide',
        sets: 2,
        doseKind: 'reps',
        doseAmount: 12,
        perSide: false,
        cueNote: 'Keep ribs down and elbows tracking smoothly without shrugging.',
      },
    ],
  },
};

export interface ConditioningFlags {
  readonly tightHips: boolean;
  readonly tightShoulders: boolean;
  readonly tightCore: boolean;
}

type LiftClassKey = 'class_squat' | 'class_bench' | 'class_deadlift';

function detectLiftClasses(slots: PersonalisedPreparationInput['slots']): readonly LiftClassKey[] {
  const seen = new Set<LiftClassKey>();
  const ordered: LiftClassKey[] = [];
  for (const slot of slots) {
    let key: LiftClassKey | null = null;
    if (slot.pattern === 'squat') key = 'class_squat';
    else if (slot.pattern === 'push_h') key = 'class_bench';
    else if (slot.pattern === 'hinge') key = 'class_deadlift';
    if (key !== null && !seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  return ordered;
}

function itemIdentityKey(item: Pick<WarmupPresetItemDraft, 'sourceKind' | 'catalogDrillId' | 'prehabTargetId' | 'movementId' | 'title'>): string {
  if (item.sourceKind === 'catalog_drill' && item.catalogDrillId !== null) return `drill:${item.catalogDrillId}`;
  if (item.sourceKind === 'prehab_target' && item.prehabTargetId !== null) {
    return `prehab:${item.prehabTargetId}:${item.movementId ?? 'none'}`;
  }
  if (item.sourceKind === 'library_movement' && item.movementId !== null) return `mov:${item.movementId}`;
  return `custom:${item.title.trim().toLowerCase()}`;
}

function collectConditioningItems(
  slots: PersonalisedPreparationInput['slots'],
  conditioning: ConditioningFlags | undefined,
): readonly WarmupPresetItemDraft[] {
  if (conditioning === undefined) return [];
  const hasSquatOrDeadlift = slots.some((s) => s.pattern === 'squat' || s.pattern === 'hinge');
  const hasBench = slots.some((s) => s.pattern === 'push_h');
  const out: WarmupPresetItemDraft[] = [];
  if (conditioning.tightCore) {
    const template = !hasSquatOrDeadlift && hasBench
      ? BUILT_IN_CONDITIONING_ADDONS.conditioning_core_bench
      : BUILT_IN_CONDITIONING_ADDONS.conditioning_core_axial;
    out.push(...template.items);
  }
  if (conditioning.tightHips) {
    out.push(...BUILT_IN_CONDITIONING_ADDONS.conditioning_hips.items);
  }
  if (conditioning.tightShoulders) {
    out.push(...BUILT_IN_CONDITIONING_ADDONS.conditioning_shoulders.items);
  }
  return out;
}

export function buildClassPriorityPreparationProtocol(
  input: PersonalisedPreparationInput & {
    readonly conditioning?: ConditioningFlags;
  },
): PreparationProtocol {
  const classes = detectLiftClasses(input.slots);
  const draftItems: WarmupPresetItemDraft[] = [RAISE_PULSE_ITEM];
  const seenKeys = new Set<string>([itemIdentityKey(RAISE_PULSE_ITEM)]);
  let hasLowerBodyMobility = false;

  const pushIfNew = (candidate: WarmupPresetItemDraft): void => {
    const key = itemIdentityKey(candidate);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    draftItems.push(candidate);
  };

  if (classes.length === 0) {
    pushIfNew(BUILT_IN_CLASS_PRESETS.class_bench.items[1]!);
    pushIfNew(BUILT_IN_CLASS_PRESETS.class_squat.items[1]!);
  } else if (classes.length === 1) {
    const cls = BUILT_IN_CLASS_PRESETS[classes[0]!];
    for (const candidate of cls.items.slice(1)) {
      pushIfNew(candidate);
    }
  } else {
    // Multi-lift priority law: top-priority mobility + primer per present class,
    // deduplicating overlapping lower-body mobility when Squat + Deadlift share a session.
    for (const classKey of classes) {
      if (classKey === 'class_squat') {
        const mobility = BUILT_IN_CLASS_PRESETS.class_squat.items[1]!;
        const primer = BUILT_IN_CLASS_PRESETS.class_squat.items[3]!;
        if (!hasLowerBodyMobility) {
          pushIfNew(mobility);
          hasLowerBodyMobility = true;
        }
        pushIfNew(primer);
      } else if (classKey === 'class_bench') {
        pushIfNew(BUILT_IN_CLASS_PRESETS.class_bench.items[1]!);
        pushIfNew(BUILT_IN_CLASS_PRESETS.class_bench.items[3]!);
      } else {
        const mobility = BUILT_IN_CLASS_PRESETS.class_deadlift.items[1]!;
        const primer = BUILT_IN_CLASS_PRESETS.class_deadlift.items[2]!;
        if (!hasLowerBodyMobility) {
          pushIfNew(mobility);
          hasLowerBodyMobility = true;
        } else {
          pushIfNew(BUILT_IN_CLASS_PRESETS.class_deadlift.items[3]!);
        }
        pushIfNew(primer);
      }
    }
  }

  for (const condItem of collectConditioningItems(input.slots, input.conditioning)) {
    if (draftItems.length >= 17) break;
    pushIfNew(condItem);
  }

  const labelName = classes.length === 1
    ? BUILT_IN_CLASS_PRESETS[classes[0]!].name
    : classes.length > 1
      ? classes.map((c) => BUILT_IN_CLASS_PRESETS[c].name.replace(' Warm-Up', '')).join(' + ') + ' Warm-Up'
      : WARMUP_PURPOSE_LABEL.gpp;

  const syntheticPreset: WarmupPreset = {
    presetId: 0,
    name: labelName.slice(0, 60),
    purpose: 'gpp',
    weaknessTarget: null,
    includeRampSets: true,
    createdAtMs: 0,
    updatedAtMs: 0,
    items: draftItems.map((it, idx): WarmupPresetItem => ({ ...it, itemOrder: idx })),
  };

  return buildPersonalisedPreparationProtocol({
    ...input,
    preset: syntheticPreset,
  });
}

export function mergeMovementClassAndConditioningProtocol(
  input: PersonalisedPreparationInput & {
    readonly conditioning?: ConditioningFlags;
    readonly useClassPriorityWhenAuto?: boolean;
  },
): PreparationProtocol {
  const cond = input.conditioning;
  const anyConditioning = cond !== undefined && (cond.tightHips || cond.tightShoulders || cond.tightCore);

  if (input.preset !== null) {
    if (!anyConditioning) {
      return buildPersonalisedPreparationProtocol(input);
    }
    const existingKeys = new Set(input.preset.items.map(itemIdentityKey));
    const maxNonRampItems = input.preset.includeRampSets ? 17 : 20;
    const mergedItems: WarmupPresetItem[] = [...input.preset.items];
    for (const condItem of collectConditioningItems(input.slots, cond)) {
      if (mergedItems.length >= maxNonRampItems) break;
      const key = itemIdentityKey(condItem);
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      mergedItems.push({ ...condItem, itemOrder: mergedItems.length });
    }
    return buildPersonalisedPreparationProtocol({
      ...input,
      preset: {
        ...input.preset,
        items: mergedItems,
      },
    });
  }

  if (!anyConditioning && input.useClassPriorityWhenAuto !== true) {
    return buildPreparationProtocol(input);
  }

  return buildClassPriorityPreparationProtocol(input);
}

// ---------------------------------------------------------------------------
// 4. Post-Session Core Finisher (CF-01 .. CF-04)
// ---------------------------------------------------------------------------

export const CORE_FINISHER_COPY = {
  'CF-01': 'END-OF-SESSION CORE FINISHER',
  'CF-02': 'Include end-of-session core finisher on Squat & Deadlift days',
  'CF-03':
    'End-of-session trunk finisher: Supine GHD Hold — 2 × 20–30 seconds. Brace ribs down with glutes engaged; stop before lower-back arch.',
  'CF-04':
    'End-of-session trunk finisher (intensity lowered after combined Squat + Deadlift): Tucked Supine GHD Hold or Dead Bug — 1–2 × 10–15 seconds easy-moderate tension so fatigued spinal erectors are not overloaded.',
} as const;

export interface PostSessionCoreFinisher {
  readonly kind: 'standard_axial' | 'downscaled_combined_axial';
  readonly heading: string;
  readonly sets: number;
  readonly minSeconds: number;
  readonly maxSeconds: number;
  readonly copy: string;
}

export function resolvePostSessionCoreFinisher(input: {
  readonly trainingAge: TrainingAge;
  readonly includeOverride: boolean | null;
  readonly slots: readonly {
    readonly movementId: number;
    readonly name: string;
    readonly pattern: MovementPattern;
    readonly isCompound: boolean;
  }[];
}): PostSessionCoreFinisher | null {
  const enabled = input.includeOverride === true
    || (input.includeOverride === null && input.trainingAge !== 'beginner');
  if (!enabled) return null;

  const hasSquat = input.slots.some((slot) => slot.isCompound && slot.pattern === 'squat');
  const hasDeadlift = input.slots.some((slot) => slot.isCompound && slot.pattern === 'hinge');
  if (!hasSquat && !hasDeadlift) return null;

  if (hasSquat && hasDeadlift) {
    return {
      kind: 'downscaled_combined_axial',
      heading: CORE_FINISHER_COPY['CF-01'],
      sets: 1,
      minSeconds: 10,
      maxSeconds: 15,
      copy: CORE_FINISHER_COPY['CF-04'],
    };
  }

  return {
    kind: 'standard_axial',
    heading: CORE_FINISHER_COPY['CF-01'],
    sets: 2,
    minSeconds: 20,
    maxSeconds: 30,
    copy: CORE_FINISHER_COPY['CF-03'],
  };
}
