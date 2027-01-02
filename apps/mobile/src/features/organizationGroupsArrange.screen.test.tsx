// @vitest-environment jsdom
// #9491: on the phones an organization Admin adds regions above
// chapters, moves a chapter after reading what the move changes, and assigns a
// Coordinator or President inside the region.
import { act, createElement as h, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

type Answer = { data: unknown; error: unknown; status?: number };
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
  back: null as null | (() => boolean),
  uuidIndex: 0,
  announced: [] as string[],
  // What the page was asked to scroll to: the text of that line.
  broughtIntoView: [] as (string | null)[],
}));

vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  return {
    View: ({ children, accessibilityLabel, ref }: { children?: ReactNode; accessibilityLabel?: string; ref?: Ref<HTMLDivElement> }) => createElement('div', { 'aria-label': accessibilityLabel, ref }, children),
    Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
    TextInput: ({ value, onChangeText, accessibilityLabel, editable = true }: { value?: string; onChangeText?: (text: string) => void; accessibilityLabel?: string; editable?: boolean }) => createElement('input', {
      'aria-label': accessibilityLabel, value: value ?? '', readOnly: !editable, onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
    StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 },
    Platform: { OS: 'ios', select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default },
    NativeModules: {},
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../lib/screenBack', async () => {
  const { useEffect } = await import('react');
  return { useScreenBackInterceptor: (handler: null | (() => boolean)) => { useEffect(() => { port.back = handler; return () => { port.back = null; }; }, [handler]); } };
});
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `11111111-1111-4111-8111-${String(++port.uuidIndex).padStart(12, '0')}` }));
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(port.app as never); return port.app; } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({ appearance: 'light' }, { get: (target, key) => (key in target ? 'light' : '#111111') }) }));
vi.mock('../components/Text', async () => { const { Text, TextInput } = await import('react-native'); return { Text, TextInput }; });
vi.mock('../components/keyboardRevealBlocks', () => ({ useScreenKeyboardRevealBlocks: () => ({ block: () => ({ block: {}, field: {}, fieldFor: () => ({}), docked: false, dockedField: null, hiddenWhileDocked: {} }), relay: null }) }));
vi.mock('../components/keyboardRevealContext', () => {
  const page = { bringIntoView: (line: { textContent: string | null } | null) => { port.broughtIntoView.push(line?.textContent ?? null); } };
  return { useRevealAboveKeyboard: () => page };
});
vi.mock('../components/KeyboardActionDock', async () => { const { createElement } = await import('react'); return { ActionsWithDock: ({ children }: { children?: ReactNode }) => createElement('div', null, children) }; });
vi.mock('../components/LengthCounter', () => ({ LengthCounter: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (text: string) => { port.announced.push(text); } }));
vi.mock('../lib/useBusinessWriter', async () => {
  const { useMemo } = await import('react');
  return {
    useBusinessWriter: () => useMemo(() => ({ client: async () => ({ rpc: port.rpc }), session: async () => null, check: async () => 'current' }), []),
    useBusinessRequests: () => ({ capture: () => ({ isCurrent: () => true }) }),
  };
});
vi.mock('../components/optionPicker', async () => {
  const { createElement } = await import('react');
  return { OptionPicker: ({ label, options, onChange }: { label: string; options: readonly { id: string; label: string }[]; onChange: (id: string) => void }) => createElement('div', { role: 'group', 'aria-label': label },
    options.map((option) => createElement('button', { key: option.id, type: 'button', onClick: () => onChange(option.id) }, option.label))) };
});
vi.mock('../components/ui', async () => {
  const { createElement } = await import('react');
  const box = (tag: string) => function Box({ children }: { children?: ReactNode }) { return createElement(tag, null, children); };
  return {
    Screen: box('main'), Card: box('section'), ButtonRow: box('div'), Body: box('p'),
    Heading: ({ children, level = 1 }: { children?: ReactNode; level?: number }) => createElement(`h${level}`, null, children),
    Notice: ({ children }: { children?: ReactNode }) => createElement('p', { role: 'alert' }, children),
    StateMessage: ({ title, body }: { title: string; body: string }) => createElement('div', null, `${title} ${body}`),
    SearchField: ({ value, onChangeText, accessibilityLabel }: { value: string; onChangeText: (text: string) => void; accessibilityLabel?: string }) => createElement('input', { 'aria-label': accessibilityLabel, value, onChange: (event: { target: { value: string } }) => onChangeText(event.target.value) }),
    useOutcomeAnnouncement: (text: string | null) => { if (text) port.announced.push(text); },
    Button: ({ label, accessibilityLabel, onPress, disabled = false, disabledReason, busy = false }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; disabledReason?: string; busy?: boolean }) => createElement('button', {
      type: 'button', 'aria-label': accessibilityLabel, disabled: disabled || busy, 'data-reason': disabled && !busy ? disabledReason ?? '' : '', onClick: () => onPress(),
    }, label),
  };
});

