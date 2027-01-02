// @vitest-environment node
//
// BUG-UG-BOUNDED-CLEANUPS-CAN-TOUCH-EVERY-ROW-IN-ONE-CALL-20261113
//
// Fourteen functions bounded a cleanup or batch with
//   delete/update ... where k in (select k ... limit n for update skip locked).
// When a table's statistics
// say it is empty, the planner runs that as a nested-loop semi-join with the
// locking subquery on the inner side and no Materialize, re-runs it for every
// outer row, and each re-run skips what the statement already removed and
// returns the next rows: one call of consume_member_invitation_accept_limit
// deleted 201 expired windows, not 200. Each
// statement now picks its keys once in a MATERIALIZED WITH query. (A WITH query
// that locks rows is never inlined, so the "with candidates as (... for update
// skip locked)" batches elsewhere already ran once; the last case keeps that so.)
//
// The static case holds every live function to that shape. The live cases set
// the failing plan condition on an owned disposable database (the table's
// statistics say it is empty while more than the limit qualify) and require
// one call to touch exactly the limit. Every live case is rolled back.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { unboundedLockingSubqueries } from "./helpers/bounded-cleanup.js";
import { migrationFiles, stripComments } from "./helpers/migration.js";

const REPLACED = [
  "public.consume_member_invitation_accept_limit",
  "public.consume_member_invitation_accept_limit_for_token",
  "public.consume_membership_card_verification_nonce",
  "public.begin_union_document_contribution",
  "public.request_public_interest_stop",
  "public.confirm_public_interest_stop",
  "public.stop_public_interest",
  "public.submit_join_request",
  "public.submit_organization_claim",
  "public.submit_public_event_rsvp",
  "public.reserve_password_signin_attempt",
  "public.reconcile_pending_account_deletions",
  "private.purge_expired_member_event_checkin_tokens",
  "private.purge_organization_claim_personal_data",
  "private.purge_expired_compass_training_samples",
  // #12616 (20261206093400): the live eight-argument overload.
  "public.submit_public_interest",
];

// One pass over the migrations in apply order: each overload's live body (its
// last declaration, cut at its own dollar-quote tag) and every function any
// generation declared with a limited locking subquery, so a later generation
// cannot bring the shape back unnoticed. Overloads are keyed by their argument
// types, so a drop retires only the signature it names, or every overload
// when it names none (#12616: dropping the nine-argument
// submit_public_interest had retired the live eight-argument one).
const TYPE_ALIASES = new Map([["timestamptz", "timestamp with time zone"], ["int", "integer"], ["int4", "integer"],
  ["int2", "smallint"], ["int8", "bigint"], ["float8", "double precision"], ["float4", "real"], ["decimal", "numeric"],
  ["bool", "boolean"], ["varchar", "character varying"]]);
const MULTIWORD_TYPES = new Set(["double", "character", "timestamp", "time", "bit"]);

function topLevelItems(list) {
  const items = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) { items.push(current); current = ""; continue; }
    current += char;
  }
  if (current.trim()) items.push(current);
  return items;
}

// The identity PostgreSQL gives an overload: input types only, so an OUT
// parameter is left out, as a drop signature leaves it out.
export function argumentTypes(list) {
  return topLevelItems(list).filter((item) => !/^\s*out\s/i.test(item)).map((item) => {
    let text = item.toLowerCase().replace(/(?:\s+default\b|\s*=).*$/s, "").trim();
    text = text.replace(/^(?:in|inout|variadic)\s+/, "");
    // Ledger 1157: a type modifier (numeric(10,2), varchar(40)) and "without
    // time zone" are not part of the identity.
    text = text.replace(/\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)/g, "").replace(/\s+without\s+time\s+zone\b/, "");
    const words = text.split(/\s+/);
    if (words.length > 1 && !MULTIWORD_TYPES.has(words[0])) words.shift();
    const type = words.join(" ").replace(/^(?:public|pg_catalog)\./, "");
    const array = /(?:\[\])+$/.exec(type)?.[0] ?? "";
    const base = type.slice(0, type.length - array.length);
    return (TYPE_ALIASES.get(base) ?? base) + array;
  }).join(",");
}

function parenthesised(code, at) {
  if (code[at] !== "(") return null;
  let depth = 0;
  for (let index = at; index < code.length; index += 1) {
    if (code[index] === "(") depth += 1;
    if (code[index] === ")") { depth -= 1; if (depth === 0) return code.slice(at + 1, index); }
  }
  return null;
}

