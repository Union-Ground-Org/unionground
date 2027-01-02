// #9520, #14673: the database keeps a missing Spanish title or option label
// blank (20261216120100, applied on SAMPLE and Production Dec 18, 2026), so the
// phone saves a draft with blank Spanish in one call and its Spanish stays blank.
import { describe, expect, it, vi } from 'vitest';

import { emptyCampaignDraft, saveCampaignDraftArgs, type CampaignDraft } from '../lib/campaignDraft';
import type { MobileSessionWriter } from './supabase';

const registry = vi.hoisted(() => ({ pages: [] as unknown[], asked: [] as Record<string, unknown>[] }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ rpc: async (_name: string, args: Record<string, unknown>) => { registry.asked.push(args); return { data: registry.pages[registry.asked.length - 1] ?? null, error: null }; } }) }));
// businessRpc throws the server's error object itself when the call is refused
// (businessWriters.ts); this stand-in answers the same way from a script.
const port = vi.hoisted(() => ({ answers: [] as { data: unknown; error: unknown }[], calls: [] as { name: string; args: Record<string, unknown> }[] }));
vi.mock('./businessWriters', () => ({
  businessRpc: vi.fn(async (_writer: unknown, name: string, args: Record<string, unknown>) => {
    port.calls.push({ name, args });
    const answer = port.answers[port.calls.length - 1];
    if (answer?.error) throw answer.error;
    return answer?.data;
  }),
}));

const { findOwnCampaignDraft, saveMobileCampaignDraft } = await import('./campaignRegistry');

type Answer = { data: unknown; error: unknown };
type Call = { name: string; args: Record<string, unknown> };

// businessRpc is the stand-in above, so the writer itself is never read.
const writer: MobileSessionWriter = {
  userId: 'staff-a',
  client: async () => { throw new Error('No client read expected'); },
  session: async () => { throw new Error('No session read expected'); },
  check: async () => 'current',
  isCurrent: async () => true,
  acknowledged: async (value) => ({ acknowledged: true, value, continuationCurrent: true }),
};

function writerAnswering(...answers: Answer[]): { writer: MobileSessionWriter; calls: Call[] } {
  port.answers = answers;
  port.calls = [];
  return { writer, calls: port.calls };
}

const refusal = (message: string): Answer => ({ data: null, error: { code: '22023', message, details: null, hint: null } });
const accepted: Answer = { data: { id: 'pulse-1' }, error: null };

function draft(change: Partial<CampaignDraft>): CampaignDraft {
  return {
    ...emptyCampaignDraft(new Date('2026-12-18T15:00:00Z'), 'chapter', 'America/New_York'),
    titleEn: 'Worker pulse',
    quorumTarget: '25',
    options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'No', labelEs: 'No' }],
    ...change,
  };
}

type Option = { labelEn: string; labelEs: string };
function optionsOf(args: Record<string, unknown>): Option[] {
  const options = args.p_options as Option[] | { options: Option[] };
  return Array.isArray(options) ? options : options.options;
}

describe('saving a campaign draft with blank Spanish on the phone', () => {
  const kinds: [string, CampaignDraft['kind']][] = [['a pulse', 'pulse'], ['a vote', 'ballot']];
  it.each(kinds)('saves %s in one call and keeps the Spanish blank', async (_case, kind) => {
    const { writer, calls } = writerAnswering(accepted);
    const args = saveCampaignDraftArgs(draft({ kind, maxSelections: 2 }));
    await expect(saveMobileCampaignDraft(writer, args)).resolves.toBeUndefined();

    expect(calls.map((call) => call.name)).toEqual(['save_vote_campaign_draft']);
    const sent = calls[0]?.args ?? {};
    expect(sent).toEqual(args);
    expect(sent.p_title_es).toBe('');
    expect(optionsOf(sent).map((option) => option.labelEs)).toEqual(['', 'No']);
    if (kind === 'ballot') expect(sent.p_options).toMatchObject({ maxSelections: 2 });
  });

  it('keeps a refusal to its one call and passes it on', async () => {
    const { writer, calls } = writerAnswering(refusal('both campaign titles are required'));
    await expect(saveMobileCampaignDraft(writer, saveCampaignDraftArgs(draft({ kind: 'pulse' }))))
      .rejects.toMatchObject({ code: '22023', message: 'both campaign titles are required' });
    expect(calls).toHaveLength(1);
  });
});

// Record 16114: after a lost answer only this person's own draft, with every
// field and choice as sent and not on the list before, counts as saved.
describe('looking for a draft whose answer was lost', () => {
  const sent = saveCampaignDraftArgs(draft({ kind: 'pulse' }));
  const row = (change: Record<string, unknown> = {}) => ({
    id: 'pulse-new', kind: 'pulse', scope: 'chapter', createdBy: 'staff-a', titleEn: sent.p_title_en, titleEs: '', bodyEn: '', closesAt: sent.p_closes_at.replace('.000Z', '+00:00'),
    quorumTarget: null, options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'No', labelEs: 'No' }], ...change,
  });
  const page = (campaigns: unknown[], more: Record<string, unknown> = {}) => ({ campaigns, canManageChapter: true, canManageUnion: false, nextCursor: null, ...more });
  const look = (pages: unknown[], known: string[] = []) => { registry.pages = pages; registry.asked = []; return findOwnCampaignDraft('staff-a', sent, known); };

  it('finds it, also on a later page', async () => {
    expect(await look([page([row()])])).toEqual({ titleEn: 'Worker pulse', titleEs: '' });
    expect(await look([page([row({ createdBy: 'staff-b' })], { nextCursor: { id: 'next' } }), page([row()])])).not.toBeNull();
    expect(registry.asked.map((args) => [args.p_state, args.p_cursor])).toEqual([['draft', null], ['draft', { id: 'next' }]]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['another person wrote', { createdBy: 'staff-b' }], ['is for the whole union', { scope: 'union' }], ['has another title', { titleEn: 'Another pulse' }],
    ['closes at another time', { closesAt: '2026-12-30T15:00:00+00:00' }], ['has another choice', { options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'Never', labelEs: 'No' }] }], ['is a vote', { kind: 'ballot' }],
  ])('never takes a draft that %s for it', async (_name, change) => {
    expect(await look([page([row(change)])])).toBeNull();
  });

  it('never takes a vote that lets a voter choose another number of options for it', async () => {
    const ballot = saveCampaignDraftArgs(draft({ kind: 'ballot', quorumTarget: '5', maxSelections: 2, options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'No', labelEs: 'No' }] }), true);
    const stored = row({ kind: 'ballot', quorumTarget: 5, maxSelections: 2 });
    const find = (campaign: unknown) => { registry.pages = [page([campaign])]; registry.asked = []; return findOwnCampaignDraft('staff-a', ballot, []); };
    expect(await find(stored)).not.toBeNull();
    expect(await find({ ...stored, maxSelections: 1 })).toBeNull();
  });

  it('never takes a draft that was on the list before for it', async () => {
    expect(await look([page([row()])], ['pulse-new'])).toBeNull();
  });

  it('counts as not read when the registry does not answer or no longer shows this audience', async () => {
    await expect(look([null])).rejects.toThrow();
    await expect(look([page([], { canManageChapter: false })])).rejects.toThrow();
  });
});
