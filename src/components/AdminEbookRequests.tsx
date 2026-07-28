import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, Clock, RefreshCw, X, XCircle } from "lucide-react";
import { ApiError, portalApi } from "../api/portalApi";
import type { EbookRequestStatus, LibrarianEbookRequest } from "../types";
import { AdminStatusBadge } from "./admin/AdminStatusBadge";
import { LibrarianPageHeader } from "./admin/LibrarianPageHeader";
import { useAccessibleDialog } from "./admin/useAccessibleDialog";

type Decision = { request: LibrarianEbookRequest; action: "approve" | "reject" };
const filters: EbookRequestStatus[] = ["pending", "approved", "rejected"];

export function AdminEbookRequests({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [status, setStatus] = useState<EbookRequestStatus>("pending");
  const [requests, setRequests] = useState<LibrarianEbookRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [processing, setProcessing] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const closeDecision = () => { if (!processing) { setDecision(null); setReason(""); } };
  const dialogRef = useAccessibleDialog(!!decision, closeDecision, !!processing, decision?.action === "reject" ? reasonRef : cancelRef);

  const load = async () => {
    setLoading(true); setError(""); setSuccess("");
    try { setRequests((await portalApi.adminEbookRequests(status)).requests); }
    catch (error) { if (error instanceof ApiError && error.status === 401) onSessionExpired(); else setError("eBook approval requests could not be loaded."); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [status]);

  const openDecision = (request: LibrarianEbookRequest, action: Decision["action"]) => {
    if (processing) return;
    setError(""); setSuccess(""); setReason(""); setDecision({ request, action });
  };

  const decide = async () => {
    if (!decision || processing) return;
    const { request, action } = decision;
    setProcessing(request.request_id); setError(""); setSuccess("");
    try {
      const result = action === "approve"
        ? await portalApi.approveEbookRequest(request.request_id)
        : await portalApi.rejectEbookRequest(request.request_id, reason.trim() || undefined);
      setRequests(current => current.filter(item => item.request_id !== result.request.request_id));
      setSuccess(action === "approve" ? `Approved ${request.title}. The protected digital loan is now active.` : `Rejected ${request.title}.`);
      setDecision(null); setReason("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onSessionExpired();
      else setError(error instanceof ApiError && error.status === 409 ? "This request was already decided or is no longer eligible." : "The request decision could not be saved.");
    } finally { setProcessing(null); }
  };

  return <section id="ebook-request-dashboard" className="space-y-6" aria-labelledby="ebook-requests-title">
    <LibrarianPageHeader eyebrow="Controlled digital lending" title="eBook Requests" description="Review patron requests. Approval creates the protected digital loan; rejection leaves reader access unavailable." />

    <div className="cui-admin-tabs" aria-label="Request status filters">
      {filters.map(value => <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>{value === "pending" ? <Clock className="h-4 w-4" aria-hidden="true" /> : value === "approved" ? <CheckCircle className="h-4 w-4" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}<span className="sr-only">Show </span>{value[0].toUpperCase() + value.slice(1)}</button>)}
    </div>

    <div aria-live="polite" aria-atomic="true">
      {success && <div role="status" className="cui-admin-alert cui-admin-alert-success"><CheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" /><div><strong>Request updated</strong><p>{success}</p></div></div>}
      {error && <div role="alert" className="cui-admin-alert cui-admin-alert-error"><AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" /><div className="flex-1"><strong>Request data unavailable</strong><p>{error}</p><button type="button" onClick={() => void load()} className="cui-text-button mt-2">Try again</button></div></div>}
    </div>

    {loading
      ? <div role="status" className="cui-state-card" aria-live="polite"><RefreshCw className="h-6 w-6 animate-spin text-[#00317a]" aria-hidden="true" /><div><h2>Loading requests</h2><p>Retrieving the {status} request queue.</p></div></div>
      : requests.length === 0
        ? <div className="cui-empty-card"><CheckCircle className="h-10 w-10 text-[#146c43]" aria-hidden="true" /><div><h3>No {status} eBook requests</h3><p>The {status} queue is currently clear.</p></div></div>
        : <div className="cui-table-shell"><div className="cui-table-scroll"><table className="cui-table min-w-[820px]"><caption className="sr-only">{status} eBook requests</caption><thead><tr><th scope="col">Student</th><th scope="col">Book</th><th scope="col">Requested</th><th scope="col">Status</th><th scope="col">Decision details</th><th scope="col">Actions</th></tr></thead><tbody>{requests.map(item => <tr key={item.request_id}><td><strong>{item.patron_name}</strong><span className="block text-xs text-slate-500">Card {item.patron_cardnumber}</span></td><td><strong className="font-serif text-base text-[#062d4f]">{item.title}</strong><span className="block text-xs text-slate-500">{item.author || "Unknown author"} · Biblio {item.biblio_id}</span></td><td className="text-sm text-slate-600">{new Date(item.requested_at).toLocaleString()}</td><td><AdminStatusBadge status={item.status} /></td><td className="max-w-xs text-sm text-slate-600">{item.status === "rejected" ? item.rejection_reason || "No rejection reason recorded." : item.status === "approved" ? `Approved${item.approved_by ? ` by ${item.approved_by}` : ""}.` : "Awaiting librarian review."}</td><td>{item.status === "pending" ? <div className="flex flex-wrap gap-2"><button type="button" disabled={processing === item.request_id} onClick={() => openDecision(item, "approve")} className="cui-success-button"><CheckCircle className="h-4 w-4" aria-hidden="true" />Approve</button><button type="button" disabled={processing === item.request_id} onClick={() => openDecision(item, "reject")} className="cui-danger-button"><XCircle className="h-4 w-4" aria-hidden="true" />Reject</button></div> : <span className="text-sm text-slate-500">Decision recorded</span>}</td></tr>)}</tbody></table></div></div>}

    {decision && <div className="cui-admin-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeDecision(); }}><div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="request-decision-title" aria-describedby="request-decision-description" tabIndex={-1} className="cui-admin-dialog">
      <div className="flex items-start justify-between gap-4"><div><p className="cui-eyebrow">Librarian decision</p><h2 id="request-decision-title">{decision.action === "approve" ? "Approve eBook request" : "Reject eBook request"}</h2></div><button type="button" disabled={!!processing} onClick={closeDecision} className="cui-text-button p-2" aria-label="Close decision dialog"><X className="h-5 w-5" aria-hidden="true" /></button></div>
      <p id="request-decision-description" className="mt-4 text-slate-600">{decision.action === "approve" ? `Approve ${decision.request.title} for ${decision.request.patron_name}? This creates the protected digital loan.` : `Reject ${decision.request.title} for ${decision.request.patron_name}? Reader access will remain unavailable.`}</p>
      {decision.action === "reject" && <label className="mt-5 block"><span className="cui-label">Rejection reason <span className="font-normal text-slate-500">(optional)</span></span><textarea ref={reasonRef} value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={4} className="cui-input resize-y" placeholder="Explain the decision for the patron record." /><span className="mt-1 block text-xs text-slate-500">{reason.length}/500 characters</span></label>}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button ref={cancelRef} type="button" disabled={!!processing} onClick={closeDecision} className="cui-secondary-button">Cancel</button><button type="button" disabled={!!processing} onClick={() => void decide()} className={decision.action === "approve" ? "cui-success-button" : "cui-danger-button"}>{processing ? "Saving decision…" : decision.action === "approve" ? "Confirm approval" : "Confirm rejection"}</button></div>
    </div></div>}
  </section>;
}
