import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrganizationRegionalFormatsCard } from "../src/features/orgSetup/OrganizationRegionalFormatsCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const initial = { country: "US", dateOrder: "MDY", clock: "h12", weekStart: 1, weekendDays: [6, 7] };

describe("organization regional formats card", () => {
  it("submits the chosen date, clock, week and weekend preferences", async () => {
    const save = vi.fn(async (draft) => draft);
    render(<LanguageProvider lang="en"><OrganizationRegionalFormatsCard formats={initial} save={save} /></LanguageProvider>);

    fireEvent.change(screen.getByLabelText("Two-letter country code"), { target: { value: "gb" } });
    fireEvent.change(screen.getByLabelText("Date order"), { target: { value: "DMY" } });
    fireEvent.change(screen.getByLabelText("Clock"), { target: { value: "h23" } });
    fireEvent.change(screen.getByLabelText("First day of the week"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Sunday" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Friday" }));
    fireEvent.click(screen.getByRole("button", { name: "Save regional formats" }));

    expect(await screen.findByText("Regional formats saved.")).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith({ country: "GB", dateOrder: "DMY", clock: "h23", weekStart: 7, weekendDays: [6, 5] });
  });

  it("preserves the draft when the write fails", async () => {
    const save = vi.fn().mockRejectedValue(new Error("refused"));
    render(<LanguageProvider lang="es"><OrganizationRegionalFormatsCard formats={initial} save={save} /></LanguageProvider>);
    const country = screen.getByLabelText("Código de país de dos letras");
    fireEvent.change(country, { target: { value: "IE" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar formatos regionales" }));

    expect(await screen.findByRole("status")).toHaveTextContent("No se pudieron guardar los formatos");
    expect(country).toHaveValue("IE");
  });
});
