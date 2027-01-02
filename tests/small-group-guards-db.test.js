// @vitest-environment node
//
// No figure about a group so small that it points at people. Each reader is
// asked one person below its limit and at the limit, and where a figure could
// be worked out by subtraction, for the rest of the group as well. A mutation
// run on December 24, 2026 could remove each of these limits without a
// failing test.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof } from "./helpers/protection-proof.mjs";

(live ? describe : describe.skip)("small groups on a disposable database", () => {
  let here;
  let president;
  let admin;
  const proof = protectionProof("small-group-guards-proof", async () => {
    here = await proof.organization({ chapters: 3 });
    president = await proof.person(here, { role: "vp" });
    admin = await proof.person(here, { organizationRole: "admin" });
  });
  const { q, as } = proof;

  describe("chapter health", () => {
    const measure = (daysAgo, members, score) => q(`insert into public.chapter_health_snapshots(chapter_id,measured_on,member_count,participation,case_timeliness,steward_capacity,training_coverage,communication_reach,governance_readiness,score)
      values($1,current_date-$2::int,$3,11,12,13,14,15,16,$4)`, [here.chapters[0], daysAgo, members, score]);
    const read = async () => (await as(admin, "select public.get_chapter_health_portfolio()")).value.find((chapter) => chapter.chapterId === here.chapters[0]);

    it("shows members, score, drivers and trend from 25 members on, and none of them below", async () => {
      await measure(1, 24, 71);
      expect(await read()).toMatchObject({ cohortProtected: true, memberCount: null, score: null, drivers: null, trend: [] });
      await measure(0, 25, 72);
      expect(await read()).toMatchObject({ cohortProtected: false, memberCount: 25, score: 72, drivers: { participation: 11 } });
    });

    it("does not tell small chapters' scores by the order they come in", async () => {
      for (const [chapter, score] of [[0, 90], [1, 10], [2, 50]]) await q(`insert into public.chapter_health_snapshots(chapter_id,measured_on,member_count,participation,case_timeliness,steward_capacity,training_coverage,communication_reach,governance_readiness,score)
        values($1,current_date,24,1,1,1,1,1,1,$2)`, [here.chapters[chapter], score]);
      const order = (await as(admin, "select public.get_chapter_health_portfolio()")).value.map((chapter) => chapter.chapterId);
      expect(order.filter((id) => here.chapters.includes(id))).toEqual(here.chapters);
    });

    it("stays closed to a member, a restricted PIN session and another organization", async () => {
      await measure(0, 30, 72);
      expect((await as(await proof.person(here), "select public.get_chapter_health_portfolio()")).value).toEqual([]);
      const other = await proof.person(await proof.organization(), { organizationRole: "admin" });
      expect((await as(other, "select public.get_chapter_health_portfolio()")).value.map((chapter) => chapter.chapterId)).not.toContain(here.chapters[0]);
      const onPhone = await proof.withPin(await proof.person(here, { organizationRole: "admin", twoStep: false }));
      expect(await as(onPhone, "select public.get_chapter_health_portfolio()")).toMatchObject({ code: "42501" });
    });

    it("leaves the months out of the trend in which the chapter was still small", async () => {
      await measure(60, 24, 61);
      await measure(30, 25, 62);
      await measure(0, 26, 63);
      expect((await read()).trend.map((month) => month.score)).toEqual([62, 63]);
      // The chapter shrank again: its earlier, larger months are not shown either.
      await q("update public.chapter_health_snapshots set member_count=24 where measured_on=current_date and chapter_id=$1", [here.chapters[0]]);
      expect((await read()).trend).toEqual([]);
    });
  });

  describe("how a chapter's quarter compares", () => {
    const earned = (ids, points) => q(`insert into public.member_point_events(user_id,action_key,action_kind,points,occurred_at)
      select id,'proof:'||id::text,'proof',$2,(date_trunc('quarter', now() at time zone 'America/New_York') - interval '1 month') at time zone 'America/New_York' from unnest($1::uuid[]) id`, [ids, points]);
    const read = async (who) => (await as(who, "select public.get_chapter_standing()")).value;

    it("answers a member only from 25 people with points on", async () => {
      const member = await proof.person(here);
      await earned([member.id], 5);
      const others = await proof.crowd(24, here);
      await earned(others.slice(0, 23), 9);
      expect(await read(member)).toMatchObject({ enoughData: false, minCohort: 25 });
      expect(await read(member)).not.toHaveProperty("standing");
      await earned(others.slice(23), 9);
      expect(await read(member)).toMatchObject({ enoughData: true });
      expect(JSON.stringify(await read(member))).not.toContain(others[0]);
    });

    it("counts neither another chapter's members nor another quarter", async () => {
      const member = await proof.person(here);
      await earned([member.id], 5);
      await earned(await proof.crowd(20, here), 9);
      await earned(await proof.crowd(10, here, here.chapters[1]), 9);
      const later = await proof.crowd(10, here);
      await earned(later, 9);
      await q("update public.member_point_events set occurred_at=now() where user_id = any($1::uuid[])", [later.slice(0, 5)]);
      await q("update public.member_point_events set occurred_at=now()-interval '9 months' where user_id = any($1::uuid[])", [later.slice(5)]);
      expect(await read(member)).toMatchObject({ enoughData: false });
    });
  });

  describe("onboarding by chapter", () => {
    const enroll = async (count, chapter) => {
      const ids = await proof.crowd(count, here, here.chapters[chapter]);
      await q("insert into public.member_onboarding_plans(id,organization_id,member_user_id) select gen_random_uuid(),$2,id from unnest($1::uuid[]) id", [ids, here.id]);
    };
    const read = async (floor = 25) => (await proof.one("select private.member_onboarding_chapter_summary($1,$2,false,14,50,0) as value", [here.id, floor])).value;

    it("names a chapter from 25 enrolled members on and hides everything below", async () => {
      await enroll(24, 0);
      expect(await read()).toMatchObject({ withheld: true, chapters: [], otherChapters: null, withheldChapters: 1 });
      await enroll(1, 0);
      expect(await read()).toMatchObject({ withheld: false, chapters: [{ chapterId: here.chapters[0], enrolled: 25 }], otherChapters: null, withheldChapters: 0 });
    });

    it("pools small chapters, and hides one more when the pool itself would be small", async () => {
      await enroll(40, 0);
      await enroll(30, 1);
      await enroll(3, 2);
      // Three people alone would follow from the total, so the smallest named chapter joins them.
      expect(await read()).toMatchObject({ chapters: [{ chapterId: here.chapters[0], enrolled: 40 }], otherChapters: { enrolled: 33 }, withheldChapters: 2 });
      await enroll(22, 2);
      expect((await read()).chapters.map((chapter) => chapter.enrolled)).toEqual([40, 30, 25]);
    });

    it("never goes below 25, whatever limit it is given, and counts one organization only", async () => {
      await enroll(24, 0);
      for (const floor of [1, 0, null]) expect(await read(floor)).toMatchObject({ floor: 25, withheld: true });
      expect(await read(30)).toMatchObject({ floor: 30 });
      const elsewhere = await proof.organization();
      const ids = await proof.crowd(5, elsewhere);
      await q("insert into public.member_onboarding_plans(id,organization_id,member_user_id) select gen_random_uuid(),$2,id from unnest($1::uuid[]) id", [ids, elsewhere.id]);
      expect(await read()).toMatchObject({ withheld: true, withheldChapters: 1 });
    });
  });

  describe("topics two chapters may compare", () => {
    // The chapter's Eastern quarter, which ends after the UTC one (#8477).
    const lastQuarter = "((date_trunc('quarter', now() at time zone 'America/New_York') - interval '20 days') at time zone 'America/New_York')";
    const told = async (ids, topic, { chapter = here.chapters[0], status = "confirmed", at = lastQuarter } = {}) => {
      for (const id of ids) {
        const source = randomUUID();
        await q("insert into public.member_cases(id,user_id,reference,title,case_type) values($1::uuid,$2,$1::text,'Fictional case','other')", [source, id]);
        await q(`insert into private.chapter_connection_source_tags(organization_id,chapter_id,source_kind,case_id,contributor_user_id,topic_key,status,source_occurred_at)
          values($1,$2,'grievance',$3,$4,$5,$6,${at})`, [here.id, chapter, source, id, topic, status]);
      }
    };
    const freeze = async (who = president) => {
      const { value, ...refused } = await as(who, "select public.freeze_chapter_connection_issue_aggregates('vp',$1)", [here.chapters[0]]);
      return value?.topics ?? refused;
    };
    it("keeps a topic only when enough people raised it and enough did not", async () => {
      const floor = (await proof.one("select private.organization_limit($1,'limits.intelligence.connection_issue_floor') as value", [here.id])).value;
      const people = await proof.crowd(2 * floor + 1, here);
      await told(people.slice(0, floor), "pay");
      await told(people.slice(floor, 2 * floor - 1), "scheduling");
      // One short on the other side: 'pay' would tell who did not raise it.
      expect(await freeze()).toEqual([]);
      await q("delete from private.chapter_connection_aggregate_runs where chapter_id=$1", [here.chapters[0]]);
      await told(people.slice(2 * floor, 2 * floor + 1), "scheduling", { status: "removed" });
      await told(people.slice(2 * floor, 2 * floor + 1), "scheduling", { at: "now()" });
      await told(people.slice(2 * floor, 2 * floor + 1), "scheduling", { chapter: here.chapters[1] });
      expect(await freeze()).toEqual([]);
      await q("delete from private.chapter_connection_aggregate_runs where chapter_id=$1", [here.chapters[0]]);
      await told(people.slice(2 * floor - 1, 2 * floor), "scheduling");
      expect((await freeze()).map((topic) => topic.key)).toEqual(["pay", "scheduling"]);
    });
    it("is closed by the chapter's own officers only", async () => {
      const elsewhere = await proof.person(here, { role: "vp", chapter: here.chapters[1] });
      const onPhone = await proof.withPin(await proof.person(here, { role: "vp", twoStep: false }));
      for (const who of [await proof.person(here), await proof.person(here, { role: "steward" }), elsewhere, onPhone]) expect(await freeze(who)).toMatchObject({ code: "42501" });
      expect(await q("select 1 from private.chapter_connection_aggregate_runs where chapter_id=$1", [here.chapters[0]])).toEqual([]);
      expect(await freeze()).toEqual([]);
    });
  });
});
