// @vitest-environment node
//
// #15783 with #15867: a member handoff tells the Steward who is asked, and
// whoever waited for the answer (*_case_notices_for_members_and_coordinators.sql, the part
// about member handoffs).
//
// Offline half: the texts exist in English and Spanish, name nobody and match
// what the website recognizes. Live half (disposable loopback only, one
// rolled-back transaction per test): who is told for each answer, and who is
// never told.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const sql = loadMigrationSql("case_notices_for_members_and_coordinators");
const KEYS = ["offered", "accepted", "declined"].map((what) => `member_handoff.${what}`);
const texts = [...sql.matchAll(/\('(member_handoff\.[a-z]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }));

describe("member handoff notices (offline)", () => {
  it("has every text in English and Spanish, with nothing to fill in", () => {
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(KEYS.flatMap((key) => [`${key} en`, `${key} es`]).sort());
    for (const { title, body } of texts) expect(`${title} ${body}`).not.toMatch(/[{}]/);
  });

  it("shows each stored text in the reader's own language on the website", () => {
    const stored = texts.map(storedNoticeWords);
    for (const { key, title, body } of stored) {
      for (const lang of ["en", "es"]) {
        const shown = stored.find((text) => text.key === key && text.lang === lang);
        expect(notificationPresentation({ id: key, kind: "general", copy_key: key, title, body }, { lang })).toEqual({ title: shown.title, body: shown.body });
      }
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member handoff notices on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "member-handoff-notices-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: Object.values(row)[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  async function person(name, roles = [], chapter = w.home) {
    const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, user.name]);
    for (const role of roles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
      if (role === "steward") {
        await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, chapter, w.units[chapter]]);
      }
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  const told = async () => {
    const people = Object.entries(w.people);
    const rows = await q("select user_id, copy_key, kind, title, body from public.member_notifications where user_id = any($1) and (copy_key like 'member_handoff.%' or copy_key like 'case.%')", [people.map(([, user]) => user.id)]);
    for (const row of rows) {
      expect(row.kind).toBe("general");
      expect(`${row.title} ${row.body}`).not.toMatch(/Fictional|fictional|@/);
    }
    return rows.map((row) => `${people.find(([, user]) => user.id === row.user_id)[0]}: ${row.copy_key.replace("member_handoff.", "")}`).sort();
  };
  const forget = () => c.query("delete from public.member_notifications where user_id = any($1)", [Object.values(w.people).map((user) => user.id)]);
  const send = (to, key = randomUUID(), by = w.coordinator) => call(by, "select public.initiate_member_handoff($1,$2,'Some fictional words',$3) as r", [w.member.id, to.id, key]);
  const answer = (by, action, id) => call(by, `select public.${action}_member_handoff($1) as r`, [id]);
  const sent = async (to, ...rest) => { const said = await send(to, ...rest); expect(said, JSON.stringify(said)).toMatchObject({ ok: true }); return said.value.id; };

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), home: `notices-home-${suffix}`, other: `notices-other-${suffix}`, units: {} };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, `notices-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98711), ($2,$2,$2,$3,98712)", [w.home, w.other, w.org]);
    for (const chapter of [w.home, w.other]) {
      w.units[chapter] = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [chapter]))[0].id;
    }
    w.people = {
      coordinator: await person("Coordinator", ["coordinator"]),
      coordinator2: await person("Second Coordinator", ["coordinator"]),
      steward: await person("Steward", ["steward"]),
      steward2: await person("Second Steward", ["steward"]),
      member: await person("Member"),
      bystander: await person("Bystander"),
      outsider: await person("Outside Steward", ["steward"], w.other),
    };
    Object.assign(w, w.people);
    // Sending a handoff asks for the role in the whole organization.
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, w.coordinator.id]);
  });
  afterEach(async () => { await c.query("rollback"); });

  it("tells the Steward who is asked, once, and not that the member is theirs", async () => {
    const key = randomUUID();
    await sent(w.steward, key);
    expect(await told()).toEqual(["steward: offered"]);
    expect(await send(w.steward, key)).toMatchObject({ ok: true, value: { kind: "reuse" } });
    expect(await told()).toEqual(["steward: offered"]);
  });

  it("tells the sender when it is accepted, and nobody on a second press", async () => {
    const first = await sent(w.steward);
    expect(await answer(w.steward, "acknowledge", first)).toMatchObject({ ok: true });
    await forget();
    const second = await sent(w.steward2);
    await forget();
    expect(await answer(w.steward2, "acknowledge", second)).toMatchObject({ ok: true });
    expect(await answer(w.steward2, "acknowledge", second)).toMatchObject({ ok: true, value: { kind: "reuse" } });
    expect(await told()).toEqual(["coordinator: accepted"]);
    // The member keeps the one notice they always had.
    expect(await q("select copy_key from public.member_notifications where user_id=$1", [w.member.id])).toEqual([{ copy_key: "member_support.steward_changed" }]);
  });

  it("tells the sender when it is declined, and nobody when it is withdrawn", async () => {
    const declined = await sent(w.steward);
    await forget();
    expect(await answer(w.steward, "decline", declined)).toMatchObject({ ok: true });
    expect(await told()).toEqual(["coordinator: declined"]);
    const withdrawn = await sent(w.steward2);
    await forget();
    expect(await answer(w.coordinator, "cancel", withdrawn)).toMatchObject({ ok: true });
    expect(await told()).toEqual([]);
  });

  it("tells nobody about a refused handoff or a refused answer", async () => {
    expect(await send(w.outsider)).toMatchObject({ ok: false });
    expect(await send(w.steward, randomUUID(), w.bystander)).toMatchObject({ ok: false });
    expect(await told()).toEqual([]);
    const id = await sent(w.steward);
    await forget();
    expect(await answer(w.steward2, "acknowledge", id)).toMatchObject({ ok: false });
    expect(await told()).toEqual([]);
  });

  it("writes in the receiver's language", async () => {
    await c.query("update public.member_profiles set language='es' where id=$1", [w.steward.id]);
    await sent(w.steward);
    expect(await q("select title, body from public.member_notifications where user_id=$1 and copy_key like 'member_handoff.%'", [w.steward.id]))
      .toEqual([{ title: "Te piden que acompañes a un trabajador", body: "Abre Apoyo para trabajadores para aceptar o rechazar." }]);
  });

  it("keeps the notice function out of reach of a signed-in person", async () => {
    const id = await sent(w.steward);
    expect(await call(w.coordinator, "select private.notify_member_handoff($1)", [id])).toMatchObject({ ok: false, code: "42501" });
  });
});
