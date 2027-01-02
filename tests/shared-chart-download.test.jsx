import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ChannelPostBody } from "../src/features/messaging/ChannelControls.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SharedChartProvider } from "../src/lib/sharedChartContext.js";

// #8040: the drawing of a shared chart is downloaded with the first message that is one.
const line = vi.hoisted(() => ({ broken: true }));
vi.mock("../src/features/pulse/ui/LiveSharedChart.jsx", () => ({
  get LiveSharedChart() {
    if (line.broken) throw new TypeError("Failed to fetch dynamically imported module: https://example.invalid/assets/LiveSharedChart.js");
    return ({ id }) => <p>chart {id}</p>;
  },
}));

const ID = "0f6b4c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
// The words are the panel's own; lazy-case-panel.test.jsx holds them in Spanish.
it("keeps a typed reply when the drawing does not download, and loads it at the next try", async () => {
  const lang = "en";
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <LanguageProvider lang={lang}>
      <SharedChartProvider client={{ rpc: vi.fn() }} hat="steward" scope="a">
        <ChannelPostBody t={(key, vars) => translate(lang, key, vars)} body="The post before it" />
        <ChannelPostBody t={(key, vars) => translate(lang, key, vars)} body={`[pulse-chart:${ID}]`} />
        <textarea aria-label="reply" />
      </SharedChartProvider>
    </LanguageProvider>,
  );
  const reply = screen.getByRole("textbox");
  fireEvent.change(reply, { target: { value: "Thursday works" } });
  expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent(translate(lang, "app.shellPartLoadFailed"));
  expect(screen.getByText("The post before it")).toBeVisible();
  line.broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(`chart ${ID}`)).toBeVisible();
  expect(screen.getByRole("textbox")).toBe(reply);
  expect(reply).toHaveValue("Thursday works");
});
