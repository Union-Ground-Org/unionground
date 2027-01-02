import { act, createContext, createElement as h, useContext, useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { expect, vi } from 'vitest';

import * as standIn from './reactNativeStandIn';
import * as uiStandIn from './uiStandIn';
import type { KeyboardReveal, RevealTarget } from '../components/ScreenKeyboardReveal';
import { DockContext, type DockContent, type KeyboardDock } from '../components/keyboardDockContext';

// Screen tests for fields that lift their button above the keyboard
// (useKeyboardRevealBlocks, #11056). As in the app, the page's reveal is a
// context that only Screen provides to its children: a hook that runs above
// the Screen gets the inert default and never lifts (#11076). The
// shared stand-in's View drops refs; this one gives a View that carries a ref
// a host box holding it, so the block a field asks the page to lift is a node
// the test can search. The scroll itself is executed with the real
// ScreenKeyboardReveal in src/components/keyboardRevealBlocks.test.ts.
//
//   vi.mock('react-native', async () => (await import('<path>/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
//   vi.mock('<path>/components/ScreenKeyboardReveal', async () => (await import('<path>/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
//   vi.mock('<path>/components/ui', async () => (await import('<path>/keyboardRevealStandIn')).uiWithRevealScreen);

export const keyboardReveal = {
  reveal: vi.fn<(target: unknown) => void>(),
  release: vi.fn<(target: unknown) => void>(),
  // #13600: the bar's Add and New message bring their block into view, then focus.
  bringIntoView: vi.fn<(target: unknown, then?: () => void) => void>((_target, then) => { then?.(); }),
};

const RevealContext = createContext<KeyboardReveal>({ reveal: () => undefined, release: () => undefined, bringIntoView: (_target, then) => { then?.(); } });

export const screenKeyboardRevealStandIn = { useRevealAboveKeyboard: (): KeyboardReveal => useContext(RevealContext) };

type ScreenProps = Parameters<typeof uiStandIn.Screen>[0];

// Screen's keyboard dock (#11096), drawn as a box after the page: the actions
// a docked block hands it show there.
function DockHost({ children }: { children?: ReactNode }) {
  const [content, setContent] = useState<{ owner: object; node: DockContent } | null>(null);
  const dock = useMemo<KeyboardDock>(() => ({
    show: (owner, node) => setContent((current) => (node === null ? (current?.owner === owner ? null : current) : { owner, node })),
    heightRef: { current: 64 },
    subscribe: () => () => undefined,
  }), []);
  return h(DockContext.Provider, { value: dock }, children, content ? h('div', { 'data-testid': 'keyboard-action-dock' }, content.node.notice ? h('div', { 'data-testid': 'keyboard-action-dock-notice' }, content.node.notice) : null, content.node.actions) : null);
}

// The docked row, when a block has docked its actions.
export function keyboardActionDock(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-testid="keyboard-action-dock"]');
}

// Ask the block the page last lifted to dock, as the page does when its lift
// could not clear the keyboard.
export async function liftLeavesCovered(): Promise<void> {
  const target = keyboardReveal.reveal.mock.lastCall?.[0] as { onLift?: (clear: boolean) => void } | undefined;
  expect(target?.onLift).toBeTypeOf('function');
  await act(async () => { target!.onLift!(false); });
}

// Screen provides the page's reveal and its keyboard dock to what it holds,
// and only to that.
function Screen(props: ScreenProps) {
  return h(RevealContext.Provider, { value: keyboardReveal }, h(DockHost, null, h(uiStandIn.Screen, props)));
}

export const uiWithRevealScreen = { ...uiStandIn, Screen };

// A field rendered on a page without the app's Screen (a sheet, a card in a
// test), with the page's reveal around it.
export function RevealPage({ children }: { children?: Parameters<typeof uiStandIn.Screen>[0]['children'] }) {
  return h(RevealContext.Provider, { value: keyboardReveal }, h(DockHost, null, children));
}

