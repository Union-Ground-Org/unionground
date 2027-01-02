// @vitest-environment jsdom
// #9460 M2-16: each phone Questions field says what it needs, under it and as its hint.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { buildNativeQaActor, QA_MIN_BODY_LENGTH as BODY, QA_MIN_TITLE_LENGTH as TITLE, qaText } from '../../lib/mi1QaShared';
import { PinnedHeaderScreen } from '../../components/PinnedHeader';

const question = { id: '11111111-1111-4111-8111-111111111111', title: 'Overtime pay', body: 'A body', status: 'open', authoredByMe: true, replies: [] };
let detailRead: Promise<void> | null = null;
let postAnswer: Promise<void> | null = null;
const client = { rpc: async (name: string) => {
  if (name.startsWith('get')) await detailRead;
  if (name.startsWith('ask')) await postAnswer;
  return { data: name.startsWith('get') ? question : [question], error: null };
} };
const app = () => ({ mode: 'authenticated', session: { user: { id: 'p' }, access_token: 'fixture' }, organizationID: 'o' });
const nav = vi.hoisted(() => ({ back: vi.fn(), setOptions: vi.fn(), backHandlers: new Set<() => boolean>() }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: nav.back }),
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: nav.setOptions }),
}));
vi.mock('react-native', async () => ({ ...await import('../../testing/reactNativeStandIn'), BackHandler: {
  addEventListener: (_event: string, handler: () => boolean) => {
    nav.backHandlers.add(handler);
    return { remove: () => nav.backHandlers.delete(handler) };
  },
} }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
const say = vi.hoisted(() => vi.fn((_: string) => () => {}));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => say }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ ...app(), memberLanguage: lang }) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, 'p'), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => question.id }));
import { MemberQaScreen } from './MemberQaScreen';

