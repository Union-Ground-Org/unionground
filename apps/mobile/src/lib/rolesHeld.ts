import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useApp } from '../state/AppProvider';
import { subscribeResumeDrafts, watchDroppedWords } from './resumeDraftHolder';
import { useLoginID } from './useBusinessWriter';

type Held = { of: string; roles: readonly string[] | null; organization: string | null; chapter: string | null; ended: number };

/**
 * #16739: what a page reads in a staff role belongs to one sign-in, one record,
 * the roles held and the place they are held in. The `key` of the page changes
 * when one of these ends. Put it around everything the page shows, its title in
 * the top bar included: all of it leaves the screen in the same drawing, and no
 * answer that is still on its way can bring it back. `ended`: this happened to a
 * page that is open, so it can say so.
 *
 * Roles and place are compared apart, each by its own proof. Roles: every one the
 * person holds, also while they look through one of them, because the server
 * answers by those; they count as soon as the staff read is confirmed, whatever
 * became of the other reads, and the last known ones stay only while that read is
 * unknown. Place: the chapter the server last confirmed as selected, which a
 * session check leaves alone and a confirmed move changes before anything else is
 * read. A role that is added or only picked, and a session check in the same
 * place, change nothing.
 */
export function useStaffPageKey(record: string): { key: string; ended: boolean } {
  const app = useApp();
  const login = useLoginID();
  const of = JSON.stringify([app.session?.user.id ?? null, login, record]);
  const staffKnown = app.mode === 'authenticated' && app.resumeDraftReads?.staff !== false;
  const [kept, setKept] = useState<Held>({ of, roles: null, organization: null, chapter: null, ended: 0 });
  const held: Held = kept.of === of ? kept : { of, roles: null, organization: null, chapter: null, ended: 0 };
  const roles = staffKnown ? [...(app.staffRoleChoices?.length ? app.staffRoleChoices : app.authorizedRoles ?? [])].sort() : held.roles;
  const organization = (staffKnown ? app.organizationID : null) ?? held.organization;
  const chapter = app.confirmedMembershipScope ? JSON.stringify(app.confirmedMembershipScope) : held.chapter;
  const roleEnded = held.roles?.some((role) => !roles?.includes(role)) === true;
  const moved = (held.chapter !== null && chapter !== held.chapter) || (held.organization !== null && organization !== held.organization);
  // The roles of the place that was left say nothing about the new one.
  const next: Held = { of, roles: moved && !staffKnown ? null : roles, organization, chapter, ended: held.ended + (roleEnded || moved ? 1 : 0) };
  // React's "information from previous renders" pattern: the update lands before the children render.
  if (JSON.stringify(next) !== JSON.stringify(kept)) setKept(next);
  return { key: JSON.stringify([of, next.ended]), ended: next.ended > 0 };
}

/**
 * Whether words that wait for this page (`waits` counts them) were dropped with a role or a
 * place while it was open. The holder itself says so at the moment it drops them,
 * so this needs no further read, and a change that leaves them says nothing.
 * `about`: the sign-in and the record; true for those until the page is left.
 */
export function useWordsDropped(about: string, waits: () => number): boolean {
  // One watch for each `about`; `waits` may depend on nothing else.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const watch = useMemo(() => watchDroppedWords(waits), [about]);
  useEffect(() => watch.start(), [watch]);
  return useSyncExternalStore(subscribeResumeDrafts, useCallback(() => watch.dropped(), [watch]), () => false);
}
