import express from "express";
import session from "express-session";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { z, ZodError } from "zod";
import crypto from "crypto";
import path from "path";
import { createServer as createViteServer } from "vite";
import { EbookRequestStatus, Prisma } from "@prisma/client";
import { digitalCirculationFeatureFlagDiagnostics, loadConfig, runtimeConfigurationDiagnostics, type AppConfig } from "./server/config.js";
import { KohaClient } from "./server/koha/KohaClient.js";
import { KohaFileService } from "./server/koha/KohaFileService.js";
import { KohaError } from "./server/koha/kohaErrors.js";
import { LoginTiming } from "./server/observability/loginTiming.js";
import { requireLibrarian, requirePatron, requirePatronOrLibrarian } from "./server/auth.js";
import { createSessionInfrastructure } from "./server/db/sessionStore.js";
import { disconnectDatabase, prisma, verifyDatabase } from "./server/db/prisma.js";
import { ebookRepository } from "./server/repositories/ebookRepository.js";
import { reportRepository } from "./server/repositories/reportRepository.js";
import { closeIssue, LendingError } from "./server/services/lendingService.js";
import { createReaderSession, validateReaderSession } from "./server/services/readerSessionService.js";
import { downloadJson, ebookJson, ebookRequestJson, issueJson, progressJson } from "./server/services/serializers.js";
import { startIssueExpiryJob } from "./server/jobs/expireIssues.js";
import { startAuthoritativeLoanExpiryJob } from "./server/jobs/expireAuthoritativeLoans.js";
import { syncKohaShadow } from "./server/services/kohaShadowService.js";
import { searchKohaEbooks } from "./server/services/catalogSearchService.js";
import { authorizeLoanAccess, isPluginAuthoritativeLoan, listPatronLoans, LoanAccessError, loanRepository, returnLoan, type LoanRecord } from "./server/services/loanLifecycleService.js";
import { AdminLoanError, getAdminLoanDetail, listAdminLoans, restoreAdminLoan, revokeAdminLoan } from "./server/services/adminLoanService.js";
import { approveEbookRequest, EbookRequestError, getLibrarianRequest, getPatronRequest, listLibrarianRequests, listPatronRequests, rejectEbookRequest, requestEbook } from "./server/services/ebookRequestService.js";
import { createEbookRequestHandler } from "./server/routes/ebookRequestRoute.js";
import { createKohaBackedEbookRequestServiceFactory } from "./server/services/kohaBackedEbookRequestFactory.js";
import { KohaDigitalCirculationClient } from "./server/koha/KohaDigitalCirculationClient.js";
import { LoanSyncError, syncAuthoritativeLoansForPatron } from "./server/services/digitalLoanSyncService.js";
import {
  assertVerifiedAuthoritativeEntitlement,
  invalidateReaderSessionsForLoan,
  verifyAuthoritativeReaderEntitlement,
  type VerifiedAuthoritativeEntitlement,
} from "./server/services/authoritativeReaderEntitlement.js";
import { returnAuthoritativePatronLoan } from "./server/services/authoritativePatronReturnService.js";
import { renewAuthoritativePatronLoan } from "./server/services/authoritativePatronRenewalService.js";
import type { SafePatronUser } from "./server/koha/kohaTypes.js";
import { getCatalogueState } from "./server/services/catalogueStateService.js";

/** Patron return accepts an empty body only — never browser-supplied patron/plugin identities. */
const patronLoanReturnBody = z.union([z.undefined(), z.null(), z.object({}).strict()]);

