// @vitest-environment node
// #12411, the line "Accepted case and form files": removing an accepted case
// or form file archives it, with its row and stored bytes kept; the person who
// could remove it lists the archived files and restores one after their access
// is checked again. Every write rolls back with the proof transaction.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { as, expectRefusal, member, rpc, verifiedOrg, withClient } from "./helpers/openSignupOrganization.js";

const migration = readFileSync(new URL("../supabase/migrations/20261206094920_archive_case_and_form_files.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("case and form file archive (static)", () => {
  it("archives instead of deleting and registers its list and restore", () => {
    expect(migration).toContain("set archived_at = pg_catalog.now(), archived_by = caller");
    expect(migration).not.toMatch(/delete from public\.member_case_files/i);
    expect(migration).toContain("drop policy if exists member_case_files_storage_delete on storage.objects;");
    for (const sig of [
      "public.list_archived_member_case_files(p_case_id uuid, p_before timestamp with time zone, p_before_id uuid)",
      "public.restore_member_case_file(p_file_id uuid)",
      "public.list_archived_member_form_files(p_form_id uuid, p_before timestamp with time zone, p_before_id uuid)",
      "public.restore_member_form_file(p_file_id uuid)",
    ]) expect(contract.functions.find((fn) => fn.sig === sig)?.exec, sig).toBe("authenticated");
  });
});

const live = process.env.SUPABASE_DB_URL ? it : it.skip;

const OBJECT = (bucket, name) => ["insert into storage.objects (bucket_id, name, owner, version, metadata) values ($1, $2, null, 'v1', '{\"size\":9,\"mimetype\":\"text/plain\"}'::jsonb)", [bucket, name]];

