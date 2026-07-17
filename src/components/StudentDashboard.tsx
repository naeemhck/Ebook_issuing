import { BookOpen, CalendarClock, Library, RefreshCw, Search } from "lucide-react";
import type { KohaPatron, MyEbookLoan } from "../types";
import { canOpenLoan, readerActionLabel, readingStatusLabel, remainingTimeLabel } from "./MyEbooks";

type Props = {
  patron: KohaPatron;
  loans: MyEbookLoan[];
  loading: boolean;
  error: string;
  openingLoanId: string | null;
  onRetry: () => void;
  onBrowse: () => void;
  onViewLoans: () => void;
  onRead: (loan: MyEbookLoan) => void;
};

function dateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

export function StudentDashboard({ patron, loans, loading, error, openingLoanId, onRetry, onBrowse, onViewLoans, onRead }: Props) {
  const active = loans.filter(canOpenLoan);
  const nearestDue = [...active].sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))[0];
  const studentName = [patron.firstname, patron.surname].filter(Boolean).join(" ");

  return <main id="student-dashboard" className="flex-1 overflow-y-auto bg-slate-50 p-5 sm:p-8 lg:p-10">
    <div className="mx-auto max-w-6xl space-y-8">
      <section className="cui-dashboard-hero">
        <div>
          <p className="cui-eyebrow text-amber-300">Junaid Zaidi Library</p>
          <h1>Welcome, {studentName || "Student"}</h1>
          <p>Search the university collection, manage your issued eBooks, and continue reading securely.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" onClick={onBrowse} className="cui-gold-button"><Search className="h-4 w-4" /> Browse catalogue</button>
            <button type="button" onClick={onViewLoans} className="cui-ghost-button">View My eBooks</button>
          </div>
        </div>
        <Library className="hidden h-28 w-28 text-white/10 sm:block" aria-hidden="true" />
      </section>

      {loading ? <div role="status" aria-live="polite" className="cui-state-card"><RefreshCw className="h-7 w-7 animate-spin" aria-hidden="true" /><p>Loading your library dashboard...</p></div>
      : error ? <div role="alert" className="cui-state-card border-amber-300 bg-amber-50"><div><h2>Your eBooks could not be loaded</h2><p>{error}</p></div><button type="button" onClick={onRetry} className="cui-secondary-button">Try again</button></div>
      : <>
        <section aria-label="Account summary" className="grid gap-4 sm:grid-cols-3">
          <div className="cui-stat-card"><BookOpen aria-hidden="true" /><span>Active eBooks</span><strong>{active.length}</strong></div>
          <div className="cui-stat-card"><Library aria-hidden="true" /><span>Total issued</span><strong>{loans.length}</strong></div>
          <div className="cui-stat-card"><CalendarClock aria-hidden="true" /><span>Nearest return</span><strong className="text-lg">{nearestDue ? dateLabel(nearestDue.due_at) : "No active loan"}</strong></div>
        </section>

        <section aria-labelledby="dashboard-active-loans" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="cui-eyebrow">Reading now</p><h2 id="dashboard-active-loans" className="font-serif text-3xl font-black text-slate-950">Your active eBooks</h2></div>
            {loans.length > 0 && <button type="button" onClick={onViewLoans} className="text-sm font-bold text-[#00317a] underline underline-offset-4">View complete loan history</button>}
          </div>
          {active.length === 0 ? <div className="cui-empty-card"><BookOpen className="h-12 w-12 text-[#00317a]/25" aria-hidden="true" /><div><h3>You have no active eBooks.</h3><p>Browse the catalogue to issue a title from the library collection.</p></div><button type="button" onClick={onBrowse} className="cui-primary-button">Search catalogue</button></div>
          : <div className="grid gap-4 lg:grid-cols-2">{active.slice(0, 4).map(loan => <article key={loan.loan_id} className="cui-dashboard-loan">
              <div className="cui-cover-placeholder">{loan.cover_url ? <img src={loan.cover_url} alt={`Cover of ${loan.title}`} /> : <BookOpen aria-hidden="true" />}</div>
              <div className="min-w-0 flex-1"><span className="cui-status-badge cui-status-available">Active</span><h3>{loan.title}</h3><p>By {loan.author || "Unknown author"}</p><p className="mt-3 font-semibold text-[#00317a]">{remainingTimeLabel(loan.due_at)}</p><p className="text-xs text-slate-500">{readingStatusLabel(loan)}</p><button type="button" disabled={openingLoanId === loan.loan_id} onClick={() => onRead(loan)} className="cui-primary-button mt-4">{openingLoanId === loan.loan_id ? "Opening reader..." : readerActionLabel(loan)}</button></div>
            </article>)}</div>}
        </section>
      </>}
    </div>
  </main>;
}
