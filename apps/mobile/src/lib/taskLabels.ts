import type { NativeUiKey, NativeUiText } from './nativeUiCopy';

// What the page says once a task is made. One found after its answer was lost
// (#16114) is named, so the person knows which one it is, also beside another
// task they began since then (#17249).
export function taskCreatedText(t: NativeUiText, { place, foundTitle, draftKept }: { place: string; foundTitle?: string; draftKept?: boolean }): string {
  const made = foundTitle ? t('Your task was created in {place}: {title}.', { place, title: foundTitle }) : t('Task created in {place}.', { place });
  return draftKept ? `${made} ${t('What you typed since then is still in New task.')}` : made;
}

// The words a task's stored values are shown with on the phone: the Chapter
// tasks list and the task screen (#13580) read the same ones. A status is a
// word with a capital, in the words My work's board names its stages with
// (tooling ledger 1528; the board line of the standards record).
export const taskStatusLabels = new Map<string, NativeUiKey>([
  ['backlog', 'Backlog'],
  ['to_do', 'To do'],
  ['in_progress', 'In progress'],
  ['needs_review', 'Needs review'],
  ['done', 'Done'],
]);

export const taskPriorityLabels = new Map<string, NativeUiKey>([
  ['low', 'Low'],
  ['medium', 'task.priority.normal'],
  ['high', 'High'],
]);

// What each kind of entry in a task's activity says, as the website's task
// view says it (kanban.activity.* in src/lib/i18n/locales). An action the
// server adds later reads "Task updated" until it is named here.
export const taskActivityLabels = new Map<string, NativeUiKey>([
  ['created', 'Created'],
  ['status_changed', 'Status changed'],
  // Name these events when the server's audit expansion lands.
  // The phone never invents activity for a save.
  ['priority_changed', 'Priority changed'],
  ['due_date_changed', 'Due date changed'],
  ['title_changed', 'Title changed'],
  ['description_changed', 'Description changed'],
  ['assignee_changed', 'Assignee changed'],
  ['type_changed', 'Type changed'],
  ['blocked', 'Blocked'],
  ['unblocked', 'Unblocked'],
  ['board_changed', 'Board changed'],
  ['deleted', 'Archived'],
  ['restored', 'Restored'],
  ['attachment_added', 'Authorized record linked'],
  ['attachment_removed', 'Authorized record removed'],
  ['attachment_archived', 'Record link archived'],
  ['attachment_restored', 'Record link restored'],
  ['file_added', 'File attached'],
  ['file_removed', 'File removed'],
  ['file_archived', 'File archived'],
  ['template_flow_changed', 'Template flow changed'],
  ['checkoff_list_created', 'Worker check-off list added'],
  ['checkoff_list_status_changed', 'Check-off list opened or closed'],
  ['checkoff_entry_changed', 'Worker check-off updated'],
]);

export function taskActivityLabel(action: string): NativeUiKey {
  return taskActivityLabels.get(action) ?? 'Task updated';
}
