// @vitest-environment node
//
// #15869: the undo of *_with_whom_a_contact_was_and_the_deadline_a_page_saw.sql. What
// the file does is proven where its functions are: case-queue-attention-db,
// automation-recipe-defaults-db and case-deadline-and-last-move-corrections-db.
// Disposable loopback only, in rolled-back transactions.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql, migrationFiles } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const NAME = findMigrationName("with_whom_a_contact_was_and_the_deadline_a_page_saw");
const inTransaction = (text) => text.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = inTransaction(loadMigrationSql(NAME));
const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8"));
const REPLACED = ["public.get_case_queue_next_actions(text,integer)", "private.automation_v2_candidates(uuid,boolean)", "private.demo_seed_case_graph_digest(uuid)"];

describe.skipIf(!process.env.SUPABASE_DB_URL)("the undo of what a logged contact says", () => {
  let c;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "contact-with-whom-undo-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => { await c.query("begin"); });
  afterEach(async () => { await c.query("rollback"); });

  // Once a later file has replaced one of these functions, the undo refuses and names it. Never
  // skipped: the required database run takes a skipped test for a failure.
  async function replacedLater() {
    await c.query("savepoint standing");
    const refused = await c.query(undo).then(() => null, (error) => error);
    await c.query("rollback to savepoint standing");
    if (!refused) return false;
    const pinned = [...undo.matchAll(/\('((?:public|private)\.[^']+\))', '[0-9a-f]{32}'\)/g)].map(([, name]) => name);
    // Only a text that a later file installs may stand in the way: a file that merely calls the
    // function, or a wrong pin, must fail here.
    expect(refused.code, refused.message).toBe("55000");
    const name = pinned.find((one) => refused.message === `unreviewed predecessor: ${one}`);
    expect(name, refused.message).toBeDefined();
    const { rows: [now] } = await c.query("select prosrc from pg_proc where oid = to_regprocedure($1)", [name]);
    expect(Boolean(now) && migrationFiles().some((file) => file.name > NAME && file.sql.includes(now.prosrc)), `${name} is not what a later file installs`).toBe(true);
    return true;
  }

  it("goes off and on again without a trace, and refuses a changed function both ways", async () => {
    if (await replacedLater()) return;
    const installed = await schemaDigest(c);
    const drift = async (name, file) => {
      await c.query("savepoint drift");
      const { rows: [{ def }] } = await c.query("select pg_get_functiondef($1::regprocedure) as def", [name]);
      await c.query(def.replace("AS $function$", "AS $function$\n-- drift"));
      await expect(c.query(file), name).rejects.toMatchObject({ code: "55000", message: expect.stringContaining(name) });
      await c.query("rollback to savepoint drift");
    };
    for (const name of REPLACED) await drift(name, undo);
    await c.query(undo);
    for (const name of [...REPLACED, "private.require_case_version(uuid,timestamptz)"]) await drift(name, forward);
    await c.query(forward);
    expect(await schemaDigest(c)).toEqual(installed);
  }, 120_000);

  it("keeps the file it stands on installed until it is off itself", async () => {
    const below = findMigrationName("closing_a_case_tells_both_and_a_missing_deadline_is_listed");
    const undoBelow = inTransaction(readFileSync(new URL(`../supabase/rollback/${below}`, import.meta.url), "utf8"));
    await c.query("savepoint below_too");
    await expect(c.query(undoBelow)).rejects.toMatchObject({ code: "55000", message: "unreviewed predecessor: public.get_case_queue_next_actions(text,integer)" });
    await c.query("rollback to savepoint below_too");
    if (await replacedLater()) return;
    await c.query(undo);
    await c.query(undoBelow);
    expect((await c.query("select to_regprocedure('private.require_case_version(uuid,timestamptz)') as helper")).rows).toEqual([{ helper: null }]);
  }, 120_000);

  it("refuses once somebody has said with whom a contact was, and keeps what they wrote", async () => {
    const [org, user, id] = [randomUUID(), randomUUID(), randomUUID()], home = `with-whom-${org.slice(0, 8)}`;
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org, home]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98715)", [home, org]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user, home]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, home]);
    await c.query("insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id) values ($1,$2,'WITH-1','Fictional','other',$3,$4)", [id, user, org, home]);
    await c.query("insert into public.member_case_contacts(case_id,user_id,coordinator_id,contact_type,direction,summary,contacted_at,contact_with) values ($1,$2,$2,'phone','outbound','Fictional call',now(),'management')", [id, user]);
    await c.query("savepoint said");
    await expect(c.query(undo)).rejects.toMatchObject({ code: "55000", message: "a contact says with whom it was; its entry needs this migration" });
    await c.query("rollback to savepoint said");
    expect((await c.query("select contact_with from public.member_case_contacts where case_id=$1", [id])).rows).toEqual([{ contact_with: "management" }]);
  });
});
