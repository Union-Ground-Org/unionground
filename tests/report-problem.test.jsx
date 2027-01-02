// @vitest-environment jsdom
// REQ-UG-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 5): Report a problem in the About this page panel.
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { noteRequestResult, notePage, troubleshootingTrail } from "../src/lib/troubleshootingCapture.js";
import { ProblemReportProvider } from "../src/features/pageExplainers/ReportProblem.jsx";
import { buildProblemReport } from "../src/lib/problemReports.js";
import { createActionTrail } from "../src/lib/actionTrail.js";
import { demoSurveyReleaseFiles } from "./helpers/demo-survey-release.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');
const REQUEST = "9d8e7f60-2222-4bcd-9eaf-ba9876543210";

const source = vi.hoisted(() => ({ files: null }));
vi.mock("../src/lib/legalReleaseLoader.js", () => ({ loadBundledLegalReleaseFiles: () => source.files }));
vi.mock("../src/lib/exactSessionStorage.js", () => ({ sessionIDFromAccessToken: (value) => value.split(":")[0] }));
// This edition publishes no legal release yet; the form opens on a fictional one.
const stamp = JSON.parse(demoSurveyReleaseFiles().stampText);
const releaseId = stamp.release.migrationId;
const paths = [
  ["troubleshooting-problem-reports", "collection"], ["troubleshooting-problem-report-steps", "collection"],
  ["troubleshooting-problem-report-support", "use"], ["troubleshooting-problem-report-processing", "sharing"],
  ["troubleshooting-problem-report-retention", "retention"],
].map(([id, kind]) => ({ id, kind, releaseId }));
let client, writer, proof, prepare;
const accepted = { data: { recorded: true, number: "K7Q-29X" } };
beforeEach(() => {
  client = { rpc: vi.fn(async () => accepted) };
  writer = { session: vi.fn(async () => ({ access_token: "first:rotated" })) };
  source.files = { stampText: JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths: paths } }), pendingDirectoryPresent: true, pendingTexts: [] };
  proof = { stampJson: source.files.stampText, liveReleaseIds: [releaseId], verifiedPackReleaseIds: [releaseId] };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => proof })));
  prepare = vi.fn(async () => ({ data: crypto.randomUUID() }));
});
afterEach(() => {
  troubleshootingTrail.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const capture = () => ({ rpc: (name, args) => name === "prepare_problem_report" ? prepare() : client.rpc(name, args) });
const view = (lang, org = null) => <LanguageProvider lang={lang}><ProblemReportProvider writer={writer} capture={capture}
  lineage="first" scope={org ?? "none"} organization={org}><PageExplainer pathname="/m/messages" hat="member" /></ProblemReportProvider></LanguageProvider>;
async function panel(lang = "en") {
  const result = render(view(lang));
  await act(async () => {});
  return result;
}
const press = async (name) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const open = async () => { await panel(); await press("Report a problem"); };
const sendNow = () => press("Send report");

describe("Report a problem", () => {
  it("is not offered while troubleshooting capture is off", async () => {
    prepare.mockResolvedValue({ data: null });
    await panel();
    expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull();
  });

  it("sends the chosen category, the person's words, the latest reference and the steps, and shows the number", async () => {
    const send = vi.fn(async () => ({ data: { recorded: true, number: "K7Q-29X" }, error: null }));
    client = { rpc: send };
    notePage("w.messages");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/send_member_message", status: 404, ms: 50 });
    await panel();
    fireEvent.click(screen.getByRole("button", { name: "Report a problem" }));
    expect(screen.getByText("You can send up to 5 reports in 24 hours.")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Something didn't save"));
    fireEvent.change(screen.getByLabelText(/What happened\?/u), { target: { value: "My message to the steward did not send." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send report" })); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe("submit_problem_report");
    expect(JSON.stringify(send.mock.calls[0][1].p_report.trail)).not.toMatch(/steward|send_member_message/);
    expect(send.mock.calls[0][1].p_report).toMatchObject({
      platform: "web", page: "w.messages", category: "not-saving", description: "My message to the steward did not send.",
      includeSteps: true,
    });
    expect(send.mock.calls[0][1].p_report.trail.some((step) => step.kind === "request-failed" && step.status === 404)).toBe(true);
    expect(screen.getByText(SPOKEN).textContent).toBe("Report K7Q-29X sent. Quote this number if you contact us.");
  });

  it("leaves the steps out when unticked, and keeps the words when the report is refused", async () => {
    const send = vi.fn(async () => ({ data: { recorded: false, reason: "limited" }, error: null }));
    client = { rpc: send };
    notePage("w.messages");
    await panel("es");
    fireEvent.click(screen.getByRole("button", { name: "Informar un problema" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText(/¿Qué pasó\?/u), { target: { value: "No carga" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Enviar informe" })); });
    expect(send.mock.calls[0][1].p_report).not.toHaveProperty("session");
    expect(send.mock.calls[0][1].p_report).not.toHaveProperty("reference");
    expect(send.mock.calls[0][1].p_report.includeSteps).toBe(false);
    expect(send.mock.calls[0][1].p_report).not.toHaveProperty("trail");
    expect(screen.getByRole("alert").textContent).toBe("Ya enviaste 5 informes en las últimas 24 horas. Inténtalo más tarde.");
    expect(screen.getByLabelText(/¿Qué pasó\?/u).value).toBe("No carga");
  });

  it("recovers a lost receipt using the identical key and frozen steps, then starts fresh", async () => {
    client.rpc.mockRejectedValueOnce(new TypeError("lost response"));
    notePage("w.messages");
    await open();
    await sendNow();
    expect(screen.getByRole("alert").textContent).toMatch(/confirm delivery/);
    const first = client.rpc.mock.calls[0][1];
    expect(first.p_report.expectedOrganization).toBeNull();
    expect(JSON.stringify(first)).not.toContain("rotated");
    notePage("w.home");
    await sendNow();
    expect(client.rpc.mock.calls[1][1]).toEqual(first);
    expect(screen.getByText(SPOKEN).textContent).toContain("K7Q-29X");
    await press("Report a problem");
    await sendNow();
    expect(client.rpc.mock.calls[2][1].p_report.submissionKey).not.toEqual(first.p_report.submissionKey);
  });

  it.each(["lost", "in flight", "paused", "retry paused"])("preserves one form through Suspense: %s", async (phase) => {
    const pause = Promise.withResolvers();
    function Content({ hidden }) {
      if (hidden) throw pause.promise;
      return view("en");
    }
    const tree = (hidden) => <Suspense fallback={<p>Loading</p>}><Content hidden={hidden} /></Suspense>;
    const host = render(tree(false));
    await act(async () => {});
    await press("Report a problem");
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "original" } });
    notePage("w.messages");
    if (phase === "lost" || phase === "retry paused") {
      client.rpc.mockRejectedValueOnce(new Error("lost"));
      await sendNow();
      fireEvent.click(screen.getByLabelText("Something didn't load"));
      expect(screen.getByRole("alert").textContent).toMatch(/confirm delivery/);
    }
    const late = Promise.withResolvers();
    if (phase === "in flight") client.rpc.mockReturnValueOnce(late.promise);
    if (phase.endsWith("paused")) {
      writer.session.mockResolvedValueOnce({ access_token: "first:rotated" }).mockReturnValueOnce(late.promise);
    }
    if (phase !== "lost") await sendNow();
    const first = client.rpc.mock.calls[0]?.[1];
    host.rerender(tree(true));
    expect(screen.getByText("Loading")).toBeTruthy();
    notePage("w.home");
    await act(async () => { host.rerender(tree(false)); pause.resolve(); });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      late.resolve(phase === "in flight" ? accepted : { access_token: "first:rotated" });
    });
    expect(client.rpc).toHaveBeenCalledTimes(phase === "paused" ? 0 : 1);
    expect(screen.getByLabelText(/What happened/).value).toBe("original");
    expect(screen.getByRole("alert").textContent).toMatch(phase === "paused" ? /before sending/ : /confirm delivery/);
    await sendNow();
    if (first) expect(client.rpc.mock.calls[1][1]).toEqual(first);
    expect(screen.getByText(SPOKEN).textContent).toContain("K7Q-29X");
  });

  it.each(["same form", "new visit"])("keeps a lost receipt distinct from an offline retry: %s", async (visit) => {
    const pause = Promise.withResolvers();
    function Content({ hidden }) {
      if (hidden) throw pause.promise;
      return view("en");
    }
    const tree = (hidden) => <Suspense fallback="Hidden"><Content hidden={hidden} /></Suspense>;
    const host = render(tree(false));
    await act(async () => {});
    await press("Report a problem");
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "original" } });
    notePage("w.messages");
    client.rpc.mockRejectedValueOnce(new Error("lost receipt"));
    await sendNow();
    const original = JSON.stringify(client.rpc.mock.calls[0][1].p_report);
    notePage("w.home");
    prepare.mockRejectedValueOnce(new TypeError("offline"));
    await sendNow();
    expect(screen.getByRole("alert").textContent).toMatch(/check reporting access/);
    expect.soft(screen.getByRole("alert").textContent).toMatch(/confirm delivery/);
    const late = Promise.withResolvers();
    writer.session.mockResolvedValueOnce({ access_token: "first:rotated" }).mockReturnValueOnce(late.promise);
    await sendNow();
    expect.soft(screen.queryByRole("alert")?.textContent).toMatch(/confirm delivery/);
    host.rerender(tree(true));
    expect(screen.getByText("Hidden")).toBeTruthy();
    if (visit === "same form") {
      await act(async () => { host.rerender(tree(false)); pause.resolve(); });
    } else {
      host.unmount();
      await open();
    }
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      late.resolve({ access_token: "first:rotated" });
    });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    if (visit === "same form") {
      expect(screen.getByRole("alert").textContent).toMatch(/confirm delivery/);
      expect(screen.getByRole("alert").textContent).not.toMatch(/before sending/);
      expect(screen.getByLabelText(/What happened/).value).toBe("original");
    } else {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByLabelText(/What happened/).value).toBe("");
    }
    await sendNow();
    const next = client.rpc.mock.calls[1][1].p_report;
    if (visit === "same form") expect(JSON.stringify(next)).toBe(original);
    else expect(next.submissionKey).not.toBe(JSON.parse(original).submissionKey);
    expect(screen.getByText(SPOKEN).textContent).toContain("K7Q-29X");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["edit", "cancel", "scope"])("retires an uncertain request on a real %s", async (change) => {
    client.rpc.mockRejectedValueOnce(new Error("lost"));
    const host = await panel();
    await press("Report a problem");
    await sendNow();
    const first = client.rpc.mock.calls[0][1].p_report;
    if (change === "edit") fireEvent.click(screen.getByLabelText("Something looks wrong"));
    if (change === "cancel") await press("Cancel");
    if (change === "scope") await act(async () => { host.rerender(view("en", "other")); });
    if (change !== "edit") await press("Report a problem");
    expect(client.rpc).toHaveBeenCalledTimes(1);
    await sendNow();
    const next = client.rpc.mock.calls[1][1].p_report;
    expect(next.submissionKey).not.toBe(first.submissionKey);
    if (change === "scope") expect(next.expectedOrganization).toBe("other");
    if (change === "edit") expect(next.category).toBe("looks-wrong");
  });

  it("never replays frozen diagnostics after opting out or cancelling", async () => {
    client.rpc.mockRejectedValueOnce(new TypeError("lost response"));
    await open();
    await sendNow();
    fireEvent.click(screen.getByRole("checkbox"));
    await sendNow();
    const [first, second] = client.rpc.mock.calls.map(([, args]) => args.p_report);
    expect(second.submissionKey).not.toBe(first.submissionKey);
    expect(second.trail).toBeUndefined();
    expect(second.session).toBeUndefined();
    await press("Report a problem");
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "discard" } });
    await press("Cancel");
    await press("Report a problem");
    expect(screen.getByLabelText(/What happened/).value).toBe("");
  });

  it.each(["replacement", "organization", "timeout"])("retires a paused session check on %s", async (change) => {
    const host = await panel();
    await press("Report a problem");
    vi.useFakeTimers();
    const pending = Promise.withResolvers();
    writer.session.mockResolvedValueOnce({ access_token: "first:rotated" }).mockReturnValueOnce(pending.promise);
    await sendNow();
    if (change === "organization") host.rerender(view("en", "other"));
    if (change === "timeout") await act(async () => vi.advanceTimersByTimeAsync(20001));
    await act(async () => { pending.resolve({ access_token: change === "replacement" ? "second:login" : "first:rotated" }); });
    expect(client.rpc).not.toHaveBeenCalled();
    if (change === "replacement") expect(screen.getByRole("alert").textContent).toMatch(/sign-in changed/);
  });

  it("ignores a late response and lets the person retry manually", async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers();
    client.rpc.mockReturnValueOnce(pending.promise);
    await open();
    await sendNow();
    await act(async () => vi.advanceTimersByTimeAsync(20001));
    await act(async () => { pending.resolve(accepted); });
    expect(screen.getByRole("alert").textContent).toMatch(/confirm delivery/);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    await sendNow();
    expect(client.rpc.mock.calls[0][1]).toEqual(client.rpc.mock.calls[1][1]);
  });

  it("rechecks a held companion before sending and keeps the same draft through reconnect", async () => {
    const { stampText } = source.files;
    source.files.stampText = JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths: [] } });
    await panel();
    expect(fetch).not.toHaveBeenCalled();
    source.files.stampText = stampText;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await press("Report a problem");
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "keep" } });
    source.files.pendingTexts = [JSON.stringify({ schema: 1, recordId: "pending", instruments: {}, paths: [{ ...paths[1], release: "next" }] })];
    await sendNow();
    expect(client.rpc).not.toHaveBeenCalled();
    source.files.pendingTexts = [];
    proof.verifiedPackReleaseIds = [];
    await sendNow();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/What happened/).value).toBe("keep");
    proof.verifiedPackReleaseIds = [releaseId];
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(client.rpc).not.toHaveBeenCalled();
    await sendNow();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("the problem report payload", () => {
  it("refuses an unknown category, a long description or a missing page, and finds the latest failed request", () => {
    const trail = createActionTrail({ randomUUID: () => "0f3c2a4e-1111-4abc-8def-0123456789ab" });
    expect(buildProblemReport({ trail, platform: "web", version: "v1", category: "not-saving" })).toBeNull();
    trail.notePage("w.messages");
    expect(buildProblemReport({ trail, page: "w.messages", platform: "web", version: "v1", category: "angry" })).toBeNull();
    expect(buildProblemReport({ trail, page: "w.messages", platform: "web", version: "v1", category: "other", description: "x".repeat(501) })).toBeNull();
    trail.add({ kind: "request-failed", request: REQUEST, status: 500, error: "Secret", control: "private" });
    const report = buildProblemReport({ trail, page: "w.messages", platform: "web", version: "v1", category: "other", includeSteps: true });
    expect(report.trail.at(-1)).toMatchObject({ request: REQUEST, status: 500 });
    expect(JSON.stringify(report)).not.toMatch(/Secret|private/u);
    trail.reset();
    expect(trail.snapshot()).toEqual([]);
  });

  it("does not link a private report to an outstanding request after opt-out", () => {
    const trail = createActionTrail();
    trail.notePage("w.messages");
    trail.add({ kind: "request-failed", request: REQUEST });
    expect(buildProblemReport({ trail, page: "w.messages", platform: "web", version: "web", category: "other", includeSteps: false }))
      .toEqual({ page: "w.messages", platform: "web", version: "web", category: "other", includeSteps: false });
  });
});
