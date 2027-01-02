// @vitest-environment jsdom
import { act, createElement as h, useEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Alert, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts, syncedApp } from '../testing/retainedDraftHarness';
import { beginResumeDraftChapterSwitch, captureResumeDraftChapterSwitches } from '../lib/resumeDraftHolder';
import { nativeUiText } from '../lib/nativeUiCopy';
import { clearOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { endSentFiling, forgetSentFilings, readSentFilings, trackSentFiling } from '../lib/memberCaseFilingDraft';
import { MemberCaseFiling } from './MemberCaseFiling';
import { memberCaseAudience, memberCaseAudienceSummary, memberCaseFilingCopy, memberCaseReaders } from './memberCaseFilingCopy';
import type { MemberCaseFilingClient } from '../services/memberCaseFiling';

type ReaderReply = { data: unknown; error: unknown };
const reader = vi.hoisted(() => ({
  focused: true,
  rpc: vi.fn<(name: string, args?: { p_case_id: string | null }) => Promise<ReaderReply>>(),
}));

const { rpc, refresh, navigate, caseClient, readCatalog, from, zones, guide } = vi.hoisted(() => ({
  zones: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(), guide: vi.fn(),
  rpc: vi.fn<MemberCaseFilingClient['rpc']>(), refresh: vi.fn<() => Promise<boolean>>(), navigate: vi.fn(), caseClient: vi.fn<() => Promise<MemberCaseFilingClient>>(),
  readCatalog: vi.fn(), from: vi.fn(),
}));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ from, rpc: reader.rpc }), createCapturedSessionRpcClient: () => ({ rpc: zones }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => reader.focused, router: { push: guide } }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, children, page, onClose, onClosed }: { open: boolean; children: ReactNode; page?: string | number; onClose: () => void; onClosed?: () => void }) => {
    const was = useRef(open);
    useEffect(() => { if (was.current && !open) onClosed?.(); was.current = open; });
    return open ? h('div', { role: 'dialog', 'data-page': String(page) }, h('button', { 'aria-label': 'Close', onClick: onClose }), children) : null;
  },
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('expo-crypto', () => { let count = 0; return { randomUUID: () => `attempt-${count += 1}` }; });
vi.mock('../state/AppProvider', () => ({ useApp: () => syncedApp({
  ...app, notificationHistoryScope: JSON.stringify([app.sessionID, app.session.user.id, app.organizationID, app.dashboard.member.chapterID]),
}) }));

