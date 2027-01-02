// @vitest-environment node
//
// What a union takes home from its own exports is its own: no row of another
// union, and nothing withdrawn, unapproved or restricted.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof, strayRow } from "./helpers/protection-proof.mjs";

(live ? describe : describe.skip)("a union's own exports", () => {
  let here;
  let there;
  const proof = protectionProof("organization-export-guards-proof", async () => {
    here = await proof.organization({ chapters: 2 });
    there = await proof.organization();
  });
  const row = (table, fixed, mark) => strayRow(proof.q, table, fixed, mark);
  const marks = (value) => [...new Set(JSON.stringify(value).match(/(shown|hidden)-[a-z-]+/g) ?? [])].sort();
  const dataset = async (name, organization = here) => marks((await proof.one("select private.organization_export_dataset($1,$2) as v", [organization.id, name])).v.rows);

  it("lists only the union's own people, with their role there", async () => {
    const name = (id, text) => proof.q("update public.member_profiles set full_name=$2 where id=$1", [id, text]);
    const lead = await proof.person(here, { organizationRole: "coordinator" });
    await name(lead.id, "shown-lead");
    // A member of both unions, who holds an office only in the other one.
    const both = await proof.person(there, { organizationRole: "admin" });
    await proof.q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [here.id, both.id]);
    await proof.q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [both.id, here.chapters[0]]);
    await name(both.id, "shown-in-both");
    const [stranger] = await proof.crowd(1, there);
    await name(stranger, "hidden-stranger");
    const [left] = await proof.crowd(1, here);
    await name(left, "hidden-left");
    await proof.q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [left]);
    const { rows } = (await proof.one("select private.organization_export_dataset($1,'members_directory') as v", [here.id])).v;
    const chapter = here.chapters[0];
    expect(rows.sort()).toEqual([["shown-in-both", "member", chapter], ["shown-lead", "coordinator", chapter]]);
    await proof.q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [lead.id]);
    expect(await dataset("members_directory")).toEqual(["shown-in-both"]);
  });

  it("lists only the union's own events, notices, documents and answers", async () => {
    const both = async (table, at, fixed = {}) => {
      await row(table, { ...at(here), ...fixed }, "shown-own");
      await row(table, { ...at(there), ...fixed }, "hidden-foreign");
    };
    const chapterOf = (organization) => ({ chapter_id: organization.chapters[0] });
    const ofUnion = (organization) => ({ organization_id: organization.id });

    await both("public.member_events", chapterOf);
    expect(await dataset("events")).toEqual(["shown-own"]);
    await both("public.member_broadcasts", (organization) => ({ ...ofUnion(organization), ...chapterOf(organization) }));
    expect(await dataset("broadcast_log")).toEqual(["shown-own"]);

    const ready = { published_to_catalog: true, review_status: "approved" };
    await both("public.organization_knowledge_files", ofUnion, ready);
    await row("public.organization_knowledge_files", { ...ofUnion(here), ...ready, published_to_catalog: false }, "hidden-unpublished");
    await row("public.organization_knowledge_files", { ...ofUnion(here), ...ready, review_status: "rejected" }, "hidden-refused");
    expect(await dataset("resources")).toEqual(["shown-own"]);

    const answer = { status: "published", is_sample: false, content_origin: "authored" };
    await both("public.member_kb_articles", chapterOf, answer);
    await row("public.member_kb_articles", { ...chapterOf(here), ...answer, is_sample: true }, "hidden-example");
    await row("public.member_kb_articles", { ...chapterOf(here), ...answer, status: "retired" }, "hidden-retired");
    await row("public.member_kb_articles", { ...chapterOf(here), ...answer, content_origin: "unresolved" }, "hidden-unresolved");
    expect(await dataset("knowledge_articles")).toEqual(["shown-own"]);
  });

  it("lists shared work only while this union takes part in it", async () => {
    const record = async (organization, mark) => {
      const id = randomUUID();
      await row("public.organization_coordination_records", { id, organization_id: organization.id }, mark);
      return id;
    };
    const joins = (id, organization, status) => row("public.organization_coordination_organization_participants", { record_id: id, organization_id: organization.id, status }, "part");
    await record(here, "shown-own");
    await joins(await record(there, "shown-joined"), here, "active");
    await joins(await record(there, "hidden-only-invited"), here, "invited");
    await joins(await record(there, "hidden-joined-by-others"), there, "active");
    await record(there, "hidden-foreign");
    expect(await dataset("coordination_records")).toEqual(["shown-joined", "shown-own"]);
  });

  it("has no export for the platform's own organization or an unknown list", async () => {
    const platform = await proof.organization();
    await row("public.organization_coordination_records", { id: randomUUID(), organization_id: here.id }, "shown-own");
    const shared = randomUUID();
    await row("public.organization_coordination_records", { id: shared, organization_id: platform.id }, "hidden-platform-work");
    await row("public.organization_coordination_organization_participants", { record_id: shared, organization_id: here.id, status: "active" }, "part");
    await proof.q("alter table public.organizations disable trigger user");
    await proof.q("update public.organizations set kind='platform' where id=$1", [platform.id]);
    await expect(proof.as(null, "select private.organization_export_dataset($1,'events')", [platform.id])).resolves.toMatchObject({ code: "42501" });
    expect(await dataset("coordination_records")).toEqual(["shown-own"]);
    await expect(proof.as(null, "select private.organization_export_dataset($1,'passwords')", [here.id])).resolves.toMatchObject({ code: "22023" });
  });
});
