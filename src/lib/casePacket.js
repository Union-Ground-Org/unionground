import { buildPortableCasePacket } from "./casePacketArchive.js";
import { caseTypeLabel } from "./caseTypes.js";
import { loadLanguage, t as translate } from "./i18n.js";
import "./i18n/features/caseIntakeStrings.js";

export { CASE_PACKET_LIMIT_MIB, CasePacketSizeError, publicCaseReference } from "./casePacketArchive.js";

export async function buildCasePacket(item, readFile, details = null, { lang = "en", timeZone, madeBy = "", t, now = new Date() } = {}) {
  if (lang === "es" && !await loadLanguage(lang)) throw new Error("Spanish case packet translations could not be loaded");
  // Both languages read the catalogue. A production build leaves only part of
  // the English area modules whole, so reading one directly lost words there.
  const label = (key, vars) => translate(lang, key, vars);
  return buildPortableCasePacket(item, readFile, details, {
    lang, timeZone, madeBy, label, now,
    intakeLabel: (key) => label(`caseIntake.${key}`),
    typeLabel: (value) => caseTypeLabel(value, t ?? label),
    pdfName: "case-packet-summary.pdf",
  });
}
