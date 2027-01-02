import type { CompassMessage } from '../models/member';

// The demo saves nothing a visitor asks, so a question asked in the quick panel
// was gone once the panel closed, and full Compass never showed it. These
// conversations are held in this app's memory only: never written to the phone
// or sent, one list per person and place, and forgotten when the demo is left,
// on sign-out and when the app closes.

export type VisitThread = { id: string; title: string; messages: CompassMessage[] };

const MAX_THREADS = 20;
const visits = new Map<string, readonly VisitThread[]>();
let made = 0;

export function visitThreads(scope: string): readonly VisitThread[] {
  return visits.get(scope) ?? [];
}

export function newVisitThreadID(): string {
  made += 1;
  return `visit-${made}`;
}

export function isVisitThread(id: string | null): boolean {
  return id !== null && id.startsWith('visit-');
}

/** When a visit's conversation was begun, so two with one title keep their numbers. */
export function visitThreadOrder(id: string): number {
  return Number(id.slice('visit-'.length));
}

/** Keep a conversation, newest first. */
export function keepVisitThread(scope: string, thread: VisitThread): void {
  visits.set(scope, [thread, ...visitThreads(scope).filter((each) => each.id !== thread.id)].slice(0, MAX_THREADS));
}

export function forgetCompassVisits(): void {
  visits.clear();
  draft = null;
  chosen = null;
}

/** What the quick panel passes to full Compass when its conversation is a new one. */
export const NEW_CONVERSATION = 'new';

// Words typed in the quick panel go with the person to full Compass.
let draft: { scope: string; text: string } | null = null;
// The conversation the person is in on a full page opened from the quick panel:
// the one brought along, begun or chosen there since, and null for a new one. A
// session check can mount the page again, which must not go to another one.
let chosen: { scope: string; asked: string; id: string | null } | null = null;

export function rememberChosenConversation(scope: string, asked: string, id: string | null): void {
  chosen = { scope, asked, id };
}

/** Where a page opened with `asked` starts: null means a new conversation. */
export function chosenConversation(scope: string, asked: string): string | null {
  if (chosen?.scope === scope && chosen.asked === asked) return chosen.id;
  return asked === NEW_CONVERSATION ? null : asked;
}

export function handOffCompassDraft(scope: string, text: string): void {
  chosen = null;
  draft = text.trim() ? { scope, text } : null;
}

/** The words handed over for this person and place, once. */
export function takeCompassDraft(scope: string): string {
  const held = draft;
  draft = null;
  return held?.scope === scope ? held.text : '';
}
