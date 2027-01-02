// #14666 S3: the steward workplace issue tracker's server functions on the
// phone, the same ones the website uses (S1's
// 20261218273000_steward_workplace_issue_tracker.sql). The database decides who
// may read and change an issue: a Steward of the chapter or staff who cover it,
// with two-step verification, while features.steward.workplace_issues is on.
// Every refusal names its cause in the error's hint, and the phone says which.
// Reads carry the phone's read deadline; writes never do (#15068 class): a
// timer that does not stop the request could call a slow save failed while it
// still lands, and a retry would then save it twice.
import { withReadDeadline } from '../lib/readDeadline';
import { needsStepUp } from '../lib/sessionRestriction';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';
import { announceWorkplaceIssueSaved } from '../lib/workplaceIssueSaved';

export const WORKPLACE_ISSUE_STATUSES = ['open', 'in_progress', 'closed'] as const;
export type WorkplaceIssueStatus = (typeof WORKPLACE_ISSUE_STATUSES)[number];
// The server's limits (save_chapter_workplace_issue and its table checks).
export const WORKPLACE_ISSUE_LIMITS = Object.freeze({ title: 160, description: 10000, worksiteOther: 120, note: 2000, members: 20 });
export const WORKPLACE_ISSUE_PAGE = 25;
/** The most issues the server gives in one read (list_chapter_workplace_issues). */
export const WORKPLACE_ISSUE_READ_MAX = 100;

export type Worksite = { id: string; name: string; kind: string };
export type IssueMember = { userId: string; name: string };
export type IssueEvent = {
  kind: string; fromStatus: string | null; toStatus: string | null; note: string | null; at: string;
  actorName: string | null; actorFormer: boolean; byYou: boolean;
  /** A member added or removed: named only where the reader may name them, or gone. */
  memberName: string | null; memberFormer: boolean;
};
export type WorkplaceIssue = {
  id: string; chapterId: string; title: string; description: string;
  /** Details tracked from a member's report that this reader cannot read (#15117). */
  descriptionWithReport: boolean;
  worksiteUnitId: string | null; worksiteName: string | null; worksiteOther: string | null;
  raisedOn: string; status: WorkplaceIssueStatus; closingNote: string | null; closedAt: string | null;
  loggedByName: string | null; loggedByFormer: boolean; loggedByYou: boolean;
  membersCount: number; members: IssueMember[];
  caseLinked: boolean; caseId: string | null; caseReference: string | null;
  taskId: string | null; taskTitle: string | null;
  revision: number; updatedAt: string; history: IssueEvent[];
};
export type IssueCursor = { raisedOn: string; id: string };
export type IssuePage = {
  chapterId: string; counts: Record<WorkplaceIssueStatus, number>; worksites: Worksite[];
  issues: WorkplaceIssue[]; nextBefore: IssueCursor | null;
};

// Why the server refused: the hints of S1's functions, a stale revision, the
// shared demo's practice answer, and an older server without the functions.
export type IssueRefusal =
  | 'auth' | 'mfa' | 'switch_off' | 'other_chapter' | 'not_found' | 'changed' | 'fields'
  | 'member_outside_chapter' | 'members_limit' | 'closing_note' | 'already_converted' | 'closed'
  | 'converted_task_removed' | 'converted_task_archived' | 'description_with_report'
  | 'task_chapter' | 'practice' | 'absent';

export class WorkplaceIssueError extends Error {
  constructor(readonly reason: IssueRefusal | null, readonly cause?: unknown) {
    super(reason ?? 'unknown');
  }
}

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const maybe = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const isStatus = (value: unknown): value is WorkplaceIssueStatus => (WORKPLACE_ISSUE_STATUSES as readonly unknown[]).includes(value);

