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
import { DEFAULT_ADVANCEMENT_POLICY } from './progressionEngine';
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
  // Isolate the L2 / #219 conflict without reimplementing the strength
  // schedule or silently classifying an undeclared implement. Only compare
  // identical placements. The control is never used as the saved plan.
  const nonBodyweightChain = input.movements.some(m =>
    m.progressionGroup !== undefined && !isPurelyBodyweight(m));
  const control = nonBodyweightChain && input.profile.objective === 'strength'
    ? generateBlock({
        ...input,
        movements: input.movements.map(m => isPurelyBodyweight(m)
          ? m : { ...m, progressionGroup: undefined, chainAdvancementReps: undefined }),
      })
    : null;
  const daysByIndex = new Map(input.programDays?.map(d => [d.day_index, d]));
  // Match the generator's open-left, closed-right competition week.
  const taper = (day: PlannedSessionPlan): boolean => {
    const start = addDaysIso(input.startDate, (day.week_index - 1) * 7);
    const event = input.competitionDate;
    return !baseline.recovery && !!event && /^\d{4}-\d{2}-\d{2}$/.test(event)
      && event > start && event <= addDaysIso(start, 7);
  };
  const resolve = (day: PlannedSessionPlan, slot: PlannedSlotPlan): ReviewSlot => {
    const movement = movements.get(slot.movement_id);
    if (!movement) throw new Error('Planned movement missing from generator input');
    const rule = options.rules.get(movement.movement_id);
    const preference = daysByIndex.get(day.day_index);
    const timed = movement.timePolicy;
    const rounds = movement.pattern === 'locomotion';
    // Locks also apply to deload rows, where athleteOverride can be absent.
    // Protect every single, including a top single whose back-offs were trimmed.
    const fixed = baseline.recovery || taper(day) || slot.reps === 1
      || preference?.routine_assignment != null
      || preference?.slot_overrides?.some(o => o.slot_index === slot.slot_index) === true
      || slot.athleteOverride !== undefined || slot.backOff !== undefined
      || isPurelyBodyweight(movement)
      || timed !== undefined || rounds;
    const dose = { sets: slot.sets, reps: slot.reps, targetRpe: slot.target_rpe };
    const chain = movement.progressionGroup !== undefined;
    if (chain && !isPurelyBodyweight(movement) && control && day.phase !== 'deload') {
      const peer = control.sessions.find(d => d.session_date === day.session_date)
        ?.slots.find(s => s.slot_index === slot.slot_index && s.movement_id === slot.movement_id);
      if (peer && peer.reps !== slot.reps) {
        conflicts.push(`${day.session_date}/${slot.slot_index}: ladder changes ${peer.reps} reps to ${slot.reps}`);
      }
    }
    const perSide = !fixed && !chain && rule?.perSide === true;
    if ((fixed || chain) && rule?.perSide) {
      conflicts.push(`${day.session_date}/${slot.slot_index}: protected dose has unresolved per-side units`);
    }
    if (!fixed && rule) {
      // The existing total is an upper bound. Never double a generic rep target.
      if (perSide) dose.reps = Math.floor(dose.reps / 2);
      applyPurposeLimits(dose, rule.purpose);
      // L2 protects the working rep floor, not every set or exposure. Never
      // raise the generator's target in a deload or in a special strength row.
      if (chain) {
        const bar = movement.chainAdvancementReps ?? DEFAULT_ADVANCEMENT_POLICY.requiredReps;
        const minimum = Math.min(slot.reps, bar);
        if (dose.reps < minimum && day.phase !== 'deload') {
          conflicts.push(`${day.session_date}/${slot.slot_index}: role conflicts with ladder floor`);
          dose.reps = minimum;
        }
        if (rule.perSide) dose.reps = slot.reps;
      }
    }
    return {
      movementId: slot.movement_id, slotIndex: slot.slot_index, pattern: movement.pattern,
      purpose: fixed ? 'standard' : rule?.purpose ?? 'standard', fixed,
      unit: timed ? 'seconds' : rounds ? 'rounds' : perSide ? 'reps_each_side' : 'reps',
      amount: timed?.targetSeconds ?? dose.reps,
      sets: timed?.defaultSets ?? dose.sets, targetRpe: dose.targetRpe,
      maxLoadFraction: fixed ? null : Math.min(
        targetPct(slot.reps, slot.target_rpe), targetPct(dose.reps, dose.targetRpe),
      ),
      ...(slot.backOff ? { backOff: { ...slot.backOff } } : {}),
    };
  };
  const days = baseline.sessions.map(day => ({
    date: day.session_date, week: day.week_index, taper: taper(day), deload: day.phase === 'deload',
    slots: day.slots.map(slot => resolve(day, slot)),
  }));
  return { baseline, days, conflicts };
}
