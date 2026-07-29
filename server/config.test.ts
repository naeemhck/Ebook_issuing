import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initializeRuntimeEnvironment, loadConfig, runtimeConfigurationDiagnostics } from "./config.js";

const base = { KOHA_API_URL:"http://koha.test/api/v1",KOHA_CLIENT_ID:"client",KOHA_CLIENT_SECRET:"secret",KOHA_USE_SIMULATED:"false",SESSION_SECRET:"1234567890123456",DATABASE_URL:"postgresql://u:p@localhost/db",PDF_STORAGE_MODE:"koha" };
describe("PDF storage mode configuration",()=>{
  it("accepts the required Koha-only mode",()=>expect(()=>loadConfig(base)).not.toThrow());
  it("rejects local mode",()=>expect(()=>loadConfig({...base,PDF_STORAGE_MODE:"local"})).toThrow(/PDF_STORAGE_MODE/));
  it("rejects unsupported modes",()=>expect(()=>loadConfig({...base,PDF_STORAGE_MODE:"automatic"})).toThrow(/PDF_STORAGE_MODE/));
  it("rejects a missing mode instead of falling back",()=>{const {PDF_STORAGE_MODE:_,...missing}=base;expect(()=>loadConfig(missing)).toThrow(/PDF_STORAGE_MODE/);});
  it("keeps secrets backend-only",()=>{const config=loadConfig(base);expect(Object.keys(config).some(key=>key.startsWith("VITE_"))).toBe(false);});
  it("allows enough time for live Koha patron password validation",()=>{expect(loadConfig(base).patronAuthTimeoutMs).toBe(30000);expect(loadConfig({...base,KOHA_PATRON_AUTH_TIMEOUT_MS:"45000"}).patronAuthTimeoutMs).toBe(45000);});
});

describe("Digital Circulation client configuration",()=>{
  it("keeps plugin requests disabled when the flag is absent",()=>expect(loadConfig(base).digitalCirculationPluginRequestsEnabled).toBe(false));
  it("keeps plugin loans disabled when the flag is absent",()=>expect(loadConfig(base).digitalCirculationPluginLoansEnabled).toBe(false));
  it("keeps plugin reader entitlement disabled when the flag is absent",()=>expect(loadConfig(base).digitalCirculationPluginReaderEnabled).toBe(false));
  it("keeps plugin returns disabled when the flag is absent",()=>expect(loadConfig(base).digitalCirculationPluginReturnsEnabled).toBe(false));
  it("keeps Phase 5 plugin features disabled with a five-minute expiry interval by default",()=>{
    const config=loadConfig(base);
    expect(config.digitalCirculationPluginRenewalsEnabled).toBe(false);
    expect(config.digitalCirculationPluginExpiryEnabled).toBe(false);
    expect(config.digitalCirculationPluginExpiryIntervalMs).toBe(300000);
  });
  it("parses explicit true and false values",()=>{
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"true"}).digitalCirculationPluginRequestsEnabled).toBe(true);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"false"}).digitalCirculationPluginRequestsEnabled).toBe(false);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED:"true"}).digitalCirculationPluginLoansEnabled).toBe(true);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED:"false"}).digitalCirculationPluginLoansEnabled).toBe(false);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED:"true"}).digitalCirculationPluginReaderEnabled).toBe(true);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED:"false"}).digitalCirculationPluginReaderEnabled).toBe(false);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED:"true"}).digitalCirculationPluginReturnsEnabled).toBe(true);
    expect(loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED:"false"}).digitalCirculationPluginReturnsEnabled).toBe(false);
  });
  it("rejects malformed feature-flag values",()=>{
    expect(()=>loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"yes"})).toThrow(/DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED/);
    expect(()=>loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED:"yes"})).toThrow(/DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED/);
    expect(()=>loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED:"yes"})).toThrow(/DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED/);
    expect(()=>loadConfig({...base,DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED:"yes"})).toThrow(/DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED/);
  });
  it("uses the relative request path default",()=>expect(loadConfig(base).kohaDigitalCirculationRequestPath).toBe("/contrib/jzl-digital-circulation/requests"));
  it("uses the relative patron loans path default",()=>expect(loadConfig(base).kohaDigitalCirculationPatronLoansPath).toBe("/contrib/jzl-digital-circulation/patrons/{patronId}/loans"));
  it("uses the relative loan return path default",()=>expect(loadConfig(base).kohaDigitalCirculationLoanReturnPath).toBe("/contrib/jzl-digital-circulation/loans/{loanId}/return"));
  it("accepts a configured relative request path",()=>expect(loadConfig({...base,KOHA_DIGITAL_CIRCULATION_REQUEST_PATH:"/contrib/custom/requests"}).kohaDigitalCirculationRequestPath).toBe("/contrib/custom/requests"));
  it.each(["https://external.test/requests","//external.test/requests","\\external\\requests"])("rejects unsafe request path %s",(path)=>expect(()=>loadConfig({...base,KOHA_DIGITAL_CIRCULATION_REQUEST_PATH:path})).toThrow(/KOHA_DIGITAL_CIRCULATION_REQUEST_PATH/));
  it("rejects a loans path without {patronId}",()=>expect(()=>loadConfig({...base,KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH:"/contrib/jzl-digital-circulation/patrons/loans"})).toThrow(/KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH/));
  it("rejects a return path without {loanId}",()=>expect(()=>loadConfig({...base,KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH:"/contrib/jzl-digital-circulation/loans/return"})).toThrow(/KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH/));
  it("does not expose the server-only flags through Vite keys",()=>{
    const keys=Object.keys(loadConfig(base));
    expect(keys).not.toContain("VITE_DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED");
    expect(keys).not.toContain("VITE_DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED");
    expect(keys).not.toContain("VITE_DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED");
    expect(keys).not.toContain("VITE_DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED");
  });
  it("keeps request, loan, reader, and return feature flags independent",()=>{
    const config=loadConfig({
      ...base,
      DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"true",
      DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED:"true",
      DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED:"false",
      DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED:"false",
    });
    expect(config.digitalCirculationPluginRequestsEnabled).toBe(true);
    expect(config.digitalCirculationPluginLoansEnabled).toBe(true);
    expect(config.digitalCirculationPluginReaderEnabled).toBe(false);
    expect(config.digitalCirculationPluginReturnsEnabled).toBe(false);
  });
  it("exposes safe feature-flag diagnostics without secrets",async()=>{
    const { digitalCirculationFeatureFlagDiagnostics } = await import("./config.js");
    const config=loadConfig(base);
    const diag=digitalCirculationFeatureFlagDiagnostics(config);
    expect(diag).toEqual({
      requestsEnabled:false,
      loansEnabled:false,
      readerEnabled:false,
      returnsEnabled:false,
      renewalsEnabled:false,
      expiryEnabled:false,
      expiryIntervalMs:300000,
    });
    expect(JSON.stringify(diag)).not.toMatch(/secret|password|token|DATABASE_URL|CLIENT/i);
  });
});

