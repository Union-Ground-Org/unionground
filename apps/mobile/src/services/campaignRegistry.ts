import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';
// Staff campaign registry for the native apps
// (BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113,
// #8630): the same RPCs the web registry calls (src/lib/campaignApi.js). The
// database checks the staff role, the organization boundary and each state
// change; this file only shapes the answers.
import type { SaveCampaignDraftArgs } from '../lib/campaignDraft';
import { withReadDeadline } from '../lib/readDeadline';
import { getSupabaseClient } from './supabase';

export const CAMPAIGN_REGISTRY_RPC_NAMES = Object.freeze({
  page: 'get_staff_vote_campaigns',
  publish: 'publish_vote_campaign',
  close: 'close_vote_campaign',
  deleteDraft: 'delete_vote_campaign_draft',
  saveDraft: 'save_vote_campaign_draft',
  listArchived: 'list_archived_vote_campaign_drafts',
  restoreDraft: 'restore_vote_campaign_draft',
});

// One registry page; the screen asks for the next one only when the person
// reaches the end of the list.
export const CAMPAIGN_REGISTRY_PAGE_SIZE = 20;

export type CampaignKind = 'ballot' | 'pulse';
export type CampaignState = 'draft' | 'open' | 'closed';
export type CampaignFilter = 'all' | CampaignState;

export type StaffCampaign = {
  id: string;
  kind: CampaignKind;
  state: CampaignState;
  scope: 'chapter' | 'union' | null;
  active: boolean;
  titleEn: string;
  titleEs: string;
  bodyEn: string;
  closesAt: string;
  quorumTarget: number | null;
  optionCount: number;
  publishedAt?: string | null;
  draftActions?: { publish: boolean; deleteDraft: boolean; unverified: boolean };
};

export type CampaignCounts = Record<CampaignFilter, number>;

export type CampaignRegistryPage = {
  campaigns: StaffCampaign[];
  counts: CampaignCounts;
  // The opaque keyset cursor the next page is read with; null on the last page.
  nextCursor: Record<string, unknown> | null;
  // #9099 part 3: whether this account may write a chapter-wide or a
  // union-wide draft (private.can_manage_vote_scope, as the registry reports).
  canManageChapter: boolean;
  canManageUnion: boolean;
  // #9533 (B-43): the registry said, in so many words, that this account cannot
  // manage the organization's scope, so the organization's ballots and pulses
  // are left out of this list. Only an explicit false sets it, as on the website
  // (CampaignsView registry.canManageUnion === false): an answer without the
  // field says nothing.
  organizationVotesElsewhere: boolean;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

// A row the screen cannot name, place or act on is left out rather than drawn
// with invented fields.
export function normalizeStaffCampaign(value: unknown): StaffCampaign | null {
  const row = record(value);
  if (!row) return null;
  const id = text(row.id);
  const kind = row.kind === 'ballot' || row.kind === 'pulse' ? row.kind : null;
  const state = row.state === 'draft' || row.state === 'open' || row.state === 'closed' ? row.state : null;
  const titleEn = text(row.titleEn).trim();
  if (!id || !kind || !state || !titleEn) return null;
  return {
    id,
    kind,
    state,
    scope: row.scope === 'chapter' || row.scope === 'union' ? row.scope : null,
    active: row.active === true,
    titleEn,
    titleEs: text(row.titleEs).trim(),
    bodyEn: text(row.bodyEn).trim(),
    closesAt: text(row.closesAt),
    quorumTarget: kind === 'ballot' && typeof row.quorumTarget === 'number' ? row.quorumTarget : null,
    optionCount: Array.isArray(row.options) ? row.options.length : 0,
    ...(row.publishedAt === null || typeof row.publishedAt === 'string' ? { publishedAt: row.publishedAt } : {}),
  };
}

export function normalizeCampaignRegistryPage(value: unknown): CampaignRegistryPage {
  const data = record(value);
  if (!data) throw new Error('The campaign registry did not answer.');
  const counts = record(data.counts);
  return {
    campaigns: (Array.isArray(data.campaigns) ? data.campaigns as unknown[] : []).flatMap((row) => {
      const campaign = normalizeStaffCampaign(row);
      return campaign ? [campaign] : [];
    }),
    counts: { all: count(counts?.all), draft: count(counts?.draft), open: count(counts?.open), closed: count(counts?.closed) },
    nextCursor: record(data.nextCursor),
    canManageChapter: data.canManageChapter === true,
    canManageUnion: data.canManageUnion === true,
    organizationVotesElsewhere: data.canManageUnion === false,
  };
}

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const client = getSupabaseClient();
  if (!client) throw new Error('The secure mobile backend is not configured.');
  const result: { data: unknown; error: unknown; status?: number } = await client.rpc(name, args);
  if (result.error) {
    if (typeof result.error === 'object' && result.error !== null && typeof result.status === 'number' && !('status' in result.error)) {
      throw Object.assign(result.error, { status: result.status });
    }
    throw result.error;
  }
  return result.data;
}

