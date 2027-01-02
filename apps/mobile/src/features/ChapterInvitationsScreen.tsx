import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';

import { Body, Button, Card, Heading, Screen, StateMessage, StatusPill } from '../components/ui';
import { firstChapterSetupCopy } from '../lib/chapterAdministrationCopy';
import type { NativeLanguage, NativeUiKey } from '../lib/nativeUiCopy';
import { deskLoadFailure } from '../lib/invitationDeskLoadFailure';
import { readChapterLeadershipScope, type ChapterLeadershipScope } from '../lib/chapterLeadershipScope';
import { isReadRefusal } from '../lib/readRefusal';
import { LANGUAGE_SELF_NAMES, SHIPPED_LANGUAGES } from '../../../../src/lib/languages.js';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { SavedWorkCheckFailed } from '../components/SavedWorkCheckFailed';
import { withReadDeadline } from '../lib/readDeadline';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { HELD_ZONES, readGroupTimeZones, type GroupTimeZones } from '../services/groupTimeZones';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { invitationPersonRows } from '../../../../src/lib/invitationGroups.js';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { useResultCountAnnouncement } from './useResultCountAnnouncement';
import { AdvisorChoice, AdvisorUnit } from './AdvisorLocal';
import {
  advisorDesk, consumeAdvisorLinkVisit, hasConsumedAdvisorLinkVisit, roleNames, startingRoles,
  type AdvisorRole, type AdvisorScope,
} from './advisorAccess';
import {
  ChapterInvitationError,
  INVITATION_HISTORY_FIRST,
  INVITATION_HISTORY_MAX,
  invitationDisplayStatus,
  invitationIsActionable,
  invitationTone,
  leadershipInvitationScope,
  loadChapterInvitations,
  resendChapterInvitation,
  revokeChapterInvitation,
  sendChapterInvitation,
  type ChapterInvitation,
  type InvitationDesk,
  type InvitationSession,
  type InvitationStatus,
} from '../services/chapterInvitations';
import { haptics } from '../services/haptics';
import { loadMobileAdminChapterScope } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';


// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 4 of 4): working as Chapter Administrator or President, an
// officer invites a member and sees pending invitations, with Resend and
// Revoke, as the website's invitation desk does (PresidentInvitations.jsx).
// The phone sends a plain invitation with no starting access.
//
// The save rules #9099 parts 1-3 ended with: a send whose answer was lost, or
// whose email the server could not confirm, keeps the form locked and marked
// unconfirmed, with Check the list, Send again and Cancel; it is cleared only
// by a send that succeeds or by Cancel. Sending the same invitation again is
// safe: the route answers "accepted" and sends nothing when the address
// already has a pending invitation.
//
// Every change carries the session the officer held when they pressed the
// button (the Revoke confirmation included), and is dropped, unsent, when this
// screen has gone or another account is signed in by the time it would leave.
//
// #9240 PR A: the unsent form waits in memory through a session check for the
// same person in the same organization (src/lib/retainedDraft.ts). A send in
// flight keeps it locked; a send whose answer is lost keeps it locked and
// unconfirmed after the screen returns, with the same three buttons, through
// any later failed retry. The chapter is held once the officer picks one or
// sends; a held chapter that the fresh desk no longer lists is never replaced.

const deskFeedback = {
  noChapter: {
    en: 'No campaign is available to select for this invitation.',
    es: 'No hay ninguna campaña disponible para esta invitación.',
  },
  lostChapter: {
    en: 'The selected campaign is no longer listed. Choose another campaign to send this invitation.',
    es: 'La campaña seleccionada ya no aparece en la lista. Elige otra campaña para enviar esta invitación.',
  },
  lostUnconfirmedChapter: {
    en: 'The original campaign is no longer listed, so you can’t resend this invitation here.',
    es: 'La campaña original ya no aparece en la lista, así que no puedes reenviar esta invitación desde aquí.',
  },
  resendRefused: {
    en: 'This invitation is unavailable to resend. Check the invitation list before trying again.',
    es: 'Esta invitación no está disponible para reenviarla. Revisa la lista de invitaciones antes de volver a intentarlo.',
  },
  revokeRefused: {
    en: 'This invitation is unavailable to revoke. Check the invitation list before trying again.',
    es: 'Esta invitación no está disponible para revocarla. Revisa la lista de invitaciones antes de volver a intentarlo.',
  },
  resendForbidden: {
    en: 'Your account does not have permission to resend this invitation.',
    es: 'Tu cuenta no tiene permiso para reenviar esta invitación.',
  },
  revokeForbidden: {
    en: 'Your account does not have permission to revoke this invitation.',
    es: 'Tu cuenta no tiene permiso para revocar esta invitación.',
  },
  resendFailed: {
    en: 'The invitation could not be resent. Try again.',
    es: 'No se pudo reenviar la invitación. Inténtalo de nuevo.',
  },
  revokeFailed: {
    en: 'The invitation could not be revoked. Try again.',
    es: 'No se pudo revocar la invitación. Inténtalo de nuevo.',
  },
  resendUnavailable: {
    en: 'The invitation service is unavailable. Check the invitation’s status before resending.',
    es: 'El servicio de invitaciones no está disponible. Revisa el estado de la invitación antes de volver a reenviarla.',
  },
  revokeUnavailable: {
    en: 'The invitation service is unavailable. Check the invitation’s status before trying to revoke it again.',
    es: 'El servicio de invitaciones no está disponible. Revisa el estado de la invitación antes de volver a intentar revocarla.',
  },
  resendUnconfirmed: {
    en: 'We could not confirm that the invitation was resent. Check its status before trying again.',
    es: 'No pudimos confirmar el reenvío de la invitación. Revisa su estado antes de volver a intentarlo.',
  },
  revokeUnconfirmed: {
    en: 'We could not confirm that the invitation was revoked. Check its status before trying again.',
    es: 'No pudimos confirmar que se revocó la invitación. Revisa su estado antes de volver a intentarlo.',
  },
} satisfies Record<string, Record<NativeLanguage, string>>;
type InvitationAction = 'resend' | 'revoke';
type Outcome = ({ tone: 'error' | 'status' } & ({ text: NativeUiKey } | { feedback: keyof typeof deskFeedback })) | null;
type Draft = { fullName: string; email: string; chapterId: string; locale: NativeLanguage; initialRole?: AdvisorRole; unitId?: string };
const invitationSurface = defineRetainedSurface<Held<Draft>>('chapter-invitation');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LANGUAGES: readonly (readonly [NativeLanguage, string])[] = (SHIPPED_LANGUAGES as readonly NativeLanguage[]).map((code) => [code, LANGUAGE_SELF_NAMES[code]]);
const invitationSetupIntro = {
  en: 'Workers are invited into a campaign.',
  es: 'A los trabajadores se les invita a una campaña.',
} satisfies Record<NativeLanguage, string>;

