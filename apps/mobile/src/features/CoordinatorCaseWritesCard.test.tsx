// @vitest-environment jsdom
import { stubSessionWriter, tableStandIn } from '../testing/stubSessionWriter';
import { act, createElement as h, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REST_REQUEST_TIMED_OUT } from '../services/authFetch';
import { AccessibilityInfo, Alert, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
// (#9091), part 4: the coordinator's case writes on their own: each goes
// through the website's coordinator routine, then hands the case screen its
// onChanged, which writes the updated_case access-history entry (#9120) and
// rereads the case (coordinatorCaseWrites.screen.test.tsx).
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
  language: 'en' as 'en' | 'es',
  pick: 0,
  check: vi.fn<() => Promise<'current' | 'unavailable' | 'changed'>>(),
  deadlineMs: null as number | null,
  // The session writer refuses before sending (its own WriterSessionChanged).
  writerRefuses: false,
  // #16114: what the case holds, and a read of it that fails.
  stored: {} as Record<string, Record<string, unknown>[]>,
  readError: null as unknown,
  // #15869: a column this database does not have yet.
  missingColumn: null as string | null,
}));
// #9440: a shorter write deadline for the timeout rows only.
type ReadDeadlineModule = typeof import('../lib/readDeadline');
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, port.deadlineMs ?? ms) };
});
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    ...ui,
    Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => h(Text, { accessibilityRole }, children),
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
// #9240 PR E: the one signed-in fixture (src/testing/retainedDraftHarness),
// synced into the draft holder before each render as the provider does.
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language }) };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', input: '#FFFFFF', border: '#827486', primary: '#3D2A4F', destructive: '#9A1B1B', mutedForeground: '#615568', appearance: 'light' }) }));
vi.mock('../services/supabase', async () => {
  const fixture = await (() => ({ getSupabaseClient: () => ({ rpc: port.rpc, from: tableStandIn((table, columns) => ({ rows: port.stored[table] ?? [], error: port.missingColumn && columns.includes(port.missingColumn) ? { code: '42703' } : port.readError })) }) }))();
  return { ...fixture, captureSessionWriter: () => ({ ...stubSessionWriter(() => { if (port.writerRefuses) throw new WriterSessionChanged(); return fixture.getSupabaseClient(); }), check: port.check }) };
});
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { nativeUiText } from '../lib/nativeUiCopy';
import { CoordinatorCaseWritesCard } from './CoordinatorCaseWritesCard';
import { useApp } from '../state/AppProvider';
import { boot, leaveChapter, leaveOrganization, mfa, otherAccount, restore, signIn, signOut, unconfirmReads } from '../testing/retainedDraftHarness';
import type { MemberCaseDetail } from '../models/member';

const props = { caseID: 'case-1', currentDeadline: '2026-12-01' };
let screen: Rendered | null = null;
const onChanged = vi.fn<() => Promise<MemberCaseDetail | null>>();
const onRefresh = vi.fn<() => Promise<MemberCaseDetail | null>>();
// The case as the screen's reread returns it.
const reread: MemberCaseDetail = {
  item: { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline: '2026-12-01', caseType: 'Pay', step: 'intake', status: 'active', updatedAt: '2026-11-19T12:00:00Z' },
  updates: [],
};
beforeEach(() => {
  signIn('chapterless');
  port.deadlineMs = null;
  port.writerRefuses = false;
  port.stored = { member_cases: [{ id: 'case-1', deadline: '2026-12-01' }] }; port.readError = null; port.missingColumn = null;
  port.check.mockReset().mockResolvedValue('current');
  port.language = 'en';
  port.pick = Date.parse('2026-11-18T15:00:00Z');
  port.rpc.mockResolvedValue({ data: { id: 'row' }, error: null });
  onChanged.mockResolvedValue(reread);
  onRefresh.mockResolvedValue(reread);
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.rpc.mockReset(); onChanged.mockReset(); onRefresh.mockReset(); });

async function type(label: string, value: string) {
  const input = getExposed(screen!.container, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const names = () => port.rpc.mock.calls.map(([name]) => name);

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android';
  label: string; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', label: 'Issue note',
    hint: 'Enter a note of up to 4000 characters. Extra pasted text is cut.',
    near: '3200 of 4000 characters', full: 'Limit reached: 4000 characters.',
  },
  {
    language: 'es', platform: 'android', label: 'Nota del asunto',
    hint: 'Escribe una nota de hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '3200 de 4000 caracteres', full: 'Llegó al límite de 4000 caracteres.',
  },
])('shows the campaign lead note limit before typing in $language', async ({ language, platform, label, hint, near, full }) => {
  port.language = language;
  setPlatform(platform);
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  const field = getExposed(screen.container, label);
  expect(field.getAttribute('aria-description')).toBe(hint);
  expect(screen.container.textContent).toContain(hint);
  expect(field.getAttribute('maxlength')).toBe('4000');
  await type(label, 'a'.repeat(3200));
  expect(screen.container.textContent).toContain(near);
  await type(label, 'a'.repeat(4000));
  expect(getExposed(screen.container, full).getAttribute('role')).toBe('alert');
});

it('keeps accepted staff writes stale through unavailable then changed proof without follow-ups', async () => {
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  const plain = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  port.check.mockResolvedValueOnce('unavailable').mockResolvedValueOnce('changed');
  for (const text of ['First accepted note.', 'Second accepted note.']) {
    await type('Issue note', text); await press(getExposed(screen.container, 'Add issue note'));
    expect(getExposed(screen.container, 'Refresh the issue')).toBeTruthy();
    expect(screen.container.textContent).toContain('Issue note saved.');
    expect(onChanged).not.toHaveBeenCalled(); expect(onRefresh).not.toHaveBeenCalled();
  }
  // The only thing spoken is each write's own stale line, once per write
  // (#10918: the line had only a live region, so neither screen reader heard it).
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  const stale = 'Issue note saved. This screen could not be refreshed. Refresh the issue to see the change.';
  expect([...plain.mock.calls, ...queued.mock.calls].map((call) => String((call as unknown[])[0]))).toEqual([stale, stale]);
  expect(names()).toEqual(['coordinator_add_case_note', 'coordinator_add_case_note']);
  expect(port.check).toHaveBeenCalledTimes(2);
  plain.mockRestore(); queued.mockRestore();
});

it('keeps the next issue draft when the previous issue acknowledges a note', async () => {
  let release!: (value: { data: unknown; error: unknown }) => void;
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await type('Issue note', 'First issue note.');
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  await press(getExposed(screen.container, 'Add issue note'));
  const nextChanged = vi.fn(async () => reread);
  await screen.rerender(h(CoordinatorCaseWritesCard, { ...props, caseID: 'case-2', onChanged: nextChanged, onRefresh }));
  await type('Issue note', 'Second issue draft.');
  await act(async () => { release({ data: {}, error: null }); });
  expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('Second issue draft.');
  expect(onChanged).not.toHaveBeenCalled(); expect(nextChanged).not.toHaveBeenCalled();
  await press(getExposed(screen.container, 'Add issue note'));
  expect(nextChanged).toHaveBeenCalledOnce();
});

