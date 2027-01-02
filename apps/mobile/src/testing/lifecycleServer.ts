// The server edge for screen tests that mount the real AppProvider: one fake Supabase client
// (Auth + rpc) and the account reads fetchDashboard makes. Everything between
// this edge and the screens is the real provider, the real session resume
// (services/sessionResume), the real restriction check (lib/sessionRestriction),
// the real draft holder and the real root navigation hook.
import { vi } from 'vitest';

export type Reply = { data?: unknown; error?: { code: string; message?: string } | null };
type Handler = (args: Record<string, unknown>) => Promise<Reply> | Reply;
type AuthListener = (event: string, session: unknown) => void;

const b64 = (value: string) => Buffer.from(value).toString('base64url');
let rotation = 0;
export function accessToken(userID: string, sessionID: string, method: 'otp' | 'password') {
  rotation += 1;
  const payload = { sub: userID, session_id: sessionID, amr: [{ method, timestamp: 1_765_500_000 }], exp: 4_102_444_800, rotation };
  return `${b64('{"alg":"none"}')}.${b64(JSON.stringify(payload))}.sig${rotation}`;
}
export function sessionFor(userID: string, sessionID: string, method: 'otp' | 'password') {
  return {
    access_token: accessToken(userID, sessionID, method), refresh_token: `r-${rotation}`, token_type: 'bearer', expires_in: 3600, expires_at: 4_102_444_800,
    user: { id: userID, email: `${userID}@tamarack.example`, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-09-03T12:00:00.000Z' },
  };
}

export const server = {
  session: null as ReturnType<typeof sessionFor> | null,
  method: 'otp' as 'otp' | 'password',
  sessionID: '',
  listeners: new Set<AuthListener>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  handlers: {} as Record<string, Handler>,
  // The restriction check answers, one per check, in order; the last one repeats.
  restriction: [] as (() => Promise<Reply> | Reply)[],
  restrictionChecks: 0,
  storage: [] as string[],
  uuid: 0,
  getUserFails: 0,
};

export function reset(userID: string, sessionID: string, method: 'otp' | 'password') {
  server.method = method;
  server.sessionID = sessionID;
  server.session = sessionFor(userID, sessionID, method);
  server.listeners.clear();
  server.calls = [];
  server.restriction = [() => ({ data: { restricted: false, pinSession: false } })];
  server.restrictionChecks = 0;
  server.storage = [];
  server.uuid = 0;
  server.getUserFails = 0;
  server.handlers = {};
}

export async function rpc(name: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: Reply['error'] }> {
  server.calls.push({ name, args });
  if (name === 'get_my_session_restriction') {
    const index = Math.min(server.restrictionChecks, server.restriction.length - 1);
    server.restrictionChecks += 1;
    const reply = await server.restriction[index]!();
    return { data: reply.data ?? null, error: reply.error ?? null };
  }
  const handler = server.handlers[name];
  if (!handler) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
  const reply = await handler(args);
  return { data: reply.data ?? null, error: reply.error ?? null };
}

export const client = {
  auth: {
    getSession: async () => { server.calls.push({ name: 'auth.getSession', args: {} }); return { data: { session: server.session }, error: null }; },
    // A token rotation: the same server session (session_id), a new access token.
    refreshSession: async () => {
      server.calls.push({ name: 'auth.refresh', args: {} });
      if (!server.session) return { data: { session: null }, error: { code: 'refresh_token_not_found', status: 400, name: 'AuthApiError' } };
      server.session = { ...server.session, access_token: accessToken(server.session.user.id, server.sessionID, server.method) };
      // As supabase-js does: the rotation is announced to listeners first.
      for (const listener of [...server.listeners]) listener('TOKEN_REFRESHED', server.session);
      return { data: { session: server.session }, error: null };
    },
    getUser: async () => (server.calls.push({ name: 'auth.getUser', args: {} }), server.getUserFails > 0 ? (server.getUserFails -= 1, { data: { user: null }, error: { code: 'unexpected_failure', status: 503, name: 'AuthRetryableFetchError' } }) : { data: { user: server.session ? { id: server.session.user.id } : null }, error: null }),
    mfa: { getAuthenticatorAssuranceLevel: async () => (server.calls.push({ name: 'auth.aal', args: {} }), { data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }) },
    onAuthStateChange: (listener: AuthListener) => {
      server.listeners.add(listener);
      return { data: { subscription: { unsubscribe: () => { server.listeners.delete(listener); } } } };
    },
    startAutoRefresh: async () => undefined,
    stopAutoRefresh: async () => undefined,
    signOut: async () => ({ error: null }),
  },
  rpc: (name: string, args?: Record<string, unknown>) => rpc(name, args),
};

export function emitAuth(event: string, session: ReturnType<typeof sessionFor> | null) {
  server.session = session;
  for (const listener of [...server.listeners]) listener(event, session);
}

export const appState = {
  currentState: 'active' as string,
  listeners: new Set<(next: string) => void>(),
  addEventListener: (_type: string, listener: (next: string) => void) => {
    appState.listeners.add(listener);
    return { remove: () => { appState.listeners.delete(listener); } };
  },
};
export function setAppState(next: string) {
  appState.currentState = next;
  for (const listener of [...appState.listeners]) listener(next);
}

export const member = (userID: string) => ({
  member: { id: userID, chapterID: 'chapter-a', language: 'en', fullName: 'Tamarack Fixture', email: `${userID}@tamarack.example` },
  cases: [], conversations: [], notifications: [], weeklyActions: [],
});
export const memberships = [{ chapterID: 'chapter-a', organizationID: 'org-admin', name: 'Fixture campaign', region: null, selected: true, pinned: false, lastSelectedAt: null, joinedAt: '2026-09-03T12:00:00.000Z', roles: [], organizationRoles: [] }];
export const staffScope = { organizationID: 'org-admin', roles: [], chapterRoles: [], staffAuthorized: false };

export const fn = vi.fn;