function failureText(error: unknown): NativeUiKey {
  const code = error instanceof ChapterInvitationError ? error.code : 'service-unavailable';
  if (code === 'email-domain-blocked') return "Use a personal email address. Government and employer email addresses can't be used for a Union Ground account.";
  if (code === 'rate-limited') return 'You have sent as many invitations as you can for now. Try again later.';
  if (code === 'not-permitted') return 'This account cannot invite workers to that campaign.';
  if (code === 'request-unavailable') return 'The invitation service refused this request. Check the invitation details and try again.';
  if (code === 'not-configured') return 'Invitation sending isn’t set up right now. Open Help and support.';
  if (code === 'delivery-unavailable') return 'The invitation was saved, but its email couldn’t be delivered. Reopen Invitations to resend it.';
  if (code === 'service-unavailable') return 'The invitation service couldn’t confirm the send. Reopen Invitations to check its status before trying again.';
  if (code === 'invalid-request') return 'Check the name and email address, then try again.';
  if (code === 'session-expired') return 'Your session ended. Sign in again, then try again.';
  return 'The invitation could not be sent. Try again.';
}

function rowFailure(action: InvitationAction, error: unknown): Outcome {
  const code = error instanceof ChapterInvitationError ? error.code : 'service-unavailable';
  if (code === 'session-expired' || code === 'rate-limited') return { tone: 'error', text: failureText(error) };
  if (code === 'not-permitted') return { tone: 'error', feedback: `${action}Forbidden` };
  if (code === 'request-unavailable') return { tone: 'error', feedback: `${action}Refused` };
  // The route also uses this code when its upstream response is lost. Name the
  // service failure without asserting whether the request took effect.
  if (code === 'service-unavailable') return { tone: 'error', feedback: `${action}Unavailable` };
  if (code === 'unconfirmed') return { tone: 'error', feedback: `${action}Unconfirmed` };
  return { tone: 'error', feedback: `${action}Failed` };
}

function InvitationHistory({ name, earlier, renderRow }: {
  name: string;
  earlier: ChapterInvitation[];
  renderRow: (row: ChapterInvitation) => React.ReactNode;
}) {
  const { t } = useNativeUi();
  const [expanded, setExpanded] = useState(false);
  const label = t(earlier.length === 1 ? 'Earlier invitation ({count})' : 'Earlier invitations ({count})', { count: earlier.length });
  const first = earlier.at(-1);
  return <>
    {first && invitationDisplayStatus(first, Date.now()) === 'expired'
      ? <Body muted>{t('Invited again after the first link expired')}</Body> : null}
    <Button variant="secondary" label={label} accessibilityLabel={`${label}, ${name}`}
      expanded={expanded} onPress={() => setExpanded((open) => !open)} />
    {expanded ? earlier.map(renderRow) : null}
  </>;
}

function filterInvitationDeskByLeadership(raw: InvitationDesk, leadership: ChapterLeadershipScope): { desk: InvitationDesk; hasUnmatched: boolean } {
  if (leadership.hasOrgWideAccess) return { desk: raw, hasUnmatched: false };
  const admittedChapter = raw.chapter && leadership.canAccessChapter(raw.chapter.id) ? raw.chapter : null;
  const admittedChapters = raw.chapters.filter((chapter) => leadership.canAccessChapter(chapter.id));
  const admittedItems = raw.items.filter((item) => (
    item.chapterId ? leadership.canAccessChapter(item.chapterId) : admittedChapter !== null
  ));
  const hasUnmatched = (raw.chapter !== null && admittedChapter === null)
    || admittedChapters.length !== raw.chapters.length
    || admittedItems.length !== raw.items.length;
  return {
    desk: { chapter: admittedChapter, chapters: admittedChapters, items: admittedItems },
    hasUnmatched,
  };
}

// The server caps each chapter before role filtering. Keep just the full-page
// signal for admitted chapters, never the excluded rows or their counts.
function fullHistoryPages(rows: ChapterInvitation[], desk: InvitationDesk, limit: number): Set<string> {
  const chapters = desk.chapters.length ? desk.chapters : desk.chapter ? [desk.chapter] : [];
  const singleChapter = chapters.length === 1 ? chapters[0]?.id : null;
  const counts = new Map(chapters.map(({ id }) => [id, 0]));
  const full = new Set<string>();
  for (const row of rows) {
    const id = row.chapterId || singleChapter;
    if (!id) continue;
    const count = counts.get(id);
    if (count === undefined) continue;
    counts.set(id, count + 1);
    if (count + 1 === limit) full.add(id);
  }
  return full;
}

