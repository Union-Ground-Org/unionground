// The words the database stores for a notice in this edition. A migration that
// adds a notice may carry other words; 20261221067272 sets the stored ones, and
// 20261221067277 rewords the co-sign notices after it.
import { loadMigrationSql } from "./migration.js";

const files = ["stored_notices_in_this_editions_words", "left_out_switches_held_and_small_repairs"];
const rows = new Map(files.flatMap((file) => [...loadMigrationSql(file).matchAll(/^ {6}\('([^']+)', '(en|es)', '(?:[^']|'')*', '(?:[^']|'')*', '((?:[^']|'')*)', '((?:[^']|'')*)'\)/gmu)])
  .map(([, key, lang, title, body]) => [`${key} ${lang}`, { title: title.replaceAll("''", "'"), body: body.replaceAll("''", "'") }]));

export const storedNoticeWords = (row) => ({ ...row, ...rows.get(`${row.key} ${row.lang}`) });
