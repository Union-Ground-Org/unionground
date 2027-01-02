import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { ANALYTICS_EXPORT_TTL_MS } from "../src/features/analytics/contract.js";
import { buildAnalyticsExport } from "../src/features/analytics/export.js";
import { nominationsCsv } from "../src/features/elections/nominationsApi.js";
import { surveyExportCsv, surveyExportTables, surveyExportXlsx } from "../src/features/engagement/surveyExport.js";
import { intakeCsv } from "../src/features/intakeQueue/intakeApi.js";
import { buildDigitalActionParticipantCsv } from "../src/features/organizationIntelligence/export.js";
import { organizationExportTable, serializeOrganizationExport } from "../src/lib/institutionalRecordsApi.js";

const t = (key) => key;
const transitions = [
  ["en", "2026-03-08T07:30:00.000Z", "Mar 8, 2026, 3:30 AM EDT"],
  ["es", "2026-11-01T06:30:00.000Z", "1 nov 2026, 1:30 a. m. EST"],
];

describe.each(transitions)("export clocks (%s, %s)", (lang, instant, stamp) => {

  it("labels survey summary, CSV and workbook times", () => {
    const payload = { from: "2026-03-08", to: instant, generatedAt: instant, responses: [{ responseId: "r", submittedAt: instant }] };
    const { summary } = surveyExportTables(payload, t, lang);
    expect(summary.slice(1, 3)).toEqual([["engagement.export.from", "2026-03-08"], ["engagement.export.to", stamp]]);
    expect(summary[5][1]).toBe(stamp);
    expect(surveyExportCsv(payload, t, lang)).toContain(stamp);
    const sheets = unzipSync(surveyExportXlsx(payload, t, lang));
    expect(strFromU8(sheets["xl/worksheets/sheet1.xml"])).toContain(stamp);
    expect(strFromU8(sheets["xl/worksheets/sheet2.xml"])).toContain(stamp);
  });

  it("labels nomination, intake and digital action CSV times", () => {
    const nominations = nominationsCsv({ nominations: [{ nominatedAt: instant, secondedAt: instant }] }, [], lang);
    const intake = intakeCsv([{ createdAt: instant, lastSubmittedAt: instant, statusChangedAt: instant }], lang);
    const action = buildDigitalActionParticipantCsv({ rows: [{ joinedAt: instant }] }, lang);
    expect(nominations.split(stamp)).toHaveLength(3);
    expect(intake.split(stamp)).toHaveLength(4);
    expect(action).toContain(stamp);
  });

  it("labels organization export times and leaves civil dates as entered", () => {
    const result = {
      format: "csv", expiresAt: instant,
      rows: [{ domain: "contacts", occurredAt: instant, values: { followUpAt: instant, dueDate: "2026-03-08" } }],
    };
    expect(organizationExportTable(result, { lang })[1]).toEqual(["contacts", stamp, "2026-03-08", stamp]);
    expect(serializeOrganizationExport(result, { lang })).toContain(`"contacts","${stamp}","2026-03-08","${stamp}"`);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(instant));
      expect(JSON.parse(serializeOrganizationExport({ ...result, format: "json" }, { lang }))).toMatchObject({
        generatedAt: instant, generatedAtLabel: stamp, expiresAt: instant, expiresAtLabel: stamp,
        rows: [{ occurredAt: instant, occurredAtLabel: stamp, values: { followUpAt: instant, followUpAtLabel: stamp, dueDate: "2026-03-08" } }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("pairs the analytics JSON expiry with its reading time", () => {
    const viewer = { organizationId: "org", selectedHat: "admin", roles: ["admin"], organizationRoles: ["admin"] };
    const now = new Date(Date.parse(instant) - ANALYTICS_EXPORT_TTL_MS);
    const { payload } = buildAnalyticsExport({ organizationId: "org" }, viewer, { now, format: "json", lang });
    expect(JSON.parse(payload.body)).toMatchObject({ expiresAt: instant, expiresAtLabel: stamp });
  });
});
