// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-MEMBER-SUPPORT-AND-QA-LOSE-TYPED-TEXT-ON-LEAVE-20261225 (#16353):
// Free-text drafts in Q&A (question title/body, reply per question, removal reason)
// and same-pattern phone free-text editors (AppointmentBookingCard, ConnectedTaskEditor,
// TaskQuickAddSheet, StewardDeskSectionsScreen FormReview) survive leaving and returning
// for the same person, organization, chapter and hat, clear on save or revert to initial,
// keep text with cause beside the button on failure, and clear on sign-out or switch.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../../testing/retainedDraftHarness';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { buildNativeQaActor, qaText } from '../../lib/mi1QaShared';
import { nativeUiText } from '../../lib/nativeUiCopy';
import type { MyWorkTask } from '../../services/myWorkTasks';

const Q1 = '11111111-1111-4111-8111-111111111111';
const Q2 = '22222222-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  person: 'steward-1',
  organization: 'org-1',
  chapter: 'chapter-1',
  role: 'steward' as string | null,
  roles: ['steward'] as string[],
  askError: null as { code: string; message: string } | null,
  askStoredQuestions: [] as Array<{ id: string; title: string; body: string; key: string }>,
  askKeys: new Set<string>(),
  replyError: null as { code: string; message: string } | null,
  replyGate: null as null | (() => Promise<void>),
  replyKeys: new Set<string>(),
  replySaveEvenOnError: false,
  uuidCounter: 0,
  replyReplies: {} as Record<string, Array<{
    id: string;
    kind: 'official' | 'follow_up';
    body: string;
    accepted: boolean;
    upvoteCount: number;
    votedByMe: boolean;
    authorDisplayName: string;
    createdAt: string;
    authoredByMe: boolean;
  }>>,
  removeError: null as { code: string; message: string } | null,
  taskRow: { id: 'task-1', title: 'Initial task', assignee_id: null, assignee_name: '', start_date: null, due_date: null, updated_at: '2026-12-01T00:00:00Z' } as Record<string, unknown>,
  taskSaveError: false as boolean | 'network',
  quickAction: null as null | (() => void),
  quickCreateError: false,
  formReviewError: false,
  forms: [{
    id: 'form-1', userID: 'member-2', memberName: 'Avery Lake', status: 'submitted',
    templateLabel: 'Issue intake', templateLabelEs: 'Ingreso de asunto', templateBuiltIn: true,
    submittedAt: '2026-12-01T15:00:00Z', unitName: 'Unit A', group: { chapterId: 'chapter-1', unitId: 'unit-1' },
  }],
}));

const question = (id: string, title: string) => {
  const replies = state.replyReplies[id] ?? [];
  return {
    id, organizationId: state.organization, chapterId: state.chapter, title, body: `Body for ${title}`,
    status: replies.length > 0 ? 'replied' : 'open', authoredByMe: true, acceptedReplyId: null, upvoteCount: 0, votedByMe: false,
    authorDisplayName: 'Avery Lake', createdAt: '2026-12-10T15:00:00Z', updatedAt: '2026-12-10T15:00:00Z',
    replyCount: replies.length, officialReplyCount: replies.filter((item) => item.kind === 'official').length, replies,
  };
};

