import { stubSessionWriter } from '../testing/stubSessionWriter';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LearningPeriodApi } from '../../../../src/features/learningPeriod/api.js';
import { normalizeHistory, type LearningPeriod } from '../../../../src/features/learningPeriod/model.js';
import { learningPeriodCatalogue } from '../../../../src/lib/i18n/learningPeriod.js';
import { formatNativeLearningPeriodWhen, learningPeriodCopy, learningPeriodSpanishCopy, learningPeriodText } from '../lib/learningPeriodCopy';
import { formatDateTime } from '../../../../src/lib/i18n/format.js';

// REQ-UG-LEARNING-PERIOD-BANNER-HISTORY-UNDO-UI-20261103 (#6947):
// native parity. Real component callbacks run against a hook shim; only the
// native host primitives, navigation and the RPC transport are substituted.
const host = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void };
  let slots: Slot[] = []; let cursor = 0; let writes = 0;
  const effects: Array<() => void> = [];
  const changed = (a?: readonly unknown[], b?: readonly unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => x !== b[i]);
  const slot = () => slots[cursor++] ?? (slots[cursor - 1] = {});
  return {
    begin() { cursor = 0; },
    flush() { effects.splice(0).forEach((fn) => fn()); },
    reset() { slots.forEach((s) => s.cleanup?.()); slots = []; effects.length = 0; this.blurs.length = 0; },
    useState(initial: unknown) { const s = slot(); if (!('value' in s)) s.value = typeof initial === 'function' ? (initial as () => unknown)() : initial; return [s.value, (next: unknown) => { const last = s.value; s.value = typeof next === 'function' ? (next as (old: unknown) => unknown)(s.value) : next; if (s.value !== last) writes += 1; }]; },
    // State changes that would draw again.
    get writes() { return writes; },
    useRef(initial: unknown) { const s = slot(); if (!('value' in s)) s.value = { current: initial }; return s.value; },
    useMemo(fn: () => unknown, deps: readonly unknown[]) { const s = slot(); if (changed(s.deps, deps)) { s.value = fn(); s.deps = deps; } return s.value; },
    useCallback(fn: unknown, deps: readonly unknown[]) { const s = slot(); if (changed(s.deps, deps)) { s.value = fn; s.deps = deps; } return s.value; },
    useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) { const s = slot(); if (changed(s.deps, deps)) { s.deps = deps; effects.push(() => { s.cleanup?.(); s.cleanup = fn() || undefined; }); } },
    // expo-router runs a focus effect's cleanup on blur, and not again on a
    // later unmount or effect change; blur() stands for leaving the screen.
    blurs: [] as Array<() => void>,
    blur() { this.blurs.splice(0).forEach((leave) => leave()); },
    push: vi.fn(),
    announce: vi.fn(),
    rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
    app: {} as Record<string, unknown>,
    // #12334: the group clock read; held (no zone delivered) unless a test says otherwise.
    zones: vi.fn<() => Promise<Record<string, unknown>>>(async () => ({ released: false })),
  };
});
vi.mock('react', async (original) => ({ ...await original<typeof React>(), useState: host.useState, useRef: host.useRef, useMemo: host.useMemo, useCallback: host.useCallback, useEffect: host.useEffect, useLayoutEffect: host.useEffect }));
vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('expo-router', () => ({
  useFocusEffect: (fn: () => void | (() => void)) => host.useEffect(() => {
    const cleanup = fn();
    let left = false;
    const leave = () => { if (!left) { left = true; cleanup?.(); } };
    host.blurs.push(leave);
    return leave;
  }, [fn]),
  useRouter: () => ({ push: host.push }),
}));
vi.mock('./HomeAccountButton', () => ({ HomeAccountButton: 'Button' }));
vi.mock('../components/ui', () => ({ Body: 'Body', Button: 'Button', Card: 'Card', Heading: 'Heading', Notice: 'Notice' }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc: host.rpc }), session?.user?.id ?? 'member-a'), createCapturedSessionRpcClient: vi.fn(() => ({ rpc: host.rpc })) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => host.app }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: host.zones }));
vi.mock('../../../../src/features/learningPeriod/undoneSignal.js', () => ({ announceLearningUndone: host.announce }));
import { NativeLearningPeriodBanner, NativeLearningPeriodCard, NativePracticeBadge, NativePracticeHistory, useNativeLearningPeriod as useNativeLearningPeriodHook, useNativeLearningPeriodApi } from './NativeLearningPeriod';

type Node = React.ReactElement<Record<string, unknown>>;
type StartRefusalReason = 'failed' | 'notPermitted' | 'sharedDemo' | 'signInExpired' | 'unavailable' | 'used' | 'verifiedAdmin';
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!React.isValidElement<Record<string, unknown>>(value)) return [];
  // Hook-free helpers render inline; the history list is a child with hooks of its own.
  if (typeof value.type === 'function') return value.type.name === 'NativePracticeHistory' ? [value] : nodes((value.type as (props: unknown) => unknown)(value.props));
  return [value, ...nodes(value.props.children)];
}
function text(value: unknown): string {
  return nodes(value).filter((node) => node.type === 'Body' || node.type === 'Heading' || node.type === 'Notice')
    .map((node) => [node.props.children].flat().filter((part) => typeof part === 'string').join('')).join('\n');
}
function buttons(tree: unknown) { return nodes(tree).filter((node) => node.type === 'Button').map((node) => node.props.label as string); }
function press(tree: unknown, label: string) {
  const button = nodes(tree).find((node) => node.type === 'Button' && node.props.label === label);
  expect(button, label).toBeDefined();
  (button?.props.onPress as () => void)();
}
const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
async function rendered<T>(render: () => T): Promise<T> {
  host.begin(); render(); host.flush(); await settle();
  host.begin(); const tree = render(); host.flush(); await settle();
  host.begin(); return render() ?? tree;
}

