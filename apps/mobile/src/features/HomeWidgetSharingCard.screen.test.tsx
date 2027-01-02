// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { homeWidgets } from '../services/homeWidgets';
import { widgetSnapshot } from '../services/homeWidgetSnapshot';
import { setPhoneFeatureReleasesForTests, type PhoneFeature } from '../services/phoneFeatureRelease';
import { getExposed, press, render } from '../testing/reactNativeStandIn';
import { HomeWidgetSharingCard } from './HomeWidgetSharingCard';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  session: { locked: false, privacyCovered: false, error: null as string | null, refreshing: false },
  reset: vi.fn<() => Promise<void>>(),
  read: vi.fn<() => Promise<ReturnType<typeof widgetSnapshot>>>(),
  publish: vi.fn<() => Promise<void>>(),
  scope: { userID: 'demo-member', sessionID: 'active', organizationID: 'sample', chapterID: 'demo-chapter' },
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: state.scope.userID } }, memberLanguage: state.language, ...state.session }) }));
vi.mock('../components/HomeWidgetGate', () => ({ useHomeWidgetScope: () => state.scope }));
vi.mock('../services/homeWidgets', async () => {
  const { createHomeWidgetController } = await import('../services/homeWidgetSnapshot');
  return {
    homeWidgets: createHomeWidgetController({ resetAsync: state.reset, publishAsync: state.publish }, () => 'generation'),
    homeWidgetsAvailable: true,
    readHomeWidgetSnapshot: state.read,
  };
});
vi.mock('../components/ui', () => ({
  Body: ({ children }: PropsWithChildren) => createElement('p', null, children),
  Card: ({ children }: PropsWithChildren) => createElement('article', null, children),
  Heading: ({ children }: PropsWithChildren) => createElement('h2', null, children),
  Notice: ({ children }: PropsWithChildren) => createElement('p', { 'aria-live': 'polite' }, children),
  Button: ({ label, onPress, disabled, busy, disabledReason }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; disabledReason?: string }) =>
    createElement('button', {
      onClick: onPress,
      disabled: disabled || busy,
      'aria-busy': busy,
      'aria-description': disabled && !busy ? disabledReason : undefined,
    }, label),
}));

const copy = {
  en: { stop: 'Stop sharing widget counts', start: 'Share widget counts on this device', off: 'Widget sharing is off.', uncertain: 'Sharing is off in the app. We couldn’t confirm that the widget was cleared.' },
  es: { stop: 'Dejar de compartir los recuentos', start: 'Compartir recuentos en este dispositivo', off: 'Los widgets ya no comparten recuentos.', uncertain: 'La app dejó de compartir los recuentos. No pudimos confirmar que se borraron del widget.' },
};
const refreshCopy = {
  en: {
    refresh: 'Refresh widget counts',
    setup: 'Widget sharing could not start on this device. Try again.',
    workspace: 'Open your workspace and try sharing widget counts again.',
    interrupted: 'The widget refresh was interrupted. Try again.',
    read: 'The app couldn’t load the widget counts. Try refreshing them again.',
    publish: 'The app couldn’t confirm that the widget on this device was updated. Try refreshing again.',
    refreshed: 'Widget counts refreshed.',
  },
  es: {
    refresh: 'Actualizar recuentos de widgets',
    setup: 'No se pudo empezar a compartir con los widgets en este dispositivo. Inténtalo de nuevo.',
    workspace: 'Abre tu espacio de trabajo e intenta compartir de nuevo los recuentos de los widgets.',
    interrupted: 'Se interrumpió la actualización del widget. Inténtalo de nuevo.',
    read: 'La app no pudo cargar los recuentos de los widgets. Intenta actualizarlos de nuevo.',
    publish: 'La app no pudo confirmar que se actualizó el widget de este dispositivo. Intenta actualizarlo de nuevo.',
    refreshed: 'Recuentos de widgets actualizados.',
  },
};

beforeEach(async () => {
  // Released unless a case holds it (#12991).
  setPhoneFeatureReleasesForTests(['phone_widgets_and_shortcuts']);
  state.session = { locked: false, privacyCovered: false, error: null, refreshing: false };
  state.reset.mockReset().mockResolvedValue(undefined);
  state.read.mockReset().mockResolvedValue(widgetSnapshot(3, 1));
  state.publish.mockReset().mockResolvedValue(undefined);
  await homeWidgets.disable();
  await homeWidgets.setScope(state.scope);
  await homeWidgets.enable(state.scope);
  state.reset.mockClear();
});

describe('widget sharing while held (#12991)', () => {
  const heldCases: { name: string; released: PhoneFeature[] }[] = [
    { name: 'nothing released', released: [] },
    { name: 'only the offline guides released', released: ['phone_offline_and_low_data'] },
  ];
  it.each(heldCases)('draws nothing while the widgets are held ($name)', async ({ released }) => {
    setPhoneFeatureReleasesForTests(released);
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      expect(container.textContent).toBe('');
      expect(container.querySelector('button')).toBeNull();
    } finally { await unmount(); }
  });
});

