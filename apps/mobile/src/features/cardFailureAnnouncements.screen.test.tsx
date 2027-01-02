// @vitest-environment jsdom
// #15979: real cards, announcement coordinator and platform calls on synthetic data.
import { act, createElement as h, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, Linking, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { AppCoverContext } from '../lib/appCover';
import { legalAcceptanceCopy } from '../lib/legalAcceptance';
import { memberSessionsCopy, memberSessionsFailureMessage } from '../lib/memberSessionInventory';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { signOutFailureMessage } from '../services/signOutFailure';
import { liveRegionOf } from '../testing/liveRegion';
import { SignOutFailedPanel } from '../components/SigningOutStatus';
import { LegalAcceptanceCard } from './LegalAcceptanceCard';
import { NativeSessionsCard } from './NativeSessionsCard';
import { NativeSignOut } from './NativeSignOut';

const port = vi.hoisted(() => ({
  memberLanguage: 'en' as 'en' | 'es', focused: true, mode: 'authenticated',
  session: { user: { id: 'member-a' }, access_token: 'synthetic' },
  sessions: vi.fn(), load: vi.fn(), record: vi.fn(), signOut: vi.fn(),
  signOutError: null as string | null, signOutBusy: false,
  store: null as { requestAgeSignalAsync: () => Promise<unknown> } | null, sessionLost: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => port }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../services/memberSessions', () => ({
  MemberSessionsUnavailableError: class extends Error {}, loadMemberSessions: port.sessions,
}));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://example.test' } }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session: port.sessionLost ? null : port.session } }) } }),
}));
vi.mock('../services/legalAcceptance', () => ({ loadLegalAcceptance: port.load, recordLegalAcceptance: port.record }));
vi.mock('../../modules/store-age-signal/src/StoreAgeSignalModule', () => ({ get default() { return port.store; } }));
type Acceptance = typeof import('../lib/legalAcceptance');
vi.mock('../lib/legalAcceptance', async (original) => ({
  ...await original<Acceptance>(),
  legalAcceptanceRequirement: () => ({ reacceptanceRequired: true, instruments: ['terms-of-use'] }),
}));
vi.mock('../components/ResidenceAgeFields', () => ({
  ResidenceAgeFields: ({ onResidenceState, onAgeAttested }: {
    onResidenceState: (code: string) => void; onAgeAttested: (value: boolean) => void;
  }) => h(Fragment, null, h('button', { onClick: () => { onResidenceState('NY'); } }, 'State'),
    h('button', { onClick: () => { onResidenceState('TX'); } }, 'Texas'), h('button', { onClick: () => { onAgeAttested(true); } }, 'Age')),
}));

