import React, { useState, useEffect, useRef } from "react";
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
  User, 
  HelpCircle, 
  ArrowRight,
  Upload,
  RefreshCw,
  LogOut,
  ChevronLeft,
  ChevronRight
} from "lucide-react";
import { Ebook, EbookIssue, ReadingHistory, DownloadLog, KohaPatron, KohaConfig } from "./types";

async function safeResponseJson(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  return contentType.includes("application/json") ? response.json() : null;
}

export default function App() {
  // Portal Mode: "landing" | "admin" | "student"
  const [portalMode, setPortalMode] = useState<"landing" | "admin" | "student">("landing");
  const [authChecked, setAuthChecked] = useState(false);

  // Admin Auth
  const [adminAuthenticated, setAdminAuthenticated] = useState(false);
  const [adminLoginUser, setAdminLoginUser] = useState("");
  const [adminLoginPass, setAdminLoginPass] = useState("");
  const [adminLoginError, setAdminLoginError] = useState("");
  const [isAdminLoggingIn, setIsAdminLoggingIn] = useState(false);

  // Navigation State
  // "dashboard" | "catalog" | "circulation" | "reports" | "config" | "reader"
  const [activeTab, setActiveTab] = useState<string>("dashboard");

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
    kohaApiUrl: "",
    hasClientId: false,
    hasClientSecret: false,
    useSimulatedKoha: true
  });

  // State for Catalog / New eBook Registration
  const [registerBiblioId, setRegisterBiblioId] = useState("");
  const [isLoadingKohaBiblio, setIsLoadingKohaBiblio] = useState(false);
  const [tempBiblioData, setTempBiblioData] = useState<any | null>(null);
  const [newEbookPolicyDays, setNewEbookPolicyDays] = useState(7);
  const [newEbookAllowedDepts, setNewEbookAllowedDepts] = useState<string[]>(["All"]);
  const [newEbookDownloadAllowed, setNewEbookDownloadAllowed] = useState(false);
  const [uploadedBase64, setUploadedBase64] = useState<string>("");
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [registerStatusMsg, setRegisterStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Koha Configuration form state
  const [configApiUrl, setConfigApiUrl] = useState("");
  const [configSimulated, setConfigSimulated] = useState(true);
  const [configSuccessMsg, setConfigSuccessMsg] = useState(false);

  // OPAC Simulator State
  const [opacSearchQuery, setOpacSearchQuery] = useState("");
  const [selectedOpacBook, setSelectedOpacBook] = useState<Ebook | null>(null);
  const [patronActiveLoan, setPatronActiveLoan] = useState<EbookIssue | null>(null);
  const [loanStatusMsg, setLoanStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Reader State
  const [activeReaderEbook, setActiveReaderEbook] = useState<Ebook | null>(null);
  const [activeReaderIssue, setActiveReaderIssue] = useState<EbookIssue | null>(null);
  const [readerToken, setReaderToken] = useState<string>("");
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState("");
  const [readerCurrentPage, setReaderCurrentPage] = useState(1);
  const [readerTimeSpent, setReaderTimeSpent] = useState(0);

  // Auto save/log intervals in reader
  const timeSpentRef = useRef(0);
  const readerHistoryLogged = useRef(false);

  // Notifications or toast messages
  const [notification, setNotification] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // Restore the server-side session before loading protected data.
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        const data = await res.json();
        if (data.authenticated && data.user?.role === "PATRON") { setCurrentPatron(data.user); setPortalMode("student"); }
        if (data.authenticated && data.user?.role === "LIBRARIAN") { setAdminAuthenticated(true); setPortalMode("admin"); }
      } finally { setAuthChecked(true); }
    })();
  }, []);

  useEffect(() => {
    if (!authChecked || (!currentPatron && !adminAuthenticated)) return;
    fetchEbooks();
    if (adminAuthenticated) { fetchIssues(); fetchReports(); fetchConfig(); }
  }, [authChecked, currentPatron, adminAuthenticated]);

  // Update time spent when reader is open
  useEffect(() => {
    let interval: any;
    if (activeTab === "reader" && activeReaderEbook && activeReaderIssue) {
      interval = setInterval(() => {
        timeSpentRef.current += 1;
        setReaderTimeSpent((prev) => prev + 1);
        
        // Every 30 seconds, automatically push progress to server
        if (timeSpentRef.current % 30 === 0) {
          logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, 30);
        }
      }, 1000);
    } else {
      // If we exit the reader, log the remaining time before clearing
      if (activeReaderIssue && timeSpentRef.current > 0) {
        logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, timeSpentRef.current);
      }
      timeSpentRef.current = 0;
      setReaderTimeSpent(0);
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
    try {
      const res = await fetch("/api/ebooks", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setEbooks(data);
      }
    } catch (err) {
      console.error("Error fetching eBooks:", err);
    }
  };

  // Handle MARC 856 entry point link (?biblio_id=X)
  useEffect(() => {
    if (ebooks.length > 0) {
      const params = new URLSearchParams(window.location.search);
      const biblioId = params.get("biblio_id");
      if (biblioId) {
        const matchingBook = ebooks.find(e => e.koha_biblio_id === biblioId);
        if (matchingBook) {
          setPortalMode("student");
          setSelectedOpacBook(matchingBook);
          // If patron is already logged in, check active loan
          if (currentPatron) {
            checkActiveLoan(matchingBook.koha_biblio_id);
          }
          triggerNotification(`Opened via Koha OPAC 856 Link for "${matchingBook.title}"`, "success");
        }
      }
    }
  }, [ebooks, currentPatron]);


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
      const res = await fetch("/api/admin/config/status", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setKohaConfig(data);
        setConfigApiUrl(data.kohaApiUrl);
        setConfigSimulated(data.useSimulatedKoha);
      }
    } catch (err) {
      console.error("Error fetching config:", err);
    }
  };

  const updateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerNotification("Configuration is managed through server environment variables.", "error");
  };

  // Log in patron through server proxy
  const handlePatronLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setIsLoggingIn(true);
    try {
      const res = await fetch("/api/auth/patron/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardnumber: loginCardnumber, password: loginPassword })
      });
      const data = await safeResponseJson(res);
      if (res.ok && data.authenticated) {
        const meResponse = await fetch("/api/auth/me", { credentials: "include" });
        const me = await safeResponseJson(meResponse);
        if (!meResponse.ok || !me?.authenticated || me.user?.role !== "PATRON") throw new Error("SESSION_NOT_PERSISTED");
        setCurrentPatron(me.user);
        setLoginPassword("");
        triggerNotification(`Welcome, ${data.user.firstname} ${data.user.surname}!`);
        // Check if there is an active loan for the currently selected book in OPAC
        if (selectedOpacBook) {
          checkActiveLoan(selectedOpacBook.koha_biblio_id);
        }
      } else {
        setLoginError(data?.error?.message || "Authentication failed. Please try again.");
      }
    } catch (err) {
      setLoginError(err instanceof Error && err.message === "SESSION_NOT_PERSISTED" ? "Koha authentication succeeded, but the portal session was not saved." : "The authentication service could not be reached.");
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
        fetchEbooks();
        fetchIssues();
        fetchReports();
        fetchConfig();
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
  const logout = async () => {
    const response = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    if (!response.ok) throw new Error((await safeResponseJson(response))?.error?.message || "Logout failed.");
  };
  const handleAdminLogout = async () => {
    try { await logout(); } catch (error) { triggerNotification(error instanceof Error ? error.message : "Logout failed.", "error"); }
    finally { setAdminAuthenticated(false); setAdminLoginUser(""); setAdminLoginPass(""); setPortalMode("landing"); }
  };

  // Sign out patron
  const handlePatronLogout = async () => {
    try { await logout(); } catch (error) { triggerNotification(error instanceof Error ? error.message : "Logout failed.", "error"); }
    finally { setCurrentPatron(null); setPatronActiveLoan(null); setLoginCardnumber(""); setLoginPassword(""); setLoginError(""); setSelectedOpacBook(null); setPortalMode("landing"); }
  };

  // Check if current patron has an active loan for this book
  const checkActiveLoan = async (biblioId: string) => {
    try {
      const res = await fetch(`/api/issues/check-active?ebook_id=${encodeURIComponent(biblioId)}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.hasActive) {
          setPatronActiveLoan(data.issue);
        } else {
          setPatronActiveLoan(null);
        }
      }
    } catch (err) {
      console.error("Error checking active loan:", err);
    }
  };

  // Issue eBook Digital Loan (student clicks "Issue eBook")
  const issueEbookLoan = async () => {
    if (!currentPatron || !selectedOpacBook) return;
    setLoanStatusMsg(null);
    try {
      const res = await fetch("/api/issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ebook_id: selectedOpacBook.ebook_id })
      });
      const data = await res.json();
      if (res.ok) {
        setPatronActiveLoan(data.issue);
        setLoanStatusMsg({ type: "success", text: data.message });
        triggerNotification("Digital eBook loan created successfully!");
        fetchIssues(); // Refresh dashboard list
      } else {
        setLoanStatusMsg({ type: "error", text: data.error?.message || "Lending policy restriction" });
      }
    } catch (err) {
      setLoanStatusMsg({ type: "error", text: "Server error creating digital loan." });
    }
  };

  // Return loan early (Librarian or student can return)
  const returnEbookLoan = async (issueId: string, refreshTabAfter: boolean = true) => {
    try {
      const res = await fetch(`/api/issues/${issueId}/return`, {
        method: "POST", credentials: "include"
      });
      if (res.ok) {
        triggerNotification("eBook returned and license freed successfully!");
        fetchIssues();
        fetchReports();
        if (currentPatron && selectedOpacBook) {
          checkActiveLoan(selectedOpacBook.koha_biblio_id);
        }
      } else {
        triggerNotification("Failed to return eBook", "error");
      }
    } catch (err) {
      console.error("Error returning book:", err);
    }
  };

  // Start reading secure stream
  const startReadingEbook = async () => {
    if (!currentPatron || !selectedOpacBook || !patronActiveLoan) return;
    setReaderError("");
    setReaderLoading(true);
    try {
      // 1. Request temporary single-use access token
      const res = await fetch("/api/secure/request-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ issue_id: patronActiveLoan.issue_id, ebook_id: selectedOpacBook.ebook_id })
      });
      const data = await res.json();
      if (res.ok && data.token) {
        setReaderToken(data.token);
        setActiveReaderEbook(selectedOpacBook);
        setActiveReaderIssue(patronActiveLoan);
        setReaderCurrentPage(1);
        setActiveTab("reader");
      } else {
        setReaderError(data.error?.message || "Failed to generate reading access token");
      }
    } catch (err) {
      setReaderError("Failed to initiate secure reading session.");
    } finally {
      setReaderLoading(false);
    }
  };

  // Log reading progress periodically
  const logReadingProgress = async (issueId: string, page: number, seconds: number) => {
    try {
      await fetch("/api/reading-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          issue_id: issueId,
          last_page: page,
          time_spent_seconds: seconds
        })
      });
      fetchReports(); // Refresh dashboard logs
    } catch (err) {
      console.error("Error logging progress:", err);
    }
  };

  // Handle book download (with logging)
  const handleSecureDownload = async () => {
    if (!activeReaderIssue || !activeReaderEbook || !readerToken) return;
    
    // Log download attempt
    try {
      const logRes = await fetch("/api/download-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          issue_id: activeReaderIssue.issue_id,
          allowed: activeReaderEbook.download_allowed
        })
      });
      fetchReports();

      if (activeReaderEbook.download_allowed) {
        // Direct download utilizing the secure stream token
        const downloadUrl = `/api/secure/stream-pdf?token=${readerToken}`;
        const a = document.createElement("a");
        a.href = downloadUrl;
        a.download = `${activeReaderEbook.title}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        triggerNotification("Starting secure eBook download.");
      } else {
        triggerNotification("Download BLOCKED under current licensing & copyright controls.", "error");
      }
    } catch (err) {
      console.error("Error downloading ebook:", err);
    }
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

  // Convert uploaded PDF file to base64
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== "application/pdf" && !file.name.endsWith(".pdf")) {
      triggerNotification("Only PDF documents are supported for single protected storage.", "error");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64String = (reader.result as string).split(",")[1];
      setUploadedBase64(base64String);
      setUploadedFileName(file.name);
      triggerNotification(`File "${file.name}" uploaded successfully to memory.`);
    };
    reader.readAsDataURL(file);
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
          file_base64: uploadedBase64 || null,
          file_name: uploadedFileName || null
        })
      });
      const data = await res.json();
      if (res.ok) {
        setRegisterStatusMsg({ type: "success", text: "eBook registered in issuing portal & referenced successfully!" });
        triggerNotification("eBook registered in issuing portal");
        // Clear state
        setRegisterBiblioId("");
        setTempBiblioData(null);
        setUploadedBase64("");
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
    setSelectedOpacBook(book);
    setLoanStatusMsg(null);
    if (currentPatron) {
      checkActiveLoan(book.koha_biblio_id);
    }
  };

  // =========================================================
  // RENDER
  // =========================================================

  if (!authChecked) return <div className="bg-[#F9F7F2] min-h-screen flex items-center justify-center font-mono text-sm">Restoring secure session...</div>;

  return (
    <div id="main-container" className="bg-[#F9F7F2] min-h-screen flex flex-col text-[#121212] font-sans overflow-x-hidden antialiased">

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
                  Koha REST API — Connected at {kohaConfig.kohaApiUrl || "Not Configured"}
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
                      <span className={`w-2.5 h-2.5 rounded-full ${kohaConfig.useSimulatedKoha ? 'bg-amber-500' : 'bg-green-500'} animate-pulse`}></span>
                      <span className="text-[10px] font-mono uppercase text-white/50">
                        {kohaConfig.useSimulatedKoha ? "Sim Mode" : "Live Koha"}
                      </span>
                    </div>
                  </div>

                  <nav className="space-y-1">
                    {([
                      { id: "dashboard", label: "Dashboard", Icon: TrendingUp },
                      { id: "catalog", label: "eBook Inventory", Icon: Book },
                      { id: "circulation", label: "Circulation Logs", Icon: RefreshCw },
                      { id: "reports", label: "Audits & Reports", Icon: FileText },
                      { id: "config", label: "Koha REST Setup", Icon: Settings },
                    ] as const).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        id={`nav-btn-${id}`}
                        onClick={() => setActiveTab(id)}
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
                                <span className="font-bold text-amber-600">{kohaConfig.useSimulatedKoha ? "Simulated" : "Live Proxy"}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-black/50 uppercase">Staff ID</span>
                                <span className="font-bold truncate max-w-[120px]">{kohaConfig.kohaClientId || "Not Set"}</span>
                              </div>
                            </div>
                            <button onClick={() => setActiveTab("config")} className="w-full py-2.5 bg-[#121212] text-white hover:bg-black font-mono text-xs uppercase font-bold tracking-wider">
                              Reconfigure API
                            </button>
                          </div>

                          <div className="bg-white border-2 border-black/10 p-5 space-y-2">
                            <div className="text-xs font-mono uppercase tracking-widest text-black/40 mb-2">Quick Actions</div>
                            <button onClick={() => setActiveTab("catalog")} className="w-full text-left text-sm font-serif font-bold hover:text-amber-700 flex items-center gap-2 py-1">
                              <Plus className="w-4 h-4" /> Register New eBook
                            </button>
                            <button onClick={() => setActiveTab("reports")} className="w-full text-left text-sm font-serif font-bold hover:text-amber-700 flex items-center gap-2 py-1">
                              <FileText className="w-4 h-4" /> View Audit Logs
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* EBOOK INVENTORY TAB */}
                  {activeTab === "catalog" && (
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
                            <label className="block text-xs font-mono font-bold uppercase tracking-wider">Koha REST API Base URL</label>
                            <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">{configApiUrl || "Not configured"}</div>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <label className="block text-xs font-mono font-bold uppercase tracking-wider">Staff Username (Client ID)</label>
                              <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">{kohaConfig?.hasClientId ? "Configured" : "Missing"}</div>
                            </div>
                            <div className="space-y-1.5">
                              <label className="block text-xs font-mono font-bold uppercase tracking-wider">Staff Password (Client Secret)</label>
                              <div className="w-full bg-white border border-black p-2.5 text-sm font-mono">{kohaConfig?.hasClientSecret ? "Configured" : "Missing"}</div>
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
          <header className="bg-white border-b-2 border-black flex items-center justify-between px-6 py-4">
            <div className="flex items-center gap-4">
              <button
                onClick={() => { setPortalMode("landing"); handlePatronLogout(); }}
                className="flex items-center gap-1.5 text-xs font-mono uppercase text-black/50 hover:text-black transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Back
              </button>
              <div className="h-5 w-px bg-black/20"></div>
              <div>
                <span className="text-sm font-serif font-black tracking-tight">KOHA</span>
                <span className="text-[10px] font-mono text-black/50 ml-2 uppercase tracking-widest">Student Portal</span>
              </div>
            </div>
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
              <div className="flex items-center gap-2 text-amber-700 font-mono text-xs uppercase font-bold bg-amber-50 border border-amber-200 px-3 py-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Not Logged In
              </div>
            )}
          </header>

          {/* Student Content */}
          {activeTab === "reader" && activeReaderEbook && activeReaderIssue ? (
            /* SECURE READER */
            <div id="secure-reader-frame" className="flex-1 bg-[#121212] text-white flex flex-col">
              <div className="flex justify-between items-center px-6 py-3 border-b border-white/10">
                <div>
                  <span className="text-[10px] bg-red-600 text-white font-mono font-bold uppercase tracking-widest px-2 py-0.5">SECURE READER</span>
                  <h3 className="font-serif font-black text-lg text-white mt-1">{activeReaderEbook.title}</h3>
                  <p className="text-[11px] font-mono text-white/50">By {activeReaderEbook.author} · Licensed to: <strong className="text-white">{activeReaderIssue.koha_patron_id}</strong></p>
                </div>
                <button
                  onClick={() => {
                    setActiveTab("catalog");
                    logReadingProgress(activeReaderIssue.issue_id, readerCurrentPage, timeSpentRef.current);
                    timeSpentRef.current = 0;
                  }}
                  className="bg-white/10 hover:bg-white/20 text-white border border-white/10 px-4 py-2 text-xs font-mono uppercase tracking-wider"
                >
                  Exit Reader
                </button>
              </div>
              <div className="flex-1 flex flex-col bg-zinc-800 relative overflow-hidden select-none">
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.03] select-none uppercase font-mono font-bold text-5xl rotate-45 text-white">
                  CONFIDENTIAL · {activeReaderIssue.koha_patron_id}
                </div>
                <div className="w-full flex justify-between items-center text-xs font-mono text-white/55 bg-zinc-900 px-4 py-2 border-b border-white/5">
                  <span>PROTECTED PDF STREAM</span>
                  <span>PAGE: {readerCurrentPage} / {activeReaderEbook.pages}</span>
                  <span>SESSION: {Math.floor(readerTimeSpent / 60)}m {readerTimeSpent % 60}s</span>
                </div>
                <div className="flex-1 flex flex-col justify-center items-center text-center p-8 space-y-4">
                  <div className="max-w-xl space-y-4">
                    <h4 className="text-amber-500 font-serif font-bold text-xl">CHAPTER {Math.floor(readerCurrentPage / 5) + 1}</h4>
                    <p className="text-sm text-white/80 leading-relaxed font-mono">
                      [Page {readerCurrentPage} — Content streamed securely from Single Storage Repository]
                    </p>
                    <div className="text-[10px] font-mono uppercase tracking-widest text-green-400 bg-black/40 px-3 py-1">
                      ✓ Print blocked · DevTools protection active · Single file source
                    </div>
                  </div>
                </div>
                <div className="w-full flex justify-between items-center text-xs font-mono bg-zinc-900 border-t border-white/5 p-3">
                  <div className="flex gap-1">
                    <button disabled={readerCurrentPage <= 1} onClick={() => setReaderCurrentPage(p => Math.max(1, p - 1))} className="bg-white/10 hover:bg-white/20 disabled:opacity-30 px-4 py-2 uppercase font-bold">Prev</button>
                    <button disabled={readerCurrentPage >= activeReaderEbook.pages} onClick={() => setReaderCurrentPage(p => Math.min(activeReaderEbook.pages, p + 1))} className="bg-white/10 hover:bg-white/20 disabled:opacity-30 px-4 py-2 uppercase font-bold">Next</button>
                  </div>
                  {activeReaderEbook.download_allowed ? (
                    <button onClick={handleSecureDownload} className="bg-green-600 hover:bg-green-700 text-white font-bold px-4 py-2 flex items-center gap-2 uppercase text-[10px]">
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                  ) : (
                    <div className="text-[10px] text-red-400 bg-red-950/40 border border-red-900/60 px-3 py-2 flex items-center gap-1.5 uppercase font-bold">
                      <Lock className="w-3.5 h-3.5" />
                      Download Blocked
                    </div>
                  )}
                </div>
              </div>
              <div className="bg-[#1a1a1a] px-6 py-3 text-xs font-mono text-white/40">
                <span className="text-amber-500 font-bold mr-2">SECURE SESSION ACTIVE</span> ·
                <span className="ml-2">Expires: {new Date(activeReaderIssue.expires_at).toLocaleDateString()}</span>
              </div>
            </div>
          ) : (
            /* STUDENT CATALOG VIEW */
            <div className="flex-1 flex flex-col lg:flex-row">
              {/* Left: Catalog */}
              <div id="student-catalog" className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-black/10 bg-white flex flex-col">
                <div className="p-6 border-b border-black/10">
                  <h2 className="text-2xl font-serif font-black tracking-tight">eBook Catalog</h2>
                  <p className="text-[10px] font-mono text-black/40 mt-1 uppercase">Browse and borrow digital titles</p>
                  <div className="relative mt-4">
                    <Search className="absolute left-3 top-3 w-4 h-4 text-black/40" />
                    <input
                      type="text"
                      value={opacSearchQuery}
                      onChange={(e) => setOpacSearchQuery(e.target.value)}
                      placeholder="Search title or author..."
                      className="w-full bg-[#F9F7F2] border border-black/20 pl-10 pr-4 py-2.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-black"
                    />
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-black/5">
                  {ebooks.filter(e =>
                    e.title.toLowerCase().includes(opacSearchQuery.toLowerCase()) ||
                    e.author.toLowerCase().includes(opacSearchQuery.toLowerCase())
                  ).map((book) => (
                    <button
                      key={book.ebook_id}
                      onClick={() => handleOpacSelectBook(book)}
                      className={`w-full text-left p-5 hover:bg-amber-50/60 transition-colors flex justify-between items-start ${
                        selectedOpacBook?.ebook_id === book.ebook_id ? "bg-amber-50 border-l-4 border-amber-500" : "border-l-4 border-transparent"
                      }`}
                    >
                      <div>
                        <h4 className="font-serif font-black text-base text-[#121212] leading-snug">{book.title}</h4>
                        <p className="text-xs text-black/50 font-mono mt-1">By {book.author}</p>
                        <span className="inline-block bg-black text-white text-[9px] font-mono font-bold px-1.5 py-0.5 uppercase mt-2">Biblio #{book.koha_biblio_id}</span>
                      </div>
                      <ArrowRight className="w-4 h-4 shrink-0 text-black/30 self-center ml-2" />
                    </button>
                  ))}
                  {ebooks.length === 0 && (
                    <div className="p-8 text-center text-black/40">
                      <Book className="w-10 h-10 mx-auto mb-3 text-black/20" />
                      <p className="text-xs font-mono uppercase">No eBooks available yet.</p>
                      <p className="text-[10px] font-mono mt-1 text-black/30">Ask your librarian to add titles.</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Detail / Access Panel */}
              <div id="student-detail" className="flex-1 p-6 lg:p-10 overflow-y-auto">
                {!selectedOpacBook ? (
                  currentPatron ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-black/40">
                      <BookOpen className="w-20 h-20 text-black/15 mb-6" />
                      <h3 className="font-serif font-black text-3xl tracking-tight text-[#121212]">Select a Book</h3>
                      <p className="text-sm font-mono max-w-sm mt-3 leading-relaxed">Choose a title from the catalog on the left to view details and borrow it.</p>
                    </div>
                  ) : (
                    <form onSubmit={handlePatronLogin} className="max-w-md mx-auto mt-10 bg-white border-2 border-black p-6 space-y-4">
                      <h3 className="font-serif font-black text-3xl">Student Login</h3>
                      <p className="text-xs font-mono text-black/50">Log in with Koha to load the protected eBook catalog.</p>
                      {loginError && <p className="text-xs font-mono font-bold text-red-700 bg-red-50 p-2">{loginError}</p>}
                      <input type="text" name="koha-cardnumber-primary" autoComplete="off" value={loginCardnumber} onChange={(e) => setLoginCardnumber(e.target.value)} placeholder="Koha card number" className="w-full border border-black p-2.5 font-mono text-sm" required />
                      <input type="password" name="koha-password-primary" autoComplete="new-password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} placeholder="Password" className="w-full border border-black p-2.5 font-mono text-sm" required />
                      <button type="submit" disabled={isLoggingIn} className="w-full py-3 bg-[#121212] text-white font-mono text-sm uppercase font-bold">{isLoggingIn ? "Verifying with Koha..." : "Log In"}</button>
                    </form>
                  )
                ) : (
                  <div className="max-w-2xl space-y-6">
                    <div>
                      <span className="font-mono text-xs bg-black text-white px-2 py-0.5 font-bold uppercase">Koha Biblio #{selectedOpacBook.koha_biblio_id}</span>
                      <h2 className="text-4xl font-serif font-black tracking-tight mt-3 leading-snug">{selectedOpacBook.title}</h2>
                      <p className="text-base font-mono text-black/60 mt-1">By {selectedOpacBook.author} · {selectedOpacBook.year} · {selectedOpacBook.pages} pages</p>
                      <p className="text-xs font-mono text-black/40 mt-1">ISBN: {selectedOpacBook.isbn}</p>
                    </div>

                    <div className="grid grid-cols-3 gap-3 text-xs font-mono">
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
                    
                    {/* MARC 856 Visual Representation box on Student Portal */}
                    <div className="bg-[#121212] text-white p-5 border-l-4 border-amber-500 font-mono text-xs space-y-2">
                      <div className="text-[10px] text-amber-500 font-bold uppercase tracking-wider">MARC 856 Electronic Access (Discovery Source)</div>
                      <div className="bg-zinc-900 p-3 rounded space-y-1.5 text-white/90 border border-white/5">
                        <div><strong className="text-amber-400">Tag 856 40:</strong></div>
                        <div className="pl-4"><strong>$u (URL):</strong> <span className="underline select-all text-green-300 font-bold">{`${window.location.origin}/?biblio_id=${selectedOpacBook.koha_biblio_id}`}</span></div>
                        <div className="pl-4"><strong>$y (Link Text):</strong> Issue / Read eBook</div>
                        <div className="pl-4"><strong>$z (Public Note):</strong> Access controlled by Metropolitan University Library policy.</div>
                      </div>
                      <p className="text-[10px] text-white/50 leading-relaxed">
                        This MARC tag is catalogued in Koha. When clicked in Koha's OPAC, it directs the student directly to this portal landing page.
                      </p>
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

                          <div className="grid grid-cols-2 gap-3 text-xs font-mono">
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
                            {patronActiveLoan ? (
                              <div className="bg-green-50 border-2 border-green-300 p-5 space-y-4">
                                <h4 className="font-serif font-black text-lg text-green-950 flex items-center gap-2">
                                  <CheckCircle className="w-5 h-5 text-green-600" />
                                  Active License Found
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
                                    {readerLoading ? "Streaming..." : "Open Secure Reader"}
                                  </button>
                                  <button
                                    onClick={() => returnEbookLoan(patronActiveLoan.issue_id, false)}
                                    className="border border-green-300 text-green-800 hover:bg-green-100 font-mono text-xs uppercase px-4"
                                  >
                                    Return Early
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-4">
                                <p className="text-xs font-mono text-black/60 leading-relaxed">
                                  No active loan found for this eBook. Click below to borrow it and generate a secure reading license.
                                </p>
                                <button
                                  id="btn-issue-ebook"
                                  onClick={issueEbookLoan}
                                  className="py-3 px-8 bg-amber-600 text-white hover:bg-amber-700 font-serif font-black text-xl tracking-tight flex items-center gap-2"
                                >
                                  <TrendingUp className="w-5 h-5" />
                                  Borrow this eBook
                                </button>
                              </div>
                            )}
                          </div>

                          {loanStatusMsg && (
                            <div className={`p-4 text-xs font-mono font-bold ${
                              loanStatusMsg.type === "success" ? "bg-green-100 text-green-950 border border-green-300" : "bg-red-100 text-red-950 border border-red-300"
                            }`}>{loanStatusMsg.text}</div>
                          )}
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

    </div>
  );
}