live("archives a removed case file, lists it only for who may restore it, and restores it unchanged", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const outsider = await member(c, { org: a.org, chapter: a.chapter });
    const caseId = randomUUID();
    const fileId = randomUUID();
    const objectName = `${owner.user}/${caseId}/${fileId}/statement.txt`;
    await c.query("set local session_replication_role = replica");
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id)
      values ($1,$2,'C-12411','Archive proof','other',$3,$4)`, [caseId, owner.user, a.org, a.chapter]);
    await c.query(`insert into public.member_case_files(id,case_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
      values ($1,$2,$3,'case-files',$4,'statement.txt','text/plain',9,$3,now())`, [fileId, caseId, owner.user, objectName]);
    await c.query(...OBJECT("case-files", objectName));
    await c.query("set local session_replication_role = origin");
    const visible = (who) => as(c, who).then(() => rpc(c, "(select count(*)::int from public.member_case_files where id = $1)", [fileId]));
    const bytes = (who) => as(c, who).then(() => rpc(c, "private.can_read_member_case_object('case-files', $1)", [objectName]));
    const list = (who) => as(c, who).then(() => rpc(c, "public.list_archived_member_case_files($1)", [caseId]));
    expect(await visible(owner)).toBe(1);

    // Someone without access is refused exactly as for a missing file.
    await as(c, outsider);
    const foreign = await expectRefusal(rpc(c, "public.request_member_case_file_removal($1,$2)", [fileId, randomUUID()]), "22023");
    const missing = await expectRefusal(rpc(c, "public.request_member_case_file_removal($1,$2)", [randomUUID(), randomUUID()]), "22023");
    expect(foreign.message).toBe(missing.message);

    const removal = randomUUID();
    await as(c, owner);
    expect(await rpc(c, "public.request_member_case_file_removal($1,$2)", [fileId, removal]))
      .toEqual({ id: fileId, removalId: removal, deleted: false, absent: true, archived: true });
    expect((await c.query("select archived_by, removal_id, (select count(*)::int from storage.objects where bucket_id = 'case-files' and name = $2) as objects from public.member_case_files where id = $1 and archived_at is not null", [fileId, objectName])).rows)
      .toEqual([{ archived_by: owner.user, removal_id: null, objects: 1 }]);
    expect(await visible(owner)).toBe(0);
    expect(await bytes(owner)).toBe(false);
    // The member can no longer delete the kept bytes through Storage.
    expect((await c.query("select count(*)::int as n from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'member_case_files_storage_delete'")).rows[0].n).toBe(0);

    // Shown to the owner; the outsider is shown nothing and cannot restore.
    const page = await list(owner);
    expect(page.nextCursor).toBeNull();
    expect(page.files).toEqual([expect.objectContaining({ id: fileId, caseId, filename: "statement.txt", sizeBytes: 9 })]);
    expect((await list(outsider)).files).toEqual([]);
    await as(c, outsider);
    await expectRefusal(rpc(c, "public.restore_member_case_file($1)", [fileId]), "22023", "archived file unavailable");

    // A replay of the same removal, also after the restore, never archives again.
    await as(c, owner);
    expect(await rpc(c, "public.request_member_case_file_removal($1,$2)", [fileId, removal])).toMatchObject({ absent: true, id: fileId });
    for (const shown of page.files) {
      const restored = await rpc(c, "public.restore_member_case_file($1)", [shown.id]);
      expect(restored).toMatchObject({ restored: true, id: fileId, caseId, objectName, filename: "statement.txt" });
    }
    expect(await visible(owner)).toBe(1);
    expect(await bytes(owner)).toBe(true);
    await as(c, owner);
    expect(await rpc(c, "public.restore_member_case_file($1)", [fileId])).toMatchObject({ restored: true, id: fileId });
    expect(await rpc(c, "public.request_member_case_file_removal($1,$2)", [fileId, removal])).toMatchObject({ absent: true });
    expect(await visible(owner)).toBe(1);

    // The retired one-step path archives too.
    await as(c, owner);
    expect(await rpc(c, "public.remove_member_case_file($1)", [fileId])).toEqual({ deleted: true, archived: true, id: fileId });
    expect(await visible(owner)).toBe(0);
    expect((await list(owner)).files.map((file) => file.id)).toEqual([fileId]);

    // A restore needs the stored bytes.
    await c.query("select set_config('storage.allow_delete_query', 'true', true)");
    await c.query("delete from storage.objects where bucket_id = 'case-files' and name = $1", [objectName]);
    expect((await list(owner)).files).toEqual([]);
    await as(c, owner);
    await expectRefusal(rpc(c, "public.restore_member_case_file($1)", [fileId]), "22023", "archived file unavailable");
  });
}, 120_000);

live("archives an accepted form file out of the filing, asks for signatures again, and deletes only an abandoned upload", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const outsider = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    const fileId = randomUUID();
    const pendingId = randomUUID();
    const objectName = `${form}/${fileId}.pdf`;
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers,filer_signed_at) values ($1,$2,'grievance','draft','{}'::jsonb,now())", [form, owner.user]);
    await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
      values ($1,$2,$3,'statement.pdf','application/pdf',9,$4,now()), ($5,$2,$6,'pending.pdf','application/pdf',9,$4,null)`,
    [fileId, form, objectName, owner.user, pendingId, `${form}/${pendingId}.pdf`]);
    await c.query(...OBJECT("member-form-files", objectName));
    await c.query("set local session_replication_role = origin");
    const digest = async () => (await c.query("select private.form_content_digest($1) as d", [form])).rows[0].d;
    const signedAt = async () => (await c.query("select filer_signed_at from public.member_forms where id = $1", [form])).rows[0].filer_signed_at;
    const statusIds = () => as(c, owner).then(() => rpc(c, "public.get_form_filing_status($1)", [form])).then((s) => s.attachments.map((f) => f.id).sort());
    const list = (who) => as(c, who).then(() => rpc(c, "public.list_archived_member_form_files($1)", [form]));
    const before = await digest();
    expect(await statusIds()).toEqual([fileId, pendingId].sort());

    await as(c, outsider);
    await expectRefusal(rpc(c, "public.request_member_form_file_removal($1)", [fileId]), "22023", "file unavailable");

    await as(c, owner);
    expect(await rpc(c, "public.request_member_form_file_removal($1)", [fileId])).toMatchObject({ id: fileId, formId: form, archived: true });
    expect(await signedAt()).toBeNull();
    expect(await digest()).not.toBe(before);
    expect(await statusIds()).toEqual([pendingId]);
    expect((await c.query("select archived_by, deletion_requested_at from public.member_form_files where id = $1", [fileId])).rows)
      .toEqual([{ archived_by: owner.user, deletion_requested_at: null }]);
    await as(c, owner);
    expect(await rpc(c, "(select count(*)::int from public.member_form_files where id = $1)", [fileId])).toBe(0);
    expect(await rpc(c, "private.can_read_member_form_object('member-form-files', $1)", [objectName])).toBe(false);
    // A repeat answers the same archive.
    expect(await rpc(c, "public.request_member_form_file_removal($1)", [fileId])).toMatchObject({ archived: true });

    // An abandoned (never accepted) upload keeps its deletion path.
    expect(await rpc(c, "public.request_member_form_file_removal($1)", [pendingId]))
      .toMatchObject({ id: pendingId, bucketId: "member-form-files", objectName: `${form}/${pendingId}.pdf` });
    expect((await c.query("select archived_at, deletion_requested_by from public.member_form_files where id = $1", [pendingId])).rows)
      .toEqual([{ archived_at: null, deletion_requested_by: owner.user }]);

    const page = await list(owner);
    expect(page.files).toEqual([expect.objectContaining({ id: fileId, formId: form, filename: "statement.pdf" })]);
    expect((await list(outsider)).files).toEqual([]);
    await as(c, outsider);
    await expectRefusal(rpc(c, "public.restore_member_form_file($1)", [fileId]), "22023", "archived file unavailable");

    await c.query("update public.member_forms set filer_signed_at = now() where id = $1", [form]);
    await as(c, owner);
    for (const shown of page.files) {
      expect(await rpc(c, "public.restore_member_form_file($1)", [shown.id])).toMatchObject({ restored: true, id: fileId, formId: form, objectName });
    }
    expect(await signedAt()).toBeNull();
    expect(await digest()).toBe(before);

    // A submitted form takes no file back, and its archived files are not listed.
    await as(c, owner);
    await rpc(c, "public.request_member_form_file_removal($1)", [fileId]);
    await c.query("set local session_replication_role = replica");
    await c.query("update public.member_forms set status = 'submitted' where id = $1", [form]);
    await c.query("set local session_replication_role = origin");
    expect((await list(owner)).files).toEqual([]);
    await as(c, owner);
    await expectRefusal(rpc(c, "public.restore_member_form_file($1)", [fileId]), "22023", "archived file unavailable");
  });
}, 120_000);

