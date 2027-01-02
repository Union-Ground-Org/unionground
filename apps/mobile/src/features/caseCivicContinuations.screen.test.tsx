// @vitest-environment jsdom
// Part A of record 9254: extracted without changing assertions from businessFinal2.screen.test.tsx
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Only case/chapter topic choice on both platforms; Q&A, preferences and learning stay B.
import { act, createElement as h, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import type { LeadershipRecovery } from '../lib/governanceShared';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', saveFault: null as unknown,
  grant: false, phase: 'ready', chapter: 'chapter-a', token: 'fixture-a', used: false, serial: 0, topicShown: false, qaRows: false, refuseSave: false, canChange: true,
  asks: [] as Record<string, unknown>[], waits: [] as Promise<void>[], wait: null as Promise<void> | null, readWait: null as Promise<void> | null,
  readError: null as { code?: string } | null,
  focused: true,
  leadershipRead: vi.fn<() => Promise<LeadershipRecovery | null>>(),
  leadershipClaim: vi.fn<() => Promise<void>>(),
  leadershipWithdraw: vi.fn<() => Promise<void>>(),
  announce: () => () => {},
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>(),
}));
const client = { rpc: port.rpc };
const sessions = new Map<string, { user: { id: string }; access_token: string }>();
function context() {
  const ready = port.phase === 'ready';
  if (!sessions.has(port.token)) sessions.set(port.token, { user: { id: 'person-a' }, access_token: port.token });
  return { mode: ready ? 'authenticated' : 'booting', session: sessions.get(port.token)!,
    organizationID: ready ? 'org-a' : null, dashboard: ready ? { member: { id: 'person-a', chapterID: port.chapter, language: port.language } } : null,
    chapterMemberships: ready ? [{ chapterID: port.chapter, selected: true }] : [], authorizedRoles: ready ? ['admin'] : [],
    organizationRoles: port.grant ? ['coordinator'] : [], memberLanguage: port.language, resumeDraftReads: { dashboard: ready, memberships: ready, staff: ready } };
}
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, View: ({ accessibilityLiveRegion, ...props }: ComponentProps<typeof native.View> & { accessibilityLiveRegion?: 'polite' }) =>
    accessibilityLiveRegion ? h('div', { 'aria-live': accessibilityLiveRegion }, h(native.View, props)) : h(native.View, props) };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div' }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('../components/PinnedHeader', () => ({ useScreenNameAlreadySpoken: () => false }));
