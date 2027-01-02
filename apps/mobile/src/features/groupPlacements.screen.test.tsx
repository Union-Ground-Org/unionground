// @vitest-environment jsdom
// #9491: on the phones an Admin places people in a department and sets what a
// region's chapters start from, inside Organization groups; a Coordinator or
// President places people from Your groups.
import { act, createElement as h, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

type Answer = { data: unknown; error: unknown; status?: number };
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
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
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => undefined }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ rpc: port.rpc }) }));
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

import { OrganizationGroupsScreen } from './OrganizationGroupsScreen';
import { StewardGroupDirectory } from './StewardGroupDirectory';

const row = (id: string, name: string, kind: string, level: string, chapterId: string | null = null) => ({ id, name, kind, level, chapterId });
const ok = (data: unknown): Answer => ({ data, error: null, status: 200 });
const refusal = (code: string, status = 400): Answer => ({ data: null, error: { code, message: 'refused', details: null, hint: null }, status });
const NAMES: Record<string, string> = { ana: 'Ana Ruiz', ben: 'Ben Ortiz', cleo: 'Cleo Park' };
const organization = { forms: ['grievance', 'overtime'], templates: ['call'], workload: [{ key: 'calls', label: 'Calls', visible: true }, { key: 'visits', label: 'Visits', visible: true }] };

let tree: Record<string, ReturnType<typeof row>[]>;
let here: string[];
let writes: Answer[];
let peopleAnswer: Answer | null;
let stored: Record<string, unknown>;
let settingsAnswer: Answer | null;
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
  const node = [...host.querySelectorAll('input')].find((input) => input.getAttribute('aria-label') === label);
  if (!node) throw new Error(`Missing field "${label}"`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}
