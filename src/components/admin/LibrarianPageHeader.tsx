import type { ReactNode } from "react";

export function LibrarianPageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="cui-admin-page-header">
    <div><p className="cui-eyebrow">{eyebrow}</p><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="cui-admin-page-actions">{actions}</div>}
  </header>;
}
