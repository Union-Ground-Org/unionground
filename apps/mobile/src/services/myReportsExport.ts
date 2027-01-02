import { assertStillOpening, captureShare } from '../lib/coveredShares';
// Record #13856, acceptance line 2: My reports exports exactly what the
// person sees on the screen. The screen builds one snapshot of its cards'
// visible text; it renders that snapshot and, on Export, this module turns the
// same snapshot into the website's CSV (key, title, period, value, detail) and
// hands it to the system share sheet. Nothing is read again and nothing is
// added: a card the screen shows as unavailable is exported as unavailable,
// and a part with no score keeps its dash.
import { csvEscape } from '../../../../src/lib/csvEscape.js';
import { zoneDay } from '../../../../src/lib/zoneTime.js';
import { deviceCalendarDay, parseDatabaseTimestamp } from '../lib/evidenceTimestamp';

export type MyReportsCardKey = string;

export type MyReportsShownPart = { key: string; label: string; value: string };

// The visible text of one card, in the order the screen draws it.
export type MyReportsShownCard = {
  key: MyReportsCardKey;
  label: string;
  status: string;
  heading: string;
  // The muted lines under the heading; an empty line is not drawn.
  lines: readonly string[];
  parts: readonly MyReportsShownPart[];
  // Whether the card holds a figure of the person's own (a ready score, an
  // action or a log), as the website's "hasData".
  hasData: boolean;
  // A figure card's period tag; otherwise the period is the card's last line.
  period?: string;
};

export type MyReportsExportRow = { key: string; title: string; period: string; value: string; detail: string };

export type MyReportsCsvHeader = readonly [key: string, title: string, period: string, value: string, detail: string];

// The website exports only when a visible card has data, and otherwise says
// there is nothing to export yet.
export function myReportsCanExport(cards: readonly MyReportsShownCard[]): boolean {
  return cards.some((card) => card.hasData);
}

// One row per card, then one per report-card part. The card's label is its
// title, its date range is its period, its heading is its value (the report
// card's status pill is its value, as on the website's lead figure), and the
// rest of its visible text is its detail.
export function myReportsExportRows(cards: readonly MyReportsShownCard[]): MyReportsExportRow[] {
  const rows: MyReportsExportRow[] = [];
  for (const card of cards) {
    const period = cardPeriod(card);
    const restLines = card.period === undefined ? card.lines.filter((line) => line && line !== period) : card.lines.filter(Boolean);
    const reportCard = card.key === 'report-card';
    rows.push({
      key: card.key,
      title: card.label,
      period,
      value: reportCard ? card.status : card.heading,
      detail: (reportCard ? [card.heading, ...restLines] : [card.status, ...restLines]).filter(Boolean).join(' · '),
    });
    for (const part of card.parts) rows.push({ key: `${card.key}.${part.key}`, title: part.label, period: '', value: part.value, detail: '' });
  }
  return rows;
}

// A figure card names its period; the phone's own cards end on their date range.
function cardPeriod(card: MyReportsShownCard): string {
  if (card.period !== undefined) return card.period;
  return card.key === 'report-card' ? '' : card.lines[card.lines.length - 1] ?? '';
}

export function myReportsCsv(cards: readonly MyReportsShownCard[], header: MyReportsCsvHeader): string {
  const rows = myReportsExportRows(cards).map((row) => [row.key, row.title, row.period, row.value, row.detail]);
  return [[...header], ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

// "Nov 2, 2026 – Nov 18, 2026" from the oldest to the newest day, each day
// read in the reader's group time zone; a calendar day (a workload log's day)
// prints as written. Empty when no value is readable.
export function groupZoneDayRange(values: readonly (string | null | undefined)[], locale: string, zone: string): string {
  const days = values.flatMap((value) => {
    if (typeof value !== 'string') return [];
    const trimmed = value.trim();
    if (CALENDAR_DAY.test(trimmed)) return [trimmed];
    const at = parseDatabaseTimestamp(trimmed);
    const day = at ? zoneDay(at, zone) : null;
    return day ? [day] : [];
  }).sort();
  if (!days.length) return '';
  const format = (day: string) => deviceCalendarDay(day, locale, { dateOnly: true }) ?? day;
  return `${format(days[0]!)} – ${format(days[days.length - 1]!)}`;
}

export type MyReportsExportFailure = 'unavailable' | 'changed' | 'failed';

export class MyReportsExportError extends Error {
  constructor(readonly code: MyReportsExportFailure) {
    super(`My reports export ${code}.`);
    this.name = 'MyReportsExportError';
  }
}

// The one live My reports screen, held here and not in a screen instance.
// The screen is keyed by person, organization, chapter and roles, so a change
// to any of them unmounts it and mounts a new one; a scope change in place
// claims a new owner too. Either way the earlier owner is retired, and an
// export it started before the change can never share (#14132).
export type MyReportsExportOwner = { readonly scope: string; isLive(): boolean };
let liveExportOwner: MyReportsExportOwner | null = null;

export function claimMyReportsExportOwner(scope: string): { owner: MyReportsExportOwner; release: () => void } {
  const owner: MyReportsExportOwner = { scope, isLive: () => liveExportOwner === owner };
  liveExportOwner = owner;
  return { owner, release: () => { if (liveExportOwner === owner) liveExportOwner = null; } };
}

// Writes the CSV to the protected attachment cache (emptied after the share
// and on sign-out) and opens the system share sheet. Identity is checked
// after every wait: nothing is shared, and a written copy is deleted, once
// the person, organization, chapter or role differs from when Export was
// pressed. Closing the sheet without choosing a destination is not an error.
// The hours log's weekly file (#13641) shares the same way under its own name.
export async function shareMyReportsCsv(csv: string, isCurrent: () => boolean, dialogTitle: string, fileName = 'my-reports.csv'): Promise<void> {
  const present = captureShare();
  const assertCurrent = () => { if (!isCurrent()) throw new MyReportsExportError('changed'); };
  assertCurrent();
  let uri: string | null = null;
  let cache: typeof import('./attachments') | null = null;
  try {
    const Sharing = await import('expo-sharing');
    assertCurrent();
    if (!(await Sharing.isAvailableAsync())) throw new MyReportsExportError('unavailable');
    assertCurrent();
    cache = await import('./attachments');
    const file = await cache.createOpaqueAttachmentCacheFile(fileName, present.signal);
    uri = file.uri;
    assertCurrent();
    assertStillOpening(present.signal);
    file.write(csv);
    assertCurrent();
    await present(() => Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle }), isCurrent, file.uri);
  } catch (error) {
    if (error instanceof MyReportsExportError) throw error;
    throw new MyReportsExportError('failed');
  } finally {
    if (uri && cache) await cache.cleanupLocalURI(uri).catch(() => null); // swallow-ok: a copy left behind is purged with the attachment cache on sign-out
  }
}
