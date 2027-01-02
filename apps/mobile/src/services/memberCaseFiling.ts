import { withReadDeadline } from '../lib/readDeadline';

export const CASE_FILING_LIMITS = { title: 200, description: 10000, remedySought: 2000 } as const;
export type MemberCaseDraft = {
  title: string;
  description: string;
  incidentDate: string;
  caseType: string;
  filingStatus: '' | 'informal' | 'filed';
  deadline: string;
  remedySought: string;
  // The cases in the list when this one was sent, to tell it from an older one after a lost answer.
  known?: readonly string[];
};

export const EMPTY_MEMBER_CASE_DRAFT: MemberCaseDraft = {
  title: '', description: '', incidentDate: '', caseType: '', filingStatus: '', deadline: '', remedySought: '',
};

export type MemberCaseScope = { userId: string; organizationId: string; chapterId: string };
export type MemberCaseReceipt = { caseId: string; caseNumber: string | null };
export type FilingRefusal = 'membership' | 'connection' | 'scope' | 'access' | 'type' | 'incidentDate' | 'deadline'
  | 'title' | 'description' | 'remedySought' | 'invalid' | 'unavailable' | 'server' | 'sessionInterrupted';
export type MemberCaseFilingResult =
  | { kind: 'confirmed'; receipt: MemberCaseReceipt }
  | { kind: 'refused'; reason: FilingRefusal }
  | { kind: 'unconfirmed' }
  | { kind: 'practice' }
  // The sign-in, chapter or draft changed meanwhile. answer: what the server
  // said to a filing that was already sent; null when nothing was sent.
  | { kind: 'retired'; answer: FilingAnswer | null };
export type FilingEnd = 'confirmed' | 'refused' | 'unconfirmed';
export type FilingAnswer =
  | { kind: 'confirmed'; receipt: MemberCaseReceipt }
  | { kind: 'refused'; reason: FilingRefusal }
  | { kind: 'unconfirmed' };

export type MemberCaseFilingClient = {
  rpc(name: 'get_my_chapter_memberships' | 'open_member_case', args?: Record<string, unknown>):
    PromiseLike<{ data: unknown; error?: unknown; status?: number }>;
};
type FilingContext = {
  scope: MemberCaseScope | null;
  practice: boolean;
  isCurrent: () => boolean;
  client: () => Promise<MemberCaseFilingClient | null>;
  // The writer answers an unreadable session and a changed one with the same
  // error. True when the session could not be read, as without a connection.
  sessionUnavailable: () => Promise<boolean>;
};

const clean = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const row = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const validId = (value: string) => uuid.test(value) && value !== '00000000-0000-0000-0000-000000000000';

export function memberCaseFilingReceipt(value: unknown): MemberCaseReceipt | null {
  const data = row(value);
  if (!data) return null;
  // The live member RPC returns caseId/reference; also accept the receipt's
  // snake-case spelling. A reference alone never proves a navigable case.
  const caseId = clean(data.case_id ?? data.caseId);
  if (!validId(caseId)) return null;
  const number = clean(data.case_number ?? data.reference);
  return { caseId, caseNumber: number && !uuid.test(number) ? number : null };
}

export function memberCaseTextProblem(draft: MemberCaseDraft): FilingRefusal | null {
  if (!draft.title.trim()) return 'title';
  for (const field of ['title', 'description', 'remedySought'] as const) {
    // PostgreSQL char_length counts Unicode code points, not UTF-16 units.
    if ([...draft[field].trim()].length > CASE_FILING_LIMITS[field]) return field;
  }
  return null;
}

// The read before the filing got no answer: no connection, a timeout or a
// gateway. Nothing was sent, and the person's access was not refused.
function noAnswer(error: unknown, status?: number): boolean {
  return status === 0 || status === 408 || (status !== undefined && status >= 500)
    || error instanceof TypeError || ['TimeoutError', 'AuthRetryableFetchError'].includes(clean(row(error)?.name));
}

