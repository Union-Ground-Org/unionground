import { createContext } from "react";

// Opening one's own item from My work is an exception for that page alone.
// Its nested links still follow the desk rule, including in a case dialog.
export const MyWorkLinkAccess = createContext(null);
