import { createContext, useContext } from 'react';

// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#16478): React Native
// measures a view inside a Modal from the Modal's own top (measureInWindow
// stops there), but gives the keyboard's top edge in the window. An iPhone
// page sheet starts below the clock, so a row placed on the keyboard sat that
// much too low: on the iPhone 14 Pro, Save chart was 59 points down, behind
// the word suggestions. Whatever compares the two takes this off the
// keyboard's edge first. It is 0 on a page and in a full-screen window.
export const SheetTopContext = createContext(0);

export function useSheetTop(): number {
  return useContext(SheetTopContext);
}

type Size = { width: number; height: number };

// An iPhone's page sheet is as wide as the window and ends at its bottom, so
// the height it lacks is above it. A narrower sheet floats, and its size does
// not say where: nothing is assumed about it.
export function pageSheetTop(window: Size, sheet: Size | null): number {
  if (!sheet || Math.abs(window.width - sheet.width) > 1) return 0;
  return Math.max(0, window.height - sheet.height);
}
