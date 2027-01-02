import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectedReminders } from '../src/features/connectedWorkflows/ConnectedReminders.jsx';
import { connectedReminderState } from '../src/features/connectedWorkflows/actions.js';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';

// UX-UNIONGROUND-REMINDER-LISTS-HIDE-DELIVERY-AND-DUE-STATE-20261125 (iPhone walk
// row R29, website twin): the reminder cards showed only a time, so a delivered
// reminder and one whose time passed without delivery read as still to come.
const NOW = Date.parse('2026-11-25T12:00:00Z');
describe('connectedReminderState', () => {
  const now = NOW;
  it('names delivered, time passed without delivery, and scheduled; nothing for other statuses', () => {
    expect(connectedReminderState({ status: 'delivered' }, Date.parse('2026-11-19T15:00:00Z'), now)).toBe('delivered');
    expect(connectedReminderState({ status: 'delivered' }, Number.NaN, now)).toBe('delivered');
    expect(connectedReminderState({ status: 'scheduled' }, Date.parse('2026-11-19T15:00:00Z'), now)).toBe('due');
    expect(connectedReminderState({ status: 'pending' }, now, now)).toBe('due');
    expect(connectedReminderState({ status: 'scheduled' }, now + 60_000, now)).toBe('scheduled');
    expect(connectedReminderState({ status: 'scheduled' }, Number.NaN, now)).toBeNull();
    for (const status of ['completed', 'cancelled', 'failed', undefined]) {
      expect(connectedReminderState({ status }, now - 1, now)).toBeNull();
    }
    expect(connectedReminderState(null, now, now)).toBeNull();
  });
});

const items = [
  { id: 'delivered', kind: 'event', status: 'delivered', remindAt: '2026-11-19T15:00:00Z', available: true, title: 'Delivered one', note: '' },
  { id: 'due', kind: 'task', status: 'scheduled', remindAt: '2026-11-25T11:00:00Z', available: true, title: 'Passed one', note: '' },
  { id: 'future', kind: 'private_message', status: 'scheduled', remindAt: '2026-11-25T13:00:00Z', available: true, title: 'Future one', note: '' },
];
describe.each([
  ['en', 'Load reminders', 'Delivered', 'Set for', 'Time passed, not delivered yet', 'Scheduled', 'Nov 19, 2026, 10:00 AM EST'],
  ['es', 'Cargar recordatorios', 'Entregado', 'Programado para', 'Ya pasó la hora, aún no entregado', 'Programado', '19 nov 2026, 10:00 a. m. EST'],
])('website reminder cards in %s', (lang, load, delivered, setFor, due, scheduled, stamp) => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });
  it('lead the time line with what already happened; a delivered row names its time as set', async () => {
    const api = { listReminders: vi.fn().mockResolvedValue({ items, nextCursor: null }), updateReminder: vi.fn() };
    render(<LanguageProvider lang={lang}><ConnectedReminders api={api} scopeKey="member-1" /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: load }));
    const cards = await screen.findAllByRole('article');
    const timeLine = (card) => card.querySelector('time').closest('p').textContent;
    expect(timeLine(cards[0]).startsWith(`${delivered}. ${setFor} `)).toBe(true);
    expect(timeLine(cards[1]).startsWith(`${due}. `)).toBe(true);
    expect(timeLine(cards[2]).startsWith(`${scheduled}. `)).toBe(true);
    expect(within(cards[2]).queryByText(new RegExp(due))).toBeNull();
    const time = cards[0].querySelector('time');
    expect(time).toHaveAttribute('dateTime', '2026-11-19T15:00:00Z');
    expect(time).toHaveTextContent(stamp);
  });
  it.each(['unconfirmed', 'unavailable'])('reports an %s original beside the pressed reminder', async (outcome) => {
    const updateReminder = vi.fn().mockResolvedValue({ available: true, href: '/m/messages' });
    if (outcome === 'unavailable') updateReminder.mockResolvedValueOnce({ available: false });
    else updateReminder.mockRejectedValueOnce(new Error('network'));
    const api = { listReminders: vi.fn().mockResolvedValue({ items, nextCursor: null }), updateReminder };
    const navigate = vi.fn();
    render(<LanguageProvider lang={lang}><ConnectedReminders api={api} scopeKey="member-1" onNavigate={navigate} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: load }));
    const cards = await screen.findAllByRole('article');
    const card = within(cards[2]);
    const open = card.getByRole('button', { name: lang === 'es' ? 'Abrir origen' : 'Open original' });
    fireEvent.click(open);
    const error = outcome === 'unavailable'
      ? (lang === 'es' ? 'El elemento original ya no está disponible.' : 'The original item is no longer available.')
      : (lang === 'es' ? 'No se pudo abrir el elemento original. Inténtalo de nuevo.' : 'The original item could not be opened. Try again.');
    expect(await card.findByRole('alert')).toHaveTextContent(error);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();

    fireEvent.click(open);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/m/messages', { available: true, href: '/m/messages' }));
    expect(api.updateReminder.mock.calls).toEqual([['future', 'open'], ['future', 'open']]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('reports an unconfirmed update beside only the pressed reminder and keeps it for retry', async () => {
    const api = {
      listReminders: vi.fn().mockResolvedValue({ items, nextCursor: null }),
      updateReminder: vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({}),
    };
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><ConnectedReminders api={api} scopeKey="member-1" onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: load }));
    const cards = await screen.findAllByRole('article');
    const card = within(cards[2]);
    const button = card.getByRole('button', { name: lang === 'es' ? 'Completar' : 'Complete' });
    button.focus();
    fireEvent.click(button);
    expect(await card.findByRole('alert')).toHaveTextContent(lang === 'es'
      ? 'No pudimos confirmar que se completó el recordatorio. Actualiza los recordatorios antes de volver a intentarlo.'
      : 'We could not confirm that the reminder was completed. Refresh reminders before trying again.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(button).toHaveFocus();
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(cards[2]).not.toBeInTheDocument());
    expect(api.updateReminder).toHaveBeenNthCalledWith(2, 'future', 'complete', null);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(cards[0]).toBeInTheDocument();
  });

});