export type CampaignQuorum = { totalVotes: number; quorumTarget: number };
export type PublishedBallotOption = { optionId: string; label: string; labelEs: string; votes: number };

export async function loadPublishedBallotOptions(ballotId: string): Promise<PublishedBallotOption[] | null> {
  const data = record(await withReadDeadline(rpc('get_ballot_tally', { p_ballot_id: ballotId })));
  // An open ballot returns null options, not a tally of zero.
  if (data?.ballotId !== ballotId || !Array.isArray(data.options)) return null;

  const results: PublishedBallotOption[] = [];
  for (const value of data.options as unknown[]) {
    const option = record(value);
    const optionId = text(option?.optionId);
    const label = text(option?.label);
    const votes = option?.votes;
    if (!optionId || !label || typeof votes !== 'number' || !Number.isSafeInteger(votes) || votes < 0) return null;
    results.push({ optionId, label, labelEs: text(option?.labelEs), votes });
  }
  return results;
}

// Keep only the two aggregates even if a close races the request and the
// server also includes published option results.
export async function loadCampaignQuorum(ballotId: string): Promise<CampaignQuorum | null> {
  try {
    const data = record(await withReadDeadline(rpc('get_ballot_tally', { p_ballot_id: ballotId })));
    const totalVotes = data?.totalVotes;
    const quorumTarget = data?.quorumTarget;
    if (typeof totalVotes !== 'number' || !Number.isSafeInteger(totalVotes) || totalVotes < 0
      || typeof quorumTarget !== 'number' || !Number.isSafeInteger(quorumTarget) || quorumTarget <= 0) return null;
    return { totalVotes, quorumTarget };
  } catch {
    // swallow-ok: turnout is supplemental, so the card keeps its registry target.
    return null;
  }
}

export async function loadCampaignRegistryPage(filter: CampaignFilter, cursor: Record<string, unknown> | null = null): Promise<CampaignRegistryPage> {
  const page = normalizeCampaignRegistryPage(await rpc(CAMPAIGN_REGISTRY_RPC_NAMES.page, {
    p_state: filter === 'all' ? null : filter,
    p_limit: CAMPAIGN_REGISTRY_PAGE_SIZE,
    p_cursor: cursor,
  }));
  if (!page.canManageUnion || page.canManageChapter) return page;

  // The registry returns ballots without their type. Check this page's draft
  // ballots before offering actions that depend on the officer-removal rules.
  const ballotIds = page.campaigns.filter((row) => row.kind === 'ballot' && row.state === 'draft').map((row) => row.id);
  let removals: { enabled: boolean; ids: Set<string> } | null = null;
  if (ballotIds.length) {
    try {
      const details = record(await withReadDeadline(rpc('get_officer_removal_ballot_details', { p_ballot_ids: ballotIds })));
      if (typeof details?.enabled === 'boolean' && Array.isArray(details.items)) {
        const ids = (details.items as unknown[]).map((item) => text(record(item)?.ballotId));
        if (ids.every((id) => ballotIds.includes(id))) removals = { enabled: details.enabled, ids: new Set(ids) };
      }
    } catch (error) {
      const refusal = record(error);
      // The details RPC always refuses the platform organization, even when
      // the registry allows campaign actions there.
      if (refusal?.code === '42501' && refusal.message === 'platform organization is private') return page;
      // The draft stays visible while its ballot actions wait for a refresh.
    }
  }
  return { ...page, campaigns: page.campaigns.map((row) => {
    if (row.state !== 'draft') return row;
    const unverified = row.kind === 'ballot' && removals === null;
    const removalBallot = removals?.ids.has(row.id) === true;
    return { ...row, draftActions: {
      publish: !unverified && row.optionCount >= 2 && (row.kind === 'pulse' || row.quorumTarget !== null)
        && (!removalBallot || removals?.enabled === true),
      deleteDraft: !unverified && !removalBallot && row.publishedAt === null,
      unverified,
    } };
  }) };
}

export type CampaignAction = 'publish' | 'close' | 'deleteDraft';

/**
 * Saves a new draft the way the website's saveCampaignDraft does; the RPC checks role, scope and fields.
 */
export async function saveMobileCampaignDraft(writer: MobileSessionWriter, args: SaveCampaignDraftArgs): Promise<void> {
  await businessRpc(writer, CAMPAIGN_REGISTRY_RPC_NAMES.saveDraft, args);
}

// The registry's own limit for one page, and how many pages a look reads.
const DRAFT_LOOK_PAGE = 100;
const DRAFT_LOOK_PAGES = 20;

/**
 * Record 16114: after a draft's save was not answered, whether it was made.
 * Only a draft this person created, for the same audience, with every field and
 * choice as sent, that was not on the list before (`known`), is that draft.
 * Null: there is none. A registry that no longer shows this audience's drafts
 * says nothing about it, so it counts as not read.
 */
