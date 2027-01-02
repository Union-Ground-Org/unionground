import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { localizeActivityRow, type ActivityRow } from './activityRows';
import { storedNoticeText } from './storedNoticeWords';

// The database stores every notice in this edition's words since this
// migration; a row sent before it keeps the older words. The phone matches a
// notice by its text, so both must read the same here.
const MIGRATIONS = ['20261221067272_stored_notices_in_this_editions_words.sql', '20261221067277_left_out_switches_held_and_small_repairs.sql'];
const sql = MIGRATIONS.map((name) => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), 'utf8')).join('\n');
const quoted = "'((?:[^']|'')*)'";
const plain = (text: string | undefined) => (text ?? '').replaceAll("''", "'").replace(/\{[a-z_]+\}/gu, 'Ana');
const notices = [...sql.matchAll(new RegExp(`\\(${quoted}, '(en|es)', ${quoted}, ${quoted}, ${quoted}, ${quoted}\\)`, 'gu'))]
  .map((row) => ({ name: `${row[1]} (${row[2]})`, before: [plain(row[3]), plain(row[4])], now: [plain(row[5]), plain(row[6])] }));

describe('notices as the database stores them', () => {
  it('reads both migrations whole', () => { expect(notices).toHaveLength(237); });
  it.each(notices)('shows $name the same, stored before or after the rewording', ({ before, now }) => {
    expect(now.map(storedNoticeText)).toEqual(before.map(storedNoticeText));
  });
});

// Six database functions write their sentences themselves (20261221067270).
const functionNotices: [string, string, string, string, string, string][] = [
  ['forms', 'Form approved', "Intake — reviewed and approved by your steward. Your Union Ground official filing copy is ready to download. Open Forms to read your steward's note.",
    'Form approved', "Intake — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download. Open Forms to read your committee member's note.", 'Formulario aprobado'],
  ['forms', 'Formulario aprobado', 'Intake — revisado y aprobado por tu delegado. Ya puedes descargar tu copia oficial de Union Ground. Abre Formularios para leer la nota de tu delegado.',
    'Formulario aprobado', 'Intake — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground. Abre Formularios para leer la nota de tu miembro del comité.', 'Formulario aprobado'],
  ['forms', 'Form returned', 'Intake — returned by your steward for changes. Open Forms to read the note.',
    'Form returned', 'Intake — returned by your committee member for changes. Open Forms to read the note.', 'Formulario devuelto'],
  ['forms', 'Formulario devuelto', 'Intake — devuelto por tu delegado para cambios. Abre Formularios para leer su nota.',
    'Formulario devuelto', 'Intake — devuelto por tu miembro del comité para cambios. Abre Formularios para leer su nota.', 'Formulario devuelto'],
  ['general', 'Your steward changed', '', 'Your committee member changed', '', 'Cambió tu miembro del comité'],
  ['general', 'Cambió tu delegado', '', 'Cambió tu miembro del comité', '', 'Cambió tu miembro del comité'],
  ['messages', 'Scheduled message not sent', "Your chapter has no steward assigned yet, so a message you scheduled was not sent. To reach someone now, contact your chapter's officers, such as the chapter President or Admin.",
    'Scheduled message not sent', "Your campaign has no committee member assigned yet, so a message you scheduled was not sent. To reach someone now, contact your campaign's officers, such as the campaign chair or an Admin.", 'No se envió tu mensaje programado'],
];

describe('notices the database functions write', () => {
  const languages: ('en' | 'es')[] = ['en', 'es'];
  const show = (kind: string, title: string, body: string, language: 'en' | 'es') => {
    const row = { id: 'n', kind, title: storedNoticeText(title), body: storedNoticeText(body), readAt: null, createdAt: '2026-12-16T20:00:00Z', notificationIDs: ['n'], oldestCreatedAt: '2026-12-16T20:00:00Z' } as ActivityRow;
    const shown = localizeActivityRow(row, language);
    return [shown.title, shown.body];
  };
  it.each(functionNotices)('shows a %s notice stored as "%s" the same in the older and the newer words', (kind, oldTitle, oldBody, title, body, spanishTitle) => {
    for (const language of languages) {
      const shown = show(kind, title, body, language);
      expect(show(kind, oldTitle, oldBody, language)).toEqual(shown);
      expect(shown.join(' ')).not.toMatch(/\b(?:steward|chapter|delegado|capítulo)\b/iu);
    }
    expect(show(kind, title, body, 'es')[0]).toBe(spanishTitle);
  });
  it('names a channel post without an author in the newer words', () => {
    expect(storedNoticeText('A chapter member mentioned you in a chapter channel')).toBe('A campaign worker mentioned you in a campaign channel');
  });
});
