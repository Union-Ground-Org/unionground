export type FeedbackDestination = "chapter" | "developers" | "retired" | "unknown";
/** "chapter" when the database does not have the function yet, "unknown" for any other failure. */
export function destinationFromError(error: unknown): "chapter" | "unknown";
/** The database's answer: null is "retired", nowhere to send for this session and nothing failed. Any other value is "unknown". */
export function destinationFromAnswer(answer: unknown): FeedbackDestination;
export function readFeedbackDestination(client: {
  rpc(name: string): PromiseLike<{ data: unknown; error: unknown }>;
}): Promise<FeedbackDestination>;
/** The answer for this visit only; "unknown" with `checking` until the first one arrives. `settled` is new with every answer. */
export function useFeedbackDestination(key: unknown, read: () => Promise<string> | string): {
  destination: string;
  checking: boolean;
  settled: object | null;
  retry: () => void;
};
