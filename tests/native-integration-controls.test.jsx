vi.mock('react', async () => await import('react'));
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ language: 'en', load: vi.fn(), scimReleased: vi.fn() }));

vi.mock('../apps/mobile/src/state/AppProvider', () => ({
  useApp: () => ({ memberLanguage: mock.language, dashboard: null }),
}));

vi.mock('react-native', () => ({
  View: ({ children }) => <div>{children}</div>,
}));
vi.mock('../apps/mobile/src/components/ui', () => ({
  Screen: ({ children }) => <div>{children}</div>,
  Heading: ({ children }) => <h2>{children}</h2>,
  Body: ({ children }) => <p>{children}</p>,
  Card: ({ children }) => <article>{children}</article>,
  Button: ({ label, onPress }) => <button type="button" onClick={onPress}>{label}</button>,
  StateMessage: ({ title, body, action }) => (
    <section>
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </section>
  ),
}));
vi.mock('../apps/mobile/src/components/StatusPill', () => ({
  StatusPill: ({ label }) => <span data-testid="status-pill">{label}</span>,
}));
vi.mock('../apps/mobile/src/services/supabase', () => ({
  isMfaRequiredRpcError: (error) => Boolean(error) && error.code === '42501' && /mfa required/i.test(String(error.message ?? '')),
  isNotAuthorizedRpcError: (error) => {
    if (!error || error.code !== '42501') return false;
    const message = String(error.message ?? '');
    if (/mfa required/i.test(message)) return false;
    return /not authorized|authentication required|active organization membership required/i.test(message);
  },
  loadMobileIntegrationProviders: (...args) => mock.load(...args),
  loadMobileScimReleased: (...args) => mock.scimReleased(...args),
}));

import { IntegrationControlsScreen } from '../apps/mobile/src/features/mi1/IntegrationControlsScreen';
import { buildNativeActor } from '../apps/mobile/src/lib/mi1Shared';

const manager = buildNativeActor({
  userId: 'member-1',
  organizationId: '11111111-1111-4111-8111-111111111111',
  chapterId: 'wor',
  roles: ['admin'],
  organizationRoles: ['admin'],
  selectedHat: 'admin',
  authenticated: true,
  mfaSatisfied: true,
});
const connected = [{ id: 'row-1', provider: 'twilio', status: 'connected', allowChapterOverrides: false }];

beforeEach(() => {
  mock.language = 'en';
  mock.load.mockReset();
  mock.scimReleased.mockReset();
  mock.scimReleased.mockResolvedValue(false);
});

function mount(actor = manager, persisted = true) {
  return render(<IntegrationControlsScreen actor={actor} persisted={persisted} />);
}

it.each([
  ['en', 'Once your organization sets up this service, you can connect a work calendar to check availability and see when events start and end. Event titles, attendees, and locations aren’t imported.'],
  ['es', 'Cuando tu organización configure este servicio, podrás conectar un calendario de trabajo para consultar la disponibilidad y ver cuándo empiezan y terminan los eventos. Los títulos, las listas de asistentes y las ubicaciones de los eventos se quedan en tu calendario.'],
])('explains what each calendar connection shares in %s', async (language, summary) => {
  mock.language = language;
  mock.load.mockResolvedValue(connected);
  mount();

  for (const provider of ['Google Calendar', 'Microsoft Calendar']) {
    const card = (await screen.findByRole('heading', { name: provider })).closest('article');
    expect(within(card).getByText(summary)).toBeInTheDocument();
    expect(within(card).queryByText(/OAuth/)).not.toBeInTheDocument();
  }
});

