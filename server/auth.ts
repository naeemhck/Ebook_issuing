import type { RequestHandler } from "express";
type Role = "PATRON" | "LIBRARIAN";
const deny = (res: any, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
const requireRoles = (...roles: Role[]): RequestHandler => (req, res, next) => {
  if (!req.session.user) return deny(res, 401, "AUTHENTICATION_REQUIRED", "Please log in to continue.");
  if (!roles.includes(req.session.user.role)) return deny(res, 403, "FORBIDDEN", "You do not have permission to perform this action.");
  next();
};
export const requireAuthenticated = requireRoles("PATRON", "LIBRARIAN");
export const requirePatron = requireRoles("PATRON");
export const requireLibrarian = requireRoles("LIBRARIAN");
export const requirePatronOrLibrarian = requireRoles("PATRON", "LIBRARIAN");
