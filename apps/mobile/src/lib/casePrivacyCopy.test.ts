import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { memberCaseAudience, memberCaseAudienceSummary, memberCaseReaders } from '../features/memberCaseFilingCopy';

// BUG-UG-CASE-PRIVACY-COPY-MISSTATES-READERS-20261106 (#7194). The
// member's case screen used to say "Private by design" while, by default, every
// steward in the chapter's grievance scope can read the case, its notes and its
// documents. The mobile lane has no React renderer, so the card is pinned by
// source.

const caseScreen = readFileSync(fileURLToPath(new URL('../../app/issue/[id].tsx', import.meta.url)), 'utf8');

describe('native issue privacy card', () => {
  it('names the real audience and the campaign lead restriction', () => {
    // #10230: the heading now goes through the session language catalogue.
    expect(caseScreen).toContain("title={t('Who can see this issue')}");
    expect(caseScreen).toContain("You, the committee member assigned to your issue and campaign leads who cover you can read this issue, its notes and its documents. Unless campaign leadership turns off committee access to issues, so can committee members who cover you");
    expect(caseScreen).toContain("People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the organization lets Guide read issue notes, they can also see the issue's three latest notes (the Advisor role only while it is not restricted).");
    expect(caseScreen).toContain("A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.");
  });

  it('says the same in the form a worker opens the issue from, in English and Spanish', async () => {
    const spanish = (await import('./nativeUiSpanish.json')).default as Record<string, string>;
    for (const words of [memberCaseReaders, memberCaseAudience, memberCaseAudienceSummary]) {
      expect(caseScreen).toContain(`t("${words}")`);
      expect(spanish[words]).toBeTruthy();
    }
  });

  it('no longer calls the issue private by design', () => {
    expect(caseScreen).not.toContain('Private by design');
  });
});

// Record 14768: a steward, coordinator or other staff role reading a member's
// case is told who can see it in the third person; the member's own reading
// is unchanged. English and Spanish.
describe('native issue privacy card for a staff reader', () => {
  const staffEnglish = "The worker, the committee member assigned to the issue and campaign leads who cover the worker can read this issue, its notes and its documents.";
  it('speaks to the staff reader on someone else\'s issue and keeps the worker sentence for the worker', () => {
    // The row of sections and the notice share one boundary, held through a
    // session check.
    expect(caseScreen).toContain("const settledStaffView = liveStaffHat !== null && item.ownerID !== userID;");
    expect(caseScreen).toContain("const staffView = sections.current.row?.staffView ?? settledStaffView;");
    expect(caseScreen).toContain(`{staffView ? t("${staffEnglish}`);
    expect(caseScreen).toContain(') : t("You, the committee member assigned to your issue and campaign leads who cover you can read this issue');
  });
  it('has the staff sentence in Spanish, informal and in the third person', async () => {
    const spanish = (await import('./nativeUiSpanish.json')).default as Record<string, string>;
    const key = Object.keys(spanish).find((english) => english.startsWith(staffEnglish));
    expect(key).toBeDefined();
    const text = spanish[key!]!;
    expect(text.startsWith('El trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador pueden leer este asunto')).toBe(true);
    expect(text).toContain('la dirección de la campaña desactive el acceso de miembros del comité a los asuntos');
    expect(text).toContain('Si cualquier líder de campaña restringe el asunto, quienes cubren al trabajador como miembros del comité pierden el acceso.');
    for (const word of [' tu ', ' tú ', ' te ', 'Tú', 'usted']) expect(text).not.toContain(word);
  });
});

