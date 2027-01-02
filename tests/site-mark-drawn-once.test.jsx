// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { SiteMark } from "../src/components/SiteHeader.jsx";

afterEach(() => { cleanup(); delete document.documentElement.dataset.siteLook; document.head.replaceChildren(); });

test.each(["paper", "pine"])("the public header shows its mark once (%s)", (look) => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/siteChrome.css", "utf8")
    .split("\n").filter((line) => /site-mark--.*display:/.test(line)).join("\n");
  document.head.append(style);
  document.documentElement.dataset.siteLook = look;
  const { container } = render(<div className="site-head"><SiteMark /></div>);
  const marks = [...container.querySelectorAll(".brand-mark")];
  expect(marks).toHaveLength(2);
  expect(marks.filter((mark) => getComputedStyle(mark).display !== "none")).toHaveLength(1);
});
