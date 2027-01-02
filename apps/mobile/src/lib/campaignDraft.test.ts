import { describe, expect, it } from 'vitest';
import { MULTI_PICK_BALLOT_AUTHORING_OPEN } from '../../../../src/lib/campaignOptions.js';
import {
  campaignDraftProblem,
  campaignDraftQuorum,
  defaultCampaignClose,
  emptyCampaignDraft,
  saveCampaignDraftArgs,
  stepCampaignCloseDay,
  stepCampaignCloseTime,
} from './campaignDraft';

// #9099 part 3: the phone's campaign draft sends what save_vote_campaign_draft
// accepts, as src/lib/campaignApi.js saveCampaignDraft does.
const now = new Date('2026-11-18T18:07:30Z');
const zone = 'America/New_York';

describe('campaign draft', () => {
  it('starts as a vote closing a week out on the next quarter hour, no quorum, two empty choices', () => {
    const draft = emptyCampaignDraft(now, 'chapter', zone);
    expect(draft.kind).toBe('ballot');
    expect(draft.scope).toBe('chapter');
    expect(draft.closesAt).toEqual(new Date('2026-11-25T18:15:00Z'));
    // #15904: nobody chose a number yet, so the form holds none and the vote cannot be saved.
    expect(draft.quorumTarget).toBe('');
    expect(campaignDraftQuorum(draft)).toBeNull();
    expect(draft.options).toEqual([{ labelEn: '', labelEs: '' }, { labelEn: '', labelEs: '' }]);
    expect(defaultCampaignClose(new Date('2026-11-18T18:00:00Z'), zone)).toEqual(new Date('2026-11-25T18:00:00Z'));
  });

  it('steps the close by day and quarter hour', () => {
    const close = new Date('2026-11-25T22:00:00Z');
    expect(stepCampaignCloseDay(close, 1, zone)).toEqual(new Date('2026-11-26T22:00:00Z'));
    expect(stepCampaignCloseTime(close, -1)).toEqual(new Date('2026-11-25T21:45:00Z'));
  });

  it.each<[string, number | null]>([
    ['1', 1], [' 42 ', 42], ['0040', 40], ['1000000', 1_000_000],
    ['', null], ['  ', null], ['0', null], ['1000001', null], ['1.5', null], ['1,000', null], ['-3', null], ['ten', null],
  ])('reads a typed quorum of %j as %j', (typed, quorum) => {
    expect(campaignDraftQuorum({ quorumTarget: typed })).toBe(quorum);
  });

  it('names the first field the server would refuse', () => {
    const ready = { ...emptyCampaignDraft(now, 'chapter', zone), titleEn: 'Ratify the tentative agreement', quorumTarget: '25', options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'No', labelEs: '' }] };
    expect(campaignDraftProblem(ready, now)).toBeNull();
    expect(campaignDraftProblem({ ...ready, titleEn: 'ab' }, now)).toBe('title');
    expect(campaignDraftProblem({ ...ready, titleEs: 'x'.repeat(161) }, now)).toBe('title');
    // #9520: Spanish is optional, but typed Spanish must fit as the server requires.
    expect(campaignDraftProblem({ ...ready, titleEs: '   ' }, now)).toBeNull();
    expect(campaignDraftProblem({ ...ready, titleEs: 'ab' }, now)).toBe('title');
    expect(campaignDraftProblem({ ...ready, options: [{ labelEn: 'Yes', labelEs: 'x'.repeat(161) }, { labelEn: 'No', labelEs: '' }] }, now)).toBe('options');
    expect(campaignDraftProblem({ ...ready, bodyEn: 'x'.repeat(1001) }, now)).toBe('details');
    expect(campaignDraftProblem({ ...ready, closesAt: new Date(now.getTime() - 1) }, now)).toBe('closes');
    expect(campaignDraftProblem({ ...ready, quorumTarget: '' }, now)).toBe('quorum');
    expect(campaignDraftProblem({ ...ready, quorumTarget: '0' }, now)).toBe('quorum');
    expect(campaignDraftProblem({ ...ready, kind: 'pulse', quorumTarget: '' }, now)).toBeNull();
    expect(campaignDraftProblem({ ...ready, options: [{ labelEn: 'Yes', labelEs: '' }] }, now)).toBe('options');
    expect(campaignDraftProblem({ ...ready, options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: ' ', labelEs: '' }] }, now)).toBe('options');
    // #11586: a vote takes up to 100 choices and a pulse up to 20, as the database does.
    const choices = (length: number) => Array.from({ length }, (_, index) => ({ labelEn: `Choice ${index}`, labelEs: '' }));
    expect(campaignDraftProblem({ ...ready, options: choices(100) }, now)).toBeNull();
    expect(campaignDraftProblem({ ...ready, options: choices(101) }, now)).toBe('options');
    expect(campaignDraftProblem({ ...ready, kind: 'pulse', options: choices(20) }, now)).toBeNull();
    expect(campaignDraftProblem({ ...ready, kind: 'pulse', options: choices(21) }, now)).toBe('options');
  });

  // #9520: a blank Spanish field is sent blank, never as a copy of the English.
  it('sends a vote with its quorum and a pulse without one, a missing Spanish text left blank', () => {
    const vote = { ...emptyCampaignDraft(now, 'union', zone), titleEn: ' Strike authorization ', titleEs: 'Autorizacion de huelga', bodyEn: ' Vote by Friday. ', quorumTarget: '40',
      options: [{ labelEn: ' Yes ', labelEs: 'Si' }, { labelEn: 'No', labelEs: '' }] };
    expect(saveCampaignDraftArgs(vote)).toEqual({
      p_kind: 'ballot', p_campaign_id: null, p_scope: 'union', p_title_en: 'Strike authorization', p_title_es: 'Autorizacion de huelga',
      p_closes_at: vote.closesAt.toISOString(), p_quorum_target: 40, p_body_en: 'Vote by Friday.', p_body_es: '',
      p_options: { maxSelections: 1, options: [{ labelEn: 'Yes', labelEs: 'Si' }, { labelEn: 'No', labelEs: '' }] },
    });
    const pulse = { ...vote, kind: 'pulse' as const, titleEs: '' };
    expect(saveCampaignDraftArgs(pulse)).toMatchObject({ p_kind: 'pulse', p_quorum_target: null, p_title_es: '' });
    // A pulse sends its bare options; there is no selection limit on a pulse.
    expect(saveCampaignDraftArgs(pulse).p_options).toEqual([{ labelEn: 'Yes', labelEs: 'Si' }, { labelEn: 'No', labelEs: '' }]);
  });

  // #9504: a ballot can let each voter choose several of its options.
  it('sends a vote-for-up-to-N vote with its limit, never more than its options, and the bare options when held', () => {
    const vote = { ...emptyCampaignDraft(now, 'union', zone), titleEn: 'Trustees', quorumTarget: '10', maxSelections: 3,
      options: [{ labelEn: 'A', labelEs: '' }, { labelEn: 'B', labelEs: '' }, { labelEn: 'C', labelEs: '' }, { labelEn: 'D', labelEs: '' }] };
    const options = vote.options.map((option) => ({ labelEn: option.labelEn, labelEs: '' }));
    // #11547: open now that submit_ballot_vote refuses a multi-pick ballot.
    expect(MULTI_PICK_BALLOT_AUTHORING_OPEN).toBe(true);
    expect(saveCampaignDraftArgs(vote).p_options).toEqual({ maxSelections: 3, options });
    expect(saveCampaignDraftArgs({ ...vote, maxSelections: 9 }).p_options).toMatchObject({ maxSelections: 4 });
    expect(saveCampaignDraftArgs({ ...vote, maxSelections: 0 }).p_options).toMatchObject({ maxSelections: 1 });
    expect(saveCampaignDraftArgs(vote, false).p_options).toEqual(options);
  });
});
