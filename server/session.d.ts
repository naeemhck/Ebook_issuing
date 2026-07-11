import "express-session";
import type { SafePatronUser } from "./koha/kohaTypes.js";
declare module "express-session" { interface SessionData { user?: SafePatronUser | { role: "LIBRARIAN"; username: string }; } }