type CaseTopicUI = typeof import('../components/ui');
vi.mock('../components/ui', async (importOriginal) => {
  const { Notice } = await importOriginal<CaseTopicUI>();
  return { ...await import('../testing/uiStandIn'), Notice };
});
vi.mock('../state/AppProvider', () => ({ useApp: context }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => {}), warning: vi.fn(async () => {}), select: vi.fn(async () => {}) } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++port.serial).padStart(12, '0')}` }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce, queueAccessibilityAnnouncement: vi.fn() }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({ onScrollProgress: () => {} }) }));
vi.mock('../services/caseRowTopic', () => ({
  loadCaseRowTopic: async () => { if (port.readError) throw port.readError; const shown = port.topicShown; const canChange = port.canChange; if (port.readWait) await port.readWait; return { canChange, shown, chapterShown: false }; },
  loadChapterCaseRowTopic: async () => { if (port.readError) throw port.readError; const enabled = port.topicShown; const canChange = port.canChange; if (port.readWait) await port.readWait; return { canChange, enabled }; },
  saveCaseRowTopic: async () => { if (port.wait) await port.wait; if (port.refuseSave) throw attachBusinessRpcProvenance({ code: '42501', message: 'Save refused', details: null, hint: null }, 403); port.topicShown = true; if (port.saveFault) throw port.saveFault; },
  saveChapterCaseRowTopic: async () => { if (port.wait) await port.wait; if (port.refuseSave) throw attachBusinessRpcProvenance({ code: '42501', message: 'Save refused', details: null, hint: null }, 403); port.topicShown = true; if (port.saveFault) throw port.saveFault; },
}));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return { useIsFocused: () => port.focused, useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]), useRouter: () => ({ push: vi.fn() }) };
});
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => client,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => client, session?.user?.id ?? 'signed-out'),
  createCapturedSessionRpcClient: () => client,
}));

vi.mock('../lib/staffTwoStepNotice', () => ({ staffTwoStepSettings: () => ({}) }));
vi.mock('../services/governance', () => ({
  loadMobileLeadershipRecovery: port.leadershipRead,
  claimMobileChapterLeadership: port.leadershipClaim,
  withdrawMobileLeadershipClaim: port.leadershipWithdraw,
}));

import { queueAccessibilityAnnouncement } from '../lib/announce';
import { ChapterLeadershipCard } from '../components/ChapterLeadershipCard';
import { CaseRowTopicCard, ChapterCaseRowTopicCard } from './CaseRowTopicCards';

let view: Rendered | null = null;
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const releases = new Set<() => void>();
const deferred = () => { let release = () => {}; const promise = new Promise<void>(resolve => { release = resolve; }); releases.add(release); return { promise, release }; };

beforeEach(() => {
  Object.assign(port, { grant: false, phase: 'ready', chapter: 'chapter-a', token: 'fixture-a', used: false, serial: 0, topicShown: false, qaRows: false, refuseSave: false, canChange: true, asks: [], waits: [], wait: null, readWait: null });
  port.readError = null;
  port.saveFault = null;
  port.language = 'en';
  port.leadershipRead.mockReset(); port.leadershipClaim.mockReset(); port.leadershipWithdraw.mockReset();
  port.rpc.mockImplementation(async (name, args = {}) => {

    return { data: [], error: null };
  });
});
afterEach(async () => { await act(async () => { for (const release of releases) release(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

it.each([
  ['case', 'Tema de este asunto en mis listas', 'Mostrar el tema de este asunto en mis propias listas de asuntos', 'Solo cambian tus propias listas.'],
  ['chapter', 'Mostrar los temas de los asuntos en las listas y búsquedas de esta campaña', 'Mostrar los temas de los asuntos en las listas y búsquedas de esta campaña', 'Desactivado por defecto:'],
])('shows Spanish topic controls and privacy guidance for %s', async (surface, title, label, note) => {
  port.language = 'es';
  const element = surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
  view = await render(element); await settle();
  expect(view.container.textContent).toContain(title);
  expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
  expect(view.container.textContent).toContain(note);
  expect(view.container.textContent).toContain('Los asuntos restringidos y los de identidad privada siguen neutros.');
});

it.each<'case' | 'chapter'>(['case', 'chapter'])('offers a retry when the %s topic setting fails, while keeping a denied switch hidden', async (surface) => {
  const element = surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
  port.readError = {};
  view = await render(element); await settle();
  expect(view.container.textContent).toContain('The issue topic setting could not be loaded.');
  expect(view.container.querySelector('[role="switch"]')).toBeNull();
  port.readError = { code: '42501' };
  await press(getExposed(view.container, 'Try again')); await settle();
  expect(view.container.textContent).toBe('');
});

it.each<['case' | 'chapter', 'en' | 'es', 'ios' | 'android', string]>([
  ['case', 'en', 'ios', 'We couldn’t confirm the change. Reopen this screen to check your setting.'],
  ['chapter', 'es', 'android', 'No pudimos confirmar el cambio. Vuelve a abrir esta pantalla para comprobar tu configuración.'],
])('does not claim a committed %s topic choice failed after a lost reply (%s)', async (surface, language, platform, message) => {
  setPlatform(platform);
  port.language = language;
  port.saveFault = new Error('Failed to fetch');
  const element = surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
  const label = surface === 'case' ? "Show this issue’s topic in my own issue lists"
    : 'Mostrar los temas de los asuntos en las listas y búsquedas de esta campaña';
  view = await render(element); await settle();
  await press(getExposed(view.container, label)); await settle();

  expect(port.topicShown).toBe(true);
  // The shared Notice queues its words for VoiceOver and TalkBack (#10918).
  expect(view.container.textContent).toContain(message);
  expect(vi.mocked(queueAccessibilityAnnouncement)).toHaveBeenCalledWith(message, expect.any(String), expect.any(Function));
  expect(view.container.textContent).not.toContain('Your saved choice has not changed.');

  await view.unmount();
  view = await render(element); await settle();
  expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('true');
});

it('announces that My Union leadership could not be loaded and can retry to a genuinely unavailable claim', async () => {
  port.leadershipRead.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null);
  view = await render(h(ChapterLeadershipCard)); await settle();
  expect(view.container.textContent).toContain('Campaign leadership could not be loaded.');
  await press(getExposed(view.container, 'Try again')); await settle();
  expect(view.container.textContent).toBe('');
  expect(port.leadershipRead).toHaveBeenCalledTimes(2);
});

it('shows the leadership offer and confirmation in Spanish without changing the campaign name', async () => {
  port.language = 'es';
  port.leadershipRead.mockResolvedValue({
    available: true, eligible: true, reason: 'eligible', chapterId: 'chapter-a',
    chapterName: 'Quillmere', inactivityMonths: 6, coolingOffHours: 72, mfaAssured: true, claim: null,
  });
  view = await render(h(ChapterLeadershipCard)); await settle();
  expect(view.container.textContent).toContain('El liderazgo de la campaña está disponible');
  expect(view.container.textContent).toContain('6 meses');
  await press(getExposed(view.container, 'Solicitar el cargo de administrador de la campaña'));
  expect(view.container.textContent).toContain('Quillmere');
  expect(view.container.textContent).toContain('72 horas');
  getExposed(view.container, 'Confirmar solicitud');
  await press(getExposed(view.container, 'Cancelar'));
  getExposed(view.container, 'Solicitar el cargo de administrador de la campaña');
});

// #17272: a claim or a withdrawal without an answer may be stored all the same.
describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'android']])('campaign leadership without an answer (%s, %s)', (language, platform) => {
  const say = {
    en: { offer: 'Claim campaign admin', confirm: 'Confirm claim', withdraw: 'Withdraw claim', refresh: 'Refresh', again: 'Try again', pending: 'Your campaign leadership claim is pending', open: 'Campaign leadership is available',
      claimUnread: 'We could not confirm whether your claim was made. Refresh to check before you try again.', claimNot: 'No answer came. This was read again and shows no claim from you. You can try again.',
      withdrawUnread: 'We could not confirm whether your claim was withdrawn. Refresh to check before you try again.', withdrawNot: 'No answer came. This was read again and your claim is still pending. You can try again.',
      claimFailed: 'The claim could not be made.', someone: 'Someone already has a claim open for this campaign.', withdrawFailed: 'The claim could not be withdrawn. Try again.', gone: 'This claim is no longer open, so there was nothing to withdraw.' },
    es: { offer: 'Solicitar el cargo de administrador de la campaña', confirm: 'Confirmar solicitud', withdraw: 'Retirar solicitud', refresh: 'Actualizar', again: 'Reintentar', pending: 'Tu solicitud de liderazgo de la campaña está pendiente', open: 'El liderazgo de la campaña está disponible',
      claimUnread: 'No pudimos confirmar si se presentó tu solicitud. Actualiza para comprobarlo antes de volver a intentarlo.', claimNot: 'No hubo respuesta. Se volvió a consultar y no aparece ninguna solicitud tuya. Puedes volver a intentarlo.',
      withdrawUnread: 'No pudimos confirmar si se retiró tu solicitud. Actualiza para comprobarlo antes de volver a intentarlo.', withdrawNot: 'No hubo respuesta. Se volvió a consultar y tu solicitud sigue pendiente. Puedes volver a intentarlo.',
      claimFailed: 'No se pudo presentar la solicitud.', someone: 'Ya hay una solicitud abierta para esta campaña.', withdrawFailed: 'No se pudo retirar la solicitud. Inténtalo de nuevo.', gone: 'Esta solicitud ya no está abierta, así que no había nada que retirar.' },
  }[language];
  const offer: LeadershipRecovery = { available: true, eligible: true, reason: 'eligible', chapterId: 'chapter-a', chapterName: 'Quillmere', inactivityMonths: 6, coolingOffHours: 72, mfaAssured: true, claim: null };
  const pending: LeadershipRecovery = { ...offer, eligible: false, reason: 'claim_pending', claim: { id: 'claim-1', status: 'pending', effectiveAt: '2027-01-04T12:00:00Z', decisionNote: null } };
  const offline = () => ({ code: '', message: 'TypeError: Network request failed' });
  const shown = () => view!.container.textContent ?? '';
  let stored = offer; let unread = false;
  const open = async (from: LeadershipRecovery) => {
    setPlatform(platform); port.language = language; stored = from; unread = false;
    port.leadershipRead.mockImplementation(async () => { if (unread) throw offline(); return stored; });
    view = await render(h(ChapterLeadershipCard)); await settle();
  };
  const tap = async (label: string) => { await press(getExposed(view!.container, label)); await settle(); };
  const claim = async () => { await tap(say.offer); await tap(say.confirm); };

  it('shows the claim that had arrived', async () => {
    await open(offer);
    port.leadershipClaim.mockImplementation(async () => { stored = pending; throw offline(); });
    await claim();
    expect(shown()).toContain(say.pending);
    expect(shown()).not.toContain(say.claimFailed);
    expect(shown()).not.toContain(say.claimUnread);
  });

  it('says that no claim is there, and takes the next one', async () => {
    await open(offer);
    port.leadershipClaim.mockRejectedValueOnce(offline()).mockImplementation(async () => { stored = pending; });
    await claim();
    expect(shown()).toContain(say.claimNot);
    await claim();
    expect(shown()).toContain(say.pending);
    expect(shown()).not.toContain(say.claimNot);
  });

  it('shows the own claim when it arrived late and the next press is refused because of it', async () => {
    await open(offer);
    port.leadershipClaim.mockRejectedValueOnce(offline()).mockImplementation(async () => { stored = pending; throw { code: '22023', message: 'leadership claim unavailable: claim_pending' }; });
    await claim();
    await claim();
    expect(shown()).toContain(say.pending);
    expect(shown()).not.toContain(say.someone);
  });

  it('holds both buttons while a claim is not confirmed, until Refresh has read it', async () => {
    await open(offer);
    port.leadershipClaim.mockImplementation(async () => { stored = pending; unread = true; throw offline(); });
    await claim();
    expect(shown()).toContain(say.claimUnread);
    expect(getExposed(view!.container, say.offer).getAttribute('aria-disabled')).toBe('true');
    unread = false;
    expect(exposedNames(view!.container)).not.toContain(say.again);
    await tap(say.refresh);
    expect(shown()).toContain(say.pending);
    expect(shown()).not.toContain(say.claimUnread);
  });

  it('still says that the page could not be read when nothing is known any more', async () => {
    await open(offer);
    port.leadershipClaim.mockImplementation(async () => { unread = true; throw offline(); });
    await claim();
    expect(shown()).toContain(say.claimUnread);
    // A session check ends: what was read is cleared, and the next read fails, too.
    for (const phase of ['checking', 'ready']) { port.phase = phase; await view!.rerender(h(ChapterLeadershipCard)); await settle(); }
    expect(exposedNames(view!.container)).toContain(say.again);
  });

  it('says nothing about a missing claim once the one that arrived was decided', async () => {
    await open(offer);
    port.leadershipClaim.mockImplementation(async () => { stored = pending; throw offline(); });
    await claim();
    stored = { ...pending, reason: 'recently_rejected', claim: { ...pending.claim!, status: 'rejected' } };
    // Away and back: the page reads again.
    for (const focused of [false, true]) { port.focused = focused; await view!.rerender(h(ChapterLeadershipCard)); await settle(); }
    expect(shown()).not.toContain(say.pending);
    expect(shown()).not.toContain(say.claimNot);
  });

  it('names somebody else’s claim when that is why the own one is not there', async () => {
    await open(offer);
    port.leadershipClaim.mockImplementation(async () => { stored = { ...offer, eligible: false, reason: 'claim_pending' }; throw offline(); });
    await claim();
    expect(shown()).toBe(say.someone);
  });

  it.each<['stored' | 'not stored' | 'unread']>([['stored'], ['not stored'], ['unread']])('never calls a withdrawal without an answer a claim that failed (%s)', async (fate) => {
    await open(pending);
    port.leadershipWithdraw.mockImplementation(async () => { if (fate === 'stored') stored = offer; unread = fate === 'unread'; throw offline(); });
    await tap(say.withdraw);
    expect(shown()).not.toContain(say.claimFailed);
    expect(shown()).toContain({ 'stored': say.open, 'not stored': say.withdrawNot, 'unread': say.withdrawUnread }[fate]);
  });

  it('keeps the words of a refused claim and gives a refused withdrawal its own', async () => {
    await open(offer);
    port.leadershipClaim.mockRejectedValue({ code: '22023', message: 'leadership claim unavailable: claim_pending' });
    await claim();
    expect(shown()).toContain(say.someone);
    await view!.unmount();
    await open(pending);
    port.leadershipWithdraw.mockRejectedValueOnce({ code: '42501', message: 'authentication required' });
    await tap(say.withdraw);
    expect(shown()).toContain(say.withdrawFailed);
    port.leadershipWithdraw.mockImplementationOnce(async () => { stored = offer; throw { code: 'P0002', message: 'claim not found' }; });
    await tap(say.withdraw);
    expect(shown()).toContain(say.gone);
    expect(shown()).toContain(say.open);
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('retained business controls on %s', platform => {
  it.each<['case' | 'chapter', 'refusal' | 'value']>([['case','refusal'],['chapter','refusal'],['case','value'],['chapter','value']])('drops a late post-save %s read after a newer grant %s', async (surface, newer) => {
    setPlatform(platform);
    const reading = deferred();
    const element = () => surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
    const label = surface === 'case' ? "Show this issue’s topic in my own issue lists" : "Show issue topics in this campaign’s issue lists and search results";
    view = await render(element()); await settle();
    port.readWait = reading.promise;
    await press(getExposed(view.container, label)); await settle();
    // The post-save read has already captured true and permission granted.
    // A newer authoritative read now answers false or withdraws permission.
    port.readWait = null; port.topicShown = false; port.canChange = newer !== 'refusal'; port.grant = true;
    await view.rerender(element()); await settle();
    if (newer === 'refusal') expect(view.container.textContent).not.toContain(label);
    else expect(getExposed(view.container, new RegExp(`^${label}(?:, saving)?$`)).getAttribute('aria-checked')).toBe('false');
    await act(async () => reading.release()); await settle();
    if (newer === 'refusal') expect(view.container.textContent).not.toContain(label);
    else expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
  });
  it.each<['case' | 'chapter', 'checking' | 'grant']>([['case','checking'],['chapter','checking'],['case','grant'],['chapter','grant']])('keeps an accepted %s topic choice through %s', async (surface, transition) => {
    setPlatform(platform); const write = deferred(); port.wait = write.promise;
    const element = () => surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
    const label = surface === 'case' ? "Show this issue’s topic in my own issue lists" : "Show issue topics in this campaign’s issue lists and search results";
    view = await render(element()); await settle(); await press(getExposed(view.container, label)); await settle();
    if (transition === 'grant') port.grant = true; else port.phase = 'booting';
    await view.rerender(element()); await settle();
    port.phase = 'ready'; await view.rerender(element()); await settle();
    await act(async () => write.release()); await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('true');
  });

  it.each<'case' | 'chapter'>(['case', 'chapter'])('does not let a pre-save grant reload replace an accepted %s topic choice', async (surface: 'case' | 'chapter') => {
    setPlatform(platform);
    const write = deferred(); port.wait = write.promise;
    const reading = deferred();
    const element = () => surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
    const label = surface === 'case' ? "Show this issue’s topic in my own issue lists" : "Show issue topics in this campaign’s issue lists and search results";
    view = await render(element()); await settle();
    await press(getExposed(view.container, label)); await settle();
    // This read snapshots false before the server accepts the saved true.
    port.readWait = reading.promise; port.grant = true;
    await view.rerender(element()); await settle();
    await act(async () => write.release()); await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('true');
    await act(async () => reading.release()); await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('true');
    expect(getExposed(view.container, label).getAttribute('aria-disabled')).not.toBe('true');
    expect(view.container.textContent).toContain('Your choice was saved, but the current setting could not be reloaded.');
  });

  it.each<'case' | 'chapter'>(['case', 'chapter'])('an old %s save does not invalidate the next subject load', async (surface: 'case' | 'chapter') => {
    setPlatform(platform);
    const write = deferred(); port.wait = write.promise;
    const reading = deferred(); let subject = 'subject-a';
    const element = () => surface === 'case' ? h(CaseRowTopicCard, { caseID: subject }) : h(ChapterCaseRowTopicCard, { chapterID: subject });
    const label = surface === 'case' ? "Show this issue’s topic in my own issue lists" : "Show issue topics in this campaign’s issue lists and search results";
    view = await render(element()); await settle();
    await press(getExposed(view.container, label)); await settle();
    port.readWait = reading.promise; subject = 'subject-b';
    await view.rerender(element()); await settle();
    await act(async () => write.release()); await settle();
    await act(async () => reading.release()); await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
  });

  it.each<'case' | 'chapter'>(['case', 'chapter'])('a refused %s save leaves the grant reload usable', async (surface: 'case' | 'chapter') => {
    setPlatform(platform);
    const write = deferred(); port.wait = write.promise; port.refuseSave = true;
    const reading = deferred();
    const element = () => surface === 'case' ? h(CaseRowTopicCard, { caseID: 'case-a' }) : h(ChapterCaseRowTopicCard, { chapterID: 'chapter-a' });
    const label = surface === 'case' ? "Show this issue’s topic in my own issue lists" : "Show issue topics in this campaign’s issue lists and search results";
    view = await render(element()); await settle();
    await press(getExposed(view.container, label)); await settle();
    port.readWait = reading.promise; port.grant = true;
    await view.rerender(element()); await settle();
    await act(async () => write.release()); await settle();
    await act(async () => reading.release()); await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
    expect(view.container.textContent).toContain('This session isn’t allowed to change this setting. The change wasn’t saved.');
  });

});
