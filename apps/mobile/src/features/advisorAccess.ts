import { advisorInvitations } from '../../../../src/features/advisorLocal/advisorChapters.js';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { normalizeChapterUnits } from '../lib/chapterAdministration';
import { withReadDeadline } from '../lib/readDeadline';
import {
  defineRetainedSurface, readRetainedDraft, settleRetainedDraft, writeRetainedDraft,
  type RetainedDraftEntry, type RetainedDraftKey,
} from '../lib/resumeDraftHolder';
import { businessRpc, businessRpcProvenance } from '../services/businessWriters';
import type { InvitationChapter, InvitationDesk, InvitationRole } from '../services/chapterInvitations';
import type { MobileSessionWriter } from '../services/supabase';

export type AdvisorScope = { organizationWide: boolean; chapterId: string | null };
export const roleNames = { steward: 'Committee', coordinator: 'Campaign lead', advisor: 'Advisor' } as const satisfies Record<InvitationRole, string>;
export type AdvisorRole = keyof typeof roleNames;
const roles = Object.keys(roleNames) as AdvisorRole[];

export function startingRoles(chapter?: InvitationChapter) {
  return roles.filter(role => chapter?.grantsAccess === true || chapter?.grantableRoles?.includes(role));
}

// Use the desk's reach, not the union of every role held by the account.
// Never fall back to the caller's home chapter when the filtered list is empty.
export function advisorDesk(raw: InvitationDesk, scope: AdvisorScope): InvitationDesk {
  const { chapters, items }: InvitationDesk = advisorInvitations(raw, scope);
  return { chapters, items, chapter: chapters.find(row => row.id === raw.chapter?.id) ?? null };
}

type Named = { id: string; name: string };
type Grant = { userId: string; role: AdvisorRole; unitId?: string; scopeName?: string; organizationGrantBacked?: boolean };
export type Access = { members: Named[]; grants: Grant[]; grantableRoles: AdvisorRole[]; hasMoreMembers: boolean };
export const MAX_QUERY = 120;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function readAccess(writer: MobileSessionWriter, chapter: string, query: string, page: number): Promise<Access> {
  const data = await businessRpc(writer, 'get_chapter_access_workspace', {
    p_chapter: chapter, p_member_page: page, p_query: query,
  });
  if (!record(data) || data.chapterId !== chapter || data.memberPage !== page || !Array.isArray(data.members)
    || !Array.isArray(data.grants) || !Array.isArray(data.grantableRoles)) throw new Error('Invalid campaign access');
  const allowed: unknown[] = data.grantableRoles;
  return {
    members: data.members.filter((row: unknown): row is Named => record(row) && typeof row.id === 'string' && typeof row.name === 'string'),
    grants: data.grants.filter((row: unknown): row is Grant => record(row) && typeof row.userId === 'string'
      && roles.some(role => row.role === role) && (!row.scopeName || typeof row.scopeName === 'string')),
    grantableRoles: roles.filter(role => allowed.includes(role)),
    hasMoreMembers: data.hasMoreMembers === true,
  };
}

// A role receipt needs the member and their grants from the same page.
// Try the saved page first, then follow the workspace's paging signal from
// the beginning (the member may have moved in either direction).
export async function readRolePage(writer: MobileSessionWriter, chapter: string, search: RoleDraft['search'],
  pending: RoleDraft | null, current: () => boolean) {
  const saved = await readAccess(writer, chapter, search.query, search.page);
  if (!pending?.role) return { access: saved, search };
  const { person, role } = pending;
  function found(access: Access) {
    if (!access.grantableRoles.includes(role)) throw Object.assign(new Error('Role access changed'), { code: 'scope_changed' });
    return access.members.some(row => row.id === person);
  }
  if (found(saved)) return { access: saved, search };
  for (let page = 0; current(); page++) {
    const access = page === search.page ? saved : await readAccess(writer, chapter, search.query, page);
    if (found(access)) return { access, search: { ...search, page } };
    if (!access.hasMoreMembers) break;
  }
  return { access: saved, search };
}

