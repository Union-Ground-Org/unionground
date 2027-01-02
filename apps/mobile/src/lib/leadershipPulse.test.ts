import { describe, expect, it, vi } from 'vitest';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { leadershipHat, leadershipPulse, leadershipPulseForDisplay, MEMBERSHIP_HIDDEN, organizationFloor, type LeadershipHat, type LeadershipInput, type LeadershipRead } from './leadershipPulse';
const read = (data: unknown): LeadershipRead => ({ data, error: null });
const now = new Date('2026-11-01T12:00:00-05:00');
// The organization floors the server reports in the staff scope (never below 25).
const floors = { privacy: 25, chapterHealth: 25 };
function vp(): LeadershipInput { return { floors, overview: read({ memberCount: 100, newThisYear: 30, turnout: { totalVotes: 50, quorumTarget: 40 }, attention: [{ memberName: 'PRIVATE PERSON', title: 'PRIVATE CASE' }] }), events: read([{ id: 'm', title: 'Campaign meeting' }]), quorum: read([{ eventId: 'm', checkedIn: 40, quorum: 50 }]), notices: read([{ id: 'n', title: 'Campaign notice' }]), receipts: read([{ id: 'n', readCount: 60, audienceCount: 100, readers: ['PRIVATE READER'] }]) }; }
function coordinator(): LeadershipInput {
  const cases = Array.from({ length: 75 }, (_, index) => ({ id: `case-${index}`, user_id: `person-${index}`, status: index < 50 ? 'active' : 'resolved', chapter_id: 'chapter-a', steward_user_id: index < 25 ? null : 'assigned' }));
  return { floors, workload: read({ enoughData: true, submittersBand: '25-49', period: '2026-Q3', categories: [{ key: 'pending', avg: 4, p90: 20 }, { key: 'todos', avg: 10, p90: 12 }] }), cases: read(cases) };
}
function admin(): LeadershipInput { return { floors, overview: read({ memberCount: 100 }), mfa: read({ staffTotal: 100, staffEnrolled: 70 }), logins: read({ openCount: 15, verifiedSubjects: 25 }), events: read([{}, {}]), forms: read({ withheld: false, states: [{ status: 'approved', count: 25 }, { status: 'submitted', count: 30 }], privacyFloor: 25 }) }; }
const byID = (input: ReturnType<typeof leadershipPulse>, id: string) => input.cards.find((row) => row.id === id)!;

