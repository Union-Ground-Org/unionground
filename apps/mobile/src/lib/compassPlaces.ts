import { FEATURE_SEARCH_TERMS, normalizeFeatureSearch, type HatFunction, type HatFunctionGroup } from './hatFunctions';

// "Take me to my forms": Compass
// offers a button to a page the
// person already has in All features: it never opens the page by itself, never
// changes a setting, and never names a place their role does not list. The
// match is read on the phone, by the page's own names; nothing is sent for it.

export type CompassPlace = { key: string; label: string; href: string };

export type CompassPlaceRequest = {
  /** The words that name the place. */
  target: string;
  /** "Open my forms" wants the page; "Where are my forms?" may want an answer too. */
  direct: boolean;
};

const POLITE = /^(?:(?:hey|hi|ok|please|compass|oye|hola|por favor)[ ,]+)*(?:(?:can|could|would|will) you |i (?:want|need|would like) (?:you )?to |(?:puedes|podrias) |(?:quiero|necesito) )?(?:please |por favor )?/u;
const DIRECT = /^(?:take me|bring me|go|get me|navigate|jump|switch over|llevame|ir|vamos) (?:back )?(?:to|a|al|hacia) (.+)$|^(?:open|show me|open up|abre|abrir|abreme|muestrame|ensename) (.+)$/u;
const SETTING = /^(?:change|turn on|turn off|switch on|switch off|enable|disable|set|update|edit|cambia|cambiar|activa|activar|desactiva|desactivar|apaga|apagar|enciende|encender|edita|editar) (.+)$/u;
const ASKED = /^(?:where (?:is|are|do i find|can i find|do i see|can i see)|how do i (?:get to|find|open|see)|donde (?:esta|estan|encuentro|puedo encontrar|veo)|como (?:llego a|encuentro|abro|veo)) (.+)$/u;

const FILLER = /^(?:(?:the|my|our|a|an|to|el|la|los|las|mi|mis|un|una|al)\s+)+/u;
const TRAILING = /\s+(?:page|screen|tab|section|desk|please|for me|now|pagina|pantalla|seccion|por favor|ahora)$/u;

// What people call the things that Settings holds. Each opens Settings.
const SETTING_WORDS = [
  'setting', 'settings', 'language', 'password', 'notifications', 'notification', 'email', 'phone number', 'photo', 'profile',
  'face id', 'fingerprint', 'lock', 'theme', 'app theme', 'haptics', 'vibration', 'looks',
  'ajustes', 'ajuste', 'idioma', 'contrasena', 'notificaciones', 'correo', 'telefono', 'foto', 'perfil', 'huella', 'bloqueo', 'tema', 'vibracion',
] as const;

function plain(text: string): string {
  return normalizeFeatureSearch(text).replace(/[¿?¡!.,;:"“”]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function placeName(text: string): string {
  let name = text.trim().replace(FILLER, '');
  for (let previous = ''; previous !== name;) { previous = name; name = name.replace(TRAILING, ''); }
  return name.trim();
}

/** The place a question asks for, or null when it asks for something else. */
export function compassPlaceRequest(question: string): CompassPlaceRequest | null {
  const text = plain(question).replace(POLITE, '');
  const direct = DIRECT.exec(text);
  const setting = direct ? null : SETTING.exec(text);
  const asked = direct || setting ? null : ASKED.exec(text);
  const words = direct?.[1] ?? direct?.[2] ?? setting?.[1] ?? asked?.[1];
  if (!words) return null;
  const target = placeName(words);
  // Compass is already open; its name is not a request for the pages that mention it.
  if (target.length < 3 || ` ${target} `.includes(' compass ')) return null;
  // "Change the language" is about Settings; "change my schedule" and "edit my
  // grievance about email" are questions for Compass.
  if (setting && !settingNamed(target)) return null;
  return { target, direct: asked === null };
}

const SETTING_VOCABULARY = new Set<string>([...SETTING_WORDS.flatMap((word) => word.split(' ')), 'app', 'and', 'de', 'del', 'la', 'mi', 'my', 'y']);

/** Whether every word names a setting, so a sentence that only mentions one is not taken for it. */
function settingNamed(target: string): boolean {
  return target.split(' ').every((word) => SETTING_VOCABULARY.has(word));
}

function singular(text: string): string {
  return text.split(' ').map((word) => word.length > 3 ? word.replace(/s$/u, '') : word).join(' ');
}

/** Words a request may have and still be about a page it only mentions. */
const LOOSE_WORDS = 3;

/**
 * Up to three places for a request, the closest name first, and whether the
 * request is a page's name and nothing more. Only then may Compass answer with
 * the button alone: "Show me the grievance deadline in our contract" mentions
 * a page and is a question. `label` gives the name All features shows. A place
 * matches by a whole name or search word, never by a part of a word.
 */
export function compassPlaces(request: CompassPlaceRequest | null, groups: readonly HatFunctionGroup[], label: (item: HatFunction) => string): { exact: boolean; places: CompassPlace[] } {
  if (!request) return { exact: false, places: [] };
  const target = singular(request.target);
  const found = new Map<string, CompassPlace & { score: number }>();
  for (const item of groups.flatMap((group) => group.items)) {
    if (item.key === 'compass') continue;
    const names = [label(item), item.label, ...(FEATURE_SEARCH_TERMS[item.key] ?? [])]
      .map((name) => singular(placeName(plain(name)))).filter((name) => name.length > 2);
    let score = names.reduce((best, name, index) => Math.max(best,
      name === target ? (index < 2 ? 4 : 3)
        : ` ${target} `.includes(` ${name} `) ? 2
          : index < 2 && ` ${name} `.includes(` ${target} `) ? 1 : 0), 0);
    if (item.key === 'settings' && settingNamed(request.target)) score = Math.max(score, 3);
    if (score === 0 || (found.get(item.href)?.score ?? 0) >= score) continue;
    found.set(item.href, { key: item.key, label: label(item), href: item.href, score });
  }
  const ranked = [...found.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0]?.score ?? 0;
  const exact = best >= 3;
  if (!exact && target.split(' ').length > LOOSE_WORDS) return { exact, places: [] };
  // One exact name is the answer; otherwise the few that share the word.
  return { exact, places: ranked.filter((place) => !exact || place.score >= 3).slice(0, 3).map(({ key, label: name, href }) => ({ key, label: name, href })) };
}