live("frees an attachment place when a form file is archived, and restores none past the 20-file limit", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    const files = Array.from({ length: 20 }, () => randomUUID());
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    for (const [index, id] of files.entries()) {
      await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
        values ($1,$2,$3,$4,'application/pdf',9,$5,now())`, [id, form, `${form}/${id}.pdf`, `file-${index}.pdf`, owner.user]);
      await c.query(...OBJECT("member-form-files", `${form}/${id}.pdf`));
    }
    await c.query("set local session_replication_role = origin");
    const register = () => as(c, owner).then(() => rpc(c, "public.register_member_form_file($1,'replacement.pdf','application/pdf',9,$2)", [form, randomUUID()]));
    await expectRefusal(register(), "22023", "attachment limit reached (max 20)");
    await as(c, owner);
    expect(await rpc(c, "public.request_member_form_file_removal($1)", [files[0]])).toMatchObject({ archived: true });
    expect(await register()).toMatchObject({ formId: form, filename: "replacement.pdf" });
    // Twenty current files again: the archived one cannot come back until one leaves.
    await as(c, owner);
    await expectRefusal(rpc(c, "public.restore_member_form_file($1)", [files[0]]), "22023", "attachment limit reached (max 20)");
    expect((await c.query("select archived_at is not null as archived from public.member_form_files where id = $1", [files[0]])).rows[0].archived).toBe(true);
  });
}, 120_000);

// Ledger 1215: the follow-ups to #12737's archive (20261206104190).
const followUps = readFileSync(new URL("../supabase/migrations/20261206104190_ledger_1215_archive_follow_ups.sql", import.meta.url), "utf8");

describe("ledger 1215 archive follow-ups (static)", () => {
  it("guards every function it replaces and states the receipt window", () => {
    for (const fn of [
      "public.register_member_form_file(uuid,text,text,bigint)",
      "public.register_member_form_file(uuid,text,text,bigint,uuid)",
      "private.learning_undo_case(text,jsonb)",
      "public.restore_member_case_file(uuid)",
      "public.restore_member_form_file(uuid)",
    ]) expect(followUps).toContain(`('${fn}'::regprocedure, '`);
    expect(followUps).toContain("The reconciler deletes rows older than 30 days, so a removal replayed after that is treated as a new removal");
    expect(followUps.match(/or private\.member_pin_session_restricted\(\) then/g)).toHaveLength(2);
  });
});

