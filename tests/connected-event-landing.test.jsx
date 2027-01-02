import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectedEventLanding } from '../src/features/connectedWorkflows/ConnectedEventLanding.jsx';
import { loadAuthorizedCalendarEvent } from '../src/lib/memberApi.js';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';

const show = (data) => <ul>{data.events.map((event) => <li key={event.id}>{event.title}{event.cancelledAt ? ' — Cancelled' : ''}</li>)}</ul>;
describe('exact authorized event arrival', () => {
  it('keeps ordinary discovery unchanged when no exact event was requested', () => {
    const load = vi.fn();
    render(<ConnectedEventLanding data={{ events: [{ id: 'one', title: 'Discovery meeting' }] }} scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding>);
    expect(screen.getByText('Discovery meeting')).toBeInTheDocument(); expect(load).not.toHaveBeenCalled();
  });
  it('replaces a cached event with a fresh authorized read and preserves other ordinary discovery rows', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'one', title: 'Fresh meeting' });
    render(<ConnectedEventLanding data={{ events: [{ id: 'one', title: 'Stale meeting' }, { id: 'two', title: 'Other meeting' }] }} requestedId="one" scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding>);
    await screen.findByText('Fresh meeting'); expect(screen.getByText('Other meeting')).toBeInTheDocument(); expect(screen.queryByText('Stale meeting')).not.toBeInTheDocument();
  });
  it.each([
    ['en', 'Could not load this meeting.', 'Try again'],
    ['es', 'No se pudo cargar esta reunión.', 'Reintentar'],
  ])('announces a failed read and retries the same event in %s', async (lang, failure, retry) => {
    const load = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id: 'one', title: 'Recovered meeting' });
    render(<LanguageProvider lang={lang}><ConnectedEventLanding data={{ events: [{ id: 'one', title: 'Cached meeting' }] }} requestedId="one" scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding></LanguageProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(failure);
    expect(screen.queryByText('Cached meeting')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: retry }));
    await screen.findByText('Recovered meeting');
    expect(load.mock.calls).toEqual([['one'], ['one']]);
  });
  it.each([
    ['en', 'This meeting is no longer available.'],
    ['es', 'Esta reunión ya no está disponible.'],
  ])('announces an unavailable event without a retry in %s', async (lang, unavailable) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null }) };
    const client = { from: vi.fn().mockReturnValue(query) };
    const load = (id) => loadAuthorizedCalendarEvent(client, id, 'caller', lang);
    render(<LanguageProvider lang={lang}><ConnectedEventLanding data={{ events: [{ id: 'one', title: 'Cached meeting' }] }} requestedId="one" scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding></LanguageProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Cached meeting')).not.toBeInTheDocument();
    expect(client.from.mock.calls).toEqual([['member_events']]);
  });
  it('projects only the authorized event when a staff link grants no general Events entrance', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'selected', title: 'Selected meeting' });
    render(<ConnectedEventLanding data={{ events: [{ id: 'other', title: 'Other cached meeting' }] }} requestedId="selected" scopeKey="staff" loadEvent={load} selectedOnly>{show}</ConnectedEventLanding>);
    await screen.findByText('Selected meeting');
    expect(screen.queryByText('Other cached meeting')).not.toBeInTheDocument();
  });
  it('loads a cancelled event outside the discovery window and clears it after access is lost', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'older', title: 'Earlier meeting', cancelledAt: '2026-09-28T12:00:00-04:00' });
    const view = render(<ConnectedEventLanding data={{ events: [] }} requestedId="older" scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding>);
    await screen.findByText('Earlier meeting — Cancelled');
    expect(load).toHaveBeenCalledWith('older');
    load.mockResolvedValue(null);
    view.rerender(<ConnectedEventLanding data={{ events: [] }} requestedId="older" scopeKey="member" loadEvent={load}>{show}</ConnectedEventLanding>);
    await screen.findByRole('alert');
    expect(screen.queryByText('Earlier meeting — Cancelled')).not.toBeInTheDocument();
  });
  it.each(['success', 'failure'])('discards a late %s from the prior identity', async (outcome) => {
    let complete;
    const load = vi.fn().mockImplementationOnce(() => new Promise((resolve, reject) => {
      complete = () => outcome === 'success' ? resolve({ id: 'old', title: 'Private old meeting' }) : reject(new Error('network'));
    })).mockResolvedValue({ id: 'next', title: 'Current meeting' });
    const view = render(<ConnectedEventLanding data={{ events: [] }} requestedId="old" scopeKey="a" loadEvent={load}>{show}</ConnectedEventLanding>);
    await waitFor(() => expect(load).toHaveBeenCalled());
    view.rerender(<ConnectedEventLanding data={{}} requestedId="next" scopeKey="b" loadEvent={load}>{show}</ConnectedEventLanding>);
    await screen.findByText('Current meeting');
    await act(async () => complete());
    expect(screen.getByText('Current meeting')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Private old meeting')).not.toBeInTheDocument();
  });
  it('reads only the selected event and the caller’s own attendance without inferring contact consent', async () => {
    const responses = {
      member_events: { data: { id: 'event', chapter_id: 'chapter', starts_at: '2026-10-01T12:00:00-04:00', cancelled_at: '2026-09-28T12:00:00-04:00' } },
      member_event_rsvps: { data: { status: 'going' } }, member_event_checkins: { data: null },
    };
    const queries = {};
    const client = { from: vi.fn((table) => {
      const q = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue(responses[table]) };
      q.select.mockReturnValue(q); q.eq.mockReturnValue(q); queries[table] = q; return q;
    }) };
    const result = await loadAuthorizedCalendarEvent(client, 'event', 'caller');
    expect(result).toMatchObject({ id: 'event', rsvpStatus: 'going', checkedIn: false, cancelledAt: '2026-09-28T12:00:00-04:00' });
    expect(result).not.toHaveProperty('contactOptIn');
    expect(queries.member_events.eq).toHaveBeenCalledWith('id', 'event');
    for (const name of ['member_event_rsvps', 'member_event_checkins']) {
      expect(queries[name].eq).toHaveBeenCalledWith('event_id', 'event');
      expect(queries[name].eq).toHaveBeenCalledWith('user_id', 'caller');
    }
    responses.member_events = { data: null };
    await expect(loadAuthorizedCalendarEvent(client, 'event', 'caller')).rejects.toThrow('Event unavailable');
  });
});
