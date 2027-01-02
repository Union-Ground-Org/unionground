// @vitest-environment node
//
// #12460: on a
// disposable database. When Auth links a first Apple sign-in to an existing
// account with the same verified email (external.go, models.LinkAccount), it
// adds an auth.identities row and sends no email. The dispatcher's
// service-only queue step now finds every identity created in the last two
// days that is not its account's first, marks it, and queues one
// sign_in_method_linked row in private.account_notice_mail, to the account's
// own address and in its saved language. The first identity (the account's
// creation), an account with no address, and an identity already marked queue
// nothing. No trigger is added to auth.identities.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a new sign-in method queues one notice to the account holder, on a disposable database", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false,
      application_name: "sign-in-method-linked-notice-proof" });
    await client.connect();
    await client.query("set statement_timeout = '20s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function inTransaction(body) {
    await client.query("begin");
    try {
      // Every identity already in the stack (seeds, earlier proofs) is outside this proof.
      await client.query("insert into private.sign_in_method_link_notices_seen (identity_id) select id from auth.identities on conflict do nothing");
      return await body();
    } finally {
      await client.query("rollback");
    }
  }

  async function account({ email = `${randomUUID()}@link-notice.invalid`, language = "en" } = {}) {
    const user = randomUUID();
    await client.query("insert into auth.users(id,email,created_at) values ($1,$2,now())", [user, email]);
    await client.query("update public.member_profiles set language = $2 where id = $1", [user, language]);
    return { user, email };
  }

  // The columns Auth writes for a new identity; `at` orders an account's identities.
  async function identity(user, provider, providerId, { at = "now()", onConflict = "" } = {}) {
    await client.query(`insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
      values ($1, $2, jsonb_build_object('sub', $1::text, 'email_verified', true), $3, ${at}, ${at}) ${onConflict}`, [providerId, user, provider]);
  }

  // The dispatcher's step, as service_role.
  async function queueStep(limit = 200) {
    await client.query("savepoint queue_step");
    await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
    await client.query("set local role service_role");
    const { rows } = await client.query("select public.queue_sign_in_method_linked_notices($1) n", [limit]);
    await client.query("reset role");
    await client.query("release savepoint queue_step");
    return rows[0].n;
  }

  const notices = async (user) => {
    await queueStep();
    return (await client.query(
      "select notice, email, lang, sent_at from private.account_notice_mail where user_id = $1 order by created_at", [user])).rows;
  };

  it("queues nothing for an account's first identity, its creation", async () => {
    await inTransaction(async () => {
      const { user } = await account();
      await identity(user, "email", user);
      expect(await notices(user)).toEqual([]);
    });
  });

  it("queues one notice to the holder when Auth links an Apple identity to an existing account, once", async () => {
    await inTransaction(async () => {
      const { user, email } = await account();
      await identity(user, "email", user, { at: "now() - interval '1 hour'" });
      await identity(user, "apple", `apple-${randomUUID()}`);
      expect(await notices(user)).toEqual([{ notice: "sign_in_method_linked", email, lang: "en", sent_at: null }]);
      // The identity is marked: the next tick queues nothing more.
      expect(await queueStep()).toBe(0);
      expect(await notices(user)).toHaveLength(1);
    });
  });

  it("writes the notice in the holder's saved language", async () => {
    await inTransaction(async () => {
      const { user } = await account({ language: "es" });
      await identity(user, "email", user, { at: "now() - interval '1 hour'" });
      await identity(user, "apple", `apple-${randomUUID()}`);
      expect((await notices(user)).map((row) => row.lang)).toEqual(["es"]);
    });
  });

  it("queues one notice per new identity, and none for a link that already exists", async () => {
    await inTransaction(async () => {
      const { user } = await account();
      const appleId = `apple-${randomUUID()}`;
      await identity(user, "email", user, { at: "now() - interval '2 hours'" });
      await identity(user, "apple", appleId, { at: "now() - interval '1 hour'" });
      // The single sign-on link's "on conflict do nothing" adds no row.
      await identity(user, "apple", appleId, { onConflict: "on conflict (provider_id, provider) do nothing" });
      await identity(user, "sso:00000000-0000-4000-8000-000000000001", `sso-${randomUUID()}`);
      expect((await notices(user)).map((row) => row.notice)).toEqual(["sign_in_method_linked", "sign_in_method_linked"]);
    });
  });

  it("queues nothing for an account with no address, or for an identity older than two days", async () => {
    await inTransaction(async () => {
      const user = randomUUID();
      await client.query("insert into auth.users(id,created_at) values ($1,now())", [user]);
      await identity(user, "phone", `phone-${randomUUID()}`, { at: "now() - interval '1 hour'" });
      await identity(user, "apple", `apple-${randomUUID()}`);
      expect(await notices(user)).toEqual([]);
      const { user: old } = await account();
      await identity(old, "email", old, { at: "now() - interval '5 days'" });
      await identity(old, "apple", `apple-${randomUUID()}`, { at: "now() - interval '3 days'" });
      expect(await notices(old)).toEqual([]);
    });
  });

  it("queues each identity once when two ticks overlap", async () => {
    await inTransaction(async () => {
      const { user } = await account();
      await identity(user, "email", user, { at: "now() - interval '1 hour'" });
      await identity(user, "apple", `apple-${randomUUID()}`);
      expect(await queueStep()).toBe(1);
      expect(await queueStep()).toBe(0);
    });
  });

  it("deletes marks older than three days", async () => {
    await inTransaction(async () => {
      const stale = randomUUID();
      await client.query("insert into private.sign_in_method_link_notices_seen (identity_id, seen_at) values ($1, now() - interval '4 days')", [stale]);
      await queueStep(0);
      const { rows } = await client.query("select count(*)::int n from private.sign_in_method_link_notices_seen where identity_id = $1", [stale]);
      expect(rows[0].n).toBe(0);
    });
  });

  it("adds no trigger to auth.identities, and only service_role may run the queue step", async () => {
    const { rows: triggers } = await client.query(`select t.tgname from pg_trigger t
      where t.tgrelid = 'auth.identities'::regclass and not t.tgisinternal order by 1`);
    expect(triggers.map((row) => row.tgname)).toEqual(["a01_auth_bookkeeping_shared"]);
    const { rows } = await client.query(`select r.rolname,
        has_function_privilege(r.rolname, 'public.queue_sign_in_method_linked_notices(integer)', 'execute') queue,
        has_table_privilege(r.rolname, 'private.sign_in_method_link_notices_seen', 'select') read
      from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role') order by r.rolname`);
    expect(rows).toEqual([
      { rolname: "anon", queue: false, read: false },
      { rolname: "authenticated", queue: false, read: false },
      { rolname: "service_role", queue: true, read: false },
    ]);
  });

  it("refuses the queue step to a signed-in member", async () => {
    await inTransaction(async () => {
      await client.query("select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',true)");
      await client.query("savepoint member_call");
      await expect(client.query("select public.queue_sign_in_method_linked_notices(10)")).rejects.toMatchObject({ code: "42501" });
      await client.query("rollback to savepoint member_call");
    });
  });
});
