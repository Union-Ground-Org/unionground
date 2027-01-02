// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectedWorkflowApi } from '../../../../src/features/connectedWorkflows/api.js';
import type { ConnectedSourceRef, ConnectedWorkflowApi, ConnectedWorkflowContext } from '../lib/connectedWorkflows';
import { liveRegionOf } from '../testing/liveRegion';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { EventDiscussionReader } from './EventDiscussionReader';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// #9530: the reader's delivered group clock; the hook's own read is tested in its suite.
const clock = vi.hoisted(() => ({ zone: 'America/Los_Angeles' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ regionalFormats: null }) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: clock.zone }) }));

let mounted: Rendered | undefined;
afterEach(async () => { await mounted?.unmount(); setPlatform('ios'); vi.restoreAllMocks(); });

const reference: ConnectedSourceRef = { kind: 'event', id: 'f268ab7a-17be-4b7c-a2ab-637a34383303' };
const message = { id: 'message', body: 'A private meeting message', createdAt: '2026-11-22T15:00:00Z' };

const lostReply = new TypeError('Network request failed');
// Ledger 1490: Expo's fetch throws a plain Error in the devices' own words
// (#13618, Dec 9, 2026), and a TypeError from a bug is not the connection.
const expoLostReply = new Error('fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:1');
const programError = new TypeError('Cannot read properties of undefined (reading \'items\')');
const readFailure = { code: 'PGRST003', message: 'Database pool timeout' };

const expiredSession = { code: 'PGRST301', message: 'JWT expired' };
const verificationRequired = { code: '42501', message: 'authentication required', details: 'cw:not_authorized' };
const stepUpRequired = { code: '42501', message: 'step-up required' };

it.each<['en' | 'es', unknown, string]>([
  ['en', lostReply, 'The discussion couldn’t be loaded. Check your connection and reopen it.'],
  ['es', lostReply, 'No se pudo cargar la conversación. Revisa tu conexión y vuelve a abrirla.'],
  ['en', expoLostReply, 'The discussion couldn’t be loaded. Check your connection and reopen it.'],
  ['es', expoLostReply, 'No se pudo cargar la conversación. Revisa tu conexión y vuelve a abrirla.'],
  ['en', programError, 'The discussion couldn’t be loaded. Reopen it to try again.'],
  ['en', expiredSession, 'Your sign-in could not be verified. Sign in again to open this discussion.'],
  ['es', expiredSession, 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para abrir esta conversación.'],
  ['en', verificationRequired, 'To open this discussion, sign in again and complete any required verification.'],
  ['es', verificationRequired, 'Para abrir esta conversación, vuelve a iniciar sesión y completa la verificación requerida.'],
  ['en', stepUpRequired, 'Sign in with your password to open this discussion.'],
  ['es', stepUpRequired, 'Inicia sesión con tu contraseña para abrir esta conversación.'],
  ['en', readFailure, 'The discussion couldn’t be loaded. Reopen it to try again.'],
  ['es', readFailure, 'No se pudo cargar la conversación. Vuelve a abrirla para intentarlo de nuevo.'],
])('explains why the initial discussion read failed in %s', async (language, failure, alert) => {
  const api = createConnectedWorkflowApi({ rpc: vi.fn().mockRejectedValue(failure) }) as ConnectedWorkflowApi;
  mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language={language} />);

  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe(alert);
});

it.each<['en' | 'es', string, unknown, string]>([
  ['en', 'Earlier messages', lostReply, 'Earlier messages couldn’t be loaded. Check your connection and try again.'],
  ['es', 'Mensajes anteriores', lostReply, 'No se pudieron cargar los mensajes anteriores. Revisa tu conexión e inténtalo de nuevo.'],
  ['en', 'Earlier messages', expoLostReply, 'Earlier messages couldn’t be loaded. Check your connection and try again.'],
  ['en', 'Earlier messages', readFailure, 'Earlier messages couldn’t be loaded. Try again.'],
  ['es', 'Mensajes anteriores', readFailure, 'No se pudieron cargar los mensajes anteriores. Inténtalo de nuevo.'],
  ['en', 'Earlier messages', expiredSession, 'Your sign-in could not be verified. Sign in again to load earlier messages.'],
  ['es', 'Mensajes anteriores', verificationRequired, 'Para ver los mensajes anteriores, verifica tu inicio de sesión. Vuelve a iniciar sesión y completa la verificación requerida.'],
  ['en', 'Earlier messages', stepUpRequired, 'To load earlier messages, sign in with your password.'],
  ['es', 'Mensajes anteriores', stepUpRequired, 'Para cargar los mensajes anteriores, inicia sesión con tu contraseña.'],
])('explains an interrupted page read in %s and retries the same cursor', async (language, button, failure, alert) => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { available: true, items: [message], nextCursor: 'older' } })
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ data: { available: true, items: [{ ...message, body: 'An earlier message' }] } });
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language={language} />);

  await press(getExposed(mounted.container, button));
  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe(alert);
  expect(mounted.container.textContent).not.toContain(message.body);

  await press(getExposed(mounted.container, button));
  expect(rpc.mock.calls.slice(1)).toEqual([
    ['list_member_event_contact_messages', expect.objectContaining({ p_cursor: 'older' })],
    ['list_member_event_contact_messages', expect.objectContaining({ p_cursor: 'older' })],
  ]);
  expect(mounted.container.textContent).toContain('An earlier message');
  expect(mounted.container.querySelector('[role="alert"]')).toBeNull();
});

