import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffOffersCard: () => null, StewardOwnLoad: () => null }));
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null, createCapturedSessionRpcClient: () => ({ rpc: runtime.groupClock }), captureSessionWriter: () => ({ ...stubSessionWriter(() => null), check: async () => runtime.proof, isCurrent: async () => runtime.proof === 'current' }) }));
// @vitest-environment jsdom
import { Buffer } from 'node:buffer';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextInput } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RevealContext, type KeyboardReveal } from '../components/keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';

import type { StewardFormReviewRow } from '../services/stewardDeskSections';

type StewardFormReviewModule = typeof import('../services/stewardFormReview');
type StaffCaseIntakeModule = typeof import('../services/staffCaseIntake');

const runtime = vi.hoisted(() => ({
  requestStatus: vi.fn(),
  userID: 'steward-1',
  role: 'steward' as string | null,
  authorizedRoles: ['steward'] as string[],
  chapterID: 'chapter-a',
  language: 'en',
  platform: 'ios',
  proof: 'current' as 'current' | 'changed' | 'unavailable',
  caseAccess: false,
  loadCases: vi.fn(),
  loadRequests: vi.fn(),
  loadForms: vi.fn(),
  loadBroadcasts: vi.fn(),
  loadAudiences: vi.fn(),
  triage: vi.fn(),
  message: vi.fn(),
  outcome: vi.fn(),
  refresh: vi.fn(async () => {}),
  operationID: vi.fn(),
  sharedDemoVisit: null as object | null,
  loadAlerts: vi.fn(async () => ({ status: 'ready', alerts: [] as unknown[] })),
  review: vi.fn(),
  approveCase: vi.fn(),
  send: vi.fn(),
  // One operation key per notice draft (#9220).
  newKey: vi.fn(async () => 'draft-key'),
  detail: vi.fn(),
  groupClock: vi.fn(),
  block: vi.fn<(t: NativeUiText) => string | null>(() => null),
  push: vi.fn(),
  Changed: class StewardFormChangedError extends Error {},
  ReturnBlocked: class StewardFormReturnBlockedError extends Error {},
}));

vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated',
    session: { access_token: runtime.caseAccess ? caseSessionToken : 'steward-desk-test', user: { id: runtime.userID } },
    dashboard: { member: { id: runtime.userID } },
    chosenStaffRole: runtime.role,
    authorizedRoles: runtime.authorizedRoles,
    organizationID: 'org',
    chapterMemberships: [{ chapterID: runtime.chapterID, selected: true,
      ...(runtime.caseAccess ? { organizationID: 'org' } : {}) }],
    memberLanguage: runtime.language,
    refresh: runtime.refresh,
    sharedDemoVisit: runtime.sharedDemoVisit,
    captureAccountSessionGuard: (userID: string) => () => runtime.userID === userID,
  }) };
});
vi.mock('../services/staffCaseIntake', async (importOriginal) => ({
  ...await importOriginal<StaffCaseIntakeModule>(),
  approveAndOpenStaffForm: runtime.approveCase,
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({
    primary: '#4c1d4e', mutedForeground: '#5c4a3a', foreground: '#24160f', input: '#fffaf3',
    border: '#c4b2a1', destructive: '#8f1d1d', appearance: 'light',
  }),
}));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => {}, success: async () => {} } }));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return { useRouter: () => ({ push: runtime.push }), useFocusEffect: (effect: () => void) => { useEffect(effect, [effect]); } };
});
// The open alerts above the list have their own test (stewardAlerts.screen.test.tsx).
vi.mock('../services/stewardAlerts', () => ({ loadStewardAlerts: runtime.loadAlerts }));
vi.mock('../services/stewardDeskSections', () => ({
  loadStewardCaseload: runtime.loadCases,
  loadStewardRequests: runtime.loadRequests,
  loadStewardFormsForReview: runtime.loadForms,
  loadStewardBroadcasts: runtime.loadBroadcasts,
  loadStewardNoticeAudiences: runtime.loadAudiences,
  triageStewardRequest: runtime.triage,
  sendStewardRequestMessage: runtime.message,
  stewardRequestMessageOutcome: runtime.outcome,
  loadStewardRequestStatus: runtime.requestStatus,
  reviewStewardForm: runtime.review,
  sendChapterBroadcast: runtime.send,
  newNoticeOperationKey: runtime.newKey,
  StewardFormChangedError: runtime.Changed,
  StewardFormReturnBlockedError: runtime.ReturnBlocked,
}));
vi.mock('../lib/conversationNamedItems', () => ({ newOperationID: runtime.operationID }));
vi.mock('../services/stewardFormReview', async (importOriginal) => {
  const actual = await importOriginal<StewardFormReviewModule>();
  return {
    ...actual,
    loadStewardFormReviewDetail: runtime.detail,
    stewardFormApprovalBlock: (_detail: unknown, t: NativeUiText) => runtime.block(t),
  };
});
vi.mock('react-native', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    AccessibilityInfo: { announceForAccessibilityWithOptions: vi.fn(), announceForAccessibility: vi.fn() },
    Platform: { get OS() { return runtime.platform; } },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    View: text,
    Text: text,
    TextInput: ({ accessibilityLabel, value, onChangeText }: { accessibilityLabel?: string; value?: string; onChangeText?: (value: string) => void }) => h('input', {
      'aria-label': accessibilityLabel, value, onChange: () => {},
      onInput: (event: { currentTarget: HTMLInputElement }) => onChangeText?.(event.currentTarget.value),
    }),
    Pressable: ({ children, onPress, accessibilityLabel, accessibilityHint }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; accessibilityHint?: string }) => (
      h('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint }, children)
    ),
    StyleSheet: { create: <T,>(value: T) => value },
  };
});
vi.mock('../components/ui', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    Body: text,
    Heading: text,
    Card: text,
    ButtonRow: text,
    Screen: text,
    Button: ({ label, onPress, disabled, accessibilityLabel }: { label: string; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string }) => (
      h('button', { type: 'button', onClick: onPress, disabled, 'aria-label': accessibilityLabel ?? label }, label)
    ),
    StateMessage: ({ title, body }: { title: string; body: string }) => h('div', null, title, body),
    StatusPill: ({ label }: { label: string }) => h('span', null, label),
    // The coverage and planner cards say their failures with the real one.
    useOutcomeAnnouncement: (await import('../lib/outcomeAnnouncement')).useOutcomeAnnouncement,
  };
});

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { nativeUiText, type NativeLanguage, type NativeUiText } from '../lib/nativeUiCopy';

