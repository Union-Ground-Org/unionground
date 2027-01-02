import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

import { conversationItemsApi, destinationsForHat, namedItemCardModels, namedItemRefusal, namedItemState, type NamedItem } from './conversationNamedItems';
import { nativeUiText } from './nativeUiCopy';

// REQ-UNIONGROUND-NATIVE-CONVERSATION-NAMED-ITEM-SHARING-20261211 (#14123): the
// phone side of the one server reference (migration 20261211034500). Every
// call goes through the session the screen captured; the reference grants no
// access, so the cards and the picker show only what the server returns for
// the reader's own permissions.

type Call = { name: string; args: Record<string, unknown> };
function fakeWriter(answer: (call: Call) => { data?: unknown; error?: unknown }) {
  const calls: Call[] = [];
  const writer = {
    client: async () => ({
      rpc: (name: string, args: Record<string, unknown>) => {
        const call = { name, args };
        calls.push(call);
        const result = answer(call);
        return Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
      },
    }),
  };
  return { writer, calls };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const task = (extra: Partial<NamedItem> = {}): NamedItem => ({ kind: 'task', id: uuid(1), title: 'Bring the schedule Friday', status: 'to_do', dueOn: '2026-12-18', closedAt: null, ...extra });

describe('the named-item calls', () => {
  it('read one item again, and null when the reader may not open it', async () => {
    const { writer, calls } = fakeWriter(({ args }) => ({ data: args.p_id === uuid(1) ? { ...task(), chapterId: 'c', timeZone: 'America/New_York' } : {} }));
    const api = conversationItemsApi(writer, 'member');
    expect(await api.item('task', uuid(1), 'es')).toEqual(task());
    expect(await api.item('task', uuid(2), 'en')).toBeNull();
    expect(calls[0]).toEqual({ name: 'get_conversation_named_item', args: { p_kind: 'task', p_id: uuid(1), p_locale: 'es' } });
  });

  it('page the picker by search and kind', async () => {
    const { writer, calls } = fakeWriter(() => ({ data: { items: [task(), { kind: 'form', id: uuid(2), title: 'Issue', status: 'draft' }, { kind: 'reminder', id: uuid(3), title: 'x' }], nextCursor: 'form:x' } }));
    const page = await conversationItemsApi(writer, 'member').items({ query: 'sched', kind: null, cursor: null, language: 'en' });
    // Reminders are never offered, whatever arrives.
    expect(page.items.map((item) => item.kind)).toEqual(['task', 'form']);
    expect(page.nextCursor).toBe('form:x');
    expect(calls[0]?.args).toEqual({ p_query: 'sched', p_kind: null, p_after: null, p_locale: 'en' });
  });

  it('list destinations for the worn hat, and send the hat once the server takes it', async () => {
    const rows = [
      { kind: 'private', id: uuid(1), title: 'Mine', surface: 'member' },
      { kind: 'private', id: uuid(2), title: 'A worker', surface: 'steward' },
      { kind: 'peer', id: uuid(3), title: 'Pat', surface: 'member' },
    ];
    const { writer, calls } = fakeWriter(() => ({ data: { items: rows, nextCursor: null } }));
    expect((await conversationItemsApi(writer, 'member').conversations(null)).items.map((row) => row.title)).toEqual(['Mine', 'Pat']);
    expect((await conversationItemsApi(writer, 'steward').conversations(null)).items.map((row) => row.title)).toEqual(['Mine', 'A worker', 'Pat']);
    expect(calls.map((call) => call.args.p_selected_hat)).toEqual(['member', 'steward']);
  });

  it('call again without the hat on a server that predates it, and filter by the hat here', async () => {
    const { writer, calls } = fakeWriter(({ args }) => ('p_selected_hat' in args
      ? { error: { code: 'PGRST202', message: 'Could not find the function' } }
      : { data: { items: [{ kind: 'private', id: uuid(2), title: 'A worker', surface: 'steward' }], nextCursor: null } }));
    expect((await conversationItemsApi(writer, 'member').conversations(null)).items).toEqual([]);
    expect(calls.map((call) => 'p_selected_hat' in call.args)).toEqual([true, false]);
    expect(destinationsForHat([{ kind: 'private', id: 'x', title: 't', surface: 'steward' }], 'steward')).toHaveLength(1);
  });

  // Tooling ledger 1712 (b): the server pages before the hat filter, so a
  // page the Member hat empties reads on instead of showing an empty list.
  it('read on past pages the worn hat empties, up to a bound', async () => {
    const desk = (n: number) => ({ kind: 'private', id: uuid(n), title: `Worker ${n}`, surface: 'steward' });
    const { writer, calls } = fakeWriter(({ args }) => (args.p_after === null
      ? { data: { items: [desk(1), desk(2)], nextCursor: 'private:2' } }
      : { data: { items: [desk(3), { kind: 'private', id: uuid(4), title: 'My committee member', surface: 'member' }], nextCursor: 'private:4' } }));
    const page = await conversationItemsApi(writer, 'member').conversations(null);
    expect(page.items.map((row) => row.title)).toEqual(['My committee member']);
    expect(page.nextCursor).toBe('private:4');
    expect(calls).toHaveLength(2);
    const endless = fakeWriter(() => ({ data: { items: [desk(1)], nextCursor: 'private:1' } }));
    const empty = await conversationItemsApi(endless.writer, 'member').conversations(null);
    expect(empty).toEqual({ items: [], nextCursor: 'private:1' });
    expect(endless.calls).toHaveLength(5);
  });

  it('do not call again for any other failure, so nothing is written twice', async () => {
    const { writer, calls } = fakeWriter(() => ({ error: { code: '42501', message: 'item unavailable' } }));
    const api = conversationItemsApi(writer, 'member');
    const failure = await api.send({ kind: 'private', conversationID: uuid(1), body: 'Look', item: { kind: 'form', id: uuid(2) }, operationID: 'op-1' }).catch((error: unknown) => error);
    expect(namedItemRefusal(failure)).toBe('item');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ name: 'send_conversation_named_item', args: {
      p_source_kind: 'private', p_conversation_id: uuid(1), p_body: 'Look', p_item_kind: 'form', p_item_id: uuid(2), p_operation_id: 'op-1', p_selected_hat: 'member',
    } });
  });

  it('tell a refused conversation from a refused item, and neither from a failure', () => {
    expect(namedItemRefusal({ code: '42501', message: 'conversation unavailable' })).toBe('conversation');
    expect(namedItemRefusal({ code: '42501', message: 'item unavailable' })).toBe('item');
    expect(namedItemRefusal({ code: '42501', message: 'message unavailable' })).toBeNull();
    expect(namedItemRefusal(new Error('network'))).toBeNull();
  });

  it('confirm a send only with the message it wrote', async () => {
    const sent = fakeWriter(() => ({ data: { message: { id: uuid(9), body: 'Look' } } }));
    expect((await conversationItemsApi(sent.writer, 'steward').send({ kind: 'peer', conversationID: uuid(1), body: 'Look', item: null, operationID: 'op' })).messageID).toBe(uuid(9));
    const lost = fakeWriter(() => ({ data: { message: null } }));
    await expect(conversationItemsApi(lost.writer, 'member').send({ kind: 'peer', conversationID: uuid(1), body: 'Look', item: null, operationID: 'op' })).rejects.toThrow('Message not confirmed');
  });

  it('read cards a hundred messages at a time and every page, by message', async () => {
    const ids = Array.from({ length: 150 }, (_, index) => uuid(index + 1));
    const { writer, calls } = fakeWriter(({ args }) => {
      const batch = args.p_message_ids as string[];
      if (args.p_after === null && batch[0] === uuid(1)) return { data: { cards: [{ messageId: uuid(1), item: task() }], nextCursor: 'next' } };
      if (args.p_after === 'next') return { data: { cards: [{ messageId: uuid(1), item: task() }, { messageId: uuid(2), item: { kind: 'form', id: uuid(7), title: 'Issue', status: 'submitted' } }], nextCursor: null } };
      return { data: { cards: [{ messageId: uuid(120), item: task({ id: uuid(5), closedAt: '2026-12-10T12:00:00Z' }) }], nextCursor: null } };
    });
    const cards = await conversationItemsApi(writer, 'member').cards('private', [...ids, 'not-a-message-id'], 'en');
    expect(calls.map((call) => (call.args.p_message_ids as string[]).length)).toEqual([100, 100, 50]);
    expect(cards.get(uuid(1))).toEqual([task()]);
    expect(cards.get(uuid(2))?.[0]?.kind).toBe('form');
    expect(cards.get(uuid(120))?.[0]?.closedAt).toBe('2026-12-10T12:00:00Z');
  });

  it('fail a card read whose answer is refused rather than show partial cards', async () => {
    const { writer } = fakeWriter(() => ({ error: { code: '42501', message: 'message unavailable' } }));
    await expect(conversationItemsApi(writer, 'member').cards('peer', [uuid(1)], 'en')).rejects.toBeTruthy();
  });
});

