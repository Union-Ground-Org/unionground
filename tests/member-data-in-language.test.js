// @vitest-environment node
//
// BUG-UG-SPANISH-DEMO-SHOWS-ENGLISH-LOADED-CONTENT-20261202 (#11607):
// loadMemberApp builds content in the saved profile language. A demo visitor
// who picks Español keeps the demo persona's English profile, so the views
// read member data through memberDataInLanguage, which picks the language on
// screen for the form templates (and the rights lessons, pinned in
// tests/rights-lessons-locale.test.js).
import { describe, expect, it } from "vitest";
import { templateFromDbRow } from "../src/lib/formTemplates.js";
import { memberDataInLanguage } from "../src/lib/memberApi.js";

const ROW = {
  key: "grievance",
  version: 3,
  label_en: "Grievance",
  label_es: "Queja",
  blurb_en: "Report a contract violation and the remedy you want.",
  blurb_es: "Reporta una violación del contrato y el remedio que buscas.",
  points: 10,
  field_schema: { steps: [{ title: { en: "What happened", es: "Qué pasó" }, fields: [] }] },
};

// The shape loadMemberApp returns for a profile saved in English: each
// template in English, carrying both languages.
function snapshotSavedInEnglish() {
  const bilingual = () => {
    const en = templateFromDbRow(ROW, "en");
    const es = templateFromDbRow(ROW, "es");
    return { ...en, languageSource: { en, es } };
  };
  return { planItems: [], formTemplates: [bilingual()], formTemplateVersions: [bilingual()] };
}

describe("member data in the language on screen (#11607)", () => {
  it("shows form templates in Spanish when the saved profile is English", () => {
    const data = snapshotSavedInEnglish();
    const spanish = memberDataInLanguage(data, "es");
    expect(spanish.formTemplates[0]).toMatchObject({ titleKey: "Queja", blurbKey: "Reporta una violación del contrato y el remedio que buscas." });
    expect(spanish.formTemplateVersions[0].steps[0].titleKey).toBe("Qué pasó");
    expect(memberDataInLanguage(spanish, "en").formTemplates[0].blurbKey).toBe("Report a contract violation and the remedy you want.");
  });

  it("leaves data without both languages unchanged", () => {
    const data = { planItems: [], formTemplates: [], formTemplateVersions: [] };
    expect(memberDataInLanguage(data, "es")).toBe(data);
    expect(memberDataInLanguage(null, "es")).toBe(null);
  });

  // Slice 2: labels, dates and deadlines the loader built in both languages.
  it("switches inbox labels, deadlines, event and workload wording to the language on screen", () => {
    const fields = (en, es) => ({ ...en, languageFields: { en, es } });
    const data = {
      planItems: [],
      conversations: [{ id: "c1", ...fields({ sender: "Chapter steward", preview: "Start a conversation", dateLabel: "Dec 1" }, { sender: "Delegado del capítulo", preview: "Inicia una conversación", dateLabel: "1 dic" }) }],
      broadcasts: [{ id: "b1", ...fields({ sender: "Union officers" }, { sender: "Directiva sindical" }) }],
      cases: [{ id: "k1", ...fields({ deadline: "Due Dec 9" }, { deadline: "Vence el 9 dic" }) }],
      events: [{ id: "e1", ...fields({ dateLabel: "Thu, Dec 3" }, { dateLabel: "jue, 3 dic" }) }],
      workload: { historyLimit: 10, entries: [{ id: "w1", ...fields({ meta: "Full time", dateLabel: "Dec 2" }, { meta: "Tiempo completo", dateLabel: "2 dic" }) }] },
    };
    const spanish = memberDataInLanguage(data, "es");
    expect(spanish.conversations[0]).toMatchObject({ sender: "Delegado del capítulo", preview: "Inicia una conversación", dateLabel: "1 dic" });
    expect(spanish.broadcasts[0].sender).toBe("Directiva sindical");
    expect(spanish.cases[0].deadline).toBe("Vence el 9 dic");
    expect(spanish.events[0].dateLabel).toBe("jue, 3 dic");
    expect(spanish.workload).toMatchObject({ historyLimit: 10, entries: [{ meta: "Tiempo completo", dateLabel: "2 dic" }] });
    expect(memberDataInLanguage(spanish, "en").conversations[0].sender).toBe("Chapter steward");
  });

  it("keeps a field the app updated in place, such as a sent message's preview", () => {
    const languageFields = { en: { preview: "Start a conversation", dateLabel: "Dec 1" }, es: { preview: "Inicia una conversación", dateLabel: "1 dic" } };
    const data = { planItems: [], conversations: [{ id: "c1", ...languageFields.en, preview: "See you at the meeting", languageFields }] };
    const spanish = memberDataInLanguage(data, "es");
    expect(spanish.conversations[0].preview).toBe("See you at the meeting");
    expect(spanish.conversations[0].dateLabel).toBe("1 dic");
  });
});
