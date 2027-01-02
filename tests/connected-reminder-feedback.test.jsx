import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectedReminders } from '../src/features/connectedWorkflows/ConnectedReminders.jsx';
import { ConnectedWorkflowError, createConnectedWorkflowApi } from '../src/features/connectedWorkflows/api.js';
import { createDemoConnectedWorkflowApi } from '../src/features/connectedWorkflows/demoApi.js';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';

const row = { id: 'reminder', kind: 'event', sourceId: 'event', status: 'scheduled', available: true,
  remindAt: '2099-12-01T14:00:00Z', title: 'Fixture meeting' };
const page = { items: [row], nextCursor: null };
const empty = { items: [], nextCursor: null };
const labels = {
  en: {
    load: 'Load reminders', source: 'Open original', snooze: 'Snooze…', complete: 'Complete', cancel: 'Cancel reminder',
    tomorrow: 'Tomorrow, same time', confirm: 'Set reminder', refresh: 'Refresh reminders',
    loadError: 'Could not load reminders. Try again.', sourceError: 'The original item could not be opened. Try again.',
    snoozeError: 'The reminder was not snoozed. Choose a time within the next 12 months.',
    completeError: 'We could not confirm that the reminder was completed. Refresh reminders before trying again.',
    cancelError: 'The reminder was not cancelled. This reminder is already closed.',
    missing: 'The reminder was not cancelled. This reminder is no longer available.',
    signIn: 'Could not load reminders. Sign in again and complete any required verification.',
    eventCancelled: 'The reminder was not snoozed. The original meeting was cancelled.',
    sourceUnavailable: 'The reminder was not snoozed. The original item is no longer available.',
  },
  es: {
    load: 'Cargar recordatorios', source: 'Abrir origen', snooze: 'Posponer…', complete: 'Completar', cancel: 'Cancelar recordatorio',
    tomorrow: 'Mañana, a la misma hora', confirm: 'Programar recordatorio', refresh: 'Actualizar recordatorios',
    loadError: 'No se pudieron cargar los recordatorios. Inténtalo de nuevo.', sourceError: 'No se pudo abrir el elemento original. Inténtalo de nuevo.',
    snoozeError: 'No se pospuso el recordatorio. Elige una hora dentro de los próximos doce meses.',
    completeError: 'No pudimos confirmar que se completó el recordatorio. Actualiza los recordatorios antes de volver a intentarlo.',
    cancelError: 'No se canceló el recordatorio. Este recordatorio ya está cerrado.',
    missing: 'No se canceló el recordatorio. Este recordatorio ya no está disponible.',
    signIn: 'No se pudieron cargar los recordatorios. Vuelve a iniciar sesión y completa los pasos de verificación que se te pidan.',
    eventCancelled: 'No se pospuso el recordatorio. Se canceló la reunión original.',
    sourceUnavailable: 'No se pospuso el recordatorio. El elemento original ya no está disponible.',
  },
};

function renderReminders(lang, api, onNavigate) {
  render(<LanguageProvider lang={lang}><ConnectedReminders api={api} scopeKey="fixture" onNavigate={onNavigate} /></LanguageProvider>);
}

