import { useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { sameAuthSessionLineage } from "../../lib/exactSessionStorage.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import "../../lib/i18n/features/payProofLogStrings.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { groupTimeZone } from "../../lib/zoneTime.js";
import { buildEvidencePack, evidencePackLimits, EvidencePackError, evidencePackProblem } from "./evidencePack.js";
import { downloadEvidenceLogFile } from "./payProofLogApi.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

export function EvidencePack({ client, entries }) {
  const { lang, t } = useLang();
  const [ids, setIds] = useState([]);
  const [status, setStatus] = useState("");
  const active = useRef(null);
  useLayoutEffect(() => {
    if (active.current) {
      active.current = null;
      setStatus("access");
    }
  }, [client, entries]);
  useLayoutEffect(() => () => { active.current = null; }, []);
  const selected = entries.filter(e => ids.includes(e.id));
  const problem = evidencePackProblem(selected);
  const busy = status === "working";

  async function download() {
    if (problem || active.current) return;
    const operation = {};
    active.current = operation;
    const current = () => active.current === operation;
    setStatus("working");
    let bytes;
    try {
      const start = (await client.auth.getSession()).data?.session;
      if (!start?.user?.id || start.user.id !== selected[0].userId) throw new EvidencePackError("access");
      bytes = await buildEvidencePack(selected, lang, {
        current,
        read: async id => (await downloadEvidenceLogFile(client, id)).arrayBuffer(),
        authorize: args => client.rpc("export_my_evidence_pack", args),
      });
      const session = await client.auth.getSession();
      if (!current()) return;
      if (!sameAuthSessionLineage(start, session.data?.session)) {
        throw new EvidencePackError("access");
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
      link.download = t("payProofLog.pack.archive");
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
      setStatus("started");
    } catch (error) {
      if (current()) setStatus(error instanceof EvidencePackError ? error.reason : "prepare");
    } finally {
      bytes?.fill(0);
      if (current()) active.current = null;
    }
  }
  return (
    <details className="pay-proof-log__card">
      <summary>{t("payProofLog.pack.title")}</summary>
      <p className="pay-proof-log__who-sees">{t("payProofLog.pack.help", evidencePackLimits)}</p>
      <fieldset className="pay-proof-log__fieldset" disabled={busy}>
        <legend>{t("payProofLog.pack.selected")}: {selected.length}</legend>
        {entries.map(e => (
          <label key={e.id} className="pay-proof-log__pack-choice">
            <input type="checkbox" checked={ids.includes(e.id)} onChange={() => {
              setStatus("");
              setIds(items => items.includes(e.id) ? items.filter(id => id !== e.id) : [...items, e.id]);
            }} />
            {e.title} · {formatGroupMoment(e.recordedAt, lang, groupTimeZone(e.timeZone))} · {t("payProofLog.pack.files")}: {e.files?.length ?? 0}
          </label>
        ))}
      </fieldset>
      <SpokenMessage>{!problem && status && t(`payProofLog.pack.${status}`)}</SpokenMessage>
      <BusyButton type="button" className="pay-proof-log__primary" onClick={download}
        pending={busy} disabled={Boolean(problem)} disabledReason={problem ? t(`payProofLog.pack.${problem}`) : null}>
        {busy ? t("payProofLog.pack.working") : t("payProofLog.pack.download")}
      </BusyButton>
    </details>
  );
}
