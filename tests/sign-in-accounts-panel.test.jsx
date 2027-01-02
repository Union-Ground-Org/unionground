// REQ-UG-OPERATOR-SIGN-IN-ACCOUNTS-DASHBOARD-20261205 (#12445).
//
// A platform operator sees the sign-in account totals, new accounts per day
// and per week, and each account with its masked address, created and last
// sign-in times, linked methods and kind; the panel offers no control that
// changes an account. A person's deleted or banned account shows as closed
// (LEDGER-1091). A refused read shows no accounts. Anyone who is not a
// platform operator (a member, a steward, a chapter or organization admin)
// never mounts the panel and never calls the read.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SignInAccountsPanel } from "../src/features/operations/SignInAccountsPanel.jsx";
import { SIGN_IN_ACCOUNTS_RPCS, createSignInAccountsApi, maskedAddress } from "../src/features/operations/signInAccounts.js";
import { OperationsHealthView } from "../src/views/OperationsHealthView.jsx";
import { buildMi1FeatureActor } from "../src/lib/mi1FeatureWiring.js";

const DB_NOW = "2026-12-05T19:10:00.123+00:00";
const PERSON = {
  id: "0b6a3f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", emailInitial: "p", emailDomain: "privaterelay.appleid.com",
  createdAt: "2026-12-05T18:46:00+00:00", lastSignInAt: "2026-12-05T18:47:00+00:00",
  methods: ["passkey", "apple", "email"], kind: "person", marker: null, you: false,
};
const OWNER = {
  id: "1c7b4a9f-2d3e-4f5a-9b8c-1d2e3f4a5b6c", emailInitial: "m", emailDomain: "example.org",
  createdAt: "2026-10-01T14:00:00+00:00", lastSignInAt: "2026-12-05T17:00:00+00:00",
  methods: ["email", "password", "totp"], kind: "person", marker: null, you: true,
};
const BOT = {
  id: "2d8c5b0a-3e4f-4a6b-8c9d-2e3f4a5b6c7d", emailInitial: "t", emailDomain: "bots.example.org",
  createdAt: "2026-11-15T20:00:00+00:00", lastSignInAt: null, methods: [], kind: "bot", marker: "tamarack", you: false,
};
const TEST = {
  id: "3e9d6c1b-4f5a-4b7c-9d0e-3f4a5b6c7d8e", emailInitial: "a", emailDomain: "example.test",
  createdAt: "2026-11-20T20:00:00+00:00", lastSignInAt: null, methods: ["email", "password"], kind: "test", marker: "assurance", you: false,
};
const days = [
  { day: "2026-12-05", all: 2, people: 1 },
  { day: "2026-12-04", all: 0, people: 0 },
  { day: "2026-12-03", all: 0, people: 0 },
];

function readAnswer(overrides = {}) {
  return {
    data: {
      now: DB_NOW, today: "2026-12-05",
      totals: { all: 4, people: 2, bots: 1, tests: 1 },
      days,
      weeks: [{ weekStart: "2026-11-30", all: 2, people: 1 }, { weekStart: "2026-11-23", all: 0, people: 0 }],
      listed: 4,
      accounts: [PERSON, TEST, BOT, OWNER],
      ...overrides,
    },
    error: null,
  };
}

function fakeClient(read = () => readAnswer()) {
  return {
    rpc: vi.fn(async (name) => {
      if (name === SIGN_IN_ACCOUNTS_RPCS.read) return read();
      return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    }),
  };
}

const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const reads = (client) => client.rpc.mock.calls.filter(([name]) => name === SIGN_IN_ACCOUNTS_RPCS.read).length;
const row = (id) => document.querySelector(`[data-account-id="${id}"]`);

describe("sign-in accounts read", () => {
  it("calls only the read, and maps its refusals", async () => {
    expect(Object.values(SIGN_IN_ACCOUNTS_RPCS)).toEqual(["get_operator_sign_in_accounts"]);
    const refused = { data: null, error: { code: "42501", message: "platform operator required" } };
    expect(await createSignInAccountsApi(fakeClient(() => refused)).read()).toEqual({ state: "refused" });
    expect(await createSignInAccountsApi(fakeClient(() => ({ data: null, error: { code: "PGRST202" } }))).read()).toEqual({ state: "unavailable" });
    expect(await createSignInAccountsApi(fakeClient(() => ({ data: null, error: { code: "XX000" } }))).read()).toEqual({ state: "error" });
    expect(await createSignInAccountsApi(fakeClient(() => { throw new Error("offline"); })).read()).toEqual({ state: "error" });
    expect(await createSignInAccountsApi(fakeClient(() => ({ data: { now: DB_NOW }, error: null }))).read()).toEqual({ state: "error" });
    expect(await createSignInAccountsApi(fakeClient(() => readAnswer({ accounts: [], totals: { all: 0, people: 0, bots: 0, tests: 0 } }))).read()).toMatchObject({ state: "empty" });
    expect(await createSignInAccountsApi(null).read()).toEqual({ state: "unavailable" });
  });

  it("orders methods, drops unreadable rows and masks the address", async () => {
    const answer = await createSignInAccountsApi(fakeClient(() => readAnswer({ accounts: [PERSON, { id: 7 }, { ...BOT, methods: ["<b>", "github"] }] }))).read();
    expect(answer.accounts.map((account) => account.id)).toEqual([PERSON.id, BOT.id]);
    expect(answer.accounts[0].methods).toEqual(["email", "apple", "passkey"]);
    expect(answer.accounts[1].methods).toEqual(["github"]);
    expect(maskedAddress(PERSON)).toBe("p•••@privaterelay.appleid.com");
    expect(maskedAddress({ emailInitial: null, emailDomain: null })).toBeNull();
  });
});

