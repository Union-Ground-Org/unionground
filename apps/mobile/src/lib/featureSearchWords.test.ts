// Record #16176: the plain words people type for a feature, English and
// Spanish, each with the row of All features that must answer to it. Search
// uses the same words and the same role filter.
import { describe, expect, it } from 'vitest';
import { matchingSearchTools, searchableToolGroups } from '../features/searchTools';
import { featureNameHolds, type LiveStaffRole } from './hatFunctions';
import { nativeCatalogLabel, nativeFeatureMatches } from './nativeUiCopy';

const MEMBER_WORDS: Record<string, string> = {
  compass: 'assistant; asistente',
  'member-support': 'emergency, emergency rights, urgent, urgent help, alert, safety, unsafe work, danger, accommodation, disability, hr, human resources, onboarding, new worker, mentor, mentoring; emergencia, emergencias, urgente, alerta, seguridad, trabajo inseguro, peligro, adaptaciones, discapacidad, rr. hh., rr.hh., rrhh, recursos humanos, orientación, mentoría',
  rights: 'rights, law, legal, discipline, retaliation, harassment, weingarten; derechos, ley, leyes, disciplina, represalias, acoso',
  cases: 'issue, complaint; asunto, asuntos, reclamo, agravio, asunto, presentar un asunto',
  forms: 'form, fmla, leave, family leave, medical leave, telework, paperwork; formulario, licencia, permiso, teletrabajo, papeleo',
  workload: 'log, hours, overtime, time log; horas, horas extra, horas extras, sobretiempo, carga de trabajo',
  numbers: 'reports, score, stats, participation; informes, puntuación, estadísticas, participación',
  pay: 'pay, wage, wages, salary, back pay, pay scale; pago, salario, sueldo, sueldos, paga, tabla salarial',
  messages: 'message, chat, inbox, talk to my committee member; mensaje, chatear, bandeja de entrada, conversación, hablar con mi miembro del comité',
  appointments: 'one-on-one, book, meet with a committee member; cita, reservar, reunirme con el comité',
  voting: 'vote, election, elections, survey, ballot; votar, voto, elección, elecciones, encuesta, papeleta',
  voice: 'complaint, concern, suggestion, idea, feedback; asunto, inquietud, sugerencia, idea, comentarios',
  qa: 'question, ask, answers; pregunta, preguntar, respuestas',
  events: 'event, calendar, meeting, meetings, rsvp; reunión, calendario, reunión, reuniones',
  actions: 'petition, rally, picket, protest, volunteer; petición, manifestación, piquete, protesta, voluntariado',
  hub: 'documents, briefings; documentos, resúmenes',
  notifications: 'alerts, reminders, notices; alertas, avisos, recordatorios',
  profile: 'my details; mis datos',
  settings: 'password, language, theme, privacy, security, phone number, sign out; contraseña, idioma, tema, privacidad, seguridad, teléfono, cerrar sesión',
};
const STAFF_WORDS: [LiveStaffRole, Record<string, string>][] = [
  ['steward', {
    steward: 'issue work; gestión de asuntos',
    'steward-messages': 'committee messages; mensajes de los trabajadores',
    'steward-workload': 'statistics, trends; estadísticas, tendencias',
    'steward-caseload': 'issues, assigned to me; asuntos, asignados',
    'steward-requests': 'help requests, representation; pedidos de ayuda, representación',
    'steward-appointments': 'meetings, availability; reuniones, disponibilidad',
    'steward-broadcasts': 'announcement, notice; anuncio, aviso',
    'steward-workplace-issues': 'safety, hazard; seguridad, peligro',
    'steward-forms': 'review a form; revisar un formulario',
    'steward-email-intake': 'email; correo electrónico',
    campaigns: 'ballot, poll; votación, sondeo',
    'events-desk': 'meeting, calendar; reunión, calendario',
    partners: 'partnership, mou; alianza, convenio',
  }],
  ['coordinator', {
    coordinator: 'issues, overdue; asuntos, vencidos',
    'coordinator-people': 'organizing, contacts; organización, contactos',
    'coordinator-cases': 'issues, assign; asuntos, asignar',
  }],
  ['admin', {
    admin: 'connections; conexiones',
    'chapter-invitations': 'invite, add a worker; invitar, agregar un trabajador',
    'admin-access': 'roles, permissions, worker directory; permisos, directorio de trabajadores',
    'chapter-notices': 'announcement; anuncio',
    'admin-events': 'meeting; reunión',
    'chapter-health': 'score; puntuación',
  }],
  ['vp', { vp: 'campaign score; puntuación de la campaña' }],
];
const ORGANIZATION_WORDS: [LiveStaffRole, Record<string, string>][] = [
  ['admin', {
    'organization-map': 'org chart, employer, leaders; organigrama, empleador, dirigentes',
    analytics: 'stats, statistics, reports; estadísticas, informes',
    operations: 'audit, audit log; auditoría, registro de auditoría',
    integrations: 'connections; conexiones',
    'organization-groups': 'subgroups; subgrupos',
  }],
  ['advisor', { advisor: 'campaign score; puntuación de la campaña' }],
];
const split = (words: string) => words.split(/[,;]/u).map((word) => word.trim()).filter(Boolean);
const rows = (table: Record<string, string>) => Object.entries(table).flatMap(([key, words]) => split(words).map((word): [string, string] => [word, key]));
const found = (query: string, chapter: LiveStaffRole[], organization: LiveStaffRole[] = []) => searchableToolGroups(chapter, organization, true)
  .flatMap((group) => group.items).filter((item) => nativeFeatureMatches(item, query)).map((item) => item.key);

