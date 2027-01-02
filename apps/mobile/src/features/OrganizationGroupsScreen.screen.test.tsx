// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { syncResumeDraftContext, type ResumeDraftReads } from '../lib/resumeDraftHolder';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import type { AdminOrganizationGroup, AdminOrganizationGroupPage } from '../services/organizationGroups';

type AppState = {
  mode: 'authenticated' | 'booting' | 'signedOut';
  session: { user: { id: string }; access_token: string } | null;
  organizationID: string | null;
  dashboard: { member: { id: string; chapterID: string | null; language: 'en' | 'es' } } | null;
  chapterMemberships: { chapterID: string; organizationID: string | null; selected: boolean }[];
  authorizedRoles: string[];
  organizationRoles: string[];
  chapterRoles: string[];
  chosenStaffRole: string | null;
  locked: boolean;
  assuranceUnavailable: boolean;
  sessionRestricted: boolean;
  refreshing: boolean;
  resumeDraftReads: ResumeDraftReads;
  memberLanguage: 'en' | 'es';
  refresh: () => Promise<void>;
};

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const port = vi.hoisted(() => ({
  app: {
    mode: 'authenticated',
    session: { user: { id: 'admin-1' }, access_token: 'tok-1' },
    organizationID: 'org-1',
    dashboard: { member: { id: 'admin-1', chapterID: null, language: 'en' } },
    chapterMemberships: [],
    authorizedRoles: ['admin'],
    organizationRoles: ['admin'],
    chapterRoles: [],
    chosenStaffRole: 'admin',
    locked: false,
    assuranceUnavailable: false,
    sessionRestricted: false,
    refreshing: false,
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    memberLanguage: 'en',
    refresh: async () => undefined,
  } as AppState,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
  writerCheck: vi.fn<() => Promise<'current' | 'changed' | 'unavailable'>>(),
  failNextSessionRead: false,
  uuidIndex: 0,
  announcements: [] as string[],
}));

vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const box = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    View: box,
    Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => createElement('span', { role: accessibilityRole }, children),
    TextInput: ({
      value,
      onChangeText,
      accessibilityLabel,
      editable = true,
    }: {
      value?: string;
      onChangeText?: (text: string) => void;
      accessibilityLabel?: string;
      editable?: boolean;
    }) => createElement('input', {
      'aria-label': accessibilityLabel,
      value: value ?? '',
      readOnly: !editable,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
    StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 },
    Platform: { OS: 'ios', select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default },
    NativeModules: {},
  };
});

vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));

vi.mock('expo-crypto', () => ({
  randomUUID: () => `11111111-1111-4111-8111-${String(++port.uuidIndex).padStart(12, '0')}`,
}));

vi.mock('../state/AppProvider', () => ({
  useApp: () => {
    syncResumeDraftContext(port.app);
    return port.app;
  },
}));

vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => new Proxy({ appearance: 'light' as const }, {
    get: (target, key) => (key in target ? target[key as keyof typeof target] : '#111111'),
  }),
}));

vi.mock('../components/Text', async () => {
  const { Text, TextInput } = await import('react-native');
  return { Text, TextInput };
});

vi.mock('../components/keyboardRevealBlocks', () => ({
  useScreenKeyboardRevealBlocks: () => ({
    block: () => ({
      block: {},
      field: {},
      fieldFor: () => ({}),
      docked: false,
      dockedField: null,
      hiddenWhileDocked: {},
    }),
    relay: null,
  }),
}));

vi.mock('../components/KeyboardActionDock', async () => {
  const { createElement } = await import('react');
  return {
    ActionsWithDock: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  };
});

vi.mock('../components/LengthCounter', () => ({
  LengthCounter: () => null,
}));

vi.mock('../lib/announce', () => ({
  useAccessibilityAnnouncementQueue: () => (text: string) => { port.announcements.push(text); },
}));

vi.mock('../lib/useBusinessWriter', async () => {
  const { useMemo, useRef } = await import('react');
  return {
    useBusinessWriter: () => useMemo(() => ({
      userId: port.app.session?.user.id ?? null,
      client: async () => {
        if (port.failNextSessionRead) {
          port.failNextSessionRead = false;
          throw new WriterSessionChanged();
        }
        return { rpc: port.rpc };
      },
      session: async () => port.app.session,
      check: () => port.writerCheck(),
    }), [port.app.session?.user.id, port.app.organizationID]),
    useBusinessRequests: (_writer: object, scope: unknown) => {
      const generation = useRef({ scope, id: 0 });
      if (generation.current.scope !== scope) {
        generation.current = { scope, id: generation.current.id + 1 };
      }
      return {
        capture: () => {
          const captured = generation.current.id;
          return { isCurrent: () => generation.current.id === captured };
        },
      };
    },
  };
});

vi.mock('../components/ui', async () => {
  const { createElement } = await import('react');
  return {
    Screen: ({
      children,
      onRefresh,
      refreshing = false,
    }: {
      children?: ReactNode;
      onRefresh?: () => void;
      refreshing?: boolean;
    }) => createElement(
      'main',
      { 'data-refreshing': String(refreshing) },
      onRefresh
        ? createElement('button', { type: 'button', 'aria-label': 'Refresh screen', onClick: () => onRefresh() }, 'Refresh')
        : null,
      children,
    ),
    Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
    Heading: ({ children, level = 1 }: { children?: ReactNode; level?: number }) => createElement(`h${level}`, null, children),
    Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => createElement('p', { role: accessibilityRole }, children),
    Notice: ({ children }: { children?: ReactNode }) => createElement('p', { role: 'alert' }, children),
    StateMessage: ({ title, body }: { title: string; body: string }) => createElement('div', null, createElement('h3', null, title), createElement('p', null, body)),
    ButtonRow: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    Button: ({
      label,
      onPress,
      disabled = false,
      disabledReason,
      busy = false,
    }: {
      label: string;
      onPress: () => void;
      disabled?: boolean;
      disabledReason?: string;
      busy?: boolean;
    }) => createElement('button', {
      type: 'button',
      disabled: disabled || busy,
      'data-reason': disabled && !busy ? disabledReason ?? '' : '',
      onClick: () => { if (!disabled && !busy) onPress(); },
    }, label),
  };
});

