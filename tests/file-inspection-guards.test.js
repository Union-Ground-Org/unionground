// @vitest-environment node
//
// A file is called clean only when the structure check and the virus scan both
// looked at the same bytes of the file the database named, and the database
// wrote the result down. The same cases run over the members' files and the
// public document contributions. The second half holds what a contribution may
// say about itself and where its bytes may go.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import privateFiles from "../api/private-files.js";
import { decryptInspectedCaseDocument, decryptInspectedEvidenceLogDocument } from "../api/_lib/sensitiveCaseDocuments.js";
import { decryptInspectedFormDocument, sealedFormInspectionRow } from "../api/_lib/sensitiveFormDocuments.js";
import { downloadPrivateObjectBytes } from "../api/_lib/privateFileDownload.js";
import { inspectPrivateFileInWorker } from "../api/_lib/privateFileInspection.js";
import { scanPrivateFileWithClamd } from "../api/_lib/privateFileScanner.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

vi.mock("../api/_lib/sensitiveCaseDocuments.js", () => ({ decryptInspectedCaseDocument: vi.fn(), decryptInspectedEvidenceLogDocument: vi.fn() }));
vi.mock("../api/_lib/sensitiveFormDocuments.js", () => ({ sealedFormInspectionRow: vi.fn(), decryptInspectedFormDocument: vi.fn() }));
vi.mock("../api/_lib/privateFileDownload.js", () => ({ downloadPrivateObjectBytes: vi.fn() }));
vi.mock("../api/_lib/privateFileInspection.js", () => ({ inspectPrivateFileInWorker: vi.fn() }));
vi.mock("../api/_lib/privateFileScanner.js", async (real) => ({ ...await real(), scanPrivateFileWithClamd: vi.fn() }));

const DB = "https://fixtureproject.supabase.co";
const [FILE, OWNER, ATTEMPT, OBJECT, OTHER] = Array.from({ length: 5 }, () => randomUUID());
const RECEIPT = "r".repeat(43);
const SHA = "a".repeat(64);
const stored = Buffer.from("stored bytes");
const opened = Buffer.from("opened bytes");
const finding = { sha256: SHA, sizeBytes: 12, mimeType: "text/plain" };
const scanned = { ...finding, verdict: "clean", engine: "ClamAV", signatureVersion: 1, signatureDate: "d", scannedAt: "s" };
const ORIGIN = "https://app.unionground.test";

let named;
let written;
let calls;
beforeEach(() => {
  calls = [];
  written = { status: "clean", recorded: true };
  for (const [name, value] of Object.entries({
    VITE_SUPABASE_URL: DB, UNIONGROUND_SUPABASE_PROJECT_REF: "fixtureproject", VITE_SUPABASE_PUBLISHABLE_KEY: "public-key", SUPABASE_SERVICE_ROLE_KEY: "server-key", PUBLIC_SITE_APP_ORIGIN: ORIGIN, PUBLIC_INTEREST_RATE_LIMIT_SECRET: "k".repeat(32),
    PRIVATE_FILE_SCANNER_HOST: "scanner.example.invalid", PRIVATE_FILE_SCANNER_PORT: "3311", PRIVATE_FILE_SCANNER_CA: "ca", PRIVATE_FILE_SCANNER_CERT: "cert", PRIVATE_FILE_SCANNER_KEY: "key",
    PRIVATE_FILE_SCANNER_EXPECTED_SPKI: "OVEdIiR2/Nn5dSKQFZlJ8sQtCnfYZGHxna0gdgzuW8c=", PRIVATE_FILE_SCANNER_ENGINE_MIN: "1.5.4",
  })) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
    const name = String(url).slice(DB.length);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ name, body });
    const answer = name.includes("/finish_") ? (typeof written === "function" ? written(body) : written) : named;
    if (answer instanceof Error) throw answer;
    return Response.json(answer ?? null);
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(downloadPrivateObjectBytes).mockResolvedValue(stored);
  vi.mocked(inspectPrivateFileInWorker).mockResolvedValue(finding);
  vi.mocked(scanPrivateFileWithClamd).mockResolvedValue(scanned);
  vi.mocked(sealedFormInspectionRow).mockResolvedValue(null);
  for (const open of [decryptInspectedCaseDocument, decryptInspectedEvidenceLogDocument]) vi.mocked(open).mockResolvedValue(opened);
  vi.mocked(decryptInspectedFormDocument).mockReturnValue(opened);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetAllMocks(); });

