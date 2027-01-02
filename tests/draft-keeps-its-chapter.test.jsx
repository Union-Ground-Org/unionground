// BUG-UNIONGROUND-WEB-DRAFT-CHAPTER-CHANGES-WITH-CHOICES-20261228: what is
// typed for one chapter is never sent to another because the list of chapters
// changed. The first word fixes the chapter shown; a chapter that is gone
// blocks the save until the person chooses, also when it comes back. Every
// check reads the arguments of the mocked call. Fictional names only.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { ChapterUnitsCard } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t as translate } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { AdminView } from "../src/views/AdminView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const A = { id: "ch-a", name: "Alder" }, B = { id: "ch-b", name: "Birch" }, C = { id: "ch-c", name: "Cedar" };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const type = (node, value) => fireEvent.change(node, { target: { value } });
const send = async (node) => { await act(async () => { fireEvent.submit(node.closest("form")); }); await settle(); };
const values = (select) => [...select.options].filter((option) => !option.disabled).map((option) => option.value);
const clock = { ready: true, readFailed: false, zones: { released: true, organization: { timeZone: "America/New_York" }, chapters: [
  { chapterId: "ch-a", timeZone: "America/Chicago" }, { chapterId: "ch-b", timeZone: "America/Los_Angeles" }, { chapterId: "ch-c", timeZone: "America/Denver" }] } };

const gate = () => { let open; const wait = new Promise((yes, no) => { open = { yes, no }; }); return { wait, ...open }; };
const press = async (node) => { await act(async () => { fireEvent.click(node); }); };

