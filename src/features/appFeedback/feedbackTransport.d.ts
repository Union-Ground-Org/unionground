export type FeedbackReleaseFiles = { stampText: string | null };
export type FeedbackRefusal = { code: string; message: string; details?: unknown; hint?: unknown };
export type FeedbackPost =
  | { data: unknown; status: number; error?: undefined }
  | { error: FeedbackRefusal; status: number; data?: undefined };
export function postFeedback(
  client: object, action: string, args: Record<string, unknown>, files: FeedbackReleaseFiles,
  origin?: string, isCurrent?: () => boolean, onDispatch?: () => void,
): Promise<FeedbackPost>;
