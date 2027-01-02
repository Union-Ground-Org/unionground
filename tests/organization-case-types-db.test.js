// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const createCase = "select public.create_member_case('Evaluation meeting', null, $1, '') as result";
const openCase = `select public.open_member_case($1, 'Evaluation meeting', $2, '',
  null, 'Case details', null, null, null, false) as result`;
const invalidType = { code: "22023", message: "invalid case type" };

describe.skipIf(!process.env.SUPABASE_DB_URL)("organization case types on disposable PostgreSQL", () => {
  let db;
  let first;
  let second;
  const query = async (sql, values) => (await db.query(sql, values)).rows;

  async function person(org, staff = false) {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [session, id]);
    await query("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org.id, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [id, org.chapter]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, org.chapter]);
    if (staff) {
      await query("insert into public.organization_role_grants(organization_id, user_id, role) values ($1, $2, 'coordinator')", [org.id, id]);
      await query("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'coordinator', $2)", [id, org.chapter]);
    }
    return { id, session };
  }

  async function organization() {
    const id = randomUUID();
    const chapter = `types-proof-${id}`;
    await query("insert into public.organizations(id, slug, name) values ($1, $2, $2)", [id, chapter]);
    await query("insert into public.chapters(id, slug, name, organization_id, order_index) values ($1, $1, $1, $2, 9496)", [chapter, id]);
    const org = { id, chapter };
    return { ...org, member: await person(org), staff: await person(org, true) };
  }

  // Each rejected call rolls back to a savepoint without aborting the fixture.
  async function asRole(role, actor, sql, values, aal = "aal2") {
    await query("savepoint client_call");
    try {
      await query("select set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ role, sub: actor?.id, session_id: actor?.session, aal })]);
      if (role === "authenticated") await query("set local role authenticated");
      else if (role === "anon") await query("set local role anon");
      else if (role === "service_role") await query("set local role service_role");
      const result = await query(sql, values);
      await query("reset role");
      await query("release savepoint client_call");
      return result;
    } catch (error) {
      await query("rollback to savepoint client_call");
      await query("release savepoint client_call");
      throw error;
    }
  }

  const asMember = (actor, sql, values) => asRole("authenticated", actor, sql, values);
  async function addEvaluation(org, active) {
    await query(`insert into public.organization_case_types(organization_id, type_key, label_en, label_es, active)
      values ($1, 'Evaluation', 'Evaluation', 'Evaluación', $2)`, [org.id, active]);
  }
  async function storedCase(result, org, type, description = null) {
    expect(await query("select organization_id, case_type, description from public.member_cases where id = $1", [result.caseId]))
      .toEqual([{ organization_id: org.id, case_type: type, description }]);
  }

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: "organization-case-types-proof",
    });
    await db.connect();
    await query("begin");
    first = await organization();
    second = await organization();
  }, 30_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  it("seeds the six compatible case keys and their existing labels for every new organization", async () => {
    for (const org of [first, second]) {
      const observed = await asMember(org.member, `select type_key, label_en, label_es, active
        from public.organization_case_types where organization_id = $1 order by type_key`, [org.id]);
      expect(observed).toEqual([
        ["Discipline", "Disciplina"], ["Other", "Otro"], ["Pay", "Salario"],
        ["Safety", "Seguridad"], ["Scheduling", "Horarios"], ["Telework", "Teletrabajo"],
      ].map(([type_key, label_es]) => ({ type_key, label_en: type_key, label_es, active: true })));
    }
  });

  it("accepts a configured Evaluation for member creation and intake and refuses it in the other organization", async () => {
    await query("savepoint evaluation_type");
    try {
      await addEvaluation(first, true);
      const [{ result: created }] = await asMember(first.member, createCase, ["Evaluation"]);
      await storedCase(created, first, "Evaluation");
      const [{ result: opened }] = await asMember(first.member, openCase, [null, "Evaluation"]);
      await storedCase(opened, first, "Evaluation", "Case details");
      await expect(asMember(second.member, createCase, ["Evaluation"])).rejects.toMatchObject(invalidType);
      await expect(asMember(second.member, openCase, [null, "Evaluation"])).rejects.toMatchObject(invalidType);
      await expect(asMember(first.member, createCase, ["Evaluación"])).rejects.toMatchObject(invalidType);
      await expect(asMember(first.member, createCase, [null])).rejects.toMatchObject(invalidType);
      const [{ result: legacy }] = await asMember(second.member, createCase, ["Pay"]);
      await storedCase(legacy, second, "Pay");
    } finally {
      await query("rollback to savepoint evaluation_type");
      await query("release savepoint evaluation_type");
    }
  });

  it("uses the case owner's configuration for staff intake and refuses an inactive type", async () => {
    await query("savepoint staff_type");
    try {
      await addEvaluation(first, true);
      const [{ result }] = await asMember(first.staff, openCase, [first.member.id, "Evaluation"]);
      await storedCase(result, first, "Evaluation", "Case details");
      await expect(asMember(second.staff, openCase, [second.member.id, "Evaluation"])).rejects.toMatchObject(invalidType);
      await expect(asMember(second.staff, openCase, [first.member.id, "Evaluation"])).rejects.toMatchObject({ code: "42501" });
      await query("update public.organization_case_types set active = false where organization_id = $1 and type_key = 'Evaluation'", [first.id]);
      await expect(asMember(first.staff, openCase, [first.member.id, "Evaluation"])).rejects.toMatchObject(invalidType);
      await expect(asMember(first.member, createCase, ["Evaluation"])).rejects.toMatchObject(invalidType);
      await storedCase(result, first, "Evaluation", "Case details");
    } finally {
      await query("rollback to savepoint staff_type");
      await query("release savepoint staff_type");
    }
  });

  it("applies the configured Evaluation procedure, deadline, and checklist to a new case", async () => {
    await query("savepoint evaluation_procedure");
    try {
      await addEvaluation(first, true);
      const steps = [
        { key: "evaluation_review", label: "Review the evaluation", deadline_rule: { kind: "calendar_days", count: 3, from: "step_entry" } },
        { key: "finish", label: "Finish", terminal: true, deadline_rule: { kind: "none", count: 0, from: "step_entry" } },
      ];
      const [{ result: procedure }] = await asMember(first.staff,
        "select public.casework_save_procedure(null, $1, 'Evaluation', 'Evaluation procedure', $2, null) as result",
        [first.chapter, JSON.stringify(steps)]);
      await asMember(first.staff,
        "select public.casework_create_checklist_template($1, 'Evaluation', 'evaluation_review', 'Evaluation evidence', $2)",
        [first.chapter, JSON.stringify([{ label: "Read the evaluation", required: true }])]);

      const [{ result: opened }] = await asMember(first.staff, openCase, [first.member.id, "Evaluation"]);
      const id = opened.caseId;
      await storedCase(opened, first, "Evaluation", "Case details");
      const [{ result: resolved }] = await asMember(first.staff,
        "select public.casework_get_case_procedure($1) as result", [id]);
      expect(resolved.id).toBe(procedure.id);
      expect(resolved.steps.map((step) => step.key)).toEqual(["evaluation_review", "finish"]);

      await asMember(first.staff,
        "select public.casework_advance_step($1, 'Intake', 'evaluation_review', 'Review started', $2)",
        [id, randomUUID()]);
      expect(await query("select step from public.member_cases where id = $1", [id]))
        .toEqual([{ step: "evaluation_review" }]);
      expect(await query(`select label, kind, (due_at at time zone time_zone)::date = (now() at time zone time_zone)::date + 3 as due_on_day
        from public.casework_deadlines where case_id = $1`, [id]))
        .toEqual([{ label: "Review the evaluation", kind: "procedure", due_on_day: true }]);
      expect(await query("select id from public.casework_checklists where case_id = $1", [id])).toHaveLength(1);
    } finally {
      await query("rollback to savepoint evaluation_procedure");
      await query("release savepoint evaluation_procedure");
    }
  });

  it("exposes only the current organization's labels to authenticated members and gives clients no write access", async () => {
    await addEvaluation(first, false);
    const list = "select organization_id, type_key, active from public.organization_case_types";
    const firstRows = await asMember(first.member, list);
    expect(firstRows).toHaveLength(7);
    expect(new Set(firstRows.map((row) => row.organization_id))).toEqual(new Set([first.id]));
    expect(firstRows).toContainEqual({ organization_id: first.id, type_key: "Evaluation", active: false });
    expect(await asMember(second.member, `${list} where organization_id = $1`, [first.id])).toEqual([]);
    expect(await asRole("authenticated", first.staff, list, [], "aal1")).toEqual([]);
    await expect(asRole("anon", null, list)).rejects.toMatchObject({ code: "42501" });
    // service_role bypasses RLS and sees the 8 seeded starter rows (including
    // the 2 held shut-off/legal-threat types) plus Evaluation; authenticated
    // members see only the 7 visible rows while the switch is held.
    expect(await asRole("service_role", null, `${list} where organization_id = $1`, [first.id])).toHaveLength(9);
    for (const sql of [
      "insert into public.organization_case_types(organization_id, type_key, label_en, label_es) values ($1, 'Custom', 'Custom', 'Personalizado')",
      "update public.organization_case_types set active = false where organization_id = $1",
      "delete from public.organization_case_types where organization_id = $1",
    ]) {
      await expect(asMember(first.staff, sql, [first.id])).rejects.toMatchObject({ code: "42501" });
      await expect(asRole("service_role", null, sql, [first.id])).rejects.toMatchObject({ code: "42501" });
    }
  });
});
