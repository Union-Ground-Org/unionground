// @vitest-environment node
import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { buildEvidencePack, evidencePackProblem } from "../src/features/payProofLog/evidencePack.js";

const entry = {
  id: "entry1", userId: "me", organizationId: "org", entryKind: "pay_offer",
  title: "First shift", notes: "My notes", recordedAt: "2026-12-11T01:00:00Z", timeZone: "America/Chicago",
  payOffer: { shiftDate: "2026-12-08", role: "RN", rateCents: 4850, currency: "USD", agency: "App", facility: "Clinic" },
  files: [{ id: "one", filename: "../report.pdf", sizeBytes: 3 }, { id: "two", filename: "../report.pdf", sizeBytes: 3 }],
  attachedCase: { title: "Excluded issue" }, pooledOffers: [{ member: "Other worker", pay: 9876 }],
};
const later = { ...entry, id: "entry2", entryKind: "hours", hoursWorked: 8, workDate: "2026-12-09", title: "Second shift", files: [], payOffer: null };
const data = {
  maker: "Test Member", organization: "Test Org", timeZone: "America/Chicago",
  generatedAt: "2026-12-12T01:00:00Z", entries: [later, entry],
};
const options = () => ({
  read: vi.fn(async id => Uint8Array.of(1, 2, id === "one" ? 3 : 4).buffer),
  authorize: vi.fn(async () => ({ data })), current: () => true,
});

describe("member evidence pack", () => {
  it.each(["en", "es"])("makes one complete, chronological %s pack and never prints a case or pool", async lang => {
    const api = options();
    const files = unzipSync(await buildEvidencePack(data.entries, lang, api));
    const pdf = lang === "es" ? "cronologia.pdf" : "timeline.pdf";
    expect(Object.keys(files).sort()).toEqual([pdf, "files/001.pdf", "files/002.pdf"].sort());
    expect([...files["files/002.pdf"]]).toEqual([1, 2, 4]);
    expect(api.authorize).toHaveBeenCalledWith({ p_entry_ids: ["entry2", "entry1"], p_file_ids: ["one", "two"] });
    const text = Buffer.from(files[pdf]).toString("latin1");
    expect(text).toMatch(/^%PDF/);
    for (const value of ["First shift", "Second shift", "Test Member", "Test Org", "My notes", "files/001.pdf", lang === "es" ? "Oferta de pago" : "Pay offer"]) {
      expect(text).toContain(value);
    }
    expect(text.indexOf("First shift")).toBeLessThan(text.indexOf("Second shift"));
    expect(text).not.toMatch(/Excluded issue|Other worker|9876|entry1/);
  });

  it("stops before auditing an incomplete file or cancelled selection", async () => {
    const api = options();
    api.read.mockResolvedValueOnce(new ArrayBuffer(1));
    await expect(buildEvidencePack(data.entries, "en", api)).rejects.toMatchObject({ reason: "file" });
    await expect(buildEvidencePack(data.entries, "en", { ...api, current: () => false })).rejects.toMatchObject({ reason: "access" });
    expect(api.authorize).not.toHaveBeenCalled();
    expect(evidencePackProblem([])).toBe("choose");
    expect(evidencePackProblem(Array(101).fill(later))).toBe("size");
    expect(evidencePackProblem([{ files: [{ sizeBytes: 50 * 1024 ** 2 }] }])).toBe("size");
  });

  it("requires the server receipt for exactly this selection and clears plaintext on refusal", async () => {
    const source = Uint8Array.of(1, 2, 3);
    const api = { ...options(), read: async () => source.buffer };
    await expect(buildEvidencePack([entry], "en", api)).rejects.toMatchObject({ reason: "prepare" });
    expect([...source]).toEqual([0, 0, 0]);
    await expect(buildEvidencePack([later], "en", { ...api, authorize: async () => ({ error: { code: "42501" } }) }))
      .rejects.toMatchObject({ reason: "access" });
  });
});