async function call(handler, body, headers = {}) {
  const out = { headers: {} };
  await handler({ method: "POST", url: "/api", headers: { host: "app.unionground.test", origin: ORIGIN, authorization: "Bearer caller", "x-vercel-forwarded-for": "203.0.113.7", ...headers }, body }, {
    status(code) { out.code = code; return this; }, setHeader(name, value) { out.headers[name] = value; return this; }, end(text) { out.body = JSON.parse(text); },
  });
  return out;
}
const verdicts = () => calls.filter(({ name }) => name.includes("/finish_")).map(({ body }) => body.p_verdict);

const row = (bucketId, more = {}) => ({ fileId: FILE, attemptId: ATTEMPT, objectId: OBJECT, objectVersion: null, bucketId, objectName: "a/b.txt", filename: "b.txt", mimeType: "text/plain", sizeBytes: 12, sha256: SHA, current: false, ...more });
const ROUTES = [
  ["a member's file", privateFiles, { kind: "task", fileId: FILE }, "chapter-task-files", { attempt: "p_attempt_id", rejected: 422 }],
];

describe.each(ROUTES)("%s", (_, handler, body, bucket, { rejected }) => {
  const check = (more = {}) => { named = row(bucket, more); calls = []; return call(handler, body); };

  it("is clean when both checks and the database agree", async () => {
    expect(await check()).toMatchObject({ code: 200, body: { fileId: FILE, status: "clean" } });
    expect(calls.at(-1).body).toEqual({ p_attempt_id: ATTEMPT, p_verdict: "clean", p_sha256: SHA, p_engine: "ClamAV", p_signature_version: 1, p_signature_updated_at: "d", p_scanned_at: "s" });
    expect(inspectPrivateFileInWorker).toHaveBeenCalledWith(stored, { filename: "b.txt", mimeType: "text/plain", expectedSize: 12 });
  });

  it("is never clean when the checks looked at different things", async () => {
    for (const [first, second] of [[{ sha256: "b".repeat(64) }, {}], [{ sizeBytes: 11 }, {}], [{ mimeType: "application/pdf" }, {}], [{}, { sha256: "b".repeat(64) }], [{}, { sizeBytes: 11 }], [{}, { verdict: "unknown" }], [{}, { verdict: undefined }]]) {
      vi.mocked(inspectPrivateFileInWorker).mockResolvedValue({ ...finding, ...first });
      vi.mocked(scanPrivateFileWithClamd).mockResolvedValue({ ...scanned, ...second });
      expect((await check()).code).toBe(503);
      expect(verdicts()).toEqual(["failed"]);
    }
  });

  it("is never clean when the database did not write it down", async () => {
    for (const answer of [null, {}, { status: "failed", recorded: true }, { status: "blocked2", recorded: true }, new Error("down")]) { written = answer; expect((await check()).code).toBe(503); }
  });

  it("is rejected when the scan finds something", async () => {
    vi.mocked(scanPrivateFileWithClamd).mockResolvedValue({ ...scanned, verdict: "blocked" });
    written = { status: "blocked", recorded: true };
    const { code, body: answer } = await check();
    expect(code).toBe(rejected);
    expect(JSON.stringify(answer)).not.toContain("clean");
    expect(verdicts()).toEqual(["blocked"]);
  });

  it("is rejected for its structure, but not for a check that ran out of time", async () => {
    written = (sent) => ({ status: sent.p_verdict, recorded: true });
    for (const reason of ["executable", "executable-script", "mime-mismatch", "size-mismatch", "text-control", "image-crc", "archive-nested", "pdf-encrypted"]) {
      vi.mocked(inspectPrivateFileInWorker).mockRejectedValue(new Error(`private-file-${reason}`));
      expect((await check()).code, reason).toBe(rejected);
      expect(verdicts()).toEqual(["blocked"]);
    }
    for (const reason of ["private-file-inspection-budget", "private-file-pdf-budget", "private-file-image-busy", "private-file-pdf-decoder-contract", "private-file-inspection-failed", "x private-file-pdf-x", "private-file-executables", ""]) {
      vi.mocked(inspectPrivateFileInWorker).mockRejectedValue(new Error(reason));
      expect((await check()).code, reason).toBe(503);
      expect(verdicts()).toEqual(["failed"]);
    }
  });

  it("is not fetched unless the database named exactly this file", async () => {
    for (const more of [{ fileId: OTHER }, { bucketId: "case-files" }, { attemptId: null }, { attemptId: "x" }, { objectId: null }, { objectId: "x" }, ...(handler === privateFiles ? [{ objectVersion: undefined }, { objectVersion: 7 }, { objectVersion: "v".repeat(101) }] : [{ filename: null }, { mimeType: null }, { sizeBytes: "12" }])]) expect((await check(more)).code, JSON.stringify(more)).toBe(503);
    named = null;
    expect((await call(handler, body)).code).toBe(503);
    expect(downloadPrivateObjectBytes).not.toHaveBeenCalled();
    expect(verdicts()).toEqual([]);
  });

  it("is refused in another shape before the database is asked", async () => {
    const wrong = handler === privateFiles
      ? [null, "text", [], {}, { kind: "task" }, { ...body, more: 1 }, { ...body, kind: "toString" }, { ...body, kind: ["task"] }, { ...body, fileId: `${FILE}x` }, { ...body, fileId: `x${FILE}` }, { ...body, fileId: [FILE] }]
      : [null, "{", "[]", [], {}, { ...body, action: "delete" }, { ...body, contributionId: "x" }, { ...body, contributionId: undefined }, { ...body, fileId: `${FILE}x` }, { ...body, receipt: `${RECEIPT}x` }, { ...body, receipt: "short" }, { ...body, receipt: [RECEIPT] }];
    calls = [];
    for (const one of wrong) expect((await call(handler, one)).code, JSON.stringify(one)).toBe(400);
    expect(calls).toEqual([]);
  });

  it("waits for no missing scanner set-up", async () => {
    vi.stubEnv("PRIVATE_FILE_SCANNER_HOST", "");
    expect((await check()).code).toBe(503);
    expect(calls.filter(({ name }) => /inspection/.test(name))).toEqual([]);
  });
});

