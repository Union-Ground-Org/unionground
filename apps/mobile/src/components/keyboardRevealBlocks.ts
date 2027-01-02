import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import type { TextInput, View } from 'react-native';

import { minimumTouchTarget } from '../theme/tokens';
import { NO_DOCK, useKeyboardDock, type KeyboardDock } from './keyboardDockContext';
import { useRevealAboveKeyboard, type KeyboardReveal, type RevealTarget } from './ScreenKeyboardReveal';

// UX-UNIONGROUND-NATIVE-CHAPTER-TASKS-KEYBOARD-COVERS-SAVE-CURRENT-FILTER-20261130:
// iOS scrolls only a focused field above the keyboard, never the button under
// it, so on Chapter tasks Save current filter sat behind the keyboard once
// #10653 put the limit line and counter between the name and the button, and
// a tap there typed a space into the name. A block is a View holding a field
// and the action that goes with it: the field's focus lifts the whole block
// through the page's ScreenKeyboardReveal, and the block lifts again when it
// grows while the field is focused (a counter, a refusal, a rename's Cancel).
//
// One hook serves every block on a screen, keyed, so a list (one check-in row
// per meeting) needs no component per row and the field stays a direct child.
//
// The page's reveal is a context that Screen provides to its children, so a
// component inside a Screen calls useKeyboardRevealBlocks. A component that
// renders the Screen itself sits above that provider and would get the inert
// default (#11076): it calls useScreenKeyboardRevealBlocks and renders
// the relay it returns inside its Screen, which hands the page's reveal up.
//
// UX-UNIONGROUND-NATIVE-LARGEST-TEXT-SHORT-IPHONE-ACTION-STAYS-UNDER-KEYBOARD-20261130:
// when a lift still leaves the buttons of a block that asked to dock
// (block(key, { dock: true })) under the keyboard, the block is `docked`: it renders its actions in DockedActions, which Screen shows on
// the keyboard's top edge, and the page then keeps only the field's last rows
// in view above that row. A docked block stays docked until its field blurs
// or the keyboard goes down.

export type RevealFieldFocus = { ref: (node: TextInput | null) => void; onFocus: () => void; onBlur: () => void };
export type RevealBlockProps = { ref: (node: View | null) => void; collapsable: false; onLayout: () => void };
// Spread on the block's own buttons: hidden from VoiceOver and TalkBack while
// the same actions are docked on the keyboard, so each is announced once.
export type DockedAccessibility = { accessibilityElementsHidden: boolean; importantForAccessibility: 'auto' | 'no-hide-descendants' };
export type RevealBlock = {
  block: RevealBlockProps;
  field: RevealFieldFocus;
  fieldFor: (name: string) => RevealFieldFocus;
  docked: boolean;
  /** The named field with focus while this block is docked. */
  dockedField: string | null;
  hiddenWhileDocked: DockedAccessibility;
};
type RevealHandles = Pick<RevealBlock, 'block' | 'field' | 'fieldFor'>;
// `dock`: the block renders its actions in DockedActions (or ActionsWithDock),
// so when a lift cannot clear them they dock on the keyboard. Without it the
// block only lifts, measured whole.
export type RevealBlockOptions = { dock?: boolean };

const INERT: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView: (_target, then) => { then?.(); } };
const SHOWN: DockedAccessibility = { accessibilityElementsHidden: false, importantForAccessibility: 'auto' };
const HIDDEN: DockedAccessibility = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };

// When a block is taller than the room between the page's top line and the
// keyboard, the page may lift it until only the field's last rows stay below
// that line, so its action can still clear the keyboard: up to two touch rows
// of the field stay in view (all of a single-line field, even at the largest
// text size, and the last lines of a tall one).
export const REVEAL_FIELD_KEPT = minimumTouchTarget * 2;

type Measure = Parameters<RevealTarget['measureInWindow']>[0];
type Frame = { y: number; height: number };

