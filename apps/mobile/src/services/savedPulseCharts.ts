import { captureShare } from '../lib/coveredShares';
import { isDemoPractice } from '../lib/demoPracticeAnswer';
import type { Session } from '@supabase/supabase-js';
import { goalValue, isSavedNote, noteTextAllowed, timelineScope } from '../../../../src/features/pulse/pulseTimeline.js';
import { monthsAvailable } from '../../../../src/features/pulse/pulseMonths.js';
import { withReadDeadline } from '../lib/readDeadline';
import { replyReadsAsNoAnswer } from '../lib/fetchNoAnswer';
import { PULSE_CHART_EXPORT_CACHE_KEY } from '../lib/savedPulseCharts';
import { CHART_MEASURES, chartFigures, savedChart, type ChartMeasure, type ChartSpec, type SavedChart } from '../lib/savedPulseCharts';
import { pulseObject, pulseRows, pulseText } from '../lib/pulseCatalog';
import { createCapturedSessionRpcClient, getSupabaseClient, loadStewardDirectPage } from './supabase';
import { UNNAMED_MEMBER } from './stewardDirectInbox';

// Status 0 is any fetch that threw, a certificate refusal among them; the
// shared reading lets only a lost connection name it (ledgers 1509, 1516).
function noAnswer(code: unknown, message: unknown, status?: number): boolean {
  return replyReadsAsNoAnswer(status, code, message);
}

export type ChartRpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown; status?: number }> };

function chartSaveFailure(error: unknown, status?: number) {
  if (isDemoPractice(error)) return 'practice';
  const { code, message } = pulseObject(error);
  if (noAnswer(code, message, status)) return 'connection';
  if (code === '23514' && pulseText(message).includes('check constraint "pulse_saved_charts_title_check"')) return 'title';
  if (code === '22023' && message === 'chart limit reached') return 'limit';
  if (code === '22023' && message === 'invalid chart specification') return 'settings';
  if (code === '22023' && message === 'chart create key already used for another draft') return 'draftAlreadySaved';
  if (code === '22023' && message === 'chart create key expired') return 'retryUnavailable';
  if (code === '22023' && message === 'invalid chart create key time') return 'createKeyClock';
  if (code === '22023' && message === 'chart create retry limit reached') return 'createRetryLimit';
  if (code === '22023' && message === 'invalid chart create key') return 'createKeyInvalid';
  if (code === '42501') {
    if (message === 'authentication required') return 'authenticationRequired';
    if (message === 'step-up required') return 'fullSignIn';
    if (message === 'chart cannot be shared in that scope') return 'scope';
    if (message === 'local chart unavailable' || message === 'unit chart unavailable') return 'population';
    if (message === 'chart unavailable') return 'unavailable';
  }
  if (status === 401) return 'signIn';
  if (status === 403 && code === '42501') return 'permission';
  return 'unconfirmed';
}

export class ChartSaveError extends Error {
  readonly reason: ReturnType<typeof chartSaveFailure>;

  constructor(error: unknown, status?: number) {
    super('Chart could not be verified. Refresh and try again.');
    this.reason = chartSaveFailure(error, status);
  }
}

function chartRestoreFailure(error: unknown, status?: number) {
  const { code, message } = pulseObject(error);
  if (code === '22023' && message === 'chart limit reached') return 'limit';
  if (code === '42501') {
    if (message === 'chart unavailable') return 'unavailable';
    if (message === 'authentication required') return 'authenticationRequired';
    if (message === 'step-up required') return 'fullSignIn';
  }
  if (status === 401) return 'signIn';
  return 'unconfirmed';
}

export class ChartRestoreError extends Error {
  readonly reason: ReturnType<typeof chartRestoreFailure>;

  constructor(error: unknown, status?: number) {
    super('Chart restore failed.');
    this.reason = chartRestoreFailure(error, status);
  }
}

function chartReadFailure(error: unknown, status?: number) {
  const { code, message } = pulseObject(error);
  if (noAnswer(code, message, status)) return 'connection';
  if (status !== undefined && status >= 500) return 'service';
  if (code === '42501') {
    if (message === 'authentication required') return 'verification';
    if (message === 'step-up required') return 'fullSignIn';
    // The server deliberately gives the same answer for a missing chart and a refusal.
    if (message === 'chart unavailable' || message === 'local chart unavailable' || message === 'unit chart unavailable') return 'unavailable';
  }
  if (status === 401) return 'signIn';
  return 'unknown';
}

export class ChartReadError extends Error {
  readonly reason: ReturnType<typeof chartReadFailure>;