let root: Root;
let host: HTMLDivElement;
const unitAudience = { value: 'unit:unit-a', kind: 'unit', chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' };
const caseSessionToken = `header.${Buffer.from(JSON.stringify({ session_id: '02345678-1234-4234-8234-123456789abc' })).toString('base64url')}.signature`;

function listPage<T, C>(rows: T[], total: number | null, nextCursor: C | null) {
  return { rows, total, nextCursor };
}

function formRow(id: string, memberName: string): StewardFormReviewRow {
  return {
    id,
    memberName,
    userID: 'member-1',
    templateKey: 'grievance',
    templateLabel: 'Workplace issue report',
    // The platform grievance template, as the registry marks it (ledger 1034).
    templateBuiltIn: true,
    templateVersion: 1,
    submittedAt: '2026-01-02T15:00:00Z',
    status: 'submitted',
    answers: { what: 'A fictional schedule change' },
    protectedAnswers: false,
    answersHidden: false,
  };
}

async function render(featureKey: 'steward-caseload' | 'steward-requests' | 'steward-forms' | 'steward-broadcasts', { openComposer = true } = {}) {
  await act(async () => { root.render(createElement(StewardDeskSectionsScreen, { featureKey })); });
  // #12816: Broadcasts opens on New broadcast; these tests work in the open composer.
  const opener = Array.from(host.querySelectorAll('button')).find((item) => ['New broadcast', 'Nuevo comunicado'].includes(item.getAttribute('aria-label') ?? ''));
  if (featureKey === 'steward-broadcasts' && openComposer && opener) await act(async () => { opener.click(); });
}

async function openComposerIfCollapsed() {
  const opener = Array.from(host.querySelectorAll('button')).find((item) => ['New broadcast', 'Nuevo comunicado'].includes(item.getAttribute('aria-label') ?? ''));
  if (opener) await act(async () => { opener.click(); });
}

async function clickLabel(label: string, index = 0) {
  const buttons = Array.from(host.querySelectorAll('button')).filter((item) => item.getAttribute('aria-label') === label || item.textContent === label);
  const button = buttons[index];
  expect(button, label).toBeTruthy();
  await act(async () => { button?.click(); });
}

beforeEach(() => {
  clearHeldDrafts();
  runtime.requestStatus.mockReset().mockResolvedValue('requested');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  runtime.userID = 'steward-1';
  runtime.role = 'steward';
  runtime.authorizedRoles = ['steward'];
  runtime.chapterID = 'chapter-a';
  runtime.language = 'en';
  runtime.platform = 'ios';
  runtime.proof = 'current';
  runtime.caseAccess = false;
  runtime.groupClock.mockReset().mockResolvedValue({ data: { released: false }, error: null });
  runtime.loadCases.mockReset();
  runtime.loadRequests.mockReset();
  runtime.loadForms.mockReset();
  runtime.loadBroadcasts.mockReset();
  runtime.loadAudiences.mockReset().mockResolvedValue([unitAudience]);
  runtime.triage.mockReset().mockResolvedValue(undefined);
  runtime.message.mockReset().mockResolvedValue(undefined);
  runtime.outcome.mockReset().mockReturnValue('unconfirmed');
  runtime.refresh.mockClear();
  let minted = 0;
  runtime.operationID.mockReset().mockImplementation(() => `key-${++minted}`);
  runtime.sharedDemoVisit = null;
  runtime.loadAlerts.mockReset().mockResolvedValue({ status: 'ready', alerts: [] });
  runtime.review.mockReset().mockResolvedValue(undefined);
  runtime.approveCase.mockReset();
  runtime.send.mockReset().mockResolvedValue(undefined);
  runtime.detail.mockReset().mockResolvedValue({
    templateLabel: 'Workplace issue report',
    templateVersion: 1,
    submittedAt: '2026-01-02T15:00:00Z',
    lines: [{ key: 'what', label: 'What happened', value: 'A fictional schedule change' }],
    answersUnavailable: false,
    filingUnavailable: false,
    filerSigned: true,
    attachments: [],
    cosigners: [],
    cosignersUnavailable: false,
    expectation: { answers: { what: 'A fictional schedule change' }, attachmentIds: [], cosignerIds: [] },
  });
  runtime.push.mockReset();
  runtime.block.mockReset().mockReturnValue(null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

it.each<[string, string, boolean]>([
  ['submitted', 'Approve and open issue', true],
  ['in_review', 'Approve', false],
])('keeps %s issue conversion explicit in the form review', async (status, label, converts) => {
  runtime.caseAccess = true;
  const form = { ...formRow('form-1', 'Ada'), status };
  runtime.loadForms.mockResolvedValueOnce(listPage([form], 1, null)).mockResolvedValue(listPage([], 0, null));
  runtime.approveCase.mockResolvedValue({ kind: 'confirmed', id: 'new-case', number: null, assigned: false });
  await render('steward-forms');
  expect(host.textContent).not.toContain('Approved issue forms');
  expect(host.textContent).not.toContain('Approve and open issue');
  await clickLabel('Review');
  expect(host.textContent).toContain('Approve and open issue');
  await clickLabel(label);
  if (converts) {
    expect(runtime.review).not.toHaveBeenCalled();
    expect(runtime.approveCase).toHaveBeenCalledWith(expect.objectContaining({ role: 'steward' }), form, '', {
      answers: form.answers, attachmentIds: [], cosignerIds: [],
    });
    expect(host.textContent).toContain('Form approved and issue opened.');
    await clickLabel('View issue');
    expect(runtime.push).toHaveBeenCalledWith('/issue/new-case');
  } else {
    expect(runtime.approveCase).not.toHaveBeenCalled();
    expect(runtime.review).toHaveBeenCalledWith(expect.anything(), form.id, 'approve', '', expect.anything());
  }
});

// #15997: the reviewing Steward reads who signed the form and when.
it.each<[string, Record<string, unknown>, string, string]>([
  ['a signed form', { filerSigned: true, filerSignedAt: '2026-01-02T14:30:00Z', filerSignatureKind: 'drawn' }, 'Signed by Ada, Jan 2, 2026, 9:30 AM EST.', 'Not signed yet.'],
  ['a form without its signature', { filerSigned: false, signatureRequired: true }, 'Not signed yet.', 'Signed by'],
  ['a status that could not be read', { filingUnavailable: true, filerSigned: false, signatureRequired: true }, 'The signature could not be checked right now.', 'Not signed yet.'],
])('says in the review of %s what is known about the signature', async (_case, filing, said, unsaid) => {
  runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada')], 1, null));
  runtime.detail.mockResolvedValue({ ...(await runtime.detail()), ...filing });
  await render('steward-forms');
  await clickLabel('Review');
  expect(host.textContent).toContain(said);
  expect(host.textContent).not.toContain(unsaid);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

async function fillNotice() {
  await act(async () => {
    for (const [label, value] of [['Broadcast title', 'Unit meeting'], ['Broadcast message', 'For our unit']]) {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.value = value!;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
}

// #11607: a filed form is named by its template's own registry labels. A
// Spanish reader gets the registry's Spanish name in the list, in the Review
// button's name and in the opened review; a template with no Spanish name
// keeps the name it had.
// Ledger 1031: a form name an administrator wrote is never run through the
// shared catalogue, so a name that equals app copy stays as written.
it('keeps an administrator-authored form name that equals app copy as written in Spanish', async () => {
  runtime.language = 'es';
  const copyName = { ...formRow('form-1', 'Ada'), templateKey: 'org_information_request', templateLabel: 'Information request', templateBuiltIn: false };
  runtime.loadForms.mockResolvedValue(listPage([copyName], 1, null));
  runtime.detail.mockResolvedValue({
    templateLabel: 'Information request', templateBuiltIn: false, templateVersion: 1, submittedAt: null, lines: [],
    answersUnavailable: false, filingUnavailable: false, attachments: [], cosigners: [],
  });
  await render('steward-forms');
  expect(host.textContent).toContain('Information request');
  expect(host.textContent).not.toContain('Solicitud de información');
  const named = Array.from(host.querySelectorAll('button')).map((item) => item.getAttribute('aria-label') ?? '');
  expect(named.some((label) => label.startsWith('Revisar Information request de Ada'))).toBe(true);
  await clickLabel('Revisar');
  expect(host.textContent).not.toContain('Solicitud de información');
});

// Ledger 1034, as the reader of #12295 ran it: the queue read and the opened
// review's read each succeed or fail, for the platform grievance and for a
// custom form named exactly like it. The registry's mark decides: a known
// built-in is named in Spanish, a known custom form keeps its name, and an
// unknown mark (the read failed) keeps Main's behaviour. A failed detail read
// keeps the queue's verified name and mark (loadStewardFormReviewDetail).
type FormCase = { form: 'built-in' | 'custom'; queue: 'read' | 'failed'; detail: 'read' | 'failed'; list: string; review: string };
const formCases: FormCase[] = [
  { form: 'built-in', queue: 'read', detail: 'read', list: 'Reporte de asunto laboral', review: 'Reporte de asunto laboral' },
  { form: 'built-in', queue: 'failed', detail: 'read', list: 'Reporte de asunto laboral', review: 'Reporte de asunto laboral' },
  { form: 'built-in', queue: 'read', detail: 'failed', list: 'Reporte de asunto laboral', review: 'Reporte de asunto laboral' },
  { form: 'built-in', queue: 'failed', detail: 'failed', list: 'Reporte de asunto laboral', review: 'Reporte de asunto laboral' },
  { form: 'custom', queue: 'read', detail: 'read', list: 'Workplace issue report', review: 'Workplace issue report' },
  { form: 'custom', queue: 'failed', detail: 'read', list: 'Org weekend form', review: 'Workplace issue report' },
  { form: 'custom', queue: 'read', detail: 'failed', list: 'Workplace issue report', review: 'Workplace issue report' },
  { form: 'custom', queue: 'failed', detail: 'failed', list: 'Org weekend form', review: 'Org weekend form' },
];
it.each(formCases)('names the $form form when the queue $queue and the review $detail its registry row', async ({ form, queue, detail, list, review }) => {
  runtime.language = 'es';
  const builtIn = form === 'built-in';
  const key = builtIn ? 'grievance' : 'org_weekend_form';
  const registryName = 'Workplace issue report';
  const derivedName = builtIn ? 'Workplace issue report' : 'Org weekend form';
  const row: StewardFormReviewRow = {
    ...formRow('form-1', 'Ada'), templateKey: key,
    templateLabel: queue === 'read' ? registryName : derivedName,
    templateBuiltIn: queue === 'read' ? builtIn : undefined,
  };
  const opened = detail === 'read' ? { templateLabel: registryName, templateBuiltIn: builtIn }
    : queue === 'read' ? { templateLabel: row.templateLabel, templateBuiltIn: row.templateBuiltIn }
      : { templateLabel: derivedName, templateBuiltIn: null };
  runtime.loadForms.mockResolvedValue(listPage([row], 1, null));
  runtime.detail.mockResolvedValue({
    ...opened, templateVersion: 1, submittedAt: null, lines: [],
    answersUnavailable: false, filingUnavailable: false, attachments: [], cosigners: [],
  });
  await render('steward-forms');
  expect(host.textContent).toContain(list);
  const named = Array.from(host.querySelectorAll('button')).map((item) => item.getAttribute('aria-label') ?? '');
  expect(named.some((label) => label.startsWith(`Revisar ${list} de Ada`))).toBe(true);
  await clickLabel('Revisar');
  expect(runtime.detail).toHaveBeenLastCalledWith(row, false, expect.anything());
  expect((host.textContent ?? '').split(review).length).toBeGreaterThan(list === review ? 2 : 1);
  if (!builtIn) expect(host.textContent).not.toContain('Reporte de asunto laboral');
});

it.each<{ language: 'en' | 'es'; name: string; other: string }>([
  { language: 'en', name: 'Overtime holdover report', other: 'Reporte de retención de turno' },
  { language: 'es', name: 'Reporte de retención de turno', other: 'Overtime holdover report' },
])('names a filed form by its registry template in $language', async ({ language, name, other }) => {
  runtime.language = language;
  const holdover = { ...formRow('form-1', 'Ada'), templateKey: 'overtime_holdover', templateLabel: 'Overtime holdover report', templateLabelEs: 'Reporte de retención de turno' };
  const request = { ...formRow('form-2', 'Bea'), templateKey: 'fictional_template', templateLabel: 'Fictional template' };
  runtime.loadForms.mockResolvedValue(listPage([holdover, request], 2, null));
  runtime.detail.mockResolvedValue({
    templateLabel: 'Overtime holdover report', templateLabelEs: 'Reporte de retención de turno', templateVersion: 1, submittedAt: null, lines: [],
    answersUnavailable: false, filingUnavailable: false, attachments: [], cosigners: [],
  });
  await render('steward-forms');
  expect(host.textContent).toContain(name);
  expect(host.textContent).not.toContain(other);
  expect(host.textContent).toContain('Fictional template');
  const review = nativeUiText(language)('Review');
  const named = Array.from(host.querySelectorAll('button')).map((item) => item.getAttribute('aria-label') ?? '');
  expect(named.some((label) => label.startsWith(`${review} ${name} `))).toBe(true);
  await clickLabel(review);
  expect(runtime.detail).toHaveBeenCalledWith(holdover, false, expect.anything());
  expect(host.textContent?.split(name).length).toBeGreaterThan(2);
  expect(host.textContent).not.toContain(other);
});

it.each<{ language: 'en' | 'es'; request: string; caseLabel: string }>([
  { language: 'en', request: 'Closed', caseLabel: 'Closed' },
  { language: 'es', request: 'Cerrada', caseLabel: 'Cerrado' },
])('uses the right closed status for requests and issues in $language', async ({ language, request, caseLabel }) => {
  runtime.language = language;
  runtime.loadRequests.mockResolvedValue(listPage([
    { id: 'request-1', memberName: 'Fictional worker', topic: 'Overtime posting', status: 'closed' },
  ], 1, null));
  runtime.loadCases.mockResolvedValue(listPage([
    { id: 'case-1', reference: 'C-1', title: 'Fictional issue', status: 'closed' },
  ], 1, null));

  await render('steward-requests');
  expect.soft(host.textContent).toContain(request);

  await render('steward-caseload');
  expect(host.querySelector(`button[aria-label="C-1, Fictional issue, ${caseLabel}"]`)).not.toBeNull();
});

// #9529: an unfamiliar stored status is never printed as saved, in either language.
it.each<{ language: 'en' | 'es'; unknown: string }>([
  { language: 'en', unknown: 'Unknown status' },
  { language: 'es', unknown: 'Estado desconocido' },
])('names an unfamiliar request and issue status in $language', async ({ language, unknown }) => {
  runtime.language = language;
  runtime.loadRequests.mockResolvedValue(listPage([
    { id: 'request-1', memberName: 'Fictional worker', topic: 'Overtime posting', status: 'on_hold_pending_review' },
  ], 1, null));
  runtime.loadCases.mockResolvedValue(listPage([
    { id: 'case-1', reference: 'C-1', title: 'Fictional issue', status: 'escalated_to_hq' },
  ], 1, null));

  await render('steward-requests');
  expect.soft(host.textContent).toContain(unknown);
  expect.soft(host.textContent).not.toMatch(/on_hold|pending_review/);

  await render('steward-caseload');
  expect(host.querySelector(`button[aria-label="C-1, Fictional issue, ${unknown}"]`)).not.toBeNull();
  expect(host.textContent).not.toMatch(/escalated/);
});

describe('Committee desk copy in Spanish', () => {
  beforeEach(() => { runtime.language = 'es'; });

  it('translates the Caseload loading, empty, and failure copy', async () => {
    let resolve!: (page: ReturnType<typeof listPage>) => void;
    runtime.loadCases.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render('steward-caseload');
    expect.soft(host.textContent).toContain('Cargando tus asuntos asignados');
    expect.soft(host.textContent).toContain('Obteniendo los asuntos que tienes asignados.');

    await act(async () => { resolve(listPage([], 0, null)); });
    expect.soft(host.textContent).toContain('No hay asuntos asignados');
    expect.soft(host.textContent).toContain('Aquí aparecerán los asuntos que te asigne un líder de campaña.');

    runtime.chapterID = 'chapter-b';
    runtime.loadCases.mockRejectedValueOnce(new Error('Your caseload did not load. Try again.'));
    await render('steward-caseload');
    expect.soft(host.textContent).toContain('No se pudieron cargar tus asuntos asignados. Vuelve a intentarlo.');
    runtime.loadCases.mockResolvedValue(listPage([{ id: 'case-1', reference: 'C-1', title: 'Fictional issue', status: 'active' }], 1, null));
    await clickLabel('Reintentar');
    const opener = host.querySelector('button[aria-label="C-1, Fictional issue, Activo"]');
    expect.soft(opener?.getAttribute('aria-description')).toBe('Abre el asunto.');
  });

  it('translates request statuses, controls, spoken targets, and duplicate ordinals', async () => {
    const row = { id: 'request-1', memberName: 'Fictional worker', topic: 'Overtime posting', status: 'requested' };
    runtime.loadRequests.mockResolvedValue(listPage([row, { ...row, id: 'request-2' }], 3, { id: 'request-2', createdAt: '2026-01-02T15:00:00Z' }));
    await render('steward-requests');
    expect.soft(host.textContent).toContain('Solicitada');
    expect.soft(host.textContent).toContain('Mostrando 2 de 3 solicitudes (abiertas y cerradas)');
    expect.soft(host.querySelector('button[aria-label="Cargar más"]')).not.toBeNull();
    const first = host.querySelector('button[aria-label="Confirmar solicitud de Fictional worker: Overtime posting, 1 de 2"]');
    const second = host.querySelector('button[aria-label="Cerrar solicitud de Fictional worker: Overtime posting, 2 de 2"]');
    expect.soft(first?.textContent).toBe('Confirmar');
    expect.soft(second?.textContent).toBe('Cerrar solicitud');
  });

  it('translates the form review state, note, and decision buttons', async () => {
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada')], 1, null));
    let resolve!: (detail: unknown) => void;
    runtime.detail.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render('steward-forms');
    await clickLabel('Revisar');
    expect.soft(host.textContent).toContain('Cargando el formulario enviado');
    expect.soft(host.textContent).toContain('Leyendo las respuestas y los archivos adjuntos.');

    await act(async () => {
      resolve({
        templateLabel: 'Workplace issue report', templateVersion: 1, submittedAt: null, lines: [],
        answersUnavailable: false, filingUnavailable: false, attachments: [], cosigners: [],
      });
    });
    expect.soft(host.textContent).toContain('Versión 1 de la plantilla');
    expect.soft(host.textContent).toContain('No hay archivos adjuntos en la presentación.');
    expect.soft(host.querySelector('input[aria-label="Nota para el trabajador"]')).not.toBeNull();
    for (const label of ['Iniciar revisión', 'Aprobar', 'Devolver con nota']) {
      expect.soft(host.querySelector(`button[aria-label="${label}"]`)).not.toBeNull();
    }
  });

  it('translates the shared queue footer on Broadcasts', async () => {
    runtime.loadBroadcasts.mockResolvedValue(listPage([{ id: 'b-1', title: 'Fictional broadcast' }], 1, null));
    await render('steward-broadcasts');
    // #12847: a finished list says "Fin de la lista." once, without "Mostrando 1 de 1".
    expect.soft(host.textContent).not.toContain('Mostrando 1 de 1');
    expect.soft(host.textContent).toContain('Fin de la lista.');
  });
});

describe('a message from a request this committee member holds (#16003)', () => {
  const held = { id: 'request-1', memberName: 'Ada', topic: 'Schedule', status: 'acknowledged', heldByMe: true };
  const box = (name = 'Ada') => host.querySelector(`input[aria-label="Message to ${name}"]`) as HTMLInputElement;
  const write = async (words: string) => { await act(async () => { box().value = words; box().dispatchEvent(new Event('input', { bubbles: true })); }); };
  const press = () => clickLabel('Send message to Ada');
  const page = (row: object = held) => runtime.loadRequests.mockResolvedValue(listPage([row], 1, null));

  // One member, two open requests: only the request the server links opens its chat.
  it('opens only the conversation the request names, and opens nothing for the other', async () => {
    const member = { memberName: 'Ada', topic: 'Schedule', status: 'acknowledged', heldByMe: true };
    runtime.loadRequests.mockResolvedValue(listPage([
      { ...member, id: 'R1', conversationId: null },
      { ...member, id: 'R2', conversationId: 'T' },
    ], 2, null));
    await render('steward-requests');
    const chats = Array.from(host.querySelectorAll('button')).filter((item) => item.getAttribute('aria-label') === 'Open the conversation with Ada');
    expect(chats).toHaveLength(1);
    await act(async () => { chats[0]?.click(); });
    expect(runtime.push).toHaveBeenCalledWith('/conversation/T');
    expect(runtime.message).not.toHaveBeenCalled();
  });

  it('draws without the global crypto the phones do not have, and makes the key at the press', async () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, get() { throw new ReferenceError("Property 'crypto' doesn't exist"); } });
    try {
      page();
      await render('steward-requests');
      expect(box()).not.toBeNull();
      expect(runtime.operationID).not.toHaveBeenCalled();
      await write('Thursday works');
      expect(runtime.operationID).not.toHaveBeenCalled();
      await press();
      expect(runtime.operationID).toHaveBeenCalledTimes(1);
    } finally { if (real) Object.defineProperty(globalThis, 'crypto', real); }
  });

  it('sends one message on two taps, says so on the card, empties the box and refreshes Messages', async () => {
    page();
    let answer = () => {};
    runtime.message.mockImplementation(() => new Promise<void>((resolve) => { answer = resolve; }));
    await render('steward-requests');
    await write('  Thursday works  ');
    const button = Array.from(host.querySelectorAll('button')).find((item) => item.getAttribute('aria-label') === 'Send message to Ada')!;
    await act(async () => { button.click(); button.click(); });
    await act(async () => { answer(); });
    expect(runtime.message).toHaveBeenCalledTimes(1);
    expect(runtime.message.mock.calls[0]?.slice(1)).toEqual(['request-1', 'Thursday works', 'key-1']);
    expect(box().value).toBe('');
    expect(host.textContent).toContain('Message sent.');
    expect(runtime.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('retires a confirmed send while keeping later edits (away when confirmed: %s)', async (away) => {
    page();
    let answer = () => {};
    runtime.message.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    await render('steward-requests');
    await write('Ready');
    await press();
    await write('Ready tomorrow');
    if (away) await act(async () => { root.render(null); });
    await act(async () => { answer(); });
    if (away) await render('steward-requests');
    expect(box().value).toBe('Ready tomorrow');
    await write('Ready');
    await press();
    expect(runtime.message.mock.calls.map((call) => call.slice(1))).toEqual([
      ['request-1', 'Ready', 'key-1'], ['request-1', 'Ready', 'key-2'],
    ]);
  });

  it.each(['here', 'away', 'back'])('empties the box when the sent words were changed and typed back during the send (%s)', async (where) => {
    page();
    let answer = () => {};
    runtime.message.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve({ conversationId: null }); }))
      .mockResolvedValue({ conversationId: null });
    await render('steward-requests');
    // An earlier message is still unanswered.
    await write('Friday works');
    await press();
    await write('Ready');
    await press();
    await write('Ready ');
    if (where !== 'here') await act(async () => { root.render(null); });
    if (where === 'back') {
      await render('steward-requests');
      await write('Ready tomorrow');
    }
    if (where !== 'away') await write('Ready');
    await act(async () => { answer(); });
    if (where === 'away') await render('steward-requests');
    expect(box().value).toBe('');
    await press();
    expect(runtime.message).toHaveBeenCalledTimes(2);
    await write('Friday works');
    await press();
    expect(runtime.message.mock.calls.map((call) => call.slice(1))).toEqual([
      ['request-1', 'Friday works', 'key-1'], ['request-1', 'Ready', 'key-2'], ['request-1', 'Friday works', 'key-1'],
    ]);
  });

  it.each([false, true])('keeps an unconfirmed receipt with the draft across remount (away at reply: %s)', async (away) => {
    page();
    const service = await vi.importActual<typeof import('../services/stewardDeskSections')>('../services/stewardDeskSections');
    let answer = () => {};
    const rpc = vi.fn().mockImplementationOnce(() => new Promise((resolve) => {
      answer = () => resolve({ data: null, error: null });
    })).mockResolvedValueOnce({ data: { messageId: '00000000-0000-4000-8000-000000000001', conversationId: null }, error: null });
    const writer = stubSessionWriter(() => ({ rpc }));
    runtime.message.mockImplementation((_writer: unknown, id: string, body: string, key: string) => service.sendStewardRequestMessage(writer, id, body, key));
    runtime.outcome.mockImplementation(service.stewardRequestMessageOutcome);
    await render('steward-requests');
    await write('  Thursday works  ');
    await press();
    if (away) await act(async () => { root.render(null); });
    await act(async () => { answer(); });
    if (!away) {
      expect(host.textContent).toContain('Look in Messages before you send again.');
      expect(host.textContent).not.toContain('Message sent.');
      await act(async () => { root.render(null); });
    }
    await render('steward-requests');
    expect(box().value).toBe('  Thursday works  ');
    expect(host.textContent).toContain('Look in Messages before you send again.');
    expect(host.textContent).not.toContain('was not sent');
    expect(runtime.refresh).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    await press();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(runtime.operationID).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Message sent.');
    expect(host.textContent).not.toContain('Look in Messages');
    expect(box().value).toBe('');
    expect(runtime.refresh).toHaveBeenCalledTimes(1);
    expect(runtime.push).not.toHaveBeenCalled();
  });

  it('keeps words and key over a lost answer and a new drawing, and gives changed words a new key', async () => {
    page();
    runtime.message.mockRejectedValue(new Error('offline'));
    await render('steward-requests');
    await write('Thursday works');
    await press();
    expect(host.textContent).toContain('Look in Messages before you send again.');
    expect(host.textContent).not.toContain('was not sent');
    await act(async () => { root.render(null); });
    await render('steward-requests');
    expect(box().value).toBe('Thursday works');
    await press();
    await write('Friday works');
    await press();
    expect(runtime.message.mock.calls.map((call) => call[3])).toEqual(['key-1', 'key-1', 'key-2']);
  });

  describe('first request message safeguards', () => {
    const warning = 'Look in Messages before you send again.';
    const refused = { code: '42501', details: 'steward_request_message_unavailable' };
    const confirmed = { data: { messageId: '00000000-0000-4000-8000-000000000001', conversationId: null }, error: null };
    const timeout = { code: '57014', message: 'canceling statement due to statement timeout' };
    const rpc = vi.fn();
    const reopen = async () => {
      await act(async () => { root.render(null); });
      await render('steward-requests');
    };
    beforeEach(async () => {
      page();
      rpc.mockReset();
      const service = await vi.importActual<typeof import('../services/stewardDeskSections')>('../services/stewardDeskSections');
      const writer = stubSessionWriter(() => ({ rpc }));
      runtime.message.mockImplementation((_writer: unknown, id: string, body: string, key: string) => service.sendStewardRequestMessage(writer, id, body, key));
      runtime.outcome.mockImplementation(service.stewardRequestMessageOutcome);
      await render('steward-requests');
      await write('  Thursday  ');
    });

    it.each([
      null, { data: null, error: { code: 'PGRST001' } },
      { data: null, error: { message: '{' }, status: 200 },
      { data: { ...confirmed.data, requestId: 'request-2' }, error: null, status: 200 },
      { data: { ...confirmed.data, operationId: 'key-0' }, error: null, status: 200 },
      { data: confirmed.data, error: null, status: 202 },
      { data: confirmed.data, error: null, status: 204 },
      { data: null, error: refused, status: 201 },
      { data: confirmed.data, error: refused, status: 403 },
      { data: confirmed.data, error: null, status: 403 },
      { data: { ...confirmed.data, practice: true }, error: null },
    ])('keeps the draft for a contradictory or absent response: %j', async (response) => {
      rpc.mockResolvedValueOnce(response).mockResolvedValueOnce(confirmed);
      await press();
      expect(host.textContent).toContain(warning);
      expect(host.textContent).not.toContain('no longer yours');
      expect(box().value).toBe('  Thursday  ');
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(runtime.refresh).not.toHaveBeenCalled();
      await press();
      expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
      expect(box().value).toBe('');
    });

    it('retains the same attempt through Spanish warning, refusal and explicit confirmation', async () => {
      runtime.language = 'es';
      await reopen();
      rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ status: 403, data: null, error: refused }).mockResolvedValueOnce(confirmed);
      const send = () => clickLabel('Enviar mensaje a Ada');
      await send();
      expect(host.textContent).toContain('Mira en Mensajes antes de enviar de nuevo.');
      expect(rpc).toHaveBeenCalledTimes(1);
      await send();
      expect(host.textContent).toContain('No pudimos confirmar el envío de tu mensaje anterior.');
      expect(host.textContent).toContain('Esta solicitud ya no es tuya para responder.');
      expect(host.textContent).not.toContain('vuelve a enviar estas palabras');
      expect(host.querySelector('input')?.value).toBe('  Thursday  ');
      await send();
      expect(rpc.mock.calls).toEqual([rpc.mock.calls[0], rpc.mock.calls[0], rpc.mock.calls[0]]);
      expect(host.querySelector('input')?.value).toBe('');
      expect(runtime.refresh).toHaveBeenCalledTimes(1);
    });


    it('blocks another send after reopening before the first answer, even after an edit', async () => {
      let answer = () => {};
      rpc.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve({ data: null, error: null }); }))
        .mockResolvedValue(confirmed);
      await press();
      await reopen();
      await press();
      expect.soft(rpc).toHaveBeenCalledTimes(1);
      await write('Friday');
      await press();
      expect.soft(rpc).toHaveBeenCalledTimes(1);
      await act(async () => { answer(); });
      expect(box().value).toBe('Friday');
      expect(host.textContent).not.toContain(warning);
      await write('Thursday');
      expect(host.textContent).toContain(warning);
      expect(rpc).toHaveBeenCalledTimes(1);
      await press();
      expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
      expect(box().value).toBe('');
      expect(runtime.refresh).toHaveBeenCalledTimes(1);
    });

    it('keeps the unresolved key across empty input, reopening and retyping', async () => {
      rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(confirmed);
      await press();
      await write('');
      await reopen();
      expect(box().value).toBe('');
      expect(host.textContent).not.toContain(warning);
      await write('Thursday ');
      expect.soft(host.textContent).toContain(warning);
      expect(rpc).toHaveBeenCalledTimes(1);
      await press();
      expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
      expect(box().value).toBe('');
    });

    it.each<[Record<string, unknown>, string]>([
      [refused, 'This request is no longer yours to answer.'],
      [{ code: '42501', message: 'authentication required' }, 'The service refused this attempt.'],
    ])('keeps uncertainty alongside a later refusal: %s', async (error, line) => {
      rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ data: null, error, status: 403 }).mockResolvedValueOnce(confirmed);
      await press();
      await press();
      expect.soft(host.textContent).toContain(warning);
      expect.soft(host.textContent).toContain(line);
      expect.soft(host.textContent).not.toContain('send these words again');
      expect.soft(host.textContent).not.toContain('was not sent');
      await reopen();
      expect(host.textContent).toContain(warning);
      expect(box().value).toBe('  Thursday  ');
      expect(rpc).toHaveBeenCalledTimes(2);
      await press();
      expect(runtime.operationID).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain('Message sent.');
      expect(host.textContent).not.toContain(warning);
      expect(host.textContent).not.toContain(line);
    });

    it('keeps the earlier unresolved words separate through another send and a rolled-back retry', async () => {
      rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(confirmed)
        .mockResolvedValueOnce({ status: 500, data: null, error: timeout }).mockResolvedValueOnce(confirmed);
      await press();
      await write('Friday');
      await press();
      expect(box().value).toBe('');
      await reopen();
      await write('Thursday');
      expect.soft(host.textContent).toContain(warning);
      await press();
      expect.soft(host.textContent).toContain('The service is busy.');
      expect.soft(host.textContent).toContain(warning);
      expect(host.textContent).not.toContain('was not sent');
      await press();
      expect(runtime.message.mock.calls.map(call => call[3])).toEqual(['key-1', 'key-2', 'key-1', 'key-1']);
      expect(box().value).toBe('');
      expect(host.textContent).not.toContain(warning);
    });

    it('does not attach a delayed refusal to newer words', async () => {
      let answer = () => {};
      rpc.mockRejectedValueOnce(new Error('lost')).mockImplementationOnce(() => new Promise(resolve => {
        answer = () => resolve({ error: refused, status: 403, data: null });
      }));
      await press();
      await press();
      await write('Friday');
      await act(async () => { answer(); });
      expect(host.textContent).not.toContain('no longer yours');
      expect(host.textContent).not.toContain(warning);
      expect(box().value).toBe('Friday');
      await write('Thursday');
      expect(host.textContent).toContain(warning);
    });

    it('does not give a pending send or its late refusal to another person', async () => {
      let answer = () => {};
      rpc.mockImplementationOnce(() => new Promise(resolve => {
        answer = () => resolve({ error: refused, status: 403, data: null });
      })).mockResolvedValueOnce(confirmed);
      await press();
      runtime.userID = 'steward-2';
      await reopen();
      expect(box().value).toBe('');
      await write('Thursday');
      await act(async () => { answer(); });
      expect(host.textContent).not.toContain('no longer yours');
      expect(host.textContent).not.toContain(warning);
      await press();
      expect(runtime.message.mock.calls.map(call => call[3])).toEqual(['key-1', 'key-2']);
      expect(box().value).toBe('');
    });

    it('isolates requests while a reply is outstanding', async () => {
      let answer = () => {};
      rpc.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve(confirmed); }))
        .mockRejectedValueOnce(new Error('lost'));
      await press();
      page({ ...held, id: 'request-2' });
      await reopen();
      expect(box().value).toBe('');
      await write('Thursday');
      await press();
      await act(async () => { answer(); });
      expect(box().value).toBe('Thursday');
      expect(host.textContent).toContain(warning);
      expect(host.textContent).not.toContain('Message sent.');
      expect(runtime.refresh).not.toHaveBeenCalled();
      expect(runtime.message.mock.calls.map(call => call.slice(1))).toEqual([
        ['request-1', 'Thursday', 'key-1'], ['request-2', 'Thursday', 'key-2'],
      ]);
    });

    it.each<[number, Record<string, unknown>, Record<string, unknown> | null, boolean]>([
      [500, timeout, null, true],
      [504, timeout, null, false],
      [500, { ...timeout, message: 'timeout' }, null, false],
      [500, timeout, confirmed.data, false],
      [504, { code: '55P03' }, null, false],
      [504, { code: 'PGRST001' }, null, false],
    ])('distinguishes a proven rollback from an unanswered request: %i %j %j', async (status, error, data, rolledBack) => {
      rpc.mockResolvedValueOnce({ status, error, data });
      await press();
      expect(host.textContent).toContain(rolledBack ? 'The service is busy.' : warning);
      expect(host.textContent).not.toContain(rolledBack ? warning : 'The service is busy.');
      expect(box().value).toBe('  Thursday  ');
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(runtime.refresh).not.toHaveBeenCalled();
    });
  });

  it('says what a refusal and a failure are, once, and keeps the words', async () => {
    page();
    runtime.message.mockRejectedValue(new Error('no'));
    await render('steward-requests');
    await write('Hello');
    const failures = { refused: 'This request is no longer yours to answer.', failed: 'The message was not sent.' };
    for (const [outcome, line] of Object.entries(failures)) {
      runtime.outcome.mockReturnValue(outcome);
      await press();
      expect(host.textContent?.split(line)).toHaveLength(2);
      expect(box().value).toBe('Hello');
    }
  });

  it('drops the words at a sign-out', async () => {
    page();
    await render('steward-requests');
    await write('Something private');
    await act(async () => { root.render(null); });
    clearHeldDrafts();
    await render('steward-requests');
    expect(box().value).toBe('');
  });

  it('keeps a shared demo visitor\'s words on the phone', async () => {
    page();
    runtime.sharedDemoVisit = { key: 'visit' };
    await render('steward-requests');
    await write('Thursday works');
    await press();
    expect(runtime.message).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Practice only. The demo did not keep this.');
  });

  it('speaks Spanish', async () => {
    runtime.language = 'es';
    page();
    await render('steward-requests');
    expect(host.textContent).toContain('Escribe a este trabajador');
    expect(host.querySelector('input[aria-label="Mensaje para Ada"]')).not.toBeNull();
  });

  it('offers the chat right after the first message, before the list is read again', async () => {
    page({ ...held, conversationId: null });
    runtime.message.mockResolvedValue('T');
    await render('steward-requests');
    expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === 'Open chat')).toBe(false);
    await write('Hello');
    await press();
    expect(runtime.loadRequests).toHaveBeenCalledTimes(1);
    await clickLabel('Open the conversation with Ada');
    expect(runtime.push).toHaveBeenLastCalledWith('/conversation/T');
  });

  // The box goes with the request; what was typed for it does not.
  const again = async (row: object) => { page(row); await act(async () => { root.render(null); }); await render('steward-requests'); };
  const LEFT = {
    closed: 'This request was closed, so your message was not sent. Your words are below.',
    other: 'You cannot send from this request right now. Your words are below.',
    unanswered: 'We could not confirm that your message was sent. Look in Messages. Your words are below.',
  };

  it.each<[string, object, string]>([
    ['handed on', { ...held, heldByMe: undefined }, LEFT.other],
    ['closed', { ...held, heldByMe: undefined, status: 'closed' }, LEFT.closed],
  ])('keeps refused words readable after the list was read again: %s', async (_what, next, line) => {
    page();
    runtime.message.mockRejectedValue(new Error('no'));
    runtime.outcome.mockReturnValue('refused');
    await render('steward-requests');
    await write('Words worth keeping');
    await press();
    expect(host.textContent).toContain('Your words are still here.');
    await again(next);
    expect(box()).toBeNull();
    expect(host.textContent).toContain('Words worth keeping');
    expect(host.textContent).toContain(line);
    await clickLabel('Discard your message to Ada');
    expect(host.textContent).not.toContain('Words worth keeping');
    await again(held);
    expect(box().value).toBe('');
  });

  it('keeps typed words readable after the committee member closes the request', async () => {
    page();
    await render('steward-requests');
    await write('Words worth keeping');
    await again({ ...held, heldByMe: undefined, status: 'closed' });
    expect(host.textContent).toContain('Words worth keeping');
    expect(host.textContent).toContain(LEFT.closed);
  });

  it('keeps the warning after a lost answer while the held list cannot be read, and gives the box back with it', async () => {
    page();
    runtime.message.mockRejectedValue(new Error('no'));
    runtime.outcome.mockReturnValue('unconfirmed');
    await render('steward-requests');
    await write('Words worth keeping');
    await press();
    await again({ ...held, heldByMe: undefined });
    expect(host.textContent).toContain(LEFT.unanswered);
    expect(host.textContent).not.toContain('was not sent');
    expect(host.textContent).toContain('Words worth keeping');
    await again(held);
    expect(box().value).toBe('Words worth keeping');
    expect(host.textContent).toContain('Look in Messages before you send again.');
  });

  it('shows no box on a request this committee member does not hold, or one that is closed', async () => {
    for (const row of [{ ...held, heldByMe: undefined }, { ...held, status: 'closed' }]) {
      page(row);
      await render('steward-requests');
      expect(box()).toBeNull();
      await act(async () => { root.render(null); });
    }
  });
});

