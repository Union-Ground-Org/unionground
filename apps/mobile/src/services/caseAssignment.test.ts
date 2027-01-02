import { describe, expect, it } from 'vitest';
import { assignmentNameKey, safeAssignmentName, selectableAssignees } from './caseAssignment';

describe('visible names in staff issue pickers', () => {
  it.each([
    ['Pat Example', 'Pat  Example'],
    ['José Example', 'Jose\u200B\u0301 Example'],
    ['Pat Example', 'Pat Ex\uFE00ample'],
  ])('does not let staff choose between %s and %s', (first, second) => {
    expect(assignmentNameKey(first)).toBe(assignmentNameKey(second));
    expect(selectableAssignees([first, second].map((fullName, i) => ({
      userId: String(i), fullName, roles: ['coordinator'],
    })))).toEqual([]);
  });

  it('keeps visible accents distinct and does not display identifiers', () => {
    const people = ['José Example', 'Jose Example'].map((fullName, i) => ({
      userId: String(i), fullName, roles: ['steward'],
    }));
    expect(selectableAssignees(people)).toEqual(people);
    expect(safeAssignmentName('12345678-1234-1234-1234-1234\u200B56789abc')).toBeNull();
  });
});
