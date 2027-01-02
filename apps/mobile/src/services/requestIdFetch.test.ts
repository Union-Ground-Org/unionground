import { afterEach, describe, expect, it, vi } from 'vitest';

import { nativeTroubleshootingTrail, noteNativeScreen, setNativeErrorReportSender, setNativeTroubleshootingCapture, resetNativeTroubleshootingCaptureForTests } from './troubleshootingCapture';
import { nativeRandomUUID, nativeRequestIdFetch } from './requestIdFetch';
import { createFailClosedAuthFetch } from './authFetch';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

const ID = '0f3c2a4e-1111-4abc-8def-0123456789ab';
const GENERATED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const URL_X = 'https://example.invalid/rest/v1/rpc/x';
const HEADER = 'x-ug-request-id';

afterEach(() => {
  resetNativeTroubleshootingCaptureForTests();
  vi.unstubAllGlobals();
});

describe('native effective id', () => {
  const headers = { 'X-Ug-Request-Id': ID, apikey: 'fixture' };
  it.each<[string, string | Request, RequestInit | undefined, string]>([
    ['object', URL_X, { headers }, ID],
    ['Headers', URL_X, { headers: new Headers(headers) }, ID],
    ['tuples', URL_X, { headers: Object.entries(headers) }, ID],
    ['inherited', new Request(URL_X, { headers }), undefined, ID],
    ['override', new Request(URL_X, { headers: { [HEADER]: GENERATED } }), { headers }, ID],
    ['missing', URL_X, undefined, GENERATED],
    ['invalid', URL_X, { headers: { [HEADER]: 'invalid' } }, GENERATED],
    ['uppercase', URL_X, { headers: { [HEADER]: ID.toUpperCase() } }, GENERATED],
    ['duplicate', URL_X, { headers: { ...headers, [HEADER]: ID } }, GENERATED],
    ['empty override', new Request(URL_X, { headers }), { headers: {} }, GENERATED],
  ])('matches the transport for %s', async (kind, input, init, expected) => {
    noteNativeScreen('p.cases', kind);
    const randomUUID = vi.fn(() => GENERATED);
    vi.stubGlobal('crypto', { randomUUID });
    const transport = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    await nativeRequestIdFetch(transport)(input, init);
    expect(transport).toHaveBeenCalledTimes(1);
    const sent = new Headers(transport.mock.calls[0]?.[1]?.headers);
    expect(sent.get(HEADER)).toBe(expected);
    expect(nativeTroubleshootingTrail.snapshot().at(-1)?.request).toBe(expected);
    expect(randomUUID).toHaveBeenCalledTimes(expected === ID ? 0 : 1);
    if (expected === ID) expect(sent.get('apikey')).toBe('fixture');
  });

  it.each(['503', 'abort'])('keeps the supplied id through %s and a missing UUID source', async kind => {
    noteNativeScreen('p.messages', kind);
    vi.stubGlobal('crypto', { randomUUID: () => { throw new Error('no UUID'); } });
    const error = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    const result = kind === '503' ? Promise.resolve(new Response(null, { status: 503 })) : Promise.reject(error);
    const transport = vi.fn<typeof fetch>(() => result);
    const signal = new AbortController().signal;
    const init = { method: 'POST', headers, signal, body: '{}' };
    const call = nativeRequestIdFetch(transport)(URL_X, init);
    expect(call).toBe(result);
    if (kind === '503') await call;
    else await expect(call).rejects.toBe(error);
    expect(transport).toHaveBeenCalledExactlyOnceWith(URL_X, init);
    expect(nativeTroubleshootingTrail.snapshot().at(-1)?.request).toBe(ID);
  });
});

