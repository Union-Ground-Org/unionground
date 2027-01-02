// @vitest-environment node
// FEAT-UNIONGROUND-COMPASS-RUNS-OUR-OWN-MODEL-20261208 (#13203) and #13251.
// The subprocessor register is public as soon as it merges; the other legal
// pages wait for a legal release. When the Fireworks fallback was retired on
// December 8, 2026 (#13240) the register said so at once, and pending text
// written later still told people their question might go there. Every pending
// text, and the whole text the next release publishes, must agree with the
// register about who receives nothing.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PENDING = "content/legal/pending";
const register = JSON.parse(readFileSync("src/data/subprocessors.json", "utf8"));

// A provider that receives nothing says so at the start of its scope.
const retired = register.providers.filter(({ en }) => /^None\b/u.test(en.scope));
// Case matters: "fireworks" is also a look for a redeemed reward.
const names = (provider) => new RegExp(`\\b(?:${provider.name.replace(/ AI$/u, "")}|${provider.name.replace(/ AI$/u, "").toUpperCase()})\\b`, "u");
// The same promise without the name. The texts may speak of an outside AI
// service only to say that none writes an answer.
const OUTSIDE_AI = /(\S+(?:\s+\S+){0,2}\s+)?(?:outside AI (?:service|provider)|servicio de IA externo|proveedor de IA externo)/giu;
const DENIED = /\b(?:no|never an|ning[uú]n|nunca un)\s+$/iu;
const describesBackup = (text) => [...text.matchAll(OUTSIDE_AI)].some(([, before]) => !DENIED.test(before ?? ""));

function problems(label, text, note = false) {
  const found = retired.filter((provider) => names(provider).test(text)).map((provider) => `${label} names ${provider.name}, which the register lists as retired`);
  // A changelog note may say that a backup was retired.
  if (!note && describesBackup(text)) found.push(`${label} describes an outside backup AI service`);
  return found;
}

// Every wording a declaration would publish: the note, and each edit's new
// text, title and body. The prior text is the live one it replaces.
function pendingProblems(name, declaration) {
  return Object.entries(declaration.instruments ?? {}).flatMap(([instrument, change]) => [
    [`${name} ${instrument} note`, change.note, true],
    ...change.edits.flatMap((edit) => [[`${name} ${edit.identity}`, edit.next], [`${name} ${edit.identity} body`, edit.body]]),
  ].flatMap(([label, pair, note]) => ["en", "es"].flatMap((lang) => problems(`${label} ${lang}`, pair?.[lang] ?? "", note))));
}

describe("legal text and the providers the register lists as retired", () => {
  it("names no retired provider in any pending text", () => {
    const found = readdirSync(PENDING).filter((name) => name.endsWith(".json"))
      .flatMap((name) => pendingProblems(name, JSON.parse(readFileSync(`${PENDING}/${name}`, "utf8"))));
    expect(found).toEqual([]);
  });

  it("reports a pending note, text, title or body that does, and leaves the reward look alone", () => {
    const pair = (en, es = "Nada.") => ({ en, es });
    const declaration = (note, next, body) => ({ instruments: { "ai-disclosure": { note, edits: [{ identity: "legal.x", next, body }] } } });
    expect(pendingProblems("a.json", declaration(pair("Nothing."), pair("Then an outside AI service Union Ground manages."), undefined))).toHaveLength(1);
    expect(pendingProblems("a.json", declaration(pair("Nothing."), pair("Later, an outside AI provider may answer."), undefined))).toHaveLength(1);
    expect(pendingProblems("a.json", declaration(pair("Nothing."), pair("No outside AI service writes it.", "Ningún servicio de IA externo la escribe."), undefined))).toEqual([]);
    expect(pendingProblems("a.json", declaration(pair("You can choose fireworks."), pair("Nothing."), undefined))).toEqual([]);
  });
});
