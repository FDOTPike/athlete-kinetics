// Synthetic inputs only. No live prescriptions or movement classifications.
import { DEFAULT_PROFILE, MOVEMENT_PATTERNS, generateBlock } from '@ak/inference';
import { targetPct } from '../../../../packages/inference/src/blockGenerator';
import { reviewWeeklyWork } from '../../../../packages/inference/src/weeklyWorkReview';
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

const countSets = slots => slots.reduce((n, s) => n + s.sets, 0);
const weekRows = (days, week) => days.filter(day => day.week === week).flatMap(day => day.slots);
const totals = days => [1, 2, 3, 4].map(w => countSets(weekRows(days, w)));
const baselineTotals = plan => [1, 2, 3, 4].map(w =>
  countSets(plan.sessions.filter(day => day.week_index === w).flatMap(day => day.slots)));

test('allocate across dates with the actual opening week as a ceiling', () => {
  const input = inputFor();
  const result = reviewWeeklyWork(input, { rules, weeklySets: 90 });
  expect(baselineTotals(result.baseline)).toEqual([40, 90, 90, 60]);
  const [opening, second, third] = totals(result.days);
  expect(opening).toBeGreaterThan(0);
  expect(opening).toBeLessThanOrEqual(40);
  expect(second).toBeGreaterThan(0);
  expect(third).toBeGreaterThan(0);
  expect(second).toBeLessThanOrEqual(opening);
  expect(third).toBeLessThanOrEqual(opening);
  expect(result.conflicts).toEqual([]);
  for (const pattern of ['hinge', 'rotation']) {
    const exposures = result.days.filter(d => d.slots.some(s => s.pattern === pattern));
    expect(exposures.length).toBeGreaterThan(1);
    expect(exposures.filter(d => d.week === 2).length).toBeLessThan(6);
    for (const [i, d] of exposures.entries()) {
      if (i) expect(Date.parse(d.date) - Date.parse(exposures[i - 1].date)).toBeGreaterThan(86400000);
    }
  }
});

test.each([45, 60, 90, 120])('time ceiling %i cannot raise a fixed workload', session_duration_cap_min => {
  const result = reviewWeeklyWork(inputFor({ session_duration_cap_min }), {
    rules, weeklySets: 8, patternSets: new Map([['hinge', 1]]),
  });
  for (const w of [1, 2, 3, 4]) {
    const rows = weekRows(result.days, w);
    expect(countSets(rows)).toBeLessThanOrEqual(8);
    expect(countSets(rows.filter(s => s.pattern === 'hinge'))).toBeLessThanOrEqual(1);
  }
  expect(totals(result.days)[0]).toBeGreaterThan(0);
});

test('seven days cross the week boundary and alternate IDs share family recovery', () => {
  const input = inputFor({ weekly_frequency: 7 }, { longitudinalControl: {} });
  const other = { ...movement(input, 'squat'), movement_id: 101, name: 'Alternate' };
  input.movements.push(other);
  const result = reviewWeeklyWork(input, {
    rules, weeklySets: 150, families: new Map([[id('squat'), 'squat'], [101, 'squat']]),
  });
  const dates = result.days.filter(d => d.slots.some(s => s.pattern === 'squat')).map(d => d.date);
  expect(dates).toContain('2027-01-08');
  expect(dates).not.toContain('2027-01-09');
  expect(dates).toContain('2027-01-10');
  expect(new Set(result.baseline.sessions.map(d => d.slots[0].movement_id)).size).toBe(2);
});

test('reserve the athlete’s choice first and surface an impossible budget', () => {
  const input = inputFor({}, { programDays: [1, 2].map(day_index => ({
    day_index, focus: 'full', slot_overrides: [{ slot_index: 3, sets: 3, reps: 9 }],
  })) });
  const result = reviewWeeklyWork(input, { rules, weeklySets: 2 });
  expect(result.conflicts.join(' ')).toContain('protected exposure collision');
  expect(result.conflicts.join(' ')).toContain('exceeds allowance');
  expect(weekRows(result.days, 1).map(s => s.sets)).toEqual([3, 3]);
});

