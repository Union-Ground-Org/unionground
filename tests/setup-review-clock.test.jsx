// #9446 (comment 8238639723): organization setup sends the day somebody vouched
// for the structure. That day is on the organization's clock, so Check waits
// until the clock is known, and Create looks at it again right before it writes.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SetupReviewPage } from "../src/features/orgSetup/SetupReviewPage.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// January 2 in Tokyo and January 1 in Los Angeles and New York.
const NOW = Date.parse("2027-01-01T20:00:00Z");
const clock = (timeZone, more = {}) => ({ ready: true, readFailed: false, acknowledgedTable: true, zones: { released: true, organization: { timeZone }, chapters: [], units: [] }, ...more });
const HELD = clock("Asia/Tokyo", { zones: { released: false } });
const UNKNOWN = [
  ["still being read", clock("Asia/Tokyo", { ready: false })],
  ["not readable", { ready: true, readFailed: true, acknowledgedTable: false, zones: { released: false } }],
  ["a zone this browser does not know", clock("Mars/Olympus")],
];
const WORDS = {
  en: { wait: "Checking and creating are paused until your organization's time zone loads. What you entered stays on this page.", changed: "Your organization's time zone changed after this check, and the date with it. Nothing was created. Check the list again." },
  es: { wait: "Revisar y crear quedan en pausa hasta que se cargue la zona horaria de tu organización. Lo que escribiste se queda en esta página.", changed: "La zona horaria de tu organización cambió después de esta revisión y, con ella, la fecha. No se creó nada. Vuelve a revisar la lista." },
};
const LIVE = { available: true, releaseLabel: "20260924-01", releasedOn: "2026-09-25", dataAsOf: "2026-09-24", counts: {} };

const PROFILE = { found: true, organization: { key: "olms-900000001", name: "Example Workers Local 1" }, childrenTotal: 1, subunits: [{ key: "sub-b", parentKey: null, kind: "chapter", name: "Riverbend Chapter", asOf: "2026-08-02" }], seatOutlines: [], contacts: [], documents: [] };

function open(lang, value, { status = async () => ({ data: LIVE, error: null }) } = {}) {
  const sent = [];
  const api = {
    importOrganizationStructure: vi.fn(async (_hat, body, dryRun) => { sent.push({ dryRun, day: body.attestation.suppliedOn }); return { dryRun, committed: !dryRun, errors: [], warnings: [], counts: {} }; }),
    getOrganizationCatalogPlacement: vi.fn(async () => null),
  };
  const catalog = { rpc: vi.fn(async (name) => (name === "get_union_catalog_status" ? status()
    : { data: name === "search_union_catalog" ? { rows: [{ key: PROFILE.organization.key, name: PROFILE.organization.name }] } : name === "get_union_catalog_profile" ? PROFILE : null, error: null })) };
  const data = { member: { id: "m", organizationId: "a1b2c3d4-0000-4000-8000-000000000001", fullName: "Example Admin" } };
  const organization = { chapters: [{ name: "main campaign" }] };
  const page = (zones) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={zones}>
    <SetupReviewPage api={api} data={data} organization={organization} catalogClient={catalog} />
  </GroupTimeZonesProvider></LanguageProvider>;
  const view = render(page(value));
  return { api, sent, setClock: (zones) => view.rerender(page(zones)) };
}

