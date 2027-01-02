// #9595 unit 5 (D1-19): Settings, Member tools promised "a real person ...
// answers, usually within the hour" and its Message a Steward button opened
// an empty inbox, even when no steward was named for the reader. The panel now
// reads the same shared answer (stewardPresence) as the other member pages:
// with none, no-chapter or only-self it says who is missing, and an
// administrator who can open the admin desk is pointed at setup instead.
// Named, paused and unknown keep the message action.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { explicitHatAllowsView } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const NO_STEWARD = ["none", "no-chapter", "only-self"];
const MESSAGE_STATES = ["named", "paused", "unknown", null];

function hub({ presence, roles = [], hat = null, lang = "en", guard, memberHatOpensHeldPlanes = false }) {
  const onNavigate = vi.fn();
  const onAssistant = vi.fn();
  const canNavigateView = guard ?? (hat ? (view, path) => explicitHatAllowsView(hat, view, false, roles, true, path) : null);
  const { container } = render(
    <LanguageProvider lang={lang}>
      <SettingsView
        data={{ member: { initials: "IC" }, roles }}
        lang={lang}
        stewardPresence={presence}
        onNavigate={onNavigate}
        canNavigateView={canNavigateView}
        adminHatWorn={hat === "admin"}
        memberHatOpensHeldPlanes={memberHatOpensHeldPlanes}
        onAssistant={onAssistant}
        onProfile={vi.fn()}
      />
    </LanguageProvider>,
  );
  const cta = container.querySelector(".morehub-cta");
  return { onNavigate, onAssistant, cta };
}

