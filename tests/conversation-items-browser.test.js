// @vitest-environment node
// Actual components and theme CSS: keyboard, target size, contrast and reflow.
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { expect as browserExpect } from "./helpers/browser-expect.js";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
let browser, server, origin, cache;
beforeAll(async () => {
  cache=await mkdtemp(join(tmpdir(),"conversation-items-"));
  server=await createServer({configFile:false,envFile:false,root:process.cwd(),cacheDir:cache,plugins:[react()],logLevel:"error",server:{host:"127.0.0.1",port:0,watch:null}});
  await server.listen(); origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  browser=await chromium.launch({headless:true});
}, BROWSER_HOOK_TIMEOUT);
afterAll(async()=>{await browser?.close();await server?.close();if(cache)await rm(cache,{recursive:true,force:true});});

async function measured(page) {
  return page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
    const context=canvas.getContext("2d",{willReadFrequently:true});
    const rgb=(value)=>{context.clearRect(0,0,1,1);context.fillStyle=value;context.fillRect(0,0,1,1);const n=[...context.getImageData(0,0,1,1).data];return [n[0],n[1],n[2],n[3]/255];};
    const over=(a,b)=>{const alpha=a[3]+b[3]*(1-a[3]);if(!alpha)return [0,0,0,0];return [...a.slice(0,3).map((n,i)=>(n*a[3]+b[i]*b[3]*(1-a[3]))/alpha),alpha];};
    const background=(node)=>{let result=[0,0,0,0];for(let n=node;n;n=n.parentElement){result=over(result,rgb(getComputedStyle(n).backgroundColor));if(result[3]>=.999)return result;}return over(result,[255,255,255,1]);};
    const lum=(c)=>c.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((v,n,i)=>v+n*[.2126,.7152,.0722][i],0);
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT), nodes=[];
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      const parent=node.parentElement;
      if(node.textContent.trim()&&parent?.closest('.conversation-item-sheet,.conversation-item-card,.conversation-item-share,.conversation-item-attach,.app-dialog:has(> .app-dialog__body > .conversation-item-sheet)')&&parent.getClientRects().length&&!parent.closest('[inert]'))nodes.push(parent);
    }
    const text=nodes.map(n=>{
      const style=getComputedStyle(n), bg=background(n), fg=over(rgb(style.color),bg), [hi,lo]=[lum(fg),lum(bg)].sort((a,b)=>b-a);
      return {text:n.textContent.trim(),ratio:(hi+.05)/(lo+.05),size:parseFloat(style.fontSize)};
    });
    const targets=[...document.querySelectorAll("button,input,select,textarea,a")].filter(n=>n.getClientRects().length&&!n.closest('[inert]')).map(n=>({name:n.getAttribute('aria-label')||n.textContent.trim()||n.tagName,height:n.getBoundingClientRect().height,width:n.getBoundingClientRect().width}));
    const contrast=(fg,bg)=>{const [hi,lo]=[lum(over(rgb(fg),bg)),lum(bg)].sort((a,b)=>b-a);return (hi+.05)/(lo+.05);};
    const fields=[...document.querySelectorAll(".conversation-item-sheet input,.conversation-item-sheet textarea,.conversation-item-sheet select")].map(node=>({name:node.getAttribute("aria-label"),border:contrast(getComputedStyle(node).borderTopColor,background(node)),focus:node.matches(":focus-visible")?contrast(getComputedStyle(node).outlineColor,background(node)):null}));
    const corners=[...document.querySelectorAll('.conversation-item-sheet input,.conversation-item-sheet textarea,.conversation-item-sheet select,.conversation-item-results button')].map(node=>{
      const style=getComputedStyle(node);
      return {name:node.getAttribute('aria-label')||node.textContent.trim()||node.tagName,actual:parseFloat(style.borderTopLeftRadius),expected:parseFloat(style.getPropertyValue('--sg-corner-control'))};
    });
    const sheet=document.querySelector('.conversation-item-sheet');
    return {text,targets,fields,corners,pageOverflow:document.documentElement.scrollWidth>innerWidth,sheetOverflow:sheet?sheet.scrollWidth>sheet.clientWidth:false};
  });
}
function check(result) {
  expect(result.pageOverflow).toBe(false);expect(result.sheetOverflow).toBe(false);
  for(const target of result.targets)expect(target.height,`${target.name} target`).toBeGreaterThanOrEqual(48);
  for(const corner of result.corners){expect(corner.expected,'shared control corner token').toBeGreaterThan(0);expect(corner.actual,`${corner.name} control corner`).toBe(corner.expected);}
  for(const field of result.fields){expect(field.border,`${field.name} border contrast`).toBeGreaterThanOrEqual(3);if(field.focus!==null)expect(field.focus,`${field.name} focus contrast`).toBeGreaterThanOrEqual(3);}
  for(const row of result.text)if(row.text)expect(row.ratio,`${row.text} contrast`).toBeGreaterThanOrEqual(4.5);
}
for(const theme of ["union-ground"]) for(const lang of ["en","es"]) {
  it(`keeps sharing usable with keyboard and enlarged text in ${theme}/${lang}`,async()=>{
    const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:"reduce"});
    const text=lang==="en"?{share:"Share in a conversation",attach:"Attach a task or form",conversation:"Conversation",message:"Message",send:"Send",close:"Close",picker:"Choose a task or form",remove:"Remove attached item"}:{share:"Compartir en una conversación",attach:"Adjuntar una tarea o formulario",conversation:"Conversación",message:"Mensaje",send:"Enviar",close:"Cerrar",picker:"Elige una tarea o formulario",remove:"Quitar elemento adjunto"};
    const evidence=[];
    try {
      await page.goto(`${origin}/tests/fixtures/conversation-items-browser.html?theme=${theme}&lang=${lang}`);
      const action=page.getByRole("button",{name:text.share,exact:true});await browserExpect(action).toBeVisible();
      const initial=await measured(page);check(initial);evidence.push({stage:"initial",width:1440,scale:1,...initial});
      for(const width of [1440,320])for(const scale of [1,2]){
        await page.setViewportSize({width,height:1000});
        await page.goto(`${origin}/tests/fixtures/conversation-items-browser.html?theme=${theme}&lang=${lang}`);
        await action.focus();await page.keyboard.press("Enter");
        const dialog=page.getByRole("dialog");await browserExpect(dialog).toBeVisible();
        await browserExpect(page.getByRole("button",{name:text.close,exact:true})).toBeFocused();
        await page.getByLabel(text.conversation,{exact:true}).selectOption("private:fixture-conversation");
        await page.getByLabel(text.message,{exact:true}).fill("A fictional message kept with this attachment.");
        // Enlarge computed text, including px-based controls; changing only
        // the root rem would leave those labels at their original size.
        await page.evaluate(scale=>{
          const text=[...document.querySelectorAll("main,main *")].filter(node=>node instanceof HTMLElement).map(node=>({node,font:parseFloat(getComputedStyle(node).fontSize),line:getComputedStyle(node).lineHeight}));
          for(const {node,font,line} of text){node.style.fontSize=`${font*scale}px`;if(line.endsWith("px"))node.style.lineHeight=`${parseFloat(line)*scale}px`;}
        },scale);
        const result=await measured(page);check(result);evidence.push({stage:"sheet",width,scale,...result});
        if(process.env.C976_PROOF_DIR&&width===320&&scale===2){await mkdir(process.env.C976_PROOF_DIR,{recursive:true});await page.screenshot({path:join(process.env.C976_PROOF_DIR,`${theme}-${lang}-large.png`),fullPage:true});}
        const close=page.getByRole("button",{name:text.close,exact:true});
        await close.focus();await page.keyboard.press("Shift+Tab");
        await browserExpect(page.getByRole("button",{name:text.send,exact:true})).toBeFocused();
        await page.keyboard.press("Tab");await browserExpect(close).toBeFocused();
        await page.keyboard.press("Escape");await browserExpect(dialog).not.toBeVisible();await browserExpect(action).toBeFocused();
      }
      await page.goto(`${origin}/tests/fixtures/conversation-items-browser.html?theme=${theme}&lang=${lang}`);
      await page.getByRole("button",{name:text.attach,exact:true}).click();
      await browserExpect(page.getByRole("dialog",{name:text.picker})).toBeVisible();
      await browserExpect(page.getByRole("button",{name:/Fictional follow-up|Seguimiento ficticio/})).toBeVisible();
      const picker=await measured(page);check(picker);expect(picker.corners.length).toBeGreaterThan(1);evidence.push({stage:"picker",width:320,scale:1,...picker});
      await page.getByRole("button",{name:/Fictional follow-up|Seguimiento ficticio/}).click();
      await browserExpect(page.getByRole("dialog")).not.toBeVisible();
      await browserExpect(page.locator(".conversation-item-attach")).toBeFocused();
      await browserExpect(page.getByRole("button",{name:text.remove})).toBeVisible();
      const attached=await measured(page);check(attached);evidence.push({stage:"attached",width:320,scale:1,...attached});
      const address=page.url();
      await page.getByRole("button",{name:lang === "en" ? "Open form" : "Abrir formulario",exact:true}).click();
      await browserExpect(page.getByRole("dialog",{name:lang === "en" ? "Shared form" : "Formulario compartido"})).toBeVisible();
      await browserExpect(page.getByText(lang === "en" ? "A fictional answer read without changing roles." : "Una respuesta ficticia que se lee sin cambiar de rol.")).toBeVisible();
      expect(page.url()).toBe(address);
      expect(await page.getByRole("textbox").count()).toBe(0);
      const formRead=await measured(page);check(formRead);evidence.push({stage:"form-reader",width:320,scale:1,...formRead});
      if(process.env.C976_PROOF_DIR)await page.screenshot({path:join(process.env.C976_PROOF_DIR,`${theme}-${lang}-form.png`),fullPage:true});
      await page.keyboard.press("Escape");await browserExpect(page.getByRole("dialog")).not.toBeVisible();
      if(process.env.C976_PROOF_DIR){await mkdir(process.env.C976_PROOF_DIR,{recursive:true});await writeFile(join(process.env.C976_PROOF_DIR,`${theme}-${lang}.json`),JSON.stringify(evidence,null,2));await page.screenshot({path:join(process.env.C976_PROOF_DIR,`${theme}-${lang}.png`),fullPage:true});}
    } finally {await page.close();}
  }, BROWSER_HOOK_TIMEOUT);
}


