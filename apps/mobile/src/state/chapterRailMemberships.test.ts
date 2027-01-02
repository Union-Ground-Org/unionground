import { unreadDirectProviderFixture } from '../testing/unreadDirectProviderFixture';
// @vitest-environment jsdom
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, createElement as h, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import * as resume from '../services/sessionResume';
import * as identity from '../lib/accountSessionIdentity';
import * as lineage from '../lib/sessionLineage';
import * as completion from '../lib/signInCompletion';
import * as authGate from '../lib/nativeAuthGate';
import * as hats from '../lib/hatFunctions';
import * as chapterCopy from '../lib/chapterAdministrationCopy';
import { nativeCatalogLabel, nativeUiText } from '../lib/nativeUiCopy';
import * as biometric from '../lib/biometricAvailability';
import * as privacy from '../lib/appStatePrivacyCover';
import * as unavailable from '../lib/sessionUnavailableCopy';
import * as resumeDraftHolder from '../lib/resumeDraftHolder';
import * as typedTextStore from '../lib/typedTextStore';
import * as resumeDraftOwnership from '../lib/resumeDraftOwnership';
import { beginNoticeSend, readPendingNoticeSend, retirePendingNoticeSends, updateNoticeSend } from '../features/noticePendingSend';
import * as readRefusal from '../lib/readRefusal';
import * as readDeadline from '../lib/readDeadline';
import type { useApp } from './AppProvider';
import { useSessionCheckRecovery } from './useSessionCheckRecovery';
import { useSharedDemoVisit } from './useSharedDemoVisit';
import * as stewardDirectInbox from '../services/stewardDirectInbox';

const native = vi.hoisted(() => ({
  platform: 'android', currentState: 'active',
  listeners: new Set<(state: string) => void>(),
}));
vi.mock('react-native', () => ({
  Platform: { get OS() { return native.platform; } },
  AppState: {
    get currentState() { return native.currentState; },
    addEventListener: (_event: string, callback: (state: string) => void) => {
      native.listeners.add(callback);
      return { remove: () => native.listeners.delete(callback) };
    },
  },
}));
import * as reactNative from 'react-native';
import * as standIn from '../testing/reactNativeStandIn';
import { loadMobileChapterMemberships, loadMobileStaffScope } from '../services/supabase';
import { resolveTheme, minimumTouchTarget } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { overlayDim } from '../theme/elevation';

// Mount the actual provider, including its auth callback, effects and context.
// Native I/O is substituted at the CommonJS import boundary, as the existing
// provider tests substitute callback dependencies through node:vm. React and
// session ownership/revalidation are real; no backend URL can be contacted.
const backend = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => backend, processLock: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: {
  backendConfigured: true, supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'test-key',
} }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));

const source = readFileSync(resolve(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} }).outputText;
type Snapshot = ReturnType<typeof useApp>;
type ProviderModule = { AppProvider: ComponentType<PropsWithChildren>; useApp(): Snapshot };

function session(userID: string, sid = userID === 'a' ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222'): Session {
  return {
    access_token: `header.${btoa(JSON.stringify({ session_id: sid }))}.signature`,
    refresh_token: `test-refresh-${sid}`, token_type: 'bearer', expires_in: 3600,
    user: { id: userID, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01' },
  } as Session;
}

type HarnessOptions = {
  conversations?: unknown[];
  activateOfflineScope?: () => Promise<unknown>;
  refusalEpoch?: () => number;
  realStaff?: boolean;
  // Ledger 595: the real Direct inbox audience instead of the member stub.
  realAudience?: boolean;
};

function harness(options: HarnessOptions = {}) {
  const ok = vi.fn(async () => undefined);
  const stop = () => undefined;
  const reset = vi.fn();
  const server: { session: Session; available: boolean; revoked: boolean } = { session: session('a'), available: false, revoked: false };
  let authEvent: (event: string, next: Session | null) => void = () => undefined;
  const oldChecks: Array<(requiresMfa: boolean) => void> = [];
  const sessionNeedsMfa = vi.fn(() => new Promise<boolean>((resolve) => { oldChecks.push(resolve); }));
  const refreshSession = vi.fn(async () => {
    if (server.revoked) return { data: { session: null }, error: { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found' } };
    if (!server.available) throw new TypeError('Local simulated outage');
    authEvent('TOKEN_REFRESHED', server.session);
    return { data: { session: server.session }, error: null };
  });
  const getUser = vi.fn(async () => ({ data: { user: server.session.user }, error: null }));
  const client = { auth: {
    getSession: async () => ({ data: { session: null }, error: null }), refreshSession,
    getUser,
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }) },
    onAuthStateChange: (callback: typeof authEvent) => { authEvent = callback; return { data: { subscription: { unsubscribe: stop } } }; },
    startAutoRefresh: stop, stopAutoRefresh: stop,
  } };
  const loadDashboard = vi.fn(async (userID: string) => ({
    member: { id: userID, language: 'en', chapterId: `chapter-${userID}` }, conversations: options.conversations ?? [],
    notifications: [], cases: [], actionLog: [],
  }));
  const loadStaffScope = vi.fn(async (): Promise<{ organizationID: string; roles: string[]; chapterRoles: string[]; staffAuthorized: boolean }> => ({ organizationID: `org-${server.session.user.id}`, roles: [], chapterRoles: [], staffAuthorized: false }));
  const setMobileChapterPin = vi.fn(async (_writer: unknown, _chapterID: string, _pinned: boolean): Promise<void> => undefined);
  const activateOfflineScope = vi.fn(async () => undefined);
  const noIO = Object.fromEntries([
    'purgeHomeWidgets', 'suspendHomeWidgets', 'activateOfflineScope', 'purgeOfflineAvailability', 'suspendOfflineAvailability',
    'requestOfflineSignOutCleanup', 'retryPendingOfflineSignOutCleanup', 'refreshLowDataSignals',
    'purgeAttachmentCache', 'purgeAttachmentCacheForSessionLoss', 'purgeAttachmentCacheForSignOut',
    'saveBiometricLockPreference', 'preparePendingSharedAttachmentUploadForSessionEstablishment',
    'preparePendingSharedAttachmentUploadForSessionLoss', 'discardAllPendingSharedAttachments',
    'retryPendingSharedAttachmentCleanup', 'purgeQuickCaptureForUser', 'setNativeAnalyticsMember', 'openBlockedPeople',
    'syncNativePushRegistration', 'clearLocalNotificationPreference',
    'clearNativePushPreferenceForSignOut', 'recordLifecycleEvent',
  ].map(name => [name, ok]));
  noIO.activateOfflineScope = activateOfflineScope;
  const audiences = vi.fn(async (): Promise<unknown[]> => []);
  const modules: Record<string, object> = {
    '../../../../src/lib/noticeAudience.js': { loadNoticeAudiences: audiences },
    '../features/useUnreadDirectConversations': unreadDirectProviderFixture,
    react: React, 'react-native': reactNative,
    'expo-crypto': { randomUUID: () => 'test-id' },
    'expo-secure-store': { getItemAsync: async () => null, setItemAsync: ok },
    '../services/sessionResume': resume,
    '../lib/accountSessionIdentity': identity,
    '../lib/sessionLineage': lineage,
    '../lib/signInCompletion': { ...completion, signInCompletion: completion.createSignInCompletion(), resumeRefreshProvenance: completion.createResumeRefreshProvenance() },
    '../lib/nativeAuthGate': authGate,
    '../lib/hatFunctions': hats,
    '../lib/biometricAvailability': biometric,
    '../lib/appStatePrivacyCover': privacy,
    '../lib/sessionUnavailableCopy': unavailable,
    '../lib/resumeDraftHolder': resumeDraftHolder,
    '../lib/typedTextStore': typedTextStore,
    '../lib/resumeDraftOwnership': resumeDraftOwnership,
    '../lib/readRefusal': readRefusal,
    '../lib/readDeadline': readDeadline,
    '../lib/config': { mobileConfig: { supabaseUrl: '', previewEnabled: false } },
    '../services/backendReachability': { backendReachable: async () => true },
    '../state/useLowData': { useLowData: () => ({ mode: 'off', signals: { connected: true } }) },
    './useLowData': { useLowData: () => ({ mode: 'off', signals: { connected: true } }) },
    './useSessionCheckRecovery': { useSessionCheckRecovery },
    './useSharedDemoVisit': { useSharedDemoVisit },
    '../lib/lowDataPolicy': { pollIntervalMsFor: () => 120_000 },
    '../services/lowData': { ...noIO, startLowDataMonitoring: () => stop },
    '../services/authRefreshLifecycle': { startSupabaseAuthRefreshLifecycle: () => stop },
    '../services/accountLocalTeardown': { createAccountLocalTeardown: () => ({ retry: async () => true, request: async () => true }) },
    '../services/secureShareIntake': {
      ...noIO, ShareIntakeError: class extends Error {}, captureSecureShareCleanupBoundary: () => ({}),
      isSecureShareStagingCleanupRequired: () => false, subscribeSecureShareStagingCleanup: () => stop,
    },
    '../services/biometrics': { ...noIO, readBiometricLockPreference: async () => false, biometricsAvailable: async () => false },
    '../services/notifications': { ...noIO, startNativePushTokenRotationListener: () => ({ remove: stop }) },
    '../services/supabase': {
      captureSessionWriter: (session: Session | null) => stubSessionWriter(() => client, session?.user.id),
      getSupabaseClient: () => client, sessionNeedsMfa, loadDashboard,
      loadMobileChapterMemberships,
      loadMobileStaffScope: options.realStaff ? loadMobileStaffScope : loadStaffScope,
      setMobileChapterPin, switchMobileChapter: ok,
      loadMobileDuesContext: async () => null, readPersistedMobileSession: async () => server.session,
      clearCapturedMobileSessionLocally: async () => true,
    },
    '../lib/duesNavigation': { loadMobileOrganizationRunsDues: async () => false, loadMobileOrganizationDuesStanding: async () => ({ runsDues: false, nextDueOn: null }) },
    '../services/sampleSession': { isLiveSampleBackend: () => false, sampleHatForSession: () => null },
    '../lib/storeDemo': { isStoreDemo: () => false, endStoreDemo: async () => undefined },
    '../lib/conversationUnread': { conversationUnreadStore: { reset, publish: reset, conversations: () => [] },
      createConversationUnreadPoller: () => ({ start: stop, stop, invalidate: stop, dispose: stop, setPolicy: stop }) },
    '../lib/foregroundSessionRevocationWatch': { createForegroundSessionRevocationWatch: () => ({ start: stop, stop }) },
    '../services/stewardDirectInbox': options.realAudience ? stewardDirectInbox
      : { nativeDirectAudience: () => 'member', setNativeDirectAudience: () => false, replaceDirectRows: (rows: unknown) => rows, stewardDirectRefusalEpoch: () => options.refusalEpoch?.() ?? 0 },
    ...(options.activateOfflineScope ? { '../services/offlineAvailability': { ...noIO, activateOfflineScope: options.activateOfflineScope } } : {}),
    '../data/liveChannels': { liveChannelStore: { resetForSession: reset, bindOpenChapter: () => () => undefined, openChapterPublished: () => undefined } },
    '../services/haptics': { haptics: { select: ok, success: ok, warning: ok } },
    '../lib/noBackendMode': { noBackendMode: () => 'signedOut' },
  };
  const exports: Record<string, unknown> = {};
  runInNewContext(compiled, {
    exports, React, setTimeout, clearTimeout, setInterval, clearInterval, Date, console,
    require: (path: string) => new Proxy(modules[path] ?? noIO, {
      get: (target, key) => {
        if (key in target) return Reflect.get(target, key);
        if (key === '__esModule') return false;
        return () => { throw new Error(`Unmodelled native I/O: ${path}.${String(key)}`); };
      },
    }),
  });
  const provider = exports as ProviderModule;
  const railExports: Record<string, unknown> = {};
  const railSource = readFileSync(resolve(process.cwd(), 'src/components/ChapterRail.tsx'), 'utf8');
  const railModules: Record<string, object> = {
    react: React, 'react-native': standIn,
    './ReasonedPressable': { ReasonedPressable: standIn.Pressable },
    './AdaptiveModal': { Modal: standIn.Modal },
    // What the rail says when the list cannot be read: chapterListSecondStep.screen.test.tsx.
    './ChapterListNotice': { ChapterListNotice: () => null },
    './Text': { Text: standIn.Text, TextInput: standIn.TextInput },
    '../theme/typeface': { typeface },
    '@expo/vector-icons': { Ionicons: () => null },
    'expo-router': { useRouter: () => ({ push: stop }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../data/demoChannels': { channelStore: { subscribe: () => stop, getVersion: () => 0, channels: () => [] } },
    '../lib/chapterIdentity': { NO_CHAPTER_SUBTITLE: 'No campaign' },
    '../lib/reduceMotion': { useReduceMotion: () => true },
    // No unsent words wait here; the question before a switch has its own suite (chapterRailClose.test.ts).
    '../lib/leftWords': { unsentWordsWait: () => false, unconfirmedMessagesWait: () => false },
    '../services/haptics': { haptics: { select: ok } },
    '../state/AppProvider': provider,
    '../lib/useNativeUi': { useNativeUi: () => {
      const { memberLanguage, dashboard } = provider.useApp();
      const language = (memberLanguage ?? dashboard?.member.language) === 'es' ? 'es' : 'en';
      return { t: nativeUiText(language), catalogLabel: (label: string) => nativeCatalogLabel(language, label) };
    } },
    // #14689: the rail names each role through the role switcher's names.
    '../lib/chapterAdministrationCopy': chapterCopy,
    '../lib/hatFunctions': hats,
    '../theme/ThemeProvider': { useTheme: () => resolveTheme() },
    '../theme/tokens': { minimumTouchTarget },
    // #13570: the rail's dim is the shared overlay token.
    '../theme/elevation': { overlayDim },
    './SwipeDownKeyboardDismiss': { SwipeDownKeyboardDismiss: ({ children }: PropsWithChildren) => children },
  };
  runInNewContext(ts.transpileModule(railSource, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } }).outputText, {
    exports: railExports, React,
    require: (path: string) => { if (!(path in railModules)) throw new Error(`Unmodelled rail import: ${path}`); return railModules[path]; },
  });
  const { ChapterRail } = railExports as { ChapterRail: ComponentType<{ open: boolean; onClose: () => void }> };
  let snapshot: Snapshot;
  function Probe() {
    snapshot = provider.useApp();
    const key = resumeDraftHolder.useResumeDraftKey(snapshot, 'notice', 'chapter-notices');
    const held = resumeDraftHolder.useResumeDraft(key, true);
    return h('output', null, `${snapshot.mode}:${snapshot.privacyCovered}:${snapshot.dashboard?.member.id ?? 'empty'}`,
      held && h('section', null, held.value.body,
        h('button', { onClick: () => resumeDraftHolder.writeResumeDraft(key, { ...held.value, body: 'Continued work' }) }, 'Continue held draft'),
        h('button', { onClick: () => resumeDraftHolder.retireResumeDraft(key) }, 'Discard held draft')));
  }
  return { provider, Probe, ChapterRail, server, refreshSession, getUser, loadDashboard, loadStaffScope, setMobileChapterPin, activateOfflineScope, sessionNeedsMfa, reset, audiences,
    snapshot: () => snapshot!, authEvent: (event: string, next: Session | null) => authEvent(event, next),
    finishOldCheck: () => oldChecks[0]!(false),
  };
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  backend.rpc.mockReset();
  backend.rpc.mockImplementation(async (name: string) => {
    if (name === 'get_my_mobile_staff_scope') return { data: { organizationId: 'org-a', roles: [], chapterRoles: [], staffAuthorized: false }, error: null };
    if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
    // Network latency bounds a broken read loop so a failing test can finish.
    await new Promise(resolve => setTimeout(resolve, 10));
    return { data: [{ chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] }], error: null };
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.listeners.clear(); native.currentState = 'active';
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); retirePendingNoticeSends('a'); container.remove(); vi.useRealTimers(); });

