// The board in the phone's My work (record #13660): the
// work that moves through stages, the person's tasks and
// cases, in columns by stage. A task sits in its status's stage. A case sits in
// In progress, in Review while it is at a review step, and in Done once it is
// resolved. Forms, reminders, votes and appointments have no stage and stay in
// the list.
import type { MyWorkTaskStatus } from '../services/myWorkTasks';
import { compareMyWorkRows, type MyWorkRow } from './myWorkList';
import type { NativeUiKey } from './nativeUiCopy';

/** The board's stages, in order; a task's stage is its status. */
export type MyWorkStage = MyWorkTaskStatus;
export const MY_WORK_STAGES: readonly MyWorkStage[] = ['backlog', 'to_do', 'in_progress', 'needs_review', 'done'];

export const MY_WORK_STAGE_WORDS = {
  backlog: 'Backlog', to_do: 'To do', in_progress: 'In progress', needs_review: 'Review', done: 'Done',
} satisfies Record<MyWorkStage, NativeUiKey>;

/** A row's stage, or null for a kind that has none. */
export function myWorkStage(row: MyWorkRow): MyWorkStage | null {
  if (row.kind === 'task') return row.status;
  if (row.kind === 'case') {
    if (row.status === 'in_review') return 'needs_review';
    if (row.status === 'active') return 'in_progress';
    // Settled, or a status the app does not know: not open work (as the list's Done).
    return 'done';
  }
  return null;
}

export type MyWorkColumn = { stage: MyWorkStage; rows: MyWorkRow[] };

/**
 * Every stage in order, empty ones included (a stage with nothing in it still
 * shows, with 0). Cards keep the list's order: by due day, then priority; Done
 * holds the most recently finished first.
 */
export function myWorkColumns(rows: readonly MyWorkRow[]): MyWorkColumn[] {
  return MY_WORK_STAGES.map((stage) => ({
    stage,
    rows: rows.filter((row) => myWorkStage(row) === stage)
      .sort((left, right) => compareMyWorkRows(left, right, stage === 'done' ? 'done' : 'later')),
  }));
}

/** How many of the person's list items have no stage, so are not on the board. */
export function myWorkOffBoard(rows: readonly MyWorkRow[]): number {
  return rows.filter((row) => myWorkStage(row) === null).length;
}

/** The first stage holding a card, so the board opens where the work is. */
export function myWorkFirstStage(columns: readonly MyWorkColumn[], showDone: boolean): MyWorkStage {
  return columns.find((column) => column.rows.length > 0 && (showDone || column.stage !== 'done'))?.stage ?? 'to_do';
}

/** The stage beside `stage` in a swipe's direction; null past either end. */
export function myWorkNeighbourStage(stage: MyWorkStage, step: 1 | -1): MyWorkStage | null {
  const index = MY_WORK_STAGES.indexOf(stage) + step;
  return MY_WORK_STAGES[index] ?? null;
}

export type StageRect = { stage: MyWorkStage; x: number; y: number; width: number; height: number };

/** The stage name a held card is over, by the finger's point in the window. */
export function myWorkStageAt(rects: readonly StageRect[], x: number, y: number): MyWorkStage | null {
  return rects.find((rect) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)?.stage ?? null;
}
