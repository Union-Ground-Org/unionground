// @vitest-environment node
//
// #15730: the website's own reads and saves, over HTTP, on a real database. What
// a page reads is what the save functions compare with, to the last digit of a
// time. With the migration a save made from an older read is refused and
// changes nothing; without it the same calls still save.
//
// Disposable database only: the fictional organization is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl, assertDisposableStorageStatus } from "../scripts/run-required-db-proofs.mjs";
import { loadAccessibleKnowledgeArticles } from "../src/features/knowledge/knowledgeArticlesApi.js";
import { createMemberOperationsAdapter } from "../src/features/memberOperations/adapter.js";
import { readWelcomeStep, setWelcomeCampaignState, setWelcomeEnrollmentState } from "../src/features/memberOperations/welcomeSaves.js";
import { createMemberSupportAdapter } from "../src/features/memberSupport/adapter.js";
import { moveOnboardingStep, readOnboardingStep } from "../src/features/memberSupport/onboardingSteps.js";
import { createChapterAccessApi } from "../src/lib/chapterAccessApi.js";
import { readDocumentNow } from "../src/lib/chapterDocumentEdit.js";
import { loadInstitutionalRecordsWorkspace, loadMinutesPreEventNotices, saveChapterContactLog, saveMinutesPreEventNotice } from "../src/lib/institutionalRecordsApi.js";
import { createChapterDocument, createChapterSpace, readChapterDocument, readChapterSpace, saveChapterKnowledgeArticle, updateChapterDocumentContent, updateChapterSpaceContent } from "../src/lib/memberApi.js";
import { SharedEditStop } from "../src/lib/sharedFormEdit.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the website's staff saves on a disposable database", () => {
  const ids = Object.fromEntries(["org", "member"].map((key) => [key, randomUUID()]));
  const chapter = `staff-api-${ids.org}`, event = `staff-api-event-${ids.org}`;
  let admin, client, actor, checks;

  const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0]?.v;
  // `edit(seen, value)` saves a new value from what was read; `read` reads again.
  // The older read is refused afterwards, and the newer one saves once more.
  async function proveStale(read, edit, valueOf, refuses = checks) {
    const opened = await read();
    await edit(opened, "Theirs");
    const newer = await read();
    expect(valueOf(newer)).toBe("Theirs");
    const late = await edit(opened, "Mine").catch((error) => error);
    if (refuses) {
      expect(late).toBeInstanceOf(SharedEditStop);
      expect(await read()).toEqual(newer);
    } else expect(late).not.toBeInstanceOf(Error);
    await edit(await read(), "Again");
    expect(valueOf(await read())).toBe("Again");
  }

  beforeAll(async () => {
    const connectionString = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    admin = new pg.Client({ connectionString, application_name: "staff-saves-api" });
    await admin.connect();
    checks = await one("select exists(select 1 from pg_proc where oid = to_regproc('private.assert_saw_current')) v");
    const status = assertDisposableStorageStatus(JSON.parse(readFileSync(process.env.PRIVATE_FILE_STORAGE_STATUS_FILE, "utf8")), connectionString);
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const email = `staff-api-${randomUUID()}@example.invalid`, password = `Synthetic!${randomUUID()}`;
    const created = await createClient(status.API_URL, status.SERVICE_ROLE_KEY, options).auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    ids.admin = created.data.user.id;
    await admin.query("begin");
    await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [ids.org, chapter]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9797)", [chapter, ids.org]);
    // A password session is enough in this organization.
    await admin.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,false)", [ids.org]);
    await admin.query("insert into auth.users(id,email) values($1,$2)", [ids.member, `${ids.member}@example.invalid`]);
    for (const [id, name] of [[ids.admin, "Fictional Admin"], [ids.member, "Fictional Member"]]) {
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, id]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name]);
    }
    await admin.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [ids.org, ids.admin]);
    await admin.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids.admin, chapter]);
    await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids.admin, chapter]);
    await admin.query("insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id) values($1,'General meeting',now()+interval '30 days','Hall','Monthly meeting','SG-API123',9797,$2)", [event, chapter]);
    await admin.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'features.automation.minutes_pre_event_notice','true') on conflict (organization_id,setting_key) do update set value=excluded.value", [ids.org]);
    await admin.query("commit");
    client = createClient(status.API_URL, status.ANON_KEY, options);
    const session = await client.auth.signInWithPassword({ email, password });
    if (session.error) throw session.error;
    actor = { userId: ids.admin, selectedOrganizationId: ids.org, membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true };
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await admin.query("rollback").catch(() => {});
    const people = [ids.admin, ids.member].filter(Boolean);
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
      join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
      where c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
    const values = { organization_id: [ids.org], chapter_id: [chapter], user_id: people };
    for (const { s, t, k } of rows) await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
    await admin.query("delete from public.member_admin_audit where actor = any($1)", [people]);
    await admin.query("delete from private.chapter_contact_log_audit where actor_id = any($1)", [people]);
    await admin.query("delete from public.member_profiles where id = any($1)", [people]);
    await admin.query("delete from public.chapters where id = $1", [chapter]);
    await admin.query("delete from public.organizations where id = $1", [ids.org]);
    await admin.query("commit");
    await admin.query("delete from auth.users where id = any($1)", [people]);
    await admin.end();
  }, 60_000);

  it("committee and steward settings", async () => {
    const api = createChapterAccessApi(client);
    const load = () => api.load(chapter, { members: 0, units: 0, committees: 0 }, "");
    const fields = (row, purpose) => ({ id: row?.id, name: row?.name ?? "Safety", purpose, startsOn: row?.starts_on ?? "2026-01-01", endsOn: row?.ends_on ?? "", grievanceAccess: row?.grievance_access ?? false });
    await api.saveCommittee(chapter, fields(null, "Safe work"));
    await proveStale(async () => (await load()).committees[0], (seen, purpose) => api.saveCommittee(chapter, fields(seen, purpose), seen), (row) => row.purpose);
    // Giving grievance access back is said with what was seen.
    const seen = (await load()).committees[0];
    expect(await api.saveCommittee(chapter, { ...fields(seen, "Again"), grievanceAccess: true }, seen)).toMatchObject({ grievance_access: true });

    const none = (await load()).policy;
    await api.setPolicy(chapter, true, "chapter", none);
    const late = await api.setPolicy(chapter, false, "local", none).catch((error) => error);
    if (checks) {
      expect(late).toBeInstanceOf(SharedEditStop);
      expect((await load()).policy).toMatchObject({ steward_grievances: true, steward_breadth: "chapter" });
    } else expect(late).toEqual({ updated: true });
  }, 60_000);

  it("space and document", async () => {
    await createChapterSpace(client, { name: "Bargaining", description: "", visibility: "chapter", nameEs: "Negociación" });
    const space = await one("select id v from public.chapter_spaces where chapter_id=$1 and name='Bargaining'", [chapter]);
    await proveStale(() => readChapterSpace(client, space), (seen, description) => updateChapterSpaceContent(client, space, { name: seen.name, description, visibility: seen.visibility, seen }), (row) => row.description);

    await createChapterDocument(client, { title: "Plan", documentType: "policy", summary: "", body: "Words\n\nMore words", visibility: "chapter", status: "draft" });
    const document = await one("select id v from public.chapter_documents where chapter_id=$1", [chapter]);
    await proveStale(() => readDocumentNow((id) => readChapterDocument(client, id), document),
      (seen, summary) => updateChapterDocumentContent(client, document, { ...seen, summary, seen }, "save"), (row) => row.summary);
  }, 60_000);

  it("minutes notice and contact entry", async () => {
    const minutes = await client.rpc("save_institutional_record", { p_record_id: null, p_record_type: "minutes", p_title: "June minutes", p_body: "What was said", p_occurred_at: new Date().toISOString(), p_visibility: "chapter", p_action: "publish" });
    expect(minutes.error).toBeNull();
    const recordId = minutes.data.id;
    const notice = async () => (await loadMinutesPreEventNotices(client)).notices.find((item) => item.recordId === recordId) ?? null;
    const save = (seen, audience, hoursBefore) => saveMinutesPreEventNotice(client, { recordId, eventId: event, audience, hoursBefore, seen });
    await save(null, "stewards_only", 24);
    const seen = await notice();
    await save(seen, "stewards_only", 48);
    for (const older of [null, seen]) {
      const late = await save(older, "all_members", "").catch((error) => error);
      if (checks) {
        expect(late).toBeInstanceOf(SharedEditStop);
        expect(await notice()).toMatchObject({ audience: "stewards_only", hoursBefore: 48 });
      } else expect(late).toMatchObject({ audience: "all_members" });
    }
    expect(await save(await notice(), "all_members", "")).toMatchObject({ audience: "all_members", hoursBefore: null });

    const entry = { contactKind: "management", channel: "phone", purpose: "Schedule", outcome: "", occurredAt: "2026-12-01T15:30:42.123456Z", followUpAt: null };
    await saveChapterContactLog(client, { ...entry, summary: "First words" });
    // The contact log takes the values in its own, later migration. Until then
    // its save goes as before, also beside functions that already refuse.
    const contactRefuses = await one("select 'p_expected' = any(proargnames) v from pg_proc where oid = 'public.save_chapter_contact_log'::regproc");
    await proveStale(async () => (await loadInstitutionalRecordsWorkspace(client)).contacts[0],
      (row, summary) => saveChapterContactLog(client, { ...entry, contactId: row.id, occurredAt: row.occurred_at, summary, seen: row }), (row) => row.summary, contactRefuses);
  }, 60_000);

  it("Compass source and onboarding step", async () => {
    const source = { kind: "faq", title: "Breaks", articleRef: "Guide 1", keywords: ["breaks"], status: "draft", confirmVerified: false, chapterId: null };
    await saveChapterKnowledgeArticle(client, { ...source, body: "Ten minutes" });
    await proveStale(async () => (await loadAccessibleKnowledgeArticles(client, { chapterId: chapter }))[0],
      (seen, body) => saveChapterKnowledgeArticle(client, { ...source, articleId: seen.id, body, seenVersion: seen.version }), (article) => article.body);

    const adapter = createMemberSupportAdapter(client);
    const save = (write) => adapter.saveOnboardingStep(actor, write);
    const steps = [];
    for (const [index, title] of ["Welcome", "Union card"].entries()) steps.push((await save({ title, description: "", position: index + 1, active: true })).id);
    await proveStale(() => readOnboardingStep(client, ids.org, steps[0]), (seen, description) => save({ stepId: steps[0], ...seen, description, seen }), (step) => step.description);
    // A move is three saves of two steps; each names the one before it.
    await moveOnboardingStep(client, ids.org, steps[0], "down", steps[1], save);
    expect((await readOnboardingStep(client, ids.org, steps[0])).position).toBe(2);
    expect((await readOnboardingStep(client, ids.org, steps[1])).position).toBe(1);
  }, 60_000);

  it("welcome message, campaign and enrollment", async () => {
    const adapter = createMemberOperationsAdapter(client);
    const { id: campaignId } = await adapter.saveWelcomeCampaign(actor, { name: "First week", state: "paused" });
    const { id: stepId } = await adapter.saveWelcomeStep(actor, { campaignId, position: 0, delayDays: 1, locale: "es", subject: "Hola", body: "Bienvenida", active: false });
    await proveStale(() => readWelcomeStep(adapter, actor, campaignId, stepId), (seen, body) => adapter.saveWelcomeStep(actor, { campaignId, stepId, ...seen, body, seen }), (step) => step.body);

    await adapter.enrollWelcome(actor, { campaignId, memberUserId: ids.member }).catch(() => {});
    if (!(await one("select count(*)::int v from public.member_welcome_enrollments where campaign_id=$1", [campaignId]))) {
      await admin.query("insert into public.member_welcome_enrollments(organization_id,campaign_id,member_user_id) values($1,$2,$3)", [ids.org, campaignId, ids.member]);
    }
    const shown = async () => (await adapter.readWelcomeCampaigns(actor)).find((campaign) => campaign.id === campaignId);
    const opened = await shown();
    const state = opened.enrollments[0].state === "active" ? "paused" : "active";
    await setWelcomeEnrollmentState(adapter, actor, campaignId, opened.enrollments[0], state);
    await setWelcomeCampaignState(adapter, actor, opened, "archived");
    const stored = await shown();
    expect([stored.state, stored.enrollments[0].state]).toEqual(["archived", state]);
    if (!checks) return;
    await expect(adapter.saveWelcomeCampaign(actor, { campaignId, name: opened.name, state: "active", seen: opened })).rejects.toBeInstanceOf(SharedEditStop);
    await expect(adapter.transitionWelcome(actor, { enrollmentId: opened.enrollments[0].id, state: "cancelled", seen: opened.enrollments[0] })).rejects.toBeInstanceOf(SharedEditStop);
    expect(await shown()).toEqual(stored);
  }, 60_000);

  // The first answer was lost, a colleague put the item back, and the person
  // presses again. The values are as they were; the save's name or the item's
  // own stamp tells.
  it("a save that arrived and was changed back", async () => {
    const api = createChapterAccessApi(client), operations = createMemberOperationsAdapter(client);
    const load = () => api.load(chapter, { members: 0, units: 0, committees: 0 }, "");
    async function proveBack(read, save) {
      const opened = await read();
      const [first, never] = [randomUUID(), randomUUID()];
      const press = (value, attempt) => save(value, { ...opened, ...attempt });
      await press("mine", { save: first, unanswered: [never] });
      await save("before", await read());
      const kept = await read();
      const again = await press("mine", { save: randomUUID(), unanswered: [never, first] }).catch((error) => error);
      if (!checks) return expect(again).not.toBeInstanceOf(Error);
      expect(again).toBeInstanceOf(SharedEditStop);
      expect(again.reason).toBe("unclear");
      return expect(await read()).toEqual(kept);
    }
    const { id } = await api.saveCommittee(chapter, { name: "Health", purpose: "before", startsOn: "2026-01-01", endsOn: "", grievanceAccess: false });
    await proveBack(async () => (await load()).committees.find((row) => row.id === id),
      (purpose, seen) => api.saveCommittee(chapter, { id, name: "Health", purpose, startsOn: "2026-01-01", endsOn: "", grievanceAccess: false }, seen));
    await api.setPolicy(chapter, false, "chapter", (await load()).policy);
    await proveBack(async () => (await load()).policy, (value, seen) => api.setPolicy(chapter, value === "mine", "chapter", seen));

    const { id: campaignId } = await operations.saveWelcomeCampaign(actor, { name: "Second week", state: "paused" });
    const campaign = async () => (await operations.readWelcomeCampaigns(actor)).find((row) => row.id === campaignId);
    await proveBack(campaign, (value, seen) => operations.saveWelcomeCampaign(actor, { campaignId, name: "Second week", state: value === "mine" ? "draft" : "paused", seen }));
    const { id: stepId } = await operations.saveWelcomeStep(actor, { campaignId, position: 0, delayDays: 1, locale: "en", subject: "Hello", body: "before", active: false });
    await proveBack(() => readWelcomeStep(operations, actor, campaignId, stepId), (body, seen) => operations.saveWelcomeStep(actor, { campaignId, stepId, ...seen, body, seen }));
    await admin.query("insert into public.member_welcome_enrollments(organization_id,campaign_id,member_user_id,state) values($1,$2,$3,'paused')", [ids.org, campaignId, ids.member]);
    await proveBack(async () => (await campaign()).enrollments[0], (value, seen) => operations.transitionWelcome(actor, { enrollmentId: seen.id, state: value === "mine" ? "active" : "paused", seen }));

    // The others carry a time of change, which moves with a save that puts the
    // same values back. It is read with the values, to the last digit.
    const space = await one("select id v from public.chapter_spaces where chapter_id=$1 limit 1", [chapter]);
    const document = await one("select id v from public.chapter_documents where chapter_id=$1 limit 1", [chapter]);
    const step = await one("select id v from public.organization_onboarding_steps where organization_id=$1 limit 1", [ids.org]);
    const support = createMemberSupportAdapter(client);
    for (const [read, save] of [
      [async () => { const row = await readChapterSpace(client, space); return { ...row, stamp: row.updated_at }; }, (row) => updateChapterSpaceContent(client, space, { name: row.name, description: row.description, visibility: row.visibility, seen: row })],
      [() => readDocumentNow((key) => readChapterDocument(client, key), document), (now) => updateChapterDocumentContent(client, document, { ...now, seen: now }, "save")],
      [() => readOnboardingStep(client, ids.org, step), (now) => support.saveOnboardingStep(actor, { stepId: step, ...now, seen: now })],
    ]) {
      const before = await read();
      await save(before);
      expect(before.stamp).toBeTruthy();
      expect((await read()).stamp).not.toBe(before.stamp);
    }
  }, 60_000);
});
