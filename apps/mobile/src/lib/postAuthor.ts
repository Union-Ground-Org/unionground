import type { NativeUiText } from './nativeUiCopy';

// The database puts these words in place of the name when a person deletes
// their account (#15592), as on the website (src/lib/postAuthor.js).
const DELETED_ACCOUNT_NAME = 'Deleted account';

/** An author's name as stored, or "Deleted account" in the member's language. */
export function postAuthorName<T extends string | null | undefined>(name: T, t: NativeUiText): T | string {
  return name === DELETED_ACCOUNT_NAME ? t('Deleted account') : name;
}
