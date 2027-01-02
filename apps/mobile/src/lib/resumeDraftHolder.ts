import type { NoticeAudience } from '../../../../src/lib/noticeAudience.js';
import type { DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { dropTypedText, typedTextLoginChanged } from './typedTextStore';
import type { MeetingDraft } from './chapterMeeting';
import type { NativeLanguage, NativeUiKey } from './nativeUiCopy';
import type { ChannelSetting } from './channelControlsShared';
import { heldWorkText, NO_DISPATCH, type HeldDispatch, type HeldWorkText } from './heldWorkText';
import { ReadDeadlineError } from './readDeadline';
import { isAuthoritativeReadRefusal } from './readRefusal';
import { needsStepUp } from './sessionRestriction';
import { noticeSendHeldForChapter, noticeSendOwnTextState, retireInvalidNoticeSends, retireDepartedNoticeSends, retireNoticeSendForOwnTextDiscard, retirePendingNoticeSends, subscribeNoticeSends } from '../features/noticePendingSend';

// #9240 part 2: only unsent work survives a foreground session check. The
// screens, their context, access gates and fresh reads keep their normal life.
export type MeetingResumeDraft = {
  draft: MeetingDraft;
  defaults: Pick<MeetingDraft, 'startsAt' | 'lengthMinutes' | 'checkIn'>;
  identity: { id: string; code: string; uncertain: boolean } | null;
  warning: NativeUiKey | null;
};
// #14696: a notice may carry a decision guide. The draft keeps the guide as
// typed; an attempt keeps the exact guide it sent, so Send again repeats it.
export type NoticeResumeAttempt = { title: string; body: string; locale: 'en' | 'es'; operationKey: string; warning?: NativeUiKey; guide?: DecisionGuide | null };
export type NoticeResumeDraft = {
  title: string; body: string; locale: 'en' | 'es'; audienceValue: string;
  // The choice as shown, not just its ID. A lost choice must never default
  // to a different audience after a reload or a return to the composer.
  audience?: NoticeAudience;
  needsChoice?: boolean;
  attempt: NoticeResumeAttempt | null; warning: NativeUiKey | null;
  guide?: DecisionGuide | null;
};
export type InvitationResumeDraft = { fullName: string; email: string; locale: NativeLanguage; notice: { code: string; retryAt: string | null } | null };
export type WorkflowResumeDraft = { body: string; selected: string[]; open: boolean; attempt: { payload: string; id: string } | null };
export type ReminderResumeDraft = { open: boolean; date: number; chosen: boolean; note: string; step: null | 'date' | 'time' | 'datetime' };
export type ContactResumeDraft = { open: boolean; editing: boolean; picked: string | null; optIn: boolean | null; organizerID: string | null; version: number | null };
type Drafts = { meeting: MeetingResumeDraft; notice: NoticeResumeDraft; invitation: InvitationResumeDraft;
  workflow: WorkflowResumeDraft; workflowSend: { failed: boolean };
  workflowReminder: ReminderResumeDraft; workflowReminderSend: { failed: boolean; saved: boolean };
  workflowContact: ContactResumeDraft; workflowContactSend: { kind: 'organizer' | 'contact'; failed: boolean; saved: boolean };
  // attempted: a keyword save was dispatched and its answer was lost (ledger
  // 680); keywordOperation: which channel operation a send entry belongs to,
  // so a mute or level receipt never hides a typed keyword (ledger 679).
  channelSettings: { keyword: string; duration: string; attempted?: boolean };
  channelSettingSend: { failed: boolean; saved: Required<ChannelSetting> | null; keywordOperation?: boolean; outcomeUnknown?: boolean; failure?: NativeUiKey } };
type Surface = keyof Drafts;
// #9240 PR A: a new editor names its own surface with a typed token instead of
// adding a field to Drafts. Token entries share the map, the scope checks and
// every retirement below; the identity check in readEntry keeps two
// tokens apart even if they share a name.
declare const retainedValue: unique symbol;
export type RetainedSurface<T> = { readonly name: string; readonly retireOnChapterSwitch?: boolean; readonly [retainedValue]?: T };
// Each token gets its own storage id, so two tokens with one name never share,
// overwrite or block an entry (#9375). Memory only: nothing was ever
// stored under an older id form outside this running app.
let surfaces = 0;
export function defineRetainedSurface<T>(name: string, options?: { retireOnChapterSwitch?: boolean }): RetainedSurface<T> {
  surfaces += 1;
  return Object.freeze({ name: `retained:${name}#${surfaces}`, ...options }) as RetainedSurface<T>;
}
// 'chapter' is the original key. 'organization' keeps the organization and
// drops the chapter slot; 'platform' keeps only the person and roles. Both
// still carry every role set and the chosen hat, and a confirmed chapter or
// organization change clears every kind. 'member-chapter' holds work on a
// member's own record; the selected staff hat does not govern that access.
// 'member-organization' is the same for work that also a person without a
// chapter can have (a half-written message).
export type ResumeScopeKind = 'chapter' | 'organization' | 'platform' | 'member-chapter' | 'member-organization';
const SCOPE_KINDS: readonly ResumeScopeKind[] = ['chapter', 'organization', 'platform', 'member-chapter', 'member-organization'];
const outlivesRole = (scope: string | null) => /,"member-(?:chapter|organization)"\]$/.test(scope ?? '');
export type ResumeDraftReads = { dashboard: boolean; memberships: boolean; staff: boolean };
type DraftContext = {
  mode: string;
  session: { user: { id: string } } | null;
  sessionID?: string | null;
  organizationID: string | null;
  dashboard?: { member: { chapterID?: string | null } } | null;
  chapterMemberships?: readonly { chapterID: string; organizationID?: string | null; selected: boolean }[];
  authorizedRoles?: readonly string[];
  chapterRoles?: readonly string[];
  organizationRoles?: readonly string[];
  chosenStaffRole?: string | null;
  assuranceUnavailable?: boolean;
  /** The code is asked for in a session that was open: the same login goes on after it (#17411). */
  secondStepNeeded?: boolean;
  refreshing?: boolean;
  resumeDraftReads?: ResumeDraftReads;
};
export type ResumeDraftKey<S extends Surface> = { id: string; scope: string; surface: S };
export type ResumeDraftEntry<S extends Surface> = { key: ResumeDraftKey<S>; value: Drafts[S]; pending: boolean };
export type RetainedDraftKey<T> = { id: string; scope: string; surface: RetainedSurface<T> };
// restored: a refused send put these words back after the person had left.
export type RetainedDraftEntry<T> = { key: RetainedDraftKey<T>; value: T; pending: boolean; restored?: true };
type Entry = ResumeDraftEntry<'meeting'> | ResumeDraftEntry<'notice'> | ResumeDraftEntry<'invitation'> | ResumeDraftEntry<'workflow'> | ResumeDraftEntry<'workflowSend'> | ResumeDraftEntry<'channelSettings'> | ResumeDraftEntry<'channelSettingSend'> | ResumeDraftEntry<'workflowReminder'> | ResumeDraftEntry<'workflowReminderSend'> | ResumeDraftEntry<'workflowContact'> | ResumeDraftEntry<'workflowContactSend'> | RetainedDraftEntry<unknown>;

