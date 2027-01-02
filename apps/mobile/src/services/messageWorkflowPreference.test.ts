import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import * as SecureStore from 'expo-secure-store';

const values = new Map<string, string>();

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => values.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
  deleteItemAsync: vi.fn(async (key: string) => { values.delete(key); }),
}));

import {
  latestMessageLayoutRequest,
  readMessageLayoutPreference,
  saveMessageLayoutPreference,
  subscribeMessageLayoutPreference,
} from './messageWorkflowPreference';

// REQ-UNIONGROUND-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209 (#13571):
// the Messages layout, Sections or Newest first, kept per account on the phone.
const layoutKey = 'org.unionground.app.messaging-workflow-v1';
const retiredOnboardingKey = 'org.unionground.app.messaging-workflow-onboarded-v1';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

function observeLayout() {
  const listener = vi.fn();
  onTestFinished(subscribeMessageLayoutPreference((layout) => listener(layout)));
  return listener;
}

describe('native Messages layout preference', () => {
  beforeEach(() => {
    values.clear();
    vi.mocked(SecureStore.getItemAsync).mockReset().mockImplementation(async (key) => values.get(key) ?? null);
    vi.mocked(SecureStore.setItemAsync).mockReset().mockImplementation(async (key, value) => { values.set(key, value); });
    vi.mocked(SecureStore.deleteItemAsync).mockReset().mockImplementation(async (key) => { values.delete(key); });
  });

  it('opens in Sections when nothing is stored', async () => {
    expect(await readMessageLayoutPreference()).toBe('sections');
  });

  it.each(['people-spaces-work', 'attention', 'workstreams', 'inbox', 'garbage'])('reads a retired workflow (%s) as Sections and forgets the retired first-visit marker', async (stored) => {
    values.set(layoutKey, stored);
    values.set(retiredOnboardingKey, 'complete');
    expect(await readMessageLayoutPreference()).toBe('sections');
    await nextTurn();
    expect(values.has(retiredOnboardingKey)).toBe(false);
  });

  it('still reads the layout when the retired marker cannot be deleted', async () => {
    values.set(layoutKey, 'newest');
    vi.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('keystore refused'));
    expect(await readMessageLayoutPreference()).toBe('newest');
  });

  it('notifies an already-mounted Messages screen when the layout changes', async () => {
    const listener = vi.fn();
    onTestFinished(subscribeMessageLayoutPreference(listener));
    const saving = saveMessageLayoutPreference('newest');
    const request = latestMessageLayoutRequest();
    await saving;
    expect(await readMessageLayoutPreference()).toBe('newest');
    expect(listener).toHaveBeenCalledWith('newest', request);
  });

  it('numbers every update when it is requested and publishes that number with its write', async () => {
    const listener = vi.fn();
    onTestFinished(subscribeMessageLayoutPreference(listener));
    const before = latestMessageLayoutRequest();
    const first = saveMessageLayoutPreference('newest');
    const last = saveMessageLayoutPreference('sections');
    expect(latestMessageLayoutRequest()).toBe(before + 2);
    await Promise.all([first, last]);
    expect(listener.mock.calls).toEqual([['newest', before + 1], ['sections', before + 2]]);
  });

  it('keeps the newest choice when an older write is delayed', async () => {
    const started = deferred();
    const release = deferred();
    const listener = observeLayout();
    vi.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === layoutKey && value === 'newest') {
        started.resolve();
        await release.promise;
      }
      values.set(key, value);
    });

    const earlier = saveMessageLayoutPreference('newest');
    await started.promise;
    const latest = saveMessageLayoutPreference('sections');
    await nextTurn();
    release.resolve();
    await Promise.all([earlier, latest]);

    expect(await readMessageLayoutPreference()).toBe('sections');
    expect(listener).toHaveBeenLastCalledWith('sections');
  });

  it('rejects a failed write, publishes nothing for it, and still saves the next choice', async () => {
    const failure = new Error('native preference write refused');
    const listener = observeLayout();
    vi.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(failure);

    const results = await Promise.allSettled([
      saveMessageLayoutPreference('newest'),
      saveMessageLayoutPreference('sections'),
    ]);

    expect(results).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'fulfilled', value: 'sections' },
    ]);
    expect(await readMessageLayoutPreference()).toBe('sections');
    expect(listener).toHaveBeenCalledExactlyOnceWith('sections');
  });

  it('keeps each account’s layout to itself', async () => {
    const other = vi.fn();
    onTestFinished(subscribeMessageLayoutPreference(other, 'account-b'));
    await saveMessageLayoutPreference('newest', 'account-a');
    expect(await readMessageLayoutPreference('account-a')).toBe('newest');
    expect(await readMessageLayoutPreference('account-b')).toBe('sections');
    expect(await readMessageLayoutPreference()).toBe('sections');
    expect(other).not.toHaveBeenCalled();
  });
});
