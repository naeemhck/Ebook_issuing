import { describe, expect, it } from "vitest";
import { createE2eEnvironment } from "./environment.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost/portal_dev",
  TEST_DATABASE_URL: "postgresql://user:pass@localhost/portal_test"
};

describe("E2E database safety", () => {
  it("forces the isolated test database, simulated Koha, and Koha-only storage", () => {
    expect(createE2eEnvironment(base)).toMatchObject({
      DATABASE_URL: base.TEST_DATABASE_URL,
      KOHA_USE_SIMULATED: "true",
      PDF_STORAGE_MODE: "koha",
      NODE_ENV: "test",
      DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED: "false",
      DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED: "true",
    });
  });

  it("rejects a missing, shared, or ambiguously named test database", () => {
    expect(() => createE2eEnvironment({ DATABASE_URL: base.DATABASE_URL })).toThrow(/required/);
    expect(() => createE2eEnvironment({ ...base, TEST_DATABASE_URL: base.DATABASE_URL })).toThrow(/must differ/);
    expect(() => createE2eEnvironment({ ...base, TEST_DATABASE_URL: "postgresql://user:pass@localhost/portal_dev_copy" })).toThrow(/contain 'test'/);
  });
});
