// @vitest-environment jsdom
// #15694: the verification note clears once the decision is recorded, so its
// field holds until then and gives the words back when recording fails.
import { act, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { chapterVerificationCopy } from '../lib/chapterAdministrationCopy';

const state = vi.hoisted(() => ({ language: 'en', post: vi.fn<() => Promise<void>>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./Text', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('../services/haptics', () => ({ haptics: { success: () => undefined } }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ dashboard: { member: { language: state.language } }, session: { access_token: 'fixture' }, organizationRoles: ['admin'] }),
}));
vi.mock('../services/chapterVerification', () => ({
  ChapterVerificationError: class extends Error { reason = this.message; },
  postChapterVerification: state.post,
}));
import { ChapterConnectionVerification } from './ChapterVerificationControls';
import { ChapterVerificationError } from '../services/chapterVerification';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

it.each(['en', 'es'] as const)('holds the note while a decision is being recorded (%s)', async (language) => {
  state.language = language;
  const copy = chapterVerificationCopy[language];
  screen = await render(h(ChapterConnectionVerification, { chapterID: 'chapter-a', capability: 'sms', onRecorded: () => undefined }));
  const field = () => getExposed(screen!.container, copy.noteLabel) as HTMLInputElement;
  const decide = async () => { await press(getExposed(screen!.container, copy.mark.active)); };
  await type(field(), 'Provider confirmed');
  let refuse!: () => void;
  state.post.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = () => reject(new Error('offline')); }));
  await decide();
  expect([field().disabled, field().value]).toEqual([true, 'Provider confirmed']);
  await act(async () => { refuse(); });
  expect([field().disabled, field().value]).toEqual([false, 'Provider confirmed']);
  state.post.mockResolvedValueOnce();
  await decide();
  expect([field().disabled, field().value]).toEqual([false, '']);
});

// #16388: the shared demo keeps no note. The screen says so and gives the words back.
it.each<['en' | 'es', string]>([['en', 'Practice only. The demo did not keep this.'], ['es', 'Solo para practicar. La demostración no guardó esto.']])('says a demo decision was practice (%s)', async (language, said) => {
  state.language = language;
  const copy = chapterVerificationCopy[language];
  screen = await render(h(ChapterConnectionVerification, { chapterID: 'chapter-a', capability: 'sms', onRecorded: () => undefined }));
  await type(getExposed(screen.container, copy.noteLabel), 'Ask Fictional Colleague');
  state.post.mockRejectedValueOnce(new ChapterVerificationError('practice-only'));
  await press(getExposed(screen.container, copy.mark.active));
  expect(screen.container.textContent).toContain(said);
  expect((getExposed(screen.container, copy.noteLabel) as HTMLInputElement).value).toBe('Ask Fictional Colleague');
});
