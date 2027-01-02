// @vitest-environment jsdom
// #16924 on the real AppProvider, its real sign-out, the real file services and
// the real clean-up: a file somebody opened is still loading and never arrives.
// Only the phone's own modules and the server are stand-ins.
import * as harness from '../testing/lifecycleServer';
import * as phoneModules from '../testing/lifecycleMocks';
import { createHash } from 'node:crypto';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { coverShares } from '../lib/coveredShares';
import { localizeSignOutMessage } from '../services/signOutFailure';

const phone = { files: new Map<string, number>(), writes: 0, uuid: 0, share: vi.fn(async () => undefined) };
vi.doMock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, CryptoEncoding: { HEX: 'hex' },
  randomUUID: () => `${String(++phone.uuid).padStart(8, '0')}-1111-4111-8111-111111111111`, digestStringAsync: async (_algorithm: string, data: string) => createHash('sha256').update(data, 'utf8').digest('hex'), getRandomBytes: (count: number) => new Uint8Array(count) }));
vi.doMock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: phone.share }));
vi.doMock('expo-image-picker', () => ({ getPendingResultAsync: async () => null }));
vi.doMock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    get exists() { return phone.files.has(this.uri); }
    get size() { return phone.files.get(this.uri) ?? 0; }
    create() { phone.writes += 1; phone.files.set(this.uri, 0); }
    write(content: string | Uint8Array) { phone.writes += 1; phone.files.set(this.uri, content.length); }
    delete() { phone.files.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    exists = true;
    create() { /* always there */ }
    delete() { /* emptied by its files */ }
    list() { return [...phone.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri)); }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' }, document: { uri: 'file:///document' } } };
});

const { AppProvider, useApp } = await import('./AppProvider');
const { cleanupLocalURI, createOpaqueAttachmentCacheFile, openAuthorizedAttachment } = await import('../services/attachments');

const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const LOGIN = '6f1a2b3c-0000-4000-8000-0000000000a1';
const FILE = '55555555-5555-4555-8555-555555555555';
const TASK = '66666666-6666-4666-8666-666666666666';
let screen: Rendered | undefined;
let app: ReturnType<typeof useApp>;
let arrive: () => void = () => undefined;
let asked = false;
const Page = () => { app = useApp(); return null; };
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function openTaskFile() {
  const row = { id: FILE, task_id: TASK, bucket_id: 'chapter-task-files', object_name: 'private/file.pdf', filename: 'schedule.pdf', mime_type: 'application/pdf', size_bytes: 3, created_at: '2026-12-31T05:00:00Z' };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error: null }) };
  const writer = stubSessionWriter(() => ({ auth: { getSession: async () => ({ data: { session: harness.server.session } }) }, from: () => query }), PERSON);
  const opened = { ended: false };
  void openAuthorizedAttachment({ kind: 'task', id: TASK }, FILE, writer, 'Open').then(() => { opened.ended = true; }, () => { opened.ended = true; });
  return opened;
}

beforeEach(async () => {
  vi.useFakeTimers();
  phone.files.clear(); phone.writes = 0; phone.share.mockClear(); asked = false;
  phoneModules.ui.language = 'en';
  vi.stubGlobal('fetch', vi.fn((url: unknown, init?: RequestInit) => {
    const address = String(url instanceof Request ? url.url : url);
    if (address.includes('/auth/v1/user')) return Promise.resolve(new Response(JSON.stringify({ id: PERSON, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }), { headers: { 'content-type': 'application/json' } }));
    if (address.includes('/auth/v1/logout')) return Promise.resolve(new Response(null, { status: 204 }));
    if (!address.includes('/storage/')) return new Promise<Response>(() => undefined);
    asked = true;
    // The download hangs. The phone's network ends it only when it is told to stop.
    return new Promise<Response>((resolve, reject) => {
      arrive = () => resolve(new Response(new Uint8Array([1, 2, 3])));
      init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
    });
  }));
  harness.reset(PERSON, LOGIN, 'password');
  Object.assign(harness.server.handlers, { delete_my_native_push_installation: () => ({ data: true }), prepare_my_signout: () => ({ data: { serverCleanupComplete: true } }) });
  coverShares(false, true, '');
  screen = await render(h(AppProvider, null, h(Page)));
  await pass(200);
  expect(app.mode).toBe('authenticated');
});
afterEach(async () => { await screen?.unmount(); screen = undefined; coverShares(false, true, ''); harness.appState.listeners.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('Sign out on %s', (platform) => {
  beforeEach(() => { setPlatform(platform); });

  it.each(['Settings', 'the lock page'])('from %s signs out while an opened file is still loading; the late file leaves nothing', async (from) => {
    const opened = openTaskFile();
    await pass(50);
    expect(asked).toBe(true);
    // The lock lies over the page; the download under it goes on.
    if (from === 'the lock page') coverShares(true, false, undefined);
    await act(async () => { void app.signOut(); });
    await pass(1_000);
    // This test's phone has no offline store, so only that clean-up may still be named.
    expect(app.signOutError ?? '').not.toContain('still signed in');
    expect(app.mode).toBe('signedOut');
    expect(app.session).toBeNull();
    expect(harness.server.calls.map((call) => call.name)).toContain('prepare_my_signout');
    arrive();
    coverShares(false, false, undefined);
    await pass(1_000);
    await vi.waitFor(() => expect(opened.ended).toBe(true));
    expect(phone.writes).toBe(0);
    expect([...phone.files.keys()]).toEqual([]);
    expect(phone.share).not.toHaveBeenCalled();
  });

  it('says what helps in English and Spanish when a chosen file is not sent yet, and signs out once it is gone', async () => {
    const chosen = await createOpaqueAttachmentCacheFile('photo.jpg');
    chosen.write(new Uint8Array([1]));
    await act(async () => { void app.signOut(); });
    await pass(1_000);
    expect(app.mode).toBe('authenticated');
    expect(app.signOutBusy).toBe(false);
    expect(app.signOutError).toContain('a file you chose is not sent yet. Send it or discard it');
    expect(localizeSignOutMessage(app.signOutError!, (text) => nativeCatalogLabel('es', text))).toContain('Envíalo o descártalo donde lo agregaste');
    expect([...phone.files.keys()]).toEqual([chosen.uri]);
    expect(harness.server.calls.map((call) => call.name)).not.toContain('prepare_my_signout');
    await cleanupLocalURI(chosen.uri);
    await act(async () => { void app.signOut(); });
    await pass(1_000);
    expect(app.mode).toBe('signedOut');
  });
});
