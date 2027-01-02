// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRoute } from './routes';

const runtime = vi.hoisted(() => {
  const state = {
    mode: 'booting' as 'booting' | 'signedOut' | 'mfaRequired' | 'authenticated' | 'preview',
    sessionUserID: null as string | null,
    memberLanguage: 'en' as 'en' | 'es',
    pathname: '/home',
    ready: false,
    replace: vi.fn(),
    push: vi.fn(),
    redirects: [] as string[],
    listeners: [] as Array<() => void>,
    // Ledger 361: the boot screen's mark and spinner, as drawn, and the platform it runs on.
    platform: { OS: 'android' },
    marks: [] as number[],
    spinners: [] as unknown[],
    captions: [] as unknown[],
    navigation: {
      isReady: () => false,
      addListener: (_event: string, _callback: () => void) => () => undefined,
    },
  };
  state.navigation = {
    isReady: () => state.ready,
    addListener: (_event: string, callback: () => void) => {
      state.listeners.push(callback);
      return () => {
        state.listeners = state.listeners.filter((listener) => listener !== callback);
      };
    },
  };
  return state;
});

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    useRouter: () => ({ replace: runtime.replace, push: runtime.push }),
    usePathname: () => runtime.pathname,
    useNavigationContainerRef: () => runtime.navigation,
    Redirect: ({ href }: { href: string }) => {
      useEffect(() => { runtime.redirects.push(href); }, [href]);
      return null;
    },
  };
});
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: runtime.mode,
    memberLanguage: runtime.memberLanguage,
    session: runtime.sessionUserID ? { user: { id: runtime.sessionUserID } } : null,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({ background: '#fffaf3', primary: '#4c1d4e', mutedForeground: '#5c4a3a' }),
}));
vi.mock('../components/BrandMark', () => ({ BrandMark: ({ size }: { size: number }) => { runtime.marks.push(size); return null; } }));
vi.mock('../services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: () => undefined }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  const text = ({ children, accessibilityLabel, accessibilityRole }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string }) => h('div', { 'aria-label': accessibilityLabel, role: accessibilityRole }, children);
  // The boot screen's caption is its one Text; ledger 363 reads where it sits.
  const caption = ({ children, style }: { children?: ReactNode; style?: unknown }) => { runtime.captions.push(style); return h('div', null, children); };
  return {
    ActivityIndicator: ({ style }: { style?: unknown }) => { runtime.spinners.push(style); return null; },
    Platform: runtime.platform,
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: caption,
    View: text,
  };
});

import IndexScreen from '../../app/index';
import { useRootNavigatorReady, useRootSessionNavigation } from './rootLayoutNavigation';

const pending: { current: AppRoute | null } = { current: null };

function SessionProbe() {
  const ready = useRootNavigatorReady();
  useRootSessionNavigation(pending, ready);
  return null;
}

function rootStackWith(Stack: unknown, os: 'ios' | 'android', launchSettled = true): ReactNode {
  const source = readFileSync(resolve(process.cwd(), 'app/_layout.tsx'), 'utf8');
  const tree = ts.createSourceFile('_layout.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let stack = '';
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'Stack') stack = node.getText(tree);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (!stack) throw new Error('The production root Stack was not found');
  return runInNewContext(ts.transpile(`(${stack})`, {
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  }), { React: { createElement }, Stack, detailLayout: ({ children }: { children: ReactNode }) => children,
    Platform: { OS: os }, theme: {}, launchSettled }) as ReactNode;
}