it.each([
  {
    language: 'en',
    apiTitle: 'API keys',
    api: 'Your tool can use an API key to check whether the key is valid and which organization it belongs to. Copy the key when you create it. It’s shown only once.',
    webhook: 'Send a test event to a secure web address your organization chooses. Union Ground tries again automatically if delivery fails. Copy the secret your service uses to verify deliveries. It’s shown only once.',
  },
  {
    language: 'es',
    apiTitle: 'Claves de API',
    api: 'Tu herramienta puede usar una clave de API para comprobar si la clave es válida y a qué organización pertenece. Copia la clave al crearla. Solo se muestra una vez.',
    webhook: 'Envía un evento de prueba a una dirección web segura que elija tu organización. Si la entrega falla, Union Ground vuelve a intentarlo automáticamente. Copia el secreto que usa tu servicio para verificar las entregas. Solo se muestra una vez.',
  },
])('explains API keys and webhooks in plain language in $language', async ({ language, apiTitle, api, webhook }) => {
  mock.language = language;
  mock.load.mockResolvedValue(connected);
  mount();

  const apiCard = (await screen.findByRole('heading', { name: apiTitle })).closest('article');
  const webhookCard = screen.getByRole('heading', { name: 'Webhooks' }).closest('article');
  expect(within(apiCard).getByText(api)).toBeInTheDocument();
  expect(within(webhookCard).getByText(webhook)).toBeInTheDocument();
  expect(within(apiCard).queryByText(/hashed at rest|con hash/)).not.toBeInTheDocument();
  expect(within(webhookCard).queryByText(/signing secret|secreto de firma/)).not.toBeInTheDocument();
});

it.each([
  {
    language: 'en',
    intro: 'See which optional services are connected for your organization.',
    sms: 'After your organization sets up Twilio, workers can choose to get text message updates from their campaign.',
    drive: 'An Admin can connect your organization’s Google Drive account from the Knowledge library on the website.',
  },
  {
    language: 'es',
    intro: 'Consulta qué servicios opcionales están conectados para tu organización.',
    sms: 'Cuando tu organización configure Twilio, los trabajadores podrán elegir si quieren recibir novedades de su campaña por mensaje de texto.',
    drive: 'Quien sea Administrador/a puede conectar la cuenta de Google Drive de tu organización desde la biblioteca de conocimiento del sitio web.',
  },
])('explains text updates and Drive setup in plain language in $language', async ({ language, intro, sms, drive }) => {
  mock.language = language;
  mock.load.mockResolvedValue(connected);
  mount();

  const smsCard = (await screen.findByRole('heading', { name: 'SMS (Twilio)' })).closest('article');
  const driveCard = screen.getByRole('heading', { name: 'Google Drive' }).closest('article');
  expect.soft(screen.queryByText(intro)).toBeInTheDocument();
  expect.soft(within(smsCard).queryByText(sms)).toBeInTheDocument();
  expect(within(driveCard).queryByText(drive)).toBeInTheDocument();
});

