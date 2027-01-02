// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { MemberConversation } from '../models/member';
import type { MessagesTile } from '../lib/messagesHomeTiles';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown> }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: 'en', locale: 'en-US' }) }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  subscribe: () => () => {}, getVersion: () => 0, channels: () => [], status: () => 'ready',
}) }));
import { useCatchUpTile } from './useCatchUpTile';

const row = (index: number): MemberConversation => ({ id: String(index), title: 'Committee', initials: 'TS', createdAt: '', updatedAt: '', unreadCount: 1, latestMessage: 'Note' });
it('uses the exact total once, even when the recent window adds rows beyond the bounded unread page', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const unread = Array.from({ length: 1000 }, (_, index) => row(index));
  port.app = { mode: 'authenticated', dashboard: { conversations: [...unread, row(1001), row(1002)] },
    unreadDirect: { status: 'ready', rows: unread, total: 1050, complete: false } };
  let tile: MessagesTile | null = null;
  function Harness() { tile = useCatchUpTile(); return h('p', null, tile?.count); }
  const container = document.createElement('div'); const root = createRoot(container);
  try {
    await act(async () => root.render(h(Harness)));
    expect(container.textContent).toBe('1050');
    port.app.unreadDirect = { status: 'failed', rows: [], total: 0, complete: true };
    await act(async () => root.render(h(Harness)));
    expect(container.textContent).toBe('failed');
    port.app.storeDemo = true;
    port.app.unreadDirect = { status: 'ready', rows: [], total: 0, complete: true };
    await act(async () => root.render(h(Harness)));
    expect(container.textContent).toBe('1002');
  } finally { act(() => root.unmount()); }
});
