// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// #14158: a Steward's message on the phones, through
// the website's own calls. The website's half is tests/steward-message.test.jsx.
type Answer = { data: unknown; error: unknown };
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<Answer>>(),
  language: 'en', demo: false, serial: 0, push: vi.fn(), changed: vi.fn(), announced: [] as (string | null)[],
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => `op-${++port.serial}` }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: (line: string | null) => { port.announced.push(line); } }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: () => {}, warning: () => {} } }));
vi.mock('../services/peerConversations', () => ({ peerConversationsChanged: port.changed }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc })), getSupabaseClient: () => ({ rpc: port.rpc }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'member-a' } }, sharedDemoVisit: port.demo }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#000', input: '#fff', border: '#888', primary: '#060', appearance: 'light' }) }));
import { CasePageKept, type CasePageMemory } from './casePageKept';
import { StewardMessageCard } from './StewardMessageCard';

const dana = { userId: 'u-dana', name: 'Dana Ortiz', initials: 'DO', named: true };
const rae = { userId: 'u-rae', name: 'Rae Kim', initials: 'RK', named: false };
let screen: Rendered | null = null;
let list: Answer;
let send: Answer;
const show = async (props: Partial<Parameters<typeof StewardMessageCard>[0]> = {}) => {
  screen = await render(h(StewardMessageCard, { purpose: 'case_help', caseID: 'c1', heading: 'Ask for help', body: 'Please help me with issue GR-1.', ...props }));
  return screen.container;
};
const sends = () => port.rpc.mock.calls.filter(([name]) => name === 'send_steward_message').map(([, args]) => args);
beforeEach(() => {
  Object.assign(port, { language: 'en', demo: false, announced: [] });
  list = { data: { recipients: [dana] }, error: null };
  send = { data: { via: 'peer', conversationId: 'conv-1', messageId: 'm-1' }, error: null };
  port.rpc.mockImplementation(async (name) => (name === 'list_steward_message_recipients' ? list : send));
});
afterEach(async () => { await screen?.unmount(); screen = null; vi.clearAllMocks(); });

