// @vitest-environment node
//
// BUG-UG-CHAPTER-PRESIDENT-CANNOT-START-A-PETITION-20261118 (#9166)
// A President (or other manager hat) granted for one chapter starts, edits,
// publishes and closes collective actions of that chapter only, by the votes
// rule; a chapter-tagged action is read and joined by members of that
// selected chapter, and by anyone who already joined it (who can still see
// and withdraw). Organization managers and organization-wide actions keep
// today's behaviour; a steward limited to a unit (#8941) gains nothing.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const migration = loadMigrationSql("chapter_officers_start_chapter_petitions");
const flat = stripComments(migration).replace(/\s+/g, " ");

describe("chapter officer collective actions migration (static)", () => {
  it("guards each predecessor and keeps the case-graph prologue on both writers", () => {
    for (const name of ["save_digital_action", "get_collective_actions", "toggle_digital_action_participation"]) {
      expect(flat).toContain(`raise exception 'unreviewed predecessor: public.${name}'`);
    }
    expect(flat.match(/as \$function\$ begin perform private\.lock_case_graph\(array\[auth\.uid\(\)\], array\[\]::uuid\[\]\);/g)).toHaveLength(2);
    // The three re-emitted functions and the one join-rule helper.
    expect(flat.match(/security definer set search_path = ''|SECURITY DEFINER SET search_path TO ''/gi)).toHaveLength(4);
  });

  it("admits a chapter grant only for the selected chapter and only for actions already in it", () => {
    expect(flat).toContain("chapter_grant := not organization_grant and coalesce(p_chapter_id = private.current_member_chapter(), false) and coalesce(private.member_has_chapter_role(p_chapter_id, array[p_selected_hat]), false);");
    expect(flat).toContain("if chapter_grant and existing_chapter is distinct from p_chapter_id then raise exception 'not authorized' using errcode = '42501';");
    expect(flat).toContain("if p_selected_hat not in ('advisor', 'admin', 'vp') and existing_creator is distinct from caller then raise exception 'not authorized' using errcode = '42501';");
    expect(flat).toContain("if not private.digital_action_join_allowed(action_row.chapter_id) and (p_joined or not exists ( select 1 from public.digital_action_participants own where own.organization_id = org and own.action_id = p_action_id and own.user_id = caller)) then raise exception 'digital action not found' using errcode = 'P0002';");
  });

  it("keeps one join rule, used by the join, the read reach and viewerCanJoin", () => {
    expect(flat).toContain("create function private.digital_action_join_allowed(p_chapter_id text) returns boolean language sql stable security definer set search_path = '' as $function$ select p_chapter_id is null or coalesce(p_chapter_id = private.current_member_chapter(), false); $function$;");
    expect(flat).toContain("revoke all on function private.digital_action_join_allowed(text) from public, anon, authenticated, service_role;");
    expect(flat.match(/private\.digital_action_join_allowed\((a|page|action_row)\.chapter_id\)/g)).toHaveLength(4);
    expect(flat).toContain("'viewerCanJoin', private.digital_action_join_allowed(a.chapter_id),");
  });

  it("states the before-apply assumption about chapter-tagged rows", () => {
    expect(migration).toContain("ASSUMPTION TO READ BEFORE THE APPLY");
    expect(migration).toContain("select pg_catalog.count(*) from public.digital_actions where chapter_id is not null;");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("chapter officers and chapter-tagged collective actions on an owned rollback database", () => {
  let db;
  const f = { people: {} };

  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (name) => {
    await owner();
    const p = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: p.id, session_id: p.session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (query, args = []) => {
    await db.query("savepoint chapter_action_attempt");
    try {
      const value = (await db.query(query, args)).rows[0]?.v;
      await db.query("release savepoint chapter_action_attempt");
      return { value };
    } catch (error) {
      await db.query("rollback to savepoint chapter_action_attempt");
      await db.query("release savepoint chapter_action_attempt");
      return { refused: error.code };
    }
  };
  const save = (name, hat, { id = null, chapter = null, title = "Safer break room petition", status = "published" } = {}) => as(name).then(() => attempt(
    "select public.save_digital_action($1,$2,$3,'petition',$4,'Fictional proof summary',$5,100,null,null) v",
    [hat, id, chapter, title, status],
  ));
  const list = async (name, hat) => {
    await as(name);
    const result = await attempt("select public.get_collective_actions($1,100,0) v", [hat]);
    if (result.refused) return result;
    return { ...result.value, byId: Object.fromEntries(result.value.actions.map((row) => [row.id, row])) };
  };
  const toggle = (name, id, joined) => as(name).then(() => attempt(
    "select public.toggle_digital_action_participation($1,'signature',$2) v",
    [id, joined],
  ));
  const row = async (id) => {
    await owner();
    return (await db.query("select title, status, chapter_id from public.digital_actions where id=$1", [id])).rows[0];
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "chapter-officer-collective-actions-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("set constraints all deferred");
    f.org = randomUUID(); f.foreignOrg = randomUUID(); f.unitA = randomUUID();
    f.a = `cpa-a-${f.org.slice(0, 8)}`; f.b = `cpa-b-${f.org.slice(0, 8)}`; f.x = `cpa-x-${f.foreignOrg.slice(0, 8)}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Actions'),($2::uuid,$2::text,'Ridge Fictional Actions')", [f.org, f.foreignOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,99161),($3,$3,$3,$2,99162),($4,$4,$4,$5,99163)", [f.a, f.org, f.b, f.x, f.foreignOrg]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Garage A')", [f.unitA, f.org, f.a]);
    // name: [selected chapter, chapter role or null, organization role or null, extra chapter membership]
    const cast = {
      vpA: [f.a, "vp", null], coordA: [f.a, "coordinator", null], vpB: [f.b, "vp", null],
      orgVp: [f.b, null, "vp"], orgAdmin: [f.a, null, "admin"], memberA: [f.a, null, null],
      memberB: [f.b, null, null], unitSteward: [f.a, null, null], multi: [f.a, null, null, f.b],
      foreignVp: [f.x, "vp", null],
    };
    for (const [name, [chapter, chapterRole, organizationRole, extra]] of Object.entries(cast)) {
      const id = randomUUID(), session = randomUUID(), org = chapter === f.x ? f.foreignOrg : f.org;
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
      for (const member of [chapter, extra].filter(Boolean)) {
        await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, member]);
      }
      if (chapterRole) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, chapterRole, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, chapterRole, chapter]);
      }
      if (organizationRole) {
        await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, id, organizationRole]);
      }
    }
    // The steward is granted the way the app grants one since #7663: a
    // chapter steward role limited to Garage A.
    await as("orgAdmin");
    expect((await attempt("select public.set_member_access_role($1,$2,'steward',true,$3,null) v", [f.people.unitSteward.id, f.a, f.unitA])).refused).toBeUndefined();
    await owner();
    await db.query("set constraints all immediate");
    expect((await db.query("select count(*)::int n from private.chapter_role_scopes where user_id=$1 and chapter_id=$2 and role='steward' and not legacy_chapter_coverage", [f.people.unitSteward.id, f.a])).rows[0].n).toBe(1);

    f.orgWide = (await save("orgVp", "vp", { title: "Organization-wide petition" })).value.id;
    f.bAction = (await save("vpB", "vp", { chapter: f.b, title: "Chapter B petition" })).value.id;
    f.bDraft = (await save("vpB", "vp", { chapter: f.b, title: "Chapter B draft", status: "draft" })).value.id;
  });

  afterAll(async () => {
    if (!db) return;
    await db.query("rollback").catch(() => {});
    await db.end();
  });

  describe("first publication notices (#13855, 1A/2A)", () => {
    const key = "features.notifications.collective_action_published";
    const target = () => f.people.memberB.id;
    const rpc = async (name, sql, args) => {
      await as(name);
      const result = await attempt(sql, args);
      await owner();
      return result;
    };
    // Only this rollback fixture simulates platform release. Admin opt-in
    // remains a separate, versioned operation after that release.
    const release = () => db.query("update public.platform_setting_definitions set release_at=null where key=$1", [key]);
    const optIn = async () => {
      await release();
      const res = await rpc("orgAdmin", "select public.set_organization_setting($1,'true'::jsonb,null) v", [key]);
      expect(res).toMatchObject({ value: { value: true, overridden: true } });
      return res.value.updatedAt;
    };
    const publish = async (id = null, status = "published", chapter = f.b, start = null, end = null) => {
      const res = await rpc("orgAdmin",
        "select public.save_digital_action('admin',$1,$2,'petition','Confidential fictional action','Private draft text',$3,42,$4,$5) v",
        [id, chapter, status, start, end]);
      expect(res).toMatchObject({ value: { id: expect.any(String), status } });
      return res.value.id;
    };
    const drain = async () => {
      await owner();
      await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true)`);
      await db.query("set local role service_role");
      try { return (await db.query("select public.drain_collective_action_notices() v")).rows[0].v; }
      finally { await owner(); }
    };
    const notices = async () => {
      await owner();
      return (await db.query("select id,user_id,kind,title,body,copy_key,organization_id,source_chapter_id from public.member_notifications where copy_key='digital_action.published' and user_id=any($1::uuid[])", [Object.values(f.people).map(x => x.id)])).rows;
    };
    const claim = async () => {
      await owner();
      await db.query("set local role service_role");
      const rows = (await db.query("select public.claim_notification_deliveries('push',200) v")).rows[0].v;
      await owner();
      return rows.filter(r => r.copyKey === "digital_action.published");
    };
    beforeEach(async () => {
      await owner();
      await db.query("savepoint publication_test");
      await db.query("update private.notification_controls set outbound_enabled=true where id");
      await db.query("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values($1,$2,'fixture-key','fixture-auth')", [target(), 'https://fcm.googleapis.com/fixture/' + f.org]);
    });
    afterEach(async () => {
      await db.query("rollback to savepoint publication_test");
      await db.query("release savepoint publication_test");
      await owner();
    });
    it("hides the held switch, refuses admin opt-in and consumes a publication without backfill", async () => {
      const held = await rpc("orgAdmin", "select public.get_admin_organization_configuration() v");
      expect(held.value.settings.some(x => x.key === key)).toBe(false);
      expect(await rpc("orgAdmin", "select public.set_organization_setting($1,'true'::jsonb,null) v", [key])).toEqual({ refused: "22023" });
      const id = await publish();
      expect(await notices()).toEqual([]);
      await optIn();
      await publish(id, "draft");
      await publish(id);
      expect(await drain()).toBe(0);
      expect(await notices()).toEqual([]);
    });
    const addMembers = async length => {
      const members = Array.from({ length }, () => randomUUID());
      await db.query("set constraints all deferred");
      await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [members]);
      await db.query("update public.member_profiles set chapter_id=$1 where id=any($2::uuid[])", [f.b, members]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from unnest($2::uuid[]) id", [f.org, members]);
      await db.query("insert into public.member_chapter_memberships(chapter_id,user_id,status) select $1,id,'active' from unnest($2::uuid[]) id", [f.b, members]);
      await db.query("set constraints all immediate");
      return members;
    };
    it("publishes for 51 eligible people without truncation, duplicate notices or backfill", async () => {
      // Three selected chapter B members plus 48 more, all eligible even
      // if they have no push subscription.
      const members = await addMembers(48);
      const held = await publish();
      await release();
      const off = await publish();
      await optIn();
      for (const id of [held, off]) {
        await publish(id, "draft");
        await publish(id);
      }
      expect((await db.query("select action_id from private.collective_action_publications where action_id=any($1::uuid[])", [[held, off]])).rowCount).toBe(2);
      expect((await db.query("select 1 from public.member_notifications where organization_id=$1 and copy_key='digital_action.published'", [f.org])).rowCount).toBe(0);
      const id = await publish(null, "draft");
      await publish(id);
      await publish(id);
      expect(await notices()).toEqual([]);
      expect(await drain()).toBe(25);
      expect((await db.query("select 1 from private.collective_action_notice_sources where action_id=$1", [id])).rowCount).toBe(25);
      expect(await drain()).toBe(25);
      expect(await drain()).toBe(1);
      expect(await drain()).toBe(0);
      const sent = await db.query(`select n.user_id from public.member_notifications n
        join private.collective_action_notice_sources s on s.notification_id=n.id
        where s.action_id=$1 and n.copy_key='digital_action.published'`, [id]);
      expect(sent.rows.map(n => n.user_id).sort()).toEqual(
        [...members, target(), f.people.vpB.id, f.people.orgVp.id].sort(),
      );
    });
    it("counts 300 stale keys as progress before delivering only the live action", async () => {
      const members = await addMembers(22);
      await optIn();
      for (let i = 0; i < 12; i++) await publish(await publish(), "closed");
      const liveId = await publish();
      for (let i = 0; i < 12; i++) expect(await drain()).toBe(25);
      expect((await db.query("select 1 from public.member_notifications where organization_id=$1 and copy_key='digital_action.published'", [f.org])).rowCount).toBe(0);
      expect(await drain()).toBe(25);
      expect(await drain()).toBe(0);
      const sent = await db.query(`select s.action_id,n.user_id from public.member_notifications n
        left join private.collective_action_notice_sources s on s.notification_id=n.id
        where n.organization_id=$1 and n.copy_key='digital_action.published'`, [f.org]);
      expect(sent.rows.every(row => row.action_id === liveId)).toBe(true);
      expect(sent.rows.map(row => row.user_id).sort()).toEqual([...members, target(), f.people.vpB.id, f.people.orgVp.id].sort());
    });
    it("retires changed scopes, closed actions and revoked members without expanding the snapshot", async () => {
      await optIn();
      await publish(await publish(), "closed");
      await publish(await publish(), "published", null);
      await publish();
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id=$2", [f.b, target()]);
      await db.query("update public.member_profiles set chapter_id=$1 where id=$2", [f.b, f.people.multi.id]);
      expect(await drain()).toBe(9);
      expect((await notices()).map(n => n.user_id).sort()).toEqual([f.people.vpB.id, f.people.orgVp.id].sort());
      expect((await db.query("select 1 from private.collective_action_notice_queue where organization_id=$1", [f.org])).rowCount).toBe(0);
    });
    it("consumes pending keys under a renewed hold without replay on release", async () => {
      await optIn();
      await publish();
      await db.query("update public.platform_setting_definitions set release_at='infinity' where key=$1", [key]);
      expect(await drain()).toBe(3);
      await release();
      expect(await drain()).toBe(0);
      expect(await notices()).toEqual([]);
    });
    it("rolls back failed source links, lets other publications through and retries once", async () => {
      await addMembers(22);
      await optIn();
      const id = await publish();
      const healthyId = await publish();
      await db.query("select set_config('fixture.failing_action',$1,true)", [id]);
      await db.query(`alter table private.collective_action_notice_sources add constraint simulate_failure
        check (action_id <> current_setting('fixture.failing_action')::uuid) not valid`);
      expect(await drain()).toBe(25);
      expect((await db.query("select 1 from public.member_notifications where organization_id=$1 and copy_key='digital_action.published'", [f.org])).rowCount).toBe(0);
      expect((await db.query("select 1 from private.collective_action_notice_queue where action_id=$1 and available_at > clock_timestamp()", [id])).rowCount).toBe(25);
      expect((await db.query("select 1 from private.collective_action_notice_sources where action_id=$1", [id])).rowCount).toBe(0);
      expect(await drain()).toBe(25);
      expect((await db.query("select 1 from private.collective_action_notice_sources where action_id=$1", [healthyId])).rowCount).toBe(25);
      await db.query("alter table private.collective_action_notice_sources drop constraint simulate_failure");
      expect(await drain()).toBe(0);
      await db.query("update private.collective_action_notice_queue set available_at=now() where action_id=$1", [id]);
      expect(await drain()).toBe(25);
      expect(await drain()).toBe(0);
      const delivered = await db.query(`select s.action_id,count(*)::int total,count(distinct n.user_id)::int recipients
        from public.member_notifications n left join private.collective_action_notice_sources s on s.notification_id=n.id
        where n.organization_id=$1 and n.copy_key='digital_action.published' group by s.action_id`, [f.org]);
      expect(delivered.rows).toHaveLength(2);
      for (const action_id of [id, healthyId]) expect(delivered.rows).toContainEqual({ action_id, total: 25, recipients: 25 });
    });
    it("defaults off, allows only authorized settings changes and never backfills", async () => {
      await release();
      const admin = await rpc("orgAdmin", "select public.get_admin_organization_configuration() v");
      expect(admin.value.settings.find(x => x.key === key)).toMatchObject({ value: false, defaultValue: false, overridden: false });
      expect(await rpc("memberB", "select public.set_organization_setting($1,'true'::jsonb,null) v", [key])).toEqual({ refused: "42501" });
      const id = await publish();
      expect(await notices()).toEqual([]);
      const version = await optIn();
      expect(await rpc("orgAdmin", "select public.set_organization_setting($1,'false'::jsonb,null) v", [key])).toEqual({ refused: "PT409" });
      expect((await db.query("select private.organization_feature_enabled($1,$2) v", [f.foreignOrg, key])).rows[0].v).toBe(false);
      await publish(id, "draft");
      await publish(id);
      expect(await notices()).toEqual([]);
      await publish();
      expect(await drain()).toBe(3);
      expect(await notices()).toHaveLength(3);
      expect(await rpc("orgAdmin", "select public.reset_organization_setting($1,$2) v", [key, version])).toMatchObject({ value: { value: false } });
      expect(await claim()).toEqual([]);
    });
    it("uses the selected chapter, not a secondary membership, an officer hat or another tenant; no authored content", async () => {
      await optIn();
      await db.query("update public.member_profiles set language='es' where id=$1", [target()]);
      const id = await publish();
      expect(await rpc("memberB", "select public.drain_collective_action_notices() v")).toEqual({ refused: "42501" });
      expect(await rpc("memberB", "select * from private.collective_action_notice_queue")).toEqual({ refused: "42501" });
      expect(await drain()).toBe(3);
      const rows = await notices();
      expect(rows.map(x => x.user_id).sort()).toEqual(["memberB", "vpB", "orgVp"].map(n => f.people[n].id).sort());
      for (const n of rows) {
        expect(n).toMatchObject({ body: "", kind: "general", organization_id: f.org, source_chapter_id: f.b,
          title: n.user_id === target() ? "Se publicó una acción en la que puedes participar" : "An action you can join was published" });
      }
      expect(await toggle("multi", id, true)).toEqual({ refused: "P0002" });
      expect((await toggle("memberB", id, true)).refused).toBeUndefined();
      await as("multi");
      expect((await db.query("select id from public.member_notifications where id=$1", [rows[0].id])).rowCount).toBe(0);
      expect(await attempt("select * from private.collective_action_notice_sources")).toEqual({ refused: "42501" });
      const pushed = await claim();
      expect(pushed).toHaveLength(1);
      expect(pushed[0]).toMatchObject({ kind: "general", lang: "es" });
      for (const value of [id, "Confidential fictional action", "Private draft text"]) expect(JSON.stringify(pushed)).not.toContain(value);
      expect((await db.query("select d.channel from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where n.copy_key='digital_action.published' and n.user_id=$1", [target()])).rows).toEqual([{ channel: "push" }]);
    });
    it("publishes a draft exactly once across retry, edit, close, re-draft and republish", async () => {
      await optIn();
      const id = await publish(null, "draft");
      expect(await notices()).toEqual([]);
      expect(await save("vpA", "vp", { id, chapter: f.b })).toEqual({ refused: "42501" });
      await owner();
      await db.query("savepoint publication_rollback");
      await publish(id);
      expect(await notices()).toEqual([]);
      expect(await drain()).toBe(3);
      expect(await notices()).toHaveLength(3);
      await db.query("rollback to savepoint publication_rollback");
      expect(await notices()).toEqual([]);
      expect((await db.query("select count(*)::int n from private.collective_action_publications where action_id=$1", [id])).rows[0].n).toBe(0);
      for (const status of ["published", "published", "closed", "cancelled", "draft", "published"]) await publish(id, status);
      expect(await drain()).toBe(3);
      expect(await notices()).toHaveLength(3);
      const sources = await db.query(`select n.copy_key, n.message_reminder_id
        from private.collective_action_notice_sources s join public.member_notifications n on n.id=s.notification_id
        where s.action_id=$1`, [id]);
      expect(sources.rows).toEqual(Array(3).fill({ copy_key: "digital_action.published", message_reminder_id: null }));
      await db.query("delete from public.member_notifications where id=any($1::uuid[])", [(await notices()).map(n => n.id)]);
      await publish(id);
      expect(await drain()).toBe(0);
      expect(await notices()).toEqual([]);
      expect((await db.query("select count(*)::int n from private.collective_action_notice_sources where action_id=$1", [id])).rows[0].n).toBe(0);
    });
    it("does not announce an already-published import on edit or later republication", async () => {
      await optIn();
      const id = (await db.query(`insert into public.digital_actions
        (organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by)
        values ($1,$2,'petition','Imported action','Historical record','published',now(),$3,$3) returning id`,
      [f.org, f.b, f.people.orgAdmin.id])).rows[0].id;
      for (const status of ["published", "draft", "published"]) await publish(id, status);
      expect(await drain()).toBe(0);
      expect(await notices()).toEqual([]);
    });
    it("excludes future and expired actions once, and covers active members organization-wide", async () => {
      await optIn();
      const future = await publish(null, "published", f.b, "2099-01-01");
      await publish(future);
      await publish(null, "published", f.b, null, "2001-01-01");
      expect(await drain()).toBe(0);
      expect(await notices()).toEqual([]);
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id=$2", [f.b, target()]);
      await publish(null, "published", null);
      const expected = Object.entries(f.people).filter(([name]) => !["memberB", "foreignVp"].includes(name)).map(([, person]) => person.id);
      expect(await drain()).toBe(expected.length);
      expect((await notices()).map(n => n.user_id).sort()).toEqual(expected.sort());
    });
    it.each(["before publication", "before drain", "after drain"])("keeps the inbox for an Events opt-out %s", async when => {
      await optIn();
      const mute = () => db.query("update public.member_profiles set notification_prefs='{\"events\":false}' where id=$1", [target()]);
      if (when === "before publication") await mute();
      await publish();
      if (when === "before drain") await mute();
      expect(await drain()).toBe(3);
      if (when === "after drain") await mute();
      expect((await notices()).filter(n => n.user_id === target())).toHaveLength(1);
      expect(await claim()).toEqual([]);
    });
    it("holds nonurgent push in the recipient's quiet hours then releases once", async () => {
      await optIn();
      await db.query(`update public.member_profiles set quiet_hours_timezone='Pacific/Honolulu',urgent_notifications_enabled=true,
        quiet_hours_start=((now() at time zone 'Pacific/Honolulu')-interval '1 hour')::time,
        quiet_hours_end=((now() at time zone 'Pacific/Honolulu')+interval '1 hour')::time where id=$1`, [target()]);
      await publish();
      expect(await drain()).toBe(3);
      expect(await claim()).toEqual([]);
      await db.query("update public.member_profiles set quiet_hours_start=null,quiet_hours_end=null where id=$1", [target()]);
      expect(await claim()).toHaveLength(1);
      expect(await claim()).toEqual([]);
    });
    it("does not send queued push after closure or loss of selected chapter", async () => {
      await optIn();
      const id = await publish();
      expect(await drain()).toBe(3);
      await publish(id, "closed");
      expect(await claim()).toEqual([]);
      await publish();
      expect(await drain()).toBe(3);
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id=$2", [f.b, target()]);
      expect(await claim()).toEqual([]);
    });

    it("rechecks focus and preferences at the native provider boundary", async () => {
      await optIn();
      const member = f.people.memberB;
      const installation = randomUUID();
      await db.query("delete from public.member_push_subscriptions where user_id=$1", [member.id]);
      await db.query("update auth.sessions set refreshed_at=now() where id=$1", [member.session]);
      await db.query(`insert into public.member_native_push_installations(user_id,installation_id,provider,environment,device_token,session_handle)
        values($1,$2,'fcm','production','action-notice-fixture-token',private.member_session_handle($3))`, [member.id, installation, member.session]);
      await publish();
      expect(await drain()).toBe(3);
      const row = (await claim()).find(row => row.copyKey === "digital_action.published");
      expect(row).toBeDefined();
      const target = row.nativeInstallations[0];
      const authorized = async () => {
        await db.query("set local role service_role");
        try { return (await db.query("select public.authorize_native_push_dispatch($1,$2,$3,$4,$5,$6,$7,$8) allowed", [row.deliveryId,row.attempt,row.leaseEpoch,target.installationId,target.provider,target.environment,target.tokenHash,target.sessionHandle])).rows[0].allowed; }
        finally { await owner(); }
      };
      expect(await authorized()).toBe(true);
      await db.query("update public.member_profiles set dnd_enabled=true,urgent_notifications_enabled=true where id=$1", [member.id]);
      expect(await authorized()).toBe(false);
      await db.query("update public.member_profiles set dnd_enabled=false,notification_prefs='{\"events\":false}' where id=$1", [member.id]);
      expect(await authorized()).toBe(false);
      await db.query("update public.member_profiles set notification_prefs='{}' where id=$1", [member.id]);
      expect(await authorized()).toBe(true);
      await db.query("delete from auth.sessions where id=$1", [member.session]);
      expect(await authorized()).toBe(false);
    });
  });

  it("lets a chapter President start, edit, publish and close a petition for its own chapter", async () => {
    const started = await save("vpA", "vp", { chapter: f.a, title: "Chapter A draft", status: "draft" });
    expect(started.refused).toBeUndefined();
    f.aAction = started.value.id;
    expect(await row(f.aAction)).toEqual({ title: "Chapter A draft", status: "draft", chapter_id: f.a });
    expect((await save("vpA", "vp", { id: f.aAction, chapter: f.a, title: "Chapter A petition" })).refused).toBeUndefined();
    expect(await row(f.aAction)).toEqual({ title: "Chapter A petition", status: "published", chapter_id: f.a });
    f.aClosed = (await save("vpA", "vp", { chapter: f.a, title: "Chapter A closing" })).value.id;
    expect((await save("vpA", "vp", { id: f.aClosed, chapter: f.a, title: "Chapter A closing", status: "closed" })).refused).toBeUndefined();
    expect((await row(f.aClosed)).status).toBe("closed");
  });

  it("refuses a chapter President for the whole organization, another chapter and another organization", async () => {
    expect(await save("vpA", "vp", { chapter: null })).toEqual({ refused: "42501" });
    expect(await save("vpA", "vp", { chapter: f.b })).toEqual({ refused: "42501" });
    expect(await save("vpA", "vp", { chapter: f.x })).toEqual({ refused: "42501" });
    // Editing an organization-wide or another chapter's action, with or
    // without moving it into the President's chapter, is refused and leaves the row.
    for (const chapter of [null, f.a]) {
      expect(await save("vpA", "vp", { id: f.orgWide, chapter, title: "Hijacked" })).toEqual({ refused: "42501" });
      expect(await save("vpA", "vp", { id: f.bAction, chapter, title: "Hijacked" })).toEqual({ refused: "42501" });
    }
    expect(await row(f.orgWide)).toEqual({ title: "Organization-wide petition", status: "published", chapter_id: null });
    expect(await row(f.bAction)).toEqual({ title: "Chapter B petition", status: "published", chapter_id: f.b });
    // A President of another organization's chapter reaches nothing here.
    expect(await save("foreignVp", "vp", { id: f.aAction, chapter: f.a, title: "Hijacked" })).toEqual({ refused: "42501" });
  });

  it("keeps the edit rule inside the chapter: officers edit any, a coordinator only its own", async () => {
    const own = (await save("coordA", "coordinator", { chapter: f.a, title: "Coordinator A petition" })).value.id;
    expect((await save("coordA", "coordinator", { id: own, chapter: f.a, title: "Coordinator A revised" })).refused).toBeUndefined();
    expect(await save("coordA", "coordinator", { id: f.aAction, chapter: f.a, title: "Hijacked" })).toEqual({ refused: "42501" });
    expect((await save("vpA", "vp", { id: own, chapter: f.a, title: "Coordinator A, President edit" })).refused).toBeUndefined();
    expect((await row(own)).title).toBe("Coordinator A, President edit");
  });

  it("gives ordinary members and a unit-limited steward nothing", async () => {
    for (const hat of ["member", "vp", "steward"]) expect(await save("memberA", hat, { chapter: f.a })).toEqual({ refused: "42501" });
    expect(await save("unitSteward", "steward", { chapter: f.a })).toEqual({ refused: "42501" });
    expect(await save("unitSteward", "steward", { chapter: null })).toEqual({ refused: "42501" });
    const steward = await list("unitSteward", "steward");
    expect(steward.manageScope).toBeNull();
    expect(Object.values(steward.byId).some((action) => action.viewerCanEdit)).toBe(false);
    expect(Object.values(steward.byId).some((action) => action.status === "draft")).toBe(false);
  });

  it("shows a chapter President its chapter's drafts and edit controls only", async () => {
    const draft = (await save("vpA", "vp", { chapter: f.a, title: "Chapter A second draft", status: "draft" })).value.id;
    const page = await list("vpA", "vp");
    expect(page.manageScope).toBe("chapter");
    expect(page.manageChapterId).toBe(f.a);
    expect(page.byId[draft].viewerCanEdit).toBe(true);
    expect(page.byId[f.aAction].viewerCanEdit).toBe(true);
    expect(page.byId[f.orgWide].viewerCanEdit).toBe(false);
    expect(page.byId[f.bAction]).toBeUndefined();
    expect(page.byId[f.bDraft]).toBeUndefined();
    expect(page.totalCount).toBe(page.actions.length);
  });

  it("keeps an organization manager's view: every action, every draft, every edit", async () => {
    const page = await list("orgVp", "vp");
    expect(page.manageScope).toBe("organization");
    expect(page.manageChapterId).toBeNull();
    for (const id of [f.orgWide, f.aAction, f.aClosed, f.bAction, f.bDraft]) expect(page.byId[id]?.viewerCanEdit).toBe(true);
    expect((await save("orgVp", "vp", { id: f.aAction, chapter: f.a, title: "Chapter A petition" })).refused).toBeUndefined();
  });

  it("lets a member of another chapter neither read nor join a chapter-tagged action", async () => {
    const b = await list("memberB", "member");
    expect(b.manageScope).toBeNull();
    expect(b.byId[f.aAction]).toBeUndefined();
    expect(b.byId[f.bAction]).toBeDefined();
    expect(b.byId[f.bDraft]).toBeUndefined();
    expect(await toggle("memberB", f.aAction, true)).toEqual({ refused: "P0002" });
    const a = await list("memberA", "member");
    expect(a.byId[f.aAction]).toBeDefined();
    expect(a.byId[f.bAction]).toBeUndefined();
    expect((await toggle("memberA", f.aAction, true)).value.joined).toBe(true);
  });

  it("tells each caller whether it may join, by the rule the join uses", async () => {
    // An organization manager whose selected chapter is B sees chapter A's
    // action but is told it may not join it, and the join agrees.
    const manager = await list("orgVp", "vp");
    expect(manager.byId[f.aAction].viewerCanJoin).toBe(false);
    expect(manager.byId[f.bAction].viewerCanJoin).toBe(true);
    expect(manager.byId[f.orgWide].viewerCanJoin).toBe(true);
    expect(await toggle("orgVp", f.aAction, true)).toEqual({ refused: "P0002" });
    expect((await list("memberA", "member")).byId[f.aAction].viewerCanJoin).toBe(true);
    expect((await list("vpA", "vp")).byId[f.aAction].viewerCanJoin).toBe(true);
    expect((await list("memberB", "member")).byId[f.orgWide].viewerCanJoin).toBe(true);
  });

  it("answers a withdraw from a hidden chapter action like an unknown id, with no count", async () => {
    // memberB holds no participation in chapter A's action: no count, no status.
    expect(await toggle("memberB", f.aAction, false)).toEqual({ refused: "P0002" });
    expect(await toggle("orgVp", f.aAction, false)).toEqual({ refused: "P0002" });
    // A no-op withdraw on an action the caller may join is unchanged.
    for (const id of [f.bAction, f.orgWide]) {
      const { value } = await toggle("memberB", id, false);
      expect(value).toMatchObject({ actionId: id, joined: false });
      expect(Object.keys(value)).toContain("participantCount");
    }
  });

  it("names only the hats that really manage actions here", async () => {
    expect((await list("vpA", "vp")).authoringHats).toEqual(["vp"]);
    expect((await list("vpA", "member")).authoringHats).toEqual(["vp"]);
    expect((await list("coordA", "member")).authoringHats).toEqual(["coordinator"]);
    expect((await list("orgVp", "member")).authoringHats).toEqual(["vp"]);
    expect((await list("unitSteward", "member")).authoringHats).toEqual([]);
    expect((await list("memberA", "member")).authoringHats).toEqual([]);
  });

  it("leaves an organization-wide action unchanged for everyone", async () => {
    for (const [name, hat] of [["memberA", "member"], ["memberB", "member"], ["unitSteward", "steward"], ["vpA", "vp"], ["orgVp", "vp"]]) {
      expect((await list(name, hat)).byId[f.orgWide]?.status).toBe("published");
    }
    for (const name of ["memberA", "memberB", "unitSteward", "vpB"]) {
      expect((await toggle(name, f.orgWide, true)).value.joined).toBe(true);
      expect((await toggle(name, f.orgWide, false)).value.joined).toBe(false);
    }
  });

  it("lets a member who already joined from outside the chapter see the participation and withdraw it", async () => {
    // A signature written before this change, when any member could join.
    await owner();
    await db.query("insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind) values($1,$2,$3,'signature')", [f.org, f.aAction, f.people.memberB.id]);
    expect((await list("memberB", "member")).byId[f.aAction]?.viewerParticipation).toBe("signature");
    expect((await toggle("memberB", f.aAction, false)).value.joined).toBe(false);
    expect((await list("memberB", "member")).byId[f.aAction]).toBeUndefined();
    expect(await toggle("memberB", f.aAction, true)).toEqual({ refused: "P0002" });

    // A member of both chapters joins while chapter A is selected, then selects B.
    expect((await toggle("multi", f.aAction, true)).value.joined).toBe(true);
    await owner();
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.people.multi.id, f.b]);
    expect((await list("multi", "member")).byId[f.aAction]?.viewerParticipation).toBe("signature");
    expect((await toggle("multi", f.aAction, false)).value.joined).toBe(false);
    expect((await list("multi", "member")).byId[f.aAction]).toBeUndefined();
  });
});
