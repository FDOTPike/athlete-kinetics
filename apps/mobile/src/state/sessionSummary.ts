/**
 * sessionSummary.ts — the pure post-completion summary (Astra UX Phase 1, W3;
 * reworked under Audit R1 remediation decisions D1–D6).
 *
 * WHY THIS IS PURE
 * ----------------
 * The completion summary speaks about the athlete's past. Any past-facing
 * sentence that is not a persisted fact is a fabrication risk, so the shaping
 * lives here as a total function over plain data: no React, no store, no
 * database access. `useStore.loadSessionSummaryFacts` reads the rows; this
 * module decides what may be SAID about them.
 *
 * THE HISTORY-MATCH LAW (D3)
 * --------------------------
 * A previous-session comparison is allowed only when ALL of these hold:
 *   1. the same movement identity (`movementId`);
 *   2. ALL of today's sets for that movement belong to exactly ONE implement
 *      class (a logged load > 0 kg is `loaded`, otherwise `bodyweight`);
 *   3. the historical sets belong to that SAME class, and the prior session
 *      holds ONLY that class for this movement — a session mixing loaded and
 *      bodyweight sets is as ambiguous as a mixed session today, so it is
 *      never used (PR #13 review);
 *   4. the facts come from ONE identifiable prior session — the LATEST
 *      eligible one. Maxima are never combined across sessions, and set
 *      ordering can never change the result.
 * If no useful metric survives in the chosen prior session (e.g. a timed
 * bodyweight movement with zero reps and no historical time), the comparison
 * is omitted entirely.
 *
 * D1 — NO HISTORICAL TIME: the database reader does not load prior time
 * values, so no previous-session time claim can exist. Today's own time may
 * appear, labelled "longest recorded time" (a larger time is not universally
 * better), never "best".
 *
 * D2 — NEVER COMPOSE A SET: today's line and the previous line each state
 * INDEPENDENT maxima with plain labels — "most reps in one set", "heaviest
 * load used", "longest recorded time". No combined "best set N reps at X kg"
 * form exists, because that reads as one set that never occurred.
 * The one exception is the TOP SET (issue #230): it is a single logged set,
 * named exactly as logged (load × reps at its logged effort), never composed
 * from two sets and never an estimate.
 *
 * D4 — the no-next-session copy is the universal fallback text; D6 — summary
 * lines carry stable movement-based keys, never rendered text or indexes.
 */
import { nextSessionAfter, type SessionRef, type TodayBlockSession } from './todayState';
import { formatAthleteDate } from './athleteDate';
import { regionLabel, reportSeverityLabel } from './sessionReportStop';

export type ImplementClass = 'bodyweight' | 'loaded';
export type LoadBasis = 'kg' | 'kg_per_dumbbell' | 'unknown';

/** A set's implement/load class comes from the set's own logged evidence. */
export const implementClassOf = (loadKg: number): ImplementClass =>
  loadKg > 0 ? 'loaded' : 'bodyweight';

/** One persisted set of the ended session. */
export interface SummarySetFact {
  reps: number;
  loadKg: number;
  timeS: number | null;
  /** The effort logged with the set; null or absent when none was given. */
  rpe?: number | null;
}

/** One movement of the ended session, with the sets actually recorded. */
export interface SummaryExercise {
  movementId: number;
  movementName: string;
  /**
   * Planned sets attributable to THIS movement alone, or null when that cannot
   * be stated honestly — see `groupSummaryExercises`.
   */
  plannedSets: number | null;
  /** Set when this movement's slot was swapped after logged sets (075), so the
   *  line can say "1 of 2 sets, then swapped to <movement>". */
  swappedToMovementName?: string | null;
  sets: SummarySetFact[];
  /** Issue #218: a dumbbell exercise; its loads are per dumbbell, as logged. */
  perDumbbell?: boolean;
  /** Verified historical load basis when comparing across sessions (PR #416). */
  loadBasis?: LoadBasis;
}

/** Issue #218: whether a movement's load is entered per dumbbell. The
 *  athlete's declared implement decides when the movement supports it;
 *  otherwise only a movement whose sole supported implement is DB counts. The
 *  first of several supported implements is dropdown order, never the
 *  implement in use (OW-001). */