live("refuses a restore from a restricted PIN session, for a case file and a form file (ledger 1215)", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const caseId = randomUUID();
    const caseFile = randomUUID();
    const caseObject = `${owner.user}/${caseId}/${caseFile}/statement.txt`;
    const form = randomUUID();
    const formFile = randomUUID();
    const formObject = `${form}/${formFile}.pdf`;
    await c.query("set local session_replication_role = replica");
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id)
      values ($1,$2,'C-1215','PIN restore proof','other',$3,$4)`, [caseId, owner.user, a.org, a.chapter]);
    await c.query(`insert into public.member_case_files(id,case_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
      values ($1,$2,$3,'case-files',$4,'statement.txt','text/plain',9,$3,now(),now(),$3)`, [caseFile, caseId, owner.user, caseObject]);
    await c.query(...OBJECT("case-files", caseObject));
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
      values ($1,$2,$3,'statement.pdf','application/pdf',9,$4,now(),now(),$4)`, [formFile, form, formObject, owner.user]);
    await c.query(...OBJECT("member-form-files", formObject));
    await c.query("set local session_replication_role = origin");

    // A marked PIN session in an organization that restricts them (the default).
    await c.query("insert into private.member_pin_sessions (session_id, user_id) values ($1, $2)", [owner.session, owner.user]);
    await as(c, owner);
    await expectRefusal(rpc(c, "public.restore_member_case_file($1)", [caseFile]), "42501", "authentication required");
    await as(c, owner);
    await expectRefusal(rpc(c, "public.restore_member_form_file($1)", [formFile]), "42501", "authentication required");
    expect((await c.query("select count(*)::int as n from public.member_case_files where id = $1 and archived_at is not null", [caseFile])).rows[0].n).toBe(1);

    // The same person in a full session restores both.
    await c.query("delete from private.member_pin_sessions where session_id = $1", [owner.session]);
    await as(c, owner);
    expect(await rpc(c, "public.restore_member_case_file($1)", [caseFile])).toMatchObject({ restored: true, id: caseFile });
    await as(c, owner);
    expect(await rpc(c, "public.restore_member_form_file($1)", [formFile])).toMatchObject({ restored: true, id: formFile });
  });
}, 120_000);

