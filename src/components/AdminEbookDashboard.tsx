import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Ban, BookOpen, ChevronLeft, ChevronRight, Clock, Eye, Filter, RefreshCw, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import { adminLoanMessage, ApiError, isAbortError, portalApi } from "../api/portalApi";
import type { AdminLoanDetailResponse, AdminLoanListResponse, AdminLoanStatus, AdminLoanSummary } from "../types";
import { AdminStatusBadge } from "./admin/AdminStatusBadge";
import { LibrarianPageHeader } from "./admin/LibrarianPageHeader";
import { useAccessibleDialog } from "./admin/useAccessibleDialog";

type Props = { onSessionExpired: () => void };
type PendingAction = { loan: AdminLoanSummary; action: "revoke" | "restore" };
const emptyResult: AdminLoanListResponse = { loans: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 }, counts: { active: 0, expired: 0, returned: 0, revoked: 0 } };

function dateTime(value: string | null) { return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Not recorded"; }
function toStart(value: string) { return value ? `${value}T00:00:00.000Z` : ""; }
function toEnd(value: string) { return value ? `${value}T23:59:59.999Z` : ""; }

export function AdminEbookDashboard({ onSessionExpired }: Props) {
  const [result, setResult] = useState<AdminLoanListResponse>(emptyResult);
  const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const [page, setPage] = useState(1); const [status, setStatus] = useState<AdminLoanStatus | "">("");
  const [searchDraft, setSearchDraft] = useState(""); const [search, setSearch] = useState("");
  const [issuedFrom, setIssuedFrom] = useState(""); const [issuedTo, setIssuedTo] = useState("");
  const [expiresFrom, setExpiresFrom] = useState(""); const [expiresTo, setExpiresTo] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null); const [detail, setDetail] = useState<AdminLoanDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false); const [detailError, setDetailError] = useState("");
  const [actionId, setActionId] = useState<string | null>(null); const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [refreshToken, setRefreshToken] = useState(0); const actionCancelRef = useRef<HTMLButtonElement>(null); const detailCloseRef = useRef<HTMLButtonElement>(null);
  const closeDetail = () => { if (!actionId) setSelectedId(null); };
  const closeAction = () => { if (!actionId) setPendingAction(null); };
  const detailDialogRef = useAccessibleDialog(!!selectedId, closeDetail, !!actionId, detailCloseRef);
  const actionDialogRef = useAccessibleDialog(!!pendingAction, closeAction, !!actionId, actionCancelRef);

  useEffect(() => { const timer = window.setTimeout(() => { setSearch(searchDraft.trim()); setPage(1); }, 400); return () => window.clearTimeout(timer); }, [searchDraft]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError("");
    portalApi.adminLoans({ page, limit: 20, status, search, issuedFrom: toStart(issuedFrom), issuedTo: toEnd(issuedTo), expiresFrom: toStart(expiresFrom), expiresTo: toEnd(expiresTo) }, controller.signal)
      .then(setResult).catch(error => { if (isAbortError(error)) return; if (error instanceof ApiError && error.status === 401) onSessionExpired(); setError(adminLoanMessage(error)); })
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
  const clearFilters = () => { setStatus(""); setSearchDraft(""); setSearch(""); setIssuedFrom(""); setIssuedTo(""); setExpiresFrom(""); setExpiresTo(""); setPage(1); };
  const performAction = async () => {
    if (!pendingAction || actionId) return; const { loan, action } = pendingAction; setActionId(loan.loan_id);
    try {
      if (action === "revoke") await portalApi.revokeAdminLoan(loan.loan_id); else await portalApi.restoreAdminLoan(loan.loan_id);
      setResult(await portalApi.adminLoans({ page, limit: 20, status, search, issuedFrom: toStart(issuedFrom), issuedTo: toEnd(issuedTo), expiresFrom: toStart(expiresFrom), expiresTo: toEnd(expiresTo) }));
      if (selectedId === loan.loan_id) setDetail(await portalApi.adminLoanDetail(loan.loan_id));
      setPendingAction(null);
    } catch (error) { if (error instanceof ApiError && error.status === 401) onSessionExpired(); const message = adminLoanMessage(error); if (selectedId === loan.loan_id) setDetailError(message); else setError(message); }
    finally { setActionId(null); }
  };

  const actionButtons = (loan: AdminLoanSummary) => <div className="flex flex-wrap justify-end gap-2">
    <button type="button" onClick={() => setSelectedId(loan.loan_id)} className="cui-secondary-button px-3 py-2 text-xs"><Eye className="h-4 w-4" aria-hidden="true" />View details</button>
    {loan.can_revoke && <button type="button" disabled={actionId === loan.loan_id} onClick={() => setPendingAction({ loan, action: "revoke" })} className="cui-danger-button px-3 py-2 text-xs"><Ban className="h-4 w-4" aria-hidden="true" />Revoke</button>}
    {loan.can_restore && <button type="button" disabled={actionId === loan.loan_id} onClick={() => setPendingAction({ loan, action: "restore" })} className="cui-success-button px-3 py-2 text-xs"><RotateCcw className="h-4 w-4" aria-hidden="true" />Restore</button>}
  </div>;

  return <section id="ebook-admin-dashboard" className="space-y-7" aria-labelledby="ebook-admin-title">
    <LibrarianPageHeader eyebrow="Digital lending operations" title="eBook Administration" description="Monitor portal digital loans, inspect access history, and control reader access without exposing protected file or authentication data." actions={<button type="button" onClick={() => setRefreshToken(value => value + 1)} className="cui-secondary-button"><RefreshCw className="h-4 w-4" aria-hidden="true" />Refresh loans</button>} />

    <section aria-label="Loan totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{(["active", "expired", "returned", "revoked"] as AdminLoanStatus[]).map(item => <button type="button" key={item} aria-pressed={status === item} onClick={() => { setStatus(item); setPage(1); }} className={`cui-stat-card text-left ${status === item ? "ring-2 ring-[#00317a] ring-offset-2" : ""}`}><ShieldCheck aria-hidden="true" /><span>{item} loans</span><strong>{result.counts[item]}</strong></button>)}</section>

    <section className="cui-admin-filter-panel" aria-label="Loan filters"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
      <label className="xl:col-span-2"><span className="cui-label">Title, author, or patron</span><span className="relative block"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" /><input value={searchDraft} onChange={event => setSearchDraft(event.target.value)} maxLength={120} className="cui-input pl-9" placeholder="Search loans" /></span></label>
      <label><span className="cui-label">Status</span><select value={status} onChange={event => { setStatus(event.target.value as AdminLoanStatus | ""); setPage(1); }} className="cui-input"><option value="">All statuses</option><option value="active">Active</option><option value="expired">Expired</option><option value="returned">Returned</option><option value="revoked">Revoked</option></select></label>
      <label><span className="cui-label">Issued from</span><input type="date" value={issuedFrom} onChange={event => { setIssuedFrom(event.target.value); setPage(1); }} className="cui-input" /></label>
      <label><span className="cui-label">Issued to</span><input type="date" value={issuedTo} onChange={event => { setIssuedTo(event.target.value); setPage(1); }} className="cui-input" /></label>
      <div className="flex items-end"><button type="button" onClick={clearFilters} disabled={!filtersActive} className="cui-secondary-button w-full"><X className="h-4 w-4" aria-hidden="true" />Clear filters</button></div>
    </div><details className="mt-4"><summary className="cursor-pointer font-bold text-[#00317a]"><Filter className="mr-1 inline h-4 w-4" aria-hidden="true" />Expiry-date filters</summary><div className="mt-3 grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2"><label><span className="cui-label">Expires from</span><input type="date" value={expiresFrom} onChange={event => { setExpiresFrom(event.target.value); setPage(1); }} className="cui-input" /></label><label><span className="cui-label">Expires to</span><input type="date" value={expiresTo} onChange={event => { setExpiresTo(event.target.value); setPage(1); }} className="cui-input" /></label></div></details></section>

    {error ? <div role="alert" className="cui-admin-alert cui-admin-alert-error"><AlertTriangle className="h-5 w-5" aria-hidden="true" /><div><strong>Loan data unavailable</strong><p>{error}</p><button type="button" onClick={() => setRefreshToken(value => value + 1)} className="cui-text-button mt-2">Try again</button></div></div>
      : loading ? <div role="status" className="cui-state-card"><RefreshCw className="h-7 w-7 animate-spin text-[#00317a]" aria-hidden="true" /><div><h2>Loading digital loans</h2><p>Retrieving current lending records.</p></div></div>
      : !result.loans.length ? <div className="cui-empty-card"><BookOpen className="h-11 w-11 text-[#00317a]/30" aria-hidden="true" /><div><h3>No matching loans</h3><p>Adjust the filters or wait for patrons to receive approved eBook loans.</p></div></div>
      : <div className="cui-table-shell"><div className="cui-table-scroll"><table className="cui-table min-w-[940px]"><caption className="sr-only">Portal digital loans</caption><thead><tr><th scope="col">Title</th><th scope="col">Patron</th><th scope="col">Issue date</th><th scope="col">Expiry date</th><th scope="col">Status</th><th scope="col" className="text-right">Actions</th></tr></thead><tbody>{result.loans.map(loan => <tr key={loan.loan_id}><td><strong className="font-serif text-base text-[#062d4f]">{loan.title}</strong><span className="block text-xs text-slate-500">{loan.author}</span></td><td><strong>{loan.patron_name}</strong><span className="block text-xs text-slate-500">Patron {loan.patron_identifier}</span></td><td className="text-sm text-slate-600">{dateTime(loan.issued_at)}</td><td className="text-sm text-slate-600">{dateTime(loan.expires_at)}</td><td><AdminStatusBadge status={loan.status} />{loan.last_access_at && <span className="mt-1 block text-xs text-slate-500">Last access {dateTime(loan.last_access_at)}</span>}</td><td>{actionButtons(loan)}</td></tr>)}</tbody></table></div></div>}

    <nav className="cui-admin-pagination" aria-label="Loan result pages"><span>{result.pagination.total} loans · page {result.pagination.page} of {result.pagination.pages}</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => Math.max(1, value - 1))} className="cui-secondary-button"><ChevronLeft className="h-4 w-4" aria-hidden="true" />Previous</button><button type="button" disabled={page >= result.pagination.pages || loading} onClick={() => setPage(value => value + 1)} className="cui-secondary-button">Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></button></div></nav>

    {selectedId && <div className="cui-admin-drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeDetail(); }}><aside ref={detailDialogRef} role="dialog" aria-modal="true" aria-labelledby="loan-detail-title" tabIndex={-1} className="cui-admin-drawer"><button ref={detailCloseRef} type="button" disabled={!!actionId} onClick={closeDetail} className="cui-secondary-button mb-6"><X className="h-4 w-4" aria-hidden="true" />Close details</button>{detailError ? <div role="alert" className="cui-admin-alert cui-admin-alert-error">{detailError}</div> : detailLoading || !detail ? <div role="status" className="cui-state-card"><RefreshCw className="h-7 w-7 animate-spin" aria-hidden="true" />Loading loan details…</div> : <div className="space-y-7">
      <header><AdminStatusBadge status={detail.loan.status} /><h2 id="loan-detail-title" className="mt-3 font-serif text-3xl font-black text-[#062d4f]">{detail.loan.title}</h2><p className="text-slate-600">{detail.loan.author}</p></header>
      <section className="cui-admin-card grid gap-4 p-5 sm:grid-cols-2"><p><span className="cui-eyebrow block">Patron</span>{detail.loan.patron_name} · {detail.loan.patron_identifier}</p><p><span className="cui-eyebrow block">Mapping</span><AdminStatusBadge status={detail.loan.mapping_valid ? "approved" : "invalid"} label={detail.loan.mapping_valid ? "Valid protected content" : "Mapping invalid"} /></p><p><span className="cui-eyebrow block">Issued</span>{dateTime(detail.loan.issued_at)}</p><p><span className="cui-eyebrow block">Expires</span>{dateTime(detail.loan.expires_at)}</p></section>
      <section><h3 className="flex items-center gap-2 font-serif text-xl font-black text-[#062d4f]"><ShieldCheck className="h-5 w-5" aria-hidden="true" />Reader access</h3><div className="mt-3 grid grid-cols-3 gap-2">{(["active", "revoked", "expired"] as const).map(item => <div key={item} className="cui-stat-card block text-center"><strong className="block">{detail.reader_sessions[item]}</strong><span>{item}</span></div>)}</div></section>
      <section><h3 className="flex items-center gap-2 font-serif text-xl font-black text-[#062d4f]"><Clock className="h-5 w-5" aria-hidden="true" />Loan timeline</h3><div className="cui-admin-card mt-3 max-h-56 divide-y divide-slate-200 overflow-y-auto">{detail.access_history.length ? detail.access_history.map(event => <div key={event.event_id} className="p-3 text-sm"><div className="flex justify-between gap-4"><strong>{event.event_type.replaceAll("_", " ")}</strong><span className="text-slate-500">{dateTime(event.occurred_at)}</span></div><span className="text-slate-600">{event.result}{event.reason ? ` · ${event.reason}` : ""}</span></div>) : <p className="p-4 text-slate-500">No access events recorded.</p>}</div></section>
      <section><h3 className="font-serif text-xl font-black text-[#062d4f]">Librarian audit events</h3><div className="cui-admin-card mt-3 max-h-48 divide-y divide-slate-200 overflow-y-auto">{detail.audit_events.length ? detail.audit_events.map(event => <div key={event.audit_id} className="p-3 text-sm"><strong>{event.action.replaceAll("_", " ")}</strong><span className="ml-2 text-slate-500">by {event.librarian}</span><span className="block text-slate-500">{dateTime(event.occurred_at)} · {event.result}</span></div>) : <p className="p-4 text-slate-500">No prior librarian actions recorded.</p>}</div></section>
      <div>{actionButtons(detail.loan)}</div>
    </div>}</aside></div>}

    {pendingAction && <div className="cui-admin-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeAction(); }}><div ref={actionDialogRef} role="dialog" aria-modal="true" aria-labelledby="loan-action-title" aria-describedby="loan-action-description" tabIndex={-1} className="cui-admin-dialog"><p className="cui-eyebrow">Reader access control</p><h2 id="loan-action-title">{pendingAction.action === "revoke" ? "Revoke eBook access" : "Restore eBook loan"}</h2><p id="loan-action-description" className="mt-4 text-slate-600">{pendingAction.action === "revoke" ? "Revoke this patron's eBook access immediately? Existing reader sessions will stop working." : "Restore this loan? The patron will need to open a new secure reader session."}</p><div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button ref={actionCancelRef} type="button" disabled={!!actionId} onClick={closeAction} className="cui-secondary-button">Cancel</button><button type="button" disabled={!!actionId} onClick={() => void performAction()} className={pendingAction.action === "revoke" ? "cui-danger-button" : "cui-success-button"}>{actionId ? "Saving…" : pendingAction.action === "revoke" ? "Confirm revocation" : "Confirm restoration"}</button></div></div></div>}
  </section>;
}
