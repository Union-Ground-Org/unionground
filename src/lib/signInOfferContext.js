import { createContext } from "react";

// The banner an open window shows at its top while a refused read has offered
// the password or passkey sign-in. A window makes the page behind it inert,
// the shell's own banner included, so the offer has to be inside it too.
export const SignInOfferContext = createContext(null);
