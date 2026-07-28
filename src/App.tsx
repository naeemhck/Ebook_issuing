import React, { lazy, Suspense, useState, useEffect, useRef, useCallback } from "react";
import { 
  Book, 
  BookOpen, 
  Database, 
  Settings, 
  TrendingUp, 
  Users, 
  FileText, 
  Download, 
  Eye, 
  AlertTriangle, 
  Search, 
  Plus, 
  Clock, 
  RotateCcw, 
  CheckCircle, 
  XCircle, 
  Lock, 
  ShieldCheck,
  User, 
  HelpCircle, 
  ArrowRight,
  RefreshCw,
  LogOut,
  ChevronLeft,
  ChevronRight
} from "lucide-react";
import { Ebook, EbookIssue, ReadingHistory, DownloadLog, KohaPatron, CatalogSearchResult, MyEbookLoan } from "./types";
import { MyEbooks } from "./components/MyEbooks";
import { StudentDashboard } from "./components/StudentDashboard";
import { AdminStatusBadge } from "./components/admin/AdminStatusBadge";
import { LibrarianPageHeader } from "./components/admin/LibrarianPageHeader";
import { useAccessibleDialog } from "./components/admin/useAccessibleDialog";
import { ApiError, catalogSearchMessage, diagnosticReason, isAbortError, loanListMessage, loginMessage, patronSessionIsInvalid, patronSessionIsValid, portalApi, readerSessionMessage, readOpacDestination, safeInternalDestination, safeMessage, type CatalogueState } from "./api/portalApi";
import comsatsLogo from "./assets/comsats-logo.png";

const PdfReader=lazy(()=>import("./components/PdfReader").then(module=>({default:module.PdfReader})));
const AdminEbookDashboard=lazy(()=>import("./components/AdminEbookDashboard").then(module=>({default:module.AdminEbookDashboard})));
const AdminEbookRequests=lazy(()=>import("./components/AdminEbookRequests").then(module=>({default:module.AdminEbookRequests})));

function ReaderSessionClock(){const[seconds,setSeconds]=useState(0);useEffect(()=>{const timer=window.setInterval(()=>setSeconds(value=>value+1),1000);return()=>window.clearInterval(timer);},[]);return <span>SESSION: {Math.floor(seconds/60)}m {seconds%60}s</span>;}

function studentTabFromLocation(pathname = window.location.pathname) {
  if (pathname === "/dashboard" || pathname === "/") return "dashboard";
  if (pathname === "/my-ebooks") return "loans";
  return "catalog";
}

async function safeResponseJson(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  return contentType.includes("application/json") ? response.json() : null;
}

