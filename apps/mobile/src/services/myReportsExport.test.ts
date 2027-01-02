import { beforeEach, describe, expect, it, vi } from 'vitest';

// Record #13856 line 2: My reports exports exactly the text its cards show.
const runtime = vi.hoisted(() => ({
  available: vi.fn(), share: vi.fn(), write: vi.fn(), create: vi.fn(), cleanup: vi.fn(),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: runtime.available, shareAsync: runtime.share }));
vi.mock('./attachments', () => ({ createOpaqueAttachmentCacheFile: runtime.create, cleanupLocalURI: runtime.cleanup }));

import {
  claimMyReportsExportOwner, groupZoneDayRange, myReportsCanExport, myReportsCsv, myReportsExportRows, MyReportsExportError,
  shareMyReportsCsv, type MyReportsShownCard,
} from './myReportsExport';

const URI = 'file://cache/attachments/11111111-1111-4111-8111-111111111111.csv';
const EN_HEADER = ['key', 'title', 'period', 'value', 'detail'] as const;
const ES_HEADER = ['clave', 'título', 'período', 'valor', 'detalle'] as const;

function shown(overrides: Partial<Record<'report' | 'participation' | 'workload', Partial<MyReportsShownCard>>> = {}): MyReportsShownCard[] {
  return [
    {
      key: 'report-card', label: 'REPORT CARD', status: '83/100', heading: 'Participation report card',
      lines: ['Your own activity only. Issue volume never lowers this score.'],
      parts: [{ key: 'participation', label: 'Participation', value: '89' }, { key: 'profileReadiness', label: 'Profile readiness', value: '—' }],
      hasData: true, ...overrides.report,
    },
    {
      key: 'participation', label: 'PARTICIPATION', status: '2 actions', heading: '1,250 points',
      lines: ['Yours · all retained history', 'Nov 2, 2026 – Nov 18, 2026'], parts: [], hasData: true, ...overrides.participation,
    },
    {
      key: 'workload', label: 'WORKLOAD', status: '1 log', heading: '3 pending items and to-dos',
      lines: ['Yours · all retained history', 'Nov 20, 2026 – Nov 20, 2026'], parts: [], hasData: true, ...overrides.workload,
    },
  ];
}

beforeEach(() => {
  vi.resetAllMocks();
  runtime.available.mockResolvedValue(true);
  runtime.share.mockResolvedValue(undefined);
  runtime.cleanup.mockResolvedValue(undefined);
  runtime.create.mockResolvedValue({ uri: URI, write: runtime.write });
});

describe('the rows of a My reports export', () => {
  it('keeps every card and part as shown, in screen order', () => {
    expect(myReportsExportRows(shown())).toEqual([
      { key: 'report-card', title: 'REPORT CARD', period: '', value: '83/100', detail: 'Participation report card · Your own activity only. Issue volume never lowers this score.' },
      { key: 'report-card.participation', title: 'Participation', period: '', value: '89', detail: '' },
      { key: 'report-card.profileReadiness', title: 'Profile readiness', period: '', value: '—', detail: '' },
      { key: 'participation', title: 'PARTICIPATION', period: 'Nov 2, 2026 – Nov 18, 2026', value: '1,250 points', detail: '2 actions · Yours · all retained history' },
      { key: 'workload', title: 'WORKLOAD', period: 'Nov 20, 2026 – Nov 20, 2026', value: '3 pending items and to-dos', detail: '1 log · Yours · all retained history' },
    ]);
  });

  it('exports an unavailable report card as unavailable, with no parts', () => {
    const rows = myReportsExportRows(shown({ report: {
      status: 'Unavailable', heading: 'Participation report card could not be refreshed', parts: [], hasData: false,
    } }));
    expect(rows[0]).toMatchObject({ key: 'report-card', value: 'Unavailable', detail: expect.stringContaining('could not be refreshed') });
    expect(rows.map((row) => row.key)).toEqual(['report-card', 'participation', 'workload']);
  });

  it('leaves the period empty when the card shows no readable day', () => {
    const rows = myReportsExportRows(shown({ participation: { lines: ['Yours · all retained history', ''], hasData: false } }));
    expect(rows[3]).toMatchObject({ period: '', detail: '2 actions · Yours · all retained history' });
  });

  it('offers Export only when a card holds a figure, as the website does', () => {
    expect(myReportsCanExport(shown())).toBe(true);
    expect(myReportsCanExport(shown({
      report: { hasData: false }, participation: { hasData: false }, workload: { hasData: false },
    }))).toBe(false);
  });
});

