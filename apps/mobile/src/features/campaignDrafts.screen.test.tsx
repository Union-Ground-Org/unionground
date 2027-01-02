import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { noteResumeDraftReadFailure, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { act, createElement as h, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { Alert, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { blurField, focusField, keyboardActionDock, keyboardReveal, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { liveRegionOf } from '../testing/liveRegion';

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 3 of 4): a president opens Campaigns on the phone, writes a
// vote and a pulse survey, publishes and closes them, with no website. The
// stand-in registry answers the website's own RPCs: get_staff_vote_campaigns
// (with canManageChapter and canManageUnion), save_vote_campaign_draft,
// publish_vote_campaign and close_vote_campaign.

type Row = { id: string; createdBy?: string; kind: 'ballot' | 'pulse'; state: 'draft' | 'open' | 'closed'; scope: 'chapter' | 'union'; titleEn: string; titleEs: string; bodyEn: string; closesAt: string | null; publishedAt?: string | null; quorumTarget: number | null; maxSelections?: number; options: unknown[]; active?: boolean };
type TallyReply = { data: unknown; error: { code: string; message: string } | null };

const backend = vi.hoisted(() => ({
  rows: [] as Row[],
  archived: [] as Row[],
  nextRows: [] as Row[],
  tally: vi.fn<(id: string) => Promise<TallyReply>>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  canManageChapter: true,
  // #9533: undefined leaves the field out of the answer, as an older server would.
  canManageUnion: false as boolean | undefined,
  failRead: false,
  removalBallots: [] as string[],
  removalEnabled: false,
  removalReadFailure: null as { code: string; message: string } | 'timeout' | null,
  holdRead: null as Promise<void> | null,
  // Record 15068: holds the draft save's answer, for the slow-save rows.
  holdSave: null as Promise<void> | null,
  refuse: null as null | { code: string; message: string },
  // The RPC saves, then its answer is lost on the way back.
  loseNextReply: false,
  language: 'en' as 'en' | 'es',
  person: 'president-fixture',
  chapterVocabulary: false,
  vocabularySessions: {
    en: { access_token: 'campaign-vocabulary-en', user: { id: 'president-fixture' } },
    es: { access_token: 'campaign-vocabulary-es', user: { id: 'president-fixture' } },
  },
  configuration: vi.fn(),
  memberships: true, // #9459 M1-21
  refresh: vi.fn(async (_reason?: string) => undefined),
  writerIsCurrent: vi.fn(async () => true),
}));

function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'get_staff_vote_campaigns') {
    if (backend.failRead) return { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
    const all = [...backend.rows, ...backend.nextRows];
    const rows = (args.p_cursor ? backend.nextRows : backend.rows).filter((row) => !args.p_state || row.state === args.p_state);
    const count = (state: string) => all.filter((row) => row.state === state).length;
    return { data: { campaigns: rows, counts: { all: all.length, draft: count('draft'), open: count('open'), closed: count('closed') }, nextCursor: !args.p_cursor && backend.nextRows.length ? { id: 'next-page' } : null, canManageChapter: backend.canManageChapter, ...(backend.canManageUnion === undefined ? {} : { canManageUnion: backend.canManageUnion }) }, error: null };
  }
  if (name === 'get_ballot_tally') return backend.tally(String(args.p_ballot_id));
  if (name === 'get_officer_removal_ballot_details') {
    if (backend.removalReadFailure === 'timeout') return new Promise<never>(() => {});
    if (backend.removalReadFailure) return { data: null, error: backend.removalReadFailure };
    return { data: { enabled: backend.removalEnabled, items: backend.removalBallots.map((ballotId) => ({ ballotId })) }, error: null };
  }
  if (name === 'save_vote_campaign_draft') {
    if (backend.refuse) return { data: null, error: backend.refuse };
    const id = `${String(args.p_kind)}-${backend.rows.length + 1}`;
    backend.rows.unshift({ id, createdBy: backend.person, kind: args.p_kind as Row['kind'], state: 'draft', scope: args.p_scope as Row['scope'], titleEn: String(args.p_title_en), titleEs: String(args.p_title_es), bodyEn: String(args.p_body_en), closesAt: String(args.p_closes_at), quorumTarget: args.p_quorum_target as number | null, maxSelections: Array.isArray(args.p_options) ? 1 : (args.p_options as { maxSelections: number }).maxSelections, options: (Array.isArray(args.p_options) ? args.p_options : (args.p_options as { options: unknown[] }).options) as unknown[] });
    if (backend.loseNextReply) { backend.loseNextReply = false; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
    return { data: { campaignId: id }, error: null };
  }
  const row = backend.rows.find((item) => item.id === args.p_campaign_id && item.kind === args.p_kind);
  if (row && backend.refuse && ['delete_vote_campaign_draft', 'publish_vote_campaign', 'close_vote_campaign'].includes(name)) {
    return { data: null, error: backend.refuse };
  }
  if (name === 'delete_vote_campaign_draft' && row) { backend.rows = backend.rows.filter((item) => item !== row); backend.archived.push(row); return { data: { ok: true }, error: null }; }
  if (name === 'list_archived_vote_campaign_drafts') {
    return { data: { items: backend.archived.map((item) => ({ kind: item.kind, id: item.id, title: item.titleEn, titleEs: item.titleEs, archivedAt: '2026-12-05T20:00:00.000Z', optionCount: 2 })) }, error: null };
  }
  const archivedRow = backend.archived.find((item) => item.id === args.p_campaign_id && item.kind === args.p_kind);
  if (name === 'restore_vote_campaign_draft' && archivedRow) { backend.archived = backend.archived.filter((item) => item !== archivedRow); backend.rows.unshift(archivedRow); return { data: { id: archivedRow.id, state: 'draft' }, error: null }; }
  if (name === 'publish_vote_campaign' && row) { row.state = 'open'; return { data: { ok: true }, error: null }; }
  if (name === 'close_vote_campaign' && row) { row.state = 'closed'; return { data: { ok: true }, error: null }; }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

// The survey card, the unit editors (#9240 pull request D), the campaign draft and Be heard (pull request C) import the shared draft hook, whose attempt keys come from expo-crypto.
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const { reactNativeWithRevealBlocks, TextInputWithFieldRef } = await import('../testing/keyboardRevealStandIn');
  return { ...reactNativeWithRevealBlocks, TextInput: TextInputWithFieldRef };
});
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
// One stable queue, as the real hook returns, recording what VoiceOver is given.
const queued = vi.hoisted(() => {
  const state = { messages: [] as string[], announce: (message: string) => { state.messages.push(message); return () => {}; } };
  return state;
});
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => queued.announce }));
vi.mock('../lib/hatFunctions', async (importOriginal) => ({
  ...(await importOriginal() as typeof import('../lib/hatFunctions')),
  STAFF_HAT_FUNCTIONS: { steward: [] },
}));
// The provider syncs the draft holder on every render; an open campaign draft
// is held there (#9240 pull request C).
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', zones: { released: false } }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return { useApp: () => {
    const app = {
      mode: 'authenticated', memberLanguage: backend.language,
      session: backend.chapterVocabulary ? backend.vocabularySessions[backend.language] : { user: { id: backend.person } }, organizationID: 'org-fixture',
      dashboard: { member: { id: 'president-fixture', chapterID: 'chapter-fixture', language: backend.language } },
      chapterMemberships: [{ chapterID: 'chapter-fixture', organizationID: 'org-fixture', selected: true }],
      authorizedRoles: ['vp'], chapterRoles: ['vp'], organizationRoles: [], chosenStaffRole: 'vp',
      resumeDraftReads: { dashboard: true, memberships: backend.memberships, staff: true },
      refresh: backend.refresh, refreshing: false,
    };
    syncResumeDraftContext(app);
    return app;
  } };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => ({
  ...stubSessionWriter(() => ({ rpc: async (name: string, args?: Record<string, unknown>) => { if (name === 'save_vote_campaign_draft' && backend.holdSave) await backend.holdSave; return rpc(name, args); } }), session?.user?.id ?? 'member-a'),
  isCurrent: backend.writerIsCurrent,
}),
  createCapturedSessionRpcClient: () => ({ rpc: backend.configuration }),
  getSupabaseClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => { if (name === 'get_staff_vote_campaigns' && backend.holdRead) await backend.holdRead; return rpc(name, args); } }),
}));

// LiveFeatureScreens also holds Forms and Casework, which reach native modules.
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: vi.fn(), loadNativeUnitEditor: vi.fn(), saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));

import { LiveCampaignsScreen } from './LiveFeatureScreens';
import { CampaignDraftCard } from './CampaignDraftCard';
import { normalizeCampaignRegistryPage } from '../services/campaignRegistry';

