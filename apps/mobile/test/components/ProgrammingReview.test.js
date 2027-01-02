// Synthetic inputs only. No live prescriptions or movement classifications.
import { DEFAULT_PROFILE, MOVEMENT_PATTERNS, generateBlock } from '@ak/inference';
import { targetPct } from '../../../../packages/inference/src/blockGenerator';
import { reviewReturn } from '../../../../packages/inference/src/returnReview';
import { LAYOFF_GAP_DAYS } from '../../../../packages/inference/src/returnFromLayoff';
import { reviewProgression, reviewProgressionSeries } from '../../../../packages/inference/src/progressionReview';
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

const singleDay = (objective = 'gpp', other = {}) => {
  const input = inputFor({ objective, weekly_frequency: 1 }, {
    programDays: [{ day_index: 1, focus: 'full' }], ...other,
  });
  input.movements.forEach(m => { m.plannedImplement = 'BB'; });
  return input;
};
const settings = { rules, weeklySets: 90 };
const logFor = (day, objective = 'gpp', pattern = 'squat') => {
  const s = day.slots.find(slot => slot.pattern === pattern);
  return { date: day.date, movementId: s.movementId, unit: s.unit, objective,
    implement: 'BB', finished: true, recovered: true, techniqueMet: true, loadMet: true,
    sets: Array.from({ length: s.sets }, () => ({ amount: s.amount, rpe: s.targetRpe })) };
};
const decision = (result, week, pattern = 'squat') =>
  result.decisions.find(d => d.date === result.days[week - 1].date && d.movementId === id(pattern));

test.each([
  [{}, 'met', 'effort'],
  [{ finished: false }, 'unknown', 'hold'],
  [{ recovered: null }, 'unknown', 'hold'],
  [{ techniqueMet: false }, 'missed', 'review'],
  [{ recovered: false }, 'missed', 'review'],
  [{ loadMet: false }, 'missed', 'review'],
  [{ sets: [{ amount: 1, rpe: 9 }] }, 'missed', 'review'],
  [{ sets: [{ amount: NaN, rpe: 5 }] }, 'unknown', 'hold'],
  [{ objective: 'strength' }, 'unknown', 'hold'],
  [{ unit: 'seconds' }, 'unknown', 'hold'],
  [{ implement: 'DB' }, 'unknown', 'hold'],
  [{ date: '2027-01-30' }, 'unknown', 'hold'],
])('only comparable completed evidence can release a scheduled step %j', (over, evidence, action) => {
  const input = singleDay();
  const [day] = reviewProgression(input, settings, []).days;
  const result = reviewProgression(input, settings, [{ ...logFor(day), ...over }]);
  expect(decision(result, 2)).toMatchObject({ evidence, action });
  const [a, b] = result.days.map(d => d.slots[0]);
  expect(b.targetRpe > a.targetRpe).toBe(action === 'effort');
  expect(b.amount).toBe(a.amount);
  expect(b.sets).toBe(a.sets);
  expect(decision(result, 3)).toMatchObject({ evidence: 'unknown', action: 'hold' });
});

test('duplicate evidence and undeclared implements cannot authorize an increase', () => {
  const input = singleDay();
  const [day] = reviewProgression(input, settings, []).days;
  const log = logFor(day);
  expect(decision(reviewProgression(input, settings, [log, log]), 2).evidence).toBe('unknown');
  delete movement(input, 'squat').plannedImplement;
  expect(decision(reviewProgression(input, settings, [{ ...log, implement: undefined }]), 2).evidence)
    .toBe('unknown');
});

test('hypertrophy wave allows reps after a met exposure, technical work holds', () => {
  const input = singleDay('hypertrophy', { schemaType: 'WAVE' });
  const days = reviewProgression(input, settings, []).days;
  const logs = ['squat', 'rotation'].map(p => logFor(days[1], 'hypertrophy', p));
  const result = reviewProgression(input, settings, logs);
  expect(decision(result, 3)).toMatchObject({ evidence: 'met', action: 'reps' });
  expect(decision(result, 3, 'rotation')).toMatchObject({ evidence: 'met', action: 'hold' });
  expect(result.days[2].slots[0].targetRpe).toBeLessThanOrEqual(result.days[1].slots[0].targetRpe);
});

