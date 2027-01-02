// Part B of record 9254: extracted without changing assertions from businessWriters.session.test.ts
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Only Part B families retained; all selected cases keep their original assertions. Part A cases already shipped independently.
import { processLock, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Exercise the pinned SDK and its real Auth lock. These are local fake
// transports; no hosted database, user content or real token is involved.
type SupabaseSdk = typeof import('@supabase/supabase-js');
const port = vi.hoisted(() => ({
  shared: null as SupabaseClient | null,
  fetch: null as null | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../state/useAppActive', () => ({ useAppActive: () => true }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { releaseEnvironment: 'development' } } } }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, compassNetworkEnabled: true, supabaseUrl: 'https://business-writer-test.invalid', supabasePublishableKey: 'sb_publishable_test', portalApiOrigin: 'https://portal-test.invalid' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
vi.mock('@supabase/supabase-js', async (original) => {
  const sdk = await original<SupabaseSdk>();
  return { ...sdk, createClient: (...args: Parameters<typeof sdk.createClient>) => args[2]?.accessToken
    ? sdk.createClient(args[0], args[1], { ...args[2], global: { ...args[2].global, fetch: (input: RequestInfo | URL, init?: RequestInit) => port.fetch!(input, init) } })
    : port.shared };
});

import { captureSessionWriter, type MobileSessionWriter } from './supabase';

import { completeStaffOnboardingStep, markStaffOnboardingStep, finishStaffGuide } from '../features/guideLayers/staffGuidesData';
import { sendBeHeardReport } from './beHeard';
import * as business from './supabase';
import { saveMobileAppointmentWindows, saveMobileAppointmentAccepting, bookMobileAppointment } from './appointmentBooking';
import { createMobileChapterMeeting } from './chapterMeetings';
import { createMeetingArgs } from '../lib/chapterMeeting';
import { saveMobileCampaignDraft, changeCampaign } from './campaignRegistry';
import { emptyCampaignDraft, saveCampaignDraftArgs } from '../lib/campaignDraft';
import { saveTaskEdits } from './taskEditing';
import { saveMobileSurveySession, submitMobileSurveySession } from './memberSurveys';
import { evaluateNativePulse, respondNativePulse } from './contextualPulse';
import { setMobileEventRsvp, checkInMobileEvent, scanMobileEventCheckin, saveMobileRightsProgress, requestMobileSteward, markMobileBroadcastRead } from './livedIn';
import { saveNativeOrganizationWorkload, saveNativeUnitOverrides, saveNativeChapterUnitSettings, saveNativeUnitWorkload, type UnitWorkspace } from './unitSettings';
import { claimMobileChapterLeadership, withdrawMobileLeadershipClaim } from './governance';
import { saveMyProfilePhone } from './profileDetails';

import { triageStewardRequest, reviewStewardForm, sendChapterBroadcast } from './stewardDeskSections';
import { createMobileConnectionAdapter } from './chapterConnections';
import { bindBusinessApi } from './businessWriters';
import { createQaRpcAdapter } from '../lib/mi1QaShared';
import { createPayRpcAdapter } from '../lib/mi1PayShared';
import { createMemberSupportAdapter } from '../../../../src/features/memberSupport/adapter.js';

import { reviewOrganizationStartSwitches, saveOrganizationStartContacts, acknowledgeOrganizationStartCelebration } from '../features/guideLayers/guideLayersData';

vi.mock('expo-crypto', () => ({ randomUUID: () => '33333333-3333-4333-8333-333333333333' }));
vi.mock('expo-secure-store', () => ({}));

const owner = '11111111-1111-4111-8111-111111111111';
const replacement = '22222222-2222-4222-8222-222222222222';
const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const token = (sub: string, nonce = 'initial') => [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub, exp: 9999999999, role: 'authenticated', nonce }), 'sig0'].join('.');
const ownerToken = token(owner);
const replacementToken = token(replacement);
const renewedToken = token(owner, 'renewed');
const emptyEffective = { workload: [], forms: [], templates: [], capabilities: {} };
const unitWorkspace: UnitWorkspace = {
  actorId: owner, chapterId: owner, units: [], unitId: owner, canSetChapter: true,
  allowed: {}, defaults: emptyEffective, effective: emptyEffective, organizationDefaults: emptyEffective,
  chapterOverrides: {}, overrides: {}, chapterVersion: 1, unitVersion: 1,
  formChoices: [], templateChoices: [], audit: [],
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
let requested = deferred<void>();
let replacementUser = deferred<Response>();
let writes: { path: string; actor: string }[] = [];
let afterWrite: null | (() => Promise<void>) = null;

beforeEach(async () => {
  requested = deferred<void>(); replacementUser = deferred<Response>(); writes = []; afterWrite = null;
  port.fetch = async (input, init) => {
    if (init?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    const url = String(input);
    const authorization = new Headers(init?.headers).get('Authorization');
    if (url.endsWith('/auth/v1/user')) {
      if (authorization === `Bearer ${replacementToken}`) { requested.resolve(); return replacementUser.promise; }
      return json({ id: owner, aud: 'authenticated', role: 'authenticated' });
    }
    if (url.includes('/auth/v1/token')) return json({ access_token: renewedToken, refresh_token: 'owner-refresh', token_type: 'bearer', expires_in: 3600, user: { id: owner, aud: 'authenticated', role: 'authenticated' } });
    const actor = authorization === `Bearer ${ownerToken}` ? 'owner' : authorization === `Bearer ${renewedToken}` ? 'owner-renewed' : authorization === `Bearer ${replacementToken}` ? 'replacement' : 'unknown';
    writes.push({ path: new URL(url).pathname, actor });
    if (afterWrite) { const callback = afterWrite; afterWrite = null; await callback(); }
    if (url.endsWith('/casework_decide_deadline_extension')) return json({ status: 'approved' });
    if (url.endsWith('/update_chapter_task_fields')) return json({ id: owner, title: 'Follow up', updated_at: '2026-11-19T20:00:00Z' });
    if (url.endsWith('/scan_event_checkin')) return json({ checkedIn: true, memberUserId: owner, memberName: 'Worker', alreadyCheckedIn: false, memberAwardedPoints: 0, scannerAwardedPoints: 0 });
    if (url.endsWith('/save_unit_settings') || url.endsWith('/save_chapter_unit_settings')) return json(unitWorkspace);
    if (url.endsWith('/api/sensitive-content')) return json({ data: { id: owner } });
    if (url.includes('/rest/v1/member_notifications')) return json({ id: owner, title: 'Campaign news', body: 'An update', kind: 'general', read_at: '2026-11-19T20:00:00Z', created_at: '2026-11-19T19:00:00Z' });
    return json({ ok: true, receiptCode: 'receipt-confirmed', voteId: owner, id: owner });
  };
  const sdk = await vi.importActual<SupabaseSdk>('@supabase/supabase-js');
  port.shared ??= sdk.createClient('https://business-writer-test.invalid', 'sb_publishable_test', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, lock: processLock },
    global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => port.fetch!(input, init) },
  });
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => port.fetch!(input, init));
  expect((await port.shared.auth.setSession({ access_token: ownerToken, refresh_token: 'owner-refresh' })).error).toBeNull();
});
afterEach(() => vi.unstubAllGlobals());

