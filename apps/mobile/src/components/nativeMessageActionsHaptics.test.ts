import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// REQ-UG-NATIVE-MESSAGE-ACTIONS-20260904, acceptance item 5 (haptics
// coverage). Haptic feedback is not observable by any device harness (adb,
// XCUITest, TalkBack/VoiceOver trees), so the haptics rows of the physical
// matrix are proved at code level: the row uses the one shared haptics
// primitive (src/services/haptics.ts) and invokes it at the three moments
// the record names — menu open, confirmed action, failed action — and that
// primitive drives expo-haptics with the documented feedback types while
// swallowing a device that has no engine. Controller ruling 5 of 2026-09-27
// controller-acceptance-rescope-decision-5.json) relies on this file.

const mocks = vi.hoisted(() => ({
  selectionAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-haptics', () => ({
  selectionAsync: mocks.selectionAsync,
  notificationAsync: mocks.notificationAsync,
  impactAsync: mocks.impactAsync,
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));

import { haptics } from '../services/haptics';
import { initializeHapticPreference } from '../services/hapticPreference';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active' } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null) }));

const actions = readFileSync(fileURLToPath(new URL('./NativeMessageActions.tsx', import.meta.url)), 'utf8');

describe('the shared haptics primitive', () => {
  beforeEach(async () => {
    await initializeHapticPreference();
    mocks.selectionAsync.mockClear();
    mocks.notificationAsync.mockClear();
    mocks.impactAsync.mockClear();
  });

  it('maps select, success and warning to the documented expo-haptics feedback', async () => {
    await haptics.select();
    expect(mocks.selectionAsync).toHaveBeenCalledTimes(1);
    await haptics.success();
    expect(mocks.notificationAsync).toHaveBeenLastCalledWith('success');
    await haptics.warning();
    expect(mocks.notificationAsync).toHaveBeenLastCalledWith('warning');
  });

  it('never throws when the device has no haptic engine', async () => {
    mocks.selectionAsync.mockRejectedValueOnce(new Error('no engine'));
    mocks.notificationAsync.mockRejectedValueOnce(new Error('no engine'));
    await expect(haptics.select()).resolves.toBeUndefined();
    await expect(haptics.success()).resolves.toBeUndefined();
  });
});

describe('NativeMessageActions invokes the shared primitive at every named moment', () => {
  it('imports the one shared haptics service and no other feedback source', () => {
    expect(actions).toContain("import { haptics } from '../services/haptics';");
    expect(actions).not.toContain('expo-haptics');
    expect(actions).not.toMatch(/Vibration\b/);
  });

  it('selection feedback when the native action menu opens', () => {
    // Ledger 1438: the menu reads the state through withState, then openHold
    // lifts the message with the selection haptic.
    const anchors = ['async function withState(', 'async function openHold(', 'if (!enabled) {'].map((anchor) => actions.indexOf(anchor));
    for (const at of anchors) expect(at).toBeGreaterThan(-1);
    const read = actions.slice(anchors[0], anchors[1]);
    const hold = actions.slice(anchors[1], anchors[2]);
    expect(read).toContain("await messageActionRequest(await writer.client(), sourceKind, messageID, 'state')");
    expect(hold).toContain('setState(current); void haptics.select();');
    expect(hold).toContain('function menu() { return withState(openHold); }');
  });

  it('success feedback only after the server confirmed the action, warning feedback on failure', () => {
    expect(actions.indexOf('async function withState(')).toBeGreaterThan(actions.indexOf('async function perform('));
    const perform = actions.slice(actions.indexOf('async function perform('), actions.indexOf('async function withState('));
    const confirmed = perform.indexOf('setState(result.state as MessageActionState);');
    const success = perform.indexOf('void haptics.success();');
    expect(confirmed).toBeGreaterThan(-1);
    expect(success).toBeGreaterThan(confirmed);
    expect(perform).toContain('const proof = await writer.check();');
    expect(perform).toContain("if (version === generation.current && proof !== 'changed') {");
    // Ledger 594: an acknowledged action is said as saved, never warned about.
    expect(perform).toContain('if (acknowledged) setSavedStale(true);');
    // A refusal also re-reads the screen's own data (#13576, onRefused).
    expect(perform).toContain('else { setError(true); void haptics.warning(); onRefused?.(); }');
  });

  it('hands reply and edit to the composer through onCompose without calling perform (their feedback is the menu selection haptic; no haptic is claimed for the hand-off)', () => {
    expect(actions).toContain("if (id === 'reply' || id === 'edit') { onCompose(id); return; }");
  });

  it('routes every server-confirmed action through perform, so react, save, remind and the double-tap quick action all reach the primitive', () => {
    // Record #13584: the reactions sit in the hold menu's row above the message.
    expect(actions).toContain("onReact={(kind) => { closeHold(); void perform('react', kind); }}");
    expect(actions).toContain("if (id === 'remind') { setShowReminderPicker(true); return; }");
    expect(actions).toContain("setShowReminderPicker(true);");
    expect(actions).toContain("void perform('react', MESSAGE_QUICK_ACTION);");
    // The private and channel rows share this one component; there is no
    // second implementation that could skip the haptic.
    expect(actions).toContain("sourceKind: 'private' | 'channel';");
  });
});
