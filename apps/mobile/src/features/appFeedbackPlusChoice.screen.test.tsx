// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppFeedbackSheet } from '../components/AppFeedbackSheet';
import { appFeedbackCopy } from '../lib/appFeedbackCopy';
import { plusChoiceHandler, type PlusTab } from '../lib/plusChooser';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { AppFeedbackDraftRetirement } from './appFeedbackResume';
import { usePlusChooser } from './usePlusChooser';

type RpcResult = { data: unknown; error?: unknown; status?: number };
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  route: 'developers' as string | Promise<string>,
  routeError: null as unknown,
  active: null as null | ((state: string) => void),
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<RpcResult>>(),
}));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  AppState: { addEventListener: (_: string, active: (state: string) => void) => {
    port.active = active;
    return { remove: () => { port.active = null; } };
  } },
}));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));
const publication = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../../../src/features/appFeedback/feedbackTransport.js', () => ({
  // Like the real transport: a final check, then the dispatch report.
  postFeedback: async (_writer: unknown, action: string, args: Record<string, unknown>, _files: unknown, _origin: unknown,
    isCurrent: () => boolean = () => true, onDispatch: () => void = () => {}) => {
    if (!isCurrent()) return { error: { code: '42501', message: 'feedback unavailable' }, status: 403 };
    onDispatch();
    return port.rpc(action, args);
  },
}));
vi.mock('../../../../src/features/appFeedback/appFeedbackPublication.js', () => ({ appFeedbackPublished: publication }));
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
  BottomSheet: ({ children, onClose, title }: { children: ReactNode; onClose: () => void; title: string }) =>
    h('section', { role: 'dialog', 'aria-label': title }, children, h('button', { onClick: onClose }, 'Close')),
}));
vi.mock('../services/troubleshootingCapture', () => ({ nativeAppVersion: () => '0.1.9', nativePlatform: () => 'ios' }));
// The login-bound client answers the route; every other call goes to the port.
const routed = async (name: string, args?: Record<string, unknown>) =>
  name === 'get_app_feedback_destination' ? { data: port.routeError ? null : await port.route, error: port.routeError } : port.rpc(name, args);
vi.mock('../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({ rpc: routed }),
  captureSessionWriter: (session: { user?: { id?: string }; access_token?: string } | null) => {
    const userId = session?.user?.id && session.access_token ? session.user.id : null;
    return {
      userId,
      session: async () => session,
      isCurrent: async () => Boolean(userId),
      client: async () => {
        if (!userId) throw new Error('Session changed');
        return { rpc: routed };
      },
    };
  },
}));

function Host({ tab = 'campaign', enabled = true }: { tab?: PlusTab | null; enabled?: boolean }) {
  syncResumeDraftContext(port.app as Parameters<typeof syncResumeDraftContext>[0]);
  const { choices, choose } = usePlusChooser(tab);
  return h('main', null,
    h('ul', { 'aria-label': 'column' }, choices.map(choice => h('li', { key: choice.key, 'data-section': choice.section ?? 'add' },
      h('button', { onClick: () => choose(choice.key) }, choice.label)))),
    h(AppFeedbackDraftRetirement),
    h(AppFeedbackSheet, { enabled, tab }));
}

let screen: Rendered;
const control = (label: string | RegExp) => getExposed(screen.container, label);
const text = () => screen.container.textContent ?? '';
const expectCopyOnly = (words: string) => {
  expect([...screen.container.querySelectorAll('[data-selectable="true"]')].map(node => node.textContent)).toContain(words);
  expect(screen.container.querySelector('textarea')).toBeNull();
};
const login = (id = '1', rotation = 'first') => ({ user: { id: 'a' },
  access_token: `fixture.${btoa(JSON.stringify({ session_id: `10000000-0000-4000-8000-00000000000${id}` }))}.${rotation}` });
const member = {
  mode: 'authenticated', session: login(), memberLanguage: 'en',
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  captureAccountSessionGuard: () => () => true,
  sampleHat: null, storeDemo: false, sessionRestricted: false, locked: false, privacyCovered: false,
  dashboard: { member: { id: 'a', chapterID: 'north' } }, organizationID: 'org',
  chapterMemberships: [{ chapterID: 'north', selected: true, organizationID: 'org' }],
  chosenStaffRole: null, authorizedRoles: [], chapterRoles: [], organizationRoles: [],
};
const context = (role = 'member', replyEmail: string | null = 'rosa@example.test') => ({
  released: true, context: { role, union: 'Tamarack Workers United', replyName: 'Rosa Diaz', replyEmail },
});
let release: unknown;
let list: unknown;
let send: () => Promise<RpcResult>;
const calls = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
const refusal = (code: string, message: string): RpcResult => ({ data: null, status: 400, error: { code, message, details: null, hint: null } });

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const openChoice = async (label = 'App feedback') => { await press(control(label)); await settle(); };

