// @vitest-environment node
// #9276 / ruling 4: a receipt cannot reveal or authorize another scope.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("connected send receipt isolation on an owned disposable database", () => {
  let db;
  const orgs = [randomUUID(), randomUUID()];
  const users = [randomUUID(), randomUUID(), randomUUID()];
  const sessions = users.map(() => randomUUID());
  const chapters = orgs.map((org) => `receipt-${org.slice(0, 8)}`);
  const events = orgs.map((org) => `receipt-event-${org}`);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const legacyKey = async (request, recipient = users[1]) =>
    (await q("select md5($1::text || ':' || $2::text)::uuid as key", [request, recipient]))[0].key;
  const state = () => q(`select * from (select 'ledger' as kind, to_jsonb(l) as row from public.organization_audit_ledger l
      union all select 'messages', to_jsonb(m) from public.member_messages m
      union all select 'conversations', to_jsonb(c) from public.member_conversations c
      union all select 'contact_links', to_jsonb(c) from private.member_event_contact_links c
      union all select 'notifications', to_jsonb(n) from public.member_notifications n) snapshots
      order by kind, row::text`);
  // Privileged fixture editing only: actual RPCs always execute as authenticated
  // with the ordinary triggers enabled. The ledger is otherwise append-only.
  async function editFixture(sql, args) {
    await q("set local session_replication_role=replica");
    try { await q(sql, args); } finally { await q("set local session_replication_role=origin"); }
  }
  async function act(kind, id, request, { body = "Fictional receipt proof", keep = false, chapter = null, organization = null } = {}) {
    await q("savepoint receipt_call");
    try {
      await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
        sub: users[0], role: "authenticated", aal: "aal2", session_id: sessions[0],
      })]);
      await q("set local role authenticated");
      const value = (await q("select public.send_connected_workflow_message($1,$2,$3::uuid[],$4,$5,$6,$7) as value",
        [kind, id, [users[1]], body, request, chapter, organization]))[0].value;
      await q("reset role");
      if (keep) await q("release savepoint receipt_call");
      else await q("rollback to savepoint receipt_call; release savepoint receipt_call");
      return { ok: true, value };
    } catch (error) {
      await q("rollback to savepoint receipt_call; release savepoint receipt_call");
      return { ok: false, code: error.code, message: error.message, detail: error.detail ?? null, hint: error.hint ?? null };
    }
  }
  async function foreignReceipt(key, { actor = users[2], organization = orgs[1], metadata = {} } = {}) {
    await q(`insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
      values ($1,'privacy','message.connected_send','send',$2,'message',$3,$4,$5::jsonb)`,
    [organization, actor, randomUUID(), key, JSON.stringify(metadata)]);
  }
  async function scenario(work) {
    await q("savepoint receipt_scenario");
    try { await work(); } finally { await q("rollback to savepoint receipt_scenario; release savepoint receipt_scenario"); }
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await q("begin; set local statement_timeout='30s'; set local lock_timeout='10s'");
    for (let i = 0; i < 2; i++) {
      await q("insert into public.organizations(id,slug,name) values($1,$2,$3)", [orgs[i], chapters[i], `Fictional receipt organization ${orgs[i]}`]);
      await q("insert into public.chapters(id,slug,name,region,organization_id,order_index) values($1,$1,'Fictional receipt chapter','proof',$2,$3)", [chapters[i], orgs[i], 9950 + i]);
    }
    for (let i = 0; i < users.length; i++) {
      const scope = i === 2 ? 1 : 0;
      await q("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [users[i], `${users[i]}@example.invalid`]);
      await q("update public.member_profiles set chapter_id=$2,full_name='Fictional receipt person' where id=$1", [users[i], chapters[scope]]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [orgs[scope], users[i]]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict do nothing", [users[i], chapters[scope]]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions[i], users[i]]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), users[i]]);
    }
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [users[0], chapters[0]]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users[0], chapters[0]]);
    for (let i = 0; i < 2; i++) await q(`insert into public.member_events
      (id,chapter_id,title,starts_at,location,summary,order_index,organizer_id)
      values($1,$2,'Fictional receipt event',now()+interval '1 day','Fictional room','Fictional summary',1,$3)`,
    [events[i], chapters[i], i === 0 ? users[0] : users[2]]);
    await q("insert into public.member_event_rsvps(event_id,user_id,status) values($1,$2,'going')", [events[0], users[1]]);
    await q("insert into private.member_event_contact_opt_ins(event_id,user_id,organizer_id) values($1,$2,$3)", [events[0], users[1], users[0]]);
  });
  afterAll(async () => {
    if (!db) return;
    await db.query("rollback").catch(() => {});
    await db.end();
  });

  it("compares full missing-source and foreign-source refusals with and without a foreign receipt, without writes", async () => scenario(async () => {
    const request = randomUUID();
    const missing = await act("event", "receipt-missing", request);
    const absentTask = await act("task", randomUUID(), request);
    const foreignSource = await act("event", events[1], request);
    expect(missing).toEqual({ ok: false, code: "22023", message: "source unavailable", detail: "cw:source_unavailable", hint: null });
    expect(foreignSource).toEqual(missing);
    expect(absentTask).toEqual(missing);
    await foreignReceipt(await legacyKey(request));
    const before = await state();
    expect(await act("event", "receipt-missing", request)).toEqual(missing);
    expect(await act("event", events[1], request)).toEqual(missing);
    expect(await act("task", randomUUID(), request)).toEqual(missing);
    expect(await state()).toEqual(before);
  }));

  it("does not let a matching-looking receipt bypass source authorization or explicit scope", async () => scenario(async () => {
    const request = randomUUID();
    const missing = "receipt-missing";
    const digest = (await q("select private.cw_send_digest($1,'event',$2,$3,'Fictional receipt proof') as digest", [request, missing, users[1]]))[0].digest;
    await foreignReceipt(await legacyKey(request), { actor: users[0], organization: orgs[0], metadata: {
      sourceKind: "event", sourceId: missing, userId: users[1], payloadDigest: digest, entityType: "event_organizer",
    } });
    const before = await state();
    expect(await act("event", missing, request)).toMatchObject({ ok: false, code: "22023", detail: "cw:source_unavailable" });
    const validRequest = randomUUID();
    expect((await act("event", events[0], validRequest, { keep: true })).value.sent).toBe(1);
    const afterSend = await state();
    expect(await act("event", events[0], validRequest, { chapter: chapters[1], organization: orgs[1] }))
      .toMatchObject({ ok: false, code: "22023", detail: "cw:scope_changed" });
    expect(await state()).toEqual(afterSend);
    expect(afterSend.length).toBeGreaterThan(before.length);
  }));

  it("creates and replays an own send despite a legacy receipt in another scope; preserves that row byte for byte", async () => scenario(async () => {
    const request = randomUUID();
    const key = await legacyKey(request);
    await foreignReceipt(key);
    const foreignBefore = await q("select to_jsonb(l) as row from public.organization_audit_ledger l where idempotency_key=$1", [key]);
    const first = await act("event", events[0], request, { keep: true });
    expect(first).toMatchObject({ ok: true, value: { sent: 1, replayed: false } });
    const replay = await act("event", events[0], request);
    expect(replay).toEqual({ ok: true, value: { sent: 0, replayed: true, results: first.value.results.map((row) => ({ ...row, replayed: true })) } });
    expect(await q("select to_jsonb(l) as row from public.organization_audit_ledger l where idempotency_key=$1", [key])).toEqual(foreignBefore);
    // Exact same caller response when that unrelated foreign row is absent.
    await q("savepoint remove_foreign_receipt");
    await editFixture("delete from public.organization_audit_ledger where idempotency_key=$1", [key]);
    const noForeign = await state();
    expect(await act("event", events[0], request)).toEqual(replay);
    expect(await state()).toEqual(noForeign);
    await q("rollback to savepoint remove_foreign_receipt; release savepoint remove_foreign_receipt");
    expect(await act("event", events[0], request, { body: "Changed payload" }))
      .toMatchObject({ ok: false, code: "23505", detail: "cw:idempotency_conflict:request_reused" });
  }));

  it("replays an existing own legacy receipt and still rejects changed payloads without a second send", async () => scenario(async () => {
    const request = randomUUID();
    const first = await act("event", events[0], request, { keep: true });
    expect(first).toMatchObject({ ok: true, value: { sent: 1 } });
    await editFixture("update public.organization_audit_ledger set idempotency_key=$1 where entity_id=$2", [await legacyKey(request), first.value.results[0].messageId]);
    const before = await state();
    expect(await act("event", events[0], request)).toEqual({ ok: true, value: { sent: 0, replayed: true, results: first.value.results.map((row) => ({ ...row, replayed: true })) } });
    expect(await act("event", events[0], request, { body: "Different legacy payload" }))
      .toMatchObject({ ok: false, code: "23505", detail: "cw:idempotency_conflict:request_reused" });
    expect(await state()).toEqual(before);
  }));
});
