// UX-UNIONGROUND-AUDIT-APPS-GRID-LAYOUT-UNEVEN-20261207 (#12870): every setting
// on Account sits inside a card. The Biometric re-lock and Product analytics
// switches (ios-steward-002) and the admin's Administration row
// (ios-admin-075) sat bare on the canvas between cards, with a full-bleed
// hairline and an icon outside the cards' inset.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const account = readFileSync(join(__dirname, '../../app/(tabs)/account.tsx'), 'utf8');

function enclosingCard(marker: string) {
  const at = account.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  const open = account.lastIndexOf('<Card>', at);
  const close = account.indexOf('</Card>', open);
  return { open, close, at };
}

describe('Account settings sit in cards', () => {
  it('puts Biometric re-lock and Product analytics in one card, the last row without a divider', () => {
    const biometric = enclosingCard('icon="finger-print-outline"');
    const analytics = enclosingCard('icon="stats-chart-outline"');
    expect(biometric.open).toBe(analytics.open);
    expect(analytics.at).toBeLessThan(analytics.close);
    expect(account.slice(biometric.open, biometric.at)).not.toContain('</Card>');
    expect(account.slice(analytics.at, analytics.close)).toContain('divider={false}');
  });

  it('puts the Administration row in a card', () => {
    const admin = enclosingCard('icon="library-outline"');
    expect(account.slice(admin.open, admin.at)).not.toContain('</Card>');
    expect(account.slice(admin.at, admin.close)).toContain('divider={false}');
  });
});
