/**
 * Replay one generated block against completed exposures, in date order.
 * This is a comparison, never a writer or a substitute for a stop decision.
 */
import { addDaysIso, BLOCK_WEEKS, isoWeekdayOfIso, targetPct, type BlockInput, type GeneratorMovement } from './blockGenerator';
import type { Objective } from './types';
import { reviewProgramming, type ProgrammingReview, type ReviewDay, type ReviewSlot } from './programmingReview';
import { reviewWeeklyWork, type WeeklyOptions } from './weeklyWorkReview';

export interface ExposureLog {
  readonly date: string;
  readonly movementId: number;
  readonly implement: GeneratorMovement['plannedImplement'];
  readonly unit: ReviewSlot['unit'];
  readonly objective: Objective;
  readonly finished: boolean;
  readonly techniqueMet: boolean | null;
  readonly recovered: boolean | null;
  readonly loadMet: boolean | null;
  readonly sets: readonly { amount: number; rpe: number }[];
}

type Outcome = 'unknown' | 'missed' | 'met';
interface Previous {
  date: string;
  slot: ReviewSlot;
}
export interface Decision {
  readonly date: string;
  readonly movementId: number;
  readonly evidence: Outcome;
  readonly action: 'hold' | 'review' | 'reps' | 'effort' | 'load' | 'deload' | 'protected';
}

function outcome(
  logs: readonly ExposureLog[], previous: Previous, objective: Objective,
  implement: GeneratorMovement['plannedImplement'],
): Outcome {
  const { slot, date } = previous;
  const matches = logs.filter(l => l.date === date && l.movementId === slot.movementId);
  const log = matches[0];
  if (matches.length !== 1 || log.objective !== objective
    || log.implement !== implement || log.unit !== slot.unit) return 'unknown';
  if (log.techniqueMet === false || log.recovered === false || log.loadMet === false) return 'missed';
  if (implement === undefined || log.finished !== true || log.sets.length === 0 || log.sets.some(s => !Number.isSafeInteger(s.amount)
      || s.amount < 0 || !Number.isFinite(s.rpe) || s.rpe < 0 || s.rpe > 10)) return 'unknown';
  if (log.sets.length < slot.sets || log.sets.some(s => s.amount < slot.amount || s.rpe > slot.targetRpe)) return 'missed';
  return log.techniqueMet === true && log.recovered === true && log.loadMet === true ? 'met' : 'unknown';
}

const key = (s: ReviewSlot) => [s.movementId, s.purpose, s.unit, s.fixed].join('/');
const role = (s: ReviewSlot) => key(s) + '/' + s.slotIndex;
const exposure = (d: ReviewDay, s: ReviewSlot) => role(s) + '/' + isoWeekdayOfIso(d.date);
const count = (days: readonly ReviewDay[], week: number, s: ReviewSlot) =>
  days.filter(d => d.week === week).flatMap(d => d.slots).filter(row => key(row) === key(s)).length;

// Total sets already include back-offs. Retain at least the top set if a
// ceiling trimmed the slot, matching the session duration calculation.
function workInUnit(slot: ReviewSlot): number {
  if (!slot.backOff || slot.sets <= 1) return slot.sets * slot.amount;
  const backOffSets = Math.min(slot.backOff.sets, slot.sets - 1);
  return (slot.sets - backOffSets) * slot.amount + backOffSets * slot.backOff.reps;
}

export interface ProgressionOptions extends WeeklyOptions {
  /** Preserve evidence and negative signals without releasing a higher target. */
  readonly holdAdvancement?: boolean;
}

export type ProgressionReview = ProgrammingReview & { readonly decisions: readonly Decision[] };

export function reviewProgression(
  input: BlockInput, options: ProgressionOptions, logs: readonly ExposureLog[],
): ProgressionReview {
  return replay(input, options, logs, new Map());
}

/** Only a contiguous run of the same athlete's synthetic blocks can carry
 * evidence forward. Build it from the last actual comparison, never raw logs. */
