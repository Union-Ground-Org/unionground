// The website's own words (src/lib/i18n/caseReaders.js) that the phones show.
// Held here, not imported: the phones have a budget for the website's catalogue
// files. caseReaders.screen.test.tsx keeps the two the same.
import type { NativeLanguage } from './nativeUiCopy';

export const caseReadersCopy: Record<NativeLanguage, Record<string, string>> = {
  en: {
    'caseReaders.nobody': "Nobody in your campaign can open this issue yet. Your contract's deadlines still run, so write to {contact} now.",
    'caseReaders.nobodyInPerson': "Nobody in your campaign can open this issue yet. Your contract's deadlines still run. Talk to somebody in your union in person now.",
    'caseReaders.contact.steward': 'a committee member in Messages',
    'caseReaders.contact.administrator': "your campaign's Admin",
    'caseReaders.contact.organizationAdministrator': "your union's Admin",
    'caseReaders.write.steward': 'Write to a committee member',
    'caseReaders.write.administrator': "Write to your campaign's Admin",
    'caseReaders.write.organizationAdministrator': "Write to your union's Admin",
    'caseReaders.unknown': "We couldn't check who can open this issue. Your contract's deadlines still run.",
    'caseReaders.open': "Not yet assigned. Your campaign's issue work team can open it.",
    'caseReaders.chapter.none': "Nobody is set up to open issues in {chapter}. Name a campaign lead, or let committee members read issues.",
    'caseReaders.chapter.noneReadingOn': "Nobody is set up to open issues in {chapter}. Name a campaign lead.",
    'caseReaders.chapter.two_step': "Your campaign lead in {chapter} still has to turn on two-step sign-in. Until then nobody can open workers' issues.",
    'caseReaders.chapter.part': 'Some workers of {chapter} have nobody who can open their issues. Name a campaign lead for the whole campaign, or for the units without one.',
    'caseReaders.home.unknown': "We couldn't check who can open workers' issues. Pull down to check again.",
    'caseReaders.home.moreOne': 'And 1 more campaign.',
    'caseReaders.home.more': 'And {count} more campaigns.',
    'caseReaders.website': 'Change it on the website, under campaign access.',
  },
  es: {
    'caseReaders.nobody': 'Nadie en tu campaña puede abrir este asunto todavía. Los plazos de tu contrato siguen corriendo, así que escribe ahora a {contact}.',
    'caseReaders.nobodyInPerson': 'Nadie en tu campaña puede abrir este asunto todavía. Los plazos de tu contrato siguen corriendo. Habla ahora en persona con alguien de tu sindicato.',
    'caseReaders.contact.steward': 'un miembro del comité en Mensajes',
    'caseReaders.contact.administrator': 'quien administra tu campaña',
    'caseReaders.contact.organizationAdministrator': 'quien administra tu sindicato',
    'caseReaders.write.steward': 'Escribe a un miembro del comité',
    'caseReaders.write.administrator': 'Escribe a quien administra tu campaña',
    'caseReaders.write.organizationAdministrator': 'Escribe a quien administra tu sindicato',
    'caseReaders.unknown': 'No pudimos comprobar quién puede abrir este asunto. Los plazos de tu contrato siguen corriendo.',
    'caseReaders.open': 'Aún sin asignar. El equipo de asuntos de tu campaña puede abrirlo.',
    'caseReaders.chapter.none': 'Nadie tiene acceso para abrir asuntos en {chapter}. Nombra a un/a líder de campaña o permite que los miembros del comité lean los asuntos.',
    'caseReaders.chapter.noneReadingOn': 'Nadie tiene acceso para abrir asuntos en {chapter}. Nombra a un/a líder de campaña.',
    'caseReaders.chapter.two_step': 'Quien es líder de campaña en {chapter} todavía tiene que activar el inicio de sesión en dos pasos. Hasta entonces nadie puede abrir los asuntos de los trabajadores.',
    'caseReaders.chapter.part': 'En {chapter} hay trabajadores cuyos asuntos nadie puede abrir. Nombra a un/a líder de campaña para toda la campaña o para las unidades que no tienen.',
    'caseReaders.home.unknown': 'No pudimos comprobar quién puede abrir los asuntos de los trabajadores. Desliza hacia abajo para comprobarlo de nuevo.',
    'caseReaders.home.moreOne': 'Y 1 campaña más.',
    'caseReaders.home.more': 'Y {count} campañas más.',
    'caseReaders.website': 'Cámbialo en el sitio web, en Acceso de la campaña.',
  },
};

export function caseReadersText(language: NativeLanguage) {
  return (key: string, values: Record<string, string | number> = {}) =>
    (caseReadersCopy[language][key] ?? key).replace(/\{(\w+)\}/gu, (whole, name: string) => String(values[name] ?? whole));
}
