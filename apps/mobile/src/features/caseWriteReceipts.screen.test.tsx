// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render as mount, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { openCaseSection } from '../testing/caseSections';
import type { MemberCaseDetail } from '../models/member';
import palette from '../theme/palette.json';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// #9091 final unit: actual route, cards, date fields and write/receipt adapters.
// Only the native picker, unrelated panels and backend boundary are stand-ins.
// One acknowledged write leaves one member-history entry; failed rereads and
// every Refresh are read-only. Refusals/conflicts leave no update entry.
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  detail: null as MemberCaseDetail | null,
  deadlines: [] as Record<string, unknown>[],
  extensions: [] as Record<string, unknown>[],
  saved: [] as { name: string; args: Record<string, unknown> }[],
  access: [] as string[],
  events: [] as string[],
  error: null as { code: string; message: string } | null,
  writeWait: null as Promise<void> | null,
  receiptWait: null as Promise<void> | null,
  receiptFails: false,
  failedReads: 0,
  pick: 0,
  platform: 'ios' as 'ios' | 'android',
  loadCaseDetail: vi.fn<() => Promise<MemberCaseDetail | null>>(),
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
}));

vi.mock('../components/WageClaimDeadlinesCard', () => ({ WageClaimDeadlinesCard: () => null }));
vi.mock('./MemberContactLogCard', () => ({ MemberContactLogCard: () => null }));
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'extension-attempt' }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    ...ui,
    StatusPill: ({ label }: { label: string }) => h('span', null, label),
    StateMessage: ({ title, body }: { title: string; body?: string }) => h('section', null, title, body),
    Button: ({ label, onPress, disabled, busy, selected, accessibilityLabel }: { label: string; onPress?: () => void; disabled?: boolean; busy?: boolean; selected?: boolean; accessibilityLabel?: string }) =>
      h(Pressable, { accessibilityLabel: accessibilityLabel ?? label, onPress, disabled: disabled || busy, accessibilityRole: selected === undefined ? 'button' : 'radio', accessibilityState: { disabled: disabled || busy, busy, selected } }, h(Text, null, label)),
  };
});
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    loadNativeDateTimePicker: () => ({ mode, onChange }: { mode: string; onChange: (event: { type: string; nativeEvent: { timestamp: number } }) => void }) =>
      h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: port.pick } }) }, h(Text, null, mode)),
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// #9240 PR E: the case cards' drafts wait in the draft holder; sync this
// fixture into it on each render, as the provider does, and start each
// test with nothing held.
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
function from(table: string) {
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    maybeSingle: async () => ({ data: { id: 'case-1' }, error: null }),
    // #15840: the date on the case, read right before a deadline is sent.
    // A lost contact is looked for by its key (#15869): it is not there.
    limit: async () => ({ data: table === 'member_case_contacts' ? [] : [{ deadline: port.detail?.item.deadline ?? null }], error: null }),
    order: () => {
      // A look for a write whose answer was lost (#16114): it is not there.
      if (table === 'member_case_contacts' || table === 'coordinator_case_audit') return { limit: async () => ({ data: [], error: null }) };
      port.events.push(table);
      return Promise.resolve({ data: table === 'casework_deadlines' ? port.deadlines : port.extensions, error: null });
    },
  };
  return query;
}
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => ({ rpc: port.rpc, from }), session?.user.id ?? 'signed-out'),
  loadCaseDetail: port.loadCaseDetail,
  getSupabaseClient: () => ({ rpc: port.rpc, from }),
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
// #14158: its read of who can help has its own test, StewardEscalationCards.test.tsx.
vi.mock('./StewardEscalationCards', () => ({ StewardHelpCard: () => null }));
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffCard: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ CaseRowTopicCard: () => null }));
vi.mock('./StewardCaseNoteCard', () => ({ StewardCaseNoteCard: () => null }));
vi.mock('./CaseStewardAssignment', () => ({ CaseStewardAssignment: () => null }));
const CaseDetailScreen = (await import('../../app/issue/[id]')).default;

// The case screen shows one section at a time, and the cards this suite works
// sit under Overview.
const render = async (element: Parameters<typeof mount>[0]): Promise<Rendered> => {
  const view = await mount(element);
  await openCaseSection(view.container, 'Overview', 'Resumen');
  return view;
};

