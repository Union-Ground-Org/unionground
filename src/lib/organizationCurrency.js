// The signed-in organization's currency (its limits.money.currency
// setting), for every web screen that shows the organization's own money.
// App provides it from the member configuration it already reads; outside a
// provider (a preview, a test, a signed-out page) it is US dollars, the
// setting's default.
import { createContext, useContext } from "react";
import { DEFAULT_CURRENCY } from "./money.js";

const OrganizationCurrencyContext = createContext(DEFAULT_CURRENCY);

export const OrganizationCurrencyProvider = OrganizationCurrencyContext.Provider;

export function useOrganizationCurrency() {
  return useContext(OrganizationCurrencyContext);
}
