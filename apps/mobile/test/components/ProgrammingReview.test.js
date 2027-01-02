// Synthetic inputs only. No live prescriptions or movement classifications.
import { DEFAULT_PROFILE, MOVEMENT_PATTERNS, generateBlock } from '@ak/inference';
import { targetPct } from '../../../../packages/inference/src/blockGenerator';
import { reviewProgression } from '../../../../packages/inference/src/progressionReview';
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

test('halt protects every day', () => {
  const result = reviewProgramming(inputFor({}, { flawReport: { globalGuardrail: { halt: true } } }), { rules });
  expect(result.days.length).toBeGreaterThan(0);
  for (const day of result.days) expect(day.slots.every(s => s.fixed)).toBe(true);
});

test.each(['2026-12-01', '2027-01-02', '2027-03-12', '2027-01-19'])('protect only actual taper %s', competitionDate => {
  const result = reviewProgramming(inputFor({}, { competitionDate, sportId: 'powerlifting' }), { rules });
  expect(first(result, 'hinge').amount).toBe(5);
  if (competitionDate === '2027-01-19') {
    const taper = result.days.filter(d => d.week === 3);
    expect(taper.length).toBeGreaterThan(0);
    expect(taper.every(day => day.slots.every(s => s.fixed))).toBe(true);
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

test('deload is measured against delivered work, including a protected override reversal', () => {
  const plan = reviewProgression(singleDay('rehab'), settings, []);
  const [a, b] = plan.days.slice(2).map(d => d.slots[0]);
  expect(b.sets * b.amount).toBeLessThan(a.sets * a.amount);
  expect(b.targetRpe).toBeLessThan(a.targetRpe);
  const input = singleDay('rehab');
  input.programDays[0].slot_overrides = [{ slot_index: 1, sets: 3, reps: 5 }];
  const fixed = reviewProgression(input, settings, []);
  expect(fixed.days.slice(2).map(d => d.slots[0].sets * d.slots[0].amount)).toEqual([15, 28]);
  expect(fixed.conflicts.join(' ')).toContain('protected deload needs review');
});

test('a working ceiling of one cannot double the deload sets', () => {
  const input = singleDay('rehab', { longitudinalControl: { patternMrvSets: { squat: 1 } } });
  const result = reviewProgression(input, settings, []);
  expect(result.baseline.sessions.map(d => d.slots[0].sets)).toEqual([1, 1, 1, 2]);
  expect(result.days.map(d => d.slots[0].sets)).toEqual([1, 1, 1, 1]);
  expect(result.conflicts.join(' ')).toContain('no reduction in work');
});
