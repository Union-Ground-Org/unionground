import { createContext, useCallback, useContext, useLayoutEffect, useReducer, useState } from 'react';
import { useApp } from '../state/AppProvider';

// #15869: after time away the app checks the sign-in again, and with a new text size
// an iPhone lays the page out anew. Both take the case's cards off the screen and put
// fresh ones there, which read everything again. Typed words wait in the draft holder
// (caseRetainedDrafts.ts). Which part was open, and what was picked but not sent, waits
// here: in memory, with the open case page, for this person in this place and hat.
// It is never more than that: whether a card may be there, what it shows and what it
// may save is decided by its own new read, as before.
export type CasePageMemory = { values: Map<string, unknown>; cards: Set<() => void> };
const nothingKept = (): CasePageMemory => ({ values: new Map(), cards: new Set() });
export const CasePageKept = createContext<CasePageMemory | null>(null);

/**
 * What the case page holds for its cards; it goes to them through `CasePageKept.Provider`. The page
 * itself holds it, because for a moment after time away it shows no card at all. Another `scope`
 * (case, person, sign-in, place, hat) starts with nothing, and so does a page that is opened anew.
 */
export function useCasePageMemory(scope: string): CasePageMemory {
  const [page, setPage] = useState(() => ({ scope, kept: nothingKept() }));
  // React's "information from previous renders" pattern: no card of the new scope sees the old one's.
  const current = page.scope === scope ? page : { scope, kept: nothingKept() };
  if (current !== page) setPage(current);
  return current.kept;
}

/** Like useState, for a card of the case page. Elsewhere it is no more than that. */
export function useKeptOnCasePage<T>(caseID: string, name: string, initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  const person = useApp().session?.user.id ?? null;
  const page = useContext(CasePageKept);
  const [own] = useState(nothingKept);
  const [start] = useState(initial);
  const { values, cards } = page ?? own;
  const key = JSON.stringify([person, caseID, name]);
  const [, draw] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    cards.add(draw);
    return () => { cards.delete(draw); };
  }, [cards]);
  const set = useCallback((next: T | ((previous: T) => T)) => {
    const previous = values.has(key) ? values.get(key) as T : start;
    const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
    if (Object.is(previous, value)) return;
    values.set(key, value);
    for (const drawAgain of cards) drawAgain();
  }, [cards, key, start, values]);
  return [values.has(key) ? values.get(key) as T : start, set];
}