function explicitRefusal(error: unknown, status: number | undefined): FilingRefusal | null {
  // A gateway/no-answer response or a transport-level timeout does not tell
  // us whether the transaction committed. Ignore codes borrowed by proxies.
  if (status === 0 || status === 408 || (status !== undefined && status >= 500)) return null;
  const err = row(error);
  const code = clean(err?.code);
  const message = clean(err?.message);
  if (status === 401 || status === 403 || code === '42501' || /^PGRST30[1-3]$/u.test(code)) return 'access';
  if (code === 'PGRST202' || code === '42883') return 'unavailable';
  if (code === 'PT409' && err?.details === 'case_chapter_changed') return 'scope';
  if (code === '23514' && message.includes('current organization chapter')) return 'scope';
  if (code === '22023') {
    if (message.includes('case type')) return 'type';
    if (message.includes('incident date')) return 'incidentDate';
    if (message.includes('deadline')) return 'deadline';
    if (message.includes('case title')) return 'title';
    if (message.includes('case description')) return 'description';
    if (message.includes('remedy sought')) return 'remedySought';
    return 'invalid';
  }
  // A coded PostgREST/SQL 4xx refusal is a definite answer. An empty 404,
  // invalid response body, and FetchError-shaped code strings aren't.
  return (status === undefined || (status >= 400 && status < 500))
    && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/u.test(code) ? 'server' : null;
}

function filingAnswer(response: { data: unknown; error?: unknown; status?: number }, chapterId: string): FilingAnswer {
  if (response.error || response.status === 0 || (response.status !== undefined && response.status >= 400)) {
    const reason = explicitRefusal(response.error, response.status);
    return reason ? { kind: 'refused', reason } : { kind: 'unconfirmed' };
  }
  const receipt = row(response.data)?.chapterId === chapterId ? memberCaseFilingReceipt(response.data) : null;
  return receipt ? { kind: 'confirmed', receipt } : { kind: 'unconfirmed' };
}

export async function fileMemberCase(context: FilingContext, draft: MemberCaseDraft): Promise<MemberCaseFilingResult> {
  const retired = (answer: FilingAnswer | null = null): MemberCaseFilingResult => ({ kind: 'retired', answer });
  if (!context.isCurrent()) return retired();
  const problem = memberCaseTextProblem(draft);
  if (problem || !clean(draft.caseType)) return { kind: 'refused', reason: problem ?? 'type' };
  // Shared SAMPLE and the store demo practise locally. Do not even create a
  // client for this action; the contents of the form never leave the phone.
  if (context.practice) return { kind: 'practice' };

  const { scope } = context;
  if (!scope || !clean(scope.userId) || !clean(scope.organizationId) || !clean(scope.chapterId)) return { kind: 'refused', reason: 'scope' };

  let client: MemberCaseFilingClient | null;
  try {
    client = await withReadDeadline(context.client());
  } catch (error: unknown) {
    const unreachable = noAnswer(error) || await withReadDeadline(context.sessionUnavailable()).catch(() => true);
    return context.isCurrent() ? { kind: 'refused', reason: unreachable ? 'connection' : 'access' } : retired();
  }
  if (!context.isCurrent()) return retired();
  if (!client) return { kind: 'refused', reason: 'access' };
  try {
    // This read and the write use the same immutable bearer. The membership
    // routine is already scoped to auth.uid(); its selected row must match
    // both place IDs. The write checks the draft chapter again under lock.
    const read = await withReadDeadline(Promise.resolve(client.rpc('get_my_chapter_memberships')));
    if (!context.isCurrent()) return retired();
    if (read.error || !Array.isArray(read.data)) return { kind: 'refused', reason: noAnswer(read.error, read.status) ? 'connection' : 'membership' };
    const memberships: unknown[] = read.data;
    const selected = memberships.map(row).filter((value) => value?.selected === true);
    const membership = selected.length === 1 ? selected[0] : null;
    if (!membership || membership.organizationId !== scope.organizationId || membership.chapterId !== scope.chapterId) {
      return { kind: 'refused', reason: 'scope' };
    }
  } catch (error: unknown) {
    return context.isCurrent() ? { kind: 'refused', reason: noAnswer(error) ? 'connection' : 'membership' } : retired();
  }

  const args = {
    p_member_id: null,
    p_expected_chapter_id: scope.chapterId,
    p_acting_role: 'member',
    p_title: draft.title.trim(),
    p_case_type: draft.caseType,
    p_articles: '',
    p_deadline: clean(draft.deadline) || null,
    p_description: clean(draft.description) || null,
    p_incident_date: clean(draft.incidentDate) || null,
    p_remedy_sought: clean(draft.remedySought) || null,
    p_filing_status: draft.filingStatus || null,
    p_assign_self: false,
  };
  if (!context.isCurrent()) return retired();
  try {
    // A read deadline cannot cancel a write. Keep the retry locked until the
    // transport settles, just as staff filing does (#15068).
    const response = await client.rpc('open_member_case', args);
    const answer = filingAnswer(response, scope.chapterId);
    return context.isCurrent() ? answer : retired(answer);
  } catch {
    return context.isCurrent() ? { kind: 'unconfirmed' } : retired({ kind: 'unconfirmed' });
  }
}