test.each(['beginner', 'intermediate', 'advanced', 'elite'])('no calendar-only increase over 12 weeks for %s', training_age => {
  const plans = [1, 2, 3].map(macroBlockIndex => reviewProgression(inputFor({ training_age }, {
    macroBlockIndex, longitudinalControl: { introductoryWeek1: macroBlockIndex === 1 },
  }), settings, []));
  expect(plans.map(p => working(p)[0].reps)).toEqual([14, 14, 15]);
  const opening = totals(plans[0].days)[0];
  for (const plan of plans) {
    expect(Math.max(...totals(plan.days))).toBeLessThanOrEqual(opening);
    expect(plan.days.flatMap(d => d.slots).every(s => s.amount <= 14 && s.targetRpe <= 5.5)).toBe(true);
    expect(weekRows(plan.days, 3).length).toBeGreaterThan(0);
    expect(plan.decisions.every(d => d.action !== 'reps' && d.action !== 'effort')).toBe(true);
  }
});

test('deload is measured against delivered work', () => {
  const plan = reviewProgression(singleDay('rehab'), settings, []);
  const [a, b] = plan.days.slice(2).map(d => d.slots[0]);
  expect(b.sets * b.amount).toBeLessThan(a.sets * a.amount);
  expect(b.targetRpe).toBeLessThan(a.targetRpe);
});

test.each([[5, 5], [20, 14]])('cap deload reps at the lower of override %i and generated target', (reps, expected) => {
  const input = singleDay('rehab');
  input.programDays[0].slot_overrides = [{ slot_index: 1, sets: 3, reps }];
  const fixed = reviewProgression(input, settings, []);
  const [before, after] = fixed.days.slice(2).map(d => d.slots[0]);
  expect(before.amount).toBe(reps);
  expect(after.amount).toBe(expected);
  expect(after.sets * after.amount).toBeLessThan(before.sets * before.amount);
  expect(after.targetRpe).toBeLessThanOrEqual(before.targetRpe);
  expect(fixed.baseline.sessions[3].slots[0].reps).toBe(14);
  if (reps === 5) {
    expect([before.sets * before.amount, after.sets * after.amount]).toEqual([15, 10]);
    expect(after.maxLoadFraction).toBeLessThanOrEqual(targetPct(14, after.targetRpe));
  }
});

test('a rep override cannot convert time to repetitions during deload', () => {
  const input = singleDay('rehab');
  movement(input, 'squat').timePolicy = { defaultSets: 2, targetSeconds: 40 };
  input.programDays[0].slot_overrides = [{ slot_index: 1, sets: 3, reps: 5 }];
  const result = reviewProgression(input, settings, []);
  expect(result.days[3].slots[0]).toMatchObject({ amount: 40, sets: 2, unit: 'seconds' });
  expect(result.conflicts.join(' ')).toContain('protected deload needs review');
});

test('a working ceiling of one cannot double the deload sets', () => {
  const input = singleDay('rehab', { longitudinalControl: { patternMrvSets: { squat: 1 } } });
  const result = reviewProgression(input, settings, []);
  expect(result.baseline.sessions.map(d => d.slots[0].sets)).toEqual([1, 1, 1, 2]);
  expect(result.days.map(d => d.slots[0].sets)).toEqual([1, 1, 1, 1]);
  expect(result.conflicts.join(' ')).toContain('no reduction in work');
});

test('one late success releases only the first missed effort step', () => {
  const input = singleDay();
  const days = reviewProgression(input, settings, []).days;
  const met = reviewProgression(input, settings, [logFor(days[1])]);
  const [opening, next, later] = met.baseline.sessions.map(d => d.slots[0].target_rpe);
  expect(later).toBeGreaterThan(next);
  expect(met.days.slice(0, 3).map(d => d.slots[0].targetRpe)).toEqual([opening, opening, next]);
  const all = reviewProgression(input, settings, [logFor(days[0]), logFor(days[1])]);
  expect(all.days[2].slots[0].targetRpe).toBe(later);
});

