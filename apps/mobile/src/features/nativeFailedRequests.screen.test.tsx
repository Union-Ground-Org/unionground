// @vitest-environment jsdom
// #15979: exercise the real queue and both native sinks with synthetic records.
import { act, createElement as h, type ComponentProps } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { AppCoverContext } from '../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { demoPracticeFetch } from '../lib/demoPracticeAnswer';
import { DemoPracticeNotice } from '../components/DemoPracticeNotice';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { ActingOfficers } from './ActingOfficers';
import { ArchivedCampaignDraftsCard } from './ArchivedCampaignDraftsCard';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  alert: vi.fn<(title: string, detail: string, buttons: [unknown, { onPress: () => void }]) => void>(),
  rpc: vi.fn(), load: vi.fn(), restore: vi.fn(),
}));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // Expose a competing Android live region, which the stand-in normally drops.
  function View(props: ComponentProps<typeof rn.View> & { accessibilityLiveRegion?: string }) {
    return h('div', { 'data-live': props.accessibilityLiveRegion }, h(rn.View, props));
  }
  return { ...rn, View, Alert: { alert: port.alert } };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/DateField', () => ({
  DateField: ({ label, onChange }: { label: string; onChange: (date: string) => void }) =>
    h('button', { onClick: () => onChange('2026-12-22') }, label),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ appearance: 'light' }) }));
vi.mock('../services/nativeRandomUUID', () => ({ nativeRandomUUID: () => 'synthetic-key' }));
vi.mock('../services/businessWriters', () => ({ businessRpc: port.rpc }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ userId: 'staff' }) }));
vi.mock('../services/campaignRegistry', () => ({ loadArchivedCampaignDrafts: port.load, restoreCampaignDraft: port.restore }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: port.language, mode: 'authenticated', session: { user: { id: 'staff' }, access_token: 'fixture' },
  organizationID: 'here', dashboard: { member: { id: 'staff', chapterID: 'north' } },
  chapterMemberships: [{ chapterID: 'north', selected: true }], chapterRoles: ['admin'],
  organizationRoles: [], authorizedRoles: ['admin'], resumeDraftReads: { dashboard: true, memberships: true, staff: true },
}) }));

let screen: Rendered;
const click = (name: string | RegExp) => press(getExposed(screen.container, name));
const api = () => ({ list: vi.fn(), partners: vi.fn(), submit: vi.fn(), decide: vi.fn() });

// Exercise the real practice response observer and its global alert without
// the network. The service passes the same refusal back to its caller.
async function practice(name: string) {
  const visitor = Buffer.from(JSON.stringify({ email: samplePersonas()[0]!.email, session_id: 'demo' })).toString('base64url');
  const root = 'https://fixture.invalid';
  const send: typeof fetch = demoPracticeFetch(root, async () => new Response(JSON.stringify({
    code: '42501', hint: 'shared-demo-practice-only', message: 'private',
  }), { status: 403 }));
  const response = await send(root + '/rest/v1/rpc/' + name, { method: 'POST', headers: { Authorization: 'Bearer h.' + visitor + '.s' } });
  throw await response.json();
}

function delayedFailure() {
  let fail!: () => void;
  const result = new Promise<never>((_, reject) => { fail = () => reject(new Error('private')); });
  return { result, fail };
}

