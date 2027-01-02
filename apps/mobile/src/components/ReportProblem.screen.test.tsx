// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from '@supabase/supabase-js';
import { act, createElement as h, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { aloud } from '../testing/uiStandIn';
import palette from '../theme/palette.json';
import { leaveReportProblem, noteReportProblemPlace, type ReportApp } from '../lib/reportProblemDraft';
import { ReportProblem } from './ReportProblem';

import stamp from '../../../../content/legal/release-stamp.json';

type Sent = { p_report: { submissionKey: string; category: string; includeSteps: boolean; expectedOrganization: string | null; session?: string; trail?: unknown[] } };
const port = vi.hoisted(() => ({ app: { mode: 'authenticated', organizationID: null } as ReportApp, open: false, rpc: vi.fn<(name: string, args: Sent) => Promise<unknown>>(), session: vi.fn(), files: vi.fn(), steps: vi.fn(), uuid: '', platform: 'android' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../state/useAppActive', () => ({ useAppActive: () => true }));
vi.mock('../lib/sessionLineage', () => ({ sessionIDFromAccessToken: (s: string) => s.split(':')[0] }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: 'es' }) }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));
vi.mock('../../../../src/lib/legalReleaseBundle.js', () => ({ bundledLegalReleaseFiles: port.files }));
vi.mock('../services/troubleshootingCapture', () => ({
  nativeAppVersion: () => '1.0.0', nativePlatform: () => port.platform,
  nativeTroubleshootingTrail: { get session() { return port.uuid; }, page: 'p.account', snapshot: port.steps },
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ session: port.session }),
  createCapturedSessionRpcClient: () => ({
    rpc: (name: string, args: Sent) => name === 'prepare_problem_report'
      ? Promise.resolve({ data: port.open ? crypto.randomUUID() : null }) : port.rpc(name, args),
  }),
}));
const accepted = { data: { recorded: true, number: 'K7Q-29X' } };
// This edition has no approved legal release yet, so the test brings one.
const INSTRUMENTS = ['privacy-policy', 'terms-of-use', 'accessibility-statement', 'ai-disclosure', 'retention-schedule'];
const release = { baseCommit: 'b'.repeat(40), generatorVersion: 'legal-release-1', migrationId: '20270101000000', migrationSha256: 'c'.repeat(64), contentSha256: 'a'.repeat(64), date: '2027-01-01', privacyEffective: '2027-01-01', consumed: [{ name: 'fixture.json', sha256: 'd'.repeat(64) }],
  versions: Object.fromEntries(INSTRUMENTS.map((key) => [key, '1.0.0'])), material: Object.fromEntries(INSTRUMENTS.map((key) => [key, false])) };
const releaseId = release.migrationId;
const gatedPaths = [
  ['troubleshooting-problem-reports', 'collection'], ['troubleshooting-problem-report-steps', 'collection'],
  ['troubleshooting-problem-report-support', 'use'], ['troubleshooting-problem-report-processing', 'sharing'],
  ['troubleshooting-problem-report-retention', 'retention'],
].map(([id, kind]) => ({ id, kind, releaseId }));
const stampText = JSON.stringify({ ...stamp, release: { ...release, gatedPaths } });
beforeEach(() => {
  port.platform = 'android';
  port.files.mockReturnValue({ stampText, pendingDirectoryPresent: true, pendingTexts: [] });
  port.uuid = crypto.randomUUID();
  port.steps.mockReturnValue([{ kind: 'screen', page: 'p.cases' }]);
  port.session.mockResolvedValue({ access_token: 'first:refreshed' });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ stampJson: stampText, liveReleaseIds: [releaseId], verifiedPackReleaseIds: [releaseId] }) })));
});