// Their own cases are in organizationGroupsArrange.screen.test.tsx (#9491).
vi.mock('./ChapterMoveView', () => ({ ChapterMoveView: () => null }));
vi.mock('./GroupOfficersCard', () => ({ GroupOfficersCard: () => null }));

import { OrganizationGroupsScreen } from './OrganizationGroupsScreen';

const rootGroup: AdminOrganizationGroup = { id: 'g-org', name: 'Harbor Union', kind: 'union' };
const chapterGroup: AdminOrganizationGroup = { id: 'g-chapter', name: 'North Campaign', kind: 'chapter' };
const southChapterGroup: AdminOrganizationGroup = { id: 'g-south', name: 'South Campaign', kind: 'chapter' };
const unitGroup: AdminOrganizationGroup = { id: 'g-unit', name: 'Fleet Unit', kind: 'unit' };

function makeTreeHandler(extraChildren: Record<string, AdminOrganizationGroup[]> = {}) {
  const tree: Record<string, { items: AdminOrganizationGroup[]; canAdd: boolean }> = {
    root: { items: [rootGroup], canAdd: false },
    [rootGroup.id]: { items: [chapterGroup, southChapterGroup], canAdd: false },
    [chapterGroup.id]: { items: [unitGroup, ...(extraChildren[chapterGroup.id] ?? [])], canAdd: true },
    [southChapterGroup.id]: { items: [...(extraChildren[southChapterGroup.id] ?? [])], canAdd: true },
    [unitGroup.id]: { items: [...(extraChildren[unitGroup.id] ?? [])], canAdd: true },
  };
  return async (name: string, args: Record<string, unknown>) => {
    if (name === 'list_admin_organization_group_children') {
      const parentId = (args.p_parent_id as string | null) ?? 'root';
      const entry = tree[parentId] ?? { items: [], canAdd: true };
      const page: AdminOrganizationGroupPage = { items: entry.items, hasMore: false, canAdd: entry.canAdd };
      return { data: page, error: null, status: 200 };
    }
    if (name === 'create_organization_group') {
      const parentId = args.p_parent_id as string;
      const created = {
        id: args.p_group_id as string,
        parentId,
        name: args.p_name as string,
        kind: args.p_kind as string,
      };
      const entry = tree[parentId] ?? { items: [], canAdd: true };
      if (!entry.items.some((item) => item.id === created.id)) {
        entry.items = [...entry.items, { id: created.id, name: created.name, kind: created.kind }];
        tree[parentId] = entry;
      }
      return { data: created, error: null, status: 200 };
    }
    throw new Error(`Unexpected RPC ${name}`);
  };
}

let host: HTMLDivElement;
let root: Root;

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll('button')).find((button) => button.textContent === label);
}

function inputByLabel(label: string): HTMLInputElement | undefined {
  return Array.from(host.querySelectorAll('input')).find((input) => input.getAttribute('aria-label') === label);
}

