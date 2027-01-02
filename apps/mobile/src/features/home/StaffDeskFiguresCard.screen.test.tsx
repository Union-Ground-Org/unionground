// @vitest-environment jsdom
// #14120: the Coordinator, Advisor and Admin staff Home's period figures: the figures with
// their change lines,
// the Week, Month, Year switch on the card, the trends one figure at a time
// with a table one tap away, and a Coordinator figure opening what it counts.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deskTrendsFromPayload, type DeskUnit, type TrendRole } from '../../lib/staffDeskTrends';
import { getExposed, press, render, type Rendered } from '../../testing/reactNativeStandIn';
import { resolveTheme } from '../../theme/tokens';
import type { StaffDeskTrendsState } from './useStaffDeskTrends';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: nav.push }) }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Rect: () => null, Text: () => null }));
vi.mock('../../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) => (open ? h('section', { 'aria-label': title }, children) : null),
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: app.language, dashboard: null, regionalFormats: null }) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
import { StaffDeskFiguresCard, deskTileWidth } from './StaffDeskFiguresCard';

const periods = [{ start: '2026-10-01' }, { start: '2026-11-01' }, { start: '2026-12-01' }];
const count = (history: Array<number | null>, reasons: Array<string | null>, goodWhen: 'up' | 'down' | null = null) => ({ unit: 'count', goodWhen, history, reasons });
const payloads: Partial<Record<TrendRole, unknown>> = {
  coordinator: {
    unit: 'month', timeZone: 'America/New_York', floor: 25, periods,
    figures: {
      openCases: count([30, 31, 35], [null, null, null], 'down'),
      dueThisWeek: count([null, 26, 26], ['small_group', null, null], 'down'),
      inArbitration: count([null, null, null], ['small_group', 'small_group', 'small_group'], 'down'),
      resolved: count([40, 30, 45], [null, null, null], 'up'),
      resolutionRate: { unit: 'percent', goodWhen: 'up', history: [57, 49, 56], reasons: [null, null, null] },
    },
  },
  advisor: {
    unit: 'month', timeZone: 'America/New_York', floor: 25, periods,
    chapterId: 'alder', chapterName: 'Alder Falls', hasOtherChapters: true,
    figures: { membersCovered: count([null, null, 260], ['history_unavailable', 'history_unavailable', null], 'up') },
  },
  admin: {
    unit: 'month', timeZone: 'America/New_York', floor: 25, periods,
    figures: {
      eventsHeld: count([30, 30, 32], [null, null, null], 'up'),
      roleGrants: count([null, null, null], ['history_unavailable', 'history_unavailable', 'history_unavailable']),
    },
  },
};

let view: Rendered | null = null;
const calls = { setUnit: vi.fn(), retry: vi.fn() };
function state(role: TrendRole, status: StaffDeskTrendsState['status'] = 'ready', unit: DeskUnit = 'month'): StaffDeskTrendsState {
  const payload = { ...(payloads[role] as Record<string, unknown>), unit };
  return { unit, setUnit: calls.setUnit, retry: calls.retry, missing: false, status, trends: status === 'ready' ? deskTrendsFromPayload(payload, role) : null };
}
async function show(role: TrendRole, status: StaffDeskTrendsState['status'] = 'ready', unit: DeskUnit = 'month', language: 'en' | 'es' = 'en') {
  app.language = language;
  view = await render(h(StaffDeskFiguresCard, { role, state: state(role, status, unit) }));
}
const named = (name: string) => getExposed(view!.container, name);
const image = () => view!.container.querySelector('[role="image"]')?.getAttribute('aria-label');
const text = () => view!.container.textContent ?? '';
afterEach(async () => { await view?.unmount(); view = null; nav.push.mockClear(); calls.setUnit.mockClear(); calls.retry.mockClear(); });

describe('the Advisor Home restricted count (#14655)', () => {
  it('says how many counted open issues are restricted, counted only, in English and Spanish', async () => {
    const base = payloads.advisor as Record<string, unknown>;
    try {
      base.restrictedOpen = 2;
      await show('advisor');
      expect(text()).toContain('2 of these open issues are restricted, counted only: their details stay with the committee member and campaign lead assigned to them.');
      await view!.unmount();
      await show('advisor', 'ready', 'month', 'es');
      expect(text()).toContain('2 de estos asuntos abiertos están restringidos y solo se cuentan');
      await view!.unmount();
      base.restrictedOpen = 0;
      await show('advisor');
      expect(text()).not.toContain('restricted, counted only');
    } finally {
      delete base.restrictedOpen;
    }
  });
});