test.each([3, 4])('a smaller second exposure cannot ratchet down the first, budget %i', weeklySets => {
  const input = inputFor({ weekly_frequency: 2 }, {
    programDays: [1, 3].map(day_index => ({ day_index, focus: 'full' })),
  });
  input.movements = [movement(input, 'hinge')];
  const result = reviewProgression(input, { rules, weeklySets }, []);
  expect(totals(result.days).slice(0, 3)).toEqual([weeklySets, weeklySets, weeklySets]);
});

test('a fixed exposure cannot consume the comparison for a flexible day', () => {
  const input = inputFor({ weekly_frequency: 2 }, { programDays: [
    { day_index: 1, focus: 'full', slot_overrides: [{ slot_index: 1, sets: 2, reps: 5 }] },
    { day_index: 3, focus: 'full' },
  ] });
  const result = reviewProgression(input, settings, []);
  for (const w of [1, 2, 3]) {
    expect(weekRows(result.days, w).filter(s => s.pattern === 'squat').map(s => s.fixed)).toEqual([true, false]);
  }
});

test('an explicit negative recovery signal survives an unfinished session', () => {
  const input = singleDay();
  const [day] = reviewProgression(input, settings, []).days;
  const result = reviewProgression(input, settings, [{ ...logFor(day), recovered: false, finished: false }]);
  expect(decision(result, 2)).toMatchObject({ evidence: 'missed', action: 'review' });
});

test('distinct main and assistance exposures preserve their own targets', () => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 3 });
  const opts = { ...settings, rules: new Map() };
  const assigned = reviewWeeklyWork(input, opts);
  const result = reviewProgression(input, opts, []);
  const amounts = r => weekRows(r.days, 1).filter(s => s.pattern === 'hinge').map(s => s.amount);
  expect(amounts(assigned)).toEqual([5, 8]);
  expect(amounts(result)).toEqual(amounts(assigned));
});

test('the first conditioning day after an introductory week keeps its assigned carry', () => {
  const input = inputFor({ objective: 'strength', weekly_frequency: 6 });
  const assigned = reviewWeeklyWork(input, settings);
  const result = reviewProgression(input, settings, []);
  const carries = (r, week) => weekRows(r.days, week).filter(s => s.pattern === 'carry');
  expect(carries(assigned, 1)).toHaveLength(0);
  expect(carries(assigned, 2).length).toBeGreaterThan(0);
  expect(carries(result, 2)).toHaveLength(carries(assigned, 2).length);
});

function allMet(objective) {
  const input = singleDay(objective);
  const opts = { rules: new Map(), weeklySets: 90 };
  const logs = [];
  for (const week of [0, 1]) {
    const day = reviewProgression(input, opts, logs).days[week];
    logs.push(logFor(day, objective));
  }
  return reviewProgression(input, opts, logs);
}

test('only earned strength steps may raise the load ceiling while reps fall', () => {
  const met = allMet('strength');
  const empty = reviewProgression(singleDay('strength'), settings, []);
  expect(met.days.slice(0, 3).map(d => d.slots[0].amount)).toEqual([5, 4, 3]);
  expect(met.days[2].slots[0].maxLoadFraction).toBeGreaterThan(met.days[0].slots[0].maxLoadFraction);
  expect(empty.days[2].slots[0].maxLoadFraction).toBeLessThanOrEqual(empty.days[0].slots[0].maxLoadFraction);
  expect(met.days[2].slots[0].targetRpe).toBe(met.days[0].slots[0].targetRpe);
});

test.each(['hypertrophy', 'gpp', 'endurance', 'weight_loss'])('met LINEAR work can release effort at flat reps for %s', objective => {
  const result = allMet(objective);
  const [a, , c] = result.days.map(d => d.slots[0]);
  expect(c.amount).toBe(a.amount);
  expect(c.targetRpe).toBeGreaterThan(a.targetRpe);
  expect(c.sets).toBeLessThanOrEqual(a.sets);
});