export const isDumbbellLoad = (
  movement: { readonly movement_id: number; readonly supportedPrefixes: readonly string[] } | undefined,
  loadIntents: Readonly<Record<number, string>> | undefined,
): boolean => {
  if (movement === undefined) return false;
  const prefixes = movement.supportedPrefixes ?? [];
  const declared = loadIntents?.[movement.movement_id];
  if (declared !== undefined && prefixes.includes(declared)) return declared === 'DB';
  return prefixes.length === 1 && prefixes[0] === 'DB';
};

/** Marks the dumbbell exercises of a summary so their loads read per
 *  dumbbell. Shared by the completion summary and the Progress tab. */
export const markPerDumbbell = (
  exercises: readonly SummaryExercise[],
  movements: readonly { readonly movement_id: number; readonly supportedPrefixes: readonly string[] }[] | undefined,
  loadIntents: Readonly<Record<number, string>> | undefined,
): SummaryExercise[] => exercises.map((exercise) => (
  isDumbbellLoad((movements ?? []).find((m) => m.movement_id === exercise.movementId), loadIntents)
    ? { ...exercise, perDumbbell: true }
    : exercise));

/** One persisted set row as the store reads it, with its slot identity. */
export interface SummarySetRow {
  movementId: number;
  movementName: string;
  reps: number;
  loadKg: number;
  timeS: number | null;
  /** The effort logged with the set; null or absent when none was given. */
  rpe?: number | null;
  /** `set_target.session_plan_slot_id`; null for a set with no planned slot. */
  sessionPlanSlotId: number | null;
  /** `session_plan_slot.planned_sets` of that slot; null when unmapped. */
  plannedSets: number | null;
  /** The movement this slot was swapped to after logged sets, when its original count
   *  was recorded (075); null otherwise. */
  swappedToMovementName?: string | null;
}

/**
 * Group the ended session's set rows into per-movement summary exercises
 * WITHOUT duplicating a slot's planned-set denominator (Sol R4 F4).
 *
 * `planned_sets` belongs to a SESSION SLOT, not to a movement. A substitution
 * keeps the slot and changes its movement, so a four-set slot can hold one set
 * of the original movement and three of the replacement. Grouping by movement
 * and copying the slot's count onto each would report "1 logged · 4 planned"
 * AND "3 logged · 4 planned" for one four-set slot — eight planned sets that
 * were never planned.
 *
 * The rule, over distinct slots:
 * - a movement's denominator is the SUM of planned_sets over the distinct slots
 *   its sets belong to (the same movement may legitimately fill two slots);
 * - it is null when the movement has no slotted set at all, or when ANY of its
 *   slots also holds another movement — that slot's planned count cannot be
 *   honestly divided between them, so no fraction is rendered for either.
 * Row order never changes the result. Display order follows first appearance.
 */
export const groupSummaryExercises = (rows: readonly SummarySetRow[]): SummaryExercise[] => {
  const movementsBySlot = new Map<number, Set<number>>();
  const plannedBySlot = new Map<number, number | null>();
  const byMovement = new Map<number, { name: string; slots: Set<number>; sets: SummarySetFact[]; swappedTo: string | null }>();
  for (const row of rows) {
    let entry = byMovement.get(row.movementId);
    if (entry === undefined) {
      entry = { name: row.movementName, slots: new Set(), sets: [], swappedTo: null };
      byMovement.set(row.movementId, entry);
    }
    entry.sets.push({ reps: row.reps, loadKg: row.loadKg, timeS: row.timeS, rpe: row.rpe ?? null });
    if (entry.swappedTo === null && row.swappedToMovementName != null) entry.swappedTo = row.swappedToMovementName;
    if (row.sessionPlanSlotId !== null) {
      entry.slots.add(row.sessionPlanSlotId);
      let members = movementsBySlot.get(row.sessionPlanSlotId);
      if (members === undefined) {
        members = new Set();
        movementsBySlot.set(row.sessionPlanSlotId, members);
      }
      members.add(row.movementId);
      if (!plannedBySlot.has(row.sessionPlanSlotId)) {
        plannedBySlot.set(row.sessionPlanSlotId, row.plannedSets);
      }
    }
  }
  return [...byMovement.entries()].map(([movementId, e]) => {
    let plannedSets: number | null = null;
    if (e.slots.size > 0) {
      const shared = [...e.slots].some((slot) => (movementsBySlot.get(slot)?.size ?? 0) > 1);
      const counts = [...e.slots].map((slot) => plannedBySlot.get(slot) ?? null);
      if (!shared && counts.every((c) => c !== null)) {
        plannedSets = counts.reduce<number>((sum, c) => sum + (c as number), 0);
      }
    }
    return { movementId, movementName: e.name, plannedSets, swappedToMovementName: e.swappedTo, sets: e.sets };
  });
};

