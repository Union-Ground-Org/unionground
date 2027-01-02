import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline test")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ["en", "Download demo data", "Downloaded a demo copy with information from the demo profile.", "This demo file contains information from a fictional profile."],
  ["es", "Descargar datos de demostración", "Se descargó una copia con datos del perfil de demostración.", "Este archivo de demostración contiene datos de un perfil ficticio."],
])("confirms the demo download and includes a localized note in the file in %s", async (lang, button, confirmation, notice) => {
  localStorage.setItem("sg-lang", lang);
  window.history.replaceState({}, "", "/m/organize/governance?demo=1");
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo-export");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: button }, { timeout: 8_000 }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());
    expect(click).toHaveBeenCalledOnce();
    expect.soft(screen.queryByText(confirmation)?.closest('[role="status"]')).toBeVisible();
    const [blob] = createObjectURL.mock.calls[0];
    const fileText = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(JSON.parse(fileText)).toMatchObject({ samplePreview: true, account: { profile: expect.any(Object) }, notice });
  } finally {
    click.mockRestore();
    revokeObjectURL.mockRestore();
    createObjectURL.mockRestore();
    localStorage.removeItem("sg-lang");
  }
});
