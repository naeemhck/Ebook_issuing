import type { AdminLoanDetailResponse, AdminLoanListResponse, AdminLoanStatus, AdminLoanSummary, CatalogSearchResponse, Ebook, EbookAccessRequest, EbookIssue, KohaPatron, LibrarianEbookRequest, MyEbookLoan } from "../types";

export class ApiError extends Error {
  constructor(public status:number,public code:string,message:string,public details?:unknown){super(message);this.name="ApiError";}
}

export function diagnosticReason(error:unknown){
  if(error instanceof ApiError)return{reason:error.code,status:error.status};
  if(error instanceof Error&&error.message==="SESSION_NOT_PERSISTED")return{reason:"SESSION_NOT_PERSISTED"};
  if(isAbortError(error))return{reason:"REQUEST_ABORTED"};
  return{reason:error instanceof TypeError?"NETWORK_ERROR":"UNEXPECTED_FRONTEND_ERROR"};
}

const messages:Record<number,string>={
  401:"Your session has expired. Please sign in again.",
  403:"You do not have access to this eBook.",
  404:"This eBook is not currently available.",
  409:"This eBook's digital file is not currently available.",
  415:"The eBook file is not in a supported format.",
  500:"The portal session service is temporarily unavailable.",
  502:"The library content service could not authenticate.",
  503:"The library content service is temporarily unavailable.",
  504:"The library content service took too long to respond."
};

export function safeMessage(error:unknown,fallback="The request could not be completed."){
  if(error instanceof ApiError)return messages[error.status]??error.message??fallback;
  return error instanceof TypeError?"The portal could not be reached. Check your connection and try again.":fallback;
}
export function loginMessage(error:unknown){
  if(error instanceof ApiError){
    if(error.code==="INVALID_CREDENTIALS"||error.status===401)return "Username/card number or password is incorrect.";
    if(error.code==="PASSWORD_EXPIRED")return "Your library account password has expired. Please contact the library.";
    if(error.code==="SESSION_STORE_ERROR"||error.status>=500)return "We could not sign you in. Please try again.";
  }
  return error instanceof TypeError?"We could not sign you in. Please try again.":"We could not sign you in. Please try again.";
}
export function catalogSearchMessage(error:unknown){
  if(error instanceof ApiError){
    if(error.status===400)return "Enter at least two characters to search.";
    if(error.status===401)return "Your session has expired. Please sign in again.";
    if(error.status===403)return "You do not have permission to search the catalogue.";
    if(error.status===404)return "No matching eBooks were found.";
    if(error.status===502)return "The library catalogue service could not authenticate.";
    if(error.status===503)return "The eBook catalogue is temporarily unavailable. Please try again.";
    if(error.status===504)return "The catalogue search took too long. Please try again.";
  }
  return "The eBook catalogue is temporarily unavailable. Please try again.";
}
export function readerSessionMessage(error:unknown){
  if(error instanceof ApiError){
    if(error.status===401)return "Your session has expired. Please sign in again.";
    if(error.status===403)return "You no longer have access to this eBook.";
    if(error.status===404)return "This eBook file is not currently available.";
    if(error.status===409)return "This eBook's digital file is temporarily unavailable.";
    if([502,503,504].includes(error.status))return "The library content service is temporarily unavailable.";
  }
  return error instanceof TypeError?"We could not connect to the portal. Check your connection and try again.":"The protected reader could not be opened.";
}
export function loanListMessage(error:unknown){
  if(error instanceof ApiError){
    if(error.status===401)return "Your session has expired. Please sign in again.";
    if([502,503,504].includes(error.status))return "Your loans could not be synchronized with the library service. Please try again.";
  }
  return "Your eBook loans could not be loaded. Please try again.";
}
export function adminLoanMessage(error:unknown){
  if(error instanceof ApiError){
    if(error.status===401)return "Your librarian session has expired. Please sign in again.";
    if(error.status===403)return "Your account is not authorized for eBook administration.";
    if(error.status===404)return "The selected loan no longer exists.";
    if(error.status===409)return error.code.includes("MAPPING")?"The loan cannot be restored because its eBook mapping is invalid.":"The requested loan action is not permitted in its current state.";
  }
  return "The eBook administration data could not be loaded. Please try again.";
}
export function isAbortError(error:unknown){return error instanceof Error&&error.name==="AbortError";}

async function parseJson(response:Response){
  if(response.status===204)return null;
  const type=response.headers.get("content-type")??"";
  if(!type.includes("json"))return null;
  try{return await response.json();}catch{return null;}
}

