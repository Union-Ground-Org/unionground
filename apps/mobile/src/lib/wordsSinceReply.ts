import { useState } from 'react';

// The menu's Reply begins once the menu has gone from the screen, at the latest
// after 0.6 seconds (NativeMessageActions), and a reply begins with an empty
// field. What a person types between the press and that beginning is the reply
// already and stays (#17306). A draft from before the press is cleared as ever,
// also when the person wrote on behind it.
export type WordsSinceReply = {
  /** Reply was pressed, with this draft in the field. */
  chosen: (draft: string) => void;
  /** The person typed. */
  typed: () => void;
  /** The reply (or an edit) begins: what stays of the field's words, or null when nobody typed since the press. */
  begins: () => ((words: string) => string) | null;
};

export function createWordsSinceReply(): WordsSinceReply {
  // The draft at the press; null while no press waits for its reply.
  let before: string | null = null;
  let typed = false;
  return {
    chosen: (draft) => { before = draft; typed = false; },
    typed: () => { typed = before !== null; },
    begins: () => {
      const draft = typed ? before : null;
      before = null; typed = false;
      // An old draft that was changed inside, not written on, stays whole: nothing typed is lost.
      return draft === null ? null : (words) => draft && words.startsWith(draft) ? words.slice(draft.length).trimStart() : words;
    },
  };
}

export function useWordsSinceReply(): WordsSinceReply {
  const [words] = useState(createWordsSinceReply);
  return words;
}
