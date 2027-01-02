import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectedRecordActions } from '../src/features/connectedWorkflows/ConnectedRecordActions.jsx';
import { ConnectedReminders } from '../src/features/connectedWorkflows/ConnectedReminders.jsx';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from '../src/lib/workspaceTheme.js';
import { connectedWorkflowsT } from '../src/lib/i18n/connectedWorkflows.js';

const selectedTime = vi.hoisted(() => new Date(Date.now() + 7 * 86400000).toISOString());
vi.mock('../src/components/ReminderTimePicker.jsx', () => ({ ReminderTimePicker: ({ onConfirm, onCancel, busy }) => <div><button disabled={busy} onClick={() => onConfirm(selectedTime)}>Confirm selected time</button><button onClick={onCancel}>Dismiss time chooser</button></div> }));
const reference = { kind: 'task', id: 'task-1' };
const base = { available: true, reference, canMessage: true, canRemind: true, sourceLinks: [] };
const client = (context = base) => ({ context: vi.fn().mockResolvedValue(context), recipients: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), createTask: vi.fn().mockResolvedValue({ task: { id: 'linked' } }), remind: vi.fn().mockResolvedValue({}), send: vi.fn().mockResolvedValue({}) });
async function click(name, root = screen) { const button = await root.findByRole('button', { name }); await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button); }
async function open() { await click('Actions'); }

