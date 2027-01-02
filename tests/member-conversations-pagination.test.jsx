import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { markConversationRead } from '../src/lib/memberApi.js';
import { MessagesView } from '../src/views/MessagesView.jsx';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';
import { knownMemberInboxUnreadItems } from '../src/features/messaging/memberInboxUnreadItems.js';
import { countUnreadInboxItems } from '../src/features/messaging/unread.js';
import { catalogue } from '../src/lib/i18n.js';
import { confirmConversationRead, stewardMessageIds } from '../src/features/messaging/confirmedUnread.js';

import { backend, cap } from "./fixtures/memberConversationPages.js";
const badge = data => countUnreadInboxItems(knownMemberInboxUnreadItems(data));
const at = "2026-12-01T12:00:00Z";
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Global network disabled'); }));
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  window.history.replaceState({}, '', '/m/messages');
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals();
});
const surface = (data, onRead, alt, lang = "en") => <LanguageProvider lang={lang}><MessagesView data={data} alt={alt} desktop onCatchUpRead={onRead}
  onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
const show = (data, onRead = vi.fn(), alt = false, lang = "en") => render(surface(data, onRead, alt, lang));

const fail = (message = 'page refused', status = 403) => new Response(JSON.stringify({ code: '42501', message }), {
  status, headers: { 'Content-Type': 'application/json' },
});
const reply = data => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
const lateId = b => b.own.at(-1).id;
const ownQueries = b => b.calls.filter(c => c.table === 'member_conversations');
const batches = b => b.calls.filter(c => c.table === 'member_conversation_summaries');
it.each(['voting', 'numbers'])('cold %s reads steward metadata without requiring unread summaries', async route => {
  const b = backend(1);
  try {
    const data = await b.loader.loadRoute(route);
    expect(data.conversations.map(row => row.id)).toEqual([b.own[0].id]);
    expect(b.loader.stateForRoute(route)).toMatchObject({ status: 'loaded', error: '' });
    expect(batches(b)).toHaveLength(0);
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it.each(['today', 'cases', 'rights'].flatMap(route => ['refusal', 'null', 'malformed'].map(kind => ({ route, kind }))))('a cold Messages summary $kind leaves $route usable', async ({ route, kind }) => {
  const b = backend(1);
  b.setIntercept(call => call.table === 'member_conversation_summaries'
    ? kind === 'refusal' ? fail('summary down', 500) : reply(kind === 'null' ? null : [null]) : null);
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    const failedCalls = batches(b).length;
    const data = await b.loader.loadRoute(route);
    expect(data.member.id).toBe(b.owner);
    expect(b.loader.stateForRoute(route).status).toBe('loaded');
    expect(batches(b)).toHaveLength(failedCalls);
    expect(b.loader.stateForRoute('messages').status).toBe('error');
  } finally { b.loader.dispose(); }
});

it.each(['today', 'cases', 'rights', 'voting', 'numbers'])('a failed Messages summary cannot poison %s or be cleared by that route', async route => {
  const b = backend(1, { unread: [] });
  try {
    await b.loader.loadRoute('messages');
    b.messages.push({ id: 'late-own', conversation_id: b.own[0].id, user_id: b.owner,
      sender_kind: 'steward', body: 'New unread', created_at: at, read_at: null, redacted_at: null });
    b.setIntercept(call => call.table === 'member_conversation_summaries' ? fail('summary down', 500) : null);
    await expect(b.loader.loadRoute('messages', { force: true })).rejects.toMatchObject({ label: 'Conversations' });
    const failedCalls = batches(b).length;
    const data = await b.loader.loadRoute(route);
    expect(data.member.id).toBe(b.owner);
    expect(b.loader.stateForRoute(route)).toMatchObject({ status: 'loaded', error: '' });
    expect(batches(b)).toHaveLength(failedCalls);
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    b.setIntercept(null);
    const recovered = await b.loader.loadRoute('messages', { force: true });
    expect(badge(recovered)).toBe(1);
    expect(b.loader.stateForRoute('messages').status).toBe('loaded');
  } finally { b.loader.dispose(); }
});

it('Voting refresh retains saved rows when its first steward conversation appears', async () => {
  const b = backend(1);
  const ballot = { id: 'saved-vote', title: 'Saved route ballot', body: 'Saved voting data', active: true,
    closes_at: '2099-01-01T00:00:00Z', member_ballot_options: [{ id: 'yes', label: 'Yes', order_index: 0 }] };
  let first = true;
  b.setIntercept(call => call.table === 'member_ballots' ? reply([ballot])
    : call.table === 'member_conversations' && first ? reply([]) : null);
  try {
    expect((await b.loader.loadRoute('voting')).planItems).toContainEqual(expect.objectContaining({ id: ballot.id }));
    first = false;
    const refreshed = await b.loader.loadRoute('voting', { force: true });
    expect(refreshed.planItems).toContainEqual(expect.objectContaining({ id: ballot.id, title: ballot.title }));
    expect(refreshed.conversations.map(row => row.id)).toEqual([b.own[0].id]);
    expect(b.loader.stateForRoute('voting').status).toBe('loaded');
    expect(batches(b)).toHaveLength(0);
  } finally { b.loader.dispose(); }
});

function assertScoped(b) {
  expect(ownQueries(b).length).toBeGreaterThan(0);
  for (const call of ownQueries(b)) {
    expect(call.url.searchParams.get('user_id')).toBe('eq.' + b.owner);
    expect(call.url.searchParams.get('order')).toBe('id.asc');
    expect(Number(call.url.searchParams.get('limit'))).toBeLessThanOrEqual(cap);
    expect(call.url.searchParams.has('offset')).toBe(false);
  }
  const ownIDs = new Set(b.own.map(c => c.id));
  for (const call of batches(b)) {
    const ids = call.url.searchParams.get('conversation_id').slice(4, -1).split(',').map(s => s.replaceAll('"', ''));
    expect(ids.length).toBeLessThanOrEqual(100);
    expect(ids.every(id => ownIDs.has(id))).toBe(true);
    expect(Number(call.url.searchParams.get('limit'))).toBe(ids.length);
  }
}

it.each(['member', 'steward', 'admin'])('recovers late unread at 1001 for the selected %s scope', async role => {
  const b = backend(1001, { role });
  try {
    const data = await b.loader.loadRoute('messages');
    expect(data.roles).toEqual([role]);
    expect(data.conversations).toHaveLength(1001);
    expect(data.conversations.at(-1).id).toBe(lateId(b));
    expect(data.conversations.some(c => c.id === 'c-99999')).toBe(false);
    expect(badge(data)).toBe(1);
    expect(data.conversations.at(-1).updatedAt).toBe(b.own.at(-1).updated_at);
    assertScoped(b);
    expect(batches(b)).toHaveLength(11);
  } finally { b.loader.dispose(); }
});

it.each([1000, 1001].flatMap(n => [false, true].flatMap(alt => ['en', 'es'].map(lang => ({ n, alt, lang })))))('counts and clears row $n, shell=$alt language=$lang', async ({ n, alt, lang }) => {
  const b = backend(n);
  try {
    let data = await b.loader.loadRoute('messages');
    expect(badge(data)).toBe(1);
    let view;
    const write = vi.fn(async target => {
      expect(target).toEqual({ kind: 'conversation', id: lateId(b) });
      const covered = stewardMessageIds(data.conversations.find(c => c.id === target.id));
      await markConversationRead(b.client, b.owner, target.id);
      confirmConversationRead(b.loader, target.id, covered, new Date().toISOString());
      b.loader.invalidateResources(['table:member_messages', 'table:member_conversation_summaries']);
      data = await b.loader.loadRoute('messages');
      view.rerender(surface(data, write, alt, lang));
      return { status: 'committed' };
    });
    view = show(data, write, alt, lang);
    const button = screen.getByRole('button', { name: catalogue[lang]['catchUp.buttonCount.one'] });
    fireEvent.click(button);
    expect(within(screen.getByRole('dialog')).getByText('Late note ' + lateId(b))).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['catchUp.markRead'] })); await write.mock.results[0].value; });
    expect(badge(data)).toBe(0);
    expect(await screen.findByRole('heading', { name: catalogue[lang]['catchUp.doneTitle'] })).toBeInTheDocument();
    const patch = b.calls.find(c => c.method === 'PATCH');
    expect(Object.fromEntries(patch.url.searchParams)).toMatchObject({ user_id: 'eq.' + b.owner, conversation_id: 'eq.' + lateId(b), sender_kind: 'eq.steward', read_at: 'is.null' });
    expect(b.messages.find(m => m.user_id === 'foreign-member').read_at).toBeNull();
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it('uses the unique tie-break through a 1001-row equal-timestamp boundary', async () => {
  const a = backend(1001, { tied: true, unread: [0] });
  const b = backend(1001, { tied: true, reverse: true, unread: [0] });
  try {
    const left = await a.loader.loadRoute('messages'), right = await b.loader.loadRoute('messages');
    expect(left.conversations).toHaveLength(1001);
    expect(left.conversations.map(c => c.id)).toEqual(right.conversations.map(c => c.id));
    expect(badge(left)).toBe(1); expect(badge(right)).toBe(1);
    expect(left.conversations.at(-1).id).toBe('c-00000');
    assertScoped(a); assertScoped(b);
  } finally { a.loader.dispose(); b.loader.dispose(); }
});

