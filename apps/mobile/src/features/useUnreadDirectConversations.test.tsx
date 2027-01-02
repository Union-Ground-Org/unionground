// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MemberConversation } from '../models/member';
import type { UnreadDirectConversations } from '../services/unreadDirectConversations';

const port = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../services/unreadDirectConversations', () => ({ loadUnreadDirectConversations: port.load }));
import { mergeUnreadDirectConversations, useUnreadDirectConversations, type UnreadDirectState } from './useUnreadDirectConversations';

const row = (id: string): MemberConversation => ({ id, title: id, initials: 'TS', createdAt: '', updatedAt: '', unreadCount: 1, latestMessage: id });
let root: Root;
let element: HTMLDivElement;
let state: UnreadDirectState;
let recent = Array.from({ length: 200 }, (_, index) => row(`recent-${index}`));
function Harness({ scope = 'member-a', enabled = true }: { scope?: string; enabled?: boolean }) {
  state = useUnreadDirectConversations(scope, scope, recent, enabled);
  return h('p', null, state.status, ':', state.total, ':', state.rows.map(item => item.id).join(','));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  element = document.createElement('div'); document.body.append(element); root = createRoot(element);
  port.load.mockReset().mockResolvedValue({ rows: [row('recent-10'), row('old-205'), row('old-240')], total: 3, complete: true });
});
afterEach(() => { act(() => root.unmount()); element.remove(); });
const render = (scope = 'member-a', enabled = true) => act(async () => { root.render(h(Harness, { scope, enabled })); });

it('shares all three unread rows beyond the recent dashboard with inbox and badge projections', async () => {
  await render();
  expect(state.total).toBe(3);
  const merged = mergeUnreadDirectConversations(recent, state.rows, state.complete);
  expect(merged).toHaveLength(202);
  expect(merged.filter(item => item.unreadCount > 0).map(item => item.id)).toEqual(['recent-10', 'old-205', 'old-240']);
  const window = mergeUnreadDirectConversations(recent, state.rows, state.complete, { preserveWindow: true });
  expect(window).toHaveLength(200);
  expect(window.at(-1)?.id).toBe('recent-199');
  expect(window.filter(item => item.unreadCount > 0).map(item => item.id)).toEqual(['recent-10']);
  const newerTail = { ...row('recent-199'), updatedAt: '2026-12-12T12:00:00Z' };
  expect(mergeUnreadDirectConversations(recent, [newerTail], true, { preserveWindow: true }).at(-1)?.updatedAt).toBe('');
});
it('confirms a landed read once and masks a stale dashboard count', async () => {
  await render();
  await act(async () => { state.confirmRead('recent-10'); state.confirmRead('recent-10'); });
  expect(state.total).toBe(2);
  expect(mergeUnreadDirectConversations(recent, state.rows, state.complete).find(item => item.id === 'recent-10')?.unreadCount).toBe(0);
});
it('exposes a failed read and retries instead of returning a ready empty stack', async () => {
  port.load.mockRejectedValueOnce(new Error('failed'));
  await render();
  expect(state.status).toBe('failed');
  await act(async () => state.retry());
  expect(state.status).toBe('ready');
  expect(state.total).toBe(3);
});
it('restarts a recount that began before a landed Mark as read', async () => {
  let finish: ((value: UnreadDirectConversations) => void) | undefined;
  port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render();
  await act(async () => state.confirmRead('recent-10'));
  expect(port.load).toHaveBeenCalledTimes(2);
  expect(state.status).toBe('ready');
  await act(async () => finish?.({ rows: [row('outdated')], total: 1, complete: true }));
  expect(element.textContent).not.toContain('outdated');
});
it('drops an old account reply and never reads for the committee member audience', async () => {
  let finish: ((value: UnreadDirectConversations) => void) | undefined;
  port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render();
  const owns = port.load.mock.calls[0]?.[1] as () => boolean;
  await render('member-b');
  expect(owns()).toBe(false);
  await act(async () => finish?.({ rows: [row('private-a')], total: 1, complete: true }));
  expect(element.textContent).not.toContain('private-a');
  const calls = port.load.mock.calls.length;
  await render('steward', false);
  expect(port.load).toHaveBeenCalledTimes(calls);
  expect(state.rows).toEqual([]);
});

it.each([false, true])('a callback captured before a write replaces a later in-flight recount (replacement failure=%s)', async fail => {
  await render();
  const captured = state.confirmRead;
  let finish: ((value: UnreadDirectConversations) => void) | undefined;
  port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  if (fail) port.load.mockRejectedValueOnce(new Error('new recount failed'));
  recent = [...recent];
  await render();
  expect(state.status).toBe('loading');
  await act(async () => captured('recent-10'));
  expect(port.load).toHaveBeenCalledTimes(3);
  expect(state.status).toBe(fail ? 'failed' : 'ready');
  await act(async () => finish?.({ rows: [row('outdated')], total: 1, complete: true }));
  expect(element.textContent).not.toContain('outdated');
  if (fail) {
    await act(async () => state.retry());
    expect(state.status).toBe('ready');
  }
});
it('an old-scope completion neither cancels nor publishes into the new account read', async () => {
  await render();
  const old = state.confirmRead;
  let finish: ((value: UnreadDirectConversations) => void) | undefined;
  port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render('member-b');
  await act(async () => old('recent-10'));
  await act(async () => finish?.({ rows: [row('member-b-row')], total: 1, complete: true }));
  expect(state.status).toBe('ready');
  expect(state.rows.map(item => item.id)).toEqual(['member-b-row']);
  expect(port.load).toHaveBeenCalledTimes(2);
});
