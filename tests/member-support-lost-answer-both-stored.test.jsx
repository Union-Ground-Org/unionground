// #16060: the server stored the words of an alert whose answer was lost and, with them, newer notes.
// Neither the check nor leaving the page may lose one of the two texts (#16718).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useKeeper, KeptDraftsProvider } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { fixture, first, missing, offline, ok, organization, reader, wire } from "./helpers/emergencyResolveFixture";
vi.mock("../src/lib/sensitiveContentApi.js", async (o) => ({ ...await o(), sensitiveContentRpc: (c, n, a) => c.rpc(n, a) }));
const TYPED = "They are at the loading dock, room 4.", NEWER = "Ask about my shift.", BOTH = `${TYPED}\n\nAlso saved:\n${NEWER}`;
function Shell({ client, shown }) { return <LanguageProvider lang="en"><KeptDraftsProvider keeper={useKeeper(reader)}>{shown
  ? <MemberSupportView client={client} actor={{ userId: reader, selectedOrganizationId: organization, chapterId: "chapter-1", membershipStatus: "active", selectedHat: "member", chapterRoles: [], mfaSatisfied: true }} /> : <p>Home</p>}</KeptDraftsProvider></LanguageProvider>; }
async function start(stored, attempts) {
  const t = fixture("own"); if (!attempts) t.revision = undefined; let status = "resolved"; const saves = [];
  const inner = t.rpc;
  t.rpc = async (name, args) => {
    if (name === "alert_member_emergency_steward") { t.sends.push(args); if (!attempts && "p_expected" in args) return missing;
      status = "alerted"; t.notes = stored; if (attempts) t.revision = wire.b; t.landed = true; return offline; }
    if (name === "save_member_emergency_checklist") { saves.push(args.p_notes); t.notes = args.p_notes; return ok({ id: "x" }); }
    const r = await inner(name, args);
    if (name === "get_member_support_workspace" && r.data) for (const row of r.data.emergencyChecklists) Object.assign(row, { status, stewardsNotified: 1, alertedAt: t.landed ? "2026-12-24T09:10:00.654321+00:00" : row.alertedAt });
    return r;
  };
  const view = render(<Shell client={t} shown />); await act(async () => {});
  await act(async () => { fireEvent.change(screen.getByDisplayValue(first), { target: { value: TYPED } }); });
  return { saves, press: async (name) => { await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[0]); }); },
    show: async (shown) => { await act(async () => { view.rerender(<Shell client={t} shown={shown} />); }); await act(async () => {}); },
    text: () => document.body.textContent, field: () => document.querySelector("textarea")?.value };
}
const cases = [["three files live", BOTH, true], ["today's database, continued on the phone", `${TYPED}\n${NEWER}`, false]];
it.each(cases)("%s: Check my alert on the same page", async (_n, stored, attempts) => {
  const v = await start(stored, attempts); await v.press("Alert a committee member now"); await v.press("Check my alert");
  expect(v.text()).toMatch(/Urgent committee member alert sent/); expect(v.text()).not.toMatch(/Something newer was already saved/); expect(v.field()).toBe(stored);
});
it.each(cases)("%s: leave the page, come back, press Save: the newer notes are not lost without a word", async (_n, stored, attempts) => {
  const v = await start(stored, attempts); await v.press("Alert a committee member now"); await v.show(false); await v.show(true);
  const choice = /Go on with what I typed/.test(v.text()), field = v.field(); const save = screen.queryByRole("button", { name: "Save progress" });
  if (save) await act(async () => { fireEvent.click(save); });
  expect(field).toBe(stored);
  expect(choice || v.saves.every((notes) => notes.includes(NEWER))).toBe(true);
});
