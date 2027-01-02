import { qaFailure, qaOk } from "./authorization.js";

export const QA_REMOVAL_REASON_LIMIT = 1000;

export function normalizeQaRemovalReason(input) {
  const reason = typeof input === "string" ? input.trim().replace(/\s+/gu, " ") : "";
  const characters = [...reason];
  if (!reason || characters.length > QA_REMOVAL_REASON_LIMIT
      || characters.some((character) => character.codePointAt(0) < 32 || character.codePointAt(0) === 127)
      || /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(reason)) {
    return qaFailure("invalid_input", "A written removal reason of up to 1,000 characters is required.");
  }
  return qaOk(reason);
}