describe.each<'ios' | 'android'>(['ios', 'android'])('campaign lead issue writes on %s', (os) => {
  it('logs a contact with the employer and hands the change to the issue screen', async () => {
    setPlatform(os);
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    await press(getExposed(screen.container, 'Management'));
    await press(getExposed(screen.container, 'Meeting'));
    await press(getExposed(screen.container, 'Inbound'));
    await press(getExposed(screen.container, 'Contacted at: Choose date and time'));
    if (os === 'android') {
      await press(getExposed(screen.container, 'Pick date'));
      await press(getExposed(screen.container, 'Pick time'));
    } else {
      await press(getExposed(screen.container, 'Pick datetime'));
    }
    await type('Contact summary', ' Supervisor offered to restore the overtime slot. ');
    await press(getExposed(screen.container, 'Log contact'));
    expect(port.rpc.mock.calls).toEqual([['coordinator_log_case_contact_with', {
      p_case_id: 'case-1', p_contact_with: 'management', p_contact_type: 'meeting', p_direction: 'inbound', p_summary: 'Supervisor offered to restore the overtime slot.', p_contacted_at: '2026-11-18T15:00:00.000Z',
      p_operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
    }]]);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Contact logged.');
  });

  // #12809 (ios-coordinator-149): nothing is chosen for the coordinator.
  it('starts with no contact type or direction chosen and refuses a contact logged without them', async () => {
    setPlatform(os);
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    for (const name of ['The worker', 'Management', 'Someone else', 'Phone', 'Email', 'Meeting', 'Letter', 'Other', 'Outbound', 'Inbound', 'Internal']) {
      expect(getExposed(screen.container, name).getAttribute('aria-selected')).not.toBe('true');
    }
    await press(getExposed(screen.container, 'Contacted at: Choose date and time'));
    if (os === 'android') {
      await press(getExposed(screen.container, 'Pick date'));
      await press(getExposed(screen.container, 'Pick time'));
    } else {
      await press(getExposed(screen.container, 'Pick datetime'));
    }
    await type('Contact summary', 'HR asked for the overtime list.');
    await press(getExposed(screen.container, 'Log contact'));
    expect(names()).toEqual([]);
    expect(screen.container.textContent).toContain('Choose a contact type and direction and write a summary of 1 to 2,000 characters.');
    await press(getExposed(screen.container, 'Email'));
    await press(getExposed(screen.container, 'Log contact'));
    expect(names()).toEqual([]);
    await press(getExposed(screen.container, 'Inbound'));
    await press(getExposed(screen.container, 'Log contact'));
    expect(names()).toEqual([]);
    expect(screen.container.textContent).toContain('Choose with whom the contact was.');
    await press(getExposed(screen.container, 'The worker'));
    await press(getExposed(screen.container, 'Log contact'));
    expect(port.rpc).toHaveBeenCalledWith('coordinator_log_case_contact_with', expect.objectContaining({ p_contact_type: 'email', p_direction: 'inbound' }));
  });
});

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android';
  label: string; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', label: 'Contact summary',
    hint: 'Enter a summary of up to 2000 characters. Extra pasted text is cut.',
    near: '1600 of 2000 characters', full: 'Limit reached: 2000 characters.',
  },
  {
    language: 'es', platform: 'android', label: 'Resumen del contacto',
    hint: 'Escribe un resumen de hasta 2000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '1600 de 2000 caracteres', full: 'Llegó al límite de 2000 caracteres.',
  },
])('shows the contact summary limit before typing in $language', async ({ language, platform, label, hint, near, full }) => {
  port.language = language;
  setPlatform(platform);
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  const field = getExposed(screen.container, label);
  expect(field.getAttribute('aria-description')).toBe(hint);
  expect(screen.container.textContent).toContain(hint);
  expect(field.getAttribute('maxlength')).toBe('2000');
  await type(label, 'a'.repeat(1600));
  expect(screen.container.textContent).toContain(near);
  await type(label, 'a'.repeat(2000));
  expect(getExposed(screen.container, full).getAttribute('role')).toBe('alert');
});

it('adds a campaign lead issue note', async () => {
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await type('Issue note', 'Called the worker about the Step 2 date.');
  await press(getExposed(screen.container, 'Add issue note'));
  expect(port.rpc).toHaveBeenCalledWith('coordinator_add_case_note', { p_case_id: 'case-1', p_body: 'Called the worker about the Step 2 date.' });
  expect(screen.container.textContent).toContain('Issue note saved.');
});

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android';
  label: string; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', label: 'Reason for change',
    hint: 'Enter a reason of up to 1000 characters. Extra pasted text is cut.',
    near: '800 of 1000 characters', full: 'Limit reached: 1000 characters.',
  },
  {
    language: 'es', platform: 'android', label: 'Motivo del cambio',
    hint: 'Escribe un motivo de hasta 1000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '800 de 1000 caracteres', full: 'Llegó al límite de 1000 caracteres.',
  },
])('shows the deadline change reason limit before typing in $language', async ({ language, platform, label, hint, near, full }) => {
  port.language = language;
  setPlatform(platform);
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  const field = getExposed(screen.container, label);
  expect(field.getAttribute('aria-description')).toBe(hint);
  expect(screen.container.textContent).toContain(hint);
  expect(field.getAttribute('maxlength')).toBe('1000');
  await type(label, 'a'.repeat(800));
  expect(screen.container.textContent).toContain(near);
  await type(label, 'a'.repeat(1000));
  expect(getExposed(screen.container, full).getAttribute('role')).toBe('alert');
});

it('moves the issue deadline to a later calendar day with a reason, sending nothing else', async () => {
  port.pick = Date.parse('2026-12-20T17:00:00Z');
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await press(getExposed(screen.container, 'Next deadline: Choose a date'));
  await press(getExposed(screen.container, 'Pick date'));
  await type('Reason for change', 'Employer agreed to a later Step 2 meeting.');
  await press(getExposed(screen.container, 'Save the new deadline'));
  expect(port.rpc).toHaveBeenCalledWith('coordinator_update_case', { p_case_id: 'case-1', p_deadline: '2026-12-20', p_reason: 'Employer agreed to a later Step 2 meeting.', p_expected_deadline: '2026-12-01', p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null });
  expect(screen.container.textContent).toContain('Issue deadline changed.');
});

it('asks once with both dates before an earlier deadline, and sends the date the person saw', async () => {
  type Choice = { style?: string; onPress?: () => void };
  const asked: { title: string; body: string; choices: Choice[] }[] = [];
  const alert = vi.spyOn(Alert as { alert: (title: string, body: string, choices: Choice[]) => void }, 'alert')
    .mockImplementation((title, body, choices) => { asked.push({ title, body, choices }); });
  port.pick = Date.parse('2026-11-25T17:00:00Z');
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await press(getExposed(screen.container, 'Next deadline: Choose a date'));
  await press(getExposed(screen.container, 'Pick date'));
  await type('Reason for change', 'Earlier meeting.');
  await press(getExposed(screen.container, 'Save the new deadline'));
  expect(port.rpc).not.toHaveBeenCalled();
  expect(asked).toHaveLength(1);
  expect(asked[0]?.title).toBe('Move this deadline to an earlier day?');
  expect(asked[0]?.body).toMatch(/Dec 1, 2026.*Nov 25, 2026/);
  await act(async () => { asked[0]?.choices.find((choice) => choice.style !== 'cancel')?.onPress?.(); });
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('coordinator_move_case_deadline_earlier', {
    p_case_id: 'case-1', p_expected_deadline: '2026-12-01', p_deadline: '2026-11-25', p_reason: 'Earlier meeting.',
  });
  alert.mockRestore();
});

