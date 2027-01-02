import { pricingCatalogueSpanish } from "./locales/es/namespaces/pricing.js";
// The public /pricing page,.
// This file is the ONLY declaration of every `pricing.` key; the barrel spreads
// it back into `catalogue`, so `t` is unchanged for every web importer.
//
// The page says
// Union Ground is free. Copy rules: no prices, plans, tiers, comparisons or
// sales contact; the fees wording is quoted from the terms
// (`legal.terms.fees.title` and `.body`), never restated here.
export const pricingCatalogue = {
  en: {
    "pricing.footerLink": "Pricing",
    "pricing.title": "Pricing",
    "pricing.intro": "Union Ground is free. There is no cost.",
    "pricing.free.title": "No charge during the preview",
    "pricing.free.body": "There are no prices, plans or tiers yet. Nothing is charged for the fictional demo or for a pilot. If prices are ever set, they will be published on this page before anyone is charged.",
    "pricing.ask.title": "Using it for a campaign",
    "pricing.ask.body": "To use Union Ground with your committee, ask for a free pilot, or write to sales.",
    "pricing.joinTitle": "Start a free pilot",
  },
  get es() { return pricingCatalogueSpanish; },
};
