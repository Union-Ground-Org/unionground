// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570),
// replacing the #12865 check on the List and Board switch that used to sit on
// the page: no switch sits on My work itself (W7 and W9). One Display button
// opens the Display sheet, which holds List or Board and the list's other
// choices, kept per person.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const work = readFileSync(join(__dirname, 'WorkScreen.tsx'), 'utf8');

describe('My work and its Display sheet', () => {
  it('draws no view switch on the page', () => {
    expect(work).not.toContain('viewSeg');
    expect(work).not.toContain('accessibilityRole="tablist"');
    expect(work).not.toMatch(/setView\(/u);
  });

  it('opens the Display sheet from one Display button and gives focus back to it', () => {
    expect(work).toMatch(/<Button\s+label=\{t\('Display'\)\}[\s\S]*?focusRef=\{displayButton\}[\s\S]*?onPress=\{\(\) => setDisplayOpen\(true\)\}/u);
    expect(work).toMatch(/<DisplaySheet\s+open=\{displayOpen\}[\s\S]*?returnFocusRef=\{displayButton\}[\s\S]*?spec=\{workDisplaySpec\}/u);
  });

  it('keeps the choice per person', () => {
    expect(work).toContain('useDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, session?.user.id)');
  });
});
