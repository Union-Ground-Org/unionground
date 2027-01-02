import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

describe('native screen-reader outcome announcements', () => {
  // #10918: queued on both platforms, with no live region mounted with its
  // words (Android drops one), so each failure is heard once.
  it('announces Home attention failures on iOS and Android alike', () => {
    const home = source('src/features/home/WhatMattersNow.tsx');
    expect(home).toContain("useAccessibilityAnnouncementQueue");
    expect(home).toContain('if (!failed) return undefined;');
    expect(home).toContain('return announceStatus(announcement)');
    expect(home).not.toContain('accessibilityLiveRegion');
  });

  // #13639: the layout is chosen in the shared Display sheet; a failed save
  // is said in the sheet, which queues its words on both platforms, and the
  // screen passes the failure on to it instead of a page notice.
  it('announces Messages layout-save failures on iOS and Android alike', () => {
    const messages = source('app/messages.tsx');
    expect(messages).toContain('onChange={(next) => chooseLayout(next.view)}');
    expect(messages).toContain('      setLayout(previous);\n      throw error;');
    expect(messages).not.toContain('layoutSaveFailed');
    const sheet = source('src/components/DisplaySheet.tsx');
    expect(sheet).toContain('useEffect(() => (failure ? announce(failure) : undefined), [announce, failure]);');
  });
});

describe('Home refusal lines', () => {
  it('uses the shared announcing Notice for mark-read refusals', () => {
    const home = source('src/features/home/HomeTakeoverCards.tsx');
    expect(home).toContain('{failed === `m:${message.id}` ? <Notice>');
    expect(home).toContain('{failed === `b:${broadcast.id}` ? <Notice>');
    expect(home).not.toContain('accessibilityRole="alert">{t(\'That couldn’t be marked read. Try again.\')}</Body>');
  });
});

describe('issue refusal lines', () => {
  it('routes the common case-save refusals through the announcing Notice', () => {
    for (const file of [
      'src/features/CoordinatorCaseWritesCard.tsx',
      'src/features/StewardCaseNoteCard.tsx',
    ]) {
      const cases = source(file);
      expect(cases).toContain('Notice');
      expect(cases).not.toContain('Body accessibilityRole="alert"');
      expect(cases).toContain('Notice accessibilityRole="alert"');
    }
  });
});

// #10918 (#11148): a case card's failed read is spoken when that read
// has its result, never on the Retry press itself, and each press with no
// deadline date is spoken again.
describe('issue card announcements follow each outcome', () => {

  it('remounts the missing-date notice for each press', () => {
    const card = source('src/features/CoordinatorCaseWritesCard.tsx');
    expect(card).toContain("setStatus({ kind: 'deadlineMissing' }); setMissingDatePresses((value) => value + 1);");
    expect(card).toContain('<Notice key={missingDatePresses} accessibilityRole="alert">');
  });
});
