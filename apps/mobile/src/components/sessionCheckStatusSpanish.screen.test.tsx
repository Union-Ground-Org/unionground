// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PRIVACY_COVER_CHECKING_LABEL, PRIVACY_COVER_DEMO_LABEL } from '../lib/privacyCoverState';
import { usePrivacyCoverLanguage } from '../lib/appStatePrivacyCover';
import type { NativeLanguage } from '../lib/nativeUiCopy';

const device = vi.hoisted((): { language: NativeLanguage } => ({ language: 'en' }));

vi.mock('react-native', () => ({
  View: ({ children, accessibilityRole, accessibilityLabel }: { children?: ReactNode; accessibilityRole?: string; accessibilityLabel?: string }) => h('div', { role: accessibilityRole, 'aria-label': accessibilityLabel }, children),
  ActivityIndicator: () => h('span', null, 'spinner'),
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock('./ui', () => ({
  Body: ({ children }: { children?: ReactNode }) => h('p', null, children),
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => h('button', { onClick: onPress, 'aria-label': label }, label),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ primary: '#14201c' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ privacyCoverLanguage: useContext(CoverLanguage) }) }));
vi.mock('../lib/storeDemoCopy', () => ({ deviceLanguage: () => device.language }));

import { SessionCheckStatus } from './SessionCheckStatus';

const CoverLanguage = createContext<NativeLanguage | null>(null);

function Cover({ userID, memberLanguage, covered, busy = false, demo = false }: {
  userID: string | null;
  memberLanguage: NativeLanguage | null;
  covered: boolean;
  busy?: boolean;
  demo?: boolean;
}) {
  const language = usePrivacyCoverLanguage(userID, memberLanguage);
  return covered ? h(CoverLanguage.Provider, { value: language }, h(SessionCheckStatus, {
    label: demo ? PRIVACY_COVER_DEMO_LABEL : PRIVACY_COVER_CHECKING_LABEL,
    busy,
    onRetry: async () => true,
  })) : null;
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  device.language = 'en';
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); vi.useRealTimers();
});

it('keeps session recovery copy in Spanish during revalidation of the same worker', async () => {
  await act(async () => root.render(h(Cover, { userID: 'member-a', memberLanguage: 'es', covered: false })));
  const resume = { userID: 'member-a', memberLanguage: null, covered: true };
  await act(async () => root.render(h(Cover, resume)));
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Comprobando tu sesión segura…');
  expect(container.textContent).toContain('Comprobando tu sesión segura…');
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(container.textContent).toContain('Esta comprobación está tardando más de lo esperado. Comprueba tu conexión y vuelve a intentarlo.');
  expect(container.querySelector('button[aria-label="Reintentar"]')).not.toBeNull();

  await act(async () => root.render(h(Cover, { ...resume, busy: true, demo: true })));
  expect(container.querySelector('button[aria-label="Reintentando…"]')).not.toBeNull();
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Abriendo la demostración…');
});

it('drops the remembered language on sign-out or a change of worker', async () => {
  const signedIn: Parameters<typeof Cover>[0] = { userID: 'member-a', memberLanguage: 'es', covered: false };
  for (const userID of ['member-b', null]) {
    await act(async () => root.render(h(Cover, signedIn)));
    await act(async () => root.render(h(Cover, { userID, memberLanguage: null, covered: true })));
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(PRIVACY_COVER_CHECKING_LABEL);
    await act(async () => root.render(h(Cover, { userID: 'member-a', memberLanguage: null, covered: true })));
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(PRIVACY_COVER_CHECKING_LABEL);
  }
});

it('uses the phone language when opening the demo before its profile loads', async () => {
  device.language = 'es';
  await act(async () => root.render(h(Cover, { userID: null, memberLanguage: null, covered: true, demo: true })));
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Abriendo la demostración…');
  expect(container.textContent).toContain('Abriendo la demostración…');

  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(container.textContent).toContain('Esta comprobación está tardando más de lo esperado. Comprueba tu conexión y vuelve a intentarlo.');
  expect(container.querySelector('button[aria-label="Reintentar"]')).not.toBeNull();

  await act(async () => root.render(h(Cover, { userID: 'demo-member', memberLanguage: 'en', covered: true, demo: true })));
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(PRIVACY_COVER_DEMO_LABEL);
  expect(container.querySelector('button[aria-label="Retry"]')).not.toBeNull();
});
