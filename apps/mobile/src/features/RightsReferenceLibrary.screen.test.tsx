// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import questions from '../../../../src/features/rightsQuestions/questions.json';
import { rightsQuestionsCatalogue } from '../../../../src/lib/i18n/rightsQuestions.js';
import { loadRightsReference, loadWhereToFileFederalCards, loadWhereToFileStateCards, loadWhereToFileStates } from '../lib/rightsReference';
import { Dimensions, Linking } from 'react-native';
import { LARGEST_TEXT_SCALE } from '../lib/textScale';
import documents from '../../../../data/reference/labor-rights/documents.json';
import filing from '../../../../data/reference/labor-rights/filing-jurisdictions.json';
import agencies from '../../../../data/reference/labor-rights/agencies.json';
import clockWords from '../../../../tests/fixtures/safety-retaliation-clock-words.json';
import { rightsLibraryCatalogue } from '../../../../src/lib/i18n/rightsLibrary.js';
const state = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', law: false, glossary: false, whereToFile: false, country: 'US' as string | null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) => open ? h('div', { role: 'dialog' }, children) : null }));
vi.mock('../components/SourceLine', () => ({ SourceLine: ({ provenance }: { provenance: unknown }) => h('span', null, provenance ? 'source-present' : 'source-missing') }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ border: '#888888', card: '#ffffff', muted: '#eeeeee' }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: state.language, regionalFormats: { country: state.country } }) }));
vi.mock('../services/memberSwitches', () => ({
  useMemberOrganizationSwitchRead: (key: string) => key === 'features.learn.glossary'
    ? state.glossary
    : key === 'features.rights.where_to_file'
      ? state.whereToFile
      : state.law,
}));
import { RightsReferenceLibrary } from './RightsReferenceLibrary';

// A safety row's heading names its step: a complaint, unless its remedy says otherwise.
const clockTitle = (row: { remedy?: string }, language: 'en' | 'es') => (row.remedy ? clockWords.headings[row.remedy as keyof typeof clockWords.headings] : clockWords.heading)[language];
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); });
const names = () => exposedNames(screen!.container);
const named = (label: string) => Array.from(screen!.container.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)!;