describe('leadership aggregates and the reporting floor', () => {
  it('keeps the dated adjustment out of the campaign lead comparison and respects the scope floor', () => {
    const input = coordinator();
    const adjusted = { comparable: false, submittersBand: '25-49', startsAt: '2027-01-01T05:00Z', endsAt: '2027-03-31T22:00Z', timeZone: 'Europe/Berlin' };
    input.workload = read({ ...input.workload!.data as object, comparable: false, minSubmitters: 25, adjusted });
    const pulse = leadershipPulse('coordinator', input);
    expect(pulse.week.workload).toBeUndefined();
    expect(byID(pulse, 'workload').rows).toEqual([]);
    expect(byID(leadershipPulseForDisplay(pulse, 'es')!, 'workload').period).toMatch(/Período ajustado.*6:00.*25-49/);
    input.floors = { ...floors, privacy: 40 };
    expect(byID(leadershipPulseForDisplay(leadershipPulse('coordinator', input), 'en')!, 'workload').period).not.toContain('25-49');
    delete input.floors;
    expect(byID(leadershipPulseForDisplay(leadershipPulse('coordinator', input), 'en')!, 'workload').period).not.toContain('25-49');
  });

  it('keeps privacy descriptions accurate without a fixed group-size claim', () => {
    const views = [leadershipPulse('vp', vp()), leadershipPulse('president', vp()),
      leadershipPulse('advisor', { floors, health: read([]) }), leadershipPulse('coordinator', coordinator()), leadershipPulse('admin', admin())];
    for (const view of views) {
      for (const item of view.cards) {
        expect([item.message, item.privacy, item.notCounted, item.period].join(' ')).not.toMatch(/fewer than ten|under ten|at least ten|ten-person/);
      }
    }
  });
  it('selects one explicit leadership hat without adding a treasurer surface', () => {
    for (const hat of ['president', 'vp', 'advisor', 'coordinator', 'admin']) expect(leadershipHat([hat])).toBe(hat);
    for (const roles of [[], ['member'], ['treasurer'], ['vp', 'admin'], ['vp', 'unknown']]) expect(leadershipHat(roles)).toBeNull();
  });
  it.each<LeadershipHat>(['vp', 'president'])('uses recorded readiness and notice counts for %s, never people or issue details', (hat) => {
    const result = leadershipPulse(hat, vp(), now);
    expect(result.week).toMatchObject({ title: 'Can the campaign act?', href: '/feature/events-desk' });
    expect(result.week.detail).toContain('40'); expect(result.week.detail).toContain('50');
    expect(result.cards).toHaveLength(4);
    expect(byID(result, 'reach').rows.map((row) => row.value)).toEqual([60, 100]);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });
  it.each<LeadershipHat>(['president', 'vp'])('localizes every fixed %s heading and keeps the meeting title intact', (hat) => {
    const input = vp();
    const meeting = 'Training: Campaign meeting';
    input.events = read([{ id: 'm', title: meeting }]);
    const result = leadershipPulse(hat, input, now);
    const english = leadershipPulseForDisplay(result, 'en');
    const spanish = leadershipPulseForDisplay(result, 'es');
    expect(english?.cards).toEqual(result.cards);
    expect(english?.week).toMatchObject({
      title: 'Can the campaign act?',
      detail: `${meeting} · checked in: 40. ${meeting} · quorum target: 50. These are the latest recorded meeting figures, not a forecast.`,
    });
    expect(spanish?.cards.map(({ title, period }) => [title, period])).toEqual([
      ['Membresía de la campaña', 'Campaña seleccionada actualmente'],
      ['¿Puede actuar la campaña?', 'Últimas cuatro reuniones de la campaña que ya comenzaron'],
      ['Participación en la última votación', 'Última votación publicada que ya cerró'],
      ['Alcance de tus avisos publicados', 'Tus últimos tres avisos de la campaña que siguen publicados'],
    ]);
    expect(spanish?.week).toMatchObject({
      title: '¿Puede actuar la campaña?',
      detail: `${meeting} · asistencias registradas: 40. ${meeting} · cuórum requerido: 50. Estas son las cifras registradas más recientes de la reunión, no un pronóstico.`,
    });
  });
  it('withholds membership when the workers who joined before this year fall below the floor', () => {
    for (const [members, joined] of [[40, 25], [49, 25], [25, 26], [100, 91], [100, 24]]) {
      const input = vp(); input.overview = read({ memberCount: members, newThisYear: joined, turnout: { totalVotes: 50, quorumTarget: 40 } });
      expect(byID(leadershipPulse('vp', input), 'membership')).toMatchObject({ rows: [], unavailable: false,
        message: MEMBERSHIP_HIDDEN.en });
      const languages: (keyof typeof MEMBERSHIP_HIDDEN)[] = ['en', 'es'];
      for (const language of languages) expect(byID(leadershipPulseForDisplay(leadershipPulse('vp', input), language)!, 'membership').message).toBe(MEMBERSHIP_HIDDEN[language]);
    }
    // A chapter that is itself too small, or a floor nobody knows, keeps the
    // general words: no other page is named for a figure that is not there.
    const small = vp(); small.overview = read({ memberCount: 24, newThisYear: 0, turnout: { totalVotes: 50, quorumTarget: 40 } });
    expect(byID(leadershipPulse('vp', small), 'membership').message).toMatch(/^Withheld: a reporting group is too small/);
    for (const [members, joined] of [[50, 25], [100, 0], [25, 25], [100, 30]]) {
      const input = vp(); input.overview = read({ memberCount: members, newThisYear: joined, turnout: { totalVotes: 50, quorumTarget: 40 } });
      expect(byID(leadershipPulse('vp', input), 'membership').rows).toEqual([{ label: 'Campaign workers', value: members }, { label: 'Joined this year', value: joined }]);
    }
  });
  it('protects membership, turnout, attendance and both notice complements; malformed or failed reads never become zero', () => {
    const input = vp();
    input.overview = read({ memberCount: 24, newThisYear: 24, turnout: { totalVotes: 24, quorumTarget: 10 } });
    expect(leadershipPulse('vp', input).cards.every((row) => row.rows.length === 0)).toBe(true);
    for (const count of [1, 24, 76, 99, 101, null]) {
      const next = vp(); next.receipts = read([{ id: 'n', readCount: count, audienceCount: 100 }]);
      expect(byID(leadershipPulse('vp', next), 'reach').rows).toEqual([]);
    }
    const zero = vp(); zero.receipts = read([{ id: 'n', readCount: 0, audienceCount: 100 }]);
    expect(byID(leadershipPulse('vp', zero), 'reach').rows[0]?.value).toBe(0);
    const small = vp(); small.quorum = read([{ eventId: 'm', checkedIn: 24, quorum: 50 }]);
    expect(byID(leadershipPulse('vp', small), 'meetings').rows).toEqual([]);
    small.quorum = read([{ eventId: 'm', checkedIn: null, quorum: 50 }]); expect(byID(leadershipPulse('vp', small), 'meetings').rows).toEqual([]);
    const noTurnout = vp(); noTurnout.overview = read({ memberCount: 100, newThisYear: 20 }); expect(byID(leadershipPulse('vp', noTurnout), 'turnout').unavailable).toBe(true);
    for (const key of ['overview', 'events', 'quorum', 'notices', 'receipts'] satisfies (keyof LeadershipInput)[]) {
      const next = vp(); next[key] = { data: null, error: new Error('offline') };
      const result = leadershipPulse('vp', next); expect(JSON.stringify(result)).not.toContain('NaN');
      expect(result.cards.some((row) => row.unavailable || !row.rows.length)).toBe(true);
    }
    expect(leadershipPulse('vp', {}).cards.every((row) => !row.rows.length)).toBe(true);
    expect(leadershipPulse('vp', { ...vp(), floors: undefined }).cards.every((row) => !row.rows.length)).toBe(true);
  });
  it('chooses a protected dated health snapshot and detects worsening only across distinct ordered dates', () => {
    const healthy = { chapterName: 'Tamarack East', memberCount: 50, cohortProtected: false, measuredOn: '2026-10-31', score: 70, recordedBy: 'PRIVATE AUTHOR', coaching: ['PRIVATE NOTE'] };
    const declining = { ...healthy, chapterName: 'Tamarack West', score: 60, trend: [{ measuredOn: '2026-10-01', score: 80 }, { measuredOn: '2026-10-31', score: 60 }, { measuredOn: '2099-01-01', score: 0 }] };
    const protectedRow = { ...healthy, chapterName: 'PROTECTED CAMPAIGN', cohortProtected: true, memberCount: null, score: null };
    const result = leadershipPulse('advisor', { floors, health: read([healthy, declining, protectedRow]) });
    expect(result.week.title).toContain('Worsening recorded trend: Tamarack West'); expect(result.week.detail).toContain('Moderate');
    expect(result.cards[0]?.rows).toHaveLength(2); expect(JSON.stringify(result)).not.toMatch(/PRIVATE|PROTECTED CHAPTER/);
    const english = leadershipPulseForDisplay(result, 'en');
    expect(english?.week.detail).toContain('measured Oct 31, 2026. The score reflects that day.');
    // #12818 (android-advisor-048): one shared measurement day is said once, under the title.
    expect(english?.cards[0]?.rows.map((row) => row.label)).toEqual([
      'Tamarack West · Moderate',
      'Tamarack East · Healthy',
    ]);
    expect(english?.cards[0]?.subtitle).toBe('Latest measurement for each campaign shown · measured Oct 31, 2026');
    // Ledger 1496: the same line without its period, for when Pulse shows the period once.
    expect(english?.cards[0]?.subtitleWithoutPeriod).toBe('Measured Oct 31, 2026');
    expect(english?.cards[0]?.healthScores).toBe(true);
    // Record 15653: on an iPhone es-US wrote "oct 31, 2026".
    writeSpanishDatesAsAnIphone();
    const spanish = leadershipPulseForDisplay(result, 'es');
    vi.restoreAllMocks();
    expect(spanish?.week.detail).toContain('31 oct 2026');
    expect(spanish?.week.title).toBe('Empeoramiento en la tendencia registrada: Tamarack West');
    expect(spanish?.week.detail).toMatch(/^Moderado · 60\/100 · /);
    expect(spanish?.week.detail).toContain('Medición del 31 oct 2026. La puntuación corresponde a esa fecha.');
    expect(spanish?.cards[0]?.rows.map((row) => row.label)).toEqual([
      'Tamarack West · Moderado',
      'Tamarack East · Saludable',
    ]);
    expect(spanish?.cards[0]?.subtitle).toMatch(/· medición del 31 oct 2026$/);
    expect(spanish?.cards[0]?.subtitleWithoutPeriod).toBe('Medición del 31 oct 2026');
    expect(result.cards[0]?.message).toContain("their scores are hidden for privacy");
    expect(result.cards[0]?.notCounted).toContain('The chart excludes campaigns whose scores are hidden for privacy');
    expect(result.cards[0]?.privacy).toContain('Groups that do not meet the privacy rule stay hidden.');
    expect(JSON.stringify(result)).not.toMatch(/fewer than ten|ten-person|at least ten/);
    const tied = { ...declining, trend: [{ measuredOn: '2026-10-31', score: 80 }, { measuredOn: '2026-10-31', score: 60 }] };
    expect(leadershipPulse('advisor', { floors, health: read([healthy, tied]) }).week.title).toContain('Lowest recorded health');
    expect(leadershipPulse('advisor', { floors, health: read([]) }).cards[0]?.message).toContain('No recorded');
    expect(leadershipPulse('advisor', { floors }).cards[0]?.unavailable).toBe(true);
  });
  it('formats portfolio dates even when the weekly callout has no measurement day', () => {
    const first = { chapterName: 'Tamarack East', memberCount: 50, cohortProtected: false, measuredOn: '2026-10-31', score: 70 };
    const second = { ...first, chapterName: 'Tamarack West', measuredOn: '2026-02-30' };
    const result = leadershipPulse('advisor', { floors, health: read([first, second]) });
    const { title, detail, href } = result.week;
    const week = { title, detail, href };
    const formatted = leadershipPulseForDisplay({ ...result, week }, 'en');
    expect(formatted?.week).toEqual(week);
    expect(formatted?.cards[0]?.rows.map((row) => row.label)).toEqual([
      'Tamarack East · Healthy · Oct 31, 2026',
      'Tamarack West · Healthy · Date unavailable',
    ]);
  });
  it('uses protected workload averages and distinct-person issue cells, including assignment complements', () => {
    const input = coordinator(), result = leadershipPulse('coordinator', input);
    expect(result.week.title).toBe('Rebalance pending work'); expect(byID(result, 'workload').rows[0]?.value).toBe(4);
    expect(byID(result, 'flow').rows.map((row) => row.value)).toEqual([50, 25]); expect(byID(result, 'unassigned').rows[0]?.value).toBe(25);
    const crowded = coordinator(); crowded.cases = read((crowded.cases!.data as Record<string, unknown>[]).map((row, index) => index < 25 ? { ...row, user_id: 'one-person' } : row));
    expect(byID(leadershipPulse('coordinator', crowded), 'flow').rows).toEqual([]); expect(byID(leadershipPulse('coordinator', crowded), 'unassigned').rows).toEqual([]);
    const missing = coordinator(); missing.cases = read([]); expect(byID(leadershipPulse('coordinator', missing), 'flow').rows).toEqual([]);
    const none = coordinator();
    none.cases = read((none.cases!.data as Record<string, unknown>[]).map((row) => ({ ...row, steward_user_id: 'assigned' })));
    expect(byID(leadershipPulse('coordinator', none), 'unassigned').rows[0]?.value).toBe(0);
    none.cases = read([{ id: 'bad' }]); expect(byID(leadershipPulse('coordinator', none), 'unassigned').rows).toEqual([]);
    const locked = coordinator(); locked.workload = read({ enoughData: false, locked: true }); expect(byID(leadershipPulse('coordinator', locked), 'workload').rows).toEqual([]);
    const bad = coordinator(); bad.workload = read({ enoughData: true, submittersBand: '1-9', categories: [{ key: 'private', avg: 1, p90: 2 }] }); expect(byID(leadershipPulse('coordinator', bad), 'workload').rows).toEqual([]);
    for (const key of ['workload', 'cases'] satisfies (keyof LeadershipInput)[]) { const next = coordinator(); next[key] = { data: null, error: {} }; expect(leadershipPulse('coordinator', next).cards.some((row) => row.unavailable)).toBe(true); }
  });
  it('names the reporting window without inventing a quarter label when the response omits it', () => {
    const input = coordinator();
    input.workload = read({ enoughData: true, submittersBand: '25-49', categories: [{ key: 'pending', avg: 4, p90: 20 }] });
    const result = leadershipPulse('coordinator', input, now);
    const display = leadershipPulseForDisplay(result, 'es');
    expect.soft(display?.cards.find((card) => card.id === 'workload')?.period).toBe('Último trimestre completado');
    expect(display?.week.detail).toContain('Último trimestre completado. Promedio registrado de la campaña de 4.');
  });
  it('withholds both issue charts for small campaign/assignment complements or unverifiable metadata', () => {
    for (const change of [
      { chapter_id: 'small-chapter' }, { steward_user_id: null }, { steward_user_id: '' },
      { steward_user_id: undefined }, { chapter_id: '' }, { user_id: '' },
    ]) {
      const input = coordinator();
      const rows = input.cases!.data as Record<string, unknown>[];
      input.cases = read([...rows.slice(0, 25), ...rows.slice(25, 50)].map((row, index) => index === 25 ? { ...row, ...change } : row));
      const result = leadershipPulse('coordinator', input);
      expect(byID(result, 'flow').rows).toEqual([]); expect(byID(result, 'unassigned').rows).toEqual([]);
    }
    const missing = coordinator(); missing.cases = read([{ id: 'bad', status: 'active', user_id: 'one', chapter_id: 'chapter-a' }]);
    expect(byID(leadershipPulse('coordinator', missing), 'flow').rows).toEqual([]);
    const empty = coordinator(); empty.cases = read([]);
    expect(byID(leadershipPulse('coordinator', empty), 'flow')).toMatchObject({ rows: [], unavailable: false, message: 'No recorded figures in this view.' });
    expect(byID(leadershipPulse('coordinator', empty), 'unassigned').rows).toEqual([]);
  });
  it('uses the admin attention count only with a verified population and withholds small form states whole', () => {
    const input = admin(), result = leadershipPulse('admin', input);
    expect(result.week.title).toBe('Review access reports'); expect(byID(result, 'forms').rows).toHaveLength(2);
    expect(byID(result, 'events').rows[0]?.value).toBe(2);
    input.logins = read({ openCount: 100, verifiedSubjects: 1 });
    expect(byID(leadershipPulse('admin', input), 'attention').rows).toEqual([]); expect(leadershipPulse('admin', input).week.title).toBe('Check two-step enrollment');
    // The server applies the floor; a withheld summary carries no counts and shows the withheld message.
    input.forms = read({ withheld: true, states: null });
    const protectedForms = byID(leadershipPulse('admin', input), 'forms');
    expect(protectedForms).toMatchObject({ rows: [], unavailable: false, message: 'Withheld: a reporting group is too small to share safely, or its size is not known.' });
    expect(protectedForms.notCounted).toContain('states that do not meet the privacy rule');
    // A count under the floor that reached the client anyway is still withheld, never shown.
    input.forms = read({ withheld: false, states: [{ status: 'approved', count: 25 }, { status: 'submitted', count: 24 }], privacyFloor: 25 });
    expect(byID(leadershipPulse('admin', input), 'forms').rows).toEqual([]);
    // Ledger 367: the counts show only when the server applied the floor both
    // scope reads reported. Counts checked against 25 while the scope says 30
    // stay withheld even though each meets 30; so does a missing or other floor.
    const thirty = { ...input, floors: { privacy: 30, chapterHealth: 30 } };
    const counts = [{ status: 'approved', count: 30 }, { status: 'submitted', count: 31 }];
    expect(byID(leadershipPulse('admin', { ...thirty, forms: read({ withheld: false, states: counts, privacyFloor: 30 }) }), 'forms').rows).toHaveLength(2);
    for (const privacyFloor of [25, 40, null, undefined, 'many']) {
      const forms = byID(leadershipPulse('admin', { ...thirty, forms: read({ withheld: false, states: counts, privacyFloor }) }), 'forms');
      expect(forms, String(privacyFloor)).toMatchObject({ rows: [], unavailable: false });
    }
    input.mfa = read({ staffTotal: 20, staffEnrolled: 19 }); expect(byID(leadershipPulse('admin', input), 'access').rows).toEqual([]); expect(leadershipPulse('admin', input).week.detail).toContain('not treat them as zero');
    input.forms = read([{ user_id: 'one' }]); expect(byID(leadershipPulse('admin', input), 'forms').unavailable).toBe(true);
    input.forms = read({ withheld: false, states: [{ status: 'approved' }] }); expect(byID(leadershipPulse('admin', input), 'forms').unavailable).toBe(true);
    expect(leadershipPulse('admin', {}).cards.every((row) => row.unavailable)).toBe(true);
  });
  it('translates every Admin heading and period, including both weekly fallbacks', () => {
    const input = admin();
    const result = leadershipPulse('admin', input, now);
    const english = leadershipPulseForDisplay(result, 'en');
    const spanish = leadershipPulseForDisplay(result, 'es');
    expect(english?.cards.map(({ title, period }) => [title, period])).toEqual(result.cards.map(({ title, period }) => [title, period]));
    expect(spanish?.cards.map(({ title, period }) => [title, period])).toEqual([
      ['Acceso del personal', 'Personal con acceso en esta organización ahora'],
      ['Informes de acceso que requieren atención', 'Todos los informes abiertos, con la privacidad verificada en la última página de la bandeja'],
      ['Reuniones de la campaña', 'Reuniones actuales de la campaña que puedes consultar'],
      ['Formularios por estado registrado', 'Últimos 100 formularios de los trabajadores actuales de la campaña seleccionada'],
    ]);
    input.logins = read({ openCount: 100, verifiedSubjects: 1 });
    const enrollment = leadershipPulse('admin', input, now);
    expect(leadershipPulseForDisplay(enrollment, 'en')?.week.title).toBe('Check two-step enrollment');
    expect(leadershipPulseForDisplay(enrollment, 'es')?.week).toMatchObject({
      title: 'Revisar la activación de la verificación en dos pasos',
      detail: '30 cuentas del personal necesitan activar la verificación.',
    });
    const fallback = leadershipPulse('admin', {}, now);
    expect(leadershipPulseForDisplay(fallback, 'en')?.week.title).toBe('Review the Admin desk');
    expect(leadershipPulseForDisplay(fallback, 'es')?.week).toMatchObject({
      title: 'Revisar el área de administración',
      detail: 'Las listas privadas, ocultas o no disponibles aún pueden requerir atención. Pulso no las cuenta como si estuvieran vacías.',
    });
  });
  it('sets the access-report floor from the organization inbox, not the selected campaign register', () => {
    const input = admin(); input.overview = read({ memberCount: 3 });
    expect(byID(leadershipPulse('admin', input), 'attention').rows).toEqual([{ label: 'Open sign-in reports', value: 15 }]);
    input.overview = { data: null, error: new Error('offline') }; input.logins = read({ openCount: 0, verifiedSubjects: 0 });
    expect(byID(leadershipPulse('admin', input), 'attention')).toMatchObject({ rows: [{ label: 'Open sign-in reports', value: 0 }], message: undefined });
    input.logins = read({ openCount: 4, verifiedSubjects: 4 }); expect(byID(leadershipPulse('admin', input), 'attention').rows).toEqual([]);
  });
});

