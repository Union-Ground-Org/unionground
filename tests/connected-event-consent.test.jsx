import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EventContactSettings } from '../src/features/connectedWorkflows/EventContactSettings.jsx';
import { EventDiscussion } from '../src/features/connectedWorkflows/EventDiscussion.jsx';
import { createConnectedWorkflowApi } from '../src/features/connectedWorkflows/api.js';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';

const reference = { kind: 'event', id: 'event-1' };
const context = { available: true, canManageOrganizer: true, canContactOptIn: true, contactOptIn: false, organizer: { id: 'organizer-1', label: 'Alex' } };
const api = () => ({
  eventOrganizerCandidates: vi.fn().mockResolvedValue({ items: [{ id: 'organizer-1', label: 'Alex' }], nextCursor: null }),
  setEventOrganizer: vi.fn().mockResolvedValue({}), setEventContactOptIn: vi.fn().mockResolvedValue({}),
  recipients: vi.fn().mockResolvedValue({ items: [{ id: 'participant-1', label: 'Sam' }], nextCursor: null }),
  eventMessages: vi.fn().mockResolvedValue({ items: [{ id: 'm1', mine: false, senderRole: 'participant', body: 'Can we meet at the accessible entrance?', createdAt: '2026-09-29T13:00:00Z' }], nextCursor: null }),
});
const run = (work) => work();

it.each([
  ['en', null, 'Sep 29, 2026, 9:00 AM EDT'],
  ['es', null, '29 sept 2026, 9:00 a. m. EDT'],
  ['en', { eventZone: 'America/Los_Angeles' }, 'Sep 29, 2026, 6:00 AM PDT'],
  ['es', { eventZone: 'America/Los_Angeles' }, '29 sept 2026, 6:00 a. m. PDT'],
])('shows the event discussion timestamp in the shared zone for %s with %j', async (lang, timezone, label) => {
  render(<LanguageProvider lang={lang}>
    <EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant', timezone }} api={api()} />
  </LanguageProvider>);
  expect(await screen.findByText(label)).toHaveAttribute('datetime', '2026-09-29T13:00:00Z');
});

const earlierPageFailures = [
  {
    failure: 'offline',
    response: { status: 0, error: { code: '', message: 'TypeError: Failed to fetch' } },
    canKeepLoadedMessages: true,
    en: 'Earlier messages couldn’t be loaded. Check your connection and try again.',
    es: 'No se pudieron cargar los mensajes anteriores. Revisa tu conexión e inténtalo de nuevo.',
  },
  {
    failure: 'expired sign-in',
    response: { status: 401, error: { code: 'PGRST301', message: 'JWT expired' } },
    en: 'Your sign-in could not be verified. Sign in again to load earlier messages.',
    es: 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cargar los mensajes anteriores.',
  },
  {
    failure: 'incomplete verification',
    response: { status: 403, error: { code: '42501', details: 'cw:not_authorized', message: 'authentication required' } },
    en: 'Earlier messages require a verified sign-in. Sign in again and complete any required verification.',
    es: 'Para ver los mensajes anteriores, verifica tu inicio de sesión. Vuelve a iniciar sesión y completa la verificación requerida.',
  },
  {
    failure: 'restricted PIN session',
    response: { status: 403, error: { code: '42501', message: 'step-up required', hint: 'Sign in with your password to continue.' } },
    en: 'To load earlier messages, sign in with your password.',
    es: 'Para cargar los mensajes anteriores, inicia sesión con tu contraseña.',
  },
  {
    failure: 'refused cursor',
    response: { status: 400, error: { code: '22023', details: 'cw:invalid_input:cursor', message: 'invalid cursor' } },
    en: 'The server rejected this request for earlier messages. Reopen the discussion and try again.',
    es: 'El servidor rechazó la solicitud de mensajes anteriores. Vuelve a abrir la conversación e inténtalo de nuevo.',
  },
  {
    failure: 'unavailable discussion',
    response: { status: 200, data: { available: false, items: [], nextCursor: null } },
    en: 'Earlier messages are no longer available. Reopen the meeting to check whether you can still see the discussion.',
    es: 'Los mensajes anteriores ya no están disponibles. Vuelve a abrir la reunión para comprobar si aún puedes ver la conversación.',
  },
  {
    failure: 'unknown server failure',
    response: { status: 500, error: { code: 'XX000', message: 'internal error' } },
    en: 'Earlier messages couldn’t be loaded. Reopen the discussion and try again.',
    es: 'No se pudieron cargar los mensajes anteriores. Vuelve a abrir la conversación e inténtalo de nuevo.',
  },
];

