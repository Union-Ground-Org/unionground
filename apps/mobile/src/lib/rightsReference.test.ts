import { describe, expect, it, vi } from 'vitest';
import {
  demoteReferenceMailboxLinks,
  loadRightsReference,
  loadWhereToFileFederalCards,
  loadWhereToFileStateCards,
  loadWhereToFileStates,
  referenceMatches,
  referencePeriod,
  WHERE_TO_FILE_LAWSUIT_OWN_DEADLINE,
  WHERE_TO_FILE_LEAVES_OUT,
  WHERE_TO_FILE_OPENERS,
  WHERE_TO_FILE_PUBLIC_WORKERS,
  FILING_FEDERAL_NOTICE,
  whereToFileCategoryForCase,
  whereToFileCategoryForContext,
  whereToFileShown,
  type ReferenceSection,
} from './rightsReference';
import agencies from '../../../../data/reference/labor-rights/agencies.json';
import whereToFileSpanish from '../../../../src/features/rightsLibrary/whereToFileSpanish.json';
import filing from '../../../../data/reference/labor-rights/filing-jurisdictions.json';
import documents from '../../../../data/reference/labor-rights/documents.json';
import laws from '../../../../data/reference/labor-rights/federal-law/index.json';
import regulations from '../../../../data/reference/labor-rights/federal-regulations/index.json';
import { sourceLineCatalogue, sourceLineT } from '../../../../src/lib/i18n/sourceLine.js';
import { nativeUiText, type NativeUiKey } from './nativeUiCopy';
import { rightsLibraryCatalogue } from '../../../../src/lib/i18n/rightsLibrary.js';
import { demoteMailboxLinks } from '../../../../src/features/rightsLibrary/rightsLawLibrary.js';
const languages: ('en' | 'es')[] = ['en', 'es'];

it('keeps native provenance wording identical to the website in both languages', () => {
  const vars = { date: 'Nov 3, 2026, 2:00 PM ET', publisher: 'Public agency', count: 3, reference: 'source-a' };
  for (const language of languages) for (const key of Object.keys(sourceLineCatalogue.en) as (keyof typeof sourceLineCatalogue.en)[]) {
    expect(nativeUiText(language)(sourceLineCatalogue.en[key] as NativeUiKey, vars)).toBe(sourceLineT(language, key, vars));
  }
});

