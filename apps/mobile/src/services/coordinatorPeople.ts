import { withReadDeadline } from '../lib/readDeadline';
import type { MobileSessionWriter } from './supabase';

// Live phone RPC adapters for Coordinator People (#13238) against the deployed
// G8 migrations (20261211151500_coordinator_people_lifecycle.sql and
// 20261211153000_coordinator_people_timeline.sql), and the member search of
// 20261216120100, as src/features/organizerPeople/api.js calls it.

export const NEXT_STEP_MAX = 1000;
// What search_coordinator_people_candidates takes and answers at most.
export const PEOPLE_QUERY_MIN = 2;
export const PEOPLE_QUERY_MAX = 100;
export const PEOPLE_SEARCH_LIMIT = 20;

export type CoordinatorPeopleChapterOption = {
  value: string;
  label: string;
};

export type CoordinatorPeopleStage = {
  id: string;
  en: string;
  es: string;
};

export type CoordinatorPeopleList = {
  id: string;
  name: string;
  chapterId: string;
  revision: number;
  timeZone: string | null;
  chapters: CoordinatorPeopleChapterOption[];
  stages: CoordinatorPeopleStage[];
};

export type CoordinatorPeopleGoal =
  | { hidden: true; reason?: string }
  | { hidden?: false; completed: number; target: number; label?: string };

export type CoordinatorPeopleFilterCounts = {
  total: number | null;
  chapter: Record<string, number | null> | null;
  stage: Record<string, number | null> | null;
  needsFollowUp: number | null;
};

export type CoordinatorPersonRecord = {
  id: string;
  name: string;
  role: string | null;
  chapterId: string | null;
  chapter: string | null;
  stageId: string | null;
  lastContactAt: string | null;
  nextStep: string;
  needsFollowUp: boolean;
  revision: number;
  timeZone: string | null;
};

export type CoordinatorPersonCurrent = {
  id: string;
  stageId: string | null;
  lastContactAt: string | null;
  nextStep: string;
  needsFollowUp: boolean;
  revision: number;
};

export type CoordinatorPeoplePage = {
  people: CoordinatorPersonRecord[];
  nextCursor: string | null;
  filterCounts: CoordinatorPeopleFilterCounts | null;
  goal: CoordinatorPeopleGoal | null;
  privacyReason: string | null;
};

export type CoordinatorPeopleCandidate = {
  userId: string;
  fullName: string;
};

export type CoordinatorPeopleHistoryEntry = {
  id: string;
  kind: 'contact' | 'next_step';
  recordedAt: string;
  nextStep: string | null;
};

export type CoordinatorPeopleHistoryCursor = {
  before: string;
  id: string;
};

export type CoordinatorPeopleHistoryPage = {
  entries: CoordinatorPeopleHistoryEntry[];
  nextCursor: CoordinatorPeopleHistoryCursor | null;
};

export type CoordinatorPeopleFilters = {
  chapter: string | null;
  stage: string | null;
  followUp: boolean;
};

export type CoordinatorPeopleUpdateInput = {
  listId: string;
  memberId: string;
  expectedRevision: number;
  requestId: string;
  changes: {
    stageId: string | null;
    nextStep: string;
    needsFollowUp: boolean;
  };
  recordContact: boolean;
};

export type CoordinatorPeopleErrorReason = 'denied' | 'conflict' | 'invalid' | 'failed';

export class CoordinatorPeopleError extends Error {
  constructor(
    readonly reason: CoordinatorPeopleErrorReason,
    readonly code?: string,
    readonly status?: number,
    message?: string,
    /** #16383: refused, and yet the contact of exactly this save is on record: somebody saved after it. */
    readonly contactStored: boolean = false,
  ) {
    super(message || `Coordinator people request failed (${reason}).`);
  }
}

type RawRpcError = {
  code?: unknown;
  status?: unknown;
  message?: unknown;
  details?: unknown;
};

export function isCoordinatorPeopleDenied(error: unknown): boolean {
  if (error instanceof CoordinatorPeopleError) return error.reason === 'denied';
  if (!error || typeof error !== 'object') return false;
  const raw = error as RawRpcError;
  return raw.code === '42501' || raw.status === 401 || raw.status === 403;
}

