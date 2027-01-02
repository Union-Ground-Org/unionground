// The words the database stores for a notice in this edition. A migration that
// adds a notice may carry other words; 20261221067272 sets the stored ones.
import { loadMigrationSql } from "./migration.js";

const rows = new Map([...loadMigrationSql("stored_notices_in_this_editions_words")
  .matchAll(/^ {6}\('([^']+)', '(en|es)', '(?:[^']|'')*', '(?:[^']|'')*', '((?:[^']|'')*)', '((?:[^']|'')*)'\)/gmu)]
  .map(([, key, lang, title, body]) => [`${key} ${lang}`, { title: title.replaceAll("''", "'"), body: body.replaceAll("''", "'") }]));

export const storedNoticeWords = (row) => ({ ...row, ...rows.get(`${row.key} ${row.lang}`) });
