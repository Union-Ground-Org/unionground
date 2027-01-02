import { createContext, createElement, useContext, type PropsWithChildren } from 'react';

import { hatPillPlacementForPath } from './chromeGeometry';

// The store demo's labelled Exit demo on a tab root
// (UX-UNIONGROUND-NATIVE-STORE-DEMO-EXIT-PILL-COVERS-THE-SAVED-GUIDES-TITLE-20261130;
// #11072). Its 48pt tap band runs 20pt past the content start line,
// and a tap there ends the demo, so while it is drawn a tab root's content,
// and Home's two drawers, start below the band, on the line a pushed screen's
// content starts on.
//
// The root layout decides it in the same render that draws Exit demo, from
// the same placement and pathname, and hands it down as context. The overlay
// and the inset under it therefore always change in one commit, so no frame
// draws the band over content still at the old line (#11072).
const TabRootExitBandContext = createContext(false);

/** True when the floating Exit demo is drawn in its labelled, tab-root form. */
export function tabRootExitBandShown(demoExit: string, pathname: string | null | undefined): boolean {
  return demoExit === 'floating' && hatPillPlacementForPath(pathname) === 'floating';
}

export function TabRootExitBandProvider({ shown, children }: PropsWithChildren<{ shown: boolean }>) {
  return createElement(TabRootExitBandContext.Provider, { value: shown }, children);
}

export function useTabRootExitBand(): boolean {
  return useContext(TabRootExitBandContext);
}
