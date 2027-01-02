// @vitest-environment node
// The AI disclosure's one-paragraph summary, meant for everyone, said Compass
// "uses a separately governed AI provider path only when chapter knowledge and
// every security control required for the request are available" (#12858,
// audit ios-coordinator-322). The page now says it in three plain sentences: what
// Compass answers from, where a question goes and what is never sent, and that
// training is off unless both people turn it on. It replaces the earlier
// pending rewording of the same sentence. The change is a pending legal
// declaration until the next legal release folds it into the published
// catalogues; the test reads whichever text is in force next.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const KEY = "legal.aiDisclosure.intro";
const catalogue = (path) => JSON.parse(`"${readFileSync(new URL(path, import.meta.url), "utf8").match(/"legal\.aiDisclosure\.intro":\s*"((?:[^"\\]|\\.)*)"/)[1]}"`);
const published = { en: catalogue("../src/lib/i18n.js"), es: catalogue("../src/lib/i18n/es.js") };
function pendingSummaries() {
  const dir = new URL("../content/legal/pending/", import.meta.url);
  return readdirSync(dir).filter((file) => file.endsWith(".json")).flatMap((name) => {
    const edit = JSON.parse(readFileSync(new URL(name, dir), "utf8")).instruments?.["ai-disclosure"]?.edits?.find((entry) => entry.identity === KEY);
    return edit ? [{ name, edit }] : [];
  });
}
const pending = pendingSummaries();
const summary = pending[0]?.edit.next ?? published;
function pageBody(name) {
  const key = `legal.aiDisclosure.${name}.body`;
  const dir = new URL("../content/legal/pending/", import.meta.url);
  for (const file of readdirSync(dir).filter((entry) => entry.endsWith(".json"))) {
    const edit = JSON.parse(readFileSync(new URL(file, dir), "utf8")).instruments?.["ai-disclosure"]?.edits?.find((entry) => entry.identity === key);
    if (edit) return edit.next.en;
  }
  const page = readFileSync(new URL("../src/lib/i18n.js", import.meta.url), "utf8");
  return JSON.parse(`"${page.match(new RegExp(`"${key.replaceAll(".", "\\.")}":\\s*"((?:[^"\\\\]|\\\\.)*)"`))[1]}"`);
}
const sentences = (text) => text.split(/(?<=\.)\s+/).filter(Boolean);

describe("the AI disclosure summary", () => {
  it("has one pending rewording at most, so the release never meets two different texts for it", () => {
    expect(pending.length).toBeLessThanOrEqual(1);
  });

  it("uses plain words in English and Spanish", () => {
    expect(summary.en).not.toMatch(/provider path|chapter knowledge|required for the request/i);
    expect(summary.es).not.toMatch(/ruta de proveedor|conocimiento de la campaña|requeridos para la solicitud/i);
  });

  // #13829: civic letter drafts also use AI (api/civic-draft.js),
  // so the summary may never say or imply that Compass is the only place.
  it("never says Compass is the only way Union Ground uses AI", () => {
    expect(summary.en).not.toMatch(/uses AI through Compass|AI only through Compass|only through Compass/i);
    expect(summary.es).not.toMatch(/usa la IA a través de Compass|solo a través de Compass/i);
  });

  // Each statement is already made further down the same page (chapter, route,
  // sent and training sections), so the summary promises nothing the page does not.
  it("says, in three sentences in each language, what The Guide answers from, who writes the answer and what is never sent, and the training rule", () => {
    if (!pending.length) return;
    expect(pending[0].name).toBe("LEDGER-1493.json");
    expect(sentences(summary.en)).toHaveLength(3);
    expect(sentences(summary.es)).toHaveLength(3);
    expect(summary.en).toMatch(/published knowledge base and library, shared information about rights, and records you are allowed to read/);
    expect(summary.es).toMatch(/base de conocimiento y la biblioteca publicadas de tu campaña, la información compartida sobre derechos y los registros que puedes leer/);
    expect(summary.en).toMatch(/Union Ground's own AI servers write the answer, never an outside AI service, and unneeded details are removed from your question first/);
    expect(summary.es).toMatch(/Los servidores de IA propios de Union Ground escriben la respuesta, nunca un servicio de IA externo, y antes se quitan de tu pregunta los detalles innecesarios/);
    expect(summary.en).toMatch(/your password and sign-in token are never sent/);
    expect(summary.es).toMatch(/tu contraseña y tu token de inicio de sesión nunca se envían/);
    expect(summary.en).toMatch(/off unless both you and your organization's administrator turn it on/);
    expect(summary.es).toMatch(/desactivado a menos que tú y el administrador de tu organización lo activen/);
  });
});