describe('an earlier deadline whose first save got no clear answer', () => {
  type Choice = { style?: string; onPress?: () => void };
  let asked: { body: string; choices: Choice[] }[];
  let alert: { mockRestore: () => void };
  const agree = () => act(async () => { asked.at(-1)?.choices.find((choice) => choice.style !== 'cancel')?.onPress?.(); });
  // The case screen: a reread hands the card the date now on the case.
  function CaseScreen() {
    const [deadline, setDeadline] = useState<string | null>('2026-12-01');
    const read = async () => { const fresh = await onRefresh(); if (fresh) setDeadline(fresh.item.deadline); return fresh; };
    return h(CoordinatorCaseWritesCard, { ...props, currentDeadline: deadline, onChanged, onRefresh: read });
  }
  // A colleague's date reaches the case between the card's look and its send.
  const overtaken = (deadline: string, code = 'PT409', message = 'case deadline changed') => {
    port.rpc.mockImplementationOnce(async () => { port.stored.member_cases = [{ id: 'case-1', deadline }]; return { data: null, error: { code, message } }; });
    onRefresh.mockResolvedValue(on(deadline));
  };
  const on = (deadline: string) => ({ ...reread, item: { ...reread.item, deadline } });
  // The save reached the server: the case has the day and its log says who set it.
  const land = () => {
    port.stored.coordinator_case_audit = [{ case_id: 'case-1', actor_id: 'member-a', action: 'case_updated', after_value: { deadline: '2026-11-25' }, reason: 'Earlier meeting.' }];
    port.stored.member_cases = [{ id: 'case-1', deadline: '2026-11-25' }];
  };
  beforeEach(async () => {
    asked = [];
    alert = vi.spyOn(Alert as { alert: (title: string, body: string, choices: Choice[]) => void }, 'alert')
      .mockImplementation((_title, body, choices) => { asked.push({ body, choices }); });
    port.pick = Date.parse('2026-11-25T17:00:00Z');
    screen = await render(h(CaseScreen));
    await press(getExposed(screen.container, 'Next deadline: Choose a date'));
    await press(getExposed(screen.container, 'Pick date'));
    await type('Reason for change', 'Earlier meeting.');
  });
  afterEach(() => { alert.mockRestore(); });
  const save = async (label: string) => { await press(getExposed(screen!.container, label)); await agree(); };

  it('says the date has changed, keeps what was typed, and asks from the date now on the issue', async () => {
    overtaken('2026-12-15');
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('This did not go through: the deadline on this issue is no longer the one you started from.');
    expect((getExposed(screen!.container, 'Reason for change') as HTMLTextAreaElement).value).toBe('Earlier meeting.');
    await save('Save the new deadline');
    expect(asked.at(-1)?.body).toMatch(/Dec 15, 2026.*Nov 25, 2026/);
    expect(port.rpc).toHaveBeenLastCalledWith('coordinator_move_case_deadline_earlier', {
      p_case_id: 'case-1', p_expected_deadline: '2026-12-15', p_deadline: '2026-11-25', p_reason: 'Earlier meeting.',
    });
  });

  it('does not call it saved when a colleague set the very same day first', async () => {
    overtaken('2026-11-25');
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('This did not go through: the deadline on this issue is no longer the one you started from.');
    expect(screen!.container.textContent).not.toContain('Issue deadline changed.');
    expect((getExposed(screen!.container, 'Reason for change') as HTMLTextAreaElement).value).toBe('Earlier meeting.');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('does not take a day that was there before the send for its own save', async () => {
    // The chosen day is already the case's: the reread proves nothing.
    overtaken('2026-11-25');
    await save('Save the new deadline');
    port.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await press(getExposed(screen!.container, 'Save the new deadline'));
    expect(screen!.container.textContent).toContain('We could not confirm the issue deadline was changed.');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('says the date has changed when a colleague set a later one than the day chosen', async () => {
    overtaken('2026-12-20', '22023', 'deadline may only be extended');
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('This did not go through: the deadline on this issue is no longer the one you started from.');
    expect(screen!.container.textContent).not.toContain('We could not confirm');
  });

  it('finds its own save on the issue after a lost answer, and does not send it again', async () => {
    port.rpc.mockImplementationOnce(async () => { land(); throw new TypeError('Network request failed'); });
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('The issue deadline was changed to Nov 25, 2026.');
    expect(onChanged).toHaveBeenCalledOnce();
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  it('stays unconfirmed while the issue cannot be read, and sends nothing blindly', async () => {
    port.rpc.mockImplementationOnce(async () => { port.readError = { message: 'TypeError: Network request failed' }; throw new TypeError('Network request failed'); });
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('We could not confirm the issue deadline was changed, and the issue could not be read.');
    asked = [];
    await save('Save again');
    expect(asked).toEqual([]);
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the issue has another date by now, and asks from that one', async () => {
    port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-15' }];
    onRefresh.mockResolvedValue(on('2026-12-15'));
    await save('Save the new deadline');
    expect(port.rpc).not.toHaveBeenCalled();
    expect(screen!.container.textContent).toContain('This did not go through: the deadline on this issue is no longer the one you started from.');
    expect((getExposed(screen!.container, 'Reason for change') as HTMLTextAreaElement).value).toBe('Earlier meeting.');
    await save('Save the new deadline');
    expect(asked.at(-1)?.body).toMatch(/Dec 15, 2026.*Nov 25, 2026/);
    expect(port.rpc).toHaveBeenCalledOnce();
  });

  it('starts from the date it has read again, also when the screen had that date before', async () => {
    // Dec 1 on the screen, Dec 20 saved, the reread failed; then a colleague put Dec 1 back.
    port.pick = Date.parse('2026-12-20T17:00:00Z');
    await press(getExposed(screen!.container, /^Next deadline/));
    await press(getExposed(screen!.container, 'Pick date'));
    onChanged.mockResolvedValueOnce(null);
    await press(getExposed(screen!.container, 'Save the new deadline'));
    expect(port.rpc).toHaveBeenCalledTimes(1);
    onRefresh.mockResolvedValue(on('2026-12-01'));
    port.pick = Date.parse('2026-12-25T17:00:00Z');
    await press(getExposed(screen!.container, 'Next deadline: Choose a date'));
    await press(getExposed(screen!.container, 'Pick date'));
    await type('Reason for change', 'More time.');
    await press(getExposed(screen!.container, 'Save the new deadline'));
    expect(port.rpc).toHaveBeenCalledTimes(1);
    await press(getExposed(screen!.container, 'Save the new deadline'));
    expect(port.rpc).toHaveBeenLastCalledWith('coordinator_update_case', { p_case_id: 'case-1', p_deadline: '2026-12-25', p_reason: 'More time.', p_expected_deadline: '2026-12-01', p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null });
  });

  it('offers the refresh its words ask for when the issue could not be read again', async () => {
    port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-15' }];
    onRefresh.mockResolvedValue(null);
    await save('Save the new deadline');
    expect(screen!.container.textContent).toContain('Check the date now on the issue');
    onRefresh.mockResolvedValue(on('2026-12-15'));
    await press(getExposed(screen!.container, 'Refresh the issue'));
    expect(() => getExposed(screen!.container, 'Refresh the issue')).toThrow();
    await save('Save the new deadline');
    expect(asked.at(-1)?.body).toMatch(/Dec 15, 2026.*Nov 25, 2026/);
  });

  it('answers a second question of a double press to nothing', async () => {
    await act(async () => { getExposed(screen!.container, 'Save the new deadline').click(); getExposed(screen!.container, 'Save the new deadline').click(); });
    expect(asked).toHaveLength(2);
    const yes = (index: number) => act(async () => { asked[index]?.choices.find((choice) => choice.style !== 'cancel')?.onPress?.(); });
    await yes(0);
    await yes(1);
    expect(port.rpc).toHaveBeenCalledOnce();
    expect(screen!.container.textContent).not.toContain('We could not confirm');
    expect(screen!.container.textContent).toContain('Issue deadline changed.');
  });

  it('looks for its first save before it asks again, and asks only when that is not there', async () => {
    port.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await save('Save the new deadline');
    asked = [];
    await press(getExposed(screen!.container, 'Save again'));
    expect(asked).toHaveLength(1);
    expect(port.rpc).toHaveBeenCalledTimes(1);
    // It arrived late, while the question was open: found, not sent twice.
    land();
    await agree();
    expect(port.rpc).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).toContain('The issue deadline was changed to Nov 25, 2026.');
  });
});

it.each([
  ['en', 'ios', 'Next deadline: Choose a date', 'Reason for change', 'Save the new deadline', 'Choose a date for the new deadline.'],
  ['es', 'android', 'Próxima fecha límite: Elegir una fecha', 'Motivo del cambio', 'Guardar la nueva fecha límite', 'Elige la nueva fecha límite.'],
] satisfies Array<['en' | 'es', 'ios' | 'android', string, string, string, string]>)('says the deadline date is missing in %s on %s and keeps the reason', async (language, os, picker, reason, save, message) => {
  port.language = language;
  setPlatform(os);
  port.pick = Date.parse('2026-12-20T17:00:00Z');
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await type(reason, 'Employer agreed to a later meeting.');
  await press(getExposed(screen.container, save));
  const alert = screen.container.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe(message);
  expect(alert?.previousElementSibling?.contains(getExposed(screen.container, picker))).toBe(true);
  expect((getExposed(screen.container, reason) as HTMLTextAreaElement).value).toBe('Employer agreed to a later meeting.');
  expect(port.rpc).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  await press(getExposed(screen.container, picker));
  await press(getExposed(screen.container, 'Pick date'));
  expect(screen.container.textContent).not.toContain(message);
  await press(getExposed(screen.container, save));
  expect(port.rpc).toHaveBeenCalledWith('coordinator_update_case', {
    p_case_id: 'case-1', p_deadline: '2026-12-20', p_reason: 'Employer agreed to a later meeting.', p_expected_deadline: '2026-12-01', p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null,
  });
});

// Every refusal the three routines raise has its own message.
it.each([
  ['42501', 'campaign lead role required', 'Only a campaign lead can make this change, so nothing was saved.'],
  ['42501', 'issue unavailable', 'This issue is no longer available to you, so nothing was saved.'],
  ['P0002', 'case not found', 'This issue is no longer available to you, so nothing was saved.'],
  ['42501', 'mfa required', 'This change needs two-step verification on this account, so nothing was saved.'],
  ['42501', 'step-up required', 'Sign in with your password to change this issue. Nothing was saved.'],
  ['42501', 'sensitive-data-trusted-write-required', 'You can’t change this issue, so nothing was saved.'],
  ['22023', 'note must be 1-4000 characters', 'Write a note of 1 to 4,000 characters.'],
  ['22023', 'invalid contact type', 'Choose a contact type and direction and write a summary of 1 to 2,000 characters.'],
  ['22023', 'invalid contact time', 'Choose when the contact happened; it can’t be in the future.'],
  ['PT409', 'case deadline changed', 'This did not go through: the deadline on this issue is no longer the one you started from.'],
  ['22023', 'reason must be 1-1000 characters', 'Give a reason for the change of 1 to 1,000 characters.'],
  ['22023', 'invalid status', 'That change was not accepted, so nothing was saved.'],
  ['57014', 'canceling statement due to statement timeout', 'The issue was not saved. Try again in a moment.'],
// #9440 successor: none of these answers proves the note was not saved (a
// gateway can answer with any code or text after it committed), so each locks
// it as unconfirmed and never names it as refused.
])('locks the note as unconfirmed on the %s answer "%s", never naming it', async (code, reason, shown) => {
  port.rpc.mockResolvedValueOnce({ data: null, error: { code, message: reason } });
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await type('Issue note', 'Called the worker.');
  await press(getExposed(screen.container, 'Add issue note'));
  expect(screen.container.textContent).not.toContain(shown);
  expect(screen.container.textContent).toContain('We could not confirm this issue note was saved.');
  expect(getExposed(screen.container, 'Save again')).toBeTruthy();
  expect(names()).toEqual(['coordinator_add_case_note']);
  expect(onChanged).not.toHaveBeenCalled();
});

it('says the screen could not be refreshed when the reread fails, and rereads on Refresh', async () => {
  onChanged.mockResolvedValueOnce(null);
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  await type('Issue note', 'Called the worker.');
  await press(getExposed(screen.container, 'Add issue note'));
  expect(screen.container.textContent).toContain('This screen could not be refreshed.');
  await press(getExposed(screen.container, 'Refresh the issue'));
  expect(names().filter((name) => name === 'coordinator_add_case_note')).toHaveLength(1);
  // The retry only rereads; the write's updated_case entry is written once.
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain('Issue note saved.');
});

it('speaks Spanish for a Spanish profile', async () => {
  port.language = 'es';
  screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  expect(screen.container.textContent).toContain('Notas, contactos y plazo');
  expect(getExposed(screen.container, 'Registrar contacto')).toBeTruthy();
  expect(getExposed(screen.container, 'Guardar la nueva fecha límite')).toBeTruthy();
});

// #9240 pull request E (design R-9240D, row E): the coordinator's note,
// contact and new deadline wait in memory through a session check, keyed by
// the case, here for a chapterless (organization) coordinator. The host
// unmounts the card while the session is checked, as the case screen does.
function Host({ caseID }: { caseID: string }) {
  const { mode, dashboard } = useApp();
  if (mode !== 'authenticated' || !dashboard) return null;
  return h('div', null, h(CoordinatorCaseWritesCard, { ...props, caseID, onChanged, onRefresh }));
}
const field = (label: string) => screen!.container.querySelector(`textarea[aria-label="${label}"]`) as HTMLTextAreaElement | null;
async function check(change: () => void, caseID = 'case-1') {
  boot(); await screen!.rerender(h(Host, { caseID }));
  change(); await screen!.rerender(h(Host, { caseID }));
}
async function fill(os: 'ios' | 'android') {
  await type('Issue note', 'Spoke with the plant manager.');
  await press(getExposed(screen!.container, 'Management'));
  await press(getExposed(screen!.container, 'Email'));
  await press(getExposed(screen!.container, 'Inbound'));
  await press(getExposed(screen!.container, 'Contacted at: Choose date and time'));
  if (os === 'android') { await press(getExposed(screen!.container, 'Pick date')); await press(getExposed(screen!.container, 'Pick time')); }
  else await press(getExposed(screen!.container, 'Pick datetime'));
  await type('Contact summary', 'HR asked for the overtime list.');
  await type('Reason for change', 'The employer agreed to more time.');
}

describe.each<'ios' | 'android'>(['ios', 'android'])('campaign lead drafts through a session check on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('brings back the note, the contact and the deadline reason for the same campaign lead on the same issue', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    await check(restore);
    expect(field('Issue note')?.value).toBe('Spoke with the plant manager.');
    expect(field('Contact summary')?.value).toBe('HR asked for the overtime list.');
    expect(field('Reason for change')?.value).toBe('The employer agreed to more time.');
    expect(getExposed(screen.container, 'Management').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(screen.container, 'Email').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(screen.container, 'Inbound').getAttribute('aria-selected')).toBe('true');
    await press(getExposed(screen.container, 'Log contact'));
    expect(port.rpc).toHaveBeenCalledWith('coordinator_log_case_contact_with', expect.objectContaining({ p_contact_with: 'management', p_contact_type: 'email', p_direction: 'inbound', p_summary: 'HR asked for the overtime list.' }));
  });

  it('shows nothing it holds while the session is checked or the access reads are unconfirmed', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    boot(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    unconfirmReads(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(field('Issue note')).toBeNull();
    expect(screen.container.innerHTML).not.toContain('Spoke with the plant manager.');
    restore(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(field('Issue note')?.value).toBe('Spoke with the plant manager.');
  });

  it('gives another issue nothing, and starts blank on returning to the first issue', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    await check(restore, 'case-2');
    expect(field('Issue note')?.value).toBe('');
    expect(field('Contact summary')?.value).toBe('');
    expect(field('Reason for change')?.value).toBe('');
    await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(field('Issue note')?.value).toBe('');
    expect(screen.container.innerHTML).not.toContain('Spoke with the plant manager.');
  });

  it.each<[string, () => void]>([
    ['another account', otherAccount], ['a campaign it now has', leaveChapter], ['another organization', leaveOrganization],
  ])('starts blank for %s', async (_name, change) => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    await check(change);
    expect(field('Issue note')?.value).toBe('');
    expect(field('Contact summary')?.value).toBe('');
    expect(screen.container.innerHTML).not.toContain('The employer agreed to more time.');
  });

  it.each<[string, () => void]>([['sign-out', signOut], ['an MFA challenge', mfa]])('retires everything on %s', async (_name, change) => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    await check(change);
    restore(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(field('Issue note')?.value).toBe('');
  });

  it('sends a note that was in flight at the check once, and comes back blank once it is saved', async () => {
    let answer!: (reply: { data: unknown; error: unknown }) => void;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    screen = await render(h(Host, { caseID: 'case-1' }));
    await type('Issue note', 'In flight at the check.');
    await press(getExposed(screen.container, 'Add issue note'));
    await check(restore);
    expect(field('Issue note')?.disabled).toBe(true);
    await press(getExposed(screen.container, 'Saving…'));
    await act(async () => { answer({ data: { id: 'row' }, error: null }); });
    expect(names()).toEqual(['coordinator_add_case_note']);
    expect(field('Issue note')?.value).toBe('');
  });

  it('keeps a contact answered with a refusal code after the check locked as unconfirmed', async () => {
    let answer!: (reply: { data: unknown; error: unknown }) => void;
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await press(getExposed(screen.container, 'Log contact'));
    await check(restore);
    await act(async () => { answer({ data: null, error: { code: '22023', message: 'invalid contact type' } }); });
    expect(field('Contact summary')?.value).toBe('HR asked for the overtime list.');
    expect(field('Contact summary')?.disabled).toBe(true);
    expect(screen.container.textContent).toContain('We could not confirm this contact was logged.');
    expect(screen.container.textContent).not.toContain('Choose a contact type and direction');
  });

  it('returns the contact as editable text when the session writer refuses before sending', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await fill(os);
    await check(restore);
    port.writerRefuses = true;
    await press(getExposed(screen.container, 'Log contact'));
    expect(names()).toEqual([]);
    expect(field('Contact summary')?.value).toBe('HR asked for the overtime list.');
    expect(field('Contact summary')?.disabled).toBe(false);
    expect(screen.container.textContent).toContain('The issue was not saved. Try again in a moment.');
  });
});

// #9440: the coordinator's note, contact and deadline change have no
// key. A write with no answer, or one that runs into the 20-second deadline,
// may have gone through: its form stays locked as unconfirmed with Save again
// and Discard, nothing sends it again on its own, and Save again sends it
// exactly once more.
const waitTask = (ms = 20) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
type CoordinatorRow = [string, string, string, string, string, (os: 'ios' | 'android') => Promise<void>];
const coordinatorRows: CoordinatorRow[] = [
  ['note', 'coordinator_add_case_note', 'Add issue note', 'Issue note', 'We could not confirm this issue note was saved.', async () => { await type('Issue note', 'May have been saved.'); }],
  ['contact', 'coordinator_log_case_contact_with', 'Log contact', 'Contact summary', 'We could not confirm this contact was logged.', async (os) => {
    await press(getExposed(screen!.container, 'The worker'));
    await press(getExposed(screen!.container, 'Phone'));
    await press(getExposed(screen!.container, 'Outbound'));
    await press(getExposed(screen!.container, 'Contacted at: Choose date and time'));
    if (os === 'android') { await press(getExposed(screen!.container, 'Pick date')); await press(getExposed(screen!.container, 'Pick time')); }
    else await press(getExposed(screen!.container, 'Pick datetime'));
    await type('Contact summary', 'May have been saved.');
  }],
  ['deadline change', 'coordinator_update_case', 'Save the new deadline', 'Reason for change', 'We could not confirm the issue deadline was changed.', async () => {
    port.pick = Date.parse('2026-12-20T17:00:00Z');
    await press(getExposed(screen!.container, 'Next deadline: Choose a date'));
    await press(getExposed(screen!.container, 'Pick date'));
    await type('Reason for change', 'May have been saved.');
  }],
];
describe.each<'ios' | 'android'>(['ios', 'android'])('an unconfirmed campaign lead write on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const lost = () => { port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } }); };
  // Record 15119: a write the session fetch ended at its 90-second database bound.
  const bounded = () => { port.rpc.mockResolvedValueOnce({ data: null, error: { message: `TypeError: ${REST_REQUEST_TIMED_OUT}`, code: '' } }); };
  // A PostgREST-shaped 403 answer carrying 42501, as the client reports it.
  const forbidden = { data: null, error: { code: '42501', message: 'permission denied for function', details: null, hint: null }, status: 403, statusText: 'Forbidden' };
  const postgrest = () => { port.rpc.mockResolvedValueOnce(forbidden); };
  for (const [kind, routine, save, label, warning, fill] of coordinatorRows) {
    it.each<[string, () => void]>([['a lost answer', lost], ['the 90-second database bound', bounded], ['a PostgREST 403 carrying 42501', postgrest]])(`locks the ${kind} after %s, offers Save again and Discard, and sends once per press`, async (_name, fail) => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      const writes = () => names().filter((name) => name === routine).length;
      fail();
      await press(getExposed(screen.container, save));
      await waitTask();
      expect(writes()).toBe(1);
      expect(field(label)?.value).toBe('May have been saved.');
      expect(field(label)?.disabled).toBe(true);
      expect(screen.container.textContent).toContain(warning);
      expect(screen.container.textContent).not.toContain('The issue was not saved.');
      await waitTask();
      expect(writes()).toBe(1);
      fail();
      await press(getExposed(screen.container, 'Save again'));
      await waitTask();
      expect(writes()).toBe(2);
      expect(field(label)?.disabled).toBe(true);
      await press(getExposed(screen.container, 'Discard'));
      expect(field(label)?.value).toBe('');
      expect(field(label)?.disabled).toBe(false);
      expect(writes()).toBe(2);
    });
  }
});

