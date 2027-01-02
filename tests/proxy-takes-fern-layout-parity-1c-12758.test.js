import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 1c: layout rules that were still keyed on the Fern theme name now
// key on the layout both looks share. Fern keeps them (it has the layout too);
// nothing in them is Fern's palette or type.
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

describe("area 1c: the alternate shell's phone tab bar and account hero in both looks", () => {
  const shell = css("src/fern-theme.css");

  it("floats the alternate shell's phone tab bar on the layout, with the same shape as before", () => {
    const bar = rule(shell, ".fern-phone-tabs, .sg-app.ugalt.ug-has-tabbar[data-fern-layout] .ug-tabbar");
    expect(bar).toMatch(/position: fixed;/);
    expect(bar).toMatch(/border-radius: var\(--sg-radius-pill\);/);
    expect(rule(shell, ".fern-phone-tabs > :is(a, button), .sg-app.ugalt[data-fern-layout] .ug-tab-item")).toMatch(/min-height: 48px;/);
    expect(rule(shell, '.fern-phone-tabs > :is(a, button)[aria-current="page"], .sg-app.ugalt[data-fern-layout] .ug-tab-item:is([aria-current="page"], [aria-expanded="true"])'))
      .toMatch(/background: var\(--sg-light-brand\);/);
    expect(shell).not.toMatch(/\.ugalt(\.ug-has-tabbar)?\[data-workspace-theme="fern"\] \.ug-tab(bar|-item)/);
    expect(shell).not.toContain('.ug-has-tabbar[data-workspace-theme="fern"]');
  });

  it("lays out the alternate shell's account hero text column on the layout", () => {
    expect(rule(shell, ".sg-app.ugalt[data-fern-layout] .ug-alt-help-me .ug-alt-help-grow")).toMatch(/flex: 1 1 160px;/);
  });

  it("gives Proxy the fill its current tab reads, so the selected tab is never transparent", () => {
    expect(rule(shell, '.sg-app[data-workspace-theme="union-ground"]')).toMatch(/--fern-primary: var\(--sg-light-brand\);/);
  });
});
