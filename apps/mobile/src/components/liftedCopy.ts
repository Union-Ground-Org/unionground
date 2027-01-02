import { createContext, useContext } from 'react';

// Ledger 1438: the hold menu draws the pressed message a second time, lifted
// above the dimmed screen. Content that reads or announces on its own (a live
// chart) checks this and draws a still stand-in there, so the copy never
// starts a second read or repeats an announcement.
export const LiftedCopyContext = createContext(false);

export function useLiftedCopy() {
  return useContext(LiftedCopyContext);
}
