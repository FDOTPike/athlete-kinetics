/**
 * #427. Shadow planning only. This output deliberately cannot be passed to
 * the block writer. The baseline remains the authority for eligibility,
 * equipment, exercise choice and the athlete's explicit instructions.
 */
import {
  addDaysIso, generateBlock, isPurelyBodyweight, targetPct,
  type BlockInput, type BlockPlan, type PlannedSessionPlan, type PlannedSlotPlan,
} from './blockGenerator';
import { applyPurposeLimits, type RoutineStressPurpose } from './routineMicrocycle';
import type { MovementPattern } from './types';

export interface MovementRule {
  readonly purpose: RoutineStressPurpose;
  /** Supplied by the reviewer. Never deduce laterality from the exercise name. */
  readonly perSide?: boolean;
}

export interface ReviewOptions {
  readonly rules: ReadonlyMap<number, MovementRule>;
}

export interface ReviewSlot {
  readonly movementId: number;
  readonly slotIndex: number;
  readonly pattern: MovementPattern;
  readonly purpose: RoutineStressPurpose | 'standard';
  readonly fixed: boolean;
  readonly unit: 'reps' | 'reps_each_side' | 'seconds' | 'rounds';
  readonly amount: number;
  readonly sets: number;
  readonly targetRpe: number;
  /** Upper bound only, never a load recommendation. Fewer reps at the same
   * effort would otherwise silently ask for a heavier weight. */
  readonly maxLoadFraction: number | null;
  readonly backOff?: PlannedSlotPlan['backOff'];
}

export interface ReviewDay {
  readonly date: string;
  readonly week: number;
  readonly deload: boolean;
  readonly taper: boolean;
  readonly slots: readonly ReviewSlot[];
}

export interface ProgrammingReview {
  readonly baseline: BlockPlan;
  readonly days: readonly ReviewDay[];
  readonly conflicts: readonly string[];
}

export function reviewProgramming(input: BlockInput, options: ReviewOptions): ProgrammingReview {
  const baseline = generateBlock(input);
  const conflicts: string[] = [];
  const movements = new Map(input.movements.map(m => [m.movement_id, m]));
  // Owner decision for this comparison only. Ladder achievement stays on
  // the original movement. Suppress its planning floor only for confirmed
  // loaded implements. Keep the original plan available as an exact control.
  const withLoadedLadder = input.movements.some(m => m.progressionGroup !== undefined
    && m.plannedImplement !== undefined && !isPurelyBodyweight(m));
  const candidate = withLoadedLadder && !baseline.recovery ? generateBlock({
    ...input,
    movements: input.movements.map(m => m.plannedImplement === undefined || isPurelyBodyweight(m)
      ? m : { ...m, progressionGroup: undefined, chainAdvancementReps: undefined }),
  }) : baseline;
  const daysByIndex = new Map(input.programDays?.map(d => [d.day_index, d]));
  // Match the generator's open-left, closed-right competition week.
  const taper = (day: PlannedSessionPlan): boolean => {
    const start = addDaysIso(input.startDate, (day.week_index - 1) * 7);
    const event = input.competitionDate;
    return !baseline.recovery && !!event && /^\d{4}-\d{2}-\d{2}$/.test(event)
      && event > start && event <= addDaysIso(start, 7);
  };
  const resolve = (day: PlannedSessionPlan, slot: PlannedSlotPlan, proposed: PlannedSlotPlan): ReviewSlot => {
    const movement = movements.get(slot.movement_id);
    if (!movement) throw new Error('Planned movement missing from generator input');
    const rule = options.rules.get(movement.movement_id);
    const preference = daysByIndex.get(day.day_index);
    const timed = movement.timePolicy;
    const rounds = movement.pattern === 'locomotion';
    // Locks also apply to deload rows, where athleteOverride can be absent.
    // Protect every single, including a top single whose back-offs were trimmed.
    const fixed = baseline.recovery || taper(day) || slot.reps === 1 || proposed.reps === 1
      || preference?.routine_assignment != null
      || preference?.slot_overrides?.some(o => o.slot_index === slot.slot_index) === true
      || slot.athleteOverride !== undefined || slot.backOff !== undefined
      || isPurelyBodyweight(movement)
      || timed !== undefined || rounds;
    const unresolved = movement.progressionGroup !== undefined && movement.plannedImplement === undefined
      && !timed && !rounds;
    const source = fixed || unresolved ? slot : proposed;
    const dose = { sets: source.sets, reps: source.reps, targetRpe: source.target_rpe };
    if (unresolved) {
      conflicts.push(`${day.session_date}/${slot.slot_index}: undeclared implement needs review`);
    }
    const perSide = !fixed && !unresolved && rule?.perSide === true;
    if ((fixed || unresolved) && rule?.perSide) {
      conflicts.push(`${day.session_date}/${slot.slot_index}: protected dose has unresolved per-side units`);
    }
    if (!fixed && !unresolved && rule) {
      // The existing total is an upper bound. Never double a generic rep target.
      if (perSide) dose.reps = Math.floor(dose.reps / 2);
      applyPurposeLimits(dose, rule.purpose);
    }
    return {
      movementId: slot.movement_id, slotIndex: slot.slot_index, pattern: movement.pattern,
      purpose: fixed || unresolved ? 'standard' : rule?.purpose ?? 'standard', fixed,
      unit: timed ? 'seconds' : rounds ? 'rounds' : perSide ? 'reps_each_side' : 'reps',
      amount: timed?.targetSeconds ?? dose.reps,
      sets: timed?.defaultSets ?? dose.sets, targetRpe: dose.targetRpe,
      maxLoadFraction: fixed ? null : Math.min(
        targetPct(slot.reps, slot.target_rpe), targetPct(dose.reps, dose.targetRpe),
      ),
      ...(slot.backOff ? { backOff: { ...slot.backOff } } : {}),
    };
  };
  // Recomputing a ladder can alter time fit. Keep the baseline schedule and
  // compare only the same exercise at the same position on the same date.
  const byDate = new Map(candidate.sessions.map(day => [day.session_date, day]));
  const days = baseline.sessions.map(day => ({
    date: day.session_date, week: day.week_index, taper: taper(day), deload: day.phase === 'deload',
    slots: day.slots.map(slot => {
      const proposed = byDate.get(day.session_date)?.slots.find(s =>
        s.slot_index === slot.slot_index && s.movement_id === slot.movement_id);
      if (!proposed) conflicts.push(`${day.session_date}/${slot.slot_index}: no matching candidate slot`);
      return resolve(day, slot, proposed ?? slot);
    }),
  }));
  return { baseline, days, conflicts };
}
