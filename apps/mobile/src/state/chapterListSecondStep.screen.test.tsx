// @vitest-environment jsdom
// #17411: without the second sign-in step the database answers the chapter list with no rows and no error, the same
// words as for a person without a chapter. Run on the real AppProvider, the real chapter list, the real reading of it,
// the real draft holder and the real notice; only the server and the phone's own parts are stand-ins.
import { ui } from '../testing/lifecycleMocks';
import * as harness from '../testing/lifecycleServer';
import '../testing/lifecycleMocks';
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SupabaseModule from '../services/supabase';
import type * as SupabaseJs from '@supabase/supabase-js';
import { nativeCatalogLabel, nativeUiText } from '../lib/nativeUiCopy';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const SID = '6f1a2b3c-0000-4000-8000-0000000000a1';
const TEXT = 'Words the worker has not sent';
const CHAPTER = 'Tamarack North';
const lost: harness.Reply = { error: { code: '', message: 'Network request failed' } };

// The server. `lapsed`: this session lacks its second step. `gone`: no chapter any more.
const there = { staffRefused: false, ruleKnown: false, steward: false, roleGone: false, lapsed: false, gone: false, listFails: false, checkFails: false, enrolled: false, lists: 0, lapsedLists: 0 };
const row = { chapterId: 'chapter-a', organizationId: 'org-admin', name: CHAPTER, region: null, selected: true, pinned: false, lastSelectedAt: null, joinedAt: '2026-09-03T12:00:00.000Z', roles: [], organizationRoles: [], chapterRoles: [] };
// As the database does: no error and no row, in both cases.
const list = (): harness.Reply => {
  there.lists += 1;
  if (there.listFails) return lost;
  return { data: there.lapsed || there.gone || there.lists <= there.lapsedLists ? [] : [row] };
};
// As the database does: refused exactly while the second step is missing.
const check = (): harness.Reply => (there.checkFails ? lost
  : there.lapsed ? { error: { code: '42501', message: 'authentication required' } } : { data: { restricted: false, pinSession: false } });

vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const real: typeof SupabaseJs = await importOriginal();
  const server = await import('../testing/lifecycleServer');
  return { ...real, createClient: () => server.client };
});
vi.doMock('../services/supabase', async (importOriginal) => {
  const real: typeof SupabaseModule = await importOriginal();
  return {
    ...real,
    // What Auth and the organization's rule say by themselves (a renewed token, a new sign-in).
    sessionNeedsMfa: async () => there.ruleKnown && there.lapsed,
    readPersistedMobileSession: async () => harness.server.session,
    clearCapturedMobileSessionLocally: async () => true,
    captureSessionWriter: () => ({ rpc: harness.rpc }),
    createCapturedSessionRpcClient: () => ({ rpc: harness.rpc }),
    // The profile carries the same rule (mfa_assurance, on every table): without the second step its one row is missing,
    // and that answer is here before the chapter list has said why.
    loadDashboard: async (userID: string, _language: unknown, _reason: unknown, onQueryError?: (error: unknown) => void) => {
      // The Steward's own list: every role reads as lost without the second step (public.member_has_role).
      await Promise.resolve();
      if (there.steward && (there.lapsed || there.roleGone)) onQueryError?.({ code: '42501', message: 'steward role required', details: null, hint: null });
      if (there.lapsed) throw Object.assign(new Error('Cannot coerce the result to a single JSON object'), { code: 'PGRST116', status: 406 });
      return harness.member(userID);
    },
    // Refused, not empty (get_my_mobile_staff_scope), and here before the chapter list has said why.
    loadMobileStaffScope: async (onAvailable?: (available: boolean) => void) => {
      if (there.lapsed || there.staffRefused) throw { code: '42501', message: 'authenticated session required', details: null, hint: null, status: 403 };
      onAvailable?.(true); return { ...harness.staffScope };
    },
    loadMobileDuesContext: async () => null,
    loadConversationSummaries: async () => [],
    // The code: the same login, with a new token.
    verifyMfaCode: async (_code: string, _session: unknown, onAdopt?: (next: unknown) => void) => {
      there.lapsed = false;
      const next = harness.sessionFor(PERSON, SID, 'password');
      harness.server.session = next;
      onAdopt?.(next);
      return next;
    },
  };
});
vi.doMock('../lib/useNativeUi', () => ({ useNativeUi: () => ({
  t: nativeUiText(ui.language), catalogLabel: (text: string) => nativeCatalogLabel(ui.language, text), language: ui.language, locale: ui.language === 'es' ? 'es-US' : 'en-US',
}) }));
vi.mock('react-native-gesture-handler', async () => {
  const { View } = await import('../testing/reactNativeStandIn');
  const pan = { runOnJS: () => pan, activeOffsetY: () => pan, failOffsetX: () => pan, onUpdate: () => pan, onEnd: () => pan };
  return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children?: unknown }) => children, GestureHandlerRootView: View };
});
vi.doMock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.doMock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 60, bottom: 34, left: 0, right: 0 }) }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../components/SwipeDownKeyboardDismiss', () => ({ SwipeDownKeyboardDismiss: ({ children }: { children: unknown }) => children }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));