// Record 16114: after a lost answer the card looks for the contact or the
// deadline change on the case itself. One that is there is named and never sent
// twice; an older one, or a colleague's, is never taken for it.
type Kept = { table: string; row: (args: Record<string, unknown>) => Record<string, unknown>; named: Record<'en' | 'es', string>; other: [string, Record<string, unknown>][] };
const kept: Record<string, Kept> = {
  contact: {
    table: 'member_case_contacts',
    row: (args) => ({ case_id: args.p_case_id, coordinator_id: 'member-a', log_operation_id: args.p_operation_id, contact_type: args.p_contact_type, direction: args.p_direction, summary: args.p_summary, contacted_at: args.p_contacted_at }),
    named: { en: 'The contact was logged: Phone, Nov 18, 2026, 10:00 AM EST.', es: 'El contacto se registró: Teléfono, ' },
    other: [['a colleague logged at the same time', { coordinator_id: 'member-b', log_operation_id: 'their-key' }], ['this person logged before it at the same time', { log_operation_id: 'my-first-key' }], ['this person logged with somebody else at the same time', { log_operation_id: 'my-first-key', contact_with: 'management' }], ['an older app logged without a key', { log_operation_id: null }]],
  },
  'deadline change': {
    table: 'coordinator_case_audit',
    row: (args) => ({ case_id: args.p_case_id, actor_id: 'member-a', action: 'case_updated', after_value: { deadline: args.p_deadline }, reason: args.p_reason }),
    named: { en: 'The issue deadline was changed to Dec 20, 2026.', es: 'La fecha límite del asunto se cambió al 20 dic 2026.' },
    other: [['a colleague made', { actor_id: 'member-b' }], ['sets another day', { after_value: { deadline: '2026-12-10' } }], ['gives another reason', { reason: 'Something else.' }]],
  },
};
describe.each<'ios' | 'android'>(['ios', 'android'])('a campaign lead write whose answer was lost on %s', (os) => {
  // The case has the new day; the change log says who set it.
  beforeEach(() => { setPlatform(os); });
  const landed = () => { port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-20' }]; };
  const network = { data: null, error: { message: 'TypeError: Network request failed' } };
  for (const [kind, routine, save, label, warning, fill] of coordinatorRows.filter(([name]) => name !== 'note')) {
    const { table, row, named, other } = kept[kind]!;
    const writes = () => names().filter((name) => name === routine).length;
    const said = () => screen!.container.textContent ?? '';
    const send = async (land: ((stored: Record<string, unknown>) => void) | null) => {
      let sent: Record<string, unknown> = {};
      port.rpc.mockImplementationOnce(async (_name, args) => { sent = row(args ?? {}); land?.(sent); return network; });
      await press(getExposed(screen!.container, save));
      await waitTask();
      return () => sent;
    };

    it(`finds the ${kind} on the issue, names it and offers no second save`, async () => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
      const plain = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
      await fill(os);
      await send((stored) => { port.stored[table] = [stored]; landed(); });
      expect(writes()).toBe(1);
      expect(said()).toContain(named.en);
      expect(said()).not.toContain('We could not confirm');
      expect(field(label)?.value).toBe('');
      expect(field(label)?.disabled).toBe(false);
      expect(() => getExposed(screen!.container, 'Save again')).toThrow();
      // Its access-history entry is written once, as for an answered write.
      expect(onChanged).toHaveBeenCalledOnce();
      expect([...plain.mock.calls, ...queued.mock.calls].some((call) => String((call as unknown[])[0]).includes(named.en))).toBe(true);
      queued.mockRestore(); plain.mockRestore();
    });

    it(`looks once more for the ${kind} before Save again sends, and finds one that arrived late`, async () => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      const sent = await send(null);
      expect(said()).toContain(`${warning} We read the issue`);
      port.stored[table] = [sent()]; landed();
      await press(getExposed(screen.container, 'Save again'));
      await waitTask();
      expect(writes()).toBe(1);
      expect(said()).toContain(named.en);
    });

    it(`sends the ${kind} no second time while the issue cannot be read`, async () => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      await send(() => { port.readError = network.error; });
      const unread = 'could not be read. When you are connected, Save again looks there first';
      expect(said()).toContain(unread);
      await press(getExposed(screen.container, 'Save again'));
      await waitTask();
      expect(writes()).toBe(1);
      expect(said()).toContain(unread);
      expect(field(label)?.value).toBe('May have been saved.');
      port.readError = null;
      await press(getExposed(screen.container, 'Save again'));
      await waitTask();
      expect(writes()).toBe(2);
      expect(said()).not.toContain('We could not confirm');
    });

    it.each(other)(`never takes a ${kind} that %s for it`, async (_name, change) => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      await send((stored) => { port.stored[table] = [{ ...stored, ...change }]; });
      expect(said()).toContain('not there. Save again looks once more before it saves.');
      expect(said()).not.toContain(named.en);
      expect(field(label)?.value).toBe('May have been saved.');
      expect(getExposed(screen.container, 'Save again')).toBeTruthy();
    });
  }

  // #15869: the day was chosen before the app was left. On return the page reads the case
  // again, so the date beside the button is already the colleague's.
  it.each<'en' | 'es'>(['en', 'es'])('says after time away that a colleague changed the date meanwhile, before it saves the day chosen earlier (%s)', async (language) => {
    port.language = language;
    const t = nativeUiText(language);
    const said = t('This did not go through: the deadline on this issue is no longer the one you started from. Check the date now on the issue, and save again if it still has to change.');
    const route = (currentDeadline: string, key: string) => h(CoordinatorCaseWritesCard, { ...props, currentDeadline, key, onChanged, onRefresh });
    const save = async () => { await press(getExposed(screen!.container, t('Save the new deadline'))); await waitTask(); };
    port.pick = Date.parse('2026-12-20T17:00:00Z');
    screen = await render(route('2026-12-01', 'before'));
    await press(getExposed(screen.container, new RegExp(`^${t('Next deadline')}`)));
    await press(getExposed(screen.container, 'Pick date'));
    await type(t('Reason for change'), 'More time.');
    boot(); await screen.rerender(route('2026-12-01', 'checking'));
    port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-10' }];
    restore(); await screen.rerender(route('2026-12-10', 'again'));
    await save();
    expect(port.rpc).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain(said);
    expect((getExposed(screen.container, t('Reason for change')) as HTMLTextAreaElement).value).toBe('More time.');
    // Said once; the next press is the person's answer to it.
    await save();
    // It names the colleague's date, the one that was said.
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('coordinator_update_case', expect.objectContaining({ p_case_id: 'case-1', p_expected_deadline: '2026-12-10', p_deadline: '2026-12-20', p_reason: 'More time.' }));
  });

  it('says it also before Save again, when the first save had no answer and did not arrive', async () => {
    const route = (currentDeadline: string, key: string) => h(CoordinatorCaseWritesCard, { ...props, currentDeadline, key, onChanged, onRefresh });
    const press1 = async (label: string) => { await press(getExposed(screen!.container, label)); await waitTask(); };
    const sent = () => names().filter((name) => name === 'coordinator_update_case').length;
    port.pick = Date.parse('2026-12-20T17:00:00Z');
    screen = await render(route('2026-12-01', 'before'));
    await press1('Next deadline: Choose a date'); await press1('Pick date');
    await type('Reason for change', 'More time.');
    port.rpc.mockImplementationOnce(async () => ({ data: null, error: { message: 'TypeError: Network request failed' } }));
    await press1('Save the new deadline');
    expect(sent()).toBe(1);
    boot(); await screen.rerender(route('2026-12-01', 'checking'));
    port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-10' }];
    onRefresh.mockResolvedValue({ ...reread, item: { ...reread.item, deadline: '2026-12-10' } });
    restore(); await screen.rerender(route('2026-12-10', 'again'));
    await press1('Save again');
    expect(sent()).toBe(1);
    expect(screen.container.textContent).toContain('Nothing was saved this time: this issue has another deadline now.');
    await press1('Save the new deadline');
    expect(sent()).toBe(2);
  });

  // #15840: a colleague may have corrected the case to an EARLIER day. A later
  // one that went unanswered must not replace it unseen.
  it.each(['Save the new deadline', 'Save again'])('never replaces a colleague\'s earlier date unseen (%s)', async (when) => {
    const [, routine, save, , , fill] = coordinatorRows.find(([name]) => name === 'deadline change')!;
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    await fill(os);
    const corrected = () => { port.stored.member_cases = [{ id: 'case-1', deadline: '2026-11-20' }]; };
    if (when === save) corrected(); else port.rpc.mockImplementationOnce(async () => network);
    await press(getExposed(screen.container, save));
    await waitTask();
    if (when !== save) { corrected(); await press(getExposed(screen.container, when)); await waitTask(); }
    expect(names().filter((name) => name === routine)).toHaveLength(when === save ? 0 : 1);
    // After an unanswered first save nothing is said about whether that one went through.
    expect(screen.container.textContent).toContain(when === save ? 'This did not go through: the deadline on this issue is no longer the one you started from.' : 'Nothing was saved this time: this issue has another deadline now.');
    if (when !== save) expect(screen.container.textContent).not.toContain('This did not go through');
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('sends no deadline while the date on the issue cannot be read, and keeps the form', async () => {
    const [, routine, save, label, , fill] = coordinatorRows.find(([name]) => name === 'deadline change')!;
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    await fill(os);
    port.readError = network.error;
    await press(getExposed(screen.container, save));
    await waitTask();
    expect(names()).not.toContain(routine);
    expect(screen.container.textContent).toContain('The issue was not saved. Try again in a moment.');
    expect(field(label)?.disabled).toBe(false);
    port.readError = null;
    await press(getExposed(screen.container, save));
    await waitTask();
    expect(names().filter((name) => name === routine)).toHaveLength(1);
  });

  // A colleague moved the case further meanwhile: the person's own change is
  // still found, and one that is not there says why it cannot be sent.
  it.each([[true, 'The issue deadline was changed to Dec 20, 2026.'], [false, 'We read the issue again and the change is not there.']])('looks for a deadline change first when the issue has a later day now (there: %s)', async (there, words) => {
    const [, routine, save, , , fill] = coordinatorRows.find(([name]) => name === 'deadline change')!;
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    await fill(os);
    let sent: Record<string, unknown> = {};
    port.rpc.mockImplementationOnce(async (_name, args) => { sent = kept['deadline change']!.row(args ?? {}); port.readError = network.error; return network; });
    await press(getExposed(screen.container, save));
    await waitTask();
    port.readError = null;
    port.stored.member_cases = [{ id: 'case-1', deadline: '2027-01-05' }];
    if (there) port.stored.coordinator_case_audit = [sent];
    await screen.rerender(h(CoordinatorCaseWritesCard, { ...props, currentDeadline: '2027-01-05', onChanged, onRefresh }));
    const question = vi.spyOn(Alert as { alert: (title: string) => void }, 'alert').mockImplementation(() => {});
    await press(getExposed(screen.container, 'Save again'));
    await waitTask();
    expect(names().filter((name) => name === routine)).toHaveLength(1);
    expect(screen.container.textContent).toContain(words);
    // One that is not there would move the later day back: that is asked first (#15840).
    expect(question).toHaveBeenCalledTimes(there ? 0 : 1);
    question.mockRestore();
  });

  it('names a found contact and says that one is missing in Spanish', async () => {
    port.language = 'es';
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    const t = nativeUiText('es');
    await press(getExposed(screen.container, t('The worker')));
    await press(getExposed(screen.container, t('Phone')));
    await press(getExposed(screen.container, t('Outbound')));
    await press(getExposed(screen.container, `${t('Contacted at')}: ${t('Choose date and time')}`));
    if (os === 'android') { await press(getExposed(screen.container, 'Pick date')); await press(getExposed(screen.container, 'Pick time')); }
    else await press(getExposed(screen.container, 'Pick datetime'));
    await type(t('Contact summary'), 'Llamada.');
    let sent: Record<string, unknown> = {};
    port.rpc.mockImplementationOnce(async (_name, args) => { sent = kept.contact!.row(args ?? {}); return network; });
    await press(getExposed(screen.container, t('Log contact')));
    await waitTask();
    expect(screen.container.textContent).toContain('Volvimos a leer los contactos del asunto y no está.');
    port.stored.member_case_contacts = [sent];
    await press(getExposed(screen.container, t('Save again')));
    await waitTask();
    expect(screen.container.textContent).toContain(kept.contact!.named.es);
  });
});

