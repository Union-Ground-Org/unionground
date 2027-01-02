import { ReasonedPressable } from '../components/ReasonedPressable';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation, useBusinessSubjectState } from '../lib/useBusinessWriter';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useBusinessWriter, useBusinessState, useBusinessRequests } from '../lib/useBusinessWriter';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { AccessibilityInfo, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from '../components/Text';

import { DockedActions } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { ConfirmSheet, type ConfirmQuestion } from '../components/ConfirmSheet';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, type SearchFieldInput } from '../components/ui';
import {
  canAdministerChapterMemberships,
  chapterMembershipTargetReady,
  classifyMembershipFailure,
  completionStillCurrent,
  describeMembershipOutcome,
  DIRECTORY_MAX_PAGES,
  directoryReadIsCurrent,
  loadMoreIsContinuation,
  mergeDirectoryPages,
  MOBILE_CHAPTER_ROLES,
  retainedMemberSelection,
  type MembershipOutcomeKind,
  type MobileAdminChapter,
  type MobileAdminScope,
  type MobileChapterRole,
  type MobileChapterUnit,
  type MobileDirectoryCursor,
  type MobileDirectoryMember,
} from '../lib/chapterAdministration';
import { chapterMembershipCopyFor } from '../lib/chapterAdministrationCopy';
import { directoryRoleText, officeRoleNames, plainRoleName } from '../lib/directoryRoleCopy';
import { AdminRemovalReceipt, DirectoryRoleTools, type SelfRemoval } from './DirectoryRoleTools';
import { nativeUiText } from '../lib/nativeUiCopy';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { withReadDeadline } from '../lib/readDeadline';
import { memberChapters } from '../services/directoryRoles';
import { haptics } from '../services/haptics';
import { useMemberNavigationLabels, useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { AdminApprovals, type GrantOffer } from './AdminApprovals';
import { MemberDirectoryExport } from './MemberDirectoryExport';
import {
  grantMobileChapterMembership,
  loadMobileAdminChapterScope,
  type MobileDirectoryPage,
  loadMobileChapterUnits,
  loadMobileStewardUnitAssignment,
  revokeMobileChapterMembership,
  searchMobileAdminMemberDirectory,
  setMobileChapterRole,
} from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { NativeUnitSettingsEditor } from './NativeUnitSettings';
import { ActingOfficers } from './ActingOfficers';
import { AssigningSteward, FormsWithoutStewardCard } from './FormsWithoutStewardCard';
import { NativeChapterTimeZones } from './NativeGroupTimeZones';

import { typeface } from '../theme/typeface';
import { parseString, useKeptDraftState } from '../lib/keptDrafts';

// Where the last press was: its answer stands there, not at the top of a page
// the person has scrolled away from (#15943).
type OutcomePlace = 'page' | 'search' | 'more' | 'grant' | 'revoke' | 'role-grant' | 'role-revoke';

const parseMobileChapterRole = (stored: unknown): MobileChapterRole | undefined => MOBILE_CHAPTER_ROLES.find((role) => role === stored);
// While an audited change is in flight the target is frozen. A selection that
// could move under a running request would let the generic success notice
// appear beside a person, campaign, or role that is not the one the database
// recorded.
function ChipRow<Item extends { id: string; label: string }>({ label, items, selected, onSelect, empty, disabled = false, wait }: {
  label: string;
  items: Item[];
  selected: string;
  onSelect: (id: string) => void;
  empty: string;
  wait: string;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
      {disabled && items.length > 0 ? <Body muted>{wait}</Body> : null}
      {items.length === 0 ? <Body muted>{empty}</Body> : (
        <View style={styles.wrap}>
          {items.map((item) => (
            <ReasonedPressable
              key={item.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: selected === item.id, disabled }}
              accessibilityLabel={`${label}: ${item.label}`}
              disabled={disabled} disabledReason={wait} reasonShown
              onPress={() => { if (!disabled) onSelect(item.id); }}
              style={({ pressed }) => [styles.chip, {
                backgroundColor: selected === item.id ? theme.primary : theme.secondary,
                opacity: disabled && selected !== item.id ? 0.55 : pressed ? 0.82 : 1,
              }]}
            >
              <Text style={[styles.chipText, { color: selected === item.id ? theme.primaryForeground : theme.secondaryForeground }]}>{item.label}</Text>
            </ReasonedPressable>
          ))}
        </View>
      )}
    </>
  );
}

/**
 * Membership administration is deliberately explicit, exactly as the web desk
 * is: an administrator names the person, names the campaign, and each button
 * is one audited RPC against that pair. Nothing here infers a target from the
 * current hat or the selected campaign, and nothing is applied locally before
 * the database has agreed to it.
 */
