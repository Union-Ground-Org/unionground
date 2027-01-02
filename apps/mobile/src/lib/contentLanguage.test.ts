import { describe, expect, it } from 'vitest';

import { contentLanguageCopy, contentLanguageLabel, looksEnglish, looksSpanish } from './contentLanguage';
import { nativeUiText } from './nativeUiCopy';

// #12858: the audit's Spanish rows in English inboxes get a label; English
// rows, names and borrowed words never do.
describe('a row written in Spanish', () => {
  it.each([
    ['Clases de inglés en agosto', 'Sí, con el Artículo 26 si es para el trabajo.'],
    ['Papeles de FMLA (agosto)', 'Su miembro del comité se los puede imprimir.'],
    ['Cambio de horario en Willet Lane', 'No, son 14 días por escrito.'],
    ['Mariana Barnes', 'Vamos a ver. Según el Artículo 23…'],
    ['Mariana Owusu', '¡Gracias!'],
    ['Horas extra en Pine Hollow', 'Tres veces.'],
  ])('labels "%s" for an English reader', (title, preview) => {
    expect(contentLanguageLabel('en', title, preview)).toBe('Spanish');
  });

  it('does not label it for a Spanish reader', () => {
    expect(contentLanguageLabel('es', 'Clases de inglés en agosto', 'Sí, con el Artículo 26.')).toBeNull();
  });

  it.each([
    ['Investigatory meeting tomorrow at 10 AM', 'See you at the hall.'],
    ['José Ramirez', 'Thanks, I will be there.'],
    ['Overtime at Pine Hollow', 'Three times this month, and the list does not move.'],
    ['Spanish interview at Sumac Court', 'Bring the interpreter schedule.'],
    ['Taco night', 'The cafe on El Camino has room for 20.'],
    // #13027: words that are also English or names, with an accent.
    ['María del Carmen Núñez', 'Thanks, see you Tuesday.'],
    ['Café on El Camino', 'Con Edison says power is back. Todo set, hay rides at the fair.'],
    ['Una Ní Bhriain', 'Shift swap for Saturday?'],
    // The final on #13027: English words that are also Spanish, beside an accent.
    ['Family reunion at the café', 'José says the hall is free Saturday.'],
    ['Para pay scale', 'Ask Inés about the para contract.'],
    ['Lake Como trip', 'Renée will bring the tres leches cake.'],
    ['MIS outage', 'Hola from Zoë: algo is the name of the new sus test.'],
    ['', null],
  ])('never labels the English row "%s"', (title, preview) => {
    expect(contentLanguageLabel('en', title, preview)).toBeNull();
  });

  it('counts an accent stored in decomposed form', () => {
    expect(contentLanguageLabel('en', 'Clases de ingle\u0301s en agosto', null)).toBe('Spanish');
  });
});

// #13057, the other direction: a Spanish reader is told a row is in English;
// Spanish rows, names, borrowed words and short replies never are.
describe('a row written in English', () => {
  it.each([
    ['Investigatory meeting tomorrow at 10 AM', 'See you at the hall.'],
    ['Overtime at Pine Hollow', 'Three times this month, and the list does not move.'],
    ['José Ramirez', 'Thanks, I will be there.'],
    ['How do I become a union worker?', null],
  ])('labels "%s" for a Spanish reader', (title, preview) => {
    expect(contentLanguageLabel('es', title, preview)).toBe('English');
  });

  it('does not label it for an English reader', () => {
    expect(contentLanguageLabel('en', 'Investigatory meeting tomorrow at 10 AM', 'See you at the hall.')).toBeNull();
  });

  it.each([
    ['Clases de inglés en agosto', 'Sí, con el Artículo 26 si es para el trabajo.'],
    ['Mariana Owusu', '¡Gracias!'],
    // English names, brands and borrowed words inside a Spanish message.
    ['Papeles de FMLA (agosto)', 'Su delegado se los puede imprimir en The Home Depot.'],
    ['Cambio de horario en Willet Lane', 'OK, te mando el email del app hoy.'],
    // One English word, or a one-word reply, is not enough.
    ['Thanks!', null],
    ['Committee updates', null],
    ['', null],
  ])('never labels the row "%s"', (title, preview) => {
    expect(contentLanguageLabel('es', title, preview)).toBeNull();
  });

  // Gate rounds 1 and 2 on #13061.
  it.each([
    // An English channel name over a Spanish message with no Spanish signal.
    ['Questions for the committee member', 'Nos vemos el martes en la sala'],
    ['Questions for the committee member', 'Ya hablé con ella mañana'],
    // English words in a link or an email address.
    ['Formulario', 'Llenen el formulario: https://forms.example.org/how-to-file-a-grievance'],
    ['Contacto', 'Escriban a who.is.on@example.org'],
    // Acronyms written in capitals.
    ['Problema con IT y AT&T', null],
  ])('never labels the Spanish row "%s" English', (title, preview) => {
    expect(contentLanguageLabel('es', title, preview)).toBeNull();
  });

  it('still labels an English message whose link holds no English words', () => {
    expect(contentLanguageLabel('es', 'Committee updates', 'Please see the form at https://example.org/f/123')).toBe('English');
  });

  it('never calls the same text both English and Spanish', () => {
    const mixed = '¿Vienes? The meeting is at the hall.';
    expect(looksSpanish(mixed)).toBe(true);
    expect(looksEnglish(mixed)).toBe(false);
  });
});

describe('the label as shown text', () => {
  it('gives each reader the other language in their own words', () => {
    expect(contentLanguageCopy(nativeUiText('en'), 'en', 'Clases de inglés en agosto', 'Sí, con el Artículo 26.'))
      .toEqual({ prefix: 'Spanish · ', spokenSuffix: ', in Spanish' });
    expect(contentLanguageCopy(nativeUiText('es'), 'es', 'Investigatory meeting tomorrow', 'See you at the hall.'))
      .toEqual({ prefix: 'Inglés · ', spokenSuffix: ', en inglés' });
    expect(contentLanguageCopy(nativeUiText('es'), 'es', 'Clases de inglés en agosto', 'Sí, con el Artículo 26.'))
      .toEqual({ prefix: '', spokenSuffix: '' });
  });
});