async function fill(lang) {
  fireEvent.click(await screen.findByRole("radio", { name: t(lang, "unions.setup.choiceBuildOwn") }));
  fireEvent.change(screen.getByLabelText(t(lang, "unions.setup.rootName")), { target: { value: "Example Workers Local 1" } });
  fireEvent.change(screen.getByLabelText(t(lang, "unions.setup.authority")), { target: { value: "The members elected me president at the March meeting" } });
  fireEvent.click(screen.getByRole("button", { name: t(lang, "unions.setup.addRow") }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(t(lang, "unions.setup.rowName")), { target: { value: "Riverbend" } });
  fireEvent.click(within(dialog).getByRole("button", { name: t(lang, "unions.setup.addDialogConfirm") }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
const checkButton = (lang) => screen.getByRole("button", { name: t(lang, "unions.setup.dryRunButton", { count: 1 }) });
const createButton = (lang) => screen.getByRole("button", { name: t(lang, "unions.setup.confirmButton", { count: 1 }) });
const check = async (lang) => {
  fireEvent.click(checkButton(lang));
  await waitFor(() => expect(createButton(lang)).toBeEnabled());
};

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each(["en", "es"])("organization setup and the organization's clock (%s)", (lang) => {
  const words = WORDS[lang];

  it.each(UNKNOWN)("sends nothing while the clock is %s, says why, and goes on once it is known", async (_, unknown) => {
    const { sent, setClock } = open(lang, unknown);
    await fill(lang);
    for (const button of [checkButton(lang), createButton(lang)]) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(words.wait);
    }
    fireEvent.click(checkButton(lang));
    await act(async () => {});
    expect(sent).toEqual([]);
    setClock(clock("Asia/Tokyo"));
    expect(screen.queryByText(words.wait)).toBeNull();
    await check(lang);
    fireEvent.click(createButton(lang));
    await screen.findByText(t(lang, "unions.setup.success"));
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-02" }, { dryRun: false, day: "2027-01-02" }]);
  });

  it("offers to read a failed clock again, without losing what was typed or the place on the page", async () => {
    const retry = vi.fn();
    const failed = { ...UNKNOWN[1][1], retry };
    const reading = { ...failed, ready: false, readFailed: false };
    const { sent, setClock } = open(lang, failed);
    await fill(lang);
    const again = () => screen.getByRole("button", { name: t(lang, "unions.retry") });
    expect(again()).toHaveAccessibleDescription(words.wait);
    again().focus();
    fireEvent.click(again());
    expect(retry).toHaveBeenCalledOnce();
    setClock(reading);
    expect(again()).toHaveFocus();
    fireEvent.click(again());
    expect(retry).toHaveBeenCalledOnce();
    setClock(failed); // it failed again
    expect(again()).toHaveFocus();
    fireEvent.click(again());
    expect(retry).toHaveBeenCalledTimes(2);
    setClock({ ...clock("Asia/Tokyo"), retry });
    expect(screen.queryByRole("button", { name: t(lang, "unions.retry") })).toBeNull();
    expect(checkButton(lang)).toHaveFocus();
    expect(screen.getByLabelText(t(lang, "unions.setup.rootName"))).toHaveValue("Example Workers Local 1");
    expect(screen.getByDisplayValue("Riverbend")).toBeInTheDocument();
    await check(lang);
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-02" }]);
  });

  it("offers no second read while the first is out, or for a zone this browser does not know", async () => {
    for (const unknown of [UNKNOWN[0][1], UNKNOWN[2][1]]) {
      open(lang, { ...unknown, retry: vi.fn() });
      await fill(lang);
      expect(screen.getByText(words.wait)).toBeVisible();
      expect(screen.queryByRole("button", { name: t(lang, "unions.retry") })).toBeNull();
      cleanup();
    }
  });

  it("creates nothing when the clock changed the day after the check, and asks for a new one", async () => {
    const { sent, setClock } = open(lang, clock("America/Los_Angeles"));
    await fill(lang);
    await check(lang);
    setClock(clock("Asia/Tokyo"));
    fireEvent.click(createButton(lang));
    expect(await screen.findByRole("alert")).toHaveTextContent(words.changed);
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-01" }]);
    expect(createButton(lang)).toBeDisabled();
    await check(lang);
    expect(screen.queryByText(words.changed)).toBeNull();
    fireEvent.click(createButton(lang));
    await screen.findByText(t(lang, "unions.setup.success"));
    expect(sent.slice(1)).toEqual([{ dryRun: true, day: "2027-01-02" }, { dryRun: false, day: "2027-01-02" }]);
  });

  it("stops Create when the clock is lost after the check", async () => {
    const { sent, setClock } = open(lang, clock("America/Los_Angeles"));
    await fill(lang);
    await check(lang);
    setClock(UNKNOWN[1][1]);
    expect(createButton(lang)).toBeDisabled();
    expect(createButton(lang)).toHaveAccessibleDescription(words.wait);
    expect(sent).toHaveLength(1);
  });
});

describe("a clock that changes while Create reads the public record again", () => {
  it("is seen right before the write, and nothing is created", async () => {
    let answer = null;
    let hold = false;
    const status = () => (hold ? new Promise((resolve) => { answer = () => resolve({ data: LIVE, error: null }); }) : Promise.resolve({ data: LIVE, error: null }));
    const { sent, setClock } = open("en", clock("America/Los_Angeles"), { status });
    const start = await screen.findByRole("radio", { name: "Start from the public record" });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    fireEvent.change(screen.getByLabelText("Search the public record by name, local number or city"), { target: { value: "Example" } });
    fireEvent.click(within(screen.getByLabelText("Search the public record by name, local number or city").closest("form")).getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Example Workers Local 1/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Import public details into draft" }));
    await screen.findByDisplayValue("Riverbend Chapter");
    fireEvent.change(screen.getByLabelText(t("en", "unions.setup.authority")), { target: { value: "The members elected me president at the March meeting" } });
    await check("en");
    hold = true;
    fireEvent.click(createButton("en"));
    await waitFor(() => expect(answer).not.toBeNull());
    setClock(clock("Asia/Tokyo"));
    await act(async () => { answer(); });
    expect(await screen.findByRole("alert")).toHaveTextContent(WORDS.en.changed);
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-01" }]);
  });
});

describe("what does not stop a create", () => {
  it("is a new clock on which the checked day is still right, or a midnight after the check", async () => {
    const { sent, setClock } = open("en", clock("America/Los_Angeles"));
    await fill("en");
    await check("en");
    setClock(clock("America/New_York"));
    vi.setSystemTime(NOW + 86_400_000);
    fireEvent.click(createButton("en"));
    await screen.findByText(t("en", "unions.setup.success"));
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-01" }, { dryRun: false, day: "2027-01-01" }]);
  });

  it("is a held switch: every organization stays on Eastern time", async () => {
    const { sent } = open("en", HELD);
    await fill("en");
    await check("en");
    expect(sent).toEqual([{ dryRun: true, day: "2027-01-01" }]);
  });
});
