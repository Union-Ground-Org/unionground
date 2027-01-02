// @vitest-environment node
//
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), cross-stack
// acceptance on a real database. Languages are a list: the database keeps a checked mirror of the shipped
// list (private.languages), and English and Spanish are the only languages
// that ship. Each case below adds a stub third language ("xx") to that list
// inside its own transaction and rolls it back, then proves that the real
// member-settings writer, the roster invitation writer, the directory
// (single sign-on) provisioning writer and the public invite and
// ask-your-union requests take what the list holds (20261216120100 for the
// last three), and that every access rule stays as it was. Every fixture is fictional and
// disposable; nothing is committed.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { SHIPPED_LANGUAGES } from "../src/lib/languages.js";

const STUB = "xx";
const HASH = (pair) => pair.repeat(32);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a stub third language on the owned disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "languages-cross-stack-rollback-proof" });
    await client.connect();
    await client.query("set statement_timeout = '20s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function actAs(userId) {
    await asOwner();
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
  }

  async function actAsAnonymous() {
    await asOwner();
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "anon" })]);
    await client.query("set local role anon");
  }

  async function actAsService() {
    await asOwner();
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "service_role" })]);
    await client.query("set local role service_role");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "", message: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "" };
    }
  }

  async function listed() {
    await asOwner();
    return (await client.query("select code from private.languages order by position")).rows.map((row) => row.code);
  }

  // The stub joins the list for this transaction only; the case's rollback removes it.
  async function addStub() {
    await asOwner();
    await client.query("insert into private.languages(code, position) values ($1, 3)", [STUB]);
    expect(await listed()).toEqual([...SHIPPED_LANGUAGES, STUB]);
  }

  async function tenants() {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const chapterA = `xlang-a-${orgA}`;
    const chapterB = `xlang-b-${orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3), ($4,$5,$6)",
      [orgA, `xlang-a-${orgA}`, `Fictional Language Local A ${orgA}`, orgB, `xlang-b-${orgB}`, `Fictional Language Local B ${orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,$1,$1,'proof',$3,9981), ($2,$2,$2,'proof',$4,9982)`,
      [chapterA, chapterB, orgA, orgB]);
    return { orgA, orgB, chapterA, chapterB };
  }

  async function person(org, chapter, role = null) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name='Fictional language reader' where id=$1", [id, chapter]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function inTransaction(body) {
    await client.query("begin");
    try {
      await body();
    } finally {
      await client.query("rollback");
    }
  }

  it("lists exactly the shipped English and Spanish, and admits nothing else", async () => {
    expect(SHIPPED_LANGUAGES).toEqual(["en", "es"]);
    expect(await listed()).toEqual(SHIPPED_LANGUAGES);
    const admitted = (await client.query(
      "select code, private.is_language(code) as ok from unnest(array['en','es',$1,'fr']) as code", [STUB])).rows;
    expect(Object.fromEntries(admitted.map((row) => [row.code, row.ok]))).toEqual({ en: true, es: true, [STUB]: false, fr: false });
  });

  it("member settings save a listed language, refuse an unlisted one and stay the caller's own", async () => {
    await inTransaction(async () => {
      const t = await tenants();
      const member = await person(t.orgA, t.chapterA);
      const other = await person(t.orgA, t.chapterA);
      const save = (fields) => capture("select public.update_my_member_profile($1, $2::jsonb) as v", [member, JSON.stringify(fields)]);
      const language = async () => { await asOwner(); return (await client.query("select language from public.member_profiles where id=$1", [member])).rows[0].language; };

      await actAs(member);
      expect((await save({ language: "es" })).ok).toBe(true);
      expect(await language()).toBe("es");
      await actAs(member);
      expect(await save({ language: STUB })).toMatchObject({ ok: false, code: "23503" });
      expect(await language()).toBe("es");

      await addStub();
      await actAs(member);
      const saved = await save({ language: STUB });
      expect(saved.ok, saved.message).toBe(true);
      expect(await language()).toBe(STUB);
      await actAs(member);
      expect(await save({ language: "fr" })).toMatchObject({ ok: false, code: "23503" });
      expect(await language()).toBe(STUB);
      await actAs(member);
      expect((await save({ language: "en" })).ok).toBe(true);
      expect(await language()).toBe("en");

      // Access is unchanged: another member and an anonymous caller still cannot write this profile.
      await actAs(other);
      expect(await save({ language: STUB })).toMatchObject({ ok: false, code: "42501" });
      await actAsAnonymous();
      expect((await save({ language: STUB })).ok).toBe(false);
      expect(await language()).toBe("en");
    });
  });

  it("roster invitations take a listed language and refuse an unlisted one, for administrators only", async () => {
    await inTransaction(async () => {
      const t = await tenants();
      const admin = await person(t.orgA, t.chapterA, "admin");
      const steward = await person(t.orgA, t.chapterA, "steward");
      const outsider = await person(t.orgB, t.chapterB, "admin");
      const invite = (locale, pair, chapter = t.chapterA) => capture(
        "select public.create_roster_member_invitation($1,'Fictional Roster Invitee',$2,$3,$4) as v",
        [`roster-${randomUUID()}@example.invalid`, chapter, locale, HASH(pair)]);
      const stored = async (result) => {
        await asOwner();
        return (await client.query("select locale from public.member_invitations where id=$1", [result.value.invitationId ?? result.value.id])).rows[0]?.locale;
      };

      await actAs(admin);
      expect(await invite(STUB, "a1")).toMatchObject({ ok: false, code: "22023" });
      await actAs(admin);
      const spanish = await invite("es", "a2");
      expect(spanish.ok, spanish.message).toBe(true);
      expect(await stored(spanish)).toBe("es");

      await addStub();
      await actAs(admin);
      const stub = await invite(STUB, "a3");
      expect(stub.ok, stub.message).toBe(true);
      expect(await stored(stub)).toBe(STUB);
      await actAs(admin);
      expect(await invite("fr", "a4")).toMatchObject({ ok: false, code: "22023" });

      // Access is unchanged: a steward and another organization's administrator are refused.
      await actAs(steward);
      expect(await invite(STUB, "a5")).toMatchObject({ ok: false, code: "42501" });
      await actAs(outsider);
      expect(await invite(STUB, "a6")).toMatchObject({ ok: false, code: "42501" });
    });
  });

  it("directory provisioning keeps a listed language, uses English for an unlisted one and stays service-only", async () => {
    await inTransaction(async () => {
      const t = await tenants();
      await asOwner();
      await client.query("update public.platform_setting_definitions set release_at = null where key = 'features.integrations.scim'");
      await client.query(
        "insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'features.integrations.scim','true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
        [t.orgA]);
      const admin = await person(t.orgA, t.chapterA);
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [t.orgA, admin]);
      await actAs(admin);
      const configured = await capture("select public.save_scim_settings($1) as v", [t.chapterA]);
      expect(configured.ok, configured.message).toBe(true);
      const issued = await capture("select public.issue_scim_token('Directory',$1,'ug_scim_abcd',90) as v", [HASH("aa")]);
      expect(issued.ok, issued.message).toBe(true);

      const upsert = (locale, pair) => capture("select public.scim_upsert_user($1,null,$2::jsonb,$3) as v", [t.orgA, JSON.stringify({
        userName: `sso-${randomUUID()}@example.invalid`, givenName: "Fictional", familyName: "Directory", displayName: "Fictional Directory", active: true, locale,
      }), HASH(pair)]);
      const stored = async (result) => {
        await asOwner();
        return (await client.query("select locale from public.scim_users where organization_id=$1 and user_name=$2", [t.orgA, result.value.user.userName])).rows[0]?.locale;
      };

      // Before the stub is listed, directory provisioning stores it as English.
      await actAsService();
      const early = await upsert(STUB, "b0");
      expect(early.ok, early.message).toBe(true);
      expect(early.value).toMatchObject({ outcome: "created", invitation: { locale: "en" } });
      expect(await stored(early)).toBe("en");

      await addStub();
      for (const [locale, expected, pair] of [["es", "es", "b1"], ["en", "en", "b2"], ["fr", "en", "b3"], ["ES", "en", "b5"], [STUB, STUB, "b6"]]) {
        await actAsService();
        const created = await upsert(locale, pair);
        expect(created.ok, created.message).toBe(true);
        expect(created.value).toMatchObject({ outcome: "created", invitation: { locale: expected } });
        expect(await stored(created)).toBe(expected);
      }

      // Access is unchanged: a signed-in administrator cannot call the provisioning writer.
      await actAs(admin);
      expect((await upsert("es", "b4")).ok).toBe(false);
    });
  });

  it("the public invite and ask-your-union requests keep a listed language and use English otherwise, for the service only", async () => {
    await inTransaction(async () => {
      const hash = (seed) => createHash("sha256").update(`languages-cross-stack:${seed}:${randomUUID()}`).digest("hex");
      const invite = (email, locale) => capture(
        "select public.submit_invite_request($1,'Fictional Requester','Fictional Council 9','',$2,'',$3,$4) as v",
        [email, locale, hash("network"), hash("email")]);
      const ask = (email, locale) => capture(
        // A request is stored only with a campaign code (m-...); an empty one is answered without a row.
        "select public.submit_ask_your_union_request($1,'Fictional Requester','Fictional Workers Local 12','','','',false,$2,'m-fictional-language','',$3,$4) as v",
        [email, locale, hash("network"), hash("email")]);
      const stored = async (email) => {
        await asOwner();
        return (await client.query("select locale from public.public_interest_submissions where email=$1", [email])).rows.map((row) => row.locale);
      };
      const check = async (submit, locale, expected) => {
        const email = `request-${randomUUID()}@example.invalid`;
        await actAsService();
        const result = await submit(email, locale);
        expect(result.ok, result.message).toBe(true);
        expect(result.value).toMatchObject({ accepted: true, stored: true });
        expect(await stored(email)).toEqual([expected]);
      };

      for (const submit of [invite, ask]) {
        await check(submit, STUB, "en");
      }
      await addStub();
      for (const submit of [invite, ask]) {
        for (const [locale, expected] of [["es", "es"], ["en", "en"], ["fr", "en"], ["ES", "en"], [null, "en"], [STUB, STUB]]) {
          await check(submit, locale, expected);
        }
      }

      // Access is unchanged: only the service may call either writer.
      const t = await tenants();
      const member = await person(t.orgA, t.chapterA);
      await actAs(member);
      expect(await invite(`request-${randomUUID()}@example.invalid`, STUB)).toMatchObject({ ok: false, code: "42501" });
      await actAs(member);
      expect(await ask(`request-${randomUUID()}@example.invalid`, STUB)).toMatchObject({ ok: false, code: "42501" });
      await actAsAnonymous();
      expect((await invite(`request-${randomUUID()}@example.invalid`, STUB)).ok).toBe(false);
    });
  });

  it("leaves the list exactly as shipped after every rolled-back case", async () => {
    expect(await listed()).toEqual(SHIPPED_LANGUAGES);
    expect((await client.query("select count(*)::int as n from public.member_profiles where language=$1", [STUB])).rows[0].n).toBe(0);
    expect((await client.query("select count(*)::int as n from public.member_invitations where locale=$1", [STUB])).rows[0].n).toBe(0);
    expect((await client.query("select count(*)::int as n from public.scim_users where locale=$1", [STUB])).rows[0].n).toBe(0);
    expect((await client.query("select count(*)::int as n from public.public_interest_submissions where locale=$1", [STUB])).rows[0].n).toBe(0);
  });
});
