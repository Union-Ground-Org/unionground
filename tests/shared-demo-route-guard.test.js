// @vitest-environment node
//
// #16388. A route that saves with the server's own key passes the database's
// refusal of the shared demo people, so what a visitor types would wait for the
// next one. Two such routes were missed by reading alone. Here every route
// that takes a signed-in person and can use that key has a line: it refuses a
// demo person, it is shut to them, or it says in words why nothing they type
// stays. The first two are asked at the route itself. A new route without a
// line, and a line for a route that is gone, both fail.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, normalize } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SENSITIVE_OPERATIONS } from "../api/_lib/sensitiveContent.js";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { loadMigrationSql } from "./helpers/migration.js";

// This edition ships no approved site or backend, so the suite uses fictional ones, a demo site among them.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject"));

// Answers "practice only" to each of the seven, before anything is asked. The
// value is the body of the request that would save.
const PRACTICE = {
  "admin-signin-recovery.js": {},
  "calendar-oauth.js": {}, // GET only reads which calendars are set up
  "chapter-lifecycle-verification.js": {},
  "sensitive-content.js": { operation: "create_member_accommodation_request" }, // the sealed forms ask the database before anything is staged
};
// Gives a demo person this answer for every method, before anything is asked:
// shut on the demo site (404, 409), kept from the demo people's shared account
// (403), or a door for the scheduler and other machines (401, 403).
const SHUT = {
  "accept-invitation.js": 404, "account-lifecycle.js": 403, "admin-invitations.js": 404, "admin-password-reissue.js": 404,
  "intake-review.js": 404, "intake-topic-send.js": 404, "invitation-preview.js": 404, "invite-request.js": 404,
  "mfa-recovery.js": 403, "open-signup-confirm.js": 404, "open-signup.js": 404,
  "password-reset.js": 404, "public-interest-stop-confirm.js": 404, "public-interest-stop.js": 404, "public-interest-unsubscribe.js": 404,
  "release-calendar.js": 404, "scim.js": 404, "twilio-send.js": 409,
  "account-deletion-reconcile.js": 401, "calendar-sync.js": 401, "customer-api.js": 401,
  "intake-topic-send-dispatch.js": 401, "integration-webhooks-dispatch.js": 401, "notifications-dispatch.js": 401,
  "organization-exports.js": 401, "platform-announcements-dispatch.js": 401, "scheduled-job-alerts.js": 401, "task-files-reconcile.js": 404, "connect-purge.js": 401, "private-upload-currency-canary.js": 401,
};
// Goes on for a demo person. `asks` names the calls it makes with the person's
// own token before it saves, `after` the call that must come before the route is
// of any use. The database refuses each of them to a demo person: the first list
// below is read from the migration, the second has its own database test.
const REASONS = {
  "admin-mfa-reset.js": { why: "Takes the id of a member and nothing else; no words." },
  "app-feedback.js": { why: "Meant for the platform's operators. Only the same demo session can list what it sent; a later visitor has another one." },
  "calendar.js": { why: "Reads a calendar feed by its own secret address." },
  "constant-contact-oauth.js": { why: "Connecting asks the database first.", asks: ["begin_constant_contact_oauth"] },
  "constant-contact-sync.js": { why: "Starts the sync that is set up; takes how many people to sync, and no words." },
  "demo-session.js": { why: "Opens the demo visit itself; takes the name of a demo role." },
  "engagement-delivery.js": { why: "A door for the scheduler; a signed-in person only reads whether sending is set up." },
  "form-filing.js": { why: "Reads a form and returns it as a file." },
  "google-activations.js": { why: "Connecting asks the database first; the rest reads or starts a sync without words.", asks: ["begin_organization_calendar_oauth"] },
  "google-drive.js": { why: "Connecting and uploading ask the database first; the rest only reads.", asks: ["begin_google_drive_oauth", "authorize_google_drive_operation", "authorize_google_drive_filing"] },
  "guide.js": { why: "Counts the question and returns the answer. The database drops a demo person's text (retain_compass_training_pair)." },
  "integration-webhooks.js": { why: "A test delivery asks the database first.", asks: ["enqueue_integration_webhook_test"] },
  "knowledge-ingest.js": { why: "Asks the database first, and only turns a stored source into passages.", asks: ["authorize_knowledge_ingest"] },
  "private-files.js": { why: "Checks a file that is already registered and writes down the verdict; no words." },
  "sensitive-case-files.js": { why: "Fills a file that is already registered, and asks for its place first; the database refuses that to a demo person. Registering a file of the pay and proof log is practice.", asks: ["sensitive_case_upload_target"], after: ["begin_member_evidence_log_file_upload"] },
  "sensitive-form-files.js": { why: "Fills a file that is already registered, and registering one is practice; so is asking for its place.", asks: ["sensitive_form_upload_target"], after: ["register_member_form_file"] },
  "twilio-inbound.js": { why: "Takes text messages that Twilio has signed, not a person's session." },
  "twilio-status.js": { why: "Takes delivery reports that Twilio has signed, not a person's." },
};

