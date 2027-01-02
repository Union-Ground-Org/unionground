// #15526: what a person had typed in a form that is taken off the screen when a
// PIN session needs the password. The website's twin is src/lib/stepUpText.js.
//
// Two moments take a form away: a clear answer that the session is restricted
// (the page shows the sign-in instead), and the sign-in itself, during which
// the app checks the new session and draws its pages again. What each joined
// form reads just before is kept in memory only, and given back once, to the
// form of the same record, for the same person in the same organization, under
// the same login or the one the sign-in prompt made. A sign-out, another
// person, another organization and any other login drop it all, and so does
// closing the app. Forms with a draft holder of their own do not join.
//
// Words whose send is on its way, or ended without an answer, are never given
// back: they would look unsent and could be sent twice. Only a refusal that
// proves nothing was saved keeps them (duringTypedSend).
import { businessRpcProvenance } from '../services/businessWriters';
import { needsStepUp } from './sessionRestriction';

export type Form = { userID: string; organizationID: string; read: () => unknown };
type Kept = { text: unknown; form: Form };
type Held = { userID: string; organizationID: string; login: string | null; texts: Map<string, Kept> };

const forms = new Map<string, Form>();
let held: Held | null = null;
type Sent = (text: never) => boolean;
// With the form each was sent from: a record can be open in two screens.
const sends = new Map<string, Map<Sent, object | null>>();
const carried = (key: string, text: unknown) => [...sends.get(key)?.keys() ?? []].some((sent) => sent(text as never));

export function dropTypedText(): void { held = null; sends.clear(); }
// #16747: this login lost its access to the record, so its words do not come
// back. A late answer to the login before a password sign-in drops nothing.
export function forgetTypedText(key: string, login: string | null): void { if (held?.login === login) held?.texts.delete(key); }

// The server answered, and the answer proves that nothing was saved. A gateway
// can answer with a database's code after the write landed, so only a known
// refusal under a client error counts (the website's isConfirmedRefusal).
export function provesNothingSaved(error: unknown, depth = 0): boolean {
  if (depth > 3 || error === null || typeof error !== 'object') return false;
  const { code, status: own, cause } = error as { code?: unknown; status?: unknown; cause?: unknown };
  const status = own ?? businessRpcProvenance(error)?.httpStatus;
  if (typeof status === 'number' && (status === 0 || status >= 500)) return false;
  return (typeof code === 'string' && /^(?:2[23][\dA-Z]{3}|42501|42883|P000[1-4]|PT4\d{2}|PGRST(?:20[2-4]|30[0-3]))$/u.test(code))
    || provesNothingSaved(cause, depth + 1);
}

// Runs the send of a joined form's words. `sent` tells the words it carries
// from anything typed since; `refused` names a form's own failures that prove
// nothing was saved. `form` is any object of the one screen that sends.
export async function duringTypedSend<T, R>(key: string, sent: (text: T) => boolean, work: () => Promise<R>, refused: (error: unknown) => boolean = () => false, form: object | null = null): Promise<R> {
  const own = sends.get(key) ?? new Map<Sent, object | null>();
  sends.set(key, own.set(sent, form));
  try {
    const result = await work();
    forgetSent(key, sent);
    // A form may still show the saved words for a moment. Its own earlier ones
    // are settled; one from another screen of the record is not.
    for (const [earlier, from] of own) if (earlier !== sent && from === form) own.delete(earlier);
    return result;
  } catch (error) {
    if (needsStepUp(error) || provesNothingSaved(error) || refused(error)) own.delete(sent);
    else forgetSent(key, sent);
    throw error;
  }
}
function forgetSent<T>(key: string, sent: (text: T) => boolean) {
  const kept = held?.texts.get(key);
  if (kept && sent(kept.text as T)) held?.texts.delete(key);
}

// Called just before the forms may go. A form that is no longer on screen
// keeps what an earlier call read from it.
export function holdTypedText(login: string | null): void {
  for (const [key, form] of forms) {
    if (held && (held.userID !== form.userID || held.organizationID !== form.organizationID || held.login !== login)) held = null;
    let text: unknown = null;
    try { text = form.read(); } catch { /* swallow-ok: a form that cannot say what is typed loses only its own words */ }
    if (text === null || text === undefined || carried(key, text)) held?.texts.delete(key);
    else (held ??= { userID: form.userID, organizationID: form.organizationID, login, texts: new Map() }).texts.set(key, { text, form });
  }
}

// The sign-in failed, or the pages a clear yes took away are gone: a form still
// on screen has its own words, and the copy must not come back after the person has sent them.
export function forgetTextStillShown(): void {
  if (!held) return;
  for (const [key, kept] of held.texts) if (forms.get(key) === kept.form) held.texts.delete(key);
}

// The draft holder has judged a new login (resumeDraftHolder.ts).
export function typedTextLoginChanged(login: string | null, steppedUp: boolean): void {
  if (steppedUp && held) held.login = login;
  else held = null;
  sends.clear();
}

export function takeTypedText(key: string, userID: string, organizationID: string): unknown {
  if (!held) return undefined;
  if (held.userID !== userID || held.organizationID !== organizationID) { held = null; return undefined; }
  const kept = held.texts.get(key);
  if (!kept || forms.get(key) === kept.form) return undefined;
  held.texts.delete(key);
  return kept.text;
}

export function joinTypedText(key: string, form: Form): () => void {
  forms.set(key, form);
  return () => { if (forms.get(key) === form) forms.delete(key); };
}
