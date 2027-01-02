// The database puts these words in place of the name when a person deletes
// their account (private.stamp_channel_post_author, and the member
// messages kept under a preservation order).
const DELETED_ACCOUNT_NAME = "Deleted account";

/** An author's name as stored, or "Deleted account" in the reader's language. */
export function postAuthorName(name, t) {
  return name === DELETED_ACCOUNT_NAME ? t("app.deletedAccount") : name;
}
