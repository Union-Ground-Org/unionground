// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, createElement as h, type PropsWithChildren, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoleSwitchStatus } from './RoleSwitchStatus';
import { SessionCheckStatus } from './SessionCheckStatus';
import { SigningOutStatus } from './SigningOutStatus';

vi.mock('react-native', () => ({
  View: (props: Parameters<typeof View>[0]) => View(props),
  ActivityIndicator: () => h('span', null, 'spinner'),
  StyleSheet: { create: <T,>(styles: T) => styles }, Platform: { OS: 'android' },
}));
vi.mock('./ui', () => ({ Body: (props: Parameters<typeof Body>[0]) => Body(props), Button: (props: Parameters<typeof Button>[0]) => Button(props) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ primary: '#14201c' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ privacyCoverLanguage: 'en' }) }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText('en') }) };
});

const View = ({ children, accessible, accessibilityRole, accessibilityLabel, accessibilityLiveRegion }: PropsWithChildren<{
  accessible?: boolean; accessibilityRole?: string; accessibilityLabel?: string; accessibilityLiveRegion?: 'polite';
}>) => h('div', { role: accessibilityRole, 'aria-label': accessible ? accessibilityLabel : undefined, 'aria-live': accessibilityLiveRegion }, children);
const Body = ({ children }: PropsWithChildren) => h('p', null, children);
const Modal = ({ children }: PropsWithChildren) => h('section', { role: 'dialog' }, children);
const Button = ({ label, onPress, disabled, busy }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean }) =>
  h('button', { 'aria-label': label, disabled: disabled || busy, onClick: onPress }, label);

// The cover's one-pane frame passes its content through;
// one identity across renders, so the cover's own state is kept.
const ReadingPanes = ({ children }: PropsWithChildren) => children;
const source = readFileSync(resolve(process.cwd(), 'app/_layout.tsx'), 'utf8');
const tree = ts.createSourceFile('_layout.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let modal = '';
function visit(node: ts.Node) {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'AppCoverLayer'
    && node.getText(tree).includes('privacyCoverContent(appActive)')) modal = node.getText(tree);
  ts.forEachChild(node, visit);
}
visit(tree);
if (!modal) throw new Error('The production privacy cover was not found');

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers(); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
async function render(onRetry: () => Promise<boolean>, appActive = true, sessionRetryBusy = false, demoExit = 'none', roleSwitch: { label: string } | null = null, over: { signingOut?: boolean; privacyCovered?: boolean; locked?: boolean } = {}) {
  const node = runInNewContext(ts.transpile(`(${modal})`, { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React }), {
    React, AppCoverLayer: Modal, cover: { shown: true },
    View, Body, Button, SessionCheckStatus, RoleSwitchStatus, ActivityIndicator: () => h('span', null, 'spinner'),
    Heading: Body, Ionicons: () => null, Pressable: View, Text: Body,
    ReadingPanes, SafeAreaView: View, ScrollView: View, Platform: { OS: 'ios' },
    theme: {}, styles: {}, deletionOutcome: null, privacyCovered: true, locked: false, signingOut: false, SigningOutStatus, ...over,
    pathname: '/home', appActive, privacyCoverContent: (active: boolean) => active ? 'checking' : 'blank',
    coverLabel: 'Checking your secure session…', retrySessionAuthentication: onRetry, sessionRetryBusy, roleSwitch,
    unlock: vi.fn(), signOut: vi.fn(), signOutError: null, router: { push: vi.fn() },
    demoExit, StoreDemoExit: ({ placement }: { placement: string }) => h('button', { 'aria-label': 'Exit demo', 'data-placement': placement }, 'DEMO · Exit demo'),
  }) as ReactNode;
  await act(async () => root.render(node));
}

// #16275: the layout's own cover while a sign-out is not settled. It names what
// is happening and offers no way back into the app.
it.each([{ privacyCovered: false, locked: false }, { privacyCovered: true, locked: false }, { privacyCovered: false, locked: true }])('says only that it is signing out, over the lock and the session check too (%o)', async (over) => {
  await render(async () => true, true, false, 'none', null, { signingOut: true, ...over });
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(container.textContent).toContain('Signing out…');
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(container.textContent).not.toMatch(/locked|Checking/);
});

