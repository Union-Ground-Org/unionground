import { useId } from "react";
import { memberImportPhonePreview } from "./csv.js";

// Before a member file is uploaded, the Imports tab shows each row's
// phone and the sharing choice it carries, and names a phone the server will
// refuse, so the file can be fixed and chosen again. Rows that need a fix come
// first and rows whose sharing choice has no phone and is not used last, so that
// they push no phone out; the list stops at PREVIEW_LIMIT rows and says
// how many it holds.
const PREVIEW_LIMIT = 50;

export function ImportPhonePreview({ rows, hasSharingColumn, t, count }) {
  const headingId = useId();
  const entries = memberImportPhonePreview(rows);
  if (entries.length === 0) return null;
  const problems = entries.filter((entry) => entry.problem);
  // The server reads the sharing choice only together with a phone.
  const isUnused = (entry) => !entry.phone && !entry.problem;
  const unused = entries.filter(isUnused);
  const shown = [...problems, ...entries.filter((entry) => entry.phone && !entry.problem), ...unused].slice(0, PREVIEW_LIMIT);
  return <section className="member-operations-phone-preview" aria-labelledby={headingId}>
    <h4 id={headingId}>{t("memberOperations.imports.phonePreview.title")}</h4>
    <p className="member-operations-note-inline">{t("memberOperations.imports.phonePreview.help")} {t("memberOperations.imports.rowsCounted")}</p>
    <p className="member-operations-note-inline">{t(hasSharingColumn
      ? "memberOperations.imports.phonePreview.privateRule"
      : "memberOperations.imports.phonePreview.noSharingColumn")}</p>
    {problems.length > 0 && <p className="member-operations-error" role="status">{t(problems.length === 1
      ? "memberOperations.imports.phonePreview.problemsOne"
      : "memberOperations.imports.phonePreview.problems", { count: count(problems.length) })}</p>}
    {unused.length > 0 && <p className="member-operations-note-inline" role="status">{t(unused.length === 1
      ? "memberOperations.imports.phonePreview.unusedChoiceOne"
      : "memberOperations.imports.phonePreview.unusedChoices", { count: count(unused.length) })}</p>}
    <div className="member-operations-phone-table">
      <table>
        <thead><tr>
          <th scope="col">{t("memberOperations.imports.phonePreview.row")}</th>
          <th scope="col">{t("memberOperations.imports.field.member")}</th>
          <th scope="col">{t("memberOperations.imports.field.phone")}</th>
          <th scope="col">{t("memberOperations.imports.field.phone_sharing")}</th>
          <th scope="col">{t("memberOperations.imports.phonePreview.check")}</th>
        </tr></thead>
        <tbody>{shown.map((entry) => <tr key={entry.rowNumber} data-problem={entry.problem || undefined}>
          <td>{count(entry.rowNumber)}</td>
          <td>{entry.member || t("memberOperations.imports.phonePreview.noMember")}</td>
          <td>{entry.phone || t("memberOperations.imports.phonePreview.noPhone")}</td>
          <td>{entry.sharing ? t(`memberOperations.imports.phonePreview.sharing.${entry.sharing}`) : "—"}</td>
          <td className={entry.problem ? "member-operations-phone-problem" : undefined}>{entry.problem
            ? t(`memberOperations.imports.error.${entry.problem}`)
            : t(isUnused(entry) ? "memberOperations.imports.phonePreview.unused" : "memberOperations.imports.phonePreview.ready")}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {entries.length > shown.length && <p className="member-operations-note-inline">{t("memberOperations.imports.phonePreview.limited", { shown: count(shown.length), total: count(entries.length) })}</p>}
  </section>;
}