const { AppProvider, useApp } = await import('./AppProvider');
const { SecondStepOffer } = await import('../features/SecondStepOffer');
const { PageNotice } = await import('../components/pageNotice');
const { ChapterRail } = await import('../components/ChapterRail');
const { useStepUpText } = await import('../lib/stepUpText');
const holder = await import('../lib/resumeDraftHolder');

let app: ReturnType<typeof useApp>;
let openList: (open: boolean) => void = () => undefined;
function Form() {
  const [text, setText] = useState('');
  useStepUpText<string>('test:page', () => text || null, setText);
  return h('input', { 'aria-label': 'Page text', value: text, onChange: (event: { target: { value: string } }) => setText(event.target.value) });
}
// A page of the chapter: it goes, as every such page does, when the workspace goes or the code is asked for.
function Page() {
  app = useApp();
  const [open, setOpen] = useState(false);
  openList = setOpen;
  if (app.mode !== 'authenticated' || !app.dashboard) return null;
  return h(PageNotice, null, h(Form), h(ChapterRail, { open, onClose: () => setOpen(false) }));
}
let screen: Rendered | undefined;
const settle = async (rounds = 30) => { await act(async () => { for (let i = 0; i < rounds; i += 1) await new Promise((done) => setTimeout(done, 0)); }); };
const words = () => screen?.container.textContent ?? '';
const chapter = () => app.chapterMemberships.find((entry) => entry.selected)?.name;
const openTheList = async () => { await act(async () => { openList(true); }); await settle(); };
const pageText = () => screen!.container.querySelector<HTMLInputElement>('[aria-label="Page text"]')?.value;
const NEEDED = 'Nothing new can load until you complete two-step verification. What you see may be out of date.';
const COMPLETE = 'Complete two-step verification';
const UNREAD = 'Your campaign list could not be read again. What you see may be out of date.';
const NO_CHAPTER = 'No active campaign membership';
async function leaveAndReturn() { await act(async () => { harness.setAppState('background'); }); await settle(5); await act(async () => { harness.setAppState('active'); }); await settle(); }
async function typeTheCode() { await act(async () => { await app.verifyMfa('123456'); }); await settle(); }

