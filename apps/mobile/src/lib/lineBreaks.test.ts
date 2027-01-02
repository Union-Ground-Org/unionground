// UX-UNIONGROUND-AUDIT-APPS-TEXT-WRAP-AWKWARD-20261207 (#12874): the phone audit
// found titles starting their second line with a dash, a venue's last word or a
// house number alone on a line, and words broken at their own hyphen.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { breakLongHyphenatedRuns, evenChipColumns, keepAddressesWhole, keepDashesBack, keepDayHalves, keepGenderEndings, keepHalvesTogether, keepHyphenatedWords, keepSlashedWords, longChipColumns, manyChipColumns, platformTextWrap, pulseRowRoom, titleAndTail, wrapMeta, wrapPlace, wrapProse, wrapRowLabel, wrapTitle } from './lineBreaks';

const NBSP = ' ';
const WJ = '⁠';
// What a person reads: the same words with ordinary spaces.
const read = (text: string) => text.replace(/ /gu, ' ').replace(/⁠/gu, '');

describe('phone line-break rules', () => {
  it('keeps a dash off the start of a title line and the last word with the one before (ios-steward-340)', () => {
    const title = wrapTitle('Transportation & Facilities campaign meeting — December 2026');
    expect(title).toContain(`meeting${NBSP}— December${NBSP}2026`);
    expect(read(title)).toBe('Transportation & Facilities campaign meeting — December 2026');
  });

  it('never breaks a hyphenated word at its hyphen (ios-vp-302 "sign- / ups")', () => {
    const prose = wrapProse('Agenda: contract update and new-hire sign-ups for the winter shift.');
    expect(prose).toContain(`new-${WJ}hire sign-${WJ}ups`);
    expect(prose.endsWith(`winter${NBSP}shift.`)).toBe(true);
    expect(read(prose)).toBe('Agenda: contract update and new-hire sign-ups for the winter shift.');
  });

  it.each([
    ['Tue, Dec 15, 2026 · 4:00 PM EST', `Tue, Dec${NBSP}15, 2026${NBSP}· 4:00${NBSP}PM${NBSP}EST`],
    ['mar, 15 dic 2026 · 4:00 p. m. EST', `mar, 15${NBSP}dic${NBSP}2026${NBSP}· 4:00${NBSP}p.${NBSP}m.${NBSP}EST`],
    // #14914: an appointment row split "3:45 p. / m. ET" on an iPhone in Spanish.
    ['mar, 22 dic 2026, 3:15 p. m. – 3:45 p. m. ET', `mar, 22${NBSP}dic${NBSP}2026, 3:15${NBSP}p.${NBSP}m.${NBSP}– 3:45${NBSP}p.${NBSP}m.${NBSP}ET`],
  ])('keeps dates, times and zones whole: %s', (input, expected) => {
    expect(wrapMeta(input)).toBe(expected);
    expect(read(wrapMeta(input))).toBe(input);
  });

  it.each([
    ['Birchwood House', `Birchwood${NBSP}House`],
    ['Brightwater – Heron Street', `Brightwater${NBSP}–${NBSP}Heron${NBSP}Street`],
  ])('keeps a short place on one line (ios-coordinator-380, ios-admin-276): %s', (input, expected) => {
    expect(wrapPlace(input)).toBe(expected);
  });

  it('lets a place break between words when large text leaves it less room', () => {
    // 28 characters at normal text, 14 at Android's largest: joined whole, the
    // address was wider than its card and broke inside "Hall".
    const address = 'Union Hall, 412 Larch Street';
    expect(wrapPlace(address)).toBe(address.replace(/ /gu, NBSP));
    expect(wrapPlace(address, 14)).toBe(address);
    expect(wrapPlace('1200 Commonwealth Avenue', 14)).toBe('1200 Commonwealth Avenue');
    expect(wrapPlace('Wilkes-Barre Union Hall', 7)).toBe('Wilkes-Barre Union Hall');
    expect(wrapPlace('Union Hall, 412 Larch Street', 20)).toBe(`Union Hall, 412${NBSP}Larch${NBSP}Street`);
  });

  it('keeps a weekly booking window\'s times whole beside their "a. m."', () => {
    expect(keepDayHalves('Martes · 7:15 a. m.–8:30 a. m.')).toBe(`Martes · 7:15${NBSP}a.${NBSP}m.–8:30${NBSP}a.${NBSP}m.`);
    expect(keepDayHalves('Tuesday · 7:15 AM–8:30 AM')).toBe('Tuesday · 7:15 AM–8:30 AM');
  });

  it('lets a time break before its "a. m.", never inside it', () => {
    expect(keepHalvesTogether('10:00 a. m.')).toBe(`10:00 a.${NBSP}m.`);
    expect(keepHalvesTogether('10:00 p. m. GMT-5')).toBe(`10:00 p.${NBSP}m. GMT-5`);
    expect(keepHalvesTogether('10:00 AM')).toBe('10:00 AM');
  });

  it('keeps a long place\'s house number with its street and its last words together (ios-vp-302)', () => {
    const place = wrapPlace('Union Hall, 412 Larch Street + video');
    expect(place).toContain(`412${NBSP}Larch`);
    expect(place.endsWith(`+${NBSP}video`)).toBe(true);
    expect(read(place)).toBe('Union Hall, 412 Larch Street + video');
  });

  it('leaves empty text empty and a long last word free to wrap', () => {
    expect(wrapTitle(null)).toBe('');
    expect(wrapProse(undefined)).toBe('');
    expect(wrapProse('See the attachment called supercalifragilisticexpialidocious')).toContain(' supercalifragilisticexpialidocious');
  });

  it('keeps only a dash off the start of a line, leaving the rest of a title as written', () => {
    expect(keepDashesBack('Transportation & Facilities campaign meeting — December 2026')).toBe(`Transportation & Facilities campaign meeting${NBSP}— December 2026`);
    expect(keepDashesBack('Meeting 1')).toBe('Meeting 1');
    expect(keepHyphenatedWords('new-hire sign-ups')).toBe(`new-${WJ}hire sign-${WJ}ups`);
  });

  // #14689 area 2: the Spanish DEMO tip broke "coordinador/" from "a de
  // quejas" on a 440pt phone at the largest text size.
  it('keeps a slashed role name whole and leaves other slashes alone', () => {
    expect(keepSlashedWords('miembro del comité, coordinador/a de asuntos u otro rol.')).toBe(`miembro del comité, coordinador/${WJ}a de asuntos u otro rol.`);
    expect(keepSlashedWords('Encargado/a de la lista')).toBe(`Encargado/${WJ}a de la lista`);
    expect(keepSlashedWords('1/2 and 3 / 4')).toBe('1/2 and 3 / 4');
  });

  it('holds only the gender ending of a word, so a web address may still break', () => {
    expect(keepGenderEndings('Tu trabajo como Asesor/a, con Tesoreros/as y Administrador/a.')).toBe(`Tu trabajo como Asesor/${WJ}a, con Tesoreros/${WJ}as y Administrador/${WJ}a.`);
    for (const same of ['app.unionground.example/calendar', 'app.unionground.example/a/b', 'and/or', '1/2', 'sí / no']) expect(keepGenderEndings(same)).toBe(same);
  });

  it('gives each platform only its own wrapping strategy (iPhone-only and Android-only props stay on their platform)', () => {
    expect(platformTextWrap('ios')).toEqual({ lineBreakStrategyIOS: 'standard' });
    expect(platformTextWrap('android')).toEqual({ textBreakStrategy: 'balanced' });
    expect(platformTextWrap('web')).toEqual({});
  });

  it('puts that wrapping on every shared heading and reading line, and the place and dash rules on the meetings screen', () => {
    const ui = readFileSync(join(__dirname, '../components/ui.tsx'), 'utf8');
    const heading = ui.slice(ui.indexOf('export function Heading('), ui.indexOf('export function Body('));
    const body = ui.slice(ui.indexOf('export function Body('), ui.indexOf('export function Body(') + 2500);
    expect(heading).toContain('{...platformTextWrap(Platform.OS)}');
    expect(body).toContain('{...platformTextWrap(Platform.OS)}');
    const events = readFileSync(join(__dirname, '../features/LiveLivedInScreens.tsx'), 'utf8');
    expect(events).toContain('<Heading level={3}>{keepDashesBack(event.title)}</Heading>');
    expect(events).toContain("{'\\u00a0· '}{wrapPlace(event.location, placeRoom)}");
    expect(events).toContain('{keepHyphenatedWords(event.summary)}');
  });

  it('lays a short set of choice chips out as an even grid, so no choice sits alone (area 3, ios-member-137)', () => {
    expect(evenChipColumns(['All', 'Issues', 'Forms', 'Meetings', 'Rights', 'Votes'])).toBe(3);
    expect(evenChipColumns(['Todo', 'Asuntos', 'Formularios', 'Reuniones', 'Derechos', 'Votaciones'])).toBe(3);
    expect(evenChipColumns(['A', 'B', 'C', 'D'])).toBe(2);
    expect(evenChipColumns(['A', 'B', 'C'])).toBeNull();
    expect(evenChipColumns(['A', 'B', 'C', 'D', 'E', 'F', 'G'])).toBeNull();
    expect(evenChipColumns(['Yes', 'No', 'I would rather not answer this question', 'Maybe'])).toBeNull();
  });

  it('gives the search screen its scope chips through the even grid', () => {
    const live = readFileSync(join(__dirname, '../features/LiveFeatureScreens.tsx'), 'utf8');
    const chips = live.slice(live.indexOf('function ChoiceChips<'), live.indexOf('type Outcome ='));
    expect(chips).toContain('= fittedChipGrid(labels, evenChipColumns(labels),');
    expect(chips).toContain('[styles.chip, cell,');
  });

  it('keeps a chart row\'s date whole and its separators with the part before them (area 7, ios-advisor-028)', () => {
    const row = wrapRowLabel('Brightwater Community Living · Healthy · Dec 1, 2026');
    expect(row).toBe(`Brightwater Community Living${NBSP}· Healthy${NBSP}· Dec${NBSP}1,${NBSP}2026`);
    expect(read(row)).toBe('Brightwater Community Living · Healthy · Dec 1, 2026');
    expect(wrapRowLabel('Millbrook · Saludable · 1 dic 2026')).toContain(`1${NBSP}dic${NBSP}2026`);
    expect(wrapRowLabel(undefined)).toBe('');
    expect(wrapRowLabel('In review')).toBe('In review');
    expect(wrapRowLabel('Contactos anotados por un miembro del comité')).toBe(keepSlashedWords('Contactos anotados por un miembro del comité'));
    expect(wrapRowLabel('November 2025')).toBe('November 2025');
  });

  it('gives Pulse its row names, first-line figures and even filter grids (area 7, ios-member-025, ios-advisor-117)', () => {
    const catalog = readFileSync(join(__dirname, '../components/PulseCatalog.tsx'), 'utf8');
    // Five row-name sites: the three figure rows, the Hidden row in Values (record 12818) and the one in the named bars (#13551).
    expect(catalog.match(/\{wrapRowLabel\(name\)\}/gu)).toHaveLength(5);
    expect(catalog).toContain("paddingVertical: 5, alignItems: 'baseline' }");
    const member = readFileSync(join(__dirname, '../features/MemberPulseScreen.tsx'), 'utf8');
    expect(member).toContain('const filterColumns = evenChipColumns(filterLabels.map(({ label }) => label));');
    expect(member).toContain('[styles.pill, filterCell,');
    const steward = readFileSync(join(__dirname, '../features/StewardPulseScreen.tsx'), 'utf8');
    expect(steward).toContain('const columns = evenChipColumns(labels.map(({ label }) => label));');
    expect(steward).toContain('[styles.pill, cell,');
    expect(evenChipColumns(['All', 'Campaign', 'Issues', 'Meetings', 'Voice'])).toBe(3);
    expect(evenChipColumns(['Todo', 'Campaña', 'Asuntos', 'Reuniones', 'Voz'])).toBe(3);
  });

  it('lays long choices two or one to a row, so none sits alone (area 8, ios-member-129)', () => {
    expect(longChipColumns(['Emergency rights', 'Accommodations', 'HR contact', 'Onboarding', 'Mentorship'])).toBe(2);
    expect(longChipColumns(['Emergency rights', 'Accommodations', 'HR contact', 'Onboarding', 'Mentorship', 'Handoffs'])).toBe(2);
    expect(longChipColumns(['Disciplinary meeting', 'Pre-discipline response', 'Unsafe work'])).toBe(1);
    expect(longChipColumns(['Yes', 'No', 'Maybe'])).toBeNull();
    expect(longChipColumns(['Only one long choice here'])).toBeNull();
    expect(longChipColumns(Array.from({ length: 9 }, (_, index) => `A long choice number ${index}`))).toBeNull();
  });

  it('gives the worker support tabs and situations an even grid', () => {
    const support = readFileSync(join(__dirname, '../features/MemberSupportScreen.tsx'), 'utf8');
    expect(support).toContain('const columns = evenChipColumns(labels) ?? longChipColumns(labels);');
    expect(support).toContain('const tabColumns = evenChipColumns(tabLabels) ?? longChipColumns(tabLabels);');
    expect(support).toContain('[styles.tab, tabCell,');
    expect(support).toContain('[styles.choice, scenarioCell,');
  });

  it('keeps a Messages row title from starting a line with a dash, and gives it the platform wrap that avoids a lone last word (area 9, ios-admin-428, ios-member-170)', () => {
    expect(keepDashesBack('September 2026 campaign meeting — Wednesday, September 16')).toBe(`September 2026 campaign meeting${NBSP}— Wednesday, September 16`);
    expect(keepDashesBack('# First on the briefing agenda: you decide')).toBe('# First on the briefing agenda: you decide');
    const inbox = readFileSync(join(__dirname, '../../app/messages.tsx'), 'utf8');
    expect(inbox).toContain("{...platformTextWrap(Platform.OS)} style={[styles.rowTitle,");
    expect(inbox).toContain('{breakLongHyphenatedRuns(keepDashesBack(item.title))}</Text>');
    expect(inbox).toContain('resultCount: { flexShrink: 1, ...typeface.body, fontSize: 16, lineHeight: 23 },');
  });

  it('lets a long hyphenated Messages title break after its hyphens, and keeps a short hyphenated word whole', () => {
    const ZWSP = '\u200b';
    expect(breakLongHyphenatedRuns('# second-shift-swap-requests-and-coverage'))
      .toBe(`# second-${ZWSP}shift-${ZWSP}swap-${ZWSP}requests-${ZWSP}and-${ZWSP}coverage`);
    expect(breakLongHyphenatedRuns('Tomasz Wiśniewski-Hernández')).toBe(`Tomasz Wiśniewski-${ZWSP}Hernández`);
    expect(breakLongHyphenatedRuns('# cambios-de-turno-y-cobertura')).toBe(`# cambios-${ZWSP}de-${ZWSP}turno-${ZWSP}y-${ZWSP}cobertura`);
    // Short runs, a dash between words and a trailing hyphen are left as written.
    expect(breakLongHyphenatedRuns('Sign-ups for the follow-up')).toBe('Sign-ups for the follow-up');
    expect(breakLongHyphenatedRuns('Campaign meeting - December 2026')).toBe('Campaign meeting - December 2026');
    expect(breakLongHyphenatedRuns('Rosa Delgado')).toBe('Rosa Delgado');
    // Only where a line may break changes: the words read the same.
    expect(breakLongHyphenatedRuns('# second-shift-swap-requests').replaceAll(ZWSP, '')).toBe('# second-shift-swap-requests');
  });

  it('lays many choices two to a row (area 10, ios-steward-016)', () => {
    const tabs = ['Statistics', 'Portal usage', 'Insights', 'Heatmaps', 'Engagement', 'Attendance', 'Health tree', 'Explorer', 'Charts studio', 'Campaign charts'];
    expect(manyChipColumns(tabs)).toBe(2);
    expect(manyChipColumns(tabs.slice(0, 7))).toBe(2);
    expect(manyChipColumns(tabs.slice(0, 6))).toBeNull();
    expect(manyChipColumns([...tabs, 'A', 'B', 'C'])).toBeNull();
    const analytics = readFileSync(join(__dirname, '../features/mi1/AnalyticsCoreScreen.tsx'), 'utf8');
    expect(analytics).toContain('const tabCell = analyticsTabCell(tabs);');
    expect(analytics).toContain('[styles.chip, tabCell,');
  });

  it('keeps a session\'s time and zone together on Account (area 11, ios-admin-176)', () => {
    expect(wrapMeta('Chrome on Android. Last used Dec 8, 2026, 3:27 AM ET.')).toContain(`3:27${NBSP}AM${NBSP}ET.`);
    const sessions = readFileSync(join(__dirname, '../features/NativeSessionsCard.tsx'), 'utf8');
    expect(sessions).toContain('<Body muted>{wrapMeta(memberSessionDetail(row, viewerZone, language))}</Body>');
  });

  // #15425: a Notifications row on the Duo cover split "5:46 p. / m. EST".
  it('keeps a notification time and its zone whole on Notifications', () => {
    expect(wrapMeta('22 dic 2026, 5:46 p. m. EST')).toBe(`22${NBSP}dic${NBSP}2026, 5:46${NBSP}p.${NBSP}m.${NBSP}EST`);
    expect(wrapMeta('Dec 22, 2026 at 5:40 PM EST')).toContain(`5:40${NBSP}PM${NBSP}EST`);
    const notifications = readFileSync(join(__dirname, '../../app/notifications.tsx'), 'utf8');
    expect(notifications.split('{wrapMeta(summary(item))}</Body>')).toHaveLength(3);
    expect(notifications).not.toContain('>{summary(item)}</Body>');
  });

  it('gives an issue title\'s subject the header and its person a line of their own (area 12, with #12780)', () => {
    expect(titleAndTail('Handover notes missing at the start of shift · Colleen Moynihan · GR-2026-92042', ['GR-2026-92042']))
      .toEqual({ subject: 'Handover notes missing at the start of shift', tail: 'Colleen Moynihan' });
    expect(titleAndTail('Staffing discussion · Alder Falls Residential · closed Nov 24'))
      .toEqual({ subject: 'Staffing discussion', tail: 'Alder Falls Residential · closed Nov 24' });
    expect(titleAndTail('Overtime not paid · GR-1', ['GR-1'])).toEqual({ subject: 'Overtime not paid', tail: null });
    expect(titleAndTail('Overtime not paid')).toEqual({ subject: 'Overtime not paid', tail: null });
    expect(titleAndTail(' · trailing')).toEqual({ subject: ' · trailing', tail: null });
    expect(titleAndTail(null)).toEqual({ subject: '', tail: null });
    const detail = readFileSync(join(__dirname, '../../app/issue/[id].tsx'), 'utf8');
    expect(detail).toContain('const caseName = fullCaseName === null ? null : titleAndTail(fullCaseName).subject;');
    expect(detail).toContain('const titleParts = titleAndTail(item.title, [item.reference]);');
    expect(detail).toContain('<Heading>{titleParts.subject}</Heading>');
    expect(detail).toContain('{titleParts.tail ? <Body muted>{titleParts.tail}</Body> : null}');
  });

  it('keeps a web address whole so it never breaks at a slash or hyphen (area 6, ios-steward-507)', () => {
    const body = keepAddressesWhole('Send a request at example.org/privacy/deletion-request or by email.');
    expect(body).toContain(`example.org/${WJ}privacy/${WJ}deletion-${WJ}request`);
    expect(read(body)).toBe('Send a request at example.org/privacy/deletion-request or by email.');
    expect(keepAddressesWhole('A plain sentence with a well-known word.')).toBe('A plain sentence with a well-known word.');
  });
});

describe('a row of a Pulse card', () => {
  // Seen on an iPhone at its largest text, December 24, 2026: "Horar / ios", "noviem / bre de 2026".
  it('gives the name the whole line at the largest sizes, and shares the line at the ordinary one', () => {
    expect(pulseRowRoom(1, 402)).toEqual({ name: { minWidth: 130, maxWidth: '100%' }, figure: { maxWidth: '50%' } });
    expect(pulseRowRoom(3.571, 402)).toEqual({ name: { minWidth: 330, maxWidth: '100%' }, figure: { maxWidth: '100%' } });
    expect(pulseRowRoom(3.571, 402, 20).name.minWidth).toBe(310);
  });
});
