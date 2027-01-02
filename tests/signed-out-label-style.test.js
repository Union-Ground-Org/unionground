// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the signed-out small capital label", () => {
  it("gives Telemetry and Subprocessors the same label as their sibling pages", () => {
    for (const view of ["src/views/TelemetryDisclosureView.jsx", "src/views/SubprocessorRegisterView.jsx"]) {
      const source = readFileSync(view, "utf8");
      expect(source).not.toContain('eyebrow="Union Ground"');
      expect(source).toContain('eyebrow={`Union Ground · ${t("legal.publicInformation")}`}');
    }
  });
});
