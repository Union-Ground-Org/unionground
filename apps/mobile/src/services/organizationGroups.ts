import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { ReadDeadlineError } from '../lib/readDeadline';
import { businessRpc, businessRpcProvenance } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

export const ADMIN_GROUP_PAGE_LIMIT = 25;
export const GROUP_NAME_MAX = 120;
export const GROUP_KIND_MAX = 80;
const MAX_PATH_SCAN_PAGES = 40;

// #9491: where a row sits in the tree. An answer without it (a server from
// before groups above chapters) leaves both fields out.
const GROUP_LEVELS = ['top', 'above', 'chapter', 'unit', 'inside'] as const;
export type OrganizationGroupLevel = (typeof GROUP_LEVELS)[number];

export type AdminOrganizationGroup = {
  id: string;
  name: string;
  kind: string;
  level?: OrganizationGroupLevel;
  chapterId?: string;
};

export type AdminOrganizationGroupPage = {
  items: AdminOrganizationGroup[];
  hasMore: boolean;
  canAdd: boolean;
  /** The page sits above the chapters: a region can be added and a chapter moved here. */
  canArrange?: boolean;
};

/** `path` names every group from the first one below the organization down to this one. */
export type GroupPlace = { id: string; name: string; kind: string; path: string };
export type GroupOfficerRole = 'coordinator' | 'vp';
export type GroupOfficer = { userId: string; name: string; role: GroupOfficerRole; chapters: string[]; groups: string[] };
export type GroupArrangement = { places: GroupPlace[]; officers: GroupOfficer[] };

const MOVE_ROLES = ['steward', 'coordinator', 'vp'] as const;
const MOVE_SETTINGS = ['forms', 'templates', 'workload'] as const;
export type MovedPerson = { userId: string; name: string; role: (typeof MOVE_ROLES)[number] };
export type MoveSetting = (typeof MOVE_SETTINGS)[number];
export type ChapterMoveCheck = {
  moves: boolean;
  seen: string;
  gains: MovedPerson[];
  gainsCount: number;
  loses: MovedPerson[];
  losesCount: number;
  settings: MoveSetting[];
  settingsReleased: boolean;
  timeZone: string | null;
  timeZoneAfter: string | null;
  noticesGained: number;
  noticesLost: number;
};

export type CreateOrganizationGroupInput = {
  id: string;
  parentId: string;
  name: string;
  kind: string;
};

export type CreatedOrganizationGroup = {
  id: string;
  parentId: string;
  name: string;
  kind: string;
};

export type OrganizationGroupErrorKind = 'denied' | 'unavailable' | 'invalid' | 'conflict' | 'error';

export type RevalidatedOrganizationGroupPath =
  | { status: 'valid'; trail: AdminOrganizationGroup[] }
  | { status: 'mismatch' }
  | { status: 'cancelled' };

// Mirrors 20261211131500_admin_create_organization_groups.sql (ledger 1758):
// NFKC-folded names must contain a letter or number and no invisible/format
// or bidi characters; neither name nor kind may contain control characters.
const CONTROL_CHARS = /\p{Cc}/u;
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const INVISIBLE_OR_FORMAT_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/u;

export function trimGroupInput(value: string): string {
  return value.trim();
}

export function codePointLength(value: string): number {
  return [...value].length;
}

export function isValidOrganizationGroupName(value: string): boolean {
  const trimmed = trimGroupInput(value);
  const length = codePointLength(trimmed);
  if (length < 1 || length > GROUP_NAME_MAX || CONTROL_CHARS.test(value)) return false;
  const folded = trimmed.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  return LETTER_OR_NUMBER.test(folded) && !INVISIBLE_OR_FORMAT_CHARS.test(folded);
}

