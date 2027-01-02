// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #15959: Try again inside the same open sheet, with the real reading service
// behind it. Only the server's answers are stand-ins. The Pixel lab could not
// change the server's answer while the sheet was open.
const server = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', refusals: [] as { code: string; message: string }[], calls: [] as string[], entries: [] as unknown[] }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/Text', async () => ({ Text: (await import('../../testing/reactNativeStandIn')).Text }));
vi.mock('../../components/BottomSheet', () => ({ BottomSheet: ({ children }: { children: ReactNode }) => h('div', { role: 'dialog' }, children) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'steward-1' } }, memberLanguage: server.language }) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#990000', foreground: '#111111', mutedForeground: '#555555' }) }));
vi.mock('../../services/supabase', () => {
  const form = { id: 'form-1', user_id: 'member-1', template_key: 'service_request', template_version: 2, status: 'submitted', step: 0, answers: { summary: 'My locker does not close.' }, updated_at: '2026-12-24T12:15:00Z' };
  const template = { key: 'service_request', version: 2, label_en: 'Service request', label_es: 'Solicitud', active: true, available_to_start: true, organization_id: null, is_platform_seed: true,
    field_schema: { steps: [{ title: { en: 'What happened', es: 'Qué pasó' }, fields: [{ key: 'summary', type: 'text', label: { en: 'Summary', es: 'Resumen' } }] }] } };
  const client = {
    auth: { getSession: async () => ({ data: { session: { access_token: 'token-steward-1', user: { id: 'steward-1' } } } }) },
    rpc: async (name: string, args: unknown) => {
      server.calls.push(name);
      const error = name === 'record_member_file_opening' ? server.refusals.shift() : undefined;
      if (error) return { data: null, error };
      if (name === 'record_member_file_opening') server.entries.push(args);
      return { data: { ok: true, recorded: true }, error: null };
    },
    from: (table: string) => {
      let columns = '';
      const answer = () => {
        if (table !== 'member_forms') return { data: [template], error: null };
        if (columns.includes('answers')) server.calls.push('answers');
        return { data: [form], error: null };
      };
      const query: Record<string, unknown> = {};
      for (const method of ['eq', 'neq', 'in', 'is', 'order', 'or']) query[method] = () => query;
      query.select = (value: string) => { columns = value; return query; };
      query.limit = async () => answer();
      query.range = async () => answer();
      query.maybeSingle = async () => { const { data } = answer(); return { data: data[0], error: null }; };
      return query;
    },
  };
  return { getSupabaseClient: () => client, createCapturedSessionRpcClient: () => client };
});

import { nativeUiText } from '../../lib/nativeUiCopy';
import { getExposed, press, render, type Rendered } from '../../testing/reactNativeStandIn';
import { ConversationFormReader } from './ConversationFormReader';

let screen: Rendered | null = null;
beforeEach(() => { server.calls.length = 0; server.entries.length = 0; });
afterEach(async () => { await screen?.unmount(); screen = null; });
const shows = (text: string) => vi.waitFor(async () => { await act(async () => { await Promise.resolve(); }); expect(screen?.container.textContent).toContain(text); });

describe.each(['en', 'es'] as const)('a form in a message, tried again in the same open sheet (%s)', (language: 'en' | 'es') => {
  it('shows the answer once the entry is written, with one entry', async () => {
    server.language = language;
    const t = nativeUiText(language);
    const UNRECORDED = t('This form did not open, because the opening could not be written to the worker’s access history. Try again.');
    server.refusals = [{ code: '58030', message: 'no entry' }];
    screen = await render(h(ConversationFormReader, { formID: 'form-1', onClose: () => { throw new Error('the sheet stays open'); } }));
    const sheet = screen.container.querySelector('[role="dialog"]');
    await shows(UNRECORDED);
    expect(screen.container.textContent).not.toContain('My locker does not close.');
    expect(server.calls).not.toContain('answers');
    expect(server.entries).toEqual([]);

    await press(getExposed(screen.container, t('Retry')));
    await shows('My locker does not close.');
    expect(screen.container.querySelector('[role="dialog"]')).toBe(sheet);
    expect(screen.container.textContent).not.toContain(UNRECORDED);
    expect(server.entries).toEqual([{ p_kind: 'form', p_id: 'form-1' }]);
    expect(server.calls.filter((name) => name === 'record_member_file_opening')).toHaveLength(2);
    expect(server.calls.lastIndexOf('record_member_file_opening')).toBeLessThan(server.calls.indexOf('answers'));
  });
});
