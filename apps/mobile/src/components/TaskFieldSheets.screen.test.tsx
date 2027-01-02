// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// REQ-UNIONGROUND-TASKS-AND-WORK-LISTS-EDIT-IN-PLACE-20261208 (#13178): on the
// phone a task row's four fields open a sheet from the bottom with the same
// choices as the website's row menu, with Saving, Saved and Undo.
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated' }) }));
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
// Whether the reader asked for less motion (#13756: the pressed chip's cue).
const motion = vi.hoisted(() => ({ reduce: false }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => motion.reduce }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./Text', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return { Text: rn.Text, TextInput: rn.TextInput };
});
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('./ui', async () => import('../testing/uiStandIn'));
// The shared sheet (#13570) is proven in bottomSheet.screen.test.tsx; here it
// is a plain dialog named by its title. DateField falls back to the typed
// field when the system picker cannot load, as it does under vitest.
vi.mock('./BottomSheet', () => ({
  BottomSheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) => (open ? h('div', { role: 'dialog', 'aria-label': title }, children) : null),
}));
// The stand-in keeps what each DateField was given (ledger 1528: the Due sheet asks it for no Clear of its own).
const dateFields = vi.hoisted(() => ({ props: [] as { clearable?: boolean }[] }));
vi.mock('./DateField', () => ({ DateField: (props: { fallback?: ReactNode; clearable?: boolean }) => { dateFields.props.push(props); return props.fallback ?? null; } }));

const { TaskFieldSheets, TASK_ROW_UNDO_MS } = await import('./TaskFieldSheets');
const { nativeUiText } = await import('../lib/nativeUiCopy');
const { saveTaskRowField } = await import('../services/taskEditing');

const task = { id: 'task-1', title: 'Prepare August meeting', status: 'backlog', priority: 'high', assignee: 'Darnell Foster', dueDate: '2026-08-31' };
const people = [{ id: 'p1', label: 'Darnell Foster' }, { id: 'p2', label: 'Maria Santos' }];

let view: Rendered | null = null;
afterEach(async () => { vi.useRealTimers(); await view?.unmount(); view = null; });

async function show(overrides: Partial<{ write: (field: string, value: string | null, expectedUpdatedAt?: string) => Promise<{ updatedAt?: string | null } | void>; several: boolean; language: 'en' | 'es'; onStale: () => void; staleReloadState: 'reading' | 'failed' | 'read'; updatedAt: string }> = {}) {
  const write = vi.fn(overrides.write ?? (async () => undefined));
  const onSaved = vi.fn();
  const t = nativeUiText(overrides.language ?? 'en');
  const shownTask = overrides.updatedAt !== undefined ? { ...task, updatedAt: overrides.updatedAt } : task;
  view = await render(<TaskFieldSheets task={shownTask} t={t}
    statusText={(value) => value.replace('_', ' ')} priorityText={(value) => value === 'high' ? 'High' : value === 'low' ? 'Low' : 'Normal'}
    dueText={(value) => value ?? 'No due date'} write={write}
    loadPeople={async () => ({ people, assigned: overrides.several ? ['p1', 'p2'] : ['p1'] })} onSaved={onSaved} onStale={overrides.onStale} staleReloadState={overrides.staleReloadState} />);
  return { container: view.container, write, onSaved };
}

const byLabel = (container: HTMLElement, label: string) => container.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
async function press(container: HTMLElement, label: string) {
  const element = byLabel(container, label);
  if (!element) throw new Error(`no control named ${label}`);
  await act(async () => { element.click(); await Promise.resolve(); await Promise.resolve(); });
}

