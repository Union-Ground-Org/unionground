import { useId } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { sharedEditText } from "../lib/i18n/sharedFormEdit.js";
import { sharedEditKeptText } from "../lib/useSharedFormEdit.js";
import { SharedEditClashes } from "./SharedEditClashes.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

const listed = (_name, value) => (Array.isArray(value) ? value.join(", ") : value);

// The lines of a form on useKeptEdit whose words were laid over a record
// somebody else changed meanwhile: one for each field both changed, with the
// value saved now, and one for the fields left alone that took a newer value.
// `label(name)` is the field's label as the form shows it, or "" for one the
// form does not show; `show` as in SharedEditClashes, or null when the words
// for the value are not known here.
export function KeptClashes({ kept = undefined, label, show = listed, className = undefined }) {
  const id = useId();
  const { lang } = useLang();
  if (!kept) return null;
  const clashes = kept.clashes.filter((name) => label(name));
  const unnamed = clashes.filter((name) => show(name, kept.stored[name]) === null);
  const taken = sharedEditKeptText(lang, (kept.taken ?? []).filter((name) => label(name)), label);
  return <>
    <SharedEditClashes className={className} edit={{ stored: kept.stored, clashes: clashes.filter((name) => !unnamed.includes(name)) }} id={id} label={label} show={show} />
    {unnamed.map((name) => <div key={name} className={className} role="alert">{sharedEditText(lang, "clashLong", { field: label(name) })}</div>)}
    {taken && <SpokenMessage as="div" className={className}>{taken}</SpokenMessage>}
  </>;
}
