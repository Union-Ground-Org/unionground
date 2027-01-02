// @vitest-environment jsdom
// #13862: real screen and RPC adapter, with fictional server responses.
import { act, createElement as h, useEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { buildNativeQaActor } from '../../lib/mi1QaShared';
import { nativeUiText } from '../../lib/nativeUiCopy';

const QUESTION_ID = '22222222-2222-4222-8222-222222222222';
const OFFICIAL_ID = '33333333-3333-4333-8333-333333333333';
const MY_REMOVED_REPLY_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_REMOVED_REPLY_ID = '55555555-5555-4555-8555-555555555555';
const MY_REPLY_ID = '77777777-7777-4777-8777-777777777777';
const question = () => ({
  id: QUESTION_ID, organizationId: server.questionOrg, chapterId: server.questionChapter, title: 'Fictional overtime question', body: 'Who signs the overtime sheet?',
  status: 'replied', authoredByMe: server.person === 'member-1', acceptedReplyId: null, upvoteCount: 0, votedByMe: false,
  authorDisplayName: 'Avery Lake', createdAt: '2026-12-10T15:00:00Z', updatedAt: '2026-12-10T15:00:00Z', replyCount: 3, officialReplyCount: 1,
  replies: [
    ...(server.replyArchived ? [] : [{ id: MY_REPLY_ID, kind: 'follow_up', body: server.replyBody, authoredByMe: server.person === 'member-1', upvoteCount: 0 }]),
    { id: OFFICIAL_ID, kind: 'official', authoredByMe: server.person === 'steward-1', body: 'The shift lead signs it.', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: 'Morgan Lane' },
    { id: MY_REMOVED_REPLY_ID, kind: 'follow_up', body: '', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: '', authoredByMe: true,
      deletedAt: '2026-12-11T16:00:00Z', removedAt: '2026-12-11T16:00:00Z', removalReason: 'Personal details of a coworker.' },
    { id: OTHER_REMOVED_REPLY_ID, kind: 'follow_up', body: 'hidden words', accepted: false, upvoteCount: 0, votedByMe: false, authorDisplayName: 'Sam Doe',
      deletedAt: '2026-12-11T16:30:00Z' },
  ],
});
const server = vi.hoisted(() => ({
  person: 'steward-1', listed: [] as unknown[], calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  removeFails: 0, org: 'o', questionArchived: false, replyArchived: false, officialArchived: false,
  questionOrg: 'o', questionChapter: 'c', replyBody: 'My follow-up words', proofUnavailable: false,
  failure: null as null | { code: string; message: string }, archiveFailure: false, nextPage: false, pageFails: false,
  delayed: null as null | (() => Promise<unknown>), writeDelayed: null as null | (() => Promise<unknown>),
}));
const client = { rpc: async (name: string, args: Record<string, unknown> = {}) => {
  server.calls.push({ name, args });
  if (name === 'set_member_qa_question_archived' || name === 'set_member_qa_reply_archived') {
    if (server.failure) return { data: null, error: server.failure };
    if (server.writeDelayed) return server.writeDelayed();
    if (name === 'set_member_qa_question_archived') server.questionArchived = Boolean(args.p_archived);
    else if (args.p_reply_id === OFFICIAL_ID) server.officialArchived = Boolean(args.p_archived);
    else server.replyArchived = Boolean(args.p_archived);
    return { data: { id: args.p_question_id ?? args.p_reply_id, archived: args.p_archived }, error: null };
  }
  if (name === 'list_my_archived_member_qa_questions') {
    if (server.delayed) return server.delayed();
    if (server.archiveFailure || (args.p_before && server.pageFails)) return { data: null, error: { code: '503' } };
    return { data: { questions: server.questionArchived ? [{ id: QUESTION_ID, title: 'Fictional overtime question' }] : [], nextCursor: null }, error: null };
  }
  if (name === 'list_my_archived_member_qa_replies') {
    if (args.p_before && server.pageFails) return { data: null, error: { code: '503' } };
    const id = server.officialArchived ? OFFICIAL_ID : MY_REPLY_ID;
    const rows = server.replyArchived || server.officialArchived ? [{ id, questionId: QUESTION_ID, questionTitle: 'Fictional overtime question', excerpt: 'My archived words', kind: server.officialArchived ? 'official' : 'follow_up' }] : [];
    return { data: { replies: rows, nextCursor: server.nextPage && !args.p_before ? { before: '2026-12-11T17:00:00Z', id } : null }, error: null };
  }
  if (name === 'remove_member_qa_question'  || name === 'remove_member_qa_reply') {
    if (server.removeFails > 0) {
      server.removeFails -= 1;
      return { data: null, error: { code: '22023', message: 'a written removal reason of up to 1000 characters is required' } };
    }
    return { data: name === 'remove_member_qa_question' ? { deleted: true, id: QUESTION_ID } : question(), error: null };
  }
  if (name === 'get_member_qa_question') return { data: question(), error: null };
  if (name === 'list_member_qa_officer_queue') return { data: { questions: [] }, error: null };
  if (name === 'list_member_qa_questions') return { data: server.questionArchived ? [] : server.listed.map(() => question()), error: null };
  return { data: [], error: null };
} };
const app = () => ({ mode: 'authenticated', session: { user: { id: server.person }, access_token: 'fixture' }, organizationID: server.org, dashboard: { member: { chapterID: 'c' } } });
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../../services/haptics', () => ({ haptics: { select: async () => {}, success: async () => {}, warning: async () => {} } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, server.person), check: async () => server.proofUnavailable ? 'unavailable' : 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
// The reader's clock (#13846): removal times read on the same zone-labelled clock as posted dates.
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// As the real sheet, it says when it has gone: Display's links wait for that on an iPhone (#16015).
vi.mock('../../components/BottomSheet', () => ({ BottomSheet: ({ open, children, footer, onClose, onClosed }: { open: boolean; children: ReactNode; footer?: ReactNode; onClose: () => void; onClosed?: () => void }) => {
  const was = useRef(open);
  useEffect(() => { if (was.current && !open) onClosed?.(); was.current = open; });
  return open ? h('section', {}, children, footer, h('button', { 'aria-label': 'Close sheet', onClick: onClose })) : null;
} }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const text = () => view?.container.textContent ?? '';
const exposed = (name: string | RegExp) => getExposed(view!.container, name);
async function open(language: 'en' | 'es', officer: boolean) {
  server.person = officer ? 'steward-1' : 'member-1';
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({
    userId: server.person, organizationId: server.org, chapterId: 'c', organizationRoles: officer ? ['steward'] : ['member'],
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
  server.listed = []; server.calls = []; server.removeFails = 0; server.org = 'o'; server.questionArchived = false; server.replyArchived = false; server.officialArchived = false; server.failure = null; server.archiveFailure = false; server.nextPage = false; server.pageFails = false; server.delayed = null; server.writeDelayed = null;
  server.questionOrg = 'o'; server.questionChapter = 'c'; server.replyBody = 'My follow-up words'; server.proofUnavailable = false;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});


// #13862: same server filters and authorship in both phone render paths.
describe.each<'ios' | 'android'>(['ios', 'android'])('worker question controls on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('offers server sorting and status filters in the shared sheets (%s)', async (language) => {
    setPlatform(platform); server.listed = [question()];
    await open(language, false);
    await press(exposed(nativeUiText(language)('Display')));
    await press(exposed(language === 'es' ? 'Más votos' : 'Most votes'));
    await settle();
    expect(server.calls.filter(({ name }) => name === 'list_member_qa_questions').at(-1)?.args)
      .toMatchObject({ p_sort: 'votes', p_status: null });
    await press(exposed(language === 'es' ? 'Estado: Todas' : 'Status: All'));
    await press(exposed(language === 'es' ? 'Aceptadas' : 'Accepted'));
    await settle();
    expect(server.calls.filter(({ name }) => name === 'list_member_qa_questions').at(-1)?.args)
      .toMatchObject({ p_sort: 'votes', p_status: 'accepted' });
  });
  it('keeps the search text through server choices and refresh', async () => {
    setPlatform(platform); await open('en', false);
    await type(exposed('Search questions'), 'shift');
    await press(exposed('Display')); await press(exposed('Waiting for a reply')); await settle();
    expect(lastArgs('list_member_qa_questions')).toMatchObject({ p_query: 'shift', p_sort: 'unanswered' });
    await press(exposed('Close sheet'));
    await press(view!.container.querySelector('[role="button"][aria-label="Search questions"]')!); await settle();
    expect(lastArgs('list_member_qa_questions')).toMatchObject({ p_query: 'shift', p_sort: 'unanswered' });
  });
  it.each<'en' | 'es'>(['en', 'es'])('lets only the author archive a question with a confirming press (%s)', async (language) => {
    setPlatform(platform); server.listed = [question()];
    await open(language, false); await openQuestion();
    await press(exposed(language === 'es' ? 'Archivar pregunta' : 'Archive question'));
    expect(server.calls.some(({ name }) => name === 'set_member_qa_question_archived')).toBe(false);
    await press(exposed(language === 'es' ? 'Archivar esta pregunta' : 'Archive this question'));
    await settle();
    expect(server.calls.find(({ name }) => name === 'set_member_qa_question_archived')?.args)
      .toEqual({ p_question_id: QUESTION_ID, p_archived: true });
    expect(text()).toContain(language === 'es' ? 'Pregunta archivada.' : 'Question archived.');
    expect(server.calls.filter(({ name }) => name === 'get_member_qa_question')).toHaveLength(1);
    await archiveList(language, 'question');
    await press(exposed(nativeUiText(language)('Restore question: {title}', { title: 'Fictional overtime question' })));
    await settle();
    expect(server.calls.filter(({ name }) => name === 'set_member_qa_question_archived').at(-1)?.args)
      .toEqual({ p_question_id: QUESTION_ID, p_archived: false });
    expect(text()).toContain(nativeUiText(language)('Question restored.'));

  });
});

async function archiveList(language: 'en' | 'es', kind: 'question' | 'reply') {
  await press(exposed(nativeUiText(language)('Display')));
  await press(exposed(nativeUiText(language)(kind === 'question' ? 'Archived questions' : 'Archived replies')));
  await settle();
}
const lastArgs = (name: string) => server.calls.filter((call) => call.name === name).at(-1)?.args;

describe.each<'ios' | 'android'>(['ios', 'android'])('archive and restore replies on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps author reply actions separate from officer removal (%s)', async (language) => {
    setPlatform(platform); server.listed = [question()]; await open(language, false); await openQuestion();
    expect(() => exposed(nativeUiText(language)('Remove question'))).toThrow();
    await press(exposed(`${nativeUiText(language)('Archive reply')}: My follow-up words`));
    await press(exposed(nativeUiText(language)('Archive this reply'))); await settle();
    expect(lastArgs('set_member_qa_reply_archived')).toEqual({ p_reply_id: MY_REPLY_ID, p_archived: true });
    expect(text()).not.toContain('My follow-up words');
    await press(exposed(language === 'es' ? 'Todas las preguntas' : 'All questions'));
    await archiveList(language, 'reply');
    await press(exposed(nativeUiText(language)('Restore your reply to “{title}”: {excerpt}', { title: 'Fictional overtime question', excerpt: 'My archived words' })));
    await settle();
    expect(lastArgs('set_member_qa_reply_archived')).toEqual({ p_reply_id: MY_REPLY_ID, p_archived: false });
  });
  it('offers an officer archive only on their own reply, with Remove still separate', async () => {
    setPlatform(platform); server.listed = [question()]; await open('en', true); await openQuestion();
    expect(() => exposed('Archive question')).toThrow();
    expect(exposed('Remove question')).toBeTruthy();
    await press(exposed('Archive reply: The shift lead signs it.'));
    await press(exposed('Archive this reply')); await settle();
    expect(lastArgs('set_member_qa_reply_archived')).toEqual({ p_reply_id: OFFICIAL_ID, p_archived: true });
    await press(exposed('All questions')); await archiveList('en', 'reply');
    await press(exposed('Restore your reply to “Fictional overtime question”: My archived words')); await settle();
    expect(lastArgs('set_member_qa_reply_archived')).toEqual({ p_reply_id: OFFICIAL_ID, p_archived: false });
  });
});

