// @vitest-environment node
//
// "Download my data" gives a member their own rows and nobody else's. Every
// table the export covers gets one marked row of a stranger here; the member's
// file must not show a single mark, and the stranger's own file must, or the
// row was never in reach and the case proves nothing.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof, strayRow } from "./helpers/protection-proof.mjs";

// Rows that only show inside something else the member owns; the second case places them there.
const INSIDE = [
  "private.chapter_workplace_issue_members.user_id", "private.weekly_response.author_id", "public.member_case_updates.user_id", "public.member_form_files.uploaded_by",
  "public.member_guide_messages.user_id", "public.member_messages.sender_id", "public.member_messages.user_id", "public.member_peer_messages.sender_id",
];
// Rows the download carries that the lifecycle manifest names under another column or not at all. A new
// table is covered by itself only when the manifest lists it as a member's own data; any other needs a line here.
const ALSO = [
  ["public.member_workload_logs", "user_id"], ["public.chapter_task_comments", "author_id"], ["public.civic_member_addresses", "user_id"],
  ["public.civic_user_districts", "user_id"], ["public.civic_quarantine", "user_id"], ["public.civic_user_places", "user_id"],
  ["public.civic_member_messages", "user_id"], ["public.civic_local_flags", "user_id"], ["public.civic_official_ratings", "rated_by"],
].map(([table, column]) => ({ table, column }));