beforeEach(async () => {
  await import('./AppFeedbackForm');
  port.app = member;
  port.route = 'developers';
  port.routeError = null;
  release = context();
  list = { released: true, rows: [], hasOlder: false };
  send = async () => ({ data: { id: 'f1', createdAt: '2026-12-19T23:00:00Z' } });
  port.rpc.mockReset().mockImplementation(async (name) => name === 'get_my_app_feedback_context' ? { data: release }
    : name === 'get_my_app_feedback' ? { data: list }
    : name === 'send_app_feedback' ? send()
    : { data: null });
});
afterEach(async () => {
  await screen?.unmount();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  setPlatform('ios');
});

async function openFeedback(tab: PlusTab = 'campaign', label = 'App feedback') {
  screen = await render(h(Host, { tab }));
  await openChoice(label);
}

const feedbackLanguages: ('en' | 'es')[] = ['en', 'es'];

it.each(feedbackLanguages)('opens without a draft warning while the form checks access (%s)', async language => {
  port.app = { ...member, memberLanguage: language };
  const copy = appFeedbackCopy(language);
  screen = await render(h(Host));
  let finish!: (answer: RpcResult) => void;
  port.rpc.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await openChoice(copy.title);
  expect(text()).toContain(copy.loading);
  expect(text()).not.toContain(copy.held);
  expect(control(copy.loading).getAttribute('aria-busy')).toBe('true');
  expect(exposedNames(screen.container)).not.toContain(copy.send);
  await act(async () => { finish({ data: context() }); });
  expect(text()).toContain(copy.whoReads);
  expect(text()).not.toContain(copy.held);
  expect(exposedNames(screen.container)).toContain(copy.words);
});

it.each(feedbackLanguages)('reports a failed check without suggesting an empty draft and retries (%s)', async language => {
  port.app = { ...member, memberLanguage: language };
  const copy = appFeedbackCopy(language);
  screen = await render(h(Host));
  port.rpc.mockRejectedValueOnce(new Error('offline'));
  await openChoice(copy.title);
  expect(text()).toContain(copy.contextFailed);
  expect(text()).not.toContain(copy.held);
  expect(text()).not.toContain(copy.recover);
  await press(control(copy.retry));
  expect(text()).toContain(copy.whoReads);
  await type(control(copy.words), 'For the developers');
  port.route = 'chapter';
  await screen.rerender(h(Host, { tab: 'work' }));
  expect(text()).toContain(copy.held);
  expect(text()).toContain(copy.chapter);
  expectCopyOnly('For the developers');
  expect(exposedNames(screen.container)).not.toContain(copy.send);
});

it('keeps the choice hidden without publication proof even if the server switch is on', async () => {
  publication.mockResolvedValueOnce(false);
  screen = await render(h(Host));
  await settle();
  expect(publication).toHaveBeenCalledWith(expect.anything(), 'https://example.invalid');
  expect(exposedNames(screen.container)).not.toContain('App feedback');
});

it.each(['PGRST202', '42883'])('shows no App feedback choice and asks nothing more while the database has no destination function (%s)', async (code) => {
  port.routeError = { code, message: 'Could not find the function' };
  screen = await render(h(Host, {}));
  await settle();
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  expect(plusChoiceHandler('feedback')).toBeNull();
  expect(text()).not.toContain('Try again');
  expect(port.rpc).not.toHaveBeenCalled();
});

it('does not send after the form leaves while the publication check is outstanding', async () => {
  await openFeedback();
  await type(control('Your feedback'), 'Keep this draft');
  let finish!: (published: boolean) => void;
  publication.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  await press(control('Send feedback'));
  await screen.rerender(h(Host, { tab: null }));
  await act(async () => { finish(true); });
  expect(calls('send_app_feedback')).toEqual([]);
});

it('leaves App feedback out of the column while the server says it is not released, or the read fails', async () => {
  release = { released: false };
  screen = await render(h(Host, {}));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  expect(plusChoiceHandler('feedback')).toBeNull();
  expect(calls('get_my_app_feedback_context')).toEqual([{ p_organization_id: 'org', p_chapter_id: 'north', p_role: 'member' }]);
  await screen.unmount();
  port.rpc.mockImplementation(async () => { throw new Error('offline'); });
  screen = await render(h(Host, {}));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  expect(plusChoiceHandler('feedback')).toBeNull();
});

it.each(['ios', 'android'] as const)('puts App feedback last on every tab that has +, in its own group, once released (%s)', async (os) => {
  setPlatform(os);
  port.app = { ...member, authorizedRoles: ['coordinator'], chosenStaffRole: 'coordinator' };
  release = context('coordinator');
  screen = await render(h(Host, { tab: 'home' }));
  for (const tab of ['home', 'campaign', 'work'] as const) {
    await screen.rerender(h(Host, { tab }));
    const items = [...screen.container.querySelectorAll('li')];
    expect(items.at(-1)?.textContent).toBe('App feedback');
    expect(items.at(-1)?.getAttribute('data-section')).toBe('feedback');
    // Ask Compass is the other choice that adds nothing, in the same group.
    expect(items.at(-2)?.textContent).toBe('Ask the Guide');
    expect(items.slice(0, -2).every((item) => item.getAttribute('data-section') === 'add')).toBe(true);
  }
  expect(calls('get_my_app_feedback_context')).toEqual(Array(3).fill({
    p_organization_id: 'org', p_chapter_id: 'north', p_role: 'coordinator',
  }));
});