describe('the CSV of a My reports export', () => {
  it('uses the website header in each language and escapes every cell', () => {
    const csv = myReportsCsv(shown({ participation: { heading: '=HYPERLINK("x")' } }), EN_HEADER);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('key,title,period,value,detail');
    expect(lines).toHaveLength(6);
    expect(lines[4]).toBe('participation,PARTICIPATION,"Nov 2, 2026 – Nov 18, 2026","\'=HYPERLINK(""x"")",2 actions · Yours · all retained history');
    expect(myReportsCsv(shown(), ES_HEADER).split('\r\n')[0]).toBe('clave,título,período,valor,detalle');
  });
});

describe('group-zone day ranges', () => {
  it('reads an instant on the reader\'s group day and keeps a calendar day as written', () => {
    // 06:30 UTC on Nov 19 is still Nov 18 in Los Angeles and already Nov 19 in New York.
    const values = ['2026-11-02T15:00:00Z', '2026-11-19T06:30:00Z', null, 'not a date'];
    expect(groupZoneDayRange(values, 'en-US', 'America/Los_Angeles')).toBe('Nov 2, 2026 – Nov 18, 2026');
    expect(groupZoneDayRange(values, 'en-US', 'America/New_York')).toBe('Nov 2, 2026 – Nov 19, 2026');
    expect(groupZoneDayRange(['2026-11-20', '2026-11-03'], 'en-US', 'Pacific/Kiritimati')).toBe('Nov 3, 2026 – Nov 20, 2026');
    expect(groupZoneDayRange(['2026-11-20'], 'es-US', 'America/New_York')).toMatch(/20 nov.* 2026 – 20 nov.* 2026/);
    expect(groupZoneDayRange([], 'en-US', 'America/New_York')).toBe('');
  });
});

describe('sharing a My reports export', () => {
  it('writes the CSV to the protected cache, opens the share sheet and removes the copy', async () => {
    await shareMyReportsCsv('key\r\n', () => true, 'Share your reports');
    expect(runtime.create).toHaveBeenCalledWith('my-reports.csv', expect.any(AbortSignal));
    expect(runtime.write).toHaveBeenCalledWith('key\r\n');
    expect(runtime.share).toHaveBeenCalledWith(URI, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: 'Share your reports' });
    expect(runtime.cleanup).toHaveBeenCalledWith(URI);
  });

  it('treats a closed share sheet as finished, not as a failure', async () => {
    runtime.share.mockResolvedValue({ action: 'dismissed' });
    await expect(shareMyReportsCsv('key', () => true, 'Share')).resolves.toBeUndefined();
    expect(runtime.cleanup).toHaveBeenCalledWith(URI);
  });

  it('names a phone that cannot share and writes nothing', async () => {
    runtime.available.mockResolvedValue(false);
    await expect(shareMyReportsCsv('key', () => true, 'Share')).rejects.toMatchObject({ code: 'unavailable' });
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.share).not.toHaveBeenCalled();
  });

  it('shares nothing once the person, organization or role changed', async () => {
    await expect(shareMyReportsCsv('key', () => false, 'Share')).rejects.toMatchObject({ code: 'changed' });
    expect(runtime.available).not.toHaveBeenCalled();
    let current = true;
    runtime.write.mockImplementation(() => { current = false; });
    await expect(shareMyReportsCsv('key', () => current, 'Share')).rejects.toBeInstanceOf(MyReportsExportError);
    expect(runtime.share).not.toHaveBeenCalled();
    expect(runtime.cleanup).toHaveBeenCalledWith(URI);
  });

  it('reports a failed share as failed and still removes the copy', async () => {
    runtime.share.mockRejectedValue(new Error('OS share failed'));
    await expect(shareMyReportsCsv('key', () => true, 'Share')).rejects.toMatchObject({ code: 'failed' });
    expect(runtime.cleanup).toHaveBeenCalledWith(URI);
    runtime.create.mockRejectedValue(new Error('cache unavailable'));
    await expect(shareMyReportsCsv('key', () => true, 'Share')).rejects.toMatchObject({ code: 'failed' });
  });
});

describe('the live My reports export owner', () => {
  it('is retired by a newer owner or by its own release, and never revived', () => {
    const first = claimMyReportsExportOwner('org-a|chapter-a||');
    expect(first.owner.isLive()).toBe(true);
    const second = claimMyReportsExportOwner('org-b|chapter-a||');
    expect(first.owner.isLive()).toBe(false);
    first.release();
    expect(second.owner.isLive()).toBe(true);
    second.release();
    expect(second.owner.isLive()).toBe(false);
    expect(second.owner.scope).toBe('org-b|chapter-a||');
  });
});