describe('archive recovery and request ownership', () => {
  it('keeps a refused archive open and does not claim success; Cancel makes no write', async () => {
    server.listed = [question()]; await open('en', false); await openQuestion();
    await press(exposed('Archive question')); await press(exposed('Cancel'));
    expect(lastArgs('set_member_qa_question_archived')).toBeUndefined();
    await press(exposed('Archive question')); server.failure = { code: '42501', message: 'not authorized' };
    await press(exposed('Archive this question')); await settle();
    expect(exposed('Archive this question')).toBeTruthy();
    expect(text()).not.toContain('Question archived.');
  });
  it('does not show an outage as an empty archive, and retries it', async () => {
    server.archiveFailure = true; await open('en', false); await archiveList('en', 'question');
    expect(text()).not.toContain('No archived questions.');
    expect(exposed('Try again')).toBeTruthy();
    server.archiveFailure = false; await press(exposed('Try again')); await settle();
    expect(text()).toContain('No archived questions.');
  });
  it('retries a failed archive read and keeps paged rows on a transient failure', async () => {
    server.replyArchived = true; server.nextPage = true; await open('en', false); await archiveList('en', 'reply');
    server.pageFails = true; await press(exposed('Load older archived replies')); await settle();
    expect(text()).toContain('My archived words'); expect(exposed('Try again')).toBeTruthy();
    server.pageFails = false; await press(exposed('Try again')); await settle();
    expect(lastArgs('list_my_archived_member_qa_replies')).toMatchObject({ p_before: '2026-12-11T17:00:00Z', p_before_id: MY_REPLY_ID });
    expect(view!.container.querySelectorAll('[aria-label^="Restore your reply"]')).toHaveLength(1);
  });
  it.each<'en' | 'es'>(['en', 'es'])('keeps a reply row and explains when its author lost the restore role (%s)', async (language) => {
    server.replyArchived = true; await open(language, false); await archiveList(language, 'reply');
    server.failure = { code: '42501', message: 'reply restore not authorized' };
    await press(exposed(nativeUiText(language)('Restore your reply to “{title}”: {excerpt}', { title: 'Fictional overtime question', excerpt: 'My archived words' })));
    await settle();
    expect(text()).toContain(nativeUiText(language)("You can't restore this reply now. It needs the role or campaign membership you had when you wrote it."));
    expect(text()).toContain('My archived words');
    expect(text()).not.toContain(nativeUiText(language)('Reply restored.'));
  });
  it('drops archive rows on an authentication refusal', async () => {
    server.questionArchived = true; await open('en', false); await archiveList('en', 'question');
    server.failure = { code: 'PGRST301', message: 'JWT expired' };
    await press(exposed('Restore question: Fictional overtime question')); await settle();
    expect(() => exposed('Restore question: Fictional overtime question')).toThrow();
  });
  it('does not refresh or show a late restore receipt under another account', async () => {
    server.questionArchived = true; await open('en', false); await archiveList('en', 'question');
    let release: ((value: unknown) => void) | undefined;
    server.writeDelayed = () => new Promise((resolve) => { release = resolve; });
    await press(exposed('Restore question: Fictional overtime question'));
    server.person = 'another-person'; syncResumeDraftContext(app());
    const actor = buildNativeQaActor({ userId: server.person, organizationId: server.org, chapterId: 'c', mfaSatisfied: true });
    await view!.rerender(h(MemberQaScreen, { actor, live: true })); await settle();
    const reads = server.calls.filter(({ name }) => name === 'list_member_qa_questions').length;
    await act(async () => { release?.({ data: { id: QUESTION_ID, archived: false }, error: null }); });
    await settle();
    expect(server.calls.filter(({ name }) => name === 'list_member_qa_questions')).toHaveLength(reads);
    expect(text()).not.toContain('Question restored.');
  });
  it('does not put a closed archive’s late result into a new workspace', async () => {
    let release: ((value: unknown) => void) | undefined;
    server.delayed = () => new Promise((resolve) => { release = resolve; });
    await open('en', false); await archiveList('en', 'question');
    await press(exposed('Close sheet'));
    server.org = 'another-org'; syncResumeDraftContext(app());
    const actor = buildNativeQaActor({ userId: server.person, organizationId: server.org, chapterId: 'c', mfaSatisfied: true });
    await view!.rerender(h(MemberQaScreen, { actor, live: true }));
    await act(async () => { release?.({ data: { questions: [{ id: QUESTION_ID, title: 'Private earlier words' }], nextCursor: null }, error: null }); });
    expect(text()).not.toContain('Private earlier words');
    expect(() => exposed('Restore question: Private earlier words')).toThrow();
  });
});

