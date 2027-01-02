vi.mock('react', async () => await import('react'));
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  rpc: vi.fn(), list: vi.fn(), open: vi.fn(), remove: vi.fn(), recheck: vi.fn(), alert: vi.fn(),
  announce: vi.fn(),
  writer: { userId: 'member-a', client: async () => ({ rpc: native.rpc }), isCurrent: async () => (await native.writer.check()) === 'current', check: vi.fn(async () => 'current') },
}));
vi.mock('../apps/mobile/src/state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'member-a' }, access_token: 'test-a' } }) }));
vi.mock('../apps/mobile/src/services/supabase', () => ({ captureSessionWriter: () => native.writer }));
vi.mock('react-native', () => ({
  Alert: { alert: native.alert }, Linking: {}, Image: () => null,
  Text: ({ children }) => <span>{children}</span>,
  View: ({ children }) => <div>{children}</div>, TextInput: () => null,
  ActivityIndicator: () => null, Animated: { View: ({ children }) => <div>{children}</div> }, Platform: { OS: 'ios' },
  RefreshControl: () => null, ScrollView: () => null,
  StyleSheet: { create: value => value, hairlineWidth: 1 },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router/build/react-navigation/core/NavigationContext', async () => ({
  NavigationContext: (await import('react')).createContext(null),
}));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: () => null, useSafeAreaInsets: () => ({}) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: () => null }));
vi.mock('../apps/mobile/src/components/PressableScale', () => ({
  PressableScale: ({ children, onPress, disabled, accessibilityRole, accessibilityLabel, accessibilityState }) => (
    <button role={accessibilityRole} aria-label={accessibilityLabel} aria-busy={accessibilityState.busy}
      aria-disabled={accessibilityState.disabled} disabled={disabled} onClick={onPress}>{children}</button>
  ),
  usePressSpring: () => ({}),
}));
vi.mock('../apps/mobile/src/components/FontScaleRelayout', () => ({ FontScaleRelayout: () => null }));
vi.mock('../apps/mobile/src/components/ScreenKeyboardReveal', () => ({ ScreenKeyboardReveal: () => null, useRevealAboveKeyboard: () => ({}) }));
vi.mock('../apps/mobile/src/components/useWordFit', () => ({ useWordFit: () => ({}) }));
vi.mock('../apps/mobile/src/components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => ({ hiddenProps: {} }) }));
vi.mock('../apps/mobile/src/components/NumberFlow', () => ({ NumberFlow: () => null }));
vi.mock('../apps/mobile/src/components/RowHighlight', () => ({ HighlightList: () => null, HighlightRow: () => null }));
vi.mock('../apps/mobile/src/components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../apps/mobile/src/lib/chrome', () => ({}));
vi.mock('../apps/mobile/src/lib/reduceMotion', () => ({ useReduceMotion: () => true }));
// The real hook reads the router's navigation context, and the phone app's
// own packages are not installed for root tests.
vi.mock('../apps/mobile/src/lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
vi.mock('../apps/mobile/src/lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => native.announce, queueAccessibilityAnnouncement: () => {} }));
vi.mock('../apps/mobile/src/services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn() } }));
vi.mock('../apps/mobile/src/services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: () => {} }));
vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../apps/mobile/src/services/attachments', () => ({
  AttachmentSelectionLifecycle: class {
    updateTarget() {} invalidate() {} capture() { return 0; }
  },
  AttachmentError: class extends Error {
    constructor(code, message, details = {}) { super(message); this.code = code; Object.assign(this, details); }
  },
  listAuthorizedAttachments: native.list,
  openAuthorizedAttachment: native.open,
  removeAuthorizedAttachment: native.remove,
  recheckAuthorizedAttachment: native.recheck,
}));

import { AttachmentPanel } from '../apps/mobile/src/components/AttachmentPanel';
import { AttachmentError } from '../apps/mobile/src/services/attachments';
import { Button } from '../apps/mobile/src/components/ui';

const target = { kind: 'case', id: 'case-a' };
const rows = [
  { id: 'file-a', filename: 'Schedule notes.txt', sizeBytes: 83, createdAt: '2026-11-08T12:00:00Z' },
  { id: 'file-b', filename: 'Meeting summary.pdf', sizeBytes: 1024, createdAt: '2026-11-08T12:00:00Z' },
];
beforeEach(() => {
  vi.clearAllMocks();
  native.list.mockResolvedValue(rows);
  native.open.mockResolvedValue(undefined);
  // A database with the archive (20261206094920) answers archived: true and
  // lists the case's archived files; ledger 1215's tests below take it away.
  native.remove.mockResolvedValue({ archived: true });
  native.rpc.mockResolvedValue({ data: { files: [], nextCursor: null }, error: null });
  native.recheck.mockResolvedValue(undefined);
  native.writer.check.mockResolvedValue('current');
});

it('holds removal busy through the receipt and awaited list read', async () => {
  let releaseReceipt; let releaseList;
  const receipt = new Promise(resolve => { releaseReceipt = resolve; });
  const list = new Promise(resolve => { releaseList = resolve; });
  render(<AttachmentPanel target={target} canWrite onChanged={() => receipt} />);
  await screen.findByText(rows[0].filename);
  native.list.mockImplementationOnce(() => list);
  fireEvent.click(screen.getByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  const confirm = native.alert.mock.calls.at(-1)[2].find(item => item.text === 'Archive');
  let operation;
  await act(async () => { operation = confirm.onPress(); });
  // #13874: a held Open says why (the shared wait reason), so it stays reachable and is dimmed for screen readers.
  expect(screen.getByRole('button', { name: `Open securely: ${rows[1].filename}` })).toHaveAttribute('aria-disabled', 'true');
  expect(native.list).toHaveBeenCalledTimes(1);
  await act(async () => { releaseReceipt(); });
  expect(screen.getByRole('button', { name: `Open securely: ${rows[1].filename}` })).toHaveAttribute('aria-disabled', 'true');
  await act(async () => { releaseList([rows[1]]); await operation; });
  expect(await screen.findByRole('button', { name: `Open securely: ${rows[1].filename}` })).toBeEnabled();
  expect(native.remove).toHaveBeenCalledTimes(1);
});

it('retires the accepted removed row under unavailable proof and permits only a read refresh', async () => {
  render(<AttachmentPanel target={target} canWrite />);
  await screen.findByText(rows[0].filename);
  native.writer.check.mockResolvedValue('unavailable');
  fireEvent.click(screen.getByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  const confirm = native.alert.mock.calls.at(-1)[2].find(item => item.text === 'Archive');
  await act(async () => confirm.onPress());
  await act(async () => confirm.onPress());
  expect(screen.queryByRole('button', { name: `Archive file: ${rows[0].filename}` })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh attachments' }));
  await act(async () => {});
  expect(native.list).toHaveBeenCalledTimes(1);
  expect(native.remove).toHaveBeenCalledTimes(1);
});

it('a retained remove confirmation cannot act after its target changes', async () => {
  const rendered = render(<AttachmentPanel target={target} canWrite />);
  await screen.findByText(rows[0].filename);
  fireEvent.click(screen.getByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  const confirm = native.alert.mock.calls.at(-1)[2].find(item => item.text === 'Archive');
  rendered.rerender(<AttachmentPanel target={{ kind: 'case', id: 'case-b' }} canWrite />);
  await screen.findByText(rows[1].filename);
  await act(async () => confirm.onPress());
  expect(native.remove).not.toHaveBeenCalled();
});

it('acknowledges an accepted removal when the continuation proof becomes unavailable', async () => {
  render(<AttachmentPanel target={target} canWrite />);
  await screen.findByText(rows[0].filename);
  native.writer.check.mockResolvedValue('unavailable');
  fireEvent.click(screen.getByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  const confirm = native.alert.mock.calls.at(-1)[2].find(item => item.text === 'Archive');
  await act(async () => confirm.onPress());
  expect(await screen.findByText(/file was archived, but its list could not be refreshed/i)).toBeInTheDocument();
  expect(native.remove).toHaveBeenCalledTimes(1);
  expect(screen.getByText(rows[1].filename)).toBeInTheDocument();
});

it('explains a completed safety check when its continuation proof becomes unavailable', async () => {
  native.open.mockRejectedValueOnce(new AttachmentError('open', 'This file needs a fresh safety check.', { recheckable: true }));
  render(<AttachmentPanel target={target} canWrite />);
  fireEvent.click(await screen.findByRole('button', { name: `Open securely: ${rows[0].filename}` }));
  const retry = await screen.findByRole('button', { name: 'Re-check this file' });
  native.writer.check.mockResolvedValue('unavailable');
  fireEvent.click(retry);
  expect(await screen.findByText(/safety check finished, but authorization could not be verified/i)).toBeInTheDocument();
  expect(native.recheck).toHaveBeenCalledTimes(1);
  expect(screen.getByText(rows[0].filename)).toBeInTheDocument();
});

it('names every rendered attachment action by file while keeping its visible wording', async () => {
  render(<AttachmentPanel target={target} canWrite />);
  await screen.findByText(rows[0].filename);
  // These names belong to the controls themselves, independent of static text.
  for (const { filename } of rows) {
    const open = screen.getByRole('button', { name: `Open securely: ${filename}` });
    const remove = screen.getByRole('button', { name: `Archive file: ${filename}` });
    expect(open).toHaveTextContent(/^Open securely$/);
    expect(remove).toHaveTextContent(/^Archive file$/);
    for (const button of [open, remove]) {
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute('aria-busy', 'false');
      expect(button).toHaveAttribute('aria-disabled', 'false');
    }
  }
  expect(screen.queryByRole('button', { name: 'Open securely', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Archive file', exact: true })).not.toBeInTheDocument();
});

it('retains the target name and busy/disabled states while an authorized open is pending', async () => {
  let finish;
  native.open.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<AttachmentPanel target={target} canWrite />);
  const open = await screen.findByRole('button', { name: 'Open securely: Schedule notes.txt' });
  fireEvent.click(open);
  // The last argument says whether the file is the reader's own. This panel's is
  // not, so its opening is asked into the member's access history first (#15959).
  expect(native.open).toHaveBeenCalledExactlyOnceWith(target, 'file-a', native.writer, 'Open authorized attachment', false);
  expect(open).toHaveAttribute('aria-busy', 'true');
  expect(open).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Open securely: Meeting summary.pdf' })).toHaveAttribute('aria-disabled', 'true');
  const waitReason = 'Wait for the current attachment action to finish.';
  expect(screen.getAllByText(waitReason)[0]).toBeVisible();
  for (const { filename } of rows) {
    const remove = screen.getByRole('button', { name: `Archive file: ${filename}` });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(remove);
  }
  expect(native.announce).toHaveBeenCalledWith(waitReason);
  expect(native.alert).not.toHaveBeenCalled();
  expect(native.remove).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(open).toBeEnabled();
  expect(open).toHaveAttribute('aria-busy', 'false');
  expect(screen.queryByText(waitReason)).not.toBeInTheDocument();
});

it('keeps removal confirmation and its target-specific pending state', async () => {
  let finish;
  native.remove.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<AttachmentPanel target={target} canWrite />);
  const remove = await screen.findByRole('button', { name: 'Archive file: Meeting summary.pdf' });
  fireEvent.click(remove);
  expect(native.remove).not.toHaveBeenCalled();
  const actions = native.alert.mock.calls[0][2];
  expect(actions.map(action => action.text)).toEqual(['Cancel', 'Archive']);
  act(() => actions.find(action => action.text === 'Archive').onPress());
  expect(native.remove).toHaveBeenCalledExactlyOnceWith(target, 'file-b', native.writer);
  expect(remove).toHaveAttribute('aria-busy', 'true');
  expect(remove).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Open securely: Schedule notes.txt' })).toHaveAttribute('aria-disabled', 'true');
  await act(async () => finish({ archived: true }));
  expect(screen.queryByRole('button', { name: 'Archive file: Meeting summary.pdf' })).toBeNull();
  expect(await screen.findByRole('button', { name: 'Archive file: Schedule notes.txt' })).toBeEnabled();
  expect(screen.getByText('File archived.')).toBeInTheDocument();
});

it('keeps read-only authorization: file-specific open actions and no remove actions', async () => {
  render(<AttachmentPanel target={target} canWrite={false} />);
  await screen.findByRole('button', { name: 'Open securely: Schedule notes.txt' });
  expect(screen.getByRole('button', { name: 'Open securely: Meeting summary.pdf' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /^Archive file/ })).not.toBeInTheDocument();
});

// #12411: a case file is archived and restored like a task file.
it('archives and restores a case file using the exact file ID', async () => {
  native.list.mockResolvedValueOnce(rows).mockResolvedValueOnce([rows[1]]);
  native.rpc.mockImplementation(async (method, args) => ({
    data: method === 'list_archived_member_case_files'
      ? { files: [{ id: rows[0].id, caseId: target.id, filename: rows[0].filename, sizeBytes: 9, archivedAt: '2026-12-06T12:00:00Z' }], nextCursor: null }
      : { restored: true, id: args.p_file_id },
    error: null,
  }));
  render(<AttachmentPanel target={target} canWrite />);
  fireEvent.click(await screen.findByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  const [title, copy, actions] = native.alert.mock.calls[0];
  expect([title, copy]).toEqual(['Archive file?', 'You can restore it from Archived files.']);
  await act(async () => actions.find(action => action.text === 'Archive').onPress());
  expect(native.remove).toHaveBeenCalledExactlyOnceWith(target, rows[0].id, native.writer);
  fireEvent.click(screen.getByRole('button', { name: 'Archived files' }));
  fireEvent.click(await screen.findByRole('button', { name: `Restore ${rows[0].filename}` }));
  expect(await screen.findByText('File restored.')).toBeInTheDocument();
  expect(native.rpc).toHaveBeenCalledWith('list_archived_member_case_files', {
    p_case_id: target.id, p_before: null, p_before_id: null,
  });
  expect(native.rpc).toHaveBeenLastCalledWith('restore_member_case_file', { p_file_id: rows[0].id });
});

// Ledger 1215 (#12737): on a database without the case-file archive
// the phone neither promises an archive nor says one happened.
it('keeps the removal wording for a case file until the server shows the archive', async () => {
  native.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function not found' } });
  native.remove.mockResolvedValue({ archived: false });
  render(<AttachmentPanel target={target} canWrite />);
  fireEvent.click(await screen.findByRole('button', { name: `Remove file: ${rows[0].filename}` }));
  const [title, copy, actions] = native.alert.mock.calls[0];
  expect([title, copy]).toEqual(['Remove attachment?', 'This deletes the file from the private record. This action cannot be undone.']);
  expect(screen.queryByRole('button', { name: 'Archived files' })).toBeNull();
  await act(async () => actions.find(action => action.text === 'Remove').onPress());
  expect(await screen.findByText('Attachment removed.')).toBeInTheDocument();
  expect(screen.queryByText('File archived.')).toBeNull();
});

it('says archived once a case-file removal answers archived, even before the archive was read', async () => {
  native.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function not found' } });
  native.remove.mockResolvedValue({ archived: true });
  render(<AttachmentPanel target={target} canWrite />);
  fireEvent.click(await screen.findByRole('button', { name: `Remove file: ${rows[0].filename}` }));
  await act(async () => native.alert.mock.calls[0][2].find(action => action.text === 'Remove').onPress());
  expect(await screen.findByText('File archived.')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Archived files' })).toBeInTheDocument();
});

// Ledger 1228 (#12867): a failed archive read is tried again after
// the next successful list read, so a moment offline does not leave the
// removal wording and a hidden Archived files button until the panel reopens.
it('tries the case archive read again after the next successful list refresh', async () => {
  let online = false;
  native.rpc.mockImplementation(async () => (online
    ? { data: { files: [], nextCursor: null }, error: null }
    : { data: null, error: { code: '08006', message: 'network' } }));
  render(<AttachmentPanel target={target} canWrite />);
  expect(await screen.findByRole('button', { name: `Remove file: ${rows[0].filename}` })).toBeInTheDocument();
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Archived files' })).toBeNull();
  online = true;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh attachments' }));
  expect(await screen.findByRole('button', { name: 'Archived files' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `Archive file: ${rows[0].filename}` })).toBeInTheDocument();
  const reads = native.rpc.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh attachments' }));
  await act(async () => {});
  // Once shown, a refresh does not read the archive again.
  expect(native.rpc).toHaveBeenCalledTimes(reads);
});

// #12883: an effect re-run while the read is in flight (React's
// development replay) keeps that read's answer instead of losing it.
it('shows the case archive when its read finishes after an effect replay', async () => {
  const { StrictMode } = await import('react');
  render(<StrictMode><AttachmentPanel target={target} canWrite /></StrictMode>);
  expect(await screen.findByRole('button', { name: 'Archived files' })).toBeInTheDocument();
});

it('archives and restores a task file using the exact task and file IDs', async () => {
  const task = { kind: 'task', id: 'task-a' };
  native.list.mockResolvedValueOnce(rows).mockResolvedValueOnce([rows[1]]);
  native.rpc.mockImplementation(async (method, args) => ({
    data: method === 'list_archived_chapter_task_parts'
      ? [{ id: rows[0].id, label: rows[0].filename, archived_at: '2026-11-30T12:00:00Z' }]
      : { id: args.p_part_id },
    error: null,
  }));
  render(<AttachmentPanel target={task} canWrite />);
  fireEvent.click(await screen.findByRole('button', { name: `Archive file: ${rows[0].filename}` }));
  expect(native.remove).not.toHaveBeenCalled();
  const [title, copy, actions] = native.alert.mock.calls[0];
  expect([title, copy]).toEqual(['Archive file?', 'You can restore it from Archived files.']);
  await act(async () => actions.find(action => action.text === 'Archive').onPress());
  expect(native.remove).toHaveBeenCalledExactlyOnceWith(task, rows[0].id, native.writer);
  expect(screen.queryByRole('button', { name: `Open securely: ${rows[0].filename}` })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Archived files' }));
  fireEvent.click(await screen.findByRole('button', { name: `Restore ${rows[0].filename}` }));
  expect(await screen.findByText('File restored.')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: `Open securely: ${rows[0].filename}` })).toBeEnabled();
  expect(native.rpc).toHaveBeenNthCalledWith(1, 'list_archived_chapter_task_parts', {
    p_task_id: task.id, p_kind: 'file', p_before: null, p_before_id: null,
  });
  expect(native.rpc).toHaveBeenNthCalledWith(2, 'restore_chapter_task_part', {
    p_task_id: task.id, p_kind: 'file', p_part_id: rows[0].id,
  });
});

it('shows neither archive nor restore to a read-only task file viewer', async () => {
  render(<AttachmentPanel target={{ kind: 'task', id: 'task-a' }} canWrite={false} />);
  await screen.findByText(rows[0].filename);
  expect(screen.queryByRole('button', { name: /Archive/ })).toBeNull();
  expect(native.rpc).not.toHaveBeenCalled();
});

it('defaults shared buttons to their visible name and forwards an explicit accessible name', () => {
  render(<><Button label="Refresh attachments" onPress={() => {}} />
    <Button label="Open securely" accessibilityLabel="Open securely: Schedule notes.txt" onPress={() => {}} /></>);
  expect(screen.getByRole('button', { name: 'Refresh attachments' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Open securely: Schedule notes.txt' })).toHaveTextContent(/^Open securely$/);
});
