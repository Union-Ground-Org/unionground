// @vitest-environment jsdom
// What useKeptSharedEdit forgets after a save (#15831). A field that turns out to
// be stored already leaves the changed ones while the rest is sent.
import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useState } from "react";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import * as K from "../src/lib/keptDrafts.jsx";
import { useKeptSharedEdit } from "../src/lib/keptSharedEdit.js";
import { useSharedFormEdit } from "../src/lib/useSharedFormEdit.js";

let edit, kept, keeper, go;
const memory = new Map();
function Form({ row }) { edit = useSharedFormEdit(row, { memory, id: "one" }); kept = useKeptSharedEdit("x:one", edit, () => "x"); return null; }
function Page({ row }) { const [open, setOpen] = useState(true); go = setOpen; return open ? <Form row={row} /> : null; }
function App({ row }) { keeper = K.useKeeper("s"); return <LanguageProvider><K.KeptDraftsProvider keeper={keeper}><Page row={row} /></K.KeptDraftsProvider></LanguageProvider>; }
const row = Object.freeze({ a: "1", b: "1" });
// The answer comes after the page has drawn what the check found, as over a real network.
async function save(now, meanwhile = () => {}, fails = false) {
  let answer; const network = new Promise((resolve) => { answer = resolve; }); let done;
  await act(async () => { done = kept.send(async () => { const c = edit.check(now); await network; if (fails) throw new Error("lost"); c.answered(); }).catch(() => {}); });
  await act(async () => { meanwhile(); }); await act(async () => { answer(); await done; });
}
describe("words that count as unsaved after a save", () => {
  it("control: plain save", async () => {
    render(<App row={row} />); act(() => edit.enter("a", "2")); expect(keeper.labels()).toEqual(["x"]);
    await save({ a: "1", b: "1" }); act(() => go(false)); expect(keeper.labels()).toEqual([]);
  });
  it("control: words not saved stay", () => { render(<App row={row} />); act(() => edit.enter("a", "2")); act(() => go(false)); expect(keeper.labels()).toEqual(["x"]); });
  it("a lost answer, one more field, then saved", async () => {
    memory.clear(); render(<App row={row} />); act(() => edit.enter("a", "2"));
    await save({ a: "1", b: "1" }, undefined, true);
    act(() => edit.enter("b", "2")); await save({ a: "2", b: "1" }); act(() => go(false)); expect(keeper.labels()).toEqual([]);
  });
  it("a colleague set the same value in one of two fields", async () => {
    memory.clear(); render(<App row={row} />); act(() => { edit.enter("a", "2"); edit.enter("b", "2"); });
    await save({ a: "2", b: "1" }); act(() => go(false)); expect(keeper.labels()).toEqual([]);
  });
  it("newer words typed while it is sent stay, in the same field and in another", async () => {
    for (const [field, value] of [["a", "3"], ["b", "9"]]) {
      memory.clear(); const { unmount } = render(<App row={row} />); act(() => edit.enter("a", "2"));
      await save({ a: "1", b: "1" }, () => edit.enter(field, value));
      act(() => go(false)); expect(keeper.labels(), field).toEqual(["x"]); unmount();
    }
  });
});
