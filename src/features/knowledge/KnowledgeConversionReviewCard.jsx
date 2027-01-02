import { useState } from "react";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { BadgeCheck } from "lucide-react";
import { Card, Empty, Status } from "./knowledgeWorkspacePrimitives.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import "./conversionReview.css";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { BusyButton } from "../../components/BusyControls.jsx";

function conversionReviewState(conversion) {
  if (conversion?.reviewStatus === "rejected") return "rejected";
  if (conversion?.reviewStatus === "approved" || conversion?.reviewedAt) return "approved";
  if (conversion?.outcome === "failed") return "failed";
  return "pending";
}

// One key per state, so every state resolves through the same lookup and none
// of them can fall through to an unstyled bare string.
// Awaiting review is amber, reviewed green, failed red.
const STATE_TONE = Object.freeze({ pending: "due", approved: "ok", failed: "danger", rejected: "neutral" });
const STATE_LABEL_KEY = Object.freeze({
  pending: "knowledge.conversionPending",
  approved: "knowledge.conversionReviewed",
  failed: "knowledge.conversionFailed",
  rejected: "knowledge.conversionRejected",
});

export function KnowledgeConversionReviewCard({
  conversions = [],
  working = false,
  reviewColumnsAvailable = true,
  hasMore = false,
  onApprove,
  onReject,
  onLoadMore,
  // The file each conversion read, by file id or source id,
  // so rows of the same attempt number can be told apart.
  fileNames = {},
}) {
  const { t, lang, regionalFormats } = useLang();
  const timeZone = useGroupTimeZone();
  const [denyingId, setDenyingId] = useState("");
  const [reason, setReason] = useState("");
  // A reason being written stays over a menu press (keptDrafts.jsx).
  const kept = useKeptForm("knowledge:denial", {
    read: () => (denyingId && reason.trim() ? { denyingId, reason } : null),
    restore: (value) => { setDenyingId(value.denyingId); setReason(value.reason); },
    label: () => t("leave.denialReason"), reset: () => { setDenyingId(""); setReason(""); },
  });

  const beginDenial = (conversion) => kept.leave(() => {
    setDenyingId(conversion.id);
    setReason("");
  });

  const cancelDenial = () => kept.leave(endDenial);
  function endDenial() {
    setDenyingId("");
    setReason("");
  }

  async function confirmDenial(conversion) {
    const trimmed = reason.trim();
    if (!trimmed || kept.saving) return;
    const result = await kept.save(async () => onReject?.(conversion, trimmed));
    if (result === false) return;
    kept.forget((value) => value.reason === reason);
    endDenial();
  }

  return (
    <Card title={t("knowledge.conversions")} sub={t("knowledge.conversionsSub")} icon={BadgeCheck}>
      {/* Inside the card body, which is what <Card> renders around these
          children: only the header and the body carry the card's 16px gutter,
          so a paragraph outside them renders flush against the card border. */}
      {!reviewColumnsAvailable ? (
        <p
          id="knowledge-conversion-deny-unavailable"
          className="knowledge-workspace__hint"
          role="status"
        >
          {t("knowledge.denyConversionUnavailable")}
        </p>
      ) : null}
      {conversions.length === 0 ? (
        // An empty list with a further page behind it means the needs-review
        // section is clear, not that the ledger is empty -- an empty page ends
        // its section, so `hasMore` here can only be the unread settled
        // section. Claiming "nothing has been recorded" over a full ledger was
        // the copy half of the same defect as hiding the control below.
        <Empty>{hasMore ? t("knowledge.conversionNonePending") : t("knowledge.conversionEmpty")}</Empty>
      ) : (
        <ul className="knowledge-workspace__resource-list">
          {conversions.map((conversion) => {
            const state = conversionReviewState(conversion);
            const denying = denyingId === conversion.id;
            const fileName = fileNames[conversion.fileId] || fileNames[conversion.sourceId] || "";
            const convertedAt = formatGroupMoment(conversion.convertedAt, lang, timeZone, regionalFormats);
            return (
              <li key={conversion.id} className="knowledge-workspace__conversion-row">
                <div>
                  <strong>{t("knowledge.conversionAttempt", { count: conversion.attempt })}</strong>
                  {/* One status treatment for all four states. Styling only
                      the refusal read as an inconsistency inside a single
                      list, and left the other three as bare text. */}
                  <Status tone={Object.hasOwn(STATE_TONE, state) ? STATE_TONE[state] : "neutral"}>{t(STATE_LABEL_KEY[state])}</Status>
                  {fileName || convertedAt ? <small className="knowledge-workspace__conversion-context">
                    {fileName}{fileName && convertedAt ? " · " : ""}
                    {convertedAt ? <time dateTime={conversion.convertedAt}>{convertedAt}</time> : null}
                  </small> : null}
                  {state === "rejected" && conversion.rejectionReason ? (
                    <p>{t("knowledge.conversionRejectedReason", { reason: conversion.rejectionReason })}</p>
                  ) : null}
                  {conversion.errorCode ? <p className="knowledge-workspace__error">{conversion.errorCode}</p> : null}
                  {denying ? (
                    <label>
                      {t("knowledge.rejectionReason")}
                      <textarea
                        maxLength={280}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        required
                      />
                    </label>
                  ) : null}
                </div>
                <div className="knowledge-workspace__actions">
                  {state === "pending" || state === "failed" ? (
                    denying ? (
                      <>
                        <BusyButton
                          type="button"
                          className="hub2-btn hub2-btn--ghost"
                          pending={working}
                          onClick={cancelDenial}
                        >
                          {t("knowledge.cancelDenial")}
                        </BusyButton>
                        <BusyButton
                          type="button"
                          className="hub2-btn hub2-btn--danger"
                          pending={working} disabledReason={t("knowledge.reasonNeeded")} disabled={!reason.trim()}
                          onClick={() => confirmDenial(conversion)}
                        >
                          {t("knowledge.confirmDenial")}
                        </BusyButton>
                      </>
                    ) : (
                      <>
                        {state === "pending" ? (
                          <BusyButton
                            type="button"
                            className="hub2-btn hub2-btn--primary"
                            pending={working}
                            onClick={() => onApprove?.(conversion)}
                          >
                            {t("knowledge.approveConversion")}
                          </BusyButton>
                        ) : null}
                        {/* blocked-control: the linked denyConversionUnavailable hint explains the wait for review support. */}
                        <BusyButton
                          type="button"
                          className="hub2-btn hub2-btn--ghost"
                          pending={working} disabled={!reviewColumnsAvailable}
                          aria-describedby={reviewColumnsAvailable ? undefined : "knowledge-conversion-deny-unavailable"}
                          onClick={() => beginDenial(conversion)}
                        >
                          {t("knowledge.denyConversion")}
                        </BusyButton>
                      </>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {/* OUTSIDE the emptiness branch above, deliberately. The needs-review
          section is the first page and it is empty exactly when there is no
          outstanding work, which is the steady state; nesting this control in
          the non-empty branch made every settled decision ever recorded
          unreachable from the only surface that reviews them. */}
      {hasMore ? (
        <div className="knowledge-workspace__actions">
          <BusyButton
            type="button"
            className="hub2-btn hub2-btn--ghost"
            pending={working}
            onClick={() => onLoadMore?.()}
          >
            {t("knowledge.conversionLoadMore")}
          </BusyButton>
        </div>
      ) : null}
    </Card>
  );
}
