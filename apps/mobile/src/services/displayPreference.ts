import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';

import { normalizeDisplaySettings, type DisplaySettings, type DisplaySpec } from '../lib/displaySettings';

// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// a list's Display choice is kept per person on this phone, under the person's
// own key, the way the Messages workflow choice is kept
// (messageWorkflowPreference.ts). Writes for one list and person run in the
// order they were made, so an older write can never land after a newer one.

const keyBase = 'org.unionground.app.display-v1';
const writeTails = new Map<string, Promise<unknown>>();

/** Every character encoded, never stripped, so two ids cannot share a key. */
export function displayPreferenceKey(surface: string, userID?: string): string {
  const encode = (value: string) => Array.from(value, (char) => char.codePointAt(0)!.toString(16)).join('-');
  return `${keyBase}.${encode(surface)}${userID === undefined ? '' : `.${encode(userID)}`}`;
}

export async function readDisplayPreference<V extends string, G extends string, O extends string, P extends string>(
  spec: DisplaySpec<V, G, O, P>,
  surface: string,
  userID?: string,
): Promise<DisplaySettings<V, G, O, P>> {
  const stored = await SecureStore.getItemAsync(displayPreferenceKey(surface, userID));
  if (!stored) return spec.defaults;
  try {
    return normalizeDisplaySettings(spec, JSON.parse(stored));
  } catch {
    return spec.defaults; // swallow-ok: a damaged stored choice shows the list's own default, as a first visit does
  }
}

export function saveDisplayPreference<V extends string, G extends string, O extends string, P extends string>(
  spec: DisplaySpec<V, G, O, P>,
  surface: string,
  settings: DisplaySettings<V, G, O, P>,
  userID?: string,
): Promise<DisplaySettings<V, G, O, P>> {
  const key = displayPreferenceKey(surface, userID);
  const value = normalizeDisplaySettings(spec, settings);
  const run = (writeTails.get(key) ?? Promise.resolve()).then(async () => {
    await SecureStore.setItemAsync(key, JSON.stringify(value));
    return value;
  });
  writeTails.set(key, run.catch(() => undefined)); // swallow-ok: the caller still receives this rejection; the queue only waits for it
  return run;
}

/**
 * The person's Display choice for one list. `choose` shows the new choice at
 * once; when the phone cannot store it, the list goes back to the choice it
 * had and `choose` rejects, so the sheet can say why in words. The last value
 * says the displayed settings are ready to use for the current person.
 */
export function useDisplayPreference<V extends string, G extends string, O extends string, P extends string>(
  spec: DisplaySpec<V, G, O, P>,
  surface: string,
  userID?: string,
): [DisplaySettings<V, G, O, P>, (next: DisplaySettings<V, G, O, P>) => Promise<void>, boolean] {
  const [settings, setSettings] = useState(spec.defaults);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const key = displayPreferenceKey(surface, userID);
  // The newest choice made; a failed older write never replaces a newer one.
  const latest = useRef(0);
  const specRef = useRef(spec);
  specRef.current = spec;
  const shown = useRef(settings);
  shown.current = settings;

  useEffect(() => {
    let active = true;
    const request = ++latest.current;
    setSettings(specRef.current.defaults);
    setReadyKey(null);
    const settle = (next: DisplaySettings<V, G, O, P>) => {
      if (!active || request !== latest.current) return;
      setSettings(next);
      setReadyKey(key);
    };
    // An unreadable choice leaves the list on its default; the next choice is saved anew.
    void readDisplayPreference(specRef.current, surface, userID).then(settle, () => settle(specRef.current.defaults));
    return () => { active = false; };
  }, [key, surface, userID]);

  const choose = useCallback(async (next: DisplaySettings<V, G, O, P>) => {
    const request = ++latest.current;
    const previous = shown.current;
    shown.current = next;
    setSettings(next);
    setReadyKey(key);
    try {
      await saveDisplayPreference(specRef.current, surface, next, userID);
    } catch (error) {
      if (request === latest.current) {
        shown.current = previous;
        setSettings(previous);
      }
      throw error;
    }
  }, [key, surface, userID]);

  return [settings, choose, readyKey === key];
}