// SEC-UG-NATIVE-LEADER-GATES-USE-TEN-WHERE-THE-ORGANIZATION-FLOOR-IS-25-20261115 (#8768):
// every leader card follows the organization floor the server reports, never
// a fixed ten: a group of 24 is withheld and a group of 25 is shown.
describe('leader cards follow the organization privacy floor', () => {
  const cases = (people: number, unassigned: number) => Array.from({ length: people }, (_, index) => ({ id: `case-${index}`, user_id: `person-${index}`, status: 'active', chapter_id: 'chapter-a', steward_user_id: index < unassigned ? null : 'assigned' }));
  const groups: [string, string, (size: number) => [LeadershipHat, LeadershipInput]][] = [
    ['membership', 'campaign workers and the workers who joined earlier', (size) => ['vp', { ...vp(), overview: read({ memberCount: size + 25, newThisYear: 25, turnout: { totalVotes: 50, quorumTarget: 40 } }) }]],
    ['membership', 'the campaign cohort', (size) => ['president', { ...vp(), overview: read({ memberCount: size, newThisYear: 0, turnout: { totalVotes: 0, quorumTarget: 0 } }) }]],
    ['meetings', 'meeting check-ins', (size) => ['vp', { ...vp(), quorum: read([{ eventId: 'm', checkedIn: size, quorum: 50 }]) }]],
    ['turnout', 'vote votes', (size) => ['vp', { ...vp(), overview: read({ memberCount: 100, newThisYear: 30, turnout: { totalVotes: size, quorumTarget: 40 } }) }]],
    ['reach', 'notice readers', (size) => ['vp', { ...vp(), receipts: read([{ id: 'n', readCount: size, audienceCount: 100 }]) }]],
    ['reach', 'the notice audience', (size) => ['vp', { ...vp(), receipts: read([{ id: 'n', readCount: 0, audienceCount: size }]) }]],
    ['health', 'a campaign health cohort', (size) => ['advisor', { floors, health: read([{ chapterName: 'Tamarack East', memberCount: size, cohortProtected: false, measuredOn: '2026-10-31', score: 70 }]) }]],
    ['flow', 'an issue status group', (size) => ['coordinator', { ...coordinator(), cases: read(cases(size + 25, 25).map((row, index) => index >= 25 && index < 25 + size ? row : { ...row, status: index < 25 ? 'active' : 'resolved', steward_user_id: index < 25 ? null : 'assigned' })) }]],
    ['unassigned', 'the people with unassigned issues', (size) => ['coordinator', { ...coordinator(), cases: read([...cases(size, size), ...cases(50, 0).map((row) => ({ ...row, id: `other-${row.id}`, user_id: `other-${row.user_id}` }))]) }]],
    ['access', 'staff accounts', (size) => ['admin', { ...admin(), mfa: read({ staffTotal: size + 25, staffEnrolled: size }) }]],
    ['attention', 'the access-report subjects', (size) => ['admin', { ...admin(), logins: read({ openCount: 3, verifiedSubjects: size }) }]],
    ['events', 'the campaign cohort', (size) => ['admin', { ...admin(), overview: read({ memberCount: size }) }]],
    ['forms', 'a form state', (size) => ['admin', { ...admin(), forms: read({ withheld: false, states: [{ status: 'approved', count: 30 }, { status: 'submitted', count: size }], privacyFloor: 25 }) }]],
  ];
  it.each(groups)('%s: withholds %s at 24 and shows it at 25', (id, what, build) => {
    const [hatAt24, at24] = build(24), [hatAt25, at25] = build(25);
    expect(byID(leadershipPulse(hatAt24, at24), id).rows).toEqual([]);
    // The portfolio hides one small chapter and says so; every other card withholds whole.
    // Only here is the chapter itself large enough, so Home has its count.
    expect(byID(leadershipPulse(hatAt24, at24), id).message).toBe(what === 'campaign workers and the workers who joined earlier' ? MEMBERSHIP_HIDDEN.en
      : id === 'health' ? "Some campaigns have no measurement yet or their scores are hidden for privacy." : 'Withheld: a reporting group is too small to share safely, or its size is not known.');
    expect(byID(leadershipPulse(hatAt25, at25), id).rows.length).toBeGreaterThan(0);
  });
  it.each(groups)('%s: follows a higher organization floor for %s', (id, _group, build) => {
    const [hat, input] = build(25);
    const raised = { ...input, floors: { privacy: 26, chapterHealth: 26 } };
    expect(byID(leadershipPulse(hat, raised), id).rows).toEqual([]);
  });
  it.each(groups)('%s: withholds %s when the server reported no floor', (id, _group, build) => {
    const [hat, input] = build(25);
    expect(byID(leadershipPulse(hat, { ...input, floors: undefined }), id).rows).toEqual([]);
    expect(byID(leadershipPulse(hat, { ...input, floors: { privacy: null, chapterHealth: null } }), id).rows).toEqual([]);
  });
  it('never applies a floor below 25, whatever the server reports', () => {
    expect([organizationFloor(10), organizationFloor(0), organizationFloor(25), organizationFloor(40)]).toEqual([25, 25, 25, 40]);
    expect([organizationFloor(null), organizationFloor(undefined), organizationFloor('many'), organizationFloor(-1)]).toEqual([null, null, null, null]);
    const input = { ...admin(), floors: { privacy: 10, chapterHealth: 10 }, forms: read({ withheld: false, states: [{ status: 'submitted', count: 24 }], privacyFloor: 25 }) };
    expect(byID(leadershipPulse('admin', input), 'forms').rows).toEqual([]);
  });
});

