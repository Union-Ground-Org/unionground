import { createContext, useEffect, useMemo, useSyncExternalStore, type PropsWithChildren } from 'react';

type Storage = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
};

type Snapshot = {
  showButton: boolean;
  status: 'loading' | 'ready' | 'saving' | 'load-error' | 'save-error';
};

type Preference = Snapshot & {
  retryLoad: () => Promise<void>;
  setShowButton: (value: boolean) => Promise<void>;
};
export const RefreshButtonPreferenceContext = createContext<Preference | null>(null);

const initial: Snapshot = { showButton: false, status: 'loading' };
const getInitial = () => initial;
const subscribeUnavailable = () => () => undefined;

function accountPreference(storage: Storage, userID: string) {
  const key = `org.unionground.app.refresh-button-v1.${userID}`;
  let snapshot = initial;
  let reading = false;
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async load() {
      if (reading || (snapshot.status !== 'loading' && snapshot.status !== 'load-error')) return;
      reading = true;
      if (snapshot.status === 'load-error') publish({ ...snapshot, status: 'loading' });
      try {
        publish({ showButton: await storage.getItemAsync(key) === 'true', status: 'ready' });
      } catch {
        publish({ showButton: false, status: 'load-error' });
      } finally {
        reading = false;
      }
    },
    async save(value: boolean) {
      if (snapshot.status !== 'ready' && snapshot.status !== 'save-error') return;
      const previousValue = snapshot.showButton;
      publish({ showButton: value, status: 'saving' });
      try {
        await storage.setItemAsync(key, String(value));
        publish({ showButton: value, status: 'ready' });
      } catch {
        publish({ showButton: previousValue, status: 'save-error' });
      }
    },
  };
}

export function RefreshButtonPreferenceProvider({ userID, storage, children }: PropsWithChildren<{
  userID: string | null;
  storage: Storage;
}>) {
  // Returning to an account during its save uses the same pending write.
  const accountForUser = useMemo(() => {
    const accounts = new Map<string, ReturnType<typeof accountPreference>>();
    return (id: string) => {
      const account = accounts.get(id) ?? accountPreference(storage, id);
      accounts.set(id, account);
      return account;
    };
  }, [storage]);
  const preference = userID ? accountForUser(userID) : null;
  useEffect(() => { void preference?.load(); }, [preference]);
  const snapshot = useSyncExternalStore(
    preference?.subscribe ?? subscribeUnavailable,
    preference?.getSnapshot ?? getInitial,
    getInitial,
  );
  const value = useMemo(() => preference && {
    ...snapshot,
    retryLoad: preference.load,
    setShowButton: preference.save,
  }, [preference, snapshot]);

  return <RefreshButtonPreferenceContext.Provider value={value}>{children}</RefreshButtonPreferenceContext.Provider>;
}
