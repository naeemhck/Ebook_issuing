import { config as dotenvConfig } from "dotenv";
import path from "node:path";
import { z } from "zod";

export const managedRuntimeKeys = [
  "DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED",
  "DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED",
  "DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED",
  "DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED",
  "DIGITAL_CIRCULATION_PLUGIN_RENEWALS_ENABLED",
  "DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED",
  "PDF_STORAGE_MODE",
] as const;

type ManagedRuntimeKey = typeof managedRuntimeKeys[number];
export type RuntimeConfigurationSource = "production-env-file" | "test-process-environment" | "process-environment";

export function initializeRuntimeEnvironment(options: {
  env?: NodeJS.ProcessEnv;
  production?: boolean;
  envFile?: string;
} = {}): RuntimeConfigurationSource {
  const env = options.env ?? process.env;
  const production = options.production ?? env.PORTAL_RUNTIME_MODE === "production";
  if (!production) return env.NODE_ENV === "test" ? "test-process-environment" : "process-environment";

  const fileValues: Record<string, string | undefined> = {};
  const result = dotenvConfig({
    path: options.envFile ?? path.resolve(process.cwd(), ".env"),
    processEnv: fileValues,
    override: true,
    quiet: true,
  });
  if (result.error) throw new Error("Production runtime configuration could not load its environment file.");
  const missing = managedRuntimeKeys.filter(key => !fileValues[key]);
  if (missing.length > 0) {
    throw new Error(`Production runtime configuration is missing managed keys: ${missing.join(", ")}.`);
  }
  for (const key of managedRuntimeKeys) env[key] = fileValues[key];
  return "production-env-file";
}

const runtimeConfigurationSource = initializeRuntimeEnvironment();

const booleanValue = z.string().transform((value, ctx) => {
  if (value.toLowerCase() === "true") return true;
  if (value.toLowerCase() === "false") return false;
  ctx.addIssue({ code: "custom", message: "must be true or false" });
  return z.NEVER;
});