const DAY = 24 * 60 * 60 * 1000;
function row(id: string, actionKind: string, extra: Record<string, unknown> = {}) {
  return { id, actionKind, domain: 'tasks', disposition: 'reverse', targetTable: 'public.chapter_tasks', targetId: 'task-a', parentEntryId: null,
    state: 'active', version: 1, createdAt: '2026-11-04T14:00:00Z', undoneAt: null, keptAt: null, sent: false, undoable: true, ...extra };
}
function period(extra: Partial<LearningPeriod> = {}): LearningPeriod {
  const endAt = new Date(Date.now() + 9 * DAY).toISOString();
  return { organizationId: 'org', used: true, running: true, periodId: 'p', lengthDays: 14, startsAt: new Date(Date.now() - DAY).toISOString(),
    endsAt: endAt, endedEarlyAt: null, closedAt: null, endAt, isAdmin: false, ...extra };
}
function api(overrides: Partial<LearningPeriodApi> = {}, rows: unknown[] = [], running = true): LearningPeriodApi {
  return {
    period: vi.fn<LearningPeriodApi['period']>().mockResolvedValue(period()),
    start: vi.fn<LearningPeriodApi['start']>().mockResolvedValue(period({ isAdmin: true })),
    endEarly: vi.fn<LearningPeriodApi['endEarly']>().mockResolvedValue(period({ running: false })),
    history: vi.fn<LearningPeriodApi['history']>().mockResolvedValue({ running, entries: normalizeHistory({ entries: rows })?.entries ?? [] }),
    undo: vi.fn<LearningPeriodApi['undo']>().mockResolvedValue({ status: 'undone', undoneCount: 1 }),
    ...overrides,
  };
}
const authenticated = (overrides: Record<string, unknown> = {}) => ({ mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'fictional-session' }, organizationID: 'org', ...overrides });

function liveClient(current: LearningPeriod | null, refusal: { code: string; hint?: string; message: string } | null = null) {
  host.app = authenticated({ mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'fictional-session' }, sampleHat: null });
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: typeof refusal }> => {
    if (name === 'get_organization_learning_period') return { data: current, error: null };
    if (name === 'list_my_learning_history') return { data: { running: current?.running ?? false, entries: [row('e1', 'task_edit')] }, error: null };
    if (name === 'undo_my_learning_action') return { data: { status: 'undone', undoneCount: 1 }, error: null };
    return { data: current, error: refusal };
  });
  host.rpc.mockImplementation(rpc);
  return rpc;
}

afterEach(() => { host.reset(); host.push.mockReset(); host.announce.mockReset(); host.rpc.mockReset(); });

describe('native learning period copy', () => {
  it('keeps the period date and labelled clock through standard and daylight time', () => {
    expect(formatNativeLearningPeriodWhen('2026-11-17T14:14:00Z', 'America/New_York')).toBe('Tuesday, November 17 at 9:14 AM ET');
    expect(formatNativeLearningPeriodWhen('2026-07-17T14:14:00Z', 'America/New_York')).toBe('Friday, July 17 at 10:14 AM ET');
    expect(formatNativeLearningPeriodWhen('2026-11-17T14:14:00Z', 'America/New_York', 'es')).toMatch(/martes, 17 de noviembre a las 9:14 a\.\s?m\. ET/i);
    expect(formatNativeLearningPeriodWhen('nonsense', 'America/New_York')).toBe('');
  });

  const familyKinds = ['member_directory_export_request', 'survey_export_request', 'ballot_nominations_export_request', 'case_export_request',
    'organization_export_request', 'analytics_export_request', 'coordination_export_request', 'digital_action_export_request',
    'automation_activate', 'automation_definition_save', 'automation_switch',
    'case_assign', 'case_claim', 'case_access_grant', 'case_access_revoke', 'case_restriction',
    'retaliation_report_submit', 'retaliation_report_withdraw', 'retaliation_pattern_note'];
  const familyKeys = ['learningPeriod.domain.exports', 'learningPeriod.domain.automations', 'learningPeriod.domain.case_access',
    ...familyKinds.map((kind) => `learningPeriod.kind.${kind}`)] as Array<keyof typeof learningPeriodCatalogue.en>;
  for (const key of familyKeys) {
    it(`names ${key} in English and Spanish`, () => {
      expect(learningPeriodText(key)).toBe(learningPeriodCatalogue.en[key]);
      expect(learningPeriodText(key, undefined, 'es')).toBe(learningPeriodCatalogue.es[key]);
    });
  }
  it('says exactly what the web says in English and Spanish, kept inside apps/mobile', () => {
    expect(learningPeriodCopy).toEqual(learningPeriodCatalogue.en);
    expect(learningPeriodSpanishCopy).toEqual(Object.fromEntries(Object.entries(learningPeriodCatalogue.es).map(([key, text]) => [key, text])));
    expect(learningPeriodText('learningPeriod.banner.ends', { when: 'Friday' })).toBe('Learning period ends Friday');
    expect(learningPeriodText('learningPeriod.banner.ends', { when: 'viernes' }, 'es')).toBe('El período de aprendizaje termina el viernes');
    expect(learningPeriodText('learningPeriod.banner.ends', { when: null })).toBe('Learning period ends ');
    expect(learningPeriodText('learningPeriod.kind.event_later')).toBe('learningPeriod.kind.event_later');
  });
  it.each<StartRefusalReason>(['failed', 'notPermitted', 'sharedDemo', 'signInExpired', 'unavailable', 'used', 'verifiedAdmin'])(
    'keeps the web Start refusal %s in Spanish on the phone', (reason) => {
      const key: `learningPeriod.offer.${StartRefusalReason}` = `learningPeriod.offer.${reason}`;
      expect(learningPeriodText(key, undefined, 'es')).toBe(learningPeriodCatalogue.es[key]);
    },
  );

  it('says exactly what the web says in English, kept inside apps/mobile', () => {
    expect(learningPeriodCopy).toEqual(learningPeriodCatalogue.en);
    expect(learningPeriodText('learningPeriod.banner.ends', { when: 'Friday' })).toBe('Learning period ends Friday');
    expect(learningPeriodText('learningPeriod.banner.ends', { when: null })).toBe('Learning period ends ');
    expect(learningPeriodText('learningPeriod.kind.event_later')).toBe('learningPeriod.kind.event_later');
  });
});