const sendError=(res:express.Response,status:number,code:string,message:string)=>res.status(status).json({error:{code,message}});
const login=z.object({cardnumber:z.string().trim().min(1).max(128),password:z.string().min(1).max(512)}).strict();
const librarian=z.object({username:z.string().trim().min(1).max(128),password:z.string().min(1).max(512)}).strict();
const issueChoice=z.object({issue_id:z.string().min(1),ebook_id:z.string().min(1).optional()}).strict();
const catalogSearch=z.object({q:z.string().trim().min(2).max(120).refine(value=>!/[\x00-\x1f\x7f]/.test(value),"control characters are not allowed"),page:z.coerce.number().int().min(1).max(10000).default(1),limit:z.coerce.number().int().min(1).max(25).default(12)}).strict();
const adminDate=z.string().trim().refine(value=>!Number.isNaN(Date.parse(value)),"invalid date").transform(value=>new Date(value));
const adminLoanFilters=z.object({page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(20),status:z.enum(["active","expired","returned","revoked"]).optional(),search:z.string().trim().max(120).refine(value=>!/[\x00-\x1f\x7f]/.test(value),"control characters are not allowed").optional(),issued_from:adminDate.optional(),issued_to:adminDate.optional(),expires_from:adminDate.optional(),expires_to:adminDate.optional()}).strict().refine(value=>!value.issued_from||!value.issued_to||value.issued_from<=value.issued_to,"issued date range is invalid").refine(value=>!value.expires_from||!value.expires_to||value.expires_from<=value.expires_to,"expiry date range is invalid");
const adminLoanId=z.string().uuid();
const requestId=z.string().uuid();
const requestFilters=z.object({status:z.enum(["pending","approved","rejected","cancelled","expired"]).optional()}).strict();
const rejection=z.object({reason:z.string().trim().max(500).refine(value=>!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),"control characters are not allowed").optional()}).strict();
const regenerateSession=(req:express.Request)=>new Promise<void>((resolve,reject)=>req.session.regenerate(error=>error?reject(error):resolve()));
const saveSession=(req:express.Request)=>new Promise<void>((resolve,reject)=>req.session.save(error=>error?reject(error):resolve()));
const destroySession=(req:express.Request)=>new Promise<void>((resolve,reject)=>req.session.destroy(error=>error?reject(error):resolve()));
const positiveBiblioId=(value:unknown)=>{const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)throw new LendingError("INVALID_BIBLIO_ID",400,"A positive Koha biblio ID is required.");return id;};
const validatedRange=(value:string|undefined)=>{if(value===undefined)return undefined;if(value.length>128||/[\r\n]/.test(value)||!/^bytes=\d+-\d*$/.test(value)||value.includes(","))throw new LendingError("INVALID_RANGE",416,"Only one valid Koha byte range is supported.");return value;};

