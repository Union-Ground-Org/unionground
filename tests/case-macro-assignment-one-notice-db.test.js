// @vitest-environment node
//
// BUG-UNIONGROUND-CASE-MACRO-ASSIGNMENT-SENDS-ONE-NOTICE-PER-CASE-20261225 (#16347):
// a macro that assigns several cases told the same Steward or Grievance coordinator
// once for every case. public.casework_apply_macro now notes each case's change, from
// what it was before the macro to what it is after it, and tells each person once.
// Fictional people, one rolled-back transaction for each case. The undo is proven in
// tests/coordinator-due-list-order-db.test.js, which covers the same migration.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("one notice for a macro that assigns several cases (disposable database)", () => {
  let c;
  let w;
  const LEAVE = "00000000-0000-0000-0000-000000000000";

  beforeAll(async () => {
    c = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: "case-macro-one-notice-proof",
    });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;

  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }),
      ]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: row ? Object.values(row)[0] : null };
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
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapter, user.name]);
    for (const role of roles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2) on conflict do nothing", [w.org, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  async function openCaseRow({ member = w.member, steward = null, coordinator = null, ref = `GR-2026-${Math.floor(10000 + Math.random() * 89999)}` } = {}) {
    const id = randomUUID();
    await c.query(
      `insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status,steward_user_id,steward_name,coordinator_user_id,coordinator_name,created_at)
       values ($1,$2,$3,$4,$5,'Macro proof case','Other','Intake','active',$6,$7,$8,$9,now() - interval '1 hour')`,
      [id, member.id, w.org, w.home, ref, steward?.id ?? null, steward?.name ?? null, coordinator?.id ?? null, coordinator?.name ?? null],
    );
    return id;
  }

  async function createAssignMacro(actions) {
    const id = randomUUID();
    await c.query(
      `insert into public.casework_macros(id,organization_id,chapter_id,name,actions,active,created_by)
       values ($1,$2,$3,$6,$4::jsonb,true,$5)`,
      [id, w.org, w.home, JSON.stringify(actions), w.coordinator.id, `Assign batch ${id}`],
    );
    return id;
  }

  async function staffNotices() {
    const names = Object.fromEntries(Object.entries(w.people).map(([k, p]) => [p.id, k]));
    const rows = await q(
      `select user_id, copy_key from public.member_notifications
       where user_id = any($1) and kind = 'cases' and copy_key like 'case.%'
       order by created_at, id`,
      [Object.keys(names)],
    );
    return rows.map((r) => `${names[r.user_id]}: ${r.copy_key}`);
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = randomUUID();
    const home = `c16347-${randomUUID().slice(0, 8)}`;
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org, home]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98347)", [home, org]);
    await c.query(OPEN_STEWARD_READING_SQL, [[org]]);
    w = { org, home };
    w.admin = await person("Admin", ["admin", "coordinator"]);
    w.coordinator = await person("Coordinator", ["coordinator"]);
    w.coord2 = await person("Second Coordinator", ["coordinator"]);
    w.steward = await person("Steward", ["steward"]);
    w.steward2 = await person("Second Steward", ["steward"]);
    w.steward3 = await person("Third Steward", ["steward"]);
    w.member = await person("Member", []);
    w.member2 = await person("Second Member", []);
    w.people = {
      admin: w.admin,
      coordinator: w.coordinator,
      coord2: w.coord2,
      steward: w.steward,
      steward2: w.steward2,
      steward3: w.steward3,
      member: w.member,
      member2: w.member2,
    };
  });

  afterEach(async () => { await c.query("rollback"); });

  it("sends one 'several' notice per affected Steward, Coordinator, and former holder across multiple cases, and nothing on replay", async () => {
    const c1 = await openCaseRow({ member: w.member, steward: w.steward });
    const c2 = await openCaseRow({ member: w.member2, steward: w.steward });
    const c3 = await openCaseRow({ member: w.member, steward: null });
    const macroId = await createAssignMacro([
      { kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coord2.id },
    ]);
    const batchKey = randomUUID();

    const res = await call(
      w.coordinator,
      "select public.casework_apply_macro($1, $2::uuid[], $3) as r",
      [macroId, [c1, c2, c3], batchKey],
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.value).toMatchObject({ caseCount: 3, actionsApplied: 3, actionsSkipped: 0 });

    const notices = await staffNotices();
    // Steward 2 gained 3 cases -> ONE case.steward.several
    expect(notices.filter((n) => n.startsWith("steward2:"))).toEqual(["steward2: case.steward.several"]);
    // Coordinator 2 gained 3 cases -> ONE case.coordinator.several
    expect(notices.filter((n) => n.startsWith("coord2:"))).toEqual(["coord2: case.coordinator.several"]);
    // Former Steward 1 lost 2 cases -> ONE case.steward.several
    expect(notices.filter((n) => n.startsWith("steward:"))).toEqual(["steward: case.steward.several"]);
    // Calling coordinator gets no notice
    expect(notices.filter((n) => n.startsWith("coordinator:"))).toEqual([]);
    // Each affected member reads one notice. One case of Member changed hands and another got
    // its first Steward, so theirs says several changes (20261221067268, #15869).
    expect(notices.filter((n) => n.startsWith("member:") || n.startsWith("member2:")).sort()).toEqual([
      "member2: case.steward_changed",
      "member: case.member.changes",
    ]);

    // Replaying with the same idempotency key sends zero additional notices
    const replay = await call(
      w.coordinator,
      "select public.casework_apply_macro($1, $2::uuid[], $3) as r",
      [macroId, [c1, c2, c3], batchKey],
    );
    expect(replay.ok, JSON.stringify(replay)).toBe(true);
    expect(replay.value).toMatchObject({ actionsApplied: 0, actionsSkipped: 3 });
    expect(await staffNotices()).toEqual(notices);
  });

  it("sends singular notices when only one case actually changes, and none for no-ops or self-assignment", async () => {
    const unchanged = await openCaseRow({ member: w.member, steward: w.steward2, coordinator: w.coordinator });
    const changed = await openCaseRow({ member: w.member2, steward: w.steward, coordinator: null });
    const macroId = await createAssignMacro([
      { kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coordinator.id },
    ]);

    const res = await call(
      w.coordinator,
      "select public.casework_apply_macro($1, $2::uuid[], $3) as r",
      [macroId, [unchanged, changed], randomUUID()],
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);

    const notices = await staffNotices();
    // Only 1 case actually changed -> singular assigned / ended, and caller (coordinator) gets none
    expect(notices.filter((n) => n.startsWith("steward2:"))).toEqual(["steward2: case.steward.assigned"]);
    expect(notices.filter((n) => n.startsWith("steward:"))).toEqual(["steward: case.steward.ended"]);
    expect(notices.filter((n) => n.startsWith("coordinator:"))).toEqual([]);
  });

  it("uses net before/after per case when a macro contains multiple assign actions", async () => {
    const c1 = await openCaseRow({ member: w.member, steward: w.steward });
    const macroId = await createAssignMacro([
      { kind: "assign", stewardId: w.steward2.id, coordinatorId: LEAVE },
      { kind: "assign", stewardId: w.steward3.id, coordinatorId: LEAVE },
    ]);

    const res = await call(
      w.coordinator,
      "select public.casework_apply_macro($1, $2::uuid[], $3) as r",
      [macroId, [c1], randomUUID()],
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);

    const notices = await staffNotices();
    // Transient steward2 never ends up holding the case -> zero notices
    expect(notices.filter((n) => n.startsWith("steward2:"))).toEqual([]);
    expect(notices.filter((n) => n.startsWith("steward3:"))).toEqual(["steward3: case.steward.assigned"]);
    expect(notices.filter((n) => n.startsWith("steward:"))).toEqual(["steward: case.steward.ended"]);
  });
  it("tells a member once that their cases have a Steward now, and of several changes when another case changed hands, in either order", async () => {
    const first = [await openCaseRow({ member: w.member }), await openCaseRow({ member: w.member })];
    const mixed = [await openCaseRow({ member: w.member2 }), await openCaseRow({ member: w.member2, steward: w.steward })];
    const macroId = await createAssignMacro([{ kind: "assign", stewardId: w.steward2.id, coordinatorId: LEAVE }]);
    for (const ids of [[...first, ...mixed], [...mixed, ...first].reverse()]) {
      await c.query("savepoint one_order");
      const key = randomUUID();
      expect(await call(w.coordinator, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [macroId, ids, key])).toMatchObject({ ok: true, value: { caseCount: 4, actionsApplied: 4 } });
      const told = [...await staffNotices()].sort();
      expect(told).toEqual(["member2: case.member.changes", "member: case.steward_first", "steward2: case.steward.several", "steward: case.steward.ended"]);
      expect(await call(w.coordinator, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [macroId, ids, key])).toMatchObject({ ok: true, value: { actionsApplied: 0, actionsSkipped: 4 } });
      expect([...await staffNotices()].sort()).toEqual(told);
      await c.query("rollback to savepoint one_order");
    }
  });

  it("puts one notice in the place of a first Steward and a note of the same macro, and tells only the Steward who stays", async () => {
    const id = await openCaseRow({ member: w.member });
    const macroId = await createAssignMacro([
      { kind: "assign", stewardId: w.steward2.id, coordinatorId: LEAVE },
      { kind: "assign", stewardId: w.steward3.id, coordinatorId: LEAVE },
      { kind: "add_note", body: "Some fictional words" },
    ]);
    expect(await call(w.coordinator, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [macroId, [id], randomUUID()])).toMatchObject({ ok: true, value: { actionsApplied: 3 } });
    const told = await staffNotices();
    expect(told.filter((row) => row.startsWith("member:"))).toEqual(["member: case.member.changes"]);
    expect(told.filter((row) => row.startsWith("steward2:"))).toEqual([]);
    expect(told.filter((row) => row.startsWith("steward3:"))).toEqual(["steward3: case.steward.assigned"]);
  });

  it("changes who holds the case, its history and its audit rows as the one-case assignment does", async () => {
    const [byMacro, byHand] = [await openCaseRow({ steward: w.steward }), await openCaseRow({ member: w.member2, steward: w.steward })];
    const macroId = await createAssignMacro([{ kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coord2.id }]);
    expect((await call(w.coordinator, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [macroId, [byMacro], randomUUID()])).ok).toBe(true);
    expect((await call(w.coordinator, "select public.assign_member_case($1,$2,$3) as r", [byHand, w.steward2.id, w.coord2.id])).ok).toBe(true);
    const left = async (id) => (await q(`select c.steward_user_id, c.steward_name, c.coordinator_user_id, c.coordinator_name,
      (select jsonb_agg(jsonb_build_array(a.actor_id, a.before_assignment, a.after_assignment)) from public.member_case_assignment_audit a where a.case_id = c.id) as history
      from public.member_cases c where c.id = $1`, [id]))[0];
    expect(await left(byMacro)).toEqual(await left(byHand));
    // Somebody without the role, or a Steward who does not cover the case, is refused as before.
    expect(await call(w.steward, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [macroId, [byMacro], randomUUID()])).toMatchObject({ ok: false });
    const outside = await createAssignMacro([{ kind: "assign", stewardId: w.member.id, coordinatorId: LEAVE }]);
    expect(await call(w.coordinator, "select public.casework_apply_macro($1,$2::uuid[],$3) as r", [outside, [byMacro], randomUUID()])).toMatchObject({ ok: false, code: "23514" });
  });
});
