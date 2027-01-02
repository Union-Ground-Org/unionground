// @vitest-environment node
//
// An earlier access fix.
//
// Offline half: one atomic migration re-emits
// public.authorize_member_account_deletion with the typed-phrase guard as
// `is distinct from`, guarded on the definition 20261017155000 applied, and
// changes nothing else. Live half (disposable loopback only): a null
// confirmation and a wrong phrase are both refused with the phrase error
// ('confirmation required', 42501), and the exact phrase passes that guard and
// meets the next one (a session that is not a recent second-factor session).
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripComments } from "./helpers/migration.js";

const migration = (suffix) => {
  const names = readdirSync("supabase/migrations").filter((name) => name.endsWith(suffix));
  if (names.length !== 1) throw new Error(`expected one ${suffix} migration, found ${names.length}`);
  return { name: names[0], text: readFileSync(`supabase/migrations/${names[0]}`, "utf8") };
};
const PREVIOUS = migration("_account_deletion_password_reauth.sql");
const FIXED = migration("_account_deletion_null_confirmation_refused.sql");
const fn = (text) => text.slice(text.indexOf("create or replace function public.authorize_member_account_deletion"), text.indexOf("$$;", text.indexOf("create or replace function public.authorize_member_account_deletion")) + 3);

describe("account deletion null confirmation migration (offline)", () => {
  it("is one atomic migration, guarded on the 20261017155000 definition, after it", () => {
    const code = stripComments(FIXED.text).replace(/\s+/g, " ").trim();
    expect(PREVIOUS.name < FIXED.name).toBe(true);
    expect(code.startsWith("begin;")).toBe(true);
    expect(code.endsWith("commit;")).toBe(true);
    const guard = code.indexOf("is distinct from 'a9bd89dbf672f8c707ca5d8ae837e891' then raise exception 'unreviewed predecessor: public.authorize_member_account_deletion(text)' using errcode = '55000';");
    expect(guard).toBeGreaterThan(-1);
    expect(code.indexOf("create or replace function public.authorize_member_account_deletion(p_confirmation text)")).toBeGreaterThan(guard);
    expect(code.match(/\b(create|alter|drop) (table|index|policy|trigger|view)\b/gu)).toBeNull();
    expect(code).not.toMatch(/\b(grant|revoke)\b/u);
  });

  it("changes only the typed-phrase guard of the function body", () => {
    const before = stripComments(fn(PREVIOUS.text));
    const after = stripComments(fn(FIXED.text));
    expect(before).toContain("if p_confirmation <> 'DELETE MY ACCOUNT' then");
    expect(after).toContain("if p_confirmation is distinct from 'DELETE MY ACCOUNT' then");
    expect(after).not.toContain("p_confirmation <> ");
    expect(after.replace("if p_confirmation is distinct from 'DELETE MY ACCOUNT' then", "if p_confirmation <> 'DELETE MY ACCOUNT' then").replace(/\s+/g, " "))
      .toBe(before.replace(/\s+/g, " "));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("account deletion typed phrase on a disposable database", () => {
  let c;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "account-deletion-null-confirmation-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(text, values, as) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: as.id, session_id: as.session, aal: "aal1" })]);
      await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }

  it("refuses a null confirmation and a wrong phrase alike, and lets the exact phrase reach the next guard", async () => {
    await c.query("begin");
    try {
      // A signed-in member on an aal1 session that is not in auth.sessions: no
      // recent second factor, so the exact phrase stops at the next guard.
      const member = { id: randomUUID(), session: randomUUID() };
      await q("insert into auth.users(id,email,created_at) values ($1,$2,now())", [member.id, `deletion-proof-${member.id.slice(0, 8)}@example.invalid`]);
      const refused = { ok: false, code: "42501", message: "confirmation required" };
      expect(await call("select public.authorize_member_account_deletion(null)", [], member)).toEqual(refused);
      expect(await call("select public.authorize_member_account_deletion($1::text)", [null], member)).toEqual(refused);
      expect(await call("select public.authorize_member_account_deletion('')", [], member)).toEqual(refused);
      expect(await call("select public.authorize_member_account_deletion('delete my account')", [], member)).toEqual(refused);
      expect(await call("select public.authorize_member_account_deletion('DELETE MY ACCOUNT ')", [], member)).toEqual(refused);
      const exact = await call("select public.authorize_member_account_deletion('DELETE MY ACCOUNT')", [], member);
      expect(exact.ok).toBe(false);
      expect(exact.code).toBe("42501");
      expect(exact.message).not.toBe("confirmation required");
    } finally {
      await c.query("rollback");
    }
  }, 60_000);
});
