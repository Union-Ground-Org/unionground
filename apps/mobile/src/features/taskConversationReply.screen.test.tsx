import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

// BUG-UG-NATIVE-IOS-TASK-DISCUSSION-HAS-NO-REPLY-FIELD-20261117:
// on iPhone the steward assigned a chapter task opened its conversation and
// found the officer's message but no field and no Send button. This opens the
// real task conversation screen as that steward, on both phones, against a fake
// Supabase client whose send_chapter_task_message applies the server's rules
// (only the creator and the assignee may write; the server picks the
// recipient and trims the text), posts a reply and reads the saved row.
type Row = Record<string, unknown>;
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  params: {} as Record<string, string>,
  client: null as unknown,
  reveal: vi.fn(),
  release: vi.fn(),
  context: vi.fn(),
  announce: vi.fn(),
  announceIos: vi.fn(),
  // #9530: the reader's delivered group clock; the hook's own read is tested in its suite.
  zone: 'America/Los_Angeles',
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, AccessibilityInfo: {
    ...native.AccessibilityInfo,
    announceForAccessibility: port.announce,
    announceForAccessibilityWithOptions: port.announceIos,
  } };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => port.params, useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: ({ title, body }: { title: string; body?: string }) => h('section', null, title, ' ', body) };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal: port.reveal, release: port.release }) }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => port.client), getSupabaseClient: () => port.client }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => ({ context: port.context }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: port.zone }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import TaskConversationRoute from '../../app/task-conversation/[id]';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';

const taskID = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
const chapter = 'c0a8e1f2-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const officer = '7f3a1b2c-9d8e-4c5f-a6b7-0e1d2c3b4a59';
const steward = '1c4e7a90-3b2d-4f6e-8a1c-5d9b0e7f2a36';
const bystander = '2d5f8b1e-6c3a-4e9d-b7f0-1a4c8e2d6b93';

type Db = { chapter_tasks: Row[]; chapter_task_messages: Row[] };