describe("managed production runtime environment",()=>{
  function fixture(values: Record<string, string>) {
    const directory = mkdtempSync(path.join(tmpdir(), "portal-runtime-config-"));
    const file = path.join(directory, ".env");
    writeFileSync(file, Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n"));
    return { directory, file };
  }
  const managed = {
    DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED: "true",
    DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED: "true",
    DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED: "true",
    DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED: "true",
    DIGITAL_CIRCULATION_PLUGIN_RENEWALS_ENABLED: "true",
    DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED: "false",
    PDF_STORAGE_MODE: "koha",
  };
  it("makes the production env file authoritative only for managed keys",()=>{
    const test = fixture(managed);
    const env: NodeJS.ProcessEnv = {
      ...base,
      DATABASE_URL: "postgresql://process:process@localhost/process",
      DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED: "false",
      DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED: "true",
      PDF_STORAGE_MODE: "local",
    };
    try {
      expect(initializeRuntimeEnvironment({ env, production:true, envFile:test.file })).toBe("production-env-file");
      expect(env.DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED).toBe("true");
      expect(env.DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED).toBe("false");
      expect(env.PDF_STORAGE_MODE).toBe("koha");
      expect(env.DATABASE_URL).toBe("postgresql://process:process@localhost/process");
    } finally { rmSync(test.directory, { recursive:true, force:true }); }
  });
  it("retains process-scoped flags for isolated tests",()=>{
    const env: NodeJS.ProcessEnv = { ...base, NODE_ENV:"test", DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"true" };
    expect(initializeRuntimeEnvironment({ env, production:false })).toBe("test-process-environment");
    expect(loadConfig(env).digitalCirculationPluginRequestsEnabled).toBe(true);
  });
  it("fails production startup when a managed key is missing or invalid",()=>{
    const missing = fixture({ ...managed, PDF_STORAGE_MODE:"" });
    const invalid = fixture({ ...managed, DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED:"yes" });
    try {
      expect(()=>initializeRuntimeEnvironment({ env:{...base}, production:true, envFile:missing.file })).toThrow(/missing managed keys/);
      const env: NodeJS.ProcessEnv = { ...base };
      initializeRuntimeEnvironment({ env, production:true, envFile:invalid.file });
      expect(()=>loadConfig(env)).toThrow(/DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED/);
    } finally { rmSync(missing.directory,{recursive:true,force:true}); rmSync(invalid.directory,{recursive:true,force:true}); }
  });
  it("reports only the safe managed source",()=>{
    expect(runtimeConfigurationDiagnostics(loadConfig({ ...base, NODE_ENV:"test" }))).toEqual({ managedSource:"test-process-environment" });
  });
});
