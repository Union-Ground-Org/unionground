import "../lib/i18n/features/caseNotesStrings.js";

// Who can read a case note, before the note is saved: one sentence that names
// them, where to keep what nobody else should see, and the whole notice, every sentence kept, behind one control.
// `many`: the same note goes to several cases, each with its own readers.
export function CaseNoteReaders({ t, many = false }) {
  return <div className="case-note-readers">
    <p>{t(many ? "caseNotes.bulkNoteReaders" : "caseNotes.noteReaders")}</p>
    <p>{t("caseNotes.notePrivate")}</p>
    <details>
      <summary>{t("caseNotes.noteReadersDetails")}</summary>
      <p>{t(many ? "caseNotes.bulkNoteAudience" : "caseNotes.noteAudience")}</p>
    </details>
  </div>;
}