async function flush() {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

async function clickButton(label: string) {
  const button = buttonByLabel(label);
  if (!button) throw new Error(`Missing button "${label}" in:\n${host.textContent}`);
  await act(async () => { button.click(); });
  await flush();
}

async function typeInto(label: string, value: string) {
  const input = inputByLabel(label);
  if (!input) throw new Error(`Missing input "${label}" in:\n${host.textContent}`);
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  await act(async () => {
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function mountScreen() {
  await act(async () => {
    root.render(h(OrganizationGroupsScreen));
  });
  await flush();
}

function makeAdminApp(overrides: Partial<AppState> = {}): AppState {
  const userId = overrides.session?.user.id ?? 'admin-1';
  const language = overrides.memberLanguage ?? 'en';
  return {
    mode: 'authenticated',
    session: { user: { id: userId }, access_token: `tok-${userId}` },
    organizationID: 'org-1',
    dashboard: { member: { id: userId, chapterID: null, language } },
    chapterMemberships: [],
    authorizedRoles: ['admin'],
    organizationRoles: ['admin'],
    chapterRoles: [],
    chosenStaffRole: 'admin',
    locked: false,
    assuranceUnavailable: false,
    sessionRestricted: false,
    refreshing: false,
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    memberLanguage: language,
    refresh: async () => undefined,
    ...overrides,
  };
}

function bootingApp(current: AppState): AppState {
  return {
    ...current,
    mode: 'booting',
    dashboard: null,
    chapterMemberships: [],
    authorizedRoles: [],
    organizationRoles: [],
    chapterRoles: [],
    chosenStaffRole: null,
    resumeDraftReads: { dashboard: false, memberships: false, staff: false },
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  port.app = makeAdminApp();
  port.uuidIndex = 0;
  port.failNextSessionRead = false;
  port.announcements = [];
  port.writerCheck.mockReset();
  port.writerCheck.mockResolvedValue('current');
  port.rpc.mockReset();
  port.rpc.mockImplementation(makeTreeHandler());
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  host.remove();
});

describe('OrganizationGroupsScreen', () => {
  it('browses nested groups with breadcrumbs and adds a custom nested group inside a campaign', async () => {
    await mountScreen();
    expect(host.textContent).toContain('Open a campaign or a group inside it before adding a group.');
    expect(inputByLabel('Group name')).toBeUndefined();

    await clickButton('Harbor Union');
    expect(buttonByLabel('North Campaign')).toBeTruthy();
    expect(inputByLabel('Group name')).toBeUndefined();

    await clickButton('North Campaign');
    expect(buttonByLabel('All groups')).toBeTruthy();
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
    expect(buttonByLabel('Fleet Unit')).toBeTruthy();
    expect(inputByLabel('Group name')).toBeTruthy();

    await typeInto('Group name', '  Night operations  ');
    await typeInto('Group kind', '  Shift  ');
    await clickButton('Add group');

    expect(host.textContent).toContain('Group added: Night operations.');
    // The group's name is drawn, never said by itself.
    expect(port.announcements).toContain('Group added.');
    expect(port.announcements.filter((line) => line.includes('Night'))).toEqual([]);
    expect(buttonByLabel('Night operations')).toBeTruthy();
    expect(inputByLabel('Group name')?.value).toBe('');
    expect(inputByLabel('Group kind')?.value).toBe('');

    const createCall = port.rpc.mock.calls.find(([name]) => name === 'create_organization_group');
    expect(createCall?.[1]).toEqual({
      p_selected_hat: 'admin',
      p_expected_organization_id: 'org-1',
      p_group_id: '11111111-1111-4111-8111-000000000001',
      p_parent_id: chapterGroup.id,
      p_name: 'Night operations',
      p_kind: 'Shift',
    });

    await clickButton('Fleet Unit');
    expect(host.textContent).toContain('No groups here yet');

    await clickButton('All groups');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
  });

  it('refuses invalid names including invisible/bidi characters before dispatching', async () => {
    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');

    await typeInto('Group name', 'Bad\u202EName');
    await typeInto('Group kind', 'Shift');
    const addButton = buttonByLabel('Add group');
    expect(addButton?.disabled).toBe(true);
    expect(addButton?.getAttribute('data-reason')).toContain('letter or number');
    expect(port.rpc.mock.calls.some(([name]) => name === 'create_organization_group')).toBe(false);
  });

  it('locks the draft on an uncertain save and retries with the exact same group id', async () => {
    const baseHandler = makeTreeHandler();
    let createCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_organization_group' && ++createCalls === 1) {
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', '  Night operations  ');
    await typeInto('Group kind', '  Shift  ');
    await clickButton('Add group');

    expect(host.textContent).toContain('The save could not be confirmed.');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(inputByLabel('Group kind')?.readOnly).toBe(true);
    expect(buttonByLabel('All groups')?.disabled).toBe(true);
    expect(buttonByLabel('Retry save')?.disabled).toBe(false);

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
  });

  it('keeps an uncertain group key across pre-dispatch WriterSessionChanged refusal and explicit Discard releases it', async () => {
    const baseHandler = makeTreeHandler();
    let createCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_organization_group' && ++createCalls === 1) {
        await baseHandler(name, args);
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');

    // Pre-dispatch WriterSessionChanged conceals page/trail/editor and holds the original key.
    port.failNextSessionRead = true;
    await clickButton('Retry save');
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('North Campaign');
    expect(buttonByLabel('Retry save')).toBeUndefined();

    // Recovery from root restores locked Retry save + Discard with the same key.
    await clickButton('Try again');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')).toBeTruthy();
    expect(buttonByLabel('Discard')).toBeTruthy();

    await clickButton('Discard');
    expect(inputByLabel('Group name')?.readOnly).toBe(false);
    expect(inputByLabel('Group name')?.value).toBe('');

    await typeInto('Group name', 'Morning operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[0]![1].p_group_id).toBe('11111111-1111-4111-8111-000000000001');
    expect(writes[1]![1].p_group_id).toBe('11111111-1111-4111-8111-000000000002');
  });

  it.each([
    ['chapterless', makeAdminApp()],
    ['chaptered', makeAdminApp({
      dashboard: { member: { id: 'admin-1', chapterID: 'chapter-1', language: 'en' } },
      chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }],
    })],
  ])('preserves parent and unconfirmed save across same-login foreground revalidation (%s admin), concealed until parent re-read', async (_label, signedInState) => {
    port.app = signedInState;
    const baseHandler = makeTreeHandler();
    let createCalls = 0;
    let holdParentRead: Deferred<{ data: unknown; error: unknown; status?: number }> | null = null;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && args.p_parent_id === chapterGroup.id && holdParentRead) {
        return holdParentRead.promise;
      }
      if (name === 'create_organization_group' && ++createCalls === 1) {
        await baseHandler(name, args);
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    port.app = bootingApp(signedInState);
    await mountScreen();
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(host.textContent).not.toContain('Night operations');

    holdParentRead = deferred();
    port.app = signedInState;
    await mountScreen();
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(host.textContent).not.toContain('Night operations');

    const parentResponse = await baseHandler('list_admin_organization_group_children', { p_parent_id: chapterGroup.id });
    const pendingRead = holdParentRead;
    holdParentRead = null;
    await act(async () => { pendingRead.resolve(parentResponse); });
    await flush();

    expect(host.textContent).toContain('North Campaign');
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')).toBeTruthy();

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
  });

  it('settles an in-flight save while unmounted during foreground revalidation', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    const baseHandler = makeTreeHandler();
    let inFlight = deferred<{ data: unknown; error: unknown; status?: number }>();
    let createCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_organization_group' && ++createCalls === 1) return inFlight.promise;
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');

    port.app = bootingApp(signedInState);
    await mountScreen();
    await act(async () => {
      inFlight.resolve({ data: null, error: { code: '', message: 'connection reset' }, status: 0 });
    });
    await flush();

    port.app = signedInState;
    await mountScreen();
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');

    inFlight = deferred();
    createCalls = 0;
    await typeInto('Group name', 'Evening crew');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');

    port.app = bootingApp(signedInState);
    await mountScreen();
    const createdResponse = await baseHandler('create_organization_group', {
      p_group_id: '11111111-1111-4111-8111-000000000002',
      p_parent_id: chapterGroup.id,
      p_name: 'Evening crew',
      p_kind: 'Shift',
    });
    await act(async () => { inFlight.resolve(createdResponse); });
    await flush();

    port.app = signedInState;
    await mountScreen();
    expect(buttonByLabel('Evening crew')).toBeTruthy();
    expect(inputByLabel('Group name')?.value).toBe('');
    expect(buttonByLabel('Retry save')).toBeUndefined();
  });

  it('pins a failed parent restore until that exact parent re-reads and retires held work on account/org change or authoritative read refusal', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    const baseHandler = makeTreeHandler();
    let createCalls = 0;
    let failUnitReadOnce = false;
    let refuseReads = false;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && refuseReads) {
        return {
          data: null,
          error: attachBusinessRpcProvenance({ code: '42501', message: 'denied', details: null, hint: null }, 403),
          status: 403,
        };
      }
      if (name === 'list_admin_organization_group_children' && args.p_parent_id === unitGroup.id && failUnitReadOnce) {
        failUnitReadOnce = false;
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      if (name === 'create_organization_group' && ++createCalls === 1) {
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    await typeInto('Group name', 'Pinned draft');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');

    port.app = bootingApp(signedInState);
    await mountScreen();
    failUnitReadOnce = true;
    port.app = signedInState;
    await mountScreen();
    expect(host.textContent).toContain('The groups could not be read. Try again.');
    expect(buttonByLabel('All groups')).toBeUndefined();
    expect(buttonByLabel('North Campaign')).toBeUndefined();

    await clickButton('Try again');
    expect(host.textContent).toContain('Fleet Unit');
    expect(inputByLabel('Group name')?.value).toBe('Pinned draft');

    // Account change retires held draft.
    port.app = bootingApp(signedInState);
    await mountScreen();
    port.app = makeAdminApp({ session: { user: { id: 'admin-2' }, access_token: 'tok-2' } });
    await mountScreen();
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
    expect(host.textContent).not.toContain('Pinned draft');

    // Authoritative read refusal retires held draft for the same user/org.
    createCalls = 0;
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Refused draft');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    port.app = bootingApp(port.app);
    await mountScreen();
    refuseReads = true;
    port.app = makeAdminApp({ session: { user: { id: 'admin-2' }, access_token: 'tok-2' } });
    await mountScreen();
    refuseReads = false;
    await clickButton('Try again');
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    expect(inputByLabel('Group name')?.value).toBe('');
    expect(buttonByLabel('Retry save')).toBeUndefined();
  });

  it('preserves an editable or definitively refused draft across Next and Previous paging under the same parent', async () => {
    const extraUnit: AdminOrganizationGroup = { id: 'g-unit-2', name: 'Harbor Unit', kind: 'unit' };
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children') {
        const parentId = args.p_parent_id as string | null;
        const afterId = args.p_after_id as string | null;
        if (parentId === null) return { data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === rootGroup.id) return { data: { items: [chapterGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === chapterGroup.id) {
          return {
            data: afterId
              ? { items: [extraUnit], hasMore: false, canAdd: true }
              : { items: [unitGroup], hasMore: true, canAdd: true },
            error: null,
            status: 200,
          };
        }
      }
      if (name === 'create_organization_group') {
        return {
          data: null,
          error: attachBusinessRpcProvenance({ code: '22023', message: 'invalid', details: null, hint: null }, 400),
          status: 400,
        };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');

    await clickButton('Next');
    expect(buttonByLabel('Harbor Unit')).toBeTruthy();
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group kind')?.value).toBe('Shift');

    await clickButton('Add group');
    expect(host.textContent).toContain('Use a name and kind within the stated limits');
    await clickButton('Previous');
    expect(buttonByLabel('Fleet Unit')).toBeTruthy();
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(host.textContent).toContain('Use a name and kind within the stated limits');
  });

  it('shows failed reads as errors with Try again rather than an empty state', async () => {
    const baseHandler = makeTreeHandler();
    let reads = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && ++reads === 1) {
        return {
          data: null,
          error: { code: 'PGRST202', message: 'not found', details: null, hint: null },
          status: 404,
        };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    expect(host.textContent).toContain('Group management is not available on this app yet.');
    expect(host.textContent).not.toContain('There are no groups here yet.');

    await clickButton('Try again');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
  });

  it('pages siblings with Next and Previous cursors', async () => {
    port.rpc.mockImplementation(async (_name, args) => {
      const after = args.p_after_id as string | null;
      return {
        data: {
          items: [after ? chapterGroup : rootGroup],
          hasMore: !after,
          canAdd: false,
        },
        error: null,
        status: 200,
      };
    });

    await mountScreen();
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
    expect(host.textContent).toContain('Page 1');

    await clickButton('Next');
    expect(buttonByLabel('North Campaign')).toBeTruthy();
    expect(host.textContent).toContain('Page 2');
    expect(port.rpc).toHaveBeenLastCalledWith('list_admin_organization_group_children', expect.objectContaining({
      p_parent_id: null,
      p_after_id: rootGroup.id,
    }));

    await clickButton('Previous');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
  });

  it('refreshes the current parent and cursor on pull-to-refresh', async () => {
    const extra: Record<string, AdminOrganizationGroup[]> = {};
    const baseHandler = makeTreeHandler();
    port.rpc.mockImplementation(async (name, args) => {
      const result = await baseHandler(name, args);
      const page = result.data as AdminOrganizationGroupPage;
      const parentId = (args.p_parent_id as string | null) ?? 'root';
      return {
        ...result,
        data: { ...page, items: [...page.items, ...(extra[parentId] ?? [])] },
      };
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');

    extra[chapterGroup.id] = [{ id: 'g-remote', name: 'Day shift', kind: 'shift' }];
    await clickButton('Refresh');
    expect(buttonByLabel('Day shift')).toBeTruthy();
    expect(port.rpc).toHaveBeenLastCalledWith('list_admin_organization_group_children', expect.objectContaining({
      p_parent_id: chapterGroup.id,
      p_after_id: null,
    }));
  });

  it('discards late answers when the expected organization changes', async () => {
    const held = deferred<{ data: unknown; error: unknown; status?: number }>();
    port.rpc.mockImplementation((_name, args) => {
      if (args.p_expected_organization_id === 'org-1') return held.promise;
      return Promise.resolve({
        data: { items: [{ id: 'g-org-2', name: 'Second Union', kind: 'union' }], hasMore: false, canAdd: false },
        error: null,
        status: 200,
      });
    });

    await mountScreen();
    port.app = makeAdminApp({ organizationID: 'org-2' });
    await mountScreen();
    expect(buttonByLabel('Second Union')).toBeTruthy();

    await act(async () => {
      held.resolve({ data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 });
      await Promise.resolve();
    });
    expect(buttonByLabel('Harbor Union')).toBeUndefined();
    expect(buttonByLabel('Second Union')).toBeTruthy();
  });

  it('fails closed for booting, locked, assurance-unavailable, PIN-restricted, or chapter-only admin sessions', async () => {
    port.app = makeAdminApp({ mode: 'booting', organizationRoles: [] });
    await mountScreen();
    expect(host.textContent).toContain('Loading groups');
    expect(port.rpc).not.toHaveBeenCalled();

    port.app = makeAdminApp({ locked: true });
    await mountScreen();
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(port.rpc).not.toHaveBeenCalled();

    port.app = makeAdminApp({ assuranceUnavailable: true });
    await mountScreen();
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(port.rpc).not.toHaveBeenCalled();

    port.app = makeAdminApp({ sessionRestricted: true });
    await mountScreen();
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(port.rpc).not.toHaveBeenCalled();

    port.app = makeAdminApp({ organizationRoles: [], chapterRoles: ['admin'] });
    await mountScreen();
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(port.rpc).not.toHaveBeenCalled();
  });

  it('clears cached group names and ancestor buttons on nested 403/42501 or 401 read refusals and retries from root', async () => {
    const baseHandler = makeTreeHandler();
    let denyMode: null | '403' | '401' = null;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && denyMode !== null) {
        const status = denyMode === '403' ? 403 : 401;
        const code = denyMode === '403' ? '42501' : 'PGRST301';
        return {
          data: null,
          error: attachBusinessRpcProvenance({ code, message: 'denied', details: null, hint: null }, status),
          status,
        };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    expect(host.textContent).toContain('Harbor Union');
    expect(host.textContent).toContain('North Campaign');

    denyMode = '403';
    await clickButton('Refresh');
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');
    expect(buttonByLabel('All groups')).toBeUndefined();

    denyMode = null;
    await clickButton('Try again');
    expect(port.rpc).toHaveBeenLastCalledWith('list_admin_organization_group_children', expect.objectContaining({
      p_parent_id: null,
      p_after_id: null,
    }));
    expect(buttonByLabel('Harbor Union')).toBeTruthy();

    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    denyMode = '401';
    await clickButton('Refresh');
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(buttonByLabel('All groups')).toBeUndefined();
  });

  it('hides cached names on an invalid (22023) parent read and offers All groups to return to root', async () => {
    const baseHandler = makeTreeHandler();
    let unitInvalid = false;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && args.p_parent_id === unitGroup.id && unitInvalid) {
        return {
          data: null,
          error: attachBusinessRpcProvenance({ code: '22023', message: 'not found', details: null, hint: null }, 400),
          status: 400,
        };
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    unitInvalid = true;
    await clickButton('Fleet Unit');

    expect(host.textContent).toContain('The group could not be opened.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');

    await clickButton('All groups');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
  });

  it('renders complete Spanish labels, group kinds, and creation confirmations', async () => {
    port.app = makeAdminApp({ memberLanguage: 'es' });
    await mountScreen();
    expect(host.textContent).toContain('Grupos de la organización');
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    expect(host.textContent).toContain('Ruta del grupo');
    expect(host.textContent).toContain('Todos los grupos');
    expect(host.textContent).toContain('Unidad');
    await typeInto('Nombre del grupo', 'Equipo nocturno');
    await typeInto('Tipo de grupo', 'Turno');
    await clickButton('Añadir grupo');
    expect(host.textContent).toContain('Grupo añadido: Equipo nocturno.');
  });

  // R-14465d: refreshing a moved or renamed unit must revalidate edges from root.
  it('revalidates ancestor edges on nested refresh, updates renamed ancestors, and resets to root when a unit moves to another campaign', async () => {
    let northName = 'North Campaign';
    let movedToSouth = false;
    const unitChildren: AdminOrganizationGroup[] = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'list_admin_organization_group_children') throw new Error(`Unexpected RPC ${name}`);
      const parentId = (args.p_parent_id as string | null) ?? 'root';
      if (parentId === 'root') return { data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
      if (parentId === rootGroup.id) {
        return {
          data: {
            items: [{ ...chapterGroup, name: northName }, southChapterGroup],
            hasMore: false,
            canAdd: false,
          },
          error: null,
          status: 200,
        };
      }
      if (parentId === chapterGroup.id) {
        return { data: { items: movedToSouth ? [] : [unitGroup], hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      if (parentId === southChapterGroup.id) {
        return { data: { items: movedToSouth ? [unitGroup] : [], hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      if (parentId === unitGroup.id) {
        return { data: { items: unitChildren, hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      return { data: { items: [], hasMore: false, canAdd: true }, error: null, status: 200 };
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    expect(buttonByLabel('North Campaign')).toBeTruthy();

    // Ancestor renamed -> nested refresh updates breadcrumb to the fresh name.
    northName = 'North District';
    await clickButton('Refresh');
    expect(buttonByLabel('North District')).toBeTruthy();
    expect(buttonByLabel('North Campaign')).toBeUndefined();

    // Unit moved to South Chapter with the same ID -> nested refresh detects mismatch and resets to root.
    movedToSouth = true;
    unitChildren.push({ id: 'g-child', name: 'New child', kind: 'shift' });
    await clickButton('Refresh');
    expect(host.textContent).not.toContain('North District');
    expect(host.textContent).not.toContain('New child');
    expect(host.textContent).toContain('This group moved or is no longer at this path.');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
  });

  // R-14465c: resume after a unit moved to another chapter must revalidate edges from root,
  // never show the stale chapter path or replay under it, and hold the original key until reopened.
  it('revalidates retained path from root on resume after a unit moves to another campaign, holding the original key until reopened under its new path', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    let movedToSouth = false;
    let createCalls = 0;
    const unitChildren: AdminOrganizationGroup[] = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children') {
        const parentId = (args.p_parent_id as string | null) ?? 'root';
        if (parentId === 'root') return { data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === rootGroup.id) return { data: { items: [chapterGroup, southChapterGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === chapterGroup.id) return { data: { items: movedToSouth ? [] : [unitGroup], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === southChapterGroup.id) return { data: { items: movedToSouth ? [unitGroup] : [], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === unitGroup.id) return { data: { items: unitChildren, hasMore: false, canAdd: true }, error: null, status: 200 };
        return { data: { items: [], hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      if (name === 'create_organization_group') {
        createCalls += 1;
        if (createCalls === 1) {
          // Response lost without commit.
          return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
        }
        const created = {
          id: args.p_group_id as string,
          parentId: args.p_parent_id as string,
          name: args.p_name as string,
          kind: args.p_kind as string,
        };
        if (!unitChildren.some((item) => item.id === created.id)) {
          unitChildren.push({ id: created.id, name: created.name, kind: created.kind });
        }
        return { data: created, error: null, status: 200 };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    await typeInto('Group name', 'Night');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    // Background revalidation; Fleet Unit moves to South Chapter keeping its ID.
    port.app = bootingApp(signedInState);
    await mountScreen();
    movedToSouth = true;
    port.app = signedInState;
    await mountScreen();

    // Must not trust obsolete North Chapter -> Fleet Unit path or show Retry save there.
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');
    expect(buttonByLabel('Retry save')).toBeUndefined();
    expect(host.textContent).toContain('This group moved or is no longer at this path.');
    expect(buttonByLabel('Harbor Union')).toBeTruthy();

    // Reopen Fleet Unit through its verified current path: South Chapter -> Fleet Unit.
    await clickButton('Harbor Union');
    await clickButton('South Campaign');
    expect(buttonByLabel('Retry save')).toBeUndefined();
    expect(inputByLabel('Group name')?.value).toBe('');

    await clickButton('Fleet Unit');
    expect(buttonByLabel('South Campaign')).toBeTruthy();
    expect(buttonByLabel('North Campaign')).toBeUndefined();
    expect(inputByLabel('Group name')?.value).toBe('Night');
    expect(inputByLabel('Group kind')?.value).toBe('Shift');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')).toBeTruthy();

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[0]![1].p_parent_id).toBe(unitGroup.id);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
  });

  it('unlocks the words when a retry after an unconfirmed save turns out to be practice', async () => {
    const tree = makeTreeHandler();
    let createCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'create_organization_group') return tree(name, args);
      return ++createCalls === 1
        ? { data: null, error: { code: '', message: 'connection reset' }, status: 0 }
        : { data: null, status: 403, error: { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' } };
    });
    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    await clickButton('Retry save');
    expect(host.textContent).toContain('Practice only. The demo did not keep this.');
    expect(host.textContent).not.toContain('The save could not be confirmed.');
    expect(inputByLabel('Group name')?.value).toBe('Night');
    expect(inputByLabel('Group kind')?.value).toBe('Shift');
    expect(inputByLabel('Group name')?.readOnly).toBe(false);
    expect(buttonByLabel('Add group')?.disabled).toBe(false);
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the group path and editable words through repeated practice saves (%s)', async (language) => {
    port.app = makeAdminApp({ memberLanguage: language });
    const tree = makeTreeHandler();
    const spanish = language === 'es';
    const nameLabel = spanish ? 'Nombre del grupo' : 'Group name';
    const kindLabel = spanish ? 'Tipo de grupo' : 'Group kind';
    const add = spanish ? 'Añadir grupo' : 'Add group';
    let practice = true;
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'create_organization_group') return tree(name, args);
      return { data: null, status: 403, error: {
        code: '42501', message: 'Refused', details: null, hint: practice ? 'shared-demo-practice-only' : null,
      } };
    });
    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto(kindLabel, 'Shift');
    for (const value of ['Night', 'Night team']) {
      await typeInto(nameLabel, value);
      await clickButton(add);
      expect(host.textContent).toContain(spanish ? 'Solo para practicar. La demostración no guardó esto.' : 'Practice only. The demo did not keep this.');
      expect(host.textContent).toContain('North Campaign');
      expect(inputByLabel(nameLabel)?.value).toBe(value);
      expect(inputByLabel(kindLabel)?.value).toBe('Shift');
      expect(inputByLabel(nameLabel)?.readOnly).toBe(false);
    }
    practice = false;
    await clickButton(add);
    expect(host.textContent).not.toContain('North Campaign');
    expect(inputByLabel(nameLabel)).toBeUndefined();
  });

  // R-14465c: authoritative write refusal (42501/403) must conceal page, trail, receipt, and editor
  // for both first save and retry, then recover from root without a second key; validation refusals stay editable.
  it('conceals page, trail, receipt, and editor on 42501 write refusals for first save and retry, recovers from root without a second key, and keeps validation refusals editable', async () => {
    const baseHandler = makeTreeHandler();
    let writeMode: 'ok' | 'invalid' | 'denied' | 'lost' = 'ok';
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_organization_group') {
        if (writeMode === 'invalid') {
          return {
            data: null,
            error: attachBusinessRpcProvenance({ code: '22023', message: 'invalid', details: null, hint: null }, 400),
            status: 400,
          };
        }
        if (writeMode === 'denied') {
          return {
            data: null,
            error: attachBusinessRpcProvenance({ code: '42501', message: 'denied', details: null, hint: null }, 403),
            status: 403,
          };
        }
        if (writeMode === 'lost') {
          await baseHandler(name, args);
          return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
        }
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');

    // Ordinary validation refusal (22023) keeps the page, trail, and editable fields visible.
    writeMode = 'invalid';
    await typeInto('Group name', 'First draft');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(host.textContent).toContain('Use a name and kind within the stated limits');
    expect(host.textContent).toContain('North Campaign');
    expect(inputByLabel('Group name')?.readOnly).toBe(false);
    expect(inputByLabel('Group name')?.value).toBe('First draft');

    // Loss of access (42501) on first save conceals page, trail, receipt, and editor.
    writeMode = 'denied';
    await clickButton('Add group');
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(buttonByLabel('Add group')).toBeUndefined();
    expect(buttonByLabel('Retry save')).toBeUndefined();

    // Recovery re-reads from root, confirms path, and restores the editable draft.
    writeMode = 'ok';
    await clickButton('Try again');
    expect(host.textContent).toContain('North Campaign');
    expect(inputByLabel('Group name')?.value).toBe('First draft');
    expect(inputByLabel('Group name')?.readOnly).toBe(false);
    await clickButton('Add group');
    expect(host.textContent).toContain('Group added: First draft.');

    // Loss of access (42501) on retry after uncertain save conceals everything (including prior receipt)
    // and keeps the original key intact until Try again re-reads from root.
    writeMode = 'lost';
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    writeMode = 'denied';
    await clickButton('Retry save');
    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');
    expect(host.textContent).not.toContain('Group added: First draft.');
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(buttonByLabel('Retry save')).toBeUndefined();

    // Recovery from root revalidates path and restores locked Retry save with the exact original key.
    writeMode = 'ok';
    await clickButton('Try again');
    expect(host.textContent).toContain('North Campaign');
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')).toBeTruthy();

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');

    const nightWrites = port.rpc.mock.calls.filter(
      ([name, args]) => name === 'create_organization_group' && args.p_name === 'Night operations',
    );
    expect(nightWrites).toHaveLength(3);
    expect(nightWrites[1]![1]).toEqual(nightWrites[0]![1]);
    expect(nightWrites[2]![1]).toEqual(nightWrites[0]![1]);
  });

  it('refuses to replay Retry save while mounted if the unit moved to another campaign before retry', async () => {
    let movedToSouth = false;
    let createCalls = 0;
    const unitChildren: AdminOrganizationGroup[] = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children') {
        const parentId = (args.p_parent_id as string | null) ?? 'root';
        if (parentId === 'root') return { data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === rootGroup.id) return { data: { items: [chapterGroup, southChapterGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === chapterGroup.id) return { data: { items: movedToSouth ? [] : [unitGroup], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === southChapterGroup.id) return { data: { items: movedToSouth ? [unitGroup] : [], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === unitGroup.id) return { data: { items: unitChildren, hasMore: false, canAdd: true }, error: null, status: 200 };
        return { data: { items: [], hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      if (name === 'create_organization_group') {
        createCalls += 1;
        if (createCalls === 1) {
          return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
        }
        const created = {
          id: args.p_group_id as string,
          parentId: args.p_parent_id as string,
          name: args.p_name as string,
          kind: args.p_kind as string,
        };
        unitChildren.push({ id: created.id, name: created.name, kind: created.kind });
        return { data: created, error: null, status: 200 };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    await typeInto('Group name', 'Night');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    // Unit moves while screen stays mounted -> Retry save must detect mismatch and NOT dispatch create.
    movedToSouth = true;
    await clickButton('Retry save');
    expect(port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group')).toHaveLength(1);
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).toContain('This group moved or is no longer at this path.');

    // Reopening via South Chapter -> Fleet Unit replays with the exact original key.
    await clickButton('Harbor Union');
    await clickButton('South Campaign');
    await clickButton('Fleet Unit');
    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
  });

  it('on remount hides obsolete group details and controls when a late write refusal arrives, then recovers from root with the same key', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    const baseHandler = makeTreeHandler();
    let createCalls = 0;
    const lateRetryRefusal = deferred<{ data: unknown; error: unknown; status?: number }>();
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_organization_group') {
        createCalls += 1;
        if (createCalls === 1) {
          await baseHandler(name, args);
          return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
        }
        if (createCalls === 2) {
          return lateRetryRefusal.promise;
        }
      }
      return baseHandler(name, args);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    // Start Retry save (dispatched in flight), then unmount and remount via same-login revalidation.
    await clickButton('Retry save');
    port.app = bootingApp(signedInState);
    await mountScreen();
    port.app = signedInState;
    await mountScreen();

    // Remounted screen now displays North Chapter while Mount #1's write is still in flight.
    expect(host.textContent).toContain('North Campaign');
    expect(buttonByLabel('Add group')?.disabled).toBe(true);

    // Late 42501 refusal from Mount #1 arrives after remount -> must conceal obsolete group details and controls.
    await act(async () => {
      lateRetryRefusal.resolve({
        data: null,
        error: attachBusinessRpcProvenance({ code: '42501', message: 'denied', details: null, hint: null }, 403),
        status: 403,
      });
    });
    await flush();

    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('North Campaign');
    expect(host.textContent).not.toContain('Fleet Unit');
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(buttonByLabel('Retry save')).toBeUndefined();
    expect(buttonByLabel('Discard')).toBeUndefined();

    // Try again revalidates from root and restores locked Retry save with the exact original key.
    await clickButton('Try again');
    expect(host.textContent).toContain('North Campaign');
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')?.disabled).toBe(false);

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(3);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
    expect(writes[2]![1]).toEqual(writes[0]![1]);
  });

  it('cancels an unsent save or retry if the originating editor loses ownership during async preparation while preserving retry state', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    const baseHandler = makeTreeHandler();
    let holdPrepRead: Deferred<{ data: unknown; error: unknown; status?: number }> | null = null;
    let createCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children' && args.p_parent_id === rootGroup.id && holdPrepRead) {
        const pending = holdPrepRead;
        holdPrepRead = null;
        return pending.promise;
      }
      if (name === 'create_organization_group' && ++createCalls === 1) {
        return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
      }
      return baseHandler(name, args);
    });

    // Sub-case 1: unsent first save cancelled during async path preparation when editor unmounts.
    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await typeInto('Group name', 'Night operations');
    await typeInto('Group kind', 'Shift');

    holdPrepRead = deferred();
    const prepForFirst = holdPrepRead;
    await clickButton('Add group');

    // Originating editor loses ownership before preparation finishes.
    port.app = bootingApp(signedInState);
    await mountScreen();
    const prepAnswer = await baseHandler('list_admin_organization_group_children', { p_parent_id: rootGroup.id });
    await act(async () => { prepForFirst.resolve(prepAnswer); });
    await flush();

    expect(port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group')).toHaveLength(0);

    // Same login returns -> typed draft is kept editable (not stuck in sending or uncertain).
    port.app = signedInState;
    await mountScreen();
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(false);
    expect(buttonByLabel('Add group')?.disabled).toBe(false);

    // Sub-case 2: legitimate uncertain save -> retry cancelled during async preparation preserves original key.
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();
    expect(port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group')).toHaveLength(1);

    holdPrepRead = deferred();
    const prepForRetry = holdPrepRead;
    await clickButton('Retry save');

    port.app = bootingApp(signedInState);
    await mountScreen();
    await act(async () => { prepForRetry.resolve(prepAnswer); });
    await flush();

    // Cancelled retry must not dispatch a second create RPC.
    expect(port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group')).toHaveLength(1);

    // Same login returns -> legitimate Retry save state and original key are preserved.
    port.app = signedInState;
    await mountScreen();
    expect(inputByLabel('Group name')?.value).toBe('Night operations');
    expect(inputByLabel('Group name')?.readOnly).toBe(true);
    expect(buttonByLabel('Retry save')?.disabled).toBe(false);

    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night operations.');
    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(2);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
  });

  it('observes a late write refusal on root fallback and on a different parent after a moved-unit remount, preserving retry identity across fresh root recovery', async () => {
    const signedInState = makeAdminApp();
    port.app = signedInState;
    let movedToSouth = false;
    let createCalls = 0;
    let lateRefusal = deferred<{ data: unknown; error: unknown; status?: number }>();
    const unitChildren: AdminOrganizationGroup[] = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_admin_organization_group_children') {
        const parentId = (args.p_parent_id as string | null) ?? 'root';
        if (parentId === 'root') return { data: { items: [rootGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === rootGroup.id) return { data: { items: [chapterGroup, southChapterGroup], hasMore: false, canAdd: false }, error: null, status: 200 };
        if (parentId === chapterGroup.id) return { data: { items: movedToSouth ? [] : [unitGroup], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === southChapterGroup.id) return { data: { items: movedToSouth ? [unitGroup] : [], hasMore: false, canAdd: true }, error: null, status: 200 };
        if (parentId === unitGroup.id) return { data: { items: unitChildren, hasMore: false, canAdd: true }, error: null, status: 200 };
        return { data: { items: [], hasMore: false, canAdd: true }, error: null, status: 200 };
      }
      if (name === 'create_organization_group') {
        createCalls += 1;
        if (createCalls === 1) {
          return { data: null, error: { code: '', message: 'connection reset' }, status: 0 };
        }
        if (createCalls === 2 || createCalls === 3) {
          return lateRefusal.promise;
        }
        const created = {
          id: args.p_group_id as string,
          parentId: args.p_parent_id as string,
          name: args.p_name as string,
          kind: args.p_kind as string,
        };
        if (!unitChildren.some((item) => item.id === created.id)) {
          unitChildren.push({ id: created.id, name: created.name, kind: created.kind });
        }
        return { data: created, error: null, status: 200 };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    await typeInto('Group name', 'Night');
    await typeInto('Group kind', 'Shift');
    await clickButton('Add group');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    // Case 1: late 42501 arrives while remounted screen is on Root fallback after unit moved (draft not shown).
    lateRefusal = deferred();
    const firstLate = lateRefusal;
    await clickButton('Retry save');
    port.app = bootingApp(signedInState);
    await mountScreen();
    movedToSouth = true;
    port.app = signedInState;
    await mountScreen();
    expect(buttonByLabel('Harbor Union')).toBeTruthy();
    expect(host.textContent).toContain('This group moved or is no longer at this path.');

    await act(async () => {
      firstLate.resolve({
        data: null,
        error: attachBusinessRpcProvenance({ code: '42501', message: 'denied', details: null, hint: null }, 403),
        status: 403,
      });
    });
    await flush();

    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(buttonByLabel('Try again')).toBeTruthy();

    // Fresh root read succeeds; reopen via South Chapter -> Fleet Unit.
    await clickButton('Try again');
    await clickButton('Harbor Union');
    await clickButton('South Campaign');
    await clickButton('Fleet Unit');
    expect(inputByLabel('Group name')?.value).toBe('Night');
    expect(buttonByLabel('Retry save')).toBeTruthy();

    // Case 2: late 42501 arrives while remounted screen is on a different parent (North Chapter after moving back).
    lateRefusal = deferred();
    const secondLate = lateRefusal;
    await clickButton('Retry save');
    port.app = bootingApp(signedInState);
    await mountScreen();
    movedToSouth = false;
    port.app = signedInState;
    await mountScreen();
    await clickButton('Harbor Union');
    await clickButton('South Campaign');
    expect(host.textContent).toContain('South Campaign');

    await act(async () => {
      secondLate.resolve({
        data: null,
        error: attachBusinessRpcProvenance({ code: '42501', message: 'denied', details: null, hint: null }, 403),
        status: 403,
      });
    });
    await flush();

    expect(host.textContent).toContain('An organization Admin with two-step sign-in is required.');
    expect(host.textContent).not.toContain('Harbor Union');
    expect(host.textContent).not.toContain('South Campaign');
    expect(inputByLabel('Group name')).toBeUndefined();
    expect(buttonByLabel('Try again')).toBeTruthy();

    // Fresh root read -> reopen via North Chapter -> Fleet Unit -> Retry save reuses original key.
    await clickButton('Try again');
    await clickButton('Harbor Union');
    await clickButton('North Campaign');
    await clickButton('Fleet Unit');
    await clickButton('Retry save');
    expect(host.textContent).toContain('Group added: Night.');

    const writes = port.rpc.mock.calls.filter(([name]) => name === 'create_organization_group');
    expect(writes).toHaveLength(4);
    expect(writes[0]![1].p_group_id).toBe('11111111-1111-4111-8111-000000000001');
    expect(writes[1]![1]).toEqual(writes[0]![1]);
    expect(writes[2]![1]).toEqual(writes[0]![1]);
    expect(writes[3]![1]).toEqual(writes[0]![1]);
  });
});
