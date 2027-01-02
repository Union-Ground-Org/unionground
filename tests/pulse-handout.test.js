// @vitest-environment node
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { pulseHandout } from "../src/features/pulse/pulseHandout.js";
import { presentation } from "../src/features/pulse/pulsePresentation.js";
import { pulseCopy } from "../src/features/pulse/pulseCopy.js";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { t as translate } from "../src/lib/i18n.js";

it("prints every released value once across pages, retaining filters, source and original authored labels", async () => {
  const api = createPreviewPulseApi();
  const [chart] = await api.list("admin");
  const options = await api.options("admin");
  const rows = Array.from({ length: 74 }, (_, i) => ({
    label: i === 0 ? "議会" : "Meeting " + i + " " + "W".repeat(55), value: i === 0 ? 0 : 12000 + i,
  }));
  const t = (key, vars) => translate("en", key, vars);
  const report = presentation({
    ...chart, title: "Attendance (open)", scope: "organization",
    spec: { ...chart.spec, breakdown: "meeting", measure: "meeting_turnout", unitID: options.units[0].id },
    figures: { ...chart.figures, rows, countedFrom: "Recorded meeting check-ins." },
  }, { copy: pulseCopy(t), lang: "en", t, options, preview: true, now: new Date() });
  const file = pulseHandout(report);
  const pdf = await PDFDocument.load(await file.arrayBuffer());
  expect(pdf.getTitle()).toBe("Attendance (open)");
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  const pages = pdf.getPages().map((page) => Buffer.from(page.node.Contents().getContents()).toString("latin1"));
  for (const page of pages) {
    for (const label of ["PREVIEW", "6 months", "Residential", "Source: Recorded meeting check-ins.", "Count"]) {
      expect(page).toContain(label);
    }
  }
  expect(pages[0]).toContain("/ActualText <FEFF8B704F1A>");
  const counts = [...pages.join("\n").matchAll(/\((\d+)\) Tj/g)].map((match) => Number(match[1]));
  expect(counts).toEqual(rows.map((row) => row.value));
});
