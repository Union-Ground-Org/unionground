// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { WeeklyCheckInSheet, type WeeklyCheckInProps, type OwnCheckIn } from './WeeklyCheckInSheet';

const app = vi.hoisted(() => ({ memberLanguage: 'en' as 'en' | 'es' }));
const spoken = vi.hoisted(() => ({ messages: [] as string[] }));
vi.mock('../lib/announce', async (importOriginal) => ({
  ...(await importOriginal() as object),
  useAccessibilityAnnouncementQueue: () => (message: string) => { spoken.messages.push(message); return () => undefined; },
  queueAccessibilityAnnouncement: (message: string) => { spoken.messages.push(message); return () => undefined; },
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    AccessibilityInfo: { ...rn.AccessibilityInfo, sendAccessibilityEvent: vi.fn() },
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 3, fontScale: 3 }),
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));

const scope = { scopeID: 'person-org-chapter', periodID: 'week' };
const access = {
  ...scope, eligible: true, enabled: true, active: true, hat: 'member', fullSession: true,
  sharedDemo: false, currentChapter: 'one', memberChapter: 'one', minimum: 25,
};
const empty: OwnCheckIn = { ...scope, kind: 'empty', revision: scope.periodID };
const saved: OwnCheckIn = { ...scope, kind: 'answered', revision: 'a', workload: 'same', safety: 'yes' };
const withdrawn: OwnCheckIn = { ...scope, kind: 'withdrawn', revision: 'b' };
const receipt = (expected: string, revision: string) => ({ ...scope, kind: 'confirmed' as const, expected, revision });

function setup() {
  return {
    open: true, access, own: empty, onClose: vi.fn(), openHelp: vi.fn(),
    commit: vi.fn<WeeklyCheckInProps['commit']>(), reconcile: vi.fn<WeeklyCheckInProps['reconcile']>(),
  };
}

let view: Rendered;
const control = (name: string) => getExposed(view.container, name);
const names = () => exposedNames(view.container);
async function tap(...labels: string[]) {
  for (const label of labels) await press(control(label));
}
afterEach(async () => {
  await view?.unmount();
  vi.useRealTimers();
  setPlatform('ios');
  app.memberLanguage = 'en';
});

const en = {
  title: 'Weekly check-in', review: 'Review', load: 'Heavier', other: 'Lighter', skip: 'Skip',
  warning: 'This does not alert anyone', help: 'Get help separately in Be heard', change: 'Change answers',
  send: 'Send', edit: 'Edit', withdraw: 'Withdraw', confirm: 'Confirm withdrawal', again: 'Answer again',
  check: 'Check response', cancel: 'Cancel', retry: 'Try again',
};
const es = {
  title: 'Registrar semana', review: 'Revisar', load: 'Mayor', other: 'Menor', skip: 'Omitir',
  warning: 'Esto no avisa a nadie', help: 'Pide ayuda por separado en Hazte oír', change: 'Cambiar respuestas',
  send: 'Enviar', edit: 'Editar', withdraw: 'Retirar', confirm: 'Confirmar retiro', again: 'Volver a responder',
  check: 'Consultar respuesta', cancel: 'Cancelar', retry: 'Intentar de nuevo',
};

