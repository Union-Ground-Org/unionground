// @vitest-environment node
//
// Sealed files (a case's documents, a member's own evidence, a medical leave
// form's attachments): what is refused, what counts as whole, and what is
// never called removed. The three kinds follow the same rules, so the same
// cases run over all three.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import caseFiles from "../api/sensitive-case-files.js";
import formFiles from "../api/sensitive-form-files.js";
import {
  SENSITIVE_DOCUMENT_CHUNK_BYTES as PART, SENSITIVE_DOCUMENT_MAX_BYTES as MAX, assembleCaseChunks, assembleEvidenceLogChunks, chunkContext, decryptCaseDocument, decryptEvidenceLogDocument,
  decryptInspectedCaseDocument, decryptInspectedEvidenceLogDocument, encryptCaseDocument, encryptEvidenceLogDocument, evidenceLogChunkContext,
} from "../api/_lib/sensitiveCaseDocuments.js";
import { assembleFormChunks, decryptFormDocument, encryptFormDocument, formChunkContext, sealedFormInspectionRow } from "../api/_lib/sensitiveFormDocuments.js";
import { downloadPrivateObjectBytes } from "../api/_lib/privateFileDownload.js";
import { createSensitiveStorage } from "../api/_lib/sensitiveStorage.js";
import { createSensitiveServiceClient } from "../api/_lib/sensitiveSupabase.js";
import { encryptSensitive, sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("../api/_lib/sensitiveStorage.js", () => ({ createSensitiveStorage: vi.fn() }));
vi.mock("../api/_lib/sensitiveSupabase.js", () => ({ createSensitiveServiceClient: vi.fn() }));

const [ORG, FILE, OTHER] = Array.from({ length: 3 }, () => randomUUID());
const KEYS = { VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "public-key", SUPABASE_SERVICE_ROLE_KEY: "server-key", SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString("base64") }), SENSITIVE_DATA_ACTIVE_KEY: "v1" };
const ring = sensitiveKeyring("saas", KEYS);
const words = Buffer.from("a private document");
const target = (more = {}) => ({ id: FILE, organization_id: ORG, size_bytes: words.length, object_name: "a/b.pdf", mime_type: "application/pdf", ...more });
// A pretended size: enough for a check, without the bytes.
const sized = (length) => ({ length });

const KINDS = [
  { name: "a case's document", route: caseFiles, more: {}, table: "member_case_files", chunks: "sensitive_case_chunks", seal: encryptCaseDocument, open: decryptCaseDocument, part: chunkContext, join: assembleCaseChunks, wanted: "sensitive_case_upload_target", keep: "set_sensitive_case_envelope", current: "sensitive_case_read_current", nested: "member_cases" },
  { name: "a member's own evidence", route: caseFiles, more: { kind: "evidence_log" }, table: "member_evidence_log_files", chunks: "sensitive_evidence_log_chunks", seal: encryptEvidenceLogDocument, open: decryptEvidenceLogDocument, part: evidenceLogChunkContext, join: assembleEvidenceLogChunks, wanted: "sensitive_evidence_log_upload_target", keep: "set_sensitive_evidence_log_envelope", current: "sensitive_evidence_log_read_current" },
  { name: "a leave form's attachment", route: formFiles, more: {}, table: "member_form_files", chunks: "sensitive_form_chunks", seal: encryptFormDocument, open: decryptFormDocument, part: formChunkContext, join: assembleFormChunks, wanted: "sensitive_form_upload_target", keep: "set_sensitive_form_envelope", current: "sensitive_form_read_current", nested: "member_forms" },
];

