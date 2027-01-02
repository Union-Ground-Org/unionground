import { isConfirmedRefusal } from "../../lib/outbox.js";
import { requestFor } from "../workplaceIssues/api.js";
import "../../lib/i18n/features/caseNotesStrings.js";

// What to say of a case note that got no answer, or "" where something else
// went wrong. `keyless` comes from the call that sent it: under its key the same
// note is stored once, without one a second save can store it twice.
export function unansweredNoteKey(error) {
  if (typeof error?.keyless !== "boolean" || isConfirmedRefusal(error)) return "";
  return error.keyless ? "caseNotes.stewardUnconfirmed" : "caseNotes.stewardSendAgain";
}

// What an earlier try of the same note without an answer leaves to say when this one is
// refused: it may be stored, so the note is not called unsaved. `request` is the
// note's own key with its words; other words have another one, and nothing to doubt.
// A stored note has none any more. Once a try went out without its key, every later one
// without an answer is `keyless` too: the first may be stored beside it.
export function earlierNoteKey(request, error) {
  const now = unansweredNoteKey(error);
  if (!request) return "";
  if (now && request.lost === "caseNotes.stewardUnconfirmed") error.keyless = true;
  else if (now) request.lost = now;
  return now ? "" : request.lost ?? "";
}

// The key of a note, by its words. A note that got no answer keeps its key while other
// words are sent in between (`earlier`), so entered again it is stored once.
export function noteRequest(last, sent) {
  const known = [last, ...(last?.earlier ?? [])].filter((request) => request?.words);
  const words = JSON.stringify(sent);
  const request = known.find((one) => one.words === words) ?? requestFor(null, sent);
  const earlier = known.filter((one) => one !== request && one.lost);
  for (const one of earlier) delete one.earlier;
  return Object.assign(request, { earlier });
}

/** The request of a note about to be sent, known in `doubts` from now on: also when the
 * box is empty when the case is left, which keeps nothing else. `last` is what
 * the form itself still holds. */
export function sendNote(doubts, last, sent) {
  doubts.current = noteRequest(last ?? doubts.current, sent);
  return doubts.current;
}

/** What a stored note says after an earlier try without an answer, also when the same words were
 * meant as a new note. Only under its key both times is it known that the second try
 * added no copy. The answer of a send that went out without the key carries `keyless`
 * (keyedInsert.js): then the first try can stand beside this one. "" after any other save. */
export const storedAgainKey = (request, answer) => (!request.lost ? ""
  : answer?.keyless || request.lost === "caseNotes.stewardUnconfirmed" ? "caseNotes.storedMaybeTwice" : "caseNotes.storedNoCopy");

/** What stays known once this note is stored: the others without an answer. */
export const otherNotes = (request) => (request.earlier?.length ? { earlier: request.earlier } : null);
