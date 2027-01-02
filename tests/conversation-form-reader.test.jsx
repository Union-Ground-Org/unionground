import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConversationFormReader } from "../src/features/conversationItems/ConversationFormReader.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const template={steps:[{fields:[{key:"reason",type:"text",labelKey:"Fictional reason"}]}]};
const value={item:{id:"form-a",title:"A shared form"},template,answers:{reason:"Permitted answer"}};
const view=(api,lang="en")=><LanguageProvider lang={lang}><ConversationFormReader api={api} formId="form-a" onClose={vi.fn()}/></LanguageProvider>;
describe("a named form stays in its conversation",()=>{
  it.each(["en","es"])("uses the existing read-only answer renderer in %s",async(lang)=>{
    const api={form:vi.fn(async()=>value)};
    render(view(api,lang));
    expect(await screen.findByText("Permitted answer")).toBeInTheDocument();
    expect(api.form).toHaveBeenCalledWith("form-a",lang);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:/Submit|Approve|Enviar|Aprobar/})).not.toBeInTheDocument();
  });
  it("drops old answers when access is revoked, and a retry reads them again",async()=>{
    const api={form:vi.fn().mockResolvedValueOnce(value).mockRejectedValueOnce(new Error("forbidden")).mockResolvedValue(value)};
    render(view(api));
    await screen.findByText("Permitted answer");
    fireEvent(window,new Event("focus"));
    await screen.findByRole("alert");
    expect(screen.queryByText("Permitted answer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Retry"}));
    expect(await screen.findByText("Permitted answer")).toBeInTheDocument();
  });
  it("hides a previous account's answers synchronously and ignores its late response",async()=>{
    let finish;
    const first={form:vi.fn(async()=>value)},second={form:vi.fn(()=>new Promise(resolve=>{finish=resolve;}))};
    const shown=render(view(first));await screen.findByText("Permitted answer");
    shown.rerender(view(second));
    expect(screen.queryByText("Permitted answer")).not.toBeInTheDocument();
    shown.rerender(view({form:vi.fn(async()=>({...value,answers:{reason:"Current answer"}}))}));
    await screen.findByText("Current answer");
    await act(async()=>finish({...value,answers:{reason:"Late answer"}}));
    expect(screen.queryByText("Late answer")).not.toBeInTheDocument();
  });
  it("passes what it shows to a reread, and starts over after a failure",async()=>{
    const versioned={...value,answersVersion:"v1"};
    const api={form:vi.fn().mockResolvedValueOnce(versioned).mockResolvedValueOnce(versioned).mockRejectedValueOnce(new Error("forbidden")).mockResolvedValue(versioned)};
    render(view(api));
    await screen.findByText("Permitted answer");
    fireEvent(window,new Event("focus"));
    await act(async()=>{});
    fireEvent(window,new Event("focus"));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button",{name:"Retry"}));
    await screen.findByText("Permitted answer");
    expect(api.form.mock.calls).toEqual([["form-a","en"],["form-a","en",versioned],["form-a","en",versioned],["form-a","en"]]);
  });
  it("states that sealed answers are unavailable and refuses an invalid reader response",async()=>{
    const shown=render(view({form:vi.fn(async()=>({...value,answersUnavailable:true,answers:{}}))}));
    await screen.findByText(/answers can’t be opened right now/);
    expect(screen.queryByText("Permitted answer")).not.toBeInTheDocument();
    shown.rerender(view({form:vi.fn(async()=>null)}));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
  });
});
