import { useEffect, useLayoutEffect, useRef } from 'react';
import { useApp } from '../state/AppProvider';
import { readRetainedDraft, retireRetainedDraft, useRetainedDraftKey } from './resumeDraftHolder';
import { useRetainedDraft, type RetainedDraft, type RetainedDraftOptions } from './retainedDraft';

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

// #16353: a form drawn over a saved row. What the person typed stays when that
// row is read again; a field they never touched follows the row, so a kept form
// cannot put back a value somebody else has changed since.
export function rebaseUntouched<T extends object>(typed: T, before: T, saved: T): T {
  const next = { ...typed };
  for (const field of Object.keys(saved) as (keyof T)[]) {
    if (same(typed[field], before[field])) next[field] = saved[field];
  }
  return next;
}

export type RebasedRetainedDraft<T> = RetainedDraft<T> & {
  // After a save: ends the draft unless something was typed since. When the
  // row could not be read again the typed words stay in view until it is, or
  // until the person leaves.
  saved(submitted: T): void;
};

export function useRebasedRetainedDraft<T extends object>(
  { saved, ...options }: Omit<RetainedDraftOptions<T>, 'empty' | 'basis'> & { saved: T },
): RebasedRetainedDraft<T> {
  const key = useRetainedDraftKey(useApp(), options.surface, options.item, options.scope ?? 'chapter');
  const basis = JSON.stringify(saved);
  const draft = useRetainedDraft<T>({ ...options, empty: saved, basis });
  // The typed words over the row as this screen has it. Only typing writes it
  // back: two open screens of one form may hold different rows, and writing
  // here would make them answer each other without end.
  const over = (typed: T, typedOn: string | null | undefined) => (
    !typedOn || typedOn === basis ? typed : rebaseUntouched(typed, JSON.parse(typedOn) as T, saved)
  );
  const value = draft.stale ? over(draft.value, readRetainedDraft(key)?.value.basis) : draft.value;
  const landed = useRef<{ basis: string; retire: () => void } | null>(null);
  const row = useRef<string | null>(basis);
  useLayoutEffect(() => {
    row.current = basis;
    if (landed.current && landed.current.basis !== basis) {
      landed.current.retire();
      landed.current = null;
    }
  }, [basis]);
  useEffect(() => () => {
    landed.current?.retire();
    row.current = null;
  }, []);
  return {
    ...draft,
    value,
    set(patch) {
      if (!draft.shown) return;
      const held = readRetainedDraft(key);
      const live = held ? over(held.value.value, held.value.basis) : saved;
      if (held && held.value.basis !== basis) draft.discard();
      draft.set(() => (typeof patch === 'function' ? patch(live) : { ...live, ...patch }));
    },
    saved(submitted) {
      // The words as this screen showed them when they were sent.
      const retire = () => {
        const held = readRetainedDraft(key);
        if (held && same(over(held.value.value, held.value.basis), submitted)) retireRetainedDraft(key);
      };
      if (row.current === basis) landed.current = { basis, retire };
      else retire();
    },
  };
}