describe('root layout navigation waits until the navigator is mounted', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    runtime.mode = 'booting';
    runtime.sessionUserID = null;
    runtime.memberLanguage = 'en';
    runtime.pathname = '/home';
    runtime.ready = false;
    runtime.replace.mockReset();
    runtime.push.mockReset();
    runtime.redirects = [];
    runtime.listeners = [];
    runtime.platform.OS = 'android';
    runtime.marks = [];
    runtime.spinners = [];
    runtime.captions = [];
    pending.current = null;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    host.remove();
  });

  function render(node: ReactNode) {
    act(() => { root.render(node); });
  }

  function publishReady(next: boolean) {
    runtime.ready = next;
    act(() => {
      for (const listener of [...runtime.listeners]) listener();
    });
  }

  it.each<['android' | 'ios', string | null]>([['android', 'none'], ['ios', null]])(
    'mounts the root Stack with the correct push transition on %s',
    (os, expected) => {
      // The emulator exercises native transitions. This mount checks what the
      // actual root layout sends across the navigator boundary on each OS.
      const Stack = Object.assign(({ screenOptions }: { screenOptions: { animation?: string } }) =>
        createElement('div', { 'data-animation': screenOptions.animation }), { Screen: () => null });
      render(rootStackWith(Stack, os));
      expect(host.firstElementChild?.getAttribute('data-animation')).toBe(expected);
    },
  );

  // #12779 (launch): until the launch splash hands over, the first redirect
  // draws in place on both platforms.
  it.each<['android' | 'ios']>([['android'], ['ios']])('changes root screens without a push on %s until the launch settles', (os) => {
    const Stack = Object.assign(({ screenOptions }: { screenOptions: { animation?: string } }) =>
      createElement('div', { 'data-animation': screenOptions.animation }), { Screen: () => null });
    render(rootStackWith(Stack, os, false));
    expect(host.firstElementChild?.getAttribute('data-animation')).toBe('none');
  });

  it.each<['ios' | 'android', number, string]>([
    ['ios', 320, 'reminders'],
    ['android', 360, 'mentions'],
    ['ios', 430, 'task-conversation/[id]'],
    ['android', 411, 'task-conversation/[id]'],
    // #13574: Threads draws its own PinnedHeaderScreen, like Later.
    ['ios', 390, 'threads'],
    ['android', 411, 'threads'],
  ])('does not add a native Back under the pinned row on %s at %spt for %s', (os, width, route) => {
    type Registration = { name: string; options?: { headerShown?: boolean } };
    const Stack = Object.assign(({ children }: { children: ReactNode }) => {
      const declaration = Children.toArray(children).find(child => isValidElement<Registration>(child) && child.props.name === route);
      const options = isValidElement<Registration>(declaration) ? declaration.props.options : undefined;
      // Expo adds its own header unless the active scene turns it off.
      return createElement('div', { style: { width } },
        options?.headerShown === false ? null : createElement('button', { 'aria-label': 'Native Back' }),
        createElement('button', { 'aria-label': 'Back' }),
      );
    }, { Screen: () => null });
    render(rootStackWith(Stack, os));
    expect([...host.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual(['Back']);
  });

  it('does not replace to sign-in while the navigator is unmounted, then replaces once', () => {
    render(createElement(SessionProbe));
    expect(runtime.replace).not.toHaveBeenCalled();

    runtime.mode = 'signedOut';
    render(createElement(SessionProbe));
    expect(runtime.replace).not.toHaveBeenCalled();

    publishReady(true);
    expect(runtime.replace).toHaveBeenCalledTimes(1);
    expect(runtime.replace).toHaveBeenCalledWith('/sign-in');

    publishReady(true);
    expect(runtime.replace).toHaveBeenCalledTimes(1);
  });

  it('sends an assurance challenge to its own screen once the navigator is ready', () => {
    runtime.mode = 'mfaRequired';
    runtime.ready = true;
    render(createElement(SessionProbe));
    expect(runtime.replace).toHaveBeenCalledTimes(1);
    expect(runtime.replace).toHaveBeenCalledWith('/mfa-challenge');
  });

  it('leaves a public route where it is', () => {
    runtime.mode = 'signedOut';
    runtime.pathname = '/offline';
    runtime.ready = true;
    render(createElement(SessionProbe));
    expect(runtime.replace).not.toHaveBeenCalled();
  });

  it('drops the previous identity route when an established session signs out', () => {
    runtime.mode = 'authenticated';
    runtime.sessionUserID = 'member-1';
    runtime.ready = true;
    render(createElement(SessionProbe));
    pending.current = { kind: 'tab', tab: 'home' };
    expect(runtime.replace).not.toHaveBeenCalled();

    runtime.mode = 'signedOut';
    runtime.sessionUserID = null;
    render(createElement(SessionProbe));
    expect(pending.current).toBeNull();
    expect(runtime.replace).toHaveBeenCalledTimes(1);
    expect(runtime.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('keeps the index splash up until the navigator can accept the sign-in redirect', () => {
    runtime.mode = 'signedOut';
    render(createElement(IndexScreen));
    expect(host.textContent).toContain('Opening Union Ground…');
    expect(runtime.redirects).toEqual([]);

    publishReady(true);
    expect(runtime.redirects).toEqual(['/sign-in']);
    // #13210: the boot screen stays drawn under the redirect, so the first
    // screen replaces the mark with no empty frames between them.
    expect(host.textContent).toContain('Opening Union Ground…');
    expect(runtime.marks.at(-1)).toBe(144);
  });

  it('announces the opening screen in the active Spanish session', () => {
    runtime.memberLanguage = 'es';
    render(createElement(IndexScreen));
    const progress = host.querySelector('[role="progressbar"]');
    expect(progress?.getAttribute('aria-label')).toBe('Abriendo Union Ground…');
    expect(progress?.textContent).toContain('Abriendo Union Ground…');
  });

  // Ledger 361: the boot screen continues the launch mark at its size on each
  // platform (src/lib/launchMark.ts, pinned to app.config.ts by appConfig.test.ts),
  // and the spinner below it follows that size.
  it('draws the boot mark at the launch mark size on Android and on iPhone', () => {
    const flat = (style: unknown): Record<string, unknown> => Array.isArray(style)
      ? Object.assign({}, ...style.map(flat))
      : style && typeof style === 'object' ? style as Record<string, unknown> : {};
    const platforms: [string, number][] = [['android', 144], ['ios', 180]];
    for (const [os, size] of platforms) {
      act(() => { root.unmount(); });
      root = createRoot(host);
      runtime.platform.OS = os;
      runtime.marks = [];
      runtime.spinners = [];
      runtime.captions = [];
      render(createElement(IndexScreen));
      expect(host.textContent).toContain('Opening Union Ground…');
      expect(runtime.marks).toEqual([size]);
      expect(flat(runtime.spinners[0]).marginTop).toBe(size / 2 + 24);
      // Ledger 363: the spinner and its line hang from the screen's centre, below
      // the mark, and the line sits under the spinner (20 for the spinner, 12 gap).
      const spinner = flat(runtime.spinners[0]);
      const line = flat(runtime.captions[0]);
      expect([spinner.position, spinner.top]).toEqual(['absolute', '50%']);
      expect([line.position, line.top, line.marginTop]).toEqual(['absolute', '50%', size / 2 + 24 + 20 + 12]);
    }
  });
});