describe("sign-in accounts panel", () => {
  it("shows totals, day and week counts and each account, with no control that changes an account", async () => {
    wrap(<SignInAccountsPanel client={fakeClient()} />);
    await waitFor(() => expect(row(PERSON.id)).not.toBeNull());
    const totals = screen.getByTestId("sign-in-accounts-totals");
    expect(totals.textContent).toContain("Total accounts: 4");
    expect(totals.textContent).toContain("People: 2");
    expect(totals.textContent).toContain("Bots: 1");
    expect(totals.textContent).toContain("Test accounts: 1");
    expect(screen.getByTestId("sign-in-accounts-days").querySelector('[data-day="2026-12-05"]').textContent).toBe("Sat, Dec 5, 2026: 2 new, 1 of them people");
    expect(screen.getByTestId("sign-in-accounts-weeks").querySelector('[data-week="2026-11-30"]').textContent).toContain("Week of Mon, Nov 30, 2026: 2 new");
    expect(screen.getByTestId("sign-in-accounts-clock").textContent).toMatch(/Dec 5, 2026, 2:10 PM EST/u);

    const person = row(PERSON.id);
    expect(person.textContent).toContain("p•••@privaterelay.appleid.com");
    expect(person.textContent).toContain("Person");
    expect(person.textContent).toContain("Created Dec 5, 2026, 1:46 PM EST");
    expect(person.textContent).toContain("last sign-in Dec 5, 2026, 1:47 PM EST");
    expect(person.textContent).toContain("Sign-in methods: Email, Apple, Passkey");
    expect(row(OWNER.id).textContent).toContain("You");
    expect(row(OWNER.id).textContent).toContain("Email, Password, Authenticator app");
    expect(row(BOT.id).textContent).toContain("Bot (Tamarack bot roster)");
    expect(row(BOT.id).textContent).toContain("never signed in");
    expect(row(BOT.id).textContent).toContain("No sign-in method linked");
    expect(row(TEST.id).textContent).toContain("Test account (assurance runner)");

    // Read only: Refresh is the one button; the only other control is the filter.
    const panel = screen.getByTestId("sign-in-accounts");
    expect(within(panel).getAllByRole("button").map((button) => button.textContent)).toEqual(["Refresh"]);
    expect(within(panel).getAllByRole("combobox")).toHaveLength(1);
  });

  it("filters by kind and pages a long list", async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ ...PERSON, id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
    wrap(<SignInAccountsPanel client={fakeClient(() => readAnswer({ accounts: [...many, { ...BOT, marker: "role-play" }], totals: { all: 31, people: 30, bots: 1, tests: 0 } }))} />);
    await waitFor(() => expect(document.querySelectorAll("[data-account-id]").length).toBe(25));
    fireEvent.click(screen.getByRole("button", { name: "Show more (6 remaining)" }));
    expect(document.querySelectorAll("[data-account-id]").length).toBe(31);
    fireEvent.change(screen.getByTestId("sign-in-accounts-filter"), { target: { value: "bot" } });
    expect([...document.querySelectorAll("[data-account-id]")].map((node) => node.dataset.accountKind)).toEqual(["bot"]);
    expect(row(BOT.id).textContent).toContain("Bot (role-play bots)");
    fireEvent.change(screen.getByTestId("sign-in-accounts-filter"), { target: { value: "test" } });
    expect(document.querySelectorAll("[data-account-id]").length).toBe(0);
    expect(screen.getByText("No accounts of this kind.")).toBeTruthy();
  });

  it("shows closed accounts apart from people, names the method word other, and reads a total-less older answer as no closed accounts", async () => {
    // LEDGER-1091: a person's soft-deleted or banned account is closed.
    const DELETED = { ...PERSON, id: "4f0e7d2c-5a6b-4c8d-8e1f-4a5b6c7d8e9f", kind: "closed", marker: "deleted", methods: ["email", "other"] };
    const BANNED = { ...PERSON, id: "5a1f8e3d-6b7c-4d9e-9f2a-5b6c7d8e9f0a", kind: "closed", marker: "banned" };
    const client = fakeClient(() => readAnswer({ accounts: [PERSON, DELETED, BANNED, BOT], totals: { all: 4, people: 1, bots: 1, tests: 0, closed: 2 } }));
    const { unmount } = wrap(<SignInAccountsPanel client={client} />);
    await waitFor(() => expect(row(DELETED.id)).not.toBeNull());
    expect(screen.getByTestId("sign-in-accounts-totals").querySelector('[data-total="closed"]').textContent).toBe("Closed (deleted or banned): 2");
    expect(row(DELETED.id).textContent).toContain("Closed account (deleted)");
    expect(row(DELETED.id).textContent).toContain("Sign-in methods: Email, Other method");
    expect(row(BANNED.id).textContent).toContain("Closed account (banned)");
    fireEvent.change(screen.getByTestId("sign-in-accounts-filter"), { target: { value: "closed" } });
    expect([...document.querySelectorAll("[data-account-id]")].map((node) => node.dataset.accountId)).toEqual([DELETED.id, BANNED.id]);
    unmount();

    wrap(<SignInAccountsPanel client={client} />, "es");
    await waitFor(() => expect(row(DELETED.id)).not.toBeNull());
    expect(screen.getByTestId("sign-in-accounts-totals").querySelector('[data-total="closed"]').textContent).toBe("Cerradas (eliminadas o bloqueadas): 2");
    expect(row(DELETED.id).textContent).toContain("Cuenta cerrada (eliminada)");
    expect(row(DELETED.id).textContent).toContain("Otro método");
    expect(row(DELETED.id).textContent).not.toMatch(/\bother\b/u);

    const older = await createSignInAccountsApi(fakeClient()).read();
    expect(older.totals).toEqual({ all: 4, people: 2, bots: 1, tests: 1, closed: 0 });
    // A closed total that is present must be a count, like the other totals.
    for (const closed of [-1, 1.5, "2", null]) {
      expect(await createSignInAccountsApi(fakeClient(() => readAnswer({ totals: { all: 4, people: 2, bots: 1, tests: 1, closed } }))).read(), String(closed)).toEqual({ state: "error" });
    }
  });

  it("says when it lists fewer accounts than the total", async () => {
    wrap(<SignInAccountsPanel client={fakeClient(() => readAnswer({ totals: { all: 1200, people: 1196, bots: 2, tests: 2 } }))} />);
    await waitFor(() => expect(screen.getByTestId("sign-in-accounts-listed").textContent).toBe("Showing the newest 4 of 1200 accounts."));
  });

  it("shows a refused caller no accounts, and reads again on Try again", async () => {
    const client = fakeClient(() => ({ data: null, error: { code: "42501", message: "platform operator required" } }));
    wrap(<SignInAccountsPanel client={client} />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/platform operator signed in with a second factor/u));
    expect(document.querySelector("[data-account-id]")).toBeNull();
    expect(screen.queryByTestId("sign-in-accounts-totals")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(reads(client)).toBe(2));
  });

  it("speaks Spanish", async () => {
    wrap(<SignInAccountsPanel client={fakeClient()} />, "es");
    await waitFor(() => expect(row(PERSON.id)).not.toBeNull());
    expect(screen.getByText("Cuentas de inicio de sesión")).toBeTruthy();
    expect(row(BOT.id).textContent).toContain("nunca inició sesión");
  });

  it("is mounted on the job health page only for a platform operator", async () => {
    const client = fakeClient();
    // A steward, a chapter admin and an organization admin who is not a
    // platform operator: the desk reads them as platformOperator false.
    for (const roles of [["steward"], ["admin"]]) {
      const session = buildMi1FeatureActor({ userId: `${roles[0]}-a`, organizationId: "11111111-1111-4111-8111-111111111111", roles, mfaSatisfied: true, selectedHat: roles[0] });
      const { unmount } = wrap(<OperationsHealthView session={session} client={client} embedded heldScope={{ listedSettingKeys: null, platformOperator: false }} />);
      await waitFor(() => expect(screen.queryByText("Loading job health…")).toBeNull());
      expect(screen.queryByTestId("sign-in-accounts")).toBeNull();
      unmount();
    }
    expect(reads(client)).toBe(0);
    const session = buildMi1FeatureActor({ userId: "operator-a", organizationId: "11111111-1111-4111-8111-111111111111", roles: ["admin"], mfaSatisfied: true, selectedHat: "admin" });
    wrap(<OperationsHealthView session={session} client={client} embedded heldScope={{ listedSettingKeys: null, platformOperator: true }} />);
    await waitFor(() => expect(row(PERSON.id)).not.toBeNull());
    expect(reads(client)).toBe(1);
  });
});