// #15813 / #16328: the figures count the chapter named in the answer, and the
// sentence about other chapters shows only in a multi-chapter local.
describe('the one campaign an Advisor of the whole local sees counted on Home', () => {
  const card = async (role: TrendRole, onlyChapter: string | null, language: 'en' | 'es' = 'en', extra: { overrides?: Record<string, unknown> } = {}) => {
    app.language = language;
    const baseState = state(role, 'ready', 'month');
    const customState: StaffDeskTrendsState = extra.overrides
      ? { ...baseState, trends: deskTrendsFromPayload({ ...(payloads[role] as Record<string, unknown>), ...extra.overrides }, role) }
      : baseState;
    view = await render(h(StaffDeskFiguresCard, { role, state: customState, onlyChapter }));
  };
  it('is named, in English and in Spanish', async () => {
    await card('advisor', 'Alder Falls');
    expect(text()).toContain('Workers and issues you can see in Alder Falls. The other campaigns of your organization are not counted.');
    await view!.unmount();
    await card('advisor', 'Alder Falls', 'es');
    expect(text()).toContain('Trabajadores y asuntos que puedes consultar en Alder Falls. Las demás campañas de tu organización no se cuentan.');
  });

  it('omits the other-chapters sentence in a one-chapter local, in English and Spanish (#16328)', async () => {
    await card('advisor', 'Solo Falls', 'en', { overrides: { chapterId: 'solo', chapterName: 'Solo Falls', hasOtherChapters: false } });
    expect(text()).toContain('Workers and issues you can see in Solo Falls.');
    expect(text()).not.toContain('other campaigns of your organization');
    await view!.unmount();
    await card('advisor', 'Solo Falls', 'es', { overrides: { chapterId: 'solo', chapterName: 'Solo Falls', hasOtherChapters: false } });
    expect(text()).toContain('Trabajadores y asuntos que puedes consultar en Solo Falls.');
    expect(text()).not.toContain('demás campañas de tu organización');
  });

  it('shows figures only under the campaign the answer counted when the phone still holds an earlier campaign, in Spanish (#16328)', async () => {
    await card('advisor', 'Alder Falls', 'es', { overrides: { chapterId: 'birch', chapterName: 'Birch Creek', hasOtherChapters: true } });
    expect(text()).toContain('Trabajadores y asuntos que puedes consultar en Birch Creek. Las demás campañas de tu organización no se cuentan.');
    expect(text()).not.toContain('Alder Falls');
  });

  it('names no campaign and adds no exclusion sentence when the answer carries no campaign (#16328)', async () => {
    await card('advisor', 'Alder Falls', 'en', { overrides: { chapterId: null, chapterName: null, hasOtherChapters: null } });
    expect(text()).toContain('Workers and issues you can see in this campaign.');
    expect(text()).not.toContain('Alder Falls');
    expect(text()).not.toContain('other campaigns of your organization');
  });

  // While the answer is still out the card names no chapter and holds no figure.
  const unread: { language: 'en' | 'es'; status: 'loading' | 'failed'; words: string; generic: string }[] = [
    { language: 'en', status: 'loading', words: ', loading', generic: 'Workers and issues you can see in this campaign.' },
    { language: 'es', status: 'loading', words: ', cargando', generic: 'Trabajadores y asuntos que puedes consultar en esta campaña.' },
    { language: 'en', status: 'failed', words: 'Try again', generic: 'Workers and issues you can see in this campaign.' },
    { language: 'es', status: 'failed', words: 'Reintentar', generic: 'Trabajadores y asuntos que puedes consultar en esta campaña.' },
  ];
  for (const { language, status, words, generic } of unread) {
    it(`names no campaign while the campaign is not read (${language}, ${status})`, async () => {
      app.language = language;
      view = await render(h(StaffDeskFiguresCard, { role: 'advisor', state: state('advisor', status), onlyChapter: 'Alder Falls' }));
      expect(text()).toContain(generic);
      expect(text()).not.toContain('Alder Falls');
      expect(text()).not.toContain('260');
      expect(text()).not.toMatch(/other campaigns of your organization|demás campañas de tu organización/u);
      expect(view.container.innerHTML).toContain(words);
    });
  }

  it('adds no exclusion sentence for a campaign Advisor or on another desk', async () => {
    await card('advisor', null);
    expect(text()).toContain('Workers and issues you can see in Alder Falls.');
    expect(text()).not.toContain('other campaigns of your organization');
    await view!.unmount();
    await card('coordinator', 'Alder Falls');
    expect(text()).not.toContain('other campaigns of your organization');
  });
});

