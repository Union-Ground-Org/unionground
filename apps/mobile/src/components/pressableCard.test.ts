import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #12805 (android-coordinator-046, -056, -057): a card that opens a screen
// shows its press on the native touch-down. Card's own `pressed` spring is
// driven from JavaScript, so a Pressable wrapping `<Card pressed={pressed}>`
// showed nothing while the app was busy pushing the next screen.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('PressableCard', () => {
  it('is the card surface on the shared PressableScale', () => {
    const ui = read('./ui.tsx');
    const card = ui.slice(ui.indexOf('export function PressableCard'), ui.indexOf('// The clip follows the card'));
    expect(card).toContain('<PressableScale');
    expect(card).toContain('resting={elevation.level1}');
    // #13483: without the resting elevation in its style, the card
    // lost Android elevation 1 and the green contact shadow, and iOS drew a
    // default black one.
    expect(card).toContain("styles.card, elevation.level1, { backgroundColor: theme.card, borderColor: theme.border }");
    expect(card).toContain('<InsideCardContext.Provider value>');
  });

  it.each([
    ['../../app/(tabs)/campaign.tsx'],
  ])('opens every destination row of %s through PressableCard', (path) => {
    const source = read(path);
    expect(source).toContain('<PressableCard');
    expect(source).not.toContain('<Card pressed={pressed}');
  });
});
