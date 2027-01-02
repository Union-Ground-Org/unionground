// @vitest-environment jsdom
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProtectedScreenshotNotice } from '../components/ProtectedScreenshotNotice';
import { render } from '../testing/reactNativeStandIn';
import { resolveTheme } from '../theme/tokens';

const mocks = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  appStateListeners: new Set<(state: string) => void>(),
  addAppStateListener: vi.fn(),
  isAvailableAsync: vi.fn(),
  preventScreenCaptureAsync: vi.fn(),
  allowScreenCaptureAsync: vi.fn(),
  enableAppSwitcherProtectionAsync: vi.fn(),
  disableAppSwitcherProtectionAsync: vi.fn(),
  addScreenshotListener: vi.fn<(listener: () => void) => { remove: () => void }>(),
  removeScreenshotListener: vi.fn<() => void>(),
  locale: { language: 'en' as 'en' | 'es' },
  announce: vi.fn<(message: string) => void>(),
}));

vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  Platform: mocks.platform,
  AppState: { addEventListener: mocks.addAppStateListener },
}));
vi.mock('../components/Text', async () => ({ Text: (await import('../testing/reactNativeStandIn')).Text }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => mocks.locale }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => mocks.announce }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 32 }) }));
vi.mock('react-native-screens', () => ({
  FullWindowOverlay: ({ children, unstable_accessibilityContainerViewIsModal }: {
    children: ReactNode; unstable_accessibilityContainerViewIsModal?: boolean;
  }) => createElement('div', { 'data-window-overlay': true, 'aria-modal': unstable_accessibilityContainerViewIsModal }, children),
}));
vi.mock('expo-screen-capture', () => ({
  isAvailableAsync: mocks.isAvailableAsync,
  preventScreenCaptureAsync: mocks.preventScreenCaptureAsync,
  allowScreenCaptureAsync: mocks.allowScreenCaptureAsync,
  enableAppSwitcherProtectionAsync: mocks.enableAppSwitcherProtectionAsync,
  disableAppSwitcherProtectionAsync: mocks.disableAppSwitcherProtectionAsync,
  addScreenshotListener: mocks.addScreenshotListener,
}));

import {
  disableAuthenticatedScreenProtection,
  enableAuthenticatedScreenProtection,
  startAuthenticatedScreenProtection,
} from './screenProtection';

