// Request ids. The web and phone clients send a random id
// with every Supabase call, and the API echoes one on every JSON answer, so a
// failure a person reports can be found in the server logs. The id is random
// and says nothing about the person, the organization or the request.
// Nothing here is stored or sent anywhere else; the action trail that keeps a
// failed request's id comes later, after the privacy text (PLAN v2, part 4).
export const REQUEST_ID_HEADER = "x-ug-request-id";

const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function isRequestId(value) {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}

// The web build still supports browsers older than crypto.randomUUID
// (Safari 14 and 15.0-15.3, Chrome 87-91, Firefox 78-94; vite.config.mjs), so
// a version-4 UUID is built from crypto.getRandomValues when it is missing.
export function platformRandomUUID(crypto = globalThis.crypto) {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  if (typeof crypto?.getRandomValues !== "function") throw new TypeError("no random source for a request id");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newRequestId(randomUUID = platformRandomUUID) {
  const id = String(randomUUID()).toLowerCase();
  if (!isRequestId(id)) throw new TypeError("request id generator returned no UUID");
  return id;
}

// A request id never stops a request: when no id can be made, the call goes
// out without one.
function requestIdOrNull(randomUUID) {
  try {
    return newRequestId(randomUUID);
  } catch { // swallow-ok: a request without an id is still sent; the id only helps find it in the logs
    return null;
  }
}

function isRequestLike(input) {
  return typeof input === "object" && input !== null && typeof input.url === "string" && input.headers;
}

function readHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  // Fetch combines duplicate names. A list of UUIDs is not a request id,
  // even when its first value is valid. Treat it like a combined Headers value.
  if (Array.isArray(headers)) {
    const pairs = headers.filter(([key]) => String(key).toLowerCase() === name);
    return pairs.length === 1 ? pairs[0][1] : null;
  }
  const keys = Object.keys(headers).filter((candidate) => candidate.toLowerCase() === name);
  return keys.length === 1 ? headers[keys[0]] : null;
}

// The same headers with the id added, in the container the caller used (a
// plain object stays a plain object, so wrappers that read it keep working).
// A valid id already present is kept.
export function withRequestIdHeader(headers, id, offered = readHeader(headers, REQUEST_ID_HEADER)) {
  if (isRequestId(offered)) return headers;
  if (!headers) return { [REQUEST_ID_HEADER]: id };
  if (typeof headers.get === "function" && typeof Headers === "function") {
    const copy = new Headers(headers);
    copy.set(REQUEST_ID_HEADER, id);
    return copy;
  }
  if (Array.isArray(headers)) {
    return [...headers.filter(([key]) => String(key).toLowerCase() !== REQUEST_ID_HEADER), [REQUEST_ID_HEADER, id]];
  }
  const copy = {};
  for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() !== REQUEST_ID_HEADER) copy[key] = value;
  copy[REQUEST_ID_HEADER] = id;
  return copy;
}

// Wraps a fetch so every call carries a request id. A Request object's own
// headers are carried over when the call passes none of its own.
// `transport` on the wrapper names the fetch it wraps (undefined for the
// platform's own), so a caller or test can still tell which transport a
// client uses. `onResult`, when given, hears each call's id, address,
// status (or error) and duration once it settles (the action
// trail notes failed requests); it can never change the call's result.
export function requestIdFetch(transport, { randomUUID, onResult, generation } = {}) {
  const send = transport ?? ((...args) => fetch(...args));
  const wrapped = (input, init) => {
    const base = init?.headers ?? (isRequestLike(input) ? input.headers : undefined);
    const offered = readHeader(base, REQUEST_ID_HEADER);
    const id = isRequestId(offered) ? offered : requestIdOrNull(randomUUID);
    if (!id) return send(input, init);
    // A late result belongs only to the trail that started the request.
    const owner = generation?.();
    const started = Date.now();
    const result = send(input, { ...init, headers: withRequestIdHeader(base, id, offered) });
    if (typeof onResult === "function") {
      const url = typeof input === "string" ? input : input?.url ?? input?.href ?? "";
      const tell = (outcome) => {
        try {
          if (generation?.() === owner) onResult({ id, url, ms: Date.now() - started, ...outcome });
        } catch { /* swallow-ok: a listener never changes the call */ }
      };
      Promise.resolve(result).then((response) => tell({ status: response?.status }), (error) => tell({ error }));
    }
    return result;
  };
  wrapped.transport = transport;
  return wrapped;
}
