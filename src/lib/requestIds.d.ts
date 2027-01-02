export declare const REQUEST_ID_HEADER: "x-ug-request-id";
export declare function isRequestId(value: unknown): value is string;
export declare function platformRandomUUID(crypto?: Pick<Crypto, "getRandomValues"> & { randomUUID?: () => string }): string;
export declare function newRequestId(randomUUID?: () => string): string;
export declare function withRequestIdHeader(headers: HeadersInit | undefined, id: string): HeadersInit;
export type RequestIdResult = { id: string; url: string; ms: number; status?: number; error?: unknown };
export declare function requestIdFetch(transport: typeof fetch | undefined, options?: { randomUUID?: () => string; generation?: () => number; onResult?: (result: RequestIdResult) => void }): typeof fetch & { transport: typeof fetch | undefined };
