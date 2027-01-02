// @vitest-environment node
// REQ-UG-ADMIN-CORRECTS-A-PHONE-AN-IMPORT-PUT-THERE-20261224 (#15822):
// an Admin's later import corrects a phone an earlier import of the same local
// put there, as long as the member has not changed the phone or its sharing.
// Fictional people; everything is rolled back.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { stripComments } from "./helpers/migration.js";
import { getMyProfileDetails, setMyProfileDetails } from "../src/lib/memberApi.js";

const FILE = readdirSync("supabase/migrations").find((name) => name.endsWith("_import_corrects_a_phone_an_import_put_there.sql"));
const MIGRATION = readFileSync(`supabase/migrations/${FILE}`, "utf8");

describe("an import corrects a phone an import put there (#15822, static)", () => {
  const sql = stripComments(MIGRATION);

  it("changes one function and locks no table", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("is distinct from '43797a8c94b6b1266bae0e39c9db3d14'");
    expect(sql.match(/CREATE OR REPLACE FUNCTION/gi)).toHaveLength(1);
    // A person joining an organization reads the marker table while holding the
    // case-graph gate: a table or row lock held until the commit stops everybody.
    const around = sql.replace(/CREATE OR REPLACE FUNCTION[\s\S]*?\n\$function\$;/i, "");
    expect(around).not.toMatch(/\b(alter|grant|revoke|create|drop|lock|insert|update|delete|for share)\b/i);
  });

  it("replaces a phone only while the import's own marker names it, for the same local", () => {
    expect(sql).toContain("and marker.organization_id = org");
    expect(sql).toContain("and marker.phone_md5 = pg_catalog.md5(details.phone)");
    expect(sql).toContain("if row_written = 0 and row_one_local then");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("an import corrects a phone an import put there (#15822)", () => {
  let db;
  const org = randomUUID(), otherOrg = randomUUID(), admin = randomUUID(), otherAdmin = randomUUID(), chapterAdmin = randomUUID();
  const names = ["quiet", "shared", "narrowed", "changed", "sameAgain", "sharedByMember", "typed", "resaved", "joined", "wide", "before", "blank", "sameNumber", "sameBlank", "open", "withdrawn"];
  const member = Object.fromEntries(names.map((name) => [name, randomUUID()]));
  const session = Object.fromEntries([admin, otherAdmin, chapterAdmin, ...Object.values(member)].map((id) => [id, randomUUID()]));
  const q = (sql, params) => db.query(sql, params);
  const one = async (sql, params) => (await q(sql, params)).rows[0]?.value ?? null;

  async function as(user, action, aal = "aal2") {
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, session_id: session[user], role: "authenticated", aal })]);
    await q("savepoint caller");
    await q("set local role authenticated");
    try {
      const result = await action();
      await q("reset role");
      await q("release savepoint caller");
      return result;
    } catch (error) {
      await q("rollback to savepoint caller");
      await q("reset role");
      throw error;
    }
  }

  const importAs = (user, rows, aal) => as(user, async () => {
    const { id } = await one("select public.stage_member_operations_import('member','roster.csv',$1,$2,$3) value",
      [{ member_id: "member_id", phone: "phone", phone_sharing: "phone_sharing" }, JSON.stringify(rows), randomUUID()]);
    expect(await one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()])).toMatchObject({ errorCount: 0 });
    return one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()]);
  }, aal);
  const row = (name, phone, sharing = "") => ({ member_id: member[name], phone, phone_sharing: sharing });
  const details = (name) => one("select jsonb_build_object('phone',phone,'sharing',phone_visibility) value from public.member_profile_details where user_id=$1", [member[name]]);
  const marker = (name) => one("select jsonb_build_object('org',organization_id,'phone',phone_md5 = (select md5(d.phone) from public.member_profile_details d where d.user_id = $1)) value from private.member_import_shared_phones where user_id=$1", [member[name]]);
  const saveAs = (name, fields) => as(member[name], () => q("select public.set_my_profile_details_v2($1)", [fields]));

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "import-corrects-phone-proof" });
    await db.connect();
    await q("begin");
    for (const [id, name] of [[org, "Fictional Correcting Local"], [otherOrg, "Fictional Neighbor Local"]]) {
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$2)", [id, name]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9758)", [`correct-${id}`, id]);
    }
    for (const id of [admin, otherAdmin, chapterAdmin, ...Object.values(member)]) {
      const home = id === otherAdmin ? otherOrg : org;
      await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home, id]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, `correct-${home}`]);
      await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, `correct-${home}`]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session[id], id]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    }
    for (const [id, home] of [[admin, org], [otherAdmin, otherOrg]]) {
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [home, id]);
    }
    // An Admin of one chapter only: the import is not theirs, before or now.
    for (const table of ["member_roles", "member_role_chapters"]) {
      await q(`insert into public.${table}(user_id,role,chapter_id) values($1,'admin',$2)`, [chapterAdmin, `correct-${org}`]);
    }
    await saveAs("typed", { phone: "503-555-0300", phoneVisibility: "admins" });
    // The first file, with a wrong number for everybody.
    expect(await importAs(admin, names.filter((name) => name !== "wide").map((name) => row(name, "503-555-0100", ["quiet", "before", "wide"].includes(name) ? "" : "shared"))))
      .toMatchObject({ state: "committed", importedCount: names.length - 1 });
    await importAs(admin, [row("wide", "503-555-0100")]);
  }, runnerTimeout(120_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  // Use the web writer's actual payload against the live RPC. The second
  // tab also clears the phone, so a refusal must leave its marker intact.
  const workFields = ["pronouns", "jobTitle", "worksite", "shift", "classification"];
  it.each(workFields.flatMap((field) => [[field, "edit"], [field, "share"]]))("never shares an unseen change to %s with %s first", async (field, order) => {
    const client = {
      rpc: async (name, args) => {
        const read = name === "get_my_profile_details";
        if (!read) expect(name).toBe("set_my_profile_details_v2");
        const data = await as(member.quiet, () => read
          ? one("select public.get_my_profile_details() value")
          : one("select public.set_my_profile_details_v2($1) value", [args.p_details]));
        return { data, error: null };
      },
    };
    const original = await getMyProfileDetails(client);
    expect(original).toMatchObject({ [field]: null, detailsVisibility: "only_me", phone: "503-555-0100" });
    const edit = { ...original, [field]: "Private" };
    const share = { ...original, detailsVisibility: "admins" };
    const [first, second] = order === "edit" ? [edit, share] : [share, edit];
    await q("savepoint two_tabs");
    try {
      await setMyProfileDetails(client, first, original);
      await expect(setMyProfileDetails(client, { ...second, phone: null }, original)).rejects.toMatchObject({ code: "PT409" });
      expect(await getMyProfileDetails(client)).toEqual(first);
      expect(await marker("quiet")).toEqual({ org, phone: true });
    } finally {
      await q("rollback to savepoint two_tabs");
      await q("release savepoint two_tabs");
    }
  });

  it("keeps an import correction when the open form changes only pronouns", async () => {
    const read = () => as(member.open, () => one("select public.get_my_profile_details() value"));
    const loaded = await read();
    expect(loaded).toMatchObject({ phone: "503-555-0100", phoneVisibility: "admins" });
    await importAs(admin, [row("open", "503-555-0222", "private")]);
    await saveAs("open", { expected: { pronouns: loaded.pronouns, detailsVisibility: loaded.detailsVisibility }, pronouns: "they/them" });
    expect(await read()).toMatchObject({ phone: "503-555-0222", phoneVisibility: "only_me", pronouns: "they/them" });
    expect(await marker("open")).toEqual({ org, phone: true });

    // A stale sharing choice cannot expose a different number, even when
    // both numbers were private. A mixed patch fails as a unit.
    await importAs(admin, [row("open", "503-555-0223", "private")]);
    await expect(saveAs("open", {
      expected: { phone: "503-555-0222", phoneVisibility: "only_me", shift: null, detailsVisibility: "only_me" },
      phoneVisibility: "admins", shift: "Days",
    })).rejects.toMatchObject({ code: "PT409" });
    expect(await read()).toMatchObject({ phone: "503-555-0223", phoneVisibility: "only_me", shift: null });
    expect(await marker("open")).toEqual({ org, phone: true });
  });

  it("keeps a withdrawal and concurrent workplace edits; only a deliberate phone edit retires the marker", async () => {
    const phone = "503-555-0100";
    await importAs(admin, [row("withdrawn", phone, "private")]);
    const patch = (fields) => saveAs("withdrawn", fields);
    await patch({ expected: {} });
    await patch({ expected: { shift: null, classification: null, detailsVisibility: "only_me" }, shift: "Days", classification: "Clerk" });
    await expect(patch({ expected: { shift: null, detailsVisibility: "only_me" }, shift: "Nights" })).rejects.toMatchObject({ code: "PT409" });
    await expect(patch({ expected: { phone, phoneVisibility: "admins" }, phone: null })).rejects.toMatchObject({ code: "PT409" });
    await expect(patch({ expected: { phoneVisibility: "only_me" }, phoneVisibility: "admins" })).rejects.toMatchObject({ code: "22023" });
    expect(await marker("withdrawn")).toEqual({ org, phone: true });
    expect(await details("withdrawn")).toEqual({ phone, sharing: "only_me" });
    await patch({ expected: { phone, phoneVisibility: "only_me" }, phoneVisibility: "admins" });
    expect(await marker("withdrawn")).toBeNull();
    await patch({ expected: { phone, phoneVisibility: "admins" }, phone: null });
    expect(await as(member.withdrawn, () => one("select public.get_my_profile_details() value")))
      .toMatchObject({ phone: null, shift: "Days", classification: "Clerk" });
  });

  it("requires full access and refuses unknown or unguarded fields", async () => {
    const call = (fields, aal) => as(member.quiet, () => q("select public.set_my_profile_details_v2($1)", [fields]), aal);
    await expect(call({ expected: {} }, "aal1")).rejects.toMatchObject({ code: "42501" });
    for (const key of workFields) {
      await expect(call({ expected: { [key]: null }, [key]: "Private" })).rejects.toMatchObject({ code: "22023" });
      const expected = Object.fromEntries(workFields.filter((field) => field !== key).map((field) => [field, null]));
      await expect(call({ expected: { ...expected, detailsVisibility: "only_me" }, detailsVisibility: "admins" }))
        .rejects.toMatchObject({ code: "22023" });
    }
    for (const fields of [{ expected: null }, { expected: {}, worksite: null }, { expected: { userId: null }, userId: admin }]) {
      await expect(call(fields)).rejects.toMatchObject({ code: "22023" });
    }
  });

  it("allows withdrawal even if another tab changed a shared field meanwhile", async () => {
    const original = { pronouns: null, jobTitle: null, worksite: null, shift: null, classification: null, detailsVisibility: "only_me" };
    await saveAs("quiet", { expected: original, detailsVisibility: "admins" });
    await saveAs("quiet", { expected: { detailsVisibility: "admins", worksite: null }, worksite: "New site" });
    const client = {
      rpc: async (_name, { p_details }) => ({
        data: await as(member.quiet, () => one("select public.set_my_profile_details_v2($1) value", [p_details])),
        error: null,
      }),
    };
    await expect(setMyProfileDetails(client, original, { ...original, detailsVisibility: "admins" }))
      .resolves.toMatchObject({ detailsVisibility: "only_me", worksite: "New site", phone: "503-555-0100" });
    expect(await marker("quiet")).toEqual({ org, phone: true });
  });

  it("remembers a private phone it put there too", async () => {
    expect(await details("quiet")).toEqual({ phone: "503-555-0100", sharing: "only_me" });
    expect(await marker("quiet")).toEqual({ org, phone: true });
    expect(await marker("shared")).toEqual({ org, phone: true });
    // The member typed this one before any import, and it was kept.
    expect(await details("typed")).toEqual({ phone: "503-555-0300", sharing: "admins" });
    expect(await marker("typed")).toBeNull();
  });

  it("corrects what an import put there and keeps everything the member decided", async () => {
    await saveAs("changed", { phone: "503-555-0401", phoneVisibility: "admins" });
    await saveAs("sameAgain", { phone: "503-555-0402", phoneVisibility: "admins" });
    await saveAs("sameAgain", { phone: "503-555-0100", phoneVisibility: "admins" });
    await saveAs("sharedByMember", { phone: "503-555-0100", phoneVisibility: "only_me" });
    // The profile form always sends the phone: a pronouns edit is no decision about it.
    await saveAs("resaved", { phone: "503-555-0100", phoneVisibility: "admins", pronouns: "they/them" });

    const reply = await importAs(admin, [
      row("quiet", "503-555-0200"), row("shared", "503-555-0200", "shared"), row("narrowed", "503-555-0200", "private"),
      row("changed", "503-555-0200", "shared"), row("sameAgain", "503-555-0200", "shared"), row("sharedByMember", "503-555-0200", "shared"),
      row("typed", "503-555-0200", "shared"), row("resaved", "503-555-0200", "shared"), row("wide", "503-555-0200", "shared"),
      row("blank", "503-555-0200"), row("blank", "503-555-0200", "private"), row("sameNumber", "503-555-0100", "private"), row("sameBlank", "503-555-0100"),
    ]);
    expect(await details("quiet")).toEqual({ phone: "503-555-0200", sharing: "only_me" });
    expect(await details("shared")).toEqual({ phone: "503-555-0200", sharing: "admins" });
    expect(await details("resaved")).toEqual({ phone: "503-555-0200", sharing: "admins" });
    // A correction never widens the sharing, and a row that says private narrows it. So does a blank
    // cell, as the page and the preview say, and so does a file that repeats the number.
    for (const [name, phone] of [["blank", "503-555-0200"], ["sameNumber", "503-555-0100"], ["sameBlank", "503-555-0100"]]) {
      expect([name, await details(name)]).toEqual([name, { phone, sharing: "only_me" }]);
      expect([name, await marker(name)]).toEqual([name, { org, phone: true }]);
    }
    expect(await details("wide")).toEqual({ phone: "503-555-0200", sharing: "only_me" });
    expect(await details("narrowed")).toEqual({ phone: "503-555-0200", sharing: "only_me" });
    expect(await marker("narrowed")).toEqual({ org, phone: true });
    // The member's own number, a number they came back to, and their own sharing all stay.
    expect(await details("changed")).toEqual({ phone: "503-555-0401", sharing: "admins" });
    expect(await details("sameAgain")).toEqual({ phone: "503-555-0100", sharing: "admins" });
    expect(await details("sharedByMember")).toEqual({ phone: "503-555-0100", sharing: "only_me" });
    expect(await details("typed")).toEqual({ phone: "503-555-0300", sharing: "admins" });
    // The answer is the same whether a phone was corrected or kept.
    expect(reply).toEqual({ id: expect.any(String), state: "committed", importedCount: 13 });
    const audits = (await q("select metadata from public.organization_audit_events where organization_id=$1 and event_type='member_operations_import_committed'", [org])).rows;
    expect(Object.keys(audits.at(-1).metadata).sort()).toEqual(["batchId", "count", "kind", "organizationId"]);
  }, runnerTimeout(60_000));

  it("corrects again, still withdraws the sharing on a second local, and then leaves the phone to the member", async () => {
    await importAs(admin, [row("shared", "503-555-0210", "shared")]);
    expect(await details("shared")).toEqual({ phone: "503-555-0210", sharing: "admins" });
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active'),($1,$3,'active')", [otherOrg, member.shared, member.joined]);
    expect(await details("shared")).toEqual({ phone: "503-555-0210", sharing: "only_me" });
    await importAs(admin, [row("shared", "503-555-0220", "shared"), row("joined", "503-555-0220")]);
    expect(await details("shared")).toEqual({ phone: "503-555-0210", sharing: "only_me" });
    expect(await details("joined")).toEqual({ phone: "503-555-0100", sharing: "only_me" });
    // The other local's Admin changes nothing either.
    await importAs(otherAdmin, [row("joined", "503-555-0230", "shared")]);
    expect(await details("joined")).toEqual({ phone: "503-555-0100", sharing: "only_me" });
  }, runnerTimeout(60_000));

  it("stays refused for everybody else and without the second step", async () => {
    for (const [who, aal] of [[chapterAdmin, "aal2"], [member.quiet, "aal2"], [admin, "aal1"]]) {
      await expect(importAs(who, [row("quiet", "503-555-0900")], aal)).rejects.toMatchObject({ code: "42501" });
    }
    // An Admin of another local cannot name the member at all.
    await expect(importAs(otherAdmin, [row("quiet", "503-555-0900")])).rejects.toThrow();
    expect(await details("quiet")).toEqual({ phone: "503-555-0200", sharing: "only_me" });
    await expect(as(admin, () => q("select * from private.member_import_shared_phones"))).rejects.toMatchObject({ code: "42501" });
  }, runnerTimeout(60_000));

  it("leaves a private phone without a marker, as one imported before this change, to the member", async () => {
    await q("delete from private.member_import_shared_phones where user_id=$1", [member.before]);
    await importAs(admin, [row("before", "503-555-0240")]);
    expect(await details("before")).toEqual({ phone: "503-555-0100", sharing: "only_me" });
    expect(await marker("before")).toBeNull();
  }, runnerTimeout(60_000));

  it("undoes to the earlier import and forgets the private phones only", async () => {
    const digest = () => one("select md5(prosrc) value from pg_proc where oid = 'public.commit_member_operations_import(uuid,uuid)'::regprocedure");
    const inside = (folder) => readFileSync(`supabase/${folder}/${FILE}`, "utf8").replace(/^begin;$/m, "").replace(/^commit;$/m, "");
    const installed = await digest();
    expect(await marker("resaved")).not.toBeNull();
    await q("savepoint undo");
    await q(inside("rollback"));
    expect(await digest()).not.toBe(installed);
    expect(await marker("quiet")).toBeNull();
    expect(await marker("resaved")).toEqual({ org, phone: true });
    await q(inside("migrations"));
    expect(await digest()).toBe(installed);
    await q("rollback to savepoint undo");
  }, runnerTimeout(60_000));
});