// Ledgers 1733 + 1726: retain the existing server rules on both render paths.
describe.each<'ios' | 'android'>(['ios', 'android'])('archive follow-up on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps an emoji whole in the archive spoken label (%s)', async (language) => {
    setPlatform(platform); server.replyBody = `${'x'.repeat(59)}😀 final words`; server.listed = [question()];
    await open(language, false); await openQuestion();
    expect(exposed(`${nativeUiText(language)('Archive reply')}: ${'x'.repeat(59)}😀`)).toBeTruthy();
  });
  it.each<'en' | 'es'>(['en', 'es'])('explains locked sorting and status until a write settles (%s)', async (language) => {
    setPlatform(platform); server.questionArchived = true;
    await open(language, false); await archiveList(language, 'question');
    let release: ((value: unknown) => void) | undefined;
    server.writeDelayed = () => new Promise((resolve) => { release = resolve; });
    await press(exposed(nativeUiText(language)('Restore question: {title}', { title: 'Fictional overtime question' })));
    await press(exposed('Close sheet'));
    await press(exposed(nativeUiText(language)('Display')));
    const reason = nativeUiText(language)('Wait for the current action to finish.');
    const votes = exposed(language === 'es' ? 'Más votos' : 'Most votes');
    expect(votes.getAttribute('aria-disabled')).toBe('true');
    expect(votes.getAttribute('aria-description')).toBe(reason);
    expect(text()).toContain(reason);
    const reads = server.calls.filter(({ name }) => name === 'list_member_qa_questions').length;
    await press(votes);
    await press(exposed(language === 'es' ? 'Estado: Todas' : 'Status: All'));
    const accepted = exposed(language === 'es' ? 'Aceptadas' : 'Accepted');
    expect(accepted.getAttribute('aria-disabled')).toBe('true');
    expect(accepted.getAttribute('aria-description')).toBe(reason);
    await press(accepted);
    expect(() => exposed(language === 'es' ? 'Aceptadas' : 'Accepted')).not.toThrow();
    expect(server.calls.filter(({ name }) => name === 'list_member_qa_questions')).toHaveLength(reads);
    await act(async () => { release?.({ data: { id: QUESTION_ID, archived: false }, error: null }); });
    await settle();
    expect(exposed(language === 'es' ? 'Aceptadas' : 'Accepted').getAttribute('aria-disabled')).not.toBe('true');
    await press(exposed(language === 'es' ? 'Aceptadas' : 'Accepted')); await settle();
    expect(lastArgs('list_member_qa_questions')).toMatchObject({ p_sort: 'newest', p_status: 'accepted' });
  });
  it.each<'en' | 'es'>(['en', 'es'])('hides author question archives outside the current campaign or organization (%s)', async (language) => {
    setPlatform(platform); server.listed = [question()]; server.questionChapter = 'earlier-chapter';
    await open(language, false); await openQuestion();
    expect(() => exposed(nativeUiText(language)('Archive question'))).toThrow();
    await press(exposed(language === 'es' ? 'Todas las preguntas' : 'All questions'));
    server.questionChapter = 'c'; server.questionOrg = 'earlier-org';
    await openQuestion();
    expect(() => exposed(nativeUiText(language)('Archive question'))).toThrow();
    expect(lastArgs('set_member_qa_question_archived')).toBeUndefined();
  });
});