/** One persisted set from an earlier session, a candidate for comparison. */
export interface PreviousSetFact {
  movementId: number;
  reps: number;
  loadKg: number;
  sessionId: number;
  /** Non-null when the prior set was timed (placeholder reps = 1 must not supply rep counts). */
  timeS?: number | null;
  /** Verified historical load basis for the prior set when available. */
  loadBasis?: LoadBasis;
}

/**
 * The independent maxima of ONE movement in ONE prior session. Every field is
 * a plain maximum over that session's matched persisted sets — a fact, not a
 * verdict, and never a composite of another session's numbers.
 */
export interface PreviousFacts {
  movementId: number;
  implementClass: ImplementClass;
  sourceSessionId: number;
  mostRepsInOneSet: number | null;
  heaviestLoadKg: number | null;
}

/**
 * The single implement class of an exercise. D3(2): null unless ALL sets
 * belong to the same class. Ordering can never change the outcome because the
 * check is over the whole set.
 */
export const exerciseClassOf = (exercise: SummaryExercise): ImplementClass | null => {
  if (exercise.sets.length === 0) return null;
  const first = implementClassOf(exercise.sets[0]!.loadKg);
  for (const set of exercise.sets) {
    if (implementClassOf(set.loadKg) !== first) return null;
  }
  return first;
};

/**
 * THE history-match law (D3). Requires the same movement, a single today-side
 * class, and history from ONE prior session of that same class. The prior
 * session is the LATEST eligible one (highest sessionId; the store orders by
 * persisted chronology and this tiebreaker is deterministic). Set ordering in
 * either session cannot change the result: the filter is order-independent and
 * the maxima are pure maxima.
 */
export const matchPreviousFacts = (
  exercise: SummaryExercise,
  previousSets: readonly PreviousSetFact[],
): PreviousFacts | null => {
  const todayClass = exerciseClassOf(exercise);
  if (todayClass === null) return null;
  const todayHasTimed = exercise.sets.some((set) => set.timeS != null);
  if (todayClass === 'bodyweight' && todayHasTimed) return null;
  const forMovement = previousSets.filter((p) => p.movementId === exercise.movementId);
  // A prior session is eligible only if EVERY one of its sets for this movement
  // is today's class (and for bodyweight rep comparisons, contains no timed sets).
  const mixedSessions = new Set(
    forMovement
      .filter((p) => implementClassOf(p.loadKg) !== todayClass || (todayClass === 'bodyweight' && p.timeS != null))
      .map((p) => p.sessionId),
  );
  const matched = forMovement.filter((p) => !mixedSessions.has(p.sessionId));
  if (matched.length === 0) return null;
  // One identifiable prior session: the latest single-class eligible session.
  const sourceSessionId = Math.max(...matched.map((p) => p.sessionId));
  const fromSource = matched.filter((p) => p.sessionId === sourceSessionId);
  let mostRepsInOneSet: number | null = null;
  let heaviestLoadKg: number | null = null;
  for (const set of fromSource) {
    if (set.timeS == null && (mostRepsInOneSet === null || set.reps > mostRepsInOneSet)) {
      mostRepsInOneSet = set.reps;
    }
    if (todayClass === 'loaded' && (heaviestLoadKg === null || set.loadKg > heaviestLoadKg)) {
      heaviestLoadKg = set.loadKg;
    }
  }
  return {
    movementId: exercise.movementId,
    implementClass: todayClass,
    sourceSessionId,
    mostRepsInOneSet,
    heaviestLoadKg,
  };
};

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 of 4 sets", "1 of 1 set": the noun follows the planned count (Walk 2, W2-10). */
export const setsOfPlanned = (logged: number, planned: number): string =>
  `${logged} of ${planned} ${planned === 1 ? 'set' : 'sets'}`;

/** A session focus as the athlete reads it: "Lower", "Full Body", "BJJ"
 *  (Walk 2, W2-10: "Bjj session" on Today and in the summary). */
export const sessionFocusName = (focus: string): string => {
  if (focus.length === 0) return 'Session';
  return focus.split('_').map((part) => (part.toLowerCase() === 'bjj'
    ? 'BJJ'
    : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())).join(' ');
};

