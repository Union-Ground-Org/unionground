import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

// After a failed session read a form's held work stays back until the person
// refreshes; nothing reads again by itself. So every form on the shared draft
// hook must say it with Try again, or stand on a page that says it once.
const root = resolve(process.cwd());
const ON_THE_CASE_PAGE = [
  'src/features/CoordinatorCaseWritesCard.tsx', 'src/features/CoordinatorStaffCaseTools.tsx',
  'src/features/MemberCaseActions.tsx', 'src/features/StaffCaseWorkflowTools.tsx', 'src/features/StewardCaseNoteCard.tsx',
];
// Its own access check closes the whole form first, with Refresh.
const SAYS_IT_ANOTHER_WAY = ['src/features/StaffCaseIntake.tsx'];

it('every form with kept words says when they could not be checked', () => {
  const silent = ['src', 'app'].flatMap((folder) => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).map((name) => join(root, folder, name)))
    .filter((name) => /\.tsx$/u.test(name) && !name.includes('.test.'))
    .filter((name) => {
      const source = readFileSync(name, 'utf8');
      return /use(?:Rebased)?RetainedDraft[<(]/u.test(source) && !/\b(?:checkFailed|readFailure|useSavedWorkFailure)\b/u.test(source);
    }).map((name) => relative(root, name)).sort();
  expect(silent).toEqual([...ON_THE_CASE_PAGE, ...SAYS_IT_ANOTHER_WAY].sort());
  expect(readFileSync(join(root, 'app/issue/[id].tsx'), 'utf8')).toContain('{formsFailure && !loadError ? <Card><SavedWorkWaiting failure={formsFailure} /></Card> : null}');
});
