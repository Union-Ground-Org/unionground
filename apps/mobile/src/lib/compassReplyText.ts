import type { NativeLanguage } from './nativeUiCopy';

// #14362 (from #14233): when no source answers a question, the server sends one
// of its fixed English sentences. The website shows it in the reader's language
// (src/lib/guideApi.js); the phone showed it in English to a Spanish reader.
// #16169: the server now answers in the question's language and says which; such
// a reply is shown as it came. Only a reply without one (a question whose words
// do not say their language) still takes the reader's.
// Every other answer keeps the words the answer service returned. The three
// sentences are kept here, not imported with the website's Compass catalogue,
// which is over the phone's catalogue budget; the test holds both the same.
export const COMPASS_NO_SOURCE_REPLIES: readonly (readonly [string, string])[] = [
  ["I don't have a verified source for that question, so I won't guess. Check Organizing rights, the current agreement or your organization's published guidance.",
    'No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Consulta Derechos de organización, el convenio vigente o la orientación que ha publicado tu organización.'],
  ["I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.",
    'No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Pide al comité que te ayude a verificarlo.'],
  ["I don't have a verified source for that question, so I won't guess. Check the current agreement or the organization's approved guidance before advising a worker.",
    'No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Antes de orientar a un trabajador, consulta el convenio vigente o la orientación aprobada por tu organización.'],
];

export function compassReplyText({ answer, answerLanguage, sources }: { answer: string; answerLanguage?: NativeLanguage; sources: readonly unknown[] }, language: NativeLanguage): string {
  if (answerLanguage || sources.length > 0 || language === 'en') return answer;
  return COMPASS_NO_SOURCE_REPLIES.find(([english]) => english === answer)?.[1] ?? answer;
}