it.each<['en' | 'es', string, unknown, string]>([
  ['en', 'More participants', lostReply, 'More participants couldn’t be loaded. Check your connection and try again.'],
  ['es', 'Más participantes', lostReply, 'No se pudieron cargar más participantes. Revisa tu conexión e inténtalo de nuevo.'],
  ['en', 'More participants', readFailure, 'More participants couldn’t be loaded. Try again.'],
  ['es', 'Más participantes', readFailure, 'No se pudieron cargar más participantes. Inténtalo de nuevo.'],
  ['en', 'More participants', verificationRequired, 'To load more participants, sign in again and complete any required verification.'],
  ['es', 'Más participantes', expiredSession, 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cargar más participantes.'],
  ['en', 'More participants', stepUpRequired, 'To load more participants, sign in with your password.'],
  ['es', 'Más participantes', stepUpRequired, 'Para cargar más participantes, inicia sesión con tu contraseña.'],
])('names a failed participant page in %s', async (language, button, failure, alert) => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { status: 'available', items: [{ id: 'person', label: 'Alex' }], nextCursor: 'more' } })
    .mockRejectedValueOnce(failure);
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  const context = { contactRole: 'organizer' } as ConnectedWorkflowContext;
  mounted = await render(<EventDiscussionReader reference={reference} context={context} api={api} language={language} />);

  const control = getExposed(mounted.container, button);
  await press(control);
  expect(control.nextElementSibling?.getAttribute('role')).toBe('alert');
  expect(control.nextElementSibling?.textContent).toBe(alert);
  expect(getExposed(mounted.container, 'Alex')).toBeTruthy();
});

it.each([
  { error: lostReply, alert: 'More participants couldn’t be loaded. Check your connection and try again.', retainsThread: true },
  { error: expoLostReply, alert: 'More participants couldn’t be loaded. Check your connection and try again.', retainsThread: true },
  { reply: { status: 0, error: { code: '', message: 'TypeError: Network request failed' } }, alert: 'More participants couldn’t be loaded. Check your connection and try again.', retainsThread: true },
  { reply: { status: 403, error: { message: 'Forbidden' } }, alert: 'More participants couldn’t be loaded. Try again.', retainsThread: false },
  { error: verificationRequired, alert: 'To load more participants, sign in again and complete any required verification.', retainsThread: false },
])('keeps an open thread only for a transport failure loading more participants ($retainsThread)', async ({ error, reply, alert, retainsThread }) => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { status: 'available', items: [{ id: reference.id, label: 'Alex' }], nextCursor: 'more' } })
    .mockResolvedValueOnce({ data: { available: true, items: [message] } });
  if (reply) rpc.mockResolvedValueOnce({ data: null, ...reply });
  else rpc.mockRejectedValueOnce(error);
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  const context = { contactRole: 'organizer' } as ConnectedWorkflowContext;
  mounted = await render(<EventDiscussionReader reference={reference} context={context} api={api} language="en" />);

  await press(getExposed(mounted.container, 'Alex'));
  expect(mounted.container.textContent).toContain(message.body);
  await press(getExposed(mounted.container, 'More participants'));
  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe(alert);
  expect(mounted.container.textContent?.includes(message.body)).toBe(retainsThread);
});

