import type { MobileChapterRole, MobileDirectoryMember } from './chapterAdministration';
import type { RoleMessage } from './directoryRoleCopy';

export const selectionLimit = 50;
export type Role = Exclude<MobileChapterRole, 'steward'> | 'secretary' | 'treasurer' | 'records';
export type Action = 'add' | 'remove';
export type Change = {
  userId: string;
  action: Action;
  role: Role;
  scope: 'chapter' | 'organization';
  chapterId: string | null;
};
export type Decision = Change & { status: 'refused' | 'unchanged' | 'change'; reason: string | null };
export type Outcome = { userId: string; changed: boolean; retry: boolean; reason: string | null };
type Chapter = { chapterId: string };
/** #16158: a restricted case this Admin cannot open. It has a number for a name, and a chapter only where that does not show whose it is. */
type Hidden = { restrictedNumber?: number; chapterHidden?: boolean };
type Case = Chapter & Hidden & { caseId: string; reference: string | null; steward: boolean; coordinator: boolean };
type Coverage = Chapter & { memberUserId: string; memberName?: string | null };

export type ExitPreview = {
  userId: string;
  fullName?: string | null;
  fingerprint: string;
  sessions: number;
  scimManaged: boolean;
  blocked: { reason: string; chapterId?: string }[];
  organizationRoles: string[];
  chapterRoles: (Chapter & { role: string; unitId?: string; committeeId?: string })[];
  stewardUnits: (Chapter & { unitId: string })[];
  regions: { role: string; groupId: string }[];
  budgetOffices: (Chapter & { office: string })[];
  caseAccess: (Chapter & Hidden & { caseId: string })[];
  leadershipClaims: Chapter[];
  handoffs: Coverage[];
  staleCases: Case[];
  staleCoverage: Coverage[];
  invitations: (Chapter & { invitationId: string; fullName: string; initialRole: string | null; action: 'keep' | 'revoke' })[];
  cases: Case[];
  tasks: (Chapter & { taskId: string; title: string })[];
  coverage: Coverage[];
};

export function roleChoices(chapter: boolean, action: Action): Role[] {
  const roles: Role[] = ['coordinator', 'advisor', 'admin', 'vp'];
  if (chapter) roles.push('secretary', 'records', 'treasurer');
  return roles;
}

// Same-name work in a chapter needs a reference. Lengthen only colliding
// suffixes and keep the label bound to its row across chapters.
export function assignmentLabels<T extends Chapter>(
  rows: T[], chapter: (id: string) => string, name: (row: T) => string | null | undefined,
  id: (row: T) => string, reference: (suffix: string) => string,
) {
  const groups = new Map<string, T[]>();
  const labels = new Map<T, string>();
  for (const row of rows) {
    const key = JSON.stringify([chapter(row.chapterId), name(row)?.trim().toLowerCase() ?? '']);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const ids = [...new Set(group.map(id))];
    let length = 6;
    while (new Set(ids.map(value => value.slice(-length))).size < ids.length) length++;
    for (const row of group) {
      const label = name(row)?.trim();
      const suffix = reference(id(row).slice(-length).toUpperCase());
      labels.set(row, label && group.length === 1 ? label : [label, suffix].filter(Boolean).join(' · '));
    }
  }
  return labels;
}

export type Assignment = {
  key: string;
  detail: string;
  role: 'assignee' | 'steward' | 'coordinator';
  chapterId: string;
  chapterHidden?: boolean;
  memberUserId?: string;
};
function slot(item: Chapter & Hidden, detail: string, role: Assignment['role']): Assignment {
  return { key: JSON.stringify([item.chapterId, detail, role]), detail, role, chapterId: item.chapterId, ...(item.chapterHidden && { chapterHidden: true }) };
}
export type Choices = Record<string, MobileDirectoryMember>;

// Only visit work still present in this preview. A case can need both roles;
// coverage for the same person in two chapters needs two independent choices.
export function handover(preview: ExitPreview, choices: Choices) {
  const fields: Assignment[] = [];
  function pick(field: Assignment) {
    fields.push(field);
    return choices[field.key]?.userID;
  }
  const cases = preview.cases.map(item => ({
    caseId: item.caseId,
    ...(item.steward && { stewardUserId: pick(slot(item, 'case:' + item.caseId, 'steward')) }),
    ...(item.coordinator && { coordinatorUserId: pick(slot(item, 'case:' + item.caseId, 'coordinator')) }),
  }));
  const tasks = preview.tasks.map(item => ({
    taskId: item.taskId, assigneeUserId: pick(slot(item, 'task:' + item.taskId, 'assignee')),
  }));
  const coverage = preview.coverage.map(item => ({
    chapterId: item.chapterId, memberUserId: item.memberUserId,
    stewardUserId: pick({ ...slot(item, 'member:' + item.memberUserId, 'steward'), memberUserId: item.memberUserId }),
  }));
  const complete = fields.every(field => choices[field.key]?.userID);
  return { fields, plan: complete ? { cases, tasks, coverage } : null };
}

export type Plan = NonNullable<ReturnType<typeof handover>['plan']>;

const reasons = new Map<string, RoleMessage>([
  ["needs a second Admin's approval", 'batch.approval'],
  ['already so', 'batch.already'],
  ['active organization membership required', 'batch.inactive'],
  ['active chapter membership required', 'batch.chapterMember'],
  ['second factor required', 'batch.access'],
  ['organization admin required', 'batch.access'],
  ['unknown role', 'batch.unknown'],
  ['steward access requires a chapter and unit', 'batch.unit'],
  ['remove steward access in its chapter', 'batch.unit'],
  ['a group assignment rests on this role; remove it in organization groups first', 'batch.groupAssignment'],
  ['another active member required', 'batch.other'],
  ['organization role management required', 'batch.access'],
  ['an admin cannot remove the active admin role from this session', 'batch.own'],
  ['cannot remove the last organization admin', 'batch.lastOrg'],
  ['Shared demo regions are practice only.', 'batch.practice'],
  ['cannot remove the last chapter admin', 'batch.lastChapter'],
  ['you cannot offboard yourself', 'exit.self'],
  ['offboarding is not available while the learning period runs', 'exit.learning'],
  ['steward is outside case scope or lacks role', 'exit.invalidSteward'],
  ['coordinator is outside case scope or lacks role', 'exit.invalidCoordinator'],
  ["assignee must be a member of the task's chapter", 'exit.invalidTask'],
  ['steward does not cover this member', 'exit.invalidCoverage'],
  ['last_chapter_admin', 'batch.lastChapter'],
  ['last_organization_admin', 'batch.lastOrg'],
  ['learning_period', 'exit.learning'],
]);

export function roleReason(reason: string | null, fallback: RoleMessage = 'batch.refused'): RoleMessage {
  return reasons.get(reason ?? '') ?? fallback;
}

export function roleFailure(error: unknown, writing: boolean): { key: RoleMessage; detail?: string } {
  const { code, message, details } = (error ?? {}) as { code?: string; message?: string; details?: string };
  if (code === 'PGRST202' || code === '42883') return { key: 'batch.unavailable' };
  if (details === 'offboarding:preview_again' || details === 'bulk_role_change:preview_again') return { key: 'batch.stale' };
  const fallback = code === '42501' ? 'batch.access' : writing ? 'batch.unconfirmed' : 'batch.readFailed';
  return { key: roleReason(message ?? null, fallback), detail: details };
}
