import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { useBusinessDraftState } from './useBusinessDraftState';

// #15131: every return to the foreground re-checks the session. The app goes
// to booting and drops the dashboard, so FeatureScreen's gate unmounts the
// screen in view and a new one mounts once the session is back, and unsent
// input typed there (a Dues assessment draft, a Chapter memberships search)
// was lost. The feature route stays mounted through that, so it keeps these
// drafts here and the new screen takes them back, as Forms keeps its open
// editor (keptFormEditor.ts).
//
// Drafts are kept for one member in one settled scope (the dashboard member,
// organization, selected chapter and roles once the app is authenticated
// again), under the same rule as the Forms editor: they are dropped on
// sign-out, on any mode other than authenticated or the temporary booting,
// for a different member, and when the settled scope differs. A draft is only
// read back in the scope it was written in.
export type KeptDrafts = {
  // The settled scope the drafts belong to; null while the app re-checks.
  scope: string | null;
  readable: boolean;
  read: (name: string) => { value: unknown } | undefined;
  write: (name: string, value: unknown, place?: string) => void;
  // Only a store that keeps one draft for each place has it: notes the place
  // opened and returns its draft (features/regionalVisitDrafts.tsx).
  open?: (place: string) => unknown;
  // While a write those fields were typed for is in flight, a new screen
  // takes none of them back (#15139: a Dues Issue that was still
  // running when a resume remounted the card brought the sent draft back as
  // unsent). The returned function releases the hold.
  hold: (names: readonly string[]) => () => void;
};

type Store = { identity: string | null; scope: string | null; values: Map<string, unknown>; held: Map<string, number>; lineage: number };

export const KeptDraftsContext = createContext<KeptDrafts | null>(null);

export function useKeptDrafts(ownerID: string | null, mode: string, settledScope: string | null): KeptDrafts {
  const store = useRef<Store>({ identity: null, scope: null, values: new Map(), held: new Map(), lineage: 0 });
  // Retired while the route renders, before any screen it renders mounts, as
  // the Forms editor is; the same values leave everything as it is.
  const state = store.current;
  const identity = ownerID && (mode === 'authenticated' || mode === 'booting') ? ownerID : null;
  if (identity !== state.identity || (settledScope !== null && state.scope !== null && settledScope !== state.scope)) {
    state.values = new Map();
    state.held = new Map();
    state.identity = identity;
    state.scope = null;
    // A drop starts a new lineage: a write or hold from before it reaches
    // nothing, even after the same member signs back in to the same scope.
    state.lineage += 1;
  }
  if (identity !== null && settledScope !== null) state.scope = settledScope;
  const readable = identity !== null && settledScope !== null && state.scope === settledScope;
  const lineage = state.lineage;
  return useMemo<KeptDrafts>(() => {
    // Only into the lineage and scope it was handed out in: a late reset from
    // an earlier organization's or session's screen never reaches the next one.
    const current = () => store.current.lineage === lineage && store.current.scope === settledScope;
    return {
      scope: settledScope,
      readable,
      read: (name) => (readable && current() && !store.current.held.has(name) && store.current.values.has(name) ? { value: store.current.values.get(name) } : undefined),
      write: (name, value) => { if (readable && current()) store.current.values.set(name, value); },
      hold: (names) => {
        if (!readable || !current()) return () => undefined;
        const { held } = store.current;
        for (const name of names) held.set(name, (held.get(name) ?? 0) + 1);
        let released = false;
        return () => {
          if (released || store.current.lineage !== lineage) return;
          released = true;
          for (const name of names) {
            const count = (held.get(name) ?? 1) - 1;
            if (count > 0) held.set(name, count);
            else held.delete(name);
          }
        };
      },
    };
  }, [readable, settledScope, lineage]);
}

// The route's kept drafts, for a screen that holds its fields while a write
// they were typed for is in flight. null outside a KeptDraftsContext.
export function useKeptDraftsHold(): KeptDrafts['hold'] | null {
  return useContext(KeptDraftsContext)?.hold ?? null;
}

const NOTHING_PENDING = Symbol('nothing pending');

// A screen's draft field: its own draft state, restored once from the kept
// drafts when the screen mounts in the same settled scope, and written back on
// every change. Outside a KeptDraftsContext it is plain draft state.
export function useKeptDraftState<T>(name: string, initial: T, parse: (stored: unknown) => T | undefined): [T, Dispatch<SetStateAction<T>>] {
  const kept = useContext(KeptDraftsContext);
  const [value, setValue] = useBusinessDraftState<T>(initial, name);
  const restored = useRef(false);
  // The value a restore set, until the screen renders with it: an earlier
  // render's write must not put the initial value back over it.
  const pending = useRef<unknown>(NOTHING_PENDING);
  // A field is kept once it was restored or set; an untouched default (Dues'
  // due date of today) is not, so a later day starts from that day.
  const touched = useRef(false);
  const readable = kept?.readable === true;
  useLayoutEffect(() => {
    if (restored.current || !kept || !readable) return;
    restored.current = true;
    const stored = kept.read(name);
    const restoredValue = stored === undefined ? undefined : parse(stored.value);
    if (restoredValue !== undefined) {
      touched.current = true;
      pending.current = restoredValue;
      setValue(restoredValue);
    }
  }, [kept, readable, name, parse, setValue]);
  useEffect(() => {
    if (!kept || !readable || !restored.current || !touched.current) return;
    if (pending.current !== NOTHING_PENDING) {
      if (!Object.is(value, pending.current)) return;
      pending.current = NOTHING_PENDING;
    }
    kept.write(name, value);
  }, [kept, readable, name, value]);
  // A plain value also goes straight to the kept drafts, so a reset that lands
  // after the screen unmounted (a save that finished during a resume) still
  // clears the draft the next screen would take back (#15139).
  const set = useCallback<Dispatch<SetStateAction<T>>>((update) => {
    touched.current = true;
    if (kept?.readable && typeof update !== 'function') {
      pending.current = NOTHING_PENDING;
      kept.write(name, update);
    }
    setValue(update);
  }, [kept, name, setValue]);
  return [value, set];
}

export const parseString = (stored: unknown): string | undefined => (typeof stored === 'string' ? stored : undefined);
export const parseBoolean = (stored: unknown): boolean | undefined => (typeof stored === 'boolean' ? stored : undefined);
