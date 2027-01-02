// @vitest-environment node
//
// REQ-UNIONGROUND-COMPASS-ORGANIZATION-CAP-HAS-NO-REGIONAL-REP-SETTING-20261220 (#15094):
// the organization's Compass cap reads limits.ai_assistant.hourly_regional_rep
// for a person whose only staff role in the organization is Regional rep, an
// organization can set it apart from Members, and nobody's cap changes on the
// day the migration is applied.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { settingsStrings } from "../src/lib/i18n/locales/en/settings.js";
import { settingsStrings as spanishSettings } from "../src/lib/i18n/locales/es/settings.js";
import { stripComments } from "./helpers/migration.js";

const MIGRATION = "supabase/migrations/20261218274000_compass_organization_cap_regional_rep_setting.sql";
const migration = readFileSync(new URL(`../${MIGRATION}`, import.meta.url), "utf8");
const code = stripComments(migration);
const KEY = "limits.ai_assistant.hourly_regional_rep";
// The block the migration runs to give each organization's stored member cap
// to its Regional reps; the live proof runs the same text.
const seed = migration.slice(migration.indexOf("-- seed:begin"), migration.indexOf("-- seed:end"));

describe("Regional rep organization cap migration (static)", () => {
  it("is one guarded transaction that adds the setting, copies stored member caps and redefines only the cap", () => {
    expect(migration).toMatch(/\nbegin;\n/);
    expect(migration.trimEnd()).toMatch(/\ncommit;$/);
    expect(code).toContain("'53acfb7c81b4b92550e1f149ce7239c1'");
    expect(code.match(/CREATE OR REPLACE FUNCTION [\w.]+/g)).toEqual(["CREATE OR REPLACE FUNCTION private.compass_organization_cap"]);
    expect(code.match(/\binsert into (public|private)\.\w+/gi)).toEqual([
      "insert into public.platform_setting_definitions", "insert into public.organization_setting_values"]);
    // The copy runs only when a stored member cap exists (the gated table's lock).
    expect(seed).toContain("if exists (select 1 from public.organization_setting_values v where v.setting_key = 'limits.ai_assistant.hourly_member') then");
    expect(seed).toContain("on conflict (organization_id, setting_key) do nothing;");
    expect(code).toContain("or (r.role = 'regional_rep' and not exists (");
    expect(code).not.toMatch(/\b(drop|grant|revoke|delete from|update public)\b/i);
  });

  it("stores a label and a description, and the website names the setting in both languages", () => {
    // The stored words are the ones of the database; the website shows its own.
    expect(code).toContain("'Compass requests per hour: Regional reps'");
    expect(settingsStrings[`settings.def.${KEY}.label`]).toBe("Guide requests per hour: Regional reps");
    expect(settingsStrings[`settings.def.${KEY}.description`]).toMatch(/Regional rep/);
    // The insert ... select is outside tests/feature-switches.test.js's tuple walk.
    expect(spanishSettings[`settings.def.${KEY}.label`]).toBe("Solicitudes a la Guía por hora: Representantes regionales");
    expect(spanishSettings[`settings.def.${KEY}.description`]).toMatch(/Representante regional/);
  });
  it("writes the seeded rows as the migration, not as an admin", () => {
    expect(seed).toContain("v.value, null, pg_catalog.now()");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Regional rep organization cap on a disposable database", () => {
  let c;
  let org;
  const people = {};
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "compass-regional-rep-cap-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  beforeEach(async () => {
    await c.query("begin");
    org = { id: randomUUID(), chapter: `regional-cap-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98312)", [org.chapter, org.id]);
    // A member, a Regional rep, and a Regional rep who is also a Steward.
    for (const [label, roles] of [["member", []], ["rep", ["regional_rep"]], ["repSteward", ["regional_rep", "steward"]]]) {
      const id = randomUUID();
      people[label] = id;
      await c.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
      await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, id]);
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, org.chapter]);
      for (const role of roles) {
        await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, id, role]);
      }
    }
  });
  afterEach(async () => { await c.query("rollback"); });

  const cap = async (label) => (await c.query("select private.compass_organization_cap($1,$2) v", [people[label], org.id])).rows[0].v;
  // The cap as it was before this migration (20261002135600): staff roles
  // other than the Regional rep, else the member cap.
  const formerCap = async (label) => (await c.query(`select coalesce((
      select min(private.organization_limit($2, 'limits.ai_assistant.hourly_' || r.role))
      from public.organization_role_grants r
      where r.user_id = $1 and r.organization_id = $2 and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    ), private.organization_limit($2, 'limits.ai_assistant.hourly_member')) v`, [people[label], org.id])).rows[0].v;
  const store = (key, value) => c.query(`insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,$3)
    on conflict (organization_id, setting_key) do update set value = excluded.value`, [org.id, key, value]);

  it("defines the setting as a copy of the member cap's kind, default and bounds", async () => {
    const pick = "value_kind, default_value, minimum, maximum, allowed_values, category, member_visible, organization_editable, release_at";
    const [member] = (await c.query(`select ${pick} from public.platform_setting_definitions where key = 'limits.ai_assistant.hourly_member'`)).rows;
    const [rep] = (await c.query(`select ${pick}, sort_order from public.platform_setting_definitions where key = $1`, [KEY])).rows;
    expect(rep).toEqual({ ...member, sort_order: 45 });
  });

  it("changes nobody's cap on the day it is applied, for an organization that stored its own member cap", async () => {
    await store("limits.ai_assistant.hourly_member", "7");
    await c.query("delete from public.organization_setting_values where organization_id = $1 and setting_key = $2", [org.id, KEY]);
    await c.query(seed);
    expect((await c.query("select value from public.organization_setting_values where organization_id = $1 and setting_key = $2", [org.id, KEY])).rows)
      .toEqual([{ value: 7 }]);
    for (const label of ["member", "rep", "repSteward"]) expect(await cap(label), label).toBe(await formerCap(label));
    expect(await cap("rep")).toBe(7);
    expect(await cap("repSteward")).toBe(200);
    // Running the block again leaves the organization's choice alone.
    await store(KEY, "3");
    await c.query(seed);
    expect(await cap("rep")).toBe(3);
  });

  it("lets an organization cap its Regional reps apart from its Members", async () => {
    // Members stopped; the Regional rep keeps its own cap.
    await store("limits.ai_assistant.hourly_member", "0");
    await store(KEY, "10");
    expect(await cap("member")).toBe(0);
    expect(await cap("rep")).toBe(10);
    // A Regional rep who is also a Steward follows the Steward cap only.
    await store("limits.ai_assistant.hourly_steward", "5");
    expect(await cap("repSteward")).toBe(5);
    await store(KEY, "1");
    expect(await cap("repSteward")).toBe(5);
    expect(await cap("rep")).toBe(1);
  });
});
