// @vitest-environment jsdom
// #15979: drive actual presses and the shared queue through to the two native calls.
import { act, StrictMode, type ReactNode } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { AppCoverContext } from '../lib/appCover';
import { demoPracticeFetch } from '../lib/demoPracticeAnswer';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { saveHapticPreference } from '../services/hapticPreference';
import { saveTaskRowField, TaskEditError, taskEditFailure } from '../services/taskEditing';
import { AccessibilityInfo, Alert, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { HapticPreferencesCard } from '../features/HapticPreferencesCard';
import { DemoPracticeNotice } from './DemoPracticeNotice';
import { TaskFieldSheets } from './TaskFieldSheets';

const state = vi.hoisted(() => ({
  language: 'en' as NativeLanguage,
  role: 'admin',
  store: vi.fn(async () => {}),
  choose: vi.fn(async () => {}),
  liveView: vi.fn(),
}));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    View: (props: Parameters<typeof rn.View>[0] & { accessibilityLiveRegion?: string }) => {
      if (props.accessibilityLiveRegion) state.liveView(props.accessibilityLiveRegion);
      return rn.View(props);
    },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-secure-store', () => ({ setItemAsync: state.store, getItemAsync: async () => 'off' }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'authenticated', session: { user: { id: 'one' } }, organizationID: 'org', chosenStaffRole: state.role }),
}));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => false }));
vi.mock('../lib/useNativeUi', () => ({
  useNativeUi: () => ({ language: state.language, locale: state.language, t: nativeUiText(state.language), catalogLabel: (key: string) => nativeCatalogLabel(state.language, key) }),
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => palette['union-ground'],
  useNativeFreeCosmetics: () => ({ workspace: { items: [{ key: 'fern', kind: 'theme', earned: true }] } }),
  useThemePreference: () => ({ effectiveTheme: 'union-ground', selectedTheme: 'union-ground', chooseTheme: state.choose }),
}));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) => open ? children : null }));
vi.mock('./DateField', () => ({ DateField: () => null }));

let view: Rendered;
const saveError = new Error('private storage details');
const task = { id: 'private-id', title: 'Private task', status: 'backlog', priority: 'low', assignee: 'Previous person', dueDate: null };
const identity = (text: string) => text;
function fields(write: () => Promise<void>, onStale?: () => void, staleReloadState?: 'reading' | 'failed' | 'read') {
  return <TaskFieldSheets task={task} t={nativeUiText(state.language)} layout="rows"
    statusText={identity} priorityText={identity} dueText={() => 'No date'} write={write}
    loadPeople={async () => ({ people: [{ id: 'new', label: 'Next person' }], assigned: ['old'] })}
    onSaved={vi.fn()} onStale={onStale} staleReloadState={staleReloadState} />;
}

const flush = () => act(async () => { vi.advanceTimersByTime(0); });
const tap = (label: string) => press(getExposed(view.container, label));
async function assign() {
  await tap(nativeUiText(state.language)('Assignee') + ': Previous person');
  await tap('Next person');
}

beforeEach(async () => {
  state.role = 'admin';
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  state.store.mockReset();
  state.choose.mockReset();
  state.liveView.mockClear();
  await saveHapticPreference('off');
});
afterEach(async () => {
  await view?.unmount();
  await flush();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPlatform('ios');
});

it.each([['assignee', '42501', 'not_allowed'], ['status', 'PT409', 'changed']] as const)(
  'preserves TaskEditError classification for %s without retaining private details', async (field, code, reason) => {
    const writer = { client: async () => ({ rpc: async () => ({ error: { code, message: 'private' } }) }) } as never;
    const failure: unknown = await saveTaskRowField(writer, task.id, field, 'new', 'stamp').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TaskEditError);
    expect(taskEditFailure(failure)).toBe(reason);
    expect(JSON.stringify(failure)).not.toContain('private');
  },
);

