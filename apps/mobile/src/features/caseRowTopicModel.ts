// #7059: a case-topic switch saves, then re-reads the server's
// answer. The two steps fail differently: a refused save changed nothing,
// a lost answer is unconfirmed, and a failed re-read follows a confirmed save.
import { needsStepUp } from '../lib/sessionRestriction';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { nativeUiText, type NativeLanguage, type NativeUiKey } from '../lib/nativeUiCopy';
import { businessRpcProvenance } from '../services/businessWriters';

type SaveReplyFailure = 'save' | 'signIn' | 'verification' | 'notSent' | 'unconfirmed';
export type SaveFailure = SaveReplyFailure | 'reload';

export type SaveOutcome<T> =
  | { failure: null; setting: T | null }
  | { failure: SaveReplyFailure }
  | { failure: 'reload'; setting: T };

function saveReplyFailure(error: unknown): SaveReplyFailure {
  if (error instanceof WriterSessionChanged) return 'notSent';
  const origin = businessRpcProvenance(error);
  if (!origin?.postgrestShape || !error || typeof error !== 'object' || !('code' in error)) return 'unconfirmed';
  // The case writer names its sign-in check; other 42501 replies can combine
  // verification and permission, so only the recorded reason gets that copy.
  const { code } = error;
  if ((origin.httpStatus === 401 || origin.httpStatus === 403) && code === '42501') {
    return needsStepUp(error) || ('message' in error && error.message === 'authentication required') ? 'verification' : 'save';
  }
  if (origin.httpStatus === 401 && (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303')) return 'signIn';
  // A transport error, rate limit or gateway fault does not prove rollback.
  return 'unconfirmed';
}

/**
 * Saves, then reloads. A refused save keeps what the card shows. A reload
 * failure after a confirmed save shows the confirmed value and says the
 * re-read failed, never that the save did.
 */
export async function saveThenReload<T>(save: () => Promise<void>, reload: () => Promise<T | null>, confirmed: T): Promise<SaveOutcome<T>> {
  try {
    await save();
  } catch (error) {
    return { failure: saveReplyFailure(error) };
  }
  try {
    return { failure: null, setting: await reload() };
  } catch {
    return { failure: 'reload', setting: confirmed };
  }
}

export const SAVE_FAILURE_MESSAGES = {
  save: 'This session isn’t allowed to change this setting. The change wasn’t saved.',
  signIn: 'Sign in again to change this setting. The change wasn’t saved.',
  verification: 'Verify your sign-in to change this setting. The change wasn’t saved.',
  notSent: 'We couldn’t verify your sign-in on this device, so the change wasn’t sent. Try again.',
  unconfirmed: 'We couldn’t confirm the change. Reopen this screen to check your setting.',
  reload: 'Your choice was saved, but the current setting could not be reloaded. Reopen this screen to check it.',
} satisfies Record<SaveFailure, NativeUiKey>;

/**
 * #7059: the steward card's note. When the chapter already shows
 * topics it says so beside the neutrality sentence, never in place of it.
 */
export function caseTopicNote(chapterShown: boolean, language: NativeLanguage = 'en'): string {
  const t = nativeUiText(language);
  return chapterShown
    ? `${t('Your campaign shows issue topics in lists.')} ${t('Restricted and private-identity issues stay neutral.')}`
    : t('Only your own lists change. Other people see what the campaign setting allows. Restricted and private-identity issues stay neutral.');
}
