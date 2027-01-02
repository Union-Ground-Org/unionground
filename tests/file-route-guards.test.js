// @vitest-environment node
//
// The two routes that decide whether an uploaded file counts as checked (a
// member's or union's private file, and a document sent in from outside), and
// the store of sealed files behind them: a verdict counts only when the
// database confirms it, and a file is called gone only on a full, consistent
// answer of the store. The download, the inspection and the scanner are faked.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import privateRoute from "../api/private-files.js";
import { downloadPrivateObjectBytes } from "../api/_lib/privateFileDownload.js";
import { inspectPrivateFileInWorker } from "../api/_lib/privateFileInspection.js";
import { scanPrivateFileWithClamd } from "../api/_lib/privateFileScanner.js";
import { sealedFormInspectionRow } from "../api/_lib/sensitiveFormDocuments.js";
import { createSensitiveStorage } from "../api/_lib/sensitiveStorage.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

vi.mock("../api/_lib/privateFileDownload.js", () => ({ downloadPrivateObjectBytes: vi.fn() }));
vi.mock("../api/_lib/privateFileInspection.js", () => ({ inspectPrivateFileInWorker: vi.fn() }));
vi.mock("../api/_lib/privateFileScanner.js", async (original) => ({ ...await original(), scanPrivateFileWithClamd: vi.fn() }));
vi.mock("../api/_lib/sensitiveFormDocuments.js", () => ({ sealedFormInspectionRow: vi.fn(), decryptInspectedFormDocument: vi.fn() }));

const uuid = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const [SENT, FILE, SECOND, ATTEMPT, OBJECT] = ["1", "2", "3", "4", "5"].map(uuid);
const bytes = Buffer.from("made-up file");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const SCAN = { verdict: "clean", sizeBytes: bytes.length, sha256, engine: "ClamAV 1.5.4", signatureVersion: 1, signatureDate: "2026-12-01T00:00:00Z", scannedAt: "2026-12-01T00:00:00Z" };
const ENV = {
  VITE_SUPABASE_URL: "https://fixtureproject.supabase.co", UNIONGROUND_SUPABASE_PROJECT_REF: "fixtureproject", VITE_SUPABASE_PUBLISHABLE_KEY: "public-key", SUPABASE_SERVICE_ROLE_KEY: "server-key", PUBLIC_SITE_APP_ORIGIN: "https://app.unionground.test", PUBLIC_INTEREST_RATE_LIMIT_SECRET: "m".repeat(40),
  PRIVATE_FILE_SCANNER_HOST: "scanner.example.invalid", PRIVATE_FILE_SCANNER_PORT: "3311", PRIVATE_FILE_SCANNER_CA: "ca", PRIVATE_FILE_SCANNER_CERT: "cert", PRIVATE_FILE_SCANNER_KEY: "key",
  PRIVATE_FILE_SCANNER_EXPECTED_SPKI: createHash("sha256").update("scanner").digest("base64"), PRIVATE_FILE_SCANNER_ENGINE_MIN: "1.5.4",
};

let answers;
let asked;
beforeEach(() => {
  answers = {};
  asked = [];
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url, init) => {
    const name = String(url).split("/").at(-1);
    const body = init?.body ? JSON.parse(init.body) : null;
    asked.push([String(url).includes("/upload/sign/") ? "sign" : name, body]);
    if (String(url).includes("/upload/sign/")) return Response.json({ url: `${String(url).split("/storage/v1")[1]}?token=made-up-upload-token` });
    const answer = typeof answers[name] === "function" ? answers[name](body) : answers[name];
    return Response.json(answer ?? null);
  });
  vi.mocked(sealedFormInspectionRow).mockResolvedValue(null);
  vi.mocked(downloadPrivateObjectBytes).mockResolvedValue(bytes);
  vi.mocked(inspectPrivateFileInWorker).mockResolvedValue({ mimeType: "application/pdf", sizeBytes: bytes.length, sha256 });
  vi.mocked(scanPrivateFileWithClamd).mockResolvedValue(SCAN);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function call(route, body, headers = {}) {
  const out = {};
  await route({ method: "POST", url: "/api/x", headers: { host: "app.unionground.test", origin: "https://app.unionground.test", authorization: "Bearer caller", "x-vercel-forwarded-for": "203.0.113.7", ...headers }, body }, {
    status(code) { out.code = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); },
  });
  return out;
}
const verdicts = (name) => asked.filter(([one]) => one === name).map(([, body]) => body.p_verdict);
const refused = (message, more = {}) => Object.assign(new Error(message), more);