export default function App() {
  // Portal Mode: "landing" | "admin" | "student"
  const [portalMode, setPortalMode] = useState<"landing" | "admin" | "student">("student");
  const [authChecked, setAuthChecked] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [contentServiceStatus, setContentServiceStatus] = useState<"unknown"|"checking"|"available"|"unavailable">("unknown");
  const [contentServiceError, setContentServiceError] = useState("");

  // Admin Auth
  const [adminAuthenticated, setAdminAuthenticated] = useState(false);
  const [adminLoginUser, setAdminLoginUser] = useState("");
  const [adminLoginPass, setAdminLoginPass] = useState("");
  const [adminLoginError, setAdminLoginError] = useState("");
  const [isAdminLoggingIn, setIsAdminLoggingIn] = useState(false);

  // Navigation State
  // "dashboard" | "catalog" | "circulation" | "reports" | "config" | "reader"
  const [activeTab, setActiveTab] = useState<string>(()=>window.location.pathname==="/admin/ebooks"?"admin-ebooks":studentTabFromLocation());
  const [routeRevision,setRouteRevision]=useState(0);

  // Authentication State
  const [currentPatron, setCurrentPatron] = useState<KohaPatron | null>(null);
  const [loginCardnumber, setLoginCardnumber] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // App Data State (fetched from API)
  const [ebooks, setEbooks] = useState<Ebook[]>([]);
  const [issues, setIssues] = useState<EbookIssue[]>([]);
  const [readingHistory, setReadingHistory] = useState<ReadingHistory[]>([]);
  const [downloadLogs, setDownloadLogs] = useState<DownloadLog[]>([]);

  // Koha Configuration form state
  const [configSimulated, setConfigSimulated] = useState(true);
  const [configSuccessMsg, setConfigSuccessMsg] = useState(false);

  // OPAC Simulator State
  const [opacSearchQuery, setOpacSearchQuery] = useState("");
  const [catalogSearchResults,setCatalogSearchResults]=useState<CatalogSearchResult[]>([]);
  const [catalogSearchState,setCatalogSearchState]=useState<"initial"|"searching"|"results"|"empty"|"error">("initial");
  const [catalogSearchError,setCatalogSearchError]=useState("");
  const catalogSearchTimer=useRef<ReturnType<typeof setTimeout>>();
  const catalogSearchController=useRef<AbortController>();
  const catalogSearchSequence=useRef(0);
  const [selectedOpacBook, setSelectedOpacBook] = useState<Ebook | null>(null);
  const [selectedCatalogResult, setSelectedCatalogResult] = useState<CatalogSearchResult | null>(null);
  const [patronActiveLoan, setPatronActiveLoan] = useState<EbookIssue | null>(null);
  const [catalogueState,setCatalogueState]=useState<CatalogueState|null>(null);
  const catalogueStateController=useRef<AbortController>();
  const catalogueStateSequence=useRef(0);
  const [loanStatusMsg, setLoanStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [opacState, setOpacState] = useState<"idle"|"login-required"|"resolving"|"available"|"unavailable">("idle");
  const [opacError, setOpacError] = useState("");
  const [issueSubmitting, setIssueSubmitting] = useState(false);
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [adminRevokeIssue, setAdminRevokeIssue] = useState<EbookIssue | null>(null);
  const adminRevokeCancelRef = useRef<HTMLButtonElement>(null);
  const closeAdminRevoke = () => { if (!returnSubmitting) setAdminRevokeIssue(null); };
  const adminRevokeDialogRef = useAccessibleDialog(!!adminRevokeIssue, closeAdminRevoke, returnSubmitting, adminRevokeCancelRef);
  const [myLoans,setMyLoans]=useState<MyEbookLoan[]>([]);
  const [myLoansLoading,setMyLoansLoading]=useState(false);
  const [myLoansError,setMyLoansError]=useState("");
  const [returningLoanId,setReturningLoanId]=useState<string|null>(null);
  const [renewingLoanId,setRenewingLoanId]=useState<string|null>(null);
  const [openingLoanId,setOpeningLoanId]=useState<string|null>(null);
  const intendedDestination = useRef<string>(safeInternalDestination(readOpacDestination().destination));

  // Reader State
  const [activeReaderEbook, setActiveReaderEbook] = useState<Ebook | null>(null);
  const [activeReaderIssue, setActiveReaderIssue] = useState<EbookIssue | null>(null);
  const [readerToken, setReaderToken] = useState<string>("");
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState("");
  const [readerCurrentPage, setReaderCurrentPage] = useState(1);
  const [readerReturnTab,setReaderReturnTab]=useState<"catalog"|"loans">("catalog");

  // Auto save/log intervals in reader
  const timeSpentRef = useRef(0);
  const readerHistoryLogged = useRef(false);

  // Notifications or toast messages
  const [notification, setNotification] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // Restore the server-side session before loading protected data.
  useEffect(() => {
    const controller=new AbortController();
    void portalApi.session(controller.signal).then(data=>{
      setSessionError("");
      if(data.authenticated&&data.user?.role==="PATRON"){setCurrentPatron(data.user);setPortalMode("student");}
      else if(data.authenticated&&data.user?.role==="LIBRARIAN"){setAdminAuthenticated(true);setPortalMode("admin");}
      else{setCurrentPatron(null);setAdminAuthenticated(false);if(readOpacDestination().destination){setPortalMode("student");setOpacState("login-required");}}
    }).catch(error=>{if(!isAbortError(error))setSessionError(safeMessage(error,"The portal could not restore your session."));}).finally(()=>{if(!controller.signal.aborted)setAuthChecked(true);});
    return()=>controller.abort();
  }, []);

  useEffect(() => {
    if (!authChecked || (!currentPatron && !adminAuthenticated)) return;
    if(currentPatron)void loadCatalogMode();
    if (adminAuthenticated) { fetchIssues(); fetchReports(); }
  }, [authChecked, currentPatron, adminAuthenticated]);
  useEffect(()=>{if(activeTab==="catalog"&&portalMode==="admin")setActiveTab("dashboard");},[activeTab,portalMode]);
  useEffect(()=>{const onPopState=()=>{const tab=window.location.pathname==="/admin/ebooks"?"admin-ebooks":studentTabFromLocation();setActiveTab(tab);setRouteRevision(value=>value+1);if(window.location.pathname!=="/ebooks/access"){setSelectedOpacBook(null);setSelectedCatalogResult(null);setPatronActiveLoan(null);}};window.addEventListener("popstate",onPopState);return()=>window.removeEventListener("popstate",onPopState);},[]);
  useEffect(()=>{if(currentPatron&&(activeTab==="dashboard"||activeTab==="loans"))void fetchMyLoans();},[currentPatron,activeTab]);

  // Update time spent when reader is open
  useEffect(() => {
    let interval: any;
    if (activeTab === "reader" && activeReaderEbook && activeReaderIssue) {
      interval = setInterval(() => {
        timeSpentRef.current += 1;
        
        // Every 30 seconds, automatically push progress to server
        if (timeSpentRef.current % 30 === 0) {
          logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, 30);
          timeSpentRef.current = 0;
        }
      }, 1000);
    } else {
      // If we exit the reader, log the remaining time before clearing
      if (activeReaderIssue && timeSpentRef.current > 0) {
        logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, timeSpentRef.current);
      }
      timeSpentRef.current = 0;
    }
    return () => clearInterval(interval);
  }, [activeTab, activeReaderEbook, activeReaderIssue, readerCurrentPage]);

  // Show generic notifications
  const triggerNotification = (message: string, type: "success" | "error" = "success") => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification(null);
    }, 4000);
  };

  async function fetchMyLoans(){if(!currentPatron)return;setMyLoansLoading(true);setMyLoansError("");try{const response=await portalApi.myLoans();setMyLoans(response.loans);}catch(error){if(error instanceof ApiError&&error.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsValid(session)){setCurrentPatron(current=>current&&current.kohaPatronId===session.user.kohaPatronId?current:session.user);setMyLoansError("Your eBook loans could not be loaded. Please try again.");return;}if(!patronSessionIsInvalid(session)){setMyLoansError("Your eBook loans could not be loaded because the session could not be verified. Please try again.");return;}setCurrentPatron(null);setActiveTab("catalog");setLoginError("Your session has expired. Please sign in again.");return;}setMyLoansError(loanListMessage(error));}finally{setMyLoansLoading(false);}}
  const navigateStudent=(tab:"dashboard"|"catalog"|"loans")=>{setActiveTab(tab);const target=tab==="dashboard"?"/dashboard":tab==="loans"?"/my-ebooks":"/catalogue";if(tab!=="catalog"){setSelectedOpacBook(null);setSelectedCatalogResult(null);}if(window.location.pathname!==target||window.location.search)window.history.pushState(null,"",target);};
  const navigateAdmin=(tab:string)=>{setActiveTab(tab);const target=tab==="admin-ebooks"?"/admin/ebooks":"/";if(window.location.pathname!==target||window.location.search)window.history.pushState(null,"",target);};

  const loadCatalogMode=async()=>{setEbooks([]);setContentServiceStatus("available");};

  const performCatalogSearch=async(rawQuery:string)=>{const query=rawQuery.trim();if(query.length<2){setCatalogSearchResults([]);setCatalogSearchState("initial");setCatalogSearchError("");return;}catalogSearchController.current?.abort();const controller=new AbortController();catalogSearchController.current=controller;const sequence=++catalogSearchSequence.current;setCatalogSearchState("searching");setCatalogSearchError("");try{const response=await portalApi.searchCatalog(query,1,12,controller.signal);if(sequence!==catalogSearchSequence.current)return;setCatalogSearchResults(response.results);setCatalogSearchState(response.results.length?"results":"empty");}catch(error){if(isAbortError(error)||sequence!==catalogSearchSequence.current)return;if(error instanceof ApiError&&error.status===401){setCurrentPatron(null);setLoginError("Your session has expired. Please sign in again.");setCatalogSearchState("initial");return;}setCatalogSearchResults([]);setCatalogSearchError(catalogSearchMessage(error));setCatalogSearchState("error");}};

  useEffect(()=>{catalogSearchController.current?.abort();if(catalogSearchTimer.current)clearTimeout(catalogSearchTimer.current);if(!currentPatron||opacSearchQuery.trim().length<2){setCatalogSearchResults([]);setCatalogSearchState("initial");setCatalogSearchError("");return;}catalogSearchTimer.current=setTimeout(()=>void performCatalogSearch(opacSearchQuery),400);return()=>{if(catalogSearchTimer.current)clearTimeout(catalogSearchTimer.current);catalogSearchController.current?.abort();};},[opacSearchQuery,currentPatron]);

  // Handle MARC 856 entry point link (?biblio_id=X)
  useEffect(() => {
    const entry=readOpacDestination();
    if(!entry.destination)return;
    setPortalMode("student");
    intendedDestination.current=safeInternalDestination(entry.destination);
    if(entry.error){setOpacState("unavailable");setOpacError(entry.error);return;}
    if(!currentPatron){setOpacState("login-required");return;}
    const controller=new AbortController();setOpacState("resolving");setOpacError("");
    void portalApi.resolveBiblio(entry.biblioId!,controller.signal).then(async({ebook})=>{setEbooks(current=>[ebook,...current.filter(item=>item.ebook_id!==ebook.ebook_id)]);setSelectedOpacBook(ebook);setOpacState("available");await checkActiveLoan(ebook.ebook_id);}).catch(error=>{if(controller.signal.aborted)return;setOpacState("unavailable");setOpacError(safeMessage(error,"This eBook could not be resolved."));if(error instanceof ApiError&&error.status===401)setCurrentPatron(null);});
    return()=>controller.abort();
  }, [currentPatron,routeRevision]);


  const fetchIssues = async () => {
    try {
      const res = await fetch("/api/reports/issues", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setIssues(data);
      }
    } catch (err) {
      console.error("Error fetching issue history:", err);
    }
  };

  const fetchReports = async () => {
    try {
      const hRes = await fetch("/api/reports/reading-history", { credentials: "include" });
      const dRes = await fetch("/api/reports/downloads", { credentials: "include" });
      if (hRes.ok) setReadingHistory(await hRes.json());
      if (dRes.ok) setDownloadLogs(await dRes.json());
    } catch (err) {
      console.error("Error fetching reports:", err);
    }
  };

  const updateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerNotification("Configuration is managed through server environment variables.", "error");
  };

  // Log in patron through server proxy
  const handlePatronLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    console.info("LOGIN_SUBMIT_STARTED");
    setLoginError("");
    setIsLoggingIn(true);
    try {
      const data=await portalApi.patronLogin(loginCardnumber,loginPassword);
      if(data.authenticated){
        const me=await portalApi.session();
        if(!me.authenticated||me.user?.role!=="PATRON")throw new Error("SESSION_NOT_PERSISTED");
        setCurrentPatron(me.user);
        const opacEntry=readOpacDestination();
        if(opacEntry.destination){setActiveTab("catalog");window.history.replaceState(null,"",safeInternalDestination(opacEntry.destination));}
        else{setActiveTab("dashboard");window.history.replaceState(null,"","/dashboard");}
        setLoginPassword("");
        console.info("LOGIN_SUCCESS");
        triggerNotification(`Welcome, ${data.user.firstname} ${data.user.surname}!`);
      }
    } catch (err) {
      console.warn("LOGIN_FAILURE",diagnosticReason(err));
      setLoginError(err instanceof Error&&err.message==="SESSION_NOT_PERSISTED"?"We could not sign you in. Please try again.":loginMessage(err));
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Admin login via Koha staff credentials
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoginError("");
    setIsAdminLoggingIn(true);
    try {
      const res = await fetch("/api/auth/librarian/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: adminLoginUser, password: adminLoginPass })
      });
      const data = await safeResponseJson(res);
      if (res.ok && data.authenticated) {
        const meResponse = await fetch("/api/auth/me", { credentials: "include" });
        const me = await safeResponseJson(meResponse);
        if (!meResponse.ok || !me?.authenticated || me.user?.role !== "LIBRARIAN") throw new Error("SESSION_NOT_PERSISTED");
        setAdminAuthenticated(true);
        triggerNotification(`Welcome, ${adminLoginUser}! Admin console unlocked.`);
      } else {
        setAdminLoginError(data?.error?.message || "Invalid Koha staff credentials.");
      }
    } catch (err) {
      setAdminLoginError(err instanceof Error && err.message === "SESSION_NOT_PERSISTED" ? "Koha authentication succeeded, but the portal session was not saved." : "The authentication service could not be reached.");
    } finally {
      setIsAdminLoggingIn(false);
    }
  };

  // Sign out admin
  const logout = () => portalApi.logout();
  const handleAdminLogout = async () => {
    try { await logout(); } catch (error) { triggerNotification(error instanceof Error ? error.message : "Logout failed.", "error"); }
    finally { setAdminAuthenticated(false); setAdminLoginUser(""); setAdminLoginPass(""); setPortalMode("landing"); }
  };

  // Sign out patron
  const handlePatronLogout = async () => {
    try { await logout(); } catch (error) { triggerNotification(error instanceof Error ? error.message : "Logout failed.", "error"); }
    finally { catalogueStateController.current?.abort();setCurrentPatron(null);setPatronActiveLoan(null);setCatalogueState(null);setMyLoans([]);setMyLoansError("");setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);setLoginCardnumber("");setLoginPassword("");setLoginError("");setSelectedOpacBook(null);setSelectedCatalogResult(null);setPortalMode("student");setActiveTab("catalog");window.history.replaceState(null,"","/catalogue"); }
  };

  // Check if current patron has an active loan for this book
  const checkActiveLoan = async (biblioId: string) => {
    catalogueStateController.current?.abort();const controller=new AbortController();catalogueStateController.current=controller;const sequence=++catalogueStateSequence.current;
    try {
      const data=await portalApi.activeIssue(biblioId,controller.signal);if(sequence!==catalogueStateSequence.current)return;setPatronActiveLoan(data.hasActive&&data.issue?data.issue:null);setCatalogueState(data.catalogueState);
    } catch (err) {
      if(isAbortError(err)||sequence!==catalogueStateSequence.current)return;setLoanStatusMsg({type:"error",text:safeMessage(err,"The current issue status could not be loaded.")});
    }
  };

  useEffect(()=>{if(!currentPatron||!selectedOpacBook||activeTab!=="catalog")return;void checkActiveLoan(selectedOpacBook.ebook_id);const onFocus=()=>void checkActiveLoan(selectedOpacBook.ebook_id);window.addEventListener("focus",onFocus);return()=>{window.removeEventListener("focus",onFocus);catalogueStateController.current?.abort();};},[currentPatron?.kohaPatronId,selectedOpacBook?.ebook_id,activeTab,routeRevision]);

  // Submit an approval request; only a librarian approval can create the digital loan.
  const issueEbookLoan = async () => {
    if (!currentPatron || !selectedOpacBook||issueSubmitting) return;
    setLoanStatusMsg(null);
    setIssueSubmitting(true);
    try {
      const data=await portalApi.requestEbook(selectedOpacBook.ebook_id);setPatronActiveLoan(data.state==="active"&&data.issue?data.issue:null);setCatalogueState(data.state==="active"?{state:"LOAN_ACTIVE",label:"View in My eBooks",canRequest:false,canViewMyEbooks:true,dueAt:data.issue?.expires_at??null,renewalCount:null}:{state:"REQUEST_PENDING",label:"Waiting for librarian approval",canRequest:false,canViewMyEbooks:false,dueAt:null,renewalCount:null});setReaderError("");setOpacError("");setOpacState("available");setLoanStatusMsg({type:"success",text:data.message});triggerNotification(data.message);await checkActiveLoan(selectedOpacBook.ebook_id);if(data.state==="active")void fetchMyLoans();
    } catch (err) {
      setLoanStatusMsg({type:"error",text:safeMessage(err,"The eBook request could not be submitted.")});if(err instanceof ApiError&&err.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsInvalid(session))setCurrentPatron(null);}
    } finally{setIssueSubmitting(false);}
  };

  // Return loan early (Librarian or student can return)
  const returnEbookLoan = async (issueId: string, refreshTabAfter: boolean = true, confirmed = false) => {
    if(returnSubmitting||(!confirmed&&!window.confirm("Return this eBook now? Reader access will end immediately.")))return;
    setReturnSubmitting(true);
    try {
      const data=await portalApi.returnIssue(issueId);setPatronActiveLoan(data.issue);setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);setActiveTab("catalog");if(selectedOpacBook)await checkActiveLoan(selectedOpacBook.ebook_id);triggerNotification("eBook returned. Reader access has ended.");
    } catch (err) {
      triggerNotification(safeMessage(err,"The eBook could not be returned."),"error");
    } finally{setReturnSubmitting(false);}
  };
  const handleAdminSessionExpired=useCallback(()=>{setAdminAuthenticated(false);setAdminLoginError("Your librarian session has expired. Please sign in again.");},[]);

  const returnMyEbook=async(loan:MyEbookLoan)=>{if(returningLoanId||!window.confirm("Return this eBook? You will lose access immediately after it is returned."))return;setReturningLoanId(loan.loan_id);try{const response=await portalApi.returnLoan(loan.loan_id);setMyLoans(current=>current.map(item=>item.loan_id===response.loan.loan_id?response.loan:item));if(activeReaderIssue?.issue_id===loan.reader_issue_id){setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);}if(patronActiveLoan?.issue_id===loan.loan_id)setPatronActiveLoan({...patronActiveLoan,status:"RETURNED"});triggerNotification("eBook returned. Reader access has ended.");}catch(error){if(error instanceof ApiError&&error.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsInvalid(session)){setCurrentPatron(null);setActiveTab("catalog");setLoginError("Your session has expired. Please sign in again.");return;}triggerNotification("The return could not be completed because your session could not be verified. Please try again.","error");return;}triggerNotification(safeMessage(error,"The eBook could not be returned."),"error");}finally{setReturningLoanId(null);}};

  const renewMyEbook=async(loan:MyEbookLoan)=>{if(renewingLoanId||returningLoanId||!loan.can_renew||!window.confirm("Renew this eBook under the library's digital-loan policy?"))return;setRenewingLoanId(loan.loan_id);try{const response=await portalApi.renewLoan(loan.loan_id);setMyLoans(current=>current.map(item=>item.loan_id===response.loan.loan_id?response.loan:item));triggerNotification(`eBook renewed. New due date: ${new Date(response.loan.due_at).toLocaleString()}.`);}catch(error){if(error instanceof ApiError&&error.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsInvalid(session)){setCurrentPatron(null);setActiveTab("catalog");setLoginError("Your session has expired. Please sign in again.");return;}}triggerNotification(safeMessage(error,"The eBook could not be renewed. Refresh your loans and try again."),"error");}finally{setRenewingLoanId(null);}};

  const openMyEbook=async(loan:MyEbookLoan)=>{if(!currentPatron||!loan.can_read||loan.status!=="active"||openingLoanId)return;setOpeningLoanId(loan.loan_id);setReaderError("");try{const data=await portalApi.createReaderSession(loan.reader_issue_id,loan.ebook_id);const token=data.readerToken||data.token;if(!token||data.issueId!==loan.reader_issue_id)throw new ApiError(502,"READER_SESSION_RESPONSE_INVALID","The portal returned an invalid reader session.");const ebook:Ebook={ebook_id:loan.ebook_id,koha_biblio_id:loan.biblio_id,title:loan.title,author:loan.author,year:0,isbn:"N/A",pages:1,file_ref:"protected",file_type:"PDF",fileAvailable:true,download_allowed:false,access_policy:{issue_duration_days:0,allowed_departments:["All"]}};const issue:EbookIssue={issue_id:loan.reader_issue_id,koha_patron_id:currentPatron.kohaPatronId,patron_name:`${currentPatron.firstname} ${currentPatron.surname}`.trim(),ebook_id:loan.ebook_id,ebook_title:loan.title,ebook_author:loan.author,issued_at:loan.issued_at,expires_at:loan.due_at,status:"ACTIVE"};setReaderToken(token);setActiveReaderEbook(ebook);setActiveReaderIssue(issue);setReaderReturnTab("loans");const progress=await portalApi.progress(loan.reader_issue_id).catch(()=>null);setReaderCurrentPage(Math.max(1,Number(progress?.locationValue)||1));setActiveTab("reader");}catch(error){setReaderError(readerSessionMessage(error));triggerNotification(readerSessionMessage(error),"error");await fetchMyLoans();if(error instanceof ApiError&&error.status===401){setCurrentPatron(null);setActiveTab("catalog");}}finally{setOpeningLoanId(null);}};

  // Start reading secure stream
  const startReadingEbook = async () => {
    if (!currentPatron || !selectedOpacBook || !patronActiveLoan || readerLoading) return;
    setReaderError("");
    setLoanStatusMsg(null);
    setReaderLoading(true);
    try {
      // 1. Request temporary single-use access token
      const active=await portalApi.activeIssue(selectedOpacBook.ebook_id);if(!active.hasActive||!active.issue)throw new ApiError(403,"ISSUE_NOT_ACTIVE","Reader access has ended.");setPatronActiveLoan(active.issue);
      const data=await portalApi.createReaderSession(active.issue.issue_id,selectedOpacBook.ebook_id);
      const token=data.readerToken||data.token;
      if(token&&data.issueId===active.issue.issue_id){
        setReaderToken(token);
        setActiveReaderEbook(selectedOpacBook);
        setActiveReaderIssue(active.issue);
        setReaderReturnTab("catalog");
        const progress=await portalApi.progress(active.issue.issue_id).catch(()=>null);
        setReaderCurrentPage(Math.max(1,Number(progress?.locationValue)||1));
        setActiveTab("reader");
      }else throw new ApiError(502,"READER_SESSION_RESPONSE_INVALID","The portal returned an invalid reader session.");
    } catch (err) {
      setReaderError(readerSessionMessage(err));if(err instanceof ApiError&&err.status===401){setReaderToken("");setCurrentPatron(null);}
    } finally {
      setReaderLoading(false);
    }
  };

  // Log reading progress periodically
  const logReadingProgress = async (issueId: string, page: number, seconds: number) => {
    try {
      if(Number.isSafeInteger(page)&&page>0&&seconds>=0)await portalApi.saveProgress(issueId,page,seconds);
    } catch { /* Progress failures must not interrupt PDF rendering. */ }
  };

  // Quick select helper in OPAC/Student catalog
  const handleOpacSelectBook = (book: Ebook) => {
    const biblioId=Number(book.koha_biblio_id);const result=catalogSearchResults.find(item=>item.kohaBiblioId===biblioId)??null;setSelectedCatalogResult(result);window.history.pushState(null,"",`/ebooks/access?biblioId=${encodeURIComponent(String(biblioId))}`);
    if(book.ebook_id.startsWith("catalog-search:")){setOpacState("resolving");setOpacError("");void portalApi.resolveBiblio(biblioId).then(async({ebook})=>{const enriched={...ebook,publisher:result?.publisher??ebook.publisher};setEbooks(current=>[enriched,...current.filter(item=>item.ebook_id!==ebook.ebook_id)]);setSelectedOpacBook(enriched);setOpacState("available");await checkActiveLoan(ebook.ebook_id);}).catch(error=>{setOpacState("unavailable");setOpacError(safeMessage(error,"This eBook could not be resolved."));});return;}
    setSelectedOpacBook(book);
    setLoanStatusMsg(null);
    if (currentPatron) {
      checkActiveLoan(book.ebook_id);
    }
  };

  const visibleCatalogBooks:Ebook[]=opacSearchQuery.trim().length>=2?catalogSearchResults.map(result=>({ebook_id:`catalog-search:${result.kohaBiblioId}`,koha_biblio_id:String(result.kohaBiblioId),title:result.title,author:result.author??"Unknown author",year:Number(result.publicationYear)||0,isbn:result.isbn??"N/A",publisher:result.publisher,pages:0,file_ref:"protected",file_type:"PDF",fileAvailable:result.available,download_allowed:false,access_policy:{issue_duration_days:7,allowed_departments:["All"]}})):[];

  // =========================================================
  // RENDER
  // =========================================================

  if (!authChecked) return <div className="bg-[#F9F7F2] min-h-screen flex items-center justify-center font-mono text-sm">Restoring secure session...</div>;

  return (
    <div id="main-container" className="cui-portal min-h-screen flex flex-col font-sans overflow-x-hidden antialiased">

      {/* Toast Notification */}
      {notification && (
        <div id="toast-notif" className={`fixed bottom-6 right-6 px-6 py-4 border-2 shadow-2xl z-50 flex items-center gap-3 transition-transform animate-bounce ${
          notification.type === "error" ? "bg-red-900 text-white border-red-700" : "bg-[#121212] text-white border-black/20"
        }`}>
          <div className={`w-2.5 h-2.5 rounded-full ${notification.type === "error" ? "bg-red-400" : "bg-green-500"}`}></div>
          <span className="font-mono text-sm tracking-tight">{notification.message}</span>
        </div>
      )}

      {/* ========== LANDING PAGE ========== */}
      {portalMode === "landing" && (
        <div id="landing-page" className="flex-1 flex flex-col">
          {/* Hero Header */}
          <header className="bg-[#121212] text-white px-8 py-6 flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-serif font-black tracking-tighter leading-none">
                KOHA <span className="text-xs font-mono font-bold tracking-widest text-white/50 block mt-0.5">EBOOK PORTAL</span>
              </h1>
              <p className="text-[10px] uppercase tracking-[0.2em] font-extrabold text-white/40 mt-1">CONTROLLED DIGITAL LENDING SYSTEM</p>
            </div>
            <div className="text-[10px] font-mono text-white/30 uppercase tracking-widest text-right">
              <div>Metropolitan University</div>
              <div>Digital Library Archives</div>
            </div>
          </header>

          {/* Two Portal Cards */}
          <main className="flex-1 flex items-center justify-center p-8">
            <div className="w-full max-w-4xl">
              <div className="text-center mb-12">
                <h2 className="text-5xl lg:text-7xl font-serif font-black tracking-tighter text-[#121212] leading-none">
                  Select Portal
                </h2>
                <p className="text-sm font-mono text-black/50 mt-4 uppercase tracking-widest">
                  Choose your access level to continue
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Admin / Librarian Card */}
                <button
                  id="btn-goto-admin"
                  onClick={() => setPortalMode("admin")}
                  className="group bg-[#121212] text-white p-10 text-left border-4 border-black hover:bg-black transition-all duration-200 hover:scale-[1.02]"
                >
                  <div className="mb-8">
                    <div className="w-14 h-14 bg-amber-500 flex items-center justify-center mb-6">
                      <Settings className="w-7 h-7 text-black" />
                    </div>
                    <div className="text-[10px] font-mono uppercase tracking-[0.3em] text-white/40 mb-2">Staff Access</div>
                    <h3 className="text-4xl font-serif font-black tracking-tight leading-snug">Librarian Console</h3>
                  </div>
                  <p className="text-sm font-mono text-white/60 leading-relaxed mb-8">
                    Manage the eBook vault, register new titles, monitor digital lending logs, review security audits, and configure the Koha REST API integration.
                  </p>
                  <div className="flex items-center gap-2 text-amber-500 font-mono text-xs uppercase font-bold">
                    <Lock className="w-4 h-4" />
                    <span>Requires Koha Staff Credentials</span>
                    <ArrowRight className="w-4 h-4 ml-auto group-hover:translate-x-1 transition-transform" />
                  </div>
                </button>

                {/* Student Card */}
                <button
                  id="btn-goto-student"
                  onClick={() => { setPortalMode("student"); }}
                  className="group bg-white text-[#121212] p-10 text-left border-4 border-black hover:bg-amber-50 transition-all duration-200 hover:scale-[1.02]"
                >
                  <div className="mb-8">
                    <div className="w-14 h-14 bg-[#121212] flex items-center justify-center mb-6">
                      <BookOpen className="w-7 h-7 text-white" />
                    </div>
                    <div className="text-[10px] font-mono uppercase tracking-[0.3em] text-black/40 mb-2">Patron Access</div>
                    <h3 className="text-4xl font-serif font-black tracking-tight leading-snug">Student Portal</h3>
                  </div>
                  <p className="text-sm font-mono text-black/60 leading-relaxed mb-8">
                    Browse the digital catalog, borrow eBooks using your Koha patron card, and read securely through the streaming reader with your active license.
                  </p>
                  <div className="flex items-center gap-2 text-black/70 font-mono text-xs uppercase font-bold">
                    <User className="w-4 h-4" />
                    <span>Requires Koha Patron Card Number</span>
                    <ArrowRight className="w-4 h-4 ml-auto group-hover:translate-x-1 transition-transform" />
                  </div>
                </button>
              </div>

              {/* Bottom status bar */}
              <div className="mt-8 flex items-center justify-center gap-3">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span>
                <span className="text-[10px] font-mono uppercase tracking-widest text-black/40">
                  Library services are connected through the secure portal
                </span>
              </div>
            </div>
          </main>
        </div>
      )}

      {/* ========== ADMIN PORTAL ========== */}
      {portalMode === "admin" && (
        <div id="admin-portal" className="flex-1 flex flex-col lg:flex-row">
          {!adminAuthenticated ? (
            /* Admin Login Screen */
            <main className="cui-admin-login flex flex-1 items-center justify-center">
              <div className="w-full max-w-lg">
                <button
                  type="button"
                  onClick={() => setPortalMode("student")}
                  className="cui-text-button mb-6 px-0"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Back to Student Portal
                </button>

                <div className="cui-admin-login-brand"><img src={comsatsLogo} alt="COMSATS University Islamabad" /><div className="cui-brand-copy"><span className="cui-institution">COMSATS University Islamabad</span><span className="cui-library">Junaid Zaidi Library</span><span className="cui-product">Librarian eBook Portal</span></div></div>
                <section className="cui-login-card space-y-6 p-6 sm:p-8" aria-labelledby="librarian-login-title">
                  <div>
                    <p className="cui-eyebrow">Library staff access</p>
                    <h1 id="librarian-login-title" className="mt-2 font-serif text-4xl font-black text-[#062d4f]">Librarian Login</h1>
                    <p className="mt-2 text-sm text-slate-600">Sign in with your authorized Koha staff account to manage requests and digital lending.</p>
                  </div>

                  {adminLoginError && (
                    <div role="alert" className="cui-admin-alert cui-admin-alert-error"><AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" /><p>{adminLoginError}</p></div>
                  )}

                  <form onSubmit={handleAdminLogin} className="space-y-5">
                    <div>
                      <label htmlFor="admin-username" className="cui-label">Koha staff username</label>
                      <input
                        id="admin-username"
                        type="text"
                        value={adminLoginUser}
                        onChange={(e) => setAdminLoginUser(e.target.value)}
                        name="koha-staff-username"
                        placeholder="Enter your staff username"
                        className="cui-input"
                        required
                        autoComplete="username"
                        autoFocus
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-password" className="cui-label">Password</label>
                      <input
                        id="admin-password"
                        type="password"
                        value={adminLoginPass}
                        onChange={(e) => setAdminLoginPass(e.target.value)}
                        placeholder="Enter your password"
                        name="koha-staff-password"
                        className="cui-input"
                        required
                        autoComplete="current-password"
                      />
                    </div>
                    <button
                      id="btn-admin-login"
                      type="submit"
                      disabled={isAdminLoggingIn}
                      className="cui-primary-button flex w-full items-center justify-center gap-2"
                    >
                      {isAdminLoggingIn && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />}{isAdminLoggingIn ? "Verifying with Koha…" : "Sign in to Librarian Portal"}
                    </button>
                  </form>
                  <p className="border-t border-slate-200 pt-4 text-center text-xs text-slate-500">Authentication is verified by Koha. Your password is not stored by the portal.</p>
                </section>
              </div>
            </main>
          ) : (
            /* Admin Dashboard (authenticated) */
            <div id="admin-layout" className="cui-admin-shell flex min-h-screen flex-1 flex-col">
              <header className="cui-header">
                <div className="flex min-w-0 items-center gap-3"><img src={comsatsLogo} alt="COMSATS University Islamabad" className="cui-logo" /><div className="cui-brand-copy"><span className="cui-institution">COMSATS University Islamabad</span><span className="cui-library">Junaid Zaidi Library</span><span className="cui-product">Librarian eBook Portal</span></div></div>
                <div className="cui-admin-account"><ShieldCheck className="h-5 w-5 text-[#00317a]" aria-hidden="true" /><div className="cui-admin-role"><span>Librarian account</span><strong>{adminLoginUser || "Authorized staff"}</strong></div><button id="btn-admin-logout" type="button" onClick={handleAdminLogout} className="cui-secondary-button px-3 py-2"><LogOut className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Sign out</span></button></div>
              </header>
              <nav className="cui-admin-nav" aria-label="Librarian navigation">
                {([
                  { id: "dashboard", label: "Dashboard", Icon: TrendingUp },
                  { id: "admin-ebooks", label: "eBook Administration", Icon: ShieldCheck },
                  { id: "ebook-requests", label: "eBook Requests", Icon: CheckCircle },
                  { id: "circulation", label: "Circulation Logs", Icon: RefreshCw },
                  { id: "reports", label: "Audits & Reports", Icon: FileText },
                  { id: "config", label: "Koha REST Setup", Icon: Settings },
                ] as const).map(({ id, label, Icon }) => <button key={id} id={`nav-btn-${id}`} type="button" onClick={() => navigateAdmin(id)} aria-current={activeTab === id ? "page" : undefined}><Icon className="h-4 w-4" aria-hidden="true" />{label}</button>)}
              </nav>

              {/* Admin Main Content */}
              <main id="admin-main" className="flex min-w-0 flex-1 flex-col">
                <div className="border-b border-[#b3c1d7] bg-white px-4 py-2 text-right text-xs font-semibold text-slate-500 sm:px-8">
                  <span className="sr-only">Librarian portal summary: </span>
                    {ebooks.length} eBooks · {issues.filter(i => i.status === "ACTIVE").length} Active Loans
                </div>

                <div id="admin-content" className="cui-admin-content flex-1">

                  {/* DASHBOARD TAB */}
                  {activeTab === "dashboard" && (
                    <div id="dashboard-tab" className="space-y-8">
                      <LibrarianPageHeader eyebrow="Librarian workspace" title="Digital Lending Dashboard" description="Monitor protected eBook circulation, reading activity, and the Koha connection from one place." />
                      <section className="cui-admin-stats" aria-label="Digital lending summary">
                        <article className="cui-stat-card"><Book className="h-5 w-5 text-[#00317a]" aria-hidden="true" /><strong>{ebooks.length}</strong><span>eBook titles</span></article>
                        <article className="cui-stat-card"><BookOpen className="h-5 w-5 text-[#00317a]" aria-hidden="true" /><strong>{issues.filter(i => i.status === "ACTIVE").length}</strong><span>Active loans</span></article>
                        <article className="cui-stat-card"><TrendingUp className="h-5 w-5 text-[#00317a]" aria-hidden="true" /><strong>{readingHistory.length}</strong><span>Reading sessions</span></article>
                      </section>

                      <div className="grid grid-cols-1 gap-7 lg:grid-cols-3">
                        <section className="space-y-4 lg:col-span-2" aria-labelledby="active-loans-title">
                          <div className="flex items-center justify-between gap-4">
                            <h2 id="active-loans-title" className="font-serif text-2xl font-black text-[#062d4f]">Active Digital Loans</h2>
                            <button type="button" onClick={() => navigateAdmin("circulation")} className="cui-text-button">View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
                          </div>
                          <div className="cui-admin-card overflow-hidden p-0">
                            {issues.filter(i => i.status === "ACTIVE").length === 0 ? (
                              <div className="cui-empty-card border-0 shadow-none">
                                <Clock className="h-10 w-10 text-[#7a8ca5]" aria-hidden="true" />
                                <h3>No active digital loans</h3>
                                <p>Loans will appear here after approved student requests are issued.</p>
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-200">
                                {issues.filter(i => i.status === "ACTIVE").slice(0, 5).map((issue) => (
                                  <div key={issue.issue_id} className="flex flex-col justify-between gap-4 p-5 hover:bg-[#f7fbff] sm:flex-row sm:items-center">
                                    <div className="min-w-0">
                                      <p className="font-serif text-lg font-black text-[#062d4f]">{issue.ebook_title}</p>
                                      <p className="mt-1 text-xs text-slate-500">Patron {issue.koha_patron_id} · {issue.patron_name}</p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3">
                                      <div className="text-right">
                                        <AdminStatusBadge status="active" />
                                        <p className="mt-1 text-xs text-slate-500">Due {new Date(issue.expires_at).toLocaleDateString()}</p>
                                      </div>
                                      <button type="button" onClick={() => setAdminRevokeIssue(issue)} className="cui-danger-button">Revoke</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </section>

                        <aside className="space-y-5" aria-label="Connection and quick actions">
                          <div className="cui-admin-card space-y-5 p-6">
                            <h2 className="font-serif text-2xl font-black text-[#062d4f]">Koha Connection</h2>
                            <div className="space-y-3 text-sm">
                              <div className="flex justify-between gap-4 border-b border-slate-200 pb-3">
                                <span className="text-slate-600">REST gateway</span>
                                <span className="font-bold text-emerald-800">Online</span>
                              </div>
                              <div className="flex justify-between gap-4 border-b border-slate-200 pb-3">
                                <span className="text-slate-600">Content mode</span>
                                <span className="text-right font-bold text-[#00317a]">Managed protected content</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-600">Credentials</span>
                                <span className="font-bold text-slate-700">Managed by server</span>
                              </div>
                            </div>
                            <button type="button" onClick={() => navigateAdmin("config")} className="cui-secondary-button w-full">
                              View connection status
                            </button>
                          </div>

                          <div className="cui-admin-card space-y-3 p-5">
                            <h2 className="font-serif text-xl font-black text-[#062d4f]">Quick actions</h2>
                            <button type="button" onClick={() => navigateAdmin("reports")} className="cui-text-button">
                              <FileText className="h-4 w-4" aria-hidden="true" /> View audit logs
                            </button>
                          </div>
                        </aside>
                      </div>
                    </div>
                  )}

                  {/*

                                      <p className="text-xs text-black/60 font-mono">By {ebook.author} ({ebook.year}) · {ebook.pages} pages</p>
                  */}
                  {activeTab === "admin-ebooks" && (
                    <Suspense fallback={<div role="status" className="cui-state-card">Loading eBook administration...</div>}><AdminEbookDashboard onSessionExpired={handleAdminSessionExpired} /></Suspense>
                  )}
                  {activeTab === "ebook-requests" && <Suspense fallback={<div role="status" className="cui-state-card">Loading eBook requests...</div>}><AdminEbookRequests onSessionExpired={handleAdminSessionExpired} /></Suspense>}

                  {/* CIRCULATION TAB */}
                  {activeTab === "circulation" && (
                    <div id="circulation-tab" className="space-y-7">
                      <LibrarianPageHeader eyebrow="Digital lending" title="Circulation Logs" description="Monitor protected eBook loans issued to patrons and revoke active access when required." />
                      <div className="cui-table-shell">
                        {issues.length === 0 ? (
                          <div className="cui-empty-card border-0 shadow-none">
                            <RefreshCw className="h-10 w-10 text-[#7a8ca5]" aria-hidden="true" />
                            <h2>No circulation records yet</h2>
                            <p>Records appear when approved student requests are issued.</p>
                          </div>
                        ) : (
                          <div className="cui-table-scroll">
                            <table className="cui-table min-w-[980px]">
                              <caption className="sr-only">All digital circulation records</caption>
                              <thead>
                                <tr>
                                  <th scope="col">Issue ID</th><th scope="col">Patron</th><th scope="col">Title</th><th scope="col">Issued</th><th scope="col">Expires</th><th scope="col">Status</th><th scope="col">Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {issues.map((iss) => (
                                  <tr key={iss.issue_id}>
                                    <td><strong>{iss.issue_id}</strong></td>
                                    <td>
                                      <strong>{iss.patron_name}</strong>
                                      <span className="block text-xs text-slate-500">ID {iss.koha_patron_id}</span>
                                    </td>
                                    <td><strong className="font-serif text-base text-[#062d4f]">{iss.ebook_title}</strong></td>
                                    <td className="text-sm text-slate-600">{new Date(iss.issued_at).toLocaleString()}</td>
                                    <td className="text-sm text-slate-600">
                                      {new Date(iss.expires_at).toLocaleString()}
                                      {new Date(iss.expires_at).getTime() < Date.now() && iss.status === "ACTIVE" && (
                                        <span className="mt-1 block text-xs font-bold text-red-700">Past due</span>
                                      )}
                                    </td>
                                    <td><AdminStatusBadge status={iss.status} /></td>
                                    <td>
                                      {iss.status === "ACTIVE" ? (
                                        <button type="button" onClick={() => setAdminRevokeIssue(iss)} className="cui-danger-button">Revoke</button>
                                      ) : (
                                        <span className="text-sm text-slate-500">Closed</span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* REPORTS TAB */}
                  {activeTab === "reports" && (
                    <div id="reports-tab" className="space-y-7">
                      <LibrarianPageHeader eyebrow="Accountability" title="Audits & Reports" description="Review reading progress and protected-content access decisions recorded by the portal." />
                      <div className="grid grid-cols-1 gap-7 lg:grid-cols-2">
                        <div className="space-y-4">
                          <h2 className="flex items-center gap-2 font-serif text-2xl font-black text-[#062d4f]">
                            <BookOpen className="h-6 w-6 text-[#00317a]" aria-hidden="true" />
                            Reading Sessions
                          </h2>
                          <div className="cui-admin-card overflow-hidden p-0">
                            {readingHistory.length === 0 ? (
                              <div className="cui-empty-card border-0 shadow-none"><BookOpen className="h-9 w-9 text-[#7a8ca5]" aria-hidden="true" /><h3>No reading sessions yet</h3><p>Reading progress will appear after patrons open an active loan.</p></div>
                            ) : (
                              <div className="max-h-[450px] divide-y divide-slate-200 overflow-y-auto">
                                {[...readingHistory].reverse().map((hist) => (
                                  <article key={hist.history_id} className="p-5 hover:bg-[#f7fbff]">
                                    <div className="flex justify-between gap-4 text-sm font-bold text-slate-700">
                                      <span>{hist.patron_name} ({hist.patron_id})</span>
                                      <span className="text-xs text-slate-400">{hist.history_id}</span>
                                    </div>
                                    <h3 className="my-2 font-serif text-base font-black text-[#062d4f]">{hist.ebook_title}</h3>
                                    <div className="flex justify-between gap-4 text-xs text-slate-600">
                                      <span>Page <strong>{hist.last_page}</strong></span>
                                      <span>Time <strong>{hist.time_spent_seconds}s</strong></span>
                                    </div>
                                  </article>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="space-y-4">
                          <h2 className="flex items-center gap-2 font-serif text-2xl font-black text-[#062d4f]">
                            <Download className="h-6 w-6 text-[#00317a]" aria-hidden="true" />
                            Protected-content Audit Log
                          </h2>
                          <div className="cui-admin-card overflow-hidden p-0">
                            {downloadLogs.length === 0 ? (
                              <div className="cui-empty-card border-0 shadow-none"><ShieldCheck className="h-9 w-9 text-[#7a8ca5]" aria-hidden="true" /><h3>No access events yet</h3><p>Reader access decisions will appear here when protected content is requested.</p></div>
                            ) : (
                              <div className="max-h-[450px] divide-y divide-slate-200 overflow-y-auto">
                                {[...downloadLogs].reverse().map((log) => (
                                  <article key={log.log_id} className="p-5 hover:bg-[#f7fbff]">
                                    <div className="mb-2 flex items-center justify-between gap-4">
                                      <span className="font-bold">{log.patron_name}</span>
                                      <AdminStatusBadge status={log.allowed ? "approved" : "rejected"} label={log.allowed ? "Allowed" : "Blocked"} />
                                    </div>
                                    <h3 className="mb-2 font-serif text-base font-black text-[#062d4f]">{log.ebook_title}</h3>
                                    <div className="flex justify-between gap-4 text-xs text-slate-500">
                                      <span>IP: {log.ip_address}</span>
                                      <span>{new Date(log.downloaded_at).toLocaleString()}</span>
                                    </div>
                                  </article>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* KOHA REST SETUP TAB */}
                  {activeTab === "config" && (
                    <div id="config-tab" className="max-w-3xl space-y-7">
                      <LibrarianPageHeader eyebrow="System connection" title="Koha REST Setup" description="Review the environment-managed Koha connection without exposing credentials in the browser." />
                      <div className="cui-admin-card space-y-6 p-6">
                        <div className="flex items-start gap-3 rounded border border-[#315b89] bg-[#062d4f] p-4 text-white">
                          <Database className="h-5 w-5 shrink-0 text-[#ffc451]" aria-hidden="true" />
                          <p className="text-sm leading-relaxed">
                            Runtime configuration is loaded from the server environment. Secrets are never displayed or edited in the browser.
                          </p>
                        </div>
                        <form onSubmit={updateConfig} className="space-y-6">
                          <div className="flex items-center justify-between gap-4 rounded border border-[#b3c1d7] bg-[#f7fbff] p-4">
                            <div>
                              <div className="text-sm font-bold text-[#062d4f]">Simulated Koha sandbox</div>
                              <p className="mt-1 text-xs text-slate-600">Uses test patrons and bibliographic records when enabled by the server.</p>
                            </div>
                            <AdminStatusBadge status={configSimulated ? "active" : "unavailable"} label={configSimulated ? "Enabled" : "Disabled"} />
                          </div>
                          <div className="space-y-1.5">
                            <span className="cui-label">Koha connection</span>
                            <div className="cui-input bg-slate-50 text-slate-700">Connection details are protected by the server.</div>
                          </div>
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="space-y-1.5">
                              <span className="cui-label">Staff username (client ID)</span>
                              <div className="cui-input bg-slate-50 text-slate-700">Managed by server</div>
                            </div>
                            <div className="space-y-1.5">
                              <span className="cui-label">Staff password (client secret)</span>
                              <div className="cui-input bg-slate-50 text-slate-700">Managed by server</div>
                            </div>
                          </div>
                          <div className="flex flex-col items-start justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center">
                            <span className="text-xs text-slate-500">Requires Koha v20.05+</span>
                            <span className="cui-status-badge cui-status-approved"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Read-only status</span>
                          </div>
                        </form>
                        {configSuccessMsg && (
                          <div role="status" className="cui-admin-alert cui-admin-alert-success"><CheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" />Configuration saved successfully.</div>
                        )}
                      </div>
                    </div>
                  )}

                </div>
              </main>
              {adminRevokeIssue && <div className="cui-admin-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeAdminRevoke(); }}><div ref={adminRevokeDialogRef} role="dialog" aria-modal="true" aria-labelledby="admin-revoke-title" aria-describedby="admin-revoke-description" tabIndex={-1} className="cui-admin-dialog"><p className="cui-eyebrow">Reader access control</p><h2 id="admin-revoke-title">Revoke eBook access</h2><p id="admin-revoke-description" className="mt-4 text-slate-600">Revoke {adminRevokeIssue.ebook_title} for {adminRevokeIssue.patron_name}? Reader access will end immediately.</p><div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button ref={adminRevokeCancelRef} type="button" disabled={returnSubmitting} onClick={closeAdminRevoke} className="cui-secondary-button">Cancel</button><button type="button" disabled={returnSubmitting} onClick={() => { const issueId = adminRevokeIssue.issue_id; void returnEbookLoan(issueId, true, true).finally(() => setAdminRevokeIssue(null)); }} className="cui-danger-button">{returnSubmitting ? "Revoking…" : "Confirm revocation"}</button></div></div></div>}
              <footer className="cui-footer cui-admin-footer">
                <div><strong>Junaid Zaidi Library</strong><span>COMSATS University Islamabad · Digital Library Services</span></div>
                <div><span>Authorized librarian access</span><span>Koha remains the catalogue and identity authority.</span></div>
              </footer>
            </div>
          )}
        </div>
      )}

      {/* ========== STUDENT PORTAL ========== */}
      {portalMode === "student" && (
        <div id="student-portal" className="flex-1 flex flex-col">
          {/* Student Header */}
          <header className="cui-header px-4 sm:px-6 py-3">
            <div className="flex items-center gap-4">
              <img src={comsatsLogo} alt="COMSATS University Islamabad" className="cui-logo" />
              <div className="cui-brand-copy">
                <span className="cui-institution">COMSATS University Islamabad</span>
                <span className="cui-library">Junaid Zaidi Library</span>
                <span className="cui-product">Student eBook Portal</span>
              </div>
            </div>
            <nav aria-label="Student navigation" className="cui-nav">
              {currentPatron && <button type="button" onClick={()=>navigateStudent("dashboard")} aria-current={activeTab==="dashboard"?"page":undefined}>Dashboard</button>}
              <button type="button" onClick={()=>navigateStudent("catalog")} aria-current={activeTab==="catalog"?"page":undefined}>eBook Catalogue</button>
              {currentPatron && (
                <button type="button" onClick={()=>navigateStudent("loans")} aria-current={activeTab==="loans"?"page":undefined}>My eBooks</button>
              )}
              <a href="https://library.comsats.edu.pk/" target="_blank" rel="noopener noreferrer">Library Home <span className="sr-only">(opens in a new tab)</span></a>
              <button type="button" onClick={()=>setPortalMode("admin")}>Librarian Console</button>
            </nav>
            {currentPatron ? (
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 bg-green-50 border border-green-300 text-green-900 font-mono text-xs px-3 py-1.5 uppercase font-bold">
                  <User className="w-3.5 h-3.5 text-green-700" />
                  <span>{currentPatron.firstname} {currentPatron.surname} · {currentPatron.cardnumber}</span>
                </div>
                <button
                  id="btn-student-logout"
                  onClick={handlePatronLogout}
                  className="flex items-center gap-1.5 text-xs font-mono uppercase text-red-700 hover:text-red-900 font-bold"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Logout
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-slate-600 font-mono text-xs uppercase font-bold bg-slate-50 border border-slate-200 px-3 py-1.5">
                <User className="w-3.5 h-3.5" />
                Signed out
              </div>
            )}
          </header>

          {/* Student Content */}
          {activeTab === "reader" && activeReaderEbook && activeReaderIssue ? (
            /* SECURE READER */
            <div id="secure-reader-frame" className="flex-1 bg-[#121212] text-white flex flex-col">
              <div className="flex flex-col gap-3 border-b border-white/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div>
                  <span className="text-[10px] text-white/70 font-bold uppercase tracking-widest">Junaid Zaidi Library reader</span>
                  <h3 className="font-serif font-black text-lg text-white mt-1">{activeReaderEbook.title}</h3>
                  <p className="text-[11px] font-mono text-white/50">By {activeReaderEbook.author} · Licensed to: <strong className="text-white">{activeReaderIssue.koha_patron_id}</strong></p>
                </div>
                <button
                  onClick={() => {
                    navigateStudent(readerReturnTab);
                    logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, timeSpentRef.current);
                    timeSpentRef.current = 0;
                  }}
                  className="bg-white/10 hover:bg-white/20 text-white border border-white/10 px-4 py-2 text-xs font-mono uppercase tracking-wider"
                >
                  {readerReturnTab==="loans"?"Back to My eBooks":"Back to book details"}
                </button>
              </div>
              {/* readerCurrentPage seeds PdfReader.initialPage once per (issueId, token); live onPageChange updates must not reload the PDF document. */}
              <Suspense fallback={<div role="status" className="flex flex-1 items-center justify-center text-white">Loading secure reader...</div>}><PdfReader
                issueId={activeReaderIssue.issue_id}
                token={readerToken}
                initialPage={readerCurrentPage}
                onPageChange={setReaderCurrentPage}
                onClose={()=>navigateStudent(readerReturnTab)}
                onAccessEnded={()=>{
                  setReaderToken("");
                  setActiveReaderEbook(null);
                  setActiveReaderIssue(null);
                  setPatronActiveLoan(null);
                  setReaderError("Your reading session has expired. Please reopen the book.");
                  void fetchMyLoans();
                  navigateStudent(readerReturnTab);
                }}
              /></Suspense>
              {false && <div className="flex-1 flex flex-col bg-zinc-800 relative overflow-hidden select-none">
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.03] select-none uppercase font-mono font-bold text-5xl rotate-45 text-white">
                  CONFIDENTIAL · {activeReaderIssue.koha_patron_id}
                </div>
                <div className="w-full flex justify-between items-center text-xs font-mono text-white/55 bg-zinc-900 px-4 py-2 border-b border-white/5">
                  <span>PROTECTED PDF STREAM</span>
                  <span>PAGE: {readerCurrentPage} / {activeReaderEbook.pages}</span>
                  <ReaderSessionClock />
                </div>
                <div className="flex-1 flex flex-col justify-center items-center text-center p-8 space-y-4">
                  <div className="max-w-xl space-y-4">
                    <h4 className="text-amber-500 font-serif font-bold text-xl">CHAPTER {Math.floor(readerCurrentPage / 5) + 1}</h4>
                    <p className="text-sm text-white/80 leading-relaxed font-mono">
                      [Page {readerCurrentPage} — Content streamed securely from Single Storage Repository]
                    </p>
                    <div className="text-[10px] font-mono uppercase tracking-widest text-green-400 bg-black/40 px-3 py-1">
                      Read-online access is controlled by your active library issue.
                    </div>
                  </div>
                </div>
                <div className="w-full flex justify-between items-center text-xs font-mono bg-zinc-900 border-t border-white/5 p-3">
                  <div className="flex gap-1">
                    <button disabled={readerCurrentPage <= 1} onClick={() => setReaderCurrentPage(p => Math.max(1, p - 1))} className="bg-white/10 hover:bg-white/20 disabled:opacity-30 px-4 py-2 uppercase font-bold">Prev</button>
                    <button disabled={readerCurrentPage >= activeReaderEbook.pages} onClick={() => setReaderCurrentPage(p => Math.min(activeReaderEbook.pages, p + 1))} className="bg-white/10 hover:bg-white/20 disabled:opacity-30 px-4 py-2 uppercase font-bold">Next</button>
                  </div>
                  {activeReaderEbook.download_allowed ? (
                    <button disabled className="bg-green-600 text-white font-bold px-4 py-2 flex items-center gap-2 uppercase text-[10px]">
                      <Download className="w-3.5 h-3.5" />
                      Read Online
                    </button>
                  ) : (
                    <div className="text-[10px] text-red-400 bg-red-950/40 border border-red-900/60 px-3 py-2 flex items-center gap-1.5 uppercase font-bold">
                      <Lock className="w-3.5 h-3.5" />
                      Download Blocked
                    </div>
                  )}
                </div>
              </div>}
              <div className="bg-[#1a1a1a] px-6 py-3 text-xs font-mono text-white/40">
                <span className="text-amber-500 font-bold mr-2">SECURE SESSION ACTIVE</span> ·
                <span className="ml-2">Expires: {new Date(activeReaderIssue.expires_at).toLocaleDateString()}</span>
              </div>
            </div>
          ) : activeTab === "dashboard" && currentPatron ? (
            <StudentDashboard
              patron={currentPatron}
              loans={myLoans}
              loading={myLoansLoading}
              error={myLoansError}
              openingLoanId={openingLoanId}
              onRetry={()=>void fetchMyLoans()}
              onBrowse={()=>navigateStudent("catalog")}
              onViewLoans={()=>navigateStudent("loans")}
              onRead={loan=>void openMyEbook(loan)}
            />
          ) : activeTab === "loans" && currentPatron ? (
            <MyEbooks
              loans={myLoans}
              loading={myLoansLoading}
              error={myLoansError}
              returningLoanId={returningLoanId}
              renewingLoanId={renewingLoanId}
              openingLoanId={openingLoanId}
              onRetry={()=>void fetchMyLoans()}
              onRead={loan=>void openMyEbook(loan)}
              onReturn={loan=>void returnMyEbook(loan)}
              onRenew={loan=>void renewMyEbook(loan)}
            />
          ) : (
            /* STUDENT CATALOG VIEW */
            <div className="flex-1 flex flex-col lg:flex-row">
              {/* Left: Catalog */}
              <div id="student-catalog" className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-black/10 bg-white flex flex-col">
                <div className="p-6 border-b border-black/10">
                  <h1 className="text-2xl font-serif font-black tracking-tight">eBook Catalogue</h1>
                  <p className="text-sm text-black/60 mt-1">Browse digital titles available through Junaid Zaidi Library.</p>
                  <form className="relative mt-4" onSubmit={event=>{event.preventDefault();if(catalogSearchTimer.current)clearTimeout(catalogSearchTimer.current);void performCatalogSearch(opacSearchQuery);}} role="search">
                    <Search className="absolute left-3 top-3 w-4 h-4 text-black/40" />
                    <label htmlFor="ebook-search" className="sr-only">Search eBooks by title, author or ISBN</label>
                    <input
                      id="ebook-search"
                      type="text"
                      value={opacSearchQuery}
                      onChange={(e) => setOpacSearchQuery(e.target.value)}
                      placeholder="Search title, author or ISBN..."
                      className="w-full bg-[#F9F7F2] border border-black/20 pl-10 pr-20 py-2.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-black"
                    />
                    {opacSearchQuery&&<button type="button" onClick={()=>setOpacSearchQuery("")} className="absolute right-2 top-2 px-2 py-1 text-xs font-bold">Clear</button>}
                  </form>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-black/5">
                  {currentPatron && contentServiceStatus === "checking" && (
                    <div role="status" aria-live="polite" className="p-5 text-sm text-black/60">Loading the eBook catalogue…</div>
                  )}
                  {currentPatron && contentServiceStatus === "unavailable" && (
                    <div role="alert" className="m-4 rounded border border-amber-300 bg-amber-50 p-4 text-amber-950">
                      <p className="text-sm font-semibold">{contentServiceError}</p>
                      <button type="button" onClick={()=>void performCatalogSearch(opacSearchQuery)} className="mt-3 text-sm font-bold underline">Retry catalogue</button>
                    </div>
                  )}
                  {currentPatron&&catalogSearchState==="initial"&&<div className="p-6 text-sm text-black/60">Search the Junaid Zaidi Library eBook collection by title, author or ISBN.</div>}
                  {catalogSearchState==="searching"&&<div role="status" aria-live="polite" className="p-6 text-sm text-black/60">Searching library eBooks…</div>}
                  {catalogSearchState==="empty"&&<div className="p-6 text-sm text-black/60">No matching eBooks were found.</div>}
                  {catalogSearchState==="error"&&<div role="alert" className="m-4 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><p>{catalogSearchError}</p><button type="button" onClick={()=>void performCatalogSearch(opacSearchQuery)} className="mt-3 font-bold underline">Try again</button></div>}
                  {visibleCatalogBooks.map((book) => {
                    const searchResult = catalogSearchResults.find(result => String(result.kohaBiblioId) === book.koha_biblio_id);
                    return (
                    <button
                      key={book.ebook_id}
                      onClick={() => handleOpacSelectBook(book)}
                      className={`w-full text-left p-5 hover:bg-amber-50/60 transition-colors flex items-start gap-4 ${
                        selectedOpacBook?.koha_biblio_id === book.koha_biblio_id ? "bg-amber-50 border-l-4 border-amber-500" : "border-l-4 border-transparent"
                      }`}
                    >
                      <div className="cui-catalog-cover"><BookOpen aria-hidden="true" /></div>
                      <div className="min-w-0 flex-1">
                        <span className={`cui-status-badge ${book.fileAvailable===false?"cui-status-unavailable":"cui-status-available"}`}>{book.fileAvailable===false?"Unavailable":"Available as eBook"}</span>
                        <h4 className="font-serif font-black text-base text-[#121212] leading-snug">{book.title}</h4>
                        <p className="text-xs text-black/50 font-mono mt-1">By {book.author}</p>
                        {searchResult&&<p className="text-xs text-black/50 mt-2">
                          {[searchResult.publisher,searchResult.publicationYear,searchResult.isbn&&`ISBN ${searchResult.isbn}`].filter(Boolean).join(" · ")}
                        </p>}
                        <span className="inline-block mt-2 text-xs font-bold text-[#00317a] underline underline-offset-4">View eBook</span>
                      </div>
                      <ArrowRight className="w-4 h-4 shrink-0 text-black/30 self-center ml-2" />
                    </button>
                    );
                  })}
                  {false&&visibleCatalogBooks.length === 0 && catalogSearchState==="initial" && contentServiceStatus !== "checking" && contentServiceStatus !== "unavailable" && (
                    <div className="p-8 text-center text-black/40">
                      <Book className="w-10 h-10 mx-auto mb-3 text-black/20" />
                      <p className="text-sm font-semibold">No digital titles are currently available.</p>
                      <a className="inline-block mt-3 text-sm underline" href="https://library.comsats.edu.pk/" target="_blank" rel="noopener noreferrer">Explore Junaid Zaidi Library resources</a>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Detail / Access Panel */}
              <div id="student-detail" className="flex-1 p-6 lg:p-10 overflow-y-auto">
                {sessionError ? (
                  <div role="alert" className="max-w-xl mx-auto mt-10 border-2 border-red-300 bg-red-50 p-6"><h3 className="font-serif font-black text-2xl">Session check failed</h3><p className="mt-2 font-mono text-sm text-red-900">{sessionError}</p><button type="button" onClick={()=>window.location.reload()} className="mt-4 bg-black text-white px-4 py-2 font-mono text-xs uppercase">Retry</button></div>
                ) : opacState === "resolving" ? (
                  <div role="status" aria-live="polite" className="h-full flex flex-col items-center justify-center text-center"><RefreshCw className="w-10 h-10 animate-spin mb-4"/><h3 className="font-serif font-black text-2xl">Resolving eBook</h3><p className="font-mono text-sm text-black/60 mt-2">Checking the library's protected digital copy…</p></div>
                ) : opacState === "unavailable" ? (
                  <div role="alert" className="max-w-xl mx-auto mt-10 border-2 border-amber-300 bg-amber-50 p-6"><h3 className="font-serif font-black text-2xl">eBook unavailable</h3><p className="mt-2 font-mono text-sm text-amber-950">{opacError}</p></div>
                ) : !selectedOpacBook ? (
                  currentPatron ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-black/40">
                      <BookOpen className="w-20 h-20 text-black/15 mb-6" />
                      <h3 className="font-serif font-black text-3xl tracking-tight text-[#121212]">Select a Book</h3>
                      <p className="text-sm font-mono max-w-sm mt-3 leading-relaxed">Choose a title from the catalog on the left to view details and borrow it.</p>
                    </div>
                  ) : (
                    <form onSubmit={handlePatronLogin} className="cui-login-card max-w-md mx-auto mt-6 sm:mt-10 p-6 sm:p-8 space-y-5">
                      <p className="cui-eyebrow">Knowledge in your Hands</p>
                      <h1 className="font-serif font-black text-3xl">Student eBook Portal</h1>
                      <p className="text-sm text-black/65">Sign in with your library account to issue and read available eBooks.</p>
                      {loginError && <p role="alert" aria-live="assertive" className="text-xs font-mono font-bold text-red-700 bg-red-50 p-2">{loginError}</p>}
                      <div><label htmlFor="primary-cardnumber" className="cui-label">Username or card number</label><input id="primary-cardnumber" type="text" name="koha-cardnumber-primary" autoComplete="username" value={loginCardnumber} onChange={(e) => setLoginCardnumber(e.target.value)} className="cui-input" required /></div>
                      <div><label htmlFor="primary-password" className="cui-label">Password</label><input id="primary-password" type="password" name="koha-password-primary" autoComplete="current-password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} className="cui-input" required /></div>
                      <button type="submit" disabled={isLoggingIn} className="cui-primary-button w-full">{isLoggingIn ? "Signing in…" : "Sign in"}</button>
                      <a className="block text-center text-sm underline" href="https://library.comsats.edu.pk/" target="_blank" rel="noopener noreferrer">Visit the Junaid Zaidi Library website</a>
                    </form>
                  )
                ) : (
                  <div className="max-w-3xl space-y-6">
                    <div className="flex flex-col gap-6 sm:flex-row">
                      <div className="cui-detail-cover">{selectedOpacBook.cover_url?<img src={selectedOpacBook.cover_url} alt={`Cover of ${selectedOpacBook.title}`}/>:<BookOpen aria-hidden="true"/>}</div>
                      <div className="min-w-0 flex-1">
                        <span className={`cui-status-badge ${selectedOpacBook.fileAvailable===false?"cui-status-unavailable":"cui-status-available"}`}>{selectedOpacBook.fileAvailable===false?"Currently unavailable":"Available as eBook"}</span>
                        <h2 className="text-3xl font-serif font-black tracking-tight mt-3 leading-snug sm:text-4xl">{selectedOpacBook.title}</h2>
                        <p className="mt-2 text-base text-black/65">By {selectedOpacBook.author || "Unknown author"}</p>
                        {(selectedOpacBook.publisher||selectedCatalogResult?.publisher)&&<p className="mt-1 text-sm text-black/60">Published by {selectedOpacBook.publisher||selectedCatalogResult?.publisher}</p>}
                        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                          <div><dt className="font-bold text-black/45">Publication year</dt><dd>{selectedOpacBook.year||selectedCatalogResult?.publicationYear||"Not supplied"}</dd></div>
                          <div><dt className="font-bold text-black/45">ISBN</dt><dd>{selectedOpacBook.isbn||"Not supplied"}</dd></div>
                          {selectedOpacBook.pages>0&&<div><dt className="font-bold text-black/45">Length</dt><dd>{selectedOpacBook.pages} pages</dd></div>}
                        </dl>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 text-xs font-mono sm:grid-cols-3">
                      <div className="bg-white border border-black/10 p-3">
                        <div className="text-[10px] text-black/40 uppercase mb-1">Lending Period</div>
                        <div className="font-bold">{selectedOpacBook.access_policy.issue_duration_days} days</div>
                      </div>
                      <div className="bg-white border border-black/10 p-3">
                        <div className="text-[10px] text-black/40 uppercase mb-1">Departments</div>
                        <div className="font-bold truncate">{selectedOpacBook.access_policy.allowed_departments[0]}</div>
                      </div>
                      <div className="bg-white border border-black/10 p-3">
                        <div className="text-[10px] text-black/40 uppercase mb-1">Download</div>
                        <div className={`font-bold ${selectedOpacBook.download_allowed ? "text-green-700" : "text-red-700"}`}>
                          {selectedOpacBook.download_allowed ? "Allowed" : "Blocked"}
                        </div>
                      </div>
                    </div>
                    
                    <div className="border-l-4 border-[#ffc451] bg-[#eef6ff] p-4 text-sm text-[#062d4f]">
                      This protected title can be read online while your library loan is active. The file remains within the library's secure delivery service.
                    </div>

                    {/* Login / Borrow Section */}
                    <div className="border-t border-black/10 pt-6">
                      {!currentPatron ? (
                        <div className="space-y-4">
                          <div className="bg-amber-50 border-l-4 border-amber-600 p-4">
                            <p className="text-xs text-amber-900 font-mono leading-relaxed">
                              <strong>Login Required:</strong> You must authenticate with your Koha patron card number to borrow and read this eBook.
                            </p>
                          </div>
                          <form onSubmit={handlePatronLogin} className="bg-white border-2 border-black p-6 space-y-4">
                            <h4 className="font-serif font-bold text-lg">Student Login</h4>
                            {loginError && (
                              <p className="text-xs font-mono font-bold text-red-700 bg-red-50 p-2 border border-red-200">{loginError}</p>
                            )}
                            <div>
                              <label className="block text-[10px] font-mono font-bold uppercase mb-1.5">Koha Card Number</label>
                              <input
                                id="student-cardnumber" name="koha-cardnumber-book" autoComplete="off" type="text"
                                value={loginCardnumber}
                                onChange={(e) => setLoginCardnumber(e.target.value)}
                                placeholder="e.g. student123"
                                className="w-full bg-white border border-black p-2.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-black"
                                required
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-mono font-bold uppercase mb-1.5">Password</label>
                              <input
                                id="student-password" name="koha-password-book" autoComplete="new-password" type="password"
                                value={loginPassword}
                                onChange={(e) => setLoginPassword(e.target.value)}
                                placeholder="••••••••"
                                className="w-full bg-white border border-black p-2.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-black"
                                required
                              />
                            </div>
                            <button
                              id="btn-student-login"
                              type="submit"
                              disabled={isLoggingIn}
                              className="w-full py-3 bg-[#121212] text-white hover:bg-black font-mono text-sm uppercase font-bold tracking-widest"
                            >
                              {isLoggingIn ? "Verifying with Koha..." : "Log In"}
                            </button>
                          </form>
                        </div>
                      ) : (
                        <div className="space-y-6">
                          <div className="bg-green-50 border border-green-300 p-3 flex items-center justify-between font-mono text-xs">
                            <div>
                              <div className="font-bold text-green-900">{currentPatron.firstname} {currentPatron.surname}</div>
                              <div className="text-[10px] text-green-700">Dept: {currentPatron.department} · Card: {currentPatron.cardnumber}</div>
                            </div>
                            <span className="bg-green-100 text-green-800 border border-green-300 font-bold px-2 py-0.5 uppercase text-[9px]">Verified</span>
                          </div>

                          <div className="grid grid-cols-1 gap-3 text-xs font-mono sm:grid-cols-2">
                            <div className="bg-white border border-black/10 p-3">
                              <div className="text-[10px] text-black/40 uppercase mb-1">Allowed Departments</div>
                              <div className="font-bold">{selectedOpacBook.access_policy.allowed_departments.join(", ")}</div>
                            </div>
                            <div className="bg-white border border-black/10 p-3">
                              <div className="text-[10px] text-black/40 uppercase mb-1">Your Department</div>
                              <div className="font-bold">{currentPatron.department}</div>
                            </div>
                          </div>

                          <div className="border-t border-black/10 pt-4">
                            {catalogueState?.state === "LOAN_ACTIVE" ? (
                              <div className="bg-green-50 border-2 border-green-300 p-5 space-y-4">
                                <h4 className="font-serif font-black text-lg text-green-950 flex items-center gap-2">
                                  <CheckCircle className="w-5 h-5 text-green-600" />
                                  Active eBook loan
                                </h4>
                                {catalogueState.dueAt&&<p className="text-xs font-mono text-green-900">Due: <strong>{new Date(catalogueState.dueAt).toLocaleString()}</strong></p>}
                                <button type="button" onClick={()=>navigateStudent("loans")} className="bg-green-700 hover:bg-green-800 text-white font-serif font-black text-base px-6 py-3 inline-flex items-center gap-2"><BookOpen className="w-5 h-5" />View in My eBooks</button>
                              </div>
                            ) : (
                              <div className="space-y-4">
                                {catalogueState?.state==="REQUEST_PENDING"&&<div role="status" aria-live="polite" className="border-2 border-amber-300 bg-amber-50 p-5"><h4 className="font-serif text-lg font-black text-amber-950">Pending Librarian Approval</h4><p className="mt-2 text-xs font-mono text-amber-900">Your request is awaiting a librarian decision.</p><button type="button" onClick={()=>checkActiveLoan(selectedOpacBook.ebook_id)} className="cui-secondary-button mt-3">Check Status</button></div>}
                                {catalogueState?.state==="REQUEST_APPROVED_AWAITING_ISSUE"&&<div role="status" aria-live="polite" className="border-2 border-blue-300 bg-blue-50 p-5"><h4 className="font-serif text-lg font-black text-blue-950">Approved — awaiting issuance</h4><p className="mt-2 text-xs font-mono text-blue-900">Your request is approved and awaiting issuance.</p></div>}
                                {catalogueState?.state==="REQUEST_REJECTED"&&<div role="status" className="border border-red-300 bg-red-50 p-4 text-sm text-red-950"><strong>Request Rejected</strong></div>}
                                {(catalogueState?.state==="MAPPING_INVALID"||catalogueState?.state==="STATE_UNAVAILABLE"||!catalogueState)&&<div role="status" aria-live="polite" className="border border-slate-300 bg-slate-50 p-4 text-sm text-slate-700">Current eBook availability could not be confirmed.</div>}
                                {catalogueState?.canRequest&&<><p className="text-xs font-mono text-black/60 leading-relaxed">No active loan was found. Request librarian approval to access this eBook.</p><button
                                  id="btn-issue-ebook"
                                  aria-label="Request eBook"
                                  onClick={issueEbookLoan}
                                  disabled={issueSubmitting}
                                  className="py-3 px-8 bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 font-serif font-black text-xl tracking-tight flex items-center gap-2"
                                >
                                  <TrendingUp className="w-5 h-5" />
                                  {issueSubmitting?"Submitting Request...":"Request eBook"}
                                </button></>}
                              </div>
                            )}
                          </div>

                          {loanStatusMsg && (
                            <div role={loanStatusMsg.type==="error"?"alert":"status"} aria-live="polite" className={`p-4 text-xs font-mono font-bold ${
                              loanStatusMsg.type === "success" ? "bg-green-100 text-green-950 border border-green-300" : "bg-red-100 text-red-950 border border-red-300"
                            }`}>{loanStatusMsg.text}</div>
                          )}
                          {loanStatusMsg?.type==="success"&&<button type="button" onClick={()=>navigateStudent("loans")} className="cui-primary-button inline-flex items-center gap-2">Go to My eBooks <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>}
                          {readerError&&<div role="alert" aria-live="assertive" className="p-4 text-xs font-mono font-bold bg-red-100 text-red-950 border border-red-300">{readerError}</div>}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {portalMode === "student" && activeTab !== "reader" && (
        <footer className="cui-footer">
          <div><strong>Junaid Zaidi Library</strong><span>COMSATS University Islamabad · Islamabad Campus</span></div>
          <div><a href="https://library.comsats.edu.pk/" target="_blank" rel="noopener noreferrer">Official library website <span className="sr-only">(opens in a new tab)</span></a><span>© {new Date().getFullYear()} COMSATS University Islamabad</span></div>
        </footer>
      )}

    </div>
  );
}