const entries = new Map<string, Entry>();
// A screen left during a send keeps its words out of the readable map. Only
// the same attempt may put them back, even if the same key becomes active
// again after sign-out, a role change, or a newer draft that was discarded.
const withdrawn = new Map<string, symbol>();
const archivedEntries = new Map<number, { entry: Entry; archivedAt: number }>();
const ARCHIVE_LIMIT = 12;
let archiveSequence = 0;
const listeners = new Set<() => void>();
let person: string | null = null;
let sessionLineage: string | null = null;
let boundScope: string | null = null;
// The same scopes for the words of a closed sheet (sheetWordsAreHeld); a
// refused read or a role change leaves none until the next confirmed answer.
let boundScopes: readonly (string | null)[] = [];
// #15526: the one replacement login that keeps the drafts. The password
// sign-in the app asks a PIN session for ends that login and starts another
// for the same person; that is the only reason they had to sign in again, so
// what they typed waits as it does through a session check. Only the login
// that sign-in made, or one that arrives for the same person while it runs,
// counts. Any other new login, the same person's included, still drops it all.
let stepUp: { person: string; from: string; to: string | null } | null = null;
export function beginStepUpLogin(userID: string, from: string | null): { finish(to: string | null): void } {
  const own = from ? { person: userID, from, to: null as string | null } : null;
  stepUp = own;
  return {
    finish(to) {
      if (stepUp !== own || !own) return;
      if (to && sessionLineage === own.from) own.to = to;
      else stepUp = null;
    },
  };
}
// A bound chapter or organization scope; a person alone (organization not yet
// read) binds neither, so a membership answer then is a first answer.
let boundPlace = false;
// A bound chapter scope: the only move the provider answers with a reload.
let boundChapterScope = false;
// The active scope of every kind, or null while a check is unresolved.
let activeScopes: readonly (string | null)[] | null = null;
const isActive = (scope: string) => activeScopes?.includes(scope) === true;
let boundOrganization: string | null = null;
let boundChapter: string | null = null;
// #9369 NO-ANSWER latch: set (own text hidden) until a confirmed full answer
// clears it. A failure that got any answer at all sets it again and can only
// add concealment; the two client-made failures below never set it and never
// clear it. Clearing happens only in syncResumeDraftContext on a confirmed,
// non-checking context, which the provider publishes only for its current
// generation and login, so a late answer from a gone instance clears nothing.
let ownTextLatched = true;
let ownTextNoAnswer = false;
// #9459 M1-21, display only: a concealing read failed since the reads were last
// confirmed, with no reply or with a reply that could not be used. A refusal
// that retired the current person's held work stays said through later failures
// (ledger 724) until a confirmed context or another person; one that retired
// nothing gives way to a later failure. It never decides concealment, scope or retirement.
export type ResumeDraftReadFailure = false | 'no-answer' | 'answered' | 'refused';
let readsFailed: ResumeDraftReadFailure = false;
let refusalRetired = false;
export const resumeDraftReadsFailed = (): ResumeDraftReadFailure => readsFailed;

export function noteResumeDraftReadFailure(error: unknown): void {
  const noAnswer = error instanceof ReadDeadlineError
    || (error !== null && typeof error === 'object' && (error as { status?: unknown }).status === 0);
  const nextLatched = noAnswer ? ownTextLatched : true;
  const nextNoAnswer = noAnswer ? true : false;
  const nextFailed: ResumeDraftReadFailure = isAuthoritativeReadRefusal(error) || (readsFailed === 'refused' && refusalRetired) ? 'refused' : noAnswer ? 'no-answer' : 'answered';
  if (nextLatched === ownTextLatched && nextNoAnswer === ownTextNoAnswer && readsFailed === nextFailed) return;
  ownTextLatched = nextLatched;
  ownTextNoAnswer = nextNoAnswer;
  readsFailed = nextFailed;
  publish();
}
let boundMembershipOrganization: string | null | undefined;
const sorted = (roles: readonly string[] = []) => [...new Set(roles)].sort();
const chapterOf = (context: DraftContext) => {
  const selected = context.chapterMemberships?.find((row) => row.selected)?.chapterID ?? null;
  // A confirmed empty membership result is absence, never permission to use
  // the profile's previous chapter. Legacy callers without read facts retain
  // their existing projection; the provider always supplies those facts.
  return context.resumeDraftReads?.memberships === true ? selected : selected ?? context.dashboard?.member.chapterID ?? null;
};

export function resumeDraftReadsConfirmed(context: Pick<DraftContext, 'resumeDraftReads'>): boolean {
  const reads = context.resumeDraftReads;
  return !reads || (reads.dashboard && reads.memberships && reads.staff);
}

