// @vitest-environment node
//
// BUG-UG-STEWARD-TOOLS-NEED-A-ROLE-NO-STEWARD-CAN-HOLD-20261224 (#15805)
//
// Since 20261113115000 a Steward is appointed in a chapter, with a unit, and
// nobody can be given the organization-wide Steward role. "Brief this thread"
// and "Prepare task" in Messages, a correction to an article imported from a
// file, and the Steward file library still asked for that role and refused
// every Steward. This proof runs
// the applied schema in both directions: what a Steward with a unit can do now,
// and what stays refused. Every case is one transaction that is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql, sqlObjectsNamed } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "steward_briefings_articles_and_shared_files";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
// What a newer file must not have replaced, or this file's undo refuses.
const REPLACED = [
  "public.propose_compass_workspace_action", "private.record_knowledge_workflow_provenance", "public.review_steward_library_file", "private.mi1_w2_project_knowledge_file",
  "private.mi1_w2_download_knowledge_file", "public.get_knowledge_file_storage_target", "private.can_read_organization_knowledge_object",
];
import { saveChapterKnowledgeArticle } from "../src/lib/memberApi.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const DIGEST = "a".repeat(64);
const STAFF_TABLES = ["public.member_roles", "public.member_role_chapters"];

live("the gates a chapter Steward meets in Messages and in the library", () => {
  let db;
  let w;

  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  // Runs one statement as a person and answers its value, or the refusal.
  async function as(name, sql, args = [], { aal = "aal2", role = "authenticated" } = {}) {
    await owner();
    await db.query("savepoint call");
    try {
      const person = w.people[name];
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(role === "service_role"
        ? { role } : { sub: person.id, session_id: person.session, role, aal })]);
      await db.query(`set local role ${role}`);
      const { rows } = await db.query(sql, args);
      await owner();
      await db.query("release savepoint call");
      return { value: rows[0]?.value };
    } catch (error) {
      await db.query("rollback to savepoint call");
      await db.query("release savepoint call");
      await owner();
      return { code: error.code, message: error.message };
    }
  }
  const good = (answer) => { expect(answer.code, answer.message).toBeUndefined(); return answer.value; };

  async function person(name, { chapter = w.chapter, org = w.org } = {}) {
    const id = randomUUID(), session = randomUUID();
    w.people[name] = { id, session };
    await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
    return id;
  }
  const chapterRole = async (name, role, chapter = w.chapter) => {
    for (const table of STAFF_TABLES) {
      await db.query(`insert into ${table}(user_id,role,chapter_id) values($1,$2,$3)`, [w.people[name].id, role, chapter]);
    }
  };
  const limitTo = (name, unit, chapter = w.chapter) => db.query(
    "insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [w.people[name].id, chapter, unit]);
  const endRole = async (name) => {
    for (const table of [...STAFF_TABLES].reverse()) await db.query(`delete from ${table} where user_id=$1`, [w.people[name].id]);
  };
  const organizationRole = (name, role) => db.query(
    "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [w.org, w.people[name].id, role]);
  async function conversation(name, { steward = null, org = w.org } = {}) {
    const id = randomUUID(), message = randomUUID();
    await db.query("insert into public.member_conversations(id,user_id,organization_id,title,steward_user_id) values($1,$2,$3,'Fictional thread',$4)",
      [id, w.people[name].id, org, steward && w.people[steward].id]);
    await db.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'member','Fictional member','My shift changed without notice')",
      [message, id, w.people[name].id]);
    return { id, message };
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-gates-15805-proof" });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });

  beforeEach(async () => {
    await db.query("begin");
    const org = randomUUID(), foreignOrg = randomUUID();
    w = { org, foreignOrg, chapter: `cedar-${org}`, birch: `birch-${org}`, foreign: `ridge-${foreignOrg}`, people: {}, unitA: randomUUID(), unitB: randomUUID() };
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Harbor'),($2::uuid,$2::text,'Fictional Ridge')", [org, foreignOrg]);
    await db.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true),(true,$2,true)", [org, foreignOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$4,9960),($2,$2,$2,$4,9961),($3,$3,$3,$5,9962)",
      [w.chapter, w.birch, w.foreign, org, foreignOrg]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$3,$4,'Fictional unit A'),($2,$3,$4,'Fictional unit B')", [w.unitA, w.unitB, org, w.chapter]);
    for (const name of ["admin", "unitSteward", "otherSteward", "organizationSteward", "coordinator", "endedSteward", "memberA", "memberB"]) await person(name);
    await person("birchSteward", { chapter: w.birch });
    await person("foreignSteward", { chapter: w.foreign, org: foreignOrg });
    await chapterRole("admin", "admin");
    await organizationRole("admin", "admin");
    await organizationRole("organizationSteward", "steward");
    await chapterRole("organizationSteward", "steward");
    for (const name of ["unitSteward", "otherSteward", "endedSteward"]) { await chapterRole(name, "steward"); await limitTo(name, w.unitA); }
    await endRole("endedSteward");
    await chapterRole("coordinator", "coordinator");
    await chapterRole("birchSteward", "steward", w.birch);
    await chapterRole("foreignSteward", "steward", w.foreign);
    for (const [name, unit] of [["memberA", w.unitA], ["memberB", w.unitB], ["unitSteward", w.unitA]]) {
      good(await as("admin", "select public.set_chapter_access_member($1,$2,$3,null,true) value", [w.chapter, w.people[name].id, unit]));
    }
  });
  afterEach(async () => { await db.query("rollback"); await db.query("reset role"); });

  it("comes off and goes on again: the undo and a second apply leave the schema as it was", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    // A request path kept as a value in a list ('/rpc/name', 20261221067226) names
    // a function without touching it. Every other mention still counts.
    const later = laterMigrationsNaming(findMigrationName(FRAGMENT), REPLACED).map(({ name }) => ({
      name, hits: sqlObjectsNamed(readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8").replace(/'\/rpc\/[a-z0-9_]+'/g, "''"), REPLACED),
    }));
    // An empty transaction: a table with checks still to run cannot be altered,
    // and the fictional people above would not pass theirs (an organization-wide
    // Steward needs a unit in every chapter, which no test here is about).
    await db.query("rollback");
    await db.query("begin");
    if (later.some((entry) => entry.hits.some((hit) => REPLACED.includes(hit)))) {
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const after = await schemaDigest(db);
    await db.query(undo);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect(undone.columns).not.toBe(after.columns);
    const started = performance.now();
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    // Its tables stay locked from the first ALTER to the end: never longer than all of it.
    const took = Math.round(performance.now() - started);
    process.stdout.write(`DB APPLY TIME ${FRAGMENT}: the whole second apply took ${took} ms\n`);
    expect(took).toBeLessThan(12000);
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);

  const NOT_AUTHORIZED = { code: "42501", message: "not authorized" };
  const gate = (name, options) => as(name, "select public.authorize_message_briefing() value", [], options);
  const engagement = (name) => as(name, "select public.authorize_engagement_staff() value");
  const context = (name, target, kind = "private") => as(name, "select public.get_compass_ai_context('briefing',$1::jsonb) value", [JSON.stringify({ p_source_kind: kind, p_target_id: target })]);
  const save = (name, target, revision, kind = "private") => as(name, "select public.persist_compass_message_briefing($1,$2,'Fictional summary','[\"Ask for the schedule\"]',$3) value", [kind, target, revision]);
  const propose = (name, source, kind = "message") => as(name, "select public.propose_compass_workspace_action($1,$2,'Ask for the schedule') value", [kind, source]);

  describe("Brief this thread", () => {
    it("accepts every live staff role of the chapter, also one limited to a unit, and the organization-wide role as before", async () => {
      for (const name of ["unitSteward", "coordinator", "organizationSteward", "admin"]) expect(await gate(name), name).toEqual({ value: true });
    });

    it("refuses an ended Steward, a member, a session without the second step and a visitor", async () => {
      for (const name of ["endedSteward", "memberA"]) expect(await gate(name), name).toEqual(NOT_AUTHORIZED);
      expect((await gate("unitSteward", { aal: "aal1" })).code).toBe("42501");
      expect(await gate("unitSteward", { role: "anon" })).toMatchObject({ code: "42501", message: expect.stringMatching(/permission denied/u) });
      // Without an enrolled second factor, where the organization asks for one.
      await db.query("delete from auth.mfa_factors where user_id=$1", [w.people.unitSteward.id]);
      expect(await gate("unitSteward")).toEqual(NOT_AUTHORIZED);
    });

    it("refuses a Steward whose membership ended, or who is visiting a chapter where they hold no role", async () => {
      await db.query("savepoint ended");
      await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [w.people.unitSteward.id]);
      expect((await gate("unitSteward")).code).toBe("42501");
      await db.query("rollback to savepoint ended");
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [w.people.unitSteward.id, w.birch]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.people.unitSteward.id, w.birch]);
      expect(await gate("unitSteward")).toEqual(NOT_AUTHORIZED);
    });

    it("leaves the engagement studio's gate as it is", async () => {
      for (const name of ["unitSteward", "coordinator"]) expect(await engagement(name), name).toEqual(NOT_AUTHORIZED);
      for (const name of ["organizationSteward", "admin"]) expect(await engagement(name), name).toEqual({ value: true });
    });

    it("briefs a thread the Steward can read, and saves the briefing", async () => {
      const thread = await conversation("memberA");
      const read = good(await context("unitSteward", thread.id));
      expect(read.organization_id).toBe(w.org);
      expect(read.data.messages.map((message) => message.id)).toEqual([thread.message]);
      expect(good(await save("unitSteward", thread.id, read.data.sourceRevision))).toMatchObject({ targetId: thread.id, summary: "Fictional summary" });
    });

    it("opens no thread the Steward cannot read", async () => {
      const threads = {
        "a member outside the unit": await conversation("memberB"),
        "a thread addressed to another Steward": await conversation("memberA", { steward: "otherSteward" }),
      };
      for (const [label, thread] of Object.entries(threads)) {
        expect(await context("unitSteward", thread.id), label).toMatchObject({ code: "P0002" });
      }
      const revision = good(await context("organizationSteward", threads["a member outside the unit"].id)).data.sourceRevision;
      expect(await save("unitSteward", threads["a member outside the unit"].id, revision)).toMatchObject({ code: "P0002" });
      const thread = await conversation("memberA");
      // The gate answers the role only; the thread's own rules refuse these.
      for (const name of ["birchSteward", "foreignSteward", "coordinator"]) {
        expect(await gate(name), name).toEqual({ value: true });
        expect(await context(name, thread.id), name).toMatchObject({ code: "P0002" });
      }
    });
  });

  describe("Prepare task", () => {
    const decide = (name, id, verdict) => as(name, "select public.decide_compass_workspace_action($1,$2) value", [id, verdict]);

    it("prepares and creates the task for a Steward with a unit", async () => {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: w.people.admin.id, session_id: w.people.admin.session, role: "authenticated", aal: "aal2" })]);
      await db.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values($1,'General',$2) on conflict do nothing", [w.chapter, w.people.admin.id]);
      const thread = await conversation("memberA");
      const action = good(await propose("unitSteward", thread.message));
      expect(action).toMatchObject({ sourceKind: "message", sourceId: thread.message, state: "proposed", title: "Follow up on member message" });
      // A proposal belongs to the person who made it.
      expect((await decide("otherSteward", action.id, "confirm")).code).toBe("55000");
      const decided = good(await decide("unitSteward", action.id, "confirm"));
      expect(decided, JSON.stringify(decided)).toMatchObject({ state: "confirmed", taskId: expect.any(String) });
    });

    it("takes no message the Steward cannot read", async () => {
      const outside = await conversation("memberB");
      const addressed = await conversation("memberA", { steward: "otherSteward" });
      const thread = await conversation("memberA");
      for (const [name, source] of [["unitSteward", outside.message], ["unitSteward", addressed.message], ["unitSteward", randomUUID()],
        ["birchSteward", thread.message], ["foreignSteward", thread.message], ["coordinator", thread.message]]) {
        expect(await propose(name, source), name).toEqual({ code: "P0002", message: "not found" });
      }
      for (const name of ["endedSteward", "memberA"]) expect(await propose(name, thread.message), name).toEqual(NOT_AUTHORIZED);
      expect(good(await propose("otherSteward", addressed.message)).state).toBe("proposed");
    });

    it("keeps the engagement studio's gate for every other source, and the organization-wide role for all of them", async () => {
      for (const kind of ["broadcast", "notification", "survey", "case", "other", null]) {
        expect(await propose("unitSteward", randomUUID(), kind), String(kind)).toEqual(NOT_AUTHORIZED);
      }
      const outside = await conversation("memberB");
      for (const [kind, source] of [["message", outside.message], ["broadcast", "fictional-broadcast"], ["survey", "fictional-survey"]]) {
        expect(good(await propose("organizationSteward", source, kind)), kind).toMatchObject({ sourceKind: kind, state: "proposed" });
      }
      expect((await propose("organizationSteward", "x", "other")).code).toBe("22023");
    });
  });

  const service = { role: "service_role" };
  // Prepares and stores one fictional file; without a chapter it belongs to the
  // whole organization. Unless told otherwise it passes the safety check.
  async function uploaded(chapter, { checked = true } = {}) {
    const file = good(await as("admin", "select public.prepare_steward_library_upload('agreement.pdf',9,$1,'Fictional agreement','Fictional purpose',$4,$2,$3) value", [DIGEST, randomUUID(), chapter, chapter ? "contract" : "guides"]));
    const source = randomUUID();
    await db.query("insert into public.organization_knowledge_sources(id,organization_id,file_id,source_kind,label,doc_type) values($1,$2,$3,'steward_file','Fictional agreement','contract')", [source, w.org, file.fileId]);
    const target = good(await as("admin", "select public.get_knowledge_file_storage_target($1,$2,'upload') value", [file.fileId, file.storageHandle]));
    await db.query("insert into storage.objects(bucket_id,name,owner,version,metadata) values($1,$2,$3,'steward-gates-v1',$4::jsonb)", [target.bucketId, target.objectName, w.people.admin.id, JSON.stringify({ size: 9, mimetype: target.mimeType })]);
    if (checked) {
      const inspection = good(await as("admin", "select public.authorize_private_upload_inspection('knowledge',$1) value", [file.fileId]));
      good(await as("admin", "select public.finish_private_upload_inspection($1,'clean',$2,'ClamAV 1.5.4',28113,now(),clock_timestamp()) value", [inspection.attemptId, DIGEST], service));
    }
    return { file: { ...file, objectName: target.objectName }, source };
  }

  describe("a correction to an article imported from a file", () => {
    // Prepares, stores, inspects and imports one fictional file for the chapter.
    async function imported() {
      const { file, source } = await uploaded(w.chapter);
      const attempt = good(await as("admin", "select public.record_knowledge_conversion($1,$2,$3,$4::jsonb) value", [w.org, source, w.people.admin.id, JSON.stringify({
        sourceSha256: DIGEST, sourceByteSize: 9, sourceFormat: "pdf", converterName: "unpdf", converterVersion: "1.8.1",
        pipelineVersion: "2026.09.06", outcome: "succeeded", metadata: { inputBytes: 9, outputCharacters: 120, chunkCount: 1 },
      })], service));
      good(await as("admin", "select public.replace_cba_knowledge_drafts($1,$2,$3,$4,$5::jsonb) value", [w.org, source, w.people.admin.id, w.chapter,
        JSON.stringify([{ clauseKey: "article:1", articleRef: "Article 1", title: "Fictional clause", body: "Original extracted clause", keywords: ["clause"] }])], service));
      const article = (await db.query("select id from public.member_kb_articles where knowledge_source_id=$1", [source])).rows[0].id;
      return { source, article, attempt: attempt.id, file };
    }
    // The website's own save, carried to the database as this person.
    const correct = async (name, article, overrides = {}, options = {}) => {
      let answer;
      const client = { rpc: async (rpc, params) => {
        const keys = Object.keys(params);
        answer = await as(name, `select to_jsonb(public.${rpc}(${keys.map((key, index) => `${key} => $${index + 1}`).join(",")})) value`, Object.values(params), options);
        return answer.code ? { data: null, error: answer } : { data: answer.value, error: null };
      } };
      await saveChapterKnowledgeArticle(client, { articleId: article, chapterId: w.chapter, kind: "contract", title: "Fictional clause", articleRef: "Article 1",
        body: "Corrected clause", keywords: ["clause"], status: "published", confirmVerified: true, ...overrides }).catch(() => {});
      return answer;
    };
    const history = async (source) => (await db.query(
      "select id, change_kind, corrected_by, corrected_article_version, conversion_reviewed_by, review_status, parent_conversion_id from public.organization_knowledge_conversions where source_id=$1 order by attempt", [source])).rows;
    const stored = async (article) => (await db.query("select version, body, status from public.member_kb_articles where id=$1", [article])).rows[0];

    it("saves for a Steward with a unit, names them in the history and signs only their correction", async () => {
      const { source, article, attempt } = await imported();
      expect(good(await correct("unitSteward", article))).toMatchObject({ version: 2, body: "Corrected clause", status: "published" });
      good(await correct("unitSteward", article, { body: "Second correction", status: "draft", confirmVerified: false }));
      const rows = await history(source), id = w.people.unitSteward.id;
      expect(rows).toMatchObject([
        { id: attempt, change_kind: "initial", conversion_reviewed_by: null, review_status: null },
        { change_kind: "manual-correction", corrected_by: id, corrected_article_version: 2, conversion_reviewed_by: id, review_status: "approved", parent_conversion_id: attempt },
        { change_kind: "manual-correction", corrected_by: id, corrected_article_version: 3, conversion_reviewed_by: null, review_status: null, parent_conversion_id: rows[1].id },
      ]);
    });

    it("lets them publish the text unchanged, and leaves the review of the import to the organization", async () => {
      const { source, article, attempt } = await imported();
      expect(good(await correct("unitSteward", article, { body: "Original extracted clause" }))).toMatchObject({ version: 2, status: "published" });
      expect(await history(source)).toMatchObject([{ id: attempt, conversion_reviewed_by: null, review_status: null }]);
      for (const sql of ["select public.review_knowledge_conversion($1,$2) value", "select public.reject_knowledge_conversion($1,$2,'Fictional reason') value"]) {
        expect(await as("unitSteward", sql, [w.org, attempt])).toEqual(NOT_AUTHORIZED);
      }
      // An organization-wide Steward from before November signs it, as before.
      good(await correct("organizationSteward", article, { body: "Original extracted clause" }));
      expect(await history(source)).toMatchObject([{ id: attempt, conversion_reviewed_by: w.people.organizationSteward.id, review_status: "approved" }]);
    });

    it("refuses everyone it refused before and changes nothing", async () => {
      const { source, article } = await imported();
      for (const name of ["endedSteward", "memberA", "birchSteward", "foreignSteward"]) {
        expect(await correct(name, article), name).toMatchObject({ code: "42501" });
      }
      expect(await correct("birchSteward", article, { chapterId: w.birch })).toMatchObject({ code: "42501" });
      expect(await correct("unitSteward", article, {}, { aal: "aal1" })).toMatchObject({ code: "42501" });
      expect(await stored(article)).toEqual({ version: 1, body: "Original extracted clause", status: "draft" });
      expect(await history(source)).toHaveLength(1);
      // The history step itself is no door of its own.
      expect(await as("unitSteward", "select private.record_knowledge_workflow_provenance($1,$2,1,true,true) value", [source, article])).toMatchObject({ code: "42501" });
    });

    it("records only the version this Steward just saved, even when the step is reached another way", async () => {
      const { source, article } = await imported();
      // The owner calls the step under the Steward's session, as a definer function does.
      const step = async (args) => {
        await db.query("savepoint step");
        await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: w.people.unitSteward.id, session_id: w.people.unitSteward.session, role: "authenticated", aal: "aal2" })]);
        const answer = await db.query("select private.record_knowledge_workflow_provenance($1,$2,$3,$4,$5)", args).then(() => ({}), (error) => ({ code: error.code }));
        await db.query("rollback to savepoint step");
        return answer;
      };
      // No article: the form the file review uses. Somebody else's version. A version that is not current.
      expect(await step([source, null, null, false, true])).toEqual({ code: "42501" });
      expect(await step([source, article, 1, true, true])).toEqual({ code: "42501" });
      good(await correct("unitSteward", article));
      expect(await step([source, article, 1, true, true])).toEqual({ code: "42501" });
      expect(await step([source, article, 2, true, true])).toEqual({});
      expect(await step([randomUUID(), article, 2, true, true])).toEqual({ code: "42501" });
    });
  });

  describe("the Steward file library", () => {
    const review = (file, decision = "approved") => as("admin", "select public.review_steward_library_file($1,$2) value", [file.fileId, decision]);
    const mark = (name, file, audience = "organization") => as(name, "select public.set_steward_file_audience($1,$2) value", [file.fileId, audience]);
    const list = (name, options) => as(name, "select public.list_steward_shared_files_page(null,null) value", [], options);
    const listed = async (name) => good(await list(name)).map((row) => row.id);
    // The two calls and the storage read of one download.
    async function download(name, file) {
      const first = await as(name, "select public.download_steward_library_file($1) value", [file.fileId]);
      if (first.code) return first;
      const target = await as(name, "select public.get_knowledge_file_storage_target($1,$2,'steward_download') value", [file.fileId, first.value.href.split(":")[1]]);
      if (target.code) return target;
      return as(name, "select private.can_read_organization_knowledge_object('organization-knowledge',$1) value", [target.value.objectName]);
    }
    const object = (name, file) => as(name, "select private.can_read_organization_knowledge_object('organization-knowledge',$1) value", [file.objectName]);
    async function shared(audience = "organization") {
      const { file } = await uploaded(audience === "chapter" ? w.chapter : null);
      good(await review(file));
      expect(good(await mark("admin", file, audience)).stewardAudience).toBe(audience);
      return file;
    }
    const age = (file) => db.query("update private.private_upload_scans set scanned_at=now()-interval '25 hours', clean_until=now()-interval '1 second' where object_name=$1", [file.objectName]);

    it("opens nothing that was approved before: an approved file without the mark stays closed", async () => {
      const { file } = await uploaded(null);
      expect(good(await review(file)).stewardAudience).toBeNull();
      expect(await listed("unitSteward")).toEqual([]);
      expect(await download("unitSteward", file)).toEqual(NOT_AUTHORIZED);
      expect(await object("unitSteward", file)).toEqual({ value: false });
      const column = (await db.query("select count(*)::int n from public.organization_knowledge_files where steward_audience is not null")).rows[0].n;
      expect(column).toBe(0);
    });

    it("lets a Steward with a unit list and download a marked file of the union and of their own chapter", async () => {
      const union = await shared(), own = await shared("chapter");
      const rows = good(await list("unitSteward"));
      expect(rows.map((row) => [row.id, row.audience, row.needsRecheck]).sort()).toEqual([[union.fileId, "organization", false], [own.fileId, "chapter", false]].sort());
      expect(Object.keys(rows[0]).sort()).toEqual(["audience", "byteSize", "category", "createdAt", "fileName", "id", "needsRecheck", "summary", "title"]);
      for (const file of [union, own]) expect(await download("unitSteward", file)).toEqual({ value: true });
      const audit = (await db.query("select event_type, metadata->>'action' as action, metadata->>'visibility' as visibility from public.organization_audit_events where organization_id=$1 and metadata->>'fileId'=$2 order by created_at", [w.org, union.fileId])).rows;
      expect(audit).toEqual(expect.arrayContaining([
        { event_type: "knowledge_file_reviewed", action: "steward_reading_allowed", visibility: "stewards:organization" },
        { event_type: "knowledge_file_downloaded", action: "downloaded", visibility: null },
      ]));
    });

    it("keeps another chapter's file, another organization, every other role and an ended Steward out", async () => {
      const union = await shared(), own = await shared("chapter");
      expect(await listed("birchSteward")).toEqual([union.fileId]);
      expect(await download("birchSteward", own)).toEqual(NOT_AUTHORIZED);
      expect(await object("birchSteward", own)).toEqual({ value: false });
      expect(await listed("foreignSteward")).toEqual([]);
      expect(await download("foreignSteward", union)).toMatchObject({ code: "P0002" });
      for (const name of ["endedSteward", "memberA", "coordinator"]) {
        expect(await list(name), name).toEqual(NOT_AUTHORIZED);
        expect(await download(name, union), name).toEqual(NOT_AUTHORIZED);
        expect(await object(name, union), name).toEqual({ value: false });
      }
      expect((await list("unitSteward", { aal: "aal1" })).code).toBe("42501");
      expect(await list("unitSteward", { role: "anon" })).toMatchObject({ code: "42501", message: expect.stringMatching(/permission denied/u) });
      // The organization-wide library stays closed to them as a whole.
      expect(await as("unitSteward", "select public.list_steward_library_files_page(null,null,null,null,null) value")).toEqual(NOT_AUTHORIZED);
    });

    it("lets only the people who approve files mark one, and only an approved file with a current check", async () => {
      const { file } = await uploaded(null);
      expect(await mark("admin", file)).toMatchObject({ code: "22023" });
      good(await review(file));
      for (const name of ["unitSteward", "coordinator", "memberA", "birchSteward"]) expect(await mark(name, file), name).toEqual(NOT_AUTHORIZED);
      expect(await mark("foreignSteward", file)).toEqual(NOT_AUTHORIZED);
      expect(await mark("admin", { fileId: randomUUID() })).toMatchObject({ code: "P0002" });
      for (const wrong of [null, "everybody", ""]) expect(await mark("admin", file, wrong), String(wrong)).toMatchObject({ code: "22023" });
      await db.query("savepoint aged");
      await age(file);
      expect(await mark("admin", file)).toEqual({ code: "42501", message: "file inspection required" });
      await db.query("rollback to savepoint aged");
      expect(good(await mark("organizationSteward", file)).stewardAudience).toBe("organization");
    });

    it("lets the person choose, because a file carries the chapter its uploader stood in", async () => {
      const { file } = await uploaded(null);
      expect(good(await review(file)).chapterId).toBe(w.chapter);
      good(await mark("admin", file, "chapter"));
      expect(await listed("unitSteward")).toEqual([file.fileId]);
      expect(await listed("birchSteward")).toEqual([]);
      good(await mark("admin", file, "organization"));
      expect(await listed("birchSteward")).toEqual([file.fileId]);
      const { file: contract } = await uploaded(w.chapter);
      good(await review(contract));
      expect(await mark("admin", contract, "organization")).toMatchObject({ code: "22023" });
      expect(good(await mark("admin", contract, "chapter")).stewardAudience).toBe("chapter");
    });

    it("closes the file at once when the mark is taken back, or the file is refused, and never brings the mark back by itself", async () => {
      const file = await shared();
      expect(good(await mark("admin", file, "none")).stewardAudience).toBeNull();
      expect(await listed("unitSteward")).toEqual([]);
      expect(await download("unitSteward", file)).toEqual(NOT_AUTHORIZED);
      good(await mark("admin", file));
      for (const decision of ["rejected", "quarantined"]) {
        expect(good(await review(file, decision)).stewardAudience, decision).toBeNull();
        expect(await listed("unitSteward")).toEqual([]);
        expect(await download("unitSteward", file)).toEqual(NOT_AUTHORIZED);
        expect(good(await review(file)).stewardAudience, decision).toBeNull();
        good(await mark("admin", file));
      }
      // Approving an approved file again is no new decision about Stewards.
      expect(good(await review(file)).stewardAudience).toBe("organization");
      // Published files are in the catalog every member reads, not here twice.
      good(await as("admin", "select public.publish_steward_file_to_catalog($1,null,$2) value", [file.fileId, randomUUID()]));
      expect(await listed("unitSteward")).toEqual([]);
    });

    it("offers a fresh check, not the file, when the last check has aged, and never a file that failed it", async () => {
      const file = await shared();
      await age(file);
      expect(good(await list("unitSteward"))).toMatchObject([{ id: file.fileId, needsRecheck: true }]);
      expect(await download("unitSteward", file)).toEqual({ code: "42501", message: "file inspection required" });
      const inspection = good(await as("unitSteward", "select public.authorize_private_upload_inspection('knowledge',$1) value", [file.fileId]));
      expect(inspection).toMatchObject({ fileId: file.fileId, current: false });
      good(await as("admin", "select public.finish_private_upload_inspection($1,'clean',$2,'ClamAV 1.5.4',28113,now(),clock_timestamp()) value", [inspection.attemptId, DIGEST], service));
      expect(await download("unitSteward", file)).toEqual({ value: true });
      await db.query("update private.private_upload_scans set status='blocked' where object_name=$1", [file.objectName]);
      expect(await listed("unitSteward")).toEqual([]);
      expect(await download("unitSteward", file)).toMatchObject({ code: "42501" });
      // Nobody without the mark may ask for a check of a Steward file.
      expect(await as("memberA", "select public.authorize_private_upload_inspection('knowledge',$1) value", [file.fileId])).toMatchObject({ code: "42501" });
    });

    it("leaves the organization-wide roles and the members' catalog as they were", async () => {
      const { file } = await uploaded(null);
      expect(await download("organizationSteward", file)).toEqual({ value: true });
      good(await review(file));
      expect(good(await as("organizationSteward", "select public.list_steward_library_files_page(null,null,null,null,null) value"))).toMatchObject([{ id: file.fileId, stewardAudience: null }]);
      expect(good(await as("memberA", "select public.list_resource_catalog_page(null,null,null,null) value"))).toEqual([]);
      good(await mark("admin", file));
      expect(good(await as("memberA", "select public.list_resource_catalog_page(null,null,null,null) value"))).toEqual([]);
    });
  });
});
