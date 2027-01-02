// @vitest-environment jsdom
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import type * as regionalFormats from '../lib/organizationRegionalFormats';

type RegionalFormats = typeof regionalFormats;

// BUG-UG-NATIVE-FORMS-STALE-SHEETS-AND-CASE-LIMITS-20261117 (#9033),
// ledger 173 (#8668): the coordinator's Case queue took its
// active cases, and the cases whose open deadlines it lists, from the newest
// 100 cases of every status. A chapter with more than 100 recently closed
// cases then showed no active case and an empty deadline queue. The screen
// runs over a stand-in database that filters, orders and pages as PostgREST
// does, so the read itself is what is tested.
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  push: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
  navigation: { setOptions: vi.fn() },
  screenReader: false,
  shutOff: false,
  focusEvents: [] as { node: unknown; event: string }[],
}));
// The stand-in database: each table filters, orders and pages its rows.
const db = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const tables: Record<string, Row[]> = { member_cases: [], casework_deadlines: [] };
  // failActive: the every-active-case read answers an error (ledger 474).
  const mode = { serverChapter: null as string | null, failActive: false, failHistory: false, pauseHistory: null as Promise<void> | null, articles: [] as unknown, steps: [] as unknown, articleReads: 0, clauses: [] as unknown, filings: [] as unknown[] };
  const groupRead = vi.fn<(args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>();
  const escalations = vi.fn<(args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: [], error: null }));
  const titles = vi.fn<() => Promise<{ data: unknown; error: unknown; status?: number }>>();
  const from = (name: string) => {
    // member_profiles: the caller's server-side chapter selection, which
    // list_coordinator_cases resolves per page (#11178).
    if (name === 'member_profiles') {
      const profile = { select: () => profile, eq: () => profile, single: async () => ({ data: { chapter_id: mode.serverChapter ?? ((port.app.dashboard as { member?: { chapterID?: string } } | undefined)?.member?.chapterID) ?? null }, error: null }) };
      return profile;
    }
    const filters: ((row: Row) => boolean)[] = [];
    const orders: [string, boolean, boolean][] = [];
    let activeOnly = false;
    let afterCursor = false;
    const answer = (first: number, last: number) => {
      if (activeOnly && mode.failActive) return { data: null, error: { message: 'canceling statement due to statement timeout' } };
      if (afterCursor && !activeOnly && mode.failHistory) return { data: null, error: { message: 'History unavailable' } };
      const rows = (tables[name] ?? []).filter((row) => filters.every((keep) => keep(row)));
      rows.sort((a, b) => {
        for (const [column, ascending, nullsFirst] of orders) {
          if ((a[column] == null) !== (b[column] == null)) {
            return (a[column] == null) === nullsFirst ? -1 : 1;
          }
          const x = String(a[column] ?? '');
          const y = String(b[column] ?? '');
          if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      return { data: rows.slice(first, last + 1), error: null };
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { if (column === 'status' && value === 'active') activeOnly = true; filters.push((row) => row[column] === value); return query; },
      neq: (column: string, value: unknown) => { filters.push((row) => row[column] !== value); return query; },
      // The keyset filter loadChapterActiveCases sends after its first page (ledger 473).
      or: (filter: string) => {
        afterCursor = true;
        const undated = /^and\(updated_at\.is\.null,id\.gt\.(".*?")\)$/.exec(filter);
        if (undated) {
          const id = JSON.parse(undated[1]!) as string;
          filters.push((row) => row.updated_at === null && String(row.id) > id);
          return query;
        }
        // The Casework desk's older pages walk by creation time (#12335).
        const created = /^created_at\.lt\.(".*?"),and\(created_at\.eq\.(".*?"),id\.lt\.(".*?")\)$/.exec(filter);
        if (created) {
          const at = JSON.parse(created[1]!) as string;
          const id = JSON.parse(created[3]!) as string;
          filters.push((row) => typeof row.created_at === 'string' && (row.created_at < at || (row.created_at === at && String(row.id) < id)));
          return query;
        }
        const match = /^updated_at\.lt\.(".*?"),and\(updated_at\.eq\.(".*?"),id\.gt\.(".*?")\),updated_at\.is\.null$/.exec(filter);
        if (!match) throw new Error(`unexpected filter ${filter}`);
        const at = JSON.parse(match[1]!) as string;
        const id = JSON.parse(match[3]!) as string;
        filters.push((row) => row.updated_at === null || (typeof row.updated_at === 'string' &&
          (row.updated_at < at || (row.updated_at === at && String(row.id) > id))));
        return query;
      },
      in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
      order: (column: string, options: { ascending: boolean; nullsFirst?: boolean }) => {
        orders.push([column, options.ascending, options.nullsFirst ?? !options.ascending]);
        return query;
      },
      limit: async (count: number) => {
        if (afterCursor && !activeOnly && mode.pauseHistory) await mode.pauseHistory;
        return answer(0, count - 1);
      },
      range: async (first: number, last: number) => answer(first, last),
    };
    return query;
  };
  // list_coordinator_cases (#11178): the caller's chapter's active cases plus
  // active cases shared with the caller (a row marked shared), in the server's
  // (deadline asc nulls last, id asc) order, after the keyset, at most 200 a page.
  const coordinatorCases = (args: Record<string, unknown>) => {
    if (mode.failActive) return { data: null, error: { message: 'canceling statement due to statement timeout' } };
    const chapter = ((port.app.dashboard as { member?: { chapterID?: string } } | undefined)?.member?.chapterID) ?? null;
    const afterDeadline = (args.p_after_deadline as string | null) ?? null;
    const afterID = (args.p_after_id as string | null) ?? null;
    const rows = (tables.member_cases ?? [])
      .filter((row) => row.status === 'active' && (row.chapter_id === chapter || row.shared === true))
      .filter((row) => {
        if (afterID === null) return true;
        const deadline = (row.deadline as string | null | undefined) ?? null;
        if (afterDeadline !== null) return deadline === null || deadline > afterDeadline || (deadline === afterDeadline && String(row.id) > afterID);
        return deadline === null && String(row.id) > afterID;
      })
      .sort((a, b) => {
        const x = (a.deadline as string | null | undefined) ?? null;
        const y = (b.deadline as string | null | undefined) ?? null;
        if (x !== y) return x === null ? 1 : y === null ? -1 : x < y ? -1 : 1;
        return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
      });
    return { data: rows.slice(0, Math.min(Number(args.p_limit) || 200, 200)), error: null };
  };
  const rpc = async (name: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: unknown }> => {
    if (name === 'list_case_row_titles') return titles();
    if (name === 'casework_list_escalation_flags') return escalations(args);
    if (name === 'casework_list_ulp_deadlines') return { data: mode.filings, error: null };
    if (name === 'list_due_information_requests') return { data: { rows: [], truncated: false }, error: null };
    if (name === 'list_nested_organization_group_children') return groupRead(args);
    if (name === 'list_coordinator_cases') return coordinatorCases(args);
    if (name === 'list_contract_clauses') return mode.clauses === null ? { data: null, error: { message: 'mfa required' } } : { data: mode.clauses, error: null };
    if (name !== 'get_coordinator_kpis') return { data: [], error: null };
    mode.articleReads += 1;
    return { data: { byArticle: mode.articles, byStep: mode.steps }, error: null };
  };
  const articlePages = vi.fn(async (args: Record<string, unknown>): Promise<{ data: unknown; error: unknown; status?: number }> => {
    if (mode.serverChapter && mode.serverChapter !== args.p_chapter_id) {
      return { data: null, error: { code: '55000', hint: 'chapter-selection-changed' } };
    }
    return coordinatorCases(args);
  });
  return { tables, mode, groupRead, escalations, titles, articlePages, backend: { from, rpc: (name: string, args: Record<string, unknown>) =>
    name === 'list_coordinator_cases_in_chapter' ? { select: async () => articlePages(args) } : rpc(name, args) } };
});

// The survey card, the unit editors (#9240 pull request D), the campaign draft and Be heard (pull request C) import the shared draft hook, whose attempt keys come from expo-crypto.
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  const View = ({ ref, ...props }: Parameters<typeof rn.View>[0] & { ref?: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ kind: 'View', role: props.accessibilityRole, label: props.accessibilityLabel }));
    return h(rn.View, props);
  };
  const Text = ({ ref, ...props }: Parameters<typeof rn.Text>[0] & { ref?: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ kind: 'Text', role: props.accessibilityRole, label: props.accessibilityLabel ?? (typeof props.children === 'string' ? props.children : undefined) }));
    return h(rn.Text, props);
  };
  return {
    ...rn,
    View,
    Text,
    AccessibilityInfo: {
      ...rn.AccessibilityInfo,
      sendAccessibilityEvent: (node: unknown, event: string) => { port.focusEvents.push({ node, event }); },
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children), withAlpha: (hex: string) => hex }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => port.screenReader, useScreenReaderKnownOff: () => !port.screenReader }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui,
    StatusPill: ({ tone, ...props }: Parameters<typeof ui.StatusPill>[0] & { tone?: string }) => h('span', { 'data-tone': tone }, h(ui.StatusPill, props)),
    Heading: ({ focusRef, ...props }: Parameters<typeof ui.Heading>[0] & { focusRef?: Ref<unknown> }) => {
      useImperativeHandle(focusRef, () => ({ kind: 'Heading', role: 'header', label: typeof props.children === 'string' ? props.children : undefined }));
      return h(ui.Heading, props);
    },
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: port.push, back: port.back, replace: port.replace, canGoBack: () => true }), useNavigation: () => port.navigation }));
// The client is the stand-in; readStepDeadlinePages is services/supabase.ts's
// own paging (1,000 rows a page, at most 20 pages, a failed page answers
// unavailable), copied because that module's imports reach native code.
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => db.backend),
  getSupabaseClient: () => db.backend,
  readStepDeadlinePages: async (fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) => {
    const rows: unknown[] = [];
    try {
      for (let page = 0; page < 20; page += 1) {
        const { data, error } = await fetchPage(page * 1000, page * 1000 + 999);
        if (error || !Array.isArray(data)) return null;
        rows.push(...data);
        if (data.length < 1000) return rows;
      }
      return null;
    } catch {
      return null;
    }
  },
}));
type MemberSwitches = typeof import('../services/memberSwitches');
vi.mock('../services/memberSwitches', async (original) => {
  const real = await original<MemberSwitches>();
  return { ...real, useMemberOrganizationSwitchRead: (key: string, absent: boolean) => real.useMemberOrganizationSwitchRead(key, absent) || (port.shutOff && key === 'features.cases.shut_off_and_legal_threat') };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// The real formatters, each built once per locale, options and profile. The
// cap cases below draw 10,000 dated rows, and a new Intl.DateTimeFormat for
// every row was a fifth of their time. A formatter holds no state, so a reused
// one writes the same text.
vi.mock('../lib/organizationRegionalFormats', async (importOriginal) => {
  const actual = await importOriginal<RegionalFormats>();
  const reused = (build: RegionalFormats['mobileScreenFormatter']): RegionalFormats['mobileScreenFormatter'] => {
    const built = new Map<string, ReturnType<typeof build>>();
    return (locale, options, formats) => {
      const key = JSON.stringify([locale, options, formats]);
      const formatter = built.get(key) ?? build(locale, options, formats);
      built.set(key, formatter);
      return formatter;
    };
  };
  return { ...actual, mobileRegionalFormatter: reused(actual.mobileRegionalFormatter), mobileScreenFormatter: reused(actual.mobileScreenFormatter) };
});
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
// Modules the screen file imports for its other screens, which reach native code.
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: vi.fn(), loadNativeUnitEditor: vi.fn(), saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));

