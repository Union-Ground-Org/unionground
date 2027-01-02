// @vitest-environment jsdom
// #15379: real verification and sheet lifecycle; only fictional provider and transport data.
import type { Session } from '@supabase/supabase-js';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppFeedbackSheet } from '../components/AppFeedbackSheet';
import { createAccountSessionIdentity } from '../lib/accountSessionIdentity';
import { appFeedbackCopy } from '../lib/appFeedbackCopy';
import { plusChoiceHandler, type PlusTab } from '../lib/plusChooser';
import {
  defineRetainedSurface, readRetainedDraft, retainedDraftKey, retireRefusedResumeDraftScope,
  syncResumeDraftContext, writeRetainedDraft,
} from '../lib/resumeDraftHolder';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { createSessionResumeGuard, exactSessionIdentity, resumeProtectedSession } from '../services/sessionResume';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { AppFeedbackDraftRetirement } from './appFeedbackResume';
import { usePlusChooser } from './usePlusChooser';

type Result = {data: unknown; error?: unknown; status?: number};
type App = Parameters<typeof syncResumeDraftContext>[0] & {
  session: Session | null; memberLanguage: 'en' | 'es' | null;
  dashboard: {member: {id: string; chapterID: string | null}} | null;
  locked: boolean; privacyCovered: boolean; sampleHat?: string | null; storeDemo?: boolean;
};
const port = vi.hoisted(() => ({
  app: {} as App, os: 'ios' as 'ios' | 'android',
  acquire: null as Promise<void> | null,
  sessionError: null as Error | null,
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<Result>>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
// + asks whether the home clock is released before it offers Reminder; that read is not under test here.
vi.mock('../services/groupTimeZones', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readGroupTimeZonesOutcome: async () => ({ zones: { released: true }, failed: false }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ children, onClose, title }: {children: ReactNode; onClose: () => void; title: string}) =>
    h('section', {role:'dialog', 'aria-label':title}, children, h('button', {onClick:onClose}, 'Close')),
}));
vi.mock('../services/troubleshootingCapture', () => ({ nativeAppVersion: () => '0.1.9', nativePlatform: () => port.os }));
// #13905 area 6: publication proof and the gateway transport, as fixtures.
// The transport keeps the real order: this login's own session, a final
// check, the dispatch report, then the post and a check of the reply.
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));
vi.mock('../../../../src/features/appFeedback/appFeedbackPublication.js', () => ({ appFeedbackPublished: async () => true }));
vi.mock('../../../../src/features/appFeedback/feedbackTransport.js', async () => {
  const { sessionIDFromAccessToken: lineage } = await import('../lib/sessionLineage');
  type Visit = { userId: string; lineage: string; current: () => boolean };
  return { postFeedback: async (client: { feedbackVisit?: Visit; session: () => Promise<Session> }, action: string,
    args: Record<string, unknown>, _files: unknown, _origin: unknown, isCurrent = () => true, onDispatch = () => {}) => {
    const visit = client.feedbackVisit;
    const checked = visit?.current() ? await client.session() : null;
    if (!visit || !checked || checked.user.id !== visit.userId || lineage(checked.access_token) !== visit.lineage
      || !visit.current() || !isCurrent()) return { error: { code: '42501', message: 'feedback unavailable' }, status: 403 };
    onDispatch();
    const answer = await port.rpc(action, args);
    if (!isCurrent() || !visit.current()) throw Error('Feedback visit changed');
    return answer;
  } };
});
vi.mock('../services/supabase', () => ({
  // The route is not part of these cases; feedback calls go to the port.
  createCapturedSessionRpcClient: () => ({rpc:(name: string, args?: Record<string, unknown>) =>
    name === 'get_app_feedback_destination' ? Promise.resolve({data:'developers'}) : port.rpc(name, args)}),
  captureSessionWriter: (session: Session | null) => {
    const userId = session?.access_token ? session.user.id : null;
    const check = async () => {
      if (port.acquire) await port.acquire;
      if (!userId || port.app.session?.user.id !== userId) throw Error('Account changed');
      return port.app.session;
    };
    const readSession = async () => {
      if (port.sessionError) throw port.sessionError;
      return check();
    };
    return { userId, session:readSession, isCurrent:async () => Boolean(userId && port.app.session?.user.id === userId),
      client:async () => { await check(); return {rpc:port.rpc}; } };
  },
}));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const words = 'Fictional screen: labels overlap.';
const languages: ('en' | 'es')[] = ['en','es'];
const login = createAccountSessionIdentity();
function session(sid = A, rotation = 0, id = 'fiction-a') {
  const payload = Buffer.from(JSON.stringify({session_id:sid, rotation})).toString('base64url');
  return {user:{id}, access_token:'fixture.' + payload + '.fixture', refresh_token:'fixture-' + rotation} as Session;
}
function verified(s = session(), organizationID = 'org-a', chapterID = 'north', role = 'member', memberLanguage: 'en'|'es' = 'en') {
  const roles = role === 'member' ? [] : [role];
  return {
    mode:'authenticated', session:s, memberLanguage, sampleHat:null, storeDemo:false, sessionRestricted:false,
    signOutBusy:false, locked:false, privacyCovered:false, assuranceUnavailable:false, refreshing:false,
    organizationID, dashboard:{member:{id:s.user.id, chapterID}},
    chapterMemberships:[{chapterID, organizationID, selected:true}],
    authorizedRoles:roles, chapterRoles:roles, organizationRoles:[], chosenStaffRole:roles[0] ?? null,
    resumeDraftReads:{dashboard:true, memberships:true, staff:true},
    captureAccountSessionGuard:(id: string|null) => login.captureGuard(id),
  };
}
const cleared = () => ({
  mode:'booting', dashboard:null, memberLanguage:null, organizationID:null, chapterMemberships:[],
  authorizedRoles:[], chapterRoles:[], organizationRoles:[], chosenStaffRole:null, refreshing:false,
  resumeDraftReads:{dashboard:false, memberships:false, staff:false},
});
function Host({tab}: {tab: PlusTab}) {
  const { choices, choose } = usePlusChooser(tab);
  return h('main', null, choices.map(choice => h('button', {key:choice.key, onClick:() => choose(choice.key)}, choice.label)),
    h(AppFeedbackSheet, {enabled:true, tab}));
}
// Same observer as AppProvider: it runs even while the tab tree is absent.
function Root({mounted, tab}: {mounted: boolean; tab: PlusTab}) {
  const s = port.app.session;
  login.current = s ? exactSessionIdentity(s) : null;
  syncResumeDraftContext({...port.app, sessionID:s ? sessionIDFromAccessToken(s.access_token) : null});
  return h('div', null, h(AppFeedbackDraftRetirement), mounted ? h(Host, {tab}) : null);
}
let screen: Rendered;
let send: () => Promise<Result>;
let released = true;
const copy = () => appFeedbackCopy(port.app.memberLanguage ?? 'en');
const control = (label: string) => getExposed(screen.container,label);
const value = () => (control(copy().words) as HTMLTextAreaElement).value;
const writes = () => port.rpc.mock.calls.filter(([name]) => name === 'send_app_feedback').map(([,args]) => args);
const readCount = () => port.rpc.mock.calls.filter(([name]) => name === 'get_my_app_feedback_context').length;
async function draw(mounted = true, tab: PlusTab = 'campaign') {
  await screen.rerender(h(Root,{mounted,tab}));
}
async function open() {
  await press(control(copy().title));
  await act(async () => { await Promise.resolve(); });
}
function hidden() {
  expect(screen.container.querySelector('textarea,[role="dialog"]')).toBeNull();
  expect(screen.container.textContent).not.toContain(words);
  expect(plusChoiceHandler('feedback')).toBeNull();
  expect(exposedNames(screen.container)).not.toContain(copy().title);
}
// #13905 option A: after a not-released answer this login's own draft keeps
// one entry, to copy the words. Everywhere else hidden() stays the rule.
const draftLabel = 'View feedback draft';
function copyOnlyEntry() {
  expect(screen.container.querySelector('textarea,[role="dialog"]')).toBeNull();
  expect(screen.container.textContent).not.toContain(words);
  expect(exposedNames(screen.container)).not.toContain(copy().title);
  expect(exposedNames(screen.container)).not.toContain(copy().send);
  expect(exposedNames(screen.container)).toContain(draftLabel);
}
async function start(language: 'en'|'es' = 'en') {
  port.app = {...verified(), memberLanguage:language};
  screen = await render(h(Root,{mounted:true,tab:'campaign'}));
  await open();
  await type(control(copy().words), words);
  expect(value()).toBe(words);
}
async function uncertain() {
  await press(control(copy().reply));
  await press(control(copy().send));
  expect(screen.container.textContent).toContain(copy().unconfirmed);
  expect(writes()).toHaveLength(1);
  expect(writes()[0]).toMatchObject({p_body:words,p_screen:'Campaign',p_platform:port.os,p_reply_allowed:true,
    p_client_key:expect.stringMatching(/^[0-9a-f-]{36}$/u)});
}
function barrier() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return {wait,release};
}
// Real guard, refresh/user/assurance sequence, offline classification and bootstrap ordering.
// Only AppProvider's native state setters, reads and Auth port are simulated.
function foreground(next: App, offline = false) {
  const gate = barrier();
  const entered = barrier();
  const guard = createSessionResumeGuard();
  const s = next.session!;
  const events: string[] = [];
  const outcome = resumeProtectedSession({
    guard, expectedUserID:port.app.session!.user.id, reachable:async () => !offline,
    auth:{
      refreshSession:async () => {
        events.push('refresh');
        if (offline) await gate.wait;
        return {data:{session:s},error:null};
      },
      getUser:async () => ({data:{user:s.user},error:null}),
      mfa:{getAuthenticatorAssuranceLevel:async () => ({data:{currentLevel:'aal1',nextLevel:'aal1'},error:null})},
    },
    cover:() => { events.push('cover'); port.app = {...port.app,privacyCovered:true}; },
    clearProtectedState:() => { events.push('clear'); port.app = {...port.app,...cleared()}; },
    prepareSession:session => { port.app = {...port.app,session,assuranceUnavailable:false}; },
    bootstrap:async (_,owns) => {
      events.push('bootstrap'); entered.release();
      await gate.wait;
      if (owns()) port.app = {...next,mode:'booting',privacyCovered:true};
    },
    authenticated:() => { port.app = {...port.app,mode:'authenticated'}; },
    signedOut:() => { port.app = {...port.app,mode:'signedOut',session:null}; },
    clearLocalSession:async () => {},
    unavailable:reason => { events.push(reason); port.app = {...port.app,mode:'mfaRequired',assuranceUnavailable:true}; },
    mfaRequired:() => { port.app = {...port.app,mode:'mfaRequired',assuranceUnavailable:false}; },
    reveal:() => { events.push('reveal'); port.app = {...port.app,privacyCovered:false}; },
  });
  return {events,outcome,entered:entered.wait,release:gate.release,invalidate:guard.invalidate};
}
async function checking(unmount = true, next: App = verified(session(A,1))) {
  const reads = readCount();
  const run = foreground(next);
  await Promise.race([run.entered,run.outcome]);
  expect(run.events).toEqual(['cover','clear','refresh','bootstrap']);
  expect(port.app).toMatchObject({...cleared(),privacyCovered:true});
  await draw(!unmount);
  hidden();
  expect(readCount()).toBe(reads);
  return run;
}
async function finish(run: ReturnType<typeof foreground>, tab: PlusTab = 'campaign') {
  run.release();
  expect(await run.outcome).toBe('authenticated');
  expect(run.events.at(-1)).toBe('reveal');
  await draw(true,tab);
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
}

