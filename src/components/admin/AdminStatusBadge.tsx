import { AlertTriangle, Ban, CheckCircle, Clock, RotateCcw, ShieldCheck, XCircle } from "lucide-react";

const statusMeta = {
  pending: { className: "cui-status-pending", Icon: Clock },
  approved: { className: "cui-status-approved", Icon: CheckCircle },
  active: { className: "cui-status-approved", Icon: ShieldCheck },
  returned: { className: "cui-status-returned", Icon: RotateCcw },
  expired: { className: "cui-status-expired", Icon: Clock },
  rejected: { className: "cui-status-rejected", Icon: XCircle },
  revoked: { className: "cui-status-rejected", Icon: Ban },
  cancelled: { className: "cui-status-neutral", Icon: Ban },
  suspended: { className: "cui-status-warning", Icon: AlertTriangle },
  unavailable: { className: "cui-status-rejected", Icon: AlertTriangle },
  invalid: { className: "cui-status-rejected", Icon: AlertTriangle }
} as const;

export function AdminStatusBadge({ status, label }: { status: string; label?: string }) {
  const normalized = status.toLowerCase() as keyof typeof statusMeta;
  const meta = statusMeta[normalized] ?? { className: "cui-status-neutral", Icon: AlertTriangle };
  const text = label ?? normalized.replaceAll("_", " ").replace(/^./, value => value.toUpperCase());
  return <span className={`cui-status-badge ${meta.className}`}><meta.Icon aria-hidden="true" />{text}</span>;
}