async function prepare() {
  const session = (await port.shared!.auth.getSession()).data.session;
  expect(session?.user.id).toBe(owner);
  return { session: session as Session, writer: captureSessionWriter(session) };
}
async function holdReplacement() {
  const pending = port.shared!.auth.setSession({ access_token: replacementToken, refresh_token: 'replacement-refresh' });
  await requested.promise;
  return async () => { replacementUser.resolve(json({ id: replacement, aud: 'authenticated', role: 'authenticated' })); await pending; };
}
function duesHttpToken(session: Session, writer: MobileSessionWriter): () => Promise<string | null> {
  const path = new URL('../features/DuesScreen.tsx', import.meta.url);
  const file = ts.createSourceFile(path.pathname, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let getter: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'getAccessToken') getter = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(file); if (!getter) throw new Error('Missing phone HTTP token boundary');
  const code = ts.transpileModule(`const getToken = ${getter.getText(file)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const make = new Function('session', 'writer', `${code}\nreturn getToken;`) as (session: Session, writer: MobileSessionWriter) => () => Promise<string | null>;
  return make(session, writer);
}
const families: [string, (writer: MobileSessionWriter, session: Session) => Promise<unknown>][] = [
['Be heard report', (writer) => sendBeHeardReport(writer, { category: 'question', title: 'Schedule question', details: 'Please explain the schedule.' })],
['one-on-one windows', (writer) => saveMobileAppointmentWindows(writer, [])],
['one-on-one availability', (writer) => saveMobileAppointmentAccepting(writer, true)],
['one-on-one booking', (writer) => bookMobileAppointment(writer, { type: 'office_hours', duration: 30, startsAt: '2026-12-01T15:00:00Z', place: '', stewardId: null })],
['campaign meeting', (writer) => createMobileChapterMeeting(writer, createMeetingArgs({ title: 'Meeting', startsAt: new Date('2026-12-01T15:00:00Z'), lengthMinutes: 30, location: 'Hall', summary: 'Campaign meeting', checkIn: false }, owner, null, 'America/New_York'))],
['campaign draft', (writer) => saveMobileCampaignDraft(writer, saveCampaignDraftArgs(emptyCampaignDraft(new Date('2026-12-01'), 'chapter')))],
['campaign transition', (writer) => changeCampaign(writer, 'publish', { id: owner, kind: 'ballot' })],
['task editing', (writer) => saveTaskEdits(writer, { id: owner, title: 'Follow up', assigneeId: null, assigneeName: '', startDate: null, dueDate: null, updatedAt: '2026-11-19T20:00:00Z' }, { title: 'Follow up', assigneeId: null, dueDate: null })],
['survey save', (writer) => saveMobileSurveySession(writer, owner, {})],
['survey submit', (writer) => submitMobileSurveySession(writer, owner, {})],
['pulse evaluation', (writer) => evaluateNativePulse(writer, 'rights.page', 30, 50)],
['pulse response', (writer) => respondNativePulse(writer, owner, 'yes', false)],
['meeting RSVP', (writer) => setMobileEventRsvp(writer, owner, 'going')],
['meeting code check-in', (writer) => checkInMobileEvent(writer, owner, 'ABCDE')],
['meeting scan check-in', (writer) => scanMobileEventCheckin(writer, owner, 'code')],
['rights progress', (writer) => saveMobileRightsProgress(writer, owner, [0])],
['committee member request', (writer) => requestMobileSteward(writer, owner)],
['broadcast read receipt', (writer) => markMobileBroadcastRead(writer, owner)],
['committee member notice', (writer) => sendChapterBroadcast(writer, 'Campaign meeting', 'Our campaign will meet.', { kind: 'chapter', value: 'chapter', chapterId: owner, name: '' }, 'en')],
['ballot', (writer) => business.submitMobileBallotVote(writer, owner, owner)],
['Q&A factory', (writer) => bindBusinessApi(port.shared!, writer, createQaRpcAdapter, []).ask({ title: 'Schedule question', body: 'Please explain the schedule.', idempotencyKey: owner })]
];

const unboundWriters: [string, typeof requestMobileSteward | typeof markMobileBroadcastRead | typeof business.setNotificationReadState | typeof business.recordMobileFeaturePageView][] = [
['steward request', requestMobileSteward],
['broadcast receipt', markMobileBroadcastRead]
];
it.each(unboundWriters)('%s fails closed for an unbound JavaScript caller', async (_name, write) => {
  await expect(Reflect.apply(write, undefined, [])).rejects.toThrow();
  expect(writes).toEqual([]);
});

it.each(families)('%s refuses a replacement held across dispatch', async (_name, write) => {
  const { session, writer } = await prepare(); const release = await holdReplacement();
  const pending = write(writer, session); pending.catch(() => undefined);
  await release(); await pending.catch(() => undefined);
  expect(writes).toEqual([]);
});
it.each(families)('%s performs a legitimate write with the composing account', async (_name, write) => {
  const { session, writer } = await prepare(); await write(writer, session);
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every((request) => request.actor === 'owner')).toBe(true);
});
it.each(families)('%s permits renewed same-person sign-in with the checked token', async (_name, write) => {
  const { session, writer } = await prepare();
  await port.shared!.auth.setSession({ access_token: renewedToken, refresh_token: 'owner-renewed' });
  await write(writer, session);
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every((request) => request.actor === 'owner-renewed')).toBe(true);
});

it.each(families)('%s fails closed without a composing session', async (_name, write) => {
  const { session } = await prepare();
  await write(captureSessionWriter(null), session).catch(() => undefined);
  expect(writes).toEqual([]);
});

it.each(families)('%s uses the checked same-person refresh token', async (_name, write) => {
  const { session, writer } = await prepare();
  expect((await port.shared!.auth.refreshSession()).error).toBeNull();
  await write(writer, session);
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every((request) => request.actor === 'owner-renewed')).toBe(true);
});

it.each(families)('%s refuses after sign-out', async (_name, write) => {
  const { session, writer } = await prepare();
  await port.shared!.auth.signOut({ scope: 'local' });
  writes = [];
  await write(writer, session).catch(() => undefined);
  expect(writes).toEqual([]);
});

it.each(families)('%s keeps acknowledgement separate from the replacement continuation', async (_name, write) => {
  const { session, writer } = await prepare();
  afterWrite = async () => {
    replacementUser.resolve(json({ id: replacement, aud: 'authenticated', role: 'authenticated' }));
    await port.shared!.auth.setSession({ access_token: replacementToken, refresh_token: 'replacement-refresh' });
  };
  const value = await write(writer, session);
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every((request) => request.actor === 'owner')).toBe(true);
  expect(await writer.acknowledged(value)).toMatchObject({ acknowledged: true, continuationCurrent: false });
});

// #15527: the real SDK hands back a lost connection as an error value, so the
// vote tells an answer that refused it from no usable answer at all.
const VOTE_UNCONFIRMED = 'The vote could not be confirmed. Refresh to see whether it was counted.';
const VOTE_REFUSED = 'That vote changed, closed, or already has your choice. Refresh and review it again.';
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const databaseError = (code: string, message: string) => ({ code, message, details: null, hint: null });
it.each<[string, () => Promise<Response>, string]>([
  ['a lost connection', async () => { throw new TypeError('Network request failed'); }, VOTE_UNCONFIRMED],
  ['a gateway outage page', async () => new Response('<html>Bad gateway</html>', { status: 502 }), VOTE_UNCONFIRMED],
  ['a service that is down', reply(503, databaseError('PGRST002', 'Could not query the database for the schema cache. Retrying.')), VOTE_UNCONFIRMED],
  ['a database timeout', reply(500, databaseError('57014', 'canceling statement due to statement timeout')), VOTE_UNCONFIRMED],
  ['a rate limit', reply(429, { message: 'Too many requests' }), VOTE_UNCONFIRMED],
  ['a closed vote', reply(400, databaseError('22023', 'this vote is closed')), VOTE_REFUSED],
  ['a second vote', reply(400, databaseError('22023', 'your vote is already recorded')), VOTE_REFUSED],
  ['a permission refusal', reply(403, databaseError('42501', 'authentication required')), VOTE_REFUSED],
  ['an answer with no receipt', reply(200, { ok: true }), 'The vote could not be confirmed with a receipt. Refresh before trying again.'],
])('a vote answered by %s gives its own reason', async (_name, answer, message) => {
  const { writer } = await prepare();
  const transport = port.fetch!;
  port.fetch = (input, init) => String(input).includes('/rpc/submit_ballot') ? answer() : transport(input, init);
  await expect(business.submitMobileBallotVote(writer, owner, owner)).rejects.toThrow(message);
  await expect(business.submitMobileBallotVote(writer, owner, [owner])).rejects.toThrow(message);
});

it('a vote says it is unconfirmed, not that the account changed, when the sign-in cannot be read', async () => {
  const { writer } = await prepare();
  const read = vi.spyOn(port.shared!.auth, 'getSession').mockRejectedValue(new TypeError('Network request failed'));
  await expect(business.submitMobileBallotVote(writer, owner, owner)).rejects.toThrow(VOTE_UNCONFIRMED);
  read.mockRestore();
  expect(writes).toEqual([]);
});

it('retains the notice draft key across a same-person refresh and refuses its replacement-account retry', async () => {
  const { writer } = await prepare();
  const keys: unknown[] = [];
  const transport = port.fetch!;
  port.fetch = async (input, init) => {
    if (String(input).endsWith('/rpc/publish_chapter_office_notice')) {
      const args: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (args && typeof args === 'object' && 'p_idempotency_key' in args) keys.push(args.p_idempotency_key);
    }
    return transport(input, init);
  };
  await port.shared!.auth.refreshSession();
  const send = () => sendChapterBroadcast(writer, 'Campaign meeting', 'Our campaign will meet.', { kind: 'chapter', value: 'chapter', chapterId: owner, name: '' }, 'en', owner);
  await send();
  expect(keys).toEqual([owner]);
  expect(writes.every((request) => request.actor === 'owner-renewed')).toBe(true);
  const release = await holdReplacement();
  const retry = send(); retry.catch(() => undefined);
  await release(); await expect(retry).rejects.toThrow();
  expect(keys).toEqual([owner]);
  expect(writes).toHaveLength(1);
});

// Members may not write the activity log, so each of these saves sends its own
// record and nothing after it, also when another account arrives meanwhile.
const singleWrites: [string, string, (writer: MobileSessionWriter) => Promise<unknown>][] = [
['rights progress', '/rest/v1/member_rights_progress', (writer) => saveMobileRightsProgress(writer, owner, [0])],
// #13794: the steward request goes through request_member_steward, which also returns its notice count.
['steward request', '/rest/v1/rpc/request_member_steward', (writer) => requestMobileSteward(writer, owner)],
];
it.each(singleWrites)('%s sends only its own record, never an activity row', async (_name, primary, write) => {
  const { writer } = await prepare();
  await write(writer);
  expect(writes).toEqual([{ path: primary, actor: 'owner' }]);
});
it.each(singleWrites)('%s keeps the accepted write and sends nothing more when a replacement arrives after it', async (_name, primary, write) => {
  const { writer } = await prepare();
  afterWrite = async () => {
    replacementUser.resolve(json({ id: replacement, aud: 'authenticated', role: 'authenticated' }));
    await port.shared!.auth.setSession({ access_token: replacementToken, refresh_token: 'replacement-refresh' });
  };
  await write(writer);
  expect(writes).toEqual([{ path: primary, actor: 'owner' }]);
});
