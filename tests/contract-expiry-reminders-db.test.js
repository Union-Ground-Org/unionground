// @vitest-environment node
//
// BUG-UNIONGROUND-LOCAL-PROFILE-IS-READ-BY-NOTHING-AND-EVERY-UNION-SHARES-ONE-FOOTER-ADDRESS-20261122
// (#9507): the contract end date on a Local profile reminds
// that organization's administrators 180 and 60 days before, on the
// organization's own clock, once per end date. On a disposable database,
// inside one rolled-back transaction, with fictional organizations.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const KEYS = ["contract.expiry.180", "contract.expiry.60"];

live("contract-end reminders for organization administrators, on a disposable database", () => {
  let db;
  const ORG = { soon: randomUUID(), mid: randomUUID(), far: randomUUID(), past: randomUUID(), blank: randomUUID() };
  const USER = {
    owner: randomUUID(), soonAdmin: randomUUID(), soonAdminEs: randomUUID(), soonMember: randomUUID(),
    soonFormer: randomUUID(), midAdmin: randomUUID(), farAdmin: randomUUID(), pastAdmin: randomUUID(), blankAdmin: randomUUID(),
  };
  const q = (sql, values = []) => db.query(sql, values);
  const today = async (organization) =>
    (await q("select private.local_day(private.record_time_zone($1, null, null), now())::text as day", [organization])).rows[0].day;
  const setEnd = (organization, days) =>
    q(`update private.organization_local_profiles
          set contract_ends_on = private.local_day(private.record_time_zone($1, null, null), now()) + $2::integer
        where organization_id = $1`, [organization, days]);
  const queue = async () => {
    await q("set local role service_role");
    const result = (await q("select public.queue_contract_expiry_reminders() as r")).rows[0].r;
    await q("reset role");
    return result;
  };
  const notices = async () => (await q(`select user_id, organization_id, copy_key, kind, title, body
      from public.member_notifications where copy_key = any($1) and organization_id = any($2) order by user_id, copy_key`,
  [KEYS, Object.values(ORG)])).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false,
      application_name: "contract-expiry-reminders-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    for (const id of Object.values(USER)) {
      await q("insert into auth.users(id,email,created_at) values ($1,$2,now())", [id, `${id}@contract.invalid`]);
    }
    for (const [name, organization] of Object.entries(ORG)) {
      await q("insert into public.organizations(id,slug,name,created_by,is_fictional) values ($1,$2,$3,$4,true)",
        [organization, `contract-${name}-${organization.slice(0, 8)}`, `Contract proof ${name} ${organization.slice(0, 8)}`, USER.owner]);
      await q("insert into private.organization_local_profiles(organization_id, employer) values ($1, 'Fictional Transit Authority')", [organization]);
    }
    const admins = [["soon", USER.soonAdmin], ["soon", USER.soonAdminEs], ["soon", USER.soonFormer], ["mid", USER.midAdmin],
      ["far", USER.farAdmin], ["past", USER.pastAdmin], ["blank", USER.blankAdmin]];
    for (const [name, user] of admins) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [ORG[name], user]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$3)", [ORG[name], user, USER.owner]);
    }
    // A former administrator: the grant may outlive the membership, which is
    // what the reminder must check.
    await q("update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2",
      [ORG.soon, USER.soonFormer]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [ORG.soon, USER.soonMember]);
    await q("update public.member_profiles set language = 'es' where id = $1", [USER.soonAdminEs]);
    await setEnd(ORG.soon, 30);
    await setEnd(ORG.mid, 120);
    await setEnd(ORG.far, 400);
    await setEnd(ORG.past, -5);
  }, 120_000);

  afterAll(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("refuses every caller but the service role", async () => {
    for (const role of ["anon", "authenticated"]) {
      await q("savepoint refused");
      await q(`set local role ${role}`);
      await expect(q("select public.queue_contract_expiry_reminders()")).rejects.toMatchObject({ code: "42501" });
      await q("rollback to savepoint refused");
    }
  });

  it("reminds only each organization's active administrators, in their language, inside the window", async () => {
    expect(await queue()).toMatchObject({ queued: 3 });
    const rows = await notices();
    expect(rows.map((row) => [row.user_id, row.organization_id, row.copy_key, row.kind]).sort()).toEqual([
      [USER.midAdmin, ORG.mid, "contract.expiry.180", "general"],
      [USER.soonAdmin, ORG.soon, "contract.expiry.60", "general"],
      [USER.soonAdminEs, ORG.soon, "contract.expiry.60", "general"],
    ].sort());
    const endsOn = (await q("select contract_ends_on::text as d from private.organization_local_profiles where organization_id = $1", [ORG.soon])).rows[0].d;
    const ends = new Date(`${endsOn}T00:00:00Z`);
    const english = rows.find((row) => row.user_id === USER.soonAdmin);
    const spanish = rows.find((row) => row.user_id === USER.soonAdminEs);
    const month = ends.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
    expect(english.title).toBe("Contract ends within two months");
    expect(english.body).toBe(`Your contract ends on ${month} ${ends.getUTCDate()}, ${ends.getUTCFullYear()}. Open the Campaign profile to check the dates and plan for bargaining.`);
    expect(spanish.title).toBe("El contrato vence en menos de dos meses");
    expect(spanish.body).toMatch(new RegExp(`^Tu contrato vence el ${ends.getUTCDate()} de [a-z]+ de ${ends.getUTCFullYear()}\\. Abre el Perfil de la campaña`));
    expect(rows.find((row) => row.user_id === USER.midAdmin).title).toBe("Contract ends within six months");
    // Email and push follow the administrator's deadline preference.
    expect((await q("select private.general_notice_outbound_topic($1) as t", ["contract.expiry.60"])).rows[0].t).toBe("deadlines");
    expect((await q("select private.general_notice_outbound_topic($1) as t", ["contract.expiry.180"])).rows[0].t).toBe("deadlines");
  });

  it("sends each reminder once per end date, even after the notice is gone", async () => {
    expect(await queue()).toMatchObject({ queued: 0 });
    await q("delete from public.member_notifications where copy_key = any($1) and organization_id = $2", [KEYS, ORG.soon]);
    expect(await queue()).toMatchObject({ queued: 0 });
    expect((await notices()).filter((row) => row.organization_id === ORG.soon)).toEqual([]);
  });

  it("sends the two-month reminder when the six-month one was sent, and both again for a new end date", async () => {
    await setEnd(ORG.mid, 45);
    expect(await queue()).toMatchObject({ queued: 1 });
    expect((await notices()).filter((row) => row.organization_id === ORG.mid).map((row) => row.copy_key))
      .toEqual(["contract.expiry.180", "contract.expiry.60"]);
    // A renewed contract ends later: the six-month reminder is owed again.
    await setEnd(ORG.mid, 170);
    expect(await queue()).toMatchObject({ queued: 1 });
    expect((await notices()).filter((row) => row.organization_id === ORG.mid && row.copy_key === "contract.expiry.180")).toHaveLength(2);
  });

  it("counts the days on the organization's own calendar day", async () => {
    const day = await today(ORG.far);
    await q("update private.organization_local_profiles set contract_ends_on = $2::date + 181 where organization_id = $1", [ORG.far, day]);
    expect(await queue()).toMatchObject({ queued: 0 });
    await q("update private.organization_local_profiles set contract_ends_on = $2::date + 180 where organization_id = $1", [ORG.far, day]);
    expect(await queue()).toMatchObject({ queued: 1 });
    expect((await notices()).filter((row) => row.organization_id === ORG.far).map((row) => row.copy_key)).toEqual(["contract.expiry.180"]);
  });

  it("sends nothing for a contract that has ended or has no end date", async () => {
    expect((await notices()).filter((row) => [ORG.past, ORG.blank].includes(row.organization_id))).toEqual([]);
  });

  // The profile save accepts 'infinity'. An endless contract owes nothing and
  // must not stop the other organizations' reminders.
  it("skips an infinite end date and still reminds the other organizations", async () => {
    await q("update private.organization_local_profiles set contract_ends_on = 'infinity' where organization_id = $1", [ORG.blank]);
    await q("update private.organization_local_profiles set contract_ends_on = '-infinity' where organization_id = $1", [ORG.past]);
    await setEnd(ORG.soon, 50);
    expect(await queue()).toMatchObject({ queued: 2 });
    expect((await notices()).filter((row) => [ORG.past, ORG.blank].includes(row.organization_id))).toEqual([]);
  });
});