const recoveredEarlierPage = {
  available: true,
  items: [{ id: 'm0', senderRole: 'organizer', body: 'Recovered earlier message', createdAt: '2026-09-29T12:00:00Z' }],
  nextCursor: null,
};

describe.each([
  { lang: 'en', button: 'Earlier messages' },
  { lang: 'es', button: 'Mensajes anteriores' },
])('event discussion pagination in $lang', ({ lang, button }) => {
  it.each(earlierPageFailures)('explains $failure at Earlier messages', async (scenario) => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: {
      available: true,
      items: [{ id: 'm1', mine: false, senderRole: 'organizer', body: 'Fixture message', createdAt: '2026-09-29T13:00:00Z' }],
      nextCursor: 'earlier-page',
    } }).mockResolvedValueOnce(scenario.response).mockResolvedValueOnce({ data: recoveredEarlierPage });
    render(<LanguageProvider lang={lang}>
      <EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant' }} api={createConnectedWorkflowApi({ rpc })} />
    </LanguageProvider>);
    expect(await screen.findByText('Fixture message')).toBeInTheDocument();
    const earlier = screen.getByRole('button', { name: button });
    fireEvent.click(earlier);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(scenario[lang]);
    if (scenario.response.data?.available === false) {
      expect(earlier).not.toBeInTheDocument();
    } else {
      expect(earlier.nextElementSibling).toBe(alert);
      expect(earlier).toBeEnabled();
    }
    if (scenario.canKeepLoadedMessages) {
      expect(screen.getByText('Fixture message')).toBeInTheDocument();
      fireEvent.click(earlier);
      await screen.findByText('Recovered earlier message');
      expect(screen.getByText('Fixture message')).toBeInTheDocument();
      expect(alert).not.toBeInTheDocument();
    } else {
      expect(screen.queryByText('Fixture message')).not.toBeInTheDocument();
    }
    expect(rpc).toHaveBeenLastCalledWith('list_member_event_contact_messages', {
      p_event_id: 'event-1', p_participant_id: null, p_cursor: 'earlier-page', p_limit: 50,
    });
  });
});

const organizerParticipantId = '741cbdfb-df62-40f7-ac19-9d83f63a405a';
const organizerMessageId = '349fd2ab-a475-4708-9393-357c20c2a5d3';
const organizerMessageTime = '2026-09-29T13:00:00Z';
const organizerPeoplePage = {
  status: 'available', reason: null, items: [{ id: organizerParticipantId, label: 'Sam' }],
  nextCursor: JSON.stringify(['sam', organizerParticipantId]),
};
const organizerMessagesPage = {
  available: true,
  items: [{ id: organizerMessageId, mine: false, senderRole: 'participant', body: 'Fixture message', createdAt: organizerMessageTime }],
  nextCursor: JSON.stringify([organizerMessageTime, organizerMessageId]),
};
const organizerMessageFailures = [...earlierPageFailures, {
  failure: 'unclassified permission refusal',
  response: { status: 403, error: { code: '42501', message: 'permission denied for function list_member_event_contact_messages' } },
  en: 'The server rejected this request for earlier messages. Reopen the discussion and try again.',
  es: 'El servidor rechazó la solicitud de mensajes anteriores. Vuelve a abrir la conversación e inténtalo de nuevo.',
}];

