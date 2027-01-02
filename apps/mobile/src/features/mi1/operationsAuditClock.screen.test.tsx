// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessibilityInfo, render, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import { buildNativeActor } from '../../lib/mi1Shared';
import { wrapMeta } from '../../lib/lineBreaks';
import type { loadMobileOperationsAudit, MobileOperationsAuditCursor } from '../../services/supabase';
import { OperationsHealthScreen } from './OperationsHealthScreen';

const organizationId = '10000000-0000-4000-8000-000000000001';
const app = { memberLanguage: 'en', mode: 'authenticated', session: { user: { id: 'admin-fixture' } }, organizationID: organizationId };
const confirmCurrent = vi.fn().mockResolvedValue('current');
const acknowledgeJob = vi.fn().mockResolvedValue(undefined);
const readAudit = vi.fn<typeof loadMobileOperationsAudit>(async () => ({ events: [
  { id: 'audit-1', domain: 'privacy', eventType: 'message.react', occurredAt: '2026-07-04 02:15:00.123456+00', reviewStatus: null },
  { id: 'audit-2', domain: 'casework', eventType: 'settings.changed', occurredAt: 'invalid', reviewStatus: null },
], nextCursor: null }));

const fixedNow = '2026-07-04T02:20:00.000Z';
const freshStart = '2026-07-04T02:19:00.000Z';
const freshFinish = '2026-07-04T02:19:30.000Z';
const olderStart = '2026-07-04T01:55:00.000Z';

const additionalJobStates = [
  { jobName: 'appointment-reminders-tick', title: { en: 'Send one-on-one reminders', es: 'Enviar recordatorios de reuniones individuales' }, lastStatus: 'completed', startedAt: freshStart, finishedAt: freshFinish, en: 'Up to date', es: 'Al día' },
  { jobName: 'workload-reminders-tick', title: { en: 'Send workload reminders', es: 'Enviar recordatorios de carga de trabajo' }, lastStatus: 'in_progress', startedAt: freshStart, finishedAt: null, en: 'Running', es: 'En ejecución' },
  { jobName: 'ballot-notices-tick', title: { en: 'Send ballot notices', es: 'Enviar avisos de votación' }, lastStatus: 'skipped', startedAt: freshStart, finishedAt: freshFinish, en: 'Skipped', es: 'Omitida' },
  { jobName: 'member-messaging-dispatch', title: { en: 'Deliver worker messages', es: 'Entregar mensajes de trabajadores' }, lastStatus: 'in_progress', startedAt: olderStart, finishedAt: null, en: 'No recent run', es: 'Sin ejecuciones recientes' },
  { jobName: 'casework-alert-escalation-tick', title: { en: 'Send overdue issue alerts to staff', es: 'Enviar al personal alertas de asuntos vencidos' }, lastStatus: 'failed', startedAt: freshStart, finishedAt: freshFinish, acknowledged: true, en: 'Issue acknowledged', es: 'Problema reconocido' },
];

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => ({ ...stubSessionWriter(() => null), check: confirmCurrent }),
  acknowledgeMobileOperationsJob: (...args: unknown[]) => acknowledgeJob(...args),
  isMfaRequiredRpcError: () => false,
  loadMobileOperationsAudit: (before?: MobileOperationsAuditCursor | null) => readAudit(before),
  loadMobileOperationsJobHealth: async () => [
    {
      jobName: 'notifications-dispatch-tick',
      organizationId,
      lastRunId: 'notification-run',
      lastStatus: 'failed',
      lastStartedAt: '2026-07-04T02:16:00.000Z',
      lastFinishedAt: '2026-07-04 02:17:00.123456+00',
      failureCode: 'timeout',
    },
    {
      jobName: 'deadline-notices-tick',
      organizationId,
      lastRunId: 'deadline-run',
      lastStatus: null,
      lastStartedAt: '2026-07-04T02:19:00.000Z',
      lastFinishedAt: null,
    },
    ...additionalJobStates.map((row) => ({
      jobName: row.jobName,
      organizationId,
      lastRunId: `${row.jobName}-run`,
      lastStatus: row.lastStatus,
      lastStartedAt: row.startedAt,
      lastFinishedAt: row.finishedAt,
      acknowledged: row.acknowledged,
      remediation: row.acknowledged ? 'acknowledge' : null,
    })),
  ],
}));
vi.mock('../../services/heldJobScope', () => ({
  loadMobileAdminListedSettingKeys: async () => [],
  loadMobileCompassPlatformOperator: async () => false,
}));