describe('connected actions across task, reminder and source handoffs', () => {
  it.each(['en', 'es'])('confirms the linked task beside its action and then opens that exact task in %s', async (lang) => {
    const api = client({ ...base, canCreateTask: true }); const openTask = vi.fn();
    api.createTask.mockImplementation(async () => { api.context.mockResolvedValue({ ...base, linkedTask: { id: 'linked' } }); return { task: { id: 'linked' } }; });
    const notice = vi.fn();
    const label = (key) => connectedWorkflowsT(lang, 'connectedWorkflows.actions.' + key);
    render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={reference} api={api} staffAccess onOpenTask={openTask} onNotice={notice} /></LanguageProvider>);
    await click(label('actions'));
    const create = await screen.findByRole('button', { name: label('createTask') });
    create.focus();
    fireEvent.click(create);
    const receipt = await screen.findByText(label('taskReady'));
    const openLinked = screen.getByRole('button', { name: label('openTask') });
    expect(receipt).toHaveAttribute('aria-live', 'polite');
    expect(receipt.previousElementSibling).toContainElement(openLinked);
    expect(openLinked).toBe(create);
    expect(openLinked).toHaveFocus();
    expect(notice).not.toHaveBeenCalled();
    await click(label('openTask'));
    expect(api.createTask).toHaveBeenCalledTimes(1); await waitFor(() => expect(openTask).toHaveBeenCalledWith({ id: 'linked' }, reference));
    expect(screen.queryByText(label('taskReady'))).not.toBeInTheDocument();
    await click(label('actions'));
    expect(screen.queryByRole('button', { name: label('openTask') })).not.toBeInTheDocument();
    await click(label('actions'));
    expect(await screen.findByRole('button', { name: label('openTask') })).toBeInTheDocument();
    expect(screen.queryByText(label('taskReady'))).not.toBeInTheDocument();
  });
  it('uses the page notice once when Meeting tools folds while a linked task is being created', async () => {
    const event = { kind: 'event', id: 'meeting' };
    const api = client({ ...base, reference: event, canCreateTask: true });
    const pending = Promise.withResolvers();
    api.createTask.mockReturnValue(pending.promise);
    const notice = vi.fn();
    const fixture = (open) => <details open={open}><summary>Meeting tools</summary><ConnectedRecordActions reference={event} api={api} staffAccess onNotice={notice} /></details>;
    const view = render(fixture(true));
    await click('Actions');
    await click('Create follow-up task');
    await waitFor(() => expect(api.createTask).toHaveBeenCalledExactlyOnceWith(event));
    view.rerender(fixture(false));
    await act(async () => pending.resolve({ task: { id: 'linked' } }));
    view.rerender(fixture(true));
    expect(screen.getByRole('button', { name: 'Open linked task' })).toBeVisible();
    expect(screen.queryByText('Linked task ready.')).not.toBeInTheDocument();
    expect(notice).toHaveBeenCalledExactlyOnceWith('Linked task ready.');
  });
  it('rechecks an original source before navigation and refuses a removed source', async () => {
    const source = { kind: 'private_message', id: 'message' };
    const api = client({ ...base, sourceLinks: [{ reference: source, label: 'Selected message' }] }); const navigate = vi.fn();
    render(<ConnectedRecordActions reference={reference} api={api} onNavigate={navigate} />);
    await open(); await click('Open source');
    api.context.mockResolvedValueOnce({ available: false }); await click('Selected message');
    await screen.findByText('This item is no longer available.'); expect(navigate).not.toHaveBeenCalled();
    api.context.mockResolvedValueOnce({ available: true, href: '/m/messages?message=message' }); await click('Selected message');
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/m/messages?message=message', expect.objectContaining({ available: true })));
  });
  it('opens a task discussion without sending a message', async () => {
    const api = client({ ...base, discussionHref: '/m/messages?task=task-1' }); const navigate = vi.fn();
    render(<ConnectedRecordActions reference={reference} api={api} onNavigate={navigate} />);
    await open(); await click('Open discussion');
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/m/messages?task=task-1', expect.any(Object))); expect(api.send).not.toHaveBeenCalled();
  });
  it('opens an event discussion with an explicit event identity', async () => {
    const event = { kind: 'event', id: 'event' }; const api = client({ ...base, reference: event, contactRole: 'participant', discussionHref: '/m/events?event=event&discussion=1' });
    api.eventMessages = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    render(<ConnectedRecordActions reference={event} api={api} />); await open(); await click('Open discussion');
    await waitFor(() => expect(api.eventMessages).toHaveBeenCalledWith('event', null));
    await screen.findByText('No messages in this discussion.');
  });
  it('keeps Fern task Actions limited to the server-authorized choices', async () => {
    const api = client({ ...base, canMessage: false });
    render(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
      <ConnectedRecordActions reference={reference} api={api} />
    </WorkspaceThemeContext.Provider>);
    const trigger = screen.getByRole('button', { name: 'Actions' });
    expect(trigger.closest('.fern-work-actions')).not.toBeNull();
    await open();
    expect(screen.queryByRole('button', { name: 'Message…' })).not.toBeInTheDocument();
    await click('Remind me…');
    await click('Confirm selected time');
    await waitFor(() => expect(api.remind).toHaveBeenCalledExactlyOnceWith(reference, selectedTime));
    expect(await screen.findByText('Reminder set.')).toHaveAttribute('aria-live', 'polite');
  });
  it('requires time confirmation, permits dismissal and refuses a reminder after permission is lost', async () => {
    const api = client(); const notice = vi.fn(); render(<ConnectedRecordActions reference={reference} api={api} onNotice={notice} />);
    await open(); await click('Remind me…'); expect(api.remind).not.toHaveBeenCalled(); await click('Dismiss time chooser');
    await click('Remind me…'); await click('Confirm selected time');
    await waitFor(() => expect(api.remind).toHaveBeenCalledWith(reference, selectedTime));
    expect(await screen.findByText('Reminder set.')).toHaveAttribute('aria-live', 'polite');
    expect(notice).not.toHaveBeenCalled();
    await click('Remind me…'); api.context.mockResolvedValue({ ...base, canRemind: false }); await click('Confirm selected time');
    await screen.findByText('This item is no longer available.'); expect(api.remind).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Reminder set.')).not.toBeInTheDocument();
  });
  it.each(['en', 'es'])('confirms the event reminder beside its action only after success in %s', async (lang) => {
    const event = { kind: 'event', id: 'meeting' };
    const api = client({ ...base, reference: event, canMessage: false });
    const pending = Promise.withResolvers();
    api.remind.mockReturnValue(pending.promise);
    const onNotice = vi.fn();
    const label = (key) => connectedWorkflowsT(lang, 'connectedWorkflows.actions.' + key);
    render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={event} api={api} onNotice={onNotice} /></LanguageProvider>);
    await click(label('actions'));
    await click(label('remind'));
    const confirm = await screen.findByRole('button', { name: 'Confirm selected time' });
    confirm.focus();
    fireEvent.click(confirm);
    await waitFor(() => expect(api.remind).toHaveBeenCalledExactlyOnceWith(event, selectedTime));
    expect(screen.queryByText(label('reminderSet'))).not.toBeInTheDocument();

    await act(async () => pending.resolve({}));

    const trigger = screen.getByRole('button', { name: label('remind') });
    const receipt = screen.getByText(label('reminderSet'));
    expect(receipt).toHaveAttribute('aria-live', 'polite');
    expect(receipt.previousElementSibling).toContainElement(trigger);
    expect(trigger).toHaveFocus();
    expect(confirm).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
    await click(label('actions'));
    await click(label('actions'));
    expect(screen.queryByText(label('reminderSet'))).not.toBeInTheDocument();
  });
  it('shows cancelled or unavailable actions without falling back to a default action', async () => {
    const api = client({ available: true, cancelled: true }); const view = render(<ConnectedRecordActions reference={reference} api={api} />);
    await open(); await screen.findByText('This meeting is cancelled.'); expect(screen.getByText('No actions are available.')).toBeInTheDocument();
    view.rerender(<ConnectedRecordActions reference={reference} api={null} />); expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
  it('keeps the composer closed after a refused audience read and offers a fresh retry', async () => {
    const api = client(); api.recipients.mockRejectedValueOnce({ code: 'organizer_changed' });
    render(<ConnectedRecordActions reference={reference} api={api} />); await open(); await click('Message…');
    await screen.findByRole('alert'); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await click('Try again'); await click('Message…'); await screen.findByText('No authorized recipients are available.');
    await click('Cancel'); expect(api.send).not.toHaveBeenCalled();
  });
  it('does not open a draft when the audience read is refused', async () => {
    const api = client(); api.recipients.mockResolvedValue({ status: 'unavailable', items: [] });
    render(<ConnectedRecordActions reference={reference} api={api} />); await open(); await click('Message…');
    await screen.findByText('This item is no longer available.'); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  describe.each([
    {
      lang: 'en', actions: 'Actions', message: 'Message…', send: 'Send message', retry: 'Try again',
      recipient: 'One or more recipients are no longer available. Refresh the list and choose recipients again.',
      source: 'This item is no longer available.',
      scope: 'This item’s organization or campaign no longer matches this view. Refresh the page and try again.',
    },
    {
      lang: 'es', actions: 'Acciones', message: 'Enviar mensaje…', send: 'Enviar mensaje', retry: 'Reintentar',
      recipient: 'Uno o más destinatarios ya no están disponibles. Actualiza la lista y vuelve a elegir destinatarios.',
      source: 'Este elemento ya no está disponible.',
      scope: 'La organización o la campaña de este elemento ya no coincide con esta vista. Actualiza la página y vuelve a intentarlo.',
    },
  ])('message refusals in $lang', ({ lang, actions, message, send, retry, recipient, source, scope }) => {
    it.each([
      ['recipient_unavailable', recipient],
      ['source_unavailable', source],
      ['scope_changed', scope],
    ])('explains %s and restores the draft with a fresh audience', async (code, notice) => {
      const api = client();
      api.recipients.mockResolvedValueOnce({ items: [{ id: 'old', label: 'Old recipient' }], nextCursor: null })
        .mockResolvedValue({ items: [{ id: 'fresh', label: 'Fresh recipient' }], nextCursor: null });
      api.send.mockRejectedValueOnce({ code });
      render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={reference} api={api} /></LanguageProvider>);
      await click(actions);
      await click(message);
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Old recipient' }));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep this draft' } });
      await click(send);

      expect(await screen.findByRole('alert')).toHaveTextContent(notice);
      expect(screen.queryByRole('checkbox', { name: 'Old recipient' })).not.toBeInTheDocument();
      await click(retry);
      expect(await screen.findByRole('textbox')).toHaveValue('Keep this draft');
      expect(screen.getByRole('checkbox', { name: 'Fresh recipient' })).not.toBeChecked();
      expect(screen.getByRole('button', { name: send })).toHaveAttribute('aria-disabled', 'true');
      expect(api.send).toHaveBeenCalledTimes(1);
    });
  });
  describe.each([
    {
      lang: 'en', actions: 'Actions', remind: 'Remind me…', saveContact: 'Save contact preference',
      rate: 'The scheduled reminder limit has been reached. Complete or cancel an existing reminder to make room.',
      organizer: 'This meeting needs an organizer before you can allow contact.',
      selfOrganizer: 'Meeting organizers cannot allow contact for their own meeting.',
      organizerUnavailable: 'That person is no longer eligible to organize this meeting.',
    },
    {
      lang: 'es', actions: 'Acciones', remind: 'Recordarme…', saveContact: 'Guardar preferencia de contacto',
      rate: 'Se alcanzó el límite de recordatorios programados. Completa o cancela un recordatorio para liberar espacio.',
      organizer: 'Esta reunión necesita una persona organizadora para que puedas permitir el contacto.',
      selfOrganizer: 'Las personas organizadoras no pueden permitir el contacto sobre su propia reunión.',
      organizerUnavailable: 'Esa persona ya no puede organizar esta reunión.',
    },
  ])('reminder and organizer refusals in $lang', ({ lang, actions, remind, saveContact, rate, organizer, selfOrganizer, organizerUnavailable }) => {
    it('explains the scheduled reminder limit', async () => {
      const api = client();
      api.remind.mockRejectedValueOnce({ code: 'rate_limited', reason: 'limit_reached' });
      render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={reference} api={api} /></LanguageProvider>);
      await click(actions);
      await click(remind);
      await click('Confirm selected time');
      expect(await screen.findByRole('alert')).toHaveTextContent(rate);
    });

    it('explains why the contact preference needs an organizer', async () => {
      const event = { kind: 'event', id: 'event' };
      const api = client({ ...base, reference: event, organizer: { id: 'old', label: 'Organizer' }, canContactOptIn: true });
      api.setEventContactOptIn = vi.fn().mockRejectedValueOnce({ code: 'organizer_required', reason: 'organizer_required' });
      render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={event} api={api} /></LanguageProvider>);
      await click(actions);
      fireEvent.click(await screen.findByRole('checkbox'));
      await click(saveContact);
      expect(await screen.findByRole('alert')).toHaveTextContent(organizer);
    });

    it('explains why an event organizer cannot opt in to their own meeting', async () => {
      const event = { kind: 'event', id: 'event' };
      const api = client({ ...base, reference: event, organizer: { id: 'self', label: 'Organizer' }, canContactOptIn: true });
      api.setEventContactOptIn = vi.fn().mockRejectedValueOnce({ code: 'capability_unavailable', reason: 'organizer_cannot_opt_in' });
      render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={event} api={api} /></LanguageProvider>);
      await click(actions);
      fireEvent.click(await screen.findByRole('checkbox'));
      await click(saveContact);
      expect(await screen.findByRole('alert')).toHaveTextContent(selfOrganizer);
    });

    it('explains when the selected event organizer is no longer eligible', async () => {
      const event = { kind: 'event', id: 'event' };
      const label = (key) => connectedWorkflowsT(lang, 'connectedWorkflows.eventContact.' + key);
      const api = client({ ...base, reference: event, organizer: { id: 'old', label: 'Old organizer' }, canManageOrganizer: true });
      api.eventOrganizerCandidates = vi.fn().mockResolvedValue({ items: [{ id: 'new', label: 'New organizer' }], nextCursor: null });
      api.setEventOrganizer = vi.fn().mockRejectedValueOnce({ code: 'invalid_input', reason: 'organizer_unavailable' });
      render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={event} api={api} staffAccess /></LanguageProvider>);
      await click(actions);
      await click(label('edit'));
      fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'new' } });
      await click(label('save'));
      expect(await screen.findByRole('alert')).toHaveTextContent(organizerUnavailable);
    });
  });
  it('drops a late context after leaving the selected record', async () => {
    let finish; const api = client(); api.context.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<ConnectedRecordActions reference={reference} api={api} />); await open(); view.unmount();
    await act(async () => finish(base)); expect(api.send).not.toHaveBeenCalled();
  });
});