it.each([false, true].flatMap(alt => ['en', 'es'].map(lang => ({ alt, lang }))))('orders unread outside history by retained updatedAt, shell=$alt language=$lang', async ({ alt, lang }) => {
  const b = backend(1001, { unread: [999, 1000] });
  // Put newer chronology opposite the stable key, so a missing timestamp
  // cannot accidentally pass by falling back to key order.
  b.own[1000].updated_at = new Date(Date.parse(b.own[999].updated_at) + 500).toISOString();
  b.messages.find(m => m.conversation_id === 'c-01000').created_at = b.own[1000].updated_at;
  b.messages.push(...Array.from({ length: 1000 }, (_, i) => ({ ...b.messages[0], id: 'read-' + i,
    conversation_id: b.own[0].id, created_at: '2026-12-11T12:00:00Z', read_at: at, body: 'Newer read' })));
  try {
    let data = await b.loader.loadRoute('messages');
    expect(badge(data)).toBe(2);
    for (const row of data.conversations.filter(c => c.unread)) expect(row.messages).toHaveLength(0);
    expect(data.conversations.find(c => c.id === 'c-00999').updatedAt).toBe(b.own[999].updated_at);
    let view;
    const write = vi.fn(async target => {
      const covered = stewardMessageIds(data.conversations.find(c => c.id === target.id));
      expect(covered).toHaveLength(0);
      await markConversationRead(b.client, b.owner, target.id);
      confirmConversationRead(b.loader, target.id, covered, new Date().toISOString());
      b.loader.invalidateResources(['table:member_messages', 'table:member_conversation_summaries']);
      data = await b.loader.loadRoute('messages');
      view.rerender(surface(data, write, alt, lang));
      return { status: 'committed' };
    });
    view = show(data, write, alt, lang);
    fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['catchUp.buttonCount'].replace('{n}', '2') }));
    expect(within(screen.getByRole('dialog')).getByText('Steward 1000')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['catchUp.markRead'] })); await write.mock.results[0].value; });
    expect(badge(data)).toBe(1);
    expect(within(screen.getByRole('dialog')).getByText('Steward 999')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['catchUp.markRead'] })); await write.mock.results[1].value; });
    expect(badge(data)).toBe(0);
    expect(await screen.findByRole('heading', { name: catalogue[lang]['catchUp.doneTitle'] })).toBeInTheDocument();
    expect(b.messages.find(m => m.user_id === 'foreign-member').read_at).toBeNull();
  } finally { b.loader.dispose(); }
});