export async function readUnits(writer: MobileSessionWriter, chapter: string) {
  const data = await withReadDeadline(businessRpc(writer, 'list_chapter_units'));
  if (!Array.isArray(data)) throw new Error('Invalid units');
  return normalizeChapterUnits(data, chapter);
}

export type LocalOverviewVote = {
  votes: number;
  quorumTarget: number | null;
  closedOn: string | null;
  wholeUnion: boolean;
};

export type LocalOverviewChapter = {
  id: string;
  name: string;
  hidden: boolean;
  memberCount: number | null;
  hasOverdueCases: boolean | null;
  noSteward: boolean;
  score: number | null;
  measuredOn: string | null;
  latestVote: LocalOverviewVote | null;
};

export type LocalOverviewWorkloadCategory = {
  key: string;
  name?: string;
  avg: number;
};

export type LocalOverviewWorkload = {
  enoughData: boolean;
  reason?: string;
  locked?: boolean;
  minSubmitters?: number;
  period?: string;
  submittersBand?: string;
  categories?: LocalOverviewWorkloadCategory[];
  tiles?: { pctFullTime?: number | null; pctPartTime?: number | null; avgOtHours?: number | null };
  /** The server's adjusted period, as sent: workloadPeriodNote checks it. */
  adjusted?: unknown;
};

export type LocalOverview = {
  floor: number;
  chapters: LocalOverviewChapter[];
  workload: LocalOverviewWorkload | null;
};

const wholeCount = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null);

function parseVote(value: unknown): LocalOverviewVote | null {
  if (!record(value)) return null;
  const votes = wholeCount(value.votes);
  if (votes === null) return null;
  return {
    votes,
    quorumTarget: wholeCount(value.quorumTarget),
    closedOn: typeof value.closedOn === 'string' ? value.closedOn : null,
    wholeUnion: value.wholeUnion === true,
  };
}

function parseWorkload(value: unknown): LocalOverviewWorkload | null {
  if (!record(value)) return null;
  const rows: unknown[] | null = Array.isArray(value.categories) ? value.categories : null;
  const categories: LocalOverviewWorkloadCategory[] | undefined = rows
    ? rows.filter((entry): entry is Record<string, unknown> => record(entry) && typeof entry.key === 'string' && typeof entry.avg === 'number' && Number.isFinite(entry.avg))
      .map((entry) => ({ key: String(entry.key), ...(typeof entry.name === 'string' ? { name: entry.name } : {}), avg: Number(entry.avg) }))
    : undefined;
  const tiles = record(value.tiles)
    ? {
      pctFullTime: typeof value.tiles.pctFullTime === 'number' && Number.isFinite(value.tiles.pctFullTime) ? value.tiles.pctFullTime : null,
      pctPartTime: typeof value.tiles.pctPartTime === 'number' && Number.isFinite(value.tiles.pctPartTime) ? value.tiles.pctPartTime : null,
      avgOtHours: typeof value.tiles.avgOtHours === 'number' && Number.isFinite(value.tiles.avgOtHours) ? value.tiles.avgOtHours : null,
    }
    : undefined;
  return {
    enoughData: value.enoughData === true,
    ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
    ...(typeof value.locked === 'boolean' ? { locked: value.locked } : {}),
    ...(typeof value.minSubmitters === 'number' && Number.isFinite(value.minSubmitters) ? { minSubmitters: value.minSubmitters } : {}),
    ...(typeof value.period === 'string' ? { period: value.period } : {}),
    ...(typeof value.submittersBand === 'string' ? { submittersBand: value.submittersBand } : {}),
    ...(categories ? { categories } : {}),
    ...(tiles ? { tiles } : {}),
    ...('adjusted' in value ? { adjusted: value.adjusted } : {}),
  };
}

function needsAttention(chapter: LocalOverviewChapter): boolean {
  return chapter.noSteward || chapter.hasOverdueCases === true;
}

