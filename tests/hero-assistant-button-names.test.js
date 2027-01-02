// #12945 (U10-152, U09-30, U09-40): the page-header assistant button shows
// only a glyph, so pointer users get its name as a tooltip as well as screen
// readers getting it as the accessible name, everywhere it is drawn (the
// shared PlaneHeader already did, Lovable audit APP-ADMIN-01).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd(), "src/");
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.jsx$/.test(entry.name) ? [path] : [];
  });
}

describe("page-header assistant buttons", () => {
  it("name every glyph-only assistant button for pointer users too", () => {
    const tags = sources(root).flatMap((path) => {
      const text = readFileSync(path, "utf8");
      return [...text.matchAll(/<(?:button|Button)\b[^>]*aria-label=\{t\("header\.assistant"\)\}[^>]*>/g)]
        .map((match) => ({ path: path.slice(root.length), tag: match[0] }));
    });
    expect(tags.length).toBeGreaterThanOrEqual(7);
    for (const { path, tag } of tags) expect(tag, path).toContain('title={t("header.assistant")}');
  });
});