async function settle() {
  for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

const text = (view: Rendered) => view.container.textContent ?? '';
const saves = () => backend.calls.filter((call) => call.name === 'save_vote_campaign_draft');
const spanishActionNames = { Publish: 'Publicar', 'Archive draft': 'Archivar el borrador', Close: 'Cerrar' };
function spokenCampaignAction(language: 'en' | 'es', action: keyof typeof spanishActionNames, title: string) {
  return `${language === 'es' ? spanishActionNames[action] : action} ${title}`;
}

let view: Rendered | null = null;

async function open(): Promise<Rendered> {
  view = await render(h(LiveCampaignsScreen));
  await settle();
  return view;
}

async function writeDraft(screen: Rendered, kind: 'Vote' | 'Pulse survey', title: string, choices: string[], maxSelections = 1) {
  await press(getExposed(screen.container, 'Write a draft'));
  await press(getExposed(screen.container, kind));
  await type(getExposed(screen.container, 'Title in English'), title);
  if (kind === 'Vote') await type(getExposed(screen.container, 'Required quorum'), '25');
  for (const [index, label] of choices.entries()) {
    if (index >= 2) await press(getExposed(screen.container, 'Add a choice'));
    await type(getExposed(screen.container, `Choice ${index + 1}`), label);
  }
  for (let count = 1; count < maxSelections; count += 1) {
    await press(getExposed(screen.container, 'More choices: Each voter can choose up to'));
  }
  await press(getExposed(screen.container, 'Save draft'));
  await settle();
}

beforeEach(() => {
  queued.messages = [];
  backend.person = 'president-fixture';
  backend.rows = [];
  backend.archived = [];
  backend.nextRows = [];
  backend.tally.mockReset().mockResolvedValue({ data: null, error: null });
  backend.calls = [];
  backend.canManageChapter = true;
  backend.canManageUnion = false;
  backend.failRead = false;
  backend.removalBallots = [];
  backend.removalEnabled = false;
  backend.removalReadFailure = null;
  backend.holdRead = null;
  backend.holdSave = null;
  backend.refuse = null;
  backend.loseNextReply = false;
  backend.language = 'en';
  backend.chapterVocabulary = false;
  backend.configuration.mockReset();
  backend.memberships = true;
  backend.refresh.mockClear();
  backend.writerIsCurrent.mockReset().mockResolvedValue(true);
  // Confirm every publish and close the way the person would.
  vi.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => {
    const buttons: unknown = args[2];
    if (!Array.isArray(buttons)) return;
    const last: unknown = buttons[buttons.length - 1];
    const onPress: unknown = typeof last === 'object' && last !== null ? Reflect.get(last, 'onPress') : null;
    if (typeof onPress === 'function') onPress();
  });
});

it.each<['en' | 'es', string, string]>([
  ['en', 'My branch', 'Workers in your branch'],
  ['es', 'Mi campaña', nativeUiText('es')('Workers in your campaign')],
])('uses the English campaign term in Campaigns without changing its audience or title (%s)', async (language, choice, audience) => {
  backend.language = language;
  backend.chapterVocabulary = true;
  backend.canManageUnion = true;
  backend.configuration.mockResolvedValue({ data: { organizationId: 'org-fixture', labelOverrides: { 'term.chapter': 'Branch' } }, error: null });
  const t = nativeUiText(language);
  const screen = await open();
  await press(getExposed(screen.container, t('Write a draft')));
  await press(getExposed(screen.container, t('Whole union')));
  await press(getExposed(screen.container, choice));
  await type(getExposed(screen.container, t('Title in English')), 'Campaign work vote');
  await type(getExposed(screen.container, t('Required quorum')), '25');
  await type(getExposed(screen.container, t('Choice {number}', { number: 1 })), 'Yes');
  await type(getExposed(screen.container, t('Choice {number}', { number: 2 })), 'No');
  await press(getExposed(screen.container, t('Save draft')));
  await settle();
  expect(saves()).toEqual([expect.objectContaining({ args: expect.objectContaining({ p_scope: 'chapter', p_title_en: 'Campaign work vote' }) })]);
  expect(text(screen)).toContain('Campaign work vote');
  expect(text(screen)).toContain(audience);
  if (language === 'en') expect(backend.configuration).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
  else expect(backend.configuration).not.toHaveBeenCalled();
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.restoreAllMocks();
  setPlatform('ios');
  // Held drafts live in the module-level draft holder: no test inherits another's.
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('campaign drafts with the keyboard open on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Save draft and its feedback reachable in %s', async (language) => {
    setPlatform(platform);
    backend.language = language;
    const t = nativeUiText(language);
    const { container } = await open();
    await press(getExposed(container, t('Write a draft')));
    const saveLabel = t('Save draft');
    const showDock = async (label: string) => {
      const input = getExposed(container, label);
      resetKeyboardReveal();
      await focusField(input);
      expect(lastRevealedBlock().contains(getExposed(container, saveLabel))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container);
      expect(dock).not.toBeNull();
      expect(exposedNames(container).filter((name) => name === saveLabel)).toEqual([saveLabel]);
      return { input, dock: dock! };
    };

    for (const label of [t('Title in English'), t('Title in Spanish (optional)'), t('Details (optional)'), t('Required quorum'), t('Choice {number}', { number: 1 })]) {
      await blurField((await showDock(label)).input);
      expect(keyboardActionDock(container)).toBeNull();
    }
    await press(getExposed(container, t('Add a choice')));
    const { input, dock } = await showDock(t('Choice {number} in Spanish (optional)', { number: 3 }));
    await type(input, 'Abstenerse');
    await press(getExposed(dock, saveLabel));
    expect(dock.textContent).toContain(t('Give the campaign a title of 3 to 160 characters.'));
    expect(saves()).toHaveLength(0);
    expect(input).toHaveProperty('value', 'Abstenerse');
  });
});

it.each<'en' | 'es'>(['en', 'es'])('explains campaign draft text limits before typing in %s', async (language) => {
  setPlatform(language === 'es' ? 'android' : 'ios');
  backend.language = language;
  const t = nativeUiText(language);
  const screen = await open();
  await press(getExposed(screen.container, t('Write a draft')));
  const fields: [string, number, number][] = [
    [t('Title in English'), 160, 128],
    [t('Title in Spanish (optional)'), 160, 128],
    [t('Details (optional)'), 1000, 800],
    [t('Choice {number}', { number: 1 }), 160, 128],
    [t('Choice {number} in Spanish (optional)', { number: 1 }), 160, 128],
  ];
  for (const [label, max, threshold] of fields) {
    const input = getExposed(screen.container, label);
    const hint = language === 'es' ? `Hasta ${max} caracteres. Si pegas más, se recorta lo que sobra.`
      : `Up to ${max} characters. Pasted text beyond the limit is cut.`;
    const near = language === 'es' ? `${threshold} de ${max} caracteres` : `${threshold} of ${max} characters`;
    const cap = language === 'es' ? `Llegó al límite de ${max} caracteres.` : `Limit reached: ${max} characters.`;
    expect(input.getAttribute('aria-description')).toBe(hint);
    expect(screen.container.textContent).toContain(hint);
    expect(input.getAttribute('maxlength')).toBe(String(max));
    expect(screen.container.textContent).not.toContain(near);
    await type(input, 'a'.repeat(threshold));
    expect(screen.container.textContent).toContain(near);
    await type(input, 'a'.repeat(max));
    expect(getExposed(screen.container, cap).getAttribute('role')).toBe('alert');
    await type(input, '');
  }
});

// Tooling ledger 1009: walking to the cap renders the growing form 98 times
// (under a second alone, 2.3 s in a full phone run, past the 5 s default on a
// loaded proof host). The walk itself is the behaviour, so it gets its own
// budget instead of fewer presses.
it.each<'en' | 'es'>(['en', 'es'])('explains vote choices before editing and at the cap in %s', async (language) => {
  setPlatform(language === 'es' ? 'android' : 'ios');
  backend.language = language;
  const t = nativeUiText(language);
  const screen = await open();
  await press(getExposed(screen.container, t('Write a draft')));
  const limit = language === 'es'
    ? 'Una votación admite entre 2 y 100 opciones.'
    : 'A vote can list 2 to 100 options.';
  const cap = language === 'es'
    ? 'Esta votación ya tiene 100 opciones. Elimina una para añadir otra.'
    : 'This vote already has 100 options. Remove one to add another.';
  const add = t('Add a choice');

  expect(text(screen)).toContain(limit);
  expect(text(screen)).not.toContain(cap);
  // #11586: a vote lists up to 100 choices, the database's own cap.
  for (let count = 2; count < 100; count += 1) {
    await press(getExposed(screen.container, add));
  }
  expect(text(screen)).toContain(cap);
  expect(exposedNames(screen.container)).not.toContain(add);

  await press(getExposed(screen.container, t('Remove choice {number}', { number: 100 })));
  expect(exposedNames(screen.container)).toContain(add);
  expect(text(screen)).not.toContain(cap);
  await press(getExposed(screen.container, t('Pulse survey')));
  expect(text(screen)).not.toContain(limit);
  // A pulse keeps its own cap of 20: with 99 choices there is no Add.
  expect(exposedNames(screen.container)).not.toContain(add);
  expect(saves()).toHaveLength(0);
}, 30_000);

// BUG-UNIONGROUND-NATIVE-STAFF-CAMPAIGN-QUORUM-OMITS-TURNOUT-20261126
function openBallot(id: string, fields: Partial<Row> = {}): Row {
  return {
    id, titleEn: id, titleEs: id, bodyEn: '', kind: 'ballot', scope: 'chapter',
    state: 'open', active: true, quorumTarget: 40, options: [{}, {}],
    // Two days out: under a day the pill reads Closing soon (#12808).
    closesAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), ...fields,
  };
}