beforeEach(() => window.history.replaceState({}, "", "/m/campaigns"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe.each(["en", "es"])("a draft keeps its campaign (%s)", (lang) => {
  const s = (key, vars) => translate(lang, key, vars);
  let keeper;
  function App({ scope = "one", children }) {
    keeper = useKeeper(scope);
    return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></GroupTimeZonesProvider></LanguageProvider>;
  }
  const page = (node) => <App><div key="page">{node}</div></App>;
  const away = <App><p>Messages</p></App>;
  const times = (key) => screen.queryAllByRole("alert").filter((node) => node.textContent.includes(s(key))).length;
  const told = (key) => times(key) > 0;

  describe.each(["president", "advisor"])("an invitation (%s)", (mode) => {
    const gone = mode === "advisor" ? "advisor.inviteChapterGone" : "admin.inviteChapterGone";
    async function desk({ chapters = [A, B], open = A, units = [], items = [], ...rest } = {}) {
      const state = { chapters, open, units, items, failure: null };
      const api = {
        load: async () => { if (state.failure) throw state.failure; return { chapter: state.open, chapters: state.chapters.map((chapter) => ({ grantsAccess: true, ...chapter })), items: state.items }; },
        inviteMember: vi.fn(async () => ({ accepted: true })), listUnits: async () => state.units, ...rest,
      };
      const { rerender } = render(page(<PresidentInvitations api={api} mode={mode} />));
      const chapter = () => screen.queryByLabelText(s("admin.inviteChapter"));
      const name = () => screen.queryByLabelText(s("admin.inviteName"));
      await settle();
      const fill = () => { type(name(), "Fictional Mira"); type(screen.getByLabelText(s("admin.inviteEmail")), "mira@example.test"); };
      const leave = () => rerender(away);
      // A rebuilt api reads the list again, as a new session read does.
      const reread = async () => { rerender(page(<PresidentInvitations api={{ ...api }} mode={mode} />)); await settle(); };
      return { state, api, chapter, name, fill, leave, reread };
    }
    const sent = (api) => api.inviteMember.mock.calls.map(([call]) => [call.chapterId, call.fullName, call.email, call.initialRole, call.unitId]);
    const mira = (id, role = null, unit = undefined) => [id, "Fictional Mira", "mira@example.test", role, unit];

    it.each([["the same", [A, B]], ["a reversed", [B, A]]])("goes to the chapter picked, with %s list", async (_, after) => {
      const { state, api, chapter, name, fill, leave, reread } = await desk();
      type(chapter(), B.id); fill();
      leave(); state.chapters = after; await reread();
      expect(chapter()).toHaveValue(B.id);
      await send(name());
      expect(sent(api)).toEqual([mira(B.id)]);
      expect(told(gone)).toBe(false);
    });
    it("goes to the chapter shown when nobody picked one, after the list was reversed", async () => {
      const { state, api, chapter, name, fill, leave, reread } = await desk({ open: null });
      expect(chapter()).toHaveValue(A.id);
      fill();
      state.chapters = [B, A]; await reread(); leave(); await reread();
      expect(chapter()).toHaveValue(A.id);
      await send(name());
      expect(sent(api)).toEqual([mira(A.id)]);
    });
    it.each([["while away", true, [A]], ["while away, two others left", true, [A, C]], ["on screen", false, [A]]])("is not sent when its campaign goes %s, and stays blocked when it returns", async (_, leaves, after) => {
      const { state, api, chapter, name, fill, leave, reread } = await desk();
      type(chapter(), B.id); fill();
      if (leaves) leave();
      state.chapters = after; await reread();
      await send(name());
      expect(sent(api)).toEqual([]);
      expect(name()).toHaveValue("Fictional Mira");
      expect(told(gone)).toBe(true);
      expect(chapter()).toHaveValue("");
      expect(values(chapter())).toEqual(after.map((item) => item.id));
      state.chapters = [A, B]; await reread();
      await send(name());
      leave(); await reread();
      await send(name());
      expect(sent(api)).toEqual([]);
      expect(chapter()).toHaveValue("");
      type(chapter(), A.id);
      expect(told(gone)).toBe(false);
      await send(name());
      expect(sent(api)).toEqual([mira(A.id)]);
      expect(name()).toHaveValue("");
    });
    it("is not sent when the chapter nobody picked goes", async () => {
      const { state, api, name, fill, reread } = await desk();
      fill();
      state.open = null; state.chapters = [B]; await reread();
      await send(name());
      expect(sent(api)).toEqual([]);
      expect(told(gone)).toBe(true);
    });
    it.each([["no chapter is left", (state) => { state.chapters = []; }], ["the read is refused", (state) => { state.failure = Object.assign(new Error("admin role required"), { code: "42501" }); }]])("says so when %s, and is not revived", async (_, lose) => {
      const { state, api, chapter, name, fill, reread } = await desk();
      type(chapter(), B.id); fill();
      lose(state); await reread();
      expect(name()).toBeNull();
      expect(told("admin.inviteNoChapterLeft")).toBe(true);
      state.failure = null; state.chapters = [A, B]; await reread();
      expect(name()).toHaveValue("Fictional Mira");
      expect(chapter()).toHaveValue("");
      await send(name());
      expect(sent(api)).toEqual([]);
    });
    it("keeps its campaign over a read that only failed", async () => {
      const { state, api, chapter, name, fill, reread } = await desk();
      type(chapter(), B.id); fill();
      state.failure = new Error("network"); await reread();
      state.failure = null; await reread();
      expect(chapter()).toHaveValue(B.id);
      await send(name());
      expect(sent(api)).toEqual([mira(B.id)]);
    });

    const old = { id: "i-1", chapterId: A.id, chapterName: "Alder", kind: "provision", status: "delivery_failed", fullName: "Fictional Ora", normalizedEmail: "ora@example.test", createdAt: "2026-12-20T12:00:00Z", expiresAt: "2099-02-20T12:00:00Z" };
    describe.each(["resend", "revoke"])("first typed while a %s runs", (kind) => {
      async function running() {
        const running = gate();
        const view = await desk({ open: null, items: [old], [kind === "resend" ? "resendInvitation" : "revokeInvitation"]: () => running.wait });
        const button = (key) => screen.getAllByRole("button").find((node) => node.textContent.startsWith(s(key)));
        await press(button(kind === "resend" ? "admin.invitationResend" : "admin.invitationRevoke"));
        if (kind === "revoke") await press(button("admin.invitationRevokeYes"));
        expect(view.chapter()).toHaveValue(A.id);
        view.fill();
        return { ...view, end: async (after) => { view.state.chapters = after; running.yes({}); await settle(); } };
      }
      it("goes to the chapter shown then, when the list comes back reversed", async () => {
        const { api, chapter, name, end } = await running();
        await end([B, A]);
        expect(chapter()).toHaveValue(A.id);
        await send(name());
        expect(sent(api)).toEqual([mira(A.id)]);
      });
      it("is not sent when that chapter does not come back", async () => {
        const { api, name, end, state, reread } = await running();
        await end([B]);
        await send(name());
        expect(sent(api)).toEqual([]);
        expect(times(gone)).toBe(1);
        state.chapters = [A, B]; await reread(); await send(name());
        expect(sent(api)).toEqual([]);
      });
    });
    it.each([false, true])("asks again after a refused send when the chapter returns (remount: %s)", async (remount) => {
      const running = gate();
      const { state, api, chapter, name, fill, leave, reread } = await desk({ inviteMember: vi.fn(() => running.wait) });
      type(chapter(), B.id); fill();
      const role = () => screen.getByLabelText(s("admin.inviteRole"));
      if (mode === "advisor") type(role(), "coordinator");
      await act(async () => { fireEvent.submit(name().closest("form")); });
      leave(); state.chapters = [A]; await reread();
      if (remount) leave();
      state.chapters = [A, B]; await reread();
      await act(async () => { running.no(new Error("refused")); }); await settle();
      expect(name()).toHaveValue("Fictional Mira");
      await send(name());
      expect(sent(api)).toEqual([mira(B.id, mode === "advisor" ? "coordinator" : null)]);
      expect(chapter()).toHaveValue("");
      expect(told(gone)).toBe(true);
      if (mode === "advisor") {
        type(chapter(), B.id); await send(name());
        expect(role()).toHaveValue("choose");
        expect(sent(api)).toHaveLength(1);
      }
    });
    it("retains a campaign deliberately renewed before refusal across a menu return", async () => {
      const running = gate();
      const { state, api, chapter, name, fill, leave, reread } = await desk({
        inviteMember: vi.fn().mockReturnValueOnce(running.wait).mockResolvedValue({ accepted: true }),
      });
      fill(); await send(name());
      state.chapters = [B]; await reread();
      state.chapters = [A, B]; await reread();
      type(chapter(), B.id); type(chapter(), A.id);
      leave(); await reread();
      await act(async () => { running.no(new Error("refused")); }); await settle();
      expect(sent(api)).toEqual([mira(A.id)]);
      await send(name());
      expect(sent(api)).toEqual([mira(A.id), mira(A.id)]);
      expect(name()).toHaveValue("");
    });
    describe.each(["stay", "menu return"])("accepted invitation (%s)", (visit) => {
      const fields = ["unchanged", "name", "email", "locale", "chapter", ...(mode === "advisor" ? ["role", "unit"] : [])];
      it.each(fields)("clears only submitted values; later edit: %s", async (edit) => {
        const running = gate();
        const units = ["day", "night"].map((id) => ({ id, name: id, chapterId: A.id }));
        const { state, api, chapter, name, fill, leave, reread } = await desk({ units, inviteMember: vi.fn(() => running.wait) });
        const field = (key) => screen.getByLabelText(s(key));
        const otherLanguage = lang === "en" ? "es" : "en";
        fill();
        if (edit === "unit") {
          type(field("admin.inviteRole"), "steward");
          type(field("access.unit"), "day");
        }
        await send(name());
        if (edit === "unchanged") {
          // Replacing an automatic pick with an explicit one changes no sent value.
          state.chapters = [B]; await reread();
          state.chapters = [A, B]; await reread();
          type(chapter(), B.id); type(chapter(), A.id);
        }
        if (edit === "name") type(name(), "Fictional Mira ");
        if (edit === "email") type(field("admin.inviteEmail"), "later@example.test");
        if (edit === "locale") type(field("admin.inviteLanguage"), otherLanguage);
        if (edit === "chapter") type(chapter(), B.id);
        if (edit === "role") type(field("admin.inviteRole"), "coordinator");
        if (edit === "unit") type(field("access.unit"), "night");
        if (visit === "menu return") { leave(); await reread(); }
        await act(async () => { running.yes({ accepted: true }); }); await settle();
        expect(sent(api)).toEqual([edit === "unit" ? mira(A.id, "steward", "day") : mira(A.id)]);
        expect(api.inviteMember.mock.calls[0][0].locale).toBe(lang);
        const cleared = edit === "unchanged";
        expect(name()).toHaveValue(cleared ? "" : edit === "name" ? "Fictional Mira " : "Fictional Mira");
        expect(field("admin.inviteEmail")).toHaveValue(cleared ? "" : edit === "email" ? "later@example.test" : "mira@example.test");
        expect(field("admin.inviteLanguage")).toHaveValue(edit === "locale" ? otherLanguage : lang);
        expect(chapter()).toHaveValue(edit === "chapter" ? B.id : A.id);
        if (mode === "advisor") expect(field("admin.inviteRole")).toHaveValue(edit === "role" ? "coordinator" : edit === "unit" ? "steward" : "");
        if (edit === "unit") expect(field("access.unit")).toHaveValue("night");
        expect(told(gone)).toBe(false);
      });
    });
    it("clears the draft after an accepted send across two menu returns", async () => {
      const running = gate();
      const { state, api, chapter, name, fill, leave, reread } = await desk({ inviteMember: vi.fn(() => running.wait) });
      type(chapter(), B.id); fill();
      await act(async () => { fireEvent.submit(name().closest("form")); });
      leave(); state.chapters = [A]; await reread();
      leave(); state.chapters = [A, B]; await reread();
      await act(async () => { running.yes({ accepted: true }); }); await settle();
      expect(sent(api)).toEqual([mira(B.id)]);
      expect(name()).toHaveValue("");
      expect(told(gone)).toBe(false);
    });
    it.each([false, true])("after erasing all words and reversing the list, keeps only a deliberate pick: %s", async (picked) => {
      const { state, api, chapter, name, fill, reread } = await desk({ open: null });
      if (picked) { type(chapter(), B.id); type(chapter(), A.id); }
      fill(); type(name(), ""); type(screen.getByLabelText(s("admin.inviteEmail")), "");
      state.chapters = [B, A]; await reread();
      const expected = picked ? A.id : B.id;
      expect(chapter()).toHaveValue(expected);
      fill(); await send(name());
      expect(sent(api)).toEqual([mira(expected)]);
    });
    it("follows the list again once the words are taken out", async () => {
      const { state, chapter, name, fill, reread } = await desk({ open: null });
      fill(); state.chapters = [B, C]; await reread();
      expect(told(gone)).toBe(true);
      type(name(), ""); type(screen.getByLabelText(s("admin.inviteEmail")), ""); await settle();
      expect(told(gone)).toBe(false);
      expect(chapter()).toHaveValue(B.id);
    });

    if (mode === "advisor") {
      const units = [{ id: "u-a", chapterId: A.id, name: "Day" }, { id: "u-b", chapterId: B.id, name: "Night" }];
      const role = () => screen.getByLabelText(s("admin.inviteRole"));
      const unit = () => screen.queryByLabelText(s("access.unit"));
      it.each(["role", "unit"])("retains an explicitly renewed %s across a menu return and refused send", async (field) => {
        const running = gate();
        const available = [...units, { id: "more", chapterId: A.id, name: "Evening" }];
        const { state, api, name, fill, leave, reread } = await desk({
          units: available, inviteMember: vi.fn().mockReturnValueOnce(running.wait).mockResolvedValue({ accepted: true }),
        });
        const byUnit = field === "unit";
        const access = byUnit ? "steward" : "coordinator";
        fill(); type(role(), access);
        if (byUnit) type(unit(), "u-a");
        await send(name());
        if (byUnit) state.units = [];
        else state.chapters = [{ ...A, grantsAccess: false, grantableRoles: [] }, B];
        await reread();
        state.chapters = [A, B]; state.units = available; await reread();
        if (byUnit) { type(unit(), "more"); type(unit(), "u-a"); }
        else { type(role(), ""); type(role(), access); }
        leave(); await reread();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        const original = mira(A.id, access, byUnit ? "u-a" : undefined);
        expect(sent(api)).toEqual([original]);
        await send(name());
        expect(sent(api)).toEqual([original, original]);
        expect(name()).toHaveValue("");
      });
      it.each(["empty", "other campaign", "failed", "loading", "unchanged"])("checks the committee member unit independently of a failed invitation read: %s", async (result) => {
        const pending = gate(), reading = gate();
        const listUnits = vi.fn(async () => units);
        const { state, api, name, fill, reread } = await desk({
          listUnits, inviteMember: vi.fn().mockReturnValueOnce(pending.wait).mockResolvedValue({ accepted: true }),
        });
        fill(); type(role(), "steward"); type(unit(), "u-a");
        await send(name());
        state.failure = new Error("network");
        if (result === "empty") listUnits.mockResolvedValueOnce([]);
        if (result === "other campaign") listUnits.mockResolvedValueOnce([{ ...units[0], chapterId: B.id }]);
        if (result === "failed") listUnits.mockRejectedValueOnce(new Error("network"));
        if (result === "loading") listUnits.mockReturnValueOnce(reading.wait);
        await reread();
        await act(async () => { pending.no(new Error("refused")); }); await settle();
        if (result === "loading") await act(async () => { reading.yes(units); });
        state.failure = null; await reread();
        const original = mira(A.id, "steward", "u-a");
        await send(name());
        if (result === "empty" || result === "other campaign") {
          expect(sent(api)).toEqual([original]);
          expect(unit()).toHaveValue("");
          expect(told("advisor.inviteUnitHelp")).toBe(true);
          type(unit(), "u-a"); await send(name());
        }
        expect(sent(api)).toEqual([original, original]);
      });
      it.each(["before refusal", "after refusal", "unchanged list"])("requires new starting access only when replacing a lost chapter during send: %s", async (choice) => {
        const pending = gate();
        const { state, api, chapter, name, fill, reread } = await desk({
          inviteMember: vi.fn().mockReturnValueOnce(pending.wait).mockResolvedValue({ accepted: true }),
        });
        fill(); type(role(), "coordinator"); await send(name());
        if (choice === "before refusal") {
          // A withdrawal in A must not cancel a new, explicit choice in B.
          state.chapters = [{ ...A, grantsAccess: false, grantableRoles: [] }, B];
          await reread();
        }
        if (choice !== "unchanged list") state.chapters = [B];
        await reread();
        type(chapter(), B.id);
        if (choice === "before refusal") {
          expect(role()).toHaveValue("choose");
          type(role(), "coordinator");
        }
        await act(async () => { pending.no(new Error("refused")); }); await settle();
        state.chapters = [A, B]; await reread();
        await send(name());
        if (choice === "after refusal") {
          expect(sent(api)).toEqual([mira(A.id, "coordinator")]);
          expect(told("advisor.inviteRoleGone")).toBe(true);
          type(role(), "coordinator"); await send(name());
        }
        expect(sent(api)).toEqual([mira(A.id, "coordinator"), mira(B.id, "coordinator")]);
      });
      it.each(["coordinator", "steward"])("requires a fresh choice after a refused send restores %s access or its unit", async (access) => {
        const running = gate();
        const { state, api, name, fill, reread, leave } = await desk({ units, inviteMember: vi.fn().mockReturnValueOnce(running.wait).mockResolvedValue({ accepted: true }) });
        const steward = access === "steward";
        fill(); type(role(), access);
        if (steward) type(unit(), "u-a");
        await act(async () => { fireEvent.submit(name().closest("form")); });
        if (steward) state.units = [units[1]];
        else state.chapters = [{ ...A, grantsAccess: false, grantableRoles: ["advisor", "steward"] }, B];
        await reread();
        if (steward) { expect(unit()).toHaveValue(""); leave(); }
        else expect(told("advisor.inviteRoleGone")).toBe(true);
        state.chapters = [A, B]; state.units = units; await reread();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        await send(name());
        const original = mira(A.id, access, steward ? "u-a" : undefined);
        expect(sent(api)).toEqual([original]);
        expect(name()).toHaveValue("Fictional Mira");
        expect(told(steward ? "advisor.inviteUnitHelp" : "advisor.inviteRoleGone")).toBe(true);
        if (steward) type(unit(), "u-a");
        else type(role(), access);
        await send(name());
        expect(sent(api)).toEqual([original, original]);
        expect(name()).toHaveValue("");
      });
      it("carries no role or unit to another chapter, or back", async () => {
        const { state, api, chapter, name, fill, reread } = await desk({ units });
        type(chapter(), B.id); fill(); type(role(), "steward"); type(unit(), "u-b");
        state.chapters = [A]; await reread();
        state.chapters = [A, B]; await reread();
        await send(name());
        expect(sent(api)).toEqual([]);
        // One thing is asked at a time.
        expect([times(gone), times("advisor.inviteRoleGone")]).toEqual([1, 0]);
        expect(role()).toBeDisabled();
        type(chapter(), B.id);
        expect([times(gone), times("advisor.inviteRoleGone")]).toEqual([0, 1]);
        expect(unit()).toBeNull();
        await send(name());
        expect(sent(api)).toEqual([]);
        type(role(), "");
        expect(told("advisor.inviteRoleGone")).toBe(false);
        await send(name());
        expect(sent(api)).toEqual([mira(B.id)]);
      });
      it("asks for the starting access again in the chapter chosen after a lost one, also where it is offered", async () => {
        const { state, api, chapter, name, fill, reread } = await desk({ units });
        type(chapter(), B.id); fill(); type(role(), "coordinator");
        state.chapters = [A]; await reread();
        type(chapter(), A.id); await send(name());
        expect(sent(api)).toEqual([]);
        expect(told("advisor.inviteRoleGone")).toBe(true);
        type(role(), "steward"); await send(name());
        expect(sent(api)).toEqual([]);
        type(unit(), "u-a"); await send(name());
        expect(sent(api)).toEqual([mira(A.id, "steward", "u-a")]);
      });
      it("is not sent as a Member after moving to a campaign that does not offer the access chosen, or back", async () => {
        const { api, chapter, name, fill } = await desk({ chapters: [{ ...A, grantsAccess: false, grantableRoles: [] }, B] });
        type(chapter(), B.id); fill(); type(role(), "coordinator");
        for (const id of [A.id, B.id, A.id]) {
          type(chapter(), id); await send(name());
          expect(told("advisor.inviteRoleGone")).toBe(true);
        }
        expect(sent(api)).toEqual([]);
        type(role(), ""); await send(name());
        expect(sent(api)).toEqual([mira(A.id)]);
      });
      it("keeps a starting access chosen before any word, over a menu press, until it is chosen again", async () => {
        const { state, api, chapter, name, fill, leave, reread } = await desk({ open: null });
        type(role(), "coordinator");
        state.chapters = [B]; leave(); await reread();
        expect(told(gone)).toBe(true);
        leave(); await reread();
        type(chapter(), B.id); fill(); await send(name());
        expect(sent(api)).toEqual([]);
        type(role(), "coordinator"); await send(name());
        expect(sent(api)).toEqual([mira(B.id, "coordinator")]);
      });
      it("is not sent as a Member when the starting access chosen is withdrawn", async () => {
        const { state, api, name, fill, reread } = await desk({ units });
        fill(); type(role(), "steward"); type(unit(), "u-a");
        state.chapters = [{ ...A, grantsAccess: false, grantableRoles: ["coordinator"] }, B]; await reread();
        await send(name());
        expect(sent(api)).toEqual([]);
        expect(told("advisor.inviteRoleGone")).toBe(true);
        state.chapters = [A, B]; await reread();
        await send(name());
        expect(sent(api)).toEqual([]);
        type(role(), "coordinator");
        await send(name());
        expect(sent(api)).toEqual([mira(A.id, "coordinator")]);
      });
      it("does not take back a unit that went and returned", async () => {
        const { state, api, name, fill, leave, reread } = await desk({ units });
        fill(); type(role(), "steward"); type(unit(), "u-a");
        state.units = [units[1]]; leave(); await reread();
        state.units = units; leave(); await reread();
        await send(name());
        expect(sent(api)).toEqual([]);
        expect(told("advisor.inviteUnitHelp")).toBe(true);
        type(unit(), "u-a");
        await send(name());
        expect(sent(api)).toEqual([mira(A.id, "steward", "u-a")]);
      });
    }
  });

  describe("a new unit", () => {
    async function card(over = {}) {
      const api = { listChapterUnits: async () => [], saveChapterUnit: vi.fn(async () => []), deleteChapterUnit: vi.fn(), ...over };
      const node = (chapters) => page(<ChapterUnitsCard api={api} chapters={chapters} />);
      const { rerender } = render(node([A, B]));
      const show = async (chapters) => { rerender(node(chapters)); await settle(); };
      await settle();
      const name = () => screen.queryByLabelText(s("units.name"));
      const chapter = () => screen.queryByLabelText(s("units.chapter"));
      return { api, name, chapter, show, leave: () => rerender(away) };
    }
    const sent = (api) => api.saveChapterUnit.mock.calls.map(([call]) => [call.chapterId, call.name]);

    it.each([
      ["untouched, the same list", null, [A, B], true, A.id], ["untouched, reversed while away", null, [B, A], true, A.id],
      ["untouched, reversed on screen", null, [B, A], false, A.id], ["picked, reversed while away", B.id, [A, B, C], true, B.id],
    ])("stays in its campaign: %s", async (_, pick, after, leaves, expected) => {
      const { api, name, chapter, show, leave } = await card();
      if (pick) type(chapter(), pick);
      type(name(), "Night crew");
      if (leaves) leave();
      await show(after);
      expect(chapter()).toHaveValue(expected);
      await send(name());
      expect(sent(api)).toEqual([[expected, "Night crew"]]);
    });
    it.each([["untouched", null, [B, C]], ["picked", B.id, [A, C]]])("is not saved when its campaign goes, and stays blocked when it returns: %s", async (_, pick, after) => {
      const { api, name, chapter, show, leave } = await card();
      if (pick) type(chapter(), pick);
      type(name(), "Night crew");
      leave(); await show(after);
      await send(name());
      expect(sent(api)).toEqual([]);
      expect(name()).toHaveValue("Night crew");
      expect(told("units.chapterGone")).toBe(true);
      await show([A, B, C]); leave(); await show([A, B, C]);
      expect(chapter()).toHaveValue("");
      await send(name());
      expect(sent(api)).toEqual([]);
      type(chapter(), C.id);
      expect(told("units.chapterGone")).toBe(false);
      await send(name());
      expect(sent(api)).toEqual([[C.id, "Night crew"]]);
    });
    it("says so when no chapter is left, and keeps the words", async () => {
      const { api, name, chapter, show } = await card();
      type(name(), "Night crew");
      await show([]);
      expect(told("units.chapterNoneLeft")).toBe(true);
      await show([A]);
      expect(name()).toHaveValue("Night crew");
      expect(chapter()).toHaveValue("");
      await send(name());
      expect(sent(api)).toEqual([]);
    });
    const stored = { id: "u-1", chapterId: A.id, name: "Old", kind: "unit", headcount: null };
    describe.each(["removal", "restore"])("first typed while a %s runs", (kind) => {
      async function running() {
        const running = gate();
        const view = await card(kind === "removal" ? { listChapterUnits: async () => [stored], deleteChapterUnit: () => running.wait }
          : { listArchivedChapterUnits: async () => ({ units: [stored], more: false }), restoreChapterUnit: () => running.wait });
        if (kind === "removal") {
          await press(screen.getByRole("button", { name: s("units.remove", { name: "Old" }) }));
          await press(screen.getByRole("button", { name: s("units.removeYes") }));
        } else await press(screen.getAllByRole("button").find((node) => /Old/.test(node.getAttribute("aria-label") || node.textContent)));
        expect(view.chapter()).toHaveValue(A.id);
        type(view.name(), "Night crew");
        return { ...view, end: async (after) => { await view.show(after); running.yes([]); await settle(); } };
      }
      it("stays in the chapter shown then, when the list is reversed", async () => {
        const { api, name, chapter, end } = await running();
        await end([B, A]);
        expect(chapter()).toHaveValue(A.id);
        await send(name());
        expect(sent(api)).toEqual([[A.id, "Night crew"]]);
      });
      it("is not saved when that chapter goes", async () => {
        const { api, name, end } = await running();
        await end([B]); await send(name());
        expect(sent(api)).toEqual([]);
        expect(times("units.chapterGone")).toBe(1);
      });
    });
    it("keeps its campaign over a read of the organization that only failed, and says why it waits", async () => {
      const { api, name, chapter, show, leave } = await card();
      type(name(), "Night crew");
      await show(null);
      expect(told("units.chapterNoneLeft")).toBe(false);
      expect(screen.getByText(s("units.chaptersUnknown"))).toBeInTheDocument();
      leave(); await show(null); await show([B, A]);
      expect(told("units.chapterGone")).toBe(false);
      expect(chapter()).toHaveValue(A.id);
      await send(name());
      expect(sent(api)).toEqual([[A.id, "Night crew"]]);
    });
    it.each([false, true])("asks again after a refused save when the chapter returns (remount: %s)", async (remount) => {
      const running = gate();
      const { api, name, chapter, show, leave } = await card({ saveChapterUnit: vi.fn(() => running.wait) });
      type(name(), "Night crew");
      await act(async () => { fireEvent.submit(name().closest("form")); });
      if (remount) leave();
      await show([B]);
      if (remount) leave();
      await show([A, B]);
      await act(async () => { running.no(new Error("refused")); }); await settle();
      expect(name()).toHaveValue("Night crew");
      await send(name());
      expect(sent(api)).toEqual([[A.id, "Night crew"]]);
      expect(chapter()).toHaveValue("");
      expect(told("units.chapterGone")).toBe(true);
    });
    it("retains a campaign deliberately renewed before refusal across a menu return", async () => {
      const running = gate();
      const { api, name, chapter, show, leave } = await card({
        saveChapterUnit: vi.fn().mockReturnValueOnce(running.wait).mockResolvedValue([]),
      });
      type(name(), "Night crew"); await send(name());
      await show([B]); await show([A, B]);
      type(chapter(), B.id); type(chapter(), A.id);
      leave(); await show([B, A]);
      await act(async () => { running.no(new Error("refused")); }); await settle();
      expect(sent(api)).toEqual([[A.id, "Night crew"]]);
      await send(name());
      expect(sent(api)).toEqual([[A.id, "Night crew"], [A.id, "Night crew"]]);
      expect(name()).toHaveValue("");
    });
    it("keeps the loss on remount if the save was refused while away", async () => {
      const running = gate();
      const { api, name, show, leave } = await card({ saveChapterUnit: vi.fn(() => running.wait) });
      type(name(), "Night crew");
      await act(async () => { fireEvent.submit(name().closest("form")); });
      leave(); await show([B]); leave();
      await act(async () => { running.no(new Error("refused")); }); await settle();
      await show([A, B]);
      await send(name());
      expect(sent(api)).toEqual([[A.id, "Night crew"]]);
      expect(told("units.chapterGone")).toBe(true);
    });
    it("follows the list with a blank form after a save, and once the words are taken out", async () => {
      const { api, name, chapter, show } = await card();
      type(name(), "Night crew"); await send(name());
      await show([B, C]);
      expect(chapter()).toHaveValue(B.id);
      type(name(), "Day crew"); await show([C]);
      expect(told("units.chapterGone")).toBe(true);
      type(name(), ""); await settle();
      expect(told("units.chapterGone")).toBe(false);
      expect(chapter()).toHaveValue(C.id);
      type(name(), "Day crew"); await send(name());
      expect(sent(api)).toEqual([[A.id, "Night crew"], [C.id, "Day crew"]]);
    });
    it("follows the list while nothing is typed, also after the words were taken out again", async () => {
      const { name, chapter, show } = await card();
      type(name(), "Night"); type(name(), "");
      await show([B, A]);
      expect(chapter()).toHaveValue(B.id);
      const move = new CustomEvent("sg:before-navigate", { detail: { scopeChange: true, hold: vi.fn() } });
      act(() => { window.dispatchEvent(move); });
      expect(move.detail.hold).not.toHaveBeenCalled();
    });
  });

  describe("the studio", () => {
    const opens = "2027-01-11T15:00:00.000Z", closes = "2027-01-12T15:00:00.000Z";
    async function studio({ chapterOnly = true, scope = async () => ({ chapterOnly }), chapters = [A, B] } = {}) {
      const state = { chapters };
      const base = { surveys: [], livePolls: [], pulsePrompts: [], channels: [], members: [] };
      vi.spyOn(engagementApi, "loadStaff").mockImplementation(async () => ({ ...base, chapters: state.chapters }));
      vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue({ events: [], links: [] });
      vi.spyOn(engagementApi, "loadAudienceScope").mockImplementation(scope);
      vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
      const poll = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "poll-1" });
      const survey = vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: "survey-1" });
      const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
      const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "survey-1" });
      // A new client reads the lists again while the form stays on screen.
      const node = () => page(<StaffEngagement client={{}} session={{}} />);
      const { rerender } = render(node());
      await settle();
      const press = async (key) => { fireEvent.click(screen.getByRole("button", { name: s(key) })); await settle(); };
      const leave = () => rerender(away);
      const reread = async () => { rerender(node()); await settle(); };
      return { state, poll, survey, configure, publish, press, leave, reread };
    }
    const field = (key, vars) => screen.queryByLabelText(s(key, vars));

    describe("a live poll for a campaign", () => {
      const audience = () => screen.queryAllByLabelText(s("engagement.chapter")).find((node) => node.tagName === "SELECT");
      const question = () => field("engagement.question");
      const write = () => {
        type(question(), "Move the meeting?");
        type(field("engagement.optionNumber", { number: 1 }), "Yes"); type(field("engagement.optionNumber", { number: 2 }), "No");
      };
      async function editor(options) {
        const desk = await studio(options);
        await desk.press("engagement.livePolls"); await desk.press("engagement.newPoll");
        const back = async () => { await desk.reread(); if (!question()) await desk.press("engagement.livePolls"); };
        return { ...desk, back };
      }
      const sent = (poll) => poll.mock.calls.map(([, call]) => [call.eligibility, call.chapterId, call.title]);

      it.each([["untouched, the same list", null, [A, B], A.id, true], ["untouched, reversed while away", null, [B, A], A.id, true],
        ["untouched, reversed on screen", null, [B, A], A.id, false], ["picked, reversed while away", B.id, [B, A], B.id, true]])("stays with its campaign and its times: %s", async (_, pick, after, expected, leaves) => {
        const { state, poll, leave, back } = await editor();
        if (pick) type(audience(), pick);
        // 9:00 AM in Chicago, 7:00 AM in Los Angeles.
        write(); type(field("engagement.starts"), pick ? "2027-01-11T07:00" : "2027-01-11T09:00"); type(field("engagement.closes"), pick ? "2027-01-12T07:00" : "2027-01-12T09:00");
        if (leaves) leave();
        state.chapters = after; await back();
        expect(audience()).toHaveValue(expected);
        await send(question());
        expect(sent(poll)).toEqual([["chapter", expected, "Move the meeting?"]]);
        expect(poll.mock.calls[0][1]).toMatchObject({ opensAt: opens, closesAt: closes });
      });
      it.each([["untouched", null, [B, C]], ["picked", B.id, [A, C]]])("is not saved when its campaign goes, and stays blocked when it returns: %s", async (_, pick, after) => {
        const { state, poll, leave, back } = await editor();
        if (pick) type(audience(), pick);
        write(); leave(); state.chapters = after; await back();
        await send(question()); await send(question());
        expect(sent(poll)).toEqual([]);
        expect(question()).toHaveValue("Move the meeting?");
        expect(times("engagement.pollChapterGone")).toBe(1);
        state.chapters = [A, B, C]; await back(); leave(); await back();
        await send(question());
        expect(sent(poll)).toEqual([]);
        type(audience(), C.id);
        expect(told("engagement.pollChapterGone")).toBe(false);
        await send(question());
        expect(sent(poll)).toEqual([["chapter", C.id, "Move the meeting?"]]);
      });
      it("written for the whole organization is not narrowed to a campaign nobody chose", async () => {
        let answer;
        const { poll } = await editor({ scope: () => new Promise((resolve) => { answer = resolve; }) });
        write();
        await act(async () => { answer({ chapterOnly: true }); }); await settle();
        await send(question());
        expect(sent(poll)).toEqual([]);
        expect(told("engagement.pollChapterGone")).toBe(true);
        type(audience(), B.id);
        await send(question());
        expect(sent(poll)).toEqual([["chapter", B.id, "Move the meeting?"]]);
      });
      // Without a chapter the server takes the sender's own, which this form never named.
      it("is not saved while no chapter is listed, and says so", async () => {
        const { state, poll, back } = await editor();
        state.chapters = []; await back();
        write(); await send(question());
        expect(sent(poll)).toEqual([]);
        expect(told("engagement.pollChapterRequired")).toBe(true);
      });
      it.each([["for a campaign", {}], ["for the whole organization, before the scope answered", { scope: true }]])("written %s while no chapter was listed waits for a choice when the list arrives", async (_, late) => {
        let answer;
        const { state, poll, leave, back } = await editor({ chapters: [], ...(late.scope && { scope: () => new Promise((resolve) => { answer = resolve; }) }) });
        write();
        if (answer) { await act(async () => { answer({ chapterOnly: true }); }); await settle(); }
        await send(question());
        expect([times("engagement.pollChapterRequired"), told("engagement.pollChapterGone")]).toEqual([1, false]);
        leave(); state.chapters = [A, B]; await back();
        expect(audience()).toHaveValue("");
        await send(question());
        expect(sent(poll)).toEqual([]);
        expect(times("engagement.pollChapterGone")).toBe(1);
        type(audience(), B.id); await send(question());
        expect(sent(poll)).toEqual([["chapter", B.id, "Move the meeting?"]]);
      });
      it("keeps the instants of its times without a campaign, says so, and shows them on the next chapter's clock", async () => {
        const { state, poll, leave, back } = await editor();
        type(audience(), B.id); write();
        type(field("engagement.starts"), "2027-01-11T07:00"); type(field("engagement.closes"), "2027-01-12T07:00");
        expect(screen.queryByText(s("engagement.timesKept"))).toBeNull();
        state.chapters = [A, C]; leave(); await back();
        expect(screen.getByText(s("engagement.timesKept"))).toBeInTheDocument();
        type(audience(), C.id);
        expect(screen.queryByText(s("engagement.timesKept"))).toBeNull();
        expect([field("engagement.starts").value, field("engagement.closes").value]).toEqual(["2027-01-11T08:00", "2027-01-12T08:00"]);
        await send(question());
        expect(poll.mock.calls[0][1]).toMatchObject({ chapterId: C.id, opensAt: opens, closesAt: closes });
      });
      it.each([false, true])("asks again after a refused save when the chapter returns (remount: %s)", async (remount) => {
        const running = gate();
        const { state, poll, leave, back } = await editor();
        poll.mockImplementation(() => running.wait);
        type(audience(), B.id); write();
        await act(async () => { fireEvent.submit(question().closest("form")); });
        leave(); state.chapters = [A]; await back();
        if (remount) leave();
        state.chapters = [A, B]; await back();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        await send(question());
        expect(sent(poll)).toEqual([["chapter", B.id, "Move the meeting?"]]);
        expect(told("engagement.pollChapterGone")).toBe(true);
      });
      it("retains a campaign deliberately renewed before refusal across a menu return", async () => {
        const running = gate();
        const { state, poll, leave, back } = await editor();
        poll.mockReturnValueOnce(running.wait);
        write(); await send(question());
        state.chapters = [B]; await back();
        state.chapters = [A, B]; await back();
        type(audience(), B.id); type(audience(), A.id);
        leave(); state.chapters = [B, A]; await back();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        const original = ["chapter", A.id, "Move the meeting?"];
        expect(sent(poll)).toEqual([original]);
        await send(question());
        expect(sent(poll)).toEqual([original, original]);
      });
      it.each([false, true])("after erasing all words and reversing the list, keeps only a deliberate pick: %s", async (picked) => {
        const { state, back, poll } = await editor();
        if (picked) { type(audience(), B.id); type(audience(), A.id); }
        type(question(), "Move"); type(question(), "");
        state.chapters = [B, A]; await back();
        const expected = picked ? A.id : B.id;
        expect(audience()).toHaveValue(expected);
        write(); await send(question());
        expect(sent(poll)).toEqual([["chapter", expected, "Move the meeting?"]]);
      });
      it("follows the list again once the words are taken out", async () => {
        const { state, back } = await editor();
        type(question(), "Move"); state.chapters = [B, C]; await back();
        expect(told("engagement.pollChapterGone")).toBe(true);
        type(question(), ""); await settle();
        expect(told("engagement.pollChapterGone")).toBe(false);
        expect(audience()).toHaveValue(B.id);
      });
      it("follows the list without a warning while nothing is written", async () => {
        const { state, back } = await editor({ chapterOnly: false });
        type(field("engagement.eligibility"), "chapter");
        expect(audience()).toHaveValue(A.id);
        state.chapters = [B, C]; await back();
        expect(audience()).toHaveValue(B.id);
        expect(told("engagement.pollChapterGone")).toBe(false);
      });
    });

    describe("a new survey", () => {
      const audience = () => field("engagement.surveyAudience");
      const title = () => field("engagement.title");
      const write = () => { type(title(), "Night shift"); type(field("engagement.prompt"), "How was it?"); };
      const publishNow = async () => { fireEvent.click(screen.getByRole("button", { name: s("engagement.publishSurvey") })); await settle(); };
      async function editor(options) { const desk = await studio(options); await desk.press("engagement.newSurvey"); return desk; }

      it.each(["reordered", "removed and returned"])("keeps the saved survey audience when the submitted title is restored and chapters are %s", async (change) => {
        const running = gate();
        const { state, survey, reread } = await editor();
        survey.mockReturnValueOnce(running.wait);
        write(); await send(title());
        type(title(), "Later words");
        await act(async () => { running.yes({ id: "survey-1" }); }); await settle();
        expect(title()).toHaveValue("Later words");
        state.chapters = [B, A]; await reread();
        type(title(), "Night shift");
        let expected = A.id;
        if (change === "removed and returned") {
          state.chapters = [B]; await reread();
          state.chapters = [B, A]; await reread();
          await send(title());
          expect(told("engagement.surveyChapterGone")).toBe(true);
          type(audience(), B.id);
          expected = B.id;
        }
        expect(survey).toHaveBeenCalledTimes(1);
        const shown = audience().value;
        await send(title());
        expect(survey.mock.calls.map(([, call]) => [call.id, call.chapterId, call.title])).toEqual([
          [undefined, A.id, "Night shift"], ["survey-1", expected, "Night shift"],
        ]);
        expect(shown).toBe(expected);
      });
      it("keeps the populated template audience when chapters are reordered", async () => {
        const { state, press, survey, reread } = await studio();
        await press("engagement.useQuarterlyPulse");
        expect(title().value).not.toBe("");
        expect(audience()).toHaveValue(A.id);
        state.chapters = [B, A]; await reread();
        await send(title());
        expect(survey.mock.calls.map(([, call]) => call.chapterId)).toEqual([A.id]);
      });
      it.each([["untouched", true, null, A.id], ["picked", true, B.id, B.id], ["picked by an organization-wide role", false, B.id, B.id]])("stays with its campaign when the list is reversed: %s", async (_, chapterOnly, pick, expected) => {
        const { state, survey, configure, leave, reread } = await editor({ chapterOnly });
        if (pick) type(audience(), pick);
        write(); state.chapters = [B, A]; await reread(); leave(); await reread();
        expect(audience()).toHaveValue(expected);
        await send(title());
        expect(survey.mock.calls.map(([, call]) => [call.chapterId, call.title])).toEqual([[expected, "Night shift"]]);
        expect(configure).toHaveBeenCalledTimes(1);
      });
      it.each([["untouched", true, null, [B, C]], ["picked", true, B.id, [A, C]], ["picked by an organization-wide role", false, B.id, [A, C]]])("is neither saved nor published when its campaign goes, and stays blocked when it returns: %s", async (_, chapterOnly, pick, after) => {
        const { state, survey, publish, leave, reread } = await editor({ chapterOnly });
        if (pick) type(audience(), pick);
        write(); leave(); state.chapters = after; await reread();
        await send(title()); await publishNow();
        expect([survey.mock.calls, publish.mock.calls]).toEqual([[], []]);
        expect(title()).toHaveValue("Night shift");
        expect(times("engagement.surveyChapterGone")).toBe(1);
        state.chapters = [A, B, C]; await reread(); leave(); await reread();
        await send(title()); await publishNow();
        expect([survey.mock.calls, publish.mock.calls]).toEqual([[], []]);
        type(audience(), C.id);
        expect(told("engagement.surveyChapterGone")).toBe(false);
        await send(title());
        expect(survey.mock.calls.map(([, call]) => [call.chapterId, call.title])).toEqual([[C.id, "Night shift"]]);
      });
      it.each(["retry", "erase and retry", "discard here", "discard then New survey"])("after only the survey content was saved: %s", async (scenario) => {
        const { saveSurveyDraft, configureSurvey } = engagementApi;
        const rpc = vi.fn().mockResolvedValueOnce({ data: { id: "survey-1" } })
          .mockResolvedValueOnce({ error: { code: "22023", message: "refused" } })
          .mockImplementationOnce(async (_, { p_draft }) => ({ data: { id: p_draft.id ?? "survey-2" } }))
          .mockResolvedValueOnce({ data: {} });
        const { survey, configure, leave, reread, press } = await editor();
        survey.mockImplementation((_, draft) => saveSurveyDraft({ rpc }, draft));
        configure.mockImplementation((_, id, options) => configureSurvey({ rpc }, id, options));
        type(audience(), B.id); write(); await send(title());
        expect(rpc.mock.calls[0][1].p_draft).toMatchObject({ chapterId: B.id, title: "Night shift" });
        expect(rpc.mock.calls[1][1].p_survey_id).toBe("survey-1");
        leave(); await reread();
        expect(title()).toHaveValue("Night shift");
        expect(audience()).toHaveValue(B.id);
        const discard = scenario.startsWith("discard");
        if (discard) {
          act(() => keeper.discardRestored());
          expect(screen.getByRole("dialog")).toHaveAccessibleName(/Night shift/);
          await press("leave.discard");
          expect(title()).toHaveValue("");
          expect(keeper.labels()).toEqual([]);
          if (scenario === "discard then New survey") {
            leave(); await reread();
            expect(title()).toBeNull();
            await press("engagement.newSurvey");
          }
          type(title(), "Cafeteria"); type(field("engagement.prompt"), "Which menu?");
        } else if (scenario === "erase and retry") {
          type(title(), ""); type(field("engagement.prompt"), "");
          leave(); await reread();
          expect(title()).toHaveValue("");
          write();
        }
        expect(audience()).toHaveValue(discard ? A.id : B.id);
        expect(rpc).toHaveBeenCalledTimes(2);
        await send(title());
        const next = rpc.mock.calls[2][1].p_draft;
        if (discard) expect(next).not.toHaveProperty("id");
        else expect(next.id).toBe("survey-1");
        expect(next).toMatchObject({ chapterId: discard ? A.id : B.id, title: discard ? "Cafeteria" : "Night shift" });
        expect(rpc.mock.calls[3][1].p_survey_id).toBe(discard ? "survey-2" : "survey-1");
      });

      it.each(["New survey", "automatic", "no longer listed", "whole organization"])("discards newer words and audience together after a successful save: %s", async (scenario) => {
        const { saveSurveyDraft, configureSurvey } = engagementApi;
        const pending = gate();
        const rpc = vi.fn().mockResolvedValueOnce({ data: { id: "survey-1" } }).mockReturnValueOnce(pending.wait)
          .mockImplementationOnce(async (_, { p_draft }) => ({ data: { id: p_draft.id ?? "survey-2" } }))
          .mockResolvedValueOnce({ data: {} });
        const whole = scenario === "whole organization";
        const automatic = scenario === "automatic";
        const { state, survey, configure, leave, reread, press } = await editor({ chapterOnly: !whole });
        survey.mockImplementation((_, draft) => saveSurveyDraft({ rpc }, draft));
        configure.mockImplementation((_, id, options) => configureSurvey({ rpc }, id, options));
        if (!automatic) type(audience(), B.id);
        if (whole) type(audience(), "");
        const submitted = whole ? null : automatic ? A.id : B.id;
        write(); await send(title());
        expect(rpc.mock.calls[0][1].p_draft.chapterId).toBe(submitted);
        expect(rpc.mock.calls[1][1].p_survey_id).toBe("survey-1");
        const later = automatic ? B.id : A.id;
        type(audience(), later); type(title(), "Still typing");
        await act(async () => { pending.yes({ data: {} }); }); await settle();
        leave();
        if (automatic) state.chapters = [C, B, A];
        if (scenario === "no longer listed") state.chapters = [A, C];
        await reread();
        expect(title()).toHaveValue("Still typing");
        expect(audience()).toHaveValue(later);
        act(() => keeper.discardRestored()); await press("leave.discard");
        expect(title()).toHaveValue("Night shift");
        expect(keeper.labels()).toEqual([]);
        if (scenario === "no longer listed") {
          expect(told("engagement.surveyChapterGone")).toBe(true);
          await send(title());
          state.chapters = [A, B, C]; await reread(); await send(title());
          expect(rpc).toHaveBeenCalledTimes(2);
          type(audience(), C.id);
        } else expect(audience()).toHaveValue(submitted ?? "");
        const fresh = scenario === "New survey";
        if (fresh) {
          leave(); await reread();
          expect(title()).toBeNull();
          await press("engagement.newSurvey");
          expect(title()).toHaveValue("");
          type(field("engagement.prompt"), "Which menu?");
        }
        type(title(), "Cafeteria");
        expect(rpc).toHaveBeenCalledTimes(2);
        await send(title());
        const next = rpc.mock.calls[2][1].p_draft;
        if (fresh) expect(next).not.toHaveProperty("id");
        else expect(next.id).toBe("survey-1");
        expect(next.chapterId).toBe(fresh ? A.id : scenario === "no longer listed" ? C.id : submitted);
        expect(rpc.mock.calls[3][1].p_survey_id).toBe(fresh ? "survey-2" : "survey-1");
      });

      it.each(["restricted", "org allowed", "Birch then late scope", "Birch with known scope"])("honors an explicit audience with no other edits: %s", async (scenario) => {
        const scope = gate();
        const persist = engagementApi.saveSurveyDraft;
        const calls = [];
        const client = { rpc: async (name, args) => { calls.push([name, args.p_draft.chapterId]); return { data: { id: "survey-1" } }; } };
        const { survey, leave, reread } = await editor(scenario === "Birch with known scope" ? {} : { scope: () => scope.wait });
        survey.mockImplementation((_, draft) => persist(client, draft));
        type(audience(), B.id);
        const whole = scenario === "restricted" || scenario === "org allowed";
        if (whole) type(audience(), "");
        await act(async () => { scope.yes({ chapterOnly: scenario !== "org allowed" }); });
        await settle();
        if (!whole) {
          leave(); await reread();
          expect(audience()).toHaveValue(B.id);
        }
        const blocked = told("engagement.surveyChapterGone");
        expect(calls).toEqual([]);
        write(); await send(title());
        if (scenario === "restricted") {
          expect(blocked).toBe(true);
          expect(calls).toEqual([]);
          type(audience(), B.id); await send(title());
        }
        expect(calls).toEqual([["save_organization_survey_draft", scenario === "org allowed" ? null : B.id]]);
      });

      it.each([["untouched", null], ["already chosen", B.id]])("uses the first chapter only for an untouched audience when scope arrives late: %s", async (_, pick) => {
        const scope = gate();
        const { survey } = await editor({ scope: () => scope.wait });
        expect(audience()).toHaveValue("");
        if (pick) type(audience(), pick);
        await act(async () => { scope.yes({ chapterOnly: true }); });
        expect(audience()).toHaveValue(pick ?? A.id);
        expect(told("engagement.surveyChapterGone")).toBe(false);
        expect(survey).not.toHaveBeenCalled();
        write(); await send(title());
        expect(survey.mock.calls.map(([, call]) => [call.id, call.chapterId])).toEqual([[undefined, pick ?? A.id]]);
      });
      it("written for the whole organization is not narrowed to a campaign nobody chose", async () => {
        let answer;
        const { survey } = await editor({ scope: () => new Promise((resolve) => { answer = resolve; }) });
        write();
        await act(async () => { answer({ chapterOnly: true }); }); await settle();
        await send(title());
        expect(survey).not.toHaveBeenCalled();
        expect(told("engagement.surveyChapterGone")).toBe(true);
      });
      it("keeps the instants of its times without a campaign, says so, and shows them on the next chapter's clock", async () => {
        const { state, configure, leave, reread } = await editor();
        type(audience(), B.id); write();
        type(field("engagement.starts"), "2027-01-11T07:00"); type(field("engagement.surveyCloses"), "2027-01-12T07:00");
        state.chapters = [A, C]; leave(); await reread();
        expect(screen.getByText(s("engagement.timesKept"))).toBeInTheDocument();
        type(audience(), C.id);
        expect(screen.queryByText(s("engagement.timesKept"))).toBeNull();
        expect([field("engagement.starts").value, field("engagement.surveyCloses").value]).toEqual(["2027-01-11T08:00", "2027-01-12T08:00"]);
        await send(title());
        expect(configure.mock.calls[0][2]).toMatchObject({ opensAt: opens, closesAt: closes });
      });
      it.each([false, true])("asks again after a refused save when the chapter returns (remount: %s)", async (remount) => {
        const running = gate();
        const { state, survey, leave, reread } = await editor();
        survey.mockImplementation(() => running.wait);
        write();
        await act(async () => { fireEvent.submit(title().closest("form")); });
        leave(); state.chapters = [B]; await reread();
        if (remount) leave();
        state.chapters = [A, B]; await reread();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        expect(title()).toHaveValue("Night shift");
        await send(title());
        expect(survey.mock.calls.map(([, call]) => call.chapterId)).toEqual([A.id]);
        expect(told("engagement.surveyChapterGone")).toBe(true);
      });
      it("retains a campaign deliberately renewed before refusal across a menu return", async () => {
        const running = gate();
        const { state, survey, leave, reread } = await editor();
        survey.mockReturnValueOnce(running.wait);
        write(); await send(title());
        state.chapters = [B]; await reread();
        state.chapters = [A, B]; await reread();
        type(audience(), B.id); type(audience(), A.id);
        leave(); state.chapters = [B, A]; await reread();
        await act(async () => { running.no(new Error("refused")); }); await settle();
        expect(survey).toHaveBeenCalledTimes(1);
        await send(title());
        expect(survey.mock.calls.map(([, call]) => [call.chapterId, call.title])).toEqual([[A.id, "Night shift"], [A.id, "Night shift"]]);
      });
      it.each([false, true])("after erasing all words and reversing the list, keeps only a deliberate pick: %s", async (picked) => {
        const { state, reread, survey } = await editor();
        if (picked) { type(audience(), B.id); type(audience(), A.id); }
        type(title(), "Night"); type(title(), "");
        state.chapters = [B, A]; await reread();
        const expected = picked ? A.id : B.id;
        expect(audience()).toHaveValue(expected);
        write(); await send(title());
        expect(survey.mock.calls.map(([, call]) => call.chapterId)).toEqual([expected]);
      });
      it("follows the list again once the words are taken out", async () => {
        const { state, reread } = await editor();
        type(title(), "Night"); state.chapters = [B, C]; await reread();
        expect(told("engagement.surveyChapterGone")).toBe(true);
        type(title(), ""); await settle();
        expect(told("engagement.surveyChapterGone")).toBe(false);
        expect(audience()).toHaveValue(B.id);
      });
      it("follows the list without a warning while nothing is written", async () => {
        const { state, survey, reread } = await editor();
        expect(audience()).toHaveValue(A.id);
        state.chapters = [B, C]; await reread();
        expect(audience()).toHaveValue(B.id);
        expect(told("engagement.surveyChapterGone")).toBe(false);
        write(); await send(title());
        expect(survey.mock.calls.map(([, call]) => call.chapterId)).toEqual([B.id]);
      });
    });
  });
});