// #12625 part 2: the phone's Supabase calls carry a request id and keep the
// headers the client set. Hermes has no crypto.randomUUID, so the id falls
// back to expo-crypto, loaded only then.
describe('native dispatch boundary', () => {
  const backend = 'https://example.invalid';
  it.each(['init', 'Request'])('does not attribute pre-aborted Auth via %s', async kind => {
    const controller = new AbortController();
    controller.abort();
    const send = vi.fn<typeof fetch>();
    const report = vi.fn();
    noteNativeScreen('p.account', kind);
    setNativeErrorReportSender(report);
    setNativeTroubleshootingCapture(true);
    const guarded = nativeRequestIdFetch(createFailClosedAuthFetch(backend, send));
    const url = backend + '/auth/v1/user';
    const init = { signal: controller.signal };
    const call = kind === 'Request' ? guarded(new Request(url, init)) : guarded(url, init);
    await expect(call).rejects.toMatchObject({ name: 'AbortError', message: 'Account security request was interrupted.' });
    expect(send).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(nativeTroubleshootingTrail.snapshot().map(step => step.kind)).toEqual(['screen']);
  });

  it('preserves the captured writer refusal without claiming it was sent', async () => {
    noteNativeScreen('p.cases', 'staff');
    const refusal = new WriterSessionChanged();
    const local = createFailClosedAuthFetch(backend, async () => { throw refusal; });
    await expect(nativeRequestIdFetch(local)(URL_X)).rejects.toBe(refusal);
    expect(nativeTroubleshootingTrail.snapshot().map(step => step.kind)).toEqual(['screen']);
  });

  it('owns overlapping calls by initiating screen, independent of completion order', async () => {
    const report = vi.fn();
    noteNativeScreen('p.cases', 'login');
    setNativeErrorReportSender(report);
    setNativeTroubleshootingCapture(true);
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(done => { finish = done; });
    const transport = vi.fn<typeof fetch>().mockReturnValueOnce(pending).mockResolvedValueOnce(new Response(null, { status: 403 }));
    const request = nativeRequestIdFetch(transport);
    const first = request(URL_X);
    noteNativeScreen('p.home', 'login');
    await request(URL_X);
    finish(new Response(null, { status: 503 }));
    await first;
    const [a, b] = transport.mock.calls.map(call => new Headers(call[1]?.headers).get(HEADER));
    expect(nativeTroubleshootingTrail.snapshot().filter(step => step.kind === 'request-failed')).toMatchObject([
      { request: b, page: 'p.home', status: 403 }, { request: a, page: 'p.cases', status: 503 },
    ]);
    expect(nativeTroubleshootingTrail.page).toBe('p.home');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({ request: a, page: 'p.cases' });
  });

  it('keeps the budget on a refresh but retires it on a new login', async () => {
    const report = vi.fn();
    setNativeErrorReportSender(report);
    setNativeTroubleshootingCapture(true);
    const request = nativeRequestIdFetch(async () => new Response(null, { status: 503 }));
    noteNativeScreen('p.home', 'first');
    const uuid = nativeTroubleshootingTrail.session;
    await request(URL_X);
    noteNativeScreen('p.home', 'first');
    await request(URL_X);
    expect(nativeTroubleshootingTrail.session).toBe(uuid);
    expect(report).toHaveBeenCalledTimes(1);
    noteNativeScreen('p.home', 'second');
    await request(URL_X);
    expect(nativeTroubleshootingTrail.session).not.toBe(uuid);
    expect(report).toHaveBeenCalledTimes(2);
  });
});

describe('native request id fetch', () => {
  it('adds a request id to every call and keeps the other headers', async () => {
    const transport = vi.fn<typeof fetch>(async () => new Response('{}'));
    const wrapped = nativeRequestIdFetch(transport);
    await wrapped('https://example.supabase.co/rest/v1/rpc/x', { method: 'POST', headers: { apikey: 'k', 'X-Client-Info': 'unionground-expo/0.1' } });
    const init = transport.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers).toMatchObject({ apikey: 'k', 'X-Client-Info': 'unionground-expo/0.1' });
    expect(headers['x-ug-request-id']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('uses the platform UUID when there is one and loads expo-crypto only when there is not', () => {
    const load = vi.fn(() => ({ randomUUID: () => ID.toUpperCase() }));
    expect(nativeRandomUUID({ randomUUID: () => ID }, load)).toBe(ID);
    expect(load).not.toHaveBeenCalled();
    expect(nativeRandomUUID({}, load)).toBe(ID.toUpperCase());
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Every createClient(call in the app's own source, found by scanning, not
  // a fixed list (#12645): each one's options name the wrapper.
  it('wraps every Supabase client the app creates', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const nodeUrl = await import('node:url'); const NodeURL = nodeUrl.URL; const fileURLToPath = nodeUrl.fileURLToPath;
    const root = fileURLToPath(new NodeURL('../..', import.meta.url));
    const sources = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
    const clients: string[] = [];
    for (const file of [...sources(join(root, 'src')), ...sources(join(root, 'app'))]) {
      const source = readFileSync(file, 'utf8');
      let at = source.indexOf('createClient(');
      while (at !== -1) {
        const call = source.slice(at, at + 600);
        clients.push(file);
        expect(call, `${file}: a Supabase client without the request id wrapper`).toContain('nativeRequestIdFetch(');
        at = source.indexOf('createClient(', at + 1);
      }
    }
    expect(clients.length).toBeGreaterThanOrEqual(7);
  });
});

it.each(['signed-out', 'replacement-login', 'new-organization'])('drops a delayed native failure on %s', async next => {
  const sender = vi.fn();
  setNativeErrorReportSender(sender);
  setNativeTroubleshootingCapture(true);
  noteNativeScreen('p.cases', 'prior');
  let finish!: (value: Response) => void;
  const send = nativeRequestIdFetch(() => new Promise<Response>(done => { finish = done; }));
  const request = send('https://example.invalid/rest/v1/rpc/cases');
  noteNativeScreen('p.home', next);
  finish(new Response('{}', { status: 503 }));
  await request;
  expect(sender).not.toHaveBeenCalled();
  expect(nativeTroubleshootingTrail.snapshot()).toEqual([{ kind: 'screen', page: 'p.home', t: 0 }]);
  resetNativeTroubleshootingCaptureForTests();
});