const peoplePageFailures = [
  {
    failure: 'offline',
    response: { status: 0, error: { code: '', message: 'TypeError: Failed to fetch' } },
    en: 'More participants couldn’t be loaded. Check your connection and try again.',
    es: 'No se pudieron cargar más participantes. Revisa tu conexión e inténtalo de nuevo.',
  },
  {
    failure: 'expired sign-in',
    response: { status: 401, error: { code: 'PGRST301', message: 'JWT expired' } },
    en: 'Your sign-in could not be verified. Sign in again to load more participants.',
    es: 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cargar más participantes.',
  },
  {
    failure: 'incomplete verification',
    response: { status: 403, error: { code: '42501', details: 'cw:not_authorized', message: 'authentication required' } },
    en: 'To load more participants, sign in again and complete any required verification.',
    es: 'Para cargar más participantes, vuelve a iniciar sesión y completa la verificación requerida.',
  },
  {
    failure: 'refused cursor',
    response: { status: 400, error: { code: '22023', details: 'cw:invalid_input:cursor', message: 'invalid cursor' } },
    en: 'The server rejected the request for more participants. Reopen the meeting and try again.',
    es: 'El servidor rechazó la solicitud para cargar más participantes. Vuelve a abrir la reunión e inténtalo de nuevo.',
  },
  {
    failure: 'unavailable participants',
    response: { status: 200, data: { status: 'unavailable', reason: 'scope_changed', items: [], nextCursor: null } },
    en: 'The participant list is no longer available. Reopen the meeting to check whether you can still see it.',
    es: 'La lista de participantes ya no está disponible. Vuelve a abrir la reunión para comprobar si aún puedes verla.',
  },
  {
    failure: 'unknown server failure',
    response: { status: 500, error: { code: 'XX000', message: 'internal error' } },
    en: 'More participants couldn’t be loaded. Reopen the meeting and try again.',
    es: 'No se pudieron cargar más participantes. Vuelve a abrir la reunión e inténtalo de nuevo.',
  },
];

function renderOrganizerDiscussion(rpc, lang) {
  return render(<LanguageProvider lang={lang}>
    <EventDiscussion reference={reference} context={{ ...context, contactRole: 'organizer' }} api={createConnectedWorkflowApi({ rpc })} />
  </LanguageProvider>);
}

