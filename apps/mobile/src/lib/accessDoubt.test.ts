import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://case-test.invalid', supabasePublishableKey: 'sb_publishable_test' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { createCapturedSessionRpcClient } from '../services/supabase';
import { accessDoubted, doubtingRefusals, isCasePart, ofCasePart, onAccessDoubted } from './accessDoubt';

const doubts = vi.fn<() => void>();
let stop: () => void;
const session = { user: { id: 'officer-a' }, access_token: 'token' } as Session;
const reply = (body: unknown, status = 200, range?: string) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(range ? { 'content-range': range } : {}) } }));
beforeEach(() => { doubts.mockReset(); stop = onAccessDoubted(doubts); });
afterEach(() => { stop(); vi.unstubAllGlobals(); });

// Whatever is saved, now or later: the client notices it, not the card.
it.each([400, 401, 403, 404, 406, 409, 500, 503])('raises the doubt for any save the bound client is refused (%i)', async (status) => {
  reply({ code: 'X', message: 'no' }, status);
  await createCapturedSessionRpcClient(session).rpc('any_save_that_may_come', {});
  expect(doubts).toHaveBeenCalledOnce();
});

it('raises it when a save looks for its issue first and finds none, and not when it finds it', async () => {
  const look = () => createCapturedSessionRpcClient(session).from('member_cases').select('id').eq('id', 'case-1').maybeSingle();
  reply([{ id: 'case-1' }], 200, '0-0/*');
  await look();
  expect(doubts).not.toHaveBeenCalled();
  reply([], 200, '*/*');
  await look();
  expect(doubts).toHaveBeenCalledOnce();
});

it('raises none for a save that went through, an empty list of something else, or no answer', async () => {
  const client = createCapturedSessionRpcClient(session);
  reply({ ok: true });
  await client.rpc('any_save', {});
  reply([], 200, '*/*');
  await client.from('casework_reminders').select('id');
  await expect(doubtingRefusals(async () => { throw new TypeError('fetch failed'); })('https://case-test.invalid/rest/v1/rpc/x')).rejects.toThrow('fetch failed');
  expect(doubts).not.toHaveBeenCalled();
});

it('tells nobody once the page has gone', () => {
  stop();
  accessDoubted();
  expect(doubts).not.toHaveBeenCalled();
});

it('knows a refused part of an issue from a refused issue', () => {
  const part = { code: '42501' };
  expect(ofCasePart(part)).toBe(part);
  expect(isCasePart(part)).toBe(true);
  expect(isCasePart({ code: '42501' })).toBe(false);
  expect(isCasePart(null)).toBe(false);
});
