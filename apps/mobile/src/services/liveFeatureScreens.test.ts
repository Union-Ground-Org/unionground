import { getSupabaseClient as businessTestClient } from './supabase';
import { stubSessionWriter } from '../testing/stubSessionWriter';
const businessWriter = stubSessionWriter(() => businessTestClient());
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZONE_MIDNIGHTS } from '../../../../tests/helpers/tenZoneGrid.js';

// BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113
//: the reads and writes behind the live Campaigns, Be heard and Search
// screens. A fake client records each call so the test reads what the screen
// would send, against the same RPC and column names the web uses.
type Call = { kind: 'rpc' | 'from'; name: string; args?: unknown; steps: [string, unknown[]][] };
const calls: Call[] = [];
const readVoting = vi.hoisted(() => vi.fn());
let answers: Record<string, { data?: unknown; error?: unknown; status?: number }> = {};

function builder(call: Call) {
  const answer = () => answers[call.name] ?? { data: [], error: null };
  const chain: Record<string, unknown> = {};
  for (const step of ['select', 'eq', 'neq', 'gt', 'order', 'limit', 'range', 'insert']) {
    chain[step] = (...args: unknown[]) => { call.steps.push([step, args]); return chain; };
  }
  chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject);
  return chain;
}

vi.mock('./supabase', () => ({
  loadMobileBallots: readVoting,
  getSupabaseClient: () => ({
    rpc: async (name: string, args: unknown) => { calls.push({ kind: 'rpc', name, args, steps: [] }); return answers[name] ?? { data: null, error: null }; },
    from: (name: string) => { const call: Call = { kind: 'from', name, steps: [] }; calls.push(call); return builder(call); },
  }),
}));

import { CAMPAIGN_REGISTRY_PAGE_SIZE, changeCampaign, loadCampaignRegistryPage, normalizeStaffCampaign } from './campaignRegistry';
import { type BeHeardDraft, BE_HEARD_CATEGORIES, BE_HEARD_SEND_FAILED_CONNECTION, BE_HEARD_SEND_REFUSED, beHeardDraftProblem, beHeardSendFailureText, findMySentReport, loadMyBeHeardReports, sendBeHeardReport } from './beHeard';
import { LIVE_SEARCH_SOURCE_LIMIT, liveSearchRowsFrom, loadLiveSearchIndex } from './memberSearch';
import { eventSearchDay } from '../features/searchRowPresentation';
import type { FormTemplate } from './memberForms';

beforeEach(() => {
  calls.length = 0;
  answers = {};
  readVoting.mockReset().mockResolvedValue([]);
});

const ballot = { id: 'b1', kind: 'ballot', state: 'draft', scope: 'chapter', active: true, titleEn: 'Ratify the contract', titleEs: '', bodyEn: '', closesAt: '2026-12-01T17:00:00Z', quorumTarget: 40, options: [{ id: 'o1' }, { id: 'o2' }] };

