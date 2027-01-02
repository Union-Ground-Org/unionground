import type { NativeUiKey, NativeUiText } from './nativeUiCopy';
import { STORED_COMMITTEE_SENDER } from './storedNoticeWords';

// BUG-UNIONGROUND-SPANISH-DEMO-SHOWS-ENGLISH-LOADED-CONTENT-20261202 (#11607):
// publishing a notice stamps its sender with one of two fixed app labels
// (sender_label in publish_member_notice: a steward posts as "Chapter
// steward", anyone else as "Union officers"). Name those two in the language
// on screen, as the website does (memberApi.js broadcasts). Any other sender
// was written by a person and stays exactly as written; a catalogue lookup
// would rewrite one that happens to match unrelated app copy.
const APP_NOTICE_SENDERS: readonly NativeUiKey[] = ['Campaign committee', 'Union officers'];

export function noticeSenderLabel(sender: string, t: NativeUiText): string {
  if (sender === STORED_COMMITTEE_SENDER) return t('Campaign committee');
  const known = APP_NOTICE_SENDERS.find((label) => label === sender);
  return known ? t(known) : sender;
}

// #11607: a steward reply sent from the steward desk is stamped with the same
// fixed "Chapter steward" name. As the website does (withSystemSenderLabels in
// src/features/messaging/systemLabels.js), name it in the language on screen
// only on a steward's message; a member's own name is never rewritten, even
// one that reads "Chapter steward".
export function stewardSenderLabel(name: string, senderKind: string | null | undefined, t: NativeUiText): string {
  return senderKind === 'steward' && (name === STORED_COMMITTEE_SENDER || name === 'Campaign committee') ? t('Campaign committee') : name;
}

// #11607: the general steward thread a member starts is titled "Chapter
// steward" (start_member_conversation). Name it in the language on screen for
// the member who reads it; a steward reads the member's name, kept as written.
export function stewardThreadTitle(title: string, readerIsStaff: boolean, t: NativeUiText): string {
  return !readerIsStaff && (title === STORED_COMMITTEE_SENDER || title === 'Campaign committee') ? t('Campaign committee') : title;
}