it.each<{ language: 'en' | 'es'; group: string; labels: [string, string, string, string]; empty: string }>([
  { language: 'en', group: 'Filter campaigns', labels: ['All 1', 'Drafts 0', 'Open 1', 'Closed 0'], empty: 'No closed campaigns' },
  { language: 'es', group: 'Filtrar campañas', labels: ['Todas 1', 'Borradores 0', 'Abiertas 1', 'Cerradas 0'], empty: 'No hay campañas cerradas' },
])('shows the Campaigns filters and their empty result in $language', async ({ language, group, labels, empty }) => {
  setPlatform(language === 'es' ? 'android' : 'ios');
  backend.language = language;
  backend.rows = [openBallot('Shift vote')];
  const screen = await open();

  expect(screen.container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(group);
  for (const label of labels) expect(getExposed(screen.container, label).getAttribute('role')).toBe('radio');
  await press(getExposed(screen.container, labels[3]));
  await settle();

  expect(backend.calls.some(({ name, args }) => name === 'get_staff_vote_campaigns' && args.p_state === 'closed')).toBe(true);
  expect(text(screen)).toContain(empty);
  expect(text(screen)).not.toContain('Shift vote');
});

it.each<{ language: 'en' | 'es'; needed: string; reached: string; fallback: string }>([
  { language: 'en', needed: '0 of 40 votes needed for quorum', reached: 'Quorum reached: 68 votes, 40 needed', fallback: 'Quorum 40' },
  { language: 'es', needed: '0 de 40 votos necesarios para el quórum', reached: 'Quórum alcanzado: 68 votos, se necesitaban 40', fallback: 'Quórum 40' },
])('reads turnout once for the visible eligible votes in $language', async ({ language, needed, reached, fallback }) => {
  backend.language = language;
  backend.rows = [
    openBallot('Reported'), openBallot('Refused'), openBallot('Malformed tally'), openBallot('Offline'),
    openBallot('Draft', { state: 'draft' }),
    openBallot('Closed', { state: 'closed' }),
    openBallot('Inactive', { active: false }),
    openBallot('Unknown activity', { active: undefined }),
    openBallot('Expired', { closesAt: new Date(Date.now() - 1).toISOString() }),
    openBallot('Invalid date', { closesAt: 'unknown' }),
    openBallot('Organization', { scope: 'union' }),
    openBallot('Pulse', { kind: 'pulse' }),
    openBallot('No target', { quorumTarget: null }),
    openBallot('Zero target', { quorumTarget: 0 }),
  ];
  backend.nextRows = [openBallot('Next page')];
  backend.tally.mockImplementation(async (id) => {
    if (id === 'Refused') return { data: null, error: { code: '42501', message: 'vote not visible' } };
    if (id === 'Offline') throw new Error('network failed');
    if (id === 'Malformed tally') return { data: { totalVotes: null, quorumTarget: 40 }, error: null };
    return {
      data: { totalVotes: id === 'Reported' ? 0 : 68, quorumTarget: 40, options: [{ label: 'Per-option result', votes: 999 }] },
      error: null,
    };
  });

  view = await render(h(StrictMode, null, h(LiveCampaignsScreen)));
  await settle();
  const { container } = view;
  const card = (title: string) => [...container.querySelectorAll('[role="heading"]')]
    .find((element) => element.textContent === title)?.parentElement?.textContent;
  const reads = () => backend.calls.filter(({ name }) => name === 'get_ballot_tally').map(({ args }) => args);
  expect.soft(card('Reported')).toContain(needed);
  expect(card('Reported')).toContain(language === 'es' ? 'Abierta' : 'Open');
  if (language === 'es') {
    expect(card('Closed')).toContain('Cerrada');
    expect(card('Closed')).not.toContain('Cerrado');
  }
  expect(card('Next page')).toBeUndefined();
  const firstReads = ['Reported', 'Refused', 'Malformed tally', 'Offline'].map((id) => ({ p_ballot_id: id }));
  expect.soft(reads()).toEqual(firstReads);
  for (const title of ['Refused', 'Malformed tally', 'Offline', 'Inactive', 'Unknown activity', 'Expired', 'Invalid date', 'Organization', 'Draft', 'Closed']) {
    expect.soft(card(title)).toContain(fallback);
  }
  expect(card('Pulse')).not.toContain(fallback);
  expect(card('No target')).not.toContain(fallback);

  await press(getExposed(container, language === 'es' ? 'Mostrar más campañas' : 'Show more campaigns'));
  await settle();
  expect.soft(card('Next page')).toContain(reached);
  expect.soft(reads()).toEqual([...firstReads, { p_ballot_id: 'Next page' }]);
  expect(container.textContent).not.toMatch(/Per-option result|999/u);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(Alert.alert).not.toHaveBeenCalled();
});

it('drops pending turnout when the vote leaves the Campaigns filter', async () => {
  let resolveTally!: (reply: TallyReply) => void;
  backend.tally.mockReturnValueOnce(new Promise<TallyReply>((resolve) => { resolveTally = resolve; }));
  backend.rows = [openBallot('Pending'), openBallot('Draft', { state: 'draft' })];
  const screen = await open();
  expect(backend.tally).toHaveBeenCalledExactlyOnceWith('Pending');
  await press(getExposed(screen.container, 'Drafts 1'));
  await settle();
  await act(async () => { resolveTally({ data: { totalVotes: 68, quorumTarget: 40 }, error: null }); });
  expect(exposedNames(screen.container)).not.toContain('Pending');
  expect(text(screen)).not.toContain('Quorum reached');
  expect(backend.tally).toHaveBeenCalledTimes(1);
});

it('keeps the target if the vote expires before turnout arrives', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const expiry = Date.now() + 60_000;
    backend.rows = [openBallot('Closing', { closesAt: new Date(expiry).toISOString() })];
    let resolveTally!: (reply: TallyReply) => void;
    backend.tally.mockReturnValueOnce(new Promise<TallyReply>((resolve) => { resolveTally = resolve; }));
    const screen = await open();
    expect(backend.tally).toHaveBeenCalledExactlyOnceWith('Closing');
    vi.setSystemTime(expiry);
    await act(async () => { resolveTally({ data: { totalVotes: 68, quorumTarget: 40 }, error: null }); });
    expect(text(screen)).toContain('Quorum 40');
    expect(text(screen)).not.toContain('Quorum reached');
  } finally {
    vi.useRealTimers();
  }
});