// #15068: a coordinator write has no read deadline. A write slower than the
// read deadline (shortened here to 5 ms) is saved once, never locked as
// unconfirmed, so Save again can never send it twice.
describe.each<'ios' | 'android'>(['ios', 'android'])('a slow campaign lead write on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  for (const [kind, routine, save, label, warning, fill] of coordinatorRows) {
    it(`saves the ${kind} once when its answer comes after the read deadline`, async () => {
      port.deadlineMs = 5;
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      const writes = () => names().filter((name) => name === routine).length;
      let answer!: (value: { data: unknown; error: unknown }) => void;
      port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      await press(getExposed(screen.container, save));
      await waitTask(40);
      expect(screen.container.textContent).not.toContain(warning);
      await act(async () => { answer({ data: { id: 'row' }, error: null }); });
      await waitTask();
      expect(writes()).toBe(1);
      expect(screen.container.textContent).not.toContain(warning);
      expect(field(label)?.value ?? '').toBe('');
    });
  }
});

// As the Steward's note card: after a lost answer the note is looked for in the
// timeline before it is sent again.
describe.each<'ios' | 'android'>(['ios', 'android'])('looking for a campaign lead note whose answer was lost on %s', (os) => {
  const look = vi.fn<(body: string, known: readonly string[]) => Promise<{ noteID: string } | 'absent' | 'unread'>>();
  const finder = { known: () => ['u0'], find: look };
  const field = () => getExposed(screen!.container, 'Issue note') as HTMLTextAreaElement;
  beforeEach(async () => {
    setPlatform(os); look.mockReset();
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh, finder }));
    await type('Issue note', 'Called payroll.');
    port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
  });
  it('accepts a note that is in the timeline, and sends nothing more', async () => {
    look.mockResolvedValue({ noteID: 'found' });
    await press(getExposed(screen!.container, 'Add issue note'));
    expect(names()).toEqual(['coordinator_add_case_note']);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(field().value).toBe('');
    expect(screen!.container.textContent).toContain('Issue note saved.');
  });
  it('waits while the timeline cannot be read, says when the note is missing, and then sends it once more', async () => {
    look.mockResolvedValueOnce('unread').mockResolvedValueOnce('unread').mockResolvedValue('absent');
    await press(getExposed(screen!.container, 'Add issue note'));
    expect(screen!.container.textContent).toContain('the issue timeline could not be read');
    await press(getExposed(screen!.container, 'Save again'));
    expect(names()).toHaveLength(1);
    expect(field().disabled).toBe(true);
    port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
    await press(getExposed(screen!.container, 'Save again'));
    expect(names()).toHaveLength(2);
    expect(screen!.container.textContent).toContain('We read the issue timeline again and the note is not there.');
    await press(getExposed(screen!.container, 'Save again'));
    expect(names()).toHaveLength(3);
    expect(field().value).toBe('');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  it('still looks first on a card that a session check drew again', async () => {
    look.mockResolvedValue('unread');
    await press(getExposed(screen!.container, 'Add issue note'));
    const route = (key: string) => h(CoordinatorCaseWritesCard, { ...props, key, onChanged, onRefresh, finder });
    boot(); await screen!.rerender(route('checking'));
    restore(); await screen!.rerender(route('again'));
    expect(field().value).toBe('Called payroll.');
    expect(screen!.container.textContent).toContain('Save again looks in the issue timeline first');
    look.mockResolvedValue({ noteID: 'found' });
    await press(getExposed(screen!.container, 'Save again'));
    expect(look).toHaveBeenLastCalledWith('Called payroll.', ['u0']);
    expect(names()).toHaveLength(1);
    expect(field().value).toBe('');
  });
});

