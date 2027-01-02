/**
 * Replay one generated block against completed exposures, in date order.
 * This is a comparison, never a writer or a substitute for a stop decision.
 */
import { targetPct, type BlockInput, type GeneratorMovement } from './blockGenerator';
import type { Objective } from './types';
import type { ProgrammingReview, ReviewDay, ReviewSlot } from './programmingReview';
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
  readonly action: 'hold' | 'review' | 'reps' | 'effort' | 'deload' | 'protected';
}

function outcome(
  logs: readonly ExposureLog[], previous: Previous, objective: Objective,
  implement: GeneratorMovement['plannedImplement'],
): Outcome {
  const { slot, date } = previous;
  const matches = logs.filter(l => l.date === date && l.movementId === slot.movementId);
  const log = matches[0];
  if (implement === undefined || matches.length !== 1 || log.finished !== true || log.objective !== objective
    || log.implement !== implement || log.unit !== slot.unit
    || log.sets.length === 0 || log.sets.some(s => !Number.isSafeInteger(s.amount)
      || s.amount < 0 || !Number.isFinite(s.rpe) || s.rpe < 0 || s.rpe > 10)) return 'unknown';
  if (log.techniqueMet === false || log.recovered === false || log.loadMet === false
    || log.sets.length < slot.sets || log.sets.some(s => s.amount < slot.amount || s.rpe > slot.targetRpe)) return 'missed';
  return log.techniqueMet === true && log.recovered === true && log.loadMet === true ? 'met' : 'unknown';
}

const key = (s: ReviewSlot) => [s.movementId, s.purpose, s.unit].join('/');
const count = (days: readonly ReviewDay[], week: number, s: ReviewSlot) =>
  days.filter(d => d.week === week).flatMap(d => d.slots).filter(row => key(row) === key(s)).length;

export function reviewProgression(
  input: BlockInput, options: WeeklyOptions, logs: readonly ExposureLog[],
): ProgrammingReview & { readonly decisions: readonly Decision[] } {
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
  const previous = new Map<string, Previous>();
  const movements = new Map(input.movements.map(m => [m.movement_id, m]));
  // Use the actual opening prescription as the reference, even when the caller
  // has explicitly advanced the program's macro position without logging work.
  const initial = new Map<string, ReviewSlot>();
  for (const d of (opener ?? plan).days.filter(day => day.week === 1)) {
    for (const s of d.slots) if (!initial.has(key(s))) initial.set(key(s), s);
  }
  const days: ReviewDay[] = [];
  for (const day of plan.days) {
    const slots: ReviewSlot[] = [];
    for (const s of day.slots) {
      const k = key(s);
      const last = previous.get(k);
      const ref = last?.slot ?? initial.get(k);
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
          && (s.amount * s.sets >= last.slot.amount * last.slot.sets || s.targetRpe > last.slot.targetRpe)) {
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
      if (!day.deload && evidence === 'met' && sameFrequency
        && s.purpose !== 'technique' && s.purpose !== 'speed' && s.purpose !== 'low_fatigue') {
        if ((objective === 'hypertrophy' || objective === 'endurance') && s.amount > ref.amount) {
          amount = s.amount;
          action = 'reps';
        } else if ((objective === 'strength' || objective === 'gpp' || objective === 'hybrid')
          && s.targetRpe > ref.targetRpe && amount === ref.amount) {
          targetRpe = s.targetRpe;
          action = 'effort';
        }
      }
      const maxLoadFraction = Math.min(s.maxLoadFraction!, targetPct(amount, targetRpe),
        action === 'effort' ? 1 : ref.maxLoadFraction!);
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
      const total = (w: number) => rows(w).filter(s => key(s) === k).reduce((n, s) => n + s.sets * s.amount, 0);
      if (total(week) >= total(week - 1)) conflicts.push(`Week ${week}/${k}: no reduction in work`);
    }
  }
  return { baseline: plan.baseline, days, decisions, conflicts };
}
