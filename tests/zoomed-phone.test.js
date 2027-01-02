// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import postcss from "postcss";
import { expect, it, vi } from "vitest";
import { watchZoomedPhone, ZOOMED_PHONE_QUERY } from "../src/lib/zoomedPhone.js";

// Record #15788: a 390 pixel phone at 200% zoom lays a page out 195 pixels
// wide. The rules for that must never reach a page of 320 pixels or more.
const folder = new URL("../src/zoomedPhone/", import.meta.url);
const sheets = readdirSync(folder).filter((name) => name.endsWith(".css"));

it("keeps every zoomed-phone rule inside the one width query, and loads every sheet", () => {
  const index = readFileSync(new URL("index.js", folder), "utf8");
  expect(sheets.length).toBeGreaterThan(0);
  for (const name of sheets) {
    expect(index).toContain(`import "./${name}";`);
    const top = postcss.parse(readFileSync(new URL(name, folder), "utf8")).nodes.filter((node) => node.type !== "comment");
    expect(top.map((node) => `@${node.name} ${node.params}`)).toEqual([`@media ${ZOOMED_PHONE_QUERY}`]);
    // A view's own sheet can load later, so each selector outranks it.
    top[0].walkRules((rule) => rule.selectors.forEach((selector) => expect(selector).toMatch(/^:root /)));
  }
});

it("lets the page be as narrow as the window", () => {
  const body = postcss.parse(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")).nodes
    .filter((node) => node.type === "rule" && node.selector === "body");
  expect(body.length).toBeGreaterThan(0);
  body.forEach((rule) => rule.walkDecls("min-width", (declaration) => { throw new Error(`body has min-width ${declaration.value}`); }));
});

function windowAt(matches) {
  const listeners = new Set();
  const query = {
    matches,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  const resize = async (next) => { query.matches = next; await Promise.all([...listeners].map((listener) => listener())); };
  return { view: { matchMedia: vi.fn(() => query) }, resize };
}

it("loads nothing at 320 pixels and wider, and the sheets once when the page gets narrower", async () => {
  const { view, resize } = windowAt(false);
  const load = vi.fn(async () => {});
  await watchZoomedPhone(view, load);
  expect(view.matchMedia).toHaveBeenCalledWith("(max-width: 319px)");
  expect(load).not.toHaveBeenCalled();
  await resize(true);
  await resize(false);
  await resize(true);
  expect(load).toHaveBeenCalledTimes(1);
});

it("tries a failed load once more at once", async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  await watchZoomedPhone(windowAt(true).view, load);
  expect(load).toHaveBeenCalledTimes(2);
});

it("waits for the sheets on a page that opens narrow, and survives a load that keeps failing", async () => {
  const { view, resize } = windowAt(true);
  const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  await expect(watchZoomedPhone(view, load)).resolves.toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
  await resize(true);
  expect(load).toHaveBeenCalledTimes(3);
  await expect(watchZoomedPhone({})).resolves.toBeUndefined();
});
