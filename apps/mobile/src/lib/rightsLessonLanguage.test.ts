import { describe, expect, it } from 'vitest';

import { rightsCategoryLabel, rightsLessonEdition, rightsLessonInLanguage, rightsLessonMatches, rightsLessonProgress, urgentRightsLessonsFirst } from './rightsLessonLanguage';

// #11607: the phone twin of web's lessonTextIn. Spanish fields win per field,
// an empty Spanish column keeps the English, and the loaded lesson is never
// rewritten, so switching back shows the stored English again.
const lesson = {
  id: 'surprise-meeting',
  title: 'Surprise disciplinary meeting',
  description: 'Ask for a committee member before an investigatory meeting.',
  steps: ['Ask for a committee member', 'Stay calm'],
  script: 'I request my committee member.',
  titleEs: 'Reunión disciplinaria sorpresa',
  descriptionEs: 'Pide un miembro del comité antes de una reunión de investigación.',
  stepsEs: ['Pide un miembro del comité', 'Mantén la calma'],
  scriptEs: 'Solicito mi miembro del comité.',
};

it('searches both guide editions, including steps and words to say, without accents', () => {
  expect(rightsLessonMatches(lesson, ' REUNION ')).toBe(true);
  expect(rightsLessonMatches(lesson, 'Solicito mi miembro del comité')).toBe(true);
  expect(rightsLessonMatches(lesson, 'Stay calm')).toBe(true);
  expect(rightsLessonMatches(lesson, 'unrelated')).toBe(false);
  expect(rightsLessonMatches(lesson, '')).toBe(true);
  expect(rightsLessonMatches(rightsLessonEdition(lesson, 'es'), 'Surprise disciplinary')).toBe(true);
});

describe('rights lesson in the language on screen', () => {
  it('shows every field in Spanish and leaves the loaded lesson untouched', () => {
    const spanish = rightsLessonInLanguage(lesson, 'es');
    expect(spanish).toMatchObject({
      title: 'Reunión disciplinaria sorpresa',
      description: 'Pide un miembro del comité antes de una reunión de investigación.',
      steps: ['Pide un miembro del comité', 'Mantén la calma'],
      script: 'Solicito mi miembro del comité.',
    });
    expect(lesson.title).toBe('Surprise disciplinary meeting');
    expect(rightsLessonInLanguage(lesson, 'en')).toBe(lesson);
  });

  it('keeps the English field where the row carries no Spanish', () => {
    const partial = { ...lesson, descriptionEs: null, stepsEs: [] as string[], scriptEs: '' };
    expect(rightsLessonInLanguage(partial, 'es')).toMatchObject({
      title: 'Reunión disciplinaria sorpresa',
      description: lesson.description,
      steps: lesson.steps,
      script: lesson.script,
    });
    const englishOnly = { title: lesson.title, description: lesson.description, steps: lesson.steps, script: lesson.script };
    expect(rightsLessonInLanguage(englishOnly, 'es')).toMatchObject({ title: lesson.title, script: lesson.script });
  });

  // Progress is step indices: Spanish steps that do not line up one for one
  // with the English keep the English steps, so a completed index never
  // points at the wrong step. The other fields still follow Spanish.
  it.each([
    ['shorter', ['Pide un miembro del comité']],
    ['longer', ['Pide un miembro del comité', 'Mantén la calma', 'Anota lo que pase']],
  ])('keeps the English steps when the Spanish list is %s', (_shape, stepsEs) => {
    const mismatched = { ...lesson, stepsEs };
    expect(rightsLessonInLanguage(mismatched, 'es')).toMatchObject({
      title: 'Reunión disciplinaria sorpresa',
      steps: lesson.steps,
      script: 'Solicito mi miembro del comité.',
    });
  });
});

// #12808: safety first, and a progress pill whose words and tone say where the
// checklist stands (standards 2.8: a word on its soft colour, never colour alone).
describe('rights lesson order and progress', () => {
  it('puts the safety checklist first and keeps the rest in server order', () => {
    const rows = ['Loudermill', 'Weingarten', 'Harassment', 'Safety', 'PIP / Accuracy Notice'].map((label) => ({ label }));
    expect(urgentRightsLessonsFirst(rows).map((row) => row.label)).toEqual(['Safety', 'Loudermill', 'Weingarten', 'Harassment', 'PIP / Accuracy Notice']);
    expect(rows[0]!.label).toBe('Loudermill');
  });

  it('words and tones not started, part done and finished apart', () => {
    expect(rightsLessonProgress(0, 3)).toEqual({ key: '{done} of {total} steps', tone: 'neutral' });
    expect(rightsLessonProgress(1, 3)).toEqual({ key: '{done} of {total} steps', tone: 'info' });
    expect(rightsLessonProgress(3, 3)).toEqual({ key: 'All steps done', tone: 'ok' });
    expect(rightsLessonProgress(0, 1)).toEqual({ key: '{done} of {total} step', tone: 'neutral' });
    expect(rightsLessonProgress(1, 1)).toEqual({ key: 'Step done', tone: 'ok' });
  });
});

// #14158: the sixth built-in guide (20261211232000) carries a Spanish category
// like the other five, and the English join label stays as stored.
describe('the retaliation guide category', () => {
  it('reads Represalia in Spanish and Retaliation in English', () => {
    expect(rightsCategoryLabel('Retaliation', 'es')).toBe('Represalia');
    expect(rightsCategoryLabel('Retaliation', 'en')).toBe('Retaliation');
  });
});