describe('live campaign registry', () => {
  it('reads one bounded page with the registry RPC and keeps the server counts and cursor', async () => {
    answers.get_staff_vote_campaigns = { data: { campaigns: [ballot, { id: '', kind: 'pulse', state: 'open', titleEn: 'x' }], counts: { all: 3, draft: 1, open: 2, closed: 0 }, nextCursor: { kind: 'ballot', id: 'b1' } }, error: null };
    const page = await loadCampaignRegistryPage('draft');
    expect(calls[0]).toMatchObject({ kind: 'rpc', name: 'get_staff_vote_campaigns', args: { p_state: 'draft', p_limit: CAMPAIGN_REGISTRY_PAGE_SIZE, p_cursor: null } });
    expect(page.campaigns).toEqual([{ id: 'b1', kind: 'ballot', state: 'draft', scope: 'chapter', active: true, titleEn: 'Ratify the contract', titleEs: '', bodyEn: '', closesAt: '2026-12-01T17:00:00Z', quorumTarget: 40, optionCount: 2 }]);
    expect(page.counts).toEqual({ all: 3, draft: 1, open: 2, closed: 0 });
    expect(page.nextCursor).toEqual({ kind: 'ballot', id: 'b1' });
    await loadCampaignRegistryPage('all', { kind: 'ballot', id: 'b1' });
    expect(calls[1]?.args).toEqual({ p_state: null, p_limit: CAMPAIGN_REGISTRY_PAGE_SIZE, p_cursor: { kind: 'ballot', id: 'b1' } });
  });

  it('leaves out a row it cannot name or act on, and never gives a pulse a quorum', () => {
    expect(normalizeStaffCampaign({ ...ballot, state: 'archived' })).toBeNull();
    expect(normalizeStaffCampaign({ ...ballot, titleEn: '  ' })).toBeNull();
    expect(normalizeStaffCampaign({ ...ballot, kind: 'pulse' })?.quorumTarget).toBeNull();
  });

  it('sends each state change to its own RPC with the kind and id, and surfaces a refusal', async () => {
    await changeCampaign(businessWriter, 'publish', { kind: 'ballot', id: 'b1' });
    await changeCampaign(businessWriter, 'close', { kind: 'pulse', id: 'p1' });
    await changeCampaign(businessWriter, 'deleteDraft', { kind: 'ballot', id: 'b2' });
    expect(calls.map((call) => [call.name, call.args])).toEqual([
      ['publish_vote_campaign', { p_kind: 'ballot', p_campaign_id: 'b1' }],
      ['close_vote_campaign', { p_kind: 'pulse', p_campaign_id: 'p1' }],
      ['delete_vote_campaign_draft', { p_kind: 'ballot', p_campaign_id: 'b2' }],
    ]);
    answers.publish_vote_campaign = { data: null, error: { message: 'forbidden' } };
    await expect(changeCampaign(businessWriter, 'publish', { kind: 'ballot', id: 'b1' })).rejects.toBeTruthy();
  });
});