import { LiveCaseQueueScreen, LiveCaseworkDeskScreen } from './LiveFeatureScreens';
import { runnerTimeout } from '../../../../scripts/lib/runner-timeout.mjs';

// Drawing 10,000 rows takes 10 to 35 s and about 1.1 GB. A test that runs past
// its limit keeps its rows while the next one draws, and two of them pass the
// worker's 2 GB: the worker dies. So the limit follows the runner.
const WHOLE_LIST_TIMEOUT = runnerTimeout(60_000);

const day = (offset: number) => new Date(Date.UTC(2026, 10, 15) - offset * 86_400_000).toISOString();

let screen: Rendered | null = null;
beforeEach(() => {
  db.groupRead.mockReset();
  db.titles.mockReset().mockResolvedValue({ data: [], error: null });
  db.articlePages.mockClear();
  db.mode.serverChapter = null;
  db.mode.failActive = false;
  db.mode.failHistory = false;
  db.mode.pauseHistory = null;
  db.mode.articles = [];
  db.mode.steps = [];
  db.mode.articleReads = 0;
  db.mode.clauses = [];
  db.mode.filings = [];
  port.screenReader = false;
  port.shutOff = false;
  port.focusEvents = [];
  port.back.mockReset();
  port.replace.mockReset();
  port.app = { memberLanguage: 'en', session: { user: { id: 'coordinator-a' } }, dashboard: { member: { id: 'coordinator-a', chapterID: 'chapter-a', language: 'en' } } };
  // 150 cases closed this month, every one newer than the three active cases
  // opened in 2024, which still carry open step deadlines.
  db.tables.member_cases = [
    ...Array.from({ length: 150 }, (_, index) => ({ id: `closed-${String(index).padStart(3, '0')}`, reference: `GR-C-${index}`, case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: day(index % 14), chapter_id: 'chapter-a' })),
    ...[1, 2, 3].map((index) => ({ id: `active-${index}`, reference: `GR-A-${index}`, case_type: 'Discipline', step: 'Step 2', status: 'active', updated_at: `2024-0${index}-10T15:00:00.000Z`, chapter_id: 'chapter-a' })),
    { id: 'other-chapter', reference: 'GR-X-1', case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(0), chapter_id: 'chapter-b' },
  ];
  db.tables.casework_deadlines = [
    ...[1, 2, 3].map((index) => ({ id: `deadline-${index}`, case_id: `active-${index}`, label: `Step 2 answer ${index}`, due_at: `2026-12-0${index}T17:00:00.000Z`, status: 'active' })),
    { id: 'deadline-closed', case_id: 'closed-000', label: 'Closed issue step', due_at: '2026-12-04T17:00:00.000Z', status: 'met' },
  ];
});