describe('native notice audience form', () => {
  beforeEach(() => { runtime.loadBroadcasts.mockResolvedValue(listPage([], 0, null)); });

  // #12816 (ios-steward-057): Broadcasts led with the full composer and a
  // disabled send. The sent list leads, and the composer waits behind New broadcast.
  it('opens on New broadcast above the sent list, and the composer opens when pressed', async () => {
    runtime.loadBroadcasts.mockResolvedValue(listPage([{ id: 'b-1', title: 'Fictional broadcast' }], 1, null));
    await render('steward-broadcasts', { openComposer: false });
    expect(host.querySelector('input[aria-label="Broadcast title"]')).toBeNull();
    expect(host.textContent).toContain('Fictional broadcast');
    const text = host.textContent ?? '';
    expect(text.indexOf('New broadcast')).toBeLessThan(text.indexOf('Fictional broadcast'));
    await clickLabel('New broadcast');
    expect(host.querySelector('input[aria-label="Broadcast title"]')).not.toBeNull();
    expect(host.textContent).toContain('Audience: Unit: Unit A');
  });

  it('names and sends to the actual granted unit', async () => {
    await render('steward-broadcasts');
    expect(runtime.loadAudiences).toHaveBeenCalledWith('chapter-a', 'steward', false);
    expect(host.textContent).toContain('Unit: Unit A');
    await fillNotice();
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });

  //  on #8713: a single-role account is offered no hat choice, so
  // chosenStaffRole stays null and its sole confirmed role is the desk role.
  it('loads and sends the granted unit for a single-role committee member with no chosen hat', async () => {
    runtime.role = null;
    await render('steward-broadcasts');
    expect(runtime.loadAudiences).toHaveBeenCalledWith('chapter-a', 'steward', false);
    expect(host.textContent).toContain('Unit: Unit A');
    await fillNotice();
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });

  it('loads no audience while a several-role account has not chosen a hat', async () => {
    runtime.role = null;
    runtime.authorizedRoles = ['steward', 'vp'];
    await render('steward-broadcasts');
    expect(runtime.loadAudiences).not.toHaveBeenCalledWith('chapter-a', 'steward', false);
    expect(runtime.send).not.toHaveBeenCalled();
  });

  it('preserves broad campaign publication for a leader', async () => {
    runtime.role = 'vp';
    const chapter = { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' };
    runtime.loadAudiences.mockResolvedValue([chapter]);
    await render('steward-broadcasts');
    expect(host.textContent).toContain('My campaign');
    await fillNotice();
    await clickLabel('Send notice');
    expect(runtime.send).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', chapter, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });

  it('disables sends while checking or missing a grant, then preserves text across an audience reload', async () => {
    let resolve!: (value: unknown[]) => void;
    runtime.loadAudiences.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render('steward-broadcasts');
    await fillNotice();
    expect(host.textContent).toContain('Checking notice audience');
    await clickLabel('Send notice');
    expect(runtime.send).not.toHaveBeenCalled();
    await act(async () => { resolve([]); });
    expect(host.textContent).toContain('No notice audience is available');
    await clickLabel('Send notice');
    expect(runtime.send).not.toHaveBeenCalled();
    await clickLabel('Reload audiences');
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });

  it('drops old campaign audience answers and draft text after switching campaigns', async () => {
    let resolve!: (value: unknown[]) => void;
    runtime.loadAudiences.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render('steward-broadcasts');
    await fillNotice();
    runtime.chapterID = 'chapter-b';
    runtime.loadAudiences.mockResolvedValue([{ ...unitAudience, chapterId: 'chapter-b', name: 'Unit B' }]);
    await render('steward-broadcasts');
    await act(async () => { resolve([unitAudience]); });
    expect(host.textContent).toContain('Unit: Unit B');
    expect(host.textContent).not.toContain('Unit: Unit A');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Broadcast title"]')?.value).toBe('');
    await clickLabel('Send unit notice');
    expect(runtime.send).not.toHaveBeenCalled();
  });

  it('requires a fresh audience after server revocation without retrying a broader send', async () => {
    runtime.send.mockRejectedValueOnce(Object.assign(new Error('Reload audiences before sending.'), { code: 'notice_audience_unavailable' }));
    await render('steward-broadcasts');
    await fillNotice();
    await clickLabel('Send unit notice');
    expect(host.textContent).toContain('Reload audiences before sending.');
    await clickLabel('Send notice');
    expect(runtime.send).toHaveBeenCalledTimes(1);
    await clickLabel('Reload audiences');
    await clickLabel('Unit: Unit A');
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenCalledTimes(2);
  });

  // #9117: the notice carries the language it is written in, starting at the
  // account's language, as the website's notice desk does.
  it('sends an English account notice as English unless Español is chosen', async () => {
    await render('steward-broadcasts');
    expect(host.textContent).toContain('Notice language');
    await fillNotice();
    await clickLabel('Español');
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', unitAudience, 'es', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
    await fillNotice();
    await clickLabel('Send unit notice');
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Unit meeting', 'For our unit', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });
});

// The audience controls and the recovery
// messages follow the member's saved language.
describe('native notice audience form in Spanish (ledger 207)', () => {
  const es = nativeUiText('es');
  beforeEach(() => {
    runtime.language = 'es';
    runtime.loadBroadcasts.mockResolvedValue(listPage([{ id: 'b-1', title: 'Reunión de la unidad', retracted: true }], 1, null));
  });

  it('shows the audience controls, the form and a retracted broadcast in Spanish', async () => {
    await render('steward-broadcasts');
    const text = host.textContent ?? '';
    expect(text).toContain('Los avisos sin leer aparecen en su Inicio.');
    expect(text).toContain(es('Retracted'));
    expect(text).toContain(es('Unit: {name}', { name: 'Unit A' }));
    expect(host.querySelector(`input[aria-label="${es('Broadcast title')}"]`)).toBeTruthy();
    expect(host.querySelector(`input[aria-label="${es('Broadcast message')}"]`)).toBeTruthy();
    expect(Array.from(host.querySelectorAll('button')).map((button) => button.textContent)).toContain(es('Send unit notice'));
    for (const english of ['Send a notice to the workers you can reach', 'Unit: Unit A', 'Send unit notice', 'Retracted']) expect(text).not.toContain(english);
  });

  it('says in Spanish when the audience is missing, could not be checked, or was revoked on send, and when a broadcast failed', async () => {
    runtime.loadAudiences.mockResolvedValueOnce([]);
    await render('steward-broadcasts');
    expect(host.textContent).toContain(es('No notice audience is available for this role. Ask your campaign chair to check your unit assignment.'));
    await clickLabel(es('Reload audiences'));
    await openComposerIfCollapsed();
    runtime.send.mockRejectedValueOnce(Object.assign(new Error('Your notice audience is unavailable. Reload audiences before sending.'), { code: 'notice_audience_unavailable' }));
    await fillNoticeIn(es('Broadcast title'), es('Broadcast message'));
    await clickLabel(es('Send unit notice'));
    expect(host.textContent).toContain(es('Your notice audience is unavailable. Reload audiences before sending.'));
    await clickLabel(es('Try again'));
    await clickLabel(es('Reload audiences'));
    await clickLabel(es('Unit: {name}', { name: 'Unit A' }));
    // A refusal the server answered (sendChapterBroadcast marks it, #9099
    // part 2); a send with no answer locks the notice instead.
    runtime.send.mockRejectedValueOnce(Object.assign(new Error('The broadcast was not sent. Try again.'), { serverAnswered: true }));
    await clickLabel(es('Send unit notice'));
    expect(host.textContent).toContain(es('The broadcast was not sent. Try again.'));
    runtime.loadAudiences.mockRejectedValueOnce(new Error('offline'));
    runtime.chapterID = 'chapter-b';
    await render('steward-broadcasts');
    expect(host.textContent).toContain(es('Your notice audience could not be checked.'));
    expect(host.textContent).not.toMatch(/notice audience|broadcast was not sent|Try again/u);
  });
});

// #9117: a Spanish-language officer's notice is stored as Spanish by default,
// and as English once the officer chooses English.
// #9609: the demo's Broadcasts list showed the same title several times with
// nothing to tell the copies apart. Each sent row now says when it went out,
// in the member's language, on the group clock of the zone module.
describe('sent broadcasts say when they were sent (#9609)', () => {
  const rows = [
    { id: 'b-1', title: 'Relief coverage notes are ready', publishedAt: '2026-11-13T19:00:00+00:00', retracted: false },
    { id: 'b-2', title: 'Relief coverage notes are ready', publishedAt: '2026-11-07T19:00:00+00:00', retracted: false },
    { id: 'b-3', title: 'Heat alert', publishedAt: '2026-07-01T13:05:00+00:00', retracted: true },
    { id: 'b-4', title: 'No stamp', publishedAt: null, retracted: false },
  ];
  beforeEach(() => { runtime.loadBroadcasts.mockResolvedValue(listPage(rows, 4, null)); });

  it('shows each row its own send date and time, with the zone named', async () => {
    await render('steward-broadcasts');
    const text = host.textContent ?? '';
    expect(text).toContain('Sent Nov 13, 2026, 2:00 PM EST');
    expect(text).toContain('Sent Nov 7, 2026, 2:00 PM EST');
    expect(text).toContain('Sent Jul 1, 2026, 9:05 AM EDT');
    expect(text.match(/Sent /gu)).toHaveLength(3);
  });

  // Sol on 90834b69: a stamp the formatter cannot read shows no bare "Sent",
  // and each label sits on its own row.
  it('puts each send time on its own row and shows no bare label for an unreadable stamp', async () => {
    runtime.loadBroadcasts.mockResolvedValue(listPage([
      ...rows.slice(0, 2),
      { id: 'b-5', title: 'Unreadable stamp', publishedAt: 'not-a-date', retracted: false },
    ], 3, null));
    await render('steward-broadcasts');
    // The row's heading is a leaf holding the title; its card is the parent.
    const card = (title: string, index = 0) => Array.from(host.querySelectorAll('div'))
      .filter((node) => node.children.length === 0 && node.textContent === title)[index]?.parentElement?.textContent ?? '';
    expect(card('Relief coverage notes are ready', 0)).toBe('Relief coverage notes are readySent Nov 13, 2026, 2:00 PM EST');
    expect(card('Relief coverage notes are ready', 1)).toBe('Relief coverage notes are readySent Nov 7, 2026, 2:00 PM EST');
    expect(card('Unreadable stamp')).toBe('Unreadable stamp');
    expect(host.textContent).not.toMatch(/Sent (?!Nov)/u);
  });

  it('writes the send date in Spanish for a Spanish-speaking worker', async () => {
    runtime.language = 'es';
    await render('steward-broadcasts');
    const text = host.textContent ?? '';
    expect(text).toContain('Enviado 13 nov 2026, 2:00 p. m. EST');
    expect(text).toContain('Enviado 7 nov 2026, 2:00 p. m. EST');
    expect(text).toContain('Enviado 1 jul 2026, 9:05 a. m. EDT');
    expect(text).not.toContain('Sent ');
  });
});

describe('native notice language (#9117)', () => {
  const es = nativeUiText('es');
  beforeEach(() => {
    runtime.language = 'es';
    runtime.loadBroadcasts.mockResolvedValue(listPage([], 0, null));
  });

  it('sends in Spanish by default for a Spanish account, and in English after choosing English', async () => {
    await render('steward-broadcasts');
    expect(host.textContent).toContain(es('Notice language'));
    await fillNoticeIn(es('Broadcast title'), es('Broadcast message'));
    await clickLabel(es('Send unit notice'));
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Reunión', 'Para la unidad', unitAudience, 'es', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
    await fillNoticeIn(es('Broadcast title'), es('Broadcast message'));
    await clickLabel('English');
    await clickLabel(es('Send unit notice'));
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Reunión', 'Para la unidad', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });

  it('keeps the chosen language after a failed send and returns to the account language on a new campaign', async () => {
    // A refusal the server answered (sendChapterBroadcast marks it, #9099
    // part 2); a send with no answer locks the notice instead.
    runtime.send.mockRejectedValueOnce(Object.assign(new Error('The broadcast was not sent. Try again.'), { serverAnswered: true }));
    await render('steward-broadcasts');
    await fillNoticeIn(es('Broadcast title'), es('Broadcast message'));
    await clickLabel('English');
    await clickLabel(es('Send unit notice'));
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Reunión', 'Para la unidad', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
    await clickLabel(es('Send unit notice'));
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Reunión', 'Para la unidad', unitAudience, 'en', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
    runtime.chapterID = 'chapter-b';
    runtime.loadAudiences.mockResolvedValue([{ ...unitAudience, chapterId: 'chapter-b' }]);
    await render('steward-broadcasts');
    await fillNoticeIn(es('Broadcast title'), es('Broadcast message'));
    await clickLabel(es('Send unit notice'));
    expect(runtime.send).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'Reunión', 'Para la unidad', { ...unitAudience, chapterId: 'chapter-b' }, 'es', 'draft-key', expect.objectContaining({ canPostOrganization: false, isCurrent: expect.any(Function) }), null);
  });
});

async function fillNoticeIn(titleLabel: string, messageLabel: string) {
  await act(async () => {
    for (const [label, value] of [[titleLabel, 'Reunión'], [messageLabel, 'Para la unidad']]) {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.value = value!;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
}

describe('committee member desk queue paging', () => {
  it.each([['en', 'Dismiss'], ['es', 'Descartar']])('dismisses a refused request without sending it again (%s)', async (language, dismiss) => {
    runtime.language = language;
    runtime.loadRequests.mockResolvedValue(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'requested' }], 1, null));
    runtime.triage.mockRejectedValueOnce(new Error('Fixture refusal'));
    await render('steward-requests');
    await clickLabel(language === 'es' ? 'Cerrar solicitud' : 'Close request');
    expect(host.textContent).toContain('Fixture refusal');
    await clickLabel(dismiss);
    expect(host.textContent).not.toContain('Fixture refusal');
    expect(runtime.triage).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['en', 'Showing 1 of 1,001 requests (open and closed)'],
    ['es', 'Mostrando 1 de 1.001 solicitudes (abiertas y cerradas)'],
  ])('names the all-status request total and groups counts in %s', async (lang, label) => {
    runtime.language = lang;
    runtime.loadRequests.mockResolvedValue(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'requested' }], 1001, null));
    await render('steward-requests');
    expect(host.textContent).toContain(label);
  });
  it.each(['en', 'es'])('hides the previous request footer during a campaign fetch in %s', async (lang) => {
    runtime.language = lang;
    let answer!: (page: ReturnType<typeof listPage>) => void;
    runtime.loadRequests
      .mockResolvedValueOnce(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'requested' }], 418, null))
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render('steward-requests');
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 1 de 418 solicitudes (abiertas y cerradas)' : 'Showing 1 of 418 requests (open and closed)');
    runtime.chapterID = 'chapter-b';
    await render('steward-requests');
    expect(host.textContent).toContain(lang === 'es' ? 'Cargando solicitudes de trabajadores' : 'Loading worker requests');
    expect(host.textContent).not.toContain('418');
    await act(async () => { answer(listPage([{ id: 'request-2', memberName: 'Other fictional worker', topic: 'Support', status: 'closed' }], 406, null)); });
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 1 de 406 solicitudes (abiertas y cerradas)' : 'Showing 1 of 406 requests (open and closed)');
  });
  it.each([
    ['no link', { alertId: null, alertOpen: false }, false],
    ['old server', {}, true],
    ['earlier linked attempt', { alertId: 'a1', alertOpen: true, createdAt: '2026-12-24T07:20:00Z' }, true],
    ['resolved link', { alertId: 'a1', alertOpen: false }, false],
    ['unreadable link', { alertId: 'a2', alertOpen: true }, false],
  ] as const)('keeps the open alert separate from the request status: %s (#15838)', async (_name, fields, marked) => {
    const createdAt = '2026-12-24T07:33:13Z';
    const row = { id: 'r1', userId: 'm1', memberName: 'Ada', status: 'requested', topic: '', createdAt, ...fields };
    runtime.loadRequests.mockResolvedValue(listPage([row], 1, null));
    runtime.loadAlerts.mockResolvedValue({ status: 'ready', alerts: [
      { id: 'a1', memberUserId: 'm1', memberLabel: 'Ada', scenario: 'unsafe_work', alertedAt: createdAt },
    ] });
    await render('steward-requests');
    const pills = Array.from(host.querySelectorAll('span'), (pill) => pill.textContent);
    expect(pills).toEqual(marked ? ['Urgent', 'Urgent', 'Requested'] : ['Urgent', 'Requested']);
    expect(host.querySelectorAll('button[aria-label="Open alert: Ada, Unsafe work"]')).toHaveLength(marked ? 2 : 1);
  });
  it('reads the open alerts again with every reading of the list (#15838)', async () => {
    const waiting = { id: 'request-1', memberName: 'Fictional worker', topic: 'Support', status: 'requested' };
    runtime.loadRequests.mockResolvedValue(listPage([waiting], 1, null));
    await render('steward-requests');
    const before = runtime.loadAlerts.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    runtime.loadAlerts.mockResolvedValue({ status: 'ready', alerts: [{ id: 'a1', memberUserId: 'm1', memberLabel: 'Rosa Delgado', scenario: 'unsafe_work', alertedAt: '2026-12-24T07:33:13+00:00' }] });
    await clickLabel('Close request');
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    expect(runtime.loadAlerts.mock.calls.length).toBeGreaterThan(before);
    expect(host.textContent).toContain('Rosa Delgado');
  });
  it.each(['en', 'es'])('keeps the confirmed request footer while refreshing after triage in %s', async (lang) => {
    runtime.language = lang;
    let answer!: (page: ReturnType<typeof listPage>) => void;
    runtime.loadRequests
      .mockResolvedValueOnce(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'requested' }], 418, null))
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render('steward-requests');
    await clickLabel(lang === 'es' ? 'Cerrar solicitud' : 'Close request');
    expect(host.textContent).toContain('Fictional Worker');
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 1 de 418 solicitudes (abiertas y cerradas)' : 'Showing 1 of 418 requests (open and closed)');
    await act(async () => { answer(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'closed' }], 418, null)); });
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 1 de 418 solicitudes (abiertas y cerradas)' : 'Showing 1 of 418 requests (open and closed)');
  });
  it.each(['en', 'es'])('keeps the all-status footer while another request page is pending in %s', async (lang) => {
    runtime.language = lang;
    let answer!: (page: ReturnType<typeof listPage>) => void;
    runtime.loadRequests
      .mockResolvedValueOnce(listPage([{ id: 'request-1', memberName: 'Fictional Worker', topic: 'Support', status: 'requested' }], 418, { id: 'request-1', createdAt: '2026-01-02T15:00:00Z' }))
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render('steward-requests');
    await clickLabel(lang === 'es' ? 'Cargar más' : 'Load more');
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 1 de 418 solicitudes (abiertas y cerradas)' : 'Showing 1 of 418 requests (open and closed)');
    await act(async () => { answer(listPage([{ id: 'request-2', memberName: 'Other fictional worker', topic: 'Support', status: 'closed' }], 418, null)); });
    expect(host.textContent).toContain(lang === 'es' ? 'Mostrando 2 de 418 solicitudes (abiertas y cerradas)' : 'Showing 2 of 418 requests (open and closed)');
  });
  // #16114: the server had acknowledged the request, the answer was lost, and
  // every further press was refused as past that step.
  describe.each<'en' | 'es'>(['en', 'es'])('a worker request whose answer was lost (%s)', (lang) => {
    const t = nativeUiText(lang);
    const request = (status: string) => listPage([{ id: 'request-1', memberName: 'Fictional worker', topic: 'Support', status }], 1, null);
    it.each<['acknowledge' | 'close', 'Acknowledge' | 'Close request', string]>([['acknowledge', 'Acknowledge', 'acknowledged'], ['close', 'Close request', 'closed'], ['acknowledge', 'Acknowledge', 'closed']])('%s: reads the request and says where it stands (%s, %s)', async (action, label, status) => {
      runtime.language = lang;
      runtime.loadRequests.mockResolvedValueOnce(request('requested')).mockResolvedValue(request(status));
      runtime.triage.mockRejectedValueOnce(new Error('That request was not acknowledged. Try again.'));
      runtime.requestStatus.mockResolvedValue(status);
      await render('steward-requests');
      await clickLabel(t(label));
      expect(runtime.triage).toHaveBeenCalledWith(expect.anything(), 'request-1', action);
      expect(runtime.requestStatus).toHaveBeenCalledWith('request-1');
      expect(host.textContent).toContain(t(status === 'closed' ? 'This request is closed.' : 'This request is acknowledged.'));
      expect(host.textContent).not.toContain('was not acknowledged');
      expect(host.querySelector(`button[aria-label="${t('Acknowledge')}"]`)).toBeNull();
      expect(runtime.triage).toHaveBeenCalledTimes(1);
    });
    it('says so when it could not be read, and settles on the next press', async () => {
      runtime.language = lang;
      runtime.loadRequests.mockResolvedValueOnce(request('requested')).mockResolvedValue(request('acknowledged'));
      runtime.triage.mockRejectedValue(new Error('That request was not acknowledged. Try again.'));
      runtime.requestStatus.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('acknowledged');
      await render('steward-requests');
      await clickLabel(t('Acknowledge'));
      const unread = t('We could not confirm that this request was acknowledged, and it could not be read. When you are connected, press Acknowledge again: nothing is done twice.');
      expect(host.textContent).toContain(unread);
      await clickLabel(t('Acknowledge'));
      expect(host.textContent).not.toContain(unread);
      expect(host.textContent).toContain(t('This request is acknowledged.'));
    });
    it('does not call a request acknowledged as closed', async () => {
      runtime.language = lang;
      runtime.loadRequests.mockResolvedValue(request('acknowledged'));
      runtime.triage.mockRejectedValueOnce(new Error('Fixture refusal'));
      runtime.requestStatus.mockResolvedValue('acknowledged');
      await render('steward-requests');
      await clickLabel(t('Close request'));
      expect(host.textContent).toContain('Fixture refusal');
      expect(host.textContent).not.toContain(t('This request is acknowledged.'));
    });
  });
  it('keeps the first issues when the next page fails, then opens the last issue', async () => {
    runtime.loadCases
      .mockResolvedValueOnce(listPage(
        [{ id: 'case-1', reference: 'C-1', title: 'First issue', status: 'active' }],
        101,
        { updatedAt: '2026-01-02T15:00:00Z', id: 'case-1' },
      ))
      .mockRejectedValueOnce(new Error('Your caseload did not load. Try again.'))
      .mockResolvedValueOnce(listPage(
        [{ id: 'case-101', reference: 'C-101', title: 'Final issue', status: 'active' }],
        null,
        null,
      ));
    await render('steward-caseload');
    expect(host.textContent).toContain('Showing 1 of 101');
    expect(host.textContent).toContain('First issue');
    await clickLabel('Load more');
    expect(host.textContent).toContain('First issue');
    expect(host.textContent).toContain('Your caseload did not load. Try again.');
    expect(runtime.loadCases).toHaveBeenLastCalledWith('steward-1', { updatedAt: '2026-01-02T15:00:00Z', id: 'case-1' });
    await clickLabel('Try again');
    expect(host.textContent).toContain('First issue');
    expect(host.textContent).toContain('Final issue');
    expect(host.textContent).toContain('Showing 2 of 101');
    expect(host.textContent).toContain('End of the list.');
    expect(host.textContent).not.toContain('Load more');
    // The row is named by its visible reference, title and status (#7816).
    await clickLabel('C-101, Final issue, Active');
    expect(runtime.push).toHaveBeenCalledWith('/issue/case-101');
  });

  it('drops the loaded page when the worn role or campaign changes', async () => {
    runtime.loadCases
      .mockResolvedValueOnce(listPage(
        [{ id: 'case-1', reference: 'C-1', title: 'First issue', status: 'active' }],
        1,
        null,
      ))
      .mockResolvedValueOnce(listPage(
        [{ id: 'case-b', reference: 'C-B', title: 'Other campaign', status: 'active' }],
        1,
        null,
      ));
    await render('steward-caseload');
    expect(host.textContent).toContain('First issue');
    runtime.chapterID = 'chapter-b';
    runtime.role = 'coordinator';
    await render('steward-caseload');
    expect(host.textContent).toContain('Other campaign');
    expect(host.textContent).not.toContain('First issue');
    expect(runtime.loadCases).toHaveBeenLastCalledWith('steward-1', null);
  });

  it('acknowledges the request that arrives on the page after the first 50', async () => {
    runtime.loadRequests
      .mockResolvedValueOnce(listPage(
        [{ id: 'request-1', memberName: 'Ada', topic: '', status: 'acknowledged' }],
        51,
        { createdAt: '2026-01-02T15:00:00Z', id: 'request-1' },
      ))
      .mockResolvedValueOnce(listPage(
        [{ id: 'request-51', memberName: 'Final worker', topic: 'Overtime', status: 'requested' }],
        null,
        null,
      ))
      .mockResolvedValue(listPage([], 0, null));
    await render('steward-requests');
    await clickLabel('Load more');
    expect(host.textContent).toContain('Final worker');
    expect(host.textContent).toContain('End of the list.');
    await clickLabel('Acknowledge');
    expect(runtime.triage).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'request-51', 'acknowledge');
  });

  it('starts review on the form that arrives after the first page', async () => {
    runtime.loadForms
      .mockResolvedValueOnce(listPage([formRow('form-1', 'Ada')], 51, { submittedAt: '2026-01-02T15:00:00Z', id: 'form-1' }))
      .mockResolvedValueOnce(listPage([formRow('form-51', 'Final person')], null, null))
      .mockResolvedValue(listPage([], 0, null));
    await render('steward-forms');
    await clickLabel('Load more');
    expect(host.textContent).toContain('Final person');
    await clickLabel('Review', 1);
    expect(host.textContent).toContain('A fictional schedule change');
    await clickLabel('Start review');
    expect(runtime.review).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'form-51', 'start', '', null);
  });

  it('shows the broadcast that arrives after the first 20', async () => {
    runtime.loadBroadcasts
      .mockResolvedValueOnce(listPage(
        [{ id: 'broadcast-1', title: 'First notice', retracted: false }],
        21,
        { publishedAt: '2026-01-02T15:00:00Z', id: 'broadcast-1' },
      ))
      .mockResolvedValueOnce(listPage(
        [{ id: 'broadcast-21', title: 'Final notice', retracted: false }],
        null,
        null,
      ));
    await render('steward-broadcasts');
    await clickLabel('Load more');
    expect(host.textContent).toContain('First notice');
    expect(host.textContent).toContain('Final notice');
    expect(host.textContent).toContain('Showing 2 of 21');
    expect(host.textContent).toContain('End of the list.');
    expect(runtime.loadBroadcasts).toHaveBeenLastCalledWith({ publishedAt: '2026-01-02T15:00:00Z', id: 'broadcast-1' });
  });
});

