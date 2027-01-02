import { useMemo } from "react";
import { IntegrationControlPlane } from "../features/integrations/IntegrationControlPlane.jsx";
import { GoogleActivationsPanel } from "../features/integrations/GoogleActivationsPanel.jsx";
import {
  createSupabaseIntegrationStore,
  createUnsetIntegrationStore,
  useMi1ScopedActor,
} from "../lib/mi1FeatureWiring.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { PageHeader } from "../components/PageHeader.jsx";
import "./fern-operations-tools.css";
import "./integrationsButtons.css";

const unsetStore = createUnsetIntegrationStore();

export function IntegrationsView({ actor, client = null, store = null, embedded = false }) {
  const { t } = useLang();
  const scopedActor = useMi1ScopedActor(client, actor);
  const clientStore = useMemo(() => client ? createSupabaseIntegrationStore(client) : unsetStore, [client]);
  const effectiveStore = store || clientStore;
  const oauthNotice = useMemo(() => {
    if (typeof window === "undefined") return "";
    const status = new URLSearchParams(window.location.search).get("constant_contact");
    if (status === "denied") return t("integrations.constantContactCanceled");
    if (status === "error") return t("integrations.constantContactError");
    return "";
  }, [t]);
  const notice = oauthNotice || (effectiveStore.persistenceKind === "unset" ? t("integrations.unsetNotice") : "");
  return (
    <div className={embedded ? "fern-operations-tool" : "screen fern-operations-tool"} data-mi1-surface="integrations">
      <PageHeader title={t("integrations.title")} purpose={t("integrations.sub")} />
      <IntegrationControlPlane
        store={effectiveStore}
        actor={scopedActor}
        notice={notice}
        noticeRole={oauthNotice ? "alert" : "status"}
        // Tooling ledger 438: one panel per person and organization, so a
        // switch reads the new organization's Google status and the earlier
        // organization's late answer lands in a panel that is gone.
        googleActivations={client ? <GoogleActivationsPanel key={`${scopedActor?.userId ?? ""}:${scopedActor?.organizationId ?? ""}`} client={client} /> : null}
      />
    </div>
  );
}
