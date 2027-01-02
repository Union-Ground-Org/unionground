import { createContext, useContext, type PropsWithChildren } from 'react';

// What a pushed screen (PinnedHeaderScreen in PinnedHeader.tsx) hands to the
// scroll surface under it. Kept apart from PinnedHeader.tsx, which draws the
// back control and loads the icon set, so a sheet can step outside the page's
// header without loading either (#9607 unit 2).

export type PinnedHeaderChrome = {
  /** The content start line below the title row (pushedScreenContentInset). */
  contentInset: number;
  /** The words the scroll surface paints at its top (PinnedHeaderTitle.tsx). */
  title: string | null;
  hasBack: boolean;
  /** Show every line of the page title instead of capping it at two (#15973). */
  whole?: boolean;
  onTitleLayout: (height: number) => void;
  /** Move screen-reader focus to the pinned heading slot after an in-place reset. */
  focusHeading?: () => boolean;
};

export const PinnedHeaderContext = createContext<PinnedHeaderChrome | null>(null);

export function usePinnedHeaderChrome(): PinnedHeaderChrome | null {
  return useContext(PinnedHeaderContext);
}

// The name the title row paints and announces for this surface, published so
// the scene below does not paint or say it a second time. Null on a tab root,
// which has no back control and no title row.
export const PinnedHeaderNameContext = createContext<string | null>(null);

export function usePinnedHeaderScreenName(): string | null {
  return useContext(PinnedHeaderNameContext);
}

/**
 * For a sheet opened over a pushed screen (a Modal keeps React context): the
 * Screen inside it is not that screen's page, so it neither paints the page's
 * title, nor starts below the page's title row, nor drops a heading that
 * repeats the page's name.
 */
export function OutsidePinnedHeader({ children }: PropsWithChildren) {
  return (
    <PinnedHeaderContext.Provider value={null}>
      <PinnedHeaderNameContext.Provider value={null}>{children}</PinnedHeaderNameContext.Provider>
    </PinnedHeaderContext.Provider>
  );
}