for(const theme of ["union-ground"])for(const lang of ["en","es"]){
  it(`gate 13917: real steward shares from its thread in ${theme}/${lang}`,async()=>{
    const page=await browser.newPage({viewport:{width:320,height:1000},reducedMotion:"reduce"});
    try{
      await page.goto(`${origin}/tests/fixtures/conversation-items-browser.html?surface=steward&thread=fixture-conversation&theme=${theme}&lang=${lang}`);
      const open=page.getByRole("button",{name:lang==="en"?"Open form":"Abrir formulario",exact:true});await browserExpect(open).toBeVisible();
      const card=page.locator(".conversation-item-card").first();const box=await card.boundingBox();expect(box.width).toBeGreaterThan(0);expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(321);
      expect((await open.boundingBox()).height).toBeGreaterThanOrEqual(48);
      const attach=page.getByRole("button",{name:lang==="en"?"Attach a task or form":"Adjuntar una tarea o formulario",exact:true});
      expect((await attach.boundingBox()).height).toBeGreaterThanOrEqual(48);await attach.click();
      const picker=page.getByRole("dialog",{name:lang==="en"?"Choose a task or form":"Elige una tarea o formulario",exact:true});await browserExpect(picker).toBeVisible();
      await picker.getByRole("button",{name:/Shared form|Formulario compartido/}).click();await browserExpect(picker).toBeHidden();
      await page.locator('.thread-composer textarea[name="message"]').fill("A fictional steward reply with a form");
      await page.locator('.thread-composer button[type="submit"]').first().click();
      await browserExpect(page.locator('.thread-composer textarea[name="message"]')).toHaveValue("");
      expect(await page.evaluate(()=>window.__namedSend)).toMatchObject({kind:"private",conversationId:"fixture-conversation",item:{kind:"form",id:"fixture-form"}});
    }finally{await page.close();}
  }, BROWSER_HOOK_TIMEOUT);
}
