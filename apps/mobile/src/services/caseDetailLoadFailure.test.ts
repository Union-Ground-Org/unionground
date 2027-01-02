import { beforeEach, describe, expect, it, vi } from 'vitest';

// Ledger 1495 a: a case read that fails reaches the screen's words through the
// real Supabase client and loadCaseDetail, not a mocked rejection. Only the
// network under the client is a stand-in. The client's own retries of a read
// that got no answer are off here (they wait about seven seconds); the error
// they end with has the same shape.
type Answer = (url: string) => Promise<Response>;
const network = vi.hoisted(() => ({ answer: null as null | ((url: string) => Promise<Response>) }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const actual: typeof import('@supabase/supabase-js') = await importOriginal();
  return {
    ...actual,
    createClient: (url: string, key: string) => actual.createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      db: { retry: false },
      global: {
        fetch: (input: unknown) => {
          if (!network.answer) throw new Error('no network answer set');
          return network.answer(String(input));
        },
      },
    }),
  };
});
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://case-test.invalid', supabasePublishableKey: 'sb_publishable_test' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { caseIsOpen, getSupabaseClient, loadCaseDetail, loadMemberCaseExportTimeline } from './supabase';
import { isCasePart } from '../lib/accessDoubt';
import { caseDetailLoadError } from '../lib/caseDetailLoadError';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
// A gateway's own page, not PostgREST's JSON: no code, and words that on their
// own read like a dropped connection.
const CASE_ROW = { id: 'case-1', user_id: 'member-1', reference: 'GR-1', title: 'Overtime', deadline: null, case_type: 'Pay', step: 'filed', status: 'active', updated_at: '2026-12-10T12:00:00Z' };
const GATEWAY_PAGE = 'upstream request aborted: connection reset by peer';
const IPHONE_NO_ANSWER = 'fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)';

function answer(next: Answer) {
  network.answer = next;
}

async function failure(): Promise<unknown> {
  return loadCaseDetail('member-1', 'case-1').then(() => { throw new Error('the issue loaded'); }, (error: unknown) => error);
}

