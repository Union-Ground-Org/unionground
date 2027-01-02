import { createContext, useContext } from 'react';

// Tooling ledger 1307: the layout of the phone's signed-out
// screens: Welcome, Sign in with its other options, the password reset, the
// legal screens and Saved guides and notes. They replace addendum 9 of Nov 6,
// 2026 (primary 280, brand buttons 260, fields at the full measure);
// `docs/contracts/standards-index.md`, 4.1 Sign-in. Only widths, corners, tints
// and margins change: the Apple, Google, passkey and Union Ground marks stay
// where they are ("i want the brand marks").

/** 18a: fields, buttons and text share one centred column at most this wide. */
export const SIGNED_OUT_COLUMN_MAX_WIDTH = 320;
/** 18d: at least this much on each side on every phone. */
export const SIGNED_OUT_SIDE_MARGIN = 20;
/** 18d: text inside a card starts this far in from the card's edge. */
export const SIGNED_OUT_CARD_INSET = 16;
/**
 * 18b: the promo package's radius scale (kit/brand/theme/tokens.json
 * radius.control and radius.card). Pills stay only for chips and tags.
 */
export const SIGNED_OUT_CONTROL_RADIUS = 10;
export const SIGNED_OUT_CARD_RADIUS = 16;

/**
 * The side padding that keeps content in the column: the 20 margin on a
 * narrow phone, and on a wider phone or a tablet whatever centres the
 * 320 column.
 */
export function signedOutGutter(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return SIGNED_OUT_SIDE_MARGIN;
  return Math.max(SIGNED_OUT_SIDE_MARGIN, Math.floor((availableWidth - SIGNED_OUT_COLUMN_MAX_WIDTH) / 2));
}

/** The column's real width for a window of this width. */
export function signedOutColumnWidth(availableWidth: number): number {
  return Math.max(0, Math.min(SIGNED_OUT_COLUMN_MAX_WIDTH, availableWidth - SIGNED_OUT_SIDE_MARGIN * 2));
}

/** The signed-out layout in force: the side padding that keeps the column. */
export type SignedOutLayoutValue = { readonly gutter: number };

/**
 * Set by each signed-out screen, which measures its own window. The shared
 * Button, Card and Screen read it, so their corners and the page's side
 * padding follow the rules above there and nowhere else.
 */
export const SignedOutLayoutContext = createContext<SignedOutLayoutValue | null>(null);

export function useSignedOutLayout(): boolean {
  return useContext(SignedOutLayoutContext) !== null;
}

/** The signed-out page's side padding, or null outside the signed-out screens. */
export function useSignedOutGutter(): number | null {
  return useContext(SignedOutLayoutContext)?.gutter ?? null;
}