it.each<[NativeLanguage, string, string]>([
  ['en', 'Review', 'Submitted Jan 2, 2026, 8:45 PM GMT+5:45 · Jan 2, 2026, 7:00 AM PST'],
  ['es', 'Revisar', 'Enviado el 2 ene 2026, 8:45 p. m. GMT+5:45 · 2 ene 2026, 7:00 a. m. PST'],
])('shows group time in the review and its accessible name in %s', async (language, review, stamp) => {
  runtime.language = language;
  runtime.groupClock.mockResolvedValue({ data: {
    released: true, organization: { timeZone: 'America/New_York' },
    chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
    units: [{ unitId: 'filing-unit', chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'Asia/Kathmandu' },
  }, error: null });
  runtime.loadForms.mockResolvedValue(listPage([{ ...formRow('form-1', 'Ada'), group: { chapterId: 'chapter-a', unitId: 'filing-unit' } }], 1, null));
  await render('steward-forms');
  await act(async () => { await vi.dynamicImportSettled(); });
  const button = [...host.querySelectorAll('button')].find((item) => item.textContent === review);
  expect.soft(button?.getAttribute('aria-label')).toContain(stamp);
  await clickLabel(review);
  expect(host.textContent).toContain(stamp);
});

describe.each<'ios' | 'android'>(['ios', 'android'])('round 1 committee member recovery on %s', os => {
  beforeEach(() => { runtime.platform = os; });
  it.each<'en' | 'es'>(['en', 'es'])('keeps a refused filing disabled until its queue and detail refresh in %s', async language => {
    runtime.language = language;
    const approveLabel = nativeUiText(language)('Approve');
    const before = formRow('form-1', 'Ada');
    const after = { ...before, answers: { what: 'Current filing' } };
    runtime.loadForms.mockResolvedValueOnce(listPage([before], 1, null)).mockResolvedValue(listPage([after], 1, null));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form_changed_since_review'));
    await render('steward-forms'); await clickLabel(language === 'es' ? 'Revisar' : 'Review');
    runtime.proof = 'unavailable'; await clickLabel(approveLabel);
    const approve = host.querySelector<HTMLButtonElement>(`button[aria-label="${approveLabel}"]`);
    expect(approve?.disabled).toBe(true);
    expect(host.textContent).not.toContain(nativeUiText(language)('This filing changed after you opened it (it was resubmitted, or a co-signer joined or withdrew), so it was not approved. What is on file now is shown; review it again before approving.'));
    expect(host.textContent).toContain(nativeUiText(language)('This filing changed after you opened it, so it was not approved. Refresh it before reviewing again.'));
    await clickLabel(approveLabel); expect(runtime.review).toHaveBeenCalledTimes(1);
    const refresh = nativeUiText(language)('Refresh');
    expect([...host.querySelectorAll('button')].some(button => button.textContent === refresh)).toBe(true);
    runtime.proof = 'current';
    let finish!: (detail: unknown) => void;
    runtime.detail.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await clickLabel(refresh);
    expect([...host.querySelectorAll('button')].some(button => button.textContent === refresh)).toBe(true);
    expect(host.querySelector(`button[aria-label="${approveLabel}"]`)).toBeNull();
    const detail = { templateLabel: 'Workplace issue report', templateVersion: 1, submittedAt: '2026-01-02T15:00:00Z',
      lines: [{ key: 'what', label: 'What happened', value: 'Current filing' }], answersUnavailable: false, filingUnavailable: false,
      filerSigned: true, attachments: [], cosigners: [], cosignersUnavailable: false,
      expectation: { answers: after.answers, attachmentIds: [], cosignerIds: [] } };
    await act(async () => { finish(detail); });
    expect(host.textContent).toContain('Current filing');
    expect([...host.querySelectorAll('button')].some(button => button.textContent === refresh)).toBe(false);
    expect(host.querySelector<HTMLButtonElement>(`button[aria-label="${approveLabel}"]`)?.disabled).toBe(false);
    expect(runtime.review).toHaveBeenCalledTimes(1);
  });

  it.each<'normal' | 'failure'>(['normal', 'failure'])('generic reread keeps the loaded page and stops at its extent (%s)', async kind => {
    const row = (index: number) => ({ id: `request-${index}`, memberName: `Worker ${index}`, topic: 'Support', status: 'requested' });
    let readingAgain = false;
    runtime.loadRequests.mockImplementation(async (cursor: { id: string } | null) => {
      const page = cursor ? Number(cursor.id.split('-')[1]) + 1 : 0;
      if (readingAgain && (kind === 'failure' || page > 0)) throw new Error('Page unavailable');
      return listPage(Array.from({ length: Math.min(50, 151 - page) }, (_, index) => row(page + index)), 151,
        page + 50 < 151 ? { id: `request-${page + 49}`, createdAt: '2026-01-01' } : null);
    });
    await render('steward-requests');
    readingAgain = true;
    await clickLabel('Acknowledge');
    expect(host.textContent).toContain('Worker 49');
    expect(host.textContent).toContain('Showing 50 of 151');
    expect(runtime.loadRequests).toHaveBeenCalledTimes(2);
    expect(runtime.triage).toHaveBeenCalledTimes(1);
  });
});

describe('native forms review approval (#8728)', () => {
  const changed = {
    en: 'This filing changed after you opened it (it was resubmitted, or a co-signer joined or withdrew), so it was not approved. What is on file now is shown; review it again before approving.',
    es: 'Esta presentación cambió después de que la abriste (se volvió a enviar, o un cofirmante se unió o se retiró), así que no se aprobó. Se muestra lo que está guardado ahora; revísalo de nuevo antes de aprobar.',
  };

  it('uses Spanish field labels, choices and Boolean answers on screen', async () => {
    runtime.language = 'es';
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-es', 'Ada')], 1, null));
    runtime.detail.mockResolvedValue({
      ...(await runtime.detail()),
      lines: [
        { key: 'contact', label: 'May we contact you?', labelEs: '¿Podemos comunicarnos con usted?', value: true },
        { key: 'shared', label: 'Shared issue', labelEs: 'Asunto compartido', value: false },
        { key: 'relationship', label: 'Relationship', labelEs: 'Parentesco', value: 'parent', type: 'select',
          options: [{ value: 'parent', label: 'Parent', labelEs: 'Padre/madre' }] },
        { key: 'priority', label: 'Priority', labelEs: 'Prioridad', value: 1, type: 'select',
          options: [{ value: '1', label: 'Standard', labelEs: 'Normal' }, { value: 1, label: 'High', labelEs: 'Alta' }] },
        { key: 'days', label: 'Preferred telework days', labelEs: 'Días de teletrabajo preferidos', value: ['mon', 'custom'], type: 'multiselect',
          options: [{ value: 'mon', label: 'Mon', labelEs: 'Lun' }] },
      ],
    });
    await render('steward-forms');
    await clickLabel('Revisar');

    const lines = Array.from(host.querySelectorAll('div'), (node) => node.textContent);
    expect(lines).toEqual(expect.arrayContaining([
      '¿Podemos comunicarnos con usted?', 'Sí', 'Asunto compartido', 'No', 'Parentesco', 'Padre/madre',
      'Prioridad', 'Alta', 'Días de teletrabajo preferidos', 'Lun, custom',
    ]));
  });

  it('keeps an open sealed review and its note when the app language changes', async () => {
    const item: StewardFormReviewRow = { ...formRow('sealed-form', 'Ada'), protectedAnswers: true, answers: { sealed: true } };
    const shown = { dataVersion: 'stored-version', attachmentIds: ['file-1'], cosignerIds: [] };
    runtime.loadForms.mockResolvedValue(listPage([item], 1, null));
    runtime.detail.mockResolvedValue({
      ...(await runtime.detail()),
      lines: [
        { key: 'start', label: 'Start date', labelEs: 'Fecha de inicio', value: '2026-09-17', type: 'date' },
        { key: 'end', label: 'End date', labelEs: 'Fecha de fin', value: '2026-09-17T00:00:00Z', type: 'date' },
      ],
      expectation: shown,
    });
    runtime.detail.mockClear();
    await render('steward-forms');
    await clickLabel('Review');
    expect(host.textContent).toContain('Start dateSep 17, 2026');
    const note = host.querySelector<HTMLInputElement>('input[aria-label="Note for the worker"]')!;
    await act(async () => {
      note.value = 'Keep this review note';
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    runtime.language = 'es';
    await render('steward-forms');

    expect(runtime.detail).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Fecha de inicio17 sept 2026');
    expect(host.textContent).toContain('Fecha de fin2026-09-17T00:00:00Z');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Nota para el trabajador"]')?.value).toBe('Keep this review note');
    await clickLabel('Aprobar');
    expect(runtime.review).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), item.id, 'approve', 'Keep this review note', shown);
  });

  it('approves with what the review showed, including the co-signers', async () => {
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada')], 1, null));
    const shown = { answers: { what: 'A fictional schedule change' }, attachmentIds: ['file-1'], cosignerIds: ['cosigner-1'] };
    runtime.detail.mockResolvedValue({
      ...(await runtime.detail()),
      cosigners: [{ id: 'cosigner-1', name: 'Naomi Brooks' }],
      expectation: shown,
    });
    await render('steward-forms');
    await clickLabel('Review');
    expect(host.textContent).toContain('Co-signed by Naomi Brooks.');
    await clickLabel('Approve');
    expect(runtime.review).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'form-1', 'approve', '', shown);
  });

  it.each<NativeLanguage>(['en', 'es'])('shows the stored form and says why in %s when the filing changed, approving nothing', async (lang) => {
    runtime.language = lang;
    const before = formRow('form-1', 'Ada');
    const after = { ...before, answers: { what: 'The resubmitted schedule change' } };
    runtime.loadForms
      .mockResolvedValueOnce(listPage([before], 1, null))
      .mockResolvedValue(listPage([after], 1, null));
    runtime.detail.mockImplementation(async (item: StewardFormReviewRow) => ({
      templateLabel: 'Workplace issue report', templateVersion: 1, submittedAt: '2026-01-02T15:00:00Z',
      lines: [{ key: 'what', label: 'What happened', value: String(item.answers.what) }],
      answersUnavailable: false, filingUnavailable: false, filerSigned: true, attachments: [],
      cosigners: [], cosignersUnavailable: false,
      expectation: { answers: item.answers, attachmentIds: [], cosignerIds: [] },
    }));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form-changed-since-review'));
    await render('steward-forms');
    await clickLabel(lang === 'es' ? 'Revisar' : 'Review');
    expect(host.textContent).toContain('A fictional schedule change');
    await clickLabel(lang === 'es' ? 'Aprobar' : 'Approve');
    expect(runtime.review).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(changed[lang]);
    expect(host.textContent).toContain('The resubmitted schedule change');
    expect(host.textContent).not.toContain('A fictional schedule change');
    expect(runtime.detail).toHaveBeenLastCalledWith(after, false, expect.anything());
  });
});