// The notice is folded. A short summary sits above the case's sections, before
// any form, and See exact access details opens the whole notice in the shared
// sheet with every sentence kept.
describe('native issue privacy notice, folded under its summary', async () => {
  const spanish = (await import('./nativeUiSpanish.json')).default as Record<string, string>;
  const notices = {
    member: Object.keys(spanish).find((english) => english.startsWith('You, the committee member assigned to your issue and campaign leads who cover you'))!,
    staff: Object.keys(spanish).find((english) => english.startsWith('The worker, the committee member assigned to the issue and campaign leads who cover the worker'))!,
  };
  const summaries = {
    member: Object.keys(spanish).find((english) => english.startsWith('In short: you, the committee member assigned to your issue'))!,
    staff: Object.keys(spanish).find((english) => english.startsWith('In short: the worker, the committee member assigned to the issue'))!,
  };
  const sentences = (text: string) => text.split(/(?<=\.)\s+(?=[A-ZÁÉÍÓÚ])/u);
  const sheet = caseScreen.slice(caseScreen.indexOf('<BottomSheet '), caseScreen.indexOf('</BottomSheet>'));

  it.each<'member' | 'staff'>(['member', 'staff'])('keeps every sentence of the %s notice, in English and Spanish, inside the shared sheet', (reader) => {
    const english = notices[reader];
    expect(sentences(english)).toHaveLength(11);
    expect(sentences(spanish[english]!)).toHaveLength(11);
    // The whole notice, once, and only in the sheet.
    expect(caseScreen.split(`t("${english}")`)).toHaveLength(2);
    expect(sheet).toContain(`t("${english}")`);
    for (const title of ['committee member', 'campaign lead', 'Advisor', 'Admin', 'campaign chair']) expect(english).toContain(title);
    expect(english).toContain('(the Advisor role only while it is not restricted)');
    expect(english).toContain('can see its reference, step and deadline, but not its title or');
  });

  it('opens the sheet from a control that gets focus back', () => {
    expect(sheet).toContain("open={privacyOpen} title={t('Who can see this issue')} onClose={() => setPrivacySheet(null)} returnFocusRef={privacyOpener}");
    expect(caseScreen).toContain("<Button label={t('See exact access details')} fitWords variant=\"secondary\" expanded={privacyOpen} focusRef={privacyOpener}");
    expect(spanish['See exact access details']).toBe('Ver los detalles exactos de acceso');
  });

  it('draws one sentence above the sections and the summary in the sheet, worded for the worker or for a staff reader', () => {
    // Record #15869, December 24, 2026: the summary filled the first screen. It opens with the notice now.
    const staffReaders = "The worker, the committee member assigned to the issue and its campaign lead, the campaign leads and committee members who cover the worker, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open its documents.";
    const sentenceAt = caseScreen.indexOf(`<Body muted>{staffView\n          ? t("${staffReaders}")\n          : t("${memberCaseReaders}")}</Body>`);
    expect(sentenceAt).toBeGreaterThan(-1);
    expect(sentenceAt).toBeLessThan(caseScreen.indexOf('<BottomSheet '));
    for (const words of [staffReaders, memberCaseReaders]) {
      expect(sentences(words)).toHaveLength(1);
      expect(sentences(spanish[words]!)).toHaveLength(1);
    }
    for (const words of [`: t("${summaries.member}")`, `? t("${summaries.staff}")`]) {
      expect(caseScreen.split(words)).toHaveLength(2);
      expect(sheet).toContain(words);
    }
    expect(sentenceAt).toBeLessThan(caseScreen.indexOf('<CaseSectionSwitch'));
    expect(caseScreen.indexOf('<CaseSectionSwitch')).toBeLessThan(caseScreen.indexOf('<CaseTabPanel'));
  });

  it.each<'member' | 'staff'>(['member', 'staff'])('names every reader in the %s summary with the notice\'s own role titles and limits', (reader) => {
    const english = summaries[reader];
    const notice = notices[reader];
    for (const title of ['committee member', 'campaign leads', 'Advisor, Admin or campaign chair', "the issue's campaign lead"]) expect(english).toContain(title);
    // Its two closing sentences are the notice's own, word for word.
    const [roles, overdue] = sentences(english).slice(-2) as [string, string];
    expect(roles).toContain('(the Advisor role only while it is not restricted)');
    expect(notice).toContain(roles);
    expect(notice).toContain(overdue);
    // #14158: both versions name who reads the outcome; tests/case-privacy-copy.test.jsx holds that to the database.
    const outcome = `The committee member assigned to ${reader === 'member' ? 'your' : 'the'} issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor`;
    const outcomeSpanish = `Quien tenga ${reader === 'member' ? 'tu' : 'el'} asunto asignado como miembro del comité y cada líder de campaña que puede verlo también pueden ver cómo terminó y cuándo. Las personas con el rol`;
    for (const words of [english, notice]) expect(words).toContain(outcome);
    for (const words of [spanish[english], spanish[notice]]) expect(words).toContain(outcomeSpanish);
    const text = spanish[english]!;
    expect(text.startsWith(reader === 'member'
      ? 'En resumen: tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña o miembro del comité que te cubre.'
      : 'En resumen: el trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña o miembro del comité que cubre al trabajador.')).toBe(true);
    const [spanishRoles, spanishOverdue] = sentences(text).slice(-2) as [string, string];
    expect(spanish[notice]).toContain(spanishRoles);
    expect(spanish[notice]).toContain(spanishOverdue);
    expect(text).not.toContain('usted');
    for (const words of [english, notice]) expect(caseScreen).toContain(words);
    if (reader === 'staff') for (const word of [' tu ', ' tú ', ' te ', 'Tú']) expect(text).not.toContain(word);
  });
});
