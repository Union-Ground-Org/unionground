import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NEW_CHART, savedChart } from '../lib/savedPulseCharts';
import { updateTimeline } from './savedPulseCharts';
import { mapStewardDirectConversation } from './stewardDirectInbox';
const runtime = vi.hoisted(() => ({ stewardPage: vi.fn<() => Promise<{ rows: { id: string; title: string }[] }>>(), create: vi.fn(), rpc: vi.fn(), from: vi.fn(), available: vi.fn(), share: vi.fn(), writes: vi.fn(), deleted: vi.fn(), exists: false }));
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: runtime.create, getSupabaseClient: () => ({ from: runtime.from }), loadStewardDirectPage: runtime.stewardPage }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: runtime.available, shareAsync: runtime.share }));
vi.mock('expo-file-system', () => ({ Paths: { cache: 'file://cache' },
  Directory: class { get exists() { return runtime.exists; } delete() { runtime.deleted(); runtime.exists = false; } create() { runtime.exists = true; } },
  File: class {
    uri: string;
    constructor(_dir: unknown, name: string) { this.uri = 'file://cache/pulse-chart-export/' + name; }
    write = runtime.writes;
  },
}));
import { archiveChart, ChartReadError, ChartSaveError, ChartShareError, chartDestinations, chartOptions, exportChartPDF, exportChartPNG, listArchivedCharts, listCharts, loadChart, previewChart, pulseChartClient, restoreChart, saveChart, shareChart } from './savedPulseCharts';
const ID = '11111111-1111-4111-8111-111111111111';
const spec = { ...NEW_CHART, measure: 'published_actions' as const };
const chart = { id: ID, title: 'Recorded', spec, scope: 'chapter' as const, pinned: false, home: false };
const figures = { rows: [{ label: '2026-11', value: 27 }], privacyFloor: 25, withheld: false, countedFrom: 'Recorded sign-ups.' };
const client = { rpc: runtime.rpc };
beforeEach(() => { vi.resetAllMocks(); runtime.exists = false; runtime.available.mockResolvedValue(true); runtime.rpc.mockResolvedValue({ data: null, error: null }); });
describe('saved chart service boundaries', () => {
  it('sends the reviewed chart settings and prior goal, never falling back when the checked save fails', async () => {
    const row = { ...chart, scope: 'personal', owned: true, figures, notes: [], goal: null,
      spec: { ...spec, level: 'chapter', unitID: ID } };
    const saved = savedChart(row);
    for (const code of ['PT409', 'PGRST202']) {
      runtime.rpc.mockClear().mockResolvedValueOnce({ data: row, error: null })
        .mockResolvedValueOnce({ data: null, error: { code } });
      await expect(updateTimeline(client, 'member', saved, { action: 'goal', goal: 40 }, () => true))
        .rejects.toMatchObject({ reason: code === 'PT409' ? 'changed' : 'unconfirmed' });
      expect(runtime.rpc).toHaveBeenCalledTimes(2);
      expect(runtime.rpc).toHaveBeenLastCalledWith('set_pulse_chart_goal_checked', {
        p_id: ID, p_hat: 'member', p_goal: 40, p_expected_goal: null, p_expected_scope: 'personal', p_expected_spec: row.spec,
      });
    }
  });
  it('refuses changed audiences and stale reviews and never passes timeline data into exports', async () => {
    const note = { month: '2026-11', text: 'Vote', shared: false, revision: 3 };
    const row = { ...chart, owned: true, figures, notes: [note], goal: 34 };
    const saved = savedChart(row);
    for (const changed of [{ scope: 'organization' }, { notes: [{ ...note, revision: 4 }] }, { owned: false },
      { spec: { ...spec, measure: 'meeting_turnout' } }, { figures: { ...figures, withheld: true } }]) {
      runtime.rpc.mockResolvedValueOnce({ data: { ...row, ...changed }, error: null });
      await expect(updateTimeline(client, 'member', saved, { ...note, action: 'publish' }, () => true)).rejects.toMatchObject({ reason: 'changed' });
    }
    expect(runtime.rpc).not.toHaveBeenCalledWith('save_pulse_chart_note', expect.anything());
    runtime.rpc.mockResolvedValueOnce({ data: row, error: null });
    const picture = await loadChart(client, 'member', ID, true);
    expect(picture).not.toHaveProperty('goal');
    expect(picture).not.toHaveProperty('notes');
  });
  it('binds RPCs to the captured session and verifies responses', async () => {
    runtime.create.mockReturnValue(client);
    expect(pulseChartClient({ access_token: 'captured' } as never)).toBe(client);
    runtime.rpc.mockResolvedValue({ data: { measures: ['my_actions', 'bad'], units: [{ id: ID, name: 'North' }, {}] }, error: null });
    expect(await chartOptions(client, 'member')).toEqual({ measures: ['my_actions'], levels: ['chapter'], units: [{ id: ID, name: 'North', current: true }] });
    runtime.rpc.mockResolvedValue({ data: { measures: ['published_actions'], levels: ['chapter', 'local'], units: [{ id: ID, name: 'Other campaign', current: false }] }, error: null });
    expect(await chartOptions(client, 'admin')).toMatchObject({ levels: ['chapter', 'local'], units: [{ current: false }] });
    runtime.rpc.mockResolvedValue({ data: figures, error: null });
    expect((await previewChart(client, 'member', spec)).rows[0]?.value).toBe(27);
    runtime.rpc.mockResolvedValue({ data: [{ ...chart, figures }], error: null });
    expect((await listCharts(client, 'member'))[0]?.id).toBe(ID);
    runtime.rpc.mockResolvedValue({ data: { ...chart, figures }, error: null });
    expect((await loadChart(client, 'member', ID, true)).id).toBe(ID);
    expect(runtime.rpc).toHaveBeenLastCalledWith('read_pulse_chart', { p_id: ID, p_hat: 'member', p_export: true });
  });
  it('sends exact save and share arguments without cached figures', async () => {
    const createKey = '019ae101-4d00-7111-8111-111111111111';
    await saveChart(client, 'admin', chart);
    expect(runtime.rpc).toHaveBeenLastCalledWith('save_pulse_chart', { p_id: ID, p_title: 'Recorded', p_spec: spec, p_scope: 'chapter', p_pinned: false, p_home: false, p_hat: 'admin' });
    await saveChart(client, 'member', { ...chart, id: undefined, createKey });
    expect(runtime.rpc).toHaveBeenLastCalledWith('save_pulse_chart', { p_id: null, p_title: 'Recorded', p_spec: spec, p_scope: 'chapter', p_pinned: false, p_home: false, p_hat: 'member', p_create_key: createKey });
    await shareChart(client, 'member', ID, 'message', 'target');
    expect(runtime.rpc).toHaveBeenLastCalledWith('share_pulse_chart', { p_id: ID, p_hat: 'member', p_kind: 'message', p_target: 'target' });
  });
  it('archives and restores without calling the legacy remove RPC', async () => {
    await archiveChart(client, ID);
    await restoreChart(client, 'advisor', ID);
    expect(runtime.rpc.mock.calls).toEqual([
      ['archive_pulse_chart', { p_id: ID }],
      ['restore_pulse_chart', { p_id: ID, p_hat: 'advisor' }],
    ]);
  });
  it('uses both cursor parts from the last visible title and drops figures from the archive response', async () => {
    const archivedAt = '2026-12-03T20:15:34.012345+00:00';
    const data = Array.from({ length: 31 }, (_, index) => ({ id: `chart-${index}`, title: 'Recorded', archivedAt, figures }));
    runtime.rpc.mockResolvedValueOnce({ data, error: null }).mockResolvedValueOnce({ data: [data[30]], error: null });
    const first = await listArchivedCharts(client, 'member');
    expect(first.rows).toHaveLength(30);
    expect(first.next).toEqual({ id: 'chart-29', title: 'Recorded', archivedAt });
    const second = await listArchivedCharts(client, 'member', first.next);
    expect(second).toEqual({ rows: [{ id: 'chart-30', title: 'Recorded', archivedAt }], next: null });
    expect(runtime.rpc.mock.calls).toEqual([
      ['list_archived_pulse_charts', { p_hat: 'member' }],
      ['list_archived_pulse_charts', { p_hat: 'member', p_before: archivedAt, p_before_id: 'chart-29' }],
    ]);
  });
  it('refuses malformed or failed reads rather than presenting zero', async () => {
    await expect(listCharts(client, 'member')).rejects.toThrow();
    await expect(chartOptions(client, 'member')).rejects.toThrow();
    runtime.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(previewChart(client, 'member', spec)).rejects.toThrow('verified');
    await expect(archiveChart(client, ID)).rejects.toThrow();
    await expect(listArchivedCharts(client, 'member')).rejects.toThrow();
    runtime.rpc.mockResolvedValue({ data: [null], error: null });
    await expect(listArchivedCharts(client, 'member')).rejects.toThrow();
  });
  it('loads destinations through the ordinary RLS table reads', async () => {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [{ id: ID, title: 'Recorded conversation' }], error: null }) };
    runtime.from.mockReturnValue(query);
    expect(await chartDestinations()).toHaveLength(2);
    expect(query.limit.mock.calls).toEqual([[30], [30]]);
    query.limit.mockResolvedValue({ data: null, error: {} }); await expect(chartDestinations()).rejects.toThrow();
  });
  it('names the worker a committee member would send a chart to, and offers nobody it cannot name', async () => {
    const [own, dana, gone, unnamed] = ['0', '1', '2', '3'].map((end) => ID.slice(0, -1) + end) as [string, string, string, string];
    const eq = vi.fn().mockReturnThis();
    const reads = (table: string) => ({ data: table === 'chapter_threads' ? [] : [
      { id: own, title: 'Campaign committee', user_id: 'me' }, { id: dana, title: 'Campaign committee', user_id: 'dana' }, { id: gone, title: 'Campaign committee', user_id: 'gone' }, { id: unnamed, title: 'Campaign committee', user_id: 'unnamed' }], error: null });
    runtime.from.mockImplementation((table: string) => ({ select: vi.fn().mockReturnThis(), eq, order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue(reads(table)) }));
    // The real projection's own title for a member with no name on record.
    const nameless = mapStewardDirectConversation({ id: unnamed, updated_at: '2026-12-24T09:00:00Z', member_name: ' ' })!;
    runtime.stewardPage.mockResolvedValue({ rows: [{ id: dana, title: 'Dana Rivera' }, nameless] });
    expect(await chartDestinations('steward', 'me')).toEqual([{ id: own, title: 'Campaign committee', kind: 'message' }, { id: dana, title: 'Dana Rivera', kind: 'message' }]);
    expect(eq).not.toHaveBeenCalledWith('user_id', 'me');
    // Any other hat reads its own conversations only, so others' cannot fill the list first.
    expect(await chartDestinations('coordinator', 'me')).toEqual([{ id: own, title: 'Campaign committee', kind: 'message' }]);
    expect(eq).toHaveBeenCalledWith('user_id', 'me');
    expect(runtime.stewardPage).toHaveBeenCalledTimes(1);
    runtime.stewardPage.mockRejectedValue(new Error('offline'));
    await expect(chartDestinations('steward', 'me')).rejects.toThrow();
  });
  it('bounds PNG bytes and deletes its cache after both successful and failed OS shares', async () => {
    await expect(exportChartPNG('bad!')).rejects.toThrow();
    await expect(exportChartPNG('a'.repeat(4194305))).rejects.toThrow();
    runtime.available.mockResolvedValue(false); await expect(exportChartPNG('YWJj')).rejects.toThrow();
    runtime.available.mockResolvedValue(true); runtime.exists = true;
    await exportChartPNG('YWJj', undefined, 'Compartir imagen del gráfico'); expect(runtime.deleted).toHaveBeenCalledTimes(2); expect(runtime.writes).toHaveBeenCalledWith('YWJj', { encoding: 'base64' });
    expect(runtime.share).toHaveBeenCalledWith(expect.any(String), { mimeType: 'image/png', dialogTitle: 'Compartir imagen del gráfico' });
    runtime.share.mockRejectedValue(new Error('OS share failed')); await expect(exportChartPNG('YWJj')).rejects.toThrow(); expect(runtime.exists).toBe(false);
  });
  it('shares binary PDF only once and holds the temporary file until the OS returns', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    runtime.available.mockResolvedValueOnce(false);
    await expect(exportChartPDF(bytes, () => true, 'Share')).rejects.toThrow('unavailable');
    expect(runtime.writes).not.toHaveBeenCalled();
    expect(runtime.share).not.toHaveBeenCalled();
    let finish!: () => void;
    runtime.share.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    const sending = exportChartPDF(bytes, () => true, 'Compartir gráfico para imprimir');
    await vi.waitFor(() => expect(runtime.share).toHaveBeenCalledWith(expect.stringMatching(/chart\.pdf$/),
      { mimeType: 'application/pdf', dialogTitle: 'Compartir gráfico para imprimir' }));
    expect(runtime.writes).toHaveBeenCalledWith(bytes);
    await expect(exportChartPNG('YWJj')).rejects.toThrow('previous chart');
    expect(runtime.exists).toBe(true);
    finish(); await sending;
    expect(runtime.exists).toBe(false);
    runtime.share.mockRejectedValueOnce(new Error('Share failed'));
    await expect(exportChartPDF(bytes, () => true, 'Share')).rejects.toThrow('Share failed');
    expect(runtime.exists).toBe(false);
    await expect(exportChartPDF(bytes, () => false, 'Share')).rejects.toThrow('account changed');
    await expect(exportChartPDF(new Uint8Array(4194305), () => true, 'Share')).rejects.toThrow('too large');
    expect(runtime.writes).toHaveBeenCalledTimes(2);
  });
  it('cancels a stale account export before writing bytes or opening the OS share sheet', async () => {
    let current = true, finish!: (available: boolean) => void;
    runtime.available.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const pending = exportChartPNG('YWJj', () => current);
    await vi.waitFor(() => expect(runtime.available).toHaveBeenCalled());
    current = false; finish(true);
    await expect(pending).rejects.toThrow('account changed');
    expect(runtime.writes).not.toHaveBeenCalled(); expect(runtime.share).not.toHaveBeenCalled();
    await expect(exportChartPNG('YWJj', () => false)).rejects.toThrow('account changed');
  });
});