export function projectWorkplaceIssue(value: unknown): WorkplaceIssue | null {
  const item = row(value);
  const id = text(item.id);
  if (!id || !isStatus(item.status)) return null;
  return {
    id,
    chapterId: text(item.chapterId),
    title: text(item.title),
    description: text(item.description),
    descriptionWithReport: item.descriptionWithReport === true,
    worksiteUnitId: maybe(item.worksiteUnitId),
    worksiteName: maybe(item.worksiteName),
    worksiteOther: maybe(item.worksiteOther),
    raisedOn: text(item.raisedOn),
    status: item.status,
    closingNote: maybe(item.closingNote),
    closedAt: maybe(item.closedAt),
    loggedByName: maybe(item.loggedByName),
    loggedByFormer: item.loggedByFormer === true,
    loggedByYou: item.loggedByYou === true,
    membersCount: count(item.membersCount),
    members: (Array.isArray(item.members) ? item.members : []).flatMap((entry) => {
      const member = row(entry);
      return text(member.userId) ? [{ userId: text(member.userId), name: text(member.name) }] : [];
    }),
    caseLinked: item.caseLinked === true,
    caseId: maybe(item.caseId),
    caseReference: maybe(item.caseReference),
    taskId: maybe(item.taskId),
    taskTitle: maybe(item.taskTitle),
    revision: count(item.revision),
    updatedAt: text(item.updatedAt),
    history: (Array.isArray(item.history) ? item.history : []).flatMap((entry) => {
      const event = row(entry);
      return text(event.kind) ? [{
        kind: text(event.kind), fromStatus: maybe(event.fromStatus), toStatus: maybe(event.toStatus), note: maybe(event.note),
        at: text(event.at), actorName: maybe(event.actorName), actorFormer: event.actorFormer === true, byYou: event.byYou === true,
        memberName: maybe(event.memberName), memberFormer: event.memberFormer === true,
      }] : [];
    }),
  };
}

export function projectIssuePage(value: unknown): IssuePage {
  const page = row(value);
  if (!Array.isArray(page.issues)) throw new WorkplaceIssueError(null);
  const counts = row(page.counts);
  const next = row(page.nextBefore);
  return {
    chapterId: text(page.chapterId),
    counts: { open: count(counts.open), in_progress: count(counts.in_progress), closed: count(counts.closed) },
    worksites: (Array.isArray(page.worksites) ? page.worksites : []).flatMap((entry) => {
      const site = row(entry);
      return text(site.id) && text(site.name) ? [{ id: text(site.id), name: text(site.name), kind: text(site.kind) }] : [];
    }),
    issues: page.issues.flatMap((entry) => {
      const issue = projectWorkplaceIssue(entry);
      return issue ? [issue] : [];
    }),
    nextBefore: text(next.raisedOn) && text(next.id) ? { raisedOn: text(next.raisedOn), id: text(next.id) } : null,
  };
}

const HINTS: Readonly<Record<string, IssueRefusal>> = {
  auth: 'auth', mfa: 'mfa', switch_off: 'switch_off', other_chapter: 'other_chapter', not_found: 'not_found',
  title: 'fields', description: 'fields', worksite: 'fields', raised_on: 'fields', note: 'fields',
  members_limit: 'members_limit', member_outside_chapter: 'member_outside_chapter', closing_note: 'closing_note',
  already_converted: 'already_converted', closed: 'closed',
  converted_task_removed: 'converted_task_removed', converted_task_archived: 'converted_task_archived',
  description_with_report: 'description_with_report',
};

/**
 * The refusal a server error names, or null when the outcome is unknown (a
 * lost answer, a gateway, a timeout): a write may then have landed.
 */
export function workplaceIssueRefusal(error: unknown): IssueRefusal | null {
  const failure = row(error);
  const code = text(failure.code);
  const hint = text(failure.hint);
  if (code === '42501' && hint === 'shared-demo-practice-only') return 'practice';
  if (code === 'PGRST202' || code === '42883') return 'absent';
  if (code === 'PT409') return 'changed';
  // Tasks are made in the person's current chapter (convert_chapter_workplace_issue_to_task).
  if (hint === 'other_chapter' && code === '22023') return 'task_chapter';
  if (HINTS[hint]) return HINTS[hint]!;
  if (code === '28000') return 'auth';
  if (code === 'P0002') return 'not_found';
  if (code === '42501') return 'other_chapter';
  if (code === '22023' || code === '23514' || code === '22P02') return 'fields';
  return null;
}

// #16739: the server no longer lets this person at the issue, or it is gone.
const ENDS_ISSUE: ReadonlySet<IssueRefusal | null> = new Set(['auth', 'mfa', 'switch_off', 'absent', 'other_chapter', 'not_found']);
/** The reason a refused save takes the issue off the screen, else null. A PIN sign-in only needs the password: it takes nothing away. */
export function issueLost(error: unknown): IssueRefusal | null {
  return error instanceof WorkplaceIssueError && ENDS_ISSUE.has(error.reason) && !needsStepUp(error) ? error.reason : null;
}