describe.each<'ios' | 'android'>(['ios', 'android'])('saved-write and stale-scope controls on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('explains an unconfirmed refresh and clears it on account replacement (%s)', async (language) => {
    setPlatform(platform); server.questionArchived = true;
    await open(language, false); await archiveList(language, 'question');
    let release: ((value: unknown) => void) | undefined;
    server.writeDelayed = () => new Promise((resolve) => { release = resolve; });
    await press(exposed(nativeUiText(language)('Restore question: {title}', { title: 'Fictional overtime question' })));
    server.proofUnavailable = true;
    await act(async () => { release?.({ data: { id: QUESTION_ID, archived: false }, error: null }); }); await settle();
    await press(exposed('Close sheet')); await press(exposed(nativeUiText(language)('Display')));
    const reason = nativeUiText(language)('Refresh the saved change before making another change.');
    const votes = exposed(language === 'es' ? 'Más votos' : 'Most votes');
    expect(votes.getAttribute('aria-disabled')).toBe('true'); expect(text()).toContain(reason);
    await press(exposed(language === 'es' ? 'Estado: Todas' : 'Status: All'));
    expect(exposed(language === 'es' ? 'Aceptadas' : 'Accepted').getAttribute('aria-description')).toBe(reason);
    server.person = 'replacement-member'; server.org = 'replacement-org'; server.proofUnavailable = false;
    syncResumeDraftContext(app());
    const actor = buildNativeQaActor({ userId: server.person, organizationId: server.org, chapterId: 'c', mfaSatisfied: true });
    await view!.rerender(h(MemberQaScreen, { actor, live: true, language })); await settle();
    expect(text()).not.toContain(reason);
    expect(text()).not.toContain(nativeUiText(language)('Question restored.'));
    expect(() => exposed(nativeUiText(language)('Archive question'))).toThrow();
  });
});
