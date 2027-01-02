// UX-UNIONGROUND-AUDIT-APPS-TEXT-WRAP-AWKWARD-20261207 (#12874, area 2): the
// rights lesson's three content-width actions wrapped into a two-and-one cluster
// with the filled Mark complete in the middle (ios-member-124, ios-steward-198).
// They now stack at full width, the main action first.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const screens = readFileSync(join(__dirname, 'LiveLivedInScreens.tsx'), 'utf8');

describe('rights lesson actions', () => {
  it('stack in one full-width column instead of wrapping in a row', () => {
    expect(screens).toContain("lessonActions: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.sm },");
    const card = screens.slice(screens.indexOf('if (readerLesson)'));
    expect(card).toContain('<View style={styles.lessonActions}>');
    expect(card).not.toContain('<View style={styles.actions}><Button label={t("Read lesson")}');
  });

  it('keeps the committee member action after the reader, with no whole-guide completion button', () => {
    const reader = screens.slice(screens.indexOf('if (readerLesson)'), screens.indexOf('if (selectedArticle)'));
    expect(reader.indexOf('<View style={styles.lessonActions}>')).toBeGreaterThan(reader.indexOf('<RightsReadingSections'));
    expect(reader).toContain("'Practice a committee member request'");
    expect(screens).not.toContain('t("Mark complete")');
  });
});