describe.each(languages)('website reference parity in %s', (language) => {
  it('uses the directory wording for agency deadlines and statutes, preserving quotes', async () => {
    const rows = await loadRightsReference('agencies', language);
    const phrases: Record<string, string> = whereToFileSpanish.phrases;
    for (const agency of agencies.agencies) {
      const row = rows.find((item) => item.id === agency.id)!;
      for (const text of [agency.primary_statute, ...agency.deadlines.flatMap((d) => [d.period_text, d.trigger])]) {
        if (text) expect(row.text).toContain(language === 'es' ? phrases[text] ?? text : text);
      }
      for (const d of agency.deadlines) expect(row.text).toContain(d.quote);
    }
  });

  it.each<[ReferenceSection, number]>([
    ['agencies', agencies.agencies.length], ['situations', agencies.scenarios.length],
    ['concepts', agencies.concepts.length], ['filing', filing.jurisdictions.reduce((n, p) => n + p.rules.filter((r) => r.provenance?.review?.status === 'reviewed').length, 0)],
    ['documents', documents.documents.length], ['laws', laws.acts.length], ['regulations', regulations.parts.length], ['excluded', agencies.excluded.length],
  ])('retains every %s record and its complete text', async (section, count) => {
    const rows = await loadRightsReference(section, language);
    expect(rows).toHaveLength(count);
    expect(new Set(rows.map((r) => r.id)).size).toBe(count);
    expect(rows.every((r) => r.title && r.text.length && r.text.every((s) => typeof s === 'string'))).toBe(true);
    if (section !== 'excluded') expect(rows.every((r) => r.provenance || r.sources?.length)).toBe(true);
  });

  it('says with the EEOC number and portal whom they are for, on the line and on the button (#15633)', async () => {
    const row = (await loadRightsReference('agencies', language)).find((item) => item.id === 'eeoc')!;
    const es = language === 'es';
    const phone = es ? 'Personal federal y solicitantes de empleo federal: comuníquense con la oficina de EEO de su agencia, no con este número. Para cargos no federales' : "Federal employees and applicants: contact your own agency's EEO office, not this number. For non-federal charges";
    const portal = es ? 'En línea: cargo no federal, o audiencia o apelación federal' : 'Online: non-federal charge, or federal hearing or appeal';
    expect(row.text).toContain(`${phone}: 1-800-669-4000`);
    expect(row.text).toContain(`${portal}: https://publicportal.eeoc.gov/Portal/Login.aspx`);
    // The button stands far from the line, so it says it as well.
    expect(row.links).toContainEqual({ title: '1-800-669-4000', url: 'tel:18006694000', note: phone });
    // The other numbers stay as they were.
    const osha = (await loadRightsReference('agencies', language)).find((item) => item.id === 'osha')!;
    expect(osha.links?.filter((link) => link.url.startsWith('tel:'))).toEqual([{ title: '800-321-6742', url: 'tel:8003216742' }]);
  });

  it('tells a Postal Service worker how to keep the deadline in all three places, with the links and in the chosen language (#15633)', async () => {
    const es = language === 'es';
    const call = es ? 'Una llamada a la EEOC no inicia el asesoramiento de USPS.' : 'A call to the EEOC does not start USPS counseling.';
    const title = es ? 'Nota de la biblioteca de Union Ground' : 'Note from the Union Ground library';
    for (const [section, id] of [['situations', 'discrimination'], ['agencies', 'eeoc'], ['documents', '08-eeoc-federal-sector']] as [ReferenceSection, string][]) {
      const row = (await loadRightsReference(section, language)).find((item) => item.id === id)!;
      const at = row.text.findIndex((text) => text.includes(call));
      expect(at, id).toBeGreaterThan(-1);
      expect(row.text[at], id).toContain('(https://efile.usps.com/efile/login)');
      expect(row.text[at], id).toContain('(https://about.usps.com/publications/pub133/pub133_010.htm)');
      if (section !== 'situations') expect(row.text[at - 1], id).toBe(title);
      if (section === 'documents') {
        expect(at).toBe(1);
        expect(row.text[2]).toBe(documents.documents.find((item) => item.id === id)!.body_md);
        expect(row.sources).toHaveLength(1);
      }
    }
  });

  it('says how long somebody has on every situation card in the chosen language', async () => {
    const rows = await loadRightsReference('situations', language);
    for (const card of agencies.scenarios) {
      expect(rows.find((row) => row.id === card.id)!.text).toEqual(language === 'es' ? [card.summary_es, card.urgency_text_es] : [card.summary, card.urgency_text]);
    }
  });

  it('titles and describes every situation card in the chosen language', async () => {
    const rows = await loadRightsReference('situations', language);
    for (const card of agencies.scenarios) {
      const row = rows.find((r) => r.id === card.id)!;
      expect([row.title, row.text[0]]).toEqual(language === 'es' ? [card.title_es, card.summary_es] : [card.title, card.summary]);
      expect(row.title && row.text[0]).toBeTruthy();
      expect(row.provenance).toMatchObject({ provenance_id: card.provenance.provenance_id, source: { ...card.provenance.source, title: row.title } });
    }
  });

  it('shows the retaliation summary in the chosen language', async () => {
    const card = agencies.concepts.find((row) => row.id === 'anti-retaliation')!;
    const row = (await loadRightsReference('concepts', language)).find((r) => r.id === card.id)!;
    expect(row.text).toEqual([language === 'es' ? card.summary_es : card.summary, card.applies_to]);
  });

  it('keeps filing periods with their whole explanation, qualifications and sources', async () => {
    const rows = await loadRightsReference('filing', language);
    const nm = rows.find((r) => r.id === 'US-NM-0')!;
    const nmSource = filing.jurisdictions.find((j) => j.subdivision === 'NM')!;
    expect(nm.text).toContain(nmSource.rules[0]![language]);
    expect(nm.sources?.length).toBeGreaterThan(0);
  });

  it('distinguishes every filing rule with the website rule and translated country', async () => {
    const rows = await loadRightsReference('filing', language);
    const countries = new Intl.DisplayNames(language, { type: 'region' });
    const fallback = language === 'es' ? 'Consulta con la agencia' : 'Check with the agency';
    let index = 0;
    for (const place of filing.jurisdictions) for (const rule of place.rules.filter((r) => r.provenance?.review?.status === 'reviewed')) {
      const label = rightsLibraryCatalogue[language][`rightsLibrary.filingRule.${rule.kind}${'remedy' in rule ? `_${rule.remedy}` : ''}` as keyof typeof rightsLibraryCatalogue.en];
      expect(rows[index]!.title).toBe(`${place.name}, ${countries.of(place.country)} · ${label}`);
      const expectedPeriod = rule.period
        ? new Intl.NumberFormat(language, { style: 'unit', unit: rule.period.unit, unitDisplay: 'long' }).format(rule.period.value)
        : fallback;
      expect(rows[index]!.text).toContain(expectedPeriod);
      if (rule.agency) expect(rows[index]!.text).toContain(rule.agency);
      expect(rows[index]!.text).toContain(rule[language]);
      index += 1;
    }
    expect(rows).toHaveLength(index);
    expect(new Set(rows.map((row) => row.title)).size).toBe(rows.length);
  });

  it('loads the verified periods without Intl unit support', async () => {
    const fallback = language === 'es' ? 'Consulta con la agencia' : 'Check with the agency';
    const expected = filing.jurisdictions.flatMap((place) => place.rules
      .filter((r) => r.provenance?.review?.status === 'reviewed')
      .map((rule) => (
        rule.period
          ? new Intl.NumberFormat(language, { style: 'unit', unit: rule.period.unit, unitDisplay: 'long' }).format(rule.period.value)
          : fallback
      )));
    const unsupported = vi.spyOn(Intl, 'NumberFormat').mockImplementation(function () { throw new RangeError('Unit formatting unavailable'); });
    try {
      const rows = await loadRightsReference('filing', language);
      expect(rows.map((row) => row.text.find((part) => expected.includes(part)))).toEqual(expected);
    } finally { unsupported.mockRestore(); }
  });

  it('matches the website for singular and plural days, months and years', () => {
    for (const unit of ['day', 'month', 'year']) for (const value of [1, 2]) {
      expect(referencePeriod({ value, unit }, language)).toBe(new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(value));
    }
  });
});

