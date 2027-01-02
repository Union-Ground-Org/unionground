// @vitest-environment node
//
// What a deletion leaves alone. A person who closes their account, a union
// whose retention window ends and the nightly clean-ups erase only their own
// old rows: nothing recent, nothing of another person or union, nothing under
// a preservation order. Each case plants the row that must survive beside the
// row that must go, so a dropped condition erases one too many and is seen.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof, strayRow } from "./helpers/protection-proof.mjs";

const DAYS = 400;
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const [OLD, NEW] = [daysAgo(DAYS + 40), daysAgo(DAYS - 40)];

(live ? describe : describe.skip)("what a deletion leaves alone", () => {
  let here;
  let there;
  const proof = protectionProof("erasure-scope-guards-proof", async () => {
    here = await proof.organization();
    there = await proof.organization();
  });
  // One made-up row, known by its mark (or by its own ids where the table holds no text).
  const plant = async (table, fixed, mark) => ({ table, mark, known: await strayRow(proof.q, table, fixed, mark, daysAgo(DAYS + 40).slice(0, 10)) });
  const remaining = async (rows) => {
    const left = [];
    for (const { table, mark, known } of rows) if ((await proof.one(`select count(*)::int as n from ${table} t where exists (select 1 from unnest($1::text[]) k where to_jsonb(t)::text like '%' || k || '%')`, [known])).n) left.push(mark);
    return left;
  };
  const retention = async (kind, { organization = here, days = DAYS, run = {} } = {}) => {
    await proof.q("alter table public.organization_retention_policies disable trigger user");
    await proof.q("insert into public.organization_retention_policies(organization_id,data_class,retention_days,execution_enabled) values($1,$2,$3,true) on conflict (organization_id,data_class) do update set retention_days=excluded.retention_days, execution_enabled=true", [organization.id, kind, days]);
    const row = { status: "authorized", minutes: 10, ...run };
    const { id } = await proof.one(`insert into public.organization_retention_runs(organization_id,data_class,retention_days,mode,status,authorized_at,authorization_expires_at)
      values($1,$2,$3,'scheduled',$4,case when $4='previewed' then null else now() end,case when $4='previewed' then null else now()+make_interval(mins=>$5) end) returning id`, [organization.id, kind, days, row.status, row.minutes]);
    return id;
  };
  const perform = async (id) => (await proof.as(null, "select private.perform_organization_retention_run($1)", [id]));

  const ofUnion = (organization) => ({ organization_id: organization.id });
  const conversationIn = async (organization, held = false, owner = randomUUID()) => {
    const id = randomUUID();
    await plant("public.member_conversations", { id, organization_id: organization.id, user_id: owner }, "conversation");
    if (held) await plant("public.member_message_legal_holds", { conversation_id: id, released_at: null }, "hold");
    return id;
  };

  // Every class of data with a window: its table, the date that counts, and rows of any age that stay.
  const CLASSES = [
    ["organization_page_views", "public.organization_page_views", "day", ofUnion, []],
    ["organization_engagement_events", "public.organization_engagement_events", "occurred_at", ofUnion, []],
    ["integration_job_history", "public.integration_jobs", "updated_at", (union) => ({ ...ofUnion(union), status: "success" }), [["a job still waiting", { status: "queued" }]]],
    ["public_event_rsvps", "public.public_event_rsvps", "created_at", ofUnion, []],
    ["deleted_chapter_tasks", "public.chapter_tasks", "deleted_at", (union) => ({ chapter_id: union.chapters[0] }), [["a task nobody deleted", { deleted_at: null, created_at: OLD }]]],
    ["casework_record_versions", "private.casework_record_versions", "at", (union) => ({ ...ofUnion(union), case_id: null }), [["a version that belongs to a case", { case_id: randomUUID() }]]],
    ["member_notifications", "public.member_notifications", "created_at", ofUnion, []],
    ["ai_assistant_conversations", "public.member_guide_messages", "created_at", ofUnion, []],
    ["ai_assistant_conversations", "public.member_guide_threads", "updated_at", ofUnion, []],
    ["ai_usage_counters", "public.member_ai_requests", "created_at", ofUnion, []],
  ];

  it.each(CLASSES)("the window of %s erases only this union's old rows from %s", async (kind, table, date, base, stays) => {
    const rows = [
      await plant(table, { ...base(here), [date]: OLD }, "own old row"),
      await plant(table, { ...base(here), [date]: NEW }, "own recent row"),
      await plant(table, { ...base(there), [date]: OLD }, "old row of another union"),
    ];
    for (const [mark, fixed] of stays) rows.push(await plant(table, { ...base(here), [date]: OLD, ...fixed }, mark));
    const counted = (await proof.one("select private.retention_eligible_count($1,$2,$3) as n", [here.id, kind, DAYS])).n;
    expect((await perform(await retention(kind))).value).toMatchObject({ status: "completed", deletedCount: 1, remainingCount: 0 });
    expect(counted).toBe(1);
    expect(await remaining(rows)).toEqual(["own recent row", "old row of another union", ...stays.map(([mark]) => mark)]);
  });

  it("keeps a Compass conversation that still holds a recent message", async () => {
    const thread = randomUUID();
    const rows = [await plant("public.member_guide_threads", { id: thread, ...ofUnion(here), updated_at: OLD }, "thread"),
      await plant("public.member_guide_messages", { thread_id: thread, ...ofUnion(here), created_at: NEW }, "message")];
    expect((await perform(await retention("ai_assistant_conversations"))).value).toMatchObject({ status: "completed", deletedCount: 0 });
    expect(await remaining(rows)).toEqual(["thread", "message"]);
  });

  it("empties only this union's old messages, never one under a preservation order", async () => {
    const [own, held, foreign] = [await conversationIn(here), await conversationIn(here, true), await conversationIn(there)];
    const rows = [];
    for (const [table, more] of [["public.member_messages", {}], ["public.member_scheduled_messages", { sent_message_id: null }]]) {
      for (const [mark, conversation, at, extra] of [["own old", own, OLD], ["own recent", own, NEW], ["under order", held, OLD], ["foreign", foreign, OLD], ["emptied before", own, OLD, { redacted_at: OLD }]]) {
        rows.push(await plant(table, { conversation_id: conversation, created_at: at, redacted_at: null, ...more, ...extra }, `${table} ${mark}`));
      }
    }
    rows.push(await plant("public.member_scheduled_messages", { conversation_id: own, created_at: OLD, redacted_at: null, sent_message_id: randomUUID() }, "already sent"));
    const counted = (await proof.one("select private.retention_eligible_count($1,'member_message_bodies',$2) as n", [here.id, DAYS])).n;
    expect((await perform(await retention("member_message_bodies"))).value).toMatchObject({ status: "completed", deletedCount: 2, remainingCount: 0 });
    expect(counted).toBe(2);
    const emptied = [];
    for (const { table, mark } of rows) if (!(await proof.one(`select count(*)::int as n from ${table} where body=$1`, [mark])).n) emptied.push(mark);
    expect(emptied).toEqual(["public.member_messages own old", "public.member_scheduled_messages own old"]);
  });

  it.each([
    ["is only previewed", { status: "previewed" }, {}, { code: "22023" }],
    ["ran before", { status: "running" }, {}, { code: "22023" }],
    ["was approved too long ago", { minutes: -1 }, {}, { value: { status: "expired" } }],
    ["belongs to a window that was switched off", {}, { execution_enabled: false }, { value: { status: "failed", failureCode: "execution_disabled" } }],
    ["was approved for another number of days", {}, { retention_days: DAYS + 1 }, { value: { status: "failed", failureCode: "policy_changed" } }],
  ])("a run erases nothing when it %s", async (_, run, policy, answer) => {
    const rows = [await plant("public.member_notifications", { ...ofUnion(here), created_at: OLD }, "old row")];
    const id = await retention("member_notifications", { run });
    for (const [column, value] of Object.entries(policy)) await proof.q(`update public.organization_retention_policies set ${column}=$2 where organization_id=$1`, [here.id, value]);
    expect(await perform(id)).toMatchObject(answer);
    expect(await remaining(rows)).toEqual(["old row"]);
  });

  it("lets nobody but an admin of the same union start a run", async () => {
    const admin = (organization) => proof.person(organization, { organizationRole: "admin" });
    const [mine, theirs, coordinator] = [await admin(here), await admin(there), await proof.person(here, { organizationRole: "coordinator" })];
    const start = async (who) => proof.as(who, "select public.execute_organization_retention_run($1)", [await retention("member_notifications")]);
    expect((await start(mine)).value).toMatchObject({ status: "completed" });
    for (const who of [theirs, coordinator, proof.halfWay(mine)]) expect(await start(who)).toMatchObject({ code: "42501" });
    const approve = async (who, phrase, run = { status: "previewed" }) => proof.as(who, "select public.authorize_organization_retention_run($1,$2)", [await retention("member_notifications", { run }), phrase]);
    expect((await approve(mine, "AUTHORIZE member_notifications")).value).toMatchObject({ status: "authorized" });
    expect(await approve(mine, "AUTHORIZE")).toMatchObject({ code: "22023" });
    expect(await approve(mine, "AUTHORIZE member_notifications", {})).toMatchObject({ code: "22023" });
    for (const [column, value] of [["execution_enabled", false], ["retention_days", DAYS + 1]]) {
      const id = await retention("member_notifications", { run: { status: "previewed" } });
      await proof.q(`update public.organization_retention_policies set ${column}=$2 where organization_id=$1`, [here.id, value]);
      expect(await proof.as(mine, "select public.authorize_organization_retention_run($1,'AUTHORIZE member_notifications')", [id])).toMatchObject({ code: "42501" });
    }
    expect(await approve(theirs, "AUTHORIZE member_notifications")).toMatchObject({ message: "retention preview is unavailable" });
    expect(await approve(coordinator, "AUTHORIZE member_notifications")).toMatchObject({ code: "42501" });
  });

  it("the nightly clean-up of tasks and drafts takes only what is past its time", async () => {
    // What other proofs left behind goes first, so the numbers below are of these rows alone.
    const [purgeTasks, purgeDrafts] = ["private.purge_deleted_chapter_tasks()", "private.purge_expired_member_message_drafts(200)"].map((call) => async () => (await proof.as(null, `select ${call}`)).value);
    for (const purge of [purgeTasks, purgeDrafts]) while (await purge() > 0);
    const task = (mark, deleted) => plant("public.chapter_tasks", { chapter_id: here.chapters[0], deleted_at: deleted }, mark);
    const tasks = [await task("task in use", null), await task("deleted lately", daysAgo(89)), await task("deleted long ago", daysAgo(91))];
    expect(await purgeTasks()).toBe(1);
    expect(await remaining(tasks)).toEqual(["task in use", "deleted lately"]);

    // The same writer and the same place in two unions: only the old draft goes.
    const [owner_id, place_id] = [randomUUID(), randomUUID()];
    const both = { owner_id, place_id, place_kind: "peer" };
    const drafts = [await plant("private.member_message_drafts", { ...both, ...ofUnion(here), updated_at: daysAgo(31) }, "old draft"),
      await plant("private.member_message_drafts", { ...both, ...ofUnion(there), updated_at: daysAgo(1) }, "recent draft")];
    const starts = [["here", here, 31], ["there", there, 1]];
    for (const [, union, age] of starts) await plant("private.member_message_draft_starts", { ...both, ...ofUnion(union), issued_at: daysAgo(age) }, "start");
    expect(await purgeDrafts()).toBe(2);
    expect(await remaining(drafts)).toEqual(["recent draft"]);
    expect(await proof.q("select organization_id from private.member_message_draft_starts where owner_id=$1", [owner_id])).toEqual([{ organization_id: there.id }]);
  });

  describe("closing one account", () => {
    const close = (id) => proof.as(null, "with gone as (delete from auth.users where id=$1 returning id) select count(*)::int as n from gone", [id]);

    it("erases that person's Civic rows and no one else's", async () => {
      const [ana, ben] = await proof.crowd(2, here);
      const rows = [];
      for (const table of ["civic_member_addresses", "civic_member_messages", "civic_local_flags", "civic_user_places", "civic_user_districts", "civic_quarantine", "civic_user_district_changes"]) {
        for (const [who, id] of [["ana", ana], ["ben", ben]]) {
          await plant(`public.${table}`, { user_id: id }, `${table}-${who}`);
          rows.push({ table: `public.${table}`, mark: `${table} of ${who}`, known: [id] });
        }
      }
      const town = randomUUID();
      await plant("public.civic_local_jurisdictions", { id: town, created_by: null, place_geoid: null, match_zips: ["01001"] }, "town");
      const authored = [["civic_campaigns", "created_by", { bill_key: null }], ["civic_official_ratings", "rated_by"], ["civic_local_jurisdictions", "created_by", { place_geoid: null, match_zips: ["01001"] }], ["civic_local_officials", "created_by", { jurisdiction_id: town }]];
      for (const [table, column, parent] of authored) for (const [who, id] of [["ana", ana], ["ben", ben]]) await plant(`public.${table}`, { [column]: id, ...parent }, `${table}-${who}`);
      expect(await close(ana)).toMatchObject({ value: 1 });
      expect(await remaining(rows)).toEqual(rows.map(({ mark }) => mark).filter((mark) => mark.endsWith("ben")));
      for (const [table, column] of authored) expect(await proof.q(`select ${column} as id from public.${table} where ${column} = any($1::uuid[])`, [[ana, ben]])).toEqual([{ id: ben }]);
    });

    it("empties that person's messages and no one else's, and keeps what is under a preservation order", async () => {
      const [ana, ben] = await proof.crowd(2, here);
      const [open, held, other] = [await conversationIn(here), await conversationIn(here, true, ben), await conversationIn(here)];
      const [herHeld, message] = [await conversationIn(here, true, ana), randomUUID()];
      const say = (mark, table, fixed) => plant(table, { redacted_at: null, ...fixed }, mark);
      const M = "public.member_messages";
      const S = "public.member_scheduled_messages";
      const rows = [
        await say("hers", M, { conversation_id: open, user_id: ana }), await say("his beside hers", M, { conversation_id: open, user_id: ben }),
        await say("hers under order", M, { id: message, conversation_id: held, user_id: ana, sender_kind: "member" }), await say("his under order", M, { conversation_id: held, user_id: ben, sender_kind: "member" }),
        await say("his elsewhere", M, { conversation_id: other, user_id: ben }),
        await say("her plan", S, { conversation_id: open, actor_id: ana, sent_message_id: null }), await say("a plan to her", S, { conversation_id: open, recipient_id: ana, sent_message_id: null }),
        await say("his plan beside", S, { conversation_id: open, actor_id: ben, sent_message_id: null }), await say("his plan elsewhere", S, { conversation_id: other, actor_id: ben, sent_message_id: null }),
        await say("her plan under order", S, { conversation_id: held, actor_id: ana, sent_message_id: null, status: "pending" }), await say("his plan under order", S, { conversation_id: held, actor_id: ben, sent_message_id: null, status: "pending" }),
      ];
      // Summaries and proposed tasks made from the held conversation: only her name leaves them.
      for (const [mark, requested_by] of [["hers", ana], ["his", ben]]) {
        await plant("public.compass_message_briefings", { ...ofUnion(here), target_id: held, source_kind: "private", requested_by }, mark);
        await plant("public.compass_workspace_actions", { ...ofUnion(here), source_kind: "message", source_id: message, actor_user_id: requested_by }, mark);
      }
      expect(await close(ana)).toMatchObject({ value: 1 });
      expect(await proof.q("select summary, requested_by from public.compass_message_briefings where target_id=$1 order by 1", [held])).toEqual([{ summary: "hers", requested_by: null }, { summary: "his", requested_by: ben }]);
      expect(await proof.q("select title, actor_user_id from public.compass_workspace_actions where source_id=$1 order by 1", [message])).toEqual([{ title: "hers", actor_user_id: null }, { title: "his", actor_user_id: ben }]);
      expect(await proof.q("select id, user_id, title from public.member_conversations where id = any($1::uuid[]) order by title collate \"C\"", [[held, herHeld]]))
        .toEqual([{ id: herHeld, user_id: null, title: "Preserved conversation" }, { id: held, user_id: ben, title: "conversation" }]);
      const kept = [];
      for (const { table, mark } of rows) if ((await proof.one(`select count(*)::int as n from ${table} where body=$1`, [mark])).n) kept.push(mark);
      expect(kept).toEqual(["his beside hers", "hers under order", "his under order", "his elsewhere", "his plan beside", "his plan elsewhere", "her plan under order", "his plan under order"]);
      const names = await proof.q("select body, user_id, sender_name from public.member_messages where conversation_id=$1 order by body", [held]);
      expect(names).toEqual([{ body: "hers under order", user_id: null, sender_name: "Deleted account" }, { body: "his under order", user_id: ben, sender_name: "his under order" }]);
      const plans = await proof.q("select body, actor_id, status from public.member_scheduled_messages where conversation_id=$1 order by body", [held]);
      expect(plans).toEqual([{ body: "her plan under order", actor_id: null, status: "cancelled" }, { body: "his plan under order", actor_id: ben, status: "pending" }]);
    });

    it("is refused to the last admin of a union, and only to them", async () => {
      const allowed = async (id) => {
        const { code, message } = await proof.as(null, "select private.assert_member_account_deletion_allowed($1)", [id]);
        if (code) expect(message).toBe("cannot remove the last organization admin");
        return !code;
      };
      const alone = await proof.person(here, { organizationRole: "coordinator" });
      expect(await allowed(alone.id)).toBe(true); // a union without any admin holds nobody back
      const admin = await proof.person(here, { organizationRole: "admin" });
      expect(await allowed(admin.id)).toBe(false);
      // None of these can take over: another office, an admin of another union, an admin who left.
      const coordinator = await proof.person(here, { organizationRole: "coordinator" });
      expect(await allowed(coordinator.id)).toBe(true);
      const [member] = await proof.crowd(1, here);
      expect(await allowed(member)).toBe(true);
      const elsewhere = await proof.person(there, { organizationRole: "admin" });
      await proof.q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [here.id, elsewhere.id]);
      expect(await allowed(admin.id)).toBe(false);
      const left = await proof.person(here, { organizationRole: "admin" });
      expect(await allowed(admin.id)).toBe(true);
      await proof.q("set constraints all immediate");
      await proof.q("alter table public.organization_memberships disable trigger user");
      await proof.q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [left.id]);
      // Being active in another union does not bring the office here back.
      await proof.q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [there.id, left.id]);
      expect(await allowed(admin.id)).toBe(false);
      // Somebody who left, or whose union is closed, no longer holds the door.
      const third = await proof.organization();
      const gone = await proof.person(third, { organizationRole: "admin" });
      expect(await allowed(gone.id)).toBe(false);
      await proof.q("set constraints all immediate");
      await proof.q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [gone.id]);
      expect(await allowed(gone.id)).toBe(true);
      await proof.q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [there.id, gone.id]);
      expect(await allowed(gone.id)).toBe(true);
      await proof.q("alter table public.organizations disable trigger user");
      await proof.q("update public.organizations set status='archived' where id=$1", [here.id]);
      expect(await allowed(admin.id)).toBe(true);
    });
  });
});