it('refreshes the same mounted + menu on tab changes in both directions and across suspension', async () => {
  port.route = 'chapter';
  screen = await render(h(Host, { tab: 'home' }));
  expect(plusChoiceHandler('feedback')).toBeNull();
  port.route = 'developers';
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(exposedNames(screen.container)).toContain('App feedback');
  release = { released: false };
  await screen.rerender(h(Host, { tab: 'work' }));
  expect(plusChoiceHandler('feedback')).toBeNull();
  release = context();
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(exposedNames(screen.container)).toContain('App feedback');
  port.route = 'chapter';
  await screen.rerender(h(Host, { tab: 'home' }));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  expect(plusChoiceHandler('feedback')).toBeNull();
  expect(calls('get_my_app_feedback_context')).toHaveLength(3);
});

it('ignores a late admission from a previous visit to the same tab', async () => {
  let finish!: (answer: RpcResult) => void;
  port.rpc.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  screen = await render(h(Host, { tab: 'home' }));
  await screen.rerender(h(Host, { tab: 'work' }));
  expect(exposedNames(screen.container)).toContain('App feedback');
  release = { released: false };
  await screen.rerender(h(Host, { tab: 'home' }));
  await act(async () => { finish({ data: context() }); });
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  expect(plusChoiceHandler('feedback')).toBeNull();
});

it('keeps a reversed draft copy-only until readmitted and retries only the original tab attempt', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback('work');
  await type(control('Your feedback'), 'Developer words');
  await press(control('Send feedback'));
  port.route = 'chapter';
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(text()).toContain('now goes to your campaign');
  expectCopyOnly('Developer words');
  expect(exposedNames(screen.container)).not.toContain('Send feedback');
  await press(control('Close'));
  port.route = 'developers';
  release = { released: false };
  await screen.rerender(h(Host, { tab: 'home' }));
  await openChoice('View feedback draft');
  expectCopyOnly('Developer words');
  release = context();
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(text()).toContain('Screen: My work');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Developer words');
  expect(calls('send_app_feedback')).toHaveLength(1);
  await press(control('Send feedback'));
  const [original, retry] = calls('send_app_feedback');
  expect(original).toMatchObject({ p_screen: 'My work', p_client_key: expect.any(String) });
  expect(retry).toEqual(original);
});

it('says who reads it, shows what goes with the words, and sends once without a name', async () => {
  await openFeedback('work');
  expect(screen.container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('App feedback');
  expect(text()).toContain('Union Ground, who make the app, read this. It does not go to your campaign.');
  for (const line of ['Screen: My work', 'App version: 0.1.9', 'Language: English', 'Role: Worker', 'Union: Tamarack Workers United']) {
    expect(text()).toContain(line);
  }
  expect(text()).toContain('Your name and email are not shown to the developers.');
  expect(control('The developers may reply to me').getAttribute('aria-checked')).toBe('false');
  expect(text()).toContain('You have not sent any feedback yet.');
  const sendButton = control('Send feedback');
  await act(async () => { sendButton.click(); });
  expect(calls('send_app_feedback')).toEqual([]);
  expect(text()).toContain('Write your feedback first.');
  await type(control('Your feedback'), '  The vote screen is hard to find.  ');
  list = { released: true, rows: [{ id: 'f1', body: 'The vote screen is hard to find.', readAt: null }], hasOlder: false };
  await act(async () => { control('Send feedback').click(); control('Send feedback').click(); });
  const sent = calls('send_app_feedback');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    p_body: 'The vote screen is hard to find.', p_screen: 'My work', p_platform: 'ios', p_app_version: '0.1.9',
    p_browser: 'Union Ground app', p_language: 'en', p_organization_id: 'org', p_chapter_id: 'north', p_role: 'member',
    p_reply_allowed: false,
  });
  expect(sent[0]?.p_client_key).toMatch(/^[0-9a-f-]{36}$/u);
  expect(text()).toContain('Sent. Thank you.');
  expect(text()).toContain('Not read yet');
  expect(calls('get_my_app_feedback')).toHaveLength(2);
});

it('sends the name and account email only with the reply switch on, and explains when there is none', async () => {
  await openFeedback('home');
  await press(control('The developers may reply to me'));
  expect(text()).toContain('Your name and account email go with it, and a reply comes by email: Rosa Diaz, rosa@example.test.');
  await type(control('Your feedback'), 'Please reply.');
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')[0]).toMatchObject({ p_screen: 'Home', p_reply_allowed: true });
  await screen.unmount();
  release = context('member', null);
  await openFeedback('work');
  expect(text()).toContain('Your account has no name or email for a reply.');
  await press(control(/^The developers may reply to me/));
  await type(control('Your feedback'), 'No reply needed.');
  await press(control('Send feedback'));
  expect(calls('send_app_feedback').at(-1)).toMatchObject({ p_screen: 'My work', p_reply_allowed: false });
});