it('demotes exactly the same captured mailbox links as the website while retaining real contact and page links', () => {
  const samples = documents.documents.map((row) => row.body_md);
  samples.push('Email [box@](mailto:box@mass.gov) [mass.gov](https://www.mass.gov/box%40mass.gov) or [address](https://www.mass.gov/box@mass.gov) and [form](https://www.mass.gov/forms/x).');
  for (const markdown of samples) expect(demoteReferenceMailboxLinks(markdown)).toBe(demoteMailboxLinks(markdown));
  const agency = agencies.agencies.find((row) => row.id === 'ma-dls')!;
  expect(agency.contact).toContainEqual(expect.objectContaining({ field: 'email', value: 'safepublicworkplacemailbox@mass.gov' }));
});

it('searches titles and full text without accents', () => {
  const row = { id: 'one', title: 'Negociación colectiva', text: ['Representación sindical'] };
  expect(referenceMatches(row, ' NEGOCIACION ')).toBe(true);
  expect(referenceMatches(row, 'representacion')).toBe(true);
  expect(referenceMatches(row, 'unrelated')).toBe(false);
});

describe.each(languages)('where-to-file reference parity in %s', (language) => {
  it('keeps legacy law_library agencies isolated at 11 while held, and combines referral_agencies in Where to file', async () => {
    const legacyRows = await loadRightsReference('agencies', language);
    expect(legacyRows).toHaveLength(11);
    const legacyIds = new Set(legacyRows.map((row) => row.id));
    for (const heldId of ['ftc', 'irs', 'al-bar-lrs', 'ca-discrimination', 'ct-safety', 'nj-safety']) {
      expect(legacyIds.has(heldId)).toBe(false);
    }

    const states = await loadWhereToFileStates();
    expect(states).toHaveLength(51);
    const federal = await loadWhereToFileFederalCards(language);
    expect(federal).toHaveLength(6);
    expect(federal.map((card) => card.id)).toContain('federal-ftc');
    expect(federal.map((card) => card.id)).toContain('federal-irs');
    expect(federal.every((card) => Boolean(card.provenance) && card.links.length > 0)).toBe(true);

    const caCards = await loadWhereToFileStateCards('CA', language, whereToFileCategoryForContext('Unpaid wages'));
    expect(caCards).toHaveLength(5);
    expect(caCards[0]?.category).toBe('wages');
    expect(caCards[0]?.focused).toBe(true);
    expect(caCards.every((card) => Boolean(card.provenance) && card.links.length > 0)).toBe(true);

    const alCards = await loadWhereToFileStateCards('AL', language);
    const alWages = alCards.find((card) => card.category === 'wages');
    expect(alWages?.lines.join(' ')).toContain(language === 'es' ? 'Consulta con la agencia' : 'Check with the agency');
    expect(alWages?.lines.join(' ')).not.toContain('6-2-38');

    const inCards = await loadWhereToFileStateCards('IN', language);
    const inBar = inCards.find((card) => card.category === 'lawyer_referral');
    expect(inBar?.links).toEqual([]);
    expect(inBar?.provenance).toBeUndefined();
    expect(inBar?.lines.join(' ')).toContain(language === 'es' ? 'Consulta con la agencia' : 'Check with the agency');

    const gaCards = await loadWhereToFileStateCards('GA', language);
    const gaDisc = gaCards.find((card) => card.category === 'discrimination');
    expect(gaDisc?.lines.join(' ')).toContain('42 U.S.C. § 2000e-5(e)(1)');

    // #15384: Massachusetts public-employee safety names the two-year court action and its waiver.
    const maSafety = (await loadWhereToFileStateCards('MA', language)).find((card) => card.category === 'safety');
    const maLines = maSafety?.lines.join('\n') ?? '';
    expect(maLines).toContain(language === 'es' ? 'Demanda judicial: 2 años para demandar ante el tribunal superior' : 'Court action: 2 years to sue in superior court');
    expect(maLines).toContain('M.G.L. c.149, s.185(d), (f)');
    // M.G.L. c. 149, § 185(f) names what the lawsuit waives; a federal complaint is not on that list.
    expect(maLines).toContain(language === 'es'
      ? 'Al presentar esta demanda, renuncias a tus otros reclamos por los mismos hechos basados en un contrato, un contrato colectivo (incluida una queja formal o un arbitraje), la ley estatal o el derecho consuetudinario (common law). No renuncias a una denuncia según la ley federal, que tiene su propio plazo. Habla con el comité antes de elegirla.'
      : 'Filing this lawsuit gives up your other claims over the same acts under a contract, a union contract (including a grievance or arbitration), state law or the common law. It does not give up a complaint under federal law, which has its own deadline. Talk to the committee before choosing it.');
    expect(maLines).not.toMatch(/your other remedies|tus otros recursos/);
    expect(maLines).toContain(language === 'es' ? '29 CFR 1977.15(d), aplicado por 454 CMR 25.07(2)' : '29 CFR 1977.15(d), applied by 454 CMR 25.07(2)');
    // #15633: Delaware's state court period stands beside the federal agency's window, not in it.
    const deLines = (await loadWhereToFileStateCards('DE', language)).find((card) => card.category === 'retaliation')?.lines.join('\n') ?? '';
    expect(deLines).toContain(language === 'es' ? 'Plazo para presentar: Consulta con la agencia' : 'Filing window: Check with the agency');
    expect(deLines).toContain(language === 'es' ? 'Demanda judicial: 3 años para demandar ante un tribunal estatal' : 'Court action: 3 years to sue in state court');
    const deWages = (await loadWhereToFileStateCards('DE', language)).find((card) => card.category === 'wages')?.lines.join('\n') ?? '';
    expect(deWages).toContain(language === 'es' ? 'Plazo para presentar: Consulta con la agencia' : 'Filing window: Check with the agency');
    expect(deWages).toContain(language === 'es' ? '2 años para demandar ante un tribunal estatal' : '2 years to sue in state court');
    expect(deWages).toContain(language === 'es' ? 'Presenta un formulario de reclamo de salario (Wage Claim Form)' : 'Submit a Wage Claim Form through the Delaware Department of Labor');
    const nyCards = await loadWhereToFileStateCards('NY', language);
    const nyWages = nyCards.find((card) => card.category === 'wages');
    expect(nyWages?.provenance).toMatchObject({ source: { url: 'https://forms.labor.ny.gov/WP/LS223.2.pdf' } });
    expect(nyWages?.courtProvenance).toMatchObject({ source: { url: 'https://legislation.nysenate.gov/pdf/laws/LAB198' } });
    expect(nyCards.find((card) => card.category === 'retaliation')?.courtProvenance).toBeUndefined();
    const njLines = (await loadWhereToFileStateCards('NJ', language)).find((card) => card.category === 'discrimination')?.lines ?? [];
    expect(njLines).toContain(`${language === 'es' ? 'Demanda judicial' : 'Court action'}: ${WHERE_TO_FILE_LAWSUIT_OWN_DEADLINE[language]}`);
    const mtLines = (await loadWhereToFileStateCards('MT', language)).find((card) => card.category === 'retaliation')?.lines.join('\n') ?? '';
    expect(mtLines).toContain(`${WHERE_TO_FILE_LEAVES_OUT.written_contract![language]} (MCA § 39-2-912(1)(b))`);
    for (const state of states) for (const card of await loadWhereToFileStateCards(state.subdivision, language)) {
      for (const link of card.links.filter((row) => row.url.startsWith('tel:'))) expect(link.url, card.id).toMatch(/^tel:\+?1?\d{10}$/u);
    }
    const ctCards = await loadWhereToFileStateCards('CT', language);
    const ctSafety = ctCards.find((card) => card.category === 'safety');
    expect(ctSafety?.agencyName).toContain('CONN-OSHA');
    expect(ctSafety?.lines.join(' ')).toContain('180');
    expect(ctSafety?.lines.join(' ')).toContain('C.G.S. § 31-379');
    expect(ctSafety?.links[0]?.url).toBe('https://portal.ct.gov/dol/divisions/conn-osha');

    const njCards = await loadWhereToFileStateCards('NJ', language);
    const njSafety = njCards.find((card) => card.category === 'safety');
    expect(njSafety?.lines.join(' ')).toContain('180');
    expect(njSafety?.lines.join(' ')).toContain('N.J.S.A. 34:6A-45(b)');
  });
});

