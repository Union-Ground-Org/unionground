// Button system B: one formal set for the phone apps and the website, through
// named role tokens: green primary, green-edged secondary with no tinted fill,
// underlined tertiary, red-edged destructive, one 10 corner; a disabled button
// has a dashed pale edge, a grey label and its reason written under it.
// Screens name the role, never a colour, so a later change is one edit here.

import { createContext, createElement, type PropsWithChildren } from 'react';

import palette from './palette.json';

export type ButtonRole = 'primary' | 'secondary' | 'tertiary' | 'destructive' | 'destructiveConfirm';

export type ButtonRoleTokens = {
  /** The resting fill; the tertiary role draws none ('transparent'). */
  readonly fill: string;
  /** The edge colour; drawn only when `edgeStyle` is not 'none'. */
  readonly edge: string;
  readonly label: string;
  /** The fill while a finger is down. */
  readonly fillPressed: string;
  readonly edgeStyle: 'solid' | 'none';
  /** Tertiary only: its words are underlined. */
  readonly underline: boolean;
};

export type DisabledButtonTokens = {
  readonly fill: string;
  readonly edge: string;
  readonly label: string;
  readonly edgeStyle: 'dashed';
};

export type ButtonSystem = Readonly<Record<ButtonRole, ButtonRoleTokens>> & {
  readonly disabled: DisabledButtonTokens;
  readonly radius: 10;
  readonly minHeight: 48;
  readonly edgeWidth: 1.5;
  readonly reasonColor: string;
};

// The roles draw in this edition's own palette (palette.json); no colour is
// written here.
const BASE = palette['union-ground'];
const GREEN = BASE.primary;
const PINE = BASE.foreground;
const ON_GREEN = BASE.primaryForeground;
const WHITE = BASE.card;
const FILL_2 = BASE.muted;
const TINT = BASE.secondary;
const DANGER = BASE.destructive;
const DANGER_SOFT = BASE.muted;
const INK_2 = BASE.mutedForeground;
const INK_3 = BASE.quietForeground;
const INK_4 = BASE.border;

export const button: ButtonSystem = {
  primary: { fill: GREEN, edge: GREEN, label: ON_GREEN, fillPressed: PINE, edgeStyle: 'solid', underline: false },
  secondary: { fill: WHITE, edge: GREEN, label: GREEN, fillPressed: FILL_2, edgeStyle: 'solid', underline: false },
  tertiary: { fill: 'transparent', edge: 'transparent', label: GREEN, fillPressed: TINT, edgeStyle: 'none', underline: true },
  destructive: { fill: WHITE, edge: DANGER, label: DANGER, fillPressed: DANGER_SOFT, edgeStyle: 'solid', underline: false },
  destructiveConfirm: { fill: DANGER, edge: DANGER, label: ON_GREEN, fillPressed: DANGER, edgeStyle: 'solid', underline: false },
  disabled: { fill: WHITE, edge: INK_4, label: INK_3, edgeStyle: 'dashed' },
  radius: 10,
  minHeight: 48,
  edgeWidth: 1.5,
  /** The line under a disabled button that says what enables it. */
  reasonColor: INK_2,
};

/** One palette is ever drawn, so every screen reads the same table. */
export function resolveButtonSystem(_theme?: unknown): ButtonSystem {
  return button;
}

/** Design call 18c: beige is an information surface (a summary card, a current-item chip), never a button. */
export function informationSurface(theme: { readonly muted: string }): string {
  return theme.muted;
}

/**
 * Record #13874, the signed-in phone areas that take System B a route at a
 * time (area 12: Cases, Forms and Messages): true under an area's route, where the shared Button draws these roles as
 * it does on the signed-out screens. Only the Button reads it, so the
 * screen's cards, gutters and vendor controls keep their own shapes, and a
 * choice (a selected or radio Button) keeps its separate treatment, as area
 * 11 scopes the same opt-in to each control.
 */
export const SystemBButtonsContext = createContext(false);

/** Record #13874: the Buttons under this take System B's roles on a signed-in screen. */
export function SystemBButtons({ children, enabled = true }: PropsWithChildren<{ enabled?: boolean }>) {
  return createElement(SystemBButtonsContext.Provider, { value: enabled }, children);
}