it('keeps the words through an unconfirmed send and sends again with the same key; new words get a new key', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback();
  await type(control('Your feedback'), 'Charts load slowly.');
  await press(control('Send feedback'));
  expect(text()).toContain('We could not confirm your feedback was sent. Your words are still here. Sending again will not send it twice.');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Charts load slowly.');
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second?.p_client_key).toBe(first?.p_client_key);
  await type(control('Your feedback'), 'Charts load slowly on Pulse.');
  send = async () => ({ data: { id: 'f2', createdAt: '2026-12-19T23:05:00Z' } });
  await press(control('Send feedback'));
  const third = calls('send_app_feedback')[2];
  expect(third?.p_client_key).not.toBe(first?.p_client_key);
  expect(third?.p_body).toBe('Charts load slowly on Pulse.');
  expect(text()).toContain('Sent. Thank you.');
});

it('sends again from another tab with the same key and the first send\'s details, and says when that send was kept', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback('work');
  await type(control('Your feedback'), 'The vote count lags.');
  await press(control('Send feedback'));
  expect(text()).toContain('We could not confirm your feedback was sent.');
  await press(control('Close'));
  await screen.rerender(h(Host, { tab: 'home' }));
  await openChoice();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('The vote count lags.');
  expect(text()).toContain('Screen: My work');
  expect(text()).toContain('Sending again uses the details of your earlier try, so it cannot be sent twice.');
  // The server holds the first send under this key with other stored details.
  send = async () => refusal('22023', 'feedback key belongs to a different request');
  list = { released: true, rows: [{ id: 'f1', body: 'The vote count lags.', readAt: null }], hasOlder: false };
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second).toEqual(first);
  expect(second).toMatchObject({ p_screen: 'My work', p_language: 'en' });
  expect(text()).toContain('Your earlier try was sent, so it was not sent again. Thank you.');
  expect(text()).not.toContain('not sent as written');
  expect(text()).toContain('Not read yet');
  await press(control('Send more feedback'));
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('');
  expect(text()).toContain('Screen: Home');
  expect(text()).not.toContain('earlier try');
});

it('sends again after a language change with the first send\'s language and key, and keeps them through a refused retry', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback('campaign');
  await type(control('Your feedback'), 'Threads are hard to follow.');
  await press(control('Send feedback'));
  port.app = { ...member, memberLanguage: 'es' };
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(text()).toContain('Idioma: English');
  expect(text()).toContain('Al enviar de nuevo se usan los datos de tu intento anterior, para que no se envíe dos veces.');
  send = async () => refusal('22023', 'feedback or disclosed context is invalid');
  await press(control('Enviar comentarios'));
  expect(text()).toContain('No se pudieron enviar de nuevo y todavía no podemos confirmar tu intento anterior: es posible que ya se haya enviado. Tus palabras siguen aquí.');
  expect(text()).not.toContain('Tus comentarios no se enviaron');
  send = async () => ({ data: { id: 'f3', createdAt: '2026-12-19T23:10:00Z' } });
  await press(control('Enviar comentarios'));
  const [first, second, third] = calls('send_app_feedback');
  expect(second).toEqual(first);
  expect(third).toEqual(first);
  expect(third).toMatchObject({ p_screen: 'Campaign', p_language: 'en' });
  expect(text()).toContain('Enviado. Gracias.');
});

it('says "not sent as written" for a key clash only when no earlier send was unconfirmed', async () => {
  send = async () => refusal('22023', 'feedback key belongs to a different request');
  await openFeedback();
  await type(control('Your feedback'), 'Fresh words.');
  await press(control('Send feedback'));
  expect(text()).toContain('Your feedback was not sent as written.');
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second?.p_client_key).not.toBe(first?.p_client_key);
});

it('keeps the draft and an unconfirmed send\'s key through a pushed screen and the privacy cover, rechecking availability on return', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback('campaign');
  await type(control('Your feedback'), 'Survey links break.');
  await press(control('Send feedback'));
  const reads = calls('get_my_app_feedback_context').length;
  await screen.rerender(h(Host, { tab: null }));
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  await screen.rerender(h(Host, { tab: 'campaign' }));
  await settle();
  port.app = { ...member, privacyCovered: true };
  await screen.rerender(h(Host, { tab: 'campaign' }));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  port.app = member;
  await screen.rerender(h(Host, { tab: 'campaign' }));
  await settle();
  expect(calls('get_my_app_feedback_context')).toHaveLength(reads + 2);
  await openChoice();
  expect(calls('get_my_app_feedback_context')).toHaveLength(reads + 3);
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Survey links break.');
  send = async () => ({ data: { id: 'f4', createdAt: '2026-12-20T05:00:00Z' } });
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second).toEqual(first);
  expect(text()).toContain('Sent. Thank you.');
});

it('keeps words available to copy but not send after a failed refusal check', async () => {
  let failContext = false;
  port.rpc.mockImplementation(async (name) => {
    if (name === 'get_my_app_feedback_context') {
      if (failContext) throw new Error('offline');
      return { data: release };
    }
    if (name === 'get_my_app_feedback') return { data: list };
    if (name === 'send_app_feedback') return send();
    return { data: null };
  });
  send = async () => refusal('42501', 'app feedback is not released');
  await openFeedback();
  await type(control('Your feedback'), 'Keep these words.');
  failContext = true;
  await press(control('Send feedback'));
  await settle();
  expect(text()).toContain('Your feedback was not sent: app feedback is not available right now. Your words are still here.');
  expectCopyOnly('Keep these words.');
  expect(text()).toContain('App feedback could not be loaded.');
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')).toHaveLength(1);
  failContext = false;
  await press(control('Try again'));
  expect(text()).not.toContain('App feedback could not be loaded.');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Keep these words.');
});

