import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
// BUG-UNIONGROUND-NATIVE-IOS-EVENT-FOLLOW-UP-TASK-OPENS-NOTHING-20261117 (#9080):
// an event's "Create follow-up task" left a task titled "Follow up on event"
// with nobody assigned, and "Open linked task" failed as "Action not confirmed"
// when the worn role (an organization-wide grant) could not open Chapter tasks.
// These drive the sheet on both phones: create, then title, person and due date
// saved through update_chapter_task_fields; and a linked task opening either in
// Chapter tasks or, with the reason, in the task form.
import { act, createElement as h, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { connectedRecordActions } from '../../../../src/features/connectedWorkflows/actions.js';

const port = vi.hoisted(() => ({
  linked: null as null | { id: string; title: string; status: string },
  api: {} as { context: ReturnType<typeof vi.fn>; createTask: ReturnType<typeof vi.fn> },
  rpc: vi.fn(),
  row: {} as Record<string, unknown>,
  push: vi.fn(),
  app: {} as Record<string, unknown>,
  proof: null as Promise<void> | null,
}));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./EventDiscussionReader', () => ({ EventDiscussionReader: () => null }));
vi.mock('./ReminderPicker', () => ({ ReminderPicker: () => null }));
vi.mock('../lib/connectedWorkflows', async () => {
  const { explicitLiveStaffHat } = await import('../lib/hatFunctions');
  return {
  // The real rule: a live staff hat is one explicitly held staff role.
  connectedStaffAccess: ({ mode, authorizedRoles }: { mode: string; authorizedRoles?: string[] }) =>
    mode === 'authenticated' && explicitLiveStaffHat(authorizedRoles ?? []) !== null,
  connectedWorkflowApi: () => port.api,
  recordActions: (context: unknown, options: unknown) => connectedRecordActions(context as never, options as never),
  newConnectedRequestId: () => 'request-1',
  retainRecipients: (selected: string[]) => selected,
  CONNECTED_MESSAGE_LIMITS: { maxBody: 4000, maxRecipients: 12 },
  };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => ({
    rpc: port.rpc,
    from: (table: string) => {
      expect(table).toBe('chapter_tasks');
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => { expect([column, value]).toEqual(['id', 'task-new']); return chain; },
        is: () => chain,
        maybeSingle: async () => ({ data: { ...port.row }, error: null }),
      };
      return chain;
    },
  }), session?.user?.id ?? 'member-a'), isCurrent: async () => { if (port.proof) { const proof = port.proof; port.proof = null; await proof; } return true; } }),
  getSupabaseClient: () => ({
    rpc: port.rpc,
    from: (table: string) => {
      expect(table).toBe('chapter_tasks');
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => { expect([column, value]).toEqual(['id', 'task-new']); return chain; },
        is: () => chain,
        maybeSingle: async () => ({ data: { ...port.row }, error: null }),
      };
      return chain;
    },
  }),
}));

vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: port.push }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({ mode: 'authenticated', session: { user: { id: 'steward-1' } }, organizationID: 'org-1', ...port.app }) };
});
vi.mock('./NativeMessageActions', () => ({ NativeMessageActions: () => null }));

import { ConnectedRecordActions } from './ConnectedRecordActions';
import { WorkflowActions } from './WorkflowActions';
import { ConnectedTaskEditor } from './ConnectedTaskEditor';

const event = { kind: 'event' as const, id: 'chapter-meeting' };
const context = () => ({
  available: true, reference: event, canMessage: false, canRemind: true, canCreateTask: true,
  linkedTask: port.linked, sourceLinks: [], cancelled: false, contactRole: null,
});
let screen: Rendered | null = null;
async function settle() {
  await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); });
}
async function open(props: { onNavigate?: (route: string) => void; canNavigate?: (route: string) => boolean; language?: 'en' | 'es'; eventSchedule?: { startsAt: string; endsAt?: string } } = {}) {
  screen = await render(h(ConnectedRecordActions, { reference: event, recordTitle: 'Campaign meeting', staffAccess: true, language: 'en', visible: true, renderTrigger: false, ...props }));
  await settle();
  return screen.container;
}

beforeEach(() => {
  vi.clearAllMocks();
  port.proof = null;
  port.linked = null;
  port.row = { id: 'task-new', title: 'Follow up on meeting', assignee_id: null, assignee_name: '', start_date: null, due_date: null, updated_at: '2026-11-17T21:44:00Z' };
  port.api = {
    context: vi.fn(async () => context()),
    createTask: vi.fn(async () => {
      port.linked = { id: 'task-new', title: 'Follow up on meeting', status: 'backlog' };
      return { task: port.linked, attachment: null, created: true, taskKey: null, href: null };
    }),
  };
  port.rpc.mockImplementation(async (name: string, args: { p_fields?: Record<string, unknown> }) => {
    if (name === 'list_chapter_task_assignees') {
      return { data: [{ user_id: 'steward-rowan', full_name: 'Rowan Pike', initials: 'RP' }, { user_id: 'member-sam', full_name: 'Sam Ortiz', initials: 'SO' }], error: null };
    }
    if (name === 'update_chapter_task_fields') {
      const fields = args.p_fields ?? {};
      port.row = { ...port.row, title: fields.title, assignee_id: fields.assignee_id, assignee_name: fields.assignee_id ? 'Rowan Pike' : '', due_date: fields.due_date, updated_at: '2026-11-17T21:45:00Z' };
      return { data: [{ ...port.row }], error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });
// Tooling ledger 1473: in the linked-task sheet the due-date example
// "2026-12-01" read as a date already filled in, because its placeholder took
// mutedForeground (#3D4A44), almost the entered text's ink (#14201C). Every other
// field in the apps draws its placeholder in quietForeground (#5E6A64), the
// quiet caption ink; the sheet's two placeholders now do too.
type PlaceholderFiber = { memoizedProps?: { placeholderTextColor?: string; placeholder?: string }; return?: PlaceholderFiber | null };
function placeholderColour(field: Element): string | undefined {
  const key = Object.keys(field).find((name) => name.startsWith('__reactFiber$'));
  for (let fiber = key ? (field as Element & Record<string, PlaceholderFiber>)[key] : null; fiber; fiber = fiber.return ?? null) {
    if (fiber.memoizedProps?.placeholderTextColor !== undefined) return fiber.memoizedProps.placeholderTextColor;
  }
  return undefined;
}

it.each<['en' | 'es', string, string]>([
  ['en', 'Due date (YYYY-MM-DD)', 'Find a person'],
  ['es', 'Fecha límite (AAAA-MM-DD)', 'Buscar a una persona'],
])('draws both placeholders of the linked-task sheet in the quiet ink, never near the entered text, in %s', async (language, dueDate, findPerson) => {
  screen = await render(h(ConnectedTaskEditor, { taskId: 'task-new', language }));
  await settle();
  const quiet = palette['union-ground'].quietForeground;
  const due = getExposed(screen.container, dueDate);
  expect(due.getAttribute('placeholder')).toBe('2026-12-01');
  expect(placeholderColour(due)).toBe(quiet);
  expect(placeholderColour(getExposed(screen.container, findPerson))).toBe(quiet);
  expect(quiet).not.toBe(palette['union-ground'].mutedForeground);
});
