import {
  legalAcceptanceRequirement as sharedRequirement,
} from '../../../../src/lib/legalAcceptance.js';
import { currentLegalVersions, legalInstrument, LEGAL_INSTRUMENTS, LEGAL_CHANGELOG_PATH } from '../../../../src/lib/legalInstruments.js';
import { ageRuleFor } from '../../../../src/lib/residenceRegions.js';
import { LEGAL_SITE_ORIGIN } from './legalDocuments';

// At the first sign-in after a
// material change the person is asked once to accept the current version, and
// the acceptance is recorded with its version, the time, the person and the
// organization. The native app reads and writes through the SAME module as
// the website (src/lib/legalAcceptance.js) and the same version source
// (src/lib/legalInstruments.js), so one server contract covers both and a
// version can never differ between platforms.

const TERMS_INSTRUMENT = 'terms-of-use';

export type LegalAcceptanceLanguage = 'en' | 'es';

export type LegalAcceptanceState = {
  versions: Record<string, string>;
  acceptedAt: string | null;
} | null;

export type LegalAcceptanceRequirement = {
  reacceptanceRequired: boolean;
  instruments: string[];
};

export const LEGAL_ACCEPTANCE_TITLE = 'Accept the current Union Ground terms';
export const LEGAL_ACCEPTANCE_CONSENT = 'I have read the current version and I agree to it.';
export const LEGAL_ACCEPTANCE_ACTION = 'Accept and continue';
// Accounts
// are adults-only, and every acceptance carries this attestation.
export const LEGAL_ACCEPTANCE_STATE = 'State where you live';
export const LEGAL_ACCEPTANCE_STATE_CHOOSE = 'Choose your state';
// Why the state
// is asked, without listing other states as if they were the rule.
export const LEGAL_ACCEPTANCE_AGE_HELP = 'We ask where you live because state law sets the minimum age. Adults 18 and over can join from any state.';
export const LEGAL_ACCEPTANCE_ADULT = "I'm 18 or older.";
export const LEGAL_ACCEPTANCE_BAND = "I'm 13 or older, and if I'm under 18, my organization authorized this account.";
export const LEGAL_ACCEPTANCE_REQUIRED = 'Choose the state where you live and check both boxes before continuing.';
//  (M1-2): choosing a state clears a checked age box; say so beside it.
export const LEGAL_ACCEPTANCE_AGE_RECHECK = 'Check the age statement again for the state you chose.';
//  (M1-2): what a press on the unavailable Accept and continue names,
// the first unmet part in screen order.
export const LEGAL_ACCEPTANCE_MISSING = Object.freeze({
  consent: 'Check the box saying you have read and agree to the current version.',
  state: 'Choose the state where you live.',
  age: 'Check the age statement for your state.',
});
export const LEGAL_ACCEPTANCE_FAILED = 'We could not confirm your acceptance. Check your connection and try again.';

// REQ-UG-MOBILE-STORE-AGE-SIGNAL-20261016: in an app-store age-law
// state the card asks the store for its age signal before the self-attested
// box counts (src/lib/storeAgeSignal.ts). A store-reported minor is stopped
// here with this copy; every other outcome leaves the self-attestation in
// charge.
export const LEGAL_ACCEPTANCE_STORE_CHECKING = 'Checking the age range your app store account shares…';
export const LEGAL_ACCEPTANCE_STORE_BLOCKED = 'Your app store account reports an age under 18. In the state you chose, Union Ground accounts are for adults 18 and over, so this account cannot be created. If the age on your Apple Account or Google Account is wrong, correct it there, then open Union Ground again.';