describe.each(['ios', 'android'] as const)('weekly Check in on %s', os => {
  it.each(['en', 'es'] as const)('reviews, edits, withdraws and intentionally starts blank in %s', async language => {
    setPlatform(os);
    app.memberLanguage = language;
    const t = language === 'en' ? en : es;
    const props = setup();
    props.commit.mockResolvedValueOnce(receipt('week', 'a')).mockResolvedValueOnce(receipt('a', 'b'))
      .mockResolvedValueOnce(receipt('b', 'c')).mockResolvedValueOnce(receipt('c', 'd'));
    view = await render(h(WeeklyCheckInSheet, props));
    const state = os === 'ios' ? 'aria-selected' : 'aria-checked';
    function blank() {
      expect(view.container.querySelectorAll('[role="radiogroup"]')).toHaveLength(2);
      expect(view.container.querySelectorAll('[role="radio"][' + state + '="false"]')).toHaveLength(6);
      expect(control(t.review).getAttribute('aria-disabled')).toBe('true');
      expect(names()).not.toContain(t.send);
    }
    expect(view.container.querySelector('[role="heading"]')?.textContent).toBe(t.title);
    expect(view.container.querySelector('input, textarea')).toBeNull();
    blank();
    await tap(t.load);
    expect(control(t.load).getAttribute(state)).toBe('true');
    expect(control(t.review).getAttribute('aria-disabled')).toBe('true');
    await tap('No', t.review);
    expect(view.container.textContent).toContain('? No');
    expect(view.container.textContent).toContain(t.warning);
    expect(props.openHelp).not.toHaveBeenCalled();
    await tap(t.help);
    expect(props.openHelp).toHaveBeenCalledExactlyOnceWith('/feature/voice');
    expect(props.commit).not.toHaveBeenCalled();
    await tap(t.change, t.skip);
    expect(names()).not.toContain(t.send);
    await tap(t.review);
    expect(view.container.textContent).toContain('? ' + t.skip);
    await tap(t.send, t.edit, t.other, 'No', t.review, t.send, t.withdraw, t.cancel);
    expect(props.commit).toHaveBeenCalledTimes(2);
    await tap(t.withdraw, t.confirm);
    expect(names()).not.toContain(t.edit);
    expect(view.container.textContent).not.toContain('? No');
    await tap(t.again);
    blank();
    await tap(t.other, t.skip, t.review, t.send);
    expect(props.commit.mock.calls).toEqual([
      [{ ...scope, operation: 'send', expected: 'week', workload: 'heavier', safety: 'skip' }],
      [{ ...scope, operation: 'edit', expected: 'a', workload: 'lighter', safety: 'no' }],
      [{ ...scope, operation: 'withdraw', expected: 'b' }],
      [{ ...scope, operation: 'resend', expected: 'c', workload: 'lighter', safety: 'skip' }],
    ]);
  });

  it.each(['en', 'es'] as const)('locks a lost outcome until an authoritative read in %s', async language => {
    setPlatform(os);
    app.memberLanguage = language;
    const t = language === 'en' ? en : es;
    const props = setup();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof props.commit>>>();
    props.commit.mockReturnValueOnce(pending.promise);
    props.reconcile.mockRejectedValueOnce(new Error('private detail')).mockResolvedValueOnce(saved);
    view = await render(h(WeeklyCheckInSheet, props));
    await tap(t.load, 'No', t.review);
    const send = control(t.send);
    await act(async () => { send.click(); send.click(); });
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(names()).not.toContain(t.change);
    await act(async () => pending.reject(new Error('private detail')));
    expect(names()).not.toContain(t.send);
    await tap(t.check);
    expect(names()).not.toContain(t.send);
    expect(view.container.textContent).not.toContain('private detail');
    await tap(t.retry);
    expect(props.reconcile).toHaveBeenLastCalledWith(scope);
    expect(names()).toContain(t.edit);
    expect(names()).not.toContain(t.send);
    expect(props.commit).toHaveBeenCalledTimes(1);
  });
});

it.each([
  { eligible: false }, { enabled: false }, { active: false }, { hat: 'admin' }, { sharedDemo: true },
  { currentChapter: 'other' }, { scopeID: '' }, { periodID: '' }, { fullSession: false },
])('discards the draft when eligibility changes: %o', async change => {
  const props = setup();
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Same', 'Yes', 'Review');
  await view.rerender(h(WeeklyCheckInSheet, { ...props, access: { ...access, ...change } }));
  expect(view.container.childElementCount).toBe(0);
  await view.rerender(h(WeeklyCheckInSheet, props));
  expect(control('Review').getAttribute('aria-disabled')).toBe('true');
  expect(props.commit).not.toHaveBeenCalled();
});

