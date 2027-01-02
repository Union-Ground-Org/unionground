// REQ-UNIONGROUND-NATIVE-MEMBER-REFERRAL-CODE-20261111 (#8175): the native
// twin of the web referral code and recruited count (#8152), carrying the
// approved English and Spanish wording from src/lib/i18n/locales/{en,es}/dues.js
// without importing the web i18n graph into Metro (standards-index.md 2.3).
import type { NativeLanguage } from './nativeUiCopy';

export type MemberReferralSummary = { code: string | null; recruitedYtd: number | null };

export type ReferralCopy = {
  readonly title: string;
  readonly share: string;
  readonly shareMessage: (code: string) => string;
  readonly codeLabel: (code: string) => string;
  readonly count: (count: number) => string;
  readonly bodyUnknown: string;
  readonly homeLabel: string;
};

export const REFERRAL_COPY: ReferralCopy & { readonly homeLabel: 'Recruited this year' } = {
  title: 'Your referral code',
  share: 'Share code',
  shareMessage: (code: string) => `My Union Ground referral code is ${code}. Enter it when you accept your invitation.`,
  codeLabel: (code: string) => `Referral code ${code}`,
  count: (count: number) => `Workers recruited this year: ${count}`,
  // Shown when the referral rule could not be read: the terms sentence only.
  bodyUnknown: 'When someone you bring in accepts their invitation from an Admin, they can enter this code.',
  homeLabel: 'Recruited this year',
};

const REFERRAL_COPY_ES: ReferralCopy = {
  title: 'Tu código de referido',
  share: 'Compartir código',
  shareMessage: (code: string) => `Mi código de referido de Union Ground es ${code}. Escríbelo cuando aceptes tu invitación.`,
  codeLabel: (code: string) => `Código de referido ${code}`,
  count: (count: number) => `Trabajadores reclutados este año: ${count}`,
  bodyUnknown: 'Cuando alguien que traes acepta la invitación que le envía alguien con el rol de Administrador/a, puede escribir este código.',
  homeLabel: REFERRAL_COPY.homeLabel,
};

export function referralCopyFor(language: NativeLanguage): ReferralCopy {
  return language === 'es' ? REFERRAL_COPY_ES : REFERRAL_COPY;
}

function count(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null;
}

// The caller's own code and recruited count from get_member_referral_summary,
// or null when the server gave neither (not a member, or an older deployment).
export function normalizeReferralSummary(value: unknown): MemberReferralSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const code = typeof row.code === 'string' && /^[0-9A-F]{12}$/.test(row.code) ? row.code : null;
  const recruitedYtd = count(row.recruitedYtd);
  return code || recruitedYtd !== null ? { code, recruitedYtd } : null;
}

// The rewards summary's recruitedYtd, or null when the summary predates the
// referral wave: Home then shows no recruited count rather than a zero.
export function recruitedYtdFrom(summary: unknown): number | null {
  return summary && typeof summary === 'object' && !Array.isArray(summary)
    ? count((summary as Record<string, unknown>).recruitedYtd) : null;
}

// Three groups of four, as the web Rewards card shows it.
export function groupReferralCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}
