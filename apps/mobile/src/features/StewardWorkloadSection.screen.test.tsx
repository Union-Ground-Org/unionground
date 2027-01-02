// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import type { StewardWorkload } from '../lib/stewardWorkload';
import { press, render, type Rendered } from '../testing/reactNativeStandIn';
import { StewardWorkloadSection } from './StewardWorkloadSection';

// Record #14665, area 1: the Steward desk's Workload intelligence section shows
// what the website's panel shows, a plain reason when the trends are withheld,
// and a retry when the read fails.
const port = vi.hoisted(() => ({ language: 'en' as NativeLanguage, load: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, t: nativeUiText(port.language) }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#a11' }) }));
vi.mock('../services/stewardWorkload', () => ({ loadStewardWorkload: port.load }));

const ready: StewardWorkload = {
  available: true, reason: 'read_error', eligibleWeeks: 6,
  trends: [
    { key: 'pending', name: 'Pending', latest: 3.5, forecast: 4, slope: 0.25 },
    { key: 'priority', name: 'Priority', latest: 2, forecast: 1, slope: -1 },
    { key: 'todos', name: 'To-dos', latest: 1200, forecast: 1200, slope: 0 },
  ],
  stewards: [{ key: 'a', name: 'Jasmine Coleman', active: 9, dueSoon: 2, overdue: 1 }],
  suggestions: [{ key: 'a-b', fromName: 'Jasmine Coleman', toName: 'Emeka Nwosu', count: 3 }],
  period: {},
};

let page: Rendered | undefined;
const text = () => page!.container.textContent ?? '';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => { port.load.mockReset(); port.language = 'en'; });
afterEach(async () => { await page?.unmount(); page = undefined; });

describe('Committee desk Workload intelligence on the phone', () => {
  it('shows the campaign trends, the forecast and Assignment review', async () => {
    port.load.mockResolvedValue(ready);
    page = await render(h(StewardWorkloadSection, { scopeKey: 'scope-a' }));
    await settle();
    expect(text()).toContain('Campaign workload trends');
    expect(text()).toContain('6 weeks of data');
    expect(text()).toContain('3.5 → 4');
    expect(text()).toContain('1,200 → 1,200');
    expect(text()).toContain('Rising 0.25 per week');
    expect(text()).toContain('Falling 1 per week');
    expect(text()).toContain('Steady');
    expect(text()).toContain('Assignment review');
    expect(text()).toContain('Jasmine Coleman: 9 active · 2 due soon · 1 overdue');
    expect(text()).toContain('Review 3 assignments from Jasmine Coleman with Emeka Nwosu.');
    expect(port.load).toHaveBeenCalledWith('en', expect.any(AbortSignal));
  });

  it('says so when there is nothing to rebalance, in Spanish too', async () => {
    port.language = 'es';
    port.load.mockResolvedValue({ ...ready, stewards: [], suggestions: [], eligibleWeeks: 1 });
    page = await render(h(StewardWorkloadSection, { scopeKey: 'scope-a' }));
    await settle();
    expect(text()).toContain('1 semana de datos');
    expect(text()).toContain('Revisión de asignaciones');
    expect(text()).toContain('No hay un desequilibrio material en conteos de asuntos para revisar.');
  });

  it('names why the trends are withheld, without Assignment review', async () => {
    port.load.mockResolvedValue({ ...ready, available: false, reason: 'anonymity_floor', trends: [], stewards: [], suggestions: [] });
    page = await render(h(StewardWorkloadSection, { scopeKey: 'scope-a' }));
    await settle();
    expect(text()).toContain('Trend data appears after at least 25 campaign workers log in the same week.');
    expect(text()).not.toContain('Assignment review');
  });

  it('keeps the adjusted-period band on a history_unavailable reply and says the history line once (#14818)', async () => {
    const adjusted = { comparable: false, submittersBand: '25-49', timeZone: 'America/New_York', startsAt: '2026-11-02T13:00:00Z', endsAt: '2026-11-09T13:00:00Z' };
    port.load.mockResolvedValue({ ...ready, available: false, reason: 'history_unavailable', trends: [], stewards: [], suggestions: [],
      period: { available: false, reason: 'history_unavailable', adjusted } });
    page = await render(h(StewardWorkloadSection, { scopeKey: 'scope-a' }));
    await settle();
    expect(text()).toContain('Adjusted period:');
    expect(text()).toContain('25-49 contributors');
    const history = 'Report history is unavailable while a new reporting period is established.';
    expect(text().split(history)).toHaveLength(2);
  });

  it('shows a failed read with a retry that loads again', async () => {
    port.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ready);
    page = await render(h(StewardWorkloadSection, { scopeKey: 'scope-a' }));
    await settle();
    expect(text()).toContain('Workload intelligence could not be loaded right now.');
    await press(page.container.querySelector<HTMLElement>('[aria-label="Try again"]')!);
    await settle();
    expect(port.load).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Campaign workload trends');
  });
});