type AnnouncementModule = typeof import('../lib/announce');
const announce = vi.hoisted(() => vi.fn<(message: string) => void>());
vi.mock('../lib/announce', async (original) => ({
  ...await original<AnnouncementModule>(), useAccessibilityAnnouncementQueue: () => announce,
}));
const caseId = '40404040-4444-4444-8444-404040404040';
const session = (user = 'member-a', session_id = '11111111-1111-4111-8111-111111111111', iat = 1) => ({
  access_token: `jwt.${Buffer.from(JSON.stringify({ session_id, iat })).toString('base64url')}.signature`, user: { id: user },
});
type Fixture = ReturnType<typeof fixture>;
function fixture(chapter = 'chapter-a', organization = 'org-a', user = 'member-a') {
  const selected = { chapterID: chapter, organizationID: organization, selected: true };
  return {
    mode: 'authenticated',
    session: session(user),
    sessionID: '11111111-1111-4111-8111-111111111111',
    memberLanguage: 'en' as 'en' | 'es',
    regionalFormats: null as { country: string } | null,
    organizationID: organization,
    confirmedMembershipScope: [selected],
    chapterMemberships: [selected],
    dashboard: { member: { id: user, chapterID: chapter }, cases: [] as { id: string; ownerID?: string; title: string; reference: string }[] },
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    sampleHat: null as 'member' | null,
    privacyCovered: false,
    sessionCheck: 0,
    captureAccountSessionGuard: (id: string) => () => app.session.user.id === id,
    captureAuthenticatedSessionGuard: () => {
      const login = app.sessionID;
      const check = app.sessionCheck;
      return () => login === app.sessionID && check === app.sessionCheck;
    },
  };
}
let app: Fixture;
let screen: Rendered;
const asked = vi.fn<() => void>();
const element = (requested?: boolean) => h(MemberCaseFiling, { requested, onRequested: asked, writer: { userId: app.session.user.id, client: caseClient, check: async () => 'current' as const }, onRefresh: refresh, onOpenCase: navigate });
const text = () => screen.container.textContent;
const exposed = (name: string) => getExposed(screen.container, name);
const click = async (name: string) => press(exposed(name));
const enterTitle = (value = 'Shift change') => type(exposed('Short title (required)'), value);
const startSwitch = () => beginResumeDraftChapterSwitch(app.session.user.id, app.sessionID);
const goToReview = async () => {
  await click('Open an issue');
  await enterTitle();
  await click('Continue');
  await click('Continue');
};
const rpcReply = (write: { data: unknown; status: number; error?: unknown }) => {
  rpc.mockImplementation(async (name: string) => name === 'get_my_chapter_memberships'
    ? { data: [{ selected: true, chapterId: app.dashboard.member.chapterID, organizationId: app.organizationID }], status: 200 }
    : write);
};
beforeEach(async () => {
  reader.focused = true;
  reader.rpc.mockReset().mockResolvedValue({ data: null, error: { code: 'unknown' } });
  clearHeldDrafts();
  forgetSentFilings(JSON.stringify(['member-a', '11111111-1111-4111-8111-111111111111', 'org-a', 'chapter-a']), () => true);
  clearOrganizationCaseTypes();
  app = fixture();
  from.mockReset().mockReturnValue({ select: () => ({ eq: readCatalog }) });
  readCatalog.mockReset().mockResolvedValue({ data: [
    { type_key: 'Other', label_en: 'Other', label_es: 'Otro', active: true },
    { type_key: 'Pay', label_en: 'Pay', label_es: 'Pago', active: true },
  ], error: null });
  zones.mockReset().mockResolvedValue({ data: null, error: { code: '42501' } });
  guide.mockClear();
  rpc.mockReset();
  refresh.mockReset().mockResolvedValue(true);
  navigate.mockClear();
  asked.mockClear();
  caseClient.mockReset().mockResolvedValue({ rpc });
  rpcReply({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
  screen = await render(element());
});
afterEach(async () => { await screen.unmount(); clearHeldDrafts(); });

describe('native guided issue filing', () => {
  // #16296: the receipt also has a recovery path.
  describe.each<'en' | 'es'>(['en', 'es'])('reader recovery (%s)', (language) => {
    const copy = memberCaseFilingCopy[language];
    const row = { id: caseId, ownerID: 'member-a', title: 'Shift change', reference: 'GR-2026-01234' };
    const previous = { ...row, id: 'prior', reference: 'GR-2026-00001' };
    const words = language === 'en' ? {
      nobody: 'Nobody in your campaign can open this issue yet',
      unknown: "We couldn't check who can open this issue",
      deadlines: 'deadlines still run', contact: 'a committee member in Messages', fallback: 'in person now',
    } : {
      nobody: 'Nadie en tu campaña puede abrir este asunto todavía',
      unknown: 'No pudimos comprobar quién puede abrir este asunto',
      deadlines: 'plazos de tu contrato siguen corriendo', contact: 'un miembro del comité en Mensajes', fallback: 'en persona',
    };
    const uncovered = { data: { canOpen: false, stewardMessages: true }, error: null };
    const unknown = { data: null, error: { code: 'offline' } };
    const covered = { data: { canOpen: true }, error: null };
    const reads = () => reader.rpc.mock.calls.filter(([name]) => name === 'get_my_case_reader_status').map(([, args]) => args?.p_case_id);
    const filings = () => rpc.mock.calls.filter(([name]) => name === 'open_member_case');
    const honest = () => expect(text()).not.toMatch(/will (?:review|be reviewed)|has been notified|revisar[áa]n?\b|se (?:ha )?notific[óa]|se avisó/iu);
    const warning = (state: 'nobody' | 'unknown' | 'fallback', visible = text()) => {
      honest();
      expect(visible).toContain(state === 'unknown' ? words.unknown : words.nobody);
      expect(visible).not.toContain(state === 'unknown' ? words.nobody : words.unknown);
      expect(visible).toContain(words.deadlines);
      if (state === 'unknown') expect(visible).not.toContain(words.contact);
      else expect(visible).toContain(state === 'fallback' ? words.fallback : words.contact);
    };

    async function review() {
      app = { ...app, memberLanguage: language, dashboard: { ...app.dashboard, cases: [previous] } };
      await screen.rerender(element());
      await click(copy.open);
      await type(exposed(copy.title), row.title);
      await type(exposed(copy.description), 'Fictional shift details');
      await click(copy.next);
      await click(copy.next);
      expect(text()).toContain(copy.review);
      expect(exposed(copy.submit).getAttribute('aria-disabled')).not.toBe('true');
      expect(reads()).toEqual([null]);
      honest();
    }

    async function recover() {
      rpcReply({ data: null, status: 0 });
      await review();
      await click(copy.submit);
      expect(text()).toContain(copy.uncertain);
      expect(text()).not.toContain(copy.landed);
      expect(() => exposed(copy.retry)).toThrow();
      honest();
      refresh.mockImplementationOnce(async () => {
        app = { ...app, dashboard: { ...app.dashboard, cases: [row, previous] } };
        return true;
      });
      await click(copy.refresh);
      await screen.rerender(element());
      expect(filings()).toHaveLength(1);
    }

    it.each<'nobody' | 'unknown' | 'fallback'>(['nobody', 'unknown', 'fallback'])('keeps filing available and checks the new receipt (%s)', async (state) => {
      const reply = state === 'unknown' ? unknown : state === 'nobody' ? uncovered : { data: { canOpen: false, stewardMessages: false }, error: null };
      reader.rpc.mockImplementation(async (name) => name === 'get_chapter_leadership' ? { data: [], error: null } : reply);
      await review();
      warning(state);
      await click(copy.submit);
      expect(text()).toContain(copy.confirmed);
      expect(text()).toContain(row.reference);
      expect(filings()).toHaveLength(1);
      expect(reads()).toEqual([null, caseId]);
      warning(state);
    });

    it.each<'nobody' | 'unknown'>(['nobody', 'unknown'])('shows current coverage on the recovered list card (%s)', async (state) => {
      reader.rpc.mockResolvedValueOnce(covered).mockResolvedValue(state === 'unknown' ? unknown : uncovered);
      await recover();
      expect(text()).toContain(copy.landed);
      expect(text()).toContain(row.reference);
      expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
      warning(state);
      expect(reads()).toContain(caseId);
    });

    it.each<'nobody' | 'unknown'>(['nobody', 'unknown'])('shows current coverage inside the recovered sheet (%s)', async (state) => {
      reader.rpc.mockResolvedValueOnce(covered).mockResolvedValue(state === 'unknown' ? unknown : uncovered);
      await recover();
      await click(copy.resume);
      const sheet = screen.container.querySelector('[role="dialog"]')?.textContent ?? '';
      expect(sheet).toContain(copy.landed);
      expect(sheet).toContain(row.reference);
      expect(sheet).toContain(row.title);
      warning(state, sheet);
      expect(reads()).toContain(caseId);
    });

    // Publish the match after dismissal so the first case read belongs to the card.
    async function matchOnCard() {
      rpcReply({ data: null, status: 0 });
      await review();
      await click(copy.submit);
      expect(text()).toContain(copy.uncertain);
      await click('Close');
      app.dashboard = { ...app.dashboard, cases: [row, previous] };
      await screen.rerender(element());
      expect(text()).toContain(copy.landed);
    }

    it('retires late coverage in both directions between the recovered card and sheet', async () => {
      let cardReply!: (value: ReaderReply) => void;
      let sheetReply!: (value: ReaderReply) => void;
      reader.rpc.mockResolvedValueOnce(covered)
        .mockImplementationOnce(() => new Promise((resolve) => { cardReply = resolve; }))
        .mockResolvedValueOnce(unknown)
        .mockImplementationOnce(() => new Promise((resolve) => { sheetReply = resolve; }))
        .mockResolvedValue(covered);
      await matchOnCard();
      expect(reads()).toEqual([null, caseId]);
      await click(copy.resume);
      const sheet = () => screen.container.querySelector('[role="dialog"]')?.textContent ?? '';
      warning('unknown', sheet());
      await act(async () => { cardReply(uncovered); });
      warning('unknown', sheet());
      app.dashboard = { ...app.dashboard, cases: [row, previous] };
      await screen.rerender(element());
      expect(sheet()).not.toContain(words.unknown);
      await click('Close');
      expect(reads()).toEqual([null, caseId, caseId, caseId, caseId]);
      await act(async () => { sheetReply(uncovered); });
      expect(text()).toContain(copy.landed);
      expect(text()).not.toContain(words.nobody);
      expect(text()).not.toContain(words.unknown);
      expect(text()).not.toContain(words.deadlines);
      expect(filings()).toHaveLength(1);
    });

    it.each(['chapter', 'login'])('drops a pending recovered read on a new %s', async (change) => {
      let answer!: (value: ReaderReply) => void;
      reader.rpc.mockResolvedValueOnce(covered);
      if (change === 'login') reader.rpc.mockResolvedValueOnce(covered);
      reader.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      await matchOnCard();
      if (change === 'login') {
        await click(copy.resume);
        app.sessionID = '22222222-2222-4222-8222-222222222222';
        app.session = session('member-a', app.sessionID);
      } else {
        app = { ...fixture('chapter-b'), memberLanguage: language };
      }
      await screen.rerender(element());
      await act(async () => { answer(uncovered); });
      expect(reads()).toEqual(change === 'login' ? [null, caseId, caseId] : [null, caseId]);
      expect(text()).not.toContain(row.reference);
      expect(text()).not.toContain(copy.landed);
      expect(text()).not.toContain(words.nobody);
      expect(text()).not.toContain(words.unknown);
      expect(filings()).toHaveLength(1);
      expect(navigate).not.toHaveBeenCalled();
    });

    it('does not check an old or other worker’s issue for an unconfirmed draft', async () => {
      reader.rpc.mockResolvedValue(uncovered);
      rpcReply({ data: null, status: 0 });
      await review();
      await click(copy.submit);
      app.dashboard = { ...app.dashboard, cases: [{ ...row, ownerID: 'member-b' }, previous] };
      await screen.rerender(element());
      await click(copy.refresh);
      await click(copy.resume);
      expect(text()).toContain(copy.uncertain);
      expect(text()).toContain(row.title);
      expect(text()).not.toContain(copy.landed);
      expect(text()).not.toContain(words.deadlines);
      expect(reads()).toEqual([null]);
      expect(filings()).toHaveLength(1);
    });

    it('gives in-person advice on both recovered views without a reachable contact', async () => {
      reader.rpc.mockResolvedValueOnce(covered).mockImplementation(async (name) => name === 'get_chapter_leadership'
        ? { data: [], error: null } : { data: { canOpen: false, stewardMessages: false }, error: null });
      await matchOnCard();
      warning('fallback');
      await click(copy.resume);
      warning('fallback', screen.container.querySelector('[role="dialog"]')?.textContent ?? '');
      expect(reads()).toEqual([null, caseId, caseId]);
      expect(filings()).toHaveLength(1);
    });

    it('asks before opening a second issue, then lets the worker visit the recovered issue instead', async () => {
      reader.rpc.mockResolvedValue(uncovered);
      await recover();
      await click(copy.resume);
      const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        await click(copy.retry);
        expect(alert).toHaveBeenCalledWith(copy.againTitle, copy.againBody, expect.arrayContaining([
          expect.objectContaining({ text: copy.againCancel, style: 'cancel' }),
          expect.objectContaining({ text: copy.retry }),
        ]));
        expect(filings()).toHaveLength(1);
        await click(copy.openNew);
        expect(navigate).toHaveBeenCalledExactlyOnceWith(caseId);
        expect(filings()).toHaveLength(1);
      } finally { alert.mockRestore(); }
    });

    it('keeps the unmatched draft locked through failed refresh, then sends the same words only on explicit retry', async () => {
      reader.rpc.mockResolvedValue(unknown);
      rpcReply({ data: null, status: 0 });
      await review();
      await click(copy.submit);
      refresh.mockResolvedValueOnce(false);
      await click(copy.refresh);
      expect(text()).toContain(copy.refreshFailed);
      expect(() => exposed(copy.retry)).toThrow();
      await click(copy.refresh);
      await click(copy.resume);
      expect(text()).toContain(copy.uncertain);
      expect(text()).toContain(row.title);
      expect(text()).not.toContain(copy.landed);
      expect(text()).not.toContain(copy.confirmed);
      expect(filings()).toHaveLength(1);
      honest();
      rpcReply({ data: { chapterId: 'chapter-a', caseId, reference: row.reference }, status: 200 });
      await click(copy.retry);
      expect(filings()).toHaveLength(2);
      for (const [, args] of filings()) expect(args).toMatchObject({ p_title: row.title, p_description: 'Fictional shift details' });
      expect(text()).toContain(copy.confirmed);
      warning('unknown');
    });

    it('retires late review and receipt reads on submission, refresh and focus change without resending', async () => {
      let reviewReply!: (value: ReaderReply) => void;
      let refreshReply!: (value: ReaderReply) => void;
      reader.rpc.mockImplementationOnce(() => new Promise((resolve) => { reviewReply = resolve; }))
        .mockResolvedValueOnce(uncovered)
        .mockImplementationOnce(() => new Promise((resolve) => { refreshReply = resolve; }))
        .mockResolvedValueOnce(unknown)
        .mockResolvedValue(covered);
      await review();
      await click(copy.submit);
      warning('nobody');
      await act(async () => { reviewReply(covered); });
      warning('nobody');
      app.dashboard = { ...app.dashboard, cases: [row] };
      await screen.rerender(element());
      expect(text()).not.toContain(words.nobody);
      reader.focused = false;
      await screen.rerender(element());
      reader.focused = true;
      await screen.rerender(element());
      warning('unknown');
      await act(async () => { refreshReply(uncovered); });
      warning('unknown');
      app.dashboard = { ...app.dashboard, cases: [row] };
      await screen.rerender(element());
      expect(text()).not.toContain(words.unknown);
      expect(text()).not.toContain(words.nobody);
      expect(text()).toContain(copy.confirmed);
      expect(reads()).toEqual([null, caseId, caseId, caseId, caseId]);
      expect(filings()).toHaveLength(1);
    });
  });

  it('drops pending issue navigation when the form reopens before handoff', async () => {
    const sheet = await import('../components/BottomSheet');
    const actual = await vi.importActual<typeof sheet>('../components/BottomSheet');
    const realSheet = vi.spyOn(sheet, 'BottomSheet').mockImplementation(actual.BottomSheet);
    vi.useFakeTimers();
    try {
      await goToReview();
      await click('Open issue');
      await click('Open your issue');
      await click('Open an issue');
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(navigate).not.toHaveBeenCalled();
      await click('Close');
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      realSheet.mockRestore();
      vi.useRealTimers();
    }
  });

  it('opens the form once when the person chose Open an issue under + or on My work', async () => {
    await screen.unmount();
    screen = await render(element(true));
    expect(asked).toHaveBeenCalledOnce();
    expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
    await enterTitle();
    await click('Close');
    await screen.rerender(element(true));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    // The next choice finds the words that were typed.
    await screen.rerender(element(false));
    await screen.rerender(element(true));
    expect(asked).toHaveBeenCalledTimes(2);
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('Shift change');
  });

  it('takes the request without opening a second form while an issue is on its way', async () => {
    await screen.unmount();
    trackSentFiling(JSON.stringify(['member-a', '11111111-1111-4111-8111-111111111111', 'org-a', 'chapter-a']), 'attempt-earlier');
    screen = await render(element(true));
    expect(asked).toHaveBeenCalledOnce();
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect(text()).toContain(memberCaseFilingCopy.en.late.sending);
  });

  it('ends a request it cannot take, so the form never opens later for another campaign', async () => {
    await screen.unmount();
    app.confirmedMembershipScope = [];
    screen = await render(element(true));
    expect(asked).toHaveBeenCalledOnce();
    expect(exposed('Open an issue').getAttribute('aria-disabled')).toBe('true');
    // Behind the privacy cover the page draws nothing and the request waits.
    app = fixture();
    app.privacyCovered = true;
    asked.mockClear();
    await screen.rerender(element(true));
    expect(asked).not.toHaveBeenCalled();
    app.privacyCovered = false;
    await screen.rerender(element(true));
    expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('reviews the same full disclosure in both languages and never puts a missing reference’s UUID on screen', async () => {
    rpcReply({ data: { chapterId: 'chapter-a', case_id: caseId }, status: 200 });
    await goToReview();
    expect(text()).toContain(memberCaseReaders);
    expect(text()).not.toContain(memberCaseAudienceSummary);
    await click('See exact access details');
    expect(text()).toContain(memberCaseAudienceSummary);
    expect(text()).toContain(memberCaseAudience);
    app.memberLanguage = 'es';
    await screen.rerender(element());
    expect(text()).toContain('Solución y revisión');
    expect(text()).toContain('Shift change');
    expect(text()).toContain(nativeUiText('es')(memberCaseReaders));
    expect(text()).toContain(nativeUiText('es')(memberCaseAudienceSummary));
    expect(text()).toContain(nativeUiText('es')(memberCaseAudience));
    await click('Abrir asunto');
    expect(text()).toContain('Tu asunto está abierto.');
    expect(text()).toContain('Referencia pendiente');
    expect(text()).not.toContain(caseId);
    expect(refresh).toHaveBeenCalledOnce();
    expect(Object.keys(memberCaseFilingCopy.es.refusal)).toEqual(Object.keys(memberCaseFilingCopy.en.refusal));
    await click('Volver a tus asuntos');
    await click('Abrir un asunto');
    expect((exposed('Título breve (obligatorio)') as HTMLInputElement).value).toBe('');
  });

  it('retains text through close and language or token rotation, then clears it at chapter-switch start', async () => {
    await click('Open an issue');
    await enterTitle();
    await click('Close');
    app.memberLanguage = 'es';
    app.session = session('member-a', app.sessionID, 2);
    await screen.rerender(element());
    await click('Abrir un asunto');
    expect((exposed('Título breve (obligatorio)') as HTMLInputElement).value).toBe('Shift change');
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    expect(exposed('Abrir un asunto').getAttribute('aria-disabled')).toBe('true');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => { finish(); });
    await click('Abrir un asunto');
    expect((exposed('Título breve (obligatorio)') as HTMLInputElement).value).toBe('');
  });

  it('does not send an issue from the old campaign after refresh releases the filing wait', async () => {
    let acknowledge = () => {};
    await act(async () => { acknowledge = startSwitch(); });
    expect(exposed('Open an issue').getAttribute('aria-disabled')).toBe('true');
    const releaseWait = captureResumeDraftChapterSwitches(app.session.user.id, app.sessionID);
    await act(async () => { releaseWait(); });
    // The displayed scope is still A, but the live filing preflight sees B.
    rpc.mockResolvedValueOnce({ data: [{ selected: true, chapterId: 'chapter-b', organizationId: 'org-a' }], status: 200 });
    await goToReview();
    await click('Open issue');
    expect(rpc.mock.calls).toEqual([['get_my_chapter_memberships']]);
    expect(text()).toContain(memberCaseFilingCopy.en.refusal.scope);
    await act(async () => { acknowledge(); });
  });

  it.each([
    { data: null, status: 204 },
    { data: null, error: { code: '42501' }, status: 504 },
  ])('locks after an ambiguous dispatched reply ($status) and requires a refresh that published', async (reply) => {
    rpcReply(reply);
    await goToReview();
    await click('Open issue');
    expect(text()).toContain('We couldn’t confirm');
    expect(() => exposed('Open issue')).toThrow();
    expect(() => exposed('Open again anyway')).toThrow();
    refresh.mockResolvedValueOnce(false);
    await click('Refresh your issues');
    expect(refresh).toHaveBeenCalledWith({ userId: 'member-a', organizationId: 'org-a', chapterId: 'chapter-a' });
    expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(text()).toContain('Your issues could not refresh.');
    expect(text()).toContain('Shift change');
    expect(() => exposed('Open issue')).toThrow();
    expect(() => exposed('Open again anyway')).toThrow();
    expect(rpc.mock.calls.filter(([name]) => name === 'open_member_case')).toHaveLength(1);
    await click('Refresh your issues');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await click('Resume issue draft');
    expect(text()).toContain('Shift change');
    expect(() => exposed('Open issue')).toThrow();
    rpcReply({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    await click('Open again anyway');
    expect(text()).toContain('GR-2026-01234');
    const filings = rpc.mock.calls.filter(([name]) => name === 'open_member_case');
    expect(filings).toHaveLength(2);
    for (const [, args] of filings) expect(args).toMatchObject({ p_expected_chapter_id: 'chapter-a', p_acting_role: 'member' });
  });

  // The case was in the list, and the only filled button opened a second one.
  describe('an issue whose answer was lost, found in the refreshed list', () => {
    const older = { id: 'case-old', ownerID: 'member-a', title: 'Shift change', reference: 'GR-2026-00001' };
    const sent = { id: caseId, ownerID: 'member-a', title: 'Shift change', reference: 'GR-2026-01234' };
    const opened = () => rpc.mock.calls.filter(([name]) => name === 'open_member_case').length;
    async function lose(language: 'en' | 'es' = 'en', shown: (typeof sent)[] = [sent, older]) {
      const copy = memberCaseFilingCopy[language];
      app = { ...app, memberLanguage: language, dashboard: { ...app.dashboard, cases: [older] } };
      await screen.rerender(element());
      rpcReply({ data: null, status: 0 });
      await click(copy.open);
      await type(exposed(copy.title), ' Shift change ');
      await click(copy.next);
      await click(copy.next);
      await click(copy.submit);
      expect(text()).not.toContain(copy.landed);
      refresh.mockImplementationOnce(async () => { app = { ...app, dashboard: { ...app.dashboard, cases: shown } }; return true; });
      await click(copy.refresh);
      await screen.rerender(element());
      return copy;
    }

    it.each<'en' | 'es'>(['en', 'es'])('says so on My issues and opens that issue, and the draft is done with (%s)', async (language) => {
      const copy = await lose(language);
      expect(text()).toContain(copy.landed);
      expect(text()).toContain('GR-2026-01234');
      expect(text()).not.toContain(copy.late.unconfirmed);
      await click(copy.openNew);
      expect(navigate).toHaveBeenCalledExactlyOnceWith(caseId);
      expect(text()).not.toContain(copy.landed);
      await click(copy.open);
      expect((exposed(copy.title) as HTMLInputElement).value).toBe('');
      expect(opened()).toBe(1);
    });

    it('keeps an older lost filing when the current one is found and opened', async () => {
      const copy = memberCaseFilingCopy.en;
      const owner = JSON.stringify(['member-a', app.sessionID, 'org-a', 'chapter-a']);
      await act(async () => { endSentFiling(owner, 'earlier', 'unconfirmed'); });
      const answer = await sendAndHold();
      await click('Close');
      await answer({ data: null, status: 0 });
      expect(readSentFilings(owner)).toHaveLength(2);
      app = { ...app, dashboard: { ...app.dashboard, cases: [sent] } };
      await screen.rerender(element());
      expect(text()).toContain(copy.landed);
      expect(text()).toContain(copy.late.unconfirmed);
      await click(copy.openNew);
      expect(readSentFilings(owner)).toEqual([{ id: 'earlier', state: 'unconfirmed' }]);
      expect(text()).toContain(copy.late.unconfirmed);
    });

    it('announces the issue that appeared before the refresh returned, not just the refresh', async () => {
      const copy = memberCaseFilingCopy.en;
      rpcReply({ data: null, status: 0 });
      await goToReview();
      await click(copy.submit);
      let finish = () => {};
      refresh.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = () => resolve(true); }));
      await click(copy.refresh);
      app = { ...app, dashboard: { ...app.dashboard, cases: [sent] } };
      await screen.rerender(element());
      await act(async () => { finish(); });
      expect(announce).toHaveBeenLastCalledWith(copy.landed);
    });

    it.each<'en' | 'es'>(['en', 'es'])('announces a completed refresh when the found issue stays visible (%s)', async (language) => {
      const owner = JSON.stringify(['member-a', app.sessionID, 'org-a', 'chapter-a']);
      await act(async () => { endSentFiling(owner, 'earlier', 'confirmed'); });
      const copy = await lose(language);
      expect(text()).toContain(copy.landed);
      announce.mockClear();
      await click(copy.refresh);
      expect(announce.mock.calls).toEqual([[copy.refreshing], [copy.refreshed]]);
      app = { ...app, dashboard: { ...app.dashboard, cases: [{ ...sent }, older] } };
      await screen.rerender(element());
      expect(announce).toHaveBeenCalledTimes(2);
      await click(copy.refresh);
      expect(announce.mock.calls).toEqual([[copy.refreshing], [copy.refreshed], [copy.refreshing], [copy.refreshed]]);
    });

    it('asks before it opens a second one, which stays possible', async () => {
      const copy = await lose();
      await click(copy.resume);
      expect(text()).toContain(copy.landed);
      expect(() => exposed(copy.refresh)).toThrow();
      let asked: [string?, string?, { text: string; onPress?: () => void }[]?] = [];
      const ask = vi.spyOn(Alert, 'alert').mockImplementation((...question: typeof asked) => { asked = question; });
      await click(copy.retry);
      expect(opened()).toBe(1);
      expect(asked.slice(0, 2)).toEqual([copy.againTitle, copy.againBody]);
      rpcReply({ data: { chapterId: 'chapter-a', caseId: 'case-two', reference: 'GR-2026-01235' }, status: 200 });
      await act(async () => { asked[2]?.find((button) => button.text === copy.retry)?.onPress?.(); });
      ask.mockRestore();
      expect(opened()).toBe(2);
    });

    it('is left from the form by going back to the list', async () => {
      const copy = await lose();
      await click(copy.resume);
      await click(copy.return);
      expect(text()).not.toContain(copy.landed);
      expect(exposed(copy.open)).toBeTruthy();
      expect(navigate).not.toHaveBeenCalled();
    });

    it.each<[string, (typeof sent)[]]>([
      ['the older issue with the same title', [older]],
      ['an issue of somebody else', [{ ...sent, ownerID: 'member-b' }, older]],
      ['an issue with another title', [{ ...sent, title: 'Overtime' }, older]],
    ])('is never %s', async (_what, shown) => {
      const copy = await lose('en', shown);
      expect(text()).not.toContain(copy.landed);
      await click(copy.resume);
      expect(text()).toContain(copy.uncertain);
      expect(exposed(copy.retry)).toBeTruthy();
    });
  });

  it.each([
    { language: 'en', open: 'Open an issue', title: 'Short title (required)', submit: 'Open issue',
      next: 'Continue', notice: 'A sign-in check interrupted this request before your issue was sent.' },
    { language: 'es', open: 'Abrir un asunto', title: 'Título breve (obligatorio)', submit: 'Abrir asunto',
      next: 'Continuar', notice: 'Una comprobación de tu sesión interrumpió la solicitud antes de que se enviara tu asunto.' },
  ] satisfies { language: 'en' | 'es'; open: string; title: string; submit: string; next: string; notice: string }[]
  )('keeps the form editable when a same-scope session check interrupts preflight in $language', async (words) => {
    app.memberLanguage = words.language;
    await screen.rerender(element());
    let finishRead: (value: { data: unknown }) => void = () => undefined;
    rpc.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    await click(words.open);
    await type(exposed(words.title), 'Shift change');
    await click(words.next);
    await click(words.next);
    await click(words.submit);
    app.sessionCheck += 1;
    app.privacyCovered = true;
    app.resumeDraftReads = { dashboard: false, memberships: false, staff: false };
    await screen.rerender(element());
    await act(async () => finishRead({ data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a' }] }));
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_my_chapter_memberships']);
    app.privacyCovered = false;
    app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
    await screen.rerender(element());
    await click(words.open);
    expect(text()).toContain(words.notice);
    expect((exposed(words.title) as HTMLInputElement).value).toBe('Shift change');
    await type(exposed(words.title), 'Corrected shift change');
    await click(words.next);
    await click(words.next);
    expect(text()).toContain('Corrected shift change');
    expect(exposed(words.submit)).toBeTruthy();
  });

  it('restores the retry lock after a same-scope background check and clears it in a different campaign', async () => {
    rpcReply({ data: null, status: 204 });
    await goToReview();
    await click('Open issue');
    app.privacyCovered = true;
    app.resumeDraftReads = { dashboard: false, memberships: false, staff: false };
    await screen.rerender(element());
    expect(text()).not.toContain('Shift change');
    app.privacyCovered = false;
    app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
    await screen.rerender(element());
    await click('Resume issue draft');
    expect(text()).toContain('Shift change');
    expect(() => exposed('Open issue')).toThrow();
    expect(() => exposed('Open again anyway')).toThrow();
    app = fixture('chapter-b');
    await screen.rerender(element());
    await click('Open an issue');
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('');
  });

  it('keeps an explicit refusal editable and lets the worker correct it', async () => {
    rpcReply({ data: null, status: 400, error: { code: '22023', message: 'invalid case type' } });
    await goToReview();
    await click('Open issue');
    expect(text()).toContain('That issue type is not available');
    await click('Issue type: Not specified');
    await click('Pay');
    await click('Continue');
    expect(text()).toContain('Shift change');
    expect(exposed('Open issue')).toBeTruthy();
    expect(() => exposed('Open again anyway')).toThrow();
  });

  it.each(['campaign intent', 'organization', 'actor', 'replacement login'])('drops a late receipt after %s changes guard ownership', async (change) => {
    let resolve: (reply: { data: unknown; status: number }) => void = () => undefined;
    rpc.mockImplementation((name: string) => name === 'get_my_chapter_memberships'
      ? Promise.resolve({ data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a' }], status: 200 })
      : new Promise((yes) => { resolve = yes; }));
    await goToReview();
    await click('Open issue');
    expect(text()).toContain('Opening your issue');
    let finish = () => {};
    if (change === 'campaign intent') {
      await act(async () => { finish = startSwitch(); });
    } else {
      if (change === 'organization') app = fixture('chapter-b', 'org-b');
      if (change === 'actor') app = fixture('chapter-a', 'org-a', 'member-b');
      if (change === 'replacement login') {
        app.sessionID = '22222222-2222-4222-8222-222222222222';
        app.session = session('member-a', app.sessionID);
      }
      await screen.rerender(element());
    }
    await act(async () => { resolve({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 }); finish(); });
    expect(text()).not.toContain('GR-2026-01234');
    expect(refresh).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    await click('Open an issue');
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('');
  });

  // The member may close the sheet and switch chapters, or leave My cases,
  // while the case is on its way. Nobody may be left believing it was filed.
  const sendAndHold = async () => {
    let resolve: (reply: { data: unknown; status: number; error?: unknown }) => void = () => undefined;
    rpc.mockImplementation((name: string) => name === 'get_my_chapter_memberships'
      ? Promise.resolve({ data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a' }], status: 200 })
      : new Promise((yes) => { resolve = yes; }));
    await goToReview();
    await click('Open issue');
    return (reply: Parameters<typeof resolve>[0]) => act(async () => { resolve(reply); });
  };
  it.each<['confirmed' | 'refused' | 'unconfirmed', { data: unknown; status: number; error?: unknown }]>([
    ['confirmed', { data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 }],
    ['refused', { data: null, status: 409, error: { code: 'PT409', details: 'case_chapter_changed' } }],
    ['unconfirmed', { data: null, status: 0 }],
  ])('says how an issue sent before a campaign switch ended, in that campaign only: %s', async (end, reply) => {
    const answer = await sendAndHold();
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    const home = app;
    app = fixture('chapter-b');
    await screen.rerender(element());
    await answer(reply);
    await act(async () => { finish(); });
    expect(text()).not.toContain(memberCaseFilingCopy.en.late[end]);
    app = home;
    await screen.rerender(element());
    expect(text()).toContain(memberCaseFilingCopy.en.late[end]);
    expect(text()).not.toContain('Shift change');
    app.memberLanguage = 'es';
    await screen.rerender(element());
    expect(text()).toContain(memberCaseFilingCopy.es.late[end]);
    app.sessionID = '22222222-2222-4222-8222-222222222222';
    app.session = session('member-a', app.sessionID);
    await screen.rerender(element());
    expect(text()).not.toContain(memberCaseFilingCopy.es.late[end]);
    app.sessionID = '11111111-1111-4111-8111-111111111111';
    app.session = session('member-a');
    await screen.rerender(element());
    await click('Entendido');
    expect(text()).not.toContain(memberCaseFilingCopy.es.late[end]);
  });

  it('says how the issue ended when the worker left My issues before the answer came', async () => {
    const answer = await sendAndHold();
    await screen.unmount();
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    expect(refresh).toHaveBeenCalledOnce();
    screen = await render(element());
    expect(text()).toContain(memberCaseFilingCopy.en.late.confirmed);
    await click('Open an issue');
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('');
    await click('Close');
    await click('Got it');
  });

  const holdMembership = async () => {
    let resolve: (reply: { data: unknown; status: number; error?: unknown }) => void = () => undefined;
    rpc.mockImplementationOnce(() => new Promise((yes) => { resolve = yes; }));
    await goToReview();
    await click('Open issue');
    return (reply: Parameters<typeof resolve>[0]) => act(async () => { resolve(reply); });
  };
  const membership = { data: [{ selected: true, chapterId: 'chapter-a', organizationId: 'org-a' }], status: 200 };

  it('says that nothing was filed when the campaign switch came before the issue was sent', async () => {
    const answer = await holdMembership();
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    await answer(membership);
    await act(async () => { finish(); });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_my_chapter_memberships']);
    expect(text()).toContain(memberCaseFilingCopy.en.late.refused);
  });

  it('says on My issues that an issue was not opened when the sheet was closed before the refusal, and drops the line with the draft', async () => {
    const answer = await holdMembership();
    await click('Close');
    await answer({ data: null, status: 0, error: { code: '', message: 'TypeError: Network request failed' } });
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect(text()).toContain(memberCaseFilingCopy.en.late.refused);
    await click('Open an issue');
    expect(text()).toContain(memberCaseFilingCopy.en.refusal.connection);
    expect(text()).toContain('Shift change');
    let buttons: { text: string; onPress?: () => void }[] = [];
    const alert = vi.spyOn(Alert, 'alert').mockImplementation((...args: [string?, string?, typeof buttons?]) => { buttons = args[2] ?? []; });
    await click('Discard draft');
    alert.mockRestore();
    await act(async () => { buttons.find(button => button.text === 'Discard')?.onPress?.(); });
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.refused);
  });

  it.each([
    ['confirmed', { data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 }, ''],
    ['refused', { data: null, status: 400, error: { code: '22023', message: 'invalid case type' } }, 'Shift change'],
  ] satisfies ['confirmed' | 'refused', { data: unknown; status: number; error?: unknown }, string][]
  )('uses the answer that came while the phone showed another app: %s', async (end, reply, title) => {
    const answer = await sendAndHold();
    app.sessionCheck += 1;
    app.privacyCovered = true;
    app.resumeDraftReads = { dashboard: false, memberships: false, staff: false };
    await screen.rerender(element());
    await answer(reply);
    app.privacyCovered = false;
    app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
    await screen.rerender(element());
    expect(text()).toContain(memberCaseFilingCopy.en.late[end]);
    expect(() => exposed('Resume issue draft')).toThrow();
    await click('Open an issue');
    const field = exposed('Short title (required)') as HTMLInputElement;
    expect(field.value).toBe(title);
    await type(field, 'Corrected');
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('Corrected');
  });

  it.each<'en' | 'es'>(['en', 'es'])('says that an issue is still on its way after a campaign switch, and opens no second one meanwhile (%s)', async (language) => {
    const words = memberCaseFilingCopy[language];
    const answer = await sendAndHold();
    app.memberLanguage = language;
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    await act(async () => { finish(); });
    expect(text()).toContain(words.late.sending);
    expect(exposed(words.open).getAttribute('aria-disabled')).toBe('true');
    expect(exposed(words.open).getAttribute('aria-description')).toBe(words.late.sending);
    await click(words.open);
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    expect(text()).not.toContain(words.late.sending);
    expect(text()).toContain(words.late.confirmed);
    expect(exposed(words.open).getAttribute('aria-disabled')).not.toBe('true');
    expect(refresh).not.toHaveBeenCalled();
    await click(words.refresh);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('keeps the line about an open issue when a later one is refused', async () => {
    const answer = await sendAndHold();
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    await act(async () => { finish(); });
    const second = await holdMembership();
    await click('Close');
    await second({ data: null, status: 0 });
    expect(text()).toContain(memberCaseFilingCopy.en.late.confirmed);
    expect(text()).toContain(memberCaseFilingCopy.en.late.refused);
    await click('Got it');
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.confirmed);
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.refused);
  });

  it('says inside the form, opened again before the answer, that the issue is open', async () => {
    const answer = await sendAndHold();
    await screen.unmount();
    screen = await render(element());
    await click('Open an issue');
    expect(text()).toContain('Opening your issue');
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    expect(screen.container.querySelector('[role="dialog"]')?.textContent).toContain(memberCaseFilingCopy.en.late.confirmed);
  });

  it('says on My issues that the issue opened after the sheet was closed, until its receipt is read', async () => {
    const answer = await sendAndHold();
    await click('Close');
    expect(text()).toContain(memberCaseFilingCopy.en.late.sending);
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    expect(text()).toContain(memberCaseFilingCopy.en.late.confirmed);
    await click('View issue receipt');
    expect(text()).toContain('GR-2026-01234');
    await click('Close');
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.confirmed);
  });

  it('leaves no line when the worker reads the answer in the form', async () => {
    await goToReview();
    await click('Open issue');
    await click('Return to your issues');
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.confirmed);
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.sending);
  });

  it('reads the issue types again when the server refuses one', async () => {
    rpcReply({ data: null, status: 400, error: { code: '22023', message: 'invalid case type' } });
    await goToReview();
    readCatalog.mockResolvedValueOnce({ data: [
      { type_key: 'Other', label_en: 'Other', label_es: 'Otro', active: true }, { type_key: 'Payroll', label_en: 'Payroll', label_es: 'Nómina', active: true },
    ], error: null });
    await click('Open issue');
    await click('Issue type: Not specified');
    expect(exposed('Payroll')).toBeTruthy();
    expect(() => exposed('Pay')).toThrow();
  });

  it('never says a first attempt was not opened because its retry was refused', async () => {
    rpcReply({ data: null, status: 204 });
    await goToReview();
    await click('Open issue');
    await click('Refresh your issues');
    await click('Resume issue draft');
    let resolve: (reply: { data: unknown; status: number; error?: unknown }) => void = () => undefined;
    rpc.mockImplementation((name: string) => name === 'get_my_chapter_memberships'
      ? Promise.resolve(membership) : new Promise((yes) => { resolve = yes; }));
    await click('Open again anyway');
    let finish = () => {};
    await act(async () => { finish = startSwitch(); });
    await act(async () => { resolve({ data: null, status: 409, error: { code: 'PT409', details: 'case_chapter_changed' } }); finish(); });
    expect(text()).toContain(memberCaseFilingCopy.en.late.unconfirmed);
    expect(text()).not.toContain(memberCaseFilingCopy.en.late.refused);
  });

  it('says that an issue was refused after the worker left My issues, and keeps its draft', async () => {
    const answer = await sendAndHold();
    await screen.unmount();
    await answer({ data: null, status: 400, error: { code: '22023', message: 'invalid case type' } });
    screen = await render(element());
    expect(text()).toContain(memberCaseFilingCopy.en.late.refused);
    await click('Open an issue');
    expect((exposed('Short title (required)') as HTMLInputElement).value).toBe('Shift change');
    expect(text()).toContain(memberCaseFilingCopy.en.refusal.type);
  });

  it('keeps what it said about an earlier issue when another one is tried again', () => {
    const owner = 'owner-lines';
    trackSentFiling(owner, 'first'); endSentFiling(owner, 'first', 'unconfirmed');
    trackSentFiling(owner, 'second'); endSentFiling(owner, 'second', 'unconfirmed');
    trackSentFiling(owner, 'second');
    expect(readSentFilings(owner)).toEqual([{ id: 'first', state: 'unconfirmed' }, { id: 'second', state: 'sending' }]);
    endSentFiling(owner, 'second', 'refused'); trackSentFiling(owner, 'third');
    expect(readSentFilings(owner).map(({ id }) => id)).toEqual(['first', 'third']);
    forgetSentFilings(owner, () => true);
  });

  it('says on My issues itself when its Refresh failed, and leaves a form open that was opened meanwhile', async () => {
    const answer = await sendAndHold();
    await click('Close');
    await answer({ data: { chapterId: 'chapter-a', caseId, reference: 'GR-2026-01234' }, status: 200 });
    refresh.mockResolvedValueOnce(false);
    await click('Refresh your issues');
    expect(text()).toContain(memberCaseFilingCopy.en.listRefreshFailed);
    let finish: (value: boolean) => void = () => undefined;
    refresh.mockImplementationOnce(() => new Promise<boolean>((yes) => { finish = yes; }));
    await click('Refresh your issues');
    expect(text()).not.toContain(memberCaseFilingCopy.en.listRefreshFailed);
    await click('View issue receipt');
    await act(async () => { finish(true); });
    expect(text()).toContain('GR-2026-01234');
  });

  it('reads the issue types again for the next form when the refusal came after the worker left', async () => {
    const answer = await sendAndHold();
    await screen.unmount();
    readCatalog.mockClear();
    await answer({ data: null, status: 400, error: { code: '22023', message: 'invalid case type' } });
    screen = await render(element());
    await click('Open an issue');
    expect(readCatalog).toHaveBeenCalled();
  });

  it('writes the text limits the way the website does', () => {
    expect(memberCaseFilingCopy.en.limit(10_000)).toBe('Up to 10,000 characters.');
    expect(memberCaseFilingCopy.es.limit(10_000)).toBe('Hasta 10.000 caracteres.');
    expect(memberCaseFilingCopy.en.limit(200)).toBe('Up to 200 characters.');
  });

  it('starts every step, the type list and the receipt at the top of the sheet', async () => {
    const page = () => screen.container.querySelector('[role="dialog"]')?.getAttribute('data-page');
    await click('Open an issue');
    await enterTitle();
    const seen = [page()];
    await click('Continue');
    seen.push(page());
    await click('Issue type: Not specified');
    seen.push(page());
    await click('Pay');
    await click('Continue');
    seen.push(page());
    await click('Open issue');
    seen.push(page());
    expect(seen).toEqual(['0', '1', 'types', '2', 'receipt']);
  });

  it('says that nothing was sent when there is no connection, and keeps the draft', async () => {
    rpc.mockResolvedValue({ data: null, status: 0, error: { code: '', message: 'TypeError: Network request failed' } });
    await goToReview();
    await click('Open issue');
    expect(text()).toContain(memberCaseFilingCopy.en.refusal.connection);
    expect(text()).toContain('Shift change');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_my_chapter_memberships']);
    expect(exposed('Open issue')).toBeTruthy();
  });

  it('states the date limits and checks them on the campaign’s own calendar before anything is sent', async () => {
    // 1:30 AM UTC on December 24 is still December 23 in Chicago.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T01:30:00Z') });
    try {
      zones.mockResolvedValue({ data: {
        released: true, organization: { timeZone: 'America/New_York' },
        chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }], units: [],
        memberClock: { chapterId: 'chapter-a', timeZone: 'America/Chicago' },
      }, error: null });
      await screen.unmount();
      screen = await render(element());
      await click('Open an issue');
      await enterTitle();
      expect(text()).toContain(memberCaseFilingCopy.en.incidentHelp);
      await type(exposed('Incident date (optional)'), '2026-12-25');
      expect(exposed('Continue').getAttribute('aria-description')).toBe(memberCaseFilingCopy.en.refusal.incidentDate);
      await type(exposed('Incident date (optional)'), '2026-12-24');
      expect(exposed('Continue').getAttribute('aria-disabled')).not.toBe('true');
      await type(exposed('Incident date (optional)'), '2016-12-24');
      expect(exposed('Continue').getAttribute('aria-description')).toBe(memberCaseFilingCopy.en.refusal.incidentDate);
      await type(exposed('Incident date (optional)'), '');
      await click('Continue');
      await click('Already filed or given a deadline?');
      expect(text()).toContain(memberCaseFilingCopy.en.deadlineHelp);
      await type(exposed('Deadline you were given (optional)'), '2037-01-15');
      expect(exposed('Continue').getAttribute('aria-description')).toBe(memberCaseFilingCopy.en.refusal.deadline);
    } finally { vi.useRealTimers(); }
  });

  it('offers the retaliation guide in the United States before filing, and keeps the draft', async () => {
    await goToReview();
    expect(() => exposed('Read what the rights guide says about retaliation')).toThrow();
    app.regionalFormats = { country: 'US' };
    await screen.rerender(element());
    expect(text()).toContain('The rights guide is general information, not legal advice.');
    await click('Read what the rights guide says about retaliation');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await vi.waitFor(() => expect(guide).toHaveBeenCalledOnce());
    await click('Open an issue');
    expect(text()).toContain('Shift change');
    expect(exposed('Open issue')).toBeTruthy();
  });

  it('practises locally in the shared demo', async () => {
    app.sampleHat = 'member';
    await screen.rerender(element());
    await goToReview();
    await click('Finish practice');
    expect(text()).toContain('Practice complete. No issue was sent or saved.');
    expect(caseClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(reader.rpc).not.toHaveBeenCalled();
  });

  it.each<['en' | 'es', string, string, string, string, string, string, string, string, string]>([
    ['en', 'Open an issue', 'Short title (required)', 'What happened? (optional)', 'Continue', 'Issue type: Choose an issue type', 'Retry loading issue types', 'Performance evaluation', 'Open issue', 'We couldn’t load your organization’s issue types.'],
    ['es', 'Abrir un asunto', 'Título breve (obligatorio)', '¿Qué pasó? (opcional)', 'Continuar', 'Tipo de asunto: Elige un tipo de asunto', 'Volver a cargar los tipos de asunto', 'Evaluación de desempeño', 'Abrir asunto', 'No pudimos cargar los tipos de asunto de tu organización.'],
  ])('recovers an unavailable catalog without losing the draft (%s)', async (language, open, title, description, next, picker, retry, custom, submit, error) => {
    app.memberLanguage = language;
    await screen.rerender(element());
    let resolveCatalog!: (response: { data: null; error: object }) => void;
    readCatalog.mockImplementationOnce(() => new Promise(resolve => { resolveCatalog = resolve; }));
    readCatalog.mockResolvedValueOnce({ data: [
      { type_key: 'Other', label_en: 'Other', label_es: 'Otro', active: false },
      { type_key: 'Evaluation', label_en: 'Performance evaluation', label_es: 'Evaluación de desempeño', active: true },
    ], error: null });
    await click(open);
    await type(exposed(title), 'Shift change');
    await type(exposed(description), 'The shift moved without notice.');
    await click(next);
    expect(exposed(picker).getAttribute('aria-description')).toBe(memberCaseFilingCopy[language].catalogLoading);
    await act(async () => { resolveCatalog({ data: null, error: { message: 'offline' } }); });
    expect(text()).toContain(error);
    expect(exposed(picker).getAttribute('aria-disabled')).toBe('true');
    expect(exposed(next).getAttribute('aria-description')).toContain(error);
    await click(next);
    expect(() => exposed(submit)).toThrow();
    expect(rpc).not.toHaveBeenCalled();
    await click(retry);
    expect(readCatalog.mock.calls).toEqual([['organization_id', 'org-a'], ['organization_id', 'org-a']]);
    await click(picker);
    expect(() => exposed(language === 'es' ? 'Sin especificar' : 'Not specified')).toThrow();
    expect(() => exposed('Pay')).toThrow();
    await click(custom);
    await click(next);
    expect(text()).toContain('Shift change');
    expect(text()).toContain('The shift moved without notice.');
    await click(submit);
    expect(rpc).toHaveBeenLastCalledWith('open_member_case', expect.objectContaining({
      p_case_type: 'Evaluation', p_title: 'Shift change', p_description: 'The shift moved without notice.',
    }));
  });

  it('reports a successfully loaded empty catalog separately from a load failure, and asks again', async () => {
    readCatalog.mockResolvedValueOnce({ data: [], error: null });
    await click('Open an issue');
    await enterTitle();
    await click('Continue');
    expect(exposed('Continue').getAttribute('aria-description')).toBe(memberCaseFilingCopy.en.noTypes);
    expect(text()).not.toContain(memberCaseFilingCopy.en.catalogFailed);
    expect(rpc).not.toHaveBeenCalled();
    await click('Retry loading issue types');
    expect(readCatalog).toHaveBeenCalledTimes(2);
    expect(exposed('Continue').getAttribute('aria-disabled')).not.toBe('true');
  });
});