beforeEach(() => {
  harness.reset(PERSON, SID, 'password');
  Object.assign(harness.staffScope, { chapterRoles: [], staffAuthorized: false });
  Object.assign(there, { staffRefused: false, ruleKnown: false, steward: false, roleGone: false, lapsed: false, gone: false, listFails: false, checkFails: false, enrolled: false, lists: 0, lapsedLists: 0 });
  harness.server.restriction = [check];
  harness.server.handlers.get_my_chapter_memberships = list;
  vi.spyOn(harness.client.auth.mfa, 'getAuthenticatorAssuranceLevel').mockImplementation(async () => ({ data: { currentLevel: 'aal1', nextLevel: there.enrolled ? 'aal2' : 'aal1' }, error: null }));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  holder.syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  ui.language = 'en';
});
afterEach(async () => { await screen?.unmount(); screen = undefined; harness.appState.listeners.clear(); setPlatform('ios'); vi.restoreAllMocks(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the campaign list on %s', (platform) => {
  // Opens the app in the chapter with words typed in a kept draft and in a form of the page.
  async function open() {
    setPlatform(platform);
    screen = await render(h(AppProvider, null, h(SecondStepOffer, null, h(Page))));
    await settle();
    expect(chapter()).toBe(CHAPTER);
    const key = holder.resumeDraftKey(app, 'notice', 'chapter-notices');
    const draft = holder.writeResumeDraft(key, { title: 'Meeting', body: TEXT, locale: 'en', audienceValue: 'chapter', warning: null, attempt: null })!;
    await type(screen.container.querySelector('[aria-label="Page text"]')!, TEXT);
    return { kept: () => holder.resumeDraftIsCurrent(draft), readable: () => holder.readResumeDraft(key)?.value.body };
  }

  it('keeps the campaign when two-step sign-in ran out, and asks for the second step', async () => {
    await open();
    there.lapsed = true;
    await openTheList();
    expect(chapter()).toBe(CHAPTER);
    expect(app.dashboard).not.toBeNull();
    expect(words()).not.toContain(NO_CHAPTER);
    expect(words()).toContain(NEEDED);
    expect(words()).not.toContain(UNREAD);
  });

  it('keeps the words typed in the campaign when two-step sign-in ran out', async () => {
    const draft = await open();
    there.lapsed = true;
    await openTheList();
    expect(draft.kept()).toBe(true);
    expect(pageText()).toBe(TEXT);
  });

  it.each([false, true])('has the campaign and the words back after the code (a code app on this account: %s)', async (enrolled) => {
    const draft = await open();
    there.lapsed = true; there.enrolled = enrolled;
    await openTheList();
    await press(getExposed(screen!.container, COMPLETE));
    await settle();
    expect(app).toMatchObject({ mode: 'mfaRequired', assuranceUnavailable: false });
    expect(draft.kept()).toBe(true);
    // The code is in another app: the phone checks the session again on return.
    await leaveAndReturn();
    expect(app).toMatchObject({ mode: 'mfaRequired', assuranceUnavailable: false });
    expect(draft.kept()).toBe(true);
    there.enrolled = false;
    await typeTheCode();
    expect(chapter()).toBe(CHAPTER);
    expect(draft.readable()).toBe(TEXT);
    expect(pageText()).toBe(TEXT);
    expect(app.secondStepNeeded).toBe(false);
    expect(words()).not.toContain(NEEDED);
  });

  it('leaves a campaign the person lost, with its words, and asks for no code', async () => {
    const draft = await open();
    there.gone = true;
    await openTheList();
    expect(chapter()).toBeUndefined();
    expect(app.chapterMemberships).toEqual([]);
    expect(draft.kept()).toBe(false);
    expect(draft.readable()).toBeUndefined();
    expect(words()).not.toContain(CHAPTER);
    expect(words()).not.toContain(NEEDED);
  });

  it('leaves a campaign the person lost meanwhile as soon as the code is accepted', async () => {
    const draft = await open();
    there.lapsed = true;
    await openTheList();
    await press(getExposed(screen!.container, COMPLETE));
    await settle();
    there.gone = true;
    await typeTheCode();
    expect(app.mode).toBe('authenticated');
    expect(chapter()).toBeUndefined();
    expect(draft.kept()).toBe(false);
    expect(draft.readable()).toBeUndefined();
  });

  it('drops the words when the person signs out instead of typing the code', async () => {
    const draft = await open();
    there.lapsed = true;
    await openTheList();
    await press(getExposed(screen!.container, COMPLETE));
    await settle();
    expect(draft.kept()).toBe(true);
    await act(async () => { harness.emitAuth('SIGNED_OUT', null); });
    await settle();
    expect(app.mode).toBe('signedOut');
    expect(draft.kept()).toBe(false);
  });

  it.each(['the list', 'the check of an empty list'])('keeps the campaign when %s cannot be read, says so, and reads it on Try again', async (what) => {
    const draft = await open();
    if (what === 'the list') there.listFails = true;
    else { there.gone = true; there.checkFails = true; }
    await openTheList();
    expect(chapter()).toBe(CHAPTER);
    expect(draft.kept()).toBe(true);
    expect(words()).toContain(UNREAD);
    expect(words()).not.toContain(NEEDED);
    Object.assign(there, { listFails: false, checkFails: false, gone: false });
    await press(getExposed(screen!.container, 'Try again'));
    await settle();
    expect(words()).not.toContain(UNREAD);
    expect(chapter()).toBe(CHAPTER);
    expect(draft.readable()).toBe(TEXT);
  });

  it('keeps them when the whole workspace is read again, too, and blames no connection', async () => {
    const draft = await open();
    there.lapsed = true;
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(chapter()).toBe(CHAPTER);
    expect(app.dashboard).not.toBeNull();
    expect(app.error).toBeNull();
    expect(draft.kept()).toBe(true);
    expect(words()).toContain(NEEDED);
  });

  it('asks for the code when the app comes back, and not for another try that cannot help', async () => {
    const draft = await open();
    there.lapsed = true;
    await leaveAndReturn();
    expect(app).toMatchObject({ mode: 'mfaRequired', assuranceUnavailable: false });
    expect(draft.kept()).toBe(true);
    await typeTheCode();
    expect(chapter()).toBe(CHAPTER);
    expect(draft.readable()).toBe(TEXT);
  });

  it.each([[true, 'two-step sign-in ran out', true], [false, 'the role is gone', false]])('keeps what a committee member typed: %s, because %s', async (lapsed, _why, kept) => {
    const draft = await open();
    Object.assign(there, { steward: true, lapsed, roleGone: !lapsed });
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(draft.kept()).toBe(kept);
    expect(app.secondStepNeeded).toBe(lapsed);
  });

  it('keeps them when the staff roles are refused and the campaign list gives no answer, and drops them once the list has answered', async () => {
    const draft = await open();
    Object.assign(there, { steward: true, lapsed: true, listFails: true });
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(draft.kept()).toBe(true);
    expect(draft.readable()).toBeUndefined();
    // With the second step in place, the same refusal is a real one.
    Object.assign(there, { steward: false, lapsed: false, listFails: false, staffRefused: true });
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(draft.kept()).toBe(false);
  });

  it.each(['a renewed sign-in', 'the return to the app'])('keeps them when %s finds the missing step before any list was read', async (finder) => {
    const draft = await open();
    Object.assign(there, { lapsed: true, ruleKnown: true, enrolled: true });
    if (finder === 'the return to the app') await leaveAndReturn();
    else { await act(async () => { harness.emitAuth('TOKEN_REFRESHED', harness.sessionFor(PERSON, SID, 'password')); }); await settle(); }
    expect(app).toMatchObject({ mode: 'mfaRequired', assuranceUnavailable: false });
    expect(draft.kept()).toBe(true);
    expect(draft.readable()).toBeUndefined();
    there.enrolled = false;
    await typeTheCode();
    expect(draft.readable()).toBe(TEXT);
  });

  it('drops them when another sign-in of the same person is asked for the code', async () => {
    const draft = await open();
    Object.assign(there, { lapsed: true, ruleKnown: true });
    const other = '6f1a2b3c-0000-4000-8000-0000000000c3';
    harness.server.sessionID = other;
    await act(async () => { harness.emitAuth('SIGNED_IN', harness.sessionFor(PERSON, other, 'password')); });
    await settle();
    expect(app.mode).toBe('mfaRequired');
    expect(draft.kept()).toBe(false);
  });

  it('never shows the words of a role again that was taken away while the list gave no answer', async () => {
    Object.assign(harness.staffScope, { chapterRoles: ['steward'], staffAuthorized: true });
    const draft = await open();
    expect(app.authorizedRoles).toEqual(['steward']);
    expect(draft.readable()).toBe(TEXT);
    Object.assign(there, { staffRefused: true, listFails: true });
    for (let time = 0; time < 2; time += 1) {
      await act(async () => { await app.refresh('user-refresh'); });
      await settle();
      expect(draft.kept()).toBe(true);
      expect(draft.readable()).toBeUndefined();
    }
    // Everything can be read again, and the role is gone.
    Object.assign(there, { staffRefused: false, listFails: false });
    Object.assign(harness.staffScope, { chapterRoles: [], staffAuthorized: false });
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(app).toMatchObject({ mode: 'authenticated', authorizedRoles: [] });
    expect(draft.kept()).toBe(false);
    expect(draft.readable()).toBeUndefined();
  });

  it.each(['the same person in a new sign-in', 'another person'])('shows nothing of them, nor of the campaign, at the code screen and after it to %s', async (who) => {
    const draft = await open();
    Object.assign(there, { lapsed: true, ruleKnown: true, enrolled: true });
    await act(async () => { harness.emitAuth('TOKEN_REFRESHED', harness.sessionFor(PERSON, SID, 'password')); });
    await settle();
    expect(app).toMatchObject({ mode: 'mfaRequired', dashboard: null, chapterMemberships: [] });
    expect(draft.kept()).toBe(true);
    for (const word of [TEXT, CHAPTER]) expect(words()).not.toContain(word);
    Object.assign(there, { lapsed: false, ruleKnown: false, enrolled: false });
    const login = '6f1a2b3c-0000-4000-8000-0000000000c3';
    harness.server.sessionID = login;
    await act(async () => { harness.emitAuth('SIGNED_IN', harness.sessionFor(who === 'another person' ? 'member-other' : PERSON, login, 'password')); });
    await settle();
    expect(app.mode).toBe('authenticated');
    expect(draft.readable()).toBeUndefined();
    expect(draft.kept()).toBe(false);
  });

  it('still fails as before when the profile has no row for another reason', async () => {
    const draft = await open();
    vi.spyOn(harness, 'member').mockImplementation(() => { throw Object.assign(new Error('no rows'), { code: 'PGRST116' }); });
    await act(async () => { await app.refresh('user-refresh'); });
    await settle();
    expect(app.error).not.toBeNull();
    expect(app.secondStepNeeded).toBe(false);
    expect(chapter()).toBe(CHAPTER);
    expect(draft.kept()).toBe(true);
  });

  it('asks for the code when a new sign-in finds the second step missing', async () => {
    there.lapsed = true;
    setPlatform(platform);
    screen = await render(h(AppProvider, null, h(Page)));
    await settle();
    await act(async () => { harness.emitAuth('SIGNED_IN', harness.sessionFor(PERSON, SID, 'password')); });
    await settle();
    expect(app).toMatchObject({ mode: 'mfaRequired', assuranceUnavailable: false });
    expect(app.chapterMemberships).toEqual([]);
  });

  it('takes no lost campaign from an answer that a code accepted meanwhile has overtaken', async () => {
    const draft = await open();
    there.lapsedLists = there.lists + 1;
    await openTheList();
    expect(chapter()).toBe(CHAPTER);
    expect(draft.readable()).toBe(TEXT);
    expect(words()).not.toContain(NEEDED);
  });

  it('says both in Spanish', async () => {
    await open();
    ui.language = 'es';
    there.listFails = true;
    await openTheList();
    expect(words()).toContain('No se pudo volver a leer tu lista de campañas. Lo que ves puede no estar actualizado.');
    there.listFails = false; there.lapsed = true;
    await press(getExposed(screen!.container, nativeUiText('es')('Try again')));
    await settle();
    expect(words()).toContain('No se puede cargar nada nuevo hasta que completes la verificación en dos pasos. Lo que ves puede no estar actualizado.');
    expect(getExposed(screen!.container, 'Completa la verificación en dos pasos')).toBeDefined();
  });
});
