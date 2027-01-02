// @vitest-environment node
// #16328:
// - BUG-UNIONGROUND-ADVISOR-FIGURES-DO-NOT-SAY-WHICH-CHAPTER-THEY-COUNT-20261225:
//   get_advisor_desk_trends names the chapter it counted (chapterId, chapterName)
//   and whether the local has other chapters (hasOtherChapters); get_advisor_overview
//   says the same.
// - BUG-UNIONGROUND-LATEST-VOTE-IS-NOT-THE-ONE-THAT-CLOSED-LAST-20261225:
//   get_advisor_overview and get_advisor_local_overview pick the latest closed
//   vote by actual closing time, not scheduled closes_at.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "counted_chapter_form_case_type_and_regional_notice";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Advisor desk chapter identity and latest closed vote (#16328)", () => {
  let db, f;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (person = f.advisor, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: person.id, session_id: person.session, aal, role: "authenticated" })]);
    await db.query("set local role authenticated");
  };
  const person = async (chapter, org, role = null, forOrganization = false) => {
    const value = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [value.id, `${value.id}@advisor-16328.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional local member' where id=$1", [value.id, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [value.id, org]);
    if (chapter) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [value.id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [value.session, value.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), value.id]);
    if (role && forOrganization) await db.query("insert into public.organization_role_grants(user_id,organization_id,role) values($1,$2,$3)", [value.id, org, role]);
    else if (role) for (const table of ["member_roles", "member_role_chapters"]) {
      await db.query(`insert into public.${table}(user_id,role,chapter_id) values($1,$2,$3)`, [value.id, role, chapter]);
    }
    return value;
  };
  const crowd = async (chapter, org, size) => {
    const ids = Array.from({ length: size }, () => randomUUID());
    await db.query("insert into auth.users(id,email) select id, id::text||'@advisor-16328.invalid' from unnest($1::uuid[]) id", [ids]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional crowd member' where id = any($1::uuid[])", [ids, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, chapter]);
    return ids;
  };
  const value = async (sql, params = []) => (await db.query(sql, params)).rows[0].value;

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "advisor-16328-rollback" });
    await db.connect(); await db.query("begin");
    f = { soloOrg: randomUUID(), multiOrg: randomUUID() };
    Object.assign(f, {
      soloChapter: `solo-ch-${f.soloOrg}`,
      alder: `multi-alder-${f.multiOrg}`,
      birch: `multi-birch-${f.multiOrg}`,
    });
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Solo Local'),($2::uuid,$2::text,'Fictional Multi Local')", [f.soloOrg, f.multiOrg]);
    for (const [id, name, org, order] of [
      [f.soloChapter, "Solo Chapter", f.soloOrg, 9981],
      [f.alder, "Alder Chapter", f.multiOrg, 9982],
      [f.birch, "Birch Chapter", f.multiOrg, 9983],
    ]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, name, org, order]);
    }
    f.soloAdvisor = await person(f.soloChapter, f.soloOrg, "advisor", true);
    f.advisor = await person(f.alder, f.multiOrg, "advisor", true);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.advisor.id, f.birch]);
    await crowd(f.alder, f.multiOrg, 25);
    await crowd(f.birch, f.multiOrg, 30);
    await as();
  }, 60000);
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("names the chapter counted and whether the local has other chapters in get_advisor_desk_trends and get_advisor_overview", async () => {
    await as(f.soloAdvisor);
    const soloTrends = await value("select public.get_advisor_desk_trends('month', 3) value");
    const soloOverview = await value("select public.get_advisor_overview() value");
    expect(soloTrends).toMatchObject({ chapterId: f.soloChapter, chapterName: "Solo Chapter", hasOtherChapters: false });
    expect(soloOverview).toMatchObject({ chapterId: f.soloChapter, chapterName: "Solo Chapter", hasOtherChapters: false });

    await as(f.advisor);
    const alderTrends = await value("select public.get_advisor_desk_trends('month', 3) value");
    const alderOverview = await value("select public.get_advisor_overview() value");
    expect(alderTrends).toMatchObject({ chapterId: f.alder, chapterName: "Alder Chapter", hasOtherChapters: true });
    expect(alderTrends.figures.membersCovered.history.at(-1)).toBe(26);
    expect(alderOverview).toMatchObject({ chapterId: f.alder, chapterName: "Alder Chapter", hasOtherChapters: true });

    // After switching chapter elsewhere, the very next trends read names Birch and returns Birch's figures.
    await owner();
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.advisor.id, f.birch]);
    await as(f.advisor);
    const birchTrends = await value("select public.get_advisor_desk_trends('week', 3) value");
    expect(birchTrends).toMatchObject({ chapterId: f.birch, chapterName: "Birch Chapter", hasOtherChapters: true });
    expect(birchTrends.figures.membersCovered.history.at(-1)).toBe(31);
    expect(await value("select public.get_advisor_overview() value")).toMatchObject({ chapterId: f.birch, chapterName: "Birch Chapter", membersCovered: 31 });
  });

  it("picks the vote that really closed last in both get_advisor_overview and get_advisor_local_overview", async () => {
    await owner();
    let order = 983000;
    const addVote = async (title, { votes, closesOffset, closedOffset = null, active = false, quorum = 10, chapter = f.alder }) => {
      const id = randomUUID(), option = randomUUID();
      await db.query(
        `insert into public.member_ballots(id,title,organization_id,chapter_id,active,campaign_state,closes_at,closed_at,quorum_target,order_index)
         values($1,$2,$3,$4,$5,'closed',now()+($6::interval),case when $7::text is null then null else now()+($7::interval) end,$8,$9)`,
        [id, title, f.multiOrg, chapter, active, closesOffset, closedOffset, quorum, order += 1],
      );
      await db.query("insert into public.member_ballot_options(id,ballot_id,label,label_es,order_index) values($1,$2,'Yes','Sí',0)", [option, id]);
      for (let n = 0; n < votes; n += 1) {
        await db.query("insert into public.member_ballot_choices(ballot_id,option_id) values($1,$2)", [id, option]);
      }
      return id;
    };
    const both = async () => {
      await as(f.advisor);
      const overview = await value("select public.get_advisor_overview() value");
      const local = await value("select public.get_advisor_local_overview($1) value", [f.alder]);
      return { overview: overview.turnout, local: local.chapters[0].latestVote };
    };

    // Vote A was scheduled to close 10 days from now, but staff closed it early 8 days ago.
    // Vote B closed naturally 3 days ago. Vote B closed later, so both reads must pick Vote B.
    await addVote("Early closed with far scheduled end", { votes: 2, closesOffset: "10 days", closedOffset: "-8 days" });
    await addVote("Closed later on schedule", { votes: 5, closesOffset: "-3 days", closedOffset: null });
    let result = await both();
    expect(result.overview).toMatchObject({ title: "Closed later on schedule", totalVotes: 5 });
    expect(result.local).toMatchObject({ votes: 5, quorumTarget: 10 });

    // Vote C had a late closed_at stamp (1 day ago) AFTER it had already expired on schedule 6 days ago.
    // Its actual closing time is 6 days ago, so Vote B (3 days ago) still wins.
    await owner();
    await addVote("Expired earlier, stamped later", { votes: 9, closesOffset: "-6 days", closedOffset: "-1 day" });
    result = await both();
    expect(result.overview).toMatchObject({ title: "Closed later on schedule", totalVotes: 5 });
    expect(result.local).toMatchObject({ votes: 5 });

    // Vote D was scheduled 12 days from now and closed early 1 day ago (truly the latest close).
    await owner();
    await addVote("Early closed most recently", { votes: 7, closesOffset: "12 days", closedOffset: "-1 day" });
    result = await both();
    expect(result.overview).toMatchObject({ title: "Early closed most recently", totalVotes: 7 });
    expect(result.local).toMatchObject({ votes: 7 });

    // An inactive ballot with no recorded closed_at and a future closes_at never overtakes Vote D.
    await owner();
    await addVote("Unrecorded future close", { votes: 3, closesOffset: "20 days", closedOffset: null });
    result = await both();
    expect(result.overview).toMatchObject({ title: "Early closed most recently", totalVotes: 7 });
    expect(result.local).toMatchObject({ votes: 7 });
  });

  it("comes off and goes on again: the undo restores the former definitions and nothing else changes", async () => {
    await owner();
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const pins = [...undo.matchAll(/^ {4}\('([^']+)', '([0-9a-f]{32})'\)/gmu)].map(([, read, md5]) => ({ read, md5 }));
    expect(pins).toHaveLength(7);
    await db.query("select set_config('search_path','',true)");
    const { rows } = await db.query(
      "select pin.read, pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.read))) is distinct from pin.md5 as replaced from jsonb_to_recordset($1::jsonb) pin(read text, md5 text)",
      [JSON.stringify(pins)],
    );
    const replaced = rows.filter((row) => row.replaced).map((row) => row.read.split("(")[0]);
    if (replaced.length) {
      const later = laterMigrationsNaming(findMigrationName(FRAGMENT), replaced).flatMap((entry) => entry.hits);
      expect(later).toEqual(expect.arrayContaining(replaced));
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const after = await schemaDigest(db);
    await db.query(undo);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect({ ...undone, functions: "" }).toEqual({ ...after, functions: "" });
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);
});
