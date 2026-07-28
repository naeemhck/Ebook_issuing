import {describe,expect,it} from "vitest";
import {mapLocalCatalogueRequests,projectCatalogueState} from "./catalogueStateService";
import type {KohaDigitalRequestListItem} from "../koha/kohaTypes";

const request=(status:KohaDigitalRequestListItem["status"],id=1,over:Partial<KohaDigitalRequestListItem>={}):KohaDigitalRequestListItem=>({request_id:id,portal_request_id:`00000000-0000-4000-8000-${String(id).padStart(12,"0")}`,patron_id:7,biblio_id:3,status,requested_at:`2026-07-${String(id).padStart(2,"0")}T00:00:00.000Z`,approved_at:null,rejected_at:null,expires_at:null,row_version:1,updated_at:`2026-07-${String(id).padStart(2,"0")}T00:00:00.000Z`,...over});
const loan=(status:"active"|"returned"|"revoked"|"expired",day=2,pluginRequestId=1):any=>({loan_id:`local-${day}`,ebook_id:"ebook",biblio_id:"3",title:"Book",author:"Author",cover_url:null,issued_at:`2026-07-${String(day).padStart(2,"0")}T00:00:00.000Z`,due_at:"2026-08-01T00:00:00.000Z",returned_at:status==="returned"?"2026-07-03T00:00:00.000Z":null,status,can_read:status==="active",can_return:status==="active",renewal_count:0,remaining_seconds:1,reader_issue_id:`local-${day}`,pluginRequestId});
const state=(requests:KohaDigitalRequestListItem[]=[],loans:any[]=[],patronId=7,biblioId=3)=>projectCatalogueState({patronId,biblioId,requests,loans});

describe("catalogue effective state",()=>{
  it("makes no request available",()=>expect(state().state).toBe("AVAILABLE_TO_REQUEST"));
  it("maps pending to waiting",()=>expect(state([request("PENDING")]).state).toBe("REQUEST_PENDING"));
  it("maps approved without a loan to awaiting issuance",()=>expect(state([request("APPROVED")]).state).toBe("REQUEST_APPROVED_AWAITING_ISSUE"));
  it("gives active loans precedence over approved requests",()=>expect(state([request("APPROVED")],[loan("active")]).state).toBe("LOAN_ACTIVE"));
  for(const terminal of ["returned","revoked","expired"] as const)it(`${terminal} restores request availability`,()=>expect(state([request("APPROVED")],[loan(terminal)]).state).toBe("AVAILABLE_TO_REQUEST"));
  it("does not let an older pending request override a newer active loan",()=>expect(state([request("PENDING",1)],[loan("active",2)]).state).toBe("LOAN_ACTIVE"));
  it("does not let an older approved request override a terminal loan",()=>expect(state([request("APPROVED",1)],[loan("returned",2)]).state).toBe("AVAILABLE_TO_REQUEST"));
  it("uses a pending request newer than a terminal chain",()=>expect(state([request("PENDING",2)],[loan("returned",1)]).state).toBe("REQUEST_PENDING"));
  it("uses an approved request newer than a terminal chain",()=>expect(state([request("APPROVED",2)],[loan("returned",1)]).state).toBe("REQUEST_APPROVED_AWAITING_ISSUE"));
  it("permits retry after rejection",()=>expect(state([request("REJECTED")])).toMatchObject({state:"REQUEST_REJECTED",canRequest:true}));
  for(const terminal of ["CANCELLED","EXPIRED"] as const)it(`${terminal} requests are available`,()=>expect(state([request(terminal)]).state).toBe("AVAILABLE_TO_REQUEST"));
  it("fails closed for an invalid patron mapping",()=>expect(state([request("PENDING")],[],8).state).toBe("AVAILABLE_TO_REQUEST"));
  it("fails closed for an invalid biblio mapping",()=>expect(state([],[],7,0)).toMatchObject({state:"MAPPING_INVALID",canRequest:false}));
  it("fails closed for conflicting versions of one request",()=>expect(state([request("PENDING",2),request("APPROVED",2,{row_version:2})])).toMatchObject({state:"STATE_UNAVAILABLE",canRequest:false}));
  it("returns no plugin identities in the browser DTO",()=>expect(JSON.stringify(state([request("APPROVED")],[loan("active")]))).not.toMatch(/plugin|request_id|row_version|patron_id/i));
  it("correlates a stale local pending shadow with its authoritative returned loan",()=>{
    const [local]=mapLocalCatalogueRequests([{id:"portal-request",kohaPatronId:7,status:"PENDING",requestedAt:new Date("2026-07-26T00:00:00Z"),approvedAt:null,rejectedAt:null,expiresAt:null,updatedAt:new Date("2026-07-26T00:00:00Z"),ebook:{kohaBiblioId:3},issue:{pluginRequestId:9}}]);
    expect(state([local],[loan("returned",27,9)])).toMatchObject({state:"AVAILABLE_TO_REQUEST",canRequest:true});
  });
  it("keeps a newer unlinked local request pending after an older terminal chain",()=>{
    const requests=mapLocalCatalogueRequests([
      {id:"new-request",kohaPatronId:7,status:"PENDING",requestedAt:new Date("2026-07-28T00:00:00Z"),approvedAt:null,rejectedAt:null,expiresAt:null,updatedAt:new Date("2026-07-28T00:00:00Z"),ebook:{kohaBiblioId:3},issue:null},
      {id:"old-request",kohaPatronId:7,status:"APPROVED",requestedAt:new Date("2026-07-26T00:00:00Z"),approvedAt:new Date("2026-07-26T01:00:00Z"),rejectedAt:null,expiresAt:null,updatedAt:new Date("2026-07-26T01:00:00Z"),ebook:{kohaBiblioId:3},issue:{pluginRequestId:9}},
    ]);
    expect(state(requests,[loan("returned",27,9)])).toMatchObject({state:"REQUEST_PENDING",canRequest:false});
  });
});