it('shows Spanish setup and provider guidance when Spanish is saved', async () => {
  mock.language = 'es';
  mock.load.mockResolvedValue([{ ...connected[0], allowChapterOverrides: true }]);
  mock.scimReleased.mockResolvedValue(true);
  mount();

  expect(await screen.findByRole('heading', { name: 'Configuración de la organización' })).toBeInTheDocument();
  const sms = screen.getByRole('heading', { name: 'SMS (Twilio)' }).closest('article');
  expect(within(sms).getByTestId('status-pill')).toHaveTextContent('Conectada');
  expect(within(sms).getByText(/Las campañas pueden cambiar su propia configuración/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Claves de API' })).toBeInTheDocument();
  const scim = await screen.findByRole('heading', { name: 'Aprovisionamiento SCIM' });
  expect(within(scim.closest('article')).getByText(/nadie recibe una cuenta hasta que acepte la invitación/)).toBeInTheDocument();
});

it('explains and retries a failed status read in Spanish', async () => {
  mock.language = 'es';
  let fail;
  mock.load.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  mount();

  expect(screen.getByRole('heading', { name: 'Cargando configuración' })).toBeInTheDocument();
  expect(screen.getByText('Cargando el estado actual de las conexiones.')).toBeInTheDocument();
  expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();
  await act(async () => fail(new Error('backend unavailable')));
  expect(screen.getByRole('heading', { name: 'Configuración no disponible' })).toBeInTheDocument();
  expect(screen.getByText('No se pudo cargar el estado de las conexiones. Inténtalo de nuevo.')).toBeInTheDocument();
  mock.load.mockResolvedValueOnce(connected);
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('heading', { name: 'Configuración de la organización' })).toBeInTheDocument();
  expect(mock.load).toHaveBeenCalledTimes(2);
});

it.each([
  ['mfa required', 'Se requiere el inicio de sesión en dos pasos'],
  ['not authorized', 'Solo para Administradores/as o la presidencia'],
])('shows the %s restriction in Spanish without retry or provider cards', async (message, title) => {
  mock.language = 'es';
  mock.load.mockRejectedValueOnce({ code: '42501', message });
  mount();

  expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Claves de API' })).not.toBeInTheDocument();
});

it('shows the preview explanation in Spanish without loading statuses', () => {
  mock.language = 'es';
  mount(manager, false);

  expect(screen.getByRole('heading', { name: 'Vista previa del catálogo' })).toBeInTheDocument();
  expect(screen.getByText('Esta vista previa muestra el catálogo de conexiones. Aquí no se carga el estado actual.')).toBeInTheDocument();
  expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();
  expect(mock.load).not.toHaveBeenCalled();
});

it('hides provider cards while a live status read is in flight', async () => {
  let finish;
  mock.load.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  mount();
  expect(screen.getByText('Loading setup')).toBeInTheDocument();
  expect(screen.queryByText('SMS (Twilio)')).not.toBeInTheDocument();
  expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();
  expect(mock.load).toHaveBeenCalledTimes(1);
  await act(async () => finish(connected));
  expect(await screen.findByText('SMS (Twilio)')).toBeInTheDocument();
  expect(screen.getAllByTestId('status-pill').map((node) => node.textContent)).toContain('Connected');
});

it('retries a rejected load from the rendered Try again control', async () => {
  mock.load.mockRejectedValueOnce(new Error('backend unavailable'));
  mount();
  expect(await screen.findByText('Setup unavailable')).toBeInTheDocument();
  expect(screen.queryByText('SMS (Twilio)')).not.toBeInTheDocument();
  expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();
  expect(mock.load).toHaveBeenCalledTimes(1);
  mock.load.mockResolvedValueOnce(connected);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('SMS (Twilio)')).toBeInTheDocument();
  expect(mock.load).toHaveBeenCalledTimes(2);
});

it.each([
  ['mfa required', 'Two-step required'],
  ['not authorized', 'Admin or campaign chair only'],
  ['authentication required', 'Admin or campaign chair only'],
  ['active organization membership required', 'Admin or campaign chair only'],
])('keeps %s off the retry surface', async (message, title) => {
  mock.load.mockRejectedValueOnce({ code: '42501', message });
  mount();
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  expect(screen.queryByText('SMS (Twilio)')).not.toBeInTheDocument();
  expect(mock.load).toHaveBeenCalledTimes(1);
});

it('lists the preview catalog without status pills and without a live read', () => {
  mount(manager, false);
  expect(screen.getByText('Preview catalog')).toBeInTheDocument();
  expect(screen.getByText('SMS (Twilio)')).toBeInTheDocument();
  expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();
  expect(mock.load).not.toHaveBeenCalled();
  // Directory sync is held with single sign-on (#9037): the preview never names it.
  expect(screen.queryByText('SCIM provisioning')).not.toBeInTheDocument();
  expect(mock.scimReleased).not.toHaveBeenCalled();
});

// REQ-UG-HOLD-DIRECTORY-SYNC-WITH-SINGLE-SIGN-ON-20261117 (#9037).
it.each([
  ['held', () => Promise.resolve(false)],
  ['unreadable', () => Promise.reject(new Error('offline'))],
])('leaves the directory sync card out while its release read is %s', async (_state, answer) => {
  mock.load.mockResolvedValue(connected);
  mock.scimReleased.mockImplementation(answer);
  mount();
  expect(await screen.findByText('SMS (Twilio)')).toBeInTheDocument();
  await act(async () => {});
  expect(mock.scimReleased).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('SCIM provisioning')).not.toBeInTheDocument();
  expect(screen.queryByText(/SCIM directory provisioning/)).not.toBeInTheDocument();
});