const platforms: ('ios' | 'android')[] = ['ios', 'android'];
const languages: ('en' | 'es')[] = ['en', 'es'];
describe.each(platforms)('failed native requests on %s', os => {
  beforeEach(() => {
    vi.useFakeTimers();
    setPlatform(os);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  });
  afterEach(async () => {
    await screen?.unmount();
    vi.advanceTimersByTime(0);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetAllMocks();
    setPlatform('ios');
  });

  function heard(...messages: string[]) {
    vi.advanceTimersByTime(0);
    expect(vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls)
      .toEqual(os === 'ios' ? messages.map(line => [line, { queue: true }]) : []);
    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls)
      .toEqual(os === 'android' ? messages.map(line => [line]) : []);
    expect(screen.container.querySelector('[data-live="polite"], [data-live="assertive"]')).toBeNull();
  }

  describe.each(languages)('%s', language => {
    const es = language === 'es';
    beforeEach(() => { port.language = language; });
    describe('speech integration', () => {
      const approve = es ? 'Aprobar y enviar' : 'Approve and send';
      const decline = es ? 'Rechazar' : 'Decline';
      const show = es ? 'Mostrar borradores archivados' : 'Show archived drafts';
      const row = { id: 'r', status: 'pending', title: 'Private title' };
      const term = { id: 'saved', name: 'Private Term', role: 'coordinator', active: true, from: '2026-12-22', through: '2026-12-22' };
      const officers = { chapterId: 'north', officers: [], terms: [term] };
      const archive = { items: [{ kind: 'pulse', id: 'd', title: 'Private draft', optionCount: 2 }], more: false };
      const acting = () => h(ActingOfficers, { chapterId: 'north', manage: true, member: { userID: 'two', fullName: 'Private worker' } });
      const confirmEnd = async () => {
        await click(/^(End coverage|Finalizar suplencia)/);
        const confirm = port.alert.mock.lastCall![2][1].onPress;
        port.alert.mockClear();
        await act(async () => { confirm(); });
      };
      const demo = (card: ReturnType<typeof h>) => h('div', null, h(DemoPracticeNotice, { canShow: true }), card);
      function onlyPractice() {
        const words = es ? 'Solo para practicar. La demostración no guardó esto.' : 'Practice only. The demo did not keep this.';
        expect(port.alert.mock.calls.map(call => call[0])).toEqual([words]);
        heard();
        expect(screen.container.textContent).toContain(words);
      }

      it('leaves a practice end to the global alert', async () => {
        port.rpc.mockResolvedValueOnce(officers).mockImplementationOnce(() => practice('end_acting_officer'));
        screen = await render(demo(acting()));
        await confirmEnd();
        onlyPractice();
      });

      it('leaves a practice restore to the global alert', async () => {
        port.load.mockResolvedValue(archive);
        port.restore.mockImplementation(() => practice('restore_vote_campaign_draft'));
        screen = await render(demo(h(ArchivedCampaignDraftsCard, { onRestored: vi.fn() })));
        await click(show);
        await click(/Private draft/);
        onlyPractice();
      });

      it.each(['role', 'language'])('retires an officer failure across a %s change before settlement or flush', async change => {
        const late = delayedFailure();
        port.rpc.mockResolvedValueOnce(officers).mockReturnValueOnce(late.result).mockRejectedValue({ code: '42501' });
        const view = (away: boolean) => {
          port.language = away && change === 'language' ? (es ? 'en' : 'es') : language;
          return h(NoticeAnnouncementsDeferred.Provider, { value: away && change === 'role' }, acting());
        };
        screen = await render(view(false));
        await confirmEnd();
        await screen.rerender(view(true));
        await act(async () => { late.fail(); });
        await screen.rerender(view(false));
        heard();
        await click(/^(Retry|Reintentar).*Private Term/);
        await act(async () => { port.alert.mock.lastCall![2][1].onPress(); });
        await screen.rerender(view(true));
        await screen.rerender(view(false));
        heard();
        expect(port.rpc).toHaveBeenCalledTimes(3);
      });

      it('does not read an archive failure through the role menu or on return', async () => {
        const late = delayedFailure();
        port.load.mockReturnValue(late.result);
        const view = (value: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value },
          h(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
        screen = await render(view(false));
        await click(show);
        await screen.rerender(view(true));
        await act(async () => { late.fail(); });
        heard();
        await screen.rerender(view(false));
        heard();
      });

      it('reports both failed restore and failed reload once without claiming refresh', async () => {
        const late = delayedFailure();
        port.load.mockResolvedValueOnce(archive).mockReturnValueOnce(late.result);
        port.restore.mockRejectedValue(new Error('private'));
        screen = await render(h(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
        await click(show);
        await click(/Private draft/);
        heard();
        await act(async () => { late.fail(); });
        heard(es ? 'No se pudo restaurar ese borrador. No se cargaron los borradores archivados. Revisa tu conexión e inténtalo de nuevo.'
          : 'That draft couldn’t be restored. Archived drafts didn’t load. Check your connection and try again.');
      });
    });

    it('drops a late end refusal after covering the officer card', async () => {
      const term = { id: 'saved', name: 'Private Term', role: 'coordinator', active: true, from: '2026-12-22', through: '2026-12-22' };
      let fail!: () => void;
      port.rpc.mockResolvedValueOnce({ chapterId: 'north', officers: [], terms: [term] })
        .mockReturnValueOnce(new Promise<void>((_, reject) => { fail = () => reject(new Error('private')); }));
      const card = (value: 'none' | 'covered') => h(AppCoverContext.Provider, { value },
        h(ActingOfficers, { chapterId: 'north', manage: true, member: { userID: 'two', fullName: 'Private worker' } }));
      screen = await render(card('none'));
      await click(/^(End coverage|Finalizar suplencia)/);
      await act(async () => { port.alert.mock.lastCall?.[2][1].onPress(); });
      await screen.rerender(card('covered'));
      await screen.rerender(card('none'));
      await act(async () => { fail(); });
      expect(port.rpc).toHaveBeenCalledTimes(2);
      heard();
    });

    it('drops a late archive refusal after hiding and reopening the list', async () => {
      port.load.mockResolvedValue({ items: [{ kind: 'pulse', id: 'd', title: 'Private draft', optionCount: 2 }], more: false });
      let fail!: () => void;
      port.restore.mockReturnValue(new Promise<void>((_, reject) => { fail = () => reject(new Error('private')); }));
      screen = await render(h(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
      const show = es ? 'Mostrar borradores archivados' : 'Show archived drafts';
      await click(show);
      await click(/Private draft/);
      await click(es ? 'Ocultar borradores archivados' : 'Hide archived drafts');
      await click(show);
      await act(async () => { fail(); });
      expect(port.restore).toHaveBeenCalledTimes(1);
      heard();
    });

    it('speaks rejected one-on-one and termination once per confirmed press', async () => {
      const officer = { id: 'one', name: 'Private Officer', role: 'coordinator', zone: 'America/Chicago', version: 'v1', today: '2026-12-21' };
      const term = { ...officer, id: 'saved', name: 'Private Term', active: true, from: '2026-12-22', through: '2026-12-22' };
      port.rpc.mockResolvedValueOnce({ chapterId: 'north', officers: [officer], terms: [term, { ...term, id: 'later', active: false, name: 'Private Plan' }] })
        .mockRejectedValueOnce({ hint: 'overlap' }).mockRejectedValue({ code: '42501', message: 'private' });
      screen = await render(h(ActingOfficers, { chapterId: 'north', manage: true, member: { userID: 'two', fullName: 'Private worker' } }));
      const confirm = () => act(async () => { port.alert.mock.lastCall?.[2][1].onPress(); });
      await click(/Private Officer/);
      await click(/^(First day|Primer día)/);
      await click(/^(Last day|Último día)/);
      await click(/^(Name acting|Nombrar suplente)/);
      heard();
      await confirm();
      const overlap = es ? 'Las fechas coinciden con otra suplencia. Cambia las fechas o finaliza la suplencia actual.'
        : 'These dates overlap another one-on-one. Change the dates or end the existing coverage.';
      heard(overlap);
      await click(/^(End coverage|Finalizar suplencia)/);
      await confirm();
      const refused = es ? 'Revisa tu acceso a la campaña y vuelve a iniciar sesión.' : 'Check your campaign access and sign in again.';
      heard(overlap, refused);
      await click(/^(Retry|Reintentar).*Private Term/);
      await confirm();
      heard(overlap, refused, refused);
      await click(/^(Cancel one-on-one|Cancelar nombramiento)/);
      await confirm();
      heard(overlap, refused, refused, refused);
      expect(port.rpc).toHaveBeenCalledTimes(5);
    });

    it('speaks the archive load error and each failed restore without its title', async () => {
      const item = { kind: 'pulse', id: 'd', title: 'Private draft', optionCount: 2 };
      port.load.mockRejectedValueOnce(new Error('private')).mockResolvedValue({ items: [item], more: false });
      port.restore.mockRejectedValue(new Error('private'));
      const onRestored = vi.fn();
      const card = (value: 'none' | 'covered') => h(AppCoverContext.Provider, { value }, h(ArchivedCampaignDraftsCard, { onRestored }));
      screen = await render(card('none'));
      await click(es ? 'Mostrar borradores archivados' : 'Show archived drafts');
      const load = es ? 'No se cargaron los borradores archivados. Revisa tu conexión e inténtalo de nuevo.'
        : 'Archived drafts didn’t load. Check your connection and try again.';
      heard(load);
      await click(es ? 'Reintentar' : 'Try again');
      const restore = () => click(/Private draft/);
      await restore();
      const failure = es ? 'No se pudo restaurar ese borrador. Puede que ya esté de vuelta o que ya no lo gestiones. La lista se actualizó.'
        : 'That draft couldn’t be restored. It may already be back, or you may no longer manage it. The list is refreshed.';
      heard(load, failure);
      await screen.rerender(card('covered'));
      await screen.rerender(card('none'));
      heard(load, failure);
      await restore();
      heard(load, failure, failure);
      expect(port.restore).toHaveBeenCalledTimes(2);
      expect(onRestored).not.toHaveBeenCalled();
    });
  });
});