describe('task row fields on the phone (#13178)', () => {
  it('opens a sheet of statuses and saves the choice, then Undo writes the old value back', async () => {
    const { container, write, onSaved } = await show();
    await press(container, 'Status: backlog');
    // The choices open in the one shared sheet, titled by the field (#13570).
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Status');
    expect(byLabel(container, 'backlog')?.getAttribute('aria-selected')).toBe('true');
    await press(container, 'in progress');
    expect(write).toHaveBeenCalledWith('status', 'in_progress');
    expect(onSaved).toHaveBeenCalledWith({ status: 'in_progress' });
    expect(container.textContent).toContain('Saved. Status is now in progress.');
    await press(container, 'Undo');
    expect(write).toHaveBeenLastCalledWith('status', 'backlog');
    expect(container.textContent).toContain('Undone. Status is back to backlog.');
  });

  it('keeps the old value and says why when the change is refused', async () => {
    const { container, onSaved } = await show({ write: async () => { throw Object.assign(new Error('not permitted'), { code: '42501' }); } });
    await press(container, 'Priority: High');
    await press(container, 'Low');
    expect(onSaved).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Not saved. Priority is back to High. You can no longer change this task.');
  });

  it('assigns one person and leaves a several-person task to the task screen', async () => {
    let shown = await show();
    await press(shown.container, 'Assignee: Darnell Foster');
    await press(shown.container, 'Maria Santos');
    expect(shown.write).toHaveBeenCalledWith('assignee', 'p2');
    expect(shown.onSaved).toHaveBeenCalledWith({ assignee: 'Maria Santos' });
    expect(shown.container.textContent).toContain('Saved. Assignee is now Maria Santos.');
    await press(shown.container, 'Undo');
    expect(shown.write).toHaveBeenLastCalledWith('assignee', 'p1');
    await view?.unmount();
    shown = await show({ several: true });
    await press(shown.container, 'Assignee: Darnell Foster');
    expect(shown.container.textContent).toContain('This task has several assignees. Open the task to change them.');
    expect(byLabel(shown.container, 'Maria Santos')).toBeNull();
  });

  it('saves a typed due date and refuses one that is not a date', async () => {
    const { container, write } = await show();
    await press(container, 'Due date: 2026-08-31');
    const input = container.querySelector('input, textarea') as HTMLInputElement;
    expect(input).toBeTruthy();
    const type = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('2026-02-30');
    expect(byLabel(container, 'Save date')?.getAttribute('aria-disabled')).toBe('true');
    await type('2026-09-04');
    await press(container, 'Save date');
    expect(write).toHaveBeenCalledWith('due', '2026-09-04');
  });

  // Tooling ledger 1528: the Due sheet offered both the date field's own
  // "Clear date" and "Clear due date". It keeps one: Clear due date, which
  // clears the task's date at once.
  it('offers one Clear in the Due sheet', async () => {
    dateFields.props.length = 0;
    const { container, write } = await show();
    await press(container, 'Due date: 2026-08-31');
    expect(dateFields.props.at(-1)?.clearable).toBe(false);
    const clears = [...container.querySelectorAll('[aria-label]')].filter((element) => /clear/i.test(element.getAttribute('aria-label') ?? ''));
    expect(clears.map((element) => element.getAttribute('aria-label'))).toEqual(['Clear due date']);
    await press(container, 'Clear due date');
    expect(write).toHaveBeenCalledWith('due', null);
  });

  // Tooling ledger 1514 (standards 2.8): the task screen's status chip takes
  // its state's colour pair, as a status pill does, not one green for all.
  it.each<[string, 'neutral' | 'info' | 'due' | 'ok']>([['to_do', 'neutral'], ['backlog', 'neutral'], ['in_progress', 'info'], ['needs_review', 'due'], ['done', 'ok']])(
    'draws the %s status chip in its own colour', async (status, tone) => {
      const { statusTonePair } = await import('../theme/statusRamp');
      const t = nativeUiText('en');
      view = await render(<TaskFieldSheets task={{ ...task, status }} t={t} layout="rows"
        statusText={(value) => value.replace('_', ' ')} priorityText={() => 'High'} dueText={(value) => value ?? 'No due date'}
        write={async () => undefined} loadPeople={async () => ({ people, assigned: ['p1'] })} onSaved={() => {}} />);
      const chip = view.container.querySelector(`[aria-label="Status: ${status.replace('_', ' ')}"]`)!;
      type Fiber = { memoizedProps?: { style?: unknown }; return?: Fiber | null };
      const key = Object.keys(chip).find((name) => name.startsWith('__reactFiber$'))!;
      let fiber: Fiber | null | undefined = (chip as Element & Record<string, Fiber>)[key];
      for (; fiber && fiber.memoizedProps?.style === undefined; fiber = fiber.return) { /* up to the component that got the style */ }
      const raw = fiber?.memoizedProps?.style;
      const flat = Object.assign({}, ...([typeof raw === 'function' ? raw({ pressed: false }) : raw].flat(3).filter(Boolean) as object[])) as { backgroundColor?: string; borderColor?: string };
      const pair = statusTonePair(palette['union-ground'] as never, tone);
      expect(flat.backgroundColor).toBe(pair.surface);
      expect(flat.borderColor).toBe(pair.edge);
    });

  // #13756 r1: pressed, the chip keeps its own colours so its word keeps its
  // contrast; the press shows as the shared compression and pressed shadow.
  it.each<[string, boolean]>([['done', false], ['needs_review', false], ['in_progress', false], ['to_do', false], ['done', true], ['needs_review', true]])(
    'keeps the %s chip\'s colours while it is pressed (less motion: %s)', async (status, reduce) => {
    motion.reduce = reduce;
    const { statusTonePair } = await import('../theme/statusRamp');
    const { pressedScale } = await import('../theme/elevation');
    const t = nativeUiText('en');
    view = await render(<TaskFieldSheets task={{ ...task, status }} t={t} layout="rows"
      statusText={(value) => value.replace('_', ' ')} priorityText={() => 'High'} dueText={(value) => value ?? 'No due date'}
      write={async () => undefined} loadPeople={async () => ({ people, assigned: ['p1'] })} onSaved={() => {}} />);
    const chip = view.container.querySelector(`[aria-label="Status: ${status.replace('_', ' ')}"]`)!;
    type Fiber = { memoizedProps?: { style?: unknown }; return?: Fiber | null };
    const key = Object.keys(chip).find((name) => name.startsWith('__reactFiber$'))!;
    let fiber: Fiber | null | undefined = (chip as Element & Record<string, Fiber>)[key];
    for (; fiber && typeof fiber.memoizedProps?.style !== 'function'; fiber = fiber.return) { /* up to the Pressable */ }
    const styleOf = fiber!.memoizedProps!.style as (state: { pressed: boolean }) => unknown;
    const flatten = (value: unknown) => Object.assign({}, ...([value].flat(3).filter(Boolean) as object[])) as { backgroundColor?: string; transform?: { scale: number }[]; shadowOpacity?: number };
    const resting = flatten(styleOf({ pressed: false }));
    const pressed = flatten(styleOf({ pressed: true }));
    const tone = status === 'done' ? 'ok' : status === 'needs_review' ? 'due' : status === 'in_progress' ? 'info' : 'neutral';
    expect(pressed.backgroundColor).toBe(statusTonePair(palette['union-ground'] as never, tone).surface);
    expect(pressed.backgroundColor).toBe(resting.backgroundColor);
    // The edge takes the word's ink: a pressed cue with no motion and no shadow.
    const { ink } = statusTonePair(palette['union-ground'] as never, tone);
    expect((pressed as { borderColor?: string }).borderColor).toBe(ink);
    expect((resting as { borderColor?: string }).borderColor).not.toBe(ink);
    expect(pressed.transform).toEqual([{ scale: reduce ? 1 : pressedScale }]);
    expect(pressed.shadowOpacity).toBeGreaterThan(0);
    motion.reduce = false;
  });

  it('speaks Spanish for a Spanish reader', async () => {
    const { container } = await show({ language: 'es' });
    expect(byLabel(container, 'Estado: backlog')).toBeTruthy();
    expect(byLabel(container, 'Prioridad: High')).toBeTruthy();
  });

  it('lets Undo lapse after a few seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { container } = await show();
    await press(container, 'Status: backlog');
    await press(container, 'to do');
    expect(byLabel(container, 'Undo')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(TASK_ROW_UNDO_MS + 10); });
    expect(byLabel(container, 'Undo')).toBeNull();
  });
  it('forwards the saved updatedAt into onSaved and reloads on PT409 when onStale is given', async () => {
    const onStale = vi.fn();
    let shown = await show({
      write: async () => ({ updatedAt: '2026-08-01T12:01:00Z' }),
      onStale,
    });
    await press(shown.container, 'Status: backlog');
    await press(shown.container, 'in progress');
    expect(shown.onSaved).toHaveBeenCalledWith({ status: 'in_progress', updatedAt: '2026-08-01T12:01:00Z' });
    await view?.unmount();

    shown = await show({
      write: async () => { throw Object.assign(new Error('task changed; reload before saving'), { code: 'PT409' }); },
      onStale,
      language: 'es',
    });
    await press(shown.container, 'Estado: backlog');
    await press(shown.container, 'in progress');
    expect(shown.onSaved).not.toHaveBeenCalled();
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(shown.container.querySelector('[role="alert"]')?.textContent).toBe('Esta tarea cambió en otro lugar. Se volvió a leer; inténtalo una vez más.');
    await view?.unmount();

    shown = await show({
      write: async () => { throw Object.assign(new Error('task changed; reload before saving'), { code: 'PT409' }); },
      onStale,
      staleReloadState: 'reading',
      language: 'es',
    });
    await press(shown.container, 'Estado: backlog');
    await press(shown.container, 'in progress');
    expect(shown.container.querySelector('[role="alert"]')?.textContent).toBe('Esta tarea cambió en otro lugar. Leyéndola de nuevo…');
    await view?.unmount();

    shown = await show({
      write: async () => { throw Object.assign(new Error('task changed; reload before saving'), { code: 'PT409' }); },
      onStale,
      staleReloadState: 'failed',
      language: 'es',
    });
    await press(shown.container, 'Estado: backlog');
    await press(shown.container, 'in progress');
    expect(shown.container.querySelector('[role="alert"]')?.textContent).toBe('Esta tarea cambió en otro lugar. No se pudo volver a leer la tarea.');
    await press(shown.container, 'Reintentar');
    expect(onStale).toHaveBeenCalledTimes(4);
    await view?.unmount();

    shown = await show({
      write: async () => { throw Object.assign(new Error('task changed; reload before saving'), { code: 'PT409' }); },
    });
    await press(shown.container, 'Status: backlog');
    await press(shown.container, 'in progress');
    expect(shown.container.querySelector('[role="alert"]')?.textContent).toBe('Not saved. Status is back to backlog. This task changed elsewhere. Reload the list and try again.');
  });
});

