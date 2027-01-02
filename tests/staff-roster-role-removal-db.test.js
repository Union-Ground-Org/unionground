// @vitest-environment node
// #15296: all fixtures stay inside a rollback on an owned disposable target.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";

it("keeps the preview and its consumer together in a hosted-safe transaction", () => {
  const sql = loadMigrationSql("staff_roster_role_removal");
  expect(sourceTransactionProblem(sql)).toBeNull();
});

it.skipIf(!process.env.SUPABASE_DB_URL)(
  "checks the exact grant, namesake, scope and locked preview before applying either removal",
  async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, args) => db.query(sql, args);
    const actor = randomUUID(),
      target = randomUUID(),
      peer = randomUUID(),
      org = randomUUID(),
      session = randomUUID();
    const sessions = new Map();
    const region = randomUUID(),
      child = randomUUID();
    const north = "north-" + org,
      south = "south-" + org;
    async function rpc(sql, values, id = actor) {
      await q("savepoint step");
      try {
        await q("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: id, role: "authenticated", session_id: sessions.get(id), aal: "aal2" }),
        ]);
        await q("set local role authenticated");
        return (await q("select public." + sql + " as v", values)).rows[0].v;
      } catch (e) {
        await q("rollback to savepoint step");
        throw e;
      } finally {
        await q("reset role");
        await q("select set_config('request.jwt.claims','',true)");
        await q("release savepoint step");
      }
    }
    const preview = (role, id = target) => rpc("preview_roster_role_removal($1,$2)", [id, role]);
    const apply = (role, token, id = target) => rpc("remove_previewed_roster_role($1,$2,$3)", [id, role, token]);
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1,$2,'Local proof')", [org, "proof-" + org]);
      await q(
        "insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'North',$1,$3,89901),($2,'South',$2,$3,89902)",
        [north, south, org],
      );
      for (const id of [actor, target, peer]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
        await q("update public.member_profiles set chapter_id=$2,full_name='Avery Tamarack' where id=$1", [
          id,
          north,
        ]);
        await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id, north]);
        await q(
          "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
          [randomUUID(), id],
        );
        sessions.set(id, id === actor ? session : randomUUID());
        await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [
          sessions.get(id),
          id,
        ]);
      }
      await q(
        "insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin'),($1,$3,'steward'),($1,$3,'regional_rep'),($1,$4,'regional_rep')",
        [org, actor, target, peer],
      );
      await migrateLegacyStewardFixtures(db);
      const root = (
        await q("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org])
      ).rows[0].id;
      await q(
        "insert into private.organization_groups(id,organization_id,parent_id,name,kind) values($3,$2,$1,'Region','region'),($4,$2,$3,'Office','office')",
        [root, org, region, child],
      );
      await q(
        "insert into private.organization_group_steward_roots(organization_id,user_id,group_id,role) values($1,$2,$3,'steward'),($1,$2,$3,'regional_rep')",
        [org, target, region],
      );
      const st = await preview("steward"),
        rep = await preview("regional_rep");
      assert.equal(st.units.length, 2);
      assert(st.units.every((x) => x.legacy));
      assert(st.units.every((x) => x.legacyUnits.some((u) => u.id === x.unitId)));
      assert.equal(st.groups.length, 2);
      assert.equal(st.groups.filter((g) => g.assigned).length, 1);
      assert.equal(rep.units.length, 0);
      assert.equal(rep.groups.length, 2);
      assert.equal((await preview("regional_rep", peer)).fullName, rep.fullName);
      await assert.rejects(apply("regional_rep", rep.fingerprint, peer), { code: "PT409" });
      await assert.rejects(apply("regional_rep", null), { code: "PT409" });
      await assert.rejects(preview("admin", actor), { code: "42501" });
      await assert.rejects(preview("steward", peer), { code: "PT409" });
      await assert.rejects(preview("regional_rep", actor), { code: "42501" });
      await assert.rejects(rpc("preview_roster_role_removal($1,$2)", [target, "regional_rep"], peer), {
        code: "42501",
      });
      await assert.rejects(rpc("remove_previewed_roster_role($1,$2,$3)", [target, "steward", st.fingerprint], peer), {
        code: "42501",
      });
      await assert.rejects(apply("regional_rep", st.fingerprint), { code: "PT409" });
      // A competing confirmation may not pass the graph gate while the first
      // transaction holds an assignment edit. No fixture data needs committing.
      const other = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
      await other.connect();
      try {
        await other.query("begin");
        await other.query("set local lock_timeout='350ms'");
        await other.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: actor, role: "authenticated", session_id: session, aal: "aal2" }),
        ]);
        await other.query("set local role authenticated");
        await assert.rejects(
          other.query("select public.remove_previewed_roster_role($1,$2,$3)", [target, "steward", st.fingerprint]),
          { code: "55P03" },
        );
      } finally {
        await other.query("rollback");
        await other.end();
      }
      await q(
        "update private.organization_steward_unit_assignments set legacy_chapter_coverage=false where user_id=$1 and chapter_id=$2",
        [target, north],
      );
      await assert.rejects(apply("steward", st.fingerprint), { code: "PT409" });
      const converted = await preview("steward");
      assert.equal(converted.units.find((u) => u.chapterId === north).legacy, false);
      assert.equal(converted.units.find((u) => u.chapterId === south).legacy, true);
      await q("update private.organization_groups set name='Renamed' where id=$1", [child]);
      await assert.rejects(apply("regional_rep", rep.fingerprint), { code: "PT409" });
      const beforeRegrant = await preview("regional_rep");
      await q(
        "update public.organization_role_grants set granted_at=granted_at+interval '1 second' where user_id=$1 and role='regional_rep'",
        [target],
      );
      await assert.rejects(apply("regional_rep", beforeRegrant.fingerprint), { code: "PT409" });
      assert((await apply("steward", (await preview("steward")).fingerprint)).changed);
      assert.equal(
        (await q("select 1 from private.organization_steward_unit_assignments where user_id=$1", [target])).rowCount,
        0,
      );
      assert.equal((await preview("regional_rep")).groups.length, 2);
      assert((await apply("regional_rep", (await preview("regional_rep")).fingerprint)).changed);
      assert.equal((await preview("regional_rep", peer)).userId, peer);
      assert.equal(
        (await q("select 1 from private.organization_group_steward_roots where user_id=$1", [target])).rowCount,
        0,
      );
      assert.equal(
        (
          await q(
            "select 1 from public.organization_audit_events where organization_id=$1 and event_type='organization_role_revoked' and metadata->>'userId'=$2",
            [org, target],
          )
        ).rowCount,
        2,
      );
      await q("set constraints all immediate");
    } finally {
      await q("rollback");
      await db.end();
    }
  },
  30000,
);
