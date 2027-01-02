// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Record 17151 with #17119's rule: a chat that opens names a lost message on the
// page, but the phone never says the person's own words aloud. The real notice
// speaks here, so what is said is what VoiceOver and TalkBack get.
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: port.language, t: nativeUiText(port.language) }) };
});

import { AccessibilityInfo } from 'react-native';
import type { SentMessage, UnansweredMessagesState } from '../lib/unansweredMessages';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { UnansweredMessages } from './UnansweredMessages';

const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
let view: Rendered | null = null;
beforeEach(() => { direct.mockClear(); queued.mockClear(); });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

const words = 'I am scared of Mr. Hall';
type Kind = 'sending' | 'not confirmed' | 'without its key' | 'refused' | 'to copy';
const cases = (['sending', 'not confirmed', 'without its key', 'refused', 'to copy'] as const).flatMap((kind) => (['ios', 'android'] as const)
  .flatMap((os) => (['en', 'es'] as const).map((language): [Kind, 'ios' | 'android', 'en' | 'es'] => [kind, os, language])));

it.each(cases)('draws a lost message and never says its words aloud (%s, %s, %s)', async (kind, os, language) => {
  port.language = language; setPlatform(os);
  const sent: SentMessage<string> = { body: words, intent: 'i', key: 'k', after: '', draft: words,
    ...(kind === 'refused' ? { refused: 'failed' } : {}), ...(kind === 'without its key' ? { keyless: true } : {}) };
  const open = kind !== 'to copy';
  const lost: UnansweredMessagesState<string> = {
    during: (_sent, work) => work(), before: () => undefined, goneLine: () => null, keyFor: () => 'k', discard: () => undefined, release: () => undefined, setAside: () => undefined,
    forget: () => undefined, putBack: () => undefined, canPutBack: () => open, writable: open, fieldFree: true, opening: { current: false }, own: { current: 'none' },
    rows: [{ id: '1', sent, state: kind === 'sending' ? 'sending' : 'unanswered' }],
    went: () => false,
  };
  view = await render(h(UnansweredMessages<string>, { lost }));
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  expect(view.container.textContent).toContain(words);
  const said = (os === 'ios' ? queued : direct).mock.calls.map(([line]) => line);
  expect(said).toHaveLength(1);
  expect(said[0]).not.toContain(words);
});
