// #16618: the two ways to resolve a case share a lock, not a receipt.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { catalogue } from "../src/lib/i18n.js";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { coordinatorRecordCaseOutcome, coordinatorUpdateCase, loadCoordinatorCase, loadCoordinatorDesk, readCaseChange } from "../src/lib/memberApi.js";
import { coordinatorOutcomeT } from "../src/lib/i18n/coordinatorOutcome.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { closingNoticeText } from "../src/lib/closingNoticeText.js";

const id = "case-4238", reference = "G-4238", memberName = "Lee North";
const old = "2026-12-01T12:00:00Z", reopened = "2026-12-02T12:00:00Z";
const closed = "2026-12-03T12:00:00Z", later = "2026-12-04T12:00:00Z", latest = "2026-12-05T12:00:00Z";
const update = "coordinator_update_case", record = "coordinator_record_case_outcome";
const scope = () => document.querySelector('[role="dialog"]') || document;
const change = () => scope().querySelector('form[data-kept$=":coordinatorChange"]');
const outcome = () => scope().querySelector(".gq-write__form--outcome");
const confirm = () => within(outcome()).getByRole("checkbox");
const panel = () => change()?.closest(".gq-write");
const submit = (form) => form.querySelector('button[type="submit"]');
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const available = (node) => {
  expect(node).toBeVisible();
  expect(node).toBeEnabled();
  expect(node).not.toHaveAttribute("aria-disabled", "true");
  expect(node.closest('[inert], [aria-hidden="true"]')).toBeNull();
  expect(node.readOnly).not.toBe(true);
};
async function click(node) {
  available(node);
  await act(async () => { fireEvent.click(node); });
  await settle();
}
function enter(node, value) {
  available(node);
  if (node.options) expect([...node.options].some((o) => !o.disabled && o.value === value)).toBe(true);
  fireEvent.change(node, { target: { value } });
  expect(node).toHaveValue(value);
}
function deferred() {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release: async () => { await act(async () => { release(); }); await settle(); } };
}
afterEach(() => {
  cleanup();
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

function setup(lang, summary, prior) {
  const row = { id, user_id: "m", reference, title: "Schedule", chapter_id: "ch", organization_id: "org",
    case_type: "Pay", step: "Step 2", articles: "Art. 2", status: "active", deadline: "2027-02-12", updated_at: reopened };
  const result = (stamp) => ({ case_id: id, outcome: "settled", summary, recorded_by: "c", recorded_at: stamp, updated_at: stamp });
  const log = [], writes = [], first = deferred(), second = deferred();
  const notices = vi.fn(), kept = vi.fn();
  const s = { log, writes, first, second, notices, kept, phase: "open", result: prior ? result(old) : null };
  const note = (...parts) => log.push([s.phase, ...parts]);
  const ok = (data) => ({ data, error: null });
  s.close = () => {
    Object.assign(row, { status: "resolved", updated_at: closed });
    if (!prior && writes[0][0] === record) s.result = result(closed);
    note("late observation", row.status, s.result?.updated_at);
  };
  const client = {
    async rpc(name, args) {
      if (name === "list_coordinator_cases") {
        note("queue", row.status);
        return ok(row.status === "active" ? [{ ...row }] : []);
      }
      if (name === "get_coordinator_kpis") return ok({});
      if (["list_case_latest_updates", "list_vp_case_reviews"].includes(name)) return ok([]);
      // Today's database does not know the form that takes the case's version (#16618).
      if (args && "p_expected_updated_at" in args) return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
      note("writer", name, args);
      writes.push([name, args]);
      if (![record, update].includes(name)) throw new Error(name);
      if (writes.length === 1) {
        await first.wait;
        note("lost");
        throw new TypeError("Failed to fetch");
      }
      if (name === record) {
        await second.wait;
        s.result = result(later);
        Object.assign(row, { status: "resolved", updated_at: later });
        note("outcome answered", later);
        return ok({ caseId: id, outcome: args.p_outcome, summary: args.p_summary.trim() });
      }
      Object.assign(row, { status: args.p_status ?? row.status, updated_at: latest });
      note("change answered", row.status);
      return ok({ id, status: row.status, step: row.step, deadline: row.deadline, articles: row.articles });
    },
    from(table) {
      return {
        select(cols) { this.cols = cols; return this; },
        eq(_key, value) { this.id = value; return this; },
        in() {
          if (table === "member_profiles") return ok([{ id: "m", full_name: memberName, initials: "LN" }]);
          if (table === "chapters") return ok([{ id: "ch", name: "Fiction" }]);
          return this;
        },
        order() { return this; },
        maybeSingle() {
          note(this.cols === "*" ? "window" : "preflight", this.id, row.status, row.updated_at);
          return ok({ ...row });
        },
        range() {
          if (table !== "member_case_outcomes") return ok([]);
          note("outcome", s.result?.updated_at);
          return ok(s.result ? [{ ...s.result }] : []);
        },
      };
    },
  };
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, lang, options),
    loadKpis: async () => (await loadCoordinatorDesk(client, lang, { kpisOnly: true })).kpis,
    loadCoordinatorCase: (key) => loadCoordinatorCase(client, key, lang),
    readCaseChange: (key) => readCaseChange(client, key),
    updateCase: (key, fields) => coordinatorUpdateCase(client, key, fields),
    recordCaseOutcome: (key, fields) => coordinatorRecordCaseOutcome(client, key, fields),
    recordAccess: vi.fn(async () => ({ ok: true })),
    loadCaseworkHub: async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] }),
    loadCaseworkHistory: async () => ({ rows: [{ ...row, member: { full_name: memberName } }], total: 1, page: 0, pageSize: 50 }),
  };
  const data = { member: { id: "c", chapterId: "ch", organizationId: "org", initials: "CP" } };
  const actor = { userId: "c", selectedOrganizationId: "org", roles: ["coordinator"], membershipStatus: "active" };
  const cases = "/m/coordinator/cases", inbox = "/m/messages", hub = "/m/coordinator/casework-hub";
  const planes = STAFF_PLANES.filter((p) => p.key === "coordinator");
  // Real rail, navigation guard, keeper, desk and member API. The host just
  // switches pages and exposes the action supplied by a closure notice.
  function Host() {
    const keeper = useKeeper("c:org:ch:coordinator");
    const [path, setPath] = useState(cases);
    const [action, setAction] = useState(null);
    const navigate = (_view, next) => {
      const allowed = allowWorkspaceNavigation(next);
      note("rail", next, allowed);
      if (!allowed) return;
      window.history.pushState({}, "", next);
      setPath(next);
    };
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={kept}>
      <DesktopRail active={path === inbox ? "messages" : "coordinator"} activeHat="coordinator"
        staffPlanes={planes} renderMode="desktop" onNavigate={navigate} />
      {action && <button onClick={action.run}>{action.label}</button>}
      {path === inbox ? <p>Inbox</p> : <WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={navigate}>
        <CoordinatorView data={data} api={api} accessActor={actor} onNotice={(...args) => {
          notices(...args);
          if (args[1]?.run) setAction(args[1]);
        }} />
      </WorkspacePages>}
    </KeptDraftsProvider></LanguageProvider>;
  }
  window.history.replaceState({}, "", cases);
  render(<Host />);
  s.open = async () => {
    await waitFor(() => expect(change()).toBeVisible());
    await settle();
    expect(api.recordAccess).toHaveBeenCalledWith(actor, expect.objectContaining({ entityId: id, action: "viewed_case" }));
  };
  s.pick = async () => {
    const button = await screen.findByRole("button", { name: caseListOpenerName({ memberName, reference }) });
    if (button.getAttribute("aria-expanded") !== "true") await click(button);
    await s.open();
  };
  s.visit = async (offQueue = false) => {
    const rail = (path) => click(document.querySelector('.desktop-rail__row[href="' + path + '"]'));
    await rail(inbox);
    expect(change()).toBeNull();
    expect(outcome()).toBeNull();
    expect(window.location.pathname).toBe(inbox);
    await rail(offQueue ? hub : cases);
    if (!offQueue) return s.pick();
    await click(await screen.findByRole("button", { name: (lang === "en" ? "Open issue " : "Abrir asunto ") + reference }));
    await s.open();
    expect(change().closest('[role="dialog"]')).not.toBeNull();
  };
  return s;
}
describe.each(["en", "es"])("mixed case forms %s", (lang) => {
  const t = catalogue[lang];
  const a = lang === "en" ? "Hours restored" : "Horas restituidas";
  const b = lang === "en" ? "Schedule corrected" : "Horario corregido";
  const c = lang === "en" ? "Another shift disputed" : "Otro turno en disputa";
  const text = (key) => t["coordinator." + key].replace("{reference}", reference);
  const closedSaved = `${text("closedCaseSaved")} ${closingNoticeText(lang, null)}`;
  const aCall = [record, { p_case_id: id, p_outcome: "settled", p_summary: a }];
  const statusCall = (status, reason) => [update, { p_case_id: id, p_step: null, p_status: status, p_reason: reason }];
  const bCall = statusCall("resolved", b);
  const again = statusCall("active", c);
  it.each(["fresh", "prior", "status", "status late"])("%s", async (scenario) => {
    const reverse = scenario.startsWith("status"), prior = scenario === "prior";
    // #16058: the lost press had stored this person's outcome, so the next one calls it saved.
    // #16739: with only the older outcome stored, the lost press stored nothing: it is sent again.
    const stored = scenario === "fresh" || prior, sentA = prior ? [aCall, aCall] : [aCall];
    const s = setup(lang, a, prior);
    const { log, writes, kept, notices } = s;
    const shot = (label) => {
      const state = { label, count: writes.length, summary: outcome()?.elements.summary.value, kind: outcome()?.elements.outcome.value,
        checked: outcome() && confirm().checked, valid: outcome()?.checkValidity(), status: change()?.elements.status.value, reason: change()?.elements.reason.value,
        saved: panel()?.querySelector(".gq-write__saved")?.textContent, alert: panel()?.querySelector(".gq-write__error[role=alert]")?.textContent,
        locked: change() && [submit(change()), submit(outcome()), change().elements.reason, outcome().elements.summary, confirm()]
          .map((n) => n.disabled || n.getAttribute("aria-disabled") === "true" || Boolean(n.readOnly)),
        notices: notices.mock.calls.map(([message]) => message), kept: kept.mock.calls.slice() };
      log.push(state);
      return state;
    };
    const drafts = (label, locked, status, summary = a) => {
      const state = shot(label);
      expect(state).toMatchObject({ summary, reason: b, status, checked: false });
      if (summary) expect(state.kind).toBe("settled");
      expect(state.locked.slice(0, 3)).toEqual([locked, locked, locked]);
      if (!locked) expect(state.locked).not.toContain(true);
      return state;
    };
    const press = async (form, phase) => {
      s.phase = phase;
      expect(form.checkValidity()).toBe(true);
      await click(submit(form));
    };
    const keeperMessage = (key, saved) => [t[saved ? "leave.savedAway" : "leave.notSavedAway"].replace("{name}", text(key)), { failure: !saved }];
    try {
      await s.pick();
      enter(outcome().elements.outcome, "settled");
      enter(outcome().elements.summary, a);
      await click(confirm());
      enter(change().elements.reason, b);
      if (reverse) enter(change().elements.status, "resolved");
      await press(reverse ? change() : outcome(), "first");
      const first = reverse ? bCall : aCall;
      expect(writes).toEqual([first]);
      expect(shot("pending").locked.slice(0, 3)).toEqual([true, true, true]);
      s.phase = "away during first";
      await s.visit();
      const choice = reverse ? "resolved" : "active";
      const back = drafts("back pending", true, choice);
      if (!reverse) expect(back.locked[3]).toBe(true);
      expect(writes).toEqual([first]);
      s.phase = "late loss";
      await s.first.release();
      const failure = keeperMessage(reverse ? "leaveChange" : "leaveOutcome", false);
      await waitFor(() => expect(kept.mock.calls).toEqual([failure]));
      const lost = drafts("back unlocked", false, choice);
      expect(lost.saved).toBeUndefined();
      expect(lost.notices.every((msg) => msg === reference + ": " + sharedEditText(lang, "caseReplyLost"))).toBe(true);
      expect(writes).toEqual([first]);
      s.close();
      if (!reverse) {
        expect(log.some((entry) => entry[0] === "late loss" && entry[1] === "outcome")).toBe(false);
        enter(change().elements.status, "resolved");
        await press(change(), "reason B");
        const stopped = drafts("matched B", false, "resolved");
        expect(log).toContainEqual(["reason B", "preflight", id, "resolved", closed]);
        expect(writes).toEqual([aCall]);
        expect(stopped.alert).toBe(sharedEditText(lang, "noCaseChange"));
        expect(stopped.saved).toBeUndefined();
        expect(stopped.notices).toEqual([]);
        s.phase = "closed hub";
        await s.visit(true);
        const restored = drafts("both restored", false, "resolved");
        expect(restored.alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        expect(outcome().checkValidity()).toBe(false);
        await click(confirm());
        await press(outcome(), "check A");
        if (prior) await s.second.release();
        const checked = shot("checked A");
        expect(writes).toEqual(sentA);
        expect(log.filter((entry) => entry[0] === "check A").slice(0, 3)).toEqual([
          ["check A", "preflight", id, "resolved", closed],
          ["check A", "outcome", prior ? old : closed],
          ["check A", "preflight", id, "resolved", closed],
        ]);
        expect(checked.reason).toBe(b);
        expect(checked.summary).toBe(stored ? "" : a);
        expect(checked.alert).toBe(stored ? undefined : coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        expect(checked.saved).toBe(stored ? `${t["coordinator.writeSaved"]} ${closingNoticeText(lang, null)}` : undefined);
        expect(checked.notices.filter((n) => n === closedSaved)).toHaveLength(stored ? 1 : 0);
      } else {
        expect(outcome().checkValidity()).toBe(false);
        await click(confirm());
        await press(outcome(), "deliberate A");
        expect(writes).toEqual([bCall, aCall]);
        expect(shot("second pending").locked.slice(0, 3)).toEqual([true, true, true]);
        if (scenario === "status late") {
          s.phase = "return before second";
          await s.visit(true);
          expect(drafts("second pending in window", true, "resolved").locked[3]).toBe(true);
        }
        s.phase = "second answered";
        await s.second.release();
        shot("outcome answered");
        if (scenario === "status") {
          expect(notices.mock.calls.map(([msg]) => msg)).toContain(closedSaved);
          await click(await screen.findByRole("button", { name: text("openClosedCase") }));
          await s.open();
          expect(kept.mock.calls).toEqual([failure]);
        } else {
          expect(kept.mock.calls).toEqual([failure, keeperMessage("leaveOutcome", true)]);
        }
        drafts("after success", false, "resolved", "");
        await press(change(), "check B");
        const checked = drafts("reason unconfirmed", false, "resolved", "");
        expect(checked.alert).toBe(sharedEditText(lang, "caseReasonCheck"));
        expect(checked.saved).toBeUndefined();
        expect(writes).toEqual([bCall, aCall]);
      }
      enter(change().elements.status, "active");
      enter(change().elements.reason, c);
      await press(change(), "new reopen");
      const final = shot("reopened");
      expect(writes).toEqual(reverse ? [bCall, aCall, again] : [...sentA, again]);
      expect(final).toMatchObject({ status: "active", reason: "", summary: reverse || stored ? "" : a });
      const dialog = screen.getByRole("dialog", { name: /G-4238/ });
      expect(within(dialog).getByText(text("statusActive"), { selector: ".gq-fact strong" })).toBeVisible();
      expect(dialog).toContainElement(confirm());
      expect(final.locked).not.toContain(true);
      expect(final.notices.filter((n) => n === closedSaved)).toHaveLength(scenario === "status" || stored ? 1 : 0);
      // #16618: the earlier confirmation was for A, not for a new outcome.
      // A confirmed reopen in this same window must clear that tick and must
      // not say A's closure is saved. B's successful reopen is the other path.
      if (!reverse && !stored) {
        expect(final.saved).not.toBe(t["coordinator.writeSaved"]);
        // Who was told of the reopening is said beside it: here the server did not say.
        expect(final.saved).toBe(closingNoticeText(lang, null));
        expect(final.alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        expect(final.summary).toBe(a);
        expect(final.checked).toBe(false);
        expect(final.valid).toBe(false);
        expect(writes).toEqual([aCall, again]);
        await click(confirm());
        await press(outcome(), "fresh after reopen");
        const resent = shot("fresh after reopen");
        expect(writes).toEqual([aCall, again, aCall]);
        expect(resent.summary).toBe(a);
        expect(log.filter((entry) => Array.isArray(entry) && entry[0] === "fresh after reopen" && entry[1] === "writer")).toEqual([
          ["fresh after reopen", "writer", record, { p_case_id: id, p_outcome: "settled", p_summary: a }],
        ]);
      } else {
        expect(final.checked).toBe(false);
        expect(final.valid).toBe(false);
        expect(outcome().checkValidity()).toBe(false);
      }
    } finally {
      shot("exit");
      console.info("MIXED " + JSON.stringify({ lang, scenario, log, writes }));
    }
  });
});