// #9443: the session writer's refusal of Save again proves only that
// the retry was not sent; the first write may have committed. The form stays
// locked with the refusal named beside Save again and Discard.
describe.each<'ios' | 'android'>(['ios', 'android'])('a refused Save again on an unconfirmed campaign lead write on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  for (const [kind, routine, save, label, warning, fill] of coordinatorRows) {
    it(`keeps the ${kind} locked and names the refusal; a later Save again sends it once`, async () => {
      screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
      await fill(os);
      const writes = () => names().filter((name) => name === routine).length;
      port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
      await press(getExposed(screen.container, save));
      expect(writes()).toBe(1);
      port.writerRefuses = true;
      await press(getExposed(screen.container, 'Save again'));
      expect(writes()).toBe(1);
      expect(field(label)?.value).toBe('May have been saved.');
      expect(field(label)?.disabled).toBe(true);
      // A contact or a deadline change is looked for first, and the writer that
      // refuses gives nothing to read with either.
      expect(screen.container.textContent).toContain(kind === 'note' ? warning : 'could not be read. When you are connected, Save again looks there first');
      expect(screen.container.textContent?.includes('Save again was refused before it was sent. The first save is still unconfirmed, so it stays locked.')).toBe(kind === 'note');
      expect(screen.container.textContent).not.toContain('The issue was not saved.');
      expect(getExposed(screen.container, 'Save again')).toBeTruthy();
      expect(getExposed(screen.container, 'Discard')).toBeTruthy();
      port.writerRefuses = false;
      await press(getExposed(screen.container, 'Save again'));
      expect(writes()).toBe(2);
      expect(field(label)?.value).toBe('');
    });
  }
});

