import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { meetingRefusal } from '../services/chapterMeetings';
import { demoPracticeFetch, isDemoPractice, isDemoVisitorToken, madeAsPractice, onDemoPractice, tellDemoPractice } from './demoPracticeAnswer';
import { isAuthoritativeReadRefusal, isReadRefusal } from './readRefusal';

const ROOT = 'https://fixture.invalid';
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
let login = 0;
const token = (email: string) => { login += 1; return `${b64({})}.${b64({ email, session_id: `00000000-0000-4000-8000-${String(login).padStart(12, '0')}`, user_metadata: { email: VISITORS[0] } })}.sig`; };
const VISITORS = samplePersonas().map((persona) => persona.email);
const ORDINARY = ['a.member@example.org', 'someone@loadtest.example.com', 'marcus.greene@loadtest.example.com.example.org'];
const PRACTICE = { code: '42501', message: 'practice only for a shared demo person', details: null, hint: 'shared-demo-practice-only' };
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const said = vi.fn();
let stop: () => void;
beforeEach(() => { said.mockReset(); stop = onDemoPractice(said); });
afterEach(() => { stop(); });

// The real client over a network that gives one answer to everything.
const clientOf = (bearer: string, answer: () => Response) => createClient(ROOT, 'publishable', {
  accessToken: async () => bearer, global: { fetch: demoPracticeFetch(ROOT, async () => answer()) },
});
const KINDS = [
  ['a function', (c: ReturnType<typeof clientOf>) => c.rpc('submit_form', { p_words: 'x' }), () => json(PRACTICE, 403)],
  ['a table', (c: ReturnType<typeof clientOf>) => c.from('member_intake_reports').insert({ title: 'x' }), () => json(PRACTICE, 403)],
  ['an uploaded file', (c: ReturnType<typeof clientOf>) => c.storage.from('private').upload('a/b.pdf', new Blob(['x'])), () => json({ statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }, 400)],
  ['a removed file', (c: ReturnType<typeof clientOf>) => c.storage.from('private').remove(['a/b.pdf']), () => json({ message: 'no' }, 403)],
] as const;