describe('a named item card', () => {
  const today = '2026-12-11';
  const options = (language: 'en' | 'es', mayOpenTasks = true) => ({ mayOpenTasks, today, weekEnd: '2026-12-13', locale: language, t: nativeUiText(language) });

  it('says Closed, Done, Past due, the due day or nothing, in that order', () => {
    expect(namedItemState(task({ closedAt: '2026-12-10', status: 'done' }), today)).toBe('closed');
    expect(namedItemState(task({ status: 'done', dueOn: '2026-12-01' }), today)).toBe('done');
    expect(namedItemState(task({ dueOn: '2026-12-10' }), today)).toBe('pastDue');
    expect(namedItemState(task({ dueOn: today }), today)).toBe('due');
    expect(namedItemState(task({ dueOn: null }), today)).toBe('noDate');
    expect(namedItemState({ kind: 'form', status: 'approved', dueOn: null, closedAt: null }, today)).toBe('done');
  });

  it.each<'en' | 'es'>(['en', 'es'])('names each state in the language on screen (%s)', (language) => {
    const t = nativeUiText(language);
    const [closed, done, late, due] = namedItemCardModels([
      task({ id: uuid(1), closedAt: '2026-12-10' }), task({ id: uuid(2), status: 'done' }), task({ id: uuid(3), dueOn: '2026-12-01' }), task({ id: uuid(4), dueOn: '2026-12-12' }),
    ], options(language));
    expect(closed?.state).toEqual({ label: language === 'es' ? 'Cerrada' : 'Closed', tone: 'neutral' });
    expect(done?.state).toEqual({ label: t('Done'), tone: 'ok' });
    expect(late?.state).toEqual({ label: t('Past due'), tone: 'danger' });
    expect(due?.state).toBeNull();
    expect(due?.dueLabel).toBe(t('Due {when}', { when: t('Tomorrow') }));
  });

  // Tooling ledger 1712 (g): Spanish agrees with the kind.
  it('says Closed in Spanish as the kind needs it: una tarea cerrada, un formulario cerrado', () => {
    const [closedTask, closedForm] = namedItemCardModels([
      task({ closedAt: '2026-12-10' }), { kind: 'form', id: uuid(3), title: 'Issue', status: 'withdrawn', dueOn: null, closedAt: '2026-12-10' },
    ], options('es'));
    expect(closedTask?.state?.label).toBe('Cerrada');
    expect(closedForm?.state?.label).toBe('Cerrado');
    expect(namedItemCardModels([{ kind: 'form', id: uuid(3), title: 'Issue', status: 'withdrawn', dueOn: null, closedAt: '2026-12-10' }], options('en'))[0]?.state?.label).toBe('Closed');
  });

  it('opens a task on its screen and a form in the conversation, and a closed item nowhere', () => {
    const [open, closed, form] = namedItemCardModels([task(), task({ id: uuid(2), closedAt: '2026-12-10' }), { kind: 'form', id: uuid(3), title: 'Issue', status: 'submitted', dueOn: null, closedAt: null }], options('en'));
    expect(open?.open).toEqual({ kind: 'task', route: `/task/${uuid(1)}` });
    expect(closed?.open).toBeNull();
    expect(form?.open).toEqual({ kind: 'form', formID: uuid(3) });
    expect(form?.state).toBeNull();
  });

  it('shows no task card to a worn role that does not open tasks, but still its forms', () => {
    const cards = namedItemCardModels([task(), { kind: 'form', id: uuid(3), title: 'Issue', status: 'draft', dueOn: null, closedAt: null }], options('en', false));
    expect(cards.map((card) => card.kind)).toEqual(['form']);
  });
});
