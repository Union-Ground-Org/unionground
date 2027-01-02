// @vitest-environment node
// #14158: a sixth built-in rights
// guide, on retaliation (20261211232000), the target of standards 1.4 A5's
// retaliation link. Its bounds: English and Spanish; plain words that
// being punished for speaking up or acting together is called retaliation; how
// to note what happened and bring a steward in; words to say; no statute names.
// This file reads the migration and the website label; the row itself is
// proved on a disposable database in rights-guide-retaliation-db.test.js.
import { describe, expect, it } from "vitest";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { rightsLessonTopicLabel } from "../src/data/rightsLabels.js";
import { loadLanguage, t } from "../src/lib/i18n.js";

const sql = stripComments(loadMigrationSql("20261211232000_rights_guide_retaliation"));

describe("the retaliation rights guide migration", () => {
  it("adds one row, keyed retaliation / Retaliation, and nothing else", () => {
    expect(sql).toContain("insert into public.member_rights_lessons (");
    expect(sql).toMatch(/'retaliation',\s*'Retaliation',\s*'If you are punished for speaking up'/);
    expect(sql).not.toMatch(/\b(create|alter|drop|grant|revoke)\b/i);
    expect(sql).toContain("raise exception 'a retaliation rights guide already exists'");
  });

  it("points to the organizing committee and promises no representative, in both languages", () => {
    // A worker may have no union yet, so the steps and the script say so.
    expect(sql).toContain("Retaliation is harmful action taken against someone because they did something the law protects.");
    expect(sql).toContain("Tell a committee member or organizer soon. Some deadlines are short.");
    expect(sql).toContain("I believe this is connected to speaking up with my coworkers. Please give me the reason in writing.");
    expect(sql).toContain("La represalia es una acción dañina contra alguien porque hizo algo que la ley protege.");
    expect(sql).toContain("Algunos plazos son cortos.");
    expect(sql).toContain("Creo que esto tiene que ver con haber hablado junto con mis compañeros. Por favor, denme la razón por escrito.");
  });

  it("names no law", () => {
    for (const name of ["NLRA", "National Labor Relations", "150E", "Title VII", "OSHA", "Act", "statute", "chapter"]) {
      expect(sql, `names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });
});

describe("the retaliation guide's topic label", () => {
  it("reads Retaliation in English and Represalia in Spanish on the website", async () => {
    expect(await loadLanguage("es")).toBe(true);
    const lesson = { id: "retaliation", label: "Retaliation" };
    expect(rightsLessonTopicLabel(lesson, (key) => t("en", key))).toBe("Retaliation");
    expect(rightsLessonTopicLabel(lesson, (key) => t("es", key))).toBe("Represalia");
  });
});
