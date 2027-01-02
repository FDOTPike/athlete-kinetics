// Synthetic inputs only. No live prescriptions or movement classifications.
import { DEFAULT_PROFILE, MOVEMENT_PATTERNS, generateBlock } from '@ak/inference';
import { targetPct } from '../../../../packages/inference/src/blockGenerator';
import { reviewProgramming } from '../../../../packages/inference/src/programmingReview';

const inputFor = (profile = {}, other = {}) => ({
  profile: { ...DEFAULT_PROFILE, objective: 'rehab', training_age: 'advanced',
    weekly_frequency: 6, session_duration_cap_min: 120, ...profile },
  movements: MOVEMENT_PATTERNS.map((pattern, i) => ({
    movement_id: i + 1, name: 'Fixture ' + i, pattern, required: [],
    difficulty: 'Beginner', is_compound: pattern !== 'isolation', beginner_ok: true,
    capability_available_weight_room: true, capability_available_sport_conditioning: true,
    sportTracking: false, ...(pattern === 'rotation' ? { scope: 'full_body' } : {}),
  })),
  startDate: '2027-01-02', longitudinalControl: { introductoryWeek1: true }, ...other,
});
const id = pattern => MOVEMENT_PATTERNS.indexOf(pattern) + 1;
const rules = new Map([
  [id('hinge'), { purpose: 'heavy' }],
  [id('rotation'), { purpose: 'technique', perSide: true }],
]);
const first = (result, pattern) => result.days[0].slots.find(s => s.pattern === pattern);
const working = result => result.baseline.sessions[0].slots;
const movement = (input, pattern) => input.movements.find(m => m.pattern === pattern);

test('late hinge and scoped practice follow ID, with no extra work or implicit load increase', () => {
  const input = inputFor();
  const result = reviewProgramming(input, { rules });
  expect(working(result).map(s => s.reps)).toEqual([14, 14, 14, 14, 14]);
  expect(first(result, 'hinge')).toMatchObject({ slotIndex: 3, amount: 5, unit: 'reps',
    maxLoadFraction: targetPct(14, 5.5) });
  expect(first(result, 'rotation')).toMatchObject({ slotIndex: 5, amount: 5, unit: 'reps_each_side' });
  expect(first(result, 'pull_h')).toMatchObject({ unit: 'reps', amount: 14 });
  expect(result.baseline).toEqual(generateBlock(input));
  expect(reviewProgramming(input, { rules })).toEqual(result);
});

test('a replacement with the same pattern and name cannot inherit another ID’s rule', () => {
  const input = inputFor();
  const hinge = movement(input, 'hinge');
  input.movements.push({ ...hinge, movement_id: 1000 });
  hinge.capability_available_weight_room = false;
  expect(first(reviewProgramming(input, { rules }), 'hinge')).toMatchObject({
    movementId: 1000, purpose: 'standard', amount: 14,
  });
});

test.each([
  [{ timePolicy: { defaultSets: 2, targetSeconds: 75 } }, 'seconds', 75],
  [{ plannedImplement: 'Bodyweight' }, 'reps', 14],
  [{ progressionGroup: 'practice', chainAdvancementReps: 16 }, 'reps', 16],
])('preserves fixed work %j', (metadata, unit, amount) => {
  const input = inputFor();
  Object.assign(movement(input, 'hinge'), metadata);
  expect(first(reviewProgramming(input, { rules }), 'hinge')).toMatchObject({
    fixed: true, amount, unit, maxLoadFraction: null,
  });
});

test('explicit sets, reps and effort survive a conflicting movement rule', () => {
  const input = inputFor({}, { programDays: [{ day_index: 1, focus: 'full',
    slot_overrides: [{ slot_index: 3, sets: 3, reps: 9, target_rpe: 6 }] }] });
  expect(first(reviewProgramming(input, { rules }), 'hinge')).toMatchObject({
    fixed: true, amount: 9, sets: 3, targetRpe: 6,
  });
});

test.each([
  { competitionDate: '2027-01-19', sportId: 'powerlifting' },
  { flawReport: { globalGuardrail: { halt: true } } },
])('preserve protected plan %j', other => {
  const result = reviewProgramming(inputFor({}, other), { rules });
  expect(result.days.length).toBeGreaterThan(0);
  for (const day of result.days) expect(day.slots.every(s => s.fixed)).toBe(true);
});

test('fractional sides round down and a single rep cannot become one per side', () => {
  const opts = { rules: new Map([[id('hinge'), { purpose: 'technique', perSide: true }]]) };
  const result = reviewProgramming(inputFor({ objective: 'power' }), opts);
  expect(first(result, 'hinge')).toMatchObject({ amount: 2, unit: 'reps_each_side' });
  const single = reviewProgramming(inputFor({ objective: 'power' }, { macroBlockIndex: 8 }), opts);
  expect(first(single, 'hinge')).toMatchObject({ amount: 1, unit: 'reps' });
  expect(single.conflicts.length).toBeGreaterThan(0);
});
