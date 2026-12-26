/**
 * The one sentence set every screen shows while today's safety report has set
 * a halt (issue #178). A halt is not an adjustment: the matched entry's
 * coaching cue ("load drops 40%...") describes a reduced session and must not
 * be printed while no session is allowed. Wording and display only; what sets
 * or clears a halt is unchanged.
 */
import phraseCodebase from '../../../../packages/inference/assets/phrase-codebase.json';

export const HALT_TODAY_TEXT = 'Stop training for today. Do no more sets or sessions today.';

export const HALT_NEXT_TEXT =
  'Next: rest today and check in tomorrow. If it has not settled, or it gets worse, seek qualified professional advice.';

/** Replaces "You can still train while paused" on the program pause card while a halt is active. */
export const HALT_PAUSE_CARD_TEXT =
  'Pausing holds your place in the program so a gap does not cost you a block. Today\'s safety report has stopped training for today.';

/** The chest-symptom entry. Its own sentence is the approved advice for it (D-1). */
export const CHEST_STOP_ENTRY_ID = 'pain-chest';
const chestStopEntry = phraseCodebase.entries.find((entry) => entry.id === CHEST_STOP_ENTRY_ID);
if (chestStopEntry === undefined) throw new Error('phrase codebase has no chest-symptom entry');
export const CHEST_STOP_TEXT: string = chestStopEntry.cue;
/** How a directive names the entry it matched. */
export const CHEST_STOP_MATCHED_TEXT: string = chestStopEntry.text;
