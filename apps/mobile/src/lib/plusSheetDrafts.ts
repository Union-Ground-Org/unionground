import { useSyncExternalStore } from 'react';
import type { CallWords } from '../features/LogCallSheetBody';
import type { IssueDraft } from '../features/workplaceIssues/WorkplaceIssueForm';
import { useApp } from '../state/AppProvider';
import type { Held } from './retainedDraft';
import { defineRetainedSurface } from './resumeDraftHolder';
import { resumeDraftScopeOf } from './resumeDraftOwnership';
import { useLoginID } from './useBusinessWriter';

// The hosts can retire exactly the entry their lazy form uses, even while the
// form is unmounted behind the privacy cover.
export const meetingSheetItem = 'plus-sheet';
export const callWordsSurface = defineRetainedSurface<CallWords>('log-call');
export const issueSurface = defineRetainedSurface<Held<IssueDraft>>('workplace-issue-form', { retireOnChapterSwitch: true });
export const newIssueItem = (chapterID: string) => `new:${chapterID}`;

export type SheetChoice = 'meeting' | 'call' | 'issue';
const address = (choice: SheetChoice, login: string | null, scope: string | null) => JSON.stringify([login, scope, choice]);

// The form which began the write may have gone. Deliver an exact ticket's
// outcome to the open presentation of that same item (also under cover).
// Nothing is queued for a dismissed window or the next login.
type SheetNotice = { kind: 'denied' | 'saved'; message: string };
const presentations = new Map<string, (notice: SheetNotice) => void>();
export function listenForSheetNotice(choice: SheetChoice, login: string | null, scope: string | null, receive: (notice: SheetNotice) => void) {
  const key = address(choice, login, scope);
  presentations.set(key, receive);
  return () => { if (presentations.get(key) === receive) presentations.delete(key); };
}

// A lock erases even a pending draft. Keep only the outstanding operation's
// identity until its own promise settles, across all hosts of the same item.
const pending = new Map<string, symbol>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function notify() { for (const listener of listeners) listener(); }

export function useSheetSave(choice: SheetChoice, item: string | null) {
  const app = useApp();
  const login = useLoginID();
  const scope = resumeDraftScopeOf(app);
  const key = login && scope && item ? JSON.stringify([login, scope, choice, item]) : null;
  const saving = useSyncExternalStore(subscribe, () => key !== null && pending.has(key), () => false);
  function begin() {
    if (item === null) return () => {}; // Non-sheet Events and existing issue edits.
    if (!key || pending.has(key)) return null;
    const token = Symbol();
    pending.set(key, token);
    notify();
    return () => {
      if (pending.get(key) !== token) return;
      pending.delete(key);
      notify();
    };
  }
  function deliver(notice: SheetNotice) {
    const receive = presentations.get(address(choice, login, scope));
    receive?.(notice);
    return !!receive;
  }
  return {
    saving, begin,
    denied: (message: string) => deliver({ kind: 'denied', message }),
    saved: (message: string) => deliver({ kind: 'saved', message }),
  };
}
