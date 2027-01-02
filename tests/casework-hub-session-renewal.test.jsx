import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { loadCaseworkHub } from "../src/lib/caseworkApi.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// #16624: a laptop slept past the hour, and the first renewal of its sign-in
// found no network. The session is still stored, but until the client may renew
// again it sends requests unsigned, and the server refuses those. That refusal
// says nothing about this person's access, so the hub and its words stay. The
// real supabase-js client, hub reader and keeper of unsaved words are used here.
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const jwt = (exp) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "s1", role: "authenticated", exp })}.c2ln`;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function App({ api, lang }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}><CaseworkHubPanel chapterId="ch" viewerId="s1" api={api} /></KeptDraftsProvider></LanguageProvider>;
}

describe.each([
  ["en", { refresh: "Refresh", retry: "Try again", closed: "The issue work hub is unavailable.", stale: /^The issue work hub could not be read again\./ }],
  ["es", { refresh: "Actualizar", retry: "Intentar de nuevo", closed: "El centro de seguimiento de asuntos no está disponible.", stale: /^No se pudo volver a cargar el centro de asuntos\./ }],
])("a Issue work hub whose sign-in could not be renewed (%s)", (lang, words) => {
  const setup = () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const store = new Map(); const sent = []; let authUp = true;
  const now = () => Math.floor(Date.now() / 1000);
  const session = (exp) => ({ access_token: jwt(exp), refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: "s1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } });
  store.set("k", JSON.stringify(session(now() + 600)));
  const client = createClient("https://x.supabase.co", "anon-key", {
    auth: { storageKey: "k", autoRefreshToken: false, persistSession: true, detectSessionInUrl: false, storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); }, removeItem: (k) => { store.delete(k); } } },
    global: { fetch: async (url, init) => {
      const path = String(url?.url ?? url);
      if (path.includes("/auth/v1/")) { if (!authUp) throw new TypeError("Failed to fetch"); return json(session(now() + 3600)); }
      const bearer = new Headers(init?.headers).get("authorization"); sent.push([path.split("/rest/v1/")[1]?.split("?")[0], bearer?.slice(0, 15)]);
      if (bearer === "Bearer anon-key") return json({ code: "42501", message: "permission denied for table casework_bargaining_workspaces", details: null, hint: null }, 401);
      return json(path.includes("casework_bargaining_workspaces") ? [{ id: "w1", title: "Contract 2027", status: "live" }] : []);
    } },
  });
  vi.stubGlobal("fetch", async () => json({ data: [] }));
  const api = { loadCaseworkHub: (chapterId) => loadCaseworkHub(client, chapterId), setBargainingStatus: vi.fn(), createBargainingWorkspace: vi.fn() };
    return { client, api, sent, setAuthUp: (up) => { authUp = up; } };
  };
  const box = () => document.querySelector("#casework-hub-bargaining textarea[data-bargaining=proposal]");
  const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  async function openAndType(api) {
    render(<App api={api} lang={lang} />);
    await waitFor(() => expect(box()).not.toBeNull(), { timeout: 5000 });
    fireEvent.change(box(), { target: { value: "My long proposal" } });
  }
  const press = (name) => fireEvent.click(screen.getAllByRole("button", { name })[0]);

  it("keeps the hub and the typed words when only the network failed the renewal", async () => {
    const { client, api, sent, setAuthUp } = setup();
    await openAndType(api);
    setAuthUp(false);
    await pass(3600_000);
    let renewed;
    const renewal = client.auth.getSession().then((answer) => { renewed = answer; });
    await pass(40_000);
    await renewal;
    expect(renewed.error?.name).toBe("AuthRetryableFetchError");
    setAuthUp(true);
    sent.length = 0;
    press(words.refresh);
    await pass(2000);
    expect(screen.queryByText(words.closed)).toBeNull();
    expect(screen.getByText(words.stale)).toBeVisible();
    expect(box()).toHaveValue("My long proposal");
    // Nothing went out unsigned.
    expect(sent.filter(([, bearer]) => bearer === "Bearer anon-key")).toEqual([]);
    // The client may renew again: the same hub, read anew, with the words.
    await pass(90_000);
    press(words.retry);
    await pass(2000);
    expect(screen.queryByText(words.stale)).toBeNull();
    expect(box()).toHaveValue("My long proposal");
  }, 50_000);
});
