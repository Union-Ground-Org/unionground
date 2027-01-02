import { channelReminderNotices } from '../../../../src/lib/channelReminderNoticeCopy.js';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { localizeActivityRow, type ActivityRow } from './activityRows';
import { storedNoticeText } from './storedNoticeWords';
import type { NativeLanguage } from './nativeUiCopy';

// UX-UNIONGROUND-AUDIT-APPS-MIXED-ENGLISH-SPANISH-20261207 (#12858): a system
// notice is stored in the language its recipient had when it was sent. An
// English reader sees each known notice in English, even when it was stored in
// Spanish (audit findings ios-steward-082 and android-steward-097).
const row = (kind: string, title: string, body: string, href?: string): ActivityRow => ({
  id: `${kind}-${title}`, kind, title, body, href, createdAt: '2026-12-07T15:00:00Z', readAt: null,
  notificationIDs: [`${kind}-${title}`], oldestCreatedAt: '2026-12-07T15:00:00Z',
});

it('translates a publication line without changing other content', () => {
  const en = row('general', 'An action you can join was published', '');
  const es = row('general', 'Se publicó una acción en la que puedes participar', '');
  expect(localizeActivityRow(en, 'es')).toEqual({ ...en, title: es.title });
  expect(localizeActivityRow(es, 'en')).toEqual({ ...es, title: en.title });
  expect(localizeActivityRow({ ...en, body: 'Personal note' }, 'es').title).toBe(en.title);
});

it('shows an official reply as one plain line in the reader’s language', () => {
  const en = row('general', 'Your question has an official reply', '');
  const es = row('general', 'Tu pregunta tiene una respuesta oficial', '');
  expect(localizeActivityRow(en, 'es')).toEqual({ ...en, title: es.title });
  expect(localizeActivityRow(es, 'en')).toEqual({ ...es, title: en.title });
  const written = { ...en, body: 'Fictional detail' };
  expect(localizeActivityRow(written, 'es')).toEqual(written);
});

// #15869: the first Steward of a case is no change of Steward.
it('tells a worker that their issue has a committee member now, in the reader’s language', () => {
  const en = row('cases', 'Your issue has a committee member now', 'Open Issues to see who it is.', '/feature/cases');
  const es = row('cases', 'Tu asunto ya tiene un miembro del comité a cargo', 'Abre Asuntos para ver quién lo lleva.', '/feature/cases');
  expect(localizeActivityRow(en, 'es')).toEqual({ ...en, title: es.title, body: es.body });
  expect(localizeActivityRow(es, 'en')).toEqual({ ...es, title: en.title, body: en.body });
});

it.each([
  ['New message from your committee member', 'Nuevo mensaje de tu miembro del comité'],
  ['New message from a worker', 'Nuevo mensaje de un trabajador'],
])('translates the worker–Committee message notice "%s" in both directions while keeping its conversation link', (enTitle, esTitle) => {
  const href = '/conversation/5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
  const en = row('messages', enTitle, 'Open Messages to read it.', href);
  const es = row('messages', esTitle, 'Abre Mensajes para leerlo.', href);
  expect(localizeActivityRow(en, 'es')).toEqual({ ...en, title: esTitle, body: 'Abre Mensajes para leerlo.' });
  expect(localizeActivityRow(es, 'en')).toEqual({ ...es, title: enTitle, body: 'Open Messages to read it.' });
  const written = { ...en, body: 'Custom text' };
  expect(localizeActivityRow(written, 'es')).toEqual(written);
});

