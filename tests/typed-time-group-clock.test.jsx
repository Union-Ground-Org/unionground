// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): a typed date and time
// is read on the selected group clock, never the browser clock.
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupClockNote, GroupInstantInput, GroupTimeInput, unresolvedTime } from "../src/components/GroupTimeInput.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, useGroupEntryZone } from "../src/lib/groupTimeZones.js";
import { SeniorityPanel } from "../src/features/seniority/SeniorityPanel.jsx";

const zones = {
  released: true, organization: { timeZone: "Europe/Berlin" }, units: [], personTimeZone: "Asia/Tokyo",
  chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }],
};
const clock = (value, children, lang = "en") => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}>{children}</GroupTimeZonesProvider></LanguageProvider>;
afterEach(cleanup);

function Instant({ onValue, initial = "", zone }) {
  const [value, setValue] = useState(initial);
  return <form onSubmit={(event) => { event.preventDefault(); onValue(value); }}>
    <label>Closes<GroupInstantInput value={value} onChange={setValue} zone={zone} noteId="n" required /></label>
    <GroupClockNote id="n" zone={zone} />
    <button>Save</button>
  </form>;
}

describe("the typed-time field", () => {
  it.each([["en", "Times here are in Los Angeles — Pacific Time."], ["es", /^Las horas de este formulario usan la zona Los Angeles — /]])("names the clock once and gives its instant (%s)", (lang, note) => {
    const onValue = vi.fn();
    render(<LanguageProvider lang={lang}><Instant onValue={onValue} zone="America/Los_Angeles" /></LanguageProvider>);
    const field = screen.getByLabelText("Closes");
    expect(screen.getByText(note)).toBeVisible();
    expect(field).toHaveAccessibleDescription(note);
    fireEvent.change(field, { target: { value: "2026-12-01T17:00" } });
    fireEvent.click(screen.getByRole("button"));
    expect(onValue).toHaveBeenCalledExactlyOnceWith("2026-12-02T01:00:00.000Z");
  });

  it("shows a stored moment on the clock it is given, and moves the text and not the moment when that clock changes", () => {
    const onValue = vi.fn();
    const stored = "2026-12-02T01:00:42.123456+00:00";
    const view = render(<Instant onValue={onValue} initial={stored} zone="America/Los_Angeles" />);
    expect(screen.getByLabelText("Closes")).toHaveValue("2026-12-01T17:00");
    view.rerender(<Instant onValue={onValue} initial={stored} zone="Asia/Tokyo" />);
    expect(screen.getByLabelText("Closes")).toHaveValue("2026-12-02T10:00");
    fireEvent.click(screen.getByRole("button"));
    expect(onValue).toHaveBeenCalledExactlyOnceWith(stored);
  });

  it.each([
    ["an hour the clock skips", "America/New_York", "2027-03-14T02:30", /does not exist in this time zone/],
    ["a clock that is not known yet", null, "2027-03-14T09:30", /time zone is not available yet/],
  ])("refuses %s in the field, sending nothing", (_, zone, value, message) => {
    const onValue = vi.fn();
    const onChange = vi.fn();
    render(<><Instant onValue={onValue} zone={zone} /><label>Other<GroupInstantInput value="" onChange={onChange} zone={zone} /></label></>);
    const field = screen.getByLabelText("Closes");
    fireEvent.change(field, { target: { value } });
    expect(field.validationMessage).toMatch(message);
    fireEvent.click(screen.getByRole("button"));
    expect(onValue).not.toHaveBeenCalled();
    // A form that saves without a submit is told, so an unread time is never taken for an empty one.
    fireEvent.change(screen.getByLabelText("Other"), { target: { value } });
    expect(unresolvedTime(onChange.mock.lastCall[0])).toBe(true);
  });

  it("keeps the text in a form that reads its own fields", () => {
    render(<label>Due<GroupTimeInput name="dueAt" zone="Asia/Tokyo" defaultValue="2026-12-01T17:00" /></label>);
    expect(screen.getByLabelText("Due")).toHaveValue("2026-12-01T17:00");
  });
});

describe("the clock a time is typed on", () => {
  function Zones() { return <output>{[useGroupEntryZone({ chapterId: "west" }), useGroupEntryZone()].map(String).join(" ")}</output>; }
  it("is the chapter's, the organization's, and none until the zones are read", () => {
    const view = render(clock({ zones, ready: true }, <Zones />));
    expect(screen.getByRole("status")).toHaveTextContent("America/Los_Angeles Europe/Berlin");
    view.rerender(clock({ zones, ready: false }, <Zones />));
    expect(screen.getByRole("status")).toHaveTextContent("null null");
    view.rerender(clock({ zones, ready: true, readFailed: true }, <Zones />));
    expect(screen.getByRole("status")).toHaveTextContent("null null");
    view.rerender(clock({ zones: { released: false }, ready: true }, <Zones />));
    expect(screen.getByRole("status")).toHaveTextContent("America/New_York America/New_York");
  });

  it("sends a chapter's bid window on the chapter's clock", async () => {
    const saveWindow = vi.fn().mockResolvedValue({});
    const api = new Proxy({ saveWindow }, { get: (target, name) => target[name] ?? vi.fn(async () => ({ windows: [], entries: [], rows: [], nextOffset: null })) });
    render(clock({ zones, ready: true }, <SeniorityPanel api={api} chapterId="west" canManage />));
    const opens = await screen.findByLabelText(/opens/i);
    const form = opens.closest("form");
    fireEvent.change(form.querySelector("input:not([type])"), { target: { value: "Night shift" } });
    fireEvent.change(opens, { target: { value: "2026-12-01T09:00" } });
    fireEvent.change(screen.getByLabelText(/closes/i), { target: { value: "2026-12-04T17:00" } });
    fireEvent.submit(form);
    await waitFor(() => expect(saveWindow).toHaveBeenCalledWith("west", expect.objectContaining({
      opensAt: "2026-12-01T17:00:00.000Z", closesAt: "2026-12-05T01:00:00.000Z",
    })));
  });
});

it("keeps an unresolved edit across clock recovery, then takes the later occurrence after correction", () => {
  const onValue = vi.fn();
  const view = render(<Instant onValue={onValue} zone={null} />);
  const field = screen.getByLabelText("Closes");
  fireEvent.change(field, { target: { value: "2027-11-07T01:15" } });
  view.rerender(<Instant onValue={onValue} zone="America/New_York" />);
  expect(field).toHaveValue("2027-11-07T01:15");
  fireEvent.click(screen.getByRole("button"));
  expect(onValue).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "2027-11-07T01:30" } });
  fireEvent.click(screen.getByRole("button"));
  expect(onValue).toHaveBeenCalledExactlyOnceWith("2027-11-07T06:30:00.000Z");
});