// Round 1 of #9064: Try again reads the release again, so a transient
// failure does not keep a released card hidden until the screen remounts.
it('reads the directory sync release again from Try again', async () => {
  mock.load.mockRejectedValueOnce(new Error('backend unavailable'));
  mock.scimReleased.mockRejectedValueOnce(new Error('backend unavailable'));
  mount();
  expect(await screen.findByText('Setup unavailable')).toBeInTheDocument();
  expect(mock.scimReleased).toHaveBeenCalledTimes(1);
  mock.load.mockResolvedValueOnce(connected);
  mock.scimReleased.mockResolvedValueOnce(true);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('SCIM provisioning')).toBeInTheDocument();
  expect(mock.scimReleased).toHaveBeenCalledTimes(2);
});

it('shows the directory sync card once the server answers released', async () => {
  mock.load.mockResolvedValue(connected);
  mock.scimReleased.mockResolvedValue(true);
  mount();
  expect(await screen.findByText('SCIM provisioning')).toBeInTheDocument();
  expect(screen.getByText(/SCIM directory provisioning is set up by an organization admin/)).toBeInTheDocument();
});


it.each([
  ['en', ['Setup requested', 'Connected', 'Configured', 'Disabled', 'Not set up', 'Needs attention', 'Connection status unavailable'], 'Revoked'],
  ['es', ['Configuración solicitada', 'Conectada', 'Configurada', 'Deshabilitada', 'Sin configurar', 'Necesita atención', 'Estado de la conexión no disponible'], 'Revocada'],
])('uses plain connection states in %s after a successful read', async (language, labels, revoked) => {
  mock.language = language;
  const cards = [
    ['google_calendar', 'Google Calendar', 'requested'],
    ['twilio', 'SMS (Twilio)', 'connected'],
    ['microsoft_calendar', 'Microsoft Calendar', 'configured'],
    ['constant_contact', 'Constant Contact', 'disabled'],
    ['google_drive', 'Google Drive', null],
    ['customer_webhooks', 'Webhooks', 'degraded'],
    ['customer_api', 'API keys', 'future_state'],
  ];
  mock.load.mockResolvedValue(cards.flatMap(([provider, , status]) => status === null ? [] : [
    { id: provider, provider, status, allowChapterOverrides: false },
  ]));
  mount();

  await screen.findByRole('heading', { name: 'Webhooks' });
  for (const [index, [, name]] of cards.entries()) {
    const spanishName = { 'Organization agreement uploads': 'Carga de convenios de la organización', 'API keys': 'Claves de API' }[name];
    const card = screen.getByRole('heading', { name: language === 'es' ? spanishName ?? name : name }).closest('article');
    expect(within(card).getByTestId('status-pill').textContent).toBe(labels[index]);
    if (name === 'Organization agreement uploads') {
      expect(within(card).getByText(language === 'es'
        ? 'Sube los convenios de tu organización a la biblioteca de conocimiento. Los borradores creados a partir de esos archivos deben revisarse antes de aparecer en las búsquedas.'
        : 'Upload your organization’s own agreements to the Knowledge library. Drafts created from those files must be reviewed before they appear in search.')).toBeVisible();
    }
  }
  // The contract-ingest card is left out of this edition; the revoked state is
  // read on another provider instead.
  cleanup();
  mock.load.mockResolvedValue([{ id: 'constant_contact', provider: 'constant_contact', status: 'revoked', allowChapterOverrides: false }]);
  mount();
  const revokedCard = (await screen.findByRole('heading', { name: 'Constant Contact' })).closest('article');
  expect(within(revokedCard).getByTestId('status-pill').textContent).toBe(revoked);
});
