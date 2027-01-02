// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

// #14123: the SAMPLE demo (a shared demo visit) still reads the cards in its
// conversations, as it reads its messages, but writes nothing to the server,
// so it offers no Share and no +. A signed-out screen has no calls at all.
const app = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app.value }));
vi.mock('../../services/supabase', () => ({ captureSessionWriter: () => ({ client: async () => ({ rpc: async () => ({ data: null, error: null }) }) }) }));

import { useConversationItemsApi } from './useConversationItemsApi';

type Result = ReturnType<typeof useConversationItemsApi>;
async function read(value: Record<string, unknown>): Promise<Result> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  app.value = value;
  const seen: Result[] = [];
  function Probe() { seen.push(useConversationItemsApi()); return null; }
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(createElement(Probe)); });
  await act(async () => { root.unmount(); });
  const last = seen.at(-1);
  if (!last) throw new Error('nothing rendered');
  return last;
}

const signedIn = { mode: 'authenticated', session: { user: { id: 'person-a' } }, organizationID: 'org', dashboard: { member: { chapterID: 'ch' } }, authorizedRoles: ['steward'], chapterRoles: ['steward'], organizationRoles: [], sampleHat: null, chosenStaffRole: null, sharedDemoVisit: null };

describe('the named-item calls a screen gets', () => {
  it('read and share for a signed-in person', async () => {
    const result = await read(signedIn);
    expect(result.api).not.toBeNull();
    expect(result.canShare).toBe(true);
    expect(result.hat).toBe('steward');
  });

  it('still read, but never share, in a shared demo visit', async () => {
    const result = await read({ ...signedIn, sampleHat: 'member', sharedDemoVisit: { key: 'visit' } });
    expect(result.api).not.toBeNull();
    expect(result.canShare).toBe(false);
    expect(result.hat).toBe('member');
  });

  it('do nothing signed out', async () => {
    const result = await read({ ...signedIn, mode: 'signedOut', session: null });
    expect(result.api).toBeNull();
    expect(result.canShare).toBe(false);
  });
});