export function classifyCoordinatorPeopleError(error: unknown, fallback: string): CoordinatorPeopleError {
  if (error instanceof CoordinatorPeopleError) return error;
  const raw = (error && typeof error === 'object' ? error : {}) as RawRpcError;
  const code = typeof raw.code === 'string' ? raw.code : undefined;
  const status = typeof raw.status === 'number' ? raw.status : undefined;
  const message = typeof raw.message === 'string' && raw.message ? raw.message : fallback;
  if (code === '42501' || status === 401 || status === 403) {
    return new CoordinatorPeopleError('denied', code, status, message);
  }
  if (code === 'PT409') {
    // A database that does not know yet answers like any other change.
    return new CoordinatorPeopleError('conflict', code, status, message, raw.details === 'people_changed_contact_stored');
  }
  if (code === '22023') {
    return new CoordinatorPeopleError('invalid', code, status, message);
  }
  return new CoordinatorPeopleError('failed', code, status, message);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asList(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function asCountMap(value: unknown): Record<string, number | null> | null {
  const obj = asRecord(value);
  if (!obj) return null;
  const result: Record<string, number | null> = {};
  for (const [key, entry] of Object.entries(obj)) {
    result[key] = asCount(entry);
  }
  return result;
}

export function normalizeFilterCounts(raw: unknown): CoordinatorPeopleFilterCounts | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    total: asCount(obj.total),
    chapter: asCountMap(obj.chapters),
    stage: asCountMap(obj.stages),
    needsFollowUp: asCount(obj.followUp),
  };
}

function normalizeGoal(raw: unknown): CoordinatorPeopleGoal | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  if (obj.hidden === true) {
    return {
      hidden: true,
      reason: typeof obj.reason === 'string' ? obj.reason : undefined,
    };
  }
  const completed = typeof obj.completed === 'number' && Number.isFinite(obj.completed) && obj.completed >= 0 ? obj.completed : null;
  const target = typeof obj.target === 'number' && Number.isFinite(obj.target) && obj.target > 0 ? obj.target : null;
  if (completed === null || target === null) return null;
  return {
    completed,
    target,
    label: typeof obj.label === 'string' && obj.label ? obj.label : undefined,
  };
}

function normalizeList(raw: unknown): CoordinatorPeopleList | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = asString(obj.id);
  const name = asString(obj.name);
  const chapterId = asString(obj.chapterId);
  const revision = typeof obj.revision === 'number' && Number.isSafeInteger(obj.revision) ? obj.revision : 1;
  if (!id || !name || !chapterId) return null;
  const rawChapters = Array.isArray(obj.chapters) ? obj.chapters : [];
  const chapters: CoordinatorPeopleChapterOption[] = [];
  for (const item of rawChapters) {
    const ch = asRecord(item);
    const value = asString(ch?.value);
    const label = asString(ch?.label);
    if (value && label) chapters.push({ value, label });
  }
  const rawStages = Array.isArray(obj.stages) ? obj.stages : [];
  const stages: CoordinatorPeopleStage[] = [];
  for (const item of rawStages) {
    const st = asRecord(item);
    const stId = asString(st?.id);
    const en = asString(st?.en);
    const es = asString(st?.es);
    if (stId && en && es) stages.push({ id: stId, en, es });
  }
  return {
    id,
    name,
    chapterId,
    revision,
    timeZone: asString(obj.timeZone),
    chapters,
    stages,
  };
}

function normalizePerson(raw: unknown): CoordinatorPersonRecord | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = asString(obj.id);
  const name = asString(obj.name);
  const revision = typeof obj.revision === 'number' && Number.isSafeInteger(obj.revision) ? obj.revision : null;
  if (!id || !name || revision === null) return null;
  return {
    id,
    name,
    role: asString(obj.role),
    chapterId: asString(obj.chapterId),
    chapter: asString(obj.chapter),
    stageId: asString(obj.stageId),
    lastContactAt: asString(obj.lastContactAt),
    nextStep: typeof obj.nextStep === 'string' ? obj.nextStep : '',
    needsFollowUp: Boolean(obj.needsFollowUp),
    revision,
    timeZone: asString(obj.timeZone),
  };
}

