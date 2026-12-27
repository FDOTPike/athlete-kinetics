/**
 * verify_warmup_presets.mjs — personalised warm-up presets, movement autonomy,
 * grip/stance presets, lift-class priority warm-ups, and core finishers gate.
 *
 * Run: npm run verify:preparation
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const prep = require('./.build/preparationPolicy.js');
const prehab = require('./.build/prehabCatalog.js');
const wp = require('./.build/warmupPresets.js');
const cap = require('./.build/capabilityResolver.js');
const tier = require('./.build/tierPolicy.js');
const mag = require('./.build/movementAutonomyAndGrips.js');

const ROOT = join(import.meta.dirname, '..', '..', '..');

let fail = 0;
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`);
  if (!ok) fail += 1;
};

const baseInput = (overrides = {}) => ({
  tier: 'intermediate',
  accessContext: 'weight_room',
  slots: [
    {
      movementId: 1,
      movementName: 'Competition Squat',
      pattern: 'squat',
      isCompound: true,
      externallyLoaded: true,
      target: { kind: 'reps', reps: 5 },
    },
  ],
  excludedMovements: new Map(),
  restrictedJoints: [],
  readinessReduced: false,
  budgetMin: 10,
  ...overrides,
});

const item = (overrides = {}) => ({
  itemOrder: 0,
  sourceKind: 'catalog_drill',
  catalogDrillId: 'mobilise.leg_swings',
  prehabTargetId: null,
  movementId: null,
  title: 'Leg swings',
  sets: 1,
  doseKind: 'time',
  doseAmount: 30,
  perSide: true,
  cueNote: null,
  ...overrides,
});

const preset = (overrides = {}) => ({
  presetId: 1,
  name: 'Lower body prehab',
  purpose: 'prehab',
  weaknessTarget: 'knee_patellar',
  includeRampSets: true,
  createdAtMs: 1000,
  updatedAtMs: 1000,
  items: [item()],
  ...overrides,
});

// --- [1] ratified constants and verbatim copy --------------------------------
console.log('[1] ratified constants and verbatim copy');
{
  check('ratified numeric bounds match RATIFIED_WARMUP_PRESETS_MANIFEST',
    wp.MAX_WARMUP_PRESETS === 24
      && wp.MAX_WARMUP_PRESET_ITEMS === 12
      && wp.PRESET_NAME_MIN_LEN === 1
      && wp.PRESET_NAME_MAX_LEN === 60
      && wp.CUSTOM_DRILL_TITLE_MIN_LEN === 1
      && wp.CUSTOM_DRILL_TITLE_MAX_LEN === 120
      && wp.CUE_NOTE_MAX_LEN === 240
      && wp.PRESET_ITEM_SETS_MIN === 1
      && wp.PRESET_ITEM_SETS_MAX === 5
      && wp.DEFAULT_PRESET_ITEM_SETS === 1
      && wp.PRESET_DOSE_REPS_MIN === 1
      && wp.PRESET_DOSE_REPS_MAX === 100
      && wp.DEFAULT_PRESET_DOSE_REPS === 10
      && wp.PRESET_DOSE_SECONDS_MIN === 5
      && wp.PRESET_DOSE_SECONDS_MAX === 1800
      && wp.DEFAULT_PRESET_DOSE_SECONDS === 30
      && wp.DEFAULT_INCLUDE_RAMP_SETS === true);

  check('purposes, session types, and prehab labels are complete',
    wp.WARMUP_PURPOSES.join(',') === 'gpp,prehab,rehab'
      && wp.WARMUP_SESSION_TYPES.length === 11
      && wp.WARMUP_SESSION_TYPE_LABEL.default === 'Default (all sessions)'
      && wp.WARMUP_SESSION_TYPE_LABEL.bjj === 'Sport & grappling'
      && wp.WARMUP_SESSION_TYPE_LABEL.free_form === 'Unplanned session'
      && wp.PREHAB_TARGET_LABEL.elbow_tendon === 'Elbow tendon'
      && wp.PREHAB_TARGET_LABEL.low_back_core === 'Lower back & trunk');

  check('WP-01..WP-29 + WP-17b + WP-19b copy entries are present and exact',
    wp.WARMUP_COPY['WP-01'] === 'WARM-UP PRESETS'
      && wp.WARMUP_COPY['WP-11'](3) === 'WARM-UP ITEMS (3 of 12)'
      && wp.WARMUP_COPY['WP-17'].presetCap === 'Up to 24 warm-up presets can be saved. Delete one to add another.'
      && wp.WARMUP_COPY['WP-17b'] !== undefined
      && Object.keys(wp.WARMUP_COPY['WP-17b']).length === 17
      && wp.WARMUP_COPY['WP-17b'].presetNotFound === 'Warm-up preset not found.'
      && wp.WARMUP_COPY['WP-17b'].presetReadbackFailed === 'Warm-up preset could not be read after saving.'
      && wp.WARMUP_COPY['WP-19'] === 'Automatic warm-up'
      && wp.WARMUP_COPY['WP-19b'] === 'Use default'
      && wp.WARMUP_COPY['WP-21'](null) === 'Warm-up: Automatic warm-up'
      && wp.WARMUP_COPY['WP-21']('GPP') === 'Warm-up: GPP'
      && wp.WARMUP_COPY['WP-26'] === 'Move smoothly and stay within a comfortable range.'
      && wp.WARMUP_COPY['WP-29'](52, 12, 45)
        === 'This session is estimated at about 52 minutes including your 12-minute warm-up preset, which is over your 45-minute session limit. Your saved warm-up items were kept as written.');

  // Negative invariant: validateWarmupPresetDraft must never return an inline literal error not in WP-17 / WP-17b.
  const extractSectionBetweenMarkers = (source, startMarker, endMarker) => {
    const start = source.indexOf(startMarker);
    const end = start >= 0 ? source.indexOf(endMarker, start + startMarker.length) : -1;
    if (start < 0 || end <= start) return null;
    return source.slice(start, end);
  };
  const wpSource = readFileSync(join(ROOT, 'packages', 'inference', 'src', 'warmupPresets.ts'), 'utf8')
    .replace(/\r\n/g, '\n');
  const startMarker = 'export function validateWarmupPresetDraft';
  const endMarker = '// ---------------------------------------------------------------------------\n// Resolution precedence';
  const validateBody = extractSectionBetweenMarkers(wpSource, startMarker, endMarker);
  check('validateWarmupPresetDraft source markers exist in order before slicing',
    validateBody !== null && validateBody.length > 0,
    validateBody === null ? 'missing or misordered markers' : `chars=${validateBody.length}`);
  check('marker extractor fails closed when start marker is absent or misordered',
    extractSectionBetweenMarkers(wpSource, 'export function missingValidatorMarker', endMarker) === null
      && extractSectionBetweenMarkers(wpSource, endMarker, startMarker) === null);
  const inlineErrorLiterals = validateBody === null ? null : [...validateBody.matchAll(/error:\s*['"`]/g)];
  check('negative invariant: validateWarmupPresetDraft contains zero unratified inline error string literals',
    inlineErrorLiterals !== null && inlineErrorLiterals.length === 0,
    inlineErrorLiterals === null ? 'unextracted' : `found=${inlineErrorLiterals.length}`);

  check('PREPARATION_CATALOG_DRILLS exposes the 8 built-in drills cleanly',
    Array.isArray(prep.PREPARATION_CATALOG_DRILLS)
      && prep.PREPARATION_CATALOG_DRILLS.length === 8
      && prep.PREPARATION_CATALOG_DRILLS.some((d) => d.itemId === 'raise.easy_movement'));
}

// --- [2] draft validation bounds ---------------------------------------------
console.log('[2] draft validation bounds');
{
  const validDraft = {
    name: '  Shoulder Prehab  ',
    purpose: 'prehab',
    weaknessTarget: 'shoulder_cuff',
    includeRampSets: true,
    items: [item({ cueNote: '  Keep shoulders down  ' })],
  };
  const ok = wp.validateWarmupPresetDraft(validDraft, 0, false);
  check('valid draft normalises trimmed name and cueNote',
    ok.ok === true && ok.value.name === 'Shoulder Prehab' && ok.value.items[0].cueNote === 'Keep shoulders down');

  check('rejects missing name with exact WP-17 message',
    wp.validateWarmupPresetDraft({ ...validDraft, name: '   ' }, 0, false).error === wp.WARMUP_COPY['WP-17'].missingName);
  check('rejects name > 60 chars with exact WP-17b message',
    wp.validateWarmupPresetDraft({ ...validDraft, name: 'a'.repeat(61) }, 0, false).error === wp.WARMUP_COPY['WP-17b'].nameTooLong);
  check('rejects empty items with exact WP-17 message',
    wp.validateWarmupPresetDraft({ ...validDraft, items: [] }, 0, false).error === wp.WARMUP_COPY['WP-17'].emptyItems);
  check('rejects > 12 items with exact WP-17 message',
    wp.validateWarmupPresetDraft({
      ...validDraft,
      items: Array.from({ length: 13 }, (_, idx) => item({ itemOrder: idx })),
    }, 0, false).error === wp.WARMUP_COPY['WP-17'].itemCap);
  check('rejects 25th new preset with exact WP-17 message, allows updating at 24',
    wp.validateWarmupPresetDraft(validDraft, 24, false).error === wp.WARMUP_COPY['WP-17'].presetCap
      && wp.validateWarmupPresetDraft(validDraft, 24, true).ok === true);
  check('rejects missing custom title with exact WP-17 message',
    wp.validateWarmupPresetDraft({
      ...validDraft,
      items: [item({ sourceKind: 'custom_physio', catalogDrillId: null, title: '  ' })],
    }, 0, false).error === wp.WARMUP_COPY['WP-17'].missingCustomTitle);
  check('rejects title > 120 chars and cueNote > 240 chars with exact WP-17b messages',
    wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ title: 'x'.repeat(121) })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].titleTooLong
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ cueNote: 'x'.repeat(241) })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].cueTooLong);
  check('enforces sets 1..5, reps 1..100, seconds 5..1800 with WP-17b messages',
    wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ sets: 0 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidSets
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ sets: 6 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidSets
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ sets: 5 })] }, 0, false).ok === true
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'reps', doseAmount: 0 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidReps
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'reps', doseAmount: 101 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidReps
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'reps', doseAmount: 100 })] }, 0, false).ok === true
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'time', doseAmount: 4 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidSeconds
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'time', doseAmount: 1801 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidSeconds
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ doseKind: 'time', doseAmount: 1800 })] }, 0, false).ok === true);
  check('rejects malformed source-kind cross fields with WP-17b messages',
    wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ catalogDrillId: 'missing.drill' })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidCatalogDrill
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ sourceKind: 'library_movement', catalogDrillId: null, movementId: null })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidLibraryMovement
      && wp.validateWarmupPresetDraft({ ...validDraft, items: [item({ sourceKind: 'custom_physio', catalogDrillId: null, movementId: 1 })] }, 0, false).error === wp.WARMUP_COPY['WP-17b'].invalidCustomRefs);
}

// --- [3] session-type resolution precedence ----------------------------------
console.log('[3] session-type resolution precedence');
{
  const pDefault = preset({ presetId: 1, name: 'Default GPP' });
  const pLower = preset({ presetId: 2, name: 'Lower' });
  const pOverride = preset({ presetId: 3, name: 'Override' });
  const presets = [pDefault, pLower, pOverride];
  const assignments = { default: 1, lower: 2 };

  check('standard_auto override forces null (automatic warm-up)',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: assignments,
      sessionType: 'lower',
      sessionOverride: { mode: 'standard_auto', presetId: null },
    }) === null);
  check('preset override beats specific session type and default',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: assignments,
      sessionType: 'lower',
      sessionOverride: { mode: 'preset', presetId: 3 },
    })?.presetId === 3);
  check('deleted override preset falls back to specific session type',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: assignments,
      sessionType: 'lower',
      sessionOverride: { mode: 'preset', presetId: 999 },
    })?.presetId === 2);
  check('specific session type beats default',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: assignments,
      sessionType: 'lower',
      sessionOverride: null,
    })?.presetId === 2);
  check('unassigned session type falls back to default',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: assignments,
      sessionType: 'push',
      sessionOverride: null,
    })?.presetId === 1);
  check('unassigned without default resolves to null',
    wp.resolveActiveWarmupPreset({
      presets,
      sessionTypeAssignments: {},
      sessionType: 'push',
      sessionOverride: null,
    }) === null);
}

// --- [4] personalised protocol builder + CodeRabbit fixes --------------------
console.log('[4] personalised protocol builder');
{
  const input = baseInput();
  check('null preset returns buildPreparationProtocol unchanged',
    JSON.stringify(wp.buildPersonalisedPreparationProtocol({ ...input, preset: null }))
      === JSON.stringify(prep.buildPreparationProtocol(input)));

  const longCue = 'c'.repeat(240);
  const fullPreset = preset({
    purpose: 'rehab',
    weaknessTarget: 'hip_groin',
    includeRampSets: true,
    items: [
      item({ itemOrder: 0, sourceKind: 'catalog_drill', catalogDrillId: 'mobilise.arm_circles', title: 'Arm circles', sets: 2, doseKind: 'time', doseAmount: 30, perSide: false, cueNote: longCue }),
      item({ itemOrder: 1, sourceKind: 'prehab_target', catalogDrillId: null, prehabTargetId: 'hip_groin', movementId: null, title: 'Hip adductor isometric', sets: 3, doseKind: 'time', doseAmount: 45, perSide: true, cueNote: 'Keep pain <= 3/10' }),
      item({ itemOrder: 2, sourceKind: 'library_movement', catalogDrillId: null, prehabTargetId: null, movementId: 28, title: 'Bodyweight Squat', sets: 2, doseKind: 'reps', doseAmount: 10, perSide: false, cueNote: null }),
      item({ itemOrder: 3, sourceKind: 'custom_physio', catalogDrillId: null, prehabTargetId: null, movementId: null, title: 'Banded wall slide', sets: 1, doseKind: 'reps', doseAmount: 12, perSide: false, cueNote: '3s lowering' }),
    ],
  });
  const movementCatalog = new Map([[28, { name: 'Bodyweight Squat', pattern: 'squat' }]]);
  const built = wp.buildPersonalisedPreparationProtocol({ ...input, preset: fullPreset, movementCatalog });
  check('personalised protocol carries athlete-warmup-preset policy identity and WP-23/WP-24 basis',
    built.policyId === 'athlete-warmup-preset'
      && built.policyRevision === 1
      && built.basis.includes('Warm-up preset: Lower body prehab (Rehab or physio).')
      && built.basis.includes('Target area: Hip & groin.')
      && built.basis.includes('First movement prepared: Competition Squat.'));
  check('all 4 source kinds plus rehearse + 40/80 ramp sets are emitted in order',
    built.items.length === 7
      && built.items[0].itemId === 'mobilise.arm_circles'
      && built.items[0].title === 'Arm circles (2 sets)'
      && built.items[1].sourceRefs.includes('prehab_catalog')
      && built.items[2].sourceRefs.includes('athlete_preset')
      && built.items[3].sourceRefs.includes('clinician_physio')
      && built.items[4].stage === 'rehearse'
      && built.items[5].stage === 'ramp'
      && built.items[6].stage === 'ramp');
  const parsedBuilt = prep.parsePreparationProtocol(JSON.stringify(built));
  check('240-char cueNote round-trips through parsePreparationProtocol with full note preserved',
    JSON.stringify(parsedBuilt) === JSON.stringify(built)
      && parsedBuilt.items[0].instruction.includes(longCue));

  // Lower-limb seated adaptation on saved raise.easy_movement
  const seatedRaise = wp.buildPersonalisedPreparationProtocol({
    ...input,
    restrictedJoints: ['knee'],
    preset: preset({
      includeRampSets: false,
      items: [item({ sourceKind: 'catalog_drill', catalogDrillId: 'raise.easy_movement', title: 'Easy movement and breathing', doseKind: 'time', doseAmount: 180, perSide: false })],
    }),
  });
  check('saved raise.easy_movement applies lower-limb seated adaptation when knee/hip/ankle restricted',
    /seated arm cycling/.test(seatedRaise.items[0].instruction)
      && /seated, with gentle arm swings/.test(seatedRaise.items[0].regression ?? ''));

  // preferLoadedAnchor skips leading unloaded bodyweight squat to ramp Competition Squat
  const loadedAfterBodyweight = wp.buildPersonalisedPreparationProtocol({
    ...input,
    slots: [
      { movementId: 28, movementName: 'Bodyweight Squat', pattern: 'squat', isCompound: true, externallyLoaded: false, target: { kind: 'reps', reps: 10 } },
      { movementId: 1, movementName: 'Competition Squat', pattern: 'squat', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
    ],
    preset: preset({
      includeRampSets: true,
      items: [item({ sourceKind: 'catalog_drill', catalogDrillId: 'mobilise.arm_circles', title: 'Arm circles', perSide: false })],
    }),
  });
  check('includeRampSets prefers first eligible externally-loaded rep movement over leading bodyweight slot',
    loadedAfterBodyweight.items.some((it) => it.stage === 'rehearse' && it.movementId === 1)
      && loadedAfterBodyweight.items.filter((it) => it.stage === 'ramp').map((it) => it.movementId).join(',') === '1,1'
      && loadedAfterBodyweight.basis.includes('First movement prepared: Competition Squat.'));

  // Physio/athlete autonomy: custom_physio never withheld by tier or niggles
  const physioAutonomy = wp.buildPersonalisedPreparationProtocol({
    ...input,
    tier: 'beginner',
    restrictedJoints: ['knee', 'hip', 'ankle', 'shoulder', 'elbow', 'wrist', 'lower_back'],
    excludedMovements: new Map([[1, { reasonCode: 'support_hold', detail: 'Hold' }]]),
    preset: preset({
      purpose: 'rehab',
      includeRampSets: false,
      items: [item({ sourceKind: 'custom_physio', catalogDrillId: null, title: 'Physio tendon slide', sets: 2, doseKind: 'reps', doseAmount: 12, perSide: true })],
    }),
  });
  check('custom_physio is never withheld by beginner tier or automated niggle heuristics and carries full PREHAB_STOP_RULE',
    physioAutonomy.items.length === 1
      && physioAutonomy.omitted.length === 0
      && physioAutonomy.items[0].stopInstruction === prehab.PREHAB_STOP_RULE);

  const noRamp = wp.buildPersonalisedPreparationProtocol({
    ...input,
    preset: preset({ purpose: 'gpp', weaknessTarget: null, includeRampSets: false, items: [item({ sourceKind: 'catalog_drill', catalogDrillId: 'mobilise.arm_circles', title: 'Arm circles', perSide: false })] }),
  });
  check('includeRampSets=false emits no rehearse or ramp items',
    noRamp.items.length === 1 && !noRamp.items.some((it) => it.stage === 'rehearse' || it.stage === 'ramp'));

  const gated = wp.buildPersonalisedPreparationProtocol({
    ...input,
    restrictedJoints: ['knee'],
    excludedMovements: new Map([[28, { reasonCode: 'support_hold', detail: 'Physio hold active' }]]),
    preset: preset({
      includeRampSets: false,
      items: [
        item({ itemOrder: 0, sourceKind: 'catalog_drill', catalogDrillId: 'mobilise.leg_swings', title: 'Leg swings' }),
        item({ itemOrder: 1, sourceKind: 'library_movement', catalogDrillId: null, movementId: 135, title: 'Held raise' }),
        item({ itemOrder: 2, sourceKind: 'library_movement', catalogDrillId: null, movementId: 28, title: 'Bodyweight Squat' }),
      ],
    }),
  });
  check('all-items-withheld preset falls back to safe raise.easy_movement and records all 3 omissions',
    gated.items.length === 1
      && gated.items[0].itemId === 'raise.easy_movement'
      && gated.omitted.length === 3
      && gated.omitted.some((o) => o.reasonCode === 'safety')
      && gated.omitted.some((o) => o.reasonCode === 'movement_hold')
      && gated.omitted.some((o) => o.reasonCode === 'support_hold')
      && JSON.stringify(prep.parsePreparationProtocol(JSON.stringify(gated))) === JSON.stringify(gated));

  const overCap = wp.buildPersonalisedPreparationProtocol({
    ...input,
    mainWorkMin: 40,
    capMin: 45,
    readinessReduced: true,
    preset: preset({
      includeRampSets: false,
      items: [
        item({ itemOrder: 0, sourceKind: 'catalog_drill', catalogDrillId: 'raise.easy_movement', title: 'Easy movement', doseKind: 'time', doseAmount: 360, sets: 1, perSide: false }),
        item({ itemOrder: 1, sourceKind: 'custom_physio', catalogDrillId: null, title: 'Physio drill', doseKind: 'time', doseAmount: 240, sets: 1, perSide: false }),
      ],
    }),
  });
  check('over-cap preset adds WP-29 note without dropping any item',
    overCap.items.length === 2
      && overCap.omitted.filter((o) => o.reasonCode === 'time').length === 0
      && overCap.notes.some((n) => /kept as written\./.test(n))
      && overCap.notes.some((n) => /eased/.test(n)));

  const maxDose = wp.buildPersonalisedPreparationProtocol({
    ...input,
    preset: preset({
      includeRampSets: false,
      items: [item({ sourceKind: 'custom_physio', catalogDrillId: null, title: 'Long aerobic flush', sets: 5, doseKind: 'time', doseAmount: 1800, perSide: false })],
    }),
  });
  check('max-bound 5x1800s preset still round-trips through parsePreparationProtocol',
    JSON.stringify(prep.parsePreparationProtocol(JSON.stringify(maxDose))) === JSON.stringify(maxDose));

  check('formatPresetItemDose formats WP-25 for sets > 1 and bare dose for sets === 1',
    wp.formatPresetItemDose(item({ sets: 3, doseKind: 'reps', doseAmount: 12, perSide: true })) === '3 sets · 12 reps each side'
      && wp.formatPresetItemDose(item({ sets: 1, doseKind: 'time', doseAmount: 30, perSide: false })) === '30 seconds');
}

// --- [5] movement autonomy, readiness guidelines & grip/stance presets --------
console.log('[5] movement autonomy, readiness guidelines & grip/stance presets');
{
  check('isDifficultyAllowed keeps auto strict while athlete_selected admits Advanced for beginner',
    tier.isDifficultyAllowed('beginner', 'Advanced', false, 'weight_room', false) === false
      && tier.isDifficultyAllowed('beginner', 'Advanced', false, 'weight_room', false, 'auto') === false
      && tier.isDifficultyAllowed('beginner', 'Advanced', false, 'weight_room', false, 'athlete_selected') === true);

  const movements = [
    { movementId: 8, difficulty: 'Intermediate', beginnerOk: false, sportTracking: false, requiredEquipment: ['barbell'] },
    { movementId: 81, difficulty: 'Advanced', beginnerOk: false, sportTracking: false, requiredEquipment: ['barbell'] },
    { movementId: 14, difficulty: 'Beginner', beginnerOk: true, sportTracking: false, requiredEquipment: ['kettlebell'] },
    { movementId: 28, difficulty: 'Beginner', beginnerOk: true, sportTracking: false, requiredEquipment: ['kettlebell'] },
  ];
  const edges = [
    { prerequisiteMovementId: 14, movementId: 8, relationship: 'prerequisite', minSessions: 2, minSetsPerSession: 3, minValue: 8, valueKind: 'reps', maxRpe: 8, requiresAttestation: false },
    { prerequisiteMovementId: 14, movementId: 28, relationship: 'prerequisite', minSessions: 2, minSetsPerSession: 3, minValue: 8, valueKind: 'reps', maxRpe: 8, requiresAttestation: false },
  ];
  const autoAvail = cap.resolveMovementAvailability({
    movements,
    edges,
    evidence: [],
    attestedEdgeKeys: new Set(),
    priorExperienceMovementIds: new Set(),
    trainingAge: 'beginner',
    accessContext: 'weight_room',
    equipment: new Set(['barbell', 'kettlebell']),
    safetyExcludedMovementIds: new Set(),
  });
  check('default auto availability still marks un-evidenced / above-tier movements teaching_only',
    autoAvail.find((m) => m.movementId === 8)?.state === 'teaching_only'
      && autoAvail.find((m) => m.movementId === 81)?.state === 'teaching_only'
      && autoAvail.find((m) => m.movementId === 81)?.advisoryTierElevated === false);

  const inTierBlocked = autoAvail.find((m) => m.movementId === 28);
  const autoAvailWithEvidence = cap.resolveMovementAvailability({
    movements,
    edges,
    evidence: [
      { movementId: 14, sessionId: 1, qualifyingSets: 3, minimumValue: 8, maximumRpe: 7, verified: true },
      { movementId: 14, sessionId: 2, qualifyingSets: 3, minimumValue: 8, maximumRpe: 7, verified: true },
    ],
    attestedEdgeKeys: new Set(),
    priorExperienceMovementIds: new Set(),
    trainingAge: 'beginner',
    accessContext: 'weight_room',
    equipment: new Set(['barbell', 'kettlebell']),
    safetyExcludedMovementIds: new Set(),
  });
  const inTierCleared = autoAvailWithEvidence.find((m) => m.movementId === 28);
  check('default auto availability isolates in-tier prerequisite enforcement (blocked until met, available once met)',
    inTierBlocked?.state === 'teaching_only'
      && inTierBlocked?.reasons.join(',') === 'capability'
      && inTierCleared?.state === 'available'
      && inTierCleared?.reasons.length === 0);

  const manualAvail = cap.resolveMovementAvailability({
    movements,
    edges,
    evidence: [],
    attestedEdgeKeys: new Set(),
    priorExperienceMovementIds: new Set(),
    trainingAge: 'beginner',
    accessContext: 'weight_room',
    equipment: new Set(['barbell', 'kettlebell']),
    safetyExcludedMovementIds: new Set(),
    selectionOrigin: 'athlete_selected',
  });
  check('athlete_selected makes barbell/Advanced available when equipment+safety clear, flagging advisoryTierElevated',
    manualAvail.find((m) => m.movementId === 8)?.state === 'available'
      && manualAvail.find((m) => m.movementId === 8)?.advisoryTierElevated === true
      && manualAvail.find((m) => m.movementId === 81)?.state === 'available'
      && manualAvail.find((m) => m.movementId === 81)?.advisoryTierElevated === true
      && manualAvail.find((m) => m.movementId === 14)?.advisoryTierElevated === false);

  const manualNoBarbell = cap.resolveMovementAvailability({
    movements,
    edges: [],
    evidence: [],
    attestedEdgeKeys: new Set(),
    priorExperienceMovementIds: new Set(),
    trainingAge: 'beginner',
    accessContext: 'weight_room',
    equipment: new Set(['kettlebell']),
    safetyExcludedMovementIds: new Set([14]),
    selectionOrigin: 'athlete_selected',
  });
  check('athlete_selected still blocks availability on equipment and safety exclusions',
    manualNoBarbell.find((m) => m.movementId === 8)?.state === 'teaching_only'
      && manualNoBarbell.find((m) => m.movementId === 8)?.reasons.includes('equipment')
      && manualNoBarbell.find((m) => m.movementId === 14)?.state === 'teaching_only'
      && manualNoBarbell.find((m) => m.movementId === 14)?.reasons.includes('safety'));

  const frontSquatGuide = mag.getMovementReadinessGuidelines({
    movementId: 8,
    pattern: 'squat',
    difficulty: 'Intermediate',
    beginnerOk: false,
    trainingAge: 'beginner',
  });
  check('Front Squat family returns curated MA-07 benchmarks for beginner/intermediate',
    frontSquatGuide !== null
      && frontSquatGuide.heading === mag.MOVEMENT_AUTONOMY_COPY['MA-01']
      && frontSquatGuide.sections.some((s) => /Cross-arm, Straps, or Zombie/.test(s.body))
      && [205, 208, 48, 81].every((id) => mag.getMovementReadinessGuidelines({ movementId: id, pattern: 'squat', difficulty: 'Intermediate', trainingAge: 'intermediate' }) !== null));

  const fallbackUpper = mag.getMovementReadinessGuidelines({
    movementId: 99,
    pattern: 'push_h',
    difficulty: 'Advanced',
    beginnerOk: false,
    trainingAge: 'beginner',
  });
  check('above-tier non-front-squat movement returns general fallback benchmarks with upper-body label',
    fallbackUpper !== null
      && fallbackUpper.sections.some((s) => s.label === mag.MOVEMENT_AUTONOMY_COPY['MA-06']));

  const fsOpts = mag.getSupportedGripAndStanceOptions(8);
  const antOpts = mag.getSupportedGripAndStanceOptions(14);
  const bsOpts = mag.getSupportedGripAndStanceOptions(1);
  check('grip & stance presets cover Front Squat (8,205,208), Anterior (14,48,81), and Back Squat (1,38,123,140,299)',
    fsOpts?.grips.map((g) => g.id).join(',') === 'front_rack,cross_arm,straps,zombie'
      && fsOpts?.stances.map((s) => s.id).join(',') === 'standard,narrow,wide,heel_elevated'
      && [205, 208].every((id) => mag.getSupportedGripAndStanceOptions(id)?.grips.length === 4)
      && antOpts?.grips.map((g) => g.id).join(',') === 'standard_anterior,counterbalance_reach'
      && [48, 81].every((id) => mag.getSupportedGripAndStanceOptions(id)?.grips.length === 2)
      && bsOpts?.grips.map((g) => g.id).join(',') === 'high_bar,low_bar'
      && [38, 123, 140, 299].every((id) => mag.getSupportedGripAndStanceOptions(id)?.grips.length === 2)
      && mag.getSupportedGripAndStanceOptions(26) === null);
}

// --- [6] lift-class priority warm-ups, conditioning & core finishers ---------
console.log('[6] lift-class priority warm-ups, conditioning & core finishers');
{
  check('built-in templates validate cleanly through validateWarmupPresetDraft',
    Object.values(mag.BUILT_IN_CLASS_PRESETS).every((tpl) => wp.validateWarmupPresetDraft(tpl, 0, false).ok)
      && Object.values(mag.BUILT_IN_CONDITIONING_ADDONS).every((tpl) => wp.validateWarmupPresetDraft(tpl, 0, false).ok));

  // Squat + Bench priority merger + core conditioning
  const squatBench = mag.mergeMovementClassAndConditioningProtocol({
    ...baseInput({
      slots: [
        { movementId: 1, movementName: 'Competition Squat', pattern: 'squat', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
        { movementId: 2, movementName: 'Competition Bench', pattern: 'push_h', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
      ],
    }),
    preset: null,
    useClassPriorityWhenAuto: true,
    conditioning: { tightHips: false, tightShoulders: false, tightCore: true },
  });
  const squatBenchPriorityIds = squatBench.items.slice(0, 5).map((i) => i.itemId);
  check('Squat+Bench merger emits ordered priority mobility + primers (including Bodyweight Squat), single 120s raise, Plank 2x30s + Side Plank 2x10s/side, and ramp sets',
    squatBench.items.filter((i) => i.itemId === 'raise.easy_movement').length === 1
      && squatBench.items.find((i) => i.itemId === 'raise.easy_movement')?.dose.seconds === 120
      && squatBenchPriorityIds.join(',') === 'raise.easy_movement,mobilise.leg_swings,preset.movement_28,mobilise.arm_circles,prehab.shoulder_cuff'
      && squatBench.items.some((i) => i.movementId === 26 && i.title.includes('(2 sets)') && i.dose.seconds === 30)
      && squatBench.items.some((i) => i.title.includes('Side Plank (2 sets)') && i.dose.seconds === 10 && i.dose.perSide === true)
      && squatBench.items.some((i) => i.stage === 'ramp')
      && JSON.stringify(prep.parsePreparationProtocol(JSON.stringify(squatBench))) === JSON.stringify(squatBench),
    `priority=${squatBenchPriorityIds.join(',')}`);

  // Squat + Deadlift deduplication
  const squatDeadlift = mag.mergeMovementClassAndConditioningProtocol({
    ...baseInput({
      slots: [
        { movementId: 1, movementName: 'Competition Squat', pattern: 'squat', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
        { movementId: 3, movementName: 'Deadlift', pattern: 'hinge', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
      ],
    }),
    preset: null,
    useClassPriorityWhenAuto: true,
    conditioning: { tightHips: true, tightShoulders: false, tightCore: false },
  });
  const squatDeadliftPriorityIds = squatDeadlift.items.slice(0, 5).map((i) => i.itemId);
  check('Squat+Deadlift deduplicates overlapping lower-body mobility, keeps ordered priority primers (including Bodyweight Squat), and includes tightHips conditioning',
    squatDeadlift.items.filter((i) => i.itemId === 'raise.easy_movement').length === 1
      && squatDeadliftPriorityIds.join(',') === 'raise.easy_movement,mobilise.leg_swings,preset.movement_28,preset.movement_44,preset.movement_29'
      && !squatDeadlift.items.some((i) => i.itemId === 'mobilise.hip_hinge_reach')
      && squatDeadlift.items.some((i) => i.movementId === 18)
      && squatDeadlift.items.some((i) => i.movementId === 75)
      && JSON.stringify(prep.parsePreparationProtocol(JSON.stringify(squatDeadlift))) === JSON.stringify(squatDeadlift),
    `priority=${squatDeadliftPriorityIds.join(',')}`);

  // Bench-only + tightCore -> Reverse Plank 2x20s
  const benchCore = mag.mergeMovementClassAndConditioningProtocol({
    ...baseInput({
      slots: [
        { movementId: 2, movementName: 'Competition Bench', pattern: 'push_h', isCompound: true, externallyLoaded: true, target: { kind: 'reps', reps: 5 } },
      ],
    }),
    preset: null,
    conditioning: { tightHips: false, tightShoulders: true, tightCore: true },
  });
  check('Bench-only with tightCore emits Reverse Plank 2x20s (not Front Plank) + shoulder conditioning',
    benchCore.items.some((i) => i.title.includes('Reverse Plank (2 sets)') && i.dose.seconds === 20)
      && !benchCore.items.some((i) => i.movementId === 26)
      && benchCore.items.some((i) => i.title.includes('Y-T-W'))
      && JSON.stringify(prep.parsePreparationProtocol(JSON.stringify(benchCore))) === JSON.stringify(benchCore));

  // Auto passthrough when preset === null and no conditioning flags and !useClassPriorityWhenAuto
  const autoPass = mag.mergeMovementClassAndConditioningProtocol({
    ...baseInput(),
    preset: null,
  });
  check('preset=null without conditioning or class-priority delegates identically to buildPreparationProtocol',
    JSON.stringify(autoPass) === JSON.stringify(prep.buildPreparationProtocol(baseInput())));

  // Core finishers
  const squatSlot = { movementId: 1, name: 'Competition Squat', pattern: 'squat', isCompound: true };
  const deadliftSlot = { movementId: 3, name: 'Deadlift', pattern: 'hinge', isCompound: true };
  const benchSlot = { movementId: 2, name: 'Competition Bench', pattern: 'push_h', isCompound: true };

  const fSquat = mag.resolvePostSessionCoreFinisher({ trainingAge: 'intermediate', includeOverride: null, slots: [squatSlot] });
  const fDead = mag.resolvePostSessionCoreFinisher({ trainingAge: 'advanced', includeOverride: null, slots: [deadliftSlot] });
  const fCombined = mag.resolvePostSessionCoreFinisher({ trainingAge: 'intermediate', includeOverride: null, slots: [squatSlot, deadliftSlot] });
  const fBench = mag.resolvePostSessionCoreFinisher({ trainingAge: 'elite', includeOverride: null, slots: [benchSlot] });
  const fBeginnerDefault = mag.resolvePostSessionCoreFinisher({ trainingAge: 'beginner', includeOverride: null, slots: [squatSlot] });
  const fBeginnerOptIn = mag.resolvePostSessionCoreFinisher({ trainingAge: 'beginner', includeOverride: true, slots: [squatSlot] });

  check('resolvePostSessionCoreFinisher handles single-lift, combined down-scaling, bench-only, and beginner default/opt-in',
    fSquat?.kind === 'standard_axial' && fSquat.sets === 2 && fSquat.minSeconds === 20 && fSquat.maxSeconds === 30 && fSquat.copy === mag.CORE_FINISHER_COPY['CF-03']
      && fDead?.kind === 'standard_axial'
      && fCombined?.kind === 'downscaled_combined_axial' && fCombined.sets === 1 && fCombined.minSeconds === 10 && fCombined.maxSeconds === 15 && fCombined.copy === mag.CORE_FINISHER_COPY['CF-04']
      // OD-02: the words give the same dose as the figures.
      && fCombined.copy.includes('— 1 × 10–15 seconds ') && !fCombined.copy.includes('1–2')
      && fBench === null
      && fBeginnerDefault === null
      && fBeginnerOptIn?.kind === 'standard_axial');
}

console.log(`\n${fail === 0 ? 'ALL CHECKS PASSED' : `${fail} CHECK(S) FAILED`}`);
process.exit(fail ? 1 : 0);