it('offers Where to file only when released, and only to organizations in the United States (#15633)', () => {
  expect(whereToFileShown(true, { country: 'US' })).toBe(true);
  expect(whereToFileShown(false, { country: 'US' })).toBe(false);
  expect(whereToFileShown(null, { country: 'US' })).toBe(false);
  for (const formats of [{ country: 'CA' }, { country: null }, null, undefined]) expect(whereToFileShown(true, formats)).toBe(false);
});

it('shows the website Spanish on every state and federal card, and no English wording it replaces (#15633)', async () => {
  const phrases: Record<string, string> = whereToFileSpanish.phrases;
  const english = Object.keys(phrases).filter((text) => / (?:the|of|within|with|by|from|after) /u.test(text));
  const lines = (await loadWhereToFileFederalCards('es')).flatMap((card) => card.lines);
  for (const state of await loadWhereToFileStates()) lines.push(...(await loadWhereToFileStateCards(state.subdivision, 'es')).flatMap((card) => card.lines));
  const shown = lines.join('\n');
  expect(english.filter((text) => shown.includes(text))).toEqual([]);
  expect(shown).toContain('Plazo para presentar: 3 años — dentro de 3 años — (desde la fecha en que se ganaron los salarios)');
  expect(shown).toContain('OSH Act y varias leyes que protegen a denunciantes');
});