export function ChapterMembershipsScreen() {
  const { fontScale } = useWindowDimensions();
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const searchReveal = block('member-directory-search', { dock: true });
  // #16151: the press on a chapter without a Steward leads to the member search,
  // the first step; the chapter and the role below are chosen already.
  const searchInput = useRef<SearchFieldInput | null>(null);
  const revealSearch = searchReveal.field.ref;
  const searchField = useCallback((node: SearchFieldInput | null) => { searchInput.current = node; revealSearch(node); }, [revealSearch]);
  const [assigning, setAssigning] = useState('');
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const theme = useTheme();
  const { dashboard, memberLanguage, mode, chapterRoles, organizationRoles, organizationID } = useApp();
  const language = (memberLanguage ?? dashboard?.member.language) === 'es' ? 'es' : 'en';
  // Membership administration reads the real directory and writes audited
  // rows. The preview origin has neither, and inventing a roster under an
  // audited control would be the one fixture this screen must never show.
  const live = mode === 'authenticated';
  const authorized = live && canAdministerChapterMemberships(chapterRoles, organizationRoles);
  const approvalsOn = useMemberOrganizationSwitchRead('features.admin_desk.two_person_rule', false) === true;
  const grantRef = useRef<View>(null);
  const router = useRouter();
  // A request for an export is shown by the approval list, read again here.
  const [asked, setAsked] = useBusinessDraftState(0);
  const [offer, setOffer] = useBusinessDraftState<GrantOffer | null>(null);
  const { chapterTerm, worksiteTerm } = useMemberNavigationLabels({ chapter: language === 'en' && authorized });
  const copy = chapterMembershipCopyFor(language, chapterTerm);
  // #13874 area 14: what a button held by another action in flight says under it.
  const wait = nativeUiText(language)('Wait for the current action to finish.');
  // Said in place of a name.
  const somebody = nativeUiText(language)('this person');
  const [scope, setScope] = useBusinessDraftState<MobileAdminScope | null>(null);
  const [scopeState, setScopeState] = useBusinessDraftState<'loading' | 'ready' | 'error'>('loading');
  const [scopeRevision, setScopeRevision] = useBusinessDraftState(0);
  // #15131: the typed search, chapter and role survive a return to the
  // foreground (kept by the feature route). The chosen member is not kept: it
  // belongs to search results the new screen has not read yet.
  const [query, setQuery] = useKeptDraftState('chapter-memberships.query', '', parseString);
  // The rows, cursor and depth on screen belong to `submittedQuery`, the
  // query that was actually searched; `query` is the draft in the field. A
  // draft that differs from the submitted query cannot be continued with the
  // submitted query's cursor, and a post-mutation refresh re-reads the
  // submitted query, never the draft.
  const [submittedQuery, setSubmittedQuery] = useBusinessDraftState<string | null>(null);
  const [members, setMembers] = useBusinessDraftState<MobileDirectoryMember[]>([]);
  const [nextCursor, setNextCursor] = useBusinessDraftState<MobileDirectoryCursor | null>(null);
  const [pagesLoaded, setPagesLoaded] = useBusinessDraftState(0);
  // Every directory read carries the sequence it started under; a read that
  // finishes after a newer one started installs nothing.
  const readSequence = useRef(0);
  const [userID, setUserID] = useBusinessDraftState('');
  const [chapterID, setChapterID] = useKeptDraftState('chapter-memberships.chapter', '', parseString);
  const [role, setRole] = useKeptDraftState<MobileChapterRole>('chapter-memberships.role', 'steward', parseMobileChapterRole);
  const [unitID, setUnitID] = useBusinessDraftState('');
  const [unitRevision, setUnitRevision] = useBusinessDraftState(0);
  const [unitResult, setUnitResult] = useBusinessDraftState<{ chapterID: string; userID: string; phase: 'loading' | 'ready' | 'error'; units: MobileChapterUnit[]; legacy: boolean }>({ chapterID: '', userID: '', phase: 'loading', units: [], legacy: false });
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [message, setMessage] = useBusinessDraftState<{ tone: 'notice' | 'error'; text: string } | null>(null);
  const [place, setPlace] = useBusinessDraftState<OutcomePlace>('page');
  const [confirmingRevoke, setConfirmingRevoke] = useBusinessDraftState(false);
  const [roleQuestion, setRoleQuestion] = useBusinessDraftState<ConfirmQuestion | null>(null);
  const removeRoleButton = useRef<View | null>(null);
  const [needsRefresh, setNeedsRefresh] = useBusinessSubjectState(organizationID, false);
  const [tools, setTools] = useBusinessDraftState<{ person: MobileDirectoryMember | null } | null>(null);
  const [selfRemoval, setSelfRemoval] = useBusinessDraftState<SelfRemoval | null>(null);
  const bulkButton = useRef<View>(null);
  const offboardButton = useRef<View>(null);
  const returnTo = useRef<'bulk' | 'offboard' | null>(null);
  useEffect(() => {
    if (tools || !returnTo.current) return;
    const opener = returnTo.current;
    const frame = requestAnimationFrame(() => {
      returnTo.current = null;
      const node = (opener === 'offboard' && offboardButton.current) || bulkButton.current;
      if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [tools]);
  // Every outcome below arrives under a button that still holds focus. Each is
  // spoken through the shared queue, to VoiceOver and TalkBack alike, and none is
  // a live region: the line can hold a name. The owner identity is the selected
  // person, so changing the target or leaving the screen cancels anything still
  // pending.
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`chapter-memberships:${userID || 'none'}`);
  const mounted = useRef(true);
  const target = useRef({ userID: '', chapterID: '' });
  target.current = { userID, chapterID };
  useEffect(() => () => { mounted.current = false; }, []);
  const selected = members.find((member) => member.userID === userID) ?? null;
  const chapters: MobileAdminChapter[] = scope?.chapters ?? [];
  const unitResultCurrent = unitResult.chapterID === chapterID && unitResult.userID === userID;
  const units = unitResultCurrent ? unitResult.units : [];
  const unitPhase = unitResultCurrent ? unitResult.phase : 'loading';
  useEffect(() => {
    setUnitID('');
    if (!authorized || !chapterID || role !== 'steward') return undefined;
    let active = true;
    setUnitResult({ chapterID, userID, phase: 'loading', units: [], legacy: false });
    void Promise.all([loadMobileChapterUnits(chapterID), userID ? loadMobileStewardUnitAssignment(userID, chapterID) : Promise.resolve(null)]).then(([choices, assignment]) => {
      if (active) setUnitResult({ chapterID, userID, phase: 'ready', units: choices, legacy: assignment?.legacyChapterCoverage === true });
    }).catch(() => { if (active) setUnitResult({ chapterID, userID, phase: 'error', units: [], legacy: false }); });
    return () => { active = false; };
  }, [authorized, chapterID, userID, role, unitRevision, setUnitID, setUnitResult]);

  // #15873: which chapters the chosen person belongs to, read again after every
  // change. Until it answers, or when it fails, their home chapter stands in.
  const [held, setHeld] = useBusinessDraftState<{ userID: string; chapters: string[] } | null>(null);
  useEffect(() => {
    setHeld(null);
    if (!authorized || !userID) return undefined;
    let active = true;
    void memberChapters(writer, userID).then((ids) => { if (active) setHeld({ userID, chapters: ids }); })
      .catch(() => { /* swallow-ok: the home chapter from the directory row stands in, and the server still decides every grant */ });
    return () => { active = false; };
  }, [authorized, userID, unitRevision, writer, setHeld]);

  function report(kind: MembershipOutcomeKind, name: string) {
    const next = describeMembershipOutcome(kind, copy, name);
    setMessage(next);
    // Drawn with the person's name; said without it, on both systems.
    queueAnnouncement(describeMembershipOutcome(kind, copy, somebody).text);
  }

  useEffect(() => {
    if (!authorized) { setScopeState('ready'); return () => undefined; }
    let active = true;
    setScopeState('loading');
    void withReadDeadline(loadMobileAdminChapterScope()).then((next) => {
      if (!active) return;
      setScope(next);
      // With several chapters none is chosen for the administrator: the first of
      // the list is seldom the one meant, and every button here changes it.
      setChapterID((current) => (next?.chapters ?? []).some((chapter) => chapter.id === current)
        ? current
        : next?.chapters.length === 1 ? next.chapters[0]!.id : '');
      setScopeState('ready');
    }).catch(() => {
      if (active) setScopeState('error');
    });
    return () => { active = false; };
  }, [authorized, scopeRevision, setScopeState, setScope, setChapterID]);

  // Read the directory from the first page, following the cursor for as many
  // pages as `depth` names (bounded), so a refresh after a mutation shows the
  // same reach the administrator had paged to. The chosen person is kept only
  // if the re-read still holds them; nobody is retargeted silently.
  // Read `forQuery` from its first page, following the cursor for as many
  // pages as `depth` names (bounded), so a refresh after a mutation shows the
  // same reach the administrator had paged to. Returns false, installing
  // nothing, when a newer read started meanwhile. The chosen person is kept
  // only if the re-read still holds them; nobody is retargeted silently.
  async function readDirectory(forQuery: string, depth: number): Promise<boolean> {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const startedSequence = ++readSequence.current;
    let cursor: MobileDirectoryCursor | null = null;
    let collected: MobileDirectoryMember[] = [];
    let pages = 0;
    do {
      const page: MobileDirectoryPage = await withReadDeadline(searchMobileAdminMemberDirectory(forQuery, cursor));
      if (!ticket.isCurrent() || !directoryReadIsCurrent({ startedSequence, currentSequence: readSequence.current })) return false;
      collected = mergeDirectoryPages(collected, page.members);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < Math.min(depth, DIRECTORY_MAX_PAGES));
    setSubmittedQuery(forQuery);
    setMembers(collected);
    setNextCursor(cursor);
    setPagesLoaded(pages);
    setUserID((current) => retainedMemberSelection(collected, current));
    setNeedsRefresh(false);
    return true;
  }

  // Editing the field makes the draft a different query from the one the
  // rows belong to: the cursor is no longer a continuation of anything the
  // operator can see, so Load more is withdrawn until Search runs again.
  function editQuery(next: string) {
    setQuery(next);
    if (submittedQuery !== null && next.trim() !== submittedQuery) setNextCursor(null);
  }

  async function search() {
    await operate('search', async () => {
    if (busy) return;
    const forQuery = query.trim();
    setMessage(null);
    setPlace('search');
    try {
      if (await readDirectory(forQuery, 1)) setConfirmingRevoke(false);
    } catch {
      report('search-error', '');
    }

    });
  }

  // The next page under the cursor the last page handed back, for the query
  // that produced it. The list is bounded; past the bound the operator is
  // asked to narrow the search.
  async function loadMore() {
    await operate('more', async () => {
    if (busy || !loadMoreIsContinuation({ draft: query, submitted: submittedQuery, cursor: nextCursor })) return;
    if (submittedQuery === null || nextCursor === null) return;
    setPlace('more');
    if (pagesLoaded >= DIRECTORY_MAX_PAGES) { report('directory-limit', ''); return; }
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return;
    const startedSequence = ++readSequence.current;
    setMessage(null);
    try {
      const page = await withReadDeadline(searchMobileAdminMemberDirectory(submittedQuery, nextCursor));
      if (!ticket.isCurrent() || !directoryReadIsCurrent({ startedSequence, currentSequence: readSequence.current })) return;
      setMembers((current) => mergeDirectoryPages(current, page.members));
      setNextCursor(page.nextCursor);
      setPagesLoaded((current) => current + 1);
      if (page.nextCursor === null && pagesLoaded + 1 >= DIRECTORY_MAX_PAGES) report('directory-limit', '');
    } catch {
      report('search-error', '');
    }

    });
  }

  function confirmRoleChange(granting: boolean) {
    const roleName = copy.roleNames[role];
    const run = () => {
      void (granting
        ? act('role-grant', async () => {
          await setMobileChapterRole(writer, userID, chapterID, role, true, unitID);
          if (role === 'steward') setAssigning((held) => held === chapterID ? '' : held);
        }, 'role-granted', 'refused-role', 'unconfirmed-role')
        : act('role-revoke', () => setMobileChapterRole(writer, userID, chapterID, role, false), 'role-revoked', 'refused-role', 'unconfirmed-role'));
    };
    const unitName = granting && role === 'steward' ? units.find((unit) => unit.id === unitID)?.name : null;
    const action = granting ? copy.grantRole : copy.revokeRole;
    const effect = copy.confirmRoleBody(roleName, granting);
    setRoleQuestion({
      title: action, danger: !granting, confirm: action, cancel: copy.cancel, run, opener: granting ? grantRef : removeRoleButton,
      lines: [copy.confirmRoleTitle(selected?.fullName ?? '', roleName, granting), effect, ...(unitName ? [`${copy.unitLabel}: ${unitName}`] : [])],
      spoken: `${copy.confirmRoleTitle(somebody, roleName, granting)} ${effect}`,
    });
  }

  async function refreshAccepted() {
    await operate('refresh', async () => {
      const ticket = requests.capture();
      if (await checkBusinessContinuation(writer, ticket.isCurrent) !== 'current') return;
      try {
        if (await readDirectory(submittedQuery ?? '', Math.max(1, pagesLoaded))) {
          setUnitID('');
          setUnitRevision((revision) => revision + 1);
          setMessage(null);
        }
      } catch { if (ticket.isCurrent()) report('refresh-failed', ''); }
    });
  }

  async function act(
    key: 'grant' | 'revoke' | 'role-grant' | 'role-revoke',
    work: () => Promise<void>,
    success: MembershipOutcomeKind,
    // A refusal kind, or how to name it from the refusal (#14933 line 1).
    refused: MembershipOutcomeKind | ((failure: unknown) => MembershipOutcomeKind),
    unconfirmed: MembershipOutcomeKind,
  ) {
    await operate(key, async () => {
    if (busy || needsRefresh || !chapterMembershipTargetReady(userID, chapterID)) return;
    const startedFor = { userID, chapterID };
    const name = selected?.fullName ?? '';
    const depth = Math.max(1, pagesLoaded);
    // The refresh re-reads the result set the rows belong to, never the draft.
    const forQuery = submittedQuery ?? '';
    setMessage(null);
    setPlace(key);
    // An outcome is announced only for the target it was started for, on a
    // screen that is still here; a completion that arrives after either
    // changed says nothing rather than announcing success for someone else.
    const ticket = requests.capture();
    const current = () => ticket.isCurrent() && completionStillCurrent({ startedFor, current: target.current, mounted: mounted.current });
    try {
      await work();
      setNeedsRefresh(true);
      if (!current()) return;
      setUnitID('');
      setConfirmingRevoke(false);
      report(success, name);
      const proof = await checkBusinessContinuation(writer, current);
      if (proof === 'changed') return;
      if (proof === 'unavailable') { report('stale', name); return; }
      void haptics.success();
      // The database has agreed, so the rows on screen are now stale: a
      // removed role would still read as granted, and a worker whose last
      // visible membership just ended would stay selectable. A directory
      // read that fails afterwards does not undo the recorded change, so it
      // reports staleness rather than the mutation failure.
      try {
        await readDirectory(forQuery, depth);
      } catch {
        if (current()) report('stale', name);
      }
    } catch (failure) {
      if (!current()) return;
      if (key === 'role-grant' && role === 'admin' && approvalsOn && failure instanceof Error
        && 'hint' in failure && failure.hint === 'admin-approval-required') {
        setOffer({ targetUserId: userID, chapterId: chapterID, name });
        return;
      }
      if (classifyMembershipFailure(failure) === 'refused') {
        report(typeof refused === 'function' ? refused(failure) : refused, name);
        return;
      }
      // The transport failed after the request may have reached the
      // database: the change may exist. Say so, then TRY to re-read the
      // directory; the message never claims the re-read happened, and a
      // re-read that fails is reported as exactly that.
      report(unconfirmed, name);
      if (await checkBusinessContinuation(writer, current) !== 'current') return;
      try {
        await readDirectory(forQuery, depth);
      } catch {
        if (current()) report('refresh-failed', name);
      }
    } finally {
      if (mounted.current) {  if (await checkBusinessContinuation(writer, current) === 'current') setUnitRevision((current) => current + 1); }
    }

    });
  }

  if (!live) {
    return <Screen><StateMessage title={copy.title} body={copy.previewBody} /></Screen>;
  }
  if (!authorized) {
    return <Screen><StateMessage title={copy.deniedTitle} body={copy.deniedBody} /></Screen>;
  }
  if (selfRemoval) {
    return <AdminRemovalReceipt receipt={selfRemoval} language={language} close={() => {
      setSelfRemoval(null);
      setScopeState('loading');
      setScopeRevision(revision => revision + 1);
    }} />;
  }
  if (scopeState === 'loading') {
    return <Screen><StateMessage loading title={copy.loadingTitle} body={copy.loadingBody} /></Screen>;
  }

  if (scopeState === 'error') {
    return <Screen>
      <Heading fitWords>{copy.title}</Heading>
      <Notice fitWords>{copy.scopeError}</Notice>
      <Button label={copy.retryScope} variant="secondary" fitWords onPress={() => setScopeRevision((value) => value + 1)} />
    </Screen>;
  }

  const approvals = approvalsOn && writer.userId && <AdminApprovals
    key={JSON.stringify([writer.userId, organizationID, chapterRoles, organizationRoles, asked])}
    chapters={chapters} chapterTerm={chapterTerm} grantRef={grantRef} offer={offer} close={() => setOffer(null)} />;
  if (scope?.scope === 'organization' && chapters.length === 0) {
    return <Screen>
      <Heading fitWords>{copy.title}</Heading>
      {approvals}
      <StateMessage title={copy.noChaptersTitle} body={copy.noChaptersBody} compact fitWords />
      <NativeChapterTimeZones key={`zones-${organizationID}`} chapterId={null} chapterTerm={chapterTerm} worksiteTerm={worksiteTerm} />
    </Screen>;
  }

  const orgAdmin = organizationRoles.includes('admin') && scope?.scope === 'organization' && writer.userId;
  const t = directoryRoleText(language, chapterTerm);
  const toolsHint = busy ? wait : needsRefresh ? copy.staleDirectory : '';
  function openTools(person: MobileDirectoryMember | null) {
    setConfirmingRevoke(false);
    setMessage(null);
    setPlace('page');
    setTools({ person });
  }
  const roleNames: Record<string, string> = { ...copy.roleNames, ...officeRoleNames(t), vp: copy.unscopedVpLabel };
  // The answer names "this chapter": it goes when another person or chapter is chosen.
  function retarget() {
    setMessage(null);
    setConfirmingRevoke(false);
  }
  const stale = needsRefresh && (busy === null || busy === 'refresh');
  function outcome(at: OutcomePlace) {
    if (at !== place) return null;
    return <>
      {message && !(stale && message.text === copy.staleDirectory) ? (
        // It can hold a name: no live region, or TalkBack could say it. The queue speaks on both systems.
        <View accessibilityRole={message.tone === 'error' ? 'alert' : 'text'}>
          {message.tone === 'error'
            ? <Body style={{ color: theme.destructive }}>{message.text}</Body>
            : <Body>{message.text}</Body>}
        </View>
      ) : null}
      {stale ? <><Body>{copy.staleDirectory}</Body><Button label={copy.refresh} variant="secondary" busy={busy === 'refresh'} disabled={busy !== null} disabledReason={wait} onPress={() => { void refreshAccepted(); }} /></> : null}
    </>;
  }
  if (orgAdmin && organizationID && tools) {
    return <DirectoryRoleTools key={JSON.stringify([orgAdmin, organizationID, tools.person?.userID])}
      person={tools.person} members={members} chapters={chapters} organizationId={organizationID} approvalsOn={approvalsOn}
      language={language} chapterTerm={chapterTerm} close={() => {
        returnTo.current = tools.person ? 'offboard' : 'bulk';
        setTools(null);
      }}
      onSelfRemoval={receipt => {
        // Never reuse a directory read under the old organization grant.
        readSequence.current++;
        setScope(null);
        setTools(null);
        setMembers([]);
        setSubmittedQuery(null);
        setNextCursor(null);
        setPagesLoaded(0);
        setUserID('');
        setChapterID('');
        setNeedsRefresh(false);
        setSelfRemoval(receipt);
      }}
      invalidate={() => setNeedsRefresh(true)} refresh={refreshAccepted} />;
  }
  const targetReady = chapterMembershipTargetReady(userID, chapterID);
  // it), so Remove role says so before it is pressed, as on the website.
  const memberHint = busy === null && !needsRefresh && !targetReady ? copy.chooseMemberFirst : undefined;
  const belongs = targetReady && (held?.userID === userID ? held.chapters.includes(chapterID) : selected?.chapterID === chapterID);
  const alreadyMember = belongs && selected
    ? copy.alreadyMember(selected.fullName, chapters.find((chapter) => chapter.id === chapterID)?.name ?? chapterID) : undefined;
  const searchHelp = query.trim().length === 1 ? copy.searchTooShort : null;
  const searchButton = <Button
    label={busy === 'search' ? copy.searching : copy.search}
    variant="secondary"
    busy={busy === 'search'}
    disabled={busy !== null || searchHelp !== null}
    // The search rule is already written beside the field; a wait is not.
    disabledReason={busy !== null ? wait : searchHelp ?? undefined}
    disabledReasonInline={busy !== null}
    onPress={() => { void search(); }}
  />;
  return (
    <Screen>
      {relay}
      <Heading fitWords>{copy.title}</Heading>
      <Body muted>{copy.subtitle}</Body>
      {approvals}
      {orgAdmin && organizationID && <Button label={t('batch.start')} variant="secondary" fitWords focusRef={bulkButton}
        disabled={!!toolsHint} disabledReason={toolsHint} onPress={() => openTools(null)} />}
      {outcome('page')}
      <FormsWithoutStewardCard chapters={chapters} revision={message} busy={busy !== null}
        choose={(id) => { setChapterID(id); setRole('steward'); retarget(); setAssigning(id); searchInput.current?.focus(); }} />
      <Card>
        {scope && scope.scope === 'chapter' ? <Body muted>{copy.chapterScopeBoundary}</Body> : null}
        <AssigningSteward chapter={assigning === chapterID && role === 'steward' ? chapters.find((chapter) => chapter.id === assigning)?.name : undefined} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.searchLabel}</Text>
        <View {...searchReveal.block} style={styles.actions}>
          <TextInput
            {...searchReveal.field}
            ref={searchField}
            accessibilityLabel={copy.searchLabel}
            keyboardAppearance={theme.appearance}
            value={query}
            onChangeText={editQuery}
            placeholder={fontScale >= 1.3 ? '' : copy.searchPlaceholder}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
          />
          <View {...searchReveal.hiddenWhileDocked} style={styles.actions}>
            {searchButton}
            {searchHelp && !searchReveal.docked ? <Body muted>{searchHelp}</Body> : null}
          </View>
          <DockedActions docked={searchReveal.docked} notice={searchHelp ? <Notice>{searchHelp}</Notice> : null}>
            {searchButton}
          </DockedActions>
        </View>
        {outcome('search')}
        {submittedQuery !== null && query.trim() !== submittedQuery ? <Body muted>{copy.resultsFor(submittedQuery)}</Body> : null}
        {nextCursor !== null ? (
          <>
            <Body muted>{copy.membersTruncated}</Body>
            <Button
              label={busy === 'more' ? copy.loadingMore : copy.loadMore}
              variant="secondary"
              busy={busy === 'more'}
              disabled={busy !== null}
              disabledReason={wait}
              onPress={() => { void loadMore(); }}
            />
          </>
        ) : null}
        {outcome('more')}
        {submittedQuery !== null ? <ChipRow wait={wait}
          label={copy.memberLabel}
          items={members.map((member) => ({ id: member.userID, label: member.fullName }))}
          selected={userID}
          onSelect={(id) => { setUserID(id); retarget(); }}
          empty={copy.membersEmpty}
          disabled={busy !== null}
        /> : null}
        {selected ? (
          <Body muted>{copy.memberContext(
            selected.chapterName || selected.chapterID || copy.noHomeChapter,
            selected.roles.length ? selected.roles.map((item) => roleNames[item] ?? plainRoleName(item)).join(', ') : copy.noRoles,
          )}</Body>
        ) : null}
        {orgAdmin && organizationID && selected && <Button fitWords variant="destructive" focusRef={offboardButton}
          label={t('exit.for', { name: selected.fullName })}
          disabled={!!toolsHint || selected.userID === writer.userId}
          disabledReason={toolsHint || t('exit.self')} onPress={() => openTools(selected)} />}
        <ChipRow wait={wait}
          label={copy.chapterLabel}
          items={chapters.map((chapter) => ({ id: chapter.id, label: chapter.name }))}
          selected={chapterID}
          onSelect={(id) => { setChapterID(id); retarget(); }}
          empty={copy.chaptersEmpty}
          disabled={busy !== null}
        />
      </Card>
      <Card>
        <Heading level={3}>{copy.memberLabel}</Heading>
        {/* UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
            ios-admin-239, ios-admin-021): the card was a heading over two
            disabled buttons. It now says what to do first, both buttons give
            that reason, and Revoke takes the destructive style (the filled
            danger style stays for its confirmation). */}
        {memberHint ? <Body muted>{memberHint}</Body> : null}
        {alreadyMember ? <Body muted>{alreadyMember}</Body> : null}
        <View style={styles.actions}>
          <Button
            label={busy === 'grant' ? copy.working : copy.grantMembership}
            disabled={busy !== null || needsRefresh || !targetReady || belongs}
            disabledReason={memberHint ?? alreadyMember}
            disabledReasonInline={false}
            onPress={() => {
              void act('grant', () => grantMobileChapterMembership(writer, userID, chapterID), 'granted', 'refused-membership', 'unconfirmed-membership');
            }}
          />
          {outcome('grant')}
          <Button
            label={copy.revokeMembership}
            variant="destructive"
            disabled={busy !== null || needsRefresh || !targetReady}
            disabledReason={memberHint}
            disabledReasonInline={false}
            onPress={() => {
              setConfirmingRevoke(true);
              queueAnnouncement(copy.confirmRevokeTitle(somebody));
            }}
          />
        </View>
        {confirmingRevoke ? (
          <View accessibilityRole="alert" style={styles.actions}>
            <Heading level={3}>{copy.confirmRevokeTitle(selected?.fullName ?? '')}</Heading>
            <Body muted>{copy.confirmRevokeBody}</Body>
            <Button
              label={busy === 'revoke' ? copy.working : copy.confirmRevoke}
              variant="danger"
              busy={busy === 'revoke'}
              disabled={busy !== null || needsRefresh}
              disabledReason={busy !== null ? wait : copy.staleDirectory}
              onPress={() => {
                void act('revoke', () => revokeMobileChapterMembership(writer, userID, chapterID), 'revoked', 'refused-membership', 'unconfirmed-membership');
              }}
            />
            <Button label={copy.cancel} variant="quiet" disabled={busy !== null} disabledReason={wait} onPress={() => setConfirmingRevoke(false)} />
          </View>
        ) : null}
        {outcome('revoke')}
      </Card>
      <Card>
        <Heading level={3}>{copy.roleLabel}</Heading>
        <Body muted>{copy.roleBoundary}</Body>
        <ChipRow wait={wait}
          label={copy.roleLabel}
          items={MOBILE_CHAPTER_ROLES.map((item) => ({ id: item, label: copy.roleNames[item] }))}
          selected={role}
          // The answer names no role: it goes when another one is chosen.
          onSelect={(id) => { setRole(id as MobileChapterRole); setMessage(null); }}
          empty={copy.noRoles}
          disabled={busy !== null}
        />
        {role === 'steward' && chapterID !== '' && <>
          {unitPhase === 'loading' && <Body muted>{copy.unitsLoading}</Body>}
          {unitPhase === 'error' && <><Body>{copy.unitsUnavailable}</Body><Button label={copy.reloadUnits} variant="secondary" disabled={busy !== null} disabledReason={wait} onPress={() => setUnitRevision((current) => current + 1)} /></>}
          {unitPhase === 'ready' && <>
            {unitResult.legacy && <><Body>{copy.legacyCoverage}</Body><Body muted>{copy.unitReplaces}</Body></>}
            <Body muted>{copy.unitHelp}</Body>
            <ChipRow wait={wait} label={copy.unitLabel} items={units.map((unit) => ({ id: unit.id, label: unit.name }))} selected={unitID} onSelect={setUnitID} empty={copy.noUnits} disabled={busy !== null} />
          </>}
        </>}
        <View style={styles.actions}>
          <Button
            label={busy === 'role-grant' ? copy.working : copy.grantRole}
            focusRef={grantRef}
            busy={busy === 'role-grant'}
            disabled={busy !== null || needsRefresh || !targetReady || (role === 'steward' && (unitPhase !== 'ready' || !units.some((unit) => unit.id === unitID)))}
            disabledReason={busy !== null ? wait : needsRefresh ? copy.staleDirectory : !targetReady ? copy.chooseMemberFirst : unitPhase === 'loading' ? copy.unitsLoading : unitPhase !== 'ready' ? copy.unitsUnavailable : copy.unitHelp}
            onPress={() => confirmRoleChange(true)}
          />
          {outcome('role-grant')}
          <Button
            label={busy === 'role-revoke' ? copy.working : copy.revokeRole}
            focusRef={removeRoleButton}
            variant="destructive"
            busy={busy === 'role-revoke'}
            disabled={busy !== null || needsRefresh || !targetReady}
            disabledReason={busy !== null ? wait : needsRefresh ? copy.staleDirectory : copy.chooseMemberFirst}
            onPress={() => confirmRoleChange(false)}
          />
          {outcome('role-revoke')}
        </View>
      </Card>
      <ConfirmSheet question={roleQuestion} onClose={() => setRoleQuestion(null)} />
      {organizationID ? <MemberDirectoryExport key={`contacts-${organizationID}`} organizationId={organizationID} language={language} chapterTerm={chapterTerm}
        chapterId={scope?.scope === 'chapter' ? scope.chapterID : null}
        openImport={orgAdmin ? () => router.push('/feature/chapter-memberships?source=import') : undefined} onAsked={() => setAsked((count) => count + 1)} /> : null}
      <NativeChapterTimeZones key={`zones-${organizationID}`} chapterId={chapterID || null} chapterTerm={chapterTerm} worksiteTerm={worksiteTerm} />
      {chapterID && writer.userId ? <ActingOfficers key={JSON.stringify([writer.userId, organizationID, chapterID, userID])}
        chapterId={chapterID} manage member={selected} blocked={toolsHint} chapterTerm={chapterTerm} /> : null}
      {chapterID ? <NativeUnitSettingsEditor key={chapterID} chapterId={chapterID} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: minimumTouchTarget, borderRadius: radii.pill, paddingHorizontal: spacing.md, justifyContent: 'center' },
  chipText: { fontSize: 14, lineHeight: 18, ...typeface.controlStrong },
  actions: { gap: spacing.sm },
});
