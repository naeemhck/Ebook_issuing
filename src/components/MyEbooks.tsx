import { BookOpen, Clock, RefreshCw, RotateCcw } from "lucide-react";
import type { MyEbookLoan } from "../types";

const DAY_MS = 86_400_000;

export function remainingTimeLabel(dueAt: string, now = new Date()) {
  const due = new Date(dueAt);
  const remaining = due.getTime() - now.getTime();
  if (!Number.isFinite(due.getTime()) || remaining <= 0) return "Expired";
  const sameLocalDay = due.getFullYear() === now.getFullYear() && due.getMonth() === now.getMonth() && due.getDate() === now.getDate();
  if (sameLocalDay) return "Expires today";
  const days = Math.ceil(remaining / DAY_MS);
  return days === 1 ? "1 day remaining" : `${days} days remaining`;
}

export function groupLoans(loans: MyEbookLoan[]) {
  return {
    active: loans.filter(loan => loan.status === "active"),
    expired: loans.filter(loan => loan.status === "expired"),
    returned: loans.filter(loan => loan.status === "returned"),
    revoked: loans.filter(loan => loan.status === "revoked"),
    invalid: loans.filter(loan => loan.status === "invalid")
  };
}

export function readingStatusLabel(loan: MyEbookLoan) {
  const progress = loan.reading_progress;
  if (!progress || (Number(progress.locationValue) <= 1 && progress.totalSeconds <= 0)) return "Not started";
  const minutes = Math.max(1, Math.round(progress.totalSeconds / 60));
  const page = Number(progress.locationValue);
  return Number.isFinite(page) && page > 0 ? `Last read on page ${page} · ${minutes} min read` : `${minutes} min read`;
}

export function canOpenLoan(loan: MyEbookLoan) {
  return loan.status === "active" && loan.can_read;
}

export function canReturnLoan(loan: MyEbookLoan) {
  return loan.can_return === true;
}

export function canRenewLoan(loan: MyEbookLoan) {
  return loan.can_renew === true && loan.status === "active";
}

export function readerActionLabel(loan: MyEbookLoan) {
  return readingStatusLabel(loan) === "Not started" ? "Read" : "Continue reading";
}

type Props = {
  loans: MyEbookLoan[];
  loading: boolean;
  error: string;
  returningLoanId: string | null;
  renewingLoanId: string | null;
  openingLoanId: string | null;
  onRetry: () => void;
  onRead: (loan: MyEbookLoan) => void;
  onReturn: (loan: MyEbookLoan) => void;
  onRenew: (loan: MyEbookLoan) => void;
};

function dateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function LoanCard({ loan, onRead, onReturn, onRenew, returning, renewing, opening }: { key?: string; loan: MyEbookLoan; onRead: Props["onRead"]; onReturn: Props["onReturn"]; onRenew: Props["onRenew"]; returning: boolean; renewing: boolean; opening: boolean }) {
  const readable = canOpenLoan(loan);
  const returnable = canReturnLoan(loan);
  const renewable = canRenewLoan(loan);
  const statusLabel = loan.status === "invalid" ? "Unavailable" : loan.status[0].toUpperCase() + loan.status.slice(1);
  return <article className={`border bg-white p-5 shadow-sm ${readable ? "border-green-300" : "border-black/10"}`}>
    <div className="flex flex-col gap-4 sm:flex-row">
      <div className="h-28 w-20 shrink-0 overflow-hidden border border-black/10 bg-slate-100 flex items-center justify-center">
        {loan.cover_url ? <img src={loan.cover_url} alt={`Cover of ${loan.title}`} className="h-full w-full object-cover" /> : <BookOpen className="h-9 w-9 text-slate-400" aria-hidden="true" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="font-serif text-xl font-black leading-tight">{loan.title}</h3><p className="mt-1 text-sm text-black/60">By {loan.author || "Unknown author"}</p></div>
          <span className={`px-2 py-1 text-[10px] font-bold uppercase tracking-wider ${readable ? "bg-green-100 text-green-900" : loan.status === "expired" ? "bg-red-100 text-red-900" : "bg-slate-100 text-slate-700"}`}>{statusLabel}</span>
        </div>
        <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
          <div><dt className="font-mono uppercase text-black/45">Borrowed</dt><dd className="font-semibold">{dateLabel(loan.issued_at)}</dd></div>
          <div><dt className="font-mono uppercase text-black/45">Due</dt><dd className="font-semibold">{dateLabel(loan.due_at)}</dd></div>
        </dl>
        <p className={`mt-3 flex items-center gap-1.5 text-sm font-bold ${readable ? "text-green-800" : "text-black/50"}`}><Clock className="h-4 w-4" aria-hidden="true" />{readable ? remainingTimeLabel(loan.due_at) : loan.status === "returned" && loan.returned_at ? `Returned ${dateLabel(loan.returned_at)}` : statusLabel}</p>
        <p className="mt-1 text-xs font-semibold text-slate-500">Renewals used: {loan.renewal_count ?? 0}{loan.remaining_renewals != null ? ` Â· ${loan.remaining_renewals} remaining` : ""}</p>
        {readable && <p className="mt-1 text-xs font-semibold text-slate-500">Reading status: {readingStatusLabel(loan)}</p>}
        {(readable || returnable || renewable) && <div className="mt-4 flex flex-wrap gap-3">
          {readable && <button type="button" disabled={opening || returning || renewing} onClick={() => onRead(loan)} className="cui-primary-button inline-flex items-center gap-2 disabled:opacity-50"><BookOpen className="h-4 w-4" />{opening ? "Opening reader..." : readerActionLabel(loan)}</button>}
          {renewable && <button type="button" disabled={renewing || returning || opening} onClick={() => onRenew(loan)} className="inline-flex items-center gap-2 border border-blue-300 px-4 py-2 text-sm font-bold text-blue-800 hover:bg-blue-50 disabled:opacity-50"><RefreshCw className="h-4 w-4" />{renewing ? "Renewing..." : "Renew eBook"}</button>}
          {returnable && <button type="button" disabled={returning || renewing || opening} onClick={() => onReturn(loan)} className="inline-flex items-center gap-2 border border-red-300 px-4 py-2 text-sm font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"><RotateCcw className="h-4 w-4" />{returning ? "Returning..." : "Return eBook"}</button>}
        </div>}
      </div>
    </div>
  </article>;
}

export function MyEbooks({ loans, loading, error, returningLoanId, renewingLoanId, openingLoanId, onRetry, onRead, onReturn, onRenew }: Props) {
  const groups = groupLoans(loans);
  if (loading) return <main className="flex-1 p-6 lg:p-10"><div role="status" className="mx-auto max-w-5xl border border-black/10 bg-white p-8 text-center"><RefreshCw className="mx-auto mb-3 h-8 w-8 animate-spin" /><p>Loading your books...</p></div></main>;
  if (error) return <main className="flex-1 p-6 lg:p-10"><div role="alert" className="mx-auto max-w-3xl border-2 border-amber-300 bg-amber-50 p-6"><h1 className="font-serif text-2xl font-black">My eBooks unavailable</h1><p className="mt-2 text-sm text-amber-950">{error}</p><button type="button" onClick={onRetry} className="mt-4 font-bold underline">Try again</button></div></main>;
  if (!loans.length) return <main className="flex-1 p-6 lg:p-10"><div className="mx-auto max-w-4xl border border-black/10 bg-white p-10 text-center"><BookOpen className="mx-auto mb-4 h-14 w-14 text-black/20" /><h1 className="font-serif text-3xl font-black">My eBooks</h1><p className="mt-2 text-black/60">You have no eBook loan history yet. Borrow a title from the catalogue to begin reading.</p></div></main>;
  const section = (title: string, items: MyEbookLoan[], empty: string) => <section aria-labelledby={`loans-${title.toLowerCase().replaceAll(" ", "-")}`} className="space-y-4"><div><h2 id={`loans-${title.toLowerCase().replaceAll(" ", "-")}`} className="font-serif text-2xl font-black">{title}</h2>{!items.length && <p className="mt-1 text-sm text-black/50">{empty}</p>}</div><div className="grid gap-4 xl:grid-cols-2">{items.map(loan => <LoanCard key={loan.loan_id} loan={loan} onRead={onRead} onReturn={onReturn} onRenew={onRenew} returning={returningLoanId === loan.loan_id} renewing={renewingLoanId === loan.loan_id} opening={openingLoanId === loan.loan_id} />)}</div></section>;

  return <main id="my-ebooks" className="flex-1 overflow-y-auto bg-slate-50 p-5 sm:p-8 lg:p-10">
    <div className="mx-auto max-w-6xl space-y-10"><header><p className="cui-eyebrow">Your library account</p><h1 className="font-serif text-4xl font-black">My eBooks</h1><p className="mt-2 max-w-2xl text-sm text-black/60">View current loans, continue reading, or return an eBook early. Reading access ends immediately when a loan expires or is returned.</p></header>
      {section("Active loans", groups.active, "You have no active eBook loans.")}
      {section("Expired loans", groups.expired, "No expired loans.")}
      {section("Returned loans", groups.returned, "No returned loans.")}
      {section("Revoked loans", groups.revoked, "No revoked loans.")}
      {groups.invalid.length > 0 && section("Unavailable loans", groups.invalid, "")}
    </div>
  </main>;
}
