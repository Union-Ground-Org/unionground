// @vitest-environment jsdom
// #16797: an approved export can be downloaded once. Somebody who starts to sign out
// while it is on its way, and then stays signed in, must not lose that copy unsaid.
// The two cards, their services, the clean-up of the sign-out and the database
// client are the real ones; only the phone's modules and the network are stand-ins.
import { act, createElement as h, type ReactNode } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { adminApprovalText } from '../lib/adminApprovalCopy';
import { registerTaskAttachmentOwner } from '../lib/taskDocumentHandoff';
import { memberContactText } from '../lib/memberContactCopy';
import palette from '../theme/palette.json';

type Call = { name: string; signal: AbortSignal | null | undefined };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', files: new Map<string, number>(), uuid: 0, share: vi.fn(async () => undefined),
  writer: null as unknown,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ children }: { children: ReactNode }) => children }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: { user: { id: 'admin' }, access_token: 'token' }, organizationID: 'org', memberLanguage: port.language, captureAccountSessionGuard: () => () => true }) }));
vi.mock('../lib/useBusinessWriter', async (original) => {
  const actual: typeof import('../lib/useBusinessWriter') = await original();
  return { ...actual, useBusinessWriter: () => port.writer };
});
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null, captureSessionWriter: () => port.writer, createCapturedSessionRpcClient: (_session: unknown, transport: typeof fetch) => clientFor(transport), verifyCapturedMobileSession: async () => ({ data: { user: { id: 'admin' } }, error: null }) }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://stop.invalid', supabasePublishableKey: 'key', portalBaseUrl: 'https://sample.unionground.example' } }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York', zones: { released: false, chapters: [], units: [] } }) }));
vi.mock('../services/nativeRandomUUID', () => ({ nativeRandomUUID: () => 'key' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `${String(++port.uuid).padStart(8, '0')}-1111-4111-8111-111111111111` }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: port.share }));
vi.mock('expo-image-picker', () => ({ getPendingResultAsync: async () => null }));
vi.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    get exists() { return port.files.has(this.uri); }
    get size() { return port.files.get(this.uri) ?? 0; }
    create() { port.files.set(this.uri, 0); }
    write(content: string | Uint8Array) { port.files.set(this.uri, content.length); }
    delete() { port.files.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    exists = true;
    create() { /* always there */ }
    list() { return [...port.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri)); }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});

const { AdminApprovals } = await import('./AdminApprovals');
const { MemberDirectoryExport } = await import('./MemberDirectoryExport');
const { purgeAttachmentCacheForSignOut, createOpaqueAttachmentCacheFile, cleanupLocalURI } = await import('../services/attachments');
const { coverShares } = await import('../lib/coveredShares');