// #13699 item 8: with every staff account on two-step, nothing waits
// on the administrator, so the card shows no amber count and no pill.
it('shows the amber two-step count only while someone still needs two-step', () => {
  expect(byID(leadershipPulse('admin', admin()), 'access').waiting).toEqual({ value: 30, words: 'staff still need two-step' });
  const everyone = byID(leadershipPulse('admin', { ...admin(), mfa: read({ staffTotal: 100, staffEnrolled: 100 }) }), 'access');
  expect(everyone.rows.length).toBeGreaterThan(0);
  expect(everyone.waiting).toBeUndefined();
});

// Record #15828: This week asked for a refresh after a complete load that had
// nothing to show, and refreshing changed nothing.
describe('This week when there is no figure to show', () => {
  const refresh = { en: 'Refresh to check your current role and the latest totals. Small groups stay private.', es: 'Actualiza' };
  const emptyTitle = { en: 'No figures to show yet', es: 'Todavía no hay cifras para mostrar' };
  const small = { ...vp(), overview: read({ memberCount: 10, newThisYear: 2 }) };
  const fewCheckedIn = { ...vp(), quorum: read([{ eventId: 'm', checkedIn: 3, quorum: 50 }]) };
  const noTarget = { ...vp(), quorum: read([]) };
  const noMeeting = { ...vp(), events: read([]), quorum: read([]) };
  const workload = (data: unknown): LeadershipInput => ({ ...coordinator(), workload: read(data) });
  const health = (data: unknown): LeadershipInput => ({ floors, health: read(data) });
  it.each<[string, LeadershipHat, LeadershipInput, string, string]>([
    ['no meeting is recorded', 'president', noMeeting, 'No recent campaign meeting has a required quorum, so there are no check-ins to compare.', 'Ninguna reunión reciente de la campaña tiene un cuórum requerido, así que no hay asistencias registradas que comparar.'],
    ['no meeting has a target', 'vp', noTarget, 'No recent campaign meeting has a required quorum, so there are no check-ins to compare.', 'Ninguna reunión reciente de la campaña tiene un cuórum requerido, así que no hay asistencias registradas que comparar.'],
    ['the campaign is small', 'president', small, 'The latest meeting figures stay hidden because a group is too small to share safely.', 'Las cifras de las reuniones más recientes siguen ocultas porque un grupo es demasiado pequeño para compartirlas con seguridad.'],
    ['few people checked in', 'president', fewCheckedIn, 'The latest meeting figures stay hidden because a group is too small to share safely.', 'Las cifras de las reuniones más recientes siguen ocultas porque un grupo es demasiado pequeño para compartirlas con seguridad.'],
    ['too few people answered', 'coordinator', workload({ enoughData: false, reason: 'anonymity_floor', period: '2026-Q3' }), 'Too few people have shared their workload for the last completed quarter, so the figures stay hidden.', 'Muy pocas personas compartieron su carga de trabajo del último trimestre completado, así que las cifras siguen ocultas.'],
    ['the own survey is open', 'coordinator', workload({ enoughData: false, reason: 'quarterly_survey_gate', locked: true }), 'Complete the quarterly survey to see collective workload figures.', 'Completa la encuesta trimestral para ver las cifras de carga de trabajo conjunta.'],
    ['no category is recorded', 'coordinator', workload({ enoughData: true, submittersBand: '25-49', categories: [] }), 'There is no collective workload figure to compare for the last completed quarter.', 'No hay ninguna cifra de carga de trabajo conjunta que comparar del último trimestre completado.'],
    ['the period was adjusted', 'coordinator', workload({ enoughData: false, reason: 'adjusted_period', minSubmitters: 25, comparable: false, adjusted: { startsAt: '2027-01-01T05:00Z', endsAt: '2027-03-31T22:00Z', timeZone: 'Europe/Berlin', submittersBand: '25-49', comparable: false } }), 'There is no collective workload figure to compare for the last completed quarter.', 'No hay ninguna cifra de carga de trabajo conjunta que comparar del último trimestre completado.'],
    ['the history cannot be used yet', 'coordinator', workload({ enoughData: false, reason: 'history_unavailable' }), 'There is no collective workload figure to compare for the last completed quarter.', 'No hay ninguna cifra de carga de trabajo conjunta que comparar del último trimestre completado.'],
    ['figures come marked as not comparable', 'coordinator', workload({ ...coordinator().workload!.data as object, comparable: false }), 'There is no collective workload figure to compare for the last completed quarter.', 'No hay ninguna cifra de carga de trabajo conjunta que comparar del último trimestre completado.'],
    ['no campaign is listed', 'advisor', health([]), 'No campaigns to show.', 'No hay campañas para mostrar.'],
    ['every score is protected', 'advisor', health([{ chapterName: 'Tamarack East', cohortProtected: true, memberCount: null, score: null }]), 'Some campaigns have no measurement yet or their scores are hidden for privacy.', 'Algunas campañas aún no tienen'],
  ])('says why in both languages and asks for no refresh when %s (%s)', (_case, hat, input, english, spanish) => {
    const result = leadershipPulse(hat, input, now);
    expect(leadershipPulseForDisplay(result, 'en')?.week).toMatchObject({ title: emptyTitle.en, detail: english });
    const translated = leadershipPulseForDisplay(result, 'es')?.week;
    expect(translated?.title).toBe(emptyTitle.es); expect(translated?.detail).toContain(spanish);
    expect(translated?.detail).not.toContain(refresh.es);
  });
  const failed: LeadershipRead = { data: null, error: { message: 'private' } };
  it.each<[LeadershipHat, keyof LeadershipInput, LeadershipInput]>([
    ['president', 'overview', noMeeting], ['president', 'events', noMeeting], ['president', 'quorum', noMeeting], ['vp', 'quorum', small],
    ['coordinator', 'workload', coordinator()], ['advisor', 'health', health([])],
  ])('keeps the refresh text for %s when the %s read failed', (hat, key, input) => {
    const week = leadershipPulseForDisplay(leadershipPulse(hat, { ...input, [key]: failed }, now), 'en')?.week;
    expect(week).toMatchObject({ title: 'Figures need a current check', detail: refresh.en });
  });
  it('keeps the refresh text while a privacy floor changed during the load or a row cannot be read', () => {
    const changed = { privacy: null, chapterHealth: null };
    for (const [hat, input] of [['president', noMeeting], ['coordinator', workload({ enoughData: false })], ['advisor', health([])]] satisfies [LeadershipHat, LeadershipInput][]) {
      expect(leadershipPulse(hat, { ...input, floors: changed }).week.detail).toBe(refresh.en);
    }
    expect(leadershipPulse('president', { ...vp(), quorum: read([{ eventId: 'm', checkedIn: null, quorum: 50 }]) }).week.detail).toBe(refresh.en);
    expect(leadershipPulse('coordinator', workload({ enoughData: true, submittersBand: '25-49', categories: [{ key: 'private', avg: 1, p90: 2 }] })).week.detail).toBe(refresh.en);
  });
  it('does not blame This week on a read that is not behind it', () => {
    expect(leadershipPulse('president', { ...noMeeting, notices: failed, receipts: failed }).week.title).toBe(emptyTitle.en);
    expect(leadershipPulse('coordinator', { ...workload({ enoughData: false }), cases: failed }).week.title).toBe(emptyTitle.en);
  });
});