export async function requestJson<T>(path:string,init:RequestInit={}){
  if(!path.startsWith("/api/"))throw new Error("Frontend API requests must use relative portal API paths.");
  const response=await fetch(path,{...init,credentials:"include",headers:{...(init.body?{"Content-Type":"application/json"}:{}),...init.headers}});
  if(path==="/api/auth/patron/login")console.info("LOGIN_RESPONSE_RECEIVED",{status:response.status,ok:response.ok});
  const body=await parseJson(response);
  if(!response.ok){const backend=body?.error;throw new ApiError(response.status,String(backend?.code??"REQUEST_FAILED"),messages[response.status]??String(backend?.message??"The request could not be completed."));}
  return body as T;
}

export type SessionState={authenticated:boolean;user:KohaPatron|{role:"LIBRARIAN";username:string}|null};
export type CatalogueState={state:"AVAILABLE_TO_REQUEST"|"REQUEST_PENDING"|"REQUEST_APPROVED_AWAITING_ISSUE"|"LOAN_ACTIVE"|"REQUEST_REJECTED"|"MAPPING_INVALID"|"STATE_UNAVAILABLE";label:string;canRequest:boolean;canViewMyEbooks:boolean;dueAt:string|null;renewalCount:number|null};
export type ActiveIssueResult={hasActive:boolean;ebookRegistered:boolean;issue?:EbookIssue;ebook?:Ebook;catalogueState:CatalogueState};
export type EbookRequestResult={success:true;state:"pending"|"active";message:string;request:EbookAccessRequest|null;issue?:EbookIssue};
export type ReaderSession={token:string;readerToken:string;issueId:string;expiresAt:string;expires_at:number};
export type Progress={locationType:string;locationValue:string;totalSeconds:number};

export function patronSessionIsValid(state:SessionState|null|undefined):state is SessionState&{authenticated:true;user:KohaPatron}{
  return state?.authenticated===true&&state.user?.role==="PATRON";
}

export function patronSessionIsInvalid(state:SessionState|null|undefined){
  return state!==null&&state!==undefined&&!patronSessionIsValid(state);
}

function validSessionState(value:any):value is SessionState{
  if(!value||typeof value.authenticated!=="boolean"||!("user" in value))return false;
  if(!value.authenticated)return value.user===null;
  return !!value.user&&typeof value.user==="object"&&(value.user.role==="PATRON"||value.user.role==="LIBRARIAN");
}
async function restoreSession(signal?:AbortSignal):Promise<SessionState>{
  console.info("SESSION_RESTORE_STARTED");
  try{const state=await requestJson<SessionState>("/api/auth/me",{signal});if(!validSessionState(state))throw new ApiError(500,"SESSION_RESPONSE_INVALID","The portal returned an invalid session response.");console.info("SESSION_RESTORE_SUCCESS",{authenticated:state.authenticated,role:state.user?.role??null});return state;}
  catch(error){if(error instanceof ApiError&&error.status===401){console.info("SESSION_RESTORE_SUCCESS",{authenticated:false,role:null});return{authenticated:false,user:null};}console.warn("SESSION_RESTORE_FAILED",diagnosticReason(error));throw error;}
}

