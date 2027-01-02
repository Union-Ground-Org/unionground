// UX-UNIONGROUND-AUDIT-APPS-COLOUR-OFF-TOKEN-20261207 (#12872): one unread
// colour, the brand pine for the Compass lead, and no dark filled intro pill.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { contrastRatio } from './contrast';
import palette from './palette.json';

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const theme = palette['union-ground'];

describe('palette use on the phone chrome', () => {

  it('leads Home with Ask the Guide in the brand pine, not the brighter Guide green', () => {
    const home = read('app/(tabs)/home.tsx');
    expect(home).toContain('const role = compass ? button.primary : button.secondary');
    expect(home).not.toContain('compass ? theme.compass :');
    expect(home).not.toContain('compass ? theme.compassForeground');
  });

  it('sets the Activity intro on the canvas in page ink, not a dark filled pill', () => {
    const activity = read('app/notifications.tsx');
    expect(activity).toContain('<View style={styles.headerBand}>');
    expect(activity).toContain('[styles.bandSub, { color: theme.mutedForeground }]');
    expect(activity).toContain('headerBand: { gap: spacing.xs },');
    expect(contrastRatio(theme.mutedForeground, theme.background)).toBeGreaterThanOrEqual(4.5);
  });
});
