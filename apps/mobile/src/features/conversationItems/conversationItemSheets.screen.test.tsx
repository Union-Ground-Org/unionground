// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubPlainRequire } from '../../testing/plainRequire';

// REQ-UNIONGROUND-NATIVE-CONVERSATION-NAMED-ITEM-SHARING-20261211 (#14123): the
// two ways a task or saved form is named in a conversation on the phones.
// Share in a conversation reads the item again before anything is written,
// keeps the text and the item when a send is not confirmed, and retries with
// the same operation key, so a lost answer is never a second message. The +
// picker searches only what the person may open, with All, Tasks and Forms for
// a role that opens tasks and Forms alone otherwise.

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  mayOpenTasks: true,
  push: vi.fn(),
  uuid: 0,
  api: null as unknown,
  peerChanged: vi.fn(),
}));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/StatusPill', async () => ({ StatusPill: (await import('../../testing/uiStandIn')).StatusPill }));
vi.mock('../../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, footer }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode }) =>
    open ? h('div', { role: 'dialog', 'aria-label': title }, children, footer) : null,
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: { user: { id: 'member-a' } }, organizationID: 'org-a' }) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('../../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: () => undefined }));
vi.mock('../../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText(state.language), language: state.language, locale: state.language }) };
});
vi.mock('../../services/peerConversations', () => ({ peerConversationsChanged: state.peerChanged }));
vi.mock('./useConversationItemsApi', () => ({
  useConversationItemsApi: () => ({ api: state.api, canShare: true, hat: 'member', scopeKey: 'scope', mayOpenTasks: state.mayOpenTasks }),
}));

import { forgetPasswordSignIn, passwordSignIn } from '../../testing/passwordSignIn';
import { press, render, type, getExposed, type Rendered } from '../../testing/reactNativeStandIn';
import { nativeUiText } from '../../lib/nativeUiCopy';
import type { NamedItem } from '../../lib/conversationNamedItems';
import { ShareItemSheet } from './ShareItemSheet';
import { ConversationItemPicker } from './ConversationItemPicker';

const form: NamedItem = { kind: 'form', id: 'form-1', title: 'Issue statement', status: 'submitted', dueOn: null, closedAt: null };
const destinations = [
  { kind: 'private' as const, id: 'conv-1', title: 'My committee member', surface: 'member' as const },
  { kind: 'peer' as const, id: 'peer-1', title: 'Pat Rivera', surface: 'member' as const },
];

function fakeApi(overrides: Record<string, unknown> = {}) {
  return {
    item: vi.fn(async () => form),
    conversations: vi.fn(async () => ({ items: destinations, nextCursor: null })),
    items: vi.fn(async ({ kind }: { kind: string | null }) => ({ items: kind === 'task' ? [] : [form], nextCursor: null })),
    send: vi.fn(async () => ({ messageID: 'message-9', message: { id: 'message-9' } })),
    ...overrides,
  };
}

let view: Rendered | null = null;
// The sheet loads expo-crypto and haptics with a plain require at first use.
let restoreRequire: () => void = () => {};
beforeAll(() => {
  restoreRequire = stubPlainRequire({
    'expo-crypto': { randomUUID: () => `key-${++state.uuid}` },
    '../../services/haptics': { haptics: { success: async () => undefined, warning: async () => undefined } },
  });
});
afterAll(() => restoreRequire());
beforeEach(() => { state.language = 'en'; state.mayOpenTasks = true; state.push.mockReset(); state.peerChanged.mockReset(); state.uuid = 0; });
afterEach(async () => { await view?.unmount(); view = null; });