it.each(['page refusal', 'summary refusal', 'missing summary', 'null summary', 'malformed summary', 'null page', 'repeated page'])('rejects incomplete data instead of reporting All caught up: %s', async kind => {
  const b = backend(1001);
  b.setIntercept(call => {
    if (kind === 'page refusal' && call.table === 'member_conversations' && call.url.searchParams.has('id')) return fail();
    if (kind === 'summary refusal' && call.table === 'member_conversation_summaries' && batches(b).length === 11) return fail();
    if (kind === 'missing summary' && call.table === 'member_conversation_summaries') return reply([]);
    if (kind === 'null summary' && call.table === 'member_conversation_summaries') return reply(null);
    if (kind === 'malformed summary' && call.table === 'member_conversation_summaries') return reply([null]);
    if (kind === 'null page' && call.table === 'member_conversations') return reply(null);
    if (kind === 'repeated page' && call.table === 'member_conversations' && call.url.searchParams.has('id')) return reply(b.own.slice(0, 501));
  });
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    expect(b.calls.some(c => c.method === 'PATCH')).toBe(false);
    expect(screen.queryByRole('heading', { name: catalogue.en['catchUp.doneTitle'] })).not.toBeInTheDocument();
  } finally { b.loader.dispose(); }
});

it.each(['page', 'summary'])('a warm successful zero cannot survive a later failed %s as a complete route; Retry recovers it', async kind => {
  const b = backend(1001, { unread: [] });
  try {
    const good = await b.loader.loadRoute('messages');
    expect(badge(good)).toBe(0); expect(b.loader.stateForRoute('messages').status).toBe('loaded');
    b.messages.push({ id: 'new-late', conversation_id: lateId(b), user_id: b.owner, sender_kind: 'steward', body: 'Arrived later', created_at: at, read_at: null, redacted_at: null });
    b.setIntercept(call => kind === 'page'
      ? call.table === 'member_conversations' && call.url.searchParams.has('id') ? fail() : null
      : call.table === 'member_conversation_summaries' && call.url.searchParams.get('conversation_id')?.includes(lateId(b)) ? fail() : null);
    b.loader.invalidateResources(['table:member_conversations', 'table:member_conversation_summaries']);
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    expect(b.loader.stateForRoute('settings').status).not.toBe('error');
    const unrelated = await b.loader.loadRoute('settings');
    expect(unrelated.conversations).toHaveLength(1001);
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    b.setIntercept(null);
    b.loader.invalidateResources(['table:member_conversations', 'table:member_conversation_summaries', 'table:member_messages']);
    const recovered = await b.loader.loadRoute('messages');
    expect(badge(recovered)).toBe(1); expect(b.loader.stateForRoute('messages').status).toBe('loaded');
  } finally { b.loader.dispose(); }
});

