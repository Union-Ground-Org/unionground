import { createContext, useContext } from "react";

// The notice somebody opened last: `{ id, path }`, with a new id for each
// opening, or null. Opening a notice of the page already shown changes no
// address, so that page listens here and reads again.
export const NotificationOpenContext = createContext(null);

/** A number that changes each time a notice of exactly this page is opened; 0 before that. */
export function useNotificationOpened(path) {
  const intent = useContext(NotificationOpenContext);
  return intent?.path === path ? intent.id : 0;
}