async function settle() {
  const { act } = await import('react');
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe('Share in a conversation on the phones', () => {
  it('reads the item again, sends it with the message and offers the conversation', async () => {
    const api = fakeApi();
    state.api = api;
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} }));
    await settle();
    expect(api.item).toHaveBeenCalledWith('form', 'form-1', 'en');
    expect(view.container.textContent).toContain('Sharing this item grants no access.');
    await press(getExposed(view.container, 'Pat Rivera, Private conversation'));
    await type(getExposed(view.container, 'Message'), 'Can you look at this?');
    await press(getExposed(view.container, 'Send'));
    await settle();
    expect(api.send).toHaveBeenCalledWith({ kind: 'peer', conversationID: 'peer-1', body: 'Can you look at this?', item: form, operationID: 'key-1' });
    expect(view.container.textContent).toContain('Message sent.');
    // Ledger 1712 (c): a peer share tells Messages, as a plain peer send does.
    expect(state.peerChanged).toHaveBeenCalledTimes(1);
    await press(getExposed(view.container, 'Open conversation'));
    expect(state.push).toHaveBeenCalledWith('/peer-conversation/peer-1');
  });

  it('keeps the words, the chosen conversation and a removed item when the app comes back and reads the lists again', async () => {
    state.api = fakeApi();
    const sheet = () => h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} });
    view = await render(sheet());
    await settle();
    await press(getExposed(view.container, 'Pat Rivera, Private conversation'));
    await type(getExposed(view.container, 'Message'), 'Can you look at this?');
    await press(getExposed(view.container, 'Remove attached item: Issue statement'));
    state.api = null; await view.rerender(sheet()); await settle();
    // The chosen conversation is on a later page of the new answer.
    const send = vi.fn(async () => ({ messageID: 'message-9', message: { id: 'message-9' } }));
    state.api = fakeApi({ send, conversations: vi.fn(async () => ({ items: destinations.slice(0, 1), nextCursor: 'more' })) });
    await view.rerender(sheet()); await settle();
    await press(getExposed(view.container, 'Send'));
    await settle();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ conversationID: 'peer-1', body: 'Can you look at this?', item: null }));
  });

  describe('a send, and the lists read again when the app comes back', () => {
    const notConfirmed = 'The message was not confirmed.';
    const answer = { messageID: 'message-9', message: { id: 'message-9' } };
    const offline = async () => { throw new Error('offline'); };
    const text = () => view!.container.textContent;
    const sheet = () => h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} });
    const start = async (send: unknown, more: Record<string, unknown> = {}) => {
      state.api = fakeApi({ send, ...more });
      view = await render(sheet()); await settle();
      await press(getExposed(view.container, 'Pat Rivera, Private conversation'));
      await type(getExposed(view.container, 'Message'), 'Please check');
      await press(getExposed(view.container, 'Send')); await settle();
    };
    const comeBack = async (more: Record<string, unknown>) => {
      state.api = null; await view!.rerender(sheet()); await settle();
      state.api = fakeApi(more); await view!.rerender(sheet()); await settle();
    };
    const operations = (send: { mock: { calls: unknown[][] } }) => send.mock.calls.map(([request]) => Reflect.get(Object(request), 'operationID'));

    it('leaves a sent message sent, with nothing to send again', async () => {
      const send = vi.fn(async () => answer);
      await start(send);
      await comeBack({ send, conversations: offline });
      expect(text()).toContain('Message sent.');
      expect(text()).not.toContain(notConfirmed);
      expect(() => getExposed(view!.container, 'Retry')).toThrow();
    });

    it('ends as sent only when the answer comes after the return', async () => {
      let arrive: (value: unknown) => void = () => {};
      const send = vi.fn(() => new Promise((resolve) => { arrive = resolve; }));
      await start(send);
      await comeBack({ send });
      expect(text()).not.toContain(notConfirmed);
      arrive(answer); await settle();
      expect(text()).toContain('Message sent.');
      expect(text()).not.toContain(notConfirmed);
    });

    it.each<[string, Record<string, unknown>]>([['are read', {}], ['cannot be read', { conversations: offline }], ['no longer hold the item', { item: async () => null }]])(
      'keeps a lost answer to its Retry and its key when the lists %s', async (_what, more) => {
        const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer);
        await start(send);
        await comeBack({ send, ...more });
        expect(text()).toContain(notConfirmed);
        expect(() => getExposed(view!.container, 'Remove attached item: Issue statement')).toThrow();
        await press(getExposed(view!.container, 'Retry')); await settle();
        expect(operations(send)).toEqual(['key-1', 'key-1']);
        expect(text()).toContain('Message sent.');
      });

    it('keeps a lost answer to its Retry when the app comes back while Show more is still running', async () => {
      const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer);
      let arrive: (value: unknown) => void = () => {};
      const pages = vi.fn().mockResolvedValueOnce({ items: destinations, nextCursor: 'more' }).mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
      await start(send, { conversations: pages });
      await press(getExposed(view!.container, 'Show more')); await settle();
      await comeBack({ send });
      arrive({ items: [], nextCursor: null }); await settle();
      expect(text()).toContain(notConfirmed);
      expect(() => getExposed(view!.container, 'Remove attached item: Issue statement')).toThrow();
      await press(getExposed(view!.container, 'Retry')); await settle();
      expect(operations(send)).toEqual(['key-1', 'key-1']);
    });

    it('does not choose a refused conversation again', async () => {
      const send = vi.fn().mockRejectedValue(Object.assign(new Error('conversation'), { code: '42501' }));
      await start(send);
      expect(text()).toContain('You can no longer write in that conversation.');
      await comeBack({ send, conversations: async () => ({ items: destinations.slice(0, 1), nextCursor: 'more' }) });
      expect(() => getExposed(view!.container, 'Pat Rivera, Private conversation')).toThrow();
    });

    it.each([true, false])('keeps a lost answer to its Retry through Show more (answered %s)', async (answered) => {
      const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer);
      const pages = vi.fn().mockResolvedValueOnce({ items: destinations, nextCursor: 'more' });
      if (answered) pages.mockResolvedValue({ items: [], nextCursor: null }); else pages.mockImplementation(offline);
      await start(send, { conversations: pages });
      await press(getExposed(view!.container, 'Show more')); await settle();
      expect(() => getExposed(view!.container, 'Remove attached item: Issue statement')).toThrow();
      await press(getExposed(view!.container, 'Retry')); await settle();
      expect(operations(send)).toEqual(['key-1', 'key-1']);
    });
  });

  it('keeps the text, the item and the conversation when a demo visitor\'s send was practice (#16388)', async () => {
    state.language = 'en';
    const t = nativeUiText('en');
    state.api = fakeApi({ send: vi.fn().mockRejectedValue({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' }) });
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} }));
    await settle();
    await press(getExposed(view.container, `My committee member, ${t('The committee conversation')}`));
    await type(getExposed(view.container, t('Message')), 'Please check');
    await press(getExposed(view.container, t('Send')));
    await settle();
    expect((getExposed(view.container, t('Message')) as HTMLTextAreaElement).value).toBe('Please check');
    expect(view.container.textContent).toContain('Issue statement');
    expect(view.container.textContent).not.toContain(t('Message sent.'));
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the text and the item after an unconfirmed send, and retries with the same key (%s)', async (language) => {
    state.language = language;
    const t = nativeUiText(language);
    const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ messageID: 'message-9', message: { id: 'message-9' } });
    state.api = fakeApi({ send });
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} }));
    await settle();
    await press(getExposed(view.container, `My committee member, ${t('The committee conversation')}`));
    await type(getExposed(view.container, t('Message')), 'Please check');
    await press(getExposed(view.container, t('Send')));
    await settle();
    expect(view.container.textContent).toContain(t('The message was not confirmed. Your text and attached item are kept. Retry to check the result safely.'));
    expect((getExposed(view.container, t('Message')) as HTMLTextAreaElement).value).toBe('Please check');
    expect(view.container.textContent).toContain('Issue statement');
    // Ledger 1712 (d): no Remove until Retry answers, so the retry keeps its key.
    expect(() => getExposed(view!.container, `${t('Remove attached item')}: Issue statement`)).toThrow();
    await press(getExposed(view.container, t('Retry')));
    await settle();
    expect(send.mock.calls.map(([request]) => (request as { operationID: string }).operationID)).toEqual(['key-1', 'key-1']);
    expect(view.container.textContent).toContain(t('Message sent.'));
    await press(getExposed(view.container, t('Open conversation')));
    expect(state.push).toHaveBeenCalledWith('/conversation/conv-1?message=message-9');
  });

  it('says when the item is no longer available, and still sends the text once it is removed', async () => {
    const send = vi.fn().mockRejectedValueOnce({ code: '42501', message: 'item unavailable' }).mockResolvedValueOnce({ messageID: 'm', message: { id: 'm' } });
    state.api = fakeApi({ send });
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} }));
    await settle();
    await press(getExposed(view.container, 'Pat Rivera, Private conversation'));
    await type(getExposed(view.container, 'Message'), 'Here it is');
    await press(getExposed(view.container, 'Send'));
    await settle();
    expect(view.container.textContent).toContain('This item is no longer available to you.');
    await press(getExposed(view.container, 'Remove attached item: Issue statement'));
    await press(getExposed(view.container, 'Send'));
    await settle();
    expect(send.mock.calls[1]?.[0]).toMatchObject({ body: 'Here it is', item: null });
  });

  it('refuses before writing anything when the person may not open the item', async () => {
    const api = fakeApi({ item: vi.fn(async () => null) });
    state.api = api;
    view = await render(h(ShareItemSheet, { kind: 'task', id: 'task-1', onClose: () => {} }));
    await settle();
    expect(view.container.textContent).toContain('This item is no longer available to you.');
    expect(view.container.textContent).not.toContain('Issue statement');
    expect(api.send).not.toHaveBeenCalled();
  });
});