const kohaRelativePath = z.string()
  .startsWith("/")
  .refine(value => !value.startsWith("//"), "must not be an absolute or protocol-relative URL")
  .refine(value => !value.includes("\\") && !value.includes("://"), "must be a relative Koha API path");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  KOHA_API_URL: z.string().url(),
  KOHA_CLIENT_ID: z.string(),
  KOHA_CLIENT_SECRET: z.string(),
  KOHA_USE_SIMULATED: booleanValue.default("false"),
  SESSION_SECRET: z.string().min(16),
  SESSION_COOKIE_NAME: z.string().min(1).default("ebook_portal_session"),
  KOHA_PATRON_VERIFY_PATH: z.string().startsWith("/").refine(value => !value.includes("/api/v1"), "must be relative to KOHA_API_URL and must not contain /api/v1").default("/auth/password/validation"),
  KOHA_PATRON_AUTH_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  KOHA_ADMIN_VERIFY_PATH: z.string().startsWith("/").default("/patrons?_per_page=1"),
  TRUST_PROXY: booleanValue.default("false")
  ,DATABASE_URL: z.string().url()
  ,TEST_DATABASE_URL: z.string().url().optional()
  ,DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10)
  ,DATABASE_SSL: booleanValue.default("false")
  ,SESSION_TABLE_NAME: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).default("portal_sessions")
  ,ISSUE_EXPIRY_JOB_ENABLED: booleanValue.default("true")
  ,ISSUE_EXPIRY_JOB_INTERVAL_MS: z.coerce.number().int().min(1000).default(60000)
  ,LEGACY_DATA_FILE: z.string().default("./data-store.json")
  ,PDF_READER_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().max(3600000).default(300000)
  ,PDF_WATERMARK_ENABLED: booleanValue.default("false")
  ,PDF_STORAGE_MODE: z.literal("koha")
  ,KOHA_OAUTH_TOKEN_PATH: z.string().startsWith("/").default("/oauth/token")
  ,KOHA_EBOOK_METADATA_PATH: z.string().startsWith("/").default("/contrib/ebookcontent/ebooks/{biblioId}/metadata")
  ,KOHA_EBOOK_CONTENT_PATH: z.string().startsWith("/").default("/contrib/ebookcontent/ebooks/{biblioId}/content")
  ,DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_RENEWALS_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED: booleanValue.default("false")
  ,DIGITAL_CIRCULATION_PLUGIN_EXPIRY_INTERVAL_MS: z.coerce.number().int().min(1000).max(86400000).default(300000)
  ,KOHA_DIGITAL_CIRCULATION_REQUEST_PATH: kohaRelativePath.default("/contrib/jzl-digital-circulation/requests")
  ,KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH: kohaRelativePath
    .refine(value => value.includes("{patronId}"), "must include {patronId}")
    .default("/contrib/jzl-digital-circulation/patrons/{patronId}/loans")
  ,KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH: kohaRelativePath
    .refine(value => value.includes("{loanId}"), "must include {loanId}")
    .default("/contrib/jzl-digital-circulation/loans/{loanId}/return")
  ,KOHA_DIGITAL_CIRCULATION_LOAN_RENEW_PATH: kohaRelativePath
    .refine(value => value.includes("{loanId}"), "must include {loanId}")
    .default("/contrib/jzl-digital-circulation/loans/{loanId}/renew")
  ,KOHA_DIGITAL_CIRCULATION_EXPIRY_PATH: kohaRelativePath
    .default("/contrib/jzl-digital-circulation/maintenance/expire-loans")
  ,KOHA_FILE_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000)
  ,KOHA_ALLOWED_UPLOAD_CATEGORY: z.string().min(1).default("EBOOK_PDF")
  ,KOHA_OAUTH_REFRESH_SKEW_SECONDS: z.coerce.number().int().min(0).default(60)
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
  patronAuthTimeoutMs?: number;
  adminVerifyPath: string;
  trustProxy: boolean;
  databaseUrl: string; testDatabaseUrl?: string; databasePoolMax: number; databaseSsl: boolean;
  sessionTableName: string; issueExpiryJobEnabled: boolean; issueExpiryJobIntervalMs: number; legacyDataFile: string;
  pdfReaderIdleTimeoutMs?: number; pdfWatermarkEnabled?: boolean;
  kohaOauthTokenPath: string; kohaEbookMetadataPath: string; kohaEbookContentPath: string;
  digitalCirculationPluginRequestsEnabled: boolean;
  digitalCirculationPluginLoansEnabled: boolean;
  digitalCirculationPluginReaderEnabled: boolean;
  digitalCirculationPluginReturnsEnabled: boolean;
  digitalCirculationPluginRenewalsEnabled?: boolean;
  digitalCirculationPluginExpiryEnabled?: boolean;
  digitalCirculationPluginExpiryIntervalMs?: number;
  kohaDigitalCirculationRequestPath: string;
  kohaDigitalCirculationPatronLoansPath: string;
  kohaDigitalCirculationLoanReturnPath: string;
  kohaDigitalCirculationLoanRenewPath?: string;
  kohaDigitalCirculationExpiryPath?: string;
  kohaFileRequestTimeoutMs: number; kohaAllowedUploadCategory: string; kohaOauthRefreshSkewSeconds: number;
  runtimeConfigurationSource?: RuntimeConfigurationSource;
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
    sessionCookieName: value.SESSION_COOKIE_NAME, patronVerifyPath: value.KOHA_PATRON_VERIFY_PATH, patronAuthTimeoutMs: value.KOHA_PATRON_AUTH_TIMEOUT_MS,
    adminVerifyPath: value.KOHA_ADMIN_VERIFY_PATH, trustProxy: value.TRUST_PROXY,
    databaseUrl: value.DATABASE_URL, testDatabaseUrl: value.TEST_DATABASE_URL,
    databasePoolMax: value.DATABASE_POOL_MAX, databaseSsl: value.DATABASE_SSL,
    sessionTableName: value.SESSION_TABLE_NAME, issueExpiryJobEnabled: value.ISSUE_EXPIRY_JOB_ENABLED,
    issueExpiryJobIntervalMs: value.ISSUE_EXPIRY_JOB_INTERVAL_MS, legacyDataFile: value.LEGACY_DATA_FILE,
    pdfReaderIdleTimeoutMs: value.PDF_READER_IDLE_TIMEOUT_MS, pdfWatermarkEnabled: value.PDF_WATERMARK_ENABLED,
    kohaOauthTokenPath: value.KOHA_OAUTH_TOKEN_PATH,
    kohaEbookMetadataPath: value.KOHA_EBOOK_METADATA_PATH, kohaEbookContentPath: value.KOHA_EBOOK_CONTENT_PATH,
    digitalCirculationPluginRequestsEnabled: value.DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED,
    digitalCirculationPluginLoansEnabled: value.DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED,
    digitalCirculationPluginReaderEnabled: value.DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED,
    digitalCirculationPluginReturnsEnabled: value.DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED,
    digitalCirculationPluginRenewalsEnabled: value.DIGITAL_CIRCULATION_PLUGIN_RENEWALS_ENABLED,
    digitalCirculationPluginExpiryEnabled: value.DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED,
    digitalCirculationPluginExpiryIntervalMs: value.DIGITAL_CIRCULATION_PLUGIN_EXPIRY_INTERVAL_MS,
    kohaDigitalCirculationRequestPath: value.KOHA_DIGITAL_CIRCULATION_REQUEST_PATH,
    kohaDigitalCirculationPatronLoansPath: value.KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH,
    kohaDigitalCirculationLoanReturnPath: value.KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH,
    kohaDigitalCirculationLoanRenewPath: value.KOHA_DIGITAL_CIRCULATION_LOAN_RENEW_PATH,
    kohaDigitalCirculationExpiryPath: value.KOHA_DIGITAL_CIRCULATION_EXPIRY_PATH,
    kohaFileRequestTimeoutMs: value.KOHA_FILE_REQUEST_TIMEOUT_MS, kohaAllowedUploadCategory: value.KOHA_ALLOWED_UPLOAD_CATEGORY,
    kohaOauthRefreshSkewSeconds: value.KOHA_OAUTH_REFRESH_SKEW_SECONDS,
    runtimeConfigurationSource: env === process.env
      ? runtimeConfigurationSource
      : (value.NODE_ENV === "test" ? "test-process-environment" : "process-environment"),
  };
}

/** Safe boolean feature-flag snapshot for internal diagnostics (never includes secrets). */
export function digitalCirculationFeatureFlagDiagnostics(config: AppConfig) {
  return {
    requestsEnabled: config.digitalCirculationPluginRequestsEnabled,
    loansEnabled: config.digitalCirculationPluginLoansEnabled,
    readerEnabled: config.digitalCirculationPluginReaderEnabled,
    returnsEnabled: config.digitalCirculationPluginReturnsEnabled,
    renewalsEnabled: config.digitalCirculationPluginRenewalsEnabled === true,
    expiryEnabled: config.digitalCirculationPluginExpiryEnabled === true,
    expiryIntervalMs: config.digitalCirculationPluginExpiryIntervalMs ?? 300000,
  };
}

export function runtimeConfigurationDiagnostics(config: AppConfig) {
  return { managedSource: config.runtimeConfigurationSource ?? (config.nodeEnv === "test" ? "test-process-environment" : "process-environment") };
}