describe.each(['ios','android'] as const)('developer feedback resume / %s', os => {
  beforeEach(async () => {
    await import('./AppFeedbackForm');
    setPlatform(os);
    port.os = os;
    port.acquire = null;
    port.sessionError = null;
    released = true;
    send = async () => { throw Error('acknowledgement lost'); };
    port.rpc.mockReset().mockImplementation(async (name,args) => {
      if (name === 'get_my_app_feedback_context') return {data:{released,context:{
        role:args?.p_role, union:'Fictional Guild',replyName:'Example',replyEmail:'fiction@example.test',
      }}};
      if (name === 'get_my_app_feedback') return {data:{released:true,rows:[],hasOlder:false}};
      if (name === 'send_app_feedback') return send();
      return {data:null};
    });
  });
  afterEach(async () => {
    await screen?.unmount();
    login.current = null;
    syncResumeDraftContext({mode:'signedOut',session:null,sessionID:null,organizationID:null});
    setPlatform('ios');
  });

  it('control: a cover alone preserves the exact request without resending', async () => {
    await start(); await uncertain();
    const reads = readCount();
    port.app = {...port.app,privacyCovered:true};
    await draw(); hidden();
    port.app = {...port.app,privacyCovered:false};
    await draw();
    // #13905: each visit asks once more whether feedback is available.
    expect(readCount()).toBe(reads+1);
    await open();
    expect(value()).toBe(words);
    expect(writes()).toHaveLength(1);
    await press(control(copy().send));
    expect(writes()).toEqual([writes()[0],writes()[0]]);
  });

  it.each(['fails','answers not released'])('keeps the form closed when the read after a cover %s', async answer => {
    await start(); await uncertain();
    const reads = readCount();
    port.app = {...port.app,privacyCovered:true};
    await draw(); hidden();
    if (answer === 'fails') port.rpc.mockRejectedValueOnce(Error('offline'));
    else released = false;
    port.app = {...port.app,privacyCovered:false};
    await draw();
    expect(readCount()).toBe(reads+1);
    copyOnlyEntry();
    expect(writes()).toHaveLength(1);
  });

  it.each([false,true])('same login, rotated token and delayed bootstrap (remove tab tree: %s)', async unmount => {
    await start();
    const before = port.app.session!.access_token;
    const run = await checking(unmount);
    expect(port.app.session!.access_token).not.toBe(before);
    expect(sessionIDFromAccessToken(port.app.session!.access_token)).toBe(A);
    await finish(run);
    await open();
    expect(writes()).toHaveLength(0);
    expect(value()).toBe(words);
  });

  it('hides through offline failure, then restores on verified retry', async () => {
    await start();
    const run = foreground(verified(session(A,1)),true);
    await draw(false); hidden();
    expect(await run.outcome).toBe('unavailable');
    expect(run.events).toEqual(['cover','clear','refresh','offline','reveal']);
    expect(port.app).toMatchObject({mode:'mfaRequired',assuranceUnavailable:true,dashboard:null});
    run.release();
    await draw(); hidden();
    await finish(await checking());
    await open();
    expect(writes()).toHaveLength(0);
    expect(value()).toBe(words);
  });

  it('does not admit the sheet on a plausible dashboard before staff confirmation', async () => {
    await start();
    const next = verified(session(A,1));
    await finish(await checking(true,{...next,resumeDraftReads:{dashboard:true,memberships:true,staff:false}}));
    hidden();
    port.app = next;
    await draw(); await open();
    expect(value()).toBe(words);
  });

  it('restores uncertain words, consent and the full original request across a tab and language change', async () => {
    await start(); await uncertain();
    const next = verified(session(A,1),'org-a','north','member','es');
    await finish(await checking(true,next),'home');
    await open();
    expect(writes()).toHaveLength(1);
    expect(value(),'words').toBe(words);
    expect(control(copy().reply).getAttribute('aria-checked'),'reply switch').toBe('true');
    expect(screen.container.textContent).toContain(copy().unconfirmed);
    await press(control(copy().send));
    expect(writes()).toHaveLength(2);
    expect(writes()[1]).toEqual(writes()[0]);
  });

  it.each([B,'unreadable'] as const)('does not expose the open form to a changed or unknown SID without an intermediate paint: %s', async sid => {
    await start(); await uncertain();
    port.app = verified(session(sid,1));
    await draw();
    expect(screen.container.querySelector('[role="dialog"]') === null,'old dialog closed').toBe(true);
    expect(screen.container.querySelector('textarea')?.value ?? '','no old text').toBe('');
    if (sid !== B) { hidden(); return; }
    await open();
    expect(value()).toBe('');
    expect(writes()).toHaveLength(1);
  });

  it('dispatch before unmount, lost answer during bootstrap: no auto-retry; deliberate retry reuses the pending key', async () => {
    await start();
    const answer = barrier();
    send = async () => { await answer.wait; throw Error('lost after dispatch'); };
    await press(control(copy().send));
    expect(writes()).toHaveLength(1);
    const run = await checking();
    await act(async () => { answer.release(); });
    hidden();
    await finish(run); await open();
    expect(writes()).toHaveLength(1);
    expect(value()).toBe(words);
    expect(screen.container.textContent).toContain(copy().unconfirmed);
    send = async () => ({data:{id:'fictional-receipt'}});
    await press(control(copy().send));
    expect(writes()).toEqual([writes()[0],writes()[0]]);
    expect(screen.container.textContent).toContain(copy().sent);
    await finish(await checking(true,verified(session(A,2))));
    await open();
    expect(value()).toBe('');
    expect(writes()).toHaveLength(2);
  });

  it('an obsolete successful reply cannot clear a replacement draft after a cancelled check', async () => {
    await start();
    const answer = barrier();
    send = async () => { await answer.wait; return {data:{id:'obsolete'}}; };
    await press(control(copy().send));
    expect(writes()).toHaveLength(1);
    const run = await checking();
    run.invalidate();
    port.app = verified(session(B,1));
    await draw(); await open();
    expect(value()).toBe('');
    await type(control(copy().words),'Replacement only.');
    run.release();
    expect(await run.outcome).toBe('stale');
    await act(async () => { answer.release(); });
    await press(control('Close')); await open();
    expect(value()).toBe('Replacement only.');
    expect(writes()).toHaveLength(1);
  });

  it.each(['new login','other person','organization','chapter','role','sign out','access denied','lock','MFA'] as const)(
    'retires permanently through %s, even when the original scope returns', async reason => {
      await start(); await uncertain();
      const run = await checking();
      run.invalidate();
      run.release();
      expect(await run.outcome).toBe('stale');
      expect(run.events).not.toContain('reveal');
      if (reason === 'access denied') retireRefusedResumeDraftScope('fiction-a',{code:'42501'},'memberships');
      if (reason === 'sign out') port.app = {...port.app,mode:'signedOut',session:null};
      if (reason === 'MFA') port.app = {...port.app,mode:'mfaRequired',assuranceUnavailable:false};
      if (reason === 'lock') port.app = {...verified(),locked:true,privacyCovered:true};
      if (reason === 'new login') port.app = verified(session(B,1));
      if (reason === 'other person') port.app = verified(session(B,1,'fiction-b'));
      if (reason === 'organization') port.app = verified(session(A,1),'org-b');
      if (reason === 'chapter') port.app = verified(session(A,1),'org-a','south');
      if (reason === 'role') port.app = verified(session(A,1),'org-a','north','coordinator');
      await draw();
      if (port.app.mode === 'authenticated' && !port.app.locked) {
        await open();
        expect(value()).toBe('');
        await press(control('Close'));
      } else hidden();
      port.app = verified(session(A,2));
      await draw(); await open();
      expect(value()).toBe('');
      expect(control(copy().reply).getAttribute('aria-checked')).toBe('false');
      expect(writes()).toHaveLength(1);
      await type(control(copy().words),words);
      await press(control(copy().reply)); await press(control(copy().send));
      expect(writes()).toHaveLength(2);
      expect(writes()[1]?.p_client_key).not.toBe(writes()[0]?.p_client_key);
    });

  it('Close is reversible; clearing unsent text and closing cancels the draft', async () => {
    await start();
    await press(control('Close')); await open();
    expect(value()).toBe(words);
    await type(control(copy().words),'');
    await press(control('Close'));
    await finish(await checking());
    await open();
    expect(value()).toBe('');
    expect(writes()).toHaveLength(0);
  });

  // #15468: the refusal arrives while the form is closed, then a newer read
  // answers. Every context read after that one fails.
  // With `retried`, an earlier send went unconfirmed and it is the retry that
  // is refused (#15490).
  async function refusedWhileClosed(language: 'en'|'es', newerRetryAt: string | null, retried = false) {
    port.app = {...verified(),memberLanguage:language,sampleHat:'member',storeDemo:true};
    let slot: string | null = null;
    let readsLeft = Infinity;
    port.rpc.mockImplementation(async name => {
      if (name === 'get_my_app_feedback_context') {
        if (readsLeft-- <= 0) throw Error('offline');
        return {data:{released:true,context:{role:'member',union:'Fictional Guild',replyName:null,replyEmail:null,
          demo:true,limit:{perSession:5,allSessions:200,hours:24,retryAt:slot}}}};
      }
      if (name === 'get_my_app_feedback') return {data:{released:true,rows:[],hasOlder:false}};
      return name === 'send_app_feedback' ? send() : {data:null};
    });
    screen = await render(h(Root,{mounted:true,tab:'campaign'}));
    await open(); await type(control(copy().words),words);
    if (retried) {
      send = async () => { throw Error('connection lost'); };
      await press(control(copy().send));
      expect(screen.container.textContent).toContain(copy().unconfirmed);
    }
    const answer = barrier();
    send = async () => {
      await answer.wait;
      return {data:null,status:400,error:{code:'54000',message:'demo feedback limit reached',details:'2098-01-01T15:30:00Z',hint:null}};
    };
    await press(control(copy().send));
    expect(writes()).toHaveLength(retried ? 2 : 1);
    await press(control('Close'));
    await act(async () => { answer.release(); });
    slot = newerRetryAt;
    readsLeft = 1;
    await open();
    expect(value()).toBe(words);
    expect(screen.container.textContent).not.toContain('2098');
    expect(screen.container.textContent).not.toContain(copy().contextFailed);
  }

  it.each(languages)('lets a newly free demo slot supersede an older refusal, even if a later read would fail (%s)', async language => {
    await refusedWhileClosed(language,null);
    // The original refusal is still explained; nothing went again by itself.
    expect(screen.container.textContent).toContain(copy().limited);
    expect(writes()).toHaveLength(1);
    send = async () => ({data:{id:'saved'}});
    await press(control(copy().send));
    expect(writes()).toHaveLength(2);
    expect(screen.container.textContent).toContain(copy().sent);
  });

  it.each(languages)('keeps Send closed while the newer answer still names a full demo limit (%s)', async language => {
    await refusedWhileClosed(language,'2099-01-01T15:30:00Z');
    expect(screen.container.textContent).toContain('2099');
    await press(control(copy().send));
    expect(writes()).toHaveLength(1);
  });

  const limitWords: Record<'en'|'es', string> = {en:'sending limit has been reached',es:'límite de envíos de la demostración'};
  it.each(languages)('says a refused retry was not sent without naming a demo limit that has freed (%s)', async language => {
    await refusedWhileClosed(language,null,true);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    expect(screen.container.textContent).not.toContain(limitWords[language]);
    expect(writes()).toHaveLength(2);
    // The next send is the same request, so nothing can be kept twice.
    send = async () => ({data:{id:'saved'}});
    await press(control(copy().send));
    expect(writes()).toHaveLength(3);
    expect(new Set(writes().map(args => args?.p_client_key)).size).toBe(1);
    expect(screen.container.textContent).toContain(copy().sent);
  });

  it.each(languages)('still names the limit after a refused retry while the newer answer says it is full (%s)', async language => {
    await refusedWhileClosed(language,'2099-01-01T15:30:00Z',true);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    expect(screen.container.textContent).toContain(limitWords[language]);
    expect(screen.container.textContent).toContain('2099');
    await press(control(copy().send));
    expect(writes()).toHaveLength(2);
  });

  it('does not reuse the old positive release after a remount', async () => {
    await start();
    const run = await checking();
    released = false;
    await finish(run);
    copyOnlyEntry();
    await press(control(draftLabel));
    await act(async () => { await Promise.resolve(); });
    expect([...screen.container.querySelectorAll('[data-selectable="true"]')].map(node => node.textContent)).toContain(words);
    expect(screen.container.querySelector('textarea')).toBeNull();
    expect(exposedNames(screen.container)).not.toContain(copy().send);
    expect(writes()).toHaveLength(0);
  });

  it('offers no + entry at all after a not-released answer without a draft', async () => {
    port.app = verified();
    screen = await render(h(Root,{mounted:true,tab:'campaign'}));
    await open();
    const run = await checking();
    released = false;
    await finish(run); hidden();
  });

  it('never offers another login the draft entry after a not-released answer', async () => {
    await start();
    const run = await checking(true,verified(session(B)));
    released = false;
    await finish(run); hidden();
    expect(writes()).toHaveLength(0);
  });

  it.each(languages)('control: refusal after a lost answer while mounted (%s)', async language => {
    await start(language); await uncertain();
    send = async () => ({data:null,status:403,error:{code:'42501',message:'not released',details:null,hint:null}});
    await press(control(copy().send));
    expect(writes()).toEqual([writes()[0],writes()[0]]);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    expect(screen.container.textContent).toContain(copy().notReleased);
    expect(screen.container.textContent).not.toContain(copy().sent);
    expect(value()).toBe(words);
  });

  it.each(languages)('a refused retry must not turn an uncertain send into failure or success (%s)', async language => {
    await start(language); await uncertain();
    await finish(await checking(true,{...verified(session(A,1)),memberLanguage:language}));
    await open();
    expect(value()).toBe(words);
    send = async () => ({data:null,status:403,error:{code:'42501',message:'not released',details:null,hint:null}});
    await press(control(copy().send));
    expect(writes()).toEqual([writes()[0],writes()[0]]);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    expect(screen.container.textContent).toContain(copy().notReleased);
    expect(screen.container.textContent).not.toContain(copy().sent);
    expect(value()).toBe(words);
  });

  it.each(['lock', 'persona', 'unknown login', 'membership'] as const)(
    'retires through a %s change while the sheet is absent', async change => {
      await start();
      await draw(false);
      if (change === 'lock') port.app = {...port.app, locked:true};
      if (change === 'persona') port.app = {...port.app, sampleHat:'member', storeDemo:true};
      if (change === 'unknown login') port.app = verified(session('bad'));
      if (change === 'membership') port.app = {...port.app, chapterMemberships:[
        {chapterID:'north', selected:true, organizationID:'other'},
      ]};
      await draw(false);
      port.app = verified(session(A,2));
      await draw(); await open();
      expect(value()).toBe('');
    });

  it('allows confirmed chapterless work without restoring it to a selected campaign', async () => {
    const chapterless = {...verified(), chapterMemberships:[], dashboard:{member:{id:'fiction-a', chapterID:null}}};
    port.app = chapterless;
    screen = await render(h(Root,{mounted:true,tab:'campaign'}));
    await open(); await type(control(copy().words),words);
    await finish(await checking(true,{...chapterless,session:session(A,1)}));
    await open(); expect(value()).toBe(words);
    port.app = verified(session(A,2));
    await draw(); await open(); expect(value()).toBe('');
  });

  it('does not dispatch across a replacement during client acquisition', async () => {
    await start();
    const hold = barrier();
    port.acquire = hold.wait;
    await press(control(copy().send));
    port.app = verified(session(B));
    await draw(false);
    await act(async () => { hold.release(); });
    await draw(); await open();
    expect(value()).toBe('');
    expect(writes()).toHaveLength(0);
  });

  it('ignores a late release for a replaced login even when the same persona returns', async () => {
    const hold = barrier();
    port.app = verified();
    port.rpc.mockImplementationOnce(async () => {
      await hold.wait;
      return {data:{released:true,context:{role:'member',union:'Fictional Guild'}}};
    });
    screen = await render(h(Root,{mounted:true,tab:'campaign'}));
    expect(readCount()).toBe(1);
    released = false;
    port.app = verified(session(B));
    await draw();
    await act(async () => { hold.release(); });
    hidden();
    expect(readCount()).toBe(2);
  });

  it('cancels a send closed before dispatch without inventing a lost receipt', async () => {
    await start();
    const hold = barrier();
    port.acquire = hold.wait;
    await press(control(copy().send));
    await press(control('Close'));
    await act(async () => { hold.release(); });
    await open();
    expect(value()).toBe(words);
    expect(writes()).toHaveLength(0);
    expect(screen.container.textContent).not.toContain(copy().unconfirmed);
  });

  it.each(languages)('distinguishes a failed session read before dispatch, including a retry (%s)', async language => {
    await start(language);
    const reads = readCount();
    const failSession = async (error: Error) => {
      port.sessionError = error;
      await press(control(copy().send));
      port.sessionError = null;
      expect(value()).toBe(words);
      expect(screen.container.textContent).not.toContain(copy().notReleased);
      expect(screen.container.textContent).not.toContain(copy().refused);
      expect(screen.container.textContent).not.toContain(copy().sent);
      expect(readCount()).toBe(reads);
    };
    await failSession(Error('fictional session read failed'));
    expect(writes()).toHaveLength(0);
    expect(screen.container.textContent).toContain(copy().sessionFailed);
    expect(screen.container.textContent).not.toContain(copy().unconfirmed);
    await uncertain();
    // Even an auth refusal here says nothing about the earlier feedback request.
    await failSession(Object.assign(Error('fixture session expired'), {status:401}));
    expect(writes()).toHaveLength(1);
    expect(screen.container.textContent).toContain(copy().sessionRetryFailed);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    await press(control(copy().send));
    expect(writes()).toEqual([writes()[0],writes()[0]]);
  });

  it.each(languages)('shows an acknowledgement once after verification, even after a failed context read (%s)', async language => {
    await start();
    const answer = barrier();
    send = async () => { await answer.wait; return {data:{id:'saved'}}; };
    await press(control(copy().reply));
    await press(control(copy().send));
    const run = await checking(true,{...verified(session(A,1)),memberLanguage:language});
    await act(async () => { answer.release(); });
    hidden();
    await finish(run);
    port.rpc.mockRejectedValueOnce(Error('offline'));
    await open();
    expect(screen.container.textContent).not.toContain(copy().sent);
    await press(control(copy().retry));
    expect(screen.container.textContent).toContain(copy().sent);
    expect(screen.container.querySelector('textarea')).toBeNull();
    await press(control('Close')); await open();
    expect(screen.container.textContent).not.toContain(copy().sent);
    expect(value()).toBe('');
    expect(control(copy().reply).getAttribute('aria-checked')).toBe('false');
    expect(writes()).toHaveLength(1);
  });

  it.each(languages)('hides during an ordinary refresh and shows a definite refusal after fresh release proof (%s)', async language => {
    await start(language);
    const answer = barrier();
    send = async () => {
      await answer.wait;
      return {data:null,status:400,error:{code:'22023',message:'invalid feedback',details:null,hint:null}};
    };
    await press(control(copy().send));
    const reads = readCount();
    const confirmed = port.app;
    port.app = {...confirmed,refreshing:true,resumeDraftReads:{dashboard:false,memberships:false,staff:true}};
    await draw(); hidden();
    await act(async () => { answer.release(); });
    hidden();
    expect(readCount()).toBe(reads);
    port.app = confirmed;
    await draw();
    expect(readCount()).toBe(reads+1);
    await open();
    expect(value()).toBe(words);
    expect(screen.container.textContent).toContain(copy().invalid);
    expect(screen.container.textContent).not.toContain(copy().unconfirmed);
    expect(writes()).toHaveLength(1);
  });

  it('shows a retry refusal arriving after reopening and preserves the original request', async () => {
    await start(); await uncertain();
    const answer = barrier();
    send = async () => {
      await answer.wait;
      return {data:null,status:403,error:{code:'42501',message:'not released',details:null,hint:null}};
    };
    await press(control(copy().send));
    await press(control('Close')); await open();
    await act(async () => { answer.release(); });
    expect(value()).toBe(words);
    expect(screen.container.textContent).toContain(copy().retryNotSent);
    expect(screen.container.textContent).toContain(copy().notReleased);
    expect(writes()).toEqual([writes()[0],writes()[0]]);
    await press(control(copy().send));
    expect(writes()[2]).toEqual(writes()[0]);
  });

  it.each([verified(session(B)),verified(session(A),'org-b')])('retires an unseen receipt on login or workspace change %#', async replacement => {
    await start();
    const answer = barrier();
    send = async () => { await answer.wait; return {data:{id:'saved'}}; };
    await press(control(copy().send));
    await press(control('Close'));
    await act(async () => { answer.release(); });
    for (const next of [replacement,verified(session(A,2))]) {
      port.app = next;
      await draw(); await open();
      expect(screen.container.textContent).not.toContain(copy().sent);
      expect(value()).toBe('');
      await press(control('Close'));
    }
    expect(writes()).toHaveLength(1);
  });

  it('does not lose a restored draft when the form context needs a retry', async () => {
    await start();
    await finish(await checking());
    port.rpc.mockRejectedValueOnce(Error('offline'));
    await open();
    expect(screen.container.textContent).toContain(copy().contextFailed);
    expect(screen.container.querySelector('textarea')).toBeNull();
    await press(control(copy().retry));
    expect(value()).toBe(words);
    expect(writes()).toHaveLength(0);
  });

  it('holder control: temporary checks hide a separate probe and a different SID permanently retires it', async () => {
    await start();
    const probe = defineRetainedSurface<string>('fixture-only');
    const key = retainedDraftKey(port.app,probe,'example','chapter');
    expect(writeRetainedDraft(key,'held')).not.toBeNull();
    const run = await checking();
    expect(readRetainedDraft(key)).toBeNull();
    await finish(run);
    expect(readRetainedDraft(key)?.value).toBe('held');
    port.app = verified(session(B,1)); await draw(false);
    port.app = verified(session(A,2)); await draw(false);
    expect(readRetainedDraft(key)).toBeNull();
  });
});
