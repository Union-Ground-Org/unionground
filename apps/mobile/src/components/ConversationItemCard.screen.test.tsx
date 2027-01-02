// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// #13643: a task made from a message shows in the
// conversation as a small card: the kind word, the title, a due pill and one
// button. A screen reader reads the kind, title and due date, then the button.
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
// Tooling ledger 1469 (b): the card's real shared Button is drawn, not a stand-in;
// only its icon font is left out.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));

import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { ConversationItemCard } from './ConversationItemCard';
import { nativeUiText } from '../lib/nativeUiCopy';
import type { StatusTone } from '../theme/statusRamp';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the conversation task card on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('reads the kind, title and due date, and opens the task (%s)', async (language) => {
    setPlatform(platform);
    const t = nativeUiText(language);
    const onOpen = vi.fn();
    const due = t('Due {when}', { when: 'Fri' });
    view = await render(h(ConversationItemCard, { kindLabel: t('Task'), title: 'Bring the schedule Friday', dueLabel: due, openLabel: t('Open task'), onOpen }));
    // Spanish on screen has its own words for the kind and the button.
    if (language === 'es') expect([t('Task'), t('Open task')]).toEqual(['Tarea', 'Abrir tarea']);
    getExposed(view.container, `${t('Task')}, Bring the schedule Friday, ${due}`);
    expect(view.container.textContent).toContain(due);
    await press(getExposed(view.container, `${t('Open task')}: Bring the schedule Friday`));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('leaves out the pill when the task has no due date', async () => {
    setPlatform(platform);
    view = await render(h(ConversationItemCard, { kindLabel: 'Task', title: 'Send the sign-in sheet', dueLabel: null, openLabel: 'Open task', onOpen: () => {} }));
    getExposed(view.container, 'Task, Send the sign-in sheet');
    expect(view.container.textContent).not.toContain('Due');
  });

  // #13649: a finished or late task keeps the same card, its pill saying Done
  // or Past due in place of the due date.
  it.each<'en' | 'es'>(['en', 'es'])('keeps the card for a done or past-due task, with the state in the pill (%s)', async (language) => {
    setPlatform(platform);
    const t = nativeUiText(language);
    const finished: readonly (readonly ['Done' | 'Past due', StatusTone])[] = [['Done', 'ok'], ['Past due', 'danger']];
    for (const [word, tone] of finished) {
      const onOpen = vi.fn();
      const state = { label: t(word), tone };
      view = await render(h(ConversationItemCard, { kindLabel: t('Task'), title: 'Send the sign-in sheet', dueLabel: null, state, openLabel: t('Open task'), onOpen }));
      if (language === 'es') expect(state.label).toBe(word === 'Done' ? 'Listo' : 'Vencida');
      getExposed(view.container, `${t('Task')}, Send the sign-in sheet, ${state.label}`);
      expect(view.container.textContent).toContain(state.label);
      expect(view.container.textContent).not.toContain(t('Due {when}', { when: '' }).trim());
      await press(getExposed(view.container, `${t('Open task')}: Send the sign-in sheet`));
      expect(onOpen).toHaveBeenCalledTimes(1);
      await view.unmount();
      view = null;
    }
  });

  // #14123: a closed item keeps its card and says Closed, with no button when
  // there is nowhere this reader may open it.
  it.each<'en' | 'es'>(['en', 'es'])('keeps a closed card with no open button (%s)', async (language) => {
    setPlatform(platform);
    const t = nativeUiText(language);
    const state = { label: t('Closed item state'), tone: 'neutral' as const };
    view = await render(h(ConversationItemCard, { kindLabel: t('Task'), title: 'Send the sign-in sheet', dueLabel: null, state, openLabel: null, onOpen: null }));
    getExposed(view.container, `${t('Task')}, Send the sign-in sheet, ${language === 'es' ? 'Cerrada' : 'Closed'}`);
    expect(view.container.querySelector('button')).toBeNull();
  });

  it.each<'en' | 'es'>(['en', 'es'])('names a form and opens it, and an attached card offers Remove (%s)', async (language) => {
    setPlatform(platform);
    const t = nativeUiText(language);
    const onOpen = vi.fn();
    view = await render(h(ConversationItemCard, { kindLabel: t('Form'), title: 'Issue statement', dueLabel: null, openLabel: t('Open form'), onOpen }));
    getExposed(view.container, `${t('Form')}, Issue statement`);
    await press(getExposed(view.container, `${t('Open form')}: Issue statement`));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await view.unmount();
    const onRemove = vi.fn();
    view = await render(h(ConversationItemCard, { kindLabel: t('Form'), title: 'Issue statement', dueLabel: null, removeLabel: t('Remove attached item'), onRemove }));
    if (language === 'es') expect(t('Remove attached item')).toBe('Quitar elemento adjunto');
    await press(getExposed(view.container, `${t('Remove attached item')}: Issue statement`));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
