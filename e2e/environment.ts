export function createE2eEnvironment(source: NodeJS.ProcessEnv = process.env) {
  const developmentUrl = source.E2E_DEVELOPMENT_DATABASE_URL || source.DATABASE_URL;
  const testUrl = source.TEST_DATABASE_URL;
  if (!developmentUrl || !testUrl) throw new Error("E2E safety check failed: DATABASE_URL and TEST_DATABASE_URL are required.");
  if (developmentUrl === testUrl) throw new Error("E2E safety check failed: TEST_DATABASE_URL must differ from DATABASE_URL.");
  const databaseName = new URL(testUrl).pathname.replace(/^\//, "");
  if (!/(^|[_-])test($|[_-])/i.test(databaseName)) throw new Error("E2E safety check failed: TEST_DATABASE_URL database name must clearly contain 'test'.");
  return {
    ...source,
    NODE_ENV: "test", PORT: "3100", DATABASE_URL: testUrl, E2E_DEVELOPMENT_DATABASE_URL: developmentUrl,
    KOHA_USE_SIMULATED: "true", KOHA_API_URL: source.KOHA_API_URL || "http://koha.invalid/api/v1",
    KOHA_CLIENT_ID: "", KOHA_CLIENT_SECRET: "",
    SESSION_SECRET: "e2e-only-session-secret-32-bytes", SESSION_COOKIE_NAME: "ebook_portal_e2e_session",
    ISSUE_EXPIRY_JOB_ENABLED: "false", PDF_STORAGE_MODE: "koha", DISABLE_HMR: "true",
    // Force plugin flags for deterministic E2E (do not inherit live .env enablement).
    DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED: "false",
    DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED: "false",
    // Reader entitlement on + simulated upstream file; production default remains false.
    DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED: "true",
    E2E_SIMULATED_DIGITAL_LOANS_PATH: source.E2E_SIMULATED_DIGITAL_LOANS_PATH || `${process.cwd()}/e2e/.simulated-digital-loans.json`,
  };
}