describe('the rule behind a hidden count (#15873)', () => {
  const rule = { en: 'Why figures are hidden: one privacy rule', es: 'Por qué hay cifras ocultas: una misma regla de privacidad' };
  it.each<['en' | 'es']>([['en'], ['es']])('names the rule on the campaign lead Home, never how small the count is (%s)', async (language) => {
    await show('coordinator', 'ready', 'month', language);
    expect(text()).toContain(rule[language]);
    expect(text()).not.toMatch(/below 25|menos de 25/u);
  });

  it('says nothing while loading, with no hidden count, or on a desk whose counts are missing from the records', async () => {
    await show('coordinator', 'loading');
    expect(text()).not.toContain(rule.en);
    await view!.unmount();
    const base = payloads.coordinator as { figures: Record<string, unknown> };
    const saved = base.figures;
    try {
      base.figures = { openCases: saved.openCases };
      await show('coordinator');
      expect(text()).not.toContain(rule.en);
      await view!.unmount();
    } finally { base.figures = saved; }
    await show('admin');
    expect(text()).not.toContain(rule.en);
  });
});

describe('the Campaign lead Home figures (#14120)', () => {
  it('shows each figure with its change since the last period, a withheld one as Hidden with its reason', async () => {
    await show('coordinator');
    expect(text()).toContain('These figures include issues from the campaigns covered by your Issue queue, plus issues shared with you.');
    expect(named('Open issues in your queue: 35. Up 4 since last month')).toBeTruthy();
    expect(named('Due this week: 26. No change since last month')).toBeTruthy();
    expect(named('In arbitration: Hidden. Hidden to protect a small group.')).toBeTruthy();
    expect(named('Resolved issues: 45. Up 15 since last month')).toBeTruthy();
    expect(named('Resolution rate: 56%. Up 7 points since last month')).toBeTruthy();
    // Never a zero or a bare dash for a withheld figure.
    expect(text()).not.toMatch(/\b0\b|—/);
  });

  it('opens the screen a figure counts, and how the Resolution rate was worked out in a small sheet', async () => {
    await show('coordinator');
    await press(named('Open issues in your queue: 35. Up 4 since last month'));
    expect(nav.push).toHaveBeenCalledExactlyOnceWith('/feature/coordinator');
    nav.push.mockClear();
    await press(named('Resolution rate: 56%. Up 7 points since last month'));
    expect(nav.push).not.toHaveBeenCalled();
    const sheet = view!.container.querySelector('section[aria-label="Resolution rate"]');
    expect(sheet?.textContent).toContain('This month: 45 resolved out of 80, the issues resolved this month plus those still open at its end');
  });

  it('says History unavailable in the Resolution rate sheet for a period the records cannot prove, and Hidden for a withheld one', async () => {
    const base = payloads.coordinator as { figures: Record<string, unknown> };
    const saved = base.figures;
    try {
      base.figures = { ...saved, openCases: count([30, 31, null], [null, null, 'history_unavailable'], 'down'),
        resolutionRate: { unit: 'percent', goodWhen: 'up', history: [57, 49, null], reasons: [null, null, 'history_unavailable'] } };
      await show('coordinator');
      await press(named('Resolution rate: History unavailable. The records do not go back to this period.'));
      expect(view!.container.querySelector('section[aria-label="Resolution rate"]')?.textContent)
        .toContain('History unavailable. The records do not go back to this period.');
      await view!.unmount();
      base.figures = { ...saved, resolutionRate: { unit: 'percent', goodWhen: 'up', history: [57, 49, null], reasons: [null, null, 'small_group'] } };
      await show('coordinator');
      await press(named('Resolution rate: Hidden. Hidden to protect a small group.'));
      const sheet = view!.container.querySelector('section[aria-label="Resolution rate"]')?.textContent ?? '';
      expect(sheet).toContain('Hidden to protect a small group.');
      expect(sheet).not.toContain('History unavailable');
    } finally {
      base.figures = saved;
    }
  });

  it('switches Week, Month and Year on the card, month first', async () => {
    await show('coordinator');
    await press(named('Month'));
    expect(calls.setUnit).not.toHaveBeenCalled();
    await press(named('Week'));
    expect(calls.setUnit).toHaveBeenCalledExactlyOnceWith('week');
    await press(named('Year'));
    expect(calls.setUnit).toHaveBeenLastCalledWith('year');
  });

  it('names the period each change compares with', async () => {
    await show('coordinator', 'ready', 'week');
    expect(named('Open issues in your queue: 35. Up 4 since last week')).toBeTruthy();
  });

  it('draws one figure at a time, with the same values as a table one tap away', async () => {
    await show('coordinator');
    expect(image()).toBe('Open issues in your queue. Oct: 30. Nov: 31. Dec: 35');
    expect(text()).toContain('Open issues in your queue over 3 periods, from Oct to Dec.');
    expect(text()).toMatch(/Times in E[SD]T/);
    await press(named('Due this week'));
    expect(image()).toBe('Due this week. Oct: Hidden. Nov: 26. Dec: 26');
    expect(text()).toContain('Some figures are hidden to protect a small group.');
    await press(named('Table'));
    expect(image()).toBeUndefined();
    expect(named('Oct: Hidden')).toBeTruthy();
    expect(named('Dec: 26')).toBeTruthy();
    await press(named('In arbitration'));
    expect(text()).toContain('Hidden to protect a small group.');
  });

  it('says loading, then a failed read with Try again, never a stale or invented number', async () => {
    await show('coordinator', 'loading');
    expect(named('Open issues in your queue, loading')).toBeTruthy();
    expect(text()).not.toContain('Trends');
    await view!.unmount();
    await show('coordinator', 'failed');
    expect(named('Open issues in your queue, unavailable')).toBeTruthy();
    expect(text()).toContain('The desk figures could not be loaded.');
    await press(named('Try again'));
    expect(calls.retry).toHaveBeenCalledOnce();
    expect(text()).not.toMatch(/\d/);
  });

  it('reads in Spanish', async () => {
    await show('coordinator', 'ready', 'month', 'es');
    expect(named('Asuntos abiertos en tu cola: 35. Sube 4 desde el mes pasado')).toBeTruthy();
    // #13913 / ledger 1622: the held-back value is the website desk's "Oculto", never "Sin mostrar".
    expect(named('En arbitraje: Oculto. Oculto para proteger a un grupo pequeño.')).toBeTruthy();
    expect(text()).not.toContain('Sin mostrar');
    expect(named('Semana')).toBeTruthy();
    expect(named('Tabla')).toBeTruthy();
    await press(named('Vencen esta semana'));
    expect(image()).toBe('Vencen esta semana. oct: Oculto. nov: 26. dic: 26');
    await press(named('Tabla'));
    expect(named('oct: Oculto')).toBeTruthy();
    expect(named('dic: 26')).toBeTruthy();
    expect(text()).not.toContain('Sin mostrar');
  });
});

