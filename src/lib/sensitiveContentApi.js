import { practiceRefusal } from "./sharedDemoFetch.js";
import { STEP_UP_ERROR } from "./sessionRestriction.js";
import { isTrustedPortalOrigin } from "./trustedBackends.js";
import { WriterSessionChanged } from "./sessionBoundWriter.js";

export const SEALED_DRAFT_CONFLICT = "SEALED_DRAFT_CONFLICT";
// A sealed form save that will not work as it is keeps its cause,
// so the editor can tell it from a save worth retrying (no connection, an
// outage, an unreadable reply), which stays SENSITIVE_DATA_UNAVAILABLE.
export const SEALED_SAVE_SIGNED_OUT = "SEALED_SAVE_SIGNED_OUT";
export const SEALED_SAVE_REFUSED = "SEALED_SAVE_REFUSED";
export const SEALED_SAVE_INVALID = "SEALED_SAVE_INVALID";

const UNAVAILABLE = { code: "SENSITIVE_DATA_UNAVAILABLE", message: "Sensitive content is unavailable. Contact an Admin." };

// The server's answer to a sealed save that names a cause the person can act on.
function sealedSaveFailure(status, error) {
  if (status === 401) return SEALED_SAVE_SIGNED_OUT;
  if (status === 403 && (error === "not-authorized" || error === "sensitive-data-write-refused")) return SEALED_SAVE_REFUSED;
  if ((status === 400 && error === "invalid-input") || status === 413) return SEALED_SAVE_INVALID;
  return null;
}