async function call(writer: MobileSessionWriter, name: string, args: Record<string, unknown>, read: boolean): Promise<unknown> {
  try {
    if (read) return await withReadDeadline(businessRpc(writer, name, args));
    const answer = await businessRpc(writer, name, args);
    announceWorkplaceIssueSaved();
    return answer;
  } catch (error) {
    const reason = workplaceIssueRefusal(error);
    // A write without an answer may have landed.
    if (!read && !reason) announceWorkplaceIssueSaved();
    throw new WorkplaceIssueError(reason, error);
  }
}

function issueOf(data: unknown): WorkplaceIssue {
  const issue = projectWorkplaceIssue(data);
  if (!issue) throw new WorkplaceIssueError(null);
  return issue;
}

export type IssueFilter = { status: WorkplaceIssueStatus | null; worksite: string | null };
/** The worksite filter's "Somewhere else" choice. */
export const OTHER_WORKSITE = 'other';

export async function listWorkplaceIssues(writer: MobileSessionWriter, chapterId: string, filter: IssueFilter,
  before: IssueCursor | null = null, limit = WORKPLACE_ISSUE_PAGE): Promise<IssuePage> {
  const other = filter.worksite === OTHER_WORKSITE;
  return projectIssuePage(await call(writer, 'list_chapter_workplace_issues', {
    p_chapter_id: chapterId,
    p_status: filter.status ? [filter.status] : null,
    p_worksite_unit_id: filter.worksite && !other ? filter.worksite : null,
    p_worksite_other: other,
    p_before: before,
    p_limit: limit,
  }, true));
}

export async function getWorkplaceIssue(writer: MobileSessionWriter, issueId: string): Promise<WorkplaceIssue> {
  return issueOf(await call(writer, 'get_chapter_workplace_issue', { p_issue_id: issueId }, true));
}

export type IssueFields = {
  title: string; description: string; worksiteUnitId: string | null; worksiteOther: string; raisedOn: string;
};

export async function saveWorkplaceIssue(writer: MobileSessionWriter, input: {
  issueId: string | null; chapterId: string; fields: IssueFields; members: string[] | null; revision: number | null; key: string;
  membersShown: string[];
  /** Leave the description out: the server keeps details this reader cannot read. */
  keepDescription?: boolean;
}): Promise<WorkplaceIssue> {
  const fields: Record<string, unknown> = {
    title: input.fields.title.trim(),
    ...(input.issueId && input.keepDescription ? {} : { description: input.fields.description.trim() }),
    worksiteUnitId: input.fields.worksiteUnitId,
    worksiteOther: input.fields.worksiteUnitId ? null : input.fields.worksiteOther.trim() || null,
    raisedOn: input.fields.raisedOn,
  };
  if (!input.issueId) fields.chapterId = input.chapterId;
  else if (input.members !== null) fields.membersShown = input.membersShown;
  return issueOf(await call(writer, 'save_chapter_workplace_issue', {
    p_issue_id: input.issueId, p_fields: fields, p_members: input.members,
    p_expected_revision: input.issueId ? input.revision : null, p_idempotency_key: input.key,
  }, false));
}

export async function setWorkplaceIssueStatus(writer: MobileSessionWriter, issue: Pick<WorkplaceIssue, 'id' | 'revision'>,
  status: WorkplaceIssueStatus, note: string | null): Promise<WorkplaceIssue> {
  return issueOf(await call(writer, 'set_chapter_workplace_issue_status', {
    p_issue_id: issue.id, p_status: status, p_note: note?.trim() || null, p_expected_revision: issue.revision,
  }, false));
}

export async function addWorkplaceIssueUpdate(writer: MobileSessionWriter, issueId: string, note: string, key: string): Promise<WorkplaceIssue> {
  return issueOf(await call(writer, 'add_chapter_workplace_issue_update', { p_issue_id: issueId, p_note: note.trim(), p_idempotency_key: key }, false));
}

export async function convertWorkplaceIssueToTask(writer: MobileSessionWriter, issueId: string, title: string, key: string): Promise<WorkplaceIssue> {
  return issueOf(await call(writer, 'convert_chapter_workplace_issue_to_task', {
    p_issue_id: issueId, p_title: title.trim() || null, p_idempotency_key: key,
  }, false));
}
