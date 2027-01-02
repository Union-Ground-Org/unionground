import { compareCodeUnits } from './compareText';
import type { MobileHealthChapter, MobileHealthDrivers } from '../services/supabase';
import { businessRpcProvenance } from '../services/businessWriters';
import { replyReadsAsNoAnswer } from './fetchNoAnswer';
import type { NativeUiText } from './nativeUiCopy';

export function chapterHealthReadMessage(error: unknown): string {
  const provenance = businessRpcProvenance(error);
  const status = provenance?.httpStatus;
  const reply = error as { code?: string; message?: string } | null;
  // A fetch that threw (Expo's "fetch failed: …" included, #13635) reaches
  // here with no status; a server code means the server answered. The client
  // puts one at status 0, a certificate refusal among them, so the words
  // decide there too (ledger 1516).
  if ((status === 0 || error instanceof Error) && replyReadsAsNoAnswer(status, reply?.code, reply?.message)) {
    return 'The connection was lost while refreshing campaign health. Try again.';
  }
  if (status === 401 || (status === undefined && ['PGRST301', 'PGRST302', 'PGRST303'].includes(reply?.code ?? ''))) {
    return 'Sign in again to refresh campaign health.';
  }
  if (status === 429) return 'Too many campaign health requests. Wait a moment and try again.';
  if (status !== undefined && status >= 500) return 'The service couldn’t refresh campaign health. Try again in a moment.';
  const canUseRefusalDetails = provenance === null || (status === 403 && provenance.postgrestShape);
  if (canUseRefusalDetails && reply?.code === '42501' && reply.message === 'step-up required') {
    return 'Sign in with your password to refresh campaign health.';
  }
  if (status === 403 || (status === undefined && reply?.code === '42501')) {
    return 'The service refused access to campaign health.';
  }
  if (error instanceof Error && error.message === 'Campaign health dates could not be verified.') return error.message;
  return 'Campaign health could not be refreshed.';
}

export function utcHealthDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function validHealthDate(value: string, maximum: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !/^\d{4}-\d{2}-\d{2}$/.test(maximum) || value > maximum) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === day;
}

export function mergePreviewHealthSnapshot(
  chapter: MobileHealthChapter,
  measuredOn: string,
  drivers: MobileHealthDrivers,
  recordedAt: string,
  recordedBy: string | undefined,
): MobileHealthChapter {
  const score = Math.round(Object.values(drivers).reduce((total, value) => total + value, 0) / Object.keys(drivers).length);
  const correction = chapter.measuredOn === measuredOn;
  const becomesLatest = chapter.measuredOn === null || measuredOn >= chapter.measuredOn;
  const trend = chapter.cohortProtected ? [] : [
    ...chapter.trend.filter((point) => point.measuredOn !== measuredOn),
    { measuredOn, score },
  ].sort((left, right) => compareCodeUnits(left.measuredOn, right.measuredOn)).slice(-12);

  if (!becomesLatest) return { ...chapter, trend };
  return {
    ...chapter,
    measuredOn,
    score: chapter.cohortProtected ? null : score,
    drivers: chapter.cohortProtected ? null : drivers,
    trend,
    recordedAt: correction ? chapter.recordedAt : recordedAt,
    recordedBy: correction ? chapter.recordedBy : recordedBy,
    revisedAt: correction ? recordedAt : null,
    revisedBy: correction ? recordedBy : null,
  };
}

export const HEALTH_DRIVER_FIELDS: ReadonlyArray<{ key: keyof MobileHealthDrivers; label: string }> = [
  { key: 'participation', label: 'Participation' },
  { key: 'caseTimeliness', label: 'Issue response times' },
  { key: 'stewardCapacity', label: 'Committee support' },
  { key: 'trainingCoverage', label: 'Training' },
  { key: 'communicationReach', label: 'Communication' },
  { key: 'governanceReadiness', label: 'Campaign planning' },
];

// Rows come only from the labelled catalogue: a driver key with no approved
// label is dropped rather than shown as raw key text.
export function healthDriverRows(
  drivers: Partial<Record<keyof MobileHealthDrivers, number>>,
): { key: keyof MobileHealthDrivers; label: string; value: number }[] {
  return HEALTH_DRIVER_FIELDS.flatMap(({ key, label }) => {
    const value = drivers[key];
    return typeof value === 'number' ? [{ key, label, value }] : [];
  });
}

// #7001: record_chapter_health_snapshot upserts on
// (chapter_id, measured_on), so any save whose date already holds a snapshot
// replaces measures other staff read, whichever form opened it. A known date
// (the latest snapshot or a point on the trend) is a replacement. A back-dated
// save may land on a day older than the trend shows, so it confirms too. Only
// a new snapshot for the database's own date with no row yet saves directly.
export type HealthSnapshotOverwrite = 'replaces' | 'may_replace' | null;

export function healthSnapshotOverwrite(chapter: Pick<MobileHealthChapter, 'measuredOn' | 'trend' | 'databaseDate'>, snapshotDate: string): HealthSnapshotOverwrite {
  const known = new Set([chapter.measuredOn, ...chapter.trend.map((point) => point.measuredOn)].filter(Boolean));
  if (known.has(snapshotDate)) return 'replaces';
  return snapshotDate === chapter.databaseDate ? null : 'may_replace';
}

export function healthSnapshotOverwriteMessage(overwrite: Exclude<HealthSnapshotOverwrite, null>, date: string, t: NativeUiText): string {
  return overwrite === 'replaces'
    ? t('This replaces the {date} measurement for this campaign. Everyone who can view campaign health will see the new scores and who recorded them.', { date })
    : t('If this campaign already has a measurement for {date}, saving replaces it. Everyone who can view campaign health will see the new scores and who recorded them.', { date });
}
