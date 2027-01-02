// REQ-UG-SIGNUP-UNION-CATALOG-PICKER-20261109 (#7670): the first
// organization screen finds the creator's union and local in the union
// catalog, offers the local-wide organization with its reservation warning and
// the local's chapters, prefills an editable name, and keeps typing a name as
// the fallback. A pick grants nothing: the create call carries only the name.
// A picked chapter rides through the Security section's two-step detour into
// setup's build-a-chapter draft (the mounted route is pinned in
// tests/admin-security-return-route.test.jsx).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateOrganizationGate } from "../src/features/openSignup/CreateOrganizationGate.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { createdOrganizationNextHref } from "../src/lib/openSignup.js";
import { adminSetupPathFromSearch } from "../src/lib/setupSecurityReturn.js";
import { unionBuildContext } from "../src/features/orgSetup/UnionBuildPlacement.jsx";
import axe from "axe-core";

// Directory keys, not secrets: numeric catalog keys keep the secret scan quiet.
const LOCAL = { key: "olms-900000012", name: "Riverbend Public Workers Local 12", level: "local", city: "Riverbend", state: "OR", designation: "LU", localNumber: "12" };
const TWIN = { ...LOCAL, key: "olms-900000112", localNumber: "112" };
const PROFILE = {
  found: true,
  organization: { key: LOCAL.key, name: LOCAL.name, level: "local" },
  subunits: [
    { key: "unit-northside", name: "Northside Transit Campaign", kind: "chapter" },
    { key: "unit-eastgate", name: "Eastgate Library Unit", kind: "unit" },
    { key: "unit-organizing", name: "Organizing Committee", kind: "committee" },
  ],
  children: [],
};
const CREATED = { status: "created", organizationId: "20000000-0000-4000-8000-000000000001", chapterId: "c-0123456789", slug: "u-0123456789", idempotent: false };

function catalogClient({ live = true, rows = [LOCAL], profileFailures = 0, searchFails = false } = {}) {
  let failures = profileFailures;
  return {
    rpc: vi.fn(async (name) => {
      if (name === "get_union_catalog_status") return { data: live ? { available: true, dataAsOf: "2026-11-01", releasedOn: "2026-11-01" } : { available: false }, error: null };
      if (name === "search_union_catalog") return searchFails ? { data: null, error: { code: "57014", message: "timeout" } } : { data: { rows, total: rows.length }, error: null };
      if (name === "get_union_catalog_profile") {
        if (failures > 0) { failures -= 1; return { data: null, error: { code: "08006", message: "connection failure" } }; }
        return { data: PROFILE, error: null };
      }
      if (name === "create_my_organization") return { data: CREATED, error: null };
      return { data: null, error: { message: "unexpected" } };
    }),
  };
}

function renderGate({ lang = "en", client = catalogClient(), onCreated = vi.fn() } = {}) {
  const view = render(
    <LanguageProvider lang={lang}>
      <CreateOrganizationGate client={client} onCreated={onCreated} onSignOut={vi.fn()} />
    </LanguageProvider>,
  );
  return { ...view, client, onCreated };
}

const nameInput = (container) => container.querySelector('input[name="organizationName"]');

