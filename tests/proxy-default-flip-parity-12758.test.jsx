import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FernOperationsFigures } from "../src/components/FernOperationsFigures.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 15a review: what Proxy, the default, must keep from Fern's layout.
const css = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");

function rule(source, selector) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(text))) {
    if (match[1].trim().replace(/\s+/g, " ") === selector) return match[2];
  }
  return null;
}

afterEach(cleanup);

describe("Proxy keeps the Fern layout's rows and figures", () => {
  it("makes the alternate shell's side-panel rows 48px and wraps long labels on the layout flag (standards 2.4)", () => {
    const shell = css("src/fern-theme.css");
    expect(rule(shell, ".sg-app.ugalt[data-fern-layout] .ug-side-link")).toMatch(/min-height: 48px;/);
    expect(rule(shell, ".sg-app.ugalt[data-fern-layout] .ug-side-link .ug-t")).toMatch(/white-space: normal;/);
    expect(shell).not.toContain('.sg-app.ugalt[data-workspace-theme="fern"] .ug-side-link');
  });

  it("shows the operations summary figures in the theme, and not without one", () => {
    const figures = [{ label: "Jobs held", value: 2, tone: "warn" }, { label: "Jobs failed", value: 0 }];
    for (const theme of ["union-ground"]) {
      render(<WorkspaceThemeContext.Provider value={theme}><FernOperationsFigures name={`ops-${theme}`} figures={figures} /></WorkspaceThemeContext.Provider>);
      expect(screen.getByText("Jobs held")).toBeInTheDocument();
      expect(screen.queryByText("Jobs failed")).toBeNull();
      cleanup();
    }
    const { container } = render(<WorkspaceThemeContext.Provider value={null}><FernOperationsFigures name="ops-none" figures={figures} /></WorkspaceThemeContext.Provider>);
    expect(container.querySelector(".fern-operations-figures")).toBeNull();
  });
});