describe.each(['ios', 'android'] as const)('failed saves on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  function heard(...words: string[]) {
    expect(vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls)
      .toEqual(os === 'ios' ? words.map(word => [word, { queue: true }]) : []);
    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls)
      .toEqual(os === 'android' ? words.map(word => [word]) : []);
  }

  describe.each(['en', 'es'] as const)('in %s', (language) => {
    beforeEach(() => { state.language = language; });
    it('speaks only the safe reason for each rejected assignment', async () => {
      const write = vi.fn().mockRejectedValue({ code: '42501', message: 'private' });
      const reason = language === 'en' ? 'You can no longer change this task.' : 'Ya no puedes cambiar esta tarea.';
      view = await render(fields(write));
      await assign();
      await flush();
      expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('Previous person');
      await view.rerender(fields(write));
      await flush();
      heard(reason);
      await assign();
      await flush();
      heard(reason, reason);
    });

    it('speaks for each failed haptic save, never from stored state or a successful retry', async () => {
      const line = language === 'en'
        ? 'This choice is active for this session but could not be saved. Select it again to retry before closing the app.'
        : 'Esta elección está activa durante la sesión, pero no se pudo guardar. Selecciónala de nuevo antes de cerrar la aplicación.';
      state.store.mockRejectedValueOnce(saveError).mockRejectedValueOnce(saveError);
      const choice = nativeUiText(language)('Subtle');
      view = await render(<HapticPreferencesCard />);
      await tap(choice);
      await flush();
      heard(line);
      await view.rerender(null);
      await view.rerender(<HapticPreferencesCard />);
      await flush();
      expect(view.container.textContent).toContain(line);
      heard(line);
      await tap(choice);
      await flush();
      heard(line, line);
      await tap(choice);
      await flush();
      expect(view.container.textContent).toContain(nativeUiText(language)('Choice saved on this phone.'));
      heard(line, line);
    });
  });

  it('still reports a rejected save after React replays the mount effects', async () => {
    state.language = 'en';
    const write = vi.fn().mockRejectedValue(saveError);
    view = await render(<StrictMode>{fields(write)}</StrictMode>);
    await tap('Priority: low');
    await tap('high');
    await flush();
    heard('The change could not be saved. Try again.');
  });

  it('does not claim a reload succeeded or replay speech as the reload changes', async () => {
    state.language = 'en';
    const write = vi.fn().mockRejectedValue({ code: 'PT409' });
    const reload = vi.fn();
    view = await render(fields(write, reload, 'reading'));
    await assign();
    await flush();
    await view.rerender(fields(write, reload, 'failed'));
    await flush();
    await tap('Try again');
    await view.rerender(fields(write, reload, 'read'));
    await flush();
    heard('This task changed elsewhere. Reading it again…');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('says once that a change is not confirmed when its answer was lost, and names nobody', async () => {
    state.language = 'en';
    const writer = { client: async () => ({ rpc: async () => ({ error: { code: '', message: 'private' } }) }) } as never;
    const write = async () => { await saveTaskRowField(writer, task.id, 'assignee', 'new', 'stamp'); };
    const reload = vi.fn();
    view = await render(fields(write, reload, 'reading'));
    await assign();
    await flush();
    await view.rerender(fields(write, reload, 'read'));
    await flush();
    heard('The change could not be confirmed. Reading the task again…');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('speaks only the reason when Undo cannot restore the previous person', async () => {
    state.language = 'en';
    const write = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(saveError);
    view = await render(fields(write));
    await assign();
    await tap('Undo');
    await flush();
    expect(write).toHaveBeenLastCalledWith('assignee', 'old');
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('Next person');
    heard('The change could not be saved. Try again.');
  });

  it('leaves demo practice to its own system alert, but speaks an ordinary failure', async () => {
    state.language = 'en';
    const alert = vi.spyOn(Alert, 'alert');
    const token = `h.${Buffer.from(JSON.stringify({ email: samplePersonas()[0]!.email, session_id: 'visit' })).toString('base64url')}.s`;
    const root = 'https://fixture.invalid';
    const transport = demoPracticeFetch<typeof fetch>(root, async () => new Response(JSON.stringify({
      code: '42501', hint: 'shared-demo-practice-only',
    }), { status: 403 }));
    const rpc = vi.fn(async (name: string) => {
      const response = await transport(`${root}/rest/v1/rpc/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      return { error: await response.json() as unknown };
    });
    const writer = { client: async () => ({ rpc }) } as never;
    view = await render(<><DemoPracticeNotice canShow />{fields(async () => {
      await saveTaskRowField(writer, task.id, 'assignee', 'new', 'stamp');
    })}</>);
    await assign();
    await flush();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('Practice only. The demo did not keep this.', undefined, expect.any(Array), expect.any(Object));
    heard();
    rpc.mockResolvedValueOnce({ error: { code: '57014', message: 'private' } });
    await assign();
    await flush();
    expect(alert).toHaveBeenCalledTimes(1);
    heard('The change could not be saved. Try again.');
  });

  it('withdraws the first refusal if the retry succeeds before the queue flushes', async () => {
    state.language = 'en';
    state.store.mockRejectedValueOnce(saveError);
    view = await render(<HapticPreferencesCard />);
    await tap('Subtle');
    await tap('Subtle');
    await flush();
    expect(view.container.textContent).toContain('Choice saved on this phone.');
    heard();
  });

  it('never resumes a queued refusal after a role switch cover', async () => {
    state.language = 'en';
    const write = vi.fn().mockRejectedValue(saveError);
    const screen = (covered: boolean) => <NoticeAnnouncementsDeferred.Provider value={covered}>{fields(write)}</NoticeAnnouncementsDeferred.Provider>;
    view = await render(screen(false));
    await assign();
    await view.rerender(screen(true));
    await view.rerender(screen(false));
    await flush();
    heard();
  });
});
