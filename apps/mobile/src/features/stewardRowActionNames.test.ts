import { stubSessionWriter } from '../testing/stubSessionWriter';
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
// The open alerts above the list have their own test (stewardAlerts.screen.test.tsx).
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('./StewardAlerts', () => ({ useStewardAlerts: () => ({ status: 'off', alerts: [], retry: () => undefined }), StewardAlertsAboveRequests: () => null, RequestAlertMark: () => null, OpenStewardAlertButton: () => null }));
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null, captureSessionWriter: () => stubSessionWriter(() => null) }));
// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StewardFormReviewRow, StewardRequestRow } from '../services/stewardDeskSections';

const runtime = vi.hoisted(() => ({
  userID: 'steward-1',
  language: 'en' as 'en' | 'es',
  role: 'steward' as string | null,
  chapterID: 'chapter-a',
  loadCases: vi.fn(),
  loadRequests: vi.fn(),
  loadForms: vi.fn(),
  loadBroadcasts: vi.fn(),
  triage: vi.fn(),
  review: vi.fn(),
  send: vi.fn(),
  detail: vi.fn(),
  push: vi.fn(),
}));

vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated', session: { user: { id: runtime.userID } }, organizationID: 'org',
    dashboard: { member: { id: runtime.userID } },
    memberLanguage: runtime.language,
    chosenStaffRole: runtime.role,
    chapterMemberships: [{ chapterID: runtime.chapterID, selected: true }],
  }) };
});
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({
    primary: '#4c1d4e', mutedForeground: '#5c4a3a', foreground: '#24160f', input: '#fffaf3',
    border: '#c4b2a1', destructive: '#8f1d1d', appearance: 'light',
  }),
}));
type MemberSwitches = typeof import('../services/memberSwitches');
vi.mock('../services/memberSwitches', async (original) => ({ ...await original<MemberSwitches>(), useMemberOrganizationSwitchRead: (key: string) => key === 'features.cases.shut_off_and_legal_threat' }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => {}, success: async () => {} } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: runtime.push }), useFocusEffect: () => undefined }));
vi.mock('../services/stewardDeskSections', () => ({
  loadStewardCaseload: runtime.loadCases,
  loadStewardRequests: runtime.loadRequests,
  loadStewardFormsForReview: runtime.loadForms,
  loadStewardBroadcasts: runtime.loadBroadcasts,
  triageStewardRequest: runtime.triage,
  sendStewardRequestMessage: vi.fn(),
  reviewStewardForm: runtime.review,
  sendChapterBroadcast: runtime.send,
}));
vi.mock('../services/stewardFormReview', async () => ({
  loadStewardFormReviewDetail: runtime.detail,
  formatFormSubmittedAt: (value: string | null) => `Submitted ${value ?? 'at an unrecorded time'} ET`,
  stewardFormApprovalBlock: () => null,
  stewardFormSignatureLines: () => [],
  isAppTemplateTitle: (await vi.importActual<typeof import('../services/stewardFormReview')>('../services/stewardFormReview')).isAppTemplateTitle,
}));
vi.mock('react-native', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
    View: text,
    Text: text,
    TextInput: ({ accessibilityLabel }: { accessibilityLabel?: string }) => h('input', { 'aria-label': accessibilityLabel }),
    Pressable: ({ children, onPress, accessibilityLabel }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string }) => (
      h('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel }, children)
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
    StatusPill: ({ label, tone }: { label: string; tone?: string }) => h('span', { 'data-tone': tone }, label),
    // Names and colours are read here, not speech.
    useOutcomeAnnouncement: () => {},
  };
});

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { stewardFormName } from './stewardRowActionNames';

let root: Root;
let host: HTMLDivElement;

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
    templateVersion: 1,
    submittedAt: '2026-01-02T15:00:00Z',
    status: 'submitted',
    answers: { what: 'A fictional schedule change' },
    protectedAnswers: false,
    answersHidden: false,
  };
}

async function render(featureKey: 'steward-caseload' | 'steward-requests' | 'steward-forms' | 'steward-broadcasts') {
  await act(async () => { root.render(createElement(StewardDeskSectionsScreen, { featureKey })); });
}

