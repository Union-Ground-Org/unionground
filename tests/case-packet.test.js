import { TextDecoder } from "node:util";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { buildCasePacket, CASE_PACKET_LIMIT_MIB, CasePacketSizeError } from "../src/lib/casePacket.js";

const caseId = "87d1cd28-1368-4b69-95a2-f9aad90ddff0";
const now = new Date("2026-08-02T02:10:00Z");
const row = {
  id: caseId,
  reference: "GR-381",
  title: "Schedule grievance",
  type: "Scheduling",
  status: "resolved",
  step: "Step 2",
  articles: "Article 9",
  deadlineValue: "2026-08-20",
  stewardName: "José Muñoz",
  coordinatorName: "Ana Ortiz",
  privateStewardNotes: "Staff only",
  updates: [],
  files: [],
};
const readFile = async () => new Uint8Array([6, 2, 8]);
const pdfName = "case-packet-summary.pdf";
const pdfText = (zip) => new TextDecoder("windows-1252").decode(zip[pdfName]);
const summaryJson = (zip) => JSON.parse(strFromU8(zip["case-summary.json"]));

async function packet(item, details, options) {
  return unzipSync(await buildCasePacket(item, readFile, details, { now, ...options }));
}

describe("member case packet", () => {
  it("adds a valid cover and index, and keeps the JSON projection and attachment bytes", async () => {
    const createdAt = "2026-08-01T02:30:00Z";
    const file = { id: "internal-file", filename: "shift.pdf", mimeType: "application/pdf", sizeBytes: 3, createdAt };
    const details = {
      description: "Shift changed without notice.",
      incidentDate: "2026-07-21",
      remedySought: "Restore the shift.",
      filingStatus: "filed",
      filingDate: "2026-07-25",
      privateNote: "Staff-only draft",
    };
    const outcome = { id: "internal-outcome", outcome: "settled", summary: "Schedule restored." };
    const updates = [{ id: "internal-update", user_id: "internal-author", body: "Notified HR.", occurred_on: null, created_at: createdAt }];
    const zip = await packet({ ...row, timeZone: "America/New_York", files: [file], updates, outcome }, details, { timeZone: "America/Los_Angeles" });

    expect(Object.keys(zip).sort()).toEqual([pdfName, "case-summary.json", "documents/01-shift.pdf"]);
    expect([...zip["documents/01-shift.pdf"]]).toEqual([6, 2, 8]);
    expect(summaryJson(zip)).toEqual({
      reference: "GR-381", title: row.title, type: row.type, articles: row.articles, status: row.status,
      step: row.step, deadline: row.deadlineValue, assignees: { steward: row.stewardName, coordinator: row.coordinatorName },
      details: { description: details.description, incidentDate: details.incidentDate, remedySought: details.remedySought, filingStatus: details.filingStatus },
      notes: [{ body: "Notified HR.", occurredOn: null, createdAt }],
      documents: [{ filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, createdAt }],
      exportedAt: now.toISOString(),
    });

    const pdf = pdfText(zip);
    expect(pdf).toMatch(/^%PDF-/);
    expect(pdf).toMatch(/%%EOF\s*$/);
    expect((await PDFDocument.load(zip[pdfName])).getPageCount()).toBe(2);
    for (const line of [
      "Union Ground", "Issue Packet", "Confidential — worker copy", "Issue reference: GR-381", "Title: Schedule grievance",
      "Status: Resolved", "Issue type: Scheduling", "Filing date: Jul 25, 2026 \\(America/Los_Angeles\\)",
      "Date it happened: Jul 21, 2026 \\(America/Los_Angeles\\)", "Committee: José Muñoz", "Campaign lead: Ana Ortiz",
      "Deadline: Aug 20, 2026 \\(America/New_York\\)",
      "Exported: Aug 1, 2026, 7:10 PM PDT", "Shift changed without notice.", "Contract articles cited: Article 9",
      "Restore the shift.", "Settled", "Schedule restored.", "Evidence index", "documents/01-shift.pdf",
      "Original filename: shift.pdf", "Uploaded: Jul 31, 2026, 7:30 PM PDT", "File size: 3 bytes",
      "Chronological timeline", "Added: Jul 31, 2026, 7:30 PM PDT", "Notified HR.",
    ]) expect(pdf).toContain(line);
    expect(pdf).not.toMatch(/internal-|Staff.only|87d1cd28/);
  });

  // Steps are left out of this edition: the printed copy never shows one, even
  // for an issue that stores one, and the JSON keeps its shape.
  it.each(["en", "es"])("prints whose copy it is and no step or step history (%s)", async (lang) => {
    const transitions = [
      { id: "internal-a", from_step: "intake", to_step: "step_1", outcome: "Management denied it.", created_at: "2026-07-10T15:00:00Z" },
      { id: "internal-b", from_step: "step_1", to_step: "Arbitration", outcome: "board_move", created_at: "2026-07-20T15:00:00Z" },
    ];
    const zip = await packet({ ...row, step: "informal-review", transitions }, null, { madeBy: "Darnell Foster", lang });
    const pdf = pdfText(zip);
    expect(pdf).toContain(lang === "es" ? "Hecho por: Darnell Foster" : "Made by: Darnell Foster");
    expect(pdf).not.toMatch(/Step|Paso|pasos|Moved|Pasó|informal-review|step_1|board_move|Arbitration|Management denied/);
    expect(summaryJson(zip).step).toBe("informal-review");
  });

  it("names contract articles only for an issue that already stores them", async () => {
    expect(pdfText(await packet({ ...row, articles: "Article 9" }))).toContain("Contract articles cited: Article 9");
    for (const articles of ["", null, undefined]) expect(pdfText(await packet({ ...row, articles }))).not.toContain("Contract articles");
  });

  it.each([["en", "Date unavailable"], ["es", "Fecha no disponible"]])("rejects impossible civil days and ISO timestamps in %s", async (lang, unavailable) => {
    const invalidDay = "2026-02-31";
    const invalidMoment = `${invalidDay}T18:00:00Z`;
    const zip = await packet({ ...row, deadlineValue: invalidDay, timeZone: "America/Denver",
      updates: [{ occurred_on: invalidDay, created_at: invalidMoment, body: "Note text" }],
      files: [{ filename: "document.pdf", createdAt: invalidMoment }],
    }, { filingDate: invalidMoment, incidentDate: invalidDay }, { lang });
    const pdf = pdfText(zip);
    expect(pdf.split(unavailable)).toHaveLength(6);
    expect(pdf).not.toMatch(/Mar 3, 2026|3 mar 2026/);
    expect(summaryJson(zip).deadline).toBe(invalidDay);
  });

  it("keeps the full archive path copyable across visual line breaks", async () => {
    const filename = `${"W".repeat(150)}.pdf`;
    const zip = await packet({ ...row, files: [{ filename }] });
    const path = `documents/01-${"W".repeat(140)}.pdf`;
    expect([...zip[path]]).toEqual([6, 2, 8]);
    const pdf = pdfText(zip);
    const encoded = [...path].map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("").toUpperCase();
    const span = pdf.split(`/ActualText <FEFF${encoded}> >> BDC\n`)[1]?.split("\nEMC")[0];
    expect([...span.matchAll(/\(([^)]*)\) Tj/g)].map((match) => match[1]).join("")).toBe(path);
    expect(summaryJson(zip).documents[0].filename).toBe(filename);
  });

  it("uses one numbered ASCII path per attachment and indexes each exact path", async () => {
    const names = ["../../etc/passwd", "..\\..\\résumé.txt", "same.pdf", "same.pdf",
      "case-summary.json", "case-packet-summary.pdf", "", "nul\0byte:*.txt", "file.pdf. "];
    const files = names.map((filename, index) => ({ filename, id: String(index) }));
    const load = vi.fn(async (file) => new Uint8Array([Number(file.id)]));
    const zip = unzipSync(await buildCasePacket({ ...row, files }, load));
    const entries = Object.keys(zip).filter((path) => path.startsWith("documents/"));

    expect(entries).toEqual([
      "documents/01-etc-passwd", "documents/02-resume.txt", "documents/03-same.pdf", "documents/04-same.pdf",
      "documents/05-case-summary.json", "documents/06-case-packet-summary.pdf", "documents/07-document",
      "documents/08-nul-byte-.txt", "documents/09-file.pdf",
    ]);
    const pdf = pdfText(zip);
    for (const [index, path] of entries.entries()) {
      expect(pdf).toContain(path);
      expect([...zip[path]]).toEqual([index]);
      expect(load).toHaveBeenNthCalledWith(index + 1, files[index]);
    }
    expect(pdf).toContain("Original filename: ..\\\\..\\\\résumé.txt");
    expect(pdf).toContain("Original filename: Unnamed document");
    expect(summaryJson(zip).documents.map(({ filename }) => filename)).toEqual(names);
  });

  it.each([
    ["en", "America/Los_Angeles", "Issue Packet", "Reference pending", "No documents attached.", "7:10 PM PDT"],
    ["es", "America/Chicago", "Expediente del asunto", "Referencia pendiente", "No hay documentos adjuntos.", "9:10 p. m. CDT"],
  ])("uses %s, labels the group clock, and preserves multilingual text", async (lang, timeZone, title, pending, empty, clock) => {
    const body = "¿Cuándo? ¡José! á é í ó ú ñ ü “sí” — 🙂 東京";
    const zip = await packet({
      ...row, reference: undefined, updates: [{ body, created_at: "2026-08-02T02:10:00Z" }],
    }, null, { lang, timeZone });
    const pdf = pdfText(zip);

    for (const line of [title, pending, empty, clock, "¿Cuándo? ¡José! á é í ó ú ñ ü “sí” —", "[U+1F642]", "[U+6771]"]) {
      expect(pdf).toContain(line);
    }
    if (lang === "es") {
      expect(pdf).toContain("Tipo de asunto: Horarios");
      expect(pdf).not.toContain("Paso");
    }
    expect(pdf).not.toContain(caseId);
    // A PDF reader can extract the original characters even when its Base 14
    // font prints the codepoint. The JSON retains the original note too.
    expect(pdf).toMatch(/\/ActualText <FEFF[0-9A-F]*D83DDE42/);
    expect(pdf).toMatch(/\/ActualText <FEFF[0-9A-F]*67714EAC/);
    expect(summaryJson(zip).notes[0].body).toBe(body);
  });

  it("keeps the three-argument call and uses UTC when there is no group clock", async () => {
    const zip = unzipSync(await buildCasePacket({ ...row, reference: caseId, timeZone: "America/New_York" }, readFile, { remedySought: "Restore the shift." }));
    const pdf = pdfText(zip);
    expect(summaryJson(zip).details.remedySought).toBe("Restore the shift.");
    expect(pdf).toMatch(/Exported: [^\n]* UTC\)/);
    expect(pdf).toContain("Reference pending");
    expect(pdf).not.toContain(caseId);
    expect(pdf).toContain("No updates yet.");
    expect(pdfText(await packet(row, null, { lang: "es", timeZone: "Invalid/Zone" }))).toContain("Aún no hay actualizaciones.");
  });

  it("sorts by occurred day, uses the group calendar for undated notes, and preserves tied order", async () => {
    const updates = [
      { body: "Tied first", created_at: "2026-08-01T19:00:00-07:00" },
      { body: "Undated entry", created_at: "2026-08-01T02:30:00Z" },
      { body: "Earlier meeting", occurred_on: "2026-07-30", created_at: "2026-08-03T02:00:00Z" },
      { body: "Tied second", created_at: "2026-08-02T02:00:00Z" },
      { body: "Dated entry", occurred_on: "2026-08-01", created_at: "2026-08-01T00:00:00Z" },
      { body: " ", created_at: null },
    ];
    const zip = await packet({ ...row, status: "active", outcome: { outcome: "settled", summary: "Old outcome" }, updates },
      null, { timeZone: "America/Los_Angeles" });
    const pdf = pdfText(zip);
    const order = ["Earlier meeting", "Undated entry", "Dated entry", "Tied first", "Tied second", "No note text."];
    const positions = order.map((content) => pdf.indexOf(content));

    expect(positions.every((index) => index >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(pdf).toContain("Note date: Jul 30, 2026 \\(America/Los_Angeles\\)");
    expect(pdfText(await packet({ ...row, updates }, null, { lang: "es" }))).toContain("Fecha de la nota:");
    expect(pdf).not.toContain("Old outcome");
    expect(summaryJson(zip).notes.map(({ body }) => body)).toEqual([
      "Dated entry", "Undated entry", "Tied first", "Tied second", "Earlier meeting", " ",
    ]);
  });

  it("reserves the PDF, JSON, and ZIP headers before requesting any attachment", async () => {
    const limit = CASE_PACKET_LIMIT_MIB * 1024 ** 2;
    const download = vi.fn(readFile);
    const files = [{ filename: "evidence.pdf", sizeBytes: limit - 5_000 }];
    const updates = [{ body: "A note. ".repeat(300), created_at: now.toISOString() }];
    await expect(buildCasePacket({ ...row, files, updates }, download)).rejects.toBeInstanceOf(CasePacketSizeError);
    expect(download).not.toHaveBeenCalled();
  });

  it("wraps an unbroken note over multiple pages without losing any text", async () => {
    const longText = "W".repeat(4200);
    const body = `Start of note\n${longText}\nEnd of note`;
    const zip = await packet({ ...row, updates: [{ body, created_at: now.toISOString() }] });
    const pdf = pdfText(zip);

    expect((await PDFDocument.load(zip[pdfName])).getPageCount()).toBeGreaterThan(2);
    expect(pdf).toContain("Start of note");
    expect([...pdf.matchAll(/\((W+)\) Tj/g)].map((match) => match[1]).join("")).toBe(longText);
    expect(pdf).toContain("End of note");
  });
});
