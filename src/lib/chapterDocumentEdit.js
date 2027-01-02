import { stamped } from "./sharedFormEdit.js";
import { SharedEditStop, readStored } from "./useSharedFormEdit.js";

// The two editors of a chapter document, in the Product hub's Library and in the
// chapter office, over the one save function.
export function documentValues(row) {
  return {
    title: row?.title ?? "", documentType: row?.document_type || "other", summary: row?.summary ?? "",
    body: row?.body ?? "", visibility: row?.visibility || "chapter", status: row?.status ?? "draft",
  };
}

const STATUS_STOPS = { archived: "documentArchived", published: "documentPublished", draft: "documentDraft" };

export const readDocumentNow = async (read, id) => {
  const row = await readStored(() => read(id));
  return stamped(documentValues(row), row.updated_at);
};

// Publishing stops once when a colleague changed the text or who can read it,
// and says which: the office form does not show who can read it at all.
const PUBLISHED_FIELDS = ["title", "summary", "body", "visibility"];
function unseenStop(found, sent) {
  const reason = found.includes("visibility") ? `${found.length > 1 ? "unseenBoth" : "unseenReaders"}${sent.visibility === "staff" ? "Staff" : "Chapter"}` : "unseen";
  return new SharedEditStop(reason, "unseenClosed");
}

// Every field to send, from the document as it is stored now, with that
// document as `seen`: the database refuses the save when it has changed since.
// `status`: the one this action gives the document, null for a plain save.
export function checkDocument(edit, now, status = null) {
  const publishing = status === "published";
  const checked = edit.check(now, { ...(status ? { outcome: { status } } : {}), unseen: publishing ? PUBLISHED_FIELDS : [], unseenStop, watch: "status", stopFor: (status) => STATUS_STOPS[status] });
  const { status: _status, ...values } = checked.values;
  // Published by the form's own last save already: not a second new version.
  return { ...checked, values: { ...values, seen: now, ...(checked.repeated ? { repeated: true } : {}) } };
}