async function clickLabel(label: string, index = 0) {
  const buttons = Array.from(host.querySelectorAll('button')).filter((item) => item.getAttribute('aria-label') === label || item.textContent === label);
  const button = buttons[index];
  expect(button, label).toBeTruthy();
  await act(async () => { button?.click(); });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  runtime.userID = 'steward-1';
  runtime.language = 'en';
  runtime.role = 'steward';
  runtime.chapterID = 'chapter-a';
  runtime.loadCases.mockReset();
  runtime.loadRequests.mockReset();
  runtime.loadForms.mockReset();
  runtime.loadBroadcasts.mockReset();
  runtime.triage.mockReset().mockResolvedValue(undefined);
  runtime.review.mockReset().mockResolvedValue(undefined);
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
    expectation: { answers: {}, attachmentIds: [], cosignerIds: [] },
  });
  runtime.push.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

// A11Y-UG-NATIVE-STEWARD-ROW-ACTIONS-OMIT-TARGET-20261109: two
// requests and two forms, two of each from one fictional Tamarack member.
// Every repeated button gets its visible action text first, then the member
// and record, and acting on one named record reaches only that record.

function request(id: string, memberName: string, topic: string, status = 'requested'): StewardRequestRow {
  return { id, memberName, topic, status, createdAt: null };
}

function form(id: string, memberName: string, templateLabel: string, submittedAt: string): StewardFormReviewRow {
  return { ...formRow(id, memberName), templateLabel, submittedAt };
}

function buttonNames(): string[] {
  return Array.from(host.querySelectorAll('button')).map((item) => item.getAttribute('aria-label') ?? '');
}

function visibleLabels(): string[] {
  return Array.from(host.querySelectorAll('button')).map((item) => item.textContent ?? '');
}

// Ledger 1034: the registry's Spanish name wins; otherwise a built-in title is
// named in Spanish unless the registry said the form is an organization's own.
it.each<[boolean | null | undefined, string]>([
  [true, 'Reporte de asunto laboral'], [false, 'Workplace issue report'], [undefined, 'Reporte de asunto laboral'], [null, 'Reporte de asunto laboral'],
])('names a form titled like a built-in with the registry mark %s', (mark, spanish) => {
  expect(stewardFormName('Workplace issue report', undefined, 'es', mark)).toBe(spanish);
  expect(stewardFormName('Workplace issue report', 'Reporte de asunto', 'es', mark)).toBe('Reporte de asunto');
  expect(stewardFormName('Workplace issue report', undefined, 'en', mark)).toBe('Workplace issue report');
  expect(stewardFormName('Weekend coverage', undefined, 'es', mark)).toBe('Weekend coverage');
});

