import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import {
  defineRetainedSurface, readRetainedDraft, retainedDraftScopeIsActive, retireRetainedDraft, subscribeResumeDrafts, useRetainedDraftKey, writeRetainedDraft,
} from '../lib/resumeDraftHolder';

export type DraftChanges = { stageId: string | null; nextStep: string; needsFollowUp: boolean };
/** An update closed unsaved: what was typed, over which values and revision, and an earlier draft still shown apart. */
export type KeptUpdate = { revision: number; base: DraftChanges; changes: DraftChanges; unsaved: DraftChanges | null };
export type UnconfirmedSave = { expectedRevision: number; requestId: string; changes: DraftChanges; recordContact: boolean };
/** What is known of an update's saves, for one person on one list. */
export type SaveState = {
  revision: number;
  /** Sent, and not known to be stored or refused. */
  attempts: UnconfirmedSave[];
  /** #16383: the contact is on record although its answer was lost, so no later press stamps it again. */
  contactStored: boolean;
  /**
   * A refusal said so: somebody saved after that contact, so no revision of the list
   * can tell that it is this update's. It stays until the update is saved, cancelled or reloaded.
   */
  overtaken?: boolean;
  /** A save was refused because the person had changed, and nobody has reloaded them since. */
  conflict?: boolean;
  /** The person was read again since, so once this sheet closes the next contact is a new one. */
  reloaded?: boolean;
  /** Only the server knows what is stored: cancelled with a save unanswered, or saved after the page was left. */
  readFirst?: boolean;
  /** The server's values at that revision, which the page may not show yet. */
  stored: DraftChanges;
};
type Updates = { drafts: Map<string, KeptUpdate>; saves: Map<string, SaveState>; sending: Map<string, Promise<void>> };
export type PeopleUpdates = {
  drafts: RefObject<Updates['drafts']>;
  saves: RefObject<Updates['saves']>;
  /** Saves whose answer is still on its way, also from a page that is gone. */
  sending: RefObject<Updates['sending']>;
  /** The access is gone: nothing of any update stays, and a late answer writes nowhere. */
  drop: () => void;
};

// #16383: the updates of the People page, in memory only, for the same person in the
// same chapter and roles. They outlive the page, so leaving it loses neither what was
// typed nor what the server has said about a save. The shared holder ends them at
// sign-out and at a change of chapter, organization or role.
const surface = defineRetainedSurface<Updates>('coordinator-people-updates');
const AWAY = Symbol('the scope is being checked');
const fresh = (): Updates => ({ drafts: new Map(), saves: new Map(), sending: new Map() });

export function usePeopleUpdates(context: Parameters<typeof useRetainedDraftKey>[0]): PeopleUpdates {
  const key = useRetainedDraftKey(context, surface, 'people', 'chapter');
  const snapshot = useCallback(() => (retainedDraftScopeIsActive(key) ? readRetainedDraft(key)?.value ?? null : AWAY), [key]);
  const held = useSyncExternalStore(subscribeResumeDrafts, snapshot, (): typeof AWAY => AWAY);
  const first = useRef<Updates | null>(null);
  first.current ??= held === AWAY || held === null ? fresh() : held;
  const drafts = useRef(first.current.drafts);
  const saves = useRef(first.current.saves);
  const sending = useRef(first.current.sending);
  const wasHeld = useRef(held !== AWAY && held !== null);
  const use = useCallback((next: Updates) => { drafts.current = next.drafts; saves.current = next.saves; sending.current = next.sending; }, []);
  useLayoutEffect(() => {
    if (held === AWAY) return;
    if (held === null) {
      // The holder ended them while the page stayed.
      if (wasHeld.current) use(fresh());
      wasHeld.current = writeRetainedDraft(key, { drafts: drafts.current, saves: saves.current, sending: sending.current }) !== null;
      return;
    }
    wasHeld.current = true;
    if (held.drafts === drafts.current) return;
    // Opened while the session was still being checked: what was done since stays.
    for (const [name, value] of drafts.current) held.drafts.set(name, value);
    for (const [name, value] of saves.current) held.saves.set(name, value);
    for (const [name, value] of sending.current) held.sending.set(name, value);
    use(held);
  }, [held, key, use]);
  const drop = useCallback(() => { use(fresh()); wasHeld.current = false; retireRetainedDraft(key); }, [key, use]);
  return { drafts, saves, sending, drop };
}
