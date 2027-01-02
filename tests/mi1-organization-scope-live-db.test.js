// @vitest-environment node
//
// TEST-UG-MI1-ORGANIZATION-SCOPE-LIVE-PROOF-FAILS-AT-STEWARD-BROADCAST-20261206:
// the MI1 tenant-scope live proof went stale twice (#8556, then #12564)
// because no CI job ran its live half; `npm run verify:mi1-organization-scope`
// in CI runs only the static half. The required DB lane now runs the live half
// on its migrated disposable stack. The verifier refuses a stack that already
// holds an organization, so this file runs in the pristine phase
// (PRISTINE_DB_PROOFS). Its scenarios roll back and its concurrency fixtures
// are deleted, and this file checks the stack is left pristine for the rest of
// that phase.
import { execFileSync } from "node:child_process";
import pg from "pg";
import { expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const databaseIt = process.env.RUN_MI1_ORGANIZATION_SCOPE_DB_TESTS === "1" ? it : it.skip;

databaseIt("proves MI1 organization scope live on the migrated stack and leaves it pristine", async () => {
  const databaseUrl = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  let output;
  try {
    output = execFileSync(process.execPath, ["scripts/verify-mi1-organization-scope.mjs"], {
      encoding: "utf8",
      timeout: 240000,
      env: {
        ...process.env,
        MI1_EXCLUSIVE_DB_URL: databaseUrl,
        MI1_EXCLUSIVE_DB_CONFIRM: "organization-scope-disposable",
      },
    });
  } catch (error) {
    // The verifier names the step it stopped in; surface it as the failure.
    // eslint-disable-next-line preserve-caught-error -- the cause may hold connection details
    throw new Error(`${error.stderr || ""}${error.stdout || ""}`.trim() || error.message);
  }
  expect(output).toMatch(/^MI1 organization-scope live verification passed;/m);

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query(`
      select (select count(*)::int from public.organizations) organizations,
             (select count(*)::int from auth.users) users
    `);
    expect(rows[0]).toEqual({ organizations: 0, users: 0 });
  } finally {
    await client.end();
  }
}, 250000);