describe.each(['ios', 'android'] as const)('rights references on %s', (platform) => {
  it.each(['en', 'es'] as const)('keeps captured mailbox text out of document actions in %s', async (language) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    screen = await render(h(RightsReferenceLibrary));
    const library = language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library';
    await press(named(library));
    await act(async () => { await press(named(language === 'es' ? 'Páginas de agencias y guías' : 'Agency pages and guides')); await loadRightsReference('documents', language); });
    const document = documents.documents.find((row) => row.id === '04-dls-report-public-worksite-accident')!;
    await typeInto(screen.container.querySelector('input')!, document.title);
    await press(named(document.title));
    expect(screen.container.textContent).toContain('safepublicworkplacemailbox@');
    expect(names()).not.toContain('mass.gov');
    const official = [...document.body_md.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/gu)].find((match) => !/%40|@/iu.test(match[2]!))!;
    expect(open).not.toHaveBeenCalled();
    await press(named(official[1]!));
    expect(open).toHaveBeenCalledExactlyOnceWith(official[2]);
    await press(named(language === 'es' ? 'Todos los resultados' : 'All results'));
    await press(named(library));
    await act(async () => { await press(named(language === 'es' ? 'Agencias' : 'Agencies')); await loadRightsReference('agencies', language); });
    const agency = agencies.agencies.find((row) => row.id === 'ma-dls')!;
    await typeInto(screen.container.querySelector('input')!, agency.name);
    await press(named(agency.name));
    await press(named('safepublicworkplacemailbox@mass.gov'));
    expect(open).toHaveBeenLastCalledWith('mailto:safepublicworkplacemailbox@mass.gov');
  });

  it.each<['en' | 'es', string]>([
    ['en', "Federal employees and applicants: contact your own agency's EEO office, not this number. For non-federal charges"],
    ['es', 'Personal federal y solicitantes de empleo federal: comuníquense con la oficina de EEO de su agencia, no con este número. Para cargos no federales'],
  ])('says at the button with the EEOC number whom it is for, seen and spoken, in %s (#15633)', async (language, note) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    screen = await render(h(RightsReferenceLibrary));
    await press(named(language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(language === 'es' ? 'Agencias' : 'Agencies')); await loadRightsReference('agencies', language); });
    const agency = agencies.agencies.find((row) => row.id === 'eeoc')!;
    await typeInto(screen.container.querySelector('input')!, agency.name);
    await press(named(agency.name));
    const button = named(`1-800-669-4000. ${note}`);
    expect(button.textContent).toBe('1-800-669-4000');
    expect(button.previousElementSibling?.textContent).toBe(note);
    await press(button);
    expect(open).toHaveBeenLastCalledWith('tel:18006694000');
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Note from the Union Ground library', 'by mail', 'A call to the EEOC does not start USPS counseling.', 'The link could not be opened.'],
    ['es', 'Nota de la biblioteca de Union Ground', 'por correo', 'Una llamada a la EEOC no inicia el asesoramiento de USPS.', 'No se pudo abrir el enlace.'],
  ])('puts the postal links with the words they belong to, seen and read aloud, in %s (#15633)', async (language, title, mail, call, failed) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    screen = await render(h(RightsReferenceLibrary));
    const library = language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library';
    // The order on the screen is the order a screen reader takes.
    const place = (words: string) => { const at = screen!.container.textContent!.indexOf(words); expect(at, words).toBeGreaterThan(-1); return at; };
    const inOrder = (...words: string[]) => { const at = words.map(place); expect(at).toEqual([...at].sort((a, b) => a - b)); };
    const names = () => exposedNames(screen!.container);
    const openRow = async (section: 'documents' | 'agencies' | 'situations', label: string, name: string) => {
      await press(named(library));
      await act(async () => { await press(named(label)); await loadRightsReference(section, language); });
      await typeInto(screen!.container.querySelector('input')!, name);
      await press(named(name));
    };

    const page = documents.documents.find((row) => row.id === '08-eeoc-federal-sector')!;
    await openRow('documents', language === 'es' ? 'Páginas de agencias y guías' : 'Agency pages and guides', page.title);
    inOrder(title, call, 'If you are a federal employee or job applicant, the law protects you');
    const [efile, letter] = [named('USPS EEO efile'), named(mail)];
    const excerpt = Array.from(screen.container.querySelectorAll('span')).find((node) => node.textContent?.startsWith('If you are a federal employee or job applicant, the law'))!;
    for (const button of [efile, letter]) expect(button.compareDocumentPosition(excerpt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(names().indexOf('USPS EEO efile')).toBeLessThan(names().indexOf(mail));
    // The agency's own links still come after its page.
    expect(names().indexOf(mail)).toBeLessThan(names().indexOf('alternative dispute resolution (ADR)'));
    await press(efile);
    expect(open).toHaveBeenLastCalledWith('https://efile.usps.com/efile/login');
    open.mockRejectedValueOnce(new Error('no browser'));
    await act(async () => { await press(letter); });
    inOrder(call, failed, 'If you are a federal employee or job applicant, the law protects you');
    await press(named(language === 'es' ? 'Todos los resultados' : 'All results'));

    const card = agencies.scenarios.find((row) => row.id === 'discrimination')!;
    await openRow('situations', language === 'es' ? 'Situaciones' : 'Situations', language === 'es' ? card.title_es : card.title);
    expect(screen.container.textContent).toContain(call);
    expect(names().indexOf(mail)).toBeLessThan(names().indexOf('Massachusetts Commission Against Discrimination'));
    await press(named(language === 'es' ? 'Todos los resultados' : 'All results'));

    const eeoc = agencies.agencies.find((row) => row.id === 'eeoc')!;
    await openRow('agencies', language === 'es' ? 'Agencias' : 'Agencies', eeoc.name);
    const quote = Array.from(screen.container.querySelectorAll('span')).find((node) => node.textContent === eeoc.deadlines.find((row) => row.id === 'eeoc-federal-counselor')!.quote)!;
    expect(named(mail).compareDocumentPosition(quote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each<['en' | 'es', string]>([['en', 'The link could not be opened.'], ['es', 'No se pudo abrir el enlace.']])('says once, at the button that was pressed, that a link could not be opened, in %s (#15633)', async (language, failed) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    screen = await render(h(RightsReferenceLibrary));
    await press(named(language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(language === 'es' ? 'Páginas de agencias y guías' : 'Agency pages and guides')); await loadRightsReference('documents', language); });
    // The page with the most buttons for one address.
    const linksOf = (text: string) => [...text.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/gu)].map((match) => ({ title: match[1]!, url: match[2]! }));
    const most = (text: string) => { const urls = linksOf(text).map((link) => link.url); return Math.max(0, ...urls.map((url) => urls.filter((other) => other === url).length)); };
    const page = [...documents.documents].sort((a, b) => most(b.body_md) - most(a.body_md))[0]!;
    expect(most(page.body_md)).toBeGreaterThanOrEqual(12);
    await typeInto(screen.container.querySelector('input')!, page.title);
    await press(named(page.title));
    const links = linksOf(page.body_md);
    const shared = links.find((link) => links.filter((other) => other.url === link.url).length === most(page.body_md))!.url;
    const titles = new Set(links.map((link) => link.title));
    const buttons = () => Array.from(screen!.container.querySelectorAll<HTMLElement>('[role="button"]')).filter((node) => titles.has(node.textContent!));
    expect(buttons()).toHaveLength(links.length);
    const [first, second] = links.flatMap((link, index) => (link.url === shared ? [index] : []));
    for (const index of [second!, first!]) {
      await act(async () => { await press(buttons()[index]!); });
      expect(open).toHaveBeenLastCalledWith(shared);
      expect(screen.container.textContent!.split(failed)).toHaveLength(2);
      expect(buttons()[index]!.nextElementSibling?.textContent).toBe(failed);
    }
  });

  it.each<['en' | 'es', string]>([['en', 'The link could not be opened.'], ['es', 'No se pudo abrir el enlace.']])('drops a late failure of a document that is no longer open, in %s (#15633)', async (language, failed) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const refusals: (() => void)[] = [];
    vi.spyOn(Linking, 'openURL').mockImplementation(() => new Promise((_, reject) => { refusals.push(() => reject(new Error('no browser'))); }));
    screen = await render(h(RightsReferenceLibrary));
    await press(named(language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(language === 'es' ? 'Páginas de agencias y guías' : 'Agency pages and guides')); await loadRightsReference('documents', language); });
    const title = (id: string) => documents.documents.find((item) => item.id === id)!.title;
    const link = (id: string, index: number) => [...documents.documents.find((item) => item.id === id)!.body_md.matchAll(/\[([^\]]+)\]\(https:\/\/[^\s)]+(?:\s+"[^"]*")?\)/gu)][index]![1]!;
    const [first, second] = ['01-dlr-prohibited-practices', '02-ma-mcad'] as const;
    const openDocument = async (id: string) => { await typeInto(screen!.container.querySelector('input')!, title(id)); await press(named(title(id))); };
    const back = () => press(named(language === 'es' ? 'Todos los resultados' : 'All results'));
    const refuse = (index: number) => act(async () => { refusals[index]!(); });
    const said = () => screen!.container.textContent!.split(failed).length - 1;

    // Pressed in one document, refused only when another is open: said nowhere, not even back in the first.
    await openDocument(first);
    await press(named(link(first, 0)));
    await back(); await openDocument(second);
    await refuse(0);
    expect(said()).toBe(0);
    await back(); await openDocument(first);
    expect(said()).toBe(0);

    // Two presses in one document: only the last one counts.
    await press(named(link(first, 0)));
    await press(named(link(first, 0)));
    await refuse(1);
    expect(said()).toBe(0);
    await refuse(2);
    expect(said()).toBe(1);

    // A message that stands does not go along to the next document, and does not wait in this one.
    await back(); await openDocument(second);
    expect(said()).toBe(0);
    await back(); await openDocument(first);
    expect(said()).toBe(0);
  });

  it.each(['en', 'es'] as const)('offers distinct filing rules and their full guidance in %s', async (language) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    screen = await render(h(RightsReferenceLibrary));
    await press(named(language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(language === 'es' ? 'Reglas de presentación por jurisdicción' : 'Filing rules by jurisdiction')); await loadRightsReference('filing', language); });
    const place = filing.jurisdictions.find((row) => row.subdivision === 'RI')!;
    await typeInto(screen.container.querySelector('input')!, place.name);
    const country = language === 'es' ? 'Estados Unidos' : 'United States';
    for (const rule of place.rules.filter((r) => r.provenance?.review?.status === 'reviewed')) {
      const label = rightsLibraryCatalogue[language][`rightsLibrary.filingRule.${rule.kind}${'remedy' in rule ? `_${rule.remedy}` : ''}` as keyof typeof rightsLibraryCatalogue.en];
      const title = `${place.name}, ${country} · ${label}`;
      expect(names()).toContain(title);
      await press(named(title));
      expect(screen.container.textContent).toContain(rule[language]);
      if (rule.agency) expect(screen.container.textContent).toContain(rule.agency);
      expect(screen.container.textContent).toContain(rule.period
        ? new Intl.NumberFormat(language, { style: 'unit', unit: rule.period.unit, unitDisplay: 'long' }).format(rule.period.value)
        : (language === 'es' ? 'Consulta con la agencia' : 'Check with the agency'));
      await press(named(language === 'es' ? 'Todos los resultados' : 'All results'));
    }
  });

  // #15633: a federal or Postal Service worker reads this before any state, also when a search is on.
  it.each<['en' | 'es', number]>([
    ['en', 1], ['es', 1], ['en', LARGEST_TEXT_SCALE[platform]], ['es', LARGEST_TEXT_SCALE[platform]],
  ])('warns federal and Postal Service workers before the first state and before search results in %s at scale %s', async (language, fontScale) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const es = language === 'es';
    const opened = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const words = es ? [
      '¿Agencia federal o Servicio Postal de Estados Unidos? No te bases en un plazo estatal para un reclamo sobre ese empleo.',
      'Represalias por seguridad laboral en el Servicio Postal: Presenta la denuncia de inmediato ante la OSHA federal. Por lo general tienes 30 días calendario desde que te comunican la decisión, aunque entre en vigor más tarde.',
      'Otras personas que trabajan para el gobierno federal: Si sufres represalias por seguridad laboral, confirma hoy el procedimiento de tu propia agencia.',
      'Relaciones laborales: Si tu denuncia está cubierta, el personal del Servicio Postal acude a la Junta Nacional de Relaciones Laborales; el personal de otras agencias federales por lo general acude a la Autoridad Federal de Relaciones Laborales. Confírmalo hoy. No des por hecho que una denuncia estatal o una queja laboral conserva ese plazo.',
    ] : [
      'Federal agency or U.S. Postal Service? Do not use a state filing deadline for a claim about that job.',
      'Postal Service safety retaliation: File with federal OSHA right away. You generally have 30 calendar days after you are told of the decision, even if it takes effect later.',
      'Other federal workers: For safety retaliation, check your own agency’s procedure today.',
      'Labor relations: For a covered charge, Postal Service workers use the National Labor Relations Board; other federal workers generally use the Federal Labor Relations Authority. Check today. A state filing or a grievance may not protect that deadline.',
    ];
    const link = es ? 'OSHA federal' : 'Federal OSHA';
    const shown = () => screen!.container.textContent!;
    screen = await render(h(RightsReferenceLibrary));
    await press(named(es ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    expect(shown()).not.toContain(words[0]);
    await act(async () => { await press(named(es ? 'Reglas de presentación por jurisdicción' : 'Filing rules by jurisdiction')); await loadRightsReference('filing', language); });
    const country = es ? 'Estados Unidos' : 'United States';
    const before = (name: string) => {
      const warning = words.join('') + link;
      if (es && platform === 'ios' && fontScale === LARGEST_TEXT_SCALE.ios) {
        // 16e: the 309pt line cut these words after "Represalia" and "procedimie".
        // Allow only Spanish syllable breaks on screen; speak each original paragraph once.
        expect(shown()).toContain('Repre\u00adsalias');
        expect(shown()).toContain('procedi\u00admiento');
        expect(shown().replaceAll('\u00ad', '')).toContain(warning);
        expect(names().filter((item) => words.includes(item))).toEqual(words.slice(1, 3));
      } else {
        expect(shown()).toContain(warning);
      }
      // The sheet itself is named by all it holds; a row's name is one short line.
      const first = names().findIndex((item) => item.length < 200 && item.includes(`, ${country} · `));
      expect(names()[first]).toContain(name);
      expect(names().indexOf(link)).toBeGreaterThan(-1);
      expect(names().indexOf(link)).toBeLessThan(first);
      expect(shown().indexOf(words[3]!)).toBeLessThan(shown().indexOf(`, ${country} · `));
    };
    before('');
    await typeInto(screen.container.querySelector('input')!, 'Ohio');
    before('Ohio');
    await press(named(link));
    expect(opened.mock.calls).toEqual([[`https://www.osha.gov/whistleblower/${es ? 'WBComplaintSpanish' : 'WBComplaint'}`]]);
    // Another list does not carry it.
    await press(named(es ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(es ? 'Agencias' : 'Agencies')); await loadRightsReference('agencies', language); });
    expect(shown()).not.toContain(words[0]);
  });

  // #15633: South Carolina has two safety rows; a search offers both by name, and each opens alone with its own period and office.
  it.each(['en', 'es'] as const)('offers the South Carolina lawsuit and private-sector complaint as two results in %s', async (language) => {
    setPlatform(platform); state.language = language; state.law = true; state.glossary = false; state.whereToFile = false;
    const es = language === 'es';
    screen = await render(h(RightsReferenceLibrary));
    await press(named(es ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    await act(async () => { await press(named(es ? 'Reglas de presentación por jurisdicción' : 'Filing rules by jurisdiction')); await loadRightsReference('filing', language); });
    await typeInto(screen.container.querySelector('input')!, 'South Carolina');
    const both = clockWords.rows.filter((row) => row.state === 'SC');
    const titles = both.map((row) => `South Carolina, ${es ? 'Estados Unidos' : 'United States'} · ${clockTitle(row, language)}`);
    expect(new Set(titles).size).toBe(2);
    expect(names().filter((name) => name.startsWith('South Carolina, '))).toEqual(titles);
    const offices = ['South Carolina Court of Common Pleas', 'SC OSHA (Department of Labor, Licensing and Regulation)'];
    for (const [index, row] of both.entries()) {
      await press(named(titles[index]!));
      const card = screen.container.textContent;
      for (const words of [row[language], row.period[es ? 1 : 0]!, offices[index]!]) expect(card, titles[index]).toContain(words);
      expect(card, titles[index]).not.toContain(both[1 - index]![language]);
      await press(named(es ? 'Todos los resultados' : 'All results'));
    }
  });

  it.each(['en', 'es'] as const)('uses the web switches, common answers and language in %s', async (language) => {
    setPlatform(platform); state.language = language; state.law = false; state.glossary = false; state.whereToFile = false;
    screen = await render(h(RightsReferenceLibrary));
    expect(names()).not.toContain('Glossary'); expect(names()).not.toContain('Glosario');
    expect(names()).not.toContain('Laws and agencies library'); expect(names()).not.toContain('Biblioteca de leyes y agencias');
    expect(names()).not.toContain('Where to file'); expect(names()).not.toContain('Dónde presentar una denuncia');
    await press(named(questions[language].title));
    await press(named(questions[language]['meetingNotes.q']));
    expect(screen.container.textContent).toContain(questions[language]['meetingNotes.a']);
    state.glossary = true; state.law = true;
    await screen.rerender(h(RightsReferenceLibrary));
    expect(names()).not.toContain(language === 'es' ? 'Glosario' : 'Glossary');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await press(named(language === 'es' ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'));
    expect(names()).toContain(language === 'es' ? 'Leyes federales' : 'Federal laws');
    await act(async () => {
      await press(named(language === 'es' ? 'Agencias' : 'Agencies'));
      await loadRightsReference('agencies', language);
    });
    expect(screen.container.textContent).toContain('Equal Employment Opportunity Commission');
    expect(screen.container.textContent).not.toContain('Federal Trade Commission');
    expect(screen.container.textContent).not.toContain('Alabama State Bar');
    state.law = false; await screen.rerender(h(RightsReferenceLibrary));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each(['en', 'es'] as const)('shows Pay and proof Where to file behind features.rights.where_to_file in %s', async (language) => {
    setPlatform(platform); state.language = language; state.law = false; state.glossary = false; state.whereToFile = true;
    screen = await render(h(RightsReferenceLibrary));
    expect(screen.container.textContent).toContain(language === 'es' ? 'Pago y pruebas' : 'Pay and proof');
    await act(async () => {
      await press(named(language === 'es' ? 'Dónde presentar una denuncia' : 'Where to file'));
      await Promise.all([loadWhereToFileStates(), loadWhereToFileFederalCards(language)]);
    });
    const input = screen.container.querySelector('input')!;
    await typeInto(input, 'Alabama');
    await act(async () => {
      await press(named('Alabama (AL)'));
      await loadWhereToFileStateCards('AL', language);
    });
    expect(screen.container.textContent).toContain(language === 'es' ? 'Consulta con la agencia' : 'Check with the agency');
    expect(screen.container.textContent).not.toContain('6-2-38');
    expect(screen.container.textContent).toContain('Alabama State Bar');
    expect(screen.container.textContent).toContain('source-present');
  });

  it('has no Where to file for an organization outside the United States, or before its country is known (#15633)', async () => {
    setPlatform(platform); state.language = 'en'; state.law = false; state.glossary = false; state.whereToFile = true;
    try {
      for (const country of ['CA', null]) {
        state.country = country;
        screen = await render(h<{ initialWhereToFile?: boolean }>(RightsReferenceLibrary, { initialWhereToFile: true }));
        expect(screen.container.textContent).not.toContain('Where to file');
        expect(screen.container.querySelector('input')).toBeNull();
        await screen.unmount();
      }
    } finally { state.country = 'US'; }
  });
});

it('keeps the web and native common questions on exactly the same bilingual data', () => {
  for (const lang of ['en', 'es'] as const) for (const [key, value] of Object.entries(questions[lang])) {
    expect(rightsQuestionsCatalogue[lang][`rightsQuestions.${key}` as keyof typeof rightsQuestionsCatalogue[typeof lang]]).toBe(value);
  }
});
