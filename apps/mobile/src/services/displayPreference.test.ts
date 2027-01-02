// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// a list's Display choice is kept per person on this phone.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ values: new Map<string, string>(), fail: false, writes: [] as string[] }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => store.values.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    await Promise.resolve();
    if (store.fail) throw new Error('keychain unavailable');
    store.writes.push(value);
    store.values.set(key, value);
  },
}));

const { displayPreferenceKey, readDisplayPreference, saveDisplayPreference } = await import('./displayPreference');
const { workDisplaySpec, WORK_DISPLAY_SURFACE } = await import('../lib/workDisplay');

beforeEach(() => { store.values.clear(); store.fail = false; store.writes = []; });

describe('the Display choice on this phone', () => {
  it('is kept under each person’s own key, and two people never share one', async () => {
    await saveDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, { ...workDisplaySpec.defaults, view: 'board' }, 'user-a');
    expect((await readDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, 'user-a')).view).toBe('board');
    expect((await readDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, 'user-b')).view).toBe('list');
    expect(displayPreferenceKey('my-work', 'a.b')).not.toBe(displayPreferenceKey('my-work', 'a-b'));
    expect(displayPreferenceKey('my-work', 'u')).not.toBe(displayPreferenceKey('messages', 'u'));
  });

  it('falls back to the list’s default when the stored value is damaged', async () => {
    store.values.set(displayPreferenceKey(WORK_DISPLAY_SURFACE, 'user-a'), '{not json');
    expect(await readDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, 'user-a')).toEqual(workDisplaySpec.defaults);
  });

  it('writes in the order the choices were made', async () => {
    await Promise.all([
      saveDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, { ...workDisplaySpec.defaults, view: 'board' }, 'user-a'),
      saveDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, { ...workDisplaySpec.defaults, view: 'list' }, 'user-a'),
    ]);
    expect(store.writes.map((value) => JSON.parse(value).view)).toEqual(['board', 'list']);
    expect((await readDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, 'user-a')).view).toBe('list');
  });

  it('rejects when the phone cannot store it, so the sheet can say so', async () => {
    store.fail = true;
    await expect(saveDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, workDisplaySpec.defaults, 'user-a')).rejects.toThrow('keychain unavailable');
    store.fail = false;
    // A failed write does not block the next one.
    await saveDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, { ...workDisplaySpec.defaults, showDone: false }, 'user-a');
    expect((await readDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, 'user-a')).showDone).toBe(false);
  });
});