it('keeps an unconfirmed send\'s key when the reply contact is gone, says why the retry was refused, then sends anew', async () => {
  send = async () => { throw new Error('network'); };
  await openFeedback('home');
  await press(control('The developers may reply to me'));
  await type(control('Your feedback'), 'Please write back.');
  await press(control('Send feedback'));
  await press(control('Close'));
  release = context('member', null);
  await openChoice();
  send = async () => refusal('22023', 'account reply contact is unavailable');
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second).toEqual(first);
  expect(second).toMatchObject({ p_reply_allowed: true });
  expect(text()).toContain('It could not be sent again, and we still cannot confirm your earlier try: it may already have been sent. Your words are still here. Your account has no name or email for a reply.');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Please write back.');
  send = async () => ({ data: { id: 'f5', createdAt: '2026-12-20T05:05:00Z' } });
  await press(control('Send feedback'));
  const third = calls('send_app_feedback')[2];
  expect(third?.p_client_key).not.toBe(first?.p_client_key);
  expect(third).toMatchObject({ p_reply_allowed: false });
  expect(text()).toContain('Sent. Thank you.');
});

it('describes the reply choice a retry sends, and drops the draft when the phone locks after the privacy cover', async () => {
  await openFeedback('home');
  await press(control('The developers may reply to me'));
  await press(control('Close'));
  release = context('member', null);
  await openChoice();
  send = async () => { throw new Error('network'); };
  await type(control('Your feedback'), 'No contact yet.');
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')[0]).toMatchObject({ p_reply_allowed: false });
  await press(control('Close'));
  release = context();
  await openChoice();
  expect(text()).toContain('Your name and email are not shown to the developers.');
  expect(text()).toContain('Sending again uses the details of your earlier try, so it cannot be sent twice.');
  send = async () => ({ data: { id: 'f7', createdAt: '2026-12-20T05:10:00Z' } });
  await press(control('Send feedback'));
  const [first, second] = calls('send_app_feedback');
  expect(second).toEqual(first);
  await press(control('Send more feedback'));
  await type(control('Your feedback'), 'Draft before the lock.');
  await press(control('Close'));
  port.app = { ...member, privacyCovered: true };
  await screen.rerender(h(Host, {}));
  port.app = { ...member, privacyCovered: true, locked: true };
  await screen.rerender(h(Host, {}));
  port.app = member;
  await screen.rerender(h(Host, {}));
  await settle();
  await openChoice();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('');
});

it('counts characters as the server does, so emoji near a limit still show the choice and the list', async () => {
  release = { released: true, context: { role: 'member', union: '✊🏽'.repeat(50) + '😀'.repeat(100), replyName: 'Rosa Diaz', replyEmail: 'rosa@example.test' } };
  list = { released: true, rows: [{ id: 'f6', body: '😀'.repeat(3000), readAt: null }], hasOlder: false };
  await openFeedback();
  expect(text()).toContain('Union: ' + '✊🏽'.repeat(50));
  expect(text()).toContain('Not read yet');
  expect(text()).not.toContain('could not be loaded');
});

