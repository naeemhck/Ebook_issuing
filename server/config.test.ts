import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = { KOHA_API_URL:"http://koha.test/api/v1",KOHA_CLIENT_ID:"client",KOHA_CLIENT_SECRET:"secret",KOHA_USE_SIMULATED:"false",SESSION_SECRET:"1234567890123456",DATABASE_URL:"postgresql://u:p@localhost/db",PDF_STORAGE_MODE:"koha" };
describe("PDF storage mode configuration",()=>{
  it("accepts the required Koha-only mode",()=>expect(()=>loadConfig(base)).not.toThrow());
  it("rejects local mode",()=>expect(()=>loadConfig({...base,PDF_STORAGE_MODE:"local"})).toThrow(/PDF_STORAGE_MODE/));
  it("rejects unsupported modes",()=>expect(()=>loadConfig({...base,PDF_STORAGE_MODE:"automatic"})).toThrow(/PDF_STORAGE_MODE/));
  it("rejects a missing mode instead of falling back",()=>{const {PDF_STORAGE_MODE:_,...missing}=base;expect(()=>loadConfig(missing)).toThrow(/PDF_STORAGE_MODE/);});
  it("keeps secrets backend-only",()=>{const config=loadConfig(base);expect(Object.keys(config).some(key=>key.startsWith("VITE_"))).toBe(false);});
  it("allows enough time for live Koha patron password validation",()=>{expect(loadConfig(base).patronAuthTimeoutMs).toBe(30000);expect(loadConfig({...base,KOHA_PATRON_AUTH_TIMEOUT_MS:"45000"}).patronAuthTimeoutMs).toBe(45000);});
});
