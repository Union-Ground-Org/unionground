// @vitest-environment jsdom
// #13846: execute the real list, officer queue and detail on both phone
// platforms, through the delivered reader clock rather than the device clock.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';
import { exposedElements, getExposed, press, reachable, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { harnessApp } from '../../testing/retainedDraftHarness';
import { buildNativeQaActor } from '../../lib/mi1QaShared';
import type { OrganizationRegionalFormats } from '../../lib/organizationRegionalFormats';

const question = () => ({
  id: '11111111-1111-4111-8111-111111111111', organizationId: 'o', chapterId: 'c', title: 'Overtime pay', body: 'A body',
  status: 'open', authoredByMe: true, createdAt: missing ? null : '2026-03-08T07:55:00Z', updatedAt: '2026-12-11T12:00:00Z',
  replies: [
    { id: 'official', kind: 'official', body: 'An official answer', authorDisplayName: 'Sam O.', createdAt: missing ? 'bad timestamp' : '2026-03-08T10:05:00Z' },
    { id: 'follow-up', kind: 'follow_up', body: 'A follow-up', authorDisplayName: 'Riley T.', createdAt: missing ? undefined : '2026-03-08 10:15:00.123456+00' },
  ],
});
const rpc = vi.hoisted(() => vi.fn());
const client = { rpc: async (name: string) => {
  rpc(name);
  return { data: name === 'get_group_time_zones' ? {
    released: true,
    organization: { timeZone: 'America/Chicago' },
    chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Denver' }], units: [],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
  } : name === 'list_member_qa_officer_queue' ? { questions: [question()] }
    : name.startsWith('get') ? question() : name.startsWith('list') ? [question()] : null, error: null };
} };
const app = () => ({ ...harnessApp(), memberLanguage: lang, regionalFormats: formats });
const person = () => harnessApp().session?.user.id ?? '';
vi.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => true, back: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: vi.fn() }) }));
vi.mock('react-native', async () => {
  const rn = await import('../../testing/reactNativeStandIn');
  // Ledger 1822: the shared stand-in ORs both OS hiding flags regardless of
  // Platform.OS. Strip the opposite OS flag here so iOS only honours
  // accessibilityElementsHidden and Android only honours
  // importantForAccessibility="no-hide-descendants".
  const View = (props: Parameters<typeof rn.View>[0]) => rn.View(
    rn.Platform.OS === 'ios'
      ? { ...props, importantForAccessibility: undefined }
      : { ...props, accessibilityElementsHidden: undefined },
  );
  return { ...rn, View, BackHandler: { addEventListener: () => ({ remove: () => {} }) } };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client, createCapturedSessionRpcClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, person()), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => question().id }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
let lang: 'en' | 'es' = 'en';
let formats: OrganizationRegionalFormats | null = null;
let missing = false;
async function open(language: 'en' | 'es') {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({ userId: person(), organizationId: 'o', chapterId: 'c', mfaSatisfied: true,
    chapterRoles: ['steward'], roles: ['steward'], selectedHat: 'steward' });
  view = await render(h(MemberQaScreen, { actor, live: true, language }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const expected = (stamp: string) => formatZoneInstant(stamp, lang, 'America/Los_Angeles', formats)!;
const leaves = (text: string) => [...view!.container.querySelectorAll('*')].filter((node) => node.textContent === text && node.children.length === 0);
afterEach(async () => {
  await view?.unmount(); view = null; rpc.mockClear(); formats = null; missing = false;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe.each(['ios', 'android'] as const)('question posted dates on %s (#13846)', (platform) => {
  it.each(['en', 'es'] as const)('uses the reader unit clock in the list, queue, question and every reply (%s)', async (language) => {
    setPlatform(platform); await open(language);
    const asked = expected(question().createdAt!);
    expect(asked).toContain('PST');
    expect(asked).toContain('11:55');
    expect(asked).toMatch(language === 'en' ? /Mar 7, 2026/ : /7 mar 2026/);
    // One grey line in the main list and one in the officer queue.
    expect(leaves(asked)).toHaveLength(2);
    expect(view!.container.querySelectorAll(`[aria-label="Overtime pay, ${asked}"]`)).toHaveLength(2);
    await press(getExposed(view!.container, `Overtime pay, ${asked}`));
    expect(leaves(asked)).toHaveLength(1);
    const official = expected('2026-03-08T10:05:00Z');
    expect(official).toContain('PDT');
    expect(official).toContain('3:05');
    expect(leaves(official)).toHaveLength(1);
    expect(leaves(expected('2026-03-08T10:15:00.123Z'))).toHaveLength(1);
    expect(rpc.mock.calls.some(([name]) => /create|post|add|ask/i.test(String(name)))).toBe(false);
  });

  // Ledger 1717 & 1822 (Pixel 10a, Dec 14, 2026): the officer queue drew the
  // date as a sibling of the row button that already says it, so the next
  // TalkBack swipe read the date again. Each date is read once, in its row,
  // verified with each OS's own hiding flag and counting only reachable buttons.
  it.each<'en' | 'es'>(['en', 'es'])('reads each queue and list date once, inside its row (%s)', async (language) => {
    setPlatform(platform); await open(language);
    const asked = expected(question().createdAt!);
    expect(leaves(asked)).toHaveLength(2);
    const readAlone = leaves(asked).filter((node) => reachable(node) && !node.closest('button, [role="button"]'));
    expect(readAlone).toHaveLength(0);
    const reachableButtons = exposedElements(view!.container).filter(
      (node) => node.matches('button, [role="button"]') && node.getAttribute('aria-label') === `Overtime pay, ${asked}`,
    );
    expect(reachableButtons).toHaveLength(2);
  });

  it.each(['en', 'es'] as const)('keeps the organization date order and 24-hour clock (%s)', async (language) => {
    formats = { country: 'GB', dateOrder: 'YMD', clock: 'h23', weekStart: 1, weekendDays: [6, 7] };
    setPlatform(platform); await open(language);
    const asked = expected(question().createdAt!);
    expect(asked).toMatch(/^2026 /);
    expect(asked).toContain('23:55');
    expect(asked).not.toMatch(/AM|PM|a\. m\.|p\. m\./);
    expect(leaves(asked)).toHaveLength(2);
    await press(getExposed(view!.container, `Overtime pay, ${asked}`));
    expect(leaves(expected('2026-03-08T10:05:00Z'))).toHaveLength(1);
  });

  it.each(['en', 'es'] as const)('never invents a date for missing or invalid timestamps (%s)', async (language) => {
    missing = true; setPlatform(platform); await open(language);
    await press(getExposed(view!.container, 'Overtime pay'));
    expect(view!.container.textContent).toContain('An official answer');
    expect(view!.container.textContent).not.toMatch(/Invalid Date|1970|bad timestamp|PST|PDT|2026/);
  });
});
