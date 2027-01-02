// The shared mocks for the sign-in lifecycle screen tests, which mount the
// real AppProvider, root navigation hook, and draft holder. Only the
// server edge (lifecycleServer), the native packages and the platform
// services the provider calls are stand-ins. Import this module first.
import { vi } from 'vitest';
import type * as SupabaseModule from '../services/supabase';

(globalThis as { __DEV__?: boolean }).__DEV__ = false;

export const nav = { path: '/account', listeners: new Set<() => void>(), replaced: [] as string[] };
export const edge = { staffAvailable: true };
export const ui = { language: 'en' as 'en' | 'es' };
export const digestGate = (() => {
  let release: () => void = () => undefined;
  let wait = Promise.resolve();
  return {
    closed: false, started: 0, failing: false as boolean | number,
    close() { this.closed = true; wait = new Promise<void>((done) => { release = done; }); },
    open() { this.closed = false; release(); },
    opened: () => wait,
  };
})();

export const setPath = (path: string) => { nav.path = path; for (const listener of nav.listeners) listener(); };

vi.mock('react-native', async () => {
  const standIn = await import('./reactNativeStandIn');
  const { appState } = await import('./lifecycleServer');
  return { ...standIn, AppState: appState };
});
vi.mock('expo-router', async () => {
  const react: typeof import('react') = await import('react');
  return {
    useFocusEffect: (callback: () => void) => { react.useEffect(() => { callback(); }, [callback]); },
    useRouter: () => ({ replace: (path: string) => { nav.replaced.push(path); setPath(path); }, push: (path: string) => setPath(path) }),
    usePathname: () => react.useSyncExternalStore((listener: () => void) => { nav.listeners.add(listener); return () => { nav.listeners.delete(listener); }; }, () => nav.path),
    useNavigationContainerRef: () => ({ isReady: () => true, addListener: () => () => undefined }),
  };
});
vi.mock('expo-crypto', async () => {
  const nodeCrypto = await import('node:crypto');
  const { server } = await import('./lifecycleServer');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, CryptoEncoding: { HEX: 'hex' },
    randomUUID: () => `attempt-${++server.uuid}`,
    getRandomBytes: (count: number) => new Uint8Array(nodeCrypto.randomBytes(count)),
    // The phone digest, with a gate a test can close to hold every answer back.
    digestStringAsync: async (_algorithm: string, data: string) => {
      digestGate.started += 1;
      while (digestGate.closed) await digestGate.opened();
      if (digestGate.failing) { if (typeof digestGate.failing === 'number') digestGate.failing -= 1; throw new Error('digest unavailable'); }
      return nodeCrypto.createHash('sha256').update(data, 'utf8').digest('hex');
    },
  };
});
vi.mock('expo-secure-store', async () => {
  const { server } = await import('./lifecycleServer');
  return {
    setItemAsync: async (key: string) => { server.storage.push(`secure:${key}`); }, getItemAsync: async () => null, deleteItemAsync: async () => undefined,
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 2,
  };
});
vi.mock('@react-native-async-storage/async-storage', async () => {
  const { server } = await import('./lifecycleServer');
  return { default: { setItem: async (key: string) => { server.storage.push(`async:${key}`); }, getItem: async () => null, removeItem: async () => undefined, getAllKeys: async () => [], multiRemove: async () => undefined } };
});
// Native packages: an async no-op for anything a test does not name (the
// repository's own Proxy stub pattern, src/lib/firstScreenSpanishCoverage.test.ts).
const stub = vi.hoisted(() => (extra: Record<string, unknown> = {}) => new Proxy(extra, {
  get: (target, key) => (key in target ? target[key as string] : key === '__esModule' ? true : key === 'then' ? undefined
    : key === 'default' ? target : async () => undefined),
  has: () => true,
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo', () => stub());
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('../services/secureShareIntake', () => stub({
  ShareIntakeError: class ShareIntakeError extends Error { reauthRequired = false; },
  captureSecureShareCleanupBoundary: () => ({}), isSecureShareStagingCleanupRequired: () => false,
  subscribeSecureShareStagingCleanup: () => () => undefined,
  preparePendingSharedAttachmentUploadForSessionEstablishment: async () => undefined,
  preparePendingSharedAttachmentUploadForSessionLoss: async () => 'clean',
}));
vi.mock('../services/observability', () => stub({ captureNativeFailure: () => undefined, recordNativeEvent: () => undefined }));
vi.mock('expo-linking', () => stub());
vi.mock('expo-web-browser', () => stub());
vi.mock('expo-apple-authentication', () => stub());
vi.mock('expo-notifications', () => stub({ addPushTokenListener: () => ({ remove: () => undefined }), addNotificationReceivedListener: () => ({ remove: () => undefined }), addNotificationResponseReceivedListener: () => ({ remove: () => undefined }) }));
vi.mock('expo-local-authentication', () => stub());
vi.mock('expo-haptics', () => stub());
vi.mock('expo-device', () => stub());
vi.mock('expo-application', () => stub());
vi.mock('expo-screen-capture', () => stub());
vi.mock('posthog-react-native', () => stub());
vi.mock('@sentry/react-native', () => stub());
vi.mock('@expo/vector-icons', () => stub());
vi.mock('react-native-safe-area-context', () => stub());
vi.mock('expo-system-ui', () => stub());
vi.mock('expo-status-bar', () => stub());
vi.mock('expo-splash-screen', () => stub());
vi.mock('expo-navigation-bar', () => stub());
vi.mock('expo-audio', () => stub());
vi.mock('expo-video', () => stub());
vi.mock('expo-blur', () => stub());
vi.mock('react-native-svg', () => stub());
vi.mock('react-native-screens', () => stub());
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://fixture.invalid', supabasePublishableKey: 'fixture', portalBaseUrl: 'https://portal.fixture.invalid', storeDemo: false } }));
vi.mock('../services/supabase', async (importOriginal) => {
  const original = await importOriginal<typeof SupabaseModule>();
  const h = await import('./lifecycleServer');
  return {
    ...original,
    getSupabaseClient: () => h.client,
    sessionNeedsMfa: async () => false,
    readPersistedMobileSession: async () => h.server.session,
    clearCapturedMobileSessionLocally: async () => true,
    captureSessionWriter: () => ({ rpc: h.rpc }),
    createCapturedSessionRpcClient: () => ({ rpc: h.rpc }),
    loadDashboard: async (userID: string) => { await h.rpc('read_dashboard'); return h.member(userID); },
    loadMobileChapterMemberships: async (onSelection?: (s: unknown[]) => void, onAvailable?: (a: boolean) => void) => {
      onSelection?.([{ chapterID: 'chapter-a', organizationID: 'org-admin' }]); onAvailable?.(true); return h.memberships;
    },
    loadMobileStaffScope: async (onAvailable?: (a: boolean) => void) => {
      onAvailable?.(edge.staffAvailable);
      return { ...h.staffScope, roles: ['admin'], staffAuthorized: true };
    },
    loadConversationSummaries: async () => [],
    // The step-up: an ordinary password sign-in of the same account, which
    // supabase-js announces as SIGNED_IN with a new server session.
    signInWithEmailPassword: async (_email: string, _password: string, _platform: unknown, onAdopted?: (s: unknown) => void) => {
      const next = h.sessionFor(h.server.session!.user.id, '6f1a2b3c-0000-4000-8000-0000000000b2', 'password');
      h.server.method = 'password'; h.server.sessionID = '6f1a2b3c-0000-4000-8000-0000000000b2';
      onAdopted?.(next);
      h.emitAuth('SIGNED_IN', next);
    },
  };
});
vi.mock('../services/backendReachability', () => ({ backendReachable: async () => 'reachable' }));
vi.mock('../services/authRefreshLifecycle', () => ({ startSupabaseAuthRefreshLifecycle: () => () => undefined }));

vi.mock('../components/ui', () => import('./uiStandIn'));
vi.mock('../components/Text', () => import('./reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', async () => { const { resolveTheme } = await import('../theme/tokens'); return { useTheme: () => resolveTheme('union-ground', false) }; });
vi.mock('../state/useAppActive', () => ({ useAppActive: () => true }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text, catalogLabel: (text: string) => text, language: ui.language, locale: ui.language === 'es' ? 'es-US' : 'en-US' }) }));
vi.mock('../services/nativeRandomUUID', async () => { const { server } = await import('./lifecycleServer'); return { nativeRandomUUID: () => `request-${++server.uuid}` }; });
vi.mock('../services/myReportsExport', () => ({ MyReportsExportError: class extends Error {}, shareMyReportsCsv: async () => undefined }));
vi.mock('../lib/useBusinessWriter', async () => {
  const { useRequestGeneration } = await import('../lib/useRequestGeneration');
  const h = await import('./lifecycleServer');
  const writer = { client: async () => ({ rpc: h.rpc }) };
  return { useBusinessWriter: () => writer, useLoginID: () => '6f1a2b3c-0000-4000-8000-0000000000a1', useBusinessRequests: (_writer: unknown, scope: unknown) => useRequestGeneration(scope) };
});
// The picker: a field taking the instant the native picker would hand back.
vi.mock('../components/DateTimeField', async () => {
  const react: typeof import('react') = await import('react');
  return { DateTimeField: ({ label, value, onChange }: { label: string; value: Date | null; onChange: (value: Date) => void }) =>
    react.createElement('input', { 'aria-label': label, value: value ? value.toISOString() : '', onChange: (event: { target: { value: string } }) => onChange(new Date(event.target.value)) }) };
});
vi.mock('../components/DateField', async () => {
  const react: typeof import('react') = await import('react');
  return { DateField: ({ fallback }: { fallback: unknown }) => react.createElement(react.Fragment, null, fallback as never) };
});
