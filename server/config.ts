import "dotenv/config";
import { z } from "zod";

const booleanValue = z.string().transform((value, ctx) => {
  if (value.toLowerCase() === "true") return true;
  if (value.toLowerCase() === "false") return false;
  ctx.addIssue({ code: "custom", message: "must be true or false" });
  return z.NEVER;
});

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  KOHA_API_URL: z.string().url(),
  KOHA_CLIENT_ID: z.string(),
  KOHA_CLIENT_SECRET: z.string(),
  KOHA_USE_SIMULATED: booleanValue.default("false"),
  SESSION_SECRET: z.string().min(16),
  SESSION_COOKIE_NAME: z.string().min(1).default("ebook_portal_session"),
  KOHA_PATRON_VERIFY_PATH: z.string().startsWith("/").default("/public/patrons/{patronId}/holds"),
  KOHA_ADMIN_VERIFY_PATH: z.string().startsWith("/").default("/patrons?_per_page=1"),
  TRUST_PROXY: booleanValue.default("false")
});

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  kohaApiUrl: string;
  kohaClientId: string;
  kohaClientSecret: string;
  useSimulatedKoha: boolean;
  sessionSecret: string;
  sessionCookieName: string;
  patronVerifyPath: string;
  adminVerifyPath: string;
  trustProxy: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid server configuration: ${details}`);
  }
  const value = parsed.data;
  if (!value.KOHA_USE_SIMULATED && (!value.KOHA_CLIENT_ID || !value.KOHA_CLIENT_SECRET)) {
    throw new Error("Invalid server configuration: KOHA_CLIENT_ID and KOHA_CLIENT_SECRET are required when simulation is disabled.");
  }
  return {
    nodeEnv: value.NODE_ENV, port: value.PORT,
    kohaApiUrl: value.KOHA_API_URL.replace(/\/+$/, ""),
    kohaClientId: value.KOHA_CLIENT_ID, kohaClientSecret: value.KOHA_CLIENT_SECRET,
    useSimulatedKoha: value.KOHA_USE_SIMULATED, sessionSecret: value.SESSION_SECRET,
    sessionCookieName: value.SESSION_COOKIE_NAME, patronVerifyPath: value.KOHA_PATRON_VERIFY_PATH,
    adminVerifyPath: value.KOHA_ADMIN_VERIFY_PATH, trustProxy: value.TRUST_PROXY
  };
}
