// #14107, phone half: full Compass opened from a known screen
// offers only the supported suggestions that fit it, and none when nothing
// fits. Home names itself too and has no subject, so it offers none; only a
// Compass opened with no screen named (the route on its own, a navigation or
// app shortcut) keeps the member's suggestions. "Supported" is decided before
// this (compassSuggestions.ts answerableMemberSuggestions).
//
// TOPIC_WORDS and the screen topics match the website copy in
// src/features/compass/pageSuggestions.js (tests/compass-page-suggestions.test.js);
// the website's figures topic and Our numbers page have no phone screen.

export const TOPIC_WORDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  contract: Object.freeze(['contract', 'contracts', 'agreement', 'article', 'articles', 'clause', 'clauses', 'overtime',
    'contrato', 'contratos', 'convenio', 'articulo', 'articulos', 'clausula', 'clausulas', 'horas extra']),
  discipline: Object.freeze(['discipline', 'disciplinary', 'weingarten', 'loudermill', 'investigatory',
    'disciplina', 'disciplinaria', 'disciplinario']),
  grievance: Object.freeze(['grievance', 'grievances', 'arbitration', 'issue', 'issues',
    'queja formal', 'quejas formales', 'arbitraje', 'asunto', 'asuntos']),
  rights: Object.freeze(['right', 'rights', 'law', 'laws', 'organizing',
    'derecho', 'derechos', 'ley', 'leyes', 'organizar', 'organizarnos']),
  steward: Object.freeze(['steward', 'stewards', 'committee', 'comite', 'delegado', 'delegada', 'delegados', 'delegadas']),
  elections: Object.freeze(['election', 'elections', 'constitution', 'bylaws', 'ballot', 'vote', 'voting',
    'eleccion', 'elecciones', 'constitucion', 'estatutos', 'votacion', 'voto']),
});

/** The screens Compass can be opened from with a known subject. */
export const COMPASS_SCREEN_TOPICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  rights: Object.freeze(['rights', 'discipline', 'grievance', 'contract']),
});

function normalized(text: string): string {
  return ` ${text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

export function questionTopics(question: string): string[] {
  const text = normalized(question);
  return Object.keys(TOPIC_WORDS).filter((topic) => TOPIC_WORDS[topic]!.some((word) => text.includes(` ${word} `)));
}

/** The suggestions to offer for the screen Compass was opened from (null: none named). */
export function compassScreenSuggestions(list: readonly string[], screen: string | null | undefined): readonly string[] {
  if (!screen) return list;
  const topics = Object.hasOwn(COMPASS_SCREEN_TOPICS, screen) ? COMPASS_SCREEN_TOPICS[screen]! : [];
  if (!topics.length) return [];
  return list.filter((question) => questionTopics(question).some((topic) => topics.includes(topic)));
}