function selectSteward(language: 'en' | 'es' = 'en', hat: 'steward' | 'coordinator' | 'advisor' | 'vp' | 'admin' = 'steward') {
  port.app = { ...port.app, mode: 'authenticated', memberLanguage: language, chosenStaffRole: hat, organizationID: 'org-a' };
}

// The percentage widths the article rows' bars were drawn with, read from the
// props the View components were given (the stand-in host drops styles).
type StyledFiber = { memoizedProps?: { style?: unknown }; return?: StyledFiber | null };
function barWidths(container: Element): string[] {
  return [...container.querySelectorAll('[aria-label^="Article"] *')].flatMap((element) => {
    const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
    const fiber = key ? (element as Element & Record<string, StyledFiber>)[key] : null;
    const style: unknown = fiber?.return?.memoizedProps?.style;
    const parts: unknown[] = Array.isArray(style) ? style.flat() : [style];
    return parts.flatMap((part) => {
      const width: unknown = part && typeof part === 'object' && 'width' in part ? part.width : undefined;
      return typeof width === 'string' && width.endsWith('%') ? [width] : [];
    });
  });
}

function spoken(container: Element): string[] {
  return [...container.querySelectorAll('[aria-label]')].map((element) => element.getAttribute('aria-label') ?? '');
}

describe('Committee group directory', () => {
  it.each<'ios' | 'android'>(['ios', 'android'])('opens the assigned group and pages through its children on %s', async (platform) => {
    setPlatform(platform);
    selectSteward();
    db.groupRead.mockImplementation(async ({ p_parent_id, p_after_id }) => ({
      data: p_parent_id === null ? { items: [{ id: 'local', parentId: null, name: 'North Local', kind: 'Local' }], hasMore: false }
        : p_after_id === null ? { items: [{ id: 'schools', parentId: 'local', name: 'School transport', kind: 'Department' }], hasMore: true }
          : { items: [{ id: 'other', parentId: 'local', name: 'Other department', kind: 'Department' }], hasMore: false },
      error: null,
    }));
    screen = await render(h(LiveCaseworkDeskScreen));
    expect(db.groupRead).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'Browse groups'));
    await settle();
    await press(getExposed(screen.container, 'North Local'));
    await settle();
    expect(getExposed(screen.container, 'School transport')).toBeTruthy();
    await press(getExposed(screen.container, 'Next'));
    await settle();
    expect(db.groupRead).toHaveBeenLastCalledWith({ p_parent_id: 'local', p_after_id: 'schools', p_limit: 20 });
    expect(screen.container.textContent).toContain('Other department');
    expect(screen.container.textContent).not.toContain('School transport');
    await press(getExposed(screen.container, 'Go up one group'));
    await settle();
    expect(getExposed(screen.container, 'North Local')).toBeTruthy();
  });

  it('names a denied read in Spanish and distinguishes it from an empty assignment', async () => {
    selectSteward('es');
    db.groupRead.mockResolvedValueOnce({ data: null, status: 403, error: { code: '42501', message: 'verified organization session required' } })
      .mockResolvedValueOnce({ data: { items: [], hasMore: false }, error: null });
    screen = await render(h(LiveCaseworkDeskScreen));
    await press(getExposed(screen.container, 'Explorar grupos'));
    await settle();
    expect(screen.container.textContent).toContain('Esta sesión no tiene permiso para cargar los grupos.');
    expect(screen.container.textContent).not.toContain('verified organization session required');
    expect(screen.container.textContent).not.toContain('Todavía no tienes grupos asignados.');
    await press(getExposed(screen.container, 'Reintentar'));
    await settle();
    expect(screen.container.textContent).toContain('Todavía no tienes grupos asignados.');
  });

  // #12333: a group card names the stored kind as a word in the reader's
  // language, never the raw lowercase value.
  // Tooling ledger 1080: an English case too, and a plain name with one " / "
  // ("Maintenance / Operations") stays whole while a pair with a known kind
  // word on one side ("Crew / Turno") still shows the reader's side.
  it.each<{ language: 'en' | 'es'; open: string; shown: string[]; hidden: string[] }>([
    { language: 'es', open: 'Explorar grupos', shown: ['Departamento', 'Campaña', 'Rail yard', 'Maintenance / Operations', 'Turno'], hidden: ['department', 'Chapter / Campaña', 'Crew'] },
    { language: 'en', open: 'Browse groups', shown: ['Department', 'Campaign', 'Rail yard', 'Maintenance / Operations', 'Crew'], hidden: ['department', 'Campaña', 'Turno'] },
  ])('shows each group kind in the reader’s language ($language)', async ({ language, open, shown, hidden }) => {
    selectSteward(language);
    db.groupRead.mockResolvedValueOnce({ data: { items: [
      { id: 'garage', parentId: null, name: 'Garage', kind: 'department' },
      { id: 'north', parentId: null, name: 'North', kind: 'Chapter / Campaña' },
      { id: 'yard', parentId: null, name: 'Yard', kind: 'Rail yard' },
      { id: 'plant', parentId: null, name: 'Plant', kind: 'Maintenance / Operations' },
      { id: 'night', parentId: null, name: 'Night', kind: 'Crew / Turno' },
    ], hasMore: false }, error: null });
    screen = await render(h(LiveCaseworkDeskScreen));
    await press(getExposed(screen.container, open));
    await settle();
    const text = screen.container.textContent ?? '';
    for (const word of shown) expect(text, word).toContain(word);
    for (const word of hidden) expect(text, word).not.toContain(word);
  });

  it('does not retain an old organization’s results after a scope change', async () => {
    selectSteward();
    let finish: ((data: { data: unknown; error: unknown }) => void) | undefined;
    db.groupRead.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    screen = await render(h(LiveCaseworkDeskScreen));
    await press(getExposed(screen.container, 'Browse groups'));
    port.app.organizationID = 'org-b';
    await screen.rerender(h(LiveCaseworkDeskScreen));
    await act(async () => finish?.({ data: { items: [{ id: 'old', parentId: null, name: 'Old organization group', kind: 'Local' }], hasMore: false }, error: null }));
    expect(screen.container.textContent).not.toContain('Old organization group');
    expect(getExposed(screen.container, 'Browse groups')).toBeTruthy();
  });

  it.each<'coordinator' | 'advisor' | 'vp'>(['coordinator', 'advisor', 'vp'])('lets the %s hat browse below every assigned group (#9491)', async (hat) => {
    selectSteward('en', hat);
    db.groupRead.mockImplementation(async ({ p_parent_id }) => ({
      data: p_parent_id === null
        ? { items: [{ id: 'agency', parentId: null, name: 'Agency group', kind: 'Agency' }, { id: 'region', parentId: null, name: 'North region', kind: 'Region' }], hasMore: false }
        : { items: [{ id: 'records', parentId: p_parent_id, name: 'Records office', kind: 'Department' }], hasMore: false },
      error: null,
    }));
    screen = await render(h(LiveCaseQueueScreen));
    await press(getExposed(screen.container, 'Browse groups'));
    await settle();
    expect(getExposed(screen.container, 'Agency group')).toBeTruthy();
    await press(getExposed(screen.container, 'North region'));
    await settle();
    expect(db.groupRead).toHaveBeenLastCalledWith({ p_parent_id: 'region', p_after_id: null, p_limit: 20 });
    expect(getExposed(screen.container, 'Records office')).toBeTruthy();
  });

  it('keeps the directory off the admin hat', async () => {
    selectSteward('en', 'admin');
    screen = await render(h(LiveCaseQueueScreen));
    expect(screen.container.textContent).not.toContain('Browse groups');
    expect(db.groupRead).not.toHaveBeenCalled();
  });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