export const portalApi={
  session:restoreSession,
  patronLogin:(cardnumber:string,password:string,signal?:AbortSignal)=>requestJson<{authenticated:true;user:KohaPatron}>("/api/auth/patron/login",{method:"POST",body:JSON.stringify({cardnumber,password}),signal}),
  logout:()=>requestJson<null>("/api/auth/logout",{method:"POST"}),
  searchCatalog:(query:string,page=1,limit=12,signal?:AbortSignal)=>requestJson<CatalogSearchResponse>(`/api/catalog/search?q=${encodeURIComponent(query)}&page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,{signal}),
  resolveBiblio:(biblioId:number,signal?:AbortSignal)=>requestJson<{ebook:Ebook}>(`/api/ebooks/access?biblioId=${encodeURIComponent(String(biblioId))}`,{signal}),
  activeIssue:(ebookId:string,signal?:AbortSignal)=>requestJson<ActiveIssueResult>(`/api/issues/check-active?ebook_id=${encodeURIComponent(ebookId)}`,{signal}),
  requestEbook:(ebookId:string)=>requestJson<EbookRequestResult>("/api/ebook-requests",{method:"POST",body:JSON.stringify({ebook_id:ebookId})}),
  ebookRequests:(signal?:AbortSignal)=>requestJson<{requests:EbookAccessRequest[]}>("/api/ebook-requests",{signal}),
  adminEbookRequests:(status?:string,signal?:AbortSignal)=>requestJson<{requests:LibrarianEbookRequest[]}>(`/api/admin/ebook-requests${status?`?status=${encodeURIComponent(status)}`:""}`,{signal}),
  approveEbookRequest:(id:string)=>requestJson<{success:true;request:LibrarianEbookRequest;issue:EbookIssue}>(`/api/admin/ebook-requests/${encodeURIComponent(id)}/approve`,{method:"POST"}),
  rejectEbookRequest:(id:string,reason?:string)=>requestJson<{success:true;request:LibrarianEbookRequest}>(`/api/admin/ebook-requests/${encodeURIComponent(id)}/reject`,{method:"POST",body:JSON.stringify({reason})}),
  returnIssue:(issueId:string)=>requestJson<{success:true;issue:EbookIssue}>(`/api/issues/${encodeURIComponent(issueId)}/return`,{method:"POST"}),
  myLoans:(signal?:AbortSignal)=>requestJson<{loans:MyEbookLoan[]}>("/api/loans/my",{signal}),
  returnLoan:(loanId:string)=>requestJson<{success:true;loan:MyEbookLoan}>(`/api/loans/${encodeURIComponent(loanId)}/return`,{method:"POST"}),
  renewLoan:(loanId:string)=>requestJson<{success:true;loan:MyEbookLoan}>(`/api/loans/${encodeURIComponent(loanId)}/renew`,{method:"POST"}),
  createReaderSession:(issueId:string,ebookId:string)=>requestJson<ReaderSession>("/api/secure/request-token",{method:"POST",body:JSON.stringify({issue_id:issueId,ebook_id:ebookId})}),
  progress:(issueId:string,signal?:AbortSignal)=>requestJson<Progress>(`/api/issues/${encodeURIComponent(issueId)}/progress`,{signal}),
  saveProgress:(issueId:string,page:number,seconds:number)=>requestJson<{success:true}>("/api/reading-history",{method:"POST",body:JSON.stringify({issue_id:issueId,last_page:page,time_spent_seconds:seconds})}),
  adminLoans:(input:{page?:number;limit?:number;status?:AdminLoanStatus|"";search?:string;issuedFrom?:string;issuedTo?:string;expiresFrom?:string;expiresTo?:string},signal?:AbortSignal)=>{const params=new URLSearchParams({page:String(input.page??1),limit:String(input.limit??20)});if(input.status)params.set("status",input.status);if(input.search?.trim())params.set("search",input.search.trim());if(input.issuedFrom)params.set("issued_from",input.issuedFrom);if(input.issuedTo)params.set("issued_to",input.issuedTo);if(input.expiresFrom)params.set("expires_from",input.expiresFrom);if(input.expiresTo)params.set("expires_to",input.expiresTo);return requestJson<AdminLoanListResponse>(`/api/admin/loans?${params}`,{signal});},
  adminLoanDetail:(id:string,signal?:AbortSignal)=>requestJson<AdminLoanDetailResponse>(`/api/admin/loans/${encodeURIComponent(id)}`,{signal}),
  revokeAdminLoan:(id:string)=>requestJson<{success:true;loan:AdminLoanSummary;idempotent:boolean}>(`/api/admin/loans/${encodeURIComponent(id)}/revoke`,{method:"POST"}),
  restoreAdminLoan:(id:string)=>requestJson<{success:true;loan:AdminLoanSummary}>(`/api/admin/loans/${encodeURIComponent(id)}/restore`,{method:"POST"})
};

export function readOpacDestination(location:Pick<Location,"pathname"|"search">=window.location){
  const params=new URLSearchParams(location.search);const raw=params.get("biblioId")??params.get("biblio_id");
  if(raw===null)return {destination:null,biblioId:null,error:null};
  if(!/^\d+$/.test(raw)||Number(raw)<=0||!Number.isSafeInteger(Number(raw)))return {destination:`${location.pathname}${location.search}`,biblioId:null,error:"The Koha biblio ID must be a positive integer."};
  const destination=`${location.pathname}${location.search}`;
  return {destination:destination.startsWith("/")&&!destination.startsWith("//")?destination:"/",biblioId:Number(raw),error:null};
}

export function safeInternalDestination(value:string|null|undefined){return value?.startsWith("/")&&!value.startsWith("//")&&!value.includes("\\")?value:"/";}
