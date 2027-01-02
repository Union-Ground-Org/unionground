import { useRef } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { sharedEditText } from "../lib/i18n/sharedFormEdit.js";

const LONG = 200;

// One line for each field somebody else changed too, with the value saved now. `show` turns a stored value into the words the form uses for it. A
// long text opens on request instead of filling the form. A field points at its
// line with sharedEditDescription.
export function SharedEditClashes({ edit, id, label, show = (_name, value) => value, className }) {
  const { lang } = useLang();
  return edit.clashes.map((name) => {
    const value = (edit.toName ?? edit.stored)[name];
    const now = typeof value === "boolean" ? sharedEditText(lang, value ? "on" : "off") : String(show(name, value) ?? "");
    const long = now.length > LONG || now.includes("\n");
    return <div key={name} id={`${id}-${name}`} className={className} role="alert">
      <span>{sharedEditText(lang, long ? "clashLong" : now ? "clash" : "clashBlank", { field: label(name), now })}</span>
      {long && <details><summary>{sharedEditText(lang, "showSaved")}</summary><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{now}</div></details>}
    </div>;
  });
}

export const sharedEditDescription = (edit, id, name, other = "") => [other, edit.clashes.includes(name) ? `${id}-${name}` : ""].filter(Boolean).join(" ") || undefined;

// The second half of a double click never saves: a newer value the first half
// has just shown could not have been read yet.
export const ignoreSecondClick = (event) => { if (event.detail > 1) event.preventDefault(); };

// Nor does Enter held down, on a button or in a field. In a longer text it still
// repeats as typing.
export function ignoreHeldKey(event) {
  if (event.repeat && event.key === "Enter" && event.target.tagName !== "TEXTAREA") event.preventDefault();
}

// A press in the first second after a stop was meant for what stood there
// before: the second tap or the second Enter of a pair, which not every browser
// counts as one. `start` when the stop, or the newer copy, comes on screen.
const READ_MS = 1000;
export function useStopHold() {
  const until = useRef(0);
  return { start() { until.current = performance.now() + READ_MS; }, held: () => performance.now() < until.current };
}

// For a button that acts at once: no double click, no held key.
export const pressOnce = (press) => ({ onKeyDown: ignoreHeldKey, onClick: (event) => { if (event.detail < 2) press(); } });
