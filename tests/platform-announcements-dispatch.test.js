// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// The real isVercelCron runs: the success path sends only the documented Vercel tick.
vi.mock("../api/_lib/backend.js", async original => ({...await original(),resolveSupabaseBackend:vi.fn()}));
vi.mock("../api/_lib/announcementAlerts.js", () => ({postAnnouncementAlert:vi.fn().mockResolvedValue("posted")}));
vi.mock("../api/_lib/http.js", async original => ({...await original(),supabaseRpc:vi.fn(),validateMutationOrigin:vi.fn()}));
import handler from "../api/platform-announcements-dispatch.js";
import { resolveSupabaseBackend } from "../api/_lib/backend.js";
import { supabaseRpc, validateMutationOrigin } from "../api/_lib/http.js";
import { postAnnouncementAlert } from "../api/_lib/announcementAlerts.js";
import { unauthenticatedCronTickHeaders, vercelCronTickHeaders } from "./helpers/vercelCronTick.js";
const CRON_SECRET="platform-announcements-cron-secret";
const tick=()=>({method:"GET",headers:vercelCronTickHeaders(CRON_SECRET,"*/5 * * * *")});
const response=()=>({setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn(),end:vi.fn()});
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv("CRON_SECRET",CRON_SECRET);validateMutationOrigin.mockReturnValue(true);resolveSupabaseBackend.mockReturnValue({url:"https://backend.test",serviceRoleKey:"server-only",surface:"saas"});supabaseRpc.mockResolvedValue({state:"idle"});});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
describe("bounded private announcement worker",()=>{
  it("refuses an unsupported method before any database call",async()=>{
    const res=response();await handler({...tick(),method:"PUT"},res);
    expect(res.status).toHaveBeenCalledWith(405);expect(supabaseRpc).not.toHaveBeenCalled();
  });
  it("reports unavailable server configuration without recording or dispatching",async()=>{
    resolveSupabaseBackend.mockReturnValue({url:"",serviceRoleKey:"",surface:"saas"});
    vi.stubEnv("VERCEL_ENV","production");const res=response();await handler(tick(),res);
    expect(res.status).toHaveBeenCalledWith(503);expect(supabaseRpc).not.toHaveBeenCalled();
  });
  it("refuses a browser, forged cron and untrusted origin without contacting the database",async()=>{
    const res=response();await handler({method:"POST",headers:{}},res);
    expect(res.status).toHaveBeenCalledWith(401);expect(supabaseRpc).not.toHaveBeenCalled();
    for(const headers of [unauthenticatedCronTickHeaders("*/5 * * * *"),{...vercelCronTickHeaders("not-the-secret"),"x-vercel-cron":"1"}]){
      const refused=response();await handler({method:"GET",headers},refused);expect(refused.status).toHaveBeenCalledWith(401);
    }
    vi.stubEnv("CRON_SECRET","");const unset=response();await handler(tick(),unset);expect(unset.status).toHaveBeenCalledWith(503);
    expect(supabaseRpc).not.toHaveBeenCalled();vi.stubEnv("CRON_SECRET",CRON_SECRET);
    validateMutationOrigin.mockReturnValue(false);await handler({method:"POST",headers:{}},response());expect(supabaseRpc).not.toHaveBeenCalled();
  });
  it("accepts the documented Vercel cron tick: the bearer, no x-vercel-cron marker",async()=>{
    const res=response();await handler(tick(),res);
    expect(res.status).not.toHaveBeenCalledWith(401);expect(supabaseRpc).toHaveBeenCalledOnce();
    expect(tick().headers).not.toHaveProperty("x-vercel-cron");
  });
  it("makes exactly one bounded call using only server custody and returns no progress data",async()=>{
    const res=response();supabaseRpc.mockResolvedValue({state:"pending",scanned:100,delivered:99,recipientList:["forbidden"]});
    await handler(tick(),res);
    expect(supabaseRpc).toHaveBeenCalledExactlyOnceWith("https://backend.test","server-only","server-only","dispatch_platform_announcements",{p_batch_limit:100});
    expect(res.end).toHaveBeenCalledWith(JSON.stringify({ok:true}));expect(res.setHeader).toHaveBeenCalledWith("Cache-Control","no-store");
    expect(postAnnouncementAlert).not.toHaveBeenCalled();
  });
  it.each(["retry","failed","unavailable"])("privately alerts %s without freeform payload",async state=>{
    supabaseRpc.mockResolvedValue({state,body:"sensitive",organizationId:"private"});const res=response();await handler(tick(),res);
    expect(postAnnouncementAlert).toHaveBeenCalledExactlyOnceWith(state);expect(res.status).toHaveBeenCalledWith(502);expect(res.end).toHaveBeenCalledWith(JSON.stringify({ok:false}));
  });
  it("flattens transport errors and unknown state",async()=>{
    supabaseRpc.mockRejectedValueOnce(new Error("content and secret"));await handler(tick(),response());
    expect(postAnnouncementAlert).toHaveBeenCalledWith("unavailable");
    supabaseRpc.mockResolvedValueOnce({state:"unrecognized-content"});await handler(tick(),response());expect(postAnnouncementAlert).toHaveBeenCalledTimes(2);
  });
});
describe("product-update delivery run recording (#12637)",()=>{
  const RECORD="record_platform_announcements_dispatch_run";
  const writes=()=>supabaseRpc.mock.calls.filter(([, , , name])=>name===RECORD).map(([, , , , args])=>args);
  const answer=(state,record=()=>true)=>supabaseRpc.mockImplementation(async(_url,_key,_auth,name,args)=>name===RECORD?record(args):(typeof state==="function"?state():{state}));
  it("records nothing outside Production or for a refused call",async()=>{
    answer("idle");vi.stubEnv("VERCEL_ENV","preview");await handler(tick(),response());
    vi.stubEnv("VERCEL_ENV","production");await handler({method:"GET",headers:{}},response());
    expect(writes()).toEqual([]);
  });
  it.each([["idle","completed",200],["complete","completed",200],["pending","completed",200],["retry","failed",502],["failed","failed",502],["unavailable","failed",502]])("records a Production %s tick as %s, with the same reply and alert",async(state,status,code)=>{
    vi.stubEnv("VERCEL_ENV","production");answer(state==="unavailable"?()=>{throw new Error("private transport detail");}:state);
    const res=response();await handler(tick(),res);
    expect(res.status).toHaveBeenCalledWith(code);
    const recorded=writes();
    expect(recorded).toEqual([{p_run_id:expect.stringMatching(/^[a-f0-9-]{36}$/),p_status:"in_progress"},{p_run_id:recorded[0].p_run_id,p_status:status}]);
    expect(supabaseRpc.mock.calls.map(([, , , name])=>name)).toEqual([RECORD,"dispatch_platform_announcements",RECORD]);
    if(status==="failed")expect(postAnnouncementAlert).toHaveBeenCalledExactlyOnceWith(state);else expect(postAnnouncementAlert).not.toHaveBeenCalled();
  });
  it("keeps running quietly before the recorder migration is installed",async()=>{
    vi.stubEnv("VERCEL_ENV","production");vi.spyOn(console,"error").mockImplementation(()=>{});
    answer("idle",()=>{throw Object.assign(new Error("missing"),{status:404,code:"PGRST202"});});
    const res=response();await handler(tick(),res);
    expect(res.status).toHaveBeenCalledWith(200);expect(writes()).toEqual([{p_run_id:expect.any(String),p_status:"in_progress"}]);
    expect(console.error).not.toHaveBeenCalled();
  });
  it("logs a terminal record it cannot confirm and keeps the reply",async()=>{
    vi.stubEnv("VERCEL_ENV","production");const logged=vi.spyOn(console,"error").mockImplementation(()=>{});
    answer("idle",(args)=>args.p_status==="in_progress");
    const res=response();await handler(tick(),res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(logged.mock.calls).toEqual([["[platform-announcements-dispatch]",{kind:"run_record_unconfirmed",status:"completed"}]]);
  });
});