const due = { id: 'deadline-1', kind: 'response', label: 'Employer answer', due_at: '2026-12-01T17:00:00Z', status: 'active' };
const extension = { id: 'extension-1', deadline_id: 'deadline-1', requested_due_at: '2026-12-15T17:00:00.000Z', reason: 'Employer asked for two more weeks.', status: 'requested', created_at: '2026-11-18T17:00:00Z' };
const reason = 'Employer agreed to a later meeting.';
type Writer = {
  name: string;
  role: 'steward' | 'coordinator';
  rpc: string;
  button: string;
  args: Record<string, unknown>;
  message: string;
};
const writers: Writer[] = [
  { name: 'campaign lead note', role: 'coordinator', rpc: 'coordinator_add_case_note', button: 'Add issue note', args: { p_case_id: 'case-1', p_body: 'Met the supervisor.' }, message: 'Issue note saved.' },
  { name: 'employer contact', role: 'coordinator', rpc: 'coordinator_log_case_contact_with', button: 'Log contact', args: { p_case_id: 'case-1', p_contact_with: 'management', p_operation_id: expect.any(String), p_contact_type: 'meeting', p_direction: 'inbound', p_summary: 'Supervisor offered the overtime slot.', p_contacted_at: '2026-11-18T15:00:00.000Z' }, message: 'Contact logged.' },
  { name: 'issue deadline', role: 'coordinator', rpc: 'coordinator_update_case', button: 'Save the new deadline', args: { p_case_id: 'case-1', p_deadline: '2026-12-15', p_reason: reason, p_expected_deadline: '2026-12-01', p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null }, message: 'Issue deadline changed.' },
];

function persist(name: string, args: Record<string, unknown>) {
  port.saved.push({ name, args });
  if (name === 'coordinator_update_case') port.detail = { ...port.detail!, item: { ...port.detail!.item, deadline: String(args.p_deadline) } };
  if (name === 'coordinator_add_case_note' || name === 'coordinator_log_case_contact_with') port.detail = {
    ...port.detail!, updates: [{ id: 'saved-1', caseID: 'case-1', body: String(args.p_body ?? args.p_summary), createdAt: '2026-11-18T15:00:00Z' }],
  };
}

let screen: Rendered | null = null;
beforeEach(() => { clearHeldDrafts(); });
beforeEach(() => {
  port.detail = { item: { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline: '2026-12-01', caseType: 'Pay', step: 'intake', status: 'active', updatedAt: '2026-11-18T12:00:00Z' }, updates: [] };
  port.deadlines = [{ ...due }]; port.extensions = []; port.saved = []; port.access = []; port.events = [];
  port.error = null; port.writeWait = null; port.receiptWait = null; port.receiptFails = false; port.failedReads = 0;
  port.loadCaseDetail.mockImplementation(async () => {
    port.events.push('detail');
    if (port.failedReads > 0) { port.failedReads -= 1; throw new Error('detail read unavailable'); }
    return port.detail;
  });
  port.rpc.mockImplementation(async (name, args) => {
    if (name === 'record_member_access_event') {
      const action = String(args.p_action);
      port.access.push(action); port.events.push(action);
      if (action === 'updated_case') await port.receiptWait;
      return { data: null, error: action === 'updated_case' && port.receiptFails ? { code: '42501', message: 'receipt refused' } : null };
    }
    port.events.push(name);
    await port.writeWait;
    if (port.error) return { data: null, error: port.error };
    persist(name, args);
    port.events.push('ack');
    return { data: 'saved-1', error: null };
  });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.loadCaseDetail.mockReset(); port.rpc.mockReset(); });

