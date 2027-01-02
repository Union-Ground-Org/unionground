import { describe, expect, it } from 'vitest';

import { compassPageForOrigin, compassPageForPath, compassPageQuestions } from './compassPages';
import { compassPlaceRequest, compassPlaces } from './compassPlaces';
import { featureGroupsForRoles } from './hatFunctions';
import { nativeCatalogLabel } from './nativeUiCopy';

const member = featureGroupsForRoles([]);
const steward = featureGroupsForRoles(['steward']);
const places = (question: string, groups = member, language: 'en' | 'es' = 'en') =>
  compassPlaces(compassPlaceRequest(question), groups, (item) => nativeCatalogLabel(language, item.label)).places.map((place) => place.href);
const buttonAlone = (question: string) => {
  const request = compassPlaceRequest(question);
  return request?.direct === true && compassPlaces(request, member, (item) => item.label).exact;
};

describe('the page a question asks for', () => {
  it.each([
    ['Take me to my forms', '/feature/forms'],
    ['Can you open Votes please', '/feature/voting'],
    ['go to messages', '/messages'],
    ['Show me my issues', '/feature/cases'],
    ['Open the pay tools page', '/feature/pay'],
    ['Change the language', '/account'],
    ['Turn on notifications', '/account'],
    ['Where are my forms?', '/feature/forms'],
    ['How do I get to meetings?', '/feature/events'],
  ])('%s', (question, href) => { expect(places(question)).toContain(href); });

  it.each([
    ['Llévame a mis formularios', '/feature/forms'],
    ['Abre Mensajes', '/messages'],
    ['Cambia el idioma', '/account'],
  ])('%s', (question, href) => { expect(places(question, member, 'es')).toContain(href); });

  it.each([
    'How many workers are in Harbor Workers 12?',
    'Can my supervisor change my schedule?',
    'Change my schedule',
    'What does the contract say about overtime?',
    'Take me to the moon',
    'Open Guide',
    'Take me to full Guide',
    'Abre Guide',
    'How do I file an issue?',
  ])('finds no page for: %s', (question) => { expect(places(question)).toEqual([]); });

  it('offers only what the role lists', () => {
    expect(places('Open the issue work desk')).not.toContain('/feature/steward');
    expect(places('Open the issue work desk', steward)).toContain('/feature/steward');
  });

  // #16239: these mention a page and are questions, so they are sent.
  it.each([
    'Can you show me the issue deadline in our contract?',
    'Show me how to file an issue',
    'Show me my rights in a disciplinary meeting',
    'Show me what my employer must pay for overtime',
    'Edit my issue about email',
    'Show me the contract',
    'Muéstrame qué dice mi cuenta',
    'Where are my forms?',
  ])('sends the question: %s', (question) => { expect(buttonAlone(question)).toBe(false); });

  it.each(['Take me to my forms', 'Open Votes', 'Show me my issues', 'Change my notification settings', 'Turn off haptics'])('answers with the button alone: %s', (question) => {
    expect(buttonAlone(question)).toBe(true);
  });

  it('opens a page at once only when asked to go there', () => {
    expect(compassPlaceRequest('Take me to my forms')?.direct).toBe(true);
    expect(compassPlaceRequest('Where are my forms?')?.direct).toBe(false);
  });
});

describe('the page Guide was opened from', () => {
  it.each([
    ['/home', 'home', 'Home'], ['/messages', 'messages', 'Messages'], ['/feature/pay', 'pay', 'Pay tools'],
    ['/issue/2f1c', 'case', 'My issues'], ['/account', 'account', 'Settings'],
  ])('%s', (path, origin, title) => { expect(compassPageForPath(path)).toMatchObject({ origin, title }); });

  it('names no page it does not know, and never an id from the address', () => {
    expect(compassPageForPath('/something/else')).toBeNull();
    expect(compassPageForOrigin('constructor')).toBeNull();
    expect(JSON.stringify(compassPageForPath('/issue/secret-id'))).not.toContain('secret-id');
  });

  it('offers a Spanish reader no question the server refuses', () => {
    expect(compassPageQuestions(compassPageForPath('/messages'), 'es')).toEqual([]);
  });
});
