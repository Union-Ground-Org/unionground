import type { NativeLanguage } from './nativeUiCopy';
import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { DEFAULT_LANGUAGE, isShippedLanguage, nextLanguage } from '../../../../src/lib/languages.js';

// #11607: a lesson's category label (member_rights_lessons.label) is an
// app-seeded join key, kept English in the database. Show these exact labels
// in the reader's language from this rights-only table, never through the
// shared catalogue: a steward can type the same words, or a catalogue key, as
// a case step, and that text must stay as written. Loudermill and Weingarten
// are names and stay as they are. The Spanish matches the website (learn.topic*).
const RIGHTS_CATEGORY_SPANISH: Readonly<Record<string, string>> = {
  Harassment: 'Acoso',
  'PIP / Accuracy Notice': 'PIP / Aviso de exactitud',
  Safety: 'Seguridad',
  // #14158: the sixth built-in guide (20261211232000).
  Retaliation: 'Represalia',
};

export function rightsCategoryLabel(label: string, language: NativeLanguage): string {
  return language === 'es' && Object.hasOwn(RIGHTS_CATEGORY_SPANISH, label) ? RIGHTS_CATEGORY_SPANISH[label]! : label;
}

// #11607: one rights lesson in the language on screen. A lesson row carries
// its Spanish text beside the English (20260812120000); in Spanish each field
// takes the row's Spanish text when it carries one and keeps the English
// otherwise (web's lessonTextIn rule). The loaded lesson is never rewritten,
// so switching language re-localizes at render without a reload.
export type BilingualRightsLesson = {
  title: string;
  description: string;
  steps: string[];
  script: string;
  titleEs?: string | null;
  descriptionEs?: string | null;
  stepsEs?: string[] | null;
  scriptEs?: string | null;
};

export function rightsLessonInLanguage<T extends BilingualRightsLesson>(lesson: T, language: NativeLanguage): T {
  if (language === DEFAULT_LANGUAGE || !isShippedLanguage(language)) return lesson;
  return {
    ...lesson,
    title: inReaderLanguage(language, lesson.title, lesson.titleEs) as string,
    description: inReaderLanguage(language, lesson.description, lesson.descriptionEs) as string,
    // Progress is stored as step indices, so the Spanish steps only stand in
    // for the English ones when they line up one for one; a translation with
    // a different step count keeps the English steps rather than pointing a
    // completed-step index at the wrong step.
    steps: lesson.stepsEs?.length === lesson.steps.length ? lesson.stepsEs : lesson.steps,
    script: inReaderLanguage(language, lesson.script, lesson.scriptEs) as string,
  };
}

export function rightsLessonEdition<T extends BilingualRightsLesson>(lesson: T, language: NativeLanguage): T & { alternate: T } {
  return {
    ...rightsLessonInLanguage(lesson, language),
    // The other edition: the default language's for a translation reader, and
    // the next listed language's for a default-language reader.
    alternate: rightsLessonInLanguage(lesson, (language === DEFAULT_LANGUAGE ? nextLanguage(DEFAULT_LANGUAGE) : DEFAULT_LANGUAGE) as NativeLanguage),
  };
}

// Search both published editions without changing the reader's language or
// the original lesson/step indices used by progress and saved places.
export function rightsLessonMatches(lesson: BilingualRightsLesson & { alternate?: BilingualRightsLesson }, query: string): boolean {
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const needle = fold(query.trim());
  const editions = lesson.alternate ? [lesson, lesson.alternate] : [lesson];
  return !needle || editions.flatMap((edition) => [edition.title, edition.description, edition.script, ...edition.steps,
    edition.titleEs, edition.descriptionEs, edition.scriptEs, ...(edition.stepsEs ?? [])])
    .some((value) => typeof value === 'string' && fold(value).includes(needle));
}

// #12808 (ios-member-291, ios-steward-399, ios-coordinator-370, ios-advisor-272,
// android-coordinator-241): the checklist about immediate physical danger sat
// fifth or sixth, styled like a PIP notice. Safety lessons come first; the
// rest keep the order the server sent. Keyed on the English join label, which
// the database keeps in English (see RIGHTS_CATEGORY_SPANISH above).
export function isUrgentRightsLesson(lesson: { label: string }): boolean {
  return lesson.label.trim().toLowerCase() === 'safety';
}

export function urgentRightsLessonsFirst<T extends { label: string }>(lessons: readonly T[]): T[] {
  return [...lessons.filter(isUrgentRightsLesson), ...lessons.filter((lesson) => !isUrgentRightsLesson(lesson))];
}

/** The progress pill on a rights lesson card: sentence-case words and the tone they carry (standards 2.8). */
export type RightsLessonProgressKey = 'Step done' | 'All steps done' | '{done} of {total} step' | '{done} of {total} steps';

export function rightsLessonProgress(done: number, total: number): { key: RightsLessonProgressKey; tone: 'ok' | 'info' | 'neutral' } {
  if (total > 0 && done >= total) return { key: total === 1 ? 'Step done' : 'All steps done', tone: 'ok' };
  return { key: total === 1 ? '{done} of {total} step' : '{done} of {total} steps', tone: done > 0 ? 'info' : 'neutral' };
}