// #13635: Expo's fetch (the apps' fetch) throws a plain Error with the
// device's words (seen on Dec 9, 2026); the Supabase client hands the same
// failure back as status 0 with an empty code. Both read as a lost connection
// for a save, a read and a share; a refused redirect or a server's reply does not.
describe('chart failures that got no answer', () => {
  const ANDROID = 'fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:1';
  const IPHONE = 'fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)';
  const REDIRECT = "fetch failed: Redirect is not allowed when redirect mode is 'error'";
  type ChartFailure = new (error: unknown, status?: number) => { readonly reason: string };
  const places: [string, ChartFailure][] = [['save', ChartSaveError], ['read', ChartReadError], ['share', ChartShareError]];
  it.each(places)('reads Expo\'s lost connection as connection on a %s', (_place: string, Failure: ChartFailure) => {
    for (const words of [ANDROID, IPHONE]) {
      expect(new Failure(new Error(words)).reason).toBe('connection');
      expect(new Failure({ code: '', message: `Error: ${words}` }, 0).reason).toBe('connection');
    }
  });
  it.each(places)('keeps a refused redirect and a server timeout off the connection on a %s', (_place: string, Failure: ChartFailure) => {
    expect(new Failure(new Error(REDIRECT)).reason).not.toBe('connection');
    expect(new Failure({ message: 'upstream request timeout' }, 504).reason).not.toBe('connection');
    expect(new Failure({ code: '57014', message: 'canceling statement due to statement timeout' }).reason).not.toBe('connection');
  });
});
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));