// A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129
// (#10918): a case write's outcome line had only a live region, which iOS does
// not have and Android drops on a line mounted with its words, so neither
// screen reader said whether the write was refused or saved.
describe.each<'ios' | 'android'>(['ios', 'android'])('an issue write says how it ended on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

  it.each<{ language: 'en' | 'es'; refused: string; saved: string }>([
    { language: 'en', refused: 'Choose when the contact happened; it can’t be in the future.', saved: 'Issue note saved.' },
    { language: 'es', refused: 'Elige cuándo ocurrió el contacto; no puede ser en el futuro.', saved: 'Nota del asunto guardada.' },
  ])('speaks a refused contact on each attempt and a saved note once ($language)', async ({ language, refused, saved }) => {
    port.language = language;
    const plain = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const spoken = () => (os === 'ios' ? queued : plain).mock.calls.map((call) => String((call as unknown[])[0]));
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
    const es = language === 'es';
    await press(getExposed(screen.container, es ? 'Teléfono' : 'Phone'));
    await press(getExposed(screen.container, es ? 'Saliente' : 'Outbound'));
    await type(es ? 'Resumen del contacto' : 'Contact summary', 'HR asked for the overtime list.');
    // No contact time chosen: refused before anything is sent, each time.
    await press(getExposed(screen.container, es ? 'Registrar contacto' : 'Log contact')); await flush();
    expect(screen.container.textContent).toContain(refused);
    expect(spoken()).toEqual([refused]);
    await press(getExposed(screen.container, es ? 'Registrar contacto' : 'Log contact')); await flush();
    expect(spoken()).toEqual([refused, refused]);
    await type(es ? 'Nota del asunto' : 'Issue note', 'Spoke with the plant manager.');
    await press(getExposed(screen.container, es ? 'Agregar nota al asunto' : 'Add issue note')); await flush();
    expect(screen.container.textContent).toContain(saved);
    expect(spoken()).toEqual([refused, refused, saved]);
    expect(os === 'ios' ? plain : queued).not.toHaveBeenCalled();
    expect(names()).toEqual(['coordinator_add_case_note']);
    plain.mockRestore(); queued.mockRestore();
  });
});