type ViewProps = Parameters<typeof standIn.View>[0] & { ref?: unknown };
type Measured = { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void };

// Each ref'd View's host box, by the y its stand-in measurement reports, so a
// test can tell which block a reveal target measures.
const hosts: HTMLElement[] = [];
const hostRefs = new Map<(node: Measured | null) => void, (node: HTMLElement | null) => void>();
// A ref that is no function (SendWarning's) gets the box itself, which can be
// measured as on a phone. It is no reveal target, so it has no y of its own.
const boxRefs = new WeakMap<object, (node: HTMLElement | null) => void>();
function boxRef(ref: { current: unknown }) {
  let wrapper = boxRefs.get(ref);
  if (!wrapper) {
    const measured: Measured = { measureInWindow: (measure) => measure(0, 0, 0, 0) };
    wrapper = (node) => { ref.current = node && Object.assign(node, measured); };
    boxRefs.set(ref, wrapper);
  }
  return wrapper;
}
function hostRef(ref: unknown) {
  if (typeof ref !== 'function') return boxRef(ref as { current: unknown });
  const callback = ref as (node: Measured | null) => void;
  let wrapper = hostRefs.get(callback);
  if (!wrapper) {
    wrapper = (node) => {
      if (!node) {
        callback(null);
        return;
      }
      if (!hosts.includes(node)) hosts.push(node);
      callback({ measureInWindow: (measure) => measure(0, hosts.indexOf(node), 0, 0) });
    };
    hostRefs.set(callback, wrapper);
  }
  return wrapper;
}

function View({ ref, ...props }: ViewProps) {
  return ref ? h('div', { ref: hostRef(ref), 'data-reveal-block': '' }, h(standIn.View, props)) : h(standIn.View, props);
}

export const reactNativeWithRevealBlocks = { ...standIn, View };

// React Native rebinds its callback ref after a text change updates the
// native event count, while the actual input remains focused.
const nativeField: RevealTarget = { measureInWindow: (callback) => callback(0, 0, 0, 0) };
export function TextInputWithChangingRef({ ref, ...props }: Parameters<typeof standIn.TextInput>[0] & {
  ref?: (node: RevealTarget | null) => void;
}) {
  const value = props.value;
  useLayoutEffect(() => {
    ref?.(nativeField);
    return () => { ref?.(null); };
  }, [ref, value]);
  return h(standIn.TextInput, props);
}

// Hands the host field to the screen's own ref, measured as nativeField is, so
// a screen that moves focus to a field really does.
export function TextInputWithFieldRef({ ref, ...props }: Parameters<typeof standIn.TextInput>[0] & {
  ref?: (node: (HTMLElement & RevealTarget) | null) => void;
}) {
  const fieldRef = useCallback((node: HTMLElement | null) => {
    ref?.(node && Object.assign(node, nativeField, { isFocused: () => document.activeElement === node }));
  }, [ref]);
  return h(standIn.TextInput, { ...props, fieldRef });
}

export function resetKeyboardReveal(): void {
  keyboardReveal.reveal.mockClear();
  keyboardReveal.release.mockClear();
  keyboardReveal.bringIntoView.mockClear();
}

// The host box of the block the latest reveal target measures.
export function lastRevealedBlock(): HTMLElement {
  const target = keyboardReveal.reveal.mock.lastCall?.[0] as Measured | undefined;
  expect(target).toBeTruthy();
  let index = -1;
  target!.measureInWindow((_x, y) => { index = y; });
  const block = hosts[index];
  expect(block).toBeInstanceOf(HTMLElement);
  return block!;
}

// The target the page was last asked to lift, as release must name it.
export function lastRevealTarget(): unknown {
  return keyboardReveal.reveal.mock.lastCall?.[0];
}

export async function focusField(field: HTMLElement): Promise<void> {
  await act(async () => { field.focus(); });
}

export async function blurField(field: HTMLElement): Promise<void> {
  await act(async () => { field.blur(); });
}