it('keeps the campaign offices beside the staff roles, and grants no desk with them', async () => {
  backend.rpc.mockResolvedValueOnce({ data: [
    { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, roles: ['roster', 'secretary', 'steward'], chapterRoles: ['roster', 'secretary', 'steward'] },
    { chapterId: 'chapter-b', organizationId: 'org-a', name: 'Campaign B', joinedAt: '2026-01-01', selected: false, roles: [], chapterRoles: [] },
  ], error: null });
  const [first, second] = await loadMobileChapterMemberships();
  expect(first).toMatchObject({ roles: ['steward'], chapterRoles: ['steward'], offices: ['secretary'] });
  expect(second).not.toHaveProperty('offices');
});

describe('real campaign rail on the real app provider', () => {
  async function confirmedCoordinator() {
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    f.loadStaffScope.mockResolvedValue({ organizationID: 'org-a', roles: [], chapterRoles: ['coordinator'], staffAuthorized: true });
    f.loadDashboard.mockImplementation(async () => ({
      member: { id: 'a', language: 'en', chapterId: 'chapter-a', chapterID: 'chapter-a' },
      conversations: [], notifications: [], cases: [], actionLog: [],
    }));
    f.audiences.mockResolvedValueOnce([{}]);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().coordinatorNotices).toBe(true);
    return f;
  }

  async function refreshCoordinator(f: ReturnType<typeof harness>) {
    let refresh!: Promise<void>;
    await act(async () => { refresh = f.snapshot().refresh(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); await refresh; });
  }

  it.each(['offline', 'confirmed', 'refused'])(
    'orders overlapping campaign lead lookups when the newer result is %s', async outcome => {
      const f = await confirmedCoordinator();
      let resolve!: (choices: unknown[]) => void;
      let reject!: (error: unknown) => void;
      f.audiences.mockReturnValueOnce(new Promise((yes, no) => { resolve = yes; reject = no; }));
      await refreshCoordinator(f);
      if (outcome === 'offline') f.audiences.mockRejectedValueOnce(new TypeError('offline'));
      else f.audiences.mockResolvedValueOnce(outcome === 'confirmed' ? [{}] : []);
      await refreshCoordinator(f);
      expect(f.audiences).toHaveBeenCalledTimes(3);
      expect(f.snapshot().coordinatorNotices).toBe(outcome !== 'refused');
      await act(async () => {
        if (outcome === 'refused') resolve([{}]);
        else reject({ status: 403 });
      });
      expect(f.snapshot().coordinatorNotices).toBe(outcome === 'confirmed');
    });

  it('clears an empty campaign lead audience during refresh and accepts a later confirmation', async () => {
    const f = await confirmedCoordinator();
    let finish!: (choices: unknown[]) => void;
    f.audiences.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([{}]);
    await refreshCoordinator(f);
    let refresh!: Promise<void>;
    await act(async () => { refresh = f.snapshot().refresh(); });
    await act(async () => { finish([]); });
    expect(f.snapshot().refreshing).toBe(true);
    expect(f.snapshot().coordinatorNotices).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); await refresh; });
    expect(f.snapshot().coordinatorNotices).toBe(true);
  });

  it('ignores an old campaign lead confirmation after losing and regaining the same role', async () => {
    const f = await confirmedCoordinator();
    let finish!: (choices: unknown[]) => void;
    f.audiences.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockRejectedValueOnce(new TypeError('offline'));
    await refreshCoordinator(f);
    f.loadStaffScope.mockResolvedValueOnce({ organizationID: 'org-a', roles: [], chapterRoles: [], staffAuthorized: false });
    await refreshCoordinator(f);
    expect(f.snapshot().coordinatorNotices).toBe(false);
    await refreshCoordinator(f);
    expect(f.audiences).toHaveBeenCalledTimes(3);
    await act(async () => { finish([{}]); });
    expect(f.snapshot().coordinatorNotices).toBe(false);
  });

  it.each(['android', 'ios'].flatMap(platform => ['empty', 'refused', 'role lost'].map(outcome => ({ platform, outcome }))))(
    'keeps a confirmed campaign lead shortcut across a transient refresh, then clears it ($outcome on $platform)', async ({ platform, outcome }) => {
    native.platform = platform;
    const f = await confirmedCoordinator();
    f.audiences.mockRejectedValueOnce(new TypeError('offline'));
    let refresh!: Promise<void>;
    await act(async () => { refresh = f.snapshot().refresh(); });
    expect(f.snapshot().refreshing).toBe(true);
    expect(f.snapshot().coordinatorNotices).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); await refresh; });
    expect(f.audiences).toHaveBeenCalledTimes(2);
    expect(f.snapshot().coordinatorNotices).toBe(true);
    if (outcome === 'refused') f.audiences.mockRejectedValueOnce({ status: 403 });
    if (outcome === 'role lost') {
      f.loadStaffScope.mockResolvedValue({ organizationID: 'org-a', roles: [], chapterRoles: [], staffAuthorized: false });
      f.audiences.mockResolvedValueOnce([{}]);
    }
    await refreshCoordinator(f);
    expect(f.audiences).toHaveBeenCalledTimes(outcome === 'role lost' ? 2 : 3);
    expect(f.snapshot().coordinatorNotices).toBe(false);
  });

  it.each(['android', 'ios'])('9258S G1: consumes confirmed departure before a failed staff read and a pending dashboard join on %s', async platform => {
    native.platform = platform;
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().mode).toBe('authenticated');
    const originalDashboard = { member: { id: 'a', language: 'en', chapterId: 'chapter-a' }, conversations: [], notifications: [], cases: [], actionLog: [] };
    const held = beginNoticeSend('a|chapter-a', { title: 'Held before refresh', body: 'Body', locale: 'en', postingRole: 'admin', organizationID: 'org-a' },
      { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' },
      { title: 'Held before refresh', body: 'Body', locale: 'en', operationKey: 'original-key' },
      { userID: 'a', isCurrent: f.snapshot().captureAccountSessionGuard('a') })!;
    updateNoticeSend(held, { busy: false });
    expect(readPendingNoticeSend('a|chapter-a')?.attempt?.operationKey).toBe('original-key');
    let finishDashboard!: (value: typeof originalDashboard) => void;
    f.loadDashboard.mockImplementationOnce(() => new Promise(resolve => { finishDashboard = resolve; }));
    f.loadStaffScope.mockRejectedValueOnce(new TypeError('Staff read unavailable'));
    backend.rpc.mockResolvedValueOnce({ data: [{ chapterId: 'chapter-b', organizationId: 'org-b', name: 'Campaign B', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] }], error: null });
    let refresh!: Promise<void>;
    await act(async () => { refresh = f.snapshot().refresh(); await vi.advanceTimersByTimeAsync(20); });
    expect(f.loadStaffScope).toHaveBeenCalledTimes(2);
    expect(f.snapshot().refreshing).toBe(true);
    // No successful join or render-time memberships projection can explain
    // this removal: the real provider must consume the membership reply now.
    expect(readPendingNoticeSend('a|chapter-a')).toBeNull();
    await act(async () => { finishDashboard(originalDashboard); await refresh; });
    expect(readPendingNoticeSend('a|chapter-a')).toBeNull();
  });
  for (const source of ['full', 'rail', 'pin', 'switch', 'staff']) {
    for (const malformed of [null, {}, 'invalid', [null]]) {
      it.each(['android', 'ios'].flatMap(platform => [false, true].map(late => ({ platform, late }))))('actual authorization outcome matrix: ' + source + ' rejects malformed ' + JSON.stringify(malformed) + ' on $platform (late=$late)', async ({ platform, late }) => {
        native.platform = platform;
        const f = harness({ realStaff: true }); f.sessionNeedsMfa.mockResolvedValue(false);
        await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
        await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
        const key = resumeDraftHolder.resumeDraftKey(f.snapshot(), 'notice', 'chapter-notices');
        const work: resumeDraftHolder.NoticeResumeDraft = { title: 'Real adapter', body: 'Keep protected', locale: 'en', audienceValue: 'chapter', warning: null, attempt: null };
        const ticket = resumeDraftHolder.writeResumeDraft(key, work)!;
        const original = backend.rpc.getMockImplementation()!;
        const target = source === 'staff' ? 'get_my_mobile_staff_scope' : 'get_my_chapter_memberships';
        let release!: (reply: { data: unknown; error: null }) => void;
        let intercepted = false;
        backend.rpc.mockImplementation((name: string) => {
          if (name !== target || intercepted) return original(name);
          intercepted = true;
          return new Promise(done => { release = done; });
        });
        let pending!: Promise<unknown>;
        await act(async () => {
          pending = (source === 'rail' ? f.snapshot().refreshChapterMemberships()
            : source === 'pin' ? f.snapshot().setChapterPinned('chapter-a', true)
              : source === 'switch' ? f.snapshot().switchChapter('chapter-a') : f.snapshot().refresh()).catch((error: unknown) => error);
          await vi.advanceTimersByTimeAsync(20);
        });
        if (late) {
          await act(async () => { await vi.advanceTimersByTimeAsync(readDeadline.READ_DEADLINE_MS); await pending; });
          // #9358: a deadline conceals and keeps, exactly like a failed read.
          expect(resumeDraftHolder.readResumeDraft(key)).toBeNull();
          expect(resumeDraftHolder.resumeDraftIsCurrent(ticket)).toBe(true);
        }
        await act(async () => { release({ data: malformed, error: null }); await pending; await vi.advanceTimersByTimeAsync(0); });
        expect(resumeDraftHolder.readResumeDraft(key)).toBeNull();
        expect(resumeDraftHolder.resumeDraftIsCurrent(ticket)).toBe(true);
        expect(resumeDraftHolder.writeResumeDraft(key, work)).toBeNull();
      });
    }
  }
  it.each(['android', 'ios'])('keeps held work concealed after a stalled rail opening until the next confirmed full answer on %s', async platform => {
    native.platform = platform;
    standIn.setPlatform(platform as 'android' | 'ios');
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    const show = (open: boolean) => h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open, onClose: () => undefined }));
    await act(async () => root.render(show(false)));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    const key = resumeDraftHolder.resumeDraftKey(f.snapshot(), 'notice', 'chapter-notices');
    await act(async () => { resumeDraftHolder.writeResumeDraft(key, {
      title: 'Held draft', body: 'My protected work', locale: 'en', audienceValue: 'chapter', warning: null,
      attempt: { title: 'Held draft', body: 'My protected work', locale: 'en', operationKey: 'unknown-send' },
    }); });
    expect(container.textContent).toContain('My protected work');
    let release!: (answer: unknown) => void;
    backend.rpc.mockImplementationOnce(() => new Promise(done => { release = done; }));
    await act(async () => root.render(show(true)));
    expect(container.textContent).not.toContain('My protected work');
    expect([...container.querySelectorAll('button')].some(button => button.textContent === 'Discard held draft')).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(readDeadline.READ_DEADLINE_MS); });
    // #9358: the rail read ends at its deadline and restores nothing; the held
    // draft and its actions stay concealed, and the draft is kept.
    expect(container.textContent).not.toContain('My protected work');
    expect([...container.querySelectorAll('button')].some(button => button.textContent === 'Discard held draft')).toBe(false);
    expect(resumeDraftHolder.readResumeDraft(key)).toBeNull();
    await act(async () => { release({ data: [{ chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true }], error: null }); await vi.advanceTimersByTimeAsync(0); });
    // The expired read's late answer publishes nothing.
    expect(f.snapshot().organizationID).toBe('org-a');
    expect(f.snapshot().confirmedMembershipScope).toEqual([{ chapterID: 'chapter-a', organizationID: 'org-a' }]);
    expect(container.textContent).not.toContain('My protected work');
    // The next confirmed full answer brings the work and its actions back.
    await act(async () => { void f.snapshot().refresh(); await vi.advanceTimersByTimeAsync(20); });
    expect(container.textContent).toContain('My protected work');
    await act(async () => { [...container.querySelectorAll('button')].find(button => button.textContent === 'Continue held draft')!.click(); });
    expect(container.textContent).toContain('Continued work');
    await act(async () => { [...container.querySelectorAll('button')].find(button => button.textContent === 'Discard held draft')!.click(); });
    expect(resumeDraftHolder.readResumeDraft(key)).toBeNull();
  });
  // #9361 read R-9361R section 5: a CONFIRMED rail or pin membership answer
  // that arrives after the read deadline still retires the held notice sends
  // of a departed chapter, and keeps them when the chapter is still joined.
  for (const source of ['rail', 'pin']) {
    it.each(['android', 'ios'].flatMap(platform => [true, false].map(departed => ({ platform, departed }))))(`retires a held notice on a late confirmed ${source} answer only after departure on $platform (departed=$departed)`, async ({ platform, departed }) => {
      native.platform = platform;
      const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
      await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
      await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
      expect(f.snapshot().mode).toBe('authenticated');
      const held = beginNoticeSend('a|chapter-a', { title: 'Held before departure', body: 'Body', locale: 'en', postingRole: 'admin', organizationID: 'org-a' },
        { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' },
        { title: 'Held before departure', body: 'Body', locale: 'en', operationKey: 'original-key' },
        { userID: 'a', isCurrent: f.snapshot().captureAccountSessionGuard('a') })!;
      updateNoticeSend(held, { busy: false });
      let release!: (answer: unknown) => void;
      backend.rpc.mockImplementationOnce(() => new Promise(done => { release = done; }));
      let pending!: Promise<unknown>;
      await act(async () => {
        pending = (source === 'rail' ? f.snapshot().refreshChapterMemberships() : f.snapshot().setChapterPinned('chapter-a', true)).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(20);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(readDeadline.READ_DEADLINE_MS); await pending; });
      expect(readPendingNoticeSend('a|chapter-a')?.attempt?.operationKey).toBe('original-key');
      const row = departed
        ? { chapterId: 'chapter-b', organizationId: 'org-b', name: 'Campaign B', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] }
        : { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] };
      await act(async () => { release({ data: [row], error: null }); await vi.advanceTimersByTimeAsync(0); });
      if (departed) expect(readPendingNoticeSend('a|chapter-a')).toBeNull();
      else expect(readPendingNoticeSend('a|chapter-a')?.attempt?.operationKey).toBe('original-key');
    });
  }
  it.each(['android', 'ios'])('does not read while signed out, and refreshes after authenticating with the rail open on %s', async platform => {
    native.platform = platform;
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open: true, onClose: () => undefined }))));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(f.snapshot().mode).toBe('signedOut');
    expect(backend.rpc).not.toHaveBeenCalled();
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().mode).toBe('authenticated');
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(backend.rpc).toHaveBeenCalledTimes(2); // Bootstrap and opening.
    expect(container.textContent).toContain('Campaign A');
  });

  // #14689 area 1: the Your chapters sheet named each role by its raw key
  // ("Coordinator", "Vp"), in English even in Spanish.
  const roleLines: Array<{ language: 'en' | 'es'; line: string }> = [
    { language: 'en', line: 'Campaign lead · Campaign chair' },
    { language: 'es', line: 'Líder de campaña · Presidencia de campaña' },
  ];
  it.each(roleLines)('names each campaign role by its display name in $language', async ({ language, line }) => {
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    f.loadDashboard.mockImplementation(async (userID: string) => ({
      member: { id: userID, language, chapterId: `chapter-${userID}` }, conversations: [], notifications: [], cases: [], actionLog: [],
    }));
    backend.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_my_mobile_staff_scope') return { data: { organizationId: 'org-a', roles: [], chapterRoles: [], staffAuthorized: false }, error: null };
      await new Promise(resolve => setTimeout(resolve, 10));
      return { data: [{ chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: ['coordinator', 'vp'] }], error: null };
    });
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open: true, onClose: () => undefined }))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(100); });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(container.textContent).toContain(line);
    expect(container.textContent).not.toMatch(/\bVp\b|\bvp\b|coordinator · vp/);
  });

  it.each(['android', 'ios'])('contains a failed opening read and retries on reopening on %s', async platform => {
    native.platform = platform;
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    const show = (open: boolean) => h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open, onClose: () => undefined }));
    await act(async () => root.render(show(false)));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    backend.rpc.mockRejectedValueOnce(new Error('Simulated read failure'));
    await act(async () => root.render(show(true)));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(backend.rpc).toHaveBeenCalledTimes(2);
    await act(async () => root.render(show(false)));
    await act(async () => root.render(show(true)));
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(backend.rpc).toHaveBeenCalledTimes(3);
    expect(container.textContent).toContain('Campaign A');
  });

  it.each(['android', 'ios'])('reads once per opening and settles while open on %s', async platform => {
    native.platform = platform;
    standIn.setPlatform(platform as 'android' | 'ios');
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    const show = (open: boolean) => h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open, onClose: () => undefined }));
    await act(async () => root.render(show(false)));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(backend.rpc).toHaveBeenCalledTimes(1); // Dashboard bootstrap.
    await act(async () => root.render(show(true)));
    // Flush each response in its own act: the provider's new array is
    // committed before the next response. This exposes callback/effect loops.
    for (let i = 0; i < 20; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    }
    console.info(`${platform}: get_my_chapter_memberships calls after opening = ${backend.rpc.mock.calls.length - 1}`);
    expect(container.textContent).toContain('Campaign A');
    expect(backend.rpc).toHaveBeenCalledTimes(2);
    await act(async () => root.render(show(false)));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(backend.rpc).toHaveBeenCalledTimes(2);
    await act(async () => root.render(show(true)));
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(backend.rpc).toHaveBeenCalledTimes(3);
  });
});

