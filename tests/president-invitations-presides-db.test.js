// @vitest-environment node
//
// BUG-UG-PRESIDENT-INVITATIONS-LIST-ADVISED-CHAPTERS-20261221 (#15250),
// migration 20261220216000: get_member_invitations names, for every chapter it
// lists, whether the caller presides over it ('presides'), from the same
// predicate as its presided list (private.member_invitation_chapter_presided)
// but independent of the heading the chapter is filed under. The President
// desk keeps only those chapters. Nothing else in the read changes and
// nothing is granted. Fictional tenant (Harbor Workers Local 7); every row is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "20261220216000_president_invitations_presides_flag";
const PREVIOUS = "20261218279000_advisor_grants_and_invitations";
const SIG = "public.get_member_invitations";
const FLAG = "'presides', private.member_invitation_chapter_presided(c.id),";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("the presides flag in the invitation read (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("is one bounded transaction that checks its predecessor before replacing the read", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    const predecessor = sql.indexOf("do $predecessor$");
    expect(predecessor).toBeGreaterThan(0);
    expect(predecessor).toBeLessThan(sql.search(/create or replace function public\.get_member_invitations/i));
    expect(sql).toContain("pg_catalog.to_regprocedure('public.get_member_invitations(integer)'))\n      is distinct from '");
    expect(sql).toContain("notify pgrst, 'reload schema';");
  });

  it("changes only the chapter rows, by adding the flag from the existing predicate", () => {
    const next = stripComments(fnBody(sql, SIG));
    const previous = stripComments(fnBody(stripComments(loadMigrationSql(PREVIOUS)), SIG));
    expect(next).toContain(FLAG);
    const squash = (text) => text.replace(/\s+/g, " ").trim();
    expect(squash(next.replace(FLAG, ""))).toBe(squash(previous));
    // No new admission, write or grant.
    expect(sql).not.toMatch(/\bgrant\b/i);
    expect(sql).not.toMatch(/\b(insert|update|delete)\b/i);
  });

  it("pins the flag in the database contract", () => {
    const entry = contract.functions.find((item) => item.sig === "public.get_member_invitations(p_limit integer)");
    expect(entry.bodyContains).toContain("'presides', private.member_invitation_chapter_presided(c.id)");
  });
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("the presides flag in the invitation read (live)", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "president-invitations-presides-rollback-proof" });
    await client.connect();
    await client.query("set statement_timeout = '15s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function tenant() {
    const org = randomUUID();
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)", [org, `hwl7-${org}`, `Harbor Workers Local 7 ${org}`]);
    const ids = {};
    let order = 9981;
    for (const key of ["presided", "ownAdmin", "admin", "both", "advised"]) {
      ids[key] = `hwl7-${key.toLowerCase()}-${org}`;
      await client.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,$2,$1,'proof',$3,$4)",
        [ids[key], `Proof ${key}`, org, order++]);
    }
    return { org, ...ids };
  }

  async function person(org, selected, chapterRoles = [], orgRole = null) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, selected]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    const chapters = new Set([selected, ...chapterRoles.map(([chapter]) => chapter)]);
    for (const chapter of chapters) {
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    }
    for (const [chapter, role] of chapterRoles) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    if (orgRole) await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org, id, orgRole]);
    return id;
  }

  async function readAs(userId) {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
    const { rows: [row] } = await client.query("select public.get_member_invitations(50) as v");
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
    return row.v;
  }

  const flags = (read, t) => Object.fromEntries(read.chapters.map((chapter) => [
    Object.keys(t).find((key) => t[key] === chapter.id), { presides: chapter.presides, grantsAccess: chapter.grantsAccess, grantableRoles: chapter.grantableRoles }]));

  it("says presides wherever the caller presides, even in a chapter they also administer or advise, and nowhere else", async () => {
    await client.query("begin");
    try {
      const t = await tenant();
      const caller = await person(t.org, t.presided, [
        [t.presided, "vp"], [t.ownAdmin, "vp"], [t.ownAdmin, "admin"], [t.admin, "admin"], [t.both, "vp"],
      ], "advisor");
      const read = await readAs(caller);
      const { org: _org, ...chapters } = t;
      expect(flags(read, chapters)).toEqual({
        ownAdmin: { presides: true, grantsAccess: true, grantableRoles: null },
        admin: { presides: false, grantsAccess: true, grantableRoles: null },
        presided: { presides: true, grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
        both: { presides: true, grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
        advised: { presides: false, grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
      });
    } finally {
      await client.query("rollback");
    }
  });

  it("lists a plain chapter President only their own chapter, flagged, and leaves an Advisor's read unflagged", async () => {
    await client.query("begin");
    try {
      const t = await tenant();
      const president = await person(t.org, t.presided, [[t.presided, "vp"]]);
      const advisor = await person(t.org, t.advised, [], "advisor");
      const presidentRead = await readAs(president);
      const advisorRead = await readAs(advisor);
      expect(presidentRead.chapters.map((chapter) => [chapter.id, chapter.presides, chapter.grantableRoles])).toEqual([[t.presided, true, []]]);
      expect(advisorRead.chapters.length).toBe(5);
      expect(advisorRead.chapters.every((chapter) => chapter.presides === false)).toBe(true);
    } finally {
      await client.query("rollback");
    }
  });
});