describe('live Be heard', () => {
  it('distinguishes a retired topic from an ordinary campaign refusal', () => {
    expect(beHeardSendFailureText({ code: '42501', hint: 'chapter-feedback-retired' }, 403)).toContain('no longer takes app feedback');
    expect(beHeardSendFailureText({ code: '42501' }, 403)).toBe(BE_HEARD_SEND_REFUSED);
  });

  it('offers exactly the categories the table accepts', () => {
    expect(BE_HEARD_CATEGORIES.map((item) => item.key)).toEqual(['workplace_issue', 'safety', 'question', 'app_feedback', 'other']);
  });

  it('waits for a topic, a title and a few words before it sends', () => {
    expect(beHeardDraftProblem({ category: null, title: 'Heat', details: 'The break room is 95 degrees.' })).toBe('Choose a topic.');
    expect(beHeardDraftProblem({ category: 'safety', title: ' ', details: 'The break room is 95 degrees.' })).toBe('Add a short title.');
    expect(beHeardDraftProblem({ category: 'safety', title: 'Heat', details: 'Hot' })).toBe('Write at least 8 characters.');
    expect(beHeardDraftProblem({ category: 'safety', title: 'Heat', details: 'The break room is 95 degrees.' })).toBeNull();
  });

  it('inserts only the three worker columns, trimmed, and lists only the worker’s own reports', async () => {
    await sendBeHeardReport(businessWriter, { category: 'safety', title: '  Heat  ', details: '  The break room is 95 degrees.  ' });
    expect(calls[0]).toMatchObject({ kind: 'from', name: 'member_intake_reports' });
    expect(calls[0]?.steps).toEqual([['insert', [{ category: 'safety', title: 'Heat', details: 'The break room is 95 degrees.' }]]]);
    answers.member_intake_reports = { data: [{ id: 'r1', category: 'safety', title: 'Heat', status: 'triaged', created_at: '2026-11-13T15:00:00Z' }], error: null };
    const reports = await loadMyBeHeardReports('user-1');
    expect(calls[1]?.steps).toContainEqual(['eq', ['reporter_id', 'user-1']]);
    expect(calls[1]?.steps).toContainEqual(['order', ['created_at', { ascending: false }]]);
    expect(calls[1]?.steps).toContainEqual(['limit', [50]]);
    expect(reports).toEqual([{ id: 'r1', category: 'safety', title: 'Heat', status: 'triaged', createdAt: '2026-11-13T15:00:00Z' }]);
    expect(await loadMyBeHeardReports('')).toEqual([]);
  });

  // #16468: with its key the report goes through the function that stores it
  // once; a database that does not know the function gets the plain insert.
  it('sends a keyed report through its function, and inserts it while the function is not there yet', async () => {
    const draft: BeHeardDraft = { category: 'safety', title: ' Heat ', details: ' The break room is 95 degrees. ', operationKey: 'key-1' };
    await sendBeHeardReport(businessWriter, draft);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: 'rpc', name: 'send_member_intake_report',
      args: { p_category: 'safety', p_title: 'Heat', p_details: 'The break room is 95 degrees.', p_operation_id: 'key-1' } });
    answers.send_member_intake_report = { data: null, error: { code: '42501', message: 'refused' }, status: 403 };
    await expect(sendBeHeardReport(businessWriter, draft)).rejects.toThrow(BE_HEARD_SEND_REFUSED);
    expect(calls).toHaveLength(2);
    answers.send_member_intake_report = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
    await sendBeHeardReport(businessWriter, draft);
    expect(calls[3]).toMatchObject({ kind: 'from', name: 'member_intake_reports' });
    expect(calls[3]?.steps).toEqual([['insert', [{ category: 'safety', title: 'Heat', details: 'The break room is 95 degrees.' }]]]);
  });

  // Record 16114: after a lost answer only the person's own new report with the same words is it.
  it('finds the report just sent by its words, newer than the newest one before it', async () => {
    const draft: BeHeardDraft = { category: 'safety', title: ' Heat ', details: ' The break room is 95 degrees. ', after: '2026-12-20T15:00:00+00:00' };
    const row = { id: 'r9', category: 'safety', title: 'Heat', details: 'The break room is 95 degrees.', status: 'new', created_at: '2026-12-24T15:00:00+00:00' };
    answers.member_intake_reports = { data: [{ ...row, id: 'r8', details: 'Another matter.' }, row], error: null };
    expect(await findMySentReport('user-1', draft)).toEqual({ id: 'r9', category: 'safety', title: 'Heat', status: 'new', createdAt: row.created_at });
    const steps = calls.at(-1)!.steps;
    expect(steps).toContainEqual(['eq', ['reporter_id', 'user-1']]);
    expect(steps).toContainEqual(['gt', ['created_at', draft.after]]);
    // The words are personal and long: they are never part of the request.
    expect(JSON.stringify(steps)).not.toContain('95 degrees');
    answers.member_intake_reports = { data: [{ ...row, details: 'Another matter.' }], error: null };
    expect(await findMySentReport('user-1', draft)).toBeNull();
    answers.member_intake_reports = { data: null, error: { message: 'offline' } };
    await expect(findMySentReport('user-1', draft)).rejects.toBeTruthy();
  });

  it('refuses an incomplete draft without calling the server, and reports a refused insert', async () => {
    await expect(sendBeHeardReport(businessWriter, { category: null, title: 'Heat', details: 'The break room is 95 degrees.' })).rejects.toThrow('The report is not complete.');
    expect(calls).toEqual([]);
    answers.member_intake_reports = { data: null, error: { message: 'pin step-up' } };
    await expect(sendBeHeardReport(businessWriter, { category: 'other', title: 'Heat', details: 'The break room is 95 degrees.' })).rejects.toThrow(BE_HEARD_SEND_FAILED_CONNECTION);
  });

  // A refusal by the server is not a connection problem.
  it('says the server refused a send it answered, and blames the connection only when nothing answered', async () => {
    const draft: BeHeardDraft = { category: 'other', title: 'Heat', details: 'The break room is 95 degrees.' };
    answers.member_intake_reports = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' }, status: 403 };
    await expect(sendBeHeardReport(businessWriter, draft)).rejects.toThrow(BE_HEARD_SEND_REFUSED);
    answers.member_intake_reports = { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 };
    await expect(sendBeHeardReport(businessWriter, draft)).rejects.toThrow(BE_HEARD_SEND_FAILED_CONNECTION);
    expect(beHeardSendFailureText({ code: 'PGRST202' }, 404)).toBe(BE_HEARD_SEND_REFUSED);
    expect(beHeardSendFailureText({ code: '23514' }, null)).toBe(BE_HEARD_SEND_REFUSED);
    expect(beHeardSendFailureText({}, 413)).toBe(BE_HEARD_SEND_REFUSED);
    expect(beHeardSendFailureText({}, undefined)).toBe(BE_HEARD_SEND_FAILED_CONNECTION);
    // #16468: a gateway's page can come back after the report was stored.
    for (const status of [500, 502, 503, 504]) {
      expect(beHeardSendFailureText({}, status)).toBe(BE_HEARD_SEND_FAILED_CONNECTION);
      answers.send_member_intake_report = { data: null, error: { message: '<html>Bad gateway</html>' }, status };
      const before = calls.length;
      await expect(sendBeHeardReport(businessWriter, { ...draft, operationKey: 'key-1' })).rejects.toThrow(BE_HEARD_SEND_FAILED_CONNECTION);
      // Never sent a second way, without its key.
      expect(calls.slice(before).map((call) => call.name)).toEqual(['send_member_intake_report']);
    }
    expect(beHeardSendFailureText({ code: '57014' }, 500)).toBe(BE_HEARD_SEND_REFUSED);
    // Neither sentence quotes the server.
    for (const text of [BE_HEARD_SEND_REFUSED, BE_HEARD_SEND_FAILED_CONNECTION]) expect(text).not.toMatch(/policy|violates|PGRST|42501/);
  });
});

