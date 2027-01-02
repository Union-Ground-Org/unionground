import { useId, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useLang } from "../lib/LanguageContext.jsx";
import { Button } from "./Button.jsx";
import "./newerSavedChoice.css";

// Typed words were written over a text that somebody, often the same person on
// a phone, has changed and saved since. Both are shown whole and the
// person chooses which one the form goes on with. Choosing saves nothing: the
// form's own Save does. `saved` and `typed` are lists of { label, text };
// `typing` is a ref, true while the form this replaces held the focus.
// `waiting`: something that carries the typed words is still on its way.
export function NewerSavedChoice({ saved, typed, onSaved, onTyped, typing, waiting = false }) {
  const { t } = useLang();
  const id = useId();
  const heading = useRef(null);
  useLayoutEffect(() => { if (typing?.current) heading.current?.focus(); }, [typing]);
  // The form comes back in place of the two buttons, and takes the focus.
  const choose = (choice) => (event) => {
    const form = event.currentTarget.closest("form");
    flushSync(choice);
    form?.querySelector("textarea, input, select")?.focus();
  };
  const side = (name, items, choice) => <section className="newer-saved__side" aria-labelledby={`${id}-${name}`}>
    <h4 id={`${id}-${name}`}>{t(`newerSaved.${name}`)}</h4>
    <dl>{items.map(({ label, text }) => <div key={label}><dt>{label}</dt><dd>{text || t("newerSaved.empty")}</dd></div>)}</dl>
    <Button variant="secondary" pending={waiting} onClick={choose(choice)}>{t(`newerSaved.use.${name}`)}</Button>
  </section>;
  return <div className="newer-saved" role="group" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>{t("newerSaved.title")}</h3>
    <p role="alert">{t("newerSaved.body")}</p>
    <div className="newer-saved__sides">
      {side("saved", saved, onSaved)}
      {side("typed", typed, onTyped)}
    </div>
  </div>;
}