export function functionGenerations(files = migrationFiles()) {
  const statement = /\b(create\s+(?:or\s+replace\s+)?function|drop\s+function\s+(?:if\s+exists\s+)?)\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\b\s*/gi;
  const live = new Map();
  const everLocked = new Set();
  for (const { sql } of files) {
    const code = stripComments(sql);
    for (const match of code.matchAll(statement)) {
      const name = match[2].toLowerCase();
      const args = parenthesised(code, match.index + match[0].length);
      if (/^drop/i.test(match[1])) {
        // Ledger 1157: one drop statement may list several functions.
        const targets = [[name, args]];
        let at = match.index + match[0].length + (args === null ? 0 : args.length + 2);
        for (let next; (next = /^\s*,\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\b\s*/i.exec(code.slice(at)));) {
          at += next[0].length;
          const nextArgs = parenthesised(code, at);
          targets.push([next[1].toLowerCase(), nextArgs]);
          at += nextArgs === null ? 0 : nextArgs.length + 2;
        }
        for (const [target, targetArgs] of targets) {
          const dropped = targetArgs === null ? null : `${target}(${argumentTypes(targetArgs)})`;
          for (const key of [...live.keys()]) if (key === dropped || (dropped === null && key.startsWith(`${target}(`))) live.delete(key);
        }
        continue;
      }
      const tag = /\bas\s+(\$[a-z_]*\$)/i.exec(code.slice(match.index));
      const open = match.index + tag.index + tag[0].length;
      const body = code.slice(match.index, code.indexOf(tag[1], open) + tag[1].length);
      live.set(`${name}(${argumentTypes(args ?? "")})`, body);
      if (unboundedLockingSubqueries(body).length) everLocked.add(name);
    }
  }
  return { live, everLocked: [...everLocked].sort() };
}

const liveOverloads = (live, name) => [...live.entries()].filter(([key]) => key.startsWith(`${name}(`));

