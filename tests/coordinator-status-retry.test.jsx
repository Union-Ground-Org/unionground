// #16618: Save changes on the desk, including the off-queue case window.
// Only transport and navigation are fictional. Count RPCs, not changed fields.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { catalogue } from "../src/lib/i18n.js";
import { coordinatorUpdateCase, loadCoordinatorCase, loadCoordinatorDesk, readCaseChange } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { closingNoticeText } from "../src/lib/closingNoticeText.js";

const id = "case-4230", reference = "G-4230";
const before = "2026-12-01T12:00:00Z", after = "2026-12-02T12:00:00Z", later = "2026-12-03T12:00:00Z";
const deadline = "2027-02-12", earlier = "2027-02-08";
const update = "coordinator_update_case", shorten = "coordinator_move_case_deadline_earlier";
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const form = () => document.querySelector('form[data-kept$=":coordinatorChange"]');
const fields = () => form().elements;
const link = "/m/coordinator/cases?case=" + id;
const ok = (data) => ({ data, error: null });
const available = (node) => {
  expect(node).toBeVisible();
  expect(node).toBeEnabled();
  expect(node).not.toHaveAttribute("aria-disabled", "true");
  expect(node.closest("[inert]")).toBeNull();
};
const enter = (name, value) => {
  const field = fields()[name];
  available(field);
  expect(field.readOnly).not.toBe(true);
  fireEvent.change(field, { target: { value } });
  expect(field).toHaveValue(value);
};
async function click(node) {
  available(node);
  await act(async () => { fireEvent.click(node); });
  await settle();
}
afterEach(() => {
  cleanup();
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

function desk(lang, initial) {
  const t = catalogue[lang];
  const row = { id, user_id: "m", reference, title: "Schedule", chapter_id: "ch", organization_id: "org",
    case_type: "Pay", step: "Step 2", articles: "Art. 2", status: initial, deadline, updated_at: before };
  const log = [], writes = [];
  const notices = vi.fn(), keeperNotices = vi.fn();
  const state = { row, log, writes, notices, keeperNotices, phase: "open", lose: true, commit: true };
  const client = {
    async rpc(name, args) {
      if (name === "list_coordinator_cases") {
        const item = state.stale || row;
        log.push([state.phase, "queue", item.status, item.updated_at]);
        return ok(item.status === "active" ? [{ ...item }] : []);
      }
      if (name === "get_coordinator_kpis") return ok({});
      if (["list_case_latest_updates", "list_vp_case_reviews"].includes(name)) return ok([]);
      // Today's database does not know the form that takes the case's version (#16618).
      if (args && "p_expected_updated_at" in args) return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
      writes.push([name, args]);
      if (![update, shorten].includes(name)) throw new Error(name);
      const first = writes.length === 1;
      // A different writer can move the case after the preflight read.
      if (!first && state.race) Object.assign(row, { status: state.race, updated_at: later });
      if (!first || state.commit) {
        row.status = args.p_status ?? row.status;
        row.deadline = args.p_deadline ?? row.deadline;
        row.articles = args.p_articles ?? row.articles;
        row.updated_at = first ? after : later;
      }
      if (first && state.lose) {
        log.push([state.phase, "lost", state.code || "transport", row.status, row.updated_at]);
        if (state.code) return { data: null, error: { message: "connection lost", code: state.code }, status: 503 };
        throw new TypeError("Failed to fetch");
      }
      const answer = { id, step: row.step, deadline: row.deadline, articles: row.articles, status: row.status };
      if (state.emptyAnswer) return ok({});
      if (state.noAnswerStatus) delete answer.status;
      log.push([state.phase, "answer", answer]);
      return ok(answer);
    },
    from(table) {
      return {
        select(cols) { this.cols = cols; return this; },
        eq(key, value) { this.key = key; this.value = value; return this; },
        in() {
          if (table === "member_profiles") return ok([{ id: "m", full_name: "Lee North", initials: "LN" }]);
          if (table === "chapters") return ok([{ id: "ch", name: "Fiction" }]);
          return this;
        },
        order() { return this; },
        range() { return ok([]); },
        maybeSingle() {
          if (this.cols === "*") {
            log.push([state.phase, "window", row.status, row.updated_at]);
            return ok({ ...row });
          }
          const value = { status: row.status, deadline: row.deadline, articles: row.articles, updated_at: row.updated_at };
          if (state.missing === "status") delete value.status;
          if (state.missing === "stamp") delete value.updated_at;
          log.push([state.phase, "read", table, this.key, this.value, this.cols, state.missing || value]);
          if (state.missing === "failed") throw new TypeError("Failed to fetch");
          return ok(state.missing === "gone" ? null : value);
        },
      };
    },
  };
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, lang, options),
    loadKpis: async () => (await loadCoordinatorDesk(client, lang, { kpisOnly: true })).kpis,
    loadCoordinatorCase: (key) => loadCoordinatorCase(client, key, lang),
    readCaseChange: (key) => readCaseChange(client, key),
    updateCase: (key, changes) => coordinatorUpdateCase(client, key, changes),
    recordAccess: vi.fn(async () => ({ ok: true })),
  };
  const data = { member: { id: "c", chapterId: "ch", organizationId: "org", initials: "CP" } };
  const actor = { userId: "c", selectedOrganizationId: "org", roles: ["coordinator"], membershipStatus: "active" };
  function Visit({ away = false }) {
    const keeper = useKeeper("c:org:ch:coordinator");
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={keeperNotices}>
      {away ? <p>Messages</p> : <CoordinatorView data={data} api={api} accessActor={actor} onNotice={notices} />}
    </KeptDraftsProvider></LanguageProvider>;
  }
  window.history.replaceState({}, "", link);
  const { rerender } = render(<Visit />);
  state.open = async () => {
    await waitFor(() => expect(form()).not.toBeNull());
    await settle();
    expect(api.recordAccess).toHaveBeenCalledWith(actor, expect.objectContaining({ entityId: id, action: "viewed_case" }));
  };
  state.visitAgain = async () => {
    state.phase = "return";
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    window.history.replaceState({}, "", "/m/messages");
    rerender(<Visit away />);
    await settle();
    expect(form()).toBeNull();
    window.history.replaceState({}, "", link);
    rerender(<Visit />);
    await state.open();
  };
  state.shot = (label) => {
    const panel = form()?.closest(".gq-write");
    const shot = { label, count: writes.length, status: form()?.elements.status.value, reason: form()?.elements.reason.value,
      deadline: form()?.elements.deadline.value, articles: form()?.elements.articles?.value,
      saved: panel?.querySelector(".gq-write__saved")?.textContent, alert: panel?.querySelector("[role=alert]")?.textContent,
      notices: notices.mock.calls.map(([message]) => message), keeper: keeperNotices.mock.calls.map(([message]) => message) };
    log.push(shot);
    return shot;
  };
  state.save = async (phase, confirm = false) => {
    state.phase = phase;
    state.shot("before " + phase);
    const count = writes.length;
    expect(form().checkValidity()).toBe(true);
    await click(within(form()).getByRole("button", { name: t["coordinator.saveChanges"] }));
    if (confirm) {
      const question = screen.getByRole("dialog", { name: t["caseCorrection.earlierTitle"] });
      expect(writes).toHaveLength(count);
      expect(question).toHaveTextContent(lang === "en" ? "Feb 12, 2027 to Feb 8, 2027" : "12 feb 2027 al 8 feb 2027");
      log.push([phase, "confirm", question.textContent]);
      await click(within(question).getByRole("button", { name: lang === "en" ? /^Move it to / : /^Moverlo al / }));
    }
    return state.shot("after " + phase);
  };
  return state;
}