async function findLocal(container, query = "Riverbend") {
  fireEvent.change(container.querySelector('input[name="unionSearch"]'), { target: { value: query } });
  fireEvent.submit(container.querySelector('form[role="search"]'));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("picking the union and local when creating an organization", () => {
  // #9927 (carved from #8435): the catalog Search button was natively disabled while its
  // own search ran, so a keyboard user who pressed it lost focus to the page.
  it("keeps focus on Search while the catalog search runs, and a second press searches nothing", async () => {
    const { container, client } = renderGate();
    fireEvent.change(container.querySelector('input[name="unionSearch"]'), { target: { value: "Riverbend" } });
    await expectHeldWriteFocus(client.rpc, screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(LOCAL.name, { exact: false })).toBeInTheDocument();
  });

  it.each([
    ["en", "Search", "Type at least 2 characters to search."],
    ["es", "Buscar", "Escribe al menos 2 caracteres para buscar."],
  ])("explains the one-character search minimum in %s", async (lang, label, rule) => {
    const { client } = renderGate({ lang });
    const input = screen.getByRole("searchbox");
    const button = screen.getByRole("button", { name: label });
    const status = screen.getByText(rule);
    expect(status).toHaveAttribute("aria-live", "polite");
    fireEvent.change(input, { target: { value: " 9 " } });
    expect(input).toHaveAccessibleDescription(rule);
    // Ledger 841: Search stays pressable, and each refused press or Enter says the minimum again.
    expect(button).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.submit(screen.getByRole("search"));
    const first = screen.getByRole("alert");
    expect(first).toHaveTextContent(rule);
    fireEvent.click(button);
    const second = screen.getByRole("alert");
    expect(second).toHaveTextContent(rule);
    expect(second).not.toBe(first);
    expect(client.rpc).not.toHaveBeenCalled();

    // Typing back to the refused query is not a press: no alert (#12695).
    fireEvent.change(input, { target: { value: " 9" } });
    fireEvent.change(input, { target: { value: " 9 " } });
    expect(screen.getByText(rule)).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(input, { target: { value: " 90 " } });
    expect(screen.queryByText(rule)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ })).toBeVisible();
    expect(client.rpc).toHaveBeenCalledWith("search_union_catalog", expect.objectContaining({ p_query: "90" }));
  });

  // Ledger 1188: a refusal ends when its rule line leaves the screen, so
  // coming back to the search after picking a local raises no alert.
  it("raises no alert for an old refusal when the search comes back after a local was picked", async () => {
    const { container } = renderGate();
    await findLocal(container);
    const row = await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ });
    fireEvent.change(container.querySelector('input[name="unionSearch"]'), { target: { value: " 9 " } });
    fireEvent.submit(container.querySelector('form[role="search"]'));
    expect(screen.getByRole("alert")).toHaveTextContent("Type at least 2 characters to search.");
    fireEvent.click(row);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a different union" }));
    expect(container.querySelector('input[name="unionSearch"]').value).toBe(" 9 ");
    expect(screen.getByText("Type at least 2 characters to search.")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Ledger 841: once the organization is created the search is closed, and a
  // press on Search says why instead of doing nothing.
  it("says why Search is blocked once the organization is created", async () => {
    const { container, onCreated } = renderGate();
    fireEvent.change(nameInput(container), { target: { value: "Riverbend Workers Union" } });
    fireEvent.submit(container.querySelector('form:not([role="search"])'));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const button = screen.getByRole("button", { name: "Search" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Organization created. Next, set up two-step sign-in.");
    fireEvent.click(button);
    expect(screen.getAllByRole("alert").map((node) => node.textContent)).toContain("Organization created. Next, set up two-step sign-in.");
  });

  // The first answer was lost and the pick changed after it (#15961): the
  // organization is the first one, set up under the local on the screen.
  it.each([["picked since", false], ["taken away since", true]])("goes on with the organization that exists as the screen shows it, the local %s", async (_name, first) => {
    const client = catalogClient();
    const answers = [() => { throw new TypeError("Failed to fetch"); }, () => ({ data: null, error: { code: "22023", message: "organization membership exists" } }), () => ({ data: { ...CREATED, idempotent: true }, error: null })];
    const read = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, args) => (name === "create_my_organization" ? answers.shift()() : read(name, args)));
    const { container, onCreated } = renderGate({ client });
    const create = () => fireEvent.submit(container.querySelector('form:not([role="search"])'));
    const pick = async () => {
      await findLocal(container);
      fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
      fireEvent.click(await screen.findByRole("radio", { name: /^All of Riverbend/ }));
    };
    if (first) await pick(); else fireEvent.change(nameInput(container), { target: { value: "First Local" } });
    create();
    await screen.findByRole("alert");
    if (first) {
      fireEvent.click(screen.getByRole("button", { name: "Choose a different union" }));
      fireEvent.change(nameInput(container), { target: { value: "Our Own Name" } });
    } else await pick();
    create();
    fireEvent.click(await screen.findByRole("button", { name: "Go on with this organization" }));
    expect(onCreated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "created" }), first ? null : { unionKey: LOCAL.key, scope: "local_wide" });
  });

  it("offers the local-wide organization with its reservation warning and prefills the local's name", async () => {
    const { container, client, onCreated } = renderGate();
    await findLocal(container);
    // The search result is announced in a polite live region.
    expect(await screen.findByText("1 match. Choose your local below.")).toHaveAttribute("aria-live", "polite");
    fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    const localWide = await screen.findByRole("radio", { name: "All of Riverbend Public Workers Local 12 (the local-wide organization)" });
    expect(localWide).toHaveAccessibleDescription("Reserved for the official local. Choosing it does not make your organization the local: it becomes official only after verification.");
    fireEvent.click(localWide);
    expect(nameInput(container).value).toBe(LOCAL.name);
    expect(screen.getByText("We filled in the name from your choice. You can change it.")).toBeInTheDocument();
    fireEvent.submit(container.querySelector('form:not([role="search"])'));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ status: "created" }), { unionKey: LOCAL.key, scope: "local_wide" }));
    // A pick grants nothing: the create call carries only the name and its key.
    expect(client.rpc).toHaveBeenCalledWith("create_my_organization", { p_name: LOCAL.name, p_idempotency_key: expect.any(String) });
    // This edition omits the catalogue verification workspace, so the choice
    // returns to the ordinary setup handoff.
    expect(createdOrganizationNextHref({ unionKey: LOCAL.key, scope: "local_wide" }))
      .toBe("/m/settings?next=setup-review");
    // Only a real catalog key rides along.
    expect(createdOrganizationNextHref({ unionKey: "../admin", scope: "chapter" })).toBe("/m/settings?next=setup-review");
    expect(createdOrganizationNextHref({ scope: "chapter" })).toBe("/m/settings?next=setup-review");
  });

  it("lists the local's campaigns, prefills an editable name and hands the local to the build-a-chapter draft", async () => {
    const { container, onCreated } = renderGate();
    await findLocal(container);
    fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    const chapters = await screen.findByRole("group", { name: "One campaign of Riverbend Public Workers Local 12" });
    // Chapters and units only; a committee is not a chapter to represent.
    expect(within(chapters).getAllByRole("radio").map((radio) => radio.labels[0].textContent)).toEqual([
      "Eastgate Library Unit", "Northside Transit Campaign", "Another campaign of Riverbend Public Workers Local 12 (type its name below)",
    ]);
    fireEvent.click(within(chapters).getByRole("radio", { name: "Northside Transit Campaign" }));
    expect(nameInput(container).value).toBe("Northside Transit Campaign");
    fireEvent.change(nameInput(container), { target: { value: "Northside Transit Workers" } });
    fireEvent.submit(container.querySelector('form:not([role="search"])'));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const placement = onCreated.mock.calls[0][1];
    expect(placement).toEqual({ unionKey: LOCAL.key, scope: "chapter" });

    // Through the Security section's two-step detour into setup's build-a-chapter context.
    const next = createdOrganizationNextHref(placement);
    expect(next).toBe(`/m/settings/security?setupReturnTo=${encodeURIComponent(`/m/admin/setup-review?union=${LOCAL.key}&build=chapter`)}`);
    const resumed = adminSetupPathFromSearch(new URL(next, "http://localhost").search);
    expect(resumed).toBe(`/m/admin/setup-review?union=${LOCAL.key}&build=chapter`);
    expect(unionBuildContext(new URL(resumed, "http://localhost").search)).toEqual({ key: LOCAL.key });
  });

  it("keeps the local for a campaign the directory does not list", async () => {
    const { container, onCreated } = renderGate();
    await findLocal(container);
    fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Another campaign of Riverbend Public Workers Local 12 (type its name below)" }));
    expect(nameInput(container).value).toBe("");
    fireEvent.change(nameInput(container), { target: { value: "Westfield Maintenance Campaign" } });
    fireEvent.submit(container.querySelector('form:not([role="search"])'));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ status: "created" }), { unionKey: LOCAL.key, scope: "chapter" }));
  });


  it("keeps typing a name as the fallback when the directory has no match or is unavailable", async () => {
    for (const client of [catalogClient({ rows: [] }), catalogClient({ live: false })]) {
      const { container, onCreated } = renderGate({ client });
      await findLocal(container, "Unlisted Workers");
      expect(await screen.findByText(/Type your organization's name below/)).toHaveAttribute("aria-live", "polite");
      fireEvent.change(nameInput(container), { target: { value: "Unlisted Workers Association" } });
      fireEvent.submit(container.querySelector('form:not([role="search"])'));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ status: "created" }), null));
      expect(createdOrganizationNextHref(null)).toBe("/m/settings?next=setup-review");
      cleanup();
    }
  });

  it("lists locals only, tells a failed search from no match, and moves focus with the view", async () => {
    const NATIONAL = { key: "olms-900000001", name: "Riverbend Public Workers National Union", level: "national" };
    const { container } = renderGate({ client: catalogClient({ rows: [NATIONAL, LOCAL] }) });
    await findLocal(container);
    expect(await screen.findByText("1 match. Choose your local below.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /National Union/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    await waitFor(() => expect(document.activeElement).toHaveTextContent("What does your organization represent in Riverbend Public Workers Local 12?"));
    fireEvent.click(screen.getByRole("button", { name: "Choose a different union" }));
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector('input[name="unionSearch"]')));
    cleanup();
    const failed = renderGate({ client: catalogClient({ searchFails: true }) });
    await findLocal(failed.container);
    expect(await screen.findByText("The search didn't finish. Search again, or type your organization's name below.")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByText(/No match in the directory/)).toBeNull();
    // Bounds count characters: two emoji are two characters, not four code units.
    fireEvent.change(failed.container.querySelector('input[name="unionSearch"]'), { target: { value: "\u{1F91D}" } });
    expect(screen.getByText("Type at least 2 characters to search.")).toBeInTheDocument();
    fireEvent.change(failed.container.querySelector('input[name="unionSearch"]'), { target: { value: "\u{1F91D}\u{1F91D}" } });
    expect(screen.queryByText("Type at least 2 characters to search.")).toBeNull();
    expect(screen.getByRole("button", { name: "Search" })).toBeEnabled();
  });

  it("lets the creator choose a different union, and says it all in Spanish", async () => {
    const { container } = renderGate({ lang: "es" });
    await findLocal(container);
    fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    const localWide = await screen.findByRole("radio", { name: "Todo Riverbend Public Workers Local 12 (la organización de todo el local)" });
    expect(localWide).toHaveAccessibleDescription(/Reservada para el local oficial/);
    fireEvent.click(screen.getByRole("button", { name: "Elegir otro sindicato" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Sindicato o local" })).toBeInTheDocument();
  });


const carriers = Array.from({ length: 60 }, (_, index) => ({
      key: `olms-${800000001 + index}`, name: `Letter Carriers Branch ${index + 1}`, level: "local", localNumber: String(index + 1),
      city: index === 32 ? "Kokomo" : "Springfield", state: index === 32 ? "IN" : "IL",
    }));
function pagedClient(hits, { failPages = [] } = {}) {
      const failures = [...failPages];
      const client = catalogClient();
      const answer = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => {
        if (name !== "search_union_catalog") return answer(name, args);
        const failing = failures.indexOf(args.p_page);
        if (failing >= 0) {
          failures.splice(failing, 1);
          return { data: null, error: { code: "57014", message: "timeout" } };
        }
        const all = hits(args).filter((row) => !args.p_state || row.state === args.p_state);
        const end = args.p_page * 25;
        return { data: { rows: all.slice(end - 25, end), total: all.length, totalCapped: false, hasNext: end < all.length }, error: null };
      });
      return client;
    }
const searches = (client) => client.rpc.mock.calls.filter(([name]) => name === "search_union_catalog").map(([, args]) => args);
const kokomo = { ...carriers[0], key: "olms-800000533", name: "Letter Carriers Branch 533", localNumber: "533", city: "Kokomo", state: "IN" };
const byWords = ({ p_query: words }) => {
      const number = /\blocal (\d+)/i.exec(words)?.[1];
      const text = words.replace(/\blocal \d+/i, "").trim().toLowerCase();
      return (number ? [...carriers, kokomo] : carriers).filter((row) => (!number || row.localNumber === number)
        && [row.name, row.city].some((field) => field.toLowerCase().includes(text)));
    };
const listed = (label) => within(screen.getByRole("list", { name: label })).getAllByRole("listitem");
    it.each([
      ["en", "Matching unions and locals", "Show more", (count) => `Showing the first ${count}. Not listed? Search for its number and city, for example Local 533 Kokomo.`, "60 matches. Choose your local below."],
      ["es", "Sindicatos y locales que coinciden", "Mostrar más", (count) => `Se muestran los primeros ${count}. ¿No aparece? Busca por su número y ciudad, por ejemplo: Local 533 Kokomo.`, "60 coincidencias. Elige tu local abajo."],
    ])("says so, reads on and keeps the keyboard's place (%s)", async (lang, list, button, sentence, all) => {
      const client = pagedClient(byWords);
      const { container } = renderGate({ lang, client });
      await findLocal(container, "letter carriers");
      // Announced politely, in place of a count of what happens to be shown.
      const status = await screen.findByText(sentence(25));
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(listed(list)).toHaveLength(25);

      // Words typed since belong to the next search, not to this one's Show more.
      fireEvent.change(container.querySelector('input[name="unionSearch"]'), { target: { value: "something else" } });
      const more = screen.getByRole("button", { name: button });
      more.focus();
      fireEvent.click(more);
      await waitFor(() => expect(status).toHaveTextContent(sentence(50)));
      expect(listed(list)).toHaveLength(50);
      expect(screen.getByRole("button", { name: button })).toHaveFocus();

      fireEvent.click(screen.getByRole("button", { name: button }));
      await waitFor(() => expect(status).toHaveTextContent(all));
      expect(listed(list)).toHaveLength(60);
      expect(screen.queryByRole("button", { name: button })).toBeNull();
      expect(status).toHaveFocus();
      expect(searches(client).map((args) => [args.p_query, args.p_page])).toEqual([["letter carriers", 1], ["letter carriers", 2], ["letter carriers", 3]]);
    });

    // Safari leaves a pressed button without focus; the page must not jump to the status line.
    it("moves no focus after a press that never focused the button", async () => {
      const { container } = renderGate({ client: pagedClient(byWords) });
      await findLocal(container, "letter carriers");
      for (const next of ["Showing the first 50. Not listed? Search for its number and city, for example Local 533 Kokomo.", "60 matches. Choose your local below."]) {
        fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
        expect(await screen.findByText(next)).toBeInTheDocument();
        expect(document.body).toHaveFocus();
      }
    });

    it.each([
      ["en", /for example (.+)\.$/, "1 match. Choose your local below."],
      ["es", /por ejemplo: (.+)\.$/, "1 coincidencia. Elige tu local abajo."],
    ])("finds the local with the search its sentence names (%s)", async (lang, example, one) => {
      const { container } = renderGate({ lang, client: pagedClient(byWords) });
      await findLocal(container, "letter carriers");
      await waitFor(() => expect(container.querySelector(".create-org-picker__status").textContent).toMatch(example));
      await findLocal(container, example.exec(container.querySelector(".create-org-picker__status").textContent)[1]);
      expect(await screen.findByText(one)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Letter Carriers Branch 533.*Kokomo, IN/ })).toBeVisible();
      expect(container.querySelectorAll(".create-org-picker__results li")).toHaveLength(1);
    });

    it.each([["en", "State", "All states"], ["es", "Estado", "Todos los estados"]])("narrows the list to a state (%s)", async (lang, label, any) => {
      const client = pagedClient(byWords);
      const { container } = renderGate({ lang, client });
      const states = screen.getByRole("combobox", { name: label });
      expect(within(states).getAllByRole("option")[0]).toHaveTextContent(any);
      fireEvent.change(states, { target: { value: "IN" } });
      await findLocal(container, "letter carriers");
      expect(await screen.findByRole("button", { name: /Letter Carriers Branch 33.*Kokomo, IN/ })).toBeVisible();
      expect(container.querySelectorAll(".create-org-picker__results li")).toHaveLength(1);
      expect(searches(client)).toEqual([expect.objectContaining({ p_query: "letter carriers", p_state: "IN", p_page: 1 })]);
    });

