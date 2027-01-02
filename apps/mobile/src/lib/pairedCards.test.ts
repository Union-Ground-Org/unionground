import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { spacing } from '../theme/tokens';
import { WIDE_READABLE_MAX_WIDTH as READABLE_PAGE_WIDTH } from './readingSpace';
import { pairedCardsReach } from './pairedCards';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

it('stays in the readable column on an ordinary iPhone and a folded Duo', () => {
  expect(pairedCardsReach(358, 1)).toBe(0);
  expect(pairedCardsReach(390, 1)).toBe(0);
  expect(pairedCardsReach(READABLE_PAGE_WIDTH, 1)).toBe(0);
});

it('reaches out to the safe width on an unfolded Duo, so each card gets at least 320pt', () => {
  const reach = pairedCardsReach(951, 1);
  const readablePadding = Math.floor((951 - READABLE_PAGE_WIDTH) / 2);
  expect(reach).toBe(readablePadding - spacing.lg);
  // The row then spans the page's ordinary side margins, and each cell fits.
  const row = 951 - 2 * readablePadding + 2 * reach;
  expect(row).toBe(951 - 2 * spacing.lg);
  expect(Math.floor((row - spacing.lg) / 2)).toBeGreaterThanOrEqual(320);
});

it('stays in the readable column when the text is too large for two cards', () => {
  expect(pairedCardsReach(951, 1.3)).toBeGreaterThan(0);
  expect(pairedCardsReach(951, 1.5)).toBe(0);
});

it('keeps Settings and My campaign on one reading order: each paired group is an adjacent run of independent cards', () => {
  const account = source('../../app/(tabs)/account.tsx');
  expect(account).toMatch(/<PairedCards>\s*<NativeLearningPeriodCard \/>\s*<\/PairedCards>\s*<NativePlatformAnnouncements settings \/>/);
  expect(account).toMatch(/<PairedCards>\s*<HapticPreferencesCard \/>[\s\S]*?<\/PairedCards>/);
  // The profile form, the security block and the rows below stay in the readable single column.
  const profileForm = account.indexOf('<Heading level={2}>{t("Profile")}</Heading>');
  const groups = [...account.matchAll(/<PairedCards>[\s\S]*?<\/PairedCards>/g)];
  expect(groups.every((group) => profileForm < group.index! || profileForm > group.index! + group[0].length)).toBe(true);
  expect(account).not.toContain('wideLayout="full"');
  const union = source('../../app/(tabs)/campaign.tsx');
  expect(union).toMatch(/<PairedCards>\s*<ChapterLeadershipCard \/>\s*<MemberLocalProfileCard \/>\s*<MemberInvitationCard \/>\s*<\/PairedCards>/);
});