function scopeOf(context: DraftContext, kind: ResumeScopeKind = 'chapter'): string | null {
  const chapter = chapterOf(context);
  if (context.mode !== 'authenticated' || !context.session) return null;
  if (kind === 'member-chapter' || kind === 'member-organization') {
    const selectedOrganization = context.chapterMemberships?.find(row => row.selected)?.organizationID;
    const place = kind === 'member-chapter' ? chapter : context.organizationID;
    return context.organizationID && place && (!selectedOrganization || selectedOrganization === context.organizationID)
      ? JSON.stringify([context.session.user.id, context.organizationID, place, kind])
      : null;
  }
  const roles = [sorted(context.authorizedRoles), sorted(context.chapterRoles), sorted(context.organizationRoles), context.chosenStaffRole ?? null];
  if (kind === 'chapter') return context.organizationID && chapter ? JSON.stringify([context.session.user.id, context.organizationID, chapter, ...roles]) : null;
  // A selected chapter of another organization is a stale projection, never
  // an organization scope. The trailing kind keeps every tuple distinct.
  const selectedOrganization = context.chapterMemberships?.find(row => row.selected)?.organizationID;
  if (kind === 'organization' && (!context.organizationID || (selectedOrganization && selectedOrganization !== context.organizationID))) return null;
  return JSON.stringify([context.session.user.id, kind === 'organization' ? context.organizationID : null, null, ...roles, kind]);
}
const scopesOf = (context: DraftContext) => SCOPE_KINDS.map(kind => scopeOf(context, kind));
// One string for the whole bound identity; null when no kind has a scope.
const boundOf = (scopes: readonly (string | null)[]) => scopes.some(scope => scope !== null) ? JSON.stringify(scopes) : null;

// AppProvider calls this before its children render. Do not notify React from
// that render: all owners also consume the changed context. Clearing here
// invalidates old pending tickets before any new owner can read or write.
export function syncResumeDraftContext(context: DraftContext): void {
  // Original-login guards invalidate attempted sends even if a sign-out and
  // replacement login happened while every composer was unmounted. Discard
  // the duplicate resume copy at the same boundary.
  for (const { userID, chapterID } of retireInvalidNoticeSends()) retireNoticeResumeDrafts(userID, chapterID, false);
  const nextPerson = context.session?.user.id ?? null;
  const nextLineage = context.sessionID ?? null;
  if (chapterSwitch && (chapterSwitch.userID !== nextPerson || chapterSwitch.sessionID !== nextLineage)) {
    retireResumeDraftChapterSwitches(chapterSwitch.userID, chapterSwitch.sessionID, false);
  }
  // #16117: Android's last Back ends the app's screen while the app itself
  // goes on. Opened again, a new provider starts without a person until the
  // stored session is read. That is no sign-out: hide everything and judge
  // when the person is known. A sign-out reaches 'signedOut' and still clears.
  if (context.mode === 'booting' && nextPerson === null && person !== null) {
    dropTypedText();
    stepUp = null;
    activeScopes = null;
    ownTextLatched = true; ownTextNoAnswer = false; readsFailed = false; refusalRetired = false;
    return;
  }
  const changedLogin = nextPerson === person && nextLineage !== null && sessionLineage !== null && nextLineage !== sessionLineage;
  const steppedUp = changedLogin && stepUp !== null && stepUp.person === nextPerson && stepUp.from === sessionLineage
    && (stepUp.to === null || stepUp.to === nextLineage);
  const replacedLogin = changedLogin && !steppedUp;
  if (changedLogin || nextPerson !== person) stepUp = null;
  if (changedLogin) typedTextLoginChanged(nextLineage, steppedUp);
  else if (nextPerson !== person) dropTypedText();
  // A send still waiting for its answer under the login that ended has no
  // known outcome, so its words are never brought back as unsent.
  if (steppedUp) for (const [id, entry] of entries) if (entry.pending) entries.delete(id);
  const nextScopes = scopesOf(context);
  const nextScope = boundOf(nextScopes);
  const reads = context.resumeDraftReads;
  if (context.mode === 'authenticated' && nextPerson !== null && nextPerson === person && reads?.memberships === true && context.chapterMemberships) {
    for (const chapter of retireDepartedNoticeSends(nextPerson, context.chapterMemberships)) retireNoticeResumeDrafts(nextPerson, chapter, false);
  }
  const unresolved = !resumeDraftReadsConfirmed(context);
  // AppProvider also uses its MFA screen for a temporary, recoverable check
  // outage. That is not a confirmed scope change; neither is the code asked for
  // in a session that was open (#17411). An MFA challenge without either flag
  // still retires unsent resume drafts.
  // Attempted notices follow their independent outcome/login/departure rule.
  // establishSession sets authenticated before its dashboard read completes.
  // An absent dashboard still means no access read has succeeded, even when
  // refreshing settled on a failure. A loaded but missing scope still retires.
  const checking = context.mode === 'booting' || (context.mode === 'mfaRequired' && (context.assuranceUnavailable === true || context.secondStepNeeded === true))
    || (context.mode === 'authenticated' && (context.dashboard === null || unresolved));
  const checkingSamePerson = checking && nextPerson !== null && nextPerson === person;
  const chapter = chapterOf(context);
  const organizationConfirmed = !reads || (reads.staff && reads.memberships);
  const chapterConfirmed = reads?.memberships !== false;
  const knownScopeChange = (organizationConfirmed && context.organizationID !== null && boundOrganization !== null && context.organizationID !== boundOrganization)
    || (chapterConfirmed && chapter !== null && boundChapter !== null && chapter !== boundChapter)
    || (reads?.memberships === true && chapter === null && boundChapter !== null)
    // A confirmed first chapter after a bound chapterless place (#9375).
    || (reads?.memberships === true && chapter !== null && boundChapter === null && boundPlace)
    // Only once the check is over: until then the provider names no
    // organization at all, also after its reads are confirmed (#16042).
    || (reads !== undefined && !checking && organizationConfirmed && context.organizationID === null && boundOrganization !== null);
  if (person && (nextPerson !== person)) {
    retirePendingNoticeSends(person, false);
  }
  if (nextPerson !== person || replacedLogin) { ownTextLatched = true; ownTextNoAnswer = false; readsFailed = false; refusalRetired = false; }
  if (!unresolved && !checking && nextPerson !== null) { ownTextLatched = false; ownTextNoAnswer = false; readsFailed = false; refusalRetired = false; }
  if (replacedLogin || knownScopeChange || (!checkingSamePerson && (!nextScope || nextPerson !== person))) clearDrafts();
  else if (!checkingSamePerson && nextScope !== boundScope) clearStaffScopedDrafts();
  if (nextPerson !== person || nextLineage !== null) sessionLineage = nextLineage;
  person = nextPerson;
  activeScopes = checking ? null : nextScopes;
  if (!checkingSamePerson) {
    boundScope = nextScope;
    boundScopes = nextScopes;
    boundPlace = nextScopes[0] !== null || nextScopes[1] !== null;
    boundChapterScope = nextScopes[0] !== null;
    boundOrganization = context.organizationID;
    boundChapter = chapter;
    boundMembershipOrganization = context.chapterMemberships?.find(row => row.selected)?.organizationID;
  }
}