async function settle() {
  for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

// The signed-in state selectSteward already sets, then the staff roles: a pick
// narrows the roles to the picked one, as AppProvider's narrowLiveStaffRoles does.
it.each(['cases', 'deadlines'])('opens only the chosen %s section', async (source) => {
  holdRoles(['coordinator']);
  screen = await render(h(LiveCaseQueueScreen, { source }));
  await settle();
  const text = screen.container.textContent ?? '';
  expect(text.includes('Step 2 answer 1')).toBe(source === 'deadlines');
  expect(text.includes('Active issues in this campaign (3)')).toBe(source === 'cases');
});

// F7, December 24, 2026: a new case has no deadline, so the one case nobody
// holds stood last, under every deadline and every other case.
it.each<['en' | 'es', string, string]>([['en', 'Waiting for a committee member (1)', 'Upcoming deadlines'], ['es', 'En espera de un miembro del comité (1)', 'Próximos plazos']])('shows the issue without a committee member first in %s', async (language, waiting, deadlines) => {
  holdRoles(['coordinator'], null, { memberLanguage: language });
  db.tables.member_cases = db.tables.member_cases!.map((row) => ({ ...row, steward_user_id: row.id === 'active-3' ? null : 'steward-a', steward_name: row.id === 'active-3' ? null : 'Rae Fixture' }));
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  const text = screen.container.textContent ?? '';
  const reference = String(db.tables.member_cases.find((row) => row.id === 'active-3')!.reference);
  expect(text).toContain(waiting);
  expect(text.indexOf(waiting)).toBeLessThan(text.indexOf(reference));
  expect(text.indexOf(reference)).toBeLessThan(text.indexOf(deadlines));
});

it('shows no waiting section when every issue has a committee member', async () => {
  holdRoles(['coordinator']);
  db.tables.member_cases = db.tables.member_cases!.map((row) => ({ ...row, steward_user_id: 'steward-a', steward_name: 'Rae Fixture' }));
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  expect(screen.container.textContent).not.toContain('Waiting for a committee member');
});

it('keeps the deadlines when their flags cannot be read', async () => {
  holdRoles(['coordinator']);
  db.escalations.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } });
  screen = await render(h(LiveCaseQueueScreen, { source: 'deadlines' }));
  await settle();
  expect(screen.container.textContent).toContain('Step 2 answer 1');
  expect(screen.container.textContent).not.toContain('Escalated');
});

it('shows a Spanish funnel in step order, preserving custom steps', async () => {
  holdRoles(['coordinator'], null, { memberLanguage: 'es' });
  db.mode.steps = [{ step: 'Arbitration', count: 7 }, { step: 'Local panel', count: 4 }, { step: 'Step 2', count: 1 }];
  screen = await render(h(LiveCaseQueueScreen, { source: 'funnel' }));
  await settle();
  expect(screen.container.textContent).toMatch(/Paso 2.*1 asunto.*Arbitration.*7 asuntos.*Local panel.*4 asuntos/u);
  expect(screen.container.textContent).not.toContain('GR-A-1');
});

it('offers a workspace refresh instead of reading the funnel for a different campaign', async () => {
  const refresh = vi.fn(async () => { db.mode.serverChapter = 'chapter-a'; });
  holdRoles(['coordinator'], null, { refresh });
  db.mode.serverChapter = 'chapter-b';
  db.mode.steps = [{ step: 'Intake', count: 7 }];
  screen = await render(h(LiveCaseQueueScreen, { source: 'funnel' }));
  await settle();
  expect(db.mode.articleReads).toBe(0);
  expect(screen.container.textContent).not.toContain('7 issues');
  await press(getExposed(screen.container, 'Refresh'));
  await settle();
  expect(refresh).toHaveBeenCalledWith('user-refresh');
  expect(screen.container.textContent).toContain('7 issues');
});

// #14646 area 4: a queue view that cannot confirm the selected chapter said
// "Refresh" with no control, and said it while the workspace was loading.
it('offers a working Refresh when a queue view cannot confirm the campaign', async () => {
  const refresh = vi.fn(async () => undefined);
  holdRoles(['coordinator', 'admin'], null, { refresh });
  screen = await render(h(LiveCaseQueueScreen, { source: 'cases' }));
  await settle();
  expect(screen.container.textContent).toContain('Your selected campaign could not be confirmed.');
  expect(screen.container.textContent).toContain('Refresh to load the queue for the selected campaign.');
  await press(getExposed(screen.container, 'Refresh'));
  await settle();
  expect(refresh).toHaveBeenCalledWith('user-refresh');
});

it('shows the loading message, not the refusal, while the workspace loads', async () => {
  holdRoles(['coordinator'], null, { dashboard: null });
  screen = await render(h(LiveCaseQueueScreen, { source: 'articles' }));
  await settle();
  expect(screen.container.textContent).toContain('Loading the queue');
  expect(screen.container.textContent).not.toContain('could not be confirmed');
});

it('retries malformed step counts without reporting an empty funnel', async () => {
  holdRoles(['coordinator']);
  db.mode.steps = [{ step: 'Step 1', count: null }];
  screen = await render(h(LiveCaseQueueScreen, { source: 'funnel' }));
  await settle();
  expect(screen.container.textContent).toContain('Issue counts by step didn’t load.');
  // #14826 area 1: the failure is announced to a screen reader.
  const alert = screen.container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain('Issue counts by step didn’t load.');
  db.mode.steps = [];
  await press(getExposed(screen.container, 'Try again'));
  await settle();
  expect(screen.container.textContent).toContain('No open issues to show.');
});

