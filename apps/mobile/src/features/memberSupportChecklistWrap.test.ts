import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evenChipColumns, longChipColumns } from '../lib/lineBreaks';
import { longestWordLength } from '../lib/homeSummaryLayout';
import { fittedChipGrid, WORD_FIT_GLYPH_EM } from '../lib/wordFit';

// BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780, findings
// ios-member-128 and android-member-138): a one-line emergency checklist step
// ("Ask whether the meeting could lead to discipline.") kept its full width
// beside the step marker and ran past the card's right border on both phones.
// The step words now take the width left beside the marker and wrap there.
const screen = readFileSync(new URL('./MemberSupportScreen.tsx', import.meta.url), 'utf8');

describe('Worker support emergency checklist steps', () => {
  it('wrap the step words inside the step card', () => {
    // #12816 (ios-advisor-333): the marker is the shared check box, and the step number leads the words.
    expect(screen).toContain('<StepMark done={steps.includes(index)} /><Body style={styles.checkText}>{`${index + 1}. ${catalogLabel(step)}`}</Body></Pressable>)}');
    expect(screen).toContain('checkText: { flex: 1, flexShrink: 1, minWidth: 0 },');
    expect(screen).not.toContain('</Text><Body>{catalogLabel(step)}</Body>');
  });
});

// The look at the handoff form of December 24, 2026, Android, Spanish, largest text.
describe('Worker support tabs', () => {
  const tabs = ['Derechos de emergencia', 'Adaptaciones', 'Contacto con RR. HH.', 'Incorporación', 'Mentoría', 'Traspasos'];
  it.each([[360, 2], [411, 2], [390, 3.571]])('keep every word whole on a %s-point screen at text %s', (screenWidth, fontScale) => {
    const rowWidth = screenWidth - 32;
    const { columns, multiplier } = fittedChipGrid(tabs, evenChipColumns(tabs) ?? longChipColumns(tabs), { rowWidth, gap: 8, padding: 12, fontSize: 14, fontScale });
    const line = (rowWidth - ((columns ?? 1) - 1) * 8) / (columns ?? 1) - 24;
    expect(longestWordLength(tabs) * WORD_FIT_GLYPH_EM.body * 14 * (multiplier ?? fontScale)).toBeLessThanOrEqual(line + 0.001);
  });
  it('leave the ordinary text size alone', () => {
    expect(fittedChipGrid(tabs, evenChipColumns(tabs) ?? longChipColumns(tabs), { rowWidth: 379, gap: 8, padding: 12, fontSize: 14, fontScale: 1 }).multiplier).toBeNull();
  });
  it('are measured and drawn at the fitted size', () => {
    expect(screen).toContain('onLayout={tabChips.onLayout}');
    expect(screen).toContain('style={[styles.tabLabel, tabChips.fitted,');
  });
});
