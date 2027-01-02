// The accented letters of Spanish, Portuguese and French, by their plain letter.
const VARIANTS = new Map();
for (let code = 0xc0; code <= 0xff; code += 1) {
  const letter = String.fromCharCode(code);
  const plain = fold(letter);
  if (/^[a-z]$/u.test(plain)) VARIANTS.set(plain, (VARIANTS.get(plain) || plain) + letter);
}

function fold(text) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * The pattern for a case-blind search (PostgREST imatch) that finds a typed
 * name with or without its accents: "Adrian" finds "Adrián" and the other way
 * round. It is the same comparison makes for the lists that
 * filter on the page. Everything else a person types stands for itself.
 * @param {unknown} typed
 * @returns {string} empty when nothing was typed
 */
export function nameSearchPattern(typed) {
  return [...fold(String(typed ?? "").trim())].map((letter) => {
    if (VARIANTS.has(letter)) return `[${VARIANTS.get(letter)}]`;
    return letter.replace(/[\\^$.*+?()[\]{}|]/u, "\\$&");
  }).join("").replace(/\s+/gu, " +");
}
