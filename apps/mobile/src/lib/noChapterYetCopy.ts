import { firstChapterSetupCopy } from './chapterAdministrationCopy';
import type { NativeLanguage } from './nativeUiCopy';

// BUG-UNIONGROUND-PHONE-NO-CHAPTER-SCREENS-BLAME-THE-ROLE-OR-NAME-A-CHAPTER-20261202
// (#11708, background #9594): a person in no chapter was told Member
// questions were closed to their role, and Events and Settings spoke of a
// chapter they did not have. Every such place says the same thing: this part
// of the app belongs to a chapter, the reader is not in one yet, and who adds
// members to one. An administrator whose organization has no chapter at all
// gets the first-chapter setup wording the Invitations screen already uses.

export type NoChapterPlace = 'qa' | 'events' | 'sms' | 'pulse';

export const noChapterYetCopy = {
  en: {
    title: 'You’re not in a campaign yet',
    whoAdds: 'An organization Admin adds workers to a campaign.',
    place: {
      qa: 'Worker questions are asked and answered inside a campaign.',
      events: 'Meetings are published to the workers of a campaign.',
      sms: 'Text message updates are sent by a campaign.',
      pulse: 'Leadership figures are counted for one campaign.',
    },
  },
  es: {
    title: 'Todavía no estás en una campaña',
    whoAdds: 'Quien sea Administrador/a de la organización añade a los trabajadores a una campaña.',
    place: {
      qa: 'Las preguntas de los trabajadores se hacen y se responden dentro de una campaña.',
      events: 'Las reuniones se publican para los trabajadores de una campaña.',
      sms: 'Las actualizaciones por mensaje de texto las envía una campaña.',
      pulse: 'Las cifras de liderazgo se cuentan para una campaña.',
    },
  },
} satisfies Record<NativeLanguage, { title: string; whoAdds: string; place: Record<NoChapterPlace, string> }>;

/** Applies the organization's chapter term; the identity when a screen has none. */
export type ChapterTermText = (text: string) => string;
const sameText: ChapterTermText = (text) => text;

/**
 * The title and body for a place a person in no chapter opened. `chapterText`
 * applies the organization's chapter terms to every sentence, the
 * first-chapter directions included: the website renames its Organization &
 * chapters heading and Add chapter button with the same singular and plural
 * terms (#11793), so the directions must name what the reader sees.
 */
export function noChapterYetMessage(language: NativeLanguage, place: NoChapterPlace, firstChapter: boolean, chapterText: ChapterTermText = sameText): { title: string; body: string } {
  const copy = noChapterYetCopy[language];
  if (firstChapter) {
    const setup = firstChapterSetupCopy[language];
    return { title: chapterText(setup.title), body: `${chapterText(copy.place[place])} ${chapterText(setup.directions)}` };
  }
  return { title: chapterText(copy.title), body: `${chapterText(copy.place[place])} ${chapterText(copy.whoAdds)}` };
}

/** The same message as one line, for a settings row that has no title of its own. */
export function noChapterYetLine(language: NativeLanguage, place: NoChapterPlace, firstChapter: boolean): string {
  const copy = noChapterYetCopy[language];
  if (firstChapter) {
    const setup = firstChapterSetupCopy[language];
    return `${copy.place[place]} ${setup.title}. ${setup.directions}`;
  }
  return `${copy.place[place]} ${copy.title}. ${copy.whoAdds}`;
}
