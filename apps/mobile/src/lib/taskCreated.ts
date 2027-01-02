const listeners = new Set<() => void>();

/** My work stays mounted under an opened screen; a task made there is read at once. */
export function onTaskCreated(refresh: () => void): () => void {
  listeners.add(refresh);
  return () => { listeners.delete(refresh); };
}

export function announceTaskCreated(): void {
  for (const refresh of listeners) refresh();
}