const NATIONALS = Array.from({ length: 25 }, (_, index) => ({ key: `olms-${700000001 + index}`, name: `Council ${index + 1}`, level: "national" }));
    it("reads past pages with no local, and never calls an unfinished search no match", async () => {
      const oneBehind = renderGate({ client: pagedClient(() => [...NATIONALS, LOCAL]) });
      await findLocal(oneBehind.container, "council");
      expect(await screen.findByText("1 match. Choose your local below.")).toBeInTheDocument();
      cleanup();

      const many = Array.from({ length: 5 }, (_, page) => NATIONALS.map((row, index) => ({ ...row, key: `olms-${600000001 + page * 25 + index}` }))).flat();
      const { container } = renderGate({ client: pagedClient(() => [...many, LOCAL]) });
      await findLocal(container, "council");
      expect(await screen.findByText("No local among the first 100 entries. Search for its number and city, for example Local 533 Kokomo.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Show more" }));
      expect(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ })).toBeVisible();
      cleanup();

      const none = renderGate({ client: pagedClient(() => many) });
      await findLocal(none.container, "council");
      fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
      expect(await screen.findByText("No match in the directory. Type your organization's name below.")).toBeInTheDocument();
    });

    // The directory lists its own entries before the ones it only knows from filings,
    // so a long search can end in pages with nothing to pick.
    it.each([
      ["en", "Show more", (count) => `No more locals among the first ${count} entries. Show more reads on, or search for its number and city, for example Local 533 Kokomo.`],
      ["es", "Mostrar más", (count) => `No hay más locales entre los primeros ${count} resultados. Pulsa Mostrar más para seguir, o busca por su número y ciudad, por ejemplo: Local 533 Kokomo.`],
    ])("says when a press finds no further local, and keeps the list (%s)", async (lang, button, sentence) => {
      const filings = Array.from({ length: 230 }, (_, index) => ({ key: `olms-${500000001 + index}`, name: `Filed Council ${index + 1}`, level: "national" }));
      const { container } = renderGate({ lang, client: pagedClient(() => [...carriers.slice(0, 25), ...filings]) });
      await findLocal(container, "letter carriers");
      const more = await screen.findByRole("button", { name: button });
      more.focus();
      fireEvent.click(more);
      expect(await screen.findByText(sentence(125))).toHaveAttribute("aria-live", "polite");
      expect(container.querySelectorAll(".create-org-picker__results li")).toHaveLength(25);
      expect(more).toHaveFocus();
      fireEvent.click(more);
      expect(await screen.findByText(sentence(225))).toBeInTheDocument();
    });

    it("never says no match while entries past the limit were not read", async () => {
      const client = pagedClient(() => NATIONALS);
      const answer = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => {
        const result = await answer(name, args);
        if (name === "search_union_catalog") Object.assign(result.data, { total: 1000, totalCapped: true, hasNext: args.p_page < 8, rows: NATIONALS });
        return result;
      });
      const { container } = renderGate({ client });
      await findLocal(container, "council");
      fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
      expect(await screen.findByText(/^No local among the first 200 entries\./)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    });

    // #16311: at the 1,000-entry limit with locals listed, the last page takes
    // Show more away, so the status line must never tell the user to press it.
    it.each([
      ["en", "Show more", "Showing the first 25. Not listed? Search for its number and city, for example Local 533 Kokomo.", /Show more/i],
      ["es", "Mostrar más", "Se muestran los primeros 25. ¿No aparece? Busca por su número y ciudad, por ejemplo: Local 533 Kokomo.", /Mostrar más/i],
    ])("never names Show more after the 1,000-entry limit takes the button away (%s)", async (lang, button, expected, forbidden) => {
      const client = pagedClient(() => carriers.slice(0, 25));
      const answer = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => {
        const result = await answer(name, args);
        if (name === "search_union_catalog") {
          const rows = args.p_page === 1 ? carriers.slice(0, 25) : NATIONALS;
          Object.assign(result.data, { total: 1000, totalCapped: true, hasNext: args.p_page < 5, rows });
        }
        return result;
      });
      const { container } = renderGate({ lang, client });
      await findLocal(container, "letter carriers");
      const more = await screen.findByRole("button", { name: button });
      more.focus();
      fireEvent.click(more);
      const status = await screen.findByText(expected);
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(status.textContent).not.toMatch(forbidden);
      expect(screen.queryByRole("button", { name: button })).toBeNull();
      expect(status).toHaveFocus();
      expect(container.querySelectorAll(".create-org-picker__results li")).toHaveLength(25);
    });

    it("drops a page that arrives after a local was picked", async () => {
      const client = pagedClient(byWords);
      const answer = client.rpc.getMockImplementation();
      let release;
      client.rpc.mockImplementation(async (name, args) => {
        if (args?.p_page === 2) await new Promise((resolve) => { release = resolve; });
        return answer(name, args);
      });
      const { container } = renderGate({ client });
      await findLocal(container, "letter carriers");
      fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
      await waitFor(() => expect(release).toBeTypeOf("function"));
      fireEvent.click(screen.getByRole("button", { name: /Letter Carriers Branch 7\b/ }));
      await screen.findByRole("group", { name: /One campaign of/ });
      release();
      fireEvent.click(await screen.findByRole("button", { name: "Choose a different union" }));
      expect(screen.getByText("Showing the first 25. Not listed? Search for its number and city, for example Local 533 Kokomo.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show more" })).not.toHaveAttribute("aria-disabled");
    });

    it("has no Axe violations with more to show", async () => {
      const { container } = renderGate({ client: pagedClient(byWords) });
      await findLocal(container, "letter carriers");
      await screen.findByRole("button", { name: "Show more" });
      const result = await axe.run(container, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, rules: { region: { enabled: false } } });
      expect(result.violations.map((violation) => violation.id)).toEqual([]);
    });

  it("has no Axe violations on the picker with a local chosen", async () => {
    const { container } = renderGate();
    await findLocal(container);
    fireEvent.click(await screen.findByRole("button", { name: /Riverbend Public Workers Local 12/ }));
    await screen.findByRole("group", { name: /One campaign of/ });
    const result = await axe.run(container, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, rules: { region: { enabled: false } } });
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });
});
