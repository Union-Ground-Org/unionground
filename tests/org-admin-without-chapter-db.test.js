// @vitest-environment node
//
// BUG-UG-ADMIN-IN-NO-CHAPTER-CANNOT-OPEN-ORG-STRUCTURE-OR-ADD-CHAPTER-20261123
// (#9687): an organization administrator whose profile names no chapter (a
// founder, or an Admin of an organization with no chapter yet, still holding
// an active organization membership) could not open
// Organization & chapters or add a chapter: the five functions that add or
// repair a chapter took the organization from the profile chapter. The
// migration resolves it with private.current_mobile_staff_organization(),
// which is unchanged for anyone with a profile chapter. Every row is rolled
// back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

// The global Web Crypto, not an import: the R2 risk census reads a crypto
// module specifier as sensitive code.
const randomUUID = () => globalThis.crypto.randomUUID();

const MIGRATION = "20261130182514_org_admin_without_chapter_reaches_org_structure";
const CLASS = [
  "public.get_admin_org_structure(",
  "public.create_admin_chapter(",
  "public.update_admin_chapter(",
  "public.get_admin_member_directory(",
  "public.get_member_chapter_memberships_for_admin(",
];

describe("organization admin without a chapter (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("is one atomic migration that checks every predecessor and the resolver it relies on", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    for (const signature of CLASS) {
      const name = signature.slice(0, -1);
      expect(sql).toContain(`unreviewed predecessor body: ${name}`);
      expect(sql).toContain(`unreviewed predecessor: ${name}`);
    }
    expect(sql).toContain("unreviewed helper body: private.current_mobile_staff_organization()");
    expect(sql).toContain("unreviewed helper body: private.has_organization_role(uuid,text[])");
    // CREATE OR REPLACE keeps each function's grants; none is restated or widened.
    expect(sql).not.toMatch(/\bgrant\s+execute\b/i);
  });

  it("takes the organization from the mobile staff resolver in all five, and refuses a null profile chapter only off the organization Admin path", () => {
    for (const signature of CLASS) {
      const body = stripComments(fnBody(sql, signature));
      expect(body).toContain("private.current_mobile_staff_organization()");
      expect(body).not.toContain("private.current_member_organization()");
      expect(body).not.toMatch(/caller_chapter is null\s+or not/);
    }
    for (const signature of [CLASS[0], CLASS[4]]) {
      expect(stripComments(fnBody(sql, signature))).toContain(
        "or (caller_chapter is not null and private.member_has_chapter_role(caller_chapter, array['admin']))",
      );
    }
    expect(stripComments(fnBody(sql, CLASS[3]))).toContain("or private.member_directory_officer(caller_org, caller_chapter))))");
    const create = stripComments(fnBody(sql, CLASS[1]));
    expect(create.match(/private\.current_mobile_staff_organization\(\)/g)).toHaveLength(2);
    expect(create).toContain("org_id is distinct from locked_org");
    expect(create).toContain("values (caller, clean_id, 'active')");
  });

  it("selects the new chapter for a creator whose profile names none, after the case-graph and message lifecycle locks", () => {
    const create = stripComments(fnBody(sql, CLASS[1]));
    expect(create).toMatch(/perform private\.lock_case_graph\(array\[auth\.uid\(\)\], array\[\]::uuid\[\]\);\s*perform private\.lock_message_lifecycle\(\);\s*declare/);
    expect(create).toContain("update public.member_profiles\n  set chapter_id = clean_id\n  where id = caller and chapter_id is null;");
    expect(create.indexOf("insert into public.member_chapter_memberships")).toBeLessThan(create.indexOf("update public.member_profiles"));
  });
});

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;

