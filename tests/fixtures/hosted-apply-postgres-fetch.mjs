// Loaded with NODE_OPTIONS=--import into scripts/hosted-migration-apply-runner.mjs
// (tests/hosted-migration-apply-state-db.test.js, #15779): every query the
// runner sends to the Management API runs on the disposable database instead,
// as one simple-protocol request, so the exact SQL of a rehearsal and an apply
// meets a real server. The answer is the last statement's rows that has any,
// and only the target's system identifier, which the runner pins, is replaced.
import pg from "pg";
import { assertDisposableProofUrl } from "../../scripts/run-required-db-proofs.mjs";

const respond = (body, status) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = async (url, init = {}) => {
  if (String(url).endsWith("/database/backups")) return respond({ backups: [{ id: 1, inserted_at: new Date().toISOString(), status: "COMPLETED", is_physical_backup: true }] }, 200);
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "hosted-apply-state-proof" });
  await client.connect();
  try {
    const answers = [await client.query(JSON.parse(init.body).query)].flat();
    const rows = answers.findLast((answer) => answer.rows?.length)?.rows ?? [];
    for (const row of rows) if (row.state) row.state.system_identifier = "7666007964130682852";
    return respond(rows, 201);
  } catch (error) {
    return respond({ message: `Failed to run sql query: ERROR:  ${error.code}: ${error.message}` }, 400);
  } finally { await client.end(); }
};