// The block as the page measures it: its own frame, with its top moved down to
// the field's kept rows when the block starts above them.
export function liftedFrame(block: Frame, field: Frame | null): Frame {
  if (!field) return block;
  const bottom = block.y + block.height;
  const keptTop = field.y + field.height - Math.min(field.height, REVEAL_FIELD_KEPT);
  const top = Math.min(Math.max(block.y, keptTop), bottom);
  return { y: top, height: bottom - top };
}

// A docked block as the page measures it: the field's kept rows, with room
// under them for the row docked on the keyboard.
export function dockedFrame(block: Frame, field: Frame | null, dockHeight: number): Frame {
  const kept = field ?? { y: block.y, height: Math.min(block.height, REVEAL_FIELD_KEPT) };
  const keptHeight = Math.min(kept.height, REVEAL_FIELD_KEPT);
  return { y: kept.y + kept.height - keptHeight, height: keptHeight + dockHeight };
}

function useRevealBlocksFrom(source: RefObject<KeyboardReveal>, dock: RefObject<KeyboardDock>): (key: string, options?: RevealBlockOptions) => RevealBlock {
  const blocks = useRef(new Map<string, View>());
  // The block whose field has focus and the target it revealed: on unmount
  // the nodes are gone from the maps before the release that names it.
  const revealed = useRef<{ key: string; target: RevealTarget; field: RefObject<TextInput | null>; fieldName: string | null } | null>(null);
  const handles = useRef(new Map<string, RevealHandles>());
  const [docked, setDocked] = useState<{ key: string; fieldName: string | null } | null>(null);
  const dockedKey = useRef<string | null>(null);
  const undock = useCallback(() => {
    if (dockedKey.current === null) return;
    dockedKey.current = null;
    setDocked(null);
  }, []);
  useEffect(() => () => {
    const current = revealed.current;
    revealed.current = null;
    if (current) source.current.release(current.target);
  }, [source]);
  // The docked row's height arrives after it lays out: lift the field above
  // it. When the keyboard goes down the row goes too, so the block gives its
  // actions back to the page at once, even if its field keeps focus (Android
  // Back). It stays tracked, so the next keyboard lifts it and, if the lift
  // still cannot clear it, docks it again (#11098).
  useEffect(() => dock.current.subscribe((event) => {
    const current = revealed.current;
    if (event === 'hidden') {
      undock();
      return;
    }
    if (current && current.key === dockedKey.current) source.current.reveal(current.target);
  }), [dock, source, undock]);
  // Blocks that render their actions in DockedActions (block(key, { dock: true })).
  // Every other block keeps lifting whole (#11098).
  const dockable = useRef(new Set<string>());
  const handleFor = useCallback((key: string): RevealHandles => {
    const cached = handles.current.get(key);
    if (cached) return cached;
    // One target per key, so the page's release recognizes it.
    const target: RevealTarget = {
      measureInWindow: (callback: Measure) => {
        const block = blocks.current.get(key);
        if (!block) return;
        block.measureInWindow((x, y, width, height) => {
          const answer = (field: Frame | null) => {
            // Until the docked row has laid out, the block still lifts
            // whole; the row's height then re-lifts it (#11098).
            const dockHeight = dock.current.heightRef.current ?? 0;
            const frame = dockedKey.current === key && dockHeight > 0
              ? dockedFrame({ y, height }, field, dockHeight)
              : liftedFrame({ y, height }, field);
            callback(x, frame.y, width, frame.height);
          };
          const focused = revealed.current;
          const field = focused?.key === key ? focused.field.current : null;
          if (!field) {
            answer(null);
            return;
          }
          field.measureInWindow((_fx, fieldY, _fw, fieldHeight) => answer({ y: fieldY, height: fieldHeight }));
        });
      },
      onLift: (clear) => {
        const current = revealed.current;
        if (clear || !dockable.current.has(key) || current?.key !== key || dockedKey.current === key) return;
        dockedKey.current = key;
        setDocked({ key, fieldName: current.fieldName });
      },
    };
    const releaseIfRevealed = () => {
      const current = revealed.current;
      if (current?.key !== key) return;
      revealed.current = null;
      if (dockedKey.current === key) undock();
      source.current.release(current.target);
    };
    const newField = (name: string | null = null): RevealFieldFocus => {
      const field: RefObject<TextInput | null> = { current: null };
      const releaseField = () => {
        if (revealed.current?.field === field) releaseIfRevealed();
      };
      return {
        ref: (node) => {
          field.current = node;
          // React Native rebinds the input ref when typing updates its native
          // event count. Keep the existing focus through that commit if the
          // same input attaches again. A real detach still releases the block.
          if (!node) queueMicrotask(() => {
            if (!field.current) releaseField();
          });
        },
        onFocus: () => {
          if (!blocks.current.has(key)) return;
          if (dockedKey.current !== null && dockedKey.current !== key) undock();
          if (dockedKey.current === key && revealed.current?.fieldName !== name) {
            setDocked({ key, fieldName: name });
          }
          revealed.current = { key, target, field, fieldName: name };
          source.current.reveal(target);
        },
        onBlur: releaseField,
      };
    };
    const namedFields = new Map<string, RevealFieldFocus>();
    const handle: RevealHandles = {
      block: {
        // Stable per key, so React calls it with null only when the block
        // unmounts; a block that leaves with a field focused stops lifting.
        ref: (node) => {
          if (node) {
            blocks.current.set(key, node);
            return;
          }
          blocks.current.delete(key);
          releaseIfRevealed();
        },
        collapsable: false,
        onLayout: () => {
          if (revealed.current?.key === key) source.current.reveal(target);
        },
      },
      field: newField(),
      fieldFor: (name) => {
        const existing = namedFields.get(name);
        if (existing) return existing;
        const field = newField(name);
        namedFields.set(name, field);
        return field;
      },
    };
    handles.current.set(key, handle);
    return handle;
  }, [dock, source, undock]);
  return useCallback((key: string, options?: RevealBlockOptions) => {
    if (options?.dock) dockable.current.add(key);
    else dockable.current.delete(key);
    const isDocked = docked?.key === key;
    return { ...handleFor(key), docked: isDocked, dockedField: isDocked ? docked.fieldName : null, hiddenWhileDocked: isDocked ? HIDDEN : SHOWN };
  }, [docked, handleFor]);
}

