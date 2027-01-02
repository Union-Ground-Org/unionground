// BUG-UNIONGROUND-NATIVE-CROWDED-CHOICE-ROWS-20261222 (#15403).
import { describe, expect, it } from 'vitest';
import { actionRowColumns, choiceGridCellWidth, choiceGridColumns, choiceMinimumWidth } from './choiceGrid';

const metrics = { fontSize: 16, paddingHorizontal: 24, checkGap: 8, cellInset: 4 };
const intake = ['Pending', 'Reviewing', 'Accepted', 'Rejected'];
const intakeEs = ['Pendiente', 'En revisión', 'Aceptado', 'Rechazado'];
const workplace = ['All', 'Open', 'In progress', 'Closed'];
const later = ['In progress (3)', 'Archived', 'Completed'];
// The Duo's cover pane is 350 points across inside the page padding and its
// open pane 682; the grid reaches one inset past each side.
const cover = 350 + 8;
const open = 682 + 8;

describe('choice grid columns (#15403)', () => {
  it('keeps every choice on one line where each longest word and its check fit', () => {
    expect(choiceGridColumns(intake, open, 1, metrics)).toBe(4);
    expect(choiceGridColumns(workplace, open, 1, metrics)).toBe(4);
    expect(choiceGridColumns(later, open, 1, metrics)).toBe(3);
  });

  it('lays four choices two to a line on the cover instead of breaking words', () => {
    expect(choiceGridColumns(intake, cover, 1, metrics)).toBe(2);
    expect(choiceGridColumns(intakeEs, cover, 1, metrics)).toBe(2);
    expect(choiceGridColumns(workplace, cover, 1, metrics)).toBe(2);
  });

  it('stacks an odd count one to a line when the row cannot hold it', () => {
    expect(choiceGridColumns(later, cover, 1, metrics)).toBe(1);
  });

  it('gives larger text a whole line before it would break a word', () => {
    expect(choiceGridColumns(intake, open, 1.6, metrics)).toBe(2);
    expect(choiceGridColumns(intake, cover, 1.6, metrics)).toBe(1);
  });

  it('draws one line before the first measurement, as the row always did', () => {
    expect(choiceGridColumns(intake, 0, 1, metrics)).toBe(4);
  });

  it('budgets the check, so selecting another choice never changes the layout', () => {
    expect(choiceMinimumWidth(['Reviewing'], 1, metrics)).toBe(Math.ceil(10 * 16 * 0.65 + 8 + 48));
  });

  it('sizes cells as shares of the grid, never as points', () => {
    expect(choiceGridCellWidth(1)).toBe('100%');
    expect(choiceGridCellWidth(2)).toBe('50%');
    expect(choiceGridCellWidth(3)).toBe('33.3333%');
    expect(choiceGridCellWidth(4)).toBe('25%');
  });
});

describe('actions in one row', () => {
  // Four shares of 380 less three gaps of 8 are 89 each, two are 186.
  it.each([[88, 4], [89, 4], [89.05, 4], [89.2, 2], [186, 2], [186.2, 1], [400, 1]])('four actions whose widest word needs %s stand %s to a line', (needed, columns) => {
    expect(actionRowColumns(4, 380, 8, needed)).toBe(columns);
  });
  it('puts three on two lines before one to a line', () => {
    expect([121, 122, 187].map((needed) => actionRowColumns(3, 380, 8, needed))).toEqual([3, 2, 1]);
  });
  it('stays one line until the row and its words are measured', () => {
    expect([actionRowColumns(4, 0, 8, 100), actionRowColumns(4, 380, 8, null)]).toEqual([4, 4]);
  });
});