// Refused in the function itself (#10335), each with the database test that shows it.
const ACCESS = "tests/shared-demo-persona-access-guard-db.test.js", FILES = "tests/private-file-workflow-gates-db.test.js";
const REFUSED_THERE = {
  authorize_google_drive_operation: ACCESS, authorize_google_drive_filing: ACCESS, authorize_knowledge_ingest: ACCESS,
  sensitive_case_upload_target: FILES, sensitive_form_upload_target: FILES,
};

const read = (file) => readFileSync(file, "utf8");
// Every file a file names: import, export ... from, and import("..."), in either kind of quotes.
const partsOf = (file, text) => [...text.matchAll(/(?:\bfrom|\bimport|\bimport\s*\()\s*(["'`])(\.[^"'`]+)\1/g)].map((match) => normalize(`${dirname(file)}/${match[2]}`));
// A route and the shared parts it uses. The two parts that every route uses only
// carry the key and the token; they do not say whether the route uses them.
function source(file, seen = new Set()) {
  if (seen.has(file) || !existsSync(file)) return "";
  seen.add(file);
  const text = read(file);
  return text + partsOf(file, text).filter((part) => part.startsWith("api/") && !/_lib\/(?:http|backend)\.js$/.test(part)).map((part) => source(part, seen)).join("");
}
const usesKeyForAPerson = (text) => /serviceRoleKey|serviceRpc|serviceKey|SERVICE_ROLE/.test(text) && /bearerToken|authenticateCaller|authorization/i.test(text);
const files = readdirSync("api", { recursive: true }).filter((name) => name.endsWith(".js") && !name.startsWith("_lib/"));

const SEVEN = samplePersonas().map(({ email }) => email);
const MODULES = import.meta.glob(["../api/**/*.js", "!../api/_lib/**"]);
const LONG = "k".repeat(40);
let network;
async function ask(name, { method, email, body = {} }) {
  const { default: handler } = await MODULES[`../api/${name}`]();
  const out = { status: 0, text: "" };
  const response = { status(code) { out.status = code; return this; }, writeHead(code) { out.status = code; return this; }, setHeader() { return this; }, getHeader() {}, write() {}, on() { return this; }, once() { return this; },
    end(text) { out.text = String(text ?? ""); return this; }, send(text) { out.text = String(text ?? ""); return this; } };
  const token = `h.${Buffer.from(JSON.stringify({ sub: "10000000-0000-4000-8000-000000016388", email })).toString("base64url")}.s`;
  network.mockClear();
  await handler({ method, url: `/api/${name.slice(0, -3)}`, query: {}, body, socket: {}, on() { return this; },
    headers: { host: "unionground.invalid", authorization: `Bearer ${token}` } }, response);
  return { ...out, asked: network.mock.calls.length };
}

beforeEach(() => {
  for (const [name, value] of Object.entries({ VITE_APP_SURFACE: "demo", SAMPLE_SUPABASE_URL: "https://psgfictionalsample.supabase.co", SAMPLE_SUPABASE_PUBLISHABLE_KEY: "sample-publishable", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "sample-service",
    // Everything else a route asks for, so that it is not shut only because this is missing.
    PUBLIC_SITE_APP_ORIGIN: "https://app.unionground.test", INVITATION_APP_ORIGIN: "https://app.unionground.test", INVITATION_RATE_LIMIT_SECRET: LONG, PUBLIC_INTEREST_RATE_LIMIT_SECRET: LONG,
    ORGANIZATION_CLAIM_RATE_LIMIT_SECRET: LONG, CRON_SECRET: "cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx", RESEND_API_KEY: "mail", NOTIFY_FROM_ADDRESS: "a@example.invalid", VERCEL_ENV: "" })) vi.stubEnv(name, value);
  network = vi.fn(async () => { throw new Error("asked the network"); });
  vi.stubGlobal("fetch", network);
  for (const level of ["error", "warn"]) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a route that takes a signed-in person and can use the server's key", () => {
  it("has one line here, and no line is left over", () => {
    const found = files.filter((name) => usesKeyForAPerson(source(`api/${name}`)));
    expect([PRACTICE, SHUT, REASONS].flatMap(Object.keys).sort()).toEqual(found.sort());
  });

  it("is found by what it does, also through a shared part", () => {
    expect(usesKeyForAPerson("const token = bearerToken(request); save(backend.serviceRoleKey);")).toBe(true);
    expect(usesKeyForAPerson("read(request.headers.authorization); await serviceRpc(backend);")).toBe(true);
    expect(usesKeyForAPerson(read("api/admin-invitations.js"))).toBe(true);
    expect(usesKeyForAPerson("const token = bearerToken(request); read(backend.publishableKey);")).toBe(false);
    for (const line of ['import { save } from "./_lib/save.js";', "import { save } from './_lib/save.js';", 'export { default } from "./_lib/save.js";', 'import "./_lib/save.js";', 'const { save } = await import("./_lib/save.js");', "await import('./_lib/save.js')", 'import {\n  save,\n} from "./_lib/save.js";']) {
      expect(partsOf("api/new-route.js", line), line).toEqual(["api/_lib/save.js"]);
    }
    expect(partsOf("api/public/new-route.js", 'import handler from "../other-route.js";')).toEqual(["api/other-route.js"]);
  });

  it.each(Object.entries(PRACTICE))("%s answers practice to every demo person", async (name, body) => {
    for (const email of SEVEN) {
      const answer = await ask(name, { method: "POST", email, body });
      expect(answer).toMatchObject({ status: 403, asked: 0 });
      expect(JSON.parse(answer.text).hint).toBe("shared-demo-practice-only");
    }
  });

  it.each(Object.keys(SENSITIVE_OPERATIONS))("sensitive-content.js answers practice before it sets %s aside", async (operation) => {
    for (const email of SEVEN) {
      const answer = await ask("sensitive-content.js", { method: "POST", email, body: { operation, args: { p_description: "Fictional words" } } });
      expect(answer).toMatchObject({ status: 403, asked: 0 });
      expect(JSON.parse(answer.text)).toEqual({ error: "practice-only", hint: "shared-demo-practice-only" });
    }
    // An ordinary person's request goes on to the database.
    vi.stubEnv("SAMPLE_SENSITIVE_DATA_KEYS", JSON.stringify({ v1: Buffer.alloc(32, 7).toString("base64") }));
    vi.stubEnv("SAMPLE_SENSITIVE_DATA_ACTIVE_KEY", "v1");
    expect((await ask("sensitive-content.js", { method: "POST", email: "an.ordinary.member@example.org", body: { operation, args: {} } })).asked).toBeGreaterThan(0);
  });

  it.each(Object.entries(SHUT))("%s is shut to a demo person", async (name, status) => {
    const answers = [];
    for (const method of ["GET", "POST"]) for (const email of SEVEN) answers.push(await ask(name, { method, email }));
    const taken = answers.filter((answer) => answer.status !== 405);
    expect(taken.length).toBeGreaterThan(0);
    for (const answer of taken) expect(answer).toMatchObject({ status, asked: 0 });
  });

  it.each(Object.entries(REASONS))("%s says why nothing a demo person types stays", (name, { why, asks = [], after = [] }) => {
    expect(why).toMatch(/^[A-Z].{20,}\.$/);
    const practice = loadMigrationSql("shared_demo_typed_calls_are_practice");
    for (const call of asks) expect(read(`api/${name}`)).toContain(`"${call}"`);
    for (const call of [...asks, ...after]) {
      if (Object.hasOwn(REFUSED_THERE, call)) expect(read(REFUSED_THERE[call])).toContain(`["${call}(`);
      else expect(practice).toContain(`('/rpc/${call}')`);
    }
  });
});