function holdRoles(authorizedRoles: string[], chosenStaffRole: string | null = null, extra: Record<string, unknown> = {}) {
  selectSteward();
  port.app = { ...port.app, sessionRestricted: false, authorizedRoles: chosenStaffRole ? [chosenStaffRole] : authorizedRoles, chosenStaffRole, ...extra };
}

it('does not dispatch the article aggregate outside the Campaign lead hat', async () => {
  holdRoles(['coordinator', 'steward'], 'steward');
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  expect(db.mode.articleReads).toBe(0);
  expect(screen.container.textContent).not.toContain('By article cited');
});

// #12047: the card followed the role pick only, so a coordinator who never had
// to pick, and the demo Coordinator, never saw it.
describe('the article counts follow the role in use, not only a pick (#12047)', () => {

  it.each<[string, string[], string | null, Record<string, unknown>]>([
    ['a staff member who picked another role', ['coordinator', 'steward'], 'steward', {}],
    ['an account with several roles and no pick yet', ['coordinator', 'steward'], null, {}],
    ['a worker', [], null, {}],
    ['a PIN-restricted campaign lead session', ['coordinator'], null, { sessionRestricted: true }],
  ])('keeps the counts from %s', async (_label, roles, pick, extra) => {
    holdRoles(roles, pick, extra);
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    expect(screen.container.textContent).not.toContain('By article cited');
    expect(db.mode.articleReads).toBe(0);
  });
});

describe('staff issue screens in Spanish', () => {
  it('localizes the Campaign lead queue introduction and deadline heading', async () => {
    port.app.memberLanguage = 'es';
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent;
    expect.soft(text).toContain('Tu Cola de asuntos: asuntos activos y próximos plazos de cada paso.');
    expect.soft(text).toContain('Próximos plazos (3)');
    expect(text).toContain('Step 2 answer 1');
  });

  it('localizes the committee desk introduction and the visible and spoken action labels', async () => {
    port.app.memberLanguage = 'es';
    screen = await render(h(LiveCaseworkDeskScreen));
    await settle();
    expect.soft(screen.container.textContent).toContain('Tu trabajo como miembro del comité, con los asuntos de la campaña abajo.');
    const actions: [string, string][] = [
      ['Tus asuntos', '/feature/steward-caseload'],
      ['Solicitudes de trabajadores', '/feature/steward-requests'],
      ['Reuniones individuales del comité', '/feature/steward-appointments'],
      ['Revisión de formularios', '/feature/steward-forms'],
      ['Mensajes del comité', '/messages?show=steward'],
      ['Gestión de reuniones', '/feature/events-desk'],
      ['Comunicados', '/feature/steward-broadcasts'],
    ];
    for (const [label, route] of actions) {
      const action = getExposed(screen.container, label);
      expect(action.textContent).toContain(label);
      await press(action);
      expect(port.push).toHaveBeenLastCalledWith(route);
    }
    expect(getExposed(screen.container, 'Tus asuntos').getAttribute('aria-description')).toContain('Los asuntos que tienes asignados, activos y resueltos.');
  });
});

it('pages older campaign issues across a tied timestamp and keeps loaded rows on a Spanish retry', async () => {
  port.app.memberLanguage = 'es';
  db.tables.member_cases!.push(
    ...Array.from({ length: 101 }, (_, index) => ({
      id: `same-time-${String(index).padStart(3, '0')}`, reference: `TIED-${index}-ROW`, case_type: 'Pay',
      step: 'Closed', status: 'closed', updated_at: '2026-11-30T14:00:00.123456+00:00', chapter_id: 'chapter-a',
    })),
    { id: 'old-case', reference: 'YEAR-OLD-CASE', case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: '2025-12-30T17:00:00Z', chapter_id: 'chapter-a' },
    { id: 'foreign-closed', reference: 'FOREIGN-CLOSED', case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: day(10), chapter_id: 'chapter-b' },
  );
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  const text = () => screen?.container.textContent ?? '';
  expect(text()).toContain('TIED-99-ROW');
  expect(text()).not.toContain('TIED-100-ROW');

  db.mode.failHistory = true;
  await press(getExposed(screen.container, 'Cargar asuntos anteriores'));
  await settle();
  expect(text()).toContain('No se cargaron los asuntos anteriores. Inténtalo de nuevo.');
  expect(text()).toContain('TIED-99-ROW');

  db.mode.failHistory = false;
  await press(getExposed(screen.container, 'Cargar asuntos anteriores'));
  await settle();
  expect(text()).toContain('TIED-100-ROW');
  expect(text()).not.toContain('YEAR-OLD-CASE');
  await press(getExposed(screen.container, 'Cargar asuntos anteriores'));
  await settle();
  expect(text()).toContain('YEAR-OLD-CASE');
  expect(text()).not.toContain('FOREIGN-CLOSED');
  expect(text()).not.toContain('Cargar asuntos anteriores');
  expect(text()).toContain('No quedan más asuntos para cargar.');
  expect(text()).toContain('Asuntos activos de esta campaña (3)');
  await press(getExposed(screen.container, /YEAR-OLD-CASE,/));
  expect(port.push).toHaveBeenLastCalledWith('/issue/old-case');
});

