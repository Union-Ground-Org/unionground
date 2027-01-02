// My work's Mine | Chapter switch (record #13579 area 3): staff whom the server
// lets read the chapter's tasks choose Mine or Chapter on the page, under the
// title. Chapter shows the chapter's tasks in the same rows. The choice holds
// for the visit and resets to Mine at the next launch: it lives in memory only.
// Under Chapter, a text filter (the retired Chapter tasks screen's filter and
// saved filters) narrows the chapter's tasks, as it did there.
import { useSyncExternalStore } from 'react';

import type { MyWorkRow } from './myWorkList';
import { nativeTaskReference } from './taskDiscussions';
import type { NativeUiKey } from './nativeUiCopy';

export type MyWorkScope = 'mine' | 'chapter';
// `revision` counts changes made to the chapter's tasks from elsewhere (a
// restore in Archived tasks), so My work reads them again on the way back.
export type MyWorkFilters = { scope: MyWorkScope; query: string; revision: number };

export const MY_WORK_SCOPE_WORDS = { mine: 'Mine', chapter: 'Campaign' } satisfies Record<MyWorkScope, NativeUiKey>;

const DEFAULT_FILTERS: MyWorkFilters = { scope: 'mine', query: '', revision: 0 };

/**
 * The Chapter view's text filter, as the Chapter tasks screen applied it
 * (filterCurrentWorkTasks), so a saved filter finds the same tasks: the
 * trimmed, lower-cased query must appear in the task's reference (the
 * chapter's id and the task's number, nativeTaskReference; ledger 1700),
 * title, workstream and status read as one line. Every row is a task of
 * `chapterID`, the one chapter the Chapter view reads. Rows that are not
 * tasks are never in the Chapter view, so they pass.
 */
export function filterChapterRows(rows: readonly MyWorkRow[], query: string, chapterID: string | null): MyWorkRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) => row.kind !== 'task'
    || `${nativeTaskReference(row.task.chapterID ?? chapterID, row.task.taskNumber)} ${row.task.title} ${row.task.workstream} ${row.task.status}`.toLowerCase().includes(needle));
}

// One store for the app's life, kept per person: a different person on the
// same phone starts at Mine with no filter.
let owner: string | null = null;
let filters: MyWorkFilters = DEFAULT_FILTERS;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function myWorkFiltersFor(person: string | null): MyWorkFilters {
  return person !== null && person === owner ? filters : DEFAULT_FILTERS;
}

export function setMyWorkFilters(person: string | null, next: Partial<MyWorkFilters>): void {
  if (person === null) return;
  filters = { ...myWorkFiltersFor(person), ...next };
  owner = person;
  for (const listener of [...listeners]) listener();
}

/** For tests: back to the launch state. */
export function resetMyWorkFilters(): void {
  owner = null;
  filters = DEFAULT_FILTERS;
  for (const listener of [...listeners]) listener();
}

export function useMyWorkFilters(person: string | null): [MyWorkFilters, (next: Partial<MyWorkFilters>) => void] {
  const current = useSyncExternalStore(subscribe, () => myWorkFiltersFor(person), () => DEFAULT_FILTERS);
  return [current, (next) => setMyWorkFilters(person, next)];
}

/**
 * Where /feature/tasks goes now: a link that named one task opens that task's
 * own screen (#13580); any other opens My work under Chapter.
 */
export function chapterTasksHref(source?: string): string | { pathname: '/work'; params: { scope: 'chapter' } } {
  return source ? `/task/${encodeURIComponent(source)}` : { pathname: '/work', params: { scope: 'chapter' } };
}