it('shows an accessible Retry and honest delay status after five seconds', async () => {
  const retry = vi.fn(async () => true);
  await render(retry);
  expect(container.textContent).toContain('Checking your secure session…');
  expect(container.querySelector('button')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Retry"]');
  expect(button).not.toBeNull();
  expect(button!.closest('[role="progressbar"]')).toBeNull();
  expect(container.textContent).toContain('longer than expected');
  await act(async () => button!.click());
  expect(retry).toHaveBeenCalledOnce();
});

it('names the role being opened while a demo role switch passes through the session check (record 12805)', async () => {
  await render(vi.fn(async () => true), true, false, 'none', { label: 'Committee' });
  expect(container.textContent).toContain('Opening the Committee view…');
  expect(container.textContent).not.toContain('Checking your secure session…');
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Opening the Committee view…');
});

it('keeps the background cover blank and cancels its delayed control on unmount', async () => {
  const retry = vi.fn(async () => true);
  await render(retry, false);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(container.textContent).toBe('');
  expect(retry).not.toHaveBeenCalled();
});

it('keeps Retry visibly busy while the provider owns an automatic check', async () => {
  const retry = vi.fn(async () => false);
  await render(retry);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  await render(retry, true, true);
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Retrying…"]');
  expect(button?.disabled).toBe(true);
  await act(async () => button!.click());
  expect(retry).not.toHaveBeenCalled();
  await render(retry, true, false);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Retry"]')?.disabled).toBe(false);
});

it('exposes a disabled busy state and permits another retry after failure', async () => {
  let finish!: (result: boolean) => void;
  const retry = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  await render(retry);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  await act(async () => container.querySelector<HTMLButtonElement>('button')!.click());
  const busy = container.querySelector<HTMLButtonElement>('button[aria-label="Retrying…"]');
  expect(busy?.disabled).toBe(true);
  await act(async () => busy!.click());
  expect(retry).toHaveBeenCalledOnce();
  await act(async () => finish(false));
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Retry"]')?.disabled).toBe(false);
  await act(async () => container.querySelector<HTMLButtonElement>('button')!.click());
  expect(retry).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => finish(false));
  expect(container.textContent).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});

// #8680: a store-demo session check that never
// resolves (SAMPLE unreachable) still offers Exit demo inside the cover.
it('offers Exit demo inside the session check cover in the store demo, and only there', async () => {
  await render(vi.fn(async () => false), true, false, 'cover');
  const exit = container.querySelector('[aria-label="Exit demo"]');
  expect(exit?.getAttribute('data-placement')).toBe('inline');
  await act(async () => root.render(null));
  await render(vi.fn(async () => false), true, false, 'none');
  expect(container.querySelector('[aria-label="Exit demo"]')).toBeNull();
});

// The session check and its Retry, the lock
// with Unlock and Sign out, Exit demo, the role switch line and the deletion
// result each stay in one pane, clear of an iPhone Duo's fold
// (ReadingPanes with no list: ReadingPanes.screen.test.tsx proves its edges).
it('keeps the session covers in one pane, clear of an iPhone Duo fold', () => {
  expect(modal).toContain('<ReadingPanes list={null}>');
  expect(modal).toContain('[styles.locked, styles.lockedColumn]');
  expect(source).toContain('<ReadingPanes list={null}><NativeDeletionCompletion /></ReadingPanes>');
  expect(source).toContain("lockedColumn: { width: '100%', maxWidth: LOCK_COLUMN_MAX_WIDTH, alignSelf: 'center' },");
  const cover = readFileSync(resolve(process.cwd(), 'src/components/RoleSwitchCover.tsx'), 'utf8');
  expect(cover).toContain('<ReadingPanes list={null}><RoleSwitchStatus label={shown.label} /></ReadingPanes>');
});