// For a component inside a Screen (a card, a panel, a row).
export function useKeyboardRevealBlocks(): (key: string, options?: RevealBlockOptions) => RevealBlock {
  const keyboardReveal = useRevealAboveKeyboard();
  const keyboardDock = useKeyboardDock();
  const source = useRef(keyboardReveal);
  source.current = keyboardReveal;
  const dock = useRef(keyboardDock);
  dock.current = keyboardDock;
  return useRevealBlocksFrom(source, dock);
}

function RevealRelay({ into, dockInto }: { into: RefObject<KeyboardReveal>; dockInto: RefObject<KeyboardDock> }) {
  const keyboardReveal = useRevealAboveKeyboard();
  const keyboardDock = useKeyboardDock();
  useLayoutEffect(() => {
    into.current = keyboardReveal;
    dockInto.current = keyboardDock;
    return () => {
      into.current = INERT;
      dockInto.current = NO_DOCK;
    };
  }, [into, dockInto, keyboardReveal, keyboardDock]);
  return null;
}

// For the component that renders the Screen: render `relay` inside it.
export function useScreenKeyboardRevealBlocks(): { block: (key: string, options?: RevealBlockOptions) => RevealBlock; relay: ReactElement } {
  const source = useRef<KeyboardReveal>(INERT);
  const dock = useRef<KeyboardDock>(NO_DOCK);
  const block = useRevealBlocksFrom(source, dock);
  const relay = useMemo(() => createElement(RevealRelay, { into: source, dockInto: dock }), []);
  return { block, relay };
}
