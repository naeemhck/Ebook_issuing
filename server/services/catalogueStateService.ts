import { randomUUID } from "node:crypto";
import type { EbookIssue } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import type { KohaDigitalRequestListItem, SafePatronUser } from "../koha/kohaTypes.js";
import { syncAuthoritativeLoansForPatron } from "./digitalLoanSyncService.js";
import type { BrowserLoan, MappingValidator } from "./loanLifecycleService.js";

export type CatalogueEffectiveState =
  | "AVAILABLE_TO_REQUEST" | "REQUEST_PENDING" | "REQUEST_APPROVED_AWAITING_ISSUE"
  | "LOAN_ACTIVE" | "REQUEST_REJECTED" | "MAPPING_INVALID" | "STATE_UNAVAILABLE";

export type CatalogueStateDto = {
  state: CatalogueEffectiveState;
  label: string;
  canRequest: boolean;
  canViewMyEbooks: boolean;
  dueAt: string | null;
  renewalCount: number | null;
  issue: EbookIssue | null;
};

const available = ():CatalogueStateDto=>({state:"AVAILABLE_TO_REQUEST",label:"Request eBook",canRequest:true,canViewMyEbooks:false,dueAt:null,renewalCount:null,issue:null});

/** Pure authoritative precedence. IDs are monotonic; linkage wins over timestamps. */
export function projectCatalogueState(input:{
  patronId:number;biblioId:number;requests:KohaDigitalRequestListItem[];loans:(BrowserLoan&{pluginRequestId?:number|null})[];issue?:EbookIssue|null;
}):CatalogueStateDto{
  if(!Number.isSafeInteger(input.patronId)||input.patronId<=0||!Number.isSafeInteger(input.biblioId)||input.biblioId<=0)
    return{...available(),state:"MAPPING_INVALID",label:"State unavailable",canRequest:false};
  const requests=input.requests.filter(item=>item.patron_id===input.patronId&&item.biblio_id===input.biblioId).sort((a,b)=>Date.parse(b.requested_at)-Date.parse(a.requested_at)||b.request_id-a.request_id||b.row_version-a.row_version);
  if(requests.some((item,index)=>index>0&&item.request_id===requests[index-1].request_id&&item.row_version!==requests[index-1].row_version))
    return{...available(),state:"STATE_UNAVAILABLE",label:"State unavailable",canRequest:false};
  const loans=input.loans.filter(item=>Number(item.biblio_id)===input.biblioId);
  const active=loans.filter(item=>item.status==="active").sort((a,b)=>Date.parse(b.issued_at)-Date.parse(a.issued_at))[0];
  if(active)return{state:"LOAN_ACTIVE",label:"View in My eBooks",canRequest:false,canViewMyEbooks:true,dueAt:active.due_at,renewalCount:active.renewal_count??0,issue:input.issue??null};
  const latestRequest=requests[0];
  if(!latestRequest)return available();
  const linkedTerminal=loans.some(loan=>["returned","revoked","expired"].includes(loan.status)&&
    (loan.pluginRequestId!=null?loan.pluginRequestId===latestRequest.request_id:latestRequest.requested_at<=loan.issued_at));
  if(linkedTerminal)return available();
  if(latestRequest.status==="PENDING")return{...available(),state:"REQUEST_PENDING",label:"Waiting for librarian approval",canRequest:false};
  if(latestRequest.status==="APPROVED")return{...available(),state:"REQUEST_APPROVED_AWAITING_ISSUE",label:"Approved — awaiting issuance",canRequest:false};
  if(latestRequest.status==="REJECTED")return{...available(),state:"REQUEST_REJECTED",label:"Request rejected — request again"};
  return available();
}

