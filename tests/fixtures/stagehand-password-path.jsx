// Signed-out proof fixture: the real form, a controllable provider reply and
// no account, credentials, remote requests or sign-in action.
import { createRoot } from "react-dom/client";
import { AuthScreen } from "../../src/components/AuthScreen.jsx";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { loadLanguage } from "../../src/lib/i18n.js";

const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
const providers = new Promise((resolve) => {
  globalThis.releaseProofProviders = () => resolve(new Response(JSON.stringify({
    providers: { google: true }, released: { google: true, apple: false, sso: false },
  })));
});
globalThis.fetch = (url) => String(url).includes("auth-signin-options")
  ? providers
  : Promise.resolve(new Response("{}"));
const client = { auth: { signInWithOAuth: () => { throw new Error("The proof must never sign in"); } } };
await loadLanguage(lang);
createRoot(document.getElementById("root")).render(
  <LanguageProvider lang={lang}><AuthScreen client={client} lang={lang} /></LanguageProvider>,
);
