import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import palette from './palette.json';
import {
  SIGNED_OUT_CARD_INSET,
  SIGNED_OUT_CARD_RADIUS,
  SIGNED_OUT_COLUMN_MAX_WIDTH,
  SIGNED_OUT_CONTROL_RADIUS,
  SIGNED_OUT_SIDE_MARGIN,
  signedOutColumnWidth,
  signedOutGutter,
} from './signedOutLayout';
import { button, informationSurface, resolveButtonSystem } from './buttonSystem';
import { contrastRatio } from './contrast';

// Tooling ledger 1307: the phone's
// signed-out screens.
const read = (path: string) => readFileSync(fileURLToPath(new NodeURL(path, import.meta.url)), 'utf8');

describe('the signed-out layout rules', () => {
  // The package's kit/brand/theme/tokens.json radius.control and radius.card.
  it('takes the promo package radius scale for controls and cards', () => {
    expect(SIGNED_OUT_CONTROL_RADIUS).toBe(10);
    expect(SIGNED_OUT_CARD_RADIUS).toBe(16);
    expect(SIGNED_OUT_CARD_INSET).toBe(16);
    expect(SIGNED_OUT_COLUMN_MAX_WIDTH).toBe(320);
    expect(SIGNED_OUT_SIDE_MARGIN).toBe(20);
  });

  it.each([
    [320, 20, 280],
    [360, 20, 320],
    [375, 27, 320],
    [390, 35, 320],
    [412, 46, 320],
    [430, 55, 320],
    [768, 224, 320],
  ])('keeps at least 20 on each side and centres the 320 column on a %s-wide window', (width, gutter, column) => {
    expect(signedOutGutter(width)).toBe(gutter);
    expect(signedOutColumnWidth(width)).toBe(column);
    expect(gutter).toBeGreaterThanOrEqual(SIGNED_OUT_SIDE_MARGIN);
  });

  it('falls back to the side margin when the width is unknown', () => {
    expect(signedOutGutter(Number.NaN)).toBe(SIGNED_OUT_SIDE_MARGIN);
    expect(signedOutGutter(0)).toBe(SIGNED_OUT_SIDE_MARGIN);
  });
});

// Button system B.
describe('button system B role tokens', () => {

  it('rests no button on a tinted or beige fill, and keeps beige an information surface', () => {
    const tinted = new Set(['#dce9e2', '#cfe0d8', '#ebe7dc', palette['union-ground'].muted.toLowerCase(), palette['union-ground'].secondary.toLowerCase()]);
    for (const role of [button.primary, button.secondary, button.tertiary, button.destructive, button.destructiveConfirm, button.disabled]) {
      expect(tinted.has(role.fill)).toBe(false);
    }
    expect(informationSurface(palette['union-ground'])).toBe(palette['union-ground'].muted);
  });

  it('passes AA for every label and 3:1 for every edge, on white and on the canvas', () => {
    const canvas = palette['union-ground'].background;
    for (const role of [button.primary, button.secondary, button.destructive, button.destructiveConfirm]) {
      expect(contrastRatio(role.label, role.fill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(role.label, role.fillPressed)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(role.edge, '#ffffff')).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(role.edge, canvas)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(button.tertiary.label, canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(button.tertiary.label, button.tertiary.fillPressed)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(button.disabled.label, button.disabled.fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(button.reasonColor, canvas)).toBeGreaterThanOrEqual(4.5);
  });
});