function normalizeCurrentPerson(raw: unknown): CoordinatorPersonCurrent | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = asString(obj.id);
  const revision = typeof obj.revision === 'number' && Number.isSafeInteger(obj.revision) ? obj.revision : null;
  if (!id || revision === null) return null;
  return {
    id,
    stageId: asString(obj.stageId),
    lastContactAt: asString(obj.lastContactAt),
    nextStep: typeof obj.nextStep === 'string' ? obj.nextStep : '',
    needsFollowUp: Boolean(obj.needsFollowUp),
    revision,
  };
}

function normalizeHistoryEntry(raw: unknown): CoordinatorPeopleHistoryEntry | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = asString(obj.id);
  const kind = obj.kind === 'contact' || obj.kind === 'next_step' ? obj.kind : null;
  const recordedAt = asString(obj.recordedAt);
  if (!id || !kind || !recordedAt) return null;
  return {
    id,
    kind,
    recordedAt,
    nextStep: typeof obj.nextStep === 'string' ? obj.nextStep : null,
  };
}

function normalizeHistoryCursor(raw: unknown): CoordinatorPeopleHistoryCursor | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const before = asString(obj.before);
  const id = asString(obj.id);
  return before && id ? { before, id } : null;
}

export type CoordinatorPeopleRequestOptions = {
  /** Invoked when a 401/403/42501 refusal arrives on the underlying RPC, even after the read deadline elapsed. */
  onDenied?: () => void;
};

type RpcReply = { data: unknown; error: unknown; status?: number };
type CoordinatorPeopleRpcClient = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<RpcReply>;
};

function attachRpcStatus(error: unknown, status: number | undefined): unknown {
  if (error && typeof error === 'object' && status !== undefined && (error as RawRpcError).status === undefined) {
    return { ...error, status };
  }
  return error;
}

async function callRpc(
  writer: MobileSessionWriter,
  name: string,
  args: Record<string, unknown> | undefined,
  fallback: string,
  options?: CoordinatorPeopleRequestOptions,
): Promise<unknown> {
  const rpcPromise: Promise<RpcReply> = Promise.resolve()
    .then(() => writer.client())
    .then((client: CoordinatorPeopleRpcClient) =>
      Promise.resolve(args === undefined ? client.rpc(name) : client.rpc(name, args)),
    );
  const onDenied = options?.onDenied;
  if (onDenied) {
    let notified = false;
    const notifyOnce = () => {
      if (notified) return;
      notified = true;
      onDenied();
    };
    // Observe the original RPC promise before racing withReadDeadline so a
    // 401/403/42501 refusal arriving after the 20s deadline still triggers revocation.
    void rpcPromise.then(
      (reply) => {
        if (reply.error && isCoordinatorPeopleDenied(attachRpcStatus(reply.error, reply.status))) {
          notifyOnce();
        }
      },
      (error: unknown) => {
        if (isCoordinatorPeopleDenied(error)) notifyOnce();
      },
    );
  }
  const reply: RpcReply = await withReadDeadline(rpcPromise);
  if (reply.error) {
    throw classifyCoordinatorPeopleError(attachRpcStatus(reply.error, reply.status), fallback);
  }
  return reply.data;
}

