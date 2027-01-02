const listeners = new Set<() => void>();

/**
 * The list of workplace issues stays mounted under an opened issue. A save can
 * answer after its page or sheet has gone; the list then reads again (#15752).
 */
export function onWorkplaceIssueSaved(refresh: () => void): () => void {
  listeners.add(refresh);
  return () => { listeners.delete(refresh); };
}

export function announceWorkplaceIssueSaved(): void {
  for (const refresh of listeners) refresh();
}