test('no unapproved replacement when only one available movement can be trained', () => {
  const input = inputFor();
  input.movements = [movement(input, 'hinge')];
  const result = reviewWeeklyWork(input, { rules, weeklySets: 12 });
  expect(result.days.some(d => d.slots.length === 0)).toBe(true);
  expect(new Set(result.days.flatMap(d => d.slots.map(s => s.pattern)))).toEqual(new Set(['hinge']));
});

test.each([-1, 1.1, NaN, Infinity])('invalid weekly envelope %s refuses comparison', weeklySets => {
  expect(() => reviewWeeklyWork(inputFor(), { rules, weeklySets })).toThrow(RangeError);
});

test('a protected technical bodyweight exposure still needs recovery review', () => {
  const input = inputFor();
  movement(input, 'rotation').plannedImplement = 'Bodyweight';
  const compare = rules => reviewWeeklyWork(input, { rules, weeklySets: 90 });
  const control = compare(new Map());
  expect(control.conflicts.join(' ')).not.toContain('protected exposure collision');
  const classified = compare(new Map([[id('rotation'), { purpose: 'technique' }]]));
  expect(classified.conflicts.join(' ')).toContain('protected exposure collision');
  expect(classified.days).toEqual(control.days);
});

test.each([true, false])('partial variation mapping cannot suppress hinge protection %s', partial => {
  const input = inputFor({}, { programDays: [1, 2].map(day_index => ({
    day_index, focus: 'full', movement_preferences: [{
      slot_index: 3, pattern: 'hinge', movement_id: day_index === 1 ? id('hinge') : 101,
    }],
  })) });
  input.movements.push({ ...movement(input, 'hinge'), movement_id: 101, name: 'Variant' });
  const result = reviewWeeklyWork(input, {
    rules, weeklySets: 60, families: partial ? new Map([[101, 'variation']]) : undefined,
  });
  expect(weekRows(result.days, 1).filter(s => s.pattern === 'hinge').map(s => s.movementId))
    .toEqual([id('hinge'), 101]);
  expect(result.conflicts.join(' ')).toContain('protected exposure collision');
});

test('recovery reports irreducible work above the allowance without changing it', () => {
  const input = inputFor({}, { flawReport: { globalGuardrail: { halt: true } } });
  const check = weeklySets => reviewWeeklyWork(input, { rules: new Map(), weeklySets });
  const tight = check(0);
  const adequate = check(90);
  expect(tight.conflicts.filter(c => c.includes('exceeds allowance'))).toHaveLength(4);
  expect(adequate.conflicts.join(' ')).not.toContain('exceeds allowance');
  expect(tight.days).toEqual(adequate.days);
  for (const day of tight.days) expectProtected(tight, day);
});

test.each([true, false])('the weekly comparison reserves a real deload, intro %s', introductoryWeek1 => {
  const input = inputFor({}, { longitudinalControl: { introductoryWeek1 } });
  const result = reviewWeeklyWork(input, { rules, weeklySets: 90 });
  const work = totals(result.days);
  expect(work[3]).toBeGreaterThan(0);
  expect(work[3]).toBeLessThan(work[2]);
});

test.each([true, false])('adjacent squat variants need a family or a warning, mapped %s', mapped => {
  const input = inputFor();
  input.movements.push({ ...movement(input, 'squat'), movement_id: 101, name: 'Second squat' });
  const result = reviewWeeklyWork(input, { rules, weeklySets: 90,
    families: mapped ? new Map([[id('squat'), 'squat'], [101, 'squat']]) : undefined });
  const dates = result.days.filter(d => d.slots.some(s => s.pattern === 'squat')).map(d => Date.parse(d.date));
  const adjacent = dates.some((date, i) => i && date - dates[i - 1] === 86400000);
  expect(adjacent).toBe(!mapped);
  expect(result.conflicts.some(c => c.includes('adjacent squat variants'))).toBe(!mapped);
});

test('complete omission under a tight allowance is explicit', () => {
  const result = reviewWeeklyWork(inputFor(), { rules, weeklySets: 1 });
  expect(totals(result.days)).toEqual([1, 1, 1, 1]);
  expect(result.conflicts.join(' ')).toContain('no exposure within constraints');
});