// #17272: a change whose answer was lost may be stored, so no line may say that it was not.
describe('a change whose answer was lost', () => {
  const lost = (field: 'status' | 'assignee') => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'TypeError: Network request failed', details: '', hint: '', code: '' } }));
    const writer = { client: async () => ({ rpc }) } as never;
    return (_field: string, value: string | null) => saveTaskRowField(writer, 'task-1', field, value, '2026-08-01T12:00:00Z');
  };
  it.each<['en' | 'es', 'reading' | 'failed' | 'read', string]>([
    ['en', 'reading', 'The change could not be confirmed. Reading the task again…'],
    ['en', 'failed', 'The change could not be confirmed. The task could not be read again.'],
    ['en', 'read', 'The change could not be confirmed. The task was read again. Status: backlog.'],
    ['es', 'reading', 'No se pudo confirmar el cambio. Leyendo la tarea de nuevo…'],
    ['es', 'failed', 'No se pudo confirmar el cambio. No se pudo volver a leer la tarea.'],
    ['es', 'read', 'No se pudo confirmar el cambio. Se volvió a leer la tarea. Estado: backlog.'],
  ])('reads the task again and says so, in %s while the read is %s', async (language, staleReloadState, words) => {
    const onStale = vi.fn();
    const { container, onSaved } = await show({ write: lost('status'), onStale, staleReloadState, language });
    await press(container, language === 'en' ? 'Status: backlog' : 'Estado: backlog');
    await press(container, 'in progress');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(words);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(byLabel(container, language === 'en' ? 'Undo' : 'Deshacer')).toBeNull();
    expect(byLabel(container, language === 'en' ? 'Try again' : 'Reintentar') !== null).toBe(staleReloadState === 'failed');
  });

  it('names no earlier value as the one in force when the caller cannot read the task again', async () => {
    const { container } = await show({ write: lost('assignee') });
    await press(container, 'Assignee: Darnell Foster');
    await press(container, 'Maria Santos');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The change could not be confirmed. Check your connection and try again.');
  });
});