function flushPromises(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

describe('authenticated screen protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.platform.OS = 'ios';
    mocks.locale.language = 'en';
    mocks.appStateListeners.clear();
    mocks.addAppStateListener.mockImplementation((_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.add(listener);
      return { remove: () => { mocks.appStateListeners.delete(listener); } };
    });
    mocks.isAvailableAsync.mockResolvedValue(true);
    mocks.preventScreenCaptureAsync.mockResolvedValue(undefined);
    mocks.allowScreenCaptureAsync.mockResolvedValue(undefined);
    mocks.enableAppSwitcherProtectionAsync.mockResolvedValue(undefined);
    mocks.disableAppSwitcherProtectionAsync.mockResolvedValue(undefined);
    mocks.addScreenshotListener.mockReturnValue({ remove: mocks.removeScreenshotListener });
  });
  afterEach(() => vi.useRealTimers());

  it('protects screenshots and app-switcher previews on iOS', async () => {
    await expect(enableAuthenticatedScreenProtection()).resolves.toBe(true);

    expect(mocks.preventScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
    expect(mocks.enableAppSwitcherProtectionAsync).toHaveBeenCalledWith(1);

    await disableAuthenticatedScreenProtection();
    expect(mocks.allowScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
    expect(mocks.disableAppSwitcherProtectionAsync).toHaveBeenCalledOnce();
  });

  it('uses FLAG_SECURE-backed capture protection on Android', async () => {
    mocks.platform.OS = 'android';

    await expect(enableAuthenticatedScreenProtection()).resolves.toBe(true);
    expect(mocks.preventScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
    expect(mocks.enableAppSwitcherProtectionAsync).not.toHaveBeenCalled();

    await disableAuthenticatedScreenProtection();
    expect(mocks.allowScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
    expect(mocks.disableAppSwitcherProtectionAsync).not.toHaveBeenCalled();
  });

  it('does not request protection when the native API is unavailable', async () => {
    mocks.isAvailableAsync.mockResolvedValue(false);

    await expect(enableAuthenticatedScreenProtection()).resolves.toBe(false);
    expect(mocks.preventScreenCaptureAsync).not.toHaveBeenCalled();
    expect(mocks.enableAppSwitcherProtectionAsync).not.toHaveBeenCalled();
  });

  it('still releases screen capture when iOS overlay cleanup fails', async () => {
    mocks.disableAppSwitcherProtectionAsync.mockRejectedValue(new Error('overlay cleanup failed'));

    await expect(disableAuthenticatedScreenProtection()).rejects.toThrow('overlay cleanup failed');
    expect(mocks.allowScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
  });

  it('serializes cleanup behind an in-flight native protection request', async () => {
    let resolveAvailability: ((available: boolean) => void) | undefined;
    mocks.isAvailableAsync.mockReturnValue(new Promise((resolve) => {
      resolveAvailability = resolve;
    }));

    const enabling = enableAuthenticatedScreenProtection();
    const disabling = disableAuthenticatedScreenProtection();
    expect(mocks.allowScreenCaptureAsync).not.toHaveBeenCalled();

    resolveAvailability?.(true);
    await enabling;
    await disabling;

    expect(mocks.preventScreenCaptureAsync.mock.invocationCallOrder[0]!)
      .toBeLessThan(mocks.allowScreenCaptureAsync.mock.invocationCallOrder[0]!);
  });

  it('retries one failed enable request on the next foreground transition', async () => {
    mocks.isAvailableAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const stop = startAuthenticatedScreenProtection();
    await flushPromises();
    expect(mocks.addAppStateListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(mocks.preventScreenCaptureAsync).not.toHaveBeenCalled();

    for (const listener of mocks.appStateListeners) listener('background');
    await flushPromises();
    expect(mocks.preventScreenCaptureAsync).not.toHaveBeenCalled();

    for (const listener of mocks.appStateListeners) listener('active');
    await flushPromises();
    expect(mocks.preventScreenCaptureAsync).toHaveBeenCalledWith('authenticated-session');
    expect(mocks.appStateListeners).toHaveLength(0);

    stop();
    await flushPromises();
  });

  it('removes a pending retry listener when authentication ends', async () => {
    mocks.isAvailableAsync.mockRejectedValueOnce(new Error('native protection unavailable'));

    const stop = startAuthenticatedScreenProtection();
    await flushPromises();
    expect(mocks.appStateListeners.size).toBe(1);
    const [staleListener] = mocks.appStateListeners;

    stop();
    await flushPromises();
    expect(mocks.appStateListeners.size).toBe(0);

    staleListener?.('active');
    await flushPromises();
    expect(mocks.preventScreenCaptureAsync).not.toHaveBeenCalled();
  });

  it('listens only after iOS protection starts and rejects meetings after disposing', async () => {
    const onScreenshot = vi.fn<() => void>();
    const stop = startAuthenticatedScreenProtection(onScreenshot);
    expect(mocks.addScreenshotListener).not.toHaveBeenCalled();
    await flushPromises();
    const listener = mocks.addScreenshotListener.mock.calls[0]?.[0];
    expect(listener).toBeTypeOf('function');
    expect(mocks.addScreenshotListener.mock.invocationCallOrder[0]!)
      .toBeGreaterThan(mocks.preventScreenCaptureAsync.mock.invocationCallOrder[0]!);
    listener?.();
    expect(onScreenshot).toHaveBeenCalledOnce();
    stop();
    expect(mocks.removeScreenshotListener).toHaveBeenCalledOnce();
    listener?.();
    expect(onScreenshot).toHaveBeenCalledOnce();
    await flushPromises();
  });

  it('does not attach late if the owner leaves before native protection finishes', async () => {
    let finishProtection: () => void = () => {};
    mocks.preventScreenCaptureAsync.mockReturnValueOnce(new Promise<void>((resolve) => {
      finishProtection = resolve;
    }));
    const stop = startAuthenticatedScreenProtection(vi.fn<() => void>());
    await flushPromises();
    stop();
    finishProtection();
    await flushPromises();
    expect(mocks.addScreenshotListener).not.toHaveBeenCalled();
  });

  it('does not add a listener on Android', async () => {
    mocks.platform.OS = 'android';
    const stop = startAuthenticatedScreenProtection(vi.fn<() => void>());
    await flushPromises();
    expect(mocks.preventScreenCaptureAsync).toHaveBeenCalledOnce();
    expect(mocks.addScreenshotListener).not.toHaveBeenCalled();
    stop();
    await flushPromises();
  });

  it.each<['en' | 'es', string]>([
    ['en', "Screenshots are blocked to protect workers' privacy."],
    ['es', 'Las capturas de pantalla están bloqueadas para proteger la privacidad de los trabajadores.'],
  ])('announces the notice once per burst, dismisses it, and hides it when ineligible (%s)', async (language, message) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mocks.locale.language = language;
    const screen = await render(createElement(ProtectedScreenshotNotice, { canShow: true }));
    try {
      const listener = mocks.addScreenshotListener.mock.calls[0]?.[0];
      expect(listener).toBeTypeOf('function');
      expect(screen.container.textContent).toBe('');
      await act(async () => { listener?.(); listener?.(); listener?.(); });
      expect(screen.container.textContent).toBe(message);
      expect(screen.container.querySelector('[data-window-overlay][aria-modal="false"]')?.textContent).toBe(message);
      expect(mocks.announce).toHaveBeenCalledExactlyOnceWith(message);
      await act(async () => { vi.advanceTimersByTime(4_000); });
      expect(screen.container.textContent).toBe('');
      expect(screen.container.querySelector('[data-window-overlay]')).toBeNull();

      await act(async () => { listener?.(); });
      expect(screen.container.textContent).toBe(message);
      await screen.rerender(createElement(ProtectedScreenshotNotice, { canShow: false }));
      await act(async () => { listener?.(); });
      expect(screen.container.textContent).toBe('');
      expect(mocks.announce).toHaveBeenCalledTimes(2);
      expect(mocks.allowScreenCaptureAsync).not.toHaveBeenCalled();
    } finally {
      await screen.unmount();
      await flushPromises();
    }
  });
});
