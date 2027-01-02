// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubPlainRequire } from '../../testing/plainRequire';

// #16042: closing Share in a conversation unmounts it, and the message typed
// beside the shared task or form went with it.

const state = vi.hoisted(() => ({ api: null as unknown, uuid: 0 }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/BottomSheet', () => ({
  BottomSheet: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => h('div', { role: 'dialog' }, children, footer),
}));
vi.mock('../../state/AppProvider', async () => (await import('../../testing/retainedDraftHarness')).appProviderStandIn);
vi.mock('../../services/supabase', () => ({ captureSessionWriter: () => ({}) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: () => undefined }));
vi.mock('../../services/peerConversations', () => ({ peerConversationsChanged: vi.fn() }));
vi.mock('./useConversationItemsApi', () => ({ useConversationItemsApi: () => ({ api: state.api }) }));

import { getExposed, press, render, type, type Rendered } from '../../testing/reactNativeStandIn';
import { boot, harnessApp, leaveOrganization, otherAccount, restore, signIn, signOut } from '../../testing/retainedDraftHarness';
import type { NamedItem } from '../../lib/conversationNamedItems';
import { ShareItemAction, ShareItemWindowSheet, useShareItemWindow } from './ShareItemAction';
import { ShareItemSheet } from './ShareItemSheet';

const form: NamedItem = { kind: 'form', id: 'form-1', title: 'Issue statement', status: 'submitted', dueOn: null, closedAt: null };
type Send = (request: { conversationID: string; body: string; item: NamedItem | null; operationID: string }) => Promise<{ messageID: string }>;
const send = vi.fn<Send>();
let view: Rendered | null = null;
let restoreRequire: () => void = () => {};
beforeAll(() => {
  restoreRequire = stubPlainRequire({
    './ShareItemSheet': { ShareItemSheet },
    'expo-crypto': { randomUUID: () => `key-${++state.uuid}` },
    '../../services/haptics': { haptics: { success: async () => undefined, warning: async () => undefined } },
  });
});
afterAll(() => restoreRequire());
beforeEach(() => {
  signIn();
  send.mockReset().mockResolvedValue({ messageID: 'message-9' });
  state.api = {
    item: async () => form,
    conversations: async () => ({ items: [{ kind: 'peer', id: 'peer-1', title: 'Pat Rivera', surface: 'member' }, { kind: 'peer', id: 'peer-2', title: 'Lee Park', surface: 'member' }], nextCursor: null }),
    send,
  };
});
const close = async () => { await view?.unmount(); view = null; };
afterEach(close);

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function open(id = 'form-1') {
  await close();
  view = await render(h(ShareItemSheet, { kind: 'form', id, onClose: () => {} }));
  await settle();
}
const field = () => getExposed(view!.container, 'Message') as HTMLTextAreaElement;
const tap = async (name: string) => { await press(getExposed(view!.container, name)); await settle(); };

it('has the message and its conversation again, for this item only, until it is sent', async () => {
  await open();
  await tap('Pat Rivera, Private conversation');
  await type(field(), 'Can you look at');
  await open('form-2');
  expect(field().value).toBe('');
  await close();
  boot();
  restore();
  await open();
  expect(field().value).toBe('Can you look at');
  await tap('Send');
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ conversationID: 'peer-1', body: 'Can you look at', item: form }));
  await open();
  expect(field().value).toBe('');
});

it('says after a lost answer that it is not confirmed, and retries with the same key', async () => {
  send.mockRejectedValueOnce(new TypeError('Network request failed'));
  await open();
  await tap('Pat Rivera, Private conversation');
  await type(field(), 'Sent or not?');
  await tap('Send');
  await open();
  expect(field().value).toBe('Sent or not?');
  expect(view!.container.textContent).toContain('The message was not confirmed.');
  await tap('Retry');
  const [first, second] = send.mock.calls.map(([request]) => request.operationID);
  expect(second).toBe(first);
  expect(view!.container.textContent).toContain('Message sent.');
  await open();
  expect(field().value).toBe('');
});

