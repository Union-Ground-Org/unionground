import { createContext, createElement, useMemo } from "react";

// What a chart shared in a message needs to be read again for the person
// looking at it: { client, hat, scope }. Null where no live chart can be read,
// as in the fictional demo or while a session waits for its second step.
export const SharedChartContext = createContext(null);

export function SharedChartProvider({ client, hat, scope, children }) {
  const value = useMemo(() => (client ? { client, hat, scope } : null), [client, hat, scope]);
  return createElement(SharedChartContext.Provider, { value }, children);
}
