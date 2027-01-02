// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import NotificationChannelRoute from '../../app/notification-channel';

const deliveryId = 'b8ad0414-c7d5-47e5-a407-efd1b65fabaf';
const threadId = '12ca13f1-c3b6-4bfe-b608-9de88dbcff5a';
const ports = vi.hoisted(() => ({
  user: 'member-a',
  language: 'en',
  cachedThread: null as string | null,
  refresh: vi.fn<() => Promise<void>>(),
  response: vi.fn<(signal: AbortSignal) => Promise<{ data: string | null; error: Error | null }>>(),
  rpc: vi.fn<(name: string, args: Record<string, string>) => unknown>(),
}));
let view: Rendered | undefined;

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ deliveryId }),
  Redirect: ({ href }: { href: string | { pathname: string; params: { id: string } } }) =>
    <div>{typeof href === 'string' ? href : href.pathname.replace('[id]', href.params.id)}</div>,
}));
vi.mock('../components/ui', () => ({
  Screen: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
  StateMessage: ({ title, body }: { title: string; body: string }) => <><h1>{title}</h1><p>{body}</p></>,
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    dashboard: { member: { chapterID: 'selected-chapter' } },
    memberLanguage: ports.language,
    mode: 'authenticated',
    organizationID: 'organization-a',
    session: { user: { id: ports.user } },
  }),
}));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({
    rpc: (name: string, args: Record<string, string>) => {
      ports.rpc(name, args);
      return { abortSignal: ports.response };
    },
  }),
}));
vi.mock('../data/liveChannels', () => ({
  liveChannelStore: {
    channel: () => ports.cachedThread ? { id: ports.cachedThread } : null,
    refresh: ports.refresh,
  },
}));

beforeEach(() => {
  ports.user = 'member-a';
  ports.language = 'en';
  ports.cachedThread = threadId;
  ports.refresh.mockReset().mockResolvedValue(undefined);
  ports.response.mockReset();
  ports.rpc.mockClear();
});
afterEach(async () => { await view?.unmount(); view = undefined; });

it('opens the thread returned by the authenticated resolver', async () => {
  ports.response.mockResolvedValue({ data: threadId, error: null });
  view = await render(<NotificationChannelRoute />);
  expect(view.container.textContent).toBe(`/channel/${threadId}`);
  expect(ports.rpc).toHaveBeenCalledWith('resolve_chapter_channel_push', {
    p_delivery_id: deliveryId, p_chapter_id: 'selected-chapter',
  });
  expect(ports.refresh).not.toHaveBeenCalled();
});

it('waits for one fresh channel read before opening a thread missing from the cache', async () => {
  ports.cachedThread = null;
  ports.response.mockResolvedValue({ data: threadId, error: null });
  let finishRefresh: (() => void) | undefined;
  ports.refresh.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));

  view = await render(<NotificationChannelRoute />);
  expect(view.container.querySelector('h1')?.textContent).toBe('Channel is loading');
  expect(ports.refresh).toHaveBeenCalledTimes(1);

  ports.cachedThread = threadId;
  await act(async () => { finishRefresh?.(); });
  expect(view.container.textContent).toBe(`/channel/${threadId}`);
});

it('opens Activity when a fresh read does not contain the exact thread', async () => {
  ports.cachedThread = 'another-thread';
  ports.response.mockResolvedValue({ data: threadId, error: null });
  view = await render(<NotificationChannelRoute />);
  expect(view.container.textContent).toBe('/notifications');
  expect(ports.refresh).toHaveBeenCalledTimes(1);
});

it('shows Spanish loading text and opens Activity when the channel is unavailable', async () => {
  ports.language = 'es';
  let finishRead: (() => void) | undefined;
  ports.response.mockImplementationOnce(() => new Promise((resolve) => {
    finishRead = () => resolve({ data: null, error: null });
  }));
  view = await render(<NotificationChannelRoute />);
  expect(view.container.querySelector('h1')?.textContent).toBe('El canal se está cargando');
  await act(async () => { finishRead?.(); });
  expect(view.container.textContent).toBe('/notifications');
});

it('discards a late response after the signed-in account changes', async () => {
  let finishOldRead: ((value: { data: string; error: null }) => void) | undefined;
  ports.response.mockImplementationOnce(() => new Promise((resolve) => { finishOldRead = resolve; }));
  ports.response.mockResolvedValue({ data: null, error: null });
  view = await render(<NotificationChannelRoute />);
  const oldSignal = ports.response.mock.calls[0]?.[0];
  ports.user = 'member-b';
  await view.rerender(<NotificationChannelRoute />);
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { finishOldRead?.({ data: threadId, error: null }); });
  expect(view.container.textContent).toBe('/notifications');
});

it('discards a late channel refresh after the signed-in account changes', async () => {
  ports.cachedThread = null;
  ports.response.mockResolvedValueOnce({ data: threadId, error: null });
  ports.response.mockResolvedValue({ data: null, error: null });
  let finishRefresh: (() => void) | undefined;
  ports.refresh.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));

  view = await render(<NotificationChannelRoute />);
  expect(ports.refresh).toHaveBeenCalledTimes(1);
  ports.user = 'member-b';
  await view.rerender(<NotificationChannelRoute />);

  ports.cachedThread = threadId;
  await act(async () => { finishRefresh?.(); });
  expect(view.container.textContent).toBe('/notifications');
});