export function resumeDraftKey<S extends Surface>(context: DraftContext, surface: S, itemID: string): ResumeDraftKey<S> | null {
  const scope = scopeOf(context);
  return scope ? { id: JSON.stringify([scope, surface, itemID]), scope, surface } : null;
}

export function useResumeDraftKey<S extends Surface>(context: DraftContext, surface: S, itemID: string): ResumeDraftKey<S> | null {
  const scope = scopeOf(context);
  return useMemo(() => scope ? { id: JSON.stringify([scope, surface, itemID]), scope, surface } : null, [scope, surface, itemID]);
}

function publish() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

// #16739: a page can ask whether words of its own went when a role, a place or a
// sign-in ended, or a chapter switch began: never for a save, a discard or an
// emptied field, which end an entry one at a time.
// `waits` counts them: one that stays never hides that another went.
type WordsWatch = { waits: () => number; dropped: boolean };
const wordsWatches = new Set<WordsWatch>();
function dropWords(drop: () => void): void {
  const waiting = [...wordsWatches].filter((watch) => !watch.dropped).map((watch) => ({ watch, before: watch.waits() }));
  drop();
  for (const { watch, before } of waiting) if (watch.waits() < before) watch.dropped = true;
}
export function watchDroppedWords(waits: () => number): { start(): () => void; dropped(): boolean } {
  const watch: WordsWatch = { waits, dropped: false };
  return {
    start() { wordsWatches.add(watch); return () => { wordsWatches.delete(watch); }; },
    dropped: () => watch.dropped,
  };
}

function clearDrafts(): void {
  withdrawn.clear();
  dropWords(() => entries.clear());
  archivedEntries.clear();
  ownTextCache = null;
  archiveCache.clear();
}

export const CHAPTER_SWITCH_HOLD_MS = 20_000;
const noChapterSwitch = { revision: 0, pending: false };
type ChapterSwitch = {
  userID: string;
  sessionID: string;
  snapshot: typeof noChapterSwitch;
  tickets: Map<symbol, ReturnType<typeof setTimeout>>;
};
let chapterSwitch: ChapterSwitch | null = null;
function chapterSwitchFor(userID: string | null | undefined, sessionID: string | null) {
  return chapterSwitch?.userID === userID && chapterSwitch?.sessionID === sessionID ? chapterSwitch : null;
}
export function resumeDraftChapterSwitch(userID: string | null | undefined, sessionID: string | null) {
  return chapterSwitchFor(userID, sessionID)?.snapshot ?? noChapterSwitch;
}

function releaseChapterSwitches(owner: ChapterSwitch, tickets: Iterable<symbol>, notify: boolean) {
  let released = false;
  for (const ticket of tickets) {
    const timer = owner.tickets.get(ticket);
    if (timer === undefined) continue;
    clearTimeout(timer);
    owner.tickets.delete(ticket);
    released = true;
  }
  if (released && owner.tickets.size === 0) {
    owner.snapshot = { ...owner.snapshot, pending: false };
    if (notify) publish();
  }
}

export function retireResumeDraftChapterSwitches(userID: string, sessionID: string | null, notify = true): void {
  const owner = chapterSwitchFor(userID, sessionID);
  if (!owner) return;
  chapterSwitch = null;
  releaseChapterSwitches(owner, owner.tickets.keys(), false);
  if (notify) publish();
}

// A confirmed refresh may release only the tickets that existed when it
// started. An older read must not unlock a newer switch or another login.
export function captureResumeDraftChapterSwitches(userID: string, sessionID: string | null): () => void {
  const owner = chapterSwitchFor(userID, sessionID);
  if (!owner) return () => {};
  const tickets = [...owner.tickets.keys()];
  return () => releaseChapterSwitches(owner, tickets, true);
}

// Opted-in chapter writes lose their old draft and continuation at the
// switch intent, before either the RPC or the provider's new data can land.
export function beginResumeDraftChapterSwitch(userID: string, sessionID: string | null): () => void {
  if (!sessionID || person !== userID || sessionLineage !== sessionID) return () => {};
  const owner: ChapterSwitch = chapterSwitchFor(userID, sessionID)
    ?? { userID, sessionID, snapshot: noChapterSwitch, tickets: new Map() };
  chapterSwitch = owner;
  const ticket = Symbol();
  const finish = () => releaseChapterSwitches(owner, [ticket], true);
  owner.tickets.set(ticket, setTimeout(finish, CHAPTER_SWITCH_HOLD_MS));
  owner.snapshot = { revision: owner.snapshot.revision + 1, pending: true };
  dropWords(() => {
    for (const [id, entry] of entries) {
      const surface = entry.key.surface;
      if (typeof surface !== 'string' && surface.retireOnChapterSwitch) entries.delete(id);
    }
  });
  publish();
  return finish;
}

function clearStaffScopedDrafts(): void {
  withdrawn.clear();
  dropWords(() => {
    for (const [id, entry] of entries) {
      if (!outlivesRole(entry.key.scope)) entries.delete(id);
    }
  });
  archivedEntries.clear();
  ownTextCache = null;
  archiveCache.clear();
}