it.each(['dispose', 'scope loss'])('drops a late page after %s without summaries or a foreign-session projection', async kind => {
  let current = true, release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const b = backend(1001, { loaderOptions: { isCurrent: () => current } });
  b.setIntercept(async call => { if (call.table === 'member_conversations' && call.url.searchParams.has('id')) { entered(); await gate; } });
  try {
    const pending = b.loader.loadRoute('messages');
    await reached;
    if (kind === 'dispose') b.loader.dispose(); else current = false;
    release();
    expect(await pending).toBeNull();
    expect(batches(b)).toHaveLength(0);
    const fresh = backend(1, { userId: 'new-member' });
    try { const data = await fresh.loader.loadRoute('messages'); expect(data.member.id).toBe('new-member'); expect(data.conversations).toHaveLength(1); expect(badge(data)).toBe(1); assertScoped(fresh); }
    finally { fresh.loader.dispose(); }
  } finally { release(); b.loader.dispose(); }
});

it('a late conversation moved to newest mid-walk stays discoverable and correctly ordered', async () => {
  const b = backend(1001);
  let moved = false;
  b.setIntercept(call => {
    if (call.table === 'member_conversations' && call.url.searchParams.has('id') && !moved) {
      moved = true;
      b.own.at(-1).updated_at = '2026-12-12T12:00:00Z';
      b.messages.find(m => m.conversation_id === lateId(b)).created_at = b.own.at(-1).updated_at;
    }
  });
  try {
    const data = await b.loader.loadRoute('messages');
    expect(data.conversations).toHaveLength(1001);
    expect(badge(data)).toBe(1);
    expect(data.conversations[0].id).toBe(lateId(b));
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it('rejects a full final page past the bounded walk instead of certifying a partial zero', async () => {
  const b = backend(10001);
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations', message: expect.stringContaining('page limit') });
    expect(ownQueries(b)).toHaveLength(20);
    expect(batches(b)).toHaveLength(0);
    expect(b.loader.stateForRoute('messages').status).toBe('error');
  } finally { b.loader.dispose(); }
});

it.each(['today', 'cases', 'rights', 'events'])('10,001 cached pages after failed Messages leave unrelated %s usable', async route => {
  const b = backend(10001);
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ message: expect.stringContaining('page limit') });
    expect(ownQueries(b)).toHaveLength(20);
    const data = await b.loader.loadRoute(route);
    expect(data.member.id).toBe(b.owner);
    expect(b.loader.stateForRoute(route).status).toBe('loaded');
    expect(ownQueries(b)).toHaveLength(20);
    expect(batches(b)).toHaveLength(0);
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ message: expect.stringContaining('page limit') });
    expect(ownQueries(b)).toHaveLength(20);
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it.each(['voting', 'numbers'])('10,001 still refuses an incomplete authoritative metadata read on %s', async route => {
  const b = backend(10001);
  try {
    await expect(b.loader.loadRoute(route)).rejects.toMatchObject({ message: expect.stringContaining('page limit') });
    expect(ownQueries(b)).toHaveLength(20);
    expect(batches(b)).toHaveLength(0);
  } finally { b.loader.dispose(); }
});

