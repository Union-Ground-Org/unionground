import { createContext, useCallback, useContext, useEffect, useId, useSyncExternalStore } from 'react';
import type { MemberConversation } from '../models/member';

// One snapshot per mounted Messages tab. Only the opaque tab id travels
// through navigation; search terms, message bodies and titles stay out.
export type OriginMap = Map<string, { scope: string; keys: ReadonlySet<string> }>;
export const InboxOrigins = createContext<OriginMap | null>(null);

export function useInboxOrigin(scope: string | null, focused: boolean) {
  const origins = useContext(InboxOrigins);
  const id = useId();
  useEffect(() => () => { origins?.delete(id); }, [origins, id, scope]);
  useEffect(() => {
    if (focused) origins?.delete(id);
  }, [origins, id, focused]);
  return (href: string, keys: string[]) => {
    if (!origins || !scope) return href;
    origins.set(id, { scope, keys: new Set(keys) });
    return withInboxOrigin(href, id);
  };
}

export function withInboxOrigin(href: string, id?: string) {
  return id ? href + '?inboxOrigin=' + encodeURIComponent(id) : href;
}

// The direct conversations the Messages tab loaded from its later pages, so
// the paired list beside a conversation can show (and select) a row opened
// from page 2 (#14617). Held in memory beside the
// origins; nothing travels through navigation. Only rows outside the first
// page are kept, so a row the dashboard has since dropped never comes back,
// and the list re-renders on every publish, so a pager that clears its
// older pages (a refusal or a time limit) clears them here too.
export type LoadedDirectEntry = { scope: string; rows: readonly MemberConversation[] };
export type LoadedDirect = { current: LoadedDirectEntry | null; listeners: Set<() => void> };
export const LoadedDirectRows = createContext<LoadedDirect | null>(null);

export function createLoadedDirect(): LoadedDirect {
  return { current: null, listeners: new Set() };
}

export function publishLoadedDirect(loaded: LoadedDirect, entry: LoadedDirectEntry | null) {
  loaded.current = entry;
  for (const listener of [...loaded.listeners]) listener();
}

// A Messages tab leaving clears only its own rows, never a newer publish.
function withdrawLoadedDirect(loaded: LoadedDirect, entry: LoadedDirectEntry) {
  if (loaded.current === entry) publishLoadedDirect(loaded, null);
}

export function usePublishLoadedDirect(scope: string | null, rows: readonly MemberConversation[],
  firstPage: readonly MemberConversation[]) {
  const loaded = useContext(LoadedDirectRows);
  useEffect(() => {
    if (!loaded || !scope) return;
    const first = new Set(firstPage.map(row => row.id));
    const entry = { scope, rows: rows.filter(row => !first.has(row.id)) };
    publishLoadedDirect(loaded, entry);
    return () => withdrawLoadedDirect(loaded, entry);
  }, [loaded, scope, rows, firstPage]);
}

export function useLoadedDirect(loaded: LoadedDirect | null) {
  const subscribe = useCallback((listener: () => void) => {
    if (!loaded) return () => {};
    loaded.listeners.add(listener);
    return () => { loaded.listeners.delete(listener); };
  }, [loaded]);
  return useSyncExternalStore(subscribe, () => loaded?.current ?? null);
}

// The first page as the dashboard has it now, then the later-page rows the
// Messages pager loaded for the same scope.
export function withLoadedDirect(firstPage: readonly MemberConversation[], entry: LoadedDirectEntry | null, scope: string) {
  const rows = entry?.scope === scope ? entry.rows : [];
  const seen = new Set(firstPage.map(row => row.id));
  const older = rows.filter(row => !seen.has(row.id));
  return older.length ? [...firstPage, ...older] : firstPage;
}

// Rows loaded under one account, chapter or hat never reach another, even for
// the one render before the Messages tab publishes its new rows.
export function loadedDirectScope(app: { session?: { user: { id: string } } | null; organizationID?: string | null;
  dashboard?: { member?: { chapterID?: string | null } | null } | null; sampleHat?: unknown; chosenStaffRole?: unknown;
  authorizedRoles?: unknown; organizationRoles?: unknown; chapterRoles?: unknown }) {
  if (!app.session) return null;
  return JSON.stringify([app.session.user.id, app.organizationID ?? null, app.dashboard?.member?.chapterID ?? null,
    app.sampleHat ?? null, app.chosenStaffRole ?? null, app.authorizedRoles ?? null, app.organizationRoles ?? null,
    app.chapterRoles ?? null]);
}
