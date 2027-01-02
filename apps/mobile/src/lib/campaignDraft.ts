// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 3 of 4): a president or other campaign manager writes a vote
// (ballot) or pulse survey draft on the phone, through the RPC the website's
// Campaigns page saves with (src/lib/campaignApi.js saveCampaignDraft ->
// save_vote_campaign_draft). The defaults are the website form's
// (src/views/CampaignsView.jsx emptyDraft; a ballot's quorum starts empty,
// #15904) and the limits are the RPC's own; the server checks the role, the
// scope and every field again.
import type { CampaignKind } from '../services/campaignRegistry';
import { MAX_BALLOT_OPTIONS as DRAFT_MAX_BALLOT_OPTIONS, MIN_CAMPAIGN_OPTIONS as DRAFT_MIN_OPTIONS, MULTI_PICK_BALLOT_AUTHORING_OPEN, ballotSelectionLimit, maxCampaignOptions } from '../../../../src/lib/campaignOptions.js';
import { groupTimeZone, wallClockMillis, zoneWallClockInstant } from '../../../../src/lib/zoneTime.js';

export type CampaignScope = 'chapter' | 'union';
export type DraftOption = { labelEn: string; labelEs: string };

export type CampaignDraft = {
  kind: CampaignKind;
  scope: CampaignScope;
  titleEn: string;
  titleEs: string;
  bodyEn: string;
  closesAt: Date;
  // #15904: as typed, so a missing or wrong number stays in the field; '' until
  // the person enters one. campaignDraftQuorum reads it.
  quorumTarget: string;
  // #9504: how many options each voter may choose on a ballot (1 to the option count).
  maxSelections: number;
  options: DraftOption[];
  // #16114: the campaigns on the list before this draft was first sent, so an
  // older draft with the same words is never taken for it. It waits with the draft.
  known?: readonly string[];
};

export type CampaignDraftProblem = 'title' | 'details' | 'closes' | 'quorum' | 'options' | null;

export { DRAFT_MAX_BALLOT_OPTIONS, DRAFT_MIN_OPTIONS };

/** #11586: the most choices a draft of this kind can list (a vote 100, a pulse 20), as the database allows. */
export function draftMaxOptions(kind: CampaignKind): number {
  return maxCampaignOptions(kind);
}
export const DRAFT_MAX_QUORUM = 1_000_000;
const MINUTE = 60_000;
const DAY = 86_400_000;
const CLOSE_STEP = 15 * MINUTE;

/** A week from now, on the next quarter hour of the group's clock. */
export function defaultCampaignClose(now: Date, zone: string): Date {
  const minute = Math.floor(wallClockMillis(now.getTime(), zone) / MINUTE) * MINUTE;
  const quarter = Math.ceil(minute / CLOSE_STEP) * CLOSE_STEP;
  return zoneWallClockInstant(quarter + 7 * DAY, zone);
}

export function emptyCampaignDraft(now: Date, scope: CampaignScope, zone: string = groupTimeZone(null)): CampaignDraft {
  return {
    kind: 'ballot',
    scope,
    titleEn: '',
    titleEs: '',
    bodyEn: '',
    closesAt: defaultCampaignClose(now, zone),
    quorumTarget: '',
    maxSelections: 1,
    options: [{ labelEn: '', labelEs: '' }, { labelEn: '', labelEs: '' }],
  };
}

export function stepCampaignCloseDay(close: Date, days: number, zone: string): Date {
  const wallTime = wallClockMillis(close.getTime(), zone);
  return zoneWallClockInstant(wallTime + days * DAY, zone);
}

export function stepCampaignCloseTime(close: Date, steps: number): Date {
  return new Date(close.getTime() + steps * CLOSE_STEP);
}

/** The quorum the person typed, or null when it is missing or not a whole number the server takes. */
export function campaignDraftQuorum(draft: Pick<CampaignDraft, 'quorumTarget'>): number | null {
  const typed = draft.quorumTarget.trim();
  const quorum = /^\d+$/.test(typed) ? Number(typed) : 0;
  return quorum >= 1 && quorum <= DRAFT_MAX_QUORUM ? quorum : null;
}

function fits(value: string, min: number, max: number): boolean {
  const length = value.trim().length;
  return length >= min && length <= max;
}

/** #9520: Spanish is optional. Blank stays blank (readers show the current English); typed Spanish must fit. */
function optionalFits(value: string, min: number, max: number): boolean {
  return value.trim() === '' || fits(value, min, max);
}

/** The first field the server would refuse, so the phone names it before sending. */
export function campaignDraftProblem(draft: CampaignDraft, now: Date): CampaignDraftProblem {
  if (!fits(draft.titleEn, 3, 160) || !optionalFits(draft.titleEs, 3, 160)) return 'title';
  if (draft.bodyEn.trim().length > 1000) return 'details';
  if (draft.closesAt.getTime() <= now.getTime()) return 'closes';
  if (draft.kind === 'ballot' && campaignDraftQuorum(draft) === null) return 'quorum';
  if (draft.options.length < DRAFT_MIN_OPTIONS || draft.options.length > draftMaxOptions(draft.kind)
    || draft.options.some((option) => !fits(option.labelEn, 1, 160) || !optionalFits(option.labelEs, 1, 160))) return 'options';
  return null;
}

export type SaveCampaignDraftArgs = {
  p_kind: CampaignKind;
  p_campaign_id: null;
  p_scope: CampaignScope;
  p_title_en: string;
  p_title_es: string;
  p_closes_at: string;
  p_quorum_target: number | null;
  p_body_en: string;
  p_body_es: string;
  p_options: { labelEn: string; labelEs: string }[] | { maxSelections: number; options: { labelEn: string; labelEs: string }[] };
};

/** A new draft, sent exactly as the website's saveCampaignDraft sends it. */
export function saveCampaignDraftArgs(draft: CampaignDraft, authoringOpen: boolean = MULTI_PICK_BALLOT_AUTHORING_OPEN): SaveCampaignDraftArgs {
  return {
    p_kind: draft.kind,
    p_campaign_id: null,
    p_scope: draft.scope,
    p_title_en: draft.titleEn.trim(),
    p_title_es: draft.titleEs.trim(),
    p_closes_at: draft.closesAt.toISOString(),
    p_quorum_target: draft.kind === 'ballot' ? campaignDraftQuorum(draft) : null,
    p_body_en: draft.bodyEn.trim(),
    p_body_es: '',
    // While multi-pick authoring is held a ballot sends its bare options, so a
    // saved draft keeps its stored limit (#11547 opens it).
    p_options: draft.kind === 'ballot' && authoringOpen
      ? { maxSelections: ballotSelectionLimit(draft.maxSelections, draft.options.length), options: draftOptions(draft) }
      : draftOptions(draft),
  };
}

function draftOptions(draft: CampaignDraft): { labelEn: string; labelEs: string }[] {
  return draft.options.map((option) => ({ labelEn: option.labelEn.trim(), labelEs: option.labelEs.trim() }));
}