describe('the plain words for a feature', () => {
  it.each(rows(MEMBER_WORDS))('a worker who types "%s" finds %s', (word, key) => { expect(found(word, [])).toContain(key); });
  it.each(STAFF_WORDS.flatMap(([role, table]) => rows(table).map(([word, key]): [string, string, string] => [role, word, key])))('as %s, "%s" finds %s', (role, word, key) => {
    expect(found(word, [role as LiveStaffRole])).toContain(key);
  });
  it.each(ORGANIZATION_WORDS.flatMap(([role, table]) => rows(table).map(([word, key]): [string, string, string] => [role, word, key])))('for the whole organization as %s, "%s" finds %s', (role, word, key) => {
    expect(found(word, [], [role as LiveStaffRole])).toContain(key);
  });

  const ROLES: LiveStaffRole[] = ['steward', 'coordinator', 'advisor', 'admin', 'vp'];
  const everyRow = (role: LiveStaffRole) => searchableToolGroups([role], [role], true).flatMap((group) => group.items);
  const tables = [MEMBER_WORDS, ...[...STAFF_WORDS, ...ORGANIZATION_WORDS].map(([, table]) => table)];

  it('leaves no row of any drawer without a word in each language', () => {
    // Search does not offer itself, and the drawer shows Chapter memberships as Roles.
    const known = new Set(['search', 'chapter-memberships',
      // Rows only this edition has; their own names are the plain words.
      'my-campaign', 'rewards', 'coordinator-funnel', 'recognition', 'steward-checkins', 'tasks', 'vp-priorities', ...tables.flatMap((table) => Object.keys(table).filter((key) => table[key]!.split(';').length === 2))]);
    expect([...new Set(ROLES.flatMap(everyRow).map((item) => item.key))].filter((key) => !known.has(key))).toEqual([]);
  });

  it('finds a staff desk for nobody whose drawer does not list it', () => {
    const member = new Set(searchableToolGroups([]).flatMap((group) => group.items).map((item) => item.key));
    for (const word of tables.flatMap((table) => rows(table).map(([query]) => query))) {
      for (const key of found(word, [])) expect(member.has(key), `${word}: ${key}`).toBe(true);
      const steward = new Set(everyRow('steward').map((item) => item.key));
      for (const key of found(word, ['steward'])) expect(steward.has(key), `${word}: ${key}`).toBe(true);
    }
    expect(found('audit log', [])).toEqual([]);
    expect(found('auditoría', ['steward'])).toEqual([]);
  });

  it('sends nobody who types immigration or police to a page that cannot help with it', () => {
    for (const word of ['ice', 'immigration', 'police', 'inmigración', 'migra', 'policía']) {
      expect(found(word, []), word).toEqual([]);
      expect(found(word, ['steward']), word).toEqual([]);
    }
    // A short search starts a word: "ice" is not found inside "notices" or "licencia".
    expect(found('not', [])).toContain('notifications');
    expect(found('tices', [])).toContain('notifications');
    // Digits-only case-number suffixes and non-space scripts still match anywhere (#16425).
    expect(featureNameHolds('GR-2026-45872', '872')).toBe(true);
    expect(featureNameHolds('王小明', '小明')).toBe(true);
    expect(featureNameHolds('Notices', 'ice')).toBe(false);
  });

  it('gives the main Search the same rows', () => {
    const label = (item: { label: string }) => nativeCatalogLabel('es', item.label);
    expect(matchingSearchTools(searchableToolGroups([]), 'emergencia', label).map((row) => row.title)).toEqual(['Apoyo para trabajadores']);
    expect(matchingSearchTools(searchableToolGroups([]), 'zzz', label)).toEqual([]);
  });
});
