// Loading and
// validating the eight "Pay and proof" rights cards in
// data/reference/labor-rights/pay-practice-cards.json. The file loads lazily
// only when features.rights.pay_practice_cards is explicitly true.

export const PAY_PRACTICE_CARDS_SWITCH = "features.rights.pay_practice_cards";
const SCHEMA = "union-ground/pay-practice-rights-cards/v1";

export function payPracticeCardsEnabled(configuration) {
  return configuration?.switches?.[PAY_PRACTICE_CARDS_SWITCH] === true;
}

function bilingualText(value) {
  return Boolean(value && typeof value.en === "string" && value.en.trim() && typeof value.es === "string" && value.es.trim());
}

function bilingualList(value, minLength = 1) {
  return Boolean(
    value
    && Array.isArray(value.en) && value.en.length >= minLength && value.en.every((item) => typeof item === "string" && item.trim())
    && Array.isArray(value.es) && value.es.length >= minLength && value.es.every((item) => typeof item === "string" && item.trim()),
  );
}

export function assertPayPracticeCards(file) {
  const cards = file?.cards;
  if (
    file?.schema !== SCHEMA
    || !bilingualText(file?.disclaimer)
    || !Array.isArray(cards) || !cards.length
    || !Array.isArray(file?.source_records)
    || !cards.every((card) => (
      typeof card?.id === "string" && card.id.trim()
      && bilingualText(card.title)
      && bilingualText(card.what_it_is)
      && bilingualList(card.signs, 3)
      && bilingualList(card.record_now, 1)
      && bilingualText(card.filing_window?.federal)
      && bilingualText(card.filing_window?.state_and_contract)
      && bilingualText(card.next_steps?.tell_steward)
      && bilingualText(card.next_steps?.start_case)
    ))
  ) {
    throw new Error("pay practice rights cards refused: unexpected file shape");
  }
  return file;
}

export async function loadPayPracticeCards() {
  const file = await import("../../../data/reference/labor-rights/pay-practice-cards.json");
  return assertPayPracticeCards(file.default);
}

export function payPracticeInputs(file) {
  return (Array.isArray(file?.source_records) ? file.source_records : []).map((row) => row.provenance);
}

const fold = (value) => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function payPracticeCardsMatching(cards, lang, query = "") {
  const list = Array.isArray(cards) ? cards : [];
  const needle = fold(query.trim());
  if (!needle) return list;
  const locale = lang === "es" ? "es" : "en";
  return list.filter((card) => {
    const fields = [
      card.title?.en,
      card.title?.es,
      card.what_it_is?.[locale],
      ...(card.signs?.[locale] ?? []),
      ...(card.record_now?.[locale] ?? []),
    ];
    return fields.some((text) => fold(text).includes(needle));
  });
}
