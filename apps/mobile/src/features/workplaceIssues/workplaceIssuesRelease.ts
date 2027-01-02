import { useSyncExternalStore } from 'react';

import { canOpenFeature } from '../../lib/featureCatalog';
import type { HatFunction, HatFunctionGroup } from '../../lib/hatFunctions';
import { useApp } from '../../state/AppProvider';

// #14666 S3: features.steward.workplace_issues is held until the website and
// both apps ship, and held means invisible (docs/contracts/staged-feature-
// releases.md). The switch is not member-visible, so the phone asks the
// tracker itself: one read of the selected chapter's first issue, made by the
// tab layout's Workplace issue sheet (useWorkplaceIssuesReleaseRead) and
// shared here with every surface that lists the tool (the Work tab, All
// features, Search, the Casework desk's sections and the + choice). The tool
// shows only once that read succeeds; off, refused, failed or not yet
// answered, nothing shows. Installed builds follow the release with no new
// build. This module stays light: it holds no client.

export const WORKPLACE_ISSUES_KEY = 'steward-workplace-issues';

export type ReleaseAnswer = 'released' | 'held' | 'pending';
const answers = new Map<string, ReleaseAnswer>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

type ScopeApp = Pick<ReturnType<typeof useApp>, 'mode' | 'session' | 'organizationID' | 'chapterRoles' | 'organizationRoles' | 'chapterMemberships' | 'sessionRestricted' | 'locked'>;

/** The person, organization and chapter the answer belongs to; null when the Steward hat with a chapter is not worn. */
export function workplaceIssuesScope(app: ScopeApp): { key: string; chapterID: string } | null {
  const { mode, session, organizationID, chapterRoles, organizationRoles, chapterMemberships, sessionRestricted, locked } = app;
  const chapterID = (chapterMemberships ?? []).find((entry) => entry.selected)?.chapterID ?? null;
  // canOpenFeature asks for a signed-in session and the Steward hat with this chapter.
  if (sessionRestricted || locked || !chapterID || !session?.user.id || !organizationID) return null;
  if (!canOpenFeature(mode, WORKPLACE_ISSUES_KEY, chapterRoles ?? [], organizationRoles ?? [])) return null;
  return { key: JSON.stringify([session.user.id, organizationID, chapterID]), chapterID };
}

export function workplaceIssuesAnswer(key: string): ReleaseAnswer | null {
  return answers.get(key) ?? null;
}

/** The reader's answer for a scope; null forgets it, so the next visit asks again. */
export function publishWorkplaceIssuesRelease(key: string, answer: ReleaseAnswer | null): void {
  if (answer === null) answers.delete(key); else answers.set(key, answer);
  notify();
}

/** Test seam: forget every answer. */
export function resetWorkplaceIssuesRelease(): void {
  answers.clear();
  notify();
}

/** Whether the tracker answered for this person, organization and chapter. */
export function useWorkplaceIssuesReleased(): boolean {
  const scope = workplaceIssuesScope(useApp());
  const key = scope?.key ?? null;
  return useSyncExternalStore(subscribe, () => (key ? answers.get(key) === 'released' : false), () => false);
}

/** The tool lists without the tracker while it is held. */
export function withoutHeldWorkplaceIssues<T extends Pick<HatFunction, 'key'>>(items: readonly T[], released: boolean): T[] {
  return released ? [...items] : items.filter((item) => item.key !== WORKPLACE_ISSUES_KEY);
}

export function withoutHeldWorkplaceIssueGroups(groups: readonly HatFunctionGroup[], released: boolean): HatFunctionGroup[] {
  return released ? [...groups] : groups.map((group) => ({ ...group, items: withoutHeldWorkplaceIssues(group.items, false) }));
}
