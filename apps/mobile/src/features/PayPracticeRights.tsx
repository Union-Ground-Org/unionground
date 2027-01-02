import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BottomSheet } from '../components/BottomSheet';
import { SourceLine } from '../components/SourceLine';
import { Text } from '../components/Text';
import { Body, Button, Heading, Notice, SearchField } from '../components/ui';
import { WorkRowContent, WorkRowKindMark, WorkRowList, workRowEdge, workRowStyles } from '../components/WorkRow';
import {
  PAY_PRACTICE_CARDS_SWITCH,
  loadPayPracticeDeck,
  localizePayPracticeCards,
  payPracticeCardMatches,
  type PayPracticeCardView,
  type PayPracticeDeck,
} from '../lib/payPracticeRights';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';

// REQ-UNIONGROUND-PAY-PRACTICE-RIGHTS-CARDS-20261214 (#14373): "Pay and proof"
// section on the native Rights screen, behind features.rights.pay_practice_cards
// (held with no release date until the set is released). Hidden until
// released; US organizations only (gated by bundledRightsAvailable in RightsScreen).

const COPY = {
  en: {
    title: 'Pay and proof',
    subtitle: 'Eight plain-language guides on common pay practices, talking about pay, what to record now, and federal filing windows.',
    open: 'Open Pay and proof',
    allCards: 'All Pay and proof guides',
    searchPlaceholder: 'Search Pay and proof',
    loading: 'Loading Pay and proof guides…',
    loadFailed: 'Pay and proof guides could not be loaded. Try again later or talk to the committee.',
    retry: 'Try again',
    noResults: 'No matching guides.',
    whatItIs: 'What it is',
    signs: 'How to spot it',
    recordNow: 'What to record now',
    filingWindow: 'Filing window and source',
    federalLabel: 'Federal window',
    stateLabel: 'State and contract rules',
    sources: 'Sources',
    nextStep: 'Next step in Union Ground',
    tellSteward: 'Tell a committee member',
    startCase: 'Start an issue',
    noStewardNote: 'No committee member is currently able to receive messages for your campaign. You can still start an issue or ask your campaign Admin who can help.',
    notLegalAdvice: 'General information, not legal advice — talk to the committee or a qualified attorney about how the law applies to your situation.',
  },
  es: {
    title: 'Pago y pruebas',
    subtitle: 'Ocho guías claras sobre prácticas comunes de pago, hablar sobre el pago, qué anotar ahora y plazos federales.',
    open: 'Abrir Pago y pruebas',
    allCards: 'Todas las guías de Pago y pruebas',
    searchPlaceholder: 'Buscar en Pago y pruebas',
    loading: 'Cargando las guías de Pago y pruebas…',
    loadFailed: 'No se pudieron cargar las guías de Pago y pruebas. Inténtalo más tarde o habla con el comité.',
    retry: 'Intentar de nuevo',
    noResults: 'No hay guías que coincidan.',
    whatItIs: 'Qué es',
    signs: 'Cómo identificarlo',
    recordNow: 'Qué anotar y guardar ahora',
    filingWindow: 'Plazo para presentar un reclamo y fuentes',
    federalLabel: 'Plazo federal',
    stateLabel: 'Leyes estatales y contrato',
    sources: 'Fuentes',
    nextStep: 'Siguiente paso en Union Ground',
    tellSteward: 'Avisa al comité',
    startCase: 'Inicia un asunto',
    noStewardNote: 'En este momento ningún miembro del comité puede recibir mensajes en tu campaña. Aun así puedes iniciar un asunto o preguntar a quien sea Administrador/a de tu campaña quién puede ayudarte.',
    notLegalAdvice: 'Información general, no asesoría legal — habla con el comité o con un abogado calificado sobre cómo se aplica la ley a tu situación.',
  },
} as const;

export function PayPracticeRights({
  noSteward = false,
  loadDeck = loadPayPracticeDeck,
}: {
  noSteward?: boolean;
  loadDeck?: () => Promise<PayPracticeDeck>;
}) {
  const { language } = useNativeUi();
  const enabled = useMemberOrganizationSwitchRead(PAY_PRACTICE_CARDS_SWITCH, false) === true;
  if (!enabled) return null;
  return <PayPracticeRightsSheet key={language} language={language} noSteward={noSteward} loadDeck={loadDeck} />;
}

