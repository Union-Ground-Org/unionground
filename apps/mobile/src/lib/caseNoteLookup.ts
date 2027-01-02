/**
 * How a note card finds a note whose answer was lost (#15893). The case screen
 * hands it both halves; the known notes are kept with the unsent draft, never
 * in the card, because a session check draws the card again.
 */
export type CaseNoteFinder = {
  /** The notes the case holds on screen now. */
  known: () => string[];
  /** Reads the case again: the saved note's id, or that the timeline does not hold it, or that it could not be read. */
  find: (body: string, known: readonly string[]) => Promise<{ noteID: string } | 'absent' | 'unread'>;
};
/** What the last look found, while a note is unconfirmed; null before the first look, and on a card drawn again. */
export type CaseNoteLooked = 'absent' | 'unread' | null;

/** What an unconfirmed note says; `finder`: whether Save again can look first. */
export function caseNoteUnconfirmedKey(looked: CaseNoteLooked, finder: boolean) {
  return looked === 'absent' ? 'We could not confirm this issue note was saved. We read the issue timeline again and the note is not there. Save again looks once more before it saves.'
    : looked === 'unread' ? 'We could not confirm this issue note was saved, and the issue timeline could not be read. When you are connected, Save again looks there first, so the note is not added twice.'
      : finder ? 'We could not confirm this issue note was saved. Save again looks in the issue timeline first, so the note is not added twice.'
        : 'We could not confirm this issue note was saved. Check the issue timeline first: saving it again may add it twice.';
}
