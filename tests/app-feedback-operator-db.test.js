// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripComments } from "./helpers/migration.js";
import { fictionalReleaseStamp as stamp } from "./helpers/fictional-release.js";
import { createFeedbackFixture, feedbackQuery } from "./helpers/app-feedback-dispatch.js";

const path = readdirSync("supabase/migrations").find((name) => name.endsWith("_app_feedback_operator_list.sql"));
const sql = stripComments(readFileSync(`supabase/migrations/${path}`, "utf8")).replace(/\s+/gu, " ");

describe("app feedback store contract", () => {
  it("starts off and admits no Data API reader or writer to either table", () => {
    expect(sql).toContain("values (true, false)");
    for (const table of ["app_feedback", "app_feedback_release"]) {
      expect(sql).toContain(`alter table private.${table} enable row level security;`);
      expect(sql).toContain(`revoke all on private.${table} from public, anon, authenticated, service_role;`);
    }
    expect(sql).not.toMatch(/grant .+ on (?:table )?private\.app_feedback/iu);
    expect(sql).not.toContain("member_intake_reports");
  });

  it("only grants authenticated execute on operator-checked entry points", () => {
    for (const sig of ["get_operator_app_feedback(timestamptz, uuid)", "mark_operator_app_feedback_read(uuid)"]) {
      expect(sql).toContain(`revoke all on function public.${sig} from public, anon, authenticated, service_role;`);
      expect(sql).toContain(`grant execute on function public.${sig} to authenticated;`);
    }
    expect(sql.match(/perform private.platform_setting_release_caller\(null\);/gu)).toHaveLength(2);
    expect(sql.match(/if \(select auth.uid\(\)\) is null then/gu)).toHaveLength(2);
    expect(sql).toContain("'replyName', case when f.reply_allowed and not f.demo then f.reply_name end");
    expect(sql).toContain("'replyEmail', case when f.reply_allowed and not f.demo then f.reply_email end");
    expect(sql).not.toContain("'senderUserId'");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("app feedback operator on a disposable database", () => {
  const { dispatchFeedback, enableFeedbackFixture, issueFeedback } = createFeedbackFixture(stamp);
  let c;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "c999-app-feedback-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  const q = async (text, values = []) => (await c.query(text, values)).rows;
  const call = (text, values, as) => feedbackQuery(c, text, values, as);
  async function account({ operator = false, aal = "aal2" } = {}) {
    const user = { id: randomUUID(), session: randomUUID(), aal };
    await q("insert into auth.users(id,email,created_at) values ($1,$2,now())", [user.id, `${user.id}@example.invalid`]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [user.session, user.id, aal]);
    if (operator) await q("insert into private.compass_platform_operators(user_id,granted_note) values ($1,'app feedback proof')", [user.id]);
    return user;
  }
  const insert = `insert into private.app_feedback (sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,reply_allowed,reply_name,reply_email)
    values ($1,'Please improve the calendar','Member voice','web','1.0','Desktop','Linux','Firefox','en','member','Tamarack Workers',$2,$3,$4,$5) returning id`;
  async function transaction(fn) {
    await c.query("begin");
    try { await fn(); } finally { await c.query("rollback"); }
  }
  const read = (as, [createdAt, id] = [null, null]) => dispatchFeedback(c, as, "get_operator_app_feedback",
    { p_before_created_at: createdAt, p_before_id: id });
  const mark = (as, id) => dispatchFeedback(c, as, "mark_operator_app_feedback_read", { p_id: id });
  const directRead = "select public.get_operator_app_feedback() r";
  const directMark = "select public.mark_operator_app_feedback_read($1) r";

  it("remains off, including mark-read, until explicitly released", () => transaction(async () => {
    const op = await account({ operator: true });
    expect((await q("select enabled from private.app_feedback_release"))[0].enabled).toBe(false);
    for (const action of ["get_operator_app_feedback", "mark_operator_app_feedback_read"]) {
      expect(await issueFeedback(c, action)).toMatchObject({ ok: false, code: "42501", message: "feedback unavailable" });
    }
    // Preserve the underlying OFF contract under owner-only inspection.
    const internal = { ...op, role: "none" };
    expect((await call(directRead, [], internal)).rows[0].r).toEqual({ released: false });
    expect(await call(directMark, [randomUUID()], internal))
      .toMatchObject({ ok: false, code: "42501", message: "app feedback is not released" });
  }));

  it("projects consented contact only, preserves words, marks read idempotently and exports only the sender's rows", () => transaction(async () => {
    const op = await account({ operator: true });
    const sender = await account();
    const other = await account();
    const hidden = (await q(insert, [sender.id, false, false, null, null]))[0].id;
    const reply = (await q(insert, [sender.id, false, true, "Robin Example", "robin@example.invalid"]))[0].id;
    const demo = (await q(insert, [null, true, false, null, null]))[0].id;
    await enableFeedbackFixture(c);
    const result = await read(op);
    expect(result.ok).toBe(true);
    const rows = result.rows[0].r.rows;
    expect(rows.find((row) => row.id === hidden)).toMatchObject({ replyName: null, replyEmail: null, readAt: null });
    expect(rows.find((row) => row.id === reply)).toMatchObject({ replyName: "Robin Example", replyEmail: "robin@example.invalid" });
    expect(rows.find((row) => row.id === demo)).toMatchObject({ demo: true, replyName: null, replyEmail: null });
    expect(JSON.stringify(rows)).not.toContain(sender.id);
    expect(Object.keys(rows[0]).sort()).toEqual(["id","body","screen","platform","appVersion","device","system","browser","language","role","union","demo","createdAt","readAt","replyName","replyEmail"].sort());
    const first = (await mark(op, hidden)).rows[0].r;
    expect(first).toMatchObject({ id: hidden, readAt: expect.any(String) });
    expect((await mark(op, hidden)).rows[0].r).toEqual(first);
    expect((await q("select body from private.app_feedback where id=$1", [hidden]))[0].body).toBe("Please improve the calendar");
    expect((await read(op)).rows[0].r.rows.find((row) => row.id === hidden).readAt).toBe(first.readAt);
    expect((await q("select private.account_lifecycle_export_additional_domains($1)->'app_feedback' r", [sender.id]))[0].r).toHaveLength(2);
    expect((await q("select private.account_lifecycle_export_additional_domains($1)->'app_feedback' r", [other.id]))[0].r).toEqual([]);
    expect(await mark(op, randomUUID())).toMatchObject({ ok: false, code: "22023" });
  }));

  it("refuses ordinary people, chapter and organization staff, unstaged operators, revoked sessions and Data API roles", () => transaction(async () => {
    const op = await account({ operator: true });
    const ordinary = await account();
    const regular = await account();
    const unstaged = await account({ operator: true, aal: "aal1" });
    const revoked = await account({ operator: true });
    await q("delete from auth.sessions where id=$1", [revoked.session]);
    const org = randomUUID();
    const chapter = `feedback-${randomUUID()}`;
    await q("insert into public.organizations(id,slug,name) values ($1,$2,'Tamarack Workers')", [org, chapter]);
    await q("insert into public.chapters(id,slug,name,organization_id,order_index) values ($1,$1,'Cedar',$2,99901)", [chapter, org]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, regular.id]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, regular.id]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2)", [regular.id, chapter]);
    const id = (await q(insert, [regular.id, false, false, null, null]))[0].id;
    await enableFeedbackFixture(c);
    for (const as of [ordinary, regular, unstaged, revoked]) {
      const rejected = { ok: false, code: "42501", message: "platform operator required" };
      expect(await read(as)).toMatchObject(rejected);
      expect(await mark(as, id)).toMatchObject(rejected);
    }
    for (const as of [{ role: "authenticated" }, { role: "anon" }, { role: "service_role" }]) {
      expect(await read(as)).toMatchObject({ ok: false, code: "42501" });
      expect(await mark(as, id)).toMatchObject({ ok: false, code: "42501" });
    }
    // No claims (even as owner), and no direct API grant even with a valid operator.
    expect(await call(directRead)).toMatchObject({ ok: false, code: "42501" });
    expect(await call(directMark, [id])).toMatchObject({ ok: false, code: "42501" });
    for (const as of [op, { role: "anon" }, { role: "service_role" }]) {
      const denied = { ok: false, code: "42501", message: expect.stringContaining("permission denied for function") };
      expect(await call(directRead, [], as)).toMatchObject(denied);
      expect(await call(directMark, [id], as)).toMatchObject(denied);
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(await call("select * from private.app_feedback", [], { role })).toMatchObject({ ok: false, code: "42501" });
      expect(await call("update private.app_feedback_release set enabled=true", [], { role })).toMatchObject({ ok: false, code: "42501" });
      expect(await call(insert, [regular.id, false, false, null, null], { role })).toMatchObject({ ok: false, code: "42501" });
    }
    expect((await q("select read_at from private.app_feedback where id=$1", [id]))[0].read_at).toBeNull();
    expect((await read(op)).ok).toBe(true);
  }));

  it("paginates tied timestamps without losing or duplicating rows and rejects partial cursors", () => transaction(async () => {
    const op = await account({ operator: true });
    const sender = await account();
    await q("delete from private.app_feedback");
    await enableFeedbackFixture(c);
    for (let n = 0; n < 55; n += 1) await q(insert, [sender.id, false, false, null, null]);
    const first = (await read(op)).rows[0].r;
    expect(first.rows).toHaveLength(50);
    expect(first.hasOlder).toBe(true);
    const last = first.rows.at(-1);
    const next = (await read(op, [last.createdAt,last.id])).rows[0].r;
    expect(next.rows).toHaveLength(5);
    expect(next.hasOlder).toBe(false);
    expect(new Set([...first.rows, ...next.rows].map((row) => row.id)).size).toBe(55);
    for (const args of [[last.createdAt,null], [null,last.id]]) {
      expect(await read(op, args)).toMatchObject({ ok: false, code: "22023" });
    }
  }));

  it("database constraints forbid unconsented contact and any demo identity", () => transaction(async () => {
    const sender = await account();
    for (const args of [[sender.id,false,false,"Hidden","hidden@example.invalid"], [sender.id,false,true,null,null],
      [sender.id,true,false,null,null], [null,true,true,"Persona","persona@example.invalid"], [null,false,false,null,null]]) {
      expect(await call(insert, args)).toMatchObject({ ok: false, code: "23514" });
    }
    expect(await call(insert, [sender.id,false,false,null,null])).toMatchObject({ ok: true });
    for (const body of ["", " ", "x".repeat(4001), " ".repeat(4000) + "x"]) {
      expect(await call("update private.app_feedback set body=$1 where sender_user_id=$2", [body,sender.id])).toMatchObject({ ok: false, code: "23514" });
    }
  }));

  it("deleting an account deletes its feedback and leaves unrelated and demo feedback", () => transaction(async () => {
    const sender = await account();
    const other = await account();
    const own = (await q(insert, [sender.id,false,true,"Robin","robin@example.invalid"]))[0].id;
    const theirs = (await q(insert, [other.id,false,false,null,null]))[0].id;
    const demo = (await q(insert, [null,true,false,null,null]))[0].id;
    await q("delete from auth.users where id=$1", [sender.id]);
    expect(await q("select id from private.app_feedback where id=$1", [own])).toEqual([]);
    expect((await q("select id from private.app_feedback where id=any($1::uuid[])", [[theirs,demo]]))).toHaveLength(2);
  }));
});
