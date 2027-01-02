// @vitest-environment node
// #14158: the sixth built-in rights guide,
// retaliation (20261211232000), read back from the row the migration line
// wrote on an owned disposable database. The words are pinned statically in
// rights-guide-retaliation.test.js.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the retaliation rights guide on an owned disposable database", () => {
  let db;
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "rights-guide-retaliation-proof" });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });

  it("is the sixth built-in guide, listed last, with matching Spanish steps", async () => {
    const { rows } = await db.query(`
      select id, label, title, title_es, script_es,
             jsonb_array_length(steps) steps, jsonb_array_length(steps_es) steps_es,
             order_index = (select max(order_index) from public.member_rights_lessons
                            where id in ('loudermill','weingarten','harassment','pip','safety','retaliation')) last
        from public.member_rights_lessons where id = 'retaliation'`);
    expect(rows).toEqual([{
      id: "retaliation", label: "Retaliation", title: "If you are punished for speaking up",
      title_es: "Si te castigan por defender tus derechos",
      script_es: expect.stringContaining("Creo que esto tiene que ver con haber hablado junto con mis compañeros."),
      steps: 4, steps_es: 4, last: true,
    }]);
    const builtIn = await db.query(
      "select count(*)::int n from public.member_rights_lessons where id in ('loudermill','weingarten','harassment','pip','safety','retaliation')",
    );
    expect(builtIn.rows[0].n).toBe(6);
  });
});