export function orderLocalChapters(chapters: readonly LocalOverviewChapter[]): LocalOverviewChapter[] {
  return [...chapters.filter(needsAttention), ...chapters.filter((chapter) => !needsAttention(chapter))];
}

export async function readLocalOverview(writer: MobileSessionWriter, chapterId: string | null = null): Promise<LocalOverview> {
  const data: unknown = await withReadDeadline(businessRpc(writer, 'get_advisor_local_overview', { p_chapter_id: chapterId }));
  if (!record(data) || !Array.isArray(data.chapters)) throw new Error('Invalid local overview');
  const rows: unknown[] = data.chapters;
  const chapters: LocalOverviewChapter[] = rows
    .filter((entry): entry is Record<string, unknown> => record(entry) && typeof entry.id === 'string' && entry.id.length > 0 && typeof entry.name === 'string' && entry.name.length > 0)
    .map((entry) => {
      const hidden = entry.hidden !== false;
      return {
        id: String(entry.id),
        name: String(entry.name),
        hidden,
        memberCount: wholeCount(entry.memberCount),
        hasOverdueCases: !hidden && typeof entry.hasOverdueCases === 'boolean' ? entry.hasOverdueCases : null,
        noSteward: entry.noSteward === true,
        score: typeof entry.score === 'number' && Number.isFinite(entry.score) ? Math.round(entry.score) : null,
        measuredOn: typeof entry.measuredOn === 'string' ? entry.measuredOn : null,
        latestVote: parseVote(entry.latestVote),
      };
    });
  return {
    floor: typeof data.floor === 'number' && Number.isFinite(data.floor) && data.floor > 0 ? Math.trunc(data.floor) : 25,
    chapters,
    workload: parseWorkload(data.workload),
  };
}

async function changeRole(writer: MobileSessionWriter, chapter: string, member: string, role: AdvisorRole, enabled: boolean, unit: string) {
  const reply = await businessRpc(writer, 'set_member_access_role', {
    p_chapter: chapter, p_user: member, p_role: role, p_enabled: enabled,
    p_unit: enabled && role === 'steward' ? unit : null, p_committee: null,
  });
  if (!record(reply) || reply.updated !== true) throw new Error('Unconfirmed role change');
}

function roleFailure(error: unknown) {
  // The session-bound client couldn't be created. No role RPC was sent.
  const source = businessRpcProvenance(error);
  if (error instanceof WriterSessionChanged && !source) return 'Check your sign-in and campaign before trying again.';
  // A gateway can echo a database message even after a commit. Require
  // PostgREST's error envelope and the status for a refusal or rollback.
  if (!source?.postgrestShape) return undefined;
  if (record(error)) {
    if (source.httpStatus === 500 && error.code === '57014' && error.message === 'canceling statement due to statement timeout') {
      return 'That change was not saved. Try again.';
    }
    if (source.httpStatus < 400 || source.httpStatus >= 500) return undefined;
    switch (error.message) {
      case 'an Advisor cannot change their own roles': return 'You cannot change your own roles. Ask another Advisor or an Admin.';
      case 'chapter outside admin scope':
      case 'own chapter required': return 'That campaign is outside the campaigns you manage.';
      case 'unit outside chapter':
      case 'steward requires one chapter unit': return 'Choose one unit in this campaign for the committee member.';
      case 'active membership required':
      case 'active chapter membership required':
      case 'active organization membership required': return 'This person needs an active membership in this campaign.';
      case 'admin required for a new steward grant':
      case 'revoke the organization steward grant through organization administration': return 'Ask an Admin to change this organization committee role.';
      case 'chapter leadership required':
      case 'second factor required': return 'Check your campaign access and two-step sign-in, then try again.';
    }
    if (error.code === '42501') return 'The server refused this change. Check your role and two-step sign-in.';
    return 'The server refused this change. Nothing changed.';
  }
  return undefined;
}

export type RoleDraft = {
  chapter: string; name: string; search: { query: string; page: number };
  person: string; role?: AdvisorRole; unit: string; removing?: boolean;
  started?: number; refusal?: ReturnType<typeof roleFailure>;
};