// Ledger 595: a steward-only account whose selected chapter is replaced (found
// by a pin, a rail read or a switch) reloads once, under the steward inbox,
// instead of the audience effect starting a member reload and then another
// steward reload when the cleared staff scope comes back. A role really
// revoked in the new chapter reloads once more, as a member, after the scope
// that says so is published. Ledger 1191: a reload that fails, or whose staff
// read is unavailable, ends the hold and drops the inbox to member without
// starting another read.
const stewardReplacementCases: Array<[string, string]> = ['pin', 'rail', 'switch'].flatMap((source) => ['kept', 'failed', 'unavailable', 'revoked'].map((outcome): [string, string] => [source, outcome]));
describe('a steward-only campaign replacement on the real app provider', () => {
  it.each(stewardReplacementCases)('after a %s finds a new campaign and the committee member role is %s, reloads under the right inbox', async (source, outcome) => {
    native.platform = 'ios';
    stewardDirectInbox.setNativeDirectAudience('member');
    const f = harness({ realAudience: true }); f.sessionNeedsMfa.mockResolvedValue(false);
    f.loadStaffScope.mockResolvedValue({ organizationID: 'org-a', roles: [], chapterRoles: ['steward'], staffAuthorized: true });
    const audiences: string[] = [];
    let failNext = false;
    const dashboard = f.loadDashboard.getMockImplementation()!;
    f.loadDashboard.mockImplementation(async (userID: string) => {
      audiences.push(stewardDirectInbox.currentNativeDirectAudience());
      if (failNext) { failNext = false; throw new Error('Dashboard unavailable.'); }
      return dashboard(userID);
    });
    let selected = 'chapter-a';
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      await new Promise(resolve => setTimeout(resolve, 10));
      return { data: ['chapter-a', 'chapter-b'].map((chapterId) => ({ chapterId, organizationId: 'org-a', name: chapterId, joinedAt: '2026-01-01', selected: chapterId === selected, pinned: false, roles: [] })), error: null };
    });
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(stewardDirectInbox.currentNativeDirectAudience()).toBe('steward');
    const before = f.loadDashboard.mock.calls.length;
    audiences.length = 0;
    selected = 'chapter-b';
    failNext = outcome === 'failed';
    if (outcome === 'unavailable') f.loadStaffScope.mockRejectedValue(new TypeError('Staff read unavailable'));
    if (outcome === 'revoked') f.loadStaffScope.mockResolvedValue({ organizationID: 'org-a', roles: [], chapterRoles: [], staffAuthorized: false });
    // Each step is its own act, so React renders while the reload is still
    // in flight, as on a phone (one act would batch the cleared scope away).
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = (source === 'pin' ? f.snapshot().setChapterPinned('chapter-a', true)
        : source === 'rail' ? f.snapshot().refreshChapterMemberships() : f.snapshot().switchChapter('chapter-b')).catch((error: unknown) => error);
    });
    for (let i = 0; i < 20; i++) await act(async () => { await vi.advanceTimersByTimeAsync(5); });
    await act(async () => { await pending; });
    for (let i = 0; i < 10; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    const expected = outcome === 'revoked' ? ['steward', 'member'] : ['steward'];
    expect(f.loadDashboard.mock.calls.length - before).toBe(expected.length);
    expect(audiences).toEqual(expected);
    expect(stewardDirectInbox.currentNativeDirectAudience()).toBe(outcome === 'kept' ? 'steward' : 'member');
    if (outcome !== 'failed') expect(f.snapshot().dashboard).not.toBeNull();
    // A failed reload keeps its own message: no later read clears it.
    if (outcome === 'failed') expect(f.snapshot().error).not.toBeNull();
  });
});

