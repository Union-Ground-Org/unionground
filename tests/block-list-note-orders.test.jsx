import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chats, newServer, openPage, PERSON, ME } from "./helpers/blockWorld.jsx";
import { knownChannelBlocks } from "../src/features/messaging/blockRule.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";

// #16797: another device ends one block (peer-1) and makes another (peer-2),
// in the orders where the kept list could not be paired with the chats at once.
let page = null;
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture"))); });
afterEach(() => { page?.close(); page = null; cleanup(); vi.unstubAllGlobals(); delete Element.prototype.scrollIntoView; });
const flags = () => { const { channelBlocksUnknown, channelsDegraded } = page.shown.data.product; return [channelBlocksUnknown, Boolean(channelsDegraded)]; };
const withBlocked = (...ids) => ({ ...chats(false), conversations: chats(false).conversations.map((chat) => ({ ...chat, state: ids.includes(chat.id) ? "blocked_by_viewer" : "open" })) });
const swapped = withBlocked("peer-2");
const CHATS = "rpc:list_reward_peer_contact";
async function swappedAndListFails() { await page.back(); await page.give("chat", swapped); await page.fail("words"); }

it("the chats failed when the list came", async () => {
  page = await openPage(newServer(true));
  await page.back(); await page.fail("chat"); await page.good("words");
  expect(flags()).toEqual([false, false]);
  await swappedAndListFails();
  expect(flags()).toEqual([true, true]);
  await page.back(); await page.give("chat", swapped); await page.good("words");
  expect(flags()).toEqual([false, false]);
});

it("the chats came alone after the list, with a new private message", async () => {
  page = await openPage(newServer(true));
  await page.back(); await page.fail("chat"); await page.good("words");
  page.loader.invalidateResources([CHATS]);
  const load = page.loader.loadRoute("messages");
  await page.act(() => {}); await page.give("chat", swapped); await load;
  await swappedAndListFails();
  expect(flags()).toEqual([true, true]);
});

it("the chats showed one block more than the list when both came", async () => {
  page = await openPage(newServer(true));
  await page.back(); await page.give("chat", withBlocked("peer-1", "peer-2")); await page.good("words");
  await swappedAndListFails();
  expect(flags()).toEqual([true, true]);
});

it("a block made on this page is ended elsewhere, and another one made", async () => {
  page = await openPage(newServer(false));
  await page.press(true); await page.stored(1); await page.confirm(1);
  await page.good("chat"); await page.fail("words");
  expect(flags()).toEqual([false, false]);
  await swappedAndListFails();
  expect(flags()).toEqual([true, true]);
});

it("the same block, and the chats failing once, gives no warning", async () => {
  page = await openPage(newServer(true));
  await page.back(); await page.fail("chat"); await page.good("words");
  await page.back(); await page.good("chat"); await page.fail("words");
  expect(flags()).toEqual([false, false]);
});

it("another chapter's session takes the people over, and no note outlives its good read", async () => {
  page = await openPage(newServer(true));
  await page.back(); await page.good("chat"); await page.good("words");
  const carried = knownChannelBlocks(page.loader);
  expect(carried).toMatchObject({ people: [PERSON], partial: true });
  page.loader.confirmRows("rpc:get_my_channel_blocks", () => carried);
  await page.back(); await page.good("chat"); await page.fail("words");
  expect(flags()).toEqual([true, true]);
  await page.back(); await page.good("chat"); await page.good("words");
  expect(flags()).toEqual([false, false]);
  await page.back(); await page.good("chat"); await page.fail("words");
  expect(flags()).toEqual([false, false]);
});

const client = (answer) => {
  const query = new Proxy({}, { get: (_t, key) => (key !== "then" ? () => query : (resolve, reject) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject)) });
  const profile = { id: ME, first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter" };
  const one = new Proxy({}, { get: (_t, key) => (key !== "then" ? () => one : (resolve, reject) => Promise.resolve({ data: profile, error: null }).then(resolve, reject)) });
  return { from: (table) => (table === "member_profiles" ? one : query), rpc: async (name) => (name === "get_my_channel_blocks" ? answer() : { data: null, error: null }) };
};
const unknown = async (loader, route) => (await loader.loadRoute(route)).product.channelBlocksUnknown;

it("the missed mark ends with sign-out, and with a good answer that came late", async () => {
  const failing = createMemberSessionLoader(client(() => ({ data: null, error: { code: "57014", message: "late" } })), { id: ME });
  expect(await unknown(failing, "messages")).toBe(true);
  expect(await unknown(failing, "today")).toBe(true);
  failing.dispose();
  const next = createMemberSessionLoader(client(() => ({ data: { people: [], official: [], chapterId: "chapter" }, error: null })), { id: ME });
  expect(await unknown(next, "today")).toBe(false);
  next.dispose();
  let give;
  const late = createMemberSessionLoader(client(() => new Promise((resolve) => { give = resolve; })), { id: ME });
  expect(await unknown(late, "messages")).toBe(true);
  give({ data: { people: [], official: [], chapterId: "chapter" }, error: null });
  await new Promise((done) => { setTimeout(done, 20); });
  expect(await unknown(late, "today")).toBe(false);
  late.dispose();
});
