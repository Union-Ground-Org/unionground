// Shared by the web catalogue and the native deadline helper. Keep this leaf
// free of catalogue imports so the native data service only loads this copy.
export const safetyFilingCopy = {
  en: {
    title: "Safety or health retaliation complaint",
    noPause: "A grievance or arbitration does not pause this deadline (29 CFR 1977.15(d)(3)).",
    otherIncidentReferral: "Ask your committee member promptly about the filing deadline and agency for the other safety incident.",
    routes: {
      osha_11c: "File with federal OSHA under section 11(c) of the OSH Act (29 U.S.C. 660(c)(2)).",
      ma_dls: "File with the Massachusetts Department of Labor Standards (DLS) under 454 CMR 25.07.",
    },
  },
  es: {
    title: "Denuncia por represalia por seguridad o salud",
    noPause: "Una queja formal o un arbitraje no detiene este plazo (29 CFR 1977.15(d)(3)).",
    otherIncidentReferral: "Consulta pronto con tu miembro del comité sobre el plazo y la agencia para el otro incidente de seguridad.",
    routes: {
      osha_11c: "Se presenta ante OSHA federal según la sección 11(c) de la Ley OSH (29 U.S.C. 660(c)(2)).",
      ma_dls: "Se presenta ante el Departamento de Normas Laborales de Massachusetts (DLS) según 454 CMR 25.07.",
    },
  },
};