// Ledger 620: a full refresh's membership answer that is older than a rail
// answer which already settled neither retires held notice sends nor replaces
// the rail's list, so a chapter left and rejoined within one full read keeps
// its held send.
describe('an older full membership answer on the real app provider', () => {
  it.each(['android', 'ios'])('keeps a held notice send and the newer campaign list after a newer rail answer on %s', async (platform) => {
    native.platform = platform;
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    const held = beginNoticeSend('a|chapter-a', { title: 'Held', body: 'Body', locale: 'en', postingRole: 'admin', organizationID: 'org-a' },
      { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' },
      { title: 'Held', body: 'Body', locale: 'en', operationKey: 'held-key' },
      { userID: 'a', isCurrent: f.snapshot().captureAccountSessionGuard('a') })!;
    updateNoticeSend(held, { busy: false });
    const chapterA = { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] };
    const chapterB = { ...chapterA, chapterId: 'chapter-b', name: 'Campaign B', selected: false };
    let releaseFull!: (reply: { data: unknown; error: null }) => void;
    let intercepted = false;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      if (intercepted) return { data: [chapterA, chapterB], error: null };
      intercepted = true;
      return new Promise(done => { releaseFull = done; });
    });
    let refresh!: Promise<unknown>;
    await act(async () => { refresh = f.snapshot().refresh().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(5); });
    // The rail reads again and finds the person still in chapter A.
    await act(async () => { await f.snapshot().refreshChapterMemberships().catch(() => undefined); await vi.advanceTimersByTimeAsync(20); });
    expect(readPendingNoticeSend('a|chapter-a')?.attempt?.operationKey).toBe('held-key');
    // The full read's older answer, from while chapter A was briefly left.
    await act(async () => { releaseFull({ data: [{ ...chapterB, selected: true }], error: null }); await vi.advanceTimersByTimeAsync(20); await refresh; });
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(readPendingNoticeSend('a|chapter-a')?.attempt?.operationKey).toBe('held-key');
    expect(f.snapshot().chapterMemberships.map((chapter) => chapter.chapterID)).toContain('chapter-a');
  });

  it('still shows the full read\'s list when a newer rail read fails without publishing one', async () => {
    native.platform = 'ios';
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    const chapterA = { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] };
    const chapterC = { ...chapterA, chapterId: 'chapter-c', name: 'Campaign C', selected: false };
    let releaseFull!: (reply: { data: unknown; error: null }) => void;
    let calls = 0;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      calls += 1;
      if (calls === 1) return new Promise(done => { releaseFull = done; });
      return { data: null, error: { code: '', message: 'Internal server error' }, status: 500 };
    });
    let refresh!: Promise<unknown>;
    await act(async () => { refresh = f.snapshot().refresh().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(5); });
    // The rail's newer read fails transiently: it shows no list and does not block the full read.
    await act(async () => { await f.snapshot().refreshChapterMemberships().catch(() => undefined); await vi.advanceTimersByTimeAsync(20); });
    await act(async () => { releaseFull({ data: [chapterA, chapterC], error: null }); await vi.advanceTimersByTimeAsync(20); await refresh; });
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(calls).toBe(2);
    expect(f.snapshot().chapterMemberships.map((chapter) => chapter.chapterID)).toContain('chapter-c');
  });

  // #14481: a confirmed 42501 refusal on a newer rail read clears protected
  // state and hands off to session revalidation, so an older full read cannot
  // republish stale chapter rows over the refusal.
  it('clears protected state and ignores an older full read when a newer rail read returns 42501', async () => {
    native.platform = 'ios';
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    const chapterA = { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] };
    const chapterC = { ...chapterA, chapterId: 'chapter-c', name: 'Campaign C', selected: false };
    let releaseFull!: (reply: { data: unknown; error: null }) => void;
    let calls = 0;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      calls += 1;
      if (calls === 1) return new Promise(done => { releaseFull = done; });
      return { data: null, error: { code: '42501', message: 'member session required' }, status: 403 };
    });
    let refresh!: Promise<unknown>;
    await act(async () => { refresh = f.snapshot().refresh().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(5); });
    await act(async () => { await f.snapshot().refreshChapterMemberships().catch(() => undefined); await vi.advanceTimersByTimeAsync(20); });
    await act(async () => { releaseFull({ data: [chapterA, chapterC], error: null }); await vi.advanceTimersByTimeAsync(20); await refresh; });
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().mode).toBe('mfaRequired');
    expect(f.snapshot().assuranceUnavailable).toBe(true);
    expect(f.snapshot().chapterMemberships).toEqual([]);
    expect(f.snapshot().dashboard).toBeNull();
  });

  // Ledger 1195: the server's selected chapter changed during the full read
  // and a newer rail answer already shows another chapter as selected. The
  // full read publishes nothing and reads once more, so the dashboard and
  // staff scope match the chapter the list shows.
  it('reads once more instead of publishing a dashboard for another campaign than the shown list selects', async () => {
    native.platform = 'ios';
    const f = harness(); f.sessionNeedsMfa.mockResolvedValue(false);
    const chapterA = { chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] };
    const chapterB = { ...chapterA, chapterId: 'chapter-b', name: 'Campaign B', selected: false };
    let releaseFull: ((reply: { data: unknown; error: null }) => void) | null = null;
    let interceptNext = false;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      if (interceptNext) { interceptNext = false; return new Promise(done => { releaseFull = done; }); }
      return { data: [chapterA, chapterB], error: null };
    });
    await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe))));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().chapterMemberships.find((chapter) => chapter.selected)?.chapterID).toBe('chapter-a');
    // Each dashboard read reports the chapter the server had selected for it.
    const dashboard = f.loadDashboard.getMockImplementation()!;
    let readChapters: string[] = [];
    f.loadDashboard.mockImplementation(async (userID: string) => {
      const chapterId = readChapters.shift() ?? 'chapter-a';
      const loaded = await dashboard(userID);
      return { ...loaded, member: { ...loaded.member, chapterId } };
    });
    const before = f.loadDashboard.mock.calls.length;
    readChapters = ['chapter-b'];
    interceptNext = true;
    let refresh!: Promise<unknown>;
    await act(async () => { refresh = f.snapshot().refresh().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(5); });
    // The rail's newer answer: chapter A is selected again, as shown.
    await act(async () => { await f.snapshot().refreshChapterMemberships().catch(() => undefined); await vi.advanceTimersByTimeAsync(20); });
    // The full read's own answer, from while chapter B was selected.
    await act(async () => { releaseFull!({ data: [{ ...chapterA, selected: false }, { ...chapterB, selected: true }], error: null }); await vi.advanceTimersByTimeAsync(20); await refresh; });
    for (let i = 0; i < 10; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(f.loadDashboard.mock.calls.length - before).toBe(2);
    expect(f.snapshot().chapterMemberships.find((chapter) => chapter.selected)?.chapterID).toBe('chapter-a');
    // The harness dashboard carries the read's chapter as chapterId.
    const shownMember = f.snapshot().dashboard?.member;
    expect(shownMember && 'chapterId' in shownMember ? shownMember.chapterId : null).toBe('chapter-a');
  });
});

