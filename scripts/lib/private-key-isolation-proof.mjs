// A strict producer proof runs real writes and encrypted tickets in its own
// rolled-back transaction. Generic null calls cannot prove these functions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertDisposableProofUrl } from "../run-required-db-proofs.mjs";
import { runnerTimeout } from "./runner-timeout.mjs";
import { mask } from "./non-interference.mjs";

export const PRIVATE_KEY_PRODUCERS = JSON.parse(readFileSync(new URL("../../config/non-interference/private-key-producers.json", import.meta.url))).functions;

// Only columns which these reviewed producers generate may supply a fresh
// identifier. Snapshot them before/after the real write, before its rollback.
// Existing identifiers, request arguments and foreign fixture IDs stay literal,
// even when the call copies one into a newly inserted row.
export const GENERATED_IDENTITY_COLUMNS = Object.freeze({
  "private.scoped_operation_keys": ["storage_key"],
  "public.organizations": ["id", "slug"],
  "public.chapters": ["id", "slug"],
  "public.organization_coordination_records": ["id"],
  "public.chapter_handshakes": ["id"],
  "private.chapter_handshake_offers": ["id"],
  "private.chapter_partner_invitation_requests": ["id"],
});
// Only these successful first-call fields are generated from wall-clock time.
// Main's exact-path, anchored-pattern mask runs BEFORE ordinal tokens are made.
// Replays, refusals and foreign snapshots never use this contract.
const timestampPattern = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,6})?(?:Z|[+-]\\d{2}:\\d{2})$";
export const FIRST_CALL_VOLATILITY = Object.freeze({
  countersign_chapter_handshake: Object.freeze({
    "$.value.requester_signed_at": Object.freeze({
      pattern: timestampPattern,
      reason: "The authenticated countersign UPDATE sets requester_signed_at = pg_catalog.clock_timestamp() on each fresh call.",
    }),
  }),
  request_chapter_handshake: Object.freeze({
    "$.value.requested_at": Object.freeze({
      pattern: timestampPattern,
      reason: "The authenticated request INSERT sets requested_at = pg_catalog.clock_timestamp() on each fresh call.",
    }),
  }),
});
const generatedIdentity = Symbol("witnessed generated identity");
function freshIdentifiers(evidence) {
  if (!evidence) return new Set();
  assert(Array.isArray(evidence.before) && Array.isArray(evidence.after) && Array.isArray(evidence.protected), "complete generated-identity evidence required");
  for (const entry of [...evidence.before, ...evidence.after]) {
    assert(GENERATED_IDENTITY_COLUMNS[entry.table]?.includes(entry.column) && typeof entry.value === "string", "unreviewed generated-identity column");
  }
  const existing = new Set([...evidence.before.map(entry => entry.value), ...evidence.protected]);
  const generatedShape = entry => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entry.value)
    || (entry.table === "public.chapters" && /^c-[0-9a-f]{10}$/.test(entry.value))
    || (entry.table === "public.organizations" && entry.column === "slug" && /^u-[0-9a-f]{10}$/.test(entry.value));
  return new Set(evidence.after.filter(entry => !existing.has(entry.value) && generatedShape(entry)).map(entry => entry.value));
}
function identifierOrdinals(packet, identifiers) {
  const ordinals = new Map();
  const visit = value => {
    if (typeof value === "string" && identifiers.has(value)) {
      if (!ordinals.has(value)) ordinals.set(value, ordinals.size + 1);
      // A private Symbol prevents an ordinary JSON object from impersonating
      // this comparator's token. Raw packets/evidence are retained unchanged.
      return { [generatedIdentity]: ordinals.get(value) };
    }
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, visit(value[key])]));
    return value;
  };
  return visit(packet);
}
export function assertFirstCallResponseEqual(row, name = "producer", label = name) {
  assert(row.presentFresh && row.absentFresh && typeof row.presentFresh.ok === "boolean" && typeof row.absentFresh.ok === "boolean", `${label}: first-call packets missing`);
  const evidence = row.firstCallIdentityEvidence;
  // Refusal SQLSTATE/message/detail/hint always compare without substitutions.
  const presentIds = row.presentFresh.ok ? freshIdentifiers(evidence?.present) : new Set();
  const absentIds = row.absentFresh.ok ? freshIdentifiers(evidence?.absent) : new Set();
  const comparable = (packet, ids) => identifierOrdinals(mask(packet, packet.ok ? FIRST_CALL_VOLATILITY[name] : {}), ids);
  assert.deepEqual(comparable(row.presentFresh, presentIds), comparable(row.absentFresh, absentIds), `${label}: first-call response differs`);
}