live("bounds a form at 60 files with bytes, archived ones included (ledger 1215)", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    // Ten current files and forty-nine archived ones: fifty-nine with bytes.
    for (let index = 0; index < 59; index += 1) {
      const id = randomUUID();
      await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
        values ($1,$2,$3,$4,'application/pdf',9,$5,now(),$6,$7)`,
      [id, form, `${form}/${id}.pdf`, `file-${index}.pdf`, owner.user, index < 10 ? null : new Date(), index < 10 ? null : owner.user]);
    }
    await c.query("set local session_replication_role = origin");
    const register = () => as(c, owner).then(() => rpc(c, "public.register_member_form_file($1,'next.pdf','application/pdf',9,$2)", [form, randomUUID()]));
    // The sixtieth is accepted; it is current, so the form still has room under 20.
    expect(await register()).toMatchObject({ formId: form, filename: "next.pdf" });
    // The sixty-first is refused, although only eleven files are current.
    await expectRefusal(register(), "22023", "attachment limit reached (max 60 including archived files)");
    expect((await c.query("select count(*)::int as n from public.member_form_files where form_id = $1 and archived_at is null", [form])).rows[0].n).toBe(11);
  });
}, 120_000);

live("settles a replayed registration key whose file was archived, instead of returning it as attached (ledger 1215)", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    const key = randomUUID();
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    await c.query("set local session_replication_role = origin");
    const register = () => as(c, owner).then(() => rpc(c, "public.register_member_form_file($1,'statement.pdf','application/pdf',9,$2)", [form, key]));
    const first = await register();
    // A lost reply replayed while the file is current gets the same file.
    expect((await register()).id).toBe(first.id);
    await c.query("set local session_replication_role = replica");
    await c.query("update public.member_form_files set confirmed_at = now(), archived_at = now(), archived_by = $2 where id = $1", [first.id, owner.user]);
    await c.query("set local session_replication_role = origin");
    await expectRefusal(register(), "22023", "file registration is no longer available");
  });
}, 120_000);

// #13080: the follow-ups deferred from #12926 (20261206104270).
const deferred = readFileSync(new URL("../supabase/migrations/20261206104270_archived_form_file_deletion_and_undo_detail.sql", import.meta.url), "utf8");

describe("#13080 archive follow-ups (static)", () => {
  it("guards what it replaces, grants the new call to members only, and adds no review receipt", () => {
    for (const fn of ["public.register_member_form_file(uuid,text,text,bigint)", "private.learning_undo_case(text,jsonb)"]) {
      expect(deferred).toContain(`('${fn}'::regprocedure, '`);
    }
    expect(deferred).toContain("grant execute on function public.request_archived_member_form_file_deletion(uuid) to authenticated;");
    expect(deferred).toContain("revoke all on function public.request_archived_member_form_file_deletion(uuid) from public, anon, authenticated, service_role;");
    expect(deferred).not.toMatch(/insert into private\.account_lifecycle_trigger_review/u);
    expect(deferred).toContain("account_lifecycle_referential_action_trigger_issues()");
    const entry = contract.functions.find((f) => f.sig === "public.request_archived_member_form_file_deletion(p_file_id uuid)");
    expect(entry).toMatchObject({ secdef: true, exec: "authenticated" });
  });
});