const actor = buildNativeActor({
  userId: 'admin-fixture', organizationId, organizationRoles: ['admin'], authenticated: true, mfaSatisfied: true,
});

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('gives the reason a job update was not saved in Spanish (#15531)', async () => {
  app.memberLanguage = 'es';
  acknowledgeJob.mockRejectedValueOnce(new Error('refused'));
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const mark = screen.container.querySelector<HTMLElement>('[role="button"][aria-label="Marcar el problema como visto"]');
  await act(async () => { mark?.click(); });
  expect(acknowledgeJob).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain('No se pudo guardar la confirmación. Vuelve a intentarlo.');
});

it.each([
  ['en', 'Mark issue as seen', 'Refresh', 'The change was saved. Tap Refresh to see it.'],
  ['es', 'Marcar el problema como visto', 'Actualizar', 'El cambio se guardó. Toca Actualizar para verlo.'],
])('points an Admin to the working refresh control after a saved update in %s', async (language, mark, refresh, receipt) => {
  app.memberLanguage = language;
  const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  confirmCurrent.mockResolvedValueOnce('unavailable');
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const button = (label: string) => [...screen!.container.querySelectorAll<HTMLElement>('[role="button"]')]
    .find((node) => node.getAttribute('aria-label') === label);
  const markButton = button(mark);
  expect(markButton).toBeDefined();
  await act(async () => { markButton?.click(); });
  expect(acknowledgeJob).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain(receipt);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(announce).toHaveBeenCalledExactlyOnceWith(receipt, { queue: true });

  const refreshButton = button(refresh);
  expect(refreshButton).toBeDefined();
  await act(async () => { refreshButton?.click(); });
  expect(readAudit).toHaveBeenCalledTimes(2);
  expect(screen.container.textContent).not.toContain(receipt);
  expect(button(refresh)).toBeUndefined();
  expect(acknowledgeJob).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledTimes(1);
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Review recent organization activity and scheduled work.', 'Ready',
    'Recent organization activity appears here.', 'No recent activity is available.'],
  ['es', 'Revisa la actividad reciente de la organización y el trabajo programado.', 'Disponible',
    'Aquí aparece la actividad reciente de la organización.', 'No hay actividad reciente.'],
])('explains a successfully loaded empty audit ledger in %s', async (
  language, intro, status, summary, empty,
) => {
  app.memberLanguage = language;
  readAudit.mockResolvedValueOnce({ events: [], nextCursor: null });
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  for (const copy of [intro, status, summary, empty]) expect(screen.container.textContent).toContain(copy);
});

it.each<[boolean, string]>([[true, 'Cargando'], [false, 'No disponible']])(
  'does not describe an unresolved audit as empty (live: %s)',
  async (live, status) => {
    app.memberLanguage = 'es';
    if (live) readAudit.mockReturnValueOnce(new Promise(() => {}));
    screen = await render(h(OperationsHealthScreen, { actor, live }));
    expect(screen.container.textContent).toContain(status);
    expect(screen.container.textContent).not.toContain('No hay actividad reciente.');
  },
);

it.each([
  ['en', 'Jul\u00a03, 2026, 10:15\u00a0PM\u00a0EDT', 'Time unavailable'],
  ['es', '3\u00a0jul\u00a02026, 10:15\u00a0p.\u00a0m.\u00a0EDT', 'Hora no disponible'],
])('shows the organization clock on an Admin audit row in %s', async (language, expected, unavailable) => {
  vi.stubEnv('TZ', 'Asia/Tokyo');
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
  app.memberLanguage = language;
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.container.textContent).toContain(expected);
  expect(screen.container.textContent).toContain(unavailable);
});