describe('a committee message on the phones', () => {
  // First in this file: no answer has come yet, so the function may not exist.
  it('stays away after a failed read where the function has never answered', async () => {
    list = { data: null, error: { code: '57014' } };
    expect((await show()).textContent).toBe('');
  });

  // A route somebody opened (StewardCaseEndedCard) never answers with nothing.
  it('answers a pressed button: a failed read with Try again, or nobody to send to', async () => {
    list = { data: null, error: { code: '57014' } };
    expect((await show({ asked: true })).textContent).toContain('Who can receive this could not be read.');
    await screen!.unmount();
    list = { data: null, error: { code: '42501', details: 'steward_message_unavailable' } };
    expect((await show({ asked: true })).textContent).toContain('No campaign lead can receive a message about this right now.');
  });

  it.each([{ code: 'PGRST202' }, { code: '42883' }, { code: '42501', details: 'steward_message_unavailable' }])('draws nothing where there is no such message or function: %o', async (error) => {
    list = { data: null, error };
    expect((await show()).textContent).toBe('');
  });

  it.each([['en', 'Only you and Dana Ortiz can read it.', 'Sent to Dana Ortiz.'], ['es', 'Solo tú y Dana Ortiz pueden leerlo.', 'Enviado a Dana Ortiz.']])('sends a fixed text in one tap after saying who reads it (%s)', async (language, readers, sent) => {
    port.language = language;
    const container = await show({ fixed: true, label: (name) => `Ask ${name}` });
    expect(container.textContent).toContain(readers);
    expect(container.textContent).toContain('Please help me with issue GR-1.');
    expect(container.querySelector('textarea, input')).toBeNull();
    await press(getExposed(container, 'Ask Dana Ortiz'));
    expect(sends()).toEqual([{ p_purpose: 'case_help', p_case_id: 'c1', p_recipient_user_id: 'u-dana', p_body: 'Please help me with issue GR-1.', p_operation_id: expect.stringMatching(/^op-/) }]);
    expect(container.textContent).toContain(sent);
    expect(port.announced.at(-1)).toBe(language === 'es' ? 'Enviado a esta persona.' : 'Sent to this person.');
    expect(port.announced.filter((line) => line?.includes('Dana'))).toEqual([]);
    expect(port.changed).toHaveBeenCalledOnce();
    await press(getExposed(container, language === 'es' ? 'Abrir la conversación' : 'Open the conversation'));
    expect(port.push).toHaveBeenCalledWith('/peer-conversation/conv-1');
  });

  it('keeps the person, the words and the key when a send is not confirmed', async () => {
    list = { data: { recipients: [dana, rae] }, error: null };
    send = { data: null, error: { code: '57014' } };
    const container = await show();
    await press(getExposed(container, 'Rae Kim'));
    await type(getExposed(container, 'Your message'), 'My own words');
    await press(getExposed(container, 'Send to Rae Kim'));
    expect(container.textContent).toContain('We could not confirm that it was sent.');
    send = { data: { via: 'steward', conversationId: 'conv-2' }, error: null };
    await press(getExposed(container, 'Send to Rae Kim'));
    const [first, second] = sends();
    expect(first).toMatchObject({ p_recipient_user_id: 'u-rae', p_body: 'My own words' });
    expect(second).toEqual(first);
    await press(getExposed(container, 'Open the conversation'));
    expect(port.push).toHaveBeenCalledWith('/messages');
  });

  it('keeps the key through a session check that takes the card away, and drops it once the answer is seen', async () => {
    send = { data: null, error: { code: '57014' } };
    let container = await show({ caseID: 'c-remount', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await screen?.unmount();
    send = { data: { via: 'peer', conversationId: 'conv-1' }, error: null };
    for (let turn = 0; turn < 2; turn += 1) {
      container = await show({ caseID: 'c-remount', fixed: true });
      await press(getExposed(container, 'Send to Dana Ortiz'));
      await screen?.unmount();
    }
    const [first, again, later] = sends().map((args) => args.p_operation_id);
    expect(again).toBe(first);
    expect(later).not.toBe(first);
    screen = null;
  });

  it('says once that an answer came while the card was away, and then sends a new message', async () => {
    let answerLate: (answer: Answer) => void = () => {};
    port.rpc.mockImplementation((name) => (name === 'list_steward_message_recipients' ? Promise.resolve(list) : new Promise<Answer>((resolve) => { answerLate = resolve; })));
    let container = await show({ caseID: 'c-late', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await screen?.unmount();
    answerLate({ data: { via: 'peer', conversationId: 'late' }, error: null });
    await Promise.resolve();
    port.rpc.mockImplementation(async (name) => (name === 'list_steward_message_recipients' ? list : send));
    container = await show({ caseID: 'c-late', fixed: true });
    expect(container.textContent).toContain('Sent to Dana Ortiz.');
    await press(getExposed(container, 'Open the conversation'));
    expect(port.push).toHaveBeenCalledWith('/peer-conversation/late');
    await screen?.unmount();
    container = await show({ caseID: 'c-late', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    const [first, later] = sends();
    expect(later?.p_operation_id).not.toBe(first?.p_operation_id);
  });

  it.each([
    [{ code: '42501', details: 'steward_message_recipient_unavailable' }, 'It may have arrived.'],
    [{ code: '42501', message: 'step-up required' }, 'We could not confirm your first try. Sign in with your password'],
  ])('never reads a refused retry as proof that the first try did not arrive: %o', async (refusal, line) => {
    const caseID = `c-${line.length}`;
    send = { data: null, error: { code: '57014' } };
    const container = await show({ caseID, fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    send = { data: null, error: refusal };
    await press(getExposed(container, 'Send to Dana Ortiz'));
    expect(container.textContent).toContain(line);
    expect(container.textContent).not.toMatch(/nothing was sent|Not sent/);
    const [first, second] = sends();
    expect(second?.p_operation_id).toBe(first?.p_operation_id);
  });

  // The cases of #15894; the shared store has its own in tests/steward-message.test.jsx.
  const held = () => {
    const answers: ((answer: Answer) => void)[] = [];
    port.rpc.mockImplementation((name) => (name === 'list_steward_message_recipients' ? Promise.resolve(list) : new Promise<Answer>((resolve) => { answers.push(resolve); })));
    return async (index: number, answer: Answer) => { await act(async () => { answers[index]?.(answer); await Promise.resolve(); }); };
  };
  const arrived: Answer = { data: { via: 'peer', conversationId: 'late' }, error: null };

  it('says the late answer of the person it was sent to, also when that person is no longer on the list', async () => {
    for (const later of [[dana, rae], [dana], []]) {
      list = { data: { recipients: [dana, rae] }, error: null };
      const answer = held();
      let container = await show({ caseID: 'c-second', fixed: true });
      await press(getExposed(container, 'Rae Kim'));
      await press(getExposed(container, 'Send to Rae Kim'));
      await screen?.unmount();
      await answer(0, arrived);
      list = { data: { recipients: later }, error: null };
      container = await show({ caseID: 'c-second', fixed: true });
      expect(container.textContent).toContain('Sent to Rae Kim.');
      await screen?.unmount();
    }
    screen = null;
  });

  it('keeps the key while another try was lost, and says one message once', async () => {
    const answer = held();
    let container = await show({ caseID: 'c-two', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await screen?.unmount();
    container = await show({ caseID: 'c-two', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await answer(0, { data: null, error: { code: '42501', message: 'step-up required' } });
    await answer(1, { data: null, error: { code: '57014' } });
    expect(container.textContent).toContain('Sending again will not send it twice.');
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await answer(2, arrived);
    expect(container.textContent).toContain('Sent to Dana Ortiz.');
    expect(new Set(sends().map((args) => args.p_operation_id)).size).toBe(1);
    await screen?.unmount();
    container = await show({ caseID: 'c-two', fixed: true });
    expect(container.textContent).not.toContain('Sent to Dana Ortiz.');
  });

  it('says one message once when both tries are answered', async () => {
    const answer = held();
    let container = await show({ caseID: 'c-both', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await screen?.unmount();
    container = await show({ caseID: 'c-both', fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await answer(0, arrived);
    await answer(1, arrived);
    expect(container.textContent).toContain('Sent to Dana Ortiz.');
    await screen?.unmount();
    container = await show({ caseID: 'c-both', fixed: true });
    expect(container.textContent).not.toContain('Sent to Dana Ortiz.');
    expect(getExposed(container, 'Send to Dana Ortiz')).toBeTruthy();
  });

  it('says one message once when its two tries are answered one after the other, both while the card was away', async () => {
    const answer = held();
    for (let turn = 0; turn < 2; turn += 1) {
      await press(getExposed(await show({ caseID: 'c-apart', fixed: true }), 'Send to Dana Ortiz'));
      await screen?.unmount();
    }
    await answer(0, arrived);
    expect((await show({ caseID: 'c-apart', fixed: true })).textContent).toContain('Sent to Dana Ortiz.');
    await screen?.unmount();
    await answer(1, arrived);
    const container = await show({ caseID: 'c-apart', fixed: true });
    expect(container.textContent).not.toContain('Sent to Dana Ortiz.');
    expect(getExposed(container, 'Send to Dana Ortiz')).toBeTruthy();
  });

  it('does not send the same words to a second person when the first one’s answer came in meanwhile', async () => {
    list = { data: { recipients: [dana, rae] }, error: null };
    const answer = held();
    let container = await show({ caseID: 'c-meanwhile', fixed: true });
    await press(getExposed(container, 'Rae Kim'));
    await press(getExposed(container, 'Send to Rae Kim'));
    await screen?.unmount();
    container = await show({ caseID: 'c-meanwhile', fixed: true });
    await answer(0, arrived);
    await press(getExposed(container, 'Send to Dana Ortiz'));
    expect(container.textContent).toContain('Sent to Rae Kim.');
    expect(sends()).toHaveLength(1);
  });

  it('does not send typed words again that arrived while the card was away', async () => {
    const answer = held();
    let container = await show({ caseID: 'c-typed' });
    await type(getExposed(container, 'Your message'), 'My words');
    await press(getExposed(container, 'Send to Dana Ortiz'));
    await screen?.unmount();
    await answer(0, arrived);
    container = await show({ caseID: 'c-typed' });
    await type(getExposed(container, 'Your message'), 'My words');
    await press(getExposed(container, 'Send to Dana Ortiz'));
    expect(container.textContent).toContain('Sent to Dana Ortiz.');
    expect(sends()).toHaveLength(1);
  });

  // #15869: on a case page the card goes while the app checks the sign-in, and comes back.
  it('keeps the person and the words typed on an open issue page, and never offers sent ones again', async () => {
    list = { data: { recipients: [dana, rae] }, error: null };
    const memory: CasePageMemory = { values: new Map(), cards: new Set() };
    const draw = (key: string) => h(CasePageKept.Provider, { value: memory }, h(StewardMessageCard, { key, purpose: 'case_help', caseID: 'c-page', heading: 'Ask for help', body: 'Please help.' }));
    const message = () => (getExposed(screen!.container, 'Your message') as HTMLTextAreaElement).value;
    screen = await render(draw('first'));
    await press(getExposed(screen.container, 'Rae Kim'));
    await type(getExposed(screen.container, 'Your message'), 'My words');
    await screen.rerender(draw('second'));
    expect(message()).toBe('My words');
    const answer = held();
    await press(getExposed(screen.container, 'Send to Rae Kim'));
    await screen.rerender(h('p'));
    await answer(0, arrived);
    await screen.rerender(draw('third'));
    expect(screen.container.textContent).toContain('Sent to Rae Kim.');
    await screen.rerender(draw('fourth'));
    expect(message()).toBe('Please help.');
    expect(sends()).toHaveLength(1);
  });

  it.each([['en', 'Your message', 'Rae Kim', 'cannot receive it any more', 'this person'], ['es', 'Tu mensaje', 'Rae Kim', 'ya no puede recibirlo', 'esta persona']])('says so before kept words go to somebody else than the person picked (%s)', async (language, label, name, gone, somebody) => {
    const said = `${name} ${gone}`;
    port.language = language;
    list = { data: { recipients: [dana, rae] }, error: null };
    const memory: CasePageMemory = { values: new Map(), cards: new Set() };
    const draw = (key: string) => h(CasePageKept.Provider, { value: memory }, h(StewardMessageCard, { key, purpose: 'case_help', caseID: 'c-gone', heading: 'Ask for help', body: 'Please help.' }));
    screen = await render(draw('first'));
    await press(getExposed(screen.container, 'Rae Kim'));
    await type(getExposed(screen.container, label), 'For Rae');
    expect(screen.container.textContent).not.toContain(said);
    list = { data: { recipients: [dana] }, error: null };
    await screen.rerender(draw('second'));
    expect(screen.container.textContent).toContain(said);
    // Drawn with the name, said without it.
    expect(port.announced.at(-1)?.toLowerCase()).toContain(`${somebody} ${gone}`);
    expect(port.announced.filter((line) => line?.includes('Rae'))).toEqual([]);
    expect((getExposed(screen.container, label) as HTMLTextAreaElement).value).toBe('For Rae');
    expect(sends()).toEqual([]);
  });

  // Found by the reader of these repairs: the pick outlives the send, and the words do not.
  it.each(['while the card was there', 'while it was away'])('never says that nothing was sent after the message was sent (answered %s)', async (when) => {
    list = { data: { recipients: [dana, rae] }, error: null };
    const memory: CasePageMemory = { values: new Map(), cards: new Set() };
    const draw = (key: string) => h(CasePageKept.Provider, { value: memory }, h(StewardMessageCard, { key, purpose: 'case_help', caseID: `c-sent ${when}`, heading: 'Ask for help', body: 'Please help.' }));
    screen = await render(draw('first'));
    await press(getExposed(screen.container, 'Rae Kim'));
    await type(getExposed(screen.container, 'Your message'), 'For Rae');
    const answer = when === 'while it was away' ? held() : null;
    await press(getExposed(screen.container, 'Send to Rae Kim'));
    if (answer) { await screen.rerender(h('p')); await answer(0, arrived); }
    expect(sends()).toHaveLength(1);
    list = { data: { recipients: [dana] }, error: null };
    await screen.rerender(draw('second'));
    expect(screen.container.textContent).not.toContain('nothing was sent');
    if (answer) expect(screen.container.textContent).toContain('Sent to Rae Kim.');
  });

  it('asks again who can receive it when the person no longer can', async () => {
    send = { data: null, error: { code: '42501', details: 'steward_message_recipient_unavailable' } };
    const container = await show({ caseID: 'c-refused' });
    await type(getExposed(container, 'Your message'), 'My own words');
    list = { data: { recipients: [rae] }, error: null };
    await press(getExposed(container, 'Send to Dana Ortiz'));
    expect(container.textContent).toContain('Dana Ortiz cannot receive it any more, so nothing was sent.');
    send = { data: { via: 'peer', conversationId: 'conv-1' }, error: null };
    await press(getExposed(container, 'Send to Rae Kim'));
    expect(sends().at(-1)).toMatchObject({ p_recipient_user_id: 'u-rae', p_body: 'My own words' });
  });

  it('sends nothing in the shared demo, and says so', async () => {
    port.demo = true;
    const container = await show({ fixed: true });
    await press(getExposed(container, 'Send to Dana Ortiz'));
    expect(sends()).toEqual([]);
    expect(container.textContent).toContain('Practice only');
  });

  it('says when nobody can receive it, and offers Try again when that could not be read', async () => {
    list = { data: { recipients: [] }, error: null };
    let container = await show();
    expect(container.textContent).toContain('No campaign lead can receive a message');
    expect(exposedNames(container)).not.toContain('Send to ');
    await screen?.unmount();
    list = { data: null, error: { code: '57014' } };
    container = await show();
    expect(container.textContent).toContain('Who can receive this could not be read.');
    list = { data: { recipients: [dana] }, error: null };
    await press(getExposed(container, 'Try again'));
    expect(getExposed(container, 'Send to Dana Ortiz')).toBeTruthy();
  });
});