export function ChapterInvitationsScreen({ title, advisor, initialChapter, initialChapterVisit }: { title: string; advisor?: AdvisorScope; initialChapter?: string | null; initialChapterVisit?: string | null }) {
  const { t, language, regionalFormats, catalogLabel } = useNativeUi();
  const { session, sessionRestricted, organizationID, organizationRoles, chapterRoles, chapterMemberships, dashboard, refreshChapterMemberships } = useApp();
  const leadership = useMemo(
    () => readChapterLeadershipScope({ organizationID, organizationRoles, chapterRoles, chapterMemberships }),
    [organizationID, organizationRoles, chapterRoles, chapterMemberships],
  );
  const organizationAdmin = !advisor && leadership.hasOrgAdmin;
  const advisorWide = advisor?.organizationWide;
  const advisorChapter = advisor?.chapterId ?? null;
  const userID = session?.user?.id;
  const viewerChapter = chapterMemberships?.find((item) => item.selected)?.chapterID ?? dashboard?.member?.chapterID ?? null;
  const writer = useBusinessWriter();
  const [clock, setClock] = useState<{ writer: typeof writer; organizationID: string; viewerChapter: string | null; zones: GroupTimeZones } | null>(null);
  useEffect(() => {
    if (!userID || !organizationID || sessionRestricted) return;
    let current = true;
    void readGroupTimeZones(writer).then((zones) => {
      if (current) setClock({ writer, organizationID, viewerChapter, zones });
    });
    return () => { current = false; };
  }, [writer, organizationID, viewerChapter, userID, sessionRestricted]);
  const groupZones: GroupTimeZones & { memberClock?: { chapterId: string; timeZone: string } } =
    !sessionRestricted && clock?.writer === writer && clock.organizationID === organizationID && clock.viewerChapter === viewerChapter
      ? clock.zones : HELD_ZONES;
  const memberClock = groupZones.released ? groupZones.memberClock : null;
  const viewerZone: string = memberClock && memberClock.chapterId === viewerChapter
    ? groupTimeZone(memberClock.timeZone) : zoneForGroup(groupZones, { chapterId: viewerChapter });
  const theme = useTheme();
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const reveal = block('send-invitation', { dock: true });
  const currentSession = useRef(session);
  currentSession.current = session;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const scope = userID && !sessionRestricted
    ? JSON.stringify([userID, organizationID, viewerChapter, leadership.fingerprint, advisorWide, advisorChapter])
    : null;
  const currentScope = useRef<string | null>(scope);
  currentScope.current = scope;
  const visitRef = useRef(0);
  const listRequestRef = useRef(0);
  const syncAttemptedRef = useRef<string | null>(null);
  const refreshMembershipsRef = useRef(refreshChapterMemberships);
  refreshMembershipsRef.current = refreshChapterMemberships;
  const leadershipRef = useRef(leadership);
  leadershipRef.current = leadership;
  useLayoutEffect(() => {
    visitRef.current += 1;
    listRequestRef.current += 1;
    syncAttemptedRef.current = null;
    return () => {
      visitRef.current += 1;
      listRequestRef.current += 1;
    };
  }, [scope]);
  const [loaded, setLoaded] = useState<{ scope: string; desk: InvitationDesk; expanded: boolean; fullPages: Set<string> } | null>(null);
  const currentRead = loaded?.scope === scope ? loaded : null;
  const desk = currentRead?.desk ?? null;
  const [historyScope, setHistoryScope] = useState<string | null>(null);
  const expandHistory = scope !== null && historyScope === scope;
  const [loadErrorState, setLoadErrorState] = useState<{ scope: string | null; key: NativeUiKey } | null>(null);
  const loadError = loadErrorState?.scope === scope ? loadErrorState.key : null;
  const setLoadError = useCallback((key: NativeUiKey | null) => {
    setLoadErrorState(key === null ? null : { scope: currentScope.current, key });
  }, []);
  const [setupFor, setSetupFor] = useState<{ organizationID: string; userID: string } | null>(null);
  const [reload, setReload] = useState(0);
  const needsFirstChapter = organizationAdmin && setupFor !== null
    && setupFor.organizationID === organizationID && setupFor.userID === userID;
  const initialLoadMessage = !desk && loadError ? t(loadError) : null;
  useAlertAnnouncement(initialLoadMessage, reload);
  const retained = useRetainedDraft<Draft>({ surface: invitationSurface, item: advisor ? 'advisor-invite' : 'invite-a-member', empty: { fullName: '', email: '', chapterId: '', locale: language }, fresh: desk !== null, scope: advisor ? 'chapter' : 'organization' });
  const busy = retained.pending === 'sending';
  // An invitation that may have gone out: the form is then locked.
  const unconfirmed = retained.pending === 'uncertain';
  const [sendAttempt, setSendAttempt] = useState(0);
  const sendFailure = retained.shown && !busy && retained.failed ? t(retained.failed as NativeUiKey) : null;
  useAlertAnnouncement(sendFailure, sendAttempt);
  // A receipt belongs to the submitted attempt, separately from edits to the next draft.
  const [receipt, setReceipt] = useState<{ scope: string; chapterId: string; attempt: number } | null>(null);
  const [outcomeState, setOutcomeState] = useState<{ scope: string | null; value: Outcome } | null>(null);
  const outcome = outcomeState?.scope === scope ? outcomeState.value : null;
  const setOutcome = useCallback((value: Outcome) => {
    setOutcomeState(value === null ? null : { scope: currentScope.current, value });
  }, []);
  const [rowBusyState, setRowBusyState] = useState<{ scope: string | null; id: string } | null>(null);
  const rowBusy = rowBusyState?.scope === scope ? rowBusyState.id : null;
  const setRowBusy = useCallback((id: string | null) => {
    setRowBusyState(id === null ? null : { scope: currentScope.current, id });
  }, []);
  // A resend or revoke result stays in its invitation's chapter. Chapter
  // buttons wait for the result so the user sees it in the same list.
  const [rowNoticeState, setRowNoticeState] = useState<{ scope: string | null; outcome: Outcome; chapterId: string; invitationId: string } | null>(null);
  const rowNotice = rowNoticeState?.scope === scope ? rowNoticeState : null;
  const setRowNotice = useCallback((next: { outcome: Outcome; chapterId: string; invitationId: string } | null | ((current: { outcome: Outcome; chapterId: string; invitationId: string } | null) => { outcome: Outcome; chapterId: string; invitationId: string } | null)) => {
    setRowNoticeState((previous) => {
      const current = previous?.scope === currentScope.current ? previous : null;
      const value = typeof next === 'function' ? next(current) : next;
      return value === null ? null : { ...value, scope: currentScope.current };
    });
  }, []);
  // Counts the officer's own chapter picks: only a pick speaks the list line.
  const [picks, setPicks] = useState(0);
  // #14474: controlled Revoke confirmation bound to scope/visit/desk so
  // revocation, account change or read refusal removes the confirmation and
  // invitee details synchronously (never leaving a native Alert.alert open).
  const [pendingRevoke, setPendingRevoke] = useState<{
    scope: string;
    visit: number;
    invitation: ChapterInvitation;
    initiating: InvitationSession;
  } | null>(null);
  const frozen = busy || unconfirmed;
  const refuseHeld = useRef(retained.refused);
  refuseHeld.current = retained.refused;
  const revokeVisit = useCallback((visit: number, error: unknown) => {
    if (!mounted.current || visitRef.current !== visit) return;
    listRequestRef.current += 1;
    refuseHeld.current(error);
    setPendingRevoke(null);
    setLoaded(null);
    setHistoryScope(null);
    setRowNoticeState(null);
    setOutcomeState(null);
    setSetupFor(null);
    setLoadErrorState({ scope: currentScope.current, key: deskLoadFailure(error) });
  }, []);
  const chapters = desk?.chapters.length ? desk.chapters : desk?.chapter ? [desk.chapter] : [];
  const preferredChapter = advisor?.organizationWide && initialChapter
    ? chapters.find(chapter => chapter.id === initialChapter)?.id
    : undefined;
  const deskChapter = preferredChapter ?? chapters.find(chapter => chapter.id === desk?.chapter?.id)?.id ?? chapters[0]?.id ?? '';
  // A chapter the officer chose, or that an attempt carries, is part of the
  // draft: a fresh desk never replaces it with its own (#9375). If
  // that chapter is no longer listed, nothing is sent until the officer picks
  // again (an unsent draft) or cancels (an unconfirmed one).
  const heldChapter = retained.value.chapterId;
  const visitKey = scope && preferredChapter
    ? `${scope}::invite::${preferredChapter}::${initialChapterVisit ?? ''}`
    : null;
  // #16328: seed
  // initialChapter once per navigation visit (tracked outside component state
  // so foreground remounts keep any manual pick even after send/cancel and
  // lower stacked screens never police drafts, while each fresh tap on a
  // chapter link carries a new visit id and resets an idle pick cleanly).
  useLayoutEffect(() => {
    if (!visitKey || !desk || !preferredChapter || !retained.shown) return;
    if (hasConsumedAdvisorLinkVisit(visitKey)) return;
    consumeAdvisorLinkVisit(visitKey);
    const idle = !busy && !unconfirmed
      && retained.value.fullName.trim() === ''
      && retained.value.email.trim() === '';
    if (idle && heldChapter !== '' && heldChapter !== preferredChapter) {
      if (retained.value.locale === language) retained.discard();
      else retained.set({ chapterId: preferredChapter, initialRole: undefined, unitId: undefined });
    }
  }, [visitKey, desk, preferredChapter, busy, unconfirmed, heldChapter, language, retained]);
  const [dropped, setDropped] = useState<{ scope: string; chapterId: string } | null>(null);
  const listedNow = chapters.some((chapter) => chapter.id === heldChapter);
  // Preserve the bound draft, but require an explicit pick if its chapter
  // disappears from one read and then returns in another.
  useLayoutEffect(() => {
    if (scope && desk && heldChapter && !listedNow) setDropped({ scope, chapterId: heldChapter });
  }, [scope, desk, heldChapter, listedNow]);
  const chapterListed = listedNow && !(dropped?.scope === scope && dropped.chapterId === heldChapter);
  const lostChapter = desk !== null && heldChapter !== '' && !chapterListed;
  const lostChapterFeedback = unconfirmed ? 'lostUnconfirmedChapter' : chapters.length ? 'lostChapter' : 'noChapter';
  const chapterFeedback = lostChapter ? lostChapterFeedback
    : outcome && 'feedback' in outcome && outcome.feedback === 'noChapter' ? 'noChapter' : null;
  useAlertAnnouncement(retained.shown && chapterFeedback ? deskFeedback[chapterFeedback][language] : null);
  const draft: Draft = { ...retained.value, chapterId: heldChapter === '' ? deskChapter : chapterListed ? heldChapter : '' };
  const roles = startingRoles(desk?.chapters.find(row => row.id === draft.chapterId));
  const roleProblem = draft.initialRole && !roles.includes(draft.initialRole)
    ? t('This starting role is no longer available. Choose another role.')
    : draft.initialRole === 'steward' && !draft.unitId ? t('Choose one unit in this campaign for the committee member.') : null;
  // The list shows one chapter, as the website's does: the chapter in the
  // form (picked, else the open chapter, else the first listed). The read
  // returns every chapter the officer presides over or administers, and an
  // organization-wide President presides over all of them, so the list
  // mixed every chapter's invitations
  // (BUG-UNIONGROUND-PHONE-INVITATIONS-LIST-HOLDS-OTHER-CHAPTERS-20261125).
  // It keeps the read's newest-first order.
  const listChapter = draft.chapterId || deskChapter;
  // #14087: count people for display, but page the original reader rows.
  const chapterRows = useMemo(() => (desk?.items ?? []).filter((row) =>
    row.chapterId ? row.chapterId === listChapter : chapters.length <= 1), [desk, listChapter, chapters.length]);
  const listed = useMemo(() => invitationPersonRows(chapterRows.map((row) => ({
    ...row, normalizedEmail: row.email,
  }))), [chapterRows]);
  const currentRows = useRef(listed);
  useLayoutEffect(() => { currentRows.current = listed; }, [listed]);
  const activeRevoke = pendingRevoke !== null
    && scope !== null
    && pendingRevoke.scope === scope
    && desk !== null
    && listed.some((row) => row.id === pendingRevoke.invitation.id
      && row.chapterId === pendingRevoke.invitation.chapterId
      && invitationIsActionable(invitationDisplayStatus(row, Date.now())))
    ? pendingRevoke
    : null;
  // Said without the name or address: a sentence handed to VoiceOver cannot be
  // taken back when the phone locks. The question stands on the invited person's
  // own row, and its button names them for a screen reader that moves there.
  useAlertAnnouncement(activeRevoke ? t('Revoke this invitation?') : null, activeRevoke?.invitation.id);
  const fullPage = currentRead?.fullPages.has(listChapter);
  const canLoadOlder = fullPage && !currentRead?.expanded;
  const loadingOlder = canLoadOlder && expandHistory && !loadError;
  const olderError = canLoadOlder && expandHistory && loadError ? t(loadError) : null;
  useAlertAnnouncement(olderError, reload);
  // With several chapters, a pick the desk no longer lists, or after any pick
  // (so recovering a lost pick onto the one chapter left still has words to
  // say), a line under Invitations names the chapter shown and its count;
  // after a pick the count is spoken to both screen readers, never on load.
  const listChapterName = chapters.find((chapter) => chapter.id === listChapter)?.name ?? '';
  const listLineFor = (chapter: string) => (chapters.length > 1 || lostChapter || picks > 0) && listChapterName
    ? t(listed.length === 1 ? 'Showing {count} invitation for {chapter}.' : 'Showing {count} invitations for {chapter}.', { count: listed.length, chapter })
    : '';
  const listLine = listLineFor(listChapterName);
  // Drawn with the chapter's name; said without it, so it is no live region.
  useResultCountAnnouncement(String(picks), listLine, listLineFor(t('this campaign')));
  // Only in the chapter it belongs to, whatever the desk now lists; a row
  // with no chapter (never sent by the current read) shows on a one-chapter list.
  const shownRowNotice = rowNotice && (rowNotice.chapterId === listChapter || (rowNotice.chapterId === '' && chapters.length <= 1)) ? rowNotice : null;
  const inlineRowNotice = shownRowNotice?.outcome?.tone === 'error' && listed.some(({ id }) => id === shownRowNotice.invitationId)
    ? shownRowNotice : null;

  useEffect(() => {
    if (!scope) return;
    const visit = visitRef.current;
    const request = ++listRequestRef.current;
    let current = true;
    setLoadError(null);
    setSetupFor(null);
    const limit = expandHistory ? INVITATION_HISTORY_MAX : INVITATION_HISTORY_FIRST;
    void loadChapterInvitations(writer, limit, {
      onRefusal: (error) => { revokeVisit(visit, error); },
    })
      .then((next) => {
        if (!current || !mounted.current || visitRef.current !== visit || listRequestRef.current !== request) return;
        // #15250: the Admin's and President's own rows only, before the leadership check.
        const filtered = advisorWide === undefined
          ? filterInvitationDeskByLeadership(leadershipInvitationScope(next), leadershipRef.current)
          : { desk: advisorDesk(next, { organizationWide: advisorWide, chapterId: advisorChapter }), hasUnmatched: false };
        const fullPages = fullHistoryPages(next.items, filtered.desk, limit);
        setLoaded({ scope, desk: filtered.desk, expanded: expandHistory, fullPages });
        if (filtered.hasUnmatched && refreshMembershipsRef.current) {
          const syncKey = `${scope}|${reload}`;
          if (syncAttemptedRef.current !== syncKey) {
            syncAttemptedRef.current = syncKey;
            void refreshMembershipsRef.current({
              onRefusal: (error) => { revokeVisit(visit, error); },
            }).catch((error: unknown) => {
              if (isReadRefusal(error)) revokeVisit(visit, error);
            });
          }
        }
      })
      .catch(async (error: unknown) => {
        if (!current || !mounted.current || visitRef.current !== visit) return;
        const failure = deskLoadFailure(error);
        const refused = isReadRefusal(error)
          || failure === 'Your account doesn’t have access to this invitation list.'
          || failure === 'Sign in again to view invitations.'
          || failure === 'The invitation service refused this request.';
        if (refused) {
          revokeVisit(visit, error);
          if (organizationAdmin && organizationID && userID && failure === 'Your account doesn’t have access to this invitation list.') {
            // A list refusal alone cannot establish why. Only the separate
            // organization-wide read can confirm the first-chapter case.
            const adminScope = await withReadDeadline(loadMobileAdminChapterScope()).catch(() => null); // swallow-ok: a failed follow-up keeps the original refusal.
            if (!current || !mounted.current || visitRef.current !== visit) return;
            if (adminScope?.scope === 'organization' && adminScope.chapters.length === 0) {
              setSetupFor({ organizationID, userID });
            }
          }
          return;
        }
        if (listRequestRef.current !== request) return;
        // A refused desk read retires the held form; a lost one keeps it.
        refuseHeld.current(error);
        setLoadError(failure);
      });
    return () => { current = false; };
  }, [reload, organizationAdmin, organizationID, userID, scope, expandHistory, writer, revokeVisit, setLoadError, advisorWide, advisorChapter]);

  // The session as the officer pressed the button, and whether it is still
  // this screen's and the app's account.
  function capture(): InvitationSession | null {
    const held = currentSession.current;
    return held?.access_token && held.user?.id ? { access_token: held.access_token, user: { id: held.user.id } } : null;
  }
  function stillCurrent(initiating: InvitationSession): boolean {
    return mounted.current && currentSession.current?.user?.id === initiating.user.id;
  }

  function change(patch: Partial<Draft>) {
    // Tooling ledger 924 (b): pressing the chapter already selected changes
    // nothing, so it keeps the message on screen and writes no draft.
    if (patch.chapterId !== undefined && patch.chapterId === draft.chapterId && Object.keys(patch).length === 1) return;
    if (patch.chapterId !== undefined) {
      setDropped(null);
      if (advisor) patch = { ...patch, initialRole: undefined, unitId: undefined };
    }
    setOutcome(null);
    // The first edit binds the chapter shown beside it: no later desk reload
    // or default change moves typed text to another chapter (#9375).
    retained.set(heldChapter === '' && draft.chapterId !== '' ? { chapterId: draft.chapterId, ...patch } : patch);
  }

  // As Main's clear(), Cancel keeps the officer's chapter choice.
  function cancel() {
    const chapterId = draft.chapterId;
    retained.discard();
    if (chapterId !== deskChapter) retained.set({ chapterId });
    setOutcome(null);
  }

  async function send() {
    if (busy || lostChapter || roleProblem) return;
    if (draft.fullName.trim().length < 1 || draft.fullName.trim().length > 160) {
      setOutcome({ tone: 'error', text: 'Add the name of the person you are inviting.' });
      return;
    }
    if (!EMAIL.test(draft.email.trim())) {
      setOutcome({ tone: 'error', text: 'Check the name and email address, then try again.' });
      return;
    }
    if (!draft.chapterId) {
      setOutcome({ tone: 'error', feedback: 'noChapter' });
      return;
    }
    const initiating = capture();
    const initiatingVisit = visitRef.current;
    if (!initiating || !stillCurrent(initiating)) {
      setOutcome({ tone: 'error', text: 'Your session ended. Sign in again, then try again.' });
      return;
    }
    // The attempt carries its chapter from the first press on.
    if (heldChapter !== draft.chapterId) retained.set({ chapterId: draft.chapterId });
    // One attempt at a time, held through an unmount; from an unconfirmed
    // send this is the officer's deliberate Send again, to the same chapter.
    const attempt = retained.begin();
    if (!attempt) return;
    const { chapterId } = attempt.value;
    setSendAttempt((value) => value + 1);
    setOutcome(null);
    // Ledger 1027 (1): the row result shown when this send began. A resend or
    // revoke that settles while the send runs keeps its own, newer result.
    const rowNoticeAtSend = rowNotice;
    try {
      await sendChapterInvitation(initiating, attempt.value);
      attempt.settle('done');
      if (!mounted.current || visitRef.current !== initiatingVisit) return;
      void haptics.success();
      // As before, the officer's chapter choice stays for the next invitation.
      if (chapterId !== deskChapter) retained.set({ chapterId });
      if (scope !== null) setReceipt({ scope, chapterId, attempt: sendAttempt + 1 });
      // Tooling ledger 924 (a): an earlier resend or revoke result would read
      // as the result of this send above the reloaded list.
      setRowNotice((current) => (current === rowNoticeAtSend ? null : current));
      setReload((value) => value + 1);
    } catch (error) {
      const uncertain = error instanceof ChapterInvitationError && error.code === 'unconfirmed';
      attempt.settle(uncertain ? 'uncertain' : { failed: failureText(error) });
    }
  }

  async function act(invitation: ChapterInvitation, action: InvitationAction, initiating: InvitationSession | null, initiatingVisit = visitRef.current, initiatingScope = currentScope.current) {
    if (rowBusy || !initiating || !stillCurrent(initiating) || visitRef.current !== initiatingVisit || currentScope.current !== initiatingScope) return;
    // A native confirmation can outlive a chapter switch or a larger read
    // that folds its invitation into history. Never retarget that action.
    const current = currentRows.current.find(row => row.id === invitation.id && row.chapterId === invitation.chapterId);
    if (!current || !invitationIsActionable(invitationDisplayStatus(current, Date.now()))) return;
    setRowBusy(invitation.id);
    setRowNotice(null);
    try {
      if (action === 'resend') await resendChapterInvitation(initiating, invitation.id);
      else await revokeChapterInvitation(initiating, invitation.id);
      if (!mounted.current || visitRef.current !== initiatingVisit || currentScope.current !== initiatingScope) return;
      void haptics.success();
      setRowNotice({ chapterId: invitation.chapterId, invitationId: invitation.id, outcome: { tone: 'status', text: action === 'resend' ? 'Invitation sent again.' : 'Invitation revoked.' } });
      setReload((value) => value + 1);
    } catch (error) {
      if (!mounted.current || visitRef.current !== initiatingVisit || currentScope.current !== initiatingScope) return;
      setRowNotice({
        chapterId: invitation.chapterId,
        invitationId: invitation.id,
        outcome: rowFailure(action, error),
      });
      setReload((value) => value + 1);
    } finally {
      if (mounted.current && visitRef.current === initiatingVisit) setRowBusy(null);
    }
  }

  function confirmRevoke(invitation: ChapterInvitation) {
    // Captured when Revoke is pressed: a controlled confirmation bound to this
    // scope/visit disappears synchronously on grant loss, account change or refusal.
    const initiating = capture();
    if (!initiating || !stillCurrent(initiating) || !scope) return;
    setPendingRevoke({ scope, visit: visitRef.current, invitation, initiating });
  }

  const when = (value: string | null, chapterId: string): string | null => {
    const instant = parseDatabaseTimestamp(value);
    if (!instant) return null;
    const viewerTime: string | null = formatZoneInstant(instant, language, viewerZone, regionalFormats);
    const chapterZone: string | null = groupZones.released && groupZones.chapters.some((chapter) => chapter.chapterId === chapterId)
      ? zoneForGroup(groupZones, { chapterId }) : null;
    const chapterTime: string | null = chapterZone && chapterZone !== viewerZone
      ? formatZoneInstant(instant, language, chapterZone, regionalFormats) : null;
    return chapterTime && viewerTime && chapterTime !== viewerTime ? `${viewerTime} · ${chapterTime}` : viewerTime;
  };
  // #12808 (#13549): the pill holds the state word only; its
  // time, which can carry two zones, sits under it as plain text so it never
  // wraps inside the 12 pt capsule. The row reads its status once (`shown`).
  const statusParts = (invitation: ChapterInvitation, shown: InvitationStatus): { word: string; detail: string | null } | null => {
    if (shown === 'pending') {
      const stamp = when(invitation.expiresAt, invitation.chapterId);
      return { word: t('Pending'), detail: stamp ? t('Link works until {when}', { when: stamp }) : null };
    }
    if (shown === 'accepted') return { word: t('invitation.status.accepted'), detail: when(invitation.acceptedAt, invitation.chapterId) };
    if (shown === 'revoked') return { word: t('Revoked'), detail: when(invitation.revokedAt, invitation.chapterId) };
    if (shown === 'delivery_failed') return { word: t('Delivery failed'), detail: null };
    if (shown === 'accepting') return { word: t('Being accepted'), detail: null };
    if (shown === 'superseded') return { word: t('Reissued'), detail: null };
    if (shown === 'expired') return { word: t('Expired'), detail: null };
    return null;
  };
  const inputStyle = [styles.input, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }];
  const outcomeView = (value: Outcome, detail?: string) => (value
    ? <Body accessibilityRole={value.tone === 'error' ? 'alert' : undefined} style={value.tone === 'error' ? { color: theme.destructive } : undefined}>{'feedback' in value ? deskFeedback[value.feedback][language] : t(value.text)}{detail ? ` ${detail}` : null}</Body>
    : null);
  const receiptChapter = receipt?.scope === scope && receipt.attempt === sendAttempt
    ? chapters.find((chapter) => chapter.id === receipt.chapterId)
    : undefined;
  const formOutcome: Outcome = unconfirmed
    ? { tone: 'error', text: 'We could not confirm this invitation was sent. Check the invitations below first; sending it again does not send a second one while it is pending.' }
    : outcome ?? (retained.failed ? { tone: 'error', text: retained.failed as NativeUiKey } : null)
      ?? (receiptChapter && !busy ? { tone: 'status', text: 'If that address can be invited, the invitation is on its way.' } : null);
  const receiptDetail = formOutcome?.tone === 'status' && receiptChapter && receiptChapter.id !== draft.chapterId
    ? t('Campaign: {chapter}', { chapter: receiptChapter.name })
    : undefined;
  const heldDraftChapter = retained.shown && preferredChapter && heldChapter !== '' && heldChapter !== preferredChapter && chapterListed
    ? chapters.find((chapter) => chapter.id === heldChapter)?.name ?? null
    : null;
  const heldDraftNotice = !heldDraftChapter ? null
    : (busy || unconfirmed) ? t('Campaign: {chapter}', { chapter: heldDraftChapter })
    : (retained.value.fullName.trim() !== '' || retained.value.email.trim() !== '')
      ? t('Your unsent invitation draft is for {chapter}.', { chapter: heldDraftChapter })
      : null;
  const formNotice = <>
    {heldDraftNotice ? <Body>{heldDraftNotice}</Body> : null}
    {lostChapter ? outcomeView({ tone: 'error', feedback: lostChapterFeedback }) : null}
    {outcomeView(formOutcome, receiptDetail)}
    {unconfirmed && retained.failed ? outcomeView({ tone: 'error', text: retained.failed as NativeUiKey }) : null}
  </>;

  return (
    <Screen>
      {relay}
      {/* The pinned title row shows this name translated (app/feature/[key].tsx); the
          same words here are hidden by Heading, in either language. */}
      <Heading>{catalogLabel(title)}</Heading>
      {needsFirstChapter ? <>
        <StateMessage title={firstChapterSetupCopy[language].title} body={`${invitationSetupIntro[language]} ${firstChapterSetupCopy[language].directions}`} compact fitWords />
        <Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} />
      </> : initialLoadMessage ? <Card>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{initialLoadMessage}</Body>
        <Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} />
      </Card> : desk === null ? <StateMessage loading title={t('Loading invitations')} body={t('Getting the invitations for your campaign.')} /> : <>
        {/* Only the form waits on the holder; the list, Resend and Revoke stay. */}
        {!retained.shown ? <Card>
          <Heading level={3}>{t('Invite a worker')}</Heading>
          {retained.checkFailed ? <SavedWorkCheckFailed /> : <Body muted>{t('Loading your work')}</Body>}
        </Card> : <Card><View {...reveal.block} style={styles.form}>
          <Heading level={3}>{t('Invite a worker')}</Heading>
          <Body muted>{t('They get an email with a link to set up their account.')}</Body>
          {/* #12809 (ios-admin-015, android-admin-005, android-admin-243): every
              field and choice group has one visible label in one style, above
              its control; the email field shows an example address. */}
          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Full name')}</Text>
            <TextInput {...reveal.fieldFor('name')} accessibilityLabel={t('Full name')} value={draft.fullName} onChangeText={(fullName) => change({ fullName })}
              keyboardAppearance={theme.appearance} maxLength={160} editable={!frozen} style={inputStyle} />
          </View>
          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Email')}</Text>
            <TextInput {...reveal.fieldFor('email')} accessibilityLabel={t('Email')} value={draft.email} onChangeText={(email) => change({ email })} placeholder={t('name@email.org')}
              placeholderTextColor={theme.quietForeground} keyboardAppearance={theme.appearance} maxLength={254} editable={!frozen}
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={inputStyle} />
          </View>
          {/* #12780 (ios-admin-013): the campaign choices had no visible label while
              Invitation language below did; both groups now say what they choose. */}
          {chapters.length > 1 || (lostChapter && !unconfirmed) ? <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Campaign')}</Text> : null}
          {advisor && (chapters.length > 1 || (lostChapter && !unconfirmed)) ? <AdvisorChoice label={t('Campaign')} options={chapters}
            value={draft.chapterId} busy={frozen || rowBusy !== null} choose={chapterId => { setPicks(n => n + 1); change({ chapterId }); }} />
            : chapters.length > 1 || (lostChapter && !unconfirmed) ? <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Campaign')}>
            {chapters.map((chapter) => (
              <Button fitWords keepPill key={chapter.id} label={chapter.name} selected={draft.chapterId === chapter.id} variant={draft.chapterId === chapter.id ? 'primary' : 'secondary'} disabled={frozen || rowBusy !== null} disabledReason={unconfirmed ? t('Check the invitations') : t('Wait for the current action to finish.')} onPress={() => { if (chapter.id !== draft.chapterId) setPicks((value) => value + 1); change({ chapterId: chapter.id }); }} />
            ))}
          </View> : chapters[0] ? <Body muted>{chapters[0].name}</Body> : null}
          {advisor && draft.chapterId ? <>
            <Body muted>{t('Invite a worker or give a starting role. Starting roles require two-step sign-in.')}</Body>
            <Body muted>{roles.map(id => t(roleNames[id])).join(' · ')}</Body>
            <AdvisorChoice label={t('Starting role')} value={draft.initialRole ?? 'member'} busy={frozen}
              options={[{ id: 'member', name: t('Worker') }, ...roles.map(id => ({ id, name: t(roleNames[id]) }))]}
              choose={id => change({ initialRole: roles.find(role => role === id), unitId: undefined })} />
            {draft.initialRole === 'steward' && roles.includes('steward') ? <AdvisorUnit key={draft.chapterId} chapter={draft.chapterId}
              busy={frozen} unit={draft.unitId} choose={unitId => change({ unitId })} /> : null}
          </> : null}
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Invitation language')}</Text>
          <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Invitation language')}>
            {LANGUAGES.map(([value, label]) => (
              <Button key={value} label={label} selected={draft.locale === value} variant={draft.locale === value ? 'primary' : 'secondary'} disabled={frozen} disabledReason={unconfirmed ? t('Check the invitations') : t('Wait for the current action to finish.')} onPress={() => change({ locale: value })} />
            ))}
          </View>
          {!reveal.docked && formNotice}
          <ActionsWithDock reveal={reveal} notice={heldDraftNotice || lostChapter || formOutcome || (unconfirmed && retained.failed) ? formNotice : null} style={styles.actions}>
            {unconfirmed ? <Button label={t('Check the invitations')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setReload((value) => value + 1)} /> : null}
            <Button label={unconfirmed ? t('Send again') : t('Send invitation')} busy={busy} disabled={Boolean(roleProblem) || (lostChapter && unconfirmed)} disabledReason={lostChapter && unconfirmed ? deskFeedback.lostUnconfirmedChapter[language] : roleProblem ?? undefined} onPress={() => { void send(); }} />
            {unconfirmed ? <Button label={t('Cancel')} variant="quiet" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={cancel} /> : null}
          </ActionsWithDock>
        </View></Card>}
        <Heading level={2}>{t('Invitations')}</Heading>
        {listLine ? <Body muted>{listLine}</Body> : null}
        {inlineRowNotice ? null : outcomeView(shownRowNotice?.outcome ?? null)}
        {olderError ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{olderError}</Body>
          : loadError ? <Body style={{ color: theme.destructive }}>{t('Invitations could not be refreshed.')}</Body> : null}
        {listed.length === 0 ? <Body muted>{t('No invitations yet.')}</Body> : listed.map((invitation) => {
          const shown = invitationDisplayStatus(invitation, Date.now());
          const actionable = invitationIsActionable(shown) && Boolean(invitation.email);
          // #15592: an empty address is a person who deleted their account, or
          // (#15601) an invitation nobody accepted, a year after it ended.
          const name = invitation.email ? invitation.fullName || invitation.email
            : t(invitation.fullName === 'Name removed' ? 'Name removed' : 'Deleted account');
          const status = statusParts(invitation, shown);
          return (
            <Card key={invitation.id}>
              <Heading level={3}>{name}</Heading>
              {invitation.fullName && invitation.email ? <Body muted>{invitation.email}</Body> : null}
              {/* #12808 (android-admin-007, android-vp-256, ios-admin-235, ios-vp-185): the
                  invitation's state is a pill on its tone, not a second grey line like the email. */}
              {status ? <StatusPill label={status.word} tone={invitationTone(shown)} /> : null}
              {status?.detail ? <Body muted>{status.detail}</Body> : null}
              {invitation.earlierInvitations.length > 0 ? (
                <InvitationHistory name={name} earlier={invitation.earlierInvitations} renderRow={(row) => {
                  const state = invitationDisplayStatus(row, Date.now());
                  const past = statusParts(row, state);
                  const date = when(row.createdAt, row.chapterId);
                  return <View key={row.id} style={styles.field}>
                    {row.email ? <Body muted>{row.email}</Body> : null}
                    {past ? <StatusPill label={past.word} tone={invitationTone(state)} /> : null}
                    <Body muted>{date ? t('Invited {date}', { date }) : t('Invitation date unavailable')}</Body>
                  </View>;
                }} />
              ) : null}
              {inlineRowNotice?.invitationId === invitation.id ? outcomeView(inlineRowNotice.outcome) : null}
              {actionable ? activeRevoke?.invitation.id === invitation.id ? <View style={styles.field}>
                <Body>{t('Revoke this invitation?')}</Body>
                <Body muted>{t('The link stops working. You can invite the person again later.')}</Body>
                <View style={styles.actions}>
                  <Button
                    label={t('Revoke invitation')}
                    accessibilityLabel={t('Confirm revoking the invitation to {name}', { name })}
                    variant="danger"
                    busy={rowBusy === invitation.id}
                    disabled={rowBusy !== null}
                    disabledReason={t('Wait for the current action to finish.')}
                    onPress={() => {
                      const target = activeRevoke;
                      setPendingRevoke(null);
                      void act(target.invitation, 'revoke', target.initiating, target.visit, target.scope);
                    }}
                  />
                  <Button
                    label={t('Cancel')}
                    variant="secondary"
                    disabled={rowBusy !== null}
                    disabledReason={t('Wait for the current action to finish.')}
                    onPress={() => setPendingRevoke(null)}
                  />
                </View>
              </View> : <View style={styles.actions}>
                <Button label={t('Resend')} accessibilityLabel={t('Resend the invitation to {name}', { name })} variant="secondary" busy={rowBusy === invitation.id} disabled={rowBusy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void act(invitation, 'resend', capture()); }} />
                {/* #12821 (android-admin-241, android-vp-254): Revoke ends the link for
                    good, so it is the destructive style, not a twin of Resend. It stays
                    on expired invitations, as on the website, and asks in a controlled
                    confirmation bound to the current scope (#14474). */}
                <Button label={t('Revoke')} accessibilityLabel={t('Revoke the invitation to {name}', { name })} variant="destructive" disabled={rowBusy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => confirmRevoke(invitation)} />
              </View> : null}
            </Card>
          );
        })}
        {canLoadOlder ? <Button label={t('Load older invitations')} variant="secondary" busy={loadingOlder} onPress={() => {
          if (expandHistory) {
            setLoadError(null);
            setReload((value) => value + 1);
          } else setHistoryScope(scope);
        }} /> : null}
        {currentRead?.expanded && fullPage
          ? <Body muted>{t('History shows up to 100 recent invitations per campaign.')}</Body> : null}
      </>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  field: { gap: spacing.sm },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
});
