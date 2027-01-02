import { describe, expect, it } from "vitest";
import { duesStrings as enDues } from "../src/lib/i18n/locales/en/dues.js";
import { engagementStrings as enEngagement } from "../src/lib/i18n/locales/en/engagement.js";
import { knowledgeStrings as enKnowledge } from "../src/lib/i18n/locales/en/knowledge.js";
import { organizationAdminStrings as enOrganization } from "../src/lib/i18n/locales/en/organizationAdmin.js";
import { duesStrings as esDues } from "../src/lib/i18n/locales/es/dues.js";
import { engagementStrings as esEngagement } from "../src/lib/i18n/locales/es/engagement.js";
import { knowledgeStrings as esKnowledge } from "../src/lib/i18n/locales/es/knowledge.js";
import { organizationAdminStrings as esOrganization } from "../src/lib/i18n/locales/es/organizationAdmin.js";

// #15805: a Steward is appointed in a chapter. The server refuses a new
// organization-wide Steward (public.set_member_organization_role), so no
// sentence may send a Steward to an Admin for that role, or list it among the
// organization-wide roles somebody can ask for.
const en = { ...enDues, ...enEngagement, ...enKnowledge, ...enOrganization };
const es = { ...esDues, ...esEngagement, ...esKnowledge, ...esOrganization };

// Each sentence lists organization-wide roles.
const LISTS = [
  "engagement.roleLimited", "engagement.roleLimitedPage", "staffAuthoring.whoAddsOrganizationWide",
  "knowledge.catalogRecheckFailed", "pay.bargainingUnavailableTitle", "pay.bargainingUnavailableBody",
];
const FALSE_EN = /a Steward, Grievance|Stewards, Grievance|Stewards and chapter leaders|A committee member can|Ask your organization's Admin/u;
const FALSE_ES = /miembro del comité, líder de campaña, asesor\/a, administrador|Delegados\/as, Coordinador|Delegados\/as y líderes|Cualquier miembro del comité|Pide ayuda a quien es Administrador/u;

describe("advice about organization-wide roles", () => {
  it.each(LISTS)("%s names no organization-wide Steward, in English and Spanish", (key) => {
    expect(en[key]).toMatch(/organization-wide|whole organization/u);
    expect(en[key]).not.toMatch(FALSE_EN);
    expect(es[key]).toContain("toda la organización");
    expect(es[key]).not.toMatch(FALSE_ES);
  });

  it("tells a Steward in the engagement studio whom to ask, and that the role stays in one chapter", () => {
    for (const key of ["engagement.roleLimited", "engagement.roleLimitedPage"]) {
      expect(en[key]).toContain("An organization Admin gives these roles. A committee member role always covers one campaign. If you are a committee member, ask one of these people for what you need.");
      expect(es[key]).toContain("El rol de miembro del comité siempre cubre una sola campaña. Si tienes ese rol, pide lo que necesitas a una de estas personas.");
    }
  });
});
