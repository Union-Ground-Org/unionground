import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { messageLayoutDefault } from '../lib/messageWorkflow';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';
import { readMessageLayoutPreference, saveMessageLayoutPreference, subscribeMessageLayoutPreference } from '../services/messageWorkflowPreference';

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => storage.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => { storage.set(key, value); }),
  deleteItemAsync: vi.fn(async (key: string) => { storage.delete(key); }),
}));
const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('K8: optional choices leave working screens clear', () => {
  it('keeps Pulse setup and the optional About Home guide in Account, away from the Home feed', () => {
    const home = source('../../app/(tabs)/home.tsx');
    expect(home).not.toContain('<PulseOpeningPreferenceCard setup');
    expect(home).not.toContain('<NativeFeatureGuide feature="home"');
    const account = source('../../app/(tabs)/account.tsx');
    expect(account).toContain('<HomeGuidePreference');
    expect(account).toContain('<PulseOpeningPreferenceCard');
  });

  // #13571 retired the first-visit sheet: Messages asks nothing on arrival.
  // #13639: its layout is chosen only in the shared Display sheet, opened from
  // the Display button beside the title; nothing on the page switches it.
  it('asks nothing about Messages on arrival and keeps its layout in the Display sheet', () => {
    const messages = source('../../app/messages.tsx');
    expect(messages).not.toMatch(/workflowOnboarded|skipWorkflowOnboarding|MessageWorkflowPicker/);
    expect(messages).not.toMatch(/messages-layout-menu|layoutMenuOpen|<Modal/);
    expect(messages).toContain('testID="messages-display-button"');
    expect(messages).toContain('spec={messageDisplaySpec}');
    expect(messages).toContain('returnFocusRef={displayButton}');
  });

  it('binds the Messages layout to the signed-in account for every preference access', () => {
    const content = source('../../app/messages.tsx');
    expect(content).toContain('const userID = session?.user.id;');
    expect(content).toContain('void readMessageLayoutPreference(userID)');
    // Only a choice made while the read runs may override it (#13604).
    expect(content).toContain('if (active && latestMessageLayoutRequest(userID) === startedAt) setLayout(saved);');
    // #13639: the save and its failure belong to the account that chose.
    expect(content).toContain('const saving = saveMessageLayoutPreference(next, userID);');
    expect(content).toContain('if (signedInUser.current !== userID || request !== latestMessageLayoutRequest(userID)) return;');
    expect(source('../../app/(tabs)/account.tsx')).not.toMatch(/MessageLayoutPreference|MessageWorkflowPreference/);
  });

  it('keeps a layout after a service reload without sharing it with another account', async () => {
    storage.clear();
    await saveMessageLayoutPreference('newest', 'account-a');
    vi.resetModules();
    const relaunched = await import('../services/messageWorkflowPreference');
    expect(await relaunched.readMessageLayoutPreference('account-a')).toBe('newest');
    expect(await relaunched.readMessageLayoutPreference('account-b')).toBe(messageLayoutDefault);
    await relaunched.saveMessageLayoutPreference(messageLayoutDefault, 'account-b');
    expect(await relaunched.readMessageLayoutPreference('account-a')).toBe('newest');
  });

  it('does not publish one account’s save to another mounted account', async () => {
    const listener = vi.fn();
    const stop = subscribeMessageLayoutPreference(listener, 'account-b');
    try {
      await saveMessageLayoutPreference('newest', 'account-a');
      expect(listener).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('never imports an unscoped legacy preference into a different account, and reads a retired workflow as Sections', async () => {
    storage.clear();
    storage.set('org.unionground.app.messaging-workflow-v1', 'newest');
    expect(await readMessageLayoutPreference('new-account')).toBe(messageLayoutDefault);
    const scoped = 'org.unionground.app.messaging-workflow-v1.' + Array.from('old-account', (char) => char.codePointAt(0)!.toString(16)).join('-');
    const marker = 'org.unionground.app.messaging-workflow-onboarded-v1.' + Array.from('old-account', (char) => char.codePointAt(0)!.toString(16)).join('-');
    storage.set(scoped, 'workstreams');
    storage.set(marker, 'complete');
    expect(await readMessageLayoutPreference('old-account')).toBe('sections');
    await vi.waitFor(() => expect(storage.has(marker)).toBe(false));
  });

  it('includes Spanish for the compact settings rows', () => {
    const t = nativeUiText('es');
    // Ledger 1467: a typed list, not `as const`, whose `const` the type-coverage
    // ratchet counts as an untyped identifier.
    const labels: readonly NativeUiKey[] = ['About Home', 'Pulse opens with', 'How should Pulse open?', 'This week first', 'Charts first', 'Show Home guide', 'Hide Home guide'];
    for (const label of labels) {
      expect(t(label)).not.toBe(label);
    }
  });
});