// Each return to the app checks the session, and for a moment the app names no
// organization, also after its reads are confirmed. The window alone; a page
// the check takes away (Forms) is in formsEditorResume.screen.test.tsx.
describe('an open window when the app comes back and its page is kept', () => {
  function Page() {
    const share = useShareItemWindow('form');
    return h('div', null, h(ShareItemAction, { share, id: 'form-1' }), h(ShareItemWindowSheet, { share }));
  }
  const page = () => h(Page);
  const draw = async () => { await view!.rerender(page()); await settle(); };
  const sheet = () => view!.container.querySelector('[role="dialog"]');
  const nothingOfIt = () => {
    expect(sheet()).toBeNull();
    expect([...view!.container.querySelectorAll('textarea,input')].map((one) => (one as HTMLInputElement).value).join() + view!.container.textContent).not.toContain('Only between us');
  };
  async function typeAndLeave() {
    await close();
    view = await render(page());
    await tap('Share in a conversation');
    await type(field(), 'Only between us');
    boot(); harnessApp().organizationID = null; await draw();
  }
  const confirmed = async () => { harnessApp().mode = 'booting'; harnessApp().organizationID = null; await draw(); };

  it('is still open for the same person, with the words', async () => {
    await typeAndLeave();
    restore(); await confirmed();
    restore(); await draw();
    expect(sheet()).not.toBeNull();
    expect(field().value).toBe('Only between us');
  });

  it.each<[string, () => void]>([['another person', otherAccount], ['another organization', leaveOrganization]])('is gone for %s, words and all, also on the way back', async (_who, arrive) => {
    await typeAndLeave();
    arrive(); await confirmed(); nothingOfIt();
    arrive(); await draw(); nothingOfIt();
    await tap('Share in a conversation');
    expect(field().value).toBe('');
    await close();
    view = await render(page());
    signIn(); await draw(); nothingOfIt();
  });

  it('is gone after a sign-out, for the next person and for the same one', async () => {
    for (const next of [otherAccount, () => signIn()]) {
      signIn();
      await typeAndLeave();
      signOut(); await draw(); nothingOfIt();
      next(); await draw(); nothingOfIt();
      await tap('Share in a conversation');
      expect(field().value).toBe('');
    }
  });
});

it('is cleared by a send that ends after the page was taken away', async () => {
  const onSent = vi.fn();
  let arrive: (value: { messageID: string }) => void = () => {};
  send.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
  view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {}, onSent }));
  await settle();
  await tap('Pat Rivera, Private conversation');
  await type(field(), 'On its way');
  await tap('Send');
  await close();
  await act(async () => { arrive({ messageID: 'message-9' }); await Promise.resolve(); });
  expect(onSent).toHaveBeenCalledTimes(1);
  await open();
  expect(field().value).toBe('');
});

it.each<[string, () => void]>([['another person', otherAccount], ['another organization', leaveOrganization], ['the same person after signing out', () => signIn()]])(
  'is never shown to %s, nor after the way back', async (_who, leave) => {
    await open();
    await type(field(), 'Only between us');
    await close();
    leave();
    await open();
    expect(field().value).toBe('');
    signIn();
    await open();
    expect(field().value).toBe('');
  });