live("organization admin without a chapter on a disposable database", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "org-admin-without-chapter-rollback-proof",
    });
    await client.connect();
    await client.query("set statement_timeout = '10s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function organization(prefix) {
    const org = randomUUID();
    const chapter = `${prefix}-${org.slice(0, 8)}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)", [org, `${prefix}-${org}`, `No Chapter Proof ${org}`]);
    await client.query(
      "insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,'Harbor Local',$1,'proof',$2,9961)",
      [chapter, org],
    );
    return { org, chapter };
  }

  // A person with the given active organization memberships, organization
  // Admin grants and (optionally) a chapter; otherwise the profile names none.
  async function person({ memberOf = [], adminOf = [], chapter = null }) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    for (const org of memberOf) {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    }
    for (const org of adminOf) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [org, id]);
    }
    if (chapter) {
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    }
    await client.query(
      "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id],
    );
    return id;
  }

  async function actAs(userId, aal = "aal2") {
    await client.query("reset role");
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session }),
    ]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "" };
    }
  }

  const structure = () => capture("select public.get_admin_org_structure() as v");
  const createChapter = (id) => capture("select public.create_admin_chapter($1,'Rebuilt Chapter',null,null) as v", [id]);
  const updateChapter = (id) => capture("select public.update_admin_chapter($1,'Harbor Local Renamed',null,9961) as v", [id]);
  const directory = () => capture("select public.get_admin_member_directory(null,null,null,25) as v");
  const memberships = (user) => capture("select public.get_member_chapter_memberships_for_admin($1) as v", [user]);
  // An organization-level Admin read outside this migration's five; unit 2
  // (#9687) resolves its organization the same way.
  const staffPolicy = () => capture("select public.get_staff_mfa_policy() as v");
  const profileChapter = async (user) => (
    await client.query("select chapter_id from public.member_profiles where id=$1", [user])
  ).rows[0]?.chapter_id ?? null;

  async function inTransaction(work) {
    await client.query("begin");
    try {
      await work();
    } finally {
      await client.query("rollback");
    }
  }

  it("lets an organization admin with no chapter open the structure, add and edit a chapter, and use Multi-chapter membership", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-a");
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      await actAs(founder);

      const read = await structure();
      expect(read).toMatchObject({ ok: true });
      expect(read.value).toMatchObject({ scope: "organization", chapterId: null, canCreateChapter: true });
      expect(read.value.chapters.map((row) => row.id)).toEqual([a.chapter]);
      expect(read.value.chapters[0].memberCount).toBe(1);

      // #9687 unit 2: the organization-level pages answer with no profile chapter too.
      expect((await staffPolicy()).ok).toBe(true);

      // Edit, the directory and Multi-chapter membership while the founder's
      // profile still names no chapter, so the no-chapter path is what answers.
      await asOwner();
      expect(await profileChapter(founder)).toBeNull();
      await actAs(founder);
      expect((await updateChapter(a.chapter))).toMatchObject({ ok: true, value: { id: a.chapter, updated: true } });
      const people = await directory();
      expect(people.ok).toBe(true);
      expect(JSON.stringify(people.value)).toContain(member);
      expect((await memberships(member))).toMatchObject({
        ok: true,
        value: { userId: member, scope: "organization", chapters: [{ chapterId: a.chapter, lastChapter: true }] },
      });

      const fresh = `oanc-new-${a.org.slice(0, 8)}`;
      const created = await createChapter(fresh);
      expect(created).toMatchObject({ ok: true, value: { id: fresh, created: true } });

      // The new chapter is now the founder's; the organization-level pages still answer.
      expect((await staffPolicy()).ok).toBe(true);

      await asOwner();
      const joined = await client.query(
        "select status from public.member_chapter_memberships where user_id=$1 and chapter_id=$2",
        [founder, fresh],
      );
      expect(joined.rows[0]?.status).toBe("active");
      expect(await profileChapter(founder)).toBe(fresh);
      const org = await client.query("select organization_id from public.chapters where id=$1", [fresh]);
      expect(org.rows[0]?.organization_id).toBe(a.org);
    });
  });

  // The #9670 "no chapters yet" notice shows only on an organization-wide
  // read that lists no chapter. SAMPLE has an active organization with none
  // (the coordination demo seed makes it), so this is the state the notice
  // was written for, and an Admin in no chapter now reaches it.
  it("gives an admin of an organization with no chapter an empty organization-wide structure, Add chapter and a working first chapter", async () => {
    await inTransaction(async () => {
      const org = randomUUID();
      await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)", [org, `oanc-empty-${org}`, `No Chapter Proof Empty ${org}`]);
      const founder = await person({ memberOf: [org], adminOf: [org] });
      await actAs(founder);
      expect((await structure())).toMatchObject({
        ok: true,
        value: { scope: "organization", chapterId: null, canCreateChapter: true, chapters: [] },
      });
      const first = `oanc-first-${org.slice(0, 8)}`;
      expect((await createChapter(first))).toMatchObject({ ok: true, value: { id: first, created: true } });
      expect((await structure()).value.chapters.map((row) => row.id)).toEqual([first]);
      await asOwner();
      expect(await profileChapter(founder)).toBe(first);
    });
  });

  it("still refuses a member without the organization Administrator role", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-b");
      const target = await person({ memberOf: [a.org], chapter: a.chapter });
      const plain = await person({ memberOf: [a.org] });
      await actAs(plain);
      expect((await structure()).code).toBe("42501");
      expect((await createChapter(`oanc-x-${a.org.slice(0, 8)}`)).code).toBe("42501");
      expect(["42501", "22023"]).toContain((await updateChapter(a.chapter)).code);
      expect((await directory()).code).toBe("42501");
      expect((await memberships(target)).code).toBe("42501");
    });
  });

  it("gives an administrator of another organization nothing of this one", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-c");
      const b = await organization("oanc-d");
      const target = await person({ memberOf: [a.org], chapter: a.chapter });
      const otherAdmin = await person({ memberOf: [b.org], adminOf: [b.org] });
      await actAs(otherAdmin);
      const read = await structure();
      expect(read.ok).toBe(true);
      expect(read.value.chapters.map((row) => row.id)).toEqual([b.chapter]);
      expect((await updateChapter(a.chapter)).code).toBe("22023");
      expect(JSON.stringify((await directory()).value)).not.toContain(target);
      expect((await memberships(target))).toMatchObject({ ok: true, value: { chapters: [] } });
      const created = await createChapter(`oanc-y-${b.org.slice(0, 8)}`);
      expect(created.ok).toBe(true);
      await asOwner();
      const org = await client.query("select organization_id from public.chapters where id=$1", [`oanc-y-${b.org.slice(0, 8)}`]);
      expect(org.rows[0]?.organization_id).toBe(b.org);
    });
  });

  it("still refuses an administrator who has not passed two-step sign-in", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-e");
      const target = await person({ memberOf: [a.org], chapter: a.chapter });
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      await actAs(founder, "aal1");
      expect((await structure()).code).toBe("42501");
      expect((await createChapter(`oanc-z-${a.org.slice(0, 8)}`)).code).toBe("42501");
      expect((await updateChapter(a.chapter)).code).toBe("22023");
      expect((await directory()).code).toBe("42501");
      expect((await memberships(target)).code).toBe("42501");
    });
  });

  it("still refuses an administrator with two active organizations and no chapter", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-f");
      const b = await organization("oanc-g");
      const target = await person({ memberOf: [a.org], chapter: a.chapter });
      const both = await person({ memberOf: [a.org, b.org], adminOf: [a.org, b.org] });
      await actAs(both);
      expect((await structure()).code).toBe("42501");
      expect((await createChapter(`oanc-w-${a.org.slice(0, 8)}`)).code).toBe("42501");
      expect((await updateChapter(a.chapter)).code).toBe("22023");
      expect((await directory()).code).toBe("42501");
      expect((await memberships(target)).code).toBe("42501");
    });
  });

  it("leaves an organization admin who is in a chapter, and a chapter admin, as they were", async () => {
    await inTransaction(async () => {
      const a = await organization("oanc-h");
      const orgAdmin = await person({ memberOf: [a.org], adminOf: [a.org], chapter: a.chapter });
      await actAs(orgAdmin);
      expect((await structure()).value).toMatchObject({ scope: "organization", canCreateChapter: true });
      expect((await createChapter(`oanc-u-${a.org.slice(0, 8)}`)).ok).toBe(true);
      await asOwner();
      expect(await profileChapter(orgAdmin)).toBe(a.chapter);
      const chapterAdmin = await person({ memberOf: [a.org], chapter: a.chapter });
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2)", [chapterAdmin, a.chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [chapterAdmin, a.chapter]);
      await actAs(chapterAdmin);
      expect((await structure()).value).toMatchObject({ scope: "chapter", chapterId: a.chapter, canCreateChapter: false });
      expect((await createChapter(`oanc-v-${a.org.slice(0, 8)}`)).code).toBe("42501");
    });
  });
});