describe("a member's sealed file", () => {
  it.each([["case", "case-files", decryptInspectedCaseDocument], ["evidence_log", "case-files", decryptInspectedEvidenceLogDocument], ["form", "member-form-files", decryptInspectedFormDocument]])("is opened before it is checked (%s)", async (kind, bucket, open) => {
    named = row(bucket);
    if (kind === "form") vi.mocked(sealedFormInspectionRow).mockResolvedValue({ id: FILE });
    expect((await call(privateFiles, { kind, fileId: FILE })).code).toBe(200);
    expect(open).toHaveBeenCalledTimes(1);
    // The stored bytes are sealed, so the digest of the open file cannot be asked of them.
    expect(downloadPrivateObjectBytes).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sha256: null }), expect.anything());
    expect(vi.mocked(inspectPrivateFileInWorker).mock.calls[0][0]).toBe(opened);
    expect(vi.mocked(scanPrivateFileWithClamd).mock.calls[0][0]).toBe(opened);
  });

  it("that is not sealed is held to its digest", async () => {
    named = row("member-form-files");
    expect((await call(privateFiles, { kind: "form", fileId: FILE })).code).toBe(200);
    expect(downloadPrivateObjectBytes).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sha256: SHA }), expect.anything());
    expect(decryptInspectedFormDocument).not.toHaveBeenCalled();
  });
});
