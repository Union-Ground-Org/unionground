// @vitest-environment node
// #15601, second part: on a
// disposable migrated database, the daily job removes contact details past
// their end date and nothing else. What was removed cannot come back, so each
// rule is tried one day inside its period and one day past it, next to every
// kind of row it must leave alone.
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const NAME = "Fictional Kit Invited";
const REMOVED = { normalized_email: "", full_name: "Name removed", first_name: "Name", initials: "N" };
const NONE = { invitations: 0, suggestions: 0, contributionContacts: 0, noticeContacts: 0, stewardEmails: 0 };
const token = () => randomUUID().replaceAll("-", "").repeat(2);

live("end dates for contact details (#15601)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values) => (await q(text, values)).rows[0];
  const run = async () => (await one("select private.clear_expired_contact_details() done")).done;
  const refused = async (text, values) => {
    await q("savepoint attempt");
    const code = await q(text, values).then(() => null, (error) => error.code);
    await q("rollback to savepoint attempt");
    return code;
  };
  const snapshot = async (table, id) => (await one(`select to_jsonb(t) as r from ${table} t where id = $1`, [id]))?.r ?? null;

  async function account(name) {
    const id = randomUUID();
    await q("insert into auth.users(id, email, raw_app_meta_data) values ($1, $2, '{}')", [id, `${id}@end-dates.invalid`]);
    await q("update public.member_profiles set full_name = $2, chapter_id = $3 where id = $1", [id, name, w.chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id) values ($1, $2) on conflict do nothing", [w.org, id]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2) on conflict do nothing", [id, w.chapter]);
    return id;
  }
  // ended: how long ago its link ran out.
  async function invitation(status, ended, { email = `${randomUUID()}@end-dates.invalid`, revoked = null, replaces = null, created = null, role = null, person = null, held = false } = {}) {
    const open = ["pending", "accepting"].includes(status) || held;
    return (await one(`insert into public.member_invitations(normalized_email, full_name, first_name, initials, chapter_id, status, token_hash, invited_by, auth_user_id, replaces_id, initial_role,
        created_at, expires_at, accepting_at, accepted_at, revoked_at, learning_revoke_held_at)
      values ($1, '${NAME}', 'Kit', 'KI', $2, $3, $4, $5, $6, $7, $8, coalesce(now() - $9::interval, now() - $10::interval - interval '1 hour'), now() - $10::interval,
        case when $3 = 'accepting' then now() - $10::interval end, case when $3 = 'accepted' then now() - $10::interval end, now() - $11::interval, case when $12 then now() - interval '2 years' end) returning id`,
    [email, w.chapter, status, open ? token() : null, w.admin, person, replaces, role, created, ended, revoked, held])).id;
  }
  const PAST = "1 year 1 day";
  const INSIDE = "11 months 29 days";

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "contact-details-end-dates-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    const key = randomUUID();
    w = { org: randomUUID(), chapter: `ce-${key}` };
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Kit Local', 'America/New_York', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Kit chapter', $1, $2, 915602)", [w.chapter, w.org]);
    w.admin = await account("Fictional Rowan Admin");
    // Nothing a seed left may be due: every count below is this test's own.
    await run();
  }, 60_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  describe("invitations nobody accepted", () => {
    it("lose the name and address a year after they ended, and keep when, where, who sent them and how they ended", async () => {
      const ids = {};
      for (const status of ["expired", "revoked", "superseded", "delivery_failed"]) ids[status] = await invitation(status, PAST, { revoked: status === "revoked" ? PAST : null });
      const before = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([status, id]) => [status, await snapshot("public.member_invitations", id)])));
      expect(await run()).toEqual({ ...NONE, invitations: 4 });
      for (const [status, id] of Object.entries(ids)) {
        expect(await snapshot("public.member_invitations", id), status).toEqual({ ...before[status], ...REMOVED });
      }
      expect(await run()).toEqual(NONE);
    });

    it("call a link that ran out unnoticed expired, and close the two old kinds that cannot be", async () => {
      const [pending, accepting, steward] = [await invitation("pending", PAST), await invitation("accepting", PAST), await invitation("pending", PAST, { role: "steward" })];
      await run();
      expect(await snapshot("public.member_invitations", pending)).toMatchObject({ ...REMOVED, status: "expired", token_hash: null });
      expect(await snapshot("public.member_invitations", accepting)).toMatchObject({ ...REMOVED, status: "expired", token_hash: null });
      expect(await snapshot("public.member_invitations", steward)).toMatchObject({ ...REMOVED, status: "superseded", token_hash: null });
      await q("delete from public.member_invitations where id = $1", [steward]);
    });

    it("are not touched while open, inside their year, accepted, bound to an account, held for practice, or ended later than their link", async () => {
      const kept = {
        open: await invitation("pending", "-7 days"),
        inside: await invitation("expired", INSIDE),
        insidePending: await invitation("pending", INSIDE),
        accepted: await invitation("accepted", "3 years"),
        bound: await invitation("accepting", "3 years", { person: w.admin }),
        withdrawnLater: await invitation("revoked", PAST, { revoked: INSIDE }),
        held: await invitation("revoked", "3 years", { revoked: "3 years", held: true }),
      };
      kept.replacedLater = await invitation("superseded", PAST);
      kept.replacement = await invitation("expired", INSIDE, { replaces: kept.replacedLater, created: INSIDE });
      const before = Object.fromEntries(await Promise.all(Object.entries(kept).map(async ([key, id]) => [key, await snapshot("public.member_invitations", id)])));
      expect(await run()).toEqual(NONE);
      for (const [key, id] of Object.entries(kept)) expect(await snapshot("public.member_invitations", id), key).toEqual(before[key]);
    });

    it("cannot be sent again without an address, and an open one can never have none", async () => {
      const id = await invitation("expired", PAST);
      await run();
      const founder = await invitation("expired", PAST);
      await q("update public.member_invitations set kind = 'founder', invited_by = null where id = $1", [founder]);
      await run();
      await q("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)");
      expect((await one("select public.resend_organization_founder_invitation($1, $2) r", [founder, token()])).r).toEqual({ status: "unavailable", send: false });
      expect((await one("select pg_get_functiondef('public.resend_member_invitation(uuid,text)'::regprocedure) d")).d).toContain("or old_row.normalized_email = '' then\n    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);");
      expect(await refused("update public.member_invitations set status = 'pending', token_hash = $2 where id = $1", [id, token()])).toBe("23514");
    });
  });

  describe("suggestions to invite somebody", () => {
    async function suggestion(status, decided, email = `${randomUUID()}@end-dates.invalid`) {
      const id = (await one(`insert into public.member_requests(organization_id, chapter_id, kind, requester_user_id, invitee_name, invitee_email, note, status, created_at, decided_at)
        values ($1, $2, 'invitation_suggestion', $3, '${NAME}', $4, 'Works nights, 617-555-0143', $5, now() - $6::interval - interval '1 day', case when $5 <> 'pending' then now() - $6::interval end) returning id`,
      [w.org, w.chapter, w.admin, email, status, decided])).id;
      if (status !== "pending") {
        await q(`insert into public.member_notifications(user_id, title, body, kind, copy_key, created_at) select $1, title, replace(replace(body, '{name}', '${NAME}'), '{chapter}', 'Kit chapter'), 'general', key, now() - $3::interval
          from private.notification_copy where key = $2 and lang = 'en'`, [w.admin, `requests.suggestion.${status}`, decided]);
      }
      return id;
    }
    const answers = async () => (await q("select body from public.member_notifications where user_id = $1 order by created_at", [w.admin])).rows.map(({ body }) => body);
    const CLEARED = { invitee_name: null, invitee_email: null, note: null };

    it("lose the name, address and note a year after they were declined, and so does the answer to the member who suggested them", async () => {
      const [past, inside] = [await suggestion("declined", PAST), await suggestion("declined", INSIDE)];
      const before = [await snapshot("public.member_requests", past), await snapshot("public.member_requests", inside)];
      expect(await run()).toEqual({ ...NONE, suggestions: 1 });
      expect(await snapshot("public.member_requests", past)).toEqual({ ...before[0], ...CLEARED });
      expect(await snapshot("public.member_requests", inside)).toEqual(before[1]);
      const [first, second] = await answers();
      expect(first).toMatch(/^Your suggestion to invite Someone to Kit chapter was not approved\./);
      expect(second).toMatch(new RegExp(`^Your suggestion to invite ${NAME} to Kit chapter was not approved\\.`));
    });

    it("that were approved keep the details while an invitation or an account has the address, and lose them with the invitation", async () => {
      const email = "kit-approved@end-dates.invalid";
      const [waiting, approved] = [await suggestion("pending", "3 years"), await suggestion("approved", "2 years", email)];
      const invited = await invitation("expired", INSIDE, { email });
      const member = await suggestion("approved", "3 years", `${w.admin}@end-dates.invalid`);
      const before = await Promise.all([waiting, approved, member].map((id) => snapshot("public.member_requests", id)));
      expect(await run()).toEqual(NONE);
      expect(await Promise.all([waiting, approved, member].map((id) => snapshot("public.member_requests", id)))).toEqual(before);
      await q("update public.member_invitations set expires_at = now() - interval '2 years' where id = $1", [invited]);
      expect(await run()).toEqual({ ...NONE, invitations: 1, suggestions: 1 });
      expect(await snapshot("public.member_requests", approved)).toEqual({ ...before[1], ...CLEARED });
      expect(await snapshot("public.member_requests", member)).toEqual(before[2]);
    });
  });

  describe("documents shared at /contribute", () => {
    async function contribution(status, { arrived = "10 days", decided = "1 day", via = "text" } = {}) {
      return (await one(`insert into public.union_document_contributions(organization_name, state, contact_name, contact_role, contact_email, notes, blank_forms_attested, permission_granted, status, status_changed_at, created_at,
          file_count, receipt_hash, notify_via, notify_phone, notify_mail_address)
        values ('Fictional Kit Local', 'MA', 'Fictional Kit Officer', 'officer', 'kit@end-dates.invalid', 'Fictional note', true, true, $1, case when $1 <> 'pending' then now() - $2::interval end, now() - $3::interval,
          1, $4, $5, case when $5 = 'text' then '+16175550143' end, case when $5 = 'mail' then '1 Fictional Street, Boston MA' end) returning id`, [status, decided, arrived, token(), via])).id;
    }
    const read = (id) => snapshot("public.union_document_contributions", id);
    const strip = ({ notify_details_removed_at: a, contact_removed_at: b, ...rest }) => ({ ...rest, noticeRemoved: a !== null, contactRemoved: b !== null });

    it("lose the phone number or mailing address 90 days after digitizing, or a year after they arrived, and keep name, role and email", async () => {
      const due = [
        await contribution("digitized", { arrived: "200 days", decided: "91 days" }),
        await contribution("digitized", { arrived: "200 days", decided: "91 days", via: "mail" }),
        await contribution("received", { arrived: PAST, decided: "360 days" }),
        await contribution("reviewed", { arrived: PAST, decided: "1 day" }),
      ];
      const before = await Promise.all(due.map(read));
      expect(await run()).toEqual({ ...NONE, noticeContacts: 4 });
      for (const [index, id] of due.entries()) {
        const row = await read(id);
        expect(strip(row)).toEqual({ ...strip(before[index]), notify_phone: null, notify_mail_address: null, noticeRemoved: true });
        expect(row).toMatchObject({ contact_name: "Fictional Kit Officer", contact_role: "officer", contact_email: "kit@end-dates.invalid" });
      }
      expect(await run()).toEqual(NONE);
    });

    it("lose every contact detail 90 days after they were declined or arrived without a usable file, and keep the documents' own record", async () => {
      const due = [await contribution("declined", { arrived: "200 days", decided: "91 days" }), await contribution("pending", { arrived: "91 days", via: "email" })];
      const before = await Promise.all(due.map(read));
      expect(await run()).toEqual({ ...NONE, contributionContacts: 2 });
      for (const [index, id] of due.entries()) {
        expect(strip(await read(id))).toEqual({ ...strip(before[index]), contact_name: null, contact_role: null, contact_email: null, notify_phone: null, notify_mail_address: null, noticeRemoved: true, contactRemoved: true });
      }
      await q("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)");
      await q("select vault.create_secret(repeat('fictional', 5), 'public-interest-suppression-v1') where not exists (select 1 from vault.secrets where name = 'public-interest-suppression-v1')");
      const listed = (await one("select public.list_union_document_contributions('declined', 'end dates proof', null, null) r")).r.contributions.find(({ id }) => id === due[0]);
      expect(listed).toMatchObject({ organizationName: "Fictional Kit Local", contactName: null, contactEmail: null, contactSuppressed: false, notifyVia: "text", notifyPhone: null });
    });

    it("are not touched inside their period", async () => {
      const kept = [
        await contribution("digitized", { arrived: "200 days", decided: "89 days" }),
        await contribution("declined", { arrived: "200 days", decided: "89 days" }),
        await contribution("pending", { arrived: "89 days" }),
        await contribution("received", { arrived: INSIDE, decided: INSIDE }),
        await contribution("reviewed", { arrived: INSIDE, decided: "100 days", via: "mail" }),
        // Accepted documents of somebody who asked for an email: nothing to remove, ever.
        await contribution("digitized", { arrived: "5 years", decided: "5 years", via: "email" }),
      ];
      const before = await Promise.all(kept.map(read));
      expect(await run()).toEqual(NONE);
      expect(await Promise.all(kept.map(read))).toEqual(before);
    });

    it("cannot lose a contact detail any other way", async () => {
      const id = await contribution("received");
      for (const change of ["contact_name = null", "contact_email = null", "contact_role = null", "notify_phone = null", "contact_removed_at = now()", "notify_details_removed_at = now()"]) {
        expect(await refused(`update public.union_document_contributions set ${change} where id = $1`, [id]), change).toBe("23514");
      }
    });
  });

  describe("emails to a chapter's Stewards", () => {
    async function email(received, { created = received, held = null, article = null } = {}) {
      return (await one(`insert into public.steward_email_intakes(chapter_id, provider_message_digest, from_address, subject, body_text, received_at, created_at, routed_case_id, knowledge_article_id)
        values ($1, $2, 'kit@end-dates.invalid', 'Fictional subject', 'Fictional words', now() - $3::interval, now() - $4::interval, $5, $6) returning id`, [w.chapter, token(), received, created, held, article])).id;
    }
    async function grievance() {
      const id = randomUUID();
      await q("insert into public.member_cases(id, user_id, reference, title, case_type, organization_id, chapter_id) values ($1, $2, $3, 'Fictional case', 'other', $4, $5)", [id, w.admin, `CE-${id.slice(0, 8)}`, w.org, w.chapter]);
      return id;
    }
    const read = (id) => snapshot("public.steward_email_intakes", id);

    it("are deleted a year after they arrived, whatever a Steward decided about them", async () => {
      const due = [await email(PAST), await email(PAST), await email(PAST)];
      await q("update public.steward_email_intakes set status = 'rejected', reviewed_at = now() where id = $1", [due[1]]);
      await q("update public.steward_email_intakes set status = 'accepted', reviewed_at = now() where id = $1", [due[2]]);
      expect(await run()).toEqual({ ...NONE, stewardEmails: 3 });
      expect(await Promise.all(due.map(read))).toEqual([null, null, null]);
    });

    it("stay inside their year, by the later of the two times, and as long as a case holds them", async () => {
      const held = await grievance();
      const kept = [await email(INSIDE), await email("3 years", { created: INSIDE }), await email(INSIDE, { created: "3 years" }), await email("5 years", { held })];
      const before = await Promise.all(kept.map(read));
      expect(await run()).toEqual(NONE);
      expect(await Promise.all(kept.map(read))).toEqual(before);
      // The case goes, and the email with it on the next night.
      await q("update public.steward_email_intakes set routed_case_id = null where id = $1", [kept[3]]);
      expect(await run()).toEqual({ ...NONE, stewardEmails: 1 });
    });

    it("leave the article draft that was made from them", async () => {
      const article = randomUUID();
      await q(`insert into public.member_kb_articles(id, slug, kind, title, article_ref, body, keywords, order_index, chapter_id, status, is_sample, version, created_by, updated_by, content_origin)
        values ($1::uuid, $1::text, 'faq', 'Fictional subject', 'Steward email', 'Fictional words', array['email-intake'], 915602, $2, 'draft', false, 1, $3, $3, 'authored')`, [article, w.chapter, w.admin]);
      const id = await email(PAST, { article });
      const before = await snapshot("public.member_kb_articles", article);
      expect(await run()).toEqual({ ...NONE, stewardEmails: 1 });
      expect(await read(id)).toBeNull();
      expect(await snapshot("public.member_kb_articles", article)).toEqual(before);
    });
  });

  it("runs once a day with the other retention work, works through more than one batch, and no API role may run it", async () => {
    expect((await one("select command from cron.job where jobname = 'union-ground-organization-retention'")).command).toContain("select private.clear_expired_contact_details();");
    await q(`insert into public.steward_email_intakes(chapter_id, provider_message_digest, from_address, body_text, received_at, created_at)
      select $1, md5(n::text) || md5('x' || n), 'kit@end-dates.invalid', 'Fictional words', now() - interval '2 years', now() - interval '2 years' from generate_series(1, 1100) n`, [w.chapter]);
    expect(await run()).toEqual({ ...NONE, stewardEmails: 1100 });
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await one("select has_function_privilege($1, 'private.clear_expired_contact_details()', 'execute') as any", [role])).any, role).toBe(false);
    }
  });
});