test.each(['LINEAR', 'WAVE', 'STEP', 'APRE'])('one earned change at most, with protected goals held on %s', schemaType => {
  for (const objective of ['strength', 'power', 'hypertrophy', 'endurance', 'gpp', 'hybrid', 'rehab', 'weight_loss']) {
    const input = singleDay(objective, { schemaType });
    for (const technical of [false, true]) {
      const opts = { ...settings, rules: technical ? new Map([[id('squat'), { purpose: 'technique' }]]) : new Map() };
      const logs = [];
      for (const week of [1, 2]) {
        const before = reviewProgression(input, opts, logs);
        logs.push(logFor(before.days[week - 1], objective));
        const after = reviewProgression(input, opts, logs);
        const [a, b] = after.days.slice(week - 1, week + 1).map(day => day.slots[0]);
        expect(a.pattern).toBe('squat');
        expect(b.pattern).toBe('squat');
        // Effort and its implied load are one channel. Neither can accompany a rep gain.
        const channels = [b.amount > a.amount, b.sets > a.sets,
          b.targetRpe > a.targetRpe || b.maxLoadFraction > a.maxLoadFraction];
        const hold = technical || objective === 'power' || objective === 'rehab';
        expect(channels.filter(Boolean).length).toBeLessThanOrEqual(hold ? 0 : 1);
        expect(decision(after, week + 1).evidence).toBe('met');
        const locked = { ...opts, holdAdvancement: true };
        const heldLogs = reviewProgression(input, locked, []).days.slice(0, week).map(d => logFor(d, objective));
        expect(decision(reviewProgression(input, locked, heldLogs), week + 1))
          .toMatchObject({ action: 'hold', evidence: 'met' });
      }
    }
  }
});

test('twelve weeks can use earned steps only from comparable prior work', () => {
  const blocks = ['2027-01-02', '2027-01-30', '2027-02-27'].map((startDate, i) =>
    singleDay('gpp', { startDate, macroBlockIndex: i + 1, longitudinalControl: { introductoryWeek1: i === 0 } }));
  const empty = reviewProgressionSeries(blocks, settings, []);
  const logs = empty.flatMap(r => r.days.filter(d => !d.deload).map(d => logFor(d)));
  const trained = reviewProgressionSeries(blocks, settings, logs);
  expect(decision(empty[1], 1).evidence).toBe('unknown');
  expect(decision(trained[1], 1).evidence).toBe('met');
  expect(decision(trained[2], 1).evidence).toBe('met');
  movement(blocks[1], 'squat').plannedImplement = 'DB';
  const changed = reviewProgressionSeries(blocks, settings, logs);
  expect(decision(changed[1], 1).evidence).toBe('unknown');
  expect(decision(changed[2], 1).evidence).toBe('unknown');
});

test.each(['beginner', 'intermediate', 'advanced', 'elite'])('retain experience and selected goal during a break (%s)', training_age => {
  const input = inputFor({ objective: 'strength', training_age }, { longitudinalControl: {} });
  const original = generateBlock(input);
  const result = reviewReturn(input, settings, { reason: 'after_break', daysSinceTraining: 5 }, []);
  expect(result).toMatchObject({ goal: 'strength', experience: training_age, checkIn: { isLayoff: false } });
  expect(result.original).toEqual(original);
  expect(result.comparison.baseline.objective).toBe('strength');
  expect(result.comparison.baseline.sessions.filter(s => s.week_index === 1).length).toBeLessThan(6);
  expect(generateBlock(input)).toEqual(original);
});

test('the check-in threshold alone cannot change a prescription', () => {
  const input = inputFor({}, { longitudinalControl: {} });
  const at = gap => reviewReturn(input, settings, { reason: 'ordinary', daysSinceTraining: gap }, []);
  expect(at(LAYOFF_GAP_DAYS - 1).checkIn.isLayoff).toBe(false);
  expect(at(LAYOFF_GAP_DAYS).checkIn.isLayoff).toBe(true);
  expect(at(LAYOFF_GAP_DAYS).comparison).toEqual(at(LAYOFF_GAP_DAYS - 1).comparison);
  expect(at(null)).toMatchObject({ history: 'unknown', checkIn: null, goal: null });
  expect(at(null).comparison.days.filter(d => d.week === 1)).toHaveLength(4);
  expect(at(1).comparison.days.filter(d => d.week === 1)).toHaveLength(6);
});

