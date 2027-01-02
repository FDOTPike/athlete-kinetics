/** Weekly allocation for #427. All limits belong to the comparison scenario.
 * More available days or minutes never increase a supplied work allowance. */
import { addDaysIso, isLoadedForSpacing, type BlockInput } from './blockGenerator';
import { reviewProgramming, type ProgrammingReview, type ReviewOptions, type ReviewSlot } from './programmingReview';
import type { MovementPattern } from './types';

export interface WeeklyOptions extends ReviewOptions {
  readonly weeklySets: number;
  readonly patternSets?: ReadonlyMap<MovementPattern, number>;
  /** Variations known to share one exposure. Never infer a family from a name. */
  readonly families?: ReadonlyMap<number, string>;
}

interface Entry {
  readonly date: string;
  readonly slot: ReviewSlot;
  readonly keys: readonly string[];
  readonly required: boolean;
  assigned: number;
}

export function reviewWeeklyWork(input: BlockInput, options: WeeklyOptions): ProgrammingReview {
  for (const limit of [options.weeklySets, ...(options.patternSets?.values() ?? [])]) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid weekly set limit');
  }
  const plan = reviewProgramming(input, options);
  // Recovery rows are fixed. Include them in accounting without trimming them.
  const conflicts = [...plan.conflicts];
  const movements = new Map(input.movements.map(m => [m.movement_id, m]));
  const days = [...plan.days].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const exposures = new Map<string, Set<string>>();
  const entries = new Map<string, Entry[]>();
  const totals = new Map<string, number>();
  for (const day of days) {
    const original = plan.baseline.sessions.find(s => s.session_date === day.date);
    const prefs = input.programDays?.find(d => d.day_index === original?.day_index);
    entries.set(day.date, day.slots.map(slot => {
      const movement = movements.get(slot.movementId)!;
      const family = options.families?.get(slot.movementId);
      const keys: string[] = [];
      if (family) keys.push('family/' + family);
      // Fixed doses can still be demanding. A family augments existing
      // constraints even if only one of the variants has been classified.
      if (options.rules.has(slot.movementId) || (movement.is_compound && isLoadedForSpacing(movement))) {
        keys.push(slot.pattern === 'hinge' ? 'hinge' : 'movement/' + slot.movementId);
      }
      const required = slot.fixed
        || prefs?.movement_preferences?.some(p => p.movement_id === slot.movementId) === true
        || input.emphasis?.goalMovements.some(g => g.movementId === slot.movementId) === true;
      return { date: day.date, slot, keys, required, assigned: 0 };
    }));
  }

  const neighbours = (e: Entry) => e.keys.some(key => {
    const used = exposures.get(key);
    return !!used && (used.has(e.date) || used.has(addDaysIso(e.date, -1)) || used.has(addDaysIso(e.date, 1)));
  });
  const reserve = (e: Entry, count: number) => {
    if (!e.assigned) {
      for (const key of e.keys) {
        const dates = exposures.get(key) ?? new Set<string>();
        dates.add(e.date);
        exposures.set(key, dates);
      }
    }
    totals.set(e.date, (totals.get(e.date) ?? 0) + count);
    e.assigned += count;
  };
  // Reserve fixed work first, even when the next fixed session is in a new week.
  for (const list of entries.values()) {
    for (const e of list.filter(row => row.required)) {
      if (neighbours(e)) conflicts.push(`${e.date}/${e.keys.join(',')}: protected exposure collision`);
      reserve(e, e.slot.sets);
    }
  }

  let ceiling = options.weeklySets;
  for (const week of new Set(days.map(d => d.week))) {
    const rows = days.filter(d => d.week === week).flatMap(d => entries.get(d.date)!);
    const remaining = new Map(options.patternSets);
    const recoveryWeek = days.some(d => d.week === week && d.deload && !d.taper);
    // Apply the generator's rounded-up half-set convention to what actually
    // fit in the preceding week. Never trim protected work or a meet taper.
    const preceding = days.filter(d => d.week === week - 1)
      .reduce((sum, d) => sum + (totals.get(d.date) ?? 0), 0);
    let available = recoveryWeek && !plan.baseline.recovery
      ? Math.min(ceiling, Math.ceil(preceding / 2)) : ceiling;
    const spend = (e: Entry, n: number) => {
      available -= n;
      const left = remaining.get(e.slot.pattern);
      if (left !== undefined) remaining.set(e.slot.pattern, left - n);
    };
    for (const e of rows) spend(e, e.assigned);
    if (available < 0 || [...remaining.values()].some(n => n < 0)) {
      conflicts.push(`Week ${week}: protected work exceeds allowance`);
    }
    const seen = new Set(rows.filter(e => e.assigned).map(e => e.slot.movementId));
    // Cover each selected movement before repeating it, then give feasible
    // days a first set before filling existing slots. Every pass
    // spends a set or terminates. Break ties in chronological and slot order.
    while (available > 0) {
      let next: Entry | undefined;
      for (const e of rows) {
        if (e.assigned >= e.slot.sets || (!e.assigned && neighbours(e))
          || (remaining.get(e.slot.pattern) ?? 1) <= 0) continue;
        if (next && seen.has(e.slot.movementId) !== seen.has(next.slot.movementId)) {
          if (!seen.has(e.slot.movementId)) next = e;
          continue;
        }
        if (!next || e.assigned < next.assigned
          || (e.assigned === next.assigned && (totals.get(e.date) ?? 0) < (totals.get(next.date) ?? 0))) next = e;
      }
      if (!next) break;
      seen.add(next.slot.movementId);
      reserve(next, 1);
      spend(next, 1);
    }
    for (const id of new Set(rows.map(e => e.slot.movementId))) {
      if (!seen.has(id)) conflicts.push(`Week ${week}/${id}: no exposure within constraints`);
    }
    // Introductory frequency and set reductions cannot both expire into a spike.
    if (week === 1 && input.longitudinalControl?.introductoryWeek1) {
      ceiling = Math.min(ceiling, ceiling - available);
    }
  }
  // Variations with no shared family may still impose consecutive work.
  // Report that uncertainty without inventing a new movement classification.
  for (const [date, list] of entries) {
    const yesterday = entries.get(addDaysIso(date, -1)) ?? [];
    for (const e of list) {
      if (!e.assigned || !e.keys.length) continue;
      if (yesterday.some(other => other.assigned && other.keys.length
        && other.slot.pattern === e.slot.pattern && other.slot.movementId !== e.slot.movementId)) {
        conflicts.push(`${date}: adjacent ${e.slot.pattern} variants need review`);
      }
    }
  }
  return {
    baseline: plan.baseline, conflicts,
    days: days.map(day => ({
      ...day,
      // Empty dates mark rest in the comparison and are never written as sessions.
      slots: entries.get(day.date)!.filter(e => e.assigned > 0).map(e => ({ ...e.slot, sets: e.assigned })),
    })),
  };
}
