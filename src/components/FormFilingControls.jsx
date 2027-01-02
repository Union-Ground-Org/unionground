import { EvidenceUpload } from "./EvidenceUpload.jsx";
import { ArchivedFilesPanel } from "./ArchivedFilesPanel.jsx";
import { FormFilingFields } from "./FormFilingFields.jsx";

// Only the member editor can add or restore attachments. The steward
// renders the same filing fields without downloading these two tools.
function FileTools({ t, busy, archiveRefresh, onUpload, onLoad, onRestore, onDelete, onRestored }) {
  return <>
    {onUpload && <EvidenceUpload label={t("addFile")} disabled={busy !== ""} onUpload={onUpload} />}
    {onLoad && onRestore && <ArchivedFilesPanel help="archivedFiles.formHelp" disabled={busy !== ""} refreshKey={archiveRefresh}
      onLoad={onLoad} onRestore={onRestore} onDelete={onDelete} onRestored={onRestored} />}
  </>;
}

export function FormFilingControls(props) {
  return <FormFilingFields {...props} FileTools={FileTools} />;
}
