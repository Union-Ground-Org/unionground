import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { normalizeMemberSurveySnapshot, type MemberSurvey } from '../lib/memberSurveysShared';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

export const CHAPTER_SURVEY_QUESTION = 'campaign-choice';
const PAGE_SIZE = 100;

type CampaignChoice = { id: string; label: string; label_es: string | null; order_index: number };
type SurveyCampaign = {
  id: string;
  title: string;
  title_es: string | null;
  body: string | null;
  body_es: string | null;
  closes_at: string;
  active: boolean;
  campaign_state: string;
  closed_at: string | null;
  chapter_id: string | null;
  member_survey_options: CampaignChoice[];
  member_survey_responses: { option_id: string; submitted_at: string }[];
};

export async function loadMobileChapterSurveys(writer: MobileSessionWriter, language: NativeLanguage): Promise<MemberSurvey[]> {
  const userID = writer.userId;
  if (!userID) throw new Error('Sign in to read your campaign surveys.');
  const client = await writer.client();
  const campaigns: SurveyCampaign[] = [];
  const now = new Date().toISOString();
  // Phone Campaigns publishes the chapter surveys web Voting reads through
  // src/lib/memberApi.js. RLS scopes these rows to the member's chapter and
  // union-wide campaigns. Keep the same own-response filter on the left
  // embed so someone else's response never marks the member's survey complete.
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await client.from('member_surveys')
      .select('id,title,title_es,body,body_es,closes_at,active,campaign_state,closed_at,chapter_id,member_survey_options(id,label,label_es,order_index),member_survey_responses(option_id,submitted_at)')
      .eq('member_survey_responses.user_id', userID)
      .order('order_index')
      .range(offset, offset + PAGE_SIZE - 1)
      .returns<SurveyCampaign[]>();
    if (error) throw error;
    campaigns.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  const t = nativeUiText(language);
  const nowMs = Date.parse(now);
  const closeGraceMs = 14 * 86400000;
  const isClosed = (campaign: SurveyCampaign) => {
    const closesAt = Date.parse(campaign.closes_at);
    return campaign.active === false || campaign.campaign_state === 'closed' || (Number.isFinite(closesAt) && closesAt <= nowMs);
  };
  const keptCampaigns = campaigns.filter((campaign) => {
    const response = campaign.member_survey_responses[0];
    const closed = isClosed(campaign);
    const closedAt = Date.parse(campaign.closed_at || campaign.closes_at);
    return !closed || Boolean(response) || (Number.isFinite(closedAt) && nowMs - closedAt <= closeGraceMs);
  });
  // The website's rule over the shared language list (src/lib/bilingualContent.js).
  const localize = (english: string | null, spanish: string | null) => (inReaderLanguage(language, english, spanish) as string | null) ?? '';
  return normalizeMemberSurveySnapshot({ surveys: keptCampaigns.map((campaign) => {
    const response = campaign.member_survey_responses[0];
    return {
      id: campaign.id,
      title: localize(campaign.title, campaign.title_es),
      description: localize(campaign.body, campaign.body_es),
      closed: isClosed(campaign),
      closesAt: isClosed(campaign) ? (campaign.closed_at || campaign.closes_at) : campaign.closes_at,
      session: response ? {
        id: campaign.id, status: 'submitted', submittedAt: response.submitted_at,
        answers: { [CHAPTER_SURVEY_QUESTION]: response.option_id },
      } : null,
      questions: [{
        id: CHAPTER_SURVEY_QUESTION, type: 'radio', label: t('Choose one answer'), required: true,
        options: [...campaign.member_survey_options].sort((a, b) => a.order_index - b.order_index)
          .map((option) => ({ value: option.id, label: localize(option.label, option.label_es) })),
      }],
    };
  }) }).surveys;
}

export async function submitMobileChapterSurvey(writer: MobileSessionWriter, survey: MemberSurvey, optionID: string): Promise<void> {
  const deadline = parseDatabaseTimestamp(survey.closesAt);
  if (survey.closed || (deadline && deadline.getTime() <= Date.now())) throw new Error('this pulse is closed');
  await businessRpc(writer, 'submit_survey_response', { p_survey_id: survey.id, p_option_id: optionID });
}
