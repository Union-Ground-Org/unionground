import type { FeedbackReleaseFiles } from "./feedbackTransport.js";

export function feedbackPackMatches(context: unknown, deployment: unknown): boolean;
export function appFeedbackPublished(
  files: FeedbackReleaseFiles, origin?: string, fetcher?: typeof globalThis.fetch,
): Promise<boolean>;
