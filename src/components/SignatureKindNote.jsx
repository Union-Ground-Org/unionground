// How a reviewer sees a signature: who signed and when, then
// whether the name was typed or the signature drawn. Drawn strokes never reach
// the browser, so a drawn one says where it can be seen: in the official PDF.
// `status` is get_form_filing_status; `time` is its filerSignedAt, already
// written in the reader's group zone.

export function filerSignedText(status, accountName, time, t) {
  if (status?.filerSigned !== true) return null;
  const name = accountName || t("steward.signerNameUnavailable");
  return time ? t("steward.signedBy", { name, time }) : t("steward.signedByNoTime", { name });
}

export function FilerSignatureKindNote({ status, accountName, t }) {
  if (status?.filerSigned !== true) return null;
  if (status.filerSignatureKind === "drawn") return <p className="form-filing__hint" role="note">{t("steward.signedDrawn")}</p>;
  if (status.filerSignatureKind !== "typed") return null;
  return (
    <p className="form-filing__hint" role="note">
      {t("steward.signedTyped", { name: status.filerTypedName || "", account: accountName || "" })}
    </p>
  );
}

// Co-signer names for the "Co-signed by" line, with the typed name after each
// co-signer who signed by typing.
export function cosignerNamesWithKind(cosigners, status, t) {
  const typed = new Map((status?.cosignatures || [])
    .filter((row) => row?.kind === "typed")
    .map((row) => [row.cosignerId, row.typedName || ""]));
  return (cosigners || []).map((cosigner) => (typed.has(cosigner.id)
    ? t("steward.cosignerTyped", { name: cosigner.name, typed: typed.get(cosigner.id) })
    : cosigner.name)).join(", ");
}
