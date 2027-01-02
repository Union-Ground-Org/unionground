// #15730: how the website sends a save that names what the person saw.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sendExpecting, seenIn } from "../src/lib/expectedSave.js";
import { SharedEditStop } from "../src/lib/sharedFormEdit.js";
import { CHANGED_SINCE_OPENED, EXPECTED_COLUMNS } from "./helpers/expectedSaves.js";

const answering = (...results) => ({ rpc: vi.fn(async () => results.shift()) });
const SAVED = { data: { id: "c1" }, error: null };

describe("a save that names what the person saw", () => {
  it("sends the stored values beside the new ones, and none for a new item", async () => {
    const client = answering(SAVED, SAVED);
    expect(await sendExpecting((sent) => client.rpc("save", sent), { p_name: "New" }, seenIn({ id: "c1", name: "Old", ends_on: undefined }, ["name", "ends_on"]))).toBe(SAVED);
    expect(client.rpc).toHaveBeenLastCalledWith("save", { p_name: "New", p_expected: { name: "Old", ends_on: null } });
    await sendExpecting((sent) => client.rpc("save", sent), { p_name: "New" }, seenIn(null, ["name"]));
    expect(client.rpc).toHaveBeenLastCalledWith("save", { p_name: "New" });
  });

  it("saves as before on a database that does not know the values yet", async () => {
    const client = answering({ data: null, error: { code: "PGRST202", message: "no function" } }, SAVED);
    expect(await sendExpecting((sent) => client.rpc("save", sent), { p_name: "New" }, { name: "Old" })).toBe(SAVED);
    expect(client.rpc.mock.calls).toEqual([["save", { p_name: "New", p_expected: { name: "Old" } }], ["save", { p_name: "New" }]]);
  });

  it("takes a bare 404 for the same answer, and not one that names a reason", async () => {
    const client = answering({ data: null, status: 404, error: { message: "" } }, SAVED);
    expect(await sendExpecting((sent) => client.rpc("save", sent), {}, { name: "Old" })).toBe(SAVED);
    const refused = { data: null, status: 404, error: { code: "PT404", message: "gone" } };
    expect(await sendExpecting(answering(refused).rpc, {}, { name: "Old" })).toBe(refused);
  });

  it("stops when the stored item has changed, and never sends it again without the values", async () => {
    const client = answering({ data: null, error: CHANGED_SINCE_OPENED });
    const stopped = await sendExpecting((sent) => client.rpc("save", sent), {}, { name: "Old" }).catch((error) => error);
    expect(stopped).toBeInstanceOf(SharedEditStop);
    expect(stopped.reason).toBe("changed");
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("hands every other refusal on as it is", async () => {
    for (const error of [{ code: "42501", message: "leadership required" }, { code: "PT409", details: "another_reason", message: "x" }, { message: "fetch failed" }]) {
      const client = answering({ data: null, error });
      expect(await sendExpecting((sent) => client.rpc("save", sent), {}, { name: "Old" })).toEqual({ data: null, error });
      expect(client.rpc).toHaveBeenCalledTimes(1);
    }
  });

  // Ten functions ask in one migration; the contact log follows in its own.
  const migrations = readdirSync("supabase/migrations").filter((name) => name >= "20261221054000").map((name) => readFileSync(`supabase/migrations/${name}`, "utf8"))
    .filter((sql) => /assert_saw_current\(\w+,\s*p_expected/.test(sql));
  it.runIf(migrations.length)("names the columns each database function asks for", () => {
    const asked = Object.fromEntries([...migrations.join("\n").matchAll(/create function public\.(\w+)\((?:(?!create function)[^])*?assert_saw_current\(\w+,\s*p_expected,\s*array\[([^\]]+)\]/gi)]
      .map(([, name, columns]) => [name, columns.match(/\w+/g)]));
    const { save_chapter_contact_log: contact, ...now } = EXPECTED_COLUMNS;
    expect(asked).toEqual(asked.save_chapter_contact_log ? { ...now, save_chapter_contact_log: contact } : now);
  });
});
