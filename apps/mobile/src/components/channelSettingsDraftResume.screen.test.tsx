// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { getExposed, press, render, setPlatform, type, type Rendered, Pressable } from '../testing/reactNativeStandIn';
import { noteResumeDraftReadFailure, readOwnHeldText, syncResumeDraftContext, type ResumeDraftReads } from '../lib/resumeDraftHolder';
import { nativeUiText } from '../lib/nativeUiCopy';
import { UNAVAILABLE_CHANNEL_CONTROLS, type ChannelControls, type ChannelSetting } from '../lib/channelControlsShared';
import palette from '../theme/palette.json';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

const port = vi.hoisted(() => ({
  rpc: vi.fn(), client: vi.fn(), save: vi.fn<(...args: unknown[]) => Promise<Required<ChannelSetting>>>(), saved: vi.fn(), actor: 'member-a', unavailable: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: Session) => ({
  client: port.client,
  isCurrent: async () => !port.unavailable && session.user.id === port.actor,
  check: async () => session.user.id !== port.actor ? 'changed' : port.unavailable ? 'unavailable' : 'current',
}) }));
vi.mock('./ui', async () => ({
  ...await import('../testing/uiStandIn'),
  Button: ({ label, onPress, disabled, busy, selected }: { label: string; onPress?: () => void; disabled?: boolean; busy?: boolean; selected?: boolean }) => h(Pressable, {
    accessibilityLabel: label, accessibilityRole: 'button', accessibilityState: { disabled: disabled || busy, selected }, disabled: disabled || busy, onPress,
  }, label),
}));
const session = { access_token: 'test-session-a', user: { id: 'member-a' } } as Session;
const initialApp = () => ({ mode: 'authenticated', session: session as Session | null, organizationID: 'org-a', memberLanguage: 'en',
  dashboard: { member: { chapterID: 'chapter-a' } } as { member: { chapterID: string } } | null,
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], authorizedRoles: [] as string[],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true } as ResumeDraftReads });
let app = initialApp();
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(app); return app; } }));
import { ChannelSettingsPanel } from './ChannelControls';

