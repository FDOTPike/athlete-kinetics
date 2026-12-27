/**
 * librarySearch.ts — Deterministic name-first search ranking for LibraryScreenV2
 * (Blueprint Phase 3, Decision A).
 *
 * Ranks exact name matches and primary-pattern lifts ahead of secondary-pattern
 * compound names (e.g., "squat" ranks Squat / Barbell Back Squat / Box Squat
 * ahead of lunge-pattern Bulgarian Split Squat), while keeping planned and
 * eligible movements easy to reach and preserving muscle/cue search fallback.
 */

export interface SearchableMovement {
  movement_id: number;
  name: string;
  baseName: string;
  pattern: string;
  cues: string;
  targetMuscles: readonly string[];
}

export interface LibrarySearchContext {
  plannedIds?: ReadonlySet<number>;
  availableIds?: ReadonlySet<number>;
  patternLabel?: (pattern: string) => string;
}

const isAlphaNum = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122);
};

const wordTokens = (value: string): string[] =>
  value.toLocaleLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 0);

const hasWholeWordMatch = (text: string, query: string): boolean => {
  if (text.length === 0 || query.length === 0) return false;
  let idx = text.indexOf(query);
  while (idx !== -1) {
    const beforeOk = idx === 0 || !isAlphaNum(text[idx - 1]!);
    const afterIdx = idx + query.length;
    const afterOk = afterIdx === text.length || !isAlphaNum(text[afterIdx]!);
    if (beforeOk && afterOk) return true;
    idx = text.indexOf(query, idx + 1);
  }
  return false;
};

const matchTier = (
  movement: SearchableMovement,
  query: string,
  queryTokens: readonly string[],
  patternLabel?: (pattern: string) => string,
): number | null => {
  const nameLower = (movement.name ?? '').toLocaleLowerCase();
  const baseLower = (movement.baseName ?? '').toLocaleLowerCase();
  const patternLower = (movement.pattern ?? '').toLocaleLowerCase();
  const patternDisplay = patternLabel ? patternLabel(movement.pattern ?? '').toLocaleLowerCase() : patternLower;

  if (nameLower === query || baseLower === query) return 0;
  if (nameLower.startsWith(query) || baseLower.startsWith(query)) return 1;

  const wordInName = hasWholeWordMatch(nameLower, query) || hasWholeWordMatch(baseLower, query);
  if (wordInName) {
    const patternToks = wordTokens(patternLower);
    const primaryPatternMatches = patternLower === query
      || patternToks.some((token) => queryTokens.includes(token));
    return primaryPatternMatches ? 2 : 3;
  }

  if (nameLower.includes(query) || baseLower.includes(query)) return 4;
  if (patternLower.includes(query) || patternDisplay.includes(query)) return 5;
  if (
    (movement.targetMuscles ?? []).some((muscle) => muscle.toLocaleLowerCase().includes(query))
    || (movement.cues ?? '').toLocaleLowerCase().includes(query)
  ) {
    return 6;
  }
  return null;
};

export function rankLibrarySearch<T extends SearchableMovement>(
  items: readonly T[],
  rawQuery: string,
  context?: LibrarySearchContext,
): T[] {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (query.length === 0) return [...items];

  const queryTokens = wordTokens(query);
  const plannedIds = context?.plannedIds;
  const availableIds = context?.availableIds;
  const patternLabel = context?.patternLabel;

  const ranked: Array<{ item: T; tier: number; planned: number; available: number }> = [];
  for (const item of items) {
    const tier = matchTier(item, query, queryTokens, patternLabel);
    if (tier === null) continue;
    ranked.push({
      item,
      tier,
      planned: plannedIds?.has(item.movement_id) ? 0 : 1,
      available: availableIds === undefined || availableIds.has(item.movement_id) ? 0 : 1,
    });
  }

  ranked.sort((a, b) => (
    a.tier - b.tier
    || a.planned - b.planned
    || a.available - b.available
    || a.item.baseName.length - b.item.baseName.length
    || a.item.name.length - b.item.name.length
    || a.item.name.localeCompare(b.item.name)
    || a.item.movement_id - b.item.movement_id
  ));

  return ranked.map((entry) => entry.item);
}