it('10,000 remains complete at the unchanged page limit', async () => {
  const b = backend(10000);
  try {
    const data = await b.loader.loadRoute('messages');
    expect(data.conversations).toHaveLength(10000);
    expect(badge(data)).toBe(1);
    expect(ownQueries(b)).toHaveLength(20);
    expect(batches(b)).toHaveLength(100);
    expect(b.loader.stateForRoute('messages').status).toBe('loaded');
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it('10,001 cached discovery stays strict on Messages and Retry accepts a later complete own scope', async () => {
  const b = backend(10001);
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ message: expect.stringContaining('page limit') });
    await b.loader.loadRoute('today');
    await b.loader.loadRoute('cases');
    await expect(b.loader.loadRoute('messages', { force: true })).rejects.toMatchObject({ message: expect.stringContaining('page limit') });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    b.setIntercept(call => call.table === 'member_conversations' ? reply([b.own.at(-1)]) : null);
    const recovered = await b.loader.loadRoute('messages', { force: true });
    expect(recovered.conversations.map(row => row.id)).toEqual([lateId(b)]);
    expect(badge(recovered)).toBe(1);
    expect(b.loader.stateForRoute('messages').status).toBe('loaded');
    assertScoped(b);
  } finally { b.loader.dispose(); }
});

it('a shared deadline stops a delayed page and prevents later summary work', async () => {
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const b = backend(1001);
  b.setIntercept(async call => { if (call.table === 'member_conversations' && call.url.searchParams.has('id')) { entered(); await gate; } });
  vi.useFakeTimers();
  try {
    const pending = b.loader.loadRoute('messages');
    const outcome = pending.then(data => ({ data }), error => ({ error }));
    await reached;
    await vi.advanceTimersByTimeAsync(10001);
    expect((await outcome).error).toBeTruthy();
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(batches(b)).toHaveLength(0);
    expect(ownQueries(b)).toHaveLength(2);
  } finally { release(); b.loader.dispose(); vi.useRealTimers(); }
});

it('a confirmed count cannot hide an unknown count elsewhere in its summary batch', async () => {
  const b = backend(2, { unread: [] });
  try {
    await b.loader.loadRoute('messages');
    confirmConversationRead(b.loader, b.own[0].id, new Set(), at);
    b.setIntercept(call => call.table === 'member_conversation_summaries' ? fail() : null);
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    confirmConversationRead(b.loader, b.own[1].id, new Set(), at);
    const protectedRead = await b.loader.loadRoute('messages');
    expect(badge(protectedRead)).toBe(0);
    expect(b.loader.stateForRoute('messages').status).toBe('loaded');
  } finally { b.loader.dispose(); }
});

it('a revoked conversation during summary discovery fails closed until a fresh own-scope walk', async () => {
  const b = backend(2);
  let revoked = false;
  b.setIntercept(call => {
    if (!revoked && call.table === 'member_conversation_summaries') {
      revoked = true;
      b.own[1].user_id = 'revoked-member';
    }
  });
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    b.loader.invalidateResources(['table:member_conversations', 'table:member_conversation_summaries']);
    const fresh = await b.loader.loadRoute('messages');
    expect(fresh.conversations.map(row => row.id)).toEqual([b.own[0].id]);
    expect(badge(fresh)).toBe(0);
    expect(b.calls.some(call => call.method === 'PATCH')).toBe(false);
  } finally { b.loader.dispose(); }
});

it.each(['missing id', 'foreign row', 'invalid timestamp', 'negative count', 'duplicate summary', 'foreign summary'])('rejects malformed authority instead of publishing a partial count: %s', async kind => {
  const b = backend(2);
  b.setIntercept(call => {
    if (call.table === 'member_conversations' && ['missing id', 'foreign row', 'invalid timestamp'].includes(kind)) {
      const row = { ...b.own[0] };
      if (kind === 'missing id') delete row.id;
      if (kind === 'foreign row') row.user_id = 'foreign-member';
      if (kind === 'invalid timestamp') row.updated_at = 'not-a-date';
      return reply([row]);
    }
    if (call.table === 'member_conversation_summaries') {
      const rows = b.own.map(row => ({ conversation_id: row.id, unread_count: 0 }));
      if (kind === 'negative count') rows[0].unread_count = -1;
      if (kind === 'duplicate summary') rows[1].conversation_id = rows[0].conversation_id;
      if (kind === 'foreign summary') rows[1].conversation_id = 'foreign-conversation';
      return reply(rows);
    }
  });
  try {
    await expect(b.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
    expect(b.loader.stateForRoute('messages').status).toBe('error');
    expect(b.calls.some(call => call.method === 'PATCH')).toBe(false);
  } finally { b.loader.dispose(); }
});
