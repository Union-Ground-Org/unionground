import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rowNameRoom } from '../lib/lineBreaks';

// The walk through the Android app of December 23, 2026: in Spanish the six
// measures read "Apoyo Para Delegados/As", and at the largest text size the
// chapter's name was cut ("Service Coordina.") beside its score. Styles are not
// drawn by the test renderer, so this reads the source.
const source = readFileSync(new URL('./FeatureScreen.tsx', import.meta.url), 'utf8');
const style = (name: string) => new RegExp(`^  ${name}: \\{.*$`, 'mu').exec(source)?.[0] ?? '';

describe('campaign health rows', () => {
  it('draws a measure as the catalogue writes it', () => {
    expect(style('driverLabel')).toContain('fontSize');
    expect(style('driverLabel')).not.toContain('textTransform');
  });

  it('never asks for more room than the row has', () => {
    expect(rowNameRoom(1, 268)).toBe(130);
    expect(rowNameRoom(2, 268)).toBe(260);
    // A 320-point Android screen at its largest text, and a 390-point iPhone at AX5.
    expect(rowNameRoom(2, 228)).toBe(228);
    expect(rowNameRoom(3.571, 298)).toBe(298);
  });

  it("gives a campaign's name the whole line where its score has no room beside it", () => {
    expect(style('healthPortfolioRow')).toContain("flexWrap: 'wrap'");
    expect(style('healthPortfolioName')).toContain("maxWidth: '100%'");
    expect(source).toContain('minWidth: rowNameRoom(textScale, pageWidth - HEALTH_ROW_INSET)');
    expect(source).not.toMatch(/styles\.healthPortfolioName[^\n]*numberOfLines/u);
  });
});