// #9375: a chapterless officer's first chapter retires their
// organization drafts in the holder without reporting a change the provider
// would only answer by clearing its read facts (it reloads only from a chapter).
describe('a first campaign on the real app provider', () => {
  it.each(['android', 'ios'])('retires chapterless drafts and leaves every read confirmed on %s', async platform => {
    native.platform = platform;
    standIn.setPlatform(platform as 'android' | 'ios');
    let rows: unknown[] = [];
    backend.rpc.mockImplementation(async (name: string) => {
      // An empty list is checked first: this session has its second step (chapterListSecondStep.screen.test.tsx).
      if (name === 'get_my_session_restriction') return { data: { restricted: false, pinSession: false }, error: null };
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      await new Promise(resolve => setTimeout(resolve, 10));
      return { data: rows, error: null };
    });
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    // A chapterless officer's profile names no chapter.
    const dashboard = f.loadDashboard.getMockImplementation()!;
    f.loadDashboard.mockImplementation(async (userID: string) => {
      const row = await dashboard(userID);
      Object.assign(row.member, { chapterId: null });
      return row;
    });
    const show = (open: boolean) => h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open, onClose: () => undefined }));
    await act(async () => root.render(show(false)));
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    expect(resumeDraftHolder.resumeDraftReadsConfirmed(f.snapshot())).toBe(true);
    const surface = resumeDraftHolder.defineRetainedSurface<{ text: string }>('first-chapter-probe');
    const key = resumeDraftHolder.retainedDraftKey(f.snapshot(), surface, 'note', 'organization');
    expect(key).not.toBeNull();
    expect(resumeDraftHolder.writeRetainedDraft(key, { text: 'Chapterless note' })).not.toBeNull();
    rows = [{ chapterId: 'chapter-a', organizationId: 'org-a', name: 'Campaign A', joinedAt: '2026-01-01', selected: true, pinned: false, roles: [] }];
    await act(async () => root.render(show(true)));
    for (let i = 0; i < 10; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(f.snapshot().chapterMemberships.find(row => row.selected)?.chapterID).toBe('chapter-a');
    expect(resumeDraftHolder.resumeDraftReadsConfirmed(f.snapshot())).toBe(true);
    expect(resumeDraftHolder.readRetainedDraft(key)).toBeNull();
    const next = resumeDraftHolder.retainedDraftKey(f.snapshot(), surface, 'note', 'organization');
    expect(resumeDraftHolder.writeRetainedDraft(next, { text: 'Under the new campaign' })).not.toBeNull();
  });
});

// #14298: a confirmed organization-only person whose rail or pin read finds a
// first chapter B. The server mirrors get_my_chapter_memberships: chapter rows
// when any are active, otherwise one organization row (chapterId null,
// selected true) that the phone leaves out of the rail. The dashboard carries
// the real member.chapterID field (the profile's chapter_id).
type FirstChapterServer = { chapters: string[]; profileChapter: string | null; failMemberships: boolean; malformed: boolean;
  // Every row unreadable: the valid subset is empty and the answer is unconfirmed.
  malformedOnly: boolean;
  // Hold the next membership reply until the test releases it.
  holdNext: boolean; release: (() => void) | null };
type FirstChapterHarness = ReturnType<typeof harness>;

function firstChapterRows(chapters: string[], profileChapter: string | null): unknown[] {
  return chapters.length > 0
    ? chapters.map(chapterId => ({ chapterId, organizationId: 'org-a', name: chapterId, joinedAt: '2026-01-01', selected: chapterId === profileChapter, pinned: false, roles: [] }))
    : [{ chapterId: null, organizationId: 'org-a', name: 'Org A', joinedAt: '2026-01-01', selected: true, pinned: false, lastSelectedAt: null, roles: ['admin'] }];
}

function firstChapterServer(f: FirstChapterHarness, state: FirstChapterServer) {
  backend.rpc.mockImplementation(async (name: string) => {
    if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
    if (state.holdNext) {
      state.holdNext = false;
      // The reply carries the server's state when it was sent.
      const sent = firstChapterRows([...state.chapters], state.profileChapter);
      await new Promise<void>(done => { state.release = done; });
      return { data: sent, error: null };
    }
    await new Promise(resolve => setTimeout(resolve, 10));
    if (state.failMemberships) throw new TypeError('Local simulated membership outage');
    if (state.malformedOnly) return { data: state.chapters.map(chapterId => ({ chapterId, organizationId: 'org-a', name: 7, joinedAt: '2026-01-01', selected: chapterId === state.profileChapter })), error: null };
    const data = firstChapterRows(state.chapters, state.profileChapter);
    // An unconfirmed answer: one row the reader cannot vouch for.
    if (state.malformed) data.push({ chapterId: 'chapter-z', organizationId: 'org-a', name: 7, joinedAt: '2026-01-01', selected: false });
    return { data, error: null };
  });
  f.loadDashboard.mockImplementation(async (userID: string) => ({
    member: { id: userID, language: 'en', chapterID: state.profileChapter },
    conversations: [], notifications: [], cases: [], actionLog: [],
  }) as never);
  f.loadStaffScope.mockImplementation(async () => ({
    organizationID: 'org-a', roles: ['admin'],
    chapterRoles: state.profileChapter === 'chapter-b' ? ['steward'] : [], staffAuthorized: true,
  }));
}

function firstChapterView(f: FirstChapterHarness, baseReads: number) {
  const s = f.snapshot();
  return {
    selected: s.chapterMemberships.find(row => row.selected)?.chapterID ?? null,
    dashboardChapter: s.dashboard?.member.chapterID,
    chapterRoles: [...s.chapterRoles],
    reads: s.resumeDraftReads,
    dashboardReads: f.loadDashboard.mock.calls.length - baseReads,
    confirmed: s.confirmedMembershipScope,
    error: s.error,
  };
}

async function settleFirstChapter(steps = 10, ms = 20) {
  for (let i = 0; i < steps; i++) await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function bootFirstChapter(platform: string, start: Partial<FirstChapterServer> = {}, options: HarnessOptions = {}) {
  native.platform = platform;
  standIn.setPlatform(platform === 'ios' ? 'ios' : 'android');
  const f = harness(options); f.sessionNeedsMfa.mockResolvedValue(false);
  const state: FirstChapterServer = { chapters: [], profileChapter: null, failMemberships: false, malformed: false, malformedOnly: false, holdNext: false, release: null, ...start };
  firstChapterServer(f, state);
  const show = (open: boolean) => h(f.provider.AppProvider, null, h(f.Probe), h(f.ChapterRail, { open, onClose: () => undefined }));
  await act(async () => root.render(show(false)));
  await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(50); });
  await settleFirstChapter();
  return { f, show, state };
}

async function readMemberships(f: FirstChapterHarness, source: 'rail' | 'pin', show: (open: boolean) => ReturnType<typeof h>) {
  if (source === 'rail') {
    // Each opening reads once; close first so a repeated read is a new opening.
    await act(async () => root.render(show(false)));
    await act(async () => root.render(show(true)));
  } else {
    let pending!: Promise<unknown>;
    await act(async () => { pending = f.snapshot().setChapterPinned('chapter-b', true).catch((error: unknown) => error); });
    await settleFirstChapter();
    await act(async () => { await pending; });
  }
  await settleFirstChapter();
}

const confirmedReads = { dashboard: true, memberships: true, staff: true };
const platforms = ['android', 'ios'];