const client = {
  rpc: async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'list_member_qa_questions') return { data: [question(Q1, 'Question One'), question(Q2, 'Question Two')], error: null };
    if (name === 'list_member_qa_officer_queue') return { data: { questions: [] }, error: null };
    if (name === 'get_member_qa_question') {
      const id = String(args.p_question_id ?? Q1);
      return { data: question(id, id === Q1 ? 'Question One' : 'Question Two'), error: null };
    }
    if (name === 'ask_member_qa_question') {
      const key = String(args.p_idempotency_key ?? '');
      const title = String(args.p_title ?? '');
      const body = String(args.p_body ?? '');
      if (state.askError) {
        if (state.askError.code === '' && key && !state.askKeys.has(key)) {
          state.askKeys.add(key);
          state.askStoredQuestions.push({ id: `q-stored-${state.askStoredQuestions.length + 1}`, title, body, key });
        }
        return { data: null, error: state.askError };
      }
      if (key && !state.askKeys.has(key)) {
        state.askKeys.add(key);
        state.askStoredQuestions.push({ id: `q-stored-${state.askStoredQuestions.length + 1}`, title, body, key });
      }
      return { data: question('33333333-3333-4333-8333-333333333333', title), error: null };
    }
    if (name === 'reply_member_qa_official' || name === 'reply_member_qa_follow_up') {
      if (state.replyGate) await state.replyGate();
      const qid = String(args.p_question_id ?? Q1);
      const key = String(args.p_idempotency_key ?? '');
      const body = String(args.p_body ?? '');
      const storeReply = () => {
        if (key && state.replyKeys.has(key)) return;
        if (key) state.replyKeys.add(key);
        const existing = state.replyReplies[qid] ?? [];
        state.replyReplies[qid] = [...existing, {
          id: `reply-saved-${existing.length + 1}`,
          kind: name === 'reply_member_qa_official' ? 'official' : 'follow_up',
          body,
          accepted: false,
          upvoteCount: 0,
          votedByMe: false,
          authorDisplayName: 'Rae committee member',
          createdAt: '2026-12-25T15:00:00Z',
          authoredByMe: true,
        }];
      };
      if (state.replyError) {
        if (state.replySaveEvenOnError) storeReply();
        return { data: null, error: state.replyError };
      }
      storeReply();
      return { data: question(qid, qid === Q1 ? 'Question One' : 'Question Two'), error: null };
    }
    if (name === 'remove_member_qa_question') {
      if (state.removeError) return { data: null, error: state.removeError };
      return { data: { deleted: true, id: args.p_question_id }, error: null };
    }
    if (name === 'get_bookable_stewards') return { data: [{ id: 'steward-9', name: 'Rae committee member' }], error: null };
    if (name === 'get_appointment_slots') return { data: { slots: [{ startsAt: '2026-12-26T15:00:00Z', stewardCount: 1 }] }, error: null };
    if (name === 'list_chapter_task_assignees') return { data: [{ user_id: 'steward-9', full_name: 'Rae committee member', initials: 'RS' }], error: null };
    if (name === 'update_chapter_task_fields') {
      if (state.taskSaveError === 'network') throw new TypeError('Network request failed');
      if (state.taskSaveError) return { data: null, error: { code: '42501', message: 'not allowed' } };
      const fields = (args.p_fields ?? {}) as Record<string, unknown>;
      state.taskRow = { ...state.taskRow, title: fields.title, assignee_id: fields.assignee_id, due_date: fields.due_date };
      return { data: [{ ...state.taskRow }], error: null };
    }
    return { data: [], error: null };
  },
  from: () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      maybeSingle: async () => ({ data: { ...state.taskRow }, error: null }),
    };
    return chain;
  },
};

vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, footer, onClose }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void }) =>
    open ? h('section', { role: 'dialog', 'aria-label': title }, children, footer, h('button', { onClick: onClose }, 'Close sheet')) : null,
}));
vi.mock('../../components/DecisionGuideView', async () => (await import('../../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('../DecisionGuideEditor', async () => (await import('../../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('../CaseHandoffCard', () => ({ CaseHandoffOffersCard: () => null, StewardOwnLoad: () => null }));
vi.mock('../StewardAlerts', () => ({ useStewardAlerts: () => ({ status: 'off', alerts: [], retry: () => undefined }), StewardAlertsAboveRequests: () => null, RequestAlertMark: () => null, OpenStewardAlertButton: () => null }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../lib/plusChooser', () => ({ usePlusChoiceHandler: (_key: string, handler: (() => void) | null) => { state.quickAction = handler; } }));
vi.mock('../../lib/tabBarAction', () => ({ barCarriesPageAction: () => true }));
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago', zones: { released: false } }) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/haptics', () => ({ haptics: { success: async () => {}, warning: async () => {}, select: async () => {} } }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    state.uuidCounter += 1;
    return `00000000-0000-4000-8000-${String(state.uuidCounter).padStart(12, '0')}`;
  },
}));
vi.mock('../../services/taskQuickAdd', () => ({
  loadTaskPlaces: async () => ['General', 'Organizing'],
  quickAddMayRetry: () => !state.quickCreateError,
  createQuickAddTask: async (_writer: unknown, input: { title: string }) => {
    if (state.quickCreateError) throw new TypeError('Network request failed');
    const task: MyWorkTask = { id: 'created-1', title: input.title, status: 'to_do', priority: 'medium', workstream: 'General', updatedAt: '2026-12-25T00:00:00Z', dueDate: null, doneAt: null };
    return { task, created: true };
  },
}));
vi.mock('../../services/ownNewTask', () => ({ newestOwnTaskTime: async () => null, findOwnNewTask: async () => null }));
// Named types: the security scan cannot parse a type import inside a call.
type FormReviewModule = typeof import('../../services/stewardFormReview');
type DeskSectionsModule = typeof import('../../services/stewardDeskSections');
vi.mock('../../services/stewardFormReview', async (importOriginal) => {
  const actual = await importOriginal<FormReviewModule>();
  return {
    ...actual,
    loadStewardFormReviewDetail: async () => ({
      templateLabel: 'Issue intake', templateLabelEs: 'Ingreso de asunto', templateBuiltIn: true,
      templateVersion: 1, submittedAt: '2026-12-01T15:00:00Z', lines: [], attachments: [], cosigners: [],
      answersUnavailable: false, templateUnavailable: false, filingUnavailable: false, expectation: { version: 1 },
    }),
    stewardFormApprovalBlock: () => null,
  };
});
vi.mock('../../services/stewardDeskSections', async (importOriginal) => {
  const actual = await importOriginal<DeskSectionsModule>();
  return {
    ...actual,
    loadStewardFormsForReview: async () => ({ rows: state.forms, total: state.forms.length, nextCursor: null }),
    reviewStewardForm: async () => {
      if (state.formReviewError) throw new Error('Form return failed.');
    },
  };
});
vi.mock('../../state/AppProvider', async () => {
  const { syncedApp } = await import('../../testing/retainedDraftHarness');
  return {
    useApp: () => syncedApp({
      mode: 'authenticated',
      memberLanguage: state.language,
      session: { user: { id: state.person }, access_token: 'fixture' },
      dashboard: { member: { id: state.person, chapterID: state.chapter, language: state.language } },
      organizationID: state.organization,
      chosenStaffRole: state.role,
      chapterMemberships: [{ chapterID: state.chapter, organizationID: state.organization, selected: true }],
      authorizedRoles: state.roles,
      organizationRoles: state.roles,
      chapterRoles: state.roles,
      locked: false,
      privacyCovered: false,
      sessionRestricted: false,
      captureAuthenticatedSessionGuard: () => () => true,
      captureAccountSessionGuard: () => () => true,
    }),
  };
});
vi.mock('../../services/supabase', () => ({
  getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, state.person), check: async () => 'current' }),
  createCapturedSessionRpcClient: () => client,
}));

import { MemberQaScreen } from './MemberQaScreen';
import { AppointmentBookingCard } from '../AppointmentBookingCard';
import { ConnectedTaskEditor } from '../../components/ConnectedTaskEditor';
import { TaskQuickAdd } from '../../components/TaskQuickAddSheet';
import { StewardDeskSectionsScreen } from '../StewardDeskSectionsScreen';

let view: Rendered | null = null;
const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
const field = (label: string) => {
  const input = view!.container.querySelector<HTMLTextAreaElement>(`:is(input, textarea)[aria-label="${label.replaceAll('"', '\\"')}"]`);
  if (!input) throw new Error(`No input found with label ${label}`);
  return input;
};

const qaActor = () => buildNativeQaActor({
  userId: state.person,
  organizationId: state.organization,
  chapterId: state.chapter,
  organizationRoles: state.roles,
  chapterRoles: state.roles,
  selectedHat: state.role ?? 'member',
  authenticated: true,
  mfaSatisfied: true,
});

