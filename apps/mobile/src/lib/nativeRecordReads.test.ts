// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, phone reads of
// localized records, slice 1: channel posts and rights lessons take the
// reader's language from the shared list (src/lib/languages.js) through the
// website's rule (src/lib/bilingualContent.js). English and Spanish read as
// before; blank or spaces-only Spanish shows the English. The stub third
// language exists only inside this test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DemoChannel } from '../data/demoChannels';
import { channelContentLanguage, channelInReaderLanguage } from './channelContent';
import { rightsLessonEdition, rightsLessonInLanguage } from './rightsLessonLanguage';
import * as realLanguages from '../../../../src/lib/languages.js';

afterEach(() => {
  vi.doUnmock('../../../../src/lib/languages.js');
  vi.resetModules();
});

const channel = (nameEs: string | null, bodyEs: string | null): DemoChannel => ({
  id: 'stewards', name: 'Committee members', nameEs, unread: 0, topic: 'Committee questions', topicEs: 'Preguntas',
  messages: [{ id: 'post-1', author: 'Ana Ruiz', initials: 'AR', time: '12:00', body: 'Meeting at noon', bodyEs }],
});

const lesson = (titleEs: string | null) => ({
  title: 'Surprise disciplinary meeting', description: 'Use this in a meeting.', steps: ['Ask first.'], script: 'I request representation.',
  titleEs, descriptionEs: 'Úsalo en una reunión.', stepsEs: ['Pregunta primero.'], scriptEs: 'Solicito representación.',
});

describe('phone channel posts', () => {
  it('read a device language from the shared list', () => {
    expect(channelContentLanguage('es-MX')).toBe('es');
    expect(channelContentLanguage('en-US')).toBe('en');
    expect(channelContentLanguage('fr-FR')).toBe('en');
  });

  it('keep English and Spanish as before and show the English for blank Spanish', () => {
    expect(channelInReaderLanguage(channel('Delegados', 'Reunión al mediodía'), 'en').name).toBe('Committee members');
    const spanish = channelInReaderLanguage(channel('Delegados', 'Reunión al mediodía'), 'es');
    expect([spanish.name, spanish.messages[0]!.body]).toEqual(['Delegados', 'Reunión al mediodía']);
    const blank = channelInReaderLanguage(channel('   ', ''), 'es');
    expect([blank.name, blank.messages[0]!.body]).toEqual(['Committee members', 'Meeting at noon']);
  });
});

describe('phone rights lessons', () => {
  it('show the English title when the Spanish title is only spaces', () => {
    expect(rightsLessonInLanguage(lesson('  '), 'es').title).toBe('Surprise disciplinary meeting');
    expect(rightsLessonInLanguage(lesson('Reunión sorpresa'), 'es').title).toBe('Reunión sorpresa');
    expect(rightsLessonInLanguage(lesson('Reunión sorpresa'), 'en').title).toBe('Surprise disciplinary meeting');
  });

  it('keep the other edition beside the one on screen', () => {
    expect(rightsLessonEdition(lesson('Reunión sorpresa'), 'en').alternate.title).toBe('Reunión sorpresa');
    expect(rightsLessonEdition(lesson('Reunión sorpresa'), 'es').alternate.title).toBe('Surprise disciplinary meeting');
  });

  it('never show the Spanish to a further shipped language', async () => {
    vi.resetModules();
    // A plain namespace import keeps Semgrep's TypeScript parser able to read this file.
    vi.doMock('../../../../src/lib/languages.js', () => {
      const languages = Object.freeze([...realLanguages.SHIPPED_LANGUAGES, 'xx']);
      return { ...realLanguages, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code: unknown) => realLanguages.isShippedLanguage(code, languages) };
    });
    const channels = await import('./channelContent');
    const lessons = await import('./rightsLessonLanguage');
    expect(channels.channelInReaderLanguage(channel('Delegados', 'Reunión'), 'xx' as never).name).toBe('Committee members');
    expect(lessons.rightsLessonInLanguage(lesson('Reunión sorpresa'), 'xx' as never).title).toBe('Surprise disciplinary meeting');
  });
});