it('requires the PDF path in the bundle and a matching live and verified release to verify the disclosure independently of sharing', async () => {
  const { chartPdfPublished } = await vi.importActual<typeof import('../lib/legalReleaseGate')>('../lib/legalReleaseGate');
  const bundle = await import('../../../../src/lib/legalReleaseBundle.js');
  const original = bundle.bundledLegalReleaseFiles();
  // This edition ships no legal release of its own, so the test names one.
  const shipped = JSON.parse(original.stampText ?? '{}') as object;
  const hash = 'a'.repeat(64);
  const instruments = ['privacy-policy', 'terms-of-use', 'accessibility-statement', 'ai-disclosure', 'retention-schedule'];
  const stamp: { release: { migrationId: string; gatedPaths: object[] } } = { ...shipped, release: {
    ...{ generatorVersion: 'legal-release-1', baseCommit: 'b'.repeat(40), date: '2026-12-01', privacyEffective: '2026-12-01', migrationSha256: hash, contentSha256: hash,
      consumed: [{ name: 'chart.json', sha256: hash }], versions: Object.fromEntries(instruments.map((key) => [key, '1.0.0'])), material: Object.fromEntries(instruments.map((key) => [key, false])) },
    migrationId: '20261201120000', gatedPaths: [] } };
  const release = stamp.release.migrationId;
  const id = 'native-pulse-chart-pdf';
  const fetcher = vi.fn();
  const bundleRead = vi.spyOn(bundle, 'bundledLegalReleaseFiles');
  vi.stubGlobal('fetch', fetcher);
  try {
    bundleRead.mockReturnValue({ ...original, pendingTexts: [], stampText: JSON.stringify(stamp) });
    expect(await chartPdfPublished('https://example.invalid')).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    stamp.release.gatedPaths = [{ id, kind: 'sharing', releaseId: release }];
    const stampText = JSON.stringify(stamp);
    bundleRead.mockReturnValue({ ...original, pendingTexts: [], stampText });
    const proof = { stampJson: stampText, liveReleaseIds: [release], verifiedPackReleaseIds: [release] };
    const response = (overrides: object) => fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ ...proof, ...overrides }) });
    for (const mismatch of [{ liveReleaseIds: [] }, { verifiedPackReleaseIds: [] }, { stampJson: 'another release' }]) {
      response(mismatch);
      expect(await chartPdfPublished('https://example.invalid')).toBe(false);
    }
    response({});
    expect(await chartPdfPublished('https://example.invalid')).toBe(true);
    const pending = { schema: 1, recordId: 'chart', instruments: {}, paths: [{ id, kind: 'sharing', release: 'next' }] };
    bundleRead.mockReturnValue({ ...original, pendingTexts: [JSON.stringify(pending)], stampText });
    response({});
    expect(await chartPdfPublished('https://example.invalid')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    bundleRead.mockRestore();
  }
});
