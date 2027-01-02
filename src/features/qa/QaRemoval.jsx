import { useId, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang, useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { normalizeQaRemovalReason, QA_REMOVAL_REASON_LIMIT } from "./removal.js";
import { CaseTextLimit } from "../caseIntake/CaseTextLimit.jsx";
import { numberFormat } from "../../lib/regionalFormats.js";
import "../../components/button.css";

export function QaRemovalControl({ lang, kind, pending, onConfirm }) {
  const translate = useOrganizationTranslator(lang);
  const t = (key, vars) => translate(`qaRemoval.${key}`, vars);
  const { regionalFormats } = useLang();
  const limit = numberFormat(lang, regionalFormats).format(QA_REMOVAL_REASON_LIMIT);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <BusyButton type="button" className="sg-button sg-button--destructive" pending={pending} onClick={() => setOpen(true)}>{t(kind === "reply" ? "removeReply" : "removeQuestion")}</BusyButton>;
  return <div className="qa-compose qa-removal-control">
    <label htmlFor={id}>{t("reason")}</label>
    <p id={`${id}-hint`} className="bevoice-composer__note">{t("hint")}</p>
    <textarea id={id} className="qa-field" rows={3} value={reason}
      aria-describedby={`${id}-hint ${id}-limit`} onChange={(event) => setReason(event.target.value)} />
    <CaseTextLimit id={`${id}-limit`} className="bevoice-composer__note" lang={lang} count={[...reason].length} max={QA_REMOVAL_REASON_LIMIT} />
    <div className="qa-actions">
      <BusyButton type="button" className="sg-button sg-button--destructive" pending={pending} disabled={!normalizeQaRemovalReason(reason).ok}
        disabledReason={t("reasonRequired", { limit })}
        aria-describedby={`${id}-hint`}
        onClick={async () => {
          const normalized = normalizeQaRemovalReason(reason);
          if (!normalized.ok) return;
          const result = await onConfirm(normalized.value);
          if (result === true || result?.ok === true) { setOpen(false); setReason(""); }
        }}>{t("confirm")}</BusyButton>
      <BusyButton type="button" className="qa-control" pending={pending} onClick={() => { setOpen(false); setReason(""); }}>{translate("qa.cancel")}</BusyButton>
    </div>
  </div>;
}

export function QaRemovalNotice({ record, lang }) {
  const t = useOrganizationTranslator(lang);
  const timeZone = usePersonTimeZone();
  const { regionalFormats } = useLang();
  const when = formatGroupMoment(record.removedAt, lang, timeZone, regionalFormats);
  return <div className="qa-removal-notice">
    <p>{t("qaRemoval.removed")}</p>
    {when && <time dateTime={record.removedAt}>{when}</time>}
    <p>{record.removalReason}</p>
  </div>;
}