describe.each(["en", "es"])("direct case status %s", (lang) => {
  const t = catalogue[lang];
  const closed = `${t["coordinator.closedCaseSaved"].replace("{reference}", reference)} ${closingNoticeText(lang, null)}`;
  const closeReason = lang === "en" ? "Schedule corrected" : "Horario corregido";
  const reopenReason = lang === "en" ? "Another shift disputed" : "Otro turno en disputa";
  const change = (status, reason) => [update, { p_case_id: id, p_step: null, p_reason: reason, p_status: status }];
  const hold = (shot, status, reason) => {
    expect.soft(shot.notices).not.toContain(closed);
    expect.soft(shot.saved).toBeUndefined();
    expect.soft(shot.alert).toBeTruthy();
    expect.soft(shot.reason).toBe(reason);
    expect.soft(shot.status).toBe(status);
  };

  it.each([
    "close matched", "reopen matched", "close menu", "reopen menu", "close stale menu",
    "colleague matched", "colleague untouched",
    "close race", "reopen race", "close unchanged", "reopen unchanged",
    "close changed back", "reopen changed back", "close changed back menu", "08006 changed back",
    "close changed back repeat", "reopen changed back repeat", "match without stamp", "match same stamp",
    "missing stamp", "missing initial stamp", "missing status", "failed read", "gone row",
    "new earlier", "new earlier race", "new earlier missing answer race", "earlier matched", "earlier conflict",
    "new earlier menu", "new later", "new later race",
    "later intentional reopen",
  ])("%s", async (scenario) => {
    const reopening = scenario.startsWith("reopen");
    const initial = reopening ? "resolved" : "active", target = reopening ? "active" : "resolved";
    const reason = reopening ? reopenReason : closeReason;
    const s = desk(lang, initial);
    const { row, writes, log, save } = s;
    const first = change(target, reason);
    const mixed = scenario === "earlier matched";
    const earlierOnly = { p_case_id: id, p_deadline: earlier, p_expected_deadline: deadline, p_reason: reason };
    const firstWrite = mixed ? [shorten, { ...earlierOnly, p_status: target }] : first;
    const direct = scenario === "later intentional reopen";
    s.lose = !direct;
    s.commit = !scenario.endsWith("unchanged") && scenario !== "colleague matched";
    if (scenario === "08006 changed back") s.code = "08006";
    if (scenario === "missing initial stamp") s.missing = "stamp";
    try {
      await s.open();
      expect(fields().status).toHaveValue(initial);
      if (scenario === "close stale menu") s.stale = { ...row };
      enter("status", target);
      enter("reason", reason);
      if (mixed) enter("deadline", earlier);
      const a = await save("first", mixed);
      expect(writes).toEqual([firstWrite]);
      expect(log).toContainEqual(["first", "read", "member_cases", "id", id, "status,deadline,articles,updated_at", expect.anything()]);
      if (direct) {
        expect(a.notices).toEqual([closed]);
        expect(a.reason).toBeUndefined();
        await act(async () => { await s.notices.mock.calls[0][1].run(); });
        await s.open();
        expect(fields().status).toHaveValue("resolved");
        expect(fields().reason).toHaveValue("");
        enter("status", "active");
        enter("reason", reopenReason);
        const b = await save("deliberate");
        expect(writes).toEqual([first, change("active", reopenReason)]);
        expect(row.status).toBe("active");
        expect(b).toMatchObject({ notices: [closed], status: "active", reason: "" });
        return;
      }
      hold(a, target, reason);
      if (scenario.includes("changed back") || scenario.startsWith("missing")) {
        Object.assign(row, { status: initial, updated_at: later });
      }
      if (scenario === "colleague matched") Object.assign(row, { status: target, updated_at: after });
      if (scenario === "match same stamp") row.updated_at = before;
      if (scenario.startsWith("colleague")) Object.assign(row, { articles: "Art. 7", updated_at: later });
      if (scenario.endsWith("menu")) {
        await s.visitAgain();
        s.stale = null;
        s.shot("restored");
        expect(fields().reason).toHaveValue(reason);
        expect(fields().status).toHaveValue(target);
      }
      expect(writes).toEqual([firstWrite]);
      if (scenario.endsWith("race")) s.race = initial;
      s.noAnswerStatus = scenario === "new earlier missing answer race";
      s.missing = { "missing status": "status", "missing stamp": "stamp", "match without stamp": "stamp",
        "failed read": "failed", "gone row": "gone" }[scenario];
      const addEarlier = scenario.startsWith("new earlier") || scenario === "earlier conflict";
      if (addEarlier) enter("deadline", earlier);
      if (scenario.startsWith("new later")) enter("deadline", "2027-02-20");
      if (scenario === "earlier conflict") Object.assign(row, { deadline: "2027-02-16", updated_at: later });
      const b = await save("retry", addEarlier || mixed);
      expect(log).toContainEqual(["retry", "read", "member_cases", "id", id, "status,deadline,articles,updated_at", expect.anything()]);
      if (scenario.endsWith("unchanged")) {
        expect(writes).toEqual([first, first]);
        expect(row.status).toBe(target);
        expect(b.notices).toEqual(reopening ? [] : [closed]);
        if (reopening) expect(b.reason).toBe("");
        return;
      }
      if (scenario.startsWith("new ")) {
        const date = addEarlier ? earlier : "2027-02-20";
        const delta = addEarlier ? [shorten, earlierOnly] : [update, { p_case_id: id, p_reason: reason, p_step: null, p_deadline: date }];
        expect(writes).toEqual([first, delta]);
        expect(row.deadline).toBe(date);
        if (scenario.endsWith("race")) {
          expect(row.status).toBe("active");
          hold(b, target, reason);
          expect.soft(b.deadline).toBe(date);
        } else {
          expect(row.status).toBe("resolved");
          if (scenario.endsWith("menu")) expect(b).toMatchObject({ reason: "", status: "resolved", saved: t["coordinator.writeSaved"] });
          else expect(b.notices).toEqual([closed]);
        }
        return;
      }
      expect.soft(writes).toEqual([firstWrite]);
      if (scenario.includes("changed back") || scenario.startsWith("missing") || s.missing || scenario === "match same stamp" || scenario.endsWith("conflict")
        || (scenario.endsWith("race") && row.status !== target)) {
        hold(b, target, reason);
        if (scenario === "earlier conflict") expect(b.deadline).toBe(earlier);
      }
      if (scenario.endsWith("repeat")) {
        // No new selection or reason after the ambiguous changed-back warning.
        const again = await save("unchanged third press");
        expect.soft(writes).toEqual([firstWrite]);
        expect.soft(row.status).toBe(initial);
        hold(again, target, reason);
      }
      if (scenario.startsWith("colleague")) expect(row.articles).toBe("Art. 7");
      if (row.status === "active") expect.soft(b.notices).not.toContain(closed);
    } finally {
      console.info("STATUS_TRACE " + JSON.stringify({ lang, scenario, log, writes, final: row.status }));
    }
  });
});

