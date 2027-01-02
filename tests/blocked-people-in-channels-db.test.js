// @vitest-environment node
// UX-UNIONGROUND-BLOCKED-PERSONS-CHANNEL-POSTS-STILL-SHOW-20261224 (#16465): what
// a blocked person writes in a chapter channel leaves the notices, counts,
// unread marks, mention search, Threads and Later of the person who blocked
// them, and of nobody else. An official post stays. Two people share one name
// throughout, so nothing here can pass by matching names. Everything rolls back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SAME_NAME = "Fictional Alex Rivera";

live("a blocked person's posts in chapter channels", () => {
  let db, org, chapter, east, space, thread, minute, ids, sessions;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "blocked-channel-posts-proof" });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });

  const claims = (name) => JSON.stringify({ sub: ids[name], role: "authenticated", aal: "aal2", session_id: sessions[name] });
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  async function as(name, sql, args = []) {
    await db.query("savepoint caller");
    await db.query("select set_config('request.jwt.claims',$1,true)", [name ? claims(name) : ""]);
    await db.query(`set local role ${name ? "authenticated" : "anon"}`);
    try {
      const { rows } = await db.query(sql, args);
      await owner();
      await db.query("release savepoint caller");
      return rows[0]?.v;
    } catch (error) {
      await db.query("rollback to savepoint caller");
      await owner();
      return { refused: error.code };
    }
  }
  // Saves a post as its author; the server fills in who wrote it and in what office.
  async function post(name, { parent = null, body = "Fictional words", mentions = [], es = null } = {}) {
    const id = randomUUID();
    minute += 1;
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims(name)]);
    await db.query(`insert into public.chapter_thread_posts(id,thread_id,body,body_es,parent_post_id,mentioned_user_ids,created_at)
      values($1,$2,$3,$4,$5,$6::uuid[],now() - interval '2 hours' + make_interval(mins => $7))`, [id, thread, body, es, parent, mentions.map((other) => ids[other]), minute]);
    await owner();
    return id;
  }
  async function person(name, { title = null, role = null, orgRole = null, home = chapter, fullName = `Fictional ${name}` } = {}) {
    ids[name] = randomUUID();
    sessions[name] = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [ids[name], `${ids[name]}@example.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [ids[name], home, fullName]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, ids[name]]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status,display_title) values($1,$2,'active',$3)", [ids[name], home, title]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions[name], ids[name]]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[name]]);
    if (role) await grant(name, role, home);
    if (orgRole) await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, ids[name], orgRole]);
  }
  async function grant(name, role, home = chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [ids[name], role, home]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [ids[name], role, home]);
  }
  async function ungrant(name, role) {
    await db.query("delete from public.member_role_chapters where user_id=$1 and role=$2", [ids[name], role]);
    await db.query("delete from public.member_roles where user_id=$1 and role=$2", [ids[name], role]);
  }
  // A group of the union with the chapter below it. The union's own group is there
  // from the start, and the chapter's may be.
  async function group(name, below = null) {
    const id = randomUUID();
    await db.query("update public.organizations set kind='union', status='active' where id=$1", [org]);
    await db.query("insert into private.organization_groups(id,organization_id,parent_id,name,kind) select $2,$1,id,$3,'region' from private.organization_groups where organization_id=$1 and parent_id is null", [org, id, name]);
    if (!below) return id;
    const { rowCount } = await db.query("update private.organization_groups set parent_id=$2 where organization_id=$1 and chapter_id=$3 and unit_id is null", [org, id, below]);
    if (!rowCount) await db.query("insert into private.organization_groups(organization_id,parent_id,name,kind,chapter_id) values($1,$2,'Chapter','chapter',$3)", [org, id, below]);
    return id;
  }
  const block = (by, whom) => db.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2) on conflict do nothing", [ids[by], ids[whom]]);
  const unblock = (by, whom) => db.query("delete from private.member_peer_blocks where blocker_id=$1 and blocked_id=$2", [ids[by], ids[whom]]);
  const notices = async (name) => (await db.query("select count(*)::int n from public.member_notifications where user_id=$1 and kind='messages'", [ids[name]])).rows[0].n;
  const blocks = (name) => as(name, "select public.get_my_channel_blocks() v");
  const hidden = async (viewer, id) => (await db.query("select private.channel_post_hidden_for($1, p) v from public.chapter_thread_posts p where p.id=$2", [ids[viewer], id])).rows[0].v;
  const threads = (name) => as(name, "select public.list_my_reply_threads() v");
  const replies = (name, root) => as(name, "select public.get_my_reply_thread_page($1,$2) v", [root, space]);

  beforeEach(async () => {
    await db.query("begin");
    await db.query("set local statement_timeout='60s'");
    org = randomUUID();
    chapter = `blocked-${org}`;
    east = `blocked-east-${org}`;
    ids = {};
    sessions = {};
    minute = 0;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack Channel Proof ' || left($1::text,8))", [org]);
    await db.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,'Main',$1,'proof',$3,9971),($2,'East',$2,'proof',$3,9972)", [chapter, east, org]);
    await person("ann");
    await person("ben", { fullName: SAME_NAME });
    await person("twin", { fullName: SAME_NAME });
    await person("cora");
    await person("steward", { role: "steward" });
    await person("officer", { title: "Recording Secretary" });
    space = randomUUID();
    thread = randomUUID();
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims("cora")]);
    await db.query("insert into public.chapter_spaces(id,name) values($1,'Safety')", [space]);
    await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Night shift')", [thread, space]);
    await owner();
  });
  afterEach(async () => { await db.query("rollback"); });

  it("gives the caller only the ids they blocked, and tells the blocked person nothing", async () => {
    expect(await blocks("ann")).toEqual({ people: [], official: [], chapterId: chapter });
    const low = ids.ann < ids.ben ? "ann" : "ben", high = low === "ann" ? "ben" : "ann";
    const conversation = randomUUID(), request = randomUUID();
    await db.query("insert into public.member_peer_contact_requests(id,chapter_id,requester_id,recipient_id,status,responded_at) values($1,$2,$3,$4,'accepted',now())", [request, chapter, ids.ann, ids.ben]);
    await db.query("insert into public.member_peer_conversations(id,chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4,$5)", [conversation, chapter, ids[low], ids[high], request]);
    const before = await blocks("ben");
    expect(await as("ann", "select public.set_peer_conversation_block($1,true) v", [conversation])).toMatchObject({ state: "blocked_by_viewer", blockedId: ids.ben, chapterId: chapter });
    expect(await blocks("ann")).toEqual({ people: [ids.ben], official: [], chapterId: chapter });
    expect(await blocks("ben")).toEqual(before);
    expect(await blocks("twin")).toEqual({ people: [], official: [], chapterId: chapter });
    expect(await blocks(null)).toEqual({ refused: "42501" });
    expect(await as("ann", "select count(*) v from private.member_peer_blocks")).toEqual({ refused: "42501" });
    expect(await as("ann", "select private.blocked_channel_authors($1) v", [ids.ben])).toEqual({ refused: "42501" });
    expect(await as("ann", "select public.set_peer_conversation_block($1,false) v", [conversation])).toEqual({ id: conversation, state: "open", unblockedId: ids.ben });
    expect(await blocks("ann")).toEqual({ people: [], official: [], chapterId: chapter });
    await db.query("update public.member_chapter_memberships set display_title='Recording Secretary' where chapter_id=$1 and user_id=$2", [chapter, ids.ben]);
    expect(await as("ann", "select public.set_peer_conversation_block($1,true) v", [conversation])).toEqual({ id: conversation, state: "blocked_by_viewer", blockedOfficialId: ids.ben, chapterId: chapter });
    expect(await blocks("ann")).toEqual({ people: [ids.ben], official: [ids.ben], chapterId: chapter });
    expect(await blocks("ben")).toEqual(before);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids.ann, east]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids.ann, east]);
    expect(await as("ann", "select public.set_peer_conversation_block($1,true) v", [conversation])).toMatchObject({ blockedId: ids.ben, chapterId: east });
    expect(await blocks("ann")).toEqual({ people: [ids.ben], official: [], chapterId: east });
    // Without an open chapter nobody can say whether it was an officer: nobody is named.
    await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [ids.ann]);
    await db.query("update public.member_profiles set chapter_id=null where id=$1", [ids.ann]);
    expect(await blocks("ann")).toEqual({ people: [ids.ben], official: [], chapterId: null });
    expect(await as("ann", "select public.set_peer_conversation_block($1,true) v", [conversation])).toEqual({ id: conversation, state: "blocked_by_viewer" });
  });

  it("keeps the notice of a post that was there before the block", async () => {
    const id = await post("ben", { mentions: ["ann"] });
    expect(await notices("ann")).toBe(1);
    await block("ann", "ben");
    expect([await notices("ann"), await hidden("ann", id)]).toEqual([1, true]);
  });

  it("sends no notice about the blocked person's post, only to the person who blocked", async () => {
    await block("ann", "ben");
    const everybody = ["ann", "cora"];
    await post("ben", { mentions: everybody });
    expect([await notices("ann"), await notices("cora")]).toEqual([0, 1]);
    await post("twin", { mentions: everybody });
    expect([await notices("ann"), await notices("cora")]).toEqual([1, 2]);
    // The other direction: the blocked person hears from the blocker as before.
    await post("ann", { mentions: ["ben"] });
    expect(await notices("ben")).toBe(1);
    // Every other reason for a notice: @here, a keyword and every post.
    await db.query("insert into public.member_presence(user_id,organization_id,status,last_seen_at) values($1,$2,'online',now()),($3,$2,'online',now()) on conflict do nothing", [ids.ann, org, ids.cora]);
    for (const name of everybody) {
      await db.query("insert into public.chapter_space_notification_settings(organization_id,space_id,user_id,notification_level,keywords) values($1,$2,$3,'all',array['overtime'])", [org, space, ids[name]]);
    }
    await post("ben", { body: "@here overtime again" });
    await post("ben", { body: "Nothing special" });
    expect([await notices("ann"), await notices("cora")]).toEqual([1, 4]);
    await unblock("ann", "ben");
    await post("ben", { mentions: everybody });
    expect([await notices("ann"), await notices("cora")]).toEqual([2, 5]);
  });

  it("keeps an official post, also after the office ends and when the author was blocked in a private chat", async () => {
    await person("coordinator", { role: "coordinator" });
    await person("admin", { orgRole: "admin" });
    // A Regional rep counts in the chapters of their region, by the assignment alone.
    await person("rep");
    const region = await group("Region", chapter);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'regional_rep')", [org, ids.rep]);
    await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values($1,$2,'regional_rep',$3)", [org, ids.rep, region]);
    const official = ["steward", "officer", "coordinator", "admin", "rep"];
    for (const name of official) {
      await block("ann", name);
      const id = await post(name, { mentions: ["ann"] });
      expect([name, await hidden("ann", id)]).toEqual([name, false]);
    }
    expect(await notices("ann")).toBe(official.length);
    expect((await blocks("ann")).official).toEqual(official.map((name) => ids[name]).sort());
    // Written in office, then the office ends: this post stays, a new one does not.
    const asOfficer = await post("officer"), asCoordinator = await post("coordinator");
    await db.query("update public.member_chapter_memberships set display_title=null where user_id=$1", [ids.officer]);
    await ungrant("coordinator", "coordinator");
    expect([await hidden("ann", asOfficer), await hidden("ann", asCoordinator)]).toEqual([false, false]);
    expect([await hidden("ann", await post("officer")), await hidden("ann", await post("coordinator"))]).toEqual([true, true]);
    // Written as a member, then elected: the old words do not become official.
    const asMember = await post("ben");
    await block("ann", "ben");
    await db.query("update public.member_chapter_memberships set display_title='Trustee' where user_id=$1", [ids.ben]);
    expect([await hidden("ann", asMember), await hidden("ann", await post("ben"))]).toEqual([true, false]);
  });

  it("keeps the post of a Coordinator or President whose group assignment covers the chapter, for as long as it did", async () => {
    const above = await group("North"), elsewhere = await group("South");
    await group("Below North", chapter);
    await db.query("update private.organization_groups set parent_id=$1 where organization_id=$2 and name='Below North'", [above, org]);
    // Each holds the role in the East chapter only and is an ordinary member here.
    const here = async (name, role) => {
      await person(name, { role, home: east });
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids[name], chapter]);
      await block("ann", name);
    };
    const assign = (name, role, to) => db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,$3,$4,$5)", [org, ids[name], role, to, east]);
    const marks = async (id) => [(await db.query("select written_in_office v from public.chapter_thread_posts where id=$1", [id])).rows[0].v, await hidden("ann", id)];
    await here("coordinator", "coordinator");
    await here("president", "vp");
    await here("ended", "coordinator");
    await here("other", "coordinator");
    await block("ann", "ben");
    const early = await post("coordinator", { mentions: ["ann"] });
    await assign("coordinator", "coordinator", above);
    await assign("president", "vp", above);
    await assign("ended", "coordinator", above);
    await assign("other", "coordinator", elsewhere);
    expect(await notices("ann")).toBe(0);
    for (const name of ["coordinator", "president"]) expect([name, await marks(await post(name, { mentions: ["ann"] }))]).toEqual([name, [true, false]]);
    expect(await notices("ann")).toBe(2);
    expect((await blocks("ann")).official).toEqual([ids.coordinator, ids.president, ids.ended].sort());
    // The mark follows the moment of the post: not before the assignment, not after its end.
    expect(await marks(early)).toEqual([false, true]);
    const during = await post("ended");
    await db.query("delete from private.organization_group_steward_roots where user_id=$1", [ids.ended]);
    expect([await marks(during), await marks(await post("ended", { mentions: ["ann"] }))]).toEqual([[true, false], [false, true]]);
    // Without the role it rests on, an assignment is gone too.
    await ungrant("president", "vp");
    expect(await marks(await post("president", { mentions: ["ann"] }))).toEqual([false, true]);
    // A group that does not hold this chapter, and an ordinary member.
    for (const name of ["other", "ben"]) expect([name, await marks(await post(name, { mentions: ["ann"] }))]).toEqual([name, [false, true]]);
    expect(await notices("ann")).toBe(2);
    expect((await blocks("ann")).official).toEqual([ids.coordinator]);
  });

  it("an older post without a mark stays while its author holds an office today, and nobody can set the mark", async () => {
    await block("ann", "officer");
    await block("ann", "ben");
    const fromOfficer = await post("officer"), fromMember = await post("ben");
    await db.query("set local session_replication_role=replica");
    await db.query("update public.chapter_thread_posts set written_in_office=null where thread_id=$1", [thread]);
    await db.query("set local session_replication_role=origin");
    expect([await hidden("ann", fromOfficer), await hidden("ann", fromMember)]).toEqual([false, true]);
    await db.query("update public.member_chapter_memberships set display_title=null where user_id=$1", [ids.officer]);
    expect(await hidden("ann", fromOfficer)).toBe(true);
    const claimed = await as("ben", "insert into public.chapter_thread_posts(thread_id,body,written_in_office) values($1,'I say I am official',true) returning written_in_office v", [thread]);
    expect(claimed).toEqual({ refused: "42501" });
    await db.query("update public.chapter_thread_posts set written_in_office=true where id=$1", [fromMember]);
    expect(await hidden("ann", fromMember)).toBe(true);
  });

  it("keeps a notice written as staff before the office mark, after the office ended", async () => {
    await person("coordinator", { role: "coordinator" });
    await block("ann", "coordinator");
    await block("ann", "ben");
    const notice = await post("coordinator", { body: "A notice" }), plain = await post("ben");
    // As on a post between the staff mark (20261221067225) and the office mark.
    await db.query("set local session_replication_role=replica");
    await db.query("update public.chapter_thread_posts set written_in_office=null where thread_id=$1", [thread]);
    await db.query("set local session_replication_role=origin");
    expect((await db.query("select written_as_staff v, author_role label from public.chapter_thread_posts where id=$1", [notice])).rows[0]).toEqual({ v: true, label: null });
    await ungrant("coordinator", "coordinator");
    expect((await db.query("select private.holds_chapter_office($1,$2) v", [ids.coordinator, chapter])).rows[0].v).toBe(false);
    expect([await hidden("ann", notice), await hidden("ann", plain)]).toEqual([false, true]);
  });

  it("judges an office by the union and chapter of the post", async () => {
    const [otherOrg, other] = [randomUUID(), `blocked-other-${org}`];
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack Second Proof ' || left($1::text,8))", [otherOrg]);
    await db.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,'Other',$1,'proof',$2,9973)", [other, otherOrg]);
    for (const name of ["ann", "ben"]) {
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [otherOrg, ids[name]]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], other]);
    }
    await db.query("update public.member_chapter_memberships set display_title='Recording Secretary' where user_id=$1 and chapter_id=$2", [ids.ben, other]);
    await block("ann", "ben");
    const here = await post("ben");
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids.ben, other]);
    const [otherSpace, otherThread] = [randomUUID(), randomUUID()];
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims("ben")]);
    await db.query("insert into public.chapter_spaces(id,name) values($1,'Safety')", [otherSpace]);
    await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Night shift')", [otherThread, otherSpace]);
    await owner();
    thread = otherThread;
    const there = await post("ben");
    expect((await db.query("select chapter_id v from public.chapter_thread_posts where id=$1", [there])).rows[0].v).toBe(other);
    expect([await hidden("ann", here), await hidden("ann", there)]).toEqual([true, false]);
  });

  it("still stores a post sent twice within seconds once, with its mark", async () => {
    const send = (name, words) => as(name, "insert into public.chapter_thread_posts(thread_id,body) values($1,$2)", [thread, words]);
    const stored = async (words) => (await db.query("select author_id as author, written_in_office as office from public.chapter_thread_posts where thread_id=$1 and body=$2", [thread, words])).rows;
    // The guard (20261221067086) knows a repeated send by the path the API was asked for, as the apps send it.
    await db.query("select set_config('request.path','/chapter_thread_posts',true)");
    for (const [name, words, office] of [["ben", "The same words twice", false], ["officer", "The same notice twice", true]]) {
      expect(await send(name, words)).toBeUndefined();
      expect(await send(name, words)).toBeUndefined();
      expect(await stored(words)).toEqual([{ author: ids[name], office }]);
    }
    // Other words, or the same words from somebody else, are posts of their own.
    await send("ben", "Other words");
    await send("cora", "The same words twice");
    expect([(await stored("Other words")).length, (await stored("The same words twice")).length]).toEqual([1, 2]);
    await db.query("select set_config('request.path','',true)");
  });

  it("leaves hidden replies out of counts, unread, the newest reply and the names, and marks them in the thread", async () => {
    const mine = await post("ann");
    const twins = await post("twin", { parent: mine, body: "From the other Alex" });
    const bens = await post("ben", { parent: mine, body: "From the blocked Alex" });
    const bensOwn = await post("ben", { body: "A first post", es: "Un primer mensaje" });
    await post("cora", { parent: bensOwn });
    await post("ann", { parent: bensOwn });
    const onlyBen = await post("ann");
    const onlyReply = await post("ben", { parent: onlyBen, body: "Hidden answer" });
    const mentionedByBen = await post("cora");
    await post("ben", { parent: mentionedByBen, mentions: ["ann"] });

    const open = await threads("ann");
    expect(open.items.map((item) => item.rootId).sort()).toEqual([mine, bensOwn, onlyBen, mentionedByBen].sort());
    await block("ann", "ben");
    const shown = await threads("ann");
    // The reader's own thread stays. A mention only in a blocked reply does not invite them.
    expect(shown.items.map((item) => item.rootId).sort()).toEqual([mine, bensOwn, onlyBen].sort());
    expect(shown.items.find((item) => item.rootId === onlyBen)).toMatchObject({
      replyCount: 0, unreadReplies: 0, people: ["Fictional ann"],
      newestReply: { id: onlyReply, hidden: true, author_name: "", body: "", body_es: null },
    });
    expect((await replies("ann", onlyBen)).replies).toMatchObject([{ id: onlyReply, hidden: true }]);
    const own = shown.items.find((item) => item.rootId === mine);
    expect(own).toMatchObject({ replyCount: 1, unreadReplies: 1, newestReply: { id: twins } });
    expect(own.people).toEqual([SAME_NAME, "Fictional ann"]);
    const under = shown.items.find((item) => item.rootId === bensOwn);
    expect(under).toMatchObject({ root: { hidden: true, body: "", body_es: null, author_name: "" }, replyCount: 2 });
    expect(under.people).toEqual(["Fictional ann", "Fictional cora"]);
    expect(await as("ann", "select public.count_my_unread_reply_threads()::int v")).toBe(2);

    const page = await replies("ann", mine);
    expect(page).toMatchObject({ count: 1, hasMore: false });
    expect(page.parent).not.toHaveProperty("hidden");
    expect(page.replies.map((reply) => [reply.id, reply.hidden ?? false])).toEqual([[twins, false], [bens, true]]);
    expect((await replies("ann", bensOwn)).parent).toMatchObject({ hidden: true, body: "A first post" });
    expect(await as("ann", "select public.get_member_message_reply_counts('channel',array[$1]::uuid[]) v", [mine])).toEqual({ [mine]: 1 });

    // Nobody else's view changes, the blocked person's least of all.
    expect(await as("ben", "select public.get_member_message_reply_counts('channel',array[$1]::uuid[]) v", [mine])).toEqual({ [mine]: 2 });
    expect((await replies("ben", mine)).replies.some((reply) => "hidden" in reply)).toBe(false);
    expect((await replies("cora", mine)).replies.some((reply) => "hidden" in reply)).toBe(false);

    await unblock("ann", "ben");
    expect(await threads("ann")).toEqual(open);
  });

  it("keeps a saved post in Later without its words and name, and leaves it out of the mention search", async () => {
    const saved = await post("ben", { mentions: ["ann"], body: "Saved words", es: "Palabras guardadas" });
    const other = await post("twin", { mentions: ["ann"], body: "Other words" });
    for (const id of [saved, other]) await db.query("insert into public.member_saved_messages(owner_id,source_kind,channel_post_id) values($1,'channel',$2)", [ids.ann, id]);
    const later = () => as("ann", "select public.list_member_later('in_progress') v");
    const search = async () => (await as("ann", "select public.search_my_channel_mentions(null,30) v")).map((hit) => hit.postId);
    const before = await later();
    expect(before.items.map((item) => item.messageId).sort()).toEqual([saved, other].sort());
    expect(await search()).toEqual([other, saved]);
    await block("ann", "ben");
    const after = await later();
    expect(after.counts).toEqual(before.counts);
    expect(after.items.find((item) => item.messageId === saved)).toMatchObject({ hidden: true, author: "", authorInitials: "", firstLine: "", firstLineEs: null, place: "Night shift" });
    expect(after.items.find((item) => item.messageId === other)).toEqual(before.items.find((item) => item.messageId === other));
    expect(await search()).toEqual([other]);
    await unblock("ann", "ben");
    expect(await later()).toEqual(before);
    expect(await search()).toEqual([other, saved]);
  });

  it.each(["mark_chapter_space_unread", "mark_chapter_space_unread_top_level"])("%s goes back to the newest post that shows", async (name) => {
    const twins = await post("twin");
    await post("ben");
    await block("ann", "ben");
    await db.query("insert into public.chapter_space_reads(user_id,space_id,last_read_at) values($1,$2,now())", [ids.ann, space]);
    await as("ann", `select public.${name}($1) v`, [space]);
    const { rows } = await db.query(`select r.last_read_at < p.created_at as before_it, r.last_read_at > p.created_at - interval '1 second' as just
      from public.chapter_space_reads r, public.chapter_thread_posts p where r.user_id=$1 and r.space_id=$2 and p.id=$3`, [ids.ann, space, twins]);
    expect(rows[0]).toEqual({ before_it: true, just: true });
  });

  it("keeps a removed post removed, also one by a blocked person, and gives each new post both marks", async () => {
    const mine = await post("ann");
    const bens = await post("ben", { parent: mine, body: "Words to forget", es: "Palabras para olvidar" });
    const bensOwn = await post("ben", { body: "More words to forget" });
    const official = await post("steward", { parent: mine }), titled = await post("officer", { parent: mine });
    await post("ann", { parent: bensOwn });
    const marks = async (id) => (await db.query("select written_as_staff as staff, written_in_office as office from public.chapter_thread_posts where id=$1", [id])).rows[0];
    expect([await marks(official), await marks(titled), await marks(bens)]).toEqual([{ staff: true, office: true }, { staff: false, office: true }, { staff: false, office: false }]);
    await block("ann", "ben");
    for (const id of [bens, bensOwn]) expect(await as("ben", "select public.remove_chapter_post($1) v", [id])).toMatchObject({ removed: true });
    const page = await replies("ann", mine);
    const gone = page.replies.find((reply) => reply.id === bens);
    expect(gone).toMatchObject({ hidden: true, body: "This post was removed.", body_es: "Esta publicación fue eliminada.", removed_at: expect.any(String) });
    expect((await replies("ann", bensOwn)).parent).toMatchObject({ hidden: true, body: "This post was removed.", removed_at: expect.any(String) });
    // Whoever blocked nobody reads the same removal without the mark, and an official post stays as it was.
    const twins = (await replies("cora", mine)).replies.find((reply) => reply.id === bens);
    expect(twins).toMatchObject({ body: "This post was removed.", removed_at: gone.removed_at });
    expect(twins).not.toHaveProperty("hidden");
    expect(page.replies.find((reply) => reply.id === official)).toMatchObject({ body: "Fictional words", removed_at: null });
    expect(JSON.stringify([page, await threads("ann"), await replies("ann", bensOwn)])).not.toContain("to forget");
    // Threads and Later say that it was removed, and name nobody.
    const removal = { author_name: "", body: "This post was removed.", body_es: "Esta publicación fue eliminada." };
    const listed = (await threads("ann")).items.find((item) => item.rootId === bensOwn);
    expect(listed.root).toMatchObject(removal);
    expect(listed.root).not.toHaveProperty("hidden");
    expect(listed.people).toEqual(["Fictional ann"]);
    const alone = await post("ann"), last = await post("ben", { parent: alone, body: "Words to forget as well" });
    await as("ben", "select public.remove_chapter_post($1) v", [last]);
    const newest = (await threads("ann")).items.find((item) => item.rootId === alone);
    expect(newest).toMatchObject({ replyCount: 0, unreadReplies: 0, newestReply: { id: last, ...removal } });
    expect(newest.newestReply).not.toHaveProperty("hidden");
    await db.query("insert into public.member_saved_messages(owner_id,source_kind,channel_post_id) values($1,'channel',$2)", [ids.ann, bensOwn]);
    const kept = (await as("ann", "select public.list_member_later('in_progress') v")).items.find((item) => item.messageId === bensOwn);
    expect(kept).toMatchObject({ author: "", firstLine: "This post was removed.", firstLineEs: "Esta publicación fue eliminada." });
    expect(kept).not.toHaveProperty("hidden");
    await unblock("ann", "ben");
    expect((await replies("ann", mine)).replies.find((reply) => reply.id === bens)).toEqual(twins);
    expect([await marks(bens), await hidden("ann", bens)]).toEqual([{ staff: false, office: false }, false]);
  });

  it("does not count an office in another chapter", async () => {
    await person("eastSteward", { role: "steward", home: east });
    const holds = async (name) => (await db.query("select private.holds_chapter_office($1,$2) v", [ids[name], chapter])).rows[0].v;
    expect([await holds("steward"), await holds("officer"), await holds("eastSteward"), await holds("ann")]).toEqual([true, true, false, false]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids.ben, east]);
    await grant("ben", "steward", east);
    await block("ann", "ben");
    const before = await notices("ann");
    const ordinary = await post("ben", { mentions: ["ann"] });
    expect((await db.query("select author_role,written_in_office from public.chapter_thread_posts where id=$1", [ordinary])).rows[0])
      .toEqual({ author_role: "steward", written_in_office: false });
    expect(await hidden("ann", ordinary)).toBe(true);
    expect(await notices("ann")).toBe(before);
  });
});
