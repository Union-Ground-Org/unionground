// @vitest-environment node
// The database stores each notice in this edition's words since this migration,
// and a notice sent before it keeps the older words. The website matches a
// notice by its text, so it must show both the same, in either language.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";

const sql = readFileSync(new URL("../supabase/migrations/20261221067272_stored_notices_in_this_editions_words.sql", import.meta.url), "utf8");
const quoted = "'((?:[^']|'')*)'";
const DATE = { en: "December 24, 2026", es: "24 de diciembre de 2026" };
const plain = (lang) => (text) => text.replaceAll("''", "'").replace(/\{([a-z_]+)\}/gu, (_all, name) => (/count|days|hours/u.test(name) ? "3" : name === "date" ? DATE[lang] : "Ana"));
const rowsOf = (text) => [...text.matchAll(new RegExp(`\\(${quoted}, '(en|es)', ${quoted}, ${quoted}, ${quoted}, ${quoted}\\)`, "gu"))]
  .map(([, key, lang, ...lines]) => ({ key, lang, before: lines.slice(0, 2).map(plain(lang)), now: lines.slice(2).map(plain(lang)) }));
// A later file gives the co-sign notices the form's own name, so these have been stored in three wordings.
const reworded = rowsOf(readFileSync(new URL("../supabase/migrations/20261221067277_left_out_switches_held_and_small_repairs.sql", import.meta.url), "utf8"));
const notices = [
  ...rowsOf(sql).map((row) => ({ ...row, now: reworded.find(({ key, lang }) => key === row.key && lang === row.lang)?.now ?? row.now })),
  ...reworded,
];
const KINDS = ["general", "events", "cases", "appointments", "deadlines", "forms", "messages", "tasks", "votes", "workload"];
// No screen of this edition sends these, so the website has no template that could translate them.
// The seed writes its one ballot notice in English only.
const NO_TEMPLATE = new Set(["seed.ballot", "casework.ulp.staff_warning", "casework.ulp.staff_urgent", "casework.retaliation.staff_flagged"]);

const show = (key, kind, [title, body], lang) => notificationPresentation(
  // The nameless words are stored under the key of the notice itself, and a workload reminder carries its event.
  { kind, copy_key: key.replace(/\.nameless$/u, "") || null, title, body, workload_event: key === "workload.reminder" ? "reminder" : null, source_chapter_id: key.endsWith(".other_chapter") ? "other" : "open" },
  { chapterId: "open", lang, canOpenDestination: true },
);
const otherOf = (lang) => (lang === "en" ? "es" : "en");
// The migration does not name a notice's kind: it is the one the website translates it under.
const kindOf = ({ key, lang, now }) => KINDS.find((kind) => {
  const shown = show(key, kind, now, otherOf(lang));
  return shown.title !== now[0] && shown.body !== now[1];
});

beforeAll(async () => { await loadLanguage("es"); });

describe("notices as the database stores them", () => {
  beforeAll(async () => { await loadLanguage("es"); });

  it("reads both migrations whole", () => { expect([notices.length, reworded.length]).toEqual([237, 10]); });

  it.each(notices)("shows $key ($lang) the same, stored before or after the rewording", (notice) => {
    const kind = kindOf(notice);
    if (!NO_TEMPLATE.has(notice.key)) expect(kind, "no template translates it").toBeDefined();
    for (const lang of ["en", "es"]) {
      expect(show(notice.key, kind ?? "cases", notice.before, lang)).toEqual(show(notice.key, kind ?? "cases", notice.now, lang));
    }
    expect(show(notice.key, kind ?? "cases", notice.before, notice.lang).title).toBe(notice.now[0]);
    const other = notices.find((row) => row.key === notice.key && row.lang !== notice.lang);
    if (kind && other) expect(show(notice.key, kind, notice.before, other.lang).title).toBe(other.now[0]);
  });
});

// The migration leaves these in the words they were first stored in.
const STILL_FIRST_WORDS = [
  ["appointment.reminder.day", "appointments", ["Appointment coming up", "You have an appointment within the next day. Open Appointments for the details."], ["Cita próxima", "Tienes una cita dentro del próximo día. Abre Citas para ver los detalles."]],
  ["appointment.reminder.hour", "appointments", ["Appointment soon", "Your appointment starts within the hour. Open Appointments for the details."], ["Cita en breve", "Tu cita comienza dentro de una hora. Abre Citas para ver los detalles."]],
  ["appointment.reminder.hour.steward", "appointments", ["Member appointment soon", "An appointment on your steward schedule starts within the hour."], ["Cita de miembro en breve", "Una cita de tu agenda de delegado comienza dentro de una hora."]],
  ["task.watched", "tasks", ["A task you watch changed", "A task you watch was updated. Open Chapter Work for the details."], ["Cambió una tarea que sigues", "Se actualizó una tarea que sigues. Abre Trabajo de Capítulo para ver los detalles."]],
  ["steward.request.new", "cases", ["A member needs steward backup", "A member just requested steward support. Open your steward desk to respond."], ["Un miembro necesita apoyo de delegado", "Un miembro acaba de solicitar apoyo de delegado. Abre tu mesa de delegado para responder."]],
  ["steward.request.alert", "cases", ["A member sent an urgent alert", "Open Member support, then Emergency rights, to see it."], ["Un miembro envió una alerta urgente", "Abre Apoyo para miembros y luego Derechos de emergencia para verla."]],
];