const need = (min: number, short: number) => `At least ${min} characters: ${short} more needed.`;
const titleCapNote = 'Up to 200 characters. Pasted text beyond the limit is cut.';
const bodyCapNote = 'Up to 10000 characters. Pasted text beyond the limit is cut.';
let view: Rendered;
let lang: 'en' | 'es' = 'en';
async function open(language: 'en' | 'es' = 'en', withHeader = false) {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({ userId: 'p', organizationId: 'o', chapterId: 'c', authenticated: true, mfaSatisfied: true });
  const body = h(MemberQaScreen, { actor, live: true, language });
  view = await render(withHeader ? h(PinnedHeaderScreen, { screenName: qaText(language, 'title'), language }, body) : body);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const field = (label: string) => view.container.querySelector<HTMLElement>(`:is(input, textarea)[aria-label="${qaText(lang, label)}"]`)!;
const hint = (label: string) => field(label).getAttribute('aria-description');
const text = () => view.container.textContent;
const muted = (label: string) => getExposed(view.container, qaText('en', label)).getAttribute('aria-disabled') === 'true';
afterEach(async () => {
  await view.unmount(); detailRead = null; nav.back.mockClear(); nav.setOptions.mockClear();
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe.each(['ios', 'android'] as const)('phone Questions say what each field needs (%s)', platform => {
  it('names both minimums, counts down, and opens Post once both are met', async () => {
    setPlatform(platform); say.mockClear(); await open();
    expect(text()).toContain(`At least ${TITLE} characters.`); // empty: the plain rule, no count
    expect(text()).not.toContain('more needed');
    expect(hint('bodyLabel')).toBe(`At least ${BODY} characters. ${bodyCapNote}`);
    await type(field('titleLabel'), 'Leave?'); await type(field('bodyLabel'), 'Is it owed?');
    expect(hint('titleLabel')).toBe(`${need(TITLE, TITLE - 6)} ${titleCapNote} Your unsent words`);
    expect(text()).toContain(need(BODY, BODY - 11));
    expect(muted('post')).toBe(true);
    await type(field('titleLabel'), 'Leave on a holiday?'); await type(field('bodyLabel'), 'Is a holiday paid?');
    expect(text()).not.toContain('more needed');
    expect(hint('titleLabel')).toBe(`${titleCapNote} Your unsent words`);
    expect(hint('bodyLabel')).toBe(`${bodyCapNote} Your unsent words`);
    expect(muted('post')).toBe(false);
    await type(field('titleLabel'), 'Leave on a paid holiday?');
    // Each field's minimum is announced once, when reached; not per keystroke.
    expect(say.mock.calls.filter(([m]) => m === 'Long enough.')).toHaveLength(2);
  });

  // #12809: both fields put their limit line between the label and the field.
  it('reads label, limit, then field for both fields', async () => {
    setPlatform(platform); await open();
    const fields: Array<['titleLabel' | 'bodyLabel', string]> = [['titleLabel', titleCapNote], ['bodyLabel', bodyCapNote]];
    for (const [label, cap] of fields) {
      const before = field(label).previousElementSibling;
      expect(before?.textContent).toBe(cap);
      expect(before?.previousElementSibling?.textContent).toBe(qaText('en', label));
    }
  });

  // Ledger 711: the table counts characters, so an emoji is one, not two.
  it('counts an emoji as one character, as the database does', async () => {
    setPlatform(platform); await open();
    await type(field('bodyLabel'), 'Is a holiday paid?');
    await type(field('titleLabel'), '\u{1F3D6}'.repeat(TITLE - 1));
    expect(hint('titleLabel')).toBe(`${need(TITLE, 1)} ${titleCapNote} Your unsent words`);
    expect(muted('post')).toBe(true);
    await type(field('titleLabel'), '\u{1F3D6}'.repeat(TITLE));
    expect(hint('titleLabel')).toBe(`${titleCapNote} Your unsent words`);
    expect(muted('post')).toBe(false);
  });

  it('says the rule and the minimum reached in Spanish', async () => {
    setPlatform(platform); say.mockClear(); await open('es');
    expect(text()).toContain(`Al menos ${TITLE} caracteres.`);
    await type(field('titleLabel'), 'Leave?');
    expect(text()).toContain(`Al menos ${TITLE} caracteres: faltan ${TITLE - 6}.`);
    await type(field('titleLabel'), 'Leave on a holiday?');
    expect(say).toHaveBeenCalledWith('Longitud suficiente.');
  });

  // #15631: the fields clear once a question is posted, so they hold until then.
  it('takes no typing while a question is being posted', async () => {
    setPlatform(platform); await open();
    await type(field('titleLabel'), 'Leave on a holiday?'); await type(field('bodyLabel'), 'Is a holiday paid?');
    let answer!: () => void;
    postAnswer = new Promise((resolve) => { answer = resolve; });
    const held = () => ['titleLabel', 'bodyLabel'].map((label) => (field(label) as HTMLInputElement).disabled);
    expect(held()).toEqual([false, false]);
    await press(getExposed(view.container, qaText('en', 'post')));
    expect(held()).toEqual([true, true]);
    await act(async () => { answer(); await new Promise(resolve => setTimeout(resolve, 0)); });
    postAnswer = null;
    expect(held()).toEqual([false, false]);
    expect((field('bodyLabel') as HTMLInputElement).value).toBe('');
  });

  it('counts a follow-up to QA_MIN_BODY_LENGTH', async () => {
    setPlatform(platform); say.mockClear(); await open();
    await press(getExposed(view.container, question.title)); await act(async () => {});
    await type(field('replyFollowUp'), 'Any update?');
    expect(hint('replyFollowUp')).toBe(`${need(BODY, BODY - 11)} ${bodyCapNote} Your unsent words`);
    expect(muted('sendReply')).toBe(true);
    await type(field('replyFollowUp'), 'Thanks, done');
    expect(hint('replyFollowUp')).toBe(`${bodyCapNote} Your unsent words`);
    expect(muted('sendReply')).toBe(false);
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('Long enough.');
  });
});

it.each<['ios' | 'android', 'en' | 'es', string, string, string]>([
  ['ios', 'en', titleCapNote, '160 of 200 characters', 'Limit reached: 200 characters.'],
  ['android', 'es', 'Hasta 200 caracteres. Si pegas más, se recorta lo que sobra.',
    '160 de 200 caracteres', 'Llegó al límite de 200 caracteres.'],
])('explains the question title cap before typing on %s (%s)', async (platform, language, cap, near, reached) => {
  setPlatform(platform);
  await open(language);
  const title = field('titleLabel');
  expect(text()).toContain(cap);
  expect(hint('titleLabel')).toContain(cap);
  expect(title.getAttribute('maxlength')).toBe('200');
  expect(text()).not.toContain(near);

  await type(title, 'a'.repeat(160));
  expect(text()).toContain(near);
  expect(hint('titleLabel')).toBe(`${cap} ${language === 'es' ? 'Tus palabras sin enviar' : 'Your unsent words'}`);
  await type(title, 'a'.repeat(200));
  expect(getExposed(view.container, reached).getAttribute('role')).toBe('alert');
});

it.each([
  ['ios', 'en', bodyCapNote, '8000 of 10000 characters', 'Limit reached: 10000 characters.'],
  ['android', 'es', 'Hasta 10000 caracteres. Si pegas más, se recorta lo que sobra.',
    '8000 de 10000 caracteres', 'Llegó al límite de 10000 caracteres.'],
] as const)('explains the question body cap before typing on %s (%s)', async (platform, language, cap, near, reached) => {
  setPlatform(platform);
  await open(language);
  const body = field('bodyLabel');
  expect(text()).toContain(cap);
  expect(hint('bodyLabel')).toContain(cap);
  expect(body.getAttribute('maxlength')).toBe('10000');
  expect(text()).not.toContain(near);

  await type(body, 'a'.repeat(8000));
  expect(text()).toContain(near);
  expect(hint('bodyLabel')).toBe(`${cap} ${language === 'es' ? 'Tus palabras sin enviar' : 'Your unsent words'}`);

  await type(body, 'a'.repeat(10000));
  expect(getExposed(view.container, reached).getAttribute('role')).toBe('alert');
  expect(text()).toContain(cap);
});

it.each<['ios' | 'android', 'en' | 'es', string, string, string]>([
  ['ios', 'en', bodyCapNote, '8000 of 10000 characters', 'Limit reached: 10000 characters.'],
  ['android', 'es', 'Hasta 10000 caracteres. Si pegas más, se recorta lo que sobra.',
    '8000 de 10000 caracteres', 'Llegó al límite de 10000 caracteres.'],
])('explains the reply cap before typing on %s (%s)', async (platform, language, cap, near, reached) => {
  setPlatform(platform);
  await open(language);
  await press(getExposed(view.container, question.title));
  await act(async () => {});
  const reply = field('replyFollowUp');
  expect(text()).toContain(cap);
  expect(hint('replyFollowUp')).toContain(cap);
  expect(reply.getAttribute('maxlength')).toBe('10000');
  expect(text()).not.toContain(near);
  await type(reply, 'a'.repeat(8000));
  expect(text()).toContain(near);
  await type(reply, 'a'.repeat(10000));
  expect(getExposed(view.container, reached).getAttribute('role')).toBe('alert');
});

describe('Back from a native worker question', () => {
  const platforms: Array<Parameters<typeof setPlatform>[0]> = ['ios', 'android'];

  it.each(platforms)('uses the header to return to the list before leaving the feature on %s', async (platform) => {
    setPlatform(platform);
    await open('en', true);
    await press(getExposed(view.container, question.title));
    expect(getExposed(view.container, qaText('en', 'back'))).toBeTruthy();
    if (platform === 'ios') expect(nav.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    await press(getExposed(view.container, 'Back'));

    expect(nav.back).not.toHaveBeenCalled();
    expect(getExposed(view.container, question.title).getAttribute('role')).toBe('button');
    if (platform === 'ios') expect(nav.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    await press(getExposed(view.container, 'Back'));
    expect(nav.back).toHaveBeenCalledOnce();
  });

  it('uses Android system Back to dismiss the detail without leaving the feature', async () => {
    setPlatform('android');
    await open('en', true);
    await press(getExposed(view.container, question.title));

    await act(async () => expect([...nav.backHandlers].some((handler) => handler())).toBe(true));

    expect(getExposed(view.container, question.title).getAttribute('role')).toBe('button');
    expect(nav.backHandlers.size).toBe(0);
  });

  it('keeps the list visible when a detail read completes after All questions', async () => {
    setPlatform('ios');
    await open();
    let finishRead = () => {};
    detailRead = new Promise<void>((resolve) => { finishRead = resolve; });
    await press(getExposed(view.container, question.title));
    await press(getExposed(view.container, qaText('en', 'back')));

    await act(async () => finishRead());

    expect(getExposed(view.container, question.title).getAttribute('role')).toBe('button');
  });
});