import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { OrganizationGroupsScreen } from './OrganizationGroupsScreen';

const top = { id: 'top', name: 'Harbor Union', kind: 'union', level: 'top', chapterId: null };
const north = { id: 'north', name: 'North region', kind: 'Region', level: 'above', chapterId: null };
const south = { id: 'south', name: 'South region', kind: 'Region', level: 'above', chapterId: null };
const lake = { id: 'g-lake', name: 'Lakeview', kind: 'chapter', level: 'chapter', chapterId: 'lake' };
const mill = { id: 'g-mill', name: 'Millbrook', kind: 'chapter', level: 'chapter', chapterId: 'mill' };
const ana = { userId: 'ana', name: 'Ana Ruiz', role: 'steward' };
const sam = { userId: 'sam', name: 'Sam Osei', role: 'coordinator' };

const check = (over: Record<string, unknown> = {}) => ({
  chapterId: 'lake', from: 'top', to: 'north', moves: true, seen: 'seen-1', gains: [ana, sam], gainsCount: 2, loses: [], losesCount: 0, settings: ['forms', 'templates'],
  settingsReleased: true, timeZone: 'America/New_York', timeZoneAfter: 'America/Chicago', noticesGained: 1, noticesLost: 0, ...over,
});
const ok = (data: unknown): Answer => ({ data, error: null, status: 200 });
const refusal = (code: string, status = 400): Answer => ({ data: null, error: { code, message: 'refused', details: null, hint: null }, status });

let tree: Record<string, unknown[]>;
let officers: { userId: string; name: string; role: string; chapters: string[]; groups: string[] }[];
let places: Record<string, unknown>[];
let previews: Answer[];
let moves: Answer[];
let assignments: Answer[];
let host: HTMLDivElement;
let root: Root;

