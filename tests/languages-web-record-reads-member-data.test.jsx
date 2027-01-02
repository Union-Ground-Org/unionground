// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 8 (member data language layer): the member data
// builders in memberApi.js and the Labs pilot worksheet work over the shared
// language list instead of an English and Spanish pair. English and Spanish
// read as before; the stub third language exists only inside this test.
import { rightsLessonFallback } from "../src/data/rightsLabels.js";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMemberApp, memberDataInLanguage, rightsInLanguage, updateMemberSettings } from "../src/lib/memberApi.js";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

const stubThirdLanguage = () => vi.doMock("../src/lib/languages.js", async (importOriginal) => {
  const real = await importOriginal();
  const languages = Object.freeze([...real.SHIPPED_LANGUAGES, "xx"]);
  return { ...real, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code) => real.isShippedLanguage(code, languages) };
});

const lessonText = (title) => ({ title, description: `${title} description`, steps: [`${title} step`], script: `${title} script` });
const rights = {
  title: "Weingarten", lessonRecords: [{ id: "lesson-1", label: "Lesson", ...lessonText("Rights"), languageSource: { en: lessonText("Rights"), es: lessonText("Derechos"), xx: lessonText("Stub rights") } }],
  languageSource: { label: "Weingarten", en: lessonText("Weingarten"), es: lessonText("Weingarten ES"), xx: lessonText("Weingarten XX") },
};

describe("member data builders", () => {
  it("keep English and Spanish as before and give a language outside the list the English", () => {
    expect(rightsInLanguage(rights, "en").title).toBe("Weingarten");
    expect(rightsInLanguage(rights, "es").title).toBe("Weingarten ES");
    expect(rightsInLanguage(rights, "es").lessonRecords[0].title).toBe("Derechos");
    expect(rightsInLanguage(rights, "fr").title).toBe("Weingarten");
    expect(rightsInLanguage(rights, "xx").title).toBe("Weingarten");
  });

  it("read a further shipped language's own text from the list", async () => {
    vi.resetModules();
    stubThirdLanguage();
    const stubbed = await import("../src/lib/memberApi.js");
    expect(stubbed.rightsInLanguage(rights, "xx").title).toBe("Weingarten XX");
    expect(stubbed.rightsInLanguage(rights, "xx").lessonRecords[0].title).toBe("Stub rights");
    const templates = { formTemplates: [{ key: "grievance", titleKey: "Grievance", languageSource: { en: { key: "grievance", titleKey: "Grievance" }, es: { key: "grievance", titleKey: "Asunto" }, xx: { key: "grievance", titleKey: "Stub grievance" } } }] };
    expect(stubbed.memberDataInLanguage(templates, "xx").formTemplates[0].titleKey).toBe("Stub grievance");
    expect(memberDataInLanguage(templates, "xx").formTemplates[0].titleKey).toBe("Grievance");
  });

  it("save only a shipped language on the worker's profile, exactly as given", async () => {
    const saved = [];
    const client = { rpc: vi.fn(async (name, args) => { saved.push(args.p_fields); return { data: { ok: true }, error: null }; }) };
    for (const language of ["en", "es", "fr", "ES", " es", null]) await updateMemberSettings(client, "user-1", { language, dndEnabled: false });
    expect(saved.map((fields) => fields.language ?? null)).toEqual(["en", "es", null, null, null, null]);
  });
});

describe("rights lessons with blank Spanish columns", () => {
  const chainable = (result) => new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (...args) => Promise.resolve(result).then(...args);
      return () => chainable(result);
    },
  });
  const lesson = (id, label, spanish) => ({
    id, label, order_index: id === "weingarten" ? 2 : 5,
    title: `${label} title`, description: `${label} description`, steps: [`${label} step one`, `${label} step two`], script: `${label} script`,
    title_es: spanish, description_es: spanish, steps_es: [spanish, spanish], script_es: spanish,
  });
  const client = (lessons) => ({
    from: (table) => chainable(({
      member_profiles: { data: { id: "user-1", full_name: "Ana Ruiz", initials: "AR", language: "es", chapter_id: "wor" }, error: null },
      chapters: { data: [{ id: "wor", name: "Harborview Care United" }], error: null },
      member_rights_lessons: { data: lessons, error: null },
    })[table] ?? { data: [], error: null }),
    rpc: (name) => Promise.resolve(({
      get_member_rewards_summary: { data: {}, error: null }, get_workload_stats: { data: {}, error: null },
      get_member_organization_configuration: { data: { organizationId: "org-a", regionalFormats: { country: "US" } }, error: null },
    })[name] ?? { data: [], error: null }),
  });
  it("shows a Spanish worker the English lesson where the Spanish columns are blank", async () => {
    const { rights } = await loadMemberApp(client([lesson("weingarten", "Weingarten", "  "), lesson("safety", "Safety", "")]), { id: "user-1", email: "a@example.org" });
    const safety = rights.lessonRecords.find((item) => item.id === "safety");
    expect([safety.title, safety.description, safety.script]).toEqual(["Safety title", "Safety description", "Safety script"]);
    expect(safety.steps).toEqual(["Safety step one", "Safety step two"]);
  });

});