describe('a send still on its way when the sheet is closed and opened again', () => {
  let arrive: (value: { messageID: string }) => void = () => {};
  const land = async () => { await act(async () => { arrive({ messageID: 'message-9' }); await Promise.resolve(); }); await settle(); };
  const reopened = vi.fn();
  beforeEach(async () => {
    reopened.mockReset();
    send.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    await open();
    await tap('Pat Rivera, Private conversation');
    await type(field(), 'On its way');
    await tap('Send');
    await close();
    view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {}, onSent: reopened }));
  });

  it('is not written twice by a Retry before it lands', async () => {
    await settle();
    expect(field().value).toBe('On its way');
    await tap('Retry');
    const [first, second] = send.mock.calls.map(([request]) => request.operationID);
    expect(second).toBe(first);
    await land();
    expect(view!.container.textContent).toContain('Message sent.');
  });

  // #16428: the open sheet said "not confirmed" and offered Retry for a message that had arrived.
  it.each<'en' | 'es'>(['en', 'es'])('says so once it lands, and offers no Retry (%s)', async (language) => {
    harnessApp().memberLanguage = language;
    await view!.rerender(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {}, onSent: reopened }));
    await settle();
    expect(view!.container.textContent).toContain(language === 'es' ? 'No se confirmó el mensaje.' : 'The message was not confirmed.');
    await land();
    expect(view!.container.textContent).toContain(language === 'es' ? 'Mensaje enviado.' : 'Message sent.');
    expect(view!.container.textContent).not.toMatch(/not confirmed|No se confirmó|Retry|Reintentar/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(reopened).toHaveBeenCalledTimes(1);
    harnessApp().memberLanguage = 'en';
    await open();
    expect(field().value).toBe('');
  });

  it('says so too when it lands before the conversations are listed', async () => {
    await land();
    expect(view!.container.textContent).toContain('Message sent.');
    expect(view!.container.textContent).not.toContain('not confirmed');
  });

  // The first answer says nothing about a second message whose own answer was lost.
  it('keeps "not confirmed" and Retry for other words sent since, with their key', async () => {
    await settle();
    await type(field(), 'Something else');
    send.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap('Send');
    expect(view!.container.textContent).toContain('The message was not confirmed.');
    await land();
    expect(view!.container.textContent).toContain('The message was not confirmed.');
    expect(view!.container.textContent).not.toContain('Remove attached item');
    // Also after the sheet is closed and opened once more.
    await open();
    expect(field().value).toBe('Something else');
    expect(view!.container.textContent).toContain('The message was not confirmed.');
    await tap('Retry');
    const keys = send.mock.calls.map(([request]) => request.operationID);
    expect(keys[2]).toBe(keys[1]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('keeps the same words chosen since for another conversation', async () => {
    await settle();
    await tap('Lee Park, Private conversation');
    await land();
    expect(reopened).not.toHaveBeenCalled();
    expect(view!.container.textContent).not.toMatch(/not confirmed|Message sent/);
    await open();
    expect(field().value).toBe('On its way');
    await tap('Send');
    const [first, second] = send.mock.calls.map(([request]) => request);
    expect([first!.conversationID, second!.conversationID]).toEqual(['peer-1', 'peer-2']);
    expect(second!.operationID).not.toBe(first!.operationID);
  });

  it('keeps other words typed since, and sends them as their own message', async () => {
    await settle();
    await type(field(), 'Something else');
    await land();
    expect(field().value).toBe('Something else');
    expect(view!.container.textContent).not.toContain('not confirmed');
    expect(reopened).not.toHaveBeenCalled();
    await tap('Send');
    const [first, second] = send.mock.calls.map(([request]) => request);
    expect(second!.body).toBe('Something else');
    expect(second!.operationID).not.toBe(first!.operationID);
  });
});

it('does not end the window of other words typed after the app came back', async () => {
  const onSent = vi.fn();
  let arrive: (value: { messageID: string }) => void = () => {};
  send.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
  view = await render(h(ShareItemSheet, { kind: 'form', id: 'form-1', onClose: () => {}, onSent }));
  await settle();
  await tap('Pat Rivera, Private conversation');
  await type(field(), 'On its way');
  await tap('Send');
  await open();
  await type(field(), 'Something else');
  await act(async () => { arrive({ messageID: 'message-9' }); await Promise.resolve(); });
  expect(onSent).not.toHaveBeenCalled();
});
