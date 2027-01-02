/** One login and composing scope, local to the component that holds it. */
export type FeedbackVisit = { userId: string | null | undefined; lineage: string | null | undefined; current: () => boolean };
export type FeedbackOwned<T> = T & { feedbackVisit: FeedbackVisit };
export function useFeedbackOwner<T extends object>(
  client: T, userId: string | null | undefined, lineage: string | null | undefined, scope: string | null,
): FeedbackOwned<T>;
export function useFeedbackOwner(
  client: null | undefined, userId: string | null | undefined, lineage: string | null | undefined, scope: string | null,
): null | undefined;
