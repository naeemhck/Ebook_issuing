import { useEffect, useMemo, useState } from "react";
import { Ban, BookOpen, ChevronLeft, ChevronRight, Clock, Eye, Filter, RefreshCw, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import { adminLoanMessage, ApiError, isAbortError, portalApi } from "../api/portalApi";
import type { AdminLoanDetailResponse, AdminLoanListResponse, AdminLoanStatus, AdminLoanSummary } from "../types";

type Props = { onSessionExpired: () => void };

const emptyResult: AdminLoanListResponse = { loans: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 }, counts: { active: 0, expired: 0, returned: 0, revoked: 0 } };

function dateTime(value: string | null) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Not recorded";
}

function toStart(value: string) { return value ? `${value}T00:00:00.000Z` : ""; }
function toEnd(value: string) { return value ? `${value}T23:59:59.999Z` : ""; }

function statusClass(status: AdminLoanStatus) {
  if (status === "active") return "bg-green-100 text-green-900 border-green-300";
  if (status === "expired") return "bg-red-100 text-red-900 border-red-300";
  if (status === "returned") return "bg-blue-100 text-blue-900 border-blue-300";
  return "bg-amber-100 text-amber-950 border-amber-300";
}

export function AdminEbookDashboard({ onSessionExpired }: Props) {
  const [result, setResult] = useState<AdminLoanListResponse>(emptyResult);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<AdminLoanStatus | "">("");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [issuedFrom, setIssuedFrom] = useState("");
  const [issuedTo, setIssuedTo] = useState("");
  const [expiresFrom, setExpiresFrom] = useState("");
  const [expiresTo, setExpiresTo] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminLoanDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [actionId, setActionId] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => { const timer = window.setTimeout(() => { setSearch(searchDraft.trim()); setPage(1); }, 400); return () => window.clearTimeout(timer); }, [searchDraft]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    portalApi.adminLoans({ page, limit: 20, status, search, issuedFrom: toStart(issuedFrom), issuedTo: toEnd(issuedTo), expiresFrom: toStart(expiresFrom), expiresTo: toEnd(expiresTo) }, controller.signal)
      .then(setResult)
      .catch(error => { if (isAbortError(error)) return; if (error instanceof ApiError && error.status === 401) onSessionExpired(); setError(adminLoanMessage(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, status, search, issuedFrom, issuedTo, expiresFrom, expiresTo, refreshToken, onSessionExpired]);

  useEffect(() => {
    if (!selectedId) { setDetail(null); setDetailError(""); return; }
    const controller = new AbortController(); setDetailLoading(true); setDetailError("");
    portalApi.adminLoanDetail(selectedId, controller.signal).then(setDetail).catch(error => { if (isAbortError(error)) return; if (error instanceof ApiError && error.status === 401) onSessionExpired(); setDetailError(adminLoanMessage(error)); }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selectedId, onSessionExpired]);

  const filtersActive = useMemo(() => !!(status || searchDraft || issuedFrom || issuedTo || expiresFrom || expiresTo), [status, searchDraft, issuedFrom, issuedTo, expiresFrom, expiresTo]);
  const refresh = () => setRefreshToken(value => value + 1);
  const clearFilters = () => { setStatus(""); setSearchDraft(""); setSearch(""); setIssuedFrom(""); setIssuedTo(""); setExpiresFrom(""); setExpiresTo(""); setPage(1); };

  const performAction = async (loan: AdminLoanSummary, action: "revoke" | "restore") => {
    const message = action === "revoke" ? "Revoke this patron's eBook access immediately? Existing reader sessions will stop working." : "Restore this loan? The patron will need to open a new secure reader session.";
    if (actionId || !window.confirm(message)) return;
    setActionId(loan.loan_id);
    try {
      if (action === "revoke") await portalApi.revokeAdminLoan(loan.loan_id); else await portalApi.restoreAdminLoan(loan.loan_id);
      const next = await portalApi.adminLoans({ page, limit: 20, status, search, issuedFrom: toStart(issuedFrom), issuedTo: toEnd(issuedTo), expiresFrom: toStart(expiresFrom), expiresTo: toEnd(expiresTo) });
      setResult(next);
      if (selectedId === loan.loan_id) setDetail(await portalApi.adminLoanDetail(loan.loan_id));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onSessionExpired();
      const message = adminLoanMessage(error); if (selectedId === loan.loan_id) setDetailError(message); else setError(message);
    } finally { setActionId(null); }
  };

  const actionButtons = (loan: AdminLoanSummary) => <div className="flex flex-wrap justify-end gap-2">
    <button type="button" onClick={() => setSelectedId(loan.loan_id)} className="inline-flex items-center gap-1 border border-black/20 px-2 py-1 text-[10px] font-bold uppercase hover:bg-black hover:text-white"><Eye className="h-3 w-3" />View</button>
    {loan.can_revoke && <button type="button" disabled={actionId === loan.loan_id} onClick={() => void performAction(loan, "revoke")} className="inline-flex items-center gap-1 border border-red-300 px-2 py-1 text-[10px] font-bold uppercase text-red-800 hover:bg-red-50 disabled:opacity-50"><Ban className="h-3 w-3" />Revoke</button>}
    {loan.can_restore && <button type="button" disabled={actionId === loan.loan_id} onClick={() => void performAction(loan, "restore")} className="inline-flex items-center gap-1 border border-green-300 px-2 py-1 text-[10px] font-bold uppercase text-green-800 hover:bg-green-50 disabled:opacity-50"><RotateCcw className="h-3 w-3" />Restore</button>}
  </div>;

  return <div id="ebook-admin-dashboard" className="space-y-8">
    <header className="border-b-4 border-black pb-6"><p className="text-xs font-mono font-bold uppercase tracking-[0.2em] text-amber-700">Digital lending operations</p><h2 className="mt-2 font-serif text-4xl font-black tracking-tight">eBook Administration</h2><p className="mt-2 max-w-3xl text-sm text-black/60">Monitor portal digital loans, inspect access history, and control reader access without exposing protected file or authentication data.</p></header>

    <section aria-label="Loan totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {(["active", "expired", "returned", "revoked"] as AdminLoanStatus[]).map(item => <button type="button" key={item} onClick={() => { setStatus(item); setPage(1); }} className={`border-2 p-4 text-left transition hover:border-black ${status === item ? "border-black bg-amber-50" : "border-black/10 bg-white"}`}><strong className="block font-serif text-3xl">{result.counts[item]}</strong><span className="text-[10px] font-bold uppercase tracking-wider text-black/55">{item} loans</span></button>)}
    </section>

    <section className="border border-black/15 bg-white p-4" aria-label="Loan filters">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
        <label className="xl:col-span-2"><span className="block text-[10px] font-bold uppercase">Title, author, or patron</span><span className="relative mt-1 block"><Search className="absolute left-3 top-3 h-4 w-4 text-black/35" /><input value={searchDraft} onChange={event => setSearchDraft(event.target.value)} maxLength={120} className="w-full border border-black/20 py-2.5 pl-9 pr-3 text-sm" placeholder="Search loans" /></span></label>
        <label><span className="block text-[10px] font-bold uppercase">Status</span><select value={status} onChange={event => { setStatus(event.target.value as AdminLoanStatus | ""); setPage(1); }} className="mt-1 w-full border border-black/20 p-2.5 text-sm"><option value="">All statuses</option><option value="active">Active</option><option value="expired">Expired</option><option value="returned">Returned</option><option value="revoked">Revoked</option></select></label>
        <label><span className="block text-[10px] font-bold uppercase">Issued from</span><input type="date" value={issuedFrom} onChange={event => { setIssuedFrom(event.target.value); setPage(1); }} className="mt-1 w-full border border-black/20 p-2 text-sm" /></label>
        <label><span className="block text-[10px] font-bold uppercase">Issued to</span><input type="date" value={issuedTo} onChange={event => { setIssuedTo(event.target.value); setPage(1); }} className="mt-1 w-full border border-black/20 p-2 text-sm" /></label>
        <div className="flex items-end gap-2"><button type="button" onClick={clearFilters} disabled={!filtersActive} className="inline-flex h-10 items-center gap-1 border border-black/20 px-3 text-xs font-bold uppercase disabled:opacity-30"><X className="h-4 w-4" />Clear</button><button type="button" onClick={refresh} className="inline-flex h-10 items-center border border-black/20 px-3" aria-label="Refresh loans"><RefreshCw className="h-4 w-4" /></button></div>
      </div>
      <details className="mt-3"><summary className="cursor-pointer text-xs font-bold uppercase text-black/55"><Filter className="mr-1 inline h-3 w-3" />Expiry-date filters</summary><div className="mt-3 grid max-w-xl grid-cols-2 gap-3"><label><span className="block text-[10px] font-bold uppercase">Expires from</span><input type="date" value={expiresFrom} onChange={event => { setExpiresFrom(event.target.value); setPage(1); }} className="mt-1 w-full border border-black/20 p-2 text-sm" /></label><label><span className="block text-[10px] font-bold uppercase">Expires to</span><input type="date" value={expiresTo} onChange={event => { setExpiresTo(event.target.value); setPage(1); }} className="mt-1 w-full border border-black/20 p-2 text-sm" /></label></div></details>
    </section>

    {error ? <div role="alert" className="border-2 border-red-300 bg-red-50 p-5 text-red-950"><strong>Loan data unavailable</strong><p className="mt-1 text-sm">{error}</p></div> : loading ? <div role="status" className="border border-black/10 bg-white p-10 text-center"><RefreshCw className="mx-auto h-8 w-8 animate-spin" /><p className="mt-3">Loading digital loans...</p></div> : !result.loans.length ? <div className="border border-black/10 bg-white p-10 text-center"><BookOpen className="mx-auto h-12 w-12 text-black/20" /><h3 className="mt-3 font-serif text-2xl font-black">No matching loans</h3><p className="mt-1 text-sm text-black/50">Adjust the filters or wait for patrons to issue eBooks.</p></div> : <section className="overflow-hidden border border-black/15 bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-black text-[10px] uppercase tracking-wider text-white"><tr><th className="p-3">Title</th><th className="p-3">Patron</th><th className="p-3">Issue date</th><th className="p-3">Expiry date</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-black/10">{result.loans.map(loan => <tr key={loan.loan_id} className="align-top hover:bg-amber-50/40"><td className="p-3"><strong className="font-serif text-base">{loan.title}</strong><span className="block text-xs text-black/50">{loan.author}</span></td><td className="p-3"><strong>{loan.patron_name}</strong><span className="block font-mono text-[10px] text-black/45">Patron {loan.patron_identifier}</span></td><td className="p-3 text-xs">{dateTime(loan.issued_at)}</td><td className="p-3 text-xs">{dateTime(loan.expires_at)}</td><td className="p-3"><span className={`inline-block border px-2 py-1 text-[10px] font-bold uppercase ${statusClass(loan.status)}`}>{loan.status}</span>{loan.last_access_at && <span className="mt-1 block text-[10px] text-black/45">Last access {dateTime(loan.last_access_at)}</span>}</td><td className="p-3">{actionButtons(loan)}</td></tr>)}</tbody></table></div></section>}

    <nav className="flex items-center justify-between" aria-label="Loan result pages"><span className="text-xs text-black/55">{result.pagination.total} loans - page {result.pagination.page} of {result.pagination.pages}</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => Math.max(1, value - 1))} className="inline-flex items-center border border-black/20 px-3 py-2 text-xs font-bold uppercase disabled:opacity-30"><ChevronLeft className="h-4 w-4" />Previous</button><button type="button" disabled={page >= result.pagination.pages || loading} onClick={() => setPage(value => value + 1)} className="inline-flex items-center border border-black/20 px-3 py-2 text-xs font-bold uppercase disabled:opacity-30">Next<ChevronRight className="h-4 w-4" /></button></div></nav>

    {selectedId && <div className="fixed inset-0 z-50 flex justify-end bg-black/55" role="dialog" aria-modal="true" aria-labelledby="loan-detail-title"><div className="h-full w-full max-w-2xl overflow-y-auto bg-[#F9F7F2] p-6 shadow-2xl sm:p-8"><button type="button" onClick={() => setSelectedId(null)} className="mb-6 inline-flex items-center gap-1 text-xs font-bold uppercase"><X className="h-4 w-4" />Close details</button>{detailError ? <div role="alert" className="border-2 border-red-300 bg-red-50 p-5">{detailError}</div> : detailLoading || !detail ? <div role="status" className="p-10 text-center"><RefreshCw className="mx-auto h-8 w-8 animate-spin" /><p className="mt-3">Loading loan details...</p></div> : <div className="space-y-7"><header><span className={`inline-block border px-2 py-1 text-[10px] font-bold uppercase ${statusClass(detail.loan.status)}`}>{detail.loan.status}</span><h3 id="loan-detail-title" className="mt-3 font-serif text-3xl font-black">{detail.loan.title}</h3><p className="text-black/55">{detail.loan.author}</p></header><section className="grid gap-3 border-y border-black/15 py-5 sm:grid-cols-2"><p><span className="block text-[10px] font-bold uppercase text-black/45">Patron</span>{detail.loan.patron_name} - {detail.loan.patron_identifier}</p><p><span className="block text-[10px] font-bold uppercase text-black/45">Mapping</span>{detail.loan.mapping_valid ? "Valid protected content" : "Invalid or unavailable"}</p><p><span className="block text-[10px] font-bold uppercase text-black/45">Issued</span>{dateTime(detail.loan.issued_at)}</p><p><span className="block text-[10px] font-bold uppercase text-black/45">Expires</span>{dateTime(detail.loan.expires_at)}</p></section><section><h4 className="flex items-center gap-2 font-serif text-xl font-black"><ShieldCheck className="h-5 w-5" />Reader access</h4><div className="mt-3 grid grid-cols-3 gap-2 text-center"><div className="bg-white p-3"><strong className="block text-2xl">{detail.reader_sessions.active}</strong><span className="text-[9px] font-bold uppercase">Active</span></div><div className="bg-white p-3"><strong className="block text-2xl">{detail.reader_sessions.revoked}</strong><span className="text-[9px] font-bold uppercase">Revoked</span></div><div className="bg-white p-3"><strong className="block text-2xl">{detail.reader_sessions.expired}</strong><span className="text-[9px] font-bold uppercase">Expired</span></div></div></section><section><h4 className="flex items-center gap-2 font-serif text-xl font-black"><Clock className="h-5 w-5" />Loan timeline</h4><div className="mt-3 max-h-56 divide-y divide-black/10 overflow-y-auto border border-black/10 bg-white">{detail.access_history.length ? detail.access_history.map(event => <div key={event.event_id} className="p-3 text-xs"><div className="flex justify-between gap-4"><strong className="uppercase">{event.event_type.replaceAll("_", " ")}</strong><span className="text-black/45">{dateTime(event.occurred_at)}</span></div><span className="text-black/55">{event.result}{event.reason ? ` - ${event.reason}` : ""}</span></div>) : <p className="p-4 text-sm text-black/50">No access events recorded.</p>}</div></section><section><h4 className="font-serif text-xl font-black">Librarian audit events</h4><div className="mt-3 max-h-48 divide-y divide-black/10 overflow-y-auto border border-black/10 bg-white">{detail.audit_events.length ? detail.audit_events.map(event => <div key={event.audit_id} className="p-3 text-xs"><strong className="uppercase">{event.action.replaceAll("_", " ")}</strong><span className="ml-2 text-black/50">by {event.librarian}</span><span className="block text-black/45">{dateTime(event.occurred_at)} - {event.result}</span></div>) : <p className="p-4 text-sm text-black/50">No prior librarian actions recorded.</p>}</div></section><div>{actionButtons(detail.loan)}</div></div>}</div></div>}
  </div>;
}