export function validatePrivateKeyProof(results, catalog) {
  assert.equal(results.length, Object.keys(PRIVATE_KEY_PRODUCERS).length, "complete class proof required");
  assert.equal(new Set(results.map((row) => row.name)).size, results.length, "duplicate producer result");
  for (const [name, signature] of Object.entries(PRIVATE_KEY_PRODUCERS)) {
    const row = results.find((entry) => entry.name === name);
    assert(row, `missing producer ${name}`);
    assert.equal(row.signature, signature, `unreviewed signature for ${name}`);
    if (catalog) assert(catalog.authenticated.functions.some((fn) => `${fn.name}(${fn.sig})` === signature), `producer absent from installed catalog: ${signature}`);
    assert.equal(row.verdict, "PROVEN", `${name}: ${row.error ?? row.verdict}`);
    for (const check of ["controlPassed", "responseEqual", "foreignUnchanged"]) assert.equal(row[check], true, `${name}: ${check}`);
    assert(row.present && row.absent && typeof row.present.ok === "boolean" && typeof row.absent.ok === "boolean", `${name}: response packets missing`);
    assert.equal((row.control ?? row.legacyControl ?? row.absentFresh ?? row.absent)?.ok, true, `${name}: own control did not succeed`);
    assert(Array.isArray(row.foreignBefore) && row.foreignBefore.length > 0 && Array.isArray(row.foreignAfter), `${name}: foreign snapshots missing`);
    assert.deepEqual(row.present, row.absent, `${name}: complete response differs`);
    assertFirstCallResponseEqual(row, name);
    assert.equal(row.firstCallResponseEqual, true, `${name}: firstCallResponseEqual`);
    if (row.rawKeyPair) {
      assertFirstCallResponseEqual(row.rawKeyPair, name, `${name}: raw key`);
      assert.deepEqual(row.rawKeyPair.present, row.rawKeyPair.absent, `${name}: raw replay response differs`);
      assert.deepEqual(row.rawKeyPair.foreignBefore, row.rawKeyPair.foreignAfter, `${name}: raw foreign row changed`);
    }
    assert.deepEqual(row.foreignBefore, row.foreignAfter, `${name}: foreign row changed`);
  }
  return Object.values(PRIVATE_KEY_PRODUCERS);
}

export function runPrivateKeyProof(catalog) {
  const database = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const temporary = !process.env.DB_ASSURANCE_ARTIFACT_DIR;
  const directory = temporary ? mkdtempSync(join(tmpdir(), "private-key-proof-")) : join(process.env.DB_ASSURANCE_ARTIFACT_DIR, "private-key-producers");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const output = join(directory, "paired-probes");
  const env = { ...process.env, SUPABASE_DB_URL: database, C306_OUTPUT: output, C306_SOURCE: "whole-catalog strict producer proof" };
  delete env.C306_ONLY;
  delete env.C306_APPLY_DELTA;
  try {
    const execution = spawnSync(process.execPath, [fileURLToPath(new URL("../probes/c306-private-key-isolation.mjs", import.meta.url))], {
      env, encoding: "utf8", timeout: runnerTimeout(120_000), maxBuffer: 8 * 1024 * 1024,
    });
    assert.equal(execution.status, 0, execution.stderr || execution.stdout || execution.error?.message);
    const { results } = JSON.parse(readFileSync(`${output}.json`, "utf8"));
    validatePrivateKeyProof(results, catalog);
    return results;
  } finally {
    if (temporary) rmSync(directory, { recursive: true, force: true });
  }
}