it.each([{ scopeID: 'other-person' }, { scopeID: 'other-org' }, { periodID: 'next-week' }])(
  'refuses mismatched data and ignores late completions across scope changes: %o', async next => {
    const props = setup();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof props.commit>>>();
    props.commit.mockReturnValueOnce(pending.promise);
    view = await render(h(WeeklyCheckInSheet, props));
    await tap('Same', 'Yes', 'Review', 'Send');
    const updated = { ...access, ...next };
    await view.rerender(h(WeeklyCheckInSheet, { ...props, access: updated, own: saved }));
    expect(view.container.childElementCount).toBe(0);
    await view.rerender(h(WeeklyCheckInSheet, { ...props, access: updated,
      own: { ...empty, ...next, revision: updated.periodID } }));
    await act(async () => pending.resolve(receipt('week', 'a')));
    expect(names()).not.toContain('Edit');
    expect(control('Review').getAttribute('aria-disabled')).toBe('true');
  },
);

it('does not attach an edited draft to a newer revision, even on a stale read', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('stale');
  props.reconcile.mockResolvedValueOnce(saved).mockResolvedValueOnce(withdrawn);
  view = await render(h(WeeklyCheckInSheet, { ...props, own: saved }));
  await tap('Edit', 'Heavier', 'No', 'Review', 'Send', 'Check response');
  expect(names()).not.toContain('Send');
  expect(names()).not.toContain('Edit');
  await tap('Try again', 'Answer again');
  expect(control('Review').getAttribute('aria-disabled')).toBe('true');
  expect(props.commit).toHaveBeenCalledTimes(1);
});

it.each([receipt('a', 'a'), receipt('other', 'b'), { ...receipt('a', 'b'), scopeID: 'foreign' }, 'uncertain'] as const)(
  'requires reconciliation for an unproven withdrawal: %o', async result => {
    const props = setup();
    props.commit.mockResolvedValueOnce(result);
    props.reconcile.mockResolvedValueOnce({ ...saved, scopeID: 'other' }).mockResolvedValueOnce(withdrawn);
    view = await render(h(WeeklyCheckInSheet, { ...props, own: saved }));
    await tap('Withdraw', 'Confirm withdrawal');
    expect(names()).not.toContain('Answer again');
    await tap('Check response');
    expect(names()).not.toContain('Edit');
    await tap('Try again');
    expect(names()).toContain('Answer again');
    expect(props.commit).toHaveBeenCalledTimes(1);
  },
);

it('clears answers and offers no write after a refusal', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('unavailable');
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Lighter', 'No', 'Review', 'Send');
  expect(view.container.textContent).toContain('unavailable');
  expect(view.container.textContent).not.toContain('Lighter');
  expect(names()).not.toContain('Send');
  await tap('Close');
  expect(props.onClose).toHaveBeenCalledOnce();
});

// Record 15119 (from #15068): with no read deadline on the send, a send still
// in flight when the sheet closes is dropped with its body; its late receipt
// changes nothing after reopening the same week, which starts fresh.
it('ignores a late send after Close and reopening the same week', async () => {
  const props = setup();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof props.commit>>>();
  props.commit.mockReturnValueOnce(pending.promise);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Heavier', 'No', 'Review', 'Send', 'Close');
  await view.rerender(h(WeeklyCheckInSheet, { ...props, open: false }));
  expect(view.container.childElementCount).toBe(0);
  await view.rerender(h(WeeklyCheckInSheet, props));
  await act(async () => pending.resolve(receipt('week', 'a')));
  expect(names()).not.toContain('Edit');
  expect(view.container.textContent).not.toContain('We couldn’t confirm your answers were saved.');
  expect(props.commit).toHaveBeenCalledTimes(1);
});

