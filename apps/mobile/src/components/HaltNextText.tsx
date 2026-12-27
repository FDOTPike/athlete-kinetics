/**
 * What to do next while today's safety report has stopped training. Every
 * screen that shows a stop shows this one line (issue #178).
 *
 * A chest-symptom stop keeps its own advice instead, for as long as the stop
 * lasts (owner decision D-1, 2026-12-25): "check in tomorrow" must not stand in
 * for "seek medical assessment". The store decides it with the stop itself, from
 * the same read of today's reports, so a later report for something else does
 * not hide it and there is no second read here that could fail. Wording and
 * display only; what sets or clears a stop is unchanged.
 */
import React from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useStore } from '../state/useStore';
import { CHEST_STOP_TEXT, HALT_NEXT_TEXT } from '../state/haltCopy';

export function HaltNextText({ style }: { style?: StyleProp<TextStyle> }): React.JSX.Element {
  const chestStop = useStore((s) => s.lastTriage?.kind === 'matched' && s.lastTriage.chestStopDay != null);
  return <Text style={style}>{chestStop ? CHEST_STOP_TEXT : HALT_NEXT_TEXT}</Text>;
}