describe('committee member request and form buttons name their target', () => {
  it('shows the request time once, omitting it when the record has no date', async () => {
    runtime.loadRequests.mockResolvedValue(listPage([
      { ...request('request-1', 'Marcus Greene', 'Schedule change'), createdAt: '2026-11-18T15:47:10Z' },
      request('request-2', 'Priya Natarajan', 'Overtime posting'),
    ], 2, null));
    await render('steward-requests');
    expect(host.textContent?.match(/Requested Nov 18, 2026,/g)).toHaveLength(1);
  });

  it('names each Acknowledge and Close request with the worker and topic and triages only that request', async () => {
    runtime.loadRequests.mockResolvedValue(listPage([
      request('request-1', 'Marcus Greene', 'Schedule change'),
      request('request-2', 'Marcus Greene', 'Overtime posting', 'acknowledged'),
      request('request-3', 'Priya Natarajan', 'Schedule change'),
    ], 3, null));
    await render('steward-requests');
    expect(visibleLabels().filter((label) => label === 'Acknowledge' || label === 'Close request')).toEqual([
      'Acknowledge', 'Close request', 'Close request', 'Acknowledge', 'Close request',
    ]);
    const names = buttonNames().filter((name) => name.startsWith('Acknowledge') || name.startsWith('Close'));
    expect(names).toEqual([
      'Acknowledge request from Marcus Greene: Schedule change',
      'Close request from Marcus Greene: Schedule change',
      'Close request from Marcus Greene: Overtime posting',
      'Acknowledge request from Priya Natarajan: Schedule change',
      'Close request from Priya Natarajan: Schedule change',
    ]);
    expect(new Set(names).size).toBe(names.length);
    await clickLabel('Close request from Marcus Greene: Overtime posting');
    expect(runtime.triage).toHaveBeenCalledTimes(1);
    expect(runtime.triage).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'request-2', 'close');
  });

  // #11607: the topic is the rights lesson's app-owned label. A Spanish
  // reader sees it, and hears it in the action names, in Spanish; the legal
  // terms of art stay as they are, and other topics keep their words.
  it('shows app-owned lesson topics in the reader\'s language and keeps other topics as written', async () => {
    runtime.language = 'es';
    runtime.loadRequests.mockResolvedValue(listPage([
      request('request-1', 'Lucia Rosario', 'Safety'),
      request('request-2', 'Duc Castro', 'Harassment', 'closed'),
      request('request-3', 'Damian Vasquez', 'PIP / Accuracy Notice', 'acknowledged'),
      request('request-4', 'Latoya McKenna', 'Loudermill'),
      request('request-5', 'Marcus Greene', 'Schedule change'),
    ], 5, null));
    await render('steward-requests');
    const text = host.textContent ?? '';
    for (const topic of ['Seguridad', 'Acoso', 'PIP / Aviso de exactitud', 'Loudermill', 'Schedule change']) expect(text).toContain(topic);
    for (const topic of ['Safety', 'Harassment', 'PIP / Accuracy Notice']) expect(text).not.toContain(topic);
    expect(buttonNames()).toEqual(expect.arrayContaining([
      'Confirmar solicitud de Lucia Rosario: Seguridad',
      'Cerrar solicitud de Damian Vasquez: PIP / Aviso de exactitud',
      'Confirmar solicitud de Latoya McKenna: Loudermill',
    ]));
    await clickLabel('Confirmar solicitud de Lucia Rosario: Seguridad');
    expect(runtime.triage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ client: expect.any(Function) }), 'request-1', 'acknowledge');

    runtime.language = 'en';
    await render('steward-requests');
    expect(host.textContent).toContain('Harassment');
    expect(buttonNames()).toContain('Close request from Damian Vasquez: PIP / Accuracy Notice');
  });

  it('tells two identical-looking requests apart without a remembered row position', async () => {
    runtime.loadRequests.mockResolvedValue(listPage([
      request('request-1', 'Marcus Greene', 'Schedule change'),
      request('request-2', 'Marcus Greene', 'Schedule change'),
    ], 2, null));
    await render('steward-requests');
    const names = buttonNames().filter((name) => name.startsWith('Acknowledge'));
    expect(names).toEqual([
      'Acknowledge request from Marcus Greene: Schedule change, 1 of 2',
      'Acknowledge request from Marcus Greene: Schedule change, 2 of 2',
    ]);
    await clickLabel('Acknowledge request from Marcus Greene: Schedule change, 2 of 2');
    expect(runtime.triage).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'request-2', 'acknowledge');
    expect(runtime.triage).toHaveBeenCalledTimes(1);
  });

  it('names each Review with the form, the worker and the submitted time and opens only that form', async () => {
    runtime.loadForms.mockResolvedValue(listPage([
      form('form-1', 'Marcus Greene', 'Workplace issue report', '2026-01-02T15:00:00Z'),
      form('form-2', 'Marcus Greene', 'Workplace issue report', '2026-01-05T19:30:00Z'),
      form('form-3', 'Priya Natarajan', 'Overtime claim', '2026-01-03T14:00:00Z'),
    ], 3, null));
    await render('steward-forms');
    expect(visibleLabels().filter((label) => label === 'Review')).toHaveLength(3);
    const names = buttonNames().filter((name) => name.startsWith('Review '));
    expect(names).toEqual([
      'Review Workplace issue report from Marcus Greene, Submitted 2026-01-02T15:00:00Z ET',
      'Review Workplace issue report from Marcus Greene, Submitted 2026-01-05T19:30:00Z ET',
      'Review Overtime claim from Priya Natarajan, Submitted 2026-01-03T14:00:00Z ET',
    ]);
    expect(new Set(names).size).toBe(3);
    await clickLabel(names[1]!);
    expect(runtime.detail).toHaveBeenCalledTimes(1);
    expect(runtime.detail.mock.calls[0]![0]).toMatchObject({ id: 'form-2' });
  });
});