const DOWNLOAD = 'download_admin_approval_export', EXPORT = 'export_member_directory_csv', LOOKUP = 'get_admin_member_directory';
// The server: the approved copy is there until it is handed out.
let copies = 1;
let calls: Call[] = [];
let dispatches: string[] = [];
let holds: Record<string, Promise<void> | undefined> = {};
let signInCheck: Promise<void> | undefined;
let tokenCheck: Promise<void> | undefined;
let onToken: (() => void) | undefined;
function clientFor(transport: typeof fetch): SupabaseClient {
  return createClient('https://stop.invalid', 'key', {
    global: { fetch: transport }, accessToken: async () => { onToken?.(); await tokenCheck; return 'token'; },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
const row = () => ({
  id: 'request', kind: 'full_export', status: 'used', requestedBy: 'admin', requestedByName: 'Ana', decidedBy: 'other', canDecide: false, canCancel: false,
  decisionHint: null, approvers: [], requestedAt: '2026-12-31T05:00:00Z', expiresAt: new Date(Date.now() + 3600000).toISOString(), targetName: null, targetUserId: null, inviteName: null,
  inviteEmail: null, locale: 'en', chapterId: null, unitId: null, exportKind: 'member_directory_csv', domains: null, format: null, from: null, to: null,
  downloadExpiresAt: copies ? new Date(Date.now() + 3600000).toISOString() : null,
});
const network: typeof fetch = async (input, init) => {
  const name = String(input instanceof Request ? input.url : input).split('/').pop()!.split('?')[0]!;
  dispatches.push(name);
  const { signal } = init ?? {};
  const aborted = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
  if (signal?.aborted) throw aborted();
  calls.push({ name, signal });
  // What the server does it does, whether or not somebody still waits for the answer.
  const answer = (async () => {
    let body: unknown = { data: null };
    if (name === 'list_admin_approval_requests') body = { enabled: true, admins: 2, requests: [row()] };
    if (name === LOOKUP) body = { context: { organizationId: 'org', chapterId: 'chapter' } };
    if (name === EXPORT) body = { csv: 'Name\r\nAna', rowCount: 1 };
    if (name === DOWNLOAD) { copies -= 1; body = { csv: 'Name\r\nAna' }; }
    await holds[name];
    return Response.json(body);
  })();
  return Promise.race([answer, new Promise<never>((_, reject) => { signal?.addEventListener('abort', () => setTimeout(() => reject(aborted()), 0), { once: true }); })]);
};
const gate = () => { let open!: () => void; const held = new Promise<void>((resolve) => { open = resolve; }); return { held, open: () => act(async () => { open(); await turn(); }) }; };
const turn = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await turn(); });
const sent = (name: string) => calls.filter((call) => call.name === name).length;
let screen: Rendered | undefined;

beforeEach(() => {
  copies = 1; calls = []; dispatches = []; holds = {}; signInCheck = undefined; port.files.clear(); port.share.mockClear();
  coverShares(false, true, '');
  vi.stubGlobal('fetch', network);
  tokenCheck = undefined; onToken = undefined;
  const client = clientFor(network);
  port.writer = { userId: 'admin', client: async () => { await signInCheck; return client; }, session: async () => { await signInCheck; return { user: { id: 'admin' }, access_token: 'token' }; }, isCurrent: async () => true, check: async () => 'current' };
});
afterEach(async () => { vi.unstubAllGlobals(); await screen?.unmount(); screen = undefined; coverShares(false, true, ''); setPlatform('ios'); });

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an export that a sign-out stops (%s, %s)', (platform, language) => {
  const approval = adminApprovalText(language), contact = memberContactText(language);
  const page = () => screen!.container.textContent ?? '';
  const open = async (card: ReactNode) => { setPlatform(platform); port.language = language; screen = await render(card); await settle(); };
  const approvals = () => open(h(AdminApprovals, { chapters: [], offer: null, close: () => undefined, grantRef: { current: null } }));
  const button = () => [...screen!.container.querySelectorAll<HTMLElement>('[role="button"], button')].find((node) => node.getAttribute('aria-label')?.startsWith(`${approval('download')}:`))!;
  // The sign-out begins, stops what is on its way and then does not go through: the person stays.
  const startSignOut = () => act(async () => { await purgeAttachmentCacheForSignOut(); await turn(); });

  it('sends nothing when it is stopped during the check of the sign-in, reports no copy used, and downloads it on the next press', async () => {
    await approvals();
    const check = gate();
    signInCheck = check.held;
    await act(async () => { button().click(); await turn(); });
    await startSignOut();
    signInCheck = undefined;
    await check.open();
    await settle();
    expect(sent(DOWNLOAD)).toBe(0);
    expect(copies).toBe(1);
    expect(page()).toContain(approval('stopped'));
    expect(port.share).not.toHaveBeenCalled();
    await act(async () => { button().click(); await turn(); });
    await settle();
    expect(sent(DOWNLOAD)).toBe(1);
    expect(port.share).toHaveBeenCalledOnce();
    expect(page()).toContain(approval('copyUsed'));
    expect([...port.files.keys()]).toEqual([]);
  });

  it.each([DOWNLOAD, EXPORT])('stops %s in token lookup even when an unsent file refuses sign-out', async (name) => {
    if (name === DOWNLOAD) await approvals();
    else await open(h(MemberDirectoryExport, { organizationId: 'org', chapterId: null, language, onAsked: () => undefined }));
    const unsent = await createOpaqueAttachmentCacheFile('draft.txt');
    unsent.write('draft');
    const check = gate();
    // Let the directory lookup through and pause the actual export in the SDK.
    let tokens = 0;
    onToken = () => { if (++tokens === (name === DOWNLOAD ? 1 : 2)) tokenCheck = check.held; };
    try {
      if (name === DOWNLOAD) await act(async () => { button().click(); await turn(); });
      else await press(getExposed(screen!.container, contact('export.action')));
      await settle();
      expect(tokenCheck).toBe(check.held);
      const cleanup = gate();
      const releaseForSessionEnd = vi.fn(() => cleanup.held);
      const unregister = registerTaskAttachmentOwner({ releaseForSessionEnd });
      coverShares(true, false, undefined);
      const purge = purgeAttachmentCacheForSignOut().catch((error: unknown) => error);
      try {
        expect(releaseForSessionEnd).toHaveBeenCalledOnce();
        // The SDK has the token while sign-out is still waiting for task cleanup.
        await check.open();
        await settle();
        expect(dispatches).not.toContain(name);
      } finally {
        unregister();
        await cleanup.open();
        expect(await purge).toMatchObject({ unsentFile: true });
        coverShares(false, false, '');
      }
      expect(port.files.get(unsent.uri)).toBe(5);
      await settle();
      expect(dispatches).not.toContain(name);
      expect(sent(name)).toBe(0);
      expect(copies).toBe(1);
      expect(page()).toContain(name === DOWNLOAD ? approval('stopped') : contact('export.stopped'));
      expect(port.share).not.toHaveBeenCalled();
    } finally { await cleanupLocalURI(unsent.uri); }
  });

  it('says that it is not known, reads the list again and says what to do, when the server already had the request', async () => {
    await approvals();
    const answer = gate();
    holds[DOWNLOAD] = answer.held;
    await act(async () => { button().click(); await turn(); });
    expect(sent(DOWNLOAD)).toBe(1);
    const lists = sent('list_admin_approval_requests');
    await startSignOut();
    await settle();
    // The request is over at once; it does not wait for an answer nobody uses.
    expect(calls.find((call) => call.name === DOWNLOAD)?.signal?.aborted).toBe(true);
    expect(page()).toContain(approval('downloadUnknown'));
    expect(page()).not.toContain(approval('stopped'));
    expect(sent('list_admin_approval_requests')).toBe(lists + 1);
    expect(page()).toContain(approval('unavailable'));
    expect(button()).toBeUndefined();
    await answer.open();
    expect(port.share).not.toHaveBeenCalled();
    expect(sent(DOWNLOAD)).toBe(1);
  });

  it('says beside Download, also to the screen reader, that starting to sign out can cost the copy', async () => {
    await approvals();
    const words = language === 'es' ? /empiezas a cerrar sesión.*aunque la sesión siga abierta.*vuelve a pedir aprobación/u : /Starting to sign out.*even if you stay signed in.*request approval again/u;
    expect(page()).toMatch(words);
    expect(button().getAttribute('aria-label')).toMatch(words);
  });

  it.each([LOOKUP, EXPORT])('stops the worker list during %s, says so, and exports it on the next press', async (moment) => {
    await open(h(MemberDirectoryExport, { organizationId: 'org', chapterId: null, language, onAsked: () => undefined }));
    const held = gate();
    holds[moment] = held.held;
    await press(getExposed(screen!.container, contact('export.action')));
    await settle();
    expect(sent(moment)).toBe(1);
    await startSignOut();
    await settle();
    expect(page()).toContain(language === 'es'
      ? 'La exportación se detuvo antes de abrir el menú para guardar. Vuelve a exportar.'
      : 'Export stopped before the save menu opened. Export again.');
    expect(sent(EXPORT)).toBe(moment === LOOKUP ? 0 : 1);
    holds = {};
    await held.open();
    expect(sent(EXPORT)).toBe(moment === LOOKUP ? 0 : 1);
    expect(port.share).not.toHaveBeenCalled();
    await press(getExposed(screen!.container, contact('export.action')));
    await settle();
    expect(port.share).toHaveBeenCalledOnce();
    expect([...port.files.keys()]).toEqual([]);
  });
});