it.each([
  ['en', 'Operations · Automation master switch changed', 'Privacy · Retention policy saved',
    'Issue work · Issue note added', 'Administration · Campaign created', 'Unknown category · Unknown event'],
  ['es', 'Operaciones · Se cambió el interruptor general de las automatizaciones', 'Privacidad · Se guardó la política de retención',
    'Asuntos · Se agregó una nota al asunto', 'Administración · Campaña creada', 'Categoría desconocida · Evento desconocido'],
])('shares the audit vocabulary and keeps readable uncatalogued activity in %s', async (
  language, automation, retention, caseNote, chapter, unknown,
) => {
  app.memberLanguage = language;
  const occurrence = '2026-07-04T02:15:00.000Z';
  readAudit.mockResolvedValueOnce({
    events: [
      { id: 'automation', domain: 'operations', eventType: 'automation_kill_switch_changed', occurredAt: occurrence, reviewStatus: null },
      { id: 'retention', domain: 'privacy', eventType: 'retention.policy_saved', occurredAt: occurrence, reviewStatus: null },
      { id: 'case-note', domain: 'casework', eventType: 'case.note_added', occurredAt: occurrence, reviewStatus: null },
      { id: 'chapter', domain: 'administration', eventType: 'chapter.created', occurredAt: occurrence, reviewStatus: null },
      { id: 'uncatalogued', domain: 'future_area', eventType: 'future.record_type', occurredAt: occurrence, reviewStatus: null },
      { id: 'invalid', domain: '---', eventType: '12345', occurredAt: occurrence, reviewStatus: null },
    ],
    nextCursor: null,
  });
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));

  const content = screen.container.textContent;
  for (const label of [automation, retention, caseNote, chapter, 'Future area · Future record type', unknown]) {
    expect(content).toContain(label);
  }
  expect(content).not.toMatch(/kill switch|future[._]|12345/i);
});

it('loads older audit rows and retries the same page after an error', async () => {
  app.memberLanguage = 'es';
  const occurrence = '2026-07-04 02:15:00.123456+00';
  const recent = Array.from({ length: 50 }, (_, index) => ({
    id: `audit-${index}`, domain: 'privacy', eventType: 'message.react', occurredAt: occurrence, reviewStatus: null,
  }));
  const older = { id: 'audit-older', domain: 'casework', eventType: 'settings.changed', occurredAt: '2025-12-08T15:00:00Z', reviewStatus: null };
  const nextCursor = { id: 'audit-49', occurredAt: occurrence };
  readAudit.mockResolvedValueOnce({ events: recent, nextCursor }).mockRejectedValueOnce(new Error('Read failed'))
    .mockResolvedValueOnce({ events: [older], nextCursor: null });
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const loadOlder = () => screen!.container.querySelector<HTMLElement>('[aria-label="Cargar actividad anterior"]');
  expect(loadOlder()).not.toBeNull();
  await act(async () => { loadOlder()?.click(); });
  expect(screen.container.textContent).toContain('No se pudo cargar la actividad anterior. Inténtalo de nuevo.');
  expect(screen.container.textContent).toContain('3\u00a0jul\u00a02026');
  await act(async () => { loadOlder()?.click(); });
  expect(readAudit).toHaveBeenNthCalledWith(2, nextCursor);
  expect(readAudit).toHaveBeenNthCalledWith(3, nextCursor);
  expect(screen.container.textContent).toContain('8\u00a0dic\u00a02025');
  expect(loadOlder()).toBeNull();
});

it('does not show a pending older page after the selected organization changes', async () => {
  app.memberLanguage = 'en';
  const event = { id: 'audit-49', domain: 'privacy', eventType: 'message.react', occurredAt: '2025-12-08T15:00:00Z', reviewStatus: null };
  let finish!: (page: Awaited<ReturnType<typeof loadMobileOperationsAudit>>) => void;
  const olderPage = new Promise<Awaited<ReturnType<typeof loadMobileOperationsAudit>>>((resolve) => { finish = resolve; });
  readAudit.mockResolvedValueOnce({ events: [event], nextCursor: { id: event.id, occurredAt: event.occurredAt } })
    .mockReturnValueOnce(olderPage).mockResolvedValueOnce({ events: [], nextCursor: null });
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const loadOlder = screen.container.querySelector<HTMLElement>('[aria-label="Load older activity"]');
  expect(loadOlder).not.toBeNull();
  await act(async () => { loadOlder?.click(); });
  await screen.rerender(h(OperationsHealthScreen, { actor: { ...actor, organizationId: '20000000-0000-4000-8000-000000000002' }, live: true }));
  await act(async () => { finish({ events: [{ ...event, id: 'old-organization-row' }], nextCursor: null }); });
  expect(screen.container.textContent).toContain('No recent activity is available.');
  expect(screen.container.textContent).not.toContain('Dec\u00a08, 2025');
});

it.each([
  ['en', 'Update background task status', 'Send notifications', 'Deliver worker messages'],
  ['es', 'Actualizar el estado de las tareas en segundo plano', 'Enviar notificaciones', 'Entregar mensajes de trabajadores'],
])('names recorded and unrecorded background jobs in plain language in %s', async (language, unrecorded, recorded, messaging) => {
  app.memberLanguage = language;
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const headings = [...screen.container.querySelectorAll('[role="heading"]')].map((heading) => heading.textContent);
  expect(headings).toEqual(expect.arrayContaining([unrecorded, recorded, messaging]));
  expect(headings).not.toContain('Scheduled job health sync');
  expect(headings).not.toContain('Notification dispatch');
  expect(headings).not.toContain('Worker messaging dispatch');
});

