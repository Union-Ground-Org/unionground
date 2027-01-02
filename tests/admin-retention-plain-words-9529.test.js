// UX-UNIONGROUND-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529):
// Admin -> Operational data retention speaks in plain words ("data
// retention", "kind of data", "the Administrator role for the whole
// organization") instead of developer words ("retention engine", "data
// class", "admin grant", "organization-scoped", "the server refused"), and
// it still says plainly what deletes, who may act and what a run covers.
import { describe, expect, it } from "vitest";
import { adminStrings as english } from "../src/lib/i18n/locales/en/admin.js";
import { adminStrings as spanish } from "../src/lib/i18n/locales/es/admin.js";
import { pageExplainerStrings as englishPurpose } from "../src/lib/i18n/locales/en/pageExplainer.js";
import { pageExplainerStrings as spanishPurpose } from "../src/lib/i18n/locales/es/pageExplainer.js";
import { pageExplainerToolsCatalogue } from "../src/lib/i18n/pageExplainerTools.js";
import { staffDeskT } from "../src/lib/i18n/staffDeskFigures.js";

// The tool names and what each is for live in their on-demand table (#13140).
const englishHelp = { ...englishPurpose, ...pageExplainerToolsCatalogue.en };
const spanishHelp = { ...spanishPurpose, ...pageExplainerToolsCatalogue.es };

const retention = (catalogue) => Object.entries(catalogue).filter(([key]) => key.startsWith("admin.retention."));

describe.each([
  ["en", english, /retention engine|data class|admin grant|organization-scoped|server refused|did not report|Execute authorized|row snapshots|identity rows|Soft-deleted/i,
    { execute: /deletion/, safety: /whole organization/, oneKind: /works on one kind of data/, safetyDeletes: /For most kinds a run deletes up to 5,000 eligible items/, messages: /clears text instead of deleting messages: up to 5,000 delivered messages and up to 5,000 scheduled messages/, kept: /A cleared message keeps its record and loses its text/, briefings: /Clearing the text of a delivered message also deletes any saved Guide briefings for its conversation/, neverSent: /scheduled messages that were never sent/, scheduledCopy: /plus the scheduled copy of a cleared message/, related: /deleted with it/, access: /Admin of the whole organization/ }],
  ["es", spanish, /motor de retención|clase de datos|alcance de organización|servidor rechazó|servidor no informó|filas de identidad|Instantáneas de filas|\bEjecute\b|\bPrevisualice\b/i,
    { execute: /eliminación/, safety: /toda esta organización/, oneKind: /trabaja con un tipo de datos/, safetyDeletes: /En la mayoría de los tipos, una ejecución elimina hasta 5\.000 elementos elegibles/, messages: /borra el texto en lugar de eliminar los mensajes: el de hasta 5\.000 mensajes entregados y el de hasta 5\.000 mensajes programados/, kept: /Un mensaje cuyo texto se borró conserva su registro/, briefings: /Al borrar el texto de un mensaje entregado, también se eliminan los resúmenes de la Guía guardados de su conversación/, neverSent: /mensajes programados que nunca se enviaron/, scheduledCopy: /además de la copia programada de un mensaje cuyo texto se borró/, related: /se eliminan con él/, access: /Administrador\/a de toda la organización/ }],
])("Operational data retention wording (%s)", (_lang, catalogue, developer, truths) => {
  it("uses no developer word on the retention screen", () => {
    const lines = retention(catalogue);
    expect(lines.length).toBeGreaterThan(60);
    expect(lines.filter(([, text]) => developer.test(text)).map(([key]) => key)).toEqual([]);
  });

  it("still says what deletes, what a run covers and who may act", () => {
    expect(catalogue["admin.retention.execute"]).toMatch(truths.execute);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.safety);
    // A run works on one kind of data; most kinds delete up to 5,000 items,
    // while direct messages are two batches whose text is cleared and whose
    // records stay, and clearing a message deletes its conversation's saved
    // Compass briefings (#12318 reviews; retention run in
    // 20261113145500_visible_days_eastern_day.sql, message clearing and the
    // briefing trigger in 20261104111500_learning_period_messages_notices_invites_exports.sql).
    expect(catalogue["admin.retention.safety"]).toMatch(truths.oneKind);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.safetyDeletes);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.messages);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.kept);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.briefings);
    // #12333 (review of #12325): only clearing a delivered message removes the
    // briefings; the never-sent batch and the scheduled copy stay named.
    expect(catalogue["admin.retention.safety"]).toMatch(truths.neverSent);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.scheduledCopy);
    expect(catalogue["admin.retention.safety"]).not.toMatch(/oldest|más antiguos/);
    expect(catalogue["admin.retention.safety"]).toMatch(truths.related);
    expect(catalogue["admin.retention.writeRefused.access"]).toMatch(truths.access);
    expect(catalogue["admin.retention.allowExecution"]).toMatch(truths.execute);
  });
});

describe.each([
  ["en", english, englishHelp, /permanently deletes eligible records, or clears direct-message text, depending on the rule/],
  ["es", spanish, spanishHelp, /elimina para siempre los registros elegibles o borra el texto de los mensajes directos, según la regla/],
])("the page explainer names the run button as the screen does (%s)", (_lang, catalogue, help, deletes) => {
  it("uses the button's own name and says the run deletes records or clears message text", () => {
    expect(help["pageExplainer.adminRetentionEngine.execute.name"]).toBe(catalogue["admin.retention.execute"]);
    expect(help["pageExplainer.adminRetentionEngine.execute.what"]).toMatch(deletes);
    // #12333 (review of #12325): the explainer keeps saying it cannot be undone.
    expect(help["pageExplainer.adminRetentionEngine.execute.what"]).toMatch(_lang === "en" ? /Neither can be undone from the app\./ : /Ninguna de las dos cosas se puede deshacer desde la aplicación\./);
  });

  // Record #13252: the Admin figures are period counts now.
  it("names the Admin home role figure as the figure reads", () => {
    expect(help["pageExplainer.admin.deskNumbers.what"].toLowerCase()).toContain(staffDeskT(_lang, "deskFigures.label_roleGrants").toLowerCase());
  });
});