export function isValidOrganizationGroupKind(value: string): boolean {
  const trimmed = trimGroupInput(value);
  const length = codePointLength(trimmed);
  return length >= 1 && length <= GROUP_KIND_MAX && !CONTROL_CHARS.test(value);
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function classifyOrganizationGroupError(error: unknown): OrganizationGroupErrorKind {
  if (error instanceof ReadDeadlineError) return 'error';
  const provenance = businessRpcProvenance(error);
  if (error instanceof WriterSessionChanged && provenance === null) return 'denied';
  if (provenance !== null) {
    // Only a 4xx response with PostgREST's own error shape proves the call
    // rolled back or never ran; 5xx, transport status 0, or a gateway body
    // stays 'error' (uncertain on writes).
    if (!provenance.postgrestShape || provenance.httpStatus < 400 || provenance.httpStatus > 499) {
      return 'error';
    }
  }
  if (!error || typeof error !== 'object') return 'error';
  const record = error as { code?: unknown; status?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const status = typeof record.status === 'number' ? record.status : provenance?.httpStatus ?? 0;
  if (code === '42501' || status === 401 || status === 403) return 'denied';
  if (code === 'PGRST202' || code === '42883') return 'unavailable';
  if (code === '22023') return 'invalid';
  if (code === '23505') return 'conflict';
  return 'error';
}

export function parseAdminOrganizationGroupPage(data: unknown): AdminOrganizationGroupPage {
  if (!data || typeof data !== 'object') throw new Error('Invalid group directory receipt');
  const record = data as { items?: unknown; hasMore?: unknown; canAdd?: unknown; canArrange?: unknown };
  if (
    !Array.isArray(record.items)
    || typeof record.hasMore !== 'boolean'
    || typeof record.canAdd !== 'boolean'
    || record.items.length > ADMIN_GROUP_PAGE_LIMIT
    || (record.hasMore && record.items.length === 0)
  ) {
    throw new Error('Invalid group directory receipt');
  }
  const items: AdminOrganizationGroup[] = [];
  const seen = new Set<string>();
  for (const raw of record.items) {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid group directory receipt');
    const row = raw as { id?: unknown; name?: unknown; kind?: unknown; level?: unknown; chapterId?: unknown };
    if (!nonEmptyText(row.id) || !nonEmptyText(row.name) || !nonEmptyText(row.kind) || seen.has(row.id)) {
      throw new Error('Invalid group directory receipt');
    }
    seen.add(row.id);
    const level = GROUP_LEVELS.find((known) => known === row.level);
    items.push({
      id: row.id, name: row.name, kind: row.kind,
      ...(level ? { level } : {}),
      ...(level === 'chapter' && nonEmptyText(row.chapterId) ? { chapterId: row.chapterId } : {}),
    });
  }
  return { items, hasMore: record.hasMore, canAdd: record.canAdd, ...(record.canArrange === true ? { canArrange: true } : {}) };
}

export function parseCreatedOrganizationGroup(data: unknown, expectedId: string, expectedParentId: string): CreatedOrganizationGroup {
  if (!data || typeof data !== 'object') throw new Error('Invalid group creation receipt');
  const row = data as { id?: unknown; parentId?: unknown; name?: unknown; kind?: unknown };
  if (
    !nonEmptyText(row.id)
    || row.id !== expectedId
    || !nonEmptyText(row.parentId)
    || row.parentId !== expectedParentId
    || !nonEmptyText(row.name)
    || !nonEmptyText(row.kind)
  ) {
    throw new Error('Invalid group creation receipt');
  }
  return { id: row.id, parentId: row.parentId, name: row.name, kind: row.kind };
}

export async function listAdminOrganizationGroupChildren(
  writer: MobileSessionWriter,
  organizationId: string,
  parentId: string | null = null,
  afterId: string | null = null,
): Promise<AdminOrganizationGroupPage> {
  if (!organizationId) throw new Error('Expected organization is required');
  const data = await businessRpc(writer, 'list_admin_organization_group_children', {
    p_selected_hat: 'admin',
    p_expected_organization_id: organizationId,
    p_parent_id: parentId,
    p_after_id: afterId,
    p_limit: ADMIN_GROUP_PAGE_LIMIT,
  });
  return parseAdminOrganizationGroupPage(data);
}

// Revalidate every edge of a cached trail from root, paginating sibling pages
// and replacing each node with its fresh name/kind from the server. Any edge
// absent after exhausting its parent's pages returns 'mismatch' so a moved unit
// never displays an obsolete chapter path or replays a save under it.
export async function revalidateOrganizationGroupPath(
  writer: MobileSessionWriter,
  organizationId: string,
  trail: readonly AdminOrganizationGroup[],
  shouldContinue?: () => boolean,
): Promise<RevalidatedOrganizationGroupPath> {
  if (shouldContinue && !shouldContinue()) return { status: 'cancelled' };
  if (trail.length === 0) return { status: 'valid', trail: [] };
  const freshTrail: AdminOrganizationGroup[] = [];
  let parentId: string | null = null;
  for (const step of trail) {
    let afterId: string | null = null;
    let found: AdminOrganizationGroup | null = null;
    for (let pageIndex = 0; pageIndex < MAX_PATH_SCAN_PAGES; pageIndex += 1) {
      if (shouldContinue && !shouldContinue()) return { status: 'cancelled' };
      const page = await listAdminOrganizationGroupChildren(writer, organizationId, parentId, afterId);
      if (shouldContinue && !shouldContinue()) return { status: 'cancelled' };
      const match = page.items.find((item) => item.id === step.id);
      if (match) {
        found = match;
        break;
      }
      if (!page.hasMore || page.items.length === 0) {
        return { status: 'mismatch' };
      }
      const nextCursor = page.items.at(-1)!.id;
      if (nextCursor === afterId) {
        throw new Error('Group directory cursor did not advance');
      }
      afterId = nextCursor;
    }
    if (!found) {
      throw new Error('Group path verification exceeded page limit');
    }
    freshTrail.push(found);
    parentId = found.id;
  }
  return { status: 'valid', trail: freshTrail };
}

export async function createOrganizationGroup(
  writer: MobileSessionWriter,
  organizationId: string,
  input: CreateOrganizationGroupInput,
): Promise<CreatedOrganizationGroup> {
  if (!organizationId) throw new Error('Expected organization is required');
  const data = await businessRpc(writer, 'create_organization_group', {
    p_selected_hat: 'admin',
    p_expected_organization_id: organizationId,
    p_group_id: input.id,
    p_parent_id: input.parentId,
    p_name: input.name,
    p_kind: input.kind,
  });
  return parseCreatedOrganizationGroup(data, input.id, input.parentId);
}

const rowsOf = (value: unknown): Record<string, unknown>[] | null =>
  Array.isArray(value) && value.every((row) => Boolean(row) && typeof row === 'object') ? value as Record<string, unknown>[] : null;
const textsOf = (value: unknown): string[] => Array.isArray(value) ? value.filter(nonEmptyText) : [];
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Every group's whole path, so two districts with one name can be told apart.
// A group whose parent is not listed starts its path.
function groupPath(rows: readonly Record<string, unknown>[], start: Record<string, unknown>): string {
  const names: string[] = [];
  let at: Record<string, unknown> | undefined = start;
  for (let left = rows.length; at && left > 0; left -= 1) {
    if (nonEmptyText(at.name)) names.unshift(at.name);
    const parentId: unknown = at.parentId;
    at = rows.find((row) => row.id === parentId);
  }
  return names.join(' / ');
}

// The groups a chapter can move into, and each chapter's Coordinators and
// Presidents with the groups assigned to them (#9491).
export function parseGroupArrangement(data: unknown): GroupArrangement {
  const payload = data && typeof data === 'object' ? data as { groups?: unknown; officers?: unknown } : {};
  const groups = rowsOf(payload.groups);
  const officers = rowsOf(payload.officers);
  if (!groups || !officers) throw new Error('Invalid group arrangement receipt');
  return {
    places: groups.filter((row) => row.officers === true).map((row) => {
      if (!nonEmptyText(row.id) || !nonEmptyText(row.name) || !nonEmptyText(row.kind)) throw new Error('Invalid group arrangement receipt');
      return { id: row.id, name: row.name, kind: row.kind, path: groupPath(groups, row) };
    }),
    officers: officers.map((row) => {
      if (!nonEmptyText(row.userId) || (row.role !== 'coordinator' && row.role !== 'vp')) throw new Error('Invalid group arrangement receipt');
      return { userId: row.userId, name: nonEmptyText(row.name) ? row.name : '', role: row.role, chapters: textsOf(row.chapters), groups: textsOf(row.groups) };
    }),
  };
}

function movedPeople(value: unknown): MovedPerson[] {
  return (rowsOf(value) ?? [{}]).map((row) => {
    const role = MOVE_ROLES.find((known) => known === row.role);
    if (!nonEmptyText(row.userId) || !role) throw new Error('Invalid campaign move check');
    return { userId: row.userId, name: nonEmptyText(row.name) ? row.name : '', role };
  });
}

export function parseChapterMoveCheck(data: unknown, chapterId: string, groupId: string | null): ChapterMoveCheck {
  const row = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const settings = Array.isArray(row.settings) ? row.settings.map((key) => MOVE_SETTINGS.find((known) => known === key)) : [undefined];
  const { gainsCount, losesCount, noticesGained, noticesLost } = row;
  if (
    row.chapterId !== chapterId || !nonEmptyText(row.to) || (groupId !== null && row.to !== groupId)
    || typeof row.moves !== 'boolean' || typeof row.settingsReleased !== 'boolean' || !nonEmptyText(row.seen)
    || !isCount(gainsCount) || !isCount(losesCount) || !isCount(noticesGained) || !isCount(noticesLost)
    || settings.some((key) => key === undefined)
  ) {
    throw new Error('Invalid campaign move check');
  }
  return {
    moves: row.moves, seen: row.seen, gains: movedPeople(row.gains), gainsCount, loses: movedPeople(row.loses), losesCount,
    settings: settings.filter((key) => key !== undefined), settingsReleased: row.settingsReleased,
    timeZone: nonEmptyText(row.timeZone) ? row.timeZone : null, timeZoneAfter: nonEmptyText(row.timeZoneAfter) ? row.timeZoneAfter : null,
    noticesGained, noticesLost,
  };
}

function changedReceipt(data: unknown): boolean {
  const changed = data && typeof data === 'object' ? (data as { changed?: unknown }).changed : null;
  if (typeof changed !== 'boolean') throw new Error('Invalid group change receipt');
  return changed;
}

/** What the Admin read no longer holds, so nothing moved and it must be read again. */
export function isStaleMove(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && (error as { code?: unknown }).code === 'PT409';
}

export async function readGroupArrangement(writer: MobileSessionWriter, organizationId: string): Promise<GroupArrangement> {
  return parseGroupArrangement(await businessRpc(writer, 'list_organization_group_role_anchors', { p_organization_id: organizationId }));
}

// No group named is the organization's top group: the chapter leaves every region.
export async function readChapterMove(
  writer: MobileSessionWriter, organizationId: string, chapterId: string, groupId: string | null,
): Promise<ChapterMoveCheck> {
  return parseChapterMoveCheck(await businessRpc(writer, 'preview_chapter_group_move', {
    p_selected_hat: 'admin', p_expected_organization_id: organizationId, p_chapter_id: chapterId, p_group_id: groupId,
  }), chapterId, groupId);
}

export async function moveChapterToGroup(
  writer: MobileSessionWriter, organizationId: string, chapterId: string, groupId: string | null, seen: string,
): Promise<boolean> {
  return changedReceipt(await businessRpc(writer, 'move_chapter_to_group', {
    p_selected_hat: 'admin', p_expected_organization_id: organizationId, p_chapter_id: chapterId, p_group_id: groupId, p_seen: seen,
  }));
}

export async function setGroupOfficer(
  writer: MobileSessionWriter, organizationId: string, officer: Pick<GroupOfficer, 'userId' | 'role'>, groupId: string, enabled: boolean,
): Promise<boolean> {
  return changedReceipt(await businessRpc(writer, 'set_organization_group_role_anchor', {
    p_organization_id: organizationId, p_user_id: officer.userId, p_role: officer.role, p_group_id: groupId, p_enabled: enabled,
  }));
}