describe("the check of a private file", () => {
  const FINISH = "finish_private_upload_inspection";
  const target = (more = {}) => ({ fileId: FILE, attemptId: ATTEMPT, objectId: OBJECT, objectVersion: "1", bucketId: "case-files", objectName: "a/b.pdf", filename: "b.pdf", mimeType: "application/pdf", sizeBytes: bytes.length, sha256, current: false, ...more });
  const check = async (kind = "knowledge", bucketId = "organization-knowledge") => {
    answers.authorize_private_upload_inspection = target({ bucketId });
    return call(privateRoute, { kind, fileId: FILE });
  };
  beforeEach(() => { answers[FINISH] = ({ p_verdict }) => ({ status: p_verdict }); });

  it("asks whether it is sealed for a leave form only", async () => {
    await check();
    expect(sealedFormInspectionRow).not.toHaveBeenCalled();
    await check("form", "member-form-files");
    expect(sealedFormInspectionRow).toHaveBeenCalledTimes(1);
  });

  it("records a refused file as blocked, and as failed when the database did not take that", async () => {
    vi.mocked(inspectPrivateFileInWorker).mockRejectedValue(refused("private-file-pdf-script"));
    expect((await check()).code).toBe(422);
    expect(verdicts(FINISH)).toEqual(["blocked"]);
    asked = [];
    answers[FINISH] = { status: "pending" };
    expect((await check()).code).toBe(422);
    expect(verdicts(FINISH)).toEqual(["blocked", "failed"]);
  });

  it("keeps an earlier verdict only when the scanner answered too old, and for a union's own document only", async () => {
    const lapse = { blockedReplyParsed: false, replyStarted: true, scanPhase: "final-version" };
    const after = async (error, kind, bucket) => { asked = []; vi.mocked(scanPrivateFileWithClamd).mockRejectedValue(error); expect((await check(kind, bucket)).code).toBe(503); return verdicts(FINISH); };
    expect(await after(refused("private-file-scanner-stale-signatures", lapse))).toEqual(["unavailable"]);
    for (const more of [{ replyStarted: undefined }, { replyStarted: "yes" }, { blockedReplyParsed: true }, { scanPhase: "file-stream" }]) expect(await after(refused("private-file-scanner-stale-signatures", { ...lapse, ...more }))).toEqual(["failed"]);
    // A scanner that never answered is another case than one whose answer broke off.
    expect(await after(refused("private-file-scanner-unavailable", { ...lapse, replyStarted: false }))).toEqual(["unavailable"]);
    expect(await after(refused("private-file-scanner-other", { ...lapse, replyStarted: false }))).toEqual(["failed"]);
    expect(await after(refused("private-file-scanner-stale-signatures", lapse), "form", "member-form-files")).toEqual(["failed"]);
  });
});

describe("the store of sealed files", () => {
  const fetchOne = async (reply) => (await createSensitiveStorage("https://fixtureproject.supabase.co", "server-key", { fetch: async () => reply() }).download("a/b"));
  const says = (status, body, type = "application/json") => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": type } });
  const GONE = { code: "NoSuchKey", message: "Object not found", statusCode: "404" };
  const HOSTED = { ...GONE, error: "not_found" };
  const DENIED = { code: "AccessDenied", message: "Access denied" };

  it("says gone or denied only on a full and consistent answer", async () => {
    expect((await fetchOne(says(404, GONE))).failure).toBe("absent");
    expect((await fetchOne(says(400, HOSTED))).failure).toBe("absent");
    expect((await fetchOne(says(403, DENIED))).failure).toBe("denied");
    expect((await fetchOne(says(403, { ...DENIED, error: "Unauthorized" }))).failure).toBe("denied");
  });

  it.each([
    ["another status", 500, { ...GONE, statusCode: "500" }],
    ["another status with the word for denied", 404, DENIED],
    ["a refusal of another kind", 403, { ...DENIED, code: "InvalidJWT" }],
    ["a refusal without its words", 403, { code: "AccessDenied" }],
    ["a refusal with empty words", 403, { ...DENIED, message: "" }],
    ["a refusal that contradicts itself", 403, { ...DENIED, error: "NoSuchKey" }],
    ["another message", 404, { ...GONE, message: "Bucket not found" }],
    ["the hosted form with another code", 400, { ...HOSTED, code: "InvalidKey" }],
    ["the hosted form under another status", 403, { ...HOSTED, statusCode: "404" }],
    ["a page instead of an answer", 404, JSON.stringify(GONE), "text/html"],
    ["a list", 404, [GONE]],
    ["nothing", 404, "null"],
    ["a word", 404, "\"NoSuchKey\""],
    ["broken text", 404, "{"],
  ])("never says so on %s", async (_name, status, body, type) => {
    expect(await fetchOne(says(status, body, type))).toEqual({ data: null, error: "sensitive-storage-unavailable", failure: "unavailable" });
  });

  it("never says so without an answer, or calls an empty one a file", async () => {
    const failed = { data: null, error: "sensitive-storage-unavailable", failure: "unavailable" };
    expect(await fetchOne(() => new Response(null, { status: 404, headers: { "content-type": "application/json" } }))).toEqual(failed);
    expect(await fetchOne(() => { throw new Error("down"); })).toEqual(failed);
    expect(await fetchOne(says(200, "", "application/octet-stream"))).toEqual(failed);
    const { data, error } = await fetchOne(says(200, "sealed", "application/octet-stream"));
    expect([await data.text(), error]).toEqual(["sealed", null]);
  });

  it("opens the two sealed places only", () => {
    for (const bucket of ["case-files", "member-form-files"]) expect(() => createSensitiveStorage("https://fixtureproject.supabase.co", "k", { bucket })).not.toThrow();
    for (const bucket of ["profile-photos", "", null]) expect(() => createSensitiveStorage("https://fixtureproject.supabase.co", "k", { bucket })).toThrow("sensitive-storage-bucket-refused");
  });
});
