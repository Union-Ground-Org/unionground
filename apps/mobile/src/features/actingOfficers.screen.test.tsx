// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { ActingOfficers } from './ActingOfficers';

const port = vi.hoisted(() => ({ rpc: vi.fn(), alert: vi.fn(), language: 'en' }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn'), Alert: { alert: port.alert } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ appearance: 'light' }) }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/DateField', () => ({
  DateField: ({ label, onChange, value }: { label: string; value: string; onChange: (value: string) => void; fallback: ReactNode }) =>
    h('button', { onClick: () => onChange('2026-12-22') }, label + ' ' + value),
}));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language }) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ userId: 'admin' }) }));
vi.mock('../services/businessWriters', () => ({ businessRpc: port.rpc }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: { user: { id: 'admin' }, access_token: 'fixture' }, organizationID: 'here',
  dashboard: { member: { id: 'admin', chapterID: 'north' } }, chapterMemberships: [{ chapterID: 'north', selected: true }],
  chapterRoles: ['admin'], organizationRoles: [], authorizedRoles: ['admin'],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
}) }));

let page: Rendered;
afterEach(async () => { await page?.unmount(); vi.resetAllMocks(); });
const officer = { id: 'one', name: 'Taylor', role: 'coordinator', scope: 'West', zone: 'America/Chicago', version: 'v1', today: '2026-12-21' };
const term = { id: 'saved', name: 'Alex', role: officer.role, active: true, from: '2026-12-22', through: '2026-12-22', zone: officer.zone };
const base = { chapterId: 'north', officers: [officer], terms: [] };
const click = (label: RegExp) => press(getExposed(page.container, label));
const approve = () => act(async () => {
  const buttons: { onPress: () => void }[] = port.alert.mock.lastCall?.[2];
  buttons[1]!.onPress();
});

for (const platform of ['ios', 'android'] as const) {
  it.each(['en', 'es'])(platform + ' retries the officer list without submitting a one-on-one (%s)', async lang => {
    setPlatform(platform);
    port.language = lang;
    const es = lang === 'es';
    const retry = es ? /^Reintentar$/ : /^Retry$/;
    port.rpc.mockResolvedValueOnce(base).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce({ code: 'PGRST202' }).mockRejectedValueOnce({ code: '42883' })
      .mockResolvedValueOnce({ ...base, terms: [term] });
    page = await render(h(ActingOfficers, { chapterId: 'north', manage: true, member: { userID: 'two', fullName: 'Alex' } }));
    await click(/Taylor.*West/);
    await click(es ? /^Primer día/ : /^First day/);
    await click(es ? /^Último día/ : /^Last day/);
    await click(es ? /^Actualizar cargos/ : /^Refresh officers/);
    expect(page.container.textContent).toContain(es ? 'conexión' : 'connection');
    await click(retry);
    for (const code of ['PGRST202', '42883']) {
      expect(page.container.textContent, code).toContain(es ? 'Esta función no está disponible temporalmente. Vuelve a intentarlo más tarde.' : 'This feature is temporarily unavailable. Try again later.');
      expect(page.container.textContent).not.toMatch(/connection|conexión|PGRST202|42883/);
      expect(page.container.textContent).not.toContain('Taylor');
      await click(retry);
    }
    expect(page.container.textContent).not.toMatch(/temporar|temporal|connection|conexión/);
    expect(getExposed(page.container, /^(Primer día|First day).*2026-12-22/)).toBeTruthy();
    expect(getExposed(page.container, /^(Último día|Last day).*2026-12-22/)).toBeTruthy();
    expect(page.container.textContent).toContain('Alex');
    expect(port.alert).not.toHaveBeenCalled();
    expect(port.rpc.mock.calls.map(call => call.slice(1))).toEqual(Array(5).fill([
      'list_acting_officers', { p_chapter_id: 'north', p_manage: true },
    ]));
  });

  it.each(['PGRST202', '42883'])(platform + ' shows no card while the database has no acting officers yet (%s)', async code => {
    setPlatform(platform);
    port.language = 'en';
    for (const manage of [true, false]) {
      port.rpc.mockReset().mockRejectedValue({ code });
      page = await render(h(ActingOfficers, { chapterId: 'north', manage, member: { userID: 'two', fullName: 'Alex' } }));
      expect(port.rpc).toHaveBeenCalledOnce();
      expect(page.container.textContent).toBe('');
      expect(page.container.querySelector('button')).toBeNull();
      await page.unmount();
    }
  });

  it(platform + ' keeps a refused one-on-one and confirms the same scope on retry', async () => {
    setPlatform(platform);
    port.language = 'en';
    port.rpc.mockResolvedValueOnce(base).mockRejectedValueOnce({ hint: 'overlap' })
      .mockResolvedValueOnce({ id: term.id }).mockResolvedValueOnce({ ...base, terms: [term] });
    page = await render(h(ActingOfficers, { chapterId: 'north', manage: true, member: { userID: 'two', fullName: 'Alex' } }));
    // The officer's clock is named by its place, never "America/Chicago".
    expect(page.container.textContent).toContain('Taylor · Campaign lead · West · Chicago — Central Time');
    expect(page.container.textContent).not.toContain('America/');
    await click(/Taylor.*West/);
    await click(/^First day/);
    await click(/^Last day/);
    await click(/^Name acting/);
    await approve();
    const refused = page.container.textContent ?? '';
    expect(refused).toContain('overlap');
    // Under the button that was pressed, not above the list of officers.
    expect(refused.indexOf('overlap')).toBeGreaterThan(refused.lastIndexOf('Retry'));
    await click(/^Retry/);
    await approve();
    expect(port.rpc.mock.calls[2]).toEqual(port.rpc.mock.calls[1]);
    expect(port.rpc.mock.calls[1]?.[2]).toMatchObject({ p_user_id: 'two', p_version: 'v1', p_role: 'coordinator', p_through: term.through });
    expect(page.container.textContent).toContain('Alex');
    const saved = page.container.textContent ?? '';
    expect(saved.indexOf('Coverage updated.')).toBeGreaterThan(saved.indexOf('Taylor · Campaign lead'));
    port.rpc.mockResolvedValueOnce({ id: term.id }).mockResolvedValueOnce(base);
    await click(/^End coverage/);
    await approve();
    const ended = page.container.textContent ?? '';
    expect(ended.indexOf('Coverage updated.')).toBeGreaterThan(-1);
    expect(ended.indexOf('Coverage updated.')).toBeLessThan(ended.indexOf('Choose an officer to cover'));
  });
  it(platform + ' shows the active officer without offering any changes to a worker', async () => {
    setPlatform(platform);
    port.language = 'es';
    port.rpc.mockRejectedValueOnce({ code: '42501' }).mockRejectedValueOnce({ code: '57014' })
      .mockResolvedValueOnce({ chapterId: 'north', officers: [], terms: [term] });
    page = await render(h(ActingOfficers, { chapterId: 'north' }));
    expect(page.container.textContent).toContain('Revisa tu acceso a la campaña');
    await click(/^Reintentar$/);
    expect(page.container.textContent).toContain('Revisa tu conexión');
    await click(/^Reintentar$/);
    expect(port.rpc.mock.calls.map(call => call.slice(1))).toEqual(Array(3).fill([
      'list_acting_officers', { p_chapter_id: 'north', p_manage: false },
    ]));
    expect(page.container.textContent).toContain('Líder de campaña');
    expect(page.container.textContent).toContain('Alex');
    expect(page.container.querySelector('button')).toBeNull();
  });
}
