// @vitest-environment jsdom
// REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218
// (#14680, part b): the phone President desk's cases, votes and members by
// period. While the database has no get_vp_desk_trends the screen shows
// nothing new: no message and no Try again. Any other failure says so.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { analyticsStrings as webEnglish } from '../../../../src/lib/i18n/locales/en/analytics.js';
import { analyticsStrings as webSpanish } from '../../../../src/lib/i18n/locales/es/analytics.js';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { resolveTheme } from '../theme/tokens';

type Reply = { data: unknown; error: { code: string } | null };
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', chapter: 'chapter-a', restricted: false, rpc: vi.fn(), push: vi.fn() }));
const session = vi.hoisted(() => ({ user: { id: 'president' } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Rect: () => null, Text: () => null }));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? h('section', null, children) : null) }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: (name: string, args: unknown): Promise<Reply> => port.rpc(name, args) as Promise<Reply> }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: port.language, dashboard: null, regionalFormats: null, mode: 'authenticated', session, refreshing: false,
  sessionRestricted: port.restricted, organizationID: 'org-1',
  chapterMemberships: [{ chapterID: port.chapter, organizationID: 'org-1', selected: true }],
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
import { PresidentTrends } from './PresidentTrends';

const count = (history: Array<number | null>, reasons: Array<string | null>, goodWhen: 'up' | 'down') => ({ unit: 'count', goodWhen, history, reasons });
const payload = (unit = 'month') => ({
  unit, timeZone: 'America/New_York', floor: 25, periods: [{ start: '2026-10-01' }, { start: '2026-11-01' }, { start: '2026-12-01' }],
  figures: {
    openCases: count([56, 30, 32], [null, null, null], 'down'),
    resolvedCases: count([null, 26, null], ['small_group', null, 'small_group'], 'up'),
    votesCast: count([30, 27, 31], [null, null, null], 'up'),
    membersJoined: count([28, null, 25], [null, 'small_group', null], 'up'),
    membersLeft: count([26, null, null], [null, 'history_unavailable', 'history_unavailable'], 'down'),
  },
});
const answer = (reply: Reply) => port.rpc.mockResolvedValueOnce(reply);

let view: Rendered | null = null;
const text = () => view!.container.textContent ?? '';
async function show(language: 'en' | 'es' = 'en') {
  port.language = language;
  view = await render(h(PresidentTrends, {}));
  await act(async () => { await vi.dynamicImportSettled(); });
}
beforeEach(() => { port.rpc.mockReset(); port.push.mockReset(); port.chapter = 'chapter-a'; port.restricted = false; });
afterEach(async () => { await view?.unmount(); view = null; });

describe('the phone campaign chair desk period figures (#14680)', () => {
  it.each([['en', webEnglish], ['es', webSpanish]] as const)("shows the website's title, scope and five figures in %s", async (language, web) => {
    answer({ data: payload(), error: null });
    await show(language);
    expect(port.rpc.mock.calls).toEqual([['get_vp_desk_trends', { p_unit: 'month' }]]);
    const words: Record<string, string> = web;
    for (const key of ['vp.periodTrendsTitle', 'vp.periodTrendsSub', 'vp.periodOpenCases', 'vp.periodResolvedCases', 'vp.periodVotesCast', 'vp.periodMembersJoined', 'vp.periodMembersLeft']) {
      expect(text(), key).toContain(words[key]);
    }
  });

  it('says why a value is missing, never 0, and its figures open nothing', async () => {
    answer({ data: payload(), error: null });
    await show();
    getExposed(view!.container, 'Votes cast: 31. Up 4 since last month');
    getExposed(view!.container, 'Resolved issues: Hidden. Hidden to protect a small group.');
    const left = getExposed(view!.container, 'Workers who left: History unavailable. The records do not go back to this period.');
    expect(left.getAttribute('role')).not.toBe('button');
    expect(port.push).not.toHaveBeenCalled();
  });

  // #15611: once deleted accounts are counted, a later month has its figure
  // again beside the earlier ones that stay unavailable.
  it.each<['en' | 'es', string]>([
    ['en', 'Workers who left: 26. The earlier period is not on record, so there is no change to show'],
    ['es', 'Trabajadores que se fueron: 26. El periodo anterior no consta en los registros, así que no hay cambio que mostrar'],
  ])('shows who left in a month that is counted, after months that are not, in %s', async (language, spoken) => {
    const counted = payload();
    counted.figures.membersLeft = count([null, null, 26], ['history_unavailable', 'history_unavailable', null], 'down');
    answer({ data: counted, error: null });
    await show(language);
    getExposed(view!.container, spoken);
  });

  it('reads another period on the switch', async () => {
    answer({ data: payload(), error: null });
    await show();
    answer({ data: payload('year'), error: null });
    await press(getExposed(view!.container, 'Year'));
    expect(port.rpc.mock.calls.at(-1)).toEqual(['get_vp_desk_trends', { p_unit: 'year' }]);
  });

  it.each(['PGRST202', '42883'])('shows nothing while the database has no such read (%s)', async (code) => {
    answer({ data: null, error: { code } });
    await show();
    expect(text()).toBe('');
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  it('says any other failure and reads again on Try again', async () => {
    answer({ data: null, error: { code: '57014' } });
    await show();
    expect(text()).toContain('The desk figures could not be loaded.');
    answer({ data: payload(), error: null });
    await press(getExposed(view!.container, 'Try again'));
    expect(text()).not.toContain('The desk figures could not be loaded.');
    getExposed(view!.container, 'Votes cast: 31. Up 4 since last month');
  });

  it('reads nothing in a restricted session', async () => {
    port.restricted = true;
    await show();
    expect(text()).toBe('');
    expect(port.rpc).not.toHaveBeenCalled();
  });
});
