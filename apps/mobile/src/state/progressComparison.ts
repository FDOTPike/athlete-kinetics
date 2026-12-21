/**
 * progressComparison.ts — Pure comparable-change derivation for ProgressScreen
 * (Blueprint Phase 3, Decision A).
 *
 * Strictly obeys the D3 History-Match Law from sessionSummary.ts:
 * - Same movement identity
 * - Single implement class (loaded vs bodyweight) in both current and prior session
 * - One identifiable prior session (never combining maxima across sessions)
 * - Returns null when sparse, mixed, or missing dated evidence (never fabricates a delta)
 */
import {
  matchPreviousFacts,
  type LoadBasis,
  type PreviousSetFact,
  type SummaryExercise,
} from './sessionSummary';

export interface LatestComparableChange {
  sessionId: number;
  sessionDate: string;
  priorSessionDate: string;
  movementId: number;
  movementName: string;
  metric: 'load_kg' | 'reps';
  unit: string;
  currentValue: number;
  priorValue: number;
  delta: number;
  source: string;
}

export interface ComparableChangeInput {
  sessionId: number;
  sessionDate: string;
  exercises: readonly SummaryExercise[];
  previousSets: readonly PreviousSetFact[];
  priorSessionDates: Readonly<Record<number, string>>;
}

const roundTwo = (value: number): number => Math.round(value * 100) / 100;

export function computeLatestComparableChange(
  input: ComparableChangeInput,
): LatestComparableChange | null {
  if (!input.sessionDate || input.exercises.length === 0 || input.previousSets.length === 0) {
    return null;
  }

  for (const exercise of input.exercises) {
    if (exercise.sets.length === 0) continue;
    const prev = matchPreviousFacts(exercise, input.previousSets);
    if (prev === null) continue;
    const priorSessionDate = input.priorSessionDates[prev.sourceSessionId];
    if (!priorSessionDate) continue;

    if (prev.implementClass === 'loaded') {
      if (prev.heaviestLoadKg === null || !Number.isFinite(prev.heaviestLoadKg)) continue;
      const currentBasis: LoadBasis = exercise.loadBasis ?? (exercise.perDumbbell ? 'kg_per_dumbbell' : 'kg');
      if (currentBasis === 'unknown') continue;
      const priorSourceSets = input.previousSets.filter(
        (p) => p.movementId === exercise.movementId && p.sessionId === prev.sourceSessionId,
      );
      if (priorSourceSets.some((p) => p.loadBasis === 'unknown' || (p.loadBasis !== undefined && p.loadBasis !== currentBasis))) {
        continue;
      }
      const currentHeaviest = Math.max(...exercise.sets.map((set) => set.loadKg));
      if (!Number.isFinite(currentHeaviest) || currentHeaviest <= 0) continue;
      const currentValue = roundTwo(currentHeaviest);
      const priorValue = roundTwo(prev.heaviestLoadKg);
      return {
        sessionId: input.sessionId,
        sessionDate: input.sessionDate,
        priorSessionDate,
        movementId: exercise.movementId,
        movementName: exercise.movementName,
        metric: 'load_kg',
        unit: currentBasis === 'kg_per_dumbbell' ? 'kg per dumbbell' : 'kg',
        currentValue,
        priorValue,
        delta: roundTwo(currentValue - priorValue),
        source: 'From your training log',
      };
    }

    // Bodyweight: compare only when non-timed reps were logged in both sessions.
    if (exercise.sets.some((set) => set.timeS != null)) continue;
    if (prev.mostRepsInOneSet === null || prev.mostRepsInOneSet <= 0) continue;
    const repSets = exercise.sets.filter((set) => set.timeS == null);
    if (repSets.length === 0) continue;
    const currentMostReps = Math.max(...repSets.map((set) => set.reps));
    if (!Number.isFinite(currentMostReps) || currentMostReps <= 0) continue;
    return {
      sessionId: input.sessionId,
      sessionDate: input.sessionDate,
      priorSessionDate,
      movementId: exercise.movementId,
      movementName: exercise.movementName,
      metric: 'reps',
      unit: 'reps',
      currentValue: currentMostReps,
      priorValue: prev.mostRepsInOneSet,
      delta: currentMostReps - prev.mostRepsInOneSet,
      source: 'From your training log',
    };
  }

  return null;
}

export function formatComparableChangeDelta(change: LatestComparableChange): string {
  const sign = change.delta > 0 ? '+' : change.delta < 0 ? '−' : '';
  const magnitude = change.delta === 0 ? 'No change' : `${sign}${Math.abs(change.delta)} ${change.unit}`;
  return `${change.currentValue} ${change.unit} vs ${change.priorValue} ${change.unit} (${magnitude})`;
}