describe("bounded cleanups pick their rows once (static)", () => {
  it("leaves no live function with a limited locking subquery the planner can re-run", () => {
    const { live, everLocked } = functionGenerations();
    expect(everLocked).toEqual(expect.arrayContaining(REPLACED));
    const offenders = everLocked.flatMap((name) => liveOverloads(live, name)
      .flatMap(([key, body]) => unboundedLockingSubqueries(body).map((subquery) => `${key}: ${subquery}`)));
    expect(offenders).toEqual([]);
    for (const name of REPLACED) {
      expect(liveOverloads(live, name).length, name).toBeGreaterThan(0);
      for (const [key, body] of liveOverloads(live, name)) expect(body, key).toMatch(/\bas materialized \(/i);
    }
  });

  // #12616: a drop retires only the overload it names; one with no argument
  // list retires every overload of the name.
  it("keeps a live overload checked when the same migration drops another", () => {
    const locked = "as $$ begin delete from t where k in (select k from t limit 2 for update skip locked); end; $$";
    const { live, everLocked } = functionGenerations([{ sql: `
      create or replace function public.f(p_a text, p_b text default null, p_c timestamptz = now()) returns void language plpgsql ${locked};
      create function public.f(p_a text, p_b text, p_c timestamp with time zone, p_d integer) returns void language plpgsql ${locked};
      drop function if exists public.f(text, text, timestamp with time zone, int);
      create function public.g(p_a text) returns void language plpgsql ${locked};
      drop function public.g;
    ` }]);
    expect(everLocked).toEqual(["public.f", "public.g"]);
    expect([...live.keys()]).toEqual(["public.f(text,text,timestamp with time zone)"]);
    expect(argumentTypes("in p_x double precision, variadic p_y text[]")).toBe("double precision,text[]");
    // #12618: OUT parameters are not part of the identity.
    expect(argumentTypes("p_id uuid, out o_count int2, inout p_n int8, p_f float8=0")).toBe("uuid,bigint,double precision");
  });

  // Tooling ledger 1157 (#12618): PostgreSQL leaves type modifiers
  // and "without time zone" out of an overload's identity, and one drop
  // statement may name several functions.
  it("keys an overload without its type modifiers and reads every name a drop statement lists", () => {
    expect(argumentTypes("p_n numeric(10, 2), p_s character varying(10), p_v varchar(40)[], p_t timestamp(3) without time zone, p_h time without time zone, p_z timestamp(0) with time zone"))
      .toBe("numeric,character varying,character varying[],timestamp,time,timestamp with time zone");
    const locked = "as $$ begin delete from t where k in (select k from t limit 2 for update skip locked); end; $$";
    const { live } = functionGenerations([{ sql: `
      create function public.x(p numeric(10,2)) returns void language plpgsql ${locked};
      create function public.y(p text) returns void language plpgsql ${locked};
      create function public.z(p text) returns void language plpgsql ${locked};
      drop function public.x(numeric), public.y(text);
    ` }]);
    expect([...live.keys()]).toEqual(["public.z(text)"]);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const hex = (bytes) => randomBytes(bytes).toString("hex");
const nonce = () => randomBytes(16).toString("base64url").slice(0, 22);

live("bounded cleanups on a disposable database whose statistics say the table is empty", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "bounded-cleanup-limits-proof",
    });
    await client.connect();
    await client.query("set statement_timeout = '30s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function rolledBack(work) {
    await client.query("begin");
    try {
      await work();
    } finally {
      await client.query("rollback");
    }
  }

  // The plan condition: a page that holds no live row, analyzed, so the
  // planner estimates one row however many qualify by the time of the call.
  // One throwaway row guarantees a page; every row, including any another
  // file left, is deleted inside this transaction, which is rolled back.
  async function statisticsSayEmpty(table, insertOne) {
    await client.query(insertOne);
    await client.query(`delete from ${table}`);
    await client.query(`analyze ${table}`);
    const stats = (await client.query(
      "select reltuples, relpages from pg_catalog.pg_class where oid = $1::regclass", [table],
    )).rows[0];
    expect(stats).toMatchObject({ reltuples: 0 });
    expect(stats.relpages).toBeGreaterThanOrEqual(1);
  }

  async function asService(statement, args) {
    await client.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)");
    await client.query("set local role service_role");
    try {
      return (await client.query(statement, args)).rows[0];
    } finally {
      await client.query("reset role");
    }
  }

  const ACCEPT = "private.member_invitation_accept_limits";
  const seedAcceptWindows = (scopes) => client.query(
    `insert into ${ACCEPT} (scope_hash, window_started_at, request_count)
     select scope, clock_timestamp() - interval '16 minutes', 20 from pg_catalog.unnest($1::text[]) scope`,
    [scopes],
  );
  const closedLeft = async (scopes) => Number((await client.query(
    `select count(*)::integer as n from ${ACCEPT}
      where scope_hash = any($1::text[]) and window_started_at <= clock_timestamp() - interval '15 minutes'`,
    [scopes],
  )).rows[0].n);

  for (const [rpc, call] of [
    ["consume_member_invitation_accept_limit", "select public.consume_member_invitation_accept_limit($1) as value"],
    ["consume_member_invitation_accept_limit_for_token", "select public.consume_member_invitation_accept_limit_for_token($1, null) as value"],
  ]) {
    it(`${rpc} prunes at most 200 closed windows in one call`, async () => {
      await rolledBack(async () => {
        await statisticsSayEmpty(ACCEPT, `insert into ${ACCEPT} (scope_hash, window_started_at, request_count) values ('${hex(32)}', clock_timestamp(), 1)`);
        const scopes = Array.from({ length: 201 }, () => hex(32));
        await seedAcceptWindows(scopes);
        const result = await asService(call, [hex(32)]);
        expect(result.value).toMatchObject({ allowed: true });
        expect(await closedLeft(scopes)).toBe(1);
      });
    });
  }

  it("consume_membership_card_verification_nonce prunes at most 200 expired nonces in one call", async () => {
    const NONCES = "private.membership_card_verification_nonces";
    await rolledBack(async () => {
      await statisticsSayEmpty(NONCES, `insert into ${NONCES} (nonce, origin_surface, expires_at) values ('${nonce()}', 'saas', clock_timestamp() + interval '1 minute')`);
      const seeded = Array.from({ length: 201 }, nonce);
      await client.query(
        `insert into ${NONCES} (nonce, origin_surface, expires_at)
         select value, 'saas', clock_timestamp() - interval '1 minute' from pg_catalog.unnest($1::text[]) value`,
        [seeded],
      );
      const accepted = await asService(
        "select public.consume_membership_card_verification_nonce($1, 'saas', clock_timestamp() + interval '5 minutes') as value",
        [nonce()],
      );
      expect(accepted.value).toBe(true);
      expect(Number((await client.query(
        `select count(*)::integer as n from ${NONCES} where origin_surface = 'saas' and nonce = any($1::text[])`, [seeded],
      )).rows[0].n)).toBe(1);
    });
  });

  it("reserve_password_signin_attempt removes at most 200 stale reservations in one call", async () => {
    const RESERVATIONS = "private.password_signin_reservations";
    await rolledBack(async () => {
      const insertOld = (count) => client.query(
        `insert into ${RESERVATIONS} (network_hash, email_hash, network_window, email_window, created_at)
         select $1, $1, clock_timestamp(), clock_timestamp(), clock_timestamp() - interval '3 days'
         from pg_catalog.generate_series(1, $2) returning id`,
        [hex(32), count],
      );
      await statisticsSayEmpty(RESERVATIONS, `insert into ${RESERVATIONS} (network_hash, email_hash, network_window, email_window) values ('${hex(32)}', '${hex(32)}', clock_timestamp(), clock_timestamp())`);
      const seeded = (await insertOld(201)).rows.map((row) => row.id);
      const reserved = await asService(
        "select public.reserve_password_signin_attempt($1, 'ipv4:203.0.113.7') as value",
        [`bounded-cleanup-${hex(6)}@example.invalid`],
      );
      expect(reserved.value).toMatchObject({ allowed: true });
      expect(Number((await client.query(
        `select count(*)::integer as n from ${RESERVATIONS} where id = any($1::uuid[])`, [seeded],
      )).rows[0].n)).toBe(1);
    });
  });

  it("stop_public_interest prunes at most 200 stale submission limits in one call", async () => {
    const LIMITS = "private.public_interest_submission_limits";
    await rolledBack(async () => {
      await statisticsSayEmpty(LIMITS, `insert into ${LIMITS} (scope_hash, operation, window_started_at, request_count) values ('${hex(32)}', 'stop-network-15m', clock_timestamp(), 1)`);
      const scopes = Array.from({ length: 201 }, () => hex(32));
      await client.query(
        `insert into ${LIMITS} (scope_hash, operation, window_started_at, request_count)
         select scope, 'stop-network-15m', clock_timestamp() - interval '3 days', 1
         from pg_catalog.unnest($1::text[]) scope`, [scopes],
      );
      const stopped = await asService(
        "select public.stop_public_interest($1, 'en', 'public-landing', '', $2, $3) as value",
        [`bounded-cleanup-${hex(6)}@example.invalid`, hex(32), hex(32)],
      );
      expect(stopped.value).toEqual({ accepted: true });
      expect(Number((await client.query(
        `select count(*)::integer as n from ${LIMITS} where scope_hash = any($1::text[])`, [scopes],
      )).rows[0].n)).toBe(1);
    });
  });

  // #12616: the eight-argument submit path prunes the same table; an invalid
  // interest skips the write and its suppression lookup but still prunes.
  it("submit_public_interest prunes at most 200 stale submission limits in one call", async () => {
    const LIMITS = "private.public_interest_submission_limits";
    await rolledBack(async () => {
      await statisticsSayEmpty(LIMITS, `insert into ${LIMITS} (scope_hash, operation, window_started_at, request_count) values ('${hex(32)}', 'network-15m', clock_timestamp(), 1)`);
      const scopes = Array.from({ length: 201 }, () => hex(32));
      await client.query(
        `insert into ${LIMITS} (scope_hash, operation, window_started_at, request_count)
         select scope, 'network-15m', clock_timestamp() - interval '3 days', 1
         from pg_catalog.unnest($1::text[]) scope`, [scopes],
      );
      const submitted = await asService(
        "select public.submit_public_interest($1, null, 'not-an-interest', 'en', 'public-landing', '', $2, $3) as value",
        [`bounded-cleanup-${hex(6)}@example.invalid`, hex(32), hex(32)],
      );
      expect(submitted.value).toEqual({ accepted: true });
      expect(Number((await client.query(
        `select count(*)::integer as n from ${LIMITS} where scope_hash = any($1::text[])`, [scopes],
      )).rows[0].n)).toBe(1);
    });
  });

  it("a WITH query that locks a limited set is picked once, as the retention, claim and lease batches rely on", async () => {
    await rolledBack(async () => {
      await statisticsSayEmpty(ACCEPT, `insert into ${ACCEPT} (scope_hash, window_started_at, request_count) values ('${hex(32)}', clock_timestamp(), 1)`);
      const scopes = Array.from({ length: 201 }, () => hex(32));
      await seedAcceptWindows(scopes);
      const removed = await client.query(
        `with candidates as (
           select candidate.ctid from ${ACCEPT} as candidate
            where candidate.scope_hash = any($1::text[])
              and candidate.window_started_at <= clock_timestamp() - interval '15 minutes'
            order by candidate.window_started_at, candidate.scope_hash
            limit 200
            for update skip locked
         )
         delete from ${ACCEPT} as target where target.ctid in (select candidates.ctid from candidates)`,
        [scopes],
      );
      expect(removed.rowCount).toBe(200);
      expect(await closedLeft(scopes)).toBe(1);
    });
  });
});