function searchTemplate(key: string, version: number, label: string, startable = true): FormTemplate {
  return { key, version, label, blurb: '', steps: [], active: true, startable, ownedByOrganization: false };
}

describe('live search index', () => {
  // #9529: a saved form is named by its template, never by its stored key, and
  // an unfamiliar status is not shown as stored.
  it('names search forms by template and leaves an unknown name or status to the screen', () => {
    const templates = [searchTemplate('fmla_self', 3, 'Family and medical leave'), searchTemplate('steward_request', 1, 'Ask for a committee member', false)];
    const rows = liveSearchRowsFrom('forms', [
      { id: 'pinned', template_key: 'fmla_self', template_version: 3, status: 'returned' },
      { id: 'current', template_key: 'fmla_self', template_version: 1, status: 'approved' },
      { id: 'retired', template_key: 'steward_request', template_version: 9, status: 'draft' },
      { id: 'missing', template_key: 'old_internal_key', template_version: 1, status: 'needs_escalation' },
      { id: 'constructor', template_key: 'constructor', status: 'constructor' },
    ], { en: templates, es: [] });
    expect(rows.map((row) => row.form)).toEqual([
      { name: 'Family and medical leave', nameEs: null, status: 'Returned to you' },
      { name: 'Family and medical leave', nameEs: null, status: 'Approved' },
      { name: null, nameEs: null, status: 'Draft' },
      { name: null, nameEs: null, status: null },
      { name: null, nameEs: null, status: null },
    ]);
    for (const row of rows) expect(`${row.title} ${row.body}`).not.toMatch(/_|old internal|internal key|escalation|constructor|fmla/i);
  });

  it('reads both template names, and reports forms as not searched when the templates do not load', async () => {
    answers.member_forms = { data: [{ id: 'f1', template_key: 'fmla_self', template_version: 1, status: 'submitted' }], error: null };
    answers.form_template_registry = { data: [{ key: 'fmla_self', version: 1, label_en: 'Family and medical leave', label_es: 'Licencia familiar y médica' }], error: null };
    expect((await loadLiveSearchIndex()).rows.find((row) => row.scope === 'forms')?.form).toEqual({ name: 'Family and medical leave', nameEs: 'Licencia familiar y médica', status: 'Submitted' });
    answers.form_template_registry = { data: null, error: { message: 'down' } };
    const index = await loadLiveSearchIndex();
    expect(index.unavailable).toEqual(['forms']);
    expect(index.rows.some((row) => row.scope === 'forms')).toBe(false);
  });

  // #9300: another organization's template with the same key never names a form
  // that says which template it was filed under.
  it('leaves a scoped form unnamed when its exact template cannot be read', async () => {
    const own = { key: 'intake', version: 1, label_en: 'Our intake', label_es: 'Nuestro formulario', organization_id: 'org-a' };
    answers.member_forms = { data: [
      { id: 'mine', template_key: 'intake', template_version: 1, status: 'draft', template_scope: 'org-a' },
      { id: 'theirs', template_key: 'intake', template_version: 1, status: 'draft', template_scope: 'org-b' },
    ], error: null };
    answers.form_template_registry = { data: [own], error: null };
    const named = (await loadLiveSearchIndex()).rows.filter((row) => row.scope === 'forms');
    expect(named.map((row) => [row.id, row.form?.name, row.form?.nameEs])).toEqual([
      ['forms:mine', 'Our intake', 'Nuestro formulario'], ['forms:theirs', null, null],
    ]);
  });

  it('reads each source once, with votes from Votes and published non-sample rights articles only', async () => {
    await loadLiveSearchIndex();
    // Forms also read the template registry, in English and Spanish, to name each form (#9529).
    expect(calls.map((call) => call.name).sort()).toEqual(['form_template_registry', 'form_template_registry', 'member_events', 'member_forms', 'member_kb_articles']);
    expect(readVoting).toHaveBeenCalledOnce();
    for (const call of calls.filter((each) => each.name !== 'form_template_registry')) expect(call.steps).toContainEqual(['limit', [LIVE_SEARCH_SOURCE_LIMIT]]);
    expect(calls.find((call) => call.name === 'member_forms')?.steps).toContainEqual(['select', ['id,template_key,template_version,status,updated_at,template_scope']]);
    expect(calls.find((call) => call.name === 'member_forms')?.steps).toContainEqual(['neq', ['status', 'archived']]);
    const events = calls.find((call) => call.name === 'member_events');
    expect(events?.steps.filter(([step]) => step === 'order' || step === 'limit')).toEqual([
      ['order', ['sort_at', { ascending: false }]],
      ['order', ['id', { ascending: false }]],
      ['limit', [100]],
    ]);
    const rights = calls.find((call) => call.name === 'member_kb_articles');
    expect(rights?.steps).toContainEqual(['select', ['id,slug,title,article_ref,body,updated_at']]);
    expect(rights?.steps).toContainEqual(['eq', ['status', 'published']]);
    expect(rights?.steps).toContainEqual(['eq', ['is_sample', false]]);
  });

  it('changes the Search day at each group midnight in the ten-zone grid', () => {
    expect(ZONE_MIDNIGHTS).toHaveLength(40);
    for (const { zone, day, before, at } of ZONE_MIDNIGHTS) {
      if (!day) throw new Error(`Missing midnight fixture for ${zone}`);
      const events = liveSearchRowsFrom('events', [
        { id: 'before', title: 'Before', starts_at: before.toISOString() },
        { id: 'at', title: 'At', starts_at: at.toISOString() },
        { id: 'fixed', title: 'Day only', event_date: day, starts_at: before.toISOString() },
      ]);
      const previous = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
      expect(events.map(row => eventSearchDay(row, zone)), zone).toEqual([previous, day, day]);
    }
  });

  it('keeps the Meetings calendar day and reads timed rows on the held clock, independent of the device', async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    try {
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
      answers.member_events = { data: [
        { id: 'timed', title: 'Fixture meeting', starts_at: '2025-07-04 02:15:00.123456+00', location: 'Hall' },
        { id: 'day', title: 'Fixture holiday', event_date: '2025-07-04', starts_at: '2025-07-04T00:00:00Z' },
        { id: 'saved', title: 'Another fixture holiday', event_date: '2025-07-05', starts_at: null },
        { id: 'unknown', title: 'Fixture without a date', starts_at: 'invalid', location: 'Park' },
      ], error: null };
      const index = await loadLiveSearchIndex();
      expect(index.rows.map(row => ({ body: row.body, eventDay: eventSearchDay(row, 'America/New_York') }))).toEqual([
        { body: 'Hall', eventDay: '2025-07-03' },
        { body: '', eventDay: '2025-07-04' },
        { body: '', eventDay: '2025-07-05' },
        { body: 'Park', eventDay: null },
      ]);
      expect(calls.find((call) => call.name === 'member_events')?.steps)
        .toContainEqual(['select', ['id,title,starts_at,event_date,location']]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('names a source that failed instead of reading it as no matches', async () => {
    answers.member_events = { data: null, error: { message: 'timeout' } };
    readVoting.mockResolvedValue([{ id: 'b1', title: 'Contract vote', titleEs: ' Votación del contrato ', closesAt: '2020-01-01T00:00:00Z', closed: true }]);
    const index = await loadLiveSearchIndex();
    expect(index.unavailable).toEqual(['events']);
    expect(index.rows).toEqual([{
      id: 'ballots:b1', scope: 'ballots', title: 'Contract vote', body: '', href: '/feature/voting',
      ballot: { closesAtMs: Date.parse('2020-01-01T00:00:00Z'), closed: true, titleEs: 'Votación del contrato' },
    }]);
  });

  it('shapes rows for the destination screen and encodes linked record keys', () => {
    expect(liveSearchRowsFrom('forms', [{ id: 'f1', template_key: 'overtime_claim', template_version: 2, status: 'in_review' }], { en: [searchTemplate('overtime_claim', 2, 'Overtime pay claim')], es: [searchTemplate('overtime_claim', 2, 'Reclamo de horas extra')] }))
      .toEqual([{ id: 'forms:f1', scope: 'forms', title: 'Overtime pay claim', body: 'In review', href: '/feature/forms', formStatusKey: 'In review', form: { name: 'Overtime pay claim', nameEs: 'Reclamo de horas extra', status: 'In review' } }]);
    const [article] = liveSearchRowsFrom('rights', [{ id: 'k1', slug: 'published-article', article_ref: 'Art. 7', title: 'Weingarten', body: 'x'.repeat(400) }]);
    expect(article?.title).toBe('Art. 7 · Weingarten');
    expect(article?.body.length).toBe(160);
    expect(article?.href).toBe('/feature/rights?source=kb%3Apublished-article');
    expect(liveSearchRowsFrom('rights', [{ id: 'k2', title: 'Another article' }])[0]?.href).toBe('/feature/rights');
    expect(liveSearchRowsFrom('events', [{ id: 'e2', title: 'Pickup' }])[0]?.href).toBe('/feature/events');
    expect(liveSearchRowsFrom('events', [{ id: '', title: 'No id' }, { id: 'e1', title: '' }])).toEqual([]);
  });
});

describe('live screen scope and search loading', () => {
  const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

  it('reloads each live screen on a campaign, organization or account switch, as the neighbouring live routes do', () => {
    const feature = (source('../features/PreviewFeatureScreen.tsx') + source('../features/FeatureScreen.tsx'));
    for (const [key, screen] of [['campaigns', 'LiveCampaignsScreen'], ['voice', 'LiveBeHeardScreen'], ['search', 'LiveSearchScreen'], ['steward', 'LiveCaseworkDeskScreen'], ['coordinator', 'LiveCaseQueueScreen'],
      // #14961: the card and appointments hold the organization's card, code,
      // list, history and own ids in their own state.
      ['appointments', 'LiveAppointmentsFeature'],
      // #14961: the organization-scoped routes before the dashboard gate, and Pay.
      ['org-structure', 'OrgStructureScreen'],
      ['organization-groups', 'OrganizationGroupsScreen']]) {
      expect(feature).toContain(`if (featureKey === '${key}') return <${screen} key={partnerScope} />;`);
    }
    // #15131: Dues and Chapter memberships also take the drafts the route keeps
    // through a return to the foreground.
    for (const [key, screen] of [['chapter-memberships', 'ChapterMembershipsScreen'], ['organization-map', 'OrganizationIntelligenceScreen'], ['actions', 'CollectiveActionsPage'], ['pay', 'PayToolsRoute']]) {
      expect(feature).toContain(`if (featureKey === '${key}') return <KeptDraftsContext.Provider value={keptDrafts}><${screen} key={partnerScope} /></KeptDraftsContext.Provider>;`);
    }
    expect(feature).toContain('const keptDrafts = useKeptDrafts(session?.user.id ?? null, mode, settledScope);');
    // Forms also takes back the editor the route kept through the switch's
    // re-check when the member and scope are the same (#8724).
    expect(feature).toContain("if (featureKey === 'forms') return <KeptDraftsContext.Provider value={keptDrafts}><LiveFormsScreen key={partnerScope} kept={formsEditor} /></KeptDraftsContext.Provider>;");
  });

  it('says "No matches" only after every search source has answered', () => {
    const screens = source('../features/LiveFeatureScreens.tsx');
    expect(screens).toContain("const searchPending = index === null && !failed && scope !== 'cases';");
    expect(screens).toContain('{results.length === 0 ? (searchPending');
  });
});
