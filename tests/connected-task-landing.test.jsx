import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectedTaskLanding } from '../src/features/connectedWorkflows/ConnectedTaskLanding.jsx';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';
import { loadAuthorizedChapterTask } from '../src/lib/memberApi.js';

const show = (data) => <ul>{data.tasks.map((task) => <li key={task.id}>{task.title}</li>)}</ul>;
describe('authorized task arrival outside the board window', () => {
  it('keeps ordinary board tasks when no exact task was requested', () => {
    const load = vi.fn();
    render(<ConnectedTaskLanding data={{ tasks: [{ id: 'listed', title: 'Board task' }] }} scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding>);
    expect(screen.getByText('Board task')).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
  });
  it.each([
    ['en', 'Could not load this task.', 'Try again'],
    ['es', 'No se pudo cargar esta tarea.', 'Reintentar'],
  ])('announces a failed read and retries the same task in %s', async (lang, failure, retry) => {
    const load = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id: 'linked', title: 'Recovered task' });
    render(<LanguageProvider lang={lang}><ConnectedTaskLanding data={{ tasks: [{ id: 'linked', title: 'Cached task' }] }} requestedId="linked" scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding></LanguageProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(failure);
    expect(screen.queryByText('Cached task')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: retry }));
    await screen.findByText('Recovered task');
    expect(load.mock.calls).toEqual([['linked'], ['linked']]);
  });
  it.each([
    ['en', 'This task is no longer available.'],
    ['es', 'Esta tarea ya no está disponible.'],
  ])('announces an unavailable task without a retry in %s', async (lang, unavailable) => {
    const query = { select: () => query, eq: () => query, is: () => query, maybeSingle: async () => ({ data: null }) };
    const client = { from: vi.fn().mockReturnValue(query) };
    const load = (id) => loadAuthorizedChapterTask(client, id);
    render(<LanguageProvider lang={lang}><ConnectedTaskLanding data={{ tasks: [{ id: 'linked', title: 'Cached task' }] }} requestedId="linked" scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding></LanguageProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Cached task')).not.toBeInTheDocument();
    expect(client.from.mock.calls).toEqual([['chapter_tasks']]);
  });
  it('treats a missing task in the current scope as unavailable', async () => {
    const load = vi.fn().mockResolvedValue(null);
    render(<ConnectedTaskLanding data={{ tasks: [{ id: 'linked', title: 'Cached task' }] }} requestedId="linked" scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding>);
    expect(await screen.findByRole('alert')).toHaveTextContent('This task is no longer available.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Cached task')).not.toBeInTheDocument();
  });
  it('loads the exact task after navigation even before a board window is available', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'linked', title: 'Authorized follow-up' });
    render(<ConnectedTaskLanding data={{}} requestedId="linked" scopeKey="member:chapter:steward" loadTask={load}>{show}</ConnectedTaskLanding>);
    expect(screen.getByRole('status')).toHaveTextContent('Checking task access');
    await screen.findByText('Authorized follow-up');
    expect(load).toHaveBeenCalledWith('linked');
  });
  it('removes a previously loaded task when the current scope refuses its reread', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'linked', title: 'Previously available' });
    const mounted = render(<ConnectedTaskLanding data={{ tasks: [] }} requestedId="linked" scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding>);
    await screen.findByText('Previously available');
    load.mockRejectedValue({ code: '42501' });
    mounted.rerender(<ConnectedTaskLanding data={{ tasks: [{ id: 'other', title: 'Other task' }] }} requestedId="linked" scopeKey="staff" loadTask={load}>{show}</ConnectedTaskLanding>);
    expect(await screen.findByRole('alert')).toHaveTextContent('This task is no longer available.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Previously available')).not.toBeInTheDocument();
  });
  it.each(['success', 'failure'])('discards a late %s after the selected source or identity changes', async (outcome) => {
    let complete;
    const load = vi.fn().mockImplementationOnce(() => new Promise((resolve, reject) => {
      complete = () => outcome === 'success' ? resolve({ id: 'first', title: 'Old task' }) : reject(new Error('network'));
    })).mockResolvedValue({ id: 'second', title: 'Second task' });
    const mounted = render(<ConnectedTaskLanding data={{ tasks: [] }} requestedId="first" scopeKey="chapter-a" loadTask={load}>{show}</ConnectedTaskLanding>);
    await waitFor(() => expect(load).toHaveBeenCalledWith('first'));
    mounted.rerender(<ConnectedTaskLanding data={{ tasks: [] }} requestedId="second" scopeKey="chapter-b" loadTask={load}>{show}</ConnectedTaskLanding>);
    await screen.findByText('Second task');
    await act(async () => complete());
    expect(screen.getByText('Second task')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Old task')).not.toBeInTheDocument();
  });
  // #15724: Tasks clears ?task= when the task closes; the next render of the
  // page must not mount the board again over an unsaved plan.
  it('keeps the board, and what is typed in it, when the task address is cleared, and mounts it fresh for a new request', async () => {
    const load = vi.fn().mockResolvedValue({ id: 'linked', title: 'Linked task' });
    const board = (data) => <><input aria-label="Plan answer" />{show(data)}</>;
    const landing = (requestedId) => <ConnectedTaskLanding data={{ tasks: [{ id: 'linked', title: 'Linked task' }] }} requestedId={requestedId} scopeKey="staff" loadTask={load}>{board}</ConnectedTaskLanding>;
    const mounted = render(landing('linked'));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Plan answer' }), { target: { value: 'Ask nights' } });
    mounted.rerender(landing(null));
    expect(screen.getByRole('textbox', { name: 'Plan answer' })).toHaveValue('Ask nights');
    mounted.rerender(landing('linked'));
    expect(await screen.findByRole('textbox', { name: 'Plan answer' })).toHaveValue('');
  });
});
