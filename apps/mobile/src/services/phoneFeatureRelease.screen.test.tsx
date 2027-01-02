// @vitest-environment jsdom
// REQ-UNIONGROUND-HOLD-PHONE-WIDGETS-SHORTCUTS-OFFLINE-AND-LOW-DATA-20261207
// (#12991): the release read, and the routes and widget scope it holds.
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { render } from '../testing/reactNativeStandIn';
import {
  RELEASE_READ_DEADLINE_MS,
  SAVED_RELEASE_MAX_AGE_MS,
  isPhoneFeatureReleaseReadFinished,
  isPhoneFeatureReleaseSettled,
  isPhoneFeatureReleased,
  refreshPhoneFeatureReleases,
  releasedPhoneFeatures,
  resetPhoneFeatureReleasesForTests,
  restorePhoneFeatureReleases,
  setPhoneFeatureReleasesForTests,
  type ReleaseRpcClient,
} from './phoneFeatureRelease';

const app = vi.hoisted(() => ({ mode: 'authenticated' as string }));
const saved = vi.hoisted(() => new Map<string, string>());
const gateRead = vi.hoisted(() => ({ rpc: (async () => ({ data: null, error: null })) as (name: string) => Promise<{ data: unknown; error: unknown }> }));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', async () => {
  const { createElement: h } = await import('react');
  return {
    Redirect: ({ href }: { href: unknown }) => h('a', { 'data-redirect': typeof href === 'string' ? href : JSON.stringify(href) }),
    useLocalSearchParams: () => ({ id: 'compass' }),
  };
});
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: app.mode,
    session: { user: { id: 'member' }, access_token: 'token' },
    organizationID: 'organization',
    chapterMemberships: [{ organizationID: 'organization', chapterID: 'chapter', selected: true }],
    sessionRestricted: false,
    storeDemo: false,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ background: '#fff', primary: '#000' }) }));