export async function listCoordinatorPeopleLists(
  writer: MobileSessionWriter,
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPeopleList[]> {
  const data = await callRpc(writer, 'list_coordinator_people_lists', undefined, 'Load people lists', options);
  if (!Array.isArray(data)) return [];
  const lists: CoordinatorPeopleList[] = [];
  for (const item of data) {
    const normalized = normalizeList(item);
    if (normalized) lists.push(normalized);
  }
  return lists;
}

export async function loadCoordinatorPeoplePage(
  writer: MobileSessionWriter,
  params: {
    listId: string;
    chapter?: string | null;
    stage?: string | null;
    followUp?: boolean;
    cursor?: string | null;
  },
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPeoplePage> {
  const filters: Record<string, unknown> = {};
  if (params.chapter) filters.chapter = params.chapter;
  if (params.stage) filters.stage = params.stage;
  if (params.followUp) filters.followUp = true;
  if (params.cursor) filters.cursor = params.cursor;
  const data = await callRpc(
    writer,
    'get_coordinator_people_page',
    { p_list: params.listId, p_filters: filters },
    'Load people page',
    options,
  );
  const obj = asRecord(data);
  const rawPeople = Array.isArray(obj?.people) ? obj.people : [];
  const people: CoordinatorPersonRecord[] = [];
  for (const item of rawPeople) {
    const normalized = normalizePerson(item);
    if (normalized) people.push(normalized);
  }
  return {
    people,
    nextCursor: asString(obj?.nextCursor),
    filterCounts: normalizeFilterCounts(obj?.filterCounts),
    goal: normalizeGoal(obj?.goal),
    privacyReason: asString(obj?.privacyReason),
  };
}

export async function loadCoordinatorPeoplePerson(
  writer: MobileSessionWriter,
  params: { listId: string; memberId: string },
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPersonCurrent | null> {
  const data = await callRpc(
    writer,
    'get_coordinator_people_person',
    { p_list: params.listId, p_member: params.memberId },
    'Load person record',
    options,
  );
  return normalizeCurrentPerson(data);
}

export async function updateCoordinatorPeopleCurrent(
  writer: MobileSessionWriter,
  input: CoordinatorPeopleUpdateInput,
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPersonCurrent | null> {
  const p_update = {
    listId: input.listId,
    memberId: input.memberId,
    expectedRevision: input.expectedRevision,
    requestId: input.requestId,
    changes: {
      stageId: input.changes.stageId ?? null,
      nextStep: String(input.changes.nextStep ?? ''),
      needsFollowUp: Boolean(input.changes.needsFollowUp),
    },
    recordContact: Boolean(input.recordContact),
  };
  const data = await callRpc(
    writer,
    'update_coordinator_people_current',
    { p_update },
    'Update person record',
    options,
  );
  return normalizeCurrentPerson(data);
}

export async function loadCoordinatorPeopleHistory(
  writer: MobileSessionWriter,
  params: {
    listId: string;
    memberId: string;
    before?: string | null;
    beforeId?: string | null;
  },
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPeopleHistoryPage> {
  const data = await callRpc(
    writer,
    'get_coordinator_people_history',
    {
      p_list: params.listId,
      p_member: params.memberId,
      p_before: params.before ?? null,
      p_before_id: params.beforeId ?? null,
    },
    'Load contact timeline',
    options,
  );
  const obj = asRecord(data);
  const rawEntries = Array.isArray(obj?.entries) ? obj.entries : [];
  const entries: CoordinatorPeopleHistoryEntry[] = [];
  for (const item of rawEntries) {
    const normalized = normalizeHistoryEntry(item);
    if (normalized) entries.push(normalized);
  }
  return {
    entries,
    nextCursor: normalizeHistoryCursor(obj?.nextCursor),
  };
}

/** The members of the list's chapter whose name holds the query, by name, at most PEOPLE_SEARCH_LIMIT. */
export async function searchCoordinatorPeopleCandidates(
  writer: MobileSessionWriter,
  params: { listId: string; query: string },
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPeopleCandidate[]> {
  const data = await callRpc(
    writer,
    'search_coordinator_people_candidates',
    { p_list: params.listId, p_query: params.query },
    'Search workers for the list',
    options,
  );
  // An unreadable answer is a failed search, never "nobody has that name".
  const found = asList(data);
  if (!found) throw new CoordinatorPeopleError('failed');
  const candidates: CoordinatorPeopleCandidate[] = [];
  for (const item of found) {
    const row = asRecord(item);
    const userId = asString(row?.userId);
    const fullName = asString(row?.fullName);
    if (userId && fullName) candidates.push({ userId, fullName });
  }
  return candidates;
}

/** Puts a member on the list and answers their record, also when they were on it already. */
export async function addCoordinatorPeopleMember(
  writer: MobileSessionWriter,
  params: { listId: string; memberId: string },
  options?: CoordinatorPeopleRequestOptions,
): Promise<CoordinatorPersonCurrent | null> {
  const data = await callRpc(
    writer,
    'add_coordinator_people_member',
    { p_list: params.listId, p_member: params.memberId },
    'Add worker to list',
    options,
  );
  return normalizeCurrentPerson(data);
}
