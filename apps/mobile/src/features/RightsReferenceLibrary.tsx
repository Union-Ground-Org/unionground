import { Fragment, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import questions from '../../../../src/features/rightsQuestions/questions.json';
import { BottomSheet } from '../components/BottomSheet';
import { SourceLine } from '../components/SourceLine';
import { Text } from '../components/Text';
import { Body, Button, Card, Heading, Notice, SearchField } from '../components/ui';
import { WorkRowContent, WorkRowKindMark, WorkRowList, workRowEdge, workRowStyles } from '../components/WorkRow';
import { articleBlocks } from '../lib/articleBlocks';
import { STACKED_HEAD_TEXT_SCALE, useTextScale } from '../lib/textScale';
import {
  demoteReferenceMailboxLinks,
  FILING_FEDERAL_NOTICE,
  loadRightsReference,
  loadWhereToFileFederalCards,
  loadWhereToFileStateCards,
  loadWhereToFileStates,
  referenceMatches,
  WHERE_TO_FILE_PUBLIC_WORKERS,
  whereToFileShown,
  type ReferenceRow,
  type ReferenceSection,
  type WhereToFileCardData,
  type WhereToFileCategory,
  type WhereToFileStateSummary,
} from '../lib/rightsReference';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const SECTIONS = {
  agencies: ['Agencies', 'Agencias'], situations: ['Situations', 'Situaciones'],
  concepts: ['Rights to know', 'Derechos que debes conocer'], filing: ['Filing rules by jurisdiction', 'Reglas de presentación por jurisdicción'],
  documents: ['Agency pages and guides', 'Páginas de agencias y guías'], laws: ['Federal laws', 'Leyes federales'], regulations: ['Federal regulations', 'Reglamentos federales'],
  excluded: ['Not included', 'No incluidas'],
} as const;
const QUESTION_KEYS = ['meetingNotes', 'contractQuestion', 'visa', 'cardProtection', 'supervisorAsks', 'whoSees', 'partTime'] as const;
const QUESTION_SOURCES = {
  visa: ['sourceStudyInTheStates', 'https://studyinthestates.dhs.gov/'],
  cardProtection: ['sourceNlrbInterfering', 'https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/interfering-with-employee-rights-section-7-8a1'],
  supervisorAsks: ['sourceNlrbInterfering', 'https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/interfering-with-employee-rights-section-7-8a1'],
  whoSees: ['sourceNlrbForm', 'https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/employees/your-right-to-form-a-union'],
} as const;

// The same explicit-true switches as RightsView. Common questions has no
// separate switch on the website; it follows access to the rights screen.
export function RightsReferenceLibrary({
  initialWhereToFile = false,
  initialCategory = null,
  onWhereToFileClose,
}: {
  initialWhereToFile?: boolean;
  initialCategory?: WhereToFileCategory | null;
  onWhereToFileClose?: () => void;
} = {}) {
  const { language, regionalFormats } = useNativeUi();
  const law = useMemberOrganizationSwitchRead('features.rights.law_library', false) === true;
  const whereToFile = whereToFileShown(useMemberOrganizationSwitchRead('features.rights.where_to_file', false), regionalFormats);
  // Key the loaded reader to its effective permissions as well as language. The
  // arrival is read once, on mount, and is not part of the key: ending it when
  // the sheet closes must not remount the button that takes focus back.
  return (
    <ReferenceLibrary
      key={`${language}:${law}:${whereToFile}:${initialCategory ?? ''}`}
      language={language}
      law={law}
      whereToFile={whereToFile}
      initialWhereToFile={initialWhereToFile}
      initialCategory={initialCategory}
      onWhereToFileClose={onWhereToFileClose}
    />
  );
}

function ReferenceLibrary({
  language,
  law,
  whereToFile,
  initialWhereToFile,
  initialCategory,
  onWhereToFileClose,
}: {
  language: 'en' | 'es';
  law: boolean;
  whereToFile: boolean;
  initialWhereToFile: boolean;
  initialCategory: WhereToFileCategory | null;
  onWhereToFileClose?: () => void;
}) {
  const theme = useTheme();
  const es = language === 'es';
  const textScale = useTextScale();
  const copy = questions[language];
  const [panel, setPanel] = useState<'laws' | 'questions' | 'where-to-file' | null>(
    whereToFile && initialWhereToFile ? 'where-to-file' : null,
  );
  const [section, setSection] = useState<ReferenceSection | null>(null);
  const [rows, setRows] = useState<ReferenceRow[] | null>(null);
  const [selected, setSelected] = useState<ReferenceRow | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const [linkFailed, setLinkFailed] = useState<string | false>(false);
  // The last press of a link. A refusal that comes later than the next press, or after the page changed, is dropped.
  const linkPress = useRef(0);
  const [retry, setRetry] = useState(0);
  const [question, setQuestion] = useState<typeof QUESTION_KEYS[number] | null>(null);
  const [whereStates, setWhereStates] = useState<WhereToFileStateSummary[] | null>(null);
  const [whereFederal, setWhereFederal] = useState<WhereToFileCardData[] | null>(null);
  const [whereState, setWhereState] = useState<WhereToFileStateSummary | null>(null);
  const [whereCards, setWhereCards] = useState<WhereToFileCardData[] | null>(null);
  const [whereQuery, setWhereQuery] = useState('');
  const [whereFailed, setWhereFailed] = useState(false);
  const [whereRetry, setWhereRetry] = useState(0);
  const openers = {
    questions: useRef<View>(null),
    laws: useRef<View>(null),
    'where-to-file': useRef<View>(null),
  };
  const lastPanel = useRef<NonNullable<typeof panel>>('questions');
  useEffect(() => {
    setRows(null); setFailed(false);
    if (!section) return undefined;
    let active = true;
    void loadRightsReference(section, language).then((value) => { if (active) setRows(value); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [section, language, retry]);
  useEffect(() => {
    if (panel !== 'where-to-file') return undefined;
    let active = true;
    setWhereFailed(false);
    void Promise.all([loadWhereToFileStates(), loadWhereToFileFederalCards(language)]).then(
      ([states, federal]) => { if (active) { setWhereStates(states); setWhereFederal(federal); } },
      () => { if (active) setWhereFailed(true); },
    );
    return () => { active = false; };
  }, [panel, language, whereRetry]);
  useEffect(() => {
    if (panel !== 'where-to-file' || !whereState) { setWhereCards(null); return undefined; }
    let active = true;
    setWhereFailed(false);
    void loadWhereToFileStateCards(whereState.subdivision, language, initialCategory).then(
      (cards) => { if (active) setWhereCards(cards); },
      () => { if (active) setWhereFailed(true); },
    );
    return () => { active = false; };
  }, [panel, whereState, language, initialCategory, whereRetry]);
  useEffect(() => { linkPress.current += 1; setLinkFailed(false); }, [panel, section, selected, question, whereState]);
  function open(next: typeof panel) {
    if (next) lastPanel.current = next;
    if (!next && panel === 'where-to-file') onWhereToFileClose?.();
    setPanel(next); setSection(null); setRows(null); setSelected(null); setQuery(''); setPage(0); setQuestion(null); setFailed(false); setLinkFailed(false);
    if (next !== 'where-to-file') { setWhereState(null); setWhereCards(null); setWhereQuery(''); setWhereFailed(false); }
  }
  const title = panel === 'questions' ? copy.title
      : panel === 'where-to-file' ? (es ? 'Dónde presentar una denuncia' : 'Where to file')
        : es ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library';
  const filtered = (rows ?? []).filter((row) => referenceMatches(row, query));
  const visible = filtered.slice(page * 20, (page + 1) * 20);
  const selectedText = selected?.text.map(demoteReferenceMailboxLinks) ?? [];
  const filteredStates = (whereStates ?? []).filter((item) => {
    const needle = whereQuery.trim().toLocaleLowerCase();
    return !needle || item.name.toLocaleLowerCase().includes(needle) || item.subdivision.toLocaleLowerCase().includes(needle);
  });
  function row(id: string, name: string, index: number, onPress: () => void) {
    return <Pressable key={id} accessibilityRole="button" accessibilityLabel={name} onPress={onPress}
      style={({ pressed }) => [workRowStyles.row, workRowEdge(index === 0, theme.border), pressed ? { backgroundColor: theme.muted } : null]}>
      <WorkRowKindMark mark={name.slice(0, 1)} /><View style={workRowStyles.rowBody}><WorkRowContent title={name} end={<Text>›</Text>} /></View>
    </Pressable>;
  }
  const questionSource = question && question in QUESTION_SOURCES ? QUESTION_SOURCES[question as keyof typeof QUESTION_SOURCES] : null;
  function openLink(url: string, place = url) {
    setLinkFailed(false);
    const press = linkPress.current += 1;
    void Linking.openURL(url).catch(() => { if (press === linkPress.current) setLinkFailed(place); });
  }
  // A link of the opened item; when it cannot be opened, that is said beside it. One address can have many buttons, so the
  // document and place of the pressed one are kept, not its address.
  function renderLink(link: { title: string; url: string; note?: string }, place: string) {
    return <Fragment key={place}>
      {link.note ? <Body>{link.note}</Body> : null}
      <Button label={link.title} accessibilityLabel={link.note ? `${link.title}. ${link.note}` : undefined} variant="secondary" onPress={() => openLink(link.url, place)} />
      {linkFailed === place ? <Notice>{es ? 'No se pudo abrir el enlace.' : 'The link could not be opened.'}</Notice> : null}
    </Fragment>;
  }
  // Somebody at a federal agency or the Postal Service can open the state they work in and take its number for their own.
  // This stands before the first state and before what a search finds (#15633).
  function renderFederalNotice() {
    const words = FILING_FEDERAL_NOTICE[language];
    const link = /\[([^\]]+)\]\((https:[^)]+)\)/u.exec(words.postal);
    return <Card accent={theme.statusDue}>
      {[`**${words.title}** ${words.rule}`, words.postal, words.other, words.labor].map((text) => {
        const paragraph = text.replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1');
        // At AX5 these words exceed the 16e's 309pt line. Offer TextKit syllable
        // breaks without shrinking the type or passing soft hyphens to VoiceOver.
        const display = es && Platform.OS === 'ios' && textScale >= STACKED_HEAD_TEXT_SCALE
          ? paragraph.replace('Represalias', 'Repre\u00adsalias').replace('procedimiento', 'procedi\u00admiento')
          : paragraph;
        const body = <Body key={text}>
          {display.split('**').map((part, i) => i % 2 ? <Text key={i} style={typeface.controlStrong}>{part}</Text> : part)}
        </Body>;
        return display === paragraph ? body : (
          <View key={text} accessible accessibilityRole="text" accessibilityLabel={paragraph.replaceAll('**', '')}>{body}</View>
        );
      })}
      {link ? renderLink({ title: link[1]!.replace(/^./u, (first) => first.toLocaleUpperCase()), url: link[2]! }, 'filing:federal') : null}
    </Card>;
  }
  function renderWhereCard(card: WhereToFileCardData) {
    return (
      <Card key={card.id}>
        <Body muted>{card.categoryLabel}{card.unreviewed ? ` · ${es ? 'Pendiente de revisión legal.' : 'Pending counsel review.'}` : ''}</Body>
        <Heading level={3}>{card.agencyName}</Heading>
        {card.lines.map((line, idx) => <Body key={`${card.id}:${idx}`}>{line}</Body>)}
        {card.links.map((link, idx) => (
          <Button key={`${card.id}:link:${idx}`} label={link.title} variant="secondary" onPress={() => openLink(link.url)} />
        ))}
        {card.provenance ? <SourceLine provenance={card.provenance} inputs={card.inputs} language={language} /> : null}
        {card.courtProvenance ? <SourceLine provenance={card.courtProvenance} inputs={card.inputs} language={language} /> : null}
      </Card>
    );
  }
  return <View style={{ gap: spacing.md }}>
    {whereToFile ? (
      <View style={{ gap: spacing.sm }}>
        <Heading level={2}>{es ? 'Pago y pruebas' : 'Pay and proof'}</Heading>
        <Button focusRef={openers['where-to-file']} label={es ? 'Dónde presentar una denuncia' : 'Where to file'} variant="secondary" onPress={() => open('where-to-file')} />
      </View>
    ) : null}
    <Heading level={2}>{copy.title}</Heading>
    <View style={{ gap: spacing.sm }}>
      <Button focusRef={openers.questions} label={copy.title} variant="secondary" onPress={() => open('questions')} />
      {law ? <Button focusRef={openers.laws} label={es ? 'Biblioteca de leyes y agencias' : 'Laws and agencies library'} variant="secondary" onPress={() => open('laws')} /> : null}
    </View>
    <BottomSheet open={panel !== null} title={title} onClose={() => open(null)} returnFocusRef={openers[lastPanel.current]} testID="rights-reference-sheet">
      {panel === 'where-to-file' ? <>
        <Body muted>{es ? 'Información general, no asesoría legal. Los plazos dependen de los hechos y pueden ser cortos. Habla con el comité antes de que venza un plazo. Contenido pendiente de revisión legal.'
          : 'General information, not legal advice. Filing windows depend on the facts and can be short. Talk to the committee before a deadline passes. Content marked for counsel review.'}</Body>
        <Body muted>{WHERE_TO_FILE_PUBLIC_WORKERS[language]}</Body>
        {linkFailed ? <Notice>{es ? 'No se pudo abrir el enlace.' : 'The link could not be opened.'}</Notice> : null}
        {whereFailed ? <>
          <Notice>{es ? 'No se pudo cargar el directorio de dónde presentar.' : 'The where-to-file directory could not be loaded.'}</Notice>
          <Button label={es ? 'Intentar de nuevo' : 'Try again'} onPress={() => setWhereRetry((value) => value + 1)} />
        </> : whereState ? <>
          <Button label={es ? 'Cambiar de estado o distrito' : 'Change state or district'} variant="secondary" onPress={() => { setWhereState(null); setWhereCards(null); }} />
          <Heading level={2}>{`${whereState.name} (${whereState.subdivision})`}</Heading>
          {whereCards === null ? <Body>{es ? 'Cargando…' : 'Loading…'}</Body> : whereCards.map(renderWhereCard)}
        </> : <>
          <SearchField value={whereQuery} onChangeText={setWhereQuery} placeholder={es ? 'Buscar estado o distrito' : 'Search state or district'} accessibilityLabel={es ? 'Buscar estado o distrito' : 'Search state or district'} />
          {whereStates === null ? <Body>{es ? 'Cargando…' : 'Loading…'}</Body>
            : filteredStates.length ? <WorkRowList>{filteredStates.map((item, index) => row(item.subdivision, `${item.name} (${item.subdivision})`, index, () => setWhereState(item)))}</WorkRowList>
              : <Body>{es ? 'No hay resultados.' : 'No results.'}</Body>}
          {whereFederal?.length ? <>
            <Heading level={2}>{es ? 'Agencias federales (todo el país)' : 'Federal agencies (nationwide)'}</Heading>
            {whereFederal.map(renderWhereCard)}
          </> : null}
        </>}
      </> : panel === 'questions' ? <>
        {question ? <>
          <Button label={copy.title} variant="secondary" onPress={() => { setQuestion(null); setLinkFailed(false); }} />
          <Heading level={2}>{copy[`${question}.q`]}</Heading><Body>{copy[`${question}.a`]}</Body>
          {questionSource ? <Button label={copy[questionSource[0]]} variant="secondary" onPress={() => openLink(questionSource[1])} /> : null}
          {linkFailed ? <Notice>{es ? 'No se pudo abrir la fuente.' : 'The source could not be opened.'}</Notice> : null}
          <Body muted>{copy.referral}</Body>
        </> : <><Body muted>{copy.sub}</Body><WorkRowList>{QUESTION_KEYS.slice(0, 3).map((key, index) => row(key, copy[`${key}.q`], index, () => setQuestion(key)))}</WorkRowList>
          <Heading level={2}>{copy.organizing}</Heading><WorkRowList>{QUESTION_KEYS.slice(3).map((key, index) => row(key, copy[`${key}.q`], index, () => setQuestion(key)))}</WorkRowList></>}
      </> : selected ? <>
        <Button label={es ? 'Todos los resultados' : 'All results'} variant="secondary" onPress={() => { setSelected(null); setLinkFailed(false); }} />
        <Heading level={2}>{selected.title}</Heading>
        {selectedText.map((text, part) => <Fragment key={part}>
          {articleBlocks(text.replace(/\[([^\]]+)\]\(([^)]+)\)/gu, '$1')).map((block, i) => block.kind === 'heading'
            ? <Heading key={i} level={3}>{block.text}</Heading>
            : <Body key={i}>{block.kind === 'item' ? `${block.marker} ${block.text}` : block.text}</Body>)}
          {/* Each text's links follow it, so the library's own note keeps its links before a long agency page (#15633). */}
          {[...text.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/gu)].map((match, i) => renderLink({ title: match[1]!, url: match[2]! }, `${section}:${selected.id}:${part}:${i}`))}
        </Fragment>)}
        {selected.links?.map((link, i) => renderLink(link, `${section}:${selected.id}:item:${i}`))}
        {selected.provenance ? <SourceLine provenance={selected.provenance} inputs={selected.inputs} language={language} /> : null}
        {selected.sources?.map((provenance, i) => <SourceLine key={i} provenance={provenance} language={language} />)}
      </> : <>
        {panel === 'laws' && !section ? <WorkRowList>{(Object.keys(SECTIONS) as ReferenceSection[]).map((key, index) => row(key, SECTIONS[key][es ? 1 : 0], index, () => { setSection(key); setQuery(''); setPage(0); }))}</WorkRowList> : null}
        {section ? <>
          {panel === 'laws' ? <Button label={title} variant="secondary" onPress={() => { setSection(null); setRows(null); }} /> : null}
          <Heading level={2}>{SECTIONS[section][es ? 1 : 0]}</Heading>
          {section === 'filing' ? renderFederalNotice() : null}
          <SearchField value={query} onChangeText={(value) => { setQuery(value); setPage(0); }} placeholder={es ? 'Buscar' : 'Search'} accessibilityLabel={es ? 'Buscar referencias' : 'Search references'} />
          {failed ? <><Notice>{es ? 'No se pudo cargar la biblioteca.' : 'The library could not be loaded.'}</Notice><Button label={es ? 'Intentar de nuevo' : 'Try again'} onPress={() => setRetry((value) => value + 1)} /></>
            : rows === null ? <Body>{es ? 'Cargando…' : 'Loading…'}</Body>
              : visible.length ? <WorkRowList>{visible.map((item, index) => row(item.id, item.title, index, () => setSelected(item)))}</WorkRowList>
                : <Body>{es ? 'No hay resultados.' : 'No results.'}</Body>}
          {page > 0 ? <Button label={es ? 'Anterior' : 'Previous'} variant="secondary" onPress={() => setPage((value) => value - 1)} /> : null}
          {(page + 1) * 20 < filtered.length ? <Button label={es ? 'Siguiente' : 'Next'} variant="secondary" onPress={() => setPage((value) => value + 1)} /> : null}
        </> : null}
      </>}
    </BottomSheet>
  </View>;
}