describe('reminder owner actions and paging', () => {
  it('marks the reminder list ready only after its delayed read paints the source rows', async () => {
    let resolve;
    const api = { listReminders: vi.fn(() => new Promise((yes) => { resolve = yes; })) };
    const view = render(<ConnectedReminders api={api} scopeKey="a" />);
    const list = view.container.querySelector('.connected-reminders');
    expect(list).toHaveAttribute('data-load-state', 'idle');
    await click('Load reminders');
    expect(list).toHaveAttribute('data-load-state', 'loading');
    expect(list).not.toHaveAttribute('aria-busy');
    await act(async () => resolve({ items: [{ id: 'one', kind: 'private_message', sourceId: 'message-one', status: 'scheduled', remindAt: selectedTime }], nextCursor: null }));
    expect(list).toHaveAttribute('data-load-state', 'ready');
    expect(list).not.toHaveAttribute('aria-busy');
    expect(list.querySelector('article')).toHaveAttribute('data-source-id', 'message-one');
  });

  const row = (id, kind = 'task') => ({ id, kind, sourceId: `source-${id}`, status: 'scheduled', remindAt: '2026-10-01T12:00:00-04:00' });
  it('deduplicates pages, opens the reauthorized source, snoozes and cancels', async () => {
    const api = { listReminders: vi.fn().mockResolvedValueOnce({ items: [row('one')], nextCursor: 'next' }).mockResolvedValueOnce({ items: [row('one'), row('two', 'event')], nextCursor: null }), updateReminder: vi.fn().mockResolvedValue({ available: true, href: '/m/tasks?task=one' }) };
    const navigate = vi.fn(); render(<ConnectedReminders api={api} scopeKey="a" onNavigate={navigate} />);
    await click('Load reminders'); await click('More reminders');
    await screen.findByRole('heading', { name: 'Calendar event' }); expect(screen.getAllByRole('button', { name: 'Open original' })).toHaveLength(2);
    const task = within(screen.getByRole('heading', { name: 'Task' }).closest('article'));
    expect(screen.getByRole('heading', { name: 'Task' }).closest('article')).toHaveAttribute('data-source-kind', 'task');
    expect(screen.getByRole('heading', { name: 'Task' }).closest('article')).toHaveAttribute('data-source-id', 'source-one');
    await click('Open original', task); await waitFor(() => expect(navigate).toHaveBeenCalledWith('/m/tasks?task=one', expect.any(Object)));
    await click('Snooze…', task); await click('Dismiss time chooser', task); await click('Snooze…', task); await click('Confirm selected time', task);
    await waitFor(() => expect(api.updateReminder).toHaveBeenCalledWith('one', 'snooze', selectedTime));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Task' }).closest('article').querySelector('time')).toHaveAttribute('dateTime', selectedTime));
    await click('Cancel reminder', task); await waitFor(() => expect(screen.queryByRole('heading', { name: 'Task' })).not.toBeInTheDocument());
    expect(api.listReminders).toHaveBeenLastCalledWith('next');
  });
  it('keeps a failed mutation visible and retries an interrupted list load', async () => {
    const api = { listReminders: vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ items: [row('one', 'private_message')], nextCursor: null }), updateReminder: vi.fn().mockRejectedValue(new Error('network')) };
    render(<ConnectedReminders api={api} scopeKey="a" />); await click('Load reminders'); await screen.findByRole('alert'); await click('Load reminders');
    await click('Cancel reminder'); await screen.findByRole('alert'); expect(screen.getByRole('heading', { name: 'Message' })).toBeInTheDocument();
  });
  it('keeps a failed snooze beside the open picker and clears it when the picker is dismissed', async () => {
    const api = { listReminders: vi.fn().mockResolvedValue({ items: [row('one')], nextCursor: null }), updateReminder: vi.fn().mockRejectedValue(new Error('network')) };
    render(<ConnectedReminders api={api} scopeKey="a" />);
    await click('Load reminders'); await click('Snooze…'); await click('Confirm selected time');
    const card = screen.getByRole('article');
    const local = within(card);
    const alert = await local.findByRole('alert');
    expect(alert.previousElementSibling).toContainElement(local.getByRole('button', { name: 'Confirm selected time' }));
    expect(alert).toHaveTextContent('We could not confirm that the reminder was snoozed. Refresh reminders before trying again.');
    expect(card.querySelector('time')).toHaveAttribute('dateTime', row('one').remindAt);
    await click('Dismiss time chooser', local);
    expect(local.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('ignores a late list after the acting scope is replaced', async () => {
    let finish; const api = { listReminders: vi.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; })) };
    const view = render(<ConnectedReminders api={api} scopeKey="a" />); await click('Load reminders'); view.rerender(<ConnectedReminders api={api} scopeKey="b" />);
    await act(async () => finish({ items: [row('one')], nextCursor: null })); expect(screen.queryByRole('heading', { name: 'Task' })).not.toBeInTheDocument();
    view.rerender(<ConnectedReminders api={null} scopeKey="b" />); expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