it('keeps an uncertain key through proof loss, close, update guidance and a successful recheck', async () => {
  await openFeedback();
  send = async () => { throw new Error('offline'); };
  await type(control('Your feedback'), 'Same request');
  await press(control('Send feedback'));
  publication.mockResolvedValue(false);
  try {
    await press(control('Send feedback'));
    expectCopyOnly('Same request');
    expect(text()).toContain('before updating the app');
    await press(control('Close'));
    await openChoice('View feedback draft');
    expectCopyOnly('Same request');
    expect(calls('send_app_feedback')).toHaveLength(1);
  } finally {
    publication.mockResolvedValue(true);
  }
  send = async () => ({ data: { id: 'f1' } });
  await press(control('Try again'));
  await press(control('Send feedback'));
  const sent = calls('send_app_feedback');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

it('keeps an accessible draft through a suspension, close and recovery', async () => {
  send = async () => refusal('22023', 'feedback or disclosed context is invalid');
  await openFeedback();
  await type(control('Your feedback'), 'Odd wording on the survey.');
  await press(control('Send feedback'));
  expect(text()).toContain('Your feedback was not sent as written. Check it and try again. Your words are still here.');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Odd wording on the survey.');
  send = async () => refusal('42501', 'app feedback is not released');
  release = { released: false };
  await press(control('Send feedback'));
  expect(text()).toContain('App feedback is not available right now.');
  expectCopyOnly('Odd wording on the survey.');
  expect(exposedNames(screen.container)).not.toContain('Send feedback');
  await press(control('Close'));
  await openChoice('View feedback draft');
  expectCopyOnly('Odd wording on the survey.');
  release = context();
  await press(control('Try again'));
  expect(exposedNames(screen.container)).toContain('Send feedback');
  expect(calls('send_app_feedback')).toHaveLength(2);
});

it('names a failed read of the form or of the person\'s own list, never an empty list, and retries', async () => {
  let failList = true;
  port.rpc.mockImplementation(async (name) => {
    if (name === 'get_my_app_feedback') {
      if (failList) throw new Error('offline');
      return { data: { released: true, rows: [{ id: 'f9', body: 'Earlier note', readAt: '2026-12-18T10:00:00Z' }], hasOlder: true } };
    }
    return { data: release };
  });
  await openFeedback();
  expect(text()).toContain('What you sent could not be loaded.');
  expect(text()).not.toContain('You have not sent any feedback yet.');
  failList = false;
  await press(control('Try again'));
  expect(text()).toContain('Earlier note');
  expect(text()).toContain('Read');
  expect(text()).toContain('Showing the 50 you sent most recently.');
});

it('offers it in Spanish with the same details', async () => {
  port.app = { ...member, memberLanguage: 'es' };
  await openFeedback('campaign', 'Comentarios sobre la aplicación');
  expect(text()).toContain('Los lee Union Ground, que hace la aplicación. No van a tu campaña.');
  for (const line of ['Pantalla: Campaña', 'Idioma: Español', 'Función: Trabajador', 'Sindicato: Tamarack Workers United']) {
    expect(text()).toContain(line);
  }
  await type(control('Tus comentarios'), 'Me gusta.');
  await press(control('Enviar comentarios'));
  expect(calls('send_app_feedback')[0]).toMatchObject({ p_screen: 'Campaign', p_language: 'es' });
  expect(text()).toContain('Enviado. Gracias.');
});

it('keeps a store demo with no persona yet, signed-out, locked, covered, restricted and mixed-role sessions out without asking the server', async () => {
  screen = await render(h(Host, { enabled: false }));
  for (const change of [{ storeDemo: true }, { assuranceUnavailable: true }, { signOutBusy: true },
    { mode: 'signedOut' }, { mode: 'mfaRequired' }, { sessionRestricted: true }, { locked: true }, { privacyCovered: true },
    { session: null }, { session: { user: { id: 'a' }, access_token: '' } }, { dashboard: null }, { organizationID: null },
    { authorizedRoles: ['steward', 'advisor'] }]) {
    port.app = { ...member, ...change };
    await screen.rerender(h(Host, {}));
    expect(exposedNames(screen.container)).not.toContain('App feedback');
    expect(plusChoiceHandler('feedback')).toBeNull();
  }
  expect(port.rpc).not.toHaveBeenCalled();
});

it('closes the form and drops the draft when the role, campaign or account changes, and keeps it for the same scope', async () => {
  await openFeedback();
  await type(control('Your feedback'), 'Draft words');
  await press(control('Close'));
  await openChoice();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Draft words');
  port.app = { ...member, dashboard: { member: { id: 'a', chapterID: 'south' } } };
  await screen.rerender(h(Host, {}));
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  port.app = member;
  await screen.rerender(h(Host, {}));
  await settle();
  await openChoice();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('');
});

const DEMO_LIMIT = { perSession: 5, allSessions: 200, hours: 24, retryAt: null };

it('keeps the open form and a send in flight while the app returns and the route is read again', async () => {
  await openFeedback();
  await type(control('Your feedback'), 'Still typing');
  let route!: (answer: string) => void;
  port.route = new Promise((resolve) => { route = resolve; });
  const active = async () => { await act(async () => { port.active?.('active'); }); await settle(); };
  await active();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Still typing');
  let sent!: (answer: RpcResult) => void;
  send = () => new Promise((resolve) => { sent = resolve; });
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')).toHaveLength(1);
  const reads = calls('get_my_app_feedback_context').length;
  await act(async () => { route('developers'); });
  await settle();
  // The same route still means a fresh look at whether this person may send.
  expect(calls('get_my_app_feedback_context').length).toBe(reads + 1);
  await act(async () => { sent({ data: { id: 'f1' } }); });
  await settle();
  expect(text()).toContain('Sent. Thank you.');
  expect(calls('send_app_feedback')).toHaveLength(1);
});

it('refreshes a mounted route and history without turning the developer draft into a campaign report', async () => {
  port.route = 'chapter';
  const active = async () => { await act(async () => { port.active?.('active'); }); await settle(); };
  screen = await render(h(Host));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  port.route = 'developers';
  await active();
  await openChoice();
  await type(control('Your feedback'), 'Only for developers');
  release = { released: false };
  send = async () => refusal('42501', 'held');
  await press(control('Send feedback'));
  expect(text()).toContain('Sending is unavailable');
  expect(exposedNames(screen.container)).not.toContain('Send feedback');
  expectCopyOnly('Only for developers');
  release = context();
  list = { released: false };
  await press(control('Try again'));
  expect(text()).toContain('What you sent could not be loaded.');
  list = { released: true, rows: [{ id: 'restored', body: 'Refreshed history', readAt: null }], hasOlder: false };
  await press(control('Try again'));
  expect(text()).toContain('Refreshed history');
  port.route = 'chapter';
  await press(control('Send feedback'));
  expect(text()).toContain('now goes to your campaign');
  expect(text()).not.toContain('Refreshed history');
  expect(exposedNames(screen.container)).not.toContain('Send feedback');
  await press(control('Close'));
  expect(exposedNames(screen.container)).not.toContain('App feedback');
  await openChoice('View feedback draft');
  expectCopyOnly('Only for developers');
  expect(text()).not.toContain('It does not go to your campaign.');
  expect(calls('send_app_feedback')).toHaveLength(2);
});

it('holds a draft across token rotation but drops it with a pending proof on a different visit to the same demo persona', async () => {
  const persona = { ...member, storeDemo: true, sampleHat: 'member' };
  port.app = persona;
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', demo: true, limit: DEMO_LIMIT } };
  await openFeedback();
  await type(control('Your feedback'), 'Visit A only');
  port.app = { ...persona, session: login('1', 'refreshed') };
  await screen.rerender(h(Host));
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Visit A only');
  let finish!: (approved: boolean) => void;
  publication.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  await press(control('Send feedback'));
  port.app = { ...persona, session: login('2') };
  await screen.rerender(h(Host));
  await settle();
  await act(async () => { finish(true); });
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  await openChoice();
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('');
  expect(calls('send_app_feedback')).toEqual([]);
  port.app = { ...persona, session: { user: { id: 'a' }, access_token: 'unreadable' } };
  await screen.rerender(h(Host));
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(plusChoiceHandler('feedback')).toBeNull();
});

// A demo server: when it refuses a send for the limit, its context says the
// limit is full until that retry time (#15264: only the server decides).
function refusingDemo(answers: RpcResult[]): () => Promise<RpcResult> {
  return async () => {
    const answer = answers.shift()!;
    const error = answer.error as { code?: string; details?: string } | undefined;
    if (error?.code === '54000' && release && typeof release === 'object') {
      const current = release as { released: boolean; context: Record<string, unknown> };
      release = { ...current, context: { ...current.context, limit: { ...(current.context.limit as object), retryAt: error.details } } };
    }
    return answer;
  };
}


it('in the demo, asks under the persona hat, says so, states the limits, offers no reply switch and says when to retry (area 5)', async () => {
  // No authorized roles: the role can only come from the persona's hat.
  port.app = { ...member, storeDemo: true, sampleHat: 'steward', authorizedRoles: [] };
  release = { released: true, context: { role: 'steward', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } };
  const answers: RpcResult[] = [{ data: { id: 'f1', createdAt: '2026-12-21T05:00:00Z' } },
    { data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: '2099-01-01T15:30:00Z', hint: null } }];
  send = refusingDemo(answers);
  await openFeedback('work');
  expect(new Set(calls('get_my_app_feedback_context').map((args) => JSON.stringify(args)))).toEqual(new Set([JSON.stringify({ p_organization_id: 'org', p_chapter_id: 'north', p_role: 'steward' })]));
  expect(text()).toContain('This is the demo, and your feedback really goes to Union Ground.');
  expect(text()).toContain('In the demo, each visit can send 5 in any 24 hours, and the whole demo 200.');
  expect(text()).not.toContain('The developers may reply to me');
  await type(control('Your feedback'), 'Demo words');
  await press(control('Send feedback'));
  expect(text()).toContain('Sent. Thank you.');
  await press(control('Send more feedback'));
  await type(control('Your feedback'), 'More demo words');
  await press(control('Send feedback'));
  expect(text()).toMatch(/Your feedback was not sent: the demo's sending limit has been reached\. You can send again after .*2099.*\. Your words are still here\./u);
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('More demo words');
  // Until then Send stays blocked with its reason.
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')).toHaveLength(2);
  expect(calls('send_app_feedback').map((args) => args?.p_reply_allowed)).toEqual([false, false]);
  expect(calls('send_app_feedback').map((args) => args?.p_role)).toEqual(['steward', 'steward']);
});

it('in the demo, offers nothing when the server states no limits (area 5)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true } };
  screen = await render(h(Host, {}));
  await settle();
  expect(exposedNames(screen.container)).not.toContain('App feedback');
});

it('in the demo, shows the server numbers and the retry time on the group clock, re-reads limits after a send, and opens Send when the slot frees (area 5)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  const soon = new Date(Date.now() + 1200).toISOString();
  // Full from the first accepted send until the slot frees at `soon`.
  let sentOnce = false;
  let reads = 0;
  port.rpc.mockImplementation(async (name) => {
    if (name === 'get_my_app_feedback_context') {
      reads += 1;
      const full = sentOnce && Date.now() < Date.parse(soon);
      return { data: { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true,
        limit: { perSession: 3, allSessions: 50, hours: 12, retryAt: full ? soon : null } } } };
    }
    if (name === 'get_my_app_feedback') return { data: list };
    if (name === 'send_app_feedback') { sentOnce = true; return { data: { id: 'f1', createdAt: '2026-12-21T05:00:00Z' } }; }
    return { data: null };
  });
  await openFeedback('home');
  expect(text()).toContain('In the demo, each visit can send 3 in any 12 hours, and the whole demo 50.');
  const before = reads;
  await type(control('Your feedback'), 'First');
  await press(control('Send feedback'));
  await settle();
  expect(reads).toBe(before + 1);
  await press(control('Send more feedback'));
  await settle();
  await type(control('Your feedback'), 'Kept words');
  await press(control('Send feedback'));
  // The re-read said the limit is full until soon: Send was blocked, nothing sent.
  expect(calls('send_app_feedback')).toHaveLength(1);
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Kept words');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1700)); });
  await settle();
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')).toHaveLength(2);
});