describe('a notice stored in Spanish, read in English', () => {
  it.each([
    ['appointments', 'Cita próxima', 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.',
      'One-on-one coming up', 'You have a one-on-one within the next day. Open One-on-ones for the details.'],
    ['messages', 'Nuevo mensaje', 'Tienes un mensaje nuevo en Union Ground.', 'New message', 'You have a new message in Union Ground.'],
    ['deadlines', 'Se acerca el plazo de un asunto', 'El plazo de un asunto vence en 3 días. Abre Asuntos para ver los detalles.',
      'Issue deadline approaching', 'An issue deadline is 3 days away. Open Issues for the details.'],
    ['deadlines', 'Se acerca un plazo de un asunto asignado', 'Un plazo de un asunto asignado a ti vence en 12 días. Abre Seguimiento de asuntos para ver los detalles.',
      'Assigned issue deadline approaching', 'A deadline on an issue assigned to you is 12 days away. Open Issue work for the details.'],
  ])('shows the %s notice "%s" in English', (kind, title, body, englishTitle, englishBody) => {
    expect(localizeActivityRow(row(kind, title, body), 'en')).toMatchObject({ title: englishTitle, body: englishBody });
  });

  it('keeps the committee member reminder a read-only English row', () => {
    const shown = localizeActivityRow(row('appointments', 'Reunión individual de trabajador en breve',
      'Una reunión individual de tu agenda de miembro del comité comienza dentro de una hora.', '/feature/appointments'), 'en');
    expect(shown).toMatchObject({ title: 'Worker one-on-one soon', body: 'A one-on-one on your committee member schedule starts within the hour.' });
    expect(shown.href).toBeUndefined();
  });

  it('still shows the same notice in Spanish to a Spanish reader', () => {
    expect(localizeActivityRow(row('appointments', 'Cita próxima', 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.'), 'es'))
      .toMatchObject({ title: 'Cita próxima', body: 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.' });
  });

  it('never rewrites what a person wrote, or a near match', () => {
    for (const written of [
      row('messages', 'Gracias', '¡Gracias!'),
      row('general', 'Cita próxima', 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.'),
      row('appointments', 'Cita próxima', 'Tienes una cita dentro del próximo día.'),
      row('deadlines', 'Se acerca el plazo de un asunto', 'El plazo de un asunto vence en 9 días. Abre Asuntos para ver los detalles.'),
    ]) {
      const shown = localizeActivityRow(written, 'en');
      expect([shown.title, shown.body]).toEqual([written.title, written.body]);
    }
  });
});

// Every notice the app recognises in English must also be recognised in the
// Spanish the database stores for it (private.notification_copy, the latest
// definition of each key), so the two copies cannot drift apart.
describe('the database Spanish copy of each recognised notice', () => {
  const migrations = new URL('../../../../supabase/migrations/', import.meta.url);
  const copy = new Map<string, { title: string; body: string }>();
  const tuple = /\('([a-z0-9_.]+)',\s*'(en|es)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/g;
  for (const file of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(file, migrations), 'utf8');
    if (!sql.includes('notification_copy')) continue;
    for (const [, key, lang, title, body] of sql.matchAll(tuple)) {
      copy.set(`${key}/${lang}`, { title: (title ?? '').replaceAll("''", "'"), body: (body ?? '').replaceAll("''", "'") });
    }
  }
  // The app puts a stored text in this edition's words before it reads the row.
  const stored = (kind: string, title: string, body: string) => row(kind, storedNoticeText(title), storedNoticeText(body));
  const kinds = ['appointments', 'messages', 'general', 'cases', 'votes', 'events', 'deadlines', 'tasks', 'forms'];
  const pairs = [...copy.entries()].filter(([id]) => id.endsWith('/en')).map(([id, en]) => [id.slice(0, -3), en, copy.get(`${id.slice(0, -3)}/es`)] as const)
    .filter(([, en, es]) => es && !/\{[a-z_]+\}/.test(en.title + en.body));

  it('finds the copy table and the audit notices in it', () => {
    expect(copy.get('appointment.reminder.day/es')).toEqual({ title: 'Cita próxima', body: 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.' });
    expect(pairs.length).toBeGreaterThan(30);
  });

  it('maps back to English for every notice the app shows in Spanish', () => {
    let recognised = 0;
    for (const [key, en, es] of pairs) {
      const kind = kinds.find((candidate) => localizeActivityRow(stored(candidate, en.title, en.body), 'es').title !== storedNoticeText(en.title));
      if (!kind || !es) continue;
      recognised += 1;
      // Stored in Spanish, it reads exactly like the same notice stored in English.
      const english = localizeActivityRow(stored(kind, en.title, en.body), 'en');
      expect(localizeActivityRow(stored(kind, es.title, es.body), 'en'), key).toMatchObject({ title: english.title, body: english.body, href: english.href });
    }
    expect(recognised).toBeGreaterThan(30);
  });
});

describe('the notice that a worker deleted their account (#15744)', () => {
  const en = 'They deleted their Union Ground account on December 24, 2026 and are no longer in the worker list.';
  const es = 'Eliminó su cuenta de Union Ground el 24 de diciembre de 2026 y ya no aparece en la lista de trabajadores.';
  function reads(english: string, spanish: string): void {
    const inEnglish: ActivityRow = { ...row('general', english, en), copyKey: 'chapter.member_account_deleted' };
    const inSpanish: ActivityRow = { ...row('general', spanish, es), copyKey: 'chapter.member_account_deleted' };
    expect(localizeActivityRow(inEnglish, 'en')).toEqual({ ...inEnglish, body: en });
    expect(localizeActivityRow(inSpanish, 'es')).toEqual({ ...inSpanish, body: es });
    expect(localizeActivityRow(inEnglish, 'es')).toEqual({ ...inEnglish, title: spanish, body: es });
    expect(localizeActivityRow(inSpanish, 'en')).toEqual({ ...inSpanish, title: english, body: en });
  }
  it('shows it in the language of the reader', () => {
    reads('Wren deleted their account', 'Wren eliminó su cuenta');
    reads('A worker deleted their account', 'Un trabajador eliminó su cuenta');
  });
});

// #16151: the notice names the chapter; both languages are recognised by the
// notice's own key, and words a person wrote are never rewritten.
describe('a form that no committee member can read', () => {
  const english = { title: 'A form is waiting and no committee member can read it', body: 'This is in Alder North. The form may have a deadline. Assign a committee member so that somebody can read it.' };
  const spanish = { title: 'Hay un formulario en espera y nadie puede leerlo', body: 'Es en Alder North. El formulario puede tener un plazo. Asigna a alguien como miembro del comité para que pueda leerlo.' };
  it('reads in the reader\'s language whichever one it was stored in', () => {
    for (const stored of [english, spanish]) {
      const item = { ...row('forms', stored.title, stored.body), copyKey: 'form.steward.missing' };
      expect(localizeActivityRow(item, 'en')).toEqual({ ...item, ...english });
      expect(localizeActivityRow(item, 'es')).toEqual({ ...item, ...spanish });
      expect(localizeActivityRow({ ...item, copyKey: null }, 'es')).toEqual({ ...item, copyKey: null });
    }
  });
});

describe('signed-in setback recognition', () => {
  it('preserves an ambiguous name, wrong key, wrong kind and near match', () => {
    const title = 'Sugerencia de invitación no aprobada';
    const body = 'No se aprobó tu sugerencia de invitar a Rosa a Norte. Revisa Solicitudes o pregunta a un miembro del comité qué puedes hacer ahora.';
    const item = { ...row('general', title, body), copyKey: 'requests.suggestion.declined' };
    for (const change of [
      { body: body.replace('Rosa', 'Rosa a María') }, { kind: 'forms' }, { copyKey: 'other' },
      { body: body + ' Más.' }, { title: title + ' hoy' },
    ]) {
      const stored = { ...item, ...change };
      expect(localizeActivityRow(stored, 'en')).toEqual(stored);
    }
  });

  it('translates filled legacy Spanish notices before the English early return', () => {
    const stored = row('general', 'Solicitud de liderazgo cerrada',
      'Tu solicitud para dirigir Árbol no entró en vigor porque la campaña ya no cumple las condiciones.');
    expect(localizeActivityRow(stored, 'en')).toEqual({
      ...stored, title: 'Campaign leadership claim closed',
      body: 'Your claim to lead Árbol did not take effect because the campaign no longer qualifies.',
    });
    const unrelated = { ...stored, copyKey: 'other' };
    expect(localizeActivityRow(unrelated, 'en')).toEqual(unrelated);
  });
});

// #15601: the database puts these words where a name was, in the language the
// notice was written in; the reader sees them in theirs.
describe('a notice whose person has no account', () => {
  it.each<[string, string, string, NativeLanguage, 'title' | 'body', string]>([
    ['tasks', 'Deleted account assigned you a task', 'Open Tasks to see what is on your list.', 'es', 'title', 'Cuenta eliminada te asignó una tarea'],
    ['tasks', 'Cuenta eliminada te asignó una tarea', 'Abre Tareas para ver tu lista.', 'en', 'title', 'Deleted account assigned you a task'],
    ['tasks', 'New task comment', 'Someone added an update to a task you follow.', 'es', 'body', 'Alguien agregó una actualización a una tarea que sigues.'],
    ['tasks', 'A task was archived', 'Deleted account archived a task that was on your list.', 'es', 'body', 'Cuenta eliminada archivó una tarea que estaba en tu lista.'],
    ['cases', 'Deleted account mentioned you on an issue note', 'Open Issue work to read the note.', 'es', 'title', 'Cuenta eliminada te mencionó en una nota de un asunto'],
    ['general', 'Pair Someone with a mentor', 'Someone joined Norte. Open Worker support, then Mentorship, to pair them with a mentor.', 'es', 'title', 'Asigna un mentor a Alguien'],
    ['general', 'Role requested', 'Deleted account asked for a staff role in Norte. Approve or decline it under Requests.', 'es', 'body', 'Cuenta eliminada pidió un rol de personal en Norte. Apruébalo o recházalo en Solicitudes.'],
  ])('%s: %s', (kind, title, body, language, field, shown) => {
    expect(localizeActivityRow(row(kind, title, body), language)[field]).toBe(shown);
  });
});

// #15796: a role or a region was given, changed or ended. The words the
// database filled in (a role's name, a range of days) follow the reader too.
describe('a notice about a role', () => {
  type Text = [string, string];
  const given: [string, Text, Text] =
    ['role.given', ['You now have the Committee member role in Alder', 'Ana Ruiz gave you this role. Access history on the website shows every change to your roles.'],
      ['Ahora tienes el rol de Miembro del comité en Alder', 'Ana Ruiz te dio este rol. El Historial de acceso del sitio web muestra cada cambio en tus roles.']];
  const pairs: (typeof given)[] = [
    given,
    ['role.region_given', ['You now cover North as Regional rep', 'Ana Ruiz gave you this region in Alder Union. Access history on the website shows every change to your roles.'],
      ['Ahora cubres North como Representante regional', 'Ana Ruiz te asignó esta región en Alder Union. El Historial de acceso del sitio web muestra cada cambio en tus roles.']],
    ['role.acting_given', ['You are named acting Campaign chair in Alder', 'Someone in your campaign named you. The days: January 4, 2027 through February 1, 2027.'],
      ['Tienes el cargo interino de Presidencia de campaña en Alder', 'Una persona de tu campaña te nombró. Los días: 4 de enero de 2027 al 1 de febrero de 2027.']],
  ];

  // The database stores its own role names; the notice shows this edition's.
  const SERVER_NAMES: readonly Text[] = [['Committee member', 'Steward'], ['Miembro del comité', 'Delegado/a'], ['Campaign chair', 'President'], ['Presidencia de campaña', 'Presidente/a'], ['Someone in your campaign', 'Someone in your union'], ['Una persona de tu campaña', 'Una persona de tu sindicato']];
  const asStored = (text: string) => SERVER_NAMES.reduce((words, [shown, server]) => words.replace(shown, server), text);
  it.each(pairs)('reads %s in either language, whichever it was stored in', (copyKey, en, es) => {
    for (const stored of [en, es]) {
      const item = { ...row('general', asStored(stored[0]), asStored(stored[1])), copyKey };
      expect(localizeActivityRow(item, 'en')).toEqual({ ...item, title: en[0], body: en[1] });
      expect(localizeActivityRow(item, 'es')).toEqual({ ...item, title: es[0], body: es[1] });
    }
  });

  it('leaves the text alone when the key or the wording is another', () => {
    const item = { ...row('general', given[1][0], given[1][1]), copyKey: 'role.given' };
    for (const change of [{ copyKey: 'other' }, { body: item.body + ' More.' }]) {
      expect(localizeActivityRow({ ...item, ...change }, 'es')).toEqual({ ...item, ...change });
    }
  });
});

// #16532: a channel reminder that was due and did not go out. The same texts as the website.
it('reads the notice about a stopped channel reminder in either language, whichever it was stored in', () => {
  for (const [copyKey, copy] of channelReminderNotices) {
    const text = (language: NativeLanguage) => ({ title: copy[language][0]!.replace('{value}', 'Night shift'), body: copy[language][1]! });
    const [en, es] = [text('en'), text('es')];
    for (const stored of [en, es]) {
      const item = { ...row('messages', stored.title, stored.body), copyKey };
      expect(localizeActivityRow(item, 'en')).toEqual({ ...item, ...en });
      expect(localizeActivityRow(item, 'es')).toEqual({ ...item, ...es });
      expect(localizeActivityRow({ ...item, body: 'Other words' }, 'es')).toEqual({ ...item, body: 'Other words' });
    }
  }
});

// #16739: a Steward whose open chapter does not list the case.
it.each([
  ['An issue assigned to you was closed', 'The Committee desk lists it while a campaign where you are a committee member is open. Any deadline on it keeps running.',
    'Se cerró un asunto que tienes asignado', 'El Escritorio del comité lo muestra cuando está abierta una campaña donde tienes el rol de miembro del comité. Si tiene plazos, siguen corriendo.'],
  ['An issue assigned to you was closed', 'Your Committee desk does not list it. Ask your campaign lead about it. Any deadline on it keeps running.',
    'Se cerró un asunto que tienes asignado', 'Tu Escritorio del comité no lo muestra. Pregunta por el asunto a tu líder de campaña. Si tiene plazos, siguen corriendo.'],
  ['Several issues assigned to you were closed', 'The Committee desk lists them while a campaign where you are a committee member is open. Any deadline on them keeps running.',
    'Se cerraron varios asuntos que tienes asignados', 'El Escritorio del comité los muestra cuando está abierta una campaña donde tienes el rol de miembro del comité. Si tienen plazos, siguen corriendo.'],
  ['Several issues assigned to you were closed', 'Your Committee desk does not list all of them. Ask your campaign lead about them. Any deadline on them keeps running.',
    'Se cerraron varios asuntos que tienes asignados', 'Tu Escritorio del comité no los muestra todos. Pregunta por ellos a tu líder de campaña. Si tienen plazos, siguen corriendo.'],
  ['An issue assigned to you is open again', 'The Committee desk lists it while a campaign where you are a committee member is open.',
    'Un asunto que tienes asignado está abierto de nuevo', 'El Escritorio del comité lo muestra cuando está abierta una campaña donde tienes el rol de miembro del comité.'],
  ['An issue assigned to you is open again', 'Your Committee desk does not list it. Ask your campaign lead about it.',
    'Un asunto que tienes asignado está abierto de nuevo', 'Tu Escritorio del comité no lo muestra. Pregunta por el asunto a tu líder de campaña.'],
  ['Several issues assigned to you are open again', 'The Committee desk lists them while a campaign where you are a committee member is open.',
    'Varios asuntos que tienes asignados están abiertos de nuevo', 'El Escritorio del comité los muestra cuando está abierta una campaña donde tienes el rol de miembro del comité.'],
  ['Several issues assigned to you are open again', 'Your Committee desk does not list all of them. Ask your campaign lead about them.',
    'Varios asuntos que tienes asignados están abiertos de nuevo', 'Tu Escritorio del comité no los muestra todos. Pregunta por ellos a tu líder de campaña.'],
])('says where a closed or reopened issue is listed, in the reader\u2019s language: %s %s', (enTitle, enBody, esTitle, esBody) => {
  const [en, es] = [row('cases', enTitle, enBody, '/work'), row('cases', esTitle, esBody, '/work')];
  expect(localizeActivityRow(en, 'es')).toEqual({ ...en, title: esTitle, body: esBody });
  expect(localizeActivityRow(es, 'en')).toEqual({ ...es, title: enTitle, body: enBody });
});

// #15838: the stored Spanish names the phone's own pages, which have the website's names.
it('reads a stored urgent alert notice with the page names in Spanish, and in English', () => {
  const stored = { ...row('cases', 'Un trabajador envió una alerta urgente', 'Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.'), copyKey: 'steward.request.alert' };
  expect(localizeActivityRow(stored, 'es')).toMatchObject({ title: 'Un trabajador envió una alerta urgente', body: 'Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.' });
  expect(localizeActivityRow(stored, 'en')).toMatchObject({ title: 'A worker sent an urgent alert', body: 'Open Worker support, then Emergency rights, to see it.' });
});
