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
])('preserves fixed work %j', (metadata, unit, amount) => {
  const input = inputFor();
  Object.assign(movement(input, 'hinge'), metadata);
  expect(first(reviewProgramming(input, { rules }), 'hinge')).toMatchObject({
    fixed: true, amount, unit, maxLoadFraction: null,
  });
});

test.each([[undefined, 8], [16, 16]])('protect the bodyweight ladder floor %s independently of loaded work', (bar, amount) => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 1 });
  const m = movement(input, 'squat');
  Object.assign(m, { progressionGroup: 'practice', chainAdvancementReps: bar, plannedImplement: 'Bodyweight' });
  const opts = { rules: new Map() };
  expect(first(reviewProgramming(input, opts), 'squat')).toMatchObject({ fixed: true, amount });
  m.plannedImplement = 'BB';
  expect(first(reviewProgramming(input, opts), 'squat').amount).toBe(5);
  expect(m.progressionGroup).toBe('practice');
});

test.each(['squat', 'push_h', 'hinge'])('a loaded primary %s uses its goal with real ladder membership', pattern => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 1 }, {
    programDays: [{ day_index: 1, focus: pattern === 'hinge' ? 'lower' : 'full' }],
  });
  const m = movement(input, pattern);
  Object.assign(m, { progressionGroup: 'fixture', plannedImplement: 'BB' });
  const result = reviewProgramming(input, { rules: new Map() });
  expect(result.days.slice(0, 3).map(d => d.slots.find(s => s.pattern === pattern)?.amount)).toEqual([5, 4, 3]);
  expect(result.baseline.sessions.slice(0, 3).map(d => d.slots.find(s => s.movement_id === m.movement_id)?.reps))
    .toEqual([8, 8, 8]);
  for (const [i, day] of result.days.slice(0, 3).entries()) {
    const original = result.baseline.sessions[i].slots.find(s => s.movement_id === m.movement_id);
    const actual = day.slots.find(s => s.movementId === m.movement_id);
    expect(actual.maxLoadFraction).toBeLessThanOrEqual(targetPct(original.reps, original.target_rpe));
  }
});

test.each([{ sets: 2 }, { target_rpe: 6 }])('a partial override preserves the full original ladder prescription %j', change => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 1 }, {
    programDays: [{ day_index: 1, focus: 'lower', slot_overrides: [{ slot_index: 1, ...change }] }],
  });
  Object.assign(movement(input, 'squat'), { progressionGroup: 'fixture', plannedImplement: 'BB' });
  const result = reviewProgramming(input, { rules: new Map() });
  expect(result.baseline.sessions[0].slots[0].reps).toBe(8);
  expect(result.days).toHaveLength(result.baseline.sessions.length);
  for (const [i, day] of result.days.entries()) {
    const original = result.baseline.sessions[i].slots[0];
    expect(day.slots[0]).toMatchObject({
      fixed: true, amount: original.reps, sets: original.sets,
      targetRpe: original.target_rpe, maxLoadFraction: null,
    });
  }
});

test('a missing implement is explicitly under review and cannot inherit the loaded rule', () => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 1 });
  movement(input, 'squat').progressionGroup = 'fixture';
  const result = reviewProgramming(input, { rules: new Map([[id('squat'), { purpose: 'heavy' }]]) });
  expect(first(result, 'squat').amount).toBe(8);
  expect(result.conflicts.some(c => c.includes('undeclared implement'))).toBe(true);
});

test('a loaded ladder movement can be counted per side without doubling the total', () => {
  const input = inputFor();
  Object.assign(movement(input, 'rotation'), { progressionGroup: 'fixture', plannedImplement: 'KB' });
  expect(first(reviewProgramming(input, { rules }), 'rotation')).toMatchObject({ amount: 5, unit: 'reps_each_side' });
});

test('explicit sets, reps and effort survive a conflicting movement rule', () => {
  const input = inputFor({}, { programDays: [{ day_index: 1, focus: 'full',
    slot_overrides: [{ slot_index: 3, sets: 3, reps: 9, target_rpe: 6 }] }] });
  expect(first(reviewProgramming(input, { rules }), 'hinge')).toMatchObject({
    fixed: true, amount: 9, sets: 3, targetRpe: 6,
  });
});

function expectProtected(result, day) {
  const original = result.baseline.sessions.find(s => s.session_date === day.date);
  expect(day.slots.length).toBeGreaterThan(0);
  expect(day.slots).toHaveLength(original.slots.length);
  original.slots.forEach((s, i) => expect(day.slots[i]).toMatchObject({
    movementId: s.movement_id, fixed: true, sets: s.sets, amount: s.reps, targetRpe: s.target_rpe,
  }));
}

test('halt protects every day', () => {
  const result = reviewProgramming(inputFor({}, { flawReport: { globalGuardrail: { halt: true } } }), { rules });
  expect(result.days.length).toBeGreaterThan(0);
  for (const day of result.days) expectProtected(result, day);
});

test.each(['2026-12-01', '2027-01-02', '2027-03-12', '2027-01-19'])('protect only actual taper %s', competitionDate => {
  const result = reviewProgramming(inputFor({}, { competitionDate, sportId: 'powerlifting' }), { rules });
  expect(first(result, 'hinge').amount).toBe(5);
  if (competitionDate === '2027-01-19') {
    const taper = result.days.filter(d => d.week === 3);
    expect(taper.length).toBeGreaterThan(0);
    for (const day of taper) expectProtected(result, day);
  }
});

test.each([
  [{ plannedImplement: 'Bodyweight' }, 'reps', 14],
  [{ timePolicy: { defaultSets: 2, targetSeconds: 30 } }, 'seconds', 30],
])('flag ambiguous per-side interpretation on protected work %j', (metadata, unit, amount) => {
  const input = inputFor();
  Object.assign(movement(input, 'rotation'), metadata);
  const result = reviewProgramming(input, { rules });
  expect(first(result, 'rotation')).toMatchObject({ unit, amount, fixed: true });
  expect(result.conflicts.join(' ')).toContain('per-side');
});

test.each([1, 2])('strength top single remains protected at a ceiling of %d', squat => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 1 }, {
    macroBlockIndex: 5, longitudinalControl: { patternMrvSets: { squat } },
    programDays: [{ day_index: 1, focus: 'full' }],
  });
  const result = reviewProgramming(input, { rules: new Map([[id('squat'), { purpose: 'technique' }]]) });
  expect(first(result, 'squat')).toMatchObject({ sets: squat, amount: 1, fixed: true, targetRpe: 8 });
});

test('fractional sides round down and a single rep cannot become one per side', () => {
  const opts = { rules: new Map([[id('hinge'), { purpose: 'technique', perSide: true }]]) };
  const result = reviewProgramming(inputFor({ objective: 'power' }), opts);
  expect(first(result, 'hinge')).toMatchObject({ amount: 2, unit: 'reps_each_side' });
  const single = reviewProgramming(inputFor({ objective: 'power' }, { macroBlockIndex: 8 }), opts);
  expect(first(single, 'hinge')).toMatchObject({ amount: 1, unit: 'reps' });
  expect(single.conflicts.length).toBeGreaterThan(0);
});
