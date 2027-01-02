import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { pulseSeries } from "../src/features/pulse/pulseCharts.js";
import { PulseChartStudio } from "../src/features/pulse/ui/PulseSavedCharts.jsx";

it("changes the preview and comparisons without another data request, then restores the default", async () => {
  const api = createPreviewPulseApi();
  const read = vi.spyOn(api, "preview");
  render(<PulseChartStudio api={api} hat="admin" />);
  const card = (await screen.findByText("Campaign sign-ups")).closest("li");
  const edit = () => fireEvent.click(within(card).getByRole("button", { name: "Edit Campaign sign-ups" }));
  const choose = (name) => fireEvent.click(screen.getByRole("radio", { name }));
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save chart" }));
  edit();
  const form = screen.getByRole("form");
  await waitFor(() => expect(form.querySelector("polyline")).toHaveAttribute("stroke", pulseSeries("published_actions")));
  choose("Violet");
  expect(form.querySelector("polyline")).toHaveAttribute("stroke", "var(--sg-theme-chart-4)");
  expect(read).toHaveBeenCalledTimes(1);
  save();
  await waitFor(() => expect(card.querySelector("polyline")).toHaveAttribute("stroke", "var(--sg-theme-chart-4)"));
  fireEvent.click(within(card).getByRole("button", { name: /Compare months/ }));
  const bars = () => Array.from(card.querySelectorAll(".pulse-compare__bar"), (bar) => bar.style.backgroundColor);
  expect(bars().slice(0, 2)).toEqual(["var(--sg-theme-chart-4)", "var(--sg-theme-chart-4)"]);
  fireEvent.change(within(card).getByLabelText("Compare with"), { target: { value: "meeting_turnout" } });
  await waitFor(() => expect(bars().slice(0, 2)).toEqual(["var(--sg-theme-chart-4)", "var(--chart-series-2)"]));
  edit();
  expect(screen.getByRole("radio", { name: "Violet" })).toBeChecked();
  choose("Default");
  save();
  await waitFor(() => expect(card.querySelector("polyline")).toHaveAttribute("stroke", "var(--chart-series-1)"));
});

it("keeps the preview color through an older edit, archive and export, and rejects non-palette values", async () => {
  const api = createPreviewPulseApi();
  const [chart] = await api.list("admin");
  for (const series of [0, 7, 2.5, "2", "red"]) {
    await expect(api.save("admin", { ...chart, series })).rejects.toThrow();
  }
  await api.save("admin", { ...chart, series: 6 });
  await api.save("admin", { ...chart, title: "New title" });
  await api.archive(chart.id);
  await expect(api.readForExport("admin", chart.id)).rejects.toThrow();
  await api.restore(chart.id);
  const fresh = await api.readForExport("admin", chart.id);
  expect(fresh).toMatchObject({ series: 6, title: "New title", figures: chart.figures });
  expect(fresh.spec).toEqual(chart.spec);
});

it("never offers a lossy whole-spec edit for newer live settings", async () => {
  const preview = createPreviewPulseApi();
  const charts = await preview.list("admin");
  const rows = charts.map((chart, i) => ({
    ...chart, spec: { ...chart.spec, ...(i ? { comparison: { measure: "meeting_turnout" } } : { series: 4 }) },
    figures: { ...chart.figures, privacyFloor: 25 },
  }));
  const rpc = vi.fn(async (name) => ({ data: name === "pulse_chart_options" ? await preview.options("admin") : rows }));
  render(<PulseChartStudio api={createPulseApi({ rpc })} hat="admin" />);
  await screen.findByText("My sign-ups");
  expect(screen.getAllByText(/uses newer settings/)).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Build a chart/ }));
  expect(screen.queryByRole("radio")).toBeNull();
  expect(rpc.mock.calls.some(([name]) => name === "save_pulse_chart")).toBe(false);
});