export function reviewProgressionSeries(
  blocks: readonly BlockInput[], options: ProgressionOptions, logs: readonly ExposureLog[],
): ProgressionReview[] {
  const previous = new Map<string, Previous>();
  return blocks.map((input, i) => {
    const prior = blocks[i - 1];
    if (prior) {
      if (input.startDate !== addDaysIso(prior.startDate, BLOCK_WEEKS * 7) || input.profile.objective !== prior.profile.objective
        || input.profile.training_age !== prior.profile.training_age || input.longitudinalControl?.introductoryWeek1
        || input.competitionDate || prior.competitionDate) previous.clear();
      for (const [k, v] of previous) {
        const id = v.slot.movementId;
        const a = prior.movements.find(m => m.movement_id === id);
        const b = input.movements.find(m => m.movement_id === id);
        if (!a || !b || a.plannedImplement !== b.plannedImplement || a.pattern !== b.pattern
          || a.progressionGroup !== b.progressionGroup || a.chainAdvancementReps !== b.chainAdvancementReps
          // Only the last working week before the planned deload can carry over.
          || v.date < addDaysIso(prior.startDate, (BLOCK_WEEKS - 2) * 7)) previous.delete(k);
      }
    }
    const result = replay(input, options, logs, previous);
    if (result.baseline.recovery) previous.clear();
    return result;
  });
}