let answers;
let done;
beforeEach(() => {
  answers = {};
  done = [];
  for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
  const answer = (name) => (typeof answers[name] === "function" ? answers[name]() : answers[name] ?? { data: null });
  const database = (who) => ({
    rpc: async (name, args) => { done.push([who, name, args]); return answer(name); },
    from: (table) => {
      const chain = { then: (ok, no) => Promise.resolve().then(() => answer(table)).then(ok, no), single: async () => answer(table), order: async (...args) => { done.push([who, "order", ...args]); return answer(table); } };
      for (const step of ["select", "eq", "gt", "lt", "delete", "upsert"]) chain[step] = (...args) => { done.push([who, step, table, ...args]); return chain; };
      return chain;
    },
    storage: { from: (bucket) => ({ upload: async (...args) => { done.push([who, "store", bucket, ...args]); return answer("store"); }, remove: async (names) => { done.push([who, "remove", bucket, names]); return answer("remove"); } }) },
  });
  vi.mocked(createClient).mockImplementation(() => database("caller"));
  vi.mocked(createSensitiveServiceClient).mockImplementation(() => database("server"));
  vi.mocked(createSensitiveStorage).mockImplementation(() => ({ download: async (name) => { done.push(["caller", "download", name]); return answer("download"); } }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

async function call(kind, body) {
  const out = { headers: {} };
  await kind.route({ method: "POST", headers: { host: "app.unionground.test", authorization: "Bearer caller" }, body: { fileId: FILE, ...kind.more, ...body } }, {
    status(code) { out.code = code; return this; }, setHeader(name, value) { out.headers[name] = value; return this; }, end(text) { out.body = Buffer.isBuffer(text) ? Buffer.from(text) : JSON.parse(text); },
  });
  return out;
}
const names = () => done.map(([, name]) => name);

describe.each(KINDS)("$name", (kind) => {
  const row = (more = {}, bytes = words) => {
    const sealed = kind.seal(bytes, target({ size_bytes: bytes.length }), ring);
    const { organization_id, ...rest } = target({ size_bytes: bytes.length, encrypted_content: sealed.envelope, ...more });
    return { stored: sealed.ciphertext, data: kind.nested ? { ...rest, [kind.nested]: { organization_id } } : { ...rest, organization_id } };
  };
  const blob = (bytes) => ({ data: { size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer }, error: null });

  it("is sealed and opened only in its full length, for its own file and union", () => {
    const { ciphertext, envelope } = kind.seal(words, target(), ring);
    const open = (more = {}, bytes = ciphertext) => kind.open(bytes, target({ encrypted_content: envelope, ...more }), ring).toString();
    expect(open()).toBe("a private document");
    expect(envelope.payload).not.toHaveProperty("ciphertext");
    for (const more of [{ size_bytes: words.length + 1 }, { encrypted_content: null }]) expect(() => open(more)).toThrow("sensitive-document-unavailable");
    expect(() => open({}, ciphertext.subarray(1))).toThrow("sensitive-document-unavailable");
    for (const more of [{ id: OTHER }, { organization_id: OTHER }]) expect(() => open(more)).toThrow("sensitive-data-key");
    for (const [bytes, size] of [[words, words.length + 1], [Buffer.alloc(0), 0], [sized(MAX + 1), MAX + 1]]) expect(() => kind.seal(bytes, target({ size_bytes: size }), ring)).toThrow("sensitive-document-size");
    expect(kind.seal(words, target({ size_bytes: String(words.length) }), ring).ciphertext).toHaveLength(words.length);
  });

  it("names each part of its own ten", () => {
    expect(kind.part(target(), 0).purpose).toMatch(/-chunk-a$/);
    expect(kind.part(target(), 9)).toMatchObject({ organization: ORG, record: FILE, field: "bytes", purpose: expect.stringMatching(/-chunk-j$/) });
    for (const index of [-1, 10, 1.5, "1", null, undefined]) expect(() => kind.part(target(), index)).toThrow("sensitive-document-chunk-refused");
  });

  it("is put together only from every part, once, in order and whole", async () => {
    const bytes = randomBytes(PART + 5);
    const whole = target({ size_bytes: bytes.length });
    const cut = (from, to, index) => ({ chunk_index: index, envelope: encryptSensitive(bytes.subarray(from, to), kind.part(whole, index), ring) });
    const parts = [cut(0, PART, 0), cut(PART, PART + 5, 1)];
    const join = (answer, file = whole) => { answers[kind.chunks] = answer; return kind.join(createSensitiveServiceClient(), file, ring); };
    expect((await join({ data: parts })).equals(bytes)).toBe(true);
    expect(done.filter(([, step]) => ["eq", "gt"].includes(step))).toEqual([["server", "eq", kind.chunks, "file_id", FILE], ["server", "gt", kind.chunks, "expires_at", expect.any(String)]]);
    for (const wrong of [{ data: parts, error: { code: "57014" } }, { data: null }, { data: parts.slice(0, 1) }, { data: [...parts, parts[1]] }, { data: [parts[1], parts[0]] }, { data: [{ ...parts[0], chunk_index: 1 }, parts[1]] }, { data: [cut(0, PART - 1, 0), parts[1]] }, { data: [parts[0], cut(PART, PART + 4, 1)] }]) await expect(join(wrong)).rejects.toThrow("sensitive-document-incomplete");
    // Eleven parts in good order: the number alone is too much.
    const eleven = Array.from({ length: 11 }, (_, index) => ({ chunk_index: index, envelope: index < 10 ? encryptSensitive(Buffer.alloc(PART), kind.part(target({ size_bytes: MAX + 1 }), index), ring) : parts[0].envelope }));
    await expect(join({ data: eleven }, target({ size_bytes: MAX + 1 }))).rejects.toThrow("sensitive-document-incomplete");
    await expect(join({ data: [parts[0], { ...parts[1], envelope: parts[0].envelope }] })).rejects.toThrow("sensitive-data-key");
  });

  it("takes no request in another shape", async () => {
    for (const body of [{ action: "delete" }, { action: undefined }, { action: "read", fileId: undefined }, { action: "read", fileId: `${FILE}x` }, { action: "read", fileId: `x${FILE}` }, ...(kind.route === caseFiles ? [{ action: "read", kind: "photo" }] : [])]) expect((await call(kind, body)).code, JSON.stringify(body)).toBe(400);
    for (const offset of [-PART, 1.5, 7, MAX, "0", null]) expect((await call(kind, { action: "read", offset })).code).toBe(400);
    for (const action of ["upload", "chunk"]) for (const bytes of [undefined, 7, "A".repeat(Math.ceil(PART / 3) * 4 + 1)]) expect((await call(kind, { action, bytes })).code).toBe(413);
    expect(done).toEqual([]);
  });

  it("keeps no sign-in of the caller", async () => {
    await call(kind, { action: "read" });
    expect(vi.mocked(createClient).mock.calls[0][2]).toEqual({ global: { headers: { Authorization: "Bearer caller" } }, auth: { persistSession: false, autoRefreshToken: false } });
  });

  describe("on its way in", () => {
    const base64 = words.toString("base64");
    beforeEach(() => { answers[kind.wanted] = { data: target() }; answers[kind.keep] = { data: true }; });

    it("is stored sealed, never over another file", async () => {
      expect(await call(kind, { action: "upload", bytes: base64 })).toMatchObject({ code: 200, body: { fileId: FILE, status: "uploaded" } });
      const [who, , bucket, name, bytes, options] = done.find(([, step]) => step === "store");
      expect([who, bucket, name, options]).toEqual(["server", kind.nested === "member_forms" ? "member-form-files" : "case-files", "a/b.pdf", { contentType: "application/pdf", upsert: false }]);
      expect(bytes.includes(words)).toBe(false);
      expect(names().slice(0, 3)).toEqual([kind.wanted, kind.keep, "store"]);
    });

    it("is refused when the database does not name it, names a wrong size or fails", async () => {
      for (const [answer, code] of [[{ error: { code: "42501" }, status: 403, data: target() }, 403], [{ data: null }, 403], [{ error: { code: "57014" }, status: 500 }, 503], [{ data: target({ size_bytes: 0 }) }, 413], [{ data: target({ size_bytes: MAX + 1 }) }, 413]]) {
        answers[kind.wanted] = answer;
        expect((await call(kind, { action: "upload", bytes: base64 })).code).toBe(code);
      }
      expect(new Set(names())).toEqual(new Set([kind.wanted]));
    });

    it("is not stored when its text is broken, its key was not kept or its size is another", async () => {
      expect((await call(kind, { action: "upload", bytes: `${base64}\n` })).code).toBe(400);
      expect((await call(kind, { action: "upload", bytes: "YQ==" })).code).toBe(503);
      for (const [answer, code] of [[{ data: false }, 409], [{ data: "true" }, 409], [{ data: true, error: { code: "42501" } }, 503]]) { answers[kind.keep] = answer; expect((await call(kind, { action: "upload", bytes: base64 })).code).toBe(code); }
      expect(names()).not.toContain("store");
      answers[kind.keep] = { data: true };
      answers.store = { error: { message: "exists" } };
      expect((await call(kind, { action: "upload", bytes: base64 })).code).toBe(503);
    });

    it("comes in parts of the right length and place only", async () => {
      answers[kind.wanted] = { data: target({ size_bytes: PART + 3 }) };
      const send = async (index, bytes) => (await call(kind, { action: "chunk", index, bytes: typeof bytes === "string" ? bytes : bytes.toString("base64") })).code;
      for (const index of [-1, 2, 0.5, "0", undefined]) expect(await send(index, Buffer.from("abc"))).toBe(400);
      expect([await send(1, Buffer.from("ab")), await send(1, "YWJj\n"), await send(0, Buffer.from("abc"))]).toEqual([400, 400, 400]);
      // A place outside the file is refused also when the length would fit it.
      expect([await send(-1, Buffer.alloc(PART)), await send(0.5, Buffer.alloc(PART / 2 + 3))]).toEqual([400, 400]);
      answers[kind.wanted] = { data: target({ size_bytes: PART }) };
      expect(await send(1, "")).toBe(400);
      expect(names()).not.toContain("upsert");
      answers[kind.wanted] = { data: target({ size_bytes: PART + 3 }) };
      expect([await send(1, Buffer.from("abc")), await send(0, Buffer.alloc(PART))]).toEqual([200, 200]);
      const [, , , saved] = done.find(([, step]) => step === "upsert");
      expect(saved).toMatchObject({ file_id: FILE, chunk_index: 1, envelope: { record: FILE, organization: ORG } });
      expect(new Date(saved.expires_at) - Date.now()).toBeLessThanOrEqual(3_600_000);
      answers[kind.chunks] = { error: { code: "42501" } };
      expect(await send(1, Buffer.from("abc"))).toBe(503);
    });

    it("is finished only when all parts are there, and then leaves none behind", async () => {
      answers[kind.chunks] = { data: [] };
      expect((await call(kind, { action: "finish" })).code).toBe(503);
      expect(names()).not.toContain(kind.keep);
      done = [];
      answers[kind.chunks] = { data: [{ chunk_index: 0, envelope: encryptSensitive(words, kind.part(target(), 0), ring) }] };
      expect((await call(kind, { action: "finish" })).code).toBe(200);
      expect(names().slice(-2)).toEqual(["delete", "eq"]);
      done = [];
      await call(kind, { action: "upload", bytes: base64 });
      expect(names()).not.toContain("delete");
    });
  });

  describe("on its way out", () => {
    it("is read as the caller, and not kept by anybody on the way", async () => {
      const { stored, data } = row();
      answers[kind.table] = { data };
      answers.download = blob(stored);
      for (const offset of [undefined, "full", 0]) {
        const { code, headers, body } = await call(kind, { action: "read", offset });
        expect([code, body.toString()]).toEqual([200, "a private document"]);
        expect(headers).toEqual({ "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Sensitive-Total-Bytes": String(words.length), "X-Sensitive-Data-Version": data.encrypted_content.dataVersion });
      }
      expect(done.every(([who]) => who === "caller")).toBe(true);
      expect(createSensitiveStorage).toHaveBeenCalledWith("https://project.supabase.co", "public-key", expect.objectContaining({ token: "caller" }));
    });

    it("comes in windows when it is large", async () => {
      const bytes = randomBytes(4 * PART + 9);
      const { stored, data } = row({}, bytes);
      answers[kind.table] = { data };
      answers.download = blob(stored);
      const read = async (offset) => (await call(kind, { action: "read", offset })).body;
      expect((await read("full")).equals(bytes.subarray(0, PART))).toBe(true);
      expect((await read(4 * PART)).equals(bytes.subarray(4 * PART))).toBe(true);
    });

    it("is refused when the database does not show it, whatever row came along", async () => {
      const { data } = row();
      for (const [answer, code] of [[{ data, error: { code: "PGRST116" }, status: 406 }, 403], [{ data: null }, 403], [{ data, error: { code: "57014" }, status: 500 }, 503]]) { answers[kind.table] = answer; expect((await call(kind, { action: "read" })).code).toBe(code); }
      expect(names()).not.toContain("download");
    });

    it("asks to be checked again only when the database says that it is no longer current", async () => {
      answers[kind.table] = { data: row().data };
      const read = async (failure, verdict) => { answers.download = { error: "x", failure }; answers[kind.current] = verdict; done = []; return [(await call(kind, { action: "read" })).code, names().includes(kind.current)]; };
      for (const failure of ["absent", "denied"]) {
        expect(await read(failure, { data: false })).toEqual([409, true]);
        for (const verdict of [{ data: true }, { data: null }, { data: false, error: { code: "57014" } }]) expect(await read(failure, verdict)).toEqual([503, true]);
      }
      expect(await read("unavailable", { data: false })).toEqual([503, false]);
      for (const download of [null, {}, { data: null }, { data: { size: 1 } }, { data: { arrayBuffer: async () => { throw new Error("cut"); } } }, () => { throw new Error("down"); }]) { answers.download = download; if (download === null) answers.download = () => null; expect((await call(kind, { action: "read" })).code).toBe(503); }
    });

    it("is never answered with bytes that do not open", async () => {
      const { stored, data } = row();
      answers[kind.table] = { data };
      for (const bytes of [stored.subarray(1), Buffer.from("x".repeat(stored.length))]) { answers.download = blob(bytes); expect(await call(kind, { action: "read" })).toMatchObject({ code: 503, body: { error: "sensitive-data-key-or-backfill-unavailable" } }); }
    });
  });
});

describe("a leave form's attachment that is removed", () => {
  const form = KINDS[2];
  const asked = { remove: "request_member_form_file_removal", "delete-archived": "request_archived_member_form_file_deletion" };
  const named = { data: { id: FILE, bucketId: "member-form-files", objectName: "a/b.pdf" } };
  const gone = { data: { id: FILE, deleted: true } };
  const run = async (action, request, finish = gone, remove = {}) => { Object.assign(answers, { [asked[action]]: request, finalize_member_form_file_removal: finish, remove }); done = []; return (await call(form, { action })).code; };

  it.each(["remove", "delete-archived"])("is gone only after storage and database both said so (%s)", async (action) => {
    expect(await run(action, named)).toBe(200);
    expect(done.map(([who, step]) => [who, step])).toEqual([["caller", asked[action]], ["server", "remove"], ["caller", "finalize_member_form_file_removal"]]);
    expect(done[1].slice(2)).toEqual(["member-form-files", ["a/b.pdf"]]);
    expect(await run(action, named, gone, { error: { message: "Object not found" } })).toBe(200);
    expect(await run(action, named, gone, { error: { message: "timeout" } })).toBe(503);
    expect(names()).not.toContain("finalize_member_form_file_removal");
    for (const finish of [{ ...gone, error: { code: "57014" } }, { data: { id: OTHER, deleted: true } }, { data: { id: FILE, deleted: "true" } }, { data: null }]) expect(await run(action, named, finish)).toBe(503);
  });

  it.each(["remove", "delete-archived"])("touches no file the database did not name (%s)", async (action) => {
    const no = { data: null };
    for (const data of [null, { ...named.data, bucketId: "case-files" }, { ...named.data, objectName: "" }, { ...named.data, objectName: ["a"] }, ...(action === "delete-archived" ? [{ ...named.data, id: OTHER }] : [])]) { expect(await run(action, { data }, no)).toBe(403); expect(names()).not.toContain("remove"); }
    expect(await run(action, { ...named, error: { code: "42501" }, status: 403 }, no)).toBe(403);
    expect(await run(action, { ...named, error: { code: "57014" }, status: 500 }, no)).toBe(503);
    expect(await run(action, () => { throw new Error("down"); }, no)).toBe(503);
    expect(done.every(([, step]) => step !== "remove")).toBe(true);
  });

  it("stays in the archive when it is archived, and says so only for this file", async () => {
    expect(await run("remove", { data: { id: FILE, archived: true } })).toBe(200);
    expect(names()).toEqual(["request_member_form_file_removal"]);
    expect(await run("remove", { data: { id: OTHER, archived: true } })).toBe(503);
    expect(await run("remove", { data: { ...named.data, archived: "true" } })).toBe(200);
    expect(names()).toContain("remove");
  });

  it("counts as deleted after a lost answer only when the database confirms this file", async () => {
    const lost = { error: { code: "P0002" }, status: 400 };
    expect(await run("delete-archived", lost, gone)).toBe(200);
    for (const finish of [{ ...gone, error: { code: "42501" } }, { data: { id: OTHER, deleted: true } }, { data: { id: FILE, deleted: false } }, { data: null }, () => { throw new Error("down"); }]) { expect(await run("delete-archived", lost, finish)).toBe(403); expect(names()).not.toContain("remove"); }
  });
});

describe("a sealed file during its inspection", () => {
  const backend = { url: "https://project.supabase.co", serviceRoleKey: "server", surface: "saas" };
  const wanted = { fileId: FILE, attemptId: OTHER, objectName: "a/b.pdf" };

  it.each([["a case's document", encryptCaseDocument, decryptInspectedCaseDocument, "sensitive_case_inspection_metadata"], ["a member's own evidence", encryptEvidenceLogDocument, decryptInspectedEvidenceLogDocument, "sensitive_evidence_log_inspection_metadata"]])("%s opens only for the file and attempt that were named", async (_, seal, open, name) => {
    const { ciphertext, envelope } = seal(words, target(), ring);
    const data = target({ encrypted_content: envelope });
    answers[name] = { data };
    expect((await open(backend, wanted, ciphertext)).toString()).toBe("a private document");
    expect(done).toEqual([["server", name, { p_file_id: FILE, p_attempt_id: OTHER }]]);
    for (const answer of [{ data, error: { code: "57014" } }, { data: null }, { data: { ...data, id: OTHER } }, { data: { ...data, object_name: "a/c.pdf" } }]) { answers[name] = answer; await expect(open(backend, wanted, ciphertext)).rejects.toThrow("sensitive-document-unavailable"); }
  });

  it("a leave form's attachment is sealed, open or unknown, never guessed", async () => {
    const look = (answer) => { answers.sensitive_form_inspection_metadata = answer; return sealedFormInspectionRow(backend, wanted); };
    await expect(look({ data: target() })).resolves.toEqual(target());
    await expect(look({ data: null })).resolves.toBeNull();
    for (const answer of [{ data: null, error: { code: "57014" } }, { data: target({ id: OTHER }) }, { data: target({ object_name: "a/c.pdf" }) }]) await expect(look(answer)).rejects.toThrow("sensitive-document-unavailable");
  });
});

describe("a private file fetched for its inspection", () => {
  const backend = { url: "https://project.supabase.co", serviceRoleKey: "server" };
  const file = { bucketId: "case-files", objectName: "a/b c.pdf", sizeBytes: 5 };
  const fetched = vi.fn();
  const reply = (chunks, headers = {}, init = {}) => async () => new Response(new ReadableStream({ start(out) { for (const part of chunks) out.enqueue(Buffer.from(part)); out.close(); } }), { status: 200, headers, ...init });
  const get = (more = {}, answer = reply(["ab", "cde"]), over = {}, options = { signal: new AbortController().signal }) => { fetched.mockReset().mockImplementation(answer); return downloadPrivateObjectBytes({ ...backend, ...over }, { ...file, ...more }, { fetch: fetched, ...options }); };

  it("comes from one fixed place", async () => {
    expect((await get()).toString()).toBe("abcde");
    expect(fetched).toHaveBeenCalledWith("https://project.supabase.co/storage/v1/object/authenticated/case-files/a/b%20c.pdf", expect.objectContaining({ method: "GET", redirect: "error" }));
    expect((await get({ sizeBytes: 5 }, undefined, { url: "http://127.0.0.1:54321" })).toString()).toBe("abcde");
  });

  it.each([
    ...["not an address", "http://project.supabase.co", "ftp://127.0.0.1", "https://user@project.supabase.co", "https://:word@project.supabase.co", "https://project.supabase.co/path", "https://project.supabase.co/?a=1", "https://project.supabase.co/#a"].map((url) => [`from ${url}`, {}, { url }]),
    ["without a key", {}, { serviceRoleKey: "" }], ["with a key that is no text", {}, { serviceRoleKey: 7 }], ["from another bucket", { bucketId: "avatars" }],
    ...["", "a//b", "/a", "a/", "../b", "a/../b", "a/./b", "a\\b", "a\nb", "a\u007fb", "a".repeat(1025), 7, null].map((objectName) => [`named ${JSON.stringify(objectName)?.slice(0, 20)}`, { objectName }]),
    ...[0, -1, 1.5, "5", null, 10 * 1024 * 1024 + 1].map((sizeBytes) => [`of ${sizeBytes} bytes`, { sizeBytes }]),
    ["with a digest that is none", { sha256: "abc" }], ["with a digest and more", { sha256: `${"a".repeat(64)} ` }],
  ])("is not asked for %s", async (_, more, over = {}) => {
    await expect(get(more, undefined, over)).rejects.toThrow("private-file-storage-target");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("counts only in its exact length and content", async () => {
    const sha256 = createHash("sha256").update("abcde").digest("hex");
    expect((await get({ sha256 })).toString()).toBe("abcde");
    expect((await get({}, reply(["abcde"], { "content-length": "5" }))).toString()).toBe("abcde");
    await expect(get({ sha256: "a".repeat(64) })).rejects.toThrow("private-file-storage-digest");
    for (const answer of [reply(["abcd"]), reply(["abc", "def"]), reply(["abcde"], { "content-length": "6" }), reply(["abcde"], { "content-length": "5x" }), reply(["abcde"], { "content-length": "05" })]) await expect(get({}, answer)).rejects.toThrow("private-file-storage-size");
    for (const answer of [reply(["abcde"], {}, { status: 404 }), async () => new Response(null, { status: 200 }), async () => { throw new Error("https://project.supabase.co/secret"); }, async () => new Response(new ReadableStream({ pull() { throw new Error("secret"); } }))]) await expect(get({}, answer)).rejects.toThrow(/^private-file-storage-unavailable$/);
  });

  it("stops with its time budget", async () => {
    const over = new AbortController();
    over.abort();
    for (const options of [{}, { signal: over.signal }]) { await expect(get({}, undefined, {}, options)).rejects.toThrow("private-file-storage-budget"); expect(fetched).not.toHaveBeenCalled(); }
    const later = new AbortController();
    await expect(get({}, async () => { later.abort(); return reply(["abcde"])(); }, {}, { signal: later.signal })).rejects.toThrow("private-file-storage-budget");
  });
});
