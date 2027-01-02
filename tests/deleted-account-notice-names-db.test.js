// @vitest-environment node
// An earlier access fix
// (#15601): on a disposable migrated database, deleting an account takes the
// person's name out of notifications other members already received, in the same
// transaction; the notification keeps its kind, key, links, times and wording;
// and notifications sent before the migration are linked to the one account
// that has the name, or lose it.
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const directory = new URL("../supabase/migrations/", import.meta.url);
const migration = readFileSync(new URL(readdirSync(directory).find((name) => name.endsWith("_clear_deleted_account_notice_names.sql")), directory), "utf8");
const earlierNotices = migration.slice(migration.indexOf("create temporary table earlier_named_notices"), migration.indexOf("$earlier$;") + "$earlier$;".length)
  .replace("$earlier$;", "$earlier$; drop table pg_temp.earlier_named_notices;");
const NAME = "Fictional Rowan Member";
const OTHER = "Fictional Ash Reader";
const GONE = { en: "Deleted account", es: "Cuenta eliminada" };

live("a deleted account's name in other members' notifications (#15601)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);

  async function account(name, { language = "en", org = w.org, chapter = w.chapter, createdAt = "2026-01-05T12:00:00Z" } = {}) {
    const id = randomUUID();
    await q("insert into auth.users(id, email, raw_app_meta_data, created_at) values ($1, $2, '{}', $3)", [id, `${id}@notice-proof.invalid`, createdAt]);
    await q("update public.member_profiles set full_name = $2, chapter_id = $3, language = $4 where id = $1", [id, name, chapter, language]);
    if (org) await q("insert into public.organization_memberships(organization_id, user_id) values ($1, $2) on conflict do nothing", [org, id]);
    if (chapter) await q("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2) on conflict do nothing", [id, chapter]);
    // Isolate the notices under test from this edition's account welcome.
    await q("delete from public.member_notifications where user_id = $1", [id]);
    return id;
  }
  const signedIn = (id) => q("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id, role: "authenticated", aal: "aal2" }) : ""]);
  async function notify(actor, reader, key, args, kind = "general") {
    await signedIn(actor);
    await q("select private.notify_member($1, $2, $3::jsonb, $4)", [reader, key, JSON.stringify(args), kind]);
    await signedIn(null);
  }
  const notices = async (reader) => (await q("select * from public.member_notifications where user_id = $1 order by created_at, id", [reader])).rows;
  const texts = async (reader) => (await notices(reader)).map((row) => [row.title, row.body]);
  const links = async () => (await q(`select n.user_id, s.account_id, s.title, s.body from private.member_notification_named_accounts s
    join public.member_notifications n on n.id = s.notification_id where s.account_id = any($1) or n.user_id = any($1)`, [w.people])).rows;
  const remove = (id) => q("delete from auth.users where id = $1", [id]);
  // A notification as it was before the migration: text only.
  async function old(reader, title, body, { key = null, kind = "tasks", at = "2026-11-02T12:00:00Z", reminder = null } = {}) {
    return (await q("insert into public.member_notifications(user_id, title, body, kind, copy_key, created_at, message_reminder_id) values ($1, $2, $3, $4, $5, $6, $7) returning id", [reader, title, body, kind, key, at, reminder])).rows[0].id;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "deleted-account-notice-names-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    const key = randomUUID();
    w = { org: randomUUID(), chapter: `dn-${key}`, key, people: [] };
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Rowan Local', 'America/New_York', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Rowan chapter', $1, $2, 915601)", [w.chapter, w.org]);
    w.person = await account(NAME);
    w.reader = await account(OTHER);
    w.spanish = await account("Fictional Luz Lectora", { language: "es" });
    w.people = [w.person, w.reader, w.spanish];
  }, 60_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("puts Deleted account in every wording that names the person who acted, in the language it was written in, and changes nothing else", async () => {
    const wordings = (await q(`select key, lang, title, body from private.notification_copy
      where title || body ~ '\\{(name|member)\\}' and key not like 'requests.suggestion.%' order by key, lang`)).rows;
    expect(wordings.length).toBeGreaterThan(30);
    for (const { key, lang } of wordings) {
      await notify(w.person, lang === "es" ? w.spanish : w.reader, key, { name: NAME, member: NAME, chapter: "Rowan chapter", channel: "Shop floor" });
    }
    const fill = (text, name) => text.replaceAll(/\{(name|member)\}/g, name).replaceAll("{chapter}", "Rowan chapter").replaceAll("{channel}", "Shop floor");
    const rows = async (lang) => new Map((await notices(lang === "es" ? w.spanish : w.reader)).map((row) => [row.copy_key, row]));
    const before = { en: await rows("en"), es: await rows("es") };
    await remove(w.person);
    const after = { en: await rows("en"), es: await rows("es") };
    for (const { key, lang, title, body } of wordings) {
      expect([before[lang].get(key).title, before[lang].get(key).body], `${key} ${lang}`).toEqual([fill(title, NAME), fill(body, NAME)]);
      expect(after[lang].get(key), `${key} ${lang}`).toEqual({ ...before[lang].get(key), title: fill(title, GONE[lang]), body: fill(body, GONE[lang]) });
    }
    expect(await links()).toEqual([]);
  });

  it("finds the notification when the person changed their name after it was sent", async () => {
    await notify(w.person, w.reader, "task.assigned", { name: NAME }, "tasks");
    await q("update public.member_profiles set full_name = 'Fictional Rowan Newname' where id = $1", [w.person]);
    await remove(w.person);
    expect(await texts(w.reader)).toEqual([["Deleted account assigned you a task", "Open Tasks to see what is on your list."]]);
  });

  it("leaves a person with the same name alone", async () => {
    const twin = await account(NAME);
    await notify(twin, w.reader, "task.assigned", { name: NAME }, "tasks");
    await notify(w.person, w.reader, "task.comment", { name: NAME }, "tasks");
    await remove(w.person);
    expect((await texts(w.reader)).sort()).toEqual([
      [`${NAME} assigned you a task`, "Open Tasks to see what is on your list."],
      ["New task comment", "Deleted account added an update to a task you follow."],
    ].sort());
  });

  it("does not take a stand-in for the signed-in person's name", async () => {
    for (const name of ["Someone", "Automation"]) await notify(w.person, w.reader, "task.assigned", { name }, "tasks");
    expect(await links()).toEqual([]);
    await remove(w.person);
    expect((await texts(w.reader)).map(([title]) => title).sort()).toEqual(["Automation assigned you a task", "Someone assigned you a task"]);
  });

  it("follows the person a writer names, not the one who is signed in", async () => {
    await notify(w.reader, w.spanish, "member.mentor_pairing", { name: NAME, chapter: "Rowan chapter", named_account_id: w.person });
    await notify(null, w.reader, "reminder.here", { name: NAME, named_account_id: w.person }, "messages");
    await remove(w.person);
    expect(await texts(w.spanish)).toEqual([["Asigna un mentor a Cuenta eliminada", "Cuenta eliminada se unió a Rowan chapter. Abre Apoyo para trabajadores y luego Mentoría para asignarle un mentor."]]);
    expect(await texts(w.reader)).toEqual([["Deleted account set a reminder for channel staff", "Open Messages, then Reminders, to read it."]]);
  });

  it("keeps up with an appointment notification that is rewritten in place", async () => {
    await signedIn(w.person);
    const act = (key) => q("select private.notify_appointment_steward($1, $2, $3::jsonb)", [w.reader, key, JSON.stringify({ name: NAME })]);
    await act("appointment.booked.steward");
    await act("appointment.cancelled.steward");
    await signedIn(null);
    expect(await texts(w.reader)).toEqual([[`${NAME} cancelled a one-on-one`, "Open your Committee desk to see your updated schedule."]]);
    await remove(w.person);
    expect(await texts(w.reader)).toEqual([["Deleted account cancelled a one-on-one", "Open your Committee desk to see your updated schedule."]]);
  });

  it("covers a mention in a channel, which still opens the channel's thread", async () => {
    const [space, thread] = [randomUUID(), randomUUID()];
    await signedIn(w.person);
    await q("insert into public.chapter_spaces(id, chapter_id, name) values ($1, $2, 'Rowan channel')", [space, w.chapter]);
    await q("insert into public.chapter_threads(id, space_id, chapter_id, title) values ($1, $2, $3, 'Rowan thread')", [thread, space, w.chapter]);
    await q("insert into public.chapter_thread_posts(thread_id, chapter_id, author_id, body, mentioned_user_ids) values ($1, $2, $3, 'Fictional words', $4::uuid[])", [thread, w.chapter, w.person, [w.reader, w.spanish]]);
    await signedIn(null);
    const [before] = await notices(w.reader);
    expect(before).toMatchObject({ title: `${NAME} mentioned you in a campaign channel`, copy_key: "channel.mention", notice_channel_thread_id: thread });
    await remove(w.person);
    expect(await notices(w.reader)).toEqual([{ ...before, title: "Deleted account mentioned you in a campaign channel" }]);
    expect((await texts(w.spanish))[0][0]).toBe("Cuenta eliminada te mencionó en un canal de la campaña");
  });

  describe("the answer to a suggestion to invite somebody", () => {
    async function suggestion(reader, status, email, { name = NAME, at = "2026-11-02T12:00:00Z" } = {}) {
      await q(`insert into public.member_requests(organization_id, chapter_id, kind, requester_user_id, invitee_name, invitee_email, status, created_at, decided_at)
        values ($1, $2, 'invitation_suggestion', $3, $4, $5, $6, $7::timestamptz - interval '1 day', $7)`, [w.org, w.chapter, reader, name, email, status, at]);
      const copy = (await q("select c.* from private.notification_copy c join public.member_profiles p on p.language = c.lang where p.id = $1 and c.key = $2", [reader, `requests.suggestion.${status}`])).rows[0];
      const body = (who) => copy.body.replace("{name}", who).replace("{chapter}", "Rowan chapter");
      await old(reader, copy.title, body(name), { key: copy.key, kind: "general", at });
      return { title: copy.title, body };
    }

    it("names a deleted account once the person suggested deletes theirs, and nobody else's answer changes", async () => {
      const email = `${w.person}@notice-proof.invalid`;
      const approved = await suggestion(w.reader, "approved", email);
      const declined = await suggestion(w.spanish, "declined", email);
      const else_ = await suggestion(w.reader, "declined", "someone-else@notice-proof.invalid", { name: "Fictional Kit Other", at: "2026-11-03T12:00:00Z" });
      await remove(w.person);
      expect(await texts(w.reader)).toEqual([[approved.title, approved.body(GONE.en)], [else_.title, else_.body("Fictional Kit Other")]]);
      expect(await texts(w.spanish)).toEqual([[declined.title, declined.body(GONE.es)]]);
    });

    it("sent earlier: keeps the name while the suggestion has it, and loses it when the suggestion was cleared", async () => {
      const kept = await suggestion(w.reader, "approved", "someone-else@notice-proof.invalid", { name: "Fictional Kit Other" });
      const cleared = await suggestion(w.spanish, "approved", "gone@notice-proof.invalid");
      await q("update public.member_requests set invitee_name = null, invitee_email = null where requester_user_id = $1", [w.spanish]);
      await q(earlierNotices);
      expect(await texts(w.reader)).toEqual([[kept.title, kept.body("Fictional Kit Other")]]);
      expect(await texts(w.spanish)).toEqual([[cleared.title, cleared.body(GONE.es)]]);
      expect(await links()).toEqual([]);
    });
  });

  it("takes at most 5,000 with the deletion, and the daily job the rest", async () => {
    await signedIn(null);
    await q(`with sent as (insert into public.member_notifications(user_id, title, body, kind, copy_key)
        select $1, $3 || ' posted in a chapter channel you follow', 'Open Messages to read it.', 'messages', 'channel.post' from generate_series(1, 5040) returning id)
      insert into private.member_notification_named_accounts(notification_id, account_id, title, body)
      select id, $2, 'Deleted account posted in a campaign channel you follow', 'Open Messages to read it.' from sent`, [w.reader, w.person, NAME]);
    const named = async () => (await q("select count(*)::integer n from public.member_notifications where user_id = $1 and title like $2", [w.reader, `${NAME}%`])).rows[0].n;
    await remove(w.person);
    expect(await named()).toBe(40);
    const daily = (await q("select command from cron.job where jobname = 'union-ground-organization-retention'")).rows[0].command;
    expect(daily).toContain("select private.clear_deleted_account_notice_names(null, 20000);");
    expect((await q("select private.clear_deleted_account_notice_names(null, 20000) n")).rows[0].n).toBe(40);
    expect(await named()).toBe(0);
    expect((await q("select private.clear_deleted_account_notice_names(null, 20000) n")).rows[0].n).toBe(0);
  });

  it("keeps the names of people who have an account when the daily job runs", async () => {
    await notify(w.person, w.reader, "task.assigned", { name: NAME }, "tasks");
    await q("select private.clear_deleted_account_notice_names(null, 20000)");
    expect((await texts(w.reader))[0][0]).toBe(`${NAME} assigned you a task`);
    expect(await links()).toHaveLength(1);
  });

  describe("notifications sent before this change", () => {
    it("are linked to the one account with that name, and lose the name when it is deleted", async () => {
      await old(w.reader, `${NAME} assigned you a task`, "Open Tasks to see what is on your list.");
      await old(w.spanish, "Nuevo comentario de tarea", `${NAME} agregó una actualización a una tarea que sigues.`, { key: "task.comment" });
      const before = [await notices(w.reader), await notices(w.spanish)];
      for (let pass = 0; pass < 2; pass += 1) {
        if (pass) await q("delete from private.member_notification_named_accounts where account_id = $1", [w.person]);
        await q(earlierNotices);
        expect([await notices(w.reader), await notices(w.spanish)]).toEqual(before);
      }
      await remove(w.person);
      expect(await texts(w.reader)).toEqual([["Deleted account assigned you a task", "Open Tasks to see what is on your list."]]);
      expect(await texts(w.spanish)).toEqual([["Nuevo comentario de tarea", "Cuenta eliminada agregó una actualización a una tarea que sigues."]]);
    });

    it("say Someone when nobody has that name, when two people have it, and when the only one joined later", async () => {
      await old(w.reader, "Fictional Gone Person assigned you a task", "Open Tasks to see what is on your list.");
      await old(w.spanish, "Asigna un mentor a Fictional Gone Person", "Fictional Gone Person se unió a Rowan chapter. Abre Apoyo para trabajadores y luego Mentoría para asignarle un mentor.", { key: "member.mentor_pairing", kind: "general" });
      await account("Fictional Twin");
      await account("Fictional Twin");
      await old(w.reader, "A task was archived", "Fictional Twin archived a task that was on your list.", { key: "task.deleted" });
      await account("Fictional Late", { createdAt: "2026-12-01T12:00:00Z" });
      await old(w.reader, "Fictional Late booked time with you", "Open your Committee desk to see your schedule.", { kind: "appointments", key: "appointment.booked.steward" });
      for (let pass = 0; pass < 2; pass += 1) {
        await q(earlierNotices);
        expect((await texts(w.reader)).sort()).toEqual([
          ["Someone assigned you a task", "Open Tasks to see what is on your list."],
          ["A task was archived", "Someone archived a task that was on your list."],
          ["Someone booked time with you", "Open your Committee desk to see your schedule."],
        ].sort());
        expect(await texts(w.spanish)).toEqual([["Asigna un mentor a Alguien", "Alguien se unió a Rowan chapter. Abre Apoyo para trabajadores y luego Mentoría para asignarle un mentor."]]);
      }
      expect(await links()).toEqual([]);
    });

    it("follow the post a channel notification came from, not the name", async () => {
      const twin = await account("Fictional Gone Twin");
      const gone = await account("Fictional Gone Twin");
      const [space, thread] = [randomUUID(), randomUUID()];
      await signedIn(twin);
      await q("insert into public.chapter_spaces(id, chapter_id, name) values ($1, $2, 'Rowan channel')", [space, w.chapter]);
      await q("insert into public.chapter_threads(id, space_id, chapter_id, title) values ($1, $2, $3, 'Rowan thread')", [thread, space, w.chapter]);
      const posted = async (author, at) => {
        await signedIn(author);
        await q("insert into public.chapter_thread_posts(thread_id, chapter_id, author_id, body, created_at) values ($1, $2, $3, 'Fictional words', $4)", [thread, w.chapter, author, at]);
        const id = await old(w.reader, "Fictional Gone Twin posted in a campaign channel you follow", "Open Messages to read it.", { key: "channel.post", kind: "messages", at });
        await q("update public.member_notifications set notice_channel_thread_id = $2 where id = $1", [id, thread]);
        return id;
      };
      const theirs = await posted(twin, "2026-11-03T12:00:00Z");
      const lost = await posted(gone, "2026-11-04T12:00:00Z");
      await signedIn(null);
      await remove(gone);
      await q(earlierNotices);
      const title = async (id) => (await q("select title from public.member_notifications where id = $1", [id])).rows[0].title;
      expect(await title(theirs)).toBe("Fictional Gone Twin posted in a campaign channel you follow");
      expect(await title(lost)).toBe("Deleted account posted in a campaign channel you follow");
      await remove(twin);
      expect(await title(theirs)).toBe("Deleted account posted in a campaign channel you follow");
    });

    it("prefer the person who shares an organization with the reader", async () => {
      const elsewhere = randomUUID();
      await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Other Local', 'America/New_York', 'union')", [elsewhere]);
      const stranger = await account(NAME, { org: elsewhere, chapter: null });
      await old(w.reader, `${NAME} assigned you a task`, "Open Tasks to see what is on your list.");
      await q(earlierNotices);
      await remove(stranger);
      expect((await texts(w.reader))[0][0]).toBe(`${NAME} assigned you a task`);
      await remove(w.person);
      expect((await texts(w.reader))[0][0]).toBe("Deleted account assigned you a task");
    });

    it("are found in wordings that are no longer sent", async () => {
      await old(w.reader, "A task was removed", "Fictional Gone Person deleted a task that was on your list.", { key: "task.deleted" });
      await old(w.spanish, "Una tarea volvió a tu lista", "Fictional Gone Person restauró una tarea que había sido eliminada.", { key: "task.restored" });
      await q(earlierNotices);
      expect(await texts(w.reader)).toEqual([["A task was removed", "Someone deleted a task that was on your list."]]);
      expect(await texts(w.spanish)).toEqual([["Una tarea volvió a tu lista", "Alguien restauró una tarea que había sido eliminada."]]);
    });

    it("are left alone when they name nobody, or are the reader's own words", async () => {
      const reminder = (await q("insert into public.member_message_reminders(owner_id, source_kind, title, remind_at, status, audience, time_zone) values ($1, 'personal', 'x', now(), 'scheduled', 'me', 'America/New_York') returning id", [w.reader])).rows[0].id;
      const rows = [
        ["Fictional Gone Person assigned you a task", "Open Tasks to see what is on your list.", { kind: "general", key: "workflow.reminder.personal", reminder }],
        ["Meeting minutes published", "Fictional Gone Person is ready in My campaign, under The record.", { kind: "general", key: "institutional.minutes.published" }],
        ["Fictional Gone Person assigned you a task", "Something else", {}],
        ["Someone assigned you a task", "Open Tasks to see what is on your list.", {}],
        ["Task reminder", "Reminder for Fictional Gone Person. Open Reminders for details.", { kind: "general", key: "workflow.reminder.task" }],
      ];
      for (const [title, body, options] of rows) await old(w.reader, title, body, options);
      await q(earlierNotices);
      expect((await texts(w.reader)).sort()).toEqual(rows.map(([title, body]) => [title, body]).sort());
      expect(await links()).toEqual([]);
    });
  });

  it("gives no API role the account behind a notification", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await q("select has_table_privilege($1, 'private.member_notification_named_accounts', 'select, insert, update, delete') as any", [role])).rows[0].any, role).toBe(false);
      expect((await q("select has_function_privilege($1, 'private.clear_deleted_account_notice_names(uuid, integer)', 'execute') as any", [role])).rows[0].any, role).toBe(false);
    }
  });
});