describe('#14298 a first chapter found by a rail or pin read on the real app provider', () => {
  for (const source of ['rail', 'pin'] as Array<'rail' | 'pin'>) {
    it.each(platforms.flatMap(platform => [false, true].map(realAudience => ({ platform, realAudience }))))(
      `${source}: a confirmed no-chapter list then a confirmed first campaign reloads the workspace once on $platform (realAudience=$realAudience)`, async ({ platform, realAudience }) => {
        if (realAudience) stewardDirectInbox.setNativeDirectAudience('member');
        // A pin needs a listed chapter: B is active but not yet selected, then
        // selected on the server before the person pins it.
        const { f, show, state } = await bootFirstChapter(platform, source === 'pin' ? { chapters: ['chapter-b'] } : {}, { realAudience });
        const before = firstChapterView(f, 0);
        expect(before.selected).toBeNull();
        expect(before.dashboardChapter).toBeNull();
        expect(before.reads).toEqual(confirmedReads);
        const base = f.loadDashboard.mock.calls.length;
        state.chapters = ['chapter-b'];
        state.profileChapter = 'chapter-b';
        await readMemberships(f, source, show);
        const after = firstChapterView(f, base);
        expect(after.selected).toBe('chapter-b');
        expect(after.confirmed).toEqual([{ chapterID: 'chapter-b', organizationID: 'org-a' }]);
        expect(after.dashboardReads).toBe(1);
        expect(after.dashboardChapter).toBe('chapter-b');
        expect(after.chapterRoles).toEqual(['steward']);
        expect(after.reads).toEqual(confirmedReads);
        expect(after.error).toBeNull();
        // Closing the rail, rerenders and five minutes of timers read nothing more.
        await act(async () => root.render(show(false)));
        await settleFirstChapter(15, 20_000);
        expect(firstChapterView(f, base).dashboardReads).toBe(1);
      });

    it.each(platforms)(`${source}: campaign A to campaign B still reloads once on %s`, async platform => {
      const { f, show, state } = await bootFirstChapter(platform, { chapters: ['chapter-a', 'chapter-b'], profileChapter: 'chapter-a' });
      expect(firstChapterView(f, 0).dashboardChapter).toBe('chapter-a');
      const base = f.loadDashboard.mock.calls.length;
      state.profileChapter = 'chapter-b';
      await readMemberships(f, source, show);
      const after = firstChapterView(f, base);
      expect(after.selected).toBe('chapter-b');
      expect(after.dashboardReads).toBe(1);
      expect(after.dashboardChapter).toBe('chapter-b');
      expect(after.chapterRoles).toEqual(['steward']);
    });

    it.each(platforms)(`${source}: an unchanged no-chapter answer starts no read on %s`, async platform => {
      const { f, show } = await bootFirstChapter(platform, source === 'pin' ? { chapters: ['chapter-b'] } : {});
      const base = f.loadDashboard.mock.calls.length;
      await readMemberships(f, source, show);
      const after = firstChapterView(f, base);
      expect(after.selected).toBeNull();
      expect(after.dashboardReads).toBe(0);
      expect(after.dashboardChapter).toBeNull();
      expect(after.reads).toEqual(confirmedReads);
    });

    it.each(platforms)(`${source}: an unconfirmed answer that names a first campaign starts no read on %s`, async platform => {
      const { f, show, state } = await bootFirstChapter(platform, source === 'pin' ? { chapters: ['chapter-b'] } : {});
      const base = f.loadDashboard.mock.calls.length;
      state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.malformed = true;
      await readMemberships(f, source, show);
      const after = firstChapterView(f, base);
      expect(after.dashboardReads).toBe(0);
      expect(after.dashboardChapter).toBeNull();
      expect(after.reads?.memberships).toBe(false);
    });
  }

  it.each(platforms)('a failed rail read publishes no first campaign and starts no read on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.failMemberships = true;
    await readMemberships(f, 'rail', show);
    const failed = firstChapterView(f, base);
    expect(failed.selected).toBeNull();
    expect(failed.dashboardChapter).toBeNull();
    expect(failed.dashboardReads).toBe(0);
    // Reopening after the outage finds the first chapter and reloads once.
    state.failMemberships = false;
    await act(async () => root.render(show(false)));
    await readMemberships(f, 'rail', show);
    const recovered = firstChapterView(f, base);
    expect(recovered.dashboardReads).toBe(1);
    expect(recovered.dashboardChapter).toBe('chapter-b');
    expect(recovered.chapterRoles).toEqual(['steward']);
  });

  it.each(platforms)('a failed first-chapter reload keeps the provider error until the next confirmed read on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b';
    f.loadDashboard.mockRejectedValueOnce(new TypeError('Local simulated dashboard outage'));
    await readMemberships(f, 'rail', show);
    const failed = firstChapterView(f, base);
    expect(failed.dashboardReads).toBe(1);
    expect(failed.selected).toBe('chapter-b');
    expect(f.snapshot().dashboard).toBeNull();
    expect(failed.error).not.toBeNull();
    expect(failed.reads).toEqual({ dashboard: false, memberships: false, staff: false });
    await act(async () => { void f.snapshot().refresh().catch(() => undefined); });
    await settleFirstChapter();
    const recovered = firstChapterView(f, base);
    expect(recovered.dashboardReads).toBe(2);
    expect(recovered.dashboardChapter).toBe('chapter-b');
    expect(recovered.chapterRoles).toEqual(['steward']);
    expect(recovered.error).toBeNull();
  });

  it.each(platforms)('a normal refresh and a same-person token refresh read campaign B once each on %s', async platform => {
    const { f, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b';
    await act(async () => { void f.snapshot().refresh().catch(() => undefined); });
    await settleFirstChapter();
    const refreshed = firstChapterView(f, base);
    expect(refreshed.dashboardReads).toBe(1);
    expect(refreshed.dashboardChapter).toBe('chapter-b');
    expect(refreshed.chapterRoles).toEqual(['steward']);
    await act(async () => { f.authEvent('TOKEN_REFRESHED', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    await settleFirstChapter();
    const checked = firstChapterView(f, base);
    expect(f.snapshot().mode).toBe('authenticated');
    expect(checked.dashboardReads).toBe(2);
    expect(checked.dashboardChapter).toBe('chapter-b');
    expect(checked.reads).toEqual(confirmedReads);
  });

  it.each(platforms)('campaign B to no campaign and back reloads once each way on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform, { chapters: ['chapter-b'], profileChapter: 'chapter-b' });
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = []; state.profileChapter = null;
    await readMemberships(f, 'rail', show);
    const left = firstChapterView(f, base);
    expect(left.dashboardReads).toBe(1);
    expect(left.selected).toBeNull();
    expect(left.dashboardChapter).toBeNull();
    expect(left.chapterRoles).toEqual([]);
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b';
    await act(async () => root.render(show(false)));
    await readMemberships(f, 'rail', show);
    const back = firstChapterView(f, base);
    expect(back.dashboardReads).toBe(2);
    expect(back.dashboardChapter).toBe('chapter-b');
    expect(back.chapterRoles).toEqual(['steward']);
  });

  it.each(platforms)('a rail read during an unresolved session check starts no extra or competing read on %s', async platform => {
    const { f, state } = await bootFirstChapter(platform);
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b';
    let release!: () => void;
    const dashboard = f.loadDashboard.getMockImplementation()!;
    f.loadDashboard.mockImplementationOnce((userID: string) => new Promise(resolve => { release = () => resolve(dashboard(userID)); }) as never);
    const base = f.loadDashboard.mock.calls.length;
    // The session check clears protected state, then turns authenticated
    // before its full read publishes: the empty list shown is unconfirmed.
    await act(async () => { f.authEvent('TOKEN_REFRESHED', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().dashboard).toBeNull();
    expect(f.loadDashboard.mock.calls.length - base).toBe(1);
    let railRead!: Promise<unknown>;
    await act(async () => { railRead = f.snapshot().refreshChapterMemberships().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(20); await railRead; });
    expect(f.snapshot().chapterMemberships.find(row => row.selected)?.chapterID).toBe('chapter-b');
    expect(f.loadDashboard.mock.calls.length - base).toBe(1);
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(20); });
    await settleFirstChapter();
    const settled = firstChapterView(f, base);
    expect(settled.dashboardReads).toBe(1);
    expect(settled.dashboardChapter).toBe('chapter-b');
    expect(settled.chapterRoles).toEqual(['steward']);
  });
});

// #14298: an unconfirmed answer (a readable subset with an
// unreadable row, or no readable row at all) is shown but cannot move the
// workspace, and must not spend the first-chapter reload either: the next
// confirmed answer that names chapter B still reloads once, and only once.
describe('#14298 recovery after an unconfirmed membership answer on the real app provider', () => {
  const expectChapterB = (view: ReturnType<typeof firstChapterView>, reads: number) => {
    expect(view.selected).toBe('chapter-b');
    expect(view.dashboardReads).toBe(reads);
    expect(view.dashboardChapter).toBe('chapter-b');
    expect(view.chapterRoles).toEqual(['steward']);
    expect(view.reads).toEqual(confirmedReads);
    expect(view.error).toBeNull();
  };

  for (const source of ['rail', 'pin'] as Array<'rail' | 'pin'>) {
    for (const answer of ['partial', 'empty'] as Array<'partial' | 'empty'>) {
      it.each(platforms)(`${source}: a ${answer} unconfirmed answer, then a confirmed campaign B, reloads once on %s`, async platform => {
        const { f, show, state } = await bootFirstChapter(platform, source === 'pin' ? { chapters: ['chapter-b'] } : {});
        const base = f.loadDashboard.mock.calls.length;
        state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b';
        if (answer === 'partial') state.malformed = true; else state.malformedOnly = true;
        await readMemberships(f, source, show);
        const unconfirmed = firstChapterView(f, base);
        expect(unconfirmed.dashboardReads).toBe(0);
        expect(unconfirmed.dashboardChapter).toBeNull();
        expect(unconfirmed.selected).toBe(answer === 'partial' ? 'chapter-b' : null);
        state.malformed = false; state.malformedOnly = false;
        await readMemberships(f, source, show);
        expectChapterB(firstChapterView(f, base), 1);
        // Later confirmed answers for the same chapter read nothing more.
        await readMemberships(f, source, show);
        await settleFirstChapter(15, 20_000);
        expectChapterB(firstChapterView(f, base), 1);
      });
    }
  }

  it.each(platforms)('an unconfirmed answer, then a failed read, then a confirmed campaign B reloads once on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.malformed = true;
    await readMemberships(f, 'rail', show);
    state.malformed = false; state.failMemberships = true;
    await readMemberships(f, 'rail', show);
    expect(firstChapterView(f, base).dashboardReads).toBe(0);
    state.failMemberships = false;
    await readMemberships(f, 'rail', show);
    expectChapterB(firstChapterView(f, base), 1);
  });

  it.each(platforms)('a session check after an unconfirmed answer reads once, and a later confirmed answer reads nothing more on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.malformed = true;
    await readMemberships(f, 'rail', show);
    state.malformed = false;
    await act(async () => { f.authEvent('TOKEN_REFRESHED', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    await settleFirstChapter();
    expect(f.snapshot().mode).toBe('authenticated');
    expectChapterB(firstChapterView(f, base), 1);
    await readMemberships(f, 'rail', show);
    await readMemberships(f, 'pin', show);
    expectChapterB(firstChapterView(f, base), 1);
  });

  it.each(platforms)('another account carries no first-chapter evidence: its unresolved boot starts no extra read on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.malformed = true;
    await readMemberships(f, 'rail', show);
    state.malformed = false;
    let release!: () => void;
    const dashboard = f.loadDashboard.getMockImplementation()!;
    f.loadDashboard.mockImplementationOnce((userID: string) => new Promise(resolve => { release = () => resolve(dashboard(userID)); }) as never);
    const base = f.loadDashboard.mock.calls.length;
    f.server.session = session('b');
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(50); });
    expect(f.snapshot().session?.user.id).toBe('b');
    expect(f.snapshot().dashboard).toBeNull();
    expect(f.snapshot().chapterMemberships).toEqual([]);
    let railRead!: Promise<unknown>;
    await act(async () => { railRead = f.snapshot().refreshChapterMemberships().catch((error: unknown) => error); await vi.advanceTimersByTimeAsync(20); await railRead; });
    expect(f.loadDashboard.mock.calls.length - base).toBe(1);
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(20); });
    await settleFirstChapter();
    const settled = firstChapterView(f, base);
    expect(settled.dashboardReads).toBe(1);
    expect(f.snapshot().dashboard?.member.id).toBe('b');
    expect(settled.dashboardChapter).toBe('chapter-b');
    await readMemberships(f, 'rail', show);
    expect(firstChapterView(f, base).dashboardReads).toBe(1);
  });

  it.each(platforms)('a stale rail answer that names campaign B after a newer full read is dropped on %s', async platform => {
    const { f, show, state } = await bootFirstChapter(platform);
    const base = f.loadDashboard.mock.calls.length;
    // The rail's reply names B, then B is revoked before a full read.
    state.chapters = ['chapter-b']; state.profileChapter = 'chapter-b'; state.holdNext = true;
    await act(async () => root.render(show(true)));
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
    state.chapters = []; state.profileChapter = null;
    await act(async () => { void f.snapshot().refresh().catch(() => undefined); });
    await settleFirstChapter();
    expect(firstChapterView(f, base).dashboardReads).toBe(1);
    await act(async () => { state.release!(); await vi.advanceTimersByTimeAsync(20); });
    await settleFirstChapter();
    const after = firstChapterView(f, base);
    expect(after.dashboardReads).toBe(1);
    expect(after.selected).toBeNull();
    expect(after.dashboardChapter).toBeNull();
    expect(after.reads).toEqual(confirmedReads);
  });
});