describe.each([
  { lang: 'en', messagesButton: 'Earlier messages', peopleButton: 'More participants' },
  { lang: 'es', messagesButton: 'Mensajes anteriores', peopleButton: 'Más participantes' },
])('organizer discussion pagination in $lang', ({ lang, messagesButton, peopleButton }) => {
  it.each(organizerMessageFailures)('explains $failure at the organizer’s Earlier messages', async (scenario) => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: organizerPeoplePage })
      .mockResolvedValueOnce({ data: organizerMessagesPage })
      .mockResolvedValueOnce(scenario.response)
      .mockResolvedValueOnce({ data: recoveredEarlierPage });
    renderOrganizerDiscussion(rpc, lang);

    await screen.findByRole('option', { name: 'Sam' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: organizerParticipantId } });
    expect(await screen.findByText('Fixture message')).toBeInTheDocument();
    const earlier = screen.getByRole('button', { name: messagesButton });
    fireEvent.click(earlier);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(scenario[lang]);
    if (scenario.response.data?.available === false) {
      expect(earlier).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Sam' })).not.toBeInTheDocument();
    } else {
      expect(earlier.nextElementSibling).toBe(alert);
      expect(earlier).toBeEnabled();
    }
    if (scenario.canKeepLoadedMessages) {
      expect(screen.getByText('Fixture message')).toBeInTheDocument();
      fireEvent.click(earlier);
      await screen.findByText('Recovered earlier message');
      expect(screen.getByText('Fixture message')).toBeInTheDocument();
      expect(alert).not.toBeInTheDocument();
    } else {
      expect(screen.queryByText('Fixture message')).not.toBeInTheDocument();
    }
    expect(rpc).toHaveBeenLastCalledWith('list_member_event_contact_messages', {
      p_event_id: 'event-1', p_participant_id: organizerParticipantId, p_cursor: organizerMessagesPage.nextCursor, p_limit: 50,
    });
  });

  it.each(peoplePageFailures)('explains $failure at More participants', async (scenario) => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: organizerPeoplePage })
      .mockResolvedValueOnce(scenario.response);
    renderOrganizerDiscussion(rpc, lang);

    const sam = await screen.findByRole('option', { name: 'Sam' });
    const more = screen.getByRole('button', { name: peopleButton });
    fireEvent.click(more);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(scenario[lang]);
    if (scenario.response.data?.status === 'unavailable') {
      expect(more).not.toBeInTheDocument();
      expect(sam).not.toBeInTheDocument();
      expect(screen.getByRole('combobox').closest('label').nextElementSibling).toBe(alert);
    } else {
      expect(more).toBeEnabled();
      expect(sam).toBeInTheDocument();
      expect(more.nextElementSibling).toBe(alert);
    }
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('list_connected_workflow_recipients', {
      p_kind: 'event', p_id: 'event-1', p_chapter_id: null, p_organization_id: null, p_cursor: organizerPeoplePage.nextCursor, p_limit: 25,
    });
  });

  it('keeps the selected discussion if loading more participants loses its connection', async () => {
    const offline = peoplePageFailures[0];
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: organizerPeoplePage })
      .mockResolvedValueOnce({ data: organizerMessagesPage })
      .mockResolvedValueOnce(offline.response);
    renderOrganizerDiscussion(rpc, lang);

    await screen.findByRole('option', { name: 'Sam' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: organizerParticipantId } });
    await screen.findByText('Fixture message');
    const more = screen.getByRole('button', { name: peopleButton });
    fireEvent.click(more);

    expect(await screen.findByRole('alert')).toHaveTextContent(offline[lang]);
    expect(screen.getByText('Fixture message')).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveValue(organizerParticipantId);
    expect(more).toBeEnabled();
  });

  it('keeps the picker and ends pagination on an available empty page', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: organizerPeoplePage })
      .mockResolvedValueOnce({ data: { status: 'available', reason: null, items: [], nextCursor: null } });
    renderOrganizerDiscussion(rpc, lang);

    const more = await screen.findByRole('button', { name: peopleButton });
    fireEvent.click(more);

    await waitFor(() => expect(more).not.toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Sam' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('event organizer and attendee consent', () => {
  it.each([
    ['organizer', 'success'], ['organizer', 'failure'],
    ['participant', 'success'], ['participant', 'failure'],
  ])('ignores an earlier page %s %s after switching meetings', async (contactRole, result) => {
    let finish;
    const rpc = vi.fn();
    if (contactRole === 'organizer') rpc.mockResolvedValueOnce({ data: organizerPeoplePage });
    rpc.mockResolvedValueOnce({ data: organizerMessagesPage })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ data: {
        available: true,
        items: [{ ...organizerMessagesPage.items[0], body: 'Current event message' }],
        nextCursor: null,
      } });
    const client = createConnectedWorkflowApi({ rpc });
    const eventDiscussion = (id) => <EventDiscussion reference={{ ...reference, id }} context={{ ...context, contactRole }} api={client} />;
    const view = render(eventDiscussion('event-1'));
    if (contactRole === 'organizer') {
      await screen.findByRole('option', { name: 'Sam' });
      fireEvent.change(screen.getByRole('combobox'), { target: { value: organizerParticipantId } });
    }

    fireEvent.click(await screen.findByRole('button', { name: 'Earlier messages' }));
    view.rerender(eventDiscussion('event-2'));
    await screen.findByText('Current event message');
    const response = result === 'success'
      ? { data: organizerMessagesPage }
      : { status: 0, error: { code: '', message: 'TypeError: Failed to fetch' } };
    await act(async () => finish(response));

    expect(screen.getByText('Current event message')).toBeInTheDocument();
    expect(screen.queryByText('Fixture message')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('pages organizer candidates without duplicating an existing choice', async () => {
    const client = api();
    client.eventOrganizerCandidates.mockResolvedValueOnce({ items: [{ id: 'organizer-1', label: 'Alex' }], nextCursor: 'next' }).mockResolvedValueOnce({ items: [{ id: 'organizer-1', label: 'Alex' }, { id: 'organizer-2', label: 'Pat' }], nextCursor: null });
    render(<EventContactSettings reference={reference} context={context} api={client} staffAccess run={run} refresh={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose organizer' })); fireEvent.click(await screen.findByRole('button', { name: 'More organizers' }));
    await screen.findByRole('option', { name: 'Pat' }); expect(screen.getAllByRole('option', { name: 'Alex' })).toHaveLength(1);
    expect(client.eventOrganizerCandidates).toHaveBeenLastCalledWith('event-1', 'next');
    expect(client.setEventOrganizer).not.toHaveBeenCalled();
  });
  it('withdraws existing contact consent only after Save', async () => {
    const client = api(); render(<EventContactSettings reference={reference} context={{ ...context, contactOptIn: true }} api={client} run={run} refresh={vi.fn()} />);
    expect(screen.getByRole('checkbox')).toBeChecked(); fireEvent.click(screen.getByRole('checkbox')); expect(client.setEventContactOptIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save contact preference' }));
    await waitFor(() => expect(client.setEventContactOptIn).toHaveBeenCalledWith('event-1', false, 'organizer-1'));
  });
  it('requires separate selection and save to change the organizer', async () => {
    const client = api();
    const onNotice = vi.fn();
    render(<EventContactSettings reference={reference} context={{ ...context, organizer: null }} api={client} staffAccess run={run} refresh={vi.fn()} onNotice={onNotice} />);
    expect(client.eventOrganizerCandidates).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Choose organizer' }));
    const select = await screen.findByRole('combobox', { name: 'Organizer' });
    expect(select).toHaveValue(''); expect(client.setEventOrganizer).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: 'organizer-1' } });
    expect(client.setEventOrganizer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save organizer' }));
    await waitFor(() => expect(client.setEventOrganizer).toHaveBeenCalledWith('event-1', 'organizer-1', null));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith('Organizer setting saved.'));
  });
  it('sends the event version the organizer editor opened with', async () => {
    const client = api();
    render(<EventContactSettings reference={reference} context={{ ...context, organizer: null, eventVersion: 7 }} api={client} staffAccess run={run} refresh={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose organizer' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Organizer' }), { target: { value: 'organizer-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save organizer' }));
    await waitFor(() => expect(client.setEventOrganizer).toHaveBeenCalledWith('event-1', 'organizer-1', 7));
  });
  it('does not infer attendee consent from opening the event or changing a checkbox', async () => {
    const client = api();
    render(<EventContactSettings reference={reference} context={context} api={client} run={run} refresh={vi.fn()} />);
    const consent = screen.getByRole('checkbox');
    expect(consent).not.toBeChecked();
    expect(client.setEventContactOptIn).not.toHaveBeenCalled();
    fireEvent.click(consent);
    expect(client.setEventContactOptIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save contact preference' }));
    await waitFor(() => expect(client.setEventContactOptIn).toHaveBeenCalledWith('event-1', true, 'organizer-1'));
  });
  it('allows an explicit save of no organizer to revoke the assignment', async () => {
    const client = api();
    render(<EventContactSettings reference={reference} context={{ ...context, organizer: { id: 'organizer-1', label: 'Alex' } }} api={client} staffAccess run={run} refresh={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose organizer' }));
    const select = await screen.findByRole('combobox', { name: 'Organizer' });
    fireEvent.change(select, { target: { value: '' } });
    expect(select.checkValidity()).toBe(true);
    expect(client.setEventOrganizer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save organizer' }));
    await waitFor(() => expect(client.setEventOrganizer).toHaveBeenCalledWith('event-1', null, null));
  });
  // #9470 (W7-22): a save says so next to its button, only after the server accepts it.
  it('says the contact preference was saved, and forgets it on the next change', async () => {
    const client = api();
    render(<EventContactSettings reference={reference} context={context} api={client} run={run} refresh={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Save contact preference' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Contact preference saved.'));
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
  it('keeps the saved line when the event catches up to the saved value, and drops it when the value changes again', async () => {
    const client = api();
    const props = { reference, api: client, run, refresh: vi.fn() };
    const { rerender } = render(<EventContactSettings {...props} context={context} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Save contact preference' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Contact preference saved.'));
    rerender(<EventContactSettings {...props} context={{ ...context, contactOptIn: true }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Contact preference saved.');
    rerender(<EventContactSettings {...props} context={{ ...context, contactOptIn: false }} />);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
  it('says nothing when the save is refused, and speaks Spanish on a Spanish page', async () => {
    const client = api(); client.setEventContactOptIn.mockRejectedValueOnce(new Error('refused'));
    render(<LanguageProvider lang="es"><EventContactSettings reference={reference} context={context} api={client} run={(work) => work().catch(() => {})} refresh={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar preferencia de contacto' }));
    await waitFor(() => expect(client.setEventContactOptIn).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status')).toHaveTextContent('');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar preferencia de contacto' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Preferencia de contacto guardada.'));
  });
  it('does not expose organizer management under the worker identity', () => {
    render(<EventContactSettings reference={reference} context={context} api={api()} staffAccess={false} run={run} refresh={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Choose organizer' })).not.toBeInTheDocument();
  });
  it('requires the organizer to choose an authorized participant before reading a discussion', async () => {
    const client = api();
    render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'organizer' }} api={client} />);
    await screen.findByRole('option', { name: 'Sam' });
    expect(client.eventMessages).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Participant' }), { target: { value: 'participant-1' } });
    expect(await screen.findByText('Can we meet at the accessible entrance?')).toBeInTheDocument();
    expect(client.eventMessages).toHaveBeenCalledWith('event-1', 'participant-1');
  });
  it('clears already displayed history when a later page refuses access', async () => {
    const client = api();
    client.eventMessages.mockResolvedValueOnce({ items: [{ id: 'm1', mine: false, senderRole: 'organizer', body: 'Private event message', createdAt: '2026-09-29T13:00:00Z' }], nextCursor: 'older' })
      .mockResolvedValueOnce({ available: false, items: [], nextCursor: null });
    render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant' }} api={client} />);
    await screen.findByText('Private event message');
    fireEvent.click(screen.getByRole('button', { name: 'Earlier messages' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('Private event message')).not.toBeInTheDocument();
  });
  it('pages the authorized attendee picker and shows only the selected discussion in chronological order', async () => {
    const client = api();
    client.recipients.mockResolvedValueOnce({ items: [{ id: 'participant-1', label: 'Sam' }], nextCursor: 'people-next' }).mockResolvedValueOnce({ items: [{ id: 'participant-1', label: 'Sam' }, { id: 'participant-2', label: 'Pat' }], nextCursor: null });
    const message = (id, body, extra = {}) => ({ id, body, mine: false, senderRole: 'organizer', createdAt: '2026-10-01T12:00:00-04:00', ...extra });
    client.eventMessages.mockResolvedValueOnce({ items: [message('b', 'Newer', { mine: true })], nextCursor: 'messages-next' }).mockResolvedValueOnce({ items: [message('a', 'Do not display removed words', { redacted: true }), message('b', 'Newer', { mine: true }), message('c', 'Attendee words', { senderRole: 'participant' })], nextCursor: null });
    render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'organizer' }} api={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'More participants' })); await screen.findByRole('option', { name: 'Pat' });
    expect(screen.getAllByRole('option', { name: 'Sam' })).toHaveLength(1); expect(client.eventMessages).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Participant' }), { target: { value: 'participant-2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier messages' })); await screen.findByText('Message removed');
    expect(screen.getAllByText('Newer')).toHaveLength(1); expect(screen.queryByText('Do not display removed words')).not.toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument(); expect(screen.getByText('Attendee')).toBeInTheDocument();
    expect(client.eventMessages).toHaveBeenLastCalledWith('event-1', 'participant-2', 'messages-next');
  });
  it('clears an earlier page on failure and retries with the same cursor', async () => {
    const client = api();
    client.eventMessages
      .mockResolvedValueOnce({ items: [{ id: 'one', body: 'Earlier private words', mine: false, senderRole: 'organizer', createdAt: '2026-10-01T12:00:00-04:00' }], nextCursor: 'next' })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ items: [{ id: 'two', body: 'Retry page', mine: false, senderRole: 'organizer', createdAt: '2026-10-01T11:00:00-04:00' }], nextCursor: null });
    render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant' }} api={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier messages' })); await screen.findByRole('alert'); expect(screen.queryByText('Earlier private words')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier messages' }));
    expect(await screen.findByText('Retry page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(client.eventMessages).toHaveBeenLastCalledWith('event-1', null, 'next');
  });
  it.each(['rejected', 'unavailable'])('fails closed when the initial discussion is %s', async (failure) => {
    const client = api(); if (failure === 'rejected') client.eventMessages.mockRejectedValue(new Error('network')); else client.eventMessages.mockResolvedValue({ available: false, items: [] });
    render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant' }} api={client} />);
    await screen.findByRole('alert'); expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it('discards an old event read after navigation changes the exact meeting', async () => {
    const client = api(); let finish;
    client.eventMessages.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue({ items: [], nextCursor: null });
    const view = render(<EventDiscussion reference={reference} context={{ ...context, contactRole: 'participant' }} api={client} />);
    await waitFor(() => expect(client.eventMessages).toHaveBeenCalled()); view.rerender(<EventDiscussion reference={{ kind: 'event', id: 'new-event' }} context={{ ...context, contactRole: 'participant' }} api={client} />);
    await screen.findByText('No messages in this discussion.');
    await act(async () => finish({ items: [{ id: 'old', body: 'Old private words' }], nextCursor: null })); expect(screen.queryByText('Old private words')).not.toBeInTheDocument();
  });
});