describe("words of one person", () => {
  it("do not reach the next person, chapter or hat", async () => {
    const api = { load: async () => ({ chapter: A, chapters: [A, B].map((chapter) => ({ ...chapter, grantsAccess: true })), items: [] }), inviteMember: vi.fn() };
    function App({ scope }) { return <LanguageProvider lang="en"><KeptDraftsProvider keeper={useKeeper(scope)}><PresidentInvitations api={api} /></KeptDraftsProvider></LanguageProvider>; }
    const { rerender } = render(<App scope="one" />);
    const form = within(document.body);
    type(await form.findByLabelText("Campaign"), B.id); type(form.getByLabelText("Full name"), "Fictional Mira");
    rerender(<App scope="two" />); await settle();
    expect(form.getByLabelText("Full name")).toHaveValue("");
    expect(form.getByLabelText("Campaign")).toHaveValue(A.id);
  });
});

describe.each(["en", "es"])("the Admin page (%s)", (lang) => {
  it("keeps a new unit's chapter when one read of the organization failed", async () => {
    const s = (key) => translate(lang, key);
    const save = vi.fn(async () => []);
    window.history.replaceState({}, "", "/m/admin/organization");
    const data = { member: { id: "admin-1", organizationId: "org-a", chapterId: A.id, initials: "AR", chapterName: "Alder", organizationRoles: ["admin"] } };
    const api = (chapters) => ({
      loadDesk: async () => ({ ...fallbackData.adminDesk, organization: chapters && { scope: "organization", chapterId: null, chapters } }),
      loadTrends: async () => null, loadFormTemplates: async () => [], listChapterUnits: async () => [], saveChapterUnit: save, deleteChapterUnit: vi.fn(),
    });
    // A new api makes the desk read again.
    function Page({ client }) {
      return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={useKeeper("one")}><WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={() => {}}><AdminView data={data} api={client} onNotice={() => {}} /></WorkspacePages></KeptDraftsProvider></LanguageProvider>;
    }
    const { rerender } = render(<Page client={api([A, B])} />);
    const name = () => screen.getByLabelText(s("units.name"));
    await screen.findByLabelText(s("units.name")); await settle();
    type(name(), "Night crew");
    rerender(<Page client={api(null)} />); await settle();
    expect(screen.getByText(s("units.chaptersUnknown"))).toBeInTheDocument();
    expect(screen.queryByText(s("units.chapterNoneLeft"))).toBeNull();
    rerender(<Page client={api([B, A])} />); await screen.findByLabelText(s("units.name")); await settle();
    expect(screen.getByLabelText(s("units.chapter"))).toHaveValue(A.id);
    await send(name());
    expect(save.mock.calls.map(([call]) => [call.chapterId, call.name])).toEqual([[A.id, "Night crew"]]);
  });
});