describe.each(['en', 'es'])('message reminder failure feedback (%s)', (lang) => {
  const c = labels[lang];

  it('says the list failed to load rather than implying a write was sent', async () => {
    renderReminders(lang, { listReminders: vi.fn().mockRejectedValue(new TypeError('connection lost')) });
    fireEvent.click(screen.getByRole('button', { name: c.load }));
    expect(await screen.findByRole('alert')).toHaveTextContent(c.loadError);
    expect(screen.getByRole('button', { name: c.load })).toBeInTheDocument();
  });

  it.each([
    ['source', new TypeError('connection lost')],
    ['snooze', new ConnectedWorkflowError('invalid_input', { reason: 'remind_at' })],
    ['complete', new TypeError('connection lost')],
    ['cancel', new ConnectedWorkflowError('capability_unavailable', { reason: 'reminder_closed' })],
  ])('names the failed %s action and keeps the affected reminder', async (action, failure) => {
    const api = { listReminders: vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce(empty),
      updateReminder: vi.fn().mockRejectedValue(failure) };
    const navigate = vi.fn();
    renderReminders(lang, api, navigate);
    fireEvent.click(screen.getByRole('button', { name: c.load }));
    const card = within(await screen.findByRole('article'));
    fireEvent.click(card.getByRole('button', { name: c[action] }));
    if (action === 'snooze') {
      fireEvent.click(card.getByRole('button', { name: c.tomorrow }));
      fireEvent.click(card.getByRole('button', { name: c.confirm }));
    }
    expect(await card.findByRole('alert')).toHaveTextContent(c[`${action}Error`]);
    expect(card.getByText(row.title)).toBeInTheDocument();
    if (action === 'snooze') expect(card.getByRole('button', { name: c.confirm })).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(api.updateReminder).toHaveBeenCalledTimes(1);
    if (action === 'complete') {
      api.listReminders.mockReset().mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce(empty);
      fireEvent.click(card.getByRole('button', { name: c.refresh }));
      expect(await card.findByRole('alert')).toHaveTextContent(`${c.completeError} ${c.loadError}`);
      expect(card.getByText(row.title)).toBeInTheDocument();
      fireEvent.click(card.getByRole('button', { name: c.refresh }));
      await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument());
      expect(api.updateReminder).toHaveBeenCalledTimes(1);
    }
  });

  it('names a demo reminder that disappeared after the list loaded', async () => {
    const state = { reminders: new Map([[row.id, row]]) };
    renderReminders(lang, createDemoConnectedWorkflowApi({ state }));
    fireEvent.click(screen.getByRole('button', { name: c.load }));
    const card = within(await screen.findByRole('article'));
    state.reminders.delete(row.id);
    fireEvent.click(card.getByRole('button', { name: c.cancel }));
    expect(await card.findByRole('alert')).toHaveTextContent(c.missing);
  });
});

describe.each(['en', 'es'])('specific reminder refusals (%s)', (lang) => {
  const c = labels[lang];

  it('shows verification when the server refuses to list reminders', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { code: '42501', details: 'cw:not_authorized' } });
    renderReminders(lang, createConnectedWorkflowApi({ rpc }));
    fireEvent.click(screen.getByRole('button', { name: c.load }));
    expect(await screen.findByRole('alert')).toHaveTextContent(c.signIn);
  });

  it.each([
    ['eventCancelled', 'event', { id: 'event', cancelledAt: '2026-11-30' }],
    ['sourceUnavailable', 'private_message', { id: 'event', redacted_at: '2026-11-30' }],
    ['sourceUnavailable', 'event', null],
  ])('names a demo snooze refusal when the original becomes %s', async (cause, kind, changedSource) => {
    const data = { member: { id: 'me', chapterId: 'chapter', organizationId: 'org' }, events: [{ id: 'event' }], conversations: [{ id: 'thread', messages: [{ id: 'event' }] }] };
    const state = { reminders: new Map([[row.id, { ...row, kind, reference: { kind, id: row.sourceId, chapterId: 'chapter', organizationId: 'org' } }]]), tasks: new Map(), sources: new Map() };
    const api = createDemoConnectedWorkflowApi({ state, getData: () => data, isStaff: () => false });
    renderReminders(lang, api);
    fireEvent.click(screen.getByRole('button', { name: c.load }));
    const card = within(await screen.findByRole('article'));
    if (kind !== 'event') data.conversations[0].messages = [changedSource];
    else if (changedSource) data.events = [changedSource];
    else delete data.events;
    fireEvent.click(card.getByRole('button', { name: c.snooze }));
    fireEvent.click(card.getByRole('button', { name: c.tomorrow }));
    fireEvent.click(card.getByRole('button', { name: c.confirm }));
    expect(await card.findByRole('alert')).toHaveTextContent(c[cause]);
    expect(state.reminders.get(row.id).remindAt).toBe(row.remindAt);
  });
});
