// Ledger 1311: the Integrations "In use" and "Not in use" counters were flat mint
// slabs. They are counts, so they take the staff desks' shared figure tile (.ug-desk-tile): a white card with a
// hairline edge, a quiet label and a large number. Operations health keeps its status-toned tiles.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/views/fern-operations-tools.css"), "utf8");
const desk = readFileSync(resolve(process.cwd(), "src/components/staffDesk/staffDeskFigures.css"), "utf8");
const integrations = '.sg-app[data-fern-layout] .fern-operations-tool[data-mi1-surface="integrations"] .fern-operations-figures';

describe("the Integrations counters take the shared figure tile", () => {
  it("draws each counter as the desk tile does", () => {
    expect(desk).toMatch(/\.ug-desk-tile \{[^}]*padding: 14px 16px;[^}]*border: 1px solid var\(--border\); border-radius: 14px; background: var\(--card\); color: var\(--card-foreground\);/u);
    const tile = css.slice(css.indexOf(`${integrations} > div {`));
    expect(tile).toMatch(/^[^}]*padding: 14px 16px;\s*border: 1px solid var\(--border\);\s*border-radius: 14px;\s*background: var\(--card\);\s*color: var\(--card-foreground\);/u);
  });

  it("comes after the shared mint rule, so it wins for Integrations only", () => {
    const mint = css.indexOf("background: var(--sg-light-brand-tint);");
    expect(mint).toBeGreaterThan(-1);
    expect(css.indexOf(`${integrations} > div {`)).toBeGreaterThan(mint);
    expect(css).toMatch(/\.fern-operations-tool\[data-mi1-surface="operations-health"\] \.fern-operations-figures > \[data-tone="danger"\]/u);
  });

  it("gives the label and number the desk tile's sizes", () => {
    expect(css).toContain(`${integrations} dt {\n  color: var(--muted-foreground);\n  font-size: 0.875rem;\n  font-weight: 600;\n}`);
    expect(css).toContain(`${integrations} dd {\n  font-size: 1.75rem;\n  font-weight: 750;\n}`);
  });
});
