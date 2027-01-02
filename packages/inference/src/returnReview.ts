/**
 * #427. Prior skill, recent exposure and the intended objective are independent.
 * The existing 21-day check-in remains informational. The review never infers
 * an injury, changes the clinical path or applies a gap-based dose multiplier.
 */
import { generateBlock, type BlockInput } from './blockGenerator';
import { evaluateReturn } from './returnFromLayoff';
import { reviewProgression, type ExposureLog } from './progressionReview';
import type { WeeklyOptions } from './weeklyWorkReview';
import type { Objective } from './types';

export interface ReturnContext {
  readonly reason: 'ordinary' | 'after_break' | 'injury_or_symptoms';
  /** Qualifying evidence before the block starts. Null means unknown. */
  readonly daysSinceTraining: number | null;
  /** Optional goal when an older program uses the legacy rehab objective. */
  readonly underlyingGoal?: Exclude<Objective, 'rehab'>;
}

export function reviewReturn(
  input: BlockInput, options: WeeklyOptions, context: ReturnContext, logs: readonly ExposureLog[],
) {
  const { daysSinceTraining, reason } = context;
  if (daysSinceTraining !== null && (!Number.isSafeInteger(daysSinceTraining) || daysSinceTraining < 0)) {
    throw new RangeError('Invalid training gap');
  }
  const objective = input.profile.objective;
  const goal = objective === 'rehab' ? context.underlyingGoal ?? null : objective;
  if (objective !== 'rehab' && context.underlyingGoal !== undefined && context.underlyingGoal !== objective) {
    throw new Error('Cannot silently change the selected objective');
  }
  const checkIn = daysSinceTraining === null ? null : evaluateReturn(daysSinceTraining);
  const prior = {
    experience: input.profile.training_age, objective, goal, checkIn, reason,
    history: daysSinceTraining === null ? 'unknown' : 'observed',
  } as const;
  if (reason === 'injury_or_symptoms' || input.profile.injury_flags.length > 0
    || input.flawReport?.globalGuardrail?.halt === true) {
    return { ...prior, status: 'defer_to_existing_safety_path', comparison: null } as const;
  }
  // A declared break or unknown history can request the existing introductory
  // comparison independently of experience. A calendar gap alone cannot.
  const holdAdvancement = reason === 'after_break' || daysSinceTraining === null;
  const introductory = holdAdvancement && input.longitudinalControl?.introductoryWeek1 !== true;
  // The generator suppresses autopilot corrections in an introductory week.
  // Keep a report with existing controls on its original path rather than
  // risking the loss of a reduction. This is not a clinical classification.
  if (introductory && input.flawReport !== undefined) {
    return { ...prior, status: 'preserve_existing_controls', comparison: null } as const;
  }
  const candidate = introductory ? {
    ...input,
    longitudinalControl: { ...input.longitudinalControl, introductoryWeek1: true },
  } : input;
  // Keep rehab's access gates and effort ceiling even when a separate goal is
  // known. Changing the objective underneath a saved program is out of scope.
  const comparison = reviewProgression(candidate, { ...options, holdAdvancement }, logs);
  const original = introductory ? generateBlock(input) : comparison.baseline;
  return { ...prior, status: 'comparison_only', original, comparison } as const;
}
