const listeners = new Set<() => void>();

/**
 * My work stays mounted under an opened page, and beside it on an open
 * foldable. Work changed or finished on that page (a task, a vote, a form, a
 * reminder, an appointment) is read at once. A new task has its own signal
 * (taskCreated.ts).
 */
export function onWorkChanged(refresh: () => void): () => void {
  listeners.add(refresh);
  return () => { listeners.delete(refresh); };
}

export function announceWorkChanged(): void {
  for (const refresh of listeners) refresh();
}
