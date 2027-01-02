import { useRef, useState } from "react";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { useKeptForm } from "../../../lib/keptDrafts.jsx";
import { isOwnSave } from "../../../lib/keptOver.js";
import { useLang } from "../../../lib/LanguageContext.jsx";

// `draft` keeps the form's words over a menu press and another tab
// (lib/keptDrafts.jsx): its `name`, its `fields` as { key: [value, setValue] },
// the `quiet` ones that alone are not worth a question, and the `version` of
// the record they are written over.
const NO_DRAFT = Object.freeze({ name: null, fields: Object.freeze({}) });
const valuesOf = (fields) => Object.fromEntries(Object.entries(fields).map(([key, [value]]) => [key, value]));

function useFormDraft({ name, fields, quiet = [], version = null }, submitLabel, onSaved) {
  const { t } = useLang();
  const values = valuesOf(fields);
  const [opened, setOpened] = useState(values);
  // Whose save made the record newer than the words: "own", or somebody "else".
  const [newer, setNewer] = useState(/** @type {"own"|"else"|null} */ (null));
  // What was sent from here and is not known to be stored: its answer may be lost.
  const mine = useRef(/** @type {Record<string,any>[]} */ ([]));
  const put = (next) => { for (const [key, [, set]] of Object.entries(fields)) if (Object.hasOwn(next, key)) set(next[key]); };
  const title = String(values.title ?? values.titleEn ?? "").trim();
  const kept = useKeptForm(name, {
    read: () => (Object.keys(values).some((key) => !quiet.includes(key) && values[key] !== opened[key]) ? { values, opened, version, sent: mine.current } : null),
    // Only what the person changed: the other fields show what is saved now.
    restore: (value) => {
      put(Object.fromEntries(Object.entries(value.values).filter(([key, typed]) => typed !== value.opened[key])));
      mine.current = value.sent;
      setNewer(value.version === version ? null : isOwnSave(values, value.sent) ? "own" : "else");
    },
    label: () => (title ? t("leave.quoted", { text: title }) : t("leave.typedUnder", { form: submitLabel })),
    // Saved from an earlier visit: a new record's form is empty again, an edit shows what was saved.
    // Discarded, or another role: what was sent from here goes with the words.
    reset: (stored) => { if (!stored) { mine.current = []; setNewer(null); } if (stored && !onSaved) setOpened(values); else put(opened); },
  });
  const saved = (sent) => { mine.current = []; setNewer(null); kept.forget((value) => JSON.stringify(value.values) === sent); };
  const clearSent = () => { mine.current = []; setNewer(null); };
  const refused = (sent) => {
    const index = mine.current.findLastIndex((entry) => JSON.stringify(entry) === sent);
    if (index >= 0) mine.current = [...mine.current.slice(0, index), ...mine.current.slice(index + 1)];
  };
  const send = () => {
    const priorSent = [...mine.current];
    mine.current = [...mine.current, values];
    return { sent: JSON.stringify(values), priorSent };
  };
  return { ...kept, newer, saved, clearSent, refused, send };
}

export function CoordinationForm({
  className, busy, submitLabel, busyLabel, disabled, disabledReason, onSubmit, onSaved, children, draft = NO_DRAFT,
}) {
  const { t } = useLang();
  const kept = useFormDraft(draft, submitLabel, onSaved);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const formRef = useRef(null);
  const revision = useRef(0);
  const submittingRef = useRef(false);

  function change() {
    revision.current += 1;
    setFeedback(null);
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || disabled || submittingRef.current || kept.saving) return;
    const submitted = ++revision.current;
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(null);
    let published = false;
    const { sent, priorSent } = kept.send();
    const publish = (outcome) => {
      published = true;
      if (outcome.ok) kept.saved(sent);
      else if (!outcome.unanswered && !outcome.pendingRefresh) kept.refused(sent);
      // Callers can use a desk notice if this form can no longer show the result.
      if (!formRef.current) return false;
      setSubmitting(false);
      if (revision.current !== submitted) return false;
      if (!outcome.silent) setFeedback(outcome);
      if (outcome.ok) onSaved?.();
      return true;
    };
    try {
      const saved = await kept.save(() => onSubmit(publish, { priorSent, clearSent: kept.clearSent }));
      if (!published && saved === true) kept.saved(sent);
      if (!published && saved === true && revision.current === submitted) onSaved?.();
    } catch {
      if (!published) publish({ key: "coordination.noticeSaveFailed", ok: false, unanswered: true });
    } finally {
      submittingRef.current = false;
      if (formRef.current) setSubmitting(false);
    }
  }

  return (
    <form ref={formRef} className={className} onChange={change} onSubmit={submit}>
      {kept.newer && <p className="coord-form__note" role="status">{t(kept.newer === "own" ? "leave.ownSave" : "leave.changedSince")}</p>}
      {children}
      <BusyButton className="coord-button" type="submit" pending={busy || submitting || kept.saving} disabled={disabled} disabledReason={disabledReason}>
        {submitting && busyLabel ? busyLabel : submitLabel}
      </BusyButton>
      <div className="coord-form-feedback" role="status" aria-atomic="true">
        {feedback && <p className={feedback.ok || feedback.statusTone ? "coord-form-feedback__saved" : "coord-form-feedback__error"}>{t(feedback.key)}</p>}
      </div>
    </form>
  );
}
