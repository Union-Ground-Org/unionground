// @vitest-environment node
// BUG-UNIONGROUND-AUDIT-WEB-FACTS-THAT-CONTRADICT-20261207 (#12777, U01-121):
// Admin > Evidence actions said "Member name unavailable" on nearly every history
// entry, because the page could name a member only from the desk's first 25
// alphabetical action targets. Migration 20261206104170 adds targetName to each
// history row: the current name of an active member of the caller's
// organization, or of a live task in the caller's chapter, and nothing else.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("evidence history names its targets (#12777)", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "evidence-history-target-names-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function desk(user) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const { rows } = await c.query("select public.get_administrative_evidence_desk(0, '') as r");
      await c.query("reset role");
      await c.query("release savepoint call");
      return rows[0].r;
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      throw error;
    }
  }

  async function organization(label) {
    const org = { id: randomUUID(), chapter: `evidence-names-${label}-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98319)", [org.chapter, org.id]);
    return org;
  }

  async function person(org, name, { role = null, status = "active" } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status,revoked_at) values ($1,$2,$3,case when $3 = 'revoked' then now() end)", [org.id, user.id, status]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, org.chapter, name]);
    if (role) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
      await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
      await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    }
    return user;
  }

  async function run(org, kind, targetId, label, actor) {
    await c.query(`insert into public.organization_object_action_runs
      (organization_id, target_kind, target_id, target_label, action_key, previous_state, resulting_state, actor_user_id)
      values ($1, $2, $3, $4, $5, '{}'::jsonb, '{}'::jsonb, $6)`,
    [org.id, kind, targetId, label, kind === "chapter_task" ? "task_record_review" : "member_record_review", actor.id]);
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = await organization("a");
    const other = await organization("b");
    const admin = await person(org, "Aaron Admin", { role: "admin" });
    // 26 members sort ahead of the target, so the desk's 25 listed targets never include it.
    for (let index = 0; index < 26; index += 1) await person(org, `Abbey Filler ${String(index).padStart(2, "0")}`);
    // A second chapter of the same organization, for a task the admin cannot read.
    const otherChapter = `${org.chapter}-x`;
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98320)", [otherChapter, org.id]);
    const ownTask = randomUUID();
    const foreignTask = randomUUID();
    // Raw fixture rows: the task triggers want a signed-in writer, so they are skipped here only.
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.chapter_tasks(id,chapter_id,title,task_number) values ($1,$2,'Replace the break-room fan',7),($3,$4,'Other chapter task',8)",
      [ownTask, org.chapter, foreignTask, otherChapter]);
    await c.query("set local session_replication_role = origin");
    world = {
      org, admin, ownTask, foreignTask, otherChapter,
      target: await person(org, "Zoe Whitfield"),
      revoked: await person(org, "Yara Revoked", { status: "revoked" }),
      outsider: await person(other, "Olive Outsider"),
    };
  });
  afterEach(async () => { await c.query("rollback"); });

  it("names an active member beyond the 25 listed targets and nobody outside the scope", async () => {
    const { org, admin, target, revoked, outsider, ownTask, foreignTask, otherChapter } = world;
    const missingTask = randomUUID();
    await run(org, "member_profile", target.id, `Member ${target.id.slice(0, 8)}`, admin);
    await run(org, "member_profile", revoked.id, `Member ${revoked.id.slice(0, 8)}`, admin);
    await run(org, "member_profile", outsider.id, `Member ${outsider.id.slice(0, 8)}`, admin);
    await run(org, "chapter_task", missingTask, `${org.chapter} task #9`, admin);
    await run(org, "chapter_task", ownTask, `${org.chapter} task #7`, admin);
    await run(org, "chapter_task", foreignTask, `${otherChapter} task #8`, admin);

    const result = await desk(admin);
    const listed = result.actionTargets.filter((row) => row.targetKind === "member_profile").map((row) => row.id);
    expect(listed).not.toContain(target.id);
    const nameOf = (id) => result.history.find((row) => row.targetId === id)?.targetName;
    expect(nameOf(target.id)).toBe("Zoe Whitfield");
    expect(nameOf(revoked.id)).toBeNull();
    expect(nameOf(outsider.id)).toBeNull();
    expect(nameOf(missingTask)).toBeNull();
    // A live task in the caller's chapter is named, one in
    // another chapter of the same organization is not.
    expect(nameOf(ownTask)).toBe("Replace the break-room fan");
    expect(nameOf(foreignTask)).toBeNull();
    // The stored label is unchanged; the current name is a separate field.
    expect(result.history.find((row) => row.targetId === target.id).targetLabel).toBe(`Member ${target.id.slice(0, 8)}`);
  });
});