// A small PostgREST stand-in: the reads the screen makes, newest first for
// messages, and the send function with the server's participant rules.
function fakeClient(db: Db, caller: string, options: { failSend?: boolean; dropSends?: number; dropReply?: boolean; dropFirstReply?: boolean; sending?: Promise<void> } = {}) {
  let replies = 0;
  let dropped = options.dropSends ?? 0;
  const select = vi.fn<(table: keyof Db, columns: string) => void>();
  class Query implements PromiseLike<{ data: unknown; error: unknown }> {
    private filters: ((row: Row) => boolean)[] = [];
    private count = Infinity;
    private one = false;
    constructor(private table: keyof Db) {}
    select(columns: string) { select(this.table, columns); return this; }
    order() { return this; }
    eq(column: string, value: unknown) { this.filters.push((row) => row[column] === value); return this; }
    or(expression: string) {
      const options = expression.split(',').map((part) => part.split('.eq.') as [string, string]);
      this.filters.push((row) => options.some(([column, value]) => row[column] === value));
      return this;
    }
    limit(count: number) { this.count = count; return this; }
    maybeSingle() { this.one = true; return this; }
    then<A, B>(done?: ((value: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null) {
      const rows = db[this.table].filter((row) => this.filters.every((filter) => filter(row)))
        .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
      const data = this.one ? rows[0] ?? null : rows.slice(0, this.count);
      return Promise.resolve({ data, error: null }).then(done, failed);
    }
  }
  return {
    from: (table: keyof Db) => new Query(table),
    select,
    rpc: vi.fn(async (name: string, args: { p_task_id: string; p_body: string; p_operation_id?: string }) => {
      await options.sending;
      if (dropped > 0) { dropped -= 1; throw new TypeError('Network request failed'); }
      if (name !== 'send_chapter_task_message' || options.failSend) return { data: null, error: { code: '57014', message: 'canceling statement' } };
      const task = db.chapter_tasks.find((row) => row.id === args.p_task_id);
      if (!task || (caller !== task.created_by && caller !== task.assignee_id)) return { data: null, error: { code: '22023', message: 'task unavailable' } };
      const recipient = caller === task.assignee_id ? task.created_by : task.assignee_id;
      const body = args.p_body.trim();
      if (!recipient || recipient === caller || body.length < 1 || body.length > 2000) return { data: null, error: { code: '22023', message: 'refused' } };
      // As the keyed server function (20261203123439) does: a repeated key from
      // the same sender on the same task returns the first reply.
      const replayed = args.p_operation_id
        ? db.chapter_task_messages.find((row) => row.task_id === task.id && row.sender_id === caller && row.send_operation_id === args.p_operation_id)
        : undefined;
      // ... and refuses a kept key whose first reply went to another recipient.
      if (replayed && replayed.recipient_id !== recipient) return { data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } };
      const saved = replayed ?? { id: `saved-${db.chapter_task_messages.length + 1}`, task_id: task.id, chapter_id: task.chapter_id, sender_id: caller, recipient_id: recipient, body, created_at: '2026-11-17T23:50:00.000Z', send_operation_id: args.p_operation_id ?? null };
      if (!replayed) db.chapter_task_messages.push(saved);
      replies += 1;
      if (options.dropReply || (options.dropFirstReply && replies === 1)) throw new TypeError('Send response lost');
      return { data: { id: saved.id, taskId: saved.task_id, chapterId: saved.chapter_id, senderId: saved.sender_id, recipientId: saved.recipient_id, body: saved.body, createdAt: saved.created_at }, error: null };
    }),
  };
}

function database(): Db {
  return {
    chapter_tasks: [{ id: taskID, chapter_id: chapter, created_by: officer, assignee_id: steward }],
    chapter_task_messages: [{ id: 'officer-1', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: 'Please collect the sign-up sheets by Friday.', created_at: '2026-11-17T23:40:00.000Z' }],
  };
}

let screen: Rendered | null = null;
const text = () => screen!.container.textContent ?? '';
async function open(caller: string, db: Db, options?: { failSend?: boolean; dropSends?: number; dropReply?: boolean; dropFirstReply?: boolean; language?: 'en' | 'es'; sending?: Promise<void>; practice?: boolean }) {
  const language = options?.language ?? 'en';
  const client = fakeClient(db, caller, options);
  port.client = client;
  port.app = { mode: 'authenticated', session: { user: { id: caller } }, authorizedRoles: ['steward'], organizationID: 'org-tamarack', memberLanguage: language, dashboard: { member: { id: caller, chapterID: chapter, language } } };
  function SharedDemoTask() {
    port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', caller, 'steward');
    return h(TaskConversationRoute);
  }
  screen = await render(h(options?.practice ? SharedDemoTask : TaskConversationRoute));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return client;
}

beforeEach(() => {
  port.params = { id: taskID };
  port.context.mockReset().mockResolvedValue({ available: true });
  port.announce.mockClear();
  port.announceIos.mockClear();
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.reveal.mockReset(); port.release.mockReset(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('replying in a task conversation on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  // Spoken on both platforms (#10918): VoiceOver queued, TalkBack's plain
  // announcement; the other call is never made.
  function expectAnnouncement(message: string, count = 1) {
    const spoken = os === 'ios' ? port.announceIos : port.announce;
    expect(os === 'ios' ? port.announce : port.announceIos).not.toHaveBeenCalled();
    expect(spoken).toHaveBeenCalledTimes(count);
    if (os === 'ios') expect(port.announceIos).toHaveBeenLastCalledWith(message, { queue: true });
    else expect(port.announce).toHaveBeenLastCalledWith(message);
  }

  it.each<['en' | 'es', string]>([['en', 'Task 199'], ['es', 'Tarea 199']])('shows the opened task reference in %s', async (language, reference) => {
    const db = database();
    db.chapter_tasks[0]!.task_number = 199;
    db.chapter_tasks.push({ id: 'finished-task', chapter_id: chapter, created_by: officer, assignee_id: steward, task_number: 137 });
    const client = await open(steward, db, { language });
    expect(text()).toContain(reference);
    expect(text()).not.toContain('137');
    expect(client.select).toHaveBeenCalledWith('chapter_tasks', 'id,created_by,assignee_id,task_number');
  });

  // #9530: a task message's time is on the reader's group clock with its zone, never the phone's.
  it.each<['en' | 'es', string, string]>([
    ['en', 'America/Los_Angeles', 'Task participant · Nov 17, 2026, 3:40 PM PST'],
    ['es', 'America/Los_Angeles', 'Participante de la tarea · 17 nov 2026, 3:40 p. m. PST'],
    ['en', 'America/Chicago', 'Task participant · Nov 17, 2026, 5:40 PM CST'],
  ])('shows task message times in %s on the %s group clock', async (language, zone, line) => {
    port.zone = zone;
    try {
      await open(steward, database(), { language });
      expect(text()).toContain(line);
    } finally { port.zone = 'America/Los_Angeles'; }
  });

  it('keeps the task participant label in Spanish on a loaded conversation', async () => {
    await open(steward, database(), { language: 'es' });
    expect(text()).toContain('Participante de la tarea');
    expect(text()).not.toContain('Task participant');
  });

  it('keeps every character and blocks a long paste until corrected', async () => {
    await open(steward, database());
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const full = '😀'.repeat(2000);
    await type(field, full + 'x');
    expect(field.value).toBe(full + 'x');
    expect(text()).toContain('Shorten this text to 2,000 characters or fewer.');
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await type(field, ' ' + full + ' ');
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBeNull();
  });

  it('lets the assigned committee member post a reply that is saved for the officer and shown in the conversation', async () => {
    const db = database();
    await open(steward, db);
    expect(text()).toContain('Please collect the sign-up sheets by Friday.');
    const field = getExposed(screen!.container, 'Reply in this task');
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await type(field, '  The sheets are in the committee member box.  ');
    const send = getExposed(screen!.container, 'Send message');
    expect(send.getAttribute('aria-disabled')).toBeNull();
    await press(send);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(db.chapter_task_messages).toHaveLength(2);
    expect(db.chapter_task_messages[1]).toMatchObject({ task_id: taskID, chapter_id: chapter, sender_id: steward, recipient_id: officer, body: 'The sheets are in the committee member box.' });
    expect(text()).toContain('The sheets are in the committee member box.');
    expect(text()).toContain('Reply sent.');
    expectAnnouncement('Reply sent.');
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('');
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Reply in this task', 'Send message', 'Practice only: kept for this demo visit, and nothing was saved.'],
    ['es', 'Responder en esta tarea', 'Enviar mensaje', 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.'],
  ])('keeps a demo task reply in the visit (%s)', async (language, field, send, notice) => {
    const db = database();
    await open(steward, db, { practice: true, language });
    await type(getExposed(screen!.container, field), 'A practice reply');
    await press(getExposed(screen!.container, send));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(db.chapter_task_messages).toHaveLength(1);
    expect(text()).toContain(notice);
    expect(text()).toContain('A practice reply');
    expectAnnouncement(notice);
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Reply in this task', 'Send message', 'Sending message', 'Your message may have been sent. Check the discussion before sending again.'],
    ['es', 'Responder en esta tarea', 'Enviar mensaje', 'Enviando mensaje', 'Puede que tu mensaje se haya enviado. Revisa la conversación de la tarea antes de volver a enviarlo.'],
  ])('retains the draft and reloads before enabling Send after a committed reply loses its response in %s', async (language, fieldLabel, sendLabel, busyLabel, notice) => {
    const db = database();
    const client = await open(steward, db, { language, dropReply: true });
    const field = getExposed(screen!.container, fieldLabel) as HTMLTextAreaElement;
    const draft = 'The sheets are in the committee member box.';
    let settleRefresh!: (value: { available: boolean }) => void;
    port.context.mockImplementationOnce(() => new Promise((resolve) => { settleRefresh = resolve; }));
    await type(field, draft);
    await press(getExposed(screen!.container, sendLabel));
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith('send_chapter_task_message', { p_task_id: taskID, p_body: draft, p_operation_id: expect.any(String) });
    expect(db.chapter_task_messages).toHaveLength(2);
    expect(field.value).toBe(draft);
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(notice);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expectAnnouncement(notice);
    expect(port.context).toHaveBeenCalledTimes(2);
    const showsReply = () => [...screen!.container.querySelectorAll('span')].some((node) => node.textContent === draft);
    expect(showsReply()).toBe(false);
    const busy = getExposed(screen!.container, busyLabel);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    await press(busy);
    expect(client.rpc).toHaveBeenCalledTimes(1);

    await act(async () => { settleRefresh({ available: true }); });
    expect(showsReply()).toBe(true);
    expect(getExposed(screen!.container, sendLabel).getAttribute('aria-disabled')).toBeNull();
    expect(field.value).toBe(draft);
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(notice);
    await type(field, 'An edited reply.');
    expect(screen!.container.querySelector('[role="alert"]')).toBeNull();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  // #9537: Send again after a lost answer carries the first send's key, so the
  // server returns the first reply and the officer receives one message.
  it('sends the same reply once when Send is pressed again after its answer was lost', async () => {
    const db = database();
    const client = await open(steward, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'The sheets are in the committee member box.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Your message may have been sent.');
    expect(field.value).toBe(draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(client.rpc).toHaveBeenCalledTimes(2);
    const [first, second] = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(first).toEqual(expect.any(String));
    expect(second).toBe(first);
    expect(db.chapter_task_messages.filter((row) => row.body === draft)).toHaveLength(1);
    expect(text()).toContain('Reply sent.');
    expect(field.value).toBe('');
  });

  // Ledger 1013 (#12202): the first reply was
  // saved, its answer was lost, and the task moved to another assignee. The
  // kept key is refused; the draft stays, and the next Send tries that key
  // once more, then posts one new reply to the new assignee instead of looping.
  it('posts once to the new recipient on the next Send after the kept key is refused for a changed recipient', async () => {
    const db = database();
    const client = await open(officer, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'Please file the sheets.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Your message may have been sent.');
    db.chapter_tasks[0]!.assignee_id = bystander;
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Your earlier reply was saved before this task changed. Send again to post this text to the task as it is now.');
    expect(field.value).toBe(draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const keys = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(keys).toHaveLength(4);
    expect(keys.slice(1, 3)).toEqual([keys[0], keys[0]]);
    expect(keys[3]).toEqual(expect.any(String));
    expect(keys[3]).not.toBe(keys[0]);
    expect(db.chapter_task_messages.filter((row) => row.body === draft).map((row) => row.recipient_id)).toEqual([steward, bystander]);
    expect(text()).toContain('Reply sent.');
    expect(field.value).toBe('');
  });

  // #12255: if the task changes back to the
  // first recipient before the next Send, the kept key returns the first reply
  // and nobody gets a second copy.
  it('returns the first reply, with no second copy, when the task changes back before the next Send', async () => {
    const db = database();
    const client = await open(officer, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'Please file the sheets.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    db.chapter_tasks[0]!.assignee_id = bystander;
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Your earlier reply was saved before this task changed.');
    db.chapter_tasks[0]!.assignee_id = steward;
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const keys = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
    expect(db.chapter_task_messages.filter((row) => row.body === draft).map((row) => row.recipient_id)).toEqual([steward]);
    expect(text()).toContain('Reply sent.');
    expect(field.value).toBe('');
  });

  // Ledger 1013: the refresh after a lost answer already lists the
  // saved reply; Send again returns that row, and it keeps its place before a
  // newer message instead of jumping below it until the next poll.
  it('keeps a retried reply in its place when the refresh already listed it', async () => {
    const db = database();
    db.chapter_task_messages.push({ id: 'officer-2', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: 'Got it, thanks.', created_at: '2026-11-17T23:55:00.000Z' });
    await open(steward, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'The sheets are in the committee member box.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const listed = text();
    expect(listed.indexOf(draft)).toBeGreaterThan(-1);
    expect(listed.indexOf(draft)).toBeLessThan(listed.indexOf('Got it, thanks.'));
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Reply sent.');
    const after = text();
    expect(after.indexOf(draft)).toBeGreaterThan(-1);
    expect(after.indexOf(draft)).toBeLessThan(after.indexOf('Got it, thanks.'));
    expect(after.split(draft)).toHaveLength(2);
  });

  // #12202: editing the text and changing
  // it back after a lost answer must still reuse that text's key.
  it('keeps the lost reply\'s key when the text is edited and changed back before Send', async () => {
    const db = database();
    const client = await open(steward, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'The sheets are in the committee member box.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(field, 'The sheets are in the office.');
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const keys = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(db.chapter_task_messages.filter((row) => row.body === draft)).toHaveLength(1);
  });

  it('keeps a lost reply\'s key while another text is sent and confirmed', async () => {
    const db = database();
    const client = await open(steward, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    const draft = 'The sheets are in the committee member box.';
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(field, 'A different note.');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(field, draft);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const keys = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(keys).toHaveLength(3);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[1]).not.toBe(keys[0]);
    expect(db.chapter_task_messages.filter((row) => row.body === draft)).toHaveLength(1);
  });

  it('starts a new send with a new key after the text changes or after a confirmed reply', async () => {
    const db = database();
    const client = await open(steward, db, { dropFirstReply: true });
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    await type(field, 'First words.');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(field, 'Different words.');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(field, 'Different words.');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const keys = client.rpc.mock.calls.map(([, args]) => args.p_operation_id);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(db.chapter_task_messages.filter((row) => row.body === 'Different words.')).toHaveLength(2);
  });

  it('keeps the refreshed discussion when an older poll finishes afterward', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const client = await open(steward, database(), { dropReply: true });
      let settlePoll!: (value: { available: boolean }) => void;
      port.context.mockImplementationOnce(() => new Promise((resolve) => { settlePoll = resolve; }));
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await type(getExposed(screen!.container, 'Reply in this task'), 'The sheets are in the committee member box.');
      await press(getExposed(screen!.container, 'Send message'));
      expect(port.context).toHaveBeenCalledTimes(3);
      expect(text()).toContain('You ·');

      await act(async () => { settlePoll({ available: false }); });
      expect(text()).toContain('You ·');
      expect(text()).toContain('Your message may have been sent.');
      expect(client.rpc).toHaveBeenCalledTimes(1);
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  // #15043: a refresh that refuses the task conversation, or ends replies,
  // keeps the typed text readable and copyable and puts it back once the
  // person may reply again; nothing is sent.
  it('keeps typed text through a refused refresh, selectable, and puts it back after Try again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const db = database();
      const client = await open(steward, db);
      await type(getExposed(screen!.container, 'Reply in this task'), 'Half a reply about the sheets');
      port.context.mockResolvedValueOnce({ available: false });
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(text()).toContain('Conversation unavailable');
      expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
      const kept = screen!.container.querySelector('[data-testid="task-kept-draft"] [data-selectable="true"]');
      expect(kept?.textContent).toBe('Half a reply about the sheets');
      await press(getExposed(screen!.container, 'Try again'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('Half a reply about the sheets');
      expect(text()).not.toContain('Your text is kept.');
      expect(client.rpc).not.toHaveBeenCalled();
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  it('keeps typed text when a refresh ends replies, and puts it back when they open again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const db = database();
      const client = await open(steward, db);
      await type(getExposed(screen!.container, 'Reply in this task'), 'A reply for the new assignee');
      db.chapter_tasks[0] = { ...db.chapter_tasks[0]!, assignee_id: bystander };
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(() => getExposed(screen!.container, 'Reply in this task')).toThrow();
      expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
      expect(screen!.container.querySelector('[data-testid="task-kept-draft"] [data-selectable="true"]')?.textContent).toBe('A reply for the new assignee');
      db.chapter_tasks[0] = { ...db.chapter_tasks[0]!, assignee_id: steward };
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('A reply for the new assignee');
      expect(text()).not.toContain('Your text is kept.');
      expect(client.rpc).not.toHaveBeenCalled();
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  it.each([true, false])('keeps a reply sent as a refresh refuses only if that send fails (failed=%s)', async (failSend) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let finish!: () => void;
      await open(steward, database(), { failSend, sending: new Promise<void>((resolve) => { finish = resolve; }) });
      await type(getExposed(screen!.container, 'Reply in this task'), 'Sent just as access ended');
      await press(getExposed(screen!.container, 'Send message'));
      port.context.mockResolvedValueOnce({ available: false });
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(text()).toContain('Conversation unavailable');
      // The send has not answered yet: nothing is shown as kept.
      expect(text()).not.toContain('Your text is kept.');
      await act(async () => { finish(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      if (failSend) {
        expect(screen!.container.querySelector('[data-testid="task-kept-draft"] [data-selectable="true"]')?.textContent).toBe('Sent just as access ended');
      } else expect(text()).not.toContain('Your text is kept.');
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  // #15043 follow-up (#15075): a reply whose answer was
  // lost may be saved: it stays to copy but never goes back into the composer.
  it('keeps an unconfirmed in-flight reply to copy only, never back in the composer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let finish!: () => void;
      const db = database();
      const client = await open(steward, db, { dropReply: true, sending: new Promise<void>((resolve) => { finish = resolve; }) });
      await type(getExposed(screen!.container, 'Reply in this task'), 'Maybe saved already');
      await press(getExposed(screen!.container, 'Send message'));
      port.context.mockResolvedValueOnce({ available: false });
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      await act(async () => { finish(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(screen!.container.querySelector('[data-testid="task-kept-draft"] [data-selectable="true"]')?.textContent).toBe('Maybe saved already');
      await press(getExposed(screen!.container, 'Try again'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('');
      expect(text()).toContain('Maybe saved already');
      expect(client.rpc).toHaveBeenCalledTimes(1);
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  it('lets the person dismiss a kept task text', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await open(steward, database());
      await type(getExposed(screen!.container, 'Reply in this task'), 'Text to dismiss');
      port.context.mockResolvedValueOnce({ available: false });
      await act(async () => { vi.advanceTimersByTime(30_000); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(text()).toContain('Text to dismiss');
      await press(getExposed(screen!.container, 'Dismiss'));
      expect(text()).not.toContain('Text to dismiss');
    } finally {
      await screen?.unmount();
      screen = null;
      vi.useRealTimers();
    }
  });

  it('lifts the field and its Send button above the keyboard while the field has focus', async () => {
    await open(steward, database());
    const field = getExposed(screen!.container, 'Reply in this task');
    await act(async () => { field.focus(); });
    expect(port.reveal).toHaveBeenCalledTimes(1);
    await act(async () => { field.blur(); });
    expect(port.release).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and says so when the reply is not sent', async () => {
    const db = database();
    await open(steward, db, { failSend: true });
    await type(getExposed(screen!.container, 'Reply in this task'), 'The sheets are in the committee member box.');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(db.chapter_task_messages).toHaveLength(1);
    const refusal = 'That message could not be sent. Your draft is still here.';
    expect(text()).toContain(refusal);
    expectAnnouncement(refusal);
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('The sheets are in the committee member box.');

    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(db.chapter_task_messages).toHaveLength(1);
    expectAnnouncement(refusal, 2);
  });

  // The composer was English for a
  // Spanish member. Every word of it now follows the member's language.
  it('speaks Spanish to a Spanish worker: field, placeholder, Send, sent and not-sent notices', async () => {
    const db = database();
    await open(steward, db, { language: 'es' });
    const field = getExposed(screen!.container, 'Responder en esta tarea') as HTMLTextAreaElement;
    expect(field.placeholder).toBe('Escribe una actualización privada sobre esta tarea…');
    await type(field, 'Las hojas están en el buzón del miembro del comité.');
    await press(getExposed(screen!.container, 'Enviar mensaje'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(db.chapter_task_messages[1]).toMatchObject({ sender_id: steward, recipient_id: officer, body: 'Las hojas están en el buzón del miembro del comité.' });
    expect(text()).toContain('Respuesta enviada.');
    expectAnnouncement('Respuesta enviada.');
    expect(text()).not.toContain('Reply sent.');
    await screen!.unmount(); screen = null;
    await open(steward, database(), { failSend: true, language: 'es' });
    await type(getExposed(screen!.container, 'Responder en esta tarea'), 'Las hojas están en el buzón del miembro del comité.');
    await press(getExposed(screen!.container, 'Enviar mensaje'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('No se pudo enviar ese mensaje. Tu borrador sigue aquí.');
    expect(text()).not.toMatch(/Reply in this task|Write a private update|Send message|could not be sent/);
  });

  it('offers no field to a campaign worker who neither created nor holds the task', async () => {
    const db = database();
    db.chapter_task_messages[0] = { ...db.chapter_task_messages[0], recipient_id: bystander };
    await open(bystander, db);
    expect(text()).toContain('Please collect the sign-up sheets by Friday.');
    expect(() => getExposed(screen!.container, 'Reply in this task')).toThrow();
    expect(() => getExposed(screen!.container, 'Send message')).toThrow();
  });

  // The foreground check keeps the session's user but clears the protected
  // workspace. Exercise that real screen input, including its fresh access read.
  async function boot() {
    const actor = port.app;
    port.app = { ...actor, mode: 'booting', dashboard: null, organizationID: null, authorizedRoles: [] };
    await screen!.rerender(h(TaskConversationRoute));
    expect(text()).not.toContain('Please collect');
    expect(screen!.container.querySelector('textarea')).toBeNull();
    return actor;
  }

  it('holds the exact task draft through resume, hidden until the fresh task read succeeds', async () => {
    await open(steward, database());
    await type(getExposed(screen!.container, 'Reply in this task'), 'Unfinished task reply');
    const actor = await boot();
    let allow!: (value: { available: boolean }) => void;
    port.context.mockImplementationOnce(() => new Promise((resolve) => { allow = resolve; }));
    port.app = actor;
    await screen!.rerender(h(TaskConversationRoute));
    expect(text()).not.toContain('Please collect');
    expect(screen!.container.querySelector('textarea')).toBeNull();
    await act(async () => { allow({ available: true }); });
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('Unfinished task reply');
  });

  it('does not repeat an announced outcome when the same task discussion reopens after a foreground check', async () => {
    await open(steward, database());
    await type(getExposed(screen!.container, 'Reply in this task'), 'Send this once');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expectAnnouncement('Reply sent.');

    port.app = await boot();
    await screen!.rerender(h(TaskConversationRoute));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain('Reply sent.');
    expectAnnouncement('Reply sent.');
  });

  it('keeps a pending task send busy across resume and lands its completion once', async () => {
    let finish!: () => void;
    const sending = new Promise<void>((resolve) => { finish = resolve; });
    const db = database();
    await open(steward, db, { sending });
    await type(getExposed(screen!.container, 'Reply in this task'), 'Send this once');
    await press(getExposed(screen!.container, 'Send message'));
    port.app = await boot();
    await screen!.rerender(h(TaskConversationRoute));
    expect(getExposed(screen!.container, 'Sending message').getAttribute('aria-disabled')).toBe('true');
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('Send this once');
    await act(async () => { finish(); });
    expect(db.chapter_task_messages).toHaveLength(2);
    expect(text()).toContain('Reply sent.');
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('');
  });

  it.each([false, true])('ignores a retired task send after authoritative refusal and restored access (failed=%s)', async (failSend) => {
    let finish!: () => void;
    await open(steward, database(), { failSend, sending: new Promise<void>((resolve) => { finish = resolve; }) });
    await type(getExposed(screen!.container, 'Reply in this task'), 'Old pending task reply');
    await press(getExposed(screen!.container, 'Send message'));
    const actor = await boot();
    port.context.mockResolvedValue({ available: false });
    port.app = actor;
    await screen!.rerender(h(TaskConversationRoute));
    expect(text()).toContain('Conversation unavailable');
    port.context.mockResolvedValue({ available: true });
    await press(getExposed(screen!.container, 'Try again'));
    const field = getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement;
    expect(field.value).toBe('');
    await type(field, 'New task draft after access returns');
    await act(async () => { finish(); });
    expect(field.value).toBe('New task draft after access returns');
    expect(text()).not.toContain('Reply sent.');
    expect(text()).not.toContain('That message could not be sent');
  });

  it('drops the task draft on another account and ignores the old pending completion', async () => {
    let finish!: () => void;
    const db = database();
    await open(steward, db, { sending: new Promise<void>((resolve) => { finish = resolve; }) });
    await type(getExposed(screen!.container, 'Reply in this task'), 'Only the first account');
    await press(getExposed(screen!.container, 'Send message'));
    port.app = { ...port.app, mode: 'signedOut', session: null, dashboard: null };
    await screen!.rerender(h(TaskConversationRoute));
    port.client = fakeClient(db, officer);
    port.app = { ...port.app, mode: 'authenticated', session: { user: { id: officer } }, dashboard: { member: { id: officer, chapterID: chapter, language: 'en' } } };
    await screen!.rerender(h(TaskConversationRoute));
    await act(async () => { finish(); });
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('');
    expect(text()).not.toContain('Reply sent.');
  });

  it.each<'removed' | 'no longer assigned' | 'campaign changed' | 'organization changed' | 'role changed'>(['removed', 'no longer assigned', 'campaign changed', 'organization changed', 'role changed'])('retires the held task draft when %s after resume', async (change) => {
    const db = database();
    await open(steward, db);
    await type(getExposed(screen!.container, 'Reply in this task'), 'Do not carry this over');
    const actor = await boot();
    if (change === 'removed') port.context.mockResolvedValue({ available: false });
    if (change === 'no longer assigned') db.chapter_tasks[0]!.assignee_id = bystander;
    port.app = { ...actor,
      ...(change === 'campaign changed' ? { dashboard: { member: { id: steward, chapterID: 'another-chapter', language: 'en' } } } : {}),
      ...(change === 'role changed' ? { authorizedRoles: [] } : {}),
      ...(change === 'organization changed' ? { organizationID: 'another-org' } : {}),
    };
    await screen!.rerender(h(TaskConversationRoute));
    expect(screen!.container.querySelector('textarea')?.value ?? '').toBe('');
    // #15043: when this person's own task conversation is removed or no longer
    // theirs to answer, their text stays readable as kept, never in a composer;
    // any other change of scope drops it.
    if (change === 'removed' || change === 'no longer assigned') {
      expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
      expect(screen!.container.querySelector('[data-testid="task-kept-draft"] [data-selectable="true"]')?.textContent).toBe('Do not carry this over');
    } else expect(text()).not.toContain('Do not carry this over');
    expect(db.chapter_task_messages).toHaveLength(1);
  });

  it('drops the draft when the task route changes during the foreground check', async () => {
    const db = database();
    await open(steward, db);
    await type(getExposed(screen!.container, 'Reply in this task'), 'Old task only');
    const actor = await boot();
    const nextID = '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
    db.chapter_tasks.push({ ...db.chapter_tasks[0], id: nextID });
    port.params = { id: nextID };
    await screen!.rerender(h(TaskConversationRoute));
    port.app = actor;
    await screen!.rerender(h(TaskConversationRoute));
    expect((getExposed(screen!.container, 'Reply in this task') as HTMLTextAreaElement).value).toBe('');
    expect(text()).not.toContain('Please collect');
  });
});

// Back closes the screen: half-written words wait for the person's return
// (src/lib/leftWords.ts has the rules every conversation shares).
describe.each<'ios' | 'android'>(['ios', 'android'])('a half-written task reply after Back on %s', (os) => {
  type HolderApp = Parameters<typeof syncResumeDraftContext>[0];
  const signedOut = { mode: 'signedOut', session: null, organizationID: null };
  const words = 'I have the sheets from';
  const field = () => screen!.container.querySelector('textarea');
  const enter = async (caller: string, db: Db, options?: Parameters<typeof open>[2]) => {
    syncResumeDraftContext({ mode: 'authenticated', session: { user: { id: caller } }, organizationID: 'org-tamarack', authorizedRoles: ['steward'], dashboard: { member: { chapterID: chapter } } } as HolderApp);
    await open(caller, db, options);
  };
  const back = async () => { await screen!.unmount(); };
  beforeEach(() => { setPlatform(os); });
  afterEach(() => { syncResumeDraftContext(signedOut); });

  it('is in the field again for its writer only', async () => {
    const db = database();
    await enter(steward, db);
    await type(field()!, words);
    await back();
    await enter(steward, db);
    expect(field()?.value).toBe(words);
    await back();
    await enter(officer, db);
    expect(field()?.value).toBe('');
  });

  it('is shown to copy when the task no longer takes replies', async () => {
    const db = database();
    await enter(steward, db);
    await type(field()!, words);
    await back();
    db.chapter_tasks[0]!.assignee_id = bystander;
    await enter(steward, db);
    expect(field()).toBeNull();
    expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
    expect(text()).toContain(words);
  });

  it.each<[string, Parameters<typeof open>[2], string]>([
    ['sent', {}, ''], ['sent without an answer', { dropReply: true }, ''], ['refused', { failSend: true }, words],
  ])('after it was %s', async (_state, options, left) => {
    const db = database();
    await enter(steward, db, options);
    await type(field()!, words);
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await back();
    await enter(steward, db);
    expect(field()?.value).toBe(left);
  });

  // Record 17151: a reply whose answer never came is not gone with the page.
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await settle(); };
  const replies = (db: Db) => db.chapter_task_messages.filter((row) => row.body === words);
  const keys = () => (port.client as ReturnType<typeof fakeClient>).rpc.mock.calls.map(([, args]) => args.p_operation_id);
  const sendAndLeave = async (db: Db, language: 'en' | 'es' = 'en') => {
    await enter(steward, db, { dropSends: 1, language });
    await type(field()!, words);
    await tap(language === 'es' ? 'Enviar mensaje' : 'Send message');
    const key = keys()[0];
    await back();
    return key;
  };

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Your message may have been sent.', 'Retry', 'Discard'], ['es', 'Puede que tu mensaje se haya enviado.', 'Reintentar', 'Descartar'],
  ])('is there again, not confirmed, when it was never answered, and Retry sends it once under its key (%s)', async (language, line, retry, discard) => {
    const db = database();
    const key = await sendAndLeave(db, language);
    await enter(steward, db, { language });
    expect(field()?.value).toBe(words);
    expect(text()).toContain(line);
    getExposed(screen!.container, discard);
    await tap(retry);
    expect(keys()).toEqual([key]);
    expect(replies(db)).toHaveLength(1);
    expect(field()?.value).toBe('');
    await back(); await enter(steward, db, { language });
    expect(field()?.value).toBe('');
    expect(text()).not.toContain(line);
  });

  it('ends with Discard, and never shows to another person or after a sign-out', async () => {
    const db = database();
    await sendAndLeave(db);
    await enter(steward, db);
    await tap('Discard');
    await back(); await enter(steward, db);
    expect(field()?.value).toBe('');
    await back();
    await sendAndLeave(db);
    await enter(officer, db);
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back();
    await sendAndLeave(db);
    syncResumeDraftContext(signedOut);
    await enter(steward, db);
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
  });

  it.each<['en' | 'es', string, string]>([['en', 'We couldn’t confirm that this message was sent.', 'Discard'], ['es', 'No pudimos confirmar que se envió este mensaje.', 'Descartar']])('keeps the words to copy when the task takes no replies any more (%s)', async (language, line, discard) => {
    const db = database();
    await sendAndLeave(db, language);
    db.chapter_tasks[0]!.assignee_id = bystander;
    await enter(steward, db, { language });
    expect(field()).toBeNull();
    expect(text()).toContain(line); expect(text()).toContain(words);
    await tap(discard);
    expect(text()).not.toContain(words);
  });

  it('was refused after the page was left: the words come back and say so', async () => {
    const db = database();
    let release!: () => void;
    await enter(steward, db, { failSend: true, sending: new Promise<void>((resolve) => { release = resolve; }) });
    await type(field()!, words);
    await tap('Send message');
    await back();
    release(); await settle();
    await enter(steward, db);
    expect(field()?.value).toBe(words);
    expect(text()).toContain('That message could not be sent. Your draft is still here.');
  });

  it('takes the same words as a new reply once the task showed the lost one', async () => {
    const db = database();
    await enter(steward, db, { dropFirstReply: true });
    await type(field()!, words);
    await tap('Send message');
    expect(field()?.value).toBe('');
    expect(text()).toContain('Reply sent.');
    await type(field()!, words);
    await tap('Send message');
    expect(new Set(keys()).size).toBe(2);
    expect(replies(db)).toHaveLength(2);
  });

  it('never calls a reply sent that was saved for the person the task had before', async () => {
    const db = database();
    db.chapter_task_messages[0]!.sender_id = steward; db.chapter_task_messages[0]!.recipient_id = officer;
    const open = async () => { await enter(officer, db, { dropFirstReply: true }); };
    await enter(officer, db, { dropSends: 1 });
    await type(field()!, words);
    await tap('Send message');
    const key = keys()[0];
    // It had landed after all, and then the task went to another person.
    db.chapter_task_messages.push({ id: 'first', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: words, created_at: '2026-11-17T23:45:00.000Z', send_operation_id: key });
    db.chapter_tasks[0]!.assignee_id = bystander;
    await tap('Retry');
    const line = 'Your earlier reply was saved before this task changed.';
    expect(text()).toContain(line);
    expect(field()?.value).toBe(words);
    await back(); await open();
    expect(field()?.value).toBe(words);
    expect(text()).toContain(line);
    await tap('Retry');
    expect(replies(db).map((row) => row.recipient_id)).toEqual([steward, bystander]);
  });

  // Gate final of #17153.
  it('can be put back after its words were changed and the field was cleared', async () => {
    const db = database();
    const key = await sendAndLeave(db);
    await enter(steward, db);
    await type(field()!, `${words} Rosa`);
    await type(field()!, '');
    await tap('Put it back');
    await tap('Retry');
    expect(keys()).toEqual([key]);
    expect(replies(db)).toHaveLength(1);
  });

  it('is not called sent when only the first reply to the earlier person shows up late', async () => {
    const db = database();
    db.chapter_task_messages[0]!.sender_id = steward; db.chapter_task_messages[0]!.recipient_id = officer;
    await enter(officer, db, { dropSends: 1 });
    await type(field()!, words);
    await tap('Send message');
    const first = { id: 'first', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: words, created_at: '2026-11-17T23:45:00.000Z', send_operation_id: keys()[0] };
    db.chapter_tasks[0]!.assignee_id = bystander;
    // The list stays behind: the server knows the first reply, and the page does not show it yet.
    const client = port.client as ReturnType<typeof fakeClient>;
    const answers = [
      async () => ({ data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } }),
      async () => ({ data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } }),
      async () => { throw new TypeError('Network request failed'); },
    ];
    client.rpc.mockImplementation((async () => answers.shift()!()) as never);
    await tap('Retry');
    db.chapter_task_messages.push(first);
    await tap('Retry');
    expect(text()).not.toContain('Reply sent.');
    expect(field()?.value).toBe(words);
  });

  // #16797, found by the reader of #17153: the connection comes and goes between the tries.
  it.each<[string, readonly ('refused' | 'lost')[], 'en' | 'es']>([
    ['the repeat after the refusal is lost', ['refused', 'lost'], 'en'], ['the repeat after the refusal is lost', ['refused', 'lost'], 'es'],
    ['the new reply is lost twice', ['refused', 'refused', 'lost', 'lost'], 'en'],
  ])('is not called sent by the first reply to the earlier person when %s (%s, %s)', async (_case, answers, language) => {
    const db = database();
    db.chapter_task_messages[0]!.sender_id = steward; db.chapter_task_messages[0]!.recipient_id = officer;
    await enter(officer, db, { dropSends: 1, language });
    const [send, retry, sentLine] = language === 'es' ? ['Enviar mensaje', 'Reintentar', 'Respuesta enviada.'] : ['Send message', 'Retry', 'Reply sent.'];
    await type(field()!, words);
    await tap(send);
    const first = { id: 'first', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: words, created_at: '2026-11-17T23:45:00.000Z', send_operation_id: keys()[0] };
    db.chapter_tasks[0]!.assignee_id = bystander;
    const client = port.client as ReturnType<typeof fakeClient>;
    const server = client.rpc.getMockImplementation()!;
    const left = [...answers];
    client.rpc.mockImplementation((async () => {
      if (left.shift() === 'lost') throw new TypeError('Network request failed');
      return { data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } };
    }) as never);
    // The page shows the first reply only after the last try.
    while (left.length > 1) await tap(retry);
    db.chapter_task_messages.push(first);
    await tap(retry);
    expect(left).toHaveLength(0);
    expect(text()).not.toContain(sentLine);
    expect(field()?.value).toBe(words);
    // With the connection back the new person gets it, once.
    client.rpc.mockImplementation(server);
    for (let n = 0; n < 2 && field()?.value; n += 1) await tap(retry);
    expect(text()).toContain(sentLine);
    expect(replies(db).filter((row) => row.recipient_id === bystander)).toHaveLength(1);
  });

  // Found by the reader of #16797's repairs.
  const mismatch = async () => ({ data: null, error: { code: '22023', message: 'task reply retry does not match the original send' } });
  const noAnswer = async () => { throw new TypeError('Network request failed'); };
  const answerWith = (...answers: (() => Promise<unknown>)[]) => {
    (port.client as ReturnType<typeof fakeClient>).rpc.mockImplementation((async () => (answers.length > 1 ? answers.shift()! : answers[0]!)()) as never);
  };
  /** A reply that was saved for the earlier person, its answer lost; the page does not show it yet. */
  const loseToEarlierPerson = async (db: Db) => {
    db.chapter_task_messages[0]!.sender_id = steward; db.chapter_task_messages[0]!.recipient_id = officer;
    await enter(officer, db, { dropSends: 1 });
    await type(field()!, words);
    await tap('Send message');
    db.chapter_tasks[0]!.assignee_id = bystander;
    return { id: 'first', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: words, created_at: '2026-11-17T23:45:00.000Z', send_operation_id: keys()[0] };
  };

  it('is not called sent by that first reply when an older one had the same words', async () => {
    const db = database();
    db.chapter_task_messages.push({ id: 'old', task_id: taskID, chapter_id: chapter, sender_id: officer, recipient_id: steward, body: words, created_at: '2026-11-10T10:00:00.000Z', send_operation_id: null });
    const first = await loseToEarlierPerson(db);
    answerWith(mismatch, mismatch, noAnswer);
    await tap('Retry');
    db.chapter_task_messages.push(first);
    await tap('Retry');
    expect(text()).not.toContain('Reply sent.');
    expect(field()?.value).toBe(words);
  });

  it('is not called sent by that first reply when the words were typed again by hand after a return', async () => {
    const db = database();
    const first = await loseToEarlierPerson(db);
    answerWith(mismatch);
    await tap('Retry');
    expect(text()).toContain('Your earlier reply was saved before this task changed.');
    await type(field()!, 'Something else');
    await back();
    db.chapter_task_messages.push(first);
    await enter(officer, db);
    expect(field()?.value).toBe('Something else');
    expect(text()).toContain(words);
    answerWith(noAnswer);
    await type(field()!, '');
    await type(field()!, words);
    await tap('Send message');
    expect(text()).not.toContain('Reply sent.');
    expect(field()?.value).toBe(words);
  });
});
