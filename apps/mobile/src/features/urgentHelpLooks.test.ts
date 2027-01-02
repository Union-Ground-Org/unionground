import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { nativeUiText } from '../lib/nativeUiCopy';

const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');

// Record #12808: urgent help reads as urgent. The My union callout is a card
// with the due stripe, an open steward alert carries the due stripe and its
// time, and the checklist's progress and alert state are pills.
describe('urgent help looks', () => {

  it('marks an open committee member alert and the checklist state with pills', () => {
    const support = read('MemberSupportScreen.tsx');
    // Record 15838: the cards are their own part, used in both places of the page.
    const alerts = read('StewardAlertResponses.tsx');
    expect(alerts).toContain('<Card key={alertPairKey(entry)} accent={theme.statusDue}>');
    expect(alerts).toContain("<StatusPill label={t('Alerted {when}', { when: alertedWhen })} tone=\"due\" />");
    expect(support).toContain("<StatusPill label={t('Committee alerted')} tone=\"due\" />");
    expect(support).toContain("<StatusPill label={t('Alert resolved')} tone=\"ok\" />");
  });

  it('words the new pills in Spanish', () => {
    const es = nativeUiText('es');
    expect(es('{checked} of {total} steps checked', { checked: 3, total: 4 })).toBe('3 de 4 pasos marcados');
    expect(es('Alert resolved')).toBe('Alerta resuelta');
    expect(es('Alerted {when}', { when: '9:14 AM' })).toBe('Alerta enviada: 9:14 AM');
  });
});
