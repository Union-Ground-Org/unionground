// @vitest-environment node
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const IDS = {
  committee: "50905300-0000-4000-8000-000000000005",
  orgA: "50905300-0000-4000-8000-000000000001",
  orgB: "50905300-0000-4000-8000-000000000002",
  staffA: "50905300-0000-4000-8000-000000000101",
  memberA: "50905300-0000-4000-8000-000000000102",
  staffB: "50905300-0000-4000-8000-000000000201",
  memberB: "50905300-0000-4000-8000-000000000202",
  sessionA: "50905300-0000-4000-8000-000000000301",
  sessionB: "50905300-0000-4000-8000-000000000302",
  memberSessionA: "50905300-0000-4000-8000-000000000303",
  memberSessionB: "50905300-0000-4000-8000-000000000304",
};

describe.skipIf(!process.env.SUPABASE_DB_URL)("Coordination member picker", () => {
  let client;

  async function callAs(userId, sql, values = [], aal = "aal2") {
    await client.query("savepoint coordination_probe");
    try {
      const sessionId = {
        [IDS.staffA]: IDS.sessionA,
        [IDS.memberA]: IDS.memberSessionA,
        [IDS.staffB]: IDS.sessionB,
        [IDS.memberB]: IDS.memberSessionB,
      }[userId];
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated", session_id: sessionId, aal })]);
      await client.query("set local role authenticated");
      const result = await client.query(sql, values);
      await client.query("reset role");
      await client.query("release savepoint coordination_probe");
      return { code: "", rows: result.rows };
    } catch (error) {
      await client.query("rollback to savepoint coordination_probe");
      await client.query("release savepoint coordination_probe");
      return { code: error.code || "?", message: error.message || "", rows: [] };
    }
  }

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false, application_name: "coordination-member-picker-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query(
      `insert into auth.users (id, email) values
       ($1, 'coord-staff-a@example.test'), ($2, 'coord-member-a@example.test'),
       ($3, 'coord-staff-b@example.test'), ($4, 'coord-member-b@example.test')`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB],
    );
    await client.query(
      `insert into public.organizations (id, slug, name, created_by) values
       ($1, 'coord-org-a', 'Coordination Org A', $3),
       ($2, 'coord-org-b', 'Coordination Org B', $4)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.staffB],
    );
    await client.query(
      `insert into public.chapters (id, slug, name, region, organization_id, order_index)
       values ('coord-picker-a','coord-picker-a','Picker North','proof',$1,9993),
              ('coord-picker-b','coord-picker-b','Picker South','proof',$2,9994)`,
      [IDS.orgA, IDS.orgB],
    );
    await client.query(
      `update public.member_profiles set chapter_id = fixture.chapter_id
       from (values ($1::uuid, 'coord-picker-a'::text), ($2::uuid, 'coord-picker-a'::text),
                    ($3::uuid, 'coord-picker-b'::text), ($4::uuid, 'coord-picker-b'::text)) fixture(id, chapter_id)
       where member_profiles.id = fixture.id`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB],
    );
    await client.query(
      `insert into public.member_chapter_memberships (user_id, chapter_id, status, pinned, last_selected_at)
       values ($1, 'coord-picker-a', 'active', true, now()), ($2, 'coord-picker-a', 'active', true, now()),
              ($3, 'coord-picker-b', 'active', true, now()), ($4, 'coord-picker-b', 'active', true, now())
       on conflict (user_id, chapter_id) do update set status = 'active', revoked_at = null, last_selected_at = now()`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB],
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id)
       values ($1,$3),($1,$4),($2,$5),($2,$6)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB],
    );
    await client.query(
      `insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
       values ($1,$3,'admin',$3),($1,$3,'coordinator',$3),
              ($2,$4,'admin',$4),($2,$4,'coordinator',$4)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.staffB],
    );
    await client.query(
      `insert into auth.sessions (id, user_id, aal, created_at, updated_at)
       values ($1, $2, 'aal2', now(), now()), ($3, $4, 'aal2', now(), now()),
              ($5, $6, 'aal2', now(), now()), ($7, $8, 'aal2', now(), now())`,
      [IDS.sessionA, IDS.staffA, IDS.sessionB, IDS.staffB, IDS.memberSessionA, IDS.memberA, IDS.memberSessionB, IDS.memberB],
    );
    await client.query(
      `insert into auth.mfa_factors
       (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
       values (gen_random_uuid(), $1, 'coord-a-totp', 'totp', 'verified', now(), now()),
              (gen_random_uuid(), $2, 'coord-b-totp', 'totp', 'verified', now(), now())`,
      [IDS.staffA, IDS.staffB],
    );
    await client.query(
      `insert into public.organization_coordination_records
       (id, organization_id, chapter_id, kind, title, status, visibility, created_by, idempotency_key)
       values ($1, $2, 'coord-picker-a', 'committee', 'Picker proof committee', 'active', 'staff', $3, gen_random_uuid())`,
      [IDS.committee, IDS.orgA, IDS.staffA],
    );
  });

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback");
    await client.end();
  });

  it("lets only the assignment staff find active organization members by name", async () => {
    const search = "select public.search_organization_coordination_members($1,$2) result";
    await client.query("savepoint coordination_picker_fixtures");
    try {
      const chapterName = (await client.query("select name from public.chapters where id = 'coord-picker-a'")).rows[0].name;
      await client.query("update public.member_profiles set full_name = 'Elena García' where id in ($1,$2)", [IDS.memberA, IDS.memberB]);
      const fixtures = (await client.query(
        `insert into auth.users (id, email)
         select gen_random_uuid(), 'coord-picker-' || n || '@example.test'
         from generate_series(1, 23) n returning id`,
      )).rows.map(({ id }) => id);
      const [chapterless, inactive] = fixtures;
      await client.query(
        `insert into public.organization_memberships (organization_id, user_id)
         select $1, id from unnest($2::uuid[]) id`, [IDS.orgA, fixtures],
      );
      await client.query(
        "update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2",
        [IDS.orgA, inactive],
      );
      await client.query(
        `update public.member_profiles set full_name = case when id in ($1,$2) then 'Elena García'
           else 'Picker %_ ' || id end where id = any($3)`,
        [chapterless, inactive, fixtures],
      );
      const expected = [
        { userId: IDS.memberA, name: "Elena García", chapterName },
        { userId: chapterless, name: "Elena García", chapterName: null },
      ].sort((a, b) => a.userId.localeCompare(b.userId));

      expect((await callAs(IDS.memberA, search, [IDS.orgA, "García"])).code).toBe("42501");
      expect((await callAs(IDS.staffA, search, [IDS.orgA, "García"], "aal1")).code).toBe("42501");
      for (const role of ["steward", "coordinator", "advisor", "admin", "vp"]) {
        await client.query("delete from public.organization_role_grants where organization_id = $1 and user_id = $2", [IDS.orgA, IDS.staffA]);
        await client.query(
          "insert into public.organization_role_grants (organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)",
          [IDS.orgA, IDS.staffA, role],
        );
        const response = await callAs(IDS.staffA, search, [IDS.orgA, "  GARCÍA  "]);
        expect(response, role).toMatchObject({ code: "", rows: [{ result: { items: expected, hasMore: false } }] });
        expect(response.rows[0].result.items).toEqual(expected);
        if (role === "advisor") {
          const assign = await callAs(IDS.staffA, "select public.assign_organization_coordination_participant($1,$2,'committee_member') result", [IDS.committee, chapterless]);
          expect(assign, assign.message).toMatchObject({ code: "", rows: [{ result: { saved: true, userId: chapterless } }] });
          const outreach = await callAs(IDS.staffA, "select public.record_organization_coordination_outreach($1,$2,'attempted')", [IDS.committee, chapterless]);
          expect(outreach).toMatchObject({ code: "42501", message: "organization outreach role required" });
        }
      }
      for (const organization of [IDS.orgB, null]) {
        expect((await callAs(IDS.staffA, search, [organization, "García"])).code).toBe("42501");
      }
      for (const term of [null, "a", "a".repeat(101)]) {
        expect((await callAs(IDS.staffA, search, [IDS.orgA, term])).code).toBe("22023");
      }
      const literal = await callAs(IDS.staffA, search, [IDS.orgA, "%_"]);
      expect(literal, literal.message).toMatchObject({ code: "", rows: [{ result: { hasMore: true } }] });
      expect(literal.rows[0].result.items).toHaveLength(20);
      expect(literal.rows[0].result.items.every(({ name }) => name.startsWith("Picker %_ "))).toBe(true);
    } finally {
      await client.query("rollback to savepoint coordination_picker_fixtures");
      await client.query("release savepoint coordination_picker_fixtures");
    }
  });

  it("grants the coordination member lookup only to authenticated callers", async () => {
    const { rows } = await client.query(
      `select signature,
        has_function_privilege('authenticated', signature, 'execute') as authenticated,
        has_function_privilege('anon', signature, 'execute') as anon,
        has_function_privilege('service_role', signature, 'execute') as service_role
       from unnest(array['public.search_organization_coordination_members(uuid,text)',
                         'private.search_organization_coordination_members(uuid,text)']) signature`,
    );
    expect(rows).toHaveLength(2);
    for (const permissions of rows) {
      expect(permissions).toMatchObject({ authenticated: true, anon: false, service_role: false });
    }
    expect((await callAs(IDS.memberA, "select private.search_organization_coordination_members($1,$2)", [IDS.orgA, "García"])).code).toBe("42501");
  });
});
