// @vitest-environment node
// REQ-UG-PAY-PRACTICE-RIGHTS-CARDS-20261214 (#14373): verifies the
// eight "Pay and proof" cards, their English and Spanish content, provenance
// records, counsel-review markers, guardrails, and held switch migration.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex, validate, validateDocument } from "../scripts/lib/provenance.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const doc = JSON.parse(readFileSync(new URL("../data/reference/labor-rights/pay-practice-cards.json", import.meta.url), "utf8"));
const rawText = readFileSync(new URL("../data/reference/labor-rights/pay-practice-cards.json", import.meta.url), "utf8");

const EXPECTED_IDS = [
  "wage-theft",
  "unpaid-overtime",
  "off-the-clock",
  "misclassification",
  "illegal-deductions",
  "schedule-manipulation",
  "algorithmic-pay",
  "talking-about-pay",
];

describe("pay practice rights cards data and provenance", () => {
  it("validates every provenance record and resolves every card source in the same file", () => {
    const result = validateDocument(doc);
    expect(result.errors).toEqual([]);
    expect(doc.schema).toBe("union-ground/pay-practice-rights-cards/v1");
    expect(doc.cards.map((card) => card.id)).toEqual(EXPECTED_IDS);

    const sourceIds = new Set(doc.source_records.map((row) => row.provenance.provenance_id));
    expect(sourceIds.size).toBe(doc.source_records.length);

    for (const card of doc.cards) {
      const { provenance, ...body } = card;
      expect(validate(provenance).ok, card.id).toBe(true);
      expect(provenance.capture.method, card.id).toBe("authored");
      expect(provenance.content_sha256, card.id).toBe(sha256Hex(canonicalJson(body)));
      expect(provenance.review.status, card.id).toBe("unreviewed");
      expect(provenance.review.note, card.id).toMatch(/counsel review after launch/i);
      expect(provenance.derived_from.length, card.id).toBeGreaterThan(0);
      for (const ref of provenance.derived_from) {
        expect(sourceIds.has(ref), `${card.id} -> ${ref}`).toBe(true);
      }
    }
  });

  it("carries complete English and Spanish sections on every card", () => {
    expect(doc.disclaimer.en).toMatch(/not legal advice/i);
    expect(doc.disclaimer.es).toMatch(/no asesoría legal/i);

    for (const card of doc.cards) {
      for (const lang of ["en", "es"]) {
        expect(card.title[lang].trim().length, `${card.id}.${lang}.title`).toBeGreaterThan(3);
        expect(card.what_it_is[lang].trim().length, `${card.id}.${lang}.what_it_is`).toBeGreaterThan(30);
        expect(card.signs[lang], `${card.id}.${lang}.signs`).toHaveLength(3);
        expect(card.record_now[lang].length, `${card.id}.${lang}.record_now`).toBeGreaterThanOrEqual(3);
        expect(card.filing_window.federal[lang].trim().length, `${card.id}.${lang}.federal`).toBeGreaterThan(30);
        expect(card.filing_window.state_and_contract[lang].trim().length, `${card.id}.${lang}.state`).toBeGreaterThan(20);
        expect(card.next_steps.tell_steward[lang].trim().length, `${card.id}.${lang}.tell_steward`).toBeGreaterThan(20);
        expect(card.next_steps.start_case[lang].trim().length, `${card.id}.${lang}.start_case`).toBeGreaterThan(20);
      }
    }
  });

  it("meets copy, privacy, and withdrawn-guidance guardrails", () => {
    // Never name a real union in product copy, and never name a company as acting illegally.
    expect(rawText).not.toMatch(/\b509\b|Clipboard Health/i);
    // Never depend on or cite withdrawn 2022-2024 federal AI guidance.
    expect(rawText).not.toMatch(/FAB 2024-1|GC 23-02|2024-06/i);
    // Never state the unsupported HR/payroll-staff exception on talking-about-pay.
    expect(rawText).not.toMatch(/HR or payroll staff|recursos humanos o nómina/i);
    // Misclassification cites the captured 91 FR 75646 rule and states its Jan 22, 2027 effective date in future tense.
    const misCard = doc.cards.find((card) => card.id === "misclassification");
    const frSource = doc.source_records.find((row) => row.provenance.source.url === "https://www.federalregister.gov/documents/full_text/html/2026/11/23/2026-23777.html");
    expect(frSource).toBeTruthy();
    expect(misCard.provenance.derived_from).toContain(frSource.provenance.provenance_id);
    expect(misCard.filing_window.federal.es).toContain("que entra en vigor el 22 de enero de 2027");
    expect(misCard.filing_window.federal.es).not.toContain("vigente desde el 22 de enero de 2027");
    // Source retrieval dates, as_of dates, and verification notes agree.
    for (const row of doc.source_records) {
      const date = row.provenance.retrieved_at.slice(0, 10);
      expect(row.provenance.as_of, row.provenance.source.url).toBe(date);
      expect(row.provenance.review.note, row.provenance.source.url).toContain(date);
    }
    // Never misstate real app permissions (steward messages are readable by all covering stewards;
    // case readers follow private.chapter_case_readable, casework_staff_can_access, and Compass case context — #14408).
    expect(rawText).not.toMatch(/Only you and your steward see|Solo tú y tu delegado ven|authorized union staff|personal sindical autorizado|exportable|listos para exportar/i);

    const expectedCaseReadersEn = "You, the committee member assigned to your issue and campaign leads who cover you can read an issue, its notes and its documents. Unless campaign leadership turns off committee member access to issues, so can committee members who cover you: Committee members who cover your whole campaign, committee members of your unit or campaign committee, and committee members in other campaigns of your organization whose campaign lets them see issues across the organization. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the organization lets the Union Ground Guide read issue notes, they can also see the issue's three latest notes (the Advisor role only while it is not restricted). If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.";
    const expectedCaseReadersEs = "Tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña que te cubre pueden leer un asunto, sus notas y sus documentos. Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, también pueden hacerlo quienes te cubren como miembros del comité: quienes cubren toda tu campaña, quienes lo son de tu unidad o comité de campaña y quienes lo son en otras campañas de tu organización que les permiten ver los asuntos de toda la organización. Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización y quien sea líder de campaña del asunto pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido). Si la organización permite que la Guía de Union Ground lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto (con el rol de Asesor/a, solo mientras no esté restringido). Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden ese acceso. Cada líder de campaña que te cubre solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.";

    // An overdue case also shows in the chapter overview: the case page's own sentence, word for word.
    const overdue = {
      en: "If your issue is listed as overdue in the campaign overview, your campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or your name.",
      es: "Si tu asunto figura en la lista de plazos vencidos del resumen de la campaña, quienes tienen el rol de Administrador/a o la presidencia de tu campaña pueden ver la referencia, el paso y la fecha límite, pero no el título ni tu nombre.",
    };
    expect(readFileSync("src/lib/i18n/locales/en/casework.js", "utf8").replaceAll("’", "'")).toContain(overdue.en);
    expect(readFileSync("src/lib/i18n/locales/es/casework.js", "utf8")).toContain(overdue.es);

    for (const card of doc.cards) {
      expect(card.next_steps.start_case.en).toContain(`${overdue.en} Your employer cannot see it.`);
      expect(card.next_steps.start_case.es).toContain(`${overdue.es} Tu empleador no puede verlo.`);
      expect(card.next_steps.tell_steward.en).toContain("You and the committee members who cover you can read your committee messages.");
      expect(card.next_steps.tell_steward.es).toContain("Tú y quienes te cubren como miembros del comité pueden leer tus mensajes con el comité.");
      expect(card.next_steps.start_case.en).toContain(expectedCaseReadersEn);
      expect(card.next_steps.start_case.es).toContain(expectedCaseReadersEs);
    }
  });

  it("creates features.rights.pay_practice_cards held with no date in its migration", () => {
    const sql = stripComments(loadMigrationSql("fight_exploitation_rights_and_casework")).replace(/\s+/g, " ");
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const cards = sql.match(/insert into public\.platform_setting_definitions [^;]*'features\.rights\.pay_practice_cards'[^;]*;/i)?.[0];
    expect(cards).toContain("'features.rights.pay_practice_cards', 'boolean'");
    expect(cards).toContain("member_visible, organization_editable, release_at");
    expect(cards).toContain("true, true, 'infinity'");
    expect(cards).not.toMatch(/on conflict/i);
  });
});
