import { useState } from "react";
import { Download } from "lucide-react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { addDays, zoneDay } from "../../lib/zoneTime.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// An organization Admin saves the local's audit ledger for a period as a CSV.
// The server checks a two-step sign-in under ten minutes old; when it is older
// the card asks for a code from the authenticator, verifies it and exports.
// The limits are stated before the export, a refusal says why, and a failure
// keeps the dates and offers Retry (docs/contracts/visible-control-honesty.md).

const AUDIT_EXPORT_MAX_DAYS = 366;
const AUDIT_EXPORT_DEFAULT_DAYS = 30;

function daySpan(from, to) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

// The message for a refusal from export_organization_audit_ledger.
export function auditExportRefusalKey(result) {
  const message = result?.message || "";
  if (result?.code === "42501" && /recent second-factor/i.test(message)) return "reverify";
  // A PIN session must sign in with a password or passkey first (member_pin_require_full_session).
  if (result?.code === "42501" && /step-up required/i.test(message)) return "operations.auditExport.stepUpRequired";
  if (result?.code === "42501" && /platform organization is private/i.test(message)) return "operations.auditExport.platformPrivate";
  if (result?.code === "42501" && /mfa/i.test(message)) return "operations.auditExport.mfaRequired";
  if (result?.code === "42501") return "operations.auditExport.notAllowed";
  if (result?.code === "PT409") return "operations.auditExport.contextChanged";
  if (result?.code === "22023" && /too long/i.test(message)) return "operations.auditExport.tooLong";
  if (result?.code === "22023" && /too large/i.test(message)) return "operations.auditExport.tooLarge";
  if (result?.code === "22023") return "operations.auditExport.periodInvalid";
  return null;
}

function saveFile(csv, fileName) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function verifyCode(client, code) {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) return false;
  const factors = (data?.all ?? []).filter((factor) => factor.factor_type === "totp" && factor.status === "verified");
  // With no authenticator app (a passkey-only sign-in), a code cannot confirm it.
  if (factors.length === 0) return "no_factor";
  // Try the code against every verified factor, as the sign-in check does (MfaChallenge).
  for (const factor of factors) {
    const challenge = await client.auth.mfa.challenge({ factorId: factor.id });
    if (challenge.error) continue;
    const verified = await client.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.data.id, code });
    if (!verified.error) return "verified";
  }
  return "rejected";
}

export function AuditLedgerExportCard({ api, client, organizationId, save = saveFile }) {
  const { lang, t } = useLang();
  const timeZone = useGroupTimeZone();
  const today = zoneDay(new Date(), timeZone || "UTC");
  const [from, setFrom] = useState(() => addDays(today, -(AUDIT_EXPORT_DEFAULT_DAYS - 1)));
  const [to, setTo] = useState(today);
  const [state, setState] = useState({ phase: "idle" });
  const [code, setCode] = useState("");

  const localProblem = !from || !to || from > to || from > today
    ? "operations.auditExport.periodInvalid"
    : daySpan(from, to) >= AUDIT_EXPORT_MAX_DAYS ? "operations.auditExport.tooLong" : null;
  const busy = state.phase === "working" || state.phase === "verifying";

  async function runExport() {
    setState({ phase: "working" });
    const result = await api.exportAuditLedger({ organizationId, from, to, locale: lang === "es" ? "es" : "en" });
    if (result.ok) {
      save(result.csv, result.fileName);
      setState({ phase: "done", rowCount: result.rowCount });
      return;
    }
    const key = auditExportRefusalKey(result);
    if (key === "reverify") setState({ phase: "reverify" });
    else if (key) setState({ phase: "refused", key });
    else setState({ phase: "failed" });
  }

  async function submitCode(event) {
    event.preventDefault();
    const trimmed = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(trimmed)) {
      setState({ phase: "reverify", codeError: true });
      return;
    }
    setState({ phase: "verifying" });
    const outcome = await verifyCode(client, trimmed).catch(() => "rejected"); // swallow-ok: a failed check shows as a rejected code with its reason
    if (outcome === "no_factor") {
      setState({ phase: "refused", key: "operations.auditExport.signInAgain" });
      return;
    }
    if (outcome !== "verified") {
      setState({ phase: "reverify", codeError: true });
      return;
    }
    setCode("");
    await runExport();
  }

  return (
    <article id="admin-organization-audit-export" className="plane-card xus-card" aria-labelledby="audit-export-title">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><Download size={18} /></span>
        <div className="xus-cardhead__copy">
          <h2 id="audit-export-title" className="xus-cardttl">{t("operations.auditExport.title")}</h2>
          <p className="xus-cardsub">{t("operations.auditExport.sub")}</p>
        </div>
      </header>
      <div className="xus-cardbody">
        <form className="xus-searchrow" onSubmit={(event) => { event.preventDefault(); if (!localProblem && !busy) void runExport(); }}>
          <label className="xus-field">
            {t("operations.auditExport.from")}
            <input className="xus-input" type="date" value={from} max={today} onChange={(event) => setFrom(event.target.value)} disabled={busy} />
          </label>
          <label className="xus-field">
            {t("operations.auditExport.to")}
            <input className="xus-input" type="date" value={to} max={today} onChange={(event) => setTo(event.target.value)} disabled={busy} />
          </label>
          <button type="submit" className="xus-btn xus-btn--go" disabled={busy} aria-busy={busy} aria-describedby={localProblem ? "audit-export-problem audit-export-limits" : "audit-export-limits"}>
            {state.phase === "working" ? t("operations.auditExport.working") : t("operations.auditExport.export")}
          </button>
        </form>
        <p id="audit-export-limits" className="xus-note">{t("operations.auditExport.limits")}</p>
        {localProblem && <p id="audit-export-problem" className="xus-note xus-note--error" role="alert">{t(localProblem)}</p>}

        {(state.phase === "reverify" || state.phase === "verifying") && (
          <form className="xus-searchrow" onSubmit={submitCode} aria-label={t("operations.auditExport.reverifyTitle")}>
            <p id="audit-export-reverify" className="xus-note">{t("operations.auditExport.reverifyBody")}</p>
            <label className="xus-field">
              {t("operations.auditExport.code")}
              <input className="xus-input" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code}
                onChange={(event) => setCode(event.target.value)} disabled={state.phase === "verifying"} />
            </label>
            <button type="submit" className="xus-btn" disabled={state.phase === "verifying"} aria-busy={state.phase === "verifying"} aria-describedby="audit-export-reverify">
              {state.phase === "verifying" ? t("operations.auditExport.verifying") : t("operations.auditExport.verifyAndExport")}
            </button>
            {state.codeError && <p className="xus-note xus-note--error" role="alert">{t("operations.auditExport.codeRejected")}</p>}
          </form>
        )}
        {state.phase === "refused" && <p className="xus-note xus-note--error" role="alert">{t(state.key)}</p>}
        {state.phase === "failed" && (
          <p className="xus-note xus-note--error" role="alert">
            {t("operations.auditExport.failed")}{" "}
            <button type="button" className="xus-btn" onClick={() => void runExport()}>{t("operations.auditExport.retry")}</button>
          </p>
        )}
        {state.phase === "done" && <SpokenMessage className="xus-note">{state.rowCount === 1 ? t("operations.auditExport.doneOne") : t("operations.auditExport.doneMany", { count: state.rowCount })}</SpokenMessage>}
      </div>
    </article>
  );
}
