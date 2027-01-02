// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { StewardAwayCard } from './StewardAwayCard';

type CoverageReply = { data: string | { periods: object[]; dates?: string[]; candidates?: object[] } }
  | { data: null; error: { code: string }; status: number };
let language: 'en' | 'es' = 'es';
const rpc = vi.hoisted(() => vi.fn<(name: string, params: Record<string, unknown>) => Promise<CoverageReply>>());
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: nativeUiText(language), locale: language + '-US' }) }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/Chicago', formatMoment: () => '12:00 CT' }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ client: async () => ({ rpc }) }) }));

const platforms: Array<'ios' | 'android'> = ['ios', 'android'];
const languages: Array<'en' | 'es'> = ['en', 'es'];
const screens = platforms.flatMap(platform => languages.map(lang => ({ platform, lang })));

it.each(screens)(
  'refreshes an initially empty worker card, retries, and clears ended coverage on $platform ($lang)',
  async ({ platform, lang }) => {
    setPlatform(platform);
    language = lang;
    vi.useFakeTimers();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const empty = { data: { periods: [] } };
    const active = async (seconds: number) => ({ data: { periods: [{
      cover: 'Jordan', steward: 'Sam', end: new Date(Date.now() + seconds * 1000).toISOString(),
    }] } });
    rpc.mockReset().mockResolvedValue(empty).mockResolvedValueOnce(empty)
      .mockImplementationOnce(() => active(600)).mockResolvedValueOnce(empty)
      .mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(() => active(10));
    const screen = await render(h(StewardAwayCard, { chapter: 'north' }));
    try {
      expect(screen.container.textContent).toBe('');
      await tick(60_000);
      expect(screen.container.textContent).toContain(lang === 'es' ? 'Jordan cubre a Sam' : 'Jordan is covering for Sam');
      await tick(60_000); // Cancelled early.
      expect(screen.container.textContent).toBe('');
      await tick(60_000);
      expect(screen.container.textContent).toContain(lang === 'es' ? 'No se pudo cargar la cobertura' : 'Coverage did not load');
      await press(getExposed(screen.container, lang === 'es' ? 'Reintentar' : 'Retry'));
      expect(screen.container.textContent).toContain('Jordan');
      await tick(10_100); // The known return precedes the next periodic check.
      expect(screen.container.textContent).toBe('');
      expect(rpc).toHaveBeenCalledTimes(6);
      for (const call of rpc.mock.calls) expect(call).toEqual(['get_steward_away', { p_chapter: 'north', p_staff: false }]);
    } finally {
      await screen.unmount();
      vi.useRealTimers();
      language = 'es';
    }
  },
);

it.each(screens)(
  'retries coverage without submitting the draft on $platform ($lang)', async ({ platform, lang }) => {
    setPlatform(platform);
    language = lang;
    const es = lang === 'es';
    const desk = { data: { periods: [], dates: [], candidates: [{ id: 'b', name: 'Jordan' }] } };
    rpc.mockReset().mockResolvedValueOnce(desk)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' }, status: 500 })
      .mockResolvedValueOnce({ data: null, error: { code: '42883' }, status: 500 }).mockResolvedValueOnce(desk);
    const screen = await render(h(StewardAwayCard, { chapter: 'north', staff: true }));
    const tap = (name: string) => press(getExposed(screen.container, name));
    const retry = es ? 'Reintentar' : 'Retry';
    try {
      await tap('Jordan');
      const fields: [string | RegExp, string][] = [[es ? 'Desde' : 'Away from', '2030-03-09 12:00'], [es ? 'Regreso' : 'Return at', '2030-03-11 12:00'],
        [es ? /^Nota opcional/ : /^Optional note/, 'Call first']];
      for (const [label, value] of fields) await type(getExposed(screen.container, label), value);
      await tap(es ? 'Actualizar cobertura' : 'Refresh coverage');
      expect(screen.container.textContent).toContain(es ? 'conexión' : 'connection');
      await tap(retry);
      for (const code of ['PGRST202', '42883']) {
        expect(screen.container.textContent, code).toContain(es ? 'Esta función no está disponible temporalmente. Vuelve a intentarlo más tarde.' : 'This feature is temporarily unavailable. Try again later.');
        expect(screen.container.textContent).not.toMatch(/connection|conexión|PGRST202|42883/);
        expect(screen.container.textContent).not.toContain('Jordan');
        await tap(retry);
      }
      expect(screen.container.textContent).not.toMatch(/temporar|temporal|connection|conexión/);
      for (const [label, value] of fields) expect((getExposed(screen.container, label) as HTMLInputElement).value).toBe(value);
      expect(rpc.mock.calls).toEqual(Array(5).fill(['get_steward_away', { p_chapter: 'north', p_staff: true }]));
    } finally {
      await screen.unmount();
      language = 'es';
    }
  },
);

