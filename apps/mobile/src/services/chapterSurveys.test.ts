import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { surveyChoices } from '../lib/memberSurveysShared';
import { changeCampaign } from './campaignRegistry';
import { CHAPTER_SURVEY_QUESTION, loadMobileChapterSurveys, submitMobileChapterSurvey } from './chapterSurveys';
import type { MobileSessionWriter } from './supabase';

vi.mock('./supabase', () => ({}));

const baseDraft = {
    id: 'chapter-survey', title: 'Which meeting time works?', title_es: '¿Qué horario te conviene?',
    body: 'Choose a time for the next meeting.', body_es: null, closes_at: '2099-04-15T00:00:00Z',
    active: true, campaign_state: 'open', closed_at: null as string | null, chapter_id: null,
    member_survey_options: [
      { id: 'evening', label: 'Evening', label_es: null, order_index: 2 },
      { id: 'morning', label: 'Morning', label_es: 'Por la mañana', order_index: 1 },
    ],
};

function fakeCampaignBackend(overrides: Partial<typeof baseDraft> = {}) {
  const draft = { ...baseDraft, ...overrides };
  let open = false;
  let optionID: string | null = null;
  let submitCalls = 0;
  const client = createClient('https://campaign.test', 'fixture-public', {
    accessToken: async () => null,
    global: { fetch: async (input, init) => {
      const url = new URL(input.toString());
      if (url.pathname.endsWith('/rpc/publish_vote_campaign')) {
        expect(init?.body).toBe(JSON.stringify({ p_kind: 'pulse', p_campaign_id: draft.id }));
        open = true;
        return Response.json({ published: true });
      }
      if (url.pathname.endsWith('/rpc/submit_survey_response')) {
        submitCalls += 1;
        expect(init?.body).toBe(JSON.stringify({ p_survey_id: draft.id, p_option_id: 'morning' }));
        expect(open).toBe(true);
        optionID = 'morning';
        return Response.json({ awardedPoints: 1 });
      }
      expect(url.pathname).toBe('/rest/v1/member_surveys');
      expect(url.searchParams.get('chapter_id')).toBeNull();
      expect(url.searchParams.get('campaign_state')).toBeNull();
      expect(url.searchParams.get('active')).toBeNull();
      expect(url.searchParams.get('closes_at')).toBeNull();
      const selectedUser = url.searchParams.get('member_survey_responses.user_id');
      expect(selectedUser).toMatch(/^eq\.(member|officer)$/);
      expect(url.searchParams.get('select')).toContain('member_survey_responses(option_id,submitted_at)');
      const submitted_at = '2099-04-01T00:00:00Z';
      const responses = [{ user_id: 'officer', option_id: 'evening', submitted_at }];
      if (optionID) responses.push({ user_id: 'member', option_id: optionID, submitted_at });
      return Response.json(open ? [{
        ...draft, member_survey_responses: responses.filter((response) => `eq.${response.user_id}` === selectedUser)
          .map((response) => ({ option_id: response.option_id, submitted_at: response.submitted_at })),
      }] : []);
    } },
  });
  const session = async () => { throw new Error('This test uses the captured client only.'); };
  const writer = (userId: string): MobileSessionWriter => ({
    userId, session, client: async () => client, check: async () => 'current', isCurrent: async () => true,
    acknowledged: async (value) => ({ acknowledged: true, value, continuationCurrent: true }),
  });
  return { officer: writer('officer'), member: writer('member'), id: draft.id, submitCalls: () => submitCalls };
}

describe('native campaign campaign surveys', () => {
  it('lists the pulse that phone Campaigns publishes and reads back the worker’s answer', async () => {
    const { officer, member, id } = fakeCampaignBackend();
    await expect(loadMobileChapterSurveys(member, 'en')).resolves.toEqual([]);
    await changeCampaign(officer, 'publish', { kind: 'pulse', id });
    const [survey] = await loadMobileChapterSurveys(member, 'es');
    expect(survey).toMatchObject({ id, title: '¿Qué horario te conviene?', description: 'Choose a time for the next meeting.', session: null });
    const question = survey!.questions[0]!;
    expect(question.label).toBe('Elige una respuesta');
    expect(surveyChoices(question)).toEqual([{ value: 'morning', label: 'Por la mañana' }, { value: 'evening', label: 'Evening' }]);

    await submitMobileChapterSurvey(member, survey!, 'morning');
    await expect(loadMobileChapterSurveys(member, 'en')).resolves.toMatchObject([{
      id, title: 'Which meeting time works?', session: { status: 'submitted', answers: { [CHAPTER_SURVEY_QUESTION]: 'morning' } },
    }]);
    await expect(loadMobileChapterSurveys(officer, 'en')).resolves.toMatchObject([{
      id, session: { status: 'submitted', answers: { [CHAPTER_SURVEY_QUESTION]: 'evening' } },
    }]);
  });

  it('keeps an answer local if the displayed survey has reached its deadline', async () => {
    const { officer, member, id } = fakeCampaignBackend();
    await changeCampaign(officer, 'publish', { kind: 'pulse', id });
    const [survey] = await loadMobileChapterSurveys(member, 'en');
    await expect(submitMobileChapterSurvey(member, { ...survey!, closesAt: '2000-01-01T00:00:00Z' }, 'morning'))
      .rejects.toThrow('this pulse is closed');
    await expect(loadMobileChapterSurveys(member, 'en')).resolves.toMatchObject([{ session: null }]);
  });

  it('keeps an early-closed pulse read-only and refuses submission before the network call', async () => {
    const closedAt = new Date(Date.now() - 86_400_000).toISOString();
    const { officer, member, id, submitCalls } = fakeCampaignBackend({
      active: false, campaign_state: 'closed', closed_at: closedAt,
    });
    await changeCampaign(officer, 'publish', { kind: 'pulse', id });
    const [survey] = await loadMobileChapterSurveys(member, 'en');
    expect(survey).toMatchObject({ id, closed: true, closesAt: closedAt, session: null });
    await expect(submitMobileChapterSurvey(member, survey!, 'morning')).rejects.toThrow('this pulse is closed');
    expect(submitCalls()).toBe(0);
  });

  it('drops an early-closed pulse after the fourteen-day grace measured from closed_at', async () => {
    const { officer, member, id } = fakeCampaignBackend({
      active: false, campaign_state: 'closed', closed_at: new Date(Date.now() - 15 * 86400000).toISOString(),
    });
    await changeCampaign(officer, 'publish', { kind: 'pulse', id });
    await expect(loadMobileChapterSurveys(member, 'en')).resolves.toEqual([]);
  });
});
