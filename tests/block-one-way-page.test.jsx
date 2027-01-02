import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newServer, openPage } from "./helpers/blockWorld.jsx";
import { ENDINGS, ORDERS, expected, onMain, play } from "./helpers/blockOrders.js";

let page = null;
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture"))); });
afterEach(() => { page?.close(); page = null; cleanup(); vi.unstubAllGlobals(); delete Element.prototype.scrollIntoView; });

describe.each(["en", "es"])("a block hides, and only a good read shows again (%s)", (lang) => {
  describe.each(ORDERS.map((order) => [order.id, order.what, order]))("%s: %s", (_id, _what, order) => {
    it.each(Object.keys(ENDINGS))("then %s", async (ending) => {
      const server = newServer(order.from);
      page = await openPage(server, { view: true, lang });
      await play(page, order, ending);
      const { chat, words, notice } = page.state();
      expect({ chat, words }).toEqual(expected(order, ending));
      // Nowhere is a blocked person shown whom the website hid before this rule.
      const before = onMain(order, ending);
      if (server.blocked) expect([before.chat === "hidden" && chat === "shown", before.words === "hidden" && words === "shown"]).toEqual([false, false]);
      // What the person wrote in office is never put away.
      expect(notice).toBe(true);
    });
  });
});
