import { describe, expect, it } from 'vitest';

import { campaignStateLabel } from './campaignStateLabel';

// Record #12808: a campaign's pill reads its dates, not only its stored state,
// and Draft, Open and Closed take three tones (standards 2.8), from the one
// state-to-tone table: Open is live (blue) and Draft has not started (grey).
describe('campaignStateLabel', () => {
  const now = Date.parse('2026-12-07T21:00:00Z');
  const hour = 60 * 60 * 1000;

  it('reads Closed in grey from the close time on, before anyone presses Close', () => {
    expect(campaignStateLabel('open', now, now, false)).toEqual({ key: 'campaign.status.closed', tone: 'neutral' });
    expect(campaignStateLabel('open', Date.parse('2026-10-27T23:59:00Z'), now, false)).toEqual({ key: 'campaign.status.closed', tone: 'neutral' });
  });

  it('marks one closing within a day as due and a later one as open', () => {
    expect(campaignStateLabel('open', now + 9 * 60 * 1000, now, false)).toEqual({ key: 'Closing soon', tone: 'due' });
    expect(campaignStateLabel('open', now + 9 * 24 * hour, now, false)).toEqual({ key: 'campaign.status.open', tone: 'info' });
  });

  it('gives drafts, expired drafts and closed campaigns their own looks', () => {
    expect(campaignStateLabel('draft', now + hour, now, false)).toEqual({ key: 'Draft', tone: 'neutral' });
    expect(campaignStateLabel('draft', now - hour, now, true)).toEqual({ key: 'Expired', tone: 'danger' });
    expect(campaignStateLabel('closed', now - hour, now, false)).toEqual({ key: 'campaign.status.closed', tone: 'neutral' });
  });
});
