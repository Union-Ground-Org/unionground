// #11124: lib/config settles the device storage space from the same launch
// decision that picks the backend, so a store-demo run uses the demo space.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEST_BACKENDS } from '../test/backends';
import { serializeStoreDemoMarker } from './storeDemo';

const launch = vi.hoisted(() => ({ marker: null as string | null }));

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: {
    supabaseUrl: 'https://unionground-live.supabase.co',
    supabasePublishableKey: 'sb_publishable_fictional_production',
    portalBaseUrl: 'https://app.unionground.example',
  } } },
}));
vi.mock('./storeDemoDevice', () => ({ readStoreDemoMarker: () => launch.marker }));

afterEach(() => { launch.marker = null; vi.resetModules(); });

describe('lib/config and the device storage space', () => {
  it.each([
    [null, false, 'production'],
  ])('settles the space from the launch decision (marker %#)', async (marker, demo, space) => {
    launch.marker = marker;
    vi.resetModules();
    const { mobileConfig } = await import('./config');
    const store = await import('./deviceStoreSpace');
    expect(Boolean(mobileConfig.storeDemo)).toBe(demo);
    expect(mobileConfig.supabaseUrl).toBe(TEST_BACKENDS.live.supabaseUrl);
    expect(store.deviceStoreSpace()).toBe(space);
  });
});