describe('an issue read that fails, through the real client and loadCaseDetail', () => {
  beforeEach(() => { network.answer = null; });

  it('reads a gateway 502 with no code as the server’s side, not a lost connection', async () => {
    answer(async (url) => url.includes('/member_cases?')
      ? new Response(GATEWAY_PAGE, { status: 502, statusText: 'Bad Gateway', headers: { 'content-type': 'text/plain' } })
      : json([]));
    const error = await failure();
    expect(error).toMatchObject({ status: 502, message: GATEWAY_PAGE });
    expect(error).not.toHaveProperty('code');
    expect(caseDetailLoadError(error)).toBe('This issue didn’t load. Try again.');
  });

  it('reads a 502 on the issue’s updates the same way', async () => {
    answer(async (url) => url.includes('/member_case_updates?')
      ? new Response(GATEWAY_PAGE, { status: 502, headers: { 'content-type': 'text/html' } })
      : json(url.includes('/member_cases?') ? [CASE_ROW] : null));
    const error = await failure();
    expect(error).toMatchObject({ status: 502, message: GATEWAY_PAGE });
    expect(isCasePart(error)).toBe(true);
    expect(caseDetailLoadError(error)).toBe('This issue didn’t load. Try again.');
  });

  // Only the row says whether a person may open the case, and it says so before any other part.
  it.each<[string, () => Promise<Response>]>([
    ['fail', async () => new Response(GATEWAY_PAGE, { status: 502 })], ['are refused', async () => json({ code: '42501', message: 'permission denied' }, 403)],
    ['never come', () => new Promise<Response>(() => undefined)],
  ])('says that there is no such issue also when its updates %s', async (_how, updates) => {
    answer(async (url) => (url.includes('/member_case_updates?') ? updates() : json([])));
    await expect(loadCaseDetail('member-1', 'case-1')).resolves.toBeNull();
    await expect(caseIsOpen('member-1', 'case-1', false)).resolves.toBe(false);
  });

  it.each(['member_case_updates', 'casework_deadlines', 'casework_step_transitions', 'member_case_outcomes'])('never takes a refused part (%s) for a refused issue', async (part) => {
    answer(async (url) => (url.includes(`/${part}?`) ? json({ code: '42501', message: 'permission denied' }, 403) : json(url.includes('/member_cases?') ? [CASE_ROW] : [])));
    const error = await failure();
    expect(isCasePart(error)).toBe(true);
    expect(caseDetailLoadError(error)).toBe('This issue didn’t load. Try again.');
    await expect(caseIsOpen('member-1', 'case-1', false)).resolves.toBe(true);
  });

  it('asks for the row alone, the person’s own unless they read it in a staff role', async () => {
    const asked: string[] = [];
    answer(async (url) => { asked.push(url); return json([CASE_ROW]); });
    await caseIsOpen('member-1', 'case-1', false);
    await caseIsOpen('officer-1', 'case-1', true);
    expect(asked.map((url) => new URL(url).search)).toEqual(['?select=id&id=eq.case-1&user_id=eq.member-1', '?select=id&id=eq.case-1']);
    answer(async () => json({ code: '42501', message: 'permission denied' }, 403));
    const refused: unknown = await caseIsOpen('member-1', 'case-1', false).catch((error: unknown) => error);
    expect(isCasePart(refused)).toBe(false);
    expect(caseDetailLoadError(refused)).toBe('Your account can’t open this issue.');
  });

  it('still reads a request that got no answer as a lost connection', async () => {
    answer(async () => { throw new Error(IPHONE_NO_ANSWER); });
    const error = await failure();
    expect(error).toMatchObject({ status: 0, code: '', message: `Error: ${IPHONE_NO_ANSWER}` });
    expect(caseDetailLoadError(error)).toBe('This issue didn’t load. Check your connection and try again.');
  });

  // Ledger 1506: the client puts any fetch that threw at status 0, so a
  // certificate refusal or a refused redirect there keeps the general words.
  it.each([
    'fetch failed: UnexpectedException: The certificate for this server is invalid. (at ExpoModulesCore/Promise.swift:56)',
    'fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.',
    "fetch failed: Redirect is not allowed when redirect mode is 'error'",
  ])('keeps a status-0 failure that is not the connection off the connection words: %s', async (words) => {
    answer(async () => { throw new Error(words); });
    const error = await failure();
    expect(error).toMatchObject({ status: 0, code: '', message: `Error: ${words}` });
    expect(caseDetailLoadError(error)).toBe('This issue didn’t load. Try again.');
  });

  it('keeps a refusal the server sent, with its code, as a refusal', async () => {
    answer(async (url) => url.includes('/member_cases?')
      ? json({ code: '42501', message: 'permission denied for table member_cases', details: null, hint: null }, 403)
      : json([]));
    const error = await failure();
    expect(error).toMatchObject({ status: 403, code: '42501' });
    expect(caseDetailLoadError(error)).toBe('Your account can’t open this issue.');
  });
});

it('requests the selected civil date and keeps it alongside staff updates in the issue detail', async () => {
  const created = '2026-12-17T00:30:00Z';
  const updates = [
    { id: 'staff', body: 'Staff update', occurred_on: null },
    { id: 'member', body: 'Worker note', occurred_on: '2024-02-29' },
  ];
  const reads: URL[] = [];
  answer(async input => {
    const url = new URL(input);
    reads.push(url);
    if (url.pathname.endsWith('/member_cases')) return json([{ id: 'case-1', user_id: 'member-1', status: 'active', updated_at: created }]);
    if (url.pathname.endsWith('/member_case_updates')) return json(updates.map(row => ({ ...row, case_id: 'case-1', created_at: created })));
    return json([]);
  });
  const detail = await loadCaseDetail('staff-1', 'case-1', true);
  expect(reads.find(url => url.pathname.endsWith('/member_case_updates'))?.searchParams.get('select')?.split(',')).toContain('occurred_on');
  expect(detail?.updates.map(({ id, occurredOn }) => [id, occurredOn])).toEqual([['staff', null], ['member', '2024-02-29']]);
});

