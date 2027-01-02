import { useEffect, useRef, useState } from 'react';

import type { OrganizationRegionalFormats } from '../../lib/organizationRegionalFormats';
import { groupMoment } from '../../lib/evidenceTimestamp';
import type { NativeUiText } from '../../lib/nativeUiCopy';
import { loadTypedSignatureName, sentFormSignedAt, type MemberForm } from '../../services/memberForms';

// #15990: what the member's own Forms page says about the signature on a form
// that was sent, in its row and in Read submitted form.

/** "Signed" with date, time and zone, and the name when it was typed; null when there is nothing to say. */
export function sentSignatureText(form: MemberForm, typedName: string | null | undefined, { t, timeZone, locale, regionalFormats }: {
  t: NativeUiText; timeZone: string; locale: string; regionalFormats?: OrganizationRegionalFormats | null;
}): string | null {
  const when = groupMoment(sentFormSignedAt(form), timeZone, locale, regionalFormats);
  if (!when) return null;
  return typedName ? t('Signed {when}. Typed name: “{name}”.', { when, name: typedName }) : t('Signed {when}', { when });
}

const keyOf = (form: MemberForm, ownerID: string) => `${ownerID}:${form.id}:${form.signedAt}`;

/**
 * The typed names of the sent forms in the list. Each signature is asked for
 * once, one after the other; when the server does not answer, the rest wait for
 * the next list read. A row without a known name keeps "Signed" with its time.
 */
export function useTypedSignatureNames(forms: readonly MemberForm[] | null, ownerID: string): (form: MemberForm) => string | null {
  const names = useRef(new Map<string, string | null>());
  const [, setRead] = useState(0);
  useEffect(() => {
    let active = true;
    void (async () => {
      for (const form of forms ?? []) {
        const key = keyOf(form, ownerID);
        if (!active) return;
        if (!sentFormSignedAt(form) || names.current.has(key)) continue;
        const name = await loadTypedSignatureName(form.id, ownerID);
        names.current.set(key, name ?? null);
        // Also when the list was read again meanwhile: the new pass finds this
        // name stored and does not ask, so nothing else would draw it.
        if (name) setRead((value) => value + 1);
      }
    })().catch(() => {}); // swallow-ok: the row still says Signed with its time; only the typed name is left out
    return () => { active = false; };
  }, [forms, ownerID]);
  return (form) => names.current.get(keyOf(form, ownerID)) ?? null;
}
