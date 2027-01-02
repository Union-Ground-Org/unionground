import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useApp } from '../state/AppProvider';
import {
  readSheetWords, sheetWordsAreHeld, subscribeResumeDrafts, useRetainedDraftKey, writeSheetWords,
  type ResumeScopeKind, type RetainedSurface,
} from './resumeDraftHolder';

export type ChangeSheetWords<T> = (change: (now: T | null) => T | null) => void;
/** The sheet's own copy: `at` is the kept entry it was last equal to, `held` whether it still is. */
type OwnWords<T> = { words: T | null; at: string | null; held: boolean };

/**
 * What a person typed in a sheet, kept when the sheet goes (#16042): Android's
 * Back, a drag, a tap outside, Close and the VoiceOver escape all take the
 * sheet away, and its own state with it. The words are the sheet's state here,
 * so they are there when it opens again, and a save that ends after the sheet
 * went still clears or marks them.
 *
 * In memory only, for one person in one place under one login and, by `item`,
 * for one record: resumeDraftHolder.ts drops them at sign-out and when the
 * person, organization, chapter or (outside 'member-chapter') role changes.
 * While the session is being checked there is no such place for a moment. A
 * sheet that stays open shows its own copy then, and keeps that once it can.
 */
export function useClosedSheetWords<T>(surface: RetainedSurface<T>, item: string, scope: ResumeScopeKind): [T | null, ChangeSheetWords<T>] {
  const key = useRetainedDraftKey(useApp(), surface, item, scope);
  const kept = useSyncExternalStore(subscribeResumeDrafts, useCallback(() => readSheetWords(key), [key]), () => null);
  const held = sheetWordsAreHeld(key);
  const [own, setOwn] = useState<OwnWords<T>>({ words: null, at: null, held: false });
  // Never another record's or place's words: only a copy of this very entry,
  // or one typed before there was any.
  const ownIsThis = own.at === null || !key || own.at === key.id;
  const words = held && (own.held || own.words === null || !ownIsThis) ? kept : ownIsThis ? own.words : null;
  useLayoutEffect(() => {
    if (key && held && words !== kept) writeSheetWords(key, words);
    const at = key && held ? key.id : ownIsThis ? own.at : null;
    if (own.words !== words || own.held !== held || own.at !== at) setOwn({ words, at, held });
  }, [key, held, kept, words, own, ownIsThis]);
  const change = useCallback<ChangeSheetWords<T>>((next) => {
    if (key && sheetWordsAreHeld(key)) {
      const now = readSheetWords(key);
      const changed = next(now);
      if (changed === now) return;
      writeSheetWords(key, changed);
      setOwn({ words: changed, at: key.id, held: true });
    } else setOwn((now) => { const changed = next(now.words); return changed === now.words ? now : { ...now, words: changed }; });
  }, [key]);
  return [words, change];
}
