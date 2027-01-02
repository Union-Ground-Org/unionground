import type { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { useEffect, useRef } from 'react';

import { explicitLiveStaffHat } from './featureCatalog';
import type { useApp } from '../state/AppProvider';
import type { NativeUiKey } from './nativeUiCopy';

// + on Home, My work and Campaign, and one tap fans out the things to add. This
// file decides which choices a tab shows and in what order; the tab layout
// draws them (iPhone's menu on iOS 26 and later, the Material FAB menu on
// Android). A choice shows only when the person, in the role they wear, may
// make it and its next step is built (W1, W13): never a choice that does
// nothing. Check in belongs to Campaign and to the worker
// hat, while the campaign's week is open. App feedback is not a thing to
// add: it is its own group, last on every tab, past a thin line. Workplace
// issue (#14666 S3) is the Steward hat's only, shown once the
// tracker's read says it is released. Open a case (#15869, applied Thu Dec 24,
// 2026) is for whoever may open their own case (memberCaseFilingAccess.ts).

export type PlusTab = 'home' | 'work' | 'campaign';
export type PlusChoiceKey = 'task' | 'meeting' | 'reminder' | 'call' | 'issue' | 'case' | 'message' | 'checkin' | 'compass' | 'feedback';

/** The order the record draws, before the screen's usual add moves first. */
export const PLUS_CHOICE_ORDER: readonly PlusChoiceKey[] = ['task', 'meeting', 'reminder', 'call', 'issue', 'case', 'message', 'checkin'];

/** App feedback, always the last choice. */
export const PLUS_FEEDBACK_CHOICE = 'feedback' satisfies PlusChoiceKey;

/**
 * Not things to add: their own group, past a thin line. Ask Compass (a member could find Compass only by the edge swipe)
 * and,
 * last, App feedback.
 */
const PLUS_HELP_CHOICES: readonly PlusChoiceKey[] = ['compass', PLUS_FEEDBACK_CHOICE];

/** The group a choice is drawn in; a thin line separates the groups. */
export function plusChoiceSection(key: PlusChoiceKey): 'add' | 'feedback' {
  return PLUS_HELP_CHOICES.includes(key) ? 'feedback' : 'add';
}

/** Each screen's usual add; Home has none. */
export const PLUS_USUAL_ADD: Readonly<Partial<Record<PlusTab, PlusChoiceKey>>> = { campaign: 'checkin', work: 'task' };

export const PLUS_CHOICE_WORDS = {
  task: 'Task', meeting: 'Meeting', reminder: 'Reminder', call: 'Log a call', issue: 'Workplace issue', case: 'Open an issue', message: 'Message', checkin: 'Check in',
  compass: 'Ask the Guide', feedback: 'App feedback',
} as const satisfies Record<PlusChoiceKey, NativeUiKey>;

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Android's icon and iPhone's SF Symbol for each choice. */
export const PLUS_CHOICE_ICONS: Readonly<Record<PlusChoiceKey, { icon: IconName; systemImage: string }>> = {
  task: { icon: 'checkbox-outline', systemImage: 'checklist' },
  meeting: { icon: 'calendar-outline', systemImage: 'calendar' },
  reminder: { icon: 'alarm-outline', systemImage: 'alarm' },
  call: { icon: 'call-outline', systemImage: 'phone' },
  issue: { icon: 'hammer-outline', systemImage: 'hammer' },
  case: { icon: 'folder-open-outline', systemImage: 'folder.badge.plus' },
  message: { icon: 'chatbubble-outline', systemImage: 'message' },
  checkin: { icon: 'pulse-outline', systemImage: 'waveform.path.ecg' },
  compass: { icon: 'compass-outline', systemImage: 'safari' },
  feedback: { icon: 'chatbox-ellipses-outline', systemImage: 'exclamationmark.bubble' },
};

export type PlusChoicePlace = { key: PlusChoiceKey; usual: boolean };

/**
 * The choices a tab shows, nearest the thumb first: the screen's usual add
 * (marked) when the person may make it, then the rest in the record's order.
 * Check in belongs to Campaign only, where the pulse charts are. Ask Compass and then App feedback, when
 * allowed, come last on every tab, furthest from the thumb. An empty list means the tab shows no +.
 */
export function plusChoicesFor(tab: PlusTab, allowed: ReadonlySet<PlusChoiceKey>): PlusChoicePlace[] {
  const shown = PLUS_CHOICE_ORDER.filter((key) => allowed.has(key) && (key !== 'checkin' || tab === 'campaign'));
  const usual = PLUS_USUAL_ADD[tab];
  const help = PLUS_HELP_CHOICES.filter((key) => allowed.has(key)).map((key): PlusChoicePlace => ({ key, usual: false }));
  if (!usual || !shown.includes(usual)) return [...shown.map((key) => ({ key, usual: false })), ...help];
  return [{ key: usual, usual: true }, ...shown.filter((key) => key !== usual).map((key) => ({ key, usual: false })), ...help];
}

// A reminder belongs to this person, not the chapter or a staff role.
// The shared demo cannot hold a visitor's private reminders, and the bound
// writer's user id must match the signed-in account.
export function reminderScope(app: ReturnType<typeof useApp>, writerUserId: string | null): string | null {
  const { mode, session, dashboard, sessionRestricted, sampleHat, locked, privacyCovered } = app;
  if (mode !== 'authenticated' || !session?.user.id || !writerUserId || writerUserId !== session.user.id
    || dashboard?.member.id !== session.user.id || app.storeDemo || app.assuranceUnavailable
    || app.signOutBusy || sessionRestricted || sampleHat || locked || privacyCovered) return null;
  return JSON.stringify([session.user.id, app.organizationID, dashboard.member.chapterID,
    app.chapterMemberships?.find((entry) => entry.selected)?.chapterID, app.chosenStaffRole, app.authorizedRoles]);
}

/** Staff roles permitted by private.member_can_manage_events to schedule chapter meetings. */
export const MEETING_CHOICE_ROLES: ReadonlySet<string> = new Set(['steward', 'coordinator', 'advisor', 'vp', 'admin']);

export function canScheduleMeetingFromPlus(input: {
  mode: string;
  userID: string | null | undefined;
  sessionRestricted: boolean;
  locked: boolean;
  privacyCovered: boolean;
  organizationID: string | null;
  chapterID: string | null | undefined;
  authorizedRoles?: readonly string[] | null;
  chapterMemberships?: readonly { organizationID?: string | null; chapterID: string; selected?: boolean }[] | null;
}): boolean {
  if (
    input.mode !== 'authenticated'
    || !input.userID
    || input.sessionRestricted
    || input.locked
    || input.privacyCovered
    || !input.organizationID
    || !input.chapterID
  ) return false;
  const activeHat = explicitLiveStaffHat(input.authorizedRoles ?? []);
  if (!activeHat || !MEETING_CHOICE_ROLES.has(activeHat)) return false;
  return (input.chapterMemberships ?? []).some(
    (entry) => entry.selected === true
      && Boolean(entry.organizationID)
      && entry.organizationID === input.organizationID
      && entry.chapterID === input.chapterID,
  );
}

/** Whether the person may log a coordinator case contact from the + chooser (#13762 area 5). */
export function canLogCallFromPlus(input: {
  mode: string;
  userID: string | null | undefined;
  sessionRestricted: boolean;
  locked: boolean;
  privacyCovered: boolean;
  organizationID: string | null;
  chapterID: string | null | undefined;
  authorizedRoles?: readonly string[] | null;
  chapterMemberships?: readonly { organizationID?: string | null; chapterID: string; selected?: boolean }[] | null;
}): boolean {
  if (
    input.mode !== 'authenticated'
    || !input.userID
    || input.sessionRestricted
    || input.locked
    || input.privacyCovered
    || !input.organizationID
    || !input.chapterID
  ) return false;
  if (explicitLiveStaffHat(input.authorizedRoles ?? []) !== 'coordinator') return false;
  return (input.chapterMemberships ?? []).some(
    (entry) => entry.selected === true
      && Boolean(entry.organizationID)
      && entry.organizationID === input.organizationID
      && entry.chapterID === input.chapterID,
  );
}

/** The tab a pathname such as "/messages" names, or null for a pushed screen. */
export function plusTabFor(pathname: string | null | undefined): PlusTab | null {
  const tab = (pathname ?? '').replace(/^\/+|\/+$/g, '');
  return tab === 'home' || tab === 'work' || tab === 'campaign' ? tab : null;
}

// A page in focus that can take a choice in place (Messages opens its
// composer, My work its quick-add sheet in the column in view) registers it
// here; any other tab reaches that page by its link. One stack per choice: a
// case can push a second Messages host over the first (#13600), so
// the newest registration answers and the one under it answers again when it
// goes.
const handlers = new Map<PlusChoiceKey, Array<() => void>>();

/** Register a page's in-place handler; the returned function withdraws exactly this one. */
export function registerPlusChoiceHandler(key: PlusChoiceKey, handler: () => void): () => void {
  const stack = handlers.get(key) ?? [];
  stack.push(handler);
  handlers.set(key, stack);
  return () => {
    const current = handlers.get(key);
    const index = current?.indexOf(handler) ?? -1;
    if (current && index !== -1) current.splice(index, 1);
  };
}

/** The in-place handler for a choice, or null when no page in focus takes it. */
export function plusChoiceHandler(key: PlusChoiceKey): (() => void) | null {
  const stack = handlers.get(key);
  return stack && stack.length > 0 ? stack[stack.length - 1] ?? null : null;
}

/**
 * A page's in-place handler for a choice. Pass null while the page is not in
 * focus or cannot take it. The handler is read when the choice is taken, so a
 * page may pass a new closure each render without registering again.
 */
export function usePlusChoiceHandler(key: PlusChoiceKey, handler: (() => void) | null): void {
  const latest = useRef(handler);
  latest.current = handler;
  const active = handler !== null;
  useEffect(() => {
    if (!active) return undefined;
    return registerPlusChoiceHandler(key, () => { latest.current?.(); });
  }, [key, active]);
}