let screen: Rendered;
const sentReport = (index: number) => {
  const call = port.rpc.mock.calls[index];
  if (!call) throw new Error(`Report ${index + 1} was not sent`);
  return call[1].p_report;
};
const control = (label: string | RegExp) => getExposed(screen.container, label);
const form = (organization: string | null = null, connected = true) => h(ReportProblem, {
  key: organization ?? 'none', organization, connected, session: { user: { id: 'fixture' }, access_token: 'first:initial' } as Session, screenId: 'p.cases',
});
afterEach(async () => { await screen?.unmount(); leaveReportProblem(); setPlatform('ios'); port.open = false; port.rpc.mockReset(); port.steps.mockReset(); port.session.mockReset(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('has no control or submission when publication is unproven', async () => {
  screen = await render(form());
  expect(screen.container.textContent).toBe('');
  expect(port.rpc).not.toHaveBeenCalled();
});

it('sends the original screen id, respects opt-out and keeps a Spanish draft for retry', async () => {
  setPlatform('android');
  port.open = true;
  port.rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { recorded: true, number: 'K7Q-29X' } });
  screen = await render(form());
  await press(control('Informar un problema'));
  await type(control(/¿Qué pasó/), 'No carga');
  await press(control(/Incluir pasos/));
  await press(control('Enviar informe'));
  expect(screen.container.textContent).toContain('confirmar la entrega');
  await press(control('Enviar informe'));
  expect(port.rpc).toHaveBeenLastCalledWith('submit_problem_report', { p_report: {
    submissionKey: expect.any(String), expectedOrganization: null, release: release.contentSha256,
    page: 'p.cases', category: 'not-loading', description: 'No carga', platform: 'android', version: '1.0.0', includeSteps: false,
  } });
  expect(screen.container.textContent).toContain('K7Q-29X');
  expect(port.rpc.mock.calls[0]).toEqual(port.rpc.mock.calls[1]);
  expect(port.steps).not.toHaveBeenCalled();
  await press(control('Informar un problema'));
  port.rpc.mockResolvedValue(accepted);
  await press(control('Enviar informe'));
  expect(sentReport(2).submissionKey).not.toBe(sentReport(0).submissionKey);
});

it.each(['login', 'organization', 'expiry'])('retires the paused native writer on %s', async change => {
  port.open = true;
  screen = await render(form());
  await press(control('Informar un problema'));
  let resolve!: (value: unknown) => void;
  const pending = new Promise(done => { resolve = done; });
  port.session.mockResolvedValueOnce({ access_token: 'first:refresh' }).mockReturnValueOnce(pending);
  vi.useFakeTimers();
  await press(control('Enviar informe'));
  if (change === 'organization') await screen.rerender(form('new'));
  if (change === 'expiry') await act(async () => { await vi.advanceTimersByTimeAsync(20001); });
  await act(async () => { resolve({ access_token: change === 'login' ? 'other:login' : 'first:refresh' }); });
  expect(port.rpc).not.toHaveBeenCalled();
  if (change === 'login') expect(screen.container.textContent).toContain('sesión cambió');
});

it('requires a fresh publication on retry and destroys a frozen trail on opt-out', async () => {
  port.open = true;
  port.rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(accepted);
  screen = await render(form(null, false));
  expect(screen.container.textContent).toBe('');
  await screen.rerender(form());
  await press(control('Informar un problema'));
  await press(control('Enviar informe'));
  expect(sentReport(0).trail).toHaveLength(1);
  port.open = false;
  await press(control('Enviar informe'));
  expect(port.rpc).toHaveBeenCalledTimes(1);
  port.open = true;
  await press(control(/Incluir pasos/));
  await press(control('Enviar informe'));
  const retry = sentReport(1);
  expect(retry.submissionKey).not.toBe(sentReport(0).submissionKey);
  expect(retry.session).toBeUndefined();
  expect(retry.trail).toBeUndefined();
});

it('offers a send without diagnostics when no session UUID is available', async () => {
  port.open = true;
  port.uuid = '';
  port.rpc.mockResolvedValue(accepted);
  screen = await render(form());
  await press(control('Informar un problema'));
  await press(control('Enviar informe'));
  expect(screen.container.textContent).toContain('Desmarca');
  expect(port.rpc).not.toHaveBeenCalled();
  await press(control(/Incluir pasos/));
  await press(control('Enviar informe'));
  expect(screen.container.textContent).toContain('K7Q-29X');
});

it('recovers the fifth receipt after a repeated radio press and reconnect without new steps', async () => {
  port.open = true;
  const receipts = new Map<string, string>();
  port.rpc.mockImplementation(async (_name, { p_report: report }) => {
    const number = receipts.get(report.submissionKey);
    if (number) return { data: { recorded: true, number } };
    if (receipts.size) return { data: { recorded: false, reason: 'limited' } };
    receipts.set(report.submissionKey, 'K7Q-29X');
    throw new Error('lost fifth acknowledgement');
  });
  screen = await render(form());
  await press(control('Informar un problema'));
  await press(control('Enviar informe'));
  const first = port.rpc.mock.calls[0]?.[1];
  port.steps.mockReturnValue([{ kind: 'screen', page: 'p.account' }]);
  await press(control('Algo no cargó'));
  expect(screen.container.textContent).toContain('confirmar la entrega');
  await screen.rerender(form(null, false));
  await screen.rerender(form());
  expect(port.rpc).toHaveBeenCalledTimes(1);
  await press(control('Enviar informe'));
  expect(port.rpc.mock.calls[1]?.[1]).toEqual(first);
  expect(port.steps).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain('K7Q-29X');
});

it.each(['lost', 'writer', 'receipt'])('restores the same native form after suspension during %s', async phase => {
  port.open = true;
  const pause = new Promise<void>(() => {});
  function Content({ hidden }: { hidden: boolean }) {
    if (hidden) throw pause;
    return form();
  }
  const tree = (hidden: boolean) => h(Suspense, { fallback: 'Hidden' }, h(Content, { hidden }));
  let finish!: (value: unknown) => void;
  const late = new Promise(done => { finish = done; });
  port.rpc.mockResolvedValue(accepted);
  screen = await render(tree(false));
  await press(control('Informar un problema'));
  await type(control(/¿Qué pasó/), 'Contenido original');
  if (phase === 'writer') port.session.mockResolvedValueOnce({ access_token: 'first:rotated' }).mockReturnValueOnce(late);
  if (phase === 'receipt') port.rpc.mockReturnValueOnce(late);
  if (phase === 'lost') port.rpc.mockRejectedValueOnce(new Error('lost'));
  await press(control('Enviar informe'));
  await screen.rerender(tree(true));
  expect(screen.container.textContent).toContain('Hidden');
  port.steps.mockReturnValue([]);
  await screen.rerender(tree(false));
  await act(async () => { finish(phase === 'writer' ? { access_token: 'first:rotated' } : accepted); });
  expect(port.rpc).toHaveBeenCalledTimes(phase === 'writer' ? 0 : 1);
  expect(screen.container.textContent).toContain(phase === 'writer' ? 'antes de enviar' : 'confirmar la entrega');
  await press(control('Enviar informe'));
  expect(screen.container.textContent).toContain('K7Q-29X');
  if (phase !== 'writer') expect(port.rpc.mock.calls[1]).toEqual(port.rpc.mock.calls[0]);
});

it.each(['ios', 'android'] as const)('keeps a lost receipt distinct from an offline retry on %s', async platform => {
  setPlatform(platform);
  port.platform = platform;
  port.open = true;
  const pause = new Promise<void>(() => {});
  function Content({ hidden }: { hidden: boolean }) {
    if (hidden) throw pause;
    return form();
  }
  const tree = (hidden: boolean) => h(Suspense, { fallback: 'Hidden' }, h(Content, { hidden }));
  port.rpc.mockRejectedValueOnce(new Error('lost receipt')).mockResolvedValue(accepted);
  screen = await render(tree(false));
  await press(control('Informar un problema'));
  await type(control(/¿Qué pasó/), 'Original');
  if (platform === 'ios') await press(control(/Incluir pasos/));
  await press(control('Enviar informe'));
  const original = JSON.stringify(sentReport(0));
  port.uuid = crypto.randomUUID();
  port.steps.mockReturnValue([]);
  port.session.mockRejectedValueOnce(new TypeError('offline'));
  await press(control('Enviar informe'));
  expect(screen.container.textContent).toContain('Revisa tu conexión');
  expect.soft(screen.container.textContent).toContain('confirmar la entrega');
  let finish!: (value: unknown) => void;
  const late = new Promise(done => { finish = done; });
  port.session.mockResolvedValueOnce({ access_token: 'first:rotated' }).mockReturnValueOnce(late);
  await press(control('Enviar informe'));
  expect.soft(screen.container.textContent).toContain('confirmar la entrega');
  await screen.rerender(tree(true));
  expect(screen.container.textContent).toContain('Hidden');
  await screen.rerender(tree(false));
  await act(async () => { finish({ access_token: 'first:rotated' }); });
  expect(port.rpc).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain('confirmar la entrega');
  expect(screen.container.textContent).not.toContain('antes de enviar');
  await press(control('Enviar informe'));
  const retry = sentReport(1);
  expect(JSON.stringify(retry)).toBe(original);
  expect(retry.includeSteps).toBe(platform === 'android');
  expect(port.steps).toHaveBeenCalledTimes(platform === 'ios' ? 0 : 1);
  expect(screen.container.textContent).toContain('K7Q-29X');
  expect(screen.container.textContent).not.toContain('confirmar la entrega');
});

it.each(['edit', 'cancel', 'scope', 'new visit'])('does not reuse frozen diagnostics after a real %s', async change => {
  port.open = true;
  port.rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(accepted);
  screen = await render(form());
  await press(control('Informar un problema'));
  await press(control('Enviar informe'));
  const first = sentReport(0);
  port.steps.mockReturnValue([]);
  if (change === 'edit') await press(control('Algo se ve mal'));
  if (change === 'cancel') await press(control('Cancelar'));
  if (change === 'scope') await screen.rerender(form('another'));
  if (change === 'new visit') {
    await screen.unmount();
    leaveReportProblem();
    screen = await render(form());
  }
  if (change !== 'edit') await press(control('Informar un problema'));
  expect(screen.container.textContent).not.toContain('confirmar la entrega');
  expect(port.rpc).toHaveBeenCalledTimes(1);
  await press(control('Enviar informe'));
  const next = sentReport(1);
  expect(next.submissionKey).not.toBe(first.submissionKey);
  expect(next.trail).toEqual([]);
  if (change === 'scope') expect(next.expectedOrganization).toBe('another');
  if (change === 'edit') expect(next.category).toBe('looks-wrong');
});

describe('returning to the app', () => {
  type Reads = NonNullable<ReportApp['resumeDraftReads']>;
  const confirmed: Reads = { dashboard: true, memberships: true, staff: true };
  const at = (mode: ReportApp['mode'], organizationID: string | null, chapterID: string | null, reads: Reads = confirmed): void => {
    port.app = { mode, organizationID, dashboard: chapterID ? { member: { chapterID } } : null, resumeDraftReads: reads };
    noteReportProblemPlace(port.app, mode === 'signedOut' ? null : 'first');
  };
  const none: Reads = { dashboard: false, memberships: false, staff: false };
  // The session check on every return: the provider goes to booting, clears
  // the organization and chapter, and Account's rows unmount until it answers.
  const returnToApp = async (reads: Reads = confirmed) => {
    at('booting', null, null, none);
    await screen.unmount();
    leaveReportProblem();
    at('authenticated', 'org-1', 'chapter-1', reads);
    screen = await render(form('org-1'));
  };
  beforeEach(() => { at('authenticated', 'org-1', 'chapter-1'); port.open = true; });
  afterEach(() => { at('signedOut', null, null, none); });

  const lose = async () => {
    port.rpc.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(accepted);
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'No carga');
    await press(control(/Incluir pasos/));
    await press(control('Enviar informe'));
  };
  const recover = async () => {
    expect(screen.container.textContent).toContain('confirmar la entrega');
    expect(port.rpc).toHaveBeenCalledTimes(1);
    await press(control('Enviar informe'));
    expect(sentReport(1)).toEqual(sentReport(0));
    expect(sentReport(1)).toMatchObject({ description: 'No carga', includeSteps: false, expectedOrganization: 'org-1' });
    expect(screen.container.textContent).toContain('K7Q-29X');
  };

  it('keeps the words, the opt-out and the receipt key of a lost send', async () => {
    screen = await render(form('org-1'));
    await lose();
    await returnToApp();
    await recover();
  });

  it('keeps a form opened while the account reads were not confirmed (#15558)', async () => {
    at('authenticated', 'org-1', 'chapter-1', none);
    screen = await render(form('org-1'));
    await lose();
    await returnToApp();
    await recover();
  });

  it('shows the kept form when only the staff read fails on return (#15558)', async () => {
    screen = await render(form('org-1'));
    await lose();
    await returnToApp({ dashboard: true, memberships: true, staff: false });
    await recover();
  });

  it('sends the kept form once the organization is known, after a refusal without one (#15558)', async () => {
    port.rpc.mockResolvedValueOnce({ data: { recorded: false, reason: 'scope' } }).mockResolvedValueOnce(accepted);
    at('authenticated', null, null, none);
    screen = await render(form(null));
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'No carga');
    await press(control('Enviar informe'));
    expect(screen.container.textContent).toContain('No pudimos confirmar tu organización');
    at('authenticated', 'org-1', 'chapter-1');
    await screen.rerender(form('org-1'));
    await press(control('Enviar informe'));
    expect(sentReport(0).expectedOrganization).toBeNull();
    expect(sentReport(1)).toMatchObject({ description: 'No carga', expectedOrganization: 'org-1' });
    expect(sentReport(1).submissionKey).not.toBe(sentReport(0).submissionKey);
    expect(screen.container.textContent).toContain('K7Q-29X');
  });

  it.each(['lost', 'cut off by the organization arriving'])('sends a kept form under the known organization when its first send was %s (#15558)', async how => {
    // The server compares the organization before it looks for the receipt key,
    // so a request without one can never be recovered once the person has one.
    port.rpc.mockImplementation((_, { p_report }) => p_report.expectedOrganization === 'org-1' ? Promise.resolve(accepted)
      : how === 'lost' ? Promise.reject(new Error('lost')) : new Promise(() => {}));
    at('authenticated', null, null, none);
    screen = await render(form(null));
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'No carga');
    await press(control(/Incluir pasos/));
    await press(control('Enviar informe'));
    expect(sentReport(0).expectedOrganization).toBeNull();
    at('authenticated', 'org-1', 'chapter-1');
    await screen.rerender(form('org-1'));
    expect(screen.container.textContent).toContain('confirmar la entrega');
    expect(port.rpc).toHaveBeenCalledTimes(1);
    await press(control('Enviar informe'));
    expect(port.rpc).toHaveBeenCalledTimes(2);
    expect(sentReport(1)).toMatchObject({ description: 'No carga', includeSteps: false, expectedOrganization: 'org-1' });
    expect(screen.container.textContent).toContain('K7Q-29X');
  });

  it('drops the kept form while it is on screen when the organization is known to have ended (#15558)', async () => {
    screen = await render(form('org-1'));
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'Texto anterior');
    at('booting', null, null, none);
    await screen.unmount();
    leaveReportProblem();
    at('authenticated', null, null, none);
    screen = await render(form(null));
    expect(screen.container.textContent).toContain('¿Qué salió mal?');
    at('authenticated', null, null);
    await screen.rerender(form(null));
    expect(screen.container.textContent).not.toContain('¿Qué salió mal?');
    // A new form belongs to no organization and is not swapped again.
    port.rpc.mockResolvedValue(accepted);
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'Texto nuevo');
    at('authenticated', null, null, none);
    await screen.rerender(form(null));
    await press(control('Enviar informe'));
    expect(sentReport(0)).toMatchObject({ description: 'Texto nuevo', expectedOrganization: null });
  });

  it('is told of every check, login and organization by the root layout (#15558)', () => {
    const layout = readFileSync(resolve(import.meta.dirname, '../../app/_layout.tsx'), 'utf8');
    expect(layout).toMatch(/useLayoutEffect\(\(\) => noteReportProblemPlace\(\{ mode, organizationID, dashboard, resumeDraftReads, assuranceUnavailable, secondStepNeeded \}, reportSession\),\s*\[mode, organizationID, dashboard, resumeDraftReads, assuranceUnavailable, secondStepNeeded, reportSession\]\);/);
  });

  it('keeps a sent report number readable after a return, and drops it on leaving Account (#15558)', async () => {
    port.rpc.mockResolvedValue(accepted);
    aloud.length = 0;
    screen = await render(form('org-1'));
    await press(control('Informar un problema'));
    await press(control('Enviar informe'));
    expect(screen.container.textContent).toContain('K7Q-29X');
    // The report's number is drawn, never said by itself.
    expect(aloud).toContain('Se envió tu informe.');
    expect(aloud.filter((words) => words.includes('K7Q'))).toEqual([]);
    await returnToApp();
    expect(screen.container.textContent).toContain('K7Q-29X');
    await screen.unmount();
    leaveReportProblem();
    screen = await render(form('org-1'));
    expect(screen.container.textContent).not.toContain('K7Q-29X');
  });

  it('says a send was interrupted before it left, and sends nothing by itself', async () => {
    // The availability check reads the session first; the send's read never answers.
    port.session.mockResolvedValueOnce({ access_token: 'first:refreshed' }).mockReturnValueOnce(new Promise(() => {}));
    port.rpc.mockResolvedValue(accepted);
    screen = await render(form('org-1'));
    await press(control('Informar un problema'));
    await press(control('Enviar informe'));
    await returnToApp();
    expect(screen.container.textContent).toContain('antes de enviar');
    expect(port.rpc).not.toHaveBeenCalled();
  });

  it.each(['leaving Account', 'leaving Account during a refresh', 'cancel', 'another organization', 'another campaign', 'no organization', 'another login', 'signing out'])('drops the draft on %s', async change => {
    screen = await render(form('org-1'));
    await press(control('Informar un problema'));
    await type(control(/¿Qué pasó/), 'Texto anterior');
    if (change === 'cancel') await press(control('Cancelar'));
    if (change === 'leaving Account during a refresh') at('authenticated', 'org-1', 'chapter-1', none);
    await screen.unmount();
    if (change.startsWith('leaving Account')) leaveReportProblem();
    if (change === 'another organization') at('authenticated', 'org-2', 'chapter-2');
    if (change === 'another campaign') at('authenticated', 'org-1', 'chapter-2');
    if (change === 'no organization') at('authenticated', null, null);
    if (change === 'another login') noteReportProblemPlace(port.app, 'second');
    if (change === 'signing out') at('signedOut', null, null, none);
    at('authenticated', 'org-1', 'chapter-1');
    screen = await render(form('org-1'));
    expect(screen.container.textContent).not.toContain('¿Qué salió mal?');
    await press(control('Informar un problema'));
    port.rpc.mockResolvedValue(accepted);
    await press(control('Enviar informe'));
    expect(sentReport(0)).not.toHaveProperty('description');
  });
});
