import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
import { mi1Styles } from './mi1Styles';

// BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780, finding
// ios-member-152): on the iPhone Q&A list a long question title pushed the
// status chip past the card edge, so "Replied" showed as "Rep", "Re" or "R".
// The title now takes the room left beside the chip and wraps there; the chip
// keeps its full width; the title fits its longest word at large text sizes.
const source = readFileSync(new URL('./MemberQaScreen.tsx', import.meta.url), 'utf8');
// Each header row runs to the closing tag at its own indentation.
const rows = [...source.matchAll(/\n( +)<View style=\{styles\.row\}>([\s\S]*?)\n\1<\/View>/g)].map((match) => match[2] ?? '');

describe('Q&A card header rows', () => {
  it('gives the title the free width and keeps the chip whole', () => {
    expect(mi1Styles.rowTitle).toMatchObject({ flex: 1, minWidth: 0 });
    expect(mi1Styles.rowChip).toMatchObject({ flexShrink: 0 });
  });

  it('wraps every header title and status chip in those styles', () => {
    const withChip = rows.filter((row) => row.includes('<StatusPill'));
    expect(withChip.length).toBeGreaterThanOrEqual(2);
    for (const row of withChip) {
      // At the largest text sizes the title shrinks until its longest word
      // fits, so it never breaks mid-word beside the chip.
      expect(row).toMatch(/<View style=\{styles\.rowTitle\}><Heading level=\{3\} fitWords>/);
      expect(row).toMatch(/<View style=\{styles\.rowChip\}><StatusPill /);
      expect(row).not.toMatch(/\n\s*<StatusPill /);
    }
  });
});