async function listAllRequests(client:Pick<KohaDigitalCirculationClient,"listPatronDigitalRequests">,patronId:number){
  const requests:KohaDigitalRequestListItem[]=[];let page=1;let pages=1;
  do{
    if(page>50)throw new Error("CATALOGUE_REQUEST_PAGINATION_INVALID");
    const result=await client.listPatronDigitalRequests({patronId,page,perPage:100,correlationId:randomUUID()});
    if(!result.ok)throw new Error("CATALOGUE_REQUEST_STATE_UNAVAILABLE");
    if(page===1)pages=result.response.pagination.total_pages;
    if(result.response.pagination.total_pages!==pages)throw new Error("CATALOGUE_REQUEST_PAGINATION_INVALID");
    requests.push(...result.response.requests);page++;
  }while(page<=pages);
  return requests;
}

export function mapLocalCatalogueRequests(items:Array<{
  id:string;kohaPatronId:number;status:"PENDING"|"APPROVED"|"REJECTED"|"CANCELLED"|"EXPIRED";
  requestedAt:Date;approvedAt:Date|null;rejectedAt:Date|null;expiresAt:Date|null;updatedAt:Date;
  ebook:{kohaBiblioId:number};issue:{pluginRequestId:number|null}|null;
}>):KohaDigitalRequestListItem[]{
  return items.map((item,index)=>({
    request_id:item.issue?.pluginRequestId??-(index+1),
    portal_request_id:item.id,
    patron_id:item.kohaPatronId,
    biblio_id:item.ebook.kohaBiblioId,
    status:item.status,
    requested_at:item.requestedAt.toISOString(),
    approved_at:item.approvedAt?.toISOString()??null,
    rejected_at:item.rejectedAt?.toISOString()??null,
    expires_at:item.expiresAt?.toISOString()??null,
    row_version:1,
    updated_at:item.updatedAt.toISOString(),
  }));
}

export async function getCatalogueState(input:{
  patron:SafePatronUser;ebookId:string;biblioId:number;
  client:Pick<KohaDigitalCirculationClient,"listPatronDigitalRequests"|"listPatronDigitalLoans"> & Partial<Pick<KohaDigitalCirculationClient,"getLifecycleCapabilities">>;
  /** Read-only request state is independent from patron request creation. */
  pluginRequestSyncEnabled:boolean;pluginLoansEnabled:boolean;pluginReaderEnabled:boolean;pluginReturnsEnabled:boolean;pluginRenewalsEnabled:boolean;validateMapping:MappingValidator;
}):Promise<CatalogueStateDto>{
  const patronId=Number(input.patron.kohaPatronId);
  try{
    const [authoritativeRequests,loans]=await Promise.all([
      input.pluginRequestSyncEnabled?listAllRequests(input.client,patronId):Promise.resolve([]),
      input.pluginLoansEnabled?syncAuthoritativeLoansForPatron(input.patron,{client:input.client,pluginReaderEnabled:input.pluginReaderEnabled,pluginReturnsEnabled:input.pluginReturnsEnabled,pluginRenewalsEnabled:input.pluginRenewalsEnabled,validateMapping:input.validateMapping}):Promise.resolve([]),
    ]);
    const localRequests=input.pluginRequestSyncEnabled?[]:await prisma.ebookAccessRequest.findMany({where:{kohaPatronId:patronId},include:{ebook:true,issue:{select:{pluginRequestId:true}}},orderBy:{requestedAt:"desc"}});
    const requests:KohaDigitalRequestListItem[]=input.pluginRequestSyncEnabled?authoritativeRequests:mapLocalCatalogueRequests(localRequests);
    const issues=await prisma.ebookIssue.findMany({where:{kohaPatronId:patronId},orderBy:[{issuedAt:"desc"},{updatedAt:"desc"}]});
    const links=new Map(issues.map(issue=>[issue.id,issue.pluginRequestId]));
    const correlated=loans.map(loan=>({...loan,pluginRequestId:links.get(loan.reader_issue_id)}));
    const issue=issues.find(item=>item.ebookId===input.ebookId)??null;
    return projectCatalogueState({patronId,biblioId:input.biblioId,requests,loans:correlated,issue});
  }catch{
    return{...available(),state:"STATE_UNAVAILABLE",label:"State unavailable",canRequest:false};
  }
}
