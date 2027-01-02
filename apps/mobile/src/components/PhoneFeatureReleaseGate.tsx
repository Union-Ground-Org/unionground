import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { mobileConfig } from '../lib/config';
import { refreshPhoneFeatureReleases, restorePhoneFeatureReleases, type ReleaseRpcClient } from '../services/phoneFeatureRelease';
import { nativeRequestIdFetch } from '../services/requestIdFetch';

// #12991: reads which held phone features are released, at launch and each
// time the app comes back to the foreground. Its own anonymous client: the
// read needs no account and never carries or persists a member's session. The
// SAMPLE build reads SAMPLE, whose holds follow Production's
// (scripts/release-calendar.mjs changes both). With no backend configured the
// read settles held.
// The last good answer is saved on the phone and restored before the first
// read, so released offline guides still open on a phone with no connection
// (#12999). It holds only platform release state, no
// member data.
export const SAVED_RELEASES_KEY = 'org.unionground.app.phone-feature-releases-v1';
let client: ReleaseRpcClient | null = null;

function releaseClient(): ReleaseRpcClient | null {
  if (!mobileConfig.backendConfigured || !mobileConfig.supabaseUrl) return null;
  client ??= createClient(mobileConfig.supabaseUrl, mobileConfig.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: nativeRequestIdFetch((...args) => fetch(...args)) },
  });
  return client;
}

async function restoreSaved(): Promise<void> {
  try {
    const saved = await SecureStore.getItemAsync(SAVED_RELEASES_KEY);
    if (saved) restorePhoneFeatureReleases(JSON.parse(saved));
  } catch { // swallow-ok: an unreadable saved answer is ignored; the read decides
  }
}

async function readAndSave(): Promise<void> {
  const answer = await refreshPhoneFeatureReleases(releaseClient());
  if (!answer) return;
  try {
    await SecureStore.setItemAsync(SAVED_RELEASES_KEY, JSON.stringify({ features: [...answer], savedAt: Date.now() }));
  } catch { // swallow-ok: not saving only means the next offline launch holds
  }
}

export function PhoneFeatureReleaseGate(): null {
  useEffect(() => {
    void restoreSaved().then(readAndSave);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void readAndSave();
    });
    return () => subscription.remove();
  }, []);
  return null;
}
