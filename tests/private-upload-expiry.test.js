import { describe, expect, it } from "vitest";
import { uploadExpiryStatus } from "../src/lib/privateUploadExpiry.js";
import { t } from "../src/lib/i18n.js";

const deadline = "2026-12-31T14:30:00.000Z";
const cutoff = Date.parse(deadline);

describe("pending private upload notices", () => {
  it("keeps older uploads without deadlines eligible for their original retry flow", () => {
    expect(uploadExpiryStatus(null, "America/Chicago", "en", cutoff)).toBeNull();
    expect(uploadExpiryStatus(undefined, "America/Chicago", "es", cutoff)).toBeNull();
  });

  it("uses the group's zone in both languages before the deadline", () => {
    const english = uploadExpiryStatus(deadline, "America/Chicago", "en", cutoff - 1);
    const spanish = uploadExpiryStatus(deadline, "America/Chicago", "es", cutoff - 1);
    expect(english.expired).toBe(false);
    expect(spanish.expired).toBe(false);
    expect(t("en", "privateUpload.expires", { time: english.deadline })).toMatch(/^This upload expires on .*8:30 AM CST\.$/);
    expect(t("es", "privateUpload.expires", { time: spanish.deadline })).toMatch(/^Esta carga caduca el .*8:30.*CST\.$/);
  });

  it("shows how to recover when the deadline arrives", () => {
    expect(uploadExpiryStatus(deadline, "America/Chicago", "en", cutoff)).toEqual({ expired: true, deadline: null });
    expect(t("en", "privateUpload.expired")).toBe("This upload expired; upload the file again.");
    expect(t("es", "privateUpload.expired")).toBe("Esta carga caducó; vuelve a subir el archivo.");
  });
});