it.each(platforms)('shows no card while the database has no coverage yet, and says when a first read fails on %s', async platform => {
  setPlatform(platform);
  for (const staff of [true, false]) {
    for (const code of ['PGRST202', '42883', '57014']) {
      rpc.mockReset().mockResolvedValue({ data: null, error: { code }, status: 404 });
      const screen = await render(h(StewardAwayCard, { chapter: 'north', staff }));
      try {
        expect(rpc).toHaveBeenCalledOnce();
        if (code === '57014') {
          expect(screen.container.textContent).toContain('No se pudo cargar la cobertura');
          expect(getExposed(screen.container, 'Reintentar')).toBeTruthy();
        } else expect(screen.container.textContent, code).toBe('');
      } finally {
        await screen.unmount();
      }
    }
  }
});

it.each(platforms)('can cancel unavailable coverage without a replacement candidate on %s', async platform => {
  setPlatform(platform);
  const row = { id: 'held', mine: platform === 'ios', status: 'unavailable', active: false, start: '2030-01-01T09:00:00Z', end: '2030-01-02T09:00:00Z' };
  const empty = { periods: [], dates: [], candidates: [] };
  rpc.mockReset().mockResolvedValueOnce({ data: { ...empty, periods: [row] } })
    .mockResolvedValueOnce({ data: 'cancelled' }).mockResolvedValue({ data: empty });
  const screen = await render(h(StewardAwayCard, { chapter: 'north', staff: true }));
  try {
    expect(screen.container.textContent).toContain('Cobertura no disponible');
    expect(screen.container.textContent).not.toContain('Aceptar cobertura');
    await press(getExposed(screen.container, 'Cancelar cobertura'));
    expect(rpc).toHaveBeenCalledWith('save_steward_away', { p_chapter: 'north', p_action: 'cancel', p_id: 'held' });
    expect(screen.container.textContent).not.toContain('Cobertura no disponible');
  } finally {
    await screen.unmount();
  }
});

it.each(platforms)('lets the invited committee member accept on %s and omits issue links', async platform => {
  setPlatform(platform);
  const invitation = { id: 'invitation', mine: false, steward: 'Sam', cover: 'Jordan', status: 'pending', note: 'Call first' };
  const data = { periods: [invitation], dates: [], candidates: [] };
  rpc.mockReset().mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: 'invitation' })
    .mockResolvedValue({ data: { ...data, periods: [{ ...invitation, status: 'accepted', active: true }], dates: ['2030-05-07'] } });
  const screen = await render(h(StewardAwayCard, { chapter: 'north', staff: true }));
  try {
    expect(screen.container.textContent).toContain('Call first');
    await press(getExposed(screen.container, 'Aceptar cobertura'));
    expect(rpc).toHaveBeenCalledWith('save_steward_away', { p_chapter: 'north', p_action: 'accept', p_id: 'invitation' });
    expect(screen.container.textContent).toContain('Cobertura activa');
    expect(screen.container.textContent).toContain('2030');
    expect(screen.container.querySelector('[role="link"]')).toBeNull();
  } finally {
    await screen.unmount();
  }
});
