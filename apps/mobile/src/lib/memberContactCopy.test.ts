import { expect, it } from 'vitest';
import { organizationAdminStrings as en } from '../../../../src/lib/i18n/locales/en/organizationAdmin.js';
import { organizationAdminStrings as es } from '../../../../src/lib/i18n/locales/es/organizationAdmin.js';
import { adminStrings as adminEn } from '../../../../src/lib/i18n/locales/en/admin.js';
import { adminStrings as adminEs } from '../../../../src/lib/i18n/locales/es/admin.js';
import { memberOperationsImportText } from '../../../../src/lib/i18n/memberOperationsImport.js';
import { isMemberContactKey, memberContactCopy, memberContactText } from './memberContactCopy';

type Words = Readonly<Record<string, string>>;
const PREFIX = 'memberOperations.imports.';
const OWN = new Set(['title', 'limits', 'practice', 'failed', 'refresh']);

it('says the website’s words for one and the same thing, in both languages', () => {
  const shared = Object.keys(en as Words).filter((key) => key.startsWith(PREFIX) && isMemberContactKey(key.slice(PREFIX.length)) && !OWN.has(key.slice(PREFIX.length)));
  expect(shared.length).toBeGreaterThan(60);
  for (const key of shared) {
    const short = key.slice(PREFIX.length);
    if (!isMemberContactKey(short)) continue;
    expect(memberContactCopy[short], short).toEqual([(en as Words)[key], (es as Words)[key]]);
  }
  expect(memberContactCopy['export.note']).toEqual([(adminEn as Words)['admin.command.directoryExportNote'], (adminEs as Words)['admin.command.directoryExportNote']]);
  expect(memberContactCopy['export.action']).toEqual([(adminEn as Words)['admin.command.directoryExport'], (adminEs as Words)['admin.command.directoryExport']]);
  const csvReasons: readonly string[] = [
    'tooManyRows', 'csvEncoding', 'csvQuotes', 'csvCellLimit', 'csvEmpty',
    'csvSizeLimit', 'csvMissingRows', 'csvColumnLimit', 'csvMissingHeader', 'csvDuplicateHeaders',
  ];
  const placeholders = { count: '{count}', max: '{max}', limit: '{limit}' };
  for (const reason of csvReasons) {
    const key = `problem.${reason}`;
    expect(isMemberContactKey(key), key).toBe(true);
    if (isMemberContactKey(key)) {
      expect(memberContactCopy[key], key).toEqual([memberOperationsImportText('en', reason, placeholders), memberOperationsImportText('es', reason, placeholders)]);
    }
  }
});

it('keeps every placeholder in Spanish and leaves none in a shown sentence', () => {
  const names = (text: string) => [...text.matchAll(/\{(\w+)\}/gu)].map((match) => match[1]).sort();
  for (const [key, [english, spanish]] of Object.entries(memberContactCopy)) expect(names(spanish), key).toEqual(names(english));
  expect(memberContactText('en')('rowError', { row: 2, field: 'Phone', message: 'Fix it.' })).toBe('Row 2, Phone: Fix it.');
});