const LEGAL_ACCEPTANCE_COPY = Object.freeze({
  en: Object.freeze({
    title: LEGAL_ACCEPTANCE_TITLE,
    consent: LEGAL_ACCEPTANCE_CONSENT,
    action: LEGAL_ACCEPTANCE_ACTION,
    recording: 'Recording…',
    state: LEGAL_ACCEPTANCE_STATE,
    stateChoose: LEGAL_ACCEPTANCE_STATE_CHOOSE,
    ageHelp: LEGAL_ACCEPTANCE_AGE_HELP,
    adult: LEGAL_ACCEPTANCE_ADULT,
    band: LEGAL_ACCEPTANCE_BAND,
    required: LEGAL_ACCEPTANCE_REQUIRED,
    ageRecheck: LEGAL_ACCEPTANCE_AGE_RECHECK,
    missing: LEGAL_ACCEPTANCE_MISSING,
    failed: LEGAL_ACCEPTANCE_FAILED,
    documentFailed: 'The document could not be opened. Try again before accepting.',
    storeChecking: LEGAL_ACCEPTANCE_STORE_CHECKING,
    storeBlocked: LEGAL_ACCEPTANCE_STORE_BLOCKED,
  }),
  es: Object.freeze({
    title: 'Acepta los términos vigentes de Union Ground',
    consent: 'He leído la versión vigente y la acepto.',
    action: 'Aceptar y continuar',
    recording: 'Registrando…',
    state: 'Estado donde vives',
    stateChoose: 'Elige tu estado',
    ageHelp: 'Te preguntamos dónde vives porque la ley estatal fija la edad mínima. Las personas adultas de 18 años o más pueden unirse desde cualquier estado.',
    adult: 'Tengo 18 años o más.',
    band: 'Tengo 13 años o más y, si soy menor de 18, mi organización autorizó esta cuenta.',
    required: 'Elige el estado donde vives y marca las dos casillas antes de continuar.',
    ageRecheck: 'Vuelve a marcar la declaración de edad para el estado que elegiste.',
    missing: Object.freeze({
      consent: 'Marca la casilla que indica que has leído y aceptas la versión vigente.',
      state: 'Elige el estado donde vives.',
      age: 'Marca la declaración de edad para tu estado.',
    }),
    failed: 'No pudimos confirmar tu aceptación. Revisa tu conexión e inténtalo de nuevo.',
    documentFailed: 'No se pudo abrir el documento. Inténtalo de nuevo antes de aceptar.',
    storeChecking: 'Comprobando el rango de edad que comparte tu cuenta de la tienda de apps…',
    storeBlocked: 'Tu cuenta de la tienda de apps indica una edad menor de 18 años. En el estado que elegiste, las cuentas de Union Ground son para personas adultas de 18 años o más, así que no se puede crear esta cuenta. Si la edad en tu Cuenta de Apple o Cuenta de Google es incorrecta, corrígela allí y vuelve a abrir Union Ground.',
  }),
});

const SPANISH_INSTRUMENT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'privacy-policy': 'Privacidad',
  'terms-of-use': 'Términos de uso',
  'accessibility-statement': 'Accesibilidad',
  'ai-disclosure': 'Cómo Union Ground usa la IA',
  'retention-schedule': 'Calendario de retención de datos',
});

export function legalAcceptanceCopy(language: LegalAcceptanceLanguage = 'en') {
  return LEGAL_ACCEPTANCE_COPY[language === 'es' ? 'es' : 'en'];
}

export function legalAcceptanceMissing(
  agreed: boolean,
  stateChosen: boolean,
  ageAttested: boolean,
  language: LegalAcceptanceLanguage = 'en',
): string | undefined {
  const missing = legalAcceptanceCopy(language).missing;
  if (!agreed) return missing.consent;
  if (!stateChosen) return missing.state;
  return ageAttested ? undefined : missing.age;
}

// The versions in force, which the prompt displays and the database stores.
export function legalAcceptanceVersions(): Record<string, string> {
  return currentLegalVersions() as Record<string, string>;
}