it('drops the body on close and ignores a late read even after reopening the same week', async () => {
  const props = setup();
  const pending = Promise.withResolvers<OwnCheckIn>();
  props.commit.mockResolvedValueOnce('uncertain');
  props.reconcile.mockReturnValueOnce(pending.promise);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Heavier', 'No', 'Review', 'Send', 'Check response', 'Close');
  await view.rerender(h(WeeklyCheckInSheet, { ...props, open: false }));
  expect(view.container.childElementCount).toBe(0);
  await view.rerender(h(WeeklyCheckInSheet, props));
  await act(async () => pending.resolve(saved));
  expect(names()).not.toContain('Edit');
  expect(control('Review').getAttribute('aria-disabled')).toBe('true');
});

// Record 15068: a send waits for its answer with no read deadline, as on the
// website. A send slower than the deadline is sent once and shows the saved
// response; it never drops to Check response, so nothing is sent again.
it('waits past the read deadline for a slow send and shows the saved response, sent once', async () => {
  vi.useFakeTimers();
  const props = setup();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof props.commit>>>();
  props.commit.mockReturnValueOnce(pending.promise);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Same', 'Skip', 'Review', 'Send');
  await act(async () => vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000));
  expect(names()).not.toContain('Check response');
  await act(async () => pending.resolve(receipt('week', 'a')));
  expect(names()).toContain('Edit');
  expect(names()).not.toContain('Check response');
  expect(names()).not.toContain('Send again');
  expect(view.container.textContent).not.toContain('We couldn’t confirm your answers were saved.');
  expect(props.commit).toHaveBeenCalledTimes(1);
  expect(props.reconcile).not.toHaveBeenCalled();
});

// #14891 (#14625): an unconfirmed send whose read shows the
// response unchanged keeps the person's answers; a changed one drops them.
it.each([['en', en, 'Send again', 'We couldn’t confirm your answers were saved.'], ['es', es, 'Enviar de nuevo', 'No pudimos confirmar que tus respuestas se guardaron.']] as const)(
  'keeps the chosen answers after an unconfirmed send that changed nothing, and sends them again once (%s)', async (language, t, again, notice) => {
    app.memberLanguage = language;
    const props = setup();
    props.commit.mockResolvedValueOnce('uncertain').mockResolvedValueOnce(receipt('week', 'a'));
    props.reconcile.mockResolvedValueOnce(empty);
    view = await render(h(WeeklyCheckInSheet, props));
    await tap(t.load, 'No', t.review, t.send, t.check);
    expect(view.container.textContent).toContain(notice);
    expect(view.container.textContent).toContain(t.load);
    await tap(again);
    expect(props.commit.mock.calls).toEqual([
      [{ ...scope, operation: 'send', expected: 'week', workload: 'heavier', safety: 'no' }],
      [{ ...scope, operation: 'send', expected: 'week', workload: 'heavier', safety: 'no' }],
    ]);
    expect(names()).toContain(t.edit);
  },
);

it('keeps an unconfirmed edit for review when the saved response is unchanged', async () => {
  const props = setup();
  props.commit.mockRejectedValueOnce(new Error('network'));
  props.reconcile.mockResolvedValueOnce(saved);
  view = await render(h(WeeklyCheckInSheet, { ...props, own: saved }));
  await tap('Edit', 'Lighter', 'No', 'Review', 'Send', 'Check response');
  expect(view.container.textContent).toContain('Workload: Lighter');
  await tap('Change answers');
  expect(control('Lighter').getAttribute('aria-selected')).toBe('true');
  expect(control('No').getAttribute('aria-selected')).toBe('true');
  expect(props.commit).toHaveBeenCalledTimes(1);
});

it('drops the attempted answers when the read shows the response changed', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('uncertain');
  props.reconcile.mockResolvedValueOnce(saved);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Lighter', 'No', 'Review', 'Send', 'Check response');
  expect(view.container.textContent).not.toContain('We couldn’t confirm your answers were saved');
  expect(view.container.textContent).toContain('Workload: Same');
  expect(names()).toContain('Edit');
  expect(names()).not.toContain('Send again');
});

