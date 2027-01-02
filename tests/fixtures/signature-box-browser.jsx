// The two places where a person draws a signature on the website, on fixture
// data. What a save hands over is kept on window.savedStrokes.
import { createRoot } from "react-dom/client";
import "../../src/sg-tokens.css";
import "../../src/styles.css";
import "../../src/popups.css";
import "../../src/components/busyControls.css";
import "../../src/lib/i18n/allLanguages.js";
import { FormFilingControls } from "../../src/components/FormFilingControls.jsx";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { t } from "../../src/lib/i18n.js";
import { FormsView } from "../../src/views/FormsView.jsx";

const query = new URLSearchParams(location.search);
const lang = query.get("lang");
const none = async () => null;
const keep = (strokes) => { window.savedStrokes = strokes; };

const form = (
  <FormFilingControls t={(key, vars) => t(lang, `forms.filing.${key}`, vars)} editable files={[]}
    onSaveSignature={async (strokes) => keep(strokes)} />
);
const cosign = (
  <FormsView data={{ member: { initials: "FM" }, forms: [], cosignRequests: [{ formId: "fixture-form", status: "invited", filerName: "Fixture Filer", summary: "Overtime", reviewDigest: "fixture" }] }}
    onProfile={none} onAssistant={none} onSaveDraft={none} onSubmit={none} onInviteCosigner={none} onWithdrawCosign={none}
    onRespondCosign={async (formId, accepted, strokes) => { keep(strokes); return { status: "accepted" }; }} />
);

createRoot(document.getElementById("root")).render(
  <LanguageProvider lang={lang}>
    <div className={`sg-app${innerWidth >= 1000 ? " sg-app--desktop" : ""}`} data-workspace-theme="union-ground" style={{ display: "block" }}>
      <main style={{ padding: 16 }}>{query.get("place") === "form" ? form : cosign}</main>
    </div>
  </LanguageProvider>,
);
