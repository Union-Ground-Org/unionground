// #13932: the server's one fixed staff-figures reply (code no_figures) is
// shown in the person's language. Only that exact envelope is translated; any
// other text, a model's answer or an ordinary question's reply is kept as it
// came. The transport is local; nothing reaches /api/guide.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestGuideReply } from "../src/lib/guideApi.js";
import { t } from "../src/lib/i18n.js";

const SERVER_SENTENCE = "None of those figures are available to you right now. Ask an administrator if you expected to see them.";
const canonical = () => ({ code: "no_figures", answer: SERVER_SENTENCE, sources: [], figures: { topics: ["caseload"] }, meta: { model: "data-gate", usage: null } });
const session = { access_token: "fixture-token" };

function reply(payload, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status })));
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("Compass no-figures reply language", () => {
  it("the catalogue's English line is the server's sentence, word for word", () => {
    expect(t("en", "compass.numbers.no_figures")).toBe(SERVER_SENTENCE);
    const server = readFileSync("api/guide.js", "utf8");
    expect(server).toContain(`code: "no_figures"`);
    expect(server).toContain(`answer: ${JSON.stringify(SERVER_SENTENCE)}`);
    expect(t("es", "compass.numbers.no_figures")).not.toBe(SERVER_SENTENCE);
  });

  it.each(["en", "es"])("the exact envelope reads in %s", async (lang) => {
    reply(canonical());
    await expect(requestGuideReply(session, "How many open cases?", { mode: "staff_data", lang })).resolves
      .toEqual({ answer: t(lang, "compass.numbers.no_figures"), sources: [] });
  });

  it.each([
    ["another sentence", (p) => ({ ...p, answer: `${SERVER_SENTENCE} Extra.` })],
    ["a model's answer under the code", (p) => ({ ...p, meta: { model: "model", usage: { total_tokens: 3 } } })],
    ["a source attached", (p) => ({ ...p, sources: [{ id: "kb-1", title: "Article" }] })],
    ["no code", ({ code: _code, ...p }) => p],
    ["another code", (p) => ({ ...p, code: "question_withheld" })],
    ["no figures block", ({ figures: _figures, ...p }) => p],
    ["usage recorded", (p) => ({ ...p, meta: { model: "data-gate", usage: { total_tokens: 1 } } })],
  ])("%s is shown as it came", async (_label, change) => {
    const payload = change(canonical());
    reply(payload);
    const result = await requestGuideReply(session, "How many open cases?", { mode: "staff_data", lang: "es" });
    expect(result.answer).toBe(payload.answer);
  });

  it("an ordinary question's reply is never translated, even with the same words", async () => {
    reply(canonical());
    const result = await requestGuideReply(session, "How many open cases?", { lang: "es" });
    expect(result.answer).toBe(SERVER_SENTENCE);
  });
});