// #16328: per-tap visit tokens live
// outside component state so a foreground remount of the same navigation entry
// never re-seeds or discards a manual pick (even after send/cancel or on a
// lower stacked screen), while a fresh tap on the same chapter link gets a new
// visit id and opens that chapter cleanly.
let advisorLinkVisitCounter = 0;
export function nextAdvisorLinkVisit(): string {
  advisorLinkVisitCounter += 1;
  return String(advisorLinkVisitCounter);
}
const consumedAdvisorLinkVisits = new Set<string>();
const pendingAdvisorLinkVisits = new Set<string>();
export function hasConsumedAdvisorLinkVisit(visitKey: string): boolean {
  return consumedAdvisorLinkVisits.has(visitKey);
}
export function consumeAdvisorLinkVisit(visitKey: string): void {
  pendingAdvisorLinkVisits.delete(visitKey);
  consumedAdvisorLinkVisits.add(visitKey);
  if (consumedAdvisorLinkVisits.size > 200) {
    const oldest = consumedAdvisorLinkVisits.values().next().value;
    if (oldest !== undefined) consumedAdvisorLinkVisits.delete(oldest);
  }
}
export function markPendingAdvisorLinkVisit(visitKey: string): void {
  pendingAdvisorLinkVisits.add(visitKey);
}
export function isPendingAdvisorLinkVisit(visitKey: string): boolean {
  return pendingAdvisorLinkVisits.has(visitKey);
}
// Which refusals have been on the screen, by the held draft that carries them.
const toldRefusals = new WeakSet<object>();
export const markRefusalTold = (draft: RetainedDraftEntry<RoleDraft>): void => { toldRefusals.add(draft); };
export const refusalWasTold = (draft: RetainedDraftEntry<RoleDraft>): boolean => toldRefusals.has(draft);
export const roleSurface = defineRetainedSurface<RoleDraft>('advisor-roles', { retireOnChapterSwitch: true });
export type RoleKey = RetainedDraftKey<RoleDraft>;
export const emptyRoleDraft: RoleDraft = { chapter: '', name: '', search: { query: '', page: 0 }, person: '', unit: '' };

// Pages that say whether a chapter has a Steward read again on every answer.
const roleAnswers = new Set<() => void>();
export function onRoleAnswered(read: () => void): () => void {
  roleAnswers.add(read);
  return () => { roleAnswers.delete(read); };
}

// The deadline bounds the screen's wait, not the write. Only this ticket can
// wake a fresh read, even if the desk unmounted before the server answered.
export async function submitRole(writer: MobileSessionWriter, entry: RetainedDraftEntry<RoleDraft>) {
  const { key, value } = entry;
  if (!value.role || value.started !== undefined || readRetainedDraft(key) !== entry) return;
  const ticket = writeRetainedDraft(key, { ...value, started: Date.now(), refusal: undefined }, true);
  if (!ticket) return;
  const next = { ...ticket.value, search: { ...value.search } };
  try {
    await changeRole(writer, value.chapter, value.person, value.role, !value.removing, value.unit);
  } catch (error) {
    next.refusal = roleFailure(error);
    if (next.refusal) next.started = undefined;
  }
  settleRetainedDraft(ticket, next);
  for (const read of roleAnswers) read();
}

// A change of grant direction is never another authorization to submit.
// Require a visible member before treating an absent grant as a removal.
export function verifyRoleDraft(draft: RoleDraft, access: Access, self: string | undefined) {
  const { person, role, removing, unit } = draft;
  const member = access.members.find(row => row.id === person && row.id !== self);
  const grant = access.grants.find(row => row.userId === person && row.role === role);
  const allowed = member && role && access.grantableRoles.includes(role) && !grant?.organizationGrantBacked;
  const matches = allowed && (removing ? !grant : grant && (role !== 'steward' || grant.unitId === unit));
  const chosen = allowed && Boolean(grant) === removing;
  return { member, matches, chosen };
}