// #12335 line 2 (successor of #11178): the steward Casework desk's Chapter
// cases list read the chapter's newest 100 cases and offered nothing older,
// while the Case queue pages the same list. It now offers Load older cases
// too, and continues every status: this list has no separate active section,
// so an older active case must be reachable here.
describe.each<['en' | 'es', string, string]>([
  ['en', 'Load older issues', 'No more issues to load.'],
  ['es', 'Cargar asuntos anteriores', 'No quedan más asuntos para cargar.'],
])('the Committee desk Campaign issues history in %s', (language, load, done) => {
  it('pages past the newest 100 issues to an older active issue and an older closed one', async () => {
    port.app.memberLanguage = language;
    db.tables.member_cases = [];
    db.tables.member_cases.push(
      ...Array.from({ length: 100 }, (_, index) => ({
        id: `recent-${String(index).padStart(3, '0')}`, reference: `RECENT-${index}-ROW`, case_type: 'Pay',
        step: 'Closed', status: 'closed', updated_at: day(1), created_at: day(2), chapter_id: 'chapter-a',
      })),
      { id: 'old-active', reference: 'OLD-ACTIVE-CASE', case_type: 'Pay', step: 'Issue filed', status: 'active', updated_at: '2025-12-30T17:00:00Z', created_at: '2025-12-01T17:00:00Z', chapter_id: 'chapter-a' },
      { id: 'old-closed', reference: 'OLD-CLOSED-CASE', case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: '2025-11-30T17:00:00Z', created_at: '2025-11-01T17:00:00Z', chapter_id: 'chapter-a' },
      { id: 'foreign-old', reference: 'FOREIGN-OLD-CASE', case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: '2025-10-30T17:00:00Z', created_at: '2025-10-01T17:00:00Z', chapter_id: 'chapter-b' },
    );
    screen = await render(h(LiveCaseworkDeskScreen));
    await settle();
    const text = () => screen?.container.textContent ?? '';
    expect(text()).toContain('RECENT-99-ROW');
    expect(text()).not.toContain('OLD-ACTIVE-CASE');

    await press(getExposed(screen.container, load));
    await settle();
    expect(text()).toContain('OLD-ACTIVE-CASE');
    expect(text()).toContain('OLD-CLOSED-CASE');
    expect(text()).not.toContain('FOREIGN-OLD-CASE');
    expect(text()).toContain(done);
    expect(text()).not.toContain(load);
    await press(getExposed(screen.container, /OLD-ACTIVE-CASE,/));
    expect(port.push).toHaveBeenLastCalledWith('/issue/old-active');
  });

  // #12352: a case's updated_at moves on every
  // edit. A case not on the first page that is edited between the two reads
  // still appears, because the older pages walk by creation time.
  it('still finds an older issue that was edited after the first page loaded', async () => {
    port.app.memberLanguage = language;
    db.tables.member_cases = Array.from({ length: 100 }, (_, index) => ({
      id: `recent-${String(index).padStart(3, '0')}`, reference: `RECENT-${index}-ROW`, case_type: 'Pay',
      step: 'Closed', status: 'closed', updated_at: day(1), created_at: day(2), chapter_id: 'chapter-a',
    }));
    db.tables.member_cases.push({ id: 'old-active', reference: 'OLD-ACTIVE-CASE', case_type: 'Pay', step: 'Issue filed', status: 'active', updated_at: '2025-12-30T17:00:00Z', created_at: '2025-12-01T17:00:00Z', chapter_id: 'chapter-a' });
    screen = await render(h(LiveCaseworkDeskScreen));
    await settle();
    expect(screen.container.textContent).not.toContain('OLD-ACTIVE-CASE');
    // Someone works the case: it is now the chapter's most recently updated.
    db.tables.member_cases.find((row) => row.id === 'old-active')!.updated_at = '2026-12-31T17:00:00Z';
    await press(getExposed(screen.container, load));
    await settle();
    expect(screen.container.textContent).toContain('OLD-ACTIVE-CASE');
    expect(screen.container.textContent).toContain(done);
  });

  // #12352: exactly 100 readable cases offered
  // Load older cases although nothing older exists; the read now looks one row
  // ahead and still shows 100.
  it('offers no older issues at exactly 100 and shows all 100', async () => {
    port.app.memberLanguage = language;
    db.tables.member_cases = Array.from({ length: 100 }, (_, index) => ({
      id: `exact-${String(index).padStart(3, '0')}`, reference: `EXACT-${index}-ROW`, case_type: 'Pay',
      step: 'Closed', status: 'closed', updated_at: day(1), created_at: day(2), chapter_id: 'chapter-a',
    }));
    screen = await render(h(LiveCaseworkDeskScreen));
    await settle();
    expect(screen.container.textContent).toContain('EXACT-0-ROW');
    expect(screen.container.textContent).toContain('EXACT-99-ROW');
    expect(screen.container.textContent).not.toContain(load);
  });

  it('offers no older issues when the campaign has fewer than 100', async () => {
    port.app.memberLanguage = language;
    db.tables.member_cases = [{ id: 'only-case', reference: 'ONLY-CASE', case_type: 'Pay', step: 'Closed', status: 'closed', updated_at: day(1), chapter_id: 'chapter-a' }];
    screen = await render(h(LiveCaseworkDeskScreen));
    await settle();
    expect(screen.container.textContent).toContain('ONLY-CASE');
    expect(screen.container.textContent).not.toContain(load);
  });
});

it('discards a pending history page when the selected campaign changes', async () => {
  let finishHistory: () => void = () => {};
  db.mode.pauseHistory = new Promise<void>((resolve) => { finishHistory = resolve; });
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  await press(getExposed(screen.container, 'Load older issues'));

  port.app.dashboard = { member: { id: 'coordinator-a', chapterID: 'chapter-b', language: 'en' } };
  await screen.rerender(h(LiveCaseQueueScreen));
  await settle();
  expect(screen.container.textContent).toContain('GR-X-1');
  await act(async () => { finishHistory(); });
  await settle();
  expect(screen.container.textContent).not.toMatch(/GR-C-|GR-A-/);
  expect(screen.container.textContent).not.toContain('Load older issues');
});