export function legalAcceptanceLinks(language: LegalAcceptanceLanguage = 'en'): { label: string; url: string }[] {
  // No Union Ground site publishes the instruments yet, so there is nothing to open.
  if (!LEGAL_SITE_ORIGIN) return [];
  const instruments = LEGAL_INSTRUMENTS as readonly { key: string; englishName: string; version: string; path: string }[];
  const spanish = language === 'es';
  return [
    ...instruments.map((entry) => ({
      label: spanish
        ? `${SPANISH_INSTRUMENT_NAMES[entry.key] ?? entry.englishName} — versión ${entry.version} (se abre en el navegador)`
        : `${entry.englishName} — version ${entry.version} (opens browser)`,
      url: `${LEGAL_SITE_ORIGIN}${entry.path}`,
    })),
    {
      label: spanish ? 'Historial de cambios (se abre en el navegador)' : 'Change history (opens browser)',
      url: `${LEGAL_SITE_ORIGIN}${LEGAL_CHANGELOG_PATH}`,
    },
  ];
}

// BUG-UG-NATIVE-FAILED-DOCUMENT-OPEN-LOCKS-ACCEPT-20261018: when the
// browser refuses to open an instrument, the same instrument at the same
// version reads in the app through the legal reader route. Every instrument's
// site path is its reader route; the change history has no reader page, so it
// answers null. The link list itself keeps its recorded two-field shape.
// The in-app reader for an instrument the person is asked to accept. It opens
// with the full text unfolded (`?full=1`): opening it counts as having read
// the document, so the full text must be on screen, not behind a tap (#12861,
// #13340). Ordinary visits from the legal menu stay folded.
export function legalAcceptanceInAppPath(url: string): string | null {
  const instruments = LEGAL_INSTRUMENTS as readonly { path: string }[];
  const path = instruments.find((entry) => url === `${LEGAL_SITE_ORIGIN}${entry.path}`)?.path;
  return path ? `${path}?full=1` : null;
}

// Whether this reader must accept again, from the same material-change flag
// the website reads. An unknown acceptance state asks for nothing.
export function legalAcceptanceRequirement(
  state: LegalAcceptanceState,
  instruments?: unknown,
): LegalAcceptanceRequirement {
  const requirement = sharedRequirement(state, instruments) as LegalAcceptanceRequirement;
  return {
    reacceptanceRequired: requirement.reacceptanceRequired === true,
    instruments: Array.isArray(requirement.instruments) ? requirement.instruments : [],
  };
}

function instrumentName(key: string, language: LegalAcceptanceLanguage = 'en'): string {
  if (language === 'es' && Object.hasOwn(SPANISH_INSTRUMENT_NAMES, key)) {
    return SPANISH_INSTRUMENT_NAMES[key]!;
  }
  const entry = legalInstrument(key) as { englishName?: string } | null;
  return entry?.englishName ?? key;
}

export function legalAcceptanceBody(instruments: string[], language: LegalAcceptanceLanguage = 'en'): string {
  const names = instruments.map((key) => instrumentName(key, language)).join(', ');
  return language === 'es'
    ? `Se publicó un cambio sustancial en: ${names}. Lee la versión vigente y acéptala para continuar.`
    : `A material change was published to: ${names}. Read the current version and accept it to go on.`;
}

export function legalAcceptanceVersionLine(language: LegalAcceptanceLanguage = 'en'): string {
  const terms = legalInstrument(TERMS_INSTRUMENT) as { version?: string } | null;
  return language === 'es'
    ? `Términos de uso, versión ${terms?.version ?? ''}.`
    : `Terms of use, version ${terms?.version ?? ''}.`;
}

// The attestation sentence for the chosen state, or null before a listed
// state is chosen.
export function legalAcceptanceAgeLabel(residenceState: string, language: LegalAcceptanceLanguage = 'en'): string | null {
  const rule = ageRuleFor(residenceState);
  const copy = legalAcceptanceCopy(language);
  if (rule === 'adult') return copy.adult;
  if (rule === 'band') return copy.band;
  return null;
}