// #15869 (20261221067259): with whom a contact was, under a key of its own, and the day
// the card showed with a later deadline. A database without that file gets the first
// calls; no other answer leads to them.
const MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
const PRACTICE = { data: null, error: { code: '42501', message: 'practice', hint: 'shared-demo-practice-only' }, status: 403 };
const answers: [string, unknown][] = [
  ['a lost answer', { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 }],
  ['a gateway error', { data: null, error: { message: 'Bad Gateway' }, status: 502 }],
  ['a refusal', { data: null, error: { code: '22023', message: 'invalid contact time' }, status: 400 }],
  ['practice in the shared demo', PRACTICE],
];
describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'android']])('with whom a contact was and the day a card showed (%s, %s)', (language, os) => {
  const t = nativeUiText(language);
  const tap = (name: string | RegExp) => press(getExposed(screen!.container, name));
  const said = () => screen!.container.textContent ?? '';
  const calls = () => port.rpc.mock.calls as [string, Record<string, unknown>][];
  const answer = (value: unknown) => { port.rpc.mockResolvedValueOnce(value as { data: unknown; error: unknown }); };
  beforeEach(async () => {
    setPlatform(os); port.language = language;
    screen = await render(h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh }));
  });
  async function write(party: string | null, direction = t('Outbound')) {
    if (party) await tap(party);
    await tap(t('Phone')); await tap(direction);
    await tap(`${t('Contacted at')}: ${t('Choose date and time')}`);
    if (os === 'android') { await tap('Pick date'); await tap('Pick time'); } else await tap('Pick datetime');
    await type(t('Contact summary'), 'Spoke about the roster.');
  }
  const FIRST = { p_case_id: 'case-1', p_contact_type: 'phone', p_direction: 'outbound', p_summary: 'Spoke about the roster.', p_contacted_at: '2026-11-18T15:00:00.000Z' };
  const keyed = (key: unknown, party = 'member') => ({ ...FIRST, p_contact_with: party, p_operation_id: key });

  it('names no employer over a contact that can be with the worker, and asks with whom it was', async () => {
    expect(said()).toContain(t('Log a contact'));
    expect(said()).not.toMatch(/with the employer or others|con el empleador u otras personas/);
    await write(null);
    await tap(t('Log contact'));
    expect(calls()).toEqual([]);
    expect(said()).toContain(t('Choose with whom the contact was.'));
    await tap(t('Someone else')); await tap(t('Log contact'));
    expect(calls()).toEqual([['coordinator_log_case_contact_with', keyed(expect.any(String), 'other')]]);
    // Asked again for the next contact.
    expect(getExposed(screen!.container, t('Someone else')).getAttribute('aria-selected')).not.toBe('true');
  });

  it('does not send an internal contact with the worker', async () => {
    await write(t('The worker'), t('Internal'));
    await tap(t('Log contact'));
    expect(calls()).toEqual([]);
    expect(said()).toContain(t('An internal contact is not with the worker. Change the direction or with whom it was.'));
  });

  it('logs it the first way once where the database does not know the call', async () => {
    await write(t('The worker'));
    answer(MISSING);
    await tap(t('Log contact'));
    expect(calls()).toEqual([['coordinator_log_case_contact_with', keyed(expect.any(String))], ['coordinator_log_case_contact', FIRST]]);
    expect(said()).toContain(t('Contact logged.'));
  });

  it.each(answers)('does not log it the first way after %s, and keeps its key', async (_what, value) => {
    await write(t('The worker'));
    answer(value);
    await tap(t('Log contact')); await waitTask();
    const key = calls()[0]?.[1].p_operation_id;
    expect(calls()).toEqual([['coordinator_log_case_contact_with', keyed(key)]]);
    await tap(t('Save again')); await waitTask();
    expect(calls()).toEqual([['coordinator_log_case_contact_with', keyed(key)], ['coordinator_log_case_contact_with', keyed(key)]]);
  });

  it('gives the next contact a key of its own, also with the same words', async () => {
    await write(t('The worker'));
    answer(answers[0]![1]);
    await tap(t('Log contact')); await waitTask();
    await tap(t('Discard'));
    await write(t('The worker'));
    await tap(t('Log contact')); await waitTask();
    expect(calls()).toHaveLength(2);
    expect(calls()[1]?.[1].p_operation_id).not.toBe(calls()[0]?.[1].p_operation_id);
  });

  const pickLater = async () => {
    port.pick = Date.parse('2026-12-20T17:00:00Z');
    await tap(`${t('Next deadline')}: ${t('Choose a date')}`); await tap('Pick date');
    await type(t('Reason for change'), 'More time.');
  };
  const LATER = { p_case_id: 'case-1', p_deadline: '2026-12-20', p_reason: 'More time.' };
  const dated = (day: string | null) => ({ ...LATER, p_expected_deadline: day, p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null });

  it('sends a later deadline the first way once where the database does not know the day', async () => {
    await pickLater();
    answer(MISSING);
    await tap(t('Save the new deadline'));
    expect(calls()).toEqual([['coordinator_update_case', dated('2026-12-01')], ['coordinator_update_case', LATER]]);
    expect(said()).toContain(t('Issue deadline changed.'));
  });

  it.each(answers)('sends a later deadline once after %s', async (_what, value) => {
    await pickLater();
    answer(value);
    await tap(t('Save the new deadline')); await waitTask();
    expect(calls()).toEqual([['coordinator_update_case', dated('2026-12-01')]]);
  });

  it.each([['had a deadline', '2026-12-01'], ['had none', null]])('keeps the words and starts from a colleague’s day when the issue %s', async (_what, before) => {
    port.stored.member_cases = [{ id: 'case-1', deadline: before }];
    await screen!.rerender(h(CoordinatorCaseWritesCard, { ...props, currentDeadline: before, onChanged, onRefresh }));
    await pickLater();
    port.rpc.mockImplementationOnce(async () => { port.stored.member_cases = [{ id: 'case-1', deadline: '2026-12-10' }]; return { data: null, error: { code: 'PT409', message: 'case deadline changed' } }; });
    onRefresh.mockResolvedValue({ ...reread, item: { ...reread.item, deadline: '2026-12-10' } });
    await tap(t('Save the new deadline')); await waitTask();
    expect(said()).toContain(t('This did not go through: the deadline on this issue is no longer the one you started from. Check the date now on the issue, and save again if it still has to change.'));
    expect(field(t('Reason for change'))?.value).toBe('More time.');
    expect(onRefresh).toHaveBeenCalledOnce();
    await tap(t('Save the new deadline')); await waitTask();
    expect(calls()).toEqual([['coordinator_update_case', dated(before)], ['coordinator_update_case', dated('2026-12-10')]]);
  });

  it.each([['finds its own', {}, true], ['leaves a colleague’s', { coordinator_id: 'member-b' }, false], ['leaves one of another moment', { contacted_at: '2026-11-17T15:00:00.000Z' }, false], ['leaves one with other words', { summary: 'Another call.' }, false]])('%s contact by its words where the database keeps no keys', async (_what, differs, own) => {
    await write(t('The worker'));
    port.rpc.mockImplementationOnce(async () => {
      port.missingColumn = 'log_operation_id';
      port.stored.member_case_contacts = [{ case_id: 'case-1', coordinator_id: 'member-a', contact_type: 'phone', direction: 'outbound', summary: 'Spoke about the roster.', contacted_at: '2026-11-18T15:00:00.000Z', ...differs }];
      return { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
    });
    await tap(t('Log contact')); await waitTask();
    expect(calls()).toHaveLength(1);
    if (own) expect(said()).toContain(kept.contact!.named[language]);
    else expect(getExposed(screen!.container, t('Save again'))).toBeTruthy();
  });
});