describe('the row write', () => {
  it('sends status, priority and due date with p_expected_updated_at through update_chapter_task_fields and assignee through set_chapter_task_assignees', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'update_chapter_task_fields') return { data: [{ id: 'task-1', updated_at: '2026-08-01T12:05:00Z' }], error: null };
      return { data: { taskId: 'task-1', assigneeIds: ['p2'] }, error: null };
    });
    const writer = { client: async () => ({ rpc }) } as never;
    const statusSave = await saveTaskRowField(writer, 'task-1', 'status', 'done', '2026-08-01T12:00:00Z');
    const prioritySave = await saveTaskRowField(writer, 'task-1', 'priority', 'low', '2026-08-01T12:05:00Z');
    const dueSave = await saveTaskRowField(writer, 'task-1', 'due', null, '2026-08-01T12:05:00Z');
    const assigneeSave = await saveTaskRowField(writer, 'task-1', 'assignee', 'p2', '2026-08-01T12:05:00Z');
    expect(statusSave).toEqual({ updatedAt: '2026-08-01T12:05:00Z' });
    expect(prioritySave).toEqual({ updatedAt: '2026-08-01T12:05:00Z' });
    expect(dueSave).toEqual({ updatedAt: '2026-08-01T12:05:00Z' });
    expect(assigneeSave).toEqual({ updatedAt: null });
    expect(rpc.mock.calls).toEqual([
      ['update_chapter_task_fields', { p_task_id: 'task-1', p_fields: { status: 'done' }, p_expected_updated_at: '2026-08-01T12:00:00Z' }],
      ['update_chapter_task_fields', { p_task_id: 'task-1', p_fields: { priority: 'low' }, p_expected_updated_at: '2026-08-01T12:05:00Z' }],
      ['update_chapter_task_fields', { p_task_id: 'task-1', p_fields: { due_date: null }, p_expected_updated_at: '2026-08-01T12:05:00Z' }],
      ['set_chapter_task_assignees', { p_task_id: 'task-1', p_assignee_ids: ['p2'] }],
    ]);
    await expect(saveTaskRowField(writer, 'task-1', 'due', '2026-02-30', '2026-08-01T12:05:00Z')).rejects.toThrow();
    await expect(saveTaskRowField(writer, 'task-1', 'status', 'done', '')).rejects.toThrow();
  });

  it('maps PT409 from update_chapter_task_fields to a changed TaskEditError', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: 'PT409', message: 'task changed; reload before saving' } }));
    const writer = { client: async () => ({ rpc }) } as never;
    await expect(saveTaskRowField(writer, 'task-1', 'status', 'done', '2026-08-01T12:00:00Z')).rejects.toMatchObject({ reason: 'changed' });
  });
});
