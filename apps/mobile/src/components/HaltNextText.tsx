/**
 * What to do next while today's safety report has stopped training. Every
 * screen that shows a stop shows this one line (issue #178).
 *
 * A chest-symptom stop keeps its own advice instead, for as long as the stop
 * lasts (owner decision D-1, 2026-12-25): "check in tomorrow" must not stand in
 * for "seek medical assessment". Today's saved reports decide it, so a later
 * report for something else does not hide it. Wording and display only; what
 * sets or clears a stop is unchanged.
 */
import React, { useMemo } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useStore } from '../state/useStore';
import { CHEST_STOP_ENTRY_ID, CHEST_STOP_MATCHED_TEXT, CHEST_STOP_TEXT, HALT_NEXT_TEXT } from '../state/haltCopy';

export function HaltNextText({ style }: { style?: StyleProp<TextStyle> }): React.JSX.Element {
  const lastTriage = useStore((s) => s.lastTriage);
  const loadTodaySafetyReports = useStore((s) => s.loadTodaySafetyReports);
  // Every report that changes the stop replaces lastTriage, so this reads again then.
  const readChestStop = (): boolean | null => {
    if (lastTriage?.kind === 'matched' && lastTriage.directive.halt
      && lastTriage.directive.matchedCue === CHEST_STOP_MATCHED_TEXT) return true;
    if (typeof loadTodaySafetyReports !== 'function') return false;
    try {
      return loadTodaySafetyReports().some((report) => report.halt && report.entryId === CHEST_STOP_ENTRY_ID);
    } catch {
      return null;
    }
  };
  const answer = useMemo(readChestStop, [lastTriage, loadTodaySafetyReports]);
  // Reports that could not be read say nothing about a chest stop, so that
  // answer is not kept: they are read again each time the screen draws.
  const chestStop = answer ?? readChestStop();
  return <Text style={style}>{chestStop ? CHEST_STOP_TEXT : HALT_NEXT_TEXT}</Text>;
}
