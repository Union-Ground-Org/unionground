import type { NativeUiKey } from './nativeUiCopy';
import type { StatusTone } from '../theme/statusRamp';

type CampaignState = 'draft' | 'open' | 'closed';

// #12808 (android-vp-035, android-advisor-327, ios-admin-228, ios-advisor-303,
// android-vp-036): a campaign's pill says where it stands from its dates, not
// only its stored state. Voting ends at the close time by itself, so an open
// campaign past it reads Closed (grey), the word members read (#16165); one
// closing within a day is due; an expired draft says so. Draft, Open and Closed
// take three different tones. One state-to-tone table (standards 2.8): a draft
// is not started (grey) and an open campaign is live (blue).
const CAMPAIGN_CLOSING_SOON_MS = 24 * 60 * 60 * 1000;
export function campaignStateLabel(state: CampaignState, deadline: number, now: number, expiredDraft: boolean): { key: NativeUiKey; tone: StatusTone } {
  if (state === 'draft') return expiredDraft ? { key: 'Expired', tone: 'danger' } : { key: 'Draft', tone: 'neutral' };
  if (state === 'closed') return { key: 'campaign.status.closed', tone: 'neutral' };
  if (Number.isFinite(deadline) && deadline <= now) return { key: 'campaign.status.closed', tone: 'neutral' };
  if (Number.isFinite(deadline) && deadline - now <= CAMPAIGN_CLOSING_SOON_MS) return { key: 'Closing soon', tone: 'due' };
  return { key: 'campaign.status.open', tone: 'info' };
}
