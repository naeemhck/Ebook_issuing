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
  Trash2, 
  Clock, 
  RotateCcw, 
  CheckCircle, 
  XCircle, 
  Lock, 
  ShieldCheck,
  User, 
  HelpCircle, 
  ArrowRight,
  Upload,
  RefreshCw,
  LogOut,
  ChevronLeft,
  ChevronRight
} from "lucide-react";
import { Ebook, EbookAccessRequest, EbookIssue, ReadingHistory, DownloadLog, KohaPatron, KohaConfig, CatalogSearchResult, MyEbookLoan } from "./types";
import { MyEbooks } from "./components/MyEbooks";
import { StudentDashboard } from "./components/StudentDashboard";
import { ApiError, catalogSearchMessage, diagnosticReason, isAbortError, loanListMessage, loginMessage, patronSessionIsInvalid, patronSessionIsValid, portalApi, readerSessionMessage, readOpacDestination, safeInternalDestination, safeMessage } from "./api/portalApi";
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
  const [kohaConfig, setKohaConfig] = useState<KohaConfig>({
    pdfStorageMode: "local"
  });
  const [configLoaded,setConfigLoaded]=useState(false);

  // State for Catalog / New eBook Registration
  const [registerBiblioId, setRegisterBiblioId] = useState("");
  const [isLoadingKohaBiblio, setIsLoadingKohaBiblio] = useState(false);
  const [tempBiblioData, setTempBiblioData] = useState<any | null>(null);
  const [newEbookPolicyDays, setNewEbookPolicyDays] = useState(7);
  const [newEbookAllowedDepts, setNewEbookAllowedDepts] = useState<string[]>(["All"]);
  const [newEbookDownloadAllowed, setNewEbookDownloadAllowed] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [registerStatusMsg, setRegisterStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Koha Configuration form state
  const [configSimulated, setConfigSimulated] = useState(true);
  const [configSuccessMsg, setConfigSuccessMsg] = useState(false);

  // OPAC Simulator State
  const [opacSearchQuery, setOpacSearchQuery] = useState("");
  const [catalogMode,setCatalogMode]=useState<"unknown"|"local"|"koha">("unknown");
  const [catalogSearchResults,setCatalogSearchResults]=useState<CatalogSearchResult[]>([]);
  const [catalogSearchState,setCatalogSearchState]=useState<"initial"|"searching"|"results"|"empty"|"error">("initial");
  const [catalogSearchError,setCatalogSearchError]=useState("");
  const catalogSearchTimer=useRef<ReturnType<typeof setTimeout>>();
  const catalogSearchController=useRef<AbortController>();
  const catalogSearchSequence=useRef(0);
  const [selectedOpacBook, setSelectedOpacBook] = useState<Ebook | null>(null);
  const [selectedCatalogResult, setSelectedCatalogResult] = useState<CatalogSearchResult | null>(null);
  const [patronActiveLoan, setPatronActiveLoan] = useState<EbookIssue | null>(null);
  const [patronEbookRequest, setPatronEbookRequest] = useState<EbookAccessRequest | null>(null);
  const [loanStatusMsg, setLoanStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [opacState, setOpacState] = useState<"idle"|"login-required"|"resolving"|"available"|"unavailable">("idle");
  const [opacError, setOpacError] = useState("");
  const [issueSubmitting, setIssueSubmitting] = useState(false);
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [myLoans,setMyLoans]=useState<MyEbookLoan[]>([]);
  const [myLoansLoading,setMyLoansLoading]=useState(false);
  const [myLoansError,setMyLoansError]=useState("");
  const [returningLoanId,setReturningLoanId]=useState<string|null>(null);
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
    if (adminAuthenticated) { fetchEbooks(); fetchIssues(); fetchReports(); fetchConfig(); }
  }, [authChecked, currentPatron, adminAuthenticated]);
  useEffect(()=>{if(configLoaded&&kohaConfig.pdfStorageMode==="koha"&&activeTab==="catalog"&&portalMode==="admin")setActiveTab("dashboard");},[configLoaded,kohaConfig.pdfStorageMode,activeTab,portalMode]);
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

  const fetchEbooks = async () => {
    setContentServiceStatus("checking");
    setContentServiceError("");
    try {
      setEbooks(await portalApi.ebooks());
      setContentServiceStatus("available");
    } catch (err) {
      if(err instanceof ApiError&&err.status===401){setCurrentPatron(null);setContentServiceStatus("unknown");return;}
      setContentServiceStatus("unavailable");
      setContentServiceError(safeMessage(err,"The eBook catalogue is temporarily unavailable."));
    }
  };

  async function fetchMyLoans(){if(!currentPatron)return;setMyLoansLoading(true);setMyLoansError("");try{const response=await portalApi.myLoans();setMyLoans(response.loans);}catch(error){if(error instanceof ApiError&&error.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsValid(session)){setCurrentPatron(session.user);setMyLoansError("Your eBook loans could not be loaded. Please try again.");return;}if(!patronSessionIsInvalid(session)){setMyLoansError("Your eBook loans could not be loaded because the session could not be verified. Please try again.");return;}setCurrentPatron(null);setActiveTab("catalog");setLoginError("Your session has expired. Please sign in again.");return;}setMyLoansError(loanListMessage(error));}finally{setMyLoansLoading(false);}}
  const navigateStudent=(tab:"dashboard"|"catalog"|"loans")=>{setActiveTab(tab);const target=tab==="dashboard"?"/dashboard":tab==="loans"?"/my-ebooks":"/catalogue";if(tab!=="catalog"){setSelectedOpacBook(null);setSelectedCatalogResult(null);}if(window.location.pathname!==target||window.location.search)window.history.pushState(null,"",target);};
  const navigateAdmin=(tab:string)=>{setActiveTab(tab);const target=tab==="admin-ebooks"?"/admin/ebooks":"/";if(window.location.pathname!==target||window.location.search)window.history.pushState(null,"",target);};

  const loadCatalogMode=async()=>{try{const capability=await portalApi.capabilities();setCatalogMode(capability.catalogMode);if(capability.catalogMode==="local")await fetchEbooks();else{setEbooks([]);setContentServiceStatus("available");}}catch(error){if(error instanceof ApiError&&error.status===401){setCurrentPatron(null);return;}setContentServiceStatus("unavailable");setContentServiceError("The eBook catalogue is temporarily unavailable. Please try again.");}};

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

  const fetchConfig = async () => {
    try {
      const data = await portalApi.capabilities();
      setKohaConfig({pdfStorageMode:data.catalogMode});
      setConfigSimulated(false);
      setConfigLoaded(true);
    } catch (err) {
      setConfigLoaded(false);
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
    finally { setCurrentPatron(null); setPatronActiveLoan(null);setPatronEbookRequest(null);setMyLoans([]);setMyLoansError(""); setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);setLoginCardnumber(""); setLoginPassword(""); setLoginError(""); setSelectedOpacBook(null);setSelectedCatalogResult(null); setPortalMode("student");setActiveTab("catalog");window.history.replaceState(null,"","/catalogue"); }
  };

  // Check if current patron has an active loan for this book
  const checkActiveLoan = async (biblioId: string) => {
    try {
      const data=await portalApi.activeIssue(biblioId);setPatronActiveLoan(data.hasActive&&data.issue?data.issue:null);setPatronEbookRequest(data.request??null);
    } catch (err) {
      setLoanStatusMsg({type:"error",text:safeMessage(err,"The current issue status could not be loaded.")});
    }
  };

  // Submit an approval request; only a librarian approval can create the digital loan.
  const issueEbookLoan = async () => {
    if (!currentPatron || !selectedOpacBook||issueSubmitting) return;
    setLoanStatusMsg(null);
    setIssueSubmitting(true);
    try {
      const data=await portalApi.requestEbook(selectedOpacBook.ebook_id);setPatronActiveLoan(data.state==="active"&&data.issue?data.issue:null);setPatronEbookRequest(data.request);setReaderError("");setOpacError("");setOpacState("available");setLoanStatusMsg({type:"success",text:data.message});triggerNotification(data.message);if(data.state==="active")void fetchMyLoans();
    } catch (err) {
      setLoanStatusMsg({type:"error",text:safeMessage(err,"The eBook request could not be submitted.")});if(err instanceof ApiError&&err.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsInvalid(session))setCurrentPatron(null);}
    } finally{setIssueSubmitting(false);}
  };

  // Return loan early (Librarian or student can return)
  const returnEbookLoan = async (issueId: string, refreshTabAfter: boolean = true) => {
    if(returnSubmitting||!window.confirm("Return this eBook now? Reader access will end immediately."))return;
    setReturnSubmitting(true);
    try {
      const data=await portalApi.returnIssue(issueId);setPatronActiveLoan(data.issue);setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);setActiveTab("catalog");triggerNotification("eBook returned. Reader access has ended.");
    } catch (err) {
      triggerNotification(safeMessage(err,"The eBook could not be returned."),"error");
    } finally{setReturnSubmitting(false);}
  };
  const handleAdminSessionExpired=useCallback(()=>{setAdminAuthenticated(false);setAdminLoginError("Your librarian session has expired. Please sign in again.");},[]);

  const returnMyEbook=async(loan:MyEbookLoan)=>{if(returningLoanId||!window.confirm("Return this eBook? You will lose access immediately after it is returned."))return;setReturningLoanId(loan.loan_id);try{const response=await portalApi.returnLoan(loan.loan_id);setMyLoans(current=>current.map(item=>item.loan_id===response.loan.loan_id?response.loan:item));if(activeReaderIssue?.issue_id===loan.reader_issue_id){setReaderToken("");setActiveReaderEbook(null);setActiveReaderIssue(null);}if(patronActiveLoan?.issue_id===loan.loan_id)setPatronActiveLoan({...patronActiveLoan,status:"RETURNED"});triggerNotification("eBook returned. Reader access has ended.");}catch(error){if(error instanceof ApiError&&error.status===401){const session=await portalApi.session().catch(()=>undefined);if(patronSessionIsInvalid(session)){setCurrentPatron(null);setActiveTab("catalog");setLoginError("Your session has expired. Please sign in again.");return;}triggerNotification("The return could not be completed because your session could not be verified. Please try again.","error");return;}triggerNotification(safeMessage(error,"The eBook could not be returned."),"error");}finally{setReturningLoanId(null);}};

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

  // Search Koha API for Biblionumber to register in Portal
  const searchKohaBiblio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!registerBiblioId) return;
    setIsLoadingKohaBiblio(true);
    setRegisterStatusMsg(null);
    setTempBiblioData(null);
    try {
      const res = await fetch(`/api/koha/biblios/${encodeURIComponent(registerBiblioId)}`);
      if (res.ok) {
        const data = await res.json();
        setTempBiblioData(data);
        triggerNotification(`Found record in Koha: "${data.title}"`);
      } else {
        setRegisterStatusMsg({ type: "error", text: "Biblio ID not found in Koha catalog search" });
      }
    } catch (err) {
      setRegisterStatusMsg({ type: "error", text: "Could not connect to Koha REST API" });
    } finally {
      setIsLoadingKohaBiblio(false);
    }
  };

  // Keep only the selected File reference; multipart upload streams it to the server.
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== "application/pdf" && !file.name.endsWith(".pdf")) {
      triggerNotification("Only PDF documents are supported for single protected storage.", "error");
      return;
    }

    setUploadedFile(file);
    setUploadedFileName(file.name);
    triggerNotification(`Selected "${file.name}" (${(file.size/1024/1024).toFixed(2)} MiB).`);
  };

  // Register Ebook in Issuing Portal
  const handleRegisterEbook = async () => {
    if (!tempBiblioData) return;
    try {
      const res = await fetch("/api/ebooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          koha_biblio_id: tempBiblioData.biblionumber,
          title: tempBiblioData.title,
          author: tempBiblioData.author,
          year: tempBiblioData.publicationyear,
          isbn: tempBiblioData.isbn,
          pages: tempBiblioData.pages || 120,
          download_allowed: newEbookDownloadAllowed,
          access_policy: {
            issue_duration_days: newEbookPolicyDays,
            allowed_departments: newEbookAllowedDepts
          },
        })
      });
      const data = await res.json();
      if (res.ok) {
        setRegisterStatusMsg({ type: "success", text: "eBook registered in issuing portal & referenced successfully!" });
        triggerNotification("eBook registered in issuing portal");
        // Clear state
        setRegisterBiblioId("");
        setTempBiblioData(null);
        if(uploadedFile){const formData=new FormData();formData.append("file",uploadedFile);const uploadResponse=await fetch(`/api/admin/ebooks/${data.ebook.ebook_id}/file`,{method:"POST",credentials:"include",body:formData});if(!uploadResponse.ok){const uploadError=await safeResponseJson(uploadResponse);throw new Error(uploadError?.error?.message||"eBook registered, but PDF upload failed.");}}
        setUploadedFile(null);
        setUploadedFileName("");
        fetchEbooks();
      } else {
        setRegisterStatusMsg({ type: "error", text: data.error || "Registration failed" });
      }
    } catch (err) {
      setRegisterStatusMsg({ type: "error", text: "Failed to connect to portal inventory server." });
    }
  };

  // Deregister eBook
  const handleDeregisterEbook = async (ebookId: string) => {
    if (!window.confirm("Are you sure you want to deregister this eBook? This will purge all associated files from secure storage.")) return;
    try {
      const res = await fetch(`/api/ebooks/${ebookId}`, {
        method: "DELETE", credentials: "include"
      });
      if (res.ok) {
        triggerNotification("eBook deregistered successfully!");
        fetchEbooks();
      } else {
        triggerNotification("Failed to deregister eBook", "error");
      }
    } catch (err) {
      console.error("Deregistering book error:", err);
    }
  };

  // Simulated department tags for policies
  const departmentsList = ["Computer Science", "Software Engineering", "Electrical Engineering", "Mechanical Engineering", "Business", "Humanities", "All"];

  // Toggle department in policy configuration
  const handleToggleDept = (dept: string) => {
    if (dept === "All") {
      setNewEbookAllowedDepts(["All"]);
    } else {
      let filtered = newEbookAllowedDepts.filter(d => d !== "All");
      if (filtered.includes(dept)) {
        filtered = filtered.filter(d => d !== dept);
        if (filtered.length === 0) filtered = ["All"];
      } else {
        filtered.push(dept);
      }
      setNewEbookAllowedDepts(filtered);
    }
  };

  // Quick select helper in OPAC/Student catalog
  const handleOpacSelectBook = (book: Ebook) => {
    const biblioId=Number(book.koha_biblio_id);const result=catalogSearchResults.find(item=>item.kohaBiblioId===biblioId)??null;setSelectedCatalogResult(result);window.history.pushState(null,"",`/ebooks/access?biblioId=${encodeURIComponent(String(biblioId))}`);
    if(book.ebook_id.startsWith("catalog-search:")){if(catalogMode==="local"){const existing=ebooks.find(item=>Number(item.koha_biblio_id)===biblioId);if(existing){setSelectedOpacBook({...existing,publisher:result?.publisher??existing.publisher});setLoanStatusMsg(null);void checkActiveLoan(existing.ebook_id);}return;}setOpacState("resolving");setOpacError("");void portalApi.resolveBiblio(biblioId).then(async({ebook})=>{const enriched={...ebook,publisher:result?.publisher??ebook.publisher};setEbooks(current=>[enriched,...current.filter(item=>item.ebook_id!==ebook.ebook_id)]);setSelectedOpacBook(enriched);setOpacState("available");await checkActiveLoan(ebook.ebook_id);}).catch(error=>{setOpacState("unavailable");setOpacError(safeMessage(error,"This eBook could not be resolved."));});return;}
    setSelectedOpacBook(book);
    setLoanStatusMsg(null);
    if (currentPatron) {
      checkActiveLoan(book.ebook_id);
    }
  };

  const visibleCatalogBooks:Ebook[]=opacSearchQuery.trim().length>=2?catalogSearchResults.map(result=>({ebook_id:`catalog-search:${result.kohaBiblioId}`,koha_biblio_id:String(result.kohaBiblioId),title:result.title,author:result.author??"Unknown author",year:Number(result.publicationYear)||0,isbn:result.isbn??"N/A",publisher:result.publisher,pages:0,file_ref:"protected",file_type:"PDF",fileAvailable:result.available,download_allowed:false,access_policy:{issue_duration_days:7,allowed_departments:["All"]}})):catalogMode==="local"?ebooks:[];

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
                  onClick={() => { setPortalMode("student"); fetchEbooks(); }}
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
            <div className="flex-1 flex items-center justify-center p-8 bg-[#F9F7F2]">
              <div className="w-full max-w-md">
                <button
                  onClick={() => setPortalMode("landing")}
                  className="flex items-center gap-2 text-xs font-mono uppercase text-black/50 hover:text-black mb-8 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back to Portal Selection
                </button>

                <div className="bg-white border-4 border-black p-8 space-y-6">
                  <div>
                    <div className="w-12 h-12 bg-amber-500 flex items-center justify-center mb-4">
                      <Settings className="w-6 h-6 text-black" />
                    </div>
                    <h2 className="text-4xl font-serif font-black tracking-tight">Librarian Login</h2>
                    <p className="text-xs font-mono text-black/50 mt-1 uppercase tracking-wider">
                      Authenticate with your Koha staff credentials
                    </p>
                  </div>

                  {adminLoginError && (
                    <div className="bg-red-50 border border-red-300 text-red-900 p-3 text-xs font-mono font-bold">
                      {adminLoginError}
                    </div>
                  )}

                  <form onSubmit={handleAdminLogin} className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-mono font-bold uppercase tracking-wider mb-1.5">Koha Staff Username</label>
                      <input
                        id="admin-username"
                        type="text"
                        value={adminLoginUser}
                        onChange={(e) => setAdminLoginUser(e.target.value)}
                        placeholder="Koha staff username"
                        className="w-full bg-white border border-black p-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-black"
                        required
                        autoFocus
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono font-bold uppercase tracking-wider mb-1.5">Password</label>
                      <input
                        id="admin-password"
                        type="password"
                        value={adminLoginPass}
                        onChange={(e) => setAdminLoginPass(e.target.value)}
                        placeholder="••••••••••••"
                        className="w-full bg-white border border-black p-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-black"
                        required
                      />
                    </div>
                    <button
                      id="btn-admin-login"
                      type="submit"
                      disabled={isAdminLoggingIn}
                      className="w-full py-4 bg-[#121212] text-white hover:bg-black font-mono text-sm uppercase font-bold tracking-widest transition-colors disabled:opacity-60"
                    >
                      {isAdminLoggingIn ? "Verifying with Koha..." : "Unlock Librarian Console"}
                    </button>
                  </form>
                  <p className="text-[10px] font-mono text-black/40 text-center">
                    Uses your Koha staff account credentials (same as Koha Staff Interface login)
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* Admin Dashboard (authenticated) */
            <div id="admin-layout" className="flex flex-col lg:flex-row flex-1">

              {/* Admin Sidebar */}
              <aside id="admin-sidebar" className="w-full lg:w-72 bg-[#121212] text-white flex flex-col p-6 shrink-0 justify-between">
                <div>
                  <div className="mb-8 mt-1">
                    <h1 className="text-2xl font-serif font-black tracking-tight leading-none">
                      KOHA <span className="text-xs font-mono font-bold tracking-widest text-white/40 block mt-0.5">LIBRARIAN CONSOLE</span>
                    </h1>
                    <div className="flex items-center gap-2 mt-3">
                      <span className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse"></span>
                      <span className="text-[10px] font-mono uppercase text-white/50">
                        {kohaConfig.pdfStorageMode === "koha" ? "Koha-backed" : "Portal storage"}
                      </span>
                    </div>
                  </div>

                  <nav className="space-y-1">
                    {([
                      { id: "dashboard", label: "Dashboard", Icon: TrendingUp },
                      ...(configLoaded&&kohaConfig.pdfStorageMode === "local" ? [{ id: "catalog", label: "eBook Inventory", Icon: Book }] : []),
                      { id: "admin-ebooks", label: "eBook Administration", Icon: ShieldCheck },
                      { id: "ebook-requests", label: "eBook Requests", Icon: CheckCircle },
                      { id: "circulation", label: "Circulation Logs", Icon: RefreshCw },
                      { id: "reports", label: "Audits & Reports", Icon: FileText },
                      { id: "config", label: "Koha REST Setup", Icon: Settings },
                    ] as const).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        id={`nav-btn-${id}`}
                        onClick={() => navigateAdmin(id)}
                        className={`w-full text-left px-4 py-3 font-mono text-sm font-bold uppercase tracking-wider transition-all flex items-center gap-3 ${
                          activeTab === id
                            ? "bg-amber-500 text-black"
                            : "text-white/60 hover:text-white hover:bg-white/10"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        {label}
                      </button>
                    ))}
                  </nav>
                </div>

                <div className="border-t border-white/10 pt-4 space-y-3">
                  <div className="text-[10px] font-mono uppercase text-white/30">Logged in as</div>
                  <div className="text-sm font-mono font-bold text-white truncate">{adminLoginUser}</div>
                  <button
                    id="btn-admin-logout"
                    onClick={handleAdminLogout}
                    className="w-full flex items-center gap-2 text-red-400 hover:text-red-300 font-mono text-xs uppercase font-bold transition-colors py-2"
                  >
                    <LogOut className="w-4 h-4" />
                    Sign Out
                  </button>
                </div>
              </aside>

              {/* Admin Main Content */}
              <main id="admin-main" className="flex-1 flex flex-col min-w-0 bg-[#F9F7F2]">
                <header className="h-16 border-b border-black/10 bg-white flex items-center justify-between px-8">
                  <div className="text-xs font-extrabold uppercase tracking-widest text-black/50 font-mono">
                    METROPOLITAN UNIVERSITY / DIGITAL ARCHIVES
                  </div>
                  <div className="text-xs font-mono text-black/40 uppercase">
                    {ebooks.length} eBooks · {issues.filter(i => i.status === "ACTIVE").length} Active Loans
                  </div>
                </header>

                <div id="admin-content" className="flex-1 p-6 lg:p-10 overflow-y-auto">

                  {/* DASHBOARD TAB */}
                  {activeTab === "dashboard" && (
                    <div id="dashboard-tab" className="space-y-10">
                      <div className="flex flex-col lg:flex-row lg:items-end justify-between border-b-4 border-[#121212] pb-8 gap-6">
                        <div>
                          <h2 className="text-[80px] font-serif font-black leading-none tracking-tighter text-[#121212]">
                            {ebooks.length}
                          </h2>
                          <p className="text-sm font-extrabold uppercase tracking-[0.2em] mt-2 font-mono text-black/60">
                            eBook Titles in Digital Vault
                          </p>
                        </div>
                        <div className="flex flex-row gap-6">
                          <div className="bg-white border-2 border-[#121212] p-4 min-w-[130px]">
                            <p className="text-3xl font-serif font-black tracking-tight">{issues.filter(i => i.status === "ACTIVE").length}</p>
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-black/50 mt-1 font-mono">Active Loans</p>
                          </div>
                          <div className="bg-[#121212] text-white p-4 min-w-[130px]">
                            <p className="text-3xl font-serif font-black tracking-tight">{readingHistory.length}</p>
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-white/50 mt-1 font-mono">Read Sessions</p>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
                        <div className="lg:col-span-2 space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="font-serif font-black text-2xl tracking-tight">Active Digital Loans</h3>
                            <button onClick={() => setActiveTab("circulation")} className="text-xs font-mono font-bold uppercase underline hover:text-amber-700">View All</button>
                          </div>
                          <div className="bg-white border-2 border-black/10 overflow-hidden">
                            {issues.filter(i => i.status === "ACTIVE").length === 0 ? (
                              <div className="p-8 text-center text-black/40">
                                <Clock className="w-10 h-10 mx-auto mb-3 text-black/20" />
                                <p className="font-mono text-sm uppercase">No active digital loans recorded</p>
                                <p className="text-xs text-black/50 mt-1">Students borrow eBooks from the Student Portal.</p>
                              </div>
                            ) : (
                              <div className="divide-y divide-black/5">
                                {issues.filter(i => i.status === "ACTIVE").slice(0, 5).map((issue) => (
                                  <div key={issue.issue_id} className="flex items-center justify-between p-4 hover:bg-[#F9F7F2]/50">
                                    <div>
                                      <p className="font-bold text-base">{issue.ebook_title}</p>
                                      <p className="text-xs font-mono text-black/50 mt-0.5 uppercase">Patron: {issue.koha_patron_id} ({issue.patron_name})</p>
                                    </div>
                                    <div className="flex items-center gap-3">
                                      <div className="text-right">
                                        <span className="inline-block px-2 py-0.5 bg-green-100 text-green-800 text-[10px] font-mono font-bold uppercase">ACTIVE</span>
                                        <p className="text-[10px] font-mono text-black/50 mt-0.5">Expires: {new Date(issue.expires_at).toLocaleDateString()}</p>
                                      </div>
                                      <button onClick={() => returnEbookLoan(issue.issue_id)} className="border border-red-200 text-red-700 hover:bg-red-50 px-2 py-1 text-xs font-mono uppercase">Revoke</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="space-y-4">
                          <h3 className="font-serif font-black text-2xl tracking-tight">Koha Connection</h3>
                          <div className="bg-white border-2 border-black/10 p-6 space-y-4">
                            <div className="space-y-2 text-xs font-mono">
                              <div className="flex justify-between pb-2 border-b border-black/5">
                                <span className="text-black/50 uppercase">REST Gateway</span>
                                <span className="font-bold text-green-700">Online</span>
                              </div>
                              <div className="flex justify-between pb-2 border-b border-black/5">
                                <span className="text-black/50 uppercase">Mode</span>
                                <span className="font-bold text-amber-600">{kohaConfig.pdfStorageMode === "koha" ? "Koha-backed" : "Portal storage"}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-black/50 uppercase">Staff ID</span>
                                <span className="font-bold truncate max-w-[120px]">Managed by server</span>
                              </div>
                            </div>
                            <button onClick={() => setActiveTab("config")} className="w-full py-2.5 bg-[#121212] text-white hover:bg-black font-mono text-xs uppercase font-bold tracking-wider">
                              Reconfigure API
                            </button>
                          </div>

                          <div className="bg-white border-2 border-black/10 p-5 space-y-2">
                            <div className="text-xs font-mono uppercase tracking-widest text-black/40 mb-2">Quick Actions</div>
                            {configLoaded&&kohaConfig.pdfStorageMode === "local" && <button onClick={() => setActiveTab("catalog")} className="w-full text-left text-sm font-serif font-bold hover:text-amber-700 flex items-center gap-2 py-1">
                              <Plus className="w-4 h-4" /> Register New eBook
                            </button>}
                            <button onClick={() => setActiveTab("reports")} className="w-full text-left text-sm font-serif font-bold hover:text-amber-700 flex items-center gap-2 py-1">
                              <FileText className="w-4 h-4" /> View Audit Logs
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* EBOOK INVENTORY TAB */}
                  {activeTab === "catalog" && configLoaded&&kohaConfig.pdfStorageMode === "local" && (
                    <div id="catalog-tab" className="space-y-10">
                      <div className="flex flex-col md:flex-row md:items-center justify-between border-b-2 border-black pb-4 gap-4">
                        <div>
                          <h2 className="text-4xl font-serif font-black tracking-tight">eBook Protected Inventory</h2>
                          <p className="text-xs font-mono text-black/50 mt-1 uppercase">Register books from Koha catalog and configure lending policies</p>
                        </div>
                        <div className="text-xs font-mono text-black/60 bg-white border border-black/15 px-3 py-1.5 uppercase font-bold">
                          Vault Size: {ebooks.length} files
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
                        <div className="space-y-6">
                          <h3 className="font-serif font-black text-2xl tracking-tight">Register & Upload</h3>
                          <div className="bg-white border-2 border-[#121212] p-6 space-y-6">
                            <p className="text-xs text-black/60 font-mono leading-relaxed">
                              Enter a <strong>Koha Biblio ID</strong> to fetch the MARC metadata and register the eBook in the digital vault.
                            </p>
                            <form onSubmit={searchKohaBiblio} className="space-y-3">
                              <label className="block text-xs font-mono font-bold uppercase tracking-wider">Koha Biblio Number</label>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={registerBiblioId}
                                  onChange={(e) => setRegisterBiblioId(e.target.value)}
                                  placeholder="e.g. 1, 2, 3"
                                  className="flex-1 bg-white border border-black p-2.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-black"
                                />
                                <button type="submit" disabled={isLoadingKohaBiblio} className="bg-black text-white hover:bg-black/85 px-4 font-mono text-xs uppercase font-bold tracking-wider">
                                  {isLoadingKohaBiblio ? "Searching..." : "Fetch"}
                                </button>
                              </div>
                            </form>

                            {tempBiblioData && (
                              <div className="bg-amber-50 border-2 border-[#121212] p-4 space-y-4">
                                <div className="text-xs font-mono uppercase tracking-widest text-amber-900 font-bold">Koha Record Found</div>
                                <div className="space-y-1 text-xs font-mono text-amber-950">
                                  <div><strong>TITLE:</strong> {tempBiblioData.title}</div>
                                  <div><strong>AUTHOR:</strong> {tempBiblioData.author}</div>
                                  <div><strong>ISBN:</strong> {tempBiblioData.isbn}</div>
                                  <div><strong>PAGES:</strong> {tempBiblioData.pages}</div>
                                </div>

                                <div className="border-t border-amber-200 pt-4 space-y-4">
                                  <div>
                                    <label className="block text-xs font-mono font-bold uppercase tracking-wider mb-1.5">Lending Duration (Days)</label>
                                    <input type="number" min="1" max="30" value={newEbookPolicyDays} onChange={(e) => setNewEbookPolicyDays(parseInt(e.target.value) || 7)} className="w-full bg-white border border-black p-2 text-xs font-mono" />
                                  </div>
                                  <div>
                                    <label className="block text-xs font-mono font-bold uppercase tracking-wider mb-2">Allowed Departments</label>
                                    <div className="flex flex-wrap gap-1.5">
                                      {departmentsList.map((dept) => (
                                        <button key={dept} type="button" onClick={() => handleToggleDept(dept)} className={`px-2 py-1 text-[10px] font-mono border transition-colors ${
                                          newEbookAllowedDepts.includes(dept) ? "bg-black text-white border-black" : "bg-white text-black/60 border-black/10 hover:border-black"
                                        }`}>{dept}</button>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3 bg-white p-3 border border-black/10">
                                    <input type="checkbox" id="download_allowed" checked={newEbookDownloadAllowed} onChange={(e) => setNewEbookDownloadAllowed(e.target.checked)} className="w-4 h-4" />
                                    <label htmlFor="download_allowed" className="text-xs font-mono font-bold cursor-pointer">Allow secure local PDF download</label>
                                  </div>
                                  <div>
                                    <label className="block text-xs font-mono font-bold uppercase tracking-wider mb-2">Upload Protected PDF</label>
                                    <div className="border border-dashed border-black/30 p-4 text-center hover:bg-white transition-colors relative cursor-pointer">
                                      <input type="file" accept=".pdf" onChange={handleFileUpload} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
                                      <Upload className="w-6 h-6 mx-auto mb-1.5 text-black/40" />
                                      <p className="text-[10px] font-mono uppercase font-bold text-black/70">
                                        {uploadedFileName ? `Attached: ${uploadedFileName}` : "Drag PDF or Click to Select"}
                                      </p>
                                    </div>
                                  </div>
                                  <button type="button" onClick={handleRegisterEbook} className="w-full py-3 bg-[#121212] text-[#F9F7F2] hover:bg-black font-serif font-black text-lg tracking-tight">
                                    Add to Digital Vault
                                  </button>
                                </div>
                              </div>
                            )}

                            {registerStatusMsg && (
                              <div className={`p-4 text-xs font-mono font-bold ${
                                registerStatusMsg.type === "success" ? "bg-green-100 text-green-900 border border-green-300" : "bg-red-100 text-red-900 border border-red-300"
                              }`}>{registerStatusMsg.text}</div>
                            )}
                          </div>
                        </div>

                        <div className="lg:col-span-2 space-y-6">
                          <h3 className="font-serif font-black text-2xl tracking-tight">Registered eBooks</h3>
                          <div className="bg-white border-2 border-black/15 overflow-hidden">
                            {ebooks.length === 0 ? (
                              <div className="p-12 text-center text-black/40">
                                <Book className="w-12 h-12 mx-auto mb-4 text-black/20" />
                                <p className="font-serif font-black text-xl">No eBooks Registered Yet</p>
                                <p className="text-xs font-mono mt-1">Register books from the Koha catalog using the form on the left.</p>
                              </div>
                            ) : (
                              <div className="divide-y divide-black/10">
                                {ebooks.map((ebook) => (
                                  <div key={ebook.ebook_id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#F9F7F2]/40">
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-2">
                                        <span className="font-mono text-xs bg-black text-white px-1.5 py-0.5 font-bold uppercase">Biblio #{ebook.koha_biblio_id}</span>
                                        <span className="font-mono text-xs text-black/40">ID: {ebook.ebook_id}</span>
                                      </div>
                                      <h4 className="font-serif font-black text-lg leading-snug">{ebook.title}</h4>
                                      <p className="text-xs text-black/60 font-mono">By {ebook.author} ({ebook.year}) · {ebook.pages} pages</p>
                                      <div 
                                        className="mt-2 p-2 bg-[#F9F7F2] border border-black/10 rounded font-mono text-[10px] text-black/70 select-all cursor-pointer" 
                                        title="Click to select and copy for Koha MARC 856 tag"
                                        onClick={(e) => {
                                          const range = document.createRange();
                                          range.selectNodeContents(e.currentTarget);
                                          const sel = window.getSelection();
                                          if (sel) {
                                            sel.removeAllRanges();
                                            sel.addRange(range);
                                          }
                                        }}
                                      >
                                        <strong className="text-amber-700">Koha MARC 856$u:</strong> {`${window.location.origin}/?biblio_id=${ebook.koha_biblio_id}`}
                                      </div>
                                    </div>
                                    <div className="flex flex-col md:items-end gap-2 shrink-0">
                                      <div className="text-xs font-mono space-y-0.5 text-right">
                                        <p>LEND: <span className="font-bold">{ebook.access_policy.issue_duration_days} days</span></p>
                                        <p>DEPTS: <span className="font-bold">{ebook.access_policy.allowed_departments.join(", ")}</span></p>
                                        <p>DOWNLOADS: <span className={`font-bold ${ebook.download_allowed ? "text-green-700" : "text-red-700"}`}>{ebook.download_allowed ? "Allowed" : "Blocked"}</span></p>
                                      </div>
                                      <button onClick={() => handleDeregisterEbook(ebook.ebook_id)} className="border border-red-200 text-red-600 hover:bg-red-50 p-1.5" title="Deregister">
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeTab === "admin-ebooks" && (
                    <Suspense fallback={<div role="status" className="cui-state-card">Loading eBook administration...</div>}><AdminEbookDashboard onSessionExpired={handleAdminSessionExpired} /></Suspense>
                  )}
                  {activeTab === "ebook-requests" && <Suspense fallback={<div role="status" className="cui-state-card">Loading eBook requests...</div>}><AdminEbookRequests onSessionExpired={handleAdminSessionExpired} /></Suspense>}

                  {/* CIRCULATION TAB */}
                  {activeTab === "circulation" && (
                    <div id="circulation-tab" className="space-y-10">
                      <div className="border-b-2 border-black pb-4">
                        <h2 className="text-4xl font-serif font-black tracking-tight">Circulation Desk</h2>
                        <p className="text-xs font-mono text-black/50 mt-1 uppercase">Monitor all digital lending licenses issued to patrons</p>
                      </div>
                      <div className="bg-white border-2 border-black/15 overflow-hidden">
                        {issues.length === 0 ? (
                          <div className="p-12 text-center text-black/40">
                            <RefreshCw className="w-12 h-12 mx-auto mb-4 text-black/20" />
                            <p className="font-serif font-bold text-xl">No Circulation Records Yet</p>
                            <p className="text-xs font-mono mt-1">Records appear when students borrow eBooks from the Student Portal.</p>
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left font-mono text-xs border-collapse">
                              <thead>
                                <tr className="bg-black text-white uppercase font-bold text-[10px] tracking-wider">
                                  <th className="p-4 border-r border-white/10">Issue ID</th>
                                  <th className="p-4 border-r border-white/10">Patron</th>
                                  <th className="p-4 border-r border-white/10">Title</th>
                                  <th className="p-4 border-r border-white/10">Issued</th>
                                  <th className="p-4 border-r border-white/10">Expires</th>
                                  <th className="p-4 border-r border-white/10 text-center">Status</th>
                                  <th className="p-4 text-center">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-black/10">
                                {issues.map((iss) => (
                                  <tr key={iss.issue_id} className="hover:bg-[#F9F7F2]/50">
                                    <td className="p-4 font-bold border-r border-black/5">{iss.issue_id}</td>
                                    <td className="p-4 border-r border-black/5">
                                      <div className="font-bold">{iss.patron_name}</div>
                                      <div className="text-[10px] text-black/50">ID: {iss.koha_patron_id}</div>
                                    </td>
                                    <td className="p-4 border-r border-black/5 font-serif font-bold text-sm">{iss.ebook_title}</td>
                                    <td className="p-4 border-r border-black/5 text-black/60">{new Date(iss.issued_at).toLocaleString()}</td>
                                    <td className="p-4 border-r border-black/5 text-black/60">
                                      {new Date(iss.expires_at).toLocaleString()}
                                      {new Date(iss.expires_at).getTime() < Date.now() && iss.status === "ACTIVE" && (
                                        <span className="block text-[9px] text-red-600 font-bold uppercase">Expired</span>
                                      )}
                                    </td>
                                    <td className="p-4 border-r border-black/5 text-center">
                                      <span className={`inline-block px-2 py-0.5 text-[9px] font-bold uppercase ${
                                        iss.status === "ACTIVE" ? "bg-green-100 text-green-800 border border-green-300" :
                                        iss.status === "RETURNED" ? "bg-blue-100 text-blue-800 border border-blue-300" :
                                        "bg-red-100 text-red-800 border border-red-300"
                                      }`}>{iss.status}</span>
                                    </td>
                                    <td className="p-4 text-center">
                                      {iss.status === "ACTIVE" ? (
                                        <button onClick={() => returnEbookLoan(iss.issue_id)} className="border border-red-200 text-red-700 hover:bg-red-50 py-1 px-3 text-[9px] font-mono uppercase font-bold">Revoke</button>
                                      ) : (
                                        <span className="text-black/30 text-[10px] uppercase">Closed</span>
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
                    <div id="reports-tab" className="space-y-10">
                      <div className="border-b-2 border-black pb-4">
                        <h2 className="text-4xl font-serif font-black tracking-tight">Auditing & Security Logs</h2>
                        <p className="text-xs font-mono text-black/50 mt-1 uppercase">Track reading progress and download audit logs</p>
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                        <div className="space-y-4">
                          <h3 className="font-serif font-black text-2xl tracking-tight flex items-center gap-2">
                            <BookOpen className="w-6 h-6 text-amber-700" />
                            Reading Sessions
                          </h3>
                          <div className="bg-white border-2 border-black/15 overflow-hidden">
                            {readingHistory.length === 0 ? (
                              <div className="p-8 text-center text-black/40 font-mono text-xs uppercase">No reading sessions yet</div>
                            ) : (
                              <div className="divide-y divide-black/10 text-xs font-mono max-h-[450px] overflow-y-auto">
                                {[...readingHistory].reverse().map((hist) => (
                                  <div key={hist.history_id} className="p-4 hover:bg-black/5">
                                    <div className="flex justify-between font-bold">
                                      <span>{hist.patron_name} ({hist.patron_id})</span>
                                      <span className="text-[10px] text-black/40">{hist.history_id}</span>
                                    </div>
                                    <p className="font-serif font-black text-sm my-1">{hist.ebook_title}</p>
                                    <div className="flex justify-between text-black/60 text-[10px] uppercase">
                                      <span>Page: <strong className="text-black">{hist.last_page}</strong></span>
                                      <span>Time: <strong className="text-black">{hist.time_spent_seconds}s</strong></span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="space-y-4">
                          <h3 className="font-serif font-black text-2xl tracking-tight flex items-center gap-2">
                            <Download className="w-6 h-6 text-black/80" />
                            Download Audit Log
                          </h3>
                          <div className="bg-white border-2 border-black/15 overflow-hidden">
                            {downloadLogs.length === 0 ? (
                              <div className="p-8 text-center text-black/40 font-mono text-xs uppercase">No download events yet</div>
                            ) : (
                              <div className="divide-y divide-black/10 text-xs font-mono max-h-[450px] overflow-y-auto">
                                {[...downloadLogs].reverse().map((log) => (
                                  <div key={log.log_id} className="p-4 hover:bg-black/5">
                                    <div className="flex justify-between items-center mb-1">
                                      <span className="font-bold">{log.patron_name}</span>
                                      <span className={`px-2 py-0.5 text-[9px] font-bold uppercase ${
                                        log.allowed ? "bg-green-100 text-green-800 border border-green-300" : "bg-red-100 text-red-800 border border-red-300"
                                      }`}>{log.allowed ? "ALLOWED" : "BLOCKED"}</span>
                                    </div>
                                    <p className="font-serif font-bold text-sm mb-1">{log.ebook_title}</p>
                                    <div className="flex justify-between text-black/55 text-[10px]">
                                      <span>IP: {log.ip_address}</span>
                                      <span>{new Date(log.downloaded_at).toLocaleString()}</span>
                                    </div>
                                  </div>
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
                    <div id="config-tab" className="space-y-10 max-w-2xl">
                      <div className="border-b-2 border-black pb-4">
                        <h2 className="text-4xl font-serif font-black tracking-tight">Koha Integration Setup</h2>
                        <p className="text-xs font-mono text-black/50 mt-1 uppercase">Environment-managed connection status</p>
                      </div>
                      <div className="bg-white border-2 border-black p-6 space-y-6">
                        <div className="flex items-center gap-3 bg-[#121212] text-white p-4">
                          <Database className="w-5 h-5 text-amber-500 shrink-0" />
                          <p className="text-xs font-mono leading-relaxed">
                            Runtime configuration is loaded from the server environment. Secrets are never displayed or edited in the browser.
                          </p>
                        </div>
                        <form onSubmit={updateConfig} className="space-y-6">
                          <div className="flex items-center justify-between p-4 bg-[#F9F7F2] border border-black/10">
                            <div>
                              <div className="text-sm font-mono font-bold uppercase">Simulated Koha Sandbox</div>
                              <p className="text-xs text-black/60 font-mono mt-0.5">Use mock patrons and bibliographic records for testing</p>
                            </div>
                            <span className="font-mono text-xs font-bold">{configSimulated ? "Enabled" : "Disabled"}</span>
                          </div>
                          <div className="space-y-1.5">
                            <label className="block text-xs font-mono font-bold uppercase tracking-wider">Koha connection</label>
                            <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">Connection details are protected by the server.</div>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <label className="block text-xs font-mono font-bold uppercase tracking-wider">Staff Username (Client ID)</label>
                              <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">Managed by server</div>
                            </div>
                            <div className="space-y-1.5">
                              <label className="block text-xs font-mono font-bold uppercase tracking-wider">Staff Password (Client Secret)</label>
                              <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">Managed by server</div>
                            </div>
                          </div>
                          <div className="pt-4 border-t border-black/10 flex justify-between items-center">
                            <span className="text-xs font-mono text-black/50">Requires Koha v20.05+</span>
                            <span className="bg-black text-white py-3 px-6 font-mono text-xs uppercase font-bold tracking-widest">Read-only status</span>
                          </div>
                        </form>
                        {configSuccessMsg && (
                          <div className="bg-green-100 text-green-950 border border-green-300 p-4 text-xs font-mono font-bold">✓ Configuration saved successfully!</div>
                        )}
                      </div>
                    </div>
                  )}

                </div>
              </main>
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
              openingLoanId={openingLoanId}
              onRetry={()=>void fetchMyLoans()}
              onRead={loan=>void openMyEbook(loan)}
              onReturn={loan=>void returnMyEbook(loan)}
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
                      <button type="button" onClick={()=>void fetchEbooks()} className="mt-3 text-sm font-bold underline">Retry catalogue</button>
                    </div>
                  )}
                  {currentPatron&&catalogSearchState==="initial"&&catalogMode==="koha"&&<div className="p-6 text-sm text-black/60">Search the Junaid Zaidi Library eBook collection by title, author or ISBN.</div>}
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
                  {catalogMode==="local"&&visibleCatalogBooks.length === 0 && catalogSearchState==="initial" && contentServiceStatus !== "checking" && contentServiceStatus !== "unavailable" && (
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
                            {patronActiveLoan?.status === "ACTIVE" ? (
                              <div className="bg-green-50 border-2 border-green-300 p-5 space-y-4">
                                <h4 className="font-serif font-black text-lg text-green-950 flex items-center gap-2">
                                  <CheckCircle className="w-5 h-5 text-green-600" />
                                  Active eBook loan
                                </h4>
                                <p className="text-xs font-mono text-green-900">
                                  Expires: <strong>{new Date(patronActiveLoan.expires_at).toLocaleString()}</strong>
                                </p>
                                <div className="flex gap-3">
                                  <button
                                    onClick={startReadingEbook}
                                    disabled={readerLoading}
                                    className="bg-green-700 hover:bg-green-800 text-white font-serif font-black text-base px-6 py-3 flex items-center gap-2"
                                  >
                                    <BookOpen className="w-5 h-5" />
                                    {readerLoading ? "Opening reader..." : "Continue Reading"}
                                  </button>
                                  <button
                                    onClick={() => returnEbookLoan(patronActiveLoan.issue_id, false)}
                                    disabled={returnSubmitting}
                                    className="border border-green-300 text-green-800 hover:bg-green-100 disabled:opacity-50 font-mono text-xs uppercase px-4"
                                  >
                                    {returnSubmitting?"Returning…":"Return eBook"}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-4">
                                {patronEbookRequest?.status === "pending" && <div role="status" className="border-2 border-amber-300 bg-amber-50 p-5"><h4 className="font-serif text-lg font-black text-amber-950">Pending Librarian Approval</h4><p className="mt-2 text-xs font-mono text-amber-900">Requested {new Date(patronEbookRequest.requested_at).toLocaleString()}. Reader access will become available only after approval.</p><button type="button" onClick={()=>checkActiveLoan(selectedOpacBook.ebook_id)} className="cui-secondary-button mt-3">Check Status</button></div>}
                                {patronEbookRequest?.status === "rejected" && <div role="status" className="border border-red-300 bg-red-50 p-4 text-sm text-red-950"><strong>Request Rejected</strong>{patronEbookRequest.rejection_reason&&<p className="mt-1">{patronEbookRequest.rejection_reason}</p>}</div>}
                                {patronActiveLoan?.status === "RETURNED" && <p role="status" className="text-xs font-mono font-bold text-amber-900 bg-amber-50 border border-amber-200 p-3">This issue was returned. Reader access has ended.</p>}
                                {patronActiveLoan?.status === "EXPIRED" && <p role="status" className="text-xs font-mono font-bold text-red-900 bg-red-50 border border-red-200 p-3">This issue has expired. Reader access has ended.</p>}
                                <p className="text-xs font-mono text-black/60 leading-relaxed">
                                  {patronEbookRequest?.status === "pending" ? "Your request is awaiting a librarian decision." : "No active loan was found. Request librarian approval to access this eBook."}
                                </p>
                                <button
                                  id="btn-issue-ebook"
                                  onClick={issueEbookLoan}
                                  disabled={issueSubmitting||patronEbookRequest?.status==="pending"}
                                  className="py-3 px-8 bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 font-serif font-black text-xl tracking-tight flex items-center gap-2"
                                >
                                  <TrendingUp className="w-5 h-5" />
                                  {issueSubmitting?"Submitting Request...":patronEbookRequest?.status==="pending"?"Pending Librarian Approval":patronEbookRequest?.status==="rejected"?"Request Again":"Request eBook"}
                                </button>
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