// Loads are logged in 0.25 kg steps (issue #233), so 22.75 kg is named as is.
const loadCopy = (loadKg: number): string => {
  const rounded = Math.round(loadKg * 100) / 100;
  return `${String(rounded)} kg`;
};

/**
 * D6: a summary line is a typed structure with a stable movement-based key —
 * never rendered text, never an array index.
 */
export interface SummaryLine {
  key: string;
  text: string;
}

/**
 * Today's own line (D2): independent maxima with plain labels. Extra work is
 * stated honestly — "5 sets logged · 4 planned" — and a timed movement reports
 * "longest recorded time", never "best" (D1).
 */
const exerciseLine = (exercise: SummaryExercise): SummaryLine => {
  const logged = exercise.sets.length;
  const count = exercise.plannedSets === null
    ? plural(logged, 'set')
    : exercise.swappedToMovementName != null
      ? `${logged} of ${exercise.plannedSets} sets, then swapped to ${exercise.swappedToMovementName}`
    : logged === exercise.plannedSets
      ? setsOfPlanned(logged, exercise.plannedSets)
      : `${plural(logged, 'set')} logged · ${exercise.plannedSets} planned`;
  const reps = exercise.sets.filter((s) => s.reps > 0);
  const timed = exercise.sets.filter((s) => s.timeS !== null && s.timeS! > 0);
  const loaded = exercise.sets.filter((s) => implementClassOf(s.loadKg) === 'loaded');
  const parts: string[] = [`${exercise.movementName} — ${count}`];
  if (reps.length > 0) {
    parts.push(`most reps in one set ${Math.max(...reps.map((s) => s.reps))}`);
  }
  if (loaded.length > 0) {
    parts.push(`heaviest load used ${loadCopy(Math.max(...loaded.map((s) => s.loadKg)))}${exercise.perDumbbell === true ? ' per dumbbell' : ''}`);
  }
  if (timed.length > 0) {
    parts.push(`longest recorded time ${Math.max(...timed.map((s) => s.timeS!))} s`);
  }
  return { key: `exercise-${exercise.movementId}`, text: parts.join(' · ') };
};

/** The top set of one exercise: ONE logged set, the heaviest load and, among
 *  equal loads, the most reps (then the higher logged effort, so set order
 *  never changes it). Only loaded sets with reps count; null when there is
 *  none. A fact as logged, never an estimate (issue #230). */
export const topSetOf = (exercise: SummaryExercise): { loadKg: number; reps: number; rpe: number | null } | null => {
  let top: { loadKg: number; reps: number; rpe: number | null } | null = null;
  for (const set of exercise.sets) {
    if (implementClassOf(set.loadKg) !== 'loaded' || set.reps <= 0) continue;
    const rpe = set.rpe ?? null;
    if (top === null
      || set.loadKg > top.loadKg
      || (set.loadKg === top.loadKg && set.reps > top.reps)
      || (set.loadKg === top.loadKg && set.reps === top.reps && (rpe ?? -1) > (top.rpe ?? -1))) {
      top = { loadKg: set.loadKg, reps: set.reps, rpe };
    }
  }
  return top;
};

const topSetLine = (exercise: SummaryExercise): SummaryLine | null => {
  const top = topSetOf(exercise);
  if (top === null) return null;
  const effort = top.rpe === null ? '' : ` at effort ${Number.isInteger(top.rpe) ? top.rpe.toFixed(0) : top.rpe.toFixed(1)}`;
  return { key: `top-set-${exercise.movementId}`, text: `Top set ${loadCopy(top.loadKg)} × ${top.reps}${effort}` };
};

/**
 * The previous-session line (D2 + D3). Facts come ONLY from the one eligible
 * prior session; today's numbers never appear here. A line is emitted only
 * when at least one useful metric exists.
 */
const comparisonLine = (exercise: SummaryExercise, facts: PreviousFacts): SummaryLine | null => {
  const parts: string[] = [];
  if (facts.mostRepsInOneSet !== null && facts.mostRepsInOneSet > 0) {
    parts.push(`most reps in one set ${facts.mostRepsInOneSet}`);
  }
  if (facts.implementClass === 'loaded' && facts.heaviestLoadKg !== null && facts.heaviestLoadKg > 0) {
    parts.push(`heaviest load used ${loadCopy(facts.heaviestLoadKg)}${exercise.perDumbbell === true ? ' per dumbbell' : ''}`);
  }
  if (parts.length === 0) return null;
  return {
    key: `previous-${exercise.movementId}`,
    text: `${exercise.movementName} — last time: ${parts.join(' · ')}`,
  };
};