describe("Settings, Worker tools with no steward named (#9595 D1-19)", () => {
  it.each(NO_STEWARD)("promises no reply and opens no inbox for a member when %s", (presence) => {
    const { cta } = hub({ presence });
    expect(within(cta).queryByRole("button")).toBeNull();
    expect(cta).not.toHaveTextContent(/within the hour/);
    expect(cta).not.toHaveTextContent(/real person/);
    expect(cta).toHaveAttribute("data-no-steward", presence);
  });

  it("says who is missing and who can name one, by state", () => {
    let { cta } = hub({ presence: "none" });
    expect(cta).toHaveTextContent("No committee member is named for your campaign yet.");
    expect(cta).toHaveTextContent("Your campaign Admin can name a committee member.");
    document.body.innerHTML = "";
    ({ cta } = hub({ presence: "no-chapter" }));
    expect(cta).toHaveTextContent("No committee member is named for you yet.");
    expect(cta).toHaveTextContent("Your organization's Admin can name a committee member.");
    document.body.innerHTML = "";
    ({ cta } = hub({ presence: "only-self", roles: ["steward"] }));
    expect(cta).toHaveTextContent("No other committee member is named for your campaign to contact.");
    expect(cta).toHaveTextContent("Your campaign Admin can name another committee member.");
  });

  it("points an administrator with no chapter to chapter setup", () => {
    const { cta, onNavigate } = hub({ presence: "no-chapter", roles: ["admin"], hat: "admin" });
    expect(cta).toHaveTextContent("You hold the Admin role, so you can name one in setup.");
    fireEvent.click(within(cta).getByRole("button", { name: "Set up campaigns and committee members" }));
    expect(onNavigate).toHaveBeenCalledWith("admin", "/m/admin/setup-review");
  });

  it.each([
    ["none", "en", "Name a committee member"],
    ["only-self", "en", "Name a committee member"],
    ["none", "es", "Nombrar a alguien como miembro del comité"],
  ])("opens the chapter record for an administrator with %s in %s", (presence, lang, label) => {
    const { cta, onNavigate } = hub({ presence, lang, roles: ["admin", "steward"], hat: "admin" });
    fireEvent.click(within(cta).getByRole("button", { name: label }));
    expect(onNavigate).toHaveBeenCalledWith("hub", "/m/organize/record");
  });

  it("withholds the chapter action under Member even when that account holds Admin", () => {
    const { cta } = hub({ presence: "none", roles: ["admin"], hat: "member", memberHatOpensHeldPlanes: true });
    expect(within(cta).queryByRole("button")).toBeNull();
    expect(cta).toHaveTextContent("Your campaign Admin can name a committee member.");
  });

  it("keeps no-campaign setup available to a Member who can enter a held Admin desk", () => {
    const { cta, onNavigate } = hub({ presence: "no-chapter", roles: ["admin"], hat: "member", memberHatOpensHeldPlanes: true });
    fireEvent.click(within(cta).getByRole("button", { name: "Set up campaigns and committee members" }));
    expect(onNavigate).toHaveBeenCalledWith("admin", "/m/admin/setup-review");
  });

  it("withholds the action when the shell refuses the campaign record", () => {
    const guard = vi.fn((view, path) => view !== "hub" || path !== "/m/organize/record");
    const { cta, onNavigate } = hub({ presence: "none", roles: ["admin"], hat: "admin", guard });
    expect(guard).toHaveBeenCalledWith("hub", "/m/organize/record");
    expect(within(cta).queryByRole("button")).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("opens the chapter record for an administrator when no shell guard is supplied", () => {
    const { cta, onNavigate } = hub({ presence: "none", roles: ["admin"] });
    fireEvent.click(within(cta).getByRole("button", { name: "Name a committee member" }));
    expect(onNavigate).toHaveBeenCalledWith("hub", "/m/organize/record");
  });

  it("never offers the setup step to a reader without the administrator role", () => {
    const { cta } = hub({ presence: "no-chapter", roles: ["steward"], guard: () => true, memberHatOpensHeldPlanes: true });
    expect(within(cta).queryByRole("button")).toBeNull();
  });

  it("speaks Spanish too", () => {
    let { cta } = hub({ presence: "none", lang: "es" });
    expect(cta).toHaveTextContent("Todavía no se ha nombrado a nadie como miembro del comité para tu campaña.");
    expect(cta).not.toHaveTextContent(/menos de una hora/);
    document.body.innerHTML = "";
    ({ cta } = hub({ presence: "no-chapter", roles: ["admin"], hat: "admin", lang: "es" }));
    expect(within(cta).getByRole("button", { name: "Configurar campañas y miembros del comité" })).toBeInTheDocument();
  });
});

describe.each([
  {
    lang: "en",
    chapter: "My campaign",
    search: "Search",
    compass: "Union Ground Guide",
    message: "Open Messages to ask a committee member for help.",
    messageButton: "Message a committee member",
  },
  {
    lang: "es",
    chapter: "Mi campaña",
    search: "Buscar",
    compass: "Union Ground Guide",
    message: "Abre Mensajes para pedir ayuda a tu miembro del comité.",
    messageButton: "Escribe a tu miembro del comité",
  },
])("Settings, Member tools copy in $lang (#10008)", ({ lang, chapter, search, compass, message, messageButton }) => {
  it.each([
    { name: chapter, view: "hub", path: "/m/organize" },
    { name: search, view: "search", path: "/m/search" },
  ])("uses the rail label on the tile for $path", ({ name, view, path }) => {
    const { onNavigate } = hub({ presence: "named", hat: "member", lang });
    fireEvent.click(screen.getByText(name, { selector: ".morehub-row__label" }));
    expect(onNavigate).toHaveBeenCalledWith(view, path);
  });

  it.each(MESSAGE_STATES)("explains how to ask for help and opens Messages when %s", (presence) => {
    const { cta, onNavigate } = hub({ presence, hat: "member", lang });
    expect(within(cta).getByText(message)).toBeVisible();
    expect(cta).not.toHaveAttribute("data-no-steward");
    fireEvent.click(within(cta).getByRole("button", { name: messageButton }));
    expect(onNavigate).toHaveBeenCalledWith("messages", "/m/messages");
  });
});

describe("Settings, Member tools steward presence", () => {
  it("is wired to the shell's one answer at the mount", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    const mount = app.split("\n").find((line) => line.includes("settings: <SettingsView"));
    expect(mount).toContain("stewardPresence={memberStewardPresence}");
  });
});