export async function createApp(config:AppConfig=loadConfig(),options:{memorySessionStore?:boolean}={}){
  const app=express(); const koha=new KohaClient(config);const kohaFiles=new KohaFileService(config,koha); if(config.trustProxy)app.set("trust proxy",1);
  const validateLoanMapping=async(loan:LoanRecord)=>{try{await kohaFiles.getMetadata(loan.ebook.kohaBiblioId);return true;}catch(error){if(error instanceof KohaError&&["KOHA_ENDPOINT_NOT_FOUND","KOHA_MAPPING_UNAVAILABLE","KOHA_METADATA_INVALID","KOHA_CONTENT_INVALID"].includes(error.code))return false;throw error;}};
  const validateAndSyncLoanMapping=async(loan:LoanRecord)=>{const metadata=await kohaFiles.getMetadata(loan.ebook.kohaBiblioId);const shadow=await syncKohaShadow(metadata);return shadow.id===loan.ebookId;};
  const validateRequestMapping=async(ebook:any)=>{try{const metadata=await kohaFiles.getMetadata(ebook.kohaBiblioId);const shadow=await syncKohaShadow(metadata);return shadow.id===ebook.id;}catch(error){if(error instanceof KohaError&&["KOHA_ENDPOINT_NOT_FOUND","KOHA_MAPPING_UNAVAILABLE","KOHA_METADATA_INVALID","KOHA_CONTENT_INVALID"].includes(error.code))return false;throw error;}};
  const createKohaBackedRequestService=createKohaBackedEbookRequestServiceFactory({config,koha});
  const digitalCirculation=new KohaDigitalCirculationClient(config,koha);
  console.info("PORTAL_RUNTIME_CONFIGURATION", { ...digitalCirculationFeatureFlagDiagnostics(config), storage:"koha", expirySchedulerRunning:false, ...runtimeConfigurationDiagnostics(config) });
  const resolvePluginEntitlement=async(patron:SafePatronUser,loanId:string,ebookId?:string,validateMapping=validateLoanMapping):Promise<VerifiedAuthoritativeEntitlement|undefined>=>{
    const found=await loanRepository.findIssue(loanId);
    if(!found||!isPluginAuthoritativeLoan(found))return undefined;
    if(!config.digitalCirculationPluginReaderEnabled)return undefined;
    return verifyAuthoritativeReaderEntitlement({
      patron,
      localLoanId:loanId,
      ebookId,
      dependencies:{client:digitalCirculation,validateMapping},
    });
  };
  app.use(helmet({contentSecurityPolicy:config.nodeEnv==="production"?undefined:false}));
  app.use(express.json({limit:"1mb"}));
  let pool:any; let store:session.Store|undefined;
  if(!options.memorySessionStore&&config.nodeEnv!=="test"){const infrastructure=createSessionInfrastructure(config);pool=infrastructure.pool;store=infrastructure.store;await pool.query("SELECT 1");}
  // MemoryStore is permitted only for explicitly configured isolated unit tests.
  app.use(session({name:config.sessionCookieName,secret:config.sessionSecret,store,resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:config.nodeEnv==="production",path:"/",maxAge:7200000}}));
  app.locals.databasePool=pool;
  const limiter=rateLimit({windowMs:900000,limit:config.nodeEnv==="test"?1000:10,handler:(_q,r)=>sendError(r,429,"RATE_LIMITED","Too many login attempts. Please try again later.")});
  app.get("/api/health",async(_q,r,n)=>{try{await verifyDatabase();const features=digitalCirculationFeatureFlagDiagnostics(config);const scheduler=app.locals.authoritativeExpiryState??{enabled:false,running:false,lastRun:null};r.json({status:"ok",service:"koha-ebook-portal",database:"connected",storage:"koha",digitalCirculation:features,authoritativeExpiryScheduler:scheduler,features:{requests:features.requestsEnabled,loans:features.loansEnabled,reader:features.readerEnabled,returns:features.returnsEnabled,renewals:features.renewalsEnabled,expiry:features.expiryEnabled},schedulers:{expiry:{enabled:scheduler.enabled,running:scheduler.running}},runtimeConfiguration:runtimeConfigurationDiagnostics(config)});}catch(e){n(e);}});
  app.get("/api/auth/me",(q,r)=>r.json({authenticated:!!q.session.user,user:q.session.user??null}));
  app.get("/api/capabilities",requirePatronOrLibrarian,(_q,r)=>r.json({catalogMode:"koha"}));
  app.post("/api/auth/patron/login",limiter,async(q,r,n)=>{const timing=new LoginTiming("PATRON");r.once("finish",()=>timing.response(r.statusCode));try{const b=await timing.measure("INPUT_VALIDATION",()=>login.parse(q.body));const user=await koha.authenticatePatron(b.cardnumber,b.password,timing);if(!user)return sendError(r,401,"INVALID_CREDENTIALS","The supplied Koha credentials are invalid.");try{await timing.measure("SESSION_REGENERATION",()=>regenerateSession(q));q.session.user=user;await timing.measure("SESSION_SAVE",()=>saveSession(q));}catch(error){return sendError(r,503,"SESSION_STORE_ERROR","Authentication succeeded, but the portal could not create a login session.");}return r.json({authenticated:true,user});}catch(e){n(e);}});
  app.post("/api/auth/librarian/login",limiter,async(q,r,n)=>{const timing=new LoginTiming("LIBRARIAN");r.once("finish",()=>timing.response(r.statusCode));try{const b=await timing.measure("INPUT_VALIDATION",()=>librarian.parse(q.body));if(!await koha.verifyLibrarianCredentials(b.username,b.password,timing))return sendError(r,401,"INVALID_CREDENTIALS","The supplied Koha credentials are invalid.");const user={role:"LIBRARIAN" as const,username:b.username};try{await timing.measure("SESSION_REGENERATION",()=>regenerateSession(q));q.session.user=user;await timing.measure("SESSION_SAVE",()=>saveSession(q));}catch(error){return sendError(r,503,"SESSION_STORE_ERROR","Authentication succeeded, but the portal could not create a login session.");}return r.json({authenticated:true,user});}catch(e){n(e);}});
  app.post("/api/auth/logout",async(q,r)=>{try{await destroySession(q);}catch(error){console.error("SESSION_DESTROY_FAILED",error instanceof Error?error.message:"session store error");return sendError(r,503,"SESSION_STORE_ERROR","The portal could not complete logout.");}r.clearCookie(config.sessionCookieName,{httpOnly:true,sameSite:"lax",secure:config.nodeEnv==="production",path:"/"});return r.status(204).end();});
  app.get("/api/admin/config/status",requireLibrarian,(_q,r)=>r.json({kohaApiUrl:config.kohaApiUrl,hasClientId:!!config.kohaClientId,hasClientSecret:!!config.kohaClientSecret,useSimulatedKoha:config.useSimulatedKoha,digitalCirculation:digitalCirculationFeatureFlagDiagnostics(config),authoritativeExpiryScheduler:app.locals.authoritativeExpiryState??{enabled:false,running:false,lastRun:null}}));
  app.get("/api/admin/koha/health",requireLibrarian,async(_q,r)=>{try{r.json({connected:await koha.healthCheck()});}catch{r.json({connected:false});}});
  app.get("/api/admin/database/health",requireLibrarian,async(_q,r)=>{try{await verifyDatabase();r.json({connected:true});}catch{r.status(503).json({connected:false});}});
  app.get("/api/koha/biblios/:id",requirePatronOrLibrarian,async(q,r,n)=>{try{const m=await kohaFiles.getMetadata(positiveBiblioId(q.params.id));r.json({biblionumber:String(m.biblioId),title:m.title,author:"Unknown Author",publisher:"N/A",publicationyear:"N/A",isbn:"N/A",pages:"N/A",subject:"eBook",fileAvailable:true});}catch(e){n(e);}});
  app.get("/api/ebooks/access",requirePatron,async(q,r,n)=>{try{const metadata=await kohaFiles.getMetadata(positiveBiblioId(q.query.biblioId));const ebook=await syncKohaShadow(metadata);r.json({ebook:ebookJson(ebook)});}catch(e){n(e);}});
  app.get("/api/catalog/search",requirePatron,async(q,r,n)=>{try{const input=catalogSearch.parse(q.query);return r.json(await searchKohaEbooks({query:input.q,page:input.page,limit:input.limit,koha,kohaFiles}));}catch(e){n(e);}});
  app.get("/api/admin/loans",requireLibrarian,async(q,r,n)=>{try{const input=adminLoanFilters.parse(q.query);const actor=(q.session.user as any).username;r.json(await listAdminLoans({actor,page:input.page,limit:input.limit,status:input.status,search:input.search,issuedFrom:input.issued_from,issuedTo:input.issued_to,expiresFrom:input.expires_from,expiresTo:input.expires_to}));}catch(e){n(e);}});
  app.get("/api/admin/loans/:id",requireLibrarian,async(q,r,n)=>{try{const id=adminLoanId.parse(q.params.id);r.json(await getAdminLoanDetail({id,actor:(q.session.user as any).username,validateMapping:validateLoanMapping}));}catch(e){n(e);}});
  app.post("/api/admin/loans/:id/revoke",requireLibrarian,async(q,r,n)=>{try{const id=adminLoanId.parse(q.params.id);r.json({success:true,...await revokeAdminLoan({id,actor:(q.session.user as any).username})});}catch(e){n(e);}});
  app.post("/api/admin/loans/:id/restore",requireLibrarian,async(q,r,n)=>{try{const id=adminLoanId.parse(q.params.id);r.json({success:true,...await restoreAdminLoan({id,actor:(q.session.user as any).username,validateMapping:validateLoanMapping})});}catch(e){n(e);}});
  app.get("/api/loans/my",requirePatron,async(q,r,n)=>{try{const patron=q.session.user as SafePatronUser;const loans=config.digitalCirculationPluginLoansEnabled?await syncAuthoritativeLoansForPatron(patron,{client:digitalCirculation,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,pluginReturnsEnabled:config.digitalCirculationPluginReturnsEnabled,pluginRenewalsEnabled:config.digitalCirculationPluginRenewalsEnabled===true,validateMapping:validateLoanMapping}):await listPatronLoans({patronId:patron.kohaPatronId,validateMapping:validateLoanMapping,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,pluginReturnsEnabled:config.digitalCirculationPluginReturnsEnabled,pluginRenewalsEnabled:false,pluginRenewalCapabilityEnabled:false,verifyPluginEntitlement:config.digitalCirculationPluginReaderEnabled?async(loan)=>{try{await verifyAuthoritativeReaderEntitlement({patron,localLoanId:loan.id,dependencies:{client:digitalCirculation,validateMapping:validateLoanMapping}});return true;}catch(error){if(error instanceof LoanAccessError&&error.status===503)throw error;return false;}}:undefined});r.json({loans});}catch(error){console.warn("LOAN_LIST_FAILED",{code:error instanceof KohaError?error.code:error instanceof LoanAccessError?error.code:error instanceof LoanSyncError?error.code:"INTERNAL"});n(error);}});
  app.post("/api/loans/:loanId/return",requirePatron,async(q,r,n)=>{try{
    patronLoanReturnBody.parse(q.body);
    const patron=q.session.user as SafePatronUser;
    const result=await returnLoan({
      loanId:q.params.loanId,
      patronId:patron.kohaPatronId,
      pluginReturnsEnabled:config.digitalCirculationPluginReturnsEnabled,
      authoritativeReturn:config.digitalCirculationPluginReturnsEnabled
        ?async({loanId})=>returnAuthoritativePatronLoan({
          patron,
          localLoanId:loanId,
          dependencies:{
            client:digitalCirculation,
            pluginReturnsEnabled:config.digitalCirculationPluginReturnsEnabled,
          },
        })
        :undefined,
    });
    r.json({success:true,loan:result.normalized});
  }catch(error){n(error);}});
  app.post("/api/loans/:loanId/renew",requirePatron,async(q,r,n)=>{try{
    patronLoanReturnBody.parse(q.body);
    const patron=q.session.user as SafePatronUser;
    const capability=await digitalCirculation.getLifecycleCapabilities().catch(()=>undefined);
    const result=await renewAuthoritativePatronLoan({
      patron,
      localLoanId:q.params.loanId,
      dependencies:{
        client:digitalCirculation,
        pluginRenewalsEnabled:config.digitalCirculationPluginRenewalsEnabled===true&&capability?.renewalsEnabled===true,
        maximumRenewals:capability?.maximumRenewals,
      },
    });
    r.json({success:true,loan:result.normalized});
  }catch(error){n(error);}});
  app.get("/api/issues/check-active",requirePatron,async(q,r,n)=>{try{
    const user=q.session.user as SafePatronUser;const ebook=await ebookRepository.get(String(q.query.ebook_id??""));
    if(!ebook)return r.json({hasActive:false,ebookRegistered:false,catalogueState:{state:"STATE_UNAVAILABLE",label:"State unavailable",canRequest:false,canViewMyEbooks:false,dueAt:null,renewalCount:null}});
    const state=await getCatalogueState({patron:user,ebookId:ebook.id,biblioId:ebook.kohaBiblioId,client:digitalCirculation,pluginRequestSyncEnabled:config.digitalCirculationPluginLoansEnabled,pluginLoansEnabled:config.digitalCirculationPluginLoansEnabled,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,pluginReturnsEnabled:config.digitalCirculationPluginReturnsEnabled,pluginRenewalsEnabled:config.digitalCirculationPluginRenewalsEnabled===true,validateMapping:validateLoanMapping});
    return r.json({hasActive:state.state==="LOAN_ACTIVE",issue:state.issue?issueJson(state.issue):undefined,ebookRegistered:true,ebook:ebookJson(ebook),catalogueState:{...state,issue:undefined}});
  }catch(e){n(e);}});
  const createRequest=createEbookRequestHandler({
    digitalCirculationPluginRequestsEnabled:config.digitalCirculationPluginRequestsEnabled,
    getLegacyEbook:ebookRepository.get,
    validateLegacyMapping:validateRequestMapping,
    requestLegacy:requestEbook,
    createKohaBackedService:createKohaBackedRequestService,
    serializeRequest:request=>ebookRequestJson(request),
    serializeIssue:issue=>issueJson(issue),
  });
  app.post("/api/ebook-requests",requirePatron,createRequest);
  app.post("/api/issues",requirePatron,createRequest);
  app.get("/api/ebook-requests",requirePatron,async(q,r,n)=>{try{r.json({requests:(await listPatronRequests((q.session.user as any).kohaPatronId)).map(item=>ebookRequestJson(item))});}catch(e){n(e);}});
  app.get("/api/ebook-requests/:id",requirePatron,async(q,r,n)=>{try{r.json({request:ebookRequestJson(await getPatronRequest(requestId.parse(q.params.id),(q.session.user as any).kohaPatronId))});}catch(e){n(e);}});
  app.get("/api/admin/ebook-requests",requireLibrarian,async(q,r,n)=>{try{const filters=requestFilters.parse(q.query);const status=(filters.status?filters.status.toUpperCase():"PENDING") as EbookRequestStatus;r.json({requests:(await listLibrarianRequests(status)).map(item=>ebookRequestJson(item,true))});}catch(e){n(e);}});
  app.get("/api/admin/ebook-requests/:id",requireLibrarian,async(q,r,n)=>{try{r.json({request:ebookRequestJson(await getLibrarianRequest(requestId.parse(q.params.id)),true)});}catch(e){n(e);}});
  app.post("/api/admin/ebook-requests/:id/approve",requireLibrarian,async(q,r,n)=>{try{const id=requestId.parse(q.params.id);const current=await getLibrarianRequest(id);const patron=await koha.findPatronByCardnumber(current.patronCardnumberSnapshot);if(!patron||String(patron.patron_id)!==String(current.kohaPatronId))throw new EbookRequestError("PATRON_NOT_FOUND",409,"The Koha patron is no longer valid.");if(!await validateRequestMapping(current.ebook)){console.warn("EBOOK_REQUEST_APPROVAL_MAPPING_INVALID",{requestId:id,ebookId:current.ebookId,actor:(q.session.user as any).username});throw new EbookRequestError("INVALID_MAPPING",409,"The protected eBook mapping is no longer valid.");}const approved=await approveEbookRequest(id,(q.session.user as any).username);r.json({success:true,request:ebookRequestJson(approved,true),issue:issueJson(approved.issue)});}catch(e){n(e);}});
  app.post("/api/admin/ebook-requests/:id/reject",requireLibrarian,async(q,r,n)=>{try{const body=rejection.parse(q.body);const rejected=await rejectEbookRequest(requestId.parse(q.params.id),(q.session.user as any).username,body.reason);r.json({success:true,request:ebookRequestJson(rejected,true)});}catch(e){n(e);}});
  app.post("/api/issues/:id/return",requirePatronOrLibrarian,async(q,r,n)=>{try{const issue=await closeIssue(q.params.id,q.session.user);r.json({success:true,issue:issueJson(issue)});}catch(e){n(e);}});
  app.post("/api/secure/request-token",requirePatron,async(q,r,n)=>{try{const b=issueChoice.parse(q.body);const patron=q.session.user as SafePatronUser;const verified=await resolvePluginEntitlement(patron,b.issue_id,b.ebook_id,validateAndSyncLoanMapping);const x=await createReaderSession(b.issue_id,String(patron.kohaPatronId),b.ebook_id,config.pdfReaderIdleTimeoutMs??300000,validateAndSyncLoanMapping,{pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,verifiedEntitlement:verified});r.json({success:true,token:x.token,readerToken:x.token,issueId:b.issue_id,expiresAt:x.expiresAt.toISOString(),expires_at:x.expiresAt.getTime()});}catch(e){n(e);}});
  const streamPdf:express.RequestHandler=async(q,r,n)=>{try{const header=q.headers.authorization??"";if(!header.startsWith("Bearer "))return sendError(r,401,"READER_TOKEN_REQUIRED","A reader token is required.");const patron=q.session.user as SafePatronUser;let verified:VerifiedAuthoritativeEntitlement|undefined;try{verified=await resolvePluginEntitlement(patron,q.params.issueId,undefined,validateLoanMapping);}catch(error){if(error instanceof LoanAccessError&&error.status===403){await invalidateReaderSessionsForLoan(q.params.issueId).catch(()=>undefined);}throw error;}const s=await validateReaderSession(header.slice(7),String(patron.kohaPatronId),q.params.issueId,config.pdfReaderIdleTimeoutMs??300000,validateLoanMapping,{pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,verifiedEntitlement:verified});const common={"Cache-Control":"private, no-store","Pragma":"no-cache","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin"};r.set(common);const upstream=await kohaFiles.getContent({biblioId:s.issue.ebook.kohaBiblioId,method:q.method==="HEAD"?"HEAD":"GET",range:validatedRange(q.headers.range)});for(const name of ["content-type","content-length","content-range","accept-ranges","content-disposition","etag","last-modified"]){const value=upstream.headers.get(name);if(value!==null)r.setHeader(name,value);}r.status(upstream.status);if(upstream.status===416)return sendError(r,416,"RANGE_NOT_SATISFIABLE","The requested range is unavailable.");if(q.method==="HEAD"||!upstream.body)return r.end();return KohaFileService.nodeStream(upstream.body).on("error",n).pipe(r);}catch(e){n(e);}};
  app.get("/api/reader/:issueId/document",requirePatron,streamPdf);app.head("/api/reader/:issueId/document",requirePatron,streamPdf);
  app.get("/api/secure/stream-pdf",requirePatron,(_q,r)=>sendError(r,410,"READER_TOKEN_QUERY_DISABLED","Reader tokens are no longer accepted in query parameters."));
  app.get("/api/issues/:issueId/progress",requirePatron,async(q,r,n)=>{try{const patron=q.session.user as SafePatronUser;const verified=await resolvePluginEntitlement(patron,q.params.issueId);const access=await authorizeLoanAccess({loanId:q.params.issueId,patronId:patron.kohaPatronId,validateMapping:validateLoanMapping,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,verifiedEntitlement:verified,assertVerifiedEntitlement:assertVerifiedAuthoritativeEntitlement});const p=await prisma.readingProgress.findUnique({where:{issueId:access.loan.id}});r.json({locationType:p?.locationType??"PDF_PAGE",locationValue:p?.locationValue??"1",totalSeconds:p?.totalSeconds??0});}catch(e){n(e);}});
  app.post("/api/reading-history",requirePatron,async(q,r,n)=>{try{const patron=q.session.user as SafePatronUser;const verified=await resolvePluginEntitlement(patron,q.body.issue_id);const access=await authorizeLoanAccess({loanId:q.body.issue_id,patronId:patron.kohaPatronId,validateMapping:validateLoanMapping,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,verifiedEntitlement:verified,assertVerifiedEntitlement:assertVerifiedAuthoritativeEntitlement});const issue=access.loan;const p=await prisma.readingProgress.upsert({where:{issueId:issue.id},create:{issueId:issue.id,locationType:"PAGE",locationValue:String(Number(q.body.last_page)||1),totalSeconds:Number(q.body.time_spent_seconds)||0,lastOpenedAt:new Date()},update:{locationValue:String(Number(q.body.last_page)||1),totalSeconds:{increment:Number(q.body.time_spent_seconds)||0},lastOpenedAt:new Date()},include:{issue:{include:{ebook:true}}}});await prisma.accessEvent.create({data:{issueId:issue.id,ebookId:issue.ebookId,kohaPatronId:issue.kohaPatronId,eventType:"PROGRESS_UPDATED",result:"ALLOWED"}});r.json({success:true,history:progressJson(p)});}catch(e){n(e);}});
  app.post("/api/download-logs",requirePatron,async(q,r,n)=>{try{const patron=q.session.user as SafePatronUser;const verified=await resolvePluginEntitlement(patron,q.body.issue_id);const access=await authorizeLoanAccess({loanId:q.body.issue_id,patronId:patron.kohaPatronId,validateMapping:validateLoanMapping,pluginReaderEnabled:config.digitalCirculationPluginReaderEnabled,verifiedEntitlement:verified,assertVerifiedEntitlement:assertVerifiedAuthoritativeEntitlement});const issue=access.loan;const ip=crypto.createHash("sha256").update(`${config.sessionSecret}:${q.ip}`).digest("hex");const d=await prisma.downloadLog.create({data:{issueId:issue.id,allowed:issue.ebook.downloadAllowed,ipAddressHash:ip},include:{issue:{include:{ebook:true}}}});await prisma.accessEvent.create({data:{issueId:issue.id,ebookId:issue.ebookId,kohaPatronId:issue.kohaPatronId,eventType:"DOWNLOAD_ATTEMPTED",result:issue.ebook.downloadAllowed?"ALLOWED":"DENIED"}});r.json({success:true,log:downloadJson(d)});}catch(e){n(e);}});
  app.get("/api/reports/issues",requireLibrarian,async(_q,r,n)=>{try{r.json((await reportRepository.issues()).map(issueJson));}catch(e){n(e);}}); app.get("/api/reports/reading-history",requireLibrarian,async(_q,r,n)=>{try{r.json((await reportRepository.progress()).map(progressJson));}catch(e){n(e);}}); app.get("/api/reports/downloads",requireLibrarian,async(_q,r,n)=>{try{r.json((await reportRepository.downloads()).map(downloadJson));}catch(e){n(e);}});
  app.use("/storage",(_q,r)=>sendError(r,404,"NOT_FOUND","Not found."));
  app.use((e:any,_q:express.Request,r:express.Response,_n:express.NextFunction)=>{if(e instanceof ZodError)return sendError(r,400,"INVALID_INPUT","The request contains invalid fields.");if(e instanceof EbookRequestError)return sendError(r,e.status,e.code,e.message);if(e instanceof AdminLoanError)return sendError(r,e.status,e.code,e.message);if(e instanceof LoanAccessError)return sendError(r,e.status,e.code,e.message);if(e instanceof LoanSyncError)return sendError(r,e.status,e.code,e.message);if(e instanceof LendingError)return sendError(r,e.status,e.code,e.message);if(e instanceof KohaError){const status=e.code==="INVALID_CREDENTIALS"?401:e.code==="PASSWORD_EXPIRED"?403:e.code==="KOHA_ENDPOINT_NOT_FOUND"?404:e.code==="KOHA_MAPPING_UNAVAILABLE"?409:e.code==="KOHA_CONTENT_INVALID"?415:e.code==="KOHA_TIMEOUT"?504:e.code==="KOHA_UNAVAILABLE"?503:502;return sendError(r,status,e.code,e.message);}if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==="P2002")return sendError(r,409,"DUPLICATE_RECORD","A record with this identifier already exists.");console.error("Request failed:",e instanceof Error?e.message:"unknown error");return sendError(r,500,"INTERNAL_ERROR","The request could not be completed.");});return app;
}
export async function startServer(){const config=loadConfig();await verifyDatabase();const app=await createApp(config);const job=config.issueExpiryJobEnabled?startIssueExpiryJob(config.issueExpiryJobIntervalMs):undefined;const koha=new KohaClient(config);const digitalCirculation=new KohaDigitalCirculationClient(config,koha);const authoritativeExpiryJob=startAuthoritativeLoanExpiryJob({enabled:config.digitalCirculationPluginExpiryEnabled===true,intervalMs:config.digitalCirculationPluginExpiryIntervalMs??300000,client:digitalCirculation});app.locals.authoritativeExpiryState=authoritativeExpiryJob.state;const vite=config.nodeEnv!=="production"?await createViteServer({server:{middlewareMode:true},appType:"spa"}):undefined;if(vite)app.use(vite.middlewares);else{const dist=path.join(process.cwd(),"dist");app.use(express.static(dist));app.get("*",(_q,r)=>r.sendFile(path.join(dist,"index.html")));}const server=app.listen(config.port,"0.0.0.0",()=>console.log(`Server running on http://localhost:${config.port}`));let shuttingDown=false;const shutdown=async()=>{if(shuttingDown)return;shuttingDown=true;job?.stop();authoritativeExpiryJob.stop();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await vite?.close();await app.locals.databasePool?.end();await disconnectDatabase();};process.once("SIGINT",()=>void shutdown());process.once("SIGTERM",()=>void shutdown());return server;}
const entryFile=path.basename(process.argv[1]??"");
if(!process.env.VITEST&&(entryFile==="server.ts"||entryFile==="server.cjs"))startServer().catch(e=>{console.error(`Startup failed: ${e instanceof Error?e.message:"database unavailable"}`);process.exitCode=1;});