it.each([99, 100])('pages past undated issues following %i dated issues', async (dated) => {
  db.tables.member_cases = Array.from({ length: dated + 103 }, (_, index) => {
    const isDated = index < dated;
    const offset = isDated ? index : index - dated;
    return {
      id: `${isDated ? 'dated' : 'undated'}-${String(offset).padStart(3, '0')}`,
      reference: `${isDated ? 'DATED' : 'UNDATED'}-CASE-${offset}-ROW`,
      case_type: 'Pay', step: 'Closed', status: 'closed',
      updated_at: isDated ? day(offset) : null, chapter_id: 'chapter-a',
    };
  });
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  const text = () => screen?.container.textContent ?? '';
  expect(text()).toContain(`DATED-CASE-${dated - 1}-ROW`);
  expect(text()).not.toContain('UNDATED-CASE-99-ROW');
  await press(getExposed(screen.container, 'Load older issues'));
  await settle();
  expect(text()).toContain('UNDATED-CASE-99-ROW');
  expect(text()).not.toContain('UNDATED-CASE-102-ROW');
  await press(getExposed(screen.container, 'Load older issues'));
  await settle();
  expect(text()).toContain('UNDATED-CASE-102-ROW');
  expect(text().match(/UNDATED-CASE-99-ROW/g)).toHaveLength(1);
  expect(text()).toContain('No more issues to load.');
  expect(text()).not.toContain('Load older issues');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('the Issue queue on %s (ledger 173)', (os) => {
  it('counts and lists every active issue and its open deadlines when more than 100 newer issues are closed', async () => {
    setPlatform(os);
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Active issues in this campaign (3)');
    expect(text).toContain('Upcoming deadlines (3)');
    for (const index of [1, 2, 3]) {
      expect(text).toContain(`GR-A-${index}`);
      expect(text).toContain(`Step 2 answer ${index}`);
    }
    expect(text).not.toContain('No open step deadlines on active issues.');
    expect(text).not.toContain('GR-X-1');
    expect(text).not.toContain('Closed issue step');
  });

  it('says on each active issue who its committee member is, and which one still has none', async () => {
    setPlatform(os);
    const rows = db.tables.member_cases!;
    Object.assign(rows.find((row) => row.id === 'active-1')!, { steward_user_id: 'steward-1', steward_name: 'Rosa Quintero' });
    Object.assign(rows.find((row) => row.id === 'active-2')!, { steward_user_id: null, steward_name: null });
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const names = [...screen.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
    expect(names.find((name) => name.startsWith('GR-A-1, Active'))).toContain('Assigned committee member: Rosa Quintero');
    expect(names.find((name) => name.startsWith('GR-A-2, Active'))).toContain('No committee member yet');
    // A read without the Steward says nothing about one.
    expect(names.find((name) => name.startsWith('GR-A-3, Active'))).not.toMatch(/Steward/u);
    expect(screen.container.textContent).toContain('No committee member yet');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('the Issue queue when its active-case read fails or stops at its cap on %s (ledger 474, 472)', (os) => {
  // Ledger 474: the newest cases loaded, then the every-active-case read
  // failed. The queue keeps the loaded list; only the active section says so.
  it('keeps the loaded newest issues and shows the error on the active section only', async () => {
    setPlatform(os);
    // An active case among the newest 100, beside the 150 closed ones.
    db.tables.member_cases!.push({ id: 'active-new', reference: 'GR-A-NEW', case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(0), chapter_id: 'chapter-a' });
    db.mode.failActive = true;
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Older active issues didn’t load.');
    expect(text).toContain('GR-A-NEW');
    expect(text).toContain('Other issues');
    expect(text).toContain('GR-C-0');
    expect(text).toContain('The deadlines didn’t load with the active issues.');
    expect(text).not.toMatch(/Upcoming deadlines \(\d/u);
    expect(text).not.toContain('Loading');
    expect(text).not.toContain('The campaign’s issues didn’t load.');
    // A failed read gives no count: the heading names the section only.
    expect(text).toContain('Active issues in this campaign');
    expect(text).not.toMatch(/Active cases in this chapter \(\d/u);
    // Try again reads both again; with the read back, the full queue shows.
    db.mode.failActive = false;
    await press(getExposed(screen.container, 'Try again'));
    await settle();
    const after = screen.container.textContent ?? '';
    expect(after).toContain('Active issues in this campaign (4)');
    expect(after).not.toContain('Older active issues didn’t load.');
  });

  // F7: a count from a part of the cases would say that nobody else waits.
  it.each<[string, () => void]>([
    ['failed', () => {
      db.tables.member_cases!.push({ id: 'active-new', reference: 'GR-A-NEW', case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(0), chapter_id: 'chapter-a', steward_user_id: null, steward_name: null });
      db.mode.failActive = true;
    }],
    ['stopped at its cap', () => {
      db.tables.member_cases = Array.from({ length: 10_001 }, (_, index) => ({ id: `bulk-${String(index).padStart(5, '0')}`, reference: `GR-B-${index}`, case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(index % 400), chapter_id: 'chapter-a', steward_user_id: index === 7 ? null : 'steward-a', steward_name: index === 7 ? null : 'Rae Fixture' }));
      db.tables.casework_deadlines = [];
    }],
  ])('names the waiting issues without a number when the read %s', async (_state, arrange) => {
    setPlatform(os);
    arrange();
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Waiting for a committee member');
    expect(text).not.toMatch(/Waiting for a Steward \(\d/u);
  }, 60_000);

  // Ledger 472: the read stops after 20 pages of 500; the queue says the list
  // is not every active case instead of showing a bare count.
  it('says only the first 10,000 active issues are listed when the read stops at its cap', async () => {
    setPlatform(os);
    db.tables.member_cases = Array.from({ length: 10_001 }, (_, index) => ({ id: `bulk-${String(index).padStart(5, '0')}`, reference: `GR-B-${index}`, case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(index % 400), chapter_id: 'chapter-a' }));
    db.tables.casework_deadlines = [];
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    // #9533 (Sol on c356143c): a capped read shows no number in the heading;
    // the notice says how many are shown.
    expect(text).toContain('Active issues in this campaign');
    expect(text).not.toContain('Active issues in this campaign (10000)');
    expect(text).not.toMatch(/Upcoming deadlines \(\d/u);
    expect(text).toContain('Showing the first 10,000 active issues. More issues may not be listed here.');
  }, WHOLE_LIST_TIMEOUT);

  // Sol on 57ec5c15: at exactly 10,000 the last page is full too, so the read
  // cannot tell whether more exist; the line says the chapter may have more.
  it('says the campaign may have more, not that it does, at exactly 10,000 active issues', async () => {
    setPlatform(os);
    db.tables.member_cases = Array.from({ length: 10_000 }, (_, index) => ({ id: `bulk-${String(index).padStart(5, '0')}`, reference: `GR-B-${index}`, case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(index % 400), chapter_id: 'chapter-a' }));
    db.tables.casework_deadlines = [];
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    // #9533 (Sol on c356143c): a capped read shows no number in the heading;
    // the notice says how many are shown.
    expect(text).toContain('Active issues in this campaign');
    expect(text).not.toContain('Active issues in this campaign (10000)');
    expect(text).toContain('Showing the first 10,000 active issues. More issues may not be listed here.');
    expect(text).not.toContain('The campaign has more');
  }, WHOLE_LIST_TIMEOUT);

  // #11178: the cap covers shared issues too. When the first 10,000 are
  // all shared, the campaign's section must not claim to be empty.
  it('does not call the campaign empty when the capped read is all shared issues', async () => {
    setPlatform(os);
    db.tables.member_cases = Array.from({ length: 10_000 }, (_, index) => ({ id: `shared-${String(index).padStart(5, '0')}`, reference: `GR-S-${index}`, case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: day(index % 400), chapter_id: 'campaign-z', shared: true }));
    db.tables.casework_deadlines = [];
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Showing the first 10,000 active issues. More issues may not be listed here.');
    expect(text).not.toContain('No active issues in this campaign.');
    expect(text).toContain('Active issues in other campaigns');
    expect(text).not.toMatch(/Shared with you \(\d/u);
  }, WHOLE_LIST_TIMEOUT);

  // #11178: the server's selection is not the campaign this phone shows
  // (changed on another device). The queue fails closed with Try again
  // instead of labelling that campaign's issues as shared.
  it('fails closed when the server has another campaign selected', async () => {
    setPlatform(os);
    db.mode.serverChapter = 'chapter-b';
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Your selected campaign changed on another device.');
    expect(text).not.toContain('Older active issues didn’t load.');
    expect(text).not.toContain('in other campaigns');
    expect(text).not.toContain('GR-X-1');
    // Refresh reloads the workspace first, then the queue (#11178,
    // ledger 994): the server stays on chapter-b, the workspace refresh
    // publishes chapter-b to the phone's dashboard, and the queue then lists
    // chapter-b's cases, not the chapter the phone showed before.
    const refresh = vi.fn(async () => {
      port.app = { ...port.app, dashboard: { member: { id: 'coordinator-a', chapterID: 'chapter-b', language: 'en' } } };
    });
    port.app = { ...port.app, refresh };
    await screen.rerender(h(LiveCaseQueueScreen));
    await settle();
    await press(getExposed(screen.container, 'Refresh'));
    await settle();
    await screen.rerender(h(LiveCaseQueueScreen));
    await settle();
    expect(refresh).toHaveBeenCalledWith('user-refresh');
    expect(db.mode.serverChapter).toBe('chapter-b');
    const after = screen.container.textContent ?? '';
    expect(after).toContain('Active issues in this campaign (1)');
    expect(after).toContain('GR-X-1');
    expect(after).not.toMatch(/GR-A-\d/u);
    expect(after).not.toContain('Active issues in other campaigns');
    expect(after).not.toContain('Your selected campaign changed on another device.');
  });

  it('says nothing about a cap when every active issue fits', async () => {
    setPlatform(os);
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    expect(screen.container.textContent ?? '').not.toContain('Showing the first');
  });
});

// BUG-UG-COUNTS-AND-STATUSES-DISAGREE-BETWEEN-PAGES-20261122 (#9533),
// iOS demo walk of Nov 24, 2026: Coordinator Home said "246 Open cases"
// (get_coordinator_kpis: the open chapter's active cases plus cases granted
// from other chapters) while this list said "Active cases (244)" (the open
// chapter's member_cases only). The list now says it is the chapter's, and
// that cases shared from other chapters are not listed in it.
describe('the Issue queue says what its count covers (#9533)', () => {
  it.each([
    ['en', 'Active issues in this campaign (3)', 'Active issues in other campaigns (1)', 'These issues are part of your Issue queue.', 'Upcoming deadlines (4)'],
    ['es', 'Asuntos activos de esta campaña (3)', 'Asuntos activos de otras campañas (1)', 'Estos asuntos forman parte de tu Cola de asuntos.', 'Próximos plazos (4)'],
  ])('in %s', async (language, heading, othersHeading, othersNote, deadlines) => {
    port.app = { ...port.app, memberLanguage: language };
    db.tables.member_cases!.push({ id: 'shared-1', reference: 'GR-S-1', case_type: 'Pay', step: 'Step 3', status: 'active', updated_at: day(1), chapter_id: 'chapter-c', shared: true, steward_user_id: null });
    db.tables.chapters = [{ id: 'chapter-c', name: 'Cedar Valley' }];
    db.tables.casework_deadlines!.push({ id: 'deadline-shared', case_id: 'shared-1', label: 'Shared step answer', due_at: '2026-12-05T17:00:00.000Z', status: 'active' });
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain(heading);
    // #11178, #16459: the website's queue read lists a case of another chapter
    // the coordinator covers or that is shared with them, apart from the open
    // chapter's own and with its chapter's name, and its deadline joins the
    // queue; a case the read does not give stays out.
    expect(text).toContain(othersHeading);
    expect(text).toContain(othersNote);
    expect(text).toContain('GR-S-1');
    // The case nobody holds stands first too, and each card and deadline names the chapter.
    expect(text).toContain(language === 'es' ? 'En espera de un miembro del comité (1)' : 'Waiting for a committee member (1)');
    expect(text.match(/Cedar Valley/gu)).toHaveLength(3);
    expect(text).toContain(deadlines);
    expect(text.indexOf(heading)).toBeLessThan(text.indexOf(othersHeading));
    expect(text).not.toContain('GR-X-1');
    expect(text).not.toMatch(/not listed here|no aparecen aquí/u);
    expect(text).not.toMatch(/Home counts|Inicio cuenta/u);
  });

  it('shows no section for other campaigns when the queue holds none', async () => {
    screen = await render(h(LiveCaseQueueScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Active issues in this campaign (3)');
    expect(text).not.toContain('in other campaigns');
  });
});

describe('deadline time zones in the Issue queue', () => {
  it.each([
    ['en', 'Due Jul 1, 2027, 8:15 PM CDT', 'Due Jul 1, 2027, 9:15 PM EDT'],
    ['es', 'Vence el 1 jul 2027, 8:15 p. m. CDT', 'Vence el 1 jul 2027, 9:15 p. m. EDT'],
  ])('shows the recorded deadline clock and the default when absent in %s', async (language, recorded, fallback) => {
    vi.stubEnv('TZ', 'Pacific/Honolulu');
    try {
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Pacific/Honolulu');
      port.app = { ...port.app, memberLanguage: language };
      db.tables.casework_deadlines = [
        { id: 'recorded', case_id: 'active-1', label: 'Recorded clock', due_at: '2027-07-02T01:15:00Z', status: 'active', time_zone: 'America/Chicago' },
        { id: 'default', case_id: 'active-2', label: 'Default clock', due_at: '2027-07-02T01:15:00Z', status: 'active' },
      ];
      screen = await render(h(LiveCaseQueueScreen));
      await settle();
      const recordedRow = getExposed(screen.container, /^GR-A-1, Recorded clock,/u);
      const fallbackRow = getExposed(screen.container, /^GR-A-2, Default clock,/u);
      expect(recordedRow.textContent).toContain(recorded);
      expect(recordedRow.getAttribute('aria-label')).toContain(recorded);
      expect(fallbackRow.textContent).toContain(fallback);
      expect(fallbackRow.getAttribute('aria-label')).toContain(fallback);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// #9446: the staff list names each date's own clock, so the filing deadlines
// count there and turn over at that midnight while the queue stays open.
const filingMidnights: [string, string][] = [['America/Puerto_Rico', '2027-02-01T04:00:00Z'], ['Asia/Tokyo', '2027-01-31T15:00:00Z'], ['America/Los_Angeles', '2027-02-01T08:00:00Z'], ['Pacific/Honolulu', '2027-02-01T10:00:00Z']];
const filingLanguages: ('en' | 'es')[] = ['en', 'es'];
const FILING_WORDS = {
  en: { left: '1 day left', today: 'Due today', past: 'Check whether it was filed.', firm: /Filing deadline (?!s)|passed/i, estimate: 'Estimated ULP filing date: Jan 31, 2027' },
  es: { left: 'Queda 1 día', today: 'Vence hoy', past: 'Verifica si se presentó.', firm: /Plazo de presentación|vencido/i, estimate: 'Fecha estimada para presentar el cargo: 31 ene 2027' },
};
async function openFilings(language: 'en' | 'es', timeZone: string | undefined, at: number, criticalDays = 7) {
  vi.useFakeTimers({ now: at });
  holdRoles(['coordinator'], null, { memberLanguage: language });
  port.shutOff = true;
  db.mode.filings = [{ flagId: 'flag-1', caseId: 'active-1', reference: 'GR-F-1', title: 'Shut off', caseType: 'Pay', step: 'Step 2', ulpDeadline: '2027-01-31', daysLeft: 1, warningDays: 30, criticalDays, ...(timeZone ? { timeZone } : {}) }];
  screen = await render(h(LiveCaseQueueScreen));
  await settle();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const row = () => [...screen!.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '').find((label) => label.startsWith('GR-F-1, '));
  return { row, wait: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }) };
}