describe('native learning period', () => {
  it.each(['member', 'steward', 'coordinator', 'advisor', 'admin', 'vp'])('hides the unused-period offer for the shared %s persona', async (sampleHat) => {
    liveClient(period({ used: false, running: false, isAdmin: true }));
    host.app.sampleHat = sampleHat;
    expect(await rendered(() => NativeLearningPeriodCard())).toBeNull();
  });

  it('hides End early for the shared Admin while keeping period reads, history and Undo', async () => {
    const rpc = liveClient(period({ isAdmin: true }));
    host.app.sampleHat = 'admin';
    const tree = await rendered(() => NativeLearningPeriodCard());
    expect(text(tree)).toMatch(/Learning period ends /);
    expect(buttons(tree)).not.toContain('End early');
    expect(nodes(tree).some((node) => node.type === NativePracticeHistory)).toBe(true);
    host.reset();
    const client = await rendered(() => useNativeLearningPeriodApi());
    expect(await client?.period()).toMatchObject({ isAdmin: false, running: true });
    await expect(client?.start(7)).rejects.toMatchObject({ code: 'shared-demo-account' });
    await expect(client?.endEarly()).rejects.toMatchObject({ code: 'shared-demo-account' });
    expect(rpc).not.toHaveBeenCalledWith('start_organization_learning_period', expect.anything());
    expect(rpc).not.toHaveBeenCalledWith('end_organization_learning_period_early', expect.anything());
    host.reset();
    const history = () => NativePracticeHistory({ api: client!, running: true, onChanged: vi.fn() });
    let entries = await rendered(history);
    expect(text(entries)).toContain('Your practice history');
    press(entries, 'Undo: Edited a task');
    host.begin(); entries = history();
    press(entries, 'Undo');
    await settle();
    expect(rpc).toHaveBeenCalledWith('undo_my_learning_action', { p_entry_id: 'e1', p_expected_version: 1 });
  });

  it('rebuilds the client when sampleHat changes and keeps real organization controls', async () => {
    const rpc = liveClient(period({ isAdmin: true }));
    host.app.sampleHat = 'admin';
    const persona = await rendered(() => useNativeLearningPeriodApi());
    host.app.sampleHat = null;
    const real = await rendered(() => useNativeLearningPeriodApi());
    expect(await real?.period()).toMatchObject({ isAdmin: true });
    expect(real).not.toBe(persona);
    await real?.start(7);
    await real?.endEarly();
    expect(rpc).toHaveBeenCalledWith('start_organization_learning_period', { p_length_days: 7 });
    expect(rpc).toHaveBeenCalledWith('end_organization_learning_period_early', {});
  });

  it.each(['start', 'end'])('explains a server shared-demo refusal for %s without retry or two-step advice', async (action) => {
    liveClient(period({ isAdmin: true, used: action === 'end', running: action === 'end' }),
      { code: '42501', hint: 'shared-demo-account', message: 'shared persona refused' });
    const view = () => NativeLearningPeriodCard();
    let tree = await rendered(view);
    if (action === 'end') {
      press(tree, 'End early');
      host.begin(); tree = view();
      press(tree, 'End the learning period');
    } else press(tree, 'Start the learning period');
    await settle();
    tree = await rendered(view);
    expect(text(tree)).toContain(action === 'start'
      ? 'The learning period cannot be started from the shared demo.'
      : 'The shared demo cannot change the learning period.');
    expect(text(tree)).not.toMatch(/try again|check your connection|complete.*two-step|check.*two-step/i);
  });

  describe.each<'en' | 'es'>(['en', 'es'])('native Start feedback in %s', (language) => {
    afterEach(() => { delete host.app.memberLanguage; });

    it.each<{ reason: StartRefusalReason; code: string; message: string }>([
      { reason: 'notPermitted', code: '42501', message: 'administrator required' },
      { reason: 'verifiedAdmin', code: '42501', message: 'admin role with verified sign-in required' },
      { reason: 'unavailable', code: '42501', message: 'learning period unavailable for this organization' },
      { reason: 'sharedDemo', code: '42501', message: 'the shared demo learning period cannot be started or ended from a demo account' },
      { reason: 'used', code: '55000', message: 'learning period already used' },
      { reason: 'signInExpired', code: 'PGRST301', message: 'JWT expired' },
      { reason: 'signInExpired', code: 'PGRST303', message: 'JWT expired' },
      { reason: 'failed', code: 'PGRST303', message: 'JWT audience is invalid' },
      { reason: 'failed', code: '', message: 'Failed to fetch' },
    ])('shows $reason for $code $message', async ({ reason, code, message }) => {
      const rpc = liveClient(period({ isAdmin: true, used: false, running: false }), { code, message });
      host.app.memberLanguage = language;
      const days7 = learningPeriodCatalogue[language]['learningPeriod.offer.days7'];
      const startLabel = learningPeriodCatalogue[language]['learningPeriod.offer.start'];
      const view = () => NativeLearningPeriodCard();
      const tree = await rendered(view);
      press(tree, days7);
      host.begin(); press(view(), startLabel);
      await settle();
      const result = await rendered(view);
      const notice = nodes(result).find((node) => node.type === 'Notice');
      expect(notice?.props.children).toBe(learningPeriodCatalogue[language][`learningPeriod.offer.${reason}`]);
      expect(rpc).toHaveBeenCalledWith('start_organization_learning_period', { p_length_days: 7 });
      if (reason === 'sharedDemo') expect(buttons(result)).not.toContain(startLabel);
      else expect(nodes(result).find((node) => node.props.label === days7)?.props.selected).toBe(true);
    });

    it.each([false, true])('keeps the unconfirmed Start notice until End is acknowledged (acknowledged: %s)', async (acknowledged) => {
      let current = period({ isAdmin: true, used: false, running: false });
      liveClient(current);
      host.app.memberLanguage = language;
      const startLabel = learningPeriodCatalogue[language]['learningPeriod.offer.start'];
      const endEarlyLabel = learningPeriodCatalogue[language]['learningPeriod.endEarly'];
      const endGoLabel = learningPeriodCatalogue[language]['learningPeriod.endEarly.go'];
      host.rpc.mockImplementation(async (name) => {
        if (name === 'start_organization_learning_period') {
          current = period({ isAdmin: true });
          throw new TypeError('Failed to fetch');
        }
        if (name === 'end_organization_learning_period_early') {
          if (!acknowledged) return { data: null, error: { code: '42501', message: 'admin role required' } };
          current = period({ isAdmin: true, running: false });
        }
        return { data: current, error: null };
      });
      const view = () => NativeLearningPeriodCard();
      press(await rendered(view), startLabel);
      await settle();
      const result = await rendered(view);
      const startNotice = learningPeriodCatalogue[language]['learningPeriod.offer.failed'];
      expect(text(result)).toContain(startNotice);
      expect(buttons(result)).not.toContain(startLabel);

      press(result, endEarlyLabel);
      host.begin(); press(view(), endGoLabel);
      await settle();
      const afterEnd = await rendered(view);
      if (acknowledged) {
        expect(text(afterEnd)).toContain(learningPeriodCatalogue[language]['learningPeriod.endEarly.done']);
        expect(text(afterEnd)).not.toContain(startNotice);
      } else {
        expect(text(afterEnd)).toContain(learningPeriodCatalogue[language]['learningPeriod.endEarly.failed']);
        expect(text(afterEnd)).toContain(startNotice);
      }
    });
  });

  it('renders each export kind with its own label and the permanent sent state', async () => {
    const kinds: Array<'member_directory_export_request' | 'survey_export_request' | 'ballot_nominations_export_request' | 'case_export_request'> =
      ['member_directory_export_request', 'survey_export_request', 'ballot_nominations_export_request', 'case_export_request'];
    const rows = kinds.map((kind, index) => row(`export-${index}`, kind, { domain: 'exports', disposition: 'permanent', state: 'kept', undoable: false }));
    const client = api({}, rows);
    const tree = await rendered(() => NativePracticeHistory({ api: client, running: true, onChanged: vi.fn() }));
    for (const kind of kinds) expect(text(tree)).toContain(`${learningPeriodCatalogue.en[`learningPeriod.kind.${kind}`]} · Sent`);
    expect(text(tree)).not.toContain('A practice action in');
    expect(buttons(tree)).not.toContain('Undo');
  });
  it('lists available, sent, final and undone lines and undoes with the chain confirmed', async () => {
    const rows = [
      row('e3', 'task_move', { createdAt: '2026-11-04T14:03:00Z' }),
      row('s1', 'task_message', { disposition: 'permanent', state: 'kept', undoable: false, createdAt: '2026-11-04T14:02:30Z' }),
      row('e2', 'task_edit', { createdAt: '2026-11-04T14:02:00Z' }),
      row('e1', 'task_create', { createdAt: '2026-11-04T14:01:00Z' }),
      row('f1', 'task_file_remove', { disposition: 'permanent', state: 'kept', undoable: false, targetTable: 'public.chapter_task_files' }),
      row('u1', 'task_create', { targetId: 'other', state: 'undone', undoable: false }),
    ];
    const client = api({}, rows);
    const onChanged = vi.fn();
    const view = () => NativePracticeHistory({ api: client, running: true, onChanged });
    let tree = await rendered(view);
    const copy = text(tree);
    expect(copy).toContain('Sent a task message · Sent');
    expect(copy).toContain('This went out and stays sent. Undo cannot recall it.');
    expect(copy).toContain('Removed a task file · Final');
    expect(copy).toContain('You undid this. It is hidden, not erased.');
    expect(buttons(tree)).toEqual(['Refresh', 'Undo: Moved a task', 'Undo: Edited a task', 'Undo: Created a task']);
    press(tree, 'Undo: Created a task');
    host.begin(); tree = view();
    expect(text(tree)).toContain('This also undoes 2 later steps you took.');
    expect(text(tree)).toContain('Sent a task message: stays sent');
    expect(client.undo).not.toHaveBeenCalled();
    press(tree, 'Undo');
    await settle();
    expect(client.undo).toHaveBeenCalledWith('e1', 1);
    expect(onChanged).toHaveBeenCalled();
  });

  // #7027: the screens showing what an undo took back re-read it.
  it('announces the kinds an undo took back, and nothing when it is refused', async () => {
    const rows = [row('p1', 'own_channel_notifications', { domain: 'settings', targetTable: 'public.chapter_space_notification_settings', targetId: 'space:me' })];
    const client = api({}, rows);
    const view = () => NativePracticeHistory({ api: client, running: true, onChanged: vi.fn() });
    let tree = await rendered(view);
    press(tree, 'Undo: Changed your notifications for a campaign space');
    host.begin(); tree = view();
    press(tree, 'Undo');
    await settle();
    expect(host.announce).toHaveBeenCalledTimes(1);
    expect(host.announce).toHaveBeenCalledWith(expect.arrayContaining(['own_channel_notifications']));
    host.reset(); host.announce.mockReset();
    const refused = api({ undo: vi.fn<LearningPeriodApi['undo']>().mockRejectedValue(Object.assign(new Error('this has changed since your practice action'), { code: '40001' })) }, rows);
    const again = () => NativePracticeHistory({ api: refused, running: true, onChanged: vi.fn() });
    tree = await rendered(again);
    press(tree, 'Undo: Changed your notifications for a campaign space');
    host.begin(); tree = again();
    press(tree, 'Undo');
    await settle();
    expect(refused.undo).toHaveBeenCalled();
    expect(host.announce).not.toHaveBeenCalled();
  });

  it('shows the refusal on the line and offers no Undo for it', async () => {
    const client = api({ undo: vi.fn<LearningPeriodApi['undo']>().mockRejectedValue(Object.assign(new Error('someone else has changed this since'), { code: '40001' })) }, [row('e1', 'task_edit')]);
    const view = () => NativePracticeHistory({ api: client, running: true, onChanged: vi.fn() });
    let tree = await rendered(view);
    press(tree, 'Undo: Edited a task');
    host.begin(); tree = view();
    press(tree, 'Undo');
    await settle(); host.flush(); await settle();
    host.begin(); tree = view();
    expect(text(tree)).toContain('Someone else has changed this since.');
    expect(buttons(tree)).not.toContain('Undo: Edited a task');
  });

  it('reads Kept and Undone without Undo after the end', async () => {
    const client = api({}, [row('k1', 'task_edit', { state: 'kept', undoable: false }), row('u1', 'task_create', { state: 'undone', undoable: false })], false);
    const tree = await rendered(() => NativePracticeHistory({ api: client, running: false, onChanged: vi.fn() }));
    expect(text(tree)).toContain('These lines show what was kept and what you undid.');
    expect(text(tree)).toContain('Edited a task · Kept');
    expect(text(tree)).toContain('Created a task · Undone');
    expect(buttons(tree).some((label) => label.startsWith('Undo'))).toBe(false);
  });

  it('keeps the Practice badge on created items after the end and drops edit markers', () => {
    expect(text(NativePracticeBadge({ flag: 'practice', running: false }))).toBe('Practice');
    expect(text(NativePracticeBadge({ flag: 'practice_edit', running: true }))).toBe('Practice change');
    expect(NativePracticeBadge({ flag: 'practice_edit', running: false })).toBeNull();
  });

  it('shows the banner on Home and opens the history on Account', async () => {
    liveClient(period());
    const tree = await rendered(() => NativeLearningPeriodBanner());
    expect(text(tree)).toMatch(/^Learning period ends /);
    expect(text(tree)).toContain('Undo never unsends anything that already went out.');
    press(tree, 'Your practice history');
    expect(host.push).toHaveBeenCalledWith('/account');
  });

  it('renders the Home banner, Account card and Practice badge in Spanish', async () => {
    liveClient(period({ isAdmin: true }));
    host.app.memberLanguage = 'es';
    const banner = await rendered(() => NativeLearningPeriodBanner());
    expect(text(banner)).toContain('El período de aprendizaje termina el ');
    expect(text(banner)).toContain('Hasta entonces puedes deshacer casi todo lo que hagas aquí.');
    expect(buttons(banner)).toContain('Tu historial de práctica');
    host.reset();
    liveClient(period({ isAdmin: true }));
    host.app.memberLanguage = 'es';
    const card = await rendered(() => NativeLearningPeriodCard());
    expect(text(card)).toContain('Período de aprendizaje');
    expect(text(card)).toContain('El período de aprendizaje de tu organización está en curso.');
    expect(buttons(card)).toContain('Terminar antes');
    expect(text(NativePracticeBadge({ flag: 'practice', running: false }))).toBe('Práctica');
  });

  it('shows nothing for a signed-out or restricted session', async () => {
    host.app = { mode: 'authenticated', session: null, organizationID: 'org' };
    expect(await rendered(() => NativeLearningPeriodBanner())).toBeNull();
    host.reset();
    host.app = { mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'x' }, organizationID: 'org', sessionRestricted: true };
    expect(await rendered(() => NativeLearningPeriodCard())).toBeNull();
  });

  // REQ-UG-HOLD-LEARNING-PERIOD-OFFER-UNTIL-RELEASE-20261112 (#8581):
  // while the period is held the server's read answers null, and builds
  // already installed on iPhone and Android draw no banner, offer or Start.
  it('draws no banner, offer or Start when the server answers the period read with null', async () => {
    liveClient(null);
    expect(await rendered(() => NativeLearningPeriodBanner())).toBeNull();
    host.reset();
    const rpc = liveClient(null);
    expect(await rendered(() => NativeLearningPeriodCard())).toBeNull();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_organization_learning_period']);
  });

  // #8790 (the phone twin of #8782): a screen left open past the period's
  // end reads the period again then, and shows what the server answers.
  describe('a screen left open past the end of a running period', () => {
    const ending = () => { const endAt = new Date(Date.now() + 60 * 1000).toISOString(); return period({ endsAt: endAt, endAt }); };
    afterEach(() => { vi.useRealTimers(); });

    const offers: Array<[string, 'ended' | null]> = [['held', null], ['released', 'ended']];
    it.each(offers)('reads the period again at the end with the offer %s', async (_offer, phase) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const running = ending();
      const after = phase ? { ...running, running: false, closedAt: running.endAt } : null;
      const read = vi.fn<LearningPeriodApi['period']>().mockResolvedValueOnce(running).mockResolvedValue(after);
      const client = api({ period: read });
      const hook = () => useNativeLearningPeriodHook(client);
      const first = await rendered(hook);
      expect(first.phase).toBe('running');
      expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(61 * 1000);
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      const later = await rendered(hook);
      if (phase) {
        expect(later.phase).toBe(phase);
        expect(later.period?.running).toBe(false);
      } else {
        expect(later.period).toBeNull();
      }
      // One read at the end, not a loop.
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(read).toHaveBeenCalledTimes(2);
    });

    // A device clock ahead of the
    // server reads at the end while the server still says the period runs;
    // one more read a minute later settles it, and only one.
    it('reads once more a minute later when the read at the end still says it runs', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const running = ending();
      const read = vi.fn<LearningPeriodApi['period']>().mockResolvedValueOnce(running).mockResolvedValueOnce({ ...running }).mockResolvedValue(null);
      const client = api({ period: read });
      const hook = () => useNativeLearningPeriodHook(client);
      expect((await rendered(hook)).phase).toBe('running');
      await vi.advanceTimersByTimeAsync(61 * 1000);
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      await rendered(hook);
      await vi.advanceTimersByTimeAsync(61 * 1000);
      await settle();
      expect(read).toHaveBeenCalledTimes(3);
      expect((await rendered(hook)).period).toBeNull();
      await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
      expect(read).toHaveBeenCalledTimes(3);
    });
  });

  // A late read scheduled while the screen is blurred is
  // cleared when the screen unmounts or the client changes.
  describe('a late read scheduled on a blurred screen', () => {
    afterEach(() => { vi.useRealTimers(); });
    const blurredLateRead = async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const endAt = new Date(Date.now() + 60 * 1000).toISOString();
      const running = period({ endsAt: endAt, endAt });
      // The first read, then the end-timer read on the blurred screen, which
      // still says running (the device clock is ahead) and schedules a late read.
      const read = vi.fn<LearningPeriodApi['period']>().mockImplementation(async () => ({ ...running }));
      const client = api({ period: read });
      const hook = (current: LearningPeriodApi) => () => useNativeLearningPeriodHook(current);
      await rendered(hook(client));
      host.blur();
      await vi.advanceTimersByTimeAsync(61 * 1000);
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      return { read, hook };
    };

    it('is cleared when the screen unmounts', async () => {
      const { read } = await blurredLateRead();
      host.reset();
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('is cleared when the client changes', async () => {
      const { read, hook } = await blurredLateRead();
      const next = api({ period: vi.fn<LearningPeriodApi['period']>().mockResolvedValue(null) });
      await rendered(hook(next));
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  it('lets an administrator end early only after the one-way confirmation', async () => {
    const rpc = liveClient(period({ isAdmin: true }));
    host.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => (name === 'end_organization_learning_period_early'
      ? { data: period({ isAdmin: true, running: false, endedEarlyAt: new Date().toISOString() }), error: null }
      : rpc(name, args)));
    const view = () => NativeLearningPeriodCard();
    let tree = await rendered(view);
    expect(text(tree)).toContain("Your organization's learning period is running.");
    expect(text(tree)).toContain('People who join later do not get a separate period.');
    press(tree, 'End early');
    host.begin(); tree = view();
    expect(text(tree)).toContain('Ending cannot be reversed, and the period cannot be started again.');
    press(tree, 'End the learning period');
    await settle(); host.flush(); await settle();
    host.begin(); tree = view(); host.flush(); await settle();
    host.begin(); tree = view();
    expect(text(tree)).toContain('The learning period has ended. Everything done during it is kept.');
  });
});

// #17272: no answer came back, and the change may be stored all the same.
describe.each<'en' | 'es'>(['en', 'es'])('a learning period change without an answer, in %s', (language) => {
  const words = (key: keyof typeof learningPeriodCatalogue.en) => learningPeriodCatalogue[language][key];
  const say = {
    en: { endUnread: 'We could not confirm whether the learning period ended. It may have ended for everyone. Refresh to check before you try again.', endRunning: 'No answer came when you tried to end the learning period. It was read again and is still running.',
      undoUnread: 'We could not confirm whether this was undone. Check its line in the list before you try again.', undoNot: 'No answer came. Your practice history was read again and does not show this action as undone.', refresh: 'Refresh' },
    es: { endUnread: 'No pudimos confirmar si terminó el período de aprendizaje. Es posible que haya terminado para todos. Actualiza para comprobarlo antes de volver a intentarlo.', endRunning: 'No hubo respuesta cuando intentaste terminar el período de aprendizaje. Se volvió a consultar y sigue en curso.',
      undoUnread: 'No pudimos confirmar si esto se deshizo. Revisa su línea en la lista antes de volver a intentarlo.', undoNot: 'No hubo respuesta. Tu historial de práctica se volvió a consultar y no muestra esta acción como deshecha.', refresh: 'Actualizar' },
  }[language];
  const nothing = /Nothing changed|No cambió nada|no ha cambiado nada/iu;
  const offline = { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
  type Lost = 'no connection' | 'thrown' | 'a gateway' | 'unreadable';
  const losses: Record<Lost, () => { data: unknown; error: unknown }> = {
    'no connection': () => offline,
    'thrown': () => { throw new TypeError('Network request failed'); },
    'a gateway': () => ({ data: null, error: { message: '<html>502 Bad Gateway</html>' }, status: 502 }),
    'unreadable': () => ({ data: 'ok', error: null }),
  };
  const view = () => NativeLearningPeriodCard();
  const again = async () => { await settle(); return rendered(view); };
  // The server: what it holds, whether it can be read, and how the next end is answered.
  function server() {
    const held = { now: period({ isAdmin: true }) as LearningPeriod | null, unread: false, ends: [] as Array<() => { data: unknown; error: unknown }> };
    host.app = authenticated({ sampleHat: null, memberLanguage: language });
    host.rpc.mockImplementation(async (name) => {
      if (name === 'get_organization_learning_period') return held.unread ? offline : { data: held.now, error: null };
      if (name === 'end_organization_learning_period_early') return held.ends.shift()!();
      return { data: { running: held.now?.running ?? false, entries: [] }, error: null };
    });
    return held;
  }
  const end = async (tree: unknown) => {
    press(tree, words('learningPeriod.endEarly'));
    host.begin(); press(view(), words('learningPeriod.endEarly.go'));
    return again();
  };
  const ended = () => period({ isAdmin: true, running: false, endedEarlyAt: new Date().toISOString() });

  it.each<Lost>(['no connection', 'thrown', 'a gateway', 'unreadable'])('says that it ended when the next read shows that (%s)', async (lost) => {
    const held = server();
    held.ends = [() => { held.now = ended(); return losses[lost](); }];
    const tree = await end(await rendered(view));
    expect(text(tree)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(tree)).not.toMatch(nothing);
    expect(buttons(tree)).not.toContain(words('learningPeriod.endEarly'));
  });

  it('says so too while the offer is held and the server has no period left to show', async () => {
    const held = server();
    held.ends = [() => { held.now = null; return offline; }];
    expect(text(await end(await rendered(view)))).toBe(`${words('learningPeriod.title')}\n${words('learningPeriod.endEarly.done')}`);
  });

  it('says that it is still running when the next read shows that, and can end it then', async () => {
    const held = server();
    held.ends = [() => offline, () => { held.now = ended(); return { data: held.now, error: null }; }];
    const tree = await end(await rendered(view));
    expect(text(tree)).toContain(say.endRunning);
    expect(text(tree)).not.toMatch(nothing);
    const after = await end(tree);
    expect(text(after)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(after)).not.toContain(say.endRunning);
  });

  it('keeps "not confirmed" on the page while the period cannot be read, and Refresh settles it', async () => {
    const held = server();
    const start = await rendered(view);
    held.ends = [() => { held.now = ended(); held.unread = true; return offline; }];
    const tree = await end(start);
    expect(text(tree)).toContain(say.endUnread);
    expect(text(tree)).not.toMatch(nothing);
    held.unread = false;
    press(tree, say.refresh);
    const after = await again();
    expect(text(after)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(after)).not.toContain(say.endUnread);
  });

  it('does not call a second end a failure when the first had arrived after all', async () => {
    const held = server();
    held.ends = [() => offline, () => { held.now = ended(); return { data: null, error: { code: '55000', message: 'learning period not running' } }; }];
    const after = await end(await end(await rendered(view)));
    expect(text(after)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(after)).not.toMatch(nothing);
  });

  it.each([['a colleague ended it first', false, '55000', 'learning period not running'], ['an earlier end arrived late, and this one was refused', true, '42501', 'admin role with verified sign-in required']])('never says "nothing changed" above a period that has ended: %s', async (_what, before, code, message) => {
    const held = server();
    let tree = await rendered(view);
    if (before) { held.ends = [() => offline]; tree = await end(tree); }
    held.ends = [() => { held.now = ended(); return { data: null, error: { code, message } }; }];
    tree = await end(tree);
    expect(text(tree)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(tree)).not.toMatch(nothing);
  });

  it('keeps the line of an end that was answered when the held offer shows no period any more', async () => {
    const held = server();
    const tree = await rendered(view);
    const done = ended();
    held.ends = [() => { held.now = null; return { data: done, error: null }; }];
    const after = await end(tree);
    expect(text(after)).toBe(`${words('learningPeriod.title')}\n${words('learningPeriod.endEarly.done')}`);
    expect(buttons(after)).toEqual([]);
  });

  it.each([['42501', 'admin role with verified sign-in required'], ['55000', 'learning period not running']])('keeps the words of a refusal (%s)', async (code, message) => {
    const held = server();
    held.ends = [() => ({ data: null, error: { code, message } })];
    expect(text(await end(await rendered(view)))).toContain(words('learningPeriod.endEarly.failed'));
  });

  it('corrects a refusal when a later read shows that the period has ended', async () => {
    const held = server();
    held.ends = [() => ({ data: null, error: { code: '42501', message: 'admin role with verified sign-in required' } })];
    const tree = await end(await rendered(view));
    expect(text(tree)).toContain(words('learningPeriod.endEarly.failed'));
    held.now = ended();
    (nodes(tree).find((node) => node.type === NativePracticeHistory)?.props.onChanged as () => void)();
    const after = text(await again());
    expect(after).toContain(words('learningPeriod.endEarly.done'));
    expect(after).not.toMatch(nothing);
  });

  it('keeps the words of a refusal also while the period cannot be read', async () => {
    const held = server();
    held.ends = [() => { held.unread = true; return { data: null, error: { code: '42501', message: 'admin role with verified sign-in required' } }; }];
    const shown = text(await end(await rendered(view)));
    expect(shown).toContain(words('learningPeriod.endEarly.failed'));
    expect(shown).not.toContain(say.endUnread);
  });

  it('does not take back that the period has ended when a later read fails', async () => {
    const held = server();
    held.ends = [() => { held.now = ended(); return offline; }];
    const tree = await end(await rendered(view));
    expect(text(tree)).toContain(words('learningPeriod.endEarly.done'));
    held.unread = true;
    (nodes(tree).find((node) => node.type === NativePracticeHistory)?.props.onChanged as () => void)();
    const after = text(await again());
    expect(after).toContain(words('learningPeriod.endEarly.done'));
    expect(after).not.toContain(say.endUnread);
  });

  // The history keeps the line about an undo, and it lives on this card.
  it('keeps the practice history on the page when the period cannot be read after an undo', async () => {
    const held = server();
    const tree = await rendered(view);
    const history = () => nodes(tree).find((node) => node.type === NativePracticeHistory);
    held.unread = true;
    (history()?.props.onChanged as () => void)();
    const after = await again();
    expect(nodes(after).some((node) => node.type === NativePracticeHistory)).toBe(true);
    expect(text(after)).toContain(words('learningPeriod.running.admin').split('{when}')[0]);
  });

  it('never keeps the period of another organization, whose End would end the wrong one', async () => {
    const held = server();
    expect(text(await rendered(view))).toContain(words('learningPeriod.running.admin').split('{when}')[0]);
    held.unread = true;
    host.app = authenticated({ sampleHat: null, memberLanguage: language, organizationID: 'org-b' });
    expect(await again()).toBeNull();
  });

  it('says only that the period has ended when its end was answered and the read after it fails', async () => {
    const held = server();
    held.ends = [() => { held.unread = true; return { data: ended(), error: null }; }];
    const tree = await end(await rendered(view));
    expect(text(tree)).toContain(words('learningPeriod.endEarly.done'));
    expect(text(tree)).not.toContain(words('learningPeriod.running.admin').split('{when}')[0]);
    expect(buttons(tree)).not.toContain(words('learningPeriod.endEarly'));
  });

  it('keeps the period also when a gateway answers the read with a code', async () => {
    server();
    const tree = await rendered(view);
    host.rpc.mockImplementation(async () => ({ data: null, error: { code: '57P01', message: 'terminating connection' }, status: 503 }));
    (nodes(tree).find((node) => node.type === NativePracticeHistory)?.props.onChanged as () => void)();
    expect(nodes(await again()).some((node) => node.type === NativePracticeHistory)).toBe(true);
  });

  it('reads as ended when its end passes without a connection', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const held = server();
      const endAt = new Date(Date.now() + 60 * 1000).toISOString();
      held.now = period({ isAdmin: true, endsAt: endAt, endAt });
      expect(buttons(await rendered(view))).toContain(words('learningPeriod.endEarly'));
      held.unread = true;
      const before = host.writes;
      await vi.advanceTimersByTimeAsync(61 * 1000);
      await settle();
      expect(host.writes).toBeGreaterThan(before);
      expect(buttons(await rendered(view))).not.toContain(words('learningPeriod.endEarly'));
    } finally { vi.useRealTimers(); }
  });

  it('takes the card away when the server refuses the read', async () => {
    server();
    const tree = await rendered(view);
    host.rpc.mockImplementation(async () => ({ data: null, error: { code: '42501', message: 'organization membership required' } }));
    (nodes(tree).find((node) => node.type === NativePracticeHistory)?.props.onChanged as () => void)();
    expect(await again()).toBeNull();
  });

  // Undo
  const undoOnce = async (client: LearningPeriodApi) => {
    host.app = authenticated({ memberLanguage: language });
    const list = () => NativePracticeHistory({ api: client, running: true, onChanged: vi.fn() });
    const label = words('learningPeriod.line.undoLabel').replace('{action}', words('learningPeriod.kind.task_edit'));
    press(await rendered(list), label);
    host.begin(); press(list(), words('learningPeriod.confirm.go'));
    await settle();
    return { list, label, tree: await rendered(list) };
  };
  const lostUndo = () => vi.fn<LearningPeriodApi['undo']>().mockRejectedValue(Object.assign(new Error('Network request failed'), { code: null, status: 0 }));
  const historyOf = (...extra: Record<string, unknown>[]) => {
    const read = vi.fn<LearningPeriodApi['history']>();
    for (const more of extra) read.mockResolvedValueOnce({ running: true, entries: normalizeHistory({ entries: [row('e1', 'task_edit', more)] })?.entries ?? [] });
    return read;
  };

  it('says that an undo went through when the history shows it, and tells the other screens', async () => {
    const { tree } = await undoOnce(api({ undo: lostUndo(), history: historyOf({}, { state: 'undone', undoable: false }) }));
    expect(text(tree)).toContain(words('learningPeriod.done'));
    expect(text(tree)).not.toMatch(nothing);
    expect(host.announce).toHaveBeenCalledWith(expect.arrayContaining(['task_edit']));
  });

  it('says that the history does not show an undo, and offers it again', async () => {
    const { tree, label } = await undoOnce(api({ undo: lostUndo(), history: historyOf({}, {}) }));
    expect(text(tree)).toContain(say.undoNot);
    expect(text(tree)).not.toMatch(nothing);
    expect(buttons(tree)).toContain(label);
    expect(host.announce).not.toHaveBeenCalled();
  });

  it('corrects the line when an undo arrives after the first history that was read', async () => {
    const { list, tree } = await undoOnce(api({ undo: lostUndo(), history: historyOf({}, {}, { state: 'undone', undoable: false }) }));
    expect(text(tree)).toContain(say.undoNot);
    press(tree, say.refresh);
    await settle();
    const after = text(await rendered(list));
    expect(after).toContain(words('learningPeriod.done'));
    expect(after).not.toContain(say.undoNot);
    expect(host.announce).toHaveBeenCalledWith(expect.arrayContaining(['task_edit']));
  });

  it('settles an undo from the older page that holds its line', async () => {
    const many = Array.from({ length: 50 }, (_, index) => row(`n${index}`, 'task_move', { targetId: `other-${index}` }));
    const page = (...rows: unknown[]) => ({ running: true, entries: normalizeHistory({ entries: rows })?.entries ?? [] });
    const read = vi.fn<LearningPeriodApi['history']>().mockResolvedValueOnce(page(row('e1', 'task_edit')))
      .mockResolvedValueOnce(page(...many)).mockResolvedValueOnce(page(row('e1', 'task_edit', { state: 'undone', undoable: false })));
    const { list, tree } = await undoOnce(api({ undo: lostUndo(), history: read }));
    expect(text(tree)).toContain(say.undoUnread);
    press(tree, words('learningPeriod.history.older'));
    await settle();
    const after = text(await rendered(list));
    expect(after).toContain(words('learningPeriod.done'));
    expect(after).not.toContain(say.undoUnread);
    expect(host.announce).toHaveBeenCalledWith(expect.arrayContaining(['task_edit']));
  });

  it('says that an undo is not confirmed while the history cannot be read, and Refresh settles it', async () => {
    const history = historyOf({});
    history.mockRejectedValueOnce(new Error('offline'));
    history.mockResolvedValueOnce({ running: true, entries: normalizeHistory({ entries: [row('e1', 'task_edit', { state: 'undone', undoable: false })] })?.entries ?? [] });
    const { list, tree } = await undoOnce(api({ undo: lostUndo(), history }));
    expect(text(tree)).toContain(say.undoUnread);
    expect(text(tree)).not.toMatch(nothing);
    press(tree, say.refresh);
    await settle();
    const after = await rendered(list);
    expect(text(after)).toContain(words('learningPeriod.done'));
    expect(text(after)).not.toContain(say.undoUnread);
  });
});

// #12334: Your practice history showed each entry on the phone's own clock,
// with no zone and always in English. It now shows the viewer's chapter clock
// (their delivered unit clock) with the zone named, in the app's language.
describe('native practice history times', () => {
  const pacific = { released: true, memberClock: { chapterId: 'chapter-1', timeZone: 'America/Los_Angeles' } };
  async function historyText(language: 'en' | 'es', createdAt = '2026-11-04T14:00:00Z', rows = [row('e1', 'task_edit', { createdAt })]) {
    host.app = authenticated({ chapterMemberships: [{ selected: true, chapterID: 'chapter-1' }], memberLanguage: language });
    host.zones.mockResolvedValue(pacific);
    const client = api({}, rows);
    return text(await rendered(() => NativePracticeHistory({ api: client, running: true, onChanged: vi.fn() })));
  }
  afterEach(() => { host.zones.mockReset(); host.zones.mockImplementation(async () => ({ released: false })); });

  it('names the zone of the viewer\'s unit clock in English', async () => {
    const shown = await historyText('en');
    expect(shown).toContain('Nov 4, 2026, 6:00 AM PST');
    expect(shown).not.toMatch(/2:00 PM|9:00 AM/u);
  });

  it('writes the time in Spanish on a Spanish phone, still naming the zone', async () => {
    const shown = await historyText('es');
    expect(shown).toMatch(/4 nov 2026, 6:00 a\.\s?m\. PST/u);
    expect(shown).not.toContain('Nov 4');
  });

  it('never crashes on a stamp nothing can read (the history model drops that entry)', async () => {
    const shown = await historyText('en', 'not a time');
    expect(shown).toContain('Your practice history');
    expect(shown).not.toContain('Edited a task');
  });

  // Tooling ledger 1081: the fallback line itself, in the app's language.
  it('falls back to the app\'s language for a stamp only the general reader understands', async () => {
    const stamp = 'Wed, 04 Nov 2026 14:00:00 GMT';
    const shown = await historyText('es', stamp);
    expect(shown.split('\n')).toContain(formatDateTime(stamp, 'es'));
    expect(formatDateTime(stamp, 'es')).not.toBe(formatDateTime(stamp, 'en'));
  });

  // Tooling ledger 1081: no group clock read while there is nothing to show.
  it('reads the group clock only once there is an entry to show', async () => {
    await historyText('en', undefined, []);
    expect(host.zones).not.toHaveBeenCalled();
    host.reset();
    await historyText('en');
    expect(host.zones).toHaveBeenCalled();
  });
});