it.each<{
  language: 'en' | 'es';
  button: string;
  earlier: string;
  reply: { status: number; error: { message: string; code?: string } };
  alert: string;
  empty: string;
}>([
  { language: 'en', button: 'More participants', earlier: 'Earlier messages', reply: { status: 502, error: { message: '<html>502 Bad Gateway</html>' } }, alert: 'More participants couldn’t be loaded. Try again.', empty: 'No messages in this discussion.' },
  { language: 'es', button: 'Más participantes', earlier: 'Mensajes anteriores', reply: { status: 504, error: readFailure }, alert: 'No se pudieron cargar más participantes. Inténtalo de nuevo.', empty: 'No hay mensajes en esta conversación.' },
])('keeps both message pages and their cursor through a participant-page HTTP $reply.status and retry', async ({ language, button, earlier, reply, alert, empty }) => {
  const older = { ...message, id: 'older-message', body: 'An earlier meeting message' };
  const oldest = { ...message, id: 'oldest-message', body: 'The oldest meeting message' };
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { status: 'available', items: [{ id: reference.id, label: 'Alex' }], nextCursor: 'more' } })
    .mockResolvedValueOnce({ data: { available: true, items: [message], nextCursor: 'older' } })
    .mockResolvedValueOnce({ data: { available: true, items: [older], nextCursor: 'oldest' } })
    .mockResolvedValueOnce({ data: null, ...reply })
    .mockResolvedValueOnce({ data: { status: 'available', items: [{ id: 'next', label: 'Sam' }] } })
    .mockResolvedValueOnce({ data: { available: true, items: [oldest] } });
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  const context = { contactRole: 'organizer' } as ConnectedWorkflowContext;
  mounted = await render(<EventDiscussionReader reference={reference} context={context} api={api} language={language} />);

  await press(getExposed(mounted.container, 'Alex'));
  await press(getExposed(mounted.container, earlier));
  await press(getExposed(mounted.container, button));
  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe(alert);
  expect(mounted.container.textContent).toContain(message.body);
  expect(mounted.container.textContent).toContain(older.body);
  expect(mounted.container.textContent).not.toContain(empty);

  await press(getExposed(mounted.container, button));
  expect(mounted.container.textContent).toContain('Sam');
  expect(mounted.container.textContent).toContain(message.body);
  expect(mounted.container.textContent).toContain(older.body);
  expect(mounted.container.textContent).not.toContain(empty);
  expect(mounted.container.querySelector('[role="alert"]')).toBeNull();
  expect(rpc.mock.calls.slice(3)).toEqual([
    ['list_connected_workflow_recipients', expect.objectContaining({ p_cursor: 'more' })],
    ['list_connected_workflow_recipients', expect.objectContaining({ p_cursor: 'more' })],
  ]);

  await press(getExposed(mounted.container, earlier));
  expect(rpc).toHaveBeenLastCalledWith('list_member_event_contact_messages', expect.objectContaining({ p_participant_id: reference.id, p_cursor: 'oldest' }));
  expect(mounted.container.textContent).toContain(oldest.body);
});

it.each([true, false])('reloads a discussion after a participant-page refusal (access restored: %s)', async (available) => {
  const page = { status: 'available', items: [{ id: reference.id, label: 'Alex' }], nextCursor: 'more' };
  const refreshed = { ...message, body: 'Updated meeting discussion' };
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: { available: true, items: [message] } })
    .mockResolvedValueOnce({ data: null, status: 403, error: { message: 'Forbidden' } })
    .mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: { available, items: [refreshed] } });
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  const context = { contactRole: 'organizer' } as ConnectedWorkflowContext;
  mounted = await render(<EventDiscussionReader reference={reference} context={context} api={api} language="en" />);

  await press(getExposed(mounted.container, 'Alex'));
  expect(mounted.container.textContent).toContain(message.body);
  await press(getExposed(mounted.container, 'More participants'));
  expect(mounted.container.textContent).not.toContain(message.body);
  await press(getExposed(mounted.container, 'More participants'));
  expect(rpc).toHaveBeenLastCalledWith('list_member_event_contact_messages', expect.objectContaining({ p_participant_id: reference.id, p_cursor: null }));
  expect(mounted.container.textContent?.includes(refreshed.body)).toBe(available);
  expect(mounted.container.querySelector('[role="alert"]')?.textContent ?? null).toBe(available ? null : 'This discussion is no longer available.');
});

// #9530: a message's time is on the reader's group clock with its zone, never the phone's.
it.each<['en' | 'es', string, string]>([
  ['en', 'America/Los_Angeles', 'Nov 22, 2026, 7:00 AM PST'],
  ['es', 'America/Los_Angeles', '22 nov 2026, 7:00 a. m. PST'],
  ['en', 'America/Chicago', 'Nov 22, 2026, 9:00 AM CST'],
])('shows message times in %s on the %s group clock', async (language, zone, time) => {
  clock.zone = zone;
  try {
    const rpc = vi.fn().mockResolvedValue({ data: { available: true, items: [message], nextCursor: null } });
    mounted = await render(<EventDiscussionReader reference={reference} context={null} api={createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi} language={language} />);
    expect(mounted.container.textContent).toContain(message.body);
    expect(mounted.container.textContent).toContain(time);
  } finally { clock.zone = 'America/Los_Angeles'; }
});

