// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { askChannelBlocks, CHANNEL_BLOCK_READS } from "../src/features/messaging/channelBlockReads.js";
import { confirmPeerContactReadWrites } from "../src/features/messaging/confirmedPeerReadState.js";
import { MEMBER_ROUTE_RESOURCES } from "../src/lib/memberSessionLoader.js";
import contract from "../scripts/db-contract.json" with { type: "json" };

// #16465: the function goes live first, on every site; then a change of its own
// switches the website's read on. Never the other way round (#16537).
const on = CHANNEL_BLOCK_READS.length > 0;
it("asks whom the reader blocked only when it is switched on, and never before the contract has the function", async () => {
  const served = contract.functions.some(({ sig }) => sig.startsWith("public.get_my_channel_blocks("));
  expect(CHANNEL_BLOCK_READS).toEqual(on ? ["rpc:get_my_channel_blocks"] : []);
  expect(on && !served).toBe(false);
  for (const view of ["messages", "hub"]) expect(MEMBER_ROUTE_RESOURCES[view].includes("rpc:get_my_channel_blocks")).toBe(on);
  const rpc = vi.fn(async () => ({ data: { people: [], official: [] }, error: null }));
  await askChannelBlocks({ rpc });
  expect(rpc).toHaveBeenCalledWith("get_my_channel_blocks");
  // One list, one place that asks: no read of the page's own beside the session loader (#16465).
  const askers = execFileSync("git", ["grep", "-lE", "askChannelBlocks|rpc\\(.get_my_channel_blocks", "--", "src"], { encoding: "utf8" }).trim().split("\n");
  expect(askers.sort()).toEqual(["src/features/messaging/channelBlockReads.js", "src/features/messaging/channelBlocks.js", "src/lib/memberApi.js", "src/lib/memberSessionLoader.js"]);
});

// The new server names whom the reader blocked. Until the read is on, the next
// load would bring the posts back, so none may go away in between.
it("leaves the channels alone after a block while the read is off, whatever the server answers", async () => {
  const chat = { id: "chat", state: "open", messages: [] };
  const post = { id: "p", author_id: "00000000-0000-4000-8000-000000000002", body: "Words", created_at: "2026-12-24T14:00:00Z" };
  let shown = { member: { id: "reader", chapterId: "chapter" }, peerContact: { conversations: [chat] },
    product: { channelBlocks: null, spaces: [{ id: "s", threads: [{ id: "t", space_id: "s", unreadCount: 1, posts: [post] }] }] } };
  const loader = { userId: "reader", confirmRows: vi.fn(), confirmProjection: vi.fn() };
  const api = confirmPeerContactReadWrites({ setBlock: async () => ({ id: "chat", state: "blocked_by_viewer", blockedId: post.author_id, chapterId: "chapter" }) }, {
    userId: "reader", getLoader: () => loader, isCurrent: () => true, getData: () => shown, setData: (apply) => { shown = apply(shown); } });
  const before = shown.product;
  await api.setBlock("chat", true);
  expect(shown.peerContact.conversations[0].state).toBe("blocked_by_viewer");
  expect(shown.product === before).toBe(!on);
  expect(loader.confirmRows).toHaveBeenCalledTimes(on ? 1 : 0);
});

it("projects the page again after a block only when the read is on, and then with fresh private chats", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const start = app.indexOf("const rereadChannelBlocks = ");
  expect(app.slice(start, start + 200)).toMatch(/^const rereadChannelBlocks = CHANNEL_BLOCK_READS\.length\s*\? \(\) => refresh\(undefined, \[\.\.\.CHANNEL_BLOCK_READS, "rpc:list_reward_peer_contact"\]\)/);
});