it.each<'en' | 'es'>(['en', 'es'])('sets and saves the draft close on the group clock in %s', async (language) => {
  vi.stubEnv('TZ', 'America/Los_Angeles');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-25T05:32:00Z'));
  // Record 15653: on an iPhone es-US wrote "dom, nov 1".
  writeSpanishDatesAsAnIphone();
  try {
    backend.language = language;
    const t = nativeUiText(language);
    const screen = await open();
    await press(getExposed(screen.container, t('Write a draft')));
    const earlierDay = getExposed(screen.container, new RegExp(`^${t('Earlier day')}: `, 'u'));
    expect(earlierDay.getAttribute('aria-label')).toMatch(/1:45.*EST/u);
    expect(earlierDay.getAttribute('aria-label')).toContain(language === 'es' ? 'dom, 1 nov ' : 'Sun, Nov 1 ');
    expect(text(screen)).toContain('EST');

    await press(earlierDay);
    const closeLater = getExposed(screen.container, new RegExp(`^${t('Close later')}: `, 'u'));
    expect(closeLater.getAttribute('aria-label')).toMatch(/1:45.*EDT/u);
    await press(closeLater);
    expect(text(screen)).toMatch(/2:00[^\d]*EDT/u);

    await type(getExposed(screen.container, t('Title in English')), 'Shift meeting');
    await type(getExposed(screen.container, t('Required quorum')), '25');
    await type(getExposed(screen.container, t('Choice {number}', { number: 1 })), 'Yes');
    await type(getExposed(screen.container, t('Choice {number}', { number: 2 })), 'No');
    await press(getExposed(screen.container, t('Save draft')));
    await settle();
    expect(saves()[0]?.args).toMatchObject({ p_closes_at: '2026-10-31T06:00:00.000Z' });
  } finally {
    vi.mocked(Intl.DateTimeFormat).mockRestore();
    vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
    vi.mocked(Date.prototype.toLocaleString).mockRestore();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

describe.each(['ios', 'android'] as const)('a campaign chair runs a vote and a pulse survey on %s', (os) => {
  it('drafts, publishes and closes a vote', async () => {
    setPlatform(os);
    const screen = await open();
    expect(text(screen)).not.toContain('on the website');
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No'], 2);

    expect(saves().map((call) => call.args)).toEqual([expect.objectContaining({
      p_kind: 'ballot', p_campaign_id: null, p_scope: 'chapter', p_title_en: 'Ratify the tentative agreement', p_title_es: '',
      p_quorum_target: 25, p_body_en: '', p_body_es: '', p_options: { maxSelections: 2, options: [{ labelEn: 'Yes', labelEs: '' }, { labelEn: 'No', labelEs: '' }] },
    })]);
    expect(text(screen)).toContain('Draft saved. Publish it from the list when it is ready.');
    expect(backend.rows[0]?.state).toBe('draft');

    await press(getExposed(screen.container, 'Publish Ratify the tentative agreement'));
    await settle();
    expect(backend.rows[0]?.state).toBe('open');
    await press(getExposed(screen.container, 'Close Ratify the tentative agreement'));
    await settle();
    expect(backend.rows[0]?.state).toBe('closed');
  });

  it('drafts, publishes and closes a pulse survey with three choices and no quorum', async () => {
    setPlatform(os);
    const screen = await open();
    await writeDraft(screen, 'Pulse survey', 'How safe do you feel on the night shift?', ['Safe', 'Unsure', 'Unsafe']);
    expect(saves()[0]?.args).toMatchObject({ p_kind: 'pulse', p_quorum_target: null, p_options: [{ labelEn: 'Safe', labelEs: '' }, { labelEn: 'Unsure', labelEs: '' }, { labelEn: 'Unsafe', labelEs: '' }] });
    await press(getExposed(screen.container, 'Publish How safe do you feel on the night shift?'));
    await settle();
    await press(getExposed(screen.container, 'Close How safe do you feel on the night shift?'));
    await settle();
    expect(backend.rows.map((row) => [row.kind, row.state])).toEqual([['pulse', 'closed']]);
  });

  it('names a missing choice label and sends nothing', async () => {
    setPlatform(os);
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes']);
    expect(text(screen)).toContain('Give every choice a label, with 2 to 100 choices.');
    expect(saves()).toHaveLength(0);
  });
});

// #15904: a new ballot started with a quorum of 1 that nobody chose, so a
// President who did not notice published a vote one person could carry.
describe.each<'ios' | 'android'>(['ios', 'android'])('the quorum of a new vote on %s', (os) => {
  const words = {
    en: { label: 'Required quorum', none: 'If your bylaws set none, enter 1.', refusal: 'Enter a quorum between 1 and 1,000,000, then save again.', noQuorum: 'This vote has no quorum, so it cannot be published. Edit the draft on the website to add one.' },
    es: { label: 'Quórum requerido', none: 'Si tus estatutos no fijan ninguno, escribe 1.', refusal: 'Indica un quórum de entre 1 y 1,000,000 y vuelve a guardar.', noQuorum: 'Esta votación no tiene quórum, así que no se puede publicar. Edita el borrador en el sitio web para añadirlo.' },
  };
  const refusals = (screen: Rendered, refusal: string) => Array.from(screen.container.querySelectorAll('span')).filter((node) => node.textContent === refusal);

  it.each<'en' | 'es'>(['en', 'es'])('asks for it, says so beside the field when it is missing and keeps what was typed (%s)', async (language) => {
    setPlatform(os);
    backend.language = language;
    const t = nativeUiText(language);
    const { label, none, refusal } = words[language];
    const screen = await open();
    const field = (name: string) => getExposed(screen.container, name) as HTMLInputElement;
    resetKeyboardReveal();
    await press(field(t('Write a draft')));
    expect(field(label).value).toBe('');
    expect(field(label).getAttribute('aria-description')).toContain(none);
    expect(text(screen)).toContain(none);
    await type(field(t('Title in English')), 'Contract vote');
    await type(field(t('Details (optional)')), 'Vote by Friday.');
    await type(field(t('Choice {number}', { number: 1 })), 'Yes');
    await type(field(t('Choice {number}', { number: 2 })), 'No');

    await press(field(t('Save draft')));
    await settle();
    expect(saves()).toHaveLength(0);
    // Once, directly under the field, spoken once, and the person is taken there.
    expect(refusals(screen, refusal)).toHaveLength(1);
    expect(field(label).nextElementSibling?.textContent).toBe(refusal);
    expect(field(label).getAttribute('aria-description')).toContain(refusal);
    expect(queued.messages.filter((message) => message === refusal)).toHaveLength(1);
    // The label comes into view with the field, not the field alone.
    expect(keyboardReveal.bringIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field(label));
    expect([t('Title in English'), t('Details (optional)'), t('Choice {number}', { number: 1 }), t('Choice {number}', { number: 2 })].map((name) => field(name).value))
      .toEqual(['Contract vote', 'Vote by Friday.', 'Yes', 'No']);

    // A second press with nothing entered is heard again.
    await press(field(t('Save draft')));
    await settle();
    expect(queued.messages.filter((message) => message === refusal)).toHaveLength(2);
    // A number the server would refuse stays in the field to be corrected.
    await type(field(label), '1,5');
    expect(refusals(screen, refusal)).toHaveLength(0);
    await press(field(t('Save draft')));
    await settle();
    expect(saves()).toHaveLength(0);
    expect(field(label).value).toBe('1,5');

    await type(field(label), '40');
    await press(field(t('Save draft')));
    await settle();
    expect(saves().map((call) => call.args)).toEqual([expect.objectContaining({ p_kind: 'ballot', p_title_en: 'Contract vote', p_quorum_target: 40 })]);
    expect(text(screen)).toContain(`${t('Quorum')} 40`);
  });

  it('keeps the number typed when the save fails', async () => {
    setPlatform(os);
    backend.refuse = { code: '22023', message: 'campaign is unavailable' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    expect(text(screen)).toContain('The draft could not be saved. Try again.');
    expect(getExposed(screen.container, 'Required quorum')).toHaveProperty('value', '25');
  });

  it('drops the refusal when the campaign becomes a pulse survey, which has no quorum', async () => {
    setPlatform(os);
    const screen = await open();
    await press(getExposed(screen.container, 'Write a draft'));
    await type(getExposed(screen.container, 'Title in English'), 'Break room survey');
    await type(getExposed(screen.container, 'Choice 1'), 'Better');
    await type(getExposed(screen.container, 'Choice 2'), 'Same');
    await press(getExposed(screen.container, 'Save draft'));
    await settle();
    expect(refusals(screen, words.en.refusal)).toHaveLength(1);
    await press(getExposed(screen.container, 'Pulse survey'));
    expect(text(screen)).not.toContain(words.en.refusal);
    expect(exposedNames(screen.container)).not.toContain('Required quorum');
    await press(getExposed(screen.container, 'Save draft'));
    await settle();
    expect(saves()[0]?.args).toMatchObject({ p_kind: 'pulse', p_quorum_target: null });
  });

  it.each<'en' | 'es'>(['en', 'es'])('says at an earlier draft without one why it cannot be published (%s)', async (language) => {
    setPlatform(os);
    backend.language = language;
    const closesAt = new Date(Date.now() + 86_400_000).toISOString();
    backend.rows = [
      { id: 'none', kind: 'ballot', state: 'draft', scope: 'chapter', titleEn: 'Old vote', titleEs: '', bodyEn: '', closesAt, quorumTarget: null, options: [{}, {}] },
      { id: 'pulse', kind: 'pulse', state: 'draft', scope: 'chapter', titleEn: 'Old pulse', titleEs: '', bodyEn: '', closesAt, quorumTarget: null, options: [{}, {}] },
    ];
    const screen = await open();
    expect(text(screen).split(words[language].noQuorum)).toHaveLength(2);
    expect(exposedNames(screen.container)).not.toContain(spokenCampaignAction(language, 'Publish', 'Old vote'));
    expect(exposedNames(screen.container)).toContain(spokenCampaignAction(language, 'Archive draft', 'Old vote'));
    expect(exposedNames(screen.container)).toContain(spokenCampaignAction(language, 'Publish', 'Old pulse'));
  });
});

// Record 15068: a draft save waits for its answer with no read deadline, as on
// the website. One slower than the deadline saves once and is never locked as
// unconfirmed, so Save again cannot make a second draft.
describe.each<'ios' | 'android'>(['ios', 'android'])('a slow draft save on %s', (os) => {
  const unconfirmed = 'We could not confirm this draft was saved.';
  it('saves it once and says it was saved, with no unconfirmed lock', async () => {
    setPlatform(os);
    let release!: () => void;
    backend.holdSave = new Promise<void>((resolve) => { release = resolve; });
    const screen = await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000); });
      expect(text(screen)).not.toContain(unconfirmed);
      backend.holdSave = null;
      release();
      await settle();
    } finally {
      vi.useRealTimers();
    }
    await settle();
    expect(saves()).toHaveLength(1);
    expect(backend.rows).toHaveLength(1);
    expect(text(screen)).toContain('Draft saved. Publish it from the list when it is ready.');
    expect(text(screen)).not.toContain(unconfirmed);
  });
});