describe('a practice answer of the shared demo', () => {
  it.each(KINDS)('is heard for %s of every demo person, and reaches its caller whole', async (_kind, act, answer) => {
    for (const email of VISITORS) {
      said.mockReset();
      const { error } = await act(clientOf(token(email), answer));
      expect(said).toHaveBeenCalledTimes(1);
      const sent = await answer().json() as { message: string };
      expect(error).toMatchObject({ message: sent.message });
    }
  });

  it.each(KINDS)('is never heard for %s of anybody else, whatever the answer says', async (_kind, act, answer) => {
    for (const email of ORDINARY) expect((await act(clientOf(token(email), answer))).error).not.toBeNull();
    expect((await act(clientOf('not-a-token', answer))).error).not.toBeNull();
    expect(said).not.toHaveBeenCalled();
  });

  it.each([
    ['another refusal', () => json({ ...PRACTICE, hint: null }, 403)],
    ['another code', () => json({ ...PRACTICE, code: 'P0001' }, 400)],
    ['a gateway page', () => new Response('<html>shared-demo-practice-only</html>', { status: 502 })],
    ['a success', () => json({ id: 1 }, 200)],
  ])('is not heard for %s', async (_name, answer) => {
    await clientOf(token(VISITORS[0]!), answer).rpc('submit_form', {});
    expect(said).not.toHaveBeenCalled();
  });

  it('is not heard for a read, a file that is only opened, or another server', async () => {
    const bearer = token(VISITORS[0]!);
    await clientOf(bearer, () => json(PRACTICE, 403)).from('chapter_threads').select('id');
    await clientOf(bearer, () => json({ statusCode: '403' }, 400)).storage.from('private').createSignedUrl('a', 60);
    await demoPracticeFetch<typeof fetch>(ROOT, async () => json(PRACTICE, 403))('https://other.invalid/rest/v1/rpc/x', { method: 'POST', headers: { Authorization: `Bearer ${bearer}` } });
    expect(said).not.toHaveBeenCalled();
  });

  it('is said once per sign-in for a form that saves itself, and each time for what a person presses', async () => {
    const bearer = token(VISITORS[0]!);
    const client = clientOf(bearer, () => json(PRACTICE, 403));
    for (let press = 0; press < 3; press += 1) await client.rpc('save_form_draft', {});
    expect(said).toHaveBeenCalledTimes(1);
    for (let press = 0; press < 3; press += 1) await client.rpc('submit_form', {});
    expect(said).toHaveBeenCalledTimes(4);
    await clientOf(token(VISITORS[0]!), () => json(PRACTICE, 403)).rpc('save_form_draft', {});
    expect(said).toHaveBeenCalledTimes(5);
  });

  it('is heard from the encrypted route by the same rule', () => {
    tellDemoPractice(PRACTICE, token(VISITORS[0]!), '/rpc/save_sealed_form_draft');
    expect(said).toHaveBeenCalledTimes(1);
    tellDemoPractice(PRACTICE, token(ORDINARY[0]!), '/rpc/save_sealed_form_draft');
    tellDemoPractice(PRACTICE, null, '/rpc/save_sealed_form_draft');
    tellDemoPractice({ code: 'SENSITIVE_DATA_UNAVAILABLE' }, token(VISITORS[0]!), '/rpc/save_sealed_form_draft');
    tellDemoPractice(null, token(VISITORS[0]!), '/rpc/save_sealed_form_draft');
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('knows a demo person by the sign-in address alone, never by the profile somebody wrote', () => {
    for (const email of VISITORS) expect(isDemoVisitorToken(token(email))).toBe(true);
    for (const email of ORDINARY) expect(isDemoVisitorToken(token(email))).toBe(false);
  });
});

it('remembers what one visit made as practice, for that visit and that save alone', async () => {
  const name = 'submit_organization_survey_session';
  const visit = token(VISITORS[0]!);
  const next = token(VISITORS[0]!);
  const made = (bearer: string, call = name) => madeAsPractice({ access_token: bearer }, call);
  expect(made(visit)).toBe(false);
  await clientOf(visit, () => json({}, 200)).rpc(name, {});
  expect(made(visit)).toBe(true);
  expect([made(visit, 'save_pulse_chart'), made(next), made(token(ORDINARY[0]!)), madeAsPractice(null, name)]).toEqual([false, false, false, false]);
});

describe('a demo visitor\'s writes that would leave words behind', () => {
  // Every write the phones answer themselves, read from the file.
  const HERE = [...readFileSync(fileURLToPath(new URL('./demoPracticeAnswer.ts', import.meta.url)), 'utf8').split('new Set([')[1]!.split(']')[0]!.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]!);

  it('never leave the phone, for every demo person, and name nothing but practice', async () => {
    expect(HERE.length).toBeGreaterThan(30);
    for (const email of VISITORS) {
      const network = vi.fn(async () => json({}, 200));
      const client = createClient(ROOT, 'publishable', { accessToken: async () => token(email), global: { fetch: demoPracticeFetch(ROOT, network) } });
      said.mockReset();
      for (const name of HERE) expect([name, (await client.rpc(name, { p_words: 'typed' })).error]).toEqual([name, expect.objectContaining({ code: '42501', hint: 'shared-demo-practice-only' })]);
      for (const table of ['chapter_threads', 'chapter_thread_posts']) expect((await client.from(table).insert({ body: 'typed' })).error).toMatchObject({ code: '42501', hint: 'shared-demo-practice-only' });
      expect(network).not.toHaveBeenCalled();
      expect(said).toHaveBeenCalledTimes(HERE.length + 2);
      expect((await client.from('chapter_threads').select('id')).error).toBeNull();
      expect(network).toHaveBeenCalledTimes(1);
    }
  });

  it('go out unchanged for everybody else', async () => {
    for (const email of ORDINARY) {
      const network = vi.fn(async () => json({}, 200));
      const client = createClient(ROOT, 'publishable', { accessToken: async () => token(email), global: { fetch: demoPracticeFetch(ROOT, network) } });
      for (const name of HERE) expect((await client.rpc(name, { p_words: 'typed' })).error).toBeNull();
      expect(network).toHaveBeenCalledTimes(HERE.length);
      expect(said).not.toHaveBeenCalled();
    }
  });

  it('are no lost access to a screen, however the answer was wrapped', () => {
    const wrapped = Object.assign(new Error('x'), { code: 'not_authorized', cause: PRACTICE });
    for (const answer of [PRACTICE, wrapped]) {
      expect(isDemoPractice(answer)).toBe(true);
      expect(isReadRefusal(answer)).toBe(false);
      expect(isAuthoritativeReadRefusal(answer)).toBe(false);
    }
    const refused = { ...PRACTICE, hint: null };
    expect(isDemoPractice(refused)).toBe(false);
    expect(isAuthoritativeReadRefusal(refused)).toBe(true);
    expect(meetingRefusal(PRACTICE)).toBeNull();
    expect(meetingRefusal(refused)).toBe('role');
  });
});