export async function findOwnCampaignDraft(userID: string | null, sent: SaveCampaignDraftArgs, known: readonly string[]): Promise<{ titleEn: string; titleEs: string } | null> {
  if (!userID) throw new Error('No signed-in person to read campaigns for.');
  const choices = Array.isArray(sent.p_options) ? sent.p_options : sent.p_options.options;
  const most = Array.isArray(sent.p_options) ? null : sent.p_options.maxSelections;
  const wanted = JSON.stringify(choices.map((choice) => [choice.labelEn, choice.labelEs]));
  let cursor: Record<string, unknown> | null = null;
  for (let at = 0; at < DRAFT_LOOK_PAGES; at += 1) {
    const page = record(await rpc(CAMPAIGN_REGISTRY_RPC_NAMES.page, { p_state: 'draft', p_limit: DRAFT_LOOK_PAGE, p_cursor: cursor }));
    if (!page || !Array.isArray(page.campaigns)) throw new Error('The campaign registry did not answer.');
    if ((sent.p_scope === 'union' ? page.canManageUnion : page.canManageChapter) !== true) throw new Error('The registry no longer shows these drafts.');
    for (const value of page.campaigns as unknown[]) {
      const row = record(value);
      if (!row || row.createdBy !== userID || known.includes(text(row.id)) || row.kind !== sent.p_kind || row.scope !== sent.p_scope) continue;
      if (text(row.titleEn) !== sent.p_title_en || text(row.titleEs) !== sent.p_title_es || text(row.bodyEn) !== sent.p_body_en) continue;
      if (Date.parse(text(row.closesAt)) !== Date.parse(sent.p_closes_at) || (sent.p_quorum_target ?? null) !== (row.quorumTarget ?? null)) continue;
      if (most !== null && row.maxSelections !== most) continue;
      const options = (Array.isArray(row.options) ? row.options as unknown[] : []).map((option) => [text(record(option)?.labelEn), text(record(option)?.labelEs)]);
      if (JSON.stringify(options) === wanted) return { titleEn: text(row.titleEn), titleEs: text(row.titleEs) };
    }
    cursor = record(page.nextCursor);
    if (!cursor) return null;
  }
  throw new Error('The campaign drafts could not be read to the end.');
}

// #12411: deleting a draft archives it (delete_vote_campaign_draft keeps the
// row and its options). Staff list their archived drafts and restore one as
// a draft; the database checks authority again and never publishes.
export type ArchivedCampaignDraft = { kind: CampaignKind; id: string; title: string; titleEs: string; archivedAt: string | null; optionCount: number };

export type ArchivedCampaignDraftPage = { items: ArchivedCampaignDraft[]; more: boolean };

// Ledger 1162: the list shows the newest 50. It asks for one more row so the
// card can say when older archived drafts are not shown (the server caps at 100).
export const ARCHIVED_CAMPAIGN_DRAFTS_SHOWN = 50;

export async function loadArchivedCampaignDrafts(): Promise<ArchivedCampaignDraftPage> {
  const data = record(await withReadDeadline(rpc(CAMPAIGN_REGISTRY_RPC_NAMES.listArchived, { p_limit: ARCHIVED_CAMPAIGN_DRAFTS_SHOWN + 1 })));
  const rows: unknown[] = Array.isArray(data?.items) ? data.items : [];
  const items = rows.flatMap((item): ArchivedCampaignDraft[] => {
    const row = record(item);
    if (!row || (row.kind !== 'ballot' && row.kind !== 'pulse') || typeof row.id !== 'string') return [];
    return [{
      kind: row.kind, id: row.id,
      title: text(row.title), titleEs: text(row.titleEs),
      archivedAt: typeof row.archivedAt === 'string' ? row.archivedAt : null,
      optionCount: Number(row.optionCount ?? 0),
    }];
  });
  return { items: items.slice(0, ARCHIVED_CAMPAIGN_DRAFTS_SHOWN), more: rows.length > ARCHIVED_CAMPAIGN_DRAFTS_SHOWN };
}

export async function restoreCampaignDraft(writer: MobileSessionWriter, draft: Pick<ArchivedCampaignDraft, 'kind' | 'id'>): Promise<void> {
  await businessRpc(writer, CAMPAIGN_REGISTRY_RPC_NAMES.restoreDraft, { p_kind: draft.kind, p_campaign_id: draft.id });
}

export async function changeCampaign(writer: MobileSessionWriter, action: CampaignAction, campaign: Pick<StaffCampaign, 'kind' | 'id'>): Promise<void> {
  await businessRpc(writer, CAMPAIGN_REGISTRY_RPC_NAMES[action], { p_kind: campaign.kind, p_campaign_id: campaign.id });
}