let screen: Rendered;
const tap = (label: string) => press(getExposed(screen.container, label));
const flush = () => vi.advanceTimersByTimeAsync(1);
beforeEach(() => {
  vi.useFakeTimers();
  port.session = { user: { id: 'member-a' }, access_token: 'synthetic' };
  port.focused = true;
  port.signOutBusy = false;
  port.signOutError = null;
  port.store = null;
  port.sessionLost = false;
  port.sessions.mockReset().mockResolvedValue([]);
  port.load.mockReset().mockResolvedValue({ versions: {} });
  port.record.mockReset().mockResolvedValue('failed');
  port.signOut.mockReset().mockResolvedValue(undefined);
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
});
afterEach(async () => {
  await screen?.unmount();
  await flush();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setPlatform('ios');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('%s', (os) => {
  beforeEach(() => setPlatform(os));
  async function heard(...lines: string[]) {
    await flush();
    expect(vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls)
      .toEqual(os === 'ios' ? lines.map((line) => [line, { queue: true }]) : []);
    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls)
      .toEqual(os === 'android' ? lines.map((line) => [line]) : []);
  }

  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    beforeEach(() => { port.memberLanguage = language; });
    const sessions = memberSessionsCopy(language);
    const legal = legalAcceptanceCopy(language);

    it('speaks just the list failure on each failed read, never on a pending retry', async () => {
      const line = memberSessionsFailureMessage('transport', language);
      const retry = Promise.withResolvers<never>();
      port.sessions.mockRejectedValueOnce(new Error('private detail')).mockReturnValueOnce(retry.promise);
      screen = await render(<NativeSessionsCard />);
      expect(screen.container.textContent).toContain(line);
      await heard(line);
      await screen.rerender(<NativeSessionsCard />);
      await tap(sessions.retry);
      await heard(line);
      await act(async () => retry.reject(new Error('private detail')));
      await heard(line, line);
      await tap(sessions.retry);
      await heard(line, line);
      expect(port.sessions).toHaveBeenCalledTimes(3);
    });

    it('leaves the global refusal to the existing platform owner', async () => {
      const account = () => <><NativeSessionsCard /><NativeSignOut /><SignOutFailedPanel signingOut={port.signOutBusy} /></>;
      screen = await render(account());
      await tap(sessions.signOutEverywhere);
      await tap(sessions.confirmAction);
      expect(port.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'global' });
      port.signOutBusy = true;
      await screen.rerender(account());
      port.signOutBusy = false;
      port.signOutError = signOutFailureMessage('service', { scope: 'global', serverSignOutPrepared: true });
      await screen.rerender(account());
      const line = nativeCatalogLabel(language, port.signOutError);
      await heard(line);
      await screen.rerender(account());
      await heard(line);
    });

    it('repeats only on a fresh Accept, preserving the checks and recording nothing while incomplete', async () => {
      screen = await render(<LegalAcceptanceCard />);
      await tap(legal.action);
      await heard(legal.required);
      await screen.rerender(<LegalAcceptanceCard />);
      await heard(legal.required);
      await tap(legal.action);
      await heard(legal.required, legal.required);
      await tap('State');
      await tap(legal.action);
      await heard(legal.required, legal.required, legal.required);
      expect(port.record).not.toHaveBeenCalled();
      await tap(legal.consent);
      await tap('Age');
      await tap(legal.action);
      await heard(legal.required, legal.required, legal.required, legal.failed);
      await tap(legal.action);
      await heard(legal.required, legal.required, legal.required, legal.failed, legal.failed);
      expect(port.record).toHaveBeenCalledTimes(2);
      expect(getExposed(screen.container, legal.consent).getAttribute('aria-checked')).toBe('true');
    });

    it('waits for Check again to show that the acceptance was not recorded', async () => {
      port.record.mockResolvedValueOnce('unconfirmed');
      screen = await render(<LegalAcceptanceCard />);
      await tap('State');
      await tap(legal.consent);
      await tap('Age');
      await tap(legal.action);
      const unsure = nativeCatalogLabel(language, "We couldn't confirm whether your acceptance was saved. Check again to see whether it was.");
      expect(screen.container.textContent).toContain(unsure);
      await heard(unsure);
      // No answer: the same line stands, and this press is answered too.
      port.load.mockResolvedValueOnce(null);
      await tap(nativeCatalogLabel(language, 'Check again'));
      await heard(unsure, unsure);
      await tap(nativeCatalogLabel(language, 'Check again'));
      await heard(unsure, unsure, legal.failed);
      expect(port.record).toHaveBeenCalledOnce();
    });
  });

  // #15979: the other lines under Accept were drawn and never said.
  describe.each<'en' | 'es'>(['en', 'es'])('the other refusals in %s', (language) => {
    beforeEach(() => { port.memberLanguage = language; });
    const legal = legalAcceptanceCopy(language);
    const retry = nativeCatalogLabel(language, "We couldn't confirm your session. Check your connection and try again.");
    const noRegion = (line: string) => {
      const shown = [...screen.container.querySelectorAll('span')].filter((element) => element.textContent === line);
      expect(shown).toHaveLength(1);
      expect(liveRegionOf(shown[0])).toBeUndefined();
    };

    it('says for each press that the session could not be confirmed, and records nothing', async () => {
      screen = await render(<LegalAcceptanceCard />);
      for (const label of ['State', legal.consent, 'Age']) await tap(label);
      port.sessionLost = true;
      port.session = { user: { id: 'member-a' }, access_token: 'synthetic' };
      await tap(legal.action);
      await heard();
      port.session = { user: { id: 'member-a' }, access_token: 'renewed' };
      port.sessionLost = false;
      await screen.rerender(<LegalAcceptanceCard />);
      port.record.mockResolvedValue('interrupted');
      for (const times of [1, 2]) {
        await tap(legal.action);
        await heard(...Array.from({ length: times }, () => retry));
      }
      await screen.rerender(<LegalAcceptanceCard />);
      await heard(retry, retry);
      noRegion(retry);
    });

    it("says the store's age refusal once, after the store's own sheet has gone", async () => {
      const answer = Promise.withResolvers<unknown>();
      port.store = { requestAgeSignalAsync: () => answer.promise };
      const form = (covered = false) => <AppCoverContext.Provider value={covered ? 'covered' : 'none'}><LegalAcceptanceCard /></AppCoverContext.Provider>;
      screen = await render(form());
      await tap('Texas');
      await tap(legal.action);
      await screen.rerender(form(true));
      await act(async () => answer.resolve(os === 'ios'
        ? { platform: 'ios', status: 'shared', lower: 13, upper: 15, source: 'test' }
        : { platform: 'android', status: 'shared', lower: 13, upper: 15, source: 'test' }));
      await heard();
      await screen.rerender(form());
      await heard(legal.storeBlocked);
      await screen.rerender(form(true));
      await screen.rerender(form());
      await heard(legal.storeBlocked);
      noRegion(legal.storeBlocked);
      expect(port.record).not.toHaveBeenCalled();
    });
  });

  it('drops a pending requirement on edit or account replacement, and keeps it behind a cover or another page', async () => {
    const turns = new Map<string, () => void>();
    let here = true;
    const navigation = { isFocused: () => here, addListener: (name: string, listener: () => void) => { turns.set(name, listener); return () => { turns.delete(name); }; } };
    const front = async (now: boolean) => { here = now; await act(async () => { turns.get(now ? 'focus' : 'blur')?.(); }); };
    const form = (covered = false) => <NavigationContext.Provider value={navigation as never}>
      <AppCoverContext.Provider value={covered ? 'covered' : 'none'}><LegalAcceptanceCard language="en" /></AppCoverContext.Provider>
    </NavigationContext.Provider>;
    const legal = legalAcceptanceCopy('en');
    screen = await render(form());
    await tap(legal.action);
    await tap(legal.consent);
    await heard();
    await tap(legal.action);
    await screen.rerender(form(true));
    await heard();
    await screen.rerender(form());
    await heard(legal.required);
    await tap(legal.action);
    await front(false);
    await heard(legal.required);
    await front(true);
    await heard(legal.required, legal.required);
    await front(false);
    await front(true);
    await heard(legal.required, legal.required);
    await tap(legal.action);
    port.session = { user: { id: 'member-b' }, access_token: 'other' };
    await screen.rerender(form());
    await heard(legal.required, legal.required);
  });

  it('retires a list read across a cover and cancels a queued failure on unmount', async () => {
    const read = Promise.withResolvers<never>();
    port.memberLanguage = 'en';
    port.sessions.mockReturnValueOnce(read.promise).mockRejectedValueOnce(new Error('private detail'));
    const card = (covered = false) => <AppCoverContext.Provider value={covered ? 'covered' : 'none'}>
      <NativeSessionsCard />
    </AppCoverContext.Provider>;
    screen = await render(card());
    await screen.rerender(card(true));
    await screen.rerender(card());
    await act(async () => read.reject(new Error('old account')));
    await heard();
    await tap(memberSessionsCopy('en').retry);
    expect(port.sessions).toHaveBeenCalledTimes(2);
    await screen.rerender(null);
    await heard();
  });
});
