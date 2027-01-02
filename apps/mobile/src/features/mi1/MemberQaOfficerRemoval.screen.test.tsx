// @vitest-environment jsdom
// REQ-UNIONGROUND-MEMBER-QUESTIONS-OFFICER-REMOVAL-WITH-A-REASON-20261210
// (#13844, the phone part): an officer removes a question or a reply with a
// written reason; Confirm removal waits for a reason the server accepts and
// says why; a refused removal keeps the reason. The author reads, in place of
// the post, that an officer removed it, when, and why; other readers no longer
// see it.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { buildNativeQaActor, createQaRpcAdapter, qaFailureText } from '../../lib/mi1QaShared';
import { nativeUiText } from '../../lib/nativeUiCopy';
import { parseDatabaseTimestamp } from '../../lib/evidenceTimestamp';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';

const readerTime = (value: string, language: 'en' | 'es') => formatZoneInstant(parseDatabaseTimestamp(value), language, 'America/Chicago', undefined) ?? '';

const QUESTION_ID = '22222222-2222-4222-8222-222222222222';
const OFFICIAL_ID = '33333333-3333-4333-8333-333333333333';
const MY_REMOVED_REPLY_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_REMOVED_REPLY_ID = '55555555-5555-4555-8555-555555555555';
const question = () => ({
  id: QUESTION_ID, organizationId: 'o', chapterId: 'c', title: 'Fictional overtime question', body: 'Who signs the overtime sheet?',
  status: 'replied', authoredByMe: server.person === 'member-1', acceptedReplyId: null, upvoteCount: 0, votedByMe: false,
  authorDisplayName: 'Avery Lake', createdAt: '2026-12-10T15:00:00Z', updatedAt: '2026-12-10T15:00:00Z', replyCount: 3, officialReplyCount: 1,
  replies: [
    { id: OFFICIAL_ID, kind: 'official', body: 'The shift lead signs it.', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: 'Morgan Lane' },
    { id: MY_REMOVED_REPLY_ID, kind: 'follow_up', body: '', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: '', authoredByMe: true,
      deletedAt: '2026-12-11T16:00:00Z', removedAt: '2026-12-11T16:00:00Z', removalReason: 'Personal details of a coworker.' },
    { id: OTHER_REMOVED_REPLY_ID, kind: 'follow_up', body: 'hidden words', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: 'Sam Doe',
      deletedAt: '2026-12-11T16:30:00Z' },
  ],
});
const removedNotice = {
  id: '66666666-6666-4666-8666-666666666666', organizationId: 'o', chapterId: 'c', title: '', body: '', status: 'removed', authoredByMe: true,
  replies: [], removedAt: '2026-12-11T17:00:00Z', removalReason: 'Off topic for this campaign.',
};
const server = vi.hoisted(() => ({
  person: 'steward-1', listed: [] as unknown[], calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  removeFails: 0,
}));
const client = { rpc: async (name: string, args: Record<string, unknown> = {}) => {
  server.calls.push({ name, args });
  if (name === 'remove_member_qa_question' || name === 'remove_member_qa_reply') {
    if (server.removeFails > 0) {
      server.removeFails -= 1;
      return { data: null, error: { code: '22023', message: 'a written removal reason of up to 1000 characters is required' } };
    }
    return { data: name === 'remove_member_qa_question' ? { deleted: true, id: QUESTION_ID } : question(), error: null };
  }
  if (name === 'get_member_qa_question') return { data: question(), error: null };
  if (name === 'list_member_qa_officer_queue') return { data: { questions: [] }, error: null };
  if (name === 'list_member_qa_questions') return { data: server.listed, error: null };
  return { data: [], error: null };
} };
const app = () => ({ mode: 'authenticated', session: { user: { id: server.person }, access_token: 'fixture' }, organizationID: 'o' });
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../../services/haptics', () => ({ haptics: { success: async () => {}, warning: async () => {} } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, server.person), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
// The reader's clock (#13846): removal times read on the same zone-labelled clock as posted dates.
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const text = () => view?.container.textContent ?? '';
const exposed = (name: string | RegExp) => getExposed(view!.container, name);
async function open(language: 'en' | 'es', officer: boolean) {
  server.person = officer ? 'steward-1' : 'member-1';
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({
    userId: server.person, organizationId: 'o', chapterId: 'c', organizationRoles: officer ? ['steward'] : ['member'],
    chapterRoles: officer ? ['steward'] : [], authenticated: true, mfaSatisfied: true,
  });
  view = await render(h(MemberQaScreen, { actor, live: true, language }));
  await settle();
}
async function openQuestion() {
  await press(exposed(/^Fictional overtime question/u));
  await settle();
}
afterEach(async () => {
  await view?.unmount(); view = null;
  server.listed = []; server.calls = []; server.removeFails = 0;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe.each<{ language: 'en' | 'es'; remove: string; reason: string; confirm: string; why: string; hint: string; saved: string }>([
  {
    language: 'en', remove: 'Remove question', reason: 'Reason for removal', confirm: 'Confirm removal',
    why: 'Enter a written reason of up to 1,000 characters.', hint: 'The author will see the reason. Removal cannot be undone.',
    saved: 'Removed. The author can see the reason.',
  },
  {
    language: 'es', remove: 'Retirar pregunta', reason: 'Motivo del retiro', confirm: 'Confirmar retiro',
    why: 'Escribe un motivo de hasta 1,000 caracteres.', hint: 'El autor verá el motivo. El retiro no se puede deshacer.',
    saved: 'Retirado. El autor puede ver el motivo.',
  },
])('an officer removing a question, in $language', ({ language, remove, reason, confirm, why, hint, saved }) => {
  it('waits for a written reason, says why, sends the reason and leaves the question', async () => {
    server.listed = [question()];
    await open(language, true);
    await openQuestion();
    await press(exposed(remove));
    expect(text()).toContain(hint);
    expect(exposed(confirm).getAttribute('aria-description')).toBe(why);
    await press(exposed(confirm));
    expect(text()).toContain(why);
    await type(exposed(reason), '   ');
    expect(exposed(confirm).getAttribute('aria-disabled')).toBe('true');
    expect(server.calls.some(({ name }) => name === 'remove_member_qa_question')).toBe(false);
    await type(exposed(reason), '  Personal details   of a coworker. ');
    await press(exposed(confirm));
    await settle();
    expect(server.calls.find(({ name }) => name === 'remove_member_qa_question')?.args).toEqual({ p_question_id: QUESTION_ID, p_reason: 'Personal details of a coworker.' });
    // Back on the list, with the receipt; the removed question is not read back.
    expect(text()).toContain(saved);
    const reads = server.calls.filter(({ name }) => name === 'get_member_qa_question');
    expect(reads).toHaveLength(1);
  });
});

describe('officer removal (#13844)', () => {
  it('keeps the reason and stays open when the server refuses the removal', async () => {
    server.listed = [question()];
    server.removeFails = 1;
    await open('en', true);
    await openQuestion();
    await press(exposed('Remove question'));
    await type(exposed('Reason for removal'), 'Off topic.');
    await press(exposed('Confirm removal'));
    await settle();
    expect((exposed('Reason for removal') as HTMLTextAreaElement).value).toBe('Off topic.');
    // The same words the screen builds for this refusal, through the shared adapter.
    const refused = await createQaRpcAdapter({ rpc: async () => ({ data: null, error: { code: '22023', message: 'a written removal reason of up to 1000 characters is required' } }) })
      .removeQuestion({ questionId: QUESTION_ID, reason: 'Off topic.' });
    expect(text()).toContain(qaFailureText('en', refused, null, 'writeUnconfirmed'));
    expect(text()).not.toContain('Removed. The author can see the reason.');
  });

  it('removes a reply by its own id with the reason, and Cancel closes without a write', async () => {
    server.listed = [question()];
    await open('en', true);
    await openQuestion();
    await press(exposed('Remove reply'));
    await press(exposed('Cancel'));
    expect(() => exposed('Reason for removal')).toThrow();
    await press(exposed('Remove reply'));
    await type(exposed('Reason for removal'), 'Shares a coworker phone number.');
    await press(exposed('Confirm removal'));
    await settle();
    expect(server.calls.find(({ name }) => name === 'remove_member_qa_reply')?.args).toEqual({ p_reply_id: OFFICIAL_ID, p_reason: 'Shares a coworker phone number.' });
  });

  it('gives a worker no Remove control', async () => {
    server.listed = [question()];
    await open('en', false);
    await openQuestion();
    expect(() => exposed('Remove question')).toThrow();
    expect(() => exposed('Remove reply')).toThrow();
  });
});

describe.each<{ language: 'en' | 'es'; removed: string; title: string }>([
  { language: 'en', removed: 'Removed by an officer', title: 'Question removed' },
  { language: 'es', removed: 'Retirado por un oficial', title: 'Pregunta retirada' },
])('the author’s removal notice, in $language', ({ language, removed }) => {
  it('shows the removed question in the list as its notice, with the group-zone time and reason, not as a link', async () => {
    server.listed = [removedNotice];
    await open(language, false);
    const notice = view!.container.querySelector('[data-testid="qa-removal-notice"]');
    expect(notice?.textContent).toContain(removed);
    expect(readerTime('2026-12-11T17:00:00Z', language)).toMatch(/\d/u);
    expect(notice?.textContent).toContain(readerTime('2026-12-11T17:00:00Z', language));
    expect(notice?.textContent).toContain('Off topic for this campaign.');
    expect(notice?.closest('[role="button"]')).toBeNull();
  });

  it('shows the author their removed reply as its notice, and hides another person’s removed reply', async () => {
    server.listed = [question()];
    await open(language, false);
    await openQuestion();
    const notices = [...view!.container.querySelectorAll('[data-testid="qa-removal-notice"]')];
    expect(notices).toHaveLength(1);
    expect(notices[0]?.textContent).toContain('Personal details of a coworker.');
    expect(notices[0]?.textContent).toContain(readerTime('2026-12-11T16:00:00Z', language));
    expect(text()).not.toContain('hidden words');
    expect(text()).toContain('The shift lead signs it.');
  });
});

// Combined with #13846 (posted dates) and #13797 (audience): one question
// screen shows its posted date, the audience sentence above the officer's
// reply field, and the officer's Remove controls, on one clock.
describe.each<'en' | 'es'>(['en', 'es'])('removal beside posted dates and the audience sentence, in %s', (language) => {
  it('shows the posted date, the audience sentence and Remove together', async () => {
    const audience = nativeUiText(language)("Questions and replies in Q&A: everyone in your campaign and your organization's officers can read them, shown with your first name and last initial.");
    server.listed = [question()];
    await open(language, true);
    await openQuestion();
    expect(text()).toContain(readerTime('2026-12-10T15:00:00Z', language));
    expect(text()).toContain(audience);
    expect(exposed(language === 'es' ? 'Retirar pregunta' : 'Remove question')).toBeTruthy();
    expect(exposed(language === 'es' ? 'Retirar respuesta' : 'Remove reply')).toBeTruthy();
  });
});


describe.each<'ios' | 'android'>(['ios', 'android'])('removal reason code points on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps the whole draft and counts normalized characters (%s)', async (language) => {
    setPlatform(platform); server.listed = [question()];
    await open(language, true); await openQuestion();
    const t = nativeUiText(language);
    await press(exposed(t('Remove question')));
    const field = exposed(t('Reason for removal')) as HTMLTextAreaElement;
    expect(field.hasAttribute('maxlength')).toBe(false);
    await type(field, `  ${'😀'.repeat(800)}   \n  `);
    expect(text()).toContain(t('{count} of {max} characters', { count: 800, max: 1000 }));
    await type(field, `  ${'😀'.repeat(1001)}  `);
    expect(field.value).toBe(`  ${'😀'.repeat(1001)}  `);
    expect(text()).toContain(t('{count} of {max} characters', { count: 1001, max: 1000 }));
    expect(exposed(t('Confirm removal')).getAttribute('aria-disabled')).toBe('true');
    await press(exposed(t('Confirm removal')));
    expect(server.calls.some(({ name }) => name === 'remove_member_qa_question')).toBe(false);
    await type(field, `  ${'😀'.repeat(998)}   \n x  `);
    expect(exposed(t('Confirm removal')).getAttribute('aria-disabled')).not.toBe('true');
    await press(exposed(t('Confirm removal'))); await settle();
    expect(server.calls.find(({ name }) => name === 'remove_member_qa_question')?.args)
      .toEqual({ p_question_id: QUESTION_ID, p_reason: `${'😀'.repeat(998)} x` });
  });
});