// #9158: on both phones a return the server refused (the member already had a
// draft of the form open) left the form In review with only a generic line at
// the top of the list, off screen on the iPhone. The refusal says why, inside
// the open review beside its buttons, and offers no retry that cannot work.
// F7, December 24, 2026: a returned or approved form left the list without a word.
describe('native forms review, what became of a finished form', () => {
  it.each<['en' | 'es', 'Return with note' | 'Approve', string, string]>([
    ['en', 'Return with note', 'Please add the date.', 'The form is back with Bea, with your note. They can change it and send it again.'],
    ['es', 'Return with note', 'Please add the date.', 'El formulario volvió a Bea, con tu nota. Puede cambiarlo y enviarlo de nuevo.'],
    ['en', 'Approve', '', 'Bea’s form is approved.'],
    ['es', 'Approve', '', 'El formulario de Bea está aprobado.'],
  ])('says it in %s where the form stood (%s)', async (lang, action, note, words) => {
    runtime.language = lang;
    const t = nativeUiText(lang);
    const [ada, bea, cleo] = [formRow('form-1', 'Ada'), { ...formRow('form-2', 'Bea'), userID: 'member-2' }, { ...formRow('form-3', 'Cleo'), userID: 'member-3' }];
    runtime.loadForms.mockResolvedValueOnce(listPage([ada, bea, cleo], 3, null)).mockResolvedValue(listPage([ada, cleo], 2, null));
    runtime.review.mockResolvedValueOnce(undefined);
    await render('steward-forms');
    const buttons = () => Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === t('Review'));
    await act(async () => { buttons()[1]!.click(); });
    if (note) await act(async () => {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${t('Note for the worker')}"]`)!;
      input.value = note;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickLabel(t(action));
    const text = host.textContent ?? '';
    expect(text).toContain(words);
    expect(text.indexOf(words)).toBeGreaterThan(text.indexOf('Ada'));
    expect(text.indexOf(words)).toBeLessThan(text.indexOf('Cleo'));
    expect(buttons()).toHaveLength(2);
    // Drawn with the member's name; said without it.
    const { AccessibilityInfo } = await import('react-native');
    const said = () => vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.map(([line]) => line);
    await vi.waitFor(() => expect(said()).toContain(words.replace('Bea', t('this person'))));
    expect(said().filter((line) => line.includes('Bea'))).toEqual([]);
  });

  it.each([false, true])('reveals the folded review result unless focus moved after Approve (moved: %s)', async (moved) => {
    const [ada, bea] = [formRow('form-1', 'Ada'), { ...formRow('form-2', 'Bea'), userID: 'member-2' }];
    runtime.loadForms.mockResolvedValueOnce(listPage([ada, bea], 2, null)).mockResolvedValue(listPage([ada], 1, null));
    let finish!: () => void;
    runtime.review.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const bringIntoView = vi.fn<KeyboardReveal['bringIntoView']>();
    const page: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView };
    await act(async () => { root.render(createElement(RevealContext.Provider, { value: page }, createElement(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }))); });
    await clickLabel('Review', 1);
    bringIntoView.mockClear();
    let focus = 'old note';
    Object.assign(TextInput, { State: { currentlyFocusedInput: () => focus } });
    try {
      await clickLabel('Approve');
      if (moved) focus = 'another field';
      await act(async () => { finish(); });
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 40); }); });
      expect(host.textContent).toContain('Bea’s form is approved.');
      expect(bringIntoView).toHaveBeenCalledTimes(moved ? 0 : 1);
    } finally {
      Reflect.deleteProperty(TextInput, 'State');
    }
  });

  it('is gone after a change of campaign and back', async () => {
    const ada = formRow('form-1', 'Ada');
    runtime.loadForms.mockResolvedValueOnce(listPage([ada], 1, null)).mockResolvedValue(listPage([], 0, null));
    runtime.review.mockResolvedValueOnce(undefined);
    await render('steward-forms');
    await clickLabel('Review');
    await clickLabel('Approve');
    expect(host.textContent).toContain('Ada’s form is approved.');
    runtime.chapterID = 'chapter-b';
    await render('steward-forms');
    expect(host.textContent).not.toContain('Ada’s form is approved.');
    runtime.chapterID = 'chapter-a';
    await render('steward-forms');
    expect(host.textContent).not.toContain('Ada’s form is approved.');
  });
});