// BUG-MOBILE-REFUSED-MEMBERSHIP-READ-SIGNAL-20261216 (#14481):
// A confirmed 401, 403, or 42501 refusal on a chapter-membership read for the
// active login (prompt or post-deadline, across rail, pin, and refresh) clears
// protected provider state and triggers shared session revalidation so open
// protected phone screens (such as Coordinator People / FeatureScreen) retire
// their active visits, cancel in-flight callbacks, and show EN/ES signed-out
// or access-loss feedback instead of stale protected records.
describe('#14481 refused membership refresh in AppProvider clears open phone screens', () => {
  type RefusalReply = { data: unknown; error: unknown; status: number };

  const coordinatorRow = (userID: string, pinned = false) => ({
    chapterId: `chapter-${userID}`,
    organizationId: `org-${userID}`,
    name: `Campaign ${userID.toUpperCase()}`,
    joinedAt: '2026-01-01',
    selected: true,
    pinned,
    roles: ['coordinator'],
    organizationRoles: ['coordinator'],
    chapterRoles: ['coordinator'],
  });

  function mountWithProtectedScreen() {
    const f = harness();
    f.sessionNeedsMfa.mockResolvedValue(false);
    f.loadStaffScope.mockImplementation(async () => ({
      organizationID: `org-${f.server.session.user.id}`,
      roles: ['coordinator'],
      chapterRoles: ['coordinator'],
      staffAuthorized: true,
    }));
    const stats = {
      mounts: 0,
      unmounts: 0,
      lateCallbackPainted: false,
      visibleRecords: 0,
      sheetOpen: false,
      draft: '',
      resolveDetail: null as ((value: string) => void) | null,
    };

    function ProtectedPeopleVisit() {
      const [records] = useState<string[]>(['Protected worker 1', 'Protected worker 2']);
      const [timeline, setTimeline] = useState<string | null>(null);
      const [draft, setDraft] = useState<string>('Initial contact note');
      const alive = useRef(true);

      useLayoutEffect(() => {
        alive.current = true;
        stats.mounts += 1;
        stats.visibleRecords = records.length;
        stats.sheetOpen = true;
        stats.draft = draft;
        return () => {
          alive.current = false;
          stats.unmounts += 1;
          stats.visibleRecords = 0;
          stats.sheetOpen = false;
        };
      }, []);

      useEffect(() => {
        void new Promise<string>((resolveDetail) => {
          stats.resolveDetail = resolveDetail;
        }).then((entry) => {
          if (!alive.current) return;
          stats.lateCallbackPainted = true;
          setTimeline(entry);
        });
      }, []);

      return h('section', { 'data-testid': 'protected-people-screen' },
        h('span', { 'data-testid': 'records-count' }, String(records.length)),
        h('span', { 'data-testid': 'timeline' }, timeline ?? 'pending'),
        h('span', { 'data-testid': 'draft' }, draft),
        h('button', { 'data-testid': 'edit-draft', onClick: () => { setDraft('Edited note'); stats.draft = 'Edited note'; } }, 'Edit'));
    }

    function ProtectedScreenHost() {
      const snap = f.provider.useApp();
      const selected = snap.chapterMemberships.find(entry => entry.selected) ?? null;
      const authorized = snap.mode === 'authenticated'
        && Boolean(snap.dashboard)
        && (snap.authorizedRoles.includes('coordinator') || Boolean(selected?.roles.includes('coordinator')));
      const visitKey = JSON.stringify([
        snap.mode,
        snap.dashboard?.member.id ?? null,
        snap.organizationID,
        selected?.chapterID ?? null,
        snap.authorizedRoles,
        snap.assuranceUnavailable,
      ]);
      if (snap.mode === 'signedOut') return h('div', { 'data-testid': 'signed-out-screen' }, snap.signedOutNotice ?? '');
      if (snap.mode === 'mfaRequired' && snap.assuranceUnavailable) return h('div', { 'data-testid': 'access-loss-screen' }, snap.error ?? '');
      if (!authorized) return h('div', { 'data-testid': 'hidden-protected-screen' }, snap.mode);
      return h(ProtectedPeopleVisit, { key: visitKey });
    }

    const signIn = async () => {
      backend.rpc.mockImplementation(async (name: string) => {
        if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
        return { data: [coordinatorRow(f.server.session.user.id)], error: null, status: 200 };
      });
      await act(async () => root.render(h(f.provider.AppProvider, null, h(f.Probe), h(ProtectedScreenHost))));
      await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
      expect(f.snapshot().mode).toBe('authenticated');
      expect(stats.mounts).toBe(1);
      expect(stats.visibleRecords).toBe(2);
      expect(container.querySelector('[data-testid="protected-people-screen"]')).not.toBeNull();
    };

    return { f, stats, signIn };
  }

  for (const source of ['rail', 'pin', 'refresh'] as Array<'rail' | 'pin' | 'refresh'>) {
    for (const refusalCase of [
      { label: '42501 worker session required', reply: { data: null, error: { code: '42501', message: 'member session required' }, status: 403 } },
      { label: 'HTTP 403 refusal', reply: { data: null, error: { message: 'Forbidden' }, status: 403 } },
      { label: 'HTTP 401 refusal', reply: { data: null, error: { message: 'Unauthorized' }, status: 401 } },
    ]) {
      it.each([false, true])(`${source} ${refusalCase.label} (postDeadline=%s) clears open screen immediately and transitions revoked session to signed-out with EN/ES feedback`, async (postDeadline) => {
        native.platform = 'ios';
        const { f, stats, signIn } = mountWithProtectedScreen();
        await signIn();

        let finishRead!: (reply: RefusalReply) => void;
        backend.rpc.mockImplementationOnce(() => new Promise<RefusalReply>(done => { finishRead = done; }));

        let pending!: Promise<unknown>;
        await act(async () => {
          pending = (source === 'rail'
            ? f.snapshot().refreshChapterMemberships()
            : source === 'pin'
              ? f.snapshot().setChapterPinned('chapter-a', true)
              : f.snapshot().refresh('user-refresh')).catch((err: unknown) => err);
          await vi.advanceTimersByTimeAsync(0);
        });

        if (postDeadline) {
          await act(async () => { await vi.advanceTimersByTimeAsync(readDeadline.READ_DEADLINE_MS); await pending; });
          expect(f.snapshot().mode).toBe('authenticated');
          expect(stats.visibleRecords).toBe(2);
        }

        f.server.revoked = true;
        await act(async () => {
          finishRead(refusalCase.reply);
          await pending;
          await vi.advanceTimersByTimeAsync(20);
        });

        expect(f.snapshot().mode).toBe('signedOut');
        expect(f.snapshot().dashboard).toBeNull();
        expect(f.snapshot().chapterMemberships).toEqual([]);
        expect(f.snapshot().authorizedRoles).toEqual([]);
        expect(f.reset).toHaveBeenCalled();
        expect(stats.unmounts).toBe(1);
        expect(stats.visibleRecords).toBe(0);
        expect(stats.sheetOpen).toBe(false);
        expect(container.querySelector('[data-testid="protected-people-screen"]')).toBeNull();

        await act(async () => { stats.resolveDetail?.('Stale revoked contact note'); await vi.advanceTimersByTimeAsync(0); });
        expect(stats.lateCallbackPainted).toBe(false);

        const notice = f.snapshot().signedOutNotice;
        expect(notice).toBe(completion.SESSION_NOT_CONFIRMED_NOTICE);
        expect(nativeCatalogLabel('en', notice!)).toBe(notice);
        expect(nativeCatalogLabel('es', notice!)).not.toBe(notice);
        expect(nativeCatalogLabel('es', notice!).length).toBeGreaterThan(10);
      });
    }
  }

  it('keeps access-loss fail-closed feedback in EN and ES when session confirmation fails after a 42501 refusal', async () => {
    native.platform = 'ios';
    const { f, stats, signIn } = mountWithProtectedScreen();
    await signIn();

    backend.rpc.mockImplementation(async () => ({
      data: null, error: { code: '42501', message: 'permission denied' }, status: 403,
    }));
    f.server.available = false;

    await act(async () => {
      await f.snapshot().refreshChapterMemberships().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(f.snapshot().mode).toBe('mfaRequired');
    expect(f.snapshot().assuranceUnavailable).toBe(true);
    expect(f.snapshot().dashboard).toBeNull();
    expect(stats.visibleRecords).toBe(0);
    const errorText = f.snapshot().error!;
    expect(errorText).toBe(unavailable.SESSION_UNAVAILABLE_ERROR.assurance);
    expect(nativeCatalogLabel('en', errorText)).toBe(errorText);
    expect(nativeCatalogLabel('es', errorText)).not.toBe(errorText);
  });

  it.each(['other-account', 'same-user-new-login'] as Array<'other-account' | 'same-user-new-login'>)('ignores a late 42501 refusal from an obsolete login (%s) and keeps the newer active login intact', async (replacement) => {
    native.platform = 'ios';
    const { f, stats, signIn } = mountWithProtectedScreen();
    await signIn();

    let finishOldRead!: (reply: RefusalReply) => void;
    backend.rpc.mockImplementationOnce(() => new Promise<RefusalReply>(done => { finishOldRead = done; }));

    let pending!: Promise<unknown>;
    await act(async () => {
      pending = f.snapshot().setChapterPinned('chapter-a', true).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(readDeadline.READ_DEADLINE_MS); await pending; });

    await act(async () => { f.authEvent('SIGNED_OUT', null); await vi.advanceTimersByTimeAsync(10); });
    f.server.session = replacement === 'other-account'
      ? session('b')
      : session('a', '33333333-3333-4333-8333-333333333333');
    await act(async () => { f.authEvent('SIGNED_IN', f.server.session); await vi.advanceTimersByTimeAsync(20); });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().session?.user.id).toBe(f.server.session.user.id);
    const mountsAfterNewLogin = stats.mounts;
    const refreshCallsBefore = f.refreshSession.mock.calls.length;

    await act(async () => {
      finishOldRead({ data: null, error: { code: '42501', message: 'member session required' }, status: 403 });
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().dashboard?.member.id).toBe(f.server.session.user.id);
    expect(stats.visibleRecords).toBe(2);
    expect(stats.mounts).toBe(mountsAfterNewLogin);
    expect(f.refreshSession.mock.calls.length).toBe(refreshCallsBefore);
  });

  it('keeps open screen state and retryability on ordinary network/timeout failures and preserves drafts without remounting on routine refreshes', async () => {
    native.platform = 'ios';
    const { f, stats, signIn } = mountWithProtectedScreen();
    await signIn();

    const editButton = container.querySelector('[data-testid="edit-draft"]') as HTMLButtonElement;
    await act(async () => { editButton.click(); });
    expect(stats.draft).toBe('Edited note');

    backend.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await act(async () => {
      await f.snapshot().refreshChapterMemberships().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().dashboard?.member.id).toBe('a');
    expect(stats.mounts).toBe(1);
    expect(stats.unmounts).toBe(0);
    expect(stats.draft).toBe('Edited note');
    expect(f.refreshSession).not.toHaveBeenCalled();

    backend.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Service Unavailable' }, status: 503 });
    await act(async () => {
      await f.snapshot().setChapterPinned('chapter-a', true).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(stats.mounts).toBe(1);
    expect(stats.draft).toBe('Edited note');
    expect(f.refreshSession).not.toHaveBeenCalled();

    backend.rpc.mockResolvedValueOnce({ data: [coordinatorRow('a', true)], error: null, status: 200 });
    await act(async () => {
      await f.snapshot().refreshChapterMemberships();
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().chapterMemberships[0]?.pinned).toBe(true);
    expect(stats.mounts).toBe(1);
    expect(stats.unmounts).toBe(0);
    expect(stats.draft).toBe('Edited note');
  });

  it('clears protected state without lifting the privacy cover when a late 42501 arrives while backgrounded', async () => {
    native.platform = 'ios';
    const { f, stats, signIn } = mountWithProtectedScreen();
    await signIn();

    let finishRead!: (reply: RefusalReply) => void;
    backend.rpc.mockImplementationOnce(() => new Promise<RefusalReply>(done => { finishRead = done; }));

    let pending!: Promise<unknown>;
    await act(async () => {
      pending = f.snapshot().refreshChapterMemberships().catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      native.currentState = 'background';
      for (const listener of native.listeners) listener('background');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(f.snapshot().privacyCovered).toBe(true);

    await act(async () => {
      finishRead({ data: null, error: { code: '42501', message: 'member session required' }, status: 403 });
      await pending;
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(f.snapshot().privacyCovered).toBe(true);
    expect(f.snapshot().dashboard).toBeNull();
    expect(f.snapshot().chapterMemberships).toEqual([]);
    expect(stats.visibleRecords).toBe(0);
    expect(f.refreshSession).not.toHaveBeenCalled();
  });

  // A newer same-login membership refusal arriving during recovery
  // bootstrap (such as from a delayed pin-write acknowledgement) must supersede
  // the older in-flight bootstrap instead of being dropped while mode is booting.
  for (const recoveryCase of [
    { label: '42501 with revoked server', reply: { data: null, error: { code: '42501', message: 'member session required' }, status: 403 }, revoked: true, expectedMode: 'signedOut' as 'signedOut' | 'mfaRequired' },
    { label: '403 with revoked server', reply: { data: null, error: { message: 'Forbidden' }, status: 403 }, revoked: true, expectedMode: 'signedOut' as 'signedOut' | 'mfaRequired' },
    { label: '401 with revoked server', reply: { data: null, error: { message: 'Unauthorized' }, status: 401 }, revoked: true, expectedMode: 'signedOut' as 'signedOut' | 'mfaRequired' },
    { label: '42501 with offline server', reply: { data: null, error: { code: '42501', message: 'member session required' }, status: 403 }, revoked: false, expectedMode: 'mfaRequired' as 'signedOut' | 'mfaRequired' },
  ]) {
    it(`supersedes an older in-flight recovery bootstrap when a delayed pin read returns ${recoveryCase.label}`, async () => {
      native.platform = 'ios';
      const { f, stats, signIn } = mountWithProtectedScreen();
      await signIn();

      let finishPinWrite!: () => void;
      f.setMobileChapterPin.mockImplementationOnce(() => new Promise<void>((done) => { finishPinWrite = done; }));

      let pendingPin!: Promise<unknown>;
      await act(async () => {
        pendingPin = f.snapshot().setChapterPinned('chapter-a', true).catch((err: unknown) => err);
        await vi.advanceTimersByTimeAsync(0);
      });

      // Rail read returns 401 and starts recovery; Auth succeeds with a rotated
      // token for the same session lineage, while bootstrap dashboard stays pending.
      const rotatedSession: Session = {
        ...f.server.session,
        access_token: `header.${btoa(JSON.stringify({ session_id: '11111111-1111-4111-8111-111111111111', rot: 2 }))}.signature`,
      };
      f.server.session = rotatedSession;
      f.server.available = true;
      f.server.revoked = false;

      let finishBootstrapDashboard!: (value: { member: { id: string; language: string; chapterId: string }; conversations: unknown[]; notifications: never[]; cases: never[]; actionLog: never[] }) => void;
      f.loadDashboard.mockImplementationOnce(() => new Promise((done) => { finishBootstrapDashboard = done; }));

      let finishPinRead!: (reply: RefusalReply) => void;
      let rpcCall = 0;
      backend.rpc.mockImplementation(async (name: string) => {
        if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
        rpcCall += 1;
        if (rpcCall === 1) return { data: null, error: { message: 'Unauthorized' }, status: 401 };
        if (rpcCall === 2) return { data: [coordinatorRow('a')], error: null, status: 200 };
        return new Promise<RefusalReply>((done) => { finishPinRead = done; });
      });

      await act(async () => {
        await f.snapshot().refreshChapterMemberships().catch(() => undefined);
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(f.snapshot().mode).toBe('booting');
      expect(f.snapshot().dashboard).toBeNull();
      expect(f.refreshSession).toHaveBeenCalledTimes(1);
      expect(rpcCall).toBe(2);

      // Deliver the delayed pin-write acknowledgement during booting, then refuse
      // its newer membership read (M_pin > M_boot) while bootstrap dashboard is pending.
      f.server.revoked = recoveryCase.revoked;
      f.server.available = false;
      await act(async () => {
        finishPinWrite();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(rpcCall).toBe(3);

      await act(async () => {
        finishPinRead(recoveryCase.reply);
        await pendingPin;
        await vi.advanceTimersByTimeAsync(0);
      });

      // Deliver the older bootstrap dashboard response. It must not publish
      // protected state or commit authenticated mode; the latched refusal drains once.
      await act(async () => {
        finishBootstrapDashboard({
          member: { id: 'a', language: 'en', chapterId: 'chapter-a' },
          conversations: [{ id: 'stale-conv' }],
          notifications: [],
          cases: [],
          actionLog: [],
        });
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(f.snapshot().mode).toBe(recoveryCase.expectedMode);
      expect(f.snapshot().dashboard).toBeNull();
      expect(f.snapshot().chapterMemberships).toEqual([]);
      expect(f.snapshot().authorizedRoles).toEqual([]);
      expect(stats.mounts).toBe(1);
      expect(stats.visibleRecords).toBe(0);
      expect(f.refreshSession).toHaveBeenCalledTimes(2);
      if (recoveryCase.expectedMode === 'signedOut') {
        expect(f.snapshot().session).toBeNull();
        expect(container.querySelector('[data-testid="signed-out-screen"]')).not.toBeNull();
      } else {
        expect(f.snapshot().assuranceUnavailable).toBe(true);
      }
    });
  }

  it('keeps an ordinary error on a delayed pin read retryable without aborting recovery bootstrap', async () => {
    native.platform = 'ios';
    const { f, signIn } = mountWithProtectedScreen();
    await signIn();

    let finishPinWrite!: () => void;
    f.setMobileChapterPin.mockImplementationOnce(() => new Promise<void>((done) => { finishPinWrite = done; }));

    let pendingPin!: Promise<unknown>;
    await act(async () => {
      pendingPin = f.snapshot().setChapterPinned('chapter-a', true).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(0);
    });

    f.server.available = true;
    f.server.revoked = false;
    let finishBootstrapDashboard!: (value: { member: { id: string; language: string; chapterId: string }; conversations: unknown[]; notifications: never[]; cases: never[]; actionLog: never[] }) => void;
    f.loadDashboard.mockImplementationOnce(() => new Promise((done) => { finishBootstrapDashboard = done; }));

    let rpcCall = 0;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      rpcCall += 1;
      if (rpcCall === 1) return { data: null, error: { message: 'Unauthorized' }, status: 401 };
      if (rpcCall === 2) return { data: [coordinatorRow('a')], error: null, status: 200 };
      throw new TypeError('Network request failed');
    });

    await act(async () => {
      await f.snapshot().refreshChapterMemberships().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(f.snapshot().mode).toBe('booting');

    await act(async () => {
      finishPinWrite();
      await pendingPin;
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      finishBootstrapDashboard({
        member: { id: 'a', language: 'en', chapterId: 'chapter-a' },
        conversations: [],
        notifications: [],
        cases: [],
        actionLog: [],
      });
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().dashboard?.member.id).toBe('a');
    expect(f.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('ignores a latched recovery refusal once a replacement login signs in', async () => {
    native.platform = 'ios';
    const { f, stats, signIn } = mountWithProtectedScreen();
    await signIn();

    let finishPinWrite!: () => void;
    f.setMobileChapterPin.mockImplementationOnce(() => new Promise<void>((done) => { finishPinWrite = done; }));

    let pendingPin!: Promise<unknown>;
    await act(async () => {
      pendingPin = f.snapshot().setChapterPinned('chapter-a', true).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(0);
    });

    f.server.available = true;
    f.server.revoked = false;
    let finishBootstrapDashboard!: (value: { member: { id: string; language: string; chapterId: string }; conversations: unknown[]; notifications: never[]; cases: never[]; actionLog: never[] }) => void;
    f.loadDashboard.mockImplementationOnce(() => new Promise((done) => { finishBootstrapDashboard = done; }));

    let finishPinRead!: (reply: RefusalReply) => void;
    let rpcCall = 0;
    backend.rpc.mockImplementation(async (name: string) => {
      if (name !== 'get_my_chapter_memberships') throw new Error(`Unexpected RPC: ${name}`);
      rpcCall += 1;
      if (rpcCall === 1) return { data: null, error: { message: 'Unauthorized' }, status: 401 };
      if (rpcCall === 2) return { data: [coordinatorRow('a')], error: null, status: 200 };
      if (rpcCall === 3) return new Promise<RefusalReply>((done) => { finishPinRead = done; });
      return { data: [coordinatorRow('b')], error: null, status: 200 };
    });

    await act(async () => {
      await f.snapshot().refreshChapterMemberships().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20);
    });

    // Latch the refusal for account a during its recovery bootstrap.
    await act(async () => {
      finishPinWrite();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      finishPinRead({ data: null, error: { code: '42501', message: 'member session required' }, status: 403 });
      await pendingPin;
      await vi.advanceTimersByTimeAsync(0);
    });

    // Replace login with account b before account a's bootstrap dashboard settles.
    f.server.session = session('b');
    await act(async () => {
      f.authEvent('SIGNED_IN', f.server.session);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().session?.user.id).toBe('b');
    const refreshCallsForB = f.refreshSession.mock.calls.length;
    const mountsForB = stats.mounts;

    // Now finish account a's stale bootstrap dashboard; account b must stay intact.
    await act(async () => {
      finishBootstrapDashboard({
        member: { id: 'a', language: 'en', chapterId: 'chapter-a' },
        conversations: [],
        notifications: [],
        cases: [],
        actionLog: [],
      });
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(f.snapshot().mode).toBe('authenticated');
    expect(f.snapshot().dashboard?.member.id).toBe('b');
    expect(stats.mounts).toBe(mountsForB);
    expect(f.refreshSession.mock.calls.length).toBe(refreshCallsForB);
  });
});
