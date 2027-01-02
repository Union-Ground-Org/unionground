// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// what My work's Display sheet offers. My work is one list grouped by when
// work is due, in that order (#13579), so the sheet
// offers no grouping or order of its own (one choice is not drawn, W1). It
// offers List or Board, whether Done shows, and which of a quiet row's details
// show. The default is the page as it is: the list, Done shown (folded), every
// detail shown.
import type { DisplaySettings, DisplaySpec } from './displaySettings';

export const WORK_DISPLAY_SURFACE = 'my-work';

export type WorkView = 'list' | 'board';
export type WorkGrouping = 'due';
export type WorkOrdering = 'due';
/** A quiet row's details: its kind and place line, its due day, its priority arrow. */
export type WorkProperty = 'place' | 'due' | 'priority';
export type WorkDisplay = DisplaySettings<WorkView, WorkGrouping, WorkOrdering, WorkProperty>;

export const workDisplaySpec: DisplaySpec<WorkView, WorkGrouping, WorkOrdering, WorkProperty> = {
  views: ['list', 'board'],
  groupings: ['due'],
  orderings: ['due'],
  properties: ['place', 'due', 'priority'],
  hasDone: true,
  defaults: {
    view: 'list',
    grouping: 'due',
    ordering: 'due',
    showDone: true,
    properties: ['place', 'due', 'priority'],
  },
};