describe("notices still stored in their first words", () => {
  it.each(STILL_FIRST_WORDS)("shows %s in this edition's words and in the reader's language", (key, kind, en, es) => {
    for (const lang of ["en", "es"]) {
      const shown = show(key, kind, en, lang);
      expect(show(key, kind, es, lang)).toEqual(shown);
      expect(Object.values(shown).join(" ")).not.toMatch(/\b(?:member(?! schedule| support| backup)|steward|chapter|appointment|cita|delegado|capítulo)\b/iu);
    }
    expect(show(key, kind, en, "es").body).not.toBe(show(key, kind, en, "en").body);
  });

  it("names the one-on-one reminder as the rest of the website does", () => {
    const [key, kind, en] = STILL_FIRST_WORDS[0];
    expect(show(key, kind, en, "es").title).toBe(t("es", "notifications.appointmentDayTitle"));
  });
});

// Six database functions write their sentences themselves. The sentences before
// and after the rewording must read the same, in either language.
const read = (folder) => readFileSync(new URL(`../supabase/${folder}/20261221067270_notice_sentences_in_this_editions_words.sql`, import.meta.url), "utf8").replaceAll("''", "'");
const FUNCTION_NOTICES = [
  ["an approved form", "forms", null, ["Form approved", "Intake — reviewed and approved by your steward. Your Union Ground official filing copy is ready to download. Open Forms to read your steward's note."],
    ["Form approved", "Intake — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download. Open Forms to read your committee member's note."]],
  ["an approved form in Spanish", "forms", null, ["Formulario aprobado", "Intake — revisado y aprobado por tu delegado. Ya puedes descargar tu copia oficial de Union Ground. Abre Formularios para leer la nota de tu delegado."],
    ["Formulario aprobado", "Intake — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground. Abre Formularios para leer la nota de tu miembro del comité."]],
  ["a returned form", "forms", null, ["Form returned", "Intake — returned by your steward for changes. Open Forms to read the note."],
    ["Form returned", "Intake — returned by your committee member for changes. Open Forms to read the note."]],
  ["a returned form in Spanish", "forms", null, ["Formulario devuelto", "Intake — devuelto por tu delegado para cambios. Abre Formularios para leer su nota."],
    ["Formulario devuelto", "Intake — devuelto por tu miembro del comité para cambios. Abre Formularios para leer su nota."]],
  ["a handoff", "general", "member_support.steward_changed", ["Your steward changed", ""], ["Your committee member changed", ""]],
  ["a handoff in Spanish", "general", "member_support.steward_changed", ["Cambió tu delegado", ""], ["Cambió tu miembro del comité", ""]],
  ["a scheduled message that did not go", "messages", null, ["Scheduled message not sent", "Your chapter has no steward assigned yet, so a message you scheduled was not sent. To reach someone now, contact your chapter's officers, such as the chapter President or Admin."],
    ["Scheduled message not sent", "Your campaign has no committee member assigned yet, so a message you scheduled was not sent. To reach someone now, contact your campaign's officers, such as the campaign chair or an Admin."]],
  ["a channel post without a name", "messages", "channel.mention", ["A chapter member mentioned you in a chapter channel", "Open Messages to read it."],
    ["A campaign worker mentioned you in a campaign channel", "Open Messages to read it."]],
];

describe("notices the database functions write", () => {
  it.each(FUNCTION_NOTICES)("shows %s the same, stored before or after the rewording", (_name, kind, key, before, now) => {
    const english = show(key ?? "", kind, now, "en");
    const spanish = show(key ?? "", kind, now, "es");
    expect(spanish.title).not.toBe(english.title);
    expect(`${english.title} ${english.body} ${spanish.title} ${spanish.body}`).not.toMatch(/\b(?:steward|chapter|delegado|capítulo)\b/iu);
    expect(show(key ?? "", kind, before, "en")).toEqual(english);
    expect(show(key ?? "", kind, before, "es")).toEqual(spanish);
  });

  it("uses the sentences of the migration and of the functions before it", () => {
    const after = read("migrations");
    const earlier = read("rollback");
    for (const [name, , key, before, now] of FUNCTION_NOTICES) {
      if (key === "channel.mention") continue;
      for (const [sql, lines] of [[earlier, before], [after, now]]) {
        for (const sentence of lines.flatMap((line) => line.replace("Intake ", "").split(/(?<=\.) /u))) expect(sql, name).toContain(sentence);
      }
    }
    expect(earlier).toContain("'A chapter member'");
    expect(after).toContain("'A campaign worker'");
  });
});
