import { createContext, useContext, type ReactNode, type RefObject } from 'react';

// #11096: the keyboard action dock's context, apart from its drawing
// (KeyboardActionDock.tsx), so the reveal hook can read it without loading
// any view code. Outside a Screen there is no dock and nothing is shown.

export type DockEvent = 'height' | 'hidden';

// A docked block's actions, and the notice that goes with them (a refusal,
// or a warning such as "saving it again may add it twice"), which would
// otherwise sit in the page under the dock (#11098).
export type DockContent = { actions: ReactNode; notice?: ReactNode };

export type KeyboardDock = {
  // Show this owner's actions on the keyboard (null takes them down).
  show: (owner: object, content: DockContent | null) => void;
  // The docked row's height, for the page to keep the field above it.
  heightRef: RefObject<number>;
  // Told when the docked row's height changes ('height') and when the
  // keyboard goes down ('hidden'), which also takes the row down, even while
  // the field keeps its focus (Android Back; #11098).
  subscribe: (listener: (event: DockEvent) => void) => () => void;
};

export const NO_DOCK: KeyboardDock = {
  show: () => undefined,
  heightRef: { current: 0 },
  subscribe: () => () => undefined,
};
export const DockContext = createContext<KeyboardDock>(NO_DOCK);

export function useKeyboardDock(): KeyboardDock {
  return useContext(DockContext);
}