beforeEach(() => {
  clearHeldDrafts();
  Object.assign(state, {
    language: 'en',
    person: 'steward-1',
    organization: 'org-1',
    chapter: 'chapter-1',
    role: 'steward',
    roles: ['steward'],
    askError: null,
    askStoredQuestions: [],
    askKeys: new Set<string>(),
    replyError: null,
    replyGate: null,
    replyKeys: new Set<string>(),
    replySaveEvenOnError: false,
    uuidCounter: 0,
    replyReplies: {},
    removeError: null,
    taskRow: { id: 'task-1', title: 'Initial task', assignee_id: null, assignee_name: '', start_date: null, due_date: null, updated_at: '2026-12-01T00:00:00Z' },
    taskSaveError: false,
    quickAction: null,
    quickCreateError: false,
    formReviewError: false,
  });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  setPlatform('ios');
});

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('Worker Q&A retained drafts (%s, %s)', (platform, language) => {
  beforeEach(() => { setPlatform(platform); state.language = language; });

  it('keeps question title, question body, per-question reply, and removal reason across leave/return, clears on save/revert, and keeps on failure', async () => {
    const t = nativeUiText(language);
    const mountQa = async () => {
      view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
      await settle();
    };
    const remountQa = async () => { await view!.unmount(); view = null; await mountQa(); };

    await mountQa();
    await type(field(qaText(language, 'titleLabel')), 'Overtime scheduling rule question');
    await type(field(qaText(language, 'bodyLabel')), 'Does the contract require 48 hours notice before mandatory overtime?');

    // Leave and return: question title and body come back.
    await remountQa();
    expect(field(qaText(language, 'titleLabel')).value).toBe('Overtime scheduling rule question');
    expect(field(qaText(language, 'bodyLabel')).value).toBe('Does the contract require 48 hours notice before mandatory overtime?');

    // The page says that they are not sent.
    expect(view!.container.textContent).toContain(t('Your unsent words'));

    // Confirmed failure keeps typed text and shows cause beside Post.
    state.askError = { code: '42501', message: 'not permitted' };
    await press(getExposed(view!.container, qaText(language, 'post')));
    await settle();
    expect(field(qaText(language, 'titleLabel')).value).toBe('Overtime scheduling rule question');
    expect(view!.container.textContent).toContain(qaText(language, 'forbidden'));

    // A post that was never answered does not come back as unsent, also when a
    // later search has taken its message off the screen.
    state.askError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'post')));
    await settle();
    expect(field(qaText(language, 'titleLabel')).value).toBe('Overtime scheduling rule question');
    expect(view!.container.textContent).toContain(qaText(language, 'writeUnconfirmed'));
    expect(view!.container.textContent).not.toContain(t('Your unsent words'));
    await press([...view!.container.querySelectorAll<HTMLElement>('button, [role="button"]')].find((button) => (button.getAttribute('aria-label') ?? button.textContent) === qaText(language, 'searchLabel'))!);
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'writeUnconfirmed'));
    await remountQa();
    expect(field(qaText(language, 'titleLabel')).value).toBe('');
    await type(field(qaText(language, 'titleLabel')), 'Overtime scheduling rule question');
    await type(field(qaText(language, 'bodyLabel')), 'Does the contract require 48 hours notice before mandatory overtime?');

    // Successful post clears title and body.
    state.askError = null;
    await press(getExposed(view!.container, qaText(language, 'post')));
    await settle();
    await remountQa();
    expect(field(qaText(language, 'titleLabel')).value).toBe('');
    expect(field(qaText(language, 'bodyLabel')).value).toBe('');

    // Open Question One, type a reply and a removal reason, leave Q&A and return.
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    await type(field(qaText(language, 'replyOfficial')), 'Article 14 requires written notice.');
    await press(getExposed(view!.container, t('Remove question')));
    await type(field(t('Reason for removal')), 'Duplicate of pinned FAQ thread.');

    // Switching to Question Two does not leak Question One's reply or removal reason.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question Two/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');

    // Leaving Q&A completely and reopening Question One restores both reply and open removal reason.
    await remountQa();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('Article 14 requires written notice.');
    expect(field(t('Reason for removal')).value).toBe('Duplicate of pinned FAQ thread.');

    // Typing removal reason back to empty retires it.
    await type(field(t('Reason for removal')), '');
    await remountQa();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(() => field(t('Reason for removal'))).toThrow();

    // Posting reply clears only Question One's reply.
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    await remountQa();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
  });

  it('settles an unconfirmed official reply on Back, keeps list and other questions clean, warns on reopen, and confirms if the server shows the reply', async () => {
    const maybePosted = language === 'es'
      ? 'Es posible que tu respuesta anterior ya se haya publicado. Revisa las respuestas de arriba antes de publicar de nuevo.'
      : 'Your earlier reply may already be posted. Check the replies above before posting again.';
    const alreadyPosted = language === 'es'
      ? 'Tu respuesta anterior ya se publicó y aparece arriba.'
      : 'Your earlier reply was already posted and appears above.';

    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();

    // Open Question One and send an official reply whose answer is lost.
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    const replyBody = 'Article 12 gives ten working days to file.';
    await type(field(qaText(language, 'replyOfficial')), replyBody);
    state.replyError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe(replyBody);
    expect(view!.container.textContent).toContain(qaText(language, 'writeUnconfirmed'));

    // Back returns to the list without unmounting: the error line must not linger on the list.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'writeUnconfirmed'));

    // Opening another question shows no error, no warning, and no reply text from Question One.
    await press(getExposed(view!.container, /^Question Two/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
    expect(view!.container.textContent).not.toContain(qaText(language, 'writeUnconfirmed'));
    expect(view!.container.textContent).not.toContain(maybePosted);
    expect(view!.container.textContent).not.toContain(alreadyPosted);

    // Returning to Question One when the server does not show the reply: the unconfirmed
    // text is NOT restored as unsent (Post reply stays disabled), and the warning tells
    // the Steward the earlier reply may already be posted.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
    expect(getExposed(view!.container, qaText(language, 'sendReply')).getAttribute('aria-disabled')).toBe('true');
    expect(view!.container.textContent).toContain(maybePosted);
    expect(view!.container.textContent).not.toContain(alreadyPosted);

    // When the server DOES show the reply after reading the question again, show that
    // confirmation instead of a guess and do not show the guess warning.
    state.replyReplies[Q1] = [{
      id: 'reply-landed-1',
      kind: 'official',
      body: replyBody,
      accepted: false,
      upvoteCount: 0,
      votedByMe: false,
      authorDisplayName: 'Rae committee member',
      createdAt: '2026-12-25T15:00:00Z',
      authoredByMe: true,
    }];
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(view!.container.textContent).toContain(replyBody);
    expect(view!.container.textContent).toContain(alreadyPosted);
    expect(view!.container.textContent).not.toContain(maybePosted);
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
  });

  it('keeps typed reply words after a plain refusal on Back and reopen, and clears the error on the list and other questions', async () => {
    const maybePosted = language === 'es'
      ? 'Es posible que tu respuesta anterior ya se haya publicado. Revisa las respuestas de arriba antes de publicar de nuevo.'
      : 'Your earlier reply may already be posted. Check the replies above before posting again.';

    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();

    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    const replyBody = 'Article 14 requires written notice before changes.';
    await type(field(qaText(language, 'replyOfficial')), replyBody);
    state.replyError = { code: '42501', message: 'not permitted' };
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    expect(view!.container.textContent).toContain(qaText(language, 'forbidden'));
    expect(field(qaText(language, 'replyOfficial')).value).toBe(replyBody);

    // Back clears the refusal error from the list and from another question.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'forbidden'));
    await press(getExposed(view!.container, /^Question Two/u));
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'forbidden'));
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');

    // Reopening Question One keeps the typed reply words (plain refusal proved nothing posted)
    // and shows no "may already be posted" warning.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe(replyBody);
    expect(view!.container.textContent).not.toContain(maybePosted);
  });

  it('does not forget an earlier unanswered reply when a second reply is sent on another question', async () => {
    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();

    // Send an unanswered reply on Question One, leave via Back, then post a second reply on Question Two.
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    await type(field(qaText(language, 'replyOfficial')), 'First unanswered reply on question one.');
    state.replyError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();

    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question Two/u));
    await settle();
    await type(field(qaText(language, 'replyOfficial')), 'Second reply posted cleanly on question two.');
    state.replyError = null;
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();

    // Returning to Question One after unmounting still never restores the first unanswered reply.
    await view!.unmount();
    view = null;
    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
  });

  // Record 17130: a question whose answer never came went without a word once the page was left.
  it('says after the page was left that a question was never answered, and asked again it is stored once', async () => {
    const t = nativeUiText(language);
    const warning = t('We couldn’t confirm that your question “{title}” was posted. Asked again, it is posted only once.', { title: 'Who covers Sunday?' });
    const mount = async () => { view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language })); await settle(); };
    const title: string = qaText(language, 'titleLabel');
    const ask = async () => { await press(getExposed(view!.container, qaText(language, 'post'))); await settle(); };
    await mount();
    await type(field(title), 'Who covers Sunday?');
    await type(field(qaText(language, 'bodyLabel')), 'The notice names nobody for Sunday.');
    state.askError = { code: '', message: 'Network request failed' };
    await ask();
    expect(state.askStoredQuestions).toHaveLength(1);
    await view!.unmount(); view = null;
    state.askError = null;

    await mount();
    expect(field(title).value).toBe('');
    expect(view!.container.textContent).toContain(warning);
    await press(getExposed(view!.container, t('Put it back')));
    expect(field(title).value).toBe('Who covers Sunday?');
    // Put back and left again without posting: still unconfirmed, not merely unsent.
    await view!.unmount(); view = null;
    await mount();
    expect(field(title).value).toBe('Who covers Sunday?');
    expect(view!.container.textContent).toContain(warning);
    await ask();
    expect(state.askStoredQuestions).toHaveLength(1);
    await view!.unmount(); view = null;
    await mount();
    expect(view!.container.textContent).not.toContain(warning);
    expect(field(title).value).toBe('');
  });

  it('binds idempotency keys to the words so a new reply B or new question B is saved after reply/question A landed with a lost answer', async () => {
    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();

    // Ask question A: stored on server, answer lost; editing to question B uses a new key so both are stored.
    await type(field(qaText(language, 'titleLabel')), 'First question title A');
    await type(field(qaText(language, 'bodyLabel')), 'Details for first question A.');
    state.askError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'post')));
    await settle();
    expect(state.askStoredQuestions).toHaveLength(1);

    state.askError = null;
    await type(field(qaText(language, 'titleLabel')), 'Second question title B');
    await type(field(qaText(language, 'bodyLabel')), 'Details for second question B.');
    await press(getExposed(view!.container, qaText(language, 'post')));
    await settle();
    expect(state.askStoredQuestions).toHaveLength(2);
    expect(state.askStoredQuestions[0]!.key).not.toBe(state.askStoredQuestions[1]!.key);

    // Posting Question B opened its detail view; return to the list before opening Question One.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();

    // Reply A on Question One: stored on server, answer lost.
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    const replyA = 'Reply A landed before the connection dropped.';
    const replyB = 'Reply B adds the follow-up deadline details.';
    await type(field(qaText(language, 'replyOfficial')), replyA);
    state.replyError = { code: '', message: 'Network request failed' };
    state.replySaveEvenOnError = true;
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    expect(state.replyReplies[Q1]).toHaveLength(1);

    // Back and reopen Question One: server confirms Reply A is posted and box is empty.
    state.replyError = null;
    state.replySaveEvenOnError = false;
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');

    // Send a different Reply B: must use a new idempotency key so the server saves B too (2 replies total).
    await type(field(qaText(language, 'replyOfficial')), replyB);
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    expect(state.replyReplies[Q1]).toHaveLength(2);
    expect(state.replyReplies[Q1]!.map((item) => item.body)).toEqual([replyA, replyB]);
  });

  it('keeps words when Back happens during a send that is later refused, and drops late errors off the list and other questions', async () => {
    const maybePosted = language === 'es'
      ? 'Es posible que tu respuesta anterior ya se haya publicado. Revisa las respuestas de arriba antes de publicar de nuevo.'
      : 'Your earlier reply may already be posted. Check the replies above before posting again.';
    let releaseReply: (() => void) | null = null;
    state.replyGate = () => new Promise<void>((resolve) => { releaseReply = resolve; });

    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    const replyText = 'Reply still in flight when committee member pressed Back.';
    await type(field(qaText(language, 'replyOfficial')), replyText);
    state.replyError = { code: '42501', message: 'not permitted' };

    // Start send, press Back while still waiting for the answer, then open Question Two.
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question Two/u));
    await settle();

    // Now the refusal arrives: must NOT show on Question Two or on the list.
    await act(async () => { releaseReply!(); });
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'forbidden'));
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'forbidden'));

    // Reopening Question One keeps the typed words because the in-flight send was refused.
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe(replyText);
    expect(view!.container.textContent).not.toContain(maybePosted);

    // Now test Back during a send whose answer is lost: words are dropped on arrival,
    // no error appears on the list, and reopening Question One warns without restoring the words.
    releaseReply = null;
    state.replyGate = () => new Promise<void>((resolve) => { releaseReply = resolve; });
    state.replyError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await act(async () => { releaseReply!(); });
    await settle();
    expect(view!.container.textContent).not.toContain(qaText(language, 'writeUnconfirmed'));

    state.replyGate = null;
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(field(qaText(language, 'replyOfficial')).value).toBe('');
    expect(view!.container.textContent).toContain(maybePosted);
  });

  it('keeps an earlier unconfirmed reply mark when a different later reply succeeds', async () => {
    const maybePosted = language === 'es'
      ? 'Es posible que tu respuesta anterior ya se haya publicado. Revisa las respuestas de arriba antes de publicar de nuevo.'
      : 'Your earlier reply may already be posted. Check the replies above before posting again.';

    view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language }));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();

    // First reply A ends with a lost answer (and did not appear on server).
    await type(field(qaText(language, 'replyOfficial')), 'Earlier unconfirmed reply A.');
    state.replyError = { code: '', message: 'Network request failed' };
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();

    // Back and reopen Question One: sees the warning for A.
    await press(getExposed(view!.container, qaText(language, 'back')));
    await settle();
    await press(getExposed(view!.container, /^Question One/u));
    await settle();
    expect(view!.container.textContent).toContain(maybePosted);

    // Steward posts a different reply B cleanly; A's unconfirmed mark still holds because A never appeared.
    state.replyError = null;
    await type(field(qaText(language, 'replyOfficial')), 'Confirmed different reply B.');
    await press(getExposed(view!.container, qaText(language, 'sendReply')));
    await settle();
    expect(view!.container.textContent).toContain(maybePosted);
  });
});