vi.mock('../features/OfflineAvailabilityScreen', async () => {
  const { createElement: h } = await import('react');
  return { OfflineAvailabilityScreen: () => h('main', null, 'Saved guides and notes') };
});
vi.mock('../lib/sessionLineage', () => ({ sessionIDFromAccessToken: () => 'session' }));
vi.mock('../services/homeWidgets', () => ({ homeWidgets: {}, readHomeWidgetSnapshot: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => saved.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { saved.set(key, value); },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => gateRead }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://example.test', supabasePublishableKey: 'key' } }));
vi.mock('./requestIdFetch', () => ({ nativeRequestIdFetch: (inner: unknown) => inner }));

const answer = (data: unknown, error: unknown = null): ReleaseRpcClient => ({ rpc: async () => ({ data, error }) });

beforeEach(() => { resetPhoneFeatureReleasesForTests(); app.mode = 'authenticated'; saved.clear(); });
afterEach(() => { resetPhoneFeatureReleasesForTests(); });

describe('the phone feature release read', () => {
  it('is held and unsettled before any read', () => {
    expect(isPhoneFeatureReleased('phone_widgets_and_shortcuts')).toBe(false);
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    expect(isPhoneFeatureReleaseSettled()).toBe(false);
    expect(isPhoneFeatureReleaseReadFinished()).toBe(false);
  });

  it('names only the two phone features, and only when the read names them', () => {
    expect([...releasedPhoneFeatures({ released: ['unions_map_3d', 'phone_offline_and_low_data'] })]).toEqual(['phone_offline_and_low_data']);
    expect([...releasedPhoneFeatures({ released: ['phone_widgets_and_shortcuts', 'phone_offline_and_low_data'] })])
      .toEqual(['phone_widgets_and_shortcuts', 'phone_offline_and_low_data']);
    for (const data of [null, 'x', {}, { released: 'phone_offline_and_low_data' }, { released: [] }]) {
      expect(releasedPhoneFeatures(data).size).toBe(0);
    }
  });

  it('settles held on a failed read, an error answer and no backend', async () => {
    for (const source of [{ rpc: async () => { throw new Error('offline'); } }, answer(null, { message: 'refused' }), null]) {
      resetPhoneFeatureReleasesForTests();
      await refreshPhoneFeatureReleases(source as ReleaseRpcClient | null);
      expect(isPhoneFeatureReleaseSettled()).toBe(true);
      expect(isPhoneFeatureReleaseReadFinished()).toBe(true);
      expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    }
  });

  it('follows a release and a later hold, and drops an answer that arrives after a newer read', async () => {
    await refreshPhoneFeatureReleases(answer({ released: ['phone_widgets_and_shortcuts'] }));
    expect(isPhoneFeatureReleased('phone_widgets_and_shortcuts')).toBe(true);
    let late: (value: { data: unknown; error: unknown }) => void = () => undefined;
    const slow = refreshPhoneFeatureReleases({ rpc: () => new Promise((resolve) => { late = resolve; }) });
    await refreshPhoneFeatureReleases(answer({ released: [] }));
    late({ data: { released: ['phone_widgets_and_shortcuts'] }, error: null });
    await slow;
    expect(isPhoneFeatureReleased('phone_widgets_and_shortcuts')).toBe(false);
  });

  it('keeps the last good answer when a later read fails', async () => {
    await refreshPhoneFeatureReleases(answer({ released: ['phone_offline_and_low_data', 'phone_widgets_and_shortcuts'] }));
    expect(await refreshPhoneFeatureReleases({ rpc: async () => { throw new Error('offline'); } })).toBeNull();
    expect(await refreshPhoneFeatureReleases(answer(null, { message: 'refused' }))).toBeNull();
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(true);
    expect(isPhoneFeatureReleased('phone_widgets_and_shortcuts')).toBe(true);
  });

  it('restores a saved answer before the first read, and a read still decides', async () => {
    const now = 1_000_000_000_000;
    restorePhoneFeatureReleases({ features: ['phone_offline_and_low_data', 'unions_map_3d'], savedAt: now - 1000 }, now);
    expect(isPhoneFeatureReleaseSettled()).toBe(true);
    // #13133: a restored answer is not a finished read.
    expect(isPhoneFeatureReleaseReadFinished()).toBe(false);
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(true);
    await refreshPhoneFeatureReleases({ rpc: async () => { throw new Error('offline'); } });
    expect(isPhoneFeatureReleaseReadFinished()).toBe(true);
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(true);
    await refreshPhoneFeatureReleases(answer({ released: [] }));
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    restorePhoneFeatureReleases({ features: ['phone_offline_and_low_data'], savedAt: now }, now);
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
  });

  it('ignores a saved answer that is too old, from the future or not a list', () => {
    const now = 1_000_000_000_000;
    for (const value of [
      { features: ['phone_offline_and_low_data'], savedAt: now - SAVED_RELEASE_MAX_AGE_MS - 1 },
      { features: ['phone_offline_and_low_data'], savedAt: now + 60_000 },
      { features: 'phone_offline_and_low_data', savedAt: now },
      { features: ['phone_offline_and_low_data'] },
      null,
    ]) {
      resetPhoneFeatureReleasesForTests();
      restorePhoneFeatureReleases(value, now);
      expect(isPhoneFeatureReleaseSettled()).toBe(false);
      expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    }
  });

  it('settles a read that never answers at its deadline', async () => {
    vi.useFakeTimers();
    try {
      const read = refreshPhoneFeatureReleases({ rpc: () => new Promise(() => undefined) });
      expect(isPhoneFeatureReleaseSettled()).toBe(false);
      await vi.advanceTimersByTimeAsync(RELEASE_READ_DEADLINE_MS);
      await read;
      expect(isPhoneFeatureReleaseSettled()).toBe(true);
      expect(isPhoneFeatureReleaseReadFinished()).toBe(true);
      expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});

describe('the release gate component', () => {
  const offline = async () => { throw new Error('offline'); };

  it('saves a good answer, and restores it on an offline launch', async () => {
    const { PhoneFeatureReleaseGate, SAVED_RELEASES_KEY } = await import('../components/PhoneFeatureReleaseGate');
    gateRead.rpc = async () => ({ data: { released: ['phone_offline_and_low_data'] }, error: null });
    const first = await render(createElement(PhoneFeatureReleaseGate));
    await act(async () => { await vi.waitFor(() => expect(saved.get(SAVED_RELEASES_KEY)).toBeDefined()); });
    await first.unmount();
    expect(JSON.parse(saved.get(SAVED_RELEASES_KEY) ?? '{}').features).toEqual(['phone_offline_and_low_data']);

    resetPhoneFeatureReleasesForTests();
    gateRead.rpc = offline;
    const second = await render(createElement(PhoneFeatureReleaseGate));
    await act(async () => { await vi.waitFor(() => expect(isPhoneFeatureReleaseSettled()).toBe(true)); });
    await second.unmount();
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(true);
  });

  it('holds on an offline launch with nothing saved', async () => {
    const { PhoneFeatureReleaseGate } = await import('../components/PhoneFeatureReleaseGate');
    gateRead.rpc = offline;
    const gate = await render(createElement(PhoneFeatureReleaseGate));
    await act(async () => { await vi.waitFor(() => expect(isPhoneFeatureReleaseSettled()).toBe(true)); });
    await gate.unmount();
    expect(isPhoneFeatureReleased('phone_offline_and_low_data')).toBe(false);
    expect(saved.size).toBe(0);
  });
});

describe('a home-screen or Siri shortcut while held', () => {
  async function shortcut() {
    const { default: Route } = await import('../../app/os-quick-action/[id]');
    return render(createElement(Route));
  }

  it('waits for the first release read', async () => {
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')).toBeNull();
    } finally { await unmount(); }
  });

  it('opens the app at its start and routes nowhere once the read says held', async () => {
    await refreshPhoneFeatureReleases(answer({ released: ['phone_offline_and_low_data'] }));
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')?.getAttribute('data-redirect')).toBe('/');
    } finally { await unmount(); }
  });

  it('routes to its destination once released', async () => {
    setPhoneFeatureReleasesForTests(['phone_widgets_and_shortcuts']);
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')?.getAttribute('data-redirect')).not.toBe('/');
      expect(container.querySelector('a')?.getAttribute('data-redirect')).toContain('compass');
    } finally { await unmount(); }
  });

  // #13133: a phone saved a held answer, the feature was released, and
  // the phone cold-launches from a shortcut. The saved answer must not send it
  // to the start before the read answers.
  it('waits past a restored held answer at a cold launch and routes once the read says released', async () => {
    const now = Date.now();
    restorePhoneFeatureReleases({ features: [], savedAt: now - 1000 }, now);
    let answerRead: (value: { data: unknown; error: unknown }) => void = () => undefined;
    const read = refreshPhoneFeatureReleases({ rpc: () => new Promise((resolve) => { answerRead = resolve; }) });
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')).toBeNull();
      await act(async () => { answerRead({ data: { released: ['phone_widgets_and_shortcuts'] }, error: null }); await read; });
      expect(container.querySelector('a')?.getAttribute('data-redirect')).toContain('compass');
    } finally { await unmount(); }
  });

  it('waits past a restored released answer and opens the start once the read says held', async () => {
    const now = Date.now();
    restorePhoneFeatureReleases({ features: ['phone_widgets_and_shortcuts'], savedAt: now - 1000 }, now);
    let answerRead: (value: { data: unknown; error: unknown }) => void = () => undefined;
    const read = refreshPhoneFeatureReleases({ rpc: () => new Promise((resolve) => { answerRead = resolve; }) });
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')).toBeNull();
      await act(async () => { answerRead({ data: { released: [] }, error: null }); await read; });
      expect(container.querySelector('a')?.getAttribute('data-redirect')).toBe('/');
    } finally { await unmount(); }
  });

  it('acts on the restored answer when the read fails at a cold launch', async () => {
    const now = Date.now();
    restorePhoneFeatureReleases({ features: ['phone_widgets_and_shortcuts'], savedAt: now - 1000 }, now);
    await refreshPhoneFeatureReleases({ rpc: async () => { throw new Error('offline'); } });
    const { container, unmount } = await shortcut();
    try {
      expect(container.querySelector('a')?.getAttribute('data-redirect')).toContain('compass');
    } finally { await unmount(); }
  });
});