it('asks an issue title for the topic when its type names none, and shares the website labels (#15633)', () => {
  expect(whereToFileCategoryForCase('Other', 'Unpaid overtime')).toBe('wages');
  expect(whereToFileCategoryForCase('Safety', 'Unpaid overtime')).toBe('safety');
  expect(whereToFileCategoryForCase(null, null)).toBeNull();
  for (const language of languages) {
    const web = rightsLibraryCatalogue[language];
    expect(WHERE_TO_FILE_OPENERS.fromCase[language]).toBe(web['whereToFile.openFromCase']);
    expect(WHERE_TO_FILE_OPENERS.fromCard[language]).toBe(web['whereToFile.openFromCard']);
    expect(WHERE_TO_FILE_PUBLIC_WORKERS[language]).toBe(web['whereToFile.publicWorkers']?.replace('your committee member', 'the committee').replace('a tu miembro del comité', 'al comité'));
    // The website carries the same words, in its own change; as soon as both are on Main they stay equal.
    const site = web as Record<string, string | undefined>;
    if (site['rightsLibrary.filingFederalTitle']) {
      expect(FILING_FEDERAL_NOTICE[language]).toEqual({ title: site['rightsLibrary.filingFederalTitle'], rule: site['rightsLibrary.filingFederalRule'],
        postal: site['rightsLibrary.filingFederalPostal'], other: site['rightsLibrary.filingFederalOther'], labor: site['rightsLibrary.filingFederalLabor'] });
    }
    expect(WHERE_TO_FILE_LAWSUIT_OWN_DEADLINE[language]).toBe(web['whereToFile.lawsuitOwnDeadline']);
    for (const [rule, words] of Object.entries(WHERE_TO_FILE_LEAVES_OUT)) {
      expect(words[language], rule).toBe(web[`whereToFile.leavesOut.${rule}` as keyof typeof web]);
    }
  }
});

it('uses word boundaries in whereToFileCategoryForContext to avoid substring false positives', () => {
  expect(whereToFileCategoryForContext('Harassment complaint stopped')).toBe('discrimination');
  expect(whereToFileCategoryForContext('Multiple questions')).toBeNull();
  expect(whereToFileCategoryForContext('Dropped shift hours')).toBe('wages');
  expect(whereToFileCategoryForContext('Missing PPE')).toBe('safety');
  expect(whereToFileCategoryForContext('Equal pay')).toBe('discrimination');
  expect(whereToFileCategoryForContext('Campfire story')).toBeNull();
});
