// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Tooling ledger 1484 (b) and (c), carried to #14123: the cards in a
// conversation are read again when the screen is focused again and when the
// caller asks (the linked-task sheet closed, a task was made or saved in it, a
// message with an item was sent). A read asked for after the person or the
// conversation changed, or after the screen left, is dropped (#13692), and a
// failed read shows no cards (never stale access) and says so.
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

import { NO_NAMED_ITEM_CARDS, useConversationNamedItems, type ConversationItemsApi, type NamedItemCards } from './conversationNamedItems';

const reads = vi.hoisted(() => ({ count: 0, fail: false, kinds: [] as string[] }));
const card = { kind: 'task' as const, id: 't1', title: 'Bring the schedule Friday', status: 'to_do', dueOn: null, closedAt: null };
const api: Pick<ConversationItemsApi, 'cards'> = {
  cards: async (kind) => {
    reads.count += 1;
    reads.kinds.push(kind);
    if (reads.fail) throw new Error('offline');
    const cards: NamedItemCards = new Map([['m1', [card]]]);
    return cards;
  },
};

let root: Root, host: HTMLDivElement;
let latest: ReturnType<typeof useConversationNamedItems> = { cards: NO_NAMED_ITEM_CARDS, failed: false, reload: () => {}, known: () => null };

function Probe({ focused, scope = 'reader:thread', kind = 'private', reader = api }: { focused: boolean; scope?: string; kind?: 'private' | 'peer'; reader?: Pick<ConversationItemsApi, 'cards'> | null }) {
  latest = useConversationNamedItems({ api: reader, scopeKey: scope, kind, messageIDs: ['m1', 'm2'], language: 'en', enabled: true, focused });
  return null;
}

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  reads.count = 0; reads.fail = false; reads.kinds = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('conversation item cards are read again', () => {
  it('when the screen is focused again, and not while it is out of focus', async () => {
    await act(async () => { root.render(createElement(Probe, { focused: true })); });
    await settle();
    expect(reads.count).toBe(1);
    expect(latest.cards.get('m1')).toEqual([card]);
    await act(async () => { root.render(createElement(Probe, { focused: false })); });
    await settle();
    expect(reads.count).toBe(1);
    await act(async () => { root.render(createElement(Probe, { focused: true })); });
    await settle();
    expect(reads.count).toBe(2);
  });

  it('when the caller asks, as the sheet does on closing and a send with an item does', async () => {
    await act(async () => { root.render(createElement(Probe, { focused: true, kind: 'peer' })); });
    await settle();
    await act(async () => { latest.reload(); });
    await settle();
    expect(reads.count).toBe(2);
    expect(reads.kinds).toEqual(['peer', 'peer']);
  });

  it('not when the person or the conversation changed before the save landed, and shows no old cards', async () => {
    await act(async () => { root.render(createElement(Probe, { focused: true, scope: 'reader-a:thread-1' })); });
    await settle();
    const stale = latest.reload;
    await act(async () => { root.render(createElement(Probe, { focused: true, scope: 'reader-b:thread-1' })); });
    await settle();
    expect(reads.count).toBe(2);
    await act(async () => { stale(); });
    await settle();
    expect(reads.count).toBe(2);
    await act(async () => { latest.reload(); });
    await settle();
    expect(reads.count).toBe(3);
  });

  it('not after the conversation screen has left', async () => {
    await act(async () => { root.render(createElement(Probe, { focused: true })); });
    await settle();
    const left = latest.reload;
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { left(); });
    await settle();
    expect(reads.count).toBe(1);
  });

  it('shows no cards and says so when a read fails, and the cards come back on a read that works', async () => {
    // #16797: nothing is known of a message before its cards were read, and after a failed read.
    await act(async () => { root.render(createElement(Probe, { focused: false })); });
    expect(latest.known('m2')).toBeNull();
    await act(async () => { root.render(createElement(Probe, { focused: true })); });
    await settle();
    expect(latest.failed).toBe(false);
    expect([latest.known('m2'), latest.known('m3')]).toEqual([true, null]);
    reads.fail = true;
    await act(async () => { latest.reload(); });
    await settle();
    expect(latest.failed).toBe(true);
    expect(latest.cards.size).toBe(0);
    expect(latest.known('m2')).toBe(false);
    reads.fail = false;
    await act(async () => { latest.reload(); });
    await settle();
    expect(latest.failed).toBe(false);
    expect(latest.cards.get('m1')).toEqual([card]);
  });

  it('reads nothing without calls (a shared demo visit, or signed out)', async () => {
    await act(async () => { root.render(createElement(Probe, { focused: true, reader: null })); });
    await settle();
    expect(reads.count).toBe(0);
    expect(latest.cards.size).toBe(0);
  });

  it('is asked by the message sheet both when it closes and when a task is made or saved in it', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
    const workflow = read('../components/WorkflowActions.tsx');
    expect(workflow).toContain('if (!visible) { setClosed((value) => value + 1); onSheetClose?.(); }');
    expect(workflow).toContain('onTaskChanged={onSheetClose}');
    expect(workflow).toContain('onTaskChanged={onTaskChanged}');
    const record = read('../components/ConnectedRecordActions.tsx');
    expect(record).toContain('if (result.created) props.onTaskChanged?.();\n        if (!alive.current) return;');
    expect(record).toContain('onWritten={() => props.onTaskChanged?.()}');
    const editor = read('../components/ConnectedTaskEditor.tsx');
    expect(editor).toContain('onWritten?.(saved);');
    // #14468: the sheet close also re-reads the saved and reminder marks.
    expect(read('../../app/conversation/[id].tsx')).toContain('onSheetClose={() => { namedItems.reload(); marks.retry?.(); }}');
  });
});
