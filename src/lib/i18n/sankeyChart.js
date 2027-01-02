// The Sankey chart's words, split out of the src/lib/i18n.js barrel like ./sourceLine.js so the
// website's chart and apps/mobile's chart read one register. This file is the
// ONLY declaration of every `sankeyChart.` key. It is not spread into the
// barrel: only the chart and its card read these words, through sankeyChartT,
// so they add nothing to the first download.
import { lookup } from "./runtime.js";

const sankeyChartCatalogue = {
  en: {
    "sankeyChart.kind": "Sankey chart",
    "sankeyChart.chartType": "Chart type",
    "sankeyChart.kindTable": "Table",
    "sankeyChart.kindSankey": "Sankey",
    "sankeyChart.count": "Count",
    "sankeyChart.hidden": "Hidden",
    "sankeyChart.hiddenReason": "Hidden: this flow has fewer than {floor}, to protect a small group.",
    "sankeyChart.allHidden": "Every flow has fewer than {floor}, so each is hidden to protect a small group.",
    "sankeyChart.withheld": "This chart is hidden: a group has fewer than {floor}, and showing the others would let its number be worked out from the totals.",
    "sankeyChart.empty": "Nothing to show yet.",
    "sankeyChart.loading": "Loading the chart",
    "sankeyChart.error": "This chart could not be loaded.",
    "sankeyChart.retry": "Try again",
    "sankeyChart.oneFlow": "1 flow",
    "sankeyChart.flows": "{count} flows",
    "sankeyChart.oneGroup": "1 group",
    "sankeyChart.groups": "{count} groups",
    "sankeyChart.summary": "{flows} from {from} to {to}.",
    "sankeyChart.largest": "Largest: {from} to {to}, {value}.",
    "sankeyChart.flow": "{from} to {to}",
    "sankeyChart.caseStatus.title": "Where the issues in each topic stand",
    "sankeyChart.caseStatus.from": "Issue",
    "sankeyChart.caseStatus.to": "Status",
    "sankeyChart.status.active": "Active",
    "sankeyChart.status.resolved": "Resolved",
  },
  es: {
    "sankeyChart.kind": "Diagrama de Sankey",
    "sankeyChart.chartType": "Tipo de gráfico",
    "sankeyChart.kindTable": "Tabla",
    "sankeyChart.kindSankey": "Diagrama de Sankey",
    "sankeyChart.count": "Cantidad",
    "sankeyChart.hidden": "Oculto",
    "sankeyChart.hiddenReason": "Oculto: este flujo tiene menos de {floor}, para proteger a un grupo pequeño.",
    "sankeyChart.allHidden": "Cada flujo tiene menos de {floor}, así que todos están ocultos para proteger a grupos pequeños.",
    "sankeyChart.withheld": "Este gráfico está oculto: un grupo tiene menos de {floor}, y mostrar los demás permitiría calcular su número a partir de los totales.",
    "sankeyChart.empty": "Todavía no hay nada que mostrar.",
    "sankeyChart.loading": "Cargando el gráfico",
    "sankeyChart.error": "No se pudo cargar este gráfico.",
    "sankeyChart.retry": "Intentar de nuevo",
    "sankeyChart.oneFlow": "1 flujo",
    "sankeyChart.flows": "{count} flujos",
    "sankeyChart.oneGroup": "1 grupo",
    "sankeyChart.groups": "{count} grupos",
    "sankeyChart.summary": "{flows} de {from} a {to}.",
    "sankeyChart.largest": "El mayor: de {from} a {to}, {value}.",
    "sankeyChart.flow": "De {from} a {to}",
    "sankeyChart.caseStatus.title": "En qué estado están los asuntos de cada tema",
    "sankeyChart.caseStatus.from": "Tema",
    "sankeyChart.caseStatus.to": "Estado",
    "sankeyChart.status.active": "Activo",
    "sankeyChart.status.resolved": "Resuelto",
  },
};

export function sankeyChartT(lang, key, vars) {
  return lookup(sankeyChartCatalogue, lang === "es" ? "es" : "en", key, vars);
}