describe.each(["en", "es"])("retained status %s", (lang) => {
  const reason = lang === "en" ? "Schedule corrected" : "Horario corregido";
  const fresh = lang === "en" ? "New dispute" : "Nueva disputa";
  const held = (shot) => {
    expect(shot).toMatchObject({ status: "resolved", reason, notices: [] });
    expect(shot.alert).toBeTruthy();
    expect(shot.saved).toBeUndefined();
  };

  it("holds a matched status over a second menu return after a reversal", async () => {
    const s = desk(lang, "active");
    await s.open();
    enter("status", "resolved");
    enter("reason", reason);
    held(await s.save("lost"));
    await s.visitAgain();
    held(await s.save("match"));
    Object.assign(s.row, { status: "active", updated_at: later });
    await s.visitAgain();
    expect(fields().status).toHaveValue("resolved");
    held(await s.save("reversal"));
    held(await s.save("again"));
    expect(s.writes).toHaveLength(1);
    expect(s.row.status).toBe("active");
  });

  it.each(["missing status", "empty object"])("does not claim closure on a direct reply: %s", async (reply) => {
    const s = desk(lang, "active");
    s.lose = false;
    s.emptyAnswer = reply === "empty object";
    s.noAnswerStatus = reply === "missing status";
    await s.open();
    enter("status", "resolved");
    enter("reason", reason);
    held(await s.save("malformed"));
    held(await s.save("check"));
    expect(s.writes).toHaveLength(1);
  });

  it("keeps the unresolved choice after a deadline-only reply contradicts a restored close", async () => {
    const s = desk(lang, "active");
    await s.open();
    enter("status", "resolved");
    enter("reason", reason);
    held(await s.save("lost"));
    await s.visitAgain();
    enter("deadline", earlier);
    s.race = "active";
    held(await s.save("deadline", true));
    await s.visitAgain();
    held(await s.save("check"));
    expect(s.writes).toHaveLength(2);
    expect(s.writes[1]).toEqual([shorten, { p_case_id: id, p_deadline: earlier, p_expected_deadline: deadline, p_reason: reason }]);
    expect(s.row.status).toBe("active");
  });

  it("allows a new reopen after an unanswered close already matches", async () => {
    const s = desk(lang, "active");
    await s.open();
    enter("status", "resolved");
    enter("reason", reason);
    held(await s.save("lost"));
    held(await s.save("match"));
    enter("status", "active");
    enter("reason", fresh);
    const answer = await s.save("new choice");
    expect(s.writes).toHaveLength(2);
    expect(s.writes[1]).toEqual([update, { p_case_id: id, p_step: null, p_status: "active", p_reason: fresh }]);
    expect(answer).toMatchObject({ reason: "", notices: [], status: "active", saved: `${catalogue[lang]["coordinator.writeSaved"]} ${closingNoticeText(lang, null)}` });
  });
});