describe('native forms review, a refused return (#9158)', () => {
  const blocked = {
    en: 'This worker already has a draft of this form open, so it was not returned. Approve it, or ask them to finish that draft first.',
    es: 'Este trabajador ya tiene abierto un borrador de este formulario, así que no se devolvió. Apruébalo o pídele que primero termine ese borrador.',
  };

  it.each<'en' | 'es'>(['en', 'es'])('says why in %s inside the open review, returning nothing', async (lang) => {
    runtime.language = lang;
    const t = nativeUiText(lang);
    const noteSelector = `input[aria-label="${t('Note for the worker')}"]`;
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada'), formRow('form-2', 'Bea')], 2, null));
    runtime.review.mockRejectedValueOnce(new runtime.ReturnBlocked('form-return-blocked-by-open-draft'));
    await render('steward-forms');
    await clickLabel(lang === 'es' ? 'Revisar' : 'Review');
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>(noteSelector)!;
      input.value = 'Please add the date.';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickLabel(t('Return with note'));
    expect(runtime.review).toHaveBeenCalledTimes(1);
    expect(runtime.review).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'form-1', 'return', 'Please add the date.', null);
    const text = host.textContent ?? '';
    expect(text).toContain(blocked[lang]);
    expect(text).not.toContain('That form was not updated');
    // Inside Ada's open review, after its note and before Bea's card.
    expect(text.indexOf(blocked[lang])).toBeGreaterThan(text.indexOf('Ada'));
    expect(text.indexOf(blocked[lang])).toBeLessThan(text.indexOf('Bea'));
    expect(host.querySelector<HTMLInputElement>(noteSelector)?.value).toBe('Please add the date.');
    expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === t('Try again'))).toBe(false);
  });

  // #9199 F1 and F2: a refusal is about the form it came from. While an
  // action is pending no other review opens, so its reply lands in its own
  // review; no failure is ever dropped, and one whose review is gone shows at
  // the top with the member named.
  function adaAndBea() {
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada'), { ...formRow('form-2', 'Bea'), userID: 'member-2' }], 2, null));
  }

  async function returnAda() {
    await render('steward-forms');
    await clickLabel('Review');
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>('input[aria-label="Note for the worker"]')!;
      input.value = 'Please add the date.';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickLabel('Return with note');
  }

  function reviewButton() {
    return Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Review');
  }

  function openReviewText() {
    return host.querySelector<HTMLInputElement>('input[aria-label="Note for the worker"]')!.parentElement!.textContent ?? '';
  }

  it('keeps Ada\'s refusal out of Bea\'s review once Bea is opened', async () => {
    adaAndBea();
    runtime.review.mockRejectedValueOnce(new runtime.ReturnBlocked('form-return-blocked-by-open-draft'));
    await returnAda();
    expect(openReviewText()).toContain(blocked.en);
    await clickLabel('Review');
    expect(runtime.review).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Note for the worker"]')?.value).toBe('');
    expect(openReviewText()).not.toContain(blocked.en);
  });

  it('opens no other review while a return is pending, so its refusal lands in Ada\'s review', async () => {
    adaAndBea();
    let reject!: (reason: unknown) => void;
    runtime.review.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    await returnAda();
    expect(reviewButton()?.disabled).toBe(true);
    await clickLabel('Review');
    expect(host.querySelectorAll('input[aria-label="Note for the worker"]')).toHaveLength(1);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Note for the worker"]')?.value).toBe('Please add the date.');
    await act(async () => { reject(new runtime.ReturnBlocked('form-return-blocked-by-open-draft')); });
    expect(runtime.review).toHaveBeenCalledTimes(1);
    const text = host.textContent ?? '';
    expect(openReviewText()).toContain(blocked.en);
    expect(text.indexOf(blocked.en)).toBeGreaterThan(text.indexOf('Ada'));
    expect(text.indexOf(blocked.en)).toBeLessThan(text.indexOf('Bea'));
    expect(reviewButton()?.disabled).toBe(false);
  });

  it('opens no other review while a return is pending, so its success cannot close Bea\'s review (#9200 on the phone)', async () => {
    adaAndBea();
    let resolve!: (value: unknown) => void;
    runtime.review.mockReturnValueOnce(new Promise((ok) => { resolve = ok; }));
    await returnAda();
    expect(reviewButton()?.disabled).toBe(true);
    await act(async () => { resolve(undefined); });
    expect(runtime.review).toHaveBeenCalledTimes(1);
    expect(host.querySelector('input[aria-label="Note for the worker"]')).toBeNull();
    expect(reviewButton()?.disabled).toBe(false);
  });

  it('names the worker when a refusal\'s review left the list', async () => {
    const bea = { ...formRow('form-2', 'Bea'), userID: 'member-2' };
    runtime.loadForms.mockResolvedValueOnce(listPage([formRow('form-1', 'Ada'), bea], 2, null))
      .mockResolvedValueOnce(listPage([bea], 1, null));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form-changed-since-review'));
    await render('steward-forms');
    await clickLabel('Review');
    await clickLabel('Approve');
    const text = host.textContent ?? '';
    expect(text).toContain("Ada's form: This filing changed after you opened it");
    expect(text.indexOf('This filing changed')).toBeLessThan(text.indexOf('Bea'));
  });
});