// A local hat change retires staff work before a late callback can publish.
// A member writing on their own case keeps the same access under either hat.
export function retireResumeDraftScope(userID: string): void {
  if (person !== userID) return;
  clearStaffScopedDrafts();
  activeScopes = activeScopes?.filter(outlivesRole) ?? null;
  boundScopes = boundScopes.filter(outlivesRole);
  publish();
}

function retireAllResumeDraftScopes(userID: string): void {
  if (person !== userID) return;
  clearDrafts(); activeScopes = null; boundScopes = [];
  publish();
}

// A standalone membership answer cannot authorize a new scope using dashboard
// and staff reads from the previous one. Compare with the last bound identity,
// never with a public membership projection that may itself be a fallback.
export function confirmResumeDraftMemberships(userID: string, memberships: NonNullable<DraftContext['chapterMemberships']>): boolean {
  if (person !== userID) return false;
  const selected = memberships.find(row => row.selected);
  const moved = (selected?.chapterID ?? null) !== boundChapter
    || (boundMembershipOrganization !== undefined && selected?.organizationID !== undefined
      && selected.organizationID !== boundMembershipOrganization);
  // Any confirmed move from a bound chapter or organization place retires
  // every draft, a chapterless officer's first chapter included (#9375).
  if (boundPlace && moved) retireAllResumeDraftScopes(userID);
  // A change is reported only from a bound chapter scope, as on Main: the
  // provider answers a report by clearing its read facts and reloads only from
  // a previous chapter, so a first chapter reported here would leave every
  // editor hidden with no read in flight (#9375).
  return boundChapterScope && moved;
}

export function retireRefusedResumeDraftScope(userID: string, error: unknown, read: keyof ResumeDraftReads = 'memberships'): void {
  if (person !== userID || !isAuthoritativeReadRefusal(error) || needsStepUp(error)) return;
  readsFailed = 'refused';
  refusalRetired = true;
  if (read === 'memberships') retireAllResumeDraftScopes(userID);
  else {
    // A sibling dashboard/staff read does not answer who owns a case. Hide
    // its drafts until the case is verified again; staff retirement is unchanged.
    clearStaffScopedDrafts();
    activeScopes = null; boundScopes = [];
    publish();
  }
}

// A complete, successful membership answer can retire attempted work even
// if another read fails. Selection changes and read refusals cannot.
export function confirmPendingNoticeMemberships(userID: string, memberships: NonNullable<DraftContext['chapterMemberships']>): void {
  if (person !== userID) return;
  retireDepartedNoticeSends(userID, memberships, chapters => {
    for (const chapter of chapters) retireNoticeResumeDrafts(userID, chapter, false);
    publish();
  });
}

// One read, write and settle path for named and token surfaces alike.
type AnyKey = { id: string; scope: string; surface: Surface | RetainedSurface<unknown> };
function readEntry(key: AnyKey | null): Entry | null {
  if (!key || !isActive(key.scope)) return null;
  const entry = entries.get(key.id);
  // The surface is part of the key and checked here before narrowing the map.
  return entry?.key.surface === key.surface ? entry : null;
}
function canWrite(key: AnyKey): boolean {
  return isActive(key.scope) && !entries.get(key.id)?.pending;
}
function store(entry: Entry): void {
  withdrawn.delete(entry.key.id);
  entries.set(entry.key.id, entry);
  publish();
}
function settleEntry(current: Entry, next: Entry | null): boolean {
  if (entries.get(current.key.id) !== current) return false;
  if (next) entries.set(current.key.id, next);
  else entries.delete(current.key.id);
  publish();
  return true;
}

export function readResumeDraft<S extends Surface>(key: ResumeDraftKey<S> | null): ResumeDraftEntry<S> | null {
  return readEntry(key) as ResumeDraftEntry<S> | null;
}