it('clears private messages and removes pagination when the server withdraws access', async () => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { available: true, items: [message], nextCursor: 'older' } })
    .mockResolvedValueOnce({ data: { available: false } });
  const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
  mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language="en" />);

  await press(getExposed(mounted.container, 'Earlier messages'));
  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe('This discussion is no longer available.');
  expect(mounted.container.textContent).not.toContain(message.body);
  expect(() => getExposed(mounted!.container, 'Earlier messages')).toThrow();
});

// #10918: a refusal line marked only as an alert was spoken by neither screen
// reader. Each one is now announced once when it appears through the platform
// call (VoiceOver's queued announcement, TalkBack's announcement), and the line
// carries no live region, which Fabric would drop and which could repeat it.
describe.each<'ios' | 'android'>(['ios', 'android'])('discussion refusals are spoken on %s', (os) => {
  // The platform's own call: VoiceOver's queued announcement on iOS, TalkBack's on Android.
  let calls: () => unknown[][] = () => [];
  const listen = () => {
    const ios = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const android = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    calls = () => (os === 'ios' ? ios.mock.calls : android.mock.calls) as unknown[][];
  };
  const expectSpoken = async (line: Element | null, text: string, times = 1) => {
    expect(line?.textContent).toBe(text);
    await vi.waitFor(() => expect(calls().filter(([message]) => message === text)).toHaveLength(times));
    expect(liveRegionOf(line)).toBeUndefined();
  };

  it('speaks why the discussion could not open', async () => {
    setPlatform(os);
    listen();
    const api = createConnectedWorkflowApi({ rpc: vi.fn().mockRejectedValue(lostReply) }) as ConnectedWorkflowApi;
    mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language="en" />);
    await expectSpoken(mounted.container.querySelector('[role="alert"]'), 'The discussion couldn’t be loaded. Check your connection and reopen it.');
  });

  it('speaks a failed earlier-messages page in Spanish, and again when the next press fails the same way', async () => {
    setPlatform(os);
    listen();
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { available: true, items: [message], nextCursor: 'older' } })
      .mockRejectedValueOnce(readFailure)
      .mockRejectedValueOnce(readFailure);
    const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
    mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language="es" />);
    const refusal = 'No se pudieron cargar los mensajes anteriores. Inténtalo de nuevo.';
    await press(getExposed(mounted.container, 'Mensajes anteriores'));
    await expectSpoken(mounted.container.querySelector('[role="alert"]'), refusal);
    await press(getExposed(mounted.container, 'Mensajes anteriores'));
    await expectSpoken(mounted.container.querySelector('[role="alert"]'), refusal, 2);
  });

  it('speaks that the discussion is no longer available', async () => {
    setPlatform(os);
    listen();
    const api = createConnectedWorkflowApi({ rpc: vi.fn().mockResolvedValue({ data: { available: false } }) }) as ConnectedWorkflowApi;
    mounted = await render(<EventDiscussionReader reference={reference} context={null} api={api} language="en" />);
    await expectSpoken(mounted.container.querySelector('[role="alert"]'), 'This discussion is no longer available.');
  });

  // TalkBack reads a radio's choice from `checked`; VoiceOver reads `selected`
  // and would hear `checked` again as the radio's value, so each platform gets one.
  it('tells the screen reader which participant is chosen, in its own state', async () => {
    setPlatform(os);
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { status: 'available', items: [{ id: reference.id, label: 'Alex' }] } })
      .mockResolvedValueOnce({ data: { available: true, items: [message] } });
    const api = createConnectedWorkflowApi({ rpc }) as ConnectedWorkflowApi;
    const context = { contactRole: 'organizer' } as ConnectedWorkflowContext;
    mounted = await render(<EventDiscussionReader reference={reference} context={context} api={api} language="en" />);
    const state = (label: string) => {
      const control = getExposed(mounted!.container, label);
      return [control.getAttribute('aria-checked'), control.getAttribute('aria-selected')];
    };
    const chosen = os === 'android' ? ['true', null] : [null, 'true'];
    const unchosen = os === 'android' ? ['false', null] : [null, 'false'];
    expect(state('Choose a participant')).toEqual(chosen);
    expect(state('Alex')).toEqual(unchosen);
    await press(getExposed(mounted.container, 'Alex'));
    expect(state('Alex')).toEqual(chosen);
    expect(state('Choose a participant')).toEqual(unchosen);
  });
});