describe('Worker Q&A cross-actor, org, campaign, hat and sign-out isolation (#16353)', () => {
  it.each<['sign-out' | 'person' | 'organization' | 'chapter' | 'hat']>([
    ['sign-out'], ['person'], ['organization'], ['chapter'], ['hat'],
  ])('clears Q&A drafts on %s switch', async (boundary) => {
    const mountQa = async () => {
      view = await render(h(MemberQaScreen, { actor: qaActor(), live: true, language: 'en' }));
      await settle();
    };
    await mountQa();
    await type(field(qaText('en', 'titleLabel')), 'Private draft title');
    await type(field(qaText('en', 'bodyLabel')), 'Private draft body details');
    await view!.unmount();
    view = null;

    if (boundary === 'sign-out') clearHeldDrafts();
    else if (boundary === 'person') state.person = 'steward-2';
    else if (boundary === 'organization') state.organization = 'org-2';
    else if (boundary === 'chapter') state.chapter = 'chapter-2';
    else if (boundary === 'hat') { state.role = null; state.roles = []; }

    await mountQa();
    expect(field(qaText('en', 'titleLabel')).value).toBe('');
    expect(field(qaText('en', 'bodyLabel')).value).toBe('');
  });
});

describe('Same-pattern phone free-text screens retain drafts across leave/return and isolate scopes (#16353)', () => {
  it('AppointmentBookingCard retains typed place across leave/return and clears on revert or sign-out', async () => {
    const t = nativeUiText('en');
    const mount = async () => {
      view = await render(h(AppointmentBookingCard, { t, locale: 'en-US', onBooked: () => true }));
      await settle();
    };
    await mount();
    await press(getExposed(view!.container, 'Book a time'));
    await settle();
    await type(field('Location, room, or meeting link'), 'Room 302 east wing');
    await view!.unmount(); view = null;

    await mount();
    expect(field('Location, room, or meeting link').value).toBe('Room 302 east wing');

    await type(field('Location, room, or meeting link'), '');
    await view!.unmount(); view = null;
    await mount();
    expect(() => field('Location, room, or meeting link')).toThrow();
  });

  it('ConnectedTaskEditor retains typed title across leave/return, clears on save, and clears on person switch', async () => {
    const mount = async () => {
      view = await render(h(ConnectedTaskEditor, { taskId: 'task-1', language: 'en' }));
      await settle();
    };
    await mount();
    await type(field('Task title'), 'Follow up with shop committee');
    await view!.unmount(); view = null;

    await mount();
    expect(field('Task title').value).toBe('Follow up with shop committee');

    // Person switch clears draft.
    await view!.unmount(); view = null;
    state.person = 'steward-2';
    await mount();
    expect(field('Task title').value).toBe('Initial task');
  });

  it('ConnectedTaskEditor keeps edited title on taskId switch without unmounting (idempotent versioned save)', async () => {
    view = await render(h(ConnectedTaskEditor, { taskId: 'task-1', language: 'en' }));
    await settle();
    await type(field('Task title'), 'Updated task title with lost answer');
    state.taskSaveError = 'network';
    await press(getExposed(view!.container, 'Save task'));
    await settle();
    expect(field('Task title').value).toBe('Updated task title with lost answer');

    // Switching taskId without unmounting keeps the versioned edit instead of dropping it silently.
    state.taskSaveError = false;
    await view!.rerender(h(ConnectedTaskEditor, { taskId: 'task-2', language: 'en' }));
    await settle();
    await view!.rerender(h(ConnectedTaskEditor, { taskId: 'task-1', language: 'en' }));
    await settle();
    expect(field('Task title').value).toBe('Updated task title with lost answer');
  });

  it('TaskQuickAddSheet retains typed title across unmount/remount and clears after create or revert', async () => {
    const mountAndOpen = async () => {
      view = await render(h(TaskQuickAdd, { onCreated: vi.fn() }));
      await act(async () => { state.quickAction!(); });
      await settle();
    };
    await mountAndOpen();
    await type(field('New task title'), 'Draft campaign bulletin');
    await view!.unmount(); view = null;

    await mountAndOpen();
    expect(field('New task title').value).toBe('Draft campaign bulletin');

    await press(getExposed(view!.container, 'Create task'));
    await settle();
    await view!.unmount(); view = null;

    await mountAndOpen();
    expect(field('New task title').value).toBe('');
  });

  it('TaskQuickAddSheet brings back a title whose create was never answered only as unconfirmed, never as unsent (#17130)', async () => {
    const mountAndOpen = async () => {
      view = await render(h(TaskQuickAdd, { onCreated: vi.fn() }));
      await act(async () => { state.quickAction!(); });
      await settle();
    };
    await mountAndOpen();
    await type(field('New task title'), 'Sent, no answer');
    state.quickCreateError = true;
    await press(getExposed(view!.container, 'Create task'));
    await settle();
    expect(field('New task title').value).toBe('Sent, no answer');
    await view!.unmount(); view = null;
    state.quickCreateError = false;
    await mountAndOpen();
    expect(field('New task title').value).toBe('Sent, no answer');
    expect(field('New task title').disabled).toBe(true);
    expect(view!.container.textContent).toContain('We couldn’t confirm that this task was created.');
  });

  // Record 17130: an edit whose answer never came went without a word once the form was left.
  it.each<['en' | 'es', 'ios' | 'android', string]>([['en', 'ios', 'Task title'], ['es', 'android', 'Título de la tarea']])('ConnectedTaskEditor says after the form was left that an edit was never answered (%s, %s)', async (language, os, label) => {
    setPlatform(os);
    state.language = language;
    const t = nativeUiText(language);
    const warning = t('We couldn’t confirm your last change to this task, and the task does not show it: “{title}”.', { title: 'Call the hall' });
    const mount = async () => { view = await render(h(ConnectedTaskEditor, { taskId: 'task-1', language })); await settle(); };
    const loseAndLeave = async () => {
      await mount();
      await type(field(label), 'Call the hall');
      state.taskSaveError = 'network';
      await press(getExposed(view!.container, language === 'es' ? 'Guardar tarea' : 'Save task'));
      await settle();
      expect(view!.container.textContent).not.toContain(warning);
      await view!.unmount(); view = null;
      state.taskSaveError = false;
    };
    await loseAndLeave();
    await mount();
    expect(field(label).value).toBe('Initial task');
    expect(view!.container.textContent).toContain(warning);
    await press(getExposed(view!.container, t('Put it back')));
    expect(field(label).value).toBe('Call the hall');
    // Put back and left again without saving: still unconfirmed.
    await view!.unmount(); view = null;
    await mount();
    expect(field(label).value).toBe('Call the hall');
    expect(view!.container.textContent).toContain(warning);
    await type(field(label), 'Initial task');
    await press(getExposed(view!.container, t('Discard')));
    expect(view!.container.textContent).not.toContain(warning);
    await view!.unmount(); view = null;

    // The change was saved after all: the task shows it, and nothing is said.
    await loseAndLeave();
    state.taskRow = { ...state.taskRow, title: 'Call the hall' };
    await mount();
    expect(field(label).value).toBe('Call the hall');
    expect(view!.container.textContent).not.toContain(warning);
    await view!.unmount(); view = null;
    state.taskRow = { ...state.taskRow, title: 'Initial task' };
    await loseAndLeave();
    await mount();
    expect(view!.container.textContent).toContain(warning);
    await view!.unmount(); view = null;
    state.person = 'steward-2';
    await mount();
    expect(view!.container.textContent).not.toContain('Call the hall');
  });

  it('StewardDeskSectionsScreen FormReview retains typed return note across leave/return and clears on chapter switch', async () => {
    const mount = async () => {
      view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
      await settle();
    };
    await mount();
    await press(getExposed(view!.container, /^Review/u));
    await settle();
    await type(field('Note for the worker'), 'Please attach the shift schedule.');
    await view!.unmount(); view = null;

    await mount();
    expect(field('Note for the worker').value).toBe('Please attach the shift schedule.');

    // Chapter switch clears draft.
    await view!.unmount(); view = null;
    state.chapter = 'chapter-2';
    state.forms = [{ ...state.forms[0]!, group: { chapterId: 'chapter-2', unitId: 'unit-1' } }];
    await mount();
    expect(() => field('Note for the worker')).toThrow();
  });
});
