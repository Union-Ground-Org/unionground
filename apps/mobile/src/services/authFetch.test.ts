import { createClient, processLock } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readsAsNoAnswer } from '../lib/fetchNoAnswer';
import { authRequestFailureKind, createFailClosedAuthFetch, REST_REQUEST_BOUND_MS, REST_REQUEST_TIMED_OUT } from './authFetch';

const backend = 'https://auth-boundary.example.test';
afterEach(() => vi.useRealTimers());
function clientWith(status: number, guarded: boolean) {
  const transport = vi.fn(async () => new Response(JSON.stringify({ error_code: 'session_not_found', message: 'Session not found' }), { status }));
  return createClient(backend, 'public-test-key', {
    global: { fetch: guarded ? createFailClosedAuthFetch(backend, transport) : transport },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

describe('real pinned Auth SDK HTTP boundary', () => {
  it('releases a hung Auth transport within ten seconds even when it ignores abort', async () => {
    vi.useFakeTimers();
    let outcome = 'pending';
    let signal: AbortSignal | null | undefined;
    const transport = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => undefined);
    });
    void createFailClosedAuthFetch(backend, transport)(`${backend}/auth/v1/token`).then(
      () => { outcome = 'resolved'; },
      () => { outcome = 'rejected'; },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(outcome).toBe('rejected');
    expect(signal?.aborted).toBe(true);
  });

  it('preserves caller cancellation and discards a response arriving after cancellation', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    let respond!: (response: Response) => void;
    let signal: AbortSignal | null | undefined;
    const transport = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(resolve => { respond = resolve; });
    });
    const pending = createFailClosedAuthFetch(backend, transport)(new Request(`${backend}/auth/v1/user`, { signal: caller.signal }));
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    caller.abort();
    await rejected;
    expect(signal?.aborted).toBe(true);
    respond(new Response('{}'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start already-cancelled Auth work or time out storage requests', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    caller.abort();
    const transport = vi.fn(async () => new Response('{}'));
    const guarded = createFailClosedAuthFetch(backend, transport);
    await expect(guarded(`${backend}/auth/v1/user`, { signal: caller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(transport).not.toHaveBeenCalled();
    const init = { signal: new AbortController().signal };
    await guarded(`${backend}/storage/v1/object/attachments/a.pdf`, init);
    expect(transport).toHaveBeenCalledWith(`${backend}/storage/v1/object/attachments/a.pdf`, init);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the pinned SDK process lock so the next session check can recover', async () => {
    vi.useFakeTimers();
    const user = { id: 'test-member', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
    const token = [JSON.stringify({ alg: 'HS256' }), JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, session_id: '11111111-1111-4111-8111-111111111111' }), 'test-signature']
      .map(segment => Buffer.from(segment).toString('base64url')).join('.');
    let available = true;
    const transport = vi.fn(async () => {
      if (!available) return new Promise<Response>(() => undefined);
      return new Response(JSON.stringify({ access_token: token, refresh_token: 'local-test-refresh', expires_in: 3600, token_type: 'bearer', user }));
    });
    const client = createClient(backend, 'public-test-key', {
      global: { fetch: createFailClosedAuthFetch(backend, transport) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, lock: processLock },
    });
    expect((await client.auth.setSession({ access_token: token, refresh_token: 'local-test-refresh' })).error).toBeNull();
    available = false;
    const failed = client.auth.refreshSession();
    await vi.advanceTimersByTimeAsync(45_000);
    expect((await failed).error).not.toBeNull();
    available = true;
    // The pinned SDK retains a transient failure for a 60-second cooldown.
    await vi.advanceTimersByTimeAsync(60_000);
    const recovered = await client.auth.refreshSession();
    expect(recovered.error).toBeNull();
    expect(recovered.data.session?.user.id).toBe(user.id);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('reproduces the SDK rewriting an unguarded 507 to missing-session status 400', async () => {
    const { error } = await clientWith(507, false).auth.getUser('captured-access-token');
    expect(error?.name).toBe('AuthSessionMissingError');
    expect(error?.status).toBe(400);
  });
  it.each([500, 505, 507, 511, 599])('refuses outage %s before probe or revocation normalizes its body', async (status) => {
    const probe = clientWith(status, true);
    const { error } = await probe.auth.getUser('captured-access-token');
    expect(error).not.toBeNull();
    expect(error?.name).not.toBe('AuthSessionMissingError');
    const revoked = await probe.auth.admin.signOut('captured-access-token', 'local');
    expect(revoked.error).not.toBeNull();
    expect(revoked.error?.name).not.toBe('AuthSessionMissingError');
  });
  it.each(Array.from({ length: 100 }, (_, offset) => 400 + offset))(
    'keeps unreadable HTTP %i out of the outage classification', async (status) => {
      const transport = vi.fn(async () => new Response('{', { status }));
      const client = createClient(backend, 'public-test-key', {
        global: { fetch: createFailClosedAuthFetch(backend, transport) },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { error } = await client.auth.getUser('captured-access-token');
      expect(error?.name).toBe('AuthUnknownError');
      expect(authRequestFailureKind(error)).toBe(status === 429 ? 'rate-limited' : null);
      expect(transport).toHaveBeenCalledOnce();
      await client.auth.dispose?.();
    },
  );
  it('keeps a genuine non-5xx missing-session answer definitive', async () => {
    expect((await clientWith(403, true).auth.getUser('captured-access-token')).error?.name).toBe('AuthSessionMissingError');
  });
  it('preserves the original outage status without consuming its body', async () => {
    const response = new Response('private provider diagnostic', { status: 507 });
    const transport = vi.fn(async () => response);
    await expect(createFailClosedAuthFetch(backend, transport)(`${backend}/auth/v1/user`)).rejects.toMatchObject({ status: 507 });
    expect(response.bodyUsed).toBe(false);
  });
});

// Record 15119: a database request that never answers ends as a lost answer
// after a long bound, so a phone form that sent it shows its unconfirmed state
// with Discard instead of Saving... until the app restarts.
describe('bounded database requests', () => {
  const hung = () => {
    const seen: { signal?: AbortSignal | null } = {};
    const transport = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      seen.signal = init?.signal;
      return new Promise<Response>(() => undefined);
    });
    return { transport, seen };
  };

  it('ends a hung request at the bound as a no-answer TypeError and aborts the transport, even when it ignores abort', async () => {
    vi.useFakeTimers();
    const { transport, seen } = hung();
    let outcome: unknown = 'pending';
    void createFailClosedAuthFetch(backend, transport)(`${backend}/rest/v1/rpc/steward_add_case_note`, { method: 'POST' }).then(
      () => { outcome = 'resolved'; },
      (error: unknown) => { outcome = error; },
    );
    await vi.advanceTimersByTimeAsync(REST_REQUEST_BOUND_MS - 1);
    expect(outcome).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(TypeError);
    expect((outcome as Error).message).toBe(REST_REQUEST_TIMED_OUT);
    expect(readsAsNoAnswer((outcome as Error).message)).toBe(true);
    expect(seen.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends with the no-answer TypeError even when the transport rejects as soon as it is aborted', async () => {
    vi.useFakeTimers();
    const transport = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })); });
    }));
    let outcome: unknown = 'pending';
    void createFailClosedAuthFetch(backend, transport)(`${backend}/rest/v1/rpc/add_task_comment`, { method: 'POST' }).then(
      () => { outcome = 'resolved'; },
      (error: unknown) => { outcome = error; },
    );
    await vi.advanceTimersByTimeAsync(REST_REQUEST_BOUND_MS);
    expect(outcome).toBeInstanceOf(TypeError);
    expect((outcome as Error).message).toBe(REST_REQUEST_TIMED_OUT);
  });

  it('passes a slow answer that comes before the bound through unchanged', async () => {
    vi.useFakeTimers();
    let respond!: (response: Response) => void;
    const transport = vi.fn(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const pending = createFailClosedAuthFetch(backend, transport)(`${backend}/rest/v1/rpc/open_member_case`, { method: 'POST' });
    await vi.advanceTimersByTimeAsync(60_000);
    respond(new Response('{"id":"case-1"}', { status: 200 }));
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'case-1' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('forwards the caller\'s cancellation to the transport', async () => {
    vi.useFakeTimers();
    const { transport, seen } = hung();
    const caller = new AbortController();
    void createFailClosedAuthFetch(backend, transport)(`${backend}/rest/v1/members`, { signal: caller.signal }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.signal?.aborted).toBe(false);
    caller.abort();
    expect(seen.signal?.aborted).toBe(true);
  });

  it('gives the pinned client a no-answer error, never a refusal, for a hung RPC', async () => {
    vi.useFakeTimers();
    const { transport } = hung();
    const client = createClient(backend, 'public-test-key', {
      global: { fetch: createFailClosedAuthFetch(backend, transport) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const pending = client.rpc('steward_add_case_note', { p_case_id: 'case-1', p_body: 'Called back.' }).then((reply) => reply);
    // The client reads its session before it sends; start the clock at the send.
    for (let turn = 0; turn < 100 && transport.mock.calls.length === 0; turn += 1) await vi.advanceTimersByTimeAsync(10);
    expect(transport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REST_REQUEST_BOUND_MS);
    const reply = await pending;
    expect(reply).toMatchObject({ data: null, status: 0 });
    expect(reply.error?.code ?? '').toBe('');
    expect(readsAsNoAnswer(reply.error?.message ?? '')).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