async function type(label: string, value: string, element: typeof HTMLInputElement | typeof HTMLTextAreaElement = HTMLTextAreaElement) {
  const input = getExposed(screen!.container, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(element.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pick(label: string, value: string, dateOnly = false) {
  port.pick = Date.parse(value);
  await press(getExposed(screen!.container, `${label}: ${dateOnly ? 'Choose a date' : 'Choose date and time'}`));
  if (dateOnly) await press(getExposed(screen!.container, 'Pick date'));
  else if (port.platform === 'android') {
    await press(getExposed(screen!.container, 'Pick date'));
    await press(getExposed(screen!.container, 'Pick time'));
  } else await press(getExposed(screen!.container, 'Pick datetime'));
}
async function open(writer: Writer, os: 'ios' | 'android') {
  setPlatform(os); port.platform = os;
  port.app = { mode: 'authenticated', session: { user: { id: 'staff-a' } }, sessionRestricted: false, organizationID: 'org-a', authorizedRoles: [writer.role], memberLanguage: 'en', dashboard: { member: { id: 'staff-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
  screen = await render(h(CaseDetailScreen));
  // The coordinator's note, contact log and case deadline sit under Overview.
  if (writer.role === 'coordinator' && writer.rpc.startsWith('coordinator_')) await openCaseSection(screen.container, 'Overview');
  switch (writer.name) {
    case 'campaign lead note': await type('Issue note', 'Met the supervisor.'); break;
    case 'employer contact':
      await press(getExposed(screen.container, 'Meeting'));
      await press(getExposed(screen.container, 'Inbound'));
      await press(getExposed(screen.container, 'Management'));
      await pick('Contacted at', '2026-11-18T15:00:00Z');
      await type('Contact summary', 'Supervisor offered the overtime slot.');
      break;
    case 'issue deadline':
      await pick('Next deadline', '2026-12-15T17:00:00Z', true);
      await type('Reason for change', reason);
      break;
  }
  expect(port.access).toEqual(['viewed_case']);
  port.events = [];
}
const writeCalls = () => port.rpc.mock.calls.filter(([name]) => name !== 'record_member_access_event');
// #9440 (record #9240 pull request E), on the real case screen and
// the real cards. A chapter change gives the route a new authorization
// generation, so it remounts its case cards; an extension request in flight
// is then neither shown nor sent in the other chapter, nor on the return.
// And a held draft stays hidden through the session re-check until the
// provider's reads are back.
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const sends = (name: string) => writeCalls().filter(([called]) => called === name).length;
const field = (label: string) => screen!.container.querySelector(`[aria-label="${label}"]`);


describe.each<'ios' | 'android'>(['ios', 'android'])('new issue write receipts on %s', (os) => {
  it.each<['en' | 'es', number, string, string, string]>([
    ['en', 0, '', 'Network request failed', 'This issue can’t open because we couldn’t confirm its access-history entry. Check your connection and try again.'],
    ['es', 0, '', 'Network request failed', 'No se puede abrir este asunto porque no pudimos confirmar la entrada en el historial de acceso. Comprueba tu conexión e inténtalo de nuevo.'],
    ['en', 403, '42501', 'not authorized', 'This issue can’t open because the access-history entry was refused.'],
    ['es', 403, '42501', 'not authorized', 'No se puede abrir este asunto porque se rechazó la entrada en el historial de acceso.'],
    ['en', 401, 'PGRST301', 'JWT expired', 'Sign in again to open this issue. Your sign-in was not accepted when we tried to record access.'],
    ['es', 401, 'PGRST301', 'JWT expired', 'Vuelve a iniciar sesión para abrir este asunto. No se aceptó tu sesión al intentar registrar el acceso.'],
    ['en', 403, '42501', 'mfa required', 'Complete two-step verification so this issue can open and its access can be recorded.'],
    ['es', 403, '42501', 'mfa required', 'Completa la verificación en dos pasos para abrir este asunto y registrar el acceso.'],
  ])('keeps the issue closed and explains the %s receipt failure (%s, %s, %s)', async (language, status, code, message, expected) => {
    setPlatform(os);
    port.app = { mode: 'authenticated', session: { user: { id: 'staff-a' } }, sessionRestricted: false, organizationID: 'org-a',
      authorizedRoles: ['steward'], memberLanguage: language, dashboard: { member: { id: 'staff-a', chapterID: 'chapter-a', language }, cases: [] } };
    port.rpc.mockResolvedValueOnce({ data: null, error: { code, message }, status });
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(expected);
    expect(screen.container.textContent).not.toContain(port.detail!.item.title);
    expect(port.rpc.mock.calls.map(([name, args]) => [name, args.p_action])).toEqual([['record_member_access_event', 'viewed_case']]);
  });

  it.each<['en' | 'es', number, string, string, string]>([
    ['en', 0, '', 'Network request failed', 'The issue was saved, but we couldn’t confirm its access-history entry. Check your connection and try again.'],
    ['es', 0, '', 'Network request failed', 'Se guardó el asunto, pero no pudimos confirmar la entrada en el historial de acceso. Comprueba tu conexión e inténtalo de nuevo.'],
    ['es', 403, '42501', 'not authorized', 'Se guardó el asunto, pero el servidor rechazó la entrada en el historial de acceso.'],
    ['en', 401, 'PGRST301', 'JWT expired', 'The issue was saved. Sign in again to record its access-history entry.'],
    ['es', 401, 'PGRST301', 'JWT expired', 'Se guardó el asunto. Vuelve a iniciar sesión para dejar constancia en el historial de acceso.'],
    ['en', 403, '42501', 'mfa required', 'The issue was saved. Complete two-step verification to record its access-history entry.'],
    ['es', 403, '42501', 'mfa required', 'Se guardó el asunto. Completa la verificación en dos pasos para dejar constancia en el historial de acceso.'],
  ])('announces the %s audit entry failure (%s, %s, %s) after the issue was saved', async (language, status, code, message, expected) => {
    const writer = writers.find((row) => row.name === 'campaign lead note')!;
    await open(writer, os);
    const normal = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => name === 'record_member_access_event' && args.p_action === 'updated_case'
      ? { data: null, error: { code, message }, status } : normal(name, args));
    await press(getExposed(screen!.container, writer.button));
    port.app.memberLanguage = language;
    await screen!.rerender(h(CaseDetailScreen));
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
    expect(writeCalls()).toEqual([[writer.rpc, writer.args]]);
    expect(port.rpc.mock.calls.filter(([name]) => name === 'record_member_access_event').map(([, args]) => args.p_action))
      .toEqual(['viewed_case', 'updated_case']);
    expect(port.saved).toHaveLength(1);
  });

  describe.each(writers)('$name', (writer) => {
    it('rejects two presses in one React turn before pending state renders', async () => {
      await open(writer, os);
      let acknowledge!: () => void;
      port.writeWait = new Promise<void>((resolve) => { acknowledge = resolve; });
      const button = getExposed(screen!.container, writer.button);
      await act(async () => { button.click(); button.click(); });
      const count = writeCalls().length;
      await act(async () => { acknowledge(); });
      expect({ requests: count, saved: port.saved.length, receipts: port.access.filter((entry) => entry === 'updated_case').length })
        .toEqual({ requests: 1, saved: 1, receipts: 1 });
    });

    it('releases its submission lock after a refused write so a later retry can save', async () => {
      await open(writer, os);
      port.error = { code: '42501', message: 'staff access refused' };
      await press(getExposed(screen!.container, writer.button));
      expect(port.access).toEqual(['viewed_case']);
      port.error = null;
      // #9440 successor: a write with no key stays unconfirmed after any
      // answer (no code proves it was not saved), so the retry is the
      // deliberate Save again; a keyed or one-tap write retries as before.
      const unkeyed = ['campaign lead note', 'employer contact', 'issue deadline'].includes(writer.name);
      await press(getExposed(screen!.container, unkeyed ? 'Save again' : writer.button));
      expect(writeCalls()).toHaveLength(2);
      expect(port.saved).toEqual([{ name: writer.rpc, args: writer.args }]);
      expect(port.access).toEqual(['viewed_case', 'updated_case']);
    });

    it('records only at acknowledgement, waits for the receipt, and every Refresh only rereads', async () => {
      await open(writer, os);
      let acknowledge!: () => void;
      let logReceipt!: () => void;
      port.writeWait = new Promise<void>((resolve) => { acknowledge = resolve; });
      port.receiptWait = new Promise<void>((resolve) => { logReceipt = resolve; });
      port.failedReads = 2;
      await press(getExposed(screen!.container, writer.button));
      expect(writeCalls()).toEqual([[writer.rpc, writer.args]]);
      expect(port.saved).toEqual([]);
      expect(port.access).toEqual(['viewed_case']);
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(1);

      await act(async () => { acknowledge(); });
      expect(port.saved).toEqual([{ name: writer.rpc, args: writer.args }]);
      expect(port.events).toEqual([writer.rpc, 'ack', 'updated_case']);
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(1);
      await act(async () => { logReceipt(); });
      expect(port.events.slice(0, 4)).toEqual([writer.rpc, 'ack', 'updated_case', 'detail']);
      expect(screen!.container.textContent).toContain('could not be');
      await press(getExposed(screen!.container, 'Refresh the issue'));
      expect(getExposed(screen!.container, 'Refresh the issue')).toBeTruthy();
      await press(getExposed(screen!.container, 'Refresh the issue'));
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(4);
      expect(writeCalls()).toEqual([[writer.rpc, writer.args]]);
      expect(port.saved).toEqual([{ name: writer.rpc, args: writer.args }]);
      expect(port.access).toEqual(['viewed_case', 'updated_case']);
      expect(screen!.container.textContent).toContain(writer.message);
      expect(() => getExposed(screen!.container, 'Refresh the issue')).toThrow();
    });

    it.each([
      ['refused', '42501', 'staff access refused'],
      ['conflicting', 'PT409', 'someone else changed the issue'],
    ])('writes no receipt for a %s write', async (_kind, code, message) => {
      await open(writer, os);
      port.error = { code, message };
      await press(getExposed(screen!.container, writer.button));
      expect(writeCalls()).toEqual([[writer.rpc, writer.args]]);
      expect(port.saved).toEqual([]);
      expect(port.access).toEqual(['viewed_case']);
      // #15893: an unconfirmed note is looked for once in the case, which records nothing.
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(writer.name === 'campaign lead note' ? 2 : 1);
      expect(screen!.container.textContent).not.toContain('its access-history entry could not be logged');
    });

    it('retries only the receipt when Try again follows a saved but unlogged write', async () => {
      await open(writer, os);
      port.receiptFails = true;
      await press(getExposed(screen!.container, writer.button));
      expect(screen!.container.textContent).toContain('The issue was saved, but the server refused its access-history entry.');
      port.receiptFails = false;
      const reads = port.loadCaseDetail.mock.calls.length;
      await press(getExposed(screen!.container, 'Try again'));
      expect(port.access).toEqual(['viewed_case', 'updated_case', 'updated_case']);
      expect(writeCalls()).toEqual([[writer.rpc, writer.args]]);
      expect(port.saved).toEqual([{ name: writer.rpc, args: writer.args }]);
      expect(port.loadCaseDetail).toHaveBeenCalledTimes(reads);
      expect(screen!.container.textContent).not.toContain('the server refused its access-history entry');
    });
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('the issue screen across a campaign switch and a session check on %s', (os) => {
  it('keeps a campaign lead\'s held note hidden until the session re-check returns', async () => {
    const writer = writers.find((row) => row.name === 'campaign lead note')!;
    await open(writer, os);
    // The provider's full signed-in facts: its chapter and its confirmed reads.
    const signedIn = { ...port.app, chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }], resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
    port.app = signedIn;
    await screen!.rerender(h(CaseDetailScreen)); await flush();
    expect((field('Issue note') as HTMLTextAreaElement).value).toBe('Met the supervisor.');
    // The session check: covered, protected state cleared, reads outstanding.
    port.app = { ...signedIn, mode: 'booting', dashboard: null, authorizedRoles: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
    await screen!.rerender(h(CaseDetailScreen)); await flush();
    expect(screen!.container.innerHTML).not.toContain('Met the supervisor.');
    // Signed in again, the provider's reads not yet back: still hidden.
    port.app = { ...signedIn, resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
    await screen!.rerender(h(CaseDetailScreen)); await flush();
    expect(field('Issue note')).toBeNull();
    expect(screen!.container.innerHTML).not.toContain('Met the supervisor.');
    // The reads are back: the same person, place and case get them back.
    port.app = { ...signedIn, resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
    await screen!.rerender(h(CaseDetailScreen)); await flush();
    expect((field('Issue note') as HTMLTextAreaElement).value).toBe('Met the supervisor.');
  });
});