it('retires review when the supplied revision changes or a different campaign takes over', async () => {
  const props = setup();
  view = await render(h(WeeklyCheckInSheet, { ...props, own: saved }));
  await tap('Edit', 'Heavier', 'No', 'Review');
  await view.rerender(h(WeeklyCheckInSheet, { ...props, own: withdrawn }));
  expect(names()).not.toContain('Send');
  await tap('Answer again', 'Same', 'Skip', 'Review');
  const moved = { ...access, currentChapter: 'two', memberChapter: 'two', scopeID: 'second' };
  await view.rerender(h(WeeklyCheckInSheet, { ...props, access: moved, own: { ...empty, scopeID: moved.scopeID } }));
  expect(control('Review').getAttribute('aria-disabled')).toBe('true');
  expect(props.commit).not.toHaveBeenCalled();
});

// #14965 (#14963): an unconfirmed resend from a
// withdrawn response comes back as a resend against the withdrawn revision.
it('keeps an unconfirmed resend for review and sends it again as a resend of the withdrawn revision', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('uncertain').mockResolvedValueOnce(receipt('b', 'c'));
  props.reconcile.mockResolvedValueOnce(withdrawn);
  view = await render(h(WeeklyCheckInSheet, { ...props, own: withdrawn }));
  await tap('Answer again', 'Same', 'Yes', 'Review', 'Send', 'Check response');
  expect(view.container.textContent).toContain('We couldn’t confirm your answers were saved.');
  await tap('Send again');
  expect(props.commit.mock.calls).toEqual([
    [{ ...scope, operation: 'resend', expected: 'b', workload: 'same', safety: 'yes' }],
    [{ ...scope, operation: 'resend', expected: 'b', workload: 'same', safety: 'yes' }],
  ]);
  expect(names()).toContain('Edit');
});

// #14965: a read that fails first keeps the attempt through Try again.
it('keeps the attempted answers through a failed read and Try again', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('uncertain');
  props.reconcile.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(empty);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Heavier', 'Skip', 'Review', 'Send', 'Check response');
  expect(names()).not.toContain('Send again');
  await tap('Try again');
  expect(view.container.textContent).toContain('We couldn’t confirm your answers were saved.');
  expect(view.container.textContent).toContain('Workload: Heavier');
  expect(names()).toContain('Send again');
  expect(props.commit).toHaveBeenCalledTimes(1);
});

// #14965: the first send landed after the read, so Send again is refused as
// stale and the sheet shows the saved response, never a second one.
it('shows the saved response when Send again finds the first send already landed', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('uncertain').mockResolvedValueOnce('stale');
  props.reconcile.mockResolvedValueOnce(empty).mockResolvedValueOnce(saved);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Same', 'Yes', 'Review', 'Send', 'Check response', 'Send again');
  expect(view.container.textContent).toContain('Your response changed. Check it before making another change.');
  await tap('Check response');
  expect(names()).toContain('Edit');
  expect(names()).not.toContain('Send again');
  expect(props.commit).toHaveBeenCalledTimes(2);
});

// #14965 (#14977): the kept-answers Review page speaks
// its notice once and does not add the page name.
it('announces the kept-answers notice once, without adding Review', async () => {
  const props = setup();
  props.commit.mockResolvedValueOnce('uncertain');
  props.reconcile.mockResolvedValueOnce(empty);
  view = await render(h(WeeklyCheckInSheet, props));
  await tap('Same', 'Yes', 'Review', 'Send');
  spoken.messages = [];
  await tap('Check response');
  expect(spoken.messages.filter((message) => message.startsWith('We couldn’t confirm your answers were saved.'))).toHaveLength(1);
  expect(spoken.messages).not.toContain('Review');
});