describe('the + picker in the message field', () => {
  it('offers All, Tasks and Forms to a role that opens tasks, and picks an item', async () => {
    const api = fakeApi();
    const onPick = vi.fn();
    const onClose = vi.fn();
    view = await render(h(ConversationItemPicker, { open: true, api: api as never, mayOpenTasks: true, onPick, onClose }));
    await settle();
    expect(api.items).toHaveBeenLastCalledWith({ query: '', kind: null, cursor: null, language: 'en' });
    await press(getExposed(view.container, 'Tasks'));
    await settle();
    expect(api.items).toHaveBeenLastCalledWith({ query: '', kind: 'task', cursor: null, language: 'en' });
    expect(view.container.textContent).toContain('No matching tasks or forms.');
    await press(getExposed(view.container, 'Forms'));
    await settle();
    await type(getExposed(view.container, 'Search tasks and forms'), 'griev');
    await settle();
    expect(api.items).toHaveBeenLastCalledWith({ query: 'griev', kind: 'form', cursor: null, language: 'en' });
    await press(getExposed(view.container, 'Form, Issue statement'));
    expect(onPick).toHaveBeenCalledWith(form);
    expect(onClose).toHaveBeenCalled();
  });

  it('offers forms only to a role that does not open tasks', async () => {
    const api = fakeApi();
    view = await render(h(ConversationItemPicker, { open: true, api: api as never, mayOpenTasks: false, onPick: () => {}, onClose: () => {} }));
    await settle();
    expect(api.items).toHaveBeenLastCalledWith({ query: '', kind: 'form', cursor: null, language: 'en' });
    expect(() => getExposed(view!.container, 'Tasks')).toThrow();
  });

  it.each<'en' | 'es'>(['en', 'es'])('says a failed read and retries it (%s)', async (language) => {
    state.language = language;
    const t = nativeUiText(language);
    const items = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [form], nextCursor: null });
    view = await render(h(ConversationItemPicker, { open: true, api: fakeApi({ items }) as never, mayOpenTasks: true, onPick: () => {}, onClose: () => {} }));
    await settle();
    expect(view.container.textContent).toContain(t('These items could not be loaded. Retry to check your current access.'));
    await press(getExposed(view.container, t('Retry')));
    await settle();
    expect(view.container.textContent).toContain('Issue statement');
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('a message beside a shared form, through the password sign-in', () => {
  afterEach(forgetPasswordSignIn);
  const words = 'Can you look at this?';
  const open = async (overrides: Record<string, unknown> = {}) => {
    const api = fakeApi(overrides);
    state.api = api;
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {} }));
    await settle();
    return api;
  };
  const again = async (overrides: Record<string, unknown> = {}) => { await passwordSignIn(() => view!.unmount()); return open(overrides); };
  const field = () => getExposed(view!.container, 'Message') as HTMLTextAreaElement;
  const choose = (name: string) => press(getExposed(view!.container, name));
  const send = async () => { await press(getExposed(view!.container, 'Send')); await settle(); };

  it('is back with its conversation from a later page, and without the form that was taken off', async () => {
    const later: (typeof destinations)[number] = { kind: 'peer', id: 'peer-9', title: 'Jo Park', surface: 'member' };
    const conversations = vi.fn(async (cursor: string | null) => (cursor ? { items: [later], nextCursor: null } : { items: destinations, nextCursor: '2' }));
    await open({ conversations });
    await choose('Show more');
    await settle();
    await choose('Jo Park, Private conversation');
    await choose('Remove attached item: Issue statement');
    await type(field(), words);
    const api = await again({ conversations });
    expect(field().value).toBe(words);
    await send();
    expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ conversationID: 'peer-9', body: words, item: null }));
  });
  it('is back after the refusal, and not where its answer was lost, but is for another conversation', async () => {
    await open({ send: vi.fn().mockRejectedValue({ code: '42501', message: 'step-up required' }) });
    await choose('Pat Rivera, Private conversation');
    await type(field(), words);
    await send();
    await again({ send: vi.fn().mockRejectedValue(new TypeError('Network request failed')) });
    expect(field().value).toBe(words);
    await send();
    await choose('My committee member, The committee conversation');
    await again({ send: vi.fn().mockRejectedValue(new TypeError('Network request failed')) });
    expect(field().value).toBe(words);
    await send();
    await again();
    expect(field().value).toBe('');
  });
});