/** A planned slot the athlete skipped, with what was logged for it first. */
export interface SkippedExercise {
  name: string;
  plannedSets: number;
  loggedSets: number;
  /** Other movements logged in this slot (a swap), in logged order. */
  loggedAs: readonly string[];
}

/** The session timeline's wording for a skipped exercise; one source for the
 *  completion card and the summary. */
export const skippedExerciseText = (skipped: SkippedExercise): string => {
  if (skipped.loggedSets <= 0) return `Skipped: ${skipped.name} · no sets logged`;
  const loggedSuffix = skipped.loggedAs.length > 0 ? ` as ${skipped.loggedAs.join(', ')}` : '';
  return `Skipped: ${skipped.name} · ${setsOfPlanned(skipped.loggedSets, skipped.plannedSets)} logged${loggedSuffix}`;
};

/** A "Report discomfort" report made during the session (#181). */
export interface SessionReportFact {
  /** The stored region key ("lower_back"). */
  region: string;
  /** 1-10, as saved. */
  severity: number;
}

/** "Report: Lower back · Stop (8 of 10)". */
export const sessionReportText = (report: SessionReportFact): string =>
  `Report: ${regionLabel(report.region)} · ${reportSeverityLabel(report.severity)}`;

export interface SessionSummaryView {
  exerciseLines: SummaryLine[];
  /** The top set line shown under an exercise line, keyed by that exercise
   *  line's key; absent for an exercise with no loaded set. */
  topSetByExercise: Record<string, SummaryLine>;
  /** One line per report made during the session, in report order (#181). */
  reportLines: SummaryLine[];
  /** One line per skipped exercise, in the session timeline's wording. */
  skippedLines: SummaryLine[];
  comparisonLines: SummaryLine[];
  durationLine: string | null;
  nextLine: string | null;
}

export interface BuildSummaryInput {
  exercises: readonly SummaryExercise[];
  previousSets: readonly PreviousSetFact[];
  /** Persisted `session.duration_min` — null when absent or unreliable. */
  durationMin: number | null;
  blockSessions: readonly TodayBlockSession[];
  today: string;
  /** The exercises the athlete skipped, in plan order. */
  skippedExercises?: readonly SkippedExercise[];
  /** Reports made during the session, in report order. */
  reports?: readonly SessionReportFact[];
}

export const buildSessionSummary = (input: BuildSummaryInput): SessionSummaryView => {
  const exerciseLines = input.exercises.map(exerciseLine);
  const topSetByExercise: Record<string, SummaryLine> = {};
  input.exercises.forEach((exercise, index) => {
    const line = topSetLine(exercise);
    if (line !== null) topSetByExercise[exerciseLines[index]!.key] = line;
  });
  const comparisonLines: SummaryLine[] = [];
  for (const exercise of input.exercises) {
    const facts = matchPreviousFacts(exercise, input.previousSets);
    if (facts !== null) {
      const line = comparisonLine(exercise, facts);
      if (line !== null) comparisonLines.push(line);
    }
  }
  const durationLine = input.durationMin !== null && Number.isFinite(input.durationMin) && input.durationMin > 0
    ? `Saved duration: ${Math.max(1, Math.round(input.durationMin))} min`
    : null;
  // D4: the absence copy is the universal fallback — never an assertion that
  // a block exists merely because the collection is empty. The ratified text
  // is exported as NO_NEXT_SESSION_TEXT (the single source of truth; the
  // screen renders it directly).
  const next: SessionRef | null = nextSessionAfter(input.blockSessions, input.today);
  const skippedLines: SummaryLine[] = (input.skippedExercises ?? []).map((skipped, index) => ({
    key: `skipped-${index}`,
    text: skippedExerciseText(skipped),
  }));
  const reportLines: SummaryLine[] = (input.reports ?? []).map((report, index) => ({
    key: `report-${index}`,
    text: sessionReportText(report),
  }));
  return {
    exerciseLines,
    topSetByExercise,
    reportLines,
    skippedLines,
    comparisonLines,
    durationLine,
    nextLine: next === null
      ? null
      : `Next: ${sessionFocusName(next.focus)} session on ${formatAthleteDate(next.sessionDate)} — ${plural(next.slotCount, 'movement')}.`,
  };
};

/** D4: exported so the screen renders the exact ratified fallback text. */
export const NO_NEXT_SESSION_TEXT = 'No next session is scheduled yet.';