let screen: Rendered | null = null;
let spaceID = 'space-a'; let freshAccess = true;
let controls: ChannelControls;
const setting = (): Required<ChannelSetting> => ({ spaceId: spaceID, level: 'mentions', keywords: ['Union Ground'], muted: false, mutedUntil: null, muteActive: false });
function ChannelHost() {
  // The route's loading branch unmounts the panel while AppProvider checks
  // the session. Keep that owner boundary in this fixture.
  syncResumeDraftContext(app);
  return app.mode === 'authenticated' ? h(ChannelSettingsPanel, { spaceID, controls, onSaved: port.saved, resumeItemID: spaceID, freshAccess }) : null;
}
const tree = () => h(ChannelHost);
const t = () => nativeUiText(app.memberLanguage === 'es' ? 'es' : 'en');
function deferred<T>() { let resolve!: (value: T | PromiseLike<T>) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
async function draft() {
  screen = await render(tree());
  await type(getExposed(screen.container, t()('New keyword')), '  Union Ground  ');
  await press(getExposed(screen.container, t()('1 hour')));
}
async function boot() {
  app = { ...app, mode: 'booting', dashboard: null, chapterMemberships: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
  await screen!.rerender(tree());
  expect(screen!.container.textContent).toBe('');
}
async function restore(language = 'en') { app = initialApp(); app.memberLanguage = language; await screen!.rerender(tree()); }
beforeEach(() => {
  syncResumeDraftContext({ mode: 'anonymous', session: null, organizationID: null });
  app = initialApp(); spaceID = 'space-a'; freshAccess = true; port.actor = 'member-a'; port.unavailable = false;
  vi.clearAllMocks(); port.save.mockImplementation(async () => setting());
  port.client.mockResolvedValue({ rpc: port.rpc });
  port.rpc.mockImplementation(async (...args: unknown[]) => ({ data: await port.save(...args), error: null, status: 200 }));
  controls = { ...UNAVAILABLE_CHANNEL_CONTROLS, available: true, organizationId: 'org-a', keywordLimit: 40, keywordCount: 0, spaces: {},
    switches: { ...UNAVAILABLE_CHANNEL_CONTROLS.switches, keywordAlerts: true, channelMute: true, notificationLevels: true } };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('channel settings resume on %s', (platform) => {
  beforeEach(() => setPlatform(platform));
  it.each<['en' | 'es', number, { code?: string; message: string }, string]>([
    ['en', 0, { code: '', message: 'TypeError: Network request failed' }, 'We couldn’t confirm the change. Reopen this screen to check your setting.'],
    ['en', 0, { code: 'EPIPE', message: 'The transport closed before a response' }, 'We couldn’t confirm the change. Reopen this screen to check your setting.'],
    ['es', 0, { code: 'EPIPE', message: 'The transport closed before a response' }, 'No pudimos confirmar el cambio. Vuelve a abrir esta pantalla para comprobar tu configuración.'],
    ['es', 504, { code: 'upstream_timeout', message: 'Gateway timeout' }, 'No pudimos confirmar el cambio. Vuelve a abrir esta pantalla para comprobar tu configuración.'],
    ['en', 503, { code: 'PGRST000', message: 'Service unavailable' }, 'We couldn’t confirm the change. Reopen this screen to check your setting.'],
    ['en', 429, { message: 'Too Many Requests' }, 'Channel settings weren’t saved because there were too many requests. Try again in a moment.'],
    ['es', 429, { message: 'Too Many Requests' }, 'No se guardó la configuración del canal porque hubo demasiadas solicitudes. Inténtalo de nuevo en un momento.'],
    ['en', 400, { code: '22023', message: 'invalid notification level' }, 'The notification level wasn’t saved. Choose a level shown here.'],
    ['es', 400, { code: '22023', message: 'invalid notification level' }, 'No se guardó el nivel de notificación. Elige uno de los niveles que aparecen aquí.'],
    ['en', 401, { code: 'PGRST301', message: 'JWT expired' }, 'We couldn’t verify your sign-in. Sign in again to save this change.'],
    ['es', 401, { code: 'PGRST301', message: 'JWT expired' }, 'No pudimos verificar tu sesión. Inicia sesión de nuevo para guardar este cambio.'],
    ['en', 404, { code: 'P0002', message: 'channel unavailable' }, 'Channel settings weren’t saved because this channel is unavailable.'],
    ['es', 404, { code: 'P0002', message: 'channel unavailable' }, 'No se guardó la configuración porque este canal no está disponible.'],
    ['en', 500, { code: '40P01', message: 'deadlock detected' }, 'That change was not saved. Try again.'],
  ])('reports the write outcome in %s after remount (response status %d)', async (language, status, error, notice) => {
    const sending = deferred<{ data: null; error: typeof error; status: typeof status }>();
    port.rpc.mockReturnValueOnce(sending.promise);
    app.memberLanguage = language;
    await draft(); await press(getExposed(screen!.container, t()('Every post')));
    await boot();
    await act(async () => sending.resolve({ data: null, error, status }));
    await restore(language);
    expect(screen!.container.textContent).toContain(notice);
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(notice);
    expect(port.saved).not.toHaveBeenCalled();
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('set_channel_notification_level', { p_space_id: 'space-a', p_level: 'all' });
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
  });
  it.each<['en' | 'es', 'Add keyword' | 'Mute channel', { code: string; message?: string; details?: string }, string]>([
    ['en', 'Add keyword', { code: '22023', details: 'keyword-limit' }, "You have reached your organization's keyword limit. Remove one first."],
    ['es', 'Add keyword', { code: '22023', details: 'keyword-limit' }, 'Llegaste al límite de palabras clave de tu organización. Quita una primero.'],
    ['en', 'Mute channel', { code: '22023', message: 'a timed mute ends within the next year' }, 'The mute wasn’t saved. Choose a new duration.'],
    ['es', 'Mute channel', { code: '22023', message: 'a timed mute ends within the next year' }, 'No se guardó el silencio del canal. Elige otra duración.'],
  ])('keeps the specific %s refusal for %s after remount', async (language, action, error, notice) => {
    const sending = deferred<{ data: null; error: typeof error; status: number }>();
    port.rpc.mockReturnValueOnce(sending.promise);
    app.memberLanguage = language;
    await draft(); await press(getExposed(screen!.container, t()(action)));
    await boot(); await act(async () => sending.resolve({ data: null, error, status: 400 }));
    await restore(language);
    expect(screen!.container.textContent).toContain(notice);
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(notice);
    expect(port.saved).not.toHaveBeenCalled();
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });
  it.each<['en' | 'es', { code: string; message?: string; details?: string }, string]>([
    ['en', { code: '42501', message: 'authentication required' }, 'We couldn’t verify your sign-in. Sign in again to save this change.'],
    ['es', { code: '42501', message: 'authentication required' }, 'No pudimos verificar tu sesión. Inicia sesión de nuevo para guardar este cambio.'],
    ['en', { code: '42501' }, 'Your account can’t change these channel settings.'],
    ['es', { code: '42501' }, 'Tu cuenta no puede cambiar la configuración de este canal.'],
    ['en', { code: '42501', details: 'feature-disabled' }, 'Your organization has turned this off.'],
    ['es', { code: '42501', details: 'feature-disabled' }, 'Tu organización desactivó esta función.'],
  ])('shows the active panel’s %s refusal without retrying', async (language, error, notice) => {
    port.rpc.mockResolvedValueOnce({ data: null, error, status: 403 });
    app.memberLanguage = language;
    await draft(); await press(getExposed(screen!.container, t()('Every post')));
    expect(screen!.container.textContent).toContain(notice);
    expect(screen!.container.querySelector('[role="alert"]')?.textContent).toBe(notice);
    expect(port.saved).not.toHaveBeenCalled();
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });
  it.each<'en' | 'es'>(['en', 'es'])('restores exact keyword and duration after fresh reads in %s without saving', async (language) => {
    app.memberLanguage = language;
    await draft(); await boot();
    freshAccess = false; await restore(language);
    expect(screen!.container.textContent).toBe('');
    freshAccess = true; await screen!.rerender(tree());
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
    expect(getExposed(screen!.container, t()('1 hour')).getAttribute('aria-selected')).toBe('true');
    expect(port.save).not.toHaveBeenCalled();
  });
  it.each(['account', 'organization', 'chapter', 'roles', 'item', 'signout'])('retires retained input after %s changes', async (change) => {
    await draft(); await boot(); app = initialApp();
    if (change === 'account') { app.session = { ...session, user: { ...session.user, id: 'member-b' } }; port.actor = 'member-b'; }
    if (change === 'organization') app.organizationID = 'org-b';
    if (change === 'chapter') { app.dashboard!.member.chapterID = 'chapter-b'; app.chapterMemberships[0]!.chapterID = 'chapter-b'; }
    if (change === 'roles') app.authorizedRoles = ['steward'];
    if (change === 'item') spaceID = 'space-b';
    if (change === 'signout') { app.session = null; app.mode = 'anonymous'; }
    await screen!.rerender(tree());
    if (change !== 'signout') expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('');
    else expect(screen!.container.textContent).toBe('');
    expect(port.save).not.toHaveBeenCalled();
  });
  it.each(['disabled', 'keyword-off'])('permanently retires the draft on fresh %s access', async (failure) => {
    await draft(); await boot();
    if (failure === 'disabled') controls = { ...controls, available: false };
    if (failure === 'keyword-off') controls = { ...controls, switches: { ...controls.switches, keywordAlerts: false } };
    await restore();
    controls = { ...controls, available: true, switches: { ...controls.switches, keywordAlerts: true } };
    await screen!.rerender(tree());
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('');
  });
  it.each([true, false])('holds a pending keyword write across remount (accepted=%s)', async (accepted) => {
    const sending = deferred<Required<ChannelSetting>>(); port.save.mockReturnValueOnce(sending.promise);
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(port.save).toHaveBeenCalledTimes(1);
    await boot(); await restore();
    expect(getExposed(screen!.container, t()('Add keyword')).getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(screen!.container, t()('Add keyword')));
    await act(async () => sending.resolve(accepted ? setting() : Promise.reject(new Error('offline'))));
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe(accepted ? '' : '  Union Ground  ');
    expect(port.saved).toHaveBeenCalledTimes(accepted ? 1 : 0);
    expect(port.save).toHaveBeenCalledTimes(1);
  });
  // Ledger 1115: a setting accepted while the panel was unmounted is said when
  // the session check after the remount is unavailable, once, and its held
  // acknowledgement is retired so a later remount does not apply it again.
  it('says a held accepted setting was saved when the session check is unavailable, and retires it', async () => {
    const sending = deferred<Required<ChannelSetting>>(); port.save.mockReturnValueOnce(sending.promise);
    await draft(); await press(getExposed(screen!.container, t()('Every post')));
    await boot(); await restore();
    port.unavailable = true;
    await act(async () => sending.resolve(setting()));
    expect(port.saved).toHaveBeenCalledTimes(1);
    // Ledger 1115: the setting is applied, so the panel says Saved. and no "reopen" line.
    expect(screen!.container.textContent).toContain(t()('Saved.'));
    expect(screen!.container.textContent).not.toContain(t()('The change was saved. Reopen this screen to see it.'));
    port.unavailable = false;
    await boot(); await restore();
    expect(port.saved).toHaveBeenCalledTimes(1);
    expect(port.save).toHaveBeenCalledTimes(1);
  });
  it('retains an unsaved keyword when a different setting is confirmed during resume', async () => {
    const sending = deferred<Required<ChannelSetting>>(); port.save.mockReturnValueOnce(sending.promise);
    await draft(); await press(getExposed(screen!.container, t()('Every post')));
    await boot(); await act(async () => sending.resolve(setting())); await restore();
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
    expect(port.saved).toHaveBeenCalledTimes(1);
    expect(port.save).toHaveBeenCalledTimes(1);
  });
  it.each(['account', 'controls-off'])('does not adopt an old acknowledgement after %s retirement', async (change) => {
    const sending = deferred<Required<ChannelSetting>>(); port.save.mockReturnValueOnce(sending.promise);
    await draft(); await press(getExposed(screen!.container, t()('Add keyword'))); await boot();
    if (change === 'account') {
      app = initialApp(); app.session = { ...session, user: { ...session.user, id: 'member-b' } }; port.actor = 'member-b';
      await screen!.rerender(tree());
    } else {
      controls = { ...controls, available: false }; await restore();
      controls = { ...controls, available: true }; await screen!.rerender(tree());
    }
    await type(getExposed(screen!.container, t()('New keyword')), 'Replacement work');
    await act(async () => sending.resolve(setting()));
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('Replacement work');
    expect(port.saved).not.toHaveBeenCalled();
  });
  it('retires a pending keyword after an authoritative mutation refusal while concealed', async () => {
    const sending = deferred<Required<ChannelSetting>>(); port.save.mockReturnValueOnce(sending.promise);
    await draft(); await press(getExposed(screen!.container, t()('Add keyword'))); await boot();
    await act(async () => sending.resolve(Promise.reject({ code: '42501' })));
    await restore();
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('');
    expect(port.saved).not.toHaveBeenCalled();
    expect(port.save).toHaveBeenCalledTimes(1);
  });
  it('keeps the keyword when a demo visitor\'s save was practice (#16388)', async () => {
    port.save.mockRejectedValueOnce({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' });
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
    expect(screen!.container.textContent).toContain(t()('Practice only. The demo did not keep this.'));
    await boot(); await restore();
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
    expect(port.saved).not.toHaveBeenCalled();
  });
  it('consumes a failed receipt after showing its notice and keeps the keyword on reopen', async () => {
    port.save.mockRejectedValueOnce(new Error('offline'));
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(screen!.container.textContent).toContain(t()('We couldn’t confirm the change. Reopen this screen to check your setting.'));
    await boot(); await restore();
    expect(screen!.container.textContent).not.toContain(t()('We couldn’t confirm the change. Reopen this screen to check your setting.'));
    expect((getExposed(screen!.container, t()('New keyword')) as HTMLInputElement).value).toBe('  Union Ground  ');
  });
  // Ledger 680: consuming that failed send stamps the attempt on the draft,
  // so the own-text panel still warns after the companion is gone.
  it('keeps the uncertainty mark on the keyword draft after consuming a failed send', async () => {
    port.save.mockRejectedValueOnce(new Error('offline'));
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(screen!.container.textContent).toContain(t()('We couldn’t confirm the change. Reopen this screen to check your setting.'));
    noteResumeDraftReadFailure({ status: 0 });
    await boot();
    const shown = readOwnHeldText('member-a');
    expect(shown.map(row => row.lines)).toEqual([['  Union Ground  ']]);
    expect(shown[0]!.uncertain).toBe(true);
  });
  // #9426: a confirmed rejection is a known outcome, so
  // consuming it must not stamp the uncertainty mark.
  it('does not mark a keyword the server explicitly refused at the keyword limit', async () => {
    port.save.mockRejectedValueOnce({ code: '22023', details: 'keyword-limit', message: 'keyword limit reached' });
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(screen!.container.textContent).toContain(t()("You have reached your organization's keyword limit. Remove one first."));
    noteResumeDraftReadFailure({ status: 0 });
    await boot();
    const shown = readOwnHeldText('member-a');
    expect(shown.map(row => row.lines)).toEqual([['  Union Ground  ']]);
    expect(shown[0]!.uncertain).toBe(false);
  });
  // A gateway 5xx can arrive after the function committed; only a 4xx
  // answer is a known outcome, so the lost-answer warning stays.
  it('marks a keyword whose save answered 504 with no code', async () => {
    port.save.mockRejectedValueOnce({ status: 504, message: 'Gateway timeout' });
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(screen!.container.textContent).toContain(t()('We couldn’t confirm the change. Reopen this screen to check your setting.'));
    noteResumeDraftReadFailure({ status: 0 });
    await boot();
    const shown = readOwnHeldText('member-a');
    expect(shown.map(row => row.lines)).toEqual([['  Union Ground  ']]);
    expect(shown[0]!.uncertain).toBe(true);
  });
  it('does not mark a keyword whose save never dispatched', async () => {
    port.client.mockRejectedValueOnce(new WriterSessionChanged());
    await draft(); await press(getExposed(screen!.container, t()('Add keyword')));
    expect(screen!.container.textContent).toContain('We couldn’t verify your sign-in. Sign in again to save this change.');
    expect(port.rpc).not.toHaveBeenCalled();
    noteResumeDraftReadFailure({ status: 0 });
    await boot();
    const shown = readOwnHeldText('member-a');
    expect(shown.map(row => row.lines)).toEqual([['  Union Ground  ']]);
    expect(shown[0]!.uncertain).toBe(false);
  });
});
