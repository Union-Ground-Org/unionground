// @vitest-environment jsdom
// Record 17130, as an iPhone 16e and an iPhone 15 Plus showed it (January 1, 2027):
// a new task is sent from My work, the person goes to Home, and the server's no
// comes after 146 seconds. The phone has stopped waiting at 90. The task must not
// go without a word: neither on a second form that stands open by then, nor on
// one opened only afterwards. Everything below the form is the app's own: the
// services, the Supabase client and the limit on its requests.
import { createClient } from '@supabase/supabase-js';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts, harnessApp, signIn } from '../testing/retainedDraftHarness';
import { nativeUiText } from '../lib/nativeUiCopy';
import { createFailClosedAuthFetch, REST_REQUEST_BOUND_MS } from '../services/authFetch';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, add: null as null | (() => void), focused: true, client: null as unknown }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./BottomSheet', () => ({ BottomSheet: ({ open, children, footer, onClose }: { open: boolean; children: ReactNode; footer: ReactNode; onClose: () => void }) =>
  (open ? h('section', { role: 'dialog' }, children, footer, h('button', { onClick: onClose }, 'Close sheet')) : null) }));
vi.mock('./DateField', () => ({ DateField: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../services/supabase', async () => {
  const { stubSessionWriter } = await import('../testing/stubSessionWriter');
  return { captureSessionWriter: () => stubSessionWriter(() => port.client, 'officer-a') };
});
vi.mock('../lib/tabBarAction', () => ({ barCarriesPageAction: () => true }));
vi.mock('../lib/plusChooser', () => ({ usePlusChoiceHandler: (_key: string, handler: (() => void) | null) => { port.add = handler; } }));

import { TaskQuickAdd } from './TaskQuickAddSheet';

const SERVER = 'https://server.test';
const REFUSED_AFTER_MS = 146_000;
let creates = 0;
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// The server: it knows a place and a person, holds the create, refuses it late, and stores nothing.
const server: typeof fetch = async (input) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/rpc/create_chapter_task')) {
    creates += 1;
    await new Promise((resolve) => { setTimeout(resolve, REFUSED_AFTER_MS); });
    return answer({ code: '42501', message: 'not allowed', details: null, hint: null }, 403);
  }
  if (url.includes('/rpc/list_chapter_task_assignees')) return answer([{ user_id: 'rosa', full_name: 'Rosa Lima' }]);
  if (url.includes('/chapter_workstreams')) return answer([{ id: 'general', name: 'General' }]);
  return answer([]);
};

let screen: Rendered | null = null;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const myWork = (requested = false) => h(TaskQuickAdd, { onCreated: () => undefined, namesUnanswered: true, requested, onRequested: () => undefined });
const words = () => screen!.container.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  creates = 0; port.focused = true; port.add = null;
  port.client = createClient(SERVER, 'key', { global: { fetch: createFailClosedAuthFetch(SERVER, server) }, accessToken: async () => 'made-up' });
  signIn();
});
afterEach(async () => { await screen?.unmount(); screen = null; clearHeldDrafts(); vi.useRealTimers(); setPlatform('ios'); });

describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('a new task refused after 146 seconds, its form left for Home (%s, %s)', (language, os) => {
  const t = nativeUiText(language);
  const named = t('We couldn’t confirm that the task “{title}” was created.', { title: 'Fold the chairs' });
  const asked = t('We couldn’t confirm that this task was created. Retry looks for it first and creates it only if it is not there.');
  const title = () => getExposed(screen!.container, t('New task title')) as HTMLTextAreaElement;
  const open = async () => { await act(async () => { port.add!(); }); await wait(0); };
  const goHome = async () => { port.focused = false; await screen!.rerender(myWork()); };
  // + Task on Home goes to My work and opens the form there.
  const addFromHome = async () => { port.focused = true; await screen!.rerender(myWork(true)); await wait(0); await screen!.rerender(myWork()); };
  const sendAndGoHome = async () => {
    screen = await render(myWork());
    await open();
    await type(title(), 'Fold the chairs');
    await press(getExposed(screen.container, t('Create task')));
    await wait(2_000);
    await press(getExposed(screen.container, 'Close sheet'));
    await goHome();
  };
  beforeEach(() => { setPlatform(os); port.app = { ...harnessApp(), memberLanguage: language }; });

  it('comes back with the warning on a second form that is already open', async () => {
    await sendAndGoHome();
    await wait(33_000);
    await addFromHome();
    expect(title().value).toBe('');
    expect(words()).toContain(t('The task “{title}” is still being sent.', { title: 'Fold the chairs' }));
    await wait(REST_REQUEST_BOUND_MS - 35_000);
    const standing = () => { expect([title().value, title().disabled]).toEqual(['Fold the chairs', true]); expect(words()).toContain(asked); };
    standing();
    await wait(REFUSED_AFTER_MS);
    standing();
    expect(creates).toBe(1);
    await press(getExposed(screen!.container, 'Close sheet'));
    expect(words()).toContain(named);
  });

  it('is named on a second form on which Rosa was chosen meanwhile, and both stay', async () => {
    await sendAndGoHome();
    await wait(33_000);
    await addFromHome();
    await press(getExposed(screen!.container, `${t('Assignee')}: ${t('Unassigned')}`));
    await press(getExposed(screen!.container, 'Rosa Lima'));
    await wait(REFUSED_AFTER_MS);
    expect(words()).toContain(named);
    expect(exposedNames(screen!.container)).toContain(`${t('Assignee')}: Rosa Lima`);
    await press(getExposed(screen!.container, t('Check this task')));
    expect(title().value).toBe('Fold the chairs');
    expect(words()).toContain(asked);
    expect(creates).toBe(1);
  });

  it('is there on a form opened only after the refusal, and My work names it', async () => {
    await sendAndGoHome();
    await wait(REFUSED_AFTER_MS + 30_000);
    await addFromHome();
    expect([title().value, title().disabled]).toEqual(['Fold the chairs', true]);
    expect(words()).toContain(asked);
    await press(getExposed(screen!.container, 'Close sheet'));
    expect(words()).toContain(named);
    expect(creates).toBe(1);
  });
});
