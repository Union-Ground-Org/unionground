// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { PRIVATE_FILE_CHECKS_PER_DAY, PRIVATE_FILE_CHECKS_PER_HOUR } from "../src/lib/privateFileAccess.js";
import { evidenceUploadText } from "../src/lib/evidenceUpload.js";

// #16870: the database refuses a file check with one answer, whether the hour's
// or the day's number is used up. So every screen names both numbers.
const folder = new URL("../supabase/migrations/", import.meta.url);
const KEYS = ["uploads.rateLimited", "rpcError.private_file_rate_limited", "knowledge.rateLimited", "forms.filing.rateLimited", "evidenceUpload.error.rateLimited"];

describe("the words for a used-up number of file checks", () => {
  beforeAll(async () => { await loadLanguage("en"); await loadLanguage("es"); });

  it("has the two numbers of the newest database function", () => {
    const sources = readdirSync(folder).sort().map((name) => readFileSync(new URL(name, folder), "utf8"))
      .filter((sql) => /create or replace function public\.authorize_private_upload_inspection\(/i.test(sql));
    const limits = /quota\.hour_count >= (\d+) or quota\.day_count >= (\d+)/.exec(sources.at(-1));
    expect(limits?.slice(1).map(Number)).toEqual([PRIVATE_FILE_CHECKS_PER_HOUR, PRIVATE_FILE_CHECKS_PER_DAY]);
  });

  it.each(["en", "es"].flatMap((lang) => KEYS.map((key) => [lang, key])))("names both numbers in %s: %s", (lang, key) => {
    const sentence = key.startsWith("evidenceUpload.") ? evidenceUploadText(lang, key) : t(lang, key);
    expect(sentence).not.toBe(key);
    expect(sentence.match(/\d+/g).map(Number)).toEqual([PRIVATE_FILE_CHECKS_PER_HOUR, PRIVATE_FILE_CHECKS_PER_DAY]);
    expect(sentence).toMatch(lang === "en" ? /limit for file checks/ : /límite de comprobaciones de archivos/);
    expect(sentence).not.toMatch(/hourly limit/);
  });
});