  constructor(error: unknown, status?: number) {
    super('Chart could not be verified. Refresh and try again.');
    this.reason = chartReadFailure(error, status);
  }
}

function chartShareFailure(error: unknown, status?: number) {
  const { code, message } = pulseObject(error);
  if (noAnswer(code, message, status)) return 'connection';
  // PostgREST reports SQLSTATE 54000 as HTTP 500. Match the message limit
  // refusal before treating other server errors as unconfirmed sends.
  if (status === 500 && code === '54000' && pulseText(message).startsWith('message action limit reached:')) return 'limit';
  if (status !== undefined && status >= 500) return 'service';
  if (status === 401 && (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303')) return 'signIn';
  if (status === 400 && code === '22023') {
    if (message === 'no steward assigned') return 'noSteward';
    if (message === 'invalid destination' || message === 'conversation not found') return 'destination';
  }
  if ((status === 401 || status === 403) && code === '42501') {
    if (message === 'authentication required') return 'verification';
    if (message === 'step-up required') return 'fullSignIn';
    if (message === 'chart destination unavailable' || message === 'message unavailable') return 'destination';
    if (message === 'chart cannot be shared' || message === 'chart unavailable' || message === 'personal charts cannot be shared') return 'chart';
    return 'permission';
  }
  return 'unconfirmed';
}

export class ChartShareError extends Error {
  readonly reason: ReturnType<typeof chartShareFailure>;

  constructor(error: unknown, status?: number) {
    super('Chart send could not be verified.');
    this.reason = chartShareFailure(error, status);
  }
}

export function pulseChartClient(session: Session): ChartRpc { return createCapturedSessionRpcClient(session); }
async function read(client: ChartRpc, name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await client.rpc(name, args);
  if (result.error) throw new Error('Chart could not be verified. Refresh and try again.');
  return result.data;
}
export async function listCharts(client: ChartRpc, hat: string): Promise<SavedChart[]> {
  const data = await read(client, 'list_pulse_charts', { p_hat: hat });
  if (!Array.isArray(data)) throw new Error('Saved charts could not be verified.');
  return data.map(savedChart);
}
export async function chartOptions(client: ChartRpc, hat: string) {
  const row = pulseObject(await read(client, 'pulse_chart_options', { p_hat: hat }));
  const measures = Array.isArray(row.measures) ? row.measures.filter((value): value is ChartMeasure => CHART_MEASURES.includes(value as ChartMeasure)) : [];
  if (!measures.length) throw new Error('No chart measures could be verified.');
  const levels: NonNullable<ChartSpec['level']>[] = ['chapter'];
  if (Array.isArray(row.levels) && row.levels.includes('local')) levels.push('local');
  return { measures, levels, units: pulseRows(row.units).map((unit) => ({ id: pulseText(unit.id), name: pulseText(unit.name), current: unit.current !== false })).filter((unit) => unit.id && unit.name) };
}
export async function previewChart(client: ChartRpc, hat: string, spec: ChartSpec) {
  return chartFigures(await read(client, 'preview_pulse_chart', { p_spec: spec, p_hat: hat }), spec);
}
type ChartSaveInput = Pick<SavedChart, 'title' | 'spec' | 'scope' | 'pinned' | 'home'> & (
  { id: string; createKey?: never } | { id?: undefined; createKey: string }
);

export async function saveChart(client: ChartRpc, hat: string, chart: ChartSaveInput) {
  const result = await client.rpc('save_pulse_chart', {
    p_id: chart.id ?? null, p_title: chart.title, p_spec: chart.spec, p_scope: chart.scope,
    p_pinned: chart.pinned, p_home: chart.home, p_hat: hat,
    ...(chart.id === undefined ? { p_create_key: chart.createKey } : {}),
  });
  if (result.error) throw new ChartSaveError(result.error, result.status);
  return result.data;
}
export async function archiveChart(client: ChartRpc, id: string) {
  await read(client, 'archive_pulse_chart', { p_id: id });
}
export type ArchivedChart = { id: string; title: string; archivedAt: string };
const ARCHIVED_CHART_PAGE_SIZE = 30;
export async function listArchivedCharts(client: ChartRpc, hat: string, before: ArchivedChart | null = null) {
  const data = await read(client, 'list_archived_pulse_charts', {
    p_hat: hat,
    ...(before ? { p_before: before.archivedAt, p_before_id: before.id } : {}),
  });
  if (!Array.isArray(data)) throw new Error('Archived charts could not be verified.');
  const rows = Array.from<unknown>(data).map((row) => {
    const { id, title, archivedAt } = pulseObject(row);
    if (typeof id !== 'string' || typeof title !== 'string' || typeof archivedAt !== 'string') {
      throw new Error('Archived charts could not be verified.');
    }
    return { id, title, archivedAt };
  });
  return {
    rows: rows.slice(0, ARCHIVED_CHART_PAGE_SIZE),
    next: rows.length > ARCHIVED_CHART_PAGE_SIZE ? rows[ARCHIVED_CHART_PAGE_SIZE - 1] ?? null : null,
  };
}
export async function restoreChart(client: ChartRpc, hat: string, id: string) {
  const result = await client.rpc('restore_pulse_chart', { p_id: id, p_hat: hat });
  if (result.error) throw new ChartRestoreError(result.error, result.status);
}
export async function loadChart(client: ChartRpc, hat: string, id: string, picture = false) {
  let result: Awaited<ReturnType<ChartRpc['rpc']>>;
  try {
    result = await client.rpc('read_pulse_chart', { p_id: id, p_hat: hat, p_export: picture });
  } catch (error) {
    throw new ChartReadError(error);
  }
  if (result.error) throw new ChartReadError(result.error, result.status);
  const chart = savedChart(result.data);
  if (chart.id.toLowerCase() !== id.toLowerCase()) throw new ChartReadError(null);
  if (picture) {
    delete chart.notes;
    delete chart.goal;
  }
  return chart;
}
export type TimelineChange = { action: 'goal'; goal: number | null } |
  { action: 'save' | 'publish' | 'withdraw' | 'remove'; month: string; text: string; revision: number };

export class TimelineError extends Error {
  constructor(readonly reason: 'changed' | 'limit' | 'invalid' | 'connection' | 'unconfirmed') {
    super('Chart update could not be verified.');
  }
}

export async function updateTimeline(client: ChartRpc, hat: string, chart: SavedChart, change: TimelineChange, current: () => boolean) {
  if (!chart.owned || !chart.notes || !monthsAvailable(chart) || !current()) throw new TimelineError('changed');
  const fresh = await withReadDeadline(loadChart(client, hat, chart.id));
  if (!current() || !fresh.owned || !fresh.notes || !monthsAvailable(fresh)
    || timelineScope(chart.spec, chart.scope) !== timelineScope(fresh.spec, fresh.scope)) throw new TimelineError('changed');
  const { action } = change;
  if (action === 'goal') {
    if (fresh.goal !== chart.goal || goalValue(change.goal) !== change.goal) throw new TimelineError('changed');
  } else {
    const prior = fresh.notes.find(item => item.month === change.month);
    if (!fresh.figures.rows.some(item => item.label === change.month) || (prior?.revision ?? 0) !== change.revision
      || (action === 'publish' && (!prior || prior.shared || prior.text !== change.text || fresh.scope === 'personal' || fresh.figures.person))) {
      throw new TimelineError('changed');
    }
    if (action === 'save' && !noteTextAllowed(change.text)) throw new TimelineError('invalid');
  }
  const result = action === 'goal'
    ? await client.rpc('set_pulse_chart_goal_checked', {
      p_id: chart.id, p_hat: hat, p_goal: change.goal, p_expected_scope: chart.scope,
      p_expected_spec: chart.spec, p_expected_goal: chart.goal ?? null,
    })
    : await client.rpc('save_pulse_chart_note', {
      p_id: chart.id, p_hat: hat, p_action: action, p_month: change.month, p_revision: change.revision,
      p_text: action === 'publish' || action === 'save' ? change.text : null,
    });
  if (result.error) {
    const { code, message } = pulseObject(result.error);
    if (code === '22023' && message === 'note limit reached') throw new TimelineError('limit');
    if (code === '22023' && message === 'invalid note') throw new TimelineError('invalid');
    if (code === 'PT409' || code === '42501') throw new TimelineError('changed');
    throw new TimelineError(noAnswer(code, message, result.status) ? 'connection' : 'unconfirmed');
  }
  const receipt = pulseObject(result.data);
  if (action === 'goal') {
    if (receipt.goal !== change.goal) throw new TimelineError('unconfirmed');
    return { ...chart, goal: change.goal ?? undefined };
  }
  const { text, shared, month, revision } = changeNote(change);
  if (!isSavedNote(receipt) || receipt.month !== month || receipt.revision !== revision || receipt.shared !== shared || receipt.text !== text) {
    throw new TimelineError('unconfirmed');
  }
  return { ...chart, notes: [...chart.notes.filter(item => item.month !== month), { month, text, shared, revision }] };
}

function changeNote(change: Exclude<TimelineChange, { action: 'goal' }>) {
  return { month: change.month, revision: change.revision + 1, shared: change.action === 'publish',
    text: change.action === 'remove' ? '' : change.text.replace(/^ +| +$/g, '') };
}
export async function shareChart(client: ChartRpc, hat: string, id: string, kind: 'chapter' | 'message', target: string) {
  let result: Awaited<ReturnType<ChartRpc['rpc']>>;
  try {
    result = await client.rpc('share_pulse_chart', { p_id: id, p_hat: hat, p_kind: kind, p_target: target });
  } catch (error) {
    throw new ChartShareError(error);
  }
  if (result.error) throw new ChartShareError(result.error, result.status);
}
export const CHART_SHARE_DESTINATION_LIMIT = 30;

// A member's conversation is titled for the member ("Chapter steward"), so a
// Steward's own list of conversations names the person on the other side. One
// nobody can name is left out: a chart must not go to somebody unknown.
export async function chartDestinations(hat = 'member', userID: string | null = null) {
  const client = getSupabaseClient();
  if (!client) throw new Error('Messages are unavailable.');
  // These are ordinary RLS reads, including each space's audience and existing
  // conversation consent. The share RPC rechecks the exact selected target.
  // Only a Steward's list can hold somebody else's conversation, so any other
  // hat asks for its own before the limit is applied.
  const direct = client.from('member_conversations').select('id,title,user_id');
  const [threads, conversations] = await Promise.all([
    client.from('chapter_threads').select('id,title').eq('status', 'open').order('updated_at', { ascending: false }).limit(CHART_SHARE_DESTINATION_LIMIT),
    (userID !== null && hat !== 'steward' ? direct.eq('user_id', userID) : direct).order('updated_at', { ascending: false }).limit(CHART_SHARE_DESTINATION_LIMIT),
  ]);
  if (threads.error || conversations.error) throw new Error('Share destinations could not be verified.');
  const rows = pulseRows(conversations.data);
  const others = userID !== null && rows.some((row) => row.user_id !== userID);
  const names = others && hat === 'steward' ? new Map((await loadStewardDirectPage()).rows.flatMap((row): [string, string][] => row.title === UNNAMED_MEMBER ? [] : [[row.id, row.title]])) : null;
  return [
    ...pulseRows(threads.data).map((row) => ({ id: pulseText(row.id), title: pulseText(row.title), kind: 'chapter' as const })),
    ...rows.flatMap((row) => {
      const id = pulseText(row.id), title = !others || row.user_id === userID ? pulseText(row.title) : names?.get(id);
      return title ? [{ id, title, kind: 'message' as const }] : [];
    }),
  ];
}

// Only one native sheet can own this temporary directory, even during
// navigation between Pulse screens. Session cleanup also removes it.
let sharingChartFile = false;
export async function exportChartPNG(base64: string, isCurrent: () => boolean = () => true, dialogTitle = 'Share chart picture') {
  if (!/^[a-z0-9+/=]+$/i.test(base64) || base64.length > 4 * 1024 * 1024) throw new Error('Chart picture is too large.');
  return shareChartFile(base64, isCurrent, dialogTitle);
}

export async function exportChartPDF(bytes: Uint8Array, isCurrent: () => boolean, dialogTitle: string) {
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error('Chart PDF is too large.');
  return shareChartFile(bytes, isCurrent, dialogTitle);
}

async function shareChartFile(data: string | Uint8Array, isCurrent: () => boolean, dialogTitle: string) {
  const present = captureShare();
  const assertCurrent = () => { if (!isCurrent()) throw new Error('Chart export cancelled because your account changed.'); };
  assertCurrent();
  const [{ File, Directory, Paths }, Sharing] = await Promise.all([import('expo-file-system'), import('expo-sharing')]);
  assertCurrent();
  const available = await Sharing.isAvailableAsync();
  assertCurrent();
  const picture = typeof data === 'string';
  if (!available) throw new Error(picture ? 'Picture sharing is unavailable on this device.' : 'PDF sharing is unavailable on this device.');
  if (sharingChartFile) throw new Error('Finish sharing the previous chart first.');
  const directory = new Directory(Paths.cache, PULSE_CHART_EXPORT_CACHE_KEY);
  sharingChartFile = true;
  try {
    if (directory.exists) directory.delete();
    directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, picture ? 'chart.png' : 'chart.pdf');
    if (picture) file.write(data, { encoding: 'base64' });
    else file.write(data);
    assertCurrent();
    await present(() => Sharing.shareAsync(file.uri, { mimeType: picture ? 'image/png' : 'application/pdf', dialogTitle }), isCurrent, file.uri);
  } finally {
    sharingChartFile = false;
    if (directory.exists) directory.delete();
  }
}