(live ? describe : describe.skip)("a member's own data download", () => {
  let ana;
  let ben;
  let cam;
  let covered;
  const proof = protectionProof("member-export-guards-proof", async ({ q }) => {
    ana = await proof.person(await proof.organization());
    ben = await proof.person(await proof.organization());
    cam = await proof.person(ana.organization);
    covered = await q(`select distinct schema_name || '.' || table_name as "table", user_column as "column" from private.account_lifecycle_manifest
      where export_inventory_basis = 'auth_user_fk' and export_disposition = 'included' and to_regclass(schema_name || '.' || table_name) is not null order by 1, 2`);
    covered.push(...ALSO);
  });
  const download = async (who) => {
    const answer = await proof.as(who, "select public.get_member_data_export()");
    expect(answer).not.toHaveProperty("code");
    return JSON.stringify(answer.value);
  };

  it("shows no row of another member from any table it covers", async () => {
    const marks = new Map();
    const unseeded = [];
    const [campaign, geoid] = [randomUUID(), "stray-place-of-ben"];
    await strayRow(proof.q, "public.civic_campaigns", { id: campaign }, "campaign");
    await strayRow(proof.q, "public.civic_places", { geoid }, "place");
    // The download names the group a person is placed in, so the row needs a real one.
    const group = { organization_id: randomUUID(), group_id: randomUUID() };
    await strayRow(proof.q, "private.organization_groups", { organization_id: group.organization_id, id: group.group_id }, "group");
    const parents = { "public.civic_member_messages": { campaign_id: campaign }, "public.civic_user_places": { geoid }, "private.organization_group_members": group };
    for (const [index, { table, column }] of covered.entries()) {
      const name = `${table}.${column}`;
      if (INSIDE.includes(name)) continue;
      await proof.q("savepoint seed");
      try {
        const day = new Date(Date.UTC(2001, 0, 1 + index)).toISOString().slice(0, 10);
        const own = table === "public.member_profiles" ? null : await strayRow(proof.q, table, { [column]: ben.id, ...parents[table] }, `stray-${index}-of-ben`, day);
        if (table === "public.civic_user_places") own.push(geoid);
        if (own) marks.set(name, own);
        await proof.q("release savepoint seed");
      } catch (error) {
        await proof.q("rollback to savepoint seed");
        unseeded.push(`${name}: ${error.message}`);
      }
    }
    expect(unseeded).toEqual([]);
    expect(marks.size).toBeGreaterThan(90);
    const [hers, his] = [await download(ana), await download(ben)];
    const named = (text, inIt) => [...marks].filter(([, known]) => known.some((mark) => text.includes(mark)) === inIt).map(([name]) => name);
    expect(named(hers, true)).toEqual([]);
    expect(named(his, false)).toEqual([]);
    for (const id of [ben.id, ben.chapter]) expect(hers).not.toContain(id);
  });

  it("shows no row of a member of the same union and chapter either", async () => {
    const marks = new Map();
    const [campaign, geoid] = [randomUUID(), "stray-place-of-cam"];
    await strayRow(proof.q, "public.civic_campaigns", { id: campaign }, "campaign");
    await strayRow(proof.q, "public.civic_places", { geoid }, "place");
    const parents = { "public.civic_member_messages": { campaign_id: campaign }, "public.civic_user_places": { geoid } };
    for (const [index, { table, column }] of covered.entries()) {
      const name = `${table}.${column}`;
      if (INSIDE.includes(name) || /^public\.(member_profiles|organization_memberships|member_chapter_memberships|member_roles|member_role_chapters)$/.test(table)) continue;
      const day = new Date(Date.UTC(2002, 0, 1 + index)).toISOString().slice(0, 10);
      marks.set(name, await strayRow(proof.q, table, { [column]: cam.id, organization_id: ana.organization.id, chapter_id: ana.chapter, ...parents[table] }, `stray-${index}-of-cam`, day));
    }
    expect(marks.size).toBeGreaterThan(85);
    const [hers, his] = [await download(ana), await download(cam)];
    expect([...marks].filter(([, known]) => known.some((mark) => hers.includes(mark))).map(([name]) => name)).toEqual([]);
    expect([...marks].filter(([, known]) => known.some((mark) => his.includes(mark))).length).toBeGreaterThan(80);
    expect(hers).not.toContain(cam.id);
  });

  it("shows inside the member's own things only what is theirs", async () => {
    const row = (table, fixed, mark) => strayRow(proof.q, table, fixed, mark);
    const own = { conversation: randomUUID(), kase: randomUUID(), thread: randomUUID(), form: randomUUID(), talk: randomUUID() };
    const far = { form: randomUUID(), kase: randomUUID(), talk: randomUUID() };
    await row("public.member_conversations", { id: own.conversation, user_id: ana.id }, "own-conversation");
    await row("public.member_cases", { id: own.kase, user_id: ana.id, organization_id: ana.organization.id }, "own-case");
    await row("public.member_cases", { id: far.kase, user_id: ben.id, organization_id: ben.organization.id }, "bens-case");
    await row("public.member_cases", { id: randomUUID(), user_id: ana.id, organization_id: ana.organization.id, learning_undone_at: new Date() }, "undone-case");
    await row("public.member_guide_threads", { id: own.thread, user_id: ana.id }, "own-thread");
    await row("public.member_forms", { id: own.form, user_id: ana.id }, "own-form");
    await row("public.member_forms", { id: far.form, user_id: ben.id }, "bens-form");
    const [low, high] = [ana.id, ben.id].sort();
    const [one, two] = await proof.crowd(2, ben.organization);
    await row("public.member_peer_conversations", { id: own.talk, user_low: low, user_high: high }, "own-talk");
    await row("public.member_peer_conversations", { id: far.talk, user_low: [one, two].sort()[0], user_high: [one, two].sort()[1] }, "their-talk");

    await row("public.member_messages", { conversation_id: own.conversation, user_id: ana.id, sender_id: ben.id }, "shown-message-to-her");
    await row("public.member_messages", { conversation_id: own.conversation, user_id: ben.id, sender_id: ana.id }, "shown-message-by-her");
    await row("public.member_messages", { conversation_id: own.conversation, user_id: ben.id, sender_id: ben.id }, "hidden-message-of-others");
    await row("public.member_messages", { conversation_id: own.conversation, user_id: ana.id, sender_id: ana.id, learning_removal_held_at: new Date() }, "hidden-message-taken-back");
    await row("public.member_case_updates", { case_id: own.kase, user_id: ana.id }, "shown-case-note");
    await row("public.member_case_updates", { case_id: own.kase, user_id: ben.id }, "hidden-case-note-of-another");
    await row("public.member_case_updates", { case_id: own.kase, user_id: ana.id, learning_undone_at: new Date() }, "hidden-case-note-undone");
    await row("public.member_guide_messages", { thread_id: own.thread, user_id: ana.id }, "shown-question");
    await row("public.member_guide_messages", { thread_id: own.thread, user_id: ben.id }, "hidden-question-of-another");
    await row("public.member_form_files", { form_id: own.form, uploaded_by: ana.id }, "shown-file");
    await row("public.member_form_files", { form_id: own.form, uploaded_by: ben.id }, "hidden-file-of-another");
    await row("public.member_form_files", { form_id: far.form, uploaded_by: ana.id }, "hidden-file-on-another-form");
    await row("public.member_peer_messages", { conversation_id: own.talk, sender_id: ben.id }, "shown-peer-message");
    await row("public.member_peer_messages", { conversation_id: far.talk, sender_id: one }, "hidden-peer-message-of-others");

    // A weekly answer shows its choices, not a text: each one here has a period of its own.
    const weekly = async (author, closes) => {
      const id = randomUUID();
      await row("private.weekly_period", { id, chapter_id: id, closes: new Date(Date.now() + closes * 86_400_000) }, "week");
      await row("private.weekly_response", { period_id: id, author_id: author, workload: "same", safety: "yes" }, "week");
      return id;
    };
    const [answered, over, foreign] = [await weekly(ana.id, 1), await weekly(ana.id, -31), await weekly(ben.id, 1)];
    await row("private.compass_training_samples", { user_id: ana.id, expires_at: new Date(Date.now() + 86_400_000) }, "shown-training-sample");
    await row("private.compass_training_samples", { user_id: ana.id, expires_at: new Date(Date.now() - 86_400_000) }, "hidden-training-sample-expired");
    await row("private.platform_work_sessions", { user_id: ana.id, removed_at: null }, "shown-work-session");
    await row("private.platform_work_sessions", { user_id: ana.id, removed_at: new Date() }, "hidden-work-session-removed");

    await row("public.member_evidence_log_entries", { user_id: ana.id, archived_at: null }, "shown-evidence");
    await row("public.member_evidence_log_entries", { user_id: ana.id, archived_at: new Date() }, "hidden-evidence-put-away");

    const hers = await download(ana);
    expect(hers).toContain(answered);
    for (const id of [over, foreign]) expect(hers).not.toContain(id);
    const marks = (text, start) => [...new Set(text.match(new RegExp(`${start}-[a-z-]+`, "g")) ?? [])].sort();
    expect(marks(hers, "hidden")).toEqual([]);
    expect(hers).not.toMatch(/undone-case|bens-|their-talk/);
    expect(marks(hers, "shown")).toEqual(["shown-case-note", "shown-evidence", "shown-file", "shown-message-by-her", "shown-message-to-her", "shown-peer-message", "shown-question", "shown-training-sample", "shown-work-session"]);
  });
});