function replay(
  input: BlockInput, options: ProgressionOptions, logs: readonly ExposureLog[], previous: Map<string, Previous>,
): ProgressionReview {
  const opener = input.macroBlockIndex && input.macroBlockIndex > 1
    ? reviewWeeklyWork({ ...input, macroBlockIndex: 1, longitudinalControl: {
        ...input.longitudinalControl, introductoryWeek1: true,
      } }, options)
    : null;
  const openingSets = opener?.days.filter(d => d.week === 1).flatMap(d => d.slots)
    .reduce((total, slot) => total + slot.sets, 0);
  const plan = reviewWeeklyWork(input, { ...options,
    weeklySets: Math.min(options.weeklySets, openingSets ?? options.weeklySets),
  });
  const decisions: Decision[] = [];
  if (plan.baseline.recovery) return { ...plan, decisions };
  const conflicts = [...plan.conflicts];
  const movements = new Map(input.movements.map(m => [m.movement_id, m]));
  // Use the actual opening prescription as the reference, even when the caller
  // has explicitly advanced the program's macro position without logging work.
  const initial = new Map<string, ReviewSlot>();
  for (const d of (opener ?? plan).days.filter(day => day.week === 1)) {
    for (const s of d.slots) {
      initial.set(exposure(d, s), s);
      if (!initial.has(role(s))) initial.set(role(s), s);
    }
  }
  // A day omitted during introduction can be the first opportunity to
  // practise a movement. Find its opening target without reintroducing that
  // date into the schedule or supplying any evidence of successful work.
  let fullOpening: readonly ReviewDay[] | undefined;
  const openingFor = (day: ReviewDay, s: ReviewSlot) => {
    const seen = initial.get(exposure(day, s)) ?? initial.get(role(s));
    if (seen) return seen;
    fullOpening ??= reviewProgramming({
      ...input, macroBlockIndex: 1,
      longitudinalControl: { ...input.longitudinalControl, introductoryWeek1: false },
    }, options).days.filter(d => d.week === 1);
    return fullOpening.find(d => isoWeekdayOfIso(d.date) === isoWeekdayOfIso(day.date))
      ?.slots.find(row => role(row) === role(s));
  };
  const days: ReviewDay[] = [];
  // Release at most the next distinct offered value. A late success must not
  // collect every step that the athlete previously missed.
  const nextStep = (slot: ReviewSlot, field: 'amount' | 'targetRpe', from: number, week: number) =>
    Math.min(slot[field], ...plan.days.filter(d => d.week <= week && !d.deload)
      .flatMap(d => d.slots).filter(row => role(row) === role(slot) && row[field] > from)
      .map(row => row[field]));
  for (const day of plan.days) {
    const slots: ReviewSlot[] = [];
    const sourceDay = plan.baseline.sessions.find(d => d.session_date === day.date);
    const preference = input.programDays?.find(d => d.day_index === sourceDay?.day_index);
    for (const scheduled of day.slots) {
      // Owner-approved ceiling only on a scheduled deload. Preserve seconds,
      // routine assignments, recovery, competition tapers and the load limit.
      const override = day.deload && !day.taper && scheduled.unit === 'reps'
        && !preference?.routine_assignment
        ? preference?.slot_overrides?.find(o => o.slot_index === scheduled.slotIndex)?.reps
        : null;
      const s = override != null && override < scheduled.amount ? {
        ...scheduled, amount: override,
        maxLoadFraction: Math.min(scheduled.maxLoadFraction ?? 1, targetPct(scheduled.amount, scheduled.targetRpe)),
      } : scheduled;
      const k = exposure(day, s);
      const last = previous.get(k);
      const ref = last?.slot ?? openingFor(day, s);
      const evidence = last && !last.slot.fixed
        ? outcome(logs, last, input.profile.objective, movements.get(s.movementId)?.plannedImplement)
        : 'unknown';
      const record = (action: Decision['action']) =>
        decisions.push({ date: day.date, movementId: s.movementId, action, evidence });
      if (s.fixed || day.taper) {
        slots.push(s);
        record('protected');
        if (!day.deload && ref && (s.sets > ref.sets || s.targetRpe > ref.targetRpe || s.amount > ref.amount)) {
          conflicts.push(`${day.date}/${k}: protected increase needs review`);
        }
        if (day.deload && !day.taper && last
          && (workInUnit(s) >= workInUnit(last.slot) || s.targetRpe > last.slot.targetRpe)) {
          conflicts.push(`${day.date}/${k}: protected deload needs review`);
        }
        if (!day.deload) previous.set(k, { date: day.date, slot: s });
        continue;
      }
      if (!ref || ref.fixed) {
        conflicts.push(`${day.date}/${k}: missing comparable opening work`);
        record('review');
        continue;
      }
      if (day.deload && count(days, day.week, s) >= count(days, day.week - 1, s)) {
        conflicts.push(`${day.date}/${k}: no matching deload exposure`);
        record('deload');
        continue;
      }
      let amount = Math.min(s.amount, ref.amount);
      let targetRpe = Math.min(s.targetRpe, ref.targetRpe);
      const sets = Math.min(s.sets, day.deload ? Math.ceil(ref.sets / 2) : ref.sets);
      let action: Decision['action'] = day.deload ? 'deload' : evidence === 'missed' ? 'review' : 'hold';
      const sameFrequency = count(plan.days, day.week, s) <= count(plan.days, day.week - 1, s);
      const objective = input.profile.objective;
      // Release only a step the chosen scheme already offers. Do not combine
      // rising attendance, sets, reps and effort. Skill and speed require review.
      if (!options.holdAdvancement && !day.deload && evidence === 'met' && sameFrequency
        && s.purpose !== 'technique' && s.purpose !== 'speed' && s.purpose !== 'low_fatigue') {
        if ((objective === 'hypertrophy' || objective === 'endurance') && s.amount > ref.amount) {
          amount = nextStep(s, 'amount', ref.amount, day.week);
          action = 'reps';
        } else if (objective === 'strength' && amount < ref.amount
          && s.maxLoadFraction! > ref.maxLoadFraction!) {
          // The scheme trades reps for load. Keep effort flat and release
          // only the next offered load ceiling, never an automatic weight.
          action = 'load';
        } else if (objective !== 'power' && objective !== 'rehab'
          && s.targetRpe > ref.targetRpe && s.amount === ref.amount) {
          targetRpe = nextStep(s, 'targetRpe', ref.targetRpe, day.week);
          action = 'effort';
        }
      }
      const loadSteps = action === 'load' ? plan.days.filter(d => d.week <= day.week && !d.deload)
        .flatMap(d => d.slots).filter(row => role(row) === role(s))
        .map(row => Math.min(row.maxLoadFraction!, targetPct(row.amount, targetRpe)))
        .filter(load => load > ref.maxLoadFraction!) : [];
      if (action === 'load' && loadSteps.length === 0) action = 'hold';
      const maxLoadFraction = Math.min(s.maxLoadFraction!, targetPct(amount, targetRpe),
        action === 'load' ? Math.min(...loadSteps) : action === 'effort' ? 1 : ref.maxLoadFraction!);
      const revised = { ...s, amount, sets, targetRpe, maxLoadFraction };
      slots.push(revised);
      record(action);
      if (!day.deload) previous.set(k, { date: day.date, slot: revised });
    }
    days.push({ ...day, slots });
  }
  // Verify delivered work by unit. A protected exercise can make a nominal
  // deload equal to or larger than its preceding week. Surface that conflict.
  for (const week of new Set(days.filter(d => d.deload && !d.taper).map(d => d.week))) {
    const rows = (w: number) => days.filter(d => d.week === w).flatMap(d => d.slots);
    for (const k of new Set(rows(week).map(key))) {
      const total = (w: number) => rows(w).filter(s => key(s) === k).reduce((n, s) => n + workInUnit(s), 0);
      if (total(week) >= total(week - 1)) conflicts.push(`Week ${week}/${k}: no reduction in work`);
    }
  }
  return { baseline: plan.baseline, days, decisions, conflicts };
}
