// REQ-UNIONGROUND-CASE-TYPES-ARE-ONE-FIXED-LIST-OF-SIX-20261122 (#9496): the
// organization's own case types (organization_case_types, #11967), read once
// per person and organization and shared by every screen that names a
// case's type. Row-level security returns only the member's current
// organization. While the read is pending, fails, or the app is in preview,
// screens keep the starter types' catalogue labels and show any other type as
// stored, exactly as before. The website reads the same table (src/lib/caseTypes.js).
import { useEffect, useState } from 'react';

import { CASE_TYPE_CATALOG_COLUMNS, normalizeCaseTypeCatalog } from '../../../../src/lib/caseTypes.js';
import type { CaseTypeCatalog } from '../lib/caseStepLabels';
import { withReadDeadline } from '../lib/readDeadline';

const cache = new Map<string, Promise<CaseTypeCatalog | null>>();

// `userID` and `organizationID` scope the shared read: a sign-out, account
// change or organization switch asks again. The read goes through the app's
// own client (getSupabaseClient), as the chapter case queue's reads do.
export function loadOrganizationCaseTypes(userID: string, organizationID: string): Promise<CaseTypeCatalog | null> {
  const key = JSON.stringify([userID, organizationID]);
  const cached = cache.get(key);
  if (cached) return cached;
  // The backend client loads on first use, so screens and tests that only
  // name case types never pull it in with this module.
  const request = withReadDeadline(import('./supabase').then(({ getSupabaseClient }) => {
    const client = getSupabaseClient();
    if (!client) throw new Error('issue types unavailable');
    const response: PromiseLike<{ data: unknown; error: unknown }> = client
      .from('organization_case_types')
      .select(CASE_TYPE_CATALOG_COLUMNS)
      .eq('organization_id', organizationID);
    return response;
  }).then(({ data, error }) => {
    if (error || !Array.isArray(data)) throw new Error('issue types unavailable');
    return normalizeCaseTypeCatalog(data) as CaseTypeCatalog | null;
  }));
  // One organization's read at a time, like the member configuration read.
  cache.clear();
  cache.set(key, request);
  request.catch(() => { if (cache.get(key) === request) cache.delete(key); });
  return request;
}

// The next read asks the server again. Tests reset the shared read with it too.
export function clearOrganizationCaseTypes(): void {
  cache.clear();
}

// The caller passes the app values it already reads with useApp(), so this
// module never imports the app provider.
export type CaseTypeReader = { mode: string; session: { user?: { id?: string } } | null; organizationID: string | null; sessionRestricted: boolean } | null | undefined;

type CatalogRead = { status: 'loading' | 'failed'; catalog: null } | { status: 'ready'; catalog: CaseTypeCatalog | null };

export function useOrganizationCaseTypeRead(app: CaseTypeReader) {
  const signedIn = app?.mode === 'authenticated' && !app.sessionRestricted;
  const userID = signedIn ? app?.session?.user?.id ?? null : null;
  const organizationID = app?.organizationID ?? null;
  const scope = JSON.stringify([userID, organizationID]);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ scope: string; attempt: number; result: CatalogRead } | null>(null);
  useEffect(() => {
    if (!userID || !organizationID) return undefined;
    let active = true;
    const settle = (result: CatalogRead) => { if (active) setRead({ scope, attempt, result }); };
    loadOrganizationCaseTypes(userID, organizationID)
      .then((catalog) => settle({ status: 'ready', catalog }))
      .catch(() => settle({ status: 'failed', catalog: null }));
    return () => { active = false; };
  }, [userID, organizationID, scope, attempt]);
  const result: CatalogRead = read && read.scope === scope && read.attempt === attempt
    ? read.result : { status: 'loading', catalog: null };
  // Asked again on purpose: an earlier answer, also an empty one, is not reused.
  return { ...result, retry: () => { clearOrganizationCaseTypes(); setAttempt((current) => current + 1); } };
}

export function useOrganizationCaseTypes(app: CaseTypeReader): CaseTypeCatalog | null {
  return useOrganizationCaseTypeRead(app).catalog;
}
