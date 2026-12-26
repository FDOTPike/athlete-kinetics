/**
 * manualPins.ts — Per-athlete manual day-one workout shortcuts (Blueprint Phase 3, Decision D).
 *
 * Strictly manual choices only: no automatic learning, no SQLite schema changes
 * (persistence across cold restarts is held for WO-UI-POLISH-05 / Decision F).
 * Isolated per athlete ID so switching athletes in Coach Mode never leaks pins.
 */

export interface ManualPins {
  restControls: boolean;
  formCues: boolean;
  loadHistory: boolean;
  directEffort: boolean;
}

export type ManualPinKey = keyof ManualPins;

export const DEFAULT_MANUAL_PINS: ManualPins = {
  restControls: false,
  formCues: false,
  loadHistory: false,
  directEffort: false,
};

export interface LastLoggedSetDetail {
  loadKg: number;
  reps: number;
  date: string;
  /** Non-null when the logged set recorded time_s (must never display as a rep count). */
  timeS?: number | null;
  /**
   * Verified historical unit basis for this set:
   * - true: verified per-dumbbell (DB-only movement or recorded DB prefix/slot intent)
   * - false: verified non-dumbbell (non-DB movement or recorded non-DB prefix/slot intent)
   * - null: ambiguous mixed-implement movement with no per-set implement recorded
   */
  perDumbbell?: boolean | null;
}

const pinsByAthlete = new Map<string, ManualPins>();

export const getAthleteManualPins = (athleteId: string): ManualPins => {
  const existing = pinsByAthlete.get(athleteId);
  return existing === undefined ? { ...DEFAULT_MANUAL_PINS } : { ...existing };
};

export const setAthleteManualPin = (
  athleteId: string,
  key: ManualPinKey,
  pinned: boolean,
): ManualPins => {
  const next: ManualPins = {
    ...getAthleteManualPins(athleteId),
    [key]: pinned,
  };
  pinsByAthlete.set(athleteId, next);
  return { ...next };
};

export const resetAthleteManualPins = (athleteId: string): ManualPins => {
  pinsByAthlete.delete(athleteId);
  return { ...DEFAULT_MANUAL_PINS };
};

export const deleteAthleteManualPins = (athleteId: string): void => {
  pinsByAthlete.delete(athleteId);
};

export const clearAllManualPins = (): void => {
  pinsByAthlete.clear();
};

export const countActiveManualPins = (pins: ManualPins | undefined): number => {
  if (pins === undefined) return 0;
  let count = 0;
  if (pins.restControls) count += 1;
  if (pins.formCues) count += 1;
  if (pins.loadHistory) count += 1;
  if (pins.directEffort) count += 1;
  return count;
};