test('a separate intention cannot remove the legacy return objective or its effort ceiling', () => {
  const result = reviewReturn(inputFor(), settings, {
    reason: 'after_break', daysSinceTraining: 90, underlyingGoal: 'strength',
  }, []);
  expect(result).toMatchObject({ goal: 'strength', objective: 'rehab' });
  const slots = result.comparison.days.flatMap(d => d.slots);
  expect(slots.length).toBeGreaterThan(0);
  expect(slots.every(s => s.targetRpe <= 7)).toBe(true);
});

test.each([NaN, -1, 3.5, Infinity])('an invalid training gap %s cannot imply recent work', daysSinceTraining => {
  expect(() => reviewReturn(inputFor(), settings, { reason: 'ordinary', daysSinceTraining }, [])).toThrow(RangeError);
});

test('return comparison cannot override safety routing or a current goal', () => {
  const ordinary = { reason: 'ordinary', daysSinceTraining: 3 };
  expect(reviewReturn(inputFor(), settings, { ...ordinary, reason: 'injury_or_symptoms' }, []).comparison).toBeNull();
  expect(reviewReturn(inputFor({ injury_flags: [{}] }), settings, ordinary, []).comparison).toBeNull();
  const stopped = inputFor({}, { flawReport: { globalGuardrail: { halt: true } } });
  expect(reviewReturn(stopped, settings, ordinary, []).comparison).toBeNull();
  expect(() => reviewReturn(singleDay(), settings, { ...ordinary, underlyingGoal: 'strength' }, [])).toThrow();
});

test('a break cannot bypass an existing effort reduction', () => {
  const flawReport = { globalGuardrail: null,
    patterns: Object.fromEntries(MOVEMENT_PATTERNS.map(pattern => [pattern, {
      pattern, observations: 21, phi: pattern === 'squat' ? 0.5 : 0,
      flawClass: pattern === 'squat' ? 'caution' : 'neutral', maxJointSev: 0,
    }])),
    windowSummary: { dominantFlaw: 'caution', maxAbsPhi: 0.5, criticalPattern: 'squat' },
  };
  const input = singleDay('gpp', { longitudinalControl: {}, flawReport });
  const baseline = generateBlock(input);
  const introduced = generateBlock({ ...input, longitudinalControl: { introductoryWeek1: true } });
  expect(baseline.sessions[0].slots[0].target_rpe).toBeLessThan(introduced.sessions[0].slots[0].target_rpe);
  const result = reviewReturn(input, settings, { reason: 'after_break', daysSinceTraining: 5 }, []);
  expect(result.comparison).toBeNull();
});

test('a declared return holds earned steps without discarding comparable evidence', () => {
  const input = singleDay('gpp');
  const [day] = reviewProgression(input, settings, []).days;
  const log = logFor(day);
  const run = (reason, daysSinceTraining) =>
    reviewReturn(input, settings, { reason, daysSinceTraining }, [log]).comparison;
  expect(decision(run('ordinary', 3), 2)).toMatchObject({ action: 'effort', evidence: 'met' });
  expect(decision(run('after_break', 3), 2)).toMatchObject({ action: 'hold', evidence: 'met' });
  expect(decision(run('ordinary', null), 2)).toMatchObject({ action: 'hold', evidence: 'met' });
});

test('block two cannot infer higher tolerance solely from a recent date', () => {
  const input = inputFor({ weekly_frequency: 4 }, { macroBlockIndex: 2, longitudinalControl: {} });
  const opening = (reason, daysSinceTraining) => reviewReturn(input, settings, { reason, daysSinceTraining }, []);
  const recent = opening('ordinary', 2);
  const afterBreak = opening('after_break', 58);
  expect(afterBreak.original).toEqual(recent.original);
  expect(afterBreak.checkIn.isLayoff).toBe(true);
  expect(afterBreak.comparison.baseline.coachNotes).not.toEqual(recent.comparison.baseline.coachNotes);
  expect(totals(afterBreak.comparison.days)[0]).toBeLessThanOrEqual(totals(recent.comparison.days)[0]);
});