describe('the Advisor and Admin Home figures (#14120)', () => {
  it("marks a period the records cannot prove, and opens the Advisor's own desk", async () => {
    await show('advisor');
    expect(text()).toContain('Workers and issues you can see in Alder Falls.');
    const tile = named('People counted for coverage: 260. The earlier period is not on record, so there is no change to show');
    await press(tile);
    expect(nav.push).toHaveBeenCalledExactlyOnceWith('/feature/advisor');
    expect(text()).toContain('Some periods are not on record and read History unavailable.');
  });

  it('reads History unavailable for every period of Staff roles granted, and opens Campaign memberships for it', async () => {
    await show('admin');
    const grants = named('Staff roles granted: History unavailable. The records do not go back to this period.');
    await press(grants);
    expect(nav.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter-memberships');
    await press(named('Staff roles granted'));
    expect(text()).toContain('History unavailable: the records do not go back to these periods.');
    // Admin's desk has no scope line, and only the Coordinator has the rate sheet.
    expect(text()).not.toContain('Includes issues');
    await press(named('Meetings held: 32. Up 2 since last month'));
    expect(nav.push).toHaveBeenLastCalledWith('/feature/admin');
  });
});

describe('the figures at large text sizes (#14120)', () => {
  it('sets two figures to a row, and one to a row once two would break a word', () => {
    expect(deskTileWidth(1)).toBe('48%');
    expect(deskTileWidth(1.35)).toBe('48%');
    // Android's largest font (2.0) and iOS's largest accessibility size (about 3.1).
    expect(deskTileWidth(1.5)).toBe('100%');
    expect(deskTileWidth(2)).toBe('100%');
    expect(deskTileWidth(3.1)).toBe('100%');
  });
});
