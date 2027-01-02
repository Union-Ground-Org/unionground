import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { savingInput, unsavedFields } from "../../components/CaseworkWriteDisclosure.jsx";
import { useDropTyped } from "../../components/keptForms.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { caseLeaveText } from "../../lib/i18n/caseLeaveQuestion.js";

// A file on its way up and a choice being saved go on without this screen and
// report back by themselves, so they are not at stake.
const atStake = (detail, keeps = false) => unsavedFields(detail).some((field) => !field.closest('.evidence-upload[aria-busy="true"]')
  && !(field.tagName === "SELECT" && field.getAttribute("aria-disabled") === "true")
  && !(keeps && field.closest("[data-kept]")));

// A case opened in place on a desk has no window of its own to guard, so the
// desk asks for it. `leave(go)` runs `go` at once while nothing is unsaved in
// the open case, and otherwise after the person agrees to lose it. A move the
// app makes (the menu, a tab with its own address, Back, another chapter or
// role, a Sign out the person presses) is held the same way
// (src/lib/navigationGuard.js), and a reload gets the browser's own question.
// `open` is the case opened in place, `windowed` the one in a case window over
// it: closing that window has its own question, an app move does not.
// Words the draft keeper holds (data-kept, src/lib/keptDrafts.jsx) come back
// with their form, so a move that only takes the case off the screen, the
// menu, Back or another view (`keeps`), asks about the other fields only and
// waits for no save of theirs. Opening another case asks about every field. Another chapter, another role and Sign out end
// them too: for those the keeper asks itself, by the name of each form.
// While a save of the text is on its way nothing is asked and nothing moves:
// it can no longer be discarded, and a refused save must find the text still
// there. `onNotice` says so; after the answer the same press works or asks.
// Nothing typed is kept here: only the fields on the page are read.
export function useCaseLeaveQuestion({ rootRef, open, windowed, onDiscard, onNotice }) {
  const { lang } = useLang();
  const dropTyped = useDropTyped();
  const [asking, setAsking] = useState(null);
  const latest = useRef({ asking: null });
  // The address this case is shown at. Back has already changed the browser's
  // own when it asks, so the comparison needs the one from the last commit.
  useLayoutEffect(() => { Object.assign(latest.current, { open, windowed, onDiscard, onNotice, lang, here: window.location.pathname }); });
  // The references of the open cases that hold unsaved text.
  const unsavedCases = useCallback((keeps = false) => {
    const shown = [...rootRef.current?.querySelectorAll(".gq-detail") ?? []].filter((detail) => atStake(detail, keeps));
    const inWindow = (detail) => Boolean(detail.closest('[role="dialog"]'));
    return [[shown.some((detail) => !inWindow(detail)), latest.current.open], [shown.some(inWindow), latest.current.windowed]]
      .flatMap(([typed, item]) => typed ? [item?.reference || ""] : []);
  }, [rootRef]);
  const unsaved = useCallback(() => unsavedCases().length > 0, [unsavedCases]);
  // True while such text is being saved, and the person is told.
  const waits = useCallback((names) => {
    if (!names.length || ![...rootRef.current?.querySelectorAll(".gq-detail") ?? []].some((detail) => atStake(detail) && savingInput(detail))) return false;
    latest.current.onNotice(caseLeaveText(latest.current.lang, "saving", { reference: names.join(", ") }));
    return true;
  }, [rootRef]);
  const ask = useCallback((names, go, stay = () => {}) => {
    // Back pressed while the question is open asks a new one: the press that
    // was waiting on the first gets a "no", so its control works again.
    latest.current.asking?.stay();
    latest.current.asking = { names, stay, go: () => {
      // The cases close first: what follows finds nothing left to ask about,
      // and a move that stays on this desk does not bring the text back. Nor do
      // the case tools, which keep their words over a menu press (keptForms.jsx).
      rootRef.current?.querySelectorAll(".gq-detail").forEach((detail) => dropTyped(detail));
      flushSync(() => latest.current.onDiscard());
      go();
    } };
    setAsking(latest.current.asking);
  }, [dropTyped, rootRef]);
  const close = () => {
    const was = latest.current.asking;
    latest.current.asking = null;
    setAsking(null);
    return was;
  };
  // The desk went away with its question: whoever waits gets a "no".
  useEffect(() => { const now = latest.current; return () => now.asking?.stay(); }, []);
  useEffect(() => {
    // What a move of the app does to the case on the screen: "stays", "other"
    // (a pick in Search opens another case here, like a press on its row) or
    // "leaves".
    const moveOf = ({ path }) => {
      if (!path) return "leaves";
      const target = new URL(path, window.location.origin);
      const linked = target.searchParams.get("case");
      if (linked && ![latest.current.open, latest.current.windowed].some((item) => item?.id === linked)) {
        return target.pathname.startsWith("/m/coordinator/cases") ? "other" : "leaves";
      }
      return target.pathname === latest.current.here ? "stays" : "leaves";
    };
    const hold = (event) => {
      if (event.defaultPrevented) return;
      const moves = event.type === "sg:before-navigate" && !event.detail.scopeChange;
      const move = moves ? moveOf(event.detail) : "";
      if (move === "stays") return;
      const names = unsavedCases(move !== "other");
      if (waits(moves ? names : unsavedCases())) event.preventDefault();
      else if (names.length) event.detail.hold({ name: names.join(", "), ask, by: latest });
    };
    const unload = (event) => {
      if (!unsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("sg:before-navigate", hold);
    window.addEventListener("sg:before-sign-out", hold);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("sg:before-navigate", hold);
      window.removeEventListener("sg:before-sign-out", hold);
      window.removeEventListener("beforeunload", unload);
    };
  }, [ask, unsaved, unsavedCases, waits]);
  const leave = (go, keeps = false) => {
    const names = unsavedCases(keeps);
    if (!names.length) return go();
    if (!waits(names)) ask(names, go);
    return undefined;
  };
  const question = asking && createPortal(<ConfirmActionDialog destructive eyebrow={caseLeaveText(lang, "eyebrow")}
    title={caseLeaveText(lang, "title", { reference: asking.names.join(", ") })}
    effects={[caseLeaveText(lang, "effect")]} confirmLabel={caseLeaveText(lang, "confirm")}
    onConfirm={() => close()?.go()} onClose={() => close()?.stay()} />,
  // Above every other dialog, a case window too, inside the app's own theme.
  document.querySelector(".sg-app") ?? document.body);
  return { leave, unsaved, question };
}