it('shows a refused demo send its retry time on the group clock, and takes no bare date (area 5)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } };
  send = refusingDemo([{ data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: '2099-01-01T15:30:00+00:00', hint: null } }]);
  await openFeedback('home');
  await type(control('Your feedback'), 'Words');
  await press(control('Send feedback'));
  expect(text()).toMatch(/You can send again after [^.]*2099[^.]*\b(10|3):30\b/u);
  await screen.unmount();
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: { ...DEMO_LIMIT, retryAt: '2099-01-01' } } };
  screen = await render(h(Host, {}));
  await settle();
  expect(exposedNames(screen.container)).not.toContain('App feedback');
});

it('clears a refused demo send\'s retry time once the slot has freed (area 5)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } };
  const soon = new Date(Date.now() + 1200).toISOString();
  send = refusingDemo([{ data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: soon, hint: null } }]);
  // Once the slot is free the server says so.
  setTimeout(() => { release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } }; }, 1250);
  await openFeedback('home');
  await type(control('Your feedback'), 'Words');
  await press(control('Send feedback'));
  expect(text()).toContain('You can send again after');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1700)); });
  await settle();
  expect(text()).not.toContain('You can send again after');
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Words');
});

it('keeps Send blocked while the server says the demo limit is full, even when the phone clock says the time has passed (#15264)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  const past = new Date(Date.now() - 60_000).toISOString();
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: { ...DEMO_LIMIT, retryAt: past } } };
  await openFeedback('home');
  await type(control('Your feedback'), 'Words kept');
  await press(control('Send feedback'));
  expect(calls('send_app_feedback')).toHaveLength(0);
  expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Words kept');
});