const calls = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
const button = (label: string) => [...host.querySelectorAll('button')].find((node) => (node.getAttribute('aria-label') ?? node.textContent) === label);
const shows = (text: string) => host.textContent?.includes(text) ?? false;
async function flush() { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
async function press(label: string) {
  const node = button(label);
  if (!node) throw new Error(`Missing "${label}" in: ${host.textContent}`);
  await act(async () => { node.click(); });
  await flush();
}
async function type(label: string, value: string) {
  const node = [...host.querySelectorAll('input')].find((input) => input.getAttribute('aria-label') === label)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}
async function mount(language: 'en' | 'es' = 'en') {
  port.app = {
    mode: 'authenticated', session: { user: { id: 'me' }, access_token: 'tok' }, organizationID: 'org-1', dashboard: { member: { id: 'me', chapterID: null, language } },
    chapterMemberships: [], authorizedRoles: ['admin'], organizationRoles: ['admin'], chapterRoles: [], chosenStaffRole: 'admin', locked: false, assuranceUnavailable: false,
    sessionRestricted: false, refreshing: false, resumeDraftReads: { dashboard: true, memberships: true, staff: true }, memberLanguage: language, refresh: async () => undefined,
  };
  await act(async () => { root.render(h(OrganizationGroupsScreen)); });
  await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  tree = { top: [lake, mill, south, north], north: [], south: [], 'g-lake': [] };
  officers = [{ ...sam, chapters: ['Millbrook'], groups: ['north'] }, { userId: 'mei', name: 'Mei Tran', role: 'vp', chapters: ['Lakeview'], groups: [] }];
  places = [north, south]; previews = []; moves = []; assignments = [];
  port.uuidIndex = 0; port.announced = []; port.broughtIntoView = []; port.back = null;
  port.rpc.mockReset();
  port.rpc.mockImplementation(async (name, args) => {
    if (name === 'list_admin_organization_group_children') {
      const parent = args.p_parent_id as string | null;
      return ok({ items: parent ? tree[parent] ?? [] : [top], hasMore: false, canAdd: parent === 'g-lake', canArrange: ['top', 'north', 'south', 'district'].includes(parent ?? '') });
    }
    if (name === 'create_organization_group') {
      tree[args.p_parent_id as string]!.push({ id: args.p_group_id, name: args.p_name, kind: args.p_kind, level: 'above', chapterId: null });
      return ok({ id: args.p_group_id, parentId: args.p_parent_id, name: args.p_name, kind: args.p_kind });
    }
    if (name === 'list_organization_group_role_anchors') return ok({ groups: places.map((group) => ({ parentId: 'top', ...group, officers: true })), officers, grants: [] });
    // Held: the region shows no settings of its own.
    if (name === 'get_organization_group_settings') return ok({ released: false });
    if (name === 'preview_chapter_group_move') return previews.shift() ?? ok(check());
    if (name === 'move_chapter_to_group') return moves.shift() ?? ok({ chapterId: 'lake', changed: true });
    if (name === 'set_organization_group_role_anchor') {
      const answer = assignments.shift();
      if (answer) return answer;
      const person = officers.find((row) => row.userId === args.p_user_id)!;
      person.groups = args.p_enabled ? [...person.groups, args.p_group_id as string] : person.groups.filter((id) => id !== args.p_group_id);
      return ok({ changed: true });
    }
    throw new Error(`Unexpected ${name}`);
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  host.remove();
});

describe('regions above campaigns on the phones', () => {
  it('opens on what is inside the organization, regions first, with Move only on campaigns', async () => {
    await mount();
    expect(shows(top.name)).toBe(false);
    expect(shows('Group path')).toBe(false);
    const labels = [...host.querySelectorAll('button')].map((node) => node.getAttribute('aria-label') ?? node.textContent);
    expect(labels.slice(0, 6)).toEqual(['North region', 'South region', 'Lakeview', 'Move Lakeview', 'Millbrook', 'Move Millbrook']);
  });
  it('adds a region under the top group, and a district inside a region', async () => {
    await mount();
    expect(shows('Add a group above campaigns')).toBe(true);
    await type('Group name', 'Coast district');
    await type('Group kind', 'District');
    await press('Add group');
    expect(calls('create_organization_group')[0]).toMatchObject({ p_parent_id: 'top', p_name: 'Coast district', p_kind: 'District' });
    expect(shows('Group added: Coast district.')).toBe(true);
    await press('North region');
    await type('Group name', 'Harbor district');
    await type('Group kind', 'District');
    await press('Add group');
    expect(calls('create_organization_group')[1]).toMatchObject({ p_parent_id: 'north', p_name: 'Harbor district' });
  });
  it('names the whole path of a district, in the list, the check and the receipt', async () => {
    places = [north, south, { ...south, id: 'n-harbor', name: 'Harbor district', parentId: 'north' }, { ...south, id: 's-harbor', name: 'Harbor district', parentId: 'south' }];
    previews = [ok(check({ to: 's-harbor' }))];
    await mount();
    await press('Move Lakeview');
    expect(button('North region / Harbor district')).toBeDefined();
    await press('South region / Harbor district');
    for (const line of ['Move Lakeview to South region / Harbor district?', '2 settings will follow South region / Harbor district']) expect(host.textContent).toContain(line);
    // A page title stops after two lines; this one names the group, so it is a section heading.
    expect([...host.querySelectorAll('h2')].map((node) => node.textContent)).toContain('Move Lakeview to South region / Harbor district?');
    await press('Move campaign');
    expect(shows('Lakeview is now in South region / Harbor district.')).toBe(true);
  });
  it('still adds a group inside a campaign', async () => {
    await mount();
    await press('Lakeview');
    expect(button('Add group')).toBeDefined();
    expect(shows('Campaign leads and campaign chairs')).toBe(false);
  });
});

describe('the check before a campaign moves on the phones', () => {
  async function open(target = 'North region') { await mount(); await press('Move Lakeview'); await press(target); }
  it('holds Move campaign with its reason until a place is chosen, and Back returns to the list', async () => {
    await mount();
    await press('Move Lakeview');
    expect(button('Move campaign')?.disabled).toBe(true);
    expect(button('Move campaign')?.dataset.reason).toBe('Choose where the campaign goes.');
    expect(button('Not in a group')).toBeUndefined();
    await act(async () => { expect(port.back?.()).toBe(true); });
    await flush();
    expect(button('Move Lakeview')).toBeDefined();
    expect(port.back).toBeNull();
  });
  it('names who gains it and what follows the region, then moves with what was read', async () => {
    await open();
    for (const line of ['Move Lakeview to North region?', 'From: not in a group', '2 people will reach Lakeview', 'Ana Ruiz, Committee · Sam Osei, Campaign lead', 'No one loses it',
      '2 settings will follow North region', 'Forms · Task templates', 'Dates already on issues and deadlines stay', '1 group notice will show in Lakeview']) expect(host.textContent).toContain(line);
    expect(host.textContent).toMatch(/Time zone: New York.* to Chicago/u);
    await press('Move campaign');
    expect(calls('move_chapter_to_group')).toEqual([{ p_selected_hat: 'admin', p_expected_organization_id: 'org-1', p_chapter_id: 'lake', p_group_id: 'north', p_seen: 'seen-1' }]);
    expect(shows('Lakeview is now in North region.')).toBe(true);
    // The names are drawn, never said by themselves.
    expect(port.announced).toContain('The campaign is now in the group you chose.');
    expect(port.announced.filter((line) => /Lakeview|North/u.test(line))).toEqual([]);
  });
  it('takes a campaign out of its region', async () => {
    tree.north = [lake]; tree.top = [mill, south, north];
    previews = [ok(check({ from: 'north', to: 'top', gains: [], gainsCount: 0, loses: [sam], losesCount: 1, settings: [], timeZoneAfter: 'America/New_York', noticesGained: 0, noticesLost: 1 }))];
    await mount();
    await press('North region');
    await press('Move Lakeview');
    expect(button('North region')).toBeUndefined();
    await press('Not in a group');
    for (const line of ['From: North region', '1 person loses Lakeview', 'No one new reaches it', 'Settings stay the same', 'Time zone stays New York', '1 group notice will stop showing in Lakeview']) expect(host.textContent).toContain(line);
    await press('Move campaign');
    expect(calls('move_chapter_to_group')[0]).toMatchObject({ p_group_id: null });
    expect(shows('Lakeview is no longer in a group.')).toBe(true);
  });
  it('leaves out settings and clocks while they are held, and counts the people it does not name', async () => {
    previews = [ok(check({ gainsCount: 120, settingsReleased: false, timeZone: null, timeZoneAfter: null }))];
    await open();
    expect(host.textContent).toContain('and 118 more');
    expect(host.textContent).not.toMatch(/setting|time zone/iu);
  });
  it('stops a move whose check went stale and reads the check again', async () => {
    previews = [ok(check()), ok(check({ gains: [ana], gainsCount: 1, seen: 'seen-2' }))];
    moves = [refusal('PT409', 409)];
    await open();
    await press('Move campaign');
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Nothing moved. Read it again');
    expect(shows('1 person will reach Lakeview')).toBe(true);
    await press('Move campaign');
    expect(calls('move_chapter_to_group').map((args) => args.p_seen)).toEqual(['seen-1', 'seen-2']);
  });
  it('finds out whether a move whose answer was lost went through', async () => {
    previews = [ok(check()), ok(check({ moves: false }))];
    moves = [{ data: null, error: { code: '', message: 'Network request failed' }, status: 0 }];
    await open();
    await press('Move campaign');
    expect(calls('move_chapter_to_group')).toHaveLength(1);
    expect(shows('Lakeview is now in North region.')).toBe(true);
    expect(port.announced).toContain('The campaign is now in the group you chose.');
    expect(port.announced.filter((line) => /Lakeview|North/u.test(line))).toEqual([]);
  });
  it('offers another read when the check fails, and hides the tree when access ended', async () => {
    previews = [refusal('XX000', 500), refusal('42501', 403)];
    await open();
    expect(shows('could not be read')).toBe(true);
    await press('Try again');
    expect(shows('An organization Admin with two-step sign-in is required.')).toBe(true);
    expect(button('North region')).toBeUndefined();
  });
});

describe('who covers a region on the phones', () => {
  const add = 'Add someone: Search by name';
  it('lists them, adds one by name and removes one', async () => {
    await mount();
    await press('North region');
    expect(shows('Campaign lead of Millbrook')).toBe(true);
    await type(add, 'méi');
    await press('Assign Mei Tran to North region');
    expect(calls('set_organization_group_role_anchor')[0]).toEqual({ p_organization_id: 'org-1', p_user_id: 'mei', p_role: 'vp', p_group_id: 'north', p_enabled: true });
    expect(shows('Mei Tran now covers North region.')).toBe(true);
    expect(port.announced).toContain('this person now covers this group.');
    await press('Remove Sam Osei from North region');
    expect(shows('Sam Osei no longer covers North region.')).toBe(true);
    expect(port.announced).toContain('this person no longer covers this group.');
    expect(port.announced.filter((line) => /Mei|Sam|North/u.test(line))).toEqual([]);
    expect(shows('Campaign lead of Millbrook')).toBe(false);
  });
  it('answers an assignment at the search, where the button was, and a removal on top', async () => {
    await mount();
    await press('North region');
    await type(add, 'mei');
    await press('Assign Mei Tran to North region');
    const at = (text: string) => host.textContent!.indexOf(text);
    expect(at('Mei Tran now covers North region.')).toBeGreaterThan(at('Add someone'));
    await press('Remove Sam Osei from North region');
    expect(at('Sam Osei no longer covers North region.')).toBeGreaterThan(-1);
    expect(at('Sam Osei no longer covers North region.')).toBeLessThan(at('Add someone'));
  });
  it('brings the answer into view, and again when the list read afterwards has moved it', async () => {
    const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, OUTCOME_LAYOUT_MS + 20); }); });
    await mount();
    await press('North region');
    await type(add, 'mei');
    const serve = port.rpc.getMockImplementation()!;
    let release = () => undefined as void;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_organization_group_role_anchors') await new Promise<void>((done) => { release = done; });
      return serve(name, args);
    });
    await press('Assign Mei Tran to North region');
    await settle();
    expect(port.broughtIntoView).toEqual(['Mei Tran now covers North region.']);
    await act(async () => { release(); });
    await flush();
    await settle();
    expect(port.broughtIntoView).toEqual(['Mei Tran now covers North region.', 'Mei Tran now covers North region.']);
    port.rpc.mockImplementation(serve);
    assignments = [refusal('42501', 403)];
    await press('Remove Sam Osei from North region');
    await settle();
    expect(port.broughtIntoView.at(-1)).toContain('Nothing changed.');
  });
  it('says someone already covers it when the answer to their assignment was lost', async () => {
    await mount();
    await press('North region');
    await type(add, 'mei');
    officers = officers.map((person) => (person.userId === 'mei' ? { ...person, groups: ['north'] } : person));
    assignments = [{ data: null, error: { code: '', message: 'Network request failed' }, status: 0 }];
    await press('Assign Mei Tran to North region');
    expect(shows('could not be confirmed')).toBe(true);
    expect(shows('Mei Tran already covers North region.')).toBe(true);
    expect(shows('matches that name')).toBe(false);
    expect(button('Remove Mei Tran from North region')).toBeDefined();
    await type(add, 'zed');
    expect(shows('No campaign lead or campaign chair of a campaign matches that name.')).toBe(true);
    expect(shows('already covers')).toBe(false);
  });
  it('offers no change to the Admin\'s own assignment or to two people who read the same', async () => {
    officers = [{ ...officers[0]!, userId: 'me' }, officers[1]!, { ...officers[1]!, userId: 'mei-2' }];
    await mount();
    await press('North region');
    expect(shows('Another Admin must change your own assignment.')).toBe(true);
    await type(add, 'mei');
    expect(host.textContent?.split('Someone else has the same name').length).toBe(3);
    expect([...host.querySelectorAll('button')].some((node) => /^(Assign|Remove) /u.test(node.getAttribute('aria-label') ?? ''))).toBe(false);
  });
  it('names the group above through which someone covers it', async () => {
    tree.north = [{ ...south, id: 'district', name: 'Harbor district' }];
    await mount();
    await press('North region');
    await press('Harbor district');
    expect(shows('Covers it through North region')).toBe(true);
    expect(button('Remove Sam Osei from North region / Harbor district')).toBeUndefined();
    await type(add, 'mei');
    expect(button('Assign Mei Tran to North region / Harbor district')).toBeDefined();
  });
  it('says a refused or unconfirmed change plainly and reads the list again', async () => {
    assignments = [refusal('42501', 403), refusal('XX000', 500)];
    await mount();
    await press('North region');
    await press('Remove Sam Osei from North region');
    expect(shows('Nothing changed.')).toBe(true);
    await press('Remove Sam Osei from North region');
    expect(shows('could not be confirmed')).toBe(true);
    expect(calls('list_organization_group_role_anchors')).toHaveLength(3);
  });
  it('reads in Spanish', async () => {
    await mount('es');
    await press('North region');
    expect(shows('Líderes de campaña y presidencias de campaña')).toBe(true);
    expect(shows('Líder de campaña de Millbrook')).toBe(true);
  });
});