describe('the complete worker export timeline', () => {
  type Note = { id: string; body: string; created_at: string; occurred_on: null };
  const INCOMPLETE = 'The complete issue timeline could not be read.';
  // Three timestamps, so every page boundary falls inside a run of ties.
  const note = (index: number, id = `note-${String(index).padStart(4, '0')}`): Note => ({
    id, body: `Note ${id}`, created_at: `2026-12-17T00:3${Math.floor(index / 400)}:00Z`, occurred_on: null,
  });
  let stored: Note[];
  beforeEach(() => { stored = Array.from({ length: 1001 }, (_, index) => note(index)); });
  const read = (current: () => boolean = () => true) => loadMemberCaseExportTimeline(getSupabaseClient()!, 'member-1', 'case-1', current);
  function page(rows: Note[], range?: string) {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (range) headers.set('content-range', range);
    return new Response(JSON.stringify(rows), { status: 206, headers });
  }
  // The table as it stands when each request arrives: the notes after the
  // request's cursor, in order, with the exact count of what that leaves.
  function serve(change?: (request: number) => void) {
    const cursors: Array<string | null> = [];
    answer(async input => {
      const { searchParams } = new URL(input);
      expect(searchParams.get('case_id')).toBe('eq.case-1');
      expect(searchParams.get('user_id')).toBe('eq.member-1');
      expect(searchParams.has('offset')).toBe(false);
      change?.(cursors.length);
      const cursor = searchParams.get('or');
      cursors.push(cursor);
      const after = cursor?.match(/^\(created_at\.gt\."([^"]+)",and\(created_at\.eq\."\1",id\.gt\."([^"]+)"\)\)$/);
      if (cursor && !after) throw new Error(`unexpected cursor ${cursor}`);
      const [, at = '', id = ''] = after ?? [];
      const left = stored
        .filter(row => !after || row.created_at > at || (row.created_at === at && row.id > id))
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      const limit = searchParams.get('limit');
      if (limit === null) return page([], `*/${left.length}`);
      expect(searchParams.get('order')).toBe('created_at.asc,id.asc');
      const rows = left.slice(0, Number(limit));
      return page(rows, `${rows.length ? `0-${rows.length - 1}` : '*'}/${left.length}`);
    });
    return cursors;
  }
  const afterNote = ({ id, created_at }: Note) => `(created_at.gt."${created_at}",and(created_at.eq."${created_at}",id.gt."${id}"))`;

  it('reads beyond the API cap, starting each page after the last note read, ties included', async () => {
    const cursors = serve();
    const expected = stored.map(({ body }) => body);
    expect((await read()).map(({ body }) => body)).toEqual(expected);
    // Three pages, then the closing count.
    expect(cursors).toEqual([null, afterNote(note(499)), afterNote(note(999)), null]);
  });

  it('reads a timeline that fits one page in one request', async () => {
    stored = stored.slice(0, 500);
    const cursors = serve();
    expect(await read()).toHaveLength(500);
    expect(cursors).toEqual([null]);
  });

  it.each<[string, () => void]>([
    ['a note removed from a page already read', () => { stored.splice(10, 1); }],
    ['a note backdated into a page already read', () => { stored.push(note(10, 'note-0010-late')); }],
    ['a note removed from a page not yet read', () => { stored.splice(700, 1); }],
    ['a note added after the notes already read', () => { stored.push(note(1001)); }],
    ['one note removed and one added, so the total stays the same', () => { stored.splice(10, 1); stored.push(note(1001)); }],
  ])('refuses a timeline that changes between pages: %s', async (_reason, change) => {
    const cursors = serve(request => { if (request === 1) change(); });
    await expect(read()).rejects.toThrow(INCOMPLETE);
    expect(cursors.length).toBeGreaterThan(1);
  });

  it.each(['unknown count', 'truncated page', 'repeated row'])('refuses a timeline with a %s', async reason => {
    let calls = 0;
    answer(async () => {
      if (reason === 'unknown count') return page(stored.slice(0, 500));
      if (reason === 'truncated page') return page(stored.slice(0, 499), '0-498/1001');
      if (calls++ === 0) return page(stored.slice(0, 500), '0-499/1001');
      return page(stored.slice(499, 999), '0-499/501');
    });
    await expect(read()).rejects.toThrow(INCOMPLETE);
  });

  it('stops before the next page once access changes', async () => {
    const cursors = serve();
    const current = vi.fn<() => boolean>().mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
    await expect(read(current)).rejects.toThrow('Issue timeline access changed.');
    expect(cursors).toEqual([null]);
  });
});
