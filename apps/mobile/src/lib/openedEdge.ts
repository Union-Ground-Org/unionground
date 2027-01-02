import { createContext } from 'react';

import type { MoreChoice } from './moreMenu';
import { minimumTouchTarget as target, spacing } from '../theme/tokens';

// A conversation, channel, task
// or case keeps the four tabs on the side edge of an iPhone Duo or an open
// Android foldable, with Add, More and Back above them. On an ordinary phone
// the add choices are in the screen's More.

/** The routes that keep the edge, and the tab each belongs to when no tab opened it. */
export const OPENED_ROUTES: Readonly<Record<string, 'messages' | 'work'>> = {
  'conversation/[id]': 'messages', 'peer-conversation/[id]': 'messages', 'channel/[id]': 'messages', 'task-conversation/[id]': 'messages',
  'task/[id]': 'work', 'issue/[id]': 'work',
};

/** Whether a path such as /channel/abc is one of those screens, for the DEMO pill outside the stack. */
export function openedPath(pathname: string | null | undefined): boolean {
  const [, route, id] = (pathname ?? '').split('/');
  return Boolean(id) && `${route}/[id]` in OPENED_ROUTES;
}

/** What the pinned header hands to the edge; `run` reads the latest handlers. */
export type OpenedControls = { backLabel: string | null; more: boolean; moreBusy: boolean; run: (control: 'back' | 'more') => void };

export type OpenedEdge = {
  /** What the person may add from here. */
  add: readonly MoreChoice[];
  /** The edge holds Add and More, so the header draws no More. */
  tools: boolean;
  /** The edge holds Back, so the header draws none. */
  back: boolean;
  publish: (controls: OpenedControls | null) => void;
  /** Opens a menu of choices the platform's own menu can hold. */
  menu: (choices: readonly MoreChoice[]) => void;
};

/** Null on every screen that is not one of the opened screens above. */
export const OpenedEdgeContext = createContext<OpenedEdge | null>(null);

/** Room an open Android foldable's column takes from an opened screen (ReadingPanes). */
export const EdgeReserve = createContext(0);

const stride = target + spacing.xs;

/**
 * Which controls fit between the clock and battery and the tabs (or the
 * keyboard). Add and More go together; Back joins them where there is room and
 * otherwise stays at the top left. With too little room for Add and More the
 * header keeps them, as on an ordinary phone.
 */
export function edgeControls(room: number, wants: { add: boolean; more: boolean; back: boolean }) {
  const fits = Math.max(0, Math.floor((room + spacing.xs) / stride));
  const tools = Number(wants.add) + Number(wants.more);
  if (fits < tools) return { tools: false, back: false, height: 0 };
  const back = wants.back && fits > tools;
  const count = tools + Number(back);
  return { tools: true, back, height: count ? count * stride - spacing.xs : 0 };
}
