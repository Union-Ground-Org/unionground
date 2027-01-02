import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {App} from "../src/App.jsx";
import {fallbackData} from "./fixtures/retired-pre-bot/src/data/fallback.js";
import {primeDemoData} from "../src/data/demoData.js";
const state=vi.hoisted(()=>({props:null}));
vi.mock("../src/views/ProductHubView.jsx",()=>({ProductHubView:props=>{
  state.props=props;
  return <section><h1>Office role workflow</h1><span data-testid="acting-role">{props.connectionActor?.selectedHat}</span><span data-testid="general-staff">{String(props.staffAccess)}</span>
    {["secretary","records","treasurer","member","admin"].map(role=><button key={role} onClick={()=>props.onSelectOfficeRole(role)}>Act as {role}</button>)}
  </section>;
}}));
function primeOfficeData(language = "en") {
  primeDemoData({
    ...fallbackData,
    roles: ["secretary", "records", "treasurer"],
    member: { ...fallbackData.member, language, organizationId: "fictional-org", chapterRoles: ["secretary", "records", "treasurer"] },
  });
}

beforeEach(()=>{
  window.history.replaceState({},"","/m/organize/record");window.scrollTo=vi.fn();
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline fixture")));
  primeOfficeData();
});
afterEach(()=>{window.localStorage.removeItem("sg-lang");primeDemoData(fallbackData);vi.unstubAllGlobals();});
it.each([
  ["en", "Your Secretary role cannot open that page. Opening The record instead."],
  ["es", "Tu rol de Secretario/a no puede abrir esa página. Se abre El registro en su lugar."],
])("wears each held office, refuses a staff route in %s, and returns to Member", async (language, refusal) => {
  window.localStorage.setItem("sg-lang", language);
  primeOfficeData(language);
  render(<App/>);await screen.findByRole("heading",{name:"Office role workflow"});
  fireEvent.click(screen.getByRole("button",{name:"Act as secretary"}));
  await waitFor(()=>expect(screen.getByTestId("acting-role")).toHaveTextContent("secretary"));
  expect(screen.getByTestId("general-staff")).toHaveTextContent("false");
  await act(async()=>{window.history.pushState({},"","/m/tasks");window.dispatchEvent(new PopStateEvent("popstate"));});
  await waitFor(()=>expect(window.location.pathname).toBe("/m/organize/record"));
  expect(screen.getByTestId("acting-role")).toHaveTextContent("secretary");
  expect(await screen.findByText(refusal)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Act as admin"}));expect(screen.getByTestId("acting-role")).toHaveTextContent("secretary");
  fireEvent.click(screen.getByRole("button",{name:"Act as records"}));await waitFor(()=>expect(screen.getByTestId("acting-role")).toHaveTextContent("records"));
  fireEvent.click(screen.getByRole("button",{name:"Act as treasurer"}));await waitFor(()=>expect(screen.getByTestId("acting-role")).toHaveTextContent("treasurer"));
  expect(screen.getByTestId("general-staff")).toHaveTextContent("false");
  fireEvent.click(screen.getByRole("button",{name:"Act as member"}));await waitFor(()=>expect(screen.getByTestId("acting-role")).toHaveTextContent("member"));
  expect(window.location.pathname).toBe("/m/organize/record");
});

// The rail is a separately loaded part of the shell: the page can show the role
// before the rail is there, on a busy machine by seconds (#8477).
const railPart = (selector) => waitFor(() => {
  const part = document.querySelector(selector);
  expect(part, selector).not.toBeNull();
  return part;
}, { timeout: 5000 });

it("labels the selected campaign office in the desktop rail", async () => {
  vi.stubGlobal("matchMedia", vi.fn((query) => ({
    matches: query.includes("min-width: 1024px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  render(<App />);
  await screen.findByRole("heading", { name: "Office role workflow" });
  fireEvent.click(screen.getByRole("button", { name: "Act as secretary" }));
  await waitFor(() => expect(screen.getByTestId("acting-role")).toHaveTextContent("secretary"));
  expect(await railPart(".desktop-rail__role")).toHaveTextContent("Working as Secretary");
});

// #11744: an office hat has no desk plane, so the rail used to render no
// links at all and the phone's Home and All features did nothing.
it("keeps a way back to Member and to the office's page while an office is worn", async () => {
  vi.stubGlobal("matchMedia", vi.fn((query) => ({
    matches: query.includes("min-width: 1024px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  render(<App />);
  await screen.findByRole("heading", { name: "Office role workflow" });
  fireEvent.click(screen.getByRole("button", { name: "Act as records" }));
  await waitFor(() => expect(screen.getByTestId("acting-role")).toHaveTextContent("records"));
  const rail = await railPart(".desktop-rail__items");
  const links = [...rail.querySelectorAll("a[href]")].map((link) => [link.textContent.trim(), link.getAttribute("href")]);
  expect(links).toEqual([["Records only", "/m/organize/record"]]);
  // REQ-UNIONGROUND-RAIL-ONE-DESK-AT-A-TIME-20261205: the way back to Member
  // is the desk switch under the name.
  fireEvent.click(screen.getByRole("button", { name: /^Working as / }));
  const desks = screen.getByRole("menu", { name: "Desks" });
  expect(within(desks).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Worker", "Records only"]);
  fireEvent.click(within(desks).getByRole("menuitemradio", { name: "Worker" }));
  await waitFor(() => expect(document.querySelector(".desktop-rail__role")).toHaveTextContent("Working as Worker"));
  expect(window.location.pathname).toBe("/m");
});

it.each([
  ["Home", "button[aria-label='Home']", "home"],
  ["All features", ".mobile-top__menu", "features"],
])("returns to Member and opens %s from a phone while an office is worn", async (_control, selector, panel) => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  render(<App />);
  await screen.findByRole("heading", { name: "Office role workflow" });
  fireEvent.click(screen.getByRole("button", { name: "Act as secretary" }));
  await waitFor(() => expect(screen.getByTestId("acting-role")).toHaveTextContent("secretary"));
  fireEvent.click(document.querySelector("header.mobile-top").querySelector(selector));
  // Under the office hat the gate sends /m back to the record page.
  await waitFor(() => expect(document.querySelector(".card-nav")).toHaveClass(`card-nav--at-${panel}`));
  expect(window.location.pathname).toBe("/m");
  expect(window.history.state?.sgMobileHomePanel).toBe(panel === "features" ? "features" : undefined);
  expect(screen.queryByRole("heading", { name: "Office role workflow" })).not.toBeInTheDocument();
});

// Tooling ledger 1564: the three chapter offices had no look, so wearing one
// drew neither Proxy nor Fern and no Fern layout. Each now draws Proxy with
// Fern's layout, as every other hat does (standards 3.1 and 3.3).
it("draws Proxy with Fern's layout while each office is worn", async () => {
  render(<App />);
  await screen.findByRole("heading", { name: "Office role workflow" });
  for (const office of ["secretary", "records", "treasurer"]) {
    fireEvent.click(screen.getByRole("button", { name: `Act as ${office}` }));
    await waitFor(() => expect(screen.getByTestId("acting-role")).toHaveTextContent(office));
    const shell = document.querySelector(".sg-app[data-workspace-theme]");
    expect(shell, office).toHaveAttribute("data-workspace-theme", "union-ground");
    expect(shell, office).toHaveAttribute("data-fern-layout");
  }
});