// The save rules parts 1 and 2 ended with: a save with no answer keeps the
// draft locked and unconfirmed. Record 16114: the card reads the registry again
// by itself; this person's own draft with every field as sent is the one saved.
describe.each<'ios' | 'android'>(['ios', 'android'])('a draft whose save was not confirmed, on %s', (os) => {
  const unconfirmed = 'We could not confirm this draft was saved.';
  const field = (screen: Rendered, label: string) => getExposed(screen.container, label) as HTMLInputElement;
  const registryReads = () => backend.calls.filter((call) => call.name === 'get_staff_vote_campaigns').length;

  const network = { code: '', message: 'TypeError: Network request failed' };

  it('finds the draft in the registry, names it, closes the form and offers no second save', async () => {
    setPlatform(os);
    backend.loseNextReply = true;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
    expect(text(screen)).toContain('Your draft was saved: Ratify the tentative agreement. Publish it from the list when it is ready.');
    // The title the person typed is drawn, never said by itself.
    expect(queued.messages).toContain('Draft saved. Publish it from the list when it is ready.');
    expect(queued.messages.filter((message) => message.includes('Ratify'))).toEqual([]);
    expect(text(screen)).not.toContain(unconfirmed);
    expect(exposedNames(screen.container)).not.toContain('Save again');
    expect(exposedNames(screen.container)).toContain('Write a draft');
    expect(exposedNames(screen.container)).toContain('Publish Ratify the tentative agreement');
    expect(saves()).toHaveLength(1);
    expect(backend.rows).toHaveLength(1);
  });

  it('sends nothing again while the registry cannot be read, and keeps what was typed', async () => {
    setPlatform(os);
    backend.refuse = network;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    expect(text(screen)).toContain('We read the campaign list again and it is not there.');
    backend.failRead = true;
    await press(getExposed(screen.container, 'Save again'));
    await settle();
    expect(saves()).toHaveLength(1);
    expect(text(screen)).toContain('the campaign list could not be read.');
    expect(field(screen, 'Title in English').value).toBe('Contract vote');
  });

  it('never takes a draft that was on the list before for the new one', async () => {
    setPlatform(os);
    const screen = await open();
    await writeDraft(screen, 'Pulse survey', 'Break room survey', ['Better', 'Same']);
    expect(backend.rows).toHaveLength(1);
    backend.refuse = network;
    await writeDraft(screen, 'Pulse survey', 'Break room survey', ['Better', 'Same']);
    // The same words and the same closing time as the draft already saved.
    backend.rows[0]!.closesAt = String(saves()[1]!.args.p_closes_at);
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(exposedNames(screen.container)).toContain('Save again');
  });

  it('keeps the draft open and locked, and Check finds it once it has arrived', async () => {
    setPlatform(os);
    backend.refuse = network;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
    expect(text(screen)).toContain(unconfirmed);
    expect(backend.rows).toHaveLength(0);
    expect(field(screen, 'Title in English').disabled).toBe(true);
    await type(field(screen, 'Title in English'), 'Edited title');
    await press(getExposed(screen.container, 'Pulse survey'));
    expect(field(screen, 'Title in English').value).toBe('Ratify the tentative agreement');
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Check the campaign list', 'Save again', 'Cancel']));
    // One look, and the page's own list is read again with it.
    const before = registryReads();
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    expect(registryReads()).toBe(before + 2);
    expect(text(screen)).toContain(unconfirmed);
    // The first save lands late.
    backend.refuse = null;
    rpc('save_vote_campaign_draft', saves()[0]!.args);
    const sent = saves().length;
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    expect(saves()).toHaveLength(sent);
    expect(text(screen)).toContain('Your draft was saved: Ratify the tentative agreement.');
    expect(queued.messages.filter((message) => message.includes('Ratify'))).toEqual([]);
    expect(exposedNames(screen.container)).not.toContain('Save again');
  });

  it('saves again only when asked, with the same content, and closes once that save succeeds', async () => {
    setPlatform(os);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    const screen = await open();
    await writeDraft(screen, 'Pulse survey', 'Break room survey', ['Better', 'Same']);
    expect(text(screen)).toContain(unconfirmed);
    expect(backend.rows).toHaveLength(0);
    backend.refuse = null;
    await press(getExposed(screen.container, 'Save again'));
    await settle();
    const [first, again] = saves().map((call) => call.args);
    expect(again).toEqual(first);
    expect(backend.rows).toHaveLength(1);
    expect(text(screen)).toContain('Draft saved. Publish it from the list when it is ready.');
    expect(exposedNames(screen.container)).not.toContain('Save again');
  });

  it('stays unconfirmed when saving again gets no answer either', async () => {
    setPlatform(os);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    await press(getExposed(screen.container, 'Save again'));
    await settle();
    expect(text(screen)).toContain(unconfirmed);
    expect(field(screen, 'Title in English').value).toBe('Contract vote');
  });

  it('cancels an unconfirmed draft, and the next draft starts unlocked', async () => {
    setPlatform(os);
    backend.refuse = network;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    await press(getExposed(screen.container, 'Cancel'));
    await press(getExposed(screen.container, 'Write a draft'));
    expect(field(screen, 'Title in English').disabled).toBe(false);
    expect(field(screen, 'Title in English').value).toBe('');
    expect(text(screen)).not.toContain(unconfirmed);
  });

  // R-9224 R1: a refreshed registry that withdraws the draft's audience no
  // longer removes the open, unconfirmed draft.
  it('keeps an unconfirmed draft through Check when authority is withdrawn, then lets it be saved again when authority returns', async () => {
    setPlatform(os);
    backend.refuse = network;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
    expect(text(screen)).toContain(unconfirmed);
    backend.refuse = null;
    const permission = 'Your permission to write campaigns for this audience changed, so this draft cannot be saved here.';
    backend.canManageChapter = false;
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    // Still mounted, read only, with its uncertainty line, Check and Cancel.
    expect(field(screen, 'Title in English').value).toBe('Ratify the tentative agreement');
    expect(field(screen, 'Title in English').disabled).toBe(true);
    // Drafts this person may no longer see prove nothing, so it is not called missing.
    expect(text(screen)).toContain('We could not confirm this draft was saved, and the campaign list could not be read.');
    expect(text(screen)).toContain(permission);
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Check the campaign list', 'Cancel']));
    expect(exposedNames(screen.container)).not.toContain('Save again');
    // Authority comes back: Save again returns, with the same text.
    backend.canManageChapter = true;
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    expect(text(screen)).not.toContain(permission);
    expect(exposedNames(screen.container)).toContain('Save again');
    expect(field(screen, 'Title in English').value).toBe('Ratify the tentative agreement');
    await press(getExposed(screen.container, 'Save again'));
    await settle();
    expect(saves()).toHaveLength(2);
    expect(saves()[1]?.args).toEqual(saves()[0]?.args);
  });

  it('cancels a draft whose authority was withdrawn, and then offers no new draft', async () => {
    setPlatform(os);
    backend.refuse = network;
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    backend.canManageChapter = false;
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    await press(getExposed(screen.container, 'Cancel'));
    await settle();
    expect(exposedNames(screen.container)).not.toContain('Write a draft');
    expect(text(screen)).not.toContain(unconfirmed);
  });

  it('keeps the draft editable after a refusal the server answered', async () => {
    setPlatform(os);
    backend.refuse = { code: '42501', message: 'campaign scope unavailable' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    expect(text(screen)).toContain('This account cannot write a campaign for that audience.');
    expect(field(screen, 'Title in English').disabled).toBe(false);
    expect(exposedNames(screen.container)).not.toContain('Save again');
  });
});

describe('who may write a draft', () => {
  it('offers no draft form when the registry allows no scope', async () => {
    backend.canManageChapter = false;
    const screen = await open();
    expect(exposedNames(screen.container)).not.toContain('Write a draft');
  });

  it('offers a choice of audience when both scopes are allowed, and sends the one chosen', async () => {
    backend.canManageUnion = true;
    const screen = await open();
    await press(getExposed(screen.container, 'Write a draft'));
    await press(getExposed(screen.container, 'Whole union'));
    await type(getExposed(screen.container, 'Title in English'), 'Union-wide strike vote');
    await type(getExposed(screen.container, 'Required quorum'), '25');
    await type(getExposed(screen.container, 'Choice 1'), 'Yes');
    await type(getExposed(screen.container, 'Choice 2'), 'No');
    await press(getExposed(screen.container, 'Save draft'));
    await settle();
    expect(saves()[0]?.args.p_scope).toBe('union');
  });

  it.each<[boolean, boolean]>([[false, false], [true, false], [false, true]])('gates union-only draft actions when removal votes are enabled %s and their read fails %s', async (enabled, failRead) => {
    backend.canManageChapter = false;
    backend.canManageUnion = true;
    backend.removalBallots = ['removal'];
    backend.removalEnabled = enabled;
    if (failRead) backend.removalReadFailure = { code: '', message: 'Vote details unavailable' };
    const standard: Row = {
      id: 'standard', kind: 'ballot', state: 'draft', scope: 'union', titleEn: 'Standard vote', titleEs: '', bodyEn: '',
      closesAt: new Date(Date.now() + 86_400_000).toISOString(), publishedAt: null, quorumTarget: 30, options: [{}, {}],
    };
    backend.rows = [
      standard,
      { ...standard, id: 'removal', titleEn: 'Officer removal' },
      { ...standard, id: 'incomplete', titleEn: 'Incomplete pulse', kind: 'pulse', options: [] },
      { ...standard, id: 'open', titleEn: 'Open vote', state: 'open' },
    ];

    const screen = await open();
    const controls = exposedNames(screen.container);
    expect(controls).toContain('Write a draft');
    expect(controls).toContain('Archive draft Incomplete pulse');
    expect(controls).toContain('Close Open vote');
    expect(controls).not.toContain('Publish Incomplete pulse');
    expect(controls).not.toContain('Archive draft Officer removal');
    expect(controls.includes('Publish Officer removal')).toBe(enabled && !failRead);
    expect(controls.includes('Publish Standard vote')).toBe(!failRead);
    expect(controls.includes('Archive draft Standard vote')).toBe(!failRead);
    await press(getExposed(screen.container, 'Write a draft'));
    expect(exposedNames(screen.container)).not.toContain('My campaign');
    expect(text(screen)).toContain('For all eligible union workers.');
  });

  it.each<{
    scenario: string;
    code: string | null;
    message: string;
    language: 'en' | 'es';
    showActions: boolean;
  }>([
    { scenario: 'platform refusal in English', code: '42501', message: 'platform organization is private', language: 'en', showActions: true },
    { scenario: 'platform refusal in Spanish', code: '42501', message: 'platform organization is private', language: 'es', showActions: true },
    { scenario: 'another permission refusal', code: '42501', message: 'officer access required', language: 'en', showActions: false },
    { scenario: 'the platform message with another code', code: 'XX000', message: 'platform organization is private', language: 'en', showActions: false },
    { scenario: 'read timeout', code: null, message: '', language: 'es', showActions: false },
  ])('shows the right actions after a vote details $scenario', async ({ code, message, language, showActions }) => {
    backend.canManageChapter = false;
    backend.canManageUnion = true;
    backend.language = language;
    backend.removalReadFailure = code === null ? 'timeout' : { code, message };
    backend.rows = [{
      id: 'standard', kind: 'ballot', state: 'draft', scope: 'union', titleEn: 'Standard vote', titleEs: 'Votación estándar', bodyEn: '',
      closesAt: new Date(Date.now() + 86_400_000).toISOString(), publishedAt: null, quorumTarget: 30, options: [{}, {}],
    }];

    if (code === null) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const screen = await open();
      if (code === null) await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      const controls = exposedNames(screen.container);
      const refresh = language === 'es'
        ? 'No se pudieron verificar las acciones de la votación. Actualiza para volver a intentarlo.'
        : 'Vote actions could not be verified. Refresh to try again.';
      const title = language === 'es' ? 'Votación estándar' : 'Standard vote';
      expect(controls.includes(spokenCampaignAction(language, 'Publish', title))).toBe(showActions);
      expect(controls.includes(spokenCampaignAction(language, 'Archive draft', title))).toBe(showActions);
      expect(text(screen).includes(refresh)).toBe(!showActions);
    } finally {
      if (code === null) vi.useRealTimers();
    }
  });

  it('says plainly when the server refuses the audience', async () => {
    backend.refuse = { code: '42501', message: 'campaign scope unavailable' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    expect(text(screen)).toContain('This account cannot write a campaign for that audience.');
    expect(backend.rows).toHaveLength(0);
  });

  it.each<'en' | 'es'>(['en', 'es'])('uses the reader’s campaign title in the list, actions and confirmation in %s', async (language) => {
    backend.language = language;
    const vote: Row = {
      id: 'voting', kind: 'ballot', state: 'draft', scope: 'chapter', titleEn: 'Shift vote', titleEs: 'Votación del turno', bodyEn: '',
      closesAt: new Date(Date.now() + 86_400_000).toISOString(), quorumTarget: 30, options: [{}, {}],
    };
    backend.rows = [vote, { ...vote, id: 'meeting', titleEn: 'Meeting vote', titleEs: '' }];
    let confirmation: unknown;
    vi.mocked(Alert.alert).mockImplementationOnce((...args: unknown[]) => { confirmation = args[1]; });
    const screen = await open();

    const title = language === 'es' ? vote.titleEs : vote.titleEn;
    expect(text(screen)).toContain(title);
    expect(text(screen)).toContain('Meeting vote');
    if (language === 'es') {
      expect(text(screen)).toContain('Trabajadores de tu campaña');
      expect(text(screen)).toContain('2 opciones');
    }
    expect(exposedNames(screen.container)).toContain(spokenCampaignAction(language, 'Archive draft', title));
    await press(getExposed(screen.container, spokenCampaignAction(language, 'Publish', title)));
    expect(confirmation).toContain(`${title}\n\n`);
    if (language === 'es') expect(confirmation).toContain('Publicar abre las respuestas y bloquea el texto y las opciones.');
  });

  it('reads in Spanish', async () => {
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    expect(screen.container.querySelector('[role="heading"]')?.textContent).toBe(t('Campaigns'));
    // R-9224 A2: the screen's own lines are translated too.
    expect(text(screen)).toContain(t('Write a vote or pulse, choose who can answer, and publish it. The vote ends at the closing time, or earlier if you close it.'));
    expect(t('A draft you write appears here, ready to publish.')).not.toBe('A draft you write appears here, ready to publish.');
    expect(t('Write a draft')).not.toBe('Write a draft');
    await press(getExposed(screen.container, t('Write a draft')));
    getExposed(screen.container, t('Title in English'));
    getExposed(screen.container, t('Save draft'));
  });
});

// #9533 (B-43), the phone twin of the website's pull request #9786: the
// organization's ballots and pulses are left out of a chapter steward's
// registry (private.can_manage_vote_scope refuses that scope), so Open read 0
// while members saw six open ballots. The screen now says where they are run
// and where members find them, only when the registry answered
// canManageUnion: false.
describe('where organization-wide votes are run', () => {
  const elsewhere = 'Votes and pulses for the whole organization are run by an organization-wide Admin or Campaign chair, so they are not listed here. Workers find the votes under Voting.';
  const elsewhereEs = 'Las votaciones y las encuestas rápidas de toda la organización las organiza quien tenga el rol de Administrador/a o presidencia de campaña en toda la organización. Por eso no aparecen aquí. Los trabajadores encuentran las votaciones en Votaciones.';
  const steward = () => { backend.canManageChapter = false; backend.canManageUnion = false; };

  it.each<'ios' | 'android'>(['ios', 'android'])('tells a campaign committee member on %s, with no draft form', async (os) => {
    setPlatform(os);
    steward();
    const screen = await open();
    expect(text(screen)).toContain(elsewhere);
    expect(exposedNames(screen.container)).not.toContain('Write a draft');
  });

  it('tells a campaign chair who manages only the campaign, beside the draft form', async () => {
    const screen = await open();
    expect(text(screen)).toContain(elsewhere);
    expect(exposedNames(screen.container)).toContain('Write a draft');
  });

  it('reads in Spanish, with the phone\'s own name for the voting screen', async () => {
    steward();
    backend.language = 'es';
    const screen = await open();
    const t = nativeUiText('es');
    expect(t(elsewhere)).toBe(elsewhereEs);
    expect(elsewhereEs).toContain(t('Voting'));
    expect(text(screen)).toContain(elsewhereEs);
    expect(text(screen)).not.toContain(elsewhere);
  });

  it('says nothing to an account that manages the whole organization', async () => {
    backend.canManageUnion = true;
    const screen = await open();
    expect(text(screen)).not.toContain(elsewhere);
  });

  it('says nothing when the answer does not carry the field', async () => {
    backend.canManageChapter = false;
    backend.canManageUnion = undefined;
    const screen = await open();
    expect(text(screen)).toContain('No campaigns yet');
    expect(text(screen)).not.toContain(elsewhere);
  });

  it('says nothing while the registry is loading', async () => {
    steward();
    let release = () => {};
    backend.holdRead = new Promise<void>((resolve) => { release = resolve; });
    const screen = await open();
    expect(text(screen)).toContain('Loading campaigns');
    expect(text(screen)).not.toContain(elsewhere);
    backend.holdRead = null;
    release();
    await settle();
    expect(text(screen)).toContain(elsewhere);
  });

  it('says nothing when the registry read fails', async () => {
    steward();
    backend.failRead = true;
    const screen = await open();
    expect(text(screen)).toContain('Campaigns unavailable');
    expect(text(screen)).not.toContain(elsewhere);
  });

  it('keeps only an explicit false in the page the screen reads', () => {
    const page = (extra: Record<string, unknown>) => normalizeCampaignRegistryPage({ campaigns: [], counts: {}, nextCursor: null, ...extra });
    expect(page({ canManageUnion: false })).toMatchObject({ canManageUnion: false, organizationVotesElsewhere: true });
    expect(page({ canManageUnion: true })).toMatchObject({ canManageUnion: true, organizationVotesElsewhere: false });
    expect(page({})).toMatchObject({ canManageUnion: false, organizationVotesElsewhere: false });
    expect(page({ canManageUnion: null })).toMatchObject({ canManageUnion: false, organizationVotesElsewhere: false });
    expect(page({ canManageUnion: 'false' })).toMatchObject({ canManageUnion: false, organizationVotesElsewhere: false });
  });
});

describe('the draft form on its own', () => {
  it('saves a pulse draft and tells its screen', async () => {
    const onSaved = vi.fn();
    view = await render(h(CampaignDraftCard, { canManageChapter: true, canManageUnion: false, onSaved }));
    await settle();
    await writeDraft(view, 'Pulse survey', 'Break room survey', ['Better', 'Same']);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(saves()).toHaveLength(1);
  });
});

describe('refused native campaign changes', () => {
  it.each<{ language: 'en' | 'es'; action: keyof typeof spanishActionNames; state: Row['state']; code: string; reply: string; message: string }>([
    { language: 'en', action: 'Publish', state: 'draft', code: '42501', reply: 'staff role required', message: 'Your role does not allow this campaign change.' },
    { language: 'es', action: 'Close', state: 'open', code: '22023', reply: 'campaign not found', message: 'La campaña ya no está disponible para esta acción.' },
    { language: 'es', action: 'Archive draft', state: 'draft', code: '', reply: 'TypeError: Network request failed', message: 'No pudimos confirmar el cambio. Actualiza la lista de campañas antes de volver a intentarlo.' },
  ])('explains $action in $language beside the pressed row', async ({ language, action, state, code, reply, message }) => {
    backend.language = language;
    backend.rows = [
      { id: 'target', kind: 'ballot', state, scope: 'chapter', titleEn: 'Shift vote', titleEs: '', bodyEn: '', closesAt: new Date(Date.now() + 60_000).toISOString(), quorumTarget: 1, options: [{}, {}] },
      { id: 'other', kind: 'ballot', state, scope: 'chapter', titleEn: 'Other vote', titleEs: '', bodyEn: '', closesAt: new Date(Date.now() + 60_000).toISOString(), quorumTarget: 1, options: [{}, {}] },
    ];
    backend.refuse = { code, message: reply };
    const screen = await open();
    const control = getExposed(screen.container, spokenCampaignAction(language, action, 'Shift vote'));
    await press(control);
    await settle();
    const alert = Array.from(screen.container.querySelectorAll('[role="alert"]')).find((node) => node.textContent === message);
    expect(alert).toBeDefined();
    // Archive draft states a reason while another change saves, so the row
    // renders its control again; look it up after the press.
    expect(alert?.parentElement?.contains(getExposed(screen.container, spokenCampaignAction(language, action, 'Shift vote')))).toBe(true);
    expect(alert?.parentElement?.contains(getExposed(screen.container, spokenCampaignAction(language, action, 'Other vote')))).toBe(false);
    expect(text(screen)).not.toContain(reply);
  });

  // #12411: archiving the only draft empties the list, and
  // the archive must still be reachable; a restore keeps its confirmation.
  it('keeps Archived drafts reachable after the last draft is archived, and restores it with a confirmation', async () => {
    backend.rows = [
      { id: 'only', kind: 'pulse', state: 'draft', scope: 'chapter', titleEn: 'Only pulse', titleEs: '', bodyEn: '', closesAt: null, quorumTarget: null, options: [{}, {}] },
    ];
    const screen = await open();
    await press(getExposed(screen.container, 'Archive draft Only pulse'));
    await settle();
    expect(exposedNames(screen.container)).not.toContain('Archive draft Only pulse');
    await press(getExposed(screen.container, 'Show archived drafts'));
    await settle();
    await press(getExposed(screen.container, 'Restore draft Only pulse'));
    await settle();
    expect(backend.calls.filter((call) => call.name === 'restore_vote_campaign_draft')).toHaveLength(1);
    expect(text(screen)).toContain('Draft restored. It is back in the list as a draft.');
    expect(exposedNames(screen.container)).toContain('Archive draft Only pulse');
  });

  // Ledger 1162: an open archive list reads again after a draft is archived,
  // and the card starts fresh when another person signs in on the phone.
  it('reads an open archive list again after archiving, and resets it for another person', async () => {
    backend.rows = [
      { id: 'later', kind: 'pulse', state: 'draft', scope: 'chapter', titleEn: 'Later pulse', titleEs: '', bodyEn: '', closesAt: null, quorumTarget: null, options: [{}, {}] },
    ];
    const screen = await open();
    await press(getExposed(screen.container, 'Show archived drafts'));
    await settle();
    expect(text(screen)).toContain('No archived drafts.');
    await press(getExposed(screen.container, 'Archive draft Later pulse'));
    await settle();
    expect(backend.calls.filter((call) => call.name === 'list_archived_vote_campaign_drafts')).toHaveLength(2);
    expect(exposedNames(screen.container)).toContain('Restore draft Later pulse');
    backend.person = 'treasurer-fixture';
    await screen.rerender(h(LiveCampaignsScreen));
    await settle();
    expect(exposedNames(screen.container)).toContain('Show archived drafts');
    expect(exposedNames(screen.container)).not.toContain('Restore draft Later pulse');
  });

  it.each<'en' | 'es'>(['en', 'es'])('shows a campaign error above the list when the deleted card is gone (%s)', async (language) => {
    backend.language = language;
    backend.rows = [
      { id: 'target', kind: 'ballot', state: 'draft', scope: 'chapter', titleEn: 'Shift vote', titleEs: '', bodyEn: '', closesAt: null, quorumTarget: null, options: [{}, {}] },
      { id: 'other', kind: 'ballot', state: 'draft', scope: 'chapter', titleEn: 'Other vote', titleEs: '', bodyEn: '', closesAt: null, quorumTarget: null, options: [{}, {}] },
    ];
    const screen = await open();
    backend.writerIsCurrent.mockRejectedValueOnce(new Error('session check failed after delete'));
    const remove = spokenCampaignAction(language, 'Archive draft', 'Shift vote');
    await press(getExposed(screen.container, remove));
    await settle();
    expect(exposedNames(screen.container)).not.toContain(remove);
    expect(backend.calls.filter((call) => call.name === 'delete_vote_campaign_draft')).toHaveLength(1);
    const message = nativeUiText(language)('We could not confirm the change. Refresh the campaign list before trying again.');
    const alert = Array.from(screen.container.querySelectorAll('[role="alert"]')).find((node) => node.textContent === message);
    expect(alert).toBeDefined();
    expect(alert?.compareDocumentPosition(getExposed(screen.container, spokenCampaignAction(language, 'Archive draft', 'Other vote')))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

// Ledger 527: both platform screens use the real registry service and its RPC error.
describe.each<'ios' | 'android'>(['ios', 'android'])('expired campaign drafts on %s', (os) => {
  const now = Date.parse('2030-01-01T12:00:00Z');
  const reason = {
    en: 'This draft has expired. Archive it and write a new one.',
    es: 'Este borrador venció. Archívalo y escribe uno nuevo.',
  };
  const titles = { en: 'Shift vote', es: 'Votación del turno' };
  function draftRow(kind: Row['kind'], closesAt: number | null): Row {
    return { id: 'expired-draft', kind, state: 'draft', scope: 'chapter', titleEn: titles.en, titleEs: titles.es, bodyEn: '', closesAt: closesAt === null ? null : new Date(closesAt).toISOString(), quorumTarget: kind === 'ballot' ? 1 : null, options: [{}, {}] };
  }
  const languages: readonly ('en' | 'es')[] = ['en', 'es'];
  const kinds: readonly Row['kind'][] = ['ballot', 'pulse'];

  it.each<{ language: 'en' | 'es'; blockedAction: 'write' | 'delete'; expiry: string }>([
    { language: 'en', blockedAction: 'write', expiry: 'This draft has expired.' },
    { language: 'es', blockedAction: 'delete', expiry: 'Este borrador venció.' },
  ])('only explains expiry when the officer cannot $blockedAction in $language', async ({ language, blockedAction, expiry }) => {
    setPlatform(os);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    backend.language = language;
    backend.canManageChapter = false;
    const draft = draftRow('ballot', now - 6 * 60000);
    if (blockedAction === 'delete') {
      backend.canManageUnion = true;
      backend.removalEnabled = true;
      backend.removalBallots = [draft.id];
      draft.scope = 'union';
    }
    backend.rows = [draft];
    const screen = await open();
    const controls = exposedNames(screen.container);
    expect(controls).not.toContain(spokenCampaignAction(language, 'Publish', titles[language]));
    if (blockedAction === 'delete') expect(controls).not.toContain(spokenCampaignAction(language, 'Archive draft', titles[language]));
    expect(text(screen)).toContain(expiry);
    expect(text(screen)).not.toContain(reason[language]);
  });

  for (const language of languages) for (const kind of kinds) {
    const publish = spokenCampaignAction(language, 'Publish', titles[language]);
    it(`explains how to replace an expired ${kind} in ${language}, without offering Publish`, async () => {
      setPlatform(os);
      vi.spyOn(Date, 'now').mockReturnValue(now);
      backend.language = language;
      backend.rows = [draftRow(kind, now - 6 * 60000)];
      const screen = await open();
      expect(text(screen)).toContain(reason[language]);
      expect(text(screen)).not.toMatch(/Change it before publishing|Cámbiela antes de publicar/);
      expect(exposedNames(screen.container)).not.toContain(publish);
      expect(exposedNames(screen.container)).not.toContain(`Edit ${titles[language]}`);
      expect(exposedNames(screen.container)).toContain(spokenCampaignAction(language, 'Archive draft', titles[language]));
      expect(backend.calls.filter((call) => call.name === 'publish_vote_campaign')).toHaveLength(0);
    });

    it(`shows the same ${language} reason if ${kind} expires during confirmation`, async () => {
      setPlatform(os);
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      backend.language = language;
      backend.rows = [draftRow(kind, now + 60000)];
      backend.refuse = { code: '22023', message: 'campaign is not ready to publish' };
      // The date passes after the list rendered and before the person confirms.
      vi.mocked(Alert.alert).mockImplementation((...args: unknown[]) => {
        clock.mockReturnValue(now + 60001);
        const buttons: unknown = args[2];
        if (!Array.isArray(buttons)) throw new Error('Confirmation buttons missing');
        const confirm: unknown = Reflect.get(buttons[buttons.length - 1] as object, 'onPress');
        if (typeof confirm !== 'function') throw new Error('Confirmation handler missing');
        confirm();
      });
      const screen = await open();
      await press(getExposed(screen.container, publish));
      await settle();
      expect(text(screen)).toContain(reason[language]);
      expect(text(screen)).not.toContain('The campaign did not change. Refresh and try again.');
      expect(exposedNames(screen.container)).toContain(publish);
      expect(text(screen).split(reason[language])).toHaveLength(2);
      expect(backend.rows[0]?.state).toBe('draft');
      expect(backend.calls.filter((call) => call.name === 'publish_vote_campaign')).toEqual([{ name: 'publish_vote_campaign', args: { p_kind: kind, p_campaign_id: 'expired-draft' } }]);
    });
    it.each<[string, number | null, boolean]>([
      ['two minutes past', now - 2 * 60000, true],
      ['six minutes past', now - 6 * 60000, false],
      ['two minutes before', now + 2 * 60000, true],
      ['null close time', null, true],
    ])(`keeps the server in charge for ${kind} in ${language}: %s`, async (label, closesAt, publishable) => {
      setPlatform(os);
      vi.spyOn(Date, 'now').mockReturnValue(now);
      backend.language = language;
      backend.rows = [draftRow(kind, closesAt)];
      backend.refuse = { code: '22023', message: 'campaign is not ready to publish' };
      const screen = await open();
      if (publishable) {
        expect(exposedNames(screen.container)).toContain(publish);
        expect(text(screen)).not.toContain(reason[language]);
      } else {
        expect(exposedNames(screen.container)).not.toContain(publish);
        expect(text(screen)).toContain(reason[language]);
      }
      if (label === 'two minutes past') {
        await press(getExposed(screen.container, publish));
        await settle();
        expect(text(screen)).toContain(reason[language]);
        expect(text(screen).split(reason[language])).toHaveLength(2);
        expect(exposedNames(screen.container)).toContain(publish);
        expect(backend.calls.filter((call) => call.name === 'publish_vote_campaign')).toEqual([{ name: 'publish_vote_campaign', args: { p_kind: kind, p_campaign_id: 'expired-draft' } }]);
      } else expect(backend.calls.filter((call) => call.name === 'publish_vote_campaign')).toHaveLength(0);
    });
  }

  // #16165: a leader read "Past close" in red, and Close stayed for good, on a
  // vote that had ended by itself and that members already read as Closed.
  const words = { en: { closed: 'Closed', when: 'Closed Dec', open: 'Closes' }, es: { closed: 'Cerrada', when: 'Cerró el', open: 'Cierra' } };
  for (const language of languages) it.each(kinds.flatMap((kind) => [
    { kind, label: 'six minutes past', closesAt: now - 6 * 60000, closable: false },
    // A phone clock that runs a little fast keeps Close on a live vote.
    { kind, label: 'two minutes past', closesAt: now - 2 * 60000, closable: true },
  ]))(`reads Closed on an ended $kind in ${language}: $label`, async ({ kind, closesAt, closable }) => {
    setPlatform(os);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    backend.language = language;
    backend.rows = [{ ...draftRow(kind, closesAt), state: 'open', active: true }];
    const screen = await open();
    const card = text(screen).slice(text(screen).lastIndexOf(titles[language]) - 40);
    expect(card).toContain(words[language].closed);
    expect(card).toContain(words[language].when.split(' ')[0]);
    expect(card).not.toContain(words[language].open);
    expect(card).not.toMatch(/Past close|Cierre vencido/u);
    const close = spokenCampaignAction(language, 'Close', titles[language]);
    if (closable) expect(exposedNames(screen.container)).toContain(close);
    else expect(exposedNames(screen.container)).not.toContain(close);
  });

  it('lets a person replace an expired draft with a future one and publish it', async () => {
    setPlatform(os);
    // The existing writer uses the real clock; keep the list on that same clock.
    backend.rows = [draftRow('ballot', Date.now() - 6 * 60000)];
    const screen = await open();
    expect(text(screen)).toContain(reason.en);
    await press(getExposed(screen.container, 'Archive draft Shift vote'));
    await settle();
    await writeDraft(screen, 'Vote', 'New shift vote', ['Yes', 'No']);
    expect(text(screen)).not.toContain(reason.en);
    await press(getExposed(screen.container, 'Publish New shift vote'));
    await settle();
    expect(backend.rows[0]?.state).toBe('open');
  });

  it.each<[string, string, boolean, string]>([
    ['22023', 'campaign not found', true, 'The campaign is no longer available for this action.'],
    ['42501', 'campaign is not ready to publish', true, 'Your role does not allow this campaign change.'],
    ['22023', 'campaign is not ready to publish', false, 'Before publishing, check the close time, choices and any required quorum.'],
    ['', 'Network request failed', true, 'We could not confirm the change. Refresh the campaign list before trying again.'],
  ])('keeps the cause of %s / %s distinct (expired: %s)', async (code, message, expires, expected) => {
    setPlatform(os);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    backend.rows = [draftRow('ballot', now + 60000)];
    backend.refuse = { code, message };
    const screen = await open();
    if (expires) clock.mockReturnValue(now + 60001);
    await press(getExposed(screen.container, 'Publish Shift vote'));
    await settle();
    expect(text(screen)).toContain(expected);
    expect(text(screen)).not.toContain(reason.en);
  });
});

// #9459 M1-21: the card used to vanish without a word after a failed read.
describe('the campaign draft card after a failed session read', () => {
  const FAILED = 'Your saved work could not be checked. Check your connection and try again.';
  it('stays away while the read is out, then says it failed and retries', async () => {
    backend.memberships = false;
    view = await render(h(CampaignDraftCard, { canManageChapter: true, canManageUnion: false, onSaved: vi.fn() }));
    await settle();
    expect(text(view)).not.toContain('New campaign'); expect(text(view)).not.toContain(FAILED);
    noteResumeDraftReadFailure({ status: 0 });
    await view.rerender(h(CampaignDraftCard, { canManageChapter: true, canManageUnion: false, onSaved: vi.fn() })); await settle();
    expect(text(view)).toContain('New campaign'); expect(text(view)).toContain(FAILED);
    expect(exposedNames(view.container)).not.toContain('Write a draft');
    await press(getExposed(view.container, 'Try again'));
    expect(backend.refresh).toHaveBeenCalledWith('user-refresh');
    backend.memberships = true;
    await view.rerender(h(CampaignDraftCard, { canManageChapter: true, canManageUnion: false, onSaved: vi.fn() })); await settle();
    expect(text(view)).not.toContain(FAILED);
    expect(exposedNames(view.container)).toContain('Write a draft');
  });

  it.each<[boolean, string]>([[false, ''], [true, FAILED]])('tells a union officer (%s), never one who cannot write', async (union, words) => {
    backend.memberships = false;
    const card = () => h(CampaignDraftCard, { canManageChapter: false, canManageUnion: union, onSaved: vi.fn() });
    view = await render(card()); await settle();
    noteResumeDraftReadFailure({ status: 0 });
    await view.rerender(card()); await settle();
    if (words) expect(text(view)).toContain(words); else expect(text(view)).toBe('');
  });
});

// #10918: a campaign draft's save outcome and its refusals were shown only, so
// a blind officer could not tell a saved draft from a refused or unconfirmed
// one. Each is now announced once when it appears, on iOS and Android alike,
// through the shared announcement queue (its native calls are proved in
// useAlertAnnouncement.test.tsx), and the line carries no live region, which
// Fabric would flatten away. A second Save with the same refusal is heard again.
describe.each<'ios' | 'android'>(['ios', 'android'])('campaign draft outcomes are spoken on %s', (os) => {
  const lineWith = (screen: Rendered, message: string) => [...screen.container.querySelectorAll('*')].filter((element) => element.textContent === message).pop();
  const timesSpoken = (message: string) => queued.messages.filter((spoken) => spoken === message).length;
  const expectSpoken = (screen: Rendered, message: string, times = 1) => {
    const line = lineWith(screen, message);
    expect(line).toBeTruthy();
    expect(timesSpoken(message)).toBe(times);
    expect(liveRegionOf(line) ?? liveRegionOf(line?.parentElement)).toBeUndefined();
  };

  it('speaks that the draft was saved', async () => {
    setPlatform(os);
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
    expectSpoken(screen, 'Draft saved. Publish it from the list when it is ready.');
  });

  it('speaks a refused draft, and again when the next Save is refused the same way', async () => {
    setPlatform(os);
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes']);
    const refusal = 'Give every choice a label, with 2 to 100 choices.';
    expectSpoken(screen, refusal);
    await settle();
    expect(timesSpoken(refusal)).toBe(1);
    await press(getExposed(screen.container, 'Save draft'));
    await settle();
    expectSpoken(screen, refusal, 2);
  });

  it('speaks that a save could not be confirmed', async () => {
    setPlatform(os);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Ratify the tentative agreement', ['Yes', 'No']);
    expectSpoken(screen, 'We could not confirm this draft was saved. We read the campaign list again and it is not there. Save again looks once more before it saves.');
  });

  it('speaks that permission to write for the audience was withdrawn', async () => {
    setPlatform(os);
    backend.refuse = { code: '', message: 'TypeError: Network request failed' };
    const screen = await open();
    await writeDraft(screen, 'Vote', 'Contract vote', ['Yes', 'No']);
    backend.canManageChapter = false;
    await press(getExposed(screen.container, 'Check the campaign list'));
    await settle();
    expectSpoken(screen, 'Your permission to write campaigns for this audience changed, so this draft cannot be saved here. It stays below to copy from; cancel when you are done.');
  });
});