const jobTitles = {
  en: { unrecorded: 'Update background task status', recorded: 'Send notifications', incomplete: 'Issue deadline notices' },
  es: { unrecorded: 'Actualizar el estado de las tareas en segundo plano', recorded: 'Enviar notificaciones', incomplete: 'Avisos de plazos de asuntos' },
};

const jobDisplayCases = [
  ['en', 'No run recorded', 'Run failed', 'Last run · Jul 3, 2026, 10:17 PM EDT', 'Job status unavailable', 'Started · Jul 3, 2026, 10:19 PM EDT'],
  ['es', 'Sin ejecuciones registradas', 'La ejecución falló', 'Última ejecución · 3 jul 2026, 10:17 p. m. EDT', 'Estado de la tarea no disponible', 'Inicio · 3 jul 2026, 10:19 p. m. EDT'],
] satisfies ['en' | 'es', string, string, string, string, string][];

it.each(jobDisplayCases)('describes recorded and unrecorded Background jobs in %s without scheduler syntax', async (
  language, noRun, failed, finished, unknownStatus, started,
) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(fixedNow));
  vi.stubEnv('TZ', 'Asia/Tokyo');
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
  app.memberLanguage = language;
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  await act(async () => { await Promise.resolve(); });
  const headings = [...screen.container.querySelectorAll('[role="heading"]')];
  const job = (title: string) => headings.find((heading) => heading.textContent === title)?.parentElement;

  const unrecorded = job(jobTitles[language].unrecorded);
  expect(unrecorded).toBeDefined();
  expect(unrecorded?.textContent).not.toContain('* * * * *');
  expect(unrecorded?.textContent).toBe(`${jobTitles[language].unrecorded}${noRun}`);

  const recorded = job(jobTitles[language].recorded);
  expect(recorded?.textContent).toContain(failed);
  expect(recorded?.textContent).toContain(wrapMeta(finished));
  expect(recorded?.textContent).not.toContain('1-56/5 * * * *');

  const incomplete = job(jobTitles[language].incomplete);
  expect(incomplete?.textContent).toContain(unknownStatus);
  for (const row of additionalJobStates) {
    expect(job(row.title[language])?.textContent).toContain(row[language]);
  }
  expect(incomplete?.textContent).toContain(wrapMeta(started));
});

const auditGuidance = [
  {
    language: 'en',
    heading: 'Organization audit log',
    access: 'Active organization Admins can open the audit log after signing in with two-step verification.',
    unavailable: 'The audit log couldn’t load. Tap Try again below.',
    retry: 'Try again',
  },
  {
    language: 'es',
    heading: 'Registro de auditoría de la organización',
    access: 'Quienes tienen el rol de Administrador/a activo en la organización pueden abrir el registro de auditoría después de iniciar sesión con verificación en dos pasos.',
    unavailable: 'No se pudo cargar el registro de auditoría. Toca Reintentar abajo.',
    retry: 'Reintentar',
  },
];

it.each(auditGuidance)('names the audit log and its access requirement in $language', async ({ language, heading, access }) => {
  app.memberLanguage = language;
  screen = await render(h(OperationsHealthScreen, { actor: { ...actor, mfaSatisfied: false }, live: true }));
  const headings = [...screen.container.querySelectorAll('[role="heading"]')].map((node) => node.textContent);
  expect.soft(headings).toContain(heading);
  expect(screen.container.textContent).toContain(access);
});

it.each(auditGuidance)('explains how to retry the audit log in $language', async ({ language, heading, unavailable, retry }) => {
  app.memberLanguage = language;
  readAudit.mockRejectedValueOnce(new Error('offline'));
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  const auditHeading = [...screen.container.querySelectorAll('[role="heading"]')].find((node) => node.textContent === heading);
  expect.soft(auditHeading).toBeDefined();
  expect.soft(screen.container.textContent).toContain(unavailable);

  const retryButton = screen.container.querySelector<HTMLElement>(`[role="button"][aria-label="${retry}"]`);
  expect(retryButton).not.toBeNull();
  await act(async () => { retryButton?.click(); });
  expect(readAudit).toHaveBeenCalledTimes(2);
});