it.each(['ios', 'android'] as const)('rechecks an unchanged demo limit until the server frees a slot (%s)', async (os) => {
  setPlatform(os);
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  const demo = { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true };
  release = { released: true, context: { ...demo, limit: DEMO_LIMIT } };
  await openFeedback('home');
  await type(control('Your feedback'), 'Words kept');
  const interval = os === 'ios' ? 60_000 : 30_000;
  const retryAt = new Date(Date.now() + (os === 'ios' ? 180_000 : -60_000)).toISOString();
  const reads = () => calls('get_my_app_feedback_context').length;
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  vi.useFakeTimers();
  try {
    send = refusingDemo([{ data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: retryAt, hint: null } }]);
    await press(control('Send feedback'));
    const initial = reads();
    await advance(interval);
    expect(reads()).toBe(initial + 1);
    await press(control('Send feedback'));
    expect(calls('send_app_feedback')).toHaveLength(1);
    release = { released: true, context: { ...demo, limit: DEMO_LIMIT } };
    await advance(interval - 1);
    expect(reads()).toBe(initial + 1);
    await advance(1);
    expect(text()).not.toContain('sending limit has been reached');
    await advance(120_000);
    expect(reads()).toBe(initial + 2);
    send = async () => ({ data: { id: 'f1', createdAt: '2026-12-21T05:00:00Z' } });
    await press(control('Send feedback'));
    expect(text()).toContain('Sent. Thank you.');
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the demo refusal through failed limit checks until a successful refresh', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  const free = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } };
  release = free;
  await openFeedback('home');
  await type(control('Your feedback'), 'Words kept');
  release = null;
  send = async () => ({ data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: '2099-01-01T15:30:00Z', hint: null } });
  vi.useFakeTimers();
  try {
    await press(control('Send feedback'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(text()).toContain("Your feedback was not sent: the demo's sending limit");
    await press(control('Send feedback'));
    expect(calls('send_app_feedback')).toHaveLength(1);
    release = free;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(text()).not.toContain('sending limit has been reached');
    expect((control('Your feedback') as HTMLTextAreaElement).value).toBe('Words kept');
  } finally {
    vi.useRealTimers();
  }
});

it('stops naming the limit in a retried send\'s message once the slot frees (#15264)', async () => {
  port.app = { ...member, storeDemo: true, sampleHat: 'member', authorizedRoles: [] };
  release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } };
  const soon = new Date(Date.now() + 1200).toISOString();
  send = refusingDemo([{ data: null }, { data: null, status: 400, error: { code: '54000', message: 'demo feedback limit reached', details: soon, hint: null } }]);
  setTimeout(() => { release = { released: true, context: { role: 'member', union: 'Tamarack Workers United', replyName: null, replyEmail: null, demo: true, limit: DEMO_LIMIT } }; }, 1250);
  await openFeedback('home');
  await type(control('Your feedback'), 'Same words');
  await press(control('Send feedback'));
  expect(text()).toContain('We could not confirm');
  await press(control('Send feedback'));
  expect(text()).toMatch(/It could not be sent again.*sending limit has been reached/u);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1700)); });
  await settle();
  expect(text()).toContain('It could not be sent again');
  expect(text()).not.toContain('sending limit has been reached');
});
