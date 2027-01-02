// A screen that shows or takes the organization's
// money renders only once its currency is known. When the member
// configuration read failed, an amount's scale is unknown (cents or whole
// yen), so the screen says so instead of guessing US dollars.
import { StateBlock } from "./Primitives.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { useOrganizationCurrency } from "../lib/organizationCurrency.js";

export function OrganizationCurrencyRequired({ children, headingLevel = 2 }) {
  const currency = useOrganizationCurrency();
  const { t } = useLang();
  if (currency) return children;
  return (
    <StateBlock
      kind="unavailable"
      headingLevel={headingLevel}
      title={t("settings.organizationCurrency.unavailableTitle")}
      body={t("settings.organizationCurrency.unavailableBody")}
    />
  );
}