function PayPracticeRightsSheet({
  language,
  noSteward,
  loadDeck,
}: {
  language: 'en' | 'es';
  noSteward: boolean;
  loadDeck: () => Promise<PayPracticeDeck>;
}) {
  const theme = useTheme();
  const router = useRouter();
  const copy = COPY[language];
  const [open, setOpen] = useState(false);
  const [deck, setDeck] = useState<PayPracticeDeck | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const opener = useRef<View>(null);

  useEffect(() => {
    if (!open || deck) return undefined;
    let active = true;
    setFailed(false);
    void loadDeck().then(
      (value) => { if (active) setDeck(value); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [open, deck, attempt, loadDeck]);

  const cards = useMemo(() => (deck ? localizePayPracticeCards(deck, language) : []), [deck, language]);
  const filtered = useMemo(() => cards.filter((card) => payPracticeCardMatches(card, query)), [cards, query]);
  const selected: PayPracticeCardView | null = useMemo(
    () => (selectedId ? cards.find((card) => card.id === selectedId) ?? null : null),
    [cards, selectedId],
  );

  function closeSheet() {
    setOpen(false);
    setSelectedId(null);
    setQuery('');
  }

  function navigateTo(route: '/messages' | '/feature/cases') {
    closeSheet();
    router.push(route as never);
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <Heading level={2}>{copy.title}</Heading>
      <Body muted>{copy.subtitle}</Body>
      <Button
        focusRef={opener}
        label={copy.open}
        variant="secondary"
        onPress={() => setOpen(true)}
        testID="pay-practice-open"
      />
      <BottomSheet
        open={open}
        title={copy.title}
        onClose={closeSheet}
        returnFocusRef={opener}
        testID="pay-practice-sheet"
      >
        {selected ? (
          <View style={{ gap: spacing.sm }}>
            <Button label={copy.allCards} variant="secondary" onPress={() => setSelectedId(null)} />
            <Heading level={2}>{selected.title}</Heading>

            <Heading level={3}>{copy.whatItIs}</Heading>
            <Body>{selected.whatItIs}</Body>

            <Heading level={3}>{copy.signs}</Heading>
            {selected.signs.map((sign, index) => (
              <Body key={sign}>{`${index + 1}. ${sign}`}</Body>
            ))}

            <Heading level={3}>{copy.recordNow}</Heading>
            {selected.recordNow.map((item) => (
              <Body key={item}>{`• ${item}`}</Body>
            ))}

            <Heading level={3}>{copy.filingWindow}</Heading>
            <Body>{`${copy.federalLabel}: ${selected.federalWindow}`}</Body>
            <Body>{`${copy.stateLabel}: ${selected.stateWindow}`}</Body>
            {selected.sources.length > 0 ? (
              <>
                <Heading level={3}>{copy.sources}</Heading>
                {selected.sources.map((provenance, index) => (
                  <SourceLine key={index} provenance={provenance} language={language} />
                ))}
              </>
            ) : (
              <SourceLine provenance={null} language={language} />
            )}

            <Heading level={3}>{copy.nextStep}</Heading>
            <Body>{noSteward ? copy.noStewardNote : selected.tellSteward}</Body>
            {!noSteward ? (
              <Button label={copy.tellSteward} onPress={() => navigateTo('/messages')} />
            ) : null}
            <Body>{selected.startCase}</Body>
            <Button label={copy.startCase} variant="secondary" onPress={() => navigateTo('/feature/cases')} />

            <Body muted>{copy.notLegalAdvice}</Body>
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Body muted>{deck ? deck.disclaimer[language] : copy.notLegalAdvice}</Body>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={copy.searchPlaceholder}
              accessibilityLabel={copy.searchPlaceholder}
            />
            {failed ? (
              <>
                <Notice>{copy.loadFailed}</Notice>
                <Button label={copy.retry} onPress={() => setAttempt((value) => value + 1)} />
              </>
            ) : !deck ? (
              <Body>{copy.loading}</Body>
            ) : filtered.length ? (
              <WorkRowList>
                {filtered.map((card, index) => (
                  <Pressable
                    key={card.id}
                    accessibilityRole="button"
                    accessibilityLabel={card.title}
                    onPress={() => setSelectedId(card.id)}
                    style={({ pressed }) => [
                      workRowStyles.row,
                      workRowEdge(index === 0, theme.border),
                      pressed ? { backgroundColor: theme.muted } : null,
                    ]}
                  >
                    <WorkRowKindMark mark="P" />
                    <View style={workRowStyles.rowBody}>
                      <WorkRowContent title={card.title} end={<Text>›</Text>} />
                    </View>
                  </Pressable>
                ))}
              </WorkRowList>
            ) : (
              <Body>{copy.noResults}</Body>
            )}
          </View>
        )}
      </BottomSheet>
    </View>
  );
}
