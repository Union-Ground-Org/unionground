import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useDropForms, useKeptForm } from "../lib/keptDrafts.jsx";
import { useKeptFields } from "../lib/keptFields.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { BusyButton, BusyRegion } from "./BusyControls.jsx";

// Kept text (src/lib/keptDrafts.jsx) for a region that somebody else fills
// with one uncontrolled form, such as a write form of the case tools. The
// region carries `data-kept`, its name in the keeper, so a window that closes
// on "Discard" can drop the words of every form in it.

const senders = new WeakMap(); // region -> `send` of the form in it

/** Runs the save of the form `element` belongs to. The words sent stop being
 * unsaved as soon as `work` succeeds, also when the form has left the page
 * meanwhile; a failure keeps them. Outside a kept region it only runs `work`.
 * @template T @param {Element|null|undefined} element @param {()=>Promise<T>|T} work @returns {Promise<T>} */
export async function saveTyped(element, work) {
  const send = senders.get(element?.closest?.("[data-kept]"));
  return send ? send(async () => work()) : work();
}

/** Keeps the form inside `root` under `name` (null keeps nothing).
 * @param {string|null} name @param {{current:HTMLElement|null}} root @param {string} label */
export function useKeptRegion(name, root, label) {
  const { formRef, gone, saving, send } = useKeptFields(name, { label: () => label });
  useLayoutEffect(() => {
    if (!name || !root.current) return;
    formRef(root.current.querySelector("form"));
    senders.set(root.current, send);
  });
  return { gone, saving };
}

/** A region with one uncontrolled form, kept under `name`. Its fields wait for a
 * save from an earlier visit, unless `locks` is false: then a form whose page
 * holds its own save back leaves the next words to be typed meanwhile. */
export function KeptRegion({ name, label, locks = true, children }) {
  const root = useRef(null);
  const { saving } = useKeptRegion(name, root, label);
  return <BusyRegion ref={root} data-kept={name} pending={locks && saving}>{children}</BusyRegion>;
}

/** In place of a region's form that is no longer offered, because its record was
 * closed elsewhere: words still waiting for it are shown until they are
 * discarded, or every change of scope would ask about words nobody can see.
 * `why` says what happened instead, and `shown` names the fields a person wrote.
 * `pending`: a save is running, maybe the one of these words, so neither button works. */
export function KeptLeftover({ name, label, why = "", shown = null, use = null, pending = false }) {
  const { t } = useLang();
  const [words, setWords] = useState(/** @type {{fields:Record<string,unknown>}|null} */ (null));
  const kept = useKeptForm(name, { read: () => words, restore: setWords, label: () => label, reset: () => setWords(null) });
  if (!words) return null;
  return <div className="cwk-workspace__guard" role="status" data-kept={name}>
    <p>{why || t("steward.leave.closedMeanwhile")}</p>
    <p>{Object.entries(words.fields).filter(([field, value]) => typeof value === "string" && value && (!shown || shown.includes(field))).map(([, value]) => value).join(" · ")}</p>
    <p className="cwk-workspace__guard-actions">
      {/* What was typed can still be used: the words go once that save is through. */}
      {use?.fits(words.fields) && <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={pending} onClick={() => use.run(words.fields, () => { kept.gone(); setWords(null); })}>{use.label}</BusyButton>}
      <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={pending} onClick={() => { kept.gone(); setWords(null); }}>{t("leave.discard")}</BusyButton>
    </p>
  </div>;
}

/** Drops the kept words of every form under an element: for "Discard". */
export function useDropTyped() {
  const drop = useDropForms();
  return useCallback((/** @type {Element|null|undefined} */ root) => {
    for (const node of root?.querySelectorAll("[data-kept]") ?? []) drop(node.dataset.kept);
  }, [drop]);
}