// #8739: the refusal recovery keeps a review opened past the
// first page, and the co-signer lines are in the Spanish catalogue.
describe('native forms review, stage 187', () => {
  const detailFor = (item: StewardFormReviewRow) => ({
    templateLabel: 'Workplace issue report', templateBuiltIn: true, templateVersion: 1, submittedAt: '2026-01-02T15:00:00Z',
    lines: [{ key: 'what', label: 'What happened', value: String(item.answers.what) }],
    answersUnavailable: false, filingUnavailable: false, filerSigned: true, attachments: [],
    cosigners: [], cosignersUnavailable: false,
    expectation: { answers: item.answers, attachmentIds: [], cosignerIds: [] },
  });

  it('keeps a review opened past the first page open on its re-read row after a refusal', async () => {
    const first = formRow('form-1', 'Ada');
    const before = formRow('form-51', 'Final person');
    const after = { ...before, answers: { what: 'The resubmitted schedule change' } };
    const cursor = { submittedAt: '2026-01-02T15:00:00Z', id: 'form-1' };
    runtime.loadForms
      .mockResolvedValueOnce(listPage([first], 51, cursor))
      .mockResolvedValueOnce(listPage([before], null, null))
      .mockResolvedValueOnce(listPage([first], 51, cursor))
      .mockResolvedValueOnce(listPage([after], null, null));
    runtime.detail.mockImplementation(async (item: StewardFormReviewRow) => detailFor(item));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form-changed-since-review'));
    await render('steward-forms');
    await clickLabel('Load more');
    await clickLabel('Review', 1);
    expect(host.textContent).toContain('A fictional schedule change');
    await clickLabel('Approve');
    expect(runtime.review).toHaveBeenCalledTimes(1);
    expect(runtime.loadForms).toHaveBeenLastCalledWith(cursor);
    expect(host.textContent).toContain('Final person');
    expect(host.textContent).toContain('The resubmitted schedule change');
    expect(host.textContent).not.toContain('A fictional schedule change');
    expect(runtime.detail).toHaveBeenLastCalledWith(after, false, expect.anything());
  });

  // A resubmitted form sorts later, past the rows
  // loaded before the refusal, and the re-read still reaches it.
  it('keeps the review open when the resubmitted form moved past the loaded rows', async () => {
    const first = formRow('form-1', 'Ada');
    const before = formRow('form-51', 'Final person');
    const other = formRow('form-60', 'Other person');
    const after = { ...before, answers: { what: 'The resubmitted schedule change' } };
    const c1 = { submittedAt: '2026-01-02T15:00:00Z', id: 'form-1' };
    const c2 = { submittedAt: '2026-01-03T15:00:00Z', id: 'form-60' };
    runtime.loadForms
      .mockResolvedValueOnce(listPage([first], 51, c1))
      .mockResolvedValueOnce(listPage([before], null, null))
      .mockResolvedValueOnce(listPage([first], 51, c1))
      .mockResolvedValueOnce(listPage([other], null, c2))
      .mockResolvedValueOnce(listPage([after], null, null));
    runtime.detail.mockImplementation(async (item: StewardFormReviewRow) => detailFor(item));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form-changed-since-review'));
    await render('steward-forms');
    await clickLabel('Load more');
    await clickLabel('Review', 1);
    await clickLabel('Approve');
    expect(runtime.loadForms).toHaveBeenLastCalledWith(c2);
    expect(host.textContent).toContain('Other person');
    expect(host.textContent).toContain('The resubmitted schedule change');
    expect(runtime.detail).toHaveBeenLastCalledWith(after, false, expect.anything());
  });

  it('runs the failed re-read again from the footer after a refusal', async () => {
    const first = formRow('form-1', 'Ada');
    const before = formRow('form-51', 'Final person');
    const after = { ...before, answers: { what: 'The resubmitted schedule change' } };
    const cursor = { submittedAt: '2026-01-02T15:00:00Z', id: 'form-1' };
    runtime.loadForms
      .mockResolvedValueOnce(listPage([first], 51, cursor))
      .mockResolvedValueOnce(listPage([before], null, null))
      .mockRejectedValueOnce(new Error('The forms list did not load.'))
      .mockResolvedValueOnce(listPage([first], 51, cursor))
      .mockResolvedValueOnce(listPage([after], null, null));
    runtime.detail.mockImplementation(async (item: StewardFormReviewRow) => detailFor(item));
    runtime.review.mockRejectedValueOnce(new runtime.Changed('form-changed-since-review'));
    await render('steward-forms');
    await clickLabel('Load more');
    await clickLabel('Review', 1);
    await clickLabel('Approve');
    expect(host.textContent).toContain('The forms list did not load.');
    expect(runtime.loadForms).toHaveBeenCalledTimes(3);
    // The refusal sits inside the open review with no retry of its own
    // (#9158), so the footer's re-read is the only Try again.
    expect(Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === 'Try again')).toHaveLength(1);
    await clickLabel('Try again');
    expect(runtime.loadForms).toHaveBeenCalledTimes(5);
    expect(runtime.loadForms).toHaveBeenLastCalledWith(cursor);
    expect(host.textContent).toContain('The resubmitted schedule change');
    expect(host.textContent).not.toContain('The forms list did not load.');
  });

  it('shows the co-signer line and the co-signer read failure in Spanish', async () => {
    runtime.language = 'es';
    runtime.loadForms.mockResolvedValue(listPage([formRow('form-1', 'Ada')], 1, null));
    runtime.detail.mockResolvedValue({ ...detailFor(formRow('form-1', 'Ada')), cosigners: [{ id: 'cosigner-1', name: 'Naomi Brooks' }] });
    runtime.block.mockImplementation((t) => t('The co-signers could not be read right now, so this form cannot be approved.'));
    await render('steward-forms');
    expect(host.textContent).toContain('Reporte de asunto laboral');
    await clickLabel('Revisar');
    expect(host.textContent).toContain('Cofirmado por Naomi Brooks.');
    expect(host.textContent).toContain('No se pudieron leer los cofirmantes en este momento, así que este formulario no se puede aprobar.');
    expect(host.textContent).not.toContain('Co-signed by');
  });
});