describe.each(['en', 'es'] as const)('%s widget sharing', (language) => {
  it.each([
    [{ locked: true }, { en: 'Union Ground is locked', es: 'Union Ground está bloqueado' }],
    [{ privacyCovered: true }, { en: 'Checking your secure session…', es: 'Comprobando tu sesión segura…' }],
    [{ error: 'Internal detail' }, { en: 'Account details unavailable', es: 'Los datos de la cuenta no están disponibles' }],
  ] as const)('explains when the workspace blocks widget actions (%j)', async (session, reason) => {
    state.language = language;
    Object.assign(state.session, session);
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      for (const label of [copy[language].stop, refreshCopy[language].refresh]) {
        const button = getExposed(container, label);
        expect(button.hasAttribute('disabled')).toBe(true);
        expect(button.getAttribute('aria-description')).toBe(reason[language]);
        await press(button);
      }
      expect(homeWidgets.enabled()).toBe(true);
      expect(state.reset).not.toHaveBeenCalled();
      expect(state.read).not.toHaveBeenCalled();
      expect(state.publish).not.toHaveBeenCalled();
    } finally { await unmount(); }
  });

  it('explains the workspace refresh without marking either widget action busy', async () => {
    state.language = language;
    state.session.refreshing = true;
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      for (const label of [copy[language].stop, refreshCopy[language].refresh]) {
        const button = getExposed(container, label);
        expect(button.hasAttribute('disabled')).toBe(true);
        expect(button.getAttribute('aria-busy')).not.toBe('true');
        expect(button.getAttribute('aria-description')).toBe(language === 'es' ? 'Actualizando la cuenta…' : 'Refreshing account…');
      }
    } finally { await unmount(); }
  });

  it('keeps the stop action idle and explains a pending widget refresh', async () => {
    state.language = language;
    let finish = () => {};
    state.read.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(widgetSnapshot(3, 1)); }));
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      await press(getExposed(container, refreshCopy[language].refresh));
      expect(getExposed(container, refreshCopy[language].refresh).getAttribute('aria-busy')).toBe('true');
      const stop = getExposed(container, copy[language].stop);
      expect(stop.getAttribute('aria-busy')).not.toBe('true');
      expect(stop.getAttribute('aria-description')).toBe(language === 'es' ? 'Actualizando los recuentos de los widgets…' : 'Refreshing widget counts…');
      await press(stop);
      expect(state.reset).not.toHaveBeenCalled();
      await act(async () => finish());
      expect(stop.hasAttribute('disabled')).toBe(false);
    } finally { await unmount(); }
  });

  it('says when the device could not start sharing without blaming a read', async () => {
    state.language = language;
    await homeWidgets.disable();
    await homeWidgets.setScope(state.scope);
    state.reset.mockRejectedValueOnce(new Error('Device reset failed'));
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      await press(getExposed(container, copy[language].start));
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(refreshCopy[language].setup);
      expect(homeWidgets.enabled()).toBe(false);
      expect(state.read).not.toHaveBeenCalled();
    } finally { await unmount(); }
  });

  it.each(['read', 'publish'] as const)('names the failed %s and lets the user refresh again', async (stage) => {
    state.language = language;
    state[stage].mockRejectedValueOnce(new Error('Internal detail'));
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      const refresh = refreshCopy[language].refresh;
      await press(getExposed(container, refresh));
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(refreshCopy[language][stage]);
      expect(state.publish).toHaveBeenCalledTimes(stage === 'read' ? 0 : 1);
      expect(homeWidgets.enabled()).toBe(true);
      await press(getExposed(container, refresh));
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(refreshCopy[language].refreshed);
    } finally { await unmount(); }
  });

  it('asks the user to reopen the workspace if sharing was interrupted before any read', async () => {
    state.language = language;
    await homeWidgets.disable();
    await homeWidgets.setScope(state.scope);
    let finishReset!: () => void;
    state.reset.mockReturnValueOnce(new Promise<void>((resolve) => { finishReset = resolve; }));
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      await press(getExposed(container, copy[language].start));
      await act(async () => {
        const suspend = homeWidgets.suspend();
        finishReset();
        await suspend;
      });
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(refreshCopy[language].workspace);
      expect(homeWidgets.enabled()).toBe(false);
      expect(state.read).not.toHaveBeenCalled();
    } finally { await unmount(); }
  });

  it('reports an interrupted refresh without showing success or publishing late counts', async () => {
    state.language = language;
    let finishRead!: (value: ReturnType<typeof widgetSnapshot>) => void;
    state.read.mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }));
    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      await press(getExposed(container, refreshCopy[language].refresh));
      await act(async () => {
        await homeWidgets.suspend();
        finishRead(widgetSnapshot(3, 1));
      });
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(refreshCopy[language].interrupted);
      expect(state.publish).not.toHaveBeenCalled();
    } finally { await unmount(); }
  });

  it.each([
    ['the widget reset is unconfirmed', 0, 'uncertain'],
    ['future share setup fails after clearing the widget', 1, 'off'],
    ['both resets succeed', 2, 'off'],
  ] as const)('shows the stop-sharing outcome when %s', async (_case, goodResets, key) => {
    state.language = language;
    for (let index = 0; index < goodResets; index += 1) state.reset.mockResolvedValueOnce(undefined);
    if (goodResets < 2) state.reset.mockRejectedValueOnce(new Error('Native reset unavailable'));

    const { container, unmount } = await render(createElement(HomeWidgetSharingCard));
    try {
      await press(getExposed(container, copy[language].stop));
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(copy[language][key]);
      expect(homeWidgets.enabled()).toBe(false);
      expect(getExposed(container, copy[language].start)).toBeDefined();
      expect(state.read).not.toHaveBeenCalled();
    } finally { await unmount(); }
  });
});