async function search(value: string, language: 'en' | 'es' = 'en') {
  await type(language === 'en' ? 'Add someone: Search by name' : 'Añadir a alguien: Buscar por nombre', value);
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  await flush();
}
async function mount({ language = 'en', role = 'admin', whole = true, screen = OrganizationGroupsScreen }: { language?: 'en' | 'es'; role?: string; whole?: boolean; screen?: () => ReactNode } = {}) {
  port.app = {
    mode: 'authenticated', session: { user: { id: 'me' }, access_token: 'tok' }, organizationID: 'org-1', dashboard: { member: { id: 'me', chapterID: 'north', language } },
    chapterMemberships: [], authorizedRoles: [role], organizationRoles: whole ? [role] : [], chapterRoles: whole ? [] : [role], chosenStaffRole: role, locked: false, assuranceUnavailable: false,
    sessionRestricted: false, sessionRestrictionPending: false, privacyCovered: false, refreshing: false, resumeDraftReads: { dashboard: true, memberships: true, staff: true }, memberLanguage: language, refresh: async () => undefined,
  };
  await act(async () => { root.render(h(screen)); });
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  tree = {
    top: [row('region', 'North region', 'Region', 'above'), row('north', 'Northgate', 'chapter', 'chapter', 'n')], region: [],
    north: [row('depot', 'Depot', 'unit', 'unit')], depot: [row('fleet', 'Fleet', 'department', 'inside')], fleet: [],
  };
  here = ['ana']; writes = []; peopleAnswer = null; stored = {}; settingsAnswer = null;
  port.uuidIndex = 0; port.announced = []; port.broughtIntoView = [];
  port.rpc.mockReset();
  port.rpc.mockImplementation(async (name, args) => {
    const parent = args.p_parent_id as string | null;
    if (name === 'list_admin_organization_group_children') {
      return ok({ items: parent ? tree[parent] ?? [] : [row('top', 'Harbor Union', 'union', 'top')], hasMore: false, canAdd: ['north', 'depot', 'fleet'].includes(parent ?? ''), canArrange: ['top', 'region'].includes(parent ?? '') });
    }
    if (name === 'list_nested_organization_group_children') return ok({ items: parent ? [] : [{ id: 'fleet', parentId: null, name: 'Fleet', kind: 'department' }], hasMore: false });
    if (name === 'list_organization_group_role_anchors') return ok({ groups: [], officers: [] });
    if (name === 'get_group_placements') {
      if (peopleAnswer) return peopleAnswer;
      const find = args.p_find as string | null, offset = args.p_offset as number;
      const listed = find ? Object.keys(NAMES).filter((id) => NAMES[id]!.toLowerCase().includes(find.toLowerCase())) : here;
      return ok({
        groupId: args.p_group_id, places: true, total: listed.length, hasMore: listed.length > offset + 25, within: { name: 'Depot', kind: 'unit' }, moveTo: [{ id: 'night', path: 'Fleet / Night crew' }],
        people: listed.slice(offset, offset + 25).map((id) => ({ userId: id, name: NAMES[id] ?? null, here: here.includes(id), sameName: false, also: id === 'ana' ? ['Night crew', 'Volunteers'] : [] })),
      });
    }
    if (name === 'set_group_placement') {
      const answer = writes.shift();
      if (answer) return answer;
      const id = args.p_user_id as string;
      here = args.p_to_group_id === 'fleet' ? [...here, id] : here.filter((other) => other !== id);
      return ok({ userId: id, changed: true });
    }
    if (name === 'get_organization_group_settings') {
      return settingsAnswer ?? ok({
        released: true, groupId: args.p_group_id, defaults: stored, organization, inherited: organization, inheritedFrom: { workload: 'National' },
        formChoices: [{ key: 'grievance', labelEn: 'Issue', labelEs: 'Asunto' }, { key: 'overtime', labelEn: 'Overtime', labelEs: 'Horas extra' }], templateChoices: [{ key: 'call', labelEn: 'Call a worker', labelEs: 'Llamar a un trabajador' }],
      });
    }
    if (name === 'set_organization_group_settings') {
      const answer = writes.shift();
      if (answer) return answer;
      stored = args.p_defaults as Record<string, unknown>;
      return ok({ released: true, groupId: args.p_group_id, defaults: stored });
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
  vi.useRealTimers();
});

async function openFleet() {
  for (const name of ['Northgate', 'Depot', 'Fleet']) {
    expect(shows('People in this group')).toBe(false);
    await press(name);
  }
}

describe('people in a department on the phones', () => {
  it('opens inside a department, and adds somebody from the unit by name', async () => {
    await mount();
    await openFleet();
    expect(shows('Ana Ruiz')).toBe(true);
    expect(shows('Also in Night crew and Volunteers')).toBe(true);
    expect(shows("You can add people who are in Depot. They get this group's notices. Who can see their issues does not change.")).toBe(true);
    await search('ana');
    expect(shows('Already in this group')).toBe(true);
    await search('ben');
    await press('Add Ben Ortiz to Fleet');
    expect(calls('set_group_placement')).toEqual([{ p_selected_hat: 'admin', p_expected_organization_id: 'org-1', p_user_id: 'ben', p_from_group_id: null, p_to_group_id: 'fleet' }]);
    expect(shows('Ben Ortiz is now in Fleet.')).toBe(true);
    // Drawn with the names; said without them.
    expect(port.announced).toContain('this person is now in this group.');
    expect(port.announced.filter((line) => /Ben|Fleet/u.test(line))).toEqual([]);
    expect(button('Take Ben Ortiz out of Fleet')).toBeDefined();
    // It stands at the top of the card, above a long list and the search.
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(port.broughtIntoView).toEqual(['Ben Ortiz is now in Fleet.']);
  });

  it('moves somebody once a group is chosen, and takes somebody out', async () => {
    here = ['ana', 'ben'];
    await mount();
    await openFleet();
    await press('Move Ana Ruiz');
    const confirm = [...host.querySelectorAll('button')].filter((node) => node.textContent === 'Move Ana Ruiz').at(-1)!;
    expect(confirm.disabled).toBe(true);
    expect(confirm.getAttribute('data-reason')).toBe('Choose where they go.');
    await press('Fleet / Night crew');
    await act(async () => { [...host.querySelectorAll('button')].filter((node) => node.textContent === 'Move Ana Ruiz').at(-1)!.click(); });
    await flush();
    expect(calls('set_group_placement').at(-1)).toMatchObject({ p_user_id: 'ana', p_from_group_id: 'fleet', p_to_group_id: 'night' });
    expect(shows('Ana Ruiz is now in Fleet / Night crew.')).toBe(true);
    await press('Take Ben Ortiz out of Fleet');
    expect(shows('Ben Ortiz is no longer in Fleet.')).toBe(true);
    expect(port.announced).toContain('this person is no longer in this group.');
    expect(shows('No one is in this group yet.')).toBe(true);
  });

  it.each([
    ['en', refusal('PT409', 409), 'Nothing changed. The person or this group changed'], ['es', refusal('22023'), 'No cambió nada. La persona o este grupo cambió'],
    ['en', { data: null, error: { message: 'gateway' }, status: 502 }, 'The change could not be confirmed.'], ['es', { data: null, error: { message: 'gateway' }, status: 502 }, 'No se pudo confirmar el cambio.'],
  ] as const)('says what a refusal or a lost answer means and reads the list again (%s)', async (language, answer, words) => {
    await mount({ language });
    for (const name of ['Northgate', 'Depot', 'Fleet']) await press(name);
    await search('ben', language);
    writes = [answer];
    const reads = calls('get_group_placements').length;
    await press(language === 'en' ? 'Add Ben Ortiz to Fleet' : 'Añadir a Ben Ortiz a Fleet');
    expect(shows(words)).toBe(true);
    expect(calls('get_group_placements').length).toBeGreaterThan(reads);
  });

  it('shows nothing on an older server or without the reach, and offers another try after a failure', async () => {
    for (const answer of [refusal('PGRST202', 404), refusal('42501', 403), ok({ groupId: 'fleet', places: false })]) {
      peopleAnswer = answer;
      await mount();
      await openFleet();
      expect(shows('People in this group')).toBe(false);
      await act(async () => { root.render(null); });
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
    peopleAnswer = { data: null, error: { message: 'gateway' }, status: 502 };
    await mount();
    await openFleet();
    expect(shows('The people in this group could not be read. Try again.')).toBe(true);
    peopleAnswer = null;
    await press('Try again');
    expect(shows('Ana Ruiz')).toBe(true);
  });

  it('pages a long list and steps back when the last page empties', async () => {
    here = Array.from({ length: 26 }, (_, index) => `p${index}`);
    await mount();
    await openFleet();
    await press('Next');
    expect(shows('Page 2')).toBe(true);
    await press('Take Name not available out of Fleet');
    expect(shows('Page 2')).toBe(false);
    expect([...host.querySelectorAll('button')].filter((node) => node.textContent === 'Take out')).toHaveLength(25);
  });

  it.each([['coordinator', true, true], ['vp', true, true], ['admin', false, true], ['admin', true, false], ['steward', true, true], ['advisor', true, true]] as const)('in Your groups for %s (whole organization: %s)', async (role, whole, listed) => {
    await mount({ role, whole, screen: () => h(StewardGroupDirectory, { chapterAdmin: role === 'admin' }) });
    expect(shows('Your groups')).toBe(listed);
    if (!listed) return;
    await press('Browse groups');
    await press('Fleet');
    const placing = ['coordinator', 'vp', 'admin'].includes(role);
    expect(shows('People in this group')).toBe(placing);
    expect(calls('get_group_placements').map((args) => args.p_selected_hat)).toEqual(placing ? [role] : []);
  });
});

describe("a region's own settings on the phones", () => {
  const TITLE = 'Settings its campaigns start from';
  it('says where each setting comes from and saves one with what was read', async () => {
    stored = { templates: ['call'] };
    await mount();
    await press('North region');
    expect(shows(TITLE)).toBe(true);
    expect([shows('Comes from the organization'), shows('Set in this group'), shows('Comes from National')]).toEqual([true, true, true]);
    await press('Change Forms');
    await press('Overtime: Shown');
    expect(button('Overtime: Hidden')).toBeDefined();
    await press('Save');
    expect(calls('set_organization_group_settings')).toEqual([{ p_selected_hat: 'admin', p_expected_organization_id: 'org-1', p_group_id: 'region', p_defaults: { templates: ['call'], forms: ['grievance'] }, p_previous: { templates: ['call'] } }]);
    expect(shows('Forms saved for North region.')).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(port.broughtIntoView).toEqual(['Forms saved for North region.']);
    await press('Stop setting Forms here');
    // The group's name is drawn, never said by itself.
    expect(shows('Forms is no longer set in North region.')).toBe(true);
    expect(port.announced).toEqual(expect.arrayContaining(['Forms saved for this group.', 'Forms is no longer set in this group.']));
    expect(port.announced.filter((line) => line.includes('North'))).toEqual([]);
    expect(calls('set_organization_group_settings').at(-1)).toMatchObject({ p_defaults: { templates: ['call'] }, p_previous: { templates: ['call'], forms: ['grievance'] } });
  });

  it('keeps the choices after a refusal and saves them over what is stored now', async () => {
    await mount();
    await press('North region');
    await press('Change Workload categories');
    await type('Calls: category name', '');
    await press('Save');
    expect(shows('Give every category a name of up to 80 characters')).toBe(true);
    await press('Cancel');
    await press('Change Forms');
    await press('Overtime: Shown');
    writes = [refusal('PT409', 409)];
    stored = { templates: [] };
    await press('Save');
    expect(shows('Someone else changed these settings. Nothing was saved.')).toBe(true);
    expect(button('Overtime: Hidden')).toBeDefined();
    await press('Save');
    expect(calls('set_organization_group_settings').at(-1)).toMatchObject({ p_defaults: { templates: [], forms: ['grievance'] }, p_previous: { templates: [] } });
    expect(shows('Forms saved for North region.')).toBe(true);
  });

  it('brings the settings that stay up to date with what the organization has now', async () => {
    const outdated = { forms: ['retired', 'overtime'], workload: [{ key: 'gone', label: 'Gone', visible: true }, { key: 'visits', label: 'Home visits', visible: true }] };
    const workload = [{ key: 'visits', label: 'Home visits', visible: true }, { key: 'calls', label: 'Calls', visible: true }];
    stored = outdated;
    await mount();
    await press('North region');
    await press('Change Workload categories');
    await press('Save');
    expect(calls('set_organization_group_settings').at(-1)).toMatchObject({ p_defaults: { forms: ['overtime'], workload }, p_previous: outdated });
    await press('Stop setting Workload categories here');
    expect(calls('set_organization_group_settings').at(-1)?.p_defaults).toEqual({ forms: ['overtime'] });
  });

  it('adds what the organization added while a setting was open, and keeps what was typed', async () => {
    await mount();
    await press('North region');
    await press('Change Workload categories');
    await type('Calls: category name', 'Phone calls');
    writes = [refusal('22023', 400)];
    const mail = { key: 'mail', label: 'Mail', visible: true };
    settingsAnswer = ok({
      released: true, groupId: 'region', defaults: {}, organization: { ...organization, workload: [organization.workload[0], mail] }, inherited: organization, inheritedFrom: {}, formChoices: [], templateChoices: [],
    });
    await press('Save');
    await press('Mail: Shown');
    await press('Save');
    expect(calls('set_organization_group_settings').at(-1)?.p_defaults).toEqual({ workload: [{ key: 'calls', label: 'Phone calls', visible: true }, { ...mail, visible: false }] });
  });

  it('holds a save that hides every category, and sends a new order', async () => {
    await mount();
    await press('North region');
    await press('Change Workload categories');
    await press('Calls: Shown');
    await press('Visits: Shown');
    await press('Save');
    expect(shows('Keep at least one workload category visible.')).toBe(true);
    expect(calls('set_organization_group_settings')).toEqual([]);
    await press('Visits: Hidden');
    await press('Move Visits up');
    await press('Save');
    expect(calls('set_organization_group_settings')[0]).toMatchObject({ p_defaults: { workload: [{ key: 'visits', label: 'Visits', visible: true }, { key: 'calls', label: 'Calls', visible: false }] } });
  });

  it('shows nothing while held or on an older server, and offers another try after a failure', async () => {
    for (const answer of [ok({ released: false }), refusal('PGRST202', 404)]) {
      settingsAnswer = answer;
      await mount();
      await press('North region');
      expect(shows(TITLE)).toBe(false);
      await act(async () => { root.render(null); });
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
    }
    settingsAnswer = { data: null, error: { message: 'gateway' }, status: 502 };
    await mount();
    await press('North region');
    expect(shows('The settings of this group could not be read. Try again.')).toBe(true);
    settingsAnswer = null;
    await press('Try again');
    expect(shows('A campaign that sets its own keeps it.')).toBe(true);
  });
});