export function useResumeDraft<S extends Surface>(key: ResumeDraftKey<S> | null, fresh: boolean): ResumeDraftEntry<S> | null {
  const snapshot = useCallback(() => fresh ? readResumeDraft(key) : null, [key, fresh]);
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export function writeResumeDraft<S extends Surface>(key: ResumeDraftKey<S> | null, value: Drafts[S], pending = false): ResumeDraftEntry<S> | null {
  if (!key || !canWrite(key)) return null;
  const entry: ResumeDraftEntry<S> = { key, value, pending };
  store(entry as Entry);
  return entry;
}

export function retireResumeDraft(key: AnyKey | null): void {
  if (key && entries.delete(key.id)) publish();
}

export function retireNoticeResumeDrafts(userID: string, chapterID: string, notify = true): void {
  let removed = false;
  for (const [id, entry] of entries) {
    if (entry.key.surface !== 'notice') continue;
    const scope = JSON.parse(entry.key.scope) as readonly unknown[];
    if (scope[0] === userID && scope[2] === chapterID) removed = entries.delete(id) || removed;
  }
  // Saving or cancelling an active notice must leave older archived drafts
  // alone. Archive retirement follows the account and chapter scope instead.
  if (removed && notify) publish();
}

export function resumeDraftIsCurrent(entry: ResumeDraftEntry<Surface>, requireActive = false): boolean {
  return entries.get(entry.key.id) === entry && (!requireActive || isActive(entry.key.scope));
}

// #9369: the shell panel's only reader. It returns typed words only while the
// holder is concealing for this same signed-in person after a no-answer
// failure, and it restores no access fact: activeScopes stay null and every
// composer keeps waiting for confirmed reads.
export type OwnHeldText = HeldWorkText & { entry: ResumeDraftEntry<Surface>; canDiscard: boolean; canArchive: boolean };
const NO_OWN_TEXT: readonly OwnHeldText[] = [];
let ownTextCache: { userID: string | null; held: readonly Entry[]; dispatch: string; result: readonly OwnHeldText[] } | null = null;

// #9417: some surfaces keep dispatch in a companion send entry
// under the same scope and item (workflowSend, workflowReminderSend,
// channelSettingSend) and a notice keeps its ticket in noticePendingSend.
// The panel derives its uncertainty line and its receipts from those records,
// never from the text entry alone, and exposes none of their identifiers.
const COMPANION_SEND: Readonly<Record<string, string>> = {
  workflow: 'workflowSend', workflowReminder: 'workflowReminderSend', channelSettings: 'channelSettingSend',
};
const entryFields = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
type OwnTextCompanion = { dispatch: HeldDispatch; sendEntry: Entry | null; notice: { userID: string; chapterID: string | null; operationKey: string | null } | null };
function ownTextCompanion(entry: Entry): OwnTextCompanion {
  const none: OwnTextCompanion = { dispatch: NO_DISPATCH, sendEntry: null, notice: null };
  if (typeof entry.key.surface !== 'string') return none;
  if (entry.key.surface === 'notice') {
    let scope: readonly unknown[];
    try { scope = JSON.parse(entry.key.scope) as readonly unknown[]; } catch { return none; } // swallow-ok: holder-made scope key; a malformed one fails closed to no own text
    const userID = typeof scope[0] === 'string' ? scope[0] : null;
    const chapterID = typeof scope[2] === 'string' ? scope[2] : null;
    const operationKey = entryFields(entryFields(entry.value).attempt).operationKey;
    if (!userID || typeof operationKey !== 'string') return none;
    const notice = { userID, chapterID, operationKey };
    const state = noticeSendOwnTextState(userID, chapterID, operationKey);
    if (!state) return { dispatch: NO_DISPATCH, sendEntry: null, notice };
    return { dispatch: { pending: state.busy, attempted: state.busy || state.outcomeUnknown, receipt: state.confirmed }, sendEntry: null, notice };
  }
  const sendSurface = COMPANION_SEND[entry.key.surface];
  if (!sendSurface) return none;
  let idParts: readonly unknown[];
  try { idParts = JSON.parse(entry.key.id) as readonly unknown[]; } catch { return none; } // swallow-ok: holder-made entry key; a malformed one fails closed to no own text
  if (idParts.length !== 3 || typeof idParts[2] !== 'string') return none;
  const sendEntry = entries.get(JSON.stringify([entry.key.scope, sendSurface, idParts[2]])) ?? null;
  if (!sendEntry || sendEntry.key.surface !== sendSurface || sendEntry.key.scope !== entry.key.scope) return none;
  const sent = entryFields(sendEntry.value);
  // One channel companion serves mute, level and keyword saves; only a send
  // marked as the keyword operation belongs to the keyword row (ledger 679).
  if (entry.key.surface === 'channelSettings' && sent.keywordOperation !== true) return none;
  const receipt = entry.key.surface === 'workflowReminder' ? sent.saved === true
    : entry.key.surface === 'channelSettings' ? sent.saved !== null && sent.saved !== undefined : false;
  // A channel failure the server explicitly answered (or one that never
  // dispatched) settles with outcomeUnknown false and carries no line
  // (#9426); other companions keep the failed-means-attempted rule.
  const attempted = entry.key.surface === 'channelSettings'
    ? sendEntry.pending || (sent.failed === true && sent.outcomeUnknown === true)
    : sendEntry.pending || sent.failed === true;
  return { dispatch: { pending: sendEntry.pending, attempted, receipt }, sendEntry, notice: null };
}

function ownTextVisible(sessionUserID: string | null): boolean {
  return sessionUserID !== null && sessionUserID === person && activeScopes === null && !ownTextLatched && ownTextNoAnswer;
}

export function readOwnHeldText(sessionUserID: string | null): readonly OwnHeldText[] {
  if (!ownTextVisible(sessionUserID)) return NO_OWN_TEXT;
  const held = [...entries.values()];
  const companions = held.map(ownTextCompanion);
  const hasRoom = archivedEntries.size < ARCHIVE_LIMIT;
  const dispatch = JSON.stringify([hasRoom, companions.map((row) => row.dispatch)]);
  if (ownTextCache && ownTextCache.userID === sessionUserID && ownTextCache.dispatch === dispatch && ownTextCache.held.length === held.length
    && ownTextCache.held.every((entry, index) => entry === held[index])) return ownTextCache.result;
  const result: OwnHeldText[] = [];
  held.forEach((entry, index) => {
    if (typeof entry.key.surface !== 'string') return;
    let owner: unknown;
    try { owner = (JSON.parse(entry.key.scope) as readonly unknown[])[0]; } catch { return; } // swallow-ok: holder-made scope key; a malformed one fails closed to no own text
    if (owner !== sessionUserID) return;
    const shown = heldWorkText(entry.key.surface, entry.value, entry.pending, companions[index]!.dispatch);
    // Ledger 681: the panel disables Discard exactly while discardOwnHeldText
    // would refuse it (the entry's own send or its companion is in flight).
    if (shown) result.push({ ...shown, entry: entry as ResumeDraftEntry<Surface>,
      canDiscard: !entry.pending && !companions[index]!.dispatch.pending, canArchive: !shown.uncertain && hasRoom });
  });
  const frozen = result.length ? result : NO_OWN_TEXT;
  ownTextCache = { userID: sessionUserID, held, dispatch, result: frozen };
  return frozen;
}

export function useOwnHeldText(sessionUserID: string | null): readonly OwnHeldText[] {
  const snapshot = useCallback(() => readOwnHeldText(sessionUserID), [sessionUserID]);
  return useSyncExternalStore(subscribe, snapshot, () => NO_OWN_TEXT);
}

// Session memory only, using the holder's existing retirement boundaries. A
// dispatch ticket is never archived; its original reconciliation stays active.
export function archiveOwnHeldText(sessionUserID: string | null, entry: ResumeDraftEntry<Surface>): boolean {
  const row = readOwnHeldText(sessionUserID).find((item) => item.entry === entry);
  if (!row?.canArchive) return false;
  entries.delete(entry.key.id);
  archivedEntries.set(++archiveSequence, { entry: entry as Entry, archivedAt: Date.now() });
  archiveCache.clear();
  publish();
  return true;
}

type ArchiveView = 'recovery' | 'active';
type ArchivedHeldText = HeldWorkText & { id: number; archivedAt: number; canRestore: boolean };
const NO_ARCHIVED_TEXT: readonly ArchivedHeldText[] = [];
const archiveCache = new Map<ArchiveView, readonly ArchivedHeldText[]>();

function archivedText(entry: Entry, sessionUserID: string | null, view: ArchiveView): HeldWorkText | null {
  if (!sessionUserID || sessionUserID !== person || typeof entry.key.surface !== 'string') return null;
  if (view === 'recovery' ? !ownTextVisible(sessionUserID) : !isActive(entry.key.scope)) return null;
  return heldWorkText(entry.key.surface, entry.value, entry.pending);
}

function emptyChannelDraft(entry: Entry | undefined): ResumeDraftEntry<'channelSettings'> | null {
  if (entry?.key.surface !== 'channelSettings' || entry.pending) return null;
  const draft = entry as ResumeDraftEntry<'channelSettings'>;
  return !draft.value.keyword.trim() && !draft.value.attempted ? draft : null;
}

// #11120: the invitation card writes an entry even after both
// fields are cleared and has no Cancel, so an idle blank one is no draft.
function emptyInvitationDraft(entry: Entry | undefined): boolean {
  if (entry?.key.surface !== 'invitation' || entry.pending) return false;
  const { fullName, email, notice } = (entry as ResumeDraftEntry<'invitation'>).value;
  return !fullName.trim() && !email.trim() && notice === null;
}

// #11120: an archived notice has no attempt of its own, but a
// held send from any notice of the same chapter retires every active notice
// draft when it is consumed, so a restored one would be lost.
function noticeChapterBusy(entry: Entry): boolean {
  if (entry.key.surface !== 'notice') return false;
  let scope: readonly unknown[];
  try { scope = JSON.parse(entry.key.scope) as readonly unknown[]; } catch { return true; } // swallow-ok: holder-made scope key; a malformed one fails closed to no restore
  return typeof scope[0] !== 'string' || noticeSendHeldForChapter(scope[0], typeof scope[2] === 'string' ? scope[2] : null);
}

function canRestoreArchived(entry: Entry): boolean {
  const { pending, attempted, receipt } = ownTextCompanion(entry).dispatch;
  const current = entries.get(entry.key.id);
  return (!current || emptyChannelDraft(current) !== null || emptyInvitationDraft(current))
    && !pending && !attempted && !receipt && !noticeChapterBusy(entry);
}

function readOwnHeldArchive(sessionUserID: string | null, view: ArchiveView): readonly ArchivedHeldText[] {
  const cached = archiveCache.get(view);
  const result: ArchivedHeldText[] = [];
  for (const [id, { entry, archivedAt }] of archivedEntries) {
    const shown = archivedText(entry, sessionUserID, view);
    if (shown) result.push({ ...shown, id, archivedAt, canRestore: canRestoreArchived(entry) });
  }
  if (cached && cached.length === result.length && result.every((row, index) =>
    row.id === cached[index]?.id && row.canRestore === cached[index]?.canRestore)) return cached;
  const snapshot = result.length ? result : NO_ARCHIVED_TEXT;
  archiveCache.set(view, snapshot);
  return snapshot;
}

// Restore availability also follows notice sends, which live in their own store.
function subscribeArchive(listener: () => void) {
  const holder = subscribe(listener);
  const notices = subscribeNoticeSends(listener);
  return () => { holder(); notices(); };
}

export function useOwnHeldArchive(sessionUserID: string | null, view: ArchiveView): readonly ArchivedHeldText[] {
  const snapshot = useCallback(() => readOwnHeldArchive(sessionUserID, view), [sessionUserID, view]);
  return useSyncExternalStore(subscribeArchive, snapshot, () => NO_ARCHIVED_TEXT);
}

export function restoreOwnHeldText(sessionUserID: string | null, id: number, view: ArchiveView): boolean {
  const saved = archivedEntries.get(id);
  if (!saved || !archivedText(saved.entry, sessionUserID, view) || !canRestoreArchived(saved.entry)) return false;
  archivedEntries.delete(id);
  archiveCache.clear();
  // A fresh identity keeps callbacks captured before Archive from settling
  // a restored draft. Restoring does not dispatch or confirm anything.
  const current = emptyChannelDraft(entries.get(saved.entry.key.id));
  if (current && saved.entry.key.surface === 'channelSettings') {
    const archived = saved.entry as ResumeDraftEntry<'channelSettings'>;
    // The completed keyword editor may still hold a newer mute duration.
    store({ ...archived, value: { ...archived.value, duration: current.value.duration } });
  } else store({ ...saved.entry });
  return true;
}

// Discard from the own-text view deletes only the exact entry that was
// rendered, never a replacement draft written under the same key, and it
// retires every holder record of that entry with it (#9417):
// the companion send entry here and, for a notice, its noticePendingSend
// ticket by exact operation key. A send still in flight refuses the whole
// discard, as each composer's own Discard does.
export function discardOwnHeldText(entry: ResumeDraftEntry<Surface>): boolean {
  if (entries.get(entry.key.id) !== entry) return false;
  const companion = ownTextCompanion(entry as Entry);
  if (entry.pending || companion.dispatch.pending) return false;
  if (companion.notice && !retireNoticeSendForOwnTextDiscard(companion.notice.userID, companion.notice.chapterID, companion.notice.operationKey)) return false;
  if (entries.get(entry.key.id) !== entry) return false;
  entries.delete(entry.key.id);
  if (companion.sendEntry && entries.get(companion.sendEntry.key.id) === companion.sendEntry) entries.delete(companion.sendEntry.key.id);
  publish();
  return true;
}

// An acknowledgement belongs to this exact attempt, even while the tree is
// gone. A scope change or authoritative retirement makes it a permanent no-op;
// it can neither resurrect old text nor clear a replacement draft.
export function settleResumeDraft<S extends Surface>(entry: ResumeDraftEntry<S>, failed: Drafts[S] | null): boolean {
  return settleEntry(entry as Entry, failed ? { key: entry.key, value: failed, pending: false } as Entry : null);
}

// Typed doors for token surfaces (src/lib/retainedDraft.ts). They use the same
// read, write and settle path as the named surfaces above; no separate rule.
export function useRetainedDraftKey<T>(context: DraftContext, surface: RetainedSurface<T>, itemID: string, kind: ResumeScopeKind): RetainedDraftKey<T> | null {
  const scope = scopeOf(context, kind);
  return useMemo(() => scope ? { id: JSON.stringify([scope, surface.name, itemID]), scope, surface } : null, [scope, surface, itemID]);
}
export function retainedDraftKey<T>(context: DraftContext, surface: RetainedSurface<T>, itemID: string, kind: ResumeScopeKind): RetainedDraftKey<T> | null {
  const scope = scopeOf(context, kind);
  return scope ? { id: JSON.stringify([scope, surface.name, itemID]), scope, surface } : null;
}
export function retainedDraftScopeIsActive(key: RetainedDraftKey<unknown> | null): boolean {
  return key !== null && isActive(key.scope);
}
// Ledger 612: whether a named key's scope is active, so an owner can tell an
// entry that was retired (absent while active) from one the holder only
// conceals while a check is unresolved.
export function resumeDraftScopeIsActive(key: { scope: string } | null): boolean {
  return key !== null && isActive(key.scope);
}
export function readRetainedDraft<T>(key: RetainedDraftKey<T> | null): RetainedDraftEntry<T> | null {
  return readEntry(key) as RetainedDraftEntry<T> | null;
}
export function writeRetainedDraft<T>(key: RetainedDraftKey<T> | null, value: T, pending = false): RetainedDraftEntry<T> | null {
  if (!key || !canWrite(key)) return null;
  const entry: RetainedDraftEntry<T> = { key, value, pending };
  store(entry);
  return entry;
}
export function retainedDraftIsCurrent<T>(entry: RetainedDraftEntry<T>): boolean {
  return entries.get(entry.key.id) === entry;
}

export function withdrawRetainedDraft<T>(entry: RetainedDraftEntry<T>): ((refused: boolean) => void) | null {
  if (!retainedDraftIsCurrent(entry)) return null;
  const { id } = entry.key;
  const attempt = Symbol();
  withdrawn.set(id, attempt);
  settleRetainedDraft(entry, null);
  return (refused) => {
    if (withdrawn.get(id) !== attempt) return;
    withdrawn.delete(id);
    // Like settleRetainedDraft, allow settlement while access is being
    // checked. The holder still conceals the entry until access is confirmed.
    if (refused && !entries.has(id)) store({ ...entry, restored: true });
  };
}

export function settleRetainedDraft<T>(entry: RetainedDraftEntry<T>, failed: T | null): boolean {
  return settleEntry(entry, failed === null ? null : { key: entry.key, value: failed, pending: false });
}
// Changes what is held under a key, also while access is being checked; null
// ends it. Once a retirement above took the entry, a late answer finds nothing.
export function changeRetainedDraft<T>(key: RetainedDraftKey<T>, change: (value: T) => T | null): boolean {
  const entry = entries.get(key.id);
  return entry?.key.surface === key.surface && settleRetainedDraft(entry as RetainedDraftEntry<T>, change(entry.value as T));
}
export function retireRetainedDraft(key: RetainedDraftKey<unknown> | null): void {
  retireResumeDraft(key);
}
/** The same when the server took the record away: words that waited are dropped, not saved.
 *  The page is told once, after its watch is marked, so what it reads then is true. */
export function dropRetainedDraft(key: RetainedDraftKey<unknown> | null): void {
  let removed = false;
  dropWords(() => { removed = key !== null && entries.delete(key.id); });
  if (removed) publish();
}
// #16042: the words a sheet was closed with. Every retirement above ends them.
// Unlike an editor's draft they are not concealed while the session's reads
// are unconfirmed: the sheet then stands over the same page, for the same
// person and place, and closing it must not lose what was typed.
export function sheetWordsAreHeld(key: RetainedDraftKey<unknown> | null): boolean {
  return key !== null && (activeScopes ?? boundScopes).includes(key.scope);
}
export function readSheetWords<T>(key: RetainedDraftKey<T> | null): T | null {
  return key && sheetWordsAreHeld(key) ? (entries.get(key.id)?.value as T | undefined) ?? null : null;
}
export function writeSheetWords<T>(key: RetainedDraftKey<T>, value: T | null): void {
  if (value === null) retireRetainedDraft(key);
  else if (sheetWordsAreHeld(key)) store({ key, value, pending: false });
}
// What was sent after the server refused a reading of the account. The refusal
// ended what waited before; this waits out of sight, and the next good reading
// judges it as it judges everything here.
export function holdThroughRefusal<T>(key: RetainedDraftKey<T>, value: T): void {
  if (activeScopes === null && boundScopes.length === 0 && person !== null && (JSON.parse(key.scope) as unknown[])[0] === person) store({ key, value, pending: false });
}
// The same entry for the code that put it there, also while it is out of sight.
// Never for a screen to show: readSheetWords decides that.
export function keptThroughCheck<T>(key: RetainedDraftKey<T> | null): T | null {
  const entry = key ? entries.get(key.id) : undefined;
  return entry && entry.key.surface === key?.surface ? entry.value as T : null;
}
// Whether anything waits on this surface, in any role: a change of union or
// chapter ends all of it (syncResumeDraftContext).
export function sheetWordsWait(surface: RetainedSurface<unknown>): boolean {
  return [...entries.values()].some((entry) => entry.key.surface === surface);
}
// Whether something on this surface waits that `counts`: for watchDroppedWords.
export function retainedWordsWait<T>(surface: RetainedSurface<T>, counts: (item: string, value: T) => boolean): boolean {
  return [...entries.values()].some((entry) => entry.key.surface === surface
    && counts((JSON.parse(entry.key.id) as string[])[2] ?? '', entry.value as T));
}
export function subscribeResumeDrafts(listener: () => void): () => void {
  return subscribe(listener);
}