describe('the offline guides route while held', () => {
  async function offline() {
    const { default: Route } = await import('../../app/offline');
    return render(createElement(Route));
  }

  it('shows nothing of the guides before the first read, and sends a held visit to the start', async () => {
    const pending = await offline();
    try {
      expect(pending.container.textContent).not.toContain('Saved guides and notes');
      expect(pending.container.querySelector('a')).toBeNull();
      await act(async () => { await refreshPhoneFeatureReleases(answer({ released: ['phone_widgets_and_shortcuts'] })); });
      expect(pending.container.querySelector('a')?.getAttribute('data-redirect')).toBe('/');
      expect(pending.container.textContent).not.toContain('Saved guides and notes');
    } finally { await pending.unmount(); }
  });

  it('opens the guides once released', async () => {
    setPhoneFeatureReleasesForTests(['phone_offline_and_low_data']);
    const { container, unmount } = await offline();
    try {
      expect(container.textContent).toContain('Saved guides and notes');
    } finally { await unmount(); }
  });

  it('waits past a restored held answer at a cold launch and opens the guides once the read says released (#13133)', async () => {
    const now = Date.now();
    restorePhoneFeatureReleases({ features: [], savedAt: now - 1000 }, now);
    let answerRead: (value: { data: unknown; error: unknown }) => void = () => undefined;
    const read = refreshPhoneFeatureReleases({ rpc: () => new Promise((resolve) => { answerRead = resolve; }) });
    const pending = await offline();
    try {
      expect(pending.container.querySelector('a')).toBeNull();
      expect(pending.container.textContent).not.toContain('Saved guides and notes');
      await act(async () => { answerRead({ data: { released: ['phone_offline_and_low_data'] }, error: null }); await read; });
      expect(pending.container.querySelector('a')).toBeNull();
      expect(pending.container.textContent).toContain('Saved guides and notes');
    } finally { await pending.unmount(); }
  });

  it('still opens released guides with no connection, from the saved answer once the read fails', async () => {
    const now = Date.now();
    restorePhoneFeatureReleases({ features: ['phone_offline_and_low_data'], savedAt: now - 1000 }, now);
    await refreshPhoneFeatureReleases({ rpc: async () => { throw new Error('offline'); } });
    const { container, unmount } = await offline();
    try {
      expect(container.textContent).toContain('Saved guides and notes');
    } finally { await unmount(); }
  });
});

describe('the widget scope while held', () => {
  it('has no scope while held, so the gate clears shared counts, and a scope once released', async () => {
    const { useHomeWidgetScope } = await import('../components/HomeWidgetGate');
    let scope: unknown = 'unset';
    function Probe() { scope = useHomeWidgetScope(); return null; }
    const { unmount } = await render(createElement(Probe));
    try {
      expect(scope).toBeNull();
      await act(async () => { setPhoneFeatureReleasesForTests(['phone_widgets_and_shortcuts']); });
      expect(scope).toEqual({ userID: 'member', sessionID: 'session', organizationID: 'organization', chapterID: 'chapter' });
      await act(async () => { setPhoneFeatureReleasesForTests([]); });
      expect(scope).toBeNull();
    } finally { await unmount(); }
  });
});