live("keeps an archived form file listed and counted until permanent deletion finishes (#13080, ledger 1340/1346)", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter, factor: true });
    const outsider = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    const ids = [];
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    // Ten current files and fifty archived ones: the form is full.
    for (let index = 0; index < 60; index += 1) {
      const id = randomUUID();
      ids.push(id);
      await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
        values ($1,$2,$3,$4,'application/pdf',9,$5,now(),$6,$7)`,
      [id, form, `${form}/${id}.pdf`, `file-${index}.pdf`, owner.user, index < 10 ? null : new Date(), index < 10 ? null : owner.user]);
    }
    const [current, archived] = [ids[0], ids[10]];
    await c.query(...OBJECT("member-form-files", `${form}/${archived}.pdf`));
    await c.query("set local session_replication_role = origin");
    const register = () => as(c, owner).then(() => rpc(c, "public.register_member_form_file($1,'next.pdf','application/pdf',9,$2)", [form, randomUUID()]));
    const giveUp = (id) => as(c, owner).then(() => rpc(c, "public.request_archived_member_form_file_deletion($1)", [id]));
    const list = () => as(c, owner).then(() => rpc(c, "public.list_archived_member_form_files($1)", [form]));
    await expectRefusal(register(), "22023", "attachment limit reached (max 60 including archived files)");

    // A retried archive call on the now-archived file stays an archive: nothing is deleted.
    await as(c, owner);
    expect(await rpc(c, "public.request_member_form_file_removal($1)", [archived])).toMatchObject({ id: archived, archived: true });
    expect((await c.query("select deletion_requested_at is null as kept from public.member_form_files where id = $1", [archived])).rows[0].kept).toBe(true);

    // Only an archived file can be given up, and not from a restricted PIN session.
    await expectRefusal(giveUp(current), "22023", "archived file unavailable");
    await c.query("insert into private.member_pin_sessions (session_id, user_id) values ($1, $2)", [owner.session, owner.user]);
    await expectRefusal(giveUp(archived), "42501", "authentication required");
    await c.query("delete from private.member_pin_sessions where session_id = $1", [owner.session]);

    const first = await giveUp(archived);
    expect(first).toMatchObject({ id: archived, formId: form, bucketId: "member-form-files", objectName: `${form}/${archived}.pdf` });
    expect(first.deletionRequestedAt).toBeTruthy();
    // A lost reply replayed answers the same.
    expect(await giveUp(archived)).toEqual(first);
    // A requested deletion cannot be restored, but stays listed for retry
    // and holds its place until both bytes and metadata have been removed.
    await expectRefusal(as(c, owner).then(() => rpc(c, "public.restore_member_form_file($1)", [archived])), "22023", "archived file unavailable");
    expect((await list()).files).toEqual([expect.objectContaining({ id: archived, deletionRequestedAt: first.deletionRequestedAt })]);
    await as(c, outsider);
    expect((await rpc(c, "public.list_archived_member_form_files($1)", [form])).files).toEqual([]);
    await as(c, { ...owner, aal: "aal1" });
    await expectRefusal(rpc(c, "public.list_archived_member_form_files($1)", [form]), "42501", "authentication required");
    await c.query("insert into private.member_pin_sessions (session_id, user_id) values ($1, $2)", [owner.session, owner.user]);
    await as(c, owner);
    await expectRefusal(rpc(c, "public.list_archived_member_form_files($1)", [form]), "42501", "authentication required");
    await c.query("delete from private.member_pin_sessions where session_id = $1", [owner.session]);
    await expectRefusal(register(), "22023", "attachment limit reached (max 60 including archived files)");

    // The files route deletes the bytes; finalize then retires the row.
    await c.query("select set_config('storage.allow_delete_query', 'true', true)");
    await c.query("delete from storage.objects where bucket_id = 'member-form-files' and name = $1", [`${form}/${archived}.pdf`]);
    expect((await list()).files).toEqual([expect.objectContaining({ id: archived, deletionRequestedAt: first.deletionRequestedAt })]);
    await expectRefusal(register(), "22023", "attachment limit reached (max 60 including archived files)");
    await as(c, owner);
    expect(await rpc(c, "public.finalize_member_form_file_removal($1)", [archived])).toMatchObject({ deleted: true, id: archived });
    expect((await c.query("select count(*)::int as n from public.member_form_files where id = $1", [archived])).rows[0].n).toBe(0);
    expect((await list()).files).toEqual([]);
    expect(await register()).toMatchObject({ formId: form, filename: "next.pdf" });
  });
}, 120_000);

live("does not count an upload never accepted whose deadline has passed toward the 60 (#13080)", async () => {
  await withClient(async (c) => {
    const a = await verifiedOrg(c);
    const owner = await member(c, { org: a.org, chapter: a.chapter });
    const form = randomUUID();
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers) values ($1,$2,'grievance','draft','{}'::jsonb)", [form, owner.user]);
    // Ten current and forty-eight archived files, an expired upload never
    // accepted (no bytes) and one still within its deadline: sixty rows, of
    // which fifty-nine hold or may hold bytes.
    for (let index = 0; index < 60; index += 1) {
      const id = randomUUID();
      const archived = index >= 10 && index < 58;
      const pending = index >= 58;
      await c.query(`insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by,upload_expires_at)
        values ($1,$2,$3,$4,'application/pdf',9,$5,$6,$7,$8,$9)`,
      [id, form, `${form}/${id}.pdf`, `file-${index}.pdf`, owner.user, pending ? null : new Date(),
        archived ? new Date() : null, archived ? owner.user : null,
        index === 58 ? new Date(Date.now() - 3_600_000) : index === 59 ? new Date(Date.now() + 3_600_000) : null]);
    }
    await c.query("set local session_replication_role = origin");
    const register = () => as(c, owner).then(() => rpc(c, "public.register_member_form_file($1,'next.pdf','application/pdf',9,$2)", [form, randomUUID()]));
    expect(await register()).toMatchObject({ formId: form, filename: "next.pdf" });
    await expectRefusal(register(), "22023", "attachment limit reached (max 60 including archived files)");
  });
}, 120_000);
