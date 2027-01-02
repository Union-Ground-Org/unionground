import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newServer, openPage } from "./helpers/blockWorld.jsx";

// #16797: orders nobody thought of, walked on the real loader and the real wrapper of the
// writes. Every step is one of a few events: a press, its storing, its answer (confirmed,
// refused, lost), a change made elsewhere (another tab or device), coming back to the page,
// and each list seeing the server, answering or failing alone. After each step:
// - a block this page has learned of, by a confirmed answer or a good read, and which the
//   server has held since, is hidden: in the chat and in channels, each by its own list
//   (a confirmed Block tells both);
// - once nothing is on its way, a part whose newest read was good, with nothing stored
//   since it saw the server, shows what the server holds.
beforeEach(() => { vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture"))); });
afterEach(() => { vi.unstubAllGlobals(); });

const PARTS = ["chat", "words"];
async function walk(from, steps) {
  const server = newServer(from);
  const page = await openPage(server);
  const learned = { chat: from, words: from };
  const exact = { chat: true, words: true };
  const seen = new Map(); // read -> what it saw, and whether that still holds
  const presses = [];
  const stored = () => { for (const part of PARTS) { exact[part] = false; if (!server.blocked) learned[part] = false; } for (const one of seen.values()) { one.current = false; if (!server.blocked) one.holds = false; } };
  const look = () => ({ saw: server.blocked, holds: server.blocked, current: true });
  const letGo = () => { for (const press of presses) if (!server.blocked) press.holds = false; };
  const played = [];
  try {
    for (const [what, argument] of steps) {
      const press = presses.at(-1);
      if (what === "press") {
        const shown = page.state().chat === "shown";
        if (argument !== shown) continue; // Only the other state has a button.
        presses.push({ block: argument, holds: false });
        await page.press(argument);
      } else if (["stored", "confirm", "refuse", "lose"].includes(what)) {
        if (!press || press.done || (what === "stored" && press.stored) || (what === "confirm" && !press.stored) || (what === "refuse" && press.stored)) continue;
        await page[what](presses.length);
        if (what === "stored") { press.stored = true; stored(); letGo(); press.holds = press.block; }
        else press.done = true;
        if (what === "confirm" && press.block && press.holds) learned.chat = learned.words = true;
      } else if (what === "elsewhere") {
        await page.elsewhere(!server.blocked);
        stored(); letGo();
      } else if (what === "back") { await page.back(); exact.chat = exact.words = false; }
      else if (what === "see") { const read = page.requests[argument].at(-1); if (!read) continue; await page.see(argument); if (!seen.has(read)) seen.set(read, look()); }
      else if (what === "replaced") { if (!await page.replaced(argument, "good")) continue; }
      else {
        const saw = seen.get(page.requests[argument].at(-1)) ?? look();
        // Refused or lost, a press retires the read under way: its answer counts for nothing.
        const live = page.loader.inspect().get(page.lists[argument]).status === "loading";
        if (!await page[what](argument)) continue;
        if (live) {
          if (what === "good") { learned[argument] = saw.saw && saw.holds; exact[argument] = saw.current; } else exact[argument] = false;
        }
      }
      // A request gives up after a while, so not more than one replaced read is ever waiting.
      for (const part of PARTS) while (page.requests[part].length > 2) await page.replaced(part, "fail");
      played.push([what, argument].filter((one) => one !== undefined).join(" "));
      const now = page.state();
      const awaited = PARTS.some((part) => page.requests[part].length);
      const order = `${from ? "blocked" : "open"}: ${played.join(" > ")}`;
      for (const part of PARTS) {
        if (learned[part] && now[part] === "shown") return { order, broken: `${part} shown although its block was learned` };
        if (!awaited && exact[part] && (now[part] === "hidden") !== server.blocked) return { order, broken: `${part} ${now[part]} after a good read, server ${server.blocked ? "blocked" : "open"}` };
      }
      if (!now.notice) return { order, broken: "a notice written in office is put away" };
    }
    return { order: played.join(" > "), broken: null };
  } finally { page.close(); }
}

it("checks the last reply even when Block already retired that chat read", async () => {
  const result = await walk(false, [["back"], ["see", "chat"], ["press", true], ["stored"], ["confirm"], ["good", "chat"]]);
  expect(result.order).toMatch(/confirm > good chat$/);
  expect(result.broken).toBeNull();
});

// A fixed draw, so every run walks the same orders.
function draw(seed) {
  let state = seed;
  return (count) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % count; };
}
const EVENTS = [["press", true], ["press", false], ["press", true], ["press", false], ["stored"], ["stored"], ["confirm"], ["confirm"], ["refuse"], ["lose"], ["elsewhere"], ["back"],
  ["see", "chat"], ["see", "words"], ["good", "chat"], ["good", "words"], ["fail", "chat"], ["fail", "words"], ["nothing", "words"], ["replaced", "chat"], ["replaced", "words"]];

const FROM = Number(process.env.BLOCK_ORDERS_FROM ?? 1);
const COUNT = Number(process.env.BLOCK_ORDERS_COUNT ?? 60);
describe.each([true, false])("orders on the real loader and writes, blocked at the start: %s", (from) => {
  it("keeps every learned block hidden and shows what a good read says", async () => {
    const broken = [];
    for (let seed = FROM; seed < FROM + COUNT; seed += 1) {
      const next = draw(seed * 7919);
      const result = await walk(from, Array.from({ length: 14 }, () => EVENTS[next(EVENTS.length)]));
      if (result.broken) broken.push(result);
    }
    expect(broken).toEqual([]);
  }, 60_000);
});