// Same-origin (web) calls pass no origin; a native caller names its portal,
// which must be a source-approved pair.
export function sensitiveApiEndpoint(path, origin = "") {
  if (origin && !isTrustedPortalOrigin(origin)) throw new Error("sensitive-data-origin-refused");
  return `${origin}${path}`;
}
// Transport only. Cryptographic keys and operations stay in the API runtime.
// accessToken pins a request to a session the caller already read; without it
// each request bears whichever session is current when it is sent.
// options.signal: the phone ends a request that never answers
// after its database bound; a caller that passes none keeps today's behaviour.
/**
 * @param {string | null} accessToken
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function sensitiveContentRpc(client, operation, args = {}, origin = "", accessToken = null, reportRefusals = false, options = {}) {
  const sealedSave = operation === "save_sealed_form_draft";
  const workspaceChallenges = operation === "get_member_support_workspace" && reportRefusals;
  try {
    const current = accessToken ? null : await client.auth.getSession();
    const token = accessToken || current?.data?.session?.access_token;
    if (!token) {
      // An explicit signed-out session is conclusive. A failed session lookup
      // is not, and this read must not change how writes report lost answers.
      if (workspaceChallenges && !current?.error && current?.data?.session === null) {
        return { data: null, error: { ...UNAVAILABLE, code: "sign-in" } };
      }
      if (sealedSave) return { data: null, error: { ...UNAVAILABLE, code: SEALED_SAVE_SIGNED_OUT } };
      throw new Error("not-authorized");
    }
    const practice = practiceRefusal(token, operation);
    if (practice) return { data: null, error: practice };
    const response = await fetch(sensitiveApiEndpoint("/api/sensitive-content", origin), {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ operation, args, workspaceChallenges: workspaceChallenges || undefined }), cache: "no-store", signal: options.signal,
    });
    const result = await response.json().catch(() => null); // swallow-ok: an unreadable reply has no data, so it is reported below by its status or as unavailable
    if (response.status === 403 && result?.hint === "shared-demo-practice-only") {
      return { data: null, error: { code: "42501", hint: result.hint, message: "Practice only" } };
    }
    if (sealedSave && response.status === 409 && result?.error === "sensitive-data-conflict") {
      return { data: null, error: { code: SEALED_DRAFT_CONFLICT, message: "The saved form has changed." } };
    }
    // An earlier accommodation reason the caller may not read is a
    // refusal the page names ("no access"), not an outage.
    if (operation === "list_member_accommodation_history_reasons" && response.status === 403 && result?.error === "not-authorized") {
      return { data: null, error: { code: "42501", message: "not authorized" } };
    }
    // The native case form must distinguish a definite refusal from a lost
    // write response. Only the endpoint's known, pre-commit refusal codes
    // count; a timeout, an unreadable response or a 5xx stays unconfirmed.
    if (reportRefusals) {
      const reason = result?.error;
      if (workspaceChallenges && response.status === 403 && (reason === "mfa-required" || reason === STEP_UP_ERROR)) {
        return { data: null, error: { ...UNAVAILABLE, code: reason } };
      }
      const refused = response.status === 401 && reason === "not-authorized" ? "sign-in"
        : response.status === 403 && ["not-authorized", "retaliation-write-refused", "untrusted-origin"].includes(reason) ? "access"
          : response.status === 400 && reason === "invalid-input" ? "invalid" : null;
      if (refused) return { data: null, error: { ...UNAVAILABLE, code: refused } };
    }
    const cause = sealedSave && !response.ok ? sealedSaveFailure(response.status, result?.error) : null;
    if (cause) return { data: null, error: { ...UNAVAILABLE, code: cause } };
    if (!response.ok || !result || !Object.hasOwn(result, "data")) throw new Error("sensitive-data-unavailable");
    return { data: result.data, error: null };
  } catch (error) {
    if (workspaceChallenges && error instanceof WriterSessionChanged && error.confirmed) {
      return { data: null, error: { ...UNAVAILABLE, code: "sign-in" } };
    }
    return { data: null, error: { ...UNAVAILABLE } };
  }
}

export const SENSITIVE_CASE_MAX_BYTES = 10 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;

function isDocumentStepUp(status, result) {
  return status === 403 && result?.error === STEP_UP_ERROR;
}
// The endpoint's own refusal of this file to this person, never an outage, a
// sign-in that ran out or a verdict on the file. The phones ask then whether the
// record itself is still open; the thrown error keeps its message.
function isDocumentRefusal(status, result) {
  return status === 403 && result?.error === "not-authorized";
}
export async function uploadSensitiveCaseFile(client, fileId, file, origin = "", scope) {
  return uploadSensitiveDocument("/api/sensitive-case-files", client, fileId, file, origin, scope);
}
export async function uploadSensitiveEvidenceLogFile(client, fileId, file, origin = "") {
  return uploadSensitiveDocument("/api/sensitive-case-files", client, fileId, file, origin, { kind: "evidence_log" });
}
// Sealed FMLA form attachments (#5747) use the same transport and limits.
export async function uploadSensitiveFormFile(client, fileId, file, origin = "") {
  return uploadSensitiveDocument("/api/sensitive-form-files", client, fileId, file, origin);
}
// BUG-UG-FORM-FILE-WITH-UNFINISHED-SAFETY-CHECK-CANNOT-BE-REMOVED-20261112
// (#8569): the server removes a form attachment, so an unconfirmed one (its
// safety check never finished) can be removed too. Resolves finalize's receipt.
export async function removeSensitiveFormFile(client, fileId, origin = "") {
  const token = (await client.auth.getSession()).data?.session?.access_token;
  if (!token) throw new Error("not-authorized");
  const response = await fetch(sensitiveApiEndpoint("/api/sensitive-form-files", origin), {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "remove", fileId }), cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  // The one server word the member may act on: a restricted session must step
  // up first, and the app opens that prompt for exactly this token.
  if (!response.ok || result.fileId !== fileId || result.status !== "removed"
    || result.receipt?.id !== fileId || result.receipt?.deleted !== true) {
    throw new Error(response.status === 403 ? "not-authorized" : "form-file-removal-unavailable");
  }
  return result.receipt;
}
// Delete for good, for an archived file of the filer's own draft or
// returned form. The server requests the deletion, deletes the bytes and
// finalizes; only its confirmed receipt counts as a deletion, and a failure
// leaves the request for a retry.
export async function deleteArchivedSensitiveFormFile(client, fileId, origin = "") {
  const token = (await client.auth.getSession()).data?.session?.access_token;
  if (!token) throw new Error("not-authorized");
  const response = await fetch(sensitiveApiEndpoint("/api/sensitive-form-files", origin), {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "delete-archived", fileId }), cache: "no-store",
  });
  const result = await response.json().catch(() => ({})); // swallow-ok: an unreadable reply has no receipt, so it is reported as a failed deletion below
  if (isDocumentStepUp(response.status, result)) throw new Error(STEP_UP_ERROR);
  if (!response.ok || result.fileId !== fileId || result.status !== "deleted"
    || result.receipt?.id !== fileId || result.receipt?.deleted !== true) {
    // The deletion was recorded but did not finish, so the file
    // can no longer be restored and Delete for good finishes it.
    if (response.status === 503 && result.error === "form-file-deletion-pending") throw new Error("form-file-deletion-pending");
    throw new Error(response.status === 403 ? "not-authorized" : "form-file-deletion-unavailable");
  }
  return result.receipt;
}
async function uploadSensitiveDocument(path, client, fileId, file, origin, { assertScopeCurrent, assertUploadScopeCurrent, signal, kind } = {}) {
  async function check(guard) {
    if (await guard() === false) throw new DOMException("Case upload scope changed", "AbortError");
  }
  signal?.throwIfAborted();
  if (assertScopeCurrent) await check(assertScopeCurrent);
  signal?.throwIfAborted();
  if (file.size < 1 || file.size > SENSITIVE_CASE_MAX_BYTES) throw new Error("Case files must be 10 MiB or smaller.");
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    signal?.throwIfAborted();
    if (assertScopeCurrent) await check(assertScopeCurrent);
    signal?.throwIfAborted();
    if (data.length !== file.size) throw new Error("sensitive-document-size-changed");
    const session = await client.auth.getSession();
    signal?.throwIfAborted();
    const token = session.data?.session?.access_token;
    if (!token) throw new Error("not-authorized");
    async function send(body, status) {
      const payload = JSON.stringify({ ...body, fileId, kind });
      signal?.throwIfAborted();
      if (assertScopeCurrent) await check(assertScopeCurrent);
      signal?.throwIfAborted();
      // The wizard reads the live scope only at dispatch; its local guard
      // still runs across reads and responses as for other upload callers.
      if (assertUploadScopeCurrent) await check(assertUploadScopeCurrent);
      signal?.throwIfAborted();
      const response = await fetch(sensitiveApiEndpoint(path, origin), {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: payload, ...(signal && { signal }),
      });
      signal?.throwIfAborted();
      const result = await response.json();
      signal?.throwIfAborted();
      if (assertScopeCurrent) await check(assertScopeCurrent);
      signal?.throwIfAborted();
      if (isDocumentStepUp(response.status, result)) throw new Error(STEP_UP_ERROR);
      if (!response.ok || result.fileId !== fileId || result.status !== status
        || (status === "chunk" && result.index !== body.index)) {
        throw Object.assign(new Error("sensitive-document-upload-unavailable"), { notAuthorized: isDocumentRefusal(response.status, result) });
      }
    }
    for (let offset = 0; offset < data.length; offset += CHUNK_BYTES) {
      let binary = "";
      // Bounded batches avoid millions of JS string concatenations on phones.
      for (let part = offset; part < Math.min(data.length, offset + CHUNK_BYTES); part += 32768) {
        binary += String.fromCharCode(...data.subarray(part, Math.min(part + 32768, offset + CHUNK_BYTES)));
      }
      const single = data.length <= CHUNK_BYTES;
      await send({ action: single ? "upload" : "chunk", bytes: btoa(binary), ...(single ? {} : { index: offset / CHUNK_BYTES }) }, single ? "uploaded" : "chunk");
      signal?.throwIfAborted();
    }
    if (data.length > CHUNK_BYTES) await send({ action: "finish" }, "uploaded");
    signal?.throwIfAborted();
    return { error: null };
  } finally { data.fill(0); }
}
async function boundedDownloadPart(response, maxBytes) {
  const length = response.headers.get("Content-Length");
  if (length != null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    void response.body?.cancel?.().catch(() => {}); // swallow-ok: the size refusal is authoritative.
    throw new Error("sensitive-document-size-changed");
  }
  if (!response.body?.getReader) {
    // Nothing here can stop a body part-way. Where a blob can hand over its
    // bytes, its size is checked before they are copied out; either way a
    // part over the bound is wiped and refused, never returned.
    const blob = typeof response.blob === "function" && typeof globalThis.Blob?.prototype?.arrayBuffer === "function"
      ? await response.blob() : null;
    try {
      if (blob && !(blob.size <= maxBytes)) throw new Error("sensitive-document-size-changed");
      const part = await (blob ?? response).arrayBuffer();
      if (part.byteLength <= maxBytes) return part;
      new Uint8Array(part).fill(0);
      throw new Error("sensitive-document-size-changed");
    } finally { blob?.close?.(); }
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > maxBytes - size) {
        value.fill(0);
        throw new Error("sensitive-document-size-changed");
      }
      chunks.push(value);
      size += value.byteLength;
    }
    const part = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { part.set(chunk, offset); offset += chunk.byteLength; }
    return part.buffer;
  } catch (error) {
    void reader.cancel().catch(() => {}); // swallow-ok: don't wait for a refused stream to close.
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** @typedef {{ maxBytes?: number, recheckSession?: boolean, extraBody?: Record<string, unknown> }} SensitiveReadOptions */
/** @param {SensitiveReadOptions} options */
async function sensitiveCaseRead(client, fileId, origin, fetcher, path = "/api/sensitive-case-files", { maxBytes = SENSITIVE_CASE_MAX_BYTES, recheckSession = false, extraBody = {} } = {}) {
  let token;
  const parts = [];
  let total, contentType, version, offset;
  while (offset === undefined || offset < total) {
    if (!token || recheckSession) {
      const session = await client.auth.getSession();
      token = session.data?.session?.access_token;
      if (session.error || !token) throw new Error("not-authorized");
    }
    const response = await fetcher(sensitiveApiEndpoint(path, origin), {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...extraBody, action: "read", fileId, ...(offset === undefined ? {} : { offset }) }), cache: "no-store",
    });
    if (!response.ok) {
      let staleVerdict = false;
      let notAuthorized = false;
      if (response.status === 403 || (response.status === 409
        && response.headers?.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json")) {
        let result;
        try { result = await response.json(); } catch { /* swallow-ok: A malformed denial still throws the generic read error. */ }
        if (isDocumentStepUp(response.status, result)) throw new Error(STEP_UP_ERROR);
        staleVerdict = response.status === 409 && result?.error === "file-recheck-required";
        notAuthorized = isDocumentRefusal(response.status, result);
      }
      throw Object.assign(new Error("sensitive-document-read-unavailable"), { staleVerdict, notAuthorized });
    }
    const size = Number(response.headers.get("X-Sensitive-Total-Bytes"));
    if (!Number.isInteger(size) || size < 1 || size > Math.min(SENSITIVE_CASE_MAX_BYTES, maxBytes) || (total !== undefined && size !== total)) {
      void response.body?.cancel?.().catch(() => {}); // swallow-ok: the size refusal is authoritative.
      throw new Error("sensitive-document-size-changed");
    }
    const currentVersion = response.headers.get("X-Sensitive-Data-Version");
    if (!currentVersion || (version && currentVersion !== version)) throw new Error("sensitive-document-version-changed");
    version = currentVersion;
    total = size;
    contentType = response.headers.get("Content-Type");
    const part = await boundedDownloadPart(response, offset === undefined ? total : Math.min(CHUNK_BYTES, total - offset));
    if (offset === undefined && part.byteLength === total) { parts.push(part); break; }
    const window = offset ?? 0;
    if (part.byteLength !== Math.min(CHUNK_BYTES, total - window)) throw new Error("sensitive-document-incomplete");
    parts.push(part);
    offset = window + CHUNK_BYTES;
  }
  return { parts, contentType, total };
}
export async function downloadSensitiveCaseFile(client, fileId, origin = "") {
  const result = await sensitiveCaseRead(client, fileId, origin, globalThis.fetch);
  return new Blob(result.parts, { type: result.contentType });
}
export async function downloadSensitiveEvidenceLogFile(client, fileId, origin = "") {
  const result = await sensitiveCaseRead(client, fileId, origin, globalThis.fetch, "/api/sensitive-case-files", { extraBody: { kind: "evidence_log" } });
  return new Blob(result.parts, { type: result.contentType });
}
export async function downloadSensitiveFormFile(client, fileId, origin = "") {
  const result = await sensitiveCaseRead(client, fileId, origin, globalThis.fetch, "/api/sensitive-form-files");
  return new Blob(result.parts, { type: result.contentType });
}
/** @param {SensitiveReadOptions} [options] */
export async function downloadSensitiveCaseBytes(client, fileId, origin = "", fetcher = globalThis.fetch, path = "/api/sensitive-case-files", options) {
  const result = await sensitiveCaseRead(client, fileId, origin, fetcher, path, options);
  const bytes = new Uint8Array(result.total);
  let offset = 0;
  for (const part of result.parts) { bytes.set(new Uint8Array(part), offset); offset += part.byteLength; }
  return bytes.buffer;
}
export async function downloadSensitiveEvidenceLogBytes(client, fileId, origin = "", fetcher = globalThis.fetch) {
  return downloadSensitiveCaseBytes(client, fileId, origin, fetcher, "/api/sensitive-case-files", { extraBody: { kind: "evidence_log" } });
}
// A sealed FMLA form attachment's bytes, for the phone, which writes them to
// its protected cache instead of a Blob (#8699).
export async function downloadSensitiveFormBytes(client, fileId, origin = "", fetcher = globalThis.fetch) {
  return downloadSensitiveCaseBytes(client, fileId, origin, fetcher, "/api/sensitive-form-files");
}
